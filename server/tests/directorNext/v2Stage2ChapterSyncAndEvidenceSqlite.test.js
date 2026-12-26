const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { mkdtempSync, readFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const express = require("express");
const Sqlite = require("better-sqlite3");
const { fullSchemaSql } = require("../production/persistence/sqliteFixture.cjs");

const database = join(mkdtempSync(join(tmpdir(), "v2-stage2-chapter-sync-evidence-")), "isolated.sqlite");
const sqlite = new Sqlite(database);
sqlite.exec(fullSchemaSql());
sqlite.close();
process.env.DATABASE_URL = `file:${database}`;
process.env.AI_NOVEL_DATABASE_MODE = "sqlite";

const { prisma } = require("../../dist/db/prisma");
const { errorHandler } = require("../../dist/middleware/errorHandler");
const { mountDirectorNext } = require("../../dist/modules/director/http");
const { readChapterChangeReport } = require("../../dist/app/director/workspace/chapterChangeReport");
const { retryChapterSyncSteps } = require("../../dist/app/director/workspace/chapterSyncRetry");
const {
  buildTimelineSyncContentHash,
  MANUAL_CHAPTER_SYNC_TYPE,
  TIMELINE_FINALIZATION_ARTIFACT_TYPE,
  TIMELINE_MANUAL_SYNC_MODE,
} = require("../../dist/services/novel/chapterEditor/synchronization/contracts");
const { buildChapterArtifactContentHash } = require("../../dist/services/novel/runtime/artifactSync/contracts");
const { recordChapterContextDeliveryReceipt } = require("../../dist/services/novel/runtime/chapterContextDeliveryReceipt");
const {
  readPendingPostRestoreFollowUp,
  runChapterPostRestoreFollowUps,
} = require("../../dist/services/novel/snapshot/snapshotPostRestoreFollowUp");
const { reverifyChapterVoiceSamples } = require("../../dist/services/novel/characterDialogue/voiceReverification");
const { encodeAttributedVoiceQuote } = require("../../dist/services/novel/characterDialogue/voiceContext");
const PENDING_FOLLOWUP_ARTIFACT_TYPE = "novel_snapshot_restore_followup_pending";
const { seedBookWithVolumes } = require("./issue415VolumeFixture.cjs");

test.after(async () => {
  await prisma.$disconnect();
});

async function withDirectorServer(run) {
  const app = express();
  app.use(express.json());
  mountDirectorNext(app, {
    commandService: { execute: async () => ({ runId: "unused", controlVersion: 0 }) },
    projectionService: { get: async () => ({}) },
    runRepository: {
      findActiveRunIdByNovel: async () => null,
      listRunIds: async () => [],
      getContract: async () => null,
      getControl: async () => null,
    },
    eventLog: { list: async () => [] },
    readChapterChangeReport,
    retryChapterSync: retryChapterSyncSteps,
  });
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/api/director-next`;
  try {
    return await run(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("T09 architecture boundary: read-only chapterChangeReport imports only lightweight sync contracts, never execution services", () => {
  const source = readFileSync(
    join(__dirname, "../../src/app/director/workspace/chapterChangeReport.ts"),
    "utf8",
  );
  assert.match(source, /synchronization\/contracts/);
  assert.doesNotMatch(source, /ManualChapterSyncService/);
  assert.doesNotMatch(source, /ChapterArtifactBackgroundSyncService/);
  assert.doesNotMatch(source, /readActiveManuscriptChapters/);
});

test("T09 / A2.4: manual edit sync failure surfaces exact reason and partial retry re-queues ONLY failed step without touching prose", async () => {
  const { novel, chapters } = await seedBookWithVolumes("t09-partial-retry");
  const ch1Prose = "林渊推开旧巷铁门，拾起一枚沾灰的铜钥匙，决定明夜再探城北。";
  await prisma.chapter.update({
    where: { id: chapters[0].id },
    data: {
      content: ch1Prose,
      authorProvenance: "human_edited",
      humanEditedAt: new Date("2026-12-16T01:00:00.000Z"),
    },
  });

  const artifactHash = buildChapterArtifactContentHash(ch1Prose);
  const timelineHash = buildTimelineSyncContentHash(ch1Prose);

  // Artifact sync failed with explicit model timeout error; timeline sync already succeeded!
  await prisma.chapterArtifactSyncCheckpoint.create({
    data: {
      novelId: novel.id,
      chapterId: chapters[0].id,
      contentHash: artifactHash,
      artifactType: MANUAL_CHAPTER_SYNC_TYPE,
      syncMode: "manual",
      status: "failed",
      sourceType: "manual_chapter_save",
      metadataJson: JSON.stringify({
        novelId: novel.id,
        chapterId: chapters[0].id,
        contentHash: artifactHash,
        revision: "rev-fail-1",
        result: { status: "failed", reason: "上游模型服务 503 暂时不可用" },
      }),
    },
  });
  await prisma.chapterArtifactSyncCheckpoint.create({
    data: {
      novelId: novel.id,
      chapterId: chapters[0].id,
      contentHash: timelineHash,
      artifactType: TIMELINE_FINALIZATION_ARTIFACT_TYPE,
      syncMode: TIMELINE_MANUAL_SYNC_MODE,
      status: "succeeded",
      sourceType: "manual_edit",
      metadataJson: JSON.stringify({ jobKey: "timeline-ok-1" }),
    },
  });

  await withDirectorServer(async (baseUrl) => {
    const reportRes = await fetch(`${baseUrl}/novels/${novel.id}/chapters/${chapters[0].id}/change-report`);
    assert.equal(reportRes.status, 200);
    const { data: report } = await reportRes.json();

    assert.equal(report.syncStatus, "partial");
    assert.match(report.syncStatusMessage, /上游模型服务 503/);
    assert.equal(report.evidenceFreshness.status, "stale");
    assert.equal(report.recap, null, "Stale recap must not be displayed while artifact sync failed");
    assert.deepEqual(report.retrySync.retryableSteps, ["artifact_sync"]);
    assert.equal(report.retrySync.canRetry, true);

    const artifactStep = report.syncSteps.find((s) => s.key === "artifact_sync");
    const timelineStep = report.syncSteps.find((s) => s.key === "timeline_sync");
    assert.equal(artifactStep.status, "failed");
    assert.equal(artifactStep.retryable, true);
    assert.match(artifactStep.reason, /503/);
    assert.equal(timelineStep.status, "complete");
    assert.equal(timelineStep.retryable, false);

    // Next-chapter basis surfaces pending_check item instead of pretending un-synced edits are confirmed
    assert.equal(report.nextChapterBasis.targetChapterOrder, 2);
    assert.equal(report.nextChapterBasis.predictedItems[0].sourceKind, "pending_check");

    // Partial retry queues ONLY artifact_sync and leaves prose & timeline untouched
    const retryRes = await fetch(`${baseUrl}/novels/${novel.id}/chapters/${chapters[0].id}/retry-sync`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(retryRes.status, 200);
    const { data: retryData } = await retryRes.json();
    assert.equal(retryData.steps.length, 1);
    assert.equal(retryData.steps[0].key, "artifact_sync");
    assert.equal(retryData.steps[0].outcome, "queued");
    assert.equal(retryData.report.syncStatus, "syncing");

    // Verify chapter prose and provenance were NOT modified
    const reloadedChapter = await prisma.chapter.findUnique({ where: { id: chapters[0].id } });
    assert.equal(reloadedChapter.content, ch1Prose);
    assert.equal(reloadedChapter.authorProvenance, "human_edited");

    // Calling retry again while syncing skips cleanly without duplicating jobs
    const secondRetryRes = await fetch(`${baseUrl}/novels/${novel.id}/chapters/${chapters[0].id}/retry-sync`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ steps: ["artifact_sync", "timeline_sync"] }),
    });
    assert.equal(secondRetryRes.status, 200);
    const { data: secondRetryData } = await secondRetryRes.json();
    assert.equal(secondRetryData.steps.every((step) => step.outcome === "skipped"), true);

    // Cross-book 404 & blank chapter 400
    const blankRes = await fetch(`${baseUrl}/novels/${novel.id}/chapters/${chapters[1].id}/retry-sync`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(blankRes.status, 400);
    const missingRes = await fetch(`${baseUrl}/novels/${novel.id}/chapters/non-existent-ch/retry-sync`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(missingRes.status, 404);
  });
});

test("T09 / A2.5: verified quote evidence enters next-chapter basis, invalidates after prose edit, and exposes actual N+1 delivery receipt", async () => {
  const { novel, chapters } = await seedBookWithVolumes("t09-evidence-delivery");
  const ch1v1 = "雨夜钟楼下，林渊拾起一枚带血铜钥匙，听见巷口马车急停。";
  await prisma.chapter.update({
    where: { id: chapters[0].id },
    data: {
      content: ch1v1,
      chapterStatus: "completed",
      generationState: "approved",
      updatedAt: new Date("2026-12-16T01:00:00.000Z"),
    },
  });
  await prisma.chapter.update({
    where: { id: chapters[1].id },
    data: {
      content: "次日黎明，林渊带着钥匙潜入钟楼档案室。",
      taskSheet: "林渊凭借铜钥匙打开档案室暗格，发现旧案线索。",
      chapterStatus: "completed",
      generationState: "approved",
      updatedAt: new Date("2026-12-16T02:00:00.000Z"),
    },
  });

  const hashV1 = buildChapterArtifactContentHash(ch1v1);
  await prisma.chapterArtifactSyncCheckpoint.create({
    data: {
      novelId: novel.id,
      chapterId: chapters[0].id,
      contentHash: hashV1,
      artifactType: MANUAL_CHAPTER_SYNC_TYPE,
      syncMode: "manual",
      status: "succeeded",
      sourceType: "manual_chapter_save",
    },
  });
  await prisma.chapterSummary.create({
    data: {
      novelId: novel.id,
      chapterId: chapters[0].id,
      summary: "林渊在雨夜钟楼下获得带血铜钥匙。",
    },
  });
  await prisma.payoffLedgerItem.create({
    data: {
      novelId: novel.id,
      ledgerKey: "copper-key-clue",
      title: "带血铜钥匙",
      summary: "指向钟楼档案室暗格的关键线索。",
      scopeType: "book",
      currentStatus: "setup",
      setupChapterId: chapters[0].id,
      evidenceJson: JSON.stringify(["林渊拾起一枚带血铜钥匙", "不存在的伪造原句"]),
    },
  });

  // Persist actual writer context receipt for Chapter 2 using real novel.chapter.writer context groups
  await recordChapterContextDeliveryReceipt({
    novelId: novel.id,
    chapterId: chapters[1].id,
    promptId: "novel.chapter.writer",
    promptVersion: "v2",
    stage: "draft",
    selectedBlocks: [
      { id: "book_contract", group: "book_contract", content: "书级约定内容" },
      { id: "recent_chapters", group: "recent_chapters", content: "前文摘要内容" },
      { id: "obligation_contract", group: "obligation_contract", content: "本章义务合约" },
      { id: "reader_experience", group: "reader_experience", content: "读者体验合同" },
      { id: "style_contract", group: "style_contract", content: "风格合约" },
      { id: "participant_subset", group: "participant_subset", content: "出场角色子集" },
      { id: "local_state", group: "local_state", content: "当前局面" },
      { id: "custom_slot:tone", group: "custom_slot", content: "作者自定义风格补充" },
    ],
    droppedBlockIds: ["rag_context", "world_slice_block_1"],
    summarizedBlockIds: ["recent_chapters"],
    allBlockGroupsById: new Map([
      ["rag_context", "rag_context"],
      ["world_slice_block_1", "world_rules"],
    ]),
  });

  // 1. Fresh state: verified quote enters next-chapter basis as confirmed_fact, fabricated quote filtered out
  const freshReport = await readChapterChangeReport(novel.id, chapters[0].id);
  assert.equal(freshReport.syncStatus, "complete");
  assert.equal(freshReport.evidenceFreshness.status, "fresh");
  assert.equal(freshReport.recap, "林渊在雨夜钟楼下获得带血铜钥匙。");
  assert.ok(freshReport.nextChapterBasis.predictedItems.length <= 3);
  const foreshadowBasis = freshReport.nextChapterBasis.predictedItems.find((item) => item.category === "foreshadow");
  assert.ok(foreshadowBasis);
  assert.equal(foreshadowBasis.sourceKind, "confirmed_fact");
  assert.deepEqual(foreshadowBasis.evidenceQuotes, ["林渊拾起一枚带血铜钥匙"]);
  assert.equal(foreshadowBasis.verifiedAgainstCurrentProse, true);

  // Actual delivery receipt for Chapter 2 surfaces human-readable Chinese labels from canonical contextGroupLabels
  assert.equal(freshReport.nextChapterBasis.actualDelivery.recorded, true);
  assert.equal(freshReport.nextChapterBasis.actualDelivery.includedMaterials.length, 8);
  assert.equal(
    freshReport.nextChapterBasis.actualDelivery.includedMaterials.find((m) => m.id === "recent_chapters").summarized,
    true,
  );
  assert.equal(
    freshReport.nextChapterBasis.actualDelivery.includedMaterials.find((m) => m.id === "obligation_contract").label,
    "本章义务合约",
  );
  assert.equal(
    freshReport.nextChapterBasis.actualDelivery.includedMaterials.find((m) => m.id === "reader_experience").label,
    "读者体验合同",
  );
  assert.equal(
    freshReport.nextChapterBasis.actualDelivery.includedMaterials.find((m) => m.id === "style_contract").label,
    "风格合约",
  );
  assert.equal(
    freshReport.nextChapterBasis.actualDelivery.includedMaterials.find((m) => m.id === "participant_subset").label,
    "出场角色子集",
  );
  assert.equal(
    freshReport.nextChapterBasis.actualDelivery.includedMaterials.find((m) => m.id === "local_state").label,
    "当前局面",
  );
  assert.equal(
    freshReport.nextChapterBasis.actualDelivery.includedMaterials.find((m) => m.id === "custom_slot:tone").label,
    "自定义提示词补充",
  );
  for (const material of freshReport.nextChapterBasis.actualDelivery.includedMaterials) {
    assert.notEqual(material.label, material.id, `Material ${material.id} must not expose raw internal ID`);
  }
  assert.ok(
    freshReport.nextChapterBasis.actualDelivery.omittedMaterials.some(
      (m) => m.id === "rag_context" && m.label === "检索补充",
    ),
  );
  assert.ok(
    freshReport.nextChapterBasis.actualDelivery.omittedMaterials.some(
      (m) => m.id === "world_slice_block_1" && m.label === "世界规则",
    ),
  );

  // 2. Author edits Chapter 1 to remove the copper key sentence -> evidence immediately becomes stale
  await prisma.chapter.update({
    where: { id: chapters[0].id },
    data: {
      content: "雨夜钟楼下，林渊没有停留，径直穿过石巷返回住所。",
      humanEditedAt: new Date("2026-12-16T04:00:00.000Z"),
      updatedAt: new Date("2026-12-16T04:00:00.000Z"),
    },
  });

  const staleReport = await readChapterChangeReport(novel.id, chapters[0].id);
  assert.equal(staleReport.syncStatus, "partial");
  assert.equal(staleReport.evidenceFreshness.status, "stale");
  assert.equal(staleReport.recap, null);
  assert.deepEqual(staleReport.foreshadowChanges[0].evidenceQuotes, []);
  assert.equal(staleReport.nextChapterBasis.predictedItems[0].sourceKind, "pending_check");
  assert.ok(
    staleReport.nextChapterBasis.actualDelivery.omittedMaterials.some((m) => m.id.startsWith("stale_previous_chapter:")),
    "Actual delivery must flag that Chapter 1 was edited after Chapter 2 was generated",
  );
});

test("PR #431 P1: retrying a single failed post-restore step preserves other unresolved failed tasks until they are also retried", async () => {
  const { novel, chapters } = await seedBookWithVolumes("pr431-partial-followup-retry");
  const ch = chapters[0];
  const contentHash = buildChapterArtifactContentHash(ch.content);

  // Seed a pending post-restore follow-up record with TWO failed tasks
  await prisma.directorNextArtifact.create({
    data: {
      id: `${novel.id}:${PENDING_FOLLOWUP_ARTIFACT_TYPE}:${ch.id}`,
      novelId: novel.id,
      type: PENDING_FOLLOWUP_ARTIFACT_TYPE,
      scope: ch.id,
      version: 1,
      status: "failed",
      protectedUserContent: false,
      contentHash,
      contentRef: JSON.stringify({
        chapterId: ch.id,
        chapterOrder: ch.order,
        chapterTitle: ch.title,
        contentHash,
        failedTasks: [
          {
            task: "chapter_artifact_sync",
            error: "Simulated artifact sync failure",
            failedAt: "2026-12-16T01:00:00.000Z",
          },
          {
            task: "voice_reverification",
            error: "Simulated voice failure",
            failedAt: "2026-12-16T01:00:05.000Z",
          },
        ],
      }),
    },
  });

  // 1. Retry ONLY artifact_sync -> voice_reverification MUST remain failed & retryable with original error
  const partialRetry = await retryChapterSyncSteps(novel.id, ch.id, { steps: ["artifact_sync"] });
  assert.equal(partialRetry.steps.length, 1);
  assert.equal(partialRetry.steps[0].key, "artifact_sync");
  assert.equal(partialRetry.steps[0].outcome, "queued");

  const pendingAfterPartial = await readPendingPostRestoreFollowUp(novel.id, ch.id);
  assert.ok(pendingAfterPartial, "Pending follow-up record must NOT be cleared while voice_reverification is still unresolved");
  assert.deepEqual(
    pendingAfterPartial.failedTasks.map((t) => ({ task: t.task, error: t.error })),
    [{ task: "voice_reverification", error: "Simulated voice failure" }],
  );

  const voiceStepAfterPartial = partialRetry.report.syncSteps.find((s) => s.key === "voice_reverification");
  assert.ok(voiceStepAfterPartial);
  assert.equal(voiceStepAfterPartial.status, "failed");
  assert.equal(voiceStepAfterPartial.retryable, true);
  assert.equal(voiceStepAfterPartial.reason, "Simulated voice failure");
  assert.ok(partialRetry.report.retrySync.retryableSteps.includes("voice_reverification"));

  // 2. Now retry voice_reverification -> all failed tasks resolved, pending follow-up record is cleared
  const secondRetry = await retryChapterSyncSteps(novel.id, ch.id, { steps: ["voice_reverification"] });
  assert.equal(secondRetry.steps.length, 1);
  assert.equal(secondRetry.steps[0].key, "voice_reverification");
  assert.equal(secondRetry.steps[0].outcome, "succeeded");

  const pendingAfterAll = await readPendingPostRestoreFollowUp(novel.id, ch.id);
  assert.equal(pendingAfterAll, null, "Pending follow-up record should be cleared only after all failed tasks succeed");
  const voiceStepAfterAll = secondRetry.report.syncSteps.find((s) => s.key === "voice_reverification");
  assert.equal(voiceStepAfterAll.status, "complete");
});

test("PR #431 audit P1-1: explicit timeline_sync retry skips already completed auto/pipeline timeline without marking it stale", async () => {
  const { novel, chapters } = await seedBookWithVolumes("pr431-audit-timeline-complete");
  const ch = chapters[0];
  const timelineHash = buildTimelineSyncContentHash(ch.content);

  await prisma.chapterArtifactSyncCheckpoint.create({
    data: {
      novelId: novel.id,
      chapterId: ch.id,
      contentHash: timelineHash,
      artifactType: TIMELINE_FINALIZATION_ARTIFACT_TYPE,
      syncMode: "auto",
      status: "succeeded",
      sourceType: "pipeline",
    },
  });

  const beforeJobs = await prisma.novelSideEffectJob.count({
    where: { novelId: novel.id, jobType: "chapter.timelineFinalization" },
  });

  const result = await retryChapterSyncSteps(novel.id, ch.id, { steps: ["timeline_sync"] });
  assert.equal(result.steps.length, 1);
  assert.equal(result.steps[0].key, "timeline_sync");
  assert.equal(result.steps[0].outcome, "skipped");

  const checkpointsAfter = await prisma.chapterArtifactSyncCheckpoint.findMany({
    where: { novelId: novel.id, chapterId: ch.id, artifactType: TIMELINE_FINALIZATION_ARTIFACT_TYPE },
  });
  assert.equal(checkpointsAfter.length, 1);
  assert.equal(checkpointsAfter[0].status, "succeeded");

  const afterJobs = await prisma.novelSideEffectJob.count({
    where: { novelId: novel.id, jobType: "chapter.timelineFinalization" },
  });
  assert.equal(afterJobs, beforeJobs, "Completed timeline must not enqueue a redundant background job");
});

test("PR #431 audit P1-2: next-chapter basis skips archived Chapter 2 and resolves active Chapter 3", async () => {
  const { novel, chapters } = await seedBookWithVolumes("pr431-audit-archived-next");
  const [ch1, ch2, ch3] = chapters;

  await prisma.chapter.update({
    where: { id: ch2.id },
    data: {
      title: "第二章（已归档旧稿）",
      taskSheet: "旧第二章任务，绝不能出现在第 1 章的下一章依据里",
      content: "旧第二章正文",
    },
  });
  await prisma.chapter.update({
    where: { id: ch3.id },
    data: {
      title: "第三章（现行下一章）",
      taskSheet: "林渊顺着铜钥匙线索潜入钟楼地下室",
      content: "第三章正式正文",
      updatedAt: new Date("2026-12-16T05:00:00.000Z"),
    },
  });

  const project = await prisma.manuscriptProject.create({
    data: {
      novel: { connect: { id: novel.id } },
    },
  });
  await prisma.manuscriptUnit.createMany({
    data: [
      { projectId: project.id, chapterId: ch1.id, displayOrder: 1, originalTitle: ch1.title, status: "active" },
      { projectId: project.id, chapterId: ch2.id, displayOrder: 2, originalTitle: "第二章（已归档旧稿）", status: "archived" },
      { projectId: project.id, chapterId: ch3.id, displayOrder: 3, originalTitle: "第三章（现行下一章）", status: "active" },
    ],
  });

  await recordChapterContextDeliveryReceipt({
    novelId: novel.id,
    chapterId: ch3.id,
    promptId: "novel.chapter.writer",
    promptVersion: "v2",
    stage: "draft",
    selectedBlocks: [{ id: "book_contract", group: "book_contract", content: "书级合约" }],
    droppedBlockIds: [],
    summarizedBlockIds: [],
  });

  const report = await readChapterChangeReport(novel.id, ch1.id);
  assert.ok(report.nextChapterBasis);
  assert.equal(report.nextChapterBasis.targetChapterOrder, 3);
  assert.equal(report.nextChapterBasis.targetChapterId, ch3.id);
  assert.equal(report.nextChapterBasis.targetChapterTitle, "第三章（现行下一章）");
  assert.equal(report.nextChapterBasis.actualDelivery.recorded, true);
  assert.equal(report.nextChapterBasis.actualDelivery.includedMaterials.length, 1);
  assert.equal(
    report.nextChapterBasis.predictedItems.some((item) => item.detail.includes("旧第二章任务")),
    false,
    "Archived Chapter 2 task sheet must not appear in Chapter 1 next-chapter basis",
  );
});

test("PR #431 audit P2-3: concurrent retry requests for the same version enqueue at most one background job per step", async () => {
  const { novel, chapters } = await seedBookWithVolumes("pr431-audit-concurrent-retry");
  const ch = chapters[0];
  const contentHash = buildChapterArtifactContentHash(ch.content);
  const timelineHash = buildTimelineSyncContentHash(ch.content);

  await prisma.chapterArtifactSyncCheckpoint.createMany({
    data: [
      {
        novelId: novel.id,
        chapterId: ch.id,
        contentHash,
        artifactType: MANUAL_CHAPTER_SYNC_TYPE,
        syncMode: "manual",
        status: "failed",
        sourceType: "manual_chapter_save",
      },
      {
        novelId: novel.id,
        chapterId: ch.id,
        contentHash: timelineHash,
        artifactType: TIMELINE_FINALIZATION_ARTIFACT_TYPE,
        syncMode: TIMELINE_MANUAL_SYNC_MODE,
        status: "failed",
        sourceType: "manual_edit",
      },
    ],
  });

  const [first, second] = await Promise.all([
    retryChapterSyncSteps(novel.id, ch.id, { steps: ["artifact_sync", "timeline_sync"] }),
    retryChapterSyncSteps(novel.id, ch.id, { steps: ["artifact_sync", "timeline_sync"] }),
  ]);

  const artifactOutcomes = [
    first.steps.find((s) => s.key === "artifact_sync").outcome,
    second.steps.find((s) => s.key === "artifact_sync").outcome,
  ].sort();
  const timelineOutcomes = [
    first.steps.find((s) => s.key === "timeline_sync").outcome,
    second.steps.find((s) => s.key === "timeline_sync").outcome,
  ].sort();

  assert.deepEqual(artifactOutcomes, ["queued", "skipped"]);
  assert.deepEqual(timelineOutcomes, ["queued", "skipped"]);

  const manualJobs = await prisma.novelSideEffectJob.count({
    where: { novelId: novel.id, jobType: "chapter.manualSync" },
  });
  const timelineJobs = await prisma.novelSideEffectJob.count({
    where: { novelId: novel.id, jobType: "chapter.timelineFinalization" },
  });
  assert.equal(manualJobs, 1, "Concurrent artifact_sync retries must only create 1 background job");
  assert.equal(timelineJobs, 1, "Concurrent timeline_sync retries must only create 1 background job");
});

test("PR #431 audit P2-4: unsynced saved prose marks both artifact step and evidenceFreshness as stale consistently", async () => {
  const { novel, chapters } = await seedBookWithVolumes("pr431-audit-unsynced-stale");
  const ch = chapters[0];

  const report = await readChapterChangeReport(novel.id, ch.id);
  const artifactStep = report.syncSteps.find((s) => s.key === "artifact_sync");
  assert.ok(artifactStep);
  assert.equal(report.syncStatus, "partial");
  assert.equal(artifactStep.status, "stale");
  assert.equal(report.evidenceFreshness.status, "stale");
  assert.equal(report.evidenceFreshness.hasStaleItems, true);
});

test("beta audit P1-1: partial artifact failure (one succeeded + one failed checkpoint for same hash) actually queues retry instead of skipping", async () => {
  const { novel, chapters } = await seedBookWithVolumes("beta-audit-partial-artifact-fail");
  const ch = chapters[0];
  const contentHash = buildChapterArtifactContentHash(ch.content);

  await prisma.chapterArtifactSyncCheckpoint.createMany({
    data: [
      {
        novelId: novel.id,
        chapterId: ch.id,
        contentHash,
        artifactType: "artifact_delta",
        syncMode: "auto",
        status: "succeeded",
        sourceType: "pipeline",
      },
      {
        novelId: novel.id,
        chapterId: ch.id,
        contentHash,
        artifactType: "character_location",
        syncMode: "auto",
        status: "failed",
        sourceType: "pipeline",
        metadataJson: JSON.stringify({ error: "人物位置更新失败" }),
      },
    ],
  });

  const beforeReport = await readChapterChangeReport(novel.id, ch.id);
  const artifactBefore = beforeReport.syncSteps.find((s) => s.key === "artifact_sync");
  assert.equal(artifactBefore.status, "failed");
  assert.equal(artifactBefore.retryable, true);

  const retry = await retryChapterSyncSteps(novel.id, ch.id, { steps: ["artifact_sync"] });
  assert.equal(retry.steps.length, 1);
  assert.equal(retry.steps[0].outcome, "queued");

  const queuedJobs = await prisma.novelSideEffectJob.count({
    where: { novelId: novel.id, jobType: "chapter.manualSync" },
  });
  assert.equal(queuedJobs, 1, "Partial artifact failure must enqueue a real chapter.manualSync retry job");

  // Once manual retry succeeds for the same contentHash (at T2 > T1), overall syncStatus &
  // evidenceFreshness converge to complete/fresh even though the older character_location failed row remains.
  const t2 = new Date(Date.now() + 5_000);
  await prisma.chapterArtifactSyncCheckpoint.updateMany({
    where: {
      novelId: novel.id,
      chapterId: ch.id,
      contentHash,
      artifactType: MANUAL_CHAPTER_SYNC_TYPE,
    },
    data: { status: "succeeded", updatedAt: t2 },
  });
  const afterComplete = await readChapterChangeReport(novel.id, ch.id);
  assert.equal(afterComplete.syncStatus, "complete");
  assert.equal(afterComplete.evidenceFreshness.status, "fresh");
  assert.equal(afterComplete.evidenceFreshness.hasStaleItems, false);
  assert.equal(afterComplete.syncSteps.find((s) => s.key === "artifact_sync").status, "complete");
  assert.equal(afterComplete.retrySync.canRetry, false);

  // Full lifecycle: if a NEW sub-artifact failure occurs STRICTLY AFTER manual sync succeeded (at T3 > T2),
  // it must NOT be hidden by the earlier manual success — report & retry must both treat it as failed/retryable.
  const t3 = new Date(t2.getTime() + 5_000);
  await prisma.chapterArtifactSyncCheckpoint.updateMany({
    where: {
      novelId: novel.id,
      chapterId: ch.id,
      contentHash,
      artifactType: "character_location",
    },
    data: {
      status: "failed",
      metadataJson: JSON.stringify({ error: "后续再次触发人物位置更新失败" }),
      updatedAt: t3,
    },
  });
  const afterLaterFailure = await readChapterChangeReport(novel.id, ch.id);
  const artifactAfterLaterFailure = afterLaterFailure.syncSteps.find((s) => s.key === "artifact_sync");
  assert.equal(afterLaterFailure.syncStatus, "partial");
  assert.equal(afterLaterFailure.evidenceFreshness.status, "stale");
  assert.equal(artifactAfterLaterFailure.status, "failed");
  assert.equal(artifactAfterLaterFailure.retryable, true);
  assert.match(artifactAfterLaterFailure.reason, /后续再次触发人物位置更新失败/);

  const retryAgain = await retryChapterSyncSteps(novel.id, ch.id, { steps: ["artifact_sync"] });
  assert.equal(retryAgain.steps[0].outcome, "queued");
  const totalJobs = await prisma.novelSideEffectJob.count({
    where: { novelId: novel.id, jobType: "chapter.manualSync" },
  });
  assert.equal(totalJobs, 2, "New sub-task failure after manual success must allow a second retry job");
});

test("PR #434 lifecycle P1-1: consecutive restores with voice failures replace obsolete V1 record with V2 failure and keep V2 retryable", async () => {
  const { novel, chapters } = await seedBookWithVolumes("pr434-consecutive-restores-voice-fail");
  const ch = chapters[0];
  const v1Content = "第一次恢复的历史正文版本。";
  const v2Content = "第二次恢复的历史正文版本，内容完全不同。";
  const v1Hash = buildChapterArtifactContentHash(v1Content);
  const v2Hash = buildChapterArtifactContentHash(v2Content);

  const origMindFindMany = prisma.characterMindSnapshot.findMany.bind(prisma.characterMindSnapshot);
  let failMessage = "第一次恢复声线失败";
  prisma.characterMindSnapshot.findMany = async () => {
    throw new Error(failMessage);
  };
  try {
    // Restore 1 -> V1 is live, voice verification fails -> pending record stored for V1
    await prisma.chapter.update({ where: { id: ch.id }, data: { content: v1Content } });
    await runChapterPostRestoreFollowUps({
      novelId: novel.id,
      chapterId: ch.id,
      chapterOrder: ch.order,
      chapterTitle: ch.title,
      restoredContent: v1Content,
      onlyTasks: ["voice_reverification"],
    });
    const pendingV1 = await readPendingPostRestoreFollowUp(novel.id, ch.id);
    assert.ok(pendingV1);
    assert.equal(pendingV1.contentHash, v1Hash);
    assert.equal(pendingV1.failedTasks[0].error, "第一次恢复声线失败");

    // Restore 2 -> V2 is now live, voice verification fails again -> MUST overwrite obsolete V1 record with V2!
    failMessage = "第二次恢复声线失败";
    await prisma.chapter.update({ where: { id: ch.id }, data: { content: v2Content } });
    await runChapterPostRestoreFollowUps({
      novelId: novel.id,
      chapterId: ch.id,
      chapterOrder: ch.order,
      chapterTitle: ch.title,
      restoredContent: v2Content,
      onlyTasks: ["voice_reverification"],
    });
  } finally {
    prisma.characterMindSnapshot.findMany = origMindFindMany;
  }

  const pendingV2 = await readPendingPostRestoreFollowUp(novel.id, ch.id);
  assert.ok(pendingV2, "Second restore failure must be persisted");
  assert.equal(pendingV2.contentHash, v2Hash, "Obsolete V1 record must be overwritten by current live V2 failure");
  assert.equal(pendingV2.failedTasks[0].error, "第二次恢复声线失败");

  const reportV2 = await readChapterChangeReport(novel.id, ch.id);
  const voiceStepV2 = reportV2.syncSteps.find((s) => s.key === "voice_reverification");
  assert.equal(voiceStepV2.status, "failed");
  assert.equal(voiceStepV2.retryable, true);
  assert.equal(voiceStepV2.reason, "第二次恢复声线失败");

  // Retrying V2 now succeeds and clears the pending record cleanly
  const retryV2 = await retryChapterSyncSteps(novel.id, ch.id, { steps: ["voice_reverification"] });
  assert.equal(retryV2.steps[0].outcome, "succeeded");
  assert.equal(await readPendingPostRestoreFollowUp(novel.id, ch.id), null);
});

test("PR #434 lifecycle P1-2: in-flight old-version voice reverification cannot delete valid voice evidence written for newer prose", async () => {
  const { novel, chapters } = await seedBookWithVolumes("pr434-voice-evidence-concurrency");
  const ch = chapters[0];
  const oldContent = "旧稿正文：只有窗外细雨，没有角色新对白。";
  const newQuote = "新稿独有台词：这本账册今晚必须当众核清。";
  const newContent = `林渊拍案而起，沉声道：“${newQuote}”`;
  const taggedNewQuote = encodeAttributedVoiceQuote(newQuote, newContent);

  await prisma.chapter.update({ where: { id: ch.id }, data: { content: oldContent } });
  const character = await prisma.character.create({
    data: {
      novelId: novel.id,
      name: "林渊",
      role: "protagonist",
    },
  });
  const mindSnapshot = await prisma.characterMindSnapshot.create({
    data: {
      novelId: novel.id,
      characterId: character.id,
      sourceChapterId: ch.id,
      sourceType: "chapter_extract",
      currentInterpretation: "林渊决心当众查清账册。",
      evidenceJson: JSON.stringify([taggedNewQuote]),
    },
  });

  // Simulate author saving newContent right after old-prose reverification reads snapshots
  // and right before its write transaction attempts to drop quotes absent from oldContent.
  const origFindMany = prisma.characterMindSnapshot.findMany.bind(prisma.characterMindSnapshot);
  let savedNewProseMidFlight = false;
  prisma.characterMindSnapshot.findMany = async (...args) => {
    const rows = await origFindMany(...args);
    if (!savedNewProseMidFlight) {
      savedNewProseMidFlight = true;
      await prisma.chapter.update({
        where: { id: ch.id },
        data: { content: newContent, updatedAt: new Date("2026-12-16T08:00:00.000Z") },
      });
    }
    return rows;
  };

  let res;
  try {
    res = await reverifyChapterVoiceSamples({
      novelId: novel.id,
      chapterId: ch.id,
      chapterContent: oldContent,
    });
  } finally {
    prisma.characterMindSnapshot.findMany = origFindMany;
  }

  assert.equal(savedNewProseMidFlight, true);
  assert.equal(res.skippedStaleVersion, true);
  assert.equal(res.droppedQuoteCount, 0);

  const afterSnapshot = await prisma.characterMindSnapshot.findUniqueOrThrow({
    where: { id: mindSnapshot.id },
    select: { evidenceJson: true },
  });
  assert.deepEqual(
    JSON.parse(afterSnapshot.evidenceJson),
    [taggedNewQuote],
    "Valid voice evidence belonging to newer prose MUST NOT be wiped by a stale old-prose reverification",
  );
});

test("PR #434 review P1-2: stale old-prose voice_reverification retry cannot clear a newly saved version's pending failure record", async () => {
  const { novel, chapters } = await seedBookWithVolumes("pr434-stale-voice-followup-guard");
  const ch = chapters[0];
  const oldContent = ch.content;
  const oldHash = buildChapterArtifactContentHash(oldContent);
  const newContent = "作者在旧声线补做执行过程中保存的新版正文，其声线核验失败记录必须保留。";
  const newHash = buildChapterArtifactContentHash(newContent);
  const pendingRowId = `${novel.id}:${PENDING_FOLLOWUP_ARTIFACT_TYPE}:${ch.id}`;

  await prisma.directorNextArtifact.create({
    data: {
      id: pendingRowId,
      novelId: novel.id,
      type: PENDING_FOLLOWUP_ARTIFACT_TYPE,
      scope: ch.id,
      version: 1,
      status: "pending",
      protectedUserContent: false,
      contentHash: "old-row-hash",
      contentRef: JSON.stringify({
        chapterId: ch.id,
        chapterOrder: ch.order,
        chapterTitle: ch.title,
        contentHash: oldHash,
        failedTasks: [{ task: "voice_reverification", error: "旧稿声线核验失败", failedAt: "2026-12-16T01:00:00.000Z" }],
      }),
    },
  });

  // Simulate new prose being saved WITH its own voice_reverification failure record right after
  // voice_reverification checks liveChapter and starts reverifyChapterVoiceSamples (characterMindSnapshot.findMany).
  const originalMindFindMany = prisma.characterMindSnapshot.findMany.bind(prisma.characterMindSnapshot);
  let injectedNewVersion = false;
  prisma.characterMindSnapshot.findMany = async (...args) => {
    const res = await originalMindFindMany(...args);
    if (!injectedNewVersion) {
      injectedNewVersion = true;
      await prisma.chapter.update({
        where: { id: ch.id },
        data: { content: newContent, updatedAt: new Date("2026-12-16T07:00:00.000Z") },
      });
      await prisma.directorNextArtifact.update({
        where: { id: pendingRowId },
        data: {
          contentHash: "new-row-hash",
          contentRef: JSON.stringify({
            chapterId: ch.id,
            chapterOrder: ch.order,
            chapterTitle: ch.title,
            contentHash: newHash,
            failedTasks: [{ task: "voice_reverification", error: "新稿声线核验失败", failedAt: "2026-12-16T07:00:01.000Z" }],
          }),
        },
      });
    }
    return res;
  };

  try {
    await retryChapterSyncSteps(novel.id, ch.id, { steps: ["voice_reverification"] });
  } finally {
    prisma.characterMindSnapshot.findMany = originalMindFindMany;
  }

  assert.equal(injectedNewVersion, true);
  const pendingAfter = await readPendingPostRestoreFollowUp(novel.id, ch.id);
  assert.ok(pendingAfter, "New version pending failure record MUST NOT be cleared by an in-flight old-version retry");
  assert.equal(pendingAfter.contentHash, newHash);
  assert.deepEqual(
    pendingAfter.failedTasks.map((t) => ({ task: t.task, error: t.error })),
    [{ task: "voice_reverification", error: "新稿声线核验失败" }],
  );

  const reportAfter = await readChapterChangeReport(novel.id, ch.id);
  const voiceStepAfter = reportAfter.syncSteps.find((s) => s.key === "voice_reverification");
  assert.equal(voiceStepAfter.status, "failed");
  assert.equal(voiceStepAfter.retryable, true);
  assert.equal(voiceStepAfter.reason, "新稿声线核验失败");
});

test("beta audit P1-2: saving new prose while an old retry is in flight skips stale retry without marking new timeline stale", async (t) => {
  const { novel, chapters } = await seedBookWithVolumes("beta-audit-mid-retry-new-save");
  const ch = chapters[0];
  const oldContent = ch.content;
  const oldTimelineHash = buildTimelineSyncContentHash(oldContent);
  const newContent = "作者在旧稿补做执行期间保存的新版正文，决不能被旧补做覆盖。";
  const newTimelineHash = buildTimelineSyncContentHash(newContent);

  await prisma.chapterArtifactSyncCheckpoint.create({
    data: {
      novelId: novel.id,
      chapterId: ch.id,
      contentHash: oldTimelineHash,
      artifactType: TIMELINE_FINALIZATION_ARTIFACT_TYPE,
      syncMode: TIMELINE_MANUAL_SYNC_MODE,
      status: "failed",
      sourceType: "manual_edit",
    },
  });

  // Intercept readPendingPostRestoreFollowUp's DB read right before the retry transaction writes
  // to simulate the author saving newContent (with a succeeded timeline) mid-retry.
  const originalFindUnique = prisma.directorNextArtifact.findUnique.bind(prisma.directorNextArtifact);
  let simulatedMidSave = false;
  prisma.directorNextArtifact.findUnique = async (...args) => {
    const result = await originalFindUnique(...args);
    if (!simulatedMidSave) {
      simulatedMidSave = true;
      await prisma.chapter.update({
        where: { id: ch.id },
        data: { content: newContent, updatedAt: new Date("2026-12-16T06:00:00.000Z") },
      });
      await prisma.chapterArtifactSyncCheckpoint.create({
        data: {
          novelId: novel.id,
          chapterId: ch.id,
          contentHash: newTimelineHash,
          artifactType: TIMELINE_FINALIZATION_ARTIFACT_TYPE,
          syncMode: "auto",
          status: "succeeded",
          sourceType: "pipeline",
        },
      });
    }
    return result;
  };

  let retry;
  try {
    retry = await retryChapterSyncSteps(novel.id, ch.id, { steps: ["timeline_sync"] });
  } finally {
    prisma.directorNextArtifact.findUnique = originalFindUnique;
  }
  assert.equal(simulatedMidSave, true);
  assert.equal(retry.steps.length, 1);
  assert.equal(retry.steps[0].outcome, "skipped");
  assert.match(retry.steps[0].reason, /新版本/);

  const newTimelineCheckpoint = await prisma.chapterArtifactSyncCheckpoint.findFirst({
    where: {
      novelId: novel.id,
      chapterId: ch.id,
      contentHash: newTimelineHash,
      artifactType: TIMELINE_FINALIZATION_ARTIFACT_TYPE,
    },
  });
  assert.ok(newTimelineCheckpoint);
  assert.equal(newTimelineCheckpoint.status, "succeeded", "New version timeline must remain succeeded, never stale");

  const timelineJobs = await prisma.novelSideEffectJob.count({
    where: { novelId: novel.id, jobType: "chapter.timelineFinalization" },
  });
  assert.equal(timelineJobs, 0, "Stale old-prose retry must not queue any timeline job");
});

test("beta audit P2: explicit retry skips non-retryable skipped timeline and completed voice_reverification steps", async () => {
  const { novel, chapters } = await seedBookWithVolumes("beta-audit-non-retryable-scope");
  const ch = chapters[0];

  // Fresh chapter with no timeline checkpoint -> timeline_sync has status "skipped" (retryable: false)
  // and voice_reverification has status "complete" (retryable: false).
  const before = await readChapterChangeReport(novel.id, ch.id);
  assert.equal(before.syncSteps.find((s) => s.key === "timeline_sync").retryable, false);
  assert.equal(before.syncSteps.find((s) => s.key === "voice_reverification").retryable, false);

  const retry = await retryChapterSyncSteps(novel.id, ch.id, {
    steps: ["timeline_sync", "voice_reverification"],
  });
  assert.deepEqual(
    retry.steps.map((s) => ({ key: s.key, outcome: s.outcome })),
    [
      { key: "timeline_sync", outcome: "skipped" },
      { key: "voice_reverification", outcome: "skipped" },
    ],
  );

  const timelineJobs = await prisma.novelSideEffectJob.count({
    where: { novelId: novel.id, jobType: "chapter.timelineFinalization" },
  });
  assert.equal(timelineJobs, 0);
});

test("interrupted kernel writes remain retryable for the current manuscript", async () => {
  const { hashProductionContent } = require("../../dist/modules/production");
  const { novel, chapters: [chapter] } = await seedBookWithVolumes("kernel-incomplete");
  await prisma.chapterArtifactSyncCheckpoint.createMany({
    data: ["summary_facts", "timeline_extraction"].map(step => ({
      novelId: novel.id, chapterId: chapter.id, contentHash: hashProductionContent(chapter.content),
      artifactType: "production_kernel@1:" + step, syncMode: "kernel-" + step, status: "succeeded",
      sourceType: "production_kernel", sourceStage: "reconcile",
    })),
  });
  const report = await readChapterChangeReport(novel.id, chapter.id);
  assert.deepEqual(report.retrySync.retryableSteps, ["artifact_sync", "timeline_sync"]);
  const retry = await retryChapterSyncSteps(novel.id, chapter.id);
  assert.deepEqual(retry.steps.map(step => step.outcome), ["queued", "queued"]);
});

test("kernel receipts only requeue the failed timeline and leave written chapter assets alone", async () => {
  const { hashProductionContent, ARTIFACT_CONSUMERS } = require("../../dist/modules/production");
  const { novel, chapters: [chapter] } = await seedBookWithVolumes("kernel-retry-timeline");
  const receipt = (step, status) => ({
    novelId: novel.id, chapterId: chapter.id, contentHash: hashProductionContent(chapter.content),
    artifactType: "production_kernel@1:" + step, syncMode: "kernel-" + step, status,
    sourceType: "production_kernel", sourceStage: "reconcile",
  });
  await prisma.chapterArtifactSyncCheckpoint.createMany({
    data: [...ARTIFACT_CONSUMERS.map(step => receipt(step, "succeeded")),
      receipt("timeline_extraction", "succeeded"), receipt("timeline_boundary", "failed")],
  });
  const report = await readChapterChangeReport(novel.id, chapter.id);
  assert.deepEqual(report.retrySync.retryableSteps, ["timeline_sync"]);
  const retry = await retryChapterSyncSteps(novel.id, chapter.id, { steps: ["artifact_sync", "timeline_sync"] });
  assert.deepEqual(retry.steps.map(step => step.outcome), ["skipped", "queued"]);
  assert.equal(await prisma.novelSideEffectJob.count({ where: { novelId: novel.id, jobType: "chapter.manualSync" } }), 0);
});

test("fresh AI chapter with non-sync pipeline checkpoints and blocking character review never shows manual-edit stale warning or queues retry", async () => {
  const { novel, chapters } = await seedBookWithVolumes("fresh-ai-chapter-character-review");
  const ch = chapters[0];
  const contentHash = buildChapterArtifactContentHash(ch.content);

  const run = await prisma.directorNextRun.create({
    data: {
      id: `run-fresh-ch-review-${Date.now()}`,
      novelId: novel.id,
      driver: "assisted",
      planVersion: "v2",
      contractJson: JSON.stringify({ driver: "assisted", executionEpoch: 0 }),
      control: {
        create: { novelId: novel.id, status: "running" },
      },
    },
  });

  await prisma.chapterArtifactSyncCheckpoint.createMany({
    data: [
      {
        novelId: novel.id,
        chapterId: ch.id,
        contentHash: "planning-hash-1",
        artifactType: "chapter_page_contract",
        syncMode: "planning",
        status: "succeeded",
        sourceType: "planning",
      },
      {
        novelId: novel.id,
        chapterId: ch.id,
        contentHash: "draft-hash-1",
        artifactType: "chapter_pipeline_draft_cache:v1",
        syncMode: `director_v2:${run.id}`,
        status: "succeeded",
        sourceType: "pipeline",
      },
      {
        novelId: novel.id,
        chapterId: ch.id,
        contentHash,
        artifactType: "chapter_pipeline_finalization:v1",
        syncMode: `director_v2:${run.id}`,
        status: "succeeded",
        sourceType: "pipeline",
      },
    ],
  });

  // While auto-director run is active, fresh chapter must appear as "syncing", not stale manual edit.
  const syncingReport = await readChapterChangeReport(novel.id, ch.id);
  assert.equal(syncingReport.syncStatus, "syncing");
  assert.equal(syncingReport.evidenceFreshness.status, "syncing");
  assert.equal(syncingReport.retrySync.canRetry, false);
  assert.equal(syncingReport.syncSteps.find((s) => s.key === "artifact_sync").retryable, false);

  // When auto-director pauses for blocking character candidate review:
  await prisma.directorNextRunControl.update({
    where: { runId: run.id },
    data: { status: "waiting_gate" },
  });
  await prisma.chapterArtifactSyncCheckpoint.createMany({
    data: [
      {
        novelId: novel.id,
        chapterId: ch.id,
        contentHash,
        artifactType: "artifact_delta_extraction:v1",
        syncMode: "adaptive",
        status: "succeeded",
        sourceType: "chapter_execution",
      },
      {
        novelId: novel.id,
        chapterId: ch.id,
        contentHash,
        artifactType: `director_v2_character_candidates:${run.id}`,
        syncMode: "identity",
        status: "succeeded",
        sourceType: "director_v2_character_candidates",
        metadataJson: JSON.stringify({
          schemaVersion: 1,
          id: "review-ch1",
          blocking: true,
          items: [
            { id: "c1", name: "小赵", status: "pending" },
            { id: "c2", name: "老孙头", status: "pending" },
          ],
        }),
      },
      {
        novelId: novel.id,
        chapterId: ch.id,
        contentHash,
        artifactType: "artifact_delta_recoverable:v1",
        syncMode: "adaptive",
        status: "failed",
        sourceType: "chapter_execution",
        metadataJson: JSON.stringify({ reason: "本章正文已保存，请确认本章人物后继续；可选择新增、关联已有角色或忽略。" }),
      },
    ],
  });

  const waitingReport = await readChapterChangeReport(novel.id, ch.id);
  const artifactStep = waitingReport.syncSteps.find((s) => s.key === "artifact_sync");
  assert.equal(waitingReport.syncStatus, "partial");
  assert.match(waitingReport.syncStatusMessage, /右侧导演台.*小赵、老孙头/);
  assert.equal(artifactStep.retryable, false);
  assert.equal(waitingReport.retrySync.canRetry, false);

  // Calling retryChapterSyncSteps must safely skip artifact_sync instead of enqueueing a futile job.
  const retryResult = await retryChapterSyncSteps(novel.id, ch.id, { steps: ["artifact_sync"] });
  assert.equal(retryResult.steps[0].outcome, "skipped");
  assert.match(retryResult.steps[0].reason, /右侧导演台/);
  const manualJobs = await prisma.novelSideEffectJob.count({
    where: { novelId: novel.id, jobType: "chapter.manualSync" },
  });
  assert.equal(manualJobs, 0);
});

test("Issue #667: running manual_chapter_sync marker with expired or missing side-effect job is reported failed and retryable", async () => {
  const { manualSyncJobKey } = require("../../dist/services/novel/chapterEditor/synchronization/contracts");
  const { novel, chapters } = await seedBookWithVolumes("issue-667-expired-or-missing-job");
  const ch = chapters[0];
  const contentHash = buildChapterArtifactContentHash(ch.content);
  const expiredRevision = "rev-expired-667";

  await prisma.chapterArtifactSyncCheckpoint.create({
    data: {
      novelId: novel.id,
      chapterId: ch.id,
      contentHash,
      artifactType: MANUAL_CHAPTER_SYNC_TYPE,
      syncMode: "manual",
      status: "running",
      sourceType: "manual_chapter_save",
      metadataJson: JSON.stringify({
        novelId: novel.id,
        chapterId: ch.id,
        contentHash,
        revision: expiredRevision,
      }),
    },
  });
  await prisma.novelSideEffectJob.create({
    data: {
      novelId: novel.id,
      jobType: "chapter.manualSync",
      status: "running",
      idempotencyKey: manualSyncJobKey(ch.id, expiredRevision),
      payloadVersion: 1,
      payloadJson: JSON.stringify({
        novelId: novel.id,
        chapterId: ch.id,
        contentHash,
        revision: expiredRevision,
      }),
      leaseOwner: "dead-worker",
      leaseExpiresAt: new Date(Date.now() - 10_000),
    },
  });

  const expiredReport = await readChapterChangeReport(novel.id, ch.id);
  const expiredStep = expiredReport.syncSteps.find((s) => s.key === "artifact_sync");
  assert.equal(expiredStep.status, "failed");
  assert.equal(expiredStep.retryable, true);
  assert.match(expiredStep.reason, /已中断/);

  // Explicit retry must enqueue a fresh chapter.manualSync job instead of skipping as "syncing".
  const retryExpired = await retryChapterSyncSteps(novel.id, ch.id, { steps: ["artifact_sync"] });
  assert.equal(retryExpired.steps[0].outcome, "queued");
  const jobsAfterExpiredRetry = await prisma.novelSideEffectJob.count({
    where: { novelId: novel.id, jobType: "chapter.manualSync" },
  });
  assert.equal(jobsAfterExpiredRetry, 2);

  // Missing side-effect job for a running marker must also be treated as failed & retryable.
  const missingRevision = "rev-missing-667";
  await prisma.chapterArtifactSyncCheckpoint.updateMany({
    where: { novelId: novel.id, chapterId: ch.id, contentHash, artifactType: MANUAL_CHAPTER_SYNC_TYPE },
    data: {
      status: "running",
      metadataJson: JSON.stringify({
        novelId: novel.id,
        chapterId: ch.id,
        contentHash,
        revision: missingRevision,
      }),
    },
  });
  const missingReport = await readChapterChangeReport(novel.id, ch.id);
  const missingStep = missingReport.syncSteps.find((s) => s.key === "artifact_sync");
  assert.equal(missingStep.status, "failed");
  assert.equal(missingStep.retryable, true);
  const retryMissing = await retryChapterSyncSteps(novel.id, ch.id, { steps: ["artifact_sync"] });
  assert.equal(retryMissing.steps[0].outcome, "queued");
});

test("Issue #671: timeline sync with expired lease or missing side-effect job is failed and retryable in report and retry path", async () => {
  const { readManualTimelineRefresh } = require("../../dist/modules/timeline");
  const { novel, chapters } = await seedBookWithVolumes("issue-671-timeline-expired-or-missing");
  const ch = chapters[0];
  const prose = "林渊核对旧巷钥匙后，决定先把时间线按当前正文重新整理。";
  await prisma.chapter.update({
    where: { id: ch.id },
    data: { content: prose, authorProvenance: "human_edited" },
  });
  const liveChapter = await prisma.chapter.findUniqueOrThrow({
    where: { id: ch.id },
    select: { id: true, novelId: true, content: true, updatedAt: true },
  });
  const timelineHash = buildTimelineSyncContentHash(liveChapter.content);
  const expiredJobKey = `chapter.timelineFinalization:${ch.id}:expired-671`;

  await prisma.chapterArtifactSyncCheckpoint.create({
    data: {
      novelId: novel.id,
      chapterId: ch.id,
      contentHash: timelineHash,
      artifactType: TIMELINE_FINALIZATION_ARTIFACT_TYPE,
      syncMode: TIMELINE_MANUAL_SYNC_MODE,
      status: "pending",
      sourceType: "manual_edit",
      sourceStage: "chapter_save",
      metadataJson: JSON.stringify({ jobKey: expiredJobKey }),
    },
  });
  await prisma.novelSideEffectJob.create({
    data: {
      novelId: novel.id,
      jobType: "chapter.timelineFinalization",
      status: "running",
      idempotencyKey: expiredJobKey,
      payloadVersion: 1,
      payloadJson: JSON.stringify({
        novelId: novel.id,
        chapterId: ch.id,
        contentHash: timelineHash,
      }),
      leaseOwner: "dead-worker",
      leaseExpiresAt: new Date(Date.now() - 10_000),
    },
  });

  assert.equal(await readManualTimelineRefresh(prisma, liveChapter), "failed");
  const expiredReport = await readChapterChangeReport(novel.id, ch.id);
  const expiredStep = expiredReport.syncSteps.find((s) => s.key === "timeline_sync");
  assert.equal(expiredStep.status, "failed");
  assert.equal(expiredStep.retryable, true);
  assert.match(expiredStep.reason, /已中断/);
  const retryExpired = await retryChapterSyncSteps(novel.id, ch.id, { steps: ["timeline_sync"] });
  assert.equal(retryExpired.steps[0].outcome, "queued");
  assert.match(retryExpired.steps[0].reason ?? "", /重新登记/);

  const missingJobKey = `chapter.timelineFinalization:${ch.id}:missing-671`;
  await prisma.chapterArtifactSyncCheckpoint.updateMany({
    where: {
      novelId: novel.id,
      chapterId: ch.id,
      contentHash: timelineHash,
      artifactType: TIMELINE_FINALIZATION_ARTIFACT_TYPE,
      syncMode: TIMELINE_MANUAL_SYNC_MODE,
    },
    data: {
      status: "pending",
      metadataJson: JSON.stringify({ jobKey: missingJobKey }),
    },
  });

  assert.equal(await readManualTimelineRefresh(prisma, liveChapter), "failed");
  const missingReport = await readChapterChangeReport(novel.id, ch.id);
  const missingStep = missingReport.syncSteps.find((s) => s.key === "timeline_sync");
  assert.equal(missingStep.status, "failed");
  assert.equal(missingStep.retryable, true);
  assert.match(missingStep.reason, /已中断/);
  const retryMissing = await retryChapterSyncSteps(novel.id, ch.id, { steps: ["timeline_sync"] });
  assert.equal(retryMissing.steps[0].outcome, "queued");
});
