const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'b1-structure-'));
Object.assign(process.env,{NODE_ENV:'test',AI_NOVEL_RUNTIME:'desktop',AI_NOVEL_APP_DATA_DIR:dir,DATABASE_URL:'file:'+path.join(dir,'b1.db')});
const {prisma}=require('../dist/db/prisma');
const {ensureRuntimeDatabaseReady}=require('../dist/db/runtimeMigrations');
const {ManuscriptStructureService}=require('../dist/modules/novel/manuscript/application/ManuscriptStructureService');
const {sha256}=require('../dist/modules/novel/manuscript/domain/source');
let n=0;
async function fixture(){
 const projectId='structure-'+(++n),novelId='novel-'+projectId,sourceId='source-'+projectId;
 const novel=await prisma.novel.create({data:{id:novelId,title:'原稿',directorVersion:'v1'}});
 await prisma.manuscriptProject.create({data:{id:projectId,novelId,activeSourceId:sourceId,status:'confirmed',structureVersion:1}});
 await prisma.manuscriptSource.create({data:{id:sourceId,projectId,version:1,rawBytes:Buffer.from('甲乙丙'),encoding:'utf-8',sourceText:'甲乙丙',sourceHash:sha256('甲乙丙'),rawHash:sha256(Buffer.from('甲乙丙')),charCount:3}});
 for(let i=0;i<3;i++){const chapter=await prisma.chapter.create({data:{novelId,title:`第${i+1}章`,order:i+1,content:['甲','乙','丙'][i],generationState:'drafted'}});await prisma.manuscriptUnit.create({data:{id:`unit-${projectId}-${i+1}`,projectId,sourceId,sourceRangesJson:JSON.stringify([{start:i,end:i+1}]),originalTitle:`第${i+1}章`,sourceOrdinal:i+1,chapterId:chapter.id,displayOrder:i+1,status:'active',workingRevision:1,contentHash:sha256(['甲','乙','丙'][i])}});}
 return {projectId,novelId};
}
function request(projectId,overrides={}){return {expectedStructureVersion:1,baseUnitRevision:1,baseContentHash:sha256('甲'),baselineOutlineRevisionId:null,baseWorkingOutlineRevisionId:null,requestKey:`key-${projectId}`,operations:[],...overrides};}
test.before(()=>ensureRuntimeDatabaseReady());test.after(()=>prisma.$disconnect());
test('preview persists snapshot and apply inserts a stable chapter idempotently',async()=>{
 const {projectId,novelId}=await fixture(),service=new ManuscriptStructureService();
 const input=request(projectId,{operations:[{kind:'insert_unit',afterUnitId:`unit-${projectId}-1`,title:'新章',content:'新正文'}]});
 const preview=await service.preview(projectId,input);assert.equal(preview.kind,'structure');assert.ok(preview.impact);assert.ok(JSON.parse((await prisma.manuscriptRevisionProposal.findUniqueOrThrow({where:{id:preview.id}})).dependenciesJson).snapshot);
 const applied=await service.apply(projectId,preview.id,{...input,confirmImpact:true});assert.equal(applied.status,'applied');assert.equal((await service.apply(projectId,preview.id,{...input,confirmImpact:true})).replayed,true);
 const units=await prisma.manuscriptUnit.findMany({where:{projectId,status:'active'},orderBy:{displayOrder:'asc'}});assert.deepEqual(units.map(x=>x.originalTitle),['第1章','新章','第2章','第3章']);assert.equal(units[1].sourceRangesJson,'[]');assert.equal(units[1].chapterId,(await prisma.chapter.findFirstOrThrow({where:{novelId,title:'新章'}})).id);
 assert.equal((await prisma.manuscriptProject.findUniqueOrThrow({where:{id:projectId}})).structureVersion,2);
});
test('deactivate retains chapter on negative order, restore and merge preserve ordered source ranges',async()=>{
 const {projectId,novelId}=await fixture(),service=new ManuscriptStructureService();
 const unitId=`unit-${projectId}-2`,chapterId=(await prisma.manuscriptUnit.findUniqueOrThrow({where:{id:unitId}})).chapterId;
 let input=request(projectId,{operations:[{kind:'deactivate_unit',unitId}]});let p=await service.preview(projectId,input);await service.apply(projectId,p.id,{...input,confirmImpact:true});
 assert.ok((await prisma.chapter.findUniqueOrThrow({where:{id:chapterId}})).order<0);assert.equal((await prisma.manuscriptUnit.findUniqueOrThrow({where:{id:unitId}})).status,'inactive');
 input=request(projectId,{expectedStructureVersion:2,baseUnitRevision:1,requestKey:`restore-${projectId}`,operations:[{kind:'restore_unit',unitId,afterUnitId:`unit-${projectId}-1`}]});p=await service.preview(projectId,input);await service.apply(projectId,p.id,{...input,confirmImpact:true});
 input=request(projectId,{expectedStructureVersion:3,baseUnitRevision:1,requestKey:`merge-${projectId}`,operations:[{kind:'merge_units',unitIds:[`unit-${projectId}-1`,unitId],title:'合併章'}]});p=await service.preview(projectId,input);await service.apply(projectId,p.id,{...input,confirmImpact:true});
 const keeper=await prisma.manuscriptUnit.findUniqueOrThrow({where:{id:`unit-${projectId}-1`}});assert.deepEqual(JSON.parse(keeper.sourceRangesJson),[{start:0,end:1},{start:1,end:2}]);assert.equal((await prisma.chapter.findUniqueOrThrow({where:{id:keeper.chapterId}})).content,'甲乙');
 assert.equal((await prisma.manuscriptSource.findUniqueOrThrow({where:{id:`source-${projectId}`} })).sourceText,'甲乙丙');assert.equal(await prisma.chapter.count({where:{novelId}}),3);
});
test('payload conflict and stale snapshot reject without partial writes',async()=>{
 const {projectId}=await fixture(),service=new ManuscriptStructureService(),input=request(projectId,{operations:[{kind:'insert_unit',title:'新',content:''}]});const preview=await service.preview(projectId,input);
 await prisma.chapter.update({where:{id:(await prisma.manuscriptUnit.findUniqueOrThrow({where:{id:`unit-${projectId}-1`}})).chapterId},data:{content:'并发编辑'}});
 await assert.rejects(()=>service.apply(projectId,preview.id,{...input,confirmImpact:true}),/REVISION_BASE_STALE/);assert.equal(await prisma.manuscriptUnit.count({where:{projectId}}),3);
 await assert.rejects(()=>service.preview(projectId,{...input,operations:[{kind:'insert_unit',title:'变化'}]}),/REQUEST_KEY_CONFLICT/);
});

