import { Router } from "express";
import { explainModelError } from "@ai-novel/shared/errors";
import { probeIfEnabled } from "../llm/compatibility/probing";
import type { ApiResponse, UiMessage } from "@ai-novel/shared/types/api";
import { isLikelyAnthropicBaseUrl, PROVIDER_AUTH_MODES, REASONING_EFFORTS, type ProviderRequestProtocol } from "@ai-novel/shared/types/llm";
import { MODEL_ROUTE_REQUEST_PROTOCOLS, MODEL_ROUTE_STRUCTURED_RESPONSE_FORMATS } from "@ai-novel/shared/types/novel";
import { z } from "zod";
import { prisma } from "../db/prisma";
import { llmConnectivityService } from "../llm/connectivity";
import {
  getStructuredFallbackAdminSettings,
  getStructuredFallbackSettings,
  saveStructuredFallbackSettings,
} from "../llm/structuredFallbackSettings";
import { getRouteFallbackSettings, saveRouteFallbackSettings } from "../llm/routeFallbackSettings";
import {
  applyModelRoutePreset,
  deleteModelRoutePreset,
  listModelRoutePresets,
  saveModelRoutePreset,
} from "../llm/modelRoutePresets";
import { targetHealthRegistry, MIN_COOLDOWN_MS, MAX_COOLDOWN_MS, MIN_FAILURE_THRESHOLD, MAX_FAILURE_THRESHOLD } from "../llm/targetHealthRegistry";
import { filterHiddenModels, getProviderModels, MODEL_HTML_HINT, parseHiddenModels } from "../llm/modelCatalog";
import {
  listEffectiveModelRoutes,
  listModelRouteConfigs,
  MODEL_ROUTE_TASK_TYPES,
  upsertModelRouteConfig,
  upsertModelRouteConfigs,
  normalizeTaskType,
} from "../llm/modelRouter";
import { buildEffectiveModelConfigSummary, checkModelRouteCompatibility } from "../llm/modelCapabilities";
import { llmProviderSchema } from "../llm/providerSchema";
import { getProviderEnvApiKey, getProviderEnvModel, isBuiltInProvider, PROVIDERS } from "../llm/providers";
import {
  assertProviderBaseUrlKeyGuard,
  loadProviderBaseUrlGuardRecord,
} from "../services/settings/ProviderBaseUrlGuard";
import {
  getProviderRequestProtocol,
  listProviderRequestProtocols,
  resolveEffectiveProviderProtocol,
} from "../services/settings/ProviderProtocolSettingsService";
import { authMiddleware } from "../middleware/auth";
import { AppError } from "../middleware/errorHandler";
import { validate } from "../middleware/validate";
import { getUseProviderDefaultOutputLimit, saveUseProviderDefaultOutputLimit } from "../platform/llm/execution";

const router = Router();

const llmTestSchema = z.object({
  provider: llmProviderSchema,
  apiKey: z.string().trim().optional(),
  model: z.string().trim().optional(),
  baseURL: z.string().trim().url("API URL 格式不正确。").optional(),
  authMode: z.enum(PROVIDER_AUTH_MODES).optional(),
  requestProtocol: z.enum(MODEL_ROUTE_REQUEST_PROTOCOLS).optional(),
  reasoningEffort: z.union([z.enum(REASONING_EFFORTS), z.null()]).optional(),
  probeMode: z.enum(["plain", "structured", "both"]).optional(),
});

const targetHealthCooldownSchema = z.object({
  enabled: z.boolean().optional(),
  failureThreshold: z.number().int().min(MIN_FAILURE_THRESHOLD).max(MAX_FAILURE_THRESHOLD).optional(),
  cooldownMs: z.number().int().min(MIN_COOLDOWN_MS).max(MAX_COOLDOWN_MS).optional(),
});

const structuredFallbackOverrideSchema = z.object({
  enabled: z.boolean(),
  provider: z.string().trim().min(1).optional(),
  model: z.string().trim().min(1).optional(),
  temperature: z.number().min(0).max(2).optional(),
  maxTokens: z.union([z.number().int().positive(), z.null()]).optional(),
  retryCount: z.number().int().min(0).max(3).optional(),
  requestProtocol: z.enum(MODEL_ROUTE_REQUEST_PROTOCOLS).optional(),
  structuredResponseFormat: z.enum(MODEL_ROUTE_STRUCTURED_RESPONSE_FORMATS).optional(),
  reasoningEffort: z.union([z.enum(REASONING_EFFORTS), z.null()]).optional(),
});

