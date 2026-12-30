import { deleteProviderCapabilities, probeIfEnabled, setAutoProbe } from "../../llm/compatibility/probing";
import type { Router } from "express";
import type { ApiResponse } from "@ai-novel/shared/types/api";
import {
  isLikelyAnthropicBaseUrl,
  PROVIDER_AUTH_MODES,
  PROVIDER_REQUEST_PROTOCOLS,
  REASONING_EFFORTS,
  type ProviderAuthMode,
  type ProviderRequestProtocol,
  type ReasoningEffort,
} from "@ai-novel/shared/types/llm";
import { z } from "zod";
import { reloadProviderSecretCache } from "../../llm/factory";
import { deleteEmbeddingConnection } from "../../services/settings/RagEmbeddingConnection";
import { assertProviderUnused } from "../../services/settings/ProviderReferences";
import { evictSharedLimiters } from "../../llm/requestLimiter";
import { ModelFetchError, refreshProviderModels, serializeModelList } from "../../llm/modelCatalog";
import {
  isDeepSeekThinkingModeProvider,
  normalizeOptionalReasoningEffort,
  normalizeReasoningEffort,
  supportsProviderReasoningEffort,
} from "../../llm/reasoning";
import { llmProviderSchema } from "../../llm/providerSchema";
import { isBuiltInProvider } from "../../llm/providers";
import { AppError } from "../../middleware/errorHandler";
import { validate } from "../../middleware/validate";
import {
  getImageModelOptions,
  saveProviderImageModel,
} from "../../services/settings/ProviderImageSettingsService";
import {
  deleteProviderExplicitReasoningEffort,
  deleteProviderRequestProtocol,
  resolveDefaultProviderProtocol,
  saveProviderExplicitReasoningEffort,
  saveProviderRequestProtocol,
} from "../../services/settings/ProviderProtocolSettingsService";
import { ensureUniqueCustomProviderId } from "../../services/settings/CustomProviderId";
import { secretStore } from "../../services/settings/secretStore";

const MAX_PROVIDER_CONCURRENCY_LIMIT = 100;
const MAX_PROVIDER_REQUEST_INTERVAL_MS = 3_600_000;

const providerSchema = z.object({
  provider: llmProviderSchema,
});

const createCustomProviderSchema = z.object({
  name: z.string().trim().min(1),
  key: z.string().trim().optional(),
  model: z.string().trim().optional(),
  imageModel: z.string().trim().optional(),
  baseURL: z.string().trim().url("API URL 格式不正确。"),
  authMode: z.enum(PROVIDER_AUTH_MODES).optional(),
  requestProtocol: z.enum(PROVIDER_REQUEST_PROTOCOLS).optional(),
  isActive: z.boolean().optional(),
  reasoningEnabled: z.boolean().optional(),
  reasoningEffort: z.union([z.enum(REASONING_EFFORTS), z.null()]).optional(),
  concurrencyLimit: z.coerce.number().int().min(0).max(MAX_PROVIDER_CONCURRENCY_LIMIT).optional(),
  requestIntervalMs: z.coerce.number().int().min(0).max(MAX_PROVIDER_REQUEST_INTERVAL_MS).optional(),
});

