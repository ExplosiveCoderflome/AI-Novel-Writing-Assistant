import { MAX_MODEL_TOKEN_LIMIT, type LLMProvider } from "@ai-novel/shared/types/llm";
import type { ModelRouteTaskType } from "@ai-novel/shared/types/novel";
import {isDemoSandbox} from "../../platform/deployment/demo/config";
import { prisma } from "../../db/prisma";
import { isPrismaMissingTableError } from "../../db/prismaErrors";

const LLM_SELECTION_SETTING_KEY = "llm.currentSelection";
const DEFAULT_TEMPERATURE = 0.7;

export interface LLMSelectionSettings {
  provider: LLMProvider;
  model: string;
  temperature: number;
  maxTokens?: number;
}

export type SaveLLMSelectionSettingsInput = Omit<LLMSelectionSettings, "temperature"> & {
  temperature?: number;
};

function normalizeProvider(value: unknown): LLMProvider | null {
  return typeof value === "string" && value.trim() ? (value.trim() as LLMProvider) : null;
}

function normalizeModel(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function normalizeTemperature(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_TEMPERATURE;
  }
  return Math.min(2, Math.max(0, value));
}

function normalizeMaxTokens(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return undefined;
  }
  const normalized = Math.floor(value);
  return normalized >= 256 && normalized <= MAX_MODEL_TOKEN_LIMIT ? normalized : undefined;
}

function parseSelectionPayload(value: string): LLMSelectionSettings | null {
  try {
    const payload = JSON.parse(value) as Record<string, unknown>;
    const provider = normalizeProvider(payload.provider);
    const model = normalizeModel(payload.model);
    if (!provider || !model) {
      return null;
    }
    const maxTokens = normalizeMaxTokens(payload.maxTokens);
    return {
      provider,
      model,
      temperature: normalizeTemperature(payload.temperature),
      ...(maxTokens !== undefined ? { maxTokens } : {}),
    };
  } catch {
    return null;
  }
}

function serializeSelection(input: LLMSelectionSettings): string {
  const maxTokens = normalizeMaxTokens(input.maxTokens);
  return JSON.stringify({
    provider: input.provider,
    model: input.model,
    temperature: normalizeTemperature(input.temperature),
    ...(maxTokens !== undefined ? { maxTokens } : {}),
  });
}

type SelectionReadDb = Pick<typeof prisma, "appSetting"> & Partial<Pick<typeof prisma, "modelRouteConfig">>;

export async function getLLMSelectionSettings(
  db: SelectionReadDb = prisma,
  options?: { taskType?: ModelRouteTaskType },
): Promise<LLMSelectionSettings | null> {
  if (isDemoSandbox()) return null;
  if (options?.taskType && db.modelRouteConfig) {
    try {
      const route = await db.modelRouteConfig.findUnique({
        where: { taskType: options.taskType },
      });
      const routeProvider = normalizeProvider(route?.provider);
      const routeModel = normalizeModel(route?.model);
      if (route && routeProvider && routeModel) {
        const maxTokens = normalizeMaxTokens(route.maxTokens ?? undefined);
        return {
          provider: routeProvider,
          model: routeModel,
          temperature: normalizeTemperature(route.temperature),
          ...(maxTokens !== undefined ? { maxTokens } : {}),
        };
      }
    } catch (error) {
      if (!isPrismaMissingTableError(error)) {
        throw error;
      }
    }
  }
  const record = await db.appSetting.findUnique({
    where: { key: LLM_SELECTION_SETTING_KEY },
  });
  return record ? parseSelectionPayload(record.value) : null;
}

/**
 * Keeps `llm.currentSelection` aligned with the primary saved model route (`writer` -> `planner` -> first saved)
 * so System Settings model routing acts as the single source of truth across all legacy and modern callers.
 */
export async function syncPrimaryLLMSelectionFromRoutes(
  db: Pick<typeof prisma, "modelRouteConfig" | "appSetting"> = prisma,
): Promise<LLMSelectionSettings | null> {
  if (isDemoSandbox()) return null;
  try {
    const routes = await db.modelRouteConfig.findMany({ orderBy: { taskType: "asc" } });
    if (routes.length === 0) return null;
    const byTask = new Map(routes.map((row) => [row.taskType, row]));
    const primary = byTask.get("writer") ?? byTask.get("planner") ?? routes[0];
    const provider = normalizeProvider(primary?.provider);
    const model = normalizeModel(primary?.model);
    if (!primary || !provider || !model) return null;
    const maxTokens = normalizeMaxTokens(primary.maxTokens ?? undefined);
    const settings: LLMSelectionSettings = {
      provider,
      model,
      temperature: normalizeTemperature(primary.temperature),
      ...(maxTokens !== undefined ? { maxTokens } : {}),
    };
    await db.appSetting.upsert({
      where: { key: LLM_SELECTION_SETTING_KEY },
      update: { value: serializeSelection(settings) },
      create: { key: LLM_SELECTION_SETTING_KEY, value: serializeSelection(settings) },
    });
    return settings;
  } catch (error) {
    if (isPrismaMissingTableError(error)) return null;
    throw error;
  }
}

export async function saveLLMSelectionSettings(input: SaveLLMSelectionSettingsInput, options: { initializeOnly?: boolean } = {}): Promise<LLMSelectionSettings> {
  const provider = normalizeProvider(input.provider);
  const model = normalizeModel(input.model);
  if (!provider || !model) {
    throw new Error("模型厂商和模型名称不能为空。");
  }
  const maxTokens = normalizeMaxTokens(input.maxTokens);
  const settings: LLMSelectionSettings = {
    provider,
    model,
    temperature: normalizeTemperature(input.temperature),
    ...(maxTokens !== undefined ? { maxTokens } : {}),
  };
  const saved = await prisma.appSetting.upsert({
    where: { key: LLM_SELECTION_SETTING_KEY },
    update: options.initializeOnly ? {} : { value: serializeSelection(settings) },
    create: { key: LLM_SELECTION_SETTING_KEY, value: serializeSelection(settings) },
  });
  return options.initializeOnly ? parseSelectionPayload(saved.value) ?? settings : settings;
}
