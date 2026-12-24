const assert = require("node:assert/strict");
const test = require("node:test");
const { prisma, SECTION_KEYS, createAnalysisFixture, createDeferred, createNoopDocumentChapterService, waitForCondition } = require("./bookAnalysisRecoveryFixture.js");
const { BookAnalysisCommandService } = require("../dist/services/bookAnalysis/application/BookAnalysisCommandService.js");
const { BookAnalysisQueryService } = require("../dist/services/bookAnalysis/application/BookAnalysisQueryService.js");
const { BookAnalysisWatchdogService } = require("../dist/services/bookAnalysis/application/BookAnalysisWatchdogService.js");
const { BookAnalysisGenerationService } = require("../dist/services/bookAnalysis/bookAnalysis.generation.js");
const { BookAnalysisTaskQueue } = require("../dist/services/bookAnalysis/infrastructure/bookAnalysis.queue.js");
const { analysisSignal } = require("../dist/services/bookAnalysis/generation/lifecycle.js");

test("T13 timeout recovery after single-section body is already saved finalizes without rerunning model", async () => {
  const { analysis } = await createAnalysisFixture({
    status: "running",
    heartbeatAt: new Date(Date.now() - 5 * 60 * 1000),
    attemptCount: 0,
    maxAttempts: 1,
    sections: [
      { sectionKey: "overview", status: "succeeded", aiContent: "已有总览", structuredDataJson: '{"oneLinePositioning":"定位"}' },
      { sectionKey: "plot_structure", status: "succeeded", aiContent: "saved-v1" },
      { sectionKey: "timeline", status: "idle", frozen: true },
      { sectionKey: "character_system", status: "idle", frozen: true },
      { sectionKey: "worldbuilding", status: "idle", frozen: true },
      { sectionKey: "themes", status: "idle", frozen: true },
      { sectionKey: "style_technique", status: "idle", frozen: true },
      { sectionKey: "market_highlights", status: "idle", frozen: true },
    ],
  });
  await prisma.bookAnalysis.update({
    where: { id: analysis.id },
    data: { currentItemKey: "section_regen:plot_structure:failed", currentItemLabel: "剧情结构" },
  });

  let modelCalls = 0;
  const generation = new BookAnalysisGenerationService(
    { getOrBuildSourceNotes: async () => { modelCalls += 1; return { notes: [], segmentCount: 1, cacheHit: true }; } },
    {
      generateSection: async () => {
        modelCalls += 1;
        return { markdown: "saved-v2-should-not-run", structuredData: {}, normalizationWarnings: [], evidence: [] };
      },
    },
    createNoopDocumentChapterService(),
  );

  const recoveredTasks = [];
  const watchdog = new BookAnalysisWatchdogService((_id, task) => recoveredTasks.push(task));
  await watchdog.recoverTimedOutAnalyses();

  assert.equal(recoveredTasks.length, 1);
  assert.equal(recoveredTasks[0].kind, "section");
  assert.equal(recoveredTasks[0].recovery, true);

  await generation.runSingleSection(analysis.id, recoveredTasks[0].sectionKey, {
    previousStatus: recoveredTasks[0].previousStatus,
    recovery: recoveredTasks[0].recovery,
    expectedQueuedRunAt: recoveredTasks[0].queuedRunAt,
  });

  assert.equal(modelCalls, 0);
  const persisted = await prisma.bookAnalysis.findUniqueOrThrow({
    where: { id: analysis.id },
    include: { sections: true },
  });
  assert.equal(persisted.status, "succeeded");
  assert.equal(persisted.sections.find((s) => s.sectionKey === "plot_structure").aiContent, "saved-v1");
});

test("T14 restart recovery after single-section body is already saved finalizes without rerunning model", async (t) => {
  const { analysis } = await createAnalysisFixture({
    status: "running",
    heartbeatAt: new Date(),
    sections: [
      { sectionKey: "overview", status: "succeeded", aiContent: "已有总览", structuredDataJson: '{"oneLinePositioning":"定位"}' },
      { sectionKey: "plot_structure", status: "succeeded", aiContent: "saved-v1" },
      { sectionKey: "timeline", status: "idle", frozen: true },
      { sectionKey: "character_system", status: "idle", frozen: true },
      { sectionKey: "worldbuilding", status: "idle", frozen: true },
      { sectionKey: "themes", status: "idle", frozen: true },
      { sectionKey: "style_technique", status: "idle", frozen: true },
      { sectionKey: "market_highlights", status: "idle", frozen: true },
    ],
  });
  await prisma.bookAnalysis.update({
    where: { id: analysis.id },
    data: { currentItemKey: "section_regen:plot_structure:failed", currentItemLabel: "剧情结构" },
  });

  const watchdog = new BookAnalysisWatchdogService(() => {});
  await watchdog.markPendingAnalysesForManualRecovery();

  const resumedTasks = [];
  const enqueueSpy = t.mock.method(BookAnalysisTaskQueue.prototype, "enqueue", (task) => {
    resumedTasks.push(task);
  });

  let modelCalls = 0;
  const generation = new BookAnalysisGenerationService(
    { getOrBuildSourceNotes: async () => { modelCalls += 1; return { notes: [], segmentCount: 1, cacheHit: true }; } },
    {
      generateSection: async () => {
        modelCalls += 1;
        return { markdown: "saved-v2-should-not-run", structuredData: {}, normalizationWarnings: [], evidence: [] };
      },
    },
    createNoopDocumentChapterService(),
  );

  try {
    const command = new BookAnalysisCommandService(new BookAnalysisQueryService());
    await command.resumePendingAnalysis(analysis.id);
  } finally {
    enqueueSpy.mock.restore();
  }

  assert.equal(resumedTasks.length, 1);
  assert.equal(resumedTasks[0].kind, "section");
  assert.equal(resumedTasks[0].recovery, true);

  await generation.runSingleSection(analysis.id, resumedTasks[0].sectionKey, {
    previousStatus: resumedTasks[0].previousStatus,
    recovery: resumedTasks[0].recovery,
    expectedQueuedRunAt: resumedTasks[0].queuedRunAt,
  });

  assert.equal(modelCalls, 0);
  const persisted = await prisma.bookAnalysis.findUniqueOrThrow({
    where: { id: analysis.id },
    include: { sections: true },
  });
  assert.equal(persisted.status, "succeeded");
  assert.equal(persisted.sections.find((s) => s.sectionKey === "plot_structure").aiContent, "saved-v1");
});

