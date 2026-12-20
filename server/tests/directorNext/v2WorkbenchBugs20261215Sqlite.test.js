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

const database = join(mkdtempSync(join(tmpdir(), "v2-workbench-bugs-20261215-")), "isolated.sqlite");
const sqlite = new Sqlite(database);
sqlite.exec(fullSchemaSql());
sqlite.close();
process.env.DATABASE_URL = `file:${database}`;
process.env.AI_NOVEL_DATABASE_MODE = "sqlite";

const { prisma } = require("../../dist/db/prisma");
const { AppError, errorHandler } = require("../../dist/middleware/errorHandler");
const { registerNovelSnapshotCharacterRoutes } = require("../../dist/modules/novel/characters/http/novelSnapshotCharacterRoutes");
const { ManualChapterStore } = require("../../dist/services/novel/chapterEditor/persistence/ManualChapterStore");
const { MANUAL_CHAPTER_SYNC_TYPE } = require("../../dist/services/novel/chapterEditor/synchronization/ManualChapterSyncStore");
const { DefaultNovelApplicationServices } = require("../../dist/services/novel/application/NovelApplicationServices");
const { NovelService } = require("../../dist/services/novel/NovelService");
const { buildChapterArtifactContentHash } = require("../../dist/services/novel/runtime/artifactSync/ChapterArtifactContentVersion");
const { CHAPTER_ARTIFACT_BOUNDARY_TYPE } = require("../../dist/services/novel/runtime/artifactSync/ChapterArtifactSyncBoundary");
const { filterFreshChapterSummaries } = require("../../dist/services/novel/runtime/artifactSync/chapterSummaryFreshness");
const { findRecentNonEmptyChapters } = require("../../dist/services/novel/runtime/nonEmptyChapterQuery");
const { listPendingPostRestoreFollowUps } = require("../../dist/services/novel/snapshot/snapshotPostRestoreFollowUp");
const { rejectRestoreDrift } = require("../../dist/services/novel/snapshot/snapshotRestoreManifest");
const { CharacterDialogueService } = require("../../dist/services/novel/characterDialogue/CharacterDialogueService");
const { readChapterChangeReport, buildChapterChangeReport } = require("../../dist/app/director/workspace/chapterChangeReport");
const { readDirectorBookHistory, buildDirectorBookHistory } = require("../../dist/app/director/workspace/bookHistory");
const { seedBookWithVolumes } = require("./issue415VolumeFixture.cjs");
const { NovelVolumeService } = require("../../dist/services/novel/volume/NovelVolumeService");

test.after(async () => {
  await prisma.$disconnect();
});

test("restore rechecks confirmed targets after backup, before writing even an unrelated outline", async (t) => {
  for (const field of ["content", "title", "lock", "outline", "structuredOutline", "volumes"]) {
    await t.test(field, async () => {
      const app = new DefaultNovelApplicationServices();
      const { novel, chapters } = await seedBookWithVolumes("backup-race-" + field);
      const novelId = novel.id;
      const where = { id: chapters[0].id };
      const volumes = new NovelVolumeService();
      const readVolumes = () => volumes.getVolumes(novelId, { hydrateCanonical: false });
      const snap = await app.createNovelSnapshot(novelId, "manual", "base");
      const store = new ManualChapterStore();
      await store.updateChapter(novelId, where.id, { content: "预览中的正文。" });
      await prisma.novel.update({
        where: { id: novelId }, data: { outline: "预览中的大纲", structuredOutline: "预览中的结构" },
      });
      const options = { preserveManualLocked: true, restoreVolumePlan: field === "volumes" };
      const { confirmationManifest } = await app.previewRestoreFromSnapshot(novelId, snap.id, options);
      assert.equal(confirmationManifest.targets[0].chapterId, where.id);
      assert.equal(confirmationManifest.plannedVolumePlanApply, options.restoreVolumePlan);
      const original = app.createNovelSnapshot.bind(app);
      let backupId;
      app.createNovelSnapshot = async (...args) => {
        if (field === "volumes") {
          const doc = await readVolumes();
          doc.volumes[0].title = "并发修改卷名";
          await volumes.updateVolumes(novelId, { volumes: doc.volumes, syncToChapterExecution: false });
        } else if (field === "outline" || field === "structuredOutline") {
          await prisma.novel.update({ where: { id: novelId }, data: { [field]: "另一个窗口的新大纲" } });
        } else if (field === "lock") {
          await prisma.chapter.update({ where, data: { authorProvenance: "human_locked" } });
        } else {
          await store.updateChapter(novelId, where.id, { [field]: "另一个窗口的新稿" });
        }
        const backup = await original(...args);
        backupId = backup.id;
        return backup;
      };
      const restore = () => app.restoreFromSnapshot(novelId, snap.id, {
        ...options, requireConfirmationManifest: true, confirmationManifest,
      });
      await assert.rejects(restore, (error) => {
        assert.equal(error.statusCode, 409);
        assert.equal(error.details.code, "SNAPSHOT_RESTORE_PREVIEW_STALE");
        assert.ok(error.details.driftDetails.length > 0);
        assert.ok(error.details.latestPreview.confirmationManifest.previewId);
        return true;
      });
      assert.ok(backupId);
      const current = await prisma.chapter.findUniqueOrThrow({ where });
      assert.equal(current.content, field === "content" ? "另一个窗口的新稿" : "预览中的正文。");
      assert.equal((await app.getChapterSnapshot(novelId, where.id, backupId)).content, current.content);
      if (field === "title") assert.equal(current.title, "另一个窗口的新稿");
      if (field === "lock") assert.equal(current.authorProvenance, "human_locked");
      const book = await prisma.novel.findUniqueOrThrow({ where: { id: novelId } });
      assert.equal(book.outline, field === "outline" ? "另一个窗口的新大纲" : "预览中的大纲");
      assert.equal(book.structuredOutline, field === "structuredOutline" ? "另一个窗口的新大纲" : "预览中的结构");
      if (field === "volumes") assert.equal((await readVolumes()).volumes[0].title, "并发修改卷名");
      await assert.rejects(restore, (error) => error.details?.code === "SNAPSHOT_RESTORE_MANIFEST_REPLAYED");
    });
  }
});

