import { classifyDiagnosticError } from "./classify.js";
import {
  DIAGNOSTICS_FEEDBACK_LIMITS,
  DIAGNOSTIC_RESULT_CATEGORIES,
  type DiagnosticRequestRecord,
  type DiagnosticResultCategory,
} from "./types.js";

export const COMMON_EXCLUDED_SENTRY_INTEGRATIONS: readonly string[] = [
  "Console",
  "ContextLines",
  "LocalVariablesAsync",
  "LocalVariables",
  "RequestData",
  "Http",
  "NodeFetch",
  "ChildProcess",
  "WorkerThreads",
  "Modules",
  "ProcessSession",
  "ConversationId",
];

const REDACTED = "[REDACTED]";
const REDACTED_PATH = "[REDACTED_PATH]";
const REDACTED_QUERY = "[REDACTED_QUERY]";

const ALLOWED_BREADCRUMB_CATEGORIES = new Set(["diagnostics", "llm.request"]);

const ALLOWED_TAG_KEYS = new Set([
  "provider",
  "model",
  "category",
  "result_category",
  "http_status",
  "error_code",
  "request_protocol",
  "operation",
  "runtime",
  "platform",
  "app_component",
  "diagnostics_test",
  "one_shot_diagnostic",
  "user_initiated",
  "feedback_source",
]);

const ALLOWED_EXTRA_KEYS = new Set([
  "durationMs",
  "provider",
  "model",
  "category",
  "httpStatus",
  "errorCode",
  "requestProtocol",
  "operation",
  "release",
  "platform",
  "runtime",
  "testEvent",
  "triggeredAt",
  "route",
  "method",
  "statusCode",
  "oneShot",
  "userInitiated",
  "source",
  "diagnosticsSummary",
  "recentFailureCount",
  "totalRequests",
  "includedDiagnosticsSummary",
]);

const ALLOWED_BREADCRUMB_DATA_KEYS = new Set([
  "provider",
  "model",
  "durationMs",
  "category",
  "httpStatus",
  "errorCode",
  "requestProtocol",
  "operation",
]);

const ALLOWED_SPAN_DATA_KEYS = new Set([
  "provider",
  "model",
  "durationMs",
  "category",
  "httpStatus",
  "errorCode",
  "requestProtocol",
  "operation",
  "runtime",
  "platform",
  "sentry.op",
  "sentry.origin",
  "sentry.source",
]);

const REPO_PATH_SEGMENTS = [
  "/server/",
  "/desktop/",
  "/client/",
  "/shared/",
  "/demo/",
  "/node_modules/",
];

const SAFE_OS_KEYS = new Set(["name", "version"]);
const SAFE_RUNTIME_KEYS = new Set(["name", "version"]);

const SECRET_KEY_NAMES = [
  "(?:api|private|secret|access)[-_]?key",
  "(?:(?:access|auth|refresh|session|api|id|bearer|csrf)[-_]?)?token",
  "(?:(?:client|api|app|webhook|signing)[-_]?)?secret(?:[-_]?key)?",
  "proxy[-_]?authorization",
  "authorization",
  "x-api-key",
  "x-diagnostics-token",
  "x-demo-visitor",
  "pass(?:word|wd)",
  "cookie",
  "set-cookie",
  "sentry[_-]?dsn",
  "dsn",
].join("|");

