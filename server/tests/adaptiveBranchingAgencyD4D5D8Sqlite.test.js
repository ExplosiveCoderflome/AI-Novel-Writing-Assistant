require("../scripts/testing/sqlite-preload.cjs");
const assert = require("node:assert/strict");
const test = require("node:test");
const { prisma } = require("../dist/db/prisma.js");
const promptRunner = require("../dist/prompting/core/promptRunner.js");
const { planAdaptiveDirectorWindow } = require("../dist/services/novel/director/adaptive/index.js");
const {
  exploreIsolatedStoryBranches,
  readIsolatedBranchDraftView,
  previewStoryBranchMerge,
  mergeStoryBranchSceneToChapter,
} = require("../dist/services/novel/branching/index.js");
const {
  MAX_AGENCY_SIMULATION_CHARACTERS,
  MAX_AGENCY_SIMULATION_ROUNDS,
  simulateCharacterAgencyDraft,
} = require("../dist/services/novel/agency/index.js");

async function cleanupNovel(novelId) {
  await prisma.novelSnapshot.deleteMany({ where: { novelId } });
  await prisma.chapter.deleteMany({ where: { novelId } });
  await prisma.novel.deleteMany({ where: { id: novelId } });
}

test("D4 Adaptive Director inside V2: allocates risk-weighted plans while F5 guard enforces locks and budget caps", async () => {
  const novelId = "d4-adaptive-novel";
  await cleanupNovel(novelId);
  await prisma.novel.create({ data: { id: novelId, title: "自适应导演测试书", directorVersion: "v2", directorEpoch: 2 } });
  await prisma.chapter.createMany({
    data: [
      { id: `${novelId}-c32`, novelId, order: 32, title: "雨天晚饭", expectation: "两人雨天吃顿饭缓和关系", authorProvenance: "ai_generated" },
      { id: `${novelId}-c33`, novelId, order: 33, title: "首次主动反击", expectation: "关键节点反击", authorProvenance: "ai_generated" },
      { id: `${novelId}-c34`, novelId, order: 34, title: "定稿锁定章", expectation: "不可覆盖", authorProvenance: "human_locked" },
    ],
  });

  promptRunner.setPromptRunnerStructuredInvokerForTests(async () => ({
    data: {
      windowSummary: "第33章为关键反击节点需深度审校与远期回读，第32章为安静日常章节采用轻量策略。",
      keyMilestones: [{ chapterOrder: 33, label: "主角首次主动反击", whyCritical: "涉及前30章关系铺垫" }],
      chapterPlans: [
        {
          chapterOrder: 32,
          riskLevel: "routine",
          planningDepth: "lightweight",
          reviewScope: "light",
          recommendedTokenBudget: 18_000,
          recommendedModelCalls: 2,
          distantProseQueries: [],
          rationale: "雨天吃饭重点在人物氛围，无需全量世界观审核",
          allowQuietChapter: true,
        },
        {
          chapterOrder: 33,
          riskLevel: "milestone_climax",
          planningDepth: "deep",
          reviewScope: "deep_consistency",
          recommendedTokenBudget: 95_000, // deliberately above 50k cap to test programmatic clamping!
          recommendedModelCalls: 9,
          distantProseQueries: ["第7章旧挂号信"],
          rationale: "核心节点，需回读第7章铺垫并加深一致性检查",
          allowQuietChapter: false,
        },
        {
          chapterOrder: 34,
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
    const windowPlan = await planAdaptiveDirectorWindow({
      novelId,
      fromChapterOrder: 32,
      toChapterOrder: 34,
      directorEpoch: 2,
      authorizedPerChapterTokenCap: 50_000,
      authorizedPerChapterCallCap: 5,
    });

    const d32 = windowPlan.decisions.find((d) => d.chapterOrder === 32);
    const d33 = windowPlan.decisions.find((d) => d.chapterOrder === 33);
    const d34 = windowPlan.decisions.find((d) => d.chapterOrder === 34);

    assert.equal(d32.validation.approved, true);
    assert.equal(d32.validation.effectivePlan.planningDepth, "lightweight");
    assert.equal(d32.allowQuietChapter, true);

    // Ch 33 budget & call count clamped deterministically to authorized caps!
    assert.equal(d33.validation.approved, true);
    assert.equal(d33.validation.effectivePlan.budget.maxTotalChapterTokens, 50_000);
    assert.equal(d33.validation.effectivePlan.budget.maxModelCalls, 5);
    assert.ok(d33.distantProseQueries.includes("第7章旧挂号信"));

    // Ch 34 locked chapter is blocked by F5 guard!
    assert.equal(d34.validation.approved, false);
    assert.ok(d34.validation.blockingErrors.some((e) => e.includes("定稿锁定")));

    // Stale directorEpoch must be blocked by F5 guard against DB novel.directorEpoch
    const staleEpochPlan = await planAdaptiveDirectorWindow({
      novelId,
      fromChapterOrder: 32,
      toChapterOrder: 33,
      directorEpoch: 1,
      authorizedPerChapterTokenCap: 50_000,
    });
    assert.equal(staleEpochPlan.decisions.every((d) => d.validation.approved === false), true);
    assert.ok(staleEpochPlan.decisions[0].validation.blockingErrors.some((e) => e.includes("执行代次隔离")));

    // Tight window budget cap must NEVER overflow totalAuthorizedBudgetTokens
    const tightBudgetPlan = await planAdaptiveDirectorWindow({
      novelId,
      fromChapterOrder: 32,
      toChapterOrder: 34,
      directorEpoch: 2,
      authorizedPerChapterTokenCap: 18_000,
      authorizedWindowTokenCap: 18_000,
    });
    assert.ok(
      tightBudgetPlan.totalAllocatedTokens <= tightBudgetPlan.totalAuthorizedBudgetTokens,
      `allocated ${tightBudgetPlan.totalAllocatedTokens} exceeded cap ${tightBudgetPlan.totalAuthorizedBudgetTokens}`,
    );
  } finally {
    promptRunner.setPromptRunnerStructuredInvokerForTests(undefined);
    await cleanupNovel(novelId);
  }
});

test("D5 Isolated Story Branching: zero mainline writes while draft, cross-branch isolation, setup warnings, stale baseline rejection, and safe merge", async () => {
  const novelId = "d5-branching-novel";
  await cleanupNovel(novelId);
  await prisma.novel.create({ data: { id: novelId, title: "分支推演测试书" } });
  const c50 = await prisma.chapter.create({
    data: { id: `${novelId}-c50`, novelId, order: 50, title: "第50章", content: "火光逼近渡口，林舟必须在三秒内决定是否跳船救人。" },
  });
  const c51 = await prisma.chapter.create({
    data: { id: `${novelId}-c51`, novelId, order: 51, title: "第51章", content: "原始第51章草稿。" },
  });

  promptRunner.setPromptRunnerStructuredInvokerForTests(async () => ({
    data: {
      comparisonSummary: "三条路线在情感回报与长期张力上各有利弊。",
      routes: [
        {
          routeKey: "route_a_rescue",
          label: "路线 A：保留原剧情救下女主",
          summary: "林舟成功救下女主，双方共同追查幕后势力。",
          advantages: ["情感回报稳定"],
          risksAndCosts: ["剧情较易预测"],
          requiredEarlierSetups: [],
          futureChapterProjections: [{ chapterOrder: 51, beatSummary: "脱险后两人核对线索" }],
          endingImpact: "走向并肩破案结局",
          trialSceneDraft: "林舟一把抓住她的手腕拉上木船。",
        },
        {
          routeKey: "route_c_stay_behind",
          label: "路线 C：女主主动拒绝获救",
          summary: "女主为查明更大秘密选择留在敌方内部，主角误以为被背叛。",
          advantages: ["女主自主性极强，双线张力拉满"],
          risksAndCosts: ["必须补充前期动机铺垫"],
          requiredEarlierSetups: ["需在第42章补充女主发现敌方内部暗门的动机铺垫"],
          futureChapterProjections: [{ chapterOrder: 51, beatSummary: "渡口告别后开启双线叙事" }],
          endingImpact: "后期形成高强度立场反转与和解",
          trialSceneDraft: "她松开了林舟的手，在雾里只留下一句：别来找我。",
        },
      ],
    },
    tokenUsage: null,
    repairUsed: false,
    repairAttempts: 0,
    diagnostics: {},
  }));

  try {
    const session = await exploreIsolatedStoryBranches({
      novelId,
      forkAfterChapterOrder: 50,
      authorQuestion: "如果第50章主角没有救下女主，甚至女主主动拒绝获救会怎么样？",
      includeTrialScene: true,
    });
    assert.equal(session.mainlineUntouched, true);
    assert.equal(session.routes.length, 2);

    // Zero mainline writes while in draft
    assert.equal(await prisma.novelSnapshot.count({ where: { novelId } }), 0);
    assert.equal((await prisma.chapter.findUnique({ where: { id: c51.id } })).content, "原始第51章草稿。");

    // Cross-branch isolation via F4 readScopedStoryState
    const routeC = session.routes.find((r) => r.routeKey === "route_c_stay_behind");
    const branchCView = await readIsolatedBranchDraftView({ session, branchId: routeC.branchId });
    assert.ok(JSON.stringify(branchCView).includes("别来找我"));
    assert.ok(!JSON.stringify(branchCView).includes("拉上木船"), "sibling branch A must be invisible inside branch C");

    // Merge preview surfaces prerequisite setup warning when absorbing single farewell scene
    const preview = await previewStoryBranchMerge({
      session,
      branchId: routeC.branchId,
      mode: "single_trial_scene",
    });
    assert.equal(preview.baselineValid, true);
    assert.ok(preview.prerequisiteWarnings.some((w) => w.includes("第42章")));

    // Merge single trial scene writes cleanly with pre-merge snapshot
    const merged = await mergeStoryBranchSceneToChapter({
      session,
      branchId: routeC.branchId,
      targetChapterId: c51.id,
      mode: "single_trial_scene",
    });
    assert.equal(merged.merged, true);
    assert.ok(merged.snapshotId);
    const c51AfterMerge = await prisma.chapter.findUnique({ where: { id: c51.id } });
    assert.equal(c51AfterMerge.content, "她松开了林舟的手，在雾里只留下一句：别来找我。");
    assert.equal(c51AfterMerge.authorProvenance, "human_edited", "author-confirmed branch merge must mark chapter as human_edited");
    assert.ok(c51AfterMerge.humanEditedAt, "author-confirmed branch merge must stamp humanEditedAt");

    // Restoring the pre-merge NovelSnapshot must restore content, prior authorProvenance, AND humanEditedAt!
    const { executeGuardedSnapshotRestore } = require("../dist/services/novel/snapshot/novelSnapshotRestoreService.js");
    await executeGuardedSnapshotRestore({
      novelId,
      snapshotId: merged.snapshotId,
      options: { restoreVolumePlan: false },
      createBackupSnapshot: async (_nid, label) => {
        const currentChapters = await prisma.chapter.findMany({
          where: { novelId },
          orderBy: { order: "asc" },
          select: { id: true, order: true, title: true, content: true, authorProvenance: true, humanEditedAt: true },
        });
        return prisma.novelSnapshot.create({
          data: { novelId, triggerType: "manual", label, snapshotData: JSON.stringify({ chapters: currentChapters }) },
        });
      },
      loadNovelById: async () => prisma.novel.findUnique({ where: { id: novelId } }),
    });
    const c51AfterRestore = await prisma.chapter.findUnique({ where: { id: c51.id } });
    assert.equal(c51AfterRestore.content, "原始第51章草稿。");
    assert.equal(c51AfterRestore.authorProvenance, "ai_generated", "snapshot restore must roll back human_edited provenance from branch merge");
    assert.equal(c51AfterRestore.humanEditedAt, null, "snapshot restore must roll back humanEditedAt from branch merge");

    // Stale baseline check: mutating Ch 50 blocks subsequent merge of old session!
    await prisma.chapter.update({ where: { id: c50.id }, data: { content: "作者改写了第50章渡口结局。" } });
    const staleMerge = await mergeStoryBranchSceneToChapter({
      session,
      branchId: routeC.branchId,
      targetChapterId: c51.id,
      mode: "whole_route",
    });
    assert.equal(staleMerge.merged, false);
    assert.ok(staleMerge.reason.includes("分叉基线"));
  } finally {
    promptRunner.setPromptRunnerStructuredInvokerForTests(undefined);
    await cleanupNovel(novelId);
  }
});

test("D8 Character Agency Draft Simulation: hard caps (<=5 chars, <=2 rounds), strict secret isolation, collision detection, and zero DB writes", async () => {
  const novelId = "d8-agency-novel";
  await cleanupNovel(novelId);
  await prisma.novel.create({ data: { id: novelId, title: "角色自主推演测试书" } });

  const capturedPromptsByChar = new Map();
  promptRunner.setPromptRunnerStructuredInvokerForTests(async ({ messages }) => {
    const rendered = messages.map((m) => String(m.content)).join("\n");
    const match = rendered.match(/当前仅扮演角色：([^。\n]+)/);
    const charName = match ? match[1].trim() : "unknown";
    const list = capturedPromptsByChar.get(charName) ?? [];
    list.push(rendered);
    capturedPromptsByChar.set(charName, list);

    return {
      data: {
        proposedAction: `${charName} 采取隐蔽行动`,
        groundingKnownFact: "依据本人已知线索",
        usedResource: "手头人脉",
        motivationExplanation: "符合当前目标与恐惧",
        targetCharacterNames: ["旧邮局档案室"],
        expectedWorldEffect: `${charName} 出现在旧邮局档案室附近`,
        respectsMoralLine: true,
      },
      tokenUsage: null,
      repairUsed: false,
      repairAttempts: 0,
      diagnostics: {},
    };
  });

  // Provide 6 characters and ask for 5 rounds -> must hard-cap to 5 characters & 2 rounds!
  const profiles = Array.from({ length: 6 }, (_, i) => ({
    characterId: `char-${i + 1}`,
    name: `角色${i + 1}`,
    longTermGoal: "自保",
    currentGoal: "查清失踪案",
    knownFacts: [`角色${i + 1}亲眼见到的线索`],
    misconceptions: [],
    hiddenSecrets: [`EXCLUSIVE_SECRET_OF_CHAR_${i + 1}`],
    coreDesire: "保护家人",
    greatestFear: "秘密暴露",
    moralLine: "不伤害无辜",
    availableResources: ["旧钥匙"],
    currentRelations: ["互有猜忌"],
  }));

  try {
    const sim = await simulateCharacterAgencyDraft({
      novelId,
      atChapterOrder: 30,
      publicSituationSummary: "主角正在调查十年前的失踪案，暴雨将至。",
      characters: profiles,
      rounds: 5,
    });

    assert.equal(sim.draftOnly, true);
    assert.equal(sim.isolatedCharactersCount, MAX_AGENCY_SIMULATION_CHARACTERS);
    assert.equal(sim.roundsExecuted, MAX_AGENCY_SIMULATION_ROUNDS);
    assert.equal(sim.totalModelCalls, MAX_AGENCY_SIMULATION_CHARACTERS * MAX_AGENCY_SIMULATION_ROUNDS);
    assert.deepEqual(sim.droppedExcessCharacterIds, ["char-6"]);
    assert.ok(sim.detectedCollisions.length >= 1, "same-round shared target collision must be detected");

    // Strict secret isolation: Char 1 prompt must NEVER contain Char 2's exclusive secret (and vice versa)!
    const char1Prompts = (capturedPromptsByChar.get("角色1") ?? []).join("\n");
    const char2Prompts = (capturedPromptsByChar.get("角色2") ?? []).join("\n");
    assert.ok(char1Prompts.includes("EXCLUSIVE_SECRET_OF_CHAR_1"));
    assert.ok(!char1Prompts.includes("EXCLUSIVE_SECRET_OF_CHAR_2"), "secret isolation breached for char 1");
    assert.ok(char2Prompts.includes("EXCLUSIVE_SECRET_OF_CHAR_2"));
    assert.ok(!char2Prompts.includes("EXCLUSIVE_SECRET_OF_CHAR_1"), "secret isolation breached for char 2");

    // Zero DB writes
    assert.equal(await prisma.chapter.count({ where: { novelId } }), 0);
  } finally {
    promptRunner.setPromptRunnerStructuredInvokerForTests(undefined);
    await cleanupNovel(novelId);
  }
});

test("D5 Isolated Story Branching scopes stage-scoped red lines by projected chapter range", async () => {
  const novelId = "d5-stage-redlines-novel";
  await prisma.storyMacroPlan.deleteMany({ where: { novelId } });
  await prisma.bookContract.deleteMany({ where: { novelId } });
  await cleanupNovel(novelId);

  const stage1Text = "开篇阶段严禁主角离开旧码头";
  const stage2Text = "中段阶段严禁揭露档案篡改主谋";
  const stage3Text = "终局阶段严禁借助外力强行洗白";

  await prisma.novel.create({
    data: { id: novelId, title: "分支阶段红线测试书", estimatedChapterCount: 30 },
  });
  await prisma.bookContract.create({
    data: {
      novelId,
      readingPromise: "克制写实",
      coreSellingPoint: "旧案追查",
      protagonistFantasy: "理性翻案",
      chapter3Payoff: "旧单据",
      chapter10Payoff: "离开码头",
      chapter30Payoff: "庭审对质",
      escalationLadder: "线索 -> 追查 -> 对质",
      relationshipMainline: "互信",
      absoluteRedLinesJson: JSON.stringify([
        { text: "全书红线：绝不降智", scope: "whole_book" },
        { text: stage1Text, scope: { stageId: "stage_1" } },
        { text: stage2Text, scope: { stageId: "stage_2" } },
        { text: stage3Text, scope: { stageId: "stage_3" } },
      ]),
    },
  });
  await prisma.storyMacroPlan.create({
    data: {
      novelId,
      storyInput: "三阶段测试",
      constraintEngineJson: JSON.stringify({
        roadmap: {
          stageScopeMode: "expanding",
          stages: [
            { stageId: "stage_1", name: "阶段一", stageScope: "码头", changeFocus: "a", triggerAndDecision: "b", costAndConsequence: "c", exitEvidence: "d" },
            { stageId: "stage_2", name: "阶段二", stageScope: "省城", changeFocus: "a", triggerAndDecision: "b", costAndConsequence: "c", exitEvidence: "d" },
            { stageId: "stage_3", name: "阶段三", stageScope: "法庭", changeFocus: "a", triggerAndDecision: "b", costAndConsequence: "c", exitEvidence: "d" },
          ],
        },
      }),
    },
  });
  await prisma.chapter.createMany({
    data: [2, 8, 12].map((order) => ({
      id: `${novelId}-c${order}`,
      novelId,
      order,
      title: `第${order}章`,
      content: `第${order}章分叉起点正文。`,
    })),
  });

  const capturedPrompts = [];
  promptRunner.setPromptRunnerStructuredInvokerForTests(async ({ messages }) => {
    capturedPrompts.push(messages.map((m) => String(m.content)).join("\n"));
    return {
      data: {
        comparisonSummary: "ok",
        routes: [
          {
            routeKey: "route_a",
            label: "路线 A",
            summary: "s",
            advantages: [],
            risksAndCosts: [],
            requiredEarlierSetups: [],
            futureChapterProjections: [],
            endingImpact: "e",
          },
          {
            routeKey: "route_b",
            label: "路线 B",
            summary: "s",
            advantages: [],
            risksAndCosts: [],
            requiredEarlierSetups: [],
            futureChapterProjections: [],
            endingImpact: "e",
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
    // forkAfter 2, project 3 -> chapters 3..5 (stage_1 only)
    await exploreIsolatedStoryBranches({
      novelId,
      forkAfterChapterOrder: 2,
      authorQuestion: "开篇路线测试",
      projectionChapters: 3,
    });
    const promptStage1 = capturedPrompts[capturedPrompts.length - 1];
    assert.ok(promptStage1.includes("全书红线：绝不降智"));
    assert.ok(promptStage1.includes(stage1Text));
    assert.ok(!promptStage1.includes(stage2Text));
    assert.ok(!promptStage1.includes(stage3Text));

    // forkAfter 8, project 5 -> chapters 9..13 (crosses stage_1 & stage_2, excludes stage_3)
    await exploreIsolatedStoryBranches({
      novelId,
      forkAfterChapterOrder: 8,
      authorQuestion: "跨阶段路线测试",
      projectionChapters: 5,
    });
    const promptCross = capturedPrompts[capturedPrompts.length - 1];
    assert.ok(promptCross.includes(`[stage:stage_1] ${stage1Text}`));
    assert.ok(promptCross.includes(`[stage:stage_2] ${stage2Text}`));
    assert.ok(!promptCross.includes(stage3Text));

    // forkAfter 12, project 3 -> chapters 13..15 (stage_2 only)
    await exploreIsolatedStoryBranches({
      novelId,
      forkAfterChapterOrder: 12,
      authorQuestion: "中段路线测试",
      projectionChapters: 3,
    });
    const promptStage2 = capturedPrompts[capturedPrompts.length - 1];
    assert.ok(promptStage2.includes(stage2Text));
    assert.ok(!promptStage2.includes(stage1Text));
    assert.ok(!promptStage2.includes(stage3Text));
  } finally {
    promptRunner.setPromptRunnerStructuredInvokerForTests(undefined);
    await prisma.storyMacroPlan.deleteMany({ where: { novelId } });
    await prisma.bookContract.deleteMany({ where: { novelId } });
    await cleanupNovel(novelId);
  }
});
