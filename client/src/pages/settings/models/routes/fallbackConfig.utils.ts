import type { LLMProvider, ReasoningEffort } from "@ai-novel/shared/types/llm";
import type {
  ModelRouteRequestProtocol,
  ModelRouteStructuredResponseFormat,
} from "@ai-novel/shared/types/novel";
import type {
  RouteFallbackChainEntry,
  RouteFallbackSettings,
  StructuredFallbackTaskOverride,
  TargetHealthCooldownConfig,
} from "@ai-novel/shared/types/novel/executionPlan";
import {
  parseMaxTokens,
  parseStructuredRetryCount,
  parseTemperature,
  validateRouteDraft,
  type RouteDraft,
} from "../../modelRoutes.utils.ts";

export const MIN_FAILURE_THRESHOLD = 1;
export const MAX_FAILURE_THRESHOLD = 10;
export const MIN_COOLDOWN_SECONDS = 5;
export const MAX_COOLDOWN_SECONDS = 300;
export const DEFAULT_FAILURE_THRESHOLD = 2;
export const DEFAULT_COOLDOWN_SECONDS = 60;

export interface HealthCooldownDraft {
  enabled: boolean;
  failureThreshold: string;
  cooldownSeconds: string;
}

export interface HealthCooldownErrors {
  failureThreshold?: true;
  cooldownSeconds?: true;
}

export interface RouteFallbackSettingsDraft {
  enabled: boolean;
  healthCooldown: HealthCooldownDraft;
  chains: Record<string, RouteDraft[]>;
}

export type StructuredOverrideMaxTokensMode = "inherit" | "system_default";

export interface StructuredOverrideDraft extends RouteDraft {
  enabled: boolean;
  retryCount: string;
  maxTokensMode?: StructuredOverrideMaxTokensMode;
  overrideProtocol: boolean;
  overrideFormat: boolean;
  overrideEffort: boolean;
}

export function healthCooldownToDraft(config?: TargetHealthCooldownConfig | null): HealthCooldownDraft {
  const seconds = config?.cooldownMs
    ? Math.max(MIN_COOLDOWN_SECONDS, Math.min(MAX_COOLDOWN_SECONDS, Math.round(config.cooldownMs / 1000)))
    : DEFAULT_COOLDOWN_SECONDS;
  return {
    enabled: config?.enabled === true,
    failureThreshold: String(config?.failureThreshold ?? DEFAULT_FAILURE_THRESHOLD),
    cooldownSeconds: String(seconds),
  };
}

export function parseFailureThreshold(value: string): number | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const parsed = Number(trimmed);
  return Number.isInteger(parsed) && parsed >= MIN_FAILURE_THRESHOLD && parsed <= MAX_FAILURE_THRESHOLD
    ? parsed
    : undefined;
}

export function parseCooldownSeconds(value: string): number | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const parsed = Number(trimmed);
  return Number.isInteger(parsed) && parsed >= MIN_COOLDOWN_SECONDS && parsed <= MAX_COOLDOWN_SECONDS
    ? parsed
    : undefined;
}

export function validateHealthCooldownDraft(draft: HealthCooldownDraft): HealthCooldownErrors {
  const errors: HealthCooldownErrors = {};
  if (parseFailureThreshold(draft.failureThreshold) === undefined) {
    errors.failureThreshold = true;
  }
  if (parseCooldownSeconds(draft.cooldownSeconds) === undefined) {
    errors.cooldownSeconds = true;
  }
  return errors;
}

export function healthCooldownHasErrors(draft: HealthCooldownDraft): boolean {
  return Object.keys(validateHealthCooldownDraft(draft)).length > 0;
}

export function buildHealthCooldownPayload(draft: HealthCooldownDraft): TargetHealthCooldownConfig {
  return {
    enabled: draft.enabled,
    failureThreshold: parseFailureThreshold(draft.failureThreshold) ?? DEFAULT_FAILURE_THRESHOLD,
    cooldownMs: (parseCooldownSeconds(draft.cooldownSeconds) ?? DEFAULT_COOLDOWN_SECONDS) * 1000,
  };
}

export function chainEntryToDraft(entry: RouteFallbackChainEntry): RouteDraft {
  return {
    provider: entry.provider,
    model: entry.model,
    temperature: entry.temperature != null ? String(entry.temperature) : "",
    maxTokens: entry.maxTokens != null ? String(entry.maxTokens) : "",
    requestProtocol: entry.requestProtocol ?? "auto",
    structuredResponseFormat: entry.structuredResponseFormat ?? "auto",
    reasoningEffort: entry.reasoningEffort ?? "",
  };
}

export function routeFallbackSettingsToDraft(settings?: RouteFallbackSettings | null): RouteFallbackSettingsDraft {
  const chains: Record<string, RouteDraft[]> = {};
  for (const [key, entries] of Object.entries(settings?.chains ?? {})) {
    chains[key] = entries.map(chainEntryToDraft);
  }
  return {
    enabled: settings?.enabled === true,
    healthCooldown: healthCooldownToDraft(settings?.healthCooldown),
    chains,
  };
}

export function validateChainEntryDraft(draft: RouteDraft): Partial<Record<"provider" | "model" | "temperature" | "maxTokens", true>> {
  const errors: Partial<Record<"provider" | "model" | "temperature" | "maxTokens", true>> = {
    ...validateRouteDraft(draft),
  };
  if (!draft.provider.trim()) errors.provider = true;
  if (!draft.model.trim()) errors.model = true;
  return errors;
}

