import { REASONING_EFFORTS, type LLMProvider, type ReasoningEffort } from "@ai-novel/shared/types/llm";
import { MODEL_ROUTE_REQUEST_PROTOCOLS, MODEL_ROUTE_STRUCTURED_RESPONSE_FORMATS, type ModelRouteRequestProtocol, type ModelRouteStructuredResponseFormat } from "@ai-novel/shared/types/novel";
import type { StructuredFallbackTaskOverride, TargetHealthCooldownConfig } from "@ai-novel/shared/types/novel/executionPlan";
import { prisma } from "../db/prisma";
import { isPrismaMissingTableError } from "../db/prismaErrors";
import { currentStructuredFallbackSnapshot } from "../platform/llm/execution";
import { normalizeTaskType } from "./modelRouter";
import { DEFAULT_TARGET_HEALTH_COOLDOWN_CONFIG, normalizeTargetHealthCooldownConfig } from "./targetHealthRegistry";

const STRUCTURED_FALLBACK_ENABLED_KEY = "structuredFallback.enabled";
export const STRUCTURED_FALLBACK_PROVIDER_KEY = "structuredFallback.provider";
const STRUCTURED_FALLBACK_MODEL_KEY = "structuredFallback.model";
const STRUCTURED_FALLBACK_TEMPERATURE_KEY = "structuredFallback.temperature";
const STRUCTURED_FALLBACK_MAX_TOKENS_KEY = "structuredFallback.maxTokens";
const STRUCTURED_FALLBACK_RETRY_COUNT_KEY = "structuredFallback.retryCount";
const STRUCTURED_FALLBACK_PROTOCOL_KEY = "structuredFallback.requestProtocol";
const STRUCTURED_FALLBACK_FORMAT_KEY = "structuredFallback.structuredResponseFormat";
const STRUCTURED_FALLBACK_EFFORT_KEY = "structuredFallback.reasoningEffort";
export const STRUCTURED_FALLBACK_OVERRIDES_KEY = "structuredFallback.overrides";
export const STRUCTURED_FALLBACK_HEALTH_COOLDOWN_KEY = "structuredFallback.healthCooldown";

const DEFAULT_STRUCTURED_FALLBACK_SETTINGS: StructuredFallbackSettings = {
  enabled: false,
  provider: "deepseek",
  model: "deepseek-chat",
  temperature: 0.2,
  maxTokens: null,
  retryCount: 1,
  requestProtocol: "auto",
  structuredResponseFormat: "auto",
  reasoningEffort: null,
};

let cachedSettings: StructuredFallbackSettings | null = null;
let cachedOverrides: Record<string, StructuredFallbackTaskOverride> | null = null;
let cachedHealthCooldown: TargetHealthCooldownConfig | null = null;

export interface StructuredFallbackSettings {
  enabled: boolean;
  provider: LLMProvider;
  model: string;
  temperature: number;
  maxTokens: number | null;
  retryCount: number;
  requestProtocol: ModelRouteRequestProtocol;
  structuredResponseFormat: ModelRouteStructuredResponseFormat;
  reasoningEffort: ReasoningEffort | null;
}

export interface StructuredFallbackAdminSettings extends StructuredFallbackSettings {
  overrides: Record<string, StructuredFallbackTaskOverride>;
  healthCooldown: TargetHealthCooldownConfig;
}

export type SaveStructuredFallbackSettingsInput = Partial<StructuredFallbackSettings> & {
  overrides?: Record<string, StructuredFallbackTaskOverride | null>;
  healthCooldown?: Partial<TargetHealthCooldownConfig>;
};

function normalizeProvider(value: string | undefined | null): LLMProvider {
  const trimmed = value?.trim();
  return (trimmed || DEFAULT_STRUCTURED_FALLBACK_SETTINGS.provider) as LLMProvider;
}

function normalizeModel(value: string | undefined | null): string {
  return value?.trim() || DEFAULT_STRUCTURED_FALLBACK_SETTINGS.model;
}

function clampTemperature(value: number | undefined | null): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_STRUCTURED_FALLBACK_SETTINGS.temperature;
  }
  return Math.min(2, Math.max(0, value));
}

function normalizeMaxTokens(value: number | string | undefined | null): number | null {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric)) {
    return DEFAULT_STRUCTURED_FALLBACK_SETTINGS.maxTokens;
  }
  const normalized = Math.floor(numeric);
  return Number.isSafeInteger(normalized) && normalized > 0 ? normalized : DEFAULT_STRUCTURED_FALLBACK_SETTINGS.maxTokens;
}

