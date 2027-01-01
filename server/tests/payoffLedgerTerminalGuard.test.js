const assert = require("node:assert/strict");
const test = require("node:test");

const {
  preserveTerminalPaidOffStatus,
} = require("../dist/services/payoff/payoffLedgerShared.js");
const {
  writePayoff,
  createFullPayoffConsumer,
} = require("../dist/modules/production/infrastructure/storyState/persistence/payoff.js");
const {
  hashProductionContent,
} = require("../dist/modules/production/application/index.js");
const {
  ChapterArtifactDeltaService,
} = require("../dist/services/novel/runtime/ChapterArtifactDeltaService.js");
const { prisma } = require("../dist/db/prisma.js");
const {
  chapterAcceptanceModelSchema,
  chapterAcceptanceAssessmentSchema,
  chapterAcceptanceAssessmentPrompt,
} = require("../dist/prompting/prompts/novel/chapterAcceptance.prompts.js");

test("preserveTerminalPaidOffStatus blocks regression from paid_off to non-terminal statuses", () => {
  const previous = {
    currentStatus: "paid_off",
    targetStartChapterOrder: 3,
    targetEndChapterOrder: 5,
    statusReason: "第 5 章已完整兑现。",
  };

  for (const regressedStatus of ["pending_payoff", "hinted", "setup", "overdue", "failed"]) {
    const guarded = preserveTerminalPaidOffStatus({
      currentStatus: regressedStatus,
      targetStartChapterOrder: 6,
      targetEndChapterOrder: 9,
      statusReason: "模型误判为待兑现",
      riskSignals: [],
    }, previous);

    assert.equal(guarded.currentStatus, "paid_off");
    assert.equal(guarded.targetStartChapterOrder, 3);
    assert.equal(guarded.targetEndChapterOrder, 5);
    assert.equal(guarded.statusReason, "第 5 章已完整兑现。");
    assert.ok(
      guarded.riskSignals.some((signal) => signal.code === "paid_off_regression_blocked"),
      `expected paid_off_regression_blocked signal when regressing to ${regressedStatus}`,
    );
  }
});

test("preserveTerminalPaidOffStatus leaves non-paid_off transitions untouched", () => {
  const next = preserveTerminalPaidOffStatus({
    currentStatus: "paid_off",
    targetStartChapterOrder: 3,
    targetEndChapterOrder: 5,
    statusReason: "本章兑现",
    riskSignals: [],
  }, {
    currentStatus: "pending_payoff",
    targetStartChapterOrder: 3,
    targetEndChapterOrder: 5,
    statusReason: "此前待兑现",
  });

  assert.equal(next.currentStatus, "paid_off");
  assert.equal(next.riskSignals.length, 0);
});

test("writePayoff preserves paid_off status and payoffChapterId when a later chapter delta tries to regress it", async () => {
  const upserts = [];
  const existingRow = {
    id: "payoff-1",
    novelId: "novel-1",
    ledgerKey: "key-1",
    title: "玉佩真相",
    summary: "已兑现的旧摘要",
    scopeType: "book",
    currentStatus: "paid_off",
    targetStartChapterOrder: 2,
    targetEndChapterOrder: 4,
    firstSeenChapterOrder: 1,
    lastTouchedChapterOrder: 4,
    lastTouchedChapterId: "ch-4",
    setupChapterId: "ch-1",
    payoffChapterId: "ch-4",
    lastSnapshotId: "snap-4",
    sourceRefsJson: "[]",
    evidenceJson: "[]",
    riskSignalsJson: "[]",
    statusReason: "第 4 章已揭晓玉佩来源。",
    confidence: 0.9,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-04T00:00:00Z"),
  };

  const tx = {
    chapter: {
      findMany: async () => [
        { id: "ch-1", order: 1, title: "第一章" },
        { id: "ch-4", order: 4, title: "第四章" },
        { id: "ch-6", order: 6, title: "第六章" },
      ],
    },
    bookContract: {
      findUnique: async () => null,
    },
    payoffLedgerItem: {
      findUnique: async () => existingRow,
      upsert: async (args) => {
        upserts.push(args);
        return args;
      },
    },
  };

  await writePayoff({
    tx,
    context: {
      run: {
        progress: {
          unit: { novelId: "novel-1", chapterId: "ch-6", order: 6 },
        },
      },
    },
    output: {
      syncPlan: { payoffLedger: "delta" },
      payoffDeltas: [
        {
          ledgerKey: "key-1",
          title: "玉佩真相",
          summary: "第 6 章再次提到玉佩",
          scopeType: "book",
          currentStatus: "pending_payoff",
          targetStartChapterOrder: 6,
          targetEndChapterOrder: 8,
          firstSeenChapterOrder: 1,
          lastTouchedChapterOrder: 6,
          setupChapterId: null,
          setupChapterOrder: null,
          payoffChapterId: null,
          payoffChapterOrder: null,
          sourceRefs: [],
          evidence: [],
          riskSignals: [],
          statusReason: "误回退为待兑现",
          confidence: 0.7,
        },
      ],
    },
    previous: {},
  });

  assert.equal(upserts.length, 1);
  const written = upserts[0].update;
  assert.equal(written.currentStatus, "paid_off");
  assert.equal(written.payoffChapterId, "ch-4");
  assert.equal(written.targetStartChapterOrder, 2);
  assert.equal(written.targetEndChapterOrder, 4);
  const riskSignals = JSON.parse(written.riskSignalsJson);
  assert.ok(riskSignals.some((signal) => signal.code === "paid_off_regression_blocked"));
});

