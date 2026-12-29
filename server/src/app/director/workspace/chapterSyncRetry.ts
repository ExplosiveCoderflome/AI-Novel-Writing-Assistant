import type { Prisma } from "@prisma/client";
import type {
  ChapterChangeSyncStep,
  ChapterChangeSyncStepKey,
  ChapterSyncRetryResult,
  ChapterSyncRetryStepResult,
} from "@ai-novel/shared/types/director/chapterChangeReport";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import { queueManualChapterTimeline, readManualTimelineRefresh } from "../../../modules/timeline";
import { reverifyChapterVoiceSamples } from "../../../services/novel/characterDialogue/voiceReverification";
import {
  buildTimelineSyncContentHash,
  evaluateCurrentArtifactCheckpoints,
  hashProductionContent,
  KERNEL_TIMELINE_TYPES,
  projectSyncCheckpoints,
  TIMELINE_FINALIZATION_ARTIFACT_TYPE,
} from "../../../services/novel/chapterEditor/synchronization/contracts";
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

const PROSE_VERSION_CHANGED_REASON = "正文已更新为新版本，已跳过旧版本补做。";

const inFlightStepRetries = new Map<string, Promise<unknown>>();

async function withStepRetryMutex<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const previous = inFlightStepRetries.get(key) ?? Promise.resolve();
  let releaseCurrent!: () => void;
  const currentGate = new Promise<void>((resolve) => {
    releaseCurrent = resolve;
  });
  const chained = previous.then(() => currentGate, () => currentGate);
  inFlightStepRetries.set(key, chained);
  await previous.catch(() => {});
  try {
    return await fn();
  } finally {
    releaseCurrent();
    if (inFlightStepRetries.get(key) === chained) {
      inFlightStepRetries.delete(key);
    }
  }
}

function formatError(error: unknown): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message.trim();
  }
  return String(error ?? "未知错误");
}

function parseJobKey(metadataJson: string | null): string | null {
  if (!metadataJson) return null;
  try {
    const parsed = JSON.parse(metadataJson) as { jobKey?: unknown };
    return typeof parsed?.jobKey === "string" && parsed.jobKey.trim() ? parsed.jobKey.trim() : null;
  } catch {
    return null;
  }
}

function isAliveSideEffectJob(job: { status: string; leaseExpiresAt?: Date | null } | null | undefined): boolean {
  if (!job) return false;
  if (job.status === "pending") return true;
  if (job.status === "running") {
    return !job.leaseExpiresAt || job.leaseExpiresAt.getTime() > Date.now();
  }
  return false;
}

function formatNonRetryableStepReason(step: ChapterChangeSyncStep): string {
  if (step.status === "complete") {
    return `当前正文版本${step.label}已完成。`;
  }
  if (step.status === "syncing") {
    return `当前正文版本${step.label}正在后台整理中。`;
  }
  return step.reason || `当前正文版本${step.label}无需补做。`;
}

async function loadMatchingLiveChapterInTx(
  tx: Pick<Prisma.TransactionClient, "chapter">,
  novelId: string,
  chapterId: string,
  expectedContentHash: string,
): Promise<{
  id: string;
  novelId: string;
  order: number;
  title: string;
  content: string;
  updatedAt: Date;
} | null> {
  const liveChapter = await tx.chapter.findFirst({
    where: { id: chapterId, novelId },
    select: { id: true, novelId: true, order: true, title: true, content: true, updatedAt: true },
  });
  if (!liveChapter || !liveChapter.content?.trim()) {
    return null;
  }
  if (buildChapterArtifactContentHash(liveChapter.content) !== expectedContentHash) {
    return null;
  }
  return {
    ...liveChapter,
    content: liveChapter.content,
  };
}