const structuredFallbackSchema = z.object({
  enabled: z.boolean().optional(),
  provider: z.string().trim().min(1).optional(),
  model: z.string().trim().min(1).optional(),
  temperature: z.number().min(0).max(2).optional(),
  maxTokens: z.union([z.number().int().positive(), z.null()]).optional(),
  retryCount: z.number().int().min(0).max(3).optional(),
  requestProtocol: z.enum(MODEL_ROUTE_REQUEST_PROTOCOLS).optional(),
  structuredResponseFormat: z.enum(MODEL_ROUTE_STRUCTURED_RESPONSE_FORMATS).optional(),
  reasoningEffort: z.union([z.enum(REASONING_EFFORTS), z.null()]).optional(),
  overrides: z.record(z.string().trim().min(1), z.union([structuredFallbackOverrideSchema, z.null()])).optional(),
  healthCooldown: targetHealthCooldownSchema.optional(),
});

const routeFallbackChainEntrySchema = z.object({
  provider: z.string().trim().min(1),
  model: z.string().trim().min(1),
  temperature: z.union([z.number().min(0).max(2), z.null()]).optional(),
  maxTokens: z.union([z.number().int().positive(), z.null()]).optional(),
  requestProtocol: z.enum(MODEL_ROUTE_REQUEST_PROTOCOLS).optional(),
  structuredResponseFormat: z.enum(MODEL_ROUTE_STRUCTURED_RESPONSE_FORMATS).optional(),
  reasoningEffort: z.union([z.enum(REASONING_EFFORTS), z.null()]).optional(),
});

const routeFallbackSettingsSchema = z.object({
  enabled: z.boolean().optional(),
  healthCooldown: targetHealthCooldownSchema.optional(),
  chains: z.record(z.string().trim().min(1), z.array(routeFallbackChainEntrySchema)).optional(),
});
const outputLimitSettingsSchema = z.object({ useProviderDefaultOutputLimit: z.boolean() });

const modelRoutePreflightSchema = z.object({
  taskType: z.string().trim().min(1),
  provider: llmProviderSchema,
  model: z.string().trim().min(1),
  baseURL: z.string().trim().optional(),
  requestProtocol: z.enum(MODEL_ROUTE_REQUEST_PROTOCOLS).optional(),
  authMode: z.enum(PROVIDER_AUTH_MODES).optional(),
  structuredResponseFormat: z.enum(MODEL_ROUTE_STRUCTURED_RESPONSE_FORMATS).optional(),
  maxTokens: z.union([z.number().int().positive(), z.null()]).optional(),
  temperature: z.union([z.number().min(0).max(2), z.null()]).optional(),
});

router.use(authMiddleware);

