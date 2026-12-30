import {
  type LLMProvider,
  type ProviderAuthMode,
  type ProviderRequestProtocol,
} from "@ai-novel/shared/types/llm";
import type {
  ModelRouteRequestProtocol,
  ModelRouteStructuredResponseFormat,
} from "@ai-novel/shared/types/novel";
import type {
  EffectiveModelConfigSummary,
  ModelRouteCompatibilityCheckResult,
} from "@ai-novel/shared/types/novel/executionPlan";
import { prisma } from "../db/prisma";
import { isPrismaMissingTableError } from "../db/prismaErrors";
import { isDemoSandbox } from "../platform/deployment/demo/config";
import {
  getUseProviderDefaultOutputLimit,
  shouldUseProviderDefaultOutputLimit,
} from "../platform/llm/execution";
import { getProviderRequestProtocol } from "../services/settings/ProviderProtocolSettingsService";
import { loadCapability, storedCapacityOverride } from "./compatibility";
import {
  buildEffectiveModelConfigSummary,
  checkModelRouteCompatibility,
  resolveModelCapacitySummary,
} from "./modelCapabilities";
import { normalizeTaskType } from "./modelRouter";
import { getRouteFallbackChainForTask, getRouteFallbackSettings } from "./routeFallbackSettings";
import { resolveStructuredFallbackPlan } from "./structuredFallbackPlan";

export interface ModelRoutePreflightInput {
  taskType: string;
  provider: LLMProvider;
  model: string;
  baseURL?: string;
  requestProtocol?: ModelRouteRequestProtocol;
  authMode?: ProviderAuthMode;
  structuredResponseFormat?: ModelRouteStructuredResponseFormat;
  maxTokens?: number | null;
  temperature?: number | null;
}

export interface ModelRoutePreflightResult {
  compatibility: ModelRouteCompatibilityCheckResult;
  effectiveSummary: EffectiveModelConfigSummary;
}

function resolveEffectiveProtocol(
  requested: ModelRouteRequestProtocol | undefined,
  providerDefault: ProviderRequestProtocol,
): ProviderRequestProtocol {
  if (requested === "anthropic" || requested === "openai_responses" || requested === "openai_compatible") {
    return requested;
  }
  return providerDefault;
}

/**
 * Single read-only preflight configuration resolver aligned with runtime `resolveLLMClientOptions`.
 * Never writes settings, constructs SDK clients, or triggers network calls.
 */
export async function resolveEffectiveModelRoutePreflight(
  input: ModelRoutePreflightInput,
): Promise<ModelRoutePreflightResult> {
  const normalizedTaskType = normalizeTaskType(input.taskType);
  const providerKey = await prisma.aPIKey.findUnique({
    where: { provider: input.provider },
    select: { baseURL: true, authMode: true, isActive: true },
  });
  const activeProviderKey = providerKey?.isActive !== false ? providerKey : null;
  const effectiveBaseUrl = input.baseURL ?? activeProviderKey?.baseURL ?? undefined;
  const effectiveAuthMode: ProviderAuthMode | undefined = input.authMode
    ?? (activeProviderKey?.authMode === "x-api-key" || activeProviderKey?.authMode === "none" || activeProviderKey?.authMode === "bearer"
      ? activeProviderKey.authMode
      : undefined);

  const [providerDefaultProtocol, capability, useProviderDefaultSetting] = await Promise.all([
    getProviderRequestProtocol(input.provider),
    loadCapability({ provider: input.provider, model: input.model, baseURL: effectiveBaseUrl }, { fresh: true }),
    getUseProviderDefaultOutputLimit(),
  ]);

  const effectiveProtocol = resolveEffectiveProtocol(input.requestProtocol, providerDefaultProtocol);
  const providerSetsLimit = await shouldUseProviderDefaultOutputLimit({
    demo: isDemoSandbox(),
    requestProtocol: effectiveProtocol,
    frozenMaxTokens: undefined,
  });

  const requiresStructured = normalizedTaskType !== "writer" && normalizedTaskType !== "chat";
  const strictJsonSchema = input.structuredResponseFormat === "json_schema";

  const compatibility = checkModelRouteCompatibility({
    provider: input.provider,
    model: input.model,
    baseURL: effectiveBaseUrl,
    requirements: {
      structuredOutput: requiresStructured,
      strictJsonSchema,
      streaming: !requiresStructured,
    },
  });

  const capacity = resolveModelCapacitySummary({
    provider: input.provider,
    model: input.model,
    baseURL: effectiveBaseUrl,
  });

  // Resolve effective output budget using the same precedence as `resolveLLMClientOptions`.
  const endpointCap = capability.maxOutputTokens ?? null;
  let budgetSourceOverride: EffectiveModelConfigSummary["budgetSource"] | undefined;
  let effectiveMaxTokensOverride: number | null | undefined;
  let providerDefaultLimitNote: string | null = null;

  if (providerSetsLimit) {
    budgetSourceOverride = "provider_default";
    effectiveMaxTokensOverride = null;
    providerDefaultLimitNote = "provider_omitted_limit";
  } else {
    if (useProviderDefaultSetting && effectiveProtocol === "anthropic") {
      providerDefaultLimitNote = "anthropic_requires_numeric_limit";
    }
    const routeTokens = typeof input.maxTokens === "number" && input.maxTokens > 0 ? input.maxTokens : null;
    if (routeTokens !== null) {
      if (endpointCap !== null && routeTokens > endpointCap) {
        budgetSourceOverride = "endpoint_cap";
        effectiveMaxTokensOverride = endpointCap;
      } else {
        budgetSourceOverride = "saved_task_route";
        effectiveMaxTokensOverride = routeTokens;
      }
    } else if (endpointCap !== null) {
      budgetSourceOverride = "endpoint_cap";
      effectiveMaxTokensOverride = endpointCap;
    } else if (capacity.maxOutputTokens.value !== null) {
      budgetSourceOverride = "model_default";
      effectiveMaxTokensOverride = capacity.maxOutputTokens.value;
    } else {
      budgetSourceOverride = "unknown";
      effectiveMaxTokensOverride = null;
    }
  }

  // Resolve task-accurate fallback target:
  // Text tasks (`writer` / `chat`) use route fallback chain; structured tasks use structured fallback plan.
  let fallbackScope: EffectiveModelConfigSummary["fallbackScope"] = "none";
  let fallbackEnabled = false;
  let fallbackTarget: { provider: LLMProvider; model: string } | null = null;

  if (!requiresStructured) {
    const routeFallback = await getRouteFallbackSettings(true);
    const chain = routeFallback.enabled
      ? getRouteFallbackChainForTask(normalizedTaskType, undefined, routeFallback)
        .filter((entry) => entry.provider !== input.provider || entry.model !== input.model)
      : [];
    if (routeFallback.enabled && chain.length > 0) {
      fallbackScope = "route_chain";
      fallbackEnabled = true;
      fallbackTarget = { provider: chain[0].provider, model: chain[0].model };
    } else {
      fallbackScope = "route_chain";
      fallbackEnabled = false;
      fallbackTarget = null;
    }
  } else {
    const plan = await resolveStructuredFallbackPlan({
      primaryTarget: { provider: input.provider, model: input.model },
      taskType: normalizedTaskType,
      defaultTemperature: input.temperature ?? 0.2,
      strictJsonSchema,
      streaming: false,
    });
    fallbackScope = "structured_fallback";
    fallbackEnabled = plan.candidates.length > 0;
    fallbackTarget = plan.candidates[0]
      ? { provider: plan.candidates[0].provider, model: plan.candidates[0].model }
      : null;
  }

  const effectiveSummary = buildEffectiveModelConfigSummary({
    taskType: input.taskType,
    provider: input.provider,
    model: input.model,
    baseURL: effectiveBaseUrl,
    requestProtocol: effectiveProtocol,
    authMode: effectiveAuthMode,
    routeMaxTokens: input.maxTokens ?? null,
    budgetSourceOverride,
    effectiveMaxTokensOverride,
    providerDefaultLimitNote,
    temperature: input.temperature ?? null,
    fallbackEnabled,
    fallbackScope,
    fallbackTarget,
  });

  return { compatibility, effectiveSummary };
}

