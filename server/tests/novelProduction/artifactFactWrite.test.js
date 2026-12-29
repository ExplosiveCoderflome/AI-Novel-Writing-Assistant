const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {loadRuntimeSource}=require('./sourceHarness.cjs');
const version=loadRuntimeSource('artifactSync/ChapterArtifactContentVersion.ts',{'node:crypto':require('node:crypto')});

test('V2 summary and fact writes consume AI deltas rather than rerunning legacy text extraction',async()=>{
  let legacyExtractions=0;
  const summaries=[];
  const facts=[];
  const queued=[];
  const content='甲交了三百两，肩伤加重。';
  const prisma={chapter:{findFirst:async()=>({id:'c',order:2,content}),updateMany:async()=>({count:1})},
    chapterSummary:{upsert:async request=>{summaries.push(request.create);}},
    $transaction:async callback=>callback(prisma)};
  const p0={extractFacts:()=>{legacyExtractions++;return [{category:'plot',content:'旧关键词摘要'}];}};
  const factService={novelFactService:{writeFacts:async(n,order,items)=>{facts.push(...items);}}};
  const compact={compactText:value=>String(value??'').replace(/\s+/g,' ').trim()};
  const writerPath=path.resolve(__dirname,'../../src/services/novel/runtime/artifactSync/facts/ChapterArtifactFactWriter.ts');
  const writer=fs.existsSync(writerPath)?loadRuntimeSource('artifactSync/facts/ChapterArtifactFactWriter.ts',{
    '../../../../../db/prisma':{prisma},'../../../../../modules/planning/outline/feedback':{outlineFeedbackService:{notify:()=>{}}},'../../../characterResource/characterResourceShared':compact,
    '../../../fact/NovelFactService':factService,'../../../novelP0Utils':p0,
    '../ChapterArtifactSyncResult':{ChapterArtifactContentVersionError:class extends Error{}},
    '../ChapterArtifactContentVersion':version,
    '../../../../novel/context/derivedArtifactInvalidation':{clearDerivedArtifactInvalidation:async()=>0},
  }):{};
  const {ChapterArtifactDeltaService}=loadRuntimeSource('ChapterArtifactDeltaService.ts',{
    '@ai-novel/shared/characters':require('@ai-novel/shared/characters'),
    '../characterDialogue/influenceMetadata': require('../../dist/services/novel/characterDialogue/influenceMetadata'),
    '../writeGuard': require('../../dist/services/novel/writeGuard'),
    '../characters/forwardAdjustments/chapterFields':{},
    '../characters/appearances':{characterAppearanceService:{applyFinalChapter:async()=>{throw Error('fact writing must not write appearances');}}},
    '../../../db/prisma':{prisma},'../../../prompting/core/promptRunner':{},
    '../../../prompting/prompts/novel/chapterArtifactDelta.prompts':{},'../../rag':{ragServices:{ragIndexService:{enqueueUpsert:async(type,id)=>{queued.push([type,id]);}}}},
    '../../state/StateService':{},'../../payoff/payoffLedgerShared':{},
    '../../payoff/sources/bookContractPayoffSources':{loadBookContractPayoffSources:async()=>[]},
    '../characterResource/CharacterResourceLedgerService':{},'../characterMind/CharacterMindService':{},
    '../characterResource/CharacterResourceStaleScanService':{},'../characterResource/characterResourceShared':compact,
    '../fact/NovelFactService':factService,'../novelP0Utils':p0,'../state/StateCommitService':{},
    '../state/stateProposalSourceQuality':{normalizeContentProvenance:()=> 'confirmed'},
    './artifactSync/ChapterArtifactSyncResult':{ChapterArtifactContentVersionError:class extends Error{}},
    './artifactSync/ChapterArtifactContentVersion':version,'./artifactSync/context':{},'./artifactSync/facts':writer,
    './artifactSync/timelineFromArtifactDelta':{prepareArtifactTimelineInput:async()=>({timelineExtractionEnabled:false,timelineContextText:''})},
    '../characters/locations':{},
  });
  const result=await new ChapterArtifactDeltaService().applyChapterArtifactConsumer({novelId:'n',chapterId:'c',content,contentHash:version.buildChapterArtifactContentHash(content),consumer:'summary_facts',artifactSyncPolicy:'director_v2',
    output:{summary:'甲交易后负伤。',concreteFacts:[{text:'甲已支付三百两。',category:'completed'}],stateDeltas:{characterStates:[{summary:'肩伤加重'}]}}});
  assert.equal(summaries[0].keyEvents,'甲已支付三百两。');
  assert.equal(summaries[0].characterStates,'肩伤加重');
  assert.equal(legacyExtractions,0);
  assert.deepEqual(facts,[{text:'甲已支付三百两。',category:'completed',source:'auto'}]);
  assert.equal(result.concreteFactCount,1);
  assert.deepEqual(queued,[['chapter','c'],['chapter_summary','c']]);
});

