const test = require("node:test");
const assert = require("node:assert/strict");
const { stubDatabaseMethod } = require("./legacyDirector/databasePorts");
const { prisma } = require("../dist/db/prisma");
const runner = require("../dist/prompting/core/promptRunner");
const { AppError, errorHandler } = require("../dist/middleware/errorHandler");
const { StoryMacroPlanService } = require("../dist/services/novel/storyMacro/StoryMacroPlanService");
const { NovelContinuationService } = require("../dist/services/novel/NovelContinuationService");
const { NovelCreateResourceRecommendationService } = require("../dist/services/novel/NovelCreateResourceRecommendationService");
const { WorldContextGateway } = require("../dist/services/novel/worldContext/WorldContextGateway");
const { bookContractInput } = require("../dist/app/director/productionInputs");
const { buildDirectorBookContractContextBlocks } = require("../dist/prompting/prompts/novel/planningContextBlocks");
const { selectContextBlocks } = require("../dist/prompting/core/contextSelection");
const { loadGenerationContext } = require("../dist/services/novel/volume/generation/context");
const { buildCommonNovelContext } = require("../dist/prompting/prompts/novel/volume/shared");
const { createDirectorProductionOptions } = require("../dist/app/director/productionComposition");
const { BookContractService } = require("../dist/services/novel/BookContractService");
const cast = require("../dist/services/novel/characterPrep/characterCastGeneration");
const { CharacterPreparationService } = require("../dist/services/novel/characterPrep/CharacterPreparationService");

const base = { id: "new", title: "续篇", writingLanguage: "zh-CN", bookGoalJson: null, projectMode: "co_pilot", aiFreedom: "low",
  genre: null, primaryStoryMode: null, secondaryStoryMode: null, characters: [], defaultChapterLength: 3000 };
const decomposition = { selling_point: "失踪者留下线索", core_conflict: "找人", main_hook: "下落何处", progression_loop: "追查再发现",
  growth_path: "承担责任", major_payoffs: ["找到证据"], ending_flavor: "希望" };
const plan = { storyInput: "失踪后继续追查", expansion: { expanded_premise: "继续寻找失踪者" }, decomposition, constraints: [], lockedFields: {} };
const profile = { coreDrive: "推进", readerReward: "兑现", chapterUnit: "选择", volumeReward: "揭晓", allowedConflictForms: [], forbiddenConflictForms: [], mandatorySignals: [], antiSignals: [], progressionUnits: [] };
const source = { id: "previous", title: "前作测试标题", characters: [{ name: "沈青", role: "主角", currentState: "仍然失踪" }],
  chapterSummaries: [{ chapter: { order: 80, title: "旧桥" }, summary: "钥匙被盟友带走", keyEvents: "未归" }],
  facts: [{ category: "世界", content: "北城无法使用传送门" }], plotBeats: [{ title: "旧约", content: "盟友尚欠一次承诺" }] };
function mockSource(t, mode = "continuation", sourceType = "novel", analysisId = null) {
  let reads = 0;
  stubDatabaseMethod(t, prisma.novel, "findUnique", async ({ where, select }) => {
    if (where.id === "previous") { reads++; return source; }
    if (select?.projectMode) { assert.equal(select.aiFreedom, true); assert.equal(select.writingMode, true); }
    return { ...base, writingMode: mode, sourceNovelId: sourceType === "novel" ? "previous" : null,
      sourceKnowledgeDocumentId: sourceType === "document" ? "doc" : null, continuationBookAnalysisId: analysisId, continuationBookAnalysisSections: JSON.stringify(["timeline"]) };
  });
  stubDatabaseMethod(t, prisma.knowledgeDocument, "findUnique", async () => { reads++; return {
    id: "doc", title: "知识库前作", status: "active", activeVersion: { content: "知识库事实：盟友已离城，已经带走传送门钥匙，北城仍然封锁。" } };
  });
  return () => reads;
}

