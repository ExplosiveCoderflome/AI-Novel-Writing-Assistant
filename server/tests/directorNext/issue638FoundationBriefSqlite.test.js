require("../../scripts/testing/sqlite-preload.cjs");
const assert = require("node:assert/strict");
const test = require("node:test");
const express = require("express");
const { once } = require("node:events");
const { prisma } = require("../../dist/db/prisma.js");
const { errorHandler } = require("../../dist/middleware/errorHandler");
const { registerNovelBaseRoutes } = require("../../dist/modules/novel/setup/http/novelBaseRoutes.js");
const { novelCreateResourceRecommendationService } = require("../../dist/services/novel/NovelCreateResourceRecommendationService.js");
const {
  FOUNDATION_BRIEF_MAX_CHARS,
  buildFoundationBrief,
  extractFoundationBriefFromSeedPayload,
  mergeFoundationIntoSeedPayload,
  readNovelManualFoundationBrief,
} = require("../../dist/services/novel/director/state/foundationBrief.js");
const {
  buildDirectorBookContractContextBlocks,
  buildStoryMacroDecompositionContextBlocks,
  buildStoryMacroFieldRegenerationContextBlocks,
} = require("../../dist/prompting/prompts/novel/planningContextBlocks.js");
const {
  storyMacroDecompositionPrompt,
  storyMacroFieldRegenerationPrompt,
} = require("../../dist/prompting/prompts/novel/storyMacro.prompts.js");
const { directorBookContractPrompt } = require("../../dist/prompting/prompts/novel/directorPlanning.prompts.js");
const { selectContextBlocks } = require("../../dist/prompting/core/contextSelection.js");
const { bookContractInput } = require("../../dist/app/director/productionInputs.js");

function makeSampleRecommendation(overrides = {}) {
  return {
    summary: "建议以悬疑探案为骨架，搭配克制日常形成反差节奏。",
    genre: {
      id: "genre-mystery",
      name: "悬疑",
      path: "悬疑 / 都市悬疑",
      reason: "主线由旧案线索牵引，适合长篇渐进揭秘。",
      source: "ai_recommended",
    },
    primaryStoryMode: {
      id: "mode-investigate",
      name: "抽丝剥茧",
      path: "悬疑推进 / 抽丝剥茧",
      reason: "每章依靠新证据推进认知变化。",
      source: "ai_recommended",
    },
    secondaryStoryMode: {
      id: "mode-daily",
      name: "人间烟火",
      path: "日常推进 / 人间烟火",
      reason: "用日常细节缓冲紧张感，增强人物真实感。",
      source: "ai_recommended",
    },
    powerSystem: {
      mode: "none",
      reason: "现实悬疑不适合叠加超自然升级体系。",
      source: "ai_recommended",
    },
    caution: "避免过早揭穿最终幕后黑手，保持每卷至少一个独立闭环。",
    recommendedAt: "2026-12-26T00:00:00.000Z",
    ...overrides,
  };
}

async function cleanupFixtures(ids) {
  for (const novelId of ids.novelIds ?? []) {
    await prisma.novelWorkflowTask.deleteMany({ where: { novelId } });
    await prisma.novel.deleteMany({ where: { id: novelId } });
  }
  for (const taskId of ids.taskIds ?? []) {
    await prisma.novelWorkflowTask.deleteMany({ where: { id: taskId } });
  }
  if (ids.modeIds?.length) {
    await prisma.novelStoryMode.deleteMany({ where: { id: { in: ids.modeIds } } });
  }
  if (ids.genreIds?.length) {
    await prisma.novelGenre.deleteMany({ where: { id: { in: ids.genreIds } } });
  }
}

test("#638 buildFoundationBrief preserves rationale & caution and enforces bounded length", () => {
  assert.equal(buildFoundationBrief({ recommendation: null, promptBlock: "" }), null);
  const rec = makeSampleRecommendation();
  const longPromptBlock = "补充底座规则说明。".repeat(350);
  const brief = buildFoundationBrief({ recommendation: rec, promptBlock: longPromptBlock });
  assert.ok(brief);
  assert.ok(brief.length <= FOUNDATION_BRIEF_MAX_CHARS, `expected <= ${FOUNDATION_BRIEF_MAX_CHARS}, got ${brief.length}`);
  assert.match(brief, /推荐综述：/);
  assert.match(brief, /题材基底（悬疑 \/ 都市悬疑）/);
  assert.match(brief, /主推进模式（悬疑推进 \/ 抽丝剥茧）/);
  assert.match(brief, /副推进模式（日常推进 \/ 人间烟火）/);
  assert.match(brief, /避坑提示：避免过早揭穿最终幕后黑手/);

  const merged = mergeFoundationIntoSeedPayload(JSON.stringify({ basicForm: { title: "旧书信" } }), {
    aiRecommended: true,
    recommendation: rec,
    promptBlock: "底座块",
    foundationBrief: brief,
  });
  const parsed = JSON.parse(merged);
  assert.equal(parsed.basicForm.title, "旧书信");
  assert.equal(extractFoundationBriefFromSeedPayload(merged), brief);
});