test('V2 working drafts do not schedule premature or duplicate embeddings; V1 indexing remains',async()=>{
  const queued=[];
  let legacyFactReads=0;
  const resultModule=loadRuntimeSource('artifactSync/ChapterArtifactSyncResult.ts',{});
  const {ChapterArtifactSyncService}=loadRuntimeSource('ChapterArtifactSyncService.ts',{
    '../../../modules/planning/outline/feedback':{outlineFeedbackService:{notify:()=>{}}},
    '../../../db/prisma':{prisma:{consistencyFact:{findMany:async()=>{legacyFactReads++;return [];}}}},
    '../../../db/sqliteRetry':{},'../../rag':{ragServices:{ragIndexService:{enqueueUpsert:async(type,id)=>queued.push([type,id])}}},
    '../novelP0Utils':{},'./ChapterArtifactBackgroundSyncService':{},'./ChapterArtifactDeltaService':{buildContentHash:()=> 'hash'},
    './artifactSync/ChapterArtifactSyncResult':resultModule,'./artifactSync/timelineFromArtifactDelta':{},'./lifecycle':{chapterLifecycleService:{}},
    '../context/derivedArtifactInvalidation':{clearDerivedArtifactInvalidation:async()=>0},
  });
  const service=new ChapterArtifactSyncService();
  let legacyTimelineWrites=0;
  service.syncCharacterTimelineForChapter=async()=>{legacyTimelineWrites++;};
  await service.syncChapterArtifacts('n','c','待修复稿',{artifactSyncPolicy:'director_v2',skipLegacySummaryAndFacts:true,scheduleBackgroundSync:false});
  assert.deepEqual(queued,[]);
  assert.equal(legacyFactReads,0);
  assert.equal(legacyTimelineWrites,0,'V2 must wait for structured identity-confirmed appearance records');
  await service.syncChapterArtifacts('n','c','旧链路稿',{skipLegacySummaryAndFacts:true,scheduleBackgroundSync:false});
  assert.deepEqual(queued,[['chapter','c'],['chapter_summary','c'],['novel','n']]);
  assert.equal(legacyFactReads,1);
  assert.equal(legacyTimelineWrites,1,'V1 timeline behavior stays independent');
});

