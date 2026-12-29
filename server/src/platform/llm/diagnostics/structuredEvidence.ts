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

function isAbortError(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current = error;
  while (current && !seen.has(current) && seen.size < 8) {
    seen.add(current);
    const item = record(current);
    const name = typeof item.name === "string" ? item.name : "";
    const code = typeof item.code === "string" ? item.code : "";
    if (name === "TimeoutError" || name === "APITimeoutError" || name === "APIConnectionTimeoutError") {
      return false;
    }
    if (name === "AbortError" || code === "ABORT_ERR") {
      return true;
    }
    current = typeof current === "object" ? record(current).cause : undefined;
  }
  return false;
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
  if (evidence.errorChain.some((item) => ["ETIMEDOUT", "ESOCKETTIMEDOUT"].includes(item.code ?? "")
    || ["TimeoutError", "APITimeoutError", "APIConnectionTimeoutError"].includes(item.name))) return "timeout";
  if (evidence.errorChain.some((item) => ["ECONNRESET", "ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "ECONNABORTED"].includes(item.code ?? "")
    || item.name === "APIConnectionError")) return "network";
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
  if (httpStatus === 429) {
    return "模型服务请求频率受限（HTTP 429），请稍后重试或切换模型。";
  }
  if (httpStatus === 401) {
    return "模型服务鉴权失败（HTTP 401），请检查 API Key 或渠道凭证。";
  }
  if (httpStatus === 403) {
    return "模型服务拒绝访问（HTTP 403），请检查账号权限或渠道配置。";
  }
  if (httpStatus != null && httpStatus >= 500) {
    return `上游模型网关异常（HTTP ${httpStatus}），请稍后重试或切换模型。`;
  }
  if (httpStatus != null && httpStatus >= 400) {
    return `模型服务返回错误（HTTP ${httpStatus}），请检查模型配置或稍后重试。`;
  }
  const chain = input.response?.errorChain ?? [];
  const timeoutFailure = input.failureReason === "timeout"
    || chain.some((item) => ["TimeoutError", "APITimeoutError", "APIConnectionTimeoutError"].includes(item.name)
      || ["ETIMEDOUT", "ESOCKETTIMEDOUT"].includes(item.code ?? ""));
  if (timeoutFailure) {
    if (typeof input.timeoutMs === "number" && Number.isFinite(input.timeoutMs) && input.timeoutMs > 0) {
      return `模型生成总耗时超过 ${formatTimeoutSeconds(input.timeoutMs)} 秒（请求总超时），请稍后重试或适当缩短范围。`;
    }
    return "模型请求超时（请求总超时），请稍后重试或适当缩短范围。";
  }
  const networkFailure = input.failureReason === "network"
    || chain.some((item) => ["ECONNRESET", "ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "ECONNABORTED"].includes(item.code ?? "")
      || item.name === "APIConnectionError")
    || Boolean(matchErrorChain(input.error, /fetch failed|socket hang up|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|connection (?:reset|refused|closed)|network error/i));
  if (networkFailure) {
    return "连接模型服务时发生网络错误（网络连接失败或中断），请检查网络、渠道地址和服务状态后重试。";
  }
  return null;
}
