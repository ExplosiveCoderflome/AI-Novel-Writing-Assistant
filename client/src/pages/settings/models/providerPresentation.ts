import type { UiMessage } from "@ai-novel/shared/types/api";
import type { ProviderRequestProtocol } from "@ai-novel/shared/types/llm";
import type { ModelRouteRequestProtocol } from "@ai-novel/shared/types/novel";
import type { testLLMConnection } from "../../../api/settings.ts";
import { i18n, presentErrorMessage } from "../../../i18n/index.ts";
import type modelManagement from "../../../i18n/locales/zh-CN/features/settingsPages/modelManagement.ts";

type MessageKey = Exclude<keyof typeof modelManagement, "events">;

export function modelMessage(key: MessageKey, params?: UiMessage["params"]): UiMessage {
  return { key: `settingsPages:modelManagement.${key}`, params };
}

export function modelError(error: unknown, fallback: MessageKey): UiMessage | Error {
  return error instanceof Error ? error : modelMessage(fallback);
}

export function normalizeProviderBaseUrlForComparison(
  value: string | null | undefined,
  fallback?: string | null,
): string {
  const explicit = typeof value === "string" ? value.trim() : "";
  const base = explicit || (typeof fallback === "string" ? fallback.trim() : "");
  if (!base) {
    return "";
  }
  try {
    const url = new URL(base);
    const pathname = url.pathname.replace(/\/+$/, "");
    const credentials = url.username || url.password
      ? `${url.username}${url.password ? `:${url.password}` : ""}@`
      : "";
    const withoutHash = url.hash ? url.href.slice(0, -url.hash.length) : url.href.replace(/#$/, "");
    const search = url.search || (withoutHash.endsWith("?") ? "?" : "");
    const hash = url.hash || (url.href.endsWith("#") ? "#" : "");
    return `${url.protocol}//${credentials}${url.host}${pathname}${search}${hash}`;
  } catch {
    return base.replace(/\/+$/, "");
  }
}

export function sameProviderBaseUrl(
  left: string | null | undefined,
  right: string | null | undefined,
  fallback?: string | null,
): boolean {
  return normalizeProviderBaseUrlForComparison(left, fallback)
    === normalizeProviderBaseUrlForComparison(right, fallback);
}

export function isMissingCustomProviderBaseUrl(input: {
  isCustom?: boolean;
  draftBaseURL?: string | null;
}): boolean {
  if (!input.isCustom) return false;
  return !(typeof input.draftBaseURL === "string" && input.draftBaseURL.trim());
}

export function requiresApiKeyForBaseUrlChange(input: {
  isCreating?: boolean;
  hasApiKey?: boolean;
  isConfigured?: boolean;
  requiresApiKey?: boolean;
  currentBaseURL?: string | null;
  defaultBaseURL?: string | null;
  draftBaseURL?: string | null;
  draftKey?: string | null;
}): boolean {
  if (input.isCreating) return false;
  if (typeof input.draftKey === "string" && input.draftKey.trim()) return false;
  const hasExistingKey = input.hasApiKey ?? (input.requiresApiKey !== false && input.isConfigured === true);
  if (!hasExistingKey) return false;
  // Custom providers mirror currentBaseURL as defaultBaseURL, so a blank draft collapses
  // to "unchanged" here. Callers must also use isMissingCustomProviderBaseUrl to block
  // clearing a custom provider address before save.
  return !sameProviderBaseUrl(input.currentBaseURL, input.draftBaseURL, input.defaultBaseURL);
}

export function applyProviderPreview<T extends { baseURL: string; model: string }>(
  current: T,
  requestedURL: string,
  data?: { models: string[]; resolvedBaseURL?: string } | null,
): T {
  if (!data || current.baseURL.trim() !== requestedURL.trim()) return current;
  return {
    ...current,
    baseURL: data.resolvedBaseURL?.trim() || current.baseURL,
    model: current.model.trim() || data.models[0] || "",
  };
}

export interface ProviderPreviewRequest {
  baseURL: string;
  key?: string;
  authMode?: string;
  requestProtocol?: string;
}

export function previewRequestMatches(
  current: ProviderPreviewRequest,
  requested: ProviderPreviewRequest,
): boolean {
  return current.baseURL.trim() === requested.baseURL.trim()
    && (current.key?.trim() ?? "") === (requested.key?.trim() ?? "")
    && (current.authMode ?? "bearer") === (requested.authMode ?? "bearer")
    && (current.requestProtocol ?? "") === (requested.requestProtocol ?? "");
}

type ProbeResponse = Awaited<ReturnType<typeof testLLMConnection>>;
export type ProviderTestResult = { response: ProbeResponse } | { error: unknown } | null;

export function inferSuggestedProtocolFromBaseUrl(baseURL: string): ProviderRequestProtocol | null {
  const trimmed = baseURL.trim();
  if (!trimmed) return null;
  try {
    const pathname = new URL(trimmed).pathname.replace(/\/+$/u, "");
    if (/\/anthropic(?:\/v1(?:\/messages)?)?$/i.test(pathname) || /\/messages$/i.test(pathname)) {
      return "anthropic";
    }
    return null;
  } catch {
    return null;
  }
}

export function getRecommendedTestProtocol(result: ProviderTestResult): ProviderRequestProtocol | null {
  if (!result || "error" in result) return null;
  const data = result.response.data;
  if (!data?.protocolMismatch || !data.recommendedProtocol) return null;
  return data.recommendedProtocol;
}

export function hasProviderTestProtocolMismatch(result: ProviderTestResult): boolean {
  return getRecommendedTestProtocol(result) !== null;
}

export function formatProviderProtocolLabel(protocol: ModelRouteRequestProtocol | null | undefined): string {
  const t = i18n.getFixedT(null, "settingsPages");
  if (protocol === "anthropic") return t("modelManagement.routePreflight.protocols.anthropic");
  if (protocol === "openai_responses") return t("modelManagement.routePreflight.protocols.openai_responses");
  if (protocol === "openai_compatible") return t("modelManagement.routePreflight.protocols.openai_compatible");
  return t("modelManagement.routePreflight.protocols.auto");
}

export function isProviderTestFailure(result: ProviderTestResult): boolean {
  if (!result) return false;
  if ("error" in result) return true;
  const data = result.response.data;
  if (!data) return false;
  return data.success === false || data.plain?.ok === false || data.structured?.ok === false;
}

export function presentProviderTest(result: ProviderTestResult): string {
  if (!result) return "";
  const t = i18n.getFixedT(null, "settingsPages");
  if ("error" in result) {
    return result.error instanceof Error ? presentErrorMessage(result.error) : t("modelManagement.testFailed");
  }
  const { plain, structured, latency, protocolMismatch, testedProtocol, recommendedProtocol } = result.response.data ?? {};
  let chat: string = t("modelManagement.plainNotTested");
  if (plain) {
    chat = plain.ok
      ? t("routesChatConnectionPassed", { latency: plain.latency == null ? "" : t("routesMs", { latency: plain.latency }) })
      : t("routesChatConnectionFailed", { error: plain.error ?? t("routesUnknownError") });
  }
  const details: string[] = [];
  if (!structured) {
    details.push(t("routesStructuredCheckNotRun"));
  } else if (structured.ok) {
    details.push(t("modelManagement.structuredPassed"));
    if (structured.strategy) details.push(t("modelManagement.structuredStrategy", { strategy: structured.strategy }));
    if (structured.reasoningForcedOff) details.push(t("modelManagement.structuredThinkingOff"));
  } else {
    details.push(t("modelManagement.structuredFailed"));
    if (structured.errorCategory) details.push(t("modelManagement.structuredCategory", { category: structured.errorCategory }));
    if (structured.error) details.push(structured.error);
  }
  const structuredSummary = details.join(" · ");
  const summary = typeof latency === "number"
    ? t("modelManagement.testSummary", { latency, plain: chat, structured: structuredSummary })
    : t("modelManagement.testSummaryWithoutLatency", { plain: chat, structured: structuredSummary });
  if (protocolMismatch && recommendedProtocol && testedProtocol) {
    return `${summary} ${t("modelManagement.testProtocolMismatch", {
      configured: formatProviderProtocolLabel(testedProtocol),
      detected: formatProviderProtocolLabel(recommendedProtocol),
    })}`;
  }
  return summary;
}
