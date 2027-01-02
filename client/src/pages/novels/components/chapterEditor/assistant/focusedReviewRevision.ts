import type { ChapterEditorTargetRange, ChapterEditorAiRevisionResponse } from "@ai-novel/shared/types/novel";
import type { FocusedReviewEvidenceLocation, FocusedReviewFocusState } from "./focusedReviewEvidence";

export interface ReviewSource {
  novelId: string;
  chapterId: string;
  updatedAt: string;
  contentSnapshot: string;
}

export function matchesReviewSource(source: ReviewSource, current: ReviewSource) {
  return source.novelId === current.novelId && source.chapterId === current.chapterId
    && source.updatedAt === current.updatedAt && source.contentSnapshot === current.contentSnapshot;
}

export function reviewTarget(
  content: string,
  location: FocusedReviewEvidenceLocation,
  index: number,
  focus: FocusedReviewFocusState,
  manual?: ChapterEditorTargetRange | null,
): ChapterEditorTargetRange | null {
  const range = manual ?? (location.status === "located" && location.candidateRanges.length === 1
    ? location.candidateRanges[0]
    : location.status === "ambiguous" && focus.issueIndex === index
      ? location.candidateRanges[focus.candidateCursor]
      : null);
  if (!range || !Number.isInteger(range.from) || !Number.isInteger(range.to)
    || range.from < 0 || range.to <= range.from || range.to > content.length) return null;
  const text = content.slice(range.from, range.to);
  if (!text.trim() || (manual && manual.text !== text)) return null;
  return { from: range.from, to: range.to, text };
}

export function matchesSelectionPreview(
  requested: ChapterEditorTargetRange,
  response: Pick<ChapterEditorAiRevisionResponse, "scope" | "targetRange">,
) {
  const target = response.targetRange;
  return response.scope === "selection" && target?.from === requested.from
    && target.to === requested.to && target.text === requested.text;
}
