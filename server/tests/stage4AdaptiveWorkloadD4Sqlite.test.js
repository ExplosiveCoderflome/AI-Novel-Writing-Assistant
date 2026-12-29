"use strict";

require("../scripts/testing/sqlite-preload.cjs");
const assert = require("node:assert/strict");
const test = require("node:test");

const { prisma } = require("../dist/db/prisma.js");
const { createLongChapterProfile } = require("../dist/modules/production/index.js");
const { ProductionVersionConflictError } = require("../dist/modules/production/common/index.js");
const {
  applyAdaptiveDecisionToProfile,
  buildAdaptiveChapterExecutionReceipt,
  mergeDistantProseQueriesMaps,
  resolveAdaptiveWindowForBatch,
} = require("../dist/app/director/productionKernel/experimental/index.js");
const {
  kernelBudgetMode,
  readKernelChapterBudget,
  RESERVATION,
  USAGE,
} = require("../dist/app/director/productionKernel/execution/budgetReader.js");

function makeBaseStepContext(overrides = {}) {
  return {
    runId: overrides.runId || "run-stage4-d4-1",
    contract: {
      runId: overrides.runId || "run-stage4-d4-1",
      novelId: overrides.novelId || "novel-stage4-d4-1",
      driver: "auto",
      planVersion: overrides.planVersion ?? "v1",
      executionEpoch: overrides.executionEpoch ?? 0,
      scope: { kind: "chapter_batch" },
      ...(overrides.stepIdsInScope ? { stepIdsInScope: overrides.stepIdsInScope } : {}),
      chapterRange: overrides.chapterRange || { from: 1, to: 5 },
      issuePolicy: { mode: overrides.issuePolicyMode || "completion_first", pipelinePolicy: {} },
      launchInput: {
        chapterTokenLimit: overrides.chapterTokenLimit ?? 20_000,
        experimental: overrides.experimental ?? { adaptiveWindowStrategy: true, characterAgencyDraft: false },
        ...(overrides.manualChapter ? { manualChapter: overrides.manualChapter } : {}),
      },
    },
    control: { version: 1, status: "running", pause: null, gate: null, cursorStepId: "chapter_batch", failureReason: null },
    step: { id: "chapter_batch", title: "Chapter Batch" },
  };
}

