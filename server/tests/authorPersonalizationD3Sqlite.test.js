require("../scripts/testing/sqlite-preload.cjs");
const assert = require("node:assert/strict");
const test = require("node:test");
const { prisma } = require("../dist/db/prisma.js");
const promptRunner = require("../dist/prompting/core/promptRunner.js");
const {
  proposeAuthorPreferencesFromEdits,
  confirmAuthorPreference,
  addAuthorPreferenceException,
  revokeAuthorPreference,
  resolveEffectiveAuthorPreferences,
  exportAuthorPreferences,
  formatAuthorPreferenceRuleForPrompt,
} = require("../dist/services/novel/personalization/index.js");
const { NovelDecisionService } = require("../dist/services/novel/NovelDecisionService.js");
const { novelContextReader } = require("../dist/services/novel/context/index.js");

async function cleanupNovel(novelId) {
  await prisma.creativeDecision.deleteMany({ where: { novelId } });
  await prisma.chapter.deleteMany({ where: { novelId } });
  await prisma.novel.deleteMany({ where: { id: novelId } });
}

test("D3 Author Personalization: 1 special edit or passive retention never auto-creates rules; repeated active edits extract confirmable candidates", async () => {
  const novelId = "d3-extract-novel";
  await cleanupNovel(novelId);
  await prisma.novel.create({ data: { id: novelId, title: "偏好提取测试书" } });

  let modelCallCount = 0;
  promptRunner.setPromptRunnerStructuredInvokerForTests(async () => {
    modelCallCount += 1;
    return {
      data: {
        candidates: [
          {
            dimension: "emotion",
            title: "用具体动作替代内心直白解释",
            ruleStatement: "表达人物悲伤或复杂情绪时优先使用具体日常动作，减少直接解释内心活动。",
            recommendedScope: "book",
            supportingExamples: [
              { beforeText: "他深吸一口气，眼神中闪过一丝复杂的情绪。", afterText: "他把烟掐了。", chapterOrder: 2 },
              { beforeText: "她的心中涌起一股难以言喻的悲伤。", afterText: "她洗了三遍那个已经干净的碗。", chapterOrder: 5 },
            ],
            possibleExceptionHint: "重大情绪爆发或独白场景可保留适量心理描写",
          },
        ],
      },
      tokenUsage: null,
      repairUsed: false,
      repairAttempts: 0,
      diagnostics: {},
    };
  });

  try {
    // 1. Single active edit + 3 passive retentions + 1 model auto-repair -> MUST NOT trigger extraction (0 model calls!)
    const insufficient = await proposeAuthorPreferencesFromEdits({
      novelId,
      observations: [
        { observationId: "o1", novelId, chapterOrder: 1, signalSource: "active_edit", beforeText: "A", afterText: "B" },
        { observationId: "o2", novelId, chapterOrder: 2, signalSource: "passive_retention", beforeText: "C", afterText: "C" },
        { observationId: "o3", novelId, chapterOrder: 3, signalSource: "passive_retention", beforeText: "D", afterText: "D" },
        { observationId: "o4", novelId, chapterOrder: 4, signalSource: "passive_retention", beforeText: "E", afterText: "E" },
        { observationId: "o5", novelId, chapterOrder: 5, signalSource: "model_auto_repair", beforeText: "F", afterText: "G" },
      ],
    });
    assert.equal(insufficient.eligibleActiveCount, 1);
    assert.equal(insufficient.ignoredPassiveCount, 4);
    assert.equal(insufficient.candidates.length, 0);
    assert.equal(modelCallCount, 0, "1 edit + passive retentions must never invoke extraction or create rules");

    // 2. Two active edits -> extracts confirmable candidate (still NOT persisted until explicit confirmation!)
    const proposed = await proposeAuthorPreferencesFromEdits({
      novelId,
      observations: [
        {
          observationId: "a1",
          novelId,
          chapterOrder: 2,
          signalSource: "active_edit",
          beforeText: "他深吸一口气，眼神中闪过一丝复杂的情绪。",
          afterText: "他把烟掐了。",
        },
        {
          observationId: "a2",
          novelId,
          chapterOrder: 5,
          signalSource: "active_edit",
          beforeText: "她的心中涌起一股难以言喻的悲伤。",
          afterText: "她洗了三遍那个已经干净的碗。",
        },
      ],
    });
    assert.equal(modelCallCount, 1);
    assert.equal(proposed.candidates.length, 1);
    assert.equal(proposed.candidates[0].dimension, "emotion");
    assert.equal(await prisma.creativeDecision.count({ where: { novelId } }), 0, "proposal must not persist before author confirmation");
  } finally {
    promptRunner.setPromptRunnerStructuredInvokerForTests(undefined);
    await cleanupNovel(novelId);
  }
});