test("BUG-01: snapshot restore enforces preview confirmation manifest across all 5 timing scenarios, option drifts, and replays", async () => {
  const app = new DefaultNovelApplicationServices();
  const store = new ManualChapterStore();

  // Case 1: No second edit after preview -> ch1 restored, ch3 skipped (1 / 0)
  {
    const { novel, chapters } = await seedBookWithVolumes("bug01-clean");
    const snap = await app.createNovelSnapshot(novel.id, "manual", "base-clean");
    await store.updateChapter(novel.id, chapters[0].id, { content: "第一章后来修改稿。" });
    const preview = await app.previewRestoreFromSnapshot(novel.id, snap.id, {
      preserveManualLocked: true,
      restoreVolumePlan: false,
    });
    assert.deepEqual(preview.confirmationManifest.targets.map((t) => t.chapterId), [chapters[0].id]);

    const res = await app.restoreFromSnapshot(novel.id, snap.id, {
      preserveManualLocked: true,
      restoreVolumePlan: false,
      confirmationManifest: preview.confirmationManifest,
      requireConfirmationManifest: true,
    });
    assert.equal(res.writeGuardSummary.appliedCount, 1);
    assert.equal(res.writeGuardSummary.conflictCount, 0);
    assert.equal((await prisma.chapter.findUniqueOrThrow({ where: { id: chapters[0].id } })).content, chapters[0].content);
    assert.equal((await prisma.chapter.findUniqueOrThrow({ where: { id: chapters[2].id } })).content, chapters[2].content);

    // Replaying the exact same manifest must be rejected with 409 and never mutate again.
    await store.updateChapter(novel.id, chapters[0].id, { content: "恢复后新写的第一章。" });
    await assert.rejects(
      () => app.restoreFromSnapshot(novel.id, snap.id, {
        preserveManualLocked: true,
        restoreVolumePlan: false,
        confirmationManifest: preview.confirmationManifest,
        requireConfirmationManifest: true,
      }),
      (err) => err instanceof AppError && err.statusCode === 409 && err.details?.code === "SNAPSHOT_RESTORE_MANIFEST_REPLAYED",
    );
    assert.equal((await prisma.chapter.findUniqueOrThrow({ where: { id: chapters[0].id } })).content, "恢复后新写的第一章。");
  }

  // Case 2: Edit ch3 (unlocked) between preview and confirm -> blocked with 409 + latestPreview, ch3 preserved, 0 out-of-scope writes
  {
    const { novel, chapters } = await seedBookWithVolumes("bug01-ch3-after-preview");
    const snap = await app.createNovelSnapshot(novel.id, "manual", "base-ch3");
    await store.updateChapter(novel.id, chapters[0].id, { content: "第一章修改稿。" });
    const preview = await app.previewRestoreFromSnapshot(novel.id, snap.id, {
      preserveManualLocked: true,
      restoreVolumePlan: false,
    });
    const beforeSnapshotCount = await prisma.novelSnapshot.count({ where: { novelId: novel.id } });

    // Edit chapter 3 after preview, before confirm.
    await store.updateChapter(novel.id, chapters[2].id, { content: "预览后新保存的第三章内容。" });

    await assert.rejects(
      () => app.restoreFromSnapshot(novel.id, snap.id, {
        preserveManualLocked: true,
        restoreVolumePlan: false,
        confirmationManifest: preview.confirmationManifest,
        requireConfirmationManifest: true,
      }),
      (err) => {
        assert.ok(err instanceof AppError);
        assert.equal(err.statusCode, 409);
        assert.equal(err.details?.code, "SNAPSHOT_RESTORE_PREVIEW_STALE");
        assert.ok(err.details?.latestPreview, "Must return refreshed latestPreview on scope expansion");
        assert.equal(err.details.latestPreview.confirmationManifest.targets.length, 2);
        return true;
      },
    );

    assert.equal((await prisma.chapter.findUniqueOrThrow({ where: { id: chapters[2].id } })).content, "预览后新保存的第三章内容。");
    assert.equal((await prisma.chapter.findUniqueOrThrow({ where: { id: chapters[0].id } })).content, "第一章修改稿。");
    assert.equal(await prisma.novelSnapshot.count({ where: { novelId: novel.id } }), beforeSnapshotCount, "Rejected restore must not create redundant backups");
  }

  // Case 3: ch3 was originally empty string -> newly written prose after preview must NEVER be reverted to empty
  {
    const { novel, chapters } = await seedBookWithVolumes("bug01-ch3-empty");
    await prisma.chapter.update({ where: { id: chapters[2].id }, data: { content: "" } });
    const snap = await app.createNovelSnapshot(novel.id, "manual", "base-ch3-empty");
    await store.updateChapter(novel.id, chapters[0].id, { content: "第一章修改稿。" });
    const preview = await app.previewRestoreFromSnapshot(novel.id, snap.id, {
      preserveManualLocked: true,
      restoreVolumePlan: false,
    });
    await store.updateChapter(novel.id, chapters[2].id, { content: "预览后从零写出的第三章完整新稿。" });

    await assert.rejects(
      () => app.restoreFromSnapshot(novel.id, snap.id, {
        preserveManualLocked: true,
        restoreVolumePlan: false,
        confirmationManifest: preview.confirmationManifest,
        requireConfirmationManifest: true,
      }),
      (err) => err instanceof AppError && err.statusCode === 409 && err.details?.code === "SNAPSHOT_RESTORE_PREVIEW_STALE",
    );
    assert.equal((await prisma.chapter.findUniqueOrThrow({ where: { id: chapters[2].id } })).content, "预览后从零写出的第三章完整新稿。");
  }

  // Case 4: Edit ch3 AND lock it after preview (with preserveManualLocked=true) -> unrelated locked edit kept, ch1 restored (1 / 0)
  {
    const { novel, chapters } = await seedBookWithVolumes("bug01-ch3-locked");
    const snap = await app.createNovelSnapshot(novel.id, "manual", "base-ch3-locked");
    await store.updateChapter(novel.id, chapters[0].id, { content: "第一章修改稿。" });
    const preview = await app.previewRestoreFromSnapshot(novel.id, snap.id, {
      preserveManualLocked: true,
      restoreVolumePlan: false,
    });
    await store.updateChapter(novel.id, chapters[2].id, { content: "预览后新保存并锁定的第三章。" });
    await store.setChapterProvenance(novel.id, chapters[2].id, { locked: true });

    const res = await app.restoreFromSnapshot(novel.id, snap.id, {
      preserveManualLocked: true,
      restoreVolumePlan: false,
      confirmationManifest: preview.confirmationManifest,
      requireConfirmationManifest: true,
    });
    assert.equal(res.writeGuardSummary.appliedCount, 1);
    assert.equal(res.writeGuardSummary.conflictCount, 0);
    assert.equal((await prisma.chapter.findUniqueOrThrow({ where: { id: chapters[0].id } })).content, chapters[0].content);
    assert.equal((await prisma.chapter.findUniqueOrThrow({ where: { id: chapters[2].id } })).content, "预览后新保存并锁定的第三章。");
  }

  // Case 5: Post-backup concurrent edit to ch3 -> kept and reported as conflict (1 / 1), backup readable
  {
    const { novel, chapters } = await seedBookWithVolumes("bug01-post-backup");
    const snap = await app.createNovelSnapshot(novel.id, "manual", "base-post-backup");
    await store.updateChapter(novel.id, chapters[0].id, { content: "第一章修改稿。" });
    const preview = await app.previewRestoreFromSnapshot(novel.id, snap.id, {
      preserveManualLocked: true,
      restoreVolumePlan: false,
    });

    const origCreate = app.createNovelSnapshot.bind(app);
    let injected = false;
    app.createNovelSnapshot = async (...args) => {
      const created = await origCreate(...args);
      if (!injected && String(args[2] ?? "").startsWith("before-restore-")) {
        injected = true;
        await store.updateChapter(novel.id, chapters[2].id, { content: "备份完成后并发保存的第三章。" });
      }
      return created;
    };
    let res;
    try {
      res = await app.restoreFromSnapshot(novel.id, snap.id, {
        preserveManualLocked: true,
        restoreVolumePlan: false,
        confirmationManifest: preview.confirmationManifest,
        requireConfirmationManifest: true,
      });
    } finally {
      app.createNovelSnapshot = origCreate;
    }
    assert.equal(injected, true);
    assert.equal(res.writeGuardSummary.appliedCount, 1);
    assert.equal(res.writeGuardSummary.conflictCount, 1);
    assert.equal((await prisma.chapter.findUniqueOrThrow({ where: { id: chapters[2].id } })).content, "备份完成后并发保存的第三章。");
    const backupCh1 = await app.getChapterSnapshot(novel.id, chapters[0].id, res.backupSnapshotId);
    assert.equal(backupCh1.content, "第一章修改稿。");
  }

  // Case 6: Outline/title/option change and missing manifest rejected cleanly
  {
    const { novel, chapters } = await seedBookWithVolumes("bug01-meta-drift");
    const snap = await app.createNovelSnapshot(novel.id, "manual", "base-drift");
    await store.updateChapter(novel.id, chapters[0].id, { content: "第一章修改稿。" });
    const preview = await app.previewRestoreFromSnapshot(novel.id, snap.id, {
      preserveManualLocked: true,
      restoreVolumePlan: false,
    });

    // Missing manifest when required
    await assert.rejects(
      () => app.restoreFromSnapshot(novel.id, snap.id, {
        preserveManualLocked: true,
        restoreVolumePlan: false,
        requireConfirmationManifest: true,
      }),
      (err) => err instanceof AppError && err.statusCode === 409 && err.details?.code === "SNAPSHOT_RESTORE_MANIFEST_REQUIRED",
    );

    // Changing restoreVolumePlan option compared to preview
    await assert.rejects(
      () => app.restoreFromSnapshot(novel.id, snap.id, {
        preserveManualLocked: true,
        restoreVolumePlan: true,
        confirmationManifest: preview.confirmationManifest,
        requireConfirmationManifest: true,
      }),
      (err) => err instanceof AppError && err.statusCode === 409 && err.details?.code === "SNAPSHOT_RESTORE_MANIFEST_OPTIONS_CHANGED",
    );

    // Editing outline after preview expands scope
    await prisma.novel.update({ where: { id: novel.id }, data: { outline: "预览后新改的大纲。" } });
    await assert.rejects(
      () => app.restoreFromSnapshot(novel.id, snap.id, {
        preserveManualLocked: true,
        restoreVolumePlan: false,
        confirmationManifest: preview.confirmationManifest,
        requireConfirmationManifest: true,
      }),
      (err) => err instanceof AppError && err.statusCode === 409 && err.details?.code === "SNAPSHOT_RESTORE_PREVIEW_STALE",
    );
    assert.equal((await prisma.novel.findUniqueOrThrow({ where: { id: novel.id } })).outline, "预览后新改的大纲。");
  }
});

