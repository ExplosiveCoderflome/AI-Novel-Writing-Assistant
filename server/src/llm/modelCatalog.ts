import type { LLMProvider, ProviderAuthMode, ProviderRequestProtocol } from "@ai-novel/shared/types/llm";
import type { UiMessage } from "@ai-novel/shared/types/api";
import { modelFetch } from "../services/settings/modelProxy";
import {
  isBuiltInProvider,
  providerRequiresApiKey,
  PROVIDERS,
  resolveProviderBaseUrl,
} from "./providers";

interface ModelCacheItem {
  models: string[];
  cachedAt: number;
}

interface GetProviderModelsOptions {
  apiKey?: string;
  baseURL?: string;
  authMode?: ProviderAuthMode;
  requestProtocol?: ProviderRequestProtocol;
  forceRefresh?: boolean;
  isolated?: boolean;
  allowAnonymous?: boolean;
  fallbackModel?: string;
  fallbackModels?: string[];
  includeBuiltInFallback?: boolean;
}

const MODEL_CACHE_TTL_MS = 30 * 60 * 1000;
const modelCache = new Map<string, ModelCacheItem>();

function uniqueModels(models: string[]): string[] {
  return Array.from(new Set(models.map((item) => item.trim()).filter(Boolean)));
}

export function parseModelList(value: string | null | undefined): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed)
      ? uniqueModels(parsed.filter((item): item is string => typeof item === "string")).slice(0, 200)
      : [];
  } catch {
    return [];
  }
}

export function parseHiddenModels(value: string | null | undefined): string[] {
  return parseModelList(value);
}

export function serializeHiddenModels(models: string[]): string {
  return JSON.stringify(uniqueModels(models).slice(0, 200));
}

export function serializeModelList(models: string[]): string {
  return JSON.stringify(uniqueModels(models).slice(0, 200));
}

export function filterHiddenModels(
  models: string[],
  hiddenModels: string[],
  currentModel?: string,
): string[] {
  const hidden = new Set(hiddenModels);
  const current = currentModel?.trim();
  return uniqueModels(models).filter((model) => model === current || !hidden.has(model));
}

function getFallbackModels(provider: LLMProvider, options: GetProviderModelsOptions = {}): string[] {
  const builtInModels = options.includeBuiltInFallback === false
    ? []
    : isBuiltInProvider(provider) ? PROVIDERS[provider].models : [];
  return uniqueModels([
    ...builtInModels,
    ...(options.fallbackModels ?? []),
    options.fallbackModel ?? "",
  ]);
}

function getCacheKey(provider: LLMProvider, baseURL?: string): string {
  const resolvedBaseURL = resolveProviderBaseUrl(provider, baseURL, baseURL) ?? "";
  return `${provider}::${resolvedBaseURL}`;
}

function getCachedModels(provider: LLMProvider, baseURL?: string): string[] | undefined {
  const cacheKey = getCacheKey(provider, baseURL);
  const item = modelCache.get(cacheKey);
  if (!item) {
    return undefined;
  }
  const expired = Date.now() - item.cachedAt > MODEL_CACHE_TTL_MS;
  if (expired) {
    modelCache.delete(cacheKey);
    return undefined;
  }
  return item.models;
}

function setCachedModels(provider: LLMProvider, models: string[], baseURL?: string): string[] {
  const normalized = uniqueModels(models);
  modelCache.set(getCacheKey(provider, baseURL), {
    models: normalized,
    cachedAt: Date.now(),
  });
  return normalized;
}

function parseModelIds(payload: unknown): string[] {
  if (!payload || typeof payload !== "object") {
    return [];
  }
  const data = (payload as { data?: unknown; models?: unknown }).data ?? (payload as { models?: unknown }).models;
  if (!Array.isArray(data)) {
    return [];
  }
  return data
    .map((item) => {
      if (!item || typeof item !== "object") {
        return "";
      }
      const candidate = (item as { id?: unknown; model?: unknown; name?: unknown }).id
        ?? (item as { model?: unknown }).model
        ?? (item as { name?: unknown }).name;
      return typeof candidate === "string" ? candidate : "";
    })
    .filter(Boolean);
}

export class ModelFetchError extends Error {
  constructor(
    message: string,
    readonly kind: "path" | "network" | "other" = "other",
    readonly uiMessage?: UiMessage,
  ) {
    super(message);
    this.name = "ModelFetchError";
  }
}

export const MODEL_HTML_HINT = "目标地址返回了网页内容而非 JSON 数据，请检查 API 地址是否缺少 /v1 路径。";