test("T15 restarting after user requested cancel settles task as cancelled instead of pendingManualRecovery", async () => {
  const { analysis } = await createAnalysisFixture({
    status: "running",
    heartbeatAt: new Date(),
    sections: [
      { sectionKey: "overview", status: "running" },
    ],
  });
  await prisma.bookAnalysis.update({
    where: { id: analysis.id },
    data: { cancelRequestedAt: new Date() },
  });

  const watchdog = new BookAnalysisWatchdogService(() => {});
  await watchdog.markPendingAnalysesForManualRecovery();

  const persisted = await prisma.bookAnalysis.findUniqueOrThrow({
    where: { id: analysis.id },
    include: { sections: true },
  });
  assert.equal(persisted.status, "cancelled");
  assert.equal(persisted.pendingManualRecovery, false);
  assert.equal(persisted.cancelRequestedAt, null);
  assert.equal(persisted.sections.find((s) => s.sectionKey === "overview").status, "idle");
});

test("T16 freezing a running section settles its status immediately and unfreezing does not restore running", async () => {
  const { analysis } = await createAnalysisFixture({
    status: "running",
    sections: [
      { sectionKey: "overview", status: "running", aiContent: "原有可读正文" },
      { sectionKey: "plot_structure", status: "running", aiContent: null },
    ],
  });

  const command = new BookAnalysisCommandService(new BookAnalysisQueryService());

  // Freeze running section with readable content -> settles to `succeeded` and retains content.
  await command.updateSection(analysis.id, "overview", { frozen: true });
  // Freeze running section without content -> settles to `idle`.
  await command.updateSection(analysis.id, "plot_structure", { frozen: true });

  const afterFreeze = await prisma.bookAnalysis.findUniqueOrThrow({
    where: { id: analysis.id },
    include: { sections: true },
  });
  const frozenOverview = afterFreeze.sections.find((s) => s.sectionKey === "overview");
  const frozenPlot = afterFreeze.sections.find((s) => s.sectionKey === "plot_structure");
  assert.equal(frozenOverview.frozen, true);
  assert.equal(frozenOverview.status, "succeeded");
  assert.equal(frozenOverview.aiContent, "原有可读正文");
  assert.equal(frozenPlot.frozen, true);
  assert.equal(frozenPlot.status, "idle");

  // Unfreeze afterwards -> statuses remain settled, never reverting to `running`.
  await command.updateSection(analysis.id, "overview", { frozen: false });
  await command.updateSection(analysis.id, "plot_structure", { frozen: false });

  const afterUnfreeze = await prisma.bookAnalysis.findUniqueOrThrow({
    where: { id: analysis.id },
    include: { sections: true },
  });
  assert.equal(afterUnfreeze.sections.find((s) => s.sectionKey === "overview").status, "succeeded");
  assert.equal(afterUnfreeze.sections.find((s) => s.sectionKey === "plot_structure").status, "idle");
});

test("T17 stale single-section task targeting overview cannot claim a newer plot_structure task", async (t) => {
  const { analysis } = await createAnalysisFixture({
    status: "cancelled",
    sections: [
      { sectionKey: "overview", status: "failed", aiContent: null },
      { sectionKey: "plot_structure", status: "failed", aiContent: null },
      { sectionKey: "timeline", status: "idle", frozen: true },
      { sectionKey: "character_system", status: "idle", frozen: true },
      { sectionKey: "worldbuilding", status: "idle", frozen: true },
      { sectionKey: "themes", status: "idle", frozen: true },
      { sectionKey: "style_technique", status: "idle", frozen: true },
      { sectionKey: "market_highlights", status: "idle", frozen: true },
    ],
  });

  const capturedTasks = [];
  const enqueueSpy = t.mock.method(BookAnalysisTaskQueue.prototype, "enqueue", (task) => {
    capturedTasks.push(task);
  });

  const command = new BookAnalysisCommandService(new BookAnalysisQueryService());
  try {
    await command.regenerateSection(analysis.id, "overview");
    await command.cancelAnalysis(analysis.id);
    await command.regenerateSection(analysis.id, "plot_structure");
  } finally {
    enqueueSpy.mock.restore();
  }

  assert.equal(capturedTasks.length, 2);
  const staleOverviewTask = capturedTasks[0];
  const freshPlotTask = capturedTasks[1];

  const generatedKeys = [];
  const generation = new BookAnalysisGenerationService(
    { getOrBuildSourceNotes: async () => ({ notes: [], segmentCount: 1, cacheHit: true }) },
    {
      generateSection: async (key) => {
        generatedKeys.push(key);
        return { markdown: `# ${key}\n目标内容`, structuredData: {}, normalizationWarnings: [], evidence: [] };
      },
    },
    createNoopDocumentChapterService(),
  );

  // Stale overview task attempts to run against DB now holding plot_structure -> must be rejected.
  await generation.runSingleSection(analysis.id, staleOverviewTask.sectionKey, {
    previousStatus: staleOverviewTask.previousStatus,
    expectedQueuedRunAt: staleOverviewTask.queuedRunAt,
  });
  assert.deepEqual(generatedKeys, []);

  // Fresh plot_structure task runs cleanly.
  await generation.runSingleSection(analysis.id, freshPlotTask.sectionKey, {
    previousStatus: freshPlotTask.previousStatus,
    expectedQueuedRunAt: freshPlotTask.queuedRunAt,
  });
  assert.deepEqual(generatedKeys, ["plot_structure"]);
});

