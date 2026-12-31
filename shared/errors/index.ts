import type { UiMessage } from "../types/api.js";

export interface ModelErrorExplanation {
  code: string;
  title: string;
  description: string;
  httpStatus?: number;
  uiMessage: UiMessage;
}

interface ErrorEvidence {
  messages: string[];
  codes: string[];
  names: string[];
  statuses: number[];
}

function collectEvidence(value: unknown, evidence: ErrorEvidence, seen: Set<object>, depth = 0): void {
  if (depth > 6 || value == null) return;
  if (typeof value === "string") {
    evidence.messages.push(value);
    if (value.trim().startsWith("{") && value.length < 65_536) {
      try {
        collectEvidence(JSON.parse(value), evidence, seen, depth + 1);
      } catch {
        // Provider messages can also be plain text.
      }
    }
    return;
  }
  if (typeof value !== "object" || seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value.slice(0, 6)) collectEvidence(item, evidence, seen, depth + 1);
    return;
  }
  const record = value as Record<string, unknown>;
  for (const field of ["message", "error", "body"]) {
    if (typeof record[field] === "string") collectEvidence(record[field], evidence, seen, depth + 1);
  }
  for (const field of ["code", "type", "providerCode", "failureReason"]) {
    if (typeof record[field] === "string") evidence.codes.push(record[field].toLowerCase());
  }
  if (typeof record.name === "string") evidence.names.push(record.name);
  for (const field of ["status", "statusCode", "httpStatus"]) {
    const rawStatus = record[field];
    const status = typeof rawStatus === "number" || typeof rawStatus === "string" ? Number(rawStatus) : NaN;
    if (Number.isInteger(status) && status >= 400 && status <= 599) evidence.statuses.push(status);
  }
  for (const field of ["cause", "error", "response", "data", "diagnostics", "errorChain"]) {
    if (field !== "error" || typeof record[field] !== "string") collectEvidence(record[field], evidence, seen, depth + 1);
  }
}