function normalizeRetryCount(value: number | string | undefined | null): number {
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric)) {
    return DEFAULT_STRUCTURED_FALLBACK_SETTINGS.retryCount;
  }
  return Math.min(3, Math.max(0, Math.floor(numeric)));
}

function buildSettingsFromEntries(entries: Map<string, string>): StructuredFallbackSettings {
  return {
    enabled: entries.get(STRUCTURED_FALLBACK_ENABLED_KEY) === "true",
    provider: normalizeProvider(entries.get(STRUCTURED_FALLBACK_PROVIDER_KEY)),
    model: normalizeModel(entries.get(STRUCTURED_FALLBACK_MODEL_KEY)),
    temperature: clampTemperature(Number(entries.get(STRUCTURED_FALLBACK_TEMPERATURE_KEY))),
    maxTokens: normalizeMaxTokens(entries.get(STRUCTURED_FALLBACK_MAX_TOKENS_KEY)),
    retryCount: normalizeRetryCount(entries.get(STRUCTURED_FALLBACK_RETRY_COUNT_KEY)),
    requestProtocol: (MODEL_ROUTE_REQUEST_PROTOCOLS as readonly string[]).includes(entries.get(STRUCTURED_FALLBACK_PROTOCOL_KEY) ?? "")
      ? entries.get(STRUCTURED_FALLBACK_PROTOCOL_KEY) as ModelRouteRequestProtocol : "auto",
    structuredResponseFormat: MODEL_ROUTE_STRUCTURED_RESPONSE_FORMATS
      .find((value) => value === entries.get(STRUCTURED_FALLBACK_FORMAT_KEY)) ?? "auto",
    reasoningEffort: (REASONING_EFFORTS as readonly string[]).includes(entries.get(STRUCTURED_FALLBACK_EFFORT_KEY) ?? "")
      ? entries.get(STRUCTURED_FALLBACK_EFFORT_KEY) as ReasoningEffort : null,
  };
}

function normalizeTaskOverride(raw: unknown): StructuredFallbackTaskOverride | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const provider = typeof obj.provider === "string" && obj.provider.trim() ? obj.provider.trim() as LLMProvider : undefined;
  const model = typeof obj.model === "string" && obj.model.trim() ? obj.model.trim() : undefined;
  const temperature = typeof obj.temperature === "number" && Number.isFinite(obj.temperature)
    ? clampTemperature(obj.temperature)
    : undefined;
  const maxTokens = obj.maxTokens !== undefined ? normalizeMaxTokens(obj.maxTokens as number | string | null) : undefined;
  const retryCount = obj.retryCount !== undefined ? normalizeRetryCount(obj.retryCount as number | string | null) : undefined;
  const requestProtocol = (MODEL_ROUTE_REQUEST_PROTOCOLS as readonly string[]).includes(String(obj.requestProtocol ?? ""))
    ? obj.requestProtocol as ModelRouteRequestProtocol
    : undefined;
  const structuredResponseFormat = MODEL_ROUTE_STRUCTURED_RESPONSE_FORMATS.find((value) => value === obj.structuredResponseFormat);
  const reasoningEffort = obj.reasoningEffort === null
    ? null
    : (REASONING_EFFORTS as readonly string[]).includes(String(obj.reasoningEffort ?? ""))
      ? obj.reasoningEffort as ReasoningEffort
      : undefined;
  return {
    enabled: obj.enabled === true,
    ...(provider !== undefined ? { provider } : {}),
    ...(model !== undefined ? { model } : {}),
    ...(temperature !== undefined ? { temperature } : {}),
    ...(maxTokens !== undefined ? { maxTokens } : {}),
    ...(retryCount !== undefined ? { retryCount } : {}),
    ...(requestProtocol !== undefined ? { requestProtocol } : {}),
    ...(structuredResponseFormat !== undefined ? { structuredResponseFormat } : {}),
    ...(reasoningEffort !== undefined ? { reasoningEffort } : {}),
  };
}

function parseOverridesJson(raw: string | undefined): Record<string, StructuredFallbackTaskOverride> {
  if (!raw) {
    return {};
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {};
  }
  const result: Record<string, StructuredFallbackTaskOverride> = {};
  for (const [rawKey, value] of Object.entries(parsed as Record<string, unknown>)) {
    const key = rawKey.trim();
    if (!key) continue;
    const normalized = normalizeTaskOverride(value);
    if (normalized) {
      result[key] = normalized;
    }
  }
  return result;
}

