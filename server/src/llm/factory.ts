import { AppError } from "../middleware/errorHandler";
import { isPrismaMissingTableError } from "../db/prismaErrors";
import {demoModelConnection, demoPublicModelProfile, isDemoSandbox} from "../platform/deployment/demo/config";
import { invalidateCapabilityCache, isOfficialDeepSeekThinkingModel, loadCapability } from "./compatibility";
import {attachLLMCacheRequestPolicy,resolveCacheCapability} from "../platform/llm/cache";
import {attachExecutionSignal,assertLlmExecutionConfiguration,attachLlmExecutionPolicy,resolveScopedTaskOutputTokens,shouldUseProviderDefaultOutputLimit,useLegacyStructuredThinking} from "../platform/llm/execution";
import {
  DEFAULT_MODEL_OUTPUT_TOKENS,
  type LLMProvider,
  type ProviderAuthMode,
  type ProviderRequestProtocol,
  type ReasoningEffort,
} from "@ai-novel/shared/types/llm";
import type { LlmOutputBudgetTrace } from "@ai-novel/shared/types/llmUsage";
import type { ModelRouteRequestProtocol } from "@ai-novel/shared/types/novel";
import { ChatOpenAI } from "@langchain/openai";
import { modelFetch } from "../services/settings/modelProxy";
import type { PromptInvocationMeta } from "../prompting/core/promptTypes";
import { secretStore } from "../services/settings/secretStore";
import {
  getProviderExplicitReasoningEffort,
  getProviderRequestProtocol,
  listProviderExplicitReasoningEfforts,
  listProviderRequestProtocols,
  normalizeProviderRequestProtocol,
  registerProviderProtocolChangeListener,
  resolveDefaultProviderProtocol,
} from "../services/settings/ProviderProtocolSettingsService";
import { resolveModelTemperature } from "./capabilities";
import { createAnthropicLLM } from "./anthropicClient";
import { resolveOpenAICompatibleRequestHeaders } from "./authHeaders";
import { attachLLMDebugLogging } from "./debugLogging";
import { attachLLMRequestLimiter } from "./requestLimiter";
import { attachLLMRequestGuard } from "./requestGuard";
import {
  isDeepSeekThinkingModeProvider,
  normalizeOptionalReasoningEffort,
  resolveProviderReasoningBehavior,
} from "./reasoning";
import {
  resolveStructuredOutputProfile,
  type StructuredExecutionMode,
  type StructuredOutputProfile,
  type StructuredOutputStrategy,
} from "./structuredOutput";
import { attachLLMUsageTracking } from "./compatibility";
import { isLlmLiveFactoryObservationEnabled } from "../platform/llm/live/liveConfig";
import { getActiveLlmLiveContext } from "../platform/llm/live/liveContext";
import { matchesModelRouteIdentity, resolveModel, toStructuredOutputStrategy, type TaskType } from "./modelRouter";
import {
  getProviderEnvApiKey,
  getProviderEnvModel,
  isBuiltInProvider,
  providerRequiresApiKey,
  PROVIDERS,
  resolveProviderBaseUrl,
} from "./providers";

interface LLMOptions {
  model?: string;
  temperature?: number;
  apiKey?: string;
  baseURL?: string;
  authMode?: ProviderAuthMode;
  maxTokens?: number;
  automaticMaxTokens?: number;
  budgetOrigin?: Pick<LlmOutputBudgetTrace, "requestedMaxTokens" | "routeMaxTokens" | "automaticMaxTokens">;
  timeoutMs?: number;
  reasoningEnabled?: boolean;
  reasoningEffort?: ReasoningEffort | null;
  minimizeRequiredThinking?: boolean;
  executionMode?: StructuredExecutionMode;
  structuredStrategy?: StructuredOutputStrategy;
  requestProtocol?: ModelRouteRequestProtocol;
  modelKwargs?: Record<string, unknown>;
  fallbackProvider?: LLMProvider;
  taskType?: TaskType;
  promptMeta?: PromptInvocationMeta;
  modelRoute?: string;
  routeDegraded?: boolean;
  routeDegradedReason?: string | null;
  primaryErrorSummary?: string | null;
  fallbackUsed?: boolean;
  /** Force a fresh database read for provider secrets & capabilities (ignores non-pinned cache). */
  fresh?: boolean;
}

