import { isLocalAgent } from "@ai-novel/shared/types/localAgents";
import type { AgentSelection } from "@ai-novel/shared/types/localAgents";
import type { Prisma } from "@prisma/client";
import { agentProviders } from "./localAgents";
import {DEFAULT_MODEL_OUTPUT_TOKENS, type LLMProvider, type ReasoningEffort} from "@ai-novel/shared/types/llm";
import type {
  EffectiveModelRoute,
  EffectiveModelRouteMissingReason,
  ModelRouteRequestProtocol,
  ModelRouteStructuredResponseFormat,
  ModelRouteTaskType,
} from "@ai-novel/shared/types/novel";
import {demoModel, isDemoSandbox} from "../platform/deployment/demo/config";
import { prisma } from "../db/prisma";
import { isPrismaMissingTableError } from "../db/prismaErrors";
import {
  getModelRouteReasoningEffort,
  listModelRouteReasoningEfforts,
  saveModelRouteReasoningEffort,
} from "../services/settings/ProviderProtocolSettingsService";
import {
  getProviderEnvApiKey,
  providerRequiresApiKey,
  PROVIDERS,
  resolveProviderBaseUrl,
} from "./providers";
import type { StructuredOutputStrategy } from "./structuredOutput";

export type TaskType =
  | ModelRouteTaskType
  | "outline_planning"
  | "chapter_drafting"
  | "chapter_review"
  | "chapter_repair"
  | "summary_generation"
  | "chat"
  | "default";

export const TASK_TYPE_ALIASES: Partial<Record<TaskType, ModelRouteTaskType>> = {
  outline_planning: "planner",
  chapter_drafting: "writer",
  chapter_review: "review",
  chapter_repair: "repair",
  summary_generation: "summary",
  fact_extraction: "fact_extraction",
};

export const MODEL_ROUTE_TASK_TYPES: ModelRouteTaskType[] = [
  "planner",
  "writer",
  "review",
  "light_review",
  "critical_review",
  "repair",
  "replan",
  "state_resolution",
  "summary",
  "fact_extraction",
  "chat",
];

export interface ResolvedModel {
  provider: LLMProvider;
  model: string;
  temperature: number;
  maxTokens?: number;
  routeMaxTokens?: number;
  requestProtocol: ModelRouteRequestProtocol;
  structuredResponseFormat: ModelRouteStructuredResponseFormat;
  reasoningEffort?: ReasoningEffort | null;
  routeKey: ModelRouteTaskType | "default";
  routeDegraded: boolean;
}

const STRICT_ROUTE_TASK_TYPES = new Set<ModelRouteTaskType>([
  "critical_review",
  "replan",
  "state_resolution",
]);

