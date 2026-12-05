const test = require('node:test');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {mkdtempSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {join} = require('node:path');
const {tmpdir} = require('node:os');
const Sqlite = require('better-sqlite3');
const {PrismaClient} = require('@prisma/client');
const {PrismaBetterSqlite3} = require('@prisma/adapter-better-sqlite3');
const {z} = require('zod');
const {fullSchemaSql} = require('./production/persistence/sqliteFixture.cjs');
const {prisma} = require('../dist/db/prisma');
const {NovelVolumeService} = require('../dist/services/novel/volume/NovelVolumeService');
const {buildVolumeWorkspaceDocument} = require('../dist/services/novel/volume/volumeWorkspaceDocument');
const {persistActiveVolumeWorkspace} = require('../dist/services/novel/volume/volumeWorkspacePersistence');
const {PAGE_CONTRACT_SYNC_TYPE, pageContractHash, readPageContractSync,
  assertPageContractSynchronized, completePageContractSync} = require('../dist/services/novel/volume/pageContract');
const {registerNovelVolumeRoutes} = require('../dist/modules/novel/planning/http/novelVolumeRoutes');
const {normalizeChapterScenePlan, serializeChapterScenePlan} = require('../../shared/dist/types/chapterLengthControl');

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const scenes = label => serializeChapterScenePlan(normalizeChapterScenePlan({scenes: [1, 2, 3].map(n => ({
  key: `s${n}`, title: `${label}${n}`, purpose: '核对线索', entryState: '来到邮局', exitState: '取得编号',
  mustAdvance: ['核对编号'], mustPreserve: ['保留信件'], forbiddenExpansion: ['不揭晓幕后人物'], targetWordCount: 1000,
}))}, 3000));

async function fixture(t) {
  const file = join(mkdtempSync(join(tmpdir(), 'page-contract-sync-')), 'isolated.sqlite');
  const sqlite = new Sqlite(file);
  sqlite.exec(fullSchemaSql());
  sqlite.close();
  const db = new PrismaClient({adapter: new PrismaBetterSqlite3({url: `file:${file}`})});
  t.after(() => db.$disconnect());
  await db.novel.create({data: {id: 'n', title: '测试书'}});
  const chapters = [1, 2, 3].map(order => ({
    id: `p${order}`, chapterId: order === 1 ? 'c1' : null, volumeId: 'v', chapterOrder: order,
    title: `第${order}章`, summary: `核对第${order}条线索`, purpose: '查清编号来历', exclusiveEvent: '找到邮戳编号',
    endingState: '取得编号', nextChapterEntryState: '查找分拣口', conflictLevel: 3, revealLevel: 2,
    targetWordCount: 3000, mustAvoid: '不得揭晓幕后人物', payoffRefs: [],
    taskSheet: `第${order}章任务`, sceneCards: scenes(`第${order}章场景`),
  }));
  const workspace = buildVolumeWorkspaceDocument({novelId: 'n', activeVersionId: 'version', source: 'volume',
    volumes: [{id: 'v', novelId: 'n', sortOrder: 1, title: '卷', status: 'active', openPayoffs: [], chapters}]});
  const plans = workspace.volumes[0].chapters;
  for (const order of [1, 2]) await db.chapter.create({data: {
    id: `c${order}`, novelId: 'n', order, title: `旧标题${order}`, content: `已保存正文${order}`,
    taskSheet: `执行区原任务${order}`, sceneCards: `执行区原场景${order}`,
  }});
  await db.volumePlanVersion.create({data: {id: 'version', novelId: 'n', version: 1,
    status: 'active', contentJson: JSON.stringify(workspace)}});
  await db.$transaction(tx => persistActiveVolumeWorkspace(tx, 'n', workspace, 'version'));
  for (const order of [1, 2]) await db.chapterArtifactSyncCheckpoint.create({data: {
    novelId: 'n', chapterId: `c${order}`, contentHash: pageContractHash(plans[order - 1]),
    artifactType: PAGE_CONTRACT_SYNC_TYPE, syncMode: 'planning', status: 'stale',
    metadataJson: JSON.stringify({taskSheetHash: hash(order === 1 ? plans[0].taskSheet : '旧任务2'),
      sceneCardsHash: hash(order === 1 ? plans[0].sceneCards : '旧场景2')}),
  }});
  // Exercise the real SQLite transaction and persistence with an isolated database, without starting the app.
  const originalTransaction = prisma.$transaction;
  const originalFindMany = prisma.chapter.findMany;
  prisma.$transaction = (...args) => db.$transaction(...args);
  prisma.chapter.findMany = args => db.chapter.findMany(args);
  t.after(() => {prisma.$transaction = originalTransaction; prisma.chapter.findMany = originalFindMany;});
  const service = new NovelVolumeService();
  service.ensureVolumeWorkspace = async () => JSON.parse((await db.volumePlanVersion.findUnique({where: {id: 'version'}})).contentJson);
  service.emitVolumeUpdated = () => {};
  service.syncPayoffLedger = () => {};
  return {db, service, workspace, plans};
}

async function assertPartialSync(f, result) {
  const chapter = await f.db.chapter.findUnique({where: {id: 'c1'}});
  assert.equal(chapter.taskSheet, '执行区原任务1');
  assert.equal(chapter.sceneCards, '执行区原场景1');
  assert.equal(chapter.content, '已保存正文1');
  assert.equal((await readPageContractSync(f.db, 'n', 'c1')).status, 'stale');
  await assert.rejects(assertPageContractSynchronized(f.db, 'n', 'c1'), error => error.statusCode === 409);
  const other = await f.db.chapter.findUnique({where: {id: 'c2'}});
  assert.equal(other.taskSheet, f.plans[1].taskSheet);
  assert.equal(other.sceneCards, f.plans[1].sceneCards);
  assert.equal(other.title, '第2章');
  assert.equal(other.content, '已保存正文2');
  assert.equal((await readPageContractSync(f.db, 'n', 'c2')).status, 'succeeded');
  await assertPageContractSynchronized(f.db, 'n', 'c2', f.plans[1], other);
  const created = await f.db.chapter.findFirst({where: {novelId: 'n', order: 3}});
  assert.equal(created.taskSheet, f.plans[2].taskSheet, 'a chapter without a receipt still syncs normally');
  assert.equal(await readPageContractSync(f.db, 'n', created.id), null);
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0], /第1章/);
  assert.match(result.warnings[0], /重新准备任务单和场景卡/);
  assert.match(result.warnings[0], /同步或写作/);
}