for (const mode of ["continuation", "original"]) for (const operation of ["decompose", "regenerateField"]) {
  test(`story macro ${operation} actually reads saved sources only for ${mode}`, async t => {
    const reads = mockSource(t, mode);
    stubDatabaseMethod(t, prisma.storyMacroPlan, "findUnique", async () => ({ id: "macro", novelId: "new", storyInput: plan.storyInput,
      expansionJson: JSON.stringify(plan.expansion), decompositionJson: JSON.stringify(decomposition), lockedFieldsJson: "{}", constraintEngineJson: "{}", createdAt: new Date(), updatedAt: new Date() }));
    t.mock.method(WorldContextGateway.prototype, "getWorldContextBlock", async () => null);
    const stop = new Error("captured prompt before model");
    let captured;
    t.mock.method(runner, "runStructuredPrompt", async input => { captured = input; throw stop; });
    const service = new StoryMacroPlanService();
    const options = { provider: "custom-provider", model: "current-model", temperature: 0 };
    await assert.rejects(operation === "decompose" ? service.decompose("new", plan.storyInput, options)
      : service.regenerateField("new", "selling_point", options), error => error === stop);
    assert.equal(captured.options.provider, "custom-provider");
    assert.equal(captured.options.model, "current-model");
    assert.equal(captured.options.temperature, 0);
    assert.equal(Object.hasOwn(captured.options, "maxTokens"), false);
    assert.match(captured.promptInput.projectContext, /项目模式：人机协作/);
    assert.match(captured.promptInput.projectContext, /AI 自由度：低/);
    const selection = selectContextBlocks(captured.contextBlocks, captured.asset.contextPolicy);
    const text = selection.selectedBlocks.map(b => b.content).join("\n");
    if (mode === "continuation") {
      assert.equal(reads(), 1);
      for (const fact of ["前作测试标题", "沈青", "仍然失踪", "钥匙被盟友带走", "北城无法使用传送门", "盟友尚欠一次承诺"])
        assert.ok(text.includes(fact), fact);
    } else {
      assert.equal(reads(), 0);
      assert.doesNotMatch(text, /续写来源|前作测试标题|沈青/);
    }
  });
}

test("planning source is bounded and preserves document facts and anti-copy rule", async t => {
  mockSource(t, "continuation", "document");
  const service = new NovelContinuationService();
  assert.match(await service.buildPlanningContext("new"), /知识库事实：盟友已离城/);
  t.mock.method(service, "buildChapterContextPack", async () => ({ enabled: true, systemRule: "不得照抄", humanBlock: "字".repeat(9000) }));
  const result = await service.buildPlanningContext("new");
  assert.match(result, /不得照抄/);
  assert.equal(result.length, "不得照抄\n续写来源：\n".length + 2400);
});

test("book contract input carries collaboration settings and omits null settings", async t => {
  for (const settings of [{ projectMode: "draft_mode", aiFreedom: "high" }, { projectMode: null, aiFreedom: null }]) {
    stubDatabaseMethod(t, prisma.novel, "findUniqueOrThrow", async () => ({ ...base, ...settings, writingMode: "continuation" }));
    const input = await bookContractInput({ contract: { novelId: "new", modelConfig: { route: "custom", model: "current" },
      launchInput: { storyInput: "追查失踪者", estimatedChapterCount: 80 } } }, { getPlan: async () => plan });
    const text = buildDirectorBookContractContextBlocks(input).map(b => b.content).join("\n");
    assert.match(text, /writing mode: continuation/);
    if (settings.projectMode) { assert.match(text, /project mode: draft_mode/); assert.match(text, /ai freedom: high/); }
    else assert.doesNotMatch(text, /project mode:|ai freedom:/);
  }
});

