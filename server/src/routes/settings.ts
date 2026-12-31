import { isLocalAgent } from "@ai-novel/shared/types/localAgents";
import { agentProviders, refreshAgent } from "../llm/localAgents";
import { classifyProviderChange } from "../services/settings/ProviderChange";
import { assertProviderBaseUrlKeyGuard } from "../services/settings/ProviderBaseUrlGuard";
import { registerInvocationHistoryRoutes } from "./settings/invocationHistoryRoutes";
import { registerModelCompatibilityRoutes } from "../llm/compatibility/http";
import { probeIfEnabled } from "../llm/compatibility/probing";
import { Router } from "express";
import type { ApiResponse } from "@ai-novel/shared/types/api";
import {
  PROVIDER_AUTH_MODES,
  PROVIDER_REQUEST_PROTOCOLS,
  REASONING_EFFORTS,
  type BuiltinLLMProvider,
  type LLMProvider,
  type ProviderAuthMode,
  type ProviderRequestProtocol,
  type ReasoningEffort,
} from "@ai-novel/shared/types/llm";
import { z } from "zod";
import { reloadProviderSecretCache } from "../llm/factory";
import { assertProviderUnused } from "../services/settings/ProviderReferences";
import { evictSharedLimiters } from "../llm/requestLimiter";
import {
  filterHiddenModels,
  ModelFetchError,
  parseHiddenModels,
  parseModelList,
  refreshProviderModels,
  serializeHiddenModels,
  serializeModelList,
} from "../llm/modelCatalog";
import { llmProviderSchema } from "../llm/providerSchema";
import {
  isDeepSeekThinkingModeProvider,
  normalizeDeepSeekReasoningEffort,
  supportsProviderReasoningEffort,
} from "../llm/reasoning";
import {
  getProviderEnvApiKey,
  getProviderEnvBaseUrl,
  getProviderEnvModel,
  isBuiltInProvider,
  providerRequiresApiKey,
  PROVIDERS,
  SUPPORTED_PROVIDERS,
} from "../llm/providers";
import { authMiddleware } from "../middleware/auth";
import { AppError } from "../middleware/errorHandler";
import { validate } from "../middleware/validate";
import { describeOllamaConnectionError } from "../platform/llm/diagnostics/ollamaConnection";
import { ragServices } from "../services/rag";
import { providerBalanceService } from "../services/settings/ProviderBalanceService";
import { secretStore } from "../services/settings/secretStore";
import {
  getDefaultImageModel,
  getImageModelOptions,
  getProviderImageModelMap,
  saveProviderImageModel,
} from "../services/settings/ProviderImageSettingsService";
import {
  deleteProviderExplicitReasoningEffort,
  getProviderExplicitReasoningEffort,
  getProviderRequestProtocol,
  resolveEffectiveProviderProtocol,
  listProviderExplicitReasoningEfforts,
  listProviderRequestProtocols,
  saveProviderExplicitReasoningEffort,
  saveProviderRequestProtocol,
} from "../services/settings/ProviderProtocolSettingsService";
import { getRagEmbeddingModelOptions } from "../services/settings/RagEmbeddingModelService";
import {
  getRagEmbeddingProviders,
  getRagEmbeddingSettings,
  saveRagEmbeddingSettings,
} from "../services/settings/RagSettingsService";
import {
  getRagRuntimeSettings,
  saveRagRuntimeSettings,
} from "../services/settings/RagRuntimeSettingsService";
import {
  getStyleEngineRuntimeSettings,
  MAX_STYLE_EXTRACTION_TIMEOUT_MS,
  MIN_STYLE_EXTRACTION_TIMEOUT_MS,
  saveStyleEngineRuntimeSettings,
} from "../services/settings/StyleEngineRuntimeSettingsService";
import {
  getWorldGenerationTimeoutSettings,
  MAX_WORLD_GENERATION_TIMEOUT_MS,
  MIN_WORLD_GENERATION_TIMEOUT_MS,
  saveWorldGenerationTimeoutSettings,
} from "../services/settings/worldGeneration/timeoutSettings";
import { registerCustomProviderRoutes } from "./settings/customProviderRoutes";
import { registerLLMSelectionRoutes } from "./settings/llmSelectionRoutes";
import { registerModelProxyRoutes } from "./settings/modelProxyRoutes";
import {registerChapterBudgetSettingsRoutes} from "./settings/chapterBudgetRoutes";

const router = Router();
const MAX_PROVIDER_CONCURRENCY_LIMIT = 100;
const MAX_PROVIDER_REQUEST_INTERVAL_MS = 3_600_000;

const providerSchema = z.object({
  provider: llmProviderSchema,
});

const upsertApiKeySchema = z.object({
  refreshModels: z.boolean().optional(),
  displayName: z.string().trim().min(1).optional(),
  key: z.string().trim().optional(),
  model: z.string().trim().optional(),
  imageModel: z.string().trim().optional(),
  baseURL: z.union([z.string().trim().url("API URL 格式不正确。"), z.literal("")]).optional(),
  authMode: z.enum(PROVIDER_AUTH_MODES).optional(),
  requestProtocol: z.enum(PROVIDER_REQUEST_PROTOCOLS).optional(),
  isActive: z.boolean().optional(),
  reasoningEnabled: z.boolean().optional(),
  reasoningEffort: z.union([z.enum(REASONING_EFFORTS), z.null()]).optional(),
  hiddenModels: z.array(z.string().trim().min(1).max(240)).max(200).optional(),
  concurrencyLimit: z.coerce.number().int().min(0).max(MAX_PROVIDER_CONCURRENCY_LIMIT).optional(),
  requestIntervalMs: z.coerce.number().int().min(0).max(MAX_PROVIDER_REQUEST_INTERVAL_MS).optional(),
});