const {createManuscriptOutline}=require('../dist/modules/novel/manuscript/application/ManuscriptBaselineService');
const {readActiveManuscriptChapters}=require('../dist/modules/novel/manuscript/application/ManuscriptWorkspaceService');
const {ManuscriptWorkspaceService,takeManuscriptSnapshot}=require('../dist/modules/novel/manuscript/application/ManuscriptWorkspaceService');
const {ManuscriptRevisionService}=require('../dist/modules/novel/manuscript/application/ManuscriptRevisionService');
async function attachOutline(projectId){const units=await prisma.manuscriptUnit.findMany({where:{projectId},orderBy:{displayOrder:'asc'}});const document={schemaVersion:1,story:{nodeId:'story-'+projectId,title:'原纲',premise:'',synopsis:'甲乙丙',theme:'',tone:'',endingDirection:'丙保留'},volumes:[{nodeId:'volume-'+projectId,title:'第一卷',order:1,planningDepth:'detailed',summary:'',chapterNodeIds:units.map(u=>u.id)}],chapters:units.map(u=>({nodeId:u.id,volumeNodeId:'volume-'+projectId,title:u.originalTitle,order:u.displayOrder,planningDepth:'detailed',summary:u.originalTitle,characterNodeIds:['person-a-'+projectId,'person-b-'+projectId],payoffNodeIds:['payoff-'+projectId]})),characters:['a','b'].map(id=>({nodeId:'person-'+id+'-'+projectId,name:'同名人',appearanceNodeIds:[units[1].id]})),payoffs:[{nodeId:'payoff-'+projectId,title:'计划中的钥匙',kind:'foreshadowing',setupDescription:'计划',payoffDescription:'计划',setupChapterNodeIds:[units[1].id],payoffChapterNodeIds:[units[2].id],relatedNodeIds:[]}],facts:[{nodeId:'fact-'+projectId,title:'身份不变',content:'甲的身份保持不变',scope:{type:'chapter',nodeId:units[1].id},relatedNodeIds:[units[1].id],immutable:true}]};const baseline=await createManuscriptOutline(prisma,'冻结原纲',document,'author_provided'),working=await createManuscriptOutline(prisma,'独立工作纲',document,'manuscript_working_copy');await prisma.manuscriptProject.update({where:{id:projectId},data:{status:'revision_ready',baselineOutlineRevisionId:baseline.revisionId,workingOutlineProjectId:working.projectId}});return {baseline,working,document};}
test('front/middle/tail additions update exact working outline while frozen revision and old chapter identities remain unchanged',async()=>{for(const position of [null,1,3]){const {projectId,novelId}=await fixture(),outline=await attachOutline(projectId),service=new ManuscriptStructureService(),before=await prisma.manuscriptUnit.findMany({where:{projectId}}),source=await prisma.manuscriptSource.findUniqueOrThrow({where:{id:'source-'+projectId}});const p=await service.preview(projectId,{expectedStructureVersion:1,operations:[{kind:'insert_unit',afterUnitId:position?`unit-${projectId}-${position}`:null,title:'新插入章',purpose:'补充承接'}],requestKey:'insert-'+projectId});await service.apply(projectId,p.id,{expectedStructureVersion:1,confirmImpact:true,requestKey:'apply-'+projectId});const project=await prisma.manuscriptProject.findUniqueOrThrow({where:{id:projectId}}),working=await prisma.outlineProject.findUniqueOrThrow({where:{id:project.workingOutlineProjectId}}),revision=await prisma.outlineRevision.findUniqueOrThrow({where:{id:working.currentRevisionId}}),doc=JSON.parse(revision.documentJson);assert.equal(doc.chapters.length,4);assert.equal(doc.characters.length,2);assert.equal(project.baselineOutlineRevisionId,outline.baseline.revisionId);assert.deepEqual(JSON.parse((await prisma.outlineRevision.findUniqueOrThrow({where:{id:outline.baseline.revisionId}})).documentJson),outline.document);for(const unit of before)assert.equal((await prisma.manuscriptUnit.findUniqueOrThrow({where:{id:unit.id}})).chapterId,unit.chapterId);assert.equal((await prisma.manuscriptSource.findUniqueOrThrow({where:{id:source.id}})).sourceHash,source.sourceHash);assert.equal(await prisma.chapter.count({where:{novelId}}),4);}});
test('disable impact names actual references; active catalog, TXT export and previous-working context exclude disabled body',async()=>{const {projectId,novelId}=await fixture(),outline=await attachOutline(projectId),service=new ManuscriptStructureService(),unitId=`unit-${projectId}-2`;const p=await service.preview(projectId,{expectedStructureVersion:1,operations:[{kind:'deactivate_unit',unitId}],requestKey:'disable-'+projectId});assert.ok(p.impact.references.some(x=>x.includes('同名人')));assert.ok(p.impact.references.some(x=>x.includes('计划中的钥匙')));await service.apply(projectId,p.id,{expectedStructureVersion:1,confirmImpact:true,requestKey:'apply-'+projectId});const active=await readActiveManuscriptChapters(prisma,novelId);assert.deepEqual(active.map(ch=>ch.content),['甲','丙']);const {novelExportService}=require('../dist/modules/export/novelExport.service');const exported=await novelExportService.buildExportContent(novelId,'txt');assert.ok(!exported.content.includes('乙'));const {buildManuscriptRevisionContext}=require('../dist/modules/novel/manuscript/application/ManuscriptRevisionService');const context=await buildManuscriptRevisionContext(projectId,`unit-${projectId}-3`);assert.deepEqual(context.previousWorkingChapters.map(x=>x.content),['甲']);assert.equal(context.wholeBookPlanningConstraints.label,'全书约束，不代表本章已经发生');assert.equal(await prisma.storyStateSnapshot.count({where:{novelId}}),0);assert.equal((await prisma.outlineRevision.findUniqueOrThrow({where:{id:outline.baseline.revisionId}})).sourceType,'author_provided');});
test('merge preview becomes stale after a non-first target body edit and cannot silently recompute its payload',async()=>{const {projectId}=await fixture(),service=new ManuscriptStructureService();const p=await service.preview(projectId,{expectedStructureVersion:1,operations:[{kind:'merge_units',unitIds:[`unit-${projectId}-2`,`unit-${projectId}-3`],title:'合并'}],requestKey:'merge-stale-'+projectId});const unit=await prisma.manuscriptUnit.findUniqueOrThrow({where:{id:`unit-${projectId}-3`}});await prisma.chapter.update({where:{id:unit.chapterId},data:{content:'作者的新丙'}});await assert.rejects(service.apply(projectId,p.id,{expectedStructureVersion:1,confirmImpact:true,requestKey:'apply-'+projectId}),/REVISION_BASE_STALE/);assert.equal((await prisma.manuscriptUnit.findUniqueOrThrow({where:{id:unit.id}})).status,'active');});
test('structure adoption requires explicit impact confirmation',async()=>{const {projectId}=await fixture(),service=new ManuscriptStructureService(),p=await service.preview(projectId,{expectedStructureVersion:1,operations:[{kind:'deactivate_unit',unitId:`unit-${projectId}-2`}],requestKey:'ack-'+projectId});await assert.rejects(service.apply(projectId,p.id,{expectedStructureVersion:1,requestKey:'apply-'+projectId}),/STRUCTURE_IMPACT_CONFIRM_REQUIRED/);});