export interface ProviderSecret {
  key?: string;
  model?: string;
  baseURL?: string;
  authMode: ProviderAuthMode;
  requestProtocol?: ProviderRequestProtocol;
  displayName?: string;
  reasoningEnabled?: boolean;
  reasoningEffort?: ReasoningEffort | null;
  concurrencyLimit?: number | null;
  requestIntervalMs?: number | null;
}

export interface ResolvedLLMClientOptions {
  provider: LLMProvider;
  providerName: string;
  model: string;
  temperature: number;
  apiKey?: string;
  baseURL: string;
  authMode: ProviderAuthMode;
  maxTokens?: number;
  budgetTrace?: LlmOutputBudgetTrace;
  timeoutMs?: number;
  concurrencyLimit: number;
  requestIntervalMs: number;
  reasoningEnabled: boolean;
  reasoningEffort: ReasoningEffort | null;
  modelKwargs?: Record<string, unknown>;
  includeRawResponse: boolean;
  requestProtocol: ProviderRequestProtocol;
  executionMode: StructuredExecutionMode;
  structuredProfile?: StructuredOutputProfile | null;
  structuredStrategy?: StructuredOutputStrategy | null;
  reasoningForcedOff: boolean;
  taskType?: TaskType;
  promptMeta?: PromptInvocationMeta;
  modelRoute?: string;
  routeDegraded?: boolean;
  routeDegradedReason?: string | null;
  primaryErrorSummary?: string | null;
  fallbackUsed?: boolean;
  /** Force a fresh database read for provider secrets & capabilities (ignores non-pinned cache). */
  fresh?: boolean;
}

const providerSecrets = new Map<LLMProvider, ProviderSecret>();
const pinnedProviderSecrets = new Set<LLMProvider>();
registerProviderProtocolChangeListener((provider) => {
  if (!pinnedProviderSecrets.has(provider)) {
    providerSecrets.delete(provider);
  }
});
const RESOLVED_LLM_OPTIONS = Symbol("RESOLVED_LLM_OPTIONS");

type ChatOpenAIWithResolvedOptions = ChatOpenAI & {
  [RESOLVED_LLM_OPTIONS]?: ResolvedLLMClientOptions;
};

function normalizeOptionalText(value: string | null | undefined): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed || undefined;
}

function normalizeOptionalTimeoutMs(value: number | undefined): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return undefined;
  }
  return Math.floor(value);
}

function normalizeProviderAuthMode(value: unknown): ProviderAuthMode {
  return value === "x-api-key" || value === "none" ? value : "bearer";
}

function normalizeProviderSecret(secret: ProviderSecret): ProviderSecret {
  return {
    key: normalizeOptionalText(secret.key),
    model: normalizeOptionalText(secret.model),
    baseURL: normalizeOptionalText(secret.baseURL),
    authMode: normalizeProviderAuthMode(secret.authMode),
    requestProtocol: secret.requestProtocol ? normalizeProviderRequestProtocol(secret.requestProtocol) : undefined,
    displayName: normalizeOptionalText(secret.displayName),
    reasoningEnabled: secret.reasoningEnabled ?? true,
    reasoningEffort: normalizeOptionalReasoningEffort(secret.reasoningEffort),
    concurrencyLimit: normalizeLimitValue(secret.concurrencyLimit),
    requestIntervalMs: normalizeLimitValue(secret.requestIntervalMs),
  };
}

function normalizeLimitValue(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.floor(value);
}