const ragEmbeddingProviderSchema = z.object({
  provider: z.string().trim().min(1).max(120),
});

const ragSettingsSchema = z.object({
  embeddingProvider: z.string().trim().min(1).max(120),
  embeddingModel: z.string().trim().min(1),
  embeddingApiKey: z.string().trim().min(1).optional(),
  embeddingBaseURL: z.string().trim().url("向量服务 API 地址格式不正确。").optional(),
  collectionMode: z.enum(["auto", "manual"]),
  collectionName: z.string().trim().min(1),
  collectionTag: z.string().trim().min(1),
  autoReindexOnChange: z.boolean(),
  embeddingBatchSize: z.coerce.number().int().min(1).max(256),
  embeddingTimeoutMs: z.coerce.number().int().min(5000).max(300000),
  embeddingMaxRetries: z.coerce.number().int().min(0).max(8),
  embeddingRetryBaseMs: z.coerce.number().int().min(100).max(10000),
  embeddingConcurrency: z.coerce.number().int().min(1).max(16),
  enabled: z.boolean(),
  qdrantUrl: z.string().trim().min(1),
  qdrantApiKey: z.string().optional(),
  clearQdrantApiKey: z.boolean().optional(),
  qdrantTimeoutMs: z.coerce.number().int().min(1000).max(300000),
  qdrantUpsertMaxBytes: z.coerce.number().int().min(1024 * 1024).max(64 * 1024 * 1024),
  qdrantUpsertConcurrency: z.coerce.number().int().min(1).max(16),
  chunkSize: z.coerce.number().int().min(200).max(4000),
  chunkOverlap: z.coerce.number().int().min(0).max(1000),
  vectorCandidates: z.coerce.number().int().min(1).max(200),
  keywordCandidates: z.coerce.number().int().min(1).max(200),
  finalTopK: z.coerce.number().int().min(1).max(50),
  workerPollMs: z.coerce.number().int().min(200).max(60000),
  workerMaxAttempts: z.coerce.number().int().min(1).max(20),
  workerRetryBaseMs: z.coerce.number().int().min(1000).max(300000),
  httpTimeoutMs: z.coerce.number().int().min(1000).max(300000),
});

const styleEngineRuntimeSettingsSchema = z.object({
  styleExtractionTimeoutMs: z.coerce
    .number()
    .int()
    .min(MIN_STYLE_EXTRACTION_TIMEOUT_MS)
    .max(MAX_STYLE_EXTRACTION_TIMEOUT_MS),
});

const worldGenerationTimeoutSchema = z.object({
  timeoutMs: z.coerce
    .number()
    .int()
    .min(MIN_WORLD_GENERATION_TIMEOUT_MS)
    .max(MAX_WORLD_GENERATION_TIMEOUT_MS),
});

type APIKeyRecordLike = {
  provider: string;
  displayName: string | null;
  key: string | null;
  model: string | null;
  baseURL: string | null;
  authMode: string;
  isActive: boolean;
  reasoningEnabled?: boolean | null;
  reasoningEffort?: string | null;
  hiddenModels?: string | null;
  availableModels?: string | null;
  concurrencyLimit?: number | null;
  requestIntervalMs?: number | null;
};

type BuiltInProviderStatus = {
  provider: BuiltinLLMProvider;
  kind: "builtin";
  name: string;
  displayName?: string;
  currentModel: string;
  currentImageModel: string | null;
  currentBaseURL: string;
  currentAuthMode: ProviderAuthMode;
  requestProtocol: ProviderRequestProtocol;
  models: string[];
  imageModels: string[];
  defaultModel: string;
  defaultImageModel: string | null;
  defaultBaseURL: string;
  requiresApiKey: boolean;
  hasApiKey: boolean;
  isConfigured: boolean;
  isActive: boolean;
  reasoningEnabled: boolean;
  reasoningEffort: ReasoningEffort | null;
  supportsReasoningEffort: boolean;
  hiddenModels: string[];
  concurrencyLimit: number;
  requestIntervalMs: number;
  supportsImageGeneration: boolean;
};

type CustomProviderStatus = {
  provider: string;
  kind: "custom";
  name: string;
  displayName?: string;
  currentModel: string;
  currentImageModel: string | null;
  currentBaseURL: string;
  currentAuthMode: ProviderAuthMode;
  requestProtocol: ProviderRequestProtocol;
  models: string[];
  imageModels: string[];
  defaultModel: string;
  defaultImageModel: null;
  defaultBaseURL: string;
  requiresApiKey: boolean;
  hasApiKey: boolean;
  isConfigured: boolean;
  isActive: boolean;
  reasoningEnabled: boolean;
  reasoningEffort: ReasoningEffort | null;
  supportsReasoningEffort: boolean;
  hiddenModels: string[];
  concurrencyLimit: number;
  requestIntervalMs: number;
  supportsImageGeneration: boolean;
};

function normalizeOptionalText(value: string | null | undefined): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed || undefined;
}

function normalizeProviderLimit(value: number | null | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.floor(value);
}

function normalizeProviderAuthMode(value: unknown): ProviderAuthMode {
  return value === "x-api-key" || value === "none" ? value : "bearer";
}

