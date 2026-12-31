import { isLocalAgent } from "@ai-novel/shared/types/localAgents";
import type { StructuredFailureReason, StructuredResponseEvidence } from "@ai-novel/shared/types/structuredDiagnostics";
import type { LlmTokenUsageSnapshot } from "./usageTracking";
import { toJSONSchema, type ZodType } from "zod";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type { ModelRouteRequestProtocol } from "@ai-novel/shared/types/novel";
import { isOfficialDeepSeekThinkingModel, normalizeCapabilityProtocol, resolveCapability, storedCapability, type StructuredMode } from "./compatibility";
import { getProviderDefaultBaseUrl, isBuiltInProvider } from "./providers";
import { isDeepSeekThinkingModeProvider, isGlmThinkingModeProvider } from "./reasoning";
import { describeEmptyResponseDiagnostics, describeProviderDefaultTruncation } from "../platform/llm/diagnostics/structuredEvidence";

export type StructuredExecutionMode = "plain" | "structured";
export type StructuredOutputStrategy = "json_schema" | "json_object" | "tool_calling" | "prompt_json";
export type StructuredOutputErrorCategory =
  | "unsupported_native_json"
  | "thinking_pollution"
  | "incomplete_json"
  | "malformed_json"
  | "schema_mismatch"
  | "empty_response"
  | "reasoning_budget_exhausted"
  | "output_budget_exhausted"
  | "model_unavailable"
  | "transport_error";

export interface StructuredOutputProfile {
  structuredModes?: StructuredMode[];
  failedModes?: StructuredMode[];
  nativeJsonSchema: boolean;
  nativeJsonObject: boolean;
  requiresNonThinkingForStructured: boolean;
  supportsReasoningToggle: boolean;
  preferredStructuredStrategy: StructuredOutputStrategy;
  family: string;
}

export interface StructuredFallbackErrorEntry {
  provider: string;
  model: string;
  stage: "resolve" | "invoke";
  reason: string;
  errorCategory?: StructuredOutputErrorCategory | null;
  response?: StructuredResponseEvidence;
}

export interface StructuredOutputDiagnostics {
  fallback_error?: StructuredFallbackErrorEntry & { primarySummary: string };
  fallbackErrors?: StructuredFallbackErrorEntry[];
  routeDegraded?: boolean;
  routeDegradedReason?: string | null;
  primaryTarget?: { provider: LLMProvider; model: string } | null;
  primaryErrorSummary?: string | null;
  response?: StructuredResponseEvidence;
  target?: { provider: LLMProvider; model: string };
  attemptId?: string | null;
  strategy: StructuredOutputStrategy;
  profile: StructuredOutputProfile;
  reasoningForcedOff: boolean;
  fallbackAvailable: boolean;
  fallbackUsed: boolean;
  errorCategory: StructuredOutputErrorCategory | null;
  tokenUsage?: LlmTokenUsageSnapshot | null;
}

const QWEN_FAMILY_PATTERN = /(?:^|[/:_-])qwen(?:\d+(?:\.\d+)?)?/i;
const DASHSCOPE_HOST_PATTERN = /(?:^|\.)dashscope\.aliyuncs\.com$/i;
const MODELSCOPE_HOST_PATTERN = /(?:^|\.)modelscope\.cn$/i;
const OPENAI_HOST_PATTERN = /(?:^|\.)api\.openai\.com$/i;
const GEMINI_HOST_PATTERN = /(?:^|\.)generativelanguage\.googleapis\.com$/i;
const MOONSHOT_HOST_PATTERN = /(?:^|\.)api\.moonshot\.cn$/i;
const DEEPSEEK_HOST_PATTERN = /(?:^|\.)api\.deepseek\.com$/i;
const GLM_HOST_PATTERN = /(?:^|\.)open\.bigmodel\.cn$/i;
const GROK_HOST_PATTERN = /(?:^|\.)api\.x\.ai$/i;
const MINIMAX_HOST_PATTERN = /(?:^|\.)api\.minimax(?:i)?\.(?:io|com)$/i;

function normalizeText(value: string | undefined | null): string {
  return (value ?? "").trim().toLowerCase();
}

function extractHost(baseURL?: string): string {
  const trimmed = baseURL?.trim();
  if (!trimmed) {
    return "";
  }
  try {
    return new URL(trimmed).hostname.toLowerCase();
  } catch {
    return "";
  }
}

