import type {
  ChapterChangeSyncStepKey,
  ChapterSyncRetryResult,
  ChapterSyncRetryStepResult,
} from "@ai-novel/shared/types/director/chapterChangeReport";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import { queueManualChapterTimeline, readManualTimelineRefresh } from "../../../modules/timeline";
import { reverifyChapterVoiceSamples } from "../../../services/novel/characterDialogue/voiceReverification";
import {
  queueManualChapterSync,
  readManualChapterSyncState,
} from "../../../services/novel/chapterEditor/synchronization/ManualChapterSyncStore";
import { buildChapterArtifactContentHash } from "../../../services/novel/runtime/artifactSync/contracts";
import {
  readPendingPostRestoreFollowUp,
  runChapterPostRestoreFollowUps,
} from "../../../services/novel/snapshot/snapshotPostRestoreFollowUp";
import { readChapterChangeReport } from "./chapterChangeReport";

const STEP_LABELS: Record<ChapterChangeSyncStepKey, string> = {
  artifact_sync: "章节资料与伏笔整理",
  timeline_sync: "事件与时间线整理",
  voice_reverification: "角色声线原句核验",
};

function formatError(error: unknown): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message.trim();
  }
  return String(error ?? "未知错误");
}

/**
 * Safely retries ONLY failed or stale chapter synchronization steps for the current saved prose
 * version. Never modifies chapter prose, title, provenance, or director pause/run state, and
 * skips steps that are already complete or actively syncing to avoid duplicate work/billing.
 */
export async function retryChapterSyncSteps(
  novelId: string,
  chapterId: string,
  options?: { steps?: readonly ChapterChangeSyncStepKey[] },
): Promise<ChapterSyncRetryResult> {
  const chapter = await prisma.chapter.findFirst({
    where: { id: chapterId, novelId },
    select: { id: true, novelId: true, order: true, title: true, content: true, updatedAt: true },
  });
  if (!chapter) {
    throw new AppError("章节不存在。", 404);
  }

  const manuscriptProject = await prisma.manuscriptProject.findUnique({
    where: { novelId },
    select: { id: true },
  });
  if (manuscriptProject) {
    const activeUnit = await prisma.manuscriptUnit.findFirst({
      where: {
        projectId: manuscriptProject.id,
        status: "active",
        OR: [{ chapterId }, { segmentId: chapterId }],
      },
      select: { id: true },
    });
    if (!activeUnit) {
      throw new AppError("本章已停用。", 409);
    }
  }

  const trimmed = chapter.content?.trim() ?? "";
  if (!trimmed) {
    throw new AppError("本章尚未保存正文，无需补做资料同步。", 400);
  }

  const contentHash = buildChapterArtifactContentHash(chapter.content!);
  const beforeReport = await readChapterChangeReport(novelId, chapterId);
  const defaultSteps = beforeReport.retrySync?.retryableSteps ?? [];
  const requestedSteps: ChapterChangeSyncStepKey[] = options?.steps && options.steps.length > 0
    ? Array.from(new Set(options.steps))
    : defaultSteps;

  const stepResults: ChapterSyncRetryStepResult[] = [];
  const pendingFollowUp = await readPendingPostRestoreFollowUp(novelId, chapterId);
  const hasMatchingPendingFollowUp = Boolean(
    pendingFollowUp && pendingFollowUp.contentHash === contentHash && pendingFollowUp.failedTasks.length > 0,
  );

  for (const stepKey of requestedSteps) {
    const label = STEP_LABELS[stepKey];
    if (stepKey === "artifact_sync") {
      try {
        const liveState = await readManualChapterSyncState(novelId, chapterId, chapter.content!, prisma);
        if (liveState === "complete" || liveState === "pending") {
          if (hasMatchingPendingFollowUp) {
            await runChapterPostRestoreFollowUps({
              novelId,
              chapterId: chapter.id,
              chapterOrder: chapter.order,
              chapterTitle: chapter.title,
              restoredContent: chapter.content!,
              onlyTasks: ["chapter_artifact_sync"],
            });
          }
          stepResults.push({
            key: stepKey,
            label,
            outcome: "skipped",
            reason: liveState === "complete" ? "当前正文版本资料已同步完成。" : "当前正文版本资料正在后台整理中。",
          });
          continue;
        }
        if (hasMatchingPendingFollowUp) {
          const followUpResults = await runChapterPostRestoreFollowUps({
            novelId,
            chapterId: chapter.id,
            chapterOrder: chapter.order,
            chapterTitle: chapter.title,
            restoredContent: chapter.content!,
            onlyTasks: ["chapter_artifact_sync"],
          });
          const item = followUpResults[0];
          stepResults.push({
            key: stepKey,
            label,
            outcome: item?.status === "failed" ? "failed" : item?.status === "skipped" ? "skipped" : "queued",
            reason: item?.error ?? null,
          });
          continue;
        }
        await prisma.$transaction(async (tx) => {
          await queueManualChapterSync(tx, chapter);
        });
        stepResults.push({
          key: stepKey,
          label,
          outcome: "queued",
          reason: "已重新登记当前正文的章节资料同步任务。",
        });
      } catch (error) {
        stepResults.push({
          key: stepKey,
          label,
          outcome: "failed",
          reason: formatError(error),
        });
      }
      continue;
    }

    if (stepKey === "timeline_sync") {
      try {
        const liveState = await readManualTimelineRefresh(prisma, chapter);
        if (liveState === "complete" || liveState === "pending") {
          stepResults.push({
            key: stepKey,
            label,
            outcome: "skipped",
            reason: liveState === "complete" ? "当前正文版本时间线已同步完成。" : "当前正文版本时间线正在后台整理中。",
          });
          continue;
        }
        await prisma.$transaction(async (tx) => {
          await queueManualChapterTimeline(tx, chapter, undefined, `retry:${Date.now()}`);
        });
        stepResults.push({
          key: stepKey,
          label,
          outcome: "queued",
          reason: "已重新登记当前正文的事件与时间线同步任务。",
        });
      } catch (error) {
        stepResults.push({
          key: stepKey,
          label,
          outcome: "failed",
          reason: formatError(error),
        });
      }
      continue;
    }

    if (stepKey === "voice_reverification") {
      try {
        if (hasMatchingPendingFollowUp) {
          const followUpResults = await runChapterPostRestoreFollowUps({
            novelId,
            chapterId: chapter.id,
            chapterOrder: chapter.order,
            chapterTitle: chapter.title,
            restoredContent: chapter.content!,
            onlyTasks: ["voice_reverification"],
          });
          const item = followUpResults[0];
          stepResults.push({
            key: stepKey,
            label,
            outcome: item?.status === "failed" ? "failed" : "succeeded",
            reason: item?.error ?? null,
          });
          continue;
        }
        const verified = await reverifyChapterVoiceSamples({
          novelId,
          chapterId: chapter.id,
          chapterContent: chapter.content!,
        });
        stepResults.push({
          key: stepKey,
          label,
          outcome: "succeeded",
          reason: verified.droppedQuoteCount > 0
            ? `已核验声线样例，清理 ${verified.droppedQuoteCount} 条过期原句。`
            : "当前正文声线原句已核验通过。",
        });
      } catch (error) {
        stepResults.push({
          key: stepKey,
          label,
          outcome: "failed",
          reason: formatError(error),
        });
      }
    }
  }

  const report = await readChapterChangeReport(novelId, chapterId);
  return {
    novelId,
    chapterId,
    contentHash,
    steps: stepResults,
    report,
  };
}