function getFallbackModels(provider: LLMProvider, currentModel?: string): string[] {
  const models = isBuiltInProvider(provider) ? PROVIDERS[provider].models : [];
  return Array.from(new Set([...models, currentModel ?? ""].filter(Boolean)));
}

function buildBuiltInProviderStatus(
  provider: BuiltinLLMProvider,
  item: {
    displayName?: string | null;
    key?: string | null;
    model?: string | null;
    baseURL?: string | null;
    isActive?: boolean;
    reasoningEnabled?: boolean | null;
    reasoningEffort?: string | null;
    hiddenModels?: string | null;
    concurrencyLimit?: number | null;
    requestIntervalMs?: number | null;
  } | undefined,
  imageModel: string | undefined,
  savedRequestProtocol: ProviderRequestProtocol | undefined,
  explicitReasoningEffort: ReasoningEffort | undefined,
): BuiltInProviderStatus {
  const savedKey = normalizeOptionalText(item?.key);
  const envKey = getProviderEnvApiKey(provider);
  const effectiveKey = savedKey ?? envKey;
  const savedBaseURL = normalizeOptionalText(item?.baseURL);
  const configuredModel = normalizeOptionalText(item?.model) ?? getProviderEnvModel(provider);
  const currentBaseURL = savedBaseURL
    ?? getProviderEnvBaseUrl(provider)
    ?? PROVIDERS[provider].baseURL;
  const requiresApiKey = providerRequiresApiKey(provider);
  const hiddenModels = parseHiddenModels(item?.hiddenModels);
  const fallbackModels = getFallbackModels(provider, configuredModel);
  const currentModel = configuredModel ?? fallbackModels[0] ?? "";
  const models = filterHiddenModels(fallbackModels, hiddenModels, currentModel);
  const currentImageModel = imageModel ?? getDefaultImageModel(provider) ?? null;
  const isConfigured = requiresApiKey ? Boolean(effectiveKey && currentModel) : Boolean(currentModel && currentBaseURL);
  const requestProtocol = resolveEffectiveProviderProtocol(provider, savedRequestProtocol, currentBaseURL);
  const supportsReasoningEffort = supportsProviderReasoningEffort(provider, currentBaseURL, currentModel, requestProtocol);
  const reasoningEffort = supportsReasoningEffort
    ? (isDeepSeekThinkingModeProvider(provider, currentBaseURL, currentModel)
      ? normalizeDeepSeekReasoningEffort(item?.reasoningEffort)
      : (explicitReasoningEffort ?? null))
    : null;

  return {
    provider,
    kind: "builtin",
    name: PROVIDERS[provider].name,
    displayName: undefined,
    currentModel,
    currentImageModel,
    currentBaseURL,
    currentAuthMode: "bearer",
    requestProtocol,
    models,
    imageModels: Array.from(new Set([...getImageModelOptions(provider), currentImageModel ?? ""].filter(Boolean))),
    defaultModel: PROVIDERS[provider].defaultModel,
    defaultImageModel: getDefaultImageModel(provider) ?? null,
    defaultBaseURL: PROVIDERS[provider].baseURL,
    requiresApiKey,
    hasApiKey: Boolean(effectiveKey),
    isConfigured,
    isActive: item?.isActive ?? isConfigured,
    reasoningEnabled: item?.reasoningEnabled ?? true,
    reasoningEffort,
    supportsReasoningEffort,
    hiddenModels,
    concurrencyLimit: normalizeProviderLimit(item?.concurrencyLimit),
    requestIntervalMs: normalizeProviderLimit(item?.requestIntervalMs),
    supportsImageGeneration: Boolean(currentImageModel),
  };
}

function buildCustomProviderStatus(item: {
  provider: string;
  displayName: string | null;
  key: string | null;
  model: string | null;
  baseURL: string | null;
  authMode: string;
  isActive: boolean;
  reasoningEnabled?: boolean | null;
  reasoningEffort?: string | null;
  hiddenModels?: string | null;
  availableModels?: string | null;
  concurrencyLimit?: number | null;
  requestIntervalMs?: number | null;
}, imageModel: string | undefined, savedRequestProtocol: ProviderRequestProtocol | undefined, explicitReasoningEffort: ReasoningEffort | undefined): CustomProviderStatus {
  const currentModel = normalizeOptionalText(item.model) ?? "";
  const currentBaseURL = normalizeOptionalText(item.baseURL) ?? "";
  const currentAuthMode = normalizeProviderAuthMode(item.authMode);
  const hiddenModels = parseHiddenModels(item.hiddenModels);
  const models = filterHiddenModels(
    [...parseModelList(item.availableModels), currentModel],
    hiddenModels,
    currentModel,
  );
  const requestProtocol = resolveEffectiveProviderProtocol(item.provider as LLMProvider, savedRequestProtocol, currentBaseURL);
  const supportsReasoningEffort = supportsProviderReasoningEffort(item.provider, currentBaseURL, currentModel, requestProtocol);
  const reasoningEffort = supportsReasoningEffort
    ? (isDeepSeekThinkingModeProvider(item.provider, currentBaseURL, currentModel)
      ? normalizeDeepSeekReasoningEffort(item.reasoningEffort)
      : (explicitReasoningEffort ?? null))
    : null;
  return {
    provider: item.provider,
    kind: "custom",
    name: normalizeOptionalText(item.displayName) ?? item.provider,
    displayName: normalizeOptionalText(item.displayName) ?? item.provider,
    currentModel,
    currentImageModel: imageModel ?? null,
    currentBaseURL,
    currentAuthMode,
    requestProtocol,
    models,
    imageModels: imageModel ? [imageModel] : [],
    defaultModel: currentModel,
    defaultImageModel: null,
    defaultBaseURL: currentBaseURL,
    requiresApiKey: false,
    hasApiKey: Boolean(normalizeOptionalText(item.key)),
    isConfigured: Boolean(currentModel && currentBaseURL),
    isActive: item.isActive,
    reasoningEnabled: item.reasoningEnabled ?? true,
    reasoningEffort,
    supportsReasoningEffort,
    hiddenModels,
    concurrencyLimit: normalizeProviderLimit(item.concurrencyLimit),
    requestIntervalMs: normalizeProviderLimit(item.requestIntervalMs),
    supportsImageGeneration: Boolean(imageModel),
  };
}

