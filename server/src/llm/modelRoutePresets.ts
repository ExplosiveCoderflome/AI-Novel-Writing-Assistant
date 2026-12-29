import { randomUUID } from "node:crypto";
import { REASONING_EFFORTS, type ReasoningEffort } from "@ai-novel/shared/types/llm";
import {
  MODEL_ROUTE_REQUEST_PROTOCOLS,
  MODEL_ROUTE_STRUCTURED_RESPONSE_FORMATS,
  type ModelRoutePreset,
  type ModelRoutePresetRoute,
  type ModelRoutePresetStructuredFallback,
  type ModelRouteRequestProtocol,
  type ModelRouteStructuredResponseFormat,
  type ModelRouteTaskType,
} from "@ai-novel/shared/types/novel";
import { prisma } from "../db/prisma";
import { isPrismaMissingTableError } from "../db/prismaErrors";
import { AppError } from "../middleware/errorHandler";
import {
  MODEL_ROUTE_TASK_TYPES,
  normalizeTaskType,
  upsertModelRouteConfigs,
} from "./modelRouter";
import { saveUseProviderDefaultOutputLimit } from "../platform/llm/execution";
import { saveStructuredFallbackSettings } from "./structuredFallbackSettings";

export const MODEL_ROUTE_PRESETS_SETTINGS_KEY = "modelRoutePresets.v1";
export const MAX_MODEL_ROUTE_PRESETS = 30;

const VALID_TASK_TYPE_SET = new Set<string>(MODEL_ROUTE_TASK_TYPES);

function normalizeProtocol(value: unknown): ModelRouteRequestProtocol {
  return (MODEL_ROUTE_REQUEST_PROTOCOLS as readonly string[]).includes(String(value ?? ""))
    ? (value as ModelRouteRequestProtocol)
    : "auto";
}

function normalizeStructuredFormat(value: unknown, protocol: ModelRouteRequestProtocol): ModelRouteStructuredResponseFormat {
  if (protocol === "anthropic") {
    return "prompt_json";
  }
  return (MODEL_ROUTE_STRUCTURED_RESPONSE_FORMATS as readonly string[]).includes(String(value ?? ""))
    ? (value as ModelRouteStructuredResponseFormat)
    : "auto";
}

function normalizeReasoningEffort(value: unknown, protocol: ModelRouteRequestProtocol): ReasoningEffort | null {
  if (protocol === "anthropic") {
    return null;
  }
  return (REASONING_EFFORTS as readonly string[]).includes(String(value ?? ""))
    ? (value as ReasoningEffort)
    : null;
}

function normalizeTemperature(value: unknown, fallback = 0.7): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) {
    return fallback;
  }
  return Math.min(2, Math.max(0, num));
}

function normalizeMaxTokens(value: unknown): number | null {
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

function normalizePresetRoute(raw: unknown): ModelRoutePresetRoute | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const entry = raw as Record<string, unknown>;
  const taskType = typeof entry.taskType === "string" ? entry.taskType.trim() : "";
  if (!VALID_TASK_TYPE_SET.has(taskType) || normalizeTaskType(taskType) === "default") {
    return null;
  }
  const provider = typeof entry.provider === "string" ? entry.provider.trim() : "";
  const model = typeof entry.model === "string" ? entry.model.trim() : "";
  if (!provider || !model) {
    return null;
  }
  const requestProtocol = normalizeProtocol(entry.requestProtocol);
  const structuredResponseFormat = normalizeStructuredFormat(entry.structuredResponseFormat, requestProtocol);
  const reasoningEffort = normalizeReasoningEffort(entry.reasoningEffort, requestProtocol);
  return {
    taskType: taskType as ModelRouteTaskType,
    provider,
    model,
    temperature: normalizeTemperature(entry.temperature, 0.7),
    maxTokens: normalizeMaxTokens(entry.maxTokens),
    requestProtocol,
    structuredResponseFormat,
    reasoningEffort,
  };
}

