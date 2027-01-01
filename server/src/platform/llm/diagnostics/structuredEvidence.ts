import type { StructuredFailureReason, StructuredResponseEvidence } from "@ai-novel/shared/types/structuredDiagnostics";
import { extractLlmTokenUsage, mergeStreamTokenUsage } from "../usage";

export function describeProviderDefaultTruncation(response?: StructuredResponseEvidence): string | undefined {
  if (response?.budgetTrace?.source !== "provider"
    || (response.failureReason !== "reasoning_budget_exhausted" && response.failureReason !== "output_budget_exhausted")) return undefined;
  const used = response.tokenUsage?.completionTokens;
  const reported = used == null ? "" : `服务商报告输出了 ${used.toLocaleString("zh-CN")} Token。`;
  const result = response.failureReason === "reasoning_budget_exhausted"
    ? "模型在返回正文前停止了思考。" : "模型在完整返回内容前停止了生成。";
  return `${result}本次使用服务商默认上限。${reported}可在「设置 → 模型路由管理」关闭此选项并设置最大输出长度，或更换模型后重试。`;
}

const TASK_ROUTE_LABELS: Record<string, string> = {
  planner: "大纲策划",
  outline_planning: "大纲策划",
  writer: "正文生成",
  chapter_drafting: "正文生成",
  review: "章节审校",
  chapter_review: "章节审校",
  light_review: "轻审校",
  critical_review: "深度审校",
  repair: "章节修复",
  chapter_repair: "章节修复",
  replan: "卷纲重规划",
  state_resolution: "剧情状态结算",
  fact_extraction: "事实提取",
  summary: "章节摘要",
  summary_generation: "章节摘要",
  chat: "创作对话",
  character: "角色设定",
  world: "世界设定",
  book_analysis: "拆书分析",
  title: "标题工坊",
  style: "写法引擎",
};

export function describeStructuredBudgetTruncation(
  response?: StructuredResponseEvidence,
  context?: { taskType?: string | null; model?: string | null },
): string | undefined {
  const providerMessage = describeProviderDefaultTruncation(response);
  if (providerMessage) return providerMessage;
  const isReasoningExhausted = response?.failureReason === "reasoning_budget_exhausted";
  if (response?.failureReason !== "output_budget_exhausted" && !isReasoningExhausted) return undefined;
  const trace = response.budgetTrace;
  if (!trace) return undefined;

  const limit = response.maxTokens ?? trace.finalMaxTokens;
  const limitValue = limit == null ? null : `${limit.toLocaleString("zh-CN")} Token`;
  const used = response.tokenUsage?.completionTokens;
  const reported = limit != null && used != null && used < limit
    ? `服务商报告实际输出了 ${used.toLocaleString("zh-CN")} Token。`
    : "";
  const routeLabel = context?.taskType ? (TASK_ROUTE_LABELS[context.taskType] ?? context.taskType) : null;
  const modelLabel = context?.model?.trim() ? `「${context.model.trim()}」` : "当前运行模型";

  const sourceLabels: Record<NonNullable<typeof trace.source>, string> = {
    automatic: "任务默认自动预算",
    route: routeLabel ? `「${routeLabel}」任务路由设置` : "任务路由设置",
    endpoint: "模型最大输出长度封顶",
    frozen: "任务启动时冻结的输出上限",
    structured: "结构化输出设置",
    task: "当前步骤显式输出上限",
    provider: "服务商默认上限",
  };
  const limitDesc = limitValue ? `本次输出上限为 ${limitValue}（来源：${sourceLabels[trace.source]}）。` : "";
  const headline = isReasoningExhausted
    ? "模型只返回了思考内容，输出 Token 已在生成正文前耗尽（finish_reason=length/max_tokens）。"
    : "模型输出达到 Token 上限后被截断（finish_reason=length/max_tokens），结果不完整。";
  const reasoningHint = isReasoningExhausted ? "关闭深度思考或" : "";

  switch (trace.source) {
    case "automatic": {
      const routeTarget = routeLabel ? `「${routeLabel}」路由` : "对应任务路由";
      return `${headline}${limitDesc}${reported}如需${reasoningHint}提高输出 Token 上限，请到「设置 → 模型路由管理」将${routeTarget}的厂商与模型设为${modelLabel}后再调整（若路由模型与当前运行模型不一致，该路由设置不会生效）；也可更换支持更大输出的模型后重试。`;
    }
    case "route": {
      const routeTarget = routeLabel ? `「${routeLabel}」路由` : "对应任务路由";
      return `${headline}${limitDesc}${reported}请到「设置 → 模型路由管理」${reasoningHint}调高${routeTarget}的「最大输出长度」（提高输出 Token 上限），或更换模型后重试。`;
    }
    case "endpoint":
      return `${headline}${limitDesc}${reported}请到「设置 → 模型与厂商」检查${modelLabel}的「最大输出长度」上限（${reasoningHint}提高输出 Token 上限），或更换支持更大输出的模型后重试。`;
    case "frozen":
      return `${headline}${limitDesc}${reported}请到「设置 → 模型路由管理」${reasoningHint}提高输出 Token 上限后重新发起任务，或更换支持更大输出的模型。`;
    case "task":
    default:
      return `${headline}${limitDesc}${reported}请${reasoningHint}提高输出 Token 上限后重试，或更换支持更大输出的模型。`;
  }
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}
function token(value: unknown): string | null {
  return typeof value === "string" && /^[a-zA-Z0-9_.:-]{1,100}$/.test(value) ? value : null;
}
function status(value: unknown): number | null {
  return typeof value === "number" && value >= 100 && value <= 599 ? value : null;
}

