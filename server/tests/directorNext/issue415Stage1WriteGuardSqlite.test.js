const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const Sqlite = require("better-sqlite3");
const { fullSchemaSql } = require("../production/persistence/sqliteFixture.cjs");

const database = join(mkdtempSync(join(tmpdir(), "issue-415-stage1-")), "isolated.sqlite");
const sqlite = new Sqlite(database);
sqlite.exec(fullSchemaSql());
sqlite.close();
process.env.DATABASE_URL = `file:${database}`;
process.env.AI_NOVEL_DATABASE_MODE = "sqlite";

const { prisma } = require("../../dist/db/prisma");
const { AppError } = require("../../dist/middleware/errorHandler");
const { NovelVolumeService } = require("../../dist/services/novel/volume/NovelVolumeService");
const { buildVolumeWorkspaceDocument } = require("../../dist/services/novel/volume/volumeWorkspaceDocument");
const { persistActiveVolumeWorkspace } = require("../../dist/services/novel/volume/volumeWorkspacePersistence");
const { ManualChapterStore } = require("../../dist/services/novel/chapterEditor/persistence/ManualChapterStore");
const { buildChapterArtifactContentHash } = require("../../dist/services/novel/runtime/artifactSync/ChapterArtifactContentVersion");
const { DefaultNovelApplicationServices } = require("../../dist/services/novel/application/NovelApplicationServices");
const { executeBookEditOperations } = require("../../dist/app/director/bookEditAgent/applyPlan");
const { encodeAttributedVoiceQuote } = require("../../dist/services/novel/characterDialogue/voiceContext");
const promptRunner = require("../../dist/prompting/core/promptRunner");

test.after(async () => {
  await prisma.$disconnect();
});

async function seedBookWithVolumes(tag) {
  const novel = await prisma.novel.create({
    data: {
      title: `阶段1测试作品-${tag}`,
      outline: "原始作品大纲",
      structuredOutline: "原始结构化大纲",
      storyWorldSliceJson: JSON.stringify({ title: "青云坊市切片", summary: "坊市灵植交易边界" }),
    },
  });

  const c1 = await prisma.chapter.create({
    data: {
      novelId: novel.id,
      order: 1,
      title: "第一章 原名",
      content: "程秩低声说：“这批灵谷不能现在出手。”\n窗外雨声渐密。",
      expectation: "第一章摘要",
    },
  });
  const c2 = await prisma.chapter.create({
    data: {
      novelId: novel.id,
      order: 2,
      title: "第二章 原名",
      content: "",
      expectation: "第二章原摘要",
    },
  });
  const c3 = await prisma.chapter.create({
    data: {
      novelId: novel.id,
      order: 3,
      title: "第三章 原名",
      content: "第三章保持不变的正文。",
      expectation: "第三章原摘要",
    },
  });

  const volumeId = `vol-${tag}`;
  const doc = buildVolumeWorkspaceDocument({
    novelId: novel.id,
    volumes: [
      {
        id: volumeId,
        novelId: novel.id,
        sortOrder: 1,
        title: "第一卷 坊市起势",
        summary: "第一卷原简介",
        openPayoffs: [],
        status: "active",
        chapters: [
          {
            id: `plan-${tag}-1`,
            volumeId,
            chapterId: c1.id,
            chapterOrder: 1,
            title: c1.title,
            summary: "第一章摘要",
            payoffRefs: [],
          },
          {
            id: `plan-${tag}-2`,
            volumeId,
            chapterId: c2.id,
            chapterOrder: 2,
            title: c2.title,
            summary: "第二章原摘要",
            payoffRefs: [],
          },
          {
            id: `plan-${tag}-3`,
            volumeId,
            chapterId: c3.id,
            chapterOrder: 3,
            title: c3.title,
            summary: "第三章原摘要",
            payoffRefs: [],
          },
        ],
      },
    ],
  });

  const version = await prisma.volumePlanVersion.create({
    data: {
      novelId: novel.id,
      version: 1,
      status: "active",
      contentJson: JSON.stringify(doc),
    },
  });
  const syncedDoc = { ...doc, activeVersionId: version.id };
  await prisma.volumePlanVersion.update({
    where: { id: version.id },
    data: { contentJson: JSON.stringify(syncedDoc) },
  });
  await prisma.$transaction(async (tx) => {
    await persistActiveVolumeWorkspace(tx, novel.id, syncedDoc, version.id);
  });

  return { novel, chapters: [c1, c2, c3], volumeId, version };
}

test("Stage 1: delayed title polish preserves concurrent author edits and returns structured writeGuardSummary", async (t) => {
  const { novel, chapters, volumeId } = await seedBookWithVolumes("polish");
  const volumeService = new NovelVolumeService();

  let releasePrompt;
  const promptStarted = new Promise((resolve) => {
    t.mock.method(promptRunner, "runStructuredPrompt", async () => {
      resolve();
      await new Promise((r) => { releasePrompt = r; });
      return {
        output: {
          chapters: [
            { chapterOrder: 2, title: "AI 建议的第二章标题", needsPolish: true },
          ],
        },
      };
    });
  });

  const polishPromise = volumeService.polishChapterTitles(novel.id, volumeId, {
    chapterOrders: [2],
  });
  await promptStarted;

  // Author edits chapter 2 title directly in workspace while model is still running.
  const latestWorkspace = await volumeService.getVolumes(novel.id, { hydrateCanonical: false });
  latestWorkspace.volumes[0].chapters[1].title = "作者等待期间手改的标题";
  await volumeService.updateVolumes(novel.id, { volumes: latestWorkspace.volumes });

  releasePrompt();
  const result = await polishPromise;

  assert.equal(result.polishedCount, 0);
  assert.equal(result.skippedOrders.length, 1);
  assert.equal(result.skippedOrders[0].reason, "modified_concurrently");
  assert.equal(result.writeGuardSummary.source, "title_polish");
  assert.equal(result.writeGuardSummary.appliedCount, 0);
  assert.equal(result.writeGuardSummary.skippedCount, 1);
  assert.equal(result.writeGuardSummary.items[0].currentValue, "作者等待期间手改的标题");
  assert.equal(result.writeGuardSummary.items[0].proposedValue, "AI 建议的第二章标题");
  assert.equal(result.writeGuardSummary.items[0].canRegenerate, true);

  const afterWorkspace = await volumeService.getVolumes(novel.id, { hydrateCanonical: false });
  assert.equal(afterWorkspace.volumes[0].chapters[1].title, "作者等待期间手改的标题");
  const ch2 = await prisma.chapter.findUnique({ where: { id: chapters[1].id } });
  assert.notEqual(ch2.title, "AI 建议的第二章标题");
});

test("Stage 1: partial rewrite respects expectedContentHash and human_locked with writeGuardSummary", async () => {
  const { novel, chapters } = await seedBookWithVolumes("rewrite");
  const store = new ManualChapterStore();
  const chapter = chapters[0];
  const initialHash = buildChapterArtifactContentHash(chapter.content);

  // Concurrent manual edit happens before the delayed rewrite candidate is applied.
  await store.updateChapter(novel.id, chapter.id, {
    content: "作者刚刚手改的新正文内容。",
    expectedContentHash: initialHash,
  });

  // Applying stale rewrite using old hash must fail with 409 and writeGuardSummary.
  await assert.rejects(
    () => store.updateChapter(novel.id, chapter.id, {
      content: "过期局部重写结果",
      expectedContentHash: initialHash,
    }),
    (error) => {
      assert.ok(error instanceof AppError);
      assert.equal(error.statusCode, 409);
      assert.equal(error.details?.writeGuardSummary?.source, "partial_rewrite");
      assert.equal(error.details?.writeGuardSummary?.conflictCount, 1);
      assert.equal(error.details?.writeGuardSummary?.items[0]?.canRegenerate, true);
      return true;
    },
  );

  // Lock chapter and verify locked edit is rejected with manual_locked writeGuardSummary.
  await store.setChapterProvenance(novel.id, chapter.id, { locked: true });
  await assert.rejects(
    () => store.updateChapter(novel.id, chapter.id, {
      content: "尝试覆写已锁定正文",
    }),
    (error) => {
      assert.ok(error instanceof AppError);
      assert.equal(error.statusCode, 409);
      assert.equal(error.details?.writeGuardSummary?.items[0]?.reason, "manual_locked");
      assert.equal(error.details?.writeGuardSummary?.items[0]?.manualLocked, true);
      return true;
    },
  );
});

test("Stage 1: AI book edit deduplicates repeated apply and attaches writeGuardSummary on conflict", async () => {
  const { novel } = await seedBookWithVolumes("bookedit");
  const character = await prisma.character.create({
    data: {
      novelId: novel.id,
      name: "程秩",
      role: "主角",
      currentGoal: "在宗门站稳脚跟",
    },
  });

  const scopeKey = JSON.stringify(["director-book-edit", novel.id]);
  const planPayload = {
    planId: "plan-edit-1",
    summary: "调整主角目标为经营灵植铺",
    operations: [
      {
        id: "op-char-goal",
        targetType: "character",
        characterId: character.id,
        characterName: character.name,
        field: "currentGoal",
        label: "当前目标",
        before: "在宗门站稳脚跟",
        after: "独自在坊市经营灵植铺",
        reason: "作者明确放弃入宗路线",
      },
    ],
    writtenChapterImpacts: [],
    appliedOperationIds: [],
    status: "proposed",
  };
  const turn = await prisma.agentConversationTurn.create({
    data: {
      id: "turn-edit-1",
      scopeKey,
      contextVersion: "v1",
      requestText: "主角改为开灵植铺",
      replyText: "已生成方案",
      status: "completed",
      resultPayloadJson: JSON.stringify(planPayload),
    },
  });

  // First apply succeeds and reports appliedCount=1.
  const first = await executeBookEditOperations({
    novelId: novel.id,
    turnId: turn.id,
    scopeKey,
    operationIds: ["op-char-goal"],
  });
  assert.deepEqual(first.appliedIds, ["op-char-goal"]);
  assert.equal(first.writeGuardSummary?.appliedCount, 1);
  assert.equal(first.writeGuardSummary?.skippedCount, 0);

  // Repeated submit does not duplicate write and marks skipped in writeGuardSummary.
  const second = await executeBookEditOperations({
    novelId: novel.id,
    turnId: turn.id,
    scopeKey,
    operationIds: ["op-char-goal"],
  });
  assert.deepEqual(second.appliedIds, []);
  assert.deepEqual(second.skippedIds, ["op-char-goal"]);
  assert.equal(second.writeGuardSummary?.appliedCount, 0);
  assert.equal(second.writeGuardSummary?.skippedCount, 1);
  assert.equal(second.writeGuardSummary?.items[0]?.reason, "duplicate_or_noop");

  // Second plan with stale `before` triggers 409 with structured writeGuardSummary.
  const staleTurn = await prisma.agentConversationTurn.create({
    data: {
      id: "turn-edit-2",
      scopeKey,
      contextVersion: "v1",
      requestText: "再次修改目标",
      replyText: "旧基线方案",
      status: "completed",
      resultPayloadJson: JSON.stringify({ ...planPayload, planId: "plan-edit-2" }),
    },
  });
  await assert.rejects(
    () => executeBookEditOperations({
      novelId: novel.id,
      turnId: staleTurn.id,
      scopeKey,
      operationIds: ["op-char-goal"],
    }),
    (error) => {
      assert.ok(error instanceof AppError);
      assert.equal(error.statusCode, 409);
      assert.equal(error.details?.writeGuardSummary?.source, "book_edit");
      assert.equal(error.details?.writeGuardSummary?.conflictCount, 1);
      assert.equal(error.details?.writeGuardSummary?.items[0]?.currentValue, "独自在坊市经营灵植铺");
      return true;
    },
  );
});

