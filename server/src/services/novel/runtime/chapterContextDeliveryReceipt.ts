import { createHash, randomUUID } from "node:crypto";
import type {
  ChapterNextDeliveryMaterial,
  ChapterNextOmittedMaterial,
} from "@ai-novel/shared/types/director/chapterChangeReport";
import {
  CHAPTER_CONTEXT_DELIVERY_RECEIPT_TYPE,
  CHAPTER_INVOCATION_RECEIPT_LOG_TYPE,
} from "../../../modules/director";
import { prisma } from "../../../db/prisma";
import {
  formatContextGroupLabel,
  resolveContextGroupLabel,
} from "../../../prompting/context/contextGroupLabels";

export { CHAPTER_CONTEXT_DELIVERY_RECEIPT_TYPE, CHAPTER_INVOCATION_RECEIPT_LOG_TYPE };

export interface StoredChapterContextDeliveryReceipt {
  chapterId: string;
  promptId: string;
  promptVersion: string;
  stage: string | null;
  recordedAt: string;
  includedMaterials: ChapterNextDeliveryMaterial[];
  omittedMaterials: ChapterNextOmittedMaterial[];
}

export interface ChapterInvocationReceiptEntry extends StoredChapterContextDeliveryReceipt {
  invocationId: string;
  chainId: string | null;
  parentInvocationId: string | null;
  attemptNumber: number;
  triggerReason: string | null;
  provider: string | null;
  model: string | null;
  fallbackUsed: boolean;
  status: "completed" | "failed";
  contextFingerprint: string;
  inputFingerprint: string;
  renderedPromptChars: number | null;
  errorSummary: string | null;
}

export interface ChapterInvocationReceiptDiff {
  leftInvocationId: string;
  rightInvocationId: string;
  stageChange: string;
  modelChanged: boolean;
  contextFingerprintChanged: boolean;
  addedMaterialIds: string[];
  removedMaterialIds: string[];
  newlyOmittedMaterialIds: string[];
  recoveredMaterialIds: string[];
}

const STAGE_PRECEDENCE: Record<string, number> = {
  writer_draft: 10,
  chapter_initial_draft: 10,
  writer_extend: 20,
  length_recovery: 20,
  chapter_repair: 30,
  writer_repair: 30,
  chapter_acceptance: 40,
};

function stageRank(stage: string | null | undefined): number {
  if (!stage) return 0;
  return STAGE_PRECEDENCE[stage] ?? 15;
}

function sanitizeReceiptText(text: string): string {
  return text
    .replace(/(Bearer\s+)[A-Za-z0-9._\-+/=]+/gi, "$1[REDACTED]")
    .replace(/\b(sk-[A-Za-z0-9_\-]{8,})\b/g, "[REDACTED_KEY]")
    .replace(/((?:api[_-]?key|authorization|x-api-key)\s*[:=]\s*)([^\s,;]+)/gi, "$1[REDACTED]");
}

function computeFingerprint(payload: unknown): string {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex").slice(0, 24);
}

/** Truncated SHA-256 of block content for Level-1 equal-length change detection. */
export function hashContextBlockContent(content: string): string {
  return createHash("sha256").update(String(content ?? "")).digest("hex").slice(0, 24);
}

export function formatContextMaterialLabel(blockId: string, group?: string | null): string {
  const normalizedId = blockId.trim();
  const normalizedGroup = (group ?? "").trim();
  if (normalizedId.startsWith("custom_slot:")) {
    return "自定义提示词补充";
  }
  if (normalizedGroup) {
    const groupExact = formatContextGroupLabel(normalizedGroup);
    if (groupExact !== normalizedGroup) {
      return groupExact;
    }
    const groupResolved = resolveContextGroupLabel(normalizedGroup);
    if (groupResolved) {
      return groupResolved;
    }
  }
  if (normalizedId) {
    const idResolved = resolveContextGroupLabel(normalizedId);
    if (idResolved) {
      return idResolved;
    }
  }
  return normalizedGroup || normalizedId;
}

function receiptRowId(novelId: string, chapterId: string): string {
  return `${novelId}:${CHAPTER_CONTEXT_DELIVERY_RECEIPT_TYPE}:${chapterId}`;
}

function invocationRowId(novelId: string, chapterId: string, invocationId: string): string {
  return `${novelId}:${CHAPTER_INVOCATION_RECEIPT_LOG_TYPE}:${chapterId}:${invocationId}`;
}