function modelHttpError(status: number): ModelFetchError {
  // Never include the untrusted body: even an auth error can echo credentials.
  const prefix = `获取模型列表失败（HTTP ${status}）。`;
  if (status === 401 || status === 403) {
    return new ModelFetchError(prefix + "鉴权失败，请检查 API Key 和访问权限。", "other", {
      key: "serviceErrors:modelEndpointAuth", params: { status },
    });
  }
  if (status === 404 || status === 405) {
    const reason = status === 404 ? "模型列表路径不存在" : "该路径不支持获取模型列表";
    return new ModelFetchError(prefix + reason + "，请检查 API 地址。", "path", {
      key: status === 404 ? "serviceErrors:modelEndpointNotFound" : "serviceErrors:modelEndpointMethodNotAllowed",
      params: { status },
    });
  }
  if (status === 408 || status === 504) {
    return new ModelFetchError(prefix + "请求超时，请稍后重试。", "other", {
      key: "serviceErrors:modelEndpointHttpTimeout", params: { status },
    });
  }
  if (status === 429) {
    return new ModelFetchError(prefix + "请求过于频繁，请稍后重试。", "other", {
      key: "serviceErrors:modelEndpointRateLimited", params: { status },
    });
  }
  return new ModelFetchError(prefix + "请检查厂商服务状态和 API 地址。", "other", {
    key: "serviceErrors:modelEndpointServiceError", params: { status },
  });
}

function emptyModelListError(): ModelFetchError {
  return new ModelFetchError("模型列表为空。", "path", { key: "serviceErrors:modelEndpointEmptyList" });
}

async function fetchJson(url: string, init: RequestInit): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await modelFetch(url, { ...init, signal: controller.signal });
    const rawText = await response.text();
    if (!response.ok) throw modelHttpError(response.status);
    if (rawText.trimStart().startsWith("<")) throw new ModelFetchError(MODEL_HTML_HINT, "path", { key: "serviceErrors:modelEndpointHtml" });
    try {
      return JSON.parse(rawText);
    } catch {
      throw new ModelFetchError("目标地址未返回有效的 JSON 数据，请检查 API 地址。", "path", {
        key: "serviceErrors:modelEndpointInvalidJson",
      });
    }
  } catch (error) {
    if (error instanceof ModelFetchError) throw error;
    if (controller.signal.aborted || (error instanceof Error && ["AbortError", "TimeoutError"].includes(error.name))) {
      throw new ModelFetchError("获取模型列表超时，请检查网络和厂商服务状态。", "network", {
        key: "serviceErrors:modelEndpointRequestTimeout",
      });
    }
    throw new ModelFetchError("无法连接模型服务，请检查网络、代理和 API 地址。", "network", {
      key: "serviceErrors:modelEndpointNetwork",
    });
  } finally {
    clearTimeout(timer);
  }
}

export function buildProviderModelHeaders(
  provider: LLMProvider,
  apiKey?: string,
  authMode: ProviderAuthMode = "bearer",
  protocol?: ProviderRequestProtocol,
): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/json",
  };

  if (!apiKey) {
    return headers;
  }

  if (provider === "anthropic") {
    headers["x-api-key"] = apiKey;
    headers["anthropic-version"] = process.env.ANTHROPIC_VERSION ?? "2023-06-01";
    return headers;
  }

  if (protocol === "anthropic") {
    headers["anthropic-version"] = process.env.ANTHROPIC_VERSION ?? "2023-06-01";
  }

  if (!isBuiltInProvider(provider) && authMode === "none") {
    return headers;
  }

  if (!isBuiltInProvider(provider) && authMode === "x-api-key") {
    headers["x-api-key"] = apiKey;
    return headers;
  }

  headers.Authorization = `Bearer ${apiKey}`;
  return headers;
}

export function resolveModelsEndpoint(baseURL: string): string {
  const endpoint = new URL(baseURL);
  const normalizedPath = endpoint.pathname.replace(/\/+$/, "");
  endpoint.pathname = normalizedPath.endsWith("/models")
    ? normalizedPath
    : `${normalizedPath}/models`;
  return endpoint.toString();
}

async function fetchOllamaModels(baseURL: string): Promise<string[]> {
  const nativeBaseURL = baseURL.endsWith("/v1") ? baseURL.slice(0, -3) : baseURL;

  try {
    const payload = await fetchJson(`${nativeBaseURL}/api/tags`, {
      method: "GET",
      headers: {
        Accept: "application/json",
      },
    });
    const models = uniqueModels(parseModelIds(payload));
    if (models.length > 0) {
      return models;
    }
  } catch {
    // Fall back to the OpenAI-compatible models endpoint.
  }

  const payload = await fetchJson(resolveModelsEndpoint(baseURL), {
    method: "GET",
    headers: {
      Accept: "application/json",
    },
  });
  const models = uniqueModels(parseModelIds(payload));
  if (models.length === 0) {
    throw emptyModelListError();
  }
  return models;
}

async function fetchProviderModels(
  provider: LLMProvider,
  apiKey?: string,
  customBaseURL?: string,
  authMode?: ProviderAuthMode,
  protocol?: ProviderRequestProtocol,
): Promise<string[]> {
  const baseURL = resolveProviderBaseUrl(provider, customBaseURL, customBaseURL);
  if (!baseURL) {
    throw new ModelFetchError("未配置可用的 API URL。", "other", { key: "serviceErrors:modelEndpointMissingUrl" });
  }
  if (provider === "ollama") {
    return fetchOllamaModels(baseURL);
  }

  const payload = await fetchJson(resolveModelsEndpoint(baseURL), {
    method: "GET",
    headers: buildProviderModelHeaders(provider, apiKey, authMode, protocol),
  });

  const models = uniqueModels(parseModelIds(payload));
  if (models.length === 0) {
    throw emptyModelListError();
  }
  return models;
}

