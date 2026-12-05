import { formatNumber } from "@/i18n";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { Fragment, useState } from "react";
import type { NovelUsagePage } from "@ai-novel/shared/types/llmUsage";
import { InvocationDetail } from "./InvocationDetail";
import { formatUsageDuration, usageTokensPerSecond, formatUsageTokens, usageStageLabel, usageStatusLabel, usageTime } from "../presentation";

export function UsageLogTable({ items, novelId, focusedId, onJump }: { items: NovelUsagePage["items"]; novelId: string; focusedId?: string; onJump: (id: string) => void }) {
  useUiTranslation("novelUsage");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [collapsedFocus, setCollapsedFocus] = useState<string | null>(null);
  const isExpanded = (id: string) => expanded === id || (focusedId === id && collapsedFocus !== id);
  const toggle = (id: string) => {
    const open = isExpanded(id);
    setExpanded(open ? null : id);
    if (focusedId === id) setCollapsedFocus(open ? id : null);
  };
  if (!items.length) return <p className="py-8 text-sm text-muted-foreground">{uiI18n.t("noCallsMatchTheseFilters", {ns: "novelUsage"})}</p>;
  return <div className="overflow-x-auto"><table className="w-full min-w-[1150px] text-left text-xs">
    <thead className="border-b border-border/60 text-muted-foreground"><tr>{[uiI18n.t("presentation.started", {ns: "novelUsage"}), uiI18n.t("presentation.chapterAndStep", {ns: "novelUsage"}), uiI18n.t("presentation.providerAndModel", {ns: "novelUsage"}), uiI18n.t("presentation.inputTokens", {ns: "novelUsage"}), uiI18n.t("presentation.outputTokens", {ns: "novelUsage"}), uiI18n.t("presentation.totalTokens", {ns: "novelUsage"}), uiI18n.t("presentation.durationTtft", {ns: "novelUsage"}), uiI18n.t("presentation.outputTokS", {ns: "novelUsage"}), uiI18n.t("presentation.retriesOutputMode", {ns: "novelUsage"}), uiI18n.t("presentation.callStatus", {ns: "novelUsage"})].map(label => <th key={label} className="px-3 py-3 font-normal first:pl-0">{label}</th>)}</tr></thead>
    <tbody className="divide-y divide-border/50">{items.map(item => <Fragment key={item.invocationId}>
      <tr id={`usage-${item.invocationId}`} className={`align-top ${focusedId === item.invocationId ? "bg-muted/50" : ""}`}>
        <td className="whitespace-nowrap py-4 pr-3">{usageTime(item.startedAt)}</td>
        <td className="max-w-64 px-3 py-4"><p className="font-medium">{item.chapter ? uiI18n.t("chapterOrderWithTitle", {ns: "novelUsage", order: formatNumber(item.chapter.order), title: uiTextValue((item.chapter.title), "template")}) : item.chapterId ? uiI18n.t("chapterInformationNotRecorded", {ns: "novelUsage"}) : uiI18n.t("bookLevelNoChapter", {ns: "novelUsage"})}</p><p className="mt-1 text-muted-foreground">{usageStageLabel(item.stage)}</p>
          <button type="button" className="mt-2 text-primary underline-offset-4 hover:underline" aria-expanded={isExpanded(item.invocationId)} onClick={() => toggle(item.invocationId)}>{isExpanded(item.invocationId) ? uiI18n.t("hideMessagesAndAttemptChain", {ns: "novelUsage"}) : uiI18n.t("viewMessagesAndAttemptChain", {ns: "novelUsage"})}</button>
        </td>
        <td className="max-w-52 break-words px-3 py-4"><p>{item.provider ?? uiI18n.t("providerNotRecorded", {ns: "novelUsage"})}</p><p className="mt-1 text-muted-foreground">{item.model ?? uiI18n.t("modelNotRecorded", {ns: "novelUsage"})}</p></td>
        <td className="whitespace-nowrap px-3 py-4 tabular-nums"><p className="font-medium">{formatUsageTokens(item.promptTokens)}</p><div className="mt-1 space-y-1 text-[11px] text-muted-foreground"><p><UiText namespace="novelUsage" messageKey="hit" values={{value1: (cacheCount(item, "cacheHitTokens"))}} /></p><p><UiText namespace="novelUsage" messageKey="miss" values={{value1: (cacheCount(item, "cacheMissTokens"))}} /></p></div></td>
        <td className="px-3 py-4 tabular-nums">{formatUsageTokens(item.completionTokens)}</td>
        <td className="px-3 py-4 font-medium tabular-nums">{formatUsageTokens(item.totalTokens)}</td>
        <td className="whitespace-nowrap px-3 py-4 tabular-nums">{formatUsageDuration(item.durationMs)}<p className="mt-1 text-muted-foreground">TTFT {formatUsageDuration(item.firstTokenMs)}</p></td>
        <td className="px-3 py-4 tabular-nums" title={uiI18n.t("outputTokensTotalCallDurationInSeconds", {ns: "novelUsage"})}>{usageTokensPerSecond(item.completionTokens, item.durationMs)}</td>
        <td className="px-3 py-4">{uiI18n.t("presentation.retries", {ns:"novelUsage",count:item.attemptNumber - 1,quantity:formatNumber(item.attemptNumber - 1)})}<p className="mt-1 text-muted-foreground">{item.structuredMode ?? uiI18n.t("textOutput", {ns: "novelUsage"})}</p></td>
        <td className="whitespace-nowrap px-3 py-4"><span className={item.status === "failed" ? "text-destructive" : "text-muted-foreground"}>{usageStatusLabel(item.status)}</span></td>
      </tr>
      {isExpanded(item.invocationId) ? <tr><td colSpan={10} className="bg-muted/20 px-4"><InvocationDetail novelId={novelId} invocationId={item.invocationId} onJump={onJump} /></td></tr> : null}
    </Fragment>)}</tbody>
  </table></div>;
}

function cacheCount(item: NovelUsagePage["items"][number], key: "cacheHitTokens" | "cacheMissTokens"): string {
  return item.inputCache.cacheUsageStatus === "invalid" ? uiI18n.t("presentation.statisticsUnavailable", {ns: "novelUsage"}) : item.inputCache.cacheUsageStatus === "reported" ? formatUsageTokens(item.inputCache[key]) : uiI18n.t("presentation.notProvided", {ns: "novelUsage"});
}
