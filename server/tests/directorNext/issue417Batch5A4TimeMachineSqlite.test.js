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

const database = join(mkdtempSync(join(tmpdir(), "issue417-batch5-a4-")), "isolated.sqlite");
const sqlite = new Sqlite(database);
sqlite.exec(fullSchemaSql());
sqlite.close();
process.env.DATABASE_URL = `file:${database}`;
process.env.AI_NOVEL_DATABASE_MODE = "sqlite";

const { prisma } = require("../../dist/db/prisma");
const { AppError, errorHandler } = require("../../dist/middleware/errorHandler");
const { DefaultNovelApplicationServices } = require("../../dist/services/novel/application/NovelApplicationServices");
const { registerNovelSnapshotCharacterRoutes } = require("../../dist/modules/novel/characters/http/novelSnapshotCharacterRoutes");
const { readDirectorBookHistory } = require("../../dist/app/director/workspace/bookHistory");
const { assertV2RunExecution } = require("../../dist/modules/novel/director-routing");
const { verifyBackupSnapshotOrThrow } = require("../../dist/services/novel/snapshot/snapshotRestoreSafety");
const { buildDerivedStructuredOutlineFromVolumes } = require("../../dist/services/novel/volume/volumePlanUtils");
const { serializeVolumeWorkspaceDocument } = require("../../dist/services/novel/volume/volumeWorkspaceDocument");
const { seedBookWithVolumes } = require("./issue415VolumeFixture.cjs");

test.after(async () => {
  await prisma.$disconnect();
});

const REQUIRED_CHECKLIST_KEYS = [
  "chapter_directory",
  "chapter_titles",
  "chapter_prose",
  "planning",
  "characters_and_relations",
  "world",
  "events",
  "resources",
  "foreshadowing",
  "preferences",
  "confirmed_impacts",
  "search_index",
  "memory",
  "voice_evidence",
  "chapter_receipts",
  "final_approval",
];

test("A4: readDirectorBookHistory returns all history layers, 16-item restore checklist, and honest legacy coverage without DB writes", async () => {
  const appServices = new DefaultNovelApplicationServices();
  const { novel, chapters } = await seedBookWithVolumes("a4-layers-book");

  await prisma.novel.update({ where: { id: novel.id }, data: { directorVersion: "v2", directorEpoch: 0 } });
  const v2Snap = await appServices.createNovelSnapshot(novel.id, "manual", "V2 完整快照", {
    source: "manual",
    changesSummary: "记录分卷与三章正文",
  });
  const legacySnap = await prisma.novelSnapshot.create({
    data: {
      novelId: novel.id,
      label: "早期 v1 快照",
      triggerType: "manual",
      snapshotData: JSON.stringify({
        outline: "旧版总纲",
        chapters: [
          { id: chapters[0].id, order: 1, title: chapters[0].title, content: "旧版第一章" },
        ],
      }),
    },
  });
  await prisma.directorNextRun.create({
    data: {
      id: "a4-run-cp-1",
      novelId: novel.id,
      driver: "assisted",
      planVersion: "v2",
      contractJson: JSON.stringify({ executionEpoch: 0, launchInput: { executionRange: { from: 1, to: 3 } } }),
      control: {
        create: {
          novelId: novel.id,
          status: "paused",
          cursorStepId: "chapter_batch",
          pauseJson: JSON.stringify({ kind: "manual_recovery", reason: "paused_for_check" }),
        },
      },
    },
  });

  const beforeChapters = await prisma.chapter.findMany({ where: { novelId: novel.id }, orderBy: { order: "asc" } });
  const beforeRunCount = await prisma.directorNextRun.count({ where: { novelId: novel.id } });

  const history = await readDirectorBookHistory(novel.id);
  assert.equal(history.snapshots.length, 2);
  assert.ok(history.chapterVersionSummaries.length >= 1);
  assert.ok(history.planningVersions.length >= 1);
  assert.equal(history.runCheckpoints.length, 1);
  assert.equal(history.runCheckpoints[0].cursorStepId, "chapter_batch");
  assert.equal(history.runCheckpoints[0].isCurrentEpoch, true);

  const v2Entry = history.snapshots.find((item) => item.id === v2Snap.id);
  assert.ok(v2Entry);
  assert.equal(v2Entry.source, "manual");
  assert.equal(v2Entry.changesSummary, "记录分卷与三章正文");
  assert.deepEqual(
    v2Entry.restoreChecklist.map((item) => item.key),
    REQUIRED_CHECKLIST_KEYS,
  );
  assert.equal(v2Entry.restoreChecklist.find((i) => i.key === "planning").category, "direct_restore");
  assert.equal(v2Entry.restoreChecklist.find((i) => i.key === "characters_and_relations").category, "no_record");
  assert.equal(v2Entry.restoreChecklist.find((i) => i.key === "search_index").category, "rebuildable");

  const legacyEntry = history.snapshots.find((item) => item.id === legacySnap.id);
  assert.ok(legacyEntry);
  assert.equal(legacyEntry.isLegacySnapshot, true);
  assert.equal(legacyEntry.hasVolumePlan, false);
  assert.equal(legacyEntry.hasOutlineBinding, false);
  assert.match(
    legacyEntry.restoreChecklist.find((i) => i.key === "planning").legacyCaveat ?? "",
    /未记录分卷规划与独立大纲绑定/,
  );
  assert.equal(legacyEntry.restoreChecklist.find((i) => i.key === "world").category, "no_record");

  const afterChapters = await prisma.chapter.findMany({ where: { novelId: novel.id }, orderBy: { order: "asc" } });
  const afterRunCount = await prisma.directorNextRun.count({ where: { novelId: novel.id } });
  assert.deepEqual(afterChapters, beforeChapters);
  assert.equal(afterRunCount, beforeRunCount);
});