async function resolveLiveArtifactSyncStateInTx(
  tx: Prisma.TransactionClient,
  novelId: string,
  chapterId: string,
  content: string,
  contentHash: string,
  hasMatchingPendingFollowUp: boolean,
): Promise<"complete" | "pending" | "retryable"> {
  const manualState = await readManualChapterSyncState(novelId, chapterId, content, tx);
  if (manualState === "pending") {
    return "pending";
  }
  if (manualState === "failed") {
    return "retryable";
  }

  const kernelHash = hashProductionContent(content);
  const rows = await tx.chapterArtifactSyncCheckpoint.findMany({
    where: {
      novelId,
      chapterId,
      contentHash: { in: [contentHash, kernelHash] },
      artifactType: { not: TIMELINE_FINALIZATION_ARTIFACT_TYPE },
    },
    select: { contentHash: true, artifactType: true, status: true, updatedAt: true },
  });
  const { artifacts } = projectSyncCheckpoints(rows, kernelHash, contentHash, buildTimelineSyncContentHash(content));
  const evaluated = evaluateCurrentArtifactCheckpoints(artifacts.filter(cp => cp.contentHash === contentHash));
  if (evaluated.hasRunning) {
    return "pending";
  }
  if (evaluated.hasUnresolvedFailed) {
    return "retryable";
  }
  if (manualState === "complete") {
    return "complete";
  }
  if (!hasMatchingPendingFollowUp && evaluated.hasSucceeded) {
    return "complete";
  }
  return "retryable";
}

async function resolveLiveTimelineSyncStateInTx(
  tx: Prisma.TransactionClient,
  novelId: string,
  chapter: { id: string; novelId: string; content: string | null; updatedAt: Date },
  timelineContentHash: string,
): Promise<"complete" | "pending" | "retryable"> {
  const manualState = await readManualTimelineRefresh(tx, chapter);
  if (manualState === "complete" || manualState === "pending") {
    return manualState;
  }

  // Check ALL syncModes for this contentHash (auto/pipeline/manual) so an already-succeeded
  // or actively syncing timeline is never superseded or re-queued by an explicit retry request.
  const content = chapter.content ?? "";
  const kernelHash = hashProductionContent(content);
  const rows = await tx.chapterArtifactSyncCheckpoint.findMany({
    where: {
      novelId,
      chapterId: chapter.id,
      OR: [
        { contentHash: timelineContentHash, artifactType: TIMELINE_FINALIZATION_ARTIFACT_TYPE },
        { contentHash: kernelHash, artifactType: { in: KERNEL_TIMELINE_TYPES } },
      ],
    },
    select: { contentHash: true, artifactType: true, status: true, metadataJson: true },
  });
  const { timeline } = projectSyncCheckpoints(rows, kernelHash, buildChapterArtifactContentHash(content), timelineContentHash);
  const timelineCheckpoints = timeline.filter(cp => cp.contentHash === timelineContentHash);
  if (timelineCheckpoints.some((cp) => cp.status === "succeeded")) {
    return "complete";
  }
  for (const cp of timelineCheckpoints) {
    if (cp.status !== "pending" && cp.status !== "running" && cp.status !== "ready") continue;
    const jobKey = parseJobKey(cp.metadataJson);
    if (!jobKey) {
      // No side-effect job key: keep conservative pending so in-flight writes are not re-queued.
      return "pending";
    }
    const job = await tx.novelSideEffectJob.findUnique({
      where: { idempotencyKey: jobKey },
      select: { status: true, leaseExpiresAt: true },
    });
    if (isAliveSideEffectJob(job)) {
      return "pending";
    }
  }
  return "retryable";
}

