import {
  BOOK_ANALYSIS_DIRECT_RUN_CHARS,
  BOOK_ANALYSIS_MAX_BUDGET_TOKENS,
  BOOK_ANALYSIS_MIN_BUDGET_TOKENS,
  DEFAULT_BOOK_ANALYSIS_BUDGET_TOKENS,
} from "../types/bookAnalysis.js";

const DIRECT_MAX_SEGMENTS = 12;
const MAX_TOTAL_SEGMENTS = 96;
const SHORT_TARGET_SEGMENT_CHARS = 10_000;
const LONG_TARGET_SEGMENT_CHARS = 14_000;
const MAX_MIDDLE_REDUCE_GROUPS = 10;

const NOTE_PROMPT_OVERHEAD_TOKENS = 2_200;
const NOTE_OUTPUT_TOKENS = 2_400;
const REDUCE_INPUT_TOKENS_PER_CALL = 12_500;
const REDUCE_OUTPUT_TOKENS_PER_CALL = 2_600;
const SECTION_BASE_INPUT_TOKENS = 3_200;
const SECTION_NOTE_INPUT_TOKENS = 1_400;
const SECTION_OUTPUT_TOKENS = 3_200;

export interface BookAnalysisUsageEstimate {
  sourceCharCount: number;
  sectionCount: number;
  estimatedSegmentCount: number;
  estimatedReduceCalls: number;
  estimatedLlmCalls: number;
  usesHierarchicalMerge: boolean;
  estimatedNotesTokens: number;
  estimatedSectionsTokens: number;
  estimatedTokensLow: number;
  estimatedTokensMid: number;
  estimatedTokensHigh: number;
  recommendedBudgetTokens: number;
}

export interface BookAnalysisResumeBudgetInput {
  usedTokens: number;
  remainingSectionCount: number;
  completedSectionCount: number;
  sourceCharCount?: number | null;
  currentStage?: string | null;
  progress?: number | null;
}

function clampBudget(value: number): number {
  return Math.min(
    BOOK_ANALYSIS_MAX_BUDGET_TOKENS,
    Math.max(BOOK_ANALYSIS_MIN_BUDGET_TOKENS, Math.floor(value)),
  );
}

function roundBudgetUp(tokens: number): number {
  if (tokens <= 0) return BOOK_ANALYSIS_MIN_BUDGET_TOKENS;
  const step = tokens >= 1_000_000 ? 100_000 : tokens >= 300_000 ? 50_000 : 10_000;
  return clampBudget(Math.ceil(tokens / step) * step);
}

export function estimateBookAnalysisSegmentCount(sourceCharCount: number): number {
  const chars = Math.max(0, Math.floor(sourceCharCount));
  if (chars <= 0) return 0;
  if (chars <= BOOK_ANALYSIS_DIRECT_RUN_CHARS) {
    return Math.min(DIRECT_MAX_SEGMENTS, Math.max(1, Math.ceil(chars / SHORT_TARGET_SEGMENT_CHARS)));
  }
  return Math.min(MAX_TOTAL_SEGMENTS, Math.max(DIRECT_MAX_SEGMENTS + 1, Math.ceil(chars / LONG_TARGET_SEGMENT_CHARS)));
}

export function estimateBookAnalysisReduceCalls(segmentCount: number): number {
  if (segmentCount <= DIRECT_MAX_SEGMENTS) {
    return 0;
  }
  const middleCount = Math.max(0, segmentCount - 2);
  if (middleCount <= MAX_MIDDLE_REDUCE_GROUPS) {
    return 0;
  }
  return Math.min(MAX_MIDDLE_REDUCE_GROUPS, Math.ceil(middleCount / 2));
}

/**
 * Estimates total token consumption and a realistic default budget for a Book Analysis run,
 * accounting for segment extraction, optional hierarchical stage reduction (>12 segments),
 * and downstream section writing.
 */