const customProviderModelsSchema = z.object({
  key: z.string().trim().optional(),
  baseURL: z.string().trim().url("API URL 格式不正确。"),
  authMode: z.enum(PROVIDER_AUTH_MODES).optional(),
  requestProtocol: z.enum(PROVIDER_REQUEST_PROTOCOLS).optional(),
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

function getFallbackModels(currentModel?: string): string[] {
  return Array.from(new Set([currentModel ?? ""].filter(Boolean)));
}

export function registerCustomProviderRoutes(router: Router): void {
  router.post(
    "/custom-providers/models",
    validate({ body: customProviderModelsSchema }),
    async (req, res, next) => {
      try {
        const body = req.body as z.infer<typeof customProviderModelsSchema>;
        if (body.authMode === "x-api-key" && !normalizeOptionalText(body.key)) {
          throw new AppError("x-api-key 鉴权需要填写 API Key。", 400, { uiMessage: { key: "settingsPages:modelManagement.authKeyRequired" } });
        }
        const { models, resolvedBaseURL } = await refreshProviderModels(
          "custom_preview",
          normalizeOptionalText(body.key),
          body.baseURL.trim(),
          body.authMode,
          body.requestProtocol ?? (isLikelyAnthropicBaseUrl(body.baseURL) ? "anthropic" : undefined),
        );
        res.status(200).json({
          success: true,
          data: {
            models,
            resolvedBaseURL,
            defaultModel: models[0] ?? "",
          },
          message: `已获取 ${models.length} 个模型。`,
          uiMessage: { key: "settingsPages:modelManagement.previewModels", params: { count: models.length } },
        } satisfies ApiResponse<{
          models: string[];
          resolvedBaseURL: string;
          defaultModel: string;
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

  router.post(
    "/custom-providers",
    validate({ body: createCustomProviderSchema }),
    async (req, res, next) => {
      try {
        const body = req.body as z.infer<typeof createCustomProviderSchema>;
        const provider = await ensureUniqueCustomProviderId(body.name);
        const apiKey = normalizeOptionalText(body.key);
        let baseURL = body.baseURL.trim();
        const authMode = body.authMode ?? "bearer";
        if (authMode === "x-api-key" && !apiKey) {
          throw new AppError("x-api-key 鉴权需要填写 API Key。", 400, { uiMessage: { key: "settingsPages:modelManagement.authKeyRequired" } });
        }
        let model = normalizeOptionalText(body.model);
        let models = getFallbackModels(model);
        let message = "自定义厂商已创建。";
        let messageKey = "settingsPages:modelManagement.created";

        try {
          const catalog = await refreshProviderModels(
            provider,
            apiKey,
            baseURL,
            authMode,
            body.requestProtocol ?? (isLikelyAnthropicBaseUrl(baseURL) ? "anthropic" : undefined),
          );
          models = catalog.models;
          baseURL = catalog.resolvedBaseURL;
          model = model ?? models[0];
        } catch (error) {
          if (!(error instanceof ModelFetchError)) throw error;
          if (!model) {
            throw new AppError("未能获取模型列表，请检查 API URL，或手动填写一个默认模型。", 400, {
              uiMessage: error.uiMessage ?? { key: "settingsPages:modelManagement.modelFetchHint" },
            });
          }
          message = "自定义厂商已创建，但模型列表刷新失败。可以稍后在厂商卡片中刷新。";
          messageKey = "settingsPages:modelManagement.createdWithoutModels";
        }

        const requestProtocol: ProviderRequestProtocol = body.requestProtocol ?? resolveDefaultProviderProtocol(provider, baseURL);
        const initialReasoningEffort = normalizeOptionalReasoningEffort(body.reasoningEffort);
        const data = await secretStore.createProvider(provider, {
          displayName: body.name.trim(),
          key: apiKey ?? null,
          model: model ?? null,
          baseURL,
          authMode,
          isActive: body.isActive ?? true,
          reasoningEnabled: body.reasoningEnabled ?? false,
          reasoningEffort: initialReasoningEffort,
          hiddenModels: "[]",
          availableModels: serializeModelList(models),
          concurrencyLimit: body.concurrencyLimit ?? 0,
          requestIntervalMs: body.requestIntervalMs ?? 0,
        }) as APIKeyRecordLike;
        await saveProviderRequestProtocol(provider, requestProtocol);
        if (initialReasoningEffort) {
          await saveProviderExplicitReasoningEffort(provider, initialReasoningEffort);
        }
        await reloadProviderSecretCache(provider);
        // New custom providers probe compatibility by default so structured calls
        // can turn reasoning off from the first use. The per-provider switch in
        // the compatibility section can turn this back off.
        await setAutoProbe(provider, true).catch(() => undefined);
        void probeIfEnabled({
          provider,
          model: data.model ?? undefined,
          baseURL: data.baseURL ?? undefined,
          requestProtocol,
        }).catch(() => undefined);
        const imageModel = await saveProviderImageModel(provider, body.imageModel);
        const imageModels = Array.from(new Set([
          ...getImageModelOptions(provider),
          imageModel ?? "",
        ].filter(Boolean)));
        const supportsReasoningEffort = supportsProviderReasoningEffort(
          provider,
          data.baseURL ?? undefined,
          data.model ?? undefined,
          requestProtocol,
        );
        const responseReasoningEffort = supportsReasoningEffort
          ? (isDeepSeekThinkingModeProvider(provider, data.baseURL ?? undefined, data.model ?? undefined)
            ? normalizeReasoningEffort(data.reasoningEffort)
            : normalizeOptionalReasoningEffort(data.reasoningEffort))
          : null;
        res.status(201).json({
          success: true,
          data: {
            provider: data.provider,
            displayName: data.displayName,
            model: data.model,
            imageModel: imageModel ?? null,
            baseURL: data.baseURL,
            authMode: data.authMode as ProviderAuthMode,
            requestProtocol,
            isActive: data.isActive,
            reasoningEnabled: data.reasoningEnabled ?? true,
            reasoningEffort: responseReasoningEffort,
            supportsReasoningEffort,
            hiddenModels: [],
            concurrencyLimit: normalizeProviderLimit(data.concurrencyLimit),
            requestIntervalMs: normalizeProviderLimit(data.requestIntervalMs),
            models,
            imageModels,
            supportsImageGeneration: Boolean(imageModel),
          },
          message,
          uiMessage: { key: messageKey },
        } satisfies ApiResponse<{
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

  router.delete(
    "/custom-providers/:provider",
    validate({ params: providerSchema }),
    async (req, res, next) => {
      try {
        const { provider } = req.params as z.infer<typeof providerSchema>;
        if (isBuiltInProvider(provider)) {
          throw new AppError("内置厂商不能删除。", 400, { uiMessage: { key: "settingsPages:modelManagement.cannotDeleteBuiltin" } });
        }
        const existing = await secretStore.getProvider(provider);
        if (!existing) {
          throw new AppError("没有找到这个自定义厂商。", 404, { uiMessage: { key: "settingsPages:modelManagement.providerMissing" } });
        }
        await assertProviderUnused(provider);
        await deleteEmbeddingConnection(provider);
        await deleteProviderCapabilities(provider);
        await secretStore.deleteProvider(provider);
        await saveProviderImageModel(provider, null);
        await deleteProviderRequestProtocol(provider);
        await deleteProviderExplicitReasoningEffort(provider);
        await reloadProviderSecretCache(provider);
        evictSharedLimiters(provider);
        res.status(200).json({
          success: true,
          message: "自定义厂商已删除。",
          uiMessage: { key: "settingsPages:modelManagement.deleted" },
        } satisfies ApiResponse<null>);
      } catch (error) {
        next(error);
      }
    },
  );
}
