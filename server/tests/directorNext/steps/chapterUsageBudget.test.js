const test=require('node:test');const assert=require('node:assert/strict');
const {parsePipelineDirectorSnapshot}=require('../../../dist/services/novel/production/directorBridge');

test('100000-token budget allows the observed 86009-token chapter and stops exactly at the new boundary',()=>{
 const {beginChapterUsage,observeChapterUsage}=require('../../../dist/services/novel/production/usage');
 const snapshot={runId:'new-run',decisions:[]};
 beginChapterUsage(snapshot,'c16',16,165911);
 assert.deepEqual(observeChapterUsage(snapshot,'c16',251920),{totalTokens:86009,exceeded:false});
 assert.equal(observeChapterUsage(snapshot,'c16',165911+99999).exceeded,false);
 assert.equal(observeChapterUsage(snapshot,'c16',165911+100000).exceeded,true);
});
test('chapter usage checkpoints survive serialization and reject impossible counts',()=>{
 const snapshot={runId:'new-run',decisions:[],chapterUsage:[{chapterId:'c1',chapterOrder:1,startJobTokens:100,totalTokens:80000}]};
 assert.deepEqual(parsePipelineDirectorSnapshot(JSON.parse(JSON.stringify(snapshot))),snapshot);
 assert.throws(()=>parsePipelineDirectorSnapshot({...snapshot,chapterUsage:[{...snapshot.chapterUsage[0],startJobTokens:-1}]}),/invalid director/);
});
test('a saved chapter end freezes attribution and rejects inconsistent persisted boundaries',()=>{
 const {observeChapterUsage,beginChapterUsage}=require('../../../dist/services/novel/production/usage');
 const snapshot={runId:'new-run',decisions:[],chapterUsage:[{chapterId:'c1',chapterOrder:1,startJobTokens:500,totalTokens:70000,endJobTokens:70500}]};
 const restored=parsePipelineDirectorSnapshot(JSON.parse(JSON.stringify(snapshot)));
 assert.deepEqual(restored,snapshot);
 assert.deepEqual(observeChapterUsage(restored,'c1',100500),{totalTokens:70000,exceeded:false});
 assert.throws(()=>observeChapterUsage(restored,'c1',70499),/计数倒退/);
 assert.throws(()=>beginChapterUsage(restored,'c1',1,100500),/已闭合/);
 assert.throws(()=>parsePipelineDirectorSnapshot({...snapshot,chapterUsage:[{...snapshot.chapterUsage[0],endJobTokens:70499}]}),/invalid director/);
});
test('chapter budget retains its baseline on recovery and counts only this chapter',()=>{
 const {beginChapterUsage,observeChapterUsage,DIRECTOR_CHAPTER_TOKEN_LIMIT}=require('../../../dist/services/novel/production/usage');
 const snapshot={runId:'new-run',decisions:[]};
 assert.equal(beginChapterUsage(snapshot,'c1',1,500),true);
 assert.equal(beginChapterUsage(snapshot,'c1',1,20000),false);
 assert.equal(snapshot.chapterUsage[0].startJobTokens,500);
 assert.equal(observeChapterUsage(snapshot,'c1',500+DIRECTOR_CHAPTER_TOKEN_LIMIT-1).exceeded,false);
 assert.equal(observeChapterUsage(snapshot,'c1',500+DIRECTOR_CHAPTER_TOKEN_LIMIT).exceeded,true);
 assert.throws(()=>observeChapterUsage(snapshot,'c1',499),/计数/);
 assert.throws(()=>beginChapterUsage(snapshot,'c1',2,90000),/身份/);
 assert.throws(()=>observeChapterUsage(snapshot,'unknown',90000),/检查点/);
});
test('chapter budget excludes chapter-batch planning while preserving the job counter boundary',()=>{
 const {beginChapterUsage,observeChapterUsage,finalizeChapterUsage}=require('../../../dist/services/novel/production/usage');
 const snapshot={runId:'new-run',decisions:[]};
 beginChapterUsage(snapshot,'c1',1,100,20);
 assert.equal(observeChapterUsage(snapshot,'c1',1150,70).totalTokens,1000);
 assert.equal(finalizeChapterUsage(snapshot,'c1',1150,70).totalTokens,1000);
 assert.equal(snapshot.chapterUsage[0].endJobTokens,1150);
 assert.equal(snapshot.chapterUsage[0].endChapterBatchTokens,70);
});

