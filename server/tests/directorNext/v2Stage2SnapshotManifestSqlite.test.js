const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const Sqlite = require("better-sqlite3");
const { fullSchemaSql } = require("../production/persistence/sqliteFixture.cjs");

const database = join(mkdtempSync(join(tmpdir(), "v2-stage2-snapshot-manifest-")), "isolated.sqlite");
const sqlite = new Sqlite(database);
sqlite.exec(fullSchemaSql());
sqlite.close();
process.env.DATABASE_URL = `file:${database}`;
process.env.AI_NOVEL_DATABASE_MODE = "sqlite";

const { prisma } = require("../../dist/db/prisma");
const { DefaultNovelApplicationServices } = require("../../dist/services/novel/application/NovelApplicationServices");
const { readDirectorBookHistory } = require("../../dist/app/director/workspace/bookHistory");
const {
  SNAPSHOT_CHAPTER_MANIFEST_ARTIFACT_TYPE,
} = require("../../dist/services/novel/snapshot/novelSnapshotChapterManifest");
const { seedBookWithVolumes } = require("./issue415VolumeFixture.cjs");

test.after(async () => {
  await prisma.$disconnect();
});

async function withSnapshotFindManySpy(run) {
  const originalFindMany = prisma.novelSnapshot.findMany.bind(prisma.novelSnapshot);
  const calls = [];
  prisma.novelSnapshot.findMany = async (args) => {
    calls.push({
      select: args?.select ?? null,
      where: args?.where ?? null,
    });
    return originalFindMany(args);
  };
  try {
    const result = await run(calls);
    return { result, calls };
  } finally {
    prisma.novelSnapshot.findMany = originalFindMany;
  }
}

function countSnapshotDataReads(calls) {
  return calls.filter((call) => !call.select || Boolean(call.select.snapshotData)).length;
}

test("T10: new snapshots index lightweight chapter manifests and avoid reading snapshotData on book/chapter history listing", async () => {
  const appServices = new DefaultNovelApplicationServices();
  const { novel, chapters } = await seedBookWithVolumes("t10-new-manifest");

  const snap = await appServices.createNovelSnapshot(novel.id, "manual", "新快照清单测试");

  // Manifest artifact must exist immediately after createNovelSnapshot (with enriched volume coverage).
  const manifestArtifact = await prisma.directorNextArtifact.findFirst({
    where: {
      novelId: novel.id,
      type: SNAPSHOT_CHAPTER_MANIFEST_ARTIFACT_TYPE,
      scope: snap.id,
    },
  });
  assert.ok(manifestArtifact, "Expected novel_snapshot_chapter_manifest artifact to be written on snapshot creation");

  // Modify chapter 2 after snapshot creation to verify diffStatus parity via rawContentHash.
  const originalChapter2Content = chapters[1].content;
  await prisma.chapter.update({
    where: { id: chapters[1].id },
    data: { content: `${originalChapter2Content}\n新增改写段落` },
  });

  // Reading both book history and chapter snapshots MUST NOT select snapshotData.
  const { result: history, calls: historyCalls } = await withSnapshotFindManySpy(() =>
    readDirectorBookHistory(novel.id),
  );
  assert.equal(countSnapshotDataReads(historyCalls), 0, "readDirectorBookHistory must not read snapshotData when manifests exist");
  assert.equal(history.snapshots.length, 1);
  const historySnap = history.snapshots[0];
  assert.equal(historySnap.id, snap.id);
  assert.equal(historySnap.hasVolumePlan, true, "Manifest coverage should reflect enriched volume plan metadata");
  assert.equal(historySnap.changedChapterCount, 1);
  assert.equal(historySnap.chapters.find((item) => item.chapterId === chapters[0].id)?.diffStatus, "same");
  assert.equal(historySnap.chapters.find((item) => item.chapterId === chapters[1].id)?.diffStatus, "changed");

  const { result: chapterVersions, calls: chapterListCalls } = await withSnapshotFindManySpy(() =>
    appServices.listChapterSnapshots(novel.id, chapters[1].id),
  );
  assert.equal(countSnapshotDataReads(chapterListCalls), 0, "listChapterSnapshots must not read snapshotData when manifests exist");
  assert.equal(chapterVersions.length, 1);
  assert.equal(chapterVersions[0].id, snap.id);
  assert.equal(chapterVersions[0].chapterOrder, chapters[1].order);
  assert.equal(chapterVersions[0].contentLength, originalChapter2Content.length);

  // Opening a single historical chapter still loads full prose on demand.
  const detail = await appServices.getChapterSnapshot(novel.id, chapters[1].id, snap.id);
  assert.equal(detail.content, originalChapter2Content);
});

