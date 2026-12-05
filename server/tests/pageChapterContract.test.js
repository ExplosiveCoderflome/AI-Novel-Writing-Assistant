const test = require('node:test');
const assert = require('node:assert/strict');
const {buildChapterPromptContract, buildChapterWriteContext, buildBookContractContext,
  buildChapterWriterContextBlocks} = require('../dist/prompting/prompts/novel/chapterLayeredContext');
const {readConfirmedPageChapter, invalidateChangedPageContracts, assertPageContractSynchronized,
  completePageContractSync} = require('../dist/services/novel/volume/pageContract');

function context() {
  return {
    chapter:{id:'c',order:1,title:'章',expectation:'旧预期',taskSheet:'旧任务',hook:'旧钩子',mustAvoid:'保留限制',
      targetWordCount:3000,sceneCards:JSON.stringify({targetWordCount:3000,scenes:[1,2,3].map(i=>({key:`scene-${i}`,title:'场景',
        purpose:'任务',entryState:'旧入场',exitState:'旧离场',targetWordCount:1000,mustAdvance:[],mustPreserve:[],forbiddenExpansion:['旧禁区']}))})},
    plan:{title:'旧计划标题',objective:'旧计划目标',hookTarget:'旧计划钩子',mustAdvance:[],mustPreserve:[],riskNotes:[],
      reveals:[],participants:[]},
    chapterStateGoal:{summary:'旧状态目标',targetConflicts:[],targetRelationships:[],targetPayoffs:[],protectedSecrets:[]},
    protectedSecrets:[],characterRoster:[],characterHardFacts:[],creativeDecisions:[],openAuditIssues:[],openConflicts:[],
    previousChaptersSummary:[],ledgerPendingItems:[],ledgerUrgentItems:[],ledgerOverdueItems:[],
    continuation:{enabled:false},nextAction:'write_chapter',
  };
}
function page() { return {id:'p',chapterId:'c',volumeId:'v',chapterOrder:1,title:'章',purpose:'页面目标',summary:'页面概要',
  exclusiveEvent:'页面核心事件',endingState:'页面结束态',nextChapterEntryState:'页面下章入口',taskSheet:'旧任务',sceneCards:'旧场景'}; }
function doc(plan=page()) { return {novelId:'n',volumes:[{id:'v',novelId:'n',sortOrder:1,title:'卷',status:'active',chapters:[plan]}]}; }
function database({bound=true,approvals=[]}={}) {
  let receipt=null;
  return {
    volumePlanVersion:{findFirst:async()=>({id:'active-v',contentJson:JSON.stringify(doc())})},
    outlineBookBinding:{findUnique:async()=>bound ? {mappingJson:JSON.stringify({chapters:[{planId:'p',chapterId:'c',volumeId:'v',chapterOrder:1}]})}:null},
    directorNextArtifact:{findMany:async()=>approvals},
    chapterArtifactSyncCheckpoint:{findFirst:async()=>receipt,upsert:async args=>{receipt=receipt
      ? {...receipt,...args.where.novelId_chapterId_contentHash_artifactType_syncMode,...args.update}:args.create;return receipt;}},
    receipt:()=>receipt,
  };
}

test('confirmed page objective, event and ending outrank state/plan/scene; summary has its own prompt slot',()=>{
  const pkg=context();pkg.confirmedChapterContract=page();
  const preview=buildChapterPromptContract(pkg);
  assert.equal(preview.chapterMission.objective,'页面目标');
  assert.equal(preview.chapterMission.summary,'页面概要');
  assert.equal(preview.chapterBoundary.exclusiveEvent,'页面核心事件');
  assert.equal(preview.chapterBoundary.endingState,'页面结束态');
  assert.equal(preview.chapterBoundary.nextChapterEntryState,'页面下章入口');
  assert.ok(preview.chapterBoundary.doNotCross.includes('不得越过本章结束态：页面结束态'));
  assert.ok(!preview.chapterBoundary.doNotCross.some(x=>x.includes('旧离场')));
  const write=buildChapterWriteContext({bookContract:buildBookContractContext({title:'测试'}),macroConstraints:null,volumeWindow:null,contextPackage:pkg});
  assert.deepEqual(write.chapterMission,preview.chapterMission);
  assert.deepEqual(write.chapterBoundary,preview.chapterBoundary);
  const mission=buildChapterWriterContextBlocks(write).find(b=>b.group==='chapter_mission');
  assert.match(mission.content,/目标：页面目标/);
  assert.match(mission.content,/章节概要（情节参考，不替代目标）：页面概要/);
  assert.doesNotMatch(mission.content,/目标：页面概要/);
});