function isQwenFamily(model: string): boolean {
  return QWEN_FAMILY_PATTERN.test(model);
}

function normalizeModelId(model: string): string {
  const normalized = normalizeText(model);
  if (!normalized) {
    return "";
  }
  const parts = normalized.split("/").filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] ?? normalized : normalized;
}

function isQwenThinkingOnlyModel(model: string): boolean {
  const normalizedModel = normalizeModelId(model);
  if (!normalizedModel) {
    return false;
  }
  return normalizedModel.startsWith("qwq") || normalizedModel.includes("thinking");
}

function supportsDashScopeQwenNativeStructuredOutput(model: string): boolean {
  const normalizedModel = normalizeModelId(model);
  if (!normalizedModel || isQwenThinkingOnlyModel(normalizedModel)) {
    return false;
  }
  if (normalizedModel.startsWith("qwen3")) {
    return true;
  }
  if (normalizedModel.startsWith("qwen-plus")) {
    return true;
  }
  if (normalizedModel.startsWith("qwen-flash")) {
    return true;
  }
  if (normalizedModel.startsWith("qwen-turbo")) {
    return true;
  }
  if (normalizedModel.startsWith("qwen-max")) {
    return true;
  }
  if (normalizedModel.startsWith("qwen-long")) {
    return true;
  }
  return normalizedModel.startsWith("qwen2.5")
    && !normalizedModel.includes("math")
    && !normalizedModel.includes("coder");
}

function isQwenMixedThinkingModel(model: string): boolean {
  const normalizedModel = normalizeModelId(model);
  if (!normalizedModel || isQwenThinkingOnlyModel(normalizedModel)) {
    return false;
  }
  return normalizedModel.startsWith("qwen3")
    || normalizedModel.startsWith("qwen-plus")
    || normalizedModel.startsWith("qwen-flash")
    || normalizedModel.startsWith("qwen-turbo");
}

function supportsNativeJson(profile: StructuredOutputProfile): boolean {
  return profile.nativeJsonSchema || profile.nativeJsonObject;
}

function buildProfile(input: Partial<StructuredOutputProfile> & { family: string }): StructuredOutputProfile {
  return {
    nativeJsonSchema: input.nativeJsonSchema ?? false,
    nativeJsonObject: input.nativeJsonObject ?? false,
    requiresNonThinkingForStructured: input.requiresNonThinkingForStructured ?? false,
    supportsReasoningToggle: input.supportsReasoningToggle ?? false,
    preferredStructuredStrategy: input.preferredStructuredStrategy ?? "prompt_json",
    family: input.family,
  };
}