test("A4: restoreSnapshotToNewCopy creates isolated copies without mutating original or inheriting auth/billing/volumes for legacy", async () => {
  const appServices = new DefaultNovelApplicationServices();
  const { novel, chapters, volumeId, version } = await seedBookWithVolumes("a4-copy-source");
  const sourceDoc = JSON.parse(version.contentJson);
  sourceDoc.volumes[0].chapters[0].plannedCharacterIds = ["source-char-1"];
  const sourceDerivedOutline = buildDerivedStructuredOutlineFromVolumes(sourceDoc.volumes);
  await prisma.volumePlanVersion.update({
    where: { id: version.id },
    data: { contentJson: serializeVolumeWorkspaceDocument(sourceDoc) },
  });
  await prisma.novel.update({
    where: { id: novel.id },
    data: { directorVersion: "v2", structuredOutline: sourceDerivedOutline },
  });
  const sourceChapterIds = new Set(chapters.map((chapter) => chapter.id));
  const sourcePlanChapterIds = new Set(sourceDoc.volumes[0].chapters.map((chapter) => chapter.id));

  const fullSnap = await appServices.createNovelSnapshot(novel.id, "manual", "完整存档");
  const legacySnap = await prisma.novelSnapshot.create({
    data: {
      novelId: novel.id,
      label: "旧版存档",
      triggerType: "manual",
      snapshotData: JSON.stringify({
        outline: "旧版大纲",
        chapters: [{ id: chapters[0].id, order: 1, title: "第一章旧稿", content: "旧正文" }],
      }),
    },
  });
  const customOutlineSnap = await prisma.novelSnapshot.create({
    data: {
      novelId: novel.id,
      label: "自定义结构化大纲存档",
      triggerType: "manual",
      snapshotData: JSON.stringify({
        meta: { schemaVersion: 2, source: "manual" },
        outline: "自定义大纲",
        structuredOutline: JSON.stringify({
          volumes: [
            {
              volumeTitle: "自定义卷",
              chapters: [
                { order: 1, chapter_id: chapters[0].id, title: "第一章", plannedCharacterIds: ["source-char-1"] },
                { order: 99, chapter_id: "nonexistent-source-chap", title: "幽灵章", planned_character_ids: ["source-char-2"] },
              ],
            },
          ],
        }),
        chapters: [{ id: chapters[0].id, order: 1, title: "第一章", content: "自定义大纲正文" }],
      }),
    },
  });
  await prisma.directorNextRun.create({
    data: {
      id: "a4-copy-run",
      novelId: novel.id,
      driver: "auto",
      planVersion: "v2",
      contractJson: JSON.stringify({ executionEpoch: 0 }),
      control: { create: { novelId: novel.id, status: "paused" } },
    },
  });

  const app = express();
  app.use(express.json());
  const router = express.Router();
  registerNovelSnapshotCharacterRoutes({
    router,
    novelService: appServices,
    idParamsSchema: z.object({ id: z.string().trim().min(1) }),
    characterParamsSchema: z.object({ id: z.string(), charId: z.string() }),
    characterSchema: z.any(),
    updateCharacterSchema: z.any(),
    characterTimelineSyncSchema: z.any(),
    llmGenerateSchema: z.any(),
    forwardBusinessError: () => false,
  });
  app.use("/api/novels", router);
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");

  try {
    const port = server.address().port;
    const fullRes = await fetch(`http://127.0.0.1:${port}/api/novels/${novel.id}/snapshots/${fullSnap.id}/restore-copy`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "完整副本", restoreVolumePlan: true }),
    });
    assert.equal(fullRes.status, 201);
    const fullCopy = (await fullRes.json()).data;
    assert.equal(fullCopy.inheritedBackgroundAuthorization, false);
    assert.equal(fullCopy.restoredVolumePlan, true);
    assert.equal(fullCopy.restoredChapterCount, chapters.length);
    assert.equal(await prisma.directorNextRun.count({ where: { novelId: fullCopy.novelId } }), 0);
    assert.equal(await prisma.volumePlanVersion.count({ where: { novelId: fullCopy.novelId } }), 1);

    // P1 regression: copy active VolumePlanVersion.contentJson & structuredOutline must not leak source IDs.
    const copyNovel = await prisma.novel.findUniqueOrThrow({
      where: { id: fullCopy.novelId },
      select: { id: true, structuredOutline: true },
    });
    const copyChapters = await prisma.chapter.findMany({
      where: { novelId: fullCopy.novelId },
      orderBy: { order: "asc" },
      select: { id: true, order: true },
    });
    const copyChapterIds = new Set(copyChapters.map((chapter) => chapter.id));
    const copyPlanVersion = await prisma.volumePlanVersion.findFirstOrThrow({
      where: { novelId: fullCopy.novelId, status: "active" },
    });
    const copyVolRows = await prisma.volumePlan.findMany({
      where: { novelId: fullCopy.novelId },
      include: { chapters: { orderBy: { chapterOrder: "asc" } } },
      orderBy: { sortOrder: "asc" },
    });
    const copyContentDoc = JSON.parse(copyPlanVersion.contentJson);
    assert.equal(copyContentDoc.volumes.length, copyVolRows.length);
    for (let vIdx = 0; vIdx < copyVolRows.length; vIdx += 1) {
      const dbVol = copyVolRows[vIdx];
      const docVol = copyContentDoc.volumes[vIdx];
      assert.equal(docVol.id, dbVol.id);
      assert.notEqual(docVol.id, volumeId);
      assert.equal(docVol.novelId, fullCopy.novelId);
      assert.equal(docVol.sourceVersionId, copyPlanVersion.id);
      assert.equal(docVol.chapters.length, dbVol.chapters.length);
      for (let cIdx = 0; cIdx < dbVol.chapters.length; cIdx += 1) {
        const dbPlanChap = dbVol.chapters[cIdx];
        const docPlanChap = docVol.chapters[cIdx];
        assert.equal(docPlanChap.id, dbPlanChap.id);
        assert.ok(!sourcePlanChapterIds.has(docPlanChap.id));
        assert.equal(docPlanChap.volumeId, dbVol.id);
        assert.equal(docPlanChap.chapterId, dbPlanChap.chapterId);
        assert.ok(docPlanChap.chapterId && copyChapterIds.has(docPlanChap.chapterId));
        assert.ok(!sourceChapterIds.has(docPlanChap.chapterId));
        assert.equal(Object.prototype.hasOwnProperty.call(docPlanChap, "plannedCharacterIds"), false);
      }
    }

    assert.ok(copyNovel.structuredOutline);
    for (const sourceId of sourceChapterIds) {
      assert.equal(copyNovel.structuredOutline.includes(sourceId), false);
    }
    const parsedCopyOutline = JSON.parse(copyNovel.structuredOutline);
    for (const outlineChap of parsedCopyOutline.volumes[0].chapters) {
      assert.ok(copyChapterIds.has(outlineChap.chapter_id));
    }

    // Saving & syncing the copy's volume workspace must succeed with no PK conflicts or duplicate chapters.
    const fetchedCopyWorkspace = await appServices.getVolumes(fullCopy.novelId);
    const updatedCopyWorkspace = await appServices.updateVolumes(
      fullCopy.novelId,
      {
        volumes: fetchedCopyWorkspace.volumes.map((vol) => ({
          ...vol,
          summary: "副本更新后的卷摘要",
        })),
        syncToChapterExecution: true,
      },
    );
    assert.equal(updatedCopyWorkspace.volumes[0].summary, "副本更新后的卷摘要");
    await appServices.syncVolumeChapters(fullCopy.novelId, {
      volumes: updatedCopyWorkspace.volumes,
      preserveContent: true,
      applyDeletes: false,
    });
    assert.equal(await prisma.chapter.count({ where: { novelId: fullCopy.novelId } }), chapters.length);
    const refreshedOriginalVol = await prisma.volumePlan.findUniqueOrThrow({ where: { id: volumeId } });
    assert.equal(refreshedOriginalVol.summary, "第一卷原简介");

    const customOutlineCopy = await appServices.restoreSnapshotToNewCopy(novel.id, customOutlineSnap.id, {
      title: "自定义大纲副本",
      restoreVolumePlan: false,
    });
    assert.equal(customOutlineCopy.isLegacySnapshot, false);
    const customCopyNovel = await prisma.novel.findUniqueOrThrow({
      where: { id: customOutlineCopy.novelId },
      select: { structuredOutline: true },
    });
    const customCopyChapters = await prisma.chapter.findMany({
      where: { novelId: customOutlineCopy.novelId },
      select: { id: true },
    });
    const parsedCustomOutline = JSON.parse(customCopyNovel.structuredOutline);
    assert.equal(parsedCustomOutline.volumes[0].chapters[0].chapter_id, customCopyChapters[0].id);
    assert.equal(Object.prototype.hasOwnProperty.call(parsedCustomOutline.volumes[0].chapters[0], "plannedCharacterIds"), false);
    assert.equal(Object.prototype.hasOwnProperty.call(parsedCustomOutline.volumes[0].chapters[1], "chapter_id"), false);
    assert.equal(Object.prototype.hasOwnProperty.call(parsedCustomOutline.volumes[0].chapters[1], "planned_character_ids"), false);

    const legacyCopy = await appServices.restoreSnapshotToNewCopy(novel.id, legacySnap.id, {
      title: "旧快照副本",
      restoreVolumePlan: true,
    });
    assert.equal(legacyCopy.isLegacySnapshot, true);
    assert.equal(legacyCopy.restoredVolumePlan, false);
    assert.equal(legacyCopy.inheritedBackgroundAuthorization, false);
    assert.equal(await prisma.volumePlanVersion.count({ where: { novelId: legacyCopy.novelId } }), 0);
    assert.equal(await prisma.chapter.count({ where: { novelId: legacyCopy.novelId } }), 1);

    // Original book and its run stay untouched.
    assert.equal(await prisma.directorNextRun.count({ where: { novelId: novel.id } }), 1);
    assert.equal(await prisma.chapter.count({ where: { novelId: novel.id } }), chapters.length);
  } finally {
    server.close();
  }
});

