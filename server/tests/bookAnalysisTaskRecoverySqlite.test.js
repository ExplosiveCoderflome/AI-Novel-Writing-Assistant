const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const express = require("express");

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "book-analysis-task-recovery-"));
process.env.AI_NOVEL_RUNTIME = "desktop";
process.env.DATABASE_URL = `file:${path.join(tempDir, "fixture.db").replaceAll("\\", "/")}`;
process.env.BOOK_ANALYSIS_NOTES_CONCURRENCY = "1";
process.env.BOOK_ANALYSIS_SECTION_CONCURRENCY = "1";

const { prisma } = require("../dist/db/prisma.js");
const { ensureRuntimeDatabaseReady } = require("../dist/db/runtimeMigrations.js");
const { BookAnalysisCommandService } = require("../dist/services/bookAnalysis/application/BookAnalysisCommandService.js");
const { BookAnalysisQueryService } = require("../dist/services/bookAnalysis/application/BookAnalysisQueryService.js");
const { BookAnalysisWatchdogService } = require("../dist/services/bookAnalysis/application/BookAnalysisWatchdogService.js");
const { BookAnalysisGenerationService } = require("../dist/services/bookAnalysis/bookAnalysis.generation.js");
const { BookAnalysisTaskQueue } = require("../dist/services/bookAnalysis/infrastructure/bookAnalysis.queue.js");
const { errorHandler } = require("../dist/middleware/errorHandler.js");
const {
  analysisSignal,
  isAnalysisExecutionSuperseded,
  markSucceeded,
  withAnalysisHeartbeat,
} = require("../dist/services/bookAnalysis/generation/lifecycle.js");
const bookAnalysisRouter = require("../dist/routes/bookAnalysis.js").default;

const SECTION_KEYS = [
  "overview",
  "plot_structure",
  "timeline",
  "character_system",
  "worldbuilding",
  "themes",
  "style_technique",
  "market_highlights",
];

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createNoopDocumentChapterService() {
  return {
    ensureChaptersForVersion: async (documentVersionId) => ({
      documentVersionId,
      splitter: "single",
      chapters: [],
    }),
  };
}

async function createAnalysisFixture(options = {}) {
  const content = [
    "第一章 雪夜入局",
    "正文内容".repeat(80),
    "第二章 暗线浮现",
    "正文内容".repeat(80),
  ].join("\n\n");
  const document = await prisma.knowledgeDocument.create({
    data: { title: options.title ?? "拆书恢复用例", fileName: "recovery.txt" },
  });
  const version = await prisma.knowledgeDocumentVersion.create({
    data: {
      documentId: document.id,
      versionNumber: 1,
      content,
      contentHash: createHash("sha256").update(content).digest("hex"),
      charCount: content.length,
    },
  });
  await prisma.knowledgeDocument.update({
    where: { id: document.id },
    data: { activeVersionId: version.id, activeVersionNumber: 1 },
  });
  const analysis = await prisma.bookAnalysis.create({
    data: {
      documentId: document.id,
      documentVersionId: version.id,
      title: options.title ?? "拆书恢复用例 v1",
      status: options.status ?? "running",
      pendingManualRecovery: options.pendingManualRecovery ?? false,
      heartbeatAt: options.heartbeatAt ?? null,
      attemptCount: options.attemptCount ?? 0,
      maxAttempts: options.maxAttempts ?? 1,
      progress: options.progress ?? 0.5,
      lastError: options.lastError ?? null,
      lastRunAt: options.lastRunAt ?? null,
    },
  });

  const sectionsInput = options.sections ?? SECTION_KEYS.map((sectionKey, index) => ({
    sectionKey,
    title: sectionKey,
    sortOrder: index,
    status: "idle",
    frozen: false,
    aiContent: null,
    editedContent: null,
  }));

  await prisma.bookAnalysisSection.createMany({
    data: sectionsInput.map((section, index) => ({
      analysisId: analysis.id,
      sectionKey: section.sectionKey,
      title: section.title ?? section.sectionKey,
      sortOrder: section.sortOrder ?? index,
      status: section.status ?? "idle",
      frozen: section.frozen ?? false,
      aiContent: section.aiContent ?? null,
      editedContent: section.editedContent ?? null,
      structuredDataJson: section.structuredDataJson ?? null,
    })),
  });

  return { document, version, analysis };
}

test.before(() => ensureRuntimeDatabaseReady());
test.after(() => prisma.$disconnect());