function invocationScope(chapterId: string, invocationId: string): string {
  return `${chapterId}:${invocationId}`;
}

function compareSummaryPriority(
  left: Pick<StoredChapterContextDeliveryReceipt, "stage" | "recordedAt">,
  right: Pick<StoredChapterContextDeliveryReceipt, "stage" | "recordedAt">,
): number {
  const rankDiff = stageRank(left.stage) - stageRank(right.stage);
  if (rankDiff !== 0) return rankDiff;
  return (left.recordedAt || "").localeCompare(right.recordedAt || "");
}

/**
 * Selects completed invocations belonging ONLY to the latest logical generation run/round
 * (by `chainId` when present, or by chronological draft-reset boundaries when `chainId` is absent),
 * so a newer run's `writer_draft` is never overshadowed by an older run's `writer_extend`.
 */
function selectLatestRunCompletedCandidates(
  completed: readonly ChapterInvocationReceiptEntry[],
): ChapterInvocationReceiptEntry[] {
  if (completed.length <= 1) return [...completed];

  const groups = new Map<string, { entries: ChapterInvocationReceiptEntry[]; maxRecordedAt: string }>();
  const unchained: ChapterInvocationReceiptEntry[] = [];

  for (const item of completed) {
    const chainKey = item.chainId?.trim();
    if (chainKey) {
      const existing = groups.get(chainKey);
      if (existing) {
        existing.entries.push(item);
        if ((item.recordedAt || "") > existing.maxRecordedAt) {
          existing.maxRecordedAt = item.recordedAt || "";
        }
      } else {
        groups.set(chainKey, { entries: [item], maxRecordedAt: item.recordedAt || "" });
      }
    } else {
      unchained.push(item);
    }
  }

  if (unchained.length > 0) {
    const sorted = [...unchained].sort((a, b) => (a.recordedAt || "").localeCompare(b.recordedAt || ""));
    let roundIndex = 0;
    let prevStageRank = -1;
    for (const item of sorted) {
      const rank = stageRank(item.stage);
      if (prevStageRank >= 0 && rank <= prevStageRank) {
        roundIndex += 1;
      }
      prevStageRank = rank;
      const key = `__unchained_${roundIndex}`;
      const existing = groups.get(key);
      if (existing) {
        existing.entries.push(item);
        if ((item.recordedAt || "") > existing.maxRecordedAt) {
          existing.maxRecordedAt = item.recordedAt || "";
        }
      } else {
        groups.set(key, { entries: [item], maxRecordedAt: item.recordedAt || "" });
      }
    }
  }

  let latestGroup: { entries: ChapterInvocationReceiptEntry[]; maxRecordedAt: string } | null = null;
  for (const group of groups.values()) {
    if (!latestGroup || group.maxRecordedAt.localeCompare(latestGroup.maxRecordedAt) >= 0) {
      latestGroup = group;
    }
  }
  return latestGroup ? latestGroup.entries : [...completed];
}

function parseInvocationEntry(raw: string, chapterId: string): ChapterInvocationReceiptEntry | null {
  try {
    const parsed = JSON.parse(raw) as Partial<ChapterInvocationReceiptEntry>;
    if (!parsed || typeof parsed !== "object" || parsed.chapterId !== chapterId) {
      return null;
    }
    return {
      invocationId: typeof parsed.invocationId === "string" && parsed.invocationId ? parsed.invocationId : "legacy",
      chainId: typeof parsed.chainId === "string" ? parsed.chainId : null,
      parentInvocationId: typeof parsed.parentInvocationId === "string" ? parsed.parentInvocationId : null,
      attemptNumber: typeof parsed.attemptNumber === "number" && parsed.attemptNumber >= 1 ? parsed.attemptNumber : 1,
      chapterId: parsed.chapterId,
      promptId: typeof parsed.promptId === "string" ? parsed.promptId : "novel.chapter.writer",
      promptVersion: typeof parsed.promptVersion === "string" ? parsed.promptVersion : "v1",
      stage: typeof parsed.stage === "string" ? parsed.stage : null,
      triggerReason: typeof parsed.triggerReason === "string" ? parsed.triggerReason : null,
      provider: typeof parsed.provider === "string" ? parsed.provider : null,
      model: typeof parsed.model === "string" ? parsed.model : null,
      fallbackUsed: Boolean(parsed.fallbackUsed),
      status: parsed.status === "failed" ? "failed" : "completed",
      contextFingerprint: typeof parsed.contextFingerprint === "string" ? parsed.contextFingerprint : "",
      inputFingerprint: typeof parsed.inputFingerprint === "string" ? parsed.inputFingerprint : "",
      renderedPromptChars: typeof parsed.renderedPromptChars === "number" ? parsed.renderedPromptChars : null,
      errorSummary: typeof parsed.errorSummary === "string" ? parsed.errorSummary : null,
      recordedAt: typeof parsed.recordedAt === "string" ? parsed.recordedAt : "",
      includedMaterials: Array.isArray(parsed.includedMaterials) ? parsed.includedMaterials : [],
      omittedMaterials: Array.isArray(parsed.omittedMaterials) ? parsed.omittedMaterials : [],
    };
  } catch {
    return null;
  }
}