test('blank confirmed fields fall through in order; an absent contract leaves every old fallback unchanged',()=>{
  for (const confirmed of [undefined,{purpose:' ',summary:'仅概要',exclusiveEvent:' ',endingState:' '}]) {
    const pkg=context();pkg.confirmedChapterContract=confirmed;
    assert.equal(buildChapterPromptContract(pkg).chapterMission.objective,'旧状态目标');
    pkg.chapterStateGoal=null;
    assert.equal(buildChapterPromptContract(pkg).chapterMission.objective,'旧计划目标');
    assert.equal(buildChapterPromptContract(pkg).chapterBoundary.exclusiveEvent,'旧计划目标');
    pkg.plan.objective='';
    assert.equal(buildChapterPromptContract(pkg).chapterMission.objective,'旧预期');
    assert.equal(buildChapterPromptContract(pkg).chapterBoundary.exclusiveEvent,'旧预期');
    pkg.chapter.expectation='';
    assert.equal(buildChapterPromptContract(pkg).chapterBoundary.exclusiveEvent,'旧计划标题');
    assert.equal(buildChapterPromptContract(pkg).chapterBoundary.endingState,'旧离场');
    pkg.chapter.sceneCards=null;
    assert.equal(buildChapterPromptContract(pkg).chapterBoundary.endingState,'旧计划钩子');
    pkg.plan.hookTarget='';
    assert.equal(buildChapterPromptContract(pkg).chapterBoundary.endingState,'旧钩子');
  }
});

test('stateGoal.targetConflicts stay planner reference and never harden into chapterMission.mustAdvance',()=>{
  const conflict='continuity/CONT_INJURY_CAUSE';
  const pkg=context();
  pkg.plan.mustAdvance=['交代押送与交接过程'];
  pkg.chapterStateGoal={summary:'旧状态目标',targetConflicts:[conflict],targetRelationships:[],targetPayoffs:[],protectedSecrets:[]};
  const preview=buildChapterPromptContract(pkg);
  const write=buildChapterWriteContext({bookContract:buildBookContractContext({title:'测试'}),macroConstraints:null,volumeWindow:null,contextPackage:pkg});
  assert.deepEqual(preview.chapterMission.mustAdvance,['交代押送与交接过程']);
  assert.deepEqual(write.chapterMission.mustAdvance,['交代押送与交接过程']);
  assert.ok(!preview.chapterMission.mustAdvance.includes(conflict));
  assert.ok(!write.chapterMission.mustAdvance.includes(conflict));
  assert.deepEqual(write.chapterStateGoal.targetConflicts,[conflict]);
});

test('only an adopted chapter or latest assisted approval can authorize active page fields',async()=>{
  assert.equal((await readConfirmedPageChapter(database(),'n','c')).purpose,'页面目标');
  assert.equal(await readConfirmedPageChapter(database({bound:false}),'n','c'),null,'unbound full autopilot retains the old chain');
  assert.equal(await readConfirmedPageChapter(database(),'n','another-chapter'),null);
  const approval=(status,scope='s',from=1)=>({status,scope,producedByRun:{contractJson:JSON.stringify({chapterRange:{from,to:from},launchInput:{targetVolumeId:'v'}})}});
  assert.equal((await readConfirmedPageChapter(database({bound:false,approvals:[approval('confirmed')]}),'n','c')).endingState,'页面结束态');
  assert.equal(await readConfirmedPageChapter(database({bound:false,approvals:[approval('draft'),approval('confirmed')]}),'n','c'),null);
  assert.equal(await readConfirmedPageChapter(database({bound:false,approvals:[approval('confirmed','other',2)]}),'n','c'),null);
});

