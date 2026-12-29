import type { DocumentChapterSplitResult } from "@ai-novel/shared/types/knowledge";

export interface ChapterSplitNotice {
  tone: "neutral" | "warning";
  messageKey:
    | "chapterSplitDetectedByRule"
    | "chapterSplitDetectedByAi"
    | "chapterSplitFallbackContentTooLong"
    | "chapterSplitFallbackLlmUnavailable"
    | "chapterSplitFallbackSingle";
  values?: { count: number };
}

export function resolveChapterSplitNotice(
  result: Pick<DocumentChapterSplitResult, "splitter" | "chapters" | "fallbackReason" | "coverage"> | null | undefined,
): ChapterSplitNotice | null {
  if (!result) {
    return null;
  }

  if (result.fallbackReason === "content_too_long") {
    return {
      tone: "warning",
      messageKey: "chapterSplitFallbackContentTooLong",
    };
  }

  if (
    result.fallbackReason === "llm_unavailable"
    || result.fallbackReason === "llm_empty_or_invalid"
    || result.fallbackReason === "budget_exceeded"
  ) {
    return {
      tone: "warning",
      messageKey: "chapterSplitFallbackLlmUnavailable",
    };
  }

  if (result.splitter === "llm" && result.chapters.length > 1) {
    return {
      tone: "neutral",
      messageKey: "chapterSplitDetectedByAi",
      values: { count: result.chapters.length },
    };
  }

  if (result.splitter === "rule" && result.chapters.length > 1) {
    return {
      tone: "neutral",
      messageKey: "chapterSplitDetectedByRule",
      values: { count: result.chapters.length },
    };
  }

  if (result.splitter === "single" || result.chapters.length <= 1) {
    return {
      tone: "neutral",
      messageKey: "chapterSplitFallbackSingle",
    };
  }

  return null;
}
