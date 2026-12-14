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

export interface StoredInfluenceResolutionPayload {
  quotes: string[];
  unappliedReason?: string | null;
  deferredChapterOrder?: number | null;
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

export function encodeInfluenceResolutionPayload(payload: StoredInfluenceResolutionPayload): string {
  const quotes = normalizeStringList(payload.quotes, 3);
  const unappliedReason = compact(payload.unappliedReason, 260);
  const deferredChapterOrder = typeof payload.deferredChapterOrder === "number" && Number.isInteger(payload.deferredChapterOrder) && payload.deferredChapterOrder > 0
    ? payload.deferredChapterOrder
    : null;
  if (!unappliedReason && !deferredChapterOrder) {
    return JSON.stringify(quotes);
  }
  return JSON.stringify({
    quotes,
    ...(unappliedReason ? { unappliedReason } : {}),
    ...(deferredChapterOrder ? { deferredChapterOrder } : {}),
  });
}

export function decodeInfluenceResolutionPayload(raw: string | null | undefined): StoredInfluenceResolutionPayload {
  if (!raw?.trim()) {
    return { quotes: [], unappliedReason: null, deferredChapterOrder: null };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return {
        quotes: normalizeStringList(parsed, 3),
        unappliedReason: null,
        deferredChapterOrder: null,
      };
    }
    if (parsed && typeof parsed === "object") {
      const record = parsed as { quotes?: unknown; unappliedReason?: unknown; deferredChapterOrder?: unknown };
      return {
        quotes: normalizeStringList(record.quotes, 3),
        unappliedReason: compact(typeof record.unappliedReason === "string" ? record.unappliedReason : null, 260),
        deferredChapterOrder: typeof record.deferredChapterOrder === "number" && Number.isInteger(record.deferredChapterOrder) && record.deferredChapterOrder > 0
          ? record.deferredChapterOrder
          : null,
      };
    }
  } catch {
    // Fallback to empty
  }
  return { quotes: [], unappliedReason: null, deferredChapterOrder: null };
}
