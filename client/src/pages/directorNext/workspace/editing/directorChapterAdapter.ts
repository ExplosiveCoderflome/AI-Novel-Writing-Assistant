import type { Chapter, RevisionIssueSource } from "@ai-novel/shared/types/novel";
import type { DirectorWorkspaceChapterProse } from "@ai-novel/shared/types/director/workspaceStatus";
import { chapterParagraphs, normalizeChapterText } from "@ai-novel/shared/types/chapterEditor/document";
import { locateEvidenceParagraph } from "../changes/proseEvidenceLocate.ts";

export interface DirectorEditorRevisionFocus {
  key: string;
  title: string;
  detail?: string;
  instruction: string;
  quote?: string | null;
  paragraph?: number | null;
  /** Zero-based occurrence to select when the quote appears more than once. */
  quoteOccurrenceIndex?: number;
  /** Optional second-draft proposal ID so saving marks the proposal `modified_unverified`. */
  proposalId?: string;
  source?: RevisionIssueSource;
  readerFeedback?: string | null;
  keepFacts?: string[];
  affectedChapterOrders?: number[];
}

export interface DirectorEditorRevisionQueueItem {
  chapterId: string;
  chapterOrder: number;
  chapterTitle?: string;
  focus: DirectorEditorRevisionFocus;
}

export type DirectorEditorLeaveAction =
  | "blocked_busy"
  | "confirm_leave"
  | "close_immediately";

export function resolveDirectorEditorLeaveAction(state: {
  isDirty: boolean;
  isBusy: boolean;
  hasCandidate: boolean;
}): DirectorEditorLeaveAction {
  if (state.isBusy) {
    return "blocked_busy";
  }
  if (state.isDirty || state.hasCandidate) {
    return "confirm_leave";
  }
  return "close_immediately";
}

/** SessionStorage key used by `useChapterDraft` for tab-scoped unsaved prose. */
export function chapterEditorDraftStorageRawKey(novelId: string, chapterId: string): string {
  return `ai-novel:chapter-draft:v1:${novelId}:${chapterId}`;
}

/**
 * Drop the tab-scoped unsaved draft so a same-chapter remount cannot restore discarded edits
 * when the author confirms "abandon unsaved changes" and jumps to the next revision issue.
 */
export function discardChapterEditorDraftStorage(input: {
  novelId: string;
  chapterId: string;
  storage?: Pick<Storage, "removeItem"> | null;
  scopeKey?: (key: string) => string;
}): void {
  const storage = input.storage ?? (typeof sessionStorage === "undefined" ? null : sessionStorage);
  if (!storage) return;
  const rawKey = chapterEditorDraftStorageRawKey(input.novelId, input.chapterId);
  const key = input.scopeKey ? input.scopeKey(rawKey) : rawKey;
  try {
    storage.removeItem(key);
  } catch {
    // Storage can be unavailable in private mode; remount still clears in-memory editor state.
  }
}

/** Stable React mount key so same-chapter queue navigation remounts a clean editor session. */
export function buildDirectorChapterEditorMountKey(input: {
  novelId: string;
  chapterId: string;
  revisionSessionEpoch: number;
}): string {
  return `${input.novelId}:${input.chapterId}:${input.revisionSessionEpoch}`;
}

export function toEditorChapterFromWorkspaceProse(
  novelId: string,
  prose: DirectorWorkspaceChapterProse,
): Chapter {
  const updatedAt = prose.updatedAt;
  const generationState = prose.status === "completed"
    ? "approved"
    : prose.hasContent
      ? "drafted"
      : "planned";
  const chapterStatus = prose.status === "generating"
    ? "generating"
    : prose.status === "completed"
      ? "completed"
      : prose.hasContent
        ? "pending_review"
        : "unplanned";
  return {
    id: prose.id,
    novelId,
    title: prose.title,
    content: prose.content ?? "",
    order: prose.order,
    generationState,
    chapterStatus,
    targetWordCount: prose.executionPlan?.targetWordCount ?? null,
    taskSheet: prose.executionPlan?.taskSheet ?? null,
    sceneCards: prose.executionPlan?.sceneCards ?? null,
    mustAvoid: prose.executionPlan?.mustAvoid ?? null,
    riskFlags: prose.qualityDebt ? JSON.stringify({ qualityDebt: prose.qualityDebt }) : null,
    authorProvenance: prose.authorProvenance,
    humanEditedAt: prose.humanEditedAt,
    createdAt: updatedAt,
    updatedAt,
  };
}

/**
 * Resolves a stage-recap quote or explicit paragraph hint into a 1-based paragraph number
 * aligned with `chapterParagraphs` / `getParagraphSelection` coordinates.
 * Returns null when a quote was provided but no longer matches the manuscript, avoiding
 * falsely selecting an unrelated paragraph.
 */
export function resolveRevisionFocusParagraph(
  content: string,
  focus: Pick<DirectorEditorRevisionFocus, "quote" | "paragraph" | "quoteOccurrenceIndex">,
): { paragraph: number; matchedByQuote: boolean } | null {
  const editorParagraphs = chapterParagraphs(content);
  const nonEmptyParagraphs = editorParagraphs
    .map((item) => ({ index: item.index - 1, paragraph: item.index, text: item.text.trim() }))
    .filter((item) => item.text.length > 0);
  if (nonEmptyParagraphs.length === 0) {
    return null;
  }

  const quote = focus.quote?.trim();
  if (quote && focus.quoteOccurrenceIndex !== undefined) {
    // Match verifyExactQuoteInProse: every overlapping start counts, including "哈哈" inside "哈哈哈".
    const normalized = normalizeChapterText(content);
    const hits: number[] = [];
    let cursor = 0;
    while (cursor <= normalized.length - quote.length) {
      const idx = normalized.indexOf(quote, cursor);
      if (idx < 0) break;
      const paragraph = editorParagraphs.find((item) => idx >= item.from && idx < item.to);
      if (paragraph) hits.push(paragraph.index);
      cursor = idx + 1;
    }
    if (hits.length > 0) {
      return { paragraph: hits[focus.quoteOccurrenceIndex % hits.length], matchedByQuote: true };
    }
  }
  if (quote) {
    const located = locateEvidenceParagraph(nonEmptyParagraphs, [quote]);
    if (located && Number.isInteger(located.paragraphIndex)) {
      return { paragraph: located.paragraphIndex + 1, matchedByQuote: true };
    }
    if (typeof focus.paragraph === "number" && Number.isInteger(focus.paragraph)) {
      const explicit = editorParagraphs.find((item) => item.index === focus.paragraph && item.text.trim().length > 0);
      if (explicit) {
        return { paragraph: explicit.index, matchedByQuote: false };
      }
    }
    return null;
  }

  if (typeof focus.paragraph === "number" && Number.isInteger(focus.paragraph)) {
    const explicit = editorParagraphs.find((item) => item.index === focus.paragraph && item.text.trim().length > 0);
    if (explicit) {
      return { paragraph: explicit.index, matchedByQuote: false };
    }
    const clampedIndex = Math.max(0, Math.min(nonEmptyParagraphs.length - 1, focus.paragraph - 1));
    return { paragraph: nonEmptyParagraphs[clampedIndex].paragraph, matchedByQuote: false };
  }

  return null;
}
