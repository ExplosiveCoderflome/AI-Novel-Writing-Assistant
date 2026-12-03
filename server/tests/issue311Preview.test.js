const test=require('node:test');
const assert=require('node:assert/strict');
const {prisma}=require('../dist/db/prisma');
const source=require('../dist/services/novel/volume/pageContract/source');
const language=require('../dist/prompting/execution/writingLanguage');
const {plannerService}=require('../dist/services/planner/PlannerService');
const {contextAssemblyService}=require('../dist/services/novel/production/ContextAssemblyService');
const {readChapterContractPreview}=require('../dist/app/director/workspace/chapterContractPreview');

async function fixture(t,drift=false){
 const restore=[];const stub=(owner,key,value)=>{const old=owner[key];owner[key]=value;restore.push(()=>owner[key]=old);};
 t.after(()=>restore.reverse().forEach(fn=>fn()));
 stub(prisma.chapter,'findFirst',async()=>({id:'c',order:1,title:'章',expectation:'旧预期',taskSheet:'旧说明',sceneCards:null,targetWordCount:3000,updatedAt:new Date('2026-12-03T00:00:00Z')}));
 stub(prisma.auditIssue,'findMany',async()=>[]);stub(prisma.openConflict,'findMany',async()=>[]);
 stub(prisma.chapterArtifactSyncCheckpoint,'findFirst',async()=>null);
 stub(prisma.volumePlanVersion,'findFirst',async()=>({id:drift?'v2':'v1',contentJson:'saved'}));
 stub(prisma.manuscriptProject,'findUnique',async()=>null);
 stub(source,'readPageChapterSource',async()=>({versionId:'v1',versionContent:'saved',confirmed:true,plan:{purpose:'确认的目标',summary:'概要',exclusiveEvent:'核心事件',endingState:'结束态',nextChapterEntryState:'下章入口',taskSheet:'已保存说明',sceneCards:null}}));
 stub(plannerService,'getChapterPlan',async()=>null);
 stub(contextAssemblyService,'build',async()=>({chapterStateGoal:null,protectedSecrets:[]}));
 stub(language,'resolveNovelWritingLanguage',async()=> 'zh-CN');
}

test('preview exposes the authoritative contract and a separate read-only task presentation',async t=>{
 await fixture(t);
 const result=await readChapterContractPreview('n','c');
 assert.equal(result.chapterMission.objective,'确认的目标');
 assert.equal(result.chapterBoundary.nextChapterEntryState,'下章入口');
 assert.equal(result.chapterMission.taskSheet,'旧说明');
 assert.deepEqual(result.taskSheetPresentation,{originalText:'已保存说明',text:'已保存说明'});
 assert.match(result.contractRevision,/^[a-f0-9]{64}$/);
});

test('a planning version change during preview is rejected rather than returning mixed inputs',async t=>{
 await fixture(t,true);
 await assert.rejects(readChapterContractPreview('n','c'),error=>error.statusCode===409 && /规划已变化/.test(error.message));
});
