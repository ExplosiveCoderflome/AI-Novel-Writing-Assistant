const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const Sqlite = require("better-sqlite3");
const { fullSchemaSql } = require("../production/persistence/sqliteFixture.cjs");

const database = join(mkdtempSync(join(tmpdir(), "issue-415-volume-")), "isolated.sqlite");
const sqlite = new Sqlite(database);
sqlite.exec(fullSchemaSql());
sqlite.close();
process.env.DATABASE_URL = `file:${database}`;
process.env.AI_NOVEL_DATABASE_MODE = "sqlite";

const { prisma } = require("../../dist/db/prisma");
const { seedBookWithVolumes } = require("./issue415VolumeFixture.cjs");
const { NovelVolumeService } = require("../../dist/services/novel/volume/NovelVolumeService");
const { DefaultNovelApplicationServices } = require("../../dist/services/novel/application/NovelApplicationServices");
const { ManualChapterStore } = require("../../dist/services/novel/chapterEditor/persistence/ManualChapterStore");
const { registerNovelVolumeRoutes } = require("../../dist/modules/novel/planning/http/novelVolumeRoutes");
const { volumeSyncSchema } = require("../../dist/modules/novel/http/novelHttpSchemas");
const { buildVolumeSyncPlan, buildVolumeDiff } = require("../../dist/services/novel/volume/volumePlanChangeDetection");
const generation = require("../../dist/services/novel/volume/volumeGenerationOrchestrator");
const {
  buildVolumeSyncPreview, syncConfirmationSignature, reconcileSyncConfirmation,
} = require("../../../client/src/pages/novels/volumePlan.utils.ts");

test.beforeEach((t) => t.mock.method(NovelVolumeService.prototype, "syncPayoffLedger", () => {}));
test.after(() => prisma.$disconnect());

const service = new NovelVolumeService();
const readChapter = (id) => prisma.chapter.findUniqueOrThrow({ where: { id } });
const readNovel = (id) => prisma.novel.findUniqueOrThrow({ where: { id } });
const stored = (id) => service.getVolumes(id, { hydrateCanonical: false });
const savePlan = (id, volumes) => service.updateVolumes(id, { volumes, syncToChapterExecution: false });
const conflict = (error) => error.statusCode === 409;

// Exercise both requests made when the generation route returns a slim response.
async function request(id, body) {
  let handler;
  let response;
  const router = {
    get(url, ...handlers) { if (!body && url === "/:id/volumes") handler = handlers.at(-1); },
    post(url, ...handlers) { if (body && url === "/:id/volumes/generate") handler = handlers.at(-1); },
    put() {}, patch() {}, delete() {},
  };
  registerNovelVolumeRoutes({ router, novelService: new DefaultNovelApplicationServices() });
  const req = { params: { id }, body, get: () => "application/json" };
  await handler(req, { status() { return this; }, json(result) { response = result; } }, (error) => { throw error; });
  assert.equal(response.success, true);
  return response.data;
}

async function generate(t, novelId, volumeId, patch, afterSave) {
  t.mock.method(generation, "generateVolumePlanDocument", async ({ workspace, options }) => {
    const document = structuredClone(workspace);
    await patch(document.volumes[0].chapters);
    await options.onIntermediateDocument({ document, scope: "chapter_list", isFinal: true });
    await afterSave?.();
    return document;
  });
  await request(novelId, { slimResponse: true, scope: "chapter_list", generationMode: "full_volume", targetVolumeId: volumeId });
}

test("opening a legacy book repeatedly leaves its outlines and version history untouched", async () => {
  const novel = await prisma.novel.create({ data: { title: "旧版作品", outline: "保留作者大纲" } });
  await prisma.chapter.create({ data: { novelId: novel.id, order: 1, title: "原始章节", content: "作者正文" } });
  const first = await request(novel.id);
  assert.ok(first.volumes.length);
  const second = await request(novel.id);
  assert.equal(first.volumes[0].id, second.volumes[0].id);
  assert.equal(first.volumes[0].chapters[0].id, second.volumes[0].chapters[0].id);
  assert.deepEqual(await service.listVolumeVersions(novel.id), []);
  assert.equal(await prisma.volumePlan.count({ where: { novelId: novel.id } }), 0);
  assert.deepEqual(await readNovel(novel.id), novel);
  await savePlan(novel.id, first.volumes);
  assert.equal((await stored(novel.id)).volumes[0].id, first.volumes[0].id);
});

