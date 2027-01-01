import { randomUUID } from "node:crypto";
import { normalizeWritingLanguage } from "@ai-novel/shared/types/novel";
import { DEFAULT_MODEL_OUTPUT_TOKENS } from "@ai-novel/shared/types/llm";
import type { StructuredResponseEvidence } from "@ai-novel/shared/types/structuredDiagnostics";
import { runWithInvocationChain } from "../../../../llm/compatibility";
import { StructuredOutputError } from "../../../../llm/structuredOutput";
import { AppError } from "../../../../middleware/errorHandler";
import { describeShortStoryBudgetFailure } from "../../../../platform/llm/diagnostics/StructuredDiagnosticStore";
import { runStructuredPrompt } from "../../../../prompting/core/promptRunner";
import type { PromptAsset, PromptExecutionOptions } from "../../../../prompting/core/promptTypes";
import {
  shortStoryPlanPrompt,
  shortStoryPatchRepairPrompt,
  type ShortStoryPatchPromptInput,
  type ShortStoryPlanPromptInput,
} from "../../../../prompting/prompts/shortStory/shortStory.prompts";

const AUTOMATIC_CEILING = 48 * 1024;

interface StoryCall<I> {
  promptInput: I;
  options: PromptExecutionOptions;
  beforeRetry?: () => Promise<void>;
}

export function runShortStoryPlan(input: StoryCall<ShortStoryPlanPromptInput>) {
  // Estimate the amount of plan detail without deciding the story's segment count.
  const { requiredSegmentCount, targetWordCount } = input.promptInput;
  const segments = requiredSegmentCount ?? Math.ceil(targetWordCount / 3750);
  const budget = DEFAULT_MODEL_OUTPUT_TOKENS + Math.max(0, Math.min(8, segments) - 4) * 2048;
  return runBudgetedCall(input, shortStoryPlanPrompt, budget, "plan");
}

export function runShortStoryPatch(input: StoryCall<ShortStoryPatchPromptInput> & { beforeRetry: () => Promise<void> }) {
  const { segments, plan, requiredSegmentOrders, allowedSegmentOrders } = input.promptInput;
  const scope = new Set(requiredSegmentOrders ?? allowedSegmentOrders);
  const charsPerUnit = normalizeWritingLanguage(input.options.writingLanguage) === "en" ? 6 : 1;
  let characters = 0;
  for (const segment of segments) {
    if (segment.humanEdited || !scope.has(segment.order)) continue;
    const target = (plan.segments.find(item => item.order === segment.order)?.targetWordCount ?? 0) * charsPerUnit;
    characters += Math.max(segment.content.length, target);
  }
  // Every patch returns a whole replacement. Leave room for JSON and residual review notes.
  const estimate = Math.ceil(characters * 1.5) + 2048;
  const budget = Math.min(AUTOMATIC_CEILING, Math.max(DEFAULT_MODEL_OUTPUT_TOKENS, estimate));
  return runBudgetedCall(input, shortStoryPatchRepairPrompt, budget, "patch");
}

function retryBudget(response: StructuredResponseEvidence): number | undefined {
  const trace = response.budgetTrace;
  const limit = response.maxTokens;
  if (trace?.source !== "automatic" || limit == null) return undefined;

  const used = response.tokenUsage?.completionTokens;
  const truncated = response.finishReason === "length" || response.finishReason === "max_tokens";
  if (used == null ? !truncated : used < limit) return undefined;

  const retryLimit = Math.min(limit * 2, AUTOMATIC_CEILING, trace.endpointMaxTokens ?? Infinity);
  if (retryLimit <= limit) return undefined;
  // The factory adds the mandatory reasoning reserve to the automatic text allowance.
  return retryLimit - (trace.reasoningReserveTokens ?? 0);
}

function runBudgetedCall<I, O, R>(
  input: StoryCall<I>, asset: PromptAsset<I, O, R>, initialBudget: number, kind: "plan" | "patch",
) {
  const structuredDiagnosticContext = { invocationId: randomUUID(), nextAttempt: 0 };
  let automaticMaxTokens = initialBudget;
  return runWithInvocationChain(async () => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await runStructuredPrompt({
          asset,
          promptInput: input.promptInput,
          options: {
            ...input.options,
            automaticMaxTokens,
            reasoningEnabled: false,
            structuredDiagnosticContext,
            disableAutomaticOutputBudgetRetry: true,
          },
        });
      } catch (error) {
        if (!(error instanceof StructuredOutputError)) throw error;
        const response = error.diagnostics.response;
        const message = response && describeShortStoryBudgetFailure(response, kind);
        if (!message || !response) throw error;

        const nextBudget = attempt === 0 && !error.diagnostics.fallbackUsed && !input.options.signal?.aborted
          ? retryBudget(response) : undefined;
        if (nextBudget == null) throw new AppError(message, 502);
        await input.beforeRetry?.();
        automaticMaxTokens = nextBudget;
      }
    }
  });
}
