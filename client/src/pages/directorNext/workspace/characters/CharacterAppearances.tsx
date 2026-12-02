import {appearanceLabels} from "./presentation";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import {useQuery} from "@tanstack/react-query";
import type {VolumePlanDocument} from "@ai-novel/shared/types/novel";
import {getDirectorCharacterAppearances} from "@/api/directorNext";
import {Button} from "@/components/ui/button";
import {appearanceDestination, projectAppearanceRows, summarizeAppearances, visibleAppearances, type AppearanceBoundary, type AppearanceRow, type AppearanceDestination} from "./appearanceModel";
import {AppearanceTimeline} from "./AppearanceTimeline";
import type { CharacterForwardPlanNotice } from "@ai-novel/shared/types/characterForwardAdjustment";

const chapterLabel = (order: number | null) => order === null ? uiI18n.t("navigationNoRecords", {ns:"directorNext"}) : uiI18n.t("navigationChapter4f120c", {ns:"directorNext", order});

export function AppearanceList({rows, boundary, onSelect, reviewOrders}: {
  rows: AppearanceRow[]; boundary: AppearanceBoundary; onSelect: (target:AppearanceDestination)=>void;
  reviewOrders?: ReadonlySet<number>;
}) {
  useUiTranslation("directorNext");
  if (boundary === null) return <p className="text-sm text-muted-foreground">{uiI18n.t("selectChapterOrLatestState", {ns: "directorNext"})}</p>;
  const stats = summarizeAppearances(rows, boundary);
  const visible = visibleAppearances(rows, boundary);
  const recorded = visible.filter(row => row.events.length > 0);
  const planned = visible.filter(row => row.planned);
  const unknown = visible.filter(row => row.coverage === "untracked").length;
  const pending = visible.filter(row => row.chapterId === null && !row.planSource).length;
  const awaitingProse = visible.length > 0 && visible.every(row=>row.coverage === "unwritten");
  return <div className="min-w-0 space-y-4 text-sm leading-6">
    <dl className="flex flex-wrap gap-x-6 gap-y-2">
      <div><dt className="text-muted-foreground">{uiI18n.t("firstRecordedAppearance", {ns: "directorNext"})}</dt><dd>{chapterLabel(stats.first)}</dd></div>
      <div><dt className="text-muted-foreground">{uiI18n.t("mostRecentAppearance", {ns: "directorNext"})}</dt><dd>{chapterLabel(stats.last)}</dd></div>
      <div><dt className="text-muted-foreground">{uiI18n.t("actualAppearanceChapterCount", {ns: "directorNext"})}</dt><dd>{awaitingProse ? uiI18n.t("awaitingManuscriptGeneration", {ns: "directorNext"}) : uiI18n.t("characterChapterCountLabel", {ns: "directorNext", valueCount: uiTextValue((stats.count), "template")})}</dd></div>
    </dl>
    {pending > 0 ? <p className="text-sm text-muted-foreground"><UiText namespace="directorNext" messageKey="pendingAppearanceSchedulesInRange" values={{pending: (pending)}} /></p> : null}
    <AppearanceTimeline key={String(boundary)} rows={rows} boundary={boundary} onSelect={onSelect} reviewOrders={reviewOrders}/>
    <div><h4 className="font-medium">{uiI18n.t("plannedAppearanceChapters", {ns: "directorNext"})}</h4>
      <p className="text-xs text-muted-foreground">{uiI18n.t("plannedAppearanceSourceNote", {ns: "directorNext"})}</p>
      {planned.length ? <div className="mt-2 flex flex-wrap gap-1">{planned.map(row=><Button key={appearanceDestination(row).id} size="sm" variant="ghost" onClick={()=>onSelect(appearanceDestination(row))}><UiText namespace="directorNext" messageKey="characterReviewChapterSummary" values={{chapterOrder: (row.chapterOrder), value2: (reviewOrders?.has(row.chapterOrder) ? " " + uiI18n.t("navigationReviewNeededbdcb92",{ns:"directorNext"}) : "")}} /></Button>)}</div>
        : <p className="mt-2 text-muted-foreground">{pending > 0 ? uiI18n.t("appearanceSchedulePendingTasks", {ns: "directorNext"}) : uiI18n.t("noExplicitScheduleInRange", {ns: "directorNext"})}</p>}
    </div>
    {stats.missed.length > 0 ? <p className="text-muted-foreground"><UiText namespace="directorNext" messageKey="plannedButUnconfirmedAppearance" values={{value1: (stats.missed.join(uiI18n.t("profileListSeparator", {ns:"directorNext"})))}} /></p> : null}
    {unknown > 0 ? <p className="text-xs text-muted-foreground"><UiText namespace="directorNext" messageKey="chaptersMissingAppearanceRecords" values={{unknown: (unknown)}} /></p> : null}
    {recorded.length ? <ol className="divide-y divide-border/40">{recorded.map(row=><li key={appearanceDestination(row).id} className="space-y-2 py-3">
      <Button variant="ghost" size="sm" className="-ml-3" onClick={()=>onSelect(appearanceDestination(row))}><UiText namespace="directorNext" messageKey="chapterNumberAndTitle" values={{chapterOrder: (row.chapterOrder), chapterTitle: (row.chapterTitle)}} /></Button>
      {row.events.map(event=><div key={event.kind} className="space-y-1"><p><span className="mr-2 text-xs text-muted-foreground">{appearanceLabels[event.kind]}</span>{event.summary}</p>
        <details className="text-xs text-muted-foreground"><summary className="cursor-pointer">{uiI18n.t("manuscriptEvidence", {ns: "directorNext"})}</summary><p className="mt-1 whitespace-pre-wrap">{event.evidence}</p></details></div>)}
    </li>)}</ol> : <p className="text-muted-foreground">{uiI18n.t("noVerifiedAppearanceRecords", {ns: "directorNext"})}</p>}
  </div>;
}

export function CharacterAppearances({novelId, characterId, boundary, onSelect, planning, preview=false, notices}: {
  novelId: string; characterId: string; boundary: AppearanceBoundary; onSelect: (target:AppearanceDestination)=>void; planning?:VolumePlanDocument; preview?:boolean;
  notices?: CharacterForwardPlanNotice[];
}) {
  useUiTranslation("directorNext");
  const query = useQuery({queryKey: ["director-character-appearances", novelId, characterId],
    queryFn: ()=>getDirectorCharacterAppearances(novelId,characterId), enabled: !preview, retry:false, refetchInterval:10000});
  return <section className="min-w-0 space-y-3 py-5"><h3 className="text-sm font-semibold">{uiI18n.t("characterAppearanceTimeline_2d6229", {ns: "directorNext"})}</h3>
    {query.isError ? <p role="alert" className="text-sm text-destructive">{uiI18n.t("appearanceRecordsLoadFailed", {ns: "directorNext"})}<Button variant="ghost" size="sm" onClick={()=>void query.refetch()}>{uiI18n.t("reloadUsage", {ns: "directorNext"})}</Button></p>
      : query.isLoading && !preview ? <p className="text-sm text-muted-foreground">{uiI18n.t("loadingAppearanceRecords", {ns: "directorNext"})}</p>
      : <AppearanceList key={characterId} rows={projectAppearanceRows(query.data?.data?.chapters ?? [],planning,characterId)} boundary={boundary} onSelect={onSelect}
        reviewOrders={new Set(notices?.filter(notice => notice.characterIds.includes(characterId)).map(notice => notice.chapterOrder))}/>}
  </section>;
}
