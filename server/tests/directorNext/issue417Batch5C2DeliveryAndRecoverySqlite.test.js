const { before, after, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const Sqlite = require("better-sqlite3");
const { fullSchemaSql } = require("../production/persistence/sqliteFixture.cjs");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "issue417-batch5-c2-"));
const dbPath = path.join(dir, "c2.db");
const sqlite = new Sqlite(dbPath);
sqlite.exec(fullSchemaSql());
sqlite.close();
Object.assign(process.env, {
  AI_NOVEL_RUNTIME: "desktop",
  AI_NOVEL_APP_DATA_DIR: dir,
  DATABASE_URL: `file:${dbPath.replaceAll("\\", "/")}`,
  AI_NOVEL_DATABASE_MODE: "sqlite",
});

const { prisma } = require("../../dist/db/prisma");
const { finalReviewRouter } = require("../../dist/app/director/finalReview");
const { createTasksRouter } = require("../../dist/routes/tasks");
const { createDirectorNextRouter } = require("../../dist/modules/director/http/routes");
const { RecordProjection } = require("../../dist/modules/director/application/recordProjection");
const { novelExportService } = require("../../dist/modules/export");
const { readRunExecutionEpoch } = require("../../dist/modules/novel/director-routing");
const { buildChapterArtifactContentHash } = require("../../dist/services/novel/runtime/artifactSync/ChapterArtifactContentVersion");
const { MANUAL_CHAPTER_SYNC_TYPE } = require("../../dist/services/novel/chapterEditor/synchronization/contracts");
const { FINAL_APPROVAL_RECEIPT_TYPE } = require("../../dist/modules/director");
const runner = require("../../dist/prompting/core/promptRunner");
const { errorHandler } = require("../../dist/middleware/errorHandler");

let server, baseUrl;
before(async () => {
  const express = require("express");
  const app = express();
  app.use(express.json());
  app.use("/api/director-next", finalReviewRouter());
  app.use("/api/tasks", createTasksRouter());
  const mockRepo = {
    findActiveRunIdByNovel: async (novelId) => {
      const novel = await prisma.novel.findUnique({ where: { id: novelId }, select: { directorEpoch: true } });
      const runs = await prisma.directorNextRun.findMany({
        where: { novelId },
        orderBy: [{ createdAt: "desc" }],
        include: { control: true },
      });
      const current = runs.filter((r) => readRunExecutionEpoch(r.contractJson) === (novel?.directorEpoch ?? 0));
      const active = current.find((r) => r.control && ["queued", "running", "waiting_gate", "paused"].includes(r.control.status));
      return active?.id ?? current[0]?.id ?? null;
    },
    listRunIds: async () => (await prisma.directorNextRun.findMany({ select: { id: true } })).map((r) => r.id),
    getContract: async (runId) => {
      const r = await prisma.directorNextRun.findUnique({ where: { id: runId } });
      return r ? { runId: r.id, novelId: r.novelId, ...JSON.parse(r.contractJson) } : null;
    },
    getControl: async (runId) => {
      const c = await prisma.directorNextRunControl.findUnique({ where: { runId } });
      return c ? { ...c, pause: c.pauseJson ? JSON.parse(c.pauseJson) : null } : null;
    },
  };
  const proj = {
    get: async (runId) => {
      const c = await prisma.directorNextRunControl.findUniqueOrThrow({ where: { runId } });
      const r = await prisma.directorNextRun.findUniqueOrThrow({ where: { id: runId } });
      return {
        runId,
        novelId: r.novelId,
        mode: c.status,
        headline: `Status ${c.status}`,
        detail: c.failureReason ?? null,
        nextActionGuidance: "Open director workspace",
        progress: { done: 1, total: 2, source: "artifact_ledger" },
        sourceRoute: `/lab/director/${r.novelId}`,
      };
    },
  };
  app.use("/api/director-next", createDirectorNextRouter({
    commandService: { execute: async () => { throw new Error("read-only"); } },
    projectionService: proj,
    runRepository: mockRepo,
    eventLog: { list: async () => [] },
  }));
  app.use(errorHandler);
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((done) => server.close(done));
  await prisma.$disconnect();
});

