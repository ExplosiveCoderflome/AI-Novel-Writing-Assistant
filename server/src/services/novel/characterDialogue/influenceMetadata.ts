import type { CharacterDialogueInfluenceImpactTier } from "@ai-novel/shared/types/characterDialogue";

export interface StoredInfluenceEvidenceMetadata {
  impactTier?: CharacterDialogueInfluenceImpactTier;
  mediumTermRelationFocus?: string | null;
  mediumTermStageGoal?: string | null;
  longTermBookEditPrompt?: string | null;
  sourceAuthorTurnId?: string | null;
  sourceCharacterTurnId?: string | null;
  sourceAuthorQuote?: string | null;
  sourceCharacterQuote?: string | null;
}

export interface StoredChapterResolutionEntry {
  chapterId: string;
  chapterOrder: number;
  contentHash?: string | null;
  status: "applied" | "defer";
  quotes: string[];
  unappliedReason?: string | null;
  recordedAt: string;
}

export interface StoredInfluenceResolutionPayload {
  quotes: string[];
  unappliedReason?: string | null;
  deferredChapterOrder?: number | null;
  chapterResolutions?: StoredChapterResolutionEntry[];
}

function compact(value: string | null | undefined, maxLen = 280): string | null {
  const normalized = String(value ?? "").replace(/\s+/g, " ").trim();
  if (!normalized) return null;
  return normalized.length <= maxLen ? normalized : `${normalized.slice(0, maxLen - 1)}…`;
}

function normalizeStringList(items: unknown, max = 4): string[] {
  if (!Array.isArray(items)) return [];
  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const raw of items) {
    const text = compact(typeof raw === "string" ? raw : "", 240);
    if (!text || seen.has(text)) continue;
    seen.add(text);
    deduped.push(text);
    if (deduped.length >= max) break;
  }
  return deduped;
}

function normalizeImpactTier(value: unknown): CharacterDialogueInfluenceImpactTier | undefined {
  if (value === "short_term" || value === "medium_term" || value === "long_term") {
    return value;
  }
  return undefined;
}

export function encodeInfluenceEvidencePayload(
  evidence: readonly string[],
  meta?: StoredInfluenceEvidenceMetadata,
): string {
  const items = normalizeStringList(evidence, 4);
  if (!meta) {
    return JSON.stringify(items);
  }
  const cleanMeta: StoredInfluenceEvidenceMetadata = {
    ...(normalizeImpactTier(meta.impactTier) ? { impactTier: normalizeImpactTier(meta.impactTier) } : {}),
    ...(compact(meta.mediumTermRelationFocus, 240) ? { mediumTermRelationFocus: compact(meta.mediumTermRelationFocus, 240) } : {}),
    ...(compact(meta.mediumTermStageGoal, 240) ? { mediumTermStageGoal: compact(meta.mediumTermStageGoal, 240) } : {}),
    ...(compact(meta.longTermBookEditPrompt, 420) ? { longTermBookEditPrompt: compact(meta.longTermBookEditPrompt, 420) } : {}),
    ...(compact(meta.sourceAuthorTurnId, 120) ? { sourceAuthorTurnId: compact(meta.sourceAuthorTurnId, 120) } : {}),
    ...(compact(meta.sourceCharacterTurnId, 120) ? { sourceCharacterTurnId: compact(meta.sourceCharacterTurnId, 120) } : {}),
    ...(compact(meta.sourceAuthorQuote, 240) ? { sourceAuthorQuote: compact(meta.sourceAuthorQuote, 240) } : {}),
    ...(compact(meta.sourceCharacterQuote, 240) ? { sourceCharacterQuote: compact(meta.sourceCharacterQuote, 240) } : {}),
  };
  if (Object.keys(cleanMeta).length === 0) {
    return JSON.stringify(items);
  }
  return JSON.stringify({ items, meta: cleanMeta });
}