test("BUG-02: post-restore sync and voice reverification failures are surfaced, persisted, and idempotently retryable", async () => {
  const app = new DefaultNovelApplicationServices();
  const store = new ManualChapterStore();
  const { novel, chapters } = await seedBookWithVolumes("bug02-followup");
  const snap = await app.createNovelSnapshot(novel.id, "manual", "base-followup");
  const ch3 = chapters[2];

  await store.updateChapter(novel.id, ch3.id, { content: "第三章改写版本：临时修改。" });
  const preview = await app.previewRestoreFromSnapshot(novel.id, snap.id, {
    preserveManualLocked: true,
    restoreVolumePlan: false,
  });

  // Inject failure ONLY for ch3's new artifact sync checkpoint write during restore
  const origUpsert = prisma.chapterArtifactSyncCheckpoint.upsert.bind(prisma.chapterArtifactSyncCheckpoint);
  let failedOnce = false;
  prisma.chapterArtifactSyncCheckpoint.upsert = async (args) => {
    if (!failedOnce && args?.create?.chapterId === ch3.id) {
      failedOnce = true;
      throw new Error("Simulated SQLite checkpoint write failure");
    }
    return origUpsert(args);
  };

  let restoreResult;
  try {
    restoreResult = await app.restoreFromSnapshot(novel.id, snap.id, {
      preserveManualLocked: true,
      restoreVolumePlan: false,
      confirmationManifest: preview.confirmationManifest,
      requireConfirmationManifest: true,
    });
  } finally {
    prisma.chapterArtifactSyncCheckpoint.upsert = origUpsert;
  }

  assert.equal(failedOnce, true);
  assert.equal((await prisma.chapter.findUniqueOrThrow({ where: { id: ch3.id } })).content, ch3.content);
  assert.equal(restoreResult.writeGuardSummary.appliedCount, 1);
  assert.equal(restoreResult.hasPostRestoreFailures, true);
  const failedSync = restoreResult.postRestoreFollowUps.find(
    (item) => item.chapterId === ch3.id && item.task === "chapter_artifact_sync",
  );
  assert.equal(failedSync?.status, "failed");
  assert.equal(failedSync?.retryable, true);
  assert.match(failedSync?.error ?? "", /Simulated SQLite checkpoint write failure/);

  // Durable pending record survives restart and is queryable
  const pendingBeforeRetry = await listPendingPostRestoreFollowUps(novel.id);
  assert.equal(pendingBeforeRetry.length, 1);
  assert.equal(pendingBeforeRetry[0].chapterId, ch3.id);

  // Retry safely queues missing sync job without mutating prose
  const retry1 = await app.retrySnapshotRestoreFollowUps(novel.id);
  assert.equal(retry1.remainingPendingCount, 0);
  assert.equal(
    retry1.results.find((item) => item.chapterId === ch3.id && item.task === "chapter_artifact_sync")?.status,
    "queued",
  );
  const jobCountAfterFirstRetry = await prisma.novelSideEffectJob.count({
    where: { novelId: novel.id, jobType: "chapter.manualSync" },
  });

  // Repeated retry for the same version is idempotent and does not duplicate jobs or mutate prose
  const retry2 = await app.retrySnapshotRestoreFollowUps(novel.id, [ch3.id]);
  assert.equal(retry2.remainingPendingCount, 0);
  assert.equal(
    retry2.results.find((item) => item.chapterId === ch3.id && item.task === "chapter_artifact_sync")?.status,
    "skipped",
  );
  assert.equal(
    await prisma.novelSideEffectJob.count({ where: { novelId: novel.id, jobType: "chapter.manualSync" } }),
    jobCountAfterFirstRetry,
  );

  // Also verify voice reverification failures are surfaced instead of swallowed
  await store.updateChapter(novel.id, ch3.id, { content: "第三章再次修改，测试声线复核失败。" });
  const preview2 = await app.previewRestoreFromSnapshot(novel.id, snap.id, {
    preserveManualLocked: true,
    restoreVolumePlan: false,
  });
  const origMindFindMany = prisma.characterMindSnapshot.findMany.bind(prisma.characterMindSnapshot);
  prisma.characterMindSnapshot.findMany = async () => {
    throw new Error("Simulated voice reverification DB error");
  };
  let voiceFailResult;
  try {
    voiceFailResult = await app.restoreFromSnapshot(novel.id, snap.id, {
      preserveManualLocked: true,
      restoreVolumePlan: false,
      confirmationManifest: preview2.confirmationManifest,
      requireConfirmationManifest: true,
    });
  } finally {
    prisma.characterMindSnapshot.findMany = origMindFindMany;
  }
  assert.equal(voiceFailResult.hasPostRestoreFailures, true);
  assert.equal(
    voiceFailResult.postRestoreFollowUps.find((item) => item.task === "voice_reverification")?.status,
    "failed",
  );
});