test("T18 late stale task enqueue cannot evict a newer queued generation from the real queue", async () => {
  const { analysis } = await createAnalysisFixture({
    status: "queued",
    sections: [
      { sectionKey: "overview", status: "succeeded", aiContent: "已有总览", structuredDataJson: '{"oneLinePositioning":"定位"}' },
      { sectionKey: "plot_structure", status: "idle" },
      { sectionKey: "timeline", status: "idle", frozen: true },
      { sectionKey: "character_system", status: "idle", frozen: true },
      { sectionKey: "worldbuilding", status: "idle", frozen: true },
      { sectionKey: "themes", status: "idle", frozen: true },
      { sectionKey: "style_technique", status: "idle", frozen: true },
      { sectionKey: "market_highlights", status: "idle", frozen: true },
    ],
  });

  const olderRunAt = new Date(Date.now() - 5_000);
  const newerRunAt = new Date(Date.now());
  await prisma.bookAnalysis.update({
    where: { id: analysis.id },
    data: {
      status: "queued",
      lastRunAt: newerRunAt,
      currentItemKey: "section_regen:plot_structure:failed",
      currentItemLabel: "剧情结构",
    },
  });

  const blockingGate = createDeferred();
  const blockerStarted = createDeferred();
  const executedKeys = [];

  const generation = new BookAnalysisGenerationService(
    { getOrBuildSourceNotes: async () => ({ notes: [], segmentCount: 1, cacheHit: true }) },
    {
      generateSection: async (key) => {
        executedKeys.push(key);
        return { markdown: `# ${key}\n正确的新任务结果`, structuredData: {}, normalizationWarnings: [], evidence: [] };
      },
    },
    createNoopDocumentChapterService(),
  );

  // Single-worker queue held busy by an unrelated analysis so we can test queued-slot replacement ordering deterministically.
  const queue = new BookAnalysisTaskQueue({
    getMaxConcurrentTasks: () => 1,
    onRunTask: async (task) => {
      if (task.analysisId === "blocker") {
        blockerStarted.resolve();
        await blockingGate.promise;
        return;
      }
      await generation.runSingleSection(task.analysisId, task.sectionKey, {
        previousStatus: task.previousStatus,
        recovery: task.recovery,
        expectedQueuedRunAt: task.queuedRunAt,
      });
    },
  });

  queue.enqueue({ analysisId: "blocker", kind: "full" });
  await blockerStarted.promise;

  // Newer plot_structure task enters queue first.
  queue.enqueue(
    { analysisId: analysis.id, kind: "section", sectionKey: "plot_structure", previousStatus: "failed", queuedRunAt: newerRunAt },
    { replaceActive: true },
  );
  // Stale overview task arrives late and attempts replaceActive -> must be ignored.
  queue.enqueue(
    { analysisId: analysis.id, kind: "section", sectionKey: "overview", previousStatus: "failed", queuedRunAt: olderRunAt },
    { replaceActive: true },
  );

  blockingGate.resolve();

  await waitForCondition(async () => {
    const row = await prisma.bookAnalysis.findUnique({ where: { id: analysis.id } });
    return row?.status === "succeeded";
  });

  assert.deepEqual(executedKeys, ["plot_structure"]);
  const persisted = await prisma.bookAnalysis.findUniqueOrThrow({
    where: { id: analysis.id },
    include: { sections: true },
  });
  assert.equal(persisted.status, "succeeded");
  assert.equal(persisted.sections.find((s) => s.sectionKey === "plot_structure").aiContent, "# plot_structure\n正确的新任务结果");
});

test("T19 cancel racing with watchdog timeout takeover cancels takeover and prevents second model call", async (t) => {
  const initialRunAt = new Date(Date.now() - 6 * 60 * 1000);
  const { analysis } = await createAnalysisFixture({
    status: "running",
    heartbeatAt: new Date(Date.now() - 5 * 60 * 1000),
    lastRunAt: initialRunAt,
    attemptCount: 0,
    maxAttempts: 1,
    sections: [
      { sectionKey: "overview", status: "running" },
    ],
  });

  let modelCalls = 0;
  const generation = new BookAnalysisGenerationService(
    { getOrBuildSourceNotes: async () => ({ notes: [], segmentCount: 1, cacheHit: true }) },
    {
      generateSection: async () => {
        modelCalls += 1;
        return { markdown: "不应再次生成", structuredData: {}, normalizationWarnings: [], evidence: [] };
      },
    },
    createNoopDocumentChapterService(),
  );

  const blockerGate = createDeferred();
  const blockerStarted = createDeferred();
  const queue = new BookAnalysisTaskQueue({
    getMaxConcurrentTasks: () => 1,
    onRunTask: async (task) => {
      if (task.analysisId === "blocker-t19") {
        blockerStarted.resolve();
        await blockerGate.promise;
        return;
      }
      await generation.runFullAnalysis(task.analysisId, { expectedQueuedRunAt: task.queuedRunAt });
    },
  });

  const originalEnqueue = BookAnalysisTaskQueue.prototype.enqueue;
  const originalRemove = BookAnalysisTaskQueue.prototype.removeAnalysisTasks;
  const removeSpy = t.mock.method(BookAnalysisTaskQueue.prototype, "removeAnalysisTasks", (id, opts) => {
    originalRemove.call(queue, id, opts);
  });

  const watchdog = new BookAnalysisWatchdogService((analysisId, task) => {
    originalEnqueue.call(queue, task ?? { analysisId, kind: "full" }, { replaceActive: true });
  });

  // Hold the worker so watchdog's enqueued takeover stays queued while cancelAnalysis races with it.
  originalEnqueue.call(queue, { analysisId: "blocker-t19", kind: "full" });
  await blockerStarted.promise;

  // Inject watchdog takeover right after cancelAnalysis reads `running` and before its `updateMany` executes.
  const originalUpdateMany = prisma.bookAnalysis.updateMany.bind(prisma.bookAnalysis);
  let watchdogInjected = false;
  prisma.bookAnalysis.updateMany = async (args) => {
    if (!watchdogInjected && args?.where?.id === analysis.id && args?.where?.status === "running" && args?.data?.cancelRequestedAt) {
      watchdogInjected = true;
      await watchdog.recoverTimedOutAnalyses();
    }
    return originalUpdateMany(args);
  };

  try {
    const command = new BookAnalysisCommandService(new BookAnalysisQueryService());
    const detail = await command.cancelAnalysis(analysis.id);
    assert.equal(detail.status, "cancelled");
    blockerGate.resolve();
    await new Promise((resolve) => setTimeout(resolve, 60));
  } finally {
    prisma.bookAnalysis.updateMany = originalUpdateMany;
    removeSpy.mock.restore();
  }

  assert.equal(modelCalls, 0);
  const persisted = await prisma.bookAnalysis.findUniqueOrThrow({ where: { id: analysis.id } });
  assert.equal(persisted.status, "cancelled");
  assert.equal(persisted.cancelRequestedAt, null);
});