for (const ai of [false, true]) {
  test(`X1 preserves a planning-only title across GET, with generation = ${ai}`, async (t) => {
    const { novel, chapters, volumeId } = await seedBookWithVolumes("title-" + ai);
    const save = async () => {
      const { volumes } = await stored(novel.id);
      volumes[0].chapters[1].title = "只保存到细纲的章名";
      await savePlan(novel.id, volumes);
    };
    if (ai) {
      await generate(t, novel.id, volumeId, (plans) => { plans[1].summary = "新摘要"; }, save);
      assert.equal((await readChapter(chapters[1].id)).expectation, "新摘要");
    } else {
      await save();
    }
    assert.equal((await readChapter(chapters[1].id)).title, chapters[1].title);
    const before = await stored(novel.id);
    assert.equal((await request(novel.id)).volumes[0].chapters[1].title, "只保存到细纲的章名");
    assert.equal((await stored(novel.id)).volumes[0].chapters[1].title, before.volumes[0].chapters[1].title);
    const edited = await prisma.chapter.update({ where: { id: chapters[1].id }, data: { content: "只写正文" } });
    await service.mirrorChapterIntoWorkspace(novel.id, edited);
    assert.equal((await stored(novel.id)).volumes[0].chapters[1].title, "只保存到细纲的章名");
    await prisma.chapter.update({ where: { id: chapters[1].id }, data: { title: "后来修改的章名" } });
    assert.equal((await request(novel.id)).volumes[0].chapters[1].title, "后来修改的章名");
    assert.equal((await stored(novel.id)).volumes[0].chapters[1].title, "只保存到细纲的章名");
  });
}

test("activating a draft preserves its own unsynced plan even when it reuses the same plan IDs", async () => {
  const { novel, version, chapters } = await seedBookWithVolumes("versions");
  const { volumes } = await stored(novel.id);
  volumes[0].chapters[1].title = "草稿中的章名";
  const draft = await service.createVolumeDraft(novel.id, { volumes });
  await service.activateVolumeVersion(novel.id, draft.id);
  assert.equal((await request(novel.id)).volumes[0].chapters[1].title, "草稿中的章名");
  assert.equal((await readChapter(chapters[1].id)).title, chapters[1].title);
  await service.activateVolumeVersion(novel.id, version.id);
  assert.equal((await request(novel.id)).volumes[0].chapters[1].title, chapters[1].title);
});

for (const identical of [false, true]) {
  test(`X2 never links a late chapter on reopen, identical metadata = ${identical}`, async (t) => {
    const { novel, volumeId } = await seedBookWithVolumes("new-chapter-" + identical);
    let added;
    await generate(t, novel.id, volumeId, (plans) => {
      plans.push({ id: "ai-four-" + identical, volumeId, chapterOrder: 4, title: "规划标题", summary: "规划概要", payoffRefs: [] });
    }, async () => {
      added = await new ManualChapterStore().createChapter(novel.id, {
        order: 4, title: identical ? "规划标题" : "独立章名", expectation: "规划概要", content: "独立正文",
      });
    });
    for (const doc of [await request(novel.id), await stored(novel.id)]) {
      const plan = doc.volumes[0].chapters.find((chapter) => chapter.chapterOrder === 4);
      assert.equal(plan.title, "规划标题");
      assert.ok(!plan.chapterId);
    }
    assert.equal((await readChapter(added.id)).content, "独立正文");
  });
}