test("createFullPayoffConsumer preserves paid_off status and payoffChapterId during full reconcile (#765)", async () => {
  const upserts = [];
  const existingRow = {
    id: "payoff-full-1",
    novelId: "novel-1",
    ledgerKey: "key-full-1",
    title: "暗账线索",
    summary: "第 4 章已兑现",
    scopeType: "book",
    currentStatus: "paid_off",
    targetStartChapterOrder: 2,
    targetEndChapterOrder: 4,
    firstSeenChapterOrder: 1,
    lastTouchedChapterOrder: 4,
    lastTouchedChapterId: "ch-4",
    setupChapterId: "ch-1",
    payoffChapterId: "ch-4",
    lastSnapshotId: "snap-4",
    sourceRefsJson: "[]",
    evidenceJson: "[]",
    riskSignalsJson: "[]",
    statusReason: "第 4 章已兑现暗账。",
    confidence: 0.92,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-04T00:00:00Z"),
  };
  const tx = {
    bookContract: { findUnique: async () => null },
    payoffLedgerItem: {
      findMany: async () => [existingRow],
      upsert: async (args) => { upserts.push(args); return args; },
      update: async () => undefined,
    },
    chapter: {
      findMany: async () => [
        { id: "ch-1", order: 1 },
        { id: "ch-4", order: 4 },
        { id: "ch-6", order: 6 },
      ],
    },
    openConflict: {
      updateMany: async () => ({ count: 0 }),
      create: async () => undefined,
    },
  };
  const consumer = createFullPayoffConsumer({
    checkpoints: { applyConsumer: async (_claim, fn) => fn(tx) },
  });

  const content = "第六章正文内容";
  const contentHash = hashProductionContent(content);
  const identity = {
    kind: "consumer",
    step: "payoff_full_commit",
    stepKey: "step-key-1",
    runId: "run-1",
    ownerKey: "owner-1",
    novelId: "novel-1",
    chapterId: "ch-6",
    contentHash,
    unitRequestKey: "req-1",
    executionToken: "tok-1",
  };
  await consumer.apply({
    stepKey: "step-key-1",
    claim: { identity },
    context: {
      run: { id: "run-1", ownerKey: "owner-1", progress: { unit: { novelId: "novel-1", chapterId: "ch-6", order: 6 } } },
      content,
      contentHash,
      requestKey: "req-1",
      executionToken: "tok-1",
    },
    previous: {},
    output: {
      items: [{
        ledgerKey: "key-full-1",
        title: "暗账线索",
        summary: "第 6 章回顾旧暗账",
        scopeType: "book",
        currentStatus: "pending_payoff",
        targetStartChapterOrder: 6,
        targetEndChapterOrder: 9,
        firstSeenChapterOrder: 1,
        lastTouchedChapterOrder: 6,
        setupChapterId: null,
        setupChapterOrder: 1,
        payoffChapterId: null,
        payoffChapterOrder: null,
        sourceRefs: [],
        evidence: [],
        riskSignals: [],
        statusReason: "全量对账误回退",
        confidence: 0.7,
      }],
    },
  });

  assert.equal(upserts.length, 1);
  assert.equal(upserts[0].update.currentStatus, "paid_off");
  assert.equal(upserts[0].update.payoffChapterId, "ch-4");
  assert.equal(upserts[0].update.targetStartChapterOrder, 2);
  assert.equal(upserts[0].update.targetEndChapterOrder, 4);
  const riskSignals = JSON.parse(upserts[0].update.riskSignalsJson);
  assert.ok(riskSignals.some((signal) => signal.code === "paid_off_regression_blocked"));
});