const counters=(totalTokens,promptTokens,completionTokens,cacheHitTokens)=>({totalTokens,promptTokens,completionTokens,cacheHitTokens});
test('effective chapter usage deducts cache hits and counts output once',()=>{
 const {beginChapterUsage,observeChapterUsage}=require('../../../dist/services/novel/production/usage');
 const snapshot={runId:'effective-run',decisions:[]};
 beginChapterUsage(snapshot,'c1',1,counters(1000,800,200,300),counters(0,0,0,0));
 const observed=observeChapterUsage(snapshot,'c1',counters(106589,87193,19396,24620),counters(0,0,0,0));
 assert.equal(observed.totalTokens,105589);
 assert.equal(observed.exceeded,false);
 assert.equal(snapshot.chapterUsage[0].effectiveTokens,81269);
 assert.equal(snapshot.chapterUsage[0].completionTokens,19196);
 assert.equal(snapshot.chapterUsage[0].cacheHitTokens,24320);
 assert.deepEqual(parsePipelineDirectorSnapshot(JSON.parse(JSON.stringify(snapshot))),snapshot);
});
test('closed effective usage never subtracts future planning twice or attributes later calls',()=>{
 const {beginChapterUsage,observeChapterUsage,finalizeChapterUsage}=require('../../../dist/services/novel/production/usage');
 const snapshot={runId:'effective-run',decisions:[]};
 beginChapterUsage(snapshot,'c1',1,counters(0,0,0,0),counters(0,0,0,0));
 finalizeChapterUsage(snapshot,'c1',counters(1150,900,250,100),counters(50,40,10,5));
 const frozen=JSON.parse(JSON.stringify(snapshot));
 assert.equal(snapshot.chapterUsage[0].totalTokens,1100);
 assert.equal(snapshot.chapterUsage[0].effectiveTokens,1005);
 assert.equal(observeChapterUsage(snapshot,'c1',counters(1150,900,250,100),counters(50,40,10,5)).totalTokens,1100);
 assert.equal(observeChapterUsage(snapshot,'c1',counters(3000,2400,600,500),counters(200,160,40,20)).totalTokens,1100);
 assert.deepEqual(snapshot,frozen);
 assert.deepEqual(parsePipelineDirectorSnapshot(snapshot),snapshot);
});
test('closed legacy usage freezes its saved planning boundary on recovery',()=>{
 const {beginChapterUsage,observeChapterUsage,finalizeChapterUsage}=require('../../../dist/services/novel/production/usage');
 const snapshot={runId:'legacy-run',decisions:[]};
 beginChapterUsage(snapshot,'c1',1,100,20);
 finalizeChapterUsage(snapshot,'c1',1150,70);
 assert.equal(observeChapterUsage(snapshot,'c1',2000).totalTokens,1000);
 assert.equal(observeChapterUsage(snapshot,'c1',2000,400).totalTokens,1000);
});
test('old checkpoints keep raw accounting even when live component usage becomes available',()=>{
 const {observeChapterUsage}=require('../../../dist/services/novel/production/usage');
 const snapshot={runId:'legacy-run',decisions:[],chapterUsage:[{chapterId:'c1',chapterOrder:1,startJobTokens:0,totalTokens:89892}]};
 const observed=observeChapterUsage(snapshot,'c1',counters(89892,70000,19892,50000));
 assert.equal(observed.totalTokens,89892);
 assert.equal(snapshot.chapterUsage[0].effectiveTokens,undefined);
});
test('effective accounting rejects cache rollback and impossible cache counts',()=>{
 const {beginChapterUsage,observeChapterUsage}=require('../../../dist/services/novel/production/usage');
 const snapshot={runId:'effective-run',decisions:[]};
 beginChapterUsage(snapshot,'c1',1,counters(100,80,20,30));
 assert.throws(()=>observeChapterUsage(snapshot,'c1',counters(200,160,40,29)),/计数/);
 assert.throws(()=>beginChapterUsage({runId:'x',decisions:[]},'c1',1,counters(100,80,20,81)),/计数/);
});
test('provider total-only usage remains charged conservatively instead of creating free budget',()=>{
 const {beginChapterUsage,observeChapterUsage}=require('../../../dist/services/novel/production/usage');
 const snapshot={runId:'partial-run',decisions:[]};
 beginChapterUsage(snapshot,'c1',1,counters(0,0,0,0));
 const observed=observeChapterUsage(snapshot,'c1',counters(100001,0,0,0));
 assert.equal(observed.exceeded,true);assert.equal(snapshot.chapterUsage[0].effectiveTokens,100001);
 assert.equal(snapshot.chapterUsage[0].unclassifiedTokens,100001);
 assert.deepEqual(parsePipelineDirectorSnapshot(snapshot),snapshot);
});
test('budget authorization covers the next step without resetting consumed usage or other chapters',()=>{
 const {readPausedChapterBudget,authorizeChapterBudget}=require('../../../dist/services/novel/production/usage');
 const snapshot={runId:'legacy-run',decisions:[{issueCode:'runtime.token_budget_exceeded',chapterOrder:3,action:'pause_for_manual'}],
  chapterUsage:[{chapterId:'c2',chapterOrder:2,startJobTokens:0,totalTokens:50000,endJobTokens:50000},
   {chapterId:'c3',chapterOrder:3,startJobTokens:50000,totalTokens:89892}]};
 const view=readPausedChapterBudget(snapshot,'job');
 assert.equal(view.usedTokens,89892);assert.equal(view.reserveTokens,16000);assert.ok(view.recommendedLimit>105892);
 const grant={jobId:'job',chapterId:'c3',metric:'raw_tokens_v1',tokenLimit:view.recommendedLimit};
 assert.throws(()=>authorizeChapterBudget(snapshot,'job',{...grant,tokenLimit:105892}),/额度/);
 assert.throws(()=>authorizeChapterBudget(snapshot,'job',{...grant,chapterId:'c2'}),/章节/);
 assert.throws(()=>authorizeChapterBudget(snapshot,'job',{...grant,metric:'uncached_tokens_v1'}),/计量/);
 const before=JSON.parse(JSON.stringify(snapshot));
 authorizeChapterBudget(snapshot,'job',grant);
 assert.equal(snapshot.chapterUsage[1].tokenLimit,view.recommendedLimit);
 assert.equal(snapshot.chapterUsage[1].startJobTokens,50000);assert.equal(snapshot.chapterUsage[1].totalTokens,89892);
 assert.deepEqual(snapshot.chapterUsage[0],before.chapterUsage[0]);assert.deepEqual(snapshot.decisions,before.decisions);
});
test('budget authorization preserves a separate quality-first manual pause',()=>{
 const {readPausedChapterBudget}=require('../../../dist/services/novel/production/usage');
 const snapshot={runId:'run',decisions:[{issueCode:'runtime.token_budget_exceeded',chapterOrder:1,action:'pause_for_manual'},
  {issueCode:'quality.chapter_below_threshold',chapterOrder:1,action:'pause_for_manual'}],
  chapterUsage:[{chapterId:'c1',chapterOrder:1,startJobTokens:0,totalTokens:100000}]};
 const view=readPausedChapterBudget(snapshot,'job');
 assert.ok(view);assert.equal(view.chapterId,'c1');
});