test("D3 Scoped Resolution, Local Exception, Instant Revoke & Cross-Book Private Prose Isolation", async () => {
  const novelA = "d3-book-a";
  const novelB = "d3-book-b";
  await cleanupNovel(novelA);
  await cleanupNovel(novelB);

  await prisma.novel.createMany({
    data: [
      { id: novelA, title: "甲书" },
      { id: novelB, title: "乙书" },
    ],
  });
  const ch1A = await prisma.chapter.create({
    data: { id: `${novelA}-c1`, novelId: novelA, order: 1, title: "第1章", content: "甲书第1章原文不动。" },
  });

  try {
    // Confirm book-level plot rule + author_long_term dialogue rule on Book A
    const plotRule = await confirmAuthorPreference({
      novelId: novelA,
      dimension: "plot",
      title: "讨厌强行误会，偏爱因果反转",
      ruleStatement: "避免强行误会制造冲突，优先使用有前期铺垫的因果反转。",
      scope: "book",
      examples: [{ beforeText: "误会原句", afterText: "甲书私密改写正文", chapterOrder: 3 }],
    });

    const longTermRule = await confirmAuthorPreference({
      novelId: novelA,
      dimension: "dialogue",
      title: "对话多用潜台词",
      ruleStatement: "角色对话偏向潜台词与克制留白，避免解释性对白。",
      scope: "author_long_term",
      crossBookAllowed: true,
      examples: [{ beforeText: "解释对白", afterText: "甲书绝密私稿对白片段", chapterOrder: 4 }],
    });

    // Add local exception on plotRule for a specific scene ("deliberate_misunderstanding_scene")
    await addAuthorPreferenceException(plotRule.id, {
      sceneTag: "deliberate_misunderstanding_scene",
      note: "本场戏作者刻意安排误解推动后续愧疚线",
    });

    // In normal scene on Book A: both rules apply
    const normalSceneA = await resolveEffectiveAuthorPreferences({
      novelId: novelA,
      chapterOrder: 10,
      sceneTag: "rainy_dinner",
    });
    assert.equal(normalSceneA.effectiveRules.length, 2);

    // In exception scene on Book A: plotRule is suppressed cleanly while dialogue rule stays
    const exceptionSceneA = await resolveEffectiveAuthorPreferences({
      novelId: novelA,
      chapterOrder: 10,
      sceneTag: "deliberate_misunderstanding_scene",
    });
    assert.deepEqual(exceptionSceneA.suppressedByExceptionRuleIds, [plotRule.id]);
    assert.equal(exceptionSceneA.effectiveRules.length, 1);
    assert.equal(exceptionSceneA.effectiveRules[0].id, longTermRule.id);

    // Cross-book default OFF on Book B -> ZERO rules from Book A leak!
    const bookBDefault = await resolveEffectiveAuthorPreferences({
      novelId: novelB,
      chapterOrder: 1,
    });
    assert.equal(bookBDefault.effectiveRules.length, 0, "cross-book preferences must default OFF");

    // Cross-book opt-in ON on Book B -> ONLY authorized author_long_term applies, and private examples from Book A are stripped!
    const bookBOptIn = await resolveEffectiveAuthorPreferences({
      novelId: novelB,
      chapterOrder: 1,
      crossBookOptIn: true,
    });
    assert.equal(bookBOptIn.effectiveRules.length, 1);
    assert.equal(bookBOptIn.effectiveRules[0].id, longTermRule.id);
    assert.deepEqual(bookBOptIn.effectiveRules[0].examples, [], "private manuscript excerpts from Book A must never leak into Book B");
    assert.ok(!JSON.stringify(bookBOptIn).includes("甲书绝密私稿"));

    // Export sanitized portable preferences
    const exported = await exportAuthorPreferences({ novelId: novelA, stripManuscriptExcerpts: true });
    assert.equal(exported.length, 2);
    assert.ok(exported.every((r) => r.examples.length === 0));

    // Cross-novel revoke with wrong novelId must be denied
    const crossRevoked = await revokeAuthorPreference(plotRule.id, { novelId: novelB });
    assert.equal(crossRevoked, false, "revoking with mismatched novelId must fail");

    // Revoke plotRule -> zero residual in next chapter, old prose untouched!
    const revoked = await revokeAuthorPreference(plotRule.id, { novelId: novelA });
    assert.equal(revoked, true);
    const afterRevoke = await resolveEffectiveAuthorPreferences({ novelId: novelA, chapterOrder: 11 });
    assert.ok(!afterRevoke.effectiveRules.some((r) => r.id === plotRule.id));
    const ch1After = await prisma.chapter.findUnique({ where: { id: ch1A.id } });
    assert.equal(ch1After.content, "甲书第1章原文不动。");

    // Mainline CreativeDecision list must NOT leak raw D3 JSON or revoked rules;
    // F2 authorPreferencesReader must expose active confirmed preferences as readable text (zero raw JSON, zero revoked rules)
    const decisionService = new NovelDecisionService();
    const rawDecisions = await decisionService.list(novelA);
    assert.equal(rawDecisions.filter((d) => d.category === "author_preference_rule").length, 0);
    const f2Prefs = await novelContextReader.readAuthorPreferences({ novelId: novelA, chapterOrder: 11 });
    assert.equal(f2Prefs.data.confirmedDecisions.filter((d) => d.category === "author_preference_rule").length, 0);
    assert.equal(f2Prefs.completeness, "complete", "F2 reader must report complete when active confirmed D3 preference exists");
    assert.deepEqual(f2Prefs.missingReasons, []);
    assert.equal(f2Prefs.data.confirmedDecisions.length, 1);
    assert.equal(f2Prefs.data.confirmedDecisions[0].id, longTermRule.id);
    assert.equal(f2Prefs.data.confirmedDecisions[0].category, "author_preference:dialogue");
    assert.ok(f2Prefs.data.confirmedDecisions[0].content.includes("对话多用潜台词"));
    assert.ok(!f2Prefs.data.confirmedDecisions[0].content.includes("{"));
    assert.ok(!JSON.stringify(f2Prefs).includes("讨厌强行误会"), "revoked preference must not appear in F2 snapshot");
    assert.ok(f2Prefs.sources.some((s) => s.table === "CreativeDecision" && s.id === longTermRule.id));

    // Once all confirmed preferences are revoked, F2 returns partial with zero preferences
    await revokeAuthorPreference(longTermRule.id, { novelId: novelA });
    const f2PrefsEmpty = await novelContextReader.readAuthorPreferences({ novelId: novelA, chapterOrder: 11 });
    assert.equal(f2PrefsEmpty.completeness, "partial");
    assert.equal(f2PrefsEmpty.data.confirmedDecisions.length, 0);
  } finally {
    await cleanupNovel(novelA);
    await cleanupNovel(novelB);
  }
});