const DEFAULT_ROUTES: Record<ModelRouteTaskType | "default", Omit<ResolvedModel, "routeKey" | "routeDegraded">> = {
  planner: {
    provider: "deepseek",
    model: PROVIDERS.deepseek.defaultModel,
    temperature: 0.3,
    requestProtocol: "auto",
    structuredResponseFormat: "auto",
  },
  writer: {
    provider: "deepseek",
    model: PROVIDERS.deepseek.defaultModel,
    temperature: 0.8,
    requestProtocol: "auto",
    structuredResponseFormat: "auto",
  },
  review: {
    provider: "deepseek",
    model: PROVIDERS.deepseek.defaultModel,
    temperature: 0.2,
    requestProtocol: "auto",
    structuredResponseFormat: "auto",
  },
  light_review: {
    provider: "deepseek",
    model: PROVIDERS.deepseek.defaultModel,
    temperature: 0.2,
    requestProtocol: "auto",
    structuredResponseFormat: "auto",
  },
  critical_review: {
    provider: "deepseek",
    model: PROVIDERS.deepseek.defaultModel,
    temperature: 0.1,
    requestProtocol: "auto",
    structuredResponseFormat: "auto",
  },
  repair: {
    provider: "deepseek",
    model: PROVIDERS.deepseek.defaultModel,
    temperature: 0.4,
    requestProtocol: "auto",
    structuredResponseFormat: "auto",
  },
  replan: {
    provider: "deepseek",
    model: PROVIDERS.deepseek.defaultModel,
    temperature: 0.2,
    requestProtocol: "auto",
    structuredResponseFormat: "auto",
  },
  state_resolution: {
    provider: "deepseek",
    model: PROVIDERS.deepseek.defaultModel,
    temperature: 0.1,
    requestProtocol: "auto",
    structuredResponseFormat: "auto",
  },
  summary: {
    provider: "deepseek",
    model: PROVIDERS.deepseek.defaultModel,
    temperature: 0.2,
    requestProtocol: "auto",
    structuredResponseFormat: "auto",
  },
  fact_extraction: {
    provider: "deepseek",
    model: PROVIDERS.deepseek.defaultModel,
    temperature: 0.2,
    requestProtocol: "auto",
    structuredResponseFormat: "auto",
  },
  chat: {
    provider: "deepseek",
    model: PROVIDERS.deepseek.defaultModel,
    temperature: 0.7,
    requestProtocol: "auto",
    structuredResponseFormat: "auto",
  },
  default: {
    provider: "deepseek",
    model: PROVIDERS.deepseek.defaultModel,
    temperature: 0.7,
    requestProtocol: "auto",
    structuredResponseFormat: "auto",
  },
};

export function normalizeProviderId(value: string | null | undefined): LLMProvider {
  if (typeof value !== "string") {
    return "deepseek";
  }
  const trimmed = value.trim();
  return trimmed || "deepseek";
}

function normalizeMaxTokens(maxTokens?: number): number | undefined {
  if (typeof maxTokens !== "number" || !Number.isFinite(maxTokens)) {
    return undefined;
  }
  const normalized = Math.floor(maxTokens);
  if (!Number.isSafeInteger(normalized) || normalized < 1) {
    return undefined;
  }
  return normalized;
}

export function normalizeRequestProtocol(value?: string | null): ModelRouteRequestProtocol {
  if (value === "openai_compatible" || value === "openai_responses" || value === "anthropic") {
    return value;
  }
  return "auto";
}

export function normalizeStructuredResponseFormat(value?: string | null): ModelRouteStructuredResponseFormat {
  if (value === "json_schema" || value === "json_object" || value === "tool_calling" || value === "prompt_json") {
    return value;
  }
  return "auto";
}

function normalizeRoutePreferences(input: {
  requestProtocol?: string | null;
  structuredResponseFormat?: string | null;
}): {
  requestProtocol: ModelRouteRequestProtocol;
  structuredResponseFormat: ModelRouteStructuredResponseFormat;
} {
  const requestProtocol = normalizeRequestProtocol(input.requestProtocol);
  const structuredResponseFormat = requestProtocol === "anthropic"
    ? "prompt_json"
    : normalizeStructuredResponseFormat(input.structuredResponseFormat);
  return {
    requestProtocol,
    structuredResponseFormat,
  };
}

export function toStructuredOutputStrategy(
  value: ModelRouteStructuredResponseFormat,
): StructuredOutputStrategy | null {
  return value === "auto" ? null : value;
}

export function matchesModelRouteIdentity(
  target: { provider?: string | null; model?: string | null },
  route: { provider: string; model: string },
): boolean {
  const providerMatches = target.provider == null
    || normalizeProviderId(target.provider) === normalizeProviderId(route.provider);
  const targetModel = typeof target.model === "string" ? target.model.trim() : "";
  const modelMatches = target.model == null || targetModel === route.model.trim();
  return providerMatches && modelMatches;
}

