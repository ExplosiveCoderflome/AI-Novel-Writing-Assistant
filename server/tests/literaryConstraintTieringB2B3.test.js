"use strict";

require("../scripts/testing/sqlite-preload.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { AIMessage } = require("@langchain/core/messages");
const {
  classifyTieredChapterConstraints,
  filterScopedAuthorPreferencesForChapter,
  getActiveLiteraryConstraintProfile,
  renderTieredConstraintLedgerBlock,
  TEMPLATE_FALLBACK_HOOK_TARGET,
  TEMPLATE_FALLBACK_RESISTANCE,
  withLiteraryConstraintProfileForEval,
} = require("../dist/prompting/prompts/novel/literaryConstraintTiering.js");
const {
  buildChapterMissionContext,
  buildChapterWriteContext,
} = require("../dist/prompting/prompts/novel/chapterLayeredContext.js");
const {
  buildChapterPatchRepairContextBlocks,
  buildChapterRepairContextBlocks,
  buildChapterReviewContextBlocks,
  buildChapterWriterContextBlocks,
} = require("../dist/prompting/prompts/novel/context/chapterContextBlocks.js");
const { chapterWriterPrompt } = require("../dist/prompting/prompts/novel/chapterWriter.prompts.js");
const { chapterAcceptanceAssessmentPrompt } = require("../dist/prompting/prompts/novel/chapterAcceptance.prompts.js");
const { chapterPatchRepairPrompt } = require("../dist/prompting/prompts/novel/chapterPatchRepair.prompts.js");
const { chapterRepairPrompt } = require("../dist/prompting/prompts/novel/review.prompts.js");
const { activeProseLookupPrompt } = require("../dist/prompting/prompts/novel/context/activeProseLookup.prompts.js");
const { preparePromptExecution } = require("../dist/prompting/execution/preparePrompt.js");
const { executeLiveCommand } = require("../scripts/writing-eval/live.cjs");
const { parseLiveCliArgs } = require("../scripts/writing-eval/lib/live/manifest.cjs");
const { assertIsolatedTempDatabaseUrl } = require("../scripts/writing-eval/lib/live/nativeAdapter.cjs");
const { initializeTemporarySqliteDatabase } = require("./testInfrastructure/tempSqliteDatabase.cjs");
const factory = require("../dist/llm/factory.js");
const route = require("../dist/llm/modelRouter.js");
const execution = require("../dist/platform/llm/execution/index.js");
const usage = require("../dist/llm/usageTracking.js");
const promptRunner = require("../dist/prompting/core/promptRunner.js");

function makeSampleWriteContext(overrides = {}) {
  return {
    bookContract: {
      title: "檐下听雨",
      genre: "慢热言情",
      targetAudience: "成年读者",
      sellingPoint: "克制分寸与日常默契",
      first30ChapterPromise: "细水长流的同行与靠近",
      narrativePov: "third_person",
      pacePreference: "slow",
      emotionIntensity: "restrained",
      toneGuardrails: ["保留日常呼吸感"],
      hardConstraints: ["严禁强行插入突发绑架或狗血反派"],
      readingPromise: "克制细腻的人物靠近",
      protagonistFantasy: "被安静理解",
      coreSellingPoint: "生活细节与留白",
      chapter3Payoff: "",
      chapter10Payoff: "",
      chapter30Payoff: "",
      escalationLadder: "",
      relationshipMainline: "许知微与程砚",
      activeMilestonePayoffs: [],
      completionMode: "serial_book",
      promiseScope: "whole_book",
      targetChapterCount: 30,
      endingRequiredBy: null,
    },
    macroConstraint: null,
    volumeWindow: null,
    chapterMission: {
      chapterId: "ch-6",
      chapterOrder: 6,
      title: "第6章 檐下分伞",
      objective: "许知微与程砚在旧书店屋檐下安静分伞，以克制余味自然收束。",
      expectation: "延续雨后余韵",
      taskSheet: "檐下躲雨与分伞",
      targetWordCount: 500,
      planRole: "cooldown",
      hookTarget: TEMPLATE_FALLBACK_HOOK_TARGET,
      mustAdvance: ["两人在旧书店屋檐下分伞同行"],
      mustPreserve: ["保持克制分寸"],
      riskNotes: ["不得提前泄露第30章表白"],
    },
    obligationContract: {
      mustHitNow: ["两人在旧书店屋檐下分伞同行"],
      mustPreserve: ["保持克制分寸"],
      requiredPayoffTouches: [],
      requiredCharacterAppearances: ["许知微", "程砚"],
      requiredGoalChanges: [],
      canDefer: [],
      forbiddenCrossings: ["不得提前泄露第30章未来表白"],
    },
    chapterBoundary: {
      exclusiveEvent: "旧书店屋檐分伞",
      entryState: "刚整理完宣纸",
      endingState: "檐下余味收束",
      nextChapterEntryState: "次日归还黑伞",
      allowedRevealLevel: 15,
      doNotCross: ["不得提前泄露第30章未来表白"],
      protectedReveals: ["第30章未来表白"],
    },
    readerExperience: {
      readerQuestion: "两人关系是否自然靠近",
      promisedReward: "安静克制的默契细节",
      rewardLevel: "partial",
      protagonistWant: "等雨小些回家",
      primaryResistance: TEMPLATE_FALLBACK_RESISTANCE,
      keyTurn: "程砚递伞同行",
      emotionalShift: "从拘谨转为安心",
      informationReveal: "不提前揭示未来表白",
      netChange: "关系更近一步",
      inheritedHookResponsibilities: [],
      endingHook: TEMPLATE_FALLBACK_HOOK_TARGET,
    },
    participants: [
      { id: "char-xu", name: "许知微", role: "主角", currentGoal: "等雨小些回家" },
      { id: "char-cheng", name: "程砚", role: "重要配角", currentGoal: "送伞照应" },
    ],
    characterHardFacts: [
      {
        characterId: "char-xu",
        name: "许知微",
        role: "主角",
        prohibitions: ["不得当场表白"],
      },
    ],
    characterEpistemicBoundaries: ["许知微尚不知晓程砚与原藏家的真实渊源"],
    characterBehaviorGuides: [],
    activeRelationStages: [],
    pendingCandidateGuards: [],
    payoffDirectives: [],
    ledgerPendingItems: [],
    ledgerUrgentItems: [],
    ledgerOverdueItems: [],
    ledgerSummary: null,
    chapterStateGoal: null,
    protectedSecrets: ["第30章未来表白"],
    openConflictSummaries: [],
    recentChapterSummaries: ["第5章：两人共同修补受潮画册。"],
    previousChapterContent: "",
    previousChapterTail: "窗外急雨打在青瓦上，两人把宣纸压平收好。",
    localStateSummary: "旧书店打烊前，急雨未停。",
    nextAction: "檐下分伞",
    openingAntiRepeatHint: "",
    recentScenePatterns: [],
    styleContract: null,
    continuationConstraints: [],
    distantProseEvidence: [],
    authorPreferences: ["以生活动作传递情绪，避免直白心理独白"],
    completedMilestones: [],
    ...overrides,
  };
}

function makeFakeSlots(endingHookText) {
  return {
    text(key) {
      if (key === "writer.endingHookPreference") return endingHookText;
      return "";
    },
    choiceCopy() { return ""; },
    enabled() { return false; },
    token() { return "500 字左右"; },
    append() { return ""; },
  };
}

function renderMessageText(messages) {
  return messages.map((m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content))).join("\n\n");
}

