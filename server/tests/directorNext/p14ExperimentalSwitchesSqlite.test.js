require("../../scripts/testing/sqlite-preload.cjs");
const assert = require("node:assert/strict");
const test = require("node:test");
const express = require("express");
const { once } = require("node:events");
const { prisma } = require("../../dist/db/prisma.js");
const promptRunner = require("../../dist/prompting/core/promptRunner.js");
const { mountDirectorNext } = require("../../dist/modules/director/http");
const { errorHandler } = require("../../dist/middleware/errorHandler");
const { FactsLoader } = require("../../dist/modules/director/application/factsLoader.js");
const { project } = require("../../dist/modules/director/domain/projection.js");
const { directorProductionPlan } = require("../../dist/modules/director/steps/planDefinition.js");
const { createLongChapterProfile } = require("../../dist/modules/production/profiles/longChapter.js");
const {
  resolveAdaptiveWindowForBatch,
  applyAdaptiveDecisionToProfile,
  buildAdaptiveDistantProseQueriesMap,
  buildAdaptiveModelCallCapMap,
  resolveCharacterAgencyTriggerPoint,
  runCharacterAgencyDraftForBatch,
} = require("../../dist/app/director/productionKernel/experimental/index.js");
const {
  createKernelChapterBudget,
  createKernelChapterBatchHandler,
  productionBatchOwnerKey,
  readKernelPausedChapterBudget,
} = require("../../dist/app/director/productionKernel/index.js");
const {
  BLOCKED,
  kernelBudgetMode,
} = require("../../dist/app/director/productionKernel/execution/budgetReader.js");

function makeEventLogMemory() {
  const events = [];
  return {
    events,
    async list() {
      return events.map((event, index) => ({
        seq: index + 1,
        type: event.type,
        payload: event.payload,
        createdAt: new Date("2026-12-26T00:00:00.000Z"),
      }));
    },
    async append(input) {
      events.push({ type: input.type, payload: input.payload });
      return {
        seq: events.length,
        type: input.type,
        payload: input.payload,
        createdAt: new Date("2026-12-26T00:00:00.000Z"),
      };
    },
  };
}

function makeStepContext(novelId, experimental, range = { from: 1, to: 3 }) {
  return {
    runId: `run-${novelId}`,
    contract: {
      runId: `run-${novelId}`,
      novelId,
      driver: "auto",
      planVersion: directorProductionPlan.version,
      scope: `chapters:${range.from}-${range.to}`,
      stepIdsInScope: null,
      chapterRange: range,
      executionEpoch: 1,
      issuePolicy: { mode: "completion_first", version: "director-next-policy-v1" },
      modelConfig: { route: "deepseek", model: "deepseek-chat", version: "v1" },
      tokenBudget: null,
      rejectionBudget: 3,
      launchInput: {
        storyInput: "测试故事",
        estimatedChapterCount: 30,
        worldMode: "skip",
        targetMode: "opening",
        provider: "deepseek",
        model: "deepseek-chat",
        chapterTokenLimit: 50_000,
        executionRange: range,
        ...(experimental !== undefined ? { experimental } : {}),
      },
    },
    control: { version: 1, status: "running", pause: null, gate: null, cursorStepId: "chapter_batch", failureReason: null },
    step: directorProductionPlan.steps.find((s) => s.id === "chapter_batch"),
  };
}

async function cleanupNovel(novelId) {
  const runId = `run-${novelId}`;
  await prisma.chapterArtifactSyncCheckpoint.deleteMany({ where: { novelId } });
  await prisma.productionUnitRun.deleteMany({ where: { novelId } });
  await prisma.directorNextEvent.deleteMany({ where: { runId } });
  await prisma.directorNextRunControl.deleteMany({ where: { runId } });
  await prisma.directorNextRun.deleteMany({ where: { id: runId } });
  await prisma.characterRelation.deleteMany({ where: { novelId } });
  await prisma.characterMindSnapshot.deleteMany({ where: { novelId } });
  await prisma.character.deleteMany({ where: { novelId } });
  await prisma.chapterSummary.deleteMany({ where: { novelId } });
  await prisma.chapter.deleteMany({ where: { novelId } });
  await prisma.novelSnapshot.deleteMany({ where: { novelId } });
  await prisma.novel.deleteMany({ where: { id: novelId } });
}