test("T10: legacy snapshots and corrupted manifests lazily backfill once and read zero snapshotData afterward", async () => {
  const appServices = new DefaultNovelApplicationServices();
  const { novel, chapters } = await seedBookWithVolumes("t10-legacy-backfill");

  // 1. Create an indexed snapshot normally.
  const indexedSnap = await appServices.createNovelSnapshot(novel.id, "manual", "已索引快照");

  // 2. Insert a legacy snapshot directly in DB with NO manifest artifact.
  const legacyPayload = JSON.stringify({
    outline: "旧版总纲",
    chapters: [
      { id: chapters[0].id, order: 1, title: chapters[0].title, content: "旧版第一章内容" },
      { id: chapters[1].id, order: 2, title: chapters[1].title, content: null },
    ],
  });
  const legacySnap = await prisma.novelSnapshot.create({
    data: {
      novelId: novel.id,
      label: "历史遗留快照",
      triggerType: "manual",
      snapshotData: legacyPayload,
    },
  });

  // 3. Insert a second legacy snapshot with a corrupted manifest artifact.
  const corruptSnap = await prisma.novelSnapshot.create({
    data: {
      novelId: novel.id,
      label: "损坏清单快照",
      triggerType: "auto_milestone",
      snapshotData: JSON.stringify({
        outline: "修复后总纲",
        chapters: [
          { id: chapters[0].id, order: 1, title: chapters[0].title, content: "损坏清单章节内容" },
        ],
      }),
    },
  });
  await prisma.directorNextArtifact.create({
    data: {
      id: `${novel.id}:${SNAPSHOT_CHAPTER_MANIFEST_ARTIFACT_TYPE}:${corruptSnap.id}`,
      novelId: novel.id,
      type: SNAPSHOT_CHAPTER_MANIFEST_ARTIFACT_TYPE,
      scope: corruptSnap.id,
      version: 1,
      status: "confirmed",
      protectedUserContent: false,
      contentRef: "{broken-manifest-json",
      contentHash: "badhash",
    },
  });

  // First read backfills ONLY the two unindexed/corrupt snapshots (not indexedSnap).
  const { result: firstHistory, calls: firstCalls } = await withSnapshotFindManySpy(() =>
    readDirectorBookHistory(novel.id),
  );
  const backfillCalls = firstCalls.filter((call) => Boolean(call.select?.snapshotData));
  assert.equal(backfillCalls.length, 1, "Expected a single bounded batch query for the two missing manifests");
  const backfilledIds = backfillCalls[0].where?.id?.in ?? [];
  assert.deepEqual([...backfilledIds].sort(), [corruptSnap.id, legacySnap.id].sort());
  assert.equal(backfilledIds.includes(indexedSnap.id), false, "Already-indexed snapshot must not be re-read");

  const legacyHistoryEntry = firstHistory.snapshots.find((item) => item.id === legacySnap.id);
  assert.ok(legacyHistoryEntry);
  assert.equal(legacyHistoryEntry.coveredChapterCount, 1);
  assert.equal(legacyHistoryEntry.emptyChapterCount, 1);
  assert.equal(legacyHistoryEntry.chapters.find((c) => c.chapterId === chapters[0].id)?.diffStatus, "changed");

  // Second read of book history AND chapter version list MUST do ZERO snapshotData queries.
  const { result: secondHistory, calls: secondCalls } = await withSnapshotFindManySpy(() =>
    readDirectorBookHistory(novel.id),
  );
  assert.equal(countSnapshotDataReads(secondCalls), 0, "Subsequent book history read must not read snapshotData");
  assert.deepEqual(secondHistory, firstHistory);

  const { result: ch0Versions, calls: ch0ListCalls } = await withSnapshotFindManySpy(() =>
    appServices.listChapterSnapshots(novel.id, chapters[0].id),
  );
  assert.equal(countSnapshotDataReads(ch0ListCalls), 0, "Subsequent chapter version list must not read snapshotData");
  assert.equal(ch0Versions.length, 3);
  assert.equal(ch0Versions.find((item) => item.id === legacySnap.id)?.contentLength, "旧版第一章内容".length);

  // Chapter with `content: null` in legacy snapshot must NOT be returned by listChapterSnapshots.
  const ch1Versions = await appServices.listChapterSnapshots(novel.id, chapters[1].id);
  assert.equal(ch1Versions.some((item) => item.id === legacySnap.id), false);
});

