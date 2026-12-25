import { REASONING_EFFORTS, type LLMProvider, type ReasoningEffort } from "@ai-novel/shared/types/llm";
import {
  MODEL_ROUTE_REQUEST_PROTOCOLS,
  MODEL_ROUTE_STRUCTURED_RESPONSE_FORMATS,
  type ModelRouteRequestProtocol,
  type ModelRouteStructuredResponseFormat,
} from "@ai-novel/shared/types/novel";
import type { RouteFallbackChainEntry, RouteFallbackSettings } from "@ai-novel/shared/types/novel/executionPlan";
import { prisma } from "../db/prisma";
import { isPrismaMissingTableError } from "../db/prismaErrors";
import { normalizeTaskType } from "./modelRouter";
import { DEFAULT_TARGET_HEALTH_COOLDOWN_CONFIG, normalizeTargetHealthCooldownConfig } from "./targetHealthRegistry";

export const ROUTE_FALLBACK_SETTINGS_KEY = "modelRouteFallback.config";

export const DEFAULT_ROUTE_FALLBACK_SETTINGS: RouteFallbackSettings = {
  enabled: false,
  healthCooldown: { ...DEFAULT_TARGET_HEALTH_COOLDOWN_CONFIG },
  chains: {},
};

let cachedRouteFallbackSettings: RouteFallbackSettings | null = null;

function normalizeOptionalNumber(value: unknown, min: number, max: number): number | null {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) {
    return null;
  }
  return Math.min(max, Math.max(min, num));
}

function normalizeOptionalMaxTokens(value: unknown): number | null {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) {
    return null;
  }
  const floored = Math.floor(num);
  return Number.isSafeInteger(floored) && floored > 0 ? floored : null;
}

function normalizeChainEntry(raw: unknown): RouteFallbackChainEntry | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const entry = raw as Record<string, unknown>;
  const provider = typeof entry.provider === "string" ? entry.provider.trim() : "";
  const model = typeof entry.model === "string" ? entry.model.trim() : "";
  if (!provider || !model) {
    return null;
  }
  const requestProtocol = (MODEL_ROUTE_REQUEST_PROTOCOLS as readonly string[]).includes(String(entry.requestProtocol ?? ""))
    ? entry.requestProtocol as ModelRouteRequestProtocol
    : "auto";
  const structuredResponseFormat = (MODEL_ROUTE_STRUCTURED_RESPONSE_FORMATS as readonly string[]).includes(String(entry.structuredResponseFormat ?? ""))
    ? entry.structuredResponseFormat as ModelRouteStructuredResponseFormat
    : "auto";
  const reasoningEffort = (REASONING_EFFORTS as readonly string[]).includes(String(entry.reasoningEffort ?? ""))
    ? entry.reasoningEffort as ReasoningEffort
    : null;
  const temperature = normalizeOptionalNumber(entry.temperature, 0, 2);
  const maxTokens = normalizeOptionalMaxTokens(entry.maxTokens);

  return {
    provider: provider as LLMProvider,
    model,
    ...(temperature !== null ? { temperature } : {}),
    ...(maxTokens !== null ? { maxTokens } : {}),
    requestProtocol,
    structuredResponseFormat,
    reasoningEffort,
  };
}

function normalizeChains(raw: unknown): Record<string, RouteFallbackChainEntry[]> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const result: Record<string, RouteFallbackChainEntry[]> = {};
  for (const [rawKey, rawList] of Object.entries(raw as Record<string, unknown>)) {
    const key = rawKey.trim();
    if (!key || !Array.isArray(rawList)) {
      continue;
    }
    const entries = rawList
      .map(normalizeChainEntry)
      .filter((item): item is RouteFallbackChainEntry => item !== null);
    if (entries.length > 0) {
      result[key] = entries;
    }
  }
  return result;
}

