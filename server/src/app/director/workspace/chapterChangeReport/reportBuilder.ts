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
  ChapterChangeSyncStepKey,
  ChapterNextActualDelivery,
  ChapterNextBasisItem,
  ChapterNextChapterBasis,
  ChapterNextInvocationAttempt,
  ChapterNextInvocationAttemptDiff,
} from "@ai-novel/shared/types/director/chapterChangeReport";
import { diffChapterInvocationReceipts } from "../../../../services/novel/runtime/chapterContextDeliveryReceipt";
import {
  hashProductionContent,
  buildTimelineSyncContentHash,
  evaluateCurrentArtifactCheckpoints,
  findPendingBlockingCharacterReview,
  isSuccessfulArtifactWrite,
  projectSyncCheckpoints,
  MANUAL_CHAPTER_SYNC_TYPE,
} from "../../../../services/novel/chapterEditor/synchronization/contracts";
import {
  decodeInfluenceEvidencePayload,
  decodeInfluenceResolutionPayload,
  filterQuotesPresentInProse,
  findChapterResolutionInPayload,
} from "../../../../services/novel/characterDialogue/influenceMetadata";
import { buildChapterArtifactContentHash } from "../../../../services/novel/runtime/artifactSync/contracts";
import {
  compact,
  parseEvidenceStrings,
  type ChapterChangeReportSourceInput,
} from "./contracts";
import {
  buildSyncSteps,
  formatPendingCharacterReviewStatusMessage,
} from "./syncStepsProjection";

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
    timelineSyncJobMissing: input.timelineSyncJobMissing,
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
    const invocationReceipts = input.nextChapterInvocationReceipts ?? [];
    const sourceRoute = `/novels/${encodeURIComponent(input.novelId)}/workspace?chapterId=${encodeURIComponent(input.nextChapter.id)}`;
    const invocationAttempts: ChapterNextInvocationAttempt[] = invocationReceipts.map((entry) => ({
      invocationId: entry.invocationId,
      chainId: entry.chainId,
      parentInvocationId: entry.parentInvocationId,
      attemptNumber: entry.attemptNumber,
      stage: entry.stage,
      provider: entry.provider,
      model: entry.model,
      fallbackUsed: entry.fallbackUsed,
      status: entry.status,
      contextFingerprint: entry.contextFingerprint || undefined,
      triggerReason: entry.triggerReason,
      recordedAt: entry.recordedAt || undefined,
      errorSummary: entry.errorSummary,
      sourceRoute,
    }));
    const attemptDiffs: ChapterNextInvocationAttemptDiff[] = [];
    for (let index = 1; index < invocationReceipts.length; index += 1) {
      attemptDiffs.push(diffChapterInvocationReceipts(invocationReceipts[index - 1], invocationReceipts[index]));
    }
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
        invocationAttempts,
        attemptDiffs,
      };
    } else {
      actualDelivery = {
        recorded: false,
        recordedAt: null,
        promptVersion: null,
        includedMaterials: [],
        omittedMaterials: [],
        note: `第 ${targetChapterOrder} 章正文已保存，暂无模型上下文送入回执（可能为手工编写或旧版本生成）。`,
        invocationAttempts,
        attemptDiffs,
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