test("A4: original-book restore blocks active runs, verifies backup, fences old runs by advancing epoch, and preserves billing/history", async () => {
  const appServices = new DefaultNovelApplicationServices();
  const { novel, chapters } = await seedBookWithVolumes("a4-safe-restore");
  await prisma.novel.update({ where: { id: novel.id }, data: { directorVersion: "v2", directorEpoch: 0 } });
  const snap = await appServices.createNovelSnapshot(novel.id, "manual", "恢复基准");

  await prisma.chapter.update({
    where: { id: chapters[0].id },
    data: { content: "恢复前的新正文" },
  });
  await prisma.directorNextRun.create({
    data: {
      id: "a4-active-run",
      novelId: novel.id,
      driver: "auto",
      planVersion: "v2",
      contractJson: JSON.stringify({ executionEpoch: 0 }),
      control: { create: { novelId: novel.id, status: "running" } },
    },
  });
  await prisma.directorFinalApproval.create({
    data: {
      novelId: novel.id,
      confirmedVersion: "a".repeat(64),
      requestHash: "b".repeat(64),
    },
  });
  await prisma.llmInvocationUsageRecord.create({
    data: {
      id: "a4-usage-1",
      novelId: novel.id,
      runId: "a4-active-run",
      provider: "openai",
      model: "gpt-test",
      requestProtocol: "openai",
      stage: "draft",
      status: "completed",
      startedAt: new Date(),
      finishedAt: new Date(),
      promptTokens: 100,
      completionTokens: 200,
      totalTokens: 300,
      cacheUsageStatus: "not_reported",
    },
  });

  // 1. Running background task must block restore with 409 and leave chapters intact.
  const previewBlocked = await appServices.previewRestoreFromSnapshot(novel.id, snap.id);
  assert.equal(previewBlocked.activeExecutionCheck.hasActiveExecution, true);
  assert.equal(previewBlocked.willInvalidateFinalApproval, true);
  assert.ok(previewBlocked.preservedItems.includes("billing_and_usage"));
  await assert.rejects(
    () => appServices.restoreFromSnapshot(novel.id, snap.id, { confirmationManifest: previewBlocked.confirmationManifest }),
    (err) => err instanceof AppError && err.statusCode === 409 && err.details?.code === "SNAPSHOT_RESTORE_ACTIVE_EXECUTION_BLOCKED",
  );
  assert.equal((await prisma.chapter.findUniqueOrThrow({ where: { id: chapters[0].id } })).content, "恢复前的新正文");

  // 2. Invalid backup verification fails cleanly without touching original book.
  const badBackup = await prisma.novelSnapshot.create({
    data: { novelId: novel.id, label: "损坏备份", triggerType: "manual", snapshotData: "" },
  });
  await assert.rejects(
    () => verifyBackupSnapshotOrThrow({ novelId: novel.id, backupId: badBackup.id, expectedChapterCount: chapters.length }),
    (err) => err instanceof AppError && err.details?.code === "SNAPSHOT_BACKUP_VERIFICATION_FAILED",
  );

  // 3. Once paused, restore succeeds, verifies backup, advances epoch, fences old run, preserves billing/history.
  await prisma.directorNextRunControl.update({ where: { runId: "a4-active-run" }, data: { status: "paused" } });
  const previewAllowed = await appServices.previewRestoreFromSnapshot(novel.id, snap.id);
  assert.equal(previewAllowed.activeExecutionCheck.hasActiveExecution, false);
  const restored = await appServices.restoreFromSnapshot(novel.id, snap.id, {
    confirmationManifest: previewAllowed.confirmationManifest,
  });
  assert.equal(restored.backupVerified, true);
  assert.ok(restored.backupByteLength > 0);
  assert.equal(restored.directorEpochAdvanced, true);
  assert.equal(restored.fencedExecutionCount, 1);
  assert.equal(restored.inheritedBackgroundAuthorization, false);
  assert.equal(restored.finalApprovalInvalidated, true);

  // Old run is now fenced out by epoch increment.
  await assert.rejects(() => assertV2RunExecution("a4-active-run"));

  // Billing and run history remain intact.
  assert.equal(await prisma.llmInvocationUsageRecord.count({ where: { id: "a4-usage-1" } }), 1);
  assert.equal(await prisma.directorNextRun.count({ where: { id: "a4-active-run" } }), 1);
});