for (const variant of ['both old', 'old task', 'old scenes', 'missing task', 'missing scenes', 'explicit range']) {
  test(`volume sync commits other chapters and warns without replacing stale execution text: ${variant}`, async t => {
    const f = await fixture(t);
    if (variant === 'old task') f.plans[0].sceneCards = scenes('重新准备');
    if (variant === 'old scenes') f.plans[0].taskSheet = '重新准备任务';
    if (variant === 'missing task') f.plans[0].taskSheet = null;
    if (variant === 'missing scenes') f.plans[0].sceneCards = null;
    const preview = await f.service.syncVolumeChaptersWithOptions('n', {volumes: f.workspace.volumes,
      ...(variant === 'explicit range' ? {executionContractChapterRange: {startOrder: 1, endOrder: 2}} : {}),
    }, {emitEvent: false, syncPayoffLedger: false});
    await assertPartialSync(f, preview);
    await assert.rejects(completePageContractSync(f.db, 'n', f.plans[0]), error => error.statusCode === 409);
  });
}

test('explicit range sync accepts both freshly prepared artifacts and clears the stale receipt', async t => {
  const f = await fixture(t);
  f.plans[0].taskSheet = '依据新合同重新准备任务';
  f.plans[0].sceneCards = scenes('依据新合同重新准备');
  const preview = await f.service.syncVolumeChaptersWithOptions('n', {volumes: f.workspace.volumes,
    executionContractChapterRange: {startOrder: 1, endOrder: 2}}, {emitEvent: false, syncPayoffLedger: false});
  assert.equal(preview.warnings, undefined);
  const saved = await f.db.chapter.findUnique({where: {id: 'c1'}});
  assert.equal(saved.taskSheet, f.plans[0].taskSheet);
  assert.equal(saved.sceneCards, f.plans[0].sceneCards);
  assert.equal((await readPageContractSync(f.db, 'n', 'c1')).status, 'succeeded');
  await assertPageContractSynchronized(f.db, 'n', 'c1', f.plans[0], saved);
});

test('implicit syncToChapterExecution saves the workspace and exposes skipped chapters as warnings', async t => {
  const f = await fixture(t);
  const saved = await f.service.updateVolumesWithOptions('n', {volumes: f.workspace.volumes},
    {syncToChapterExecution: true, emitEvent: false, syncPayoffLedger: false});
  assert.equal(saved.volumes[0].chapters.length, 3);
  await assertPartialSync(f, saved);
});

for (const scope of ['chapter_list', 'volume']) {
  test(`${scope} generation returns success and stale chapter warnings in its slim response`, async t => {
    const f = await fixture(t);
    const routes = new Map();
    const router = {get: () => {}, put: () => {}, post: (path, ...handlers) => routes.set(path, handlers.at(-1))};
    registerNovelVolumeRoutes({router, novelService: {
      generateVolumes: async () => f.workspace,
      updateVolumes: (novelId, input) => f.service.updateVolumes(novelId, input),
    }, ...Object.fromEntries(['idParamsSchema', 'volumeVersionParamsSchema', 'volumeDiffQuerySchema',
      'volumeDocumentSchema', 'volumeDraftSchema', 'volumeImpactSchema', 'volumeGenerateSchema', 'volumeSyncSchema']
      .map(name => [name, z.any()]))});
    let response;
    const res = {status: code => {assert.equal(code, 200); return res;}, json: body => {response = body;}};
    await routes.get('/:id/volumes/generate')({params: {id: 'n'}, body: {scope, slimResponse: true}, get: () => undefined},
      res, error => {throw error;});
    assert.equal(response.success, true);
    assert.equal(response.data.slimmed, true);
    assert.deepEqual(response.data.volumes, []);
    await assertPartialSync(f, response.data);
  });
}
