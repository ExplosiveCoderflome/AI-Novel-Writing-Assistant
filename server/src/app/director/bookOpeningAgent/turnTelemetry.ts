import { classifyFallbackEligibility } from "../../../llm/fallbackEligibility";
import { extractStructuredOutputErrorCategory, StructuredOutputError } from "../../../llm/structuredOutput";
import { runWithInvocationUsageObserver, type InvocationUsageRecord } from "../../../platform/llm/usage";

export interface BookOpeningTurnSummaryLog {
  sessionId: string;
  turnId: string;
  kind: "dialogue" | "trial";
  status: "completed" | "failed" | "interrupted";
  durationMs: number;
  callCount: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  provider: string | null;
  model: string | null;
  failureCategory: string | null;
}

export function classifyBookOpeningFailure(error: unknown, signal?: AbortSignal): string {
  if (signal?.aborted) {
    return "cancelled";
  }
  const structuredCategory = error instanceof StructuredOutputError
    ? error.category
    : extractStructuredOutputErrorCategory(error instanceof Error ? error.message : String(error ?? ""));
  if (structuredCategory) {
    return structuredCategory;
  }
  const eligibility = classifyFallbackEligibility(error, signal);
  if (eligibility.eligible && eligibility.reason) {
    return eligibility.reason;
  }
  return eligibility.nonRetryableReason ?? "unknown";
}

/**
 * Runs a book-opening dialogue or trial turn under an invocation usage observer and emits a
 * single reconcilable per-turn summary log with sessionId, turnId, token totals, and failure category (#587).
 */
export async function runBookOpeningObservedTurn<T>(input: {
  sessionId: string;
  turnId: string;
  kind: "dialogue" | "trial";
  signal?: AbortSignal;
  provider?: string;
  model?: string;
  logger?: (summary: BookOpeningTurnSummaryLog) => void;
}, runner: () => Promise<T>): Promise<T> {
  const startedAt = Date.now();
  let callCount = 0;
  let promptTokens = 0;
  let completionTokens = 0;
  let totalTokens = 0;
  let lastProvider: string | null = input.provider ?? null;
  let lastModel: string | null = input.model ?? null;
  const emit = input.logger ?? ((summary: BookOpeningTurnSummaryLog) => {
    console.info("[book-opening-agent] turn summary", summary);
  });

  const onUsageRecord = (record: InvocationUsageRecord) => {
    callCount += 1;
    if (record.provider) lastProvider = String(record.provider);
    if (record.model) lastModel = record.model;
    if (record.usage) {
      promptTokens += record.usage.promptTokens ?? 0;
      completionTokens += record.usage.completionTokens ?? 0;
      totalTokens += record.usage.totalTokens ?? 0;
    }
  };

  try {
    const result = await runWithInvocationUsageObserver(onUsageRecord, runner);
    emit({
      sessionId: input.sessionId,
      turnId: input.turnId,
      kind: input.kind,
      status: input.signal?.aborted ? "interrupted" : "completed",
      durationMs: Date.now() - startedAt,
      callCount,
      promptTokens,
      completionTokens,
      totalTokens,
      provider: lastProvider,
      model: lastModel,
      failureCategory: input.signal?.aborted ? "cancelled" : null,
    });
    return result;
  } catch (error) {
    const isCancelled = Boolean(input.signal?.aborted);
    emit({
      sessionId: input.sessionId,
      turnId: input.turnId,
      kind: input.kind,
      status: isCancelled ? "interrupted" : "failed",
      durationMs: Date.now() - startedAt,
      callCount,
      promptTokens,
      completionTokens,
      totalTokens,
      provider: lastProvider,
      model: lastModel,
      failureCategory: classifyBookOpeningFailure(error, input.signal),
    });
    throw error;
  }
}
