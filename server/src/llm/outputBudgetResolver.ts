import { DEFAULT_MODEL_OUTPUT_TOKENS } from "@ai-novel/shared/types/llm";
import type { LlmOutputBudgetTrace } from "@ai-novel/shared/types/llmUsage";
import type { EffectiveModelConfigSummary } from "@ai-novel/shared/types/novel/executionPlan";

export interface OutputBudgetResolutionInput {
  requestedMaxTokens?: number | null;
  routeMaxTokens?: number | null;
  /** Resolved fallback numeric allowance (e.g. route default maxTokens) when neither requested nor routeMaxTokens is set. */
  fallbackBaseMaxTokens?: number | null;
  automaticMaxTokens?: number | null;
  budgetOrigin?: Pick<LlmOutputBudgetTrace, "requestedMaxTokens" | "routeMaxTokens" | "automaticMaxTokens">;
  frozenMaxTokens?: number | null;
  endpointMaxTokens?: number | null;
  reasoningRequired?: boolean;
  resolvedModelRoute?: string | null;
  providerSetsLimit: boolean;
}

export interface OutputBudgetResolutionResult {
  maxTokens: number | undefined;
  effectiveMaxTokens: number | null;
  budgetTrace: LlmOutputBudgetTrace;
  summaryBudgetSource: EffectiveModelConfigSummary["budgetSource"];
}

/**
 * Single source of truth for per-call output token budget calculation, shared by
 * runtime `resolveLLMClientOptions` and read-only preflight `resolveEffectiveModelRoutePreflight`.
 *
 * Strictly separates model capability ceiling (`endpointMaxTokens`) from task request budget
 * (`requestedMaxTokens` / `routeMaxTokens` / `DEFAULT_MODEL_OUTPUT_TOKENS`): raising a model's
 * max output capability NEVER inflates an ordinary task's default output allowance.
 */
export function computeEffectiveOutputBudget(
  input: OutputBudgetResolutionInput,
): OutputBudgetResolutionResult {
  const automaticAllowance = input.automaticMaxTokens != null && Number.isSafeInteger(input.automaticMaxTokens)
    ? Math.max(DEFAULT_MODEL_OUTPUT_TOKENS, input.automaticMaxTokens)
    : DEFAULT_MODEL_OUTPUT_TOKENS;
  const resolvedBase = input.requestedMaxTokens
    ?? input.routeMaxTokens
    ?? input.fallbackBaseMaxTokens
    ?? automaticAllowance;
  const origin = input.budgetOrigin ?? {
    requestedMaxTokens: input.requestedMaxTokens ?? null,
    routeMaxTokens: input.routeMaxTokens ?? null,
    automaticMaxTokens: input.requestedMaxTokens == null && input.routeMaxTokens == null ? resolvedBase : null,
  };
  const frozenMaxTokens = input.frozenMaxTokens ?? null;
  const endpointMaxTokens = input.endpointMaxTokens ?? null;
  const automaticTextBudget = origin.automaticMaxTokens
    ?? (origin.requestedMaxTokens == null && input.resolvedModelRoute === "writer" ? origin.routeMaxTokens : null);
  const reasoningReserveTokens = input.reasoningRequired && automaticTextBudget != null && frozenMaxTokens == null
    ? DEFAULT_MODEL_OUTPUT_TOKENS / 2
    : 0;
  let effectiveMaxTokens = frozenMaxTokens
    ?? Math.max(resolvedBase, (automaticTextBudget ?? 0) + reasoningReserveTokens);
  let traceSource: LlmOutputBudgetTrace["source"] = frozenMaxTokens != null
    ? "frozen"
    : origin.requestedMaxTokens != null
      ? "task"
      : origin.routeMaxTokens != null
        ? "route"
        : "automatic";

  if (endpointMaxTokens != null) {
    const beforeEndpoint = frozenMaxTokens
      ?? origin.requestedMaxTokens
      ?? origin.routeMaxTokens
      ?? (automaticTextBudget == null ? effectiveMaxTokens : automaticTextBudget + reasoningReserveTokens);
    effectiveMaxTokens = Math.min(effectiveMaxTokens, endpointMaxTokens);
    if (beforeEndpoint > endpointMaxTokens) {
      traceSource = "endpoint";
    }
  }

  const finalSource: LlmOutputBudgetTrace["source"] = input.providerSetsLimit ? "provider" : traceSource;
  const finalMaxTokens = input.providerSetsLimit ? null : effectiveMaxTokens;
  const summaryBudgetSource: EffectiveModelConfigSummary["budgetSource"] =
    finalSource === "provider"
      ? "provider_default"
      : finalSource === "endpoint"
        ? "endpoint_cap"
        : finalSource === "task"
          ? "explicit_request"
          : finalSource === "route"
            ? "saved_task_route"
            : "task_default";

  return {
    maxTokens: input.providerSetsLimit ? undefined : effectiveMaxTokens,
    effectiveMaxTokens: finalMaxTokens,
    budgetTrace: {
      ...origin,
      source: finalSource,
      endpointMaxTokens,
      frozenMaxTokens,
      structuredMaxTokens: null,
      ...(!input.providerSetsLimit && reasoningReserveTokens > 0
        ? {
          reasoningReserveTokens: Math.min(
            reasoningReserveTokens,
            Math.max(0, effectiveMaxTokens - (automaticTextBudget ?? 0)),
          ),
        }
        : {}),
      finalMaxTokens,
    },
    summaryBudgetSource,
  };
}
