import {assetFieldLabel} from "./presentation";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue, localizeMessage } from "@/i18n";
import {VolumeSummaryText} from "./reading/VolumeSummaryEmphasis";
import {parseChapterScenePlan} from "@ai-novel/shared/types/chapterLengthControl";
import type {SavedReview} from "./review";
import {readableChapter, type WorkspaceBook} from "./model";
import {ReadingDisplaySettings, readingTextStyle, type ReadingDisplayPreferences} from "./reading";
import {OutlinePreparationReview} from "./OutlinePreparationReview";
import {Button} from "@/components/ui/button";
import {BookPeakMapSection} from "./assets/BookPeakMapSection";
import {AssetSection, SavedFields} from "./assets/sections";

function Field({label,value}:{label:string;value?:string|number|null}) {
  useUiTranslation("directorNext");
  return value != null && value !== "" ? <section className="py-2"><h3 className="mb-1 text-sm font-semibold">{label}</h3><p className="whitespace-pre-wrap break-words text-sm leading-7 text-foreground/80">{value}</p></section> : null;
}
function Scenes({value,targetWordCount}:{value?:string|null;targetWordCount?:number|null}) {
  useUiTranslation("directorNext");
  const plan=parseChapterScenePlan(value,{targetWordCount});
  if (!plan) return <Field label={uiI18n.t("sceneArrangement", {ns: "directorNext"})} value={value}/>;
  return <section className="py-3"><h3 className="text-sm font-medium"><UiText namespace="directorNext" messageKey="sceneArrangementCount" values={{length: (plan.scenes.length)}} /></h3>{plan.scenes.map((scene,index)=><section key={scene.key} className="mt-4 border-t border-border/40 pt-4">
    <h4 className="font-medium">{index+1}. {scene.title}</h4>
    <Field label={uiI18n.t("sceneGoalLabel", {ns: "directorNext"})} value={scene.purpose}/><Field label={uiI18n.t("mustAdvance", {ns: "directorNext"})} value={scene.mustAdvance.join("\n")}/><Field label={uiI18n.t("preserveContent", {ns: "directorNext"})} value={scene.mustPreserve.join("\n")}/>
    <Field label={uiI18n.t("entryStateLabel", {ns: "directorNext"})} value={scene.entryState}/><Field label={uiI18n.t("exitStateLabel", {ns: "directorNext"})} value={scene.exitState}/><Field label={uiI18n.t("resistanceLabel", {ns: "directorNext"})} value={scene.resistance}/><Field label={uiI18n.t("turnLabel", {ns: "directorNext"})} value={scene.turn}/><Field label={uiI18n.t("emotionalShift", {ns: "directorNext"})} value={scene.emotionalShift}/><Field label={uiI18n.t("readerTakeaway", {ns: "directorNext"})} value={scene.readerValue}/><Field label={uiI18n.t("avoidExpansion", {ns: "directorNext"})} value={scene.forbiddenExpansion.join("\n")}/><Field label={uiI18n.t("targetWordCountLabel", {ns: "directorNext"})} value={scene.targetWordCount}/>
  </section>)}</section>;
}