export function decodeInfluenceEvidencePayload(raw: string | null | undefined): {
  evidence: string[];
  meta: StoredInfluenceEvidenceMetadata;
} {
  if (!raw?.trim()) {
    return { evidence: [], meta: {} };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return { evidence: normalizeStringList(parsed, 4), meta: {} };
    }
    if (parsed && typeof parsed === "object") {
      const record = parsed as { items?: unknown; meta?: Record<string, unknown> };
      const rawMeta = record.meta && typeof record.meta === "object" ? record.meta : {};
      return {
        evidence: normalizeStringList(record.items, 4),
        meta: {
          impactTier: normalizeImpactTier(rawMeta.impactTier),
          mediumTermRelationFocus: compact(typeof rawMeta.mediumTermRelationFocus === "string" ? rawMeta.mediumTermRelationFocus : null, 240),
          mediumTermStageGoal: compact(typeof rawMeta.mediumTermStageGoal === "string" ? rawMeta.mediumTermStageGoal : null, 240),
          longTermBookEditPrompt: compact(typeof rawMeta.longTermBookEditPrompt === "string" ? rawMeta.longTermBookEditPrompt : null, 420),
          sourceAuthorTurnId: compact(typeof rawMeta.sourceAuthorTurnId === "string" ? rawMeta.sourceAuthorTurnId : null, 120),
          sourceCharacterTurnId: compact(typeof rawMeta.sourceCharacterTurnId === "string" ? rawMeta.sourceCharacterTurnId : null, 120),
          sourceAuthorQuote: compact(typeof rawMeta.sourceAuthorQuote === "string" ? rawMeta.sourceAuthorQuote : null, 240),
          sourceCharacterQuote: compact(typeof rawMeta.sourceCharacterQuote === "string" ? rawMeta.sourceCharacterQuote : null, 240),
        },
      };
    }
  } catch {
    // Fallback to empty
  }
  return { evidence: [], meta: {} };
}

function normalizeChapterResolutions(raw: unknown): StoredChapterResolutionEntry[] {
  if (!Array.isArray(raw)) return [];
  const entries: StoredChapterResolutionEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const chapterId = compact(typeof record.chapterId === "string" ? record.chapterId : null, 120);
    const chapterOrder = typeof record.chapterOrder === "number" && Number.isInteger(record.chapterOrder) && record.chapterOrder > 0
      ? record.chapterOrder
      : null;
    const status = record.status === "applied" || record.status === "defer" ? record.status : null;
    if (!chapterId || !chapterOrder || !status) continue;
    entries.push({
      chapterId,
      chapterOrder,
      ...(compact(typeof record.contentHash === "string" ? record.contentHash : null, 120)
        ? { contentHash: compact(String(record.contentHash), 120) }
        : {}),
      status,
      quotes: normalizeStringList(record.quotes, 3),
      ...(compact(typeof record.unappliedReason === "string" ? record.unappliedReason : null, 260)
        ? { unappliedReason: compact(String(record.unappliedReason), 260) }
        : {}),
      recordedAt: compact(typeof record.recordedAt === "string" ? record.recordedAt : null, 60) ?? new Date(0).toISOString(),
    });
  }
  return entries.slice(-24);
}

export function encodeInfluenceResolutionPayload(payload: StoredInfluenceResolutionPayload): string {
  const quotes = normalizeStringList(payload.quotes, 3);
  const unappliedReason = compact(payload.unappliedReason, 260);
  const deferredChapterOrder = typeof payload.deferredChapterOrder === "number" && Number.isInteger(payload.deferredChapterOrder) && payload.deferredChapterOrder > 0
    ? payload.deferredChapterOrder
    : null;
  const chapterResolutions = normalizeChapterResolutions(payload.chapterResolutions);
  // Only compact to a bare quote array when no chapter contentHash is present (legacy unit mocks);
  // whenever contentHash is recorded, preserve chapterResolutions so subsequent prose rewrites
  // immediately invalidate stale quotes on resync.
  const isSingleDirectApplied = !unappliedReason
    && !deferredChapterOrder
    && (chapterResolutions.length === 0
      || (chapterResolutions.length === 1
        && chapterResolutions[0].status === "applied"
        && !chapterResolutions[0].contentHash));
  if (isSingleDirectApplied) {
    return JSON.stringify(quotes);
  }
  return JSON.stringify({
    quotes,
    ...(unappliedReason ? { unappliedReason } : {}),
    ...(deferredChapterOrder ? { deferredChapterOrder } : {}),
    ...(chapterResolutions.length > 0 ? { chapterResolutions } : {}),
  });
}

