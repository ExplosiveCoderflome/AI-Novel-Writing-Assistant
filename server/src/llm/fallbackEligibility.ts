import {
  ProductionBudgetExceededError,
  ProductionVersionConflictError,
} from "../modules/production/common";
import { currentModelRequestBudget } from "../platform/llm/retries";
import { StructuredOutputError } from "./structuredOutput";

export type RetryableFallbackReason = "rate_limited" | "server_error" | "timeout" | "network";
export type NonRetryableFallbackReason =
  | "cancelled"
  | "budget_exhausted"
  | "blocked"
  | "auth_error"
  | "model_unavailable"
  | "client_error"
  | "other";

export interface FallbackEligibilityResult {
  eligible: boolean;
  reason?: RetryableFallbackReason;
  nonRetryableReason?: NonRetryableFallbackReason;
  httpStatus: number | null;
  retryAfterMs: number | null;
  summary: string;
}

const TIMEOUT_CODES = new Set(["ETIMEDOUT", "ESOCKETTIMEDOUT", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"]);
const TIMEOUT_NAMES = new Set(["TimeoutError", "APITimeoutError", "APIConnectionTimeoutError"]);
const NETWORK_CODES = new Set(["ECONNRESET", "ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "ECONNABORTED", "EPIPE"]);
const NETWORK_NAMES = new Set(["APIConnectionError"]);

function extractRetryAfterMsFromHeaders(headers: unknown): number | null {
  if (!headers || typeof headers !== "object") {
    return null;
  }
  const candidate = headers as { get?: (key: string) => unknown };
  const raw = typeof candidate.get === "function"
    ? candidate.get("retry-after")
    : (headers as Record<string, unknown>)["retry-after"] ?? (headers as Record<string, unknown>)["Retry-After"];
  if (typeof raw !== "string" && typeof raw !== "number") {
    return null;
  }
  const seconds = Number(raw);
  const delay = Number.isFinite(seconds) ? seconds * 1_000 : Date.parse(String(raw)) - Date.now();
  return Number.isFinite(delay) && delay >= 0 ? Math.ceil(delay) : null;
}

function readStatus(value: unknown): number | null {
  if (typeof value === "number" && Number.isInteger(value) && value >= 100 && value <= 599) {
    return value;
  }
  return null;
}

function extractStatusFromMessage(message: string): number | null {
  const stripped = message.replace(/^\[STRUCTURED_OUTPUT:[a-z_]+\]\s*/i, "");
  const match = stripped.match(/^\s*(\d{3})\b/)
    ?? stripped.match(/\bstatus(?: code)?[:=]?\s*(\d{3})\b/i)
    ?? stripped.match(/\bHTTP\s+(\d{3})\b/i);
  if (!match) {
    return null;
  }
  return readStatus(Number(match[1]));
}

function collectErrorDetails(error: unknown): {
  httpStatus: number | null;
  retryAfterMs: number | null;
  failureReason: string | null;
  codes: string[];
  names: string[];
  message: string;
} {
  let httpStatus: number | null = null;
  let retryAfterMs: number | null = null;
  let failureReason: string | null = null;
  const codes: string[] = [];
  const names: string[] = [];
  const seen = new Set<unknown>();
  let message = "";

  if (error instanceof StructuredOutputError) {
    const response = error.diagnostics.response;
    httpStatus = readStatus(response?.httpStatus) ?? httpStatus;
    if (typeof response?.retryAfterMs === "number" && Number.isFinite(response.retryAfterMs) && response.retryAfterMs >= 0) {
      retryAfterMs = Math.ceil(response.retryAfterMs);
    }
    failureReason = response?.failureReason ?? null;
    if (response?.errorChain) {
      for (const entry of response.errorChain) {
        if (entry.code) codes.push(entry.code);
        if (entry.name) names.push(entry.name);
        httpStatus ??= readStatus(entry.status);
      }
    }
    message = error.message;
  } else if (error instanceof Error) {
    message = error.message;
  } else {
    message = String(error ?? "");
  }

  let current: unknown = error;
  while (current && typeof current === "object" && !seen.has(current) && seen.size < 6) {
    seen.add(current);
    const rec = current as Record<string, unknown>;
    httpStatus ??= readStatus(rec.status ?? rec.statusCode);
    retryAfterMs ??= extractRetryAfterMsFromHeaders(rec.headers);
    const nested = rec.error && typeof rec.error === "object" ? rec.error as Record<string, unknown> : null;
    if (typeof rec.code === "string") codes.push(rec.code);
    if (typeof nested?.code === "string") codes.push(nested.code);
    if (typeof rec.name === "string") names.push(rec.name);
    if (current instanceof Error && current.constructor?.name) {
      names.push(current.constructor.name);
    }
    current = rec.cause;
  }

  httpStatus ??= extractStatusFromMessage(message);

  return {
    httpStatus,
    retryAfterMs,
    failureReason,
    codes,
    names,
    message: message.trim() || "模型调用失败",
  };
}

/**
 * Classifies whether a model invocation error is eligible for route-level fallback /
 * task-override fallback / health cooldown recording (#618, #549).
 *
 * Strictly allows ONLY retryable transport failures: 429, 5xx, 408/timeout, and network errors.
 * Explicitly rejects 401/403/400/402/404/422, cancellation, blocked content, and budget exhaustion.
 */
export function classifyFallbackEligibility(
  error: unknown,
  signal?: AbortSignal,
): FallbackEligibilityResult {
  const details = collectErrorDetails(error);
  const summary = details.message.slice(0, 240);

  if (
    signal?.aborted
    || details.failureReason === "cancelled"
    || details.names.includes("AbortError")
  ) {
    return {
      eligible: false,
      nonRetryableReason: "cancelled",
      httpStatus: details.httpStatus,
      retryAfterMs: details.retryAfterMs,
      summary,
    };
  }

  if (
    error instanceof ProductionBudgetExceededError
    || error instanceof ProductionVersionConflictError
    || details.names.includes("BookAnalysisBudgetExceededError")
    || details.names.includes("ProductionSnapshotConflictError")
    || currentModelRequestBudget()?.remaining() === 0
  ) {
    return {
      eligible: false,
      nonRetryableReason: "budget_exhausted",
      httpStatus: details.httpStatus,
      retryAfterMs: details.retryAfterMs,
      summary,
    };
  }

  if (details.failureReason === "blocked") {
    return {
      eligible: false,
      nonRetryableReason: "blocked",
      httpStatus: details.httpStatus,
      retryAfterMs: details.retryAfterMs,
      summary,
    };
  }

  if (details.httpStatus === 401 || details.httpStatus === 403) {
    return {
      eligible: false,
      nonRetryableReason: "auth_error",
      httpStatus: details.httpStatus,
      retryAfterMs: details.retryAfterMs,
      summary,
    };
  }

  if (
    details.httpStatus === 402
    || (error instanceof StructuredOutputError && error.category === "model_unavailable")
  ) {
    return {
      eligible: false,
      nonRetryableReason: "model_unavailable",
      httpStatus: details.httpStatus,
      retryAfterMs: details.retryAfterMs,
      summary,
    };
  }

  if (
    details.httpStatus !== null
    && details.httpStatus >= 400
    && details.httpStatus < 500
    && details.httpStatus !== 408
    && details.httpStatus !== 429
  ) {
    return {
      eligible: false,
      nonRetryableReason: "client_error",
      httpStatus: details.httpStatus,
      retryAfterMs: details.retryAfterMs,
      summary,
    };
  }

  if (details.httpStatus === 429 || details.failureReason === "rate_limited") {
    return {
      eligible: true,
      reason: "rate_limited",
      httpStatus: details.httpStatus,
      retryAfterMs: details.retryAfterMs,
      summary,
    };
  }

  if (details.httpStatus !== null && details.httpStatus >= 500 && details.httpStatus <= 599) {
    return {
      eligible: true,
      reason: "server_error",
      httpStatus: details.httpStatus,
      retryAfterMs: details.retryAfterMs,
      summary,
    };
  }

  const lowerMessage = details.message.toLowerCase();
  if (
    details.httpStatus === 408
    || details.failureReason === "timeout"
    || details.codes.some((code) => TIMEOUT_CODES.has(code))
    || details.names.some((name) => TIMEOUT_NAMES.has(name))
    || /\b(?:timed?\s*out|timeout|request timeout)\b/.test(lowerMessage)
    || details.message.includes("超时")
  ) {
    return {
      eligible: true,
      reason: "timeout",
      httpStatus: details.httpStatus,
      retryAfterMs: details.retryAfterMs,
      summary,
    };
  }

  if (
    details.failureReason === "network"
    || details.codes.some((code) => NETWORK_CODES.has(code))
    || details.names.some((name) => NETWORK_NAMES.has(name))
    || /\b(?:socket hang up|fetch failed|network error|econnreset|econnrefused|enotfound)\b/.test(lowerMessage)
    || details.message.includes("网络错误")
  ) {
    return {
      eligible: true,
      reason: "network",
      httpStatus: details.httpStatus,
      retryAfterMs: details.retryAfterMs,
      summary,
    };
  }

  return {
    eligible: false,
    nonRetryableReason: "other",
    httpStatus: details.httpStatus,
    retryAfterMs: details.retryAfterMs,
    summary,
  };
}

/**
 * Terminal errors must stop fallback chain traversal immediately across both
 * plain/text route fallback and structured fallback candidates.
 */
export function isTerminalFallbackError(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) {
    return true;
  }
  if (
    error instanceof ProductionBudgetExceededError
    || error instanceof ProductionVersionConflictError
  ) {
    return true;
  }
  if (error instanceof Error && (
    error.name === "BookAnalysisBudgetExceededError"
    || error.name === "ProductionSnapshotConflictError"
    || error.name === "AbortError"
  )) {
    return true;
  }
  if (currentModelRequestBudget()?.remaining() === 0) {
    return true;
  }
  if (error instanceof StructuredOutputError) {
    const failureReason = error.diagnostics.response?.failureReason;
    if (failureReason === "cancelled" || failureReason === "blocked") {
      return true;
    }
  }
  const nonRetryableReason = classifyFallbackEligibility(error, signal).nonRetryableReason;
  return nonRetryableReason === "cancelled"
    || nonRetryableReason === "budget_exhausted"
    || nonRetryableReason === "blocked";
}

export interface FallbackCandidateGateInput {
  candidate: {
    provider: string;
    model: string;
    strictTransportOnly?: boolean;
  };
  primaryProvider: string;
  primaryCoolingDown: boolean;
  primaryEligibility: FallbackEligibilityResult | null;
  candidateCoolingDown: boolean;
}

/**
 * Shared candidate-gating rule across text, streaming, and structured fallback executors (#738 Stage 3).
 * Skips cooling-down candidates, enforces strictTransportOnly eligibility, and avoids hammering the
 * same provider during an explicit Retry-After rate limit window.
 */
export function shouldSkipFallbackCandidate(input: FallbackCandidateGateInput): {
  skip: boolean;
  reason?: "cooling_down" | "ineligible_error" | "same_provider_rate_limited";
} {
  if (input.candidateCoolingDown) {
    return { skip: true, reason: "cooling_down" };
  }
  if (!input.primaryCoolingDown && input.primaryEligibility) {
    if (input.candidate.strictTransportOnly && !input.primaryEligibility.eligible) {
      return { skip: true, reason: "ineligible_error" };
    }
    if (
      input.primaryEligibility.reason === "rate_limited"
      && (input.primaryEligibility.retryAfterMs ?? 0) > 0
      && input.candidate.provider.trim().toLowerCase() === input.primaryProvider.trim().toLowerCase()
    ) {
      return { skip: true, reason: "same_provider_rate_limited" };
    }
  }
  return { skip: false };
}

export function formatFallbackSwitchReason(input: {
  primaryCoolingDown: boolean;
  primaryErrorSummary: string | null;
  candidate: { provider: string; model: string };
}): string {
  if (input.primaryCoolingDown) {
    return `${input.primaryErrorSummary ?? "主目标冷却中"}，直接切换至 ${input.candidate.provider}/${input.candidate.model}`;
  }
  return `主目标失败（${input.primaryErrorSummary ?? "可重试传输失败"}），降级至 ${input.candidate.provider}/${input.candidate.model}`;
}