test('budget entry remains available alongside a separate pause and can extend the chapter limit',()=>{
 const {readPausedChapterBudget,authorizeChapterBudget}=require('../../../dist/services/novel/production/usage');
 const snapshot={runId:'run',decisions:[{issueCode:'runtime.token_budget_exceeded',chapterOrder:1,action:'pause_for_manual'},
  {issueCode:'quality.chapter_below_threshold',chapterOrder:1,action:'pause_for_manual'}],
  chapterUsage:[{chapterId:'c1',chapterOrder:1,startJobTokens:0,totalTokens:100001}]};
 const view=readPausedChapterBudget(snapshot,'job');
 assert.ok(view);assert.equal(view.usedTokens,100001);
 authorizeChapterBudget(snapshot,'job',{jobId:'job',chapterId:'c1',metric:'raw_tokens_v1',tokenLimit:view.recommendedLimit});
 assert.equal(snapshot.chapterUsage[0].tokenLimit,view.recommendedLimit);
 assert.equal(snapshot.decisions[1].issueCode,'quality.chapter_below_threshold');
});

test('a saved task limit is applied to each new chapter and survives restart',()=>{
 const {beginChapterUsage,observeChapterUsage}=require('../../../dist/services/novel/production/usage');
 const snapshot={runId:'custom-run',decisions:[],chapterTokenLimit:200000};
 beginChapterUsage(snapshot,'c1',1,0);
 assert.equal(snapshot.chapterUsage[0].tokenLimit,200000);
 assert.equal(observeChapterUsage(snapshot,'c1',150000).exceeded,false);
 const restored=parsePipelineDirectorSnapshot(JSON.parse(JSON.stringify(snapshot)));
 assert.equal(restored.chapterTokenLimit,200000);
 beginChapterUsage(restored,'c2',2,150000);
 assert.equal(restored.chapterUsage[1].tokenLimit,200000);
 assert.equal(observeChapterUsage(restored,'c2',350000).exceeded,true);
});

