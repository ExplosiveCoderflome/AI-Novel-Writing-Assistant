import { AppError } from "../middleware/errorHandler";
import { requestWritingModel } from "../platform/llm/execution/WritingModelScope";
import { isPrismaMissingTableError } from "../db/prismaErrors";
import {createDemoAiDisabledError, isDemoSandbox} from "../platform/deployment/demo/config";
import { invalidateCapabilityCache, isOfficialDeepSeekThinkingModel, loadCapability } from "./compatibility";
import {attachLLMCacheRequestPolicy,resolveCacheCapability} from "../platform/llm/cache";
import {attachExecutionSignal,assertLlmExecutionConfiguration,attachLlmExecutionPolicy,resolveScopedTaskOutputTokens,shouldUseProviderDefaultOutputLimit,useLegacyStructuredThinking} from "../platform/llm/execution";
import {
  DEFAULT_MODEL_OUTPUT_TOKENS,
  isLikelyAnthropicBaseUrl,
  isOpenAiOnlyOfficialBaseUrl,
  type LLMProvider,
  type ProviderAuthMode,
  type ProviderRequestProtocol,
  type ReasoningEffort,
} from "@ai-novel/shared/types/llm";
import { diagnosticHost, readResolution } from "../platform/llm/usage";
import type { LlmOutputBudgetTrace, LlmResolutionDiagnostics, ProviderResolutionSummary } from "@ai-novel/shared/types/llmUsage";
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
import { getActiveEnforcedSilentTimeoutMs, shouldDisableDefaultTransportTimeouts } from "./invokeTimeout";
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
import { computeEffectiveOutputBudget } from "./outputBudgetResolver";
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
  resolutionDiagnostics?: LlmResolutionDiagnostics;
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
const cacheTimes = new WeakMap<ProviderSecret, string>();
function rememberProvider(provider: LLMProvider, value: ProviderSecret): void {
  cacheTimes.set(value, new Date().toISOString());
  providerSecrets.set(provider, value);
}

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
      rememberProvider(item.provider as LLMProvider, toProviderSecret({
        ...item,
        requestProtocol: protocols.get(item.provider) ?? resolveDefaultProviderProtocol(item.provider as LLMProvider, item.baseURL),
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
  rememberProvider(provider, normalizeProviderSecret(secret));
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

async function readSavedProvider(provider: LLMProvider): Promise<ProviderSecret | undefined> {
  const secret = await secretStore.getProvider(provider);
  if (!secret?.isActive) return undefined;
  const [requestProtocol, explicitReasoningEffort] = await Promise.all([
    getProviderRequestProtocol(provider, secret.baseURL),
    getProviderExplicitReasoningEffort(provider),
  ]);
  return toProviderSecret({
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
}

export async function reloadProviderSecretCache(provider: LLMProvider): Promise<void> {
  const value = await readSavedProvider(provider);
  if (value) rememberProvider(provider, value);
  else providerSecrets.delete(provider);
}

async function resolveProviderSecret(provider: LLMProvider, options?: { fresh?: boolean }): Promise<ProviderSecret | undefined> {
  const cached = providerSecrets.get(provider);
  if (cached && (!options?.fresh || pinnedProviderSecrets.has(provider))) return cached;
  try {
    const value = await readSavedProvider(provider);
    if (value) rememberProvider(provider, value);
    else if (!pinnedProviderSecrets.has(provider)) providerSecrets.delete(provider);
    return value;
  } catch (error) {
    if (isPrismaMissingTableError(error)) return undefined;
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
  return resolveClient(provider, rawOptions);
}

/** Inspect the current process without populating or invalidating its provider cache. */
export async function inspectProviderResolution(provider: LLMProvider): Promise<ProviderResolutionSummary> {
  if (isDemoSandbox()) throw createDemoAiDisabledError();
  const saved = await readSavedProvider(provider);
  const active = providerSecrets.get(provider) ?? saved;
  const resolved = await resolveClient(provider, {}, { active });
  const fields = ["authMode", "requestProtocol", "model", "baseURL", "reasoningEnabled", "reasoningEffort"] as const;
  const savedMatches = !saved && !active ? null : Boolean(saved && active
    && fields.every((field) => saved[field] === active[field]));
  if (!resolved.resolutionDiagnostics) {
    throw new AppError("无法读取厂商生效设置。", 409, undefined, {
      uiMessage: { key: "serviceErrors:providerResolutionUnavailable" },
    });
  }
  return { provider, model: resolved.model, savedMatches, resolutionDiagnostics: resolved.resolutionDiagnostics };
}

async function resolveClient(
  provider: LLMProvider | undefined,
  rawOptions: LLMOptions,
  inspect?: { active: ProviderSecret | undefined },
): Promise<ResolvedLLMClientOptions> {
  if (isDemoSandbox()) {
    throw createDemoAiDisabledError();
  }
  const options: LLMOptions = { ...rawOptions };
  if (options.taskType && !options.apiKey) {
    const selected = requestWritingModel({ provider, model: options.model, baseURL: options.baseURL });
    if (selected) {
      provider = selected.provider;
      options.model = selected.model;
    }
  }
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

  const cached = providerSecrets.get(resolvedProvider);
  const dbSecret = inspect ? inspect.active : await resolveProviderSecret(resolvedProvider, { fresh: options.fresh });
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
  const capabilityBaseURL = baseURL;
  const capabilityProvider = resolvedProvider;

  const explicitBaseUrlOverride = Boolean(options.baseURL && options.baseURL.trim() !== dbSecret?.baseURL?.trim());
  let providerDefaultProtocol: ProviderRequestProtocol = dbSecret?.requestProtocol
    ?? await getProviderRequestProtocol(resolvedProvider, baseURL);
  if (
    explicitBaseUrlOverride
    && isLikelyAnthropicBaseUrl(baseURL)
    && !isLikelyAnthropicBaseUrl(dbSecret?.baseURL)
  ) {
    providerDefaultProtocol = "anthropic";
  }
  const requestedProtocol: ProviderRequestProtocol =
    options.requestProtocol === "anthropic"
      ? "anthropic"
      : options.requestProtocol === "openai_responses"
        ? "openai_responses"
        : options.requestProtocol === "openai_compatible"
          ? "openai_compatible"
          : providerDefaultProtocol;
  const requestProtocol: ProviderRequestProtocol =
    requestedProtocol === "anthropic" && isOpenAiOnlyOfficialBaseUrl(resolvedProvider, baseURL)
      ? "openai_compatible"
      : requestedProtocol;

  const capability = await loadCapability(
    { provider: capabilityProvider, model, baseURL: capabilityBaseURL, requestProtocol },
    { fresh: options.fresh },
  );
  const temperature = resolveModelTemperature(capabilityProvider, model, resolvedTemperature);
  const timeoutMs = normalizeOptionalTimeoutMs(options.timeoutMs);
  const concurrencyLimit = normalizeLimitValue(dbSecret?.concurrencyLimit);
  const requestIntervalMs = normalizeLimitValue(dbSecret?.requestIntervalMs);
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
    ?? (explicitEffortOverride != null ? true : (dbSecret?.reasoningEnabled ?? true));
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
  const frozenMaxTokens = resolveScopedTaskOutputTokens(resolvedProvider, model, resolvedModelRoute ?? options.taskType, undefined);
  const providerSetsLimit = await shouldUseProviderDefaultOutputLimit({ demo: false, requestProtocol, frozenMaxTokens });
  const outputBudget = computeEffectiveOutputBudget({
    requestedMaxTokens: options.maxTokens ?? null,
    routeMaxTokens: routeMaxTokens ?? null,
    fallbackBaseMaxTokens: resolvedMaxTokens ?? null,
    automaticMaxTokens: options.automaticMaxTokens ?? null,
    budgetOrigin: options.budgetOrigin,
    frozenMaxTokens,
    endpointMaxTokens: capability.maxOutputTokens ?? null,
    reasoningRequired: capability.reasoningRequired === true,
    resolvedModelRoute: resolvedModelRoute ?? null,
    providerSetsLimit,
  });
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

  const source = options.apiKey || options.baseURL || options.authMode
    ? "override" : !dbSecret ? "defaults" : cached === dbSecret ? "cache" : "saved";
  const resolutionDiagnostics = readResolution({
    host: diagnosticHost(baseURL),
    authMode,
    protocol: requestProtocol,
    reasoningEnabled: effectiveReasoningEnabled,
    reasoningEffort: reasoningBehavior.reasoningEffort ?? null,
    source,
    cachedAt: dbSecret ? cacheTimes.get(dbSecret) ?? null : null,
    route: resolvedModelRoute ? "task" : options.model ? "explicit" : "provider",
    routeDegraded: options.routeDegraded ?? resolvedRouteDegraded,
    fallbackUsed: options.fallbackUsed === true,
  });

  return {
    resolutionDiagnostics,
    provider: resolvedProvider,
    providerName,
    model,
    temperature,
    apiKey,
    baseURL,
    authMode,
    maxTokens: outputBudget.maxTokens,
    budgetTrace: outputBudget.budgetTrace,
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
  if (isDemoSandbox()) {
    throw createDemoAiDisabledError();
  }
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
          ...(init?.signal && shouldDisableDefaultTransportTimeouts(getActiveEnforcedSilentTimeoutMs())
            ? { disableDefaultTimeouts: true }
            : {}),
        }),
        defaultHeaders: buildOpenAICompatibleDefaultHeaders(resolved.authMode, resolved.apiKey),
      },
    });
  const meta = {
    resolutionDiagnostics: resolved.resolutionDiagnostics,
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