async function mergeFirstTwo(projectId) {
  const structures = new ManuscriptStructureService();
  const preview = await structures.preview(projectId, {
    expectedStructureVersion: 1, requestKey: 'merge-undo-' + projectId,
    operations: [{ kind: 'merge_units', unitIds: [`unit-${projectId}-1`, `unit-${projectId}-2`], title: '合并稿' }],
  });
  await structures.apply(projectId, preview.id, { expectedStructureVersion: 1, confirmImpact: true, requestKey: 'apply-undo-' + projectId });
  return new ManuscriptWorkspaceService().get(projectId);
}

async function editUnit(projectId, unitId, content) {
  const state = await takeManuscriptSnapshot(prisma, projectId, unitId);
  return new ManuscriptRevisionService().manualSave(projectId, unitId, {
    content, expectedStructureVersion: state.structureVersion, baseUnitRevision: state.unitRevision,
    baseContentHash: state.contentHash, baselineOutlineRevisionId: state.baselineRevisionId,
    baseWorkingOutlineRevisionId: state.workingRevisionId, requestKey: 'edit-merge-' + unitId,
  });
}

test('undoing a merge restores the authored anchor, source ranges, stable chapter order and working outline atomically', async () => {
  const { projectId, novelId } = await fixture();
  const outline = await attachOutline(projectId);
  const anchorId = `unit-${projectId}-1`;
  await editUnit(projectId, anchorId, '编辑过的甲');
  const anchor = await prisma.manuscriptUnit.findUniqueOrThrow({ where: { id: anchorId } });
  await prisma.chapter.update({ where: { id: anchor.chapterId }, data: { title: '编辑过的标题' } });
  const workingBefore = await prisma.outlineRevision.findUniqueOrThrow({ where: { id: outline.working.revisionId } });
  const before = await readActiveManuscriptChapters(prisma, novelId);
  const merged = await mergeFirstTwo(projectId);
  assert.equal(merged.currentUnit.content, '编辑过的甲乙');
  assert.equal(merged.latestMergeUndo.available, true);
  assert.deepEqual(merged.currentUnit.sourceRanges, [{ start: 0, end: 1 }, { start: 1, end: 2 }]);
  await editUnit(projectId, `unit-${projectId}-3`, '随后手改的丙');
  const input = { expectedStructureVersion: 2, expectedAfterHash: merged.latestMergeUndo.afterHash, requestKey: 'undo-' + projectId };
  const revisions = new ManuscriptRevisionService();
  await prisma.$executeRawUnsafe("CREATE TRIGGER fail_merge_undo BEFORE INSERT ON ManuscriptRevisionProposal WHEN NEW.kind = 'undo' BEGIN SELECT RAISE(ABORT, 'undo fault'); END");
  try {
    await assert.rejects(revisions.undo(projectId, merged.latestMergeUndo.proposalId, input));
    const afterFault = await new ManuscriptWorkspaceService().get(projectId);
    assert.equal(afterFault.currentUnit.content, '编辑过的甲乙');
    assert.deepEqual(afterFault.latestMergeUndo, merged.latestMergeUndo);
    assert.equal(afterFault.project.workingOutlineRevisionId, merged.project.workingOutlineRevisionId);
  } finally {
    await prisma.$executeRawUnsafe('DROP TRIGGER fail_merge_undo');
  }
  const undone = await revisions.undo(projectId, merged.latestMergeUndo.proposalId, input);
  const repeated = await revisions.undo(projectId, merged.latestMergeUndo.proposalId, input);
  assert.equal(repeated.id, undone.id);
  assert.equal(repeated.replayed, true);
  const after = await new ManuscriptWorkspaceService().get(projectId);
  const active = await readActiveManuscriptChapters(prisma, novelId);
  assert.deepEqual(active.map((chapter) => chapter.id), before.map((chapter) => chapter.id));
  assert.deepEqual(active.map(({ content, order }) => [content, order]), [['编辑过的甲', 1], ['乙', 2], ['随后手改的丙', 3]]);
  assert.equal(after.currentUnit.title, '编辑过的标题');
  assert.deepEqual(after.currentUnit.sourceRanges, [{ start: 0, end: 1 }]);
  assert.equal(after.latestMergeUndo, null);
  assert.equal(after.project.structureVersion, 3);
  assert.equal(after.project.baselineOutlineRevisionId, outline.baseline.revisionId);
  const workingAfter = await prisma.outlineRevision.findUniqueOrThrow({ where: { id: after.project.workingOutlineRevisionId } });
  assert.notEqual(workingAfter.id, workingBefore.id);
  assert.equal(workingAfter.parentRevisionId, merged.project.workingOutlineRevisionId);
  assert.equal(workingAfter.documentJson, workingBefore.documentJson);
});