test("#638 POST /novels persists foundationBrief for both server auto-recommend and card-applied paths, returning foundation", async () => {
  const rec = makeSampleRecommendation();
  const taskIds = ["task-638-auto", "task-638-card", "task-638-plain"];
  const genreIds = [rec.genre.id];
  const modeIds = [rec.primaryStoryMode.id, rec.secondaryStoryMode.id];
  const createdNovelIds = [];
  await cleanupFixtures({ taskIds, novelIds: [], genreIds, modeIds });

  await prisma.novelGenre.create({ data: { id: rec.genre.id, name: rec.genre.name } });
  await prisma.novelStoryMode.createMany({
    data: [
      { id: rec.primaryStoryMode.id, name: rec.primaryStoryMode.name, profileJson: "{}" },
      { id: rec.secondaryStoryMode.id, name: rec.secondaryStoryMode.name, profileJson: "{}" },
    ],
  });
  await prisma.novelWorkflowTask.createMany({
    data: taskIds.map((id) => ({
      id,
      lane: "manual_create",
      title: `任务 ${id}`,
      status: "waiting_approval",
      seedPayloadJson: JSON.stringify({ basicForm: { title: `书名 ${id}` } }),
    })),
  });

  const originalResolve = novelCreateResourceRecommendationService.resolveRequired.bind(novelCreateResourceRecommendationService);
  novelCreateResourceRecommendationService.resolveRequired = async (input) => {
    const isCardOrPlain = Boolean(input.genreId && input.primaryStoryModeId);
    return {
      aiRecommended: !isCardOrPlain,
      genreId: rec.genre.id,
      primaryStoryModeId: rec.primaryStoryMode.id,
      secondaryStoryModeId: rec.secondaryStoryMode.id,
      recommendation: rec,
      promptBlock: "题材基底：悬疑 / 都市悬疑\n核心驱动：线索推进",
    };
  };

  const router = express.Router();
  registerNovelBaseRoutes({
    router,
    readDirectorIdentity: async (novelId) => ({ version: "v2", epoch: 0, sourceRoute: `/lab/director/${novelId}` }),
    novelService: {
      listNovels: async () => ({ items: [], total: 0 }),
      createNovel: async () => { throw new Error("manual workflow uses createManualWorkflowNovel"); },
      getNovelById: async () => null,
      updateNovel: async () => { throw new Error("unused"); },
      deleteNovel: async () => undefined,
    },
  });
  const app = express();
  app.use(express.json());
  app.use("/api/novels", router);
  app.use(errorHandler);
  const server = app.listen(0);
  await once(server, "listening");

  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const post = async (body) => {
      const res = await fetch(`${base}/api/novels`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      return { status: res.status, json: await res.json() };
    };

    // Path A: server auto-recommendation (no genre/mode supplied)
    const autoRes = await post({
      manualWorkflowTaskId: "task-638-auto",
      title: "自动推荐样书",
    });
    assert.equal(autoRes.status, 201);
    createdNovelIds.push(autoRes.json.data.id);
    assert.equal(autoRes.json.data.foundation.aiRecommended, true);
    assert.match(autoRes.json.data.foundation.foundationBrief, /避坑提示：/);
    const autoBrief = await readNovelManualFoundationBrief(autoRes.json.data.id);
    assert.equal(autoBrief, autoRes.json.data.foundation.foundationBrief);

    // Path B: frontend card recommendation applied before submit
    const cardRes = await post({
      manualWorkflowTaskId: "task-638-card",
      title: "卡片推荐样书",
      genreId: rec.genre.id,
      primaryStoryModeId: rec.primaryStoryMode.id,
      secondaryStoryModeId: rec.secondaryStoryMode.id,
      resourceRecommendation: rec,
    });
    assert.equal(cardRes.status, 201);
    createdNovelIds.push(cardRes.json.data.id);
    assert.equal(cardRes.json.data.foundation.aiRecommended, false);
    assert.match(cardRes.json.data.foundation.foundationBrief, /抽丝剥茧/);
    const cardBrief = await readNovelManualFoundationBrief(cardRes.json.data.id);
    assert.equal(cardBrief, cardRes.json.data.foundation.foundationBrief);

    // Path C: pure manual create without AI recommendation -> zero foundation saved or returned
    const plainRes = await post({
      manualWorkflowTaskId: "task-638-plain",
      title: "纯手动样书",
      genreId: rec.genre.id,
      primaryStoryModeId: rec.primaryStoryMode.id,
      secondaryStoryModeId: rec.secondaryStoryMode.id,
    });
    assert.equal(plainRes.status, 201);
    createdNovelIds.push(plainRes.json.data.id);
    assert.equal(plainRes.json.data.foundation, undefined);
    assert.equal(await readNovelManualFoundationBrief(plainRes.json.data.id), null);
  } finally {
    novelCreateResourceRecommendationService.resolveRequired = originalResolve;
    server.close();
    await once(server, "close");
    await cleanupFixtures({ taskIds, novelIds: createdNovelIds, genreIds, modeIds });
  }
});

