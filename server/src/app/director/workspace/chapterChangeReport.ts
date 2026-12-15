import type {
  ChapterChangeCharacterItem,
  ChapterChangeDialogueInfluence,
  ChapterChangeForeshadowItem,
  ChapterChangeHighlight,
  ChapterChangeRelationItem,
  ChapterChangeReport,
  ChapterChangeResourceItem,
  ChapterChangeSyncStatus,
} from "@ai-novel/shared/types/director/chapterChangeReport";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import { readActiveManuscriptChapters } from "../../../modules/novel/manuscript/application/ManuscriptIsolation";
import { MANUAL_CHAPTER_SYNC_TYPE } from "../../../services/novel/chapterEditor/synchronization";
import {
  decodeInfluenceEvidencePayload,
  decodeInfluenceResolutionPayload,
  filterQuotesPresentInProse,
  findChapterResolutionInPayload,
} from "../../../services/novel/characterDialogue/influenceMetadata";
import { buildChapterArtifactContentHash } from "../../../services/novel/runtime/artifactSync/contracts";
import { readPendingPostRestoreFollowUp } from "../../../services/novel/snapshot/snapshotPostRestoreFollowUp";

function compact(value: string | null | undefined): string {
  return String(value ?? "").replace(/\s+/g, " ").trim();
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
  checkpoints: Array<{
    contentHash: string;
    artifactType: string;
    status: string;
    sourceStage: string | null;
  }>;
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

export function buildChapterChangeReport(input: ChapterChangeReportSourceInput): ChapterChangeReport {
  const trimmed = input.chapter.content?.trim() ?? "";
  const proseSaved = trimmed.length > 0;
  const wordCount = proseSaved ? Array.from(trimmed).length : 0;
  const contentHash = proseSaved ? buildChapterArtifactContentHash(input.chapter.content!) : null;

  if (!proseSaved) {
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
    };
  }

  const currentCheckpoints = input.checkpoints.filter((cp) => cp.contentHash === contentHash);
  const olderCheckpoints = input.checkpoints.filter((cp) => cp.contentHash !== contentHash);
  const hasRunningCurrent = currentCheckpoints.some((cp) => cp.status === "running" || cp.status === "ready" || cp.status === "pending");
  const hasFailedCurrent = currentCheckpoints.some((cp) => cp.status === "failed");
  const hasOnlySupersededCurrent = currentCheckpoints.length > 0 && currentCheckpoints.every((cp) => cp.status === "superseded");
  const hasSucceededCurrent = currentCheckpoints.some((cp) => cp.status === "succeeded");
  const hasPendingRestoreFollowUp = Boolean(input.hasPendingRestoreFollowUp);
  const manualEditedAfterSync = Boolean(
    input.chapter.humanEditedAt
    && !currentCheckpoints.some((cp) => cp.artifactType === MANUAL_CHAPTER_SYNC_TYPE && cp.status === "succeeded")
    && (!input.snapshot || input.snapshot.updatedAt < input.chapter.humanEditedAt),
  );
  const hasStaleVersionMismatch = (currentCheckpoints.length === 0 && olderCheckpoints.length > 0) || hasOnlySupersededCurrent;

  let syncStatus: ChapterChangeSyncStatus = "complete";
  let syncStatusMessage = "正文已保存，章节资料已同步。";
  if (hasPendingRestoreFollowUp) {
    syncStatus = "partial";
    syncStatusMessage = "正文已恢复，但本章资料整理任务登记失败，请补做资料整理。";
  } else if (hasRunningCurrent) {
    syncStatus = "syncing";
    syncStatusMessage = "正文已保存，章节资料整理中。";
  } else if (hasFailedCurrent || manualEditedAfterSync || hasStaleVersionMismatch) {
    syncStatus = "partial";
    syncStatusMessage = manualEditedAfterSync
      ? "正文已手动更新，部分章节资料待重新核对。"
      : "正文已保存，部分资料待核对。";
  } else if (!hasSucceededCurrent && !input.snapshot && !input.summaryText) {
    syncStatus = "partial";
    syncStatusMessage = "正文已保存，等待同步章节变化记录。";
  }

  const staleEvidence =
    hasPendingRestoreFollowUp
    || hasRunningCurrent
    || hasFailedCurrent
    || manualEditedAfterSync
    || hasStaleVersionMismatch;
  const staleRecap =
    staleEvidence
    || (!hasSucceededCurrent && input.checkpoints.length > 0);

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
    const evidenceQuotes = staleEvidence ? [] : chapterQuotes;
    const appliedInThisChapter = chapterResolution
      ? (chapterResolution.status === "applied" && !resolutionHashMismatch && evidenceQuotes.length > 0)
      : (!hasPerChapterResolutions && item.status === "applied" && item.resolvedChapterId === input.chapter.id && evidenceQuotes.length > 0);
    const unappliedReason = !appliedInThisChapter && !staleEvidence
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
    foreshadowMap.set(dedupeKey, {
      id: item.id,
      title: item.title,
      summary: compact(item.summary),
      status: item.currentStatus,
      kind,
      evidenceQuotes: staleEvidence ? [] : parseEvidenceStrings(item.evidenceJson),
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
    });
  }

  const recap = staleRecap
    ? null
    : (compact(input.summaryText) || compact(input.snapshot?.summary) || null);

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
  };
}

/** Read-only chapter change projection from saved prose, sync receipts, and state tables; zero extra LLM calls. */
export async function readChapterChangeReport(novelId: string, chapterId: string): Promise<ChapterChangeReport> {
  const chapter = await prisma.chapter.findFirst({
    where: { id: chapterId, novelId },
    select: { id: true, order: true, title: true, content: true, humanEditedAt: true, updatedAt: true },
  });
  if (!chapter) {
    throw new AppError("章节不存在。", 404);
  }
  const activeChapters = await readActiveManuscriptChapters(prisma, novelId);
  if (activeChapters && !activeChapters.some((item) => item.id === chapterId)) {
    throw new AppError("本章已停用。", 409);
  }

  const [summaryRow, snapshotRow, checkpoints, payoffItems, resourceItems, dialogueInfluences, pendingFollowUp] = await Promise.all([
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
      select: { contentHash: true, artifactType: true, status: true, sourceStage: true },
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
            targetStartChapterOrder: { lte: chapter.order },
            targetEndChapterOrder: { gte: chapter.order },
          },
        ],
      },
      orderBy: [{ appliedAt: "desc" }, { updatedAt: "desc" }],
      take: 16,
      include: { character: { select: { name: true } } },
    }),
    readPendingPostRestoreFollowUp(novelId, chapterId),
  ]);

  const currentContentHash = chapter.content?.trim()
    ? buildChapterArtifactContentHash(chapter.content)
    : null;
  const hasPendingRestoreFollowUp = Boolean(
    pendingFollowUp
    && currentContentHash
    && pendingFollowUp.contentHash === currentContentHash
    && pendingFollowUp.failedTasks.some((task) => task.task === "chapter_artifact_sync"),
  );

  return buildChapterChangeReport({
    novelId,
    chapter,
    summaryText: summaryRow?.summary ?? null,
    summaryUpdatedAt: summaryRow?.updatedAt ?? null,
    hasPendingRestoreFollowUp,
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