export function routeFallbackDraftHasErrors(draft: RouteFallbackSettingsDraft): boolean {
  if (healthCooldownHasErrors(draft.healthCooldown)) return true;
  for (const entries of Object.values(draft.chains)) {
    for (const entry of entries) {
      if (Object.keys(validateChainEntryDraft(entry)).length > 0) {
        return true;
      }
    }
  }
  return false;
}

export function buildRouteFallbackSavePayload(draft: RouteFallbackSettingsDraft): {
  enabled: boolean;
  healthCooldown: TargetHealthCooldownConfig;
  chains: Record<string, RouteFallbackChainEntry[]>;
} {
  const chains: Record<string, RouteFallbackChainEntry[]> = {};
  for (const [rawKey, entries] of Object.entries(draft.chains)) {
    const key = rawKey.trim();
    if (!key) continue;
    const normalized = entries
      .filter((entry) => entry.provider.trim() && entry.model.trim())
      .map((entry): RouteFallbackChainEntry => {
        const temperature = parseTemperature(entry.temperature);
        const maxTokens = parseMaxTokens(entry.maxTokens);
        return {
          provider: entry.provider.trim() as LLMProvider,
          model: entry.model.trim(),
          ...(temperature !== undefined ? { temperature } : {}),
          ...(maxTokens !== undefined ? { maxTokens } : {}),
          requestProtocol: entry.requestProtocol,
          structuredResponseFormat: entry.structuredResponseFormat,
          reasoningEffort: (entry.reasoningEffort || null) as ReasoningEffort | null,
        };
      });
    if (normalized.length > 0) {
      chains[key] = normalized;
    }
  }
  return {
    enabled: draft.enabled,
    healthCooldown: buildHealthCooldownPayload(draft.healthCooldown),
    chains,
  };
}

export function structuredOverrideToDraft(override: StructuredFallbackTaskOverride): StructuredOverrideDraft {
  return {
    enabled: override.enabled === true,
    provider: override.provider ?? "",
    model: override.model ?? "",
    temperature: override.temperature != null ? String(override.temperature) : "",
    maxTokens: override.maxTokens != null ? String(override.maxTokens) : "",
    maxTokensMode: override.maxTokens === null ? "system_default" : "inherit",
    retryCount: override.retryCount != null ? String(override.retryCount) : "",
    requestProtocol: (override.requestProtocol ?? "auto") as ModelRouteRequestProtocol,
    structuredResponseFormat: (override.structuredResponseFormat ?? "auto") as ModelRouteStructuredResponseFormat,
    reasoningEffort: override.reasoningEffort ?? "",
    overrideProtocol: override.requestProtocol !== undefined,
    overrideFormat: override.structuredResponseFormat !== undefined,
    overrideEffort: override.reasoningEffort !== undefined,
  };
}

export function validateStructuredOverrideDraft(
  draft: StructuredOverrideDraft,
): Partial<Record<"temperature" | "maxTokens" | "retryCount", true>> {
  const errors: Partial<Record<"temperature" | "maxTokens" | "retryCount", true>> = {
    ...validateRouteDraft(draft),
  };
  if (draft.retryCount.trim()) {
    const parsed = Number(draft.retryCount.trim());
    if (!Number.isInteger(parsed) || parsed < 0 || parsed > 3) {
      errors.retryCount = true;
    }
  }
  return errors;
}

export function buildStructuredOverridesPatch(
  initialOverrides: Record<string, StructuredFallbackTaskOverride> | undefined,
  currentDrafts: Record<string, StructuredOverrideDraft>,
): Record<string, StructuredFallbackTaskOverride | null> {
  const patch: Record<string, StructuredFallbackTaskOverride | null> = {};
  const initialKeys = Object.keys(initialOverrides ?? {});
  for (const key of initialKeys) {
    if (!Object.prototype.hasOwnProperty.call(currentDrafts, key)) {
      patch[key] = null;
    }
  }
  for (const [rawKey, draft] of Object.entries(currentDrafts)) {
    const key = rawKey.trim();
    if (!key) continue;
    const temperature = parseTemperature(draft.temperature);
    const maxTokens = parseMaxTokens(draft.maxTokens);
    const hasCustomMaxTokens = draft.maxTokens.trim().length > 0 && maxTokens !== undefined;
    const maxTokensPatch = hasCustomMaxTokens
      ? { maxTokens }
      : draft.maxTokensMode === "system_default"
        ? { maxTokens: null }
        : {};
    const override: StructuredFallbackTaskOverride = {
      enabled: draft.enabled,
      ...(draft.provider.trim() ? { provider: draft.provider.trim() as LLMProvider } : {}),
      ...(draft.model.trim() ? { model: draft.model.trim() } : {}),
      ...(temperature !== undefined ? { temperature } : {}),
      ...maxTokensPatch,
      ...(draft.retryCount.trim() ? { retryCount: parseStructuredRetryCount(draft.retryCount) } : {}),
      ...(draft.overrideProtocol ? { requestProtocol: draft.requestProtocol } : {}),
      ...(draft.overrideFormat ? { structuredResponseFormat: draft.structuredResponseFormat } : {}),
      ...(draft.overrideEffort ? { reasoningEffort: (draft.reasoningEffort || null) as ReasoningEffort | null } : {}),
    };
    patch[key] = override;
  }
  return patch;
}

export function moveArrayItem<T>(items: readonly T[], index: number, delta: -1 | 1): T[] {
  const target = index + delta;
  if (target < 0 || target >= items.length) {
    return [...items];
  }
  const next = [...items];
  const [moved] = next.splice(index, 1);
  next.splice(target, 0, moved);
  return next;
}
