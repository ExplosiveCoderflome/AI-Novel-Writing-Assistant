const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {initializeTemporarySqliteDatabase} = require('../testInfrastructure/tempSqliteDatabase.cjs');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'book-progress-'));
process.env.DATABASE_URL = initializeTemporarySqliteDatabase(directory, 'test.db', { autoCleanup: true });
process.env.NODE_ENV = 'test';
process.env.AI_NOVEL_RUNTIME = 'desktop';
process.env.AI_NOVEL_APP_DATA_DIR = directory;
const {prisma} = require('../../dist/db/prisma');
const {listNovels} = require('../../dist/services/novel/catalog');
test.after(() => prisma.$disconnect());

test('catalog separates saved prose and current V2 run from a successful opening handoff', async () => {
  await prisma.novel.create({data: {id: 'book', title: '十四毫米', directorVersion: 'v2', estimatedChapterCount: 90}});
  await prisma.chapter.createMany({data: Array.from({length: 90}, (_, index) => ({
    novelId: 'book', title: `第${index + 1}章`, order: index + 1, content: index === 0 ? '已保存正文。' : index === 1 ? ' \n\t\r ' : '',
  }))});
  const opening = await prisma.novelWorkflowTask.create({data: {novelId: 'book', lane: 'auto_director', title: '开书交接',
    status: 'succeeded', progress: 1, currentItemKey: 'opening_complete', currentItemLabel: '进入小说导演台继续创作'}});
  await prisma.directorNextRun.create({data: {id: 'run', novelId: 'book', driver: 'auto', planVersion: 'test', contractJson: JSON.stringify({executionEpoch: 0})}});
  const control = await prisma.directorNextRunControl.create({data: {runId: 'run', novelId: 'book', status: 'completed'}});
  const read = async () => (await listNovels({page: 1, limit: 12})).items.find(book => book.id === 'book');
  const book = await read();
  await prisma.llmInvocationUsageRecord.create({data:{
    id:"ledger-linked-director", novelId:null, workflowTaskId:opening.id,
    requestProtocol:"chat_completions", status:"succeeded", startedAt:new Date("2026-12-22T01:00:00Z"),
    finishedAt:new Date("2026-12-22T01:00:01Z"), promptTokens:40, completionTokens:60, totalTokens:100,
    cacheUsageStatus:"not_reported",
  }});
  const total = (await listNovels({page:1,limit:12})).items.find(item=>item.id==="book").tokenUsage;
  assert.deepEqual({input:total.promptTokens,output:total.completionTokens,total:total.totalTokens,calls:total.llmCallCount},
    {input:40,output:60,total:100,calls:1}, "usage attached before novelId is established follows its workflowTaskId");
  assert.equal(total.lastRecordedAt, "2026-12-22T01:00:00.000Z");
  assert.equal(book._count.chapters, 90);
  assert.equal(book.latestAutoDirectorTask, null);
  assert.deepEqual(book.bookProgress, {writtenChapters: 1, targetChapters: 90, director: {runId: 'run', status: 'completed'}});
  assert.deepEqual(await prisma.novelWorkflowTask.findUnique({where: {id: opening.id}}), opening);
  assert.deepEqual(await prisma.directorNextRunControl.findUnique({where: {runId: 'run'}}), control);
  for (const status of ['running', 'paused', 'waiting_gate', 'failed', 'cancelled']) {
    await prisma.directorNextRunControl.update({where: {runId: 'run'}, data: {status}});
    assert.equal((await read()).bookProgress.director.status, status);
  }
  await prisma.novel.update({where: {id: 'book'}, data: {directorEpoch: 1}});
  assert.equal((await read()).bookProgress.director, null, 'a previous epoch cannot become the current director');
  await prisma.novel.update({where: {id: 'book'}, data: {directorVersion: 'v1'}});
  assert.equal((await read()).latestAutoDirectorTask, null, 'legacy handoff belongs to epoch zero, not the new V1 epoch');
  assert.equal((await read()).bookProgress.director, null);
  const current = await prisma.novelWorkflowTask.create({data: {
    novelId: 'book', lane: 'auto_director', title: '本次创作', directorVersion: 'v1', directorEpoch: 1,
    status: 'queued', pendingManualRecovery: true,
  }});
  const resumedBook = await read();
  assert.equal(resumedBook.latestAutoDirectorTask.id, current.id, 'the current V1 workflow remains visible');
  assert.equal(resumedBook.latestAutoDirectorTask.pendingManualRecovery, true);
  const paused = {running: 0, waiting: 0, ready: 0, issue: 1};
  assert.deepEqual((await listNovels({page: 1, limit: 1})).workbenchSummary, paused);
  assert.deepEqual((await listNovels({page: 2, limit: 1})).workbenchSummary, paused, 'off-page counts use the same epoch and pause rules');
  assert.deepEqual(await prisma.novelWorkflowTask.findUnique({where: {id: opening.id}}), opening);
});

