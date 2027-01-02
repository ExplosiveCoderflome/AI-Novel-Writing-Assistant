import type { SecondDraftUndoEntry } from "@ai-novel/shared/types/novel/secondDraftEdit";

export interface PersistedSecondDraftUndoEntry extends SecondDraftUndoEntry {
  beforeAuthorProvenance?: string | null;
  beforeHumanEditedAt?: string | null;
  isWholeChapterRewrite?: boolean;
  targetQuote?: string;
  /** Only present for a single, explicitly selected passage. */
  targetOffset?: number;
  replacementText?: string;
}

export interface StoredSecondDraftSnapshotPayload {
  secondDraftUndoEntries?: PersistedSecondDraftUndoEntry[];
  secondDraftUndoneProposalIds?: string[];
  secondDraftUndoReceiptMeta?: {
    receiptId: string;
    appliedAt: string;
  };
  [key: string]: unknown;
}

export function parsePersistedUndoSnapshot(snapshotData: string): {
  payload: StoredSecondDraftSnapshotPayload;
  entries: PersistedSecondDraftUndoEntry[];
  undoneProposalIds: string[];
} | null {
  try {
    const parsed = JSON.parse(snapshotData) as StoredSecondDraftSnapshotPayload;
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.secondDraftUndoEntries)) {
      return null;
    }
    const undoneProposalIds = Array.isArray(parsed.secondDraftUndoneProposalIds)
      ? parsed.secondDraftUndoneProposalIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
      : [];
    return {
      payload: parsed,
      entries: parsed.secondDraftUndoEntries,
      undoneProposalIds,
    };
  } catch {
    return null;
  }
}

export function reconstructChapterContent(
  baselineContent: string,
  chapterEntries: readonly PersistedSecondDraftUndoEntry[],
  undoneIds: ReadonlySet<string>,
): { ok: true; content: string } | { ok: false } {
  let text = baselineContent;
  for (const entry of chapterEntries) {
    if (undoneIds.has(entry.proposalId)) {
      continue;
    }
    if (entry.isWholeChapterRewrite) {
      text = entry.replacementText ?? "";
      continue;
    }
    const targetQuote = entry.targetQuote ?? "";
    if (!targetQuote) {
      return { ok: false };
    }
    if (entry.targetOffset !== undefined) {
      const offset = entry.targetOffset;
      if (chapterEntries.length !== 1 || !Number.isSafeInteger(offset) || offset < 0
        || !text.startsWith(targetQuote, offset)) return { ok: false };
      text = text.slice(0, offset) + (entry.replacementText ?? "") + text.slice(offset + targetQuote.length);
      continue;
    }
    const idx = text.indexOf(targetQuote);
    if (idx < 0 || text.indexOf(targetQuote, idx + 1) >= 0) {
      return { ok: false };
    }
    text = `${text.slice(0, idx)}${entry.replacementText ?? ""}${text.slice(idx + targetQuote.length)}`;
  }
  return { ok: true, content: text };
}