test("#638 story_macro and book_contract include foundationBrief as optional dropped-first block and stay identical without it", async () => {
  const brief = buildFoundationBrief({
    recommendation: makeSampleRecommendation(),
    promptBlock: "底座细节".repeat(120),
  });

  // 1. Without foundationBrief -> zero new block
  const macroWithout = buildStoryMacroDecompositionContextBlocks({ storyInput: "核心故事", projectContext: "标题：测试" });
  assert.equal(macroWithout.some((b) => b.id === "foundation_brief"), false);

  const regenWithout = buildStoryMacroFieldRegenerationContextBlocks({
    field: "selling_point",
    storyInput: "核心故事",
    projectContext: "标题：测试",
    expansionSummary: "exp",
    decompositionSummary: "dec",
    constraints: ["c1"],
    lockedFields: [],
  });
  assert.equal(regenWithout.some((b) => b.id === "foundation_brief"), false);

  const contractInputBase = {
    idea: "核心故事",
    context: { title: "测试" },
    candidate: {
      id: "n1",
      workingTitle: "测试",
      logline: "logline",
      positioning: "",
      sellingPoint: "sp",
      coreConflict: "cc",
      protagonistPath: "pp",
      endingDirection: "",
      hookStrategy: "hs",
      progressionLoop: "pl",
      whyItFits: "",
      toneKeywords: [],
      targetChapterCount: 30,
    },
    storyMacroPlan: null,
    targetChapterCount: 30,
  };
  const contractWithout = buildDirectorBookContractContextBlocks(contractInputBase);
  assert.equal(contractWithout.some((b) => b.id === "foundation_brief"), false);

  // 2. With foundationBrief -> optional production_foundation block included under normal budget
  const macroWith = buildStoryMacroDecompositionContextBlocks({ storyInput: "核心故事", projectContext: "标题：测试", foundationBrief: brief });
  const macroBlock = macroWith.find((b) => b.id === "foundation_brief");
  assert.ok(macroBlock);
  assert.equal(macroBlock.required, false);
  assert.equal(macroBlock.group, "production_foundation");
  const normalSel = selectContextBlocks(macroWith, storyMacroDecompositionPrompt.contextPolicy);
  assert.ok(normalSel.selectedBlocks.some((b) => b.id === "foundation_brief"));

  // Under tight budget -> foundation_brief drops without displacing required story_input
  const tightSel = selectContextBlocks(macroWith, { ...storyMacroDecompositionPrompt.contextPolicy, maxTokensBudget: 30 });
  assert.ok(tightSel.selectedBlocks.some((b) => b.id === "story_input"));
  assert.ok(tightSel.droppedBlockIds.includes("foundation_brief"));

  const regenWith = buildStoryMacroFieldRegenerationContextBlocks({
    field: "selling_point",
    storyInput: "核心故事",
    projectContext: "标题：测试",
    expansionSummary: "exp",
    decompositionSummary: "dec",
    constraints: ["c1"],
    lockedFields: [],
    foundationBrief: brief,
  });
  assert.ok(regenWith.some((b) => b.id === "foundation_brief"));
  const regenTight = selectContextBlocks(regenWith, { ...storyMacroFieldRegenerationPrompt.contextPolicy, maxTokensBudget: 50 });
  assert.ok(regenTight.selectedBlocks.some((b) => b.id === "story_input"));
  assert.ok(regenTight.droppedBlockIds.includes("foundation_brief"));

  const contractWith = buildDirectorBookContractContextBlocks({ ...contractInputBase, foundationBrief: brief });
  assert.ok(contractWith.some((b) => b.id === "foundation_brief"));
  const contractTight = selectContextBlocks(contractWith, { ...directorBookContractPrompt.contextPolicy, maxTokensBudget: 80 });
  assert.ok(contractTight.selectedBlocks.some((b) => b.id === "book_direction"));
  assert.ok(contractTight.droppedBlockIds.includes("foundation_brief"));

  // 3. bookContractInput loads persisted foundationBrief from DB manual_create task
  const novelId = "n-638-contract";
  const taskId = "t-638-contract";
  await cleanupFixtures({ taskIds: [taskId], novelIds: [novelId] });
  await prisma.novel.create({ data: { id: novelId, title: "合同上下文测试书", directorVersion: "v2" } });
  await prisma.novelWorkflowTask.create({
    data: {
      id: taskId,
      novelId,
      lane: "manual_create",
      title: "合同上下文测试书",
      status: "waiting_approval",
      seedPayloadJson: mergeFoundationIntoSeedPayload(null, {
        aiRecommended: true,
        recommendation: makeSampleRecommendation(),
        promptBlock: "底座规则",
        foundationBrief: brief,
      }),
    },
  });
  try {
    const promptInput = await bookContractInput(
      {
        runId: "r-638",
        contract: {
          runId: "r-638",
          novelId,
          driver: "auto",
          planVersion: "v2",
          scope: "book",
          stepIdsInScope: null,
          chapterRange: null,
          issuePolicy: { mode: "completion_first", version: "v1" },
          modelConfig: { route: "deepseek", model: "deepseek-chat", version: "v1" },
          tokenBudget: null,
          rejectionBudget: 3,
          launchInput: { storyInput: "核心方向", estimatedChapterCount: 30, worldMode: "skip", targetMode: "opening" },
        },
      },
      { getPlan: async () => ({ decomposition: { selling_point: "s", core_conflict: "c", growth_path: "g", main_hook: "h", progression_loop: "p", major_payoffs: [], ending_flavor: "" }, constraints: [] }) },
    );
    assert.equal(promptInput.foundationBrief, brief);
  } finally {
    await cleanupFixtures({ taskIds: [taskId], novelIds: [novelId] });
  }
});

