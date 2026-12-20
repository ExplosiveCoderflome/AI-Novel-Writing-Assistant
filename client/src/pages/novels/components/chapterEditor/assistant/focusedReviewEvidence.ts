import type { ReviewIssue } from "@ai-novel/shared/types/novel";
import { chapterParagraphs, normalizeChapterText } from "@ai-novel/shared/types/chapterEditor/document";

export type FocusedReviewEvidenceStatus = "located" | "ambiguous" | "missing" | "unavailable";

export interface FocusedReviewEvidenceRange {
  from: number;
  to: number;
}

export interface FocusedReviewEvidenceLocation {
  status: FocusedReviewEvidenceStatus;
  candidateParagraphIndices: number[];
  candidateRanges: FocusedReviewEvidenceRange[];
  matchedQuote?: string;
  matchMode?: "exact" | "normalized";
}

export interface FocusedReviewFocusState {
  issueIndex: number | null;
  candidateCursor: number;
}

export const EMPTY_FOCUSED_REVIEW_FOCUS: FocusedReviewFocusState = {
  issueIndex: null,
  candidateCursor: 0,
};

const PUNCTUATION_CHAR_RE = /[“”"'‘’`·，。！？、；：（）()【】[\]《》「」『』…—\-,.!?;:]/;
const WHITESPACE_CHAR_RE = /[\s\u3000]/;
const NORMALIZED_IGNORED_CHAR_RE = /[\s\u3000“”"'‘’`·，。！？、；：（）()【】[\]《》「」『』…—\-,.!?;:]/;
const MIN_NORMALIZED_QUOTE_LENGTH = 4;

function buildNormalizedIndexMap(text: string): { normalized: string; origIndices: number[] } {
  let normalized = "";
  const origIndices: number[] = [];
  for (let index = 0; index < text.length; index += 1) {
    const ch = text[index]!;
    if (NORMALIZED_IGNORED_CHAR_RE.test(ch)) {
      continue;
    }
    const lower = ch.toLowerCase();
    for (let offset = 0; offset < lower.length; offset += 1) {
      normalized += lower[offset]!;
      origIndices.push(index);
    }
  }
  return { normalized, origIndices };
}

function countBoundaryPunctuation(quote: string): { leading: number; trailing: number } {
  let leading = 0;
  for (let index = 0; index < quote.length; index += 1) {
    const ch = quote[index]!;
    if (WHITESPACE_CHAR_RE.test(ch)) {
      continue;
    }
    if (PUNCTUATION_CHAR_RE.test(ch)) {
      leading += 1;
      continue;
    }
    break;
  }

  let trailing = 0;
  for (let index = quote.length - 1; index >= 0; index -= 1) {
    const ch = quote[index]!;
    if (WHITESPACE_CHAR_RE.test(ch)) {
      continue;
    }
    if (PUNCTUATION_CHAR_RE.test(ch)) {
      trailing += 1;
      continue;
    }
    break;
  }

  return { leading, trailing };
}

function expandNormalizedRangeWithBoundaryPunctuation(
  paragraphText: string,
  rawFrom: number,
  rawEndChar: number,
  boundaryPunctuation: { leading: number; trailing: number },
): { from: number; to: number } {
  let from = rawFrom;
  let remainingLeading = boundaryPunctuation.leading;
  while (remainingLeading > 0 && from > 0 && PUNCTUATION_CHAR_RE.test(paragraphText[from - 1]!)) {
    from -= 1;
    remainingLeading -= 1;
  }

  let to = rawEndChar + 1;
  let remainingTrailing = boundaryPunctuation.trailing;
  while (remainingTrailing > 0 && to < paragraphText.length && PUNCTUATION_CHAR_RE.test(paragraphText[to]!)) {
    to += 1;
    remainingTrailing -= 1;
  }

  return { from, to };
}

function findExactOccurrences(
  paragraphs: Array<{ from: number; to: number; text: string }>,
  quote: string,
): { paragraphIndices: number[]; ranges: FocusedReviewEvidenceRange[] } {
  const paragraphIndices: number[] = [];
  const ranges: FocusedReviewEvidenceRange[] = [];
  for (let paragraphIndex = 0; paragraphIndex < paragraphs.length; paragraphIndex += 1) {
    const paragraph = paragraphs[paragraphIndex]!;
    let searchFrom = 0;
    let matchedInParagraph = false;
    while (searchFrom <= paragraph.text.length - quote.length) {
      const offset = paragraph.text.indexOf(quote, searchFrom);
      if (offset < 0) {
        break;
      }
      matchedInParagraph = true;
      ranges.push({
        from: paragraph.from + offset,
        to: paragraph.from + offset + quote.length,
      });
      searchFrom = offset + 1;
    }
    if (matchedInParagraph) {
      paragraphIndices.push(paragraphIndex);
    }
  }
  return { paragraphIndices, ranges };
}

function findNormalizedFullQuoteOccurrences(
  paragraphs: Array<{ from: number; to: number; text: string }>,
  quote: string,
): { paragraphIndices: number[]; ranges: FocusedReviewEvidenceRange[] } {
  const { normalized: normalizedQuote } = buildNormalizedIndexMap(quote);
  if (normalizedQuote.length < MIN_NORMALIZED_QUOTE_LENGTH) {
    return { paragraphIndices: [], ranges: [] };
  }
  const boundaryPunctuation = countBoundaryPunctuation(quote);

  const paragraphIndices: number[] = [];
  const ranges: FocusedReviewEvidenceRange[] = [];
  for (let paragraphIndex = 0; paragraphIndex < paragraphs.length; paragraphIndex += 1) {
    const paragraph = paragraphs[paragraphIndex]!;
    const { normalized: normalizedParagraph, origIndices } = buildNormalizedIndexMap(paragraph.text);
    if (normalizedParagraph.length < normalizedQuote.length) {
      continue;
    }
    let searchFrom = 0;
    let matchedInParagraph = false;
    while (searchFrom <= normalizedParagraph.length - normalizedQuote.length) {
      const offset = normalizedParagraph.indexOf(normalizedQuote, searchFrom);
      if (offset < 0) {
        break;
      }
      const rawFrom = origIndices[offset];
      const rawEndChar = origIndices[offset + normalizedQuote.length - 1];
      if (rawFrom !== undefined && rawEndChar !== undefined) {
        const expanded = expandNormalizedRangeWithBoundaryPunctuation(
          paragraph.text,
          rawFrom,
          rawEndChar,
          boundaryPunctuation,
        );
        matchedInParagraph = true;
        ranges.push({
          from: paragraph.from + expanded.from,
          to: paragraph.from + expanded.to,
        });
      }
      searchFrom = offset + 1;
    }
    if (matchedInParagraph) {
      paragraphIndices.push(paragraphIndex);
    }
  }
  return { paragraphIndices, ranges };
}

export function locateFocusedReviewEvidence(
  content: string,
  issue: ReviewIssue,
): FocusedReviewEvidenceLocation {
  const quote = issue.evidenceQuote?.trim();
  if (!quote) {
    return {
      status: "unavailable",
      candidateParagraphIndices: [],
      candidateRanges: [],
    };
  }

  const paragraphs = chapterParagraphs(normalizeChapterText(content));
  const exact = findExactOccurrences(paragraphs, quote);
  if (exact.ranges.length > 0) {
    return {
      status: exact.ranges.length > 1 ? "ambiguous" : "located",
      candidateParagraphIndices: exact.paragraphIndices,
      candidateRanges: exact.ranges,
      matchedQuote: quote,
      matchMode: "exact",
    };
  }

  const normalized = findNormalizedFullQuoteOccurrences(paragraphs, quote);
  if (normalized.ranges.length > 0) {
    return {
      status: normalized.ranges.length > 1 ? "ambiguous" : "located",
      candidateParagraphIndices: normalized.paragraphIndices,
      candidateRanges: normalized.ranges,
      matchedQuote: quote,
      matchMode: "normalized",
    };
  }

  return {
    status: "missing",
    candidateParagraphIndices: [],
    candidateRanges: [],
    matchedQuote: quote,
  };
}

export function locateFocusedReviewIssues(content: string, issues: ReviewIssue[]): FocusedReviewEvidenceLocation[] {
  return issues.map((issue) => locateFocusedReviewEvidence(content, issue));
}

export function advanceFocusedReviewFocus(
  current: FocusedReviewFocusState,
  locations: FocusedReviewEvidenceLocation[],
  issueIndex: number,
): FocusedReviewFocusState | null {
  const location = locations[issueIndex];
  if (!location || location.candidateRanges.length === 0) {
    return null;
  }
  const candidateCursor = current.issueIndex === issueIndex
    ? (current.candidateCursor + 1) % location.candidateRanges.length
    : 0;
  return { issueIndex, candidateCursor };
}

export function resolveFocusedReviewRange(params: {
  stale: boolean;
  locations: FocusedReviewEvidenceLocation[] | null | undefined;
  focus: FocusedReviewFocusState;
  hasManualCursorOrSelection: boolean;
  hasDiagnosticFocus: boolean;
}): FocusedReviewEvidenceRange | null {
  if (
    params.stale
    || params.hasManualCursorOrSelection
    || params.hasDiagnosticFocus
    || params.focus.issueIndex === null
    || !params.locations
  ) {
    return null;
  }
  const location = params.locations[params.focus.issueIndex];
  if (!location || location.candidateRanges.length === 0) {
    return null;
  }
  const cursor = Math.min(Math.max(0, params.focus.candidateCursor), location.candidateRanges.length - 1);
  return location.candidateRanges[cursor] ?? null;
}

export function resolveChapterEditorFocus(params: {
  isIdle: boolean;
  selection: FocusedReviewEvidenceRange | null;
  cursorOffset: number | null;
  diagnosticRange: FocusedReviewEvidenceRange | null;
  focusedReviewRange: FocusedReviewEvidenceRange | null;
}): {
  focusSource: "selection" | "diagnostic" | "focused-review";
  focusRange: FocusedReviewEvidenceRange | null;
} {
  if (!params.isIdle) {
    return { focusSource: "selection", focusRange: null };
  }
  if (params.selection) {
    return { focusSource: "selection", focusRange: params.selection };
  }
  if (params.diagnosticRange) {
    return { focusSource: "diagnostic", focusRange: params.diagnosticRange };
  }
  if (params.cursorOffset === null && params.focusedReviewRange) {
    return { focusSource: "focused-review", focusRange: params.focusedReviewRange };
  }
  return { focusSource: "selection", focusRange: null };
}