test("Stage 1: snapshot preview is read-only and guarded restore protects manual locks and unchanged chapters", async () => {
  const { novel, chapters } = await seedBookWithVolumes("snapshot");
  const appServices = new DefaultNovelApplicationServices();
  const store = new ManualChapterStore();

  // Seed a character with a verified voice sample anchored to chapter 1 and chapter 2.
  const character = await prisma.character.create({
    data: {
      novelId: novel.id,
      name: "程秩",
      role: "主角",
    },
  });
  // Write prose into chapter 2 before snapshot so we can test rollback + voice impact.
  await prisma.chapter.update({
    where: { id: chapters[1].id },
    data: { content: "程秩淡淡道：“账本上的灵石一分都不能少。”" },
  });
  const snapCh2 = await prisma.chapter.findUnique({ where: { id: chapters[1].id } });
  const encodedQuote = encodeAttributedVoiceQuote(
    "账本上的灵石一分都不能少。",
    snapCh2.content,
    "程秩淡淡道",
  );
  await prisma.characterMindSnapshot.create({
    data: {
      novelId: novel.id,
      characterId: character.id,
      sourceChapterId: chapters[1].id,
      sourceType: "chapter_artifact",
      currentInterpretation: "核查坊市账目",
      evidenceJson: JSON.stringify([encodedQuote]),
      isCurrent: true,
    },
  });

  // Create baseline snapshot.
  const baselineSnapshot = await appServices.createNovelSnapshot(
    novel.id,
    "manual",
    "稳定基线版本",
    { source: "manual", scopeSummary: "全书稳定基线" },
  );
  assert.equal(baselineSnapshot.meta?.schemaVersion, 2);
  assert.equal(baselineSnapshot.meta?.source, "manual");

  // Mutate after snapshot:
  // 1) Chapter 1: author edits & locks it (human_locked).
  await store.updateChapter(novel.id, chapters[0].id, {
    content: "作者精修并锁定的第一章正文。",
  });
  await store.setChapterProvenance(novel.id, chapters[0].id, { locked: true });
  // 2) Chapter 2: author edits (not locked) while keeping the same voice quote for preview check.
  await prisma.chapter.update({
    where: { id: chapters[1].id },
    data: { content: "程秩淡淡道：“账本上的灵石一分都不能少。”\n后新增的待回退段落。" },
  });
  // 3) Chapter 3: untouched (should be skipped during restore).
  const beforeSnapshotsCount = await prisma.novelSnapshot.count({ where: { novelId: novel.id } });

  // Preview must be read-only and surface locked items, voice impacts, world slice & writeGuardSummary.
  const preview = await appServices.previewRestoreFromSnapshot(novel.id, baselineSnapshot.id, {
    preserveManualLocked: true,
    restoreVolumePlan: true,
  });
  const afterPreviewSnapshotsCount = await prisma.novelSnapshot.count({ where: { novelId: novel.id } });
  assert.equal(afterPreviewSnapshotsCount, beforeSnapshotsCount, "Preview must not create backup snapshots or mutate DB");

  const ch1Impact = preview.chapterImpacts.find((item) => item.chapterId === chapters[0].id);
  const ch2Impact = preview.chapterImpacts.find((item) => item.chapterId === chapters[1].id);
  const ch3Impact = preview.chapterImpacts.find((item) => item.chapterId === chapters[2].id);
  assert.equal(ch1Impact?.defaultAction, "skip_locked");
  assert.equal(ch2Impact?.defaultAction, "restore");
  assert.equal(ch3Impact?.defaultAction, "unchanged");
  assert.equal(preview.manualLockedItems.length >= 1, true);
  assert.equal(preview.characterVoiceSampleImpacts.length, 1);
  assert.equal(preview.characterVoiceSampleImpacts[0].characterName, "程秩");
  assert.equal(preview.worldSliceImpacts.length, 1);

  // Execute guarded restore: backup created, locked ch1 preserved, unlocked ch2 restored, unchanged ch3 skipped.
  const restoreResult = await appServices.restoreFromSnapshot(novel.id, baselineSnapshot.id, {
    preserveManualLocked: true,
    restoreVolumePlan: true,
    skipUnchanged: true,
  });
  assert.ok(restoreResult.backupSnapshotId);
  assert.equal(restoreResult.writeGuardSummary.source, "snapshot_restore");
  assert.ok(restoreResult.writeGuardSummary.appliedCount >= 1);
  assert.ok(restoreResult.writeGuardSummary.skippedCount >= 2);

  const [finalCh1, finalCh2, finalCh3] = await Promise.all([
    prisma.chapter.findUnique({ where: { id: chapters[0].id } }),
    prisma.chapter.findUnique({ where: { id: chapters[1].id } }),
    prisma.chapter.findUnique({ where: { id: chapters[2].id } }),
  ]);
  assert.equal(finalCh1.content, "作者精修并锁定的第一章正文。", "Locked chapter must not be overwritten");
  assert.equal(finalCh2.content, "程秩淡淡道：“账本上的灵石一分都不能少。”", "Unlocked changed chapter must be restored");
  assert.equal(finalCh3.content, "第三章保持不变的正文。", "Unchanged chapter must stay untouched");
});

test("Stage 1 remediation (A1/A2): multi-batch volume regeneration and slimResponse preserve concurrent author edits and return writeGuardSummary", async (t) => {
  const { registerNovelVolumeRoutes } = require("../../dist/modules/novel/planning/http/novelVolumeRoutes");
  const gen = require("../../dist/services/novel/volume/volumeGenerationOrchestrator");

  for (const multiple of [false, true]) {
    const { novel } = await seedBookWithVolumes(multiple ? "regen-multi-chunk" : "regen-slim-single");
    const svc = new NovelVolumeService();
    svc.syncPayoffLedger = () => {};
    const read = () => svc.getVolumes(novel.id, { hydrateCanonical: false });
    let afterFirstChunk;
    let afterSecondChunk;

    t.mock.method(gen, "generateVolumePlanDocument", async ({ workspace, options }) => {
      const generated = structuredClone(workspace);
      const author = structuredClone(workspace);
      generated.volumes[0].title = "AI TITLE";
      generated.volumes[0].summary = "NEW SUMMARY";
      author.volumes[0].title = "AUTHOR TITLE";
      await svc.updateVolumes(novel.id, { volumes: author.volumes, syncToChapterExecution: false });
      await options.onIntermediateDocument({ document: generated, scope: "chapter_list", isFinal: !multiple });
      afterFirstChunk = (await read()).volumes[0].title;
      if (multiple) {
        const finalDoc = structuredClone(generated);
        finalDoc.volumes[0].summary = "FINAL SUMMARY";
        await options.onIntermediateDocument({ document: finalDoc, scope: "chapter_list", isFinal: true });
        afterSecondChunk = (await read()).volumes[0].title;
        return finalDoc;
      }
      return generated;
    });

    let handler;
    const router = {
      get() {},
      put() {},
      patch() {},
      delete() {},
      post(url, ...handlers) {
        if (url === "/:id/volumes/generate") handler = handlers.at(-1);
      },
    };
    registerNovelVolumeRoutes({ router, novelService: svc });
    const req = {
      params: { id: novel.id },
      body: {
        scope: "chapter_list",
        slimResponse: true,
        generationMode: "full_volume",
        targetVolumeId: (await read()).volumes[0].id,
      },
      get: () => "application/json",
    };
    let response;
    await handler(req, { status() { return this; }, json(data) { response = data; } }, (err) => { throw err; });
    assert.equal(response.success, true);
    assert.ok(response.data.writeGuardSummary, "Slim response must retain writeGuardSummary");
    assert.ok(response.data.writeGuardSummary.skippedCount >= 1);
    const finalDoc = await read();
    assert.equal(afterFirstChunk, "AUTHOR TITLE");
    if (multiple) {
      assert.equal(afterSecondChunk, "AUTHOR TITLE");
      assert.equal(finalDoc.volumes[0].summary, "FINAL SUMMARY");
    } else {
      assert.equal(finalDoc.volumes[0].summary, "NEW SUMMARY");
    }
    assert.equal(finalDoc.volumes[0].title, "AUTHOR TITLE");
  }
});