function normalizePresetStructuredFallback(raw: unknown): ModelRoutePresetStructuredFallback | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const entry = raw as Record<string, unknown>;
  const provider = typeof entry.provider === "string" ? entry.provider.trim() : "";
  const model = typeof entry.model === "string" ? entry.model.trim() : "";
  if (!provider || !model) {
    return null;
  }
  const requestProtocol = normalizeProtocol(entry.requestProtocol);
  const structuredResponseFormat = normalizeStructuredFormat(entry.structuredResponseFormat, requestProtocol);
  const reasoningEffort = normalizeReasoningEffort(entry.reasoningEffort, requestProtocol);
  const rawRetry = typeof entry.retryCount === "number" ? entry.retryCount : Number(entry.retryCount);
  const retryCount = Number.isFinite(rawRetry) ? Math.min(3, Math.max(0, Math.floor(rawRetry))) : 1;
  return {
    enabled: entry.enabled === true,
    provider,
    model,
    temperature: normalizeTemperature(entry.temperature, 0.2),
    maxTokens: normalizeMaxTokens(entry.maxTokens),
    retryCount,
    requestProtocol,
    structuredResponseFormat,
    reasoningEffort,
  };
}

function normalizePreset(raw: unknown): ModelRoutePreset | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === "string" ? obj.id.trim() : "";
  const name = typeof obj.name === "string" ? obj.name.trim() : "";
  if (!id || !name) {
    return null;
  }
  const rawRoutes = Array.isArray(obj.routes) ? obj.routes : [];
  const routeByTask = new Map<ModelRouteTaskType, ModelRoutePresetRoute>();
  for (const rawRoute of rawRoutes) {
    const normalized = normalizePresetRoute(rawRoute);
    if (normalized) {
      routeByTask.set(normalized.taskType, normalized);
    }
  }
  const routes = Array.from(routeByTask.values());
  if (routes.length === 0) {
    return null;
  }
  const description = typeof obj.description === "string" && obj.description.trim()
    ? obj.description.trim().slice(0, 200)
    : undefined;
  const structuredFallback = normalizePresetStructuredFallback(obj.structuredFallback);
  const nowIso = new Date().toISOString();
  return {
    id,
    name: name.slice(0, 60),
    ...(description ? { description } : {}),
    routes,
    ...(structuredFallback ? { structuredFallback } : {}),
    ...(typeof obj.useProviderDefaultOutputLimit === "boolean"
      ? { useProviderDefaultOutputLimit: obj.useProviderDefaultOutputLimit }
      : {}),
    createdAt: typeof obj.createdAt === "string" && obj.createdAt ? obj.createdAt : nowIso,
    updatedAt: typeof obj.updatedAt === "string" && obj.updatedAt ? obj.updatedAt : nowIso,
  };
}

function normalizePresetsList(raw: unknown): ModelRoutePreset[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const deduped = new Map<string, ModelRoutePreset>();
  for (const item of raw) {
    const normalized = normalizePreset(item);
    if (normalized) {
      deduped.set(normalized.id, normalized);
    }
  }
  return Array.from(deduped.values())
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, MAX_MODEL_ROUTE_PRESETS);
}

async function persistPresets(presets: ModelRoutePreset[]): Promise<ModelRoutePreset[]> {
  const normalized = normalizePresetsList(presets);
  const serialized = JSON.stringify(normalized);
  await prisma.appSetting.upsert({
    where: { key: MODEL_ROUTE_PRESETS_SETTINGS_KEY },
    update: { value: serialized },
    create: { key: MODEL_ROUTE_PRESETS_SETTINGS_KEY, value: serialized },
  });
  return normalized;
}

export async function listModelRoutePresets(): Promise<ModelRoutePreset[]> {
  try {
    const row = await prisma.appSetting.findUnique({
      where: { key: MODEL_ROUTE_PRESETS_SETTINGS_KEY },
    });
    if (!row?.value) {
      return [];
    }
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(row.value);
    } catch {
      parsed = null;
    }
    return normalizePresetsList(parsed);
  } catch (error) {
    if (isPrismaMissingTableError(error)) {
      return [];
    }
    throw error;
  }
}

