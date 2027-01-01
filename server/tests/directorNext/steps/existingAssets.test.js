const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'director-assets-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'file:' + path.join(dir, 'assets.db').replace(/\\/g, '/');
const {prisma} = require('../../../dist/db/prisma');
const {readExistingAssets} = require('../../../dist/app/director/existingAssets');
const {StoryMacroPlanService} = require('../../../dist/services/novel/storyMacro/StoryMacroPlanService');
const {inferExistingAssets} = require('../../../dist/modules/director/application/assetInference');
const {createGateOrchestrator} = require('../../../dist/modules/director/domain/gateOrchestrator');
const {directorProductionPlan} = require('../../../dist/modules/director/steps/planDefinition');
const contract = {runId:'run', novelId:'book', scope:'book', driver:'assisted', chapterRange:null,
  stepIdsInScope:['volume_strategy','volume_beat_sheet'], modelConfig:{route:'openai',model:'stub'},
  launchInput:{storyInput:'测试',estimatedChapterCount:10,worldMode:'skip',targetMode:'opening'}};

test('takeover does not confirm an existing skeleton without a strategy or skip its prerequisite', async () => {
  const methods = [[prisma.novel,'findUniqueOrThrow'],[prisma.bookContract,'findUnique'],
    [prisma.character,'findMany'],[prisma.volumePlanVersion,'findFirst'],[prisma.chapter,'findMany'],
    [prisma.chapterArtifactSyncCheckpoint,'findFirst'],
    [StoryMacroPlanService.prototype,'getPlan']];
  const originals = methods.map(([owner,key]) => owner[key]);
  let strategyPlan = null;
  prisma.novel.findUniqueOrThrow = async () => ({worldId:null});
  prisma.bookContract.findUnique = async () => ({id:'contract'});
  prisma.character.findMany = async () => [{id:'character'}];
  prisma.chapter.findMany = async () => [{id:'body',order:1,content:'保留已有正文'}];
  StoryMacroPlanService.prototype.getPlan = async () => null;
  prisma.volumePlanVersion.findFirst = async () => ({id:'version',contentJson:JSON.stringify({
    volumes:[{id:'volume',sortOrder:1,title:'保留的卷',chapters:[]}],strategyPlan})});
  try {
    const assets = await inferExistingAssets(contract,{read:readExistingAssets,contentHash:()=> 'saved'});
    assert.equal(assets.some(asset => asset.type === 'volume_strategy' && asset.status === 'confirmed'),false);
    assert.equal(assets.find(asset => asset.type === 'chapter_draft').protectedUserContent,true);
    const facts = {artifacts:[...assets,{type:'story_macro',scope:'book',status:'confirmed'}].map(a=>({...a,version:1})),debts:[],stopSignal:null};
    assert.deepEqual(createGateOrchestrator().next({plan:directorProductionPlan,contract,facts}),{kind:'run_step',stepId:'volume_strategy'});
    strategyPlan = {volumes:[]};
    assert.equal((await readExistingAssets(contract)).some(asset => asset.type === 'volume_strategy'),false);
    strategyPlan = {volumes:[{sortOrder:1,planningMode:'hard',roleLabel:'开篇',coreReward:'回报',escalationFocus:'压力',uncertaintyLevel:'low'}]};
    assert.equal((await readExistingAssets(contract)).find(asset => asset.type === 'volume_strategy').usable,true);
  } finally {methods.forEach(([owner,key],i)=>{owner[key]=originals[i];});}
});