function toProviderSecret(item: {
  key?: string | null;
  model?: string | null;
  baseURL?: string | null;
  authMode?: string | null;
  requestProtocol?: ProviderRequestProtocol | null;
  displayName?: string | null;
  reasoningEnabled?: boolean | null;
  reasoningEffort?: string | null;
  concurrencyLimit?: number | null;
  requestIntervalMs?: number | null;
}): ProviderSecret {
  return normalizeProviderSecret({
    key: item.key ?? undefined,
    model: item.model ?? undefined,
    baseURL: item.baseURL ?? undefined,
    authMode: normalizeProviderAuthMode(item.authMode),
    requestProtocol: item.requestProtocol ?? undefined,
    displayName: item.displayName ?? undefined,
    reasoningEnabled: item.reasoningEnabled ?? undefined,
    reasoningEffort: normalizeOptionalReasoningEffort(item.reasoningEffort),
    concurrencyLimit: normalizeLimitValue(item.concurrencyLimit),
    requestIntervalMs: normalizeLimitValue(item.requestIntervalMs),
  });
}

function resolvePersistedProviderReasoningEffort(input: {
  provider: LLMProvider;
  baseURL?: string | null;
  model?: string | null;
  legacyReasoningEffort?: string | null;
  explicitReasoningEffort?: ReasoningEffort | null;
}): ReasoningEffort | null {
  if (isDeepSeekThinkingModeProvider(input.provider, input.baseURL ?? undefined, input.model ?? undefined)) {
    return normalizeOptionalReasoningEffort(input.legacyReasoningEffort);
  }
  return input.explicitReasoningEffort ?? null;
}

export async function loadProviderApiKeys(): Promise<void> {
  try {
    const [keys, protocols, explicitEfforts] = await Promise.all([
      secretStore.listProviders({ onlyActive: true }),
      listProviderRequestProtocols(),
      listProviderExplicitReasoningEfforts(),
    ]);
    providerSecrets.clear();
    for (const item of keys) {
      providerSecrets.set(item.provider as LLMProvider, toProviderSecret({
        ...item,
        requestProtocol: protocols.get(item.provider) ?? resolveDefaultProviderProtocol(item.provider as LLMProvider),
        reasoningEffort: resolvePersistedProviderReasoningEffort({
          provider: item.provider as LLMProvider,
          baseURL: item.baseURL,
          model: item.model,
          legacyReasoningEffort: item.reasoningEffort,
          explicitReasoningEffort: explicitEfforts.get(item.provider) ?? null,
        }),
      }));
    }
  } catch (error) {
    if (isPrismaMissingTableError(error)) {
      return;
    }
    throw error;
  }
}

export function setProviderSecretCache(provider: LLMProvider, secret: ProviderSecret | null): void {
  if (!secret) {
    providerSecrets.delete(provider);
    pinnedProviderSecrets.delete(provider);
    return;
  }
  providerSecrets.set(provider, normalizeProviderSecret(secret));
  pinnedProviderSecrets.add(provider);
}

/**
 * Drops non-pinned in-memory provider secrets so multi-process workers observe
 * recent database edits made by the API process without disturbing test stubs.
 */
export function invalidateProviderSecretCache(provider?: LLMProvider): void {
  if (provider) {
    if (!pinnedProviderSecrets.has(provider)) {
      providerSecrets.delete(provider);
    }
    return;
  }
  for (const key of [...providerSecrets.keys()]) {
    if (!pinnedProviderSecrets.has(key)) {
      providerSecrets.delete(key);
    }
  }
}

export async function refreshRuntimeProviderSettings(): Promise<void> {
  invalidateProviderSecretCache();
  invalidateCapabilityCache();
  await loadProviderApiKeys();
}

export async function reloadProviderSecretCache(provider: LLMProvider): Promise<void> {
  const [secret, requestProtocol, explicitReasoningEffort] = await Promise.all([
    secretStore.getProvider(provider),
    getProviderRequestProtocol(provider),
    getProviderExplicitReasoningEffort(provider),
  ]);
  if (!secret || !secret.isActive) {
    providerSecrets.delete(provider);
    return;
  }
  providerSecrets.set(provider, toProviderSecret({
    ...secret,
    requestProtocol,
    reasoningEffort: resolvePersistedProviderReasoningEffort({
      provider,
      baseURL: secret.baseURL,
      model: secret.model,
      legacyReasoningEffort: secret.reasoningEffort,
      explicitReasoningEffort,
    }),
  }));
}

