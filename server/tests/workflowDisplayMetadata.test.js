const test=require('node:test');
const assert=require('node:assert/strict');
const {buildWorkflowExplainability}=require('../dist/services/task/novelWorkflowExplainability.js');
const {mapNovelAutoDirectorTaskSummary}=require('../dist/services/task/novelWorkflowTaskSummary.js');
const {taskMetadataResources}=require('@ai-novel/shared/taskUi');

function display(descriptor,locale='en'){
 assert.ok(descriptor,'Producer must provide a display descriptor.');
 const key=descriptor.key.replace(/^taskMetadata:/,'');
 const template=taskMetadataResources[locale][key];
 assert.equal(typeof template,'string',`Missing ${locale} display message ${key}`);
 return template.replace(/{{\s*(\w+)\s*}}/g,(_,param)=>{assert.ok(Object.hasOwn(descriptor.params??{},param));return String(descriptor.params[param]);});
}

test('workflow checkpoints expose bilingual display metadata while retaining their raw fields',()=>{
 const result=buildWorkflowExplainability({status:'waiting_approval',checkpointType:'chapter_batch_ready',currentStage:'chapter_execution',currentItemKey:'chapter_execution'});
 assert.match(display(result.uiMessages?.displayStatus),/Chapters 1–10.*ready/);
 assert.match(display(result.uiMessages?.blockingReason),/chapters 1–10/i);
 assert.match(display(result.uiMessages?.resumeAction),/chapters 1–10/i);
 assert.equal(display(result.uiMessages?.lastHealthyStage),'Pacing and chapter planning');
 assert.equal(display(result.uiMessages?.displayStatus,'zh-CN'),result.displayStatus);
 assert.equal(result.lastHealthyStage,'节奏 / 拆章');
});

test('stage identity localizes known stages and preserves custom stage labels, ranges and errors',()=>{
 const known=buildWorkflowExplainability({status:'running',currentStage:'保存的中文阶段',currentItemKey:'beat_sheet'});
 assert.equal(display(known.uiMessages?.displayStatus),'Pacing and chapter planning in progress');
 const unknown=buildWorkflowExplainability({status:'running',currentStage:'用户中文阶段',currentItemKey:'user_step'});
 assert.equal(display(unknown.uiMessages?.displayStatus),'用户中文阶段 in progress');
 assert.equal(unknown.uiMessages?.lastHealthyStage,undefined);
 const custom=buildWorkflowExplainability({status:'failed',checkpointType:'chapter_batch_ready',executionScopeLabel:'用户中文范围'});
 assert.match(display(custom.uiMessages?.displayStatus),/用户中文范围/);
 const failed=buildWorkflowExplainability({status:'failed',lastError:' 用户中文原始错误 '});
 assert.equal(failed.blockingReason,'用户中文原始错误');
 assert.equal(failed.uiMessages?.blockingReason,undefined);
 const manual=buildWorkflowExplainability({status:'queued',pendingManualRecovery:true,lastError:'用户自定义恢复说明'});
 assert.equal(manual.uiMessages?.blockingReason,undefined);
 assert.match(display(manual.uiMessages?.displayStatus),/manual recovery/i);
});

test('the real novel task summary retains its source data and exposes distinct next-action metadata',()=>{
 const row={id:'stable',status:'waiting_approval',progress:0.5,currentStage:'chapter_execution',currentItemKey:'chapter_execution',currentItemLabel:'用户中文章节',checkpointType:'chapter_batch_ready',checkpointSummary:'用户中文历史',lastError:null,updatedAt:new Date('2026-12-01T00:00:00Z')};
 const before=JSON.stringify(row),summary=mapNovelAutoDirectorTaskSummary(row);
 assert.equal(display(summary.uiMessages?.nextActionLabel),'Open prepared chapters');
 assert.match(display(summary.uiMessages?.resumeAction),/Continue automatic writing/);
 assert.equal(summary.nextActionLabel,'进入已准备章节');
 assert.equal(summary.currentItemLabel,'用户中文章节');
 assert.equal(summary.checkpointSummary,'用户中文历史');
 assert.equal(summary.status,'waiting_approval');
 assert.equal(JSON.stringify(row),before);
});