router.get("/providers", async (_req, res, next) => {
  try {
    const [keys, protocolMap] = await Promise.all([
      prisma.aPIKey.findMany({ orderBy: [{ createdAt: "asc" }] }),
      listProviderRequestProtocols(),
    ]);
    const keyMap = new Map(keys.map((item) => [item.provider, item]));

    const builtInEntries = await Promise.all(
      Object.entries(PROVIDERS).map(async ([provider, config]) => {
        const keyConfig = keyMap.get(provider);
        const currentModel = keyConfig?.model?.trim()
          || getProviderEnvModel(provider)
          || config.defaultModel;
        const models = filterHiddenModels(await getProviderModels(provider, {
          apiKey: keyConfig?.key ?? getProviderEnvApiKey(provider),
          baseURL: keyConfig?.baseURL ?? undefined,
          requestProtocol: resolveEffectiveProviderProtocol(provider, protocolMap.get(provider), keyConfig?.baseURL ?? undefined),
          fallbackModel: currentModel,
          fallbackModels: [...config.models, currentModel],
        }), parseHiddenModels(keyConfig?.hiddenModels), currentModel);
        return [provider, {
          name: config.name,
          defaultModel: currentModel,
          models,
        }] as const;
      }),
    );

    const customEntries = await Promise.all(
      keys
        .filter((item) => !isBuiltInProvider(item.provider))
        .map(async (item) => {
          const currentModel = item.model?.trim() || "";
          const models = filterHiddenModels(await getProviderModels(item.provider, {
            apiKey: item.key ?? undefined,
            baseURL: item.baseURL ?? undefined,
            authMode: item.authMode === "x-api-key" || item.authMode === "none" ? item.authMode : "bearer",
            requestProtocol: resolveEffectiveProviderProtocol(item.provider, protocolMap.get(item.provider), item.baseURL ?? undefined),
            fallbackModel: currentModel,
            fallbackModels: [currentModel],
          }), parseHiddenModels(item.hiddenModels), currentModel);
          return [item.provider, {
            name: item.displayName?.trim() || item.provider,
            defaultModel: currentModel,
            models,
          }] as const;
        }),
    );

    const data = Object.fromEntries([...builtInEntries, ...customEntries]);
    const response: ApiResponse<typeof data> = {
      success: true,
      data,
      message: "获取模型配置成功。",
    };
    res.status(200).json(response);
  } catch (error) {
    next(error);
  }
});

router.get("/model-routes", async (_req, res, next) => {
  try {
    const [routes, useProviderDefaultOutputLimit] = await Promise.all([listModelRouteConfigs(), getUseProviderDefaultOutputLimit()]);
    const effectiveRoutes = await listEffectiveModelRoutes(routes);
    const data = {
      taskTypes: MODEL_ROUTE_TASK_TYPES,
      routes,
      effectiveRoutes,
      useProviderDefaultOutputLimit,
    };
    res.status(200).json({
      success: true,
      data,
      message: "模型路由配置已加载。",
    } satisfies ApiResponse<typeof data>);
  } catch (error) {
    next(error);
  }
});

router.put("/model-routes/output-limit", validate({ body: outputLimitSettingsSchema }), async (req, res, next) => {
  try {
    const { useProviderDefaultOutputLimit } = req.body as z.infer<typeof outputLimitSettingsSchema>;
    const data = { useProviderDefaultOutputLimit: await saveUseProviderDefaultOutputLimit(useProviderDefaultOutputLimit) };
    res.json({ success: true, data } satisfies ApiResponse<typeof data>);
  } catch (error) {
    next(error);
  }
});

router.get("/model-routes/connectivity", async (_req, res, next) => {
  try {
    const data = await llmConnectivityService.getModelRouteReport();
    res.json({ success: true, data, message: "读取上次模型检测结果。" } satisfies ApiResponse<typeof data>);
  } catch (error) {
    next(error);
  }
});

router.post("/model-routes/connectivity", async (_req, res, next) => {
  try {
    const data = await llmConnectivityService.testModelRoutes();
    res.status(200).json({
      success: true,
      data,
      message: "模型路由连通性检测完成。",
    } satisfies ApiResponse<typeof data>);
  } catch (error) {
    next(error);
  }
});