test("A4: schema v2 snapshot without volumes/outlineBinding/worldSlice is not marked legacy", async () => {
  const appServices = new DefaultNovelApplicationServices();
  const novel = await prisma.novel.create({
    data: {
      title: "A4 v2 轻量快照测试书",
      outline: "基础大纲",
      directorVersion: "v2",
      directorEpoch: 0,
    },
  });
  const chapter = await prisma.chapter.create({
    data: {
      novelId: novel.id,
      order: 1,
      title: "第一章",
      content: "轻量 v2 快照正文。",
    },
  });

  // Create a schema v2 snapshot explicitly lacking volumes, outlineBinding, and worldSlice
  // (e.g. when a book has no volume plan or volume workspace could not be loaded during snapshot creation).
  const v2MinimalSnap = await prisma.novelSnapshot.create({
    data: {
      novelId: novel.id,
      label: "轻量 v2 手动快照",
      triggerType: "manual",
      snapshotData: JSON.stringify({
        meta: { schemaVersion: 2, source: "manual" },
        outline: "基础大纲",
        chapters: [{ id: chapter.id, order: 1, title: "第一章", content: "轻量 v2 快照正文。" }],
      }),
    },
  });
  const history = await readDirectorBookHistory(novel.id);
  const v2Entry = history.snapshots.find((item) => item.id === v2MinimalSnap.id);
  assert.ok(v2Entry);
  assert.equal(v2Entry.schemaVersion, 2);
  assert.equal(v2Entry.hasVolumePlan, false);
  assert.equal(v2Entry.hasOutlineBinding, false);
  assert.equal(v2Entry.hasWorldSliceChecksum, false);
  assert.equal(v2Entry.isLegacySnapshot, false);

  const preview = await appServices.previewRestoreFromSnapshot(novel.id, v2MinimalSnap.id);
  assert.equal(preview.isLegacySnapshot, false);

  const copy = await appServices.restoreSnapshotToNewCopy(novel.id, v2MinimalSnap.id, { title: "轻量 v2 副本" });
  assert.equal(copy.isLegacySnapshot, false);

  // Also verify manifest backfill preserves schemaVersion: 2 when meta index is absent.
  await prisma.directorNextArtifact.deleteMany({
    where: { novelId: novel.id, scope: v2MinimalSnap.id },
  });
  const historyAfterBackfill = await readDirectorBookHistory(novel.id);
  const backfilledEntry = historyAfterBackfill.snapshots.find((item) => item.id === v2MinimalSnap.id);
  assert.ok(backfilledEntry);
  assert.equal(backfilledEntry.schemaVersion, 2);
  assert.equal(backfilledEntry.isLegacySnapshot, false);

  // Confirm chapter stayed untouched.
  assert.equal((await prisma.chapter.findUniqueOrThrow({ where: { id: chapter.id } })).content, "轻量 v2 快照正文。");
});

