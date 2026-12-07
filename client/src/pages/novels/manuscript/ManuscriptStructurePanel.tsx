import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { applyManuscriptProposal, previewManuscriptStructure, undoManuscriptChange, type ManuscriptWorkspace, type ManuscriptStructureOperation, type ManuscriptProposalView } from "@/api/manuscripts";
import { Button } from "@/components/ui/button";
import { ManuscriptNotice } from "./ManuscriptUI";
export function ManuscriptStructurePanel({workspace,onChanged,onClose}:{workspace:ManuscriptWorkspace;onChanged:()=>void;onClose:()=>void}) {
  useUiTranslation("manuscript");
  const {project,currentUnit,units,latestMergeUndo}=workspace;
  const undoKey = useRef(crypto.randomUUID());
  const [kind,setKind]=useState<"insert_unit"|"deactivate_unit"|"restore_unit"|"merge_units">("insert_unit");
  const [title,setTitle]=useState(""),[purpose,setPurpose]=useState(""),[target,setTarget]=useState(currentUnit?.id??""),[other,setOther]=useState("");
  const [proposal,setProposal]=useState<ManuscriptProposalView|null>(null),[ack,setAck]=useState(false);
  const active=units.filter(unit=>unit.status==="active"),inactive=units.filter(unit=>unit.status==="inactive");
  const reset=()=>{setProposal(null);setAck(false);};
  const preview=useMutation({mutationFn:()=>{
    let operation:ManuscriptStructureOperation;
    if(kind==="insert_unit") {const index=active.findIndex(unit=>unit.id===target);operation={kind,afterUnitId:target||null,beforeUnitId:active[index+1]?.id??null,title,purpose};}
    else if(kind==="deactivate_unit")operation={kind,unitId:target,expectedUnitRevision:units.find(unit=>unit.id===target)!.workingRevision};
    else if(kind==="restore_unit")operation={kind,unitId:other,afterUnitId:target||null};
    else operation={kind,unitIds:[target,other],title};
    return previewManuscriptStructure(project.id,{expectedStructureVersion:project.structureVersion,unitId:currentUnit?.id,operations:[operation],requestKey:crypto.randomUUID()});
  },onSuccess:value=>{setProposal(value);setAck(false);}});
  const apply=useMutation({mutationFn:()=>applyManuscriptProposal(project.id,proposal!.id,{expectedStructureVersion:project.structureVersion,confirmImpact:true,requestKey:crypto.randomUUID()}),onSuccess:()=>{onChanged();onClose();}});
  const undoMerge = useMutation({
    mutationFn: () => undoManuscriptChange(project.id, latestMergeUndo!.proposalId, {
      expectedStructureVersion: project.structureVersion,
      expectedAfterHash: latestMergeUndo!.afterHash,
      requestKey: undoKey.current,
    }),
    onSuccess: () => { onChanged(); onClose(); },
  });
  const canPreview=!undoMerge.isPending&&(kind==="insert_unit"?!!title.trim()&&!!purpose.trim():kind==="restore_unit"?!!other:kind==="merge_units"?!!title.trim()&&!!target&&!!other&&target!==other:!!target);
  const unitTitle=(id:string,after=false)=>{if(after&&kind==="merge_units"&&id===active.filter(unit=>[target,other].includes(unit.id))[0]?.id)return title;return units.find(item=>item.id===id)?.title??title??uiI18n.t("structureNewChapter", {ns: "manuscript"});};
  return <section className="space-y-5" aria-label={uiI18n.t("confirmStructureChangesAndTheirImpact", {ns: "manuscript"})}><p className="text-sm leading-7 text-muted-foreground">{uiI18n.t("changesAffectOnlyTheWorkingDraftTheOriginal", {ns: "manuscript"})}</p>
    {!proposal?<>
    {latestMergeUndo && <section className="space-y-2 border-b border-border/50 pb-3">
      <Button variant="outline" size="sm" disabled={!latestMergeUndo.available || undoMerge.isPending || preview.isPending} onClick={() => {
        if (window.confirm(uiI18n.t("confirmUndoMerge", { ns: "manuscript" }))) undoMerge.mutate();
      }}>{uiI18n.t("undoLatestMerge", { ns: "manuscript" })}</Button>
      {!latestMergeUndo.available && <p className="text-xs leading-6 text-muted-foreground">{uiI18n.t("undoMergeStale", { ns: "manuscript" })}</p>}
      {undoMerge.error && <ManuscriptNotice error>{undoMerge.error.message}</ManuscriptNotice>}
    </section>}
    <label className="block space-y-1 text-sm"><span>{uiI18n.t("structureOperation", {ns: "manuscript"})}</span><select aria-label={uiI18n.t("structureOperation", {ns: "manuscript"})} className="manuscript-field" value={kind} onChange={e=>{setKind(e.target.value as typeof kind);setOther("");reset();}}><option value="insert_unit">{uiI18n.t("insertAChapter", {ns: "manuscript"})}</option><option value="deactivate_unit">{uiI18n.t("deactivateAChapterRestorable", {ns: "manuscript"})}</option><option value="restore_unit">{uiI18n.t("restoreAnInactiveChapter", {ns: "manuscript"})}</option><option value="merge_units">{uiI18n.t("mergeNeighboringChapters", {ns: "manuscript"})}</option></select></label>
    <label className="block space-y-1 text-sm"><span>{kind==="insert_unit"||kind==="restore_unit"?uiI18n.t("placeAfterThisChapter", {ns: "manuscript"}):uiI18n.t("targetChapter", {ns: "manuscript"})}</span><select aria-label={kind==="insert_unit"||kind==="restore_unit"?uiI18n.t("placeAfterThisChapter", {ns: "manuscript"}):uiI18n.t("targetChapter", {ns: "manuscript"})} className="manuscript-field" value={target} onChange={e=>{setTarget(e.target.value);reset();}}>{kind==="insert_unit"||kind==="restore_unit"?<option value="">{uiI18n.t("placeAtTheBeginningOfTheBook", {ns: "manuscript"})}</option>:null}{active.map(unit=><option value={unit.id} key={unit.id}>{unit.displayOrder}. {unit.title}</option>)}</select></label>
    {kind==="restore_unit"||kind==="merge_units"?<label className="block space-y-1 text-sm"><span>{kind==="restore_unit"?uiI18n.t("chapterToRestore", {ns: "manuscript"}):uiI18n.t("neighboringChapterToMerge", {ns: "manuscript"})}</span><select aria-label={kind==="restore_unit"?uiI18n.t("chapterToRestore", {ns: "manuscript"}):uiI18n.t("neighboringChapterToMerge", {ns: "manuscript"})} className="manuscript-field" value={other} onChange={e=>{setOther(e.target.value);reset();}}><option value="">{uiI18n.t("chooseAChapterfaf9cc", {ns: "manuscript"})}</option>{(kind==="restore_unit"?inactive:active.filter(unit=>unit.id!==target)).map(unit=><option key={unit.id} value={unit.id}>{unit.title}</option>)}</select></label>:null}
    {kind==="insert_unit"||kind==="merge_units"?<label className="block space-y-1 text-sm"><span>{uiI18n.t("chapterTitle", {ns: "manuscript"})}</span><input className="manuscript-field" value={title} onChange={e=>{setTitle(e.target.value);reset();}}/></label>:null}
    {kind==="insert_unit"?<label className="block space-y-1 text-sm"><span>{uiI18n.t("chapterPurposeAndContinuity", {ns: "manuscript"})}</span><textarea className="manuscript-field min-h-24" value={purpose} onChange={e=>{setPurpose(e.target.value);reset();}} placeholder={uiI18n.t("explainWhatTheNewChapterShouldAddressProse", {ns: "manuscript"})}/></label>:null}
    </>:<p className="text-sm font-medium"><UiText namespace="manuscript" messageKey="awaitingConfirmation0146e1" values={{value1: (({insert_unit:uiI18n.t("insertAChapter", {ns: "manuscript"}),deactivate_unit:uiI18n.t("deactivateAChapterRestorable", {ns: "manuscript"}),restore_unit:uiI18n.t("structureRestore", {ns: "manuscript"}),merge_units:uiI18n.t("mergeNeighboringChapters", {ns: "manuscript"})})[kind]), value2: (title?` · ${title}`:"")}} /></p>}
    {!proposal?<Button variant="secondary" disabled={!canPreview||preview.isPending} onClick={()=>preview.mutate()}>{preview.isPending?uiI18n.t("checkingTheImpact", {ns: "manuscript"}):uiI18n.t("previewStructureChangesAndImpact", {ns: "manuscript"})}</Button>:<div className="space-y-4 border-t border-border/50 pt-4"><h3 className="font-semibold">{uiI18n.t("impactOfThisChange", {ns: "manuscript"})}</h3>{proposal.impact?<><div className="grid grid-cols-2 gap-4 text-sm"><section><h4 className="mb-2 text-xs text-muted-foreground">{uiI18n.t("before", {ns: "manuscript"})}</h4>{proposal.impact.before.map(id=><p key={id} className="py-1">{unitTitle(id)}</p>)}</section><section><h4 className="mb-2 text-xs text-muted-foreground">{uiI18n.t("after", {ns: "manuscript"})}</h4>{proposal.impact.after.map(id=><p key={id} className="py-1">{unitTitle(id,true)}</p>)}</section></div><p className="text-sm leading-7"><UiText namespace="manuscript" messageKey="synchronizationStartsAgainFromChapterAffectedChapters" values={{invalidateFrom: (proposal.impact.invalidateFrom), length: (proposal.impact.affectedUnitIds.length)}} /></p>{proposal.impact.references.map((item,i)=><p key={i} className="text-sm leading-6"><UiText namespace="manuscript" messageKey="related" values={{item: (item)}} /></p>)}{proposal.impact.warnings.map((item,i)=><ManuscriptNotice key={i}>{item}</ManuscriptNotice>)}</>:<p className="text-sm">{uiI18n.t("reviewTheTargetChapterAndContinuityWithIts", {ns: "manuscript"})}</p>}<p className="text-sm leading-7">{uiI18n.t("theOriginalManuscriptAndOutlineRemainReadOnly", {ns: "manuscript"})}</p><label className="flex items-start gap-2 text-sm leading-6"><input className="mt-1 accent-primary" type="checkbox" checked={ack} onChange={e=>setAck(e.target.checked)}/>{uiI18n.t("confirmThisImpactAndAcceptOnlyThisStructure", {ns: "manuscript"})}</label><Button variant="ghost" disabled={apply.isPending} onClick={reset}>{uiI18n.t("backToEditing", {ns: "manuscript"})}</Button><Button disabled={!ack||apply.isPending||proposal.status!=="pending"} onClick={()=>apply.mutate()}>{apply.isPending?uiI18n.t("saving", {ns: "manuscript"}):uiI18n.t("confirmThisStructureRevision", {ns: "manuscript"})}</Button></div>}
    {preview.error||apply.error?<ManuscriptNotice error>{(preview.error??apply.error)?.message}</ManuscriptNotice>:null}
  </section>;
}
