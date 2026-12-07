import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue, createUiMessageError } from "@/i18n";
import {useEffect,useState} from "react";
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
  const order=nextUnwrittenChapter(book.chapters,total);
  const [confirmedOrder,setConfirmedOrder]=useState<number|null>(null);
  useEffect(()=>{setConfirmedOrder(null);},[order]);
  const model=useLLMStore(),queries=useQueryClient();
  const confirmed=order!==null && confirmedOrder===order;
  const setConfirmed=(checked:boolean)=>setConfirmedOrder(checked ? order : null);
  const mutation=useMutation({mutationFn:(action:"opening"|"prepare"|"write")=>{
    if (!model.provider || !model.model) throw createUiMessageError({key:"outlines:currentChooseAWritingModelInModelSettingsFirst",fallback:"请先在模型设置中选择写作模型。"});
    if (order===null) throw createUiMessageError({key:"outlines:allTargetChaptersWritten",fallback:"目标范围内的章节都有正文，可从目录继续阅读修改。"});
    if (action==="write" && !confirmed) throw createUiMessageError({key:"outlines:currentConfirmThatThisRequestWritesOnlyTheCurrent",fallback:"请确认本次只生成当前章正文。"});
    return submitDirectorCommand({type:"open_run",novelId:book.novel.id,driver:"assisted",stepIdsInScope:action==="write" ? null : outlinePreparationSteps,idempotencyKey:createDirectorCommandKey(),
       launchInput:buildOutlineOpeningLaunchInput({storyInput:initialStory,estimatedChapterCount:total,worldMode:worldId ? "reuse" : "skip",provider:model.provider,model:model.model,temperature:model.temperature,chapterOrder:order})});
  },onSuccess:async()=>{setConfirmed(false);await Promise.all([queries.invalidateQueries({queryKey:queryKeys.directorNext.summary(book.novel.id)}),queries.invalidateQueries({queryKey:queryKeys.directorNext.detail(book.novel.id)}),queries.invalidateQueries({queryKey:["directorBookWorkspace",book.novel.id]})]);}});
  return <section id="director-start" tabIndex={-1} className="space-y-4 border-t border-border/50 py-4" aria-label={uiI18n.t("confirmChaptersFromOutline", {ns: "outlines"})}>
    <h2 className="text-sm font-semibold">{uiI18n.t("whichChapterNext", {ns: "outlines"})}</h2><p className="text-xs leading-6 text-muted-foreground">{uiI18n.t("stagedReviewInstructions", {ns: "outlines"})}</p>
    {order===null ? <p className="text-xs leading-6 text-muted-foreground">{uiI18n.t("allTargetChaptersWritten", {ns: "outlines"})}</p> : <>
      <dl className="flex items-center justify-between gap-3 text-sm"><dt>{uiI18n.t("currentChapter", {ns: "outlines"})}</dt><dd>{order}</dd></dl>
      <Button variant="secondary" className="w-full" disabled={mutation.isPending} onClick={()=>mutation.mutate("opening")}>{uiI18n.t("completeWritingPreparation", {ns: "outlines"})}</Button>
      <Button variant="outline" className="w-full" disabled={mutation.isPending} onClick={()=>mutation.mutate("prepare")}><UiText namespace="outlines" messageKey="prepareChapterOrder" values={{order}} /></Button>
      <label className="flex cursor-pointer items-start gap-2 text-xs leading-6"><input type="checkbox" className="mt-1 accent-primary" checked={confirmed} disabled={mutation.isPending} onChange={event=>setConfirmed(event.target.checked)}/><span><UiText namespace="outlines" messageKey="confirmSingleChapterGeneration" values={{order}} /></span></label>
      <Button className="w-full" disabled={!confirmed || mutation.isPending} onClick={()=>mutation.mutate("write")}>{mutation.isPending ? uiI18n.t("submitting", {ns: "outlines"}) : uiI18n.t("startWritingChapterOrder", {ns: "outlines", order: uiTextValue(order, "template")})}</Button>
    </>}
    {mutation.isError ? <p role="alert" className="text-xs leading-6 text-destructive"><UiText namespace="outlines" messageKey="errorCheckDirectorStatus" values={{message: (mutation.error.message)}} /></p> : null}
    <details><summary className="cursor-pointer text-xs text-muted-foreground">{uiI18n.t("modelSettings", {ns: "outlines"})}</summary><div className="pt-3"><LLMSelector compact showHelperText/></div></details>
  </section>;
}
