import type { ApiResponse, SSEFrame, UiMessage } from "@ai-novel/shared/types/api";
import { getLocale, i18n } from "./runtime.ts";
import { resources } from "./resources.ts";

function isBundledNamespace(value: string): value is keyof (typeof resources)["zh-CN"] {
  return Object.hasOwn(resources["zh-CN"], value);
}

const LEGACY_MESSAGES: Readonly<Record<string, string>> = {
  "服务器错误，请稍后重试。": "errors:serverError",
  "请求参数校验失败。": "errors:validationFailed",
  "请求体过大，请缩短文本或分段上传。": "errors:bodyTooLarge",
  "请求失败。": "errors:requestFailed",
  "网络连接失败，请检查网络后重试。": "errors:networkUnavailable",
  "请输入有效的访问令牌。": "errors:tokenRequired",
};
const ERROR_CODES: Readonly<Record<string, string>> = {
  INTERNAL_SERVER_ERROR: "errors:serverError",
  REQUEST_BODY_TOO_LARGE: "errors:bodyTooLarge",
  VALIDATION_ERROR: "errors:validationFailed",
};

function descriptorForText(text: string | undefined): UiMessage | undefined {
  const key = text && Object.hasOwn(LEGACY_MESSAGES, text) ? LEGACY_MESSAGES[text] : undefined;
  return key ? {key} : undefined;
}

export function localizeMessage(descriptor: UiMessage | undefined, original = ""): string {
  const fallback = typeof original === "string" && original ? original : typeof descriptor?.fallback === "string" ? descriptor.fallback : "";
  if (!descriptor || typeof descriptor.key !== "string") return fallback;
  const parts = descriptor.key.split(":");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return fallback;
  const [namespace, key] = parts;
  if (!isBundledNamespace(namespace)) return fallback;
  const template: unknown = i18n.getResource(getLocale(), namespace, key) ?? i18n.getResource("zh-CN", namespace, key);
  if (typeof template !== "string") return fallback;
  const params = descriptor.params ?? {};
  if (typeof params !== "object" || Array.isArray(params) || Object.values(params).some(value =>
    !(typeof value === "string" || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))))) return fallback;
  for (const match of template.matchAll(/{{-?\s*([\w.]+)[^}]*}}/g)) {
    if (!Object.hasOwn(params, match[1])) return fallback;
  }
  const message = i18n.t(descriptor.key, {...params, ns: namespace, lng: getLocale(), defaultValue: fallback});
  if (typeof message !== "string") return fallback;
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
  Object.defineProperty(error, "message", { configurable: true, get: () => localizeMessage(descriptor) });
  return error;
}

export function localizeSystemText(text: string): string {
  return localizeMessage(descriptorForText(text), text);
}

export function localizeStreamFrame<T extends SSEFrame>(frame: T): T {
  if (frame.type === "error") return {...frame, error: localizeMessage(frame.uiMessage ?? descriptorForText(frame.error), frame.error)};
  if (frame.type === "run_status" && frame.message) return {...frame, message: localizeMessage(frame.uiMessage ?? descriptorForText(frame.message), frame.message)};
  return frame;
}

export function presentApiError(status: number | undefined, body: Partial<ApiResponse<unknown>> | undefined, transportMessage?: string): {
  title: string; description?: string; isGenericServerError: boolean;
} {
  if (!status) return {title: i18n.t("networkUnavailable", {ns: "errors"}), isGenericServerError: false};
  const rawTitle = typeof body?.error === "string" ? body.error : undefined;
  const rawDetail = typeof body?.message === "string" ? body.message : undefined;
  const codeKey = body?.code && Object.hasOwn(ERROR_CODES, body.code) ? ERROR_CODES[body.code] : undefined;
  const descriptor = body?.uiMessage ?? (codeKey ? {key: codeKey} : descriptorForText(rawTitle));
  const defaultTitle = status >= 500 ? i18n.t("serverError", {ns: "errors"}) : transportMessage || i18n.t("requestFailed", {ns: "errors"});
  const title = localizeMessage(descriptor, rawTitle ?? defaultTitle);
  let description = rawDetail && rawDetail !== rawTitle ? rawDetail : undefined;
  if (Array.isArray(body?.uiDetails) && body.uiDetails.length > 0) {
    const details = body.uiDetails.map(detail => localizeMessage(detail, detail?.fallback)).filter(Boolean);
    if (details.length > 0) description = details.join(" ");
  }
  return {title, description, isGenericServerError: descriptor?.key === "errors:serverError" || (status >= 500 && !rawTitle && !descriptor)};
}

export function presentErrorMessage(error: Error): string {
  const {response, uiMessage} = error as Error & {
    response?: { status?: number; data?: Partial<ApiResponse<unknown>> };
    uiMessage?: UiMessage;
  };
  return response && typeof response === "object"
    ? presentApiError(response.status, response.data, error.message).title
    : localizeMessage(uiMessage, error.message);
}