test('notify failures do not block V2 summary and fact persistence',async()=>{
  const summaries=[];
  const facts=[];
  const queued=[];
  const content='甲交了三百两，肩伤加重。';
  const prisma={chapter:{findFirst:async()=>({id:'c',order:2,content}),updateMany:async()=>({count:1})},
    chapterSummary:{upsert:async request=>{summaries.push(request.create);}},
    $transaction:async callback=>callback(prisma)};
  const p0={extractFacts:()=>[{category:'plot',content:'旧关键词摘要'}]};
  const factService={novelFactService:{writeFacts:async(n,order,items)=>{facts.push(...items);}}};
  const compact={compactText:value=>String(value??'').replace(/\s+/g,' ').trim()};
  const feedback={notify:()=>{throw new Error('feedback notify failed');}};
  const writer=loadRuntimeSource('artifactSync/facts/ChapterArtifactFactWriter.ts',{
    '../../../../../db/prisma':{prisma},'../../../../../modules/planning/outline/feedback':{outlineFeedbackService:feedback},'../../../characterResource/characterResourceShared':compact,
    '../../../fact/NovelFactService':factService,'../../../novelP0Utils':p0,
    '../ChapterArtifactSyncResult':{ChapterArtifactContentVersionError:class extends Error{}},
    '../ChapterArtifactContentVersion':version,
    '../../../../novel/context/derivedArtifactInvalidation':{clearDerivedArtifactInvalidation:async()=>0},
  });
  const {ChapterArtifactDeltaService}=loadRuntimeSource('ChapterArtifactDeltaService.ts',{
    '@ai-novel/shared/characters':require('@ai-novel/shared/characters'),
    '../characterDialogue/influenceMetadata': require('../../dist/services/novel/characterDialogue/influenceMetadata'),
    '../writeGuard': require('../../dist/services/novel/writeGuard'),
    '../characters/forwardAdjustments/chapterFields':{},
    '../characters/appearances':{characterAppearanceService:{applyFinalChapter:async()=>{throw Error('fact writing must not write appearances');}}},
    '../../../db/prisma':{prisma},'../../../prompting/core/promptRunner':{},
    '../../../prompting/prompts/novel/chapterArtifactDelta.prompts':{},'../../rag':{ragServices:{ragIndexService:{enqueueUpsert:async(type,id)=>{queued.push([type,id]);}}}},
    '../../state/StateService':{},'../../payoff/payoffLedgerShared':{},
    '../../payoff/sources/bookContractPayoffSources':{loadBookContractPayoffSources:async()=>[]},
    '../characterResource/CharacterResourceLedgerService':{},'../characterMind/CharacterMindService':{},
    '../characterResource/CharacterResourceStaleScanService':{},'../characterResource/characterResourceShared':compact,
     '../fact/NovelFactService':factService,'../novelP0Utils':p0,'../state/StateCommitService':{},
     '../../modules/planning/outline/feedback':{outlineFeedbackService:feedback},
    '../state/stateProposalSourceQuality':{normalizeContentProvenance:()=> 'confirmed'},
    './artifactSync/ChapterArtifactSyncResult':{ChapterArtifactContentVersionError:class extends Error{}},
    './artifactSync/ChapterArtifactContentVersion':version,'./artifactSync/context':{},'./artifactSync/facts':writer,
    './artifactSync/timelineFromArtifactDelta':{prepareArtifactTimelineInput:async()=>({timelineExtractionEnabled:false,timelineContextText:''})},
    '../characters/locations':{},
  });
  const result=await new ChapterArtifactDeltaService().applyChapterArtifactConsumer({novelId:'n',chapterId:'c',content,contentHash:version.buildChapterArtifactContentHash(content),consumer:'summary_facts',artifactSyncPolicy:'director_v2',
    output:{summary:'甲交易后负伤。',concreteFacts:[{text:'甲已支付三百两。',category:'completed'}],stateDeltas:{characterStates:[{summary:'肩伤加重'}]}}});
  assert.equal(summaries[0].summary,'甲交易后负伤。');
  assert.deepEqual(facts,[{text:'甲已支付三百两。',category:'completed',source:'auto'}]);
  assert.equal(result.concreteFactCount,1);
  assert.deepEqual(queued,[['chapter','c'],['chapter_summary','c']]);
});

test('a concurrent author save prevents stale metadata and timestamp writes',async()=>{
  const content='原正文';
  const updatedAt=new Date('2026-12-21T00:00:00Z');
  let attempted=false;
  const prisma={chapter:{findFirst:async()=>({content,updatedAt}),updateMany:async({where,data})=>{
    assert.equal(where.content,content);
    assert.equal(where.updatedAt,updatedAt);
    assert.equal(data.updatedAt,updatedAt);
    attempted=true;
    return {count:0};
  }},$transaction:async callback=>callback(prisma)};
  class VersionConflict extends Error {}
  const {ChapterArtifactFactWriter}=loadRuntimeSource('artifactSync/facts/ChapterArtifactFactWriter.ts',{
    '../../../../../db/prisma':{prisma},'../../../../../modules/planning/outline/feedback':{},
    '../../../characterResource/characterResourceShared':{compactText:value=>value},
    '../../../fact/NovelFactService':{},'../../../novelP0Utils':{},
    '../ChapterArtifactSyncResult':{ChapterArtifactContentVersionError:VersionConflict},'../ChapterArtifactContentVersion':version,
    '../../../../novel/context/derivedArtifactInvalidation':{clearDerivedArtifactInvalidation:async()=>0},
  });
  await assert.rejects(new ChapterArtifactFactWriter(()=>assert.fail()).persist({novelId:'n',chapterId:'c',content,
    expectedContentHash:version.buildChapterArtifactContentHash(content),artifactSyncPolicy:'director_v2',
    output:{summary:'旧摘要',concreteFacts:[],stateDeltas:{characterStates:[]}}}),VersionConflict);
  assert.ok(attempted);
});