for (const during of [false, true]) {
  test(`X3 protects a restored outline, restore during generation = ${during}`, async (t) => {
    const { novel, chapters, volumeId } = await seedBookWithVolumes("outline-" + during);
    const app = new DefaultNovelApplicationServices();
    const snapshot = await app.createNovelSnapshot(novel.id, "manual", "before-generation");
    await prisma.novel.update({ where: { id: novel.id }, data: { outline: "稍后的版本" } });
    async function restore() {
      await app.restoreFromSnapshot(novel.id, snapshot.id, {});
      assert.equal((await readNovel(novel.id)).outline, novel.outline);
    }
    if (!during) await restore();
    await generate(t, novel.id, volumeId, async (plans) => {
      plans[1].targetWordCount = 3400;
      if (during) await restore();
    });
    assert.equal((await readChapter(chapters[1].id)).targetWordCount, 3400);
    const row = await readNovel(novel.id);
    assert.equal(row.outline, novel.outline);
    assert.equal(row.structuredOutline, novel.structuredOutline);
  });
}

test("updating derived outlines preserves the individually customized field", async () => {
  const { novel } = await seedBookWithVolumes("independent");
  const initial = await stored(novel.id);
  await prisma.novel.update({ where: { id: novel.id }, data: { structuredOutline: initial.derivedStructuredOutline } });
  initial.volumes[0].title = "新卷名";
  const result = await savePlan(novel.id, initial.volumes);
  const row = await readNovel(novel.id);
  assert.equal(row.outline, novel.outline);
  assert.equal(row.structuredOutline, result.derivedStructuredOutline);
  assert.ok(row.structuredOutline.includes("新卷名"));
});

test("X4 rejects incomplete, duplicated and stale confirmations even on direct service calls", async () => {
  const { novel, chapters } = await seedBookWithVolumes("deletion");
  const { volumes } = await request(novel.id);
  volumes[0].chapters.splice(1, 1);
  volumes[0].chapters[1].chapterOrder = 2;
  const input = { volumes, preserveContent: true, applyDeletes: true };
  const [target] = buildVolumeSyncPreview(volumes, chapters, input).destructiveTargets;
  assert.equal(target.chapterId, chapters[1].id);
  assert.equal(target.expectedHasContent, false);
  const sync = (confirmedDestructiveTargets) => service.syncVolumeChapters(novel.id, { ...input, confirmedDestructiveTargets });
  for (const key of ["expectedOrder", "expectedContentHash", "expectedHasContent"]) {
    const incomplete = { ...target, [key]: undefined };
    assert.equal(volumeSyncSchema.safeParse({ ...input, confirmedDestructiveTargets: [incomplete] }).success, false);
    await assert.rejects(sync([incomplete]), conflict);
  }
  await assert.rejects(sync([target, target]), conflict);
  await new ManualChapterStore().updateChapter(novel.id, target.chapterId, { content: "确认后写的正文" });
  await assert.rejects(sync([target]), conflict);
  assert.equal((await readChapter(target.chapterId)).content, "确认后写的正文");
});

for (const sameField of ["title", "mixed", "unrelated"]) {
  test(`X5 concurrent edits survive ordinary sync, same field = ${sameField}`, async () => {
    const { novel, chapters } = await seedBookWithVolumes("sync-" + sameField);
    const { volumes } = await request(novel.id);
    const id = chapters[1].id;
    const plan = volumes[0].chapters[1];
    if (sameField !== "title") plan.summary = "本轮新摘要";
    if (sameField !== "unrelated") plan.title = "规划标题";
    const original = prisma.chapter.findMany;
    let injected = false;
    prisma.chapter.findMany = async (args) => {
      const rows = await original.call(prisma.chapter, args);
      if (!injected && args.select?.humanEditedAt && args.select?.generationState && args.select?.expectation) {
        injected = true;
        await new ManualChapterStore().updateChapter(novel.id, id, { title: "刚保存的标题", targetWordCount: 3001 });
      }
      return rows;
    };
    try {
      const result = await service.syncVolumeChapters(novel.id, { volumes, preserveContent: true, applyDeletes: false });
      assert.equal(injected, true);
      assert.equal(result.updateCount, sameField === "title" ? 0 : 1);
      if (sameField !== "unrelated") assert.ok(result.warnings.some((message) => message.includes("标题")));
      const chapter = await readChapter(id);
      const saved = (await stored(novel.id)).volumes[0].chapters[1];
      const expected = ["刚保存的标题", 3001, sameField === "title" ? chapters[1].expectation : "本轮新摘要"];
      assert.deepEqual([chapter.title, chapter.targetWordCount, chapter.expectation], expected);
      assert.deepEqual([saved.title, saved.targetWordCount, saved.summary], expected);
    } finally {
      prisma.chapter.findMany = original;
    }
  });
}

