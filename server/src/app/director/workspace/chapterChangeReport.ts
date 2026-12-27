import type {
  ChapterChangeDialogueInfluence,
  ChapterChangeReport,
} from "@ai-novel/shared/types/director/chapterChangeReport";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import {
  buildTimelineSyncContentHash,
  MANUAL_CHAPTER_SYNC_TYPE,
  manualSyncJobKey,
  TIMELINE_FINALIZATION_ARTIFACT_TYPE,
  TIMELINE_MANUAL_SYNC_MODE,
  type ManualChapterSyncPayload,
} from "../../../services/novel/chapterEditor/synchronization/contracts";
import { buildChapterArtifactContentHash } from "../../../services/novel/runtime/artifactSync/contracts";
import {
  readChapterContextDeliveryReceipt,
  readChapterInvocationReceipts,
} from "../../../services/novel/runtime/chapterContextDeliveryReceipt";
import { readPendingPostRestoreFollowUp } from "../../../services/novel/snapshot/snapshotPostRestoreFollowUp";
import { parseJsonRecord } from "./chapterChangeReport/contracts";
import { buildChapterChangeReport } from "./chapterChangeReport/reportBuilder";

export type {
  ChapterChangeReportCheckpointInput,
  ChapterChangeReportJobStatusInput,
  ChapterChangeReportNextChapterInput,
  ChapterChangeReportSourceInput,
} from "./chapterChangeReport/contracts";
export { buildChapterChangeReport } from "./chapterChangeReport/reportBuilder";

async function findNextActiveChapter(
  novelId: string,
  currentOrder: number,
  manuscriptProjectId: string | null,
): Promise<{
  id: string;
  order: number;
  title: string;
  content: string | null;
  taskSheet: string | null;
  updatedAt: Date;
} | null> {
  if (!manuscriptProjectId) {
    return prisma.chapter.findFirst({
      where: { novelId, order: { gt: currentOrder } },
      orderBy: { order: "asc" },
      select: { id: true, order: true, title: true, content: true, taskSheet: true, updatedAt: true },
    });
  }

  let cursorOrder = currentOrder;
  const pageSize = 50;
  for (let page = 0; page < 100; page += 1) {
    const candidates = await prisma.chapter.findMany({
      where: { novelId, order: { gt: cursorOrder } },
      orderBy: { order: "asc" },
      take: pageSize,
      select: { id: true, order: true },
    });
    if (candidates.length === 0) {
      return null;
    }
    const candidateIds = candidates.map((item) => item.id);
    const activeUnits = await prisma.manuscriptUnit.findMany({
      where: {
        projectId: manuscriptProjectId,
        status: "active",
        OR: [
          { chapterId: { in: candidateIds } },
          { segmentId: { in: candidateIds } },
        ],
      },
      select: { chapterId: true, segmentId: true },
    });
    const activeIds = new Set<string>();
    for (const unit of activeUnits) {
      if (unit.chapterId) activeIds.add(unit.chapterId);
      if (unit.segmentId) activeIds.add(unit.segmentId);
    }
    const nextActive = candidates.find((item) => activeIds.has(item.id));
    if (nextActive) {
      return prisma.chapter.findUnique({
        where: { id: nextActive.id },
        select: { id: true, order: true, title: true, content: true, taskSheet: true, updatedAt: true },
      });
    }
    if (candidates.length < pageSize) {
      return null;
    }
    cursorOrder = candidates[candidates.length - 1].order;
  }
  return null;
}

