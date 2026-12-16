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

  // Persist actual writer context receipt for Chapter 2
  await recordChapterContextDeliveryReceipt({
    novelId: novel.id,
    chapterId: chapters[1].id,
    promptId: "novel.chapter.writer",
    promptVersion: "v2",
    stage: "draft",
    selectedBlocks: [
      { id: "book_contract", group: "book_contract", content: "书级约定内容" },
      { id: "previous_chapters_summary", group: "previous_chapters_summary", content: "前文摘要内容" },
      { id: "payoff_ledger", group: "payoff_ledger", content: "伏笔台账内容" },
    ],
    droppedBlockIds: ["rag_context"],
    summarizedBlockIds: ["previous_chapters_summary"],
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

  // Actual delivery receipt for Chapter 2 surfaces included & omitted materials
  assert.equal(freshReport.nextChapterBasis.actualDelivery.recorded, true);
  assert.equal(freshReport.nextChapterBasis.actualDelivery.includedMaterials.length, 3);
  assert.equal(
    freshReport.nextChapterBasis.actualDelivery.includedMaterials.find((m) => m.id === "previous_chapters_summary").summarized,
    true,
  );
  assert.ok(
    freshReport.nextChapterBasis.actualDelivery.omittedMaterials.some(
      (m) => m.id === "rag_context" && m.label === "检索相关背景资料",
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