test("Stage 1 remediation (A3/A4/A5/A6): post-backup lock protection, version_switched consistency, empty selection, and title-only restore", async () => {
  const app = new DefaultNovelApplicationServices();
  const store = new ManualChapterStore();
  const volSvc = new NovelVolumeService();

  // A3: Chapter edited & locked AFTER pre-restore backup starts MUST NOT be overwritten
  {
    const { novel, chapters } = await seedBookWithVolumes("a3-post-backup-lock");
    const snap = await app.createNovelSnapshot(novel.id, "manual", "base");
    const id = chapters[0].id;
    await store.updateChapter(novel.id, id, { content: "author revision" });
    const origBackup = app.createNovelSnapshot.bind(app);
    app.createNovelSnapshot = async (...args) => {
      const created = await origBackup(...args);
      await store.updateChapter(novel.id, id, { content: "FINAL AUTHOR LOCK" });
      await store.setChapterProvenance(novel.id, id, { locked: true });
      return created;
    };
    try {
      await app.restoreFromSnapshot(novel.id, snap.id, { restoreVolumePlan: false, preserveManualLocked: true });
    } finally {
      app.createNovelSnapshot = origBackup;
    }
    const row = await prisma.chapter.findUniqueOrThrow({ where: { id } });
    assert.equal(row.authorProvenance, "human_locked");
    assert.equal(row.content, "FINAL AUTHOR LOCK");
  }

  // A4: version_switched in preview MUST also skip in restore
  {
    const { novel } = await seedBookWithVolumes("a4-version-switched");
    const snap = await app.createNovelSnapshot(novel.id, "manual", "base");
    const read = () => volSvc.getVolumes(novel.id, { hydrateCanonical: false });
    const previous = await read();
    previous.volumes[0].title = "AUTHOR VERSION 2";
    const draft = await volSvc.createVolumeDraft(novel.id, { volumes: previous.volumes, baseVersion: 1 });
    await volSvc.activateVolumeVersion(novel.id, draft.id);
    const preview = await app.previewRestoreFromSnapshot(novel.id, snap.id);
    const item = preview.writeGuardSummary.items.find((i) => i.field === "volumes");
    assert.equal(item?.decision, "skip");
    assert.equal(item?.reason, "version_switched");
    const result = await app.restoreFromSnapshot(novel.id, snap.id);
    assert.equal(result.restoredVolumePlan, false);
    assert.equal((await read()).volumes[0].title, "AUTHOR VERSION 2");
  }

  // A5: explicit selectedChapterIds: [] MUST restore 0 chapters
  {
    const { novel, chapters } = await seedBookWithVolumes("a5-empty-selection");
    const snap = await app.createNovelSnapshot(novel.id, "manual", "base");
    await store.updateChapter(novel.id, chapters[1].id, { content: "KEEP MY NEW PROSE" });
    await app.restoreFromSnapshot(novel.id, snap.id, { restoreVolumePlan: false, selectedChapterIds: [] });
    assert.equal((await prisma.chapter.findUniqueOrThrow({ where: { id: chapters[1].id } })).content, "KEEP MY NEW PROSE");
  }

  // A6: title-only change MUST be restorable and match preview
  {
    const { novel, chapters } = await seedBookWithVolumes("a6-title-only");
    const snap = await app.createNovelSnapshot(novel.id, "manual", "base");
    await prisma.chapter.update({ where: { id: chapters[2].id }, data: { title: "TITLE ONLY" } });
    const preview = await app.previewRestoreFromSnapshot(novel.id, snap.id, { restoreVolumePlan: false });
    assert.equal(preview.chapterImpacts[2].defaultAction, "restore");
    await app.restoreFromSnapshot(novel.id, snap.id, { restoreVolumePlan: false });
    assert.equal((await prisma.chapter.findUniqueOrThrow({ where: { id: chapters[2].id } })).title, chapters[2].title);
  }
});

test("Stage 1 remediation: artifact backfill writeGuardSummary reflects real write counts and chapterId", () => {
  const { ChapterArtifactDeltaService } = require("../../dist/services/novel/runtime/ChapterArtifactDeltaService");
  const svc = new ChapterArtifactDeltaService();
  const result = svc.toSyncResult(
    {
      contentHash: "hash-abc",
      output: {
        syncPlan: { payoffLedger: "incremental", characterDynamics: "incremental" },
        requiresFullReconcile: false,
      },
    },
    {
      stateSnapshotId: "snap-1",
      payoffDeltaCount: 0,
      characterDynamicsCount: 0,
    },
    "chapter-real-id",
  );
  assert.equal(result.writeGuardSummary.appliedCount, 1);
  assert.equal(result.writeGuardSummary.skippedCount, 2);
  assert.equal(result.writeGuardSummary.items[0].targetId, "chapter-real-id");
});

test("Stage 1 remediation round 2 (R1/R2/R4/R9): post-backup edit conflict, mid-restore version switch, order collision guard, and 0-row CAS conflict", async (t) => {
  const app = new DefaultNovelApplicationServices();
  const store = new ManualChapterStore();
  const volSvc = new NovelVolumeService();
  volSvc.syncPayoffLedger = () => {};

  // R1: unlocked edit saved after backup must not be lost
  {
    const { novel, chapters } = await seedBookWithVolumes("r1-post-backup-unlocked");
    const snap = await app.createNovelSnapshot(novel.id, "manual", "base");
    const id = chapters[0].id;
    await store.updateChapter(novel.id, id, { content: "BEFORE BACKUP" });
    const origBackup = app.createNovelSnapshot.bind(app);
    app.createNovelSnapshot = async (...args) => {
      const created = await origBackup(...args);
      await store.updateChapter(novel.id, id, { content: "AFTER BACKUP" });
      return created;
    };
    let result;
    try {
      result = await app.restoreFromSnapshot(novel.id, snap.id, { restoreVolumePlan: false, preserveManualLocked: true });
    } finally {
      app.createNovelSnapshot = origBackup;
    }
    const row = await prisma.chapter.findUniqueOrThrow({ where: { id } });
    assert.equal(row.content, "AFTER BACKUP");
    const outcome = result.writeGuardSummary.items.find((i) => i.targetId === id);
    assert.equal(outcome?.decision, "conflict");
  }

  // R2: activating a new volume version during restore must preserve the new version
  {
    const { novel } = await seedBookWithVolumes("r2-mid-restore-switch");
    const snap = await app.createNovelSnapshot(novel.id, "manual", "base");
    const read = () => volSvc.getVolumes(novel.id, { hydrateCanonical: false });
    const previous = await read();
    previous.volumes[0].title = "AUTHOR VERSION 2";
    const draft = await volSvc.createVolumeDraft(novel.id, { volumes: previous.volumes, baseVersion: 1 });
    const origUpdate = NovelVolumeService.prototype.updateVolumes;
    let intervened = false;
    t.mock.method(NovelVolumeService.prototype, "updateVolumes", async function (...args) {
      if (!intervened) {
        intervened = true;
        await volSvc.activateVolumeVersion(novel.id, draft.id);
      }
      return origUpdate.apply(this, args);
    });
    const res = await app.restoreFromSnapshot(novel.id, snap.id);
    const actual = await read();
    assert.equal(intervened, true);
    assert.equal(res.restoredVolumePlan, false);
    assert.equal(actual.activeVersionId, draft.id);
    assert.equal(actual.volumes[0].title, "AUTHOR VERSION 2");
  }

  // R4: selective/locked order restore must not create duplicate chapter orders
  {
    const { novel, chapters } = await seedBookWithVolumes("r4-order-collision");
    const snap = await app.createNovelSnapshot(novel.id, "manual", "base");
    await store.updateChapter(novel.id, chapters[0].id, { order: 4 });
    await store.updateChapter(novel.id, chapters[1].id, { order: 1 });
    await store.updateChapter(novel.id, chapters[0].id, { order: 2 });
    await store.setChapterProvenance(novel.id, chapters[1].id, { locked: true });
    const preview = await app.previewRestoreFromSnapshot(novel.id, snap.id, { preserveManualLocked: true, restoreVolumePlan: false });
    assert.ok(preview.writeGuardSummary.conflictCount >= 1);
    await app.restoreFromSnapshot(novel.id, snap.id, { preserveManualLocked: true, restoreVolumePlan: false });
    const orders = (await prisma.chapter.findMany({ where: { novelId: novel.id }, orderBy: { order: "asc" } })).map((c) => c.order);
    assert.equal(new Set(orders).size, 3);
  }

  // R9: 0-row CAS updateMany must never report decision "apply"
  {
    const { novel, chapters } = await seedBookWithVolumes("r9-zero-row-cas");
    const id = chapters[0].id;
    const snap = await app.createNovelSnapshot(novel.id, "manual", "base");
    await store.updateChapter(novel.id, id, { content: "PRESENT BODY" });
    const origUpdateMany = prisma.chapter.updateMany;
    let zeroRowHit = false;
    prisma.chapter.updateMany = async function (params) {
      if (params.where.id === id && params.data.content && !zeroRowHit) {
        zeroRowHit = true;
        await prisma.chapter.update({ where: { id }, data: { title: "CONCURRENT TITLE" } });
        return origUpdateMany.call(prisma.chapter, params);
      }
      return origUpdateMany.call(prisma.chapter, params);
    };
    try {
      const result = await app.restoreFromSnapshot(novel.id, snap.id, { restoreVolumePlan: false });
      const outcome = result.writeGuardSummary.items.find((i) => i.targetId === id);
      const row = await prisma.chapter.findUniqueOrThrow({ where: { id } });
      assert.equal(zeroRowHit, true);
      assert.equal(row.title, "CONCURRENT TITLE");
      assert.equal(row.content, "PRESENT BODY");
      assert.notEqual(outcome?.decision, "apply");
    } finally {
      prisma.chapter.updateMany = origUpdateMany;
    }
  }
});

test("Stage 1 remediation round 2 (R3/R5): late author edit before sync is preserved and boundary chapter detail persists all fields", async (t) => {
  const { registerNovelVolumeRoutes } = require("../../dist/modules/novel/planning/http/novelVolumeRoutes");
  const gen = require("../../dist/services/novel/volume/volumeGenerationOrchestrator");
  const { mergeChapterDetail } = require("../../dist/services/novel/volume/volumeGenerationHelpers");

  async function requestGeneration(svc, novelId, options) {
    let handler;
    const router = {
      get() {},
      put() {},
      patch() {},
      delete() {},
      post(url, ...handlers) {
        if (url === "/:id/volumes/generate") handler = handlers.at(-1);
      },
    };
    registerNovelVolumeRoutes({ router, novelService: svc });
    const req = { params: { id: novelId }, body: { slimResponse: true, ...options }, get: () => "application/json" };
    let response;
    await handler(req, { status() { return this; }, json(data) { response = data; } }, (err) => { throw err; });
    assert.equal(response.success, true);
    return response.data;
  }

  // R3: late author edit after final save before syncToChapterExecution must not be overwritten
  {
    const { novel } = await seedBookWithVolumes("r3-late-sync");
    const svc = new NovelVolumeService();
    svc.syncPayoffLedger = () => {};
    const read = () => svc.getVolumes(novel.id, { hydrateCanonical: false });
    t.mock.method(gen, "generateVolumePlanDocument", async ({ workspace, options }) => {
      const generated = structuredClone(workspace);
      generated.volumes[0].summary = "AI SUMMARY";
      await options.onIntermediateDocument({ document: generated, scope: "chapter_list", isFinal: true });
      const author = await read();
      author.volumes[0].title = "LATE AUTHOR TITLE";
      await svc.updateVolumes(novel.id, { volumes: author.volumes, syncToChapterExecution: false });
      return generated;
    });
    await requestGeneration(svc, novel.id, {
      scope: "chapter_list",
      generationMode: "full_volume",
      targetVolumeId: (await read()).volumes[0].id,
    });
    const after = await read();
    assert.equal(after.volumes[0].title, "LATE AUTHOR TITLE");
  }

  // R5: ordinary boundary generation must persist exclusiveEvent/endingState/nextChapterEntryState
  {
    const { novel, volumeId } = await seedBookWithVolumes("r5-boundary-detail");
    const svc = new NovelVolumeService();
    svc.syncPayoffLedger = () => {};
    const read = () => svc.getVolumes(novel.id, { hydrateCanonical: false });
    const detail = {
      exclusiveEvent: "打开唯一的地窖",
      endingState: "账目暴露",
      nextChapterEntryState: "账册被转移",
      mustAvoid: "不可伤人",
      targetWordCount: 3000,
    };
    const targetChapterId = (await read()).volumes[0].chapters[1].id;
    const params = { targetVolumeId: volumeId, targetChapterId, detailMode: "boundary" };
    t.mock.method(gen, "generateVolumePlanDocument", async ({ workspace }) => (
      mergeChapterDetail({ document: workspace, ...params, generatedDetail: detail })
    ));
    await requestGeneration(svc, novel.id, { scope: "chapter_detail", ...params });
    const saved = await read();
    const picked = Object.fromEntries(Object.keys(detail).map((k) => [k, saved.volumes[0].chapters[1][k]]));
    assert.deepEqual(picked, detail);
  }
});

