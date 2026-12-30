import type { LLMProvider } from "@ai-novel/shared/types/llm";
import { StructuredOutputError } from "../../../llm/structuredOutput";
import {
  runWithLlmUsageTracking,
  type LlmTokenUsageSnapshot,
} from "../../../llm/usageTracking";
import { AppError } from "../../../middleware/errorHandler";
import type { PromptExecutionOptions } from "../../../prompting/core/promptTypes";
import {
  getBookAnalysisHelperTimeoutMs,
  getBookAnalysisNotesTimeoutMs,
  getBookAnalysisSectionTimeoutMs,
  resolveBookAnalysisIdleTimeoutMs,
} from "./bookAnalysis.config";

export const BOOK_ANALYSIS_STAGES = {
  root: "book_analysis",
  notes: "book_analysis.notes",
  notesMerge: "book_analysis.notes_merge",
  section: "book_analysis.section",
  sectionOptimize: "book_analysis.section_optimize",
  helperChapterMicro: "book_analysis.helper.chapter_micro",
  helperCharacterIdentify: "book_analysis.helper.character_identify",
  helperCharacterProfile: "book_analysis.helper.character_profile",
  helperAppearanceScan: "book_analysis.helper.appearance_scan",
  helperAppearanceConsolidate: "book_analysis.helper.appearance_consolidate",
  helperAppearanceMerge: "book_analysis.helper.appearance_merge",
  helperChapterSplit: "book_analysis.helper.chapter_split",
} as const;

export type BookAnalysisStage = (typeof BOOK_ANALYSIS_STAGES)[keyof typeof BOOK_ANALYSIS_STAGES];

export const BOOK_ANALYSIS_ENTRYPOINTS = {
  notesSegment: "book_analysis.notes.segment",
  notesMerge: "book_analysis.notes.merge",
  sectionGenerate: "book_analysis.section.generate",
  sectionRegenerate: "book_analysis.section.regenerate",
  sectionOptimize: "book_analysis.section.optimize",
  chapterMicro: "book_analysis.helper.chapter_micro",
  characterIdentify: "book_analysis.helper.character_identify",
  characterProfile: "book_analysis.helper.character_profile",
  appearanceScan: "book_analysis.helper.appearance_scan",
  appearanceConsolidate: "book_analysis.helper.appearance_consolidate",
  appearanceMerge: "book_analysis.helper.appearance_merge",
  chapterSplit: "book_analysis.helper.chapter_split",
} as const;

export type BookAnalysisEntrypoint = (typeof BOOK_ANALYSIS_ENTRYPOINTS)[keyof typeof BOOK_ANALYSIS_ENTRYPOINTS];

export type BookAnalysisTimeoutKind = "notes" | "section" | "helper";

export class BookAnalysisRequestAbortedError extends AppError {
  constructor(message = "拆书请求已取消。") {
    super(message, 499);
    this.name = "BookAnalysisRequestAbortedError";
  }
}

export function isBookAnalysisRequestAborted(error: unknown, signal?: AbortSignal): boolean {
  if (error instanceof BookAnalysisRequestAbortedError) {
    return true;
  }
  if (signal?.aborted) {
    return true;
  }
  if (error && typeof error === "object") {
    const named = error as { name?: string; cause?: unknown };
    if (named.name === "AbortError" || named.name === "BookAnalysisRequestAbortedError") {
      return true;
    }
    if (named.cause && named.cause !== error) {
      return isBookAnalysisRequestAborted(named.cause);
    }
  }
  return false;
}

export function throwIfBookAnalysisAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) {
    return;
  }
  if (signal.reason instanceof Error) {
    throw signal.reason;
  }
  throw new BookAnalysisRequestAbortedError();
}

export function resolveBookAnalysisTimeoutMs(kind: BookAnalysisTimeoutKind, override?: number): number {
  if (typeof override === "number" && Number.isFinite(override) && override > 0) {
    return Math.floor(override);
  }
  switch (kind) {
    case "notes":
      return getBookAnalysisNotesTimeoutMs();
    case "section":
      return getBookAnalysisSectionTimeoutMs();
    case "helper":
      return getBookAnalysisHelperTimeoutMs();
  }
}

