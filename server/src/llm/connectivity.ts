import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { explainModelError, formatModelError } from "@ai-novel/shared/errors";
import type { UiMessage } from "@ai-novel/shared/types/api";
import { z } from "zod";
import { prisma } from "../db/prisma";
import { AppError, publicErrorMessage } from "../middleware/errorHandler";
import {
  isLikelyAnthropicBaseUrl,
  isOpenAiOnlyOfficialBaseUrl,
  type LLMProvider,
  type ProviderAuthMode,
  type ProviderRequestProtocol,
  type ReasoningEffort,
} from "@ai-novel/shared/types/llm";
export { isLikelyAnthropicBaseUrl };
import type {
  ModelRouteRequestProtocol,
  ModelRouteStructuredResponseFormat,
  ModelRouteTaskType,
} from "@ai-novel/shared/types/novel";
import { getLLM, resolveLLMClientOptions } from "./factory";
import {
  MODEL_ROUTE_TASK_TYPES,
  resolveModel,
  toStructuredOutputStrategy,
} from "./modelRouter";
import { invokeStructuredLlmDetailed, summarizeStructuredOutputFailure } from "./structuredInvoke";
import { ReasoningStreamCollector, ThinkTagStreamFilter } from "./reasoning";
import { describeOllamaConnectionError } from "../platform/llm/diagnostics/ollamaConnection";
import { withRequiredLlmOutputLimit } from "../platform/llm/execution";
import { getProviderRequestProtocol } from "../services/settings/ProviderProtocolSettingsService";
import { toText } from "../platform/llm/textUtils";
import {
  resolveStructuredOutputProfile,
  selectStructuredOutputStrategy,
  structuredStrategySequence,
  type StructuredOutputStrategy,
} from "./structuredOutput";

export type ConnectivityProbeMode = "plain" | "structured" | "both";

// Plain connectivity only needs a short visible reply, but thinking models can
// spend a tiny budget on reasoning and return an empty body. 512 matches the
// compatibility probe: enough for "ok" after thinking, still cheap.
const PLAIN_CONNECTIVITY_MAX_TOKENS = 512;

const STRUCTURED_PROBE_SCHEMA = z.object({
  status: z.literal("ok"),
});

export interface ConnectivityProbeStatus {
  ok: boolean;
  latency: number | null;
  error: string | null;
  errorUiMessage?: UiMessage | null;
  requestProtocol: ModelRouteRequestProtocol | null;
}

export interface StructuredConnectivityProbeStatus extends ConnectivityProbeStatus {
  strategy: string | null;
  reasoningForcedOff: boolean;
  fallbackAvailable: boolean;
  fallbackUsed: boolean;
  errorCategory: string | null;
  nativeJsonObject: boolean;
  nativeJsonSchema: boolean;
  profileFamily: string | null;
}

export interface LLMConnectivityStatus extends ConnectivityProbeStatus {
  provider: LLMProvider;
  model: string;
  testedProtocol: ModelRouteRequestProtocol | null;
  recommendedProtocol: ProviderRequestProtocol | null;
  protocolMismatch: boolean;
  configuredProtocolError: string | null;
  plain: ConnectivityProbeStatus | null;
  structured: StructuredConnectivityProbeStatus | null;
}

export interface ModelRouteConnectivityStatus extends LLMConnectivityStatus {
  testedProtocol: ModelRouteRequestProtocol;
  testedFormat: ModelRouteStructuredResponseFormat;
  testedReasoningEffort: ReasoningEffort | null;
  recommendation: { requestProtocol: ModelRouteRequestProtocol; structuredResponseFormat: ModelRouteStructuredResponseFormat } | null;
  taskType: ModelRouteTaskType;
}

export interface ConnectivityDiagnosticHint {
  message: string;
  uiMessage: UiMessage;
}