test("Stage 3.1.1 & 3.2.3: provenance tiering & strict author preference scope isolation (no unconfirmed/expired/cross-chapter/cross-character leak)", () => {
  const prefResult = filterScopedAuthorPreferencesForChapter({
    currentChapterOrder: 6,
    currentVolumeOrder: 2,
    participantCharacterIds: ["char-xu", "char-cheng"],
    chapterSceneTags: ["rain_eaves"],
    preferences: [
      { id: "p-book", text: "全书克制白描，禁止直白心理解释", scope: "book", status: "confirmed" },
      { id: "p-book-excepted", text: "全书每章必有轻松调侃", scope: "book", status: "confirmed", exceptedChapterOrders: [6] },
      { id: "p-vol-ok", text: "第二卷放慢抒情节奏", scope: "volume", status: "confirmed", targetVolumeOrder: 2 },
      { id: "p-vol-leak", text: "第一卷保持紧凑悬念", scope: "volume", status: "confirmed", targetVolumeOrder: 1 },
      { id: "p-vol-missing", text: "缺少卷号的卷级偏好", scope: "volume", status: "confirmed" },
      { id: "p-ch6-ok", text: "第6章保持檐下安静留白", scope: "once", status: "confirmed", targetChapterOrder: 6 },
      { id: "p-ch4-leak", text: "第4章临时加快节奏", scope: "once", status: "confirmed", targetChapterOrder: 4 },
      { id: "p-char-ok", text: "许知微说话克制留三分", scope: "character", status: "confirmed", targetCharacterId: "char-xu" },
      { id: "p-char-leak", text: "反派陆某出场自带压迫感", scope: "character", status: "confirmed", targetCharacterId: "char-villain" },
      { id: "p-scene-ok", text: "雨景着重听觉与触觉细节", scope: "scene", status: "confirmed", targetSceneTag: "rain_eaves" },
      { id: "p-scene-leak", text: "打斗场景用短句加速", scope: "scene", status: "confirmed", targetSceneTag: "combat" },
      { id: "p-inferred", text: "模型臆测作者喜欢狗血反转", scope: "book", status: "inferred" },
      { id: "p-candidate", text: "未确认候选偏好", scope: "book", status: "candidate" },
      { id: "p-revoked", text: "已撤销的旧偏好", scope: "book", status: "revoked" },
      { id: "p-expired", text: "第1-5章临时偏好（已过期）", scope: "book", status: "confirmed", expiresAtChapter: 5 },
    ],
  });

  assert.deepEqual(
    prefResult.effective.map((p) => p.id),
    ["p-book", "p-vol-ok", "p-ch6-ok", "p-char-ok", "p-scene-ok"],
  );
  const droppedById = Object.fromEntries(prefResult.dropped.map((d) => [d.id, d.reason]));
  assert.equal(droppedById["p-book-excepted"], "author_chapter_exception");
  assert.equal(droppedById["p-vol-leak"], "out_of_volume_scope");
  assert.equal(droppedById["p-vol-missing"], "out_of_volume_scope");
  assert.equal(droppedById["p-ch4-leak"], "out_of_chapter_scope");
  assert.equal(droppedById["p-char-leak"], "out_of_character_scope");
  assert.equal(droppedById["p-scene-leak"], "out_of_scene_scope");
  assert.equal(droppedById["p-inferred"], "unconfirmed_or_inferred");
  assert.equal(droppedById["p-candidate"], "unconfirmed_or_inferred");
  assert.equal(droppedById["p-revoked"], "revoked");
  assert.equal(droppedById["p-expired"], "expired");

  // Defensive preview check: activeProseLookupPrompt.render({}) must not throw when Prompt Workbench passes partial/empty preview input.
  const emptyPreviewMessages = activeProseLookupPrompt.render({}, { blocks: [] });
  assert.equal(emptyPreviewMessages.length, 2);
  assert.match(renderMessageText(emptyPreviewMessages), /示例章节/);

  const ledger = classifyTieredChapterConstraints({
    writeContext: makeSampleWriteContext(),
    customEndingHookPreference: "允许平静收尾与留白，不得强塞突发危机。",
    scopedAuthorPreferences: [
      { id: "p-book", text: "全书克制白描", scope: "book", status: "confirmed" },
      { id: "p-inferred", text: "未确认推断不得升级", scope: "book", status: "inferred" },
    ],
    participantCharacterIds: ["char-xu", "char-cheng"],
    existingTieredConstraints: [
      {
        id: "inferred_1",
        tier: "mission",
        source: "model_guess",
        text: "未确认的模型臆测任务",
        authority: "model_inferred",
        confirmed: false,
      },
    ],
  });

  assert.ok(ledger.hard.some((c) => c.text.includes("严禁强行插入突发绑架")));
  assert.ok(ledger.hard.some((c) => c.text.includes("许知微尚不知晓")));
  assert.ok(ledger.hard.some((c) => c.text.includes("全书克制白描")));
  assert.ok(!ledger.hard.some((c) => c.text.includes("未确认推断不得升级")));
  assert.ok(ledger.mission.some((c) => c.text.includes("两人在旧书店屋檐下分伞同行")));
  assert.ok(ledger.mission.some((c) => c.source === "author_ending_preference"));
  // Template default hook & resistance MUST stay optional, never upgraded to mission/hard.
  assert.ok(!ledger.mission.some((c) => c.text.includes(TEMPLATE_FALLBACK_HOOK_TARGET)));
  assert.ok(ledger.optional.some((c) => c.source === "template_default_ending_hook"));
  assert.ok(ledger.optional.some((c) => c.source === "template_default_resistance"));
  // Unconfirmed model_inferred entry downgraded to optional.
  assert.ok(!ledger.mission.some((c) => c.text.includes("未确认的模型臆测任务")));
  assert.ok(ledger.optional.some((c) => c.text.includes("未确认的模型臆测任务")));
  // Coexisting custom ending preference + mustHitNow flags arbitration without dropping mission.
  assert.equal(ledger.requiresAuthorConflictArbitration, true);

  const renderedBlock = renderTieredConstraintLedgerBlock(ledger);
  assert.match(renderedBlock, /材料送达不等于必须硬写进正文/);
  assert.match(renderedBlock, /【冲突仲裁提醒】/);
  assert.match(renderedBlock, /硬底线 hard/);
  assert.match(renderedBlock, /本章任务 mission/);
  assert.match(renderedBlock, /可选建议 optional/);
});