function resolveBuiltinStructuredOutputProfile(input: {
  provider: LLMProvider;
  model?: string;
  baseURL?: string;
  executionMode?: StructuredExecutionMode;
  requestProtocol?: ModelRouteRequestProtocol;
}): StructuredOutputProfile {
  const provider = normalizeText(input.provider);
  const model = normalizeText(input.model);
  const host = extractHost(input.baseURL);
  const customProvider = !isBuiltInProvider(input.provider);
  // A provider label or model name does not prove that a custom gateway supports
  // its upstream vendor's response_format extensions. Trust only the vendor's
  // direct endpoint (or its default endpoint when no override is supplied).
  const usesOfficialEndpoint = (providerName: LLMProvider, hostPattern: RegExp) => (
    hostPattern.test(host) || (input.provider === providerName && !host)
  );
  const qwenFamily = isQwenFamily(model);
  const qwenMixedThinkingModel = isQwenMixedThinkingModel(model);
  const qwenThinkingOnlyModel = isQwenThinkingOnlyModel(model);
  const qwenNativeStructuredModel = supportsDashScopeQwenNativeStructuredOutput(model);
  const isDashScopeQwen = usesOfficialEndpoint("qwen", DASHSCOPE_HOST_PATTERN);
  const isModelScopeQwen = MODELSCOPE_HOST_PATTERN.test(host) || provider.includes("modelscope");
  const effectiveProtocol = normalizeCapabilityProtocol(input);

  if (effectiveProtocol === "anthropic") {
    return buildProfile({
      family: "anthropic",
      preferredStructuredStrategy: "prompt_json",
    });
  }
  if (effectiveProtocol === "openai_responses") {
    return buildProfile({
      family: "openai_responses",
      nativeJsonSchema: true,
      nativeJsonObject: true,
      preferredStructuredStrategy: "json_schema",
    });
  }
  if (usesOfficialEndpoint("gemini", GEMINI_HOST_PATTERN)) {
    return buildProfile({
      family: "gemini",
      nativeJsonSchema: true,
      nativeJsonObject: true,
      preferredStructuredStrategy: "json_schema",
    });
  }
  if (usesOfficialEndpoint("glm", GLM_HOST_PATTERN)) {
    const supportsReasoningToggle = isGlmThinkingModeProvider(
      input.provider,
      input.baseURL,
      input.model,
      effectiveProtocol,
    );
    return buildProfile({
      family: "glm",
      nativeJsonObject: true,
      preferredStructuredStrategy: "json_object",
      requiresNonThinkingForStructured: supportsReasoningToggle,
      supportsReasoningToggle,
    });
  }
  if (usesOfficialEndpoint("kimi", MOONSHOT_HOST_PATTERN)) {
    const supportsJsonObject = !model.includes("thinking");
    return buildProfile({
      family: "kimi",
      nativeJsonObject: supportsJsonObject,
      preferredStructuredStrategy: supportsJsonObject ? "json_object" : "prompt_json",
    });
  }
  if (usesOfficialEndpoint("deepseek", DEEPSEEK_HOST_PATTERN)) {
    const supportsReasoningToggle = isDeepSeekThinkingModeProvider(
      input.provider,
      input.baseURL,
      input.model,
    );
    return buildProfile({
      family: "deepseek",
      nativeJsonObject: true,
      preferredStructuredStrategy: "json_object",
      requiresNonThinkingForStructured: supportsReasoningToggle,
      supportsReasoningToggle,
    });
  }
  if (usesOfficialEndpoint("grok", GROK_HOST_PATTERN)) {
    return buildProfile({
      family: "grok",
      nativeJsonObject: true,
      preferredStructuredStrategy: "json_object",
    });
  }
  if (usesOfficialEndpoint("minimax", MINIMAX_HOST_PATTERN)) {
    return buildProfile({
      family: "minimax",
      preferredStructuredStrategy: "prompt_json",
    });
  }
  if (isDashScopeQwen) {
    return buildProfile({
      family: "dashscope_qwen",
      nativeJsonObject: qwenNativeStructuredModel,
      preferredStructuredStrategy: qwenNativeStructuredModel ? "json_object" : "prompt_json",
      requiresNonThinkingForStructured: qwenMixedThinkingModel,
      supportsReasoningToggle: qwenMixedThinkingModel,
    });
  }
  if (isModelScopeQwen && qwenFamily) {
    return buildProfile({
      family: "modelscope_qwen",
      preferredStructuredStrategy: "prompt_json",
      requiresNonThinkingForStructured: qwenMixedThinkingModel && !qwenThinkingOnlyModel,
      supportsReasoningToggle: qwenMixedThinkingModel && !qwenThinkingOnlyModel,
    });
  }
  if (qwenFamily) {
    return buildProfile({
      family: "custom_openai_compatible_qwen",
      preferredStructuredStrategy: "prompt_json",
    });
  }
  if (usesOfficialEndpoint("openai", OPENAI_HOST_PATTERN)) {
    return buildProfile({
      family: "openai",
      nativeJsonSchema: true,
      nativeJsonObject: true,
      preferredStructuredStrategy: "json_schema",
    });
  }
  if (input.provider === "anthropic") {
    return buildProfile({
      family: "anthropic",
      preferredStructuredStrategy: "prompt_json",
    });
  }
  if (input.provider === "siliconflow") {
    return buildProfile({
      family: "siliconflow",
      preferredStructuredStrategy: "prompt_json",
    });
  }
  if (input.provider === "ollama") {
    return buildProfile({
      family: "ollama",
      preferredStructuredStrategy: "prompt_json",
    });
  }
  if (customProvider) {
    return buildProfile({
      family: qwenFamily ? "custom_openai_compatible_qwen" : "custom_openai_compatible",
      preferredStructuredStrategy: "prompt_json",
    });
  }
  return buildProfile({
    family: "default",
    preferredStructuredStrategy: "prompt_json",
  });
}

