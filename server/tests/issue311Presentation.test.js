const test = require('node:test');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {presentSavedTaskSheet} = require('../dist/services/novel/runtime/chapterContract/presentation');
const {detectStateDiffConflicts} = require('../dist/services/state/stateConflictDetection');
const {projectChapterPlan} = require('../dist/services/planner/chapter/result');
const {buildPlanTaskSheet} = require('../dist/services/planner/persistence/contract');

test('legacy presentation resolves known codes and field names without altering canonical text or its fingerprint',()=>{
 const original='沈听澜 goal changed\ncontinuity/CONT_INJURY_CAUSE\n调整 entryState，保留 OpenAI 与 retrieveEvidence 原文';
 const fingerprint=createHash('sha256').update(original).digest('hex');
 const result=presentSavedTaskSheet(original,{language:'zh-CN',issues:[{auditType:'continuity',code:'CONT_INJURY_CAUSE',description:'交代伤势来源'}],conflicts:[{title:'沈听澜 goal changed',summary:'old',sourceType:'state_diff',conflictType:'character_goal_shift'}]});
 assert.equal(result.originalText,original);
 assert.match(result.text,/沈听澜的目标变化需交代原因/);
 assert.match(result.text,/交代伤势来源/);
 assert.match(result.text,/入场状态/);
 assert.match(result.text,/OpenAI 与 retrieveEvidence 原文/);
 assert.doesNotMatch(result.text,/CONT_INJURY_CAUSE|goal changed|entryState/);
 assert.equal(createHash('sha256').update(original).digest('hex'),fingerprint);
});

test('English prose and proper names remain intact without known metadata',()=>{
 const text='Show Mira entering the OpenAI lab; entryState is part of the quoted evidence.';
 assert.deepEqual(presentSavedTaskSheet(text,{language:'en',issues:[],conflicts:[]}),{originalText:text,text});
});

test('planner requirements do not automatically include state-conflict identifiers',()=>{
 const prepared={projection:{novelId:'n',chapter:{id:'c',order:1,title:'章',targetWordCount:3000},defaultMetadata:{planRole:'progress',phaseLabel:'推进',mustAdvance:[],mustPreserve:[],sourceIssueIds:[],replannedFromPlanId:null},characters:[],characterDynamicsOverview:null,resolvedStateDrivenContext:{chapterStateGoal:{targetConflicts:['continuity/CONT_INJURY_CAUSE']},snapshot:{sourceSnapshotId:null},protectedSecrets:[]},anchoredVolumeChapter:null}};
 const plan=projectChapterPlan(prepared,{title:'章',objective:'抵达登记处',participants:[],reveals:[],riskNotes:[],hookTarget:'查验残页',planRole:'progress',phaseLabel:'调查',mustAdvance:['交代押送与交接过程'],mustPreserve:['伤势未愈'],scenes:[]});
 assert.deepEqual(plan.mustAdvance,['交代押送与交接过程']);
 assert.doesNotMatch(buildPlanTaskSheet(plan),/CONT_INJURY_CAUSE/);
});

for(const language of ['zh-CN','en']) test(`state-diff messages use ${language} while retaining conflict identity`,()=>{
 const base={characterStates:[{characterId:'a',currentGoal:'等待救援'}],relationStates:[],informationStates:[],foreshadowStates:[]};
 const input={characters:[{id:'a',name:'Mira'}],previousSnapshot:base,currentSnapshot:{...base,characterStates:[{characterId:'a',currentGoal:'主动逃离'}]}};
 const result=detectStateDiffConflicts({...input,writingLanguage:language}).conflicts[0];
 assert.equal(result.conflictKey,'character_goal_shift:a');
 if(language==='zh-CN'){assert.match(result.title,/Mira的目标发生变化/);assert.match(result.summary,/等待救援/);assert.doesNotMatch(result.resolutionHint,/intentional|restore/);}else assert.equal(result.title,'Mira goal changed');
});


test('ambiguous legacy codes never borrow a different chapter description',()=>{
 const original='continuity/SHARED_CODE';
 const result=presentSavedTaskSheet(original,{language:'zh-CN',conflicts:[],issues:[{auditType:'continuity',code:'SHARED_CODE',description:'甲章的伤势'},{auditType:'continuity',code:'SHARED_CODE',description:'乙章的伤势'}]});
 assert.equal(result.text,original);
 assert.equal(result.originalText,original);
});


test('localized relation warnings retain the numerical evidence',()=>{
 const previousSnapshot={characterStates:[],informationStates:[],foreshadowStates:[],relationStates:[{sourceCharacterId:'a',targetCharacterId:'b',trustScore:10}]};
 const currentSnapshot={...previousSnapshot,relationStates:[{sourceCharacterId:'a',targetCharacterId:'b',trustScore:80}]};
 const result=detectStateDiffConflicts({writingLanguage:'zh-CN',characters:[{id:'a',name:'甲'},{id:'b',name:'乙'}],previousSnapshot,currentSnapshot}).conflicts[0];
 assert.match(result.summary,/信任 10→80/);assert.equal(result.severity,'high');
});