test("#638 English novels generate English foundation brief labels with no Chinese wrapper text", async () => {
  const enRec = {
    summary: "Anchor the novel around forensic mystery.",
    genre: {
      id: "g-638-en",
      name: "Mystery",
      path: "Mystery / Procedural",
      reason: "Clue-driven escalation keeps chapters taut.",
      source: "ai_recommended",
    },
    primaryStoryMode: {
      id: "m-638-en-1",
      name: "Investigation",
      path: "Mystery / Investigation",
      reason: "Each chapter uncovers a new verifiable lead.",
      source: "ai_recommended",
    },
    secondaryStoryMode: {
      id: "m-638-en-2",
      name: "Slice of Life",
      path: "Daily / Quiet Beats",
      reason: "Provides breathing room between reveals.",
      source: "ai_recommended",
    },
    powerSystem: {
      mode: "none",
      reason: "Grounded realism forbids supernatural tiers.",
      source: "ai_recommended",
    },
    caution: "Do not reveal the mastermind before Volume 2.",
    recommendedAt: "2026-12-26T00:00:00.000Z",
  };
  const brief = buildFoundationBrief({
    recommendation: enRec,
    promptBlock: "Genre foundation: Mystery / Procedural",
    writingLanguage: "en",
  });
  assert.ok(brief);
  assert.match(brief, /Recommendation summary:/);
  assert.match(brief, /Genre foundation \(Mystery \/ Procedural\):/);
  assert.match(brief, /Primary story mode \(Mystery \/ Investigation\):/);
  assert.match(brief, /Secondary story mode \(Daily \/ Quiet Beats\):/);
  assert.match(brief, /Power system \(none\):/);
  assert.match(brief, /Caution: Do not reveal the mastermind/);
  assert.match(brief, /Creative foundation summary:/);
  assert.equal(/[\u4e00-\u9fff]/.test(brief), false, `expected zero Chinese chars in EN brief, got:\n${brief}`);

  const novelId = "n-638-en-read";
  const taskId = "t-638-en-read";
  await cleanupFixtures({ taskIds: [taskId], novelIds: [novelId] });
  await prisma.novel.create({ data: { id: novelId, title: "EN Brief Test", writingLanguage: "en", directorVersion: "v2" } });
  await prisma.novelWorkflowTask.create({
    data: {
      id: taskId,
      novelId,
      lane: "manual_create",
      title: "EN Brief Test",
      status: "waiting_approval",
      seedPayloadJson: JSON.stringify({
        basicForm: { title: "EN Brief Test", writingLanguage: "en" },
        resourceRecommendation: enRec,
        foundationPromptBlock: "Genre foundation: Mystery / Procedural",
      }),
    },
  });
  try {
    const readBrief = await readNovelManualFoundationBrief(novelId);
    assert.ok(readBrief);
    assert.match(readBrief, /Recommendation summary:/);
    assert.match(readBrief, /Caution:/);
    assert.equal(/[\u4e00-\u9fff]/.test(readBrief), false);
  } finally {
    await cleanupFixtures({ taskIds: [taskId], novelIds: [novelId] });
  }
});