export function estimateBookAnalysisUsage(input: {
  sourceCharCount: number;
  sectionCount: number;
  segmentCount?: number;
}): BookAnalysisUsageEstimate {
  const sourceCharCount = Math.max(0, Math.floor(input.sourceCharCount));
  const sectionCount = Math.max(0, Math.floor(input.sectionCount));
  const estimatedSegmentCount = typeof input.segmentCount === "number" && Number.isFinite(input.segmentCount) && input.segmentCount > 0
    ? Math.min(MAX_TOTAL_SEGMENTS, Math.floor(input.segmentCount))
    : estimateBookAnalysisSegmentCount(sourceCharCount);

  if (estimatedSegmentCount === 0 || sectionCount === 0) {
    return {
      sourceCharCount,
      sectionCount,
      estimatedSegmentCount,
      estimatedReduceCalls: 0,
      estimatedLlmCalls: sectionCount,
      usesHierarchicalMerge: false,
      estimatedNotesTokens: 0,
      estimatedSectionsTokens: 0,
      estimatedTokensLow: 0,
      estimatedTokensMid: 0,
      estimatedTokensHigh: 0,
      recommendedBudgetTokens: DEFAULT_BOOK_ANALYSIS_BUDGET_TOKENS,
    };
  }

  const estimatedReduceCalls = estimateBookAnalysisReduceCalls(estimatedSegmentCount);
  const usesHierarchicalMerge = estimatedReduceCalls > 0;
  const avgSegmentChars = sourceCharCount / estimatedSegmentCount;
  const perSegmentTokens = Math.round(avgSegmentChars * 1.05) + NOTE_PROMPT_OVERHEAD_TOKENS + NOTE_OUTPUT_TOKENS;
  const mapTokens = estimatedSegmentCount * perSegmentTokens;
  const reduceTokens = estimatedReduceCalls * (REDUCE_INPUT_TOKENS_PER_CALL + REDUCE_OUTPUT_TOKENS_PER_CALL);
  const estimatedNotesTokens = mapTokens + reduceTokens;

  const effectiveNotesForSections = Math.min(DIRECT_MAX_SEGMENTS, estimatedSegmentCount);
  const perSectionTokens = SECTION_BASE_INPUT_TOKENS
    + effectiveNotesForSections * SECTION_NOTE_INPUT_TOKENS
    + SECTION_OUTPUT_TOKENS;
  const estimatedSectionsTokens = sectionCount * perSectionTokens;

  const estimatedTokensMid = Math.max(10_000, Math.round(estimatedNotesTokens + estimatedSectionsTokens));
  const estimatedTokensLow = Math.max(8_000, Math.round(estimatedTokensMid * 0.8));
  const estimatedTokensHigh = Math.round(estimatedTokensMid * 1.35);
  const recommendedBudgetTokens = Math.max(50_000, roundBudgetUp(estimatedTokensMid * 1.5));

  return {
    sourceCharCount,
    sectionCount,
    estimatedSegmentCount,
    estimatedReduceCalls,
    estimatedLlmCalls: estimatedSegmentCount + estimatedReduceCalls + sectionCount,
    usesHierarchicalMerge,
    estimatedNotesTokens,
    estimatedSectionsTokens,
    estimatedTokensLow,
    estimatedTokensMid,
    estimatedTokensHigh,
    recommendedBudgetTokens,
  };
}

/**
 * Estimates a realistic budget target when resuming a budget-exceeded analysis.
 * Separates already-completed notes phase from remaining sections instead of dividing
 * cumulative notes+section usage by completed section count.
 */
export function estimateBookAnalysisResumeBudget(input: BookAnalysisResumeBudgetInput): number {
  const usedTokens = Math.max(0, Math.floor(input.usedTokens));
  const remainingSections = Math.max(1, Math.floor(input.remainingSectionCount));
  const completedSections = Math.max(0, Math.floor(input.completedSectionCount));
  const sourceCharCount = typeof input.sourceCharCount === "number" && Number.isFinite(input.sourceCharCount)
    ? Math.max(0, Math.floor(input.sourceCharCount))
    : 0;
  const stage = input.currentStage ?? "";
  const progress = typeof input.progress === "number" && Number.isFinite(input.progress)
    ? Math.max(0, Math.min(1, input.progress))
    : 0;

  const totalSections = completedSections + remainingSections;
  const fullEstimate = sourceCharCount > 0
    ? estimateBookAnalysisUsage({ sourceCharCount, sectionCount: totalSections })
    : null;

  // Estimate remaining notes/reduce cost if we paused before section writing started.
  const stillInNotesPhase = completedSections === 0
    && (stage === "loading_cache" || stage === "preparing_notes" || stage === "reducing_notes" || progress < 0.44);
  const legacyClearedFailedNotes = completedSections === 0
    && !stillInNotesPhase
    && !stage
    && progress >= 0.99
    && Boolean(fullEstimate && usedTokens < fullEstimate.estimatedNotesTokens * 0.75);
  let remainingNotesCost = 0;
  if (stillInNotesPhase) {
    const remainingNotesFraction = Math.max(0.15, Math.min(1, (0.45 - Math.min(0.45, progress)) / 0.45));
    if (fullEstimate) {
      remainingNotesCost = Math.round(fullEstimate.estimatedNotesTokens * remainingNotesFraction);
    } else {
      remainingNotesCost = Math.round(120_000 * remainingNotesFraction);
    }
  } else if (legacyClearedFailedNotes && fullEstimate) {
    remainingNotesCost = Math.max(0, Math.round(fullEstimate.estimatedNotesTokens - usedTokens));
  }

  const perSectionCost = fullEstimate && fullEstimate.sectionCount > 0
    ? Math.round(fullEstimate.estimatedSectionsTokens / fullEstimate.sectionCount)
    : 24_000;
  const remainingSectionsCost = remainingSections * perSectionCost;
  const estimatedAdditional = Math.round((remainingNotesCost + remainingSectionsCost) * 1.3);
  const minimumBump = Math.max(20_000, Math.round(usedTokens * 0.1));
  return roundBudgetUp(usedTokens + Math.max(minimumBump, estimatedAdditional));
}