router.post(
  "/model-routes/preflight",
  validate({ body: modelRoutePreflightSchema }),
  async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof modelRoutePreflightSchema>;
      const providerKey = await prisma.aPIKey.findUnique({
        where: { provider: body.provider },
        select: { baseURL: true, authMode: true, isActive: true },
      });
      const activeProviderKey = providerKey?.isActive !== false ? providerKey : null;
      const effectiveBaseUrl = body.baseURL ?? activeProviderKey?.baseURL ?? undefined;
      const effectiveAuthMode = body.authMode
        ?? (activeProviderKey?.authMode === "x-api-key" || activeProviderKey?.authMode === "none" || activeProviderKey?.authMode === "bearer"
          ? activeProviderKey.authMode
          : undefined);
      const fallbackCfg = await getStructuredFallbackSettings();
      const requiresStructured = body.taskType !== "writer" && body.taskType !== "chat";
      const strictJsonSchema = body.structuredResponseFormat === "json_schema";

      const explicitBaseUrlOverride = Boolean(
        body.baseURL && body.baseURL.trim() !== activeProviderKey?.baseURL?.trim(),
      );
      let effectiveRequestProtocol: ProviderRequestProtocol;
      if (body.requestProtocol && body.requestProtocol !== "auto") {
        effectiveRequestProtocol = body.requestProtocol;
      } else if (
        explicitBaseUrlOverride
        && isLikelyAnthropicBaseUrl(effectiveBaseUrl)
        && !isLikelyAnthropicBaseUrl(activeProviderKey?.baseURL)
      ) {
        effectiveRequestProtocol = "anthropic";
      } else {
        effectiveRequestProtocol = await getProviderRequestProtocol(body.provider, effectiveBaseUrl);
      }
      const compatibility = checkModelRouteCompatibility({
        provider: body.provider,
        model: body.model,
        baseURL: effectiveBaseUrl,
        requestProtocol: effectiveRequestProtocol,
        requirements: {
          structuredOutput: requiresStructured,
          strictJsonSchema,
          streaming: body.taskType === "writer" || body.taskType === "chat",
        },
      });
      const effectiveSummary = buildEffectiveModelConfigSummary({
        taskType: body.taskType,
        provider: body.provider,
        model: body.model,
        baseURL: effectiveBaseUrl,
        requestProtocol: effectiveRequestProtocol,
        authMode: effectiveAuthMode,
        routeMaxTokens: body.maxTokens ?? null,
        temperature: body.temperature ?? null,
        fallbackEnabled: Boolean(fallbackCfg?.enabled),
        fallbackTarget: fallbackCfg?.enabled && fallbackCfg.provider && fallbackCfg.model
          ? { provider: fallbackCfg.provider, model: fallbackCfg.model }
          : null,
      });

      const data = { compatibility, effectiveSummary };
      res.status(200).json({
        success: true,
        data,
        message: "模型路由能力预检完成。",
      } satisfies ApiResponse<typeof data>);
    } catch (error) {
      next(error);
    }
  },
);

router.get("/model-routes/fallback", async (_req, res, next) => {
  try {
    const settings = await getRouteFallbackSettings();
    const data = {
      ...settings,
      coolingDownTargets: targetHealthRegistry.listCoolingDown(),
    };
    res.status(200).json({
      success: true,
      data,
      message: "模型路由降级链配置已加载。",
    } satisfies ApiResponse<typeof data>);
  } catch (error) {
    next(error);
  }
});

router.put(
  "/model-routes/fallback",
  validate({ body: routeFallbackSettingsSchema }),
  async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof routeFallbackSettingsSchema>;
      const settings = await saveRouteFallbackSettings({
        ...(body.enabled !== undefined ? { enabled: body.enabled } : {}),
        ...(body.healthCooldown !== undefined ? { healthCooldown: body.healthCooldown } : {}),
        ...(body.chains !== undefined ? { chains: body.chains } : {}),
      });
      const data = {
        ...settings,
        coolingDownTargets: targetHealthRegistry.listCoolingDown(),
      };
      res.status(200).json({
        success: true,
        data,
        message: "模型路由降级链配置已更新。",
      } satisfies ApiResponse<typeof data>);
    } catch (error) {
      next(error);
    }
  },
);

router.get("/structured-fallback", async (_req, res, next) => {
  try {
    const data = await getStructuredFallbackAdminSettings();
    res.status(200).json({
      success: true,
      data,
      message: "结构化备用模型配置已加载。",
    } satisfies ApiResponse<typeof data>);
  } catch (error) {
    next(error);
  }
});

router.put(
  "/structured-fallback",
  validate({ body: structuredFallbackSchema }),
  async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof structuredFallbackSchema>;
      if ((body.enabled ?? false) && (!body.provider || !body.model)) {
        throw new AppError("启用结构化备用模型时，provider 和 model 不能为空。", 400, { uiMessage: { key: "serviceErrors:chooseBothAProviderAndAModelForTheStructured" } });
      }
      await saveStructuredFallbackSettings(body);
      const data = await getStructuredFallbackAdminSettings();
      res.status(200).json({
        success: true,
        data,
        message: "结构化备用模型配置已更新。",
      } satisfies ApiResponse<typeof data>);
    } catch (error) {
      next(error);
    }
  },
);

