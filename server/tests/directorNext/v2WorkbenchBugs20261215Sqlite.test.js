const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const Sqlite = require("better-sqlite3");
const { fullSchemaSql } = require("../production/persistence/sqliteFixture.cjs");

const database = join(mkdtempSync(join(tmpdir(), "v2-workbench-bugs-20261215-")), "isolated.sqlite");
const sqlite = new Sqlite(database);
sqlite.exec(fullSchemaSql());
sqlite.close();
process.env.DATABASE_URL = `file:${database}`;
process.env.AI_NOVEL_DATABASE_MODE = "sqlite";

const { prisma } = require("../../dist/db/prisma");
const { AppError } = require("../../dist/middleware/errorHandler");
const { ManualChapterStore } = require("../../dist/services/novel/chapterEditor/persistence/ManualChapterStore");
const { MANUAL_CHAPTER_SYNC_TYPE } = require("../../dist/services/novel/chapterEditor/synchronization/ManualChapterSyncStore");
const { DefaultNovelApplicationServices } = require("../../dist/services/novel/application/NovelApplicationServices");
const { buildChapterArtifactContentHash } = require("../../dist/services/novel/runtime/artifactSync/ChapterArtifactContentVersion");
const { filterFreshChapterSummaries } = require("../../dist/services/novel/runtime/artifactSync/chapterSummaryFreshness");
const { findRecentNonEmptyChapters } = require("../../dist/services/novel/runtime/nonEmptyChapterQuery");
const { listPendingPostRestoreFollowUps } = require("../../dist/services/novel/snapshot/snapshotPostRestoreFollowUp");
const { CharacterDialogueService } = require("../../dist/services/novel/characterDialogue/CharacterDialogueService");
const { readChapterChangeReport, buildChapterChangeReport } = require("../../dist/app/director/workspace/chapterChangeReport");
const { readDirectorBookHistory, buildDirectorBookHistory } = require("../../dist/app/director/workspace/bookHistory");
const { seedBookWithVolumes } = require("./issue415VolumeFixture.cjs");

test.after(async () => {
  await prisma.$disconnect();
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