test("#571 watchdog timeout recovery preserves completed and frozen sections and only reruns unfinished work", async () => {
  const staleHeartbeat = new Date(Date.now() - 5 * 60 * 1000);
  const { analysis } = await createAnalysisFixture({
    status: "running",
    heartbeatAt: staleHeartbeat,
    attemptCount: 0,
    maxAttempts: 1,
    sections: [
      { sectionKey: "overview", status: "succeeded", aiContent: "已完成总览", structuredDataJson: '{"oneLinePositioning":"原有定位"}' },
      { sectionKey: "plot_structure", status: "succeeded", aiContent: "已完成剧情" },
      { sectionKey: "character_system", status: "succeeded", aiContent: "已完成人物" },
      { sectionKey: "worldbuilding", status: "succeeded", aiContent: "已完成世界" },
      { sectionKey: "themes", status: "succeeded", aiContent: "已完成主题" },
      { sectionKey: "style_technique", status: "succeeded", aiContent: "已完成文风" },
      { sectionKey: "market_highlights", status: "running", aiContent: null },
      { sectionKey: "timeline", status: "succeeded", frozen: true, aiContent: "手动冻结时间线", editedContent: "人工保留时间线" },
    ],
  });

  const requeued = [];
  const watchdog = new BookAnalysisWatchdogService((id) => requeued.push(id));
  await watchdog.recoverTimedOutAnalyses();

  assert.deepEqual(requeued, [analysis.id]);

  const afterRecover = await prisma.bookAnalysis.findUniqueOrThrow({
    where: { id: analysis.id },
    include: { sections: { orderBy: { sortOrder: "asc" } } },
  });
  assert.equal(afterRecover.status, "queued");
  assert.equal(afterRecover.attemptCount, 1);

  const byKey = new Map(afterRecover.sections.map((section) => [section.sectionKey, section]));
  for (const key of ["overview", "plot_structure", "character_system", "worldbuilding", "themes", "style_technique"]) {
    assert.equal(byKey.get(key).status, "succeeded", `${key} should remain succeeded`);
    assert.ok(byKey.get(key).aiContent?.startsWith("已完成"), `${key} content should remain intact`);
  }
  assert.equal(byKey.get("market_highlights").status, "idle");
  assert.equal(byKey.get("timeline").frozen, true);
  assert.equal(byKey.get("timeline").editedContent, "人工保留时间线");

  const generatedKeys = [];
  const generation = new BookAnalysisGenerationService(
    { getOrBuildSourceNotes: async () => ({ notes: [], segmentCount: 1, cacheHit: true }) },
    {
      generateSection: async (key) => {
        generatedKeys.push(key);
        return {
          markdown: `# ${key}\n补齐结果`,
          structuredData: {},
          normalizationWarnings: [],
          evidence: [],
        };
      },
    },
    createNoopDocumentChapterService(),
  );

  await generation.runFullAnalysis(analysis.id);
  assert.deepEqual(generatedKeys, ["market_highlights"]);

  const finished = await prisma.bookAnalysis.findUniqueOrThrow({ where: { id: analysis.id } });
  assert.equal(finished.status, "succeeded");
});

test("#572 archiving a running analysis aborts execution and blocks stale writes from overwriting archived status", async (t) => {
  const { analysis } = await createAnalysisFixture({
    status: "queued",
    sections: [
      { sectionKey: "overview", status: "idle" },
      { sectionKey: "plot_structure", status: "idle" },
    ],
  });

  const startedGate = createDeferred();
  const llmGate = createDeferred();
  let observedSignal = null;

  const generation = new BookAnalysisGenerationService(
    { getOrBuildSourceNotes: async () => ({ notes: [], segmentCount: 1, cacheHit: true }) },
    {
      generateSection: async (key) => {
        observedSignal = analysisSignal();
        startedGate.resolve(key);
        await llmGate.promise;
        return {
          markdown: `# ${key}\n迟到的生成结果`,
          structuredData: { oneLinePositioning: "迟到结果" },
          normalizationWarnings: [],
          evidence: [],
        };
      },
    },
    createNoopDocumentChapterService(),
  );

  const runPromise = generation.runFullAnalysis(analysis.id);
  await startedGate.promise;

  const command = new BookAnalysisCommandService(new BookAnalysisQueryService());
  const archivedDetail = await command.updateAnalysisStatus(analysis.id, "archived");
  assert.equal(archivedDetail.status, "archived");
  assert.equal(observedSignal?.aborted, true);
  assert.equal(isAnalysisExecutionSuperseded(observedSignal?.reason), true);

  // Even if the in-flight model call resolves late with valid output, archived state must hold.
  llmGate.resolve();
  await runPromise;

  const persisted = await prisma.bookAnalysis.findUniqueOrThrow({
    where: { id: analysis.id },
    include: { sections: true },
  });
  assert.equal(persisted.status, "archived");
  assert.equal(persisted.pendingManualRecovery, false);
  const overview = persisted.sections.find((item) => item.sectionKey === "overview");
  assert.equal(overview.aiContent, null);
  assert.notEqual(overview.status, "succeeded");
});

