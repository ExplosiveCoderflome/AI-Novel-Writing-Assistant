import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue, createUiFeedback, presentUiFeedback, type UiFeedback } from "@/i18n";
import {useState} from "react";
import {useMutation,useQueryClient} from "@tanstack/react-query";
import {fillDirectorInitialCharacterSchedule} from "@/api/directorNext";
import {useLLMStore} from "@/store/llmStore";
import {Button} from "@/components/ui/button";
import { hasChapterProse } from "@ai-novel/shared/types/director/workspaceStatus";
import type {WorkspaceBook} from "../model";

export function InitialScheduleAction({book,preview=false}:{book:WorkspaceBook;preview?:boolean}) {
  useUiTranslation("directorNext");
  const queries=useQueryClient();
  const {provider,model}=useLLMStore();
  const [message,setMessage]=useState<UiFeedback|null>(null);
  const planned=book.planning?.volumes.flatMap(volume=>volume.chapters) ?? [];
  const missing=planned.filter(chapter=>chapter.plannedCharacterIds===undefined && !chapter.taskSheet?.trim() && !chapter.sceneCards?.trim()
    && !hasChapterProse(book.chapters.find(row=>row.order===chapter.chapterOrder)));
  const mutation=useMutation({mutationFn:()=>fillDirectorInitialCharacterSchedule(book.novel.id,{provider,model}),
    onSuccess:async response=>{
      const result=response.data;
      setMessage(result ? result.remaining ? createUiFeedback("directorNext:navigationAppearanceSchedulesAddedForChaptersChaptersRemaining", "补齐 {{updated}} 章的角色出场安排，另有 {{remaining}} 章可继续补齐。", {updated:result.updated,remaining:result.remaining}) : createUiFeedback("directorNext:navigationAppearanceSchedulesAddedForChapters", "补齐 {{updated}} 章的角色出场安排。", {updated:result.updated}) : createUiFeedback("directorNext:navigationCharacterAppearanceSchedulesSaved", "角色出场安排已保存。"));
      await Promise.all([
        queries.invalidateQueries({queryKey:["directorBookWorkspace",book.novel.id]}),
        queries.invalidateQueries({queryKey:["director-character-appearances",book.novel.id]}),
      ]);
    }});
  if(preview || !book.materials.characters.length || !missing.length) return message ? <p role="status" className="text-sm text-muted-foreground">{presentUiFeedback(message)}</p> : null;
  return <div className="space-y-2 text-sm">
    <p className="text-muted-foreground"><UiText namespace="directorNext" messageKey="chaptersMissingInitialSchedule" values={{length: (missing.length)}} /></p>
    <Button variant="secondary" disabled={mutation.isPending || !provider || !model}
      onClick={()=>{setMessage(null);mutation.mutate();}}>{mutation.isPending ? uiI18n.t("schedulingCharacterAppearances", {ns: "directorNext"}) : uiI18n.t("fillCharacterAppearanceSchedules", {ns: "directorNext", value1: uiTextValue((Math.min(24,missing.length)), "template")})}</Button>
    <p className="text-xs text-muted-foreground">{uiI18n.t("aiCallWarning", {ns: "directorNext"})}</p>
    {mutation.isError ? <p role="alert" className="text-destructive">{mutation.error.message}</p> : message ? <p role="status" className="text-muted-foreground">{presentUiFeedback(message)}</p> : null}
  </div>;
}