test("BUG-03: restored chapter suppresses stale recap during syncing/failure and filters stale summaries from next-chapter context", async () => {
  const app = new DefaultNovelApplicationServices();
  const store = new ManualChapterStore();
  const { novel, chapters } = await seedBookWithVolumes("bug03-stale-recap");
  const ch2 = chapters[1];
  const oldProse = "林晚走进茶馆，平静地听掌柜报账。";
  await prisma.chapter.update({ where: { id: ch2.id }, data: { content: oldProse } });
  const oldSnap = await app.createNovelSnapshot(novel.id, "manual", "before-lost-key");

  // New version introduces "钥匙丢了" and records summary + succeeded checkpoint for new version
  const newProse = "林晚惊觉钥匙丢了，连夜折返城东旧宅。";
  await store.updateChapter(novel.id, ch2.id, { content: newProse });
  const newHash = buildChapterArtifactContentHash(newProse);
  await prisma.chapterSummary.upsert({
    where: { chapterId: ch2.id },
    create: { novelId: novel.id, chapterId: ch2.id, summary: "林晚发现钥匙丢了，连夜搜查旧宅。" },
    update: { summary: "林晚发现钥匙丢了，连夜搜查旧宅。" },
  });
  await prisma.chapterArtifactSyncCheckpoint.upsert({
    where: {
      novelId_chapterId_contentHash_artifactType_syncMode: {
        novelId: novel.id,
        chapterId: ch2.id,
        contentHash: newHash,
        artifactType: MANUAL_CHAPTER_SYNC_TYPE,
        syncMode: "manual",
      },
    },
    create: {
      novelId: novel.id,
      chapterId: ch2.id,
      contentHash: newHash,
      artifactType: MANUAL_CHAPTER_SYNC_TYPE,
      syncMode: "manual",
      status: "succeeded",
      sourceType: "manual_chapter_save",
    },
    update: { status: "succeeded" },
  });

  // Path A: normal restore -> syncing status, stale recap MUST be null
  const preview = await app.previewRestoreFromSnapshot(novel.id, oldSnap.id, {
    preserveManualLocked: true,
    restoreVolumePlan: false,
  });
  await app.restoreFromSnapshot(novel.id, oldSnap.id, {
    preserveManualLocked: true,
    restoreVolumePlan: false,
    confirmationManifest: preview.confirmationManifest,
    requireConfirmationManifest: true,
  });

  const reportWhileSyncing = await readChapterChangeReport(novel.id, ch2.id);
  assert.equal(reportWhileSyncing.syncStatus, "syncing");
  assert.equal(reportWhileSyncing.recap, null, "Must not surface retracted '钥匙丢了' summary while syncing");

  // Downstream next-chapter context must NOT receive the stale summary either
  const rawSummaries = await prisma.chapterSummary.findMany({
    where: { novelId: novel.id, chapter: { order: { lt: 3 } } },
    include: { chapter: true },
  });
  const freshSummaries = await filterFreshChapterSummaries(novel.id, rawSummaries);
  assert.equal(
    freshSummaries.some((s) => s.summary.includes("钥匙丢了")),
    false,
    "Next-chapter context must filter out retracted chapter summary before resync completes",
  );

  // Late-arriving stale result for newHash must still not unlock recap for oldProse
  const oldHash = buildChapterArtifactContentHash(oldProse);
  const lateStaleCheck = buildChapterChangeReport({
    novelId: novel.id,
    chapter: { id: ch2.id, order: 2, title: ch2.title, content: oldProse, humanEditedAt: null, updatedAt: new Date() },
    summaryText: "林晚发现钥匙丢了，连夜搜查旧宅。",
    snapshot: null,
    checkpoints: [
      { contentHash: newHash, artifactType: MANUAL_CHAPTER_SYNC_TYPE, status: "succeeded", sourceStage: "manual_sync" },
    ],
    payoffItems: [],
    resourceItems: [],
    dialogueInfluences: [],
  });
  assert.equal(lateStaleCheck.syncStatus, "partial");
  assert.equal(lateStaleCheck.recap, null);

  // Once resync finishes for oldHash and updates summary, recap matches restored prose
  await prisma.chapterSummary.update({
    where: { chapterId: ch2.id },
    data: { summary: "林晚在茶馆平静核对账目。" },
  });
  await prisma.chapterArtifactSyncCheckpoint.update({
    where: {
      novelId_chapterId_contentHash_artifactType_syncMode: {
        novelId: novel.id,
        chapterId: ch2.id,
        contentHash: oldHash,
        artifactType: MANUAL_CHAPTER_SYNC_TYPE,
        syncMode: "manual",
      },
    },
    data: { status: "succeeded" },
  });
  const reportAfterComplete = await readChapterChangeReport(novel.id, ch2.id);
  assert.equal(reportAfterComplete.syncStatus, "complete");
  assert.equal(reportAfterComplete.recap, "林晚在茶馆平静核对账目。");

  const freshAfterComplete = await filterFreshChapterSummaries(
    novel.id,
    await prisma.chapterSummary.findMany({ where: { novelId: novel.id }, include: { chapter: true } }),
  );
  assert.equal(freshAfterComplete.some((s) => s.summary === "林晚在茶馆平静核对账目。"), true);
});

