import type { UiMessage } from "@ai-novel/shared/types/api";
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

type ProbeResponse = Awaited<ReturnType<typeof testLLMConnection>>;
export type ProviderTestResult = { response: ProbeResponse } | { error: unknown } | null;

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
  const { plain, structured, latency } = result.response.data ?? {};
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
  if (typeof latency === "number") {
    return t("modelManagement.testSummary", { latency, plain: chat, structured: structuredSummary });
  }
  return t("modelManagement.testSummaryWithoutLatency", { plain: chat, structured: structuredSummary });
}
