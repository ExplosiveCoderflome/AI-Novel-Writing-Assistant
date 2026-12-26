import type {
  ChapterChangeCharacterItem,
  ChapterChangeDialogueInfluence,
  ChapterChangeEvidenceFreshness,
  ChapterChangeForeshadowItem,
  ChapterChangeHighlight,
  ChapterChangeRelationItem,
  ChapterChangeReport,
  ChapterChangeResourceItem,
  ChapterChangeRetrySync,
  ChapterChangeSyncStatus,
  ChapterChangeSyncStep,
  ChapterChangeSyncStepKey,
  ChapterNextActualDelivery,
  ChapterNextBasisItem,
  ChapterNextChapterBasis,
} from "@ai-novel/shared/types/director/chapterChangeReport";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import {
  hashProductionContent,
  buildTimelineSyncContentHash,
  evaluateCurrentArtifactCheckpoints,
  findPendingBlockingCharacterReview,
  isSuccessfulArtifactWrite,
  projectSyncCheckpoints,
  MANUAL_CHAPTER_SYNC_TYPE,
  manualSyncJobKey,
  TIMELINE_FINALIZATION_ARTIFACT_TYPE,
  TIMELINE_MANUAL_SYNC_MODE,
  type ManualChapterSyncPayload,
  type PendingBlockingCharacterReviewInfo,
} from "../../../services/novel/chapterEditor/synchronization/contracts";
import {
  decodeInfluenceEvidencePayload,
  decodeInfluenceResolutionPayload,
  filterQuotesPresentInProse,
  findChapterResolutionInPayload,
} from "../../../services/novel/characterDialogue/influenceMetadata";
import { buildChapterArtifactContentHash } from "../../../services/novel/runtime/artifactSync/contracts";
import {
  readChapterContextDeliveryReceipt,
  type StoredChapterContextDeliveryReceipt,
} from "../../../services/novel/runtime/chapterContextDeliveryReceipt";
import { readPendingPostRestoreFollowUp } from "../../../services/novel/snapshot/snapshotPostRestoreFollowUp";