test("dialogue progress, expiry and context share the active manuscript order and stop on read errors", async () => {
  const { id: novelId } = await prisma.novel.create({ data: { title: "工作稿影响范围" } });
  const project = await prisma.manuscriptProject.create({ data: { novelId, status: "active" } });
  for (const [order, status] of [[-1, "inactive"], [6, "active"], [10, "archived"]]) {
    const chapter = await prisma.chapter.create({ data: { novelId, order, title: status, content: "prose-" + status } });
    await prisma.manuscriptUnit.create({ data: {
      projectId: project.id, chapterId: chapter.id, originalTitle: status, displayOrder: order, status,
    } });
  }
  const { id: characterId } = await prisma.character.create({ data: { novelId, name: "林晚", role: "主角" } });
  const influence = await prisma.characterDialogueInfluence.create({ data: {
    novelId, characterId, status: "active", summary: "试探", behaviorGuidance: "谨慎询问",
    targetStartChapterOrder: 2, targetEndChapterOrder: 4,
  } });
  const service = new CharacterDialogueService();
  const readStatus = async () => (await prisma.characterDialogueInfluence.findUniqueOrThrow({ where: { id: influence.id } })).status;
  const list = () => service.listCharacterInfluences(novelId, characterId);
  const context = () => service.loadPromptContext(novelId, characterId, []);
  assert.equal((await list())[0].status, "active");
  assert.equal(await readStatus(), "active");
  const scope = await service.checkInfluenceScope(novelId, characterId, "new-session");
  assert.equal(scope.latestCompletedChapterOrder, 1);
  assert.equal(scope.targetStartChapterOrder, 2);
  assert.equal(scope.targetEndChapterOrder, 4);
  const { recentEvents } = await context();
  assert.match(recentEvents, /第1章.*prose-active/);
  assert.doesNotMatch(recentEvents, /inactive|archived/);

  const original = prisma.manuscriptUnit.findMany;
  prisma.manuscriptUnit.findMany = async () => { throw new Error("directory read failed"); };
  try {
    await assert.rejects(context, /directory read failed/);
    await assert.rejects(list, /directory read failed/);
    assert.equal(await readStatus(), "active");
  } finally {
    prisma.manuscriptUnit.findMany = original;
  }
  await prisma.manuscriptUnit.updateMany({ where: { projectId: project.id, status: "active" }, data: { status: "inactive" } });
  assert.equal((await context()).recentEvents, "");
  assert.equal((await list())[0].status, "active");
});