test("Stage 4.1.1 & 4.1.2: 3-way workload comparison (standard vs fixed lightweight vs dynamic D4) incl. quiet-surface-hidden-clue counterexample & honest deep behavior note", async () => {
  const baseProfile = createLongChapterProfile();
  const events = [];
  const fakeEventLog = {
    list: async () => events,
    append: async (entry) => { events.push(entry); },
  };

  // Multi-chapter book covering:
  // Ch1: routine daily chapter -> lightweight (repair=detect_only, reconcile=deferred)
  // Ch2: quiet surface hiding critical clue -> standard/deep (NOT downgraded to lightweight!)
  // Ch3: multi-character epistemic gap -> deep (reconcile=strict + honest behavior note)
  // Ch4: invalid over-budget/unsafe decision -> fallback to standard
  // Ch5: milestone climax -> deep
  const mockPlanWindow = async (input) => {
    const mkDecision = (chapterOrder, riskLevel, allowQuietChapter, depth, scope, tokenCap, calls, queries, rationale, overrideRejected = false) => ({
      chapterOrder,
      riskLevel,
      allowQuietChapter,
      distantProseQueries: queries,
      validation: {
        approved: !overrideRejected,
        fallbackToStandard: overrideRejected,
        clampedFields: [],
        blockingErrors: [],
        rejectedOverrides: overrideRejected ? ["bypassSafetyChecks"] : [],
        replayFingerprint: `fp-stage4-${chapterOrder}`,
        effectivePlan: {
          planningDepth: overrideRejected ? "standard" : depth,
          reviewScope: overrideRejected ? "standard" : scope,
          budget: {
            maxTotalChapterTokens: overrideRejected ? input.authorizedPerChapterTokenCap : tokenCap,
            maxModelCalls: overrideRejected ? input.authorizedPerChapterCallCap : calls,
          },
          rationale,
        },
      },
    });

    return {
      fromChapterOrder: 1,
      toChapterOrder: 5,
      windowSummary: "第1章日常轻量，第2章表面安静但暗埋关键钥匙线索保留标准审查，第3章双密令与第5章高潮采用严格同步。",
      keyMilestones: [{ chapterOrder: 5, label: "石林决战兑现", whyCritical: "全卷高潮与代价收束" }],
      totalAuthorizedBudgetTokens: input.authorizedWindowTokenCap,
      totalAllocatedTokens: 78_000,
      remainingWindowBudgetTokens: input.authorizedWindowTokenCap - 78_000,
      fallbackUsedCount: 1,
      decisions: [
        mkDecision(1, "routine", true, "lightweight", "light", 14_000, 3, [], "日常关系推进，保留验收，跳过自动修文并延后同步"),
        mkDecision(2, "turning_point", true, "standard", "standard", 18_000, 5, ["旧铜钥匙"], "表面安静但暗埋关键伏笔，保留完整标准流程与远期原文回读"),
        mkDecision(3, "turning_point", false, "deep", "deep_consistency", 20_000, 6, ["假密令", "真密令"], "多人信息差章节，收紧资料同步"),
        mkDecision(4, "routine", true, "lightweight", "light", 12_000, 2, [], "建议试图跳过安全边界，已拦截回退", true),
        mkDecision(5, "milestone_climax", false, "deep", "deep_consistency", 20_000, 6, ["破阵代价"], "高潮兑现章，严格同步"),
      ],
    };
  };

  const context = makeBaseStepContext();
  const resolution = await resolveAdaptiveWindowForBatch({
    db: prisma,
    context,
    modelPolicy: { provider: "deepseek", model: "deepseek-chat" },
    eventLog: fakeEventLog,
    planWindow: mockPlanWindow,
    checkCompatibility: () => ({ compatible: true, blockingIssues: [], warnings: [] }),
  });

  assert.ok(resolution);
  assert.equal(resolution.snapshot.status, "applied");
  assert.equal(resolution.snapshot.decisions.length, 5);

  // Verify actual executed ProductionProfile differs accurately per chapter decision!
  const p1 = applyAdaptiveDecisionToProfile(baseProfile, resolution.decisionByOrder.get(1));
  const p2 = applyAdaptiveDecisionToProfile(baseProfile, resolution.decisionByOrder.get(2));
  const p3 = applyAdaptiveDecisionToProfile(baseProfile, resolution.decisionByOrder.get(3));
  const p4 = applyAdaptiveDecisionToProfile(baseProfile, resolution.decisionByOrder.get(4));

  // Ch1 (lightweight): repair=detect_only, reconcile=deferred, explicit deferredWork tracked
  assert.equal(p1.id, "long_chapter_adaptive_lightweight@1");
  assert.equal(p1.repair.mode, "detect_only");
  assert.equal(p1.reconcile, "deferred");
  assert.deepEqual(resolution.decisionByOrder.get(1).deferredWork, ["reconcile_deferred"]);

  // Ch2 (quiet surface + critical clue counterexample): stays standard, NOT downgraded
  assert.equal(p2.id, baseProfile.id);
  assert.equal(p2.repair.mode, baseProfile.repair.mode);
  assert.deepEqual(resolution.decisionByOrder.get(2).distantProseQueries, ["旧铜钥匙"]);

  // Ch3 (deep): reconcile=strict AND explicit honest behavior note (does NOT falsely claim extra literary review)
  assert.equal(p3.id, "long_chapter_adaptive_deep@1");
  assert.equal(p3.reconcile, "strict");
  assert.match(resolution.decisionByOrder.get(3).actualBehaviorNote, /当前主要收紧资料同步（reconcile=strict），未额外增加独立文学审校步骤/);

  // Ch4 (rejected unsafe override): falls back cleanly to standard profile
  assert.equal(p4.id, baseProfile.id);
  assert.equal(resolution.decisionByOrder.get(4).fallbackToStandard, true);
  assert.deepEqual(resolution.decisionByOrder.get(4).rejectedOverrides, ["bypassSafetyChecks"]);
});

