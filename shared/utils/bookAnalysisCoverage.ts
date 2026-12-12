import { BOOK_ANALYSIS_MAX_SINGLE_RUN_CHARS } from "../types/bookAnalysis.js";

export type BookAnalysisCoverageKind = "full" | "opening" | "ending" | "middle" | "partial";

export interface BookAnalysisSourceCoverage {
  kind: BookAnalysisCoverageKind;
  coversOpening: boolean;
  coversEnding: boolean;
  coverageRatio: number;
  label: string | null;
}

export interface BookAnalysisChapterSpan {
  chapterIndex: number;
  startOffset: number;
  endOffset: number;
}

export function evaluateBookAnalysisSourceCoverage(input: {
  totalChars: number;
  sourceStartOffset?: number | null;
  sourceEndOffset?: number | null;
  sourceScopeLabel?: string | null;
}): BookAnalysisSourceCoverage {
  const totalChars = Math.max(0, Math.floor(input.totalChars));
  const label = input.sourceScopeLabel?.trim() || null;
  if (
    totalChars <= 0
    || input.sourceStartOffset === null
    || input.sourceStartOffset === undefined
    || input.sourceEndOffset === null
    || input.sourceEndOffset === undefined
    || input.sourceEndOffset <= input.sourceStartOffset
  ) {
    return {
      kind: "full",
      coversOpening: true,
      coversEnding: true,
      coverageRatio: 1,
      label,
    };
  }

  const startOffset = Math.max(0, Math.min(totalChars, input.sourceStartOffset));
  const endOffset = Math.max(startOffset, Math.min(totalChars, input.sourceEndOffset));
  const edgeMargin = Math.min(5_000, Math.round(totalChars * 0.05));
  const coversOpening = startOffset <= edgeMargin;
  const coversEnding = endOffset >= totalChars - edgeMargin;
  const coverageRatio = Number(Math.min(1, Math.max(0, (endOffset - startOffset) / totalChars)).toFixed(4));

  let kind: BookAnalysisCoverageKind = "middle";
  if (coversOpening && coversEnding) {
    kind = coverageRatio >= 0.9 ? "full" : "partial";
  } else if (coversOpening) {
    kind = "opening";
  } else if (coversEnding) {
    kind = "ending";
  }

  return {
    kind,
    coversOpening,
    coversEnding,
    coverageRatio,
    label,
  };
}

export function buildRecommendedSourceRangeForGoal(
  chapters: readonly BookAnalysisChapterSpan[],
  goal: "adaptation" | "continuation",
  maxChars = BOOK_ANALYSIS_MAX_SINGLE_RUN_CHARS,
): { startChapterIndex: number; endChapterIndex: number } | null {
  if (chapters.length === 0 || maxChars <= 0) {
    return null;
  }
  const sorted = [...chapters].sort((a, b) => a.chapterIndex - b.chapterIndex);
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  const totalSpan = Math.max(0, last.endOffset - first.startOffset);
  if (totalSpan <= maxChars) {
    return null;
  }

  if (goal === "adaptation") {
    let endIdx = 0;
    for (let index = 1; index < sorted.length; index += 1) {
      const span = sorted[index].endOffset - first.startOffset;
      if (span <= maxChars) {
        endIdx = index;
      } else {
        break;
      }
    }
    return {
      startChapterIndex: first.chapterIndex,
      endChapterIndex: sorted[endIdx].chapterIndex,
    };
  }

  let startIdx = sorted.length - 1;
  for (let index = sorted.length - 2; index >= 0; index -= 1) {
    const span = last.endOffset - sorted[index].startOffset;
    if (span <= maxChars) {
      startIdx = index;
    } else {
      break;
    }
  }
  return {
    startChapterIndex: sorted[startIdx].chapterIndex,
    endChapterIndex: last.chapterIndex,
  };
}

export function evaluateCarryoverCoverageWarning(
  mode: "continuation" | "adaptation",
  coverage: BookAnalysisSourceCoverage,
): string | null {
  if (mode === "continuation" && !coverage.coversEnding) {
    return "这份拆书未覆盖原文结尾章节，终局人物状态和未完线索可能不完整。续写前建议补充一份覆盖末段章节的拆书。";
  }
  if (mode === "adaptation" && !coverage.coversOpening) {
    return "这份拆书未覆盖原文开篇章节，前三章切入方向将更多依据中后段结构归纳。";
  }
  return null;
}

export function formatBookAnalysisSourceCoverageForPrompt(coverage: BookAnalysisSourceCoverage): string {
  const scopeDesc = coverage.label ? `（${coverage.label}）` : "";
  if (coverage.kind === "full") {
    return `原文覆盖范围：全文${scopeDesc}，同时包含开篇与结尾。`;
  }
  const percent = Math.round(coverage.coverageRatio * 100);
  if (coverage.kind === "opening") {
    return `原文覆盖范围：开篇片段${scopeDesc}，约占全文 ${percent}%，覆盖开篇但未覆盖结局，不要臆测未读到的结局事实。`;
  }
  if (coverage.kind === "ending") {
    return `原文覆盖范围：末段终局片段${scopeDesc}，约占全文 ${percent}%，覆盖结局但未覆盖开篇，不要臆测未读到的开篇细节。`;
  }
  return `原文覆盖范围：中段局部片段${scopeDesc}，约占全文 ${percent}%，未覆盖完整开篇与结局，归纳开篇和终局时请保持保守。`;
}
