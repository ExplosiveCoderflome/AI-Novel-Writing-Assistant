import {appearanceLabels} from "./presentation";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import {useMemo, useState, type CSSProperties} from "react";
import {useQuery} from "@tanstack/react-query";
import {ChartNoAxesGantt, ChevronLeft, ChevronRight, CircleDashed, History, MessageCircle, Moon, UsersRound} from "lucide-react";
import type {DirectorNovelCharacterAppearances} from "@ai-novel/shared/types/director/characterAppearances";
import {getDirectorNovelCharacterAppearances} from "@/api/directorNext";
import {Button} from "@/components/ui/button";
import {InitialScheduleAction} from "./InitialScheduleAction";
import type {Selection, WorkspaceBook} from "../model";
import {appearanceDestination, appearanceTimelinePage, projectCastAppearanceRows, type AppearanceRow} from "./appearanceModel";
import {WorkspaceSurface} from "../WorkspaceSurface";
import "./castTimeline.css";

const eventIcons = {mention: MessageCircle, flashback: History, dream: Moon};
const otherKinds = ["mention", "flashback", "dream"] as const;
const emptyChapters: DirectorNovelCharacterAppearances["chapters"] = [];
const coverageText = {
  unwritten: {get label() { return uiI18n.t("manuscriptPending", {ns:"directorNext"}); }, get short() { return uiI18n.t("navigationUnwritten", {ns:"directorNext"}); }},
  untracked: {get label() { return uiI18n.t("navigationManuscriptNotReviewed", {ns:"directorNext"}); }, get short() { return uiI18n.t("navigationUnreviewed", {ns:"directorNext"}); }},
  recorded: {get label() { return uiI18n.t("navigationManuscriptReviewed", {ns:"directorNext"}); }, get short() { return uiI18n.t("navigationReviewed", {ns:"directorNext"}); }},
};

function coverageRuns(rows: AppearanceRow[]) {
  const runs: {coverage: AppearanceRow["coverage"]; first: number; last: number; length: number}[] = [];
  for (const row of rows) {
    const run = runs.at(-1);
    if (run && run.coverage === row.coverage && run.last + 1 === row.chapterOrder) {
      run.last = row.chapterOrder;
      run.length++;
    } else {
      runs.push({coverage: row.coverage, first: row.chapterOrder, last: row.chapterOrder, length: 1});
    }
  }
  return runs;
}

function isPresent(row?: AppearanceRow) {
  return row?.events.some(event => event.kind === "present") ?? false;
}

function AppearanceCell({row, previous, next, name, onSelect}: {
  row: AppearanceRow; previous?: AppearanceRow; next?: AppearanceRow; name: string; onSelect: (selection: Selection)=>void;
}) {
  useUiTranslation("directorNext");
  const planLabel = row.planned ? uiI18n.t("plannedAppearance", {ns:"directorNext"}) : row.chapterId === null && !row.planSource ? uiI18n.t("navigationAppearanceSchedulePendingac14bf", {ns:"directorNext"})
    : row.planSource ? uiI18n.t("navigationNoInSceneAppearancePlanned", {ns:"directorNext"}) : uiI18n.t("noExplicitAppearanceSchedule", {ns:"directorNext"});
  const events = row.events.map(event => uiI18n.t("navigationAppearanceEventSummary", {ns:"directorNext", label:appearanceLabels[event.kind],summary:event.summary}));
  const coverageLabel = row.coverage === "untracked" ? uiI18n.t("unverifiedAbsenceUnknown", {ns:"directorNext"}) : row.coverage === "unwritten" ? uiI18n.t("manuscriptPending", {ns:"directorNext"}) : "";
  const label = uiI18n.t("navigationChaptera1b951", {ns:"directorNext", name,order:row.chapterOrder,title:row.chapterTitle,details:[planLabel,...events,coverageLabel||(events.length?"":uiI18n.t("navigationNoAppearanceRecorded", {ns:"directorNext"}))].filter(Boolean).join(uiI18n.t("proseSentenceSeparator", {ns:"directorNext"}))});
  const before = previous?.chapterOrder === row.chapterOrder - 1 ? previous : undefined;
  const after = next?.chapterOrder === row.chapterOrder + 1 ? next : undefined;
  return <button type="button" onClick={()=>onSelect(appearanceDestination(row))} title={label} aria-label={label}
    className="cast-cell">
    <span aria-hidden="true" className="cast-track">
      {row.planned && <span className="cast-bar cast-plan" data-start={!before?.planned} data-end={!after?.planned}/>}
    </span>
    <span aria-hidden="true" className="cast-track">
      {isPresent(row) && <span data-appearance-kind="present" className="cast-bar cast-actual" data-start={!isPresent(before)} data-end={!isPresent(after)}/>}
      {row.coverage === "recorded" && !row.events.length && <span className="cast-no-record"/>}
    </span>
    <span aria-hidden="true" className="cast-event-marks">
      {otherKinds.map(kind => {
        if (!row.events.some(event => event.kind === kind)) return null;
        const Icon = eventIcons[kind];
        return <Icon key={kind} data-appearance-kind={kind}/>;
      })}
    </span>
  </button>;
}