for (const field of ['purpose','summary','exclusiveEvent','endingState','nextChapterEntryState']) {
  test(`${field} edit preserves old artifacts but blocks writing until both artifacts are rebuilt and synchronized`,async()=>{
    const db=database();const before=doc();const after=doc({...page(),[field]:'编辑后的要求'});
    await invalidateChangedPageContracts(db,'n',before,after);
    assert.equal(db.receipt().status,'stale');
    assert.equal(after.volumes[0].chapters[0].sceneCards,'旧场景');
    await assert.rejects(assertPageContractSynchronized(db,'n','c'),/需重新同步/);
    await assert.rejects(completePageContractSync(db,'n',after.volumes[0].chapters[0]),/不能沿用旧稿/);
    const fresh={...after.volumes[0].chapters[0],taskSheet:'新任务',sceneCards:'新场景'};
    await assert.rejects(completePageContractSync(db,'n',{...fresh,sceneCards:'旧场景'}),/不能沿用旧稿/);
    await completePageContractSync(db,'n',fresh);
    await assertPageContractSynchronized(db,'n','c',fresh,fresh);
    assert.equal(db.receipt().status,'succeeded');
    await assert.rejects(assertPageContractSynchronized(db,'n','c',fresh,{taskSheet:'新任务',sceneCards:'旧场景'}),/需重新同步/);
  });
}

test('a newly generated task and scene may legitimately match prior wording and still synchronize',async()=>{
  const db=database();const before=doc();const after=doc({...page(),purpose:'编辑后的要求'});
  await invalidateChangedPageContracts(db,'n',before,after);
  const regenerated=after.volumes[0].chapters[0];
  await completePageContractSync(db,'n',regenerated,{preparedFromCurrentContract:true});
  await assertPageContractSynchronized(db,'n','c',regenerated,regenerated);
});

test('unconfirmed changes and unrelated fields do not introduce a new gate; repeated edits do not erase the old-text baseline',async()=>{
  const db=database({bound:false});
  await invalidateChangedPageContracts(db,'n',doc(),doc({...page(),purpose:'未确认的新目标'}));
  await assertPageContractSynchronized(db,'n','c');assert.equal(db.receipt(),null);
  const bound=database();
  await invalidateChangedPageContracts(bound,'n',doc(),doc({...page(),title:'改标题'}));assert.equal(bound.receipt(),null);
  const edited=doc({...page(),endingState:'新结束态'});
  await invalidateChangedPageContracts(bound,'n',doc(),edited);
  const later=doc({...page(),endingState:'另一结束态',taskSheet:'新任务',sceneCards:'新场景'});
  await invalidateChangedPageContracts(bound,'n',edited,later);
  await assert.rejects(completePageContractSync(bound,'n',{...later.volumes[0].chapters[0],taskSheet:'旧任务',sceneCards:'旧场景'}),/不能沿用旧稿/);
  await completePageContractSync(bound,'n',later.volumes[0].chapters[0]);
  await assertPageContractSynchronized(bound,'n','c',later.volumes[0].chapters[0],later.volumes[0].chapters[0]);
});


test('legacy four-field receipts remain valid until the next-chapter entry is edited',async()=>{
 const {createHash}=require('node:crypto');
 const db=database();const plan=page();
 const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
 await db.chapterArtifactSyncCheckpoint.upsert({where:{novelId_chapterId_contentHash_artifactType_syncMode:{}},create:{status:'succeeded',contentHash:hash([plan.purpose,plan.summary,plan.exclusiveEvent,plan.endingState]),metadataJson:JSON.stringify({executionHash:hash([plan.taskSheet,plan.sceneCards])})}});
 await assertPageContractSynchronized(db,'n','c',plan,plan);
 await invalidateChangedPageContracts(db,'n',doc(plan),doc({...plan,nextChapterEntryState:'新的下章入口'}));
 await assert.rejects(assertPageContractSynchronized(db,'n','c'),/需重新同步/);
});
