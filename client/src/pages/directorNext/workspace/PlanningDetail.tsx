import { useEffect, useMemo, useState } from "react";
import type { VolumeTensionCurveReviewItem } from "@ai-novel/shared/types/director/volumeTensionCurve";
import {assetFieldLabel} from "./presentation";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import {VolumeSummaryText} from "./reading/VolumeSummaryEmphasis";
import { hasChapterProse } from "@ai-novel/shared/types/director/workspaceStatus";
import type { Selection, WorkspaceBook } from "./model";
import { buildStoryDirectory, beatSelection, chapterSelection } from "./planning";
import { Button } from "@/components/ui/button";
import { AssetSection, SavedFields } from "./assets/sections";
import { ChapterContractPreview, ChapterTaskDescription } from "./assets/ChapterContractPreview";
import type { VolumeBeat, VolumeChapterPlan, VolumePlan } from "@ai-novel/shared/types/novel";
import { VolumeTensionCurveCard } from "./planning/VolumeTensionCurveCard";
import type { CharacterForwardPlanNotice } from "@ai-novel/shared/types/characterForwardAdjustment";
import { WorkspaceSurface } from "./WorkspaceSurface";

export interface ChapterPlanningContext {
  volume: VolumePlan | null;
  beat: VolumeBeat | null;
  plan: VolumeChapterPlan | null;
  unlinkedToVolume: boolean;
  characterNotice: CharacterForwardPlanNotice | null;
  reviewReady: boolean;
}

export function resolveChapterPlanningContext(book: WorkspaceBook, chapterId: string): ChapterPlanningContext {
  const tree = buildStoryDirectory(book, book.planning);
  const group = tree.volumes.find((item) => item.chapters.some((row) => row.chapter?.id === chapterId));
  if (!group) {
    return {
      volume: null,
      beat: null,
      plan: null,
      unlinkedToVolume: Boolean(book.planning),
      characterNotice: null,
      reviewReady: false,
    };
  }
  const entry = group.chapters.find((row) => row.chapter?.id === chapterId);
  const beatGroup = group.beats.find((item) => item.beat.key === entry?.plan?.beatKey);
  const plan = entry?.plan ?? null;
  const characterNotice = book.characterForwardPlanNotices?.find((item) => item.planId === plan?.id) ?? null;
  const reviewReady = Boolean(
    characterNotice
    && book.reviewContexts?.some((context) => context.type === "chapter_task_sheet" && context.chapterId === characterNotice.planId),
  );
  return {
    volume: group.volume,
    beat: beatGroup?.beat ?? null,
    plan,
    unlinkedToVolume: false,
    characterNotice,
    reviewReady,
  };
}