test("T20 stale cancel request targeting an older run cannot cancel a newly initiated run", async (t) => {
  const oldRunAt = new Date(Date.now() - 10_000);
  const { analysis } = await createAnalysisFixture({
    status: "running",
    lastRunAt: oldRunAt,
    attemptCount: 0,
    maxAttempts: 1,
    sections: [
      { sectionKey: "overview", status: "succeeded", aiContent: "已有总览", structuredDataJson: '{"oneLinePositioning":"定位"}' },
      { sectionKey: "plot_structure", status: "failed", aiContent: null },
      { sectionKey: "timeline", status: "idle", frozen: true },
      { sectionKey: "character_system", status: "idle", frozen: true },
      { sectionKey: "worldbuilding", status: "idle", frozen: true },
      { sectionKey: "themes", status: "idle", frozen: true },
      { sectionKey: "style_technique", status: "idle", frozen: true },
      { sectionKey: "market_highlights", status: "idle", frozen: true },
    ],
  });

  const enqueueSpy = t.mock.method(BookAnalysisTaskQueue.prototype, "enqueue", () => {});
  const command = new BookAnalysisCommandService(new BookAnalysisQueryService());

  // Right after stale cancel reads Run 1 (`running`, `oldRunAt`), Run 1 finishes as `failed` and user starts Run 2 (`plot_structure`).
  const originalUpdateMany = prisma.bookAnalysis.updateMany.bind(prisma.bookAnalysis);
  let newRunInjected = false;
  prisma.bookAnalysis.updateMany = async (args) => {
    if (!newRunInjected && args?.where?.id === analysis.id && args?.where?.status === "running" && args?.data?.cancelRequestedAt) {
      newRunInjected = true;
      await prisma.bookAnalysis.update({
        where: { id: analysis.id },
        data: { status: "failed", lastRunAt: oldRunAt },
      });
      await command.regenerateSection(analysis.id, "plot_structure");
    }
    return originalUpdateMany(args);
  };

  try {
    await assert.rejects(
      () => command.cancelAnalysis(analysis.id),
      (error) => error.statusCode === 409,
    );
  } finally {
    prisma.bookAnalysis.updateMany = originalUpdateMany;
    enqueueSpy.mock.restore();
  }

  const persisted = await prisma.bookAnalysis.findUniqueOrThrow({ where: { id: analysis.id } });
  assert.equal(persisted.status, "queued");
  assert.equal(persisted.cancelRequestedAt, null);
  assert.ok(persisted.lastRunAt.getTime() > oldRunAt.getTime());
});

test("T21 normal cancellation mid-generation leaves no zombie running sections behind", async () => {
  const { analysis } = await createAnalysisFixture({
    status: "queued",
    sections: [
      { sectionKey: "overview", status: "idle", aiContent: "之前保留的内容" },
    ],
  });

  const startedGate = createDeferred();
  const llmGate = createDeferred();
  const generation = new BookAnalysisGenerationService(
    { getOrBuildSourceNotes: async () => ({ notes: [], segmentCount: 1, cacheHit: true }) },
    {
      generateSection: async () => {
        startedGate.resolve();
        await llmGate.promise;
        return { markdown: "被取消的输出", structuredData: {}, normalizationWarnings: [], evidence: [] };
      },
    },
    createNoopDocumentChapterService(),
  );

  const runPromise = generation.runSingleSection(analysis.id, "overview");
  await startedGate.promise;

  const command = new BookAnalysisCommandService(new BookAnalysisQueryService());
  await command.cancelAnalysis(analysis.id);
  llmGate.resolve();
  await runPromise;

  const persisted = await prisma.bookAnalysis.findUniqueOrThrow({
    where: { id: analysis.id },
    include: { sections: true },
  });
  assert.equal(persisted.status, "cancelled");
  const overview = persisted.sections.find((s) => s.sectionKey === "overview");
  assert.equal(overview.status, "idle");
  assert.equal(overview.aiContent, "之前保留的内容");
});