/**
 * Establishes an isolated AsyncLocalStorage LLM usage tracking scope for a Book Analysis
 * invocation so `LlmInvocationUsageRecord` always attributes `bookAnalysisId` and `stage`
 * without inheriting unrelated novel, workflow, director, or market radar contexts.
 */
export function runBookAnalysisTrackedScope<T>(
  analysisId: string | null | undefined,
  stage: BookAnalysisStage,
  runner: () => Promise<T>,
): Promise<T> {
  return runWithLlmUsageTracking({
    bookAnalysisId: analysisId ?? null,
    stage,
    novelId: null,
    workflowTaskId: null,
    generationJobId: null,
    styleExtractionTaskId: null,
    directorTelemetry: false,
    directorRunId: null,
    directorNextRunId: null,
    directorStepIdempotencyKey: null,
    directorNodeKey: null,
    marketScanRunId: null,
    outlineProjectId: null,
  }, runner);
}

export function buildBookAnalysisPromptOptions(input: {
  provider?: LLMProvider;
  model?: string;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
  timeoutKind: BookAnalysisTimeoutKind;
  timeoutMs?: number;
  stage: BookAnalysisStage;
  entrypoint: BookAnalysisEntrypoint;
  taskId?: string | null;
  itemKey?: string | null;
}): PromptExecutionOptions {
  const timeoutMs = resolveBookAnalysisTimeoutMs(input.timeoutKind, input.timeoutMs);
  return {
    ...(input.provider ? { provider: input.provider } : {}),
    ...(input.model ? { model: input.model } : {}),
    temperature: input.temperature,
    maxTokens: input.maxTokens,
    signal: input.signal,
    timeoutMs,
    idleTimeoutMs: resolveBookAnalysisIdleTimeoutMs(input.timeoutKind, timeoutMs),
    stage: input.stage,
    entrypoint: input.entrypoint,
    ...(input.taskId ? { taskId: input.taskId } : {}),
    ...(input.itemKey ? { itemKey: input.itemKey } : {}),
  };
}

export function extractBookAnalysisErrorTokenUsage(error: unknown): LlmTokenUsageSnapshot | null {
  if (!error || typeof error !== "object") {
    return null;
  }
  if (error instanceof StructuredOutputError && error.diagnostics?.tokenUsage) {
    return error.diagnostics.tokenUsage;
  }
  const record = error as {
    tokenUsage?: LlmTokenUsageSnapshot | null;
    diagnostics?: { tokenUsage?: LlmTokenUsageSnapshot | null };
    cause?: unknown;
  };
  if (record.tokenUsage && record.tokenUsage.totalTokens > 0) {
    return record.tokenUsage;
  }
  if (record.diagnostics?.tokenUsage && record.diagnostics.tokenUsage.totalTokens > 0) {
    return record.diagnostics.tokenUsage;
  }
  if (record.cause && record.cause !== error) {
    return extractBookAnalysisErrorTokenUsage(record.cause);
  }
  return null;
}

/**
 * Computes a conservative per-call reservation size scaled to the actual prompt payload and
 * output limit so concurrent workers cannot overshoot a tight budget while short inputs
 * are not over-reserved.
 */
export function estimateBookAnalysisCallReservationTokens(input: {
  inputChars: number;
  maxTokens?: number;
  fallbackOutputTokens?: number;
}): number {
  const chars = Math.max(0, Math.floor(input.inputChars));
  const fallbackOutput = Math.max(60, Math.floor(input.fallbackOutputTokens ?? 2400));
  const maxOutput = typeof input.maxTokens === "number" && Number.isFinite(input.maxTokens) && input.maxTokens > 0
    ? Math.floor(input.maxTokens)
    : fallbackOutput;
  const inputEstimate = chars > 0 ? Math.max(40, Math.ceil(chars * 0.3)) : 120;
  const outputEstimate = chars > 0
    ? Math.min(maxOutput, Math.max(60, Math.ceil(chars * 0.15)))
    : Math.min(maxOutput, 240);
  return Math.max(100, inputEstimate + outputEstimate);
}