/**
 * Safely retries ONLY failed or stale chapter synchronization steps for the current saved prose
 * version. Never modifies chapter prose, title, provenance, or director pause/run state, and
 * skips steps that are already complete, skipped, actively syncing, or superseded by a newer save.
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
    throw new AppError("章节不存在。", 404, { uiMessage: { key: "serviceErrors:chapterNotFound" } });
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
      throw new AppError("本章已停用。", 409, { uiMessage: { key: "serviceErrors:thisChapterIsDisabled" } });
    }
  }

  const trimmed = chapter.content?.trim() ?? "";
  if (!trimmed) {
    throw new AppError("本章尚未保存正文，无需补做资料同步。", 400, { uiMessage: { key: "serviceErrors:thisChapterHasNoSavedTextToSyncYet" } });
  }

  const contentHash = buildChapterArtifactContentHash(chapter.content!);
  const timelineContentHash = buildTimelineSyncContentHash(chapter.content!);
  const beforeReport = await readChapterChangeReport(novelId, chapterId);
  const beforeStepsByKey = new Map(beforeReport.syncSteps.map((step) => [step.key, step]));
  const defaultSteps = beforeReport.retrySync?.retryableSteps ?? [];
  const requestedSteps: ChapterChangeSyncStepKey[] = options?.steps && options.steps.length > 0
    ? Array.from(new Set(options.steps))
    : defaultSteps;

  const stepResults: ChapterSyncRetryStepResult[] = [];

  for (const stepKey of requestedSteps) {
    const label = STEP_LABELS[stepKey];
    const mutexKey = `${novelId}:${chapterId}:${stepKey}`;
    const stepOutcome = await withStepRetryMutex<ChapterSyncRetryStepResult>(mutexKey, async () => {
      const beforeStep = beforeStepsByKey.get(stepKey);
      if (beforeStep && !beforeStep.retryable) {
        return {
          key: stepKey,
          label,
          outcome: "skipped",
          reason: formatNonRetryableStepReason(beforeStep),
        };
      }

      const pendingFollowUp = await readPendingPostRestoreFollowUp(novelId, chapterId);
      const hasMatchingPendingFollowUp = Boolean(
        pendingFollowUp && pendingFollowUp.contentHash === contentHash && pendingFollowUp.failedTasks.length > 0,
      );

      if (stepKey === "artifact_sync") {
        try {
          if (hasMatchingPendingFollowUp) {
            const preCheck = await prisma.$transaction(async (tx) => {
              const liveChapter = await loadMatchingLiveChapterInTx(tx, novelId, chapterId, contentHash);
              if (!liveChapter) {
                return { staleProse: true as const, state: null, liveChapter: null };
              }
              const state = await resolveLiveArtifactSyncStateInTx(
                tx,
                novelId,
                chapterId,
                liveChapter.content,
                contentHash,
                true,
              );
              return { staleProse: false as const, state, liveChapter };
            });
            if (preCheck.staleProse || !preCheck.liveChapter) {
              return {
                key: stepKey,
                label,
                outcome: "skipped",
                reason: PROSE_VERSION_CHANGED_REASON,
              };
            }
            if (preCheck.state === "complete" || preCheck.state === "pending") {
              await runChapterPostRestoreFollowUps({
                novelId,
                chapterId: preCheck.liveChapter.id,
                chapterOrder: preCheck.liveChapter.order,
                chapterTitle: preCheck.liveChapter.title,
                restoredContent: preCheck.liveChapter.content,
                onlyTasks: ["chapter_artifact_sync"],
              });
              return {
                key: stepKey,
                label,
                outcome: "skipped",
                reason: preCheck.state === "complete"
                  ? "当前正文版本资料已同步完成。"
                  : "当前正文版本资料正在后台整理中。",
              };
            }
            const followUpResults = await runChapterPostRestoreFollowUps({
              novelId,
              chapterId: preCheck.liveChapter.id,
              chapterOrder: preCheck.liveChapter.order,
              chapterTitle: preCheck.liveChapter.title,
              restoredContent: preCheck.liveChapter.content,
              onlyTasks: ["chapter_artifact_sync"],
            });
            const item = followUpResults[0];
            return {
              key: stepKey,
              label,
              outcome: item?.status === "failed" ? "failed" : item?.status === "skipped" ? "skipped" : "queued",
              reason: item?.error ?? null,
            };
          }

          const txOutcome = await prisma.$transaction(async (tx): Promise<ChapterSyncRetryStepResult> => {
            const liveChapter = await loadMatchingLiveChapterInTx(tx, novelId, chapterId, contentHash);
            if (!liveChapter) {
              return {
                key: stepKey,
                label,
                outcome: "skipped",
                reason: PROSE_VERSION_CHANGED_REASON,
              };
            }
            const liveState = await resolveLiveArtifactSyncStateInTx(
              tx,
              novelId,
              chapterId,
              liveChapter.content,
              contentHash,
              false,
            );
            if (liveState === "complete" || liveState === "pending") {
              return {
                key: stepKey,
                label,
                outcome: "skipped",
                reason: liveState === "complete"
                  ? "当前正文版本资料已同步完成。"
                  : "当前正文版本资料正在后台整理中。",
              };
            }
            await queueManualChapterSync(tx, liveChapter);
            return {
              key: stepKey,
              label,
              outcome: "queued",
              reason: "已重新登记当前正文的章节资料同步任务。",
            };
          });
          return txOutcome;
        } catch (error) {
          return {
            key: stepKey,
            label,
            outcome: "failed",
            reason: formatError(error),
          };
        }
      }

      if (stepKey === "timeline_sync") {
        try {
          const txOutcome = await prisma.$transaction(async (tx): Promise<ChapterSyncRetryStepResult> => {
            const liveChapter = await loadMatchingLiveChapterInTx(tx, novelId, chapterId, contentHash);
            if (!liveChapter || buildTimelineSyncContentHash(liveChapter.content) !== timelineContentHash) {
              return {
                key: stepKey,
                label,
                outcome: "skipped",
                reason: PROSE_VERSION_CHANGED_REASON,
              };
            }
            const liveState = await resolveLiveTimelineSyncStateInTx(tx, novelId, liveChapter, timelineContentHash);
            if (liveState === "complete" || liveState === "pending") {
              return {
                key: stepKey,
                label,
                outcome: "skipped",
                reason: liveState === "complete"
                  ? "当前正文版本时间线已同步完成。"
                  : "当前正文版本时间线正在后台整理中。",
              };
            }
            await queueManualChapterTimeline(tx, liveChapter, undefined, `retry:${Date.now()}`);
            return {
              key: stepKey,
              label,
              outcome: "queued",
              reason: "已重新登记当前正文的事件与时间线同步任务。",
            };
          });
          return txOutcome;
        } catch (error) {
          return {
            key: stepKey,
            label,
            outcome: "failed",
            reason: formatError(error),
          };
        }
      }

      // stepKey === "voice_reverification"
      try {
        const liveChapter = await loadMatchingLiveChapterInTx(prisma, novelId, chapterId, contentHash);
        if (!liveChapter) {
          return {
            key: stepKey,
            label,
            outcome: "skipped",
            reason: PROSE_VERSION_CHANGED_REASON,
          };
        }
        if (hasMatchingPendingFollowUp) {
          const followUpResults = await runChapterPostRestoreFollowUps({
            novelId,
            chapterId: liveChapter.id,
            chapterOrder: liveChapter.order,
            chapterTitle: liveChapter.title,
            restoredContent: liveChapter.content,
            onlyTasks: ["voice_reverification"],
          });
          const item = followUpResults[0];
          return {
            key: stepKey,
            label,
            outcome: item?.status === "failed" ? "failed" : "succeeded",
            reason: item?.error ?? null,
          };
        }
        const verified = await reverifyChapterVoiceSamples({
          novelId,
          chapterId: liveChapter.id,
          chapterContent: liveChapter.content,
        });
        return {
          key: stepKey,
          label,
          outcome: "succeeded",
          reason: verified.droppedQuoteCount > 0
            ? `已核验声线样例，清理 ${verified.droppedQuoteCount} 条过期原句。`
            : "当前正文声线原句已核验通过。",
        };
      } catch (error) {
        return {
          key: stepKey,
          label,
          outcome: "failed",
          reason: formatError(error),
        };
      }
    });
    stepResults.push(stepOutcome);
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