for (const mode of ["continuation", "original"]) {
  test(`volume planning loads continuation facts for ${mode} and keeps original context unchanged`, async t => {
    const reads = mockSource(t, mode);
    const { novel } = await loadGenerationContext({ novelId: "new", storyMacroPlanService: { getPlan: async () => plan } });
    const text = buildCommonNovelContext(novel);
    if (mode === "continuation") { assert.equal(reads(), 1); assert.match(text, /沈青/); assert.match(text, /钥匙被盟友带走/); }
    else { assert.equal(reads(), 0); assert.equal(Object.hasOwn(novel, "continuationContext"), false); assert.doesNotMatch(text, /续写来源/); }
  });
}

for (const mode of ["continuation", "original"]) test(`world and character production steps preserve ${mode} context`, async t => {
  const reads = mockSource(t, mode);
  t.mock.method(StoryMacroPlanService.prototype, "getPlan", async () => plan);
  t.mock.method(BookContractService.prototype, "getByNovelId", async () => ({ readingPromise: "追查失踪者" }));
  const options = createDirectorProductionOptions();
  const launchInput = { storyInput: "追查", estimatedChapterCount: 80, provider: "custom", model: "current", worldMode: "generate", targetMode: "opening" };
  const contract = options.contractFactory({ runId: "r", novelId: "new", driver: "auto", stepIdsInScope: null, launchInput });
  const context = { runId: "r", contract, facts: { artifacts: [], debts: [], stopSignal: null } };
  const stop = new Error("captured step input");
  let worldInput, characterInput;
  t.mock.method(WorldContextGateway.prototype, "hasActiveWorld", async () => false);
  t.mock.method(WorldContextGateway.prototype, "generateWorldFromNovelTheme", async (_id, input) => { worldInput = input; throw stop; });
  stubDatabaseMethod(t, prisma.character, "findMany", async () => []);
  t.mock.method(CharacterPreparationService.prototype, "listCharacterRelations", async () => []);
  t.mock.method(cast, "generateAutoCharacterCastDraft", async (_id, input) => { characterInput = input; throw stop; });
  await assert.rejects(options.stepRegistry.get("world_setup")(context), error => error === stop);
  if (mode === "continuation") assert.match(worldInput.storyMacroContext, /钥匙被盟友带走/);
  else assert.doesNotMatch(worldInput.storyMacroContext, /续写来源|沈青|钥匙被盟友带走/);
  assert.match(worldInput.storyMacroContext, /失踪者留下线索/);
  await assert.rejects(options.stepRegistry.get("character_setup")(context), error => error === stop);
  if (mode === "continuation") { assert.match(characterInput.storyInput, /沈青/); assert.equal(reads(), 2); }
  else { assert.equal(characterInput.storyInput, "追查"); assert.equal(reads(), 0); }
  assert.equal(characterInput.provider, "custom");
  assert.equal(characterInput.model, "current");
});

function assertBusiness(error, status, key) {
  assert.ok(error instanceof AppError);
  assert.equal(error.statusCode, status);
  let body, httpStatus;
  errorHandler(error, { method: "POST", originalUrl: "/api/novels" }, {
    locals: {}, status: status => { httpStatus = status; return { json: data => { body = data; } }; }, setHeader() {},
  }, () => assert.fail());
  assert.equal(httpStatus, status);
  assert.equal(body.error, error.message);
  assert.equal(body.uiMessage.key, `serviceErrors:${key}`);
  assert.notEqual(body.code, "INTERNAL_SERVER_ERROR");
  return true;
}

