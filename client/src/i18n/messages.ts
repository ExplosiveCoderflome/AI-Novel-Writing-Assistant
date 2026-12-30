import type { ApiResponse, SSEFrame, UiMessage } from "@ai-novel/shared/types/api";
import { getLocale, i18n } from "./runtime.ts";
import { DEFAULT_LOCALE } from "./locale.ts";
import { resources } from "./resources.ts";
import { explainModelError } from "@ai-novel/shared/errors";

function isBundledNamespace(value: string): value is keyof (typeof resources)[typeof DEFAULT_LOCALE] {
  return Object.hasOwn(resources[DEFAULT_LOCALE], value);
}

const LEGACY_MESSAGES: Readonly<Record<string, string>> = {
  "服务器错误，请稍后重试。": "errors:serverError",
  "请求参数校验失败。": "errors:validationFailed",
  "请求体过大，请缩短文本或分段上传。": "errors:bodyTooLarge",
  "请求体不是合法的 JSON。": "errors:invalidJson",
  "请求失败。": "errors:requestFailed",
  "网络连接失败，请检查网络后重试。": "errors:networkUnavailable",
  "请输入有效的访问令牌。": "errors:tokenRequired",
};
const ERROR_CODES: Readonly<Record<string, string>> = {
  INTERNAL_SERVER_ERROR: "errors:serverError",
  REQUEST_BODY_TOO_LARGE: "errors:bodyTooLarge",
  INVALID_JSON: "errors:invalidJson",
  VALIDATION_ERROR: "errors:validationFailed",
};

function descriptorForText(text: string | undefined): UiMessage | undefined {
  const key = text && Object.hasOwn(LEGACY_MESSAGES, text) ? LEGACY_MESSAGES[text] : undefined;
  return key ? {key} : undefined;
}

// Extra business facts may accompany a descriptor. Translation controls are never
// part of that contract, unless the template explicitly uses their name as text.
const TRANSLATOR_OPTIONS = new Set([
  "lng", "lngs", "fallbackLng", "ns", "defaultValue", "keySeparator", "nsSeparator",
  "context", "ordinal", "returnDetails", "returnObjects", "joinArrays", "postProcess",
  "replace", "interpolation", "skipInterpolation", "keyPrefix",
]);

export function localizeMessage(descriptor: UiMessage | undefined, original = ""): string {
  const fallback = typeof original === "string" && original ? original : typeof descriptor?.fallback === "string" ? descriptor.fallback : "";
  if (!descriptor || typeof descriptor.key !== "string") return fallback;
  const parts = descriptor.key.split(":");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return fallback;
  const [namespace, key] = parts;
  if (!isBundledNamespace(namespace)) return fallback;
  const params = descriptor.params ?? {};
  if (typeof params !== "object" || Array.isArray(params) || Object.values(params).some(value =>
    !(typeof value === "string" || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))))) return fallback;

  const options = { ns: namespace, lng: getLocale(), count: typeof params.count === "number" ? params.count : undefined };
  // Resolve the same plural variant and fallback language that the user will see.
  if (!i18n.exists(key, { ...options, returnObjects: false })) return fallback;
  const template: unknown = i18n.t(key, { ...options, skipInterpolation: true, defaultValue: "" });
  if (typeof template !== "string") return fallback;
  const variables = new Set<string>();
  let valid = true;
  // i18next merges interpolation data into Intl options, even with its replace option.
  // Pass only the selected primitive, so business fields cannot change the locale or format.
  const message = template.replace(/{{-?\s*([\w.]+)\s*(?:,\s*([^}]+?))?\s*}}/g, (_, name: string, formatter?: string) => {
    variables.add(name);
    const value = params[name];
    if (!Object.hasOwn(params, name) || (formatter === "number" && typeof value !== "number")) {
      valid = false;
      return "";
    }
    return formatter ? i18n.format(value, formatter, options.lng) : String(value);
  });
  if (!valid || Object.keys(params).some(name => TRANSLATOR_OPTIONS.has(name) && !variables.has(name))) return fallback;
  if (!Array.isArray(descriptor.fieldPath) || descriptor.fieldPath.length === 0) return message;
  const path = descriptor.fieldPath.filter(segment => typeof segment === "string" || typeof segment === "number")
    .map(segment => typeof segment === "number"
      ? i18n.t("itemIndex", {ns: "validation", index: segment + 1})
      : i18n.t(`fields.${segment}`, {ns: "validation", defaultValue: segment}))
    .join(" / ");
  return path ? i18n.t("fieldMessage", {ns: "validation", path, message}) : message;
}

