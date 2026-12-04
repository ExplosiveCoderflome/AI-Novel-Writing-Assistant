import {appearanceLabels} from "./presentation";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import {useState} from "react";
import type {CharacterAppearance} from "@ai-novel/shared/types/director/characterAppearances";
import {Button} from "@/components/ui/button";
import {appearanceDestination, appearanceTimelinePage, type AppearanceBoundary, type AppearanceRow, type AppearanceDestination} from "./appearanceModel";

const symbols = {present: "●", mention: "△", flashback: "◆", dream: "☾"};
const eventKinds: CharacterAppearance["kind"][] = ["present", "mention", "flashback", "dream"];
const nodeClass = "relative h-8 w-9 bg-background p-0 text-lg";

function ChapterNode({row, label, symbol, onSelect, active = false}: {
  row: AppearanceRow; label: string; symbol: string; onSelect: (target:AppearanceDestination)=>void; active?: boolean;
}) {
  useUiTranslation("directorNext");
  const description = uiI18n.t("navigationChaptera6128c", {ns:"directorNext", order:row.chapterOrder,title:row.chapterTitle,label});
  return <Button type="button" variant="ghost" size="sm"
    className={`${nodeClass} ${active ? "font-bold text-primary" : "text-muted-foreground"}`}
    aria-label={description} title={description} onClick={()=>onSelect(appearanceDestination(row))}>
    <span aria-hidden="true">{symbol}</span>
  </Button>;
}