function parseHealthCooldownJson(raw: string | undefined): TargetHealthCooldownConfig {
  if (!raw) {
    return { ...DEFAULT_TARGET_HEALTH_COOLDOWN_CONFIG };
  }
  try {
    return normalizeTargetHealthCooldownConfig(JSON.parse(raw) as Partial<TargetHealthCooldownConfig>);
  } catch {
    return { ...DEFAULT_TARGET_HEALTH_COOLDOWN_CONFIG };
  }
}

export async function getStructuredFallbackSettings(forceRefresh = false): Promise<StructuredFallbackSettings> {
  const snapshot = currentStructuredFallbackSnapshot();
  if (snapshot) return {
    ...DEFAULT_STRUCTURED_FALLBACK_SETTINGS,
    ...snapshot,
    requestProtocol: snapshot.requestProtocol ?? "auto",
    structuredResponseFormat: snapshot.structuredResponseFormat ?? "auto",
    reasoningEffort: snapshot.reasoningEffort ?? null,
  };
  if (!forceRefresh && cachedSettings) {
    return cachedSettings;
  }
  try {
    const rows = await prisma.appSetting.findMany({
      where: {
        key: {
          in: [
            STRUCTURED_FALLBACK_ENABLED_KEY,
            STRUCTURED_FALLBACK_PROVIDER_KEY,
            STRUCTURED_FALLBACK_MODEL_KEY,
            STRUCTURED_FALLBACK_TEMPERATURE_KEY,
            STRUCTURED_FALLBACK_MAX_TOKENS_KEY,
            STRUCTURED_FALLBACK_RETRY_COUNT_KEY,
            STRUCTURED_FALLBACK_PROTOCOL_KEY,
            STRUCTURED_FALLBACK_FORMAT_KEY,
            STRUCTURED_FALLBACK_EFFORT_KEY,
            STRUCTURED_FALLBACK_OVERRIDES_KEY,
            STRUCTURED_FALLBACK_HEALTH_COOLDOWN_KEY,
          ],
        },
      },
    });
    const valueMap = new Map(rows.map((item) => [item.key, item.value]));
    cachedSettings = buildSettingsFromEntries(valueMap);
    cachedOverrides = parseOverridesJson(valueMap.get(STRUCTURED_FALLBACK_OVERRIDES_KEY));
    cachedHealthCooldown = parseHealthCooldownJson(valueMap.get(STRUCTURED_FALLBACK_HEALTH_COOLDOWN_KEY));
    return cachedSettings;
  } catch (error) {
    if (isPrismaMissingTableError(error)) {
      cachedSettings = { ...DEFAULT_STRUCTURED_FALLBACK_SETTINGS };
      cachedOverrides = {};
      cachedHealthCooldown = { ...DEFAULT_TARGET_HEALTH_COOLDOWN_CONFIG };
      return cachedSettings;
    }
    throw error;
  }
}

export async function getStructuredFallbackOverrides(
  forceRefresh = false,
): Promise<Record<string, StructuredFallbackTaskOverride>> {
  if (currentStructuredFallbackSnapshot()) {
    return {};
  }
  if (!forceRefresh && cachedOverrides) {
    return structuredClone(cachedOverrides);
  }
  await getStructuredFallbackSettings(forceRefresh);
  return structuredClone(cachedOverrides ?? {});
}

export async function getStructuredFallbackHealthCooldown(
  forceRefresh = false,
): Promise<TargetHealthCooldownConfig> {
  if (currentStructuredFallbackSnapshot()) {
    return { ...DEFAULT_TARGET_HEALTH_COOLDOWN_CONFIG };
  }
  if (!forceRefresh && cachedHealthCooldown) {
    return { ...cachedHealthCooldown };
  }
  await getStructuredFallbackSettings(forceRefresh);
  return { ...(cachedHealthCooldown ?? DEFAULT_TARGET_HEALTH_COOLDOWN_CONFIG) };
}

export async function getStructuredFallbackAdminSettings(
  forceRefresh = false,
): Promise<StructuredFallbackAdminSettings> {
  const base = await getStructuredFallbackSettings(forceRefresh);
  const [overrides, healthCooldown] = await Promise.all([
    getStructuredFallbackOverrides(false),
    getStructuredFallbackHealthCooldown(false),
  ]);
  return {
    ...base,
    overrides,
    healthCooldown,
  };
}

