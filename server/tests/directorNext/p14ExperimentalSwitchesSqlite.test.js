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
  runCharacterAgencyDraftForBatch,
} = require("../../dist/app/director/productionKernel/experimental/index.js");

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

    // Preflight incompatibility degrades cleanly without throwing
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
    assert.match(failed.error, /agency model error/);
  } finally {
    promptRunner.setPromptRunnerStructuredInvokerForTests(undefined);
    await cleanupNovel(novelId);
  }
});