test("T22 user-initiated regenerateSection resets attemptCount to 0", async (t) => {
  const enqueueSpy = t.mock.method(BookAnalysisTaskQueue.prototype, "enqueue", () => {});
  const { analysis } = await createAnalysisFixture({
    status: "failed",
    attemptCount: 1,
    maxAttempts: 1,
    sections: [
      { sectionKey: "overview", status: "failed" },
    ],
  });

  try {
    const command = new BookAnalysisCommandService(new BookAnalysisQueryService());
    const detail = await command.regenerateSection(analysis.id, "overview");
    assert.equal(detail.attemptCount, 0);
  } finally {
    enqueueSpy.mock.restore();
  }
});

test("T23 watchdog finalizes already-saved single section even when retry attempts are exhausted", async () => {
  const { analysis } = await createAnalysisFixture({
    status: "running",
    heartbeatAt: new Date(Date.now() - 5 * 60 * 1000),
    attemptCount: 1,
    maxAttempts: 1,
    sections: [
      { sectionKey: "overview", status: "succeeded", aiContent: "已有总览", structuredDataJson: '{"oneLinePositioning":"定位"}' },
      { sectionKey: "plot_structure", status: "succeeded", aiContent: "saved-before-timeout" },
      { sectionKey: "timeline", status: "idle", frozen: true },
      { sectionKey: "character_system", status: "idle", frozen: true },
      { sectionKey: "worldbuilding", status: "idle", frozen: true },
      { sectionKey: "themes", status: "idle", frozen: true },
      { sectionKey: "style_technique", status: "idle", frozen: true },
      { sectionKey: "market_highlights", status: "idle", frozen: true },
    ],
  });
  await prisma.bookAnalysis.update({
    where: { id: analysis.id },
    data: { currentItemKey: "section_regen:plot_structure:failed", currentItemLabel: "剧情结构" },
  });

  const requeued = [];
  const watchdog = new BookAnalysisWatchdogService((id) => requeued.push(id));
  await watchdog.recoverTimedOutAnalyses();

  assert.deepEqual(requeued, []);
  const persisted = await prisma.bookAnalysis.findUniqueOrThrow({
    where: { id: analysis.id },
    include: { sections: true },
  });
  assert.equal(persisted.status, "succeeded");
  assert.equal(persisted.progress, 1);
  assert.equal(persisted.lastError, null);
  assert.equal(persisted.sections.find((s) => s.sectionKey === "plot_structure").aiContent, "saved-before-timeout");
});

test("T24 freezing a queued section that still holds readable content restores succeeded status after unfreezing", async (t) => {
  const enqueueSpy = t.mock.method(BookAnalysisTaskQueue.prototype, "enqueue", () => {});
  const { analysis } = await createAnalysisFixture({
    status: "succeeded",
    sections: [
      { sectionKey: "overview", status: "succeeded", aiContent: "已有总览", structuredDataJson: '{"oneLinePositioning":"定位"}' },
      { sectionKey: "plot_structure", status: "succeeded", aiContent: "原有成功剧情" },
      { sectionKey: "timeline", status: "idle", frozen: true },
      { sectionKey: "character_system", status: "idle", frozen: true },
      { sectionKey: "worldbuilding", status: "idle", frozen: true },
      { sectionKey: "themes", status: "idle", frozen: true },
      { sectionKey: "style_technique", status: "idle", frozen: true },
      { sectionKey: "market_highlights", status: "idle", frozen: true },
    ],
  });

  const command = new BookAnalysisCommandService(new BookAnalysisQueryService());
  try {
    await command.regenerateSection(analysis.id, "plot_structure");
    // While queued, plot_structure is `idle` but still has `aiContent: "原有成功剧情"`. Freeze it.
    await command.updateSection(analysis.id, "plot_structure", { frozen: true });

    const frozenRow = await prisma.bookAnalysisSection.findUniqueOrThrow({
      where: { analysisId_sectionKey: { analysisId: analysis.id, sectionKey: "plot_structure" } },
    });
    assert.equal(frozenRow.frozen, true);
    assert.equal(frozenRow.status, "succeeded");
    assert.equal(frozenRow.aiContent, "原有成功剧情");

    // Unfreeze afterwards -> remains `succeeded`, so ordinary resume will not re-run it.
    await command.updateSection(analysis.id, "plot_structure", { frozen: false });
    const unfrozenRow = await prisma.bookAnalysisSection.findUniqueOrThrow({
      where: { analysisId_sectionKey: { analysisId: analysis.id, sectionKey: "plot_structure" } },
    });
    assert.equal(unfrozenRow.frozen, false);
    assert.equal(unfrozenRow.status, "succeeded");
  } finally {
    enqueueSpy.mock.restore();
  }
});

test("T25 freezing the last active section when all sections have readable content finishes as succeeded without false incomplete error", async (t) => {
  const enqueueSpy = t.mock.method(BookAnalysisTaskQueue.prototype, "enqueue", () => {});
  const { analysis } = await createAnalysisFixture({
    status: "succeeded",
    sections: [
      { sectionKey: "overview", status: "succeeded", frozen: true, aiContent: "已冻结总览", structuredDataJson: '{"oneLinePositioning":"定位"}' },
      { sectionKey: "plot_structure", status: "succeeded", frozen: false, aiContent: "已有剧情" },
      { sectionKey: "timeline", status: "idle", frozen: true },
      { sectionKey: "character_system", status: "idle", frozen: true },
      { sectionKey: "worldbuilding", status: "idle", frozen: true },
      { sectionKey: "themes", status: "idle", frozen: true },
      { sectionKey: "style_technique", status: "idle", frozen: true },
      { sectionKey: "market_highlights", status: "idle", frozen: true },
    ],
  });

  const command = new BookAnalysisCommandService(new BookAnalysisQueryService());
  try {
    await command.regenerateSection(analysis.id, "plot_structure");
    await command.updateSection(analysis.id, "plot_structure", { frozen: true });
  } finally {
    enqueueSpy.mock.restore();
  }

  const generation = new BookAnalysisGenerationService(
    { getOrBuildSourceNotes: async () => ({ notes: [], segmentCount: 1, cacheHit: true }) },
    { generateSection: async () => { throw new Error("should not call model when all sections frozen"); } },
    createNoopDocumentChapterService(),
  );

  await generation.runSingleSection(analysis.id, "plot_structure");

  const persisted = await prisma.bookAnalysis.findUniqueOrThrow({ where: { id: analysis.id } });
  assert.equal(persisted.status, "succeeded");
  assert.equal(persisted.progress, 1);
  assert.equal(persisted.lastError, null);
});