test("#638 resolveRequired server assembly path for English novels emits zero Chinese characters", async () => {
  const genreId = "genre_en_test_638_mystery";
  const primaryId = "story_mode_en_test_638_investigation";
  const secondaryId = "story_mode_en_test_638_slow_burn";
  await cleanupFixtures({ genreIds: [genreId], modeIds: [primaryId, secondaryId] });
  await prisma.novelGenre.create({
    data: {
      id: genreId,
      name: "Forensic Mystery",
      description: "Grounded clues and deduction.",
      template: "Anchor reveals in observable evidence.",
    },
  });
  await prisma.novelStoryMode.createMany({
    data: [
      {
        id: primaryId,
        name: "Case Investigation",
        description: "Drive chapters through testable clues.",
        template: "End each beat with a sharper question.",
        profileJson: JSON.stringify({
          coreDrive: "Uncover verifiable truth through deduction.",
          readerReward: "Fair clue payoffs every few chapters.",
          progressionUnits: ["new lead", "contradiction", "deduction"],
          allowedConflictForms: ["witness evasion", "time pressure"],
          forbiddenConflictForms: ["deus ex machina confessions"],
          conflictCeiling: "medium",
          resolutionStyle: "Logic and evidence confrontation.",
          chapterUnit: "One lead tested per chapter.",
          volumeReward: "Close one major case arc.",
          mandatorySignals: ["physical evidence", "alibi check"],
          antiSignals: ["unearned intuition leaps"],
        }),
      },
      {
        id: secondaryId,
        name: "Quiet Camaraderie",
        description: "Warm partner moments between leads.",
        profileJson: "{}", // Intentionally empty to verify EN default profile fallback too
      },
    ],
  });

  try {
    const resolved = await novelCreateResourceRecommendationService.resolveRequired({
      writingLanguage: "en",
      genreId,
      primaryStoryModeId: primaryId,
      secondaryStoryModeId: secondaryId,
      powerSystemPreference: "none",
      title: "Glass Ledger",
    });
    assert.match(resolved.promptBlock, /Story mode constraints:/);
    assert.match(resolved.promptBlock, /Primary story mode: Case Investigation/);
    assert.match(resolved.promptBlock, /Core drive: Uncover verifiable truth through deduction\./);
    assert.match(resolved.promptBlock, /Secondary story mode: Quiet Camaraderie/);
    assert.match(resolved.promptBlock, /Core drive: Sustain serial engagement/);
    assert.equal(
      /[\u4e00-\u9fff]/.test(resolved.promptBlock),
      false,
      `expected zero Chinese chars in EN promptBlock, got:\n${resolved.promptBlock}`,
    );

    const brief = buildFoundationBrief({
      recommendation: resolved.recommendation,
      promptBlock: resolved.promptBlock,
      writingLanguage: "en",
      maxLength: 3000,
    });
    assert.ok(brief);
    assert.match(brief, /Story mode constraints:/);
    assert.match(brief, /Primary story mode: Case Investigation/);
    assert.match(brief, /Core drive:/);
    assert.equal(
      /[\u4e00-\u9fff]/.test(brief),
      false,
      `expected zero Chinese chars in EN foundationBrief, got:\n${brief}`,
    );
  } finally {
    await cleanupFixtures({ genreIds: [genreId], modeIds: [primaryId, secondaryId] });
  }
});