const modelRouteUpsertSchema = z.object({
  taskType: z.string().trim().min(1).refine((value) => normalizeTaskType(value) !== "default", {
    message: `INVALID_TASK_TYPE。支持的 taskType：${MODEL_ROUTE_TASK_TYPES.join(", ")}`,
  }),
  provider: z.string().trim().min(1),
  model: z.string().trim().min(1),
  temperature: z.number().min(0).max(2).optional(),
  maxTokens: z.union([z.number().int().positive(), z.null()]).optional(),
  requestProtocol: z.enum(MODEL_ROUTE_REQUEST_PROTOCOLS).optional(),
  structuredResponseFormat: z.enum(["auto", "json_schema", "json_object", "tool_calling", "prompt_json"]).optional(),
  reasoningEffort: z.union([z.enum(REASONING_EFFORTS), z.null()]).optional(),
});
const modelRouteBatchSchema = z.object({ routes: z.array(modelRouteUpsertSchema).min(1) });

router.put(
  "/model-routes",
  validate({ body: modelRouteUpsertSchema }),
  async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof modelRouteUpsertSchema>;
      await upsertModelRouteConfig(body.taskType, {
        provider: body.provider,
        model: body.model,
        temperature: body.temperature,
        maxTokens: body.maxTokens ?? null,
        requestProtocol: body.requestProtocol,
        structuredResponseFormat: body.structuredResponseFormat,
        reasoningEffort: body.reasoningEffort,
      });
      void probeIfEnabled({ provider: body.provider, model: body.model, requestProtocol: body.requestProtocol }).catch(() => undefined);
      res.status(200).json({
        success: true,
        message: "模型路由已更新。",
      } satisfies ApiResponse<null>);
    } catch (error) {
      next(error);
    }
  },
);

router.put(
  "/model-routes/batch",
  validate({ body: modelRouteBatchSchema }),
  async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof modelRouteBatchSchema>;
      await upsertModelRouteConfigs(body.routes.map(({ taskType, ...data }) => ({ taskType, data })));
      const probed = new Set<string>();
      for (const route of body.routes) {
        const key = `${route.provider}\0${route.model}\0${route.requestProtocol ?? ""}`;
        if (probed.has(key)) continue;
        probed.add(key);
        void probeIfEnabled({ provider: route.provider, model: route.model, requestProtocol: route.requestProtocol }).catch(() => undefined);
      }
      res.status(200).json({ success: true, message: "模型路由已更新。" } satisfies ApiResponse<null>);
    } catch (error) {
      next(error);
    }
  },
);

const modelRoutePresetStructuredFallbackSchema = z.object({
  enabled: z.boolean(),
  provider: z.string().trim().min(1),
  model: z.string().trim().min(1),
  temperature: z.number().min(0).max(2),
  maxTokens: z.union([z.number().int().positive(), z.null()]),
  retryCount: z.number().int().min(0).max(3),
  requestProtocol: z.enum(MODEL_ROUTE_REQUEST_PROTOCOLS),
  structuredResponseFormat: z.enum(MODEL_ROUTE_STRUCTURED_RESPONSE_FORMATS),
  reasoningEffort: z.union([z.enum(REASONING_EFFORTS), z.null()]),
});

const saveModelRoutePresetSchema = z.object({
  id: z.string().trim().min(1).max(80).optional(),
  name: z.string().trim().min(1, "方案名称不能为空。").max(60, "方案名称不能超过 60 个字符。"),
  description: z.string().trim().max(200).optional(),
  routes: z.array(modelRouteUpsertSchema).min(1),
  structuredFallback: modelRoutePresetStructuredFallbackSchema.nullable().optional(),
  useProviderDefaultOutputLimit: z.boolean().optional(),
});

const applyModelRoutePresetSchema = z.object({
  includeStructuredFallback: z.boolean().optional(),
});

router.get("/model-routes/presets", async (_req, res, next) => {
  try {
    const data = await listModelRoutePresets();
    res.status(200).json({
      success: true,
      data,
      message: "模型路由方案列表已加载。",
    } satisfies ApiResponse<typeof data>);
  } catch (error) {
    next(error);
  }
});