export function resolveStructuredOutputProfile(input: Parameters<typeof resolveBuiltinStructuredOutputProfile>[0]): StructuredOutputProfile {
  if (isLocalAgent(input.provider)) return {
    family: "local_agent", nativeJsonSchema: false, nativeJsonObject: false, structuredModes: ["prompt_only"],
    preferredStructuredStrategy: "prompt_json", requiresNonThinkingForStructured: false, supportsReasoningToggle: false,
  };
  const builtin = resolveBuiltinStructuredOutputProfile(input);
  const capability = resolveCapability(input);
  const stored = storedCapability(input);
  const officialDeepSeekThinking = isOfficialDeepSeekThinkingModel(input);
  const customEndpoint = !isBuiltInProvider(input.provider)
    || Boolean(input.baseURL && extractHost(input.baseURL) !== extractHost(getProviderDefaultBaseUrl(input.provider)));
  const effectiveProtocol = normalizeCapabilityProtocol(input);
  const isAnthropicProtocol = effectiveProtocol === "anthropic";
  const modes: StructuredMode[] = isAnthropicProtocol
    ? ["prompt_only"]
    : stored?.structuredModes ?? (capability.family === "spark" ? ["prompt_only" as const] : [
      ...(builtin.nativeJsonSchema ? ["json_schema" as const] : []),
      ...(builtin.nativeJsonObject ? ["json_object" as const] : []),
      ...(builtin.nativeJsonSchema || builtin.nativeJsonObject ? ["tool_calling" as const] : []),
      "prompt_only" as const,
    ]);
  const available = isAnthropicProtocol
    ? (["prompt_only"] as StructuredMode[])
    : modes.filter((mode) => !capability.failedModes.includes(mode));
  return { ...builtin, structuredModes: modes, failedModes: isAnthropicProtocol ? [] : capability.failedModes,
    nativeJsonSchema: available.includes("json_schema"), nativeJsonObject: available.includes("json_object"),
    preferredStructuredStrategy: available[0] === "prompt_only" || !available[0] ? "prompt_json" : available[0],
    supportsReasoningToggle: officialDeepSeekThinking || capability.thinkingToggle.supported,
    // Unknown gateways must not inherit request-level thinking-on defaults.
    // A saved probe or override remains authoritative about usable controls.
    // Official DeepSeek Flash/Pro are the exception: their disable parameter is
    // documented, and a stale probe must not leave structured calls thinking.
    requiresNonThinkingForStructured: officialDeepSeekThinking
      || (stored ? capability.thinkingToggle.supported : customEndpoint || builtin.requiresNonThinkingForStructured),
  };
}

export function structuredStrategySequence<T>(profile: StructuredOutputProfile, schema: ZodType<T>): StructuredOutputStrategy[] {
  if (schemaAllowsTopLevelArray(schema)) return ["prompt_json"];
  const modes = profile.structuredModes ?? [
    ...(profile.nativeJsonSchema ? ["json_schema" as const] : []),
    ...(profile.nativeJsonObject ? ["json_object" as const] : []),
    "prompt_only" as const,
  ];
  return [...new Set([...modes.filter((mode) => !profile.failedModes?.includes(mode)).map((mode) => mode === "prompt_only" ? "prompt_json" as const : mode), "prompt_json" as const])];
}

export function schemaAllowsTopLevelArray<T>(schema: ZodType<T>): boolean {
  const probe = schema.safeParse([]);
  if (probe.success) {
    return true;
  }
  return probe.error.issues.some((issue) => issue.path.length === 0 && issue.code !== "invalid_type");
}

export function selectStructuredOutputStrategy<T>(
  profile: StructuredOutputProfile,
  schema: ZodType<T>,
): StructuredOutputStrategy {
  if (profile.structuredModes) return structuredStrategySequence(profile, schema)[0];
  if (schemaAllowsTopLevelArray(schema)) {
    return "prompt_json";
  }
  if (profile.preferredStructuredStrategy === "json_schema" && profile.nativeJsonSchema) {
    return "json_schema";
  }
  if (
    (profile.preferredStructuredStrategy === "json_object" || profile.preferredStructuredStrategy === "json_schema")
    && profile.nativeJsonObject
  ) {
    return "json_object";
  }
  return "prompt_json";
}