test('the unified task adapter describes completed handoffs and manual pauses without replacing special review or user errors',()=>{
 // Evaluate the real compiled projection in isolation; no DB, worker or model module is loaded.
 const fs=require('node:fs'),vm=require('node:vm'),{createRequire}=require('node:module');
 const moduleFile=require.resolve('../dist/services/task/adapters/NovelWorkflowTaskAdapter.js'),load=createRequire(moduleFile);
 const shared=require('@ai-novel/shared/taskUi');
 const allowed=new Set(['../../novel/workflow/novelWorkflow.shared','../../novel/workflow/novelWorkflowRecoveryHeuristics','../../novel/director/automation/novelDirectorAutoExecutionFailure','../taskTokenUsageSummary','../novelWorkflowExplainability','../novelWorkflowTaskSummary']);
 const sandbox={exports:{},require(id){
  if(id==='@ai-novel/shared/taskUi')return shared;
  if(id==='../taskSupport')return {...shared,normalizeFailureSummary:load('../records/index.js').normalizeFailureSummary};
  return allowed.has(id)?load(id):{};
 }};
 vm.runInNewContext(fs.readFileSync(moduleFile,'utf8')+'\nexports.projectForTest=mapSummary;',sandbox,{filename:moduleFile});
 const base={id:'workflow-stable',lane:'auto_director',status:'running',progress:0.5,currentStage:'chapter_execution',currentItemKey:'chapter_execution',currentItemLabel:'用户中文章节',checkpointType:'chapter_batch_ready',checkpointSummary:'用户中文历史',lastError:null,attemptCount:1,maxAttempts:3,createdAt:new Date('2026-12-01T00:00:00Z'),updatedAt:new Date('2026-12-01T00:00:00Z'),heartbeatAt:null,novelId:'novel-stable',title:'用户中文任务',novel:{title:'用户中文书名'},resumeTargetJson:JSON.stringify({route:'/lab/director/:novelId',novelId:'novel-stable'}),promptTokens:0,completionTokens:0,totalTokens:0,llmCallCount:0};
 const project=patch=>JSON.parse(JSON.stringify(sandbox.exports.projectForTest({...base,...patch})));
 const opening=project({status:'succeeded',currentItemKey:'opening_complete',checkpointType:null});
 assert.equal(display(opening.uiMessages.currentStage),'Book setup');
 assert.equal(display(opening.uiMessages.displayStatus),'Book direction confirmed');
 assert.equal(display(opening.uiMessages.nextActionLabel),'Open the novel director workspace');
 assert.equal(opening.sourceRoute,'/lab/director/novel-stable');
 const manual=project({pendingManualRecovery:true});
 assert.equal(manual.status,'queued');
 assert.match(display(manual.uiMessages.recoveryHint),/source page/);
 assert.match(display(manual.uiMessages.displayStatus),/manual recovery/);
 const custom=project({pendingManualRecovery:true,lastError:'用户中文手动恢复说明'});
 assert.equal(custom.blockingReason,'用户中文手动恢复说明');
 assert.equal(custom.recoveryHint,'用户中文手动恢复说明');
 assert.equal(custom.uiMessages.blockingReason,undefined);
 assert.equal(custom.uiMessages.recoveryHint,undefined);
 const review=project({status:'failed',lastError:'Chapter generation is blocked until review is resolved.',seedPayloadJson:JSON.stringify({autoExecution:{scopeLabel:'用户中文范围',nextChapterOrder:7,remainingChapterCount:3}})});
 assert.match(review.blockingReason,/第 7 章/);
 assert.equal(review.uiMessages.blockingReason,undefined);
 assert.equal(review.uiMessages.recoveryHint,undefined);
 assert.equal(review.sourceRoute,'/lab/director/novel-stable');
});