function applyOverrides(
  base: ResolvedModel,
  userOverride?: {
    provider?: LLMProvider;
    model?: string;
    temperature?: number;
    maxTokens?: number;
    requestProtocol?: ModelRouteRequestProtocol;
    structuredResponseFormat?: ModelRouteStructuredResponseFormat;
  },
): ResolvedModel {
  const identityMatchesRoute = matchesModelRouteIdentity({
    provider: userOverride?.provider,
    model: userOverride?.model,
  }, base);
  const merged: ResolvedModel = {
    ...base,
    ...(identityMatchesRoute ? {} : {
      maxTokens: undefined,
      requestProtocol: "auto",
      structuredResponseFormat: "auto",
      reasoningEffort: null,
    }),
    ...(userOverride?.provider != null && { provider: userOverride.provider }),
    ...(userOverride?.model != null && { model: userOverride.model }),
    ...(userOverride?.temperature != null && { temperature: userOverride.temperature }),
    ...(userOverride?.maxTokens != null && { maxTokens: userOverride.maxTokens }),
    ...(userOverride?.requestProtocol != null && { requestProtocol: userOverride.requestProtocol }),
    ...(userOverride?.structuredResponseFormat != null && {
      structuredResponseFormat: userOverride.structuredResponseFormat,
    }),
  };
  const routePreferences = normalizeRoutePreferences({
    requestProtocol: merged.requestProtocol,
    structuredResponseFormat: merged.structuredResponseFormat,
  });
  return {
    ...merged,
    ...routePreferences,
    routeMaxTokens: identityMatchesRoute ? normalizeMaxTokens(base.maxTokens) : undefined,
    maxTokens: normalizeMaxTokens(merged.maxTokens) ?? DEFAULT_MODEL_OUTPUT_TOKENS,
    routeKey: merged.routeKey,
    routeDegraded: merged.routeDegraded,
  };
}

export function normalizeTaskType(taskType: string): ModelRouteTaskType | "default" {
  const aliased = Object.prototype.hasOwnProperty.call(TASK_TYPE_ALIASES, taskType)
    ? TASK_TYPE_ALIASES[taskType as TaskType] : undefined;
  if (aliased) {
    return aliased;
  }
  if (taskType === "default") {
    return "default";
  }
  if (MODEL_ROUTE_TASK_TYPES.includes(taskType as ModelRouteTaskType)) {
    return taskType as ModelRouteTaskType;
  }
  return "default";
}

/** Read the planner identity in the retry transaction. A failed read must not select a different provider. */
export async function readPlannerModel(db: Pick<typeof prisma, "modelRouteConfig">) {
  const base = DEFAULT_ROUTES.planner;
  if (isDemoSandbox()) return { ...demoModel(), temperature: base.temperature };
  const row = await db.modelRouteConfig.findUnique({
    where: { taskType: "planner" },
    select: { provider: true, model: true, temperature: true },
  });
  const { provider, model, temperature } = row ?? base;
  return { provider: normalizeProviderId(provider), model: model.trim(), temperature };
}

export async function resolveModel(
  taskType: TaskType,
  userOverride?: {
    provider?: LLMProvider;
    model?: string;
    temperature?: number;
    maxTokens?: number;
    requestProtocol?: ModelRouteRequestProtocol;
    structuredResponseFormat?: ModelRouteStructuredResponseFormat;
  },
): Promise<ResolvedModel> {
  const normalizedTaskType = normalizeTaskType(taskType);
  const base = DEFAULT_ROUTES[normalizedTaskType] ?? DEFAULT_ROUTES.default;
  if (isDemoSandbox()) return applyOverrides({...base, ...demoModel(), requestProtocol: "openai_compatible",
    routeKey: normalizedTaskType, routeDegraded: false}, {temperature: userOverride?.temperature, maxTokens: userOverride?.maxTokens});

  try {
    const row = await prisma.modelRouteConfig.findUnique({
      where: { taskType: normalizedTaskType },
    });
    if (row) {
      const provider = normalizeProviderId(row.provider);
      const routePreferences = normalizeRoutePreferences({
        requestProtocol: "requestProtocol" in row ? row.requestProtocol : null,
        structuredResponseFormat: "structuredResponseFormat" in row ? row.structuredResponseFormat : null,
      });
      const routeEffort = await getModelRouteReasoningEffort(normalizedTaskType);
      const resolved: ResolvedModel = {
        provider,
        model: row.model,
        temperature: row.temperature,
        maxTokens: normalizeMaxTokens(row.maxTokens ?? undefined),
        ...routePreferences,
        reasoningEffort: routeEffort,
        routeKey: normalizedTaskType,
        routeDegraded: false,
      };
      return applyOverrides(resolved, userOverride);
    }
  } catch (error) {
    if (!isPrismaMissingTableError(error)) {
      throw error;
    }
  }

  return applyOverrides({
    ...base,
    routeKey: normalizedTaskType,
    routeDegraded: normalizedTaskType !== "default"
      && STRICT_ROUTE_TASK_TYPES.has(normalizedTaskType),
  }, userOverride);
}

