import { presentLabel, presentationFallback } from "@/i18n/presentation/labels";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import {useState} from "react";
import { AlertTriangle, ChevronRight } from "lucide-react";
import {Select, SelectContent, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import type {DirectorWorkspaceLedgers} from "@ai-novel/shared/types/director/workspace";
import type {Selection,WorkspaceBook} from "../model";
import {characterResources} from "./model";
import {chapterWindow,resourceEventLabels,resourceFunctionLabels,resourceStatusLabels} from "./presentation";
import {SavedSources,SourceChapter} from "./SavedSources";

const ALL_CHARACTERS_VALUE = "__all__";

function resourceStatusTone(status: string): string {
  switch (status) {
    case "available":
      return "bg-success/15 text-success";
    case "hidden":
    case "borrowed":
    case "transferred":
      return "bg-info/15 text-info";
    case "lost":
    case "damaged":
    case "destroyed":
    case "stale":
      return "bg-warning/15 text-warning";
    case "consumed":
    default:
      return "bg-muted text-muted-foreground";
  }
}

export function ResourceLedger({book,data,characterId,onSelect}:{book:WorkspaceBook;data:DirectorWorkspaceLedgers;characterId?:string;onSelect:(selection:Selection)=>void}) {
  useUiTranslation("directorNext");
  const [status,setStatus]=useState("all");
  const saved=characterResources(data.resources,book.novel.id,characterId);
  const filtered=saved.filter(item=>status==="all" || item.status===status);
  const counts = new Map<string, number>();
  for (const item of saved) {
    counts.set(item.status, (counts.get(item.status) ?? 0) + 1);
  }
  const statusEntries = Object.entries(resourceStatusLabels);

  return <div className="space-y-5">
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <div className="flex items-center gap-2.5">
          <span className="shrink-0 text-xs font-medium text-muted-foreground">{uiI18n.t("characterColumnHeader", {ns: "directorNext"})}</span>
          <Select
            value={characterId ?? ALL_CHARACTERS_VALUE}
            onValueChange={value => onSelect(value === ALL_CHARACTERS_VALUE ? {kind:"resources"} : {kind:"character_resources",id:value})}
          >
            <SelectTrigger className="h-9 min-w-[11rem] max-w-xs rounded-lg" aria-label={uiI18n.t("characterColumnHeader", {ns: "directorNext"})}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_CHARACTERS_VALUE}>{uiI18n.t("allBookResources", {ns: "directorNext"})}</SelectItem>
              {book.materials.characters.map(character => (
                <SelectItem key={character.id} value={character.id}>{character.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <p className="text-xs leading-6 text-muted-foreground"><UiText namespace="directorNext" messageKey="resourceCountNotice" values={{length: (saved.length)}} /></p>
      </div>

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

    {!filtered.length ? <p className="rounded-xl bg-muted/20 px-4 py-8 text-center text-sm leading-7 text-muted-foreground">{saved.length ? uiI18n.t("noResourcesInState", {ns: "directorNext"}) : uiI18n.t("noSavedResourceRecords", {ns: "directorNext"})}</p> : null}

    <div className="space-y-3">{filtered.map(item=><section key={item.id} className="space-y-3 rounded-xl bg-muted/20 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="text-base font-semibold text-foreground">{item.name}</h3>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${resourceStatusTone(item.status)}`}>{presentLabel(resourceStatusLabels, item.status, presentationFallback("status"))}</span>
          <span className="inline-flex items-center rounded-full bg-background/80 px-2.5 py-0.5 text-xs font-medium text-muted-foreground">{presentLabel(resourceFunctionLabels, item.narrativeFunction, presentationFallback("purpose"))}</span>
        </div>
      </div>
      <p className="whitespace-pre-wrap text-sm leading-7 text-foreground/85">{item.summary}</p>
      <dl className="grid grid-cols-1 gap-x-6 gap-y-2 rounded-lg bg-background/65 px-3 py-2.5 text-xs leading-6 [@container_(min-width:30rem)]:grid-cols-2 [@container_(min-width:56rem)]:grid-cols-4">
        <div><dt className="inline text-muted-foreground">{uiI18n.t("holderLabel", {ns: "directorNext"})}</dt><dd className="inline font-medium text-foreground/90">{item.holderCharacterName || uiI18n.t("notLabeled", {ns: "directorNext"})}</dd></div>
        <div><dt className="inline text-muted-foreground">{uiI18n.t("ownerLabel", {ns: "directorNext"})}</dt><dd className="inline font-medium text-foreground/90">{item.ownerName || uiI18n.t("notLabeled", {ns: "directorNext"})}</dd></div>
        <div><dt className="inline text-muted-foreground">{uiI18n.t("readerKnowsLabel", {ns: "directorNext"})}</dt><dd className="inline font-medium text-foreground/90">{item.readerKnows ? uiI18n.t("yes", {ns: "directorNext"}) : uiI18n.t("no", {ns: "directorNext"})}</dd></div>
        <div><dt className="inline text-muted-foreground">{uiI18n.t("holderKnowsLabel", {ns: "directorNext"})}</dt><dd className="inline font-medium text-foreground/90">{item.holderKnows ? uiI18n.t("yes", {ns: "directorNext"}) : uiI18n.t("no", {ns: "directorNext"})}</dd></div>
      </dl>
      {item.constraints.length ? <ul className="space-y-1 text-sm leading-7 text-foreground/85">{item.constraints.map((constraint,index)=><li key={index}><UiText namespace="directorNext" messageKey="usageConstraint" values={{constraint: (constraint)}} /></li>)}</ul> : null}
      <p className="text-xs text-muted-foreground"><UiText namespace="directorNext" messageKey="expectedUsageScope" values={{value1: (chapterWindow(item.expectedUseStartChapterOrder,item.expectedUseEndChapterOrder))}} /></p>
      <div className="flex flex-wrap items-center gap-2"><SourceChapter book={book} source={{chapterId:item.introducedChapterId,chapterOrder:item.introducedChapterOrder}} label={uiI18n.t("firstAppearance", {ns: "directorNext"})} onSelect={onSelect}/><SourceChapter book={book} source={{chapterId:item.lastTouchedChapterId,chapterOrder:item.lastTouchedChapterOrder}} label={uiI18n.t("recentChangesLabel", {ns: "directorNext"})} onSelect={onSelect}/></div>
      {item.riskSignals.length ? <ul className="space-y-1.5 rounded-lg bg-warning/10 p-3 text-sm leading-6 text-warning">{item.riskSignals.map((risk,index)=><li key={index} className="flex items-start gap-2"><AlertTriangle aria-hidden="true" className="mt-1 size-3.5 shrink-0" /><span>{risk.summary}{risk.stale ? uiI18n.t("historicalReminder", {ns: "directorNext"}) : ""}</span></li>)}</ul> : null}
      <details className="group pt-1"><summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-md py-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground [&::-webkit-details-marker]:hidden">{uiI18n.t("viewChangesEvidenceSources", {ns: "directorNext"})}<ChevronRight aria-hidden="true" className="size-3.5 shrink-0 transition-transform duration-150 group-open:rotate-90" /></summary><div className="space-y-4 pt-3"><SavedSources book={book} evidence={item.evidence} sources={item.sourceRefs} onSelect={onSelect}/>
        <section><h4 className="mb-2.5 text-xs font-medium text-muted-foreground">{uiI18n.t("resourceChangeLog", {ns: "directorNext"})}</h4>{data.resourceEvents.filter(event=>event.resourceId===item.id).map(event=><div key={event.id} className="mb-3 space-y-1.5 rounded-lg bg-background/60 p-3"><p className="text-sm font-medium">{presentLabel(resourceEventLabels, event.eventType, presentationFallback("event"))}</p><p className="whitespace-pre-wrap text-sm leading-6 text-foreground/85">{event.summary}</p>{event.evidence.map((evidence,index)=><p key={index} className="text-xs leading-6 text-muted-foreground">{evidence}</p>)}<SourceChapter book={book} source={event} onSelect={onSelect}/></div>)}{!data.resourceEvents.some(event=>event.resourceId===item.id) ? <p className="text-sm text-muted-foreground">{uiI18n.t("noSavedChangeRecords", {ns: "directorNext"})}</p> : null}</section>
      </div></details>
    </section>)}</div>

    {data.pendingResources.length ? <details className="group rounded-xl bg-muted/30 p-4" open><summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-semibold text-foreground [&::-webkit-details-marker]:hidden"><UiText namespace="directorNext" messageKey="pendingResourcesCount" values={{length: (data.pendingResources.length)}} /><ChevronRight aria-hidden="true" className="ml-auto size-4 shrink-0 text-muted-foreground transition-transform duration-150 group-open:rotate-90" /></summary><p className="mt-2.5 text-xs leading-6 text-muted-foreground">{uiI18n.t("pendingResourcesNotice", {ns: "directorNext"})}</p><div className="mt-3 space-y-2.5">{data.pendingResources.map(proposal=><section key={proposal.id} className="space-y-2 rounded-lg bg-background/70 p-3.5"><p className="text-sm font-medium">{proposal.summary}</p><ul className="space-y-1 text-xs leading-6 text-muted-foreground">{proposal.validationNotes.map((note,index)=><li key={index}>{note}</li>)}{proposal.evidence.map((evidence,index)=><li key={`e${index}`}><UiText namespace="directorNext" messageKey="evidenceLabel" values={{evidence: (evidence)}} /></li>)}</ul><SourceChapter book={book} source={proposal} onSelect={onSelect}/></section>)}</div></details> : null}
  </div>;
}