test("T10: automatic snapshot pruning deletes pruned chapter manifests while preserving retained and manual manifests", async () => {
  const previousRetention = process.env.NOVEL_SNAPSHOT_RETENTION_COUNT;
  process.env.NOVEL_SNAPSHOT_RETENTION_COUNT = "2";
  try {
    const appServices = new DefaultNovelApplicationServices();
    const { novel } = await seedBookWithVolumes("t10-prune-manifests");

    const manualSnap = await appServices.createNovelSnapshot(novel.id, "manual", "保留手动快照");
    const auto1 = await appServices.createNovelSnapshot(novel.id, "auto_milestone", "自动 1");
    await new Promise((resolve) => setTimeout(resolve, 15));
    const auto2 = await appServices.createNovelSnapshot(novel.id, "auto_milestone", "自动 2");
    await new Promise((resolve) => setTimeout(resolve, 15));
    const auto3 = await appServices.createNovelSnapshot(novel.id, "auto_milestone", "自动 3");
    await new Promise((resolve) => setTimeout(resolve, 15));
    const auto4 = await appServices.createNovelSnapshot(novel.id, "auto_milestone", "自动 4");

    const remainingSnapshots = await prisma.novelSnapshot.findMany({
      where: { novelId: novel.id },
      select: { id: true },
    });
    const remainingIds = remainingSnapshots.map((row) => row.id).sort();
    assert.deepEqual(remainingIds, [manualSnap.id, auto3.id, auto4.id].sort());

    const remainingManifests = await prisma.directorNextArtifact.findMany({
      where: {
        novelId: novel.id,
        type: SNAPSHOT_CHAPTER_MANIFEST_ARTIFACT_TYPE,
      },
      select: { scope: true },
    });
    assert.deepEqual(
      remainingManifests.map((row) => row.scope).sort(),
      [manualSnap.id, auto3.id, auto4.id].sort(),
      "Pruned automatic snapshots must have their chapter manifests deleted",
    );
    assert.equal(remainingManifests.some((row) => row.scope === auto1.id || row.scope === auto2.id), false);
  } finally {
    if (previousRetention === undefined) {
      delete process.env.NOVEL_SNAPSHOT_RETENTION_COUNT;
    } else {
      process.env.NOVEL_SNAPSHOT_RETENTION_COUNT = previousRetention;
    }
  }
});

test("T10: 1000-chapter novel history and chapter version listing avoid snapshotData reads end-to-end", async () => {
  const appServices = new DefaultNovelApplicationServices();
  const novel = await prisma.novel.create({
    data: {
      title: "千章长篇历史提速验收",
      outline: "千章主线大纲",
    },
  });

  const chapterData = Array.from({ length: 1000 }, (_, index) => ({
    novelId: novel.id,
    order: index + 1,
    title: `第 ${index + 1} 章`,
    content: `第 ${index + 1} 章初始正文，用于验证千章长篇快照目录清单索引。`,
    generationState: "drafted",
    chapterStatus: "completed",
  }));
  await prisma.chapter.createMany({ data: chapterData });
  const chapters = await prisma.chapter.findMany({
    where: { novelId: novel.id },
    orderBy: { order: "asc" },
    select: { id: true, order: true, content: true },
  });

  const snap1 = await appServices.createNovelSnapshot(novel.id, "manual", "千章节点 1");

  // Mutate 5 chapters and delete 1 chapter.
  for (let i = 0; i < 5; i += 1) {
    await prisma.chapter.update({
      where: { id: chapters[i].id },
      data: { content: `改写后的第 ${i + 1} 章正文` },
    });
  }
  const deletedChapter = chapters[999];
  await prisma.chapter.delete({ where: { id: deletedChapter.id } });

  const snap2 = await appServices.createNovelSnapshot(novel.id, "manual", "千章节点 2");

  const { result: history, calls: historyCalls } = await withSnapshotFindManySpy(() =>
    readDirectorBookHistory(novel.id),
  );
  assert.equal(countSnapshotDataReads(historyCalls), 0);
  assert.equal(history.currentChapterCount, 999);
  assert.equal(history.snapshots.length, 2);

  const firstSnapView = history.snapshots.find((item) => item.id === snap1.id);
  const secondSnapView = history.snapshots.find((item) => item.id === snap2.id);
  assert.ok(firstSnapView && secondSnapView);
  assert.equal(firstSnapView.chapterEntryCount, 1000);
  assert.equal(firstSnapView.changedChapterCount, 5);
  assert.equal(
    firstSnapView.chapters.find((item) => item.chapterId === deletedChapter.id)?.diffStatus,
    "snapshot_only",
  );
  assert.equal(secondSnapView.chapterEntryCount, 999);
  assert.equal(secondSnapView.changedChapterCount, 0);

  const { result: chapterVersions, calls: chapterCalls } = await withSnapshotFindManySpy(() =>
    appServices.listChapterSnapshots(novel.id, chapters[0].id),
  );
  assert.equal(countSnapshotDataReads(chapterCalls), 0);
  assert.equal(chapterVersions.length, 2);
  assert.equal(chapterVersions.find((item) => item.id === snap1.id)?.contentLength, chapters[0].content.length);

  // On-demand single chapter prose fetch still loads the exact original prose.
  const extracted = await appServices.getChapterSnapshot(novel.id, deletedChapter.id, snap1.id);
  assert.equal(extracted.content, deletedChapter.content);
  assert.equal(extracted.chapterExistsInCurrentBook, false);
});
