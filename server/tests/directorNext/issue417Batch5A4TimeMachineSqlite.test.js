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
  const { novel, chapters } = await seedBookWithVolumes("a4-copy-source");
  await prisma.novel.update({ where: { id: novel.id }, data: { directorVersion: "v2" } });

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