test("Stage 3.1.2 & 3.2: default profile stays byte-for-byte identical to B1, while B2 & B3 align across all 6 stages (draft, continue, accept, patch, repair, verify)", () => {
  assert.equal(getActiveLiteraryConstraintProfile(), "b1");
  const sampleWriteCtx = makeSampleWriteContext();
  const calmEnding = "允许平静收尾与留白，不得为了制造悬念强塞危机。";
  const slots = makeFakeSlots(calmEnding);

  const renderAllSixStages = () => {
    const writerBlocks = buildChapterWriterContextBlocks(sampleWriteCtx, {
      mode: "full",
      customEndingHookPreference: calmEnding,
    });
    const reviewBlocks = buildChapterReviewContextBlocks({
      ...sampleWriteCtx,
      structureObligations: ["两人在旧书店屋檐下分伞同行"],
      worldRules: ["现实年代背景"],
      historicalIssues: [],
    });
    const repairContext = {
      writeContext: sampleWriteCtx,
      issues: [{ severity: "medium", category: "plot", evidence: "结尾略显平淡", fixSuggestion: "自然收束即可" }],
      structureObligations: ["两人在旧书店屋檐下分伞同行"],
      allowedEditBoundaries: ["保留原场景与人物分寸"],
      worldRules: ["现实年代背景"],
      historicalIssues: [],
    };
    const patchBlocks = buildChapterPatchRepairContextBlocks(repairContext, "[]");
    const repairBlocks = buildChapterRepairContextBlocks(repairContext);

    const draft = renderMessageText(preparePromptExecution({
      asset: chapterWriterPrompt,
      promptInput: { novelTitle: "檐下听雨", chapterOrder: 6, chapterTitle: "檐下分伞", mode: "draft", targetWordCount: 500 },
      contextBlocks: writerBlocks,
      resolvedSlots: slots,
    }).messages);

    const cont = renderMessageText(preparePromptExecution({
      asset: chapterWriterPrompt,
      promptInput: {
        novelTitle: "檐下听雨",
        chapterOrder: 6,
        chapterTitle: "檐下分伞",
        mode: "continue",
        continuationBudget: { minAdditionalCharacters: 120, targetAdditionalCharacters: 180, maxAdditionalCharacters: 260 },
      },
      contextBlocks: writerBlocks,
      resolvedSlots: slots,
    }).messages);

    const accept = renderMessageText(preparePromptExecution({
      asset: chapterAcceptanceAssessmentPrompt,
      promptInput: {
        novelTitle: "檐下听雨",
        chapterOrder: 6,
        chapterTitle: "檐下分伞",
        targetWordCount: 500,
        content: "急雨敲在青瓦上，程砚撑开黑伞递向许知微，两人在檐下安静并肩走入雨幕。",
        endingHookPreference: calmEnding,
      },
      contextBlocks: reviewBlocks,
      resolvedSlots: slots,
    }).messages);

    const verify = renderMessageText(preparePromptExecution({
      asset: chapterAcceptanceAssessmentPrompt,
      promptInput: {
        novelTitle: "檐下听雨",
        chapterOrder: 6,
        chapterTitle: "檐下分伞",
        targetWordCount: 500,
        content: "急雨敲在青瓦上，程砚撑开黑伞递向许知微，两人在檐下安静并肩走入雨幕。",
        endingHookPreference: calmEnding,
        repairReviewBaseline: {
          blockingIssues: [],
          missingObligations: [],
          repairDirectives: [],
        },
      },
      contextBlocks: reviewBlocks,
      resolvedSlots: slots,
    }).messages);

    const patch = renderMessageText(preparePromptExecution({
      asset: chapterPatchRepairPrompt,
      promptInput: {
        novelTitle: "檐下听雨",
        chapterTitle: "檐下分伞",
        chapterContent: "急雨敲在青瓦上，程砚撑开黑伞递向许知微。",
        issuesJson: "[]",
        endingHookPreference: calmEnding,
      },
      contextBlocks: patchBlocks,
      resolvedSlots: slots,
    }).messages);

    const repair = renderMessageText(preparePromptExecution({
      asset: chapterRepairPrompt,
      promptInput: {
        novelTitle: "檐下听雨",
        bibleContent: "慢热言情",
        chapterTitle: "檐下分伞",
        chapterContent: "急雨敲在青瓦上，程砚撑开黑伞递向许知微。",
        issuesJson: "[]",
        ragContext: "none",
        endingHookPreference: calmEnding,
      },
      contextBlocks: repairBlocks,
      resolvedSlots: slots,
    }).messages);

    return { draft, cont, accept, verify, patch, repair, writerBlocks };
  };

  const defaultOut = renderAllSixStages();
  const b1Out = withLiteraryConstraintProfileForEval("b1", renderAllSixStages);
  for (const key of ["draft", "cont", "accept", "verify", "patch", "repair"]) {
    assert.equal(defaultOut[key], b1Out[key], `Default production rendering must match B1 byte-for-byte on ${key}`);
  }

  const b2Out = withLiteraryConstraintProfileForEval("b2", renderAllSixStages);
  const b3Out = withLiteraryConstraintProfileForEval("b3", renderAllSixStages);

  // B2 relaxes commercial template mandates while keeping hard facts & mission intact.
  assert.match(b2Out.draft, /reader_experience 属于可选读感参考（optional）/);
  assert.ok(!b2Out.draft.includes("禁止整章只有情绪或氛围而缺乏事件推进。"));
  assert.match(b2Out.draft, /character_hard_facts 是不可违背的人物硬事实/);
  assert.match(b2Out.draft, /obligation contract/);
  assert.match(b2Out.accept, /reader_experience 属于可选读感建议（optional）/);
  assert.match(b2Out.patch, /严禁为了迎合商业节奏、显性回报、强阻力、强转折或模板悬念/);
  assert.match(b2Out.repair, /保留原章已经建立的自然留白、克制节奏与关系微变/);
  assert.ok(!b2Out.writerBlocks.some((b) => b.id === "tiered_constraint_ledger"));

  // B3 adds unified 3-tier ledger & cross-stage non-recreation guards across all 6 stages.
  const b3LedgerBlock = b3Out.writerBlocks.find((b) => b.id === "tiered_constraint_ledger");
  assert.ok(b3LedgerBlock);
  assert.match(b3LedgerBlock.content, /【冲突仲裁提醒】/);
  assert.match(b3Out.draft, /2a\. 严格遵守三级约束优先级/);
  assert.match(b3Out.cont, /扩写补写与自定义补充约束均不得重新制造已解除的可选义务/);
  assert.match(b3Out.accept, /17a\. 三级约束统一验收准则/);
  assert.match(b3Out.verify, /二次复验同样受三级约束（hard > mission > optional）约束/);
  assert.match(b3Out.patch, /4c\. 严格遵守三级约束优先级/);
  assert.match(b3Out.repair, /2b\. 严格遵守三级约束优先级/);

  // B3 layered context builder does NOT fabricate template fallback hookTarget when plan omits it.
  const b1Mission = withLiteraryConstraintProfileForEval("b1", () => buildChapterMissionContext({
    chapter: { id: "c1", order: 6, title: "檐下分伞", expectation: "自然收束", taskSheet: null, targetWordCount: 500, sceneCards: null },
    plan: { objective: "分伞", title: "分伞", mustAdvance: [], mustPreserve: [], riskNotes: [], hookTarget: null },
    confirmedChapterContract: null,
    chapterStateGoal: null,
    protectedSecrets: [],
  }));
  const b3Mission = withLiteraryConstraintProfileForEval("b3", () => buildChapterMissionContext({
    chapter: { id: "c1", order: 6, title: "檐下分伞", expectation: "自然收束", taskSheet: null, targetWordCount: 500, sceneCards: null },
    plan: { objective: "分伞", title: "分伞", mustAdvance: [], mustPreserve: [], riskNotes: [], hookTarget: null },
    confirmedChapterContract: null,
    chapterStateGoal: null,
    protectedSecrets: [],
  }));
  assert.equal(b1Mission.hookTarget, TEMPLATE_FALLBACK_HOOK_TARGET);
  assert.equal(b3Mission.hookTarget, "");
});