test("BUG-04: character dialogue and next-chapter queries ignore empty/whitespace/null and 100 trailing placeholder chapters", async () => {
  const { novel, chapters } = await seedBookWithVolumes("bug04-empty-trailing");
  await prisma.chapter.update({ where: { id: chapters[0].id }, data: { content: "第一章正文：初入山门。" } });
  await prisma.chapter.update({ where: { id: chapters[1].id }, data: { content: "第二章正文：密室发现玉简。" } });
  await prisma.chapter.update({ where: { id: chapters[2].id }, data: { content: "第三章正文：坊市深夜遇伏。" } });

  const character = await prisma.character.create({
    data: { novelId: novel.id, name: "林晚", role: "主角" },
  });
  const dialogueService = new CharacterDialogueService();

  // Baseline: 0 trailing empty chapters -> ch3 & ch2
  const ctx0 = await dialogueService.loadPromptContext(novel.id, character.id, []);
  assert.match(ctx0.recentEvents, /第\s*3\s*章/);
  assert.match(ctx0.recentEvents, /第\s*2\s*章/);

  // Add 1 empty-string chapter, 1 whitespace chapter, 1 null chapter, plus 100 trailing empty placeholders
  const placeholderData = [
    { novelId: novel.id, order: 4, title: "空串占位", content: "" },
    { novelId: novel.id, order: 5, title: "纯空白占位", content: "   \n\t  " },
    { novelId: novel.id, order: 6, title: "空值占位", content: null },
  ];
  for (let order = 7; order <= 106; order += 1) {
    placeholderData.push({
      novelId: novel.id,
      order,
      title: `占位第${order}章`,
      content: order % 2 === 0 ? "" : "   \n",
    });
  }
  await prisma.chapter.createMany({ data: placeholderData });

  const ctx103 = await dialogueService.loadPromptContext(novel.id, character.id, []);
  assert.match(ctx103.recentEvents, /第\s*3\s*章/);
  assert.match(ctx103.recentEvents, /第\s*2\s*章/);
  assert.doesNotMatch(ctx103.recentEvents, /占位/);

  // Adjacent GenerationContextAssembler path: findRecentNonEmptyChapters before order 107 returns ch3
  const prevForNext = await findRecentNonEmptyChapters({
    novelId: novel.id,
    limit: 1,
    beforeOrder: 107,
  });
  assert.equal(prevForNext.length, 1);
  assert.equal(prevForNext[0].order, 3);
  assert.match(prevForNext[0].content, /坊市深夜遇伏/);

  // Reordering chapters still selects highest-order non-empty chapters
  await prisma.chapter.update({ where: { id: chapters[0].id }, data: { order: 200 } });
  const ctxReordered = await dialogueService.loadPromptContext(novel.id, character.id, []);
  assert.match(ctxReordered.recentEvents, /第\s*200\s*章/);
  assert.match(ctxReordered.recentEvents, /第\s*3\s*章/);

  // Book with only 1 written chapter returns only that 1; book with 0 written chapters keeps fallback text
  const sparseNovel = await prisma.novel.create({ data: { title: "稀疏测试书", directorVersion: "v2" } });
  const sparseChar = await prisma.character.create({ data: { novelId: sparseNovel.id, name: "顾沉", role: "主角" } });
  await prisma.chapter.createMany({
    data: [
      { novelId: sparseNovel.id, order: 1, title: "空章1", content: "" },
      { novelId: sparseNovel.id, order: 2, title: "空章2", content: "  " },
    ],
  });
  const ctxNone = await dialogueService.loadPromptContext(sparseNovel.id, sparseChar.id, []);
  assert.equal(ctxNone.recentEvents, "");
  assert.match(ctxNone.mind, /尚未开写正文/);

  await prisma.chapter.updateMany({
    where: { novelId: sparseNovel.id, order: 1 },
    data: { content: "唯一一章有效正文。" },
  });
  const ctxOne = await dialogueService.loadPromptContext(sparseNovel.id, sparseChar.id, []);
  assert.match(ctxOne.recentEvents, /第\s*1\s*章/);
  assert.doesNotMatch(ctxOne.recentEvents, /第\s*2\s*章/);
});

test("BUG-05: snapshot list, restore preview, and book history report consistent entry/written counts and truthful world-slice scope", async () => {
  const app = new DefaultNovelApplicationServices();
  const { novel, chapters } = await seedBookWithVolumes("bug05-coverage");

  // 3 chapters total: 2 written, 1 empty string + world slice JSON
  await prisma.chapter.update({ where: { id: chapters[0].id }, data: { content: "第一章有效正文。" } });
  await prisma.chapter.update({ where: { id: chapters[1].id }, data: { content: "第二章有效正文。" } });
  await prisma.chapter.update({ where: { id: chapters[2].id }, data: { content: "" } });
  await prisma.novel.update({
    where: { id: novel.id },
    data: {
      storyWorldSliceJson: JSON.stringify({ title: "青云坊市切片", summary: "坊市灵石交易规则" }),
      storyWorldSliceSchemaVersion: 1,
    },
  });

  const created = await app.createNovelSnapshot(novel.id, "manual", "two-written-one-empty");
  const listed = await app.listNovelSnapshots(novel.id);
  const listedSnap = listed.find((s) => s.id === created.id);
  const preview = await app.previewRestoreFromSnapshot(novel.id, created.id, {
    preserveManualLocked: true,
    restoreVolumePlan: true,
  });
  const history = await readDirectorBookHistory(novel.id);
  const historySnap = history.snapshots.find((s) => s.id === created.id);

  assert.ok(listedSnap?.meta?.coverage);
  assert.equal(listedSnap.meta.coverage.chapterEntryCount, 3);
  assert.equal(listedSnap.meta.coverage.writtenChapterCount, 2);
  assert.equal(listedSnap.meta.coverage.emptyChapterCount, 1);
  assert.equal(listedSnap.meta.coverage.hasVolumePlan, true);
  assert.equal(listedSnap.meta.coverage.hasWorldSliceChecksum, true);

  // Scope summary must distinguish entries vs written prose and clarify checksum-only world slice
  for (const summary of [listedSnap.meta.scopeSummary, preview.snapshot.meta.scopeSummary, historySnap?.scopeSummary]) {
    assert.match(summary ?? "", /3 章条目（2 章有正文）/);
    assert.match(summary ?? "", /1 卷规划/);
    assert.match(summary ?? "", /世界切片仅含校验摘要/);
    assert.doesNotMatch(summary ?? "", /3 章正文/);
  }

  // Book history & restore preview must agree on counts and note
  assert.equal(preview.coverage.chapterEntryCount, 3);
  assert.equal(preview.coverage.writtenChapterCount, 2);
  assert.equal(historySnap?.chapterEntryCount, 3);
  assert.equal(historySnap?.coveredChapterCount, 2);
  assert.equal(historySnap?.writtenChapterCount, 2);
  assert.equal(historySnap?.scopeNote, preview.coverage.scopeNote);
  assert.match(historySnap?.scopeNote ?? "", /仅用于变更比对，不含完整世界设定/);

  // Directory-only legacy v1 snapshot must report 0 written chapters and missing volume plan
  const legacyDirOnly = buildDirectorBookHistory({
    novelId: novel.id,
    currentChapters: [],
    snapshots: [
      {
        id: "legacy-empty",
        novelId: novel.id,
        label: "仅目录旧快照",
        triggerType: "manual",
        createdAt: new Date("2026-12-10T00:00:00.000Z"),
        snapshotData: JSON.stringify({
          outline: null,
          chapters: [
            { id: "c1", order: 1, title: "一", content: "" },
            { id: "c2", order: 2, title: "二", content: "   " },
            { id: "c3", order: 3, title: "三", content: null },
          ],
        }),
      },
    ],
  });
  assert.equal(legacyDirOnly.snapshots[0].chapterEntryCount, 3);
  assert.equal(legacyDirOnly.snapshots[0].coveredChapterCount, 0);
  assert.equal(legacyDirOnly.snapshots[0].writtenChapterCount, 0);
  assert.equal(legacyDirOnly.snapshots[0].hasVolumePlan, false);
  assert.match(legacyDirOnly.snapshots[0].scopeNote, /均无正文/);
  assert.match(legacyDirOnly.snapshots[0].scopeNote, /分卷与章纲规划/);
});