test("T26 stale cancel abort signal after DB commit does not abort a newly started task B", async (t) => {
  const { analysis } = await createAnalysisFixture({
    status: "queued",
    sections: [
      { sectionKey: "overview", status: "succeeded", aiContent: "已有总览", structuredDataJson: '{"oneLinePositioning":"定位"}' },
      { sectionKey: "plot_structure", status: "idle", frozen: false },
      { sectionKey: "timeline", status: "idle", frozen: true },
      { sectionKey: "character_system", status: "idle", frozen: true },
      { sectionKey: "worldbuilding", status: "idle", frozen: true },
      { sectionKey: "themes", status: "idle", frozen: true },
      { sectionKey: "style_technique", status: "idle", frozen: true },
      { sectionKey: "market_highlights", status: "idle", frozen: true },
    ],
  });
  const oldQueuedRunAt = new Date(Date.now() - 10_000);
  await prisma.bookAnalysis.update({
    where: { id: analysis.id },
    data: { lastRunAt: oldQueuedRunAt },
  });

  const taskBStarted = createDeferred();
  const taskBLlmGate = createDeferred();
  let taskBSignal = null;

  const generation = new BookAnalysisGenerationService(
    { getOrBuildSourceNotes: async () => ({ notes: [], segmentCount: 1, cacheHit: true }) },
    {
      generateSection: async () => {
        taskBSignal = analysisSignal();
        taskBStarted.resolve();
        await taskBLlmGate.promise;
        return {
          markdown: "# 剧情结构\n\n新任务 B 正常完成",
          structuredData: {},
          normalizationWarnings: [],
          evidence: [],
        };
      },
    },
    createNoopDocumentChapterService(),
  );

  const realQueue = new BookAnalysisTaskQueue({
    getMaxConcurrentTasks: () => 1,
    onRunTask: async (task) => {
      if (task.kind === "section") {
        await generation.runSingleSection(task.analysisId, task.sectionKey, {
          previousStatus: task.previousStatus,
          recovery: task.recovery,
          expectedQueuedRunAt: task.queuedRunAt,
        });
      }
    },
  });

  const originalEnqueue = BookAnalysisTaskQueue.prototype.enqueue;
  const enqueueSpy = t.mock.method(BookAnalysisTaskQueue.prototype, "enqueue", (task, options) => {
    originalEnqueue.call(realQueue, task, options);
  });
  const originalRemove = BookAnalysisTaskQueue.prototype.removeAnalysisTasks;
  const removeSpy = t.mock.method(BookAnalysisTaskQueue.prototype, "removeAnalysisTasks", (id, options) => {
    originalRemove.call(realQueue, id, options);
  });

  const command = new BookAnalysisCommandService(new BookAnalysisQueryService());
  const originalTransaction = prisma.$transaction.bind(prisma);
  let interceptedCancelTx = false;
  prisma.$transaction = async (...args) => {
    const result = await originalTransaction(...args);
    if (!interceptedCancelTx) {
      interceptedCancelTx = true;
      // Right after old cancel committed `status: cancelled`, user starts new task B before
      // old cancel executes `removeAnalysisTasks` and `abortAnalysis`.
      await command.regenerateSection(analysis.id, "plot_structure");
      await taskBStarted.promise;
      assert.equal(taskBSignal?.aborted, false);
    }
    return result;
  };

  try {
    await command.cancelAnalysis(analysis.id);

    // Old cancel has now finished calling removeAnalysisTasks + abortAnalysis; task B must remain untouched.
    assert.equal(taskBSignal?.aborted, false);

    taskBLlmGate.resolve();
    // Wait for realQueue worker to settle task B.
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      const current = await prisma.bookAnalysis.findUniqueOrThrow({ where: { id: analysis.id } });
      if (current.status !== "running" && current.status !== "queued") {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }

    const persisted = await prisma.bookAnalysis.findUniqueOrThrow({
      where: { id: analysis.id },
      include: { sections: true },
    });
    assert.equal(persisted.status, "succeeded");
    assert.equal(persisted.sections.find((s) => s.sectionKey === "plot_structure").aiContent, "# 剧情结构\n\n新任务 B 正常完成");
  } finally {
    prisma.$transaction = originalTransaction;
    enqueueSpy.mock.restore();
    removeSpy.mock.restore();
  }
});