export async function recordChapterContextDeliveryReceipt(input: {
  novelId: string;
  chapterId: string;
  promptId: string;
  promptVersion: string;
  stage?: string | null;
  invocationId?: string | null;
  chainId?: string | null;
  parentInvocationId?: string | null;
  attemptNumber?: number | null;
  triggerReason?: string | null;
  provider?: string | null;
  model?: string | null;
  fallbackUsed?: boolean;
  status?: "completed" | "failed";
  renderedPromptChars?: number | null;
  renderedPromptHash?: string | null;
  errorSummary?: string | null;
  recordedAt?: string | null;
  selectedBlocks: ReadonlyArray<{ id: string; group: string; content: string; sourceVersion?: string | null }>;
  droppedBlockIds: readonly string[];
  summarizedBlockIds: readonly string[];
  allBlockGroupsById?: ReadonlyMap<string, string>;
}): Promise<ChapterInvocationReceiptEntry | null> {
  if (typeof prisma.directorNextArtifact?.upsert !== "function") {
    return null;
  }
  const summarizedSet = new Set(input.summarizedBlockIds);
  const includedMaterials: ChapterNextDeliveryMaterial[] = input.selectedBlocks.map((block) => {
    const contentHash = hashContextBlockContent(block.content);
    const sourceVersion = typeof block.sourceVersion === "string" && block.sourceVersion.trim()
      ? block.sourceVersion.trim()
      : null;
    return {
      id: block.id,
      label: formatContextMaterialLabel(block.id, block.group),
      group: block.group || null,
      chars: block.content.length,
      contentHash,
      ...(sourceVersion ? { sourceVersion } : {}),
      summarized: summarizedSet.has(block.id),
    };
  });
  const omittedMaterials: ChapterNextOmittedMaterial[] = input.droppedBlockIds.map((blockId) => {
    const group = input.allBlockGroupsById?.get(blockId) ?? null;
    return {
      id: blockId,
      label: formatContextMaterialLabel(blockId, group),
      reason: "受单章输入预算限制，按优先级裁剪省略。",
    };
  });

  const invocationId = (input.invocationId ?? "").trim() || randomUUID();
  const recordedAt = (input.recordedAt ?? "").trim() || new Date().toISOString();
  const status = input.status === "failed" ? "failed" : "completed";
  const contextFingerprint = computeFingerprint({
    included: includedMaterials.map((m) => ({
      id: m.id,
      group: m.group,
      chars: m.chars,
      contentHash: m.contentHash ?? null,
      sourceVersion: m.sourceVersion ?? null,
      summarized: m.summarized,
    })),
    omitted: omittedMaterials.map((m) => m.id),
  });
  const inputFingerprint = computeFingerprint({
    promptId: input.promptId,
    promptVersion: input.promptVersion,
    stage: input.stage ?? null,
    contextFingerprint,
    renderedPromptChars: input.renderedPromptChars ?? null,
    ...(input.renderedPromptHash ? { renderedPromptHash: input.renderedPromptHash } : {}),
  });

  const entry: ChapterInvocationReceiptEntry = {
    invocationId,
    chainId: input.chainId ?? null,
    parentInvocationId: input.parentInvocationId ?? null,
    attemptNumber: typeof input.attemptNumber === "number" && input.attemptNumber >= 1 ? input.attemptNumber : 1,
    chapterId: input.chapterId,
    promptId: input.promptId,
    promptVersion: input.promptVersion,
    stage: input.stage ?? null,
    triggerReason: input.triggerReason ?? null,
    provider: input.provider ?? null,
    model: input.model ?? null,
    fallbackUsed: Boolean(input.fallbackUsed),
    status,
    contextFingerprint,
    inputFingerprint,
    renderedPromptChars: typeof input.renderedPromptChars === "number" ? input.renderedPromptChars : null,
    errorSummary: input.errorSummary ? sanitizeReceiptText(input.errorSummary).slice(0, 240) : null,
    recordedAt,
    includedMaterials,
    omittedMaterials,
  };

  // 1. Persist per-invocation evidence row atomically (idempotent by invocationId).
  const entryContentRef = JSON.stringify(entry);
  const entryContentHash = createHash("sha256").update(entryContentRef).digest("hex").slice(0, 24);
  const entryId = invocationRowId(input.novelId, input.chapterId, invocationId);
  await prisma.directorNextArtifact.upsert({
    where: { id: entryId },
    create: {
      id: entryId,
      novelId: input.novelId,
      type: CHAPTER_INVOCATION_RECEIPT_LOG_TYPE,
      scope: invocationScope(input.chapterId, invocationId),
      version: 1,
      status: "confirmed",
      protectedUserContent: false,
      contentRef: entryContentRef,
      contentHash: entryContentHash,
    },
    update: {
      status: "confirmed",
      contentRef: entryContentRef,
      contentHash: entryContentHash,
    },
  });

  // 2. Reconcile backward-compatible chapter summary row strictly within the latest run/chain,
  //    then apply stage-order precedence inside that run. Failed attempts stay in detailed logs only.
  if (status === "completed") {
    const existingEntries = await readChapterInvocationReceipts(input.novelId, input.chapterId);
    const completedCandidates = existingEntries.filter((item) => item.status === "completed");
    const latestRunCandidates = selectLatestRunCompletedCandidates(completedCandidates);
    let winner: StoredChapterContextDeliveryReceipt = {
      chapterId: latestRunCandidates[0]?.chapterId ?? entry.chapterId,
      promptId: latestRunCandidates[0]?.promptId ?? entry.promptId,
      promptVersion: latestRunCandidates[0]?.promptVersion ?? entry.promptVersion,
      stage: latestRunCandidates[0]?.stage ?? entry.stage,
      recordedAt: latestRunCandidates[0]?.recordedAt ?? entry.recordedAt,
      includedMaterials: latestRunCandidates[0]?.includedMaterials ?? entry.includedMaterials,
      omittedMaterials: latestRunCandidates[0]?.omittedMaterials ?? entry.omittedMaterials,
    };
    for (const candidate of latestRunCandidates) {
      if (compareSummaryPriority(candidate, winner) > 0) {
        winner = {
          chapterId: candidate.chapterId,
          promptId: candidate.promptId,
          promptVersion: candidate.promptVersion,
          stage: candidate.stage,
          recordedAt: candidate.recordedAt,
          includedMaterials: candidate.includedMaterials,
          omittedMaterials: candidate.omittedMaterials,
        };
      }
    }

    const summaryContentRef = JSON.stringify(winner);
    const summaryContentHash = createHash("sha256").update(summaryContentRef).digest("hex").slice(0, 24);
    const summaryId = receiptRowId(input.novelId, input.chapterId);
    await prisma.directorNextArtifact.upsert({
      where: { id: summaryId },
      create: {
        id: summaryId,
        novelId: input.novelId,
        type: CHAPTER_CONTEXT_DELIVERY_RECEIPT_TYPE,
        scope: input.chapterId,
        version: 1,
        status: "confirmed",
        protectedUserContent: false,
        contentRef: summaryContentRef,
        contentHash: summaryContentHash,
      },
      update: {
        status: "confirmed",
        contentRef: summaryContentRef,
        contentHash: summaryContentHash,
      },
    });
  }

  return entry;
}

