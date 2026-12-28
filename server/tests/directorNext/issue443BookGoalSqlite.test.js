const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { initializeTemporarySqliteDatabase } = require("../testInfrastructure/tempSqliteDatabase.cjs");

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "issue443-book-goal-"));

process.env.DB_PROVIDER = "sqlite";
process.env.AI_NOVEL_APP_DATA_DIR = tempDir;
process.env.DATABASE_URL = initializeTemporarySqliteDatabase(tempDir, "test.db", { autoCleanup: true });
process.env.NODE_ENV = "test";
process.env.AI_NOVEL_RUNTIME = "desktop";

const { prisma } = require("../../dist/db/prisma");
const {
  assignBookEndingOptionId,
  BOOK_GOAL_ITEM_KEYS,
  bookEndingOptionsResultSchema,
  buildOrganizeBookGoalRequest,
  formatBookEndingOptionStatement,
  normalizeBookEndingStagePreviews,
  normalizeBookGoal,
  parseBookGoalJson,
  resolveSuppliedEndingIdea,
  serializeBookGoal,
  saveBookGoalInputSchema,
} = require("@ai-novel/shared/types/director/bookGoal");
const {
  DirectorBookGoalService,
  enforceBookGoalSourceSafety,
  loadNovelContextForBookGoal,
  suggestBookEndingOptionsFromContext,
} = require("../../dist/app/director/bookGoal");
const runner = require("../../dist/prompting/core/promptRunner");
const { serializeConstraintPayload } = require("../../dist/services/novel/storyMacro/storyMacroPlanPersistence");
const {
  buildOpeningConfirmRequest,
  resolveOpeningEndingSelection,
} = require("../../dist/app/director/bookOpeningAgent/launch");
const { createEmptyOpeningBrief } = require("../../dist/app/director/bookOpeningAgent/brief");
const { readDirectorWorkspace, readDirectorWorkspaceStatus } = require("../../dist/app/director/workspace");
const { listRegisteredPromptAssets } = require("../../dist/prompting/registry");
const { bookGoalOrganizePrompt } = require("../../dist/prompting/prompts/novel/director/bookGoalOrganize.prompt");
const { bookEndingOptionsPrompt } = require("../../dist/prompting/prompts/novel/director/bookEndingOptions.prompt");