export function AppearanceTimeline({rows, boundary, onSelect, reviewOrders}: {
  rows: AppearanceRow[]; boundary: AppearanceBoundary; onSelect: (target:AppearanceDestination)=>void;
  reviewOrders?: ReadonlySet<number>;
}) {
  useUiTranslation("directorNext");
  const [requestedPage, setRequestedPage] = useState<number | null>(null);
  const window = appearanceTimelinePage(rows, boundary, requestedPage);
  if (!window.rows.length) return null;
  const range = uiI18n.t("navigationChapters1168df", {ns:"directorNext", from:window.rows[0].chapterOrder,to:window.rows[window.rows.length-1].chapterOrder});
  return <figure className="min-w-0 max-w-full space-y-3" aria-label={uiI18n.t("characterAppearanceTimeline", {ns: "directorNext"})}>
    <figcaption className="flex flex-wrap items-center justify-between gap-2">
      <h4 className="font-medium">{uiI18n.t("appearanceTimeline", {ns: "directorNext"})}</h4>
      <div className="flex items-center gap-1 text-xs text-muted-foreground">
        {window.pageCount > 1 ? <Button type="button" variant="ghost" size="sm" aria-label={uiI18n.t("viewPreviousChapterSegment", {ns: "directorNext"})}
          disabled={window.page===0} onClick={()=>setRequestedPage(window.page-1)}>{uiI18n.t("previousSegment", {ns: "directorNext"})}</Button> : null}
        <span aria-live="polite">{range}</span>
        {window.pageCount > 1 ? <Button type="button" variant="ghost" size="sm" aria-label={uiI18n.t("viewNextChapterSegment", {ns: "directorNext"})}
          disabled={window.page===window.pageCount-1} onClick={()=>setRequestedPage(window.page+1)}>{uiI18n.t("nextSegment", {ns: "directorNext"})}</Button> : null}
      </div>
    </figcaption>
    <p className="text-xs text-muted-foreground">{uiI18n.t("timelineUsageHint", {ns: "directorNext"})}</p>
    <div className="max-w-full overflow-x-auto overscroll-x-contain rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      role="region" aria-label={uiI18n.t("appearanceChapterAxisRange", {ns: "directorNext", range: uiTextValue((range), "template")})} tabIndex={0}>
      <table className="w-full border-collapse text-center text-xs" aria-label={uiI18n.t("plannedVsManuscriptAppearance", {ns: "directorNext"})}>
        <thead><tr>
          <th scope="col" className="sticky left-0 z-10 min-w-16 bg-background px-2 py-2 text-left font-normal text-muted-foreground">{uiI18n.t("chapterColumnHeader", {ns: "directorNext"})}</th>
          {window.rows.map(row=><th key={appearanceDestination(row).id} scope="col" className="min-w-12 px-1 py-2 font-normal text-muted-foreground">{row.chapterOrder}</th>)}
        </tr></thead>
        <tbody>{["planned", "actual"].map(lane=><tr key={lane}>
          <th scope="row" className="sticky left-0 z-10 bg-background px-2 py-3 text-left align-top font-medium">{lane==="planned" ? uiI18n.t("plannedAppearance", {ns: "directorNext"}) : uiI18n.t("manuscriptRecord", {ns: "directorNext"})}</th>
          {window.rows.map(row=><td key={appearanceDestination(row).id} className="relative px-1 py-3 align-top">
            <span aria-hidden="true" className="absolute inset-x-0 top-7 h-px bg-border/70"/>
            <div className="relative flex flex-col items-center gap-1">
              {lane==="planned" ? row.chapterId === null && !row.planSource
                ? <ChapterNode row={row} label={uiI18n.t("appearanceSchedulePendingViewPlan", {ns: "directorNext"})} symbol="◌" onSelect={onSelect}/>
                : row.planned ? <ChapterNode row={row} label={reviewOrders?.has(row.chapterOrder) ? uiI18n.t("navigationPlannedAppearanceAwaitingReview", {ns: "directorNext"}) : uiI18n.t("plannedAppearance", {ns: "directorNext"})} symbol={reviewOrders?.has(row.chapterOrder) ? "!" : "○"} onSelect={onSelect}/>
                  : <span className="relative inline-flex h-8 items-center bg-background px-2 text-muted-foreground" aria-label={uiI18n.t("noExplicitAppearanceSchedule", {ns: "directorNext"})}>—</span>
                : <>
                  {eventKinds.filter(kind=>row.events.some(event=>event.kind===kind)).map(kind=><ChapterNode key={kind} row={row}
                    label={uiI18n.t("navigationAppearanceEventSummary", {ns:"directorNext", label:appearanceLabels[kind],summary:row.events.find(event=>event.kind===kind)!.summary})} symbol={symbols[kind]} active={kind==="present"} onSelect={onSelect}/>)}
                  {row.coverage!=="recorded" ? <ChapterNode row={row} label={row.coverage==="untracked" ? uiI18n.t("unverifiedAbsenceUnknown", {ns: "directorNext"}) : uiI18n.t("manuscriptPending", {ns: "directorNext"})}
                    symbol={row.coverage==="untracked" ? "?" : "…"} onSelect={onSelect}/>
                    : !row.events.length ? <span className="relative inline-flex h-8 items-center bg-background px-2 text-muted-foreground" aria-label={uiI18n.t("verifiedNoAppearanceRecorded", {ns: "directorNext"})}>—</span> : null}
                </>}
            </div>
          </td>)}
        </tr>)}</tbody>
      </table>
    </div>
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-label={uiI18n.t("diagramLegend", {ns: "directorNext"})}>
      <span>{uiI18n.t("legendPlannedAppearance", {ns: "directorNext"})}</span>
      {window.rows.some(row => reviewOrders?.has(row.chapterOrder)) ? <span>{uiI18n.t("navigationReviewNeeded", {ns: "directorNext"})}</span> : null}
      {eventKinds.map(kind=><span key={kind}>{symbols[kind]} {appearanceLabels[kind]}</span>)}
      <span>{uiI18n.t("legendSchedulePending", {ns: "directorNext"})}</span><span>{uiI18n.t("legendUnverified", {ns: "directorNext"})}</span><span>{uiI18n.t("legendManuscriptPending", {ns: "directorNext"})}</span><span>{uiI18n.t("legendNoMatchingRecord", {ns: "directorNext"})}</span>
    </div>
  </figure>;
}
