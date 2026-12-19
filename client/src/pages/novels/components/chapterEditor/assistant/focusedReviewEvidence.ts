import type { ReviewIssue } from "@ai-novel/shared/types/novel";
import { chapterParagraphs, normalizeChapterText } from "@ai-novel/shared/types/chapterEditor/document";
import { locateEvidenceParagraph } from "../../../../directorNext/workspace/changes/proseEvidenceLocate.ts";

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
  matchMode?: "exact" | "normalized" | "fuzzy";
}

function rangeForParagraph(
  paragraph: { from: number; to: number; text: string },
  quote: string,
): FocusedReviewEvidenceRange {
  const exactOffset = paragraph.text.indexOf(quote);
  if (exactOffset >= 0) {
    return {
      from: paragraph.from + exactOffset,
      to: paragraph.from + exactOffset + quote.length,
    };
  }
  return { from: paragraph.from, to: paragraph.to };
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
  const located = locateEvidenceParagraph(
    paragraphs.map((paragraph, index) => ({ index, text: paragraph.text })),
    [quote],
  );
  if (!located) {
    return {
      status: "missing",
      candidateParagraphIndices: [],
      candidateRanges: [],
      matchedQuote: quote,
    };
  }

  const candidateParagraphIndices = located.candidateParagraphIndices
    .filter((index) => Boolean(paragraphs[index]))
    .sort((left, right) => left - right);
  const candidateRanges = candidateParagraphIndices.map((index) => rangeForParagraph(paragraphs[index]!, quote));
  return {
    status: located.ambiguous || candidateParagraphIndices.length > 1 ? "ambiguous" : "located",
    candidateParagraphIndices,
    candidateRanges,
    matchedQuote: located.matchedQuote,
    matchMode: located.matchMode,
  };
}

export function locateFocusedReviewIssues(content: string, issues: ReviewIssue[]): FocusedReviewEvidenceLocation[] {
  return issues.map((issue) => locateFocusedReviewEvidence(content, issue));
}