async function withSnapshotRoutesServer(novelService, run) {
  const app = express();
  app.use(express.json());
  const router = express.Router();
  registerNovelSnapshotCharacterRoutes({
    router,
    novelService,
    idParamsSchema: z.object({ id: z.string().trim().min(1) }),
    characterParamsSchema: z.object({ id: z.string().trim().min(1), charId: z.string().trim().min(1) }),
    characterSchema: z.any(),
    updateCharacterSchema: z.any(),
    characterTimelineSyncSchema: z.any(),
    llmGenerateSchema: z.any(),
    forwardBusinessError: () => false,
  });
  app.use("/api/novels", router);
  app.use(errorHandler);
  const server = app.listen(0);
  await once(server, "listening");
  try {
    return await run(`http://127.0.0.1:${server.address().port}`);
  } finally {
    server.close();
    await once(server, "close");
  }
}

test("restore keeps the HTTP 409 conflict and its details when refreshing the preview fails", async (t) => {
  const drift = {
    code: "SNAPSHOT_RESTORE_PREVIEW_STALE",
    reason: "书稿已变化，请重新预览。",
    details: ["第一章的正文已修改。"],
  };
  const previewError = new Error("internal preview query failed");
  const warn = t.mock.method(console, "warn", () => {});
  const loadPreview = t.mock.fn(async () => { throw previewError; });
  await rejectRestoreDrift(null, loadPreview);
  assert.equal(loadPreview.mock.callCount(), 0);
  await withSnapshotRoutesServer({
    restoreFromSnapshot: () => rejectRestoreDrift(drift, loadPreview),
  }, async (base) => {
    const response = await fetch(`${base}/api/novels/book/snapshots/restore`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ snapshotId: "before-edit" }),
    });
    const body = await response.json();
    assert.equal(response.status, 409);
    assert.equal(body.success, false);
    assert.equal(body.code, drift.code);
    assert.deepEqual(body.driftDetails, drift.details);
    assert.equal(Object.hasOwn(body, "latestPreview"), false);
    assert.ok(!JSON.stringify(body).includes(previewError.message));
  });
  assert.equal(loadPreview.mock.callCount(), 1);
  assert.ok(warn.mock.calls.some(({ arguments: args }) => args[1]?.error === previewError));
});