test("Stage 1 remediation round 3 (T1/T2/T3/T4/T5): same-version volume digest CAS, outline field CAS, atomic swap rollback, numeric-only detail persistence, and scoped sync title protection", async (t) => {
  const app = new DefaultNovelApplicationServices();
  const store = new ManualChapterStore();
  const volSvc = new NovelVolumeService();
  volSvc.syncPayoffLedger = () => {};
  const { registerNovelVolumeRoutes } = require("../../dist/modules/novel/planning/http/novelVolumeRoutes");
  const gen = require("../../dist/services/novel/volume/volumeGenerationOrchestrator");
  const { mergeChapterDetail } = require("../../dist/services/novel/volume/volumeGenerationHelpers");
  const { createChapterBoundarySchema } = require("../../dist/services/novel/volume/chapterDetail/chapterDetailSchemas");

  async function requestGeneration(svc, novelId, options) {
    let handler;
    const router = {
      get() {},
      put() {},
      patch() {},
      delete() {},
      post(url, ...handlers) {
        if (url === "/:id/volumes/generate") handler = handlers.at(-1);
      },
    };
    registerNovelVolumeRoutes({ router, novelService: svc });
    const req = { params: { id: novelId }, body: { slimResponse: true, ...options }, get: () => "application/json" };
    let response;
    await handler(req, { status() { return this; }, json(data) { response = data; } }, (err) => { throw err; });
    assert.equal(response.success, true);
    return response.data;
  }

  // T1: editing the SAME active volume version after backup must not be overwritten by restore
  {
    const { novel } = await seedBookWithVolumes("t1-same-version-vol");
    const read = () => volSvc.getVolumes(novel.id, { hydrateCanonical: false });
    const snap = await app.createNovelSnapshot(novel.id, "manual", "base");
    const origBackup = app.createNovelSnapshot.bind(app);
    const versionId = (await read()).activeVersionId;
    app.createNovelSnapshot = async (...args) => {
      const created = await origBackup(...args);
      const doc = await read();
      doc.volumes[0].title = "AUTHOR AFTER BACKUP";
      await volSvc.updateVolumes(novel.id, { volumes: doc.volumes, syncToChapterExecution: false });
      return created;
    };
    let result;
    try {
      result = await app.restoreFromSnapshot(novel.id, snap.id);
    } finally {
      app.createNovelSnapshot = origBackup;
    }
    const after = await read();
    assert.equal(after.activeVersionId, versionId);
    assert.equal(result.restoredVolumePlan, false);
    assert.equal(after.volumes[0].title, "AUTHOR AFTER BACKUP");
  }

  // T2: concurrent outline edit right at final CAS write must not be overwritten, while independent structuredOutline still applies
  {
    const novel = await prisma.novel.create({
      data: { title: "独立大纲T2", outline: "HISTORICAL OUTLINE", structuredOutline: "HISTORICAL STRUCTURED" },
    });
    const snap = await app.createNovelSnapshot(novel.id, "manual", "base");
    await prisma.novel.update({
      where: { id: novel.id },
      data: { outline: "BEFORE BACKUP", structuredOutline: "BEFORE BACKUP STRUCTURED" },
    });
    const origUpdateMany = prisma.novel.updateMany;
    let intercepted = false;
    prisma.novel.updateMany = async function (params) {
      if (params.where?.id === novel.id && params.data?.outline === "HISTORICAL OUTLINE" && !intercepted) {
        intercepted = true;
        await prisma.novel.update({ where: { id: novel.id }, data: { outline: "LATEST AUTHOR OUTLINE" } });
      }
      return origUpdateMany.call(prisma.novel, params);
    };
    try {
      const res = await app.restoreFromSnapshot(novel.id, snap.id, { restoreVolumePlan: false });
      const after = await prisma.novel.findUniqueOrThrow({ where: { id: novel.id } });
      assert.equal(intercepted, true);
      assert.equal(after.outline, "LATEST AUTHOR OUTLINE");
      assert.equal(after.structuredOutline, "HISTORICAL STRUCTURED");
      assert.equal(res.writeGuardSummary.items.find((i) => i.field === "outline")?.decision, "conflict");
      assert.equal(res.writeGuardSummary.items.find((i) => i.field === "structuredOutline")?.decision, "apply");
    } finally {
      prisma.novel.updateMany = origUpdateMany;
    }
  }

  // T3: concurrent edit on one chapter of a 2-chapter order swap rolls back the whole swap atomically (no [1, 1, 3])
  {
    const { novel, chapters } = await seedBookWithVolumes("t3-atomic-swap");
    const snap = await app.createNovelSnapshot(novel.id, "manual", "base");
    await store.updateChapter(novel.id, chapters[0].id, { order: 4 });
    await store.updateChapter(novel.id, chapters[1].id, { order: 1 });
    await store.updateChapter(novel.id, chapters[0].id, { order: 2 });
    const origTx = prisma.$transaction.bind(prisma);
    let injected = false;
    prisma.$transaction = async (fn, ...rest) => origTx(async (tx) => {
      const origTxUpdateMany = tx.chapter.updateMany.bind(tx.chapter);
      tx.chapter.updateMany = async (params) => {
        if (params.where?.id === chapters[1].id && params.data?.order === 2 && !injected) {
          injected = true;
          // Simulate concurrent modification changing B's title right before B's CAS check inside the swap group.
          await tx.chapter.update({ where: { id: chapters[1].id }, data: { title: "CONCURRENT B TITLE" } });
        }
        return origTxUpdateMany(params);
      };
      return fn(tx);
    }, ...rest);
    try {
      const res = await app.restoreFromSnapshot(novel.id, snap.id, { restoreVolumePlan: false });
      const rows = await prisma.chapter.findMany({ where: { novelId: novel.id }, orderBy: { order: "asc" } });
      assert.equal(injected, true);
      assert.deepEqual(rows.map((r) => r.order), [1, 2, 3], "Atomic rollback must keep orders unique [1,2,3]");
      assert.ok(res.writeGuardSummary.conflictCount >= 2, "Both chapters in rolled-back swap group must report conflict");
    } finally {
      prisma.$transaction = origTx;
    }
  }

  // T4: boundary detail generation changing ONLY targetWordCount (2200 -> 3000) must persist cleanly
  {
    const { novel, volumeId } = await seedBookWithVolumes("t4-wordcount-only");
    const read = () => volSvc.getVolumes(novel.id, { hydrateCanonical: false });
    const schema = createChapterBoundarySchema();
    let detail = schema.parse({
      exclusiveEvent: "打开唯一的地窖",
      endingState: "账目暴露",
      nextChapterEntryState: "账册被转移",
      mustAvoid: "不可伤人",
      targetWordCount: 2200,
      conflictLevel: 55,
      revealLevel: 20,
      payoffRefs: [],
    });
    const params = { targetVolumeId: volumeId, targetChapterId: (await read()).volumes[0].chapters[1].id, detailMode: "boundary" };
    const pick = (doc) => Object.fromEntries(Object.keys(detail).map((k) => [k, doc.volumes[0].chapters[1][k]]));
    t.mock.method(gen, "generateVolumePlanDocument", async ({ workspace }) => (
      mergeChapterDetail({ document: workspace, ...params, generatedDetail: detail })
    ));
    await requestGeneration(volSvc, novel.id, { scope: "chapter_detail", ...params });
    assert.deepEqual(pick(await read()), detail);
    detail = schema.parse({ ...detail, targetWordCount: 3000 });
    await requestGeneration(volSvc, novel.id, { scope: "chapter_detail", ...params });
    assert.deepEqual(pick(await read()), detail);
  }

  // T5: regenerating only chapter 2's summary must NOT overwrite chapter 1's newly edited & locked (or unlocked) title
  for (const lockFirst of [true, false]) {
    const { novel, chapters, volumeId } = await seedBookWithVolumes(lockFirst ? "t5-locked-title" : "t5-unlocked-title");
    if (!lockFirst) {
      await prisma.chapter.update({ where: { id: chapters[0].id }, data: { content: "" } });
    }
    const read = () => volSvc.getVolumes(novel.id, { hydrateCanonical: false });
    t.mock.method(gen, "generateVolumePlanDocument", async ({ workspace, options }) => {
      const generated = structuredClone(workspace);
      generated.volumes[0].chapters[1].summary = "only chapter 2 summary regenerated";
      await options.onIntermediateDocument({ document: generated, scope: "chapter_list", isFinal: true });
      await store.updateChapter(novel.id, chapters[0].id, { title: "AUTHOR TITLED THIS CHAPTER" });
      if (lockFirst) {
        await store.setChapterProvenance(novel.id, chapters[0].id, { locked: true });
      }
      return generated;
    });
    await requestGeneration(volSvc, novel.id, {
      scope: "chapter_list",
      generationMode: "full_volume",
      targetVolumeId: volumeId,
    });
    const ch1 = await prisma.chapter.findUniqueOrThrow({ where: { id: chapters[0].id } });
    const ch2 = await prisma.chapter.findUniqueOrThrow({ where: { id: chapters[1].id } });
    const reopened = await volSvc.getVolumes(novel.id);
    assert.equal(ch1.title, "AUTHOR TITLED THIS CHAPTER");
    assert.equal(ch2.expectation, "only chapter 2 summary regenerated");
    assert.equal(reopened.volumes[0].chapters[0].title, "AUTHOR TITLED THIS CHAPTER");
    assert.equal(reopened.volumes[0].chapters[1].summary, "only chapter 2 summary regenerated");
  }
});

