import {randomUUID} from "node:crypto";
import type { ManuscriptRevisionProposal } from "@prisma/client";
import {validateOutlineDocument,type OutlineDocument} from "@ai-novel/shared/types/outline";
import {prisma} from "../../../../db/prisma";
import {queueManualChapterSync} from "../../../../services/novel/chapterEditor/synchronization/ManualChapterSyncStore";
import {queueManualChapterTimeline} from "../../../timeline";
import {sha256} from "../domain/source";
import {assertManuscriptSnapshot,json,readManuscriptState,takeManuscriptSnapshot,ManuscriptWorkspaceService,mergeChapterFingerprint,type ManuscriptDb} from "./ManuscriptWorkspaceService";
import { invalidateManuscriptStructure, writeManuscriptChapterOrders, type ManuscriptMergeUndo } from "./ManuscriptStructureWrites";
export type ManuscriptStructureOperation={kind:"insert_unit";afterUnitId?:string|null;beforeUnitId?:string|null;title:string;purpose?:string;content?:string;newUnitId?:string;newChapterId?:string}|{kind:"deactivate_unit";unitId:string;expectedUnitRevision?:number}|{kind:"restore_unit";unitId:string;afterUnitId?:string|null}|{kind:"merge_units";unitIds:string[];title:string};
export type ManuscriptStructureRequest={expectedStructureVersion:number;requestKey:string;operations:ManuscriptStructureOperation[];unitId?:string;baseUnitRevision?:number;baseContentHash?:string;baselineOutlineRevisionId?:string|null;baseWorkingOutlineRevisionId?:string|null};
async function unitVersions(db:ManuscriptDb,projectId:string){const s=await readManuscriptState(db,projectId),chapters=await db.chapter.findMany({where:{novelId:s.project.novelId!},select:{id:true,content:true}});return s.units.map(unit=>({id:unit.id,revision:unit.workingRevision,status:unit.status,hash:sha256(chapters.find(ch=>ch.id===unit.chapterId)?.content??"")})).sort((a,b)=>a.id.localeCompare(b.id));}
function validate(request:ManuscriptStructureRequest){if(!Number.isInteger(request.expectedStructureVersion)||!request.requestKey?.trim()||request.requestKey.length>160||!Array.isArray(request.operations)||!request.operations.length||request.operations.length>20)throw Error("MANUSCRIPT_REQUEST_INVALID");for(const op of request.operations){if(!["insert_unit","deactivate_unit","restore_unit","merge_units"].includes(op.kind))throw Error("MANUSCRIPT_REQUEST_INVALID");if((op.kind==="insert_unit"||op.kind==="merge_units")&&(!op.title?.trim()||op.title.length>200))throw Error("MANUSCRIPT_REQUEST_INVALID");if(op.kind==="merge_units"&&(!Array.isArray(op.unitIds)||op.unitIds.length<2||new Set(op.unitIds).size!==op.unitIds.length))throw Error("MANUSCRIPT_REQUEST_INVALID");if(op.kind==="insert_unit"&&(op.content!==undefined&&typeof op.content!=="string"))throw Error("MANUSCRIPT_REQUEST_INVALID");}}
type State=Awaited<ReturnType<typeof readManuscriptState>>;
function assertBase(s:State,request:ManuscriptStructureRequest){if(s.project.structureVersion!==request.expectedStructureVersion||(request.baselineOutlineRevisionId!==undefined&&request.baselineOutlineRevisionId!==s.project.baselineOutlineRevisionId)||(request.baseWorkingOutlineRevisionId!==undefined&&request.baseWorkingOutlineRevisionId!==(s.working?.currentRevisionId??null)))throw Error("REVISION_BASE_STALE");const unit=request.unitId?s.units.find(unit=>unit.id===request.unitId):s.units.find(unit=>unit.status==="active");if(request.baseUnitRevision!==undefined&&request.baseUnitRevision!==(unit?.workingRevision??0))throw Error("REVISION_BASE_STALE");if(request.baseContentHash!==undefined&&request.baseContentHash!==unit?.contentHash)throw Error("REVISION_BASE_STALE");}
function projectOrder(s:State,ops:ManuscriptStructureOperation[]){let after=s.units.filter(unit=>unit.status==="active").map(unit=>unit.id);const before=[...after];let from=after.length+1;const affected=new Set<string>();for(const op of ops){if(op.kind==="insert_unit"){const at=op.afterUnitId?after.indexOf(op.afterUnitId)+1:0;if(op.afterUnitId&&at===0)throw Error("MANUSCRIPT_UNIT_INVALID");if(op.beforeUnitId!==undefined&&(after[at]??null)!==op.beforeUnitId)throw Error("REVISION_BASE_STALE");after.splice(at,0,op.newUnitId!);from=Math.min(from,at+1);affected.add(op.newUnitId!);}else if(op.kind==="deactivate_unit"){const at=after.indexOf(op.unitId),unit=s.units.find(u=>u.id===op.unitId);if(at<0||!unit)throw Error("UNIT_INACTIVE");if(op.expectedUnitRevision!==undefined&&unit.workingRevision!==op.expectedUnitRevision)throw Error("REVISION_BASE_STALE");after.splice(at,1);from=Math.min(from,at+1);affected.add(op.unitId);}else if(op.kind==="restore_unit"){const unit=s.units.find(unit=>unit.id===op.unitId);if(!unit||unit.status!=="inactive"||after.includes(unit.id))throw Error("MANUSCRIPT_UNIT_INVALID");const at=op.afterUnitId?after.indexOf(op.afterUnitId)+1:0;if(op.afterUnitId&&at===0)throw Error("MANUSCRIPT_UNIT_INVALID");after.splice(at,0,op.unitId);from=Math.min(from,at+1);affected.add(op.unitId);}else{const indexes=op.unitIds.map(id=>after.indexOf(id)).sort((a,b)=>a-b);if(indexes.some((n,i)=>n<0||(i>0&&n!==indexes[i-1]!+1)))throw Error("MANUSCRIPT_MERGE_NON_ADJACENT");const keeper=after[indexes[0]!]!;after.splice(indexes[0]!,indexes.length,keeper);from=Math.min(from,indexes[0]!+1);op.unitIds.forEach(id=>affected.add(id));}}return {before,after,affectedUnitIds:[...new Set([...affected,...before.slice(from-1)])],references:[] as string[],warnings:["原稿与原纲基线不变。后章正文不会自动重写；相关承接、人物和伏笔引用需要核对。"],invalidateFrom:Math.min(from,Math.max(1,before.length))};}
function referenceImpact(document:OutlineDocument|undefined,ids:string[]){if(!document)return [];const affected=new Set(ids);return [...document.characters.filter(c=>c.appearanceNodeIds.some(id=>affected.has(id))).map(c=>`人物「${c.name}」的出场引用`),...document.payoffs.filter(p=>[...p.setupChapterNodeIds,...p.payoffChapterNodeIds,...p.relatedNodeIds].some(id=>affected.has(id))).map(p=>`伏笔计划「${p.title}」的章节引用（不代表已发生或兑现）`),...document.facts.filter(f=>f.relatedNodeIds.some(id=>affected.has(id))||(f.scope.nodeId&&affected.has(f.scope.nodeId))).map(f=>`固定设定「${f.title}」的适用范围`),...document.volumes.filter(v=>v.chapterNodeIds.some(id=>affected.has(id))).map(v=>`卷「${v.title}」的章节顺序`)];}
 export class ManuscriptStructureService {
  private async assertLongNovel(projectId:string){const project=await prisma.manuscriptProject.findUnique({where:{id:projectId},select:{narrativeForm:true}});if(project?.narrativeForm==="short_story")throw Error("SHORT_STORY_STRUCTURE_UNAVAILABLE");}
  async preview(projectId:string,request:ManuscriptStructureRequest){validate(request);await this.assertLongNovel(projectId);const payloadHash=sha256(JSON.stringify(request)),old=await prisma.manuscriptRevisionProposal.findUnique({where:{requestKey:request.requestKey}});if(old){if(old.projectId!==projectId||old.payloadHash!==payloadHash)throw Error("REQUEST_KEY_CONFLICT");return new ManuscriptWorkspaceService().proposalView(old);}const s=await readManuscriptState(prisma,projectId,request.unitId);assertBase(s,request);const ops=request.operations.map(op=>op.kind==="insert_unit"?{...op,newUnitId:randomUUID(),newChapterId:randomUUID()}:op),impact=projectOrder(s,ops);if(ops.some(op=>op.kind==="restore_unit"))impact.warnings.push("恢复合并后停用的来源章可能与现有合并章内容重复，请核对原文范围与承接。");const revision=s.working?.currentRevisionId?await prisma.outlineRevision.findUnique({where:{id:s.working.currentRevisionId}}):null;impact.references=referenceImpact(revision?validateOutlineDocument(JSON.parse(revision.documentJson)):undefined,impact.affectedUnitIds);const snapshot=await takeManuscriptSnapshot(prisma,projectId,request.unitId);const row=await prisma.manuscriptRevisionProposal.create({data:{projectId,kind:"structure",status:"pending",baseStructureVersion:snapshot.structureVersion,baselineOutlineRevisionId:snapshot.baselineRevisionId,baseWorkingOutlineRevisionId:snapshot.workingRevisionId,dependenciesJson:JSON.stringify({snapshot,units:await unitVersions(prisma,projectId)}),operationsJson:JSON.stringify({operations:ops,impact}),requestKey:request.requestKey,payloadHash}});return new ManuscriptWorkspaceService().proposalView(row);}
  async apply(projectId:string,id:string,input:{requestKey:string;expectedStructureVersion:number;confirmImpact?:boolean;operations?:ManuscriptStructureOperation[]}){
   await this.assertLongNovel(projectId);
  if(!input.requestKey?.trim())throw Error("MANUSCRIPT_REQUEST_INVALID");return prisma.$transaction(async tx=>{
   const row=await tx.manuscriptRevisionProposal.findFirst({where:{id,projectId,kind:"structure"}});if(!row)throw Error("MANUSCRIPT_NOT_FOUND");const applyHash=sha256(JSON.stringify(input));if(row.status==="applied"){const receipt=json<any>(row.appliedReceiptJson,{});if(receipt.applyHash!==applyHash)throw Error("REQUEST_KEY_CONFLICT");return {id,status:"applied",...receipt,replayed:true};}if(row.status!=="pending")throw Error("REVISION_BASE_STALE");if(input.confirmImpact!==true)throw Error("STRUCTURE_IMPACT_CONFIRM_REQUIRED");
   const locked=await tx.manuscriptProject.updateMany({where:{id:projectId,structureVersion:input.expectedStructureVersion},data:{structureVersion:input.expectedStructureVersion}});if(!locked.count)throw Error("REVISION_BASE_STALE");
   const deps=json<any>(row.dependenciesJson,{}),payload=json<any>(row.operationsJson,{});await assertManuscriptSnapshot(tx,projectId,deps.snapshot);if(JSON.stringify(deps.units)!==JSON.stringify(await unitVersions(tx,projectId)))throw Error("REVISION_BASE_STALE");
   const s=await readManuscriptState(tx,projectId),ops=payload.operations as ManuscriptStructureOperation[],impact=projectOrder(s,ops);
   for(const unit of s.units){const locked=await tx.manuscriptUnit.updateMany({where:{id:unit.id,workingRevision:unit.workingRevision,status:unit.status,contentHash:unit.contentHash},data:{workingRevision:unit.workingRevision}});if(!locked.count)throw Error("REVISION_BASE_STALE");}
   let undoSource: Omit<ManuscriptMergeUndo, "afterWorkingRevisionId" | "afterHash"> | undefined;
   for (const op of ops) {
    if (op.kind === "insert_unit") {
     await tx.chapter.create({data:{id:op.newChapterId,novelId:s.project.novelId!,title:op.title,content:op.content??"",expectation:op.purpose,order:-1000000,generationState:"drafted"}});
     await tx.manuscriptUnit.create({data:{id:op.newUnitId,projectId,chapterId:op.newChapterId,sourceRangesJson:"[]",originalTitle:op.title,sourceId:null,status:"active",displayOrder:-1000000,workingRevision:1,contentHash:sha256(op.content??"")}});
    } else if (op.kind === "deactivate_unit" || op.kind === "restore_unit") {
     await tx.manuscriptUnit.update({where:{id:op.unitId},data:{status:op.kind === "restore_unit" ? "active" : "inactive",workingRevision:{increment:1}}});
    } else {
     const ordered = s.units.filter((unit) => op.unitIds.includes(unit.id)).sort((a,b) => a.displayOrder-b.displayOrder);
     const keeper = ordered[0]!;
     const chapters = await tx.chapter.findMany({ where: { novelId: s.project.novelId!, id: { in: ordered.map((unit) => unit.chapterId!) } } });
     const keeperChapter = chapters.find((chapter) => chapter.id === keeper.chapterId);
     if (!keeperChapter || chapters.length !== op.unitIds.length) throw Error("REVISION_BASE_STALE");
     if (ops.length === 1) undoSource = {
      keeperUnitId: keeper.id, title: keeperChapter.title, content: keeperChapter.content,
      participants: ordered.map((unit) => unit.id), beforeWorkingRevisionId: s.working?.currentRevisionId ?? null,
     };
     const content = ordered.map((unit) => chapters.find((chapter) => chapter.id === unit.chapterId)?.content ?? "").join("");
     await tx.chapter.update({ where: { id: keeperChapter.id }, data: { title: op.title, content } });
     await tx.manuscriptUnit.update({where:{id:keeper.id},data:{sourceId:ordered.find(u=>u.sourceId)?.sourceId??null,sourceRangesJson:JSON.stringify(ordered.flatMap(u=>json<any[]>(u.sourceRangesJson,[]))),workingRevision:{increment:1},contentHash:sha256(content)}});
     for (const unit of ordered.slice(1)) await tx.manuscriptUnit.update({where:{id:unit.id},data:{status:"inactive",workingRevision:{increment:1}}});
    }
   }
   let units = await tx.manuscriptUnit.findMany({ where: { projectId }, orderBy: { id: "asc" } });
   const orders = new Map(impact.after.map((id, index) => [id, index + 1]));
   let disabled = 0;
   for (const unit of units) if (!orders.has(unit.id)) orders.set(unit.id, --disabled);
   await writeManuscriptChapterOrders(tx, units, orders);
   units = await tx.manuscriptUnit.findMany({ where: { projectId }, orderBy: { displayOrder: "asc" } });
   impact.references = payload.impact.references;
   const afterWorkingRevisionId = await updateWorkingOutline(tx, s, units, ops, impact.references);
   const affectedChapterIds=units.filter(u=>impact.affectedUnitIds.includes(u.id)).map(u=>u.chapterId!);
   await invalidateManuscriptStructure(tx, projectId, s.project.novelId!, affectedChapterIds, id);
   for(const op of ops){const unitId=op.kind==="insert_unit"?op.newUnitId:op.kind==="merge_units"?s.units.filter(u=>op.unitIds.includes(u.id)).sort((a,b)=>a.displayOrder-b.displayOrder)[0]?.id:op.kind==="restore_unit"?op.unitId:null;if(unitId){const unit=units.find(u=>u.id===unitId),chapter=unit?await tx.chapter.findUnique({where:{id:unit.chapterId!}}):null;if(chapter?.content){await queueManualChapterSync(tx,chapter);await queueManualChapterTimeline(tx,chapter);}}}
   let dependenciesJson = row.dependenciesJson;
   if (undoSource) {
    const afterHash = await mergeChapterFingerprint(tx, s.project.novelId!, units, undoSource.participants);
    if (!afterHash) throw Error("REVISION_BASE_STALE");
    const mergeUndo: ManuscriptMergeUndo = { ...undoSource, afterHash, afterWorkingRevisionId };
    dependenciesJson = JSON.stringify({ ...deps, mergeUndo });
   }
   await tx.manuscriptProject.update({where:{id:projectId},data:{structureVersion:{increment:1}}});const receipt={applyHash,requestKey:input.requestKey,structureVersion:s.project.structureVersion+1,impact,beforeUnits:s.units,changedUnitIds:impact.affectedUnitIds};await tx.manuscriptRevisionProposal.update({where:{id},data:{status:"applied",appliedReceiptJson:JSON.stringify(receipt),dependenciesJson}});return {id,status:"applied",...receipt,replayed:false};
  });
 }
}
async function updateWorkingOutline(tx:ManuscriptDb,s:State,units:State["units"],ops:ManuscriptStructureOperation[],references:string[]){
 if(!s.working?.currentRevisionId)return null;const previous=await tx.outlineRevision.findFirst({where:{id:s.working.currentRevisionId,projectId:s.working.id}});if(!previous)throw Error("REVISION_BASE_STALE");const doc=validateOutlineDocument(JSON.parse(previous.documentJson));const chapters=await tx.chapter.findMany({where:{novelId:s.project.novelId!}});
 for(const unit of units){let node=doc.chapters.find(c=>c.nodeId===unit.id);const title=chapters.find(ch=>ch.id===unit.chapterId)?.title??unit.originalTitle;
  if(!node&&ops.some(op=>op.kind==="insert_unit"&&op.newUnitId===unit.id)){const insert=ops.find(op=>op.kind==="insert_unit"&&op.newUnitId===unit.id) as Extract<ManuscriptStructureOperation,{kind:"insert_unit"}>;const preceding=units.find(u=>u.displayOrder===unit.displayOrder-1),priorNode=doc.chapters.find(ch=>ch.nodeId===preceding?.id);let volume=doc.volumes.find(v=>v.nodeId===priorNode?.volumeNodeId)??doc.volumes[0];if(!volume){volume={nodeId:randomUUID(),title:"工作稿章节",order:1,planningDepth:"rough",summary:"工作稿结构分组，不代表原稿分卷。",chapterNodeIds:[]};doc.volumes.push(volume);}node={nodeId:unit.id,volumeNodeId:volume.nodeId,title,order:unit.displayOrder,planningDepth:"rough",summary:insert.purpose??"",purpose:insert.purpose??"",characterNodeIds:[],payoffNodeIds:[]};doc.chapters.push(node);volume.chapterNodeIds.push(node.nodeId);}
  if(node){node.title=unit.status==="inactive"?`${title}（工作稿已停用）`:title;node.order=unit.displayOrder;}
 }
 for(const volume of doc.volumes)volume.chapterNodeIds.sort((a,b)=>{const ua=units.find(u=>u.id===a),ub=units.find(u=>u.id===b);return (ua?.status==="inactive"?100000+Math.abs(ua.displayOrder):ua?.displayOrder??1000000)-(ub?.status==="inactive"?100000+Math.abs(ub.displayOrder):ub?.displayOrder??1000000);});
 const revision=await tx.outlineRevision.create({data:{projectId:s.working.id,version:s.working.currentVersion+1,parentRevisionId:previous.id,documentJson:JSON.stringify(validateOutlineDocument(doc)),sourceType:"manuscript_structure",diffSummary:JSON.stringify({references,rule:"仅结构与有效顺序变化；人物/伏笔/固定设定引用保留待核对，不自动改写事实。"})}});const changed=await tx.outlineProject.updateMany({where:{id:s.working.id,currentVersion:s.working.currentVersion,currentRevisionId:previous.id},data:{currentVersion:{increment:1},currentRevisionId:revision.id}});if(!changed.count)throw Error("REVISION_BASE_STALE");
 return revision.id;
}