export interface SaveModelRoutePresetInput {
  id?: string;
  name: string;
  description?: string;
  routes: Array<{
    taskType: string;
    provider: string;
    model: string;
    temperature?: number;
    maxTokens?: number | null;
    requestProtocol?: ModelRouteRequestProtocol;
    structuredResponseFormat?: ModelRouteStructuredResponseFormat;
    reasoningEffort?: ReasoningEffort | null;
  }>;
  structuredFallback?: ModelRoutePresetStructuredFallback | null;
  useProviderDefaultOutputLimit?: boolean;
}

export async function saveModelRoutePreset(input: SaveModelRoutePresetInput): Promise<ModelRoutePreset> {
  const trimmedName = input.name.trim().slice(0, 60);
  if (!trimmedName) {
    throw new AppError("方案名称不能为空。", 400, {
      uiMessage: { key: "settingsPages:routePresets.nameRequired" },
    });
  }
  const existing = await listModelRoutePresets();
  const targetId = input.id?.trim() || randomUUID();
  const matched = existing.find((item) => item.id === targetId);
  if (!matched && existing.length >= MAX_MODEL_ROUTE_PRESETS) {
    throw new AppError(`最多只能保存 ${MAX_MODEL_ROUTE_PRESETS} 套路由方案，请先删除旧方案。`, 400, {
      uiMessage: {
        key: "settingsPages:routePresets.limitReached",
        params: { max: MAX_MODEL_ROUTE_PRESETS },
      },
    });
  }

  const nowIso = new Date().toISOString();
  const candidate = normalizePreset({
    id: targetId,
    name: trimmedName,
    description: input.description,
    routes: input.routes,
    structuredFallback: input.structuredFallback,
    useProviderDefaultOutputLimit: input.useProviderDefaultOutputLimit,
    createdAt: matched?.createdAt ?? nowIso,
    updatedAt: nowIso,
  });
  if (!candidate) {
    throw new AppError("方案中至少需要包含 1 条有效任务路由。", 400, {
      uiMessage: { key: "settingsPages:routePresets.routesRequired" },
    });
  }

  const nextList = [candidate, ...existing.filter((item) => item.id !== candidate.id)];
  await persistPresets(nextList);
  return candidate;
}

export async function deleteModelRoutePreset(id: string): Promise<boolean> {
  const trimmedId = id.trim();
  if (!trimmedId) {
    return false;
  }
  const existing = await listModelRoutePresets();
  const nextList = existing.filter((item) => item.id !== trimmedId);
  if (nextList.length === existing.length) {
    return false;
  }
  await persistPresets(nextList);
  return true;
}

export async function applyModelRoutePreset(
  id: string,
  options: { includeStructuredFallback?: boolean } = {},
): Promise<{ preset: ModelRoutePreset; appliedCount: number }> {
  const existing = await listModelRoutePresets();
  const preset = existing.find((item) => item.id === id.trim());
  if (!preset) {
    throw new AppError("找不到指定的路由方案。", 404, {
      uiMessage: { key: "settingsPages:routePresets.notFound" },
    });
  }

  await upsertModelRouteConfigs(
    preset.routes.map(({ taskType, ...data }) => ({
      taskType,
      data: {
        provider: data.provider,
        model: data.model,
        temperature: data.temperature,
        maxTokens: data.maxTokens ?? null,
        requestProtocol: data.requestProtocol,
        structuredResponseFormat: data.structuredResponseFormat,
        reasoningEffort: data.reasoningEffort ?? null,
      },
    })),
  );

  if (options.includeStructuredFallback !== false && preset.structuredFallback) {
    await saveStructuredFallbackSettings(preset.structuredFallback);
  }
  if (typeof preset.useProviderDefaultOutputLimit === "boolean") {
    await saveUseProviderDefaultOutputLimit(preset.useProviderDefaultOutputLimit);
  }

  return {
    preset,
    appliedCount: preset.routes.length,
  };
}
