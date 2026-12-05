import { presentLabel, presentationFallback } from "@/i18n/presentation/labels";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import {useState} from "react";
import { AlertTriangle, ChevronRight } from "lucide-react";
import type {PayoffLedgerItem} from "@ai-novel/shared/types/payoffLedger";
import type {Selection,WorkspaceBook} from "../model";
import {chapterWindow,payoffStatusLabels} from "./presentation";
import {SavedSources,SourceChapter} from "./SavedSources";

function payoffStatusTone(status: string): string {
  switch (status) {
    case "paid_off":
      return "bg-success/15 text-success";
    case "setup":
    case "hinted":
      return "bg-info/15 text-info";
    case "pending_payoff":
      return "bg-primary/12 text-primary";
    case "overdue":
    case "failed":
      return "bg-warning/15 text-warning";
    default:
      return "bg-muted text-muted-foreground";
  }
}

export function ForeshadowLedger({book,items,onSelect}:{book:WorkspaceBook;items:PayoffLedgerItem[];onSelect:(selection:Selection)=>void}) {
  useUiTranslation("directorNext");
  const [status,setStatus]=useState("all");
  const saved=items.filter(item=>item.novelId===book.novel.id);
  const filtered=saved.filter(item=>status==="all" || item.currentStatus===status);
  const plans=book.outlineBinding?.plannedPayoffs ?? [];
  const counts = new Map<string, number>();
  for (const item of saved) {
    counts.set(item.currentStatus, (counts.get(item.currentStatus) ?? 0) + 1);
  }
  const statusEntries = Object.entries(payoffStatusLabels);

  return <div className="space-y-6">
    {plans.length ? <section className="space-y-3" aria-label={uiI18n.t("outlineForeshadowPlansAria", {ns: "directorNext"})}>
      <div className="space-y-1">
        <h3 className="text-base font-semibold"><UiText namespace="directorNext" messageKey="outlinePlansCount" values={{length: (plans.length)}} /></h3>
        <p className="text-xs leading-6 text-muted-foreground">{uiI18n.t("plansNotCountedNote", {ns: "directorNext"})}</p>
      </div>
      <div className="grid grid-cols-1 gap-3 [@container_(min-width:48rem)]:grid-cols-2">
        {plans.map(plan=><section key={plan.nodeId} className="space-y-2 rounded-xl bg-muted/25 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-sm font-semibold text-foreground">{plan.title}</h4>
            <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${plan.state==="linked" ? "bg-success/15 text-success" : "bg-background/80 text-muted-foreground"}`}>{plan.state==="linked" ? uiI18n.t("planLinkedEvidence", {ns: "directorNext"}) : uiI18n.t("planNoEvidence", {ns: "directorNext"})}</span>
          </div>
          <p className="text-sm leading-6 text-foreground/85"><UiText namespace="directorNext" messageKey="foreshadowSetupDescription" values={{value1: (plan.setupDescription || uiI18n.t("toBeFilled", {ns: "directorNext"}))}} /></p>
          <p className="text-sm leading-6 text-foreground/85"><UiText namespace="directorNext" messageKey="foreshadowPayoffDescription" values={{value1: (plan.payoffDescription || uiI18n.t("toBeFilled", {ns: "directorNext"}))}} /></p>
          <p className="text-xs leading-5 text-muted-foreground"><UiText namespace="directorNext" messageKey="plannedForeshadowChapterRanges" values={{value1: (plan.setupChapterOrders.length ? plan.setupChapterOrders.map(order=>uiI18n.t("proseChapter68d33e", {ns:"directorNext", from:order})).join(uiI18n.t("profileListSeparator", {ns:"directorNext"})) : uiI18n.t("toBeScheduled", {ns: "directorNext"})), value2: (plan.payoffChapterOrders.length ? plan.payoffChapterOrders.map(order=>uiI18n.t("proseChapter68d33e", {ns:"directorNext", from:order})).join(uiI18n.t("profileListSeparator", {ns:"directorNext"})) : uiI18n.t("toBeScheduled", {ns: "directorNext"}))}} /></p>
        </section>)}
      </div>
    </section> : null}

    <div className="space-y-4">
      {plans.length ? <h3 className="text-base font-semibold">{uiI18n.t("actualManuscriptLedger", {ns: "directorNext"})}</h3> : null}
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground"><UiText namespace="directorNext" messageKey="ledgerTotalsSummary" values={{length: (saved.length), length2: (saved.filter(item=>item.currentStatus==="paid_off").length)}} /></p>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={uiI18n.t("ledgerFilterStatusAria", {ns: "directorNext"})}>
          <button
            type="button"
            data-status-filter="all"
            aria-pressed={status === "all"}
            onClick={() => setStatus("all")}
            className={`inline-flex items-center rounded-full px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${status === "all" ? "bg-primary text-primary-foreground" : "bg-muted/45 text-foreground/80 hover:bg-muted"}`}
          >
            {uiI18n.t("ledgerAllWithCount", {ns: "directorNext", count: saved.length})}
          </button>
          {statusEntries.map(([value, label]) => {
            const count = counts.get(value) ?? 0;
            const active = status === value;
            return (
              <button
                key={value}
                type="button"
                data-status-filter={value}
                aria-pressed={active}
                onClick={() => setStatus(value)}
                className={`inline-flex items-center rounded-full px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${active ? "bg-primary text-primary-foreground" : count > 0 ? "bg-muted/45 text-foreground/85 hover:bg-muted" : "bg-muted/25 text-muted-foreground hover:bg-muted/45"}`}
              >
                {uiI18n.t("ledgerStatusWithCount", {ns: "directorNext", label, count})}
              </button>
            );
          })}
        </div>
      </div>

      {!filtered.length ? <p className="rounded-xl bg-muted/20 px-4 py-8 text-center text-sm leading-7 text-muted-foreground">{saved.length ? uiI18n.t("noForeshadowInStatus", {ns: "directorNext"}) : uiI18n.t("noSavedForeshadowRecords", {ns: "directorNext"})}</p> : null}

      <div className="space-y-3">{filtered.map(item=><section key={item.id} className="space-y-3 rounded-xl bg-muted/20 p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <h3 className="text-base font-semibold text-foreground">{item.title}</h3>
          <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${payoffStatusTone(item.currentStatus)}`}>{presentLabel(payoffStatusLabels, item.currentStatus, presentationFallback("status"))}</span>
        </div>
        <p className="whitespace-pre-wrap text-sm leading-7 text-foreground/85">{item.summary}</p>
        <p className="text-xs text-muted-foreground"><UiText namespace="directorNext" messageKey="payoffWindowLabel" values={{value1: (chapterWindow(item.targetStartChapterOrder,item.targetEndChapterOrder))}} /></p>
        {item.statusReason ? <p className="whitespace-pre-wrap rounded-lg bg-background/60 px-3 py-2 text-sm leading-6 text-foreground/80">{item.statusReason}</p> : null}
        <div className="flex flex-wrap items-center gap-2"><SourceChapter book={book} source={{chapterId:item.setupChapterId,chapterOrder:item.firstSeenChapterOrder}} label={uiI18n.t("setupLabel", {ns: "directorNext"})} onSelect={onSelect}/><SourceChapter book={book} source={{chapterId:item.payoffChapterId}} label={uiI18n.t("payoffLabel", {ns: "directorNext"})} onSelect={onSelect}/><SourceChapter book={book} source={{chapterId:item.lastTouchedChapterId,chapterOrder:item.lastTouchedChapterOrder}} label={uiI18n.t("recentChangesLabel", {ns: "directorNext"})} onSelect={onSelect}/></div>
        {item.riskSignals.length ? <ul className="space-y-1.5 rounded-lg bg-warning/10 p-3 text-sm leading-6 text-warning">{item.riskSignals.map((risk,index)=><li key={index} className="flex items-start gap-2"><AlertTriangle aria-hidden="true" className="mt-1 size-3.5 shrink-0" /><span>{risk.summary}{risk.stale ? uiI18n.t("historicalReminder", {ns: "directorNext"}) : ""}</span></li>)}</ul> : null}
        <details className="group pt-1"><summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-md py-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground [&::-webkit-details-marker]:hidden">{uiI18n.t("viewSavedEvidenceSources", {ns: "directorNext"})}<ChevronRight aria-hidden="true" className="size-3.5 shrink-0 transition-transform duration-150 group-open:rotate-90" /></summary><div className="pt-3"><SavedSources book={book} evidence={item.evidence} sources={item.sourceRefs} onSelect={onSelect}/></div></details>
      </section>)}</div>
    </div>
  </div>;
}