export function PlanningDetail({book,selected,onSelect,onOpenChapterReview}: {
  book:WorkspaceBook;selected:Selection;onSelect:(item:Selection)=>void;onOpenChapterReview?:()=>void;
}) {
  useUiTranslation("directorNext");
  const [curveViewport, setCurveViewport] = useState<string>("all");
  const [showRevealCurve, setShowRevealCurve] = useState<boolean>(false);
  const [tensionReview, setTensionReview] = useState<{ volumeId: string; items: VolumeTensionCurveReviewItem[] } | null>(null);
  const tree = useMemo(() => buildStoryDirectory(book,book.planning), [book]);
  const group = selected.kind === "chapter"
    ? undefined
    : tree.volumes.find(item => selected.kind === "volume" ? item.volume.id === selected.id
      : selected.kind === "beat" ? item.volume.id === selected.volumeId
      : item.chapters.some(row => selected.kind === "plan" && row.plan?.id === selected.id));
  useEffect(() => {
    if (selected.kind === "beat") {
      setCurveViewport(selected.id);
    } else if (selected.kind === "volume") {
      setCurveViewport("all");
    }
  }, [selected]);
  if (selected.kind === "chapter" || !group) {
    return null;
  }
  const entry = group.chapters.find(row => selected.kind === "plan" && row.plan?.id === selected.id);
  const beatGroup = group.beats.find(row => selected.kind === "beat" ? row.beat.key === selected.id : row.beat.key === entry?.plan?.beatKey);
  const beat = beatGroup?.beat;
  const volume = group.volume;
  const chapters = selected.kind === "beat" ? beatGroup?.chapters ?? [] : group.chapters;
  const targets = entry?.plan;
  const notice = book.characterForwardPlanNotices?.find(item => item.planId === targets?.id);
  const reviewReady = !!notice && book.reviewContexts?.some(context => context.type === "chapter_task_sheet" && context.chapterId === notice.planId);
  const goal = <SavedFields labelFor={assetFieldLabel} lead fields={[["plotGoal",targets?.purpose],["chapterSummary",targets?.summary],["coreEvent",targets?.exclusiveEvent],["endingStateLabel",targets?.endingState]]}/>;
  return <WorkspaceSurface mode="fluid" className="pb-5">
    <nav aria-label={uiI18n.t("storyAttribution", {ns: "directorNext"})} className="mb-4 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <button className="hover:text-primary focus-visible:underline" onClick={()=>onSelect({kind:"volume",id:volume.id})}>{volume.title}</button>
      {beat ? <><span>/</span><button className="hover:text-primary focus-visible:underline" onClick={()=>onSelect(beatSelection(volume.id,beat))}>{beat.title || beat.label}</button></> : entry ? <span>{uiI18n.t("beatPendingLink", {ns: "directorNext"})}</span> : null}
      {entry ? <span><UiText namespace="directorNext" messageKey="chapterOrderSuffix" values={{chapterOrder: (entry.plan?.chapterOrder)}} /></span> : null}
    </nav>
    {notice ? <div className="mb-4 space-y-2 rounded-md bg-muted/40 p-3 text-sm">
      <p>{uiI18n.t("assetsReviewNeededThisChapterPlanInvolvesAdjustedCharacters", {ns: "directorNext"})}</p>
      {reviewReady && onOpenChapterReview ? <Button size="sm" variant="outline" onClick={onOpenChapterReview}>{uiI18n.t("assetsOpenChapterConfirmation", {ns: "directorNext"})}</Button>
        : <p className="text-xs text-muted-foreground">{uiI18n.t("assetsReviewThisChapterSPlanAndEditIt", {ns: "directorNext"})}</p>}
    </div> : null}
    <h2 className="mb-4 text-2xl font-semibold">{selected.kind === "volume" ? volume.title : selected.kind === "beat" ? beat?.title || beat?.label : targets?.title}</h2>
    {selected.kind === "volume" ? <>
      <SavedFields labelFor={assetFieldLabel} lead fields={[["discussionVolumeSummary",volume.summary,<VolumeSummaryText id={volume.id} text={volume.summary}/>],["discussionReaderPromise",volume.mainPromise],["primaryPressure",volume.primaryPressureSource]]}/>
      {volume.climax || volume.payoffType ? <AssetSection title={uiI18n.t("assetsVolumeClimaxAndResolution", {ns: "directorNext"})}><SavedFields labelFor={assetFieldLabel} fields={[["discussionVolumeClimax",volume.climax],["volumePayoff",volume.payoffType]]}/></AssetSection> : null}
      <h3 className="mt-5 text-sm font-medium"><UiText namespace="directorNext" messageKey="beatCount" values={{length: (group.beats.length)}} /></h3>
      {group.beats.map(({beat,chapters})=><button key={beat.key} onClick={()=>onSelect(beatSelection(volume.id,beat))} className="flex w-full justify-between gap-3 border-b border-border/30 py-3 text-left text-sm hover:text-primary"><span>{beat.title || beat.label}</span><span className="text-xs text-muted-foreground"><UiText namespace="directorNext" messageKey="readableChapters" values={{length: (chapters.filter(row=>hasChapterProse(row.chapter)).length), length2: (chapters.length)}} /></span></button>)}
      {!group.beats.length ? <p className="py-3 text-sm text-muted-foreground">{uiI18n.t("beatsPendingPlanning", {ns: "directorNext"})}</p> : null}
    </> : selected.kind === "beat" ? <>
      <SavedFields labelFor={assetFieldLabel} lead fields={[["assetsPlotDirection",beat?.summary],["assetsSuggestedChapterRange",beat?.chapterSpanHint]]}/>
      {beat?.mustDeliver.length ? <section className="py-3"><h3 className="mb-2 text-sm font-medium">{uiI18n.t("mustDeliver_e445de", {ns: "directorNext"})}</h3><ul className="list-disc space-y-2 pl-5">{beat.mustDeliver.map((item,index)=><li key={index} className="leading-7">{item}</li>)}</ul></section> : null}
    </> : <><p className="mb-3 text-sm text-muted-foreground">{uiI18n.t("chapterPlanPendingManuscript", {ns: "directorNext"})}</p>{goal}{targets?.taskSheet ? entry?.chapter ? <ChapterTaskDescription novelId={book.novel.id} chapterId={entry.chapter.id} revision={JSON.stringify([targets,entry.chapter.updatedAt])} text={targets.taskSheet}/> : <AssetSection title={uiI18n.t("taskDescription", {ns: "directorNext"})}><p className="whitespace-pre-wrap text-sm leading-7">{targets.taskSheet}</p></AssetSection> : null}</>}
    {selected.kind === "volume" || selected.kind === "beat" ? (
      <VolumeTensionCurveCard
        novelId={book.novel.id}
        volume={volume}
        rows={group.chapters}
        beats={group.beats.map((item) => item.beat)}
        viewportKey={curveViewport}
        onViewportChange={setCurveViewport}
        showRevealCurve={showRevealCurve}
        onShowRevealCurve={setShowRevealCurve}
        onSelect={onSelect}
        reviewItems={tensionReview?.volumeId === volume.id ? tensionReview.items : null}
        onReviewItems={(items) => setTensionReview(items?.length ? { volumeId: volume.id, items } : null)}
      />
    ) : null}
    {selected.kind !== "plan" ? <section className="mt-5"><h3 className="text-sm font-medium">{uiI18n.t("belongingChapter", {ns: "directorNext"})}</h3>{chapters.map(row=><button key={row.plan?.id} onClick={()=>onSelect(chapterSelection(row))} className="flex w-full items-center justify-between gap-3 border-b border-border/30 py-3 text-left text-sm hover:text-primary"><span><UiText namespace="directorNext" messageKey="chapterOrderWithValue" values={{chapterOrder: (row.plan?.chapterOrder), value2: (row.chapter?.title ?? row.plan?.title)}} /></span><span className="shrink-0 text-xs text-muted-foreground">{hasChapterProse(row.chapter) ? uiI18n.t("readable", {ns: "directorNext"}) : uiI18n.t("manuscriptPending", {ns: "directorNext"})}</span></button>)}{!chapters.length ? <p className="py-3 text-sm text-muted-foreground">{uiI18n.t("noChapterPlans", {ns: "directorNext"})}</p> : null}</section> : null}
    {entry?.chapter ? <ChapterContractPreview novelId={book.novel.id} chapterId={entry.chapter.id}
      revision={JSON.stringify([targets,entry.chapter.updatedAt])}/> : null}
  </WorkspaceSurface>;
}