async function resolveProviderSecret(provider: LLMProvider, options?: { fresh?: boolean }): Promise<ProviderSecret | undefined> {
  const cached = providerSecrets.get(provider);
  if (cached && (!options?.fresh || pinnedProviderSecrets.has(provider))) {
    return cached;
  }
  try {
    const [secret, requestProtocol, explicitReasoningEffort] = await Promise.all([
      secretStore.getProvider(provider),
      getProviderRequestProtocol(provider),
      getProviderExplicitReasoningEffort(provider),
    ]);
    if (!secret || !secret.isActive) {
      if (!pinnedProviderSecrets.has(provider)) {
        providerSecrets.delete(provider);
      }
      return undefined;
    }
    const value = toProviderSecret({
      ...secret,
      requestProtocol,
      reasoningEffort: resolvePersistedProviderReasoningEffort({
        provider,
        baseURL: secret.baseURL,
        model: secret.model,
        legacyReasoningEffort: secret.reasoningEffort,
        explicitReasoningEffort,
      }),
    });
    providerSecrets.set(provider, value);
    return value;
  } catch (error) {
    if (isPrismaMissingTableError(error)) {
      return undefined;
    }
    throw error;
  }
}

function resolveDemoCapabilityProvider(baseURL: string, fallback: LLMProvider): LLMProvider {
  let host = "";
  try { host = new URL(baseURL).hostname.toLowerCase(); } catch { return fallback; }
  if (/(?:^|\.)api\.deepseek\.com$/.test(host)) return "deepseek";
  if (/(?:^|\.)dashscope\.aliyuncs\.com$/.test(host)) return "qwen";
  if (/(?:^|\.)open\.bigmodel\.cn$/.test(host)) return "glm";
  if (/(?:^|\.)generativelanguage\.googleapis\.com$/.test(host)) return "gemini";
  if (/(?:^|\.)moonshot\.(?:cn|ai)$/.test(host)) return "kimi";
  if (/(?:^|\.)api\.x\.ai$/.test(host)) return "grok";
  return fallback;
}