test("A4: readDirectorBookHistory tolerates corrupted DirectorNextRun contractJson without failing", async () => {
  const novel = await prisma.novel.create({
    data: {
      title: "A4 损坏运行契约测试书",
      directorVersion: "v2",
      directorEpoch: 2,
    },
  });
  await prisma.chapter.create({
    data: { novelId: novel.id, order: 1, title: "第一章", content: "正文内容。" },
  });
  await prisma.directorNextRun.createMany({
    data: [
      {
        id: "a4-corrupt-json",
        novelId: novel.id,
        driver: "auto",
        planVersion: "v2",
        contractJson: "{not-valid-json",
      },
      {
        id: "a4-corrupt-epoch",
        novelId: novel.id,
        driver: "auto",
        planVersion: "v2",
        contractJson: JSON.stringify({ executionEpoch: -1 }),
      },
      {
        id: "a4-corrupt-null",
        novelId: novel.id,
        driver: "auto",
        planVersion: "v2",
        contractJson: "null",
      },
      {
        id: "a4-valid-run",
        novelId: novel.id,
        driver: "assisted",
        planVersion: "v2",
        contractJson: JSON.stringify({ executionEpoch: 2, launchInput: { executionRange: { from: 1, to: 1 } } }),
      },
    ],
  });

  const history = await readDirectorBookHistory(novel.id);
  assert.equal(history.runCheckpoints.length, 4);
  const byId = new Map(history.runCheckpoints.map((item) => [item.runId, item]));
  assert.equal(byId.get("a4-corrupt-json").isCurrentEpoch, false);
  assert.match(byId.get("a4-corrupt-json").checkpointSummary, /运行契约损坏/);
  assert.equal(byId.get("a4-corrupt-epoch").isCurrentEpoch, false);
  assert.equal(byId.get("a4-corrupt-null").isCurrentEpoch, false);
  assert.equal(byId.get("a4-valid-run").isCurrentEpoch, true);
});