test('chapters with taskSheet/sceneCards but missing 8 execution-contract fields do not skip chapter_detail_bundle (#760)', async () => {
  const methods = [[prisma.novel,'findUniqueOrThrow'],[prisma.bookContract,'findUnique'],
    [prisma.character,'findMany'],[prisma.volumePlanVersion,'findFirst'],[prisma.chapter,'findMany'],
    [prisma.chapterArtifactSyncCheckpoint,'findFirst'],
    [StoryMacroPlanService.prototype,'getPlan']];
  const originals = methods.map(([owner,key]) => owner[key]);
  const rangeContract = {
    ...contract,
    scope: 'chapters:11-11',
    chapterRange: { from: 11, to: 11 },
    launchInput: { ...contract.launchInput, estimatedChapterCount: 14, executionRange: { from: 11, to: 11 } },
    stepIdsInScope: ['volume_strategy', 'volume_beat_sheet', 'volume_chapter_list', 'chapter_detail_bundle', 'execution_contract_sync', 'chapter_batch'],
  };
  const validSceneCards = JSON.stringify({
    targetWordCount: 2500,
    lengthBudget: { targetWordCount: 2500, softMinWordCount: 2125, softMaxWordCount: 2875, hardMaxWordCount: 3125 },
    scenes: [
      { key: 's1', title: '场景一', purpose: '开场推进', entryState: '进入办公室', exitState: '签字对峙', targetWordCount: 800, mustAdvance: ['递出免责书'], mustPreserve: ['时间线'], forbiddenExpansion: ['不跨章'] },
      { key: 's2', title: '场景二', purpose: '核心冲突', entryState: '签字对峙', exitState: '揭穿陷阱', targetWordCount: 900, mustAdvance: ['指出条款漏洞'], mustPreserve: ['人设'], forbiddenExpansion: ['不跨章'] },
      { key: 's3', title: '场景三', purpose: '章末收束', entryState: '揭穿陷阱', exitState: '反客为主', targetWordCount: 800, mustAdvance: ['要求对方盖章'], mustPreserve: ['连贯'], forbiddenExpansion: ['不跨章'] },
    ],
  });
  let plannedChapter = {
    id: 'plan-ch11',
    volumeId: 'volume-1',
    chapterOrder: 11,
    title: '先签免责书',
    summary: '主角发现免责书漏洞。',
    taskSheet: '完整任务单正文，涵盖冲突与推进要求。',
    sceneCards: validSceneCards,
    purpose: '',
    exclusiveEvent: '',
    endingState: '',
    nextChapterEntryState: '',
    conflictLevel: null,
    revealLevel: null,
    targetWordCount: null,
    mustAvoid: null,
    payoffRefs: [],
  };
  prisma.novel.findUniqueOrThrow = async () => ({worldId:null});
  prisma.bookContract.findUnique = async () => ({id:'contract'});
  prisma.character.findMany = async () => [{id:'character'}];
  prisma.chapter.findMany = async () => [{id:'ch-11', order:11, content:'', taskSheet:plannedChapter.taskSheet, sceneCards:plannedChapter.sceneCards}];
  prisma.chapterArtifactSyncCheckpoint.findFirst = async () => null;
  StoryMacroPlanService.prototype.getPlan = async () => null;
  prisma.volumePlanVersion.findFirst = async () => ({
    id: 'version',
    contentJson: JSON.stringify({
      volumes: [{ id: 'volume-1', sortOrder: 1, title: '第一卷', chapters: [plannedChapter] }],
      beatSheets: [{ volumeId: 'volume-1', beats: [{ key: 'b1', label: '节拍1', summary: '推进', chapterSpanHint: '11-11' }] }],
      strategyPlan: { volumes: [{ sortOrder: 1, planningMode: 'hard', roleLabel: '开篇', coreReward: '回报', escalationFocus: '压力', uncertaintyLevel: 'low' }] },
    }),
  });
  try {
    // Incomplete execution contract (only taskSheet + sceneCards): must NOT mark chapter_task_sheet satisfied.
    const incompleteAssets = await readExistingAssets(rangeContract);
    assert.equal(incompleteAssets.some(a => a.type === 'chapter_task_sheet'), false);
    assert.equal(incompleteAssets.some(a => a.type === 'chapter_execution_contract'), false);

    // Complete 8-field execution contract: now satisfies chapter_task_sheet.
    plannedChapter = {
      ...plannedChapter,
      purpose: '揭穿免责书里的连带责任陷阱并反制主管',
      exclusiveEvent: '主角当众拆穿免责书隐藏条款',
      endingState: '主管被迫撤回免责书',
      nextChapterEntryState: 'HR 紧急介入调查',
      conflictLevel: 4,
      revealLevel: 3,
      targetWordCount: 2500,
      mustAvoid: '不要提前暴露系统来源',
    };
    const completeAssets = await readExistingAssets(rangeContract);
    assert.equal(completeAssets.some(a => a.type === 'chapter_task_sheet'), true);
  } finally {
    methods.forEach(([owner,key],i) => { owner[key] = originals[i]; });
  }
});
