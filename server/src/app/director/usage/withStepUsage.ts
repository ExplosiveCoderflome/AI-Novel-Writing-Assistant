import { withFrozenNovelWritingLanguage } from "../../../prompting/execution/writingLanguage";
import type { StepHandler } from "../../../modules/director";
import { runWithLlmUsageTracking } from "../../../llm/usageTracking";
import { runWithInvocationUsageObserver } from "../../../platform/llm/usage";

function readInvocationTotalTokens(usage: {
  promptTokens?: number | null;
  completionTokens?: number | null;
  totalTokens?: number | null;
} | null | undefined): number {
  if (!usage) return 0;
  if (typeof usage.totalTokens === "number" && Number.isFinite(usage.totalTokens) && usage.totalTokens > 0) {
    return Math.round(usage.totalTokens);
  }
  const prompt = typeof usage.promptTokens === "number" && Number.isFinite(usage.promptTokens) && usage.promptTokens > 0
    ? usage.promptTokens
    : 0;
  const completion = typeof usage.completionTokens === "number" && Number.isFinite(usage.completionTokens) && usage.completionTokens > 0
    ? usage.completionTokens
    : 0;
  return Math.round(prompt + completion);
}

export function withStepUsage<T extends Record<string, StepHandler>>(handlers: T): T {
  return Object.fromEntries(Object.entries(handlers).map(([id, handler]) => [id, (async (context) => {
    let observedTokens = 0;
    const result = await withFrozenNovelWritingLanguage(
      context.contract.novelId,
      context.contract.launchInput?.writingLanguage,
      () => runWithLlmUsageTracking(
        { directorNextRunId: context.runId, novelId: context.contract.novelId, stage: id },
        () => runWithInvocationUsageObserver(
          (record) => {
            observedTokens += readInvocationTotalTokens(record.usage);
          },
          () => handler(context),
        ),
      ),
    );
    const explicitTokens = typeof result.tokensUsed === "number" && Number.isFinite(result.tokensUsed) && result.tokensUsed > 0
      ? Math.round(result.tokensUsed)
      : 0;
    const tokensUsed = explicitTokens > 0 ? explicitTokens : observedTokens;
    return tokensUsed > 0 ? { ...result, tokensUsed } : result;
  }) as StepHandler])) as T;
}