test('legacy chapter accounting persists the single automatic increase and leaves older snapshots at 100K',()=>{
 const {beginChapterUsage,pauseChapterBudget}=require('../../../dist/services/novel/production/usage');
 const snapshot={runId:'automatic',decisions:[],chapterTokenLimit:200000,chapterBudgetAutomatic:true};
 beginChapterUsage(snapshot,'chapter',1,0);
 const row=snapshot.chapterUsage[0];
 row.totalTokens=199000;
 assert.equal(pauseChapterBudget(row,10000,'review',true),false);
 assert.equal(row.tokenLimit,273000);
 assert.equal(row.automaticTopUpTokens,73000);
 const restored=parsePipelineDirectorSnapshot(JSON.parse(JSON.stringify(snapshot)));
 assert.equal(pauseChapterBudget(restored.chapterUsage[0],80000,'repair',true),true);
 const legacy={runId:'legacy',decisions:[]};
 beginChapterUsage(legacy,'old',1,0);
 assert.equal(legacy.chapterUsage[0].tokenLimit,100000);
});

test('recommended chapter limit covers a full 34k-46k invocation plus next-stage preflight reserve (#755)',()=>{
 const {recommendDirectorChapterTokenLimit}=require('@ai-novel/shared/types/director/chapterBudget');
 const {readPausedChapterBudget,authorizeChapterBudget,pauseChapterBudget}=require('../../../dist/services/novel/production/usage');
 const snapshot={
  runId:'doubao-ch7',
  decisions:[{issueCode:'runtime.token_budget_exceeded',chapterOrder:7,action:'pause_for_manual'}],
  chapterUsage:[{
   chapterId:'c7',chapterOrder:7,startJobTokens:0,totalTokens:228011,effectiveTokens:228011,
   metric:'uncached_tokens_v1',promptTokens:160000,completionTokens:68011,cacheHitTokens:0,
   tokenLimit:228000,budgetPause:{reserveTokens:0,stage:'artifact_sync'},
  }],
 };
 const view=readPausedChapterBudget(snapshot,'job');
 assert.equal(view.recommendedLimit,293000);
 authorizeChapterBudget(snapshot,'job',{jobId:'job',chapterId:'c7',metric:'uncached_tokens_v1',tokenLimit:view.recommendedLimit});
 const row=snapshot.chapterUsage[0];
 row.totalTokens+=34360;
 row.effectiveTokens+=34360;
 assert.equal(pauseChapterBudget(row,16000,'artifact_sync',false),false);
 // Kernel-style real preflight reserves scale headroom dynamically when a single call exceeds the 64k floor.
 assert.equal(recommendDirectorChapterTokenLimit(200000,190000,34000),288000);
 assert.equal(recommendDirectorChapterTokenLimit(200000,180000,70000),320000);
});

