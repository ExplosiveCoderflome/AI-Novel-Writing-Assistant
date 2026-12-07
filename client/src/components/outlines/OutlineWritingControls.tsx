import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue, createUiMessageError } from "@/i18n";
import {useState} from "react";
import {useMutation,useQueryClient} from "@tanstack/react-query";
import type {DirectorWorkspace} from "@/api/directorNext";
import {createDirectorCommandKey,submitDirectorCommand} from "@/api/directorNext";
import {queryKeys} from "@/api/queryKeys";
import LLMSelector from "@/components/common/LLMSelector";
import {useLLMStore} from "@/store/llmStore";
import {Button} from "@/components/ui/button";
import {nextUnwrittenChapter} from "@/pages/outlines/openBook/model";
import {buildOutlineOpeningLaunchInput} from "./openingLaunchInput";

// Explicit authorization only: preparation must not include the body-writing producer.
export const outlinePreparationSteps=["story_macro","book_contract","world_setup","character_setup","volume_strategy","volume_beat_sheet","volume_chapter_list","chapter_detail_bundle","execution_contract_sync"];
export default function OutlineWritingControls({book,initialStory,worldId}:{book:DirectorWorkspace;initialStory:string;worldId?:string|null}) {
  useUiTranslation("outlines");
  const total=book.novel.estimatedChapterCount ?? 1;
  const next=nextUnwrittenChapter(book.chapters,total);
  const [order,setOrder]=useState(next ?? total);
  const [confirmed,setConfirmed]=useState(false);
  const model=useLLMStore(),queries=useQueryClient();
  const chapter=book.chapters.find(row=>row.order===order);
  const written=Boolean(chapter?.content?.trim());
  const previousReady=order===1 || Boolean(book.chapters.find(row=>row.order===order-1)?.content?.trim());
  const valid=Number.isSafeInteger(order) && order>=1 && order<=total && previousReady && !written;
  const mutation=useMutation({mutationFn:(action:"opening"|"prepare"|"write")=>{
    if (!model.provider || !model.model) throw createUiMessageError({key:"outlines:currentChooseAWritingModelInModelSettingsFirst",fallback:"请先在模型设置中选择写作模型。"});
    if (!valid) throw createUiMessageError({key:"outlines:currentCompleteThePreviousChapterFirstAndCheckThat",fallback:"请先完成前一章，并确认当前章还没有正文。"});
    if (action==="write" && !confirmed) throw createUiMessageError({key:"outlines:currentConfirmThatThisRequestWritesOnlyTheCurrent",fallback:"请确认本次只生成当前章正文。"});
    return submitDirectorCommand({type:"open_run",novelId:book.novel.id,driver:"assisted",stepIdsInScope:action==="write" ? null : outlinePreparationSteps,idempotencyKey:createDirectorCommandKey(),
       launchInput:buildOutlineOpeningLaunchInput({storyInput:initialStory,estimatedChapterCount:total,worldMode:worldId ? "reuse" : "skip",provider:model.provider,model:model.model,temperature:model.temperature,chapterOrder:order})});
  },onSuccess:async()=>{setConfirmed(false);await Promise.all([queries.invalidateQueries({queryKey:queryKeys.directorNext.summary(book.novel.id)}),queries.invalidateQueries({queryKey:queryKeys.directorNext.detail(book.novel.id)}),queries.invalidateQueries({queryKey:["directorBookWorkspace",book.novel.id]})]);}});
  return <section id="director-start" tabIndex={-1} className="space-y-4 border-t border-border/50 py-4" aria-label={uiI18n.t("confirmChaptersFromOutline", {ns: "outlines"})}>
    <h2 className="text-sm font-semibold">{uiI18n.t("whichChapterNext", {ns: "outlines"})}</h2><p className="text-xs leading-6 text-muted-foreground">{uiI18n.t("stagedReviewInstructions", {ns: "outlines"})}</p>
    <Button variant="secondary" className="w-full" disabled={!valid || mutation.isPending} onClick={()=>mutation.mutate("opening")}>{uiI18n.t("completeWritingPreparation", {ns: "outlines"})}</Button>
    <label className="flex items-center justify-between gap-3 text-sm">{uiI18n.t("currentChapter", {ns: "outlines"})}<input aria-label={uiI18n.t("currentChapter", {ns: "outlines"})} className="h-9 w-24 rounded-md border border-input bg-background px-3 text-right" type="number" min={1} max={total} value={order} onChange={event=>{setOrder(Number(event.target.value));setConfirmed(false);}}/></label>
    {written ? <p className="text-xs leading-6 text-muted-foreground">{uiI18n.t("chapterHasManuscript", {ns: "outlines"})}</p> : !previousReady ? <p className="text-xs leading-6 text-warning">{uiI18n.t("finishPreviousChapterFirst", {ns: "outlines"})}</p> : null}
    {next===null ? <p className="text-xs leading-6 text-muted-foreground">{uiI18n.t("allTargetChaptersWritten", {ns: "outlines"})}</p> : null}
    <Button variant="outline" className="w-full" disabled={!valid || mutation.isPending} onClick={()=>mutation.mutate("prepare")}><UiText namespace="outlines" messageKey="prepareChapterOrder" values={{order: (order)}} /></Button>
    <label className="flex cursor-pointer items-start gap-2 text-xs leading-6"><input type="checkbox" className="mt-1 accent-primary" checked={confirmed} disabled={!valid} onChange={event=>setConfirmed(event.target.checked)}/><span><UiText namespace="outlines" messageKey="confirmSingleChapterGeneration" values={{order: (order)}} /></span></label>
    <Button className="w-full" disabled={!valid || !confirmed || mutation.isPending} onClick={()=>mutation.mutate("write")}>{mutation.isPending ? uiI18n.t("submitting", {ns: "outlines"}) : uiI18n.t("startWritingChapterOrder", {ns: "outlines", order: uiTextValue((order), "template")})}</Button>
    {mutation.isError ? <p role="alert" className="text-xs leading-6 text-destructive"><UiText namespace="outlines" messageKey="errorCheckDirectorStatus" values={{message: (mutation.error.message)}} /></p> : null}
    <details><summary className="cursor-pointer text-xs text-muted-foreground">{uiI18n.t("modelSettings", {ns: "outlines"})}</summary><div className="pt-3"><LLMSelector compact showHelperText/></div></details>
  </section>;
}