export async function resolveLLMClientOptions(
  provider?: LLMProvider,
  rawOptions: LLMOptions = {},
): Promise<ResolvedLLMClientOptions> {
  const demo = isDemoSandbox() ? demoModelConnection() : null;
  const options: LLMOptions = { ...rawOptions, ...demo };
  if (demo) provider = demo.provider;
  let resolvedProvider = provider ?? options.fallbackProvider ?? "deepseek";
  let resolvedModel = normalizeOptionalText(options.model);
  let resolvedTemperature: number | undefined = options.temperature;
  let resolvedMaxTokens: number | undefined = options.maxTokens;
  let routeMaxTokens: number | undefined;
  const automaticMaxTokens = options.automaticMaxTokens != null && Number.isSafeInteger(options.automaticMaxTokens)
    ? Math.max(DEFAULT_MODEL_OUTPUT_TOKENS, options.automaticMaxTokens) : DEFAULT_MODEL_OUTPUT_TOKENS;
  let resolvedModelRoute: string | undefined;
  let resolvedRouteDegraded = false;
  let routeReasoningEffort: ReasoningEffort | null = null;
  let routePreferencesMatch = false;

  if (options.taskType) {
    const hasExplicitProvider = provider != null;
    const hasExplicitModel = options.model != null;
    const shouldUseRouteProvider = !hasExplicitProvider && !hasExplicitModel;
    const route = await resolveModel(options.taskType, {
      ...(options.temperature != null ? { temperature: options.temperature } : {}),
      ...(options.maxTokens != null ? { maxTokens: options.maxTokens } : {}),
    });
    const routeIdentityModel = normalizeOptionalText(options.model)
      ?? (await resolveProviderSecret(resolvedProvider))?.model
      ?? getProviderEnvModel(resolvedProvider)
      ?? (isBuiltInProvider(resolvedProvider) ? PROVIDERS[resolvedProvider].defaultModel : undefined);
    routePreferencesMatch = (!hasExplicitProvider && !hasExplicitModel)
      || matchesModelRouteIdentity({ provider: resolvedProvider, model: routeIdentityModel }, route);
    if (shouldUseRouteProvider) {
      resolvedProvider = route.provider;
    }
    if (options.model == null && shouldUseRouteProvider) {
      resolvedModel = normalizeOptionalText(route.model);
    }
    if (options.temperature == null) {
      resolvedTemperature = route.temperature;
    }
    routeMaxTokens = routePreferencesMatch ? route.routeMaxTokens : undefined;
    if (routePreferencesMatch) {
      resolvedMaxTokens ??= routeMaxTokens ?? (options.automaticMaxTokens == null ? route.maxTokens : automaticMaxTokens);
    }
    if (routePreferencesMatch && (options.requestProtocol == null || options.requestProtocol === "auto")) {
      if (route.requestProtocol !== "auto") {
        options.requestProtocol = route.requestProtocol;
      }
    }
    if (routePreferencesMatch && options.structuredStrategy == null) {
      const routeStructuredStrategy = toStructuredOutputStrategy(route.structuredResponseFormat);
      if (routeStructuredStrategy) {
        options.structuredStrategy = routeStructuredStrategy;
      }
    }
    if (routePreferencesMatch) {
      routeReasoningEffort = route.reasoningEffort ?? null;
      resolvedModelRoute = route.routeKey;
      resolvedRouteDegraded = route.routeDegraded;
    }
  }

  const dbSecret = demo ? undefined : await resolveProviderSecret(resolvedProvider, { fresh: options.fresh });
  const providerName = isBuiltInProvider(resolvedProvider)
    ? PROVIDERS[resolvedProvider].name
    : dbSecret?.displayName ?? resolvedProvider;
  const apiKey = normalizeOptionalText(options.apiKey)
    ?? dbSecret?.key
    ?? getProviderEnvApiKey(resolvedProvider);

  if (!apiKey && providerRequiresApiKey(resolvedProvider)) {
    throw new AppError(`未配置 ${providerName} 的 API Key，请到「模型与厂商」补充配置。`, 400, { uiMessage: { key: "errors:providerApiKeyMissing", params: { provider: providerName } } });
  }

  const model = resolvedModel
    ?? dbSecret?.model
    ?? getProviderEnvModel(resolvedProvider)
    ?? (isBuiltInProvider(resolvedProvider) ? PROVIDERS[resolvedProvider].defaultModel : undefined);
  if (!model) {
    throw new AppError(`未配置 ${providerName} 的默认模型，请到「模型与厂商」补充配置。`, 400, { uiMessage: { key: "errors:providerModelMissing", params: { provider: providerName } } });
  }

  const baseURL = resolveProviderBaseUrl(
    resolvedProvider,
    options.baseURL ?? dbSecret?.baseURL,
    dbSecret?.baseURL,
  );
  if (!baseURL) {
    throw new AppError(`未配置 ${providerName} 的 API URL，请到「模型与厂商」补充配置。`, 400, { uiMessage: { key: "errors:providerUrlMissing", params: { provider: providerName } } });
  }
  const authMode = normalizeProviderAuthMode(options.authMode ?? dbSecret?.authMode);
  let capabilityBaseURL = baseURL;
  if (demo) {
    try { capabilityBaseURL = demoPublicModelProfile().baseURL; } catch { capabilityBaseURL = baseURL; }
  }
  const capabilityProvider = demo ? resolveDemoCapabilityProvider(capabilityBaseURL, resolvedProvider) : resolvedProvider;

  const capability = await loadCapability(
    { provider: capabilityProvider, model, baseURL: capabilityBaseURL },
    { fresh: options.fresh },
  );
  const temperature = resolveModelTemperature(capabilityProvider, model, resolvedTemperature);
  const timeoutMs = normalizeOptionalTimeoutMs(options.timeoutMs);
  const concurrencyLimit = normalizeLimitValue(dbSecret?.concurrencyLimit);
  const requestIntervalMs = normalizeLimitValue(dbSecret?.requestIntervalMs);
  const providerDefaultProtocol: ProviderRequestProtocol = dbSecret?.requestProtocol
    ?? (demo ? "openai_compatible" : await getProviderRequestProtocol(resolvedProvider));
  const requestProtocol: ProviderRequestProtocol =
    options.requestProtocol === "anthropic"
      ? "anthropic"
      : options.requestProtocol === "openai_responses"
        ? "openai_responses"
        : options.requestProtocol === "openai_compatible"
          ? "openai_compatible"
          : providerDefaultProtocol;
  const structuredStrategy = options.structuredStrategy;
  const executionMode = options.executionMode ?? "plain";
  const structuredProfile = executionMode === "structured"
    ? resolveStructuredOutputProfile({
      provider: capabilityProvider,
      model,
      baseURL: capabilityBaseURL,
      executionMode,
      requestProtocol,
    })
    : null;
  const explicitEffortOverride = options.reasoningEffort !== undefined
    ? normalizeOptionalReasoningEffort(options.reasoningEffort)
    : routeReasoningEffort;
  const requestedReasoningEnabled = options.reasoningEnabled
    ?? (explicitEffortOverride != null ? true : (demo ? false : (dbSecret?.reasoningEnabled ?? true)));
  const requestedReasoningEffort: ReasoningEffort | null = options.reasoningEffort !== undefined
    ? normalizeOptionalReasoningEffort(options.reasoningEffort)
    : routeReasoningEffort ?? normalizeOptionalReasoningEffort(dbSecret?.reasoningEffort);
  const shouldForceDisableReasoning = Boolean(
    structuredProfile
      && structuredProfile.requiresNonThinkingForStructured
      && (structuredProfile.supportsReasoningToggle || explicitEffortOverride == null),
  );
  const modernStructuredThinking = executionMode === "structured" && !useLegacyStructuredThinking();
  const defaultStructuredThinkingOff = modernStructuredThinking
    && options.reasoningEnabled == null
    && explicitEffortOverride == null;
  const reasoningEnabled = !shouldForceDisableReasoning && !defaultStructuredThinkingOff && requestedReasoningEnabled;
  resolvedMaxTokens ??= automaticMaxTokens;
  const origin = options.budgetOrigin ?? {
    requestedMaxTokens: options.maxTokens ?? null,
    routeMaxTokens: routeMaxTokens ?? null,
    automaticMaxTokens: options.maxTokens == null && routeMaxTokens == null ? resolvedMaxTokens ?? null : null,
  };
  const frozenMaxTokens = resolveScopedTaskOutputTokens(resolvedProvider, model, resolvedModelRoute ?? options.taskType, undefined);
  const providerSetsLimit = await shouldUseProviderDefaultOutputLimit({ demo: Boolean(demo), requestProtocol, frozenMaxTokens });
  const automaticTextBudget = origin.automaticMaxTokens
    ?? (origin.requestedMaxTokens == null && resolvedModelRoute === "writer" ? origin.routeMaxTokens : null);
  const reasoningReserveTokens = capability.reasoningRequired && automaticTextBudget != null && frozenMaxTokens == null
    ? DEFAULT_MODEL_OUTPUT_TOKENS / 2 : 0;
  let effectiveMaxTokens = frozenMaxTokens ?? Math.max(resolvedMaxTokens, (automaticTextBudget ?? 0) + reasoningReserveTokens);
  let source: LlmOutputBudgetTrace["source"] = frozenMaxTokens != null ? "frozen"
    : origin.requestedMaxTokens != null ? "task" : origin.routeMaxTokens != null ? "route" : "automatic";
  if (capability.maxOutputTokens != null) {
    const beforeEndpoint = frozenMaxTokens ?? origin.requestedMaxTokens ?? origin.routeMaxTokens
      ?? (automaticTextBudget == null ? effectiveMaxTokens : automaticTextBudget + reasoningReserveTokens);
    effectiveMaxTokens = Math.min(effectiveMaxTokens, capability.maxOutputTokens);
    if (beforeEndpoint > capability.maxOutputTokens) source = "endpoint";
  }
  const baseModelKwargs = options.modelKwargs ?? {};
  const reasoningBehavior = resolveProviderReasoningBehavior({
    provider: capabilityProvider,
    baseURL: capabilityBaseURL,
    model,
    reasoningEnabled,
    reasoningEffort: requestedReasoningEffort,
    minimizeRequiredThinking: !reasoningEnabled && (modernStructuredThinking || options.minimizeRequiredThinking === true),
    requestProtocol,
  });
  const officialStructuredDeepSeek = executionMode === "structured" && isOfficialDeepSeekThinkingModel({
    provider: capabilityProvider,
    model,
    baseURL: capabilityBaseURL,
  });
  const effectiveReasoningEnabled = !officialStructuredDeepSeek && (
    reasoningBehavior.reasoningEnabled || (modernStructuredThinking && capability.reasoningRequired === true)
  );
  const modelKwargs = {
    ...(reasoningBehavior.modelKwargs ?? {}),
    ...baseModelKwargs,
  };
  if (providerSetsLimit) {
    delete modelKwargs.max_tokens;
    delete modelKwargs.max_completion_tokens;
    delete modelKwargs.max_output_tokens;
  }

  return {
    provider: resolvedProvider,
    providerName,
    model,
    temperature,
    apiKey,
    baseURL,
    authMode,
    maxTokens: providerSetsLimit ? undefined : effectiveMaxTokens,
    budgetTrace: {
      ...origin,
      source: providerSetsLimit ? "provider" : source,
      endpointMaxTokens: capability.maxOutputTokens ?? null,
      frozenMaxTokens: frozenMaxTokens ?? null,
      structuredMaxTokens: null,
      ...(!providerSetsLimit && reasoningReserveTokens > 0 ? {reasoningReserveTokens: Math.min(reasoningReserveTokens,
        Math.max(0, effectiveMaxTokens - (automaticTextBudget ?? 0)))} : {}),
      finalMaxTokens: providerSetsLimit ? null : effectiveMaxTokens,
    },
    timeoutMs,
    concurrencyLimit,
    requestIntervalMs,
    reasoningEnabled: effectiveReasoningEnabled,
    reasoningEffort: reasoningBehavior.reasoningEffort,
    modelKwargs: Object.keys(modelKwargs).length > 0 ? modelKwargs : undefined,
    includeRawResponse: reasoningBehavior.includeRawResponse,
    requestProtocol,
    executionMode,
    structuredProfile,
    structuredStrategy: structuredStrategy ?? null,
    reasoningForcedOff: requestedReasoningEnabled && !effectiveReasoningEnabled,
    taskType: options.taskType,
    promptMeta: options.promptMeta,
    modelRoute: resolvedModelRoute,
    routeDegraded: options.routeDegraded ?? resolvedRouteDegraded,
    ...(options.routeDegradedReason !== undefined ? { routeDegradedReason: options.routeDegradedReason } : {}),
    ...(options.primaryErrorSummary !== undefined ? { primaryErrorSummary: options.primaryErrorSummary } : {}),
    ...(options.fallbackUsed !== undefined ? { fallbackUsed: options.fallbackUsed } : {}),
  };
}