router.use(authMiddleware);
registerCustomProviderRoutes(router);
registerModelCompatibilityRoutes(router);
registerInvocationHistoryRoutes(router);
registerLLMSelectionRoutes(router);
registerModelProxyRoutes(router);
registerChapterBudgetSettingsRoutes(router);

router.get("/style-engine-runtime", async (_req, res, next) => {
  try {
    const data = await getStyleEngineRuntimeSettings();
    res.status(200).json({
      success: true,
      data,
      message: "写法引擎运行设置读取成功。",
    } satisfies ApiResponse<typeof data>);
  } catch (error) {
    next(error);
  }
});

router.put(
  "/style-engine-runtime",
  validate({ body: styleEngineRuntimeSettingsSchema }),
  async (req, res, next) => {
    try {
      const data = await saveStyleEngineRuntimeSettings(req.body as z.infer<typeof styleEngineRuntimeSettingsSchema>);
      res.status(200).json({
        success: true,
        data,
        message: "写法引擎运行设置保存成功。",
        uiMessage: { key: "settingsPages:completion.styleSaved" },
      } satisfies ApiResponse<typeof data>);
    } catch (error) {
      next(error);
    }
  },
);

router.get("/world-generation-timeout", async (_req, res, next) => {
  try {
    const data = await getWorldGenerationTimeoutSettings();
    res.status(200).json({
      success: true,
      data,
      message: "世界观生成等待时间读取成功。",
    } satisfies ApiResponse<typeof data>);
  } catch (error) {
    next(error);
  }
});

router.put(
  "/world-generation-timeout",
  validate({ body: worldGenerationTimeoutSchema }),
  async (req, res, next) => {
    try {
      const data = await saveWorldGenerationTimeoutSettings(req.body as z.infer<typeof worldGenerationTimeoutSchema>);
      res.status(200).json({
        success: true,
        data,
        message: "世界观生成等待时间保存成功。",
      } satisfies ApiResponse<typeof data>);
    } catch (error) {
      next(error);
    }
  },
);

router.get("/rag", async (_req, res, next) => {
  try {
    const [embeddingSettings, runtimeSettings, providers] = await Promise.all([
      getRagEmbeddingSettings(),
      getRagRuntimeSettings(),
      getRagEmbeddingProviders(),
    ]);
    const data = {
      ...embeddingSettings,
      ...runtimeSettings,
      providers,
    };
    res.status(200).json({
      success: true,
      data,
      message: "Loaded RAG settings.",
    } satisfies ApiResponse<typeof data>);
  } catch (error) {
    next(error);
  }
});

router.put(
  "/rag",
  validate({ body: ragSettingsSchema }),
  async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof ragSettingsSchema>;
      const [embeddingResult, runtimeResult] = await Promise.all([
        saveRagEmbeddingSettings({
          embeddingApiKey: body.embeddingApiKey,
          embeddingBaseURL: body.embeddingBaseURL,
          embeddingProvider: body.embeddingProvider,
          embeddingModel: body.embeddingModel,
          collectionMode: body.collectionMode,
          collectionName: body.collectionName,
          collectionTag: body.collectionTag,
          autoReindexOnChange: body.autoReindexOnChange,
          embeddingBatchSize: body.embeddingBatchSize,
          embeddingTimeoutMs: body.embeddingTimeoutMs,
          embeddingMaxRetries: body.embeddingMaxRetries,
          embeddingRetryBaseMs: body.embeddingRetryBaseMs,
          embeddingConcurrency: body.embeddingConcurrency,
        }),
        saveRagRuntimeSettings({
          enabled: body.enabled,
          qdrantUrl: body.qdrantUrl,
          qdrantApiKey: body.qdrantApiKey,
          clearQdrantApiKey: body.clearQdrantApiKey,
          qdrantTimeoutMs: body.qdrantTimeoutMs,
          qdrantUpsertMaxBytes: body.qdrantUpsertMaxBytes,
          qdrantUpsertConcurrency: body.qdrantUpsertConcurrency,
          chunkSize: body.chunkSize,
          chunkOverlap: body.chunkOverlap,
          vectorCandidates: body.vectorCandidates,
          keywordCandidates: body.keywordCandidates,
          finalTopK: body.finalTopK,
          workerPollMs: body.workerPollMs,
          workerMaxAttempts: body.workerMaxAttempts,
          workerRetryBaseMs: body.workerRetryBaseMs,
          httpTimeoutMs: body.httpTimeoutMs,
        }),
      ]);

      if (runtimeResult.settings.enabled) {
        ragServices.ragWorker.start();
      } else {
        ragServices.ragWorker.stop();
      }

      const shouldReindex = (embeddingResult.shouldReindex || runtimeResult.shouldReindex)
        && embeddingResult.settings.autoReindexOnChange
        && runtimeResult.settings.enabled;

      let reindexQueuedCount = 0;
      let message = "Saved RAG settings.";
      if (shouldReindex) {
        const reindexResult = await ragServices.ragIndexService.enqueueReindex("all");
        reindexQueuedCount = reindexResult.count;
        message = `Saved RAG settings and queued ${reindexQueuedCount} reindex job(s).`;
      } else if ((embeddingResult.shouldReindex || runtimeResult.shouldReindex) && !runtimeResult.settings.enabled) {
        message = "Saved RAG settings. Reindex was skipped because RAG is currently disabled.";
      }

      const providers = await getRagEmbeddingProviders();
      const data = {
        ...embeddingResult.settings,
        ...runtimeResult.settings,
        reindexQueuedCount,
        providers,
      };
      res.status(200).json({
        success: true,
        data,
        message,
      } satisfies ApiResponse<typeof data>);
    } catch (error) {
      next(error);
    }
  },
);

