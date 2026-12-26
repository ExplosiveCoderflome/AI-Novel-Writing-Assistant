import type { ChapterChangeSyncStep } from "@ai-novel/shared/types/director/chapterChangeReport";
import {
  evaluateCurrentArtifactCheckpoints,
  isSuccessfulArtifactWrite,
  projectSyncCheckpoints,
  MANUAL_CHAPTER_SYNC_TYPE,
  TIMELINE_FINALIZATION_ARTIFACT_TYPE,
  TIMELINE_MANUAL_SYNC_MODE,
  type PendingBlockingCharacterReviewInfo,
} from "../../../../services/novel/chapterEditor/synchronization/contracts";
import {
  compact,
  extractCheckpointReason,
  type ChapterChangeReportCheckpointInput,
  type ChapterChangeReportJobStatusInput,
} from "./contracts";

export function formatPendingCharacterNames(info: PendingBlockingCharacterReviewInfo): string {
  const uniqueNames = Array.from(new Set(info.pendingNames));
  if (uniqueNames.length === 0) {
    return `${info.pendingCount} 位新人物`;
  }
  const preview = uniqueNames.slice(0, 3).join("、");
  return uniqueNames.length > 3 || info.pendingCount > 3
    ? `${preview}等 ${info.pendingCount} 位人物`
    : preview;
}

export function formatPendingCharacterReviewStepReason(info: PendingBlockingCharacterReviewInfo): string {
  return `本章新发现${formatPendingCharacterNames(info)}待确认，请先在右侧导演台处理。若导演已暂停，确认后仍需手动恢复创作。`;
}

export function formatPendingCharacterReviewStatusMessage(info: PendingBlockingCharacterReviewInfo): string {
  return `正文已保存，请先在右侧导演台确认本章新发现的人物（${formatPendingCharacterNames(info)}）。确认后会继续整理手动改稿的资料，已暂停的导演仍需手动恢复。`;
}

export function buildSyncSteps(input: {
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
  timelineSyncJobMissing?: boolean;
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
    const isSupersededOrStaleMarker = manualTimeline.status === "superseded" || manualTimeline.status === "stale";
    const jobExpired = !isSupersededOrStaleMarker && isJobLeaseExpired(input.timelineSyncJob);
    const jobOrphaned = !isSupersededOrStaleMarker
      && (Boolean(input.timelineSyncJobMissing) || input.timelineSyncJob?.status === "succeeded");
    const jobFailed = !isSupersededOrStaleMarker && (
      input.timelineSyncJob?.status === "failed"
      || input.timelineSyncJob?.status === "dead"
      || jobExpired
      || jobOrphaned
    );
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
          || (jobExpired || jobOrphaned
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