export async function getStructuredFallbackSettingsForTask(
  taskType?: string | null,
  options: { stage?: string | null; forceRefresh?: boolean; baseSettings?: StructuredFallbackSettings | null } = {},
): Promise<{
  settings: StructuredFallbackSettings;
  isTaskOverride: boolean;
  matchedKey: string | null;
}> {
  const snapshot = currentStructuredFallbackSnapshot();
  if (snapshot) {
    return {
      settings: {
        ...DEFAULT_STRUCTURED_FALLBACK_SETTINGS,
        ...snapshot,
        requestProtocol: snapshot.requestProtocol ?? "auto",
        structuredResponseFormat: snapshot.structuredResponseFormat ?? "auto",
        reasoningEffort: snapshot.reasoningEffort ?? null,
      },
      isTaskOverride: false,
      matchedKey: null,
    };
  }
  const base = options.baseSettings ?? await getStructuredFallbackSettings(options.forceRefresh);
  const overrides = await getStructuredFallbackOverrides(false);
  const keysToCheck = [
    options.stage?.trim() || null,
    taskType?.trim() || null,
    taskType ? normalizeTaskType(taskType) : null,
  ].filter((value): value is string => Boolean(value));

  for (const key of keysToCheck) {
    const override = overrides[key];
    if (override) {
      // Same-provider overrides inherit protocol/format/reasoningEffort from base (explicit reasoningEffort: null still clears it).
      // Cross-provider overrides avoid forwarding the base provider's protocol/thinking knobs to prevent mismatches.
      const resolvedProvider = override.provider ?? base.provider;
      const sameProviderAsBase = resolvedProvider === base.provider;
      return {
        settings: {
          enabled: override.enabled,
          provider: resolvedProvider,
          model: override.model ?? base.model,
          temperature: override.temperature ?? base.temperature,
          maxTokens: override.maxTokens !== undefined ? override.maxTokens : base.maxTokens,
          retryCount: override.retryCount ?? base.retryCount,
          requestProtocol: override.requestProtocol ?? (sameProviderAsBase ? base.requestProtocol : "auto"),
          structuredResponseFormat: override.structuredResponseFormat ?? (sameProviderAsBase ? base.structuredResponseFormat : "auto"),
          reasoningEffort: override.reasoningEffort !== undefined
            ? override.reasoningEffort
            : (sameProviderAsBase ? base.reasoningEffort : null),
        },
        isTaskOverride: true,
        matchedKey: key,
      };
    }
  }

  return {
    settings: base,
    isTaskOverride: false,
    matchedKey: null,
  };
}