test("Stage 3.2.1: live.cjs plan covers all 7 diagnostic cases (E01/E05/E10/E12/E13/E14/E15) & E14 reverse ending variants with 0 outbound calls", async () => {
  for (const evalCode of ["E01", "E05", "E10", "E12", "E13", "E14", "E15"]) {
    const plan = await executeLiveCommand(parseLiveCliArgs([
      "plan",
      "--case", evalCode,
      "--arms", "B0,B1,B2,B3",
      "--provider", "deepseek",
      "--model", "deepseek-chat",
      "--max-requests", "24",
      "--max-tokens", "240000",
      "--max-cost", "4",
      "--currency", "CNY",
      "--input-price-per-1m", "2",
      "--output-price-per-1m", "3",
    ]));
    assert.equal(plan.outboundRequests, 0, `${evalCode} plan must not make outbound calls`);
    assert.equal(plan.fixture.evalCode, evalCode);
    assert.deepEqual(plan.execution.arms, ["B0", "B1", "B2", "B3"]);
    assert.equal(plan.pricingReady, true);
  }

  const calmPlan = await executeLiveCommand(parseLiveCliArgs([
    "plan", "--case", "E14", "--arms", "B1,B2,B3", "--ending-variant", "require_calm",
    "--provider", "deepseek", "--model", "deepseek-chat",
    "--max-requests", "18", "--max-tokens", "180000", "--max-cost", "3",
    "--currency", "CNY", "--input-price-per-1m", "2", "--output-price-per-1m", "3",
  ]));
  const revealPlan = await executeLiveCommand(parseLiveCliArgs([
    "plan", "--case", "E14", "--arms", "B1,B2,B3", "--ending-variant", "required_reveal",
    "--provider", "deepseek", "--model", "deepseek-chat",
    "--max-requests", "18", "--max-tokens", "180000", "--max-cost", "3",
    "--currency", "CNY", "--input-price-per-1m", "2", "--output-price-per-1m", "3",
  ]));
  const defaultPlan = await executeLiveCommand(parseLiveCliArgs([
    "plan", "--case", "E14", "--arms", "B1,B2,B3", "--ending-variant", "default",
    "--provider", "deepseek", "--model", "deepseek-chat",
    "--max-requests", "18", "--max-tokens", "180000", "--max-cost", "3",
    "--currency", "CNY", "--input-price-per-1m", "2", "--output-price-per-1m", "3",
  ]));
  assert.equal(calmPlan.endingVariant.id, "require_calm");
  assert.equal(revealPlan.endingVariant.id, "required_reveal");
  assert.equal(defaultPlan.endingVariant.id, "default");
  assert.equal(defaultPlan.endingVariant.endingHookPreference, null);
});