test("ChapterArtifactDeltaService.applyPayoffDeltas preserves paid_off status and payoffChapterId (#765)", async (t) => {
  const upserts = [];
  const existingRow = {
    id: "payoff-delta-1",
    novelId: "novel-1",
    ledgerKey: "key-delta-1",
    title: "钥匙归属",
    summary: "已兑现",
    scopeType: "book",
    currentStatus: "paid_off",
    targetStartChapterOrder: 1,
    targetEndChapterOrder: 3,
    firstSeenChapterOrder: 1,
    lastTouchedChapterOrder: 3,
    lastTouchedChapterId: "ch-3",
    setupChapterId: "ch-1",
    payoffChapterId: "ch-3",
    lastSnapshotId: "snap-3",
    sourceRefsJson: "[]",
    evidenceJson: "[]",
    riskSignalsJson: "[]",
    statusReason: "第 3 章完成交接。",
    confidence: 0.9,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-03T00:00:00Z"),
  };
  const tx = {
    chapter: {
      findUnique: async () => ({ content: "chapter-5-prose" }),
      findFirst: async () => ({ content: "chapter-5-prose" }),
    },
    bookContract: { findUnique: async () => null },
    payoffLedgerItem: {
      findUnique: async () => existingRow,
      upsert: async (args) => { upserts.push(args); return args; },
    },
  };
  const origTransaction = prisma.$transaction;
  prisma.$transaction = async (fn) => fn(tx);
  t.after(() => { prisma.$transaction = origTransaction; });

  const service = new ChapterArtifactDeltaService();
  await service.applyPayoffDeltas({
    novelId: "novel-1",
    chapterId: "ch-5",
    chapterOrder: 5,
    chapterTitle: "第五章",
    chapters: [
      { id: "ch-1", order: 1, title: "第一章" },
      { id: "ch-3", order: 3, title: "第三章" },
      { id: "ch-5", order: 5, title: "第五章" },
    ],
    stateSnapshotId: "snap-5",
    expectedChapterContent: "chapter-5-prose",
    output: {
      payoffDeltas: [{
        ledgerKey: "key-delta-1",
        title: "钥匙归属",
        summary: "第五章回忆钥匙",
        scopeType: "book",
        currentStatus: "pending_payoff",
        targetStartChapterOrder: 5,
        targetEndChapterOrder: 7,
        firstSeenChapterOrder: 1,
        lastTouchedChapterOrder: 5,
        setupChapterId: null,
        setupChapterOrder: 1,
        payoffChapterId: null,
        payoffChapterOrder: null,
        sourceRefs: [],
        evidence: [],
        riskSignals: [],
        statusReason: "误回退",
        confidence: 0.7,
      }],
    },
  });

  assert.equal(upserts.length, 1);
  assert.equal(upserts[0].update.currentStatus, "paid_off");
  assert.equal(upserts[0].update.payoffChapterId, "ch-3");
  assert.equal(upserts[0].update.targetStartChapterOrder, 1);
  assert.equal(upserts[0].update.targetEndChapterOrder, 3);
  const riskSignals = JSON.parse(upserts[0].update.riskSignalsJson);
  assert.ok(riskSignals.some((signal) => signal.code === "paid_off_regression_blocked"));
});

test("chapterAcceptanceModelSchema drops dead requiresFullPayoffReconcile while assessment schema remains backwards compatible", () => {
  const basePayload = {
    status: "accepted",
    score: {
      coherence: 85,
      repetition: 85,
      pacing: 85,
      voice: 85,
      engagement: 85,
      overall: 85,
    },
    summary: "本章逻辑完整。",
    blockingIssues: [],
    repairDirectives: [],
    missingObligations: [],
    repairability: "none",
    decisionReason: "正文质量满足当前章节要求。",
    riskTags: [],
    assetSyncRecommendation: {
      priority: "normal",
      reason: "正常增量同步即可。",
    },
    continuePolicy: "continue",
    styleReview: null,
  };

  const modelParsed = chapterAcceptanceModelSchema.parse(basePayload);
  assert.equal("requiresFullPayoffReconcile" in modelParsed.assetSyncRecommendation, false);

  const legacyParsed = chapterAcceptanceAssessmentSchema.parse({
    ...basePayload,
    assetSyncRecommendation: {
      ...basePayload.assetSyncRecommendation,
      requiresFullPayoffReconcile: true,
    },
  });
  assert.equal(legacyParsed.assetSyncRecommendation.requiresFullPayoffReconcile, true);

  const rendered = chapterAcceptanceAssessmentPrompt.render(
    {
      novelTitle: "测试书",
      chapterOrder: 1,
      chapterTitle: "第一章",
      content: "正文",
      styleReviewEnabled: false,
    },
    { blocks: [], selectedBlockIds: [], droppedBlockIds: [], summarizedBlockIds: [], estimatedInputTokens: 0 },
  );
  const promptText = rendered.map((message) => String(message.content)).join("\n");
  assert.equal(promptText.includes("requiresFullPayoffReconcile"), false);
});
