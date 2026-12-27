require("../scripts/testing/sqlite-preload.cjs");
const assert = require("node:assert/strict");
const test = require("node:test");
const { prisma } = require("../dist/db/prisma.js");
const promptRunner = require("../dist/prompting/core/promptRunner.js");
const { resolveLLMClientOptions } = require("../dist/llm/factory.js");
const { simulateCharacterAgencyDraft } = require("../dist/services/novel/agency/index.js");
const { exploreIsolatedStoryBranches } = require("../dist/services/novel/branching/index.js");
const { planAdaptiveDirectorWindow } = require("../dist/services/novel/director/adaptive/index.js");
const { generateSecondDraftPlan } = require("../dist/services/novel/editing/index.js");
const { proposeAuthorPreferencesFromEdits } = require("../dist/services/novel/personalization/index.js");
const { runIndependentReaderColdRead } = require("../dist/services/novel/reader/index.js");

async function cleanupNovel(novelId) {
  await prisma.novelSnapshot.deleteMany({ where: { novelId } });
  await prisma.creativeDecision.deleteMany({ where: { novelId } });
  await prisma.chapter.deleteMany({ where: { novelId } });
  await prisma.novel.deleteMany({ where: { id: novelId } });
}

test("All 6 v1 studio services omit hardcoded deepseek provider and resolve saved task model routes when provider is not specified", async () => {
  const novelId = "v1-model-route-resolution-novel";
  await cleanupNovel(novelId);
  const existingRoutes = await prisma.modelRouteConfig.findMany({
    where: { taskType: { in: ["planner", "review", "writer"] } },
  });

  await prisma.novel.create({
    data: {
      id: novelId,
      title: "任务模型路由验证样书",
      directorVersion: "v2",
      directorEpoch: 1,
    },
  });
  await prisma.chapter.createMany({
    data: [
      { id: `${novelId}-c1`, novelId, order: 1, title: "第1章", content: "林舟在老邮局柜台前停下脚步，把旧信压在掌心。" },
      { id: `${novelId}-c2`, novelId, order: 2, title: "第2章", content: "柜员低头核对旧编号，没有回答林舟关于邮戳的追问。" },
      { id: `${novelId}-c3`, novelId, order: 3, title: "第3章", content: "暴雨敲打着木窗，林舟决定当晚去档案室查清真相。" },
    ],
  });

  // Configure non-deepseek task routes in SQLite so any leftover `provider ?? "deepseek"` would fail resolution!
  await prisma.modelRouteConfig.upsert({
    where: { taskType: "planner" },
    create: { taskType: "planner", provider: "openai", model: "gpt-4.1-mini", temperature: 0.4, maxTokens: 4096 },
    update: { provider: "openai", model: "gpt-4.1-mini", temperature: 0.4, maxTokens: 4096 },
  });
  await prisma.modelRouteConfig.upsert({
    where: { taskType: "review" },
    create: { taskType: "review", provider: "anthropic", model: "claude-3-7-sonnet-latest", temperature: 0.2, maxTokens: 4096 },
    update: { provider: "anthropic", model: "claude-3-7-sonnet-latest", temperature: 0.2, maxTokens: 4096 },
  });

  const capturedInvocations = [];
  promptRunner.setPromptRunnerStructuredInvokerForTests(async (args) => {
    capturedInvocations.push({
      label: args.label,
      provider: args.provider,
      model: args.model,
      taskType: args.taskType,
    });

    if (args.label.startsWith("novel.agency.character_turn")) {
      return {
        data: {
          proposedAction: "独自核查旧档案",
          groundingKnownFact: "已知邮戳日期异常",
          usedResource: "旧钥匙",
          motivationExplanation: "避免打草惊蛇",
          targetCharacterNames: ["老邮局"],
          expectedWorldEffect: "档案室灯亮起",
          respectsMoralLine: true,
        },
        tokenUsage: null,
        repairUsed: false,
        repairAttempts: 0,
        diagnostics: {},
      };
    }
    if (args.label.startsWith("novel.branching.explore_routes")) {
      return {
        data: {
          comparisonSummary: "两条分支路线对比",
          routes: [{
            routeKey: "route_a",
            label: "路线 A",
            summary: "继续追查",
            advantages: ["紧扣主线"],
            risksAndCosts: ["暴露行踪"],
            requiredEarlierSetups: [],
            futureChapterProjections: [{ chapterOrder: 2, beatSummary: "核对编号" }],
            endingImpact: "提前揭露",
            trialSceneDraft: "林舟推开档案室门。",
          }],
        },
        tokenUsage: null,
        repairUsed: false,
        repairAttempts: 0,
        diagnostics: {},
      };
    }
    if (args.label.startsWith("novel.director.adaptive_window_strategy")) {
      return {
        data: {
          windowSummary: "常规窗口分配",
          keyMilestones: [],
          chapterPlans: [{
            chapterOrder: 1,
            riskLevel: "routine",
            planningDepth: "lightweight",
            reviewScope: "light",
            recommendedTokenBudget: 15_000,
            recommendedModelCalls: 2,
            distantProseQueries: [],
            rationale: "常规推进",
            allowQuietChapter: true,
          }],
        },
        tokenUsage: null,
        repairUsed: false,
        repairAttempts: 0,
        diagnostics: {},
      };
    }
    if (args.label.startsWith("novel.editing.second_draft_plan")) {
      return {
        data: {
          summary: "二稿计划摘要",
          proposals: [],
        },
        tokenUsage: null,
        repairUsed: false,
        repairAttempts: 0,
        diagnostics: {},
      };
    }
    if (args.label.startsWith("novel.author.preference_extract")) {
      return {
        data: {
          candidates: [],
          skippedReason: "ok",
        },
        tokenUsage: null,
        repairUsed: false,
        repairAttempts: 0,
        diagnostics: {},
      };
    }
    if (args.label.startsWith("novel.reader.chapter_cold_read")) {
      return {
        data: {
          understoodEvents: ["林舟来到柜台"],
          openQuestions: ["邮戳来历"],
          speculationsAndMisunderstandings: [],
          characterImpressions: [{ name: "林舟", impression: "沉稳", likability: "positive" }],
          memorableMoments: [],
          emotionalShift: "悬疑",
          fatigueLevel: 1,
          fatigueReasons: [],
          continueReadingInterest: 82,
          continueReadingReason: "有悬念",
          observations: [],
          editorStructuralNotes: [],
        },
        tokenUsage: null,
        repairUsed: false,
        repairAttempts: 0,
        diagnostics: {},
      };
    }
    if (args.label.startsWith("novel.reader.curve_diagnosis")) {
      return {
        data: {
          dropZones: [],
        },
        tokenUsage: null,
        repairUsed: false,
        repairAttempts: 0,
        diagnostics: {},
      };
    }
    throw new Error(`Unexpected prompt label: ${args.label}`);
  });

  const origOpenAiKey = process.env.OPENAI_API_KEY;
  const origAnthropicKey = process.env.ANTHROPIC_API_KEY;
  process.env.OPENAI_API_KEY = "offline-test-openai-key";
  process.env.ANTHROPIC_API_KEY = "offline-test-anthropic-key";

  try {
    // 1. CharacterAgencySimulationService
    await simulateCharacterAgencyDraft({
      novelId,
      atChapterOrder: 1,
      publicSituationSummary: "暴雨夜邮局",
      rounds: 1,
      characters: [{
        characterId: "c1",
        name: "林舟",
        longTermGoal: "查明旧案",
        currentGoal: "核对邮戳",
        knownFacts: ["邮戳异常"],
        misconceptions: [],
        hiddenSecrets: [],
        coreDesire: "还原真相",
        greatestFear: "线索中断",
        moralLine: "不伤无辜",
        availableResources: ["旧钥匙"],
        currentRelations: [],
      }],
    });

    // 2. StoryBranchingService
    await exploreIsolatedStoryBranches({
      novelId,
      forkAfterChapterOrder: 1,
      authorQuestion: "如果不去档案室会怎样？",
    });

    // 3. AdaptiveDirectorStrategyService
    await planAdaptiveDirectorWindow({
      novelId,
      fromChapterOrder: 1,
      toChapterOrder: 1,
      directorEpoch: 1,
    });

    // 4. SecondDraftService
    await generateSecondDraftPlan({
      novelId,
      fromChapterOrder: 1,
      toChapterOrder: 2,
      passes: ["language"],
    });

    // 5. AuthorPersonalizationService
    await proposeAuthorPreferencesFromEdits({
      novelId,
      observations: [
        { observationId: "o1", novelId, chapterOrder: 1, signalSource: "active_edit", beforeText: "旧句1", afterText: "新句1" },
        { observationId: "o2", novelId, chapterOrder: 2, signalSource: "active_edit", beforeText: "旧句2", afterText: "新句2" },
      ],
    });

    // 6. IndependentReaderService (covers BOTH chapter_cold_read AND curve_diagnosis!)
    await runIndependentReaderColdRead({
      novelId,
      fromChapterOrder: 1,
      toChapterOrder: 3,
      includeCurveDiagnosis: true,
    });

    const expectedPrompts = [
      { prefix: "novel.agency.character_turn", expectedProvider: "openai", expectedModel: "gpt-4.1-mini" },
      { prefix: "novel.branching.explore_routes", expectedProvider: "openai", expectedModel: "gpt-4.1-mini" },
      { prefix: "novel.director.adaptive_window_strategy", expectedProvider: "openai", expectedModel: "gpt-4.1-mini" },
      { prefix: "novel.editing.second_draft_plan", expectedProvider: "anthropic", expectedModel: "claude-3-7-sonnet-latest" },
      { prefix: "novel.author.preference_extract", expectedProvider: "anthropic", expectedModel: "claude-3-7-sonnet-latest" },
      { prefix: "novel.reader.chapter_cold_read", expectedProvider: "anthropic", expectedModel: "claude-3-7-sonnet-latest" },
      { prefix: "novel.reader.curve_diagnosis", expectedProvider: "anthropic", expectedModel: "claude-3-7-sonnet-latest" },
    ];

    for (const spec of expectedPrompts) {
      const invocation = capturedInvocations.find((item) => item.label.startsWith(spec.prefix));
      assert.ok(invocation, `expected invocation for ${spec.prefix}`);
      assert.equal(
        invocation.provider,
        undefined,
        `${spec.prefix} must omit provider instead of hardcoding deepseek`,
      );
      assert.ok(invocation.taskType, `${spec.prefix} must pass taskType for route resolution`);

      const resolved = await resolveLLMClientOptions(invocation.provider, {
        model: invocation.model,
        taskType: invocation.taskType,
      });
      assert.equal(
        resolved.provider,
        spec.expectedProvider,
        `${spec.prefix} must resolve saved taskType=${invocation.taskType} provider (${spec.expectedProvider}) instead of deepseek`,
      );
      assert.equal(resolved.model, spec.expectedModel);
    }
  } finally {
    if (origOpenAiKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = origOpenAiKey;
    if (origAnthropicKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = origAnthropicKey;
    promptRunner.setPromptRunnerStructuredInvokerForTests(undefined);
    await prisma.modelRouteConfig.deleteMany({
      where: { taskType: { in: ["planner", "review", "writer"] } },
    });
    for (const row of existingRoutes) {
      await prisma.modelRouteConfig.create({ data: row });
    }
    await cleanupNovel(novelId);
  }
});