export function decodeInfluenceResolutionPayload(raw: string | null | undefined): StoredInfluenceResolutionPayload {
  if (!raw?.trim()) {
    return { quotes: [], unappliedReason: null, deferredChapterOrder: null, chapterResolutions: [] };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return {
        quotes: normalizeStringList(parsed, 3),
        unappliedReason: null,
        deferredChapterOrder: null,
        chapterResolutions: [],
      };
    }
    if (parsed && typeof parsed === "object") {
      const record = parsed as {
        quotes?: unknown;
        unappliedReason?: unknown;
        deferredChapterOrder?: unknown;
        chapterResolutions?: unknown;
      };
      return {
        quotes: normalizeStringList(record.quotes, 3),
        unappliedReason: compact(typeof record.unappliedReason === "string" ? record.unappliedReason : null, 260),
        deferredChapterOrder: typeof record.deferredChapterOrder === "number" && Number.isInteger(record.deferredChapterOrder) && record.deferredChapterOrder > 0
          ? record.deferredChapterOrder
          : null,
        chapterResolutions: normalizeChapterResolutions(record.chapterResolutions),
      };
    }
  } catch {
    // Fallback to empty
  }
  return { quotes: [], unappliedReason: null, deferredChapterOrder: null, chapterResolutions: [] };
}

/**
 * Upserts a chapter-scoped resolution entry (applied or defer) into an influence's
 * resolutionEvidenceJson without erasing earlier chapters' defer/applied history.
 */
export function upsertChapterInfluenceResolutionPayload(
  existingRaw: string | null | undefined,
  entry: {
    chapterId: string;
    chapterOrder: number;
    contentHash?: string | null;
    status: "applied" | "defer";
    quotes: readonly string[];
    unappliedReason?: string | null;
    recordedAt?: string;
  },
): string {
  const existing = decodeInfluenceResolutionPayload(existingRaw);
  const nextEntry: StoredChapterResolutionEntry = {
    chapterId: entry.chapterId,
    chapterOrder: entry.chapterOrder,
    ...(entry.contentHash ? { contentHash: entry.contentHash } : {}),
    status: entry.status,
    quotes: normalizeStringList(entry.quotes, 3),
    ...(compact(entry.unappliedReason, 260) ? { unappliedReason: compact(entry.unappliedReason, 260) } : {}),
    recordedAt: entry.recordedAt ?? new Date().toISOString(),
  };
  const merged = [
    ...(existing.chapterResolutions ?? []).filter((item) => item.chapterId !== entry.chapterId),
    nextEntry,
  ].sort((a, b) => a.chapterOrder - b.chapterOrder);

  return encodeInfluenceResolutionPayload({
    quotes: entry.status === "applied" ? nextEntry.quotes : existing.quotes,
    unappliedReason: entry.status === "defer" ? (nextEntry.unappliedReason ?? null) : existing.unappliedReason,
    deferredChapterOrder: entry.status === "defer" ? entry.chapterOrder : existing.deferredChapterOrder,
    chapterResolutions: merged,
  });
}

export function filterQuotesPresentInProse(
  quotes: readonly string[],
  chapterContent: string | null | undefined,
  maxItems = 3,
): string[] {
  const normalizedProse = String(chapterContent ?? "").replace(/\s+/g, "");
  if (!normalizedProse) return [];
  const seen = new Set<string>();
  const verified: string[] = [];
  for (const raw of quotes) {
    const trimmed = String(raw ?? "").trim();
    const compactQuote = trimmed.replace(/\s+/g, "");
    if (!trimmed || !compactQuote || seen.has(trimmed)) continue;
    if (!normalizedProse.includes(compactQuote)) continue;
    seen.add(trimmed);
    verified.push(trimmed);
    if (verified.length >= maxItems) break;
  }
  return verified;
}

export function findChapterResolutionInPayload(
  decoded: StoredInfluenceResolutionPayload,
  chapterId: string,
  _chapterOrder?: number,
): StoredChapterResolutionEntry | null {
  const entries = decoded.chapterResolutions ?? [];
  // Match strictly by chapterId so reordering or swapping chapters never causes another
  // chapter at the same order to inherit an old chapter's applied/deferred resolution.
  return entries.find((item) => item.chapterId === chapterId) ?? null;
}
