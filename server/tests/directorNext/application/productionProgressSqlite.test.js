const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync} = require('node:child_process');

test('production progress follows only the bound same-book job and current content boundary, without writes', () => {
 const root=path.resolve(__dirname,'../../../..'), dir=fs.mkdtempSync(path.join(os.tmpdir(),'director-progress-'));
 const script=path.join(dir,'verify.cjs');
 fs.writeFileSync(script,String.raw`
const assert=require('node:assert/strict'),path=require('node:path');
const server=path.join(process.env.DIRECTOR_NEXT_REPO_ROOT,'server');
const Database=require(require.resolve('better-sqlite3',{paths:[server]}));
const {prisma}=require(path.join(server,'dist/db/prisma'));
const {ensureRuntimeDatabaseReady}=require(path.join(server,'dist/db/runtimeMigrations'));
const {createDirectorProductionOptions}=require(path.join(server,'dist/app/director/productionComposition'));
const {PrismaEventLog,FactIntegrityError}=require(path.join(server,'dist/modules/director'));
const {PrismaRunRepository}=require(path.join(server,'dist/modules/director/infrastructure'));
const {buildChapterArtifactContentHash,CHAPTER_ARTIFACT_BOUNDARY_TYPE}=require(path.join(server,'dist/services/novel/runtime/artifactSync'));
function snapshot(){const db=new Database(process.env.DATABASE_URL.slice(5),{readonly:true});try{return ['Chapter','GenerationJob','DirectorNextEvent','DirectorNextRun','DirectorNextRunControl','ChapterArtifactSyncCheckpoint'].map(t=>db.prepare('SELECT * FROM "'+t+'" ORDER BY rowid').all());}finally{db.close();}}
(async()=>{
 await ensureRuntimeDatabaseReady();
 await prisma.novel.createMany({data:[{id:'book',title:'本书'},{id:'other',title:'其他书'}]});
 const options=createDirectorProductionOptions();
 const contract=options.contractFactory({runId:'r',novelId:'book',driver:'assisted',stepIdsInScope:null,launchInput:{storyInput:'故事',estimatedChapterCount:8,worldMode:'skip',targetMode:'opening',provider:'openai',model:'no-ai',executionRange:{from:2,to:3}}});
 const control={status:'running',version:1,cursorStepId:'chapter_batch',gate:null,pause:null,failureReason:null};
 await new PrismaRunRepository(prisma).open(contract);
 await prisma.chapter.createMany({data:[
  {id:'c1',novelId:'book',order:1,title:'第一章',content:'已保存'},
  {id:'c2',novelId:'book',order:2,title:'第二章',content:'新版正文',generationState:'approved',chapterStatus:'completed'},
  {id:'c3',novelId:'book',order:3,title:'第三章',content:'草稿'},
  {id:'c6',novelId:'book',order:6,title:'第六章',content:'已保存，不能推荐覆盖'},
  {id:'foreign',novelId:'other',order:3,title:'其他书第三章',content:'其他书'}]});
 let before=snapshot(),p=await options.readProductionProjection({contract,control});
 assert.equal(p.chapterProgress.current,null);assert.equal(p.chapterProgress.done,0);
 assert.deepEqual(p.nextLaunchRange,{from:4,to:5},'recommendation must stop before existing prose');
 assert.deepEqual(snapshot(),before);
 await prisma.generationJob.create({data:{id:'job',novelId:'book',startOrder:2,endOrder:3,status:'running',currentStage:'reviewing',currentItemKey:'c3',currentItemLabel:'错误标签第99章',payload:JSON.stringify({directorNext:{runId:'r',decisions:[]}})}});
 await new PrismaEventLog().append({runId:'r',type:'chapter_batch_job',payload:{jobId:'job'}});
 await prisma.chapterArtifactSyncCheckpoint.create({data:{novelId:'book',chapterId:'c2',artifactType:CHAPTER_ARTIFACT_BOUNDARY_TYPE,syncMode:'production',status:'succeeded',contentHash:buildChapterArtifactContentHash('旧版正文'),metadataJson:JSON.stringify({outcome:'completed'})}});
 before=snapshot();p=await options.readProductionProjection({contract,control});
 assert.deepEqual(p.chapterProgress,{from:2,to:3,total:2,done:0,current:{order:3,title:'第三章',phase:'reviewing'}});
 assert.deepEqual(snapshot(),before);
 await prisma.chapterArtifactSyncCheckpoint.create({data:{novelId:'book',chapterId:'c2',artifactType:CHAPTER_ARTIFACT_BOUNDARY_TYPE,syncMode:'production',status:'succeeded',contentHash:buildChapterArtifactContentHash('新版正文'),metadataJson:JSON.stringify({outcome:'completed'})}});
 assert.equal((await options.readProductionProjection({contract,control})).chapterProgress.done,1);
 for(const currentStage of ['generating_chapters','repairing','finalizing']){
  await prisma.generationJob.update({where:{id:'job'},data:{currentStage}});
  assert.equal((await options.readProductionProjection({contract,control})).chapterProgress.current.phase,currentStage);
 }
 assert.equal((await options.readProductionProjection({contract,control:{...control,status:'paused'}})).chapterProgress.current,null,'stale live phase must not hide manual pause');
 await prisma.generationJob.update({where:{id:'job'},data:{pendingManualRecovery:true}});
 assert.equal((await options.readProductionProjection({contract,control})).chapterProgress.current,null);
 await prisma.generationJob.update({where:{id:'job'},data:{pendingManualRecovery:false,currentItemKey:'foreign'}});
 await assert.rejects(()=>options.readProductionProjection({contract,control}),e=>e instanceof FactIntegrityError);
 await prisma.generationJob.update({where:{id:'job'},data:{currentItemKey:'c1'}});
 await assert.rejects(()=>options.readProductionProjection({contract,control}),e=>e instanceof FactIntegrityError);
 await prisma.generationJob.update({where:{id:'job'},data:{currentItemKey:'c3',endOrder:4}});
 await assert.rejects(()=>options.readProductionProjection({contract,control}),e=>e instanceof FactIntegrityError);
 await prisma.generationJob.update({where:{id:'job'},data:{endOrder:3,payload:JSON.stringify({directorNext:{runId:'different',decisions:[]}})}});
 before=snapshot();await assert.rejects(()=>options.readProductionProjection({contract,control}),e=>e instanceof FactIntegrityError);assert.deepEqual(snapshot(),before);
 const {PrismaArtifactLedger}=require(path.join(server,'dist/modules/director/infrastructure'));
 const {createDirectorNextServices}=require(path.join(server,'dist/modules/director'));
 const recovery={...contract,runId:'recovery',novelId:'other'},runs=new PrismaRunRepository(prisma),ledger=new PrismaArtifactLedger(prisma);
 await runs.open(recovery);await runs.transition('recovery',{type:'start'},0);await runs.transition('recovery',{type:'pause',pause:{kind:'manual_recovery',reason:'saved prerequisite missing'}},1);
 for(const type of ['chapter_task_sheet','chapter_execution_contract','chapter_batch_closed'])await ledger.record({novelId:'other',type,scope:recovery.scope,status:'confirmed',protectedUserContent:false,contentRef:type,contentHash:'old',producedByRunId:'recovery'});
 await ledger.record({novelId:'other',type:'chapter_draft',scope:'chapter:3',status:'user_edited',protectedUserContent:true,contentRef:'foreign',contentHash:'prose',producedByRunId:'recovery'});
 before=snapshot();await createDirectorNextServices(options).http.projectionService.get('recovery');assert.deepEqual(snapshot(),before,'polling must not invalidate or resume');
 await createDirectorNextServices(options).http.commandService.execute({type:'resume',runId:'recovery',expectedVersion:2,idempotencyKey:'explicit-resume'});
 const facts=await ledger.listByNovel('other');
 assert.equal(facts.find(a=>a.type==='chapter_task_sheet').status,'stale','explicit resume must rebuild missing saved prerequisites');
 assert.equal(facts.find(a=>a.type==='chapter_execution_contract').status,'stale');
 assert.equal(facts.find(a=>a.type==='chapter_draft').status,'user_edited');
 assert.equal((await prisma.chapter.findUnique({where:{id:'foreign'}})).content,'其他书');
 await runs.transition('recovery',{type:'pause',pause:{kind:'manual_recovery',reason:'protected prerequisite missing'}},3);
 await ledger.record({novelId:'other',type:'chapter_task_sheet',scope:recovery.scope,status:'user_edited',protectedUserContent:true,contentRef:'protected',contentHash:'protected',producedByRunId:'recovery'});
 const protectedBefore=await ledger.listByNovel('other');
 await assert.rejects(()=>createDirectorNextServices(options).http.commandService.execute({type:'resume',runId:'recovery',expectedVersion:4,idempotencyKey:'protected-resume'}),/不能自动覆盖/);
 assert.deepEqual(await ledger.listByNovel('other'),protectedBefore);
 assert.equal((await runs.getControl('recovery')).status,'paused');

 const {readBatchOutcome}=require(path.join(server,'dist/app/director/batchOutcome'));
 const {readLegacyReplanEditBoundary}=require(path.join(server,'dist/app/director/recovery/legacyReplan'));
 const {NovelVolumeService}=require(path.join(server,'dist/services/novel/volume/NovelVolumeService'));
 const volumes=new NovelVolumeService();
 for (const oldPause of [false,true]) {
  const novelId=oldPause?'old-pause':'new-pause',runId=novelId+'-run',jobId=novelId+'-job';
  const replanContract={...contract,novelId,runId};
  const chapterId=novelId+'-2',planId=novelId+'-plan2',versionId=novelId+'-version';
  await prisma.novel.create({data:{id:novelId,title:novelId}});
  await runs.open(replanContract);
  await runs.transition(runId,{type:'start'},0);
  await prisma.chapter.createMany({data:[
   {id:chapterId,novelId,order:2,title:'受影响章',content:'作者保留的正文'},
   {id:novelId+'-3',novelId,order:3,title:'相邻章',content:null},
  ]});
  const volume={id:novelId+'-volume',sortOrder:1,title:'卷一',summary:'卷纲',chapters:[
   {id:planId,chapterId:oldPause?undefined:chapterId,chapterOrder:2,title:'受影响章',summary:'原路线'},
   {id:novelId+'-plan3',chapterId:novelId+'-3',chapterOrder:3,title:'相邻章',summary:'相邻章路线'},
  ]};
  for (const plan of volume.chapters) plan.volumeId=volume.id;
  const route=()=>JSON.stringify({volumes:[volume]});
  await prisma.volumePlanVersion.create({data:{id:versionId,novelId,version:1,status:'active',contentJson:route()}});
  let workspace=await volumes.getVolumes(novelId);
  const decision={issueCode:'quality.replan_required',action:'pause_for_manual',chapterOrder:2,reason:'需要改路线',
   locked:true,policySource:'task_snapshot',retryExhaustedAction:'pause_for_manual'};
  const payload=JSON.stringify(oldPause
   ? {directorNext:{runId,decisions:[]},replanAlertDetails:['第2章需要书级重规划（锚点章节=2；原因=合成测试）']}
   : {directorNext:{runId,decisions:[decision]}});
  const job=await prisma.generationJob.create({data:{id:jobId,novelId,startOrder:2,endOrder:3,status:'queued',
   pendingManualRecovery:true,currentStage:'queued',payload}});
  const events=new PrismaEventLog();
  await events.append({runId,type:'chapter_batch_job',payload:{jobId}});
  const {stopSignal}=await readBatchOutcome(job,{runId,contract:replanContract});
  assert.equal(stopSignal.chapterRoute.chapterId,chapterId);
  assert.ok(stopSignal.chapterRoute.fingerprint);
  const pause={kind:'replan',reason:'需要改路线'};
  await events.append({runId,type:'stop_signal',payload:oldPause?{...stopSignal,chapterRoute:undefined}:stopSignal});
  await runs.transition(runId,{type:'pause',pause},1);
  const paused=await runs.getControl(runId);
  const project=()=>options.readProductionProjection({contract:replanContract,control:paused});
  const resume=()=>createDirectorNextServices(options).http.commandService.execute({
   type:'resume',runId,expectedVersion:paused.version,idempotencyKey:runId+'-resume',
  });
  assert.deepEqual((await project()).replanTarget,{chapterId,chapterOrder:2,planId,routeSaved:false});
  assert.equal(await prisma.$transaction(tx=>readLegacyReplanEditBoundary(tx,novelId,volume.chapters[1].id)),null);
  await prisma.generationJob.update({where:{id:jobId},data:{executionOwner:'other-worker',executionLeaseExpiresAt:new Date('2099-01-01')}});
  assert.equal(await prisma.$transaction(tx=>readLegacyReplanEditBoundary(tx,novelId,planId)),null);
  await prisma.generationJob.update({where:{id:jobId},data:{executionOwner:null,executionLeaseExpiresAt:null}});
  const baselineCount=()=>prisma.directorNextEvent.count({where:{runId,type:'legacy_replan_route_baseline'}});
  workspace=await volumes.updateVolumes(novelId,workspace);
  assert.equal(await baselineCount(),0);
  workspace.volumes[0].chapters[1].summary='相邻章新的路线';
  workspace=await volumes.updateVolumes(novelId,workspace);
  assert.equal((await project()).replanTarget.routeSaved,false);
  assert.equal(await baselineCount(),0);
  await assert.rejects(resume,/第 2 章.*路线/);
  workspace.volumes[0].chapters[0].summary='本章调整后的路线';
  workspace=await volumes.updateVolumes(novelId,workspace);
  assert.equal((await project()).replanTarget.routeSaved,true);
  assert.equal(await baselineCount(),oldPause?1:0);
  await resume();
  assert.equal((await runs.getControl(runId)).status,'running');
  assert.equal((await prisma.generationJob.findUnique({where:{id:jobId}})).pendingManualRecovery,false);
  assert.equal((await prisma.chapter.findUnique({where:{id:chapterId}})).content,'作者保留的正文');
 }
 await prisma.$disconnect();
})().catch(async e=>{console.error(e);await prisma.$disconnect();process.exitCode=1;});
`);
 execFileSync(process.execPath,[script],{cwd:root,env:{...process.env,NODE_ENV:'test',PRODUCTION_KERNEL_V2_CHAPTERS:'false',AI_NOVEL_RUNTIME:'desktop',AI_NOVEL_APP_DATA_DIR:dir,DIRECTOR_NEXT_REPO_ROOT:root,DATABASE_URL:'file:'+path.join(dir,'progress.db').replace(/\\/g,'/')},stdio:'pipe'});
});