export async function getProviderModels(
  provider: LLMProvider,
  options: GetProviderModelsOptions = {},
): Promise<string[]> {
  const fallback = getFallbackModels(provider, options);
  if (!options.isolated && !options.forceRefresh) {
    const cached = getCachedModels(provider, options.baseURL);
    if (cached && cached.length > 0) {
      return cached;
    }
  }

  const normalizedApiKey = options.apiKey?.trim();
  const allowAnonymous = options.allowAnonymous ?? !providerRequiresApiKey(provider);
  const canFetchRemotely = normalizedApiKey || allowAnonymous;
  if (!canFetchRemotely) {
    return fallback;
  }

  try {
    const models = await fetchProviderModels(provider, normalizedApiKey, options.baseURL, options.authMode, options.requestProtocol);
    if (options.isolated) return models;
    return models.length > 0 ? setCachedModels(provider, models, options.baseURL) : fallback;
  } catch {
    if (options.isolated) return fallback;
    const cached = getCachedModels(provider, options.baseURL);
    if (cached && cached.length > 0) {
      return cached;
    }
    return fallback;
  }
}

const MODEL_ENDPOINT_RETRY_KEYS: Record<string, string> = {
  "serviceErrors:modelEndpointAuth": "serviceErrors:modelEndpointRetryAuth",
  "serviceErrors:modelEndpointHtml": "serviceErrors:modelEndpointRetryHtml",
  "serviceErrors:modelEndpointNotFound": "serviceErrors:modelEndpointRetryNotFound",
  "serviceErrors:modelEndpointMethodNotAllowed": "serviceErrors:modelEndpointRetryMethodNotAllowed",
  "serviceErrors:modelEndpointHttpTimeout": "serviceErrors:modelEndpointRetryHttpTimeout",
  "serviceErrors:modelEndpointRateLimited": "serviceErrors:modelEndpointRetryRateLimited",
  "serviceErrors:modelEndpointServiceError": "serviceErrors:modelEndpointRetryServiceError",
  "serviceErrors:modelEndpointInvalidJson": "serviceErrors:modelEndpointRetryInvalidJson",
  "serviceErrors:modelEndpointRequestTimeout": "serviceErrors:modelEndpointRetryRequestTimeout",
  "serviceErrors:modelEndpointNetwork": "serviceErrors:modelEndpointRetryNetwork",
  "serviceErrors:modelEndpointEmptyList": "serviceErrors:modelEndpointRetryEmptyList",
};

function toRetryUiMessage(second: ModelFetchError): UiMessage {
  const retryKey = second.uiMessage?.key
    ? MODEL_ENDPOINT_RETRY_KEYS[second.uiMessage.key]
    : undefined;
  if (retryKey) {
    return { key: retryKey, params: second.uiMessage?.params };
  }
  return { key: "serviceErrors:modelEndpointRetryFailed" };
}

export async function refreshProviderModels(
  provider: LLMProvider,
  apiKey?: string,
  baseURL?: string,
  authMode?: ProviderAuthMode,
  protocol: ProviderRequestProtocol = "openai_compatible",
): Promise<{ models: string[]; resolvedBaseURL: string }> {
  const original = resolveProviderBaseUrl(provider, baseURL, baseURL);
  if (!original) {
    throw new ModelFetchError("未配置可用的 API URL。", "other", { key: "serviceErrors:modelEndpointMissingUrl" });
  }
  if (!URL.canParse(original)) {
    throw new ModelFetchError("请检查 API 地址格式。", "other", { key: "serviceErrors:modelEndpointUrlInvalid" });
  }
  const endpoint = new URL(original);
  if (!["http:", "https:"].includes(endpoint.protocol) || endpoint.username || endpoint.password) {
    throw new ModelFetchError("请使用不含账号密码的 HTTP 或 HTTPS 地址。", "other", {
      key: "serviceErrors:modelEndpointUrlCredentials",
    });
  }
  const attempt = async (resolvedBaseURL: string) => {
    const models = await fetchProviderModels(provider, apiKey?.trim(), resolvedBaseURL, authMode, protocol);
    return { models: setCachedModels(provider, models, resolvedBaseURL), resolvedBaseURL };
  };

  try {
    return await attempt(original);
  } catch (first) {
    const path = endpoint.pathname.replace(/\/+$/, "");
    if (!(first instanceof ModelFetchError) || first.kind !== "path" || isBuiltInProvider(provider)
      || protocol === "anthropic" || /\/(?:v1|models)$/i.test(path)) {
      throw first;
    }
    endpoint.pathname = path + "/v1";
    try {
      return await attempt(endpoint.toString());
    } catch (second) {
      if (!(second instanceof ModelFetchError)) throw second;
      throw new ModelFetchError(
        `原地址：${first.message} 已尝试补全 /v1 路径：${second.message}`,
        "other",
        toRetryUiMessage(second),
      );
    }
  }
}