test("Stage 4.1.3: fault & guard matrix (D4 OFF=0 calls, manual excluded, timeout/incompat fallback, version conflict NEVER swallowed)", async () => {
  let plannerCalled = 0;
  const mockPlan = async () => { plannerCalled += 1; throw new Error("should not be called"); };

  // 1. D4 OFF -> 0 calls, returns null
  const offRes = await resolveAdaptiveWindowForBatch({
    db: prisma,
    context: makeBaseStepContext({ experimental: { adaptiveWindowStrategy: false } }),
    modelPolicy: { provider: "deepseek", model: "deepseek-chat" },
    planWindow: mockPlan,
  });
  assert.equal(offRes, null);
  assert.equal(plannerCalled, 0);

  // 2. Manual single-chapter edit -> never inherits D4
  const manualRes = await resolveAdaptiveWindowForBatch({
    db: prisma,
    context: makeBaseStepContext({
      planVersion: "production-kernel-manual@1",
      stepIdsInScope: ["chapter_batch"],
      chapterRange: { from: 1, to: 1 },
      experimental: { adaptiveWindowStrategy: true },
      manualChapter: { chapterId: "ch-1", operation: "write", baseline: { content: null, updatedAt: new Date().toISOString() }, options: {} },
    }),
    modelPolicy: { provider: "deepseek", model: "deepseek-chat" },
    planWindow: mockPlan,
  });
  assert.equal(manualRes, null);
  assert.equal(plannerCalled, 0);

  // 3. Incompatible model route -> preflight_degraded fallback, 0 planner calls
  const incompatEvents = [];
  const incompatRes = await resolveAdaptiveWindowForBatch({
    db: prisma,
    context: makeBaseStepContext(),
    modelPolicy: { provider: "custom", model: "text-only-model" },
    eventLog: { list: async () => incompatEvents, append: async (e) => { incompatEvents.push(e); } },
    planWindow: mockPlan,
    checkCompatibility: () => ({ compatible: false, blockingIssues: ["模型不支持结构化输出"], warnings: [] }),
  });
  assert.equal(incompatRes.snapshot.status, "preflight_degraded");
  assert.equal(plannerCalled, 0);

  // 4. Timeout / invalid structure error -> safe fallback to standard
  const timeoutEvents = [];
  const timeoutRes = await resolveAdaptiveWindowForBatch({
    db: prisma,
    context: makeBaseStepContext(),
    modelPolicy: { provider: "deepseek", model: "deepseek-chat" },
    eventLog: { list: async () => timeoutEvents, append: async (e) => { timeoutEvents.push(e); } },
    planWindow: async () => { throw new Error("request timeout after 30s"); },
    checkCompatibility: () => ({ compatible: true, blockingIssues: [], warnings: [] }),
  });
  assert.equal(timeoutRes.snapshot.status, "fallback");
  assert.match(timeoutRes.snapshot.fallbackReason, /timeout/);

  // 5. Execution epoch / version conflict -> MUST rethrow, NEVER silently bypass via fallback
  await assert.rejects(
    () => resolveAdaptiveWindowForBatch({
      db: prisma,
      context: makeBaseStepContext({ executionEpoch: 2 }),
      modelPolicy: { provider: "deepseek", model: "deepseek-chat" },
      eventLog: { list: async () => [], append: async () => {} },
      planWindow: async () => { throw new ProductionVersionConflictError("epoch changed"); },
      checkCompatibility: () => ({ compatible: true, blockingIssues: [], warnings: [] }),
    }),
    (err) => err instanceof ProductionVersionConflictError,
  );
});

