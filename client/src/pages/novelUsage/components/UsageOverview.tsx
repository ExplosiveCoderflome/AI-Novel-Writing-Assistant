import { formatNumber } from "@/i18n";
import { usageBreakdownLabel } from "../presentation";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { NovelUsagePage, NovelUsageSummary } from "@ai-novel/shared/types/llmUsage";
import { formatUsageTokens, usageCoverageNotes, usageTime } from "../presentation";

export function UsageOverview({ data }: { data: NovelUsagePage }) {
  useUiTranslation("novelUsage");
  const summary = data.summary;
  return <section aria-label={uiI18n.t("recordedUsageForThisBook", {ns: "novelUsage"})} className="space-y-5 border-b border-border/60 pb-6">
    <h2 className="text-sm font-semibold">{uiI18n.t("recordedUsageForThisBook", {ns: "novelUsage"})}</h2>
    <dl className="grid grid-cols-2 gap-x-8 gap-y-5 lg:grid-cols-4">
      <Metric label={uiI18n.t("totalTokens", {ns: "novelUsage"})} value={summary.totalTokens} />
      <div><Metric label={uiI18n.t("inputTokens", {ns: "novelUsage"})} value={summary.promptTokens} /><div className="mt-2 space-y-1 text-xs text-muted-foreground tabular-nums">
        <p><UiText namespace="novelUsage" messageKey="cacheHit" values={{value1: (formatUsageTokens(summary.cacheHitTokens))}} /></p>
        <p><UiText namespace="novelUsage" messageKey="cacheMiss" values={{value1: (formatUsageTokens(summary.cacheMissTokens))}} /></p>
      </div></div>
      <Metric label={uiI18n.t("outputTokens", {ns: "novelUsage"})} value={summary.completionTokens} />
      <div><dt className="text-xs text-muted-foreground">{uiI18n.t("recordedCalls", {ns: "novelUsage"})}</dt><dd className="mt-2 text-2xl font-semibold tabular-nums"><UiText namespace="novelUsage" messageKey="presentation.recordedCalls" count={summary.recordedCallCount} values={{quantity:formatNumber(summary.recordedCallCount)}} /></dd><p className="mt-2 text-xs text-muted-foreground"><UiText namespace="novelUsage" messageKey="failedCallsPartialResponses" values={{failedCallCount: formatNumber(summary.failedCallCount), partialCallCount: formatNumber(summary.partialCallCount)}} /></p></div>
    </dl>
    <div className="space-y-1 text-xs leading-relaxed text-muted-foreground">
      <p>{uiI18n.t("totalTokensIncludeInputAndOutputCacheHitsAnd", {ns: "novelUsage"})}</p>
      <p>{uiI18n.t("theLogShowsFinishedCallsUsageForAnOngoing", {ns: "novelUsage"})}</p>
      <p><UiText namespace="novelUsage" messageKey="historicalCallsWithoutRecordsCannotBeCountedUsageNot" values={{value1: (data.firstRecordedAt ? uiI18n.t("earliestRecordedCall", {ns: "novelUsage", value1: uiTextValue((usageTime(data.firstRecordedAt)), "template")}) : uiI18n.t("thisBookHasNoIndividualCallRecords", {ns: "novelUsage"}))}} /></p>
      {usageCoverageNotes(summary).map(note => <p key={note}>{note}</p>)}
    </div>
    {data.chapterBreakdown.length ? <details className="pt-2">
      <summary className="cursor-pointer text-sm font-medium">{uiI18n.t("viewUsageByChapter", {ns: "novelUsage"})}</summary>
      <div className="mt-3 overflow-x-auto"><table className="w-full text-left text-xs tabular-nums"><thead className="text-muted-foreground"><tr><th className="py-2 font-normal">{uiI18n.t("chapterScope", {ns: "novelUsage"})}</th><th className="px-3 font-normal">{uiI18n.t("calls2", {ns: "novelUsage"})}</th><th className="px-3 font-normal">{uiI18n.t("inputLabel", {ns: "novelUsage"})}</th><th className="px-3 font-normal">{uiI18n.t("outputLabel", {ns: "novelUsage"})}</th><th className="px-3 font-normal">{uiI18n.t("totalTokens", {ns: "novelUsage"})}</th></tr></thead><tbody className="divide-y divide-border/50">{data.chapterBreakdown.map(row => <tr key={row.chapterId ?? "book"}><td className="py-3">{usageBreakdownLabel(row.chapterId,data.facets.chapters)}{row.unknownUsageCallCount || row.partialCallCount ? <span className="ml-2 text-muted-foreground">{uiI18n.t("incompleteStatistics", {ns: "novelUsage"})}</span> : null}</td><td className="px-3">{formatNumber(row.recordedCallCount)}</td><td className="px-3">{formatUsageTokens(row.promptTokens)}</td><td className="px-3">{formatUsageTokens(row.completionTokens)}</td><td className="px-3">{formatUsageTokens(row.totalTokens)}</td></tr>)}</tbody></table></div>
    </details> : null}
  </section>;
}

function Metric({label, value}: {label: string; value: NovelUsageSummary["totalTokens"]}) {
  useUiTranslation("novelUsage");
  return <div><dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-2 text-2xl font-semibold tabular-nums">{formatUsageTokens(value)}</dd></div>;
}
