const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const { initializeTemporarySqliteDatabase } = require("../testInfrastructure/tempSqliteDatabase.cjs");
const express = require("express");

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "v2-tension-curve-"));

process.env.DB_PROVIDER = "sqlite";
process.env.AI_NOVEL_APP_DATA_DIR = tempDir;
process.env.DATABASE_URL = initializeTemporarySqliteDatabase(tempDir, "test.db", { autoCleanup: true });
process.env.NODE_ENV = "test";
process.env.AI_NOVEL_RUNTIME = "desktop";
delete process.env.AI_NOVEL_ACCESS_TOKEN;

const { prisma } = require("../../dist/db/prisma");
const { errorHandler } = require("../../dist/middleware/errorHandler");
const { volumeTensionCurveRouter } = require("../../dist/app/director/volumeTensionCurve");
const { readDirectorWorkspace, readDirectorWorkspaceStatus } = require("../../dist/app/director/workspace");
const { buildVolumeWorkspaceDocument } = require("../../dist/services/novel/volume/volumeWorkspaceDocument");
const { persistActiveVolumeWorkspace } = require("../../dist/services/novel/volume/volumeWorkspacePersistence");
const {
  buildTensionCurveReviewItems,
  decideConflictLevelUpdate,
  patchVolumeTensionContent,
  readSceneReaderExperience,
} = require("../../dist/app/director/volumeTensionCurve");

const sceneContract = JSON.stringify({
  readerExperience: { rewardLevel: "major", readerQuestion: "他能不能保住这批灵谷？" },
});

test("conflict decisions keep nulls, require a same-value handoff, and block written prose", () => {
  assert.deepEqual(decideConflictLevelUpdate({
    existing: { conflictLevel: null, conflictLevelSource: null },
    incoming: { conflictLevel: null, conflictLevelSource: null },
    hasWrittenProse: false,
  }), { kind: "unchanged" });
  assert.deepEqual(decideConflictLevelUpdate({
    existing: { conflictLevel: 40, conflictLevelSource: "ai" },
    incoming: { conflictLevel: null, conflictLevelSource: null },
    hasWrittenProse: false,
  }), { kind: "update", conflictLevel: null, conflictLevelSource: null });
  assert.deepEqual(decideConflictLevelUpdate({
    existing: { conflictLevel: 40, conflictLevelSource: "ai" },
    incoming: { conflictLevel: 72, conflictLevelSource: "user" },
    hasWrittenProse: false,
  }), { kind: "update", conflictLevel: 72, conflictLevelSource: "user" });
  assert.deepEqual(decideConflictLevelUpdate({
    existing: { conflictLevel: 55, conflictLevelSource: "user" },
    incoming: { conflictLevel: 55, conflictLevelSource: "ai" },
    hasWrittenProse: false,
  }), { kind: "update", conflictLevel: 55, conflictLevelSource: "ai" });
  assert.equal(decideConflictLevelUpdate({
    existing: { conflictLevel: 55, conflictLevelSource: "user" },
    incoming: { conflictLevel: 10, conflictLevelSource: "ai" },
    hasWrittenProse: false,
  }).code, "release_mismatch");
  assert.equal(decideConflictLevelUpdate({
    existing: { conflictLevel: 20, conflictLevelSource: "ai" },
    incoming: { conflictLevel: 80, conflictLevelSource: "user" },
    hasWrittenProse: true,
  }).code, "written_chapter");
  assert.equal(decideConflictLevelUpdate({
    existing: { conflictLevel: 40, conflictLevelSource: "ai" },
    incoming: { conflictLevel: 72, conflictLevelSource: "ai" },
    hasWrittenProse: false,
  }).code, "release_mismatch");
  assert.deepEqual(decideConflictLevelUpdate({
    existing: { conflictLevel: 55, conflictLevelSource: "user" },
    incoming: { conflictLevel: 55, conflictLevelSource: "ai" },
    hasWrittenProse: false,
  }), { kind: "update", conflictLevel: 55, conflictLevelSource: "ai" });
  assert.equal(decideConflictLevelUpdate({
    existing: { conflictLevel: 55, conflictLevelSource: "user" },
    incoming: { conflictLevel: null, conflictLevelSource: null },
    hasWrittenProse: false,
  }).code, "release_mismatch");
  assert.equal(decideConflictLevelUpdate({
    existing: { conflictLevel: 55, conflictLevelSource: "user" },
    incoming: { conflictLevel: 55, conflictLevelSource: null },
    hasWrittenProse: false,
  }).code, "release_mismatch");
  assert.deepEqual(decideConflictLevelUpdate({
    existing: { conflictLevel: 55, conflictLevelSource: "user" },
    incoming: { conflictLevel: 70, conflictLevelSource: "user" },
    hasWrittenProse: false,
  }), { kind: "update", conflictLevel: 70, conflictLevelSource: "user" });
  assert.deepEqual(readSceneReaderExperience(sceneContract), {
    present: true,
    rewardLevel: "major",
  });
  assert.equal(readSceneReaderExperience("不是合同").present, false);
});