test("Stage 4.1.4: aligns readKernelChapterBudget accounting (core calls, physical tokens, window remaining) with AdaptiveChapterExecutionReceipt", async (t) => {
  const novelId = `stage4-budget-novel-${Date.now()}`;
  const runId = `stage4-budget-run-${Date.now()}`;
  const ch1Id = `${novelId}-ch1`;
  const ch2Id = `${novelId}-ch2`;

  await prisma.novel.create({
    data: { id: novelId, title: "第四阶段预算对齐测试" },
  });
  await prisma.chapter.createMany({
    data: [
      { id: ch1Id, novelId, title: "第1章 日常", order: 1, content: "正文一" },
      { id: ch2Id, novelId, title: "第2章 转折", order: 2, content: "正文二" },
    ],
  });
  const contract = {
    runId,
    novelId,
    driver: "auto",
    planVersion: "v1",
    executionEpoch: 0,
    scope: { kind: "chapter_batch" },
    chapterRange: { from: 1, to: 2 },
    issuePolicy: { mode: "quality_first", pipelinePolicy: {} },
    launchInput: {
      chapterTokenLimit: 20_000,
      experimental: { adaptiveWindowStrategy: true, characterAgencyDraft: false },
    },
  };
  await prisma.directorNextRun.create({
    data: { id: runId, novelId, driver: "auto", planVersion: "v1", contractJson: JSON.stringify(contract) },
  });

  t.after(async () => {
    await prisma.chapterArtifactSyncCheckpoint.deleteMany({ where: { novelId } }).catch(() => {});
    await prisma.directorNextEvent.deleteMany({ where: { runId } }).catch(() => {});
    await prisma.directorNextRun.deleteMany({ where: { id: runId } }).catch(() => {});
    await prisma.chapter.deleteMany({ where: { novelId } }).catch(() => {});
    await prisma.novel.deleteMany({ where: { id: novelId } }).catch(() => {});
  });

  const adaptiveSnapshot = {
    status: "applied",
    fromChapterOrder: 1,
    toChapterOrder: 2,
    windowSummary: "第1章轻量，第2章标准",
    keyMilestones: [],
    totalAuthorizedBudgetTokens: 30_000,
    totalAllocatedTokens: 28_000,
    remainingWindowBudgetTokens: 2_000,
    fallbackUsedCount: 0,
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
        effectiveTokenCap: 12_000,
        effectiveModelCalls: 3,
        replayFingerprint: "fp-1",
        rationale: "日常章轻量处理",
        actualBehaviorNote: "轻量配置：保留验收，自动修复切为仅检测（repair=detect_only），并延后资料同步（reconcile=deferred）。",
        deferredWork: ["reconcile_deferred"],
      },
      {
        chapterOrder: 2,
        riskLevel: "turning_point",
        allowQuietChapter: false,
        planningDepth: "standard",
        reviewScope: "standard",
        distantProseQueries: ["旧钥匙"],
        approved: true,
        fallbackToStandard: false,
        clampedFields: [],
        blockingErrors: [],
        rejectedOverrides: [],
        effectiveTokenCap: 16_000,
        effectiveModelCalls: 5,
        replayFingerprint: "fp-2",
        rationale: "转折章保留标准流程",
        actualBehaviorNote: "沿用标准生产配置。",
        deferredWork: [],
      },
    ],
    evaluatedAt: new Date().toISOString(),
  };

  await prisma.directorNextEvent.create({
    data: { id: `${runId}:evt:1`, runId, seq: 1, type: "experimental_adaptive_window", payloadJson: JSON.stringify(adaptiveSnapshot) },
  });

  // Record 1 non-core D4 call (countsTowardModelCallLimit: false) + 2 core calls (draft + accept) on ch1
  const syncMode = kernelBudgetMode(runId);
  const { hashProductionContent } = require("../dist/modules/production/index.js");
  const recordPair = async (chapterId, requestKey, invocationId, reserveTokens, usedTokens, countsTowardModelCallLimit) => {
    await prisma.chapterArtifactSyncCheckpoint.create({
      data: {
        novelId,
        chapterId,
        artifactType: RESERVATION,
        syncMode,
        contentHash: requestKey,
        status: "succeeded",
        metadataJson: JSON.stringify({ version: 1, runId, requestKey, tokens: reserveTokens, countsTowardModelCallLimit }),
      },
    });
    await prisma.chapterArtifactSyncCheckpoint.create({
      data: {
        novelId,
        chapterId,
        artifactType: USAGE,
        syncMode,
        contentHash: hashProductionContent(invocationId),
        status: "succeeded",
        metadataJson: JSON.stringify({
          version: 1,
          runId,
          requestKey,
          invocationId,
          tokens: usedTokens,
          accounting: {
            rawTokens: usedTokens,
            promptTokens: Math.floor(usedTokens * 0.7),
            completionTokens: usedTokens - Math.floor(usedTokens * 0.7),
            cacheHitTokens: 0,
            unclassifiedTokens: 0,
            usedTokens,
          },
        }),
      },
    });
  };

  await recordPair(ch1Id, "d4-decision-req", "inv-d4", 2000, 1200, false);
  await recordPair(ch1Id, "ch1-draft-req", "inv-ch1-draft", 4000, 3200, true);
  await recordPair(ch1Id, "ch1-accept-req", "inv-ch1-accept", 2000, 1100, true);

  const ch1Budget = await readKernelChapterBudget(prisma, contract, { novelId, chapterId: ch1Id, order: 1 });
  // Core calls = 2 (D4 decision call excluded from core cap), total tokens = 5500, window remaining = 30000 - 5500 = 24500
  assert.equal(ch1Budget.usedModelCalls, 2);
  assert.equal(ch1Budget.modelCallLimit, 3);
  assert.equal(ch1Budget.used, 5500);
  assert.equal(ch1Budget.limit, 12_000);
  assert.equal(ch1Budget.windowRemainingTokens, 24_500);

  const ch1Receipt = buildAdaptiveChapterExecutionReceipt({
    chapterOrder: 1,
    chapterId: ch1Id,
    decision: adaptiveSnapshot.decisions[0],
    profileId: "long_chapter_adaptive_lightweight@1",
    actualStages: ["prepare", "draft", "accept", "commit"],
    budget: ch1Budget,
    completedAt: new Date().toISOString(),
  });
  assert.equal(ch1Receipt.budget.coreModelCallsUsed, 2);
  assert.equal(ch1Receipt.budget.modelCallLimit, 3);
  assert.equal(ch1Receipt.budget.usedTokens, 5500);
  assert.equal(ch1Receipt.budget.windowRemainingTokens, 24_500);
  assert.deepEqual(ch1Receipt.deferredWork, ["reconcile_deferred"]);

  // Verify Ch2 sees Ch1's actual spend subtracted from shared window budget!
  const ch2Budget = await readKernelChapterBudget(prisma, contract, { novelId, chapterId: ch2Id, order: 2 });
  assert.equal(ch2Budget.windowRemainingTokens, 24_500);
  assert.equal(ch2Budget.limit, 16_000);
});

test("Stage 4.1 regression: mergeDistantProseQueriesMaps merges and deduplicates explicit caller queries with D4 adaptive queries per chapter", () => {
  const explicit = new Map([
    [2, ["旧铜钥匙", "护城河"]],
    [4, ["古籍画册"]],
  ]);
  const adaptive = new Map([
    [2, ["护城河", "假密令"]],
    [3, ["真密令"]],
  ]);
  const merged = mergeDistantProseQueriesMaps(explicit, adaptive);
  assert.ok(merged);
  assert.deepEqual(merged.get(2), ["旧铜钥匙", "护城河", "假密令"]);
  assert.deepEqual(merged.get(3), ["真密令"]);
  assert.deepEqual(merged.get(4), ["古籍画册"]);
  assert.equal(mergeDistantProseQueriesMaps(undefined, undefined), undefined);
});