test("C2: readiness separates blocking data errors from non-blocking advisories with saved outcome and next steps", async () => {
  const novelId = "c2-readiness";
  await prisma.novel.create({
    data: { id: novelId, title: "交付核对书", estimatedChapterCount: 3, directorVersion: "v2", description: "测试交付核对。" },
  });
  await prisma.chapter.create({
    data: {
      id: "c2-r-1",
      novelId,
      order: 1,
      title: "第一章",
      content: "第一章已保存正文。",
      chapterStatus: "completed",
      generationState: "approved",
      riskFlags: JSON.stringify({ qualityLoop: { terminalAction: "defer_and_continue" } }),
    },
  });
  await prisma.chapter.create({
    data: {
      id: "c2-r-2",
      novelId,
      order: 2,
      title: "第二章空章",
      content: "",
      chapterStatus: "unplanned",
      generationState: "planned",
    },
  });
  await prisma.chapterArtifactSyncCheckpoint.create({
    data: {
      novelId,
      chapterId: "c2-r-1",
      artifactType: MANUAL_CHAPTER_SYNC_TYPE,
      syncMode: "manual",
      contentHash: buildChapterArtifactContentHash("第一章已保存正文。"),
      status: "failed",
    },
  });

  const res = await fetch(`${baseUrl}/api/director-next/novels/${novelId}/final-review/readiness`);
  assert.equal(res.status, 200);
  const data = (await res.json()).data;

  assert.equal(data.canStartFinalReview, false);
  assert.equal(data.chapterScope.plannedCount, 3);
  assert.equal(data.chapterScope.savedCount, 1);
  assert.equal(data.chapterScope.pendingOrganizationCount, 1);
  assert.equal(data.chapterScope.exportableCount, 1);
  assert.deepEqual(data.chapterScope.missingOrders, [3]);
  assert.deepEqual(data.chapterScope.emptyOrders, [2]);
  assert.equal(data.savedOutcome.canExportSavedDraftBackup, true);

  const blockingCodes = data.blockingErrors.map((item) => item.code);
  assert.ok(blockingCodes.includes("chapter_order_gap"));
  assert.ok(blockingCodes.includes("empty_chapter_prose"));

  const advisoryCodes = data.advisories.map((item) => item.code);
  assert.ok(advisoryCodes.includes("pending_chapter_sync"));
  assert.ok(advisoryCodes.includes("chapter_quality_debt"));
});

test("C2: confirmed manuscript binds exact version and reports outdated chapters after manual edit or snapshot restore", async (t) => {
  const novelId = "c2-approval-version";
  await prisma.novel.create({
    data: { id: novelId, title: "版本绑定书", estimatedChapterCount: 2, directorVersion: "v2", description: "测试确认稿绑定。" },
  });
  await prisma.chapter.createMany({
    data: [
      { id: "c2-v-1", novelId, order: 1, title: "开篇", content: "开篇正文内容。", chapterStatus: "completed", generationState: "approved" },
      { id: "c2-v-2", novelId, order: 2, title: "尾声", content: "尾声正文内容。", chapterStatus: "completed", generationState: "approved" },
    ],
  });

  t.mock.method(runner, "runStructuredPrompt", async () => ({ output: { findings: [] } }));
  const reviewUrl = `${baseUrl}/api/director-next/novels/${novelId}/final-review`;
  const ws = (await (await fetch(reviewUrl)).json()).data;
  for (const chapter of ws.chapters) {
    assert.equal((await fetch(`${reviewUrl}/chapters/${chapter.id}/${chapter.sourceHash}/inspect`, { method: "POST" })).status, 200);
  }
  const confirmed = (await (await fetch(`${reviewUrl}/confirm`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ version: ws.version, edits: [] }),
  })).json()).data.confirmedVersion;

  const exportRes = await fetch(`${reviewUrl}/exports/${confirmed}`);
  assert.equal(exportRes.status, 200);
  assert.equal(exportRes.headers.get("x-manuscript-version"), confirmed);

  // Version-checked NovelExportService matches exact version and rejects stale version.
  const okExport = await novelExportService.buildExportContent(novelId, "txt", "full", { expectedVersion: confirmed });
  assert.equal(okExport.manuscriptVersion, confirmed);
  await assert.rejects(
    () => novelExportService.buildExportContent(novelId, "txt", "full", { expectedVersion: "0".repeat(64) }),
    (err) => err.statusCode === 409 && err.details?.code === "EXPORT_VERSION_MISMATCH",
  );

  // Manual edit invalidates confirmation and pinpoints the exact chapter.
  await prisma.chapter.update({
    where: { id: "c2-v-2" },
    data: { content: "作者手改后的尾声。", authorProvenance: "human_edited", humanEditedAt: new Date(Date.now() + 2000) },
  });
  const afterEdit = (await (await fetch(`${reviewUrl}/readiness`)).json()).data;
  assert.equal(afterEdit.approvalState.status, "outdated");
  assert.ok(afterEdit.approvalState.staleReasons.includes("chapter_content_edited"));
  assert.equal(afterEdit.approvalState.changedChapters[0].order, 2);
  assert.equal(afterEdit.approvalState.changedChapters[0].changeKind, "manual_edit");
  assert.equal((await fetch(`${reviewUrl}/exports/${confirmed}`)).status, 409);

  // Snapshot restore (epoch bump) surfaces epoch_changed.
  await prisma.novel.update({ where: { id: novelId }, data: { directorEpoch: 1 } });
  const afterRestore = (await (await fetch(`${reviewUrl}/readiness`)).json()).data;
  assert.equal(afterRestore.approvalState.status, "outdated");
  assert.ok(afterRestore.approvalState.staleReasons.includes("epoch_changed"));
});

