import { explainModelError } from "../errors/index.js";
import type { DiagnosticResultCategory } from "./types.js";

export interface DiagnosticErrorClassification {
  category: DiagnosticResultCategory;
  httpStatus: number | null;
  errorCode: string | null;
}

interface RawErrorEvidence {
  names: string[];
  codes: string[];
  statuses: number[];
  messages: string[];
}

const TIMEOUT_CODES = new Set([
  "etimedout",
  "esockettimedout",
  "timeout",
  "timeouterror",
  "und_err_connect_timeout",
  "und_err_headers_timeout",
  "und_err_body_timeout",
  "model_request_timeout",
  "abort_err",
]);

const CONNECTION_RESET_CODES = new Set([
  "econnreset",
  "econnrefused",
  "enotfound",
  "eai_again",
  "epipe",
  "econnaborted",
  "ehostunreach",
  "enetunreach",
  "enetdown",
  "ehostdown",
  "model_connection_failed",
  "und_err_socket",
]);

const PROVIDER_4XX_CODES = new Set([
  "model_balance_insufficient",
  "model_quota_exhausted",
  "model_context_too_long",
  "model_content_rejected",
  "model_authentication_failed",
  "model_permission_denied",
  "model_endpoint_not_found",
  "model_rate_limited",
  "model_request_rejected",
  "invalid_api_key",
  "authentication_error",
  "permission_denied",
  "permission_error",
  "rate_limit_exceeded",
  "rate_limited",
  "insufficient_quota",
  "insufficient_balance",
  "context_length_exceeded",
  "content_filter",
  "model_not_found",
]);

function collectRawEvidence(value: unknown, evidence: RawErrorEvidence, seen: Set<object>, depth = 0): void {
  if (depth > 6 || value == null) {
    return;
  }
  if (typeof value === "string") {
    if (evidence.messages.length < 16) {
      evidence.messages.push(value.slice(0, 1024));
    }
    return;
  }
  if (typeof value !== "object" || seen.has(value)) {
    return;
  }
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value.slice(0, 6)) {
      collectRawEvidence(item, evidence, seen, depth + 1);
    }
    return;
  }
  const record = value as Record<string, unknown>;
  if (typeof record.name === "string" && record.name.trim()) {
    evidence.names.push(record.name.trim());
  }
  for (const field of ["code", "errno", "providerCode", "failureReason"]) {
    if (typeof record[field] === "string" && record[field].trim()) {
      evidence.codes.push(record[field].trim());
    }
  }
  if (typeof record.message === "string" && record.message.trim() && evidence.messages.length < 16) {
    evidence.messages.push(record.message.slice(0, 1024));
  }
  for (const field of ["status", "statusCode", "httpStatus"]) {
    const raw = record[field];
    const parsed = typeof raw === "number" || typeof raw === "string" ? Number(raw) : NaN;
    if (Number.isInteger(parsed) && parsed >= 400 && parsed <= 599) {
      evidence.statuses.push(parsed);
    }
  }
  for (const field of ["cause", "response", "data", "diagnostics", "errorChain", "error"]) {
    if (field === "error" && typeof record[field] === "string") {
      if (evidence.messages.length < 16) {
        evidence.messages.push(record[field].slice(0, 1024));
      }
      continue;
    }
    collectRawEvidence(record[field], evidence, seen, depth + 1);
  }
}

function sanitizeMachineCode(raw: string | null | undefined): string | null {
  if (!raw) {
    return null;
  }
  const cleaned = raw.trim().replace(/[^A-Za-z0-9._-]/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "");
  if (!cleaned) {
    return null;
  }
  return cleaned.slice(0, 64);
}

function pickHttpStatus(evidence: RawErrorEvidence, explainedStatus: number | undefined): number | null {
  if (typeof explainedStatus === "number" && Number.isInteger(explainedStatus) && explainedStatus >= 400 && explainedStatus <= 599) {
    return explainedStatus;
  }
  if (evidence.statuses.length > 0) {
    return evidence.statuses[0];
  }
  const joined = evidence.messages.join("\n");
  const statusMatch = joined.match(/(?:^|\n|\]\s*|status(?:\s+code)?\s*[:=：]?\s*|HTTP(?:\s+status)?\s*[:=：]?\s*)([45]\d{2})\b/i);
  if (statusMatch) {
    const parsed = Number(statusMatch[1]);
    if (Number.isInteger(parsed) && parsed >= 400 && parsed <= 599) {
      return parsed;
    }
  }
  return null;
}