export function CastTimelineChart({book, chapters, onSelect}: {
  book: WorkspaceBook; chapters: DirectorNovelCharacterAppearances["chapters"]; onSelect: (selection: Selection)=>void;
}) {
  useUiTranslation("directorNext");
  const [requestedPage, setRequestedPage] = useState<number | null>(null);
  const axis = useMemo(()=>projectCastAppearanceRows(chapters, null, book.planning), [chapters, book.planning]);
  const cast = useMemo(()=>book.materials.characters.map(character=>({character,
    rows: projectCastAppearanceRows(chapters, character.id, book.planning),
  })), [chapters, book.materials.characters, book.planning]);
  const window = appearanceTimelinePage(axis, "latest", requestedPage);
  if (!cast.length) return <p className="text-sm text-muted-foreground">{uiI18n.t("noCharactersInBook", {ns: "directorNext"})}</p>;
  if (!axis.length) return <p className="text-sm text-muted-foreground">{uiI18n.t("noChapterPlanInBook", {ns: "directorNext"})}</p>;
  const start = window.page * 24;
  const range = uiI18n.t("navigationChapters1168df", {ns:"directorNext", from:window.rows[0].chapterOrder,to:window.rows[window.rows.length-1].chapterOrder});
  const pending = axis.filter(row=>row.chapterId === null && !row.planSource).length;
  const unknown = axis.filter(row=>row.coverage === "untracked").length;
  const visibleKinds = otherKinds.filter(kind => window.rows.some(row => row.events.some(event => event.kind === kind)));
  return <figure className="cast-timeline min-w-0 space-y-3" aria-label={uiI18n.t("castAppearanceGanttChart", {ns: "directorNext"})}>
    <figcaption className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div className="flex items-center gap-2 text-sm font-medium">
        <UsersRound aria-hidden="true" className="size-4 text-muted-foreground"/>
        <span><UiText namespace="directorNext" messageKey="castAndChapterCounts" values={{length: (cast.length), length2: (axis.length)}} /></span>
      </div>
      <div className="inline-flex items-center gap-1 rounded-lg bg-muted p-1 text-xs">
        {window.pageCount > 1 && <Button variant="ghost" size="icon" className="size-8" aria-label={uiI18n.t("previousSegment", {ns: "directorNext"})} title={uiI18n.t("previousSegment", {ns: "directorNext"})} disabled={window.page===0} onClick={()=>setRequestedPage(window.page-1)}><ChevronLeft className="size-4"/></Button>}
        <span aria-live="polite" className="px-2 py-1.5 font-medium tabular-nums">{range}</span>
        {window.pageCount > 1 && <Button variant="ghost" size="icon" className="size-8" aria-label={uiI18n.t("nextSegment", {ns: "directorNext"})} title={uiI18n.t("nextSegment", {ns: "directorNext"})} disabled={window.page===window.pageCount-1} onClick={()=>setRequestedPage(window.page+1)}><ChevronRight className="size-4"/></Button>}
      </div>
    </figcaption>
    <div key={window.page} role="region" aria-label={uiI18n.t("castAppearanceChapterAxisRange", {ns: "directorNext", range: uiTextValue((range), "template")})} tabIndex={0}
      className="cast-scroll max-h-[65dvh] overflow-auto overscroll-contain rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <table className="cast-grid" style={{"--cast-columns": window.rows.length} as CSSProperties} aria-label={uiI18n.t("characterChapterAppearanceMatrix", {ns: "directorNext"})}>
        <colgroup><col className="cast-name-column"/><col span={window.rows.length}/></colgroup>
        <thead className="sticky top-0 z-20">
          <tr>
            <th scope="col" rowSpan={2} className="cast-axis-name">{(uiI18n.t("characterColumnHeader", {ns: "directorNext"}) + " ")}<span className="block text-xs font-normal opacity-75">{uiI18n.t("navigationChapters", {ns: "directorNext"})}</span></th>
            {window.rows.map(row => <th key={row.chapterOrder} scope="col" className="cast-tick"
              title={uiI18n.t("navigationChapter", {ns: "directorNext", chapterOrder: uiTextValue((row.chapterOrder), "template"), chapterTitle: uiTextValue((row.chapterTitle), "template"), value3: uiTextValue((row.chapterId === null && !row.planSource ? (" " + uiI18n.t("navigationAppearanceSchedulePending", {ns: "directorNext"})) : ""), "template")})}>
              {row.chapterOrder}{row.chapterId === null && !row.planSource && <CircleDashed className="ml-0.5 inline size-2.5" aria-label={uiI18n.t("navigationAppearanceSchedulePendingac14bf", {ns: "directorNext"})}/>}
            </th>)}
          </tr>
          <tr>{coverageRuns(window.rows).map(run => {
            const {label, short} = coverageText[run.coverage];
            const description = uiI18n.t("navigationChaptersd27202", {ns:"directorNext", range:run.first===run.last?String(run.first):`${run.first}—${run.last}`,label});
            return <td key={run.first} colSpan={run.length} className="cast-coverage" data-coverage={run.coverage} title={description} aria-label={description}>
              <span>{run.length < 3 ? short : label}</span>
            </td>;
          })}</tr>
        </thead>
        <tbody>{cast.map(({character, rows}) => {
          const visible = rows.slice(start, start + window.rows.length);
          const identity = character.role?.trim() || character.identityLabel?.trim();
          return <tr key={character.id}>
            <th scope="row" className="cast-name">
              <button type="button" title={[character.name, identity].filter(Boolean).join(" · ")} onClick={()=>onSelect({kind:"character",id:character.id})}>
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate font-semibold">{character.name}</span>
                  {character.castRole === "protagonist" && <span className="shrink-0 rounded bg-info/10 px-1 text-[10px] font-medium text-info">{uiI18n.t("protagonistBadge", {ns: "directorNext"})}</span>}
                </span>
                {identity && <span className="block truncate text-xs font-normal text-muted-foreground">{identity}</span>}
              </button>
            </th>
            {visible.map((row, index) => <td key={appearanceDestination(row).id}>
              <AppearanceCell row={row} previous={visible[index-1]} next={visible[index+1]} name={character.name} onSelect={onSelect}/>
            </td>)}
          </tr>;
        })}</tbody>
      </table>
    </div>
    <div className="cast-legend" aria-label={uiI18n.t("legendLabel", {ns: "directorNext"})}>
      <span><i aria-hidden="true" className="cast-plan"/>{uiI18n.t("plannedAppearance", {ns: "directorNext"})}</span>
      <span><i aria-hidden="true" className="cast-actual"/>{uiI18n.t("actualAppearance", {ns: "directorNext"})}</span>
      {visibleKinds.map(kind => {
        const Icon = eventIcons[kind];
        return <span key={kind}><Icon aria-hidden="true"/>{appearanceLabels[kind]}</span>;
      })}
      {window.rows.some(row => row.chapterId === null && !row.planSource) && <span><CircleDashed aria-hidden="true"/>{uiI18n.t("navigationSchedulePending", {ns: "directorNext"})}</span>}
      {window.rows.some(row => row.coverage === "recorded") && <span><i aria-hidden="true" className="cast-no-record"/>{uiI18n.t("navigationNoAppearanceRecorded", {ns: "directorNext"})}</span>}
    </div>
    {pending > 0 && <p className="text-xs leading-5 text-muted-foreground"><UiText namespace="directorNext" messageKey="chaptersPendingAppearanceSchedule" values={{pending: (pending)}} /></p>}
    {unknown > 0 && <p className="text-xs leading-5 text-muted-foreground"><UiText namespace="directorNext" messageKey="chaptersUnverifiedAppearanceRecords" values={{unknown: (unknown)}} /></p>}
  </figure>;
}