/** Presentation of upstream protocol errors only. This never decides routing, retries or task recovery. */
export function explainModelError(error: unknown): ModelErrorExplanation | null {
  const evidence: ErrorEvidence = {messages: [], codes: [], names: [], statuses: []};
  collectEvidence(error, evidence, new Set());
  // Chapter budgets and workflow decisions have their own recovery contracts.
  if (evidence.names.some(name => name.startsWith("ProductionBudget"))) return null;
  const hasTimeoutName = evidence.names.some(name =>
    name === "TimeoutError" || name === "APITimeoutError" || name === "APIConnectionTimeoutError");
  if (evidence.codes.includes("cancelled")
    || (!hasTimeoutName && (evidence.names.includes("AbortError") || evidence.names.includes("APIUserAbortError") || evidence.codes.includes("abort_err")))) {
    return null;
  }
  const message = evidence.messages.join("\n");
  const signal = [message, ...evidence.codes, ...evidence.names].join("\n");
  const hasCode = (...codes: string[]) => codes.some(code => evidence.codes.includes(code));
  const statusMatch = message.match(/(?:^|\n|\]\s*)([45]\d{2})\b/)
    ?? message.match(/(?:\b(?:HTTP(?:\s+status)?|status(?:\s+code)?|error\s+code)|状态码)\s*[:=：]?\s*([45]\d{2})\b/i);
  const httpStatus = evidence.statuses.find(status => status < 500)
    ?? (statusMatch ? Number(statusMatch[1]) : evidence.statuses[0]);
  const explanation = (code: string, title: string, description: string): ModelErrorExplanation => ({
    code, title: httpStatus ? `${title}（${httpStatus}）` : title, description, httpStatus,
    uiMessage: {key: `errors:modelService.${code}${httpStatus ? "WithStatus" : ""}`,
      ...(httpStatus ? {params: {status: httpStatus}} : {}),
      fallback: `${httpStatus ? `${title}（${httpStatus}）` : title}。${description}`},
  });

  // OpenCode reports these refusals before the CLI necessarily emits an HTTP status.
  if (hasCode("opencode_free_usage_limit")) {
    return explanation("opencode_free_usage_limit", "OpenCode 免费用量已达上限",
      "请等额度恢复后再试，或在“模型与厂商”切换到其他可用渠道。");
  }
  if (hasCode("opencode_tools_required")) {
    return explanation("opencode_tools_required", "这个渠道只接受带工具调用的编程客户端",
      "请在“模型与厂商”选择支持纯文本写作的渠道，测试连接后重试。");
  }
  if (httpStatus === 402 || hasCode("insufficient_balance", "insufficient_credits")
    || /insufficient[ _-]+(?:balance|credits)|payment required/i.test(message)) {
    return explanation("model_balance_insufficient", "模型服务账户余额不足",
      "请到所用模型提供商或中转平台的控制台检查余额并充值，或在“模型与厂商”中切换可用渠道后重试。");
  }
  // A provider can return 429 for exhausted quota as well as request-rate limits.
  if (hasCode("insufficient_quota", "quota_exceeded", "billing_hard_limit_reached", "credit_balance_too_low")
    || /insufficient[ _-]+quota|exceeded your current quota|quota[ _-]+(?:exceeded|exhausted)|credit balance is too low/i.test(message)) {
    return explanation("model_quota_exhausted", "模型服务可用额度已耗尽",
      "请到模型提供商或中转平台检查剩余额度、套餐和消费上限，补充额度或调整上限后重试，也可切换可用渠道。");
  }
  if (hasCode("context_length_exceeded", "max_tokens_exceeded")
    || /maximum context length|context (?:length|window).*(?:exceed|limit)|too many tokens|prompt is too long/i.test(message)) {
    return explanation("model_context_too_long", "本次内容超过模型可处理的长度",
      "请减少输入或缩小本次处理范围，也可在“模型与厂商”中选择支持更长上下文的模型后重试。");
  }
  if (hasCode("content_filter", "content_policy_violation", "safety_violation", "blocked")
    || /content (?:policy|filter)|safety system/i.test(message)) {
    return explanation("model_content_rejected", "模型服务拒绝了本次内容",
      "请检查本次输入和创作要求是否符合所用服务的内容规则，调整后重试。");
  }
  if (httpStatus === 401 || hasCode("invalid_api_key", "authentication_error")
    || /invalid[ _-]+api[ _-]+key|incorrect api key|authentication fail/i.test(message)) {
    return explanation("model_authentication_failed", "模型服务密钥验证失败",
      "请在“模型与厂商”中核对 API Key 是否有效，以及密钥与 API 地址是否属于同一个服务，保存后重新测试连接。");
  }
  if (httpStatus === 403 || hasCode("permission_denied", "permission_error")) {
    return explanation("model_permission_denied", "模型服务拒绝访问",
      "请到提供商或中转平台检查账号、密钥和所选模型的使用权限，以及地区或 IP 访问限制。");
  }
  if (httpStatus === 404 || hasCode("model_not_found") || /model.*does not exist/i.test(message)) {
    return explanation("model_endpoint_not_found", "模型或 API 地址不可用",
      "请在“模型与厂商”中核对 API 地址和模型名称，并确认该渠道支持所选模型，再重新测试连接。");
  }
  if (httpStatus === 429 || hasCode("rate_limit_exceeded", "rate_limited")
    || /rate[ _-]+limit|too many requests/i.test(message)) {
    return explanation("model_rate_limited", "模型服务请求过于频繁或并发已满",
      "请稍等后重试，或减少同时运行的生成任务。持续出现时，请检查提供商的请求频率和并发限制。");
  }
  if ([408, 504].includes(httpStatus ?? 0) || hasCode("timeout", "etimedout", "esockettimedout", "und_err_connect_timeout", "und_err_headers_timeout", "und_err_body_timeout")
    || /timed?\s*out|\btimeout\b|\b(?:ETIMEDOUT|ESOCKETTIMEDOUT)\b|APITimeoutError|APIConnectionTimeoutError|流响应超时|请求总超时/i.test(signal)) {
    return explanation("model_request_timeout", "等待模型服务响应超时",
      "请检查网络后重试。若任务持续超时，可缩小本次处理范围，或在“模型与厂商”中检查请求超时设置并切换可用渠道。");
  }
  if (hasCode("econnreset", "econnrefused", "enotfound", "eai_again", "network")
    || /fetch failed|connection error|connection reset|socket hang up|\b(?:ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|tls)\b|APIConnectionError|连接模型服务时发生网络错误/i.test(signal)) {
    return explanation("model_connection_failed", "无法连接模型服务",
      "请检查网络、代理和 API 地址。本地模型请确认服务已启动，再到“模型与厂商”测试连接。");
  }
  if (httpStatus === 400 || httpStatus === 422) {
    return explanation("model_request_rejected", "模型服务不接受本次请求参数",
      "请在“模型与厂商”中检查模型、接口协议和输出设置，并测试连接。若仅特定操作失败，请保留运行记录中的错误详情以便排查。");
  }
  if (httpStatus !== undefined && httpStatus >= 500) {
    return explanation("model_service_unavailable", "模型服务暂时异常或繁忙",
      "请稍后重试。若持续失败，请检查提供商或中转平台的服务状态，也可在“模型与厂商”中切换可用渠道。");
  }
  return null;
}

export function formatModelError(error: unknown): string | null {
  const explanation = explainModelError(error);
  return explanation ? `${explanation.title}。${explanation.description}` : null;
}
