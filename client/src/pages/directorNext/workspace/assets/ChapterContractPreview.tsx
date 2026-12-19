import { authorFeedback, createUiMessageError } from "../../../../i18n/index.ts";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useQuery } from "@tanstack/react-query";
import { getChapterContractPreview } from "@/api/directorNext";
import type { ChapterContractPreview as Preview } from "@ai-novel/shared/types/director/chapterContract/preview";
import { AssetSection, SavedFields } from "./sections";

export function ChapterContractPreviewContent({preview}: {preview:Preview}) {
  useUiTranslation("directorNext");
  const {chapterMission:mission,chapterBoundary:boundary} = preview;
  return <AssetSection title={uiI18n.t("chapterContractReadOnly", {ns: "directorNext"})}>
    <p className="mb-3 text-xs text-muted-foreground">{uiI18n.t("chapterContractHelp", {ns: "directorNext"})}</p>
    {preview.needsSync ? <p role="status" className="mb-3 rounded-md bg-warning/10 p-3 text-sm text-foreground">{uiI18n.t("chapterContractStale", {ns: "directorNext"})}</p> : null}
    <SavedFields fields={[
      [uiI18n.t("contractFieldObjective", {ns: "directorNext"}), mission.objective],
      [uiI18n.t("contractFieldSummary", {ns: "directorNext"}), mission.summary],
      [uiI18n.t("contractFieldExclusiveEvent", {ns: "directorNext"}), boundary?.exclusiveEvent],
      [uiI18n.t("contractFieldEntryState", {ns: "directorNext"}), boundary?.entryState],
      [uiI18n.t("contractFieldEndingState", {ns: "directorNext"}), boundary?.endingState],
      [uiI18n.t("contractFieldNextEntryState", {ns: "directorNext"}), boundary?.nextChapterEntryState],
      [uiI18n.t("contractFieldDoNotCross", {ns: "directorNext"}), boundary?.doNotCross.join("\n")],
      [uiI18n.t("contractFieldProtectedReveals", {ns: "directorNext"}), boundary?.protectedReveals.join("\n")],
    ]}/>
  </AssetSection>;
}

export function ChapterContractPreview({novelId,chapterId,revision}: {novelId:string;chapterId:string;revision:string}) {
  useUiTranslation("directorNext");
  const query = useQuery({queryKey:["chapter-contract-preview",novelId,chapterId,revision],
    queryFn:async()=>{const result=await getChapterContractPreview(novelId,chapterId);if(!result.data) throw (result.error ? new Error(result.error) : createUiMessageError(authorFeedback("contractPreview")));return result.data;},
    staleTime:0});
  if (query.isPending) return <p className="py-3 text-xs text-muted-foreground">{uiI18n.t("chapterContractLoading", {ns: "directorNext"})}</p>;
  if (query.error) return <p role="status" className="py-3 text-sm text-muted-foreground">{uiI18n.t("chapterContractReadFailed", {ns: "directorNext"})}</p>;
  return <ChapterContractPreviewContent preview={query.data}/>;
}

export function ChapterTaskDescription({novelId,chapterId,revision,text}: {novelId:string;chapterId:string;revision:string;text:string}) {
  useUiTranslation("directorNext");
  const query = useQuery({queryKey:["chapter-contract-preview",novelId,chapterId,revision],
    queryFn:async()=>{const result=await getChapterContractPreview(novelId,chapterId);if(!result.data) throw (result.error ? new Error(result.error) : createUiMessageError(authorFeedback("contractPreview")));return result.data;},staleTime:0});
  const view=query.data?.taskSheetPresentation;
  const display=view?.originalText===text ? view.text : text;
  return <AssetSection title={uiI18n.t("taskDescription",{ns:"directorNext"})}>
    <p className="max-w-[46em] whitespace-pre-wrap break-words text-sm leading-7">{display}</p>
    {display!==text ? <details className="mt-3 text-xs text-muted-foreground"><summary>{uiI18n.t("taskDescriptionOriginal",{ns:"directorNext"})}</summary><p className="whitespace-pre-wrap pt-2">{text}</p></details> : null}
  </AssetSection>;
}
