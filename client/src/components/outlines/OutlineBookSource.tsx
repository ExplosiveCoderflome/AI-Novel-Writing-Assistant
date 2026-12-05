import { findOutlineNodeTitle, formatOutlineValue, outlineFieldLabels } from "../../pages/outlines/presentation/index";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import {useQuery} from "@tanstack/react-query";
import {Link} from "react-router-dom";
import {getOutlineRevision} from "@/api/outlines";
import type {OutlineBookBindingView} from "@ai-novel/shared/types/outlineOpenBook";
import {Button} from "@/components/ui/button";
import {OutlineSetupRecovery} from "./OutlineSetupRecovery";
import {OutlinePreservationDetails} from "./OutlinePreservationDetails";


export function OutlineBookSource({binding}:{binding:OutlineBookBindingView}) {
  useUiTranslation("outlines");
  const source=useQuery({queryKey:["outline-revision",binding.projectId,binding.revisionId],queryFn:()=>getOutlineRevision(binding.projectId,binding.revisionId)});
  const differences=binding.sourceDifferences ?? [];
  const kinds={get added() { return uiI18n.t("currentAdd0006d6", {ns: "outlines"}); },get removed() { return uiI18n.t("currentRemove", {ns: "outlines"}); },get updated() { return uiI18n.t("currentEdit", {ns: "outlines"}); },get moved() { return uiI18n.t("currentMove", {ns: "outlines"}); }};
  return <section className="shrink-0 rounded-md bg-muted/30 px-4 py-3 text-sm" aria-label={uiI18n.t("outlineSourceBindingSummary", {ns: "outlines"})}>
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2"><p><strong>{uiI18n.t("writeFromOutline", {ns: "outlines"})}</strong><span className="ml-3 text-muted-foreground"><UiText namespace="outlines" messageKey="bindingRevisionSummary" values={{revisionVersion: (binding.revisionVersion), length: (binding.mapping.volumes.length), length3: (binding.mapping.chapters.length)}} /></span></p><Button asChild variant="ghost" size="sm"><Link to={`/outlines/${binding.projectId}`}>{uiI18n.t("openSourceOutlineWorkspace", {ns: "outlines"})}</Link></Button></div>
    <p className="mt-1 text-xs leading-6 text-muted-foreground">{uiI18n.t("outlineOpenBookNotes", {ns: "outlines"})}</p>
    <details className="mt-2"><summary className="cursor-pointer text-xs"><UiText namespace="outlines" messageKey="viewAdoptedOutlineDetails" values={{revisionVersion: (binding.revisionVersion)}} /></summary><div className="mt-3 max-h-72 space-y-4 overflow-y-auto pr-2">
      {source.data ? <OutlinePreservationDetails policy={binding.policy} document={source.data.document}/> : <p className="text-xs text-muted-foreground">{source.isError ? uiI18n.t("sourceRevisionLoadFailed", {ns: "outlines"}) : uiI18n.t("loadingSourceRevision", {ns: "outlines"})}</p>}
      {binding.mapping.volumes.map(volume=><p key={volume.nodeId} className="text-xs"><UiText namespace="outlines" messageKey="volumeChapterBudgetSummary" values={{value1: (source.data ? findOutlineNodeTitle(source.data.document,volume.nodeId) : uiI18n.t("volumeFallback", {ns: "outlines"})), chapterQuota: (volume.chapterQuota), from: (volume.from), to: (volume.to)}} /></p>)}
    </div></details>
    {binding.currentVersion!==binding.revisionVersion ? <details className="mt-2 text-sm" aria-label={uiI18n.t("sourceOutlineNewRevisionDiff", {ns: "outlines"})}><summary className="cursor-pointer font-medium text-warning"><UiText namespace="outlines" messageKey="sourceOutlineNewRevision" values={{currentVersion: (binding.currentVersion), length: (differences.length)}} /></summary><div className="mt-3 max-h-72 space-y-3 overflow-y-auto pr-2"><p className="text-xs leading-6 text-muted-foreground"><UiText namespace="outlines" messageKey="bookStillUsesRevision" values={{revisionVersion: (binding.revisionVersion)}} /></p>{differences.map((change,index)=>{
      const left=change.before as Record<string,unknown>|undefined,right=change.after as Record<string,unknown>|undefined;
      const before=(change.kind==="moved" ? left?.node : left) as Record<string,unknown>|undefined,after=(change.kind==="moved" ? right?.node : right) as Record<string,unknown>|undefined;
      const title=change.kind==="added" ? String(after?.title ?? after?.name ?? uiI18n.t("currentNewContent", {ns: "outlines"})) : source.data ? findOutlineNodeTitle(source.data.document,change.nodeId) : uiI18n.t("currentRelatedWritingContent", {ns: "outlines"});
      const fields=[...new Set([...Object.keys(before ?? {}),...Object.keys(after ?? {})])].filter(key=>key!=="nodeId" && JSON.stringify(before?.[key])!==JSON.stringify(after?.[key]));
      return <section key={`${change.nodeId}:${index}`} className="border-t border-border/40 pt-2"><h3 className="text-sm font-medium">{kinds[change.kind]} · {title}</h3>{change.kind==="moved" ? <p className="text-xs leading-6 text-muted-foreground">{uiI18n.t("nodePositionAdjusted", {ns: "outlines"})}</p> : null}{fields.filter(field=>outlineFieldLabels[field]).map(field=><div key={field} className="mt-2 text-xs leading-6"><p className="font-medium">{outlineFieldLabels[field]}</p><p className="text-muted-foreground"><UiText namespace="outlines" messageKey="adoptedVersionLabel" values={{value1: (formatOutlineValue(before?.[field],field,source.data?.document))}} /></p><p><UiText namespace="outlines" messageKey="newRevisionLabel" values={{value1: (formatOutlineValue(after?.[field],field,source.data?.document))}} /></p></div>)}</section>;
    })}<Button asChild variant="ghost" size="sm"><Link to={`/outlines/${binding.projectId}`}>{uiI18n.t("viewVersionsInOutlineWorkspace", {ns: "outlines"})}</Link></Button></div></details> : null}
    {binding.setupState.error ? <OutlineSetupRecovery binding={binding}/> : null}
  </section>;
}