test("Stage 1 remediation round 4 (U1/U2/U3/U4/PF3): concurrent unlocked title protection, locked normal-sync swap guard, post-restore outline preservation on reopen, simultaneous volume+chapter restore, and deleted-chapter non-resurrection", async (t) => {
  const app = new DefaultNovelApplicationServices();
  const store = new ManualChapterStore();
  const volSvc = new NovelVolumeService();
  volSvc.syncPayoffLedger = () => {};
  const { registerNovelVolumeRoutes } = require("../../dist/modules/novel/planning/http/novelVolumeRoutes");
  const gen = require("../../dist/services/novel/volume/volumeGenerationOrchestrator");

  async function requestGeneration(svc, novelId, options) {
    let handler;
    const router = {
      get() {},
      put() {},
      patch() {},
      delete() {},
      post(url, ...handlers) {
        if (url === "/:id/volumes/generate") handler = handlers.at(-1);
      },
    };
    registerNovelVolumeRoutes({ router, novelService: svc });
    const req = { params: { id: novelId }, body: { slimResponse: true, ...options }, get: () => "application/json" };
    let response;
    await handler(req, { status() { return this; }, json(data) { response = data; } }, (err) => { throw err; });
    assert.equal(response.success, true);
    return response.data;
  }

  // U3: restore with restoreVolumePlan=false + outline conflict must keep author outline in response, DB, AND after reopen!
  {
    const { novel, chapters } = await seedBookWithVolumes("u3-reopen-outline");
    const snap = await app.createNovelSnapshot(novel.id, "manual", "base");
    await store.updateChapter(novel.id, chapters[0].id, { title: "RENAMED CH1" });
    await volSvc.getVolumes(novel.id); // sync chapter title into workspace
    await prisma.novel.update({ where: { id: novel.id }, data: { outline: "BEFORE BACKUP OUTLINE" } });
    const origUpdateMany = prisma.novel.updateMany;
    let intercepted = false;
    prisma.novel.updateMany = async function (params) {
      if (params.where?.id === novel.id && params.data?.outline !== undefined && !intercepted) {
        intercepted = true;
        await prisma.novel.update({ where: { id: novel.id }, data: { outline: "AUTHOR LATEST OUTLINE" } });
      }
      return origUpdateMany.call(prisma.novel, params);
    };
    let result;
    try {
      result = await app.restoreFromSnapshot(novel.id, snap.id, { restoreVolumePlan: false });
    } finally {
      prisma.novel.updateMany = origUpdateMany;
    }
    assert.equal(intercepted, true);
    assert.equal(result.writeGuardSummary.items.find((i) => i.field === "outline")?.decision, "conflict");
    assert.equal(result.novel.outline, "AUTHOR LATEST OUTLINE");
    assert.equal((await prisma.novel.findUniqueOrThrow({ where: { id: novel.id } })).outline, "AUTHOR LATEST OUTLINE");
    const reopened = await app.getNovelById(novel.id);
    assert.equal(reopened.outline, "AUTHOR LATEST OUTLINE");
    assert.equal((await prisma.novel.findUniqueOrThrow({ where: { id: novel.id } })).outline, "AUTHOR LATEST OUTLINE");
  }

  // U4: restoring BOTH volume title and chapter title simultaneously must succeed without false self-conflict!
  {
    const { novel, chapters } = await seedBookWithVolumes("u4-simultaneous-restore");
    const read = () => volSvc.getVolumes(novel.id, { hydrateCanonical: false });
    const origVolTitle = (await read()).volumes[0].title;
    const origCh2Title = chapters[1].title;
    const snap = await app.createNovelSnapshot(novel.id, "manual", "base");

    const edited = await read();
    edited.volumes[0].title = "UPDATED VOL TITLE";
    edited.volumes[0].chapters[1].title = "UPDATED CH2 TITLE";
    await volSvc.updateVolumes(novel.id, { volumes: edited.volumes, syncToChapterExecution: true });
    assert.equal((await prisma.chapter.findUniqueOrThrow({ where: { id: chapters[1].id } })).title, "UPDATED CH2 TITLE");

    const restored = await app.restoreFromSnapshot(novel.id, snap.id, { restoreVolumePlan: true });
    assert.equal(restored.restoredVolumePlan, true, "Simultaneous volume+chapter restore must not self-conflict");
    assert.equal((await read()).volumes[0].title, origVolTitle);
    assert.equal((await prisma.chapter.findUniqueOrThrow({ where: { id: chapters[1].id } })).title, origCh2Title);
  }

  // U1: author & AI concurrently edit the SAME chapter's title (unlocked) at both timings (before plan save & before sync)
  for (const timing of ["before_plan_save", "before_exec_sync"]) {
    const { novel, chapters, volumeId } = await seedBookWithVolumes(`u1-${timing}`);
    // Clear prose on ch2 so prose protection doesn't mask the title concurrency check
    await prisma.chapter.update({ where: { id: chapters[1].id }, data: { content: "" } });
    const read = () => volSvc.getVolumes(novel.id, { hydrateCanonical: false });
    t.mock.method(gen, "generateVolumePlanDocument", async ({ workspace, options }) => {
      const generated = structuredClone(workspace);
      generated.volumes[0].chapters[1].title = "AI GENERATED TITLE";
      generated.volumes[0].chapters[1].summary = "AI GENERATED SUMMARY";
      if (timing === "before_plan_save") {
        await store.updateChapter(novel.id, chapters[1].id, { title: "AUTHOR UNLOCKED TITLE" });
        await options.onIntermediateDocument({ document: generated, scope: "chapter_list", isFinal: true });
      } else {
        await options.onIntermediateDocument({ document: generated, scope: "chapter_list", isFinal: true });
        await store.updateChapter(novel.id, chapters[1].id, { title: "AUTHOR UNLOCKED TITLE" });
      }
      return generated;
    });
    const res = await requestGeneration(volSvc, novel.id, {
      scope: "chapter_list",
      generationMode: "full_volume",
      targetVolumeId: volumeId,
    });
    const ch2 = await prisma.chapter.findUniqueOrThrow({ where: { id: chapters[1].id } });
    const ws = await read();
    assert.equal(ch2.title, "AUTHOR UNLOCKED TITLE", `U1 (${timing}) must keep author unlocked title`);
    assert.equal(ch2.expectation, "AI GENERATED SUMMARY", `U1 (${timing}) must still apply non-conflicting summary`);
    assert.equal(ws.volumes[0].chapters[1].title, "AUTHOR UNLOCKED TITLE", `U1 (${timing}) workspace must reflect author title`);
    assert.ok((res.writeGuardSummary?.skippedCount ?? 0) + (res.writeGuardSummary?.conflictCount ?? 0) >= 1);
  }

  // U2: normal volume sync swapping locked ch1 & unlocked ch2 must keep orders unique [1,2,3] and moveCount === 0
  {
    const { novel, chapters } = await seedBookWithVolumes("u2-normal-sync-swap");
    await store.setChapterProvenance(novel.id, chapters[0].id, { locked: true });
    const doc = await volSvc.getVolumes(novel.id, { hydrateCanonical: false });
    const swapped = structuredClone(doc.volumes);
    swapped[0].chapters[0].chapterOrder = 2;
    swapped[0].chapters[1].chapterOrder = 1;
    swapped[0].chapters.sort((a, b) => a.chapterOrder - b.chapterOrder);
    const preview = await volSvc.syncVolumeChapters(novel.id, {
      volumes: swapped,
      preserveContent: true,
      applyDeletes: false,
    });
    const orders = (await prisma.chapter.findMany({ where: { novelId: novel.id }, orderBy: { order: "asc" } })).map((c) => c.order);
    assert.deepEqual(orders, [1, 2, 3], "Normal sync must not produce duplicate chapter orders when one chapter in swap is locked");
    assert.equal(preview.moveCount, 0);
  }

  // PF3: volume regeneration must not resurrect a chapter deleted by the author during generation
  {
    const { mergeRegeneratedWorkspaceWithLatest } = require("../../dist/services/novel/volume/volumeRegenerationGuard");
    const { novel } = await seedBookWithVolumes("pf3-no-resurrect");
    const baseline = await volSvc.getVolumes(novel.id, { hydrateCanonical: false });
    const latest = structuredClone(baseline);
    latest.volumes[0].chapters = latest.volumes[0].chapters.filter((_, idx) => idx !== 2); // author deleted ch3
    const generated = structuredClone(baseline);
    generated.volumes[0].chapters[2].summary = "AI updated deleted ch3";
    const merged = mergeRegeneratedWorkspaceWithLatest({
      baselineWorkspace: baseline,
      latestWorkspace: latest,
      generatedWorkspace: generated,
      baselineActiveVersionId: baseline.activeVersionId,
      latestActiveVersionId: baseline.activeVersionId,
      draftedChapterIds: new Set(),
      draftedChapterOrders: new Set(),
      preservedChapterFields: new Map(),
    });
    assert.equal(merged.workspace.volumes[0].chapters.length, 2, "Deleted chapter must stay deleted");
    assert.equal(merged.writeGuardSummary.items.some((i) => i.reason === "target_missing"), true);
  }

  // PF1: HTTP errorHandler must preserve writeGuardSummary and dependencyWarnings on 409 responses
  {
    const { AppError, errorHandler } = require("../../dist/middleware/errorHandler");
    const { summarizeWriteGuardOutcomes, evaluateWriteGuard } = require("../../dist/services/novel/writeGuard");
    const { ChapterArtifactContentVersionError } = require("../../dist/services/novel/runtime/artifactSync/ChapterArtifactSyncResult");

    const sampleSummary = summarizeWriteGuardOutcomes("book_edit", [
      evaluateWriteGuard({
        targetType: "chapter_prose",
        targetId: "ch-1",
        field: "content",
        label: "第 1 章",
        expectedValue: "old",
        currentValue: "new",
        nextValue: "ai",
        conflictMode: "conflict",
        canRegenerate: true,
      }),
    ]);
    const invokeErrorHandler = (err) => {
      let statusCode = 0;
      let payload = null;
      const res = {
        locals: {},
        setHeader() {},
        status(code) { statusCode = code; return this; },
        json(body) { payload = body; return this; },
      };
      errorHandler(err, { method: "POST", originalUrl: "/api/test" }, res, () => {});
      return { statusCode, payload };
    };

    const appErrRes = invokeErrorHandler(new AppError("版本冲突", 409, {
      writeGuardSummary: sampleSummary,
      dependencyWarnings: [{ operationId: "op_2", missingDependencyIds: ["op_1"], status: "missing_upstream", message: "缺前置项" }],
    }));
    assert.equal(appErrRes.statusCode, 409);
    assert.equal(appErrRes.payload.writeGuardSummary?.conflictCount, 1);
    assert.equal(appErrRes.payload.dependencyWarnings?.length, 1);

    const versionErr = new ChapterArtifactContentVersionError("正文已更新");
    versionErr.writeGuardSummary = sampleSummary;
    const versionErrRes = invokeErrorHandler(versionErr);
    assert.equal(versionErrRes.statusCode, 409);
    assert.equal(versionErrRes.payload.writeGuardSummary?.conflictCount, 1);
  }

  // PF2: listNovelSnapshots returns enriched meta via lightweight index WITHOUT selecting snapshotData
  {
    const { novel } = await seedBookWithVolumes("pf2-lightweight-list");
    const created = await app.createNovelSnapshot(novel.id, "manual", "轻索引快照");
    const origFindMany = prisma.novelSnapshot.findMany;
    let selectedSnapshotData = false;
    prisma.novelSnapshot.findMany = async function (args) {
      if (args?.select?.snapshotData) {
        selectedSnapshotData = true;
      }
      return origFindMany.call(prisma.novelSnapshot, args);
    };
    try {
      const list = await app.listNovelSnapshots(novel.id);
      assert.equal(selectedSnapshotData, false, "listNovelSnapshots must NOT select full-book snapshotData");
      const entry = list.find((item) => item.id === created.id);
      assert.ok(entry?.meta?.scopeSummary, "Enriched meta.scopeSummary must still be returned from lightweight index");
      assert.equal(entry.meta.schemaVersion, 2);
    } finally {
      prisma.novelSnapshot.findMany = origFindMany;
    }
  }
});

