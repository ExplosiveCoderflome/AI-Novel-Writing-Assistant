import type { NextFunction, Request, Response } from "express";
import type { ApiResponse, UiMessage } from "@ai-novel/shared/types/api";
import { ZodError } from "zod";
import {randomUUID} from "node:crypto";
import { validationUiMessage } from "./errors/validationUiMessage";
import { explainModelError } from "@ai-novel/shared/errors";
import { serverDiagnosticsRuntime } from "../platform/diagnostics";
import { findConnectionCause } from "./errors/connectionDetails";

export class AppError extends Error {
  readonly statusCode: number;
  readonly details?: unknown;

  constructor(
    message: string,
    statusCode = 500,
    details?: unknown,
    readonly display?: { uiMessage: UiMessage; uiDetails?: UiMessage[] },
  ) {
    super(message);
    this.name = "AppError";
    this.statusCode = statusCode;
    this.details = details;
  }
}

/** Keep raw provider diagnostics intact. Only application errors carry trusted UI descriptors. */
export function publicErrorMessage(error: unknown, fallback: string, key: string) {
  if (!(error instanceof Error)) return { error: fallback, uiMessage: { key } };
  const uiMessage = error instanceof AppError
    ? error.display?.uiMessage ?? structuredErrorDetails(error.details).uiMessage as UiMessage | undefined
    : undefined;
  return { error: error.message, ...(uiMessage ? { uiMessage } : {}) };
}

function joinErrorParts(parts: Array<string | undefined>): string {
  return parts.map((part) => part?.trim() ?? "").filter(Boolean).join(" | ");
}

const RESERVED_ERROR_KEYS = new Set(["success", "error", "message", "code", "requestId"]);
/** Only workflow-recovery and write-guard fields consumed by the client may join the public envelope. */
const PUBLIC_ERROR_DETAIL_KEYS = new Set([
  "runId",
  "pauseKind",
  "pause",
  "unknownClaims",
  "sourceRoute",
  "sourceActionLabel",
  "uiMessage",
  "uiDetails",
  "sourceActionUiMessage",
  "writeGuardSummary",
  "dependencyWarnings",
  "driftDetails",
  "latestPreview",
]);

/** Only explicit structured details from an AppError may join the public envelope. */
function structuredErrorDetails(details: unknown): Record<string, unknown> {
  if (!details || typeof details !== "object" || Array.isArray(details)) {
    return {};
  }
  return Object.fromEntries(Object.entries(details)
    .filter(([key, value]) => PUBLIC_ERROR_DETAIL_KEYS.has(key) && !RESERVED_ERROR_KEYS.has(key) && value !== undefined));
}

function setRequestErrorMessage(
  res: Response<ApiResponse<null>>,
  error: string,
  detail?: string,
): void {
  res.locals.requestErrorMessage = joinErrorParts([error, detail]);
}

function logServerError(req: Request, error: unknown): void {
  console.error(`[error] requestId=${req.res?.locals.requestId ?? "unavailable"} ${req.method} ${req.originalUrl}`, error);
}

function isMalformedJsonBodyError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const candidate = error as { type?: unknown; status?: unknown; statusCode?: unknown };
  if (candidate.type === "entity.parse.failed") {
    return true;
  }
  const status = candidate.status ?? candidate.statusCode;
  return error instanceof SyntaxError && status === 400 && "body" in error;
}

