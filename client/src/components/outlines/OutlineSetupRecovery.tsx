import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import {useRef} from "react";
import {useMutation,useQueryClient} from "@tanstack/react-query";
import type {OutlineBookBindingView} from "@ai-novel/shared/types/outlineOpenBook";
import {retryOutlineBookSetup} from "@/api/outlines";
import {createDirectorCommandKey} from "@/api/directorNext";
import {Button} from "@/components/ui/button";
export function OutlineSetupRecovery({binding}:{binding:OutlineBookBindingView}) {
  useUiTranslation("outlines");
  const key=useRef(createDirectorCommandKey()),queries=useQueryClient();
  const retry=useMutation({mutationFn:()=>retryOutlineBookSetup(binding.projectId,binding.policyVersion,key.current),onSuccess:async()=>{
    await Promise.all([queries.invalidateQueries({queryKey:["outline-book-binding",binding.projectId]}),queries.invalidateQueries({queryKey:["directorBookWorkspace",binding.novelId]})]);
  }});
  return <div role="status" className="mt-2 flex flex-wrap items-center gap-2 text-xs"><span className="text-warning">{uiI18n.t("indexRecoveryPending", {ns: "outlines"})}</span><Button size="sm" variant="ghost" disabled={retry.isPending} onClick={()=>retry.mutate()}>{retry.isPending ? uiI18n.t("recovering", {ns: "outlines"}) : uiI18n.t("recoverBookMaterialIndex", {ns: "outlines"})}</Button>{retry.isError ? <p role="alert" className="w-full text-destructive">{retry.error.message}</p> : null}</div>;
}