export async function readChapterContextDeliveryReceipt(
  novelId: string,
  chapterId: string,
): Promise<StoredChapterContextDeliveryReceipt | null> {
  if (typeof prisma.directorNextArtifact?.findUnique !== "function") {
    return null;
  }
  try {
    const row = await prisma.directorNextArtifact.findUnique({
      where: { id: receiptRowId(novelId, chapterId) },
      select: { contentRef: true },
    });
    if (!row?.contentRef) return null;
    const parsed = JSON.parse(row.contentRef) as Partial<StoredChapterContextDeliveryReceipt>;
    if (!parsed || typeof parsed !== "object" || parsed.chapterId !== chapterId) {
      return null;
    }
    return {
      chapterId: parsed.chapterId,
      promptId: typeof parsed.promptId === "string" ? parsed.promptId : "novel.chapter.writer",
      promptVersion: typeof parsed.promptVersion === "string" ? parsed.promptVersion : "v1",
      stage: typeof parsed.stage === "string" ? parsed.stage : null,
      recordedAt: typeof parsed.recordedAt === "string" ? parsed.recordedAt : "",
      includedMaterials: Array.isArray(parsed.includedMaterials) ? parsed.includedMaterials : [],
      omittedMaterials: Array.isArray(parsed.omittedMaterials) ? parsed.omittedMaterials : [],
    };
  } catch {
    return null;
  }
}