export function emptyResponseEvidence(
  maxTokens?: number, budgetTrace?: StructuredResponseEvidence["budgetTrace"],
): StructuredResponseEvidence {
  return { failureReason: null, finishReason: null, refused: false, contentChars: 0, reasoningChars: 0,
    httpStatus: null, providerCode: null, retryAfterMs: null, durationMs: 0,
    maxTokens: maxTokens ?? null, ...(budgetTrace ? { budgetTrace } : {}), tokenUsage: null, errorChain: [] };
}

export function describeEmptyResponseDiagnostics(response?: StructuredResponseEvidence): string {
  if (!response) return "";
  const parts: string[] = [];
  if (response.finishReason) parts.push(`结束原因 ${response.finishReason}`);
  if (response.httpStatus != null) parts.push(`HTTP ${response.httpStatus}`);
  if (response.contentChars === 0 && response.reasoningChars > 0) parts.push("只收到思考内容");
  else if (response.contentChars === 0 && response.reasoningChars === 0 && (response.finishReason || response.httpStatus != null)) {
    parts.push("没有收到正文或思考内容");
  }
  return parts.length > 0 ? `${parts.join("，")}。` : "";
}

export function observeStructuredChunk(evidence: StructuredResponseEvidence, chunk: unknown): void {
  const source = record(chunk);
  const metadata = record(source.response_metadata);
  const extra = record(source.additional_kwargs);
  const raw = record(extra.__raw_response);
  evidence.finishReason = readResponseFinishReason(chunk) ?? evidence.finishReason;
  evidence.httpStatus ??= status(metadata.http_status ?? metadata.status ?? raw.status ?? raw.status_code);
  evidence.refused ||= Boolean(extra.refusal || metadata.refusal || metadata.blocked);
  const usage = extractLlmTokenUsage(chunk);
  evidence.tokenUsage = mergeStreamTokenUsage(evidence.tokenUsage, usage);
}

export function readResponseFinishReason(chunk: unknown): string | null {
  const source = record(chunk);
  const metadata = record(source.response_metadata);
  return token(metadata.finish_reason ?? metadata.stop_reason ?? record(source.additional_kwargs).finish_reason);
}

const TIMEOUT_ERROR_NAMES = new Set(["TimeoutError", "APITimeoutError", "APIConnectionTimeoutError"]);
const TIMEOUT_ERROR_CODES = new Set([
  "ETIMEDOUT",
  "ESOCKETTIMEDOUT",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
]);
const NETWORK_ERROR_CODES = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ECONNABORTED",
  "EPIPE",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "UND_ERR_SOCKET",
]);
const NETWORK_ERROR_MESSAGE_PATTERN = /fetch failed|socket hang up|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|connection (?:reset|refused|closed)|network error/i;
const TIMEOUT_ERROR_MESSAGE_PATTERN = /stalled with no response|timed out after \d+ms/i;
const NON_TRANSPORT_PROVIDER_CODES = new Set([
  "insufficient_balance",
  "insufficient_credits",
  "insufficient_quota",
  "quota_exceeded",
  "billing_hard_limit_reached",
  "credit_balance_too_low",
  "context_length_exceeded",
  "max_tokens_exceeded",
  "content_filter",
  "content_policy_violation",
  "safety_violation",
]);
const NON_TRANSPORT_PROVIDER_MESSAGE_PATTERN = /response_format|text\.format|json_schema|json_object|unsupported response format|余额不足|额度不足|payment required|insufficient[ _-]+(?:balance|credits|quota)|exceeded your current quota|quota[ _-]+(?:exceeded|exhausted)|credit balance is too low|maximum context length|context (?:length|window).*(?:exceed|limit)|too many tokens|prompt is too long|content (?:policy|filter)|safety system/i;