test("C2: running records are strictly read-only and parameterless current lookup resolves paused/failed V2 runs", async () => {
  const novelId = "c2-recovery";
  await prisma.novel.create({
    data: { id: novelId, title: "恢复定位书", directorVersion: "v2", directorEpoch: 1 },
  });
  await prisma.directorNextRun.create({
    data: {
      id: "c2-old-epoch",
      novelId,
      driver: "auto",
      planVersion: "v2",
      contractJson: JSON.stringify({ executionEpoch: 0 }),
      control: { create: { novelId, status: "running" } },
    },
  });
  await prisma.directorNextRun.create({
    data: {
      id: "c2-paused-run",
      novelId,
      driver: "assisted",
      planVersion: "v2",
      contractJson: JSON.stringify({ executionEpoch: 1 }),
      control: {
        create: {
          novelId,
          status: "paused",
          cursorStepId: "chapter_batch",
          pauseJson: JSON.stringify({ kind: "manual_recovery", reason: "quality_pause" }),
        },
      },
    },
  });

  // Also seed a V1 auto_director task that could look stale if GET ever healed.
  const staleTask = await prisma.novelWorkflowTask.create({
    data: {
      id: "c2-stale-task",
      novelId,
      lane: "auto_director",
      title: "旧 V1 任务",
      status: "running",
      pendingManualRecovery: false,
      seedPayloadJson: "{}",
      heartbeatAt: new Date("2020-01-01T00:00:00.000Z"),
    },
  });
  const beforeTask = await prisma.novelWorkflowTask.findUniqueOrThrow({ where: { id: staleTask.id } });

  // Parameterless /current resolves the exact current-epoch paused run, ignoring old epoch.
  const currentRes = await fetch(`${baseUrl}/api/director-next/novels/${novelId}/current`);
  assert.equal(currentRes.status, 200);
  const current = (await currentRes.json()).data;
  assert.equal(current.runId, "c2-paused-run");
  assert.equal(current.mode, "paused");

  // Read-only follow-up GET endpoint must NOT heal or mutate DB.
  await fetch(`${baseUrl}/api/tasks/auto-director-follow-ups/${staleTask.id}`);
  const afterTask = await prisma.novelWorkflowTask.findUniqueOrThrow({ where: { id: staleTask.id } });
  assert.equal(afterTask.status, beforeTask.status);
  assert.equal(afterTask.pendingManualRecovery, beforeTask.pendingManualRecovery);
  assert.equal(afterTask.updatedAt.toISOString(), beforeTask.updatedAt.toISOString());

  // RecordProjection exposes recoveryLocation without modifying state.
  const recordProjection = new RecordProjection({
    projectionService: {
      get: async () => ({
        runId: "c2-paused-run",
        novelId,
        mode: "paused",
        headline: "Paused",
        detail: null,
        nextActionGuidance: "Resume in director",
        progress: { done: 1, total: 2, source: "artifact_ledger" },
        sourceRoute: `/lab/director/${novelId}`,
      }),
    },
    runRepository: {
      getContract: async () => null,
      getControl: async (runId) => prisma.directorNextRunControl.findUnique({ where: { runId } }),
    },
  });
  const rec = await recordProjection.get("c2-paused-run");
  assert.equal(rec.mode, "paused");
  assert.equal(rec.recoveryLocation, "chapter_batch");
});