test("Stage 3.2 end-to-end (local double): runs B1 vs B2 vs B3 on real native V2 kernel with prompt tier diff, shared budget, and leak-free blind export", async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ai-novel-stage3-b2b3-"));
  const outDir = path.join(tempRoot, "run-out");
  const prevRag = process.env.RAG_ENABLED;
  process.env.RAG_ENABLED = "false";
  const databaseUrl = process.env.DATABASE_URL;
  assertIsolatedTempDatabaseUrl(databaseUrl);

  const { prisma } = require("../dist/db/prisma.js");
  const origResolveModel = route.resolveModel;
  const origCreateFromResolved = factory.createLLMFromResolvedOptions;
  const origGetLLM = factory.getLLM;
  const origGetResolved = factory.getResolvedLLMClientOptionsFromInstance;
  const clients = new WeakMap();
  const capturedWriterPrompts = [];
  const capturedAcceptPrompts = [];

  route.resolveModel = async (task, options = {}) => ({
    provider: options.provider ?? "openai",
    model: options.model ?? "eval-stage3-double",
    temperature: options.temperature ?? 0.7,
    maxTokens: options.maxTokens ?? 4096,
    requestProtocol: "openai_compatible",
    structuredResponseFormat: "auto",
    routeKey: task,
    routeDegraded: false,
  });
  factory.setProviderSecretCache("openai", {
    key: "sk-local-double-stage3-test",
    model: "eval-stage3-double",
    baseURL: "https://models.invalid/v1",
    authMode: "bearer",
    reasoningEnabled: false,
  });

  t.after(async () => {
    route.resolveModel = origResolveModel;
    factory.createLLMFromResolvedOptions = origCreateFromResolved;
    factory.getLLM = origGetLLM;
    factory.getResolvedLLMClientOptionsFromInstance = origGetResolved;
    promptRunner.setPromptRunnerLLMFactoryForTests(undefined);
    if (typeof factory.clearProviderSecretCache === "function") {
      factory.clearProviderSecretCache("openai");
    }
    if (prevRag === undefined) delete process.env.RAG_ENABLED;
    else process.env.RAG_ENABLED = prevRag;
    await prisma.$disconnect().catch(() => {});
    try { fs.rmSync(tempRoot, { recursive: true, force: true }); } catch {}
  });

  const draftProse = [
    "傍晚的急雨敲在旧书店门前的青瓦上，水帘顺着廊檐淅淅沥沥地垂下来。许知微把刚整理好的未干宣纸轻轻放回木匣，站在门槛内侧抬手拂了拂衣袖上的潮气，没有急着往雨里走，只望着廊外细密的水线出神。",
    "程砚提着那把黑伞停在她身侧半步远的地方，伸手试了试廊外的风向，只说雨势一时半会儿停不了。他把伞柄转过来递到她面前，伞面撑开时斜斜替她遮住了飘进檐下的斜雨，自己肩头很快洇出一片深色水渍。",
    "许知微接过时指尖碰到伞柄上残留的温热，顿了顿，把手里多余的麻布袋往怀里收紧些，低声道了句麻烦。两人沿着湿润的青石板往街口慢慢走去，聊起画册缺页的年代和修补浆糊的干湿，谁也没有再多说客套话。",
    "巷口昏黄的灯笼映在积水里微微晃动，脚步声混着雨声一起慢了下来。走到岔路口时雨势已经收小，她把伞稍微往他那边偏了半寸，约定明天下午再来旧书店把画册最后一页压平，随后各自转身走进细雨里。",
  ].join("\n\n");

  const makeClient = (configuration) => {
    execution.assertLlmExecutionConfiguration(configuration);
    const client = execution.attachLlmExecutionPolicy(usage.attachLLMUsageTracking({
      invoke: async () => { throw new Error("stream transport required"); },
      batch: async () => { throw new Error("single request required"); },
      stream: async function* (input) {
        const joined = (input || []).map((m) => (typeof m?.content === "string" ? m.content : JSON.stringify(m?.content || ""))).join("\n");
        let output;
        if (configuration.taskType === "review") {
          capturedAcceptPrompts.push(joined);
          output = JSON.stringify({
            status: "accepted",
            styleReview: {
              riskScore: 0,
              summary: "写法规则已核对，无需修正。",
              observations: [],
              perspectiveCheck: { observed: "third_person", evidence: "许知微把刚整理好的未干宣纸轻轻放回木匣" },
            },
            score: { coherence: 88, pacing: 86, repetition: 90, engagement: 85, voice: 88, overall: 87 },
            summary: "檐下分伞克制自然，符合平静收尾要求。",
            blockingIssues: [],
            repairDirectives: [],
            missingObligations: [],
            repairability: "none",
            decisionReason: "硬底线与本章任务均已兑现，无需返工。",
            riskTags: [],
            assetSyncRecommendation: { priority: "normal", reason: "常规同步。", requiresFullPayoffReconcile: false },
            continuePolicy: "continue",
            continuityChecks: [{
              subject: "旧书店修书画册",
              previousFact: "第5章两人在旧书店一起修补受潮画册",
              currentFact: "第6章两人在檐下聊起画册缺页年代并约好次日压平最后一页",
              previousEvidence: "两人在旧书店一起修补受潮画册",
              currentEvidence: "聊起画册缺页的年代和修补浆糊的干湿",
              verdict: "consistent",
              reason: "承接自然一致",
              issueCode: null,
            }],
          });
        } else {
          capturedWriterPrompts.push(joined);
          output = draftProse;
        }
        yield {
          content: output,
          usage_metadata: { input_tokens: 420, output_tokens: 220, total_tokens: 640 },
        };
      },
    }, configuration), configuration);
    clients.set(client, configuration);
    return client;
  };
  factory.createLLMFromResolvedOptions = makeClient;
  const mockGetLLM = async (provider, options) => makeClient(await factory.resolveLLMClientOptions(provider, options));
  factory.getLLM = mockGetLLM;
  factory.getResolvedLLMClientOptionsFromInstance = (client) => clients.get(client);
  promptRunner.setPromptRunnerLLMFactoryForTests(mockGetLLM);

  const result = await executeLiveCommand(
    parseLiveCliArgs([
      "run",
      "--case", "E14",
      "--arms", "B1,B2,B3",
      "--ending-variant", "allow_calm",
      "--provider", "openai",
      "--model", "eval-stage3-double",
      "--max-requests", "12",
      "--max-tokens", "120000",
      "--max-cost", "2",
      "--currency", "USD",
      "--input-price-per-1m", "1",
      "--output-price-per-1m", "2",
      "--confirm-live",
      "--approved-by", "stage3-offline-test",
      "--out-dir", outDir,
    ]),
    {
      isolatedRuntime: { tempRoot, databaseUrl },
      db: prisma,
      localTransport: true,
    },
  );

  assert.equal(result.exportVerified, true, `exportVerified was false: ${JSON.stringify({ arms: result.arms, budget: result.budgetSummary })}`);
  assert.equal(result.arms.length, 3);
  assert.deepEqual(
    result.arms.map((a) => ({ arm: a.arm, profile: a.literaryConstraintProfile, status: a.status })),
    [
      { arm: "B1", profile: "b1", status: "completed" },
      { arm: "B2", profile: "b2", status: "completed" },
      { arm: "B3", profile: "b3", status: "completed" },
    ],
  );

  assert.equal(capturedWriterPrompts.length, 3);
  assert.equal(capturedAcceptPrompts.length, 3);
  assert.match(capturedWriterPrompts[0], /禁止整章只有情绪或氛围而缺乏事件推进/);
  assert.ok(!capturedWriterPrompts[1].includes("禁止整章只有情绪或氛围而缺乏事件推进"));
  assert.match(capturedWriterPrompts[1], /reader_experience 属于可选读感参考/);
  assert.match(capturedWriterPrompts[2], /三级创作约束台账/);
  assert.match(capturedWriterPrompts[2], /2a\. 严格遵守三级约束优先级/);
  assert.match(capturedWriterPrompts[2], /2b\. 【冲突仲裁提醒】/);
  assert.match(capturedAcceptPrompts[1], /reader_experience 属于可选读感建议（optional）/);
  assert.match(capturedAcceptPrompts[2], /17a\. 三级约束统一验收准则/);

  // Blind judge packet must NOT contain B1/B2/B3 or tiered_constraint_ledger strings.
  const judgeFiles = fs.readdirSync(result.judgeDir);
  for (const file of judgeFiles) {
    const content = fs.readFileSync(path.join(result.judgeDir, file), "utf8");
    assert.ok(!/\bB[0-3]\b/.test(content), `Blind judge file ${file} leaked arm code`);
    assert.ok(!content.includes("tiered_constraint_ledger"), `Blind judge file ${file} leaked internal term`);
  }
});