export async function readChapterInvocationReceipts(
  novelId: string,
  chapterId: string,
): Promise<ChapterInvocationReceiptEntry[]> {
  if (typeof prisma.directorNextArtifact?.findMany !== "function") {
    const legacy = await readChapterContextDeliveryReceipt(novelId, chapterId);
    return legacy ? [wrapLegacyReceipt(legacy)] : [];
  }
  try {
    const rows = await prisma.directorNextArtifact.findMany({
      where: {
        novelId,
        type: CHAPTER_INVOCATION_RECEIPT_LOG_TYPE,
        scope: { startsWith: `${chapterId}:` },
      },
      select: { contentRef: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    const entries = rows
      .map((row) => parseInvocationEntry(row.contentRef, chapterId))
      .filter((item): item is ChapterInvocationReceiptEntry => item !== null)
      .sort((a, b) => {
        const rankDiff = stageRank(a.stage) - stageRank(b.stage);
        if (rankDiff !== 0) return rankDiff;
        const timeDiff = (a.recordedAt || "").localeCompare(b.recordedAt || "");
        if (timeDiff !== 0) return timeDiff;
        return a.attemptNumber - b.attemptNumber;
      });
    if (entries.length > 0) {
      return entries;
    }
    const legacy = await readChapterContextDeliveryReceipt(novelId, chapterId);
    return legacy ? [wrapLegacyReceipt(legacy)] : [];
  } catch {
    return [];
  }
}

function wrapLegacyReceipt(legacy: StoredChapterContextDeliveryReceipt): ChapterInvocationReceiptEntry {
  return {
    ...legacy,
    invocationId: "legacy-summary",
    chainId: null,
    parentInvocationId: null,
    attemptNumber: 1,
    triggerReason: null,
    provider: null,
    model: null,
    fallbackUsed: false,
    status: "completed",
    contextFingerprint: "",
    inputFingerprint: "",
    renderedPromptChars: null,
    errorSummary: null,
  };
}

export function diffChapterInvocationReceipts(
  left: ChapterInvocationReceiptEntry,
  right: ChapterInvocationReceiptEntry,
): ChapterInvocationReceiptDiff {
  const leftIncluded = new Set(left.includedMaterials.map((m) => m.id));
  const rightIncluded = new Set(right.includedMaterials.map((m) => m.id));
  const leftOmitted = new Set(left.omittedMaterials.map((m) => m.id));
  const rightOmitted = new Set(right.omittedMaterials.map((m) => m.id));

  return {
    leftInvocationId: left.invocationId,
    rightInvocationId: right.invocationId,
    stageChange: `${left.stage ?? "unknown"} -> ${right.stage ?? "unknown"}`,
    modelChanged: `${left.provider ?? ""}:${left.model ?? ""}` !== `${right.provider ?? ""}:${right.model ?? ""}`,
    contextFingerprintChanged: left.contextFingerprint !== right.contextFingerprint,
    addedMaterialIds: [...rightIncluded].filter((id) => !leftIncluded.has(id)),
    removedMaterialIds: [...leftIncluded].filter((id) => !rightIncluded.has(id)),
    newlyOmittedMaterialIds: [...rightOmitted].filter((id) => !leftOmitted.has(id)),
    recoveredMaterialIds: [...leftOmitted].filter((id) => !rightOmitted.has(id) && rightIncluded.has(id)),
  };
}