test("C2: readiness ignores stale/unrelated/superseded failed sync checkpoints for current prose", async () => {
  const novelId = "c2-sync-freshness";
  const content = "最新定稿正文内容。";
  const currentHash = buildChapterArtifactContentHash(content);
  await prisma.novel.create({
    data: { id: novelId, title: "同步过滤测试书", estimatedChapterCount: 1, directorVersion: "v2", description: "测试同步检查点过滤。" },
  });
  await prisma.chapter.create({
    data: { id: "c2-sf-1", novelId, order: 1, title: "第一章", content, chapterStatus: "completed", generationState: "approved" },
  });
  const t1 = new Date("2026-12-26T01:00:00.000Z");
  const t2 = new Date("2026-12-26T02:00:00.000Z");
  await prisma.chapterArtifactSyncCheckpoint.createMany({
    data: [
      // 1. Stale contentHash failure must be ignored.
      {
        novelId,
        chapterId: "c2-sf-1",
        artifactType: MANUAL_CHAPTER_SYNC_TYPE,
        syncMode: "manual",
        contentHash: "stale-old-hash-value",
        status: "failed",
        updatedAt: t2,
      },
      // 2. Non-sync operational artifactType failure must be ignored.
      {
        novelId,
        chapterId: "c2-sf-1",
        artifactType: "page_contract_sync:v1",
        syncMode: "planning",
        contentHash: currentHash,
        status: "failed",
        updatedAt: t2,
      },
      // 3. Older sub-artifact failure superseded by newer manual sync success.
      {
        novelId,
        chapterId: "c2-sf-1",
        artifactType: "artifact_delta_apply:v1:summary_facts",
        syncMode: "background",
        contentHash: currentHash,
        status: "failed",
        updatedAt: t1,
      },
      // 4. Older failure for same artifactType on another syncMode superseded by newer success.
      {
        novelId,
        chapterId: "c2-sf-1",
        artifactType: MANUAL_CHAPTER_SYNC_TYPE,
        syncMode: "retry-old",
        contentHash: currentHash,
        status: "failed",
        updatedAt: t1,
      },
      {
        novelId,
        chapterId: "c2-sf-1",
        artifactType: MANUAL_CHAPTER_SYNC_TYPE,
        syncMode: "manual",
        contentHash: currentHash,
        status: "succeeded",
        updatedAt: t2,
      },
    ],
  });

  const res = await fetch(`${baseUrl}/api/director-next/novels/${novelId}/final-review/readiness`);
  assert.equal(res.status, 200);
  const data = (await res.json()).data;
  assert.equal(data.chapterScope.pendingOrganizationCount, 0);
  assert.equal(data.chapterManifest[0].syncStatus, "synced");
  assert.equal(data.advisories.some((item) => item.code === "pending_chapter_sync"), false);

  // A failure strictly newer than the manual sync success MUST surface as failed.
  await prisma.chapterArtifactSyncCheckpoint.create({
    data: {
      novelId,
      chapterId: "c2-sf-1",
      artifactType: "artifact_delta_apply:v1:character_state",
      syncMode: "background",
      contentHash: currentHash,
      status: "failed",
      updatedAt: new Date("2026-12-26T03:00:00.000Z"),
    },
  });
  const afterNewFailure = (await (await fetch(`${baseUrl}/api/director-next/novels/${novelId}/final-review/readiness`)).json()).data;
  assert.equal(afterNewFailure.chapterScope.pendingOrganizationCount, 1);
  assert.equal(afterNewFailure.chapterManifest[0].syncStatus, "failed");
});