test("#570 single-section regeneration rejects concurrent busy requests and avoids fake completion on partial analyses", async (t) => {
  const enqueued = [];
  t.mock.method(BookAnalysisTaskQueue.prototype, "enqueue", (task) => {
    enqueued.push(task);
  });

  const { analysis } = await createAnalysisFixture({
    status: "cancelled",
    sections: [
      { sectionKey: "overview", status: "succeeded", aiContent: "已有总览", structuredDataJson: '{"oneLinePositioning":"定位"}' },
      { sectionKey: "plot_structure", status: "failed", aiContent: null },
      { sectionKey: "character_system", status: "idle", aiContent: null },
      { sectionKey: "timeline", status: "idle", frozen: true, aiContent: null },
      { sectionKey: "worldbuilding", status: "idle", frozen: true, aiContent: null },
      { sectionKey: "themes", status: "idle", frozen: true, aiContent: null },
      { sectionKey: "style_technique", status: "idle", frozen: true, aiContent: null },
      { sectionKey: "market_highlights", status: "idle", frozen: true, aiContent: null },
    ],
  });

  const command = new BookAnalysisCommandService(new BookAnalysisQueryService());

  // Two concurrent regenerateSection requests: exactly one wins, second gets 409 conflict.
  const [first, second] = await Promise.allSettled([
    command.regenerateSection(analysis.id, "plot_structure"),
    command.regenerateSection(analysis.id, "plot_structure"),
  ]);
  const fulfilled = [first, second].filter((item) => item.status === "fulfilled");
  const rejected = [first, second].filter((item) => item.status === "rejected");
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].reason.statusCode, 409);
  assert.equal(enqueued.length, 1);
  assert.equal(enqueued[0].kind, "section");
  assert.equal(enqueued[0].previousStatus, "cancelled");

  // While queued/running, another regenerateSection must also fail with 409.
  await assert.rejects(
    () => command.regenerateSection(analysis.id, "overview"),
    (error) => error.statusCode === 409,
  );

  // Completing plot_structure while character_system is still idle must NOT mark analysis succeeded.
  const generation = new BookAnalysisGenerationService(
    { getOrBuildSourceNotes: async () => ({ notes: [], segmentCount: 1, cacheHit: true }) },
    {
      generateSection: async (key) => ({
        markdown: `# ${key}\n单节重跑内容`,
        structuredData: {},
        normalizationWarnings: [],
        evidence: [],
      }),
    },
    createNoopDocumentChapterService(),
  );

  await generation.runSingleSection(analysis.id, "plot_structure", { previousStatus: enqueued[0].previousStatus });
  const afterPartialSection = await prisma.bookAnalysis.findUniqueOrThrow({
    where: { id: analysis.id },
    include: { sections: true },
  });
  assert.equal(afterPartialSection.status, "cancelled");
  assert.ok(afterPartialSection.progress < 1);
  assert.equal(
    afterPartialSection.sections.find((item) => item.sectionKey === "plot_structure").status,
    "succeeded",
  );

  // Once the final active section (character_system) succeeds, the analysis legitimately becomes succeeded (frozen timeline stays untouched).
  await command.regenerateSection(analysis.id, "character_system");
  await generation.runSingleSection(analysis.id, "character_system", { previousStatus: "cancelled" });
  const afterAllActive = await prisma.bookAnalysis.findUniqueOrThrow({
    where: { id: analysis.id },
    include: { sections: true },
  });
  assert.equal(afterAllActive.status, "succeeded");
  assert.equal(afterAllActive.progress, 1);
  assert.equal(afterAllActive.sections.find((item) => item.sectionKey === "timeline").frozen, true);
});