test("Stage 1 remediation round 5 (V1-V6): default restore outline preservation, full-field regeneration CAS, deletion+shift sync, guarded deletion rollback, concurrent snapshot meta index, and prose-free regeneration guard", async (t) => {
  const app = new DefaultNovelApplicationServices();
  const store = new ManualChapterStore();
  const volSvc = new NovelVolumeService();
  volSvc.syncPayoffLedger = () => {};
  const { registerNovelVolumeRoutes } = require("../../dist/modules/novel/planning/http/novelVolumeRoutes");
  const gen = require("../../dist/services/novel/volume/volumeGenerationOrchestrator");
  const regGuard = require("../../dist/services/novel/volume/volumeRegenerationGuard");

  async function requestGeneration(svc, novelId, options) {
    let handler;
    const router = {
      get() {},
      put() {},
      patch() {},
      delete() {},
      post(url, ...handlers) {
        if (url === "/:id/volumes/generate") handler = handlers.at(-1);
      },
    };
    registerNovelVolumeRoutes({ router, novelService: svc });
    const req = { params: { id: novelId }, body: { slimResponse: true, ...options }, get: () => "application/json" };
    let response;
    await handler(req, { status() { return this; }, json(data) { response = data; } }, (err) => { throw err; });
    assert.equal(response.success, true);
    return response.data;
  }

  // V1 & V1b: default restore (restoreVolumePlan=true) must NOT overwrite novel.outline with volume-derived outline
  {
    const { novel, chapters } = await seedBookWithVolumes("v1-default-restore-outline");
    await volSvc.getVolumes(novel.id);
    await prisma.novel.update({ where: { id: novel.id }, data: { outline: "HISTORICAL OUTLINE" } });
    const snap = await app.createNovelSnapshot(novel.id, "manual", "base");
    await store.updateChapter(novel.id, chapters[1].id, { title: "NEWER TITLE" });
    await volSvc.getVolumes(novel.id);
    await prisma.novel.update({ where: { id: novel.id }, data: { outline: "BEFORE BACKUP" } });

    // V1: concurrent outline edit during default restore must survive
    const origUpdateMany = prisma.novel.updateMany;
    let edited = false;
    prisma.novel.updateMany = async function (params) {
      if (params.data?.outline === "HISTORICAL OUTLINE" && !edited) {
        edited = true;
        await prisma.novel.update({ where: { id: novel.id }, data: { outline: "LATEST AUTHOR OUTLINE" } });
      }
      return origUpdateMany.call(prisma.novel, params);
    };
    try {
      const r1 = await app.restoreFromSnapshot(novel.id, snap.id, {});
      assert.equal(edited, true);
      assert.equal(r1.restoredVolumePlan, true);
      assert.equal((await prisma.novel.findUniqueOrThrow({ where: { id: novel.id } })).outline, "LATEST AUTHOR OUTLINE");
    } finally {
      prisma.novel.updateMany = origUpdateMany;
    }

    // V1b: non-concurrent default restore must preserve the snapshot's historical outline
    const r2 = await app.restoreFromSnapshot(novel.id, snap.id, {});
    assert.equal(r2.restoredVolumePlan, true);
    assert.equal((await prisma.novel.findUniqueOrThrow({ where: { id: novel.id } })).outline, "HISTORICAL OUTLINE");
  }

  // V2 & V2b: late unlocked/locked chapter summary and targetWordCount must survive regeneration sync
  for (const locked of [false, true]) {
    const { novel, chapters, volumeId } = await seedBookWithVolumes(locked ? "v2b-locked" : "v2-unlocked");
    t.mock.method(gen, "generateVolumePlanDocument", async ({ workspace, options }) => {
      const generated = structuredClone(workspace);
      generated.volumes[0].chapters[1].summary = "AI SUMMARY";
      generated.volumes[0].chapters[1].targetWordCount = 4567;
      await options.onIntermediateDocument({ document: generated, scope: "chapter_list", isFinal: true });
      await store.updateChapter(novel.id, chapters[1].id, { expectation: "AUTHOR SUMMARY", targetWordCount: 2345 });
      if (locked) {
        await store.setChapterProvenance(novel.id, chapters[1].id, { locked: true });
      }
      return generated;
    });
    const res = await requestGeneration(volSvc, novel.id, {
      scope: "chapter_list",
      generationMode: "full_volume",
      targetVolumeId: volumeId,
    });
    const ch2 = await prisma.chapter.findUniqueOrThrow({ where: { id: chapters[1].id } });
    const plan = await volSvc.getVolumes(novel.id, { hydrateCanonical: false });
    assert.equal(ch2.expectation, "AUTHOR SUMMARY");
    assert.equal(ch2.targetWordCount, 2345);
    assert.equal(plan.volumes[0].chapters[1].summary, "AUTHOR SUMMARY");
    assert.equal(plan.volumes[0].chapters[1].targetWordCount, 2345);
    assert.ok((res.writeGuardSummary?.skippedCount ?? 0) >= 2);
  }

  // V3: deleting middle chapter 2 while moving chapter 3 -> 2 must leave contiguous [1, 2]
  {
    const { novel, chapters } = await seedBookWithVolumes("v3-delete-and-shift");
    const { volumes } = await volSvc.getVolumes(novel.id, { hydrateCanonical: false });
    const [a, , c] = volumes[0].chapters;
    c.chapterOrder = 2;
    volumes[0].chapters = [a, c];
    const ch2Live = await prisma.chapter.findUniqueOrThrow({ where: { id: chapters[1].id } });
    const { buildVolumeSyncPreview } = require("../../../client/src/pages/novels/volumePlan.utils.ts");
    const syncPreview = buildVolumeSyncPreview(volumes, await prisma.chapter.findMany({ where: { novelId: novel.id } }), {
      preserveContent: true,
      applyDeletes: true,
    });
    assert.equal(syncPreview.destructiveTargets?.length, 1);
    assert.equal(syncPreview.destructiveTargets[0].chapterId, ch2Live.id);
    const preview = await volSvc.syncVolumeChapters(novel.id, {
      volumes,
      preserveContent: true,
      applyDeletes: true,
      confirmedDestructiveTargets: syncPreview.destructiveTargets,
    });
    const orders = (await prisma.chapter.findMany({ where: { novelId: novel.id }, orderBy: { order: "asc" } })).map((r) => r.order);
    assert.deepEqual(orders, [1, 2]);
    assert.equal(preview.moveCount, 1);
    assert.equal(preview.deleteCount, 1);
  }

  // V4: concurrent author prose + lock after sync candidate read must abort delete with 409 and preserve prose
  {
    const { novel, chapters } = await seedBookWithVolumes("v4-guarded-delete");
    const targetId = chapters[2].id;
    await prisma.chapter.update({ where: { id: targetId }, data: { content: "" } });
    const { volumes } = await volSvc.getVolumes(novel.id);
    volumes[0].chapters.pop();
    const { buildVolumeSyncPreview } = require("../../../client/src/pages/novels/volumePlan.utils.ts");
    const syncPreview = buildVolumeSyncPreview(volumes, await prisma.chapter.findMany({ where: { novelId: novel.id } }), {
      preserveContent: true,
      applyDeletes: true,
    });
    const origFindMany = prisma.chapter.findMany;
    let injected = false;
    prisma.chapter.findMany = async function (args) {
      const result = await origFindMany.call(prisma.chapter, args);
      if (!injected && args.select?.generationState && args.select?.humanEditedAt && args.select?.expectation) {
        injected = true;
        await store.updateChapter(novel.id, targetId, { content: "AUTHOR LATE PROSE" });
        await store.setChapterProvenance(novel.id, targetId, { locked: true });
      }
      return result;
    };
    try {
      await assert.rejects(
        () => volSvc.syncVolumeChapters(novel.id, {
          volumes,
          preserveContent: true,
          applyDeletes: true,
          confirmedDestructiveTargets: syncPreview.destructiveTargets,
        }),
        (err) => err?.statusCode === 409,
      );
      const saved = await prisma.chapter.findUnique({ where: { id: targetId } });
      assert.equal(injected, true);
      assert.equal(saved?.content, "AUTHOR LATE PROSE");
      assert.equal(saved?.authorProvenance, "human_locked");
    } finally {
      prisma.chapter.findMany = origFindMany;
    }
  }

  // V5: concurrent snapshot creation must preserve both changesSummary entries in listNovelSnapshots
  {
    const { novel } = await seedBookWithVolumes("v5-concurrent-meta-index");
    const origUpsert = prisma.directorNextArtifact.upsert;
    let snapB;
    let injected = false;
    prisma.directorNextArtifact.upsert = async function (args) {
      if (!injected && args.update?.contentRef?.includes("SUMMARY_A")) {
        injected = true;
        snapB = await app.createNovelSnapshot(novel.id, "manual", "B", { changesSummary: "SUMMARY_B" });
      }
      return origUpsert.call(prisma.directorNextArtifact, args);
    };
    try {
      const snapA = await app.createNovelSnapshot(novel.id, "manual", "A", { changesSummary: "SUMMARY_A" });
      const list = await app.listNovelSnapshots(novel.id);
      assert.equal(injected, true);
      assert.equal(list.find((item) => item.id === snapA.id)?.meta?.changesSummary, "SUMMARY_A");
      assert.equal(list.find((item) => item.id === snapB.id)?.meta?.changesSummary, "SUMMARY_B");
    } finally {
      prisma.directorNextArtifact.upsert = origUpsert;
    }
  }

  // V6: prepareGuardedRegenerationCommit must fetch 0 bytes of chapter prose even with many drafted chapters
  {
    const { novel } = await seedBookWithVolumes("v6-prose-free-guard");
    const baselineWorkspace = await volSvc.getVolumes(novel.id, { hydrateCanonical: false });
    const generatedWorkspace = structuredClone(baselineWorkspace);
    generatedWorkspace.volumes[0].summary = "CANDIDATE";
    const heavyProse = "章".repeat(1500);
    const extra = Array.from({ length: 100 }, (_, i) => ({
      novelId: novel.id,
      order: 4 + i,
      title: `第${4 + i}章`,
      content: heavyProse,
    }));
    await prisma.chapter.createMany({ data: extra });
    await prisma.chapter.updateMany({ where: { novelId: novel.id }, data: { content: heavyProse } });
    const baselineExecChaptersById = await regGuard.loadBaselineExecutionChapters(novel.id);
    let rowsWithBody = 0;
    let fetchedBytes = 0;
    await prisma.$transaction(async (tx) => {
      const chaptersProxy = new Proxy(tx.chapter, {
        get(target, prop) {
          if (prop !== "findMany") return target[prop];
          return async (args) => {
            const rows = await target.findMany(args);
            for (const row of rows) {
              if (typeof row.content === "string") {
                rowsWithBody += 1;
                fetchedBytes += Buffer.byteLength(row.content, "utf8");
              }
            }
            return rows;
          };
        },
      });
      const monitoredTx = new Proxy(tx, { get(t, k) { return k === "chapter" ? chaptersProxy : t[k]; } });
      await regGuard.prepareGuardedRegenerationCommit({
        tx: monitoredTx,
        novelId: novel.id,
        baselineWorkspace,
        baselineActiveVersionId: baselineWorkspace.activeVersionId ?? null,
        baselineExecChaptersById,
        generatedWorkspace,
      });
    });
    assert.equal(rowsWithBody, 0);
    assert.equal(fetchedBytes, 0);
  }
});