/** Read-only chapter change projection from saved prose, sync receipts, and state tables; zero extra LLM calls. */
export async function readChapterChangeReport(novelId: string, chapterId: string): Promise<ChapterChangeReport> {
  const [chapter, manuscriptProject] = await Promise.all([
    prisma.chapter.findFirst({
      where: { id: chapterId, novelId },
      select: { id: true, order: true, title: true, content: true, humanEditedAt: true, updatedAt: true },
    }),
    prisma.manuscriptProject.findUnique({
      where: { novelId },
      select: { id: true },
    }),
  ]);
  if (!chapter) {
    throw new AppError("章节不存在。", 404, { uiMessage: { key: "serviceErrors:chapterNotFound" } });
  }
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

  const nextChapterRow = await findNextActiveChapter(novelId, chapter.order, manuscriptProject?.id ?? null);
  const nextOrder = nextChapterRow?.order ?? (chapter.order + 1);
  const [
    summaryRow,
    snapshotRow,
    checkpoints,
    payoffItems,
    resourceItems,
    dialogueInfluences,
    pendingFollowUp,
    latestDirectorRun,
  ] = await Promise.all([
    prisma.chapterSummary.findFirst({
      where: { novelId, chapterId },
      select: { summary: true, updatedAt: true },
    }),
    prisma.storyStateSnapshot.findFirst({
      where: { novelId, sourceChapterId: chapterId },
      orderBy: { updatedAt: "desc" },
      include: {
        characterStates: {
          include: { character: { select: { name: true } } },
        },
        relationStates: {
          include: {
            sourceCharacter: { select: { name: true } },
            targetCharacter: { select: { name: true } },
          },
        },
        foreshadowStates: true,
      },
    }),
    prisma.chapterArtifactSyncCheckpoint.findMany({
      where: { novelId, chapterId },
      select: {
        contentHash: true,
        artifactType: true,
        syncMode: true,
        status: true,
        sourceStage: true,
        metadataJson: true,
        updatedAt: true,
      },
    }),
    prisma.payoffLedgerItem.findMany({
      where: {
        novelId,
        OR: [
          { setupChapterId: chapterId },
          { payoffChapterId: chapterId },
          { lastTouchedChapterId: chapterId },
        ],
      },
      orderBy: { updatedAt: "desc" },
      take: 24,
      select: {
        id: true,
        title: true,
        summary: true,
        currentStatus: true,
        setupChapterId: true,
        payoffChapterId: true,
        lastTouchedChapterId: true,
        evidenceJson: true,
      },
    }),
    prisma.characterResourceLedgerItem.findMany({
      where: {
        novelId,
        OR: [
          { introducedChapterId: chapterId },
          { lastTouchedChapterId: chapterId },
        ],
      },
      orderBy: { updatedAt: "desc" },
      take: 24,
      select: {
        id: true,
        name: true,
        summary: true,
        status: true,
        holderCharacterName: true,
        ownerName: true,
      },
    }),
    prisma.characterDialogueInfluence.findMany({
      where: {
        novelId,
        OR: [
          { resolvedChapterId: chapterId },
          {
            status: { in: ["active", "applied", "expired", "superseded"] },
            targetStartChapterOrder: { lte: nextOrder },
            targetEndChapterOrder: { gte: chapter.order },
          },
        ],
      },
      orderBy: [{ appliedAt: "desc" }, { updatedAt: "desc" }],
      take: 16,
      include: { character: { select: { name: true } } },
    }),
    readPendingPostRestoreFollowUp(novelId, chapterId),
    typeof prisma.directorNextRun?.findFirst === "function"
      ? prisma.directorNextRun.findFirst({
        where: { novelId },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: { id: true, control: { select: { status: true } } },
      }).catch(() => null)
      : Promise.resolve(null),
  ]);

  const currentContentHash = chapter.content?.trim()
    ? buildChapterArtifactContentHash(chapter.content)
    : null;
  const currentTimelineHash = chapter.content?.trim()
    ? buildTimelineSyncContentHash(chapter.content)
    : null;

  const manualMarker = currentContentHash
    ? checkpoints.find(
      (cp) => cp.contentHash === currentContentHash && cp.artifactType === MANUAL_CHAPTER_SYNC_TYPE,
    )
    : null;
  const manualPayload = parseJsonRecord(manualMarker?.metadataJson) as Partial<ManualChapterSyncPayload> | null;

  const timelineMarker = currentTimelineHash
    ? checkpoints.find(
      (cp) => cp.contentHash === currentTimelineHash
        && cp.artifactType === TIMELINE_FINALIZATION_ARTIFACT_TYPE
        && cp.syncMode === TIMELINE_MANUAL_SYNC_MODE,
    )
    : null;
  const timelineJobKey = parseJsonRecord(timelineMarker?.metadataJson)?.jobKey;

  const canLookupSideEffectJob = typeof prisma.novelSideEffectJob?.findUnique === "function";
  const [manualSyncLookup, timelineSyncLookup, nextChapterDeliveryReceipt, nextChapterInvocationReceipts] = await Promise.all([
    manualPayload?.revision && canLookupSideEffectJob
      ? prisma.novelSideEffectJob.findUnique({
        where: { idempotencyKey: manualSyncJobKey(chapterId, manualPayload.revision, manualPayload.resumedReviewId) },
        select: { status: true, lastError: true, leaseExpiresAt: true, updatedAt: true },
      }).then(
        (job) => ({ job, failed: false }),
        (error: unknown) => {
          console.warn("[chapter-change-report] manual sync job lookup failed", { novelId, chapterId, error });
          return { job: null, failed: true };
        },
      )
      : Promise.resolve({ job: null, failed: false }),
    typeof timelineJobKey === "string" && timelineJobKey && canLookupSideEffectJob
      ? prisma.novelSideEffectJob.findUnique({
        where: { idempotencyKey: timelineJobKey },
        select: { status: true, lastError: true, leaseExpiresAt: true, updatedAt: true },
      }).then(
        (job) => ({ job, failed: false }),
        (error: unknown) => {
          console.warn("[chapter-change-report] timeline sync job lookup failed", { novelId, chapterId, error });
          return { job: null, failed: true };
        },
      )
      : Promise.resolve({ job: null, failed: false }),
    nextChapterRow?.content?.trim()
      ? readChapterContextDeliveryReceipt(novelId, nextChapterRow.id)
      : Promise.resolve(null),
    nextChapterRow?.content?.trim()
      ? readChapterInvocationReceipts(novelId, nextChapterRow.id)
      : Promise.resolve([]),
  ]);
  const manualSyncJob = manualSyncLookup.job;
  const timelineSyncJob = timelineSyncLookup.job;

  const pendingArtifactFailure = pendingFollowUp
    && currentContentHash
    && pendingFollowUp.contentHash === currentContentHash
    ? pendingFollowUp.failedTasks.find((task) => task.task === "chapter_artifact_sync") ?? null
    : null;
  const pendingVoiceFailure = pendingFollowUp
    && currentContentHash
    && pendingFollowUp.contentHash === currentContentHash
    ? pendingFollowUp.failedTasks.find((task) => task.task === "voice_reverification") ?? null
    : null;

  return buildChapterChangeReport({
    novelId,
    chapter,
    summaryText: summaryRow?.summary ?? null,
    summaryUpdatedAt: summaryRow?.updatedAt ?? null,
    hasPendingRestoreFollowUp: Boolean(pendingArtifactFailure),
    pendingRestoreArtifactError: pendingArtifactFailure?.error ?? null,
    hasPendingRestoreVoiceFollowUp: Boolean(pendingVoiceFailure),
    pendingRestoreVoiceError: pendingVoiceFailure?.error ?? null,
    activeDirectorRunId: latestDirectorRun?.id ?? null,
    isDirectorRunActive:
      latestDirectorRun?.control?.status === "running"
      || latestDirectorRun?.control?.status === "queued",
    manualSyncJob,
    manualSyncJobMissing: Boolean(manualPayload?.revision && !manualSyncJob && canLookupSideEffectJob && !manualSyncLookup.failed),
    timelineSyncJob,
    timelineSyncJobMissing: Boolean(
      typeof timelineJobKey === "string"
      && timelineJobKey
      && !timelineSyncJob
      && canLookupSideEffectJob
      && !timelineSyncLookup.failed
    ),
    nextChapter: nextChapterRow
      ? {
        id: nextChapterRow.id,
        order: nextChapterRow.order,
        title: nextChapterRow.title,
        hasProse: Boolean(nextChapterRow.content?.trim()),
        taskSheet: nextChapterRow.taskSheet,
        updatedAt: nextChapterRow.updatedAt,
      }
      : null,
    nextChapterDeliveryReceipt,
    nextChapterInvocationReceipts,
    snapshot: snapshotRow
      ? {
          summary: snapshotRow.summary,
          updatedAt: snapshotRow.updatedAt,
          characterStates: snapshotRow.characterStates.map((row) => ({
            characterId: row.characterId,
            characterName: row.character.name,
            summary: row.summary,
            emotion: row.emotion,
            currentGoal: row.currentGoal,
          })),
          relationStates: snapshotRow.relationStates.map((row) => ({
            sourceCharacterName: row.sourceCharacter.name,
            targetCharacterName: row.targetCharacter.name,
            summary: row.summary,
          })),
          foreshadowStates: snapshotRow.foreshadowStates.map((row) => ({
            id: row.id,
            title: row.title,
            summary: row.summary,
            status: row.status,
            setupChapterId: row.setupChapterId,
            payoffChapterId: row.payoffChapterId,
          })),
        }
      : null,
    checkpoints,
    payoffItems,
    resourceItems,
    dialogueInfluences: dialogueInfluences.map((row) => ({
      id: row.id,
      characterId: row.characterId,
      characterName: row.character.name,
      summary: row.summary,
      behaviorGuidance: row.behaviorGuidance,
      emotionalGuidance: row.emotionalGuidance,
      relationTension: row.relationTension,
      status: row.status as ChapterChangeDialogueInfluence["status"],
      targetStartChapterOrder: row.targetStartChapterOrder,
      targetEndChapterOrder: row.targetEndChapterOrder,
      activatedAt: row.activatedAt,
      evidenceJson: row.evidenceJson,
      resolvedChapterId: row.resolvedChapterId,
      resolutionEvidenceJson: row.resolutionEvidenceJson,
    })),
  });
}
