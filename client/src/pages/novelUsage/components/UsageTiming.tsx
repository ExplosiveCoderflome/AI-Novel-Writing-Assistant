import { formatNumber, getLocale } from "@/i18n";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { NovelUsagePage } from "@ai-novel/shared/types/llmUsage";
import { formatUsageDuration, usageStageLabel } from "../presentation";

const colors = ["bg-primary", "bg-sky-500", "bg-amber-500", "bg-violet-500", "bg-emerald-500"];
export function UsageTiming({ data, onJump }: { data: NovelUsagePage; onJump: (id: string) => void }) {
  useUiTranslation("novelUsage");
  const timing = data.timing;
  return <section aria-label={uiI18n.t("callDuration", {ns: "novelUsage"})} className="space-y-4 border-b border-border/60 pb-5">
    <div className="flex flex-wrap gap-6 text-sm"><p><UiText namespace="novelUsage" messageKey="presentation.averageDuration" values={{duration:<strong className="tabular-nums">{formatUsageDuration(timing.averageMs)}</strong>}} /></p><p><UiText namespace="novelUsage" messageKey="presentation.slowestDuration" values={{duration:timing.slowest ? <button type="button" className="text-primary underline underline-offset-4" onClick={() => onJump(timing.slowest!.invocationId)}><UiText namespace="novelUsage" messageKey="viewCall" values={{value1:formatUsageDuration(timing.slowest.durationMs)}} /></button> : uiI18n.t("notProvidedStatus", {ns:"novelUsage"})}} /></p></div>
    <p className="text-xs text-muted-foreground">{uiI18n.t("durationAndStepStatisticsCoverAllTimedCallsMatching", {ns: "novelUsage"})}</p>
    <details><summary className="cursor-pointer text-sm font-medium">{uiI18n.t("viewStepDurationByChapter", {ns: "novelUsage"})}</summary>
      <div className="mt-4 space-y-5">{timing.chapters.map(row => {
        const total = row.steps.reduce((sum, step) => sum + step.durationMs, 0), chapter = data.facets.chapters.find(ch => ch.id === row.chapterId);
        return <div key={row.chapterId ?? "book"} className="space-y-2 text-xs"><p>{chapter ? uiI18n.t("chapterOrderWithTitle", {ns: "novelUsage", order: formatNumber(chapter.order), title: uiTextValue((chapter.title), "template")}) : uiI18n.t("bookLevelNoChapter", {ns: "novelUsage"})}{row.steps[0] ? <span className="ml-3 text-muted-foreground"><UiText namespace="novelUsage" messageKey="slowestStep" values={{value1: (usageStageLabel(row.steps[0].stage)), value2: (formatUsageDuration(row.steps[0].durationMs))}} /></span> : null}</p>
          <div className="flex h-3 overflow-hidden rounded bg-muted" role="img" aria-label={row.steps.map(step => `${usageStageLabel(step.stage)} ${formatUsageDuration(step.durationMs)}`).join(getLocale() === "en" ? "; " : "；")}>{row.steps.map((step, index) => <div key={step.stage ?? "unknown"} className={colors[index % colors.length]} style={{ width: `${total ? step.durationMs / total * 100 : 0}%` }} title={`${usageStageLabel(step.stage)} ${formatUsageDuration(step.durationMs)}`} />)}</div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">{row.steps.map((step, index) => <span key={step.stage ?? "unknown"}><span className={`mr-1 inline-block h-2 w-2 rounded-full ${colors[index % colors.length]}`} />{usageStageLabel(step.stage)} {formatUsageDuration(step.durationMs)}</span>)}</div>
        </div>;
      })}</div>
    </details>
  </section>;
}
