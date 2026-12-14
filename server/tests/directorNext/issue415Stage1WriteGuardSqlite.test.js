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