function sanitizeSchemaName(label: string): string {
  const normalized = label.replace(/[^a-zA-Z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
  return normalized.slice(0, 48) || "structured_output";
}

export function buildStructuredResponseFormat<T>(input: {
  strategy: StructuredOutputStrategy;
  schema: ZodType<T>;
  label: string;
}): Record<string, unknown> | undefined {
  if (input.strategy === "json_object") {
    return { type: "json_object" };
  }
  if (input.strategy === "json_schema") {
    return {
      type: "json_schema",
      json_schema: {
        name: sanitizeSchemaName(input.label),
        strict: true,
        schema: toJSONSchema(input.schema, { unrepresentable: "any" }),
      },
    };
  }
  return undefined;
}

/** The preflight and physical invocation must describe the same protocol payload. */
export function buildStructuredCallOptions<T>(input: {
  strategy: StructuredOutputStrategy;
  schema: ZodType<T>;
  label: string;
}): Record<string, unknown> {
  const responseFormat = buildStructuredResponseFormat(input);
  if (responseFormat) return { response_format: responseFormat };
  if (input.strategy === "tool_calling") return {
    tools: [{ type: "function", function: { name: "structured_output", description: "Return the requested structured result",
      parameters: toJSONSchema(input.schema, { unrepresentable: "any" }) } }],
    tool_choice: { type: "function", function: { name: "structured_output" } },
  };
  return {};
}

export function classifyStructuredOutputFailure(input: {
  error?: unknown;
  rawContent?: string;
}): StructuredOutputErrorCategory {
  const message = input.error instanceof Error
    ? input.error.message
    : typeof input.error === "string"
      ? input.error
      : String(input.error ?? "");
  const rawContent = input.rawContent ?? "";
  const lowerMessage = message.toLowerCase();
  const trimmedRawContent = rawContent.trim().toLowerCase();
  const haystack = `${message}\n${rawContent}`.toLowerCase();
  if ((input.error && typeof input.error === "object" && "status" in input.error && input.error.status === 402)
    || /余额不足|额度不足|quota\s+exhausted|insufficient\s+(?:balance|credits)|payment required/.test(haystack)) {
    return "model_unavailable";
  }

  if (
    haystack.includes("response_format")
    || haystack.includes("text.format")
    || haystack.includes("json_schema")
    || haystack.includes("json_object")
    || haystack.includes("unsupported response format")
  ) {
    return "unsupported_native_json";
  }
  if (rawContent.includes("<think>") || rawContent.includes("</think>")) {
    return "thinking_pollution";
  }
  const rawLooksLikeHtmlPage = trimmedRawContent.startsWith("<!doctype")
    || trimmedRawContent.startsWith("<html")
    || trimmedRawContent.startsWith("<body")
    || trimmedRawContent.startsWith("<head")
    || trimmedRawContent.startsWith("<title");
  const messageLooksLikeHtmlTransport = lowerMessage.includes("text/html")
    || lowerMessage.includes("content-type: text/html")
    || lowerMessage.includes("<!doctype")
    || lowerMessage.includes("<html")
    || lowerMessage.includes("<body")
    || lowerMessage.includes("</div>")
    || lowerMessage.includes("</script>")
    || lowerMessage.includes("<title>403")
    || lowerMessage.includes("<title>404")
    || lowerMessage.includes("<title>429")
    || lowerMessage.includes("<title>502")
    || lowerMessage.includes("<title>503");
  if (
    rawLooksLikeHtmlPage
    || messageLooksLikeHtmlTransport
    || (
      trimmedRawContent.startsWith("<")
      && (
        lowerMessage.includes("unexpected token '<'")
        || lowerMessage.includes("is not valid json")
      )
    )
  ) {
    return "transport_error";
  }
  if (
    haystack.includes("未检测到完整 json 值")
    || haystack.includes("unexpected end of json input")
    || haystack.includes("unterminated")
    || haystack.includes("end of json")
  ) {
    return "incomplete_json";
  }
  if (
    haystack.includes("expected ',' or '}'")
    || haystack.includes("unexpected token")
    || haystack.includes("json 解析失败")
    || haystack.includes("malformed")
  ) {
    return "malformed_json";
  }
  if (haystack.includes("zod") || haystack.includes("schema") || haystack.includes("校验错误")) {
    return "schema_mismatch";
  }
  return "transport_error";
}

export function extractStructuredOutputErrorCategory(message?: string | null): StructuredOutputErrorCategory | null {
  const match = message?.match(/\[STRUCTURED_OUTPUT:([a-z_]+)\]/i);
  if (!match) {
    return null;
  }
  const category = match[1].toLowerCase() as StructuredOutputErrorCategory;
  return [
    "unsupported_native_json",
    "thinking_pollution",
    "incomplete_json",
    "malformed_json",
    "schema_mismatch",
    "empty_response",
    "reasoning_budget_exhausted",
    "output_budget_exhausted",
    "model_unavailable",
    "transport_error",
  ].includes(category) ? category : null;
}

export class StructuredOutputError extends Error {
  readonly category: StructuredOutputErrorCategory;

  readonly diagnostics: StructuredOutputDiagnostics;

  readonly retryWithNextStrategy: boolean;

  constructor(input: {
    message: string;
    category: StructuredOutputErrorCategory;
    diagnostics: StructuredOutputDiagnostics;
    retryWithNextStrategy?: boolean;
    cause?: unknown;
  }) {
    super(`[STRUCTURED_OUTPUT:${input.category}] ${input.message}`, { cause: input.cause });
    this.name = "StructuredOutputError";
    this.category = input.category;
    this.diagnostics = input.diagnostics;
    this.retryWithNextStrategy = input.retryWithNextStrategy ?? false;
  }
}

const EMPTY_RESPONSE_STRATEGY_LABELS: Record<StructuredOutputStrategy, string> = {
  json_schema: "原生 JSON Schema",
  json_object: "原生 JSON",
  tool_calling: "工具调用",
  prompt_json: "提示词 JSON",
};

export function describeEmptyResponseMessage(response?: StructuredResponseEvidence, strategies?: StructuredOutputStrategy[]): string {
  const detail = describeEmptyResponseDiagnostics(response);
  const tried = [...new Set(strategies ?? [])];
  if (tried.length > 1) {
    const names = tried.map((strategy) => EMPTY_RESPONSE_STRATEGY_LABELS[strategy]).join("、");
    return `模型在${names}下都返回了空内容，没有收到可用正文。这是渠道空响应，不是格式或内容校验失败。${detail}请重试；若持续出现，请检查思考设置或更换模型。`;
  }
  return `模型返回了空内容，没有收到可用正文。${detail}请重试；若持续出现，请检查渠道兼容性、思考设置或更换模型。`;
}

export function describeStructuredResponseFailure(reason: StructuredFailureReason | "model_unavailable", response?: StructuredResponseEvidence): {
  category: StructuredOutputErrorCategory;
  message: string;
} {
  const providerMessage = describeProviderDefaultTruncation(response);
  if (providerMessage && (reason === "reasoning_budget_exhausted" || reason === "output_budget_exhausted")) {
    return { category: reason, message: providerMessage };
  }
  switch (reason) {
    case "empty_response":
      return {
        category: "empty_response",
        message: describeEmptyResponseMessage(response),
      };
    case "reasoning_budget_exhausted":
      return {
        category: "reasoning_budget_exhausted",
        message: "模型只返回了思考内容，输出 Token 已在生成正文前耗尽。请关闭深度思考或提高输出 Token 上限后重试。",
      };
    case "output_budget_exhausted":
      return {
        category: "output_budget_exhausted",
        message: "模型输出达到 Token 上限后被截断（finish_reason=length/max_tokens），结果不完整。请提高输出 Token 上限后重试。",
      };
    case "model_unavailable":
      return {
        category: "model_unavailable",
        message: "模型余额或可用额度不足。请检查账户额度，或更换可用的模型渠道后重试。",
      };
    case "blocked":
      return { category: "transport_error", message: "模型拒绝或过滤了本次请求，请调整创作要求或核对模型服务提示。" };
    case "cancelled":
      return { category: "transport_error", message: "本次模型请求已取消。" };
    default:
      return { category: "transport_error", message: "模型未返回完整可用的结构化结果。" };
  }
}

export function canUseForcedJsonOutput(profile: StructuredOutputProfile): boolean {
  return supportsNativeJson(profile);
}