test("continuation validation preserves distinct actionable HTTP errors for invalid, missing and stale sources", async t => {
  let novel = { id: "previous" }, document = { id: "doc", status: "active", activeVersionId: "v" }, bindings = [{ documentId: "doc" }], analysis = null;
  stubDatabaseMethod(t, prisma.novel, "findUnique", async () => novel);
  stubDatabaseMethod(t, prisma.knowledgeDocument, "findUnique", async () => document);
  stubDatabaseMethod(t, prisma.knowledgeBinding, "findMany", async () => bindings);
  stubDatabaseMethod(t, prisma.bookAnalysis, "findFirst", async () => analysis);
  const service = new NovelContinuationService();
  const reject = (input, status, key) => assert.rejects(service.validateWritingModeConfig(input), error => assertBusiness(error, status, key));
  await reject({ writingMode: "original", sourceNovelId: "previous" }, 400, "continuationOriginalHasSource");
  await reject({ writingMode: "continuation" }, 400, "continuationSourceRequired");
  await reject({ writingMode: "continuation", sourceNovelId: "previous", sourceKnowledgeDocumentId: "doc" }, 400, "continuationSingleSource");
  await reject({ writingMode: "continuation", novelId: "previous", sourceNovelId: "previous" }, 400, "continuationSelfSource");
  novel = null;
  await reject({ writingMode: "continuation", sourceNovelId: "previous" }, 404, "continuationNovelMissing");
  novel = { id: "previous" };
  for (const missing of [null, { status: "archived", activeVersionId: "v" }]) {
    document = missing;
    await reject({ writingMode: "continuation", sourceKnowledgeDocumentId: "doc" }, 404, "continuationDocumentMissing");
  }
  document = { status: "active", activeVersionId: null };
  await reject({ writingMode: "continuation", sourceKnowledgeDocumentId: "doc" }, 409, "continuationDocumentNoVersion");
  document.activeVersionId = "v";
  await reject({ writingMode: "continuation", sourceKnowledgeDocumentId: "doc", continuationBookAnalysisId: "a" }, 409, "continuationDocumentAnalysisUnavailable");
  bindings = [];
  await reject({ writingMode: "continuation", sourceNovelId: "previous", continuationBookAnalysisId: "a" }, 409, "continuationNovelNoDocuments");
  bindings = [{ documentId: "doc" }];
  await reject({ writingMode: "continuation", sourceNovelId: "previous", continuationBookAnalysisId: "a" }, 409, "continuationNovelAnalysisUnavailable");
  analysis = { id: "a" };
  await service.validateWritingModeConfig({ writingMode: "continuation", sourceNovelId: "previous", continuationBookAnalysisId: "a" });
  await service.validateWritingModeConfig({ writingMode: "original" });
});

test("resource validation and output mismatch remain actionable without masking upstream failures", async t => {
  const service = new NovelCreateResourceRecommendationService();
  const genre = { id: "g", name: "G", path: "G" }, mode = { id: "m", name: "M", path: "M", profile };
  const options = { allGenres: [genre], genres: [genre], allStoryModes: [mode], storyModes: [mode] };
  t.mock.method(service, "loadOptions", async () => options);
  for (const [input, status, key] of [
    [{ genreId: "missing" }, 409, "novelGenreUnavailable"],
    [{ primaryStoryModeId: "missing" }, 409, "novelPrimaryModeUnavailable"],
    [{ secondaryStoryModeId: "missing" }, 409, "novelSecondaryModeUnavailable"],
    [{ primaryStoryModeId: "m", secondaryStoryModeId: "m" }, 400, "novelStoryModesMustDiffer"],
  ]) await assert.rejects(service.resolveRequired(input), error => assertBusiness(error, status, key));
  t.mock.method(runner, "runStructuredPrompt", async () => ({ output: { genreId: "missing", primaryStoryModeId: "m" } }));
  await assert.rejects(service.resolveRequired({}), error => assertBusiness(error, 422, "novelRecommendationUnavailable"));
  const upstream = new Error("provider transport failure");
  runner.runStructuredPrompt = async () => { throw upstream; };
  await assert.rejects(service.resolveRequired({}), error => error === upstream);
  t.mock.method(service, "recommendFromOptions", async () => ({ genre: { id: "missing" }, primaryStoryMode: mode }));
  await assert.rejects(service.resolveRequired({}), error => assertBusiness(error, 422, "novelRecommendationIncomplete"));
});