test('extending the remaining task keeps completed chapters and applies to future checkpoints',()=>{
 const {authorizeChapterBudget,beginChapterUsage}=require('../../../dist/services/novel/production/usage');
 const snapshot={runId:'custom-run',chapterTokenLimit:100000,
  decisions:[{issueCode:'runtime.token_budget_exceeded',chapterOrder:3,action:'pause_for_manual'}],
  chapterUsage:[{chapterId:'c2',chapterOrder:2,startJobTokens:0,totalTokens:50000,endJobTokens:50000,tokenLimit:100000},
   {chapterId:'c3',chapterOrder:3,startJobTokens:50000,totalTokens:92000,budgetPause:{reserveTokens:16000,stage:'repair'}}]};
 const completed=structuredClone(snapshot.chapterUsage[0]);
 authorizeChapterBudget(snapshot,'job',{jobId:'job',chapterId:'c3',metric:'raw_tokens_v1',tokenLimit:180000,applyToRemaining:true});
 assert.equal(snapshot.chapterTokenLimit,180000);
 assert.deepEqual(snapshot.chapterUsage[0],completed);
 assert.equal(snapshot.chapterUsage[1].totalTokens,92000);
 beginChapterUsage(snapshot,'c4',4,142000);
 assert.equal(snapshot.chapterUsage[2].tokenLimit,180000);
});

test('a one-chapter extension leaves the task default and old chapter limits intact',()=>{
 const {authorizeChapterBudget,beginChapterUsage}=require('../../../dist/services/novel/production/usage');
 const snapshot={runId:'legacy-run',decisions:[{issueCode:'runtime.token_budget_exceeded',chapterOrder:3,action:'pause_for_manual'}],
  chapterUsage:[{chapterId:'c3',chapterOrder:3,startJobTokens:0,totalTokens:92000}]};
 authorizeChapterBudget(snapshot,'job',{jobId:'job',chapterId:'c3',metric:'raw_tokens_v1',tokenLimit:180000});
 assert.equal(snapshot.chapterTokenLimit,undefined);
 beginChapterUsage(snapshot,'c4',4,92000);
 assert.equal(snapshot.chapterUsage[1].tokenLimit,100000);
 assert.equal(snapshot.chapterUsage[0].tokenLimit,180000);
});

test('malformed saved task limits are rejected instead of dropping budget protection',()=>{
 for(const value of [0,-1,16000,20000.5,10000001,'200000',null]) {
  assert.throws(()=>parsePipelineDirectorSnapshot({runId:'run',decisions:[],chapterTokenLimit:value}),/invalid director/);
 }
});

test('an undersized remaining-chapters grant cannot corrupt a legacy budget snapshot',()=>{
 const {authorizeChapterBudget}=require('../../../dist/services/novel/production/usage');
 const snapshot={runId:'legacy',decisions:[{issueCode:'runtime.token_budget_exceeded',chapterOrder:1,action:'pause_for_manual'}],
  chapterUsage:[{chapterId:'c1',chapterOrder:1,startJobTokens:0,totalTokens:1000,tokenLimit:1000,budgetPause:{reserveTokens:0,stage:null}}]};
 const before=structuredClone(snapshot);
 assert.throws(()=>authorizeChapterBudget(snapshot,'job',{jobId:'job',chapterId:'c1',metric:'raw_tokens_v1',tokenLimit:2000,applyToRemaining:true}),/后续章节/);
 assert.deepEqual(snapshot,before);
});
