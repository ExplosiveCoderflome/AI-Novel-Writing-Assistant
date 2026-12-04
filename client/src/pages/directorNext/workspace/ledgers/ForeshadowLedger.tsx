import { presentLabel, presentationFallback } from "@/i18n/presentation/labels";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import {useState} from "react";
import type {PayoffLedgerItem} from "@ai-novel/shared/types/payoffLedger";
import type {Selection,WorkspaceBook} from "../model";
import {chapterWindow,payoffStatusLabels} from "./presentation";
import {SavedSources,SourceChapter} from "./SavedSources";

export function ForeshadowLedger({book,items,onSelect}:{book:WorkspaceBook;items:PayoffLedgerItem[];onSelect:(selection:Selection)=>void}) {
  useUiTranslation("directorNext");
  const [status,setStatus]=useState("all");
  const saved=items.filter(item=>item.novelId===book.novel.id);
  const filtered=saved.filter(item=>status==="all" || item.currentStatus===status);
  const plans=book.outlineBinding?.plannedPayoffs ?? [];
  return <>
    {plans.length ? <section className="mb-6 space-y-3" aria-label={uiI18n.t("outlineForeshadowPlansAria", {ns: "directorNext"})}><h3 className="text-base font-semibold"><UiText namespace="directorNext" messageKey="outlinePlansCount" values={{length: (plans.length)}} /></h3><p className="text-xs leading-6 text-muted-foreground">{uiI18n.t("plansNotCountedNote", {ns: "directorNext"})}</p><div className="divide-y divide-border/40">{plans.map(plan=><section key={plan.nodeId} className="space-y-2 py-4"><div className="flex flex-wrap items-center justify-between gap-2"><h4 className="text-sm font-medium">{plan.title}</h4><span className="text-xs text-muted-foreground">{plan.state==="linked" ? uiI18n.t("planLinkedEvidence", {ns: "directorNext"}) : uiI18n.t("planNoEvidence", {ns: "directorNext"})}</span></div><p className="text-sm leading-7"><UiText namespace="directorNext" messageKey="foreshadowSetupDescription" values={{value1: (plan.setupDescription || uiI18n.t("toBeFilled", {ns: "directorNext"}))}} /></p><p className="text-sm leading-7"><UiText namespace="directorNext" messageKey="foreshadowPayoffDescription" values={{value1: (plan.payoffDescription || uiI18n.t("toBeFilled", {ns: "directorNext"}))}} /></p><p className="text-xs leading-6 text-muted-foreground"><UiText namespace="directorNext" messageKey="plannedForeshadowChapterRanges" values={{value1: (plan.setupChapterOrders.length ? plan.setupChapterOrders.map(order=>uiI18n.t("proseChapter68d33e", {ns:"directorNext", from:order})).join(uiI18n.t("profileListSeparator", {ns:"directorNext"})) : uiI18n.t("toBeScheduled", {ns: "directorNext"})), value2: (plan.payoffChapterOrders.length ? plan.payoffChapterOrders.map(order=>uiI18n.t("proseChapter68d33e", {ns:"directorNext", from:order})).join(uiI18n.t("profileListSeparator", {ns:"directorNext"})) : uiI18n.t("toBeScheduled", {ns: "directorNext"}))}} /></p></section>)}</div></section> : null}
    {plans.length ? <h3 className="mb-3 text-base font-semibold">{uiI18n.t("actualManuscriptLedger", {ns: "directorNext"})}</h3> : null}
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-muted-foreground"><UiText namespace="directorNext" messageKey="ledgerTotalsSummary" values={{length: (saved.length), length2: (saved.filter(item=>item.currentStatus==="paid_off").length)}} /></p>
      <label className="flex items-center gap-2 text-sm">{uiI18n.t("statusLabel", {ns: "directorNext"})}<select className="rounded-md border border-input bg-background px-3 py-2" value={status} onChange={event=>setStatus(event.target.value)}><option value="all">{uiI18n.t("allStatusesOption", {ns: "directorNext"})}</option>{Object.entries(payoffStatusLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
    </div>
    {!filtered.length ? <p className="py-10 text-sm leading-7 text-muted-foreground">{saved.length ? uiI18n.t("noForeshadowInStatus", {ns: "directorNext"}) : uiI18n.t("noSavedForeshadowRecords", {ns: "directorNext"})}</p> : null}
    <div className="divide-y divide-border/40">{filtered.map(item=><section key={item.id} className="space-y-3 py-5">
      <div className="flex flex-wrap items-start justify-between gap-2"><h3 className="text-base font-semibold">{item.title}</h3><span className="text-xs text-muted-foreground">{presentLabel(payoffStatusLabels, item.currentStatus, presentationFallback("status"))}</span></div>
      <p className="whitespace-pre-wrap text-sm leading-7">{item.summary}</p>
      <p className="text-xs text-muted-foreground"><UiText namespace="directorNext" messageKey="payoffWindowLabel" values={{value1: (chapterWindow(item.targetStartChapterOrder,item.targetEndChapterOrder))}} /></p>
      {item.statusReason ? <p className="whitespace-pre-wrap text-sm leading-7 text-foreground/80">{item.statusReason}</p> : null}
      <div className="flex flex-wrap gap-x-4 gap-y-2"><SourceChapter book={book} source={{chapterId:item.setupChapterId,chapterOrder:item.firstSeenChapterOrder}} label={uiI18n.t("setupLabel", {ns: "directorNext"})} onSelect={onSelect}/><SourceChapter book={book} source={{chapterId:item.payoffChapterId}} label={uiI18n.t("payoffLabel", {ns: "directorNext"})} onSelect={onSelect}/><SourceChapter book={book} source={{chapterId:item.lastTouchedChapterId,chapterOrder:item.lastTouchedChapterOrder}} label={uiI18n.t("recentChangesLabel", {ns: "directorNext"})} onSelect={onSelect}/></div>
      {item.riskSignals.length ? <ul className="space-y-1 text-sm leading-6 text-warning">{item.riskSignals.map((risk,index)=><li key={index}>{risk.summary}{risk.stale ? uiI18n.t("historicalReminder", {ns: "directorNext"}) : ""}</li>)}</ul> : null}
      <details className="pt-1"><summary className="cursor-pointer text-xs text-muted-foreground">{uiI18n.t("viewSavedEvidenceSources", {ns: "directorNext"})}</summary><div className="pt-4"><SavedSources book={book} evidence={item.evidence} sources={item.sourceRefs} onSelect={onSelect}/></div></details>
    </section>)}</div>
  </>;
}