router.post(
  "/model-routes/presets",
  validate({ body: saveModelRoutePresetSchema }),
  async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof saveModelRoutePresetSchema>;
      const data = await saveModelRoutePreset(body);
      res.status(200).json({
        success: true,
        data,
        message: "模型路由方案已保存。",
      } satisfies ApiResponse<typeof data>);
    } catch (error) {
      next(error);
    }
  },
);

router.post(
  "/model-routes/presets/:id/apply",
  validate({ body: applyModelRoutePresetSchema }),
  async (req, res, next) => {
    try {
      const id = String(req.params.id ?? "").trim();
      const body = req.body as z.infer<typeof applyModelRoutePresetSchema>;
      const data = await applyModelRoutePreset(id, {
        includeStructuredFallback: body.includeStructuredFallback,
      });
      const probed = new Set<string>();
      for (const route of data.preset.routes) {
        const key = `${route.provider}\0${route.model}\0${route.requestProtocol}`;
        if (probed.has(key)) continue;
        probed.add(key);
        void probeIfEnabled({
          provider: route.provider,
          model: route.model,
          requestProtocol: route.requestProtocol,
        }).catch(() => undefined);
      }
      res.status(200).json({
        success: true,
        data,
        message: "模型路由方案已应用。",
      } satisfies ApiResponse<typeof data>);
    } catch (error) {
      next(error);
    }
  },
);

router.delete("/model-routes/presets/:id", async (req, res, next) => {
  try {
    const id = String(req.params.id ?? "").trim();
    const deleted = await deleteModelRoutePreset(id);
    res.status(200).json({
      success: true,
      data: { deleted },
      message: deleted ? "模型路由方案已删除。" : "未找到对应的模型路由方案。",
    } satisfies ApiResponse<{ deleted: boolean }>);
  } catch (error) {
    next(error);
  }
});

// A connection test can generate billable output. Suggest the corrected path
// on failure, but never replay a generation just to discover the base URL.
type ConnectionHint = { message: string; uiMessage: UiMessage };

function connectionError(hint: ConnectionHint): AppError {
  return new AppError(hint.message, 400, { uiMessage: hint.uiMessage });
}