test("#570 execution generation fence prevents a stale run from overwriting a newer run", async () => {
  const oldRunAt = new Date(Date.now() - 10_000);
  const newRunAt = new Date(Date.now());
  const { analysis } = await createAnalysisFixture({
    status: "running",
    lastRunAt: newRunAt,
    sections: [
      { sectionKey: "overview", status: "running" },
    ],
  });

  // Stale execution holding oldRunAt tries to finalize as succeeded -> must be ignored.
  await withAnalysisHeartbeat(analysis.id, async () => {
    const wrote = await markSucceeded(analysis.id, "旧代次摘要");
    assert.equal(wrote, false);
  }, { runStartedAt: oldRunAt });

  const persisted = await prisma.bookAnalysis.findUniqueOrThrow({ where: { id: analysis.id } });
  assert.equal(persisted.status, "running");
  assert.equal(persisted.summary, null);
  assert.equal(persisted.lastRunAt.getTime(), newRunAt.getTime());
});

test("#573 restart marks running analyses for manual recovery and /resume atomically resumes once", async (t) => {
  const enqueued = [];
  t.mock.method(BookAnalysisTaskQueue.prototype, "enqueue", (task) => {
    enqueued.push(task);
  });

  const { analysis } = await createAnalysisFixture({
    status: "running",
    heartbeatAt: new Date(),
    sections: [
      { sectionKey: "overview", status: "succeeded", aiContent: "已完成总览", structuredDataJson: '{"oneLinePositioning":"定位"}' },
      { sectionKey: "plot_structure", status: "running", aiContent: null },
      { sectionKey: "timeline", status: "idle", frozen: true, aiContent: null },
    ],
  });

  const watchdog = new BookAnalysisWatchdogService(() => {});
  await watchdog.markPendingAnalysesForManualRecovery();

  const queryService = new BookAnalysisQueryService();
  const pausedDetail = await queryService.getAnalysisById(analysis.id);
  assert.equal(pausedDetail.status, "queued");
  assert.equal(pausedDetail.pendingManualRecovery, true);
  assert.equal(pausedDetail.sections.find((item) => item.sectionKey === "overview").status, "succeeded");
  assert.equal(pausedDetail.sections.find((item) => item.sectionKey === "plot_structure").status, "idle");

  // Running analysis that is NOT paused for recovery must be rejected with 409.
  const { analysis: normalRunning } = await createAnalysisFixture({
    status: "running",
    pendingManualRecovery: false,
    sections: [{ sectionKey: "overview", status: "running" }],
  });
  const command = new BookAnalysisCommandService(queryService);
  await assert.rejects(
    () => command.resumePendingAnalysis(normalRunning.id),
    (error) => error.statusCode === 409,
  );

  // Archived analysis cannot be resumed (400).
  const { analysis: archived } = await createAnalysisFixture({
    status: "archived",
    pendingManualRecovery: false,
    sections: [{ sectionKey: "overview", status: "succeeded", aiContent: "归档内容" }],
  });
  await assert.rejects(
    () => command.resumePendingAnalysis(archived.id),
    (error) => error.statusCode === 400,
  );

  // Mount HTTP route and verify POST /api/book-analysis/:id/resume atomically succeeds once and rejects repeat call with 409.
  const app = express();
  app.use(express.json());
  app.use("/api/book-analysis", bookAnalysisRouter);
  app.use(errorHandler);
  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const [res1, res2] = await Promise.all([
      fetch(`${baseUrl}/api/book-analysis/${analysis.id}/resume`, { method: "POST" }),
      fetch(`${baseUrl}/api/book-analysis/${analysis.id}/resume`, { method: "POST" }),
    ]);
    const statuses = [res1.status, res2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [202, 409]);

    const okResponse = res1.status === 202 ? res1 : res2;
    const body = await okResponse.json();
    assert.equal(body.success, true);
    assert.equal(body.data.id, analysis.id);
    assert.equal(body.data.status, "queued");
    assert.equal(body.data.pendingManualRecovery, false);
    assert.equal(enqueued.filter((task) => task.analysisId === analysis.id).length, 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

async function waitForCondition(predicate, timeoutMs = 3000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (await predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  throw new Error("Timed out waiting for condition.");
}

test("T01/T02 real queue automatically dispatches watchdog takeover once after stale active task unwinds", async () => {
  const { analysis } = await createAnalysisFixture({
    status: "queued",
    attemptCount: 0,
    maxAttempts: 1,
    sections: [
      { sectionKey: "overview", status: "succeeded", aiContent: "已完成总览", structuredDataJson: '{"oneLinePositioning":"定位"}' },
      { sectionKey: "plot_structure", status: "idle" },
      { sectionKey: "timeline", status: "idle", frozen: true },
      { sectionKey: "character_system", status: "idle", frozen: true },
      { sectionKey: "worldbuilding", status: "idle", frozen: true },
      { sectionKey: "themes", status: "idle", frozen: true },
      { sectionKey: "style_technique", status: "idle", frozen: true },
      { sectionKey: "market_highlights", status: "idle", frozen: true },
    ],
  });

  const firstAttemptStarted = createDeferred();
  const firstAttemptRelease = createDeferred();
  let callCount = 0;

  const generation = new BookAnalysisGenerationService(
    { getOrBuildSourceNotes: async () => ({ notes: [], segmentCount: 1, cacheHit: true }) },
    {
      generateSection: async (key) => {
        callCount += 1;
        if (callCount === 1) {
          firstAttemptStarted.resolve(key);
          await firstAttemptRelease.promise;
          return {
            markdown: "# 过期结果",
            structuredData: {},
            normalizationWarnings: [],
            evidence: [],
          };
        }
        return {
          markdown: `# ${key}\n恢复后成功结果`,
          structuredData: {},
          normalizationWarnings: [],
          evidence: [],
        };
      },
    },
    createNoopDocumentChapterService(),
  );

  const queue = new BookAnalysisTaskQueue({
    getMaxConcurrentTasks: () => 2,
    onRunTask: async (task) => {
      if (task.kind === "full") {
        await generation.runFullAnalysis(task.analysisId);
      } else {
        await generation.runSingleSection(task.analysisId, task.sectionKey, { previousStatus: task.previousStatus });
      }
    },
  });

  const watchdog = new BookAnalysisWatchdogService((analysisId, task) => {
    queue.enqueue(task ?? { analysisId, kind: "full" }, { replaceActive: true });
  });

  queue.enqueue({ analysisId: analysis.id, kind: "full" });
  await firstAttemptStarted.promise;

  // Age heartbeat while first attempt is still actively inside queue.
  await prisma.bookAnalysis.update({
    where: { id: analysis.id },
    data: { heartbeatAt: new Date(Date.now() - 5 * 60 * 1000) },
  });

  await watchdog.recoverTimedOutAnalyses();
  // Triggering a duplicate takeover enqueue while queued must still dispatch only once.
  queue.enqueue({ analysisId: analysis.id, kind: "full" }, { replaceActive: true });

  // Now let the aborted first attempt finish unwinding.
  firstAttemptRelease.resolve();

  await waitForCondition(async () => {
    const row = await prisma.bookAnalysis.findUnique({ where: { id: analysis.id } });
    return row?.status === "succeeded";
  });

  const finalRow = await prisma.bookAnalysis.findUniqueOrThrow({
    where: { id: analysis.id },
    include: { sections: true },
  });
  assert.equal(finalRow.status, "succeeded");
  assert.equal(finalRow.attemptCount, 1);
  assert.equal(callCount, 2, "must execute once for initial stale attempt and once for takeover attempt");
  assert.equal(finalRow.sections.find((s) => s.sectionKey === "plot_structure").aiContent, "# plot_structure\n恢复后成功结果");
});

test("T03 stale execution cannot finalize as succeeded while task is requeued by watchdog", async () => {
  const initialRunAt = new Date(Date.now() - 6 * 60 * 1000);
  const { analysis } = await createAnalysisFixture({
    status: "running",
    heartbeatAt: new Date(Date.now() - 5 * 60 * 1000),
    lastRunAt: initialRunAt,
    attemptCount: 0,
    maxAttempts: 1,
    sections: [
      { sectionKey: "overview", status: "running", aiContent: null },
    ],
  });

  const watchdog = new BookAnalysisWatchdogService(() => {});
  await watchdog.recoverTimedOutAnalyses();

  const afterWatchdog = await prisma.bookAnalysis.findUniqueOrThrow({ where: { id: analysis.id } });
  assert.equal(afterWatchdog.status, "queued");
  assert.ok(afterWatchdog.lastRunAt.getTime() > initialRunAt.getTime());

  // Stale execution holding old runStartedAt tries to finalize while row is queued (before new worker claims).
  await withAnalysisHeartbeat(analysis.id, async () => {
    const wrote = await markSucceeded(analysis.id, "过期摘要");
    assert.equal(wrote, false);
  }, { runStartedAt: initialRunAt });

  const persisted = await prisma.bookAnalysis.findUniqueOrThrow({
    where: { id: analysis.id },
    include: { sections: true },
  });
  assert.equal(persisted.status, "queued");
  assert.equal(persisted.summary, null);
  assert.equal(persisted.sections.find((s) => s.sectionKey === "overview").status, "idle");
});

test("T04 archiving right before section write-back atomically prevents section content overwrite", async () => {
  const { analysis } = await createAnalysisFixture({
    status: "queued",
    sections: [
      { sectionKey: "overview", status: "idle", aiContent: "original-content" },
    ],
  });

  const command = new BookAnalysisCommandService(new BookAnalysisQueryService());
  const generation = new BookAnalysisGenerationService(
    { getOrBuildSourceNotes: async () => ({ notes: [], segmentCount: 1, cacheHit: true }) },
    {
      generateSection: async () => ({
        markdown: "new-result-should-not-overwrite",
        structuredData: {},
        normalizationWarnings: [],
        evidence: [],
      }),
    },
    {
      ensureChaptersForVersion: async (documentVersionId) => {
        // Archive fires after source notes and right before section write-back.
        await command.updateAnalysisStatus(analysis.id, "archived");
        return { documentVersionId, splitter: "single", chapters: [] };
      },
    },
  );

  await generation.runSingleSection(analysis.id, "overview");

  const persisted = await prisma.bookAnalysis.findUniqueOrThrow({
    where: { id: analysis.id },
    include: { sections: true },
  });
  assert.equal(persisted.status, "archived");
  const overview = persisted.sections.find((s) => s.sectionKey === "overview");
  assert.equal(overview.aiContent, "original-content");
  assert.notEqual(overview.status, "succeeded");
});

test("T05 freezing a section during model generation preserves frozen content without overwrite", async () => {
  const { analysis } = await createAnalysisFixture({
    status: "queued",
    sections: [
      { sectionKey: "overview", status: "succeeded", aiContent: "已有总览", structuredDataJson: '{"oneLinePositioning":"定位"}' },
      { sectionKey: "plot_structure", status: "idle", aiContent: "original-frozen-body" },
      { sectionKey: "timeline", status: "idle", frozen: true },
      { sectionKey: "character_system", status: "idle", frozen: true },
      { sectionKey: "worldbuilding", status: "idle", frozen: true },
      { sectionKey: "themes", status: "idle", frozen: true },
      { sectionKey: "style_technique", status: "idle", frozen: true },
      { sectionKey: "market_highlights", status: "idle", frozen: true },
    ],
  });

  const command = new BookAnalysisCommandService(new BookAnalysisQueryService());
  const generation = new BookAnalysisGenerationService(
    { getOrBuildSourceNotes: async () => ({ notes: [], segmentCount: 1, cacheHit: true }) },
    {
      generateSection: async () => {
        // User freezes plot_structure while model call is in flight.
        await command.updateSection(analysis.id, "plot_structure", { frozen: true });
        return {
          markdown: "new-result-must-be-ignored",
          structuredData: {},
          normalizationWarnings: [],
          evidence: [],
        };
      },
    },
    createNoopDocumentChapterService(),
  );

  await generation.runSingleSection(analysis.id, "plot_structure");

  const persisted = await prisma.bookAnalysis.findUniqueOrThrow({
    where: { id: analysis.id },
    include: { sections: true },
  });
  const plot = persisted.sections.find((s) => s.sectionKey === "plot_structure");
  assert.equal(plot.frozen, true);
  assert.equal(plot.aiContent, "original-frozen-body");
  assert.equal(persisted.status, "succeeded");
});

test("T06 cancel racing with finalization settles cleanly as cancelled instead of staying running", async () => {
  const { analysis } = await createAnalysisFixture({
    status: "queued",
    sections: [
      { sectionKey: "overview", status: "idle" },
      { sectionKey: "plot_structure", status: "idle", frozen: true },
      { sectionKey: "timeline", status: "idle", frozen: true },
      { sectionKey: "character_system", status: "idle", frozen: true },
      { sectionKey: "worldbuilding", status: "idle", frozen: true },
      { sectionKey: "themes", status: "idle", frozen: true },
      { sectionKey: "style_technique", status: "idle", frozen: true },
      { sectionKey: "market_highlights", status: "idle", frozen: true },
    ],
  });

  // Intercept finalizeAnalysisStatus boundary by setting cancelRequestedAt during sectionStatuses read right before finalization.
  const originalFindMany = prisma.bookAnalysisSection.findMany.bind(prisma.bookAnalysisSection);
  let cancelInjected = false;
  prisma.bookAnalysisSection.findMany = async (args) => {
    const rows = await originalFindMany(args);
    if (!cancelInjected && args?.where?.analysisId === analysis.id) {
      cancelInjected = true;
      await prisma.bookAnalysis.updateMany({
        where: { id: analysis.id, status: "running" },
        data: { cancelRequestedAt: new Date() },
      });
    }
    return rows;
  };

  try {
    const generation = new BookAnalysisGenerationService(
      { getOrBuildSourceNotes: async () => ({ notes: [], segmentCount: 1, cacheHit: true }) },
      {
        generateSection: async () => ({
          markdown: "# 拆书总览\n已生成",
          structuredData: {},
          normalizationWarnings: [],
          evidence: [],
        }),
      },
      createNoopDocumentChapterService(),
    );

    await generation.runSingleSection(analysis.id, "overview");
  } finally {
    prisma.bookAnalysisSection.findMany = originalFindMany;
  }

  const persisted = await prisma.bookAnalysis.findUniqueOrThrow({ where: { id: analysis.id } });
  assert.equal(persisted.status, "cancelled");
  assert.equal(persisted.cancelRequestedAt, null);
});

test("T07 watchdog settles timed-out task with cancelRequestedAt as cancelled and never requeues it", async () => {
  const { analysis } = await createAnalysisFixture({
    status: "running",
    heartbeatAt: new Date(Date.now() - 5 * 60 * 1000),
    attemptCount: 0,
    maxAttempts: 2,
    sections: [
      { sectionKey: "overview", status: "running" },
    ],
  });
  await prisma.bookAnalysis.update({
    where: { id: analysis.id },
    data: { cancelRequestedAt: new Date(Date.now() - 4 * 60 * 1000) },
  });

  const requeued = [];
  const watchdog = new BookAnalysisWatchdogService((id) => requeued.push(id));
  await watchdog.recoverTimedOutAnalyses();

  assert.deepEqual(requeued, []);
  const persisted = await prisma.bookAnalysis.findUniqueOrThrow({
    where: { id: analysis.id },
    include: { sections: true },
  });
  assert.equal(persisted.status, "cancelled");
  assert.equal(persisted.cancelRequestedAt, null);
  assert.equal(persisted.attemptCount, 0);
  assert.equal(persisted.sections.find((s) => s.sectionKey === "overview").status, "idle");
});

test("T08 freezing a target section while its single-section job is queued concludes safely without hanging in queued", async (t) => {
  t.mock.method(BookAnalysisTaskQueue.prototype, "enqueue", () => {});

  const { analysis } = await createAnalysisFixture({
    status: "cancelled",
    sections: [
      { sectionKey: "overview", status: "succeeded", aiContent: "已有总览", structuredDataJson: '{"oneLinePositioning":"定位"}' },
      { sectionKey: "plot_structure", status: "failed", aiContent: null },
      { sectionKey: "character_system", status: "idle", aiContent: null },
      { sectionKey: "timeline", status: "idle", frozen: true },
      { sectionKey: "worldbuilding", status: "idle", frozen: true },
      { sectionKey: "themes", status: "idle", frozen: true },
      { sectionKey: "style_technique", status: "idle", frozen: true },
      { sectionKey: "market_highlights", status: "idle", frozen: true },
    ],
  });

  const command = new BookAnalysisCommandService(new BookAnalysisQueryService());
  await command.regenerateSection(analysis.id, "plot_structure");
  // Freeze plot_structure while the single-section job is still queued.
  await command.updateSection(analysis.id, "plot_structure", { frozen: true });

  let llmCalled = false;
  const generation = new BookAnalysisGenerationService(
    { getOrBuildSourceNotes: async () => ({ notes: [], segmentCount: 1, cacheHit: true }) },
    {
      generateSection: async () => {
        llmCalled = true;
        return { markdown: "不应生成", structuredData: {}, normalizationWarnings: [], evidence: [] };
      },
    },
    createNoopDocumentChapterService(),
  );

  await generation.runSingleSection(analysis.id, "plot_structure");
  assert.equal(llmCalled, false);

  const persisted = await prisma.bookAnalysis.findUniqueOrThrow({ where: { id: analysis.id } });
  assert.equal(persisted.status, "cancelled");
  assert.equal(persisted.currentItemKey, null);
});

test("T09 restarting during a single-section regeneration resumes only that target section without expanding scope", async (t) => {
  const { analysis } = await createAnalysisFixture({
    status: "cancelled",
    sections: SECTION_KEYS.map((sectionKey, index) => ({
      sectionKey,
      title: sectionKey,
      sortOrder: index,
      status: sectionKey === "plot_structure" ? "failed" : "idle",
      frozen: false,
      aiContent: null,
    })),
  });

  const generatedKeys = [];
  const generation = new BookAnalysisGenerationService(
    { getOrBuildSourceNotes: async () => ({ notes: [], segmentCount: 1, cacheHit: true }) },
    {
      generateSection: async (key) => {
        generatedKeys.push(key);
        return {
          markdown: `# ${key}\n恢复单节内容`,
          structuredData: {},
          normalizationWarnings: [],
          evidence: [],
        };
      },
    },
    createNoopDocumentChapterService(),
  );

  // Queue single-section regeneration without letting initial worker execute yet (simulate crash/restart while queued/running).
  const enqueueMock = t.mock.method(BookAnalysisTaskQueue.prototype, "enqueue", () => {});
  const command = new BookAnalysisCommandService(new BookAnalysisQueryService());
  await command.regenerateSection(analysis.id, "plot_structure");
  enqueueMock.mock.restore();

  // Simulate process restart while single-section job was running.
  await prisma.bookAnalysis.update({
    where: { id: analysis.id },
    data: { status: "running", heartbeatAt: new Date() },
  });
  const watchdog = new BookAnalysisWatchdogService(() => {});
  await watchdog.markPendingAnalysesForManualRecovery();

  // Wire a real queue for resume execution.
  const resumedTasks = [];
  const resumeQueue = new BookAnalysisTaskQueue({
    getMaxConcurrentTasks: () => 2,
    onRunTask: async (task) => {
      resumedTasks.push(task);
      if (task.kind === "full") {
        await generation.runFullAnalysis(task.analysisId);
      } else {
        await generation.runSingleSection(task.analysisId, task.sectionKey, { previousStatus: task.previousStatus });
      }
    },
  });
  const originalEnqueue = BookAnalysisTaskQueue.prototype.enqueue;
  const enqueueSpy = t.mock.method(BookAnalysisTaskQueue.prototype, "enqueue", (task, opts) => {
    originalEnqueue.call(resumeQueue, task, opts);
  });

  try {
    await command.resumePendingAnalysis(analysis.id);
    await waitForCondition(async () => {
      const row = await prisma.bookAnalysis.findUnique({ where: { id: analysis.id } });
      return row?.status === "cancelled";
    });
  } finally {
    enqueueSpy.mock.restore();
  }

  assert.equal(resumedTasks.length, 1);
  assert.equal(resumedTasks[0].kind, "section");
  assert.equal(resumedTasks[0].sectionKey, "plot_structure");
  assert.deepEqual(generatedKeys, ["plot_structure"]);
});

test("T10 two concurrent execution instances attempting to claim the same queued task execute only once", async () => {
  const { analysis } = await createAnalysisFixture({
    status: "queued",
    sections: [
      { sectionKey: "overview", status: "idle" },
      { sectionKey: "plot_structure", status: "idle", frozen: true },
      { sectionKey: "timeline", status: "idle", frozen: true },
      { sectionKey: "character_system", status: "idle", frozen: true },
      { sectionKey: "worldbuilding", status: "idle", frozen: true },
      { sectionKey: "themes", status: "idle", frozen: true },
      { sectionKey: "style_technique", status: "idle", frozen: true },
      { sectionKey: "market_highlights", status: "idle", frozen: true },
    ],
  });

  let callCount = 0;
  const makeRunner = () => new BookAnalysisGenerationService(
    { getOrBuildSourceNotes: async () => ({ notes: [], segmentCount: 1, cacheHit: true }) },
    {
      generateSection: async (key) => {
        callCount += 1;
        await new Promise((resolve) => setTimeout(resolve, 40));
        return {
          markdown: `# ${key}\n单次执行结果`,
          structuredData: {},
          normalizationWarnings: [],
          evidence: [],
        };
      },
    },
    createNoopDocumentChapterService(),
  );

  await Promise.all([
    makeRunner().runFullAnalysis(analysis.id),
    makeRunner().runFullAnalysis(analysis.id),
  ]);

  assert.equal(callCount, 1);
  const persisted = await prisma.bookAnalysis.findUniqueOrThrow({ where: { id: analysis.id } });
  assert.equal(persisted.status, "succeeded");
});