test("X6 preview, plan and execution agree on which chapter loses prose", async () => {
  const { novel, chapters } = await seedBookWithVolumes("preview");
  const { volumes } = await request(novel.id);
  const previous = structuredClone(volumes);
  Object.assign(volumes[0].chapters[0], {
    exclusiveEvent: "仅在本章发生", endingState: "关门", nextChapterEntryState: "次日清晨", purpose: "交代起因",
  });
  assert.deepEqual(buildVolumeDiff(previous, volumes, {
    id: "preview", novelId: novel.id, version: 2, status: "draft",
  }).affectedChapterOrders, [1]);
  volumes[0].chapters[2].summary = "只同步第三章摘要";
  const input = { volumes, preserveContent: false, applyDeletes: false };
  const preview = buildVolumeSyncPreview(volumes, chapters, input);
  const server = buildVolumeSyncPlan(volumes, chapters, input).preview;
  assert.deepEqual(preview.items.map((item) => item.changedFields), server.items.map((item) => item.changedFields));
  assert.deepEqual(preview.destructiveTargets.map((target) => target.chapterId), [chapters[2].id]);
  const payload = volumeSyncSchema.parse({ ...input, confirmedDestructiveTargets: preview.destructiveTargets });
  const result = await service.syncVolumeChapters(novel.id, payload);
  assert.equal(result.clearContentCount, 1);
  assert.equal((await readChapter(chapters[0].id)).content, chapters[0].content);
  assert.equal((await readChapter(chapters[2].id)).content, "");
});

test("X7 a refresh, changed options or another book cannot reuse a previous destructive confirmation", async () => {
  const { novel, chapters } = await seedBookWithVolumes("refresh");
  const { volumes } = await request(novel.id);
  volumes[0].chapters.splice(1, 1);
  volumes[0].chapters[1].chapterOrder = 2;
  const input = { volumes, preserveContent: true, applyDeletes: true };
  const { destructiveTargets: targets } = buildVolumeSyncPreview(volumes, chapters, input);
  const signature = syncConfirmationSignature(novel.id, input, targets);
  const confirmed = { signature, targets: structuredClone(targets) };
  assert.equal(reconcileSyncConfirmation(confirmed, signature), confirmed);
  const added = await new ManualChapterStore().createChapter(novel.id, { order: 4, title: "新增章节", content: "新增正文" });
  const refreshed = (await new DefaultNovelApplicationServices().getNovelById(novel.id)).chapters;
  const changed = buildVolumeSyncPreview(volumes, refreshed, input).destructiveTargets;
  assert.equal(changed.length, 2);
  for (const next of [
    syncConfirmationSignature(novel.id, input, changed),
    syncConfirmationSignature(novel.id, { ...input, preserveContent: false }, targets),
    syncConfirmationSignature("different-book", input, targets),
    syncConfirmationSignature(novel.id, input, []),
  ]) {
    const invalidated = reconcileSyncConfirmation(confirmed, next);
    assert.ok(invalidated === null || invalidated === "stale");
    assert.equal(reconcileSyncConfirmation(invalidated, signature), invalidated);
  }
  await assert.rejects(service.syncVolumeChapters(novel.id, {
    ...input, confirmedDestructiveTargets: confirmed.targets,
  }), conflict);
  assert.equal((await readChapter(added.id)).content, "新增正文");
});