test("P1-4 HTTP open_run accepts opt-in experimental switches and rejects unknown keys", async () => {
  const received = [];
  const app = express();
  app.use(express.json());
  mountDirectorNext(app, {
    commandService: { execute: async (cmd) => { received.push(cmd); return { runId: "r1", controlVersion: 0 }; } },
    projectionService: { get: async () => ({}) },
    runRepository: { findActiveRunIdByNovel: async () => null, listRunIds: async () => [] },
    eventLog: { list: async () => [] },
  });
  app.use(errorHandler);
  const server = app.listen(0);
  await once(server, "listening");
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const post = (body) => fetch(`${base}/api/director-next/commands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const baseCmd = {
      type: "open_run",
      novelId: "book-p14",
      driver: "auto",
      stepIdsInScope: null,
      idempotencyKey: "k-1",
      launchInput: {
        storyInput: "故事方向",
        estimatedChapterCount: 20,
        worldMode: "skip",
        targetMode: "opening",
        provider: "deepseek",
        model: "deepseek-chat",
      },
    };
    // Default omitted works identically
    assert.equal((await post(baseCmd)).status, 202);
    assert.equal(received[0].launchInput.experimental, undefined);
    // Valid experimental options accepted
    assert.equal((await post({
      ...baseCmd,
      idempotencyKey: "k-2",
      launchInput: {
        ...baseCmd.launchInput,
        experimental: { adaptiveWindowStrategy: true, characterAgencyDraft: true, characterAgencyRounds: 2 },
      },
    })).status, 202);
    assert.deepEqual(received[1].launchInput.experimental, {
      adaptiveWindowStrategy: true,
      characterAgencyDraft: true,
      characterAgencyRounds: 2,
    });
    // Strict schema rejects unknown keys or invalid rounds
    assert.equal((await post({
      ...baseCmd,
      idempotencyKey: "k-3",
      launchInput: {
        ...baseCmd.launchInput,
        experimental: { adaptiveWindowStrategy: true, extraHack: true },
      },
    })).status, 400);
    assert.equal((await post({
      ...baseCmd,
      idempotencyKey: "k-4",
      launchInput: {
        ...baseCmd.launchInput,
        experimental: { characterAgencyRounds: 3 },
      },
    })).status, 400);
  } finally {
    server.close();
    await once(server, "close");
  }
});

test("P1-4 switches OFF keep zero LLM calls, zero events, and identical ProductionProfile", async () => {
  const eventLog = makeEventLogMemory();
  let llmCalls = 0;
  const offContext = makeStepContext("p14-off");
  const falseContext = makeStepContext("p14-false", { adaptiveWindowStrategy: false, characterAgencyDraft: false });

  for (const ctx of [offContext, falseContext]) {
    const adaptive = await resolveAdaptiveWindowForBatch({
      db: prisma,
      context: ctx,
      modelPolicy: { provider: "deepseek", model: "deepseek-chat" },
      eventLog,
      planWindow: async () => { llmCalls += 1; throw new Error("must not be called"); },
    });
    const agency = await runCharacterAgencyDraftForBatch({
      db: prisma,
      context: ctx,
      modelPolicy: { provider: "deepseek", model: "deepseek-chat" },
      eventLog,
      simulateDraft: async () => { llmCalls += 1; throw new Error("must not be called"); },
    });
    assert.equal(adaptive, null);
    assert.equal(agency, null);
  }
  assert.equal(llmCalls, 0);
  assert.equal(eventLog.events.length, 0);

  // Projection omits experimentalTelemetry when no experimental events exist
  const factsLoader = new FactsLoader({
    runRepository: { getContract: async () => offContext.contract, getControl: async () => offContext.control },
    artifactLedger: { listByNovel: async () => [] },
    qualityDebtRepository: { listByNovel: async () => [] },
    eventLog,
  });
  const loaded = await factsLoader.load(offContext.runId);
  assert.equal(loaded.experimentalTelemetry, undefined);
  const view = project({ ...loaded, plan: directorProductionPlan, artifactTypes: {}, sourceRoute: "/lab/director/p14-off" });
  assert.equal("experimentalTelemetry" in view, false);
});

test("P1-4 D4 ON enforces F5 guards, preserves outputBudgets (no 3200 cap), projects telemetry, and falls back safely", async () => {
  const novelId = "p14-d4-novel";
  await cleanupNovel(novelId);
  await prisma.novel.create({ data: { id: novelId, title: "P1-4 D4 测试书", directorVersion: "v2", directorEpoch: 1 } });
  await prisma.chapter.createMany({
    data: [
      { id: `${novelId}-c1`, novelId, order: 1, title: "雨夜茶馆", expectation: "日常过渡", authorProvenance: "ai_generated" },
      { id: `${novelId}-c2`, novelId, order: 2, title: "旧信揭秘", expectation: "关键高潮", authorProvenance: "ai_generated" },
      { id: `${novelId}-c3`, novelId, order: 3, title: "手定终章", expectation: "人工锁定", authorProvenance: "human_locked" },
    ],
  });

  promptRunner.setPromptRunnerStructuredInvokerForTests(async () => ({
    data: {
      windowSummary: "第1章轻量日常，第2章关键高潮需回读旧信，第3章被人工锁定。",
      keyMilestones: [{ chapterOrder: 2, label: "旧信揭秘", whyCritical: "牵出十年前旧案" }],
      chapterPlans: [
        {
          chapterOrder: 1,
          riskLevel: "routine",
          planningDepth: "lightweight",
          reviewScope: "light",
          recommendedTokenBudget: 18_000,
          recommendedModelCalls: 2,
          distantProseQueries: [],
          rationale: "日常过渡章采用轻量策略",
          allowQuietChapter: true,
        },
        {
          chapterOrder: 2,
          riskLevel: "milestone_climax",
          planningDepth: "deep",
          reviewScope: "deep_consistency",
          recommendedTokenBudget: 90_000,
          recommendedModelCalls: 8,
          distantProseQueries: ["挂号信"],
          rationale: "高潮节点深度核查",
          allowQuietChapter: false,
        },
        {
          chapterOrder: 3,
          riskLevel: "turning_point",
          planningDepth: "standard",
          reviewScope: "standard",
          recommendedTokenBudget: 30_000,
          recommendedModelCalls: 4,
          distantProseQueries: [],
          rationale: "常规推进",
          allowQuietChapter: false,
        },
      ],
    },
    tokenUsage: null,
    repairUsed: false,
    repairAttempts: 0,
    diagnostics: {},
  }));

  try {
    const context = makeStepContext(novelId, { adaptiveWindowStrategy: true }, { from: 1, to: 3 });
    const eventLog = makeEventLogMemory();
    const resolved = await resolveAdaptiveWindowForBatch({
      db: prisma,
      context,
      modelPolicy: { provider: "deepseek", model: "deepseek-chat" },
      eventLog,
    });
    assert.ok(resolved);
    assert.equal(resolved.snapshot.status, "applied");
    assert.equal(eventLog.events.length, 1);

    // Base profile with generous outputBudgets (> 3200) must NOT be clamped to 3200!
    const baseProfile = {
      ...createLongChapterProfile("standard"),
      outputBudgets: { draft: 16_000, accept: 8_192, repair: 8_192, verify: 8_192 },
    };
    const p1 = applyAdaptiveDecisionToProfile(baseProfile, resolved.decisionByOrder.get(1));
    assert.equal(p1.id, "long_chapter_adaptive_lightweight@1");
    assert.equal(p1.repair.maxAttempts, 0);
    assert.equal(p1.reconcile, "deferred");
    assert.equal(p1.outputBudgets.draft, 16_000);

    const p2 = applyAdaptiveDecisionToProfile(baseProfile, resolved.decisionByOrder.get(2));
    assert.equal(p2.id, "long_chapter_adaptive_deep@1");
    assert.equal(p2.reconcile, "strict");
    assert.equal(p2.outputBudgets.draft, 16_000);
    assert.equal(resolved.decisionByOrder.get(2).effectiveTokenCap, 50_000);
    assert.equal(resolved.decisionByOrder.get(2).effectiveModelCalls, 6);

    // Ch 3 is human_locked -> blocked by F5 guard -> falls back to exact standard profile
    const d3 = resolved.decisionByOrder.get(3);
    assert.equal(d3.approved, false);
    assert.equal(d3.fallbackToStandard, true);
    const p3 = applyAdaptiveDecisionToProfile(baseProfile, d3);
    assert.equal(p3.id, baseProfile.id);

    // Extra distant prose queries only include approved decisions
    const queryMap = buildAdaptiveDistantProseQueriesMap(resolved);
    assert.deepEqual(queryMap.get(2), ["挂号信"]);
    assert.equal(queryMap.has(3), false);

    // Resume idempotency: second call reuses event without invoking D4 again
    let recallCount = 0;
    const reused = await resolveAdaptiveWindowForBatch({
      db: prisma,
      context,
      modelPolicy: { provider: "deepseek", model: "deepseek-chat" },
      eventLog,
      planWindow: async () => { recallCount += 1; throw new Error("should reuse saved event"); },
    });
    assert.equal(recallCount, 0);
    assert.equal(reused.snapshot.windowSummary, resolved.snapshot.windowSummary);

    // Preflight incompatibility degrades cleanly without throwing, always emitting a translatable code
    const degradedLog = makeEventLogMemory();
    const degraded = await resolveAdaptiveWindowForBatch({
      db: prisma,
      context,
      modelPolicy: { provider: "deepseek", model: "deepseek-chat" },
      eventLog: degradedLog,
      checkCompatibility: () => ({
        compatible: false,
        blockingIssues: ["模型不支持结构化输出"],
        warnings: [],
        unknownCapabilities: [],
        capabilities: {},
      }),
    });
    assert.equal(degraded.snapshot.status, "preflight_degraded");
    assert.equal(degraded.snapshot.fallbackReasonCode, "preflight_incompatible");
    assert.match(degraded.snapshot.fallbackReason, /不支持结构化输出/);

    // Runtime exception falls back safely without interrupting main chain
    const errorLog = makeEventLogMemory();
    const errored = await resolveAdaptiveWindowForBatch({
      db: prisma,
      context,
      modelPolicy: { provider: "deepseek", model: "deepseek-chat" },
      eventLog: errorLog,
      planWindow: async () => { throw new Error("upstream timeout"); },
    });
    assert.equal(errored.snapshot.status, "fallback");
    assert.match(errored.snapshot.fallbackReason, /upstream timeout/);

    // FactsLoader + project exposes experimentalTelemetry
    const factsLoader = new FactsLoader({
      runRepository: { getContract: async () => context.contract, getControl: async () => context.control },
      artifactLedger: { listByNovel: async () => [] },
      qualityDebtRepository: { listByNovel: async () => [] },
      eventLog,
    });
    const loaded = await factsLoader.load(context.runId);
    const view = project({ ...loaded, plan: directorProductionPlan, artifactTypes: {}, sourceRoute: `/lab/director/${novelId}` });
    assert.equal(view.experimentalTelemetry.adaptiveWindow.status, "applied");
    assert.equal(view.experimentalTelemetry.adaptiveWindow.decisions.length, 3);
  } finally {
    promptRunner.setPromptRunnerStructuredInvokerForTests(undefined);
    await cleanupNovel(novelId);
  }
});

test("P1-4 D8 ON isolates per-character secrets, writes ZERO mainline DB records, and degrades cleanly on failure", async () => {
  const novelId = "p14-d8-novel";
  await cleanupNovel(novelId);
  await prisma.novel.create({ data: { id: novelId, title: "P1-4 D8 测试书", directorVersion: "v2", directorEpoch: 1 } });
  await prisma.character.createMany({
    data: [
      { id: `${novelId}-ch1`, novelId, name: "林舟", role: "主角", outerGoal: "查明旧案", currentGoal: "寻找旧信", secret: "LIN_ONLY_SECRET" },
      { id: `${novelId}-ch2`, novelId, name: "沈晚", role: "对手", outerGoal: "销毁证据", currentGoal: "盯紧码头", secret: "SHEN_ONLY_SECRET" },
    ],
  });
  await prisma.chapter.create({
    data: { id: `${novelId}-c2`, novelId, order: 2, title: "渡口夜雾", expectation: "双方试探", content: "原始正文保持不变" },
  });

  const capturedByChar = new Map();
  promptRunner.setPromptRunnerStructuredInvokerForTests(async ({ messages }) => {
    const rendered = messages.map((m) => String(m.content)).join("\n");
    const match = rendered.match(/当前仅扮演角色：([^。\n]+)/);
    const name = match ? match[1].trim() : "unknown";
    capturedByChar.set(name, rendered);
    return {
      data: {
        proposedAction: `${name} 前往渡口观察`,
        groundingKnownFact: "依据本人已知线索",
        usedResource: null,
        motivationExplanation: "符合目标",
        targetCharacterNames: ["渡口"],
        expectedWorldEffect: `${name} 现身渡口`,
        respectsMoralLine: true,
      },
      tokenUsage: null,
      repairUsed: false,
      repairAttempts: 0,
      diagnostics: {},
    };
  });

  try {
    const context = makeStepContext(novelId, { characterAgencyDraft: true, characterAgencyRounds: 1 }, { from: 1, to: 3 });
    const eventLog = makeEventLogMemory();
    const adaptiveSnapshot = {
      status: "applied",
      fromChapterOrder: 1,
      toChapterOrder: 3,
      windowSummary: "summary",
      keyMilestones: [{ chapterOrder: 2, label: "渡口试探", whyCritical: "核心对峙" }],
      totalAuthorizedBudgetTokens: 150_000,
      totalAllocatedTokens: 50_000,
      fallbackUsedCount: 0,
      decisions: [],
      evaluatedAt: "2026-12-26T00:00:00.000Z",
    };

    const draft = await runCharacterAgencyDraftForBatch({
      db: prisma,
      context,
      modelPolicy: { provider: "deepseek", model: "deepseek-chat" },
      adaptiveSnapshot,
      eventLog,
    });
    assert.ok(draft);
    assert.equal(draft.status, "completed");
    assert.equal(draft.draftOnly, true);
    assert.equal(draft.atChapterOrder, 2);
    assert.match(draft.triggerReason, /渡口试探/);
    assert.equal(draft.isolatedCharactersCount, 2);
    assert.equal(draft.detectedCollisions.length, 1);

    // Strict secret isolation verified against real rendered prompts
    assert.ok(capturedByChar.get("林舟").includes("LIN_ONLY_SECRET"));
    assert.ok(!capturedByChar.get("林舟").includes("SHEN_ONLY_SECRET"));
    assert.ok(capturedByChar.get("沈晚").includes("SHEN_ONLY_SECRET"));
    assert.ok(!capturedByChar.get("沈晚").includes("LIN_ONLY_SECRET"));

    // Zero writes to chapter prose or snapshots
    assert.equal((await prisma.chapter.findUnique({ where: { id: `${novelId}-c2` } })).content, "原始正文保持不变");
    assert.equal(await prisma.novelSnapshot.count({ where: { novelId } }), 0);

    // Error degradation never throws
    const failLog = makeEventLogMemory();
    const failed = await runCharacterAgencyDraftForBatch({
      db: prisma,
      context,
      modelPolicy: { provider: "deepseek", model: "deepseek-chat" },
      adaptiveSnapshot,
      eventLog: failLog,
      simulateDraft: async () => { throw new Error("agency model error"); },
    });
    assert.equal(failed.status, "failed");
    assert.equal(failed.draftOnly, true);
    assert.equal(failed.triggerKind, "milestone");
    assert.equal(failed.triggerMilestoneLabel, "渡口试探");
    assert.match(failed.error, /agency model error/);
  } finally {
    promptRunner.setPromptRunnerStructuredInvokerForTests(undefined);
    await cleanupNovel(novelId);
  }
});

test("P1-4 D4 enforces effectiveTokenCap, effectiveModelCalls, window remaining budget, manual override, and keeps fallback chapters at standard cap", async () => {
  const novelId = "p14-d4-budget-enforce";
  const runId = `run-${novelId}`;
  await cleanupNovel(novelId);
  await prisma.novel.create({ data: { id: novelId, title: "D4 预算强约束测试", directorVersion: "v2", directorEpoch: 1 } });
  await prisma.chapter.createMany({
    data: [
      { id: `${novelId}-c1`, novelId, order: 1, title: "日常第一章", authorProvenance: "ai_generated" },
      { id: `${novelId}-c2`, novelId, order: 2, title: "关键第二章", authorProvenance: "ai_generated" },
      { id: `${novelId}-c3`, novelId, order: 3, title: "锁定第三章", authorProvenance: "human_locked" },
    ],
  });

  const context = makeStepContext(novelId, { adaptiveWindowStrategy: true }, { from: 1, to: 3 });
  context.contract.stepIdsInScope = ["chapter_batch"];
  context.contract.launchInput.chapterTokenLimit = 50_000;
  context.contract.launchInput.chapterBudgetAutomatic = true;
  context.execution = { leaseOwner: "worker:d4-budget" };

  await prisma.directorNextRun.create({
    data: {
      id: runId,
      novelId,
      driver: "auto",
      planVersion: context.contract.planVersion,
      contractJson: JSON.stringify(context.contract),
    },
  });
  await prisma.directorNextRunControl.create({
    data: {
      runId,
      novelId,
      version: 1,
      status: "running",
      cursorStepId: "chapter_batch",
      leaseOwner: "worker:d4-budget",
      leaseExpiresAt: new Date(Date.now() + 60_000),
    },
  });

  const adaptiveSnapshot = {
    status: "applied",
    fromChapterOrder: 1,
    toChapterOrder: 3,
    windowSummary: "window summary",
    keyMilestones: [],
    totalAuthorizedBudgetTokens: 45_000,
    totalAllocatedTokens: 40_000,
    remainingWindowBudgetTokens: 5_000,
    fallbackUsedCount: 1,
    decisions: [
      {
        chapterOrder: 1,
        riskLevel: "routine",
        allowQuietChapter: true,
        planningDepth: "lightweight",
        reviewScope: "light",
        distantProseQueries: [],
        approved: true,
        fallbackToStandard: false,
        clampedFields: [],
        blockingErrors: [],
        rejectedOverrides: [],
        effectiveTokenCap: 18_000,
        effectiveModelCalls: 2,
        replayFingerprint: "fp1",
        rationale: "lightweight ch1",
      },
      {
        chapterOrder: 2,
        riskLevel: "turning_point",
        allowQuietChapter: false,
        planningDepth: "standard",
        reviewScope: "standard",
        distantProseQueries: [],
        approved: true,
        fallbackToStandard: false,
        clampedFields: [],
        blockingErrors: [],
        rejectedOverrides: [],
        effectiveTokenCap: 35_000,
        effectiveModelCalls: 4,
        replayFingerprint: "fp2",
        rationale: "standard ch2",
      },
      {
        chapterOrder: 3,
        riskLevel: "turning_point",
        allowQuietChapter: false,
        planningDepth: "standard",
        reviewScope: "standard",
        distantProseQueries: [],
        approved: false,
        fallbackToStandard: true,
        clampedFields: [],
        blockingErrors: ["locked"],
        rejectedOverrides: [],
        effectiveTokenCap: 10_000,
        effectiveModelCalls: 1,
        replayFingerprint: "fp3",
        rationale: "fallback ch3",
        rationaleCode: "standard_fallback",
      },
    ],
    evaluatedAt: "2026-12-26T00:00:00.000Z",
  };
  await prisma.directorNextEvent.create({
    data: {
      id: `${runId}:1`,
      runId,
      seq: 1,
      type: "experimental_adaptive_window",
      payloadJson: JSON.stringify(adaptiveSnapshot),
    },
  });

  try {
    const budget = createKernelChapterBudget(prisma, context);
    const u1 = { novelId, chapterId: `${novelId}-c1`, order: 1 };
    const u2 = { novelId, chapterId: `${novelId}-c2`, order: 2 };
    const u3 = { novelId, chapterId: `${novelId}-c3`, order: 3 };

    // 1. Approved lightweight chapter is strictly capped at 18k and auto-top-up is disabled
    const b1Initial = await budget.read(u1);
    assert.equal(b1Initial.limit, 18_000);
    assert.equal(b1Initial.modelCallLimit, 2);
    assert.equal(b1Initial.canAutoTopUp, false);
    assert.equal(b1Initial.windowRemainingTokens, 45_000);
    assert.equal(await budget.preflight(u1, "c1-over", 18_001), false);
    assert.equal(await budget.reserve(u1, "c1-over", 18_001), false);

    // 2. Model call cap: 2 distinct reservations allowed, idempotent repeat/top-up allowed, 3rd denied, release frees slot
    assert.equal(await budget.reserve(u1, "c1-call-1", 10_000), true);
    await budget.observe(u1, "c1-call-1", {
      invocationId: "inv-c1-1",
      novelId,
      chapterId: u1.chapterId,
      runId,
      status: "completed",
      usage: { totalTokens: 10_000 },
      startedAt: new Date(0),
      finishedAt: new Date(1),
    });
    assert.equal(await budget.reserve(u1, "c1-call-2", 5_000), true);
    // Same key top-up does not consume an extra call slot
    assert.equal(await budget.reserve(u1, "c1-call-2", 7_000), true);
    // 3rd distinct call slot is rejected even though tokens remain (18k - 17k = 1k)
    assert.equal(await budget.preflight(u1, "c1-call-3", 500), false);
    assert.equal(await budget.reserve(u1, "c1-call-3", 500), false);
    // Releasing an undispatched reservation frees its slot
    await budget.releaseUndispatched(u1, "c1-call-2");
    assert.equal(await budget.reserve(u1, "c1-call-3", 6_000), true);
    await budget.observe(u1, "c1-call-3", {
      invocationId: "inv-c1-3",
      novelId,
      chapterId: u1.chapterId,
      runId,
      status: "completed",
      usage: { totalTokens: 6_000 },
      startedAt: new Date(0),
      finishedAt: new Date(1),
    });

    // 3. Fallback chapter keeps full standard 50k cap and no D4 call cap
    const b3 = await budget.read(u3);
    assert.equal(b3.limit, 50_000);
    assert.equal(b3.modelCallLimit, undefined);
    assert.equal(await budget.reserve(u3, "c3-std", 15_000), true);
    await budget.observe(u3, "c3-std", {
      invocationId: "inv-c3-1",
      novelId,
      chapterId: u3.chapterId,
      runId,
      status: "completed",
      usage: { totalTokens: 15_000 },
      startedAt: new Date(0),
      finishedAt: new Date(1),
    });

    // 4. Window remaining budget constrains ch2: 45k - (16k + 15k) = 14k < ch2 effectiveTokenCap 35k
    const b2 = await budget.read(u2);
    assert.equal(b2.limit, 14_000);
    assert.equal(b2.windowRemainingTokens, 14_000);
    assert.equal(await budget.reserve(u2, "c2-over-window", 14_001), false);
    assert.equal(await budget.reserve(u2, "c2-fit-window", 14_000), true);
    await budget.observe(u2, "c2-fit-window", {
      invocationId: "inv-c2-1",
      novelId,
      chapterId: u2.chapterId,
      runId,
      status: "completed",
      usage: { totalTokens: 14_000 },
      startedAt: new Date(0),
      finishedAt: new Date(1),
    });
    assert.equal((await budget.read(u2)).windowRemainingTokens, 0);

    // 5. Paused budget projection reports effective D4 limit (18k) for c1
    const unitRun = await prisma.productionUnitRun.create({
      data: {
        id: `${runId}-u1`,
        ownerKey: productionBatchOwnerKey(runId),
        novelId,
        chapterId: u1.chapterId,
        profileSnapshotJson: JSON.stringify(createLongChapterProfile("standard")),
        policySnapshotJson: JSON.stringify({ policy: { blockingAction: "continue_with_warning" } }),
        modelSnapshotJson: JSON.stringify({
          provider: "deepseek",
          model: "deepseek-chat",
          promptVersion: "native-kernel@1",
          configVersion: "cfg-v1",
          inputFingerprint: "fp-v1",
        }),
        progressJson: JSON.stringify({ unit: u1, completed: [], repairAttemptsUsed: 0 }),
        stageArtifactsJson: JSON.stringify({
          receipts: {},
          deferredDescriptor: { stage: "draft", descriptor: { callsModel: true, input: {}, inputFingerprint: "in-1", promptVersion: "p-1", configVersion: "cfg-v1", outputTokens: 18_001 } },
        }),
        activeStage: null,
        activeRequestKey: null,
      },
    });
    await prisma.chapterArtifactSyncCheckpoint.upsert({
      where: {
        novelId_chapterId_contentHash_artifactType_syncMode: {
          novelId,
          chapterId: u1.chapterId,
          contentHash: "c1-over",
          artifactType: BLOCKED,
          syncMode: kernelBudgetMode(runId),
        },
      },
      create: {
        novelId,
        chapterId: u1.chapterId,
        contentHash: "c1-over",
        artifactType: BLOCKED,
        syncMode: kernelBudgetMode(runId),
        status: "blocked",
        sourceType: "production_kernel",
        sourceStage: "budget",
        metadataJson: JSON.stringify({ version: 1, runId, requestKey: "c1-over", tokens: 18_001 }),
      },
      update: { status: "blocked" },
    });
    const pausedView = await readKernelPausedChapterBudget(prisma, context.contract, {
      status: "paused",
      pause: { kind: "manual_recovery", reason: "budget" },
    });
    assert.ok(pausedView);
    // Remaining window budget constrains c1: 45k - (c3 15k + c2 14k) = 16k < c1 effectiveTokenCap 18k.
    assert.equal(pausedView.tokenLimit, 16_000);

    // 6. Explicit manual chapter_budget_granted overrides D4 cap
    await prisma.directorNextEvent.create({
      data: {
        id: `${runId}:2`,
        runId,
        seq: 2,
        type: "chapter_budget_granted",
        payloadJson: JSON.stringify({
          commandId: "cmd-grant-1",
          jobId: unitRun.id,
          chapterId: u1.chapterId,
          metric: "uncached_tokens_v1",
          tokenLimit: 40_000,
        }),
      },
    });
    const overridden = await budget.read(u1);
    assert.equal(overridden.limit, 40_000);
    assert.equal(overridden.modelCallLimit, undefined);

    // 7. buildAdaptiveModelCallCapMap includes only approved non-fallback decisions
    const callCapMap = buildAdaptiveModelCallCapMap({
      snapshot: adaptiveSnapshot,
      decisionByOrder: new Map(adaptiveSnapshot.decisions.map((d) => [d.chapterOrder, d])),
    });
    assert.equal(callCapMap.get(1), 2);
    assert.equal(callCapMap.get(2), 4);
    assert.equal(callCapMap.has(3), false);
  } finally {
    await cleanupNovel(novelId);
  }
});

test("P1-4 D8 triggers via beforeUnit right before milestone chapter so prior same-batch summary enters prompt", async () => {
  const novelId = "p14-d8-timing";
  const runId = `run-${novelId}`;
  await cleanupNovel(novelId);
  await prisma.novel.create({ data: { id: novelId, title: "D8 时机测试", directorVersion: "v2", directorEpoch: 1 } });
  await prisma.character.createMany({
    data: [
      { id: `${novelId}-ch1`, novelId, name: "林舟", role: "主角", outerGoal: "查明旧案", currentGoal: "追踪线索", secret: "S1" },
      { id: `${novelId}-ch2`, novelId, name: "沈晚", role: "对手", outerGoal: "掩盖证据", currentGoal: "销毁原件", secret: "S2" },
    ],
  });
  await prisma.chapter.createMany({
    data: [
      { id: `${novelId}-c1`, novelId, order: 1, title: "第一章", content: "c1" },
      { id: `${novelId}-c2`, novelId, order: 2, title: "第二章", expectation: "节点对峙", content: "c2" },
      { id: `${novelId}-c3`, novelId, order: 3, title: "第三章", content: "c3" },
    ],
  });
  const context = makeStepContext(novelId, { characterAgencyDraft: true }, { from: 1, to: 3 });
  context.contract.stepIdsInScope = ["chapter_batch"];
  context.execution = { leaseOwner: "worker:d8-timing" };
  await prisma.directorNextRun.create({
    data: { id: runId, novelId, driver: "auto", planVersion: context.contract.planVersion, contractJson: JSON.stringify(context.contract) },
  });
  await prisma.directorNextRunControl.create({
    data: { runId, novelId, version: 1, status: "running", cursorStepId: "chapter_batch", leaseOwner: "worker:d8-timing", leaseExpiresAt: new Date(Date.now() + 60_000) },
  });

  const adaptiveSnapshot = {
    status: "applied",
    fromChapterOrder: 1,
    toChapterOrder: 3,
    windowSummary: "summary",
    keyMilestones: [{ chapterOrder: 2, label: "渡口对峙", whyCritical: "核心节点" }],
    totalAuthorizedBudgetTokens: 150_000,
    totalAllocatedTokens: 50_000,
    fallbackUsedCount: 0,
    decisions: [],
    evaluatedAt: "2026-12-26T00:00:00.000Z",
  };
  const trigger = resolveCharacterAgencyTriggerPoint({ from: 1, to: 3, adaptiveSnapshot });
  assert.equal(trigger.atChapterOrder, 2);
  assert.equal(trigger.triggerKind, "milestone");
  assert.equal(trigger.triggerMilestoneLabel, "渡口对峙");

  const eventLog = makeEventLogMemory();
  const capturedSummaryOrders = [];
  const stepOrder = [];
  let agencyInvocationCount = 0;

  try {
    const profile = createLongChapterProfile("standard");
    const crypto = require("node:crypto");
    const runtime = {
      beforeUnit: async (unit) => {
        stepOrder.push(`before:${unit.order}`);
        // Simulate chapter 1 writing its summary before chapter 2's D8 draft runs.
        if (unit.order === 2) {
          await prisma.chapterSummary.create({
            data: {
              novelId,
              chapterId: `${novelId}-c1`,
              summary: "第一章同批次新鲜前情：林舟在茶馆发现了半张撕毁的船票。",
            },
          });
        }
        if (unit.order !== trigger.atChapterOrder) return;
        agencyInvocationCount += 1;
        await runCharacterAgencyDraftForBatch({
          db: prisma,
          context,
          modelPolicy: { provider: "deepseek", model: "deepseek-chat" },
          adaptiveSnapshot,
          eventLog,
          simulateDraft: async (simInput) => {
            capturedSummaryOrders.push(simInput.publicSituationSummary);
            return {
              novelId,
              atChapterOrder: simInput.atChapterOrder,
              draftOnly: true,
              maxCharactersCap: 5,
              maxRoundsCap: 2,
              roundsExecuted: 1,
              totalModelCalls: 2,
              isolatedCharactersCount: simInput.characters.length,
              droppedExcessCharacterIds: [],
              turns: [],
              detectedCollisions: [],
            };
          },
        });
      },
    };
    const handler = createKernelChapterBatchHandler({
      assertActive: async () => {},
      readChapters: () => prisma.chapter.findMany({
        where: { novelId, order: { gte: 1, lte: 3 } },
        select: { id: true, novelId: true, order: true, content: true },
        orderBy: { order: "asc" },
      }),
      readOutcome: async () => undefined,
      runChapter: async (_context, chapter) => {
        const unit = { novelId: chapter.novelId, chapterId: chapter.id, order: chapter.order };
        await runtime.beforeUnit(unit);
        const contentHash = crypto.createHash("sha256").update(chapter.content).digest("hex");
        return {
          status: "completed",
          debts: [],
          progress: {
            unit,
            completed: [...profile.stages],
            selected: "original",
            selectedContentHash: contentHash,
            committedContentHash: contentHash,
            reconcileStatus: "completed",
            repairAttemptsUsed: 0,
          },
        };
      },
      hashBatch: (chapters) => crypto.createHash("sha256").update(JSON.stringify(chapters)).digest("hex"),
    });

    const result = await handler(context);
    assert.ok(result.artifact);
    assert.equal(agencyInvocationCount, 1);
    assert.deepEqual(stepOrder, ["before:1", "before:2", "before:3"]);
    assert.equal(capturedSummaryOrders.length, 1);
    assert.match(capturedSummaryOrders[0], /半张撕毁的船票/);
    const stepSource = require("node:fs").readFileSync(
      require("node:path").join(__dirname, "../../src/app/director/productionKernel/batch/step.ts"),
      "utf8",
    );
    assert.match(stepSource, /await runtime\.beforeUnit\?\.\(unit\)/);
  } finally {
    await cleanupNovel(novelId);
  }
});

test("P1-4 event log read/write failures degrade safely without aborting D4 or D8", async () => {
  const novelId = "p14-event-log-fail";
  await cleanupNovel(novelId);
  await prisma.novel.create({ data: { id: novelId, title: "事件表异常测试", directorVersion: "v2", directorEpoch: 1 } });
  await prisma.chapter.create({ data: { id: `${novelId}-c1`, novelId, order: 1, title: "第一章" } });
  try {
    const d4Context = makeStepContext(novelId, { adaptiveWindowStrategy: true }, { from: 1, to: 1 });
    const d8Context = makeStepContext(novelId, { characterAgencyDraft: true }, { from: 1, to: 1 });

    // 1. eventLog.list throws
    const brokenListLog = {
      list: async () => { throw new Error("sqlite read error"); },
      append: async () => { throw new Error("should not append"); },
    };
    const d4ListFail = await resolveAdaptiveWindowForBatch({
      db: prisma,
      context: d4Context,
      modelPolicy: { provider: "deepseek", model: "deepseek-chat" },
      eventLog: brokenListLog,
      planWindow: async () => { throw new Error("should not invoke AI when list fails"); },
    });
    assert.equal(d4ListFail.snapshot.status, "fallback");
    assert.equal(d4ListFail.snapshot.summaryCode, "event_log_failed");
    assert.equal(d4ListFail.snapshot.fallbackReasonCode, "event_log_failed");
    assert.equal(d4ListFail.decisionByOrder.size, 0);

    const d8ListFail = await runCharacterAgencyDraftForBatch({
      db: prisma,
      context: d8Context,
      modelPolicy: { provider: "deepseek", model: "deepseek-chat" },
      eventLog: brokenListLog,
    });
    assert.equal(d8ListFail.status, "failed");
    assert.equal(d8ListFail.statusReasonCode, "event_log_failed");

    // 2. eventLog.append throws in preflight, success, and catch paths
    const brokenAppendLog = {
      list: async () => [],
      append: async () => { throw new Error("sqlite write error"); },
    };
    const d4PreflightWriteFail = await resolveAdaptiveWindowForBatch({
      db: prisma,
      context: d4Context,
      modelPolicy: { provider: "deepseek", model: "deepseek-chat" },
      eventLog: brokenAppendLog,
      checkCompatibility: () => ({ compatible: false, blockingIssues: [], warnings: [], unknownCapabilities: [], capabilities: {} }),
    });
    assert.equal(d4PreflightWriteFail.snapshot.status, "preflight_degraded");
    assert.equal(d4PreflightWriteFail.snapshot.summaryCode, "preflight_degraded");
    assert.equal(d4PreflightWriteFail.snapshot.fallbackReasonCode, "structured_output_unsupported");

    const d4SuccessWriteFail = await resolveAdaptiveWindowForBatch({
      db: prisma,
      context: d4Context,
      modelPolicy: { provider: "deepseek", model: "deepseek-chat" },
      eventLog: brokenAppendLog,
      planWindow: async () => ({
        novelId,
        fromChapterOrder: 1,
        toChapterOrder: 1,
        windowSummary: "ok",
        keyMilestones: [],
        decisions: [{
          chapterOrder: 1,
          riskLevel: "routine",
          allowQuietChapter: true,
          distantProseQueries: [],
          proposedPlan: {},
          validation: {
            approved: true,
            fallbackToStandard: false,
            clampedFields: [],
            blockingErrors: [],
            rejectedOverrides: [],
            replayFingerprint: "fp",
            effectivePlan: { planningDepth: "lightweight", reviewScope: "light", budget: { maxTotalChapterTokens: 18_000, maxModelCalls: 2 }, rationale: "light" },
          },
        }],
        totalAuthorizedBudgetTokens: 50_000,
        totalAllocatedTokens: 18_000,
        remainingWindowBudgetTokens: 32_000,
        fallbackUsedCount: 0,
      }),
    });
    // Must degrade to empty decision map so runtime never split-brains with persisted events
    assert.equal(d4SuccessWriteFail.snapshot.status, "fallback");
    assert.equal(d4SuccessWriteFail.snapshot.summaryCode, "event_log_failed");
    assert.equal(d4SuccessWriteFail.decisionByOrder.size, 0);

    const d4CatchWriteFail = await resolveAdaptiveWindowForBatch({
      db: prisma,
      context: d4Context,
      modelPolicy: { provider: "deepseek", model: "deepseek-chat" },
      eventLog: brokenAppendLog,
      planWindow: async () => { throw new Error("planner boom"); },
    });
    assert.equal(d4CatchWriteFail.snapshot.status, "fallback");
    assert.equal(d4CatchWriteFail.snapshot.summaryCode, "planning_failed");

    const d8SkippedWriteFail = await runCharacterAgencyDraftForBatch({
      db: prisma,
      context: d8Context,
      modelPolicy: { provider: "deepseek", model: "deepseek-chat" },
      eventLog: brokenAppendLog,
    });
    assert.equal(d8SkippedWriteFail.status, "skipped");
    assert.equal(d8SkippedWriteFail.statusReasonCode, "insufficient_characters");
    assert.equal(d8SkippedWriteFail.triggerKind, "window_start");
  } finally {
    await cleanupNovel(novelId);
  }
});

test("P1-4 D4 model call cap counts only core stage reservations, keeps full token accounting, and clamps min calls to 2", async () => {
  const { validateAndNormalizeChapterExecutionPlan } = require("../../dist/services/novel/runtime/executionPlanGuard.js");
  const guardedMin = validateAndNormalizeChapterExecutionPlan({
    strategyName: "lightweight",
    planningDepth: "lightweight",
    contextRequirements: [],
    reviewScope: "light",
    repairPolicy: { enabled: false, maxAttempts: 0, allowFullRewrite: false },
    budget: { maxTotalChapterTokens: 20_000, maxModelCalls: 1 },
    rationale: "too low call cap",
  }, {
    novelId: "n-min",
    chapterId: "c-min",
    chapterOrder: 1,
    directorVersion: "v2",
    expectedDirectorVersion: "v2",
    directorEpoch: 0,
    expectedDirectorEpoch: 0,
    isManualLocked: false,
    hasHumanEdits: false,
    authorizedTokenCap: 50_000,
    authorizedModelCallCap: 6,
    allowModelSwitch: false,
  });
  assert.equal(guardedMin.approved, true);
  assert.equal(guardedMin.effectivePlan.budget.maxModelCalls, 2);
  assert.ok(guardedMin.clampedFields.some((item) => item.includes("budget.maxModelCalls: 1 -> 2")));

  const novelId = "p14-noncore-budget";
  const runId = `run-${novelId}`;
  await cleanupNovel(novelId);
  await prisma.novel.create({ data: { id: novelId, title: "非核心阶段计数隔离测试", directorVersion: "v2", directorEpoch: 1 } });
  await prisma.chapter.create({ data: { id: `${novelId}-c1`, novelId, order: 1, title: "第一章", authorProvenance: "ai_generated" } });
  const context = makeStepContext(novelId, { adaptiveWindowStrategy: true }, { from: 1, to: 1 });
  context.contract.stepIdsInScope = ["chapter_batch"];
  context.execution = { leaseOwner: "worker:p14-noncore" };
  await prisma.directorNextRun.create({
    data: { id: runId, novelId, driver: "auto", planVersion: context.contract.planVersion, contractJson: JSON.stringify(context.contract) },
  });
  await prisma.directorNextRunControl.create({
    data: { runId, novelId, version: 1, status: "running", cursorStepId: "chapter_batch", leaseOwner: "worker:p14-noncore", leaseExpiresAt: new Date(Date.now() + 60_000) },
  });
  await prisma.directorNextEvent.create({
    data: {
      id: `${runId}:1`,
      runId,
      seq: 1,
      type: "experimental_adaptive_window",
      payloadJson: JSON.stringify({
        status: "applied",
        fromChapterOrder: 1,
        toChapterOrder: 1,
        windowSummary: "cap 2",
        keyMilestones: [],
        totalAuthorizedBudgetTokens: 50_000,
        totalAllocatedTokens: 50_000,
        fallbackUsedCount: 0,
        decisions: [{
          chapterOrder: 1, riskLevel: "routine", allowQuietChapter: true, planningDepth: "lightweight",
          reviewScope: "light", distantProseQueries: [], approved: true, fallbackToStandard: false,
          clampedFields: [], blockingErrors: [], rejectedOverrides: [], effectiveTokenCap: 50_000,
          effectiveModelCalls: 2, replayFingerprint: "fp", rationale: "cap 2",
        }],
        evaluatedAt: "2026-12-26T00:00:00.000Z",
      }),
    },
  });
  try {
    const budget = createKernelChapterBudget(prisma, context);
    const unit = { novelId, chapterId: `${novelId}-c1`, order: 1 };
    // Non-core reservations consume tokens but never consume modelCallLimit slots
    for (const key of ["prepare-1", "rag-1", "reconcile-1"]) {
      assert.equal(await budget.reserve(unit, key, 1_000, { countsTowardModelCallLimit: false }), true);
      await budget.observe(unit, key, {
        invocationId: `inv-${key}`, novelId, chapterId: unit.chapterId, runId,
        status: "completed", usage: { totalTokens: 1_000 }, startedAt: new Date(0), finishedAt: new Date(1),
      });
    }
    const afterNonCore = await budget.read(unit);
    assert.equal(afterNonCore.used, 3_000);
    assert.equal(afterNonCore.usedModelCalls, 0);
    assert.equal(afterNonCore.modelCallLimit, 2);

    // Core calls occupy slots up to limit 2; 3rd core call is rejected; non-core preflight still succeeds
    for (const key of ["core-draft", "core-accept"]) {
      assert.equal(await budget.reserve(unit, key, 2_000), true);
      await budget.observe(unit, key, {
        invocationId: `inv-${key}`, novelId, chapterId: unit.chapterId, runId,
        status: "completed", usage: { totalTokens: 2_000 }, startedAt: new Date(0), finishedAt: new Date(1),
      });
    }
    const afterCore = await budget.read(unit);
    assert.equal(afterCore.used, 7_000);
    assert.equal(afterCore.usedModelCalls, 2);
    assert.equal(await budget.preflight(unit, "core-repair", 500), false);
    assert.equal(await budget.preflight(unit, "reconcile-extract", 500, { countsTowardModelCallLimit: false }), true);
    assert.equal(await budget.reserve(unit, "reconcile-extract", 500, { countsTowardModelCallLimit: false }), true);
  } finally {
    await cleanupNovel(novelId);
  }
});

test("P1-4 D4 real createNativeKernelRuntime chain completes within cap (incl. prepare/rag/reconcile) and pauses only when core calls exceed cap", async (t) => {
  const path = require("node:path");
  const { spawnSync } = require("node:child_process");
  const { setup } = require("../production/persistence/sqliteFixture.cjs");

  const runScenario = async (scenario, extraEnv = {}) => {
    const fixture = await setup(t);
    const databases = await fixture.db.$queryRawUnsafe("PRAGMA database_list");
    const file = databases.find((row) => row.name === "main").file;
    const child = spawnSync(process.execPath, [path.join(__dirname, "p14AdaptiveNativeRuntimeProcess.cjs")], {
      encoding: "utf8",
      timeout: 55_000,
      maxBuffer: 2_000_000,
      env: {
        ...process.env,
        DATABASE_URL: `file:${file}`,
        NODE_ENV: "test",
        P14_KERNEL_SCENARIO: scenario,
        PRODUCTION_KERNEL_V2_CHAPTERS: "true",
        PRODUCTION_KERNEL_MODEL_WINDOWS: JSON.stringify([
          { provider: "openai", model: "fixture-model", contextWindow: 1_000_000 },
          { provider: "openai", model: "fixture-embedding", contextWindow: 32_768 },
        ]),
        ...extraEnv,
      },
    });
    assert.equal(child.status, 0, `${child.stdout}\n${child.stderr}`);
    return JSON.parse(child.stdout.trim().split(/\r?\n/).at(-1));
  };

  // 1. Within approved core call cap (effectiveModelCalls: 2) WITH real planner, writer, review, reconcile (extraction + timeline), and RAG embedding
  const within = await runScenario("within_cap", {
    RAG_ENABLED: "true",
    EMBEDDING_PROVIDER: "openai",
    EMBEDDING_MODEL: "fixture-embedding",
    OPENAI_API_KEY: "fixture-key",
    OPENAI_BASE_URL: "https://models.invalid/v1",
    QDRANT_URL: "https://qdrant.invalid",
    QDRANT_COLLECTION: "fixture-read-only",
  });
  assert.equal(within.outcome.status, "completed", JSON.stringify(within));
  assert.equal(within.chapter.generationState, "approved");
  assert.equal(within.chapter.chapterStatus, "completed");
  assert.equal(within.blockedCount, 0);
  assert.equal(within.outputBudgets.draft, 8192);
  assert.ok(within.calls.length >= 5, `expected >= 5 physical model calls (planner/writer/review/extraction/timeline), got: ${JSON.stringify(within.calls)}`);
  assert.ok(within.calls.includes("planner"), `expected planner call in ${JSON.stringify(within.calls)}`);
  assert.ok(within.calls.includes("writer"), `expected writer call in ${JSON.stringify(within.calls)}`);
  assert.ok(within.calls.includes("review"), `expected review call in ${JSON.stringify(within.calls)}`);
  assert.ok(within.ragUsageCount > 0, "expected real RAG embedding usage to be recorded");
  assert.equal(within.budgetView.modelCallLimit, 2);
  assert.equal(within.budgetView.usedModelCalls, 2);
  assert.ok(within.budgetView.used >= 125, `expected full token accounting across all stages, got ${within.budgetView.used}`);

  // 2. Exceeding approved core call cap (repair needs 3rd core call while limit is 2) triggers budget_exhausted without dispatching repair
  const exceeded = await runScenario("exceed_cap", { RAG_ENABLED: "false" });
  assert.equal(exceeded.outcome.status, "budget_exhausted", JSON.stringify(exceeded));
  assert.equal(exceeded.outcome.reason, "budget_reservation_denied");
  assert.equal(exceeded.blockedCount, 1);
  assert.equal(exceeded.calls.includes("repair"), false, `repair must not dispatch once core cap is reached: ${JSON.stringify(exceeded.calls)}`);
  assert.equal(exceeded.budgetView.modelCallLimit, 2);
  assert.equal(exceeded.budgetView.usedModelCalls, 2);
});