export async function listModelRouteConfigs(): Promise<Array<{
  taskType: string;
  provider: string;
  model: string;
  temperature: number;
  maxTokens: number | null;
  requestProtocol: ModelRouteRequestProtocol;
  structuredResponseFormat: ModelRouteStructuredResponseFormat;
  reasoningEffort: ReasoningEffort | null;
}>> {
  try {
    const [rows, effortMap] = await Promise.all([
      prisma.modelRouteConfig.findMany({
        orderBy: { taskType: "asc" },
      }),
      listModelRouteReasoningEfforts(),
    ]);
    return rows.map((r) => {
      const provider = normalizeProviderId(r.provider);
      const routePreferences = normalizeRoutePreferences({
        requestProtocol: "requestProtocol" in r ? r.requestProtocol : null,
        structuredResponseFormat: "structuredResponseFormat" in r ? r.structuredResponseFormat : null,
      });
      return {
        provider,
        taskType: r.taskType,
        model: r.model,
        temperature: r.temperature,
        maxTokens: normalizeMaxTokens(r.maxTokens ?? undefined) ?? null,
        ...routePreferences,
        reasoningEffort: effortMap.get(r.taskType) ?? null,
      };
    });
  } catch (error) {
    if (isPrismaMissingTableError(error)) {
      return [];
    }
    throw error;
  }
}

export async function listEffectiveModelRoutes(
  savedRoutes?: Awaited<ReturnType<typeof listModelRouteConfigs>>,
): Promise<EffectiveModelRoute[]> {
  const routes = savedRoutes ?? await listModelRouteConfigs();
  const savedMap = new Map(routes.map((row) => [row.taskType, row]));

  let apiKeys: Array<{
    provider: string;
    key: string | null;
    model: string | null;
    baseURL: string | null;
    isActive: boolean;
  }> = [];
  if (!isDemoSandbox()) {
    try {
      apiKeys = await prisma.aPIKey.findMany({
        select: {
          provider: true,
          key: true,
          model: true,
          baseURL: true,
          isActive: true,
        },
      });
    } catch (error) {
      if (!isPrismaMissingTableError(error)) {
        throw error;
      }
    }
  }
  const apiKeyMap = new Map(
    apiKeys
      .filter((item) => item.isActive)
      .map((item) => [item.provider, item]),
  );

  const agents = new Map((await agentProviders()).filter(item => item.isConfigured).map(item => [item.provider, item.models] as const));
  return MODEL_ROUTE_TASK_TYPES.map((taskType) => {
    const base = DEFAULT_ROUTES[taskType];
    if (isDemoSandbox()) {
      const demo = demoModel();
      return {
        taskType,
        source: "saved",
        provider: demo.provider,
        model: demo.model,
        temperature: base.temperature,
        maxTokens: null,
        requestProtocol: "openai_compatible",
        structuredResponseFormat: "auto",
        reasoningEffort: null,
        available: true,
        missingConfigReasons: [],
      };
    }

    const saved = savedMap.get(taskType);
    const provider = (saved ? normalizeProviderId(saved.provider) : base.provider).trim();
    const model = (saved ? saved.model : base.model).trim();
    const temperature = saved ? saved.temperature : base.temperature;
    const maxTokens = saved ? saved.maxTokens : null;
    const requestProtocol = saved ? saved.requestProtocol : base.requestProtocol;
    const structuredResponseFormat = saved ? saved.structuredResponseFormat : base.structuredResponseFormat;
    const reasoningEffort = saved ? saved.reasoningEffort : null;

    const missingConfigReasons: EffectiveModelRouteMissingReason[] = [];
    if (!provider) {
      missingConfigReasons.push("missing_provider");
    }
    const dbKey = provider ? apiKeyMap.get(provider) : undefined;
    if (!model) {
      missingConfigReasons.push("missing_model");
    }
    if (
      provider
      && providerRequiresApiKey(provider)
      && !(dbKey?.key?.trim() || getProviderEnvApiKey(provider))
    ) {
      missingConfigReasons.push("missing_api_key");
    }
    if (
      provider
      && (isLocalAgent(provider) ? !agents.get(provider)?.includes(model) : !resolveProviderBaseUrl(provider, dbKey?.baseURL ?? undefined, dbKey?.baseURL ?? undefined))
    ) {
      missingConfigReasons.push("missing_base_url");
    }

    return {
      taskType,
      source: saved ? "saved" : "default",
      provider,
      model,
      temperature,
      maxTokens,
      requestProtocol,
      structuredResponseFormat,
      reasoningEffort,
      available: missingConfigReasons.length === 0,
      missingConfigReasons,
    };
  });
}