export function ReviewDetail({book,review,readingDisplay,onReadingDisplayChange,onOpenChapter,onEditChapter}:{book:WorkspaceBook;review:SavedReview;readingDisplay:ReadingDisplayPreferences;onReadingDisplayChange:(next:ReadingDisplayPreferences)=>void;onOpenChapter?:(chapterId:string)=>void;onEditChapter?:(chapterId:string)=>void}) {
  useUiTranslation("directorNext");
  const reviewPlans = review.plans ?? (review.plan ? [review.plan] : []);
  const latest = onOpenChapter && !review.chapters?.length
    ? book.chapters.filter(readableChapter).sort((a,b)=>b.order-a.order)[0] : undefined;
  return <article className="mx-auto max-w-[42rem] px-2 pb-8 sm:px-6" aria-label={uiI18n.t("stageCreationResult", {ns: "directorNext"})}>
    <p className="mb-3 text-xs text-muted-foreground">{uiI18n.t("viewStageResults", {ns: "directorNext"})}</p>
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-2xl font-semibold">{localizeMessage(review.labelUiMessage,review.label)}</h2>
      {latest ? <Button size="sm" variant="outline" onClick={()=>onOpenChapter?.(latest.id)}><UiText namespace="directorNext" messageKey="assetsReadTheLatestManuscriptChapter" values={{order: (latest.order)}} /></Button> : null}
      {review.chapters?.length ? <ReadingDisplaySettings preferences={readingDisplay} onChange={onReadingDisplayChange} previewText={review.chapters[0].content}/> : null}
    </div>
    {review.error ? <p role="alert" className="text-sm text-destructive">{localizeMessage(review.errorUiMessage,review.error)}</p> : review.notice ? <p role="status" className="text-sm leading-6 text-muted-foreground">{localizeMessage(review.noticeUiMessage,review.notice)}</p> : <>
      <OutlinePreparationReview book={book} review={review}/>
      {reviewPlans.map((chapter,index) => <details open={index===0} key={chapter.id} className="border-t border-border/40 py-3">
        <summary className="cursor-pointer text-lg font-medium"><UiText namespace="directorNext" messageKey="chapterPlanHeading" values={{chapterOrder: (chapter.chapterOrder), title: (chapter.title)}} /></summary>
        <div className="py-4"><SavedFields labelFor={assetFieldLabel} lead fields={[["plotGoal",chapter.purpose],["chapterSummary",chapter.summary],["coreEvent",chapter.exclusiveEvent],["endingStateLabel",chapter.endingState]]}/></div>
        <Field label={uiI18n.t("chapterTaskLabel", {ns: "directorNext"})} value={chapter.taskSheet}/><Field label={uiI18n.t("targetWordCountLabel", {ns: "directorNext"})} value={chapter.targetWordCount}/><Field label={uiI18n.t("avoidLabel", {ns: "directorNext"})} value={chapter.mustAvoid}/>
        <Scenes value={chapter.sceneCards} targetWordCount={chapter.targetWordCount}/><Field label={uiI18n.t("writingConventions", {ns: "directorNext"})} value={chapter.styleContract}/>
      </details>)}
      {review.executions?.map((execution,index) => <details open={index===0} key={execution.id} className="border-t border-border/40 py-3">
        <summary className="cursor-pointer text-lg font-medium"><UiText namespace="directorNext" messageKey="chapterHeading" values={{order: (execution.order), title: (execution.title)}} /></summary>
        <Field label={uiI18n.t("chapterTaskLabel", {ns: "directorNext"})} value={execution.taskSheet}/><Field label={uiI18n.t("targetWordCountLabel", {ns: "directorNext"})} value={execution.targetWordCount}/><Field label={uiI18n.t("avoidLabel", {ns: "directorNext"})} value={execution.mustAvoid}/><Scenes value={execution.sceneCards} targetWordCount={execution.targetWordCount}/>
      </details>)}
      {review.type === "character_cast" ? book.materials.characters.map(person=><section key={person.id} className="border-t border-border/40 py-4"><h3 className="text-lg font-medium">{person.name}</h3><Field label={uiI18n.t("characterIdentity", {ns: "directorNext"})} value={person.role}/><Field label={uiI18n.t("personalityTraits", {ns: "directorNext"})} value={person.personality}/><Field label={uiI18n.t("storyFunctionLabel", {ns: "directorNext"})} value={person.storyFunction}/><Field label={uiI18n.t("actionGoals", {ns: "directorNext"})} value={person.currentGoal}/></section>) : null}
      {review.type === "volume_strategy" ? <>
        {book.planning?.strategyPlan ? <AssetSection title={uiI18n.t("assetsBookProgression", {ns: "directorNext"})} open={!book.planning.volumes.length}>
          <SavedFields labelFor={assetFieldLabel} fields={[["readerPayoffProgression",book.planning.strategyPlan.readerRewardLadder],["conflictProgression",book.planning.strategyPlan.escalationLadder],["midSectionChanges",book.planning.strategyPlan.midpointShift],["planningNotes",book.planning.strategyPlan.notes]]}/>
        </AssetSection> : null}
        {book.planning?.strategyPlan || book.planning?.volumes.length ? (
          <BookPeakMapSection
            novelId={book.novel.id}
            strategyPlan={book.planning?.strategyPlan ?? null}
            volumes={book.planning?.volumes}
            compact
          />
        ) : null}
        {book.planning?.volumes.map(volume=><section key={volume.id} className="border-t border-border/40 py-4">
          <h3 className="mb-3 text-xl font-semibold">{volume.title}</h3>
          <SavedFields labelFor={assetFieldLabel} lead fields={[["discussionVolumeSummary",volume.summary,<VolumeSummaryText id={volume.id} text={volume.summary}/>],["discussionReaderPromise",volume.mainPromise],["primaryPressure",volume.primaryPressureSource]]}/>
          <AssetSection title={uiI18n.t("assetsVolumeProgressionAndResolution", {ns: "directorNext"})}><SavedFields labelFor={assetFieldLabel} fields={[["openingHook",volume.openingHook],["volumeHighlights",volume.coreSellingPoint],["progressionMethod",volume.escalationMode],["protagonistChange",volume.protagonistChange],["midSectionRisks",volume.midVolumeRisk],["discussionVolumeClimax",volume.climax],["volumePayoff",volume.payoffType],["discussionNextVolumeHook",volume.nextVolumeHook],["freshStart",volume.resetPoint],["pendingPayoffs",volume.openPayoffs?.join("\n")]]}/></AssetSection>
        </section>)}
      </> : null}
      {review.chapters?.map(row=><section key={row.id} className="border-t border-border/40 py-5"><div className="mb-4 flex flex-wrap items-center justify-between gap-3"><h3 className="text-lg font-medium"><UiText namespace="directorNext" messageKey="chapterHeading" values={{order: (row.order), title: (row.title)}} /></h3>{onEditChapter ? <Button size="sm" variant="outline" onClick={()=>onEditChapter(row.id)}>{uiI18n.t("editManuscript", {ns: "directorNext"})}</Button> : null}</div><p className="whitespace-pre-wrap break-words leading-[2.15] tracking-wide text-foreground/90" style={readingTextStyle(readingDisplay)}>{row.content}</p></section>)}
    </>}
  </article>;
}