export function errorHandler(
  error: unknown,
  req: Request,
  res: Response<ApiResponse<null>>,
  _next: NextFunction,
): void {
  const requestId = randomUUID();
  res.locals.requestId = requestId;
  res.setHeader?.("X-Request-Id", requestId);
  if (
    error
    && typeof error === "object"
    && "type" in error
    && (error as { type?: string }).type === "entity.too.large"
  ) {
    setRequestErrorMessage(res, "请求体过大，请缩短文本或分段上传。");
    res.status(413).json({
      success: false,
      error: "请求体过大，请缩短文本或分段上传。",
      code: "REQUEST_BODY_TOO_LARGE",
      uiMessage: {key: "errors:bodyTooLarge"},
      requestId,
    });
    return;
  }

  if (isMalformedJsonBodyError(error)) {
    setRequestErrorMessage(res, "请求体不是合法的 JSON。");
    res.status(400).json({
      success: false,
      error: "请求体不是合法的 JSON。",
      code: "INVALID_JSON",
      uiMessage: {key: "errors:invalidJson"},
      requestId,
    });
    return;
  }

  if (process.env.AI_NOVEL_DEPLOYMENT === "demo-sandbox" && error instanceof Error
      && (("code" in error && error.code === "SQLITE_FULL") || error.message.includes("database or disk is full"))) {
    res.status(507).json({success: false, code: "DEMO_STORAGE_LIMIT", error: "本次写入超出体验空间容量，请导出已保存的作品。", uiMessage: { key: "serviceErrors:routeDemoFull" }});
    return;
  }
  if (error instanceof ZodError) {
    const uiDetails = error.issues.map(validationUiMessage);
    const detail = uiDetails.map(issue => issue.fallback).join(" ");
    setRequestErrorMessage(res, "请求参数校验失败。", detail);
    res.status(400).json({
      success: false,
      error: "请求参数校验失败。",
      message: detail,
      code: "VALIDATION_ERROR",
      uiMessage: {key: "errors:validationFailed"},
      uiDetails,
      requestId,
    });
    return;
  }

  if (error instanceof AppError) {
    const detail = typeof error.details === "string" ? error.details : undefined;
    const detailCode =
      error.details && typeof error.details === "object" && !Array.isArray(error.details)
      && typeof (error.details as { code?: unknown }).code === "string"
        ? (error.details as { code: string }).code
        : undefined;
    const errorCode =
      "code" in error && typeof error.code === "string"
        ? error.code
        : detailCode;
    setRequestErrorMessage(res, error.message, detail);
    if (error.statusCode >= 500) {
      logServerError(req, error);
      serverDiagnosticsRuntime.captureServerException(error, {
        route: req.path,
        method: req.method,
        statusCode: error.statusCode,
      });
    }
    res.status(error.statusCode).json({
      success: false,
      error: error.message,
      message: detail,
      ...(errorCode ? { code: errorCode } : {}),
      ...structuredErrorDetails(error.details),
      ...(error.display ? { uiMessage: error.display.uiMessage, uiDetails: error.display.uiDetails } : {}),
      requestId,
    });
    return;
  }

  if (error instanceof Error && error.name === "ChapterArtifactContentVersionError") {
    const guardSummary = (error as Error & { writeGuardSummary?: unknown }).writeGuardSummary;
    setRequestErrorMessage(res, error.message);
    res.status(409).json({
      success: false,
      error: error.message,
      code: "CHAPTER_CONTENT_VERSION_CONFLICT",
      ...(guardSummary !== undefined ? { writeGuardSummary: guardSummary } : {}),
      requestId,
    });
    return;
  }

  const message = "服务器错误，请稍后重试。";
  const modelError = explainModelError(error);
  if (modelError) {
    const connection = modelError.code === "model_connection_failed" ? findConnectionCause(error) : null;
    const target = connection?.host ? `${connection.host}${connection.port ? `:${connection.port}` : ""}` : undefined;
    const publicMessage = target ? `上游模型服务连接失败：当前服务器无法连接到 ${target}${connection?.code ? `（${connection.code}）` : ""}。请检查该提供商的网络连通性，或切换到其它可用模型提供商。`
      : `${modelError.title}。${modelError.description}`;
    setRequestErrorMessage(res, publicMessage);
    logServerError(req, error);
    const status = modelError.code === "model_request_timeout" ? 504
      : modelError.httpStatus === 402 || modelError.httpStatus === 429 ? modelError.httpStatus : 502;
    serverDiagnosticsRuntime.captureServerException(error, {
      route: req.path,
      method: req.method,
      statusCode: status,
    });
    res.status(status).json({
      success: false,
      error: publicMessage,
      code: modelError.code,
      uiMessage: target ? {key: "errors:upstreamConnection", params: {target, code: connection?.code ?? "unknown"}} : modelError.uiMessage,
      requestId,
    });
    return;
  }

  setRequestErrorMessage(res, message);
  logServerError(req, error);
  serverDiagnosticsRuntime.captureServerException(error, {
    route: req.path,
    method: req.method,
    statusCode: 500,
  });
  res.status(500).json({
    success: false,
    error: message,
    code: "INTERNAL_SERVER_ERROR",
    uiMessage: {key: "errors:serverError"},
    requestId,
  });
}
