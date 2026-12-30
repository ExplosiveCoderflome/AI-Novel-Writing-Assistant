import {
  BOOK_ANALYSIS_MAX_BUDGET_TOKENS,
  BOOK_ANALYSIS_MIN_BUDGET_TOKENS,
  DEFAULT_BOOK_ANALYSIS_BUDGET_TOKENS,
} from "@ai-novel/shared/types/bookAnalysis";

function readInt(rawValue: string | undefined, fallback: number, min: number, max: number): number {
  const text = rawValue?.trim();
  if (!text) {
    return fallback;
  }
  const parsed = Number(text);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  const normalized = Math.floor(parsed);
  return Math.max(min, Math.min(max, normalized));
}

export const NOTES_PROGRESS_SHARE = 0.45;
export const SECTION_PROGRESS_SHARE = 0.55;
export const LOADING_CACHE_PROGRESS = 0.02;

export function getBookAnalysisMaxConcurrentTasks(): number {
  return readInt(process.env.BOOK_ANALYSIS_MAX_CONCURRENT_TASKS, 2, 1, 8);
}

export function getBookAnalysisNotesConcurrency(): number {
  return readInt(process.env.BOOK_ANALYSIS_NOTES_CONCURRENCY, 2, 1, 8);
}

export function getBookAnalysisSectionConcurrency(): number {
  return readInt(process.env.BOOK_ANALYSIS_SECTION_CONCURRENCY, 2, 1, 8);
}

export function getBookAnalysisAppearanceScanConcurrency(): number {
  return readInt(process.env.BOOK_ANALYSIS_APPEARANCE_SCAN_CONCURRENCY, 2, 1, 8);
}

export function getBookAnalysisAppearanceChapterConcurrency(): number {
  return readInt(process.env.BOOK_ANALYSIS_APPEARANCE_CHAPTER_CONCURRENCY, 6, 1, 8);
}

export function getBookAnalysisConfiguredBudgetTokens(): number | null {
  const rawValue = process.env.BOOK_ANALYSIS_BUDGET_TOKENS;
  if (!rawValue?.trim()) {
    return null;
  }
  const parsed = Number(rawValue);
  if (!Number.isFinite(parsed)) {
    return null;
  }
  return Math.max(
    BOOK_ANALYSIS_MIN_BUDGET_TOKENS,
    Math.min(BOOK_ANALYSIS_MAX_BUDGET_TOKENS, Math.floor(parsed)),
  );
}

export function getBookAnalysisDefaultBudgetTokens(): number {
  return readInt(
    process.env.BOOK_ANALYSIS_BUDGET_TOKENS,
    DEFAULT_BOOK_ANALYSIS_BUDGET_TOKENS,
    BOOK_ANALYSIS_MIN_BUDGET_TOKENS,
    BOOK_ANALYSIS_MAX_BUDGET_TOKENS,
  );
}

export function getBookAnalysisCacheSegmentVersion(): number {
  return readInt(process.env.BOOK_ANALYSIS_CACHE_SEGMENT_VERSION, 2, 2, 1000);
}

export function getBookAnalysisNotesTimeoutMs(): number {
  return readInt(process.env.BOOK_ANALYSIS_NOTES_TIMEOUT_MS, 240_000, 5_000, 1_800_000);
}

export function getBookAnalysisSectionTimeoutMs(): number {
  return readInt(process.env.BOOK_ANALYSIS_SECTION_TIMEOUT_MS, 300_000, 5_000, 1_800_000);
}

export function getBookAnalysisHelperTimeoutMs(): number {
  return readInt(process.env.BOOK_ANALYSIS_HELPER_TIMEOUT_MS, 240_000, 5_000, 1_800_000);
}

export const DEFAULT_BOOK_ANALYSIS_STREAM_IDLE_TIMEOUT_MS = 180_000;
export const MIN_BOOK_ANALYSIS_STREAM_IDLE_TIMEOUT_MS = 30_000;
export const MAX_BOOK_ANALYSIS_STREAM_IDLE_TIMEOUT_MS = 1_800_000;

function readFirstIdleTimeoutMs(keys: string[]): number {
  for (const key of keys) {
    const rawValue = process.env[key];
    const text = rawValue?.trim();
    if (!text) {
      continue;
    }
    const parsed = Number(text);
    if (!Number.isFinite(parsed)) {
      continue;
    }
    return readInt(
      rawValue,
      DEFAULT_BOOK_ANALYSIS_STREAM_IDLE_TIMEOUT_MS,
      MIN_BOOK_ANALYSIS_STREAM_IDLE_TIMEOUT_MS,
      MAX_BOOK_ANALYSIS_STREAM_IDLE_TIMEOUT_MS,
    );
  }
  return DEFAULT_BOOK_ANALYSIS_STREAM_IDLE_TIMEOUT_MS;
}

export function getBookAnalysisNotesIdleTimeoutMs(): number {
  return readFirstIdleTimeoutMs([
    "BOOK_ANALYSIS_NOTES_IDLE_TIMEOUT_MS",
    "BOOK_ANALYSIS_STREAM_IDLE_TIMEOUT_MS",
    "LLM_STREAM_IDLE_TIMEOUT_MS",
  ]);
}

export function getBookAnalysisSectionIdleTimeoutMs(): number {
  return readFirstIdleTimeoutMs([
    "BOOK_ANALYSIS_SECTION_IDLE_TIMEOUT_MS",
    "BOOK_ANALYSIS_STREAM_IDLE_TIMEOUT_MS",
    "LLM_STREAM_IDLE_TIMEOUT_MS",
  ]);
}

export function getBookAnalysisHelperIdleTimeoutMs(): number {
  return readFirstIdleTimeoutMs([
    "BOOK_ANALYSIS_HELPER_IDLE_TIMEOUT_MS",
    "BOOK_ANALYSIS_STREAM_IDLE_TIMEOUT_MS",
    "LLM_STREAM_IDLE_TIMEOUT_MS",
  ]);
}

export function resolveBookAnalysisIdleTimeoutMs(
  kind: "notes" | "section" | "helper",
  timeoutMs: number,
): number {
  const configured = kind === "notes"
    ? getBookAnalysisNotesIdleTimeoutMs()
    : kind === "section"
      ? getBookAnalysisSectionIdleTimeoutMs()
      : getBookAnalysisHelperIdleTimeoutMs();
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return configured;
  }
  return Math.min(Math.floor(timeoutMs), configured);
}

export function getBookAnalysisReservationStaleMs(): number {
  return readInt(process.env.BOOK_ANALYSIS_RESERVATION_STALE_MS, 15 * 60_000, 10_000, 3_600_000);
}

export function getDocumentChapterSplitTimeoutMs(): number {
  return readInt(process.env.DOCUMENT_CHAPTER_SPLIT_TIMEOUT_MS, 120_000, 5_000, 600_000);
}

export type BookAnalysisPostValidateMode = "warn" | "enforce";

export function getBookAnalysisPostValidateMode(): BookAnalysisPostValidateMode {
  const raw = process.env.BOOK_ANALYSIS_POSTVALIDATE_MODE?.trim().toLowerCase();
  if (raw === "warn") {
    return "warn";
  }
  return "enforce";
}