test("T27 delayed watchdog superseded abort does not affect a newer execution generation", async () => {
  const oldRunAt = new Date(Date.now() - 5 * 60 * 1000);
  const { analysis } = await createAnalysisFixture({
    status: "running",
    heartbeatAt: new Date(Date.now() - 5 * 60 * 1000),
    attemptCount: 0,
    maxAttempts: 1,
    sections: [
      { sectionKey: "overview", status: "succeeded", aiContent: "已有总览", structuredDataJson: '{"oneLinePositioning":"定位"}' },
      { sectionKey: "plot_structure", status: "running", frozen: false },
      { sectionKey: "timeline", status: "idle", frozen: true },
      { sectionKey: "character_system", status: "idle", frozen: true },
      { sectionKey: "worldbuilding", status: "idle", frozen: true },
      { sectionKey: "themes", status: "idle", frozen: true },
      { sectionKey: "style_technique", status: "idle", frozen: true },
      { sectionKey: "market_highlights", status: "idle", frozen: true },
    ],
  });
  await prisma.bookAnalysis.update({
    where: { id: analysis.id },
    data: {
      lastRunAt: oldRunAt,
      currentItemKey: "section_regen:plot_structure:succeeded",
      currentItemLabel: "剧情结构",
    },
  });

  const newerRunStarted = createDeferred();
  const newerRunLlmGate = createDeferred();
  let newerRunSignal = null;
  let newerRunPromise = null;

  const generation = new BookAnalysisGenerationService(
    { getOrBuildSourceNotes: async () => ({ notes: [], segmentCount: 1, cacheHit: true }) },
    {
      generateSection: async () => {
        newerRunSignal = analysisSignal();
        newerRunStarted.resolve();
        await newerRunLlmGate.promise;
        return {
          markdown: "# 剧情结构\n\n新代次恢复成功",
          structuredData: {},
          normalizationWarnings: [],
          evidence: [],
        };
      },
    },
    createNoopDocumentChapterService(),
  );

  const originalTransaction = prisma.$transaction.bind(prisma);
  let interceptedWatchdogTx = false;
  prisma.$transaction = async (...args) => {
    const result = await originalTransaction(...args);
    if (!interceptedWatchdogTx && result === true) {
      interceptedWatchdogTx = true;
      // Right after watchdog committed requeue (`status: queued`, `lastRunAt: invalidatedRunAt`),
      // a newer execution generation claims and starts before watchdog invokes `abortAnalysis`.
      const requeuedRow = await prisma.bookAnalysis.findUniqueOrThrow({ where: { id: analysis.id } });
      newerRunPromise = generation.runSingleSection(analysis.id, "plot_structure", {
        previousStatus: "succeeded",
        recovery: true,
        expectedQueuedRunAt: requeuedRow.lastRunAt,
      });
      await newerRunStarted.promise;
      assert.equal(newerRunSignal?.aborted, false);
    }
    return result;
  };

  try {
    const watchdog = new BookAnalysisWatchdogService(() => {});
    await watchdog.recoverTimedOutAnalyses();

    // Watchdog has now called abortAnalysis(row.id, "superseded", { expectedRunAt: oldRunAt }).
    // The newer generation must NOT be aborted.
    assert.equal(newerRunSignal?.aborted, false);

    newerRunLlmGate.resolve();
    await newerRunPromise;

    const persisted = await prisma.bookAnalysis.findUniqueOrThrow({
      where: { id: analysis.id },
      include: { sections: true },
    });
    assert.equal(persisted.status, "succeeded");
    assert.equal(persisted.sections.find((s) => s.sectionKey === "plot_structure").aiContent, "# 剧情结构\n\n新代次恢复成功");
  } finally {
    prisma.$transaction = originalTransaction;
  }
});

test("T28 freezing the last empty running section during runFullAnalysis settles as draft instead of fake succeeded", async () => {
  const { analysis } = await createAnalysisFixture({
    status: "queued",
    sections: [
      { sectionKey: "overview", status: "idle", frozen: false },
      { sectionKey: "plot_structure", status: "idle", frozen: true },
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
        // User freezes the only empty running section before model output returns.
        await command.updateSection(analysis.id, "overview", { frozen: true });
        return {
          markdown: "# 拆书总览\n\n不应覆盖已冻结小节",
          structuredData: { oneLinePositioning: "定位" },
          normalizationWarnings: [],
          evidence: [],
        };
      },
    },
    createNoopDocumentChapterService(),
  );

  await generation.runFullAnalysis(analysis.id);

  const persisted = await prisma.bookAnalysis.findUniqueOrThrow({
    where: { id: analysis.id },
    include: { sections: true },
  });
  assert.equal(persisted.status, "draft");
  assert.equal(persisted.progress, 0);
  assert.equal(persisted.lastError, null);
  const overview = persisted.sections.find((s) => s.sectionKey === "overview");
  assert.equal(overview.frozen, true);
  assert.equal(overview.status, "idle");
  assert.equal(overview.aiContent, null);
});

test("T29 unfreezing an empty section during runFullAnalysis finalizes with actual partial completion instead of fake 100% succeeded", async () => {
  const { analysis } = await createAnalysisFixture({
    status: "queued",
    sections: [
      { sectionKey: "overview", status: "idle", frozen: false },
      { sectionKey: "plot_structure", status: "idle", frozen: true },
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
        // User unfreezes another empty section while overview is generating.
        await command.updateSection(analysis.id, "plot_structure", { frozen: false });
        return {
          markdown: "# 拆书总览\n\n总览已完成",
          structuredData: { oneLinePositioning: "定位" },
          normalizationWarnings: [],
          evidence: [],
        };
      },
    },
    createNoopDocumentChapterService(),
  );

  await generation.runFullAnalysis(analysis.id);

  const persisted = await prisma.bookAnalysis.findUniqueOrThrow({
    where: { id: analysis.id },
    include: { sections: true },
  });
  assert.equal(persisted.status, "failed");
  assert.equal(persisted.progress, 0.5);
  assert.match(persisted.lastError ?? "", /未完成小节/);
  assert.equal(persisted.sections.find((s) => s.sectionKey === "overview").status, "succeeded");
  const plot = persisted.sections.find((s) => s.sectionKey === "plot_structure");
  assert.equal(plot.frozen, false);
  assert.equal(plot.status, "idle");
});