test("PR #420 review: HTTP 409 restore responses preserve code, driftDetails, and latestPreview, and pending follow-ups are queryable via HTTP & NovelService facade", async () => {
  const facade = new NovelService(new DefaultNovelApplicationServices());
  assert.equal(typeof facade.listPendingSnapshotRestoreFollowUps, "function");
  assert.equal(typeof facade.retrySnapshotRestoreFollowUps, "function");
  const store = new ManualChapterStore();

  await withSnapshotRoutesServer(facade, async (base) => {
    const { novel, chapters } = await seedBookWithVolumes("pr420-http-409");
    const snap = await facade.createNovelSnapshot(novel.id, "manual", "http-base");
    await store.updateChapter(novel.id, chapters[0].id, { content: "HTTP 测试第一章改稿。" });

    const previewRes = await fetch(`${base}/api/novels/${novel.id}/snapshots/${snap.id}/restore-preview?preserveManualLocked=true&restoreVolumePlan=false`);
    assert.equal(previewRes.status, 200);
    const previewJson = await previewRes.json();
    const manifest = previewJson.data.confirmationManifest;
    assert.equal(manifest.targets.length, 1);

    // Mutate chapter 3 after preview -> HTTP 409 must include top-level code, driftDetails, and latestPreview
    await store.updateChapter(novel.id, chapters[2].id, { content: "HTTP 预览后新增第三章内容。" });
    const staleRes = await fetch(`${base}/api/novels/${novel.id}/snapshots/restore`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        snapshotId: snap.id,
        preserveManualLocked: true,
        restoreVolumePlan: false,
        skipUnchanged: true,
        confirmationManifest: manifest,
      }),
    });
    assert.equal(staleRes.status, 409);
    const staleBody = await staleRes.json();
    assert.equal(staleBody.success, false);
    assert.equal(staleBody.code, "SNAPSHOT_RESTORE_PREVIEW_STALE");
    assert.ok(Array.isArray(staleBody.driftDetails) && staleBody.driftDetails.length > 0);
    assert.ok(staleBody.latestPreview?.confirmationManifest);
    assert.equal(staleBody.latestPreview.confirmationManifest.targets.length, 2);

    // Apply with latestPreview manifest -> 200 OK
    const freshManifest = staleBody.latestPreview.confirmationManifest;
    const restoreRes = await fetch(`${base}/api/novels/${novel.id}/snapshots/restore`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        snapshotId: snap.id,
        preserveManualLocked: true,
        restoreVolumePlan: false,
        skipUnchanged: true,
        confirmationManifest: freshManifest,
      }),
    });
    assert.equal(restoreRes.status, 200);

    // Replaying the consumed manifest -> HTTP 409 with top-level SNAPSHOT_RESTORE_MANIFEST_REPLAYED
    const replayRes = await fetch(`${base}/api/novels/${novel.id}/snapshots/restore`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        snapshotId: snap.id,
        preserveManualLocked: true,
        restoreVolumePlan: false,
        skipUnchanged: true,
        confirmationManifest: freshManifest,
      }),
    });
    assert.equal(replayRes.status, 409);
    const replayBody = await replayRes.json();
    assert.equal(replayBody.code, "SNAPSHOT_RESTORE_MANIFEST_REPLAYED");

    // Simulate a persisted post-restore follow-up failure and verify reloadable GET + retry POST
    const { novel: novel2, chapters: chapters2 } = await seedBookWithVolumes("pr420-http-pending-followups");
    const snap2 = await facade.createNovelSnapshot(novel2.id, "manual", "followup-base");
    await store.updateChapter(novel2.id, chapters2[2].id, { content: "待触发失败补做的第三章改稿。" });
    const preview2 = await facade.previewRestoreFromSnapshot(novel2.id, snap2.id, {
      preserveManualLocked: true,
      restoreVolumePlan: false,
    });

    const originalUpsert = prisma.chapterArtifactSyncCheckpoint.upsert;
    prisma.chapterArtifactSyncCheckpoint.upsert = async (args) => {
      if (args?.where?.novelId_chapterId_contentHash_artifactType_syncMode?.chapterId === chapters2[2].id) {
        throw new Error("simulated pending followup write error");
      }
      return originalUpsert.call(prisma.chapterArtifactSyncCheckpoint, args);
    };
    try {
      const restore2 = await facade.restoreFromSnapshot(novel2.id, snap2.id, {
        preserveManualLocked: true,
        restoreVolumePlan: false,
        confirmationManifest: preview2.confirmationManifest,
        requireConfirmationManifest: true,
      });
      assert.equal(restore2.hasPostRestoreFailures, true);
    } finally {
      prisma.chapterArtifactSyncCheckpoint.upsert = originalUpsert;
    }

    const pendingRes = await fetch(`${base}/api/novels/${novel2.id}/snapshots/pending-followups`);
    assert.equal(pendingRes.status, 200);
    const pendingJson = await pendingRes.json();
    assert.equal(pendingJson.data.length, 1);
    assert.equal(pendingJson.data[0].chapterId, chapters2[2].id);
    assert.equal(pendingJson.data[0].task, "chapter_artifact_sync");
    assert.equal(pendingJson.data[0].status, "failed");

    const retryRes = await fetch(`${base}/api/novels/${novel2.id}/snapshots/retry-followups`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chapterIds: [chapters2[2].id] }),
    });
    assert.equal(retryRes.status, 200);
    const retryJson = await retryRes.json();
    assert.equal(retryJson.data.remainingPendingCount, 0);

    const pendingAfter = await fetch(`${base}/api/novels/${novel2.id}/snapshots/pending-followups`);
    assert.equal(pendingAfter.status, 200);
    const pendingAfterJson = await pendingAfter.json();
    assert.deepEqual(pendingAfterJson.data, []);
  });
});

test("PR #420 review: chapter summary freshness ignores non-summary checkpoints like quality_gate_acceptance", async () => {
  const { novel, chapters } = await seedBookWithVolumes("pr420-summary-freshness-filter");
  const chapter = chapters[0];
  const oldProse = "旧正文：钥匙还在抽屉里。";
  const newProse = "新正文：钥匙已经在雨夜丢失。";
  await prisma.chapter.update({
    where: { id: chapter.id },
    data: { content: newProse },
  });
  const summary = await prisma.chapterSummary.create({
    data: {
      novelId: novel.id,
      chapterId: chapter.id,
      summary: "旧摘要：钥匙还在抽屉里。",
      keyEvents: "[]",
      characterStates: "[]",
    },
  });

  // Old manual sync succeeded for oldProse; only non-summary checkpoints succeeded for newProse
  await prisma.chapterArtifactSyncCheckpoint.createMany({
    data: [
      {
        novelId: novel.id,
        chapterId: chapter.id,
        contentHash: buildChapterArtifactContentHash(oldProse),
        artifactType: MANUAL_CHAPTER_SYNC_TYPE,
        syncMode: "manual",
        status: "succeeded",
      },
      {
        novelId: novel.id,
        chapterId: chapter.id,
        contentHash: buildChapterArtifactContentHash(newProse),
        artifactType: "quality_gate_acceptance",
        syncMode: "request_v2_test",
        status: "succeeded",
      },
      {
        novelId: novel.id,
        chapterId: chapter.id,
        contentHash: buildChapterArtifactContentHash(newProse),
        artifactType: "chapter_execution_continuity:v1",
        syncMode: "review",
        status: "succeeded",
      },
    ],
  });

  const beforeBoundary = await filterFreshChapterSummaries(novel.id, [
    {
      chapterId: chapter.id,
      updatedAt: summary.updatedAt,
      chapter: { id: chapter.id, content: newProse, humanEditedAt: null },
    },
  ]);
  assert.equal(beforeBoundary.length, 0, "Non-summary checkpoints must not mark stale chapter summary as fresh");

  // Once a real summary/boundary checkpoint succeeds for newProse, freshness passes
  await prisma.chapterArtifactSyncCheckpoint.create({
    data: {
      novelId: novel.id,
      chapterId: chapter.id,
      contentHash: buildChapterArtifactContentHash(newProse),
      artifactType: CHAPTER_ARTIFACT_BOUNDARY_TYPE,
      syncMode: "adaptive",
      status: "succeeded",
    },
  });
  const afterBoundary = await filterFreshChapterSummaries(novel.id, [
    {
      chapterId: chapter.id,
      updatedAt: summary.updatedAt,
      chapter: { id: chapter.id, content: newProse, humanEditedAt: null },
    },
  ]);
  assert.equal(afterBoundary.length, 1, "Boundary sync checkpoint for current prose must mark summary fresh");
});