test("real recommendation invocation preserves explicit model and default route while capping temperature and omitting output caps", async t => {
  const service = new NovelCreateResourceRecommendationService();
  const genre = { id: "g", name: "G", path: "G" }, mode = { id: "m", name: "M", path: "M", profile };
  t.mock.method(service, "loadOptions", async () => ({ allGenres: [genre], genres: [genre], allStoryModes: [mode], storyModes: [mode] }));
  const calls = [];
  t.mock.method(runner, "runStructuredPrompt", async input => {
    calls.push(input);
    return { output: { genreId: "g", primaryStoryModeId: "m", secondaryStoryModeId: null, powerSystemMode: "none", summary: "ok" } };
  });
  for (const input of [{ provider: "custom", model: "current", temperature: 0.9 }, {}, { temperature: 0 }]) {
    await service.resolveRequired({ ...input, secondaryStoryModeId: null, powerSystemPreference: "none", taskId: "task",
      stage: "novel_create_resource_resolve", entrypoint: "novel_create" });
    const call = calls.at(-1);
    assert.equal(call.asset.taskType, "planner");
    assert.equal(call.options.provider, input.provider);
    assert.equal(call.options.model, input.model);
    assert.equal(call.options.temperature, input.temperature === 0 ? 0 : input.temperature ? 0.5 : 0.3);
    assert.equal(call.options.taskId, "task");
    assert.equal(call.options.stage, "novel_create_resource_resolve");
    assert.equal(Object.hasOwn(call.options, "maxTokens"), false);
  }
  await service.resolveRequired({ genreId: "g", primaryStoryModeId: "m", secondaryStoryModeId: null, powerSystemPreference: "none" });
  assert.equal(calls.length, 3, "fully selected manual creation performs no recommendation");
});


test("macro planning consumes the selected saved analysis sections instead of unselected sections or raw sources", async t => {
  const reads = mockSource(t, "continuation", "document", "analysis");
  let analysisReads = 0;
  stubDatabaseMethod(t, prisma.bookAnalysis, "findFirst", async ({ where }) => {
    analysisReads++;
    assert.equal(where.id, "analysis"); assert.equal(where.status, "succeeded");
    return { id: "analysis", title: "前作拆书", document: { title: "知识库前作" }, documentVersion: { versionNumber: 2 }, sections: [
      { sectionKey: "timeline", title: "时间线", structuredDataJson: JSON.stringify({ timeNodes: [{ label: "旧桥已毁", phase: "终局" }] }), editedContent: "旧桥已毁，盟友尚未归来。" },
      { sectionKey: "market_highlights", title: "市场亮点", aiContent: "不应进入此次规划的商业分析" },
    ] };
  });
  stubDatabaseMethod(t, prisma.storyMacroPlan, "findUnique", async () => null);
  t.mock.method(WorldContextGateway.prototype, "getWorldContextBlock", async () => null);
  const stop = new Error("captured selected analysis");
  let captured;
  t.mock.method(runner, "runStructuredPrompt", async input => { captured = input; throw stop; });
  await assert.rejects(new StoryMacroPlanService().decompose("new", plan.storyInput), error => error === stop);
  const text = selectContextBlocks(captured.contextBlocks, captured.asset.contextPolicy).selectedBlocks.map(b => b.content).join("\n");
  assert.match(text, /旧桥已毁，盟友尚未归来/);
  assert.doesNotMatch(text, /不应进入此次规划的商业分析/);
  assert.equal(analysisReads, 1); assert.equal(reads(), 0);
});

test("uninitialized resources produce the explicit 503 contract before model invocation", async t => {
  const bootstrap = require("../dist/services/bootstrap/SystemResourceBootstrapService");
  t.mock.method(bootstrap, "ensureSystemResourceStarterData", async () => {});
  const service = new NovelCreateResourceRecommendationService();
  t.mock.method(service.genreService, "listGenreTree", async () => []);
  t.mock.method(service.storyModeService, "listStoryModeTree", async () => []);
  t.mock.method(runner, "runStructuredPrompt", async () => assert.fail("empty resources cannot invoke a model"));
  await assert.rejects(service.resolveRequired({}), error => assertBusiness(error, 503, "novelResourcesNotReady"));
});
