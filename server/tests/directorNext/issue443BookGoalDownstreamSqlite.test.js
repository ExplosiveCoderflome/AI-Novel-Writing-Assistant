const { after, before, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "issue443-book-goal-downstream-"));
Object.assign(process.env, {
  NODE_ENV: "test",
  AI_NOVEL_RUNTIME: "desktop",
  AI_NOVEL_APP_DATA_DIR: tmpDir,
  DATABASE_URL: `file:${path.join(tmpDir, "downstream.db").replaceAll("\\", "/")}`,
});

const { prisma } = require("../../dist/db/prisma");
const { ensureRuntimeDatabaseReady } = require("../../dist/db/runtimeMigrations");
const runner = require("../../dist/prompting/core/promptRunner");
const { selectContextBlocks } = require("../../dist/prompting/core/contextSelection");
const {
  buildBookGoalContextBlock,
  formatBookGoalForDownstream,
  summarizeBookGoalForStructuredInput,
} = require("../../dist/prompting/prompts/novel/bookGoalContext");
const {
  buildDirectorBookContractContextBlocks,
  buildStoryMacroDecompositionContextBlocks,
} = require("../../dist/prompting/prompts/novel/planningContextBlocks");
const { storyMacroDecompositionPrompt } = require("../../dist/prompting/prompts/novel/storyMacro.prompts");
const { directorBookContractPrompt } = require("../../dist/prompting/prompts/novel/directorPlanning.prompts");
const {
  buildVolumeSkeletonContextBlocks,
  buildVolumeStrategyContextBlocks,
  buildVolumeStrategyCritiqueContextBlocks,
} = require("../../dist/prompting/prompts/novel/volume/contextBlocks");
const {
  createVolumeStrategyPrompt,
  volumeStrategyCritiquePrompt,
} = require("../../dist/prompting/prompts/novel/volume/strategy.prompts");
const { createVolumeSkeletonPrompt } = require("../../dist/prompting/prompts/novel/volume/skeleton.prompts");
const { StoryMacroPlanService } = require("../../dist/services/novel/storyMacro/StoryMacroPlanService");
const { bookContractInput } = require("../../dist/app/director/productionInputs");
const { loadGenerationContext } = require("../../dist/services/novel/volume/generation/context");
const { loadBookEditSnapshot, renderBookEditSnapshotText } = require("../../dist/app/director/bookEditAgent/snapshot");
const { readFinalManuscript } = require("../../dist/app/director/finalReview/manuscript");
const { inspectFinalChapter } = require("../../dist/app/director/finalReview/inspection");
const { finalInspectionPrompt } = require("../../dist/prompting/prompts/novel/finalReview/inspection.prompt");
const { serializeBookGoal } = require("@ai-novel/shared/types/director/bookGoal");

const LOCKED_SHOPKEEPER_GOAL = {
  schemaVersion: 1,
  authorStatement: "不要登顶，就想留在宗门外门坊市开一间稳当的丹铺。",
  authorStatementSource: "author_locked",
  scaleLabel: "宗门经营级",
  scaleWarning: null,
  items: [
    { key: "protagonist_end_state", value: "守住外门丹铺，成为各堂口都离不开的独立丹铺掌柜", source: "author_locked" },
    { key: "final_conflict", value: "粉碎亲传弟子对宗门坊市药材渠道的垄断", source: "ai_suggested", reason: "与开篇压迫呼应" },
    { key: "world_reach", value: "始终围绕宗门外门坊市与丹堂展开，不离开宗门", source: "author_locked" },
    { key: "core_relationship_end", value: "", source: "open" },
    { key: "must_deliver", value: "靠扎实丹方与账本反杀对手", source: "author_locked" },
    { key: "avoid", value: "不要飞升上界、不要称霸大陆、不要无脑后宫", source: "author_locked" },
    { key: "final_emotion", value: "灯火安稳的烟火余味", source: "ai_suggested" },
  ],
  updatedAt: "2026-12-19T08:00:00.000Z",
};

