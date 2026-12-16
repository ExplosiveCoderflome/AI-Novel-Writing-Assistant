const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const express = require("express");
const { z } = require("zod");
const Sqlite = require("better-sqlite3");
const { fullSchemaSql } = require("../production/persistence/sqliteFixture.cjs");

const database = join(mkdtempSync(join(tmpdir(), "v2-stage2-history-extract-")), "isolated.sqlite");
const sqlite = new Sqlite(database);
sqlite.exec(fullSchemaSql());
sqlite.close();
process.env.DATABASE_URL = `file:${database}`;
process.env.AI_NOVEL_DATABASE_MODE = "sqlite";

const { prisma } = require("../../dist/db/prisma");
const { AppError, errorHandler } = require("../../dist/middleware/errorHandler");
const { DefaultNovelApplicationServices } = require("../../dist/services/novel/application/NovelApplicationServices");
const { registerNovelChapterRoutes } = require("../../dist/modules/novel/production/http/novelChapterRoutes");
const { readDirectorBookHistory } = require("../../dist/app/director/workspace/bookHistory");
const { seedBookWithVolumes } = require("./issue415VolumeFixture.cjs");

test.after(async () => {
  await prisma.$disconnect();
});

test("T07: read-only extraction supports deleted snapshot_only chapters strictly by chapterId without cross-matching title/order or mutating DB", async () => {
  const appServices = new DefaultNovelApplicationServices();
  const { novel, chapters } = await seedBookWithVolumes("t07-deleted-extract");
  const targetDeletedChapter = chapters[1];
  const originalContent = targetDeletedChapter.content;
  const originalTitle = targetDeletedChapter.title;
  const originalOrder = targetDeletedChapter.order;

  // Save a snapshot containing ch1, ch2, ch3
  const snap = await appServices.createNovelSnapshot(novel.id, "manual", "删除前节点快照");

  // Delete ch2, then create a brand-new chapter with the EXACT SAME order & title under a new chapterId
  await prisma.chapter.delete({ where: { id: targetDeletedChapter.id } });
  const replacementChapter = await prisma.chapter.create({
    data: {
      novelId: novel.id,
      order: originalOrder,
      title: originalTitle,
      content: "这是同名同序号的新建章节，绝不能串读已删旧章的快照。",
      generationState: "drafted",
      chapterStatus: "completed",
    },
  });

  // Also seed a second novel + snapshot to verify cross-book isolation
  const otherSeed = await seedBookWithVolumes("t07-other-book");
  const otherSnap = await appServices.createNovelSnapshot(otherSeed.novel.id, "manual", "他书快照");

  // Capture exact pre-read DB fingerprint
  const beforeSnapshotCount = await prisma.novelSnapshot.count({ where: { novelId: novel.id } });
  const beforeChapters = await prisma.chapter.findMany({
    where: { novelId: novel.id },
    orderBy: { order: "asc" },
    select: { id: true, order: true, title: true, content: true, updatedAt: true },
  });
  const beforeNovel = await prisma.novel.findUniqueOrThrow({
    where: { id: novel.id },
    select: { outline: true, structuredOutline: true, updatedAt: true },
  });

  // 1. Book history reports historyLayers and marks deleted chapter as snapshot_only
  const history = await readDirectorBookHistory(novel.id);
  assert.ok(history.historyLayers);
  assert.equal(history.historyLayers.snapshotCount, 1);
  assert.ok(history.historyLayers.volumePlanVersionCount >= 0);
  assert.equal(history.historyLayers.directorRunCount, 0);
  const snapEntry = history.snapshots.find((item) => item.id === snap.id);
  assert.ok(snapEntry);
  const deletedRow = snapEntry.chapters.find((item) => item.chapterId === targetDeletedChapter.id);
  assert.ok(deletedRow);
  assert.equal(deletedRow.diffStatus, "snapshot_only");
  assert.equal(
    snapEntry.chapters.some((item) => item.chapterId === replacementChapter.id),
    false,
    "Replacement chapter with same order/title must not be matched to deleted chapter entry",
  );

  // 2. Deleted chapter can be extracted read-only by exact (snapshotId, chapterId)
  const extracted = await appServices.getChapterSnapshot(novel.id, targetDeletedChapter.id, snap.id);
  assert.equal(extracted.chapterId, targetDeletedChapter.id);
  assert.equal(extracted.chapterOrder, originalOrder);
  assert.equal(extracted.chapterTitle, originalTitle);
  assert.equal(extracted.chapterExistsInCurrentBook, false);
  assert.equal(extracted.content, originalContent);

  // 3. listChapterSnapshots also matches strictly by chapterId
  const deletedSnapshots = await appServices.listChapterSnapshots(novel.id, targetDeletedChapter.id);
  assert.equal(deletedSnapshots.length, 1);
  assert.equal(deletedSnapshots[0].id, snap.id);
  const replacementSnapshots = await appServices.listChapterSnapshots(novel.id, replacementChapter.id);
  assert.equal(replacementSnapshots.length, 0);

  // 4. Replacement chapter with same order/title MUST return 404 for the old snapshot
  await assert.rejects(
    () => appServices.getChapterSnapshot(novel.id, replacementChapter.id, snap.id),
    (err) => err instanceof AppError && err.statusCode === 404,
  );

  // 5. Cross-book snapshotId MUST return 404
  await assert.rejects(
    () => appServices.getChapterSnapshot(novel.id, targetDeletedChapter.id, otherSnap.id),
    (err) => err instanceof AppError && err.statusCode === 404,
  );

  // 6. Verify HTTP route returns 200 for deleted chapter and 404 for replacement / cross-book snapshot
  const app = express();
  const router = express.Router();
  registerNovelChapterRoutes({
    router,
    novelService: appServices,
    idParamsSchema: z.object({ id: z.string().trim().min(1) }),
    chapterParamsSchema: z.object({ id: z.string().trim().min(1), chapterId: z.string().trim().min(1) }),
    chapterSchema: z.any(),
    updateChapterSchema: z.any(),
    chapterProvenanceSchema: z.any(),
    chapterExecutionContractSchema: z.any(),
  });
  app.use("/api/novels", router);
  app.use(errorHandler);

  const server = app.listen(0);
  await once(server, "listening");
  try {
    const { port } = server.address();
    const okRes = await fetch(`http://127.0.0.1:${port}/api/novels/${novel.id}/chapters/${targetDeletedChapter.id}/snapshots/${snap.id}`);
    assert.equal(okRes.status, 200);
    const okJson = await okRes.json();
    assert.equal(okJson.success, true);
    assert.equal(okJson.data.content, originalContent);
    assert.equal(okJson.data.chapterExistsInCurrentBook, false);

    const wrongChapterRes = await fetch(`http://127.0.0.1:${port}/api/novels/${novel.id}/chapters/${replacementChapter.id}/snapshots/${snap.id}`);
    assert.equal(wrongChapterRes.status, 404);

    const crossBookRes = await fetch(`http://127.0.0.1:${port}/api/novels/${novel.id}/chapters/${targetDeletedChapter.id}/snapshots/${otherSnap.id}`);
    assert.equal(crossBookRes.status, 404);
  } finally {
    server.close();
  }

  // 7. Zero formal DB writes occurred throughout all read-only history operations
  const afterSnapshotCount = await prisma.novelSnapshot.count({ where: { novelId: novel.id } });
  const afterChapters = await prisma.chapter.findMany({
    where: { novelId: novel.id },
    orderBy: { order: "asc" },
    select: { id: true, order: true, title: true, content: true, updatedAt: true },
  });
  const afterNovel = await prisma.novel.findUniqueOrThrow({
    where: { id: novel.id },
    select: { outline: true, structuredOutline: true, updatedAt: true },
  });

  assert.equal(afterSnapshotCount, beforeSnapshotCount);
  assert.deepEqual(afterChapters, beforeChapters);
  assert.deepEqual(afterNovel, beforeNovel);
});
