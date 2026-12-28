import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue, createUiMessageError } from "@/i18n";
import {useQuery} from "@tanstack/react-query";
import {getDirectorLedgers} from "@/api/directorNext";
import {Button} from "@/components/ui/button";
import type {Selection,WorkspaceBook} from "../model";
import {ForeshadowLedger} from "./ForeshadowLedger";
import {ResourceLedger} from "./ResourceLedger";
import {WorkspaceSurface} from "../WorkspaceSurface";

export function LedgerView({book,selection,onSelect,preview=false}:{book:WorkspaceBook;selection:Selection;onSelect:(selection:Selection)=>void;preview?:boolean}) {
  useUiTranslation("directorNext");
  const novelId=book.novel.id;
  const query=useQuery({queryKey:["directorWorkspaceLedgers",novelId],queryFn:async()=>{
    const response=await getDirectorLedgers(novelId);
    if(!response.success || !response.data || response.data.novelId!==novelId) throw createUiMessageError({key:"directorNext:assetsTheBookSSetupsAndResourcesCouldNot",fallback:"本书伏笔与资源读取失败。"});
    return response;
  },enabled:!preview,retry:false,refetchInterval:10000});
  const data=query.data?.data?.novelId===novelId ? query.data.data : null;
  const unreadable=query.isError || Boolean(query.data && (!query.data.success || !data));
  const characterId=selection.kind==="character_resources" ? selection.id : undefined;
  const name=characterId ? book.materials.characters.find(character=>character.id===characterId)?.name : null;
  const foreshadowing=selection.kind==="foreshadowing";
  return <WorkspaceSurface as="article" mode="fluid" className="break-words pb-10" aria-label={foreshadowing ? uiI18n.t("bookForeshadowingTitle", {ns: "directorNext"}) : uiI18n.t("inventoryResourcesTitle", {ns: "directorNext"})}>
    <p className="mb-3 text-xs text-muted-foreground">{uiI18n.t("bookDataLatestSaveState", {ns: "directorNext"})}</p>
    <h2 className="mb-3 text-2xl font-semibold">{foreshadowing ? uiI18n.t("foreshadowingLabel", {ns: "directorNext"}) : name ? uiI18n.t("nameInventoryResources", {ns: "directorNext", name: uiTextValue((name), "template")}) : uiI18n.t("inventoryResourcesTitle", {ns: "directorNext"})}</h2>
    <p className="mb-6 text-xs leading-6 text-muted-foreground">{uiI18n.t("wholeBookRecordsSpoilerNote", {ns: "directorNext"})}</p>
    {unreadable ? <div role="alert" className="mb-5 space-y-2 bg-destructive/5 p-3"><p className="text-sm text-destructive"><UiText namespace="directorNext" messageKey="ledgerLoadFailureWithCache" values={{value1: (data ? uiI18n.t("lastLoadedRecordsAvailable", {ns: "directorNext"}) : "")}} /></p><Button size="sm" variant="ghost" disabled={preview} onClick={()=>void query.refetch()}>{uiI18n.t("reloadUsage", {ns: "directorNext"})}</Button></div> : null}
    {data?.warnings.length ? <ul role="status" className="mb-5 space-y-1 text-xs leading-6 text-warning">{data.warnings.map((warning,index)=><li key={index}>{warning}</li>)}</ul> : null}
    {data ? foreshadowing ? <ForeshadowLedger book={book} items={data.payoffs} onSelect={onSelect}/> : <ResourceLedger book={book} data={data} characterId={characterId} onSelect={onSelect}/>
      : preview ? <p className="py-10 text-sm text-muted-foreground">{uiI18n.t("sampleNoForeshadowResources", {ns: "directorNext"})}</p>
      : query.isLoading ? <p className="py-10 text-sm text-muted-foreground">{uiI18n.t("loadingSavedForeshadowResources", {ns: "directorNext"})}</p> : null}
  </WorkspaceSurface>;
}
