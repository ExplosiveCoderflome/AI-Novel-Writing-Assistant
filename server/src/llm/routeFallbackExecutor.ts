import type { ChatOpenAI } from "@langchain/openai";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type { RouteFallbackChainEntry, TargetHealthCooldownConfig } from "@ai-novel/shared/types/novel/executionPlan";
import { runWithLlmLiveAttemptKind } from "../platform/llm/live/liveContext";
import { redactInvocationPayload } from "../platform/llm/usage";
import { classifyFallbackEligibility } from "./fallbackEligibility";
import { getResolvedLLMClientOptionsFromInstance, type ResolvedLLMClientOptions } from "./factory";
import { filterCompatibleFallbackCandidates } from "./modelCapabilities";
import { resolveModel, type TaskType } from "./modelRouter";
import { getRouteFallbackChainForTask, getRouteFallbackSettings } from "./routeFallbackSettings";
import { targetHealthRegistry } from "./targetHealthRegistry";

export interface RouteFallbackExecutionMeta {
  resolvedProvider?: LLMProvider;
  resolvedModel?: string;
  fallbackUsed: boolean;
  routeDegraded: boolean;
  routeDegradedReason: string | null;
  primaryErrorSummary: string | null;
}

interface CandidateAttemptSpec {
  provider?: LLMProvider;
  model?: string;
  temperature?: number;
  maxTokens?: number;
  requestProtocol?: RouteFallbackChainEntry["requestProtocol"];
  reasoningEffort?: RouteFallbackChainEntry["reasoningEffort"];
  isFallback: boolean;
  routeDegraded: boolean;
  routeDegradedReason: string | null;
  primaryErrorSummary: string | null;
}

function targetKey(provider: string, model: string): string {
  return `${provider.trim().toLowerCase()}::${model.trim().toLowerCase()}`;
}

function buildIsolatedFallbackClientOptions(input: {
  entry: RouteFallbackChainEntry;
  routeDegradedReason: string;
  primaryErrorSummary: string | null;
  timeoutMs?: number;
  promptMeta?: unknown;
  reasoningEnabled?: boolean;
}) {
  // Explicitly DO NOT forward primary taskType route preferences, baseURL, apiKey, authMode,
  // requestProtocol, or reasoningEffort so each fallback target runs with its own clean identity (#618 / #599).
  return {
    fallbackProvider: "deepseek" as LLMProvider,
    model: input.entry.model,
    ...(input.entry.temperature != null ? { temperature: input.entry.temperature } : {}),
    ...(input.entry.maxTokens != null ? { maxTokens: input.entry.maxTokens } : {}),
    requestProtocol: input.entry.requestProtocol ?? "auto",
    reasoningEffort: input.entry.reasoningEffort ?? null,
    ...(input.reasoningEnabled !== undefined ? { reasoningEnabled: input.reasoningEnabled } : {}),
    ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
    ...(input.promptMeta !== undefined ? { promptMeta: input.promptMeta } : {}),
    routeDegraded: true,
    routeDegradedReason: input.routeDegradedReason,
    primaryErrorSummary: input.primaryErrorSummary,
    fallbackUsed: true,
  };
}

/**
 * Resolves and invokes a plain/text LLM factory with opt-in route-level fallback chains
 * and in-process target health cooldown (#618).
 *
 * When `modelRouteFallback.config.enabled === false` (default), takes the zero-overhead
 * fast path with zero behavior change.
 */