/** Only fill empty slots. Existing assignments, including presets, belong to the author. */
export async function initializeAgentRoutes(tx: Prisma.TransactionClient, { provider, model }: AgentSelection) {
  const existing = new Set((await tx.modelRouteConfig.findMany({ select: { taskType: true } })).map(row => row.taskType));
  const missing = MODEL_ROUTE_TASK_TYPES.filter(taskType => !existing.has(taskType));
  if (!missing.length) return 0;
  const result = await tx.modelRouteConfig.createMany({
    data: missing.map(taskType => ({
      taskType, provider, model, temperature: DEFAULT_ROUTES[taskType].temperature,
      requestProtocol: "auto", structuredResponseFormat: "prompt_json",
    })),
  });
  return result.count;
}

export async function upsertModelRouteConfig(
  taskType: string,
  data: {
    provider: string;
    model: string;
    temperature?: number;
    maxTokens?: number | null;
    requestProtocol?: string | null;
    structuredResponseFormat?: string | null;
    reasoningEffort?: ReasoningEffort | null;
  },
  options: { initializeOnly?: boolean } = {},
): Promise<void> {
  return upsertModelRouteConfigs([{ taskType, data }], options);
}

export type ModelRouteConfigInput = Parameters<typeof upsertModelRouteConfig>[1];

export async function upsertModelRouteConfigs(
  routes: Array<{ taskType: string; data: ModelRouteConfigInput }>,
  options: { initializeOnly?: boolean } = {},
): Promise<void> {
  const normalized = routes.map(({ taskType, data }) => {
    const task = normalizeTaskType(taskType);
    if (task === "default") {
      throw new Error(`INVALID_TASK_TYPE: ${taskType}`);
    }
    return { taskType: task, data };
  });
  await prisma.$transaction(async (tx) => {
    for (const { taskType, data } of normalized) {
      const values = {
        provider: normalizeProviderId(data.provider),
        model: data.model,
        temperature: data.temperature ?? DEFAULT_ROUTES[taskType].temperature,
        maxTokens: normalizeMaxTokens(data.maxTokens ?? undefined) ?? null,
        ...normalizeRoutePreferences(isLocalAgent(data.provider) ? { structuredResponseFormat: "prompt_json" } : data),
      };
      await tx.modelRouteConfig.upsert({
        where: { taskType },
        create: { taskType, ...values },
        update: options.initializeOnly ? {} : values,
      });
      if (!options.initializeOnly && data.reasoningEffort !== undefined) {
        await saveModelRouteReasoningEffort(taskType, data.reasoningEffort, tx);
      }
    }
  });
}