export async function undoManuscriptMerge(
 tx: ManuscriptDb, projectId: string, row: ManuscriptRevisionProposal,
 input: { expectedStructureVersion: number; expectedAfterHash: string; requestKey: string }, payloadHash: string,
) {
 const { mergeUndo } = json<{ mergeUndo?: ManuscriptMergeUndo }>(row.dependenciesJson, {});
 if (!mergeUndo) throw Error("MANUSCRIPT_MERGE_UNDO_UNAVAILABLE");
 const receipt = json<{
  structureVersion?: number; undoProposalId?: string; beforeUnits?: State["units"]; changedUnitIds?: string[];
 }>(row.appliedReceiptJson, {});
 if (receipt.undoProposalId || !receipt.beforeUnits || !receipt.changedUnitIds
  || receipt.structureVersion !== input.expectedStructureVersion || mergeUndo.afterHash !== input.expectedAfterHash) {
  throw Error("MANUSCRIPT_MERGE_UNDO_STALE");
 }
 const lock = await tx.manuscriptProject.updateMany({
  where: { id: projectId, structureVersion: input.expectedStructureVersion },
  data: { structureVersion: input.expectedStructureVersion },
 });
 if (!lock.count) {
  const replay = await tx.manuscriptRevisionProposal.findUnique({ where: { requestKey: input.requestKey } });
  if (replay?.projectId === projectId && replay.payloadHash === payloadHash) {
   return { ...json<Record<string, unknown>>(replay.appliedReceiptJson, {}), id: replay.id, replayed: true };
  }
  throw Error("MANUSCRIPT_MERGE_UNDO_STALE");
 }
 const state = await readManuscriptState(tx, projectId, mergeUndo.keeperUnitId);
 const novelId = state.project.novelId!;
 const beforeUnits = new Map(receipt.beforeUnits.map((unit) => [unit.id, unit]));
 if ((state.working?.currentRevisionId ?? null) !== mergeUndo.afterWorkingRevisionId
  || state.units.length !== beforeUnits.size
  || state.units.some((unit) => beforeUnits.get(unit.id)?.chapterId !== unit.chapterId)
  || await mergeChapterFingerprint(tx, novelId, state.units, mergeUndo.participants) !== mergeUndo.afterHash) {
  throw Error("MANUSCRIPT_MERGE_UNDO_STALE");
 }

 const keeper = state.chapter!;
 const restoredKeeper = await tx.chapter.updateMany({
  where: { id: keeper.id, novelId, title: keeper.title, content: keeper.content },
  data: { title: mergeUndo.title, content: mergeUndo.content },
 });
 if (!restoredKeeper.count) throw Error("MANUSCRIPT_MERGE_UNDO_STALE");
 for (const id of mergeUndo.participants) {
  const before = beforeUnits.get(id)!;
  await tx.manuscriptUnit.update({ where: { id }, data: {
   status: before.status, sourceId: before.sourceId, sourceRangesJson: before.sourceRangesJson,
   contentHash: before.contentHash, workingRevision: { increment: 1 },
  } });
 }
 await writeManuscriptChapterOrders(tx, state.units, new Map(receipt.beforeUnits.map((unit) => [unit.id, unit.displayOrder])));
 if (mergeUndo.beforeWorkingRevisionId) {
  const working = state.working!;
  const before = await tx.outlineRevision.findFirstOrThrow({ where: { id: mergeUndo.beforeWorkingRevisionId, projectId: working.id } });
  const restored = await tx.outlineRevision.create({ data: {
   projectId: working.id, version: working.currentVersion + 1, parentRevisionId: working.currentRevisionId,
   documentJson: before.documentJson, sourceType: "manuscript_structure", diffSummary: JSON.stringify({ undoMerge: row.id }),
  } });
  const moved = await tx.outlineProject.updateMany({
   where: { id: working.id, currentVersion: working.currentVersion, currentRevisionId: mergeUndo.afterWorkingRevisionId },
   data: { currentRevisionId: restored.id, currentVersion: { increment: 1 } },
  });
  if (!moved.count) throw Error("MANUSCRIPT_MERGE_UNDO_STALE");
 }

 const affected = new Set(receipt.changedUnitIds);
 await invalidateManuscriptStructure(tx, projectId, novelId, state.units.filter((unit) => affected.has(unit.id)).map((unit) => unit.chapterId!));
 for (const id of mergeUndo.participants) {
  const before = beforeUnits.get(id)!;
  if (!before.chapterId || before.status !== "active") continue;
  const chapter = await tx.chapter.findUniqueOrThrow({ where: { id: before.chapterId } });
  const sync = await queueManualChapterSync(tx, chapter);
  await queueManualChapterTimeline(tx, chapter, undefined, sync.revision);
 }
 await tx.manuscriptProject.update({ where: { id: projectId }, data: { structureVersion: { increment: 1 } } });
 const undoReceipt = { structureVersion: input.expectedStructureVersion + 1, restoredUnitIds: mergeUndo.participants };
 const undo = await tx.manuscriptRevisionProposal.create({ data: {
  projectId, kind: "undo", status: "applied", baseStructureVersion: input.expectedStructureVersion,
  requestKey: input.requestKey, payloadHash, operationsJson: JSON.stringify({ undoes: row.id }),
  appliedReceiptJson: JSON.stringify(undoReceipt),
 } });
 await tx.manuscriptRevisionProposal.update({ where: { id: row.id }, data: {
  appliedReceiptJson: JSON.stringify({ ...receipt, undoProposalId: undo.id }),
 } });
 return { ...undoReceipt, id: undo.id, replayed: false };
}