export function buildOpenAICompatibleDefaultHeaders(
  authMode: ProviderAuthMode,
  apiKey?: string,
): Record<string, string | null> | undefined {
  if (authMode === "bearer") {
    return undefined;
  }
  return {
    Authorization: null,
    ...(authMode === "x-api-key" && apiKey ? { "x-api-key": apiKey } : {}),
  };
}

export function createLLMFromResolvedOptions(resolved: ResolvedLLMClientOptions): ChatOpenAI {
  if (isDemoSandbox()) resolved = {...resolved, ...demoModelConnection()};
  assertLlmExecutionConfiguration(resolved);
  const llm = resolved.requestProtocol === "anthropic"
    ? createAnthropicLLM({
      apiKey: resolved.apiKey,
      model: resolved.model,
      baseURL: resolved.baseURL,
      temperature: resolved.temperature,
      maxTokens: resolved.maxTokens,
      timeoutMs: resolved.timeoutMs,
      modelKwargs: resolved.modelKwargs,
      provider: resolved.provider,
      builtIn: isBuiltInProvider(resolved.provider),
      authMode: resolved.authMode,
    }) as ChatOpenAI
    : new ChatOpenAI({
      apiKey: resolved.apiKey ?? "ollama",
      model: resolved.model,
      modelName: resolved.model,
      temperature: resolved.temperature,
      maxTokens: resolved.maxTokens,
      timeout: resolved.timeoutMs,
      maxRetries: 0,
      ...(resolved.requestProtocol === "openai_responses" ? { useResponsesApi: true } : {}),
      modelKwargs: resolved.modelKwargs,
      __includeRawResponse: resolved.includeRawResponse,
      configuration: {
        baseURL: resolved.baseURL,
        fetch: async (url, init) => modelFetch(url, {
          ...init,
          headers: resolveOpenAICompatibleRequestHeaders(init?.headers, {
            provider: resolved.provider,
            builtIn: isBuiltInProvider(resolved.provider),
            protocol: resolved.requestProtocol,
            authMode: resolved.authMode,
            apiKey: resolved.apiKey,
          }),
        }),
        defaultHeaders: buildOpenAICompatibleDefaultHeaders(resolved.authMode, resolved.apiKey),
      },
    });
  const meta = {
    provider: resolved.provider,
    model: resolved.model,
    temperature: resolved.temperature,
    maxTokens: resolved.maxTokens,
    budgetTrace: resolved.budgetTrace,
    timeoutMs: resolved.timeoutMs,
    taskType: resolved.taskType,
    modelRoute: resolved.modelRoute,
    routeDegraded: resolved.routeDegraded,
    routeDegradedReason: resolved.routeDegradedReason,
    primaryErrorSummary: resolved.primaryErrorSummary,
    fallbackUsed: resolved.fallbackUsed,
    baseURL: resolved.baseURL,
    requestProtocol: resolved.requestProtocol,
    structuredMode: resolved.structuredStrategy,
    promptMeta: resolved.promptMeta,
  };
  if (isLlmLiveFactoryObservationEnabled()) {
    const activeLive = getActiveLlmLiveContext();
    if (activeLive) {
      activeLive.session.bindTarget({
        provider: resolved.provider,
        model: resolved.model,
        reasoningEnabled: resolved.reasoningEnabled,
      });
    }
  }
  const cacheAware=attachLLMCacheRequestPolicy(llm,resolveCacheCapability({model:resolved.model,baseURL:resolved.baseURL,protocol:resolved.requestProtocol==="anthropic"?"anthropic":"openai-compatible"}));
  const decorated = attachLLMDebugLogging(attachLLMUsageTracking(attachLLMRequestGuard(cacheAware, meta), meta, [resolved.apiKey ?? ""]), meta);
  const limited = attachLLMRequestLimiter(decorated, {
    provider: resolved.provider,
    model: resolved.model,
    concurrencyLimit: resolved.concurrencyLimit,
    requestIntervalMs: resolved.requestIntervalMs,
  });
  (limited as ChatOpenAIWithResolvedOptions)[RESOLVED_LLM_OPTIONS] = resolved;
  return attachLlmExecutionPolicy(attachExecutionSignal(limited),resolved);
}

export async function getLLM(provider?: LLMProvider, options: LLMOptions = {}): Promise<ChatOpenAI> {
  const resolved = await resolveLLMClientOptions(provider, options);
  return createLLMFromResolvedOptions(resolved);
}

export function getResolvedLLMClientOptionsFromInstance(llm: ChatOpenAI): ResolvedLLMClientOptions | undefined {
  return (llm as ChatOpenAIWithResolvedOptions)[RESOLVED_LLM_OPTIONS];
}