test.after(async () => {
  await prisma.$disconnect();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test("BookGoal normalization preserves all 7 keys, coerces blank items to open, and tolerates legacy null/corrupt JSON", () => {
  assert.equal(parseBookGoalJson(null), null);
  assert.equal(parseBookGoalJson(""), null);
  assert.equal(parseBookGoalJson("{bad-json"), null);

  const normalized = normalizeBookGoal({
    authorStatement: "希望主角走出宗门，站上丹道巅峰。",
    scaleLabel: "大陆丹道巅峰",
    items: [
      { key: "protagonist_end_state", value: "成为大陆丹道魁首", source: "author_locked" },
      { key: "avoid", value: "   ", source: "author_locked" },
      { key: "final_emotion", value: "畅快回甘", source: "ai_suggested", reason: "贴合底层逆袭主线" },
    ],
  }, "2026-12-17T10:00:00.000Z");

  assert.equal(normalized.items.length, BOOK_GOAL_ITEM_KEYS.length);
  assert.deepEqual(normalized.items.map((item) => item.key), [...BOOK_GOAL_ITEM_KEYS]);
  assert.equal(normalized.items.find((item) => item.key === "protagonist_end_state").source, "author_locked");
  assert.equal(normalized.items.find((item) => item.key === "avoid").source, "open");
  assert.equal(normalized.items.find((item) => item.key === "avoid").value, "");
  assert.equal(normalized.items.find((item) => item.key === "final_emotion").reason, "贴合底层逆袭主线");

  const roundTripped = parseBookGoalJson(serializeBookGoal(normalized));
  assert.deepEqual(roundTripped, normalized);
});

test("enforceBookGoalSourceSafety never allows AI guesses to become author_locked when authorStatement is empty", () => {
  const existing = normalizeBookGoal({
    authorStatement: "不要后宫",
    items: [
      { key: "avoid", value: "不要后宫", source: "author_locked" },
    ],
  }, "2026-12-17T10:00:00.000Z");

  const aiRaw = normalizeBookGoal({
    authorStatement: "",
    scaleLabel: "宗门破局",
    items: [
      { key: "protagonist_end_state", value: "成为宗门丹堂长老", source: "author_locked" },
      { key: "avoid", value: "不要后宫", source: "author_locked" },
      { key: "final_conflict", value: "", source: "author_locked" },
    ],
  }, "2026-12-17T10:05:00.000Z");

  const safe = enforceBookGoalSourceSafety(aiRaw, {
    authorStatement: "",
    existingBookGoal: existing,
  });

  assert.equal(safe.items.find((item) => item.key === "protagonist_end_state").source, "ai_suggested");
  assert.equal(safe.items.find((item) => item.key === "avoid").source, "author_locked");
  assert.equal(safe.items.find((item) => item.key === "final_conflict").source, "open");

  const rewritten = enforceBookGoalSourceSafety(normalizeBookGoal({
    authorStatement: "模型改写后的原话",
    authorStatementSource: "author_locked",
    items: [
      { key: "avoid", value: "可以后宫", source: "author_locked" },
      { key: "protagonist_end_state", value: "称霸诸天", source: "author_locked" },
    ],
  }, "2026-12-17T10:06:00.000Z"), {
    authorStatement: "模型改写后的原话",
    authorStatementConfirmed: true,
    existingBookGoal: existing,
  });
  assert.equal(rewritten.items.find((item) => item.key === "avoid").value, "不要后宫");
  assert.equal(rewritten.items.find((item) => item.key === "avoid").source, "author_locked");
  assert.equal(rewritten.items.find((item) => item.key === "protagonist_end_state").source, "author_locked");

  const fromRecommendation = enforceBookGoalSourceSafety(normalizeBookGoal({
    authorStatement: "出宗登顶九州丹道",
    authorStatementSource: "ai_suggested",
    items: [{ key: "protagonist_end_state", value: "成为九州丹道宗师", source: "author_locked" }],
  }, "2026-12-17T10:07:00.000Z"), {
    authorStatement: "出宗登顶九州丹道",
    authorStatementConfirmed: false,
    existingBookGoal: null,
  });
  assert.equal(fromRecommendation.authorStatement, "");
  assert.equal(fromRecommendation.items.find((item) => item.key === "protagonist_end_state").source, "ai_suggested");
});

test("ending idea, option ids, and organize requests keep AI text out of author authority", () => {
  assert.equal(resolveSuppliedEndingIdea(undefined, "方案里的暂定结局"), "方案里的暂定结局");
  assert.equal(resolveSuppliedEndingIdea("", "方案里的暂定结局"), undefined);
  assert.equal(resolveSuppliedEndingIdea("   ", "方案里的暂定结局"), undefined);
  assert.equal(resolveSuppliedEndingIdea("作者新写的结局", "方案里的暂定结局"), "作者新写的结局");

  const longId = "o".repeat(64);
  const seen = new Set([longId]);
  const collided = assignBookEndingOptionId(longId, 1, seen);
  assert.equal(collided.length <= 64, true);
  assert.notEqual(collided, longId);
  assert.equal(seen.has(collided), true);

  assert.equal(
    formatBookEndingOptionStatement({ title: "Leave the sect", scaleLabel: "Continental", summary: "She founds her own hall." }, "en"),
    "Leave the sect (Continental): She founds her own hall.",
  );

  const request = buildOrganizeBookGoalRequest({
    statement: "Leave the sect (Continental): She founds her own hall.",
    origin: "ai",
    existingBookGoal: normalizeBookGoal({
      authorStatement: "不要后宫",
      items: [{ key: "avoid", value: "不要后宫", source: "author_locked" }],
      updatedAt: "2026-12-17T10:00:00.000Z",
    }, "2026-12-17T10:00:00.000Z"),
    writingLanguage: "en",
  });
  assert.equal(request.authorStatement, "");
  assert.equal(request.authorStatementConfirmed, false);
  assert.match(request.tentativeAiEndingDirection, /Leave the sect/);
  assert.equal(request.existingBookGoal.items.find((item) => item.key === "avoid").value, "不要后宫");
  assert.equal(request.existingBookGoal.items.find((item) => item.key === "avoid").source, "author_locked");
});

test("buildOpeningConfirmRequest removes hardcoded default ending and separates author-confirmed vs tentative endings", () => {
  const brief = {
    ...createEmptyOpeningBrief("zh-CN"),
    workingTitle: "废丹里爬出个丹圣",
    logline: "杂役周鸣用丹道拆解废丹危机一步步破局。",
    sellingPoint: "规则内丹道反杀",
    coreConflict: "杂役与亲传弟子的生死博弈",
    protagonistPath: "从杂役步步成长",
    endingDirection: "",
  };

  // Case 1: Empty ending -> NEVER injects hardcoded cliché fallback
  const unsetReq = buildOpeningConfirmRequest({
    sessionId: "sess-unset",
    brief,
    conversationSummary: "",
  });
  assert.equal(unsetReq.candidate.endingDirection, "");
  assert.doesNotMatch(unsetReq.idea, /结局方向|主角用自身成长闭合核心矛盾/);

  // Case 2: AI-tentative ending from brief (not author-confirmed)
  const tentativeBrief = { ...brief, endingDirection: "公开丹会掀翻亲传弟子并获得宗门正式位置" };
  const tentativeSelection = resolveOpeningEndingSelection(tentativeBrief, {});
  assert.equal(tentativeSelection.authorConfirmedEnding, "");
  assert.equal(tentativeSelection.tentativeEnding, "公开丹会掀翻亲传弟子并获得宗门正式位置");
  const tentativeReq = buildOpeningConfirmRequest({
    sessionId: "sess-tentative",
    brief: tentativeBrief,
    conversationSummary: "",
  });
  assert.match(tentativeReq.idea, /^结局方向：公开丹会掀翻亲传弟子并获得宗门正式位置（AI 暂定参考，非作者硬锁定）$/m);

  // Case 3: Author explicitly selected or typed an ending
  const authorReq = buildOpeningConfirmRequest({
    sessionId: "sess-author",
    brief: tentativeBrief,
    conversationSummary: "",
    overrides: {
      endingDirection: "走出宗门踏上大陆丹道巅峰，查清残魂来历，不要无脑后宫",
      endingDirectionAuthorConfirmed: true,
    },
  });
  assert.equal(authorReq.candidate.endingDirection, "走出宗门踏上大陆丹道巅峰，查清残魂来历，不要无脑后宫");
  assert.match(authorReq.idea, /^结局方向：走出宗门踏上大陆丹道巅峰/m);

  // Case 4: Author explicitly cleared the ending to leave open
  const clearedReq = buildOpeningConfirmRequest({
    sessionId: "sess-cleared",
    brief: tentativeBrief,
    conversationSummary: "",
    overrides: {
      endingDirection: "",
      endingDirectionAuthorConfirmed: false,
    },
  });
  assert.equal(clearedReq.candidate.endingDirection, "");
  assert.doesNotMatch(clearedReq.idea, /公开丹会/);
});

test("bookGoalOrganizePrompt and bookEndingOptionsPrompt are registered and render cleanly in zh-CN and en", () => {
  const registered = listRegisteredPromptAssets();
  assert.ok(
    registered.some((asset) => asset.id === "novel.director.book_goal.organize" && asset.version === "v1" && asset.management?.productPrompt),
    "Expected novel.director.book_goal.organize@v1 to be registered as a product prompt",
  );
  assert.ok(
    registered.some((asset) => asset.id === "novel.director.book_ending_options" && asset.version === "v3" && asset.management?.productPrompt),
    "Expected novel.director.book_ending_options@v3 to be registered as a product prompt",
  );

  const zhOrganizeMessages = bookGoalOrganizePrompt.render({
    authorStatement: "不要登顶，就想留在宗门开丹铺。",
    bookContextText: "书名：小丹铺\n预计章数：120",
    tentativeAiEndingDirection: "称霸修真界",
    aiAssumptions: ["后续可能离开宗门"],
  }, { writingLanguage: "zh-CN" });
  assert.equal(zhOrganizeMessages.length, 2);
  assert.match(String(zhOrganizeMessages[0].content), /严禁越权|绝不能/);
  assert.match(String(zhOrganizeMessages[1].content), /作者原话/);
  assert.match(String(zhOrganizeMessages[1].content), /AI 暂定结局参考/);

  const enOptionsMessages = bookEndingOptionsPrompt.render({
    bookContextText: "Title: The Rainy Harbor Ledger\nPlanned Chapters: 60",
    currentEndingIdea: "Expose the port commissioner without violence",
  }, { writingLanguage: "en" });
  assert.equal(enOptionsMessages.length, 2);
  assert.match(String(enOptionsMessages[0].content), /2 to 4 distinct/);
  assert.match(String(enOptionsMessages[0].content), /stageRoadmapPreview/);
  assert.match(String(enOptionsMessages[0].content), /routeDifferenceHighlight/);
  assert.match(String(enOptionsMessages[1].content), /Expose the port commissioner/);
});

test("P2 multi-ending stage roadmap comparison normalizes stage previews and preserves compatibility with legacy payloads", async (t) => {
  // Backward-compatible schema parse without stageRoadmapPreview
  const legacyParsed = bookEndingOptionsResultSchema.parse({
    options: [
      {
        id: "opt_1",
        title: "宗门破局",
        scaleLabel: "宗门内收束",
        summary: "守住宗门丹堂。",
        protagonistEndState: "执掌丹堂",
        whyItFits: "紧扣开篇",
      },
      {
        id: "opt_2",
        title: "出宗登顶",
        scaleLabel: "九州丹道巅峰",
        summary: "走遍九州丹会。",
        protagonistEndState: "丹道宗师",
        whyItFits: "支撑长篇",
      },
    ],
  });
  assert.equal(legacyParsed.options.length, 2);
  assert.equal(legacyParsed.options[0].stageRoadmapPreview, undefined);
  const output = bookEndingOptionsPrompt.outputSchema;
  assert.equal(output.safeParse(legacyParsed).success, false);
  const stage = { stageName: "山门", stageScope: "山门内", keyTurn: "下山" };
  for (const count of [0, 1, 2, 4, 5]) {
    const options = legacyParsed.options.map((option) => ({
      ...option, routeDifferenceHighlight: "走出山门", stageRoadmapPreview: Array(count).fill(stage),
    }));
    assert.equal(output.safeParse({ options }).success, count >= 2 && count <= 4);
    options[0].routeDifferenceHighlight = " ";
    assert.equal(output.safeParse({ options }).success, false);
  }

  // Stage preview normalization drops empty entries and caps at 4
  const normalizedStages = normalizeBookEndingStagePreviews([
    { stageName: "  宗门求生 ", stageScope: " 外门废丹房 ", keyTurn: " 揭穿执事暗手 " },
    { stageName: "   ", stageScope: "无效", keyTurn: "应丢弃" },
    { stageName: "中州丹会", stageScope: "中州丹域", keyTurn: "夺得魁首扬名" },
    { stageName: "丹盟清算", stageScope: "丹盟总坛", keyTurn: "重塑大陆丹道秩序" },
    { stageName: "终局余韵", stageScope: "山门新院", keyTurn: "传授新丹道" },
    { stageName: "超出上限阶段", stageScope: "上界", keyTurn: "应截断" },
  ]);
  assert.equal(normalizedStages.length, 4);
  assert.equal(normalizedStages[0].stageName, "宗门求生");
  assert.equal(normalizedStages[3].stageName, "终局余韵");

  t.mock.method(runner, "runStructuredPrompt", async ({ asset }) => {
    assert.equal(asset.id, "novel.director.book_ending_options");
    assert.equal(asset.version, "v3");
    return {
      output: {
        note: "以下 2 个方案在中期是否走出宗门上有明显路线差异。",
        options: [
          {
            id: "opt_1",
            title: "留在宗门重塑丹堂",
            scaleLabel: "宗门经营闭环",
            summary: "全程深耕宗门丹堂，化解内外危机。",
            protagonistEndState: "成为宗门新任丹堂之主",
            whyItFits: "适合 120 章紧凑节奏",
            pacingFitNote: null,
            routeDifferenceHighlight: "全程留在宗门内部经营博弈，不向外扩地图。",
            stageRoadmapPreview: [
              { stageName: "废丹立身", stageScope: "外门废丹房", keyTurn: "用废丹残渣救下关键长老" },
              { stageName: "丹堂夺权", stageScope: "青玄宗内门", keyTurn: "在宗门公审中扳倒旧堂主" },
            ],
          },
          {
            id: "opt_2",
            title: "出宗赴中州重定丹道",
            scaleLabel: "大陆丹道巅峰",
            summary: "中期离开宗门参与中州丹会，终局重塑大陆丹道格局。",
            protagonistEndState: "开创大陆新丹道秩序的一代丹圣",
            whyItFits: "适合多阶段舞台展开",
            pacingFitNote: "建议预留 240 章以上篇幅",
            routeDifferenceHighlight: "中期果断走出宗门，冲突升级为大陆丹盟格局对决。",
            stageRoadmapPreview: [
              { stageName: "宗门破局", stageScope: "青玄宗", keyTurn: "站稳脚跟并拿到中州丹会名额" },
              { stageName: "中州扬名", stageScope: "中州丹域", keyTurn: "以新丹方击败世家天骄" },
              { stageName: "丹圣终局", stageScope: "大陆丹盟总坛", keyTurn: "揭露残魂旧案并重立丹道规矩" },
            ],
          },
        ],
      },
    };
  });

  const suggested = await suggestBookEndingOptionsFromContext({
    bookContextText: "书名：废丹里爬出个丹圣\n预计章数：240",
    writingLanguage: "zh-CN",
    provider: "openai",
    model: "gpt-4o-mini",
  });
  assert.equal(suggested.options.length, 2);
  assert.match(suggested.options[0].routeDifferenceHighlight, /留在宗门/);
  assert.equal(suggested.options[0].stageRoadmapPreview.length, 2);
  assert.equal(suggested.options[1].stageRoadmapPreview.length, 3);
  assert.equal(suggested.options[1].stageRoadmapPreview[2].stageName, "丹圣终局");
});

test("DirectorBookGoalService persists bookGoalJson, projects into workspace, and updates materialsRevision", async () => {
  const service = new DirectorBookGoalService(prisma);
  const novel = await prisma.novel.create({
    data: {
      title: "丹道终局测试",
      description: "测试全书目标持久化与工作台投影。",
      directorVersion: "v2",
      estimatedChapterCount: 300,
      defaultChapterLength: 2800,
      writingLanguage: "zh-CN",
    },
  });

  // Legacy/new novel without bookGoalJson returns null cleanly
  const initialStatus = await readDirectorWorkspaceStatus(novel.id);
  const initialWorkspace = await readDirectorWorkspace(novel.id, { proseMode: "summary" });
  assert.equal(initialWorkspace.materials.bookGoal, null);
  assert.equal(await service.getBookGoal(novel.id), null);

  // Save structured BookGoal
  const saved = await service.saveBookGoal(novel.id, { expectedBookGoal: null, bookGoal: normalizeBookGoal({
    authorStatement: "主角离开青玄宗，站上九州丹道巅峰并揭开丹圣残魂身世，不要后宫。",
    scaleLabel: "九州丹道巅峰",
    scaleWarning: null,
    items: [
      { key: "protagonist_end_state", value: "成为九州公认丹道宗师", source: "author_locked" },
      { key: "world_reach", value: "从青玄宗走向九州丹盟与古丹遗迹", source: "author_locked" },
      { key: "avoid", value: "不要后宫线，不要无脑降智反派", source: "author_locked" },
      { key: "final_emotion", value: "历经代价后的从容与畅快", source: "ai_suggested", reason: "契合步步破局基调" },
    ],
  }, "2026-12-17T10:10:00.000Z") });

  assert.ok(saved);
  assert.equal(saved.scaleLabel, "九州丹道巅峰");
  assert.equal(saved.items.find((item) => item.key === "protagonist_end_state").source, "author_locked");

  const updatedStatus = await readDirectorWorkspaceStatus(novel.id);
  assert.notEqual(updatedStatus.materialsRevision, initialStatus.materialsRevision);
  assert.notEqual(updatedStatus.workspaceRevision, initialStatus.workspaceRevision);

  const updatedWorkspace = await readDirectorWorkspace(novel.id, { proseMode: "summary" });
  assert.equal(updatedWorkspace.materials.bookGoal.authorStatement, saved.authorStatement);
  assert.equal(updatedWorkspace.materials.bookGoal.scaleLabel, "九州丹道巅峰");
  assert.equal(
    updatedWorkspace.materials.bookGoal.items.find((item) => item.key === "avoid").value,
    "不要后宫线，不要无脑降智反派",
  );

  // Clearing BookGoal resets to null and changes materialsRevision again
  const cleared = await service.saveBookGoal(novel.id, { bookGoal: null, expectedBookGoal: saved });
  assert.equal(cleared, null);
  const clearedStatus = await readDirectorWorkspaceStatus(novel.id);
  assert.notEqual(clearedStatus.materialsRevision, updatedStatus.materialsRevision);
  const clearedWorkspace = await readDirectorWorkspace(novel.id, { proseMode: "summary" });
  assert.equal(clearedWorkspace.materials.bookGoal, null);
});

test("book goal organize and ending context reads the persisted engine.roadmap shape", async () => {
  const novel = await prisma.novel.create({
    data: {
      title: "路线上下文测试",
      description: "确认全书目标会读到真实落库的发展阶段。",
      directorVersion: "v2",
      writingLanguage: "zh-CN",
      estimatedChapterCount: 240,
    },
  });
  const constraintEngineJson = serializeConstraintPayload({
    constraints: ["不改已写正文"],
    constraintEngine: {
      premise: "丹道逆袭",
      conflict_axis: "自救与暴露",
      mystery_box: "废丹真相",
      pressure_source: "亲传弟子",
      growth_path: "杂役到丹圣",
      phase_model: [],
      hard_constraints: [],
      turning_points: [],
      roadmap: {
        stageScopeMode: "expanding",
        bookBounds: "从宗门杂役院走到九州丹道",
        openingScope: "废弃丹房",
        futurePossibilities: ["丹会"],
        changeAxes: ["地位"],
        stages: [
          {
            stageId: "stage-1",
            name: "绝境求生",
            stageScope: "杂役院",
            changeFocus: "稳住废丹",
            triggerAndDecision: "废丹发作",
            costAndConsequence: "留下痕迹",
            exitEvidence: "压毒成功",
          },
          {
            stageId: "stage-2",
            name: "丹道登顶",
            stageScope: "九州丹盟",
            changeFocus: "开创丹道",
            triggerAndDecision: "终局对决",
            costAndConsequence: "付出代价",
            exitEvidence: "真相大白",
          },
        ],
      },
    },
  });
  const stored = JSON.parse(constraintEngineJson);
  assert.equal(stored.roadmap, undefined);
  assert.equal(stored.engine.roadmap.stages[1].name, "丹道登顶");
  await prisma.storyMacroPlan.create({
    data: {
      novelId: novel.id,
      storyInput: "测试开书输入",
      constraintEngineJson,
    },
  });

  const context = await loadNovelContextForBookGoal(prisma, novel.id);
  assert.match(context.bookContextText, /当前全书边界: 从宗门杂役院走到九州丹道/);
  assert.match(context.bookContextText, /当前发展阶段: 绝境求生（杂役院） -> 丹道登顶（九州丹盟）/);
});

test("book goal saves reject stale drafts and merge only the requested field from another window", async () => {
  const { id } = await prisma.novel.create({ data: { title: "双窗口" } });
  const service = new DirectorBookGoalService();
  const save = (input) => service.saveBookGoal(id, saveBookGoalInputSchema.parse(input));
  const conflict = (error) => error.statusCode === 409;
  assert.equal(saveBookGoalInputSchema.safeParse({ bookGoal: null }).success, false);
  const initial = await save({ expectedBookGoal: null, bookGoal: normalizeBookGoal({
    items: [{ key: "final_conflict", value: "归还钥匙", source: "ai_suggested" }],
  }) });
  const expectedItem = initial.items.find((item) => item.key === "final_conflict");
  const locked = { key: "protagonist_end_state", value: "留在山门", source: "author_locked" };
  const next = await save({ expectedBookGoal: initial, bookGoal: normalizeBookGoal({ items: [expectedItem, locked] }) });
  await assert.rejects(save({ expectedBookGoal: initial, bookGoal: initial }), conflict);
  await assert.rejects(save({ expectedBookGoal: initial, bookGoal: null }), conflict);
  await assert.rejects(save({ expectedBookGoal: null, bookGoal: initial }), conflict);
  const merged = await save({ expectedItem, source: "author_locked" });
  assert.deepEqual(merged.items.find((item) => item.key === locked.key), locked);
  const finalConflict = merged.items.find((item) => item.key === "final_conflict");
  assert.equal(finalConflict.source, "author_locked");
  await assert.rejects(save({ expectedItem, source: "open" }), conflict);
  await assert.rejects(save({ expectedBookGoal: next, bookGoal: null }), conflict);
  const cleared = await save({ expectedItem: finalConflict, source: "open" });
  assert.deepEqual(cleared.items.filter((item) => item.value), [locked]);
  const results = await Promise.allSettled(["甲", "乙"].map((authorStatement) =>
    save({ expectedBookGoal: cleared, bookGoal: { ...cleared, authorStatement } })));
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(results.find((r) => r.status === "rejected").reason.statusCode, 409);
});