export function CastTimeline({book, onSelect, preview=false}: {book: WorkspaceBook; onSelect: (selection: Selection)=>void; preview?: boolean}) {
  useUiTranslation("directorNext");
  const query = useQuery({queryKey:["director-character-appearances",book.novel.id,"overview"],
    queryFn:()=>getDirectorNovelCharacterAppearances(book.novel.id), enabled:!preview, retry:false, refetchInterval:10000});
  return <WorkspaceSurface mode="fluid" className="space-y-5 pb-10">
    <header className="flex items-start gap-3">
      <ChartNoAxesGantt aria-hidden="true" className="mt-1 size-6 shrink-0 text-info"/>
      <div><h2 className="text-2xl font-semibold leading-tight">{uiI18n.t("characterTimelineHeading", {ns: "directorNext"})}</h2>
        <p className="mt-1.5 text-sm leading-6 text-muted-foreground">{uiI18n.t("navigationSelectACharacterToViewTheProfileOr", {ns: "directorNext"})}</p>
      </div>
    </header>
    <InitialScheduleAction book={book} preview={preview}/>
    {query.isError ? <p role="alert" className="text-sm text-destructive">{uiI18n.t("appearanceRecordsLoadFailed", {ns: "directorNext"})}<Button variant="ghost" size="sm" onClick={()=>void query.refetch()}>{uiI18n.t("reloadUsage", {ns: "directorNext"})}</Button></p>
      : query.isLoading && !preview ? <p className="text-sm text-muted-foreground">{uiI18n.t("loadingCastAppearanceRecords", {ns: "directorNext"})}</p>
      : <CastTimelineChart key={book.novel.id} book={book} chapters={query.data?.data?.chapters ?? emptyChapters} onSelect={onSelect}/>}
  </WorkspaceSurface>;
}