test('short-story catalog progress follows saved prose through a failed revision', async () => {
  const novel = await prisma.novel.create({data: {title: '完整短篇', narrativeForm: 'short_story'}});
  const task = await prisma.novelWorkflowTask.create({data: {novelId: novel.id, lane: 'creation_studio', title: '修订失败', status: 'failed', progress: 0}});
  const intent = await prisma.novelIntentVersion.create({data: {novelId: novel.id, workflowTaskId: task.id, version: 1, source: 'initial', status: 'active', originalExpression: '短篇', structuredIntentJson: '{}'}});
  const plan = await prisma.shortStoryPlan.create({data: {novelId: novel.id, intentVersionId: intent.id,
    status: 'completed', targetWordCount: 18721, endingPromise: '完整结尾', structureJson: '{}',
    segments: {create: [{novelId: novel.id, order: 1, targetWordCount: 18721, status: 'completed', content: '甲'.repeat(18721) + ' \n\t\u3000'},
      {novelId: novel.id, order: 2, targetWordCount: 100, content: ' \n\t\r '}]}}, include: {segments: true}});
  const read = async () => (await listNovels({page: 1, limit: 12})).items.find(book => book.id === novel.id);
  assert.equal((await read()).bookProgress.writtenWords, 18721);
  assert.equal((await read()).bookProgress.shortStoryCompleted, true);
  assert.deepEqual(await prisma.novelWorkflowTask.findUnique({where: {id: task.id}}), task, 'catalog reads must not mutate recovery state');
  await prisma.shortStoryPlan.update({where: {id: plan.id}, data: {status: 'draft'}});
  assert.equal((await read()).bookProgress.shortStoryCompleted, false);
  await prisma.shortStoryPlan.update({where: {id: plan.id}, data: {status: 'completed'}});
  await prisma.shortStorySegment.update({where: {id: plan.segments[0].id}, data: {content: ' \n\t'}});
  assert.equal((await read()).bookProgress.shortStoryCompleted, false);
  assert.equal((await read()).bookProgress.writtenWords, 0);
});

test('literal wildcard searches and completion order are applied before paging', async () => {
  const data = [
    {id:'empty', title:'排序 A', description:'原文 10!% 尾', estimatedChapterCount:1},
    {id:'half', title:'排序 B_1', estimatedChapterCount:2},
    {id:'done', title:'排序 C', narrativeForm:'short_story', updatedAt:new Date(0)},
    {id:'partial', title:'排序 D', narrativeForm:'short_story'},
  ];
  await prisma.novel.createMany({data});
  await prisma.chapter.createMany({data:[
    {novelId:'half', title:'一', order:1, content:'正文'},
    {novelId:'empty', title:'空', order:1, content:' \n　'},
  ]});
  for (const id of ['partial','done']) {
    await prisma.shortStoryPlan.create({data:{novelId:id, status:id==='done'?'completed':'draft',
      targetWordCount:4, endingPromise:'结尾', structureJson:'{}',
      segments:{create:{novelId:id,order:1,targetWordCount:4,content:'字'}}}});
  }
  const read = async (args={}) => listNovels({page:1, limit:2, sort:'progress', search:'排序', ...args});
  for (const [args, expected] of [
    [{}, ['done','half']], [{page:2},['partial','empty']],
    [{narrativeForm:'long_novel'},['half','empty']], [{search:'%'},['empty']],
    [{search:'10!%',sort:'updated'},['empty']], [{search:'_'},['half']], [{search:'%_'},[]],
  ]) {
    const result = await read(args);
    assert.deepEqual(result.items.map(book=>book.id),expected);
    for (const item of result.items) assert.equal(item.completionRatio, {done:1, half:0.5, partial:0.25, empty:0}[item.id]);
    assert.equal(result.total,args.search || args.narrativeForm ? expected.length : 4);
  }
});

test('catalog and AI usage agree on explicit, linked, duplicate and unreported invocations', async () => {
  const { NovelInvocationUsageQueryService } = require('../../dist/platform/llm/usage');
  const novels = [
    { id: 'ledger-long', title: '台账长篇' },
    { id: 'ledger-short', title: '台账短篇', narrativeForm: 'short_story' },
    { id: 'ledger-unknown', title: '台账缺失' },
  ];
  await prisma.novel.createMany({ data: novels });
  const workflow = await prisma.novelWorkflowTask.create({ data: {
    novelId: novels[0].id, lane: 'manual_create', title: '手动开书',
  } });
  const job = await prisma.generationJob.create({ data: {
    novelId: novels[0].id, startOrder: 1, endOrder: 1,
  } });
  const call = { requestProtocol: 'chat_completions', status: 'succeeded', startedAt: new Date(),
    finishedAt: new Date(), cacheUsageStatus: 'not_reported' };
  await prisma.llmInvocationUsageRecord.createMany({ data: [
    { ...call, id: 'both', workflowTaskId: workflow.id, generationJobId: job.id, totalTokens: 12 },
    { ...call, id: 'job-only', generationJobId: job.id, totalTokens: 15 },
    { ...call, id: 'direct', novelId: novels[0].id, totalTokens: 20 },
    { ...call, id: 'short', novelId: novels[1].id, workflowTaskId: workflow.id, totalTokens: 30 },
    { ...call, id: 'unknown', novelId: novels[2].id },
  ] });
  const query = new NovelInvocationUsageQueryService(prisma.llmInvocationUsageRecord, async id => ({
    novel: novels.find(item => item.id === id), chapters: [],
    workflowTaskIds: id === novels[0].id ? [workflow.id] : [],
    generationJobIds: id === novels[0].id ? [job.id] : [],
  }));
  const { items } = await listNovels({ page: 1, limit: 12, search: '台账' });
  assert.equal(items.length, 3);
  for (const item of items) {
    const { summary } = await query.getNovelUsage(item.id, {});
    assert.equal(summary.totalTokens, { 'ledger-long': 47, 'ledger-short': 30, 'ledger-unknown': null }[item.id]);
    assert.equal(item.tokenUsage?.totalTokens ?? null, summary.totalTokens);
    if (item.tokenUsage) assert.equal(item.tokenUsage.llmCallCount, summary.recordedCallCount);
  }
});