test('merge undo refuses to overwrite edits to the merged text or a newer working outline', async () => {
  for (const laterEdit of ['text', 'outline']) {
    const { projectId } = await fixture();
    await attachOutline(projectId);
    const merged = await mergeFirstTwo(projectId);
    if (laterEdit === 'text') {
      await editUnit(projectId, merged.currentUnit.id, '后续修改的合并稿');
    } else {
      const latest = await prisma.outlineRevision.findUniqueOrThrow({ where: { id: merged.project.workingOutlineRevisionId } });
      const next = await prisma.outlineRevision.create({ data: {
        projectId: latest.projectId, parentRevisionId: latest.id, version: latest.version + 1,
        documentJson: latest.documentJson, sourceType: 'manual',
      } });
      await prisma.outlineProject.update({ where: { id: latest.projectId }, data: { currentRevisionId: next.id, currentVersion: next.version } });
    }
    const revisions = new ManuscriptRevisionService();
    const input = { expectedStructureVersion: 2, expectedAfterHash: merged.latestMergeUndo.afterHash, requestKey: 'stale-undo-' + projectId };
    await assert.rejects(revisions.undo(projectId, merged.latestMergeUndo.proposalId, input), /MANUSCRIPT_MERGE_UNDO_STALE/);
    if (laterEdit === 'text') {
      const express = require('express');
      const { manuscriptRouter } = require('../dist/modules/novel/manuscript/http/manuscriptRoutes');
      const app = express().use(express.json()).use('/manuscripts', manuscriptRouter);
      const server = await new Promise((resolve) => { const listener = app.listen(0, '127.0.0.1', () => resolve(listener)); });
      try {
        const endpoint = `http://127.0.0.1:${server.address().port}/manuscripts/${projectId}/changes/${merged.latestMergeUndo.proposalId}/undo`;
        const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
        assert.equal(response.status, 409);
        const error = await response.json();
        assert.equal(error.code, 'MANUSCRIPT_MERGE_UNDO_STALE');
        assert.match(error.error, /对照原稿.*手动拆回/);
      } finally {
        await new Promise((resolve) => server.close(resolve));
      }
    }
    const after = await new ManuscriptWorkspaceService().get(projectId);
    assert.equal(after.latestMergeUndo.available, false);
    assert.equal(after.units.find((unit) => unit.id === `unit-${projectId}-2`).status, 'inactive');
    assert.equal(after.currentUnit.content, laterEdit === 'text' ? '后续修改的合并稿' : '甲乙');
  }
});

