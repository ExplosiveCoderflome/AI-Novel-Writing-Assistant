import type { DirectorRuntimeProjection } from "@ai-novel/shared/types/directorRuntime";
import { presentDirectorField } from "@/lib/directorPresentation";
import { getDirectorNodeDisplayKey, getDirectorNodeDisplayLabel } from "@ai-novel/shared/types/directorRuntime";
import { formatDateTime, formatNumber, localizeMessage, i18n as uiI18n } from "@/i18n";

export function cockpitText(key: string, values?: Record<string, string | number>): string {
  return uiI18n.t(`cockpit.${key}`, { ns: "autoDirector", ...values, defaultValue: String(values?.defaultValue ?? "") });
}

export function formatDate(value: string | null | undefined): string {
  return value && Number.isFinite(Date.parse(value)) ? formatDateTime(value) : cockpitText("unavailable");
}

export function formatDuration(value: number | null | undefined): string | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  const seconds = Math.round(value / 1000);
  if (seconds <= 0) return uiI18n.t("lessThanOneSecond", { ns: "autoDirector" });
  if (seconds < 60) return cockpitText("seconds", { seconds });
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest ? cockpitText("minutesSeconds", { minutes, seconds: rest }) : cockpitText("minutes", { minutes });
}

export function formatUsageCount(key: "calls" | "tokens", value: number): string {
  const count = Math.max(0, Math.round(value ?? 0));
  return cockpitText(key, { count, quantity: formatNumber(count) });
}

export function formatUsageLine(usage: {
  llmCallCount: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  durationMs?: number | null;
}): string {
  const duration = formatDuration(usage.durationMs);
  return [
    formatUsageCount("calls", usage.llmCallCount),
    cockpitText("inputTokens", { quantity: formatNumber(Math.max(0, Math.round(usage.promptTokens ?? 0))) }),
    cockpitText("outputTokens", { quantity: formatNumber(Math.max(0, Math.round(usage.completionTokens ?? 0))) }),
    cockpitText("totalTokens", { tokens: formatUsageCount("tokens", usage.totalTokens) }),
    duration ? cockpitText("totalTime", { duration }) : null,
  ].filter(Boolean).join(" · ");
}

export function nodeLabel(input: { label?: string | null; nodeKey?: string | null; fallback?: string }): string {
  const key = getDirectorNodeDisplayKey(input);
  const fallback = getDirectorNodeDisplayLabel({ ...input, fallback: input.fallback || cockpitText("step") });
  return key ? cockpitText(`node.${key.replaceAll(".", "_")}`, { defaultValue: fallback }) : fallback;
}

export function presentDirectorProgressSummary(
  projection: Pick<DirectorRuntimeProjection, "progressSummary" | "progressSummaryParts" | "uiMessages">,
): string | null | undefined {
  if (!projection.progressSummaryParts?.length) return presentDirectorField(projection, "progressSummary");
  const parts = projection.progressSummaryParts.map(part => localizeMessage(part));
  return cockpitText("progress.summary", { parts: parts.join(cockpitText("progress.separator")) });
}