test("Stage 1 remediation round 6 batch 1 (W1/W1b/W2): destructive sync requires preview confirmation manifest and rejects scope drift, post-preview prose, or late edits before clear", async () => {
  const store = new ManualChapterStore();
  const volSvc = new NovelVolumeService();
  volSvc.syncPayoffLedger = () => {};
  const { buildVolumeSyncPreview } = require("../../../client/src/pages/novels/volumePlan.utils.ts");
  const { volumeSyncSchema } = require("../../dist/modules/novel/http/novelHttpSchemas");
  const parseSync = (input) => volumeSyncSchema.parse(JSON.parse(JSON.stringify(input)));

  // Control: unchanged preview-confirmed delete and clear succeed cleanly
  {
    const { novel, chapters } = await seedBookWithVolumes("w1w2-control");
    const { volumes } = await volSvc.getVolumes(novel.id);
    volumes[0].chapters.splice(1, 1);
    volumes[0].chapters[1].chapterOrder = 2;
    const liveBeforeDelete = await prisma.chapter.findMany({ where: { novelId: novel.id }, orderBy: { order: "asc" } });
    const delPreview = buildVolumeSyncPreview(volumes, liveBeforeDelete, { preserveContent: true, applyDeletes: true });
    assert.equal(delPreview.deleteCount, 1);
    // Omitting confirmedDestructiveTargets must be rejected with 409
    await assert.rejects(
      () => volSvc.syncVolumeChapters(novel.id, parseSync({ volumes, preserveContent: true, applyDeletes: true })),
      (err) => err?.statusCode === 409 && err?.details?.code === "SYNC_PREVIEW_CONFIRMATION_REQUIRED",
    );
    const delResult = await volSvc.syncVolumeChapters(novel.id, parseSync({
      volumes,
      preserveContent: true,
      applyDeletes: true,
      confirmedDestructiveTargets: delPreview.destructiveTargets,
    }));
    assert.equal(delResult.deleteCount, 1);
    assert.equal((await prisma.chapter.findUniqueOrThrow({ where: { id: chapters[2].id } })).order, 2);

    const refreshed = await volSvc.getVolumes(novel.id);
    refreshed.volumes[0].chapters[0].summary = "REVISED SUMMARY";
    const liveBeforeClear = await prisma.chapter.findMany({ where: { novelId: novel.id }, orderBy: { order: "asc" } });
    const clearPreview = buildVolumeSyncPreview(refreshed.volumes, liveBeforeClear, { preserveContent: false, applyDeletes: false });
    assert.equal(clearPreview.clearContentCount, 1);
    // Omitting confirmedDestructiveTargets on clear_content must also be rejected with 409
    await assert.rejects(
      () => volSvc.syncVolumeChapters(novel.id, parseSync({ volumes: refreshed.volumes, preserveContent: false, applyDeletes: false })),
      (err) => err?.statusCode === 409 && err?.details?.code === "SYNC_PREVIEW_CONFIRMATION_REQUIRED",
    );
    const clearResult = await volSvc.syncVolumeChapters(novel.id, parseSync({
      volumes: refreshed.volumes,
      preserveContent: false,
      applyDeletes: false,
      confirmedDestructiveTargets: clearPreview.destructiveTargets,
    }));
    assert.equal(clearResult.clearContentCount, 1);
    assert.equal((await prisma.chapter.findUniqueOrThrow({ where: { id: chapters[0].id } })).content, "");
  }

  // W1: chapter created after preview must NOT be deleted (returns 409 scope mismatch)
  {
    const { novel } = await seedBookWithVolumes("w1-extra-chapter");
    const { volumes } = await volSvc.getVolumes(novel.id);
    volumes[0].chapters.splice(1, 1);
    volumes[0].chapters[1].chapterOrder = 2;
    const liveBefore = await prisma.chapter.findMany({ where: { novelId: novel.id }, orderBy: { order: "asc" } });
    const preview = buildVolumeSyncPreview(volumes, liveBefore, { preserveContent: true, applyDeletes: true });
    const added = await store.createChapter(novel.id, { title: "NEW AUTHOR CHAPTER", order: 4, content: "UNREVIEWED PROSE" });
    await assert.rejects(
      () => volSvc.syncVolumeChapters(novel.id, parseSync({
        volumes,
        preserveContent: true,
        applyDeletes: true,
        confirmedDestructiveTargets: preview.destructiveTargets,
      })),
      (err) => err?.statusCode === 409 && err?.details?.code === "SYNC_PREVIEW_SCOPE_MISMATCH",
    );
    assert.equal((await prisma.chapter.findUnique({ where: { id: added.id } }))?.content, "UNREVIEWED PROSE");
  }

  // W1b: empty chapter acquiring prose after preview must NOT be deleted (returns 409 target changed)
  {
    const { novel, chapters } = await seedBookWithVolumes("w1b-acquired-prose");
    const { volumes } = await volSvc.getVolumes(novel.id);
    volumes[0].chapters.splice(1, 1);
    volumes[0].chapters[1].chapterOrder = 2;
    const liveBefore = await prisma.chapter.findMany({ where: { novelId: novel.id }, orderBy: { order: "asc" } });
    const preview = buildVolumeSyncPreview(volumes, liveBefore, { preserveContent: true, applyDeletes: true });
    await store.updateChapter(novel.id, chapters[1].id, { content: "UNREVIEWED PROSE" });
    await assert.rejects(
      () => volSvc.syncVolumeChapters(novel.id, parseSync({
        volumes,
        preserveContent: true,
        applyDeletes: true,
        confirmedDestructiveTargets: preview.destructiveTargets,
      })),
      (err) => err?.statusCode === 409 && err?.details?.code === "SYNC_PREVIEW_TARGET_CHANGED",
    );
    assert.equal((await prisma.chapter.findUnique({ where: { id: chapters[1].id } }))?.content, "UNREVIEWED PROSE");
  }

  // W2: prose updated between server read and tx write during clear_content must roll back with 409
  {
    const { novel, chapters } = await seedBookWithVolumes("w2-clear-race");
    const id = chapters[0].id;
    const { volumes } = await volSvc.getVolumes(novel.id);
    volumes[0].chapters[0].summary = "REVISED SUMMARY";
    const liveBefore = await prisma.chapter.findMany({ where: { novelId: novel.id }, orderBy: { order: "asc" } });
    const preview = buildVolumeSyncPreview(volumes, liveBefore, { preserveContent: false, applyDeletes: false });
    const origFindMany = prisma.chapter.findMany;
    let injected = false;
    prisma.chapter.findMany = async function (args) {
      const result = await origFindMany.call(prisma.chapter, args);
      if (!injected && args.select?.generationState && args.select?.humanEditedAt && args.select?.expectation) {
        injected = true;
        await store.updateChapter(novel.id, id, { content: "AUTHOR NEWER PROSE" });
      }
      return result;
    };
    try {
      await assert.rejects(
        () => volSvc.syncVolumeChapters(novel.id, parseSync({
          volumes,
          preserveContent: false,
          applyDeletes: false,
          confirmedDestructiveTargets: preview.destructiveTargets,
        })),
        (err) => err?.statusCode === 409 && err?.details?.code === "SYNC_CLEAR_CONTENT_CONFLICT",
      );
      assert.equal(injected, true);
      assert.equal((await prisma.chapter.findUniqueOrThrow({ where: { id } })).content, "AUTHOR NEWER PROSE");
    } finally {
      prisma.chapter.findMany = origFindMany;
    }
  }
});