export function createUiMessageError(descriptor: UiMessage): Error {
  const error = new Error();
  Object.defineProperty(error, "uiMessage", {value: descriptor});
  Object.defineProperty(error, "message", { configurable: true, get: () => localizeMessage(descriptor) });
  return error;
}

export function localizeSystemText(text: string): string {
  return localizeMessage(descriptorForText(text), text);
}

export function localizeStreamFrame<T extends SSEFrame>(frame: T): T {
  if (frame.type === "error") return {...frame, error: localizeMessage(frame.uiMessage ?? descriptorForText(frame.error) ?? explainModelError(frame.error)?.uiMessage, frame.error)};
  if (frame.type === "run_status" && (frame.message || frame.uiMessage)) {
    const message = localizeMessage(frame.uiMessage ?? descriptorForText(frame.message), frame.message);
    return message ? { ...frame, message } : frame;
  }
  return frame;
}

export function presentApiError(status: number | undefined, body: Partial<ApiResponse<unknown>> | undefined, transportMessage?: string, transportCode?: string): {
  title: string; description?: string; isGenericServerError: boolean;
} {
  if (!status) return {title: i18n.t(["ECONNABORTED", "ETIMEDOUT"].includes(transportCode ?? "") ? "requestTimeout" : "networkUnavailable", {ns: "errors"}), isGenericServerError: false};
  const rawTitle = typeof body?.error === "string" && body.error ? body.error : undefined;
  const rawDetail = typeof body?.message === "string" ? body.message : undefined;
  const codeKey = body?.code && Object.hasOwn(ERROR_CODES, body.code) ? ERROR_CODES[body.code] : undefined;
  const providerMessage = explainModelError({message: rawTitle, cause: rawDetail, code: body?.code})?.uiMessage;
  const descriptor = body?.uiMessage ?? providerMessage ?? descriptorForText(rawTitle) ?? (!rawTitle && codeKey ? {key: codeKey} : undefined);
  const defaultTitle = status >= 500 ? i18n.t("serverError", {ns: "errors"}) : transportMessage || i18n.t("requestFailed", {ns: "errors"});
  const title = localizeMessage(descriptor, rawTitle) || defaultTitle;
  let description = !providerMessage && rawDetail && rawDetail !== rawTitle ? rawDetail : undefined;
  if (Array.isArray(body?.uiDetails) && body.uiDetails.length > 0) {
    const details = body.uiDetails.map(detail => localizeMessage(detail, detail?.fallback));
    if (!rawDetail || details.every(Boolean)) description = details.filter(Boolean).join(" ") || description;
  }
  return {title, description, isGenericServerError: descriptor?.key === "errors:serverError" || (status >= 500 && !rawTitle && !descriptor)};
}

export function presentErrorMessage(error: Error): string {
  const {response, uiMessage, details, status} = error as Error & {
    response?: { status?: number; data?: Partial<ApiResponse<unknown>> };
    uiMessage?: UiMessage;
    details?: unknown;
    status?: number;
  };
  if (!response || typeof response !== "object") {
    const detailMessage = details && typeof details === "object" && !Array.isArray(details)
      ? (details as { uiMessage?: UiMessage }).uiMessage
      : undefined;
    if (uiMessage || detailMessage) {
      if (typeof status === "number" && details && typeof details === "object" && !Array.isArray(details)) {
        const { title, description } = presentApiError(status, details as Partial<ApiResponse<unknown>>, error.message);
        return description ? `${title} ${description}` : title;
      }
      return localizeMessage(uiMessage ?? detailMessage, error.message);
    }
    return localizeMessage(explainModelError({
      message: error.message, cause: error.cause, code: (error as Error & {code?: string}).code,
    })?.uiMessage, error.message);
  }
  const { title, description } = presentApiError(response.status, response.data, error.message);
  return description ? `${title} ${description}` : title;
}