export function classifyDiagnosticError(error: unknown): DiagnosticErrorClassification {
  if (error == null) {
    return {
      category: "local_exception",
      httpStatus: null,
      errorCode: "unknown_error",
    };
  }

  const evidence: RawErrorEvidence = { names: [], codes: [], statuses: [], messages: [] };
  collectRawEvidence(error, evidence, new Set());
  const explained = explainModelError(error);
  const httpStatus = pickHttpStatus(evidence, explained?.httpStatus);
  const lowerCodes = evidence.codes.map((code) => code.toLowerCase());
  const lowerNames = evidence.names.map((name) => name.toLowerCase());
  const joinedMessages = evidence.messages.join("\n");

  const matchedNetworkCode = lowerCodes.find((code) => TIMEOUT_CODES.has(code) || CONNECTION_RESET_CODES.has(code) || code.startsWith("err_tls") || code.startsWith("cert_"));

  // Timeout checks run before generic 5xx/4xx because 408/504 and Abort/TimeoutError belong to network_timeout.
  if (
    httpStatus === 408
    || httpStatus === 504
    || explained?.code === "model_request_timeout"
    || lowerCodes.some((code) => TIMEOUT_CODES.has(code))
    || lowerNames.some((name) => name === "timeouterror" || name === "apitimeouterror" || name === "apiconnectiontimeouterror")
    || /request stalled with no response|request timed out|\b(?:ETIMEDOUT|ESOCKETTIMEDOUT|UND_ERR_(?:CONNECT|HEADERS|BODY)_TIMEOUT)\b|APITimeoutError|APIConnectionTimeoutError/i.test(joinedMessages)
  ) {
    const code = evidence.codes.find((c) => TIMEOUT_CODES.has(c.toLowerCase()))
      ?? (explained?.code === "model_request_timeout" ? explained.code : null)
      ?? (httpStatus ? `HTTP_${httpStatus}` : evidence.names[0] ?? "TIMEOUT");
    return {
      category: "network_timeout",
      httpStatus,
      errorCode: sanitizeMachineCode(code),
    };
  }

  if (
    explained?.code === "model_connection_failed"
    || lowerCodes.some((code) => CONNECTION_RESET_CODES.has(code) || code.startsWith("err_tls") || code.startsWith("cert_"))
    || lowerNames.some((name) => name === "apiconnectionerror")
    || /socket hang up|connection reset|fetch failed|\b(?:ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|EPIPE|ECONNABORTED|EHOSTUNREACH|ENETUNREACH|ERR_TLS_[A-Z_]+)\b|APIConnectionError/i.test(joinedMessages)
  ) {
    const code = evidence.codes.find((c) => {
      const lower = c.toLowerCase();
      return CONNECTION_RESET_CODES.has(lower) || lower.startsWith("err_tls") || lower.startsWith("cert_");
    })
      ?? (matchedNetworkCode ?? null)
      ?? explained?.code
      ?? evidence.names[0]
      ?? "CONNECTION_RESET";
    return {
      category: "connection_reset",
      httpStatus,
      errorCode: sanitizeMachineCode(code),
    };
  }

  if (
    (httpStatus !== null && httpStatus >= 400 && httpStatus <= 499)
    || (explained && PROVIDER_4XX_CODES.has(explained.code))
    || lowerCodes.some((code) => PROVIDER_4XX_CODES.has(code))
  ) {
    const code = explained?.code
      ?? (httpStatus ? `HTTP_${httpStatus}` : evidence.codes[0] ?? "PROVIDER_4XX");
    return {
      category: "provider_4xx",
      httpStatus,
      errorCode: sanitizeMachineCode(code),
    };
  }

  if (
    (httpStatus !== null && httpStatus >= 500 && httpStatus <= 599)
    || explained?.code === "model_service_unavailable"
  ) {
    const code = explained?.code
      ?? (httpStatus ? `HTTP_${httpStatus}` : "PROVIDER_5XX");
    return {
      category: "provider_5xx",
      httpStatus,
      errorCode: sanitizeMachineCode(code),
    };
  }

  const fallbackCode = evidence.codes[0] ?? evidence.names[0] ?? "local_exception";
  return {
    category: "local_exception",
    httpStatus,
    errorCode: sanitizeMachineCode(fallbackCode),
  };
}

export function classifyDiagnosticOutcome(status: string, error?: unknown): DiagnosticErrorClassification {
  if (status === "completed" && error == null) {
    return {
      category: "success",
      httpStatus: null,
      errorCode: null,
    };
  }
  if (error == null && status === "partial") {
    return {
      category: "connection_reset",
      httpStatus: null,
      errorCode: "stream_partial",
    };
  }
  return classifyDiagnosticError(error);
}