/**
 * Reads an explicitly configured context window from:
 * 1) explicit env snapshot (`PRODUCTION_KERNEL_MODEL_WINDOWS` or injected envReader)
 * 2) user-saved per-model `maxContext` override in AppSetting.
 * Never guesses a context window from a model family name.
 */
export async function resolveConfiguredModelContextWindow(
  provider: LLMProvider,
  model: string,
  options?: {
    envReader?: (provider: LLMProvider, model: string) => Promise<number | null>;
    rawEnvWindows?: string;
    baseURL?: string;
    fresh?: boolean;
  },
): Promise<number | null> {
  if (!provider.trim() || !model.trim()) return null;
  if (options?.envReader) {
    const fromEnv = await options.envReader(provider, model);
    if (fromEnv !== null) return fromEnv;
  } else {
    const rawWindows = options?.rawEnvWindows ?? process.env.PRODUCTION_KERNEL_MODEL_WINDOWS;
    if (rawWindows) {
      try {
        const rows = JSON.parse(rawWindows);
        if (Array.isArray(rows)) {
          const match = rows.find((row) => {
            if (!row || typeof row !== "object") return false;
            const value = row as { provider?: unknown; model?: unknown; contextWindow?: unknown };
            return value.provider === provider
              && value.model === model
              && typeof value.contextWindow === "number"
              && Number.isSafeInteger(value.contextWindow)
              && value.contextWindow > 0;
          }) as { contextWindow: number } | undefined;
          if (match?.contextWindow) return match.contextWindow;
        }
      } catch {
        // Malformed env falls through to explicit user-configured DB override.
      }
    }
  }

  let resolvedBaseURL = options?.baseURL;
  if (resolvedBaseURL === undefined) {
    try {
      const keyRow = await prisma.aPIKey.findUnique({
        where: { provider },
        select: { baseURL: true, isActive: true },
      });
      if (keyRow?.isActive !== false && keyRow?.baseURL) {
        resolvedBaseURL = keyRow.baseURL;
      }
    } catch (error) {
      if (!isPrismaMissingTableError(error)) {
        throw error;
      }
    }
  }

  try {
    await loadCapability({ provider, model, baseURL: resolvedBaseURL }, { fresh: options?.fresh ?? true });
    const override = storedCapacityOverride({ provider, model, baseURL: resolvedBaseURL });
    if (typeof override.maxContext === "number" && Number.isSafeInteger(override.maxContext) && override.maxContext > 0) {
      return override.maxContext;
    }
  } catch (error) {
    if (!isPrismaMissingTableError(error)) {
      throw error;
    }
  }
  return null;
}