function isAbortError(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current = error;
  let sawAbort = false;
  while (current && !seen.has(current) && seen.size < 8) {
    seen.add(current);
    const item = record(current);
    const name = typeof item.name === "string" ? item.name : "";
    const code = typeof item.code === "string" ? item.code : "";
    if (TIMEOUT_ERROR_NAMES.has(name)) {
      return false;
    }
    if (name === "AbortError" || name === "APIUserAbortError" || code === "ABORT_ERR") {
      sawAbort = true;
    }
    current = typeof current === "object" ? record(current).cause : undefined;
  }
  return sawAbort;
}

function hasNonTransportProviderSemantics(error: unknown, response?: StructuredResponseEvidence): boolean {
  if (response?.providerCode && NON_TRANSPORT_PROVIDER_CODES.has(response.providerCode.toLowerCase())) {
    return true;
  }
  if (response?.errorChain?.some((item) => item.code != null && NON_TRANSPORT_PROVIDER_CODES.has(item.code.toLowerCase()))) {
    return true;
  }
  const seen = new Set<unknown>();
  let current = error;
  while (current && !seen.has(current) && seen.size < 8) {
    seen.add(current);
    const item = record(current);
    for (const candidate of [item.code, record(item.error).code]) {
      if (typeof candidate === "string" && NON_TRANSPORT_PROVIDER_CODES.has(candidate.toLowerCase())) {
        return true;
      }
    }
    current = typeof current === "object" ? item.cause : undefined;
  }
  return Boolean(matchErrorChain(error, NON_TRANSPORT_PROVIDER_MESSAGE_PATTERN));
}

export function classifyResponseEvidence(
  evidence: StructuredResponseEvidence, error?: unknown, category?: string, cancelled = false,
): StructuredFailureReason | null {
  if (cancelled || isAbortError(error)) return "cancelled";
  const rootMessage = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const seen = new Set<unknown>();
  let current = error;
  while (current && !seen.has(current) && seen.size < 6) {
    seen.add(current);
    const item = record(current);
    const code = token(item.code ?? record(item.error).code);
    const httpStatus = status(item.status ?? item.statusCode);
    const name = token(item.name);
    const className = current instanceof Error && (!name || name === "Error") ? token(current.constructor.name) : null;
    evidence.errorChain.push({ name: className ?? name ?? "Error", code, status: httpStatus });
    evidence.httpStatus ??= httpStatus;
    evidence.providerCode ??= code;
    const headers = item.headers as { get?: (key: string) => unknown } | undefined;
    const retryAfter = typeof headers?.get === "function" ? headers.get("retry-after") : record(headers)["retry-after"];
    if (typeof retryAfter === "string" || typeof retryAfter === "number") {
      const seconds = Number(retryAfter);
      const delay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(String(retryAfter)) - Date.now();
      if (Number.isFinite(delay) && delay >= 0) evidence.retryAfterMs ??= Math.ceil(delay);
    }
    current = item.cause;
  }
  // Some providers surface the HTTP status only inside the error message
  // ("400 inference request is invalid"). Recover it so downstream retry and
  // fallback decisions see the real status instead of retrying blindly.
  if (evidence.httpStatus == null && rootMessage) {
    const stripped = rootMessage.replace(/^\[STRUCTURED_OUTPUT:[a-z_]+\]\s*/i, "");
    const match = stripped.match(/^\s*(\d{3})\b/) ?? rootMessage.match(/\bstatus(?: code)?\s*(\d{3})\b/i);
    if (match) evidence.httpStatus ??= status(Number(match[1]));
  }
  if (evidence.refused || evidence.finishReason === "content_filter" || evidence.finishReason === "refusal") return "blocked";
  if (evidence.httpStatus === 429) return "rate_limited";
  if (evidence.httpStatus === 408) return "timeout";
  if (evidence.errorChain.some((item) => TIMEOUT_ERROR_CODES.has(item.code ?? "")
    || TIMEOUT_ERROR_NAMES.has(item.name))) return "timeout";
  if (evidence.errorChain.some((item) => NETWORK_ERROR_CODES.has(item.code ?? "")
    || item.name === "APIConnectionError")) return "network";
  if (evidence.httpStatus == null) {
    if (matchErrorChain(error, TIMEOUT_ERROR_MESSAGE_PATTERN)) return "timeout";
    if (matchErrorChain(error, NETWORK_ERROR_MESSAGE_PATTERN)) return "network";
  }
  if (evidence.finishReason === "length" || evidence.finishReason === "max_tokens") {
    return evidence.contentChars === 0 && evidence.reasoningChars > 0 ? "reasoning_budget_exhausted" : "output_budget_exhausted";
  }
  if (category === "schema_mismatch") return "schema_validation";
  if (category === "malformed_json" || category === "incomplete_json" || category === "thinking_pollution") return "invalid_json";
  if (evidence.contentChars === 0 && !error) return "empty_response";
  return error ? "unknown" : null;
}