test("C2: readiness matches finalReviewChecks by exact current sourceHash", async (t) => {
  const novelId = "c2-sourcehash-check";
  await prisma.novel.create({
    data: { id: novelId, title: "检查哈希书", estimatedChapterCount: 1, directorVersion: "v2", description: "测试 sourceHash 精准匹配。" },
  });
  await prisma.chapter.create({
    data: { id: "c2-sh-1", novelId, order: 1, title: "第一章", content: "初始章节正文。", chapterStatus: "completed", generationState: "approved" },
  });
  t.mock.method(runner, "runStructuredPrompt", async () => ({
    output: {
      findings: [
        { paragraph: 1, quote: "初始章节正文。", problem: "测试问题", advice: "测试建议" },
      ],
    },
  }));
  const reviewUrl = `${baseUrl}/api/director-next/novels/${novelId}/final-review`;
  const ws = (await (await fetch(reviewUrl)).json()).data;
  const ch = ws.chapters[0];
  assert.equal((await fetch(`${reviewUrl}/chapters/${ch.id}/${ch.sourceHash}/inspect`, { method: "POST" })).status, 200);

  // Add an older/unrelated check row that would be picked last if sourceHash were ignored.
  await prisma.directorFinalChapterCheck.create({
    data: {
      chapterId: ch.id,
      sourceHash: "z".repeat(64),
      findingsJson: JSON.stringify({ findings: [] }),
    },
  });
  const matched = (await (await fetch(`${reviewUrl}/readiness`)).json()).data;
  assert.equal(matched.chapterScope.pendingReviewCount, 0);
  assert.equal(matched.inspectionScope.inspectedChapters, 1);
  assert.equal(matched.inspectionScope.totalFindings, 1);
  assert.equal(matched.chapterManifest[0].findingCount, 1);

  // Editing prose invalidates the previous sourceHash check.
  await prisma.chapter.update({ where: { id: ch.id }, data: { content: "修改后的章节正文。" } });
  const afterEdit = (await (await fetch(`${reviewUrl}/readiness`)).json()).data;
  assert.equal(afterEdit.chapterScope.pendingReviewCount, 1);
  assert.equal(afterEdit.inspectionScope.inspectedChapters, 0);
  assert.equal(afterEdit.chapterManifest[0].reviewStatus, "unchecked");

  // Re-check epoch bump also invalidates previous check.
  await prisma.chapter.update({ where: { id: ch.id }, data: { content: "初始章节正文。" } });
  await prisma.novel.update({ where: { id: novelId }, data: { directorEpoch: 1 } });
  const afterEpochBump = (await (await fetch(`${reviewUrl}/readiness`)).json()).data;
  assert.equal(afterEpochBump.chapterScope.pendingReviewCount, 1);
  assert.equal(afterEpochBump.inspectionScope.inspectedChapters, 0);
});

test("C2: final approval receipt preserves human_edited authorProvenance and humanEditedAt", async (t) => {
  const novelId = "c2-receipt-provenance";
  const editedAt = new Date("2026-12-26T04:15:30.000Z");
  await prisma.novel.create({
    data: { id: novelId, title: "回执来源测试书", estimatedChapterCount: 2, directorVersion: "v2", description: "测试回执来源字段。" },
  });
  await prisma.chapter.createMany({
    data: [
      {
        id: "c2-rp-1",
        novelId,
        order: 1,
        title: "第一章",
        content: "作者预先手改的第一章。",
        authorProvenance: "human_edited",
        humanEditedAt: editedAt,
        chapterStatus: "completed",
        generationState: "approved",
      },
      {
        id: "c2-rp-2",
        novelId,
        order: 2,
        title: "第二章",
        content: "AI 生成的第二章。",
        authorProvenance: "ai_generated",
        humanEditedAt: null,
        chapterStatus: "completed",
        generationState: "approved",
      },
    ],
  });

  t.mock.method(runner, "runStructuredPrompt", async () => ({ output: { findings: [] } }));
  const reviewUrl = `${baseUrl}/api/director-next/novels/${novelId}/final-review`;
  const ws = (await (await fetch(reviewUrl)).json()).data;
  for (const chapter of ws.chapters) {
    assert.equal((await fetch(`${reviewUrl}/chapters/${chapter.id}/${chapter.sourceHash}/inspect`, { method: "POST" })).status, 200);
  }
  const confirmRes = await fetch(`${reviewUrl}/confirm`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      version: ws.version,
      edits: [{ chapterId: "c2-rp-2", content: "确认时人工修订的第二章。" }],
    }),
  });
  assert.equal(confirmRes.status, 200);

  const receiptRow = await prisma.directorNextArtifact.findUniqueOrThrow({
    where: { id: `${novelId}:${FINAL_APPROVAL_RECEIPT_TYPE}:book` },
    select: { contentRef: true },
  });
  const receipt = JSON.parse(receiptRow.contentRef);
  const first = receipt.chapters.find((c) => c.chapterId === "c2-rp-1");
  const second = receipt.chapters.find((c) => c.chapterId === "c2-rp-2");
  assert.equal(first.authorProvenance, "human_edited");
  assert.equal(first.humanEditedAt, editedAt.toISOString());
  assert.equal(second.authorProvenance, "human_edited");
  assert.ok(typeof second.humanEditedAt === "string" && second.humanEditedAt.length > 0);
});

