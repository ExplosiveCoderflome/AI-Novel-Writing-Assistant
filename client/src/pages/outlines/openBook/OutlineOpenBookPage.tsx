import { findOutlineNodeTitle } from "../presentation/index";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue, createUiMessageError } from "@/i18n";
import { BeatList } from "../workspace/volumeRhythm/BeatList";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { outlineOpenBookInputSchema, type OutlineOpenBookInput } from "@ai-novel/shared/types/outlineOpenBook";
import { createOutlineOpenBook, getOutline, getOutlineBookBinding, getOutlineRevision, listOutlineRevisions, previewOutlineOpenBook } from "@/api/outlines";
import { createDirectorCommandKey } from "@/api/directorNext";
import { Button } from "@/components/ui/button";
import { useIsMobileViewport } from "@/components/layout/mobile/useIsMobileViewport";
import { OutlinePreservationDetails } from "@/components/outlines/OutlinePreservationDetails";

import { suggestedChapterCount, suggestVolumeQuotas } from "./model";
import { presentOutlineOpenBookError } from "./errorPresentation";

export default function OutlineOpenBookPage() {
  useUiTranslation("outlines");
  const { id = "" } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const isMobileViewport = useIsMobileViewport();
  const outline = useQuery({ queryKey: ["outline", id], queryFn: () => getOutline(id), enabled: !!id });
  const revisions = useQuery({ queryKey: ["outline-revisions", id], queryFn: () => listOutlineRevisions(id), enabled: !!id });
  const binding = useQuery({ queryKey: ["outline-book-binding", id], queryFn: () => getOutlineBookBinding(id), enabled: !!id });
  const revisionId = searchParams.get("revisionId") ?? revisions.data?.find(item=>item.version===outline.data?.currentVersion)?.id ?? "";
  const revision = revisions.data?.find(item => item.id === revisionId);
  const revisionDetail = useQuery({ queryKey: ["outline-revision", id, revisionId], queryFn: () => getOutlineRevision(id, revisionId), enabled: !!id && !!revisionId && !binding.data });
  const document = revisionDetail.data?.document;
  const currentVersion = outline.data?.currentVersion ?? 0;
  const [title, setTitle] = useState("");
  const [count, setCount] = useState(80);
  const [length, setLength] = useState(3000);
  const [quotas, setQuotas] = useState<Record<string, number>>({});
  const [confirmed, setConfirmed] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  useEffect(() => {
    if (!document) return;
    const total=suggestedChapterCount(document);
    setTitle(document.story.title || outline.data?.title || ""); setCount(total); setQuotas(suggestVolumeQuotas(document,total));
  }, [revisionDetail.data?.id]);
  const request = useMemo<OutlineOpenBookInput>(()=>({revisionId,expectedProjectVersion:currentVersion,
    bookSettings:{title:title.trim(),estimatedChapterCount:count,defaultChapterLength:length},volumeQuotas:quotas,allowOptimize:[]}),[revisionId,currentVersion,title,count,length,quotas]);
  const requestKey=JSON.stringify(request);
  const creation=useRef<{hash:string;key:string}|null>(null);
  const preview = useMutation({ mutationFn: (input:OutlineOpenBookInput) => previewOutlineOpenBook(id,input) });
  const matches=!!preview.data && JSON.stringify(preview.variables)===requestKey;
  useEffect(()=>{setConfirmed(false);creation.current=null;},[requestKey]);
  const create = useMutation({mutationFn:()=>{
    if (!matches || !confirmed) throw createUiMessageError({key:"outlines:currentReviewThisPreviewAndConfirmTheChapterCount",fallback:"请先核对本次预览并确认章数与保留内容。"});
    const hash=preview.data!.requestHash;
    if (creation.current?.hash!==hash) creation.current={hash,key:createDirectorCommandKey()};
    return createOutlineOpenBook(id,{...preview.variables!,requestHash:hash,idempotencyKey:creation.current!.key});
  },onSuccess:result=>navigate(result.sourceRoute)});
  const back=<Button asChild variant="ghost"><Link to={`/outlines/${id}`}>{uiI18n.t("backToOutline", {ns: "outlines"})}</Link></Button>;
  if (isMobileViewport) return <section className="mx-auto max-w-xl space-y-3 py-8"><h1 className="text-xl font-semibold">{uiI18n.t("confirmOutlineOnDesktop", {ns: "outlines"})}</h1><p className="text-sm text-muted-foreground">{uiI18n.t("continueFromWorkspace", {ns: "outlines"})}</p>{back}</section>;
  if (outline.isLoading || revisions.isLoading || binding.isLoading) return <p className="py-8 text-sm text-muted-foreground">{uiI18n.t("loadingOutlineSourceBinding", {ns: "outlines"})}</p>;
  if (binding.isError || outline.isError || revisions.isError) return <section className="space-y-3"><p role="alert" className="text-sm text-destructive">{uiI18n.t("outlineSourceBindingFailed", {ns: "outlines"})}</p><Button variant="secondary" onClick={()=>void Promise.all([outline.refetch(),revisions.refetch(),binding.refetch()])}>{uiI18n.t("reload", {ns: "outlines"})}</Button>{back}</section>;
  // Resolve an existing binding before validating a revision deep-link: never offer a second book.
  if (binding.data) return <main className="mx-auto max-w-3xl space-y-5 py-8">{back}<h1 className="text-2xl font-semibold">{uiI18n.t("continueThisBook", {ns: "outlines"})}</h1><p><UiText namespace="outlines" messageKey="bookAdoptedRevision" values={{title: (binding.data.title), revisionVersion: (binding.data.revisionVersion)}} /></p><p className="text-sm text-muted-foreground">{uiI18n.t("oneOutlineOneBook", {ns: "outlines"})}</p><Button asChild><Link to={binding.data.sourceRoute}>{uiI18n.t("openWritingWorkspace", {ns: "outlines"})}</Link></Button></main>;
  if (outline.data?.boundNovelId) return <section className="space-y-3"><p role="alert">{uiI18n.t("incompleteOutlineBinding", {ns: "outlines"})}</p>{back}</section>;
  if (revisionDetail.isLoading) return <p className="py-8 text-sm text-muted-foreground">{uiI18n.t("loadingSelectedRevision", {ns: "outlines"})}</p>;
  if (!revision || revisionDetail.isError || !document) return <section className="space-y-3"><p role="alert" className="text-sm text-destructive">{uiI18n.t("revisionNotFound", {ns: "outlines"})}</p>{back}</section>;
  const unsaved=revision.version===currentVersion && !!outline.data?.document && JSON.stringify(outline.data.document)!==JSON.stringify(document);
  const quotaTotal=Object.values(quotas).reduce((sum,value)=>sum+value,0);
  const valid=outlineOpenBookInputSchema.safeParse(request).success && (!document.volumes.length || quotaTotal===count);
  const error=create.error ?? preview.error;
  const checked=matches ? preview.data : undefined;
  const shownError=error ? presentOutlineOpenBookError(error.message,document) : null;
  return <main className="mx-auto flex h-full min-h-0 w-full max-w-6xl flex-col gap-4" aria-label={uiI18n.t("openBookPreview", {ns: "outlines"})}>
    <header className="flex shrink-0 items-start justify-between gap-4 border-b border-border/50 pb-4"><div><p className="text-xs text-muted-foreground"><UiText namespace="outlines" messageKey="outlineTitleBreadcrumb" values={{title: (outline.data?.title)}} /></p><h1 className="mt-1 text-2xl font-semibold">{uiI18n.t("bringOutlineIntoWriting", {ns: "outlines"})}</h1><p className="mt-2 text-sm text-muted-foreground"><UiText namespace="outlines" messageKey="selectedRevisionSourceNotice" values={{version: (revision.version), value2: (revision.version!==currentVersion ? (" " + uiI18n.t("currentVersionNote", {ns: "outlines", currentVersion: uiTextValue((currentVersion), "template")})) : (" " + uiI18n.t("onlyThisVersion", {ns: "outlines"})))}} /></p></div>{back}</header>
    <div className="grid min-h-0 flex-1 gap-8 lg:grid-cols-[minmax(0,1fr)_320px]">
        <section className="min-h-0 min-w-0 space-y-6 overflow-y-auto overscroll-contain pr-2">
          <section className="space-y-4"><h2 className="text-lg font-semibold">{uiI18n.t("workSettings", {ns: "outlines"})}</h2>
            <label className="block space-y-1.5"><span className="text-sm">{uiI18n.t("bookTitle", {ns: "outlines"})}</span><input className="h-10 w-full rounded-md border border-input bg-background px-3" value={title} onChange={event=>setTitle(event.target.value)}/></label>
            <div className="grid grid-cols-2 gap-4"><label className="space-y-1.5 text-sm"><span className="block">{uiI18n.t("targetChapterCount", {ns: "outlines"})}</span><input aria-label={uiI18n.t("targetChapterCount", {ns: "outlines"})} className="h-10 w-full rounded-md border border-input bg-background px-3" type="number" min={1} max={2000} value={count} onChange={event=>{const total=Number(event.target.value);setCount(total);setQuotas(suggestVolumeQuotas(document,total));}}/></label><label className="space-y-1.5 text-sm"><span className="block">{uiI18n.t("charsPerChapter", {ns: "outlines"})}</span><input aria-label={uiI18n.t("charsPerChapter", {ns: "outlines"})} className="h-10 w-full rounded-md border border-input bg-background px-3" type="number" min={500} max={10000} value={length} onChange={event=>setLength(Number(event.target.value))}/></label></div>
          </section>
          {document.volumes.length ? <section className="space-y-3 border-t border-border/50 pt-5"><h2 className="text-lg font-semibold">{uiI18n.t("lengthAllocation", {ns: "outlines"})}</h2><p className="text-xs leading-6 text-muted-foreground"><UiText namespace="outlines" messageKey="adjustableChapterBudgetNotice" values={{valueCount: (count)}} /></p>{[...document.volumes].sort((a,b)=>a.order-b.order).map(volume=><label key={volume.nodeId} className="flex items-center justify-between gap-4 text-sm"><span className="min-w-0 break-words">{volume.title || uiI18n.t("untitledVolume", {ns: "outlines"})}<span className="ml-2 text-xs text-muted-foreground">{volume.planningDepth==="rough" ? uiI18n.t("roughOutline", {ns: "outlines"}) : uiI18n.t("detailedOutline", {ns: "outlines"})}</span></span><input aria-label={uiI18n.t("estimatedChaptersForTitle", {ns: "outlines", title: uiTextValue((volume.title), "template")})} className="h-9 w-24 shrink-0 rounded-md border border-input bg-background px-2 text-right tabular-nums" type="number" min={Math.max(1,document.chapters.filter(chapter=>chapter.volumeNodeId===volume.nodeId).length)} max={count} value={quotas[volume.nodeId] ?? 0} onChange={event=>setQuotas(current=>({...current,[volume.nodeId]:Number(event.target.value)}))}/></label>)}{quotaTotal!==count ? <p role="alert" className="text-sm text-destructive"><UiText namespace="outlines" messageKey="chapterQuotaMismatch" values={{quotaTotal: (quotaTotal), valueCount: (count)}} /></p> : null}</section> : null}
          <section className="space-y-3 border-t border-border/50 pt-5"><h2 className="text-lg font-semibold">{uiI18n.t("whatToKeep", {ns: "outlines"})}</h2><p className="text-sm leading-6 text-muted-foreground">{uiI18n.t("keepFilledOutlineContent", {ns: "outlines"})}</p>{document.facts.filter(fact=>fact.immutable).map(fact=><p key={fact.nodeId} className="text-sm leading-6"><strong>{fact.title}：</strong>{fact.content}</p>)}<Button variant="ghost" size="sm" onClick={()=>setShowDetails(value=>!value)} aria-expanded={showDetails}>{showDetails ? uiI18n.t("collapseRetentionDetails", {ns: "outlines"}) : uiI18n.t("expandRetentionDetails", {ns: "outlines"})}</Button>{showDetails ? checked ? <OutlinePreservationDetails policy={checked.policy} document={document}/> : <p className="text-sm text-muted-foreground">{uiI18n.t("checkOpenBookFirst", {ns: "outlines"})}</p> : null}</section>
          <section className="space-y-3 border-t border-border/50 py-5"><h2 className="text-lg font-semibold">{uiI18n.t("whatToSupplement", {ns: "outlines"})}</h2><p className="text-sm leading-6 text-muted-foreground">{uiI18n.t("keepVolumeOutlinesLongTerm", {ns: "outlines"})}</p><p className="text-xs text-muted-foreground">{uiI18n.t("unsavedAndSuggestionsExcluded", {ns: "outlines"})}</p></section>
        </section>
        <aside className="min-h-0 space-y-4 overflow-y-auto overscroll-contain rounded-lg bg-muted/30 p-5" aria-label={uiI18n.t("thisHandoff", {ns: "outlines"})}><h2 className="text-lg font-semibold">{uiI18n.t("thisHandoff", {ns: "outlines"})}</h2>{checked ? <>
          <p className="text-sm leading-7">{checked.counts.volumes} {(" " + uiI18n.t("volumesLabel", {ns: "outlines"}) + " ")}{checked.counts.chapters} {(" " + uiI18n.t("existingChapterOutlines", {ns: "outlines"}))}<br/>{checked.counts.characters} {(" " + uiI18n.t("characterDrafts", {ns: "outlines"}) + " ")}{checked.counts.payoffs} {(" " + uiI18n.t("foreshadowingPlans", {ns: "outlines"}))}</p>
          <div className="space-y-3 border-t border-border/50 pt-4"><h3 className="text-sm font-medium">{uiI18n.t("volumeChaptersAndOrder", {ns: "outlines"})}</h3>{checked.mapping.volumes.map(volume=>{
            const source = document.volumes.find(v=>v.nodeId===volume.nodeId);
            return <section key={volume.nodeId} className="text-sm"><p className="font-medium">{findOutlineNodeTitle(document,volume.nodeId)}</p><p className="mt-1 tabular-nums text-muted-foreground"><UiText namespace="outlines" messageKey="estimatedChaptersRange" values={{chapterQuota: (volume.chapterQuota), from: (volume.from), to: (volume.to)}} /></p>{source?.beats
            ? <BeatList beats={source.beats} chapters={document.chapters.filter(c=>c.volumeNodeId===volume.nodeId)}/>
            : <p className="text-xs text-muted-foreground">{uiI18n.t("currentVolumeBeatsCanBeAddedWhilePreparingThe", {ns: "outlines"})}</p>}{checked.mapping.chapters.filter(chapter=>chapter.volumeId===volume.volumeId).map(chapter=><p key={chapter.nodeId} className="mt-1 text-xs leading-6 text-muted-foreground"><UiText namespace="outlines" messageKey="chapterOrderTitle" values={{chapterOrder: (chapter.chapterOrder), value2: (findOutlineNodeTitle(document,chapter.nodeId))}} /></p>)}</section>;})}</div>
          <p className="text-xs leading-6 text-muted-foreground">{uiI18n.t("onlyExistingOutlinesCreated", {ns: "outlines"})}</p>
          {checked.warnings.map((warning,index)=><p key={index} className="text-sm leading-6 text-warning">{warning}</p>)}
          <label className="flex cursor-pointer items-start gap-2 border-t border-border/50 pt-4 text-sm leading-6"><input type="checkbox" className="mt-1 shrink-0 accent-primary" checked={confirmed} onChange={event=>setConfirmed(event.target.checked)}/><span><UiText namespace="outlines" messageKey="confirmMappingAndRetention" values={{revisionVersion: (checked.revisionVersion)}} /></span></label>
        </> : <p className="text-sm leading-7 text-muted-foreground">{uiI18n.t("checkOpenBookAfterSettings", {ns: "outlines"})}</p>}</aside>
    </div>
    {unsaved ? <p role="alert" className="shrink-0 text-sm text-warning">{uiI18n.t("unsavedChangesWarning", {ns: "outlines"})}</p> : null}
    {shownError ? <div role="alert" className="flex shrink-0 flex-wrap items-center gap-2 text-sm text-destructive"><span>{shownError.message}</span>{shownError.nodeId ? <Button asChild variant="ghost" size="sm"><Link to={`/outlines/${id}?nodeId=${encodeURIComponent(shownError.nodeId)}`}><UiText namespace="outlines" messageKey="returnToNodeEdit" values={{nodeTitle: (shownError.nodeTitle)}} /></Link></Button> : null}<Button variant="ghost" size="sm" onClick={()=>void Promise.all([binding.refetch(),outline.refetch(),revisions.refetch()])}>{uiI18n.t("recheckSourceAndBinding", {ns: "outlines"})}</Button>{back}</div> : null}
    <footer className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-border/50 pt-3"><p className="max-w-md text-xs leading-6 text-muted-foreground">{uiI18n.t("noAutoModelCall", {ns: "outlines"})}</p><div className="flex gap-2"><Button variant="secondary" onClick={()=>{setConfirmed(false);preview.mutate(request);}} disabled={!valid || unsaved || preview.isPending || create.isPending}>{preview.isPending ? uiI18n.t("checking", {ns: "outlines"}) : uiI18n.t("checkOpenBookContent", {ns: "outlines"})}</Button><Button onClick={()=>create.mutate()} disabled={!matches || !confirmed || unsaved || create.isPending}>{create.isPending ? uiI18n.t("creating", {ns: "outlines"}) : uiI18n.t("createNovelAndViewReadiness", {ns: "outlines"})}</Button></div></footer>
  </main>;
}