export function terminalResponseReason(reason?: StructuredFailureReason | null): boolean {
  return reason === "blocked" || reason === "cancelled" || reason === "reasoning_budget_exhausted"
    || reason === "output_budget_exhausted" || reason === "empty_response";
}

function matchErrorChain(error: unknown, pattern: RegExp): RegExpMatchArray | null {
  const seen = new Set<unknown>();
  let current = error;
  while (current && !seen.has(current) && seen.size < 8) {
    seen.add(current);
    const message = typeof current === "string"
      ? current
      : current instanceof Error
        ? current.message
        : record(current).message;
    if (typeof message === "string") {
      const match = message.match(pattern);
      if (match) return match;
    }
    current = typeof current === "object" ? record(current).cause : undefined;
  }
  return null;
}

function formatTimeoutSeconds(ms: number): string {
  const seconds = ms / 1000;
  return Number.isInteger(seconds) ? String(seconds) : String(Number(seconds.toFixed(2)));
}

export function describeStructuredTransportFailure(input: {
  error?: unknown;
  response?: StructuredResponseEvidence;
  failureReason?: StructuredFailureReason | null;
  timeoutMs?: number;
}): string | null {
  if (input.failureReason === "cancelled" || isAbortError(input.error)) {
    return null;
  }
  const stalled = matchErrorChain(input.error, /stalled with no response for (\d+)ms/i);
  if (stalled) {
    return `模型连续 ${formatTimeoutSeconds(Number(stalled[1]))} 秒未返回任何内容（流响应超时），请稍后重试或切换模型。`;
  }
  const timedOut = matchErrorChain(input.error, /timed out after (\d+)ms/i);
  if (timedOut) {
    return `模型生成总耗时超过 ${formatTimeoutSeconds(Number(timedOut[1]))} 秒（请求总超时），请稍后重试或适当缩短范围。`;
  }
  if (matchErrorChain(input.error, /stalled with no response/i)) {
    return "模型长时间未返回任何内容（流响应超时），请稍后重试或切换模型。";
  }
  const httpStatus = input.response?.httpStatus ?? null;
  if (httpStatus === 402) {
    return null;
  }
  if (httpStatus != null && httpStatus >= 400 && httpStatus < 500 && hasNonTransportProviderSemantics(input.error, input.response)) {
    return null;
  }
  if (httpStatus === 408) {
    return "模型请求超时（HTTP 408，请求总超时），请稍后重试或适当缩短范围。";
  }
  if (httpStatus === 429) {
    return "模型服务请求频率受限（HTTP 429），请稍后重试或切换模型。";
  }
  if (httpStatus === 401) {
    return "模型服务鉴权失败（HTTP 401），请检查 API Key 或渠道凭证。";
  }
  if (httpStatus === 403) {
    return "模型服务拒绝访问（HTTP 403），请检查账号权限或渠道配置。";
  }
  if (httpStatus === 404) {
    return "模型或 API 地址不可用（HTTP 404），请检查模型名称或渠道地址配置。";
  }
  if (httpStatus != null && httpStatus >= 500) {
    return `上游模型网关异常（HTTP ${httpStatus}），请稍后重试或切换模型。`;
  }
  if (httpStatus != null && httpStatus >= 400) {
    return `模型服务返回错误（HTTP ${httpStatus}），请检查模型配置或稍后重试。`;
  }
  const chain = input.response?.errorChain ?? [];
  const timeoutFailure = input.failureReason === "timeout"
    || chain.some((item) => TIMEOUT_ERROR_NAMES.has(item.name)
      || TIMEOUT_ERROR_CODES.has(item.code ?? ""));
  if (timeoutFailure) {
    if (typeof input.timeoutMs === "number" && Number.isFinite(input.timeoutMs) && input.timeoutMs > 0) {
      return `模型生成总耗时超过 ${formatTimeoutSeconds(input.timeoutMs)} 秒（请求总超时），请稍后重试或适当缩短范围。`;
    }
    return "模型请求超时（请求总超时），请稍后重试或适当缩短范围。";
  }
  const networkFailure = input.failureReason === "network"
    || chain.some((item) => NETWORK_ERROR_CODES.has(item.code ?? "")
      || item.name === "APIConnectionError")
    || Boolean(matchErrorChain(input.error, NETWORK_ERROR_MESSAGE_PATTERN));
  if (networkFailure) {
    return "连接模型服务时发生网络错误（网络连接失败或中断），请检查网络、渠道地址和服务状态后重试。";
  }
  return null;
}