router.get(
  "/rag/models/:provider",
  validate({ params: ragEmbeddingProviderSchema }),
  async (req, res, next) => {
    try {
      const { provider } = req.params as z.infer<typeof ragEmbeddingProviderSchema>;
      const data = await getRagEmbeddingModelOptions(provider);
      res.status(200).json({
        success: true,
        data,
        message: "Loaded embedding models.",
      } satisfies ApiResponse<typeof data>);
    } catch (error) {
      next(error);
    }
  },
);

router.get("/api-keys", async (_req, res, next) => {
  try {
    const keys = await secretStore.listProviders();
    const keyMap = new Map(keys.map((item) => [item.provider, item]));
    const allProviders = Array.from(new Set([
      ...SUPPORTED_PROVIDERS,
      ...keys.map((item) => item.provider),
    ]));
    const [imageModelMap, requestProtocolMap, explicitEffortMap] = await Promise.all([
      getProviderImageModelMap(allProviders),
      listProviderRequestProtocols(),
      listProviderExplicitReasoningEfforts(),
    ]);
    const builtInProviders = SUPPORTED_PROVIDERS.map((provider) =>
      buildBuiltInProviderStatus(
        provider,
        keyMap.get(provider),
        imageModelMap.get(provider),
        requestProtocolMap.get(provider),
        explicitEffortMap.get(provider),
      ),
    );
    const customProviders = keys
      .filter((item) => !isBuiltInProvider(item.provider))
      .map((item) => buildCustomProviderStatus(
        item,
        imageModelMap.get(item.provider),
        requestProtocolMap.get(item.provider),
        explicitEffortMap.get(item.provider),
      ));
    const data = [...builtInProviders, ...customProviders, ...await agentProviders()];
    res.status(200).json({
      success: true,
      data,
      message: "厂商配置已加载。",
    } satisfies ApiResponse<typeof data>);
  } catch (error) {
    next(error);
  }
});

router.get("/api-keys/balances", async (_req, res, next) => {
  try {
    const keys = await secretStore.listProviders({ providers: SUPPORTED_PROVIDERS });
    const keyMap = new Map(
      SUPPORTED_PROVIDERS.map((provider) => {
        const record = keys.find((item) => item.provider === provider);
        return [provider, normalizeOptionalText(record?.key) ?? getProviderEnvApiKey(provider)] as const;
      }),
    );
    const data = await providerBalanceService.listBalances(keyMap);
    res.status(200).json({
      success: true,
      data,
      message: "Loaded provider balances.",
    } satisfies ApiResponse<typeof data>);
  } catch (error) {
    next(error);
  }
});

function providerConflictError(): AppError {
  return new AppError("模型配置已被其他操作更新，请刷新后重试。", 409, {
    uiMessage: { key: "serviceErrors:modelConfigVersionConflict" },
  });
}

function isProviderUpdateConflict(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && error.code === "P2025");
}

type ProviderConnectionSnapshot = {
  key: string | null;
  model: string | null;
  baseURL: string | null;
  authMode: string;
  displayName?: string | null;
  isActive?: boolean;
  reasoningEnabled?: boolean | null;
  reasoningEffort?: string | null;
  hiddenModels?: string | null;
  concurrencyLimit?: number | null;
  requestIntervalMs?: number | null;
  requestProtocol: string;
};

async function saveRefreshedCatalog(
  provider: LLMProvider,
  expected: ProviderConnectionSnapshot,
  catalog: Awaited<ReturnType<typeof refreshProviderModels>>,
): Promise<void> {
  const changed = catalog.resolvedBaseURL !== expected.baseURL;
  try {
    await secretStore.updateProvider(provider, {
      availableModels: serializeModelList(catalog.models),
      ...(changed ? { baseURL: catalog.resolvedBaseURL } : {}),
    }, {
      ...expected,
      equivalentBaseURLs: changed ? [catalog.resolvedBaseURL] : [],
    });
  } catch (error) {
    if (isProviderUpdateConflict(error)) throw providerConflictError();
    throw error;
  }
  if (changed) await reloadProviderSecretCache(provider);
}