test("C2: legacy null directorVersion aligns readiness with /final-review version gate", async () => {
  const legacyV1Id = "c2-legacy-null-v1";
  await prisma.novel.create({
    data: { id: legacyV1Id, title: "遗留 V1 空版本书", estimatedChapterCount: 1, directorVersion: null, description: "无 V2 run。" },
  });
  await prisma.chapter.create({
    data: { id: "c2-lnv1-1", novelId: legacyV1Id, order: 1, title: "第一章", content: "正文内容。", chapterStatus: "completed", generationState: "approved" },
  });

  const v1Readiness = (await (await fetch(`${baseUrl}/api/director-next/novels/${legacyV1Id}/final-review/readiness`)).json()).data;
  assert.equal(v1Readiness.canStartFinalReview, false);
  assert.ok(v1Readiness.blockingErrors.some((item) => item.code === "director_version_mismatch"));
  assert.equal((await fetch(`${baseUrl}/api/director-next/novels/${legacyV1Id}/final-review`)).status, 409);

  const legacyV2Id = "c2-legacy-null-v2";
  await prisma.novel.create({
    data: { id: legacyV2Id, title: "遗留 V2 空版本书", estimatedChapterCount: 1, directorVersion: null, description: "有 V2 run。" },
  });
  await prisma.chapter.create({
    data: { id: "c2-lnv2-1", novelId: legacyV2Id, order: 1, title: "第一章", content: "正文内容。", chapterStatus: "completed", generationState: "approved" },
  });
  await prisma.directorNextRun.create({
    data: {
      id: "c2-lnv2-run",
      novelId: legacyV2Id,
      driver: "auto",
      planVersion: "v2",
      contractJson: JSON.stringify({ executionEpoch: 0 }),
      control: { create: { novelId: legacyV2Id, status: "completed" } },
    },
  });

  const v2Readiness = (await (await fetch(`${baseUrl}/api/director-next/novels/${legacyV2Id}/final-review/readiness`)).json()).data;
  assert.equal(v2Readiness.blockingErrors.some((item) => item.code === "director_version_mismatch"), false);
  assert.equal(v2Readiness.canStartFinalReview, true);
  assert.equal((await fetch(`${baseUrl}/api/director-next/novels/${legacyV2Id}/final-review`)).status, 200);
});

test("C2: empty planned chapters do not inflate pendingReviewCount or inspectionScope totals while remaining blocking", async () => {
  const novelId = "c2-empty-planned-counts";
  await prisma.novel.create({
    data: {
      id: novelId,
      title: "长篇规划空章口径测试",
      estimatedChapterCount: 180,
      directorVersion: "v2",
      directorEpoch: 0,
      description: "测试 180 章规划、3 章正文、33 章空条目。",
    },
  });
  await prisma.directorNextRun.create({
    data: {
      id: "c2-empty-planned-run",
      novelId,
      driver: "auto",
      planVersion: "v2",
      contractJson: JSON.stringify({ executionEpoch: 0 }),
      control: { create: { novelId, status: "completed" } },
    },
  });

  const chapters = [];
  for (let order = 1; order <= 36; order += 1) {
    chapters.push({
      id: `c2-epc-${order}`,
      novelId,
      order,
      title: `第 ${order} 章`,
      content: order <= 3 ? `第 ${order} 章正文内容，用于验证待复核口径。` : "",
      chapterStatus: order <= 3 ? "completed" : "unplanned",
      generationState: order <= 3 ? "approved" : "planned",
    });
  }
  await prisma.chapter.createMany({ data: chapters });

  const readiness = (await (await fetch(`${baseUrl}/api/director-next/novels/${novelId}/final-review/readiness`)).json()).data;
  assert.equal(readiness.chapterScope.plannedCount, 180);
  assert.equal(readiness.chapterScope.savedCount, 3);
  assert.equal(readiness.chapterScope.pendingReviewCount, 3);
  assert.equal(readiness.chapterScope.exportableCount, 3);
  assert.equal(readiness.inspectionScope.totalChapters, 3);
  assert.equal(readiness.inspectionScope.inspectedChapters, 0);
  assert.equal(readiness.inspectionScope.uninspectedChapters, 3);
  assert.equal(readiness.chapterScope.emptyOrders.length, 33);
  assert.equal(readiness.chapterScope.missingOrders.length, 144);
  assert.ok(readiness.blockingErrors.some((item) => item.code === "empty_chapter_prose"));
  assert.ok(readiness.blockingErrors.some((item) => item.code === "chapter_order_gap"));
  assert.equal(readiness.canDeliver, false);
});