function customConnectionHint(error: unknown, baseURL?: string): ConnectionHint | undefined {
  const message = error instanceof Error ? error.message : String(error ?? "");
  if (/<(?:!doctype|html)|unexpected token ['"]?</i.test(message)) {
    return { message: MODEL_HTML_HINT, uiMessage: { key: "serviceErrors:modelEndpointHtml" } };
  }
  // The streaming SDK can consume HTML as an empty event stream. This is
  // also possible with a valid endpoint, so keep the original diagnosis.
  const root = baseURL && URL.canParse(baseURL) && new URL(baseURL).pathname === "/";
  if (root && /空正文/.test(message)) {
    return {
      message: "模型未返回正文。如果填写的是服务根地址，请确认是否需要补上 /v1。",
      uiMessage: { key: "serviceErrors:modelConnectionEmptyRoot" },
    };
  }
  if (root && /\b404\b/.test(message)) {
    return {
      message: "模型或接口路径不存在（404），请检查模型名称和 API 地址是否缺少 /v1 路径。",
      uiMessage: { key: "serviceErrors:modelConnectionNotFound" },
    };
  }
  if (error instanceof SyntaxError || /not valid JSON/i.test(message)) {
    return {
      message: "模型服务未返回有效的 JSON 数据，请检查 API 地址和请求协议。",
      uiMessage: { key: "serviceErrors:modelConnectionInvalidJson" },
    };
  }
  if (error instanceof Error && ["AbortError", "TimeoutError"].includes(error.name)) {
    return {
      message: "连接测试超时，请检查网络和厂商服务状态。",
      uiMessage: { key: "serviceErrors:modelConnectionTimeout" },
    };
  }
  if (/fetch failed|ECONNREFUSED/i.test(message)) {
    return {
      message: "无法连接模型服务，请检查网络、代理和 API 地址。",
      uiMessage: { key: "serviceErrors:modelConnectionNetwork" },
    };
  }
  return undefined;
}

const CONNECTIVITY_DIAGNOSTIC_KEYS = new Set([
  "serviceErrors:connectivityResponsesOnAnthropicUrl",
  "serviceErrors:connectivityResponsesUnsupported",
  "serviceErrors:connectivityReasoningEffortUnsupported",
]);

router.post(
  "/test",
  validate({ body: llmTestSchema }),
  async (req, res, next) => {
    try {
      const { provider, apiKey, model, baseURL, authMode, requestProtocol, reasoningEffort, probeMode } = req.body as z.infer<typeof llmTestSchema>;
      if (baseURL !== undefined) {
        const guardRecord = await loadProviderBaseUrlGuardRecord(provider);
        assertProviderBaseUrlKeyGuard({
          provider,
          record: guardRecord,
          requestedBaseURL: baseURL,
          providedKey: apiKey,
          includeInactiveStoredKey: false,
        });
      }
      const result = await llmConnectivityService.testConnection({
        provider,
        apiKey,
        model,
        baseURL,
        authMode,
        requestProtocol,
        reasoningEffort,
        probeMode,
      });
      const shouldFail =
        probeMode === "structured"
          ? result.structured?.ok === false
          : probeMode === "plain"
            ? result.plain?.ok === false
            : result.plain?.ok === false && result.structured?.ok === false;
      if (shouldFail) {
        const failingProbe = probeMode === "structured"
          ? result.structured
          : probeMode === "plain"
            ? result.plain
            : result;
        const failingError = failingProbe?.error ?? result.error;
        const failingUiMessage = failingProbe?.errorUiMessage ?? result.errorUiMessage ?? null;
        const hasConnectivityDiagnosticHint = Boolean(
          failingUiMessage && CONNECTIVITY_DIAGNOSTIC_KEYS.has(failingUiMessage.key),
        );
        if (hasConnectivityDiagnosticHint && failingUiMessage) {
          next(new AppError(failingError ?? "模型连通性测试失败。", 400, { uiMessage: failingUiMessage }));
          return;
        }
        const hint = !isBuiltInProvider(provider) ? customConnectionHint(failingError, baseURL) : undefined;
        if (hint) throw connectionError(hint);
        if (failingUiMessage) {
          next(new AppError(failingError ?? "模型连通性测试失败。", 400, { uiMessage: failingUiMessage }));
          return;
        }
        if (/API Key|未配置/.test(failingError ?? "")) {
          next(new AppError(failingError ?? "未配置可用的模型连接。", 400, failingError != null ? undefined : { uiMessage: { key: "serviceErrors:noModelConnection" } }));
          return;
        }
        next(new AppError(failingError ?? "模型连通性测试失败。", 400, failingError != null ? undefined : { uiMessage: { key: "serviceErrors:connectionTestFailed" } }));
        return;
      }
      const response: ApiResponse<{
        success: boolean;
        model: string;
        latency: number | null;
        requestProtocol: typeof result.requestProtocol;
        testedProtocol: typeof result.testedProtocol;
        recommendedProtocol: typeof result.recommendedProtocol;
        protocolMismatch: boolean;
        configuredProtocolError: string | null;
        plain: typeof result.plain;
        structured: typeof result.structured;
      }> = {
        success: true,
        data: {
          success: result.ok || result.structured?.ok === true,
          model: result.model,
          latency: result.latency,
          requestProtocol: result.requestProtocol,
          testedProtocol: result.testedProtocol,
          recommendedProtocol: result.recommendedProtocol,
          protocolMismatch: result.protocolMismatch,
          configuredProtocolError: result.configuredProtocolError,
          plain: result.plain,
          structured: result.structured,
        },
        message: "模型连通性与结构化兼容性测试已完成。",
      };
      res.status(200).json(response);
    } catch (error) {
      let hint: ConnectionHint | undefined;
      if (!(error instanceof AppError) && !isBuiltInProvider(req.body.provider)) {
        hint = customConnectionHint(error, req.body.baseURL);
        if (!hint) {
          const explanation = explainModelError(error);
          if (explanation) {
            hint = {
              message: `${explanation.title}。${explanation.description}`,
              uiMessage: explanation.uiMessage,
            };
          }
        }
      }
      next(hint ? connectionError(hint) : error);
    }
  },
);

export default router;