router.put(
  "/api-keys/:provider",
  validate({ params: providerSchema, body: upsertApiKeySchema }),
  async (req, res, next) => {
    try {
      const { provider } = req.params as z.infer<typeof providerSchema>;
      const body = req.body as z.infer<typeof upsertApiKeySchema>;
      const existing = await secretStore.getProvider(provider);
      const existingRecord = existing as APIKeyRecordLike | null;
      if (!isBuiltInProvider(provider) && !existing) {
        throw new AppError("没有找到这个自定义厂商。", 404, { uiMessage: { key: "settingsPages:modelManagement.providerMissing" } });
      }

      const nextKey = normalizeOptionalText(body.key) ?? normalizeOptionalText(existingRecord?.key);
      assertProviderBaseUrlKeyGuard({
        provider,
        record: existingRecord,
        requestedBaseURL: body.baseURL,
        providedKey: body.key,
        includeInactiveStoredKey: true,
        blankRequestedBaseURLClearsToFallback: true,
      });
      const envKey = getProviderEnvApiKey(provider);
      const effectiveKey = nextKey ?? envKey;
      const nextModel = normalizeOptionalText(body.model) ?? normalizeOptionalText(existingRecord?.model);
      const nextBaseURL = body.baseURL !== undefined
        ? normalizeOptionalText(body.baseURL)
        : normalizeOptionalText(existingRecord?.baseURL);
      const nextAuthMode = isBuiltInProvider(provider)
        ? "bearer"
        : normalizeProviderAuthMode(body.authMode ?? existingRecord?.authMode);
      const nextDisplayName = !isBuiltInProvider(provider)
        ? normalizeOptionalText(body.displayName) ?? normalizeOptionalText(existingRecord?.displayName) ?? provider
        : undefined;
      const nextReasoningEnabled = body.reasoningEnabled ?? existingRecord?.reasoningEnabled ?? false;
      const [existingRequestProtocol, existingExplicitEffort] = await Promise.all([
        getProviderRequestProtocol(provider, existingRecord?.baseURL),
        getProviderExplicitReasoningEffort(provider),
      ]);
      const isDeepSeekProvider = isDeepSeekThinkingModeProvider(
        provider,
        nextBaseURL ?? getProviderEnvBaseUrl(provider) ?? (isBuiltInProvider(provider) ? PROVIDERS[provider].baseURL : undefined),
        nextModel ?? getProviderEnvModel(provider) ?? (isBuiltInProvider(provider) ? PROVIDERS[provider].defaultModel : undefined),
      );
      const nextExplicitEffort = body.reasoningEffort !== undefined
        ? body.reasoningEffort
        : existingExplicitEffort;
      const nextReasoningEffort = isDeepSeekProvider
        ? normalizeDeepSeekReasoningEffort(
          body.reasoningEffort !== undefined ? body.reasoningEffort : existingRecord?.reasoningEffort,
        )
        : nextExplicitEffort;
      const nextRequestProtocol = resolveEffectiveProviderProtocol(provider, body.requestProtocol ?? existingRequestProtocol, nextBaseURL);
      const nextHiddenModels = body.hiddenModels ?? parseHiddenModels(existingRecord?.hiddenModels);
      const nextConcurrencyLimit = body.concurrencyLimit ?? normalizeProviderLimit(existingRecord?.concurrencyLimit);
      const nextRequestIntervalMs = body.requestIntervalMs ?? normalizeProviderLimit(existingRecord?.requestIntervalMs);
      const requiresApiKey = providerRequiresApiKey(provider);
      const effectiveCurrentModel = nextModel
        ?? getProviderEnvModel(provider)
        ?? (isBuiltInProvider(provider) ? PROVIDERS[provider].defaultModel : undefined);

      if (body.isActive === false) {
        await assertProviderUnused(provider);
      }

      if (requiresApiKey && !effectiveKey) {
        throw new AppError("请先填写 API Key。", 400, { uiMessage: { key: "settingsPages:modelManagement.apiKeyRequired" } });
      }
      if (!isBuiltInProvider(provider) && !nextModel) {
        throw new AppError("请先为自定义厂商选择或填写默认模型。", 400, { uiMessage: { key: "settingsPages:modelManagement.defaultModelRequired" } });
      }
      if (!isBuiltInProvider(provider) && !nextBaseURL) {
        throw new AppError("请先填写自定义厂商的 API URL。", 400, { uiMessage: { key: "settingsPages:modelManagement.apiUrlRequired" } });
      }
      if (!isBuiltInProvider(provider) && nextAuthMode === "x-api-key" && !effectiveKey) {
        throw new AppError("x-api-key 鉴权需要填写 API Key。", 400, { uiMessage: { key: "settingsPages:modelManagement.authKeyRequired" } });
      }
      if (effectiveCurrentModel && nextHiddenModels.includes(effectiveCurrentModel)) {
        throw new AppError("当前使用的模型不能隐藏，请先切换模型。", 400, { uiMessage: { key: "settingsPages:modelManagement.cannotHideCurrent" } });
      }

      const nextIsActive = body.isActive ?? existingRecord?.isActive ?? true;
      const change = classifyProviderChange({
        key: normalizeOptionalText(existingRecord?.key), model: normalizeOptionalText(existingRecord?.model),
        baseURL: normalizeOptionalText(existingRecord?.baseURL), authMode: normalizeProviderAuthMode(existingRecord?.authMode),
        requestProtocol: resolveEffectiveProviderProtocol(provider, existingRequestProtocol, existingRecord?.baseURL),
      }, { key: nextKey, model: nextModel, baseURL: nextBaseURL, authMode: nextAuthMode, requestProtocol: nextRequestProtocol },
      nextIsActive, body.refreshModels);
      const warnings: { key: string }[] = [];
      let catalog: Awaited<ReturnType<typeof refreshProviderModels>> | undefined;
      if (change.refreshModels) {
        try {
          catalog = await refreshProviderModels(
            provider, effectiveKey, nextBaseURL ?? getProviderEnvBaseUrl(provider), nextAuthMode, nextRequestProtocol,
          );
        } catch (error) {
          if (error instanceof AppError && error.statusCode === 409) throw error;
          warnings.push({ key: "settingsPages:modelManagement.refreshModelsFailed" });
        }
      }
      const resolvedBaseURL = !isBuiltInProvider(provider) && catalog ? catalog.resolvedBaseURL : undefined;
      const sameBaseURL = normalizeOptionalText(existingRecord?.baseURL) === nextBaseURL;
      const customUpdateGuard = !isBuiltInProvider(provider) && existingRecord
        ? {
          key: existingRecord.key ?? null,
          model: existingRecord.model ?? null,
          baseURL: existingRecord.baseURL ?? null,
          authMode: existingRecord.authMode ?? "bearer",
          displayName: existingRecord.displayName ?? null,
          isActive: existingRecord.isActive,
          reasoningEnabled: existingRecord.reasoningEnabled ?? null,
          reasoningEffort: existingRecord.reasoningEffort ?? null,
          hiddenModels: existingRecord.hiddenModels ?? "[]",
          concurrencyLimit: existingRecord.concurrencyLimit ?? null,
          requestIntervalMs: existingRecord.requestIntervalMs ?? null,
          requestProtocol: existingRequestProtocol,
          ...(body.requestProtocol !== undefined ? { persistRequestProtocol: nextRequestProtocol } : {}),
          ...(resolvedBaseURL !== undefined && sameBaseURL ? { equivalentBaseURLs: [resolvedBaseURL] } : {}),
        }
        : undefined;

      let data: APIKeyRecordLike;
      try {
        data = (isBuiltInProvider(provider)
          ? await secretStore.upsertProvider(provider, {
            key: nextKey ?? null,
            model: nextModel ?? null,
            baseURL: nextBaseURL ?? null,
            authMode: nextAuthMode,
            isActive: nextIsActive,
            reasoningEnabled: nextReasoningEnabled,
            reasoningEffort: nextReasoningEffort,
            hiddenModels: serializeHiddenModels(nextHiddenModels),
            concurrencyLimit: nextConcurrencyLimit,
            requestIntervalMs: nextRequestIntervalMs,
          })
          : await secretStore.updateProvider(provider, {
            displayName: nextDisplayName,
            key: nextKey ?? null,
            model: nextModel ?? null,
            baseURL: resolvedBaseURL ?? nextBaseURL ?? null,
            authMode: nextAuthMode,
            isActive: nextIsActive,
            reasoningEnabled: nextReasoningEnabled,
            reasoningEffort: nextReasoningEffort,
            hiddenModels: serializeHiddenModels(nextHiddenModels),
            concurrencyLimit: nextConcurrencyLimit,
            requestIntervalMs: nextRequestIntervalMs,
            ...(catalog ? { availableModels: serializeModelList(catalog.models) } : {}),
          }, customUpdateGuard)) as APIKeyRecordLike;
      } catch (error) {
        if (customUpdateGuard && isProviderUpdateConflict(error)) throw providerConflictError();
        throw error;
      }

      if (isBuiltInProvider(provider) && body.requestProtocol !== undefined) {
        await saveProviderRequestProtocol(provider, body.requestProtocol);
      }
      if (isDeepSeekProvider) {
        await deleteProviderExplicitReasoningEffort(provider);
      } else if (body.reasoningEffort !== undefined) {
        await saveProviderExplicitReasoningEffort(provider, body.reasoningEffort);
      }

      const currentImageModel = body.imageModel !== undefined
        ? await saveProviderImageModel(provider, body.imageModel)
        : await getProviderImageModelMap([provider]).then((map) => map.get(provider) ?? null);
      const imageModels = Array.from(new Set([
        ...getImageModelOptions(provider),
        currentImageModel ?? "",
      ].filter(Boolean)));

      await reloadProviderSecretCache(provider);
      evictSharedLimiters(provider);
      const hiddenModels = parseHiddenModels(data.hiddenModels);
      let availableModels = catalog
        ? catalog.models
        : Array.from(new Set([
          ...parseModelList(data.availableModels),
          data.model ?? "",
        ].filter(Boolean)));
      let models = filterHiddenModels(availableModels, hiddenModels, data.model ?? undefined);
      const message = body.isActive === false ? "厂商已移除。" : "厂商配置已保存。";
      const messageKey = body.isActive === false ? "settingsPages:modelManagement.removed" : "settingsPages:modelManagement.saved";

      if (change.probe) {
        void probeIfEnabled({
          provider,
          model: data.model ?? undefined,
          baseURL: data.baseURL ?? undefined,
          requestProtocol: nextRequestProtocol,
        }).catch(() => undefined);
      }

      const supportsReasoningEffort = supportsProviderReasoningEffort(
        provider,
        data.baseURL ?? undefined,
        data.model ?? undefined,
        nextRequestProtocol,
      );
      const responseReasoningEffort = supportsReasoningEffort
        ? (isDeepSeekThinkingModeProvider(provider, data.baseURL ?? undefined, data.model ?? undefined)
          ? normalizeDeepSeekReasoningEffort(data.reasoningEffort)
          : nextExplicitEffort)
        : null;

      res.status(200).json({
        success: true,
        data: {
          provider: data.provider,
          displayName: data.displayName,
          model: data.model,
          imageModel: currentImageModel ?? null,
          baseURL: data.baseURL,
          authMode: normalizeProviderAuthMode(data.authMode),
          requestProtocol: nextRequestProtocol,
          isActive: data.isActive,
          reasoningEnabled: data.reasoningEnabled ?? true,
          reasoningEffort: responseReasoningEffort,
          supportsReasoningEffort,
          hiddenModels,
          concurrencyLimit: normalizeProviderLimit(data.concurrencyLimit),
          requestIntervalMs: normalizeProviderLimit(data.requestIntervalMs),
          models,
          imageModels,
          supportsImageGeneration: Boolean(currentImageModel),
        },
        message,
        warnings,
        uiMessage: { key: messageKey },
      } satisfies { warnings: { key: string }[] } & ApiResponse<{
        provider: string;
        displayName: string | null;
        model: string | null;
        imageModel: string | null;
        baseURL: string | null;
        authMode: ProviderAuthMode;
        requestProtocol: ProviderRequestProtocol;
        isActive: boolean;
        reasoningEnabled: boolean;
        reasoningEffort: ReasoningEffort | null;
        supportsReasoningEffort: boolean;
        hiddenModels: string[];
        concurrencyLimit: number;
        requestIntervalMs: number;
        models: string[];
        imageModels: string[];
        supportsImageGeneration: boolean;
      }>);
    } catch (error) {
      next(error);
    }
  },
);

