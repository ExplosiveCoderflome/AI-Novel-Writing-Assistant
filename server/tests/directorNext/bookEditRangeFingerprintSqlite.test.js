const assert = require("node:assert/strict");
const { mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const test = require("node:test");
const Sqlite = require("better-sqlite3");
const { PrismaClient } = require("@prisma/client");
const { PrismaBetterSqlite3 } = require("@prisma/adapter-better-sqlite3");
const { fullSchemaSql } = require("../production/persistence/sqliteFixture.cjs");
const {
  applyOutlineStructureAndRangeOps,
  fingerprintOutlineChapterReplacement,
  fingerprintOutlineRange,
  formatOutlineRangeBeforeSummary,
} = require("../../dist/app/director/bookEditAgent/executors/outlineRangeExecutor");
const { buildVolumeWorkspaceDocument } = require("../../dist/services/novel/volume/volumeWorkspaceDocument");
const { persistActiveVolumeWorkspace } = require("../../dist/services/novel/volume/volumeWorkspacePersistence");
const { readPageContractSync } = require("../../dist/services/novel/volume/pageContract");

async function fixture(t) {
  const file = join(mkdtempSync(join(tmpdir(), "book-edit-range-")), "isolated.sqlite");
  const sqlite = new Sqlite(file);
  sqlite.exec(fullSchemaSql());
  sqlite.close();
  const db = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: `file:${file}` }) });
  t.after(() => db.$disconnect());
  await db.novel.create({ data: { id: "novel", title: "测试书" } });
  const chapters = [1, 2].map(chapterOrder => ({
    id: `plan${chapterOrder}`, chapterId: `chapter${chapterOrder}`, volumeId: "volume", chapterOrder,
    title: `第${chapterOrder}章`, summary: "走进邮局", purpose: "找到编号",
    taskSheet: "问清编号", mustAvoid: "不提前说出寄件人", sceneCards: "旧场景资料", payoffRefs: [],
  }));
  for (const chapter of chapters) {
    await db.chapter.create({ data: { id: chapter.chapterId, novelId: "novel", order: chapter.chapterOrder,
      title: chapter.title, content: "", taskSheet: chapter.taskSheet, sceneCards: chapter.sceneCards } });
  }
  const workspace = buildVolumeWorkspaceDocument({ novelId: "novel", activeVersionId: "version", source: "volume",
    volumes: [{ id: "volume", novelId: "novel", sortOrder: 1, title: "卷", status: "active", openPayoffs: [], chapters }] });
  await db.volumePlanVersion.create({ data: { id: "version", novelId: "novel", version: 1, status: "active",
    contentJson: JSON.stringify(workspace) } });
  await db.$transaction(tx => persistActiveVolumeWorkspace(tx, "novel", workspace, "version"));
  const current = workspace.volumes[0].chapters[0];
  const operation = {
    id: "operation", targetType: "outline_range_replan", volumeId: "volume", volumeOrder: 1,
    fromChapterOrder: 1, toChapterOrder: 1, reason: "调整第一章的线索",
    before: formatOutlineRangeBeforeSummary([current]),
    beforeFingerprint: fingerprintOutlineRange([{ planId: current.id, chapterOrder: current.chapterOrder, fields: current }]),
    chapters: [{ title: current.title, summary: "从药铺取得新线索" }],
  };
  return { db, operation, current };
}

test("range replan rejects newer planning text even when the chapter name is identical", async t => {
  const { db, operation } = await fixture(t);
  await db.volumeChapterPlan.update({ where: { id: "plan1" }, data: { taskSheet: "作者刚保存的新任务" } });
  const persistedBefore = await db.volumePlanVersion.findUnique({ where: { id: "version" } });
  await assert.rejects(db.$transaction(tx => applyOutlineStructureAndRangeOps("novel", [], [operation], tx)),
    error => error.statusCode === 409);
  const plan = await db.volumeChapterPlan.findUnique({ where: { id: "plan1" } });
  assert.equal(plan.taskSheet, "作者刚保存的新任务");
  assert.equal((await db.volumePlanVersion.findUnique({ where: { id: "version" } })).contentJson, persistedBefore.contentJson);
});