export function resolveConnectivityDiagnosticHint(
  error: unknown,
  requestProtocol?: ModelRouteRequestProtocol | null,
  reasoningEffort?: ReasoningEffort | null,
  baseURL?: string | null,
  provider?: LLMProvider | null,
  model?: string | null,
): ConnectivityDiagnosticHint | null {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  const directStatus = typeof error === "object" && error !== null && "status" in error
    ? Number((error as { status?: unknown }).status)
    : null;
  const status = Number.isFinite(directStatus) && directStatus !== null
    ? directStatus
    : explainModelError(error)?.httpStatus ?? null;
  const lower = raw.toLowerCase();

  if (
    requestProtocol === "openai_responses"
    && (
      status === 404
      || /404\b|not found|unknown url|\/responses\b.*not supported|invalid url/i.test(lower)
    )
  ) {
    if (isLikelyAnthropicBaseUrl(baseURL)) {
      return {
        message: "当前接口地址看起来是 Anthropic 兼容路径，不支持 Responses API（/v1/responses）。建议将请求协议切换为「Anthropic 兼容（/v1/messages）」。",
        uiMessage: { key: "serviceErrors:connectivityResponsesOnAnthropicUrl" },
      };
    }
    return {
      message: "当前接口地址似乎不支持 Responses API（/v1/responses）。建议将请求协议切回「OpenAI 兼容（Chat Completions）」，或确认基础地址填写到 /v1。",
      uiMessage: { key: "serviceErrors:connectivityResponsesUnsupported" },
    };
  }

  const isExplicitModelNotFound = /model_not_found|resource_not_found_error|model.*(?:not found|does not exist)|not found.*model/i.test(lower)
    || (/not_found_error/i.test(lower) && /"message"\s*:\s*"model\s*:|\bmodel\s*:\s*[a-z0-9._-]+/i.test(lower));
  if (
    isExplicitModelNotFound
    || (status === 404 && requestProtocol === "openai_compatible" && isOpenAiOnlyOfficialBaseUrl(provider, baseURL))
  ) {
    const trimmedModel = model?.trim();
    if (trimmedModel) {
      return {
        message: `所选模型「${trimmedModel}」在当前 API Key 下不存在或已下线。请先点击「刷新模型」获取该账号当前可用模型后再测试。`,
        uiMessage: { key: "serviceErrors:connectivityModelNotFound", params: { model: trimmedModel } },
      };
    }
    return {
      message: "所选模型在当前 API Key 下不存在或已下线。请先点击「刷新模型」获取该账号当前可用模型后再测试。",
      uiMessage: { key: "serviceErrors:connectivityModelNotFoundGeneric" },
    };
  }

  if (
    requestProtocol === "anthropic"
    && (
      status === 404
      || /404\b|not found|unknown url|\/messages\b.*not supported|invalid url/i.test(lower)
    )
  ) {
    return {
      message: "当前渠道不支持 Anthropic 协议（/v1/messages）。建议将请求协议切换为「OpenAI 兼容（Chat Completions）」，或确认该渠道是否提供专门的 Anthropic 接口地址。",
      uiMessage: { key: "serviceErrors:connectivityAnthropicUnsupported" },
    };
  }

  if (
    reasoningEffort
    && (
      /reasoning[._]?effort|unsupported.*effort|invalid.*reasoning|unknown parameter.*reasoning/i.test(lower)
      || (status === 400 && /reasoning|effort/i.test(lower))
    )
  ) {
    return {
      message: `当前模型或中转不支持思考强度参数（${reasoningEffort}）。建议调整为其他档位，或将思考强度设为「默认不传」。`,
      uiMessage: { key: "serviceErrors:connectivityReasoningEffortUnsupported", params: { effort: reasoningEffort } },
    };
  }

  return null;
}

export function formatConnectivityDiagnosticHint(
  error: unknown,
  requestProtocol?: ModelRouteRequestProtocol | null,
  reasoningEffort?: ReasoningEffort | null,
  baseURL?: string | null,
  provider?: LLMProvider | null,
  model?: string | null,
): string | null {
  return resolveConnectivityDiagnosticHint(error, requestProtocol, reasoningEffort, baseURL, provider, model)?.message ?? null;
}

function toConnectivityError(
  error: unknown,
  requestProtocol?: ModelRouteRequestProtocol | null,
  reasoningEffort?: ReasoningEffort | null,
  baseURL?: string | null,
  provider?: LLMProvider | null,
  model?: string | null,
): { message: string; uiMessage: UiMessage | null } {
  const hint = resolveConnectivityDiagnosticHint(error, requestProtocol, reasoningEffort, baseURL, provider, model);
  const explanation = explainModelError(error);
  const base = formatModelError(error) || (error instanceof Error && error.message.trim() ? error.message.trim() : "连接测试失败。");
  if (hint) {
    const message = `${hint.message}（原始错误：${base}）`;
    return { message, uiMessage: { ...hint.uiMessage, fallback: message } };
  }
  if (error instanceof AppError) {
    const pub = publicErrorMessage(error, "连接测试失败。", "serviceErrors:connectionTestFailed");
    return { message: base, uiMessage: pub.uiMessage ?? null };
  }
  if (explanation) {
    return { message: base, uiMessage: explanation.uiMessage };
  }
  if (!(error instanceof Error && error.message.trim())) {
    return { message: "连接测试失败。", uiMessage: { key: "serviceErrors:connectionTestFailed" } };
  }
  return { message: base, uiMessage: null };
}

function getProtocolCandidates(
  preferred?: ModelRouteRequestProtocol,
  baseURL?: string,
  savedProtocol?: ProviderRequestProtocol,
  provider?: LLMProvider,
): ProviderRequestProtocol[] {
  if (preferred === "openai_responses") {
    return ["openai_responses"];
  }
  if (isOpenAiOnlyOfficialBaseUrl(provider, baseURL)) {
    return ["openai_compatible"];
  }
  if (preferred === "openai_compatible" || preferred === "anthropic") {
    return [preferred, preferred === "anthropic" ? "openai_compatible" : "anthropic"];
  }
  return isLikelyAnthropicBaseUrl(baseURL) || (!baseURL && savedProtocol === "anthropic")
    ? ["anthropic", "openai_compatible"]
    : ["openai_compatible", "anthropic"];
}

function getStructuredFormatCandidates(input: {
  provider: LLMProvider;
  model?: string;
  baseURL?: string;
  authMode?: ProviderAuthMode;
  requestProtocol: ModelRouteRequestProtocol;
  preferred?: ModelRouteStructuredResponseFormat;
}): ModelRouteStructuredResponseFormat[] {
  if (input.requestProtocol === "anthropic") {
    return ["prompt_json"];
  }
  const profile = resolveStructuredOutputProfile({
    provider: input.provider,
    model: input.model,
    baseURL: input.baseURL,
    requestProtocol: input.requestProtocol,
    executionMode: "structured",
  });
  const fallbackOrder = structuredStrategySequence(profile, STRUCTURED_PROBE_SCHEMA);
  const preferred = input.preferred;
  if (preferred === "json_schema" || preferred === "json_object" || preferred === "tool_calling" || preferred === "prompt_json") {
    return [preferred, ...fallbackOrder].filter((value, index, array) => array.indexOf(value) === index);
  }
  return fallbackOrder;
}

async function testPlainConnection(input: {
  provider: LLMProvider;
  model?: string;
  apiKey?: string;
  baseURL?: string;
  authMode?: ProviderAuthMode;
  requestProtocol?: ModelRouteRequestProtocol;
  reasoningEffort?: ReasoningEffort | null;
}): Promise<LLMConnectivityStatus> {
  let startedAt: number | null = null;
  let resolvedBaseURL: string | null | undefined = input.baseURL;
  let resolvedModel: string | null | undefined = input.model;
  try {
    const probeOptions = {
      apiKey: input.apiKey,
      baseURL: input.baseURL,
      authMode: input.authMode,
      model: input.model,
      temperature: 0.1,
      maxTokens: PLAIN_CONNECTIVITY_MAX_TOKENS,
      requestProtocol: input.requestProtocol,
      // Reuse factory / capability thinking controls instead of duplicating
      // PR #455 kwargs. Models that cannot disable thinking still get the
      // larger budget so a visible "ok" can appear after reasoning.
      reasoningEnabled: false,
      // Gemini 3/4 cannot fully disable thinking. Reuse the structured-path
      // minimization so the probe asks for low effort instead of default thinking.
      minimizeRequiredThinking: true,
      ...(input.reasoningEffort !== undefined ? { reasoningEffort: input.reasoningEffort } : {}),
    };
    const resolved = await resolveLLMClientOptions(input.provider, probeOptions);
    resolvedBaseURL = resolved.baseURL;
    resolvedModel = resolved.model;
    const llm = await getLLM(input.provider, {
      ...probeOptions,
      model: resolved.model,
      requestProtocol: resolved.requestProtocol,
    });
    startedAt = Date.now();
    const stream = await llm.stream([new HumanMessage("请只回复 ok")]);
    let visible = "";
    let reasoning = "";
    const collector = new ReasoningStreamCollector();
    const thinkFilter = new ThinkTagStreamFilter();
    for await (const chunk of stream) {
      const text = toText(chunk.content);
      reasoning += collector.push(chunk, typeof chunk.content === "string" ? chunk.content : text);
      visible += thinkFilter.push(text).text;
    }
    reasoning += collector.flush();
    visible += thinkFilter.flush().text;
    if (!visible.trim()) {
      throw new Error(reasoning.trim()
        ? "模型连接已建立，但返回了空正文（只收到思考内容），无法确认渠道可用。请检查渠道协议、模型能力及思考设置。"
        : "模型连接已建立，但返回了空正文，无法确认渠道可用。请检查渠道协议、模型能力及思考设置。");
    }
    const plain = {
      ok: true,
      latency: Date.now() - startedAt,
      error: null,
      errorUiMessage: null,
      requestProtocol: resolved.requestProtocol,
    };
    return {
      provider: resolved.provider,
      model: resolved.model,
      ok: plain.ok,
      latency: plain.latency,
      error: plain.error,
      errorUiMessage: plain.errorUiMessage,
      requestProtocol: plain.requestProtocol,
      testedProtocol: input.requestProtocol ?? null,
      recommendedProtocol: null,
      protocolMismatch: false,
      configuredProtocolError: null,
      plain,
      structured: null,
    };
  } catch (error) {
    const ollamaError = describeOllamaConnectionError(input.provider, error);
    const connectivityError = ollamaError === null
      ? toConnectivityError(error, input.requestProtocol, input.reasoningEffort, resolvedBaseURL, input.provider, resolvedModel)
      : null;
    const plain = {
      ok: false,
      latency: startedAt == null ? null : Date.now() - startedAt,
      error: ollamaError ?? connectivityError!.message,
      errorUiMessage: ollamaError === null ? connectivityError!.uiMessage : null,
      requestProtocol: input.requestProtocol ?? null,
    };
    return {
      provider: input.provider,
      model: input.model?.trim() || "",
      ok: plain.ok,
      latency: plain.latency,
      error: plain.error,
      errorUiMessage: plain.errorUiMessage,
      requestProtocol: plain.requestProtocol,
      testedProtocol: input.requestProtocol ?? null,
      recommendedProtocol: null,
      protocolMismatch: false,
      configuredProtocolError: null,
      plain,
      structured: null,
    };
  }
}

async function testStructuredConnection(input: {
  provider: LLMProvider;
  model?: string;
  apiKey?: string;
  baseURL?: string;
  authMode?: ProviderAuthMode;
  requestProtocol?: ModelRouteRequestProtocol;
  structuredResponseFormat?: ModelRouteStructuredResponseFormat;
  reasoningEffort?: ReasoningEffort | null;
}): Promise<LLMConnectivityStatus> {
  let resolvedBaseURL: string | null | undefined = input.baseURL;
  let resolvedModel: string | null | undefined = input.model;
  try {
    const resolved = await resolveLLMClientOptions(input.provider, {
      apiKey: input.apiKey,
      baseURL: input.baseURL,
      authMode: input.authMode,
      model: input.model,
      temperature: 0.2,
      maxTokens: 256,
      requestProtocol: input.requestProtocol,
      ...(input.reasoningEffort !== undefined ? { reasoningEffort: input.reasoningEffort } : {}),
      structuredStrategy: toStructuredOutputStrategy(input.structuredResponseFormat ?? "auto") ?? undefined,
      executionMode: "plain",
    });
    resolvedBaseURL = resolved.baseURL;
    resolvedModel = resolved.model;
    const startedAt = Date.now();
    const result = await invokeStructuredLlmDetailed({
      provider: resolved.provider,
      model: resolved.model,
      apiKey: input.apiKey,
      baseURL: input.baseURL ?? resolved.baseURL,
      authMode: input.authMode ?? resolved.authMode,
      temperature: 0.2,
      maxTokens: 256,
      taskType: "planner",
      requestProtocol: resolved.requestProtocol,
      ...(input.reasoningEffort !== undefined ? { reasoningEffort: input.reasoningEffort } : {}),
      structuredStrategy: toStructuredOutputStrategy(input.structuredResponseFormat ?? "auto") ?? undefined,
      label: "llm.connectivity.structured_probe",
      schema: STRUCTURED_PROBE_SCHEMA,
      messages: [
        new SystemMessage("你正在执行结构化输出兼容性探针。必须只输出合法 JSON。"),
        new HumanMessage("请输出一个 JSON 对象，字段 status 的值必须是 ok。"),
      ],
      maxRepairAttempts: 1,
      disableFallbackModel: true,
    });
    const structured: StructuredConnectivityProbeStatus = {
      ok: true,
      latency: Date.now() - startedAt,
      error: null,
      errorUiMessage: null,
      requestProtocol: resolved.requestProtocol,
      strategy: result.diagnostics.strategy,
      reasoningForcedOff: result.diagnostics.reasoningForcedOff,
      fallbackAvailable: result.diagnostics.fallbackAvailable,
      fallbackUsed: result.diagnostics.fallbackUsed,
      errorCategory: null,
      nativeJsonObject: result.diagnostics.profile.nativeJsonObject,
      nativeJsonSchema: result.diagnostics.profile.nativeJsonSchema,
      profileFamily: result.diagnostics.profile.family,
    };
    return {
      provider: resolved.provider,
      model: resolved.model,
      ok: structured.ok,
      latency: structured.latency,
      error: structured.error,
      errorUiMessage: structured.errorUiMessage,
      requestProtocol: structured.requestProtocol,
      testedProtocol: input.requestProtocol ?? null,
      recommendedProtocol: null,
      protocolMismatch: false,
      configuredProtocolError: null,
      plain: null,
      structured,
    };
  } catch (error) {
    const summary = summarizeStructuredOutputFailure({
      error,
      fallbackAvailable: false,
    });
    const ollamaError = describeOllamaConnectionError(input.provider, error);
    const connectivityError = ollamaError === null
      ? toConnectivityError(error, input.requestProtocol, input.reasoningEffort, resolvedBaseURL, input.provider, resolvedModel)
      : null;
    const structured: StructuredConnectivityProbeStatus = {
      ok: false,
      latency: null,
      error: ollamaError ?? connectivityError!.message,
      errorUiMessage: ollamaError === null ? connectivityError!.uiMessage : null,
      requestProtocol: input.requestProtocol ?? null,
      strategy: null,
      reasoningForcedOff: false,
      fallbackAvailable: false,
      fallbackUsed: false,
      errorCategory: summary.category,
      nativeJsonObject: false,
      nativeJsonSchema: false,
      profileFamily: null,
    };
    return {
      provider: input.provider,
      model: input.model?.trim() ?? "",
      ok: structured.ok,
      latency: structured.latency,
      error: structured.error,
      errorUiMessage: structured.errorUiMessage,
      requestProtocol: structured.requestProtocol,
      testedProtocol: input.requestProtocol ?? null,
      recommendedProtocol: null,
      protocolMismatch: false,
      configuredProtocolError: null,
      plain: null,
      structured,
    };
  }
}

async function mergeProbeStatuses(input: {
  provider: LLMProvider;
  model?: string;
  testedProtocol: ModelRouteRequestProtocol | null;
  configuredProtocol: ProviderRequestProtocol | null;
  configuredProtocolError: string | null;
  plain: LLMConnectivityStatus | null;
  structured: LLMConnectivityStatus | null;
}): Promise<LLMConnectivityStatus> {
  const provider = input.plain?.provider ?? input.structured?.provider ?? input.provider;
  const model = input.plain?.model ?? input.structured?.model ?? input.model?.trim() ?? "";
  const top = input.plain?.plain ?? input.structured?.structured ?? {
    ok: false,
    latency: null,
    error: "连接测试失败。",
    errorUiMessage: { key: "serviceErrors:connectionTestFailed" },
    requestProtocol: null,
  };
  const plainSucceededProtocol = input.plain?.plain?.ok ? input.plain.plain.requestProtocol : null;
  const structuredSucceededProtocol = input.structured?.structured?.ok ? input.structured.structured.requestProtocol : null;
  const succeededProtocols = [structuredSucceededProtocol, plainSucceededProtocol].filter(
    (value): value is ProviderRequestProtocol => value === "openai_compatible" || value === "openai_responses" || value === "anthropic",
  );
  const mismatchedProtocol = input.configuredProtocol
    ? succeededProtocols.find((protocol) => protocol !== input.configuredProtocol) ?? null
    : null;
  const recommendedProtocol = mismatchedProtocol;
  const protocolMismatch = recommendedProtocol !== null;
  return {
    provider,
    model,
    ok: top.ok,
    latency: top.latency,
    error: top.error,
    errorUiMessage: top.errorUiMessage ?? null,
    requestProtocol: top.requestProtocol,
    testedProtocol: input.testedProtocol,
    recommendedProtocol,
    protocolMismatch,
    configuredProtocolError: protocolMismatch ? input.configuredProtocolError : null,
    plain: input.plain?.plain ?? null,
    structured: input.structured?.structured ?? null,
  };
}

async function testConnection(input: {
  provider: LLMProvider;
  model?: string;
  apiKey?: string;
  baseURL?: string;
  authMode?: ProviderAuthMode;
  probeMode?: ConnectivityProbeMode;
  requestProtocol?: ModelRouteRequestProtocol;
  structuredResponseFormat?: ModelRouteStructuredResponseFormat;
  reasoningEffort?: ReasoningEffort | null;
}): Promise<LLMConnectivityStatus> {
  const probeMode = input.probeMode ?? "both";
  let plain: LLMConnectivityStatus | null = null;
  let structured: LLMConnectivityStatus | null = null;
  const savedProtocol = await getProviderRequestProtocol(input.provider, input.baseURL).catch(() => undefined);
  const effectivePreferred = input.requestProtocol && input.requestProtocol !== "auto"
    ? input.requestProtocol
    : savedProtocol ?? input.requestProtocol;
  const configuredProtocol: ProviderRequestProtocol | null = input.requestProtocol === "auto"
    ? null
    : effectivePreferred === "openai_compatible" || effectivePreferred === "openai_responses" || effectivePreferred === "anthropic"
      ? effectivePreferred
      : null;
  const protocolCandidates = getProtocolCandidates(
    input.requestProtocol === "auto" ? "auto" : effectivePreferred,
    input.baseURL,
    savedProtocol,
    input.provider,
  );
  let configuredPlainError: string | null = null;
  let configuredStructuredError: string | null = null;
  if (probeMode === "plain" || probeMode === "both") {
    for (const requestProtocol of protocolCandidates) {
      const result = await withRequiredLlmOutputLimit(() => testPlainConnection({ ...input, requestProtocol }));
      if (!result.ok && configuredProtocol && requestProtocol === configuredProtocol && configuredPlainError === null) {
        configuredPlainError = result.error;
      }
      if (!plain || result.ok) plain = result;
      if (plain.ok) {
        break;
      }
    }
  }
  if (probeMode === "structured" || probeMode === "both") {
    const plainPassedProtocol = plain?.plain?.ok ? plain.plain.requestProtocol : null;
    const structuredCandidates = plainPassedProtocol
      && (plainPassedProtocol === "openai_compatible" || plainPassedProtocol === "openai_responses" || plainPassedProtocol === "anthropic")
      ? [plainPassedProtocol, ...protocolCandidates.filter((item) => item !== plainPassedProtocol)]
      : protocolCandidates;
    for (const requestProtocol of structuredCandidates) {
      for (const structuredResponseFormat of getStructuredFormatCandidates({
        provider: input.provider,
        model: input.model,
        baseURL: input.baseURL,
        requestProtocol,
        preferred: input.structuredResponseFormat,
      })) {
        const result = await withRequiredLlmOutputLimit(() => testStructuredConnection({ ...input, requestProtocol, structuredResponseFormat }));
        if (!result.ok && configuredProtocol && requestProtocol === configuredProtocol && configuredStructuredError === null) {
          configuredStructuredError = result.error;
        }
        if (!structured || result.ok) structured = result;
        if (structured.ok) {
          break;
        }
        if (
          structuredCandidates.length > 1
          && requestProtocol === structuredCandidates[0]
          && result.structured?.error
          && /（404）|\b404\b|model_endpoint_not_found/i.test(result.structured.error)
        ) {
          break;
        }
      }
      if (structured?.ok) {
        break;
      }
    }
  }
  return mergeProbeStatuses({
    provider: input.provider,
    model: input.model,
    testedProtocol: configuredProtocol ?? input.requestProtocol ?? null,
    configuredProtocol,
    configuredProtocolError: configuredPlainError ?? configuredStructuredError,
    plain,
    structured,
  });
}

interface ModelRouteReport {
  testedAt: string;
  statuses: ModelRouteConnectivityStatus[];
}

const reportKey = "llm.modelRoutes.lastConnectivityReport";

async function getModelRouteReport(): Promise<ModelRouteReport | null> {
  const row = await prisma.appSetting.findUnique({ where: { key: reportKey } });
  return row ? JSON.parse(row.value) as ModelRouteReport : null;
}

async function testModelRoutes(taskTypes: readonly ModelRouteTaskType[] = MODEL_ROUTE_TASK_TYPES): Promise<ModelRouteReport> {
  const resolvedRoutes = await Promise.all(taskTypes.map(async (taskType) => ({
    taskType,
    ...(await resolveModel(taskType)),
  })));

  const dedupedChecks = new Map<string, Promise<LLMConnectivityStatus>>();
  for (const route of resolvedRoutes) {
    const key = [
      route.provider,
      route.model,
      route.requestProtocol,
      route.structuredResponseFormat,
      route.reasoningEffort ?? "",
    ].join("::");
    if (!dedupedChecks.has(key)) {
      dedupedChecks.set(key, testConnection({
        provider: route.provider,
        model: route.model,
        requestProtocol: route.requestProtocol,
        structuredResponseFormat: route.structuredResponseFormat,
        reasoningEffort: route.reasoningEffort ?? undefined,
        probeMode: "both",
      }));
    }
  }

  const statuses = await Promise.all(resolvedRoutes.map(async (route) => {
    const key = [
      route.provider,
      route.model,
      route.requestProtocol,
      route.structuredResponseFormat,
      route.reasoningEffort ?? "",
    ].join("::");
    const result = await dedupedChecks.get(key)!;
    const effectiveProtocol = result.structured?.requestProtocol ?? result.plain?.requestProtocol ?? route.requestProtocol;
    const effectiveFormat = (
      result.structured?.strategy === "json_schema"
      || result.structured?.strategy === "json_object"
      || result.structured?.strategy === "prompt_json"
    )
      ? result.structured.strategy
      : route.structuredResponseFormat;
    const recommendation = result.structured?.ok && !result.structured.fallbackUsed
      && (effectiveProtocol !== route.requestProtocol || effectiveFormat !== route.structuredResponseFormat)
      ? { requestProtocol: effectiveProtocol, structuredResponseFormat: effectiveFormat }
      : null;
    return {
      taskType: route.taskType,
      testedProtocol: route.requestProtocol,
      testedFormat: route.structuredResponseFormat,
      testedReasoningEffort: route.reasoningEffort ?? null,
      recommendation,
      provider: route.provider,
      model: route.model,
      ok: result.ok,
      latency: result.latency,
      error: result.error,
      errorUiMessage: result.errorUiMessage ?? null,
      requestProtocol: result.requestProtocol,
      recommendedProtocol: result.recommendedProtocol,
      protocolMismatch: result.protocolMismatch,
      configuredProtocolError: result.configuredProtocolError,
      plain: result.plain,
      structured: result.structured,
    };
  }));

  const report = { testedAt: new Date().toISOString(), statuses };
  const value = JSON.stringify(report);
  await prisma.appSetting.upsert({ where: { key: reportKey }, create: { key: reportKey, value }, update: { value } });
  return report;
}

export const llmConnectivityService = {
  testConnection,
  getModelRouteReport,
  testModelRoutes,
};