const SECRET_KEY_VALUE_RE = new RegExp(
  `(((?:\\\\?["'])?)\\b(?:${SECRET_KEY_NAMES})\\b\\2\\s*[:=]\\s*)(?:"(?:\\\\.|[^"\\\\])*"|'(?:\\\\.|[^'\\\\])*'|\\\\"(?:[^"\\\\]|\\\\(?!"))*\\\\"|[^\\s,;}\\]"']+)`,
  "gi",
);
const BEARER_OR_BASIC_RE = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{6,}/gi;
const API_KEY_PATTERNS = [
  /\bsk-[A-Za-z0-9_-]{8,}/g,
  /\bAIza[A-Za-z0-9_-]{12,}/g,
  /\bgsk_[A-Za-z0-9_-]{10,}/g,
  /\bxai-[A-Za-z0-9_-]{10,}/g,
  /\bms-[A-Za-z0-9_-]{10,}/g,
  /\bgh[pousr]_[A-Za-z0-9_]{12,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{6,}/g,
];
const SENTRY_DSN_RE = /https?:\/\/[A-Za-z0-9]+(?::[A-Za-z0-9]+)?@[^\s"'`<>]+/gi;
const URL_WITH_QUERY_OR_CRED_RE = /https?:\/\/[^\s"'`<>]+/gi;
const FILE_URL_RE = /file:\/\/[^\s"'`<>)]+/gi;
const WINDOWS_UNC_PATH_RE = /\\\\[A-Za-z0-9._-]+\\[A-Za-z0-9._$-]+(?:\\[^\s"'`<>(),;:]*)*/g;
const WINDOWS_DRIVE_PATH_RE = /\b[A-Za-z]:[\\/][^\s"'`<>(),;]*?(?=$|[\s"'`<>(),;])/g;
const POSIX_SENSITIVE_PATH_RE = /(?:^|(?<=[\s"'`(=:,;[\]{}]))\/(?:Users|home|root|tmp|var|opt|workspace|Volumes|private)\/[^\s"'`<>(),;]*/g;

function normalizeWhitespace(input: string): string {
  return input.replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim();
}

function scrubUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const hasAuth = Boolean(parsed.username || parsed.password);
    if (hasAuth) {
      parsed.username = "";
      parsed.password = "";
    }
    const base = `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
    const hasQuery = Boolean(parsed.search);
    return `${hasAuth ? "[REDACTED_CREDENTIAL]@" : ""}${base}${hasQuery ? `?${REDACTED_QUERY}` : ""}`;
  } catch {
    return "[REDACTED_URL]";
  }
}

export function redactSensitiveText(
  input: string,
  extraSecrets: readonly string[] = [],
  maxLength = 240,
): string {
  if (!input) {
    return "";
  }
  let text = String(input);

  // Strip caller-supplied raw secrets first (API keys, tokens, etc.).
  for (const rawSecret of extraSecrets) {
    const secret = rawSecret?.trim();
    if (secret && secret.length >= 4) {
      text = text.split(secret).join(REDACTED);
    }
  }

  text = text.replace(SENTRY_DSN_RE, "[REDACTED_DSN]");
  text = text.replace(BEARER_OR_BASIC_RE, `$1 ${REDACTED}`);
  text = text.replace(SECRET_KEY_VALUE_RE, `$1${REDACTED}`);

  for (const pattern of API_KEY_PATTERNS) {
    text = text.replace(pattern, REDACTED);
  }

  text = text.replace(URL_WITH_QUERY_OR_CRED_RE, (match) => scrubUrl(match));
  text = text.replace(FILE_URL_RE, REDACTED_PATH);
  text = text.replace(WINDOWS_UNC_PATH_RE, REDACTED_PATH);
  text = text.replace(WINDOWS_DRIVE_PATH_RE, REDACTED_PATH);
  text = text.replace(POSIX_SENSITIVE_PATH_RE, REDACTED_PATH);

  // Collapse multiline content so prompt/novel prose cannot ride along in log/error strings.
  text = normalizeWhitespace(text);
  if (maxLength > 0 && text.length > maxLength) {
    return `${text.slice(0, Math.max(1, maxLength - 3))}...`;
  }
  return text;
}

const SIMPLE_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SENTRY_EVENT_ID_RE = /^[0-9a-f]{32}$/i;

export function sanitizeUserFeedbackText(
  input: string,
  maxLength: number = DIAGNOSTICS_FEEDBACK_LIMITS.maxDescriptionLength,
  extraSecrets: readonly string[] = [],
): string {
  if (!input) {
    return "";
  }
  let text = String(input);

  for (const rawSecret of extraSecrets) {
    const secret = rawSecret?.trim();
    if (secret && secret.length >= 4) {
      text = text.split(secret).join(REDACTED);
    }
  }

  text = text.replace(SENTRY_DSN_RE, "[REDACTED_DSN]");
  text = text.replace(BEARER_OR_BASIC_RE, `$1 ${REDACTED}`);
  text = text.replace(SECRET_KEY_VALUE_RE, `$1${REDACTED}`);

  for (const pattern of API_KEY_PATTERNS) {
    text = text.replace(pattern, REDACTED);
  }

  text = text.replace(URL_WITH_QUERY_OR_CRED_RE, (match) => scrubUrl(match));
  text = text.replace(FILE_URL_RE, REDACTED_PATH);
  text = text.replace(WINDOWS_UNC_PATH_RE, REDACTED_PATH);
  text = text.replace(WINDOWS_DRIVE_PATH_RE, REDACTED_PATH);
  text = text.replace(POSIX_SENSITIVE_PATH_RE, REDACTED_PATH);

  // Preserve readable line breaks while normalizing excessive whitespace.
  text = text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[\t ]{2,}/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  if (maxLength > 0 && text.length > maxLength) {
    return `${text.slice(0, Math.max(1, maxLength - 3))}...`;
  }
  return text;
}

export function sanitizeFeedbackContact(input: string | undefined): { email?: string; name?: string } {
  const scrubbed = redactSensitiveText(input ?? "", [], DIAGNOSTICS_FEEDBACK_LIMITS.maxContactLength);
  if (!scrubbed || scrubbed === REDACTED) {
    return {};
  }
  if (SIMPLE_EMAIL_RE.test(scrubbed) && !scrubbed.includes("[REDACTED")) {
    return { email: scrubbed };
  }
  return { name: scrubbed };
}

export function sanitizeStackFramePath(filePath: string | undefined): string | undefined {
  if (!filePath || typeof filePath !== "string") {
    return filePath;
  }
  const normalized = filePath.replace(/\\/g, "/").trim();
  if (!normalized) {
    return undefined;
  }
  if (normalized.startsWith("node:")) {
    return normalized;
  }
  for (const segment of REPO_PATH_SEGMENTS) {
    const index = normalized.lastIndexOf(segment);
    if (index >= 0) {
      return `app://${normalized.slice(index)}`;
    }
  }
  const isAbsoluteOrFile = /^file:\/\//i.test(normalized)
    || /^[A-Za-z]:\//.test(normalized)
    || normalized.startsWith("//")
    || normalized.startsWith("/");
  if (isAbsoluteOrFile) {
    const parts = normalized.split("/").filter(Boolean);
    const basename = parts[parts.length - 1] ?? "";
    const safeBase = /^[A-Za-z0-9._-]+$/.test(basename) ? basename : "unknown";
    return `${REDACTED_PATH}/${safeBase}`;
  }
  return redactSensitiveText(normalized, [], 160);
}

export function sanitizeDiagnosticToken(
  value: string | null | undefined,
  fallback = "unknown",
  maxLength = 96,
): string {
  if (typeof value !== "string") {
    return fallback;
  }
  const scrubbed = redactSensitiveText(value, [], maxLength);
  if (!scrubbed) {
    return fallback;
  }
  // Keep tokens tight and machine-friendly.
  const compacted = scrubbed.replace(/\s+/g, "_");
  return compacted.slice(0, maxLength) || fallback;
}

export function sanitizeDiagnosticRecord(
  record: DiagnosticRequestRecord,
  extraSecrets: readonly string[] = [],
): DiagnosticRequestRecord {
  const safeDuration = Number.isFinite(record.durationMs)
    ? Math.max(0, Math.round(record.durationMs))
    : 0;
  const safeStatus = typeof record.httpStatus === "number"
    && Number.isInteger(record.httpStatus)
    && record.httpStatus >= 100
    && record.httpStatus <= 599
    ? record.httpStatus
    : null;
  const safeText = (value: string | null | undefined, maxLength = 96): string | null => {
    if (typeof value !== "string" || !value.trim()) {
      return null;
    }
    const scrubbed = redactSensitiveText(value, extraSecrets, maxLength);
    return scrubbed || null;
  };
  return {
    id: sanitizeDiagnosticToken(record.id, "diag", 64),
    timestamp: sanitizeDiagnosticToken(record.timestamp, new Date().toISOString(), 40),
    provider: safeText(record.provider, 64) ?? "unknown",
    model: safeText(record.model, 96) ?? "unknown",
    durationMs: safeDuration,
    category: record.category,
    httpStatus: safeStatus,
    errorCode: safeText(record.errorCode, 64),
    requestProtocol: safeText(record.requestProtocol, 48),
    operation: safeText(record.operation, 64),
    release: safeText(record.release, 96) ?? "unknown",
    platform: safeText(record.platform, 64) ?? "unknown",
    runtime: record.runtime,
  };
}

export function createSanitizedModelFailureError(record: DiagnosticRequestRecord): Error {
  const parts = [
    `category=${record.category}`,
    `provider=${record.provider}`,
    `model=${record.model}`,
    `durationMs=${record.durationMs}`,
  ];
  if (record.httpStatus !== null) {
    parts.push(`httpStatus=${record.httpStatus}`);
  }
  if (record.errorCode) {
    parts.push(`errorCode=${record.errorCode}`);
  }
  if (record.requestProtocol) {
    parts.push(`protocol=${record.requestProtocol}`);
  }
  if (record.operation) {
    parts.push(`operation=${record.operation}`);
  }
  const err = new Error(`LLM request failed (${parts.join(", ")})`);
  err.name = "DiagnosticModelFailure";
  return err;
}

function sanitizePrimitiveRecord(
  source: Record<string, unknown>,
  allowlist: Set<string>,
  extraSecrets: readonly string[],
): Record<string, string | number | boolean | null> {
  const result: Record<string, string | number | boolean | null> = {};
  for (const [key, rawValue] of Object.entries(source)) {
    if (!allowlist.has(key)) {
      continue;
    }
    if (typeof rawValue === "string") {
      result[key] = redactSensitiveText(rawValue, extraSecrets, 160);
    } else if (typeof rawValue === "number" && Number.isFinite(rawValue)) {
      result[key] = rawValue;
    } else if (typeof rawValue === "boolean" || rawValue === null) {
      result[key] = rawValue;
    }
  }
  return result;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function sanitizeSentryBreadcrumb<T extends Record<string, unknown>>(
  breadcrumb: T,
  extraSecrets: readonly string[] = [],
): T | null {
  if (!isPlainRecord(breadcrumb)) {
    return null;
  }
  const category = typeof breadcrumb.category === "string" ? breadcrumb.category : "";
  if (!ALLOWED_BREADCRUMB_CATEGORIES.has(category)) {
    return null;
  }
  const sanitized: Record<string, unknown> = {
    type: typeof breadcrumb.type === "string" ? redactSensitiveText(breadcrumb.type, extraSecrets, 32) : "default",
    category,
    level: typeof breadcrumb.level === "string" ? breadcrumb.level : "info",
    ...(typeof breadcrumb.timestamp === "number" ? { timestamp: breadcrumb.timestamp } : {}),
  };
  if (typeof breadcrumb.message === "string") {
    sanitized.message = redactSensitiveText(breadcrumb.message, extraSecrets, 200);
  }
  if (isPlainRecord(breadcrumb.data)) {
    const cleanData = sanitizePrimitiveRecord(breadcrumb.data, ALLOWED_BREADCRUMB_DATA_KEYS, extraSecrets);
    if (Object.keys(cleanData).length > 0) {
      sanitized.data = cleanData;
    }
  }
  return sanitized as T;
}

const DIAGNOSTIC_CATEGORY_SET = new Set<string>(DIAGNOSTIC_RESULT_CATEGORIES);
const ERROR_TYPE_RE = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;

function sanitizeErrorType(rawType: unknown): string {
  if (typeof rawType !== "string") {
    return "Error";
  }
  const trimmed = rawType.trim();
  if (!trimmed || !ERROR_TYPE_RE.test(trimmed)) {
    return "Error";
  }
  return trimmed;
}

function sanitizeMachineToken(rawValue: unknown): string | null {
  if (typeof rawValue !== "string") {
    return null;
  }
  const cleaned = rawValue.trim().replace(/[^A-Za-z0-9._-]/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "");
  return cleaned ? cleaned.slice(0, 64) : null;
}

function resolveValidHttpStatus(value: unknown): number | null {
  const parsed = typeof value === "number" || typeof value === "string" ? Number(value) : NaN;
  if (Number.isInteger(parsed) && parsed >= 400 && parsed <= 599) {
    return parsed;
  }
  return null;
}

function resolveEventClassification(
  rawType: string,
  rawMessage: string,
  cleanTags: Record<string, string>,
  cleanExtra: Record<string, string | number | boolean | null>,
): { category: DiagnosticResultCategory; errorCode: string; httpStatus: number | null } {
  // Use raw error metadata only for deterministic classification; never emit rawMessage itself.
  const classified = classifyDiagnosticError({ name: rawType, message: rawMessage });
  const tagCategory = cleanTags.category ?? cleanTags.result_category ?? (typeof cleanExtra.category === "string" ? cleanExtra.category : undefined);
  const category: DiagnosticResultCategory = tagCategory && DIAGNOSTIC_CATEGORY_SET.has(tagCategory)
    ? tagCategory as DiagnosticResultCategory
    : classified.category;
  const errorCode = sanitizeMachineToken(cleanTags.error_code ?? cleanExtra.errorCode)
    ?? sanitizeMachineToken(classified.errorCode)
    ?? "unknown";
  const httpStatus = resolveValidHttpStatus(cleanExtra.httpStatus ?? cleanExtra.statusCode ?? cleanTags.http_status)
    ?? classified.httpStatus;
  return { category, errorCode, httpStatus };
}

function buildSafeExceptionSummary(
  safeType: string,
  rawValue: string,
  cleanTags: Record<string, string>,
  cleanExtra: Record<string, string | number | boolean | null>,
): string {
  const { category, errorCode, httpStatus } = resolveEventClassification(safeType, rawValue, cleanTags, cleanExtra);
  if (safeType === "DiagnosticModelFailure") {
    const provider = sanitizeDiagnosticToken(
      cleanTags.provider ?? (typeof cleanExtra.provider === "string" ? cleanExtra.provider : undefined),
      "unknown",
      64,
    );
    const model = sanitizeDiagnosticToken(
      cleanTags.model ?? (typeof cleanExtra.model === "string" ? cleanExtra.model : undefined),
      "unknown",
      96,
    );
    const durationMs = typeof cleanExtra.durationMs === "number" && Number.isFinite(cleanExtra.durationMs)
      ? Math.max(0, Math.round(cleanExtra.durationMs))
      : 0;
    const parts = [
      `category=${category}`,
      `provider=${provider}`,
      `model=${model}`,
      `durationMs=${durationMs}`,
    ];
    if (httpStatus !== null) {
      parts.push(`httpStatus=${httpStatus}`);
    }
    if (errorCode && errorCode !== "unknown") {
      parts.push(`errorCode=${errorCode}`);
    }
    const protocol = sanitizeMachineToken(cleanTags.request_protocol ?? cleanExtra.requestProtocol);
    if (protocol) {
      parts.push(`protocol=${protocol}`);
    }
    const operation = sanitizeMachineToken(cleanTags.operation ?? cleanExtra.operation);
    if (operation) {
      parts.push(`operation=${operation}`);
    }
    return `LLM request failed (${parts.join(", ")})`;
  }

  const component = cleanTags.app_component;
  const statusPart = httpStatus !== null ? `, status=${httpStatus}` : "";
  if (component === "desktop-main") {
    const source = sanitizeMachineToken(cleanTags.operation ?? cleanExtra.operation) ?? "desktop-main";
    return `Desktop main error (${safeType}: source=${source}, category=${category}, code=${errorCode}${statusPart})`;
  }
  if (component === "demo-gateway") {
    return `Demo gateway error (${safeType}: category=${category}, code=${errorCode}${statusPart})`;
  }
  if (component === "server" || component === "desktop-server" || component === "demo") {
    return `Server exception (${safeType}: category=${category}, code=${errorCode}${statusPart})`;
  }
  return `Diagnostic exception (${safeType}: category=${category}, code=${errorCode}${statusPart})`;
}

function buildSafeMessageSummary(
  rawMessage: string,
  cleanTags: Record<string, string>,
  cleanExtra: Record<string, string | number | boolean | null>,
): string {
  if (cleanTags.diagnostics_test === "true" || cleanExtra.testEvent === true) {
    const target = sanitizeDiagnosticToken(cleanTags.app_component ?? cleanTags.runtime, "runtime", 32);
    return `Sentry diagnostics verification event (${target})`;
  }
  const { category, errorCode, httpStatus } = resolveEventClassification("Error", rawMessage, cleanTags, cleanExtra);
  const statusPart = httpStatus !== null ? `, status=${httpStatus}` : "";
  return `Diagnostic event (category=${category}, code=${errorCode}${statusPart})`;
}

export function sanitizeSentryEvent<T extends Record<string, unknown>>(
  event: T,
  extraSecrets: readonly string[] = [],
): T {
  const clone: Record<string, unknown> = { ...event };

  // Strip identity, host, module inventory, and debug metadata unconditionally.
  delete clone.user;
  delete clone.server_name;
  delete clone.modules;
  delete clone.debug_meta;

  if (isPlainRecord(clone.request)) {
    const safeRequest: Record<string, unknown> = {};
    if (typeof clone.request.method === "string") {
      safeRequest.method = redactSensitiveText(clone.request.method, extraSecrets, 16);
    }
    if (typeof clone.request.url === "string") {
      safeRequest.url = redactSensitiveText(clone.request.url, extraSecrets, 200);
    }
    if (Object.keys(safeRequest).length > 0) {
      clone.request = safeRequest;
    } else {
      delete clone.request;
    }
  }

  let cleanTags: Record<string, string> = {};
  if (isPlainRecord(clone.tags)) {
    for (const [key, value] of Object.entries(clone.tags)) {
      if (!ALLOWED_TAG_KEYS.has(key) || value == null) {
        continue;
      }
      cleanTags[key] = redactSensitiveText(String(value), extraSecrets, 128);
    }
    clone.tags = cleanTags;
  }

  let cleanExtra: Record<string, string | number | boolean | null> = {};
  if (isPlainRecord(clone.extra)) {
    cleanExtra = sanitizePrimitiveRecord(clone.extra, ALLOWED_EXTRA_KEYS, extraSecrets);
    clone.extra = cleanExtra;
  }

  if (isPlainRecord(clone.contexts)) {
    const safeContexts: Record<string, unknown> = {};
    if (clone.type === "feedback" && isPlainRecord(clone.contexts.feedback)) {
      const rawFeedback = clone.contexts.feedback;
      const safeFeedback: Record<string, unknown> = {};
      if (typeof rawFeedback.message === "string") {
        const maxFeedbackLen = DIAGNOSTICS_FEEDBACK_LIMITS.maxDescriptionLength
          + DIAGNOSTICS_FEEDBACK_LIMITS.maxMetadataSummaryLength
          + 200;
        safeFeedback.message = sanitizeUserFeedbackText(rawFeedback.message, maxFeedbackLen, extraSecrets);
      }
      if (typeof rawFeedback.contact_email === "string") {
        const contact = sanitizeFeedbackContact(rawFeedback.contact_email);
        if (contact.email) {
          safeFeedback.contact_email = contact.email;
        }
      }
      if (typeof rawFeedback.name === "string") {
        const safeName = redactSensitiveText(rawFeedback.name, extraSecrets, DIAGNOSTICS_FEEDBACK_LIMITS.maxContactLength);
        if (safeName && safeName !== REDACTED) {
          safeFeedback.name = safeName;
        }
      }
      if (typeof rawFeedback.source === "string") {
        safeFeedback.source = sanitizeDiagnosticToken(rawFeedback.source, "in_app_feedback", 64);
      }
      if (typeof rawFeedback.associated_event_id === "string" && SENTRY_EVENT_ID_RE.test(rawFeedback.associated_event_id.trim())) {
        safeFeedback.associated_event_id = rawFeedback.associated_event_id.trim().toLowerCase();
      }
      safeContexts.feedback = safeFeedback;
    }
    if (isPlainRecord(clone.contexts.diagnostics)) {
      safeContexts.diagnostics = sanitizePrimitiveRecord(
        clone.contexts.diagnostics,
        ALLOWED_EXTRA_KEYS,
        extraSecrets,
      );
    }
    if (isPlainRecord(clone.contexts.os)) {
      safeContexts.os = sanitizePrimitiveRecord(clone.contexts.os, SAFE_OS_KEYS, extraSecrets);
    }
    if (isPlainRecord(clone.contexts.runtime)) {
      safeContexts.runtime = sanitizePrimitiveRecord(clone.contexts.runtime, SAFE_RUNTIME_KEYS, extraSecrets);
    }
    if (isPlainRecord(clone.contexts.trace)) {
      const traceCopy: Record<string, unknown> = {};
      for (const field of ["trace_id", "span_id", "parent_span_id", "op", "status", "origin"]) {
        if (typeof clone.contexts.trace[field] === "string") {
          traceCopy[field] = redactSensitiveText(clone.contexts.trace[field] as string, extraSecrets, 96);
        }
      }
      if (isPlainRecord(clone.contexts.trace.data)) {
        traceCopy.data = sanitizePrimitiveRecord(clone.contexts.trace.data, ALLOWED_SPAN_DATA_KEYS, extraSecrets);
      }
      safeContexts.trace = traceCopy;
    }
    clone.contexts = safeContexts;
  }

  if (clone.type === "feedback") {
    delete clone.request;
    delete clone.breadcrumbs;
  }

  if (isPlainRecord(clone.exception) && Array.isArray(clone.exception.values)) {
    clone.exception = {
      ...clone.exception,
      values: clone.exception.values.map((rawItem) => {
        if (!isPlainRecord(rawItem)) {
          return rawItem;
        }
        const item: Record<string, unknown> = { ...rawItem };
        const safeType = sanitizeErrorType(item.type);
        const rawValue = typeof item.value === "string" ? item.value : "";
        item.type = safeType;
        // Always replace raw exception messages with a fixed classification summary to prevent prompt/prose leakage.
        item.value = buildSafeExceptionSummary(safeType, rawValue, cleanTags, cleanExtra);
        if (isPlainRecord(item.mechanism)) {
          const safeMechanism: Record<string, unknown> = {};
          if (typeof item.mechanism.type === "string") {
            safeMechanism.type = sanitizeDiagnosticToken(item.mechanism.type, "generic", 32);
          }
          if (typeof item.mechanism.handled === "boolean") {
            safeMechanism.handled = item.mechanism.handled;
          }
          item.mechanism = safeMechanism;
        }
        if (isPlainRecord(item.stacktrace) && Array.isArray(item.stacktrace.frames)) {
          item.stacktrace = {
            ...item.stacktrace,
            frames: item.stacktrace.frames.map((rawFrame) => {
              if (!isPlainRecord(rawFrame)) {
                return rawFrame;
              }
              const frame: Record<string, unknown> = { ...rawFrame };
              delete frame.pre_context;
              delete frame.context_line;
              delete frame.post_context;
              delete frame.vars;
              delete frame.raw_function;
              if (typeof frame.filename === "string") {
                frame.filename = sanitizeStackFramePath(frame.filename);
              }
              if (typeof frame.abs_path === "string") {
                frame.abs_path = sanitizeStackFramePath(frame.abs_path);
              }
              if (typeof frame.module === "string") {
                frame.module = redactSensitiveText(frame.module, extraSecrets, 120);
              }
              if (typeof frame.function === "string") {
                const rawFn = frame.function.trim();
                frame.function = /^[A-Za-z0-9_.$<>[\]]{1,120}$/.test(rawFn) ? rawFn : "<anonymous>";
              }
              return frame;
            }),
          };
        }
        return item;
      }),
    };
  }

  if (typeof clone.message === "string") {
    clone.message = buildSafeMessageSummary(clone.message, cleanTags, cleanExtra);
  }
  if (isPlainRecord(clone.logentry)) {
    const rawLogMessage = typeof clone.logentry.formatted === "string"
      ? clone.logentry.formatted
      : typeof clone.logentry.message === "string"
        ? clone.logentry.message
        : "";
    const summary = buildSafeMessageSummary(rawLogMessage, cleanTags, cleanExtra);
    clone.logentry = {
      formatted: summary,
      message: summary,
    };
  }

  if (typeof clone.transaction === "string") {
    clone.transaction = redactSensitiveText(clone.transaction, extraSecrets, 120);
  }

  if (Array.isArray(clone.breadcrumbs)) {
    clone.breadcrumbs = clone.breadcrumbs
      .map((crumb) => isPlainRecord(crumb) ? sanitizeSentryBreadcrumb(crumb, extraSecrets) : null)
      .filter((crumb): crumb is Record<string, unknown> => crumb !== null);
  }

  if (Array.isArray(clone.spans)) {
    clone.spans = clone.spans.map((rawSpan) => {
      if (!isPlainRecord(rawSpan)) {
        return rawSpan;
      }
      return sanitizeSentrySpan(rawSpan, extraSecrets);
    });
  }

  return clone as T;
}

export function sanitizeSentrySpan<T extends Record<string, unknown>>(
  rawSpan: T,
  extraSecrets: readonly string[] = [],
): T {
  const span: Record<string, unknown> = { ...rawSpan };
  if (typeof span.description === "string") {
    span.description = redactSensitiveText(span.description, extraSecrets, 120);
  }
  if (typeof span.name === "string") {
    span.name = redactSensitiveText(span.name, extraSecrets, 120);
  }
  if (isPlainRecord(span.data)) {
    span.data = sanitizePrimitiveRecord(span.data, ALLOWED_SPAN_DATA_KEYS, extraSecrets);
  } else {
    delete span.data;
  }
  if (isPlainRecord(span.attributes)) {
    span.attributes = sanitizePrimitiveRecord(span.attributes, ALLOWED_SPAN_DATA_KEYS, extraSecrets);
  } else {
    delete span.attributes;
  }
  return span as T;
}