for(const [table,trigger]of [['OutlineRevision','BEFORE INSERT'],['OutlineProject','BEFORE UPDATE'],['ManuscriptProject','BEFORE UPDATE'],['ManuscriptRevisionProposal','BEFORE UPDATE']])test('structure adoption rolls back directory and working outline at '+table,async()=>{const {projectId}=await fixture(),outline=await attachOutline(projectId),service=new ManuscriptStructureService(),p=await service.preview(projectId,{expectedStructureVersion:1,operations:[{kind:'insert_unit',title:'回滚章'}],requestKey:'rollback-'+table+projectId});const name='b1_structure_rollback_'+table;await prisma.$executeRawUnsafe(`CREATE TRIGGER "${name}" ${trigger} ON "${table}" BEGIN SELECT RAISE(ABORT,'injected structure rollback'); END`);try{await assert.rejects(service.apply(projectId,p.id,{expectedStructureVersion:1,confirmImpact:true,requestKey:'apply-'+projectId}));}finally{await prisma.$executeRawUnsafe(`DROP TRIGGER "${name}"`);}assert.equal(await prisma.manuscriptUnit.count({where:{projectId}}),3);assert.equal((await prisma.outlineProject.findUniqueOrThrow({where:{id:outline.working.projectId}})).currentRevisionId,outline.working.revisionId);assert.equal((await prisma.manuscriptRevisionProposal.findUniqueOrThrow({where:{id:p.id}})).status,'pending');});

test('shelf and mobile chapter counts exclude disabled retained manuscript bodies',async()=>{
 const {projectId,novelId}=await fixture(),service=new ManuscriptStructureService();
 const p=await service.preview(projectId,{expectedStructureVersion:1,operations:[{kind:'deactivate_unit',unitId:`unit-${projectId}-2`}],requestKey:'catalog-'+projectId});
 await service.apply(projectId,p.id,{expectedStructureVersion:1,confirmImpact:true,requestKey:'catalog-apply-'+projectId});
 const {listNovels}=require('../dist/services/novel/catalog/queries/NovelCatalogQuery');
 const result=await listNovels({page:1,limit:1000});const book=result.items.find(book=>book.id===novelId);
 assert.ok(book);assert.equal(book._count.chapters,2);assert.equal(book.bookProgress.writtenChapters,2);
 assert.equal(await prisma.chapter.count({where:{novelId}}),3);
});