export async function saveStructuredFallbackSettings(input: SaveStructuredFallbackSettingsInput): Promise<StructuredFallbackSettings> {
  const previous = await getStructuredFallbackSettings(true);
  const previousOverrides = cachedOverrides ?? {};
  const previousHealthCooldown = cachedHealthCooldown ?? { ...DEFAULT_TARGET_HEALTH_COOLDOWN_CONFIG };
  const next: StructuredFallbackSettings = {
    enabled: input.enabled ?? previous.enabled,
    provider: normalizeProvider(input.provider ?? previous.provider),
    model: normalizeModel(input.model ?? previous.model),
    temperature: clampTemperature(input.temperature ?? previous.temperature),
    maxTokens: input.maxTokens !== undefined ? normalizeMaxTokens(input.maxTokens) : previous.maxTokens,
    retryCount: normalizeRetryCount(input.retryCount ?? previous.retryCount),
    requestProtocol: input.requestProtocol ?? previous.requestProtocol,
    structuredResponseFormat: input.structuredResponseFormat ?? previous.structuredResponseFormat,
    reasoningEffort: input.reasoningEffort !== undefined ? input.reasoningEffort : previous.reasoningEffort,
  };

  let nextOverrides = previousOverrides;
  if (input.overrides !== undefined) {
    const merged: Record<string, StructuredFallbackTaskOverride> = { ...previousOverrides };
    for (const [rawKey, rawValue] of Object.entries(input.overrides)) {
      const key = rawKey.trim();
      if (!key) continue;
      if (rawValue === null) {
        delete merged[key];
      } else {
        const normalized = normalizeTaskOverride(rawValue);
        if (normalized) {
          merged[key] = normalized;
        }
      }
    }
    nextOverrides = merged;
  }

  const nextHealthCooldown = input.healthCooldown !== undefined
    ? normalizeTargetHealthCooldownConfig({
      enabled: input.healthCooldown.enabled ?? previousHealthCooldown.enabled,
      failureThreshold: input.healthCooldown.failureThreshold ?? previousHealthCooldown.failureThreshold,
      cooldownMs: input.healthCooldown.cooldownMs ?? previousHealthCooldown.cooldownMs,
    })
    : previousHealthCooldown;

  try {
    const ops = [
      prisma.appSetting.upsert({
        where: { key: STRUCTURED_FALLBACK_ENABLED_KEY },
        update: { value: String(next.enabled) },
        create: { key: STRUCTURED_FALLBACK_ENABLED_KEY, value: String(next.enabled) },
      }),
      prisma.appSetting.upsert({
        where: { key: STRUCTURED_FALLBACK_PROVIDER_KEY },
        update: { value: next.provider },
        create: { key: STRUCTURED_FALLBACK_PROVIDER_KEY, value: next.provider },
      }),
      prisma.appSetting.upsert({
        where: { key: STRUCTURED_FALLBACK_MODEL_KEY },
        update: { value: next.model },
        create: { key: STRUCTURED_FALLBACK_MODEL_KEY, value: next.model },
      }),
      prisma.appSetting.upsert({
        where: { key: STRUCTURED_FALLBACK_TEMPERATURE_KEY },
        update: { value: String(next.temperature) },
        create: { key: STRUCTURED_FALLBACK_TEMPERATURE_KEY, value: String(next.temperature) },
      }),
      prisma.appSetting.upsert({
        where: { key: STRUCTURED_FALLBACK_MAX_TOKENS_KEY },
        update: { value: next.maxTokens == null ? "" : String(next.maxTokens) },
        create: { key: STRUCTURED_FALLBACK_MAX_TOKENS_KEY, value: next.maxTokens == null ? "" : String(next.maxTokens) },
      }),
      prisma.appSetting.upsert({
        where: { key: STRUCTURED_FALLBACK_RETRY_COUNT_KEY },
        update: { value: String(next.retryCount) },
        create: { key: STRUCTURED_FALLBACK_RETRY_COUNT_KEY, value: String(next.retryCount) },
      }),
      prisma.appSetting.upsert({ where: { key: STRUCTURED_FALLBACK_PROTOCOL_KEY }, update: { value: next.requestProtocol }, create: { key: STRUCTURED_FALLBACK_PROTOCOL_KEY, value: next.requestProtocol } }),
      prisma.appSetting.upsert({ where: { key: STRUCTURED_FALLBACK_FORMAT_KEY }, update: { value: next.structuredResponseFormat }, create: { key: STRUCTURED_FALLBACK_FORMAT_KEY, value: next.structuredResponseFormat } }),
      prisma.appSetting.upsert({ where: { key: STRUCTURED_FALLBACK_EFFORT_KEY }, update: { value: next.reasoningEffort ?? "" }, create: { key: STRUCTURED_FALLBACK_EFFORT_KEY, value: next.reasoningEffort ?? "" } }),
    ];
    if (input.overrides !== undefined) {
      const value = JSON.stringify(nextOverrides);
      ops.push(prisma.appSetting.upsert({
        where: { key: STRUCTURED_FALLBACK_OVERRIDES_KEY },
        update: { value },
        create: { key: STRUCTURED_FALLBACK_OVERRIDES_KEY, value },
      }));
    }
    if (input.healthCooldown !== undefined) {
      const value = JSON.stringify(nextHealthCooldown);
      ops.push(prisma.appSetting.upsert({
        where: { key: STRUCTURED_FALLBACK_HEALTH_COOLDOWN_KEY },
        update: { value },
        create: { key: STRUCTURED_FALLBACK_HEALTH_COOLDOWN_KEY, value },
      }));
    }
    await prisma.$transaction(ops);
    cachedSettings = next;
    cachedOverrides = nextOverrides;
    cachedHealthCooldown = nextHealthCooldown;
    return next;
  } catch (error) {
    if (isPrismaMissingTableError(error)) {
      cachedSettings = next;
      cachedOverrides = nextOverrides;
      cachedHealthCooldown = nextHealthCooldown;
      return next;
    }
    throw error;
  }
}

export function resetStructuredFallbackSettingsCacheForTests(): void {
  cachedSettings = null;
  cachedOverrides = null;
  cachedHealthCooldown = null;
}
