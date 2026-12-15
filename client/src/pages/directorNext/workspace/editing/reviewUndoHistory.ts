import type { SavedFindingResolution } from "./reviewDraftStorage";

export type ReviewUndoActionKind =
  | "accept_suggestions"
  | "undo_paragraph"
  | "reapply_stale_draft"
  | "clear_restored";

export interface ReviewUndoEntry {
  id: string;
  chapterId: string;
  changedKeys: string[];
  previousFields: Record<string, string>;
  previousFindingResolutions?: Record<string, SavedFindingResolution | null>;
  kind: ReviewUndoActionKind;
}

const DEFAULT_MAX_UNDO_DEPTH = 40;

export function createReviewUndoEntry(input: {
  chapterId: string;
  currentFields: Record<string, string>;
  nextFields: Record<string, string>;
  kind: ReviewUndoActionKind;
  previousFindingResolutions?: Record<string, SavedFindingResolution | null>;
}): ReviewUndoEntry | null {
  const keys = new Set([
    ...Object.keys(input.currentFields),
    ...Object.keys(input.nextFields),
  ]);
  const changedKeys: string[] = [];
  const previousFields: Record<string, string> = {};
  for (const key of keys) {
    if (input.currentFields[key] !== input.nextFields[key]) {
      changedKeys.push(key);
      if (typeof input.currentFields[key] === "string") {
        previousFields[key] = input.currentFields[key];
      }
    }
  }
  const hasResolutionChanges = Boolean(
    input.previousFindingResolutions && Object.keys(input.previousFindingResolutions).length > 0,
  );
  if (changedKeys.length === 0 && !hasResolutionChanges) {
    return null;
  }
  return {
    id: `undo_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    chapterId: input.chapterId,
    changedKeys,
    previousFields,
    ...(hasResolutionChanges ? { previousFindingResolutions: input.previousFindingResolutions } : {}),
    kind: input.kind,
  };
}

export function pushReviewUndoEntry(
  stack: readonly ReviewUndoEntry[],
  entry: ReviewUndoEntry | null,
  maxDepth = DEFAULT_MAX_UNDO_DEPTH,
): ReviewUndoEntry[] {
  if (!entry) return [...stack];
  const next = [...stack, entry];
  return next.length > maxDepth ? next.slice(next.length - maxDepth) : next;
}

export function countChapterUndoEntries(
  stack: readonly ReviewUndoEntry[],
  chapterId: string,
): number {
  let count = 0;
  for (const item of stack) {
    if (item.chapterId === chapterId) count += 1;
  }
  return count;
}

export function popChapterUndoEntry(
  stack: readonly ReviewUndoEntry[],
  chapterId: string,
): { entry: ReviewUndoEntry | null; nextStack: ReviewUndoEntry[] } {
  for (let i = stack.length - 1; i >= 0; i -= 1) {
    if (stack[i].chapterId === chapterId) {
      return {
        entry: stack[i],
        nextStack: [...stack.slice(0, i), ...stack.slice(i + 1)],
      };
    }
  }
  return { entry: null, nextStack: [...stack] };
}

export function applyReviewUndoEntry(
  currentDraft: Record<string, string> | undefined,
  baseFields: Record<string, string>,
  entry: ReviewUndoEntry,
): Record<string, string> | undefined {
  const next: Record<string, string> = { ...(currentDraft ?? baseFields) };
  for (const key of entry.changedKeys) {
    if (Object.hasOwn(entry.previousFields, key)) {
      next[key] = entry.previousFields[key];
    } else if (Object.hasOwn(baseFields, key)) {
      next[key] = baseFields[key];
    } else {
      delete next[key];
    }
  }
  const matchesBase = Object.keys(baseFields).every((key) => next[key] === baseFields[key])
    && Object.keys(next).every((key) => next[key] === baseFields[key]);
  return matchesBase ? undefined : next;
}

export function applyFindingResolutionsUndo(
  current: Record<string, SavedFindingResolution>,
  previousFindingResolutions?: Record<string, SavedFindingResolution | null>,
): Record<string, SavedFindingResolution> {
  if (!previousFindingResolutions) return current;
  const next = { ...current };
  for (const [key, prev] of Object.entries(previousFindingResolutions)) {
    if (prev) {
      next[key] = prev;
    } else {
      delete next[key];
    }
  }
  return next;
}