const TENTATIVE_AI_GOAL = {
  schemaVersion: 1,
  authorStatement: "走向大千世界开创一代丹道（AI 推荐待定）",
  authorStatementSource: "ai_suggested",
  scaleLabel: "世界级",
  scaleWarning: null,
  items: [
    { key: "protagonist_end_state", value: "成为大千世界公认的丹道宗师", source: "ai_suggested" },
    { key: "final_conflict", value: "草稿占位", source: "open" },
    { key: "world_reach", value: "", source: "open" },
    { key: "core_relationship_end", value: "", source: "open" },
    { key: "must_deliver", value: "", source: "open" },
    { key: "avoid", value: "", source: "open" },
    { key: "final_emotion", value: "", source: "open" },
  ],
  updatedAt: "2026-12-19T08:05:00.000Z",
};

before(async () => {
  await ensureRuntimeDatabaseReady();
});

after(async () => {
  await prisma.$disconnect();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("book_goal formatter separates author_locked from ai_suggested, omits open slots, and never upgrades tentative statements", () => {
  const lockedText = formatBookGoalForDownstream(LOCKED_SHOPKEEPER_GOAL);
  assert.match(lockedText, /作者终局原话 \[author_locked\]：不要登顶/);
  assert.match(lockedText, /【作者已锁定/);
  assert.match(lockedText, /protagonist_end_state.*独立丹铺掌柜/);
  assert.match(lockedText, /avoid.*不要飞升上界/);
  assert.match(lockedText, /【AI 建议参考/);
  assert.match(lockedText, /final_conflict.*粉碎亲传弟子/);
  assert.doesNotMatch(lockedText, /core_relationship_end/);

  const tentativeText = formatBookGoalForDownstream(TENTATIVE_AI_GOAL);
  assert.match(tentativeText, /AI 暂定终局说明 \[ai_suggested/);
  assert.doesNotMatch(tentativeText, /\[author_locked\]/);
  assert.doesNotMatch(tentativeText, /【作者已锁定/);
  assert.doesNotMatch(tentativeText, /草稿占位/);
  assert.doesNotMatch(tentativeText, /final_conflict/);

  const structured = summarizeBookGoalForStructuredInput(TENTATIVE_AI_GOAL);
  assert.equal(structured.authorStatementSource, "ai_suggested");
  assert.equal(structured.authorLocked.length, 0);
  assert.equal(structured.aiSuggested.length, 1);

  assert.equal(buildBookGoalContextBlock(null), null);
  assert.equal(
    buildBookGoalContextBlock({
      schemaVersion: 1,
      authorStatement: "",
      authorStatementSource: "open",
      scaleLabel: "",
      scaleWarning: null,
      items: [{ key: "avoid", value: "不应作为约束传入", source: "open" }],
      updatedAt: "2026-12-19T08:00:00.000Z",
    }),
    null,
  );
});

test("book_goal context block is required, non-summarizable, and coexists with whole_book_direction across planning budgets", () => {
  const block = buildBookGoalContextBlock(LOCKED_SHOPKEEPER_GOAL);
  assert.ok(block);
  assert.equal(block.id, "book_goal");
  assert.equal(block.group, "book_goal");
  assert.equal(block.required, true);
  assert.equal(block.allowSummary, false);

  // Even under an artificially tiny budget, book_goal must never be dropped or summarized.
  const tight = selectContextBlocks([block], { maxTokensBudget: 10 });
  assert.deepEqual(tight.selectedBlocks.map((b) => b.id), ["book_goal"]);
  assert.deepEqual(tight.summarizedBlockIds, []);
  assert.deepEqual(tight.droppedBlockIds, []);
  assert.match(tight.selectedBlocks[0].content, /不要飞升上界/);

  // Macro decomposition keeps book_goal and story_input together.
  const macroBlocks = buildStoryMacroDecompositionContextBlocks({
    storyInput: "杂役周鸣在废丹房唤醒残魂，只想在宗门坊市安稳开间丹铺。",
    projectContext: "题材：玄幻经营\n预计章数：200",
    bookGoal: LOCKED_SHOPKEEPER_GOAL,
  });
  const macroSel = selectContextBlocks(macroBlocks, storyMacroDecompositionPrompt.contextPolicy);
  assert.ok(macroSel.selectedBlocks.some((b) => b.id === "book_goal"));
  assert.deepEqual(macroSel.summarizedBlockIds, []);

  const storyMacroPlan = {
    storyInput: "test",
    expansion: { expanded_premise: "丹铺经营", conflict_engine: "药材渠道压迫", mystery_box: "废丹来历" },
    decomposition: {
      selling_point: "扎实丹道经营",
      core_conflict: "小丹铺对抗垄断",
      main_hook: "三颗废丹背后的秘密",
      progression_loop: "被压价 -> 改良丹方 -> 夺回客源",
      growth_path: "从废丹杂役成长为宗门坊市最受信任的独立丹铺掌柜。",
      major_payoffs: ["开张立威", "破除垄断"],
      ending_flavor: "烟火安稳、温暖悠长的余味。",
    },
    constraints: ["每次炼丹须写材料成本"],
    constraintEngine: {
      roadmap: {
        stageScopeMode: "fixed_stage",
        bookBounds: "全程留在宗门外门坊市与丹堂体系内经营发展。",
        openingScope: "废弃丹房与外门坊市角落。",
        futurePossibilities: [],
        changeAxes: ["口碑", "药材渠道", "账本证据"],
        stages: [
          { stageId: "stage-1", name: "起步活命", stageScope: "废丹房", changeFocus: "自救", triggerAndDecision: "试炼", costAndConsequence: "暴露", exitEvidence: "还清债务" },
          { stageId: "stage-2", name: "稳住丹铺", stageScope: "外门坊市", changeFocus: "立口碑", triggerAndDecision: "竞价", costAndConsequence: "被断货", exitEvidence: "稳定客源" },
          { stageId: "stage-3", name: "终局守铺", stageScope: "宗门坊市", changeFocus: "粉碎垄断", triggerAndDecision: "公开账本", costAndConsequence: "得罪长老", exitEvidence: "成为独立丹铺掌柜" },
        ],
      },
    },
    issues: [],
    lockedFields: {},
    state: { currentPhase: 0, progress: 0, protagonistState: "" },
  };

  // Book contract keeps both book_goal and whole_book_direction without duplication or truncation.
  const contractBlocks = buildDirectorBookContractContextBlocks({
    idea: "核心设定：废丹杂役开丹铺\n结局方向：守住外门丹铺，成为独立丹铺掌柜。",
    context: { title: "坊市丹铺", estimatedChapterCount: 200 },
    candidate: {
      id: "n1", workingTitle: "坊市丹铺", logline: "废丹杂役在宗门坊市经营丹铺", positioning: "",
      sellingPoint: "扎实丹道经营", coreConflict: "小丹铺对抗垄断", protagonistPath: "独立丹铺掌柜",
      endingDirection: "守住外门丹铺", hookStrategy: "废丹秘密", progressionLoop: "改良丹方破局",
      whyItFits: "", toneKeywords: [], targetChapterCount: 200,
    },
    storyMacroPlan,
    bookGoal: LOCKED_SHOPKEEPER_GOAL,
    targetChapterCount: 200,
  });
  const contractSel = selectContextBlocks(contractBlocks, directorBookContractPrompt.contextPolicy);
  assert.ok(contractSel.selectedBlocks.some((b) => b.id === "book_goal"));
  assert.ok(contractSel.selectedBlocks.some((b) => b.id === "whole_book_direction"));
  assert.equal(contractSel.summarizedBlockIds.includes("book_goal"), false);
  const contractText = contractSel.selectedBlocks.map((b) => b.content).join("\n");
  assert.match(contractText, /终局守铺/);
  assert.match(contractText, /不要飞升上界/);

  // Volume strategy, critique, and skeleton keep book_goal + whole_book_direction together under full load.
  const heavyMode = [
    "主流派模式：经营种田",
    "核心驱动：围绕丹铺口碑、药材供应链与客源博弈持续拉动阅读。",
    "读者奖励：每一次账本反转与新品丹药上架都带来明确回报。",
  ].join("\n");
  const novel = {
    title: "坊市丹铺",
    description: "废丹杂役经营丹铺",
    targetAudience: "玄幻经营读者",
    bookSellingPoint: "扎实丹道经营",
    competingFeel: null,
    first30ChapterPromise: "前30章开起第一间小丹铺",
    commercialTagsJson: null,
    estimatedChapterCount: 200,
    defaultChapterLength: 2800,
    narrativePov: null,
    pacePreference: null,
    emotionIntensity: null,
    storyModePromptBlock: `${heavyMode}\n\n${heavyMode.replace("主流派模式", "副流派模式")}`,
    genre: { name: "玄幻" },
    bookGoal: LOCKED_SHOPKEEPER_GOAL,
    characters: ["周鸣", "丹圣残魂", "亲传弟子", "账房先生", "药农老陈", "坊市执事"].map((name) => ({
      name, role: "核心角色", currentGoal: "在坊市格局里守住自己的筹码", currentState: "待局势变化",
    })),
  };
  const volumeCountGuidance = {
    chapterBudget: 200,
    targetChapterRange: { min: 35, max: 50, ideal: 40 },
    allowedVolumeCountRange: { min: 4, max: 6 },
    decisionVolumeCountRange: { min: 4, max: 6 },
    volumeScaleProfile: "mid_serial",
    volumeCountRationale: "200 chapters",
    systemRecommendedVolumeCount: 5,
    recommendedVolumeCount: 5,
    hardPlannedVolumeRange: { min: 1, max: 3 },
    userPreferredVolumeCount: null,
    respectedExistingVolumeCount: null,
  };
  const strategyPlan = {
    recommendedVolumeCount: 5,
    hardPlannedVolumeCount: 2,
    readerRewardLadder: "稳步扩大口碑",
    escalationLadder: "从废丹房到坊市立足",
    midpointShift: "药材断供危机",
    notes: "",
    uncertainties: [],
    volumes: Array.from({ length: 5 }, (_, i) => ({
      sortOrder: i + 1,
      planningMode: i < 2 ? "hard" : "soft",
      roleLabel: `阶段${i + 1}`,
      coreReward: "经营兑现",
      escalationFocus: "对手加压",
    })),
  };
  const base = { novel, workspace: { volumes: [] }, storyMacroPlan, volumeCountGuidance };

  for (const [label, blocks, policy] of [
    ["strategy", buildVolumeStrategyContextBlocks(base), createVolumeStrategyPrompt().contextPolicy],
    ["critique", buildVolumeStrategyCritiqueContextBlocks({ ...base, strategyPlan }), volumeStrategyCritiquePrompt.contextPolicy],
    ["skeleton", buildVolumeSkeletonContextBlocks({ ...base, strategyPlan, chapterBudget: 200 }), createVolumeSkeletonPrompt(5).contextPolicy],
  ]) {
    const sel = selectContextBlocks(blocks, policy);
    assert.ok(sel.selectedBlocks.some((b) => b.id === "book_goal"), `${label} keeps book_goal`);
    assert.ok(sel.selectedBlocks.some((b) => b.id === "whole_book_direction"), `${label} keeps whole_book_direction`);
    assert.equal(sel.summarizedBlockIds.includes("book_goal"), false, `${label} does not summarize book_goal`);
    const joined = sel.selectedBlocks.map((b) => b.content).join("\n");
    assert.match(joined, /不要飞升上界/, `${label} carries author_locked avoid`);
    assert.match(joined, /终局守铺/, `${label} carries roadmap final stage`);
  }
});

test("database-backed downstream consumers load BookGoal cleanly and omit it for legacy books without bookGoalJson", async (t) => {
  await prisma.novel.create({
    data: {
      id: "novel-with-goal",
      title: "坊市丹铺",
      description: "废丹杂役在宗门坊市开丹铺。",
      estimatedChapterCount: 3,
      directorVersion: "v2",
      bookGoalJson: serializeBookGoal(LOCKED_SHOPKEEPER_GOAL),
    },
  });
  await prisma.novel.create({
    data: {
      id: "novel-legacy",
      title: "旧书无目标",
      description: "一本未设定全书目标的老书。",
      estimatedChapterCount: 3,
      directorVersion: "v2",
      bookGoalJson: null,
    },
  });

  // 1. StoryMacroPlanService.decompose forwards book_goal for new book and omits for legacy book.
  const capturedMacroBlocks = [];
  const macroMock = t.mock.method(runner, "runStructuredPrompt", async ({ asset, contextBlocks }) => {
    if (asset.id === "novel.story_macro.decomposition") {
      capturedMacroBlocks.push(contextBlocks ?? []);
      return {
        output: {
          expansion: {
            expanded_premise: "前提",
            protagonist_core: "主角核心",
            conflict_engine: "冲突引擎",
            conflict_layers: { external: "外压", internal: "内压", relational: "关系" },
            mystery_box: "悬念",
            emotional_line: "情绪",
            setpiece_seeds: ["场面1", "场面2"],
            tone_reference: "基调",
          },
          decomposition: {
            selling_point: "卖点",
            core_conflict: "核心冲突",
            main_hook: "主钩子",
            progression_loop: "推进回路",
            growth_path: "成长路径",
            major_payoffs: ["爆点1"],
            ending_flavor: "烟火安稳的余味",
          },
          constraints: ["写清炼丹成本"],
          issues: [],
        },
      };
    }
    return { output: { findings: [] } };
  });

  const macroService = new StoryMacroPlanService();
  await macroService.decompose("novel-with-goal", "杂役周鸣开丹铺");
  await macroService.decompose("novel-legacy", "老书故事想法");

  assert.equal(capturedMacroBlocks.length, 2);
  assert.ok(capturedMacroBlocks[0].some((b) => b.id === "book_goal" && b.required && b.allowSummary === false));
  assert.match(capturedMacroBlocks[0].find((b) => b.id === "book_goal").content, /独立丹铺掌柜/);
  assert.equal(capturedMacroBlocks[1].some((b) => b.id === "book_goal"), false);
  macroMock.mock.restore();

  // 2. BookContractInput loads parsed BookGoal for new book and omits for legacy book.
  const makeStepCtx = (novelId) => ({
    runId: `run-${novelId}`,
    contract: {
      novelId,
      modelConfig: { route: "openai", model: "gpt-test" },
      launchInput: { storyInput: "测试故事输入", estimatedChapterCount: 3, targetMode: "opening" },
    },
  });
  const contractInputWithGoal = await bookContractInput(makeStepCtx("novel-with-goal"), macroService);
  assert.equal(contractInputWithGoal.bookGoal?.scaleLabel, "宗门经营级");
  const contractInputLegacy = await bookContractInput(makeStepCtx("novel-legacy"), macroService);
  assert.equal(contractInputLegacy.bookGoal, undefined);

  // 3. Volume loadGenerationContext attaches parsed BookGoal (and null for legacy book).
  const emptyWorkspace = {
    novelId: "novel-with-goal",
    workspaceVersion: "v2",
    volumes: [],
    strategyPlan: null,
    critiqueReport: null,
    beatSheets: [],
    rebalanceDecisions: [],
    readiness: { canGenerateStrategy: true, canGenerateSkeleton: false, canGenerateBeatSheet: false, canGenerateChapterList: false, blockingReasons: [] },
    source: "empty",
    activeVersionId: null,
  };
  const volCtxWithGoal = await loadGenerationContext({
    novelId: "novel-with-goal",
    workspace: emptyWorkspace,
    storyMacroPlanService: macroService,
  });
  assert.equal(volCtxWithGoal.novel.bookGoal?.scaleLabel, "宗门经营级");
  const volCtxLegacy = await loadGenerationContext({
    novelId: "novel-legacy",
    workspace: { ...emptyWorkspace, novelId: "novel-legacy" },
    storyMacroPlanService: macroService,
  });
  assert.equal(volCtxLegacy.novel.bookGoal, null);

  // 4. BookEditSnapshot includes unclipped BookGoal and separates ending_flavor cleanly.
  const editSnapshot = await loadBookEditSnapshot("novel-with-goal", prisma);
  assert.equal(editSnapshot.crossStageContext?.bookGoal?.scaleLabel, "宗门经营级");
  const editText = renderBookEditSnapshotText(editSnapshot);
  assert.match(editText, /全书目标/);
  assert.match(editText, /独立丹铺掌柜/);
  assert.match(editText, /不要飞升上界/);
  assert.match(editText, /全书结局气质：烟火安稳的余味/);
  assert.doesNotMatch(editText, /core_relationship_end/);

  const legacyEditSnapshot = await loadBookEditSnapshot("novel-legacy", prisma);
  assert.equal(legacyEditSnapshot.crossStageContext?.bookGoal, undefined);
  assert.doesNotMatch(renderBookEditSnapshotText(legacyEditSnapshot), /全书目标（/);

  // 5. Final review forwards book_goal as required non-summarizable block and updates sourceHash when BookGoal changes.
  for (const novelId of ["novel-with-goal", "novel-legacy"]) {
    for (const [idx, text] of ["第一章开篇。", "第二章经营。", "第三章终局守住丹铺。"].entries()) {
      await prisma.chapter.create({
        data: {
          id: `${novelId}-ch-${idx + 1}`,
          novelId,
          order: idx + 1,
          title: `第${idx + 1}章`,
          content: text,
          chapterStatus: "completed",
          generationState: "approved",
        },
      });
    }
  }

  const manuscriptWithGoal = await readFinalManuscript(prisma, "novel-with-goal");
  const manuscriptLegacy = await readFinalManuscript(prisma, "novel-legacy");
  const capturedFinalCalls = [];
  t.mock.method(runner, "runStructuredPrompt", async ({ asset, promptInput, contextBlocks }) => {
    capturedFinalCalls.push({ asset, promptInput, contextBlocks });
    return { output: { findings: [] } };
  });

  const lastWithGoal = manuscriptWithGoal.chapters[2];
  await inspectFinalChapter("novel-with-goal", lastWithGoal.id, lastWithGoal.sourceHash);
  const lastLegacy = manuscriptLegacy.chapters[2];
  await inspectFinalChapter("novel-legacy", lastLegacy.id, lastLegacy.sourceHash);

  assert.equal(capturedFinalCalls.length, 2);
  assert.equal(capturedFinalCalls[0].asset.id, "novel.director.final_inspection");
  assert.equal(capturedFinalCalls[0].asset.version, "v3");
  assert.ok(capturedFinalCalls[0].contextBlocks.some((b) => b.id === "book_goal" && b.required && b.allowSummary === false));
  assert.equal(capturedFinalCalls[0].promptInput.book.bookGoal.authorLocked.length, 4);
  assert.equal(capturedFinalCalls[1].contextBlocks, undefined);
  assert.equal(capturedFinalCalls[1].promptInput.book.bookGoal, undefined);

  // Verify finalInspectionPrompt renders book_goal cleanly once when selected via contextBlocks.
  const renderedMessages = finalInspectionPrompt.render(capturedFinalCalls[0].promptInput, {
    blocks: capturedFinalCalls[0].contextBlocks,
    selectedBlockIds: ["book_goal"],
    droppedBlockIds: [],
    summarizedBlockIds: [],
    estimatedInputTokens: 100,
  });
  assert.match(String(renderedMessages[0].content), /book_goal/);
  assert.match(String(renderedMessages[1].content), /不要飞升上界/);
  assert.equal(String(renderedMessages[1].content).match(/不要飞升上界/g)?.length, 1);

  // Updating BookGoal invalidates sourceHash cleanly.
  await prisma.novel.update({
    where: { id: "novel-with-goal" },
    data: {
      bookGoalJson: serializeBookGoal({
        ...LOCKED_SHOPKEEPER_GOAL,
        authorStatement: "最终把丹铺开成外门第一商号。",
        updatedAt: "2026-12-19T09:00:00.000Z",
      }),
    },
  });
  const manuscriptAfterGoalEdit = await readFinalManuscript(prisma, "novel-with-goal");
  assert.notEqual(manuscriptAfterGoalEdit.chapters[2].sourceHash, lastWithGoal.sourceHash);
});