function generationWithWriter(generateSection) {
  return new BookAnalysisGenerationService(
    { getOrBuildSourceNotes: async () => ({ notes: [], segmentCount: 1, cacheHit: true }) },
    { generateSection },
    createNoopDocumentChapterService(),
  );
}

for (const [name, single, freeze] of [
  ["T30 full analysis ignores a late error for a frozen section", false, true],
  ["T31 single regeneration keeps the saved text when frozen before a late error", true, true],
  ["T31 active section failures still expose the original model error", true, false],
]) {
  test(name, async () => {
    const { analysis } = await createAnalysisFixture({
      status: "queued",
      sections: SECTION_KEYS.map((sectionKey) => ({
        sectionKey,
        status: sectionKey === "plot_structure" ? "idle" : "succeeded",
        aiContent: "已保存的内容",
      })),
    });
    const command = new BookAnalysisCommandService(new BookAnalysisQueryService());
    const calls = [];
    const runner = generationWithWriter(async (key) => {
      calls.push(key);
      if (freeze) await command.updateSection(analysis.id, key, { frozen: true });
      throw new Error("测试模型请求失败");
    });
    if (single) await runner.runSingleSection(analysis.id, "plot_structure");
    else await runner.runFullAnalysis(analysis.id);

    const detail = await new BookAnalysisQueryService().getAnalysisById(analysis.id);
    const plot = detail.sections.find((section) => section.sectionKey === "plot_structure");
    assert.deepEqual(calls, ["plot_structure"]);
    assert.equal(plot.aiContent, "已保存的内容");
    assert.equal(plot.frozen, freeze);
    assert.equal(plot.status, freeze ? "succeeded" : "failed");
    assert.equal(detail.status, freeze ? "succeeded" : "failed");
    if (freeze) {
      assert.equal(detail.progress, 1);
      assert.equal(detail.lastError, null);
    } else {
      assert.match(detail.lastError, /测试模型请求失败/);
    }
  });
}

for (const single of [false, true]) {
  test("T32 unfreezing at the final snapshot keeps the latest progress (" + (single ? "single" : "full") + ")", async (t) => {
    const { analysis } = await createAnalysisFixture({
      status: "queued",
      sections: SECTION_KEYS.map((sectionKey) => ({
        sectionKey,
        status: "idle",
        frozen: sectionKey !== "overview",
      })),
    });
    const query = new BookAnalysisQueryService();
    const command = new BookAnalysisCommandService(query);
    const status = require("../dist/services/bookAnalysis/shared/bookAnalysis.status.js");
    const compute = status.computeBookAnalysisCompletionState;
    let edit;
    // Start the competing edit after the final read. Never await it inside the writer's transaction.
    t.mock.method(status, "computeBookAnalysisCompletionState", (...args) => {
      const completion = compute(...args);
      if (!edit && completion.status === "succeeded") {
        edit = command.updateSection(analysis.id, "plot_structure", { frozen: false });
      }
      return completion;
    });
    const runner = generationWithWriter(async () => ({
      markdown: "总览结果", structuredData: {}, normalizationWarnings: [], evidence: [],
    }));
    if (single) await runner.runSingleSection(analysis.id, "overview");
    else await runner.runFullAnalysis(analysis.id);
    assert.ok(edit);
    await edit;
    const detail = await query.getAnalysisById(analysis.id);
    assert.equal(detail.sections.find((item) => item.sectionKey === "plot_structure").frozen, false);
    assert.equal(detail.status, "failed");
    assert.equal(detail.progress, 0.5);
    assert.match(detail.lastError, /未完成小节/);
  });
}

test("T33 single failure is excluded when the user freezes after the section write", async (t) => {
  const { analysis } = await createAnalysisFixture({
    status: "queued",
    sections: SECTION_KEYS.map((sectionKey) => ({
      sectionKey,
      status: sectionKey === "plot_structure" ? "idle" : "succeeded",
      aiContent: "已保留的内容",
    })),
  });
  const lifecycle = require("../dist/services/bookAnalysis/generation/lifecycle.js");
  const writeSection = lifecycle.writeOwnedSectionUpdate;
  const command = new BookAnalysisCommandService(new BookAnalysisQueryService());
  t.mock.method(lifecycle, "writeOwnedSectionUpdate", async (...args) => {
    const result = await writeSection(...args);
    if (args[2].status === "failed") {
      await command.updateSection(analysis.id, "plot_structure", { frozen: true });
    }
    return result;
  });
  const runner = generationWithWriter(async () => { throw new Error("小节失败"); });
  await runner.runSingleSection(analysis.id, "plot_structure");
  const detail = await new BookAnalysisQueryService().getAnalysisById(analysis.id);
  assert.equal(detail.sections.find((item) => item.sectionKey === "plot_structure").frozen, true);
  assert.equal(detail.status, "succeeded");
  assert.equal(detail.progress, 1);
  assert.equal(detail.lastError, null);
});

test("T34 freezing a section after watchdog exhaustion preserves the timeout diagnosis", async () => {
  const { analysis } = await createAnalysisFixture({
    status: "running", heartbeatAt: new Date(0), attemptCount: 1, maxAttempts: 1,
    sections: SECTION_KEYS.map((sectionKey) => ({
      sectionKey,
      status: sectionKey === "plot_structure" ? "running" : "succeeded",
      aiContent: "已保留的内容",
    })),
  });
  await new BookAnalysisWatchdogService(() => assert.fail("unexpected retry")).recoverTimedOutAnalyses();
  const command = new BookAnalysisCommandService(new BookAnalysisQueryService());
  const detail = await command.updateSection(analysis.id, "plot_structure", { frozen: true });
  assert.equal(detail.status, "failed");
  assert.equal(detail.lastError, "任务心跳超时");
});