test("old plan proposals need a new preview, and a current preview marks only changed prepared pages stale", async t => {
  const { db, operation } = await fixture(t);
  await assert.rejects(db.$transaction(tx => applyOutlineStructureAndRangeOps("novel", [], [
    { ...operation, beforeFingerprint: undefined },
  ], tx)), error => error.statusCode === 409);
  await db.$transaction(tx => applyOutlineStructureAndRangeOps("novel", [], [operation], tx));
  assert.equal((await db.volumeChapterPlan.findUnique({ where: { id: "plan1" } })).summary, "从药铺取得新线索");
  assert.equal((await readPageContractSync(db, "novel", "chapter1")).status, "stale");
  assert.equal(await readPageContractSync(db, "novel", "chapter2"), null);
  assert.equal((await db.chapter.findUnique({ where: { id: "chapter1" } })).sceneCards, "旧场景资料");
});

test("same-length replan preserves other fields and chapters edited independently of the version snapshot", async t => {
  const { db, operation } = await fixture(t);
  await db.volumeChapterPlan.update({ where: { id: "plan1" }, data: { sceneCards: "角色影响页刚改的场景" } });
  await db.volumeChapterPlan.update({ where: { id: "plan2" }, data: { summary: "角色影响页刚改的后章摘要" } });
  await db.$transaction(tx => applyOutlineStructureAndRangeOps("novel", [], [operation], tx));
  const first = await db.volumeChapterPlan.findUnique({ where: { id: "plan1" } });
  assert.equal(first.summary, "从药铺取得新线索");
  assert.equal(first.sceneCards, "角色影响页刚改的场景");
  assert.equal((await db.volumeChapterPlan.findUnique({ where: { id: "plan2" } })).summary, "角色影响页刚改的后章摘要");
});

test("changing the number of chapters cannot replace a chapter whose scenes were edited since preview", async t => {
  const { db, operation, current } = await fixture(t);
  const row = await db.volumeChapterPlan.findUnique({ where: { id: current.id } });
  const replacement = {
    ...operation,
    chapters: [...operation.chapters, { title: "额外一章", summary: "重新安排线索" }],
    beforeFingerprint: fingerprintOutlineRange([{
      planId: current.id, chapterOrder: current.chapterOrder, fields: current,
      replacementFingerprint: fingerprintOutlineChapterReplacement(current, row),
    }], true),
  };
  const edited = await db.volumeChapterPlan.update({ where: { id: current.id }, data: {
    sceneCards: "刚准备的新场景", updatedAt: row.updatedAt,
  } });
  await db.volumeChapterPlan.update({ where: { id: "plan2" }, data: { summary: "保留章已单独修改" } });
  await db.volumePlan.update({ where: { id: "volume" }, data: { summary: "第一卷已单独修改" } });
  await assert.rejects(db.$transaction(tx => applyOutlineStructureAndRangeOps("novel", [], [replacement], tx)),
    error => error.statusCode === 409);
  assert.equal((await db.volumeChapterPlan.findUnique({ where: { id: current.id } })).sceneCards, "刚准备的新场景");
  assert.equal(await db.volumeChapterPlan.count(), 2);
  const refreshed = {
    ...replacement,
    beforeFingerprint: fingerprintOutlineRange([{
      planId: current.id, chapterOrder: current.chapterOrder, fields: current,
      replacementFingerprint: fingerprintOutlineChapterReplacement(current, edited),
    }], true),
  };
  await db.$transaction(tx => applyOutlineStructureAndRangeOps("novel", [], [refreshed], tx));
  assert.equal(await db.volumeChapterPlan.count(), 3);
  const retained = await db.volumeChapterPlan.findUnique({ where: { id: "plan2" } });
  assert.equal(retained.chapterOrder, 3);
  assert.equal(retained.summary, "保留章已单独修改");
  assert.equal((await db.volumePlan.findUnique({ where: { id: "volume" } })).summary, "第一卷已单独修改");
});