function compact(value: string | null | undefined): string {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function parseJsonRecord(raw: string | null | undefined): Record<string, unknown> | null {
  if (!raw?.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function extractCheckpointReason(metadataJson: string | null | undefined): string | null {
  const parsed = parseJsonRecord(metadataJson);
  if (!parsed) return null;
  const direct = typeof parsed.reason === "string"
    ? compact(parsed.reason)
    : typeof parsed.error === "string"
      ? compact(parsed.error)
      : "";
  if (direct) return direct;
  const result = parsed.result && typeof parsed.result === "object"
    ? (parsed.result as Record<string, unknown>)
    : null;
  const nested = result && typeof result.reason === "string" ? compact(result.reason) : "";
  return nested || null;
}

function parseEvidenceStrings(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const results: string[] = [];
    for (const item of parsed) {
      if (typeof item === "string") {
        const text = compact(item);
        if (text) results.push(text);
      } else if (item && typeof item === "object") {
        const record = item as { quote?: unknown; excerpt?: unknown; summary?: unknown; detail?: unknown };
        const text = compact(
          typeof record.quote === "string"
            ? record.quote
            : typeof record.excerpt === "string"
              ? record.excerpt
              : typeof record.summary === "string"
                ? record.summary
                : typeof record.detail === "string"
                  ? record.detail
                  : "",
        );
        if (text) results.push(text);
      }
    }
    return [...new Set(results)].slice(0, 4);
  } catch {
    return [];
  }
}

export interface ChapterChangeReportCheckpointInput {
  contentHash: string;
  artifactType: string;
  syncMode?: string | null;
  status: string;
  sourceStage: string | null;
  metadataJson?: string | null;
  updatedAt?: Date | null;
}

export interface ChapterChangeReportJobStatusInput {
  status: string;
  lastError: string | null;
  leaseExpiresAt?: Date | null;
  updatedAt?: Date | null;
}

export interface ChapterChangeReportNextChapterInput {
  id: string;
  order: number;
  title: string;
  hasProse: boolean;
  taskSheet: string | null;
  updatedAt: Date;
}

export interface ChapterChangeReportSourceInput {
  novelId: string;
  chapter: {
    id: string;
    order: number;
    title: string;
    content: string | null;
    humanEditedAt: Date | null;
    updatedAt: Date;
  };
  summaryText: string | null;
  summaryUpdatedAt?: Date | null;
  hasPendingRestoreFollowUp?: boolean;
  pendingRestoreArtifactError?: string | null;
  hasPendingRestoreVoiceFollowUp?: boolean;
  pendingRestoreVoiceError?: string | null;
  activeDirectorRunId?: string | null;
  isDirectorRunActive?: boolean;
  manualSyncJob?: ChapterChangeReportJobStatusInput | null;
  manualSyncJobMissing?: boolean;
  timelineSyncJob?: ChapterChangeReportJobStatusInput | null;
  nextChapter?: ChapterChangeReportNextChapterInput | null;
  nextChapterDeliveryReceipt?: StoredChapterContextDeliveryReceipt | null;
  snapshot: {
    summary: string | null;
    updatedAt: Date;
    characterStates: Array<{
      characterId: string;
      characterName: string;
      summary: string | null;
      emotion: string | null;
      currentGoal: string | null;
    }>;
    relationStates: Array<{
      sourceCharacterName: string;
      targetCharacterName: string;
      summary: string | null;
    }>;
    foreshadowStates: Array<{
      id: string;
      title: string;
      summary: string | null;
      status: string;
      setupChapterId: string | null;
      payoffChapterId: string | null;
    }>;
  } | null;
  checkpoints: ChapterChangeReportCheckpointInput[];
  payoffItems: Array<{
    id: string;
    title: string;
    summary: string;
    currentStatus: string;
    setupChapterId: string | null;
    payoffChapterId: string | null;
    lastTouchedChapterId: string | null;
    evidenceJson: string | null;
  }>;
  resourceItems: Array<{
    id: string;
    name: string;
    summary: string;
    status: string;
    holderCharacterName: string | null;
    ownerName: string | null;
  }>;
  dialogueInfluences: Array<{
    id: string;
    characterId: string;
    characterName: string;
    summary: string;
    behaviorGuidance: string;
    emotionalGuidance: string | null;
    relationTension: string | null;
    status: ChapterChangeDialogueInfluence["status"];
    targetStartChapterOrder: number;
    targetEndChapterOrder: number;
    activatedAt?: Date | null;
    evidenceJson?: string | null;
    resolvedChapterId: string | null;
    resolutionEvidenceJson: string | null;
  }>;
}

function formatPendingCharacterNames(info: PendingBlockingCharacterReviewInfo): string {
  const uniqueNames = Array.from(new Set(info.pendingNames));
  if (uniqueNames.length === 0) {
    return `${info.pendingCount} 位新人物`;
  }
  const preview = uniqueNames.slice(0, 3).join("、");
  return uniqueNames.length > 3 || info.pendingCount > 3
    ? `${preview}等 ${info.pendingCount} 位人物`
    : preview;
}

function formatPendingCharacterReviewStepReason(info: PendingBlockingCharacterReviewInfo): string {
  return `本章新发现${formatPendingCharacterNames(info)}待确认，请先在右侧导演台处理。若导演已暂停，确认后仍需手动恢复创作。`;
}

function formatPendingCharacterReviewStatusMessage(info: PendingBlockingCharacterReviewInfo): string {
  return `正文已保存，请先在右侧导演台确认本章新发现的人物（${formatPendingCharacterNames(info)}）。确认后会继续整理手动改稿的资料，已暂停的导演仍需手动恢复。`;
}

function buildSyncSteps(input: {
  proseContentHash: string;
  timelineContentHash: string;
  artifactCheckpoints: ChapterChangeReportCheckpointInput[];
  timelineCheckpoints: ChapterChangeReportCheckpointInput[];
  hasPendingRestoreArtifactFollowUp: boolean;
  pendingRestoreArtifactError?: string | null;
  hasPendingRestoreVoiceFollowUp: boolean;
  pendingRestoreVoiceError?: string | null;
  pendingCharacterReview?: PendingBlockingCharacterReviewInfo | null;
  isDirectorRunActive?: boolean;
  manualEditedAfterSync: boolean;
  hasStaleArtifactVersionMismatch: boolean;
  hasSnapshotOrSummary: boolean;
  manualSyncJob?: ChapterChangeReportJobStatusInput | null;
  manualSyncJobMissing?: boolean;
  timelineSyncJob?: ChapterChangeReportJobStatusInput | null;
}): ChapterChangeSyncStep[] {
  const isJobLeaseExpired = (job?: ChapterChangeReportJobStatusInput | null): boolean => (
    job?.status === "running"
    && Boolean(job.leaseExpiresAt && job.leaseExpiresAt.getTime() <= Date.now())
  );
  const currentArtifact = input.artifactCheckpoints.filter((cp) => cp.contentHash === input.proseContentHash);
  const evaluatedArtifacts = evaluateCurrentArtifactCheckpoints(currentArtifact);
  const manualMarker = currentArtifact.find(
    (cp) => cp.artifactType === MANUAL_CHAPTER_SYNC_TYPE && (!cp.syncMode || cp.syncMode === "manual"),
  ) ?? currentArtifact.find((cp) => cp.artifactType === MANUAL_CHAPTER_SYNC_TYPE);

  let artifactStep: ChapterChangeSyncStep;
  if (input.hasPendingRestoreArtifactFollowUp) {
    artifactStep = {
      key: "artifact_sync",
      label: "章节资料与伏笔整理",
      status: "failed",
      reason: compact(input.pendingRestoreArtifactError) || "正文已恢复，但本章资料整理任务登记失败，请补做资料整理。",
      retryable: true,
      contentHash: input.proseContentHash,
      updatedAt: null,
    };
  } else if (manualMarker) {
    const markerUpdatedAt = manualMarker.updatedAt ? manualMarker.updatedAt.toISOString() : null;
    const isSupersededMarker = manualMarker.status === "superseded";
    const jobExpired = !isSupersededMarker && isJobLeaseExpired(input.manualSyncJob);
    const jobOrphaned = !isSupersededMarker
      && (Boolean(input.manualSyncJobMissing) || input.manualSyncJob?.status === "succeeded");
    const jobFailed = !isSupersededMarker && (
      input.manualSyncJob?.status === "failed"
      || input.manualSyncJob?.status === "dead"
      || jobExpired
      || jobOrphaned
    );
    if (manualMarker.status === "succeeded" && !evaluatedArtifacts.hasUnresolvedFailed) {
      artifactStep = {
        key: "artifact_sync",
        label: "章节资料与伏笔整理",
        status: "complete",
        reason: null,
        retryable: false,
        contentHash: manualMarker.contentHash,
        updatedAt: markerUpdatedAt,
      };
    } else if (manualMarker.status === "succeeded" && evaluatedArtifacts.latestUnresolvedFailed) {
      const laterFailed = evaluatedArtifacts.latestUnresolvedFailed;
      artifactStep = {
        key: "artifact_sync",
        label: "章节资料与伏笔整理",
        status: "failed",
        reason: extractCheckpointReason(laterFailed.metadataJson)
          || "章节资料同步出现新的子任务失败，可仅补做本项。",
        retryable: true,
        contentHash: laterFailed.contentHash,
        updatedAt: laterFailed.updatedAt ? laterFailed.updatedAt.toISOString() : null,
      };
    } else if (
      input.pendingCharacterReview
      && (manualMarker.status === "failed" || jobFailed)
    ) {
      artifactStep = {
        key: "artifact_sync",
        label: "章节资料与伏笔整理",
        status: "stale",
        reason: formatPendingCharacterReviewStepReason(input.pendingCharacterReview),
        retryable: false,
        contentHash: manualMarker.contentHash,
        updatedAt: markerUpdatedAt,
      };
    } else if (manualMarker.status === "failed" || jobFailed) {
      artifactStep = {
        key: "artifact_sync",
        label: "章节资料与伏笔整理",
        status: "failed",
        reason: extractCheckpointReason(manualMarker.metadataJson)
          || compact(input.manualSyncJob?.lastError)
          || (jobExpired || jobOrphaned
            ? "章节资料同步已中断，可点击重新同步恢复。"
            : "章节资料同步未完成，可仅补做本项。"),
        retryable: true,
        contentHash: manualMarker.contentHash,
        updatedAt: markerUpdatedAt,
      };
    } else if (manualMarker.status === "superseded") {
      artifactStep = {
        key: "artifact_sync",
        label: "章节资料与伏笔整理",
        status: "stale",
        reason: "正文版本已更新，需要重新同步当前正文资料。",
        retryable: true,
        contentHash: manualMarker.contentHash,
        updatedAt: markerUpdatedAt,
      };
    } else {
      artifactStep = {
        key: "artifact_sync",
        label: "章节资料与伏笔整理",
        status: "syncing",
        reason: "正在后台整理本章剧情、人物与伏笔变化。",
        retryable: false,
        contentHash: manualMarker.contentHash,
        updatedAt: markerUpdatedAt,
      };
    }
  } else {
    const runningCurrent = currentArtifact.find((cp) => cp.status === "running" || cp.status === "ready" || cp.status === "pending");
    const failedCurrent = currentArtifact.find((cp) => cp.status === "failed");
    const succeededCurrent = currentArtifact.find(isSuccessfulArtifactWrite);
    if (runningCurrent) {
      artifactStep = {
        key: "artifact_sync",
        label: "章节资料与伏笔整理",
        status: "syncing",
        reason: "正在后台整理本章剧情、人物与伏笔变化。",
        retryable: false,
        contentHash: runningCurrent.contentHash,
        updatedAt: runningCurrent.updatedAt ? runningCurrent.updatedAt.toISOString() : null,
      };
    } else if (input.pendingCharacterReview) {
      artifactStep = {
        key: "artifact_sync",
        label: "章节资料与伏笔整理",
        status: "stale",
        reason: formatPendingCharacterReviewStepReason(input.pendingCharacterReview),
        retryable: false,
        contentHash: input.proseContentHash,
        updatedAt: failedCurrent?.updatedAt ? failedCurrent.updatedAt.toISOString() : null,
      };
    } else if (failedCurrent) {
      artifactStep = {
        key: "artifact_sync",
        label: "章节资料与伏笔整理",
        status: "failed",
        reason: extractCheckpointReason(failedCurrent.metadataJson) || "章节资料同步失败，可仅补做本项。",
        retryable: true,
        contentHash: failedCurrent.contentHash,
        updatedAt: failedCurrent.updatedAt ? failedCurrent.updatedAt.toISOString() : null,
      };
    } else if (succeededCurrent && !input.manualEditedAfterSync) {
      artifactStep = {
        key: "artifact_sync",
        label: "章节资料与伏笔整理",
        status: "complete",
        reason: null,
        retryable: false,
        contentHash: succeededCurrent.contentHash,
        updatedAt: succeededCurrent.updatedAt ? succeededCurrent.updatedAt.toISOString() : null,
      };
    } else if (input.manualEditedAfterSync) {
      artifactStep = {
        key: "artifact_sync",
        label: "章节资料与伏笔整理",
        status: "stale",
        reason: "正文已手动更新，旧版章节资料已过期，补做同步后更新。",
        retryable: true,
        contentHash: input.proseContentHash,
        updatedAt: null,
      };
    } else if (input.hasStaleArtifactVersionMismatch) {
      artifactStep = {
        key: "artifact_sync",
        label: "章节资料与伏笔整理",
        status: "stale",
        reason: "正文版本已更新，旧版章节资料已过期，补做同步后更新。",
        retryable: true,
        contentHash: input.proseContentHash,
        updatedAt: null,
      };
    } else if (input.hasSnapshotOrSummary && currentArtifact.length === 0) {
      artifactStep = {
        key: "artifact_sync",
        label: "章节资料与伏笔整理",
        status: "complete",
        reason: null,
        retryable: false,
        contentHash: input.proseContentHash,
        updatedAt: null,
      };
    } else if (input.isDirectorRunActive) {
      artifactStep = {
        key: "artifact_sync",
        label: "章节资料与伏笔整理",
        status: "syncing",
        reason: "正在自动整理本章剧情、人物与伏笔变化。",
        retryable: false,
        contentHash: input.proseContentHash,
        updatedAt: null,
      };
    } else {
      artifactStep = {
        key: "artifact_sync",
        label: "章节资料与伏笔整理",
        status: "stale",
        reason: "正文已保存，尚未完成章节资料与伏笔整理，可补做同步。",
        retryable: true,
        contentHash: input.proseContentHash,
        updatedAt: null,
      };
    }
  }

  const succeededCurrentTimeline = input.timelineCheckpoints.find(
    (cp) => cp.contentHash === input.timelineContentHash && cp.status === "succeeded",
  );
  const currentTimeline = input.timelineCheckpoints.filter((cp) => cp.contentHash === input.timelineContentHash);
  const manualTimeline = succeededCurrentTimeline
    ?? currentTimeline.find((cp) => cp.syncMode === TIMELINE_MANUAL_SYNC_MODE)
    ?? currentTimeline.find((cp) => cp.status !== "incomplete")
    ?? currentTimeline[0];
  let timelineStep: ChapterChangeSyncStep;
  if (manualTimeline) {
    const timelineUpdatedAt = manualTimeline.updatedAt ? manualTimeline.updatedAt.toISOString() : null;
    const jobExpired = isJobLeaseExpired(input.timelineSyncJob);
    const jobFailed = input.timelineSyncJob?.status === "failed"
      || input.timelineSyncJob?.status === "dead"
      || jobExpired;
    if (manualTimeline.status === "succeeded") {
      timelineStep = {
        key: "timeline_sync",
        label: "事件与时间线整理",
        status: "complete",
        reason: null,
        retryable: false,
        contentHash: manualTimeline.contentHash,
        updatedAt: timelineUpdatedAt,
      };
    } else if (manualTimeline.status === "failed" || jobFailed) {
      timelineStep = {
        key: "timeline_sync",
        label: "事件与时间线整理",
        status: "failed",
        reason: extractCheckpointReason(manualTimeline.metadataJson)
          || compact(input.timelineSyncJob?.lastError)
          || (jobExpired
            ? "事件与时间线整理已中断，可点击重新同步恢复。"
            : "事件与时间线整理失败，可仅补做本项。"),
        retryable: true,
        contentHash: manualTimeline.contentHash,
        updatedAt: timelineUpdatedAt,
      };
    } else if (manualTimeline.status === "incomplete" && !input.isDirectorRunActive) {
      timelineStep = {
        key: "timeline_sync",
        label: "事件与时间线整理",
        status: "stale",
        reason: "事件与时间线尚未保存，可单独补做本项。",
        retryable: true,
        contentHash: manualTimeline.contentHash,
        updatedAt: timelineUpdatedAt,
      };
    } else if (manualTimeline.status === "stale" || manualTimeline.status === "superseded") {
      timelineStep = {
        key: "timeline_sync",
        label: "事件与时间线整理",
        status: "stale",
        reason: "正文版本已更新，事件与时间线需按当前正文重新整理。",
        retryable: true,
        contentHash: manualTimeline.contentHash,
        updatedAt: timelineUpdatedAt,
      };
    } else {
      timelineStep = {
        key: "timeline_sync",
        label: "事件与时间线整理",
        status: "syncing",
        reason: "正在按当前正文整理事件与时间线。",
        retryable: false,
        contentHash: manualTimeline.contentHash,
        updatedAt: timelineUpdatedAt,
      };
    }
  } else if (input.timelineCheckpoints.length > 0) {
    timelineStep = {
      key: "timeline_sync",
      label: "事件与时间线整理",
      status: "stale",
      reason: "正文已更新，旧版事件与时间线记录已过期，需按当前正文补做。",
      retryable: true,
      contentHash: input.timelineContentHash,
      updatedAt: null,
    };
  } else {
    timelineStep = {
      key: "timeline_sync",
      label: "事件与时间线整理",
      status: "skipped",
      reason: null,
      retryable: false,
      contentHash: null,
      updatedAt: null,
    };
  }

  const voiceStep: ChapterChangeSyncStep = input.hasPendingRestoreVoiceFollowUp
    ? {
      key: "voice_reverification",
      label: "角色声线原句核验",
      status: "failed",
      reason: compact(input.pendingRestoreVoiceError) || "角色声线原句核验未完成，请补做核验。",
      retryable: true,
      contentHash: input.proseContentHash,
      updatedAt: null,
    }
    : {
      key: "voice_reverification",
      label: "角色声线原句核验",
      status: "complete",
      reason: null,
      retryable: false,
      contentHash: input.proseContentHash,
      updatedAt: null,
    };

  return [artifactStep, timelineStep, voiceStep];
}

export function buildChapterChangeReport(input: ChapterChangeReportSourceInput): ChapterChangeReport {
  const trimmed = input.chapter.content?.trim() ?? "";
  const proseSaved = trimmed.length > 0;
  const wordCount = proseSaved ? Array.from(trimmed).length : 0;
  const contentHash = proseSaved ? buildChapterArtifactContentHash(input.chapter.content!) : null;

  if (!proseSaved || !contentHash) {
    return {
      novelId: input.novelId,
      chapterId: input.chapter.id,
      chapterOrder: input.chapter.order,
      chapterTitle: input.chapter.title,
      proseSaved: false,
      wordCount: 0,
      contentHash: null,
      syncStatus: "not_saved",
      syncStatusMessage: "本章尚未保存正文。",
      recap: null,
      counts: {
        characterChanges: 0,
        relationChanges: 0,
        newForeshadows: 0,
        resolvedForeshadows: 0,
        resourceChanges: 0,
        appliedInfluences: 0,
      },
      highlights: [],
      dialogueInfluences: [],
      characterChanges: [],
      relationChanges: [],
      foreshadowChanges: [],
      resourceChanges: [],
      syncSteps: [],
      evidenceFreshness: {
        status: "fresh",
        proseContentHash: null,
        syncedContentHash: null,
        reason: null,
        hasStaleItems: false,
      },
      nextChapterBasis: null,
      retrySync: {
        canRetry: false,
        retryableSteps: [],
        hasPendingRestoreFollowUp: false,
      },
    };
  }

  const timelineContentHash = buildTimelineSyncContentHash(input.chapter.content!);
  const { artifacts: artifactCheckpoints, timeline: timelineCheckpoints } = projectSyncCheckpoints(
    input.checkpoints, hashProductionContent(input.chapter.content!), contentHash, timelineContentHash,
  );

  const currentCheckpoints = artifactCheckpoints.filter((cp) => cp.contentHash === contentHash);
  const olderCheckpoints = artifactCheckpoints.filter((cp) => cp.contentHash !== contentHash);
  const evaluatedCurrentArtifacts = evaluateCurrentArtifactCheckpoints(currentCheckpoints);
  const hasRunningCurrent = evaluatedCurrentArtifacts.hasRunning;
  const hasFailedCurrent = evaluatedCurrentArtifacts.hasUnresolvedFailed;
  const hasOnlySupersededCurrent = currentCheckpoints.length > 0
    && currentCheckpoints.every((cp) => cp.status === "superseded");
  const hasSucceededCurrent = evaluatedCurrentArtifacts.hasSucceeded;
  const hasPendingRestoreFollowUp = Boolean(input.hasPendingRestoreFollowUp);
  const hasPendingRestoreVoiceFollowUp = Boolean(input.hasPendingRestoreVoiceFollowUp);
  const pendingCharacterReview = !hasSucceededCurrent && !hasRunningCurrent && !hasPendingRestoreFollowUp
    ? findPendingBlockingCharacterReview(input.checkpoints, contentHash, input.activeDirectorRunId)
    : null;
  const isDirectorRunActive = Boolean(input.isDirectorRunActive);
  const manualEditedAfterSync = Boolean(
    input.chapter.humanEditedAt
    && !currentCheckpoints.some((cp) => cp.artifactType === MANUAL_CHAPTER_SYNC_TYPE && cp.status === "succeeded")
    && (!input.snapshot || input.snapshot.updatedAt < input.chapter.humanEditedAt),
  );
  const hasStaleVersionMismatch = (currentCheckpoints.length === 0 && olderCheckpoints.length > 0)
    || hasOnlySupersededCurrent;

  const syncSteps = buildSyncSteps({
    proseContentHash: contentHash,
    timelineContentHash,
    artifactCheckpoints,
    timelineCheckpoints,
    hasPendingRestoreArtifactFollowUp: hasPendingRestoreFollowUp,
    pendingRestoreArtifactError: input.pendingRestoreArtifactError,
    hasPendingRestoreVoiceFollowUp,
    pendingRestoreVoiceError: input.pendingRestoreVoiceError,
    pendingCharacterReview,
    isDirectorRunActive,
    manualEditedAfterSync,
    hasStaleArtifactVersionMismatch: hasStaleVersionMismatch,
    hasSnapshotOrSummary: Boolean(input.snapshot || input.summaryText),
    manualSyncJob: input.manualSyncJob,
    manualSyncJobMissing: input.manualSyncJobMissing,
    timelineSyncJob: input.timelineSyncJob,
  });

  const artifactStep = syncSteps.find((step) => step.key === "artifact_sync")!;
  const failedSteps = syncSteps.filter((step) => step.status === "failed");
  const syncingSteps = syncSteps.filter((step) => step.status === "syncing");

  let syncStatus: ChapterChangeSyncStatus = "complete";
  let syncStatusMessage = "正文已保存，章节资料已同步。";
  if (hasPendingRestoreFollowUp) {
    syncStatus = "partial";
    syncStatusMessage = "正文已恢复，但本章资料整理任务登记失败，请补做资料整理。";
  } else if (failedSteps.length > 0) {
    syncStatus = "partial";
    const firstFailed = failedSteps[0];
    syncStatusMessage = firstFailed.reason
      ? `${firstFailed.label}失败：${firstFailed.reason}`
      : `${firstFailed.label}未完成，可仅补做失败项。`;
  } else if (syncingSteps.length > 0 || hasRunningCurrent) {
    syncStatus = "syncing";
    syncStatusMessage = isDirectorRunActive && artifactCheckpoints.length === 0 && !manualEditedAfterSync
      ? "正文已保存，AI 正在完成本章校验与资料整理。"
      : "正文已保存，章节资料整理中。";
  } else if (pendingCharacterReview) {
    syncStatus = "partial";
    syncStatusMessage = formatPendingCharacterReviewStatusMessage(pendingCharacterReview);
  } else if (hasFailedCurrent || manualEditedAfterSync || hasStaleVersionMismatch) {
    syncStatus = "partial";
    syncStatusMessage = manualEditedAfterSync
      ? "正文已手动更新，部分章节资料待重新核对。"
      : "正文已保存，部分资料待核对。";
  } else if (artifactStep.status === "stale" || (!hasSucceededCurrent && !input.snapshot && !input.summaryText)) {
    syncStatus = "partial";
    syncStatusMessage = "正文已保存，等待同步章节变化记录。";
  } else if (timelineCheckpoints.some(cp => cp.contentHash === timelineContentHash && cp.status === "incomplete")
    && syncSteps.some(step => step.key === "timeline_sync" && step.status === "stale")) {
    syncStatus = "partial";
    syncStatusMessage = "正文已保存，事件与时间线尚未整理完成，可单独补做。";
  }

  const artifactEvidenceInvalidated =
    hasPendingRestoreFollowUp
    || Boolean(pendingCharacterReview)
    || artifactStep.status === "failed"
    || artifactStep.status === "syncing"
    || hasRunningCurrent
    || hasFailedCurrent
    || manualEditedAfterSync
    || hasStaleVersionMismatch;
  const staleEvidence =
    artifactEvidenceInvalidated
    || artifactStep.status === "stale";
  const staleRecap =
    staleEvidence
    || (!hasSucceededCurrent && artifactCheckpoints.length > 0);

  const lastSucceededCheckpoint = [...artifactCheckpoints]
    .filter(isSuccessfulArtifactWrite)
    .sort((left, right) => (right.updatedAt?.getTime() ?? 0) - (left.updatedAt?.getTime() ?? 0))[0] ?? null;

  const evidenceFreshnessReason = !staleEvidence
    ? null
    : syncStatus === "syncing"
      ? (manualEditedAfterSync || hasStaleVersionMismatch
        ? "正文已更新，正在按当前版本重新整理回顾与原句证据。"
        : "正在自动整理本章剧情回顾与原句证据，完成后自动更新。")
      : pendingCharacterReview
        ? "请先在右侧导演台确认本章新发现的人物。资料整理完成后，本章回顾与原句核对结果会自动更新。"
        : (manualEditedAfterSync || hasStaleVersionMismatch)
          ? "当前正文版本与已同步资料不一致，旧版回顾与原句证据已失效，请补做同步后核对。"
          : failedSteps.length > 0
            ? "当前正文资料同步未完成，补做同步后将更新回顾与原句证据。"
            : "本章正文尚未完成资料同步，补做同步后将生成剧情回顾与原句证据。";

  const evidenceFreshness: ChapterChangeEvidenceFreshness = {
    status: staleEvidence ? (syncStatus === "syncing" ? "syncing" : "stale") : "fresh",
    proseContentHash: contentHash,
    syncedContentHash: lastSucceededCheckpoint?.contentHash ?? null,
    reason: evidenceFreshnessReason,
    hasStaleItems: staleEvidence,
  };

  const dialogueInfluences: ChapterChangeDialogueInfluence[] = input.dialogueInfluences.map((item) => {
    const decodedEvidence = decodeInfluenceEvidencePayload(item.evidenceJson);
    const decodedResolution = decodeInfluenceResolutionPayload(item.resolutionEvidenceJson);
    const hasPerChapterResolutions = (decodedResolution.chapterResolutions?.length ?? 0) > 0;
    const chapterResolution = findChapterResolutionInPayload(
      decodedResolution,
      input.chapter.id,
      input.chapter.order,
    );
    const resolutionHashMismatch = Boolean(
      chapterResolution?.contentHash
      && chapterResolution.contentHash !== contentHash,
    );
    const rawChapterQuotes = chapterResolution
      ? (resolutionHashMismatch ? [] : chapterResolution.quotes)
      : (item.resolvedChapterId === input.chapter.id ? decodedResolution.quotes : []);
    // Always verify every quote individually against the current chapter prose so fabricated or
    // partially mismatched quotes are never surfaced as applied evidence.
    const chapterQuotes = filterQuotesPresentInProse(rawChapterQuotes, input.chapter.content, 3);
    const verifiedForExactCurrentProse = Boolean(
      chapterResolution?.contentHash
      && chapterResolution.contentHash === contentHash
      && !artifactEvidenceInvalidated,
    );
    const evidenceQuotes = (staleEvidence && !verifiedForExactCurrentProse) ? [] : chapterQuotes;
    const appliedInThisChapter = chapterResolution
      ? (chapterResolution.status === "applied" && !resolutionHashMismatch && evidenceQuotes.length > 0)
      : (!hasPerChapterResolutions && item.status === "applied" && item.resolvedChapterId === input.chapter.id && evidenceQuotes.length > 0);
    const unappliedReason = !appliedInThisChapter && (!staleEvidence || verifiedForExactCurrentProse)
      ? (chapterResolution
        ? (chapterResolution.status === "defer" && !resolutionHashMismatch ? (chapterResolution.unappliedReason ?? null) : null)
        : (!hasPerChapterResolutions
          && (decodedResolution.deferredChapterOrder == null || decodedResolution.deferredChapterOrder === input.chapter.order)
          ? (decodedResolution.unappliedReason ?? null)
          : null))
      : null;
    const deferredChapterOrder = chapterResolution?.status === "defer" && !resolutionHashMismatch
      ? chapterResolution.chapterOrder
      : (!appliedInThisChapter && !hasPerChapterResolutions ? decodedResolution.deferredChapterOrder : null);
    return {
      id: item.id,
      characterId: item.characterId,
      characterName: item.characterName,
      summary: item.summary,
      behaviorGuidance: item.behaviorGuidance,
      emotionalGuidance: item.emotionalGuidance,
      relationTension: item.relationTension,
      status: item.status,
      targetStartChapterOrder: item.targetStartChapterOrder,
      targetEndChapterOrder: item.targetEndChapterOrder,
      appliedInThisChapter,
      evidenceQuotes,
      ...(decodedEvidence.meta.impactTier ? { impactTier: decodedEvidence.meta.impactTier } : {}),
      ...(decodedEvidence.meta.sourceAuthorTurnId ? { sourceAuthorTurnId: decodedEvidence.meta.sourceAuthorTurnId } : {}),
      ...(decodedEvidence.meta.sourceCharacterTurnId ? { sourceCharacterTurnId: decodedEvidence.meta.sourceCharacterTurnId } : {}),
      ...(decodedEvidence.meta.sourceAuthorQuote ? { sourceAuthorQuote: decodedEvidence.meta.sourceAuthorQuote } : {}),
      ...(decodedEvidence.meta.sourceCharacterQuote ? { sourceCharacterQuote: decodedEvidence.meta.sourceCharacterQuote } : {}),
      ...(item.activatedAt ? { activatedAt: item.activatedAt.toISOString() } : {}),
      ...(unappliedReason ? { unappliedReason } : {}),
      ...(deferredChapterOrder ? { deferredChapterOrder } : {}),
    };
  });

  const characterChanges: ChapterChangeCharacterItem[] = (input.snapshot?.characterStates ?? [])
    .map((item) => ({
      characterId: item.characterId,
      characterName: item.characterName,
      summary: compact(item.summary) || compact(item.currentGoal) || compact(item.emotion),
      emotion: item.emotion,
      currentGoal: item.currentGoal,
    }))
    .filter((item) => Boolean(item.summary));

  const relationChanges: ChapterChangeRelationItem[] = (input.snapshot?.relationStates ?? [])
    .map((item) => ({
      sourceCharacterName: item.sourceCharacterName,
      targetCharacterName: item.targetCharacterName,
      summary: compact(item.summary),
    }))
    .filter((item) => Boolean(item.summary));

  const foreshadowMap = new Map<string, ChapterChangeForeshadowItem>();
  const classifyForeshadowKind = (
    setupChapterId: string | null | undefined,
    payoffChapterId: string | null | undefined,
    status: string,
  ): ChapterChangeForeshadowItem["kind"] => {
    if (payoffChapterId === input.chapter.id) return "paid_off";
    if (setupChapterId === input.chapter.id) return "setup";
    if (!payoffChapterId && status === "paid_off") return "paid_off";
    if (!setupChapterId && status === "setup") return "setup";
    return "updated";
  };
  for (const item of input.payoffItems) {
    const kind = classifyForeshadowKind(item.setupChapterId, item.payoffChapterId, item.currentStatus);
    const dedupeKey = item.title.trim().toLowerCase() || item.id;
    const rawQuotes = parseEvidenceStrings(item.evidenceJson);
    const verifiedQuotes = staleEvidence ? [] : filterQuotesPresentInProse(rawQuotes, input.chapter.content, 3);
    foreshadowMap.set(dedupeKey, {
      id: item.id,
      title: item.title,
      summary: compact(item.summary),
      status: item.currentStatus,
      kind,
      evidenceQuotes: verifiedQuotes,
    });
  }
  for (const item of input.snapshot?.foreshadowStates ?? []) {
    const dedupeKey = item.title.trim().toLowerCase() || item.id;
    if (foreshadowMap.has(dedupeKey)) continue;
    const kind = classifyForeshadowKind(item.setupChapterId, item.payoffChapterId, item.status);
    foreshadowMap.set(dedupeKey, {
      id: item.id,
      title: item.title,
      summary: compact(item.summary) || item.title,
      status: item.status,
      kind,
      evidenceQuotes: [],
    });
  }
  const foreshadowChanges = [...foreshadowMap.values()];

  const resourceChanges: ChapterChangeResourceItem[] = input.resourceItems.map((item) => ({
    id: item.id,
    name: item.name,
    summary: compact(item.summary),
    status: item.status,
    holderName: item.holderCharacterName || item.ownerName,
  }));

  const appliedInfluences = dialogueInfluences.filter((item) => item.appliedInThisChapter);
  const newForeshadows = foreshadowChanges.filter((item) => item.kind === "setup").length;
  const resolvedForeshadows = foreshadowChanges.filter((item) => item.kind === "paid_off").length;

  const highlightSourceKind = staleEvidence ? ("pending_check" as const) : ("confirmed_fact" as const);
  const highlights: ChapterChangeHighlight[] = [];
  for (const item of appliedInfluences) {
    if (highlights.length >= 3) break;
    highlights.push({
      id: `influence:${item.id}`,
      kind: "dialogue_influence",
      title: `${item.characterName} · 你的创作建议已体现`,
      detail: item.summary,
      evidenceQuotes: item.evidenceQuotes,
      characterId: item.characterId,
      sourceKind: "confirmed_fact",
      evidenceStatus: item.evidenceQuotes.length > 0 ? "verified" : "unverified",
    });
  }
  for (const item of foreshadowChanges.filter((entry) => entry.kind === "paid_off" || entry.kind === "setup")) {
    if (highlights.length >= 3) break;
    highlights.push({
      id: `foreshadow:${item.id}`,
      kind: "foreshadow",
      title: item.kind === "paid_off" ? `回收伏笔：${item.title}` : `新增伏笔：${item.title}`,
      detail: item.summary,
      evidenceQuotes: item.evidenceQuotes,
      sourceKind: highlightSourceKind,
      evidenceStatus: staleEvidence ? "stale" : item.evidenceQuotes.length > 0 ? "verified" : "unverified",
    });
  }
  for (const item of relationChanges) {
    if (highlights.length >= 3) break;
    highlights.push({
      id: `relation:${item.sourceCharacterName}:${item.targetCharacterName}`,
      kind: "relation",
      title: `人物关系：${item.sourceCharacterName} ↔ ${item.targetCharacterName}`,
      detail: item.summary,
      evidenceQuotes: [],
      sourceKind: highlightSourceKind,
      evidenceStatus: staleEvidence ? "stale" : "unverified",
    });
  }
  for (const item of characterChanges) {
    if (highlights.length >= 3) break;
    highlights.push({
      id: `character:${item.characterId}`,
      kind: "character",
      title: `人物变化：${item.characterName}`,
      detail: item.summary,
      evidenceQuotes: [],
      characterId: item.characterId,
      sourceKind: highlightSourceKind,
      evidenceStatus: staleEvidence ? "stale" : "unverified",
    });
  }

  const recap = staleRecap
    ? null
    : (compact(input.summaryText) || compact(input.snapshot?.summary) || null);

  // Build next-chapter basis (T09): up to 3 prioritized items distinguishing confirmed facts,
  // planned guidance/tasks, and pending checks, plus actual delivery receipt when N+1 is written.
  const targetChapterOrder = input.nextChapter?.order ?? (input.chapter.order + 1);
  const predictedItems: ChapterNextBasisItem[] = [];
  const pushBasis = (item: ChapterNextBasisItem) => {
    if (predictedItems.length >= 3) return;
    if (predictedItems.some((existing) => existing.id === item.id)) return;
    predictedItems.push(item);
  };

  if (staleEvidence) {
    pushBasis({
      id: `pending:sync:${input.chapter.id}`,
      sourceKind: "pending_check",
      category: "recap",
      title: pendingCharacterReview
        ? `第 ${input.chapter.order} 章待确认人物并同步`
        : syncStatus === "syncing"
          ? `第 ${input.chapter.order} 章资料整理中`
          : `第 ${input.chapter.order} 章最新正文待同步`,
      detail: pendingCharacterReview
        ? `请先在右侧导演台确认本章新发现的人物，确认并完成资料整理后，本章事实将作为第 ${targetChapterOrder} 章正式依据。`
        : failedSteps.length > 0
          ? `${failedSteps[0].label}失败，补做完成后第 ${targetChapterOrder} 章才会引用本章最新事实。`
          : syncStatus === "syncing"
            ? `本章资料正在整理中，完成后将自动作为第 ${targetChapterOrder} 章正式依据。`
            : manualEditedAfterSync
              ? `本章正文已修改，需补做资料同步后才能作为第 ${targetChapterOrder} 章正式依据。`
              : hasStaleVersionMismatch
                ? `本章正文版本已更新，需补做资料同步后才能作为第 ${targetChapterOrder} 章正式依据。`
                : `本章尚未完成资料同步，补做完成后将作为第 ${targetChapterOrder} 章正式依据。`,
      evidenceQuotes: [],
      verifiedAgainstCurrentProse: false,
    });
  }

  // Confirmed facts from current chapter (only when synced to current prose)
  if (!staleEvidence) {
    for (const item of foreshadowChanges.filter((entry) => entry.kind === "setup" || entry.kind === "updated")) {
      pushBasis({
        id: `basis:foreshadow:${item.id}`,
        sourceKind: "confirmed_fact",
        category: "foreshadow",
        title: `承接伏笔：${item.title}`,
        detail: item.summary,
        evidenceQuotes: item.evidenceQuotes,
        verifiedAgainstCurrentProse: item.evidenceQuotes.length > 0,
      });
    }
    for (const item of characterChanges) {
      pushBasis({
        id: `basis:character:${item.characterId}`,
        sourceKind: "confirmed_fact",
        category: "character",
        title: `人物新状态：${item.characterName}`,
        detail: item.summary,
        evidenceQuotes: [],
        verifiedAgainstCurrentProse: true,
        characterId: item.characterId,
      });
    }
    if (recap) {
      pushBasis({
        id: `basis:recap:${input.chapter.id}`,
        sourceKind: "confirmed_fact",
        category: "recap",
        title: `第 ${input.chapter.order} 章已同步剧情摘要`,
        detail: recap,
        evidenceQuotes: [],
        verifiedAgainstCurrentProse: true,
      });
    }
  }

  // Planned guidance targeting chapter N+1
  for (const influence of dialogueInfluences) {
    const targetsNext =
      (influence.status === "active" || influence.status === "applied")
      && influence.targetStartChapterOrder <= targetChapterOrder
      && influence.targetEndChapterOrder >= targetChapterOrder;
    if (!targetsNext) continue;
    pushBasis({
      id: `basis:influence:${influence.id}`,
      sourceKind: "planned",
      category: "dialogue_influence",
      title: `角色对话计划：${influence.characterName}`,
      detail: influence.behaviorGuidance || influence.summary,
      evidenceQuotes: influence.evidenceQuotes,
      verifiedAgainstCurrentProse: influence.evidenceQuotes.length > 0,
      characterId: influence.characterId,
    });
  }

  if (input.nextChapter?.taskSheet?.trim()) {
    pushBasis({
      id: `basis:plan:${input.nextChapter.id}`,
      sourceKind: "planned",
      category: "plan",
      title: `第 ${targetChapterOrder} 章写作任务`,
      detail: compact(input.nextChapter.taskSheet).slice(0, 180),
      evidenceQuotes: [],
      verifiedAgainstCurrentProse: false,
    });
  }

  let actualDelivery: ChapterNextActualDelivery | null = null;
  if (input.nextChapter?.hasProse) {
    const receipt = input.nextChapterDeliveryReceipt ?? null;
    if (receipt) {
      const omitted = [...receipt.omittedMaterials];
      const receiptTime = Date.parse(receipt.recordedAt);
      if (
        staleEvidence
        || (Number.isFinite(receiptTime) && input.chapter.updatedAt.getTime() > receiptTime)
      ) {
        omitted.unshift({
          id: `stale_previous_chapter:${input.chapter.id}`,
          label: `第 ${input.chapter.order} 章最新改动`,
          reason: staleEvidence
            ? "本章当前正文资料尚未同步完成，未进入第下一章正式上下文。"
            : `本章最新修改晚于第 ${targetChapterOrder} 章生成时间，当时送入模型的是更早版本。`,
        });
      }
      actualDelivery = {
        recorded: true,
        recordedAt: receipt.recordedAt || null,
        promptVersion: receipt.promptVersion || null,
        includedMaterials: receipt.includedMaterials,
        omittedMaterials: omitted,
        note: null,
      };
    } else {
      actualDelivery = {
        recorded: false,
        recordedAt: null,
        promptVersion: null,
        includedMaterials: [],
        omittedMaterials: [],
        note: `第 ${targetChapterOrder} 章正文已保存，暂无模型上下文送入回执（可能为手工编写或旧版本生成）。`,
      };
    }
  }

  const nextChapterBasis: ChapterNextChapterBasis = {
    targetChapterOrder,
    targetChapterId: input.nextChapter?.id ?? null,
    targetChapterTitle: input.nextChapter?.title ?? null,
    targetChapterWritten: Boolean(input.nextChapter?.hasProse),
    predictedItems,
    actualDelivery,
  };

  const retryableSteps: ChapterChangeSyncStepKey[] = syncSteps
    .filter((step) => step.retryable)
    .map((step) => step.key);

  const retrySync: ChapterChangeRetrySync = {
    canRetry: retryableSteps.length > 0,
    retryableSteps,
    hasPendingRestoreFollowUp: hasPendingRestoreFollowUp || hasPendingRestoreVoiceFollowUp,
  };

  return {
    novelId: input.novelId,
    chapterId: input.chapter.id,
    chapterOrder: input.chapter.order,
    chapterTitle: input.chapter.title,
    proseSaved: true,
    wordCount,
    contentHash,
    syncStatus,
    syncStatusMessage,
    recap,
    counts: {
      characterChanges: characterChanges.length,
      relationChanges: relationChanges.length,
      newForeshadows,
      resolvedForeshadows,
      resourceChanges: resourceChanges.length,
      appliedInfluences: appliedInfluences.length,
    },
    highlights,
    dialogueInfluences,
    characterChanges,
    relationChanges,
    foreshadowChanges,
    resourceChanges,
    syncSteps,
    evidenceFreshness,
    nextChapterBasis,
    retrySync,
  };
}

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
  const [manualSyncJob, timelineSyncJob, nextChapterDeliveryReceipt] = await Promise.all([
    manualPayload?.revision && canLookupSideEffectJob
      ? prisma.novelSideEffectJob.findUnique({
        where: { idempotencyKey: manualSyncJobKey(chapterId, manualPayload.revision, manualPayload.resumedReviewId) },
        select: { status: true, lastError: true, leaseExpiresAt: true, updatedAt: true },
      }).catch(() => null)
      : Promise.resolve(null),
    typeof timelineJobKey === "string" && timelineJobKey && canLookupSideEffectJob
      ? prisma.novelSideEffectJob.findUnique({
        where: { idempotencyKey: timelineJobKey },
        select: { status: true, lastError: true, leaseExpiresAt: true, updatedAt: true },
      }).catch(() => null)
      : Promise.resolve(null),
    nextChapterRow?.content?.trim()
      ? readChapterContextDeliveryReceipt(novelId, nextChapterRow.id)
      : Promise.resolve(null),
  ]);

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
    manualSyncJobMissing: Boolean(manualPayload?.revision && !manualSyncJob && canLookupSideEffectJob),
    timelineSyncJob,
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
