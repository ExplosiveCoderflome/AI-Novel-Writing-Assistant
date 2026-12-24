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