export async function executeWithRouteFallback<T>(input: {
  taskType: TaskType;
  stage?: string | null;
  primaryProvider?: LLMProvider;
  primaryModel?: string;
  temperature?: number;
  reasoningEnabled?: boolean;
  maxTokens?: number;
  automaticMaxTokens?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  promptMeta?: unknown;
  createLlm: (provider: LLMProvider | undefined, options: Record<string, unknown>) => Promise<ChatOpenAI>;
  runAttempt: (llm: ChatOpenAI, resolved: ResolvedLLMClientOptions | undefined, spec: CandidateAttemptSpec) => Promise<T>;
}): Promise<{
  value: T;
  llm: ChatOpenAI;
  resolved: ResolvedLLMClientOptions | undefined;
  meta: RouteFallbackExecutionMeta;
}> {
  const settings = await getRouteFallbackSettings().catch(() => null);
  const rawChain = settings?.enabled
    ? getRouteFallbackChainForTask(input.taskType, input.stage, settings)
    : [];

  if (!settings?.enabled || rawChain.length === 0) {
    const llm = await input.createLlm(input.primaryProvider, {
      fallbackProvider: "deepseek",
      model: input.primaryModel,
      temperature: input.temperature,
      reasoningEnabled: input.reasoningEnabled,
      maxTokens: input.maxTokens,
      automaticMaxTokens: input.automaticMaxTokens,
      timeoutMs: input.timeoutMs,
      taskType: input.taskType,
      promptMeta: input.promptMeta,
    });
    const resolved = getResolvedLLMClientOptionsFromInstance(llm);
    const value = await input.runAttempt(llm, resolved, {
      provider: resolved?.provider ?? input.primaryProvider,
      model: resolved?.model ?? input.primaryModel,
      isFallback: false,
      routeDegraded: Boolean(resolved?.routeDegraded),
      routeDegradedReason: resolved?.routeDegradedReason ?? null,
      primaryErrorSummary: null,
    });
    return {
      value,
      llm,
      resolved,
      meta: {
        resolvedProvider: resolved?.provider ?? input.primaryProvider,
        resolvedModel: resolved?.model ?? input.primaryModel,
        fallbackUsed: false,
        routeDegraded: Boolean(resolved?.routeDegraded),
        routeDegradedReason: resolved?.routeDegradedReason ?? null,
        primaryErrorSummary: null,
      },
    };
  }

  const healthCooldown: TargetHealthCooldownConfig = settings.healthCooldown;
  const filtered = filterCompatibleFallbackCandidates(rawChain, { streaming: true }).compatible;

  // Determine primary identity so cooldown can skip straight to a healthy candidate without hitting a dead endpoint.
  const routeIdentity = (!input.primaryProvider || !input.primaryModel)
    ? await resolveModel(input.taskType).catch(() => null)
    : null;
  const primaryIdentity = {
    provider: input.primaryProvider ?? routeIdentity?.provider ?? "deepseek",
    model: input.primaryModel ?? routeIdentity?.model ?? "",
  };

  const dedupedChain = filtered.filter((entry) => (
    targetKey(entry.provider, entry.model) !== targetKey(primaryIdentity.provider, primaryIdentity.model)
  ));

  const primaryCoolingDown = healthCooldown.enabled
    && Boolean(primaryIdentity.model)
    && targetHealthRegistry.isCoolingDown(primaryIdentity);

  let primaryError: unknown = null;
  let primaryErrorSummary: string | null = null;
  const fallbackErrors: Array<{ provider: string; model: string; reason: string }> = [];

  if (primaryCoolingDown) {
    const state = targetHealthRegistry.getState(primaryIdentity);
    primaryErrorSummary = `主目标 ${primaryIdentity.provider}/${primaryIdentity.model} 冷却中（${state?.lastError ?? "连续失败"}）`;
  } else {
    try {
      const llm = await input.createLlm(input.primaryProvider, {
        fallbackProvider: "deepseek",
        model: input.primaryModel,
        temperature: input.temperature,
        reasoningEnabled: input.reasoningEnabled,
        maxTokens: input.maxTokens,
        automaticMaxTokens: input.automaticMaxTokens,
        timeoutMs: input.timeoutMs,
        taskType: input.taskType,
        promptMeta: input.promptMeta,
      });
      const resolved = getResolvedLLMClientOptionsFromInstance(llm);
      const value = await input.runAttempt(llm, resolved, {
        provider: resolved?.provider ?? input.primaryProvider,
        model: resolved?.model ?? input.primaryModel,
        isFallback: false,
        routeDegraded: Boolean(resolved?.routeDegraded),
        routeDegradedReason: resolved?.routeDegradedReason ?? null,
        primaryErrorSummary: null,
      });
      if (healthCooldown.enabled && (resolved?.model ?? primaryIdentity.model)) {
        targetHealthRegistry.recordSuccess({
          provider: resolved?.provider ?? primaryIdentity.provider,
          model: resolved?.model ?? primaryIdentity.model,
        });
      }
      return {
        value,
        llm,
        resolved,
        meta: {
          resolvedProvider: resolved?.provider ?? input.primaryProvider,
          resolvedModel: resolved?.model ?? input.primaryModel,
          fallbackUsed: false,
          routeDegraded: Boolean(resolved?.routeDegraded),
          routeDegradedReason: resolved?.routeDegradedReason ?? null,
          primaryErrorSummary: null,
        },
      };
    } catch (error) {
      primaryError = error;
      const eligibility = classifyFallbackEligibility(error, input.signal);
      primaryErrorSummary = redactInvocationPayload(eligibility.summary).slice(0, 300);
      if (!eligibility.eligible) {
        throw error;
      }
      if (healthCooldown.enabled && primaryIdentity.model) {
        targetHealthRegistry.recordFailure(
          primaryIdentity,
          healthCooldown,
          primaryErrorSummary,
          Date.now(),
          { retryAfterMs: eligibility.retryAfterMs, failureReason: eligibility.reason },
        );
      }
    }
  }

  for (const entry of dedupedChain) {
    if (healthCooldown.enabled && targetHealthRegistry.isCoolingDown(entry)) {
      continue;
    }
    const routeDegradedReason = primaryCoolingDown
      ? `${primaryErrorSummary ?? "主目标冷却中"}，直接切换至 ${entry.provider}/${entry.model}`
      : `主目标失败（${primaryErrorSummary ?? "可重试传输失败"}），降级至 ${entry.provider}/${entry.model}`;
    try {
      const result = await runWithLlmLiveAttemptKind("fallback", async () => {
        const llm = await input.createLlm(
          entry.provider,
          buildIsolatedFallbackClientOptions({
            entry,
            routeDegradedReason,
            primaryErrorSummary,
            timeoutMs: input.timeoutMs,
            promptMeta: input.promptMeta,
            reasoningEnabled: input.reasoningEnabled,
          }),
        );
        const resolved = getResolvedLLMClientOptionsFromInstance(llm);
        const value = await input.runAttempt(llm, resolved, {
          provider: resolved?.provider ?? entry.provider,
          model: resolved?.model ?? entry.model,
          isFallback: true,
          routeDegraded: true,
          routeDegradedReason,
          primaryErrorSummary,
        });
        return { value, llm, resolved };
      });
      if (healthCooldown.enabled) {
        targetHealthRegistry.recordSuccess(entry);
      }
      return {
        value: result.value,
        llm: result.llm,
        resolved: result.resolved,
        meta: {
          resolvedProvider: result.resolved?.provider ?? entry.provider,
          resolvedModel: result.resolved?.model ?? entry.model,
          fallbackUsed: true,
          routeDegraded: true,
          routeDegradedReason,
          primaryErrorSummary,
        },
      };
    } catch (fallbackError) {
      const eligibility = classifyFallbackEligibility(fallbackError, input.signal);
      const reason = redactInvocationPayload(eligibility.summary).slice(0, 300);
      fallbackErrors.push({ provider: entry.provider, model: entry.model, reason });
      if (!eligibility.eligible) {
        throw fallbackError;
      }
      if (healthCooldown.enabled) {
        targetHealthRegistry.recordFailure(
          entry,
          healthCooldown,
          reason,
          Date.now(),
          { retryAfterMs: eligibility.retryAfterMs, failureReason: eligibility.reason },
        );
      }
    }
  }

  if (primaryError) {
    if (typeof primaryError === "object" && fallbackErrors.length > 0) {
      try {
        Object.defineProperty(primaryError, "routeFallbackDiagnostics", {
          value: {
            routeDegraded: true,
            primaryErrorSummary,
            fallbackErrors,
          },
          configurable: true,
        });
      } catch {
        // Ignore non-extensible errors.
      }
    }
    throw primaryError;
  }

  const error = new Error(
    `主目标 ${primaryIdentity.provider}/${primaryIdentity.model} 与所有备用目标均处于冷却中，无法发起请求。`,
  );
  Object.defineProperty(error, "routeFallbackDiagnostics", {
    value: {
      routeDegraded: true,
      primaryErrorSummary,
      fallbackErrors,
    },
    configurable: true,
  });
  throw error;
}