test("Stage 1 remediation round 6 batch 2 (W3/W4/W5/W6/W6b/W8): new-chapter collision guard, locked ordinary sync, consistent prose protection, no-op outline preservation, and 3-way planning title preservation", async (t) => {
  const app = new DefaultNovelApplicationServices();
  const store = new ManualChapterStore();
  const volSvc = new NovelVolumeService();
  volSvc.syncPayoffLedger = () => {};
  const { registerNovelVolumeRoutes } = require("../../dist/modules/novel/planning/http/novelVolumeRoutes");
  const gen = require("../../dist/services/novel/volume/volumeGenerationOrchestrator");

  async function requestGeneration(svc, novelId, options) {
    let handler;
    const router = {
      get() {},
      put() {},
      patch() {},
      delete() {},
      post(url, ...handlers) {
        if (url === "/:id/volumes/generate") handler = handlers.at(-1);
      },
    };
    registerNovelVolumeRoutes({ router, novelService: svc });
    const req = { params: { id: novelId }, body: { slimResponse: true, ...options }, get: () => "application/json" };
    let response;
    await handler(req, { status() { return this; }, json(data) { response = data; } }, (err) => { throw err; });
    assert.equal(response.success, true);
    return response.data;
  }

  // W3: AI new chapter plan must NOT silently attach to or overwrite a chapter created by the author after generation started
  {
    const { novel, volumeId } = await seedBookWithVolumes("w3-late-author-chapter");
    let added;
    t.mock.method(gen, "generateVolumePlanDocument", async ({ workspace, options }) => {
      const generated = structuredClone(workspace);
      generated.volumes[0].chapters.push({
        id: "plan-ai-four",
        volumeId,
        chapterOrder: 4,
        title: "AI TITLE",
        summary: "AI SUMMARY",
        targetWordCount: 4567,
        payoffRefs: [],
      });
      added = await store.createChapter(novel.id, {
        order: 4,
        title: "AUTHOR TITLE",
        expectation: "AUTHOR SUMMARY",
        targetWordCount: 2345,
        content: "AUTHOR PROSE",
      });
      await options.onIntermediateDocument({ document: generated, scope: "chapter_list", isFinal: true });
      return generated;
    });
    const result = await requestGeneration(volSvc, novel.id, {
      scope: "chapter_list",
      generationMode: "full_volume",
      targetVolumeId: volumeId,
    });
    const finalCh = await prisma.chapter.findUniqueOrThrow({ where: { id: added.id } });
    const ws = await volSvc.getVolumes(novel.id, { hydrateCanonical: false });
    assert.deepEqual([finalCh.title, finalCh.expectation, finalCh.targetWordCount], ["AUTHOR TITLE", "AUTHOR SUMMARY", 2345]);
    assert.equal(ws.volumes[0].chapters.some((c) => c.chapterId === added.id), false);
    assert.ok((result.writeGuardSummary?.skippedCount ?? 0) >= 1);
  }

  // W4: ordinary sync must protect ALL execution fields (title, summary/expectation, targetWordCount) of human_locked chapters
  {
    const { novel, chapters } = await seedBookWithVolumes("w4-locked-ordinary-sync");
    const id = chapters[1].id;
    const { volumes } = await volSvc.getVolumes(novel.id);
    await store.updateChapter(novel.id, id, {
      title: "AUTHOR TITLE",
      expectation: "AUTHOR SUMMARY",
      targetWordCount: 2345,
    });
    await store.setChapterProvenance(novel.id, id, { locked: true });
    const preview = await volSvc.syncVolumeChapters(novel.id, { volumes, preserveContent: true, applyDeletes: false });
    const row = await prisma.chapter.findUniqueOrThrow({ where: { id } });
    assert.deepEqual([row.title, row.expectation, row.targetWordCount], ["AUTHOR TITLE", "AUTHOR SUMMARY", 2345]);
    assert.equal(preview.updateCount, 0);
    assert.ok(preview.warnings?.some((w) => w.includes("已人工锁定")));
  }

  // W5: prose started before OR after planning save (before sync) must consistently protect title & summary
  for (const timing of ["before", "after"]) {
    const { novel, chapters, volumeId } = await seedBookWithVolumes(`w5-prose-${timing}`);
    const id = chapters[1].id;
    t.mock.method(gen, "generateVolumePlanDocument", async ({ workspace, options }) => {
      const generated = structuredClone(workspace);
      Object.assign(generated.volumes[0].chapters[1], { title: "AI TITLE", summary: "AI SUMMARY" });
      if (timing === "before") await store.updateChapter(novel.id, id, { content: "AUTHOR PROSE" });
      await options.onIntermediateDocument({ document: generated, scope: "chapter_list", isFinal: true });
      if (timing === "after") await store.updateChapter(novel.id, id, { content: "AUTHOR PROSE" });
      return generated;
    });
    const result = await requestGeneration(volSvc, novel.id, {
      scope: "chapter_list",
      generationMode: "full_volume",
      targetVolumeId: volumeId,
    });
    const row = await prisma.chapter.findUniqueOrThrow({ where: { id } });
    const ws = await volSvc.getVolumes(novel.id, { hydrateCanonical: false });
    assert.deepEqual([row.title, row.expectation], [chapters[1].title, chapters[1].expectation]);
    assert.equal(ws.volumes[0].chapters[1].title, chapters[1].title);
    assert.equal(result.writeGuardSummary?.skippedCount, 2);
    assert.deepEqual(result.writeGuardSummary?.items.map((i) => i.reason), ["drafted_prose_protected", "drafted_prose_protected"]);
  }

  // W6 & W6b: all-skipped generation must NOT overwrite a concurrent custom outline or restored snapshot outline
  for (const viaRestore of [false, true]) {
    const { novel, volumeId } = await seedBookWithVolumes(viaRestore ? "w6b-noop-restore" : "w6-noop-edit");
    const text = "AUTHOR SAVED THIS OUTLINE";
    let snap;
    if (viaRestore) {
      await volSvc.getVolumes(novel.id);
      await prisma.novel.update({ where: { id: novel.id }, data: { outline: text } });
      snap = await app.createNovelSnapshot(novel.id, "manual", "before-generation");
      await prisma.novel.update({ where: { id: novel.id }, data: { outline: "START OUTLINE" } });
    }
    t.mock.method(gen, "generateVolumePlanDocument", async ({ workspace, options }) => {
      const generated = structuredClone(workspace);
      generated.volumes[0].chapters[0].title = "AI TITLE FOR DRAFTED CHAPTER";
      if (viaRestore) {
        await app.restoreFromSnapshot(novel.id, snap.id, {});
      } else {
        await prisma.novel.update({ where: { id: novel.id }, data: { outline: text } });
      }
      await options.onIntermediateDocument({ document: generated, scope: "chapter_list", isFinal: true });
      return generated;
    });
    const result = await requestGeneration(volSvc, novel.id, {
      scope: "chapter_list",
      generationMode: "full_volume",
      targetVolumeId: volumeId,
    });
    assert.equal((await prisma.novel.findUniqueOrThrow({ where: { id: novel.id } })).outline, text);
    assert.equal(result.writeGuardSummary?.appliedCount, 0);
    assert.equal(result.writeGuardSummary?.skippedCount, 1);
  }

  // W8: summary-only generation must NOT roll back a concurrent planning-only title save
  {
    const { novel, chapters, volumeId } = await seedBookWithVolumes("w8-late-plan-title");
    const volSvc2 = new NovelVolumeService();
    volSvc2.syncPayoffLedger = () => {};
    const title = "AUTHOR SAVED PLAN TITLE";
    t.mock.method(gen, "generateVolumePlanDocument", async ({ workspace, options }) => {
      const generated = structuredClone(workspace);
      generated.volumes[0].chapters[1].summary = "AI SUMMARY";
      await options.onIntermediateDocument({ document: generated, scope: "chapter_list", isFinal: true });
      const doc = await volSvc2.getVolumes(novel.id, { hydrateCanonical: false });
      doc.volumes[0].chapters[1].title = title;
      await volSvc2.updateVolumes(novel.id, { volumes: doc.volumes, syncToChapterExecution: false });
      return generated;
    });
    await requestGeneration(volSvc, novel.id, {
      scope: "chapter_list",
      generationMode: "full_volume",
      targetVolumeId: volumeId,
    });
    const plan = (await volSvc2.getVolumes(novel.id, { hydrateCanonical: false })).volumes[0].chapters[1];
    const exec = await prisma.chapter.findUniqueOrThrow({ where: { id: chapters[1].id } });
    assert.equal(plan.title, title);
    assert.equal(exec.expectation, "AI SUMMARY");
  }
});

test("Stage 1 remediation round 6 batch 3 (W7): delayed snapshot metadata upsert must not resurrect pruned automatic snapshot metadata", async () => {
  const app = new DefaultNovelApplicationServices();
  const { novel } = await seedBookWithVolumes("w7-auto-prune-meta");
  const prevRetention = process.env.NOVEL_SNAPSHOT_RETENTION_COUNT;
  process.env.NOVEL_SNAPSHOT_RETENTION_COUNT = "1";
  const origUpsert = prisma.directorNextArtifact.upsert;
  let snapB;
  let injected = false;
  prisma.directorNextArtifact.upsert = async function (args) {
    if (!injected && args.update?.contentRef?.includes("SUMMARY_A")) {
      injected = true;
      snapB = await app.createNovelSnapshot(novel.id, "auto_milestone", "B", { changesSummary: "SUMMARY_B" });
    }
    return origUpsert.call(prisma.directorNextArtifact, args);
  };
  try {
    await app.createNovelSnapshot(novel.id, "before_pipeline", "A", { changesSummary: "SUMMARY_A" });
    assert.equal(injected, true);
    const snapshots = await prisma.novelSnapshot.findMany({ where: { novelId: novel.id }, select: { id: true } });
    const metaRows = await prisma.directorNextArtifact.findMany({
      where: { novelId: novel.id, type: "novel_snapshot_meta" },
      select: { scope: true },
    });
    assert.deepEqual(snapshots.map((s) => s.id), [snapB.id]);
    assert.deepEqual(metaRows.map((m) => m.scope), [snapB.id]);
  } finally {
    prisma.directorNextArtifact.upsert = origUpsert;
    if (prevRetention === undefined) {
      delete process.env.NOVEL_SNAPSHOT_RETENTION_COUNT;
    } else {
      process.env.NOVEL_SNAPSHOT_RETENTION_COUNT = prevRetention;
    }
  }
});