router.post(
  "/api-keys/:provider/refresh-balance",
  validate({ params: providerSchema }),
  async (req, res, next) => {
    try {
      const { provider } = req.params as z.infer<typeof providerSchema>;
      if (!isBuiltInProvider(provider)) {
        throw new AppError("自定义厂商暂不支持刷新余额。", 400, { uiMessage: { key: "settingsPages:modelManagement.balanceUnsupported" } });
      }
      const keyConfig = await secretStore.getProvider(provider);
      const data = await providerBalanceService.getProviderBalance({
        provider,
        apiKey: normalizeOptionalText(keyConfig?.key) ?? getProviderEnvApiKey(provider),
      });
      res.status(200).json({
        success: true,
        data,
        message: data.status === "available" ? "Refreshed provider balance." : data.message,
        uiMessage: data.status === "available" ? { key: "settingsPages:modelManagement.balanceRefreshed" } : data.uiMessage,
      } satisfies ApiResponse<typeof data>);
    } catch (error) {
      next(error);
    }
  },
);

router.post(
  "/api-keys/:provider/refresh-models",
  validate({ params: providerSchema }),
  async (req, res, next) => {
    try {
      const { provider } = req.params as z.infer<typeof providerSchema>;
      if (isLocalAgent(provider)) {
        res.json({ success: true, data: await refreshAgent(provider) });
        return;
      }
      const keyConfig = await secretStore.getProvider(provider);
      const effectiveKey = normalizeOptionalText(keyConfig?.key) ?? getProviderEnvApiKey(provider);
      if (providerRequiresApiKey(provider) && !effectiveKey) {
        throw new AppError("请先配置 API Key，再刷新模型列表。", 400, { uiMessage: { key: "settingsPages:modelManagement.modelListNeedsKey" } });
      }
      const hiddenModels = parseHiddenModels(keyConfig?.hiddenModels);
      const currentModel = normalizeOptionalText(keyConfig?.model)
        ?? getProviderEnvModel(provider)
        ?? (isBuiltInProvider(provider) ? PROVIDERS[provider].defaultModel : "");
      const requestProtocol = await getProviderRequestProtocol(provider, keyConfig?.baseURL);
      const catalog = await refreshProviderModels(
        provider,
        effectiveKey,
        normalizeOptionalText(keyConfig?.baseURL) ?? getProviderEnvBaseUrl(provider),
        normalizeProviderAuthMode(keyConfig?.authMode),
        requestProtocol,
      ).catch((error: unknown) => {
        const connectionError = describeOllamaConnectionError(provider, error);
        throw connectionError ? new AppError(connectionError, 400) : error;
      });
      const models = filterHiddenModels(catalog.models, hiddenModels, currentModel);
      if (!isBuiltInProvider(provider) && keyConfig) {
        await saveRefreshedCatalog(provider, {
          key: keyConfig.key ?? null,
          model: keyConfig.model ?? null,
          baseURL: keyConfig.baseURL ?? null,
          authMode: keyConfig.authMode ?? "bearer",
          displayName: keyConfig.displayName ?? null,
          isActive: keyConfig.isActive,
          reasoningEnabled: keyConfig.reasoningEnabled ?? null,
          reasoningEffort: keyConfig.reasoningEffort ?? null,
          hiddenModels: keyConfig.hiddenModels ?? "[]",
          concurrencyLimit: keyConfig.concurrencyLimit ?? null,
          requestIntervalMs: keyConfig.requestIntervalMs ?? null,
          requestProtocol: requestProtocol ?? "openai_compatible",
        }, catalog);
      }
      res.status(200).json({
        success: true,
        data: {
          provider,
          models,
          currentModel,
          ...(!isBuiltInProvider(provider) ? { resolvedBaseURL: catalog.resolvedBaseURL } : {}),
        },
        message: "模型列表已刷新。",
      } satisfies ApiResponse<{
        provider: string;
        models: string[];
        currentModel: string;
        resolvedBaseURL?: string;
      }>);
    } catch (error) {
      if (error instanceof ModelFetchError) {
        next(new AppError(error.message, 400, {
          uiMessage: error.uiMessage ?? { key: "settingsPages:modelManagement.modelFetchHint" },
        }));
        return;
      }
      next(error);
    }
  },
);

export default router;