test("review items list changed unwritten outlines and later reader-experience contracts only", () => {
  const items = buildTensionCurveReviewItems([
    { id: "p1", chapterId: "c1", chapterOrder: 1, title: "已写", sceneCards: sceneContract, hasWrittenProse: true, changed: false },
    { id: "p2", chapterId: "c2", chapterOrder: 2, title: "未写章纲", sceneCards: null, hasWrittenProse: false, changed: true },
    { id: "p3", chapterId: "c3", chapterOrder: 3, title: "无合同", sceneCards: null, hasWrittenProse: false, changed: false },
    { id: "p4", chapterId: "c4", chapterOrder: 4, title: "有合同", sceneCards: sceneContract, hasWrittenProse: false, changed: false },
  ]);
  assert.deepEqual(items.map((item) => [item.kind, item.chapterOrder]), [
    ["chapter_outline", 2],
    ["reader_experience_contract", 4],
  ]);
  assert.equal(items[1].rewardLevel, "major");
});

async function seedCurveBook() {
  const novel = await prisma.novel.create({ data: { title: "张力曲线样书" } });
  const chapters = await Promise.all([1, 2, 3, 4, 5].map((order) => prisma.chapter.create({
    data: {
      novelId: novel.id,
      order,
      title: `第${order}章`,
      content: order === 1 ? "第一章已经写好的正文。" : order === 3 ? "   \n\t" : "",
      expectation: `第${order}章摘要`,
    },
  })));
  const volumeId = "vol-curve";
  const otherVolumeId = "vol-other";
  const plans = [
    { id: "plan-1", chapterId: chapters[0].id, chapterOrder: 1, conflictLevel: 20, conflictLevelSource: "ai", revealLevel: 15, taskSheet: "已写任务", summary: "已写章纲" },
    { id: "plan-2", chapterId: chapters[1].id, chapterOrder: 2, conflictLevel: 40, conflictLevelSource: "ai", revealLevel: 30, taskSheet: "未写任务", summary: "未写章纲" },
    { id: "plan-3", chapterId: chapters[2].id, chapterOrder: 3, conflictLevel: null, conflictLevelSource: null, revealLevel: null, taskSheet: "空白正文任务", summary: "空白不算正文" },
    { id: "plan-4", chapterId: chapters[3].id, chapterOrder: 4, conflictLevel: 55, conflictLevelSource: "user", revealLevel: 45, taskSheet: "合同任务", summary: "有读者体验", sceneCards: sceneContract },
    { id: "plan-5", chapterId: chapters[4].id, chapterOrder: 5, conflictLevel: null, conflictLevelSource: null, revealLevel: null, taskSheet: "后续任务", summary: "后续未写" },
  ].map((plan) => ({
    volumeId,
    title: `第${plan.chapterOrder}章`,
    payoffRefs: [],
    ...plan,
  }));
  const doc = buildVolumeWorkspaceDocument({
    novelId: novel.id,
    volumes: [
      { id: volumeId, novelId: novel.id, sortOrder: 1, title: "第一卷", summary: "卷摘要", openPayoffs: [], status: "active", chapters: plans },
      { id: otherVolumeId, novelId: novel.id, sortOrder: 2, title: "第二卷", summary: "另一卷", openPayoffs: [], status: "active", chapters: [
        { id: "plan-other", volumeId: otherVolumeId, chapterOrder: 9, title: "另一卷章节", summary: "不属于第一卷", payoffRefs: [], conflictLevel: 10, conflictLevelSource: "ai" },
      ] },
    ],
  });
  const version = await prisma.volumePlanVersion.create({
    data: { novelId: novel.id, version: 1, status: "active", contentJson: "{}" },
  });
  const synced = { ...doc, activeVersionId: version.id };
  await prisma.volumePlanVersion.update({ where: { id: version.id }, data: { contentJson: JSON.stringify(synced) } });
  await prisma.$transaction(async (tx) => {
    await persistActiveVolumeWorkspace(tx, novel.id, synced, version.id);
  });
  return { novel, chapters, volumeId, otherVolumeId, versionId: version.id };
}

function createApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/director-next", volumeTensionCurveRouter());
  app.use(errorHandler);
  return app;
}

async function putCurve(baseUrl, novelId, volumeId, body) {
  const plans = await prisma.volumeChapterPlan.findMany({
    where: { id: { in: body.changes.map((change) => change.chapterPlanId) } },
    select: { id: true, chapterOrder: true, conflictLevel: true, conflictLevelSource: true },
  });
  const changes = body.changes.map((change) => ({
    expected: plans.find((plan) => plan.id === change.chapterPlanId),
    ...change,
  }));
  const response = await fetch(`${baseUrl}/api/director-next/novels/${novelId}/volumes/${volumeId}/tension-curve`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ changes }),
  });
  const payload = await response.json();
  return { status: response.status, payload };
}

test("V2 tension curve save anchors, releases, preserves nulls, and refreshes planning", async () => {
  const seeded = await seedCurveBook();
  const app = createApp();
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  try {
    const before = await readDirectorWorkspaceStatus(seeded.novel.id);
    const invalid = await putCurve(baseUrl, seeded.novel.id, seeded.volumeId, {
      changes: [{ chapterPlanId: "plan-2", conflictLevel: 140, conflictLevelSource: "user" }],
    });
    assert.equal(invalid.status, 400);
    assert.equal(invalid.payload.code, "VALIDATION_ERROR");

    const mismatch = await putCurve(baseUrl, seeded.novel.id, seeded.volumeId, {
      changes: [{ chapterPlanId: "plan-other", conflictLevel: 80, conflictLevelSource: "user" }],
    });
    assert.equal(mismatch.status, 400);
    assert.equal(mismatch.payload.code, "TENSION_CURVE_CHAPTER_NOT_IN_VOLUME");
    assert.equal(mismatch.payload.uiMessage.key, "errors:tensionCurveChapterMismatch");

    const blocked = await putCurve(baseUrl, seeded.novel.id, seeded.volumeId, {
      changes: [
        { chapterPlanId: "plan-1", conflictLevel: 90, conflictLevelSource: "user" },
        { chapterPlanId: "plan-2", conflictLevel: 70, conflictLevelSource: "user" },
      ],
    });
    assert.equal(blocked.status, 409);
    assert.equal(blocked.payload.code, "TENSION_CURVE_WRITTEN_CHAPTER");
    assert.equal(blocked.payload.uiMessage.params.chapterOrder, 1);
    const untouched = await prisma.volumeChapterPlan.findUniqueOrThrow({ where: { id: "plan-2" } });
    assert.equal(untouched.conflictLevel, 40);
    assert.equal(untouched.conflictLevelSource, "ai");

    const stale = await putCurve(baseUrl, seeded.novel.id, seeded.volumeId, {
      changes: [
        { chapterPlanId: "plan-3", conflictLevel: 80, conflictLevelSource: "user" },
        { chapterPlanId: "plan-2", conflictLevel: 70, conflictLevelSource: "user",
          expected: { chapterOrder: 2, conflictLevel: 35, conflictLevelSource: "ai" } },
      ],
    });
    assert.equal(stale.status, 409);
    assert.equal(stale.payload.code, "TENSION_CURVE_CONFLICT");
    assert.equal((await prisma.volumeChapterPlan.findUniqueOrThrow({ where: { id: "plan-3" } })).conflictLevel, null);

    const releaseMismatch = await putCurve(baseUrl, seeded.novel.id, seeded.volumeId, {
      changes: [{ chapterPlanId: "plan-4", conflictLevel: 10, conflictLevelSource: "ai" }],
    });
    assert.equal(releaseMismatch.status, 400);
    assert.equal(releaseMismatch.payload.code, "TENSION_CURVE_RELEASE_MISMATCH");
    const stillAnchored = await prisma.volumeChapterPlan.findUniqueOrThrow({ where: { id: "plan-4" } });
    assert.equal(stillAnchored.conflictLevel, 55);
    assert.equal(stillAnchored.conflictLevelSource, "user");

    const saved = await putCurve(baseUrl, seeded.novel.id, seeded.volumeId, {
      changes: [
        { chapterPlanId: "plan-2", conflictLevel: 72, conflictLevelSource: "user" },
        { chapterPlanId: "plan-3", conflictLevel: null, conflictLevelSource: null },
        { chapterPlanId: "plan-4", conflictLevel: 55, conflictLevelSource: "ai" },
        { chapterPlanId: "plan-5", conflictLevel: null, conflictLevelSource: "user" },
      ],
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.payload));
    const byId = new Map(saved.payload.data.chapters.map((chapter) => [chapter.chapterPlanId, chapter]));
    assert.equal(byId.get("plan-2").conflictLevel, 72);
    assert.equal(byId.get("plan-2").conflictLevelSource, "user");
    assert.equal(byId.get("plan-2").revealLevel, 30);
    assert.equal(byId.has("plan-3"), false);
    assert.equal(byId.get("plan-4").conflictLevel, 55);
    assert.equal(byId.get("plan-4").conflictLevelSource, "ai");
    assert.equal(byId.get("plan-5").conflictLevel, null);
    assert.equal(byId.get("plan-5").conflictLevelSource, "user");
    assert.deepEqual(saved.payload.data.reviewItems.map((item) => [item.kind, item.chapterOrder]), [
      ["chapter_outline", 2],
      ["chapter_outline", 4],
      ["reader_experience_contract", 4],
      ["chapter_outline", 5],
    ]);
    assert.notEqual(saved.payload.data.planningRevision, before.planningRevision);

    const plan2 = await prisma.volumeChapterPlan.findUniqueOrThrow({ where: { id: "plan-2" } });
    const plan3 = await prisma.volumeChapterPlan.findUniqueOrThrow({ where: { id: "plan-3" } });
    const plan5 = await prisma.volumeChapterPlan.findUniqueOrThrow({ where: { id: "plan-5" } });
    const prose = await prisma.chapter.findUniqueOrThrow({ where: { id: seeded.chapters[0].id } });
    assert.equal(plan2.taskSheet, "未写任务");
    assert.equal(plan2.revealLevel, 30);
    assert.equal(plan2.summary, "未写章纲");
    assert.equal(plan3.conflictLevel, null);
    assert.equal(plan3.conflictLevelSource, null);
    assert.equal(plan5.conflictLevel, null);
    assert.equal(plan5.conflictLevelSource, "user");
    assert.equal(prose.content, "第一章已经写好的正文。");

    const version = await prisma.volumePlanVersion.findUniqueOrThrow({ where: { id: seeded.versionId } });
    const document = JSON.parse(version.contentJson);
    const savedPlan = document.volumes[0].chapters.find((chapter) => chapter.id === "plan-2");
    assert.equal(savedPlan.conflictLevel, 72);
    assert.equal(savedPlan.conflictLevelSource, "user");
    assert.equal(savedPlan.revealLevel, 30);
    assert.equal(savedPlan.summary, "未写章纲");
    const patched = JSON.parse(patchVolumeTensionContent(JSON.stringify({
      volumes: [{ chapters: [{ id: "plan-2", summary: "保持", conflictLevel: 1, revealLevel: 9 }] }],
      derivedStructuredOutline: JSON.stringify({ volumes: [{ chapters: [{ order: 2, summary: "保持", conflict_level: 1 }] }] }),
    }), [{ chapterPlanId: "plan-2", chapterOrder: 2, conflictLevel: null, conflictLevelSource: null }]));
    assert.equal(patched.volumes[0].chapters[0].conflictLevel, null);
    assert.equal(patched.volumes[0].chapters[0].summary, "保持");
    assert.equal(patched.volumes[0].chapters[0].revealLevel, 9);

    const workspace = await readDirectorWorkspace(seeded.novel.id);
    const visible = workspace.planning.volumes[0].chapters.find((chapter) => chapter.id === "plan-2");
    assert.equal(visible.conflictLevel, 72);
    assert.equal(visible.conflictLevelSource, "user");
    const after = await readDirectorWorkspaceStatus(seeded.novel.id);
    assert.equal(after.planningRevision, saved.payload.data.planningRevision);

    const clearAnchor = await putCurve(baseUrl, seeded.novel.id, seeded.volumeId, {
      changes: [{ chapterPlanId: "plan-2", conflictLevel: null, conflictLevelSource: null }],
    });
    assert.equal(clearAnchor.status, 400);
    assert.equal(clearAnchor.payload.code, "TENSION_CURVE_RELEASE_MISMATCH");
    const pinned = await prisma.volumeChapterPlan.findUniqueOrThrow({ where: { id: "plan-2" } });
    assert.equal(pinned.conflictLevel, 72);
    assert.equal(pinned.conflictLevelSource, "user");

    const draggedRelease = await putCurve(baseUrl, seeded.novel.id, seeded.volumeId, {
      changes: [{ chapterPlanId: "plan-2", conflictLevel: 90, conflictLevelSource: "ai" }],
    });
    assert.equal(draggedRelease.status, 400);
    assert.equal(draggedRelease.payload.code, "TENSION_CURVE_RELEASE_MISMATCH");

    const beatPin = await putCurve(baseUrl, seeded.novel.id, seeded.volumeId, {
      changes: [
        { chapterPlanId: "plan-3", conflictLevel: 15, conflictLevelSource: "user" },
        { chapterPlanId: "plan-5", conflictLevel: 25, conflictLevelSource: "user" },
      ],
    });
    assert.equal(beatPin.status, 200, JSON.stringify(beatPin.payload));

    const singleRelease = await putCurve(baseUrl, seeded.novel.id, seeded.volumeId, {
      changes: [{ chapterPlanId: "plan-2", conflictLevel: 72, conflictLevelSource: "ai" }],
    });
    assert.equal(singleRelease.status, 200, JSON.stringify(singleRelease.payload));
    assert.equal(singleRelease.payload.data.chapters.find((chapter) => chapter.chapterPlanId === "plan-2").conflictLevelSource, "ai");
    assert.equal(singleRelease.payload.data.chapters.find((chapter) => chapter.chapterPlanId === "plan-2").conflictLevel, 72);

    const beatRelease = await putCurve(baseUrl, seeded.novel.id, seeded.volumeId, {
      changes: [{ chapterPlanId: "plan-3", conflictLevel: 15, conflictLevelSource: "ai" }],
    });
    assert.equal(beatRelease.status, 200, JSON.stringify(beatRelease.payload));
    assert.equal((await prisma.volumeChapterPlan.findUniqueOrThrow({ where: { id: "plan-3" } })).conflictLevelSource, "ai");
    assert.equal((await prisma.volumeChapterPlan.findUniqueOrThrow({ where: { id: "plan-5" } })).conflictLevelSource, "user");

    const volumeRelease = await putCurve(baseUrl, seeded.novel.id, seeded.volumeId, {
      changes: [
        { chapterPlanId: "plan-2", conflictLevel: 72, conflictLevelSource: "user" },
        { chapterPlanId: "plan-3", conflictLevel: 15, conflictLevelSource: "user" },
      ],
    });
    assert.equal(volumeRelease.status, 200);
    const wholeVolume = await putCurve(baseUrl, seeded.novel.id, seeded.volumeId, {
      changes: [
        { chapterPlanId: "plan-2", conflictLevel: 72, conflictLevelSource: "ai" },
        { chapterPlanId: "plan-3", conflictLevel: 15, conflictLevelSource: "ai" },
        { chapterPlanId: "plan-5", conflictLevel: 25, conflictLevelSource: "ai" },
      ],
    });
    assert.equal(wholeVolume.status, 200, JSON.stringify(wholeVolume.payload));
    for (const id of ["plan-2", "plan-3", "plan-5"]) {
      assert.equal((await prisma.volumeChapterPlan.findUniqueOrThrow({ where: { id } })).conflictLevelSource, "ai");
    }
    // The director commits prose just before the curve write transaction starts.
    const versionBefore = await prisma.volumePlanVersion.findUniqueOrThrow({ where: { id: seeded.versionId } });
    const transaction = prisma.$transaction;
    let committed = false;
    prisma.$transaction = async (...args) => {
      if (!committed) {
        committed = true;
        await prisma.chapter.update({ where: { id: seeded.chapters[1].id }, data: { content: "第二章刚刚写完。" } });
      }
      return transaction.apply(prisma, args);
    };
    try {
      const raced = await putCurve(baseUrl, seeded.novel.id, seeded.volumeId, {
        changes: [
          { chapterPlanId: "plan-3", conflictLevel: 35, conflictLevelSource: "user" },
          { chapterPlanId: "plan-2", conflictLevel: 85, conflictLevelSource: "user" },
        ],
      });
      assert.equal(committed, true);
      assert.equal(raced.status, 409);
      assert.equal(raced.payload.code, "TENSION_CURVE_WRITTEN_CHAPTER");
      assert.equal((await prisma.volumeChapterPlan.findUniqueOrThrow({ where: { id: "plan-2" } })).conflictLevel, 72);
      assert.equal((await prisma.volumeChapterPlan.findUniqueOrThrow({ where: { id: "plan-3" } })).conflictLevel, 15);
      assert.equal((await prisma.volumePlanVersion.findUniqueOrThrow({ where: { id: seeded.versionId } })).contentJson, versionBefore.contentJson);
    } finally {
      prisma.$transaction = transaction;
    }
  } finally {
    server.close();
    await once(server, "close");
  }
});

test.after(async () => {
  await prisma.$disconnect();
  fs.rmSync(tempDir, { recursive: true, force: true });
});