function normalizeRouteFallbackSettings(raw: unknown): RouteFallbackSettings {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      enabled: false,
      healthCooldown: { ...DEFAULT_TARGET_HEALTH_COOLDOWN_CONFIG },
      chains: {},
    };
  }
  const obj = raw as Record<string, unknown>;
  return {
    enabled: obj.enabled === true,
    healthCooldown: normalizeTargetHealthCooldownConfig(
      obj.healthCooldown && typeof obj.healthCooldown === "object"
        ? obj.healthCooldown as Partial<RouteFallbackSettings["healthCooldown"]>
        : undefined,
    ),
    chains: normalizeChains(obj.chains),
  };
}

export async function getRouteFallbackSettings(forceRefresh = false): Promise<RouteFallbackSettings> {
  if (!forceRefresh && cachedRouteFallbackSettings) {
    return structuredClone(cachedRouteFallbackSettings);
  }
  try {
    const row = await prisma.appSetting.findUnique({
      where: { key: ROUTE_FALLBACK_SETTINGS_KEY },
    });
    if (!row?.value) {
      cachedRouteFallbackSettings = {
        enabled: false,
        healthCooldown: { ...DEFAULT_TARGET_HEALTH_COOLDOWN_CONFIG },
        chains: {},
      };
      return structuredClone(cachedRouteFallbackSettings);
    }
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(row.value);
    } catch {
      parsed = null;
    }
    cachedRouteFallbackSettings = normalizeRouteFallbackSettings(parsed);
    return structuredClone(cachedRouteFallbackSettings);
  } catch (error) {
    if (isPrismaMissingTableError(error)) {
      cachedRouteFallbackSettings = {
        enabled: false,
        healthCooldown: { ...DEFAULT_TARGET_HEALTH_COOLDOWN_CONFIG },
        chains: {},
      };
      return structuredClone(cachedRouteFallbackSettings);
    }
    throw error;
  }
}

export type SaveRouteFallbackSettingsInput = Omit<Partial<RouteFallbackSettings>, "healthCooldown"> & {
  healthCooldown?: Partial<RouteFallbackSettings["healthCooldown"]>;
};

export async function saveRouteFallbackSettings(
  input: SaveRouteFallbackSettingsInput,
): Promise<RouteFallbackSettings> {
  const previous = await getRouteFallbackSettings(true);
  const next = normalizeRouteFallbackSettings({
    enabled: input.enabled ?? previous.enabled,
    healthCooldown: input.healthCooldown
      ? {
        enabled: input.healthCooldown.enabled ?? previous.healthCooldown.enabled,
        failureThreshold: input.healthCooldown.failureThreshold ?? previous.healthCooldown.failureThreshold,
        cooldownMs: input.healthCooldown.cooldownMs ?? previous.healthCooldown.cooldownMs,
      }
      : previous.healthCooldown,
    chains: input.chains !== undefined ? input.chains : previous.chains,
  });
  const serialized = JSON.stringify(next);
  try {
    await prisma.appSetting.upsert({
      where: { key: ROUTE_FALLBACK_SETTINGS_KEY },
      update: { value: serialized },
      create: { key: ROUTE_FALLBACK_SETTINGS_KEY, value: serialized },
    });
    cachedRouteFallbackSettings = next;
    return structuredClone(next);
  } catch (error) {
    if (isPrismaMissingTableError(error)) {
      cachedRouteFallbackSettings = next;
      return structuredClone(next);
    }
    throw error;
  }
}

export function getRouteFallbackChainForTask(
  taskType: string,
  stage?: string | null,
  settings?: RouteFallbackSettings,
): RouteFallbackChainEntry[] {
  const active = settings;
  if (!active || !active.enabled) {
    return [];
  }
  const candidates = [
    stage?.trim() || null,
    taskType?.trim() || null,
    taskType ? normalizeTaskType(taskType) : null,
  ].filter((key): key is string => Boolean(key));

  for (const key of candidates) {
    const chain = active.chains[key];
    if (Array.isArray(chain) && chain.length > 0) {
      return chain;
    }
  }
  return [];
}

export function resetRouteFallbackSettingsCacheForTests(): void {
  cachedRouteFallbackSettings = null;
}