test("D3 Mainline production chain: confirmed preferences reach chapter planner and GenerationContextAssembler while raw JSON and revoked rules stay isolated", async () => {
  const { prepareChapterPlan } = require("../dist/services/planner/chapter/index.js");
  const { GenerationContextAssembler } = require("../dist/services/novel/runtime/GenerationContextAssembler.js");
  const { batchContextCache } = require("../dist/services/novel/runtime/BatchContextCache.js");
  const { buildChapterWriterContextBlocks, sanitizeWriterContextBlocks } = require("../dist/prompting/prompts/novel/chapterLayeredContext.js");
  const { chapterWriterPrompt } = require("../dist/prompting/prompts/novel/chapterWriter.prompts.js");
  const { resolvePromptContextBlocksForAsset } = require("../dist/prompting/context/promptContextResolution.js");
  const { plannerService } = require("../dist/services/planner/PlannerService.js");
  const { contextAssemblyService } = require("../dist/services/novel/production/ContextAssemblyService.js");
  const { ragServices } = require("../dist/services/rag/index.js");

  const novelId = "d3-mainline-chain-novel";
  await cleanupNovel(novelId);
  await prisma.character.deleteMany({ where: { novelId } });
  await prisma.novel.create({
    data: {
      id: novelId,
      title: "主链路偏好注入测试书",
      description: "测试章节规划与写章上下文偏好注入",
      estimatedChapterCount: 20,
    },
  });
  const ch2 = await prisma.chapter.create({
    data: {
      id: `${novelId}-c2`,
      novelId,
      order: 2,
      title: "第2章 暗潮",
      expectation: "主角察觉线索异常",
      content: "",
    },
  });
  await prisma.creativeDecision.create({
    data: {
      novelId,
      category: "pacing",
      content: "非偏好常规决策：保持悬疑推进节奏",
      importance: "normal",
    },
  });

  const activeRule = await confirmAuthorPreference({
    novelId,
    dimension: "dialogue",
    title: "克制潜台词",
    ruleStatement: "角色对白多用潜台词和停顿，少用解释性直白台词。",
    scope: "book",
    examples: [{ beforeText: "解释句", afterText: "绝密私稿例句", chapterOrder: 1 }],
  });
  const revokedRule = await confirmAuthorPreference({
    novelId,
    dimension: "plot",
    title: "已撤销的旧规则",
    ruleStatement: "这条规则已被作者撤销，绝不能进入规划或写章上下文。",
    scope: "book",
  });
  await revokeAuthorPreference(revokedRule.id, { novelId });

  const stubCanonicalState = {
    novelId,
    sourceSnapshotId: null,
    scopeLabel: "chapter:2",
    bookContract: {
      title: "主链路偏好注入测试书",
      genre: null,
      targetAudience: null,
      sellingPoint: null,
      first30ChapterPromise: null,
      toneGuardrails: [],
      hardConstraints: [],
    },
    worldState: null,
    characters: [],
    narrative: {
      currentChapterId: ch2.id,
      currentChapterOrder: 2,
      currentChapterGoal: "主角察觉线索异常",
      openConflicts: [],
      pendingPayoffs: [],
      urgentPayoffs: [],
      overduePayoffs: [],
      publicKnowledge: [],
      hiddenKnowledge: [],
      suspenseThreads: [],
    },
    timeline: [],
    createdAt: new Date().toISOString(),
  };
  const stubStateContext = {
    snapshot: stubCanonicalState,
    nextAction: "write_chapter",
    chapterStateGoal: null,
    localCharacters: [],
    localConflicts: [],
    localPayoffs: [],
    recentTimeline: [],
    protectedSecrets: [],
  };

  const origGetChapterPlan = plannerService.getChapterPlan;
  const origBuildState = contextAssemblyService.build;
  const origRagBuild = ragServices.hybridRetrievalService.buildContextBlockWithStatus;
  plannerService.getChapterPlan = async () => null;
  contextAssemblyService.build = async () => stubStateContext;
  ragServices.hybridRetrievalService.buildContextBlockWithStatus = async () => ({
    text: "",
    status: "empty",
    hitCount: 0,
  });

  try {
    // 1. Chapter Planner (readInputs + prepare) receives active preference in author_preferences block, NOT raw JSON or revoked rule
    const plannerDeps = {
      db: prisma,
      readBookPlan: async () => null,
      listArcPlans: async () => [],
      resolveStyleSummary: async () => "无",
      readPayoff: async () => ({
        summary: { totalCount: 0, pendingCount: 0, urgentCount: 0, overdueCount: 0, paidOffCount: 0, failedCount: 0, updatedAt: null },
        items: [],
        updatedAt: null,
      }),
      readDynamics: async () => null,
      buildStateContext: async () => stubStateContext,
    };

    const preparedWithPref = await prepareChapterPlan(novelId, ch2.id, {}, plannerDeps);
    const plannerDecisionsBlock = preparedWithPref.request.contextBlocks.find((b) => b.id === "recent_decisions");
    const plannerPrefsBlock = preparedWithPref.request.contextBlocks.find((b) => b.id === "author_preferences");
    assert.ok(plannerDecisionsBlock, "recent_decisions block should exist");
    assert.ok(plannerDecisionsBlock.content.includes("非偏好常规决策"));
    assert.ok(!plannerDecisionsBlock.content.includes("author_preference_rule"), "raw D3 category must not leak into recent_decisions");
    assert.ok(!plannerDecisionsBlock.content.includes("ruleStatement"), "raw D3 JSON must not leak into recent_decisions");
    assert.ok(plannerPrefsBlock, "author_preferences block must be injected into chapter planner when active preferences exist");
    assert.ok(plannerPrefsBlock.content.includes("克制潜台词"));
    assert.ok(plannerPrefsBlock.content.includes("角色对白多用潜台词和停顿"));
    assert.ok(!plannerPrefsBlock.content.includes("已撤销的旧规则"), "revoked preference must not enter chapter planner");
    assert.ok(!plannerPrefsBlock.content.includes("绝密私稿例句"), "raw examples JSON must not enter chapter planner");

    // 2. GenerationContextAssembler + chapterWriterPrompt receives active preference cleanly and isolates raw JSON / revoked rules
    batchContextCache.invalidate(novelId);
    const assembler = new GenerationContextAssembler();
    assembler.worldContextGateway = { getWorldContextBlock: async () => null };
    assembler.continuationService = {
      buildChapterContextPack: async () => ({
        enabled: false,
        sourceType: null,
        sourceId: null,
        sourceTitle: null,
        systemRule: "",
        humanBlock: "",
        antiCopyCorpus: [],
      }),
    };
    assembler.styleBindingService = {
      resolveForGeneration: async () => ({
        matchedBindings: [],
        compiledBlocks: null,
        effectiveStyleProfileId: null,
        taskStyleProfileId: null,
        activeSourceTargets: [],
        activeSourceLabels: [],
        globalAntiAiRuleIds: [],
        styleAntiAiRuleIds: [],
        sanitizedGenerationProfile: null,
      }),
    };

    const assembledWithPref = await assembler.assemble(novelId, ch2.id, {});
    assert.equal(
      assembledWithPref.contextPackage.creativeDecisions.filter((d) => d.category === "author_preference_rule").length,
      0,
      "creativeDecisions must not contain raw author_preference_rule rows",
    );
    assert.ok(
      assembledWithPref.contextPackage.creativeDecisions.some((d) => d.content.includes("非偏好常规决策")),
      "non-preference creative decisions remain intact",
    );
    const writeContext = assembledWithPref.contextPackage.chapterWriteContext;
    assert.equal(writeContext.authorPreferences.length, 1);
    assert.ok(writeContext.authorPreferences[0].includes("克制潜台词"));
    assert.ok(!JSON.stringify(writeContext.authorPreferences).includes("已撤销的旧规则"));
    assert.ok(!JSON.stringify(writeContext.authorPreferences).includes("绝密私稿例句"));

    const { allowedBlocks } = sanitizeWriterContextBlocks(buildChapterWriterContextBlocks(writeContext, { mode: "full" }));
    const writerPrefsBlock = allowedBlocks.find((b) => b.group === "author_preferences");
    assert.ok(writerPrefsBlock, "writer context blocks must include author_preferences when confirmed preferences exist");
    assert.ok(writerPrefsBlock.content.includes("克制潜台词"));

    const prefRequirement = chapterWriterPrompt.contextRequirements.find((item) => item.group === "author_preferences");
    assert.ok(prefRequirement, "chapterWriterPrompt must declare author_preferences in contextRequirements");
    const resolved = await resolvePromptContextBlocksForAsset({
      asset: chapterWriterPrompt,
      requirements: [prefRequirement],
      executionContext: {
        entrypoint: "chapter_pipeline",
        metadata: { chapterWriteContext: writeContext, chapterBlockMode: "full" },
      },
    });
    assert.equal(resolved.blocks.length, 1);
    assert.ok(resolved.blocks[0].content.includes("克制潜台词"));

    // 3. Revoking the active preference removes it immediately from BOTH planner and writer context
    await revokeAuthorPreference(activeRule.id, { novelId });
    const preparedAfterRevoke = await prepareChapterPlan(novelId, ch2.id, {}, plannerDeps);
    assert.equal(
      preparedAfterRevoke.request.contextBlocks.find((b) => b.id === "author_preferences"),
      undefined,
      "revoked preference must disappear from chapter planner immediately",
    );

    batchContextCache.invalidate(novelId);
    const assembledAfterRevoke = await assembler.assemble(novelId, ch2.id, {});
    assert.deepEqual(assembledAfterRevoke.contextPackage.chapterWriteContext.authorPreferences, []);
    const blocksAfterRevoke = buildChapterWriterContextBlocks(assembledAfterRevoke.contextPackage.chapterWriteContext, { mode: "full" });
    assert.equal(
      blocksAfterRevoke.find((b) => b.group === "author_preferences"),
      undefined,
      "revoked preference must disappear from writer context blocks immediately",
    );

    // 4. Regression: characterIds exception matching, strict `once` scope isolation, planner preferredGroups retention,
    //    and keeping acceptance review context blocks & cache identity isolated from soft authorPreferences.
    const { selectContextBlocks } = require("../dist/prompting/core/contextSelection.js");
    const { plannerChapterPlanPrompt } = require("../dist/prompting/prompts/planner/plannerPlan.prompts.js");
    const {
      buildChapterRepairContextBlocks,
      buildChapterReviewContextBlocks,
    } = require("../dist/prompting/prompts/novel/chapterLayeredContext.js");
    const { prepareAcceptancePromptInputs } = require("../dist/services/novel/runtime/acceptance/cacheIdentity.js");

    const charA = await prisma.character.create({
      data: {
        id: `${novelId}-char-a`,
        novelId,
        name: "陈默",
        role: "主角",
      },
    });
    const charB = await prisma.character.create({
      data: {
        id: `${novelId}-char-b`,
        novelId,
        name: "林晚",
        role: "配角",
      },
    });
    const ch3 = await prisma.chapter.create({
      data: {
        id: `${novelId}-c3`,
        novelId,
        order: 3,
        title: "第3章 独行",
        expectation: "林晚独自追查线索",
        content: "",
      },
    });

    const charExceptedRule = await confirmAuthorPreference({
      novelId,
      dimension: "emotion",
      title: "避免直白心理独白",
      ruleStatement: "情绪表达通过动作与物象呈现，不写长段心理独白。",
      scope: "book",
    });
    await addAuthorPreferenceException(charExceptedRule.id, {
      characterId: charA.id,
      note: "陈默内心崩塌戏允许保留内心独白",
    }, { novelId });

    // `once` rule for chapter 2 only + malformed `once` rule missing chapterOrder
    const onceCh2Rule = await confirmAuthorPreference({
      novelId,
      dimension: "language",
      title: "第2章短句压迫感",
      ruleStatement: "本章审讯对峙段统一使用短句节奏。",
      scope: "once",
      chapterOrder: 2,
    });
    // Rows written before target validation existed can still lack a chapter; the resolver must ignore them.
    const onceMissingOrderRule = await prisma.creativeDecision.create({
      data: {
        novelId,
        category: "author_preference_rule",
        content: JSON.stringify({
          novelId,
          dimension: "language",
          title: "缺章号一次性规则",
          ruleStatement: "缺少目标章号的 once 规则绝不能永久对全书生效。",
          scope: "once",
          chapterOrder: null,
          exceptions: [],
          examples: [],
          active: true,
        }),
      },
    });

    const charScopedRule = await confirmAuthorPreference({
      novelId,
      dimension: "dialogue",
      title: "陈默专属冷幽默台词",
      ruleStatement: "陈默出场时保持简短冷幽默的回应风格。",
      scope: "character",
      characterId: charA.id,
    });
    const charBScopedRule = await confirmAuthorPreference({
      novelId,
      dimension: "dialogue",
      title: "林晚专属克制对白",
      ruleStatement: "林晚出场时保持冷静简练的问询口吻。",
      scope: "character",
      characterId: charB.id,
    });

    // Direct resolver checks: characterIds suppresses character exception & matches character scope; once requires exact chapterOrder match
    const resolvedWithCharIds = await resolveEffectiveAuthorPreferences({
      novelId,
      chapterOrder: 2,
      characterIds: [charA.id],
    });
    assert.ok(
      resolvedWithCharIds.suppressedByExceptionRuleIds.includes(charExceptedRule.id),
      "character exception must match when caller passes characterIds array",
    );
    assert.ok(!resolvedWithCharIds.effectiveRules.some((r) => r.id === charExceptedRule.id));
    assert.ok(resolvedWithCharIds.effectiveRules.some((r) => r.id === charScopedRule.id), "character-scoped rule must match via characterIds");
    assert.ok(!resolvedWithCharIds.effectiveRules.some((r) => r.id === charBScopedRule.id), "absent character's character-scoped rule must not match");
    assert.ok(resolvedWithCharIds.effectiveRules.some((r) => r.id === onceCh2Rule.id), "once rule matches exact chapterOrder=2");
    assert.ok(!resolvedWithCharIds.effectiveRules.some((r) => r.id === onceMissingOrderRule.id), "once rule with null chapterOrder must never leak");

    const resolvedWholeBook = await resolveEffectiveAuthorPreferences({ novelId });
    assert.ok(
      !resolvedWholeBook.effectiveRules.some((r) => r.id === onceCh2Rule.id),
      "single-chapter once rule must NOT leak into whole-book queries without chapterOrder (e.g. SecondDraft multi-chapter plan)",
    );

    const buildDynamicsOverview = (chapterOrder) => ({
      novelId,
      currentVolume: {
        id: `${novelId}-vol-1`,
        title: "第一卷",
        sortOrder: 1,
        startChapterOrder: 1,
        endChapterOrder: 10,
        currentChapterOrder: chapterOrder,
      },
      summary: "第一卷动态角色安排",
      pendingCandidateCount: 0,
      characters: [
        {
          characterId: charA.id,
          name: charA.name,
          role: charA.role,
          castRole: "主角位",
          currentState: null,
          currentGoal: null,
          volumeRoleLabel: "主线推进者",
          volumeResponsibility: "第2章审讯线",
          isCoreInVolume: true,
          plannedChapterOrders: [2],
          appearanceCount: 1,
          lastAppearanceChapterOrder: 1,
          absenceSpan: 0,
          absenceRisk: "none",
          factionLabel: null,
          stanceLabel: null,
        },
        {
          characterId: charB.id,
          name: charB.name,
          role: charB.role,
          castRole: "关键配角",
          currentState: null,
          currentGoal: null,
          volumeRoleLabel: "暗线调查者",
          volumeResponsibility: "第3章独自查案",
          isCoreInVolume: true,
          plannedChapterOrders: [3],
          appearanceCount: 0,
          lastAppearanceChapterOrder: null,
          absenceSpan: 0,
          absenceRisk: "none",
          factionLabel: null,
          stanceLabel: null,
        },
      ],
      relations: [],
      candidates: [],
      factionTracks: [],
      assignments: [],
    });
    const plannerDepsWithDynamics = {
      ...plannerDeps,
      readDynamics: async (_novelId, opts) => buildDynamicsOverview(opts?.chapterOrder ?? 2),
    };

    // Chapter 2: ONLY 陈默 (charA) is scheduled to appear; 林晚 (charB) is in the full-book roster & core in volume, but only scheduled for chapter 3.
    batchContextCache.invalidate(novelId);
    const preparedCh2WithException = await prepareChapterPlan(novelId, ch2.id, {}, plannerDepsWithDynamics);
    const plannerPrefBlockCh2 = preparedCh2WithException.request.contextBlocks.find((b) => b.id === "author_preferences");
    assert.ok(plannerPrefBlockCh2, "once rule and charA rule for chapter 2 should reach chapter planner");
    assert.ok(plannerPrefBlockCh2.content.includes("第2章短句压迫感"));
    assert.ok(plannerPrefBlockCh2.content.includes("陈默专属冷幽默台词"));
    assert.ok(
      !plannerPrefBlockCh2.content.includes("林晚专属克制对白"),
      "character-scoped rule for charB (in book roster, not appearing in chapter 2) must NOT leak into chapter 2 planner",
    );
    assert.ok(!plannerPrefBlockCh2.content.includes("避免直白心理独白"), "characterIds exception must suppress rule in chapter 2 planner when charA appears");
    assert.ok(!plannerPrefBlockCh2.content.includes("缺章号一次性规则"));

    // Chapter 3: ONLY 林晚 (charB) is scheduled to appear; 陈默 (charA) is in the full-book roster & core in volume, but does NOT appear in chapter 3.
    const preparedCh3AbsentCharA = await prepareChapterPlan(novelId, ch3.id, {}, plannerDepsWithDynamics);
    const plannerPrefBlockCh3 = preparedCh3AbsentCharA.request.contextBlocks.find((b) => b.id === "author_preferences");
    assert.ok(plannerPrefBlockCh3, "book rule and charB rule must reach chapter 3 planner");
    assert.ok(
      plannerPrefBlockCh3.content.includes("避免直白心理独白"),
      "character-level exception for absent charA must NOT suppress book rule in chapter 3 planner",
    );
    assert.ok(
      plannerPrefBlockCh3.content.includes("林晚专属克制对白"),
      "character-scoped rule for appearing charB must apply in chapter 3 planner",
    );
    assert.ok(
      !plannerPrefBlockCh3.content.includes("陈默专属冷幽默台词"),
      "character-scoped rule for absent charA must NOT leak into chapter 3 planner",
    );
    assert.ok(!plannerPrefBlockCh3.content.includes("第2章短句压迫感"));

    // Chapter 3 with NO structured participants yet (readDynamics returns null):
    // full-book roster must NOT trigger charA's exception or inject any character-scoped rules.
    const preparedCh3NoParticipants = await prepareChapterPlan(novelId, ch3.id, {}, plannerDeps);
    const plannerPrefBlockCh3Empty = preparedCh3NoParticipants.request.contextBlocks.find((b) => b.id === "author_preferences");
    assert.ok(plannerPrefBlockCh3Empty, "book rule must still apply when chapter participants are unknown");
    assert.ok(
      plannerPrefBlockCh3Empty.content.includes("避免直白心理独白"),
      "full-book roster must NOT suppress book rule via charA exception when chapter has no confirmed participants",
    );
    assert.ok(
      !plannerPrefBlockCh3Empty.content.includes("陈默专属冷幽默台词"),
      "charA character-scoped rule must NOT leak from full-book roster when chapter has no confirmed participants",
    );
    assert.ok(
      !plannerPrefBlockCh3Empty.content.includes("林晚专属克制对白"),
      "charB character-scoped rule must NOT leak from full-book roster when chapter has no confirmed participants",
    );

    // Under tight planner budget (2400 tokens) with heavy non-preferred higher-priority blocks,
    // plannerChapterPlanPrompt.contextPolicy.preferredGroups must retain author_preferences!
    const saturatedBlocks = [
      ...preparedCh2WithException.request.contextBlocks,
      {
        id: "heavy_book_bible",
        group: "book_bible",
        priority: 92,
        required: false,
        estimatedTokens: 2000,
        allowSummary: false,
        content: "超长作品圣经占位内容".repeat(300),
      },
    ];
    const plannerSelection = selectContextBlocks(saturatedBlocks, plannerChapterPlanPrompt.contextPolicy);
    assert.ok(
      plannerSelection.selectedBlocks.some((b) => b.group === "author_preferences"),
      "plannerChapterPlanPrompt must prioritize author_preferences ahead of non-preferred blocks under tight budget",
    );

    // Provide a chapter plan listing 陈默 as participant so GenerationContextAssembler resolves resourceCharacterIds=[charA.id]
    plannerService.getChapterPlan = async (_novelId, targetChapterId) => ({
      id: `${novelId}-plan-${targetChapterId}`,
      novelId,
      chapterId: targetChapterId,
      level: "chapter",
      title: targetChapterId === ch3.id ? "第3章计划" : "第2章计划",
      objective: targetChapterId === ch3.id ? "林晚独自追查线索" : "主角察觉线索异常",
      planRole: "progress",
      phaseLabel: "试探期",
      hookTarget: "线索反转",
      participantsJson: JSON.stringify(targetChapterId === ch3.id ? ["林晚"] : ["陈默"]),
      revealsJson: "[]",
      riskNotesJson: "[]",
      mustAdvanceJson: "[]",
      mustPreserveJson: "[]",
      sourceIssueIdsJson: "[]",
      replannedFromPlanId: null,
      rawPlanJson: null,
      status: "active",
      scenes: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    batchContextCache.invalidate(novelId);
    const assembledCh2WithException = await assembler.assemble(novelId, ch2.id, {});
    const ch2WriteCtx = assembledCh2WithException.contextPackage.chapterWriteContext;
    assert.ok(ch2WriteCtx.authorPreferences.some((p) => p.includes("第2章短句压迫感")));
    assert.ok(ch2WriteCtx.authorPreferences.some((p) => p.includes("陈默专属冷幽默台词")));
    assert.ok(!ch2WriteCtx.authorPreferences.some((p) => p.includes("林晚专属克制对白")));
    assert.ok(!ch2WriteCtx.authorPreferences.some((p) => p.includes("避免直白心理独白")), "characterIds exception must suppress rule in GenerationContextAssembler");
    assert.ok(!ch2WriteCtx.authorPreferences.some((p) => p.includes("缺章号一次性规则")));

    // Consistency check on Chapter 3: planner and writer both see book rule + charB rule, and NEITHER suppresses book rule or injects charA rule
    batchContextCache.invalidate(novelId);
    const assembledCh3AbsentCharA = await assembler.assemble(novelId, ch3.id, {});
    const ch3WriteCtx = assembledCh3AbsentCharA.contextPackage.chapterWriteContext;
    assert.ok(ch3WriteCtx.authorPreferences.some((p) => p.includes("避免直白心理独白")), "writer must keep book rule when charA is absent in chapter 3");
    assert.ok(ch3WriteCtx.authorPreferences.some((p) => p.includes("林晚专属克制对白")), "writer must include charB rule in chapter 3");
    assert.ok(!ch3WriteCtx.authorPreferences.some((p) => p.includes("陈默专属冷幽默台词")), "writer must exclude absent charA rule in chapter 3");
    const extractPlannerPrefLines = (block) => block.content
      .replace(/^[^：]*：/, "")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.startsWith("- "))
      .map((line) => line.slice(2));
    assert.deepEqual(
      extractPlannerPrefLines(plannerPrefBlockCh2),
      ch2WriteCtx.authorPreferences,
      "planner and writer must resolve identical author preferences for chapter 2",
    );
    assert.deepEqual(
      extractPlannerPrefLines(plannerPrefBlockCh3),
      ch3WriteCtx.authorPreferences,
      "planner and writer must resolve identical author preferences for chapter 3",
    );

    // Consistency check when Chapter 3 has NO participants on both sides:
    plannerService.getChapterPlan = async () => null;
    batchContextCache.invalidate(novelId);
    const assembledCh3NoParticipants = await assembler.assemble(novelId, ch3.id, {});
    assert.deepEqual(
      extractPlannerPrefLines(plannerPrefBlockCh3Empty),
      assembledCh3NoParticipants.contextPackage.chapterWriteContext.authorPreferences,
      "planner and writer must resolve identical author preferences when chapter has no participants",
    );

    // Acceptance review context blocks & acceptance prompt inputs must NOT include soft author_preferences,
    // while repair context blocks continue to include them.
    const reviewBlocks = buildChapterReviewContextBlocks(assembledCh2WithException.contextPackage.chapterReviewContext);
    assert.equal(
      reviewBlocks.find((b) => b.group === "author_preferences"),
      undefined,
      "acceptance review context blocks must not inject soft author_preferences or perturb acceptance cache identity",
    );
    const repairBlocks = buildChapterRepairContextBlocks(assembledCh2WithException.contextPackage.chapterRepairContext);
    assert.ok(
      repairBlocks.some((b) => b.group === "author_preferences"),
      "repair context blocks should preserve confirmed author_preferences",
    );
    const acceptanceInputsWithPref = await prepareAcceptancePromptInputs({
      novelId,
      chapterId: ch2.id,
      novelTitle: "主链路偏好注入测试书",
      chapterTitle: ch2.title,
      chapterOrder: 2,
      content: "示例章节正文。",
      contextPackage: assembledCh2WithException.contextPackage,
    });
    assert.equal(
      acceptanceInputsWithPref.contextBlocks.find((b) => b.group === "author_preferences"),
      undefined,
      "prepareAcceptancePromptInputs must not include soft author_preferences",
    );
  } finally {
    plannerService.getChapterPlan = origGetChapterPlan;
    contextAssemblyService.build = origBuildState;
    ragServices.hybridRetrievalService.buildContextBlockWithStatus = origRagBuild;
    batchContextCache.invalidate(novelId);
    await prisma.character.deleteMany({ where: { novelId } });
    await cleanupNovel(novelId);
  }
});

function sceneCardsJson(titles) {
  return JSON.stringify({
    targetWordCount: 3000,
    lengthBudget: { targetWordCount: 3000, softMinWordCount: 2550, softMaxWordCount: 3450, hardMaxWordCount: 3750 },
    scenes: titles.map((title, index) => ({
      key: `scene_${index + 1}`,
      title,
      purpose: `推进${title}`,
      entryState: "进入",
      exitState: "离开",
      targetWordCount: 1000,
    })),
  });
}

async function withPreferenceServer(run) {
  const express = require("express");
  const { z } = require("zod");
  const { registerNovelV1StudioRoutes } = require("../dist/modules/novel/production/http/novelV1StudioRoutes.js");
  const { errorHandler } = require("../dist/middleware/errorHandler.js");
  const app = express();
  app.use(express.json());
  const router = express.Router();
  registerNovelV1StudioRoutes({ router, idParamsSchema: z.object({ id: z.string().trim().min(1) }) });
  app.use("/api/novels", router);
  app.use(errorHandler);
  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  try {
    await run(`http://127.0.0.1:${server.address().port}/api/novels`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function sendJson(url, method, body) {
  return fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

test("D3 narrow scopes without a target are rejected and never stored or widened to book", async () => {
  const novelId = "d3-target-required-novel";
  await cleanupNovel(novelId);
  await prisma.novel.create({ data: { id: novelId, title: "范围校验测试书" } });
  const base = { dimension: "emotion", title: "克制情绪", ruleStatement: "用动作表达情绪。" };
  const cases = [
    [{ scope: "scene" }, "serviceErrors:authorPreferenceSceneTagRequired"],
    [{ scope: "scene", sceneTag: "   " }, "serviceErrors:authorPreferenceSceneTagRequired"],
    [{ scope: "character" }, "serviceErrors:authorPreferenceCharacterRequired"],
    [{ scope: "character", characterId: "" }, "serviceErrors:authorPreferenceCharacterRequired"],
    [{ scope: "once" }, "serviceErrors:authorPreferenceChapterRequired"],
    [{ scope: "once", chapterOrder: null }, "serviceErrors:authorPreferenceChapterRequired"],
  ];
  try {
    await withPreferenceServer(async (baseUrl) => {
      for (const [target, key] of cases) {
        await assert.rejects(
          confirmAuthorPreference({ novelId, ...base, ...target }),
          (error) => error.statusCode === 400 && error.display === undefined && error.details.uiMessage.key === key,
        );
        const response = await sendJson(`${baseUrl}/${novelId}/v1/preferences/confirm`, "POST", { ...base, ...target });
        assert.equal(response.status, 400, JSON.stringify(target));
        assert.equal((await response.json()).uiMessage.key, key);
      }
    });
    assert.equal(await prisma.creativeDecision.count({ where: { novelId } }), 0, "rejected scopes must not be stored as book rules");
  } finally {
    await cleanupNovel(novelId);
  }
});

test("D3 character and scene preferences stay with their target and reach planner and writer through scene cards", async () => {
  const { deriveChapterSceneTags } = require("../dist/services/novel/personalization/index.js");
  const { prepareChapterPlan } = require("../dist/services/planner/chapter/index.js");

  const novelId = "d3-scene-target-novel";
  await cleanupNovel(novelId);
  await prisma.character.deleteMany({ where: { novelId } });
  await prisma.novel.create({ data: { id: novelId, title: "场景偏好测试书", estimatedChapterCount: 10 } });
  try {
    const cards = sceneCardsJson(["雨夜审讯", "走廊对话", "天台告别"]);
    const tags = deriveChapterSceneTags(cards);
    assert.ok(tags.includes("雨夜审讯") && tags.includes("推进雨夜审讯"));
    assert.ok(!tags.includes("scene_1"), "positional scene keys must not name a scene");
    assert.deepEqual(deriveChapterSceneTags("not json"), []);

    const chapter = await prisma.chapter.create({
      data: { id: `${novelId}-c1`, novelId, order: 1, title: "第1章", content: "", sceneCards: cards, targetWordCount: 3000 },
    });
    const characterA = await prisma.character.create({ data: { id: `${novelId}-a`, novelId, name: "陈默", role: "主角" } });
    const characterB = await prisma.character.create({ data: { id: `${novelId}-b`, novelId, name: "林晚", role: "配角" } });

    const sceneRule = await confirmAuthorPreference({
      novelId, dimension: "dialogue", title: "审讯短句", ruleStatement: "对白使用短句。", scope: "scene", sceneTag: " 雨夜审讯 ",
    });
    const otherSceneRule = await confirmAuthorPreference({
      novelId, dimension: "dialogue", title: "海边长句", ruleStatement: "对白舒缓。", scope: "scene", sceneTag: "海边重逢",
    });
    const characterRule = await confirmAuthorPreference({
      novelId, dimension: "character", title: "冷幽默", ruleStatement: "回应带冷幽默。", scope: "character", characterId: characterA.id,
    });

    const forA = await resolveEffectiveAuthorPreferences({ novelId, chapterOrder: 1, characterIds: [characterA.id] });
    assert.deepEqual(forA.effectiveRules.map((rule) => rule.id), [characterRule.id]);
    const forB = await resolveEffectiveAuthorPreferences({ novelId, chapterOrder: 1, characterIds: [characterB.id], sceneTags: tags });
    assert.deepEqual(forB.effectiveRules.map((rule) => rule.id), [sceneRule.id], "character A's rule must not resolve for character B");
    const unrelated = await resolveEffectiveAuthorPreferences({ novelId, chapterOrder: 2, sceneTag: "集市闲逛" });
    assert.deepEqual(unrelated.effectiveRules, []);

    const f2 = await novelContextReader.readAuthorPreferences({ novelId, chapterOrder: 1, sceneTags: tags });
    assert.deepEqual(f2.data.confirmedDecisions.map((item) => item.id), [sceneRule.id]);

    const plan = await prepareChapterPlan(novelId, chapter.id, {}, {
      db: prisma,
      readBookPlan: async () => null,
      listArcPlans: async () => [],
      resolveStyleSummary: async () => "无",
      readPayoff: async () => ({
        summary: { totalCount: 0, pendingCount: 0, urgentCount: 0, overdueCount: 0, paidOffCount: 0, failedCount: 0, updatedAt: null },
        items: [],
        updatedAt: null,
      }),
      readDynamics: async () => null,
      buildStateContext: async () => ({
        snapshot: {
          novelId,
          sourceSnapshotId: null,
          scopeLabel: "chapter:1",
          bookContract: {
            title: "场景偏好测试书", genre: null, targetAudience: null, sellingPoint: null,
            first30ChapterPromise: null, toneGuardrails: [], hardConstraints: [],
          },
          worldState: null,
          characters: [],
          narrative: {
            currentChapterId: chapter.id, currentChapterOrder: 1, currentChapterGoal: "审讯",
            openConflicts: [], pendingPayoffs: [], urgentPayoffs: [], overduePayoffs: [],
            publicKnowledge: [], hiddenKnowledge: [], suspenseThreads: [],
          },
          timeline: [],
          createdAt: new Date().toISOString(),
        },
        nextAction: "write_chapter",
        chapterStateGoal: null,
        protectedSecrets: [],
        recentTimeline: [],
      }),
    });
    const block = plan.request.contextBlocks.find((item) => item.id === "author_preferences");
    assert.ok(block.content.includes("审讯短句（仅限场景「雨夜审讯」）"), "scene rule reaches planning with its limit stated");
    assert.ok(!block.content.includes("海边长句"));
    assert.ok(!block.content.includes("冷幽默"), "no scheduled participant means no character rule");

    assert.equal(
      formatAuthorPreferenceRuleForPrompt(characterRule, { characterNames: new Map([[characterA.id, "陈默"]]) }),
      "[人物] 冷幽默（仅限角色「陈默」）：回应带冷幽默。",
    );
    assert.ok(otherSceneRule.id);
  } finally {
    await prisma.character.deleteMany({ where: { novelId } });
    await cleanupNovel(novelId);
  }
});

test("D3 management view lists every active rule and supports correction, exceptions, and revocation", async () => {
  const novelId = "d3-manage-novel";
  await cleanupNovel(novelId);
  await prisma.character.deleteMany({ where: { novelId } });
  await prisma.novel.create({ data: { id: novelId, title: "偏好管理测试书" } });
  await prisma.chapter.create({
    data: {
      id: `${novelId}-c2`, novelId, order: 2, title: "第2章", content: "旧稿保持原样。",
      sceneCards: sceneCardsJson(["雨夜审讯", "走廊对话", "天台告别"]), targetWordCount: 3000,
    },
  });
  const character = await prisma.character.create({ data: { id: `${novelId}-a`, novelId, name: "陈默", role: "主角" } });
  try {
    const base = { novelId, dimension: "plot", ruleStatement: "优先因果反转。" };
    const book = await confirmAuthorPreference({ ...base, title: "全书", scope: "book" });
    await confirmAuthorPreference({ ...base, title: "角色", scope: "character", characterId: character.id });
    await confirmAuthorPreference({ ...base, title: "场景", scope: "scene", sceneTag: "雨夜审讯" });
    await confirmAuthorPreference({ ...base, title: "单章", scope: "once", chapterOrder: 9 });
    await confirmAuthorPreference({ ...base, title: "长期", scope: "author_long_term" });

    await withPreferenceServer(async (baseUrl) => {
      const root = `${baseUrl}/${novelId}/v1/preferences`;
      const listing = async () => (await (await fetch(`${root}/managed?chapterOrder=2`)).json()).data;

      const first = await listing();
      assert.equal(first.totalActive, 5);
      assert.deepEqual(first.groups.map((group) => group.scope), ["book", "character", "scene", "once", "author_long_term"]);
      assert.deepEqual(first.characters, [{ id: character.id, name: "陈默" }]);
      assert.deepEqual(first.sceneTagOptions, ["雨夜审讯", "走廊对话", "天台告别"]);

      const effective = (await (await fetch(`${root}?chapterOrder=2`)).json()).data;
      assert.deepEqual(effective.effectiveRules.map((rule) => rule.title).sort(), ["全书", "长期"].sort());

      const corrected = await sendJson(`${root}/${book.id}`, "PATCH", { ruleStatement: "更正后的要求。" });
      assert.equal(corrected.status, 200);
      assert.equal((await corrected.json()).data.scope, "book");

      const emptyException = await sendJson(`${root}/${book.id}/exceptions`, "POST", { note: "没有对象" });
      assert.equal(emptyException.status, 400);
      assert.equal((await emptyException.json()).uiMessage.key, "serviceErrors:authorPreferenceExceptionTargetRequired");

      assert.equal((await sendJson(`${root}/${book.id}/exceptions`, "POST", { sceneTag: "雨夜审讯", note: "例外" })).status, 201);
      assert.equal((await sendJson(`${root}/${book.id}/exceptions/0`, "PUT", { chapterOrder: 2, note: "改为第2章" })).status, 200);
      let listed = (await listing()).groups[0].rules[0];
      assert.equal(listed.ruleStatement, "更正后的要求。");
      assert.deepEqual(listed.exceptions, [{ characterId: null, sceneTag: null, chapterOrder: 2, note: "改为第2章" }]);
      assert.equal((await sendJson(`${root}/${book.id}/exceptions/5`, "DELETE")).status, 404);
      assert.equal((await sendJson(`${root}/${book.id}/exceptions/0`, "DELETE")).status, 200);
      listed = (await listing()).groups[0].rules[0];
      assert.deepEqual(listed.exceptions, []);

      const foreign = await sendJson(`${baseUrl}/another-novel/v1/preferences/${book.id}`, "PATCH", { title: "越权" });
      assert.equal(foreign.status, 404);

      assert.equal((await sendJson(`${root}/${book.id}`, "DELETE")).status, 200);
      assert.equal((await listing()).totalActive, 4);
      assert.equal((await sendJson(`${root}/${book.id}`, "PATCH", { title: "已撤销" })).status, 404);
      assert.equal((await sendJson(`${root}/${book.id}/exceptions`, "POST", { chapterOrder: 2, note: "撤销后例外" })).status, 404);
    });
    const chapter = await prisma.chapter.findUnique({ where: { id: `${novelId}-c2` } });
    assert.equal(chapter.content, "旧稿保持原样。");
  } finally {
    await prisma.character.deleteMany({ where: { novelId } });
    await cleanupNovel(novelId);
  }
});

test("D3 second draft plan applies scene and character preferences only to matching chapters", async () => {
  const { generateSecondDraftPlan } = require("../dist/services/novel/editing/index.js");
  const novelId = "d3-second-draft-prefs";
  await prisma.character.deleteMany({ where: { novelId } });
  await cleanupNovel(novelId);
  await prisma.novel.create({ data: { id: novelId, title: "二稿偏好书" } });
  try {
    const characterA = await prisma.character.create({ data: { id: `${novelId}-a`, novelId, name: "陈默", role: "主角" } });
    const characterB = await prisma.character.create({ data: { id: `${novelId}-b`, novelId, name: "林晚", role: "配角" } });
    await prisma.chapter.create({
      data: {
        id: `${novelId}-c1`,
        novelId,
        order: 1,
        title: "审讯",
        content: "陈默在雨夜审讯里只回了一句。",
        sceneCards: sceneCardsJson(["雨夜审讯", "走廊对话", "天台告别"]),
        targetWordCount: 3000,
      },
    });
    await confirmAuthorPreference({
      novelId, dimension: "dialogue", title: "审讯短句", ruleStatement: "SECOND_DRAFT_SCENE_RULE", scope: "scene", sceneTag: "雨夜审讯",
    });
    await confirmAuthorPreference({
      novelId, dimension: "dialogue", title: "海边长句", ruleStatement: "SECOND_DRAFT_OTHER_SCENE", scope: "scene", sceneTag: "海边重逢",
    });
    await confirmAuthorPreference({
      novelId, dimension: "dialogue", title: "陈默冷幽默", ruleStatement: "SECOND_DRAFT_CHAR_A", scope: "character", characterId: characterA.id,
    });
    await confirmAuthorPreference({
      novelId, dimension: "dialogue", title: "林晚克制", ruleStatement: "SECOND_DRAFT_CHAR_B", scope: "character", characterId: characterB.id,
    });

    let captured = "";
    promptRunner.setPromptRunnerStructuredInvokerForTests(async ({ messages }) => {
      captured = messages.map((message) => String(message.content)).join("\n");
      return { data: { summary: "ok", proposals: [] }, tokenUsage: null, repairUsed: false, repairAttempts: 0, diagnostics: {} };
    });
    await generateSecondDraftPlan({ novelId, fromChapterOrder: 1, toChapterOrder: 1, passes: ["language"] });
    assert.match(captured, /SECOND_DRAFT_SCENE_RULE/);
    assert.match(captured, /SECOND_DRAFT_CHAR_A/);
    assert.match(captured, /仅限场景「雨夜审讯」/);
    assert.match(captured, /仅限角色「陈默」/);
    assert.doesNotMatch(captured, /SECOND_DRAFT_OTHER_SCENE/);
    assert.doesNotMatch(captured, /SECOND_DRAFT_CHAR_B/);
  } finally {
    promptRunner.setPromptRunnerStructuredInvokerForTests(undefined);
    await prisma.character.deleteMany({ where: { novelId } });
    await cleanupNovel(novelId);
  }
});
