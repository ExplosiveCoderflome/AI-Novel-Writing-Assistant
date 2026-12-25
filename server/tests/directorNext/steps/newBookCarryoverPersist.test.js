const test = require("node:test");
const assert = require("node:assert/strict");
const { loadRuntimeSource } = require("../../novelProduction/sourceHarness.cjs");
const carryover = require("@ai-novel/shared/types/creativeCarryoverContract");
const { artifactContentHash } = require("../../../dist/modules/director/infrastructure/artifactContentHash.js");

const chapterCountHelpers = loadRuntimeSource("../director/runtime/novelDirectorHelpers.ts", {
  "node:crypto": require("node:crypto"),
  "@ai-novel/shared/types/novel": require("@ai-novel/shared/types/novel"),
  "@ai-novel/shared/types/novelDirector": require("@ai-novel/shared/types/novelDirector"),
  "@ai-novel/shared/types/autoDirectorApproval": require("@ai-novel/shared/types/autoDirectorApproval"),
  "@ai-novel/shared/types/directorCompletion": require("@ai-novel/shared/types/directorCompletion"),
  "../../../title/TitleGenerationService": {},
  "../../../title/titleGeneration.shared": {},
  "../../bookContract": {},
});

function buildContract(adopted) {
  return {
    schemaVersion: 1,
    mode: "adaptation",
    bookAnalysisId: "analysis-1",
    documentId: "doc-1",
    documentVersionId: "doc-version-1",
    documentVersionNumber: 1,
    documentTitle: "参考小说",
    sourceTraits: ["冷峻叙事"],
    bookRealization: ["保留冷峻叙事，换成当代县城背景"],
    openingChapters: [
      { chapterNumber: 1, direction: "主角在雨夜发现第一处异常" },
      { chapterNumber: 2, direction: "异常牵出十年前的旧案" },
      { chapterNumber: 3, direction: "旧案指向主角家人" },
    ],
    basis: [{ sectionKey: "plot_structure", fieldKeys: ["structure"], summary: "三幕递进" }],
    adaptationFocus: {
      hooks: ["雨夜异常"],
      conflictLoops: ["旧案追查"],
      payoffRhythm: ["每三章一次反转"],
      conversionPlan: "把原著的都市悬疑转换为县城悬疑",
    },
    usedSectionKeys: ["plot_structure", "style_technique"],
    generatedAt: "2026-11-03T00:00:00.000Z",
    adopted,
  };
}

function openingNovel(saved) {
  return { id: "director-opening-book-source", directorVersion: "v2", writingMode: "original",
    referenceBookAnalysisId: "analysis-1", creativeCarryoverContractJson: saved ? JSON.stringify(saved) : null };
}

function launchWith(contract, created, commands = [], existingNovel = null, styleOpening = [], explicitStyle,
  { runExists = false, concurrentContract, referenceClosenessMode, bookGoal, referenceBookAnalysisId } = {}) {
  let savedNovel = existingNovel;
  const novel = {
    findUnique: async () => savedNovel,
    findUniqueOrThrow: async () => savedNovel,
    update: async ({ data }) => (savedNovel = { ...savedNovel, ...data }),
    updateMany: async ({ where }) => {
      if (concurrentContract) savedNovel = openingNovel(concurrentContract);
      return { count: Number(savedNovel.id === where.id && savedNovel.creativeCarryoverContractJson === null
        && savedNovel.referenceBookAnalysisId === where.referenceBookAnalysisId && savedNovel.writingMode !== where.writingMode.not) };
    },
  };
  const db = { novel, directorNextRun: { findFirst: async () => runExists ? { id: "run" } : null } };
  const { launchNewDirectorBook } = loadRuntimeSource("../../../app/director/newBook.ts", {
    "../../db/prisma": { prisma: { ...db, $transaction: async (operation) => operation(db) } },
    "../../services/novel/NovelCoreService": {
      NovelCoreService: class {
        async createNovel(input) { created.push(input); return input; }
      },
    },
    "../../services/novel/novelCoreSupport": { queueRagUpsert: () => {} },
    "../../services/settings/LLMSelectionSettingsService": {
      getLLMSelectionSettings: async () => ({ provider: "deepseek", model: "test" }),
    },
    "./services": {
      getDirectorProductionServices: () => ({
        http: { commandService: { execute: async (command) => { commands.push(command); return { runId: "run" }; } } },
      }),
    },
    "../../middleware/errorHandler": { AppError: Error },
    "../../services/styleEngine/StyleBindingService": { StyleBindingService: class { async ensureNovelDefault() {} } },
    "../../services/novel/director/reference": { referenceStyleBindingService: { scheduleOrBindForNovel: async input => styleOpening.push(input) } },
    "../../modules/novel/director-routing": { assertNovelDirectorVersion: async () => {} },
    "../../modules/novel/writing-platform": { writingPlatformProfileService: { snapshot: async (platform) => ({ platform, profileVersion: 1 }) } },
    "../../modules/director": { artifactContentHash },
    "../../services/novel/director/runtime/novelDirectorHelpers": chapterCountHelpers,
    "../../services/novel/NovelReferenceService": {
      novelReferenceService: {
        buildV2OpeningReferenceBlock: async ({ adoptedCarryover }) => (
          adoptedCarryover ? carryover.formatCreativeCarryoverPromptBlock(adoptedCarryover) : ""
        ),
      },
    },
    "../../prompting/prompts/novel/writingPlatformRecommendation.prompts": { writingPlatformRecommendationPrompt: {} },
    "../../prompting/core/promptRunner": { runStructuredPrompt: async () => ({ output: { platform: "qidian_male" } }) },
    "@ai-novel/shared/types/creativeCarryoverContract": carryover,
    "@ai-novel/shared/types/director/bookGoal": require("@ai-novel/shared/types/director/bookGoal"),
  });
  return launchNewDirectorBook({
    candidate: { workingTitle: "测试", logline: "故事", targetChapterCount: 60 },
    idea: "测试故事",
    creativeCarryoverContract: contract,
    referenceBookAnalysisId: referenceBookAnalysisId ?? contract?.bookAnalysisId,
    referenceClosenessMode,
    styleProfileId: explicitStyle,
    bookGoal,
  }, "source", "original_opening");
}

test("adopted carryover contract is persisted on the created novel and injected into V2 launch storyInput", async () => {
  const created = [];
  const commands = [];
  const styleOpening = [];
  const contract = buildContract(true);
  await launchWith(contract, created, commands, null, styleOpening);
  assert.equal(created.length, 1);
  assert.equal(created[0].creativeCarryoverContractSchemaVersion, carryover.CREATIVE_CARRYOVER_CONTRACT_SCHEMA_VERSION);
  assert.equal(typeof created[0].creativeCarryoverContractJson, "string");
  const parsed = carryover.parseCreativeCarryoverContract(JSON.parse(created[0].creativeCarryoverContractJson));
  assert.deepEqual(parsed, contract);
  assert.equal(commands.length, 1);
  assert.match(commands[0].launchInput.storyInput, /已确认创作承接合同/);
  assert.match(commands[0].launchInput.storyInput, /参考小说/);
  assert.equal(commands[0].launchInput.openingCarryoverContractHash, artifactContentHash(created[0].creativeCarryoverContractJson));
  assert.deepEqual(styleOpening, [{ novelId: "director-opening-book-source", referenceBookAnalysisId: "analysis-1",
    writingMode: undefined, closenessMode: "same_genre_skeleton", provider: "deepseek", model: "test" }]);
});

test("opening skips automatic style when an explicit style was selected", async () => {
  const styleOpening = [];
  await launchWith(buildContract(true), [], [], null, styleOpening, "chosen-by-author");
  assert.deepEqual(styleOpening, []);
});

test("opening retry backfills a matching contract before any run exists", async () => {
  const attempted = { ...buildContract(true), documentTitle: "重试时新生成的方案" };
  const commands = [];
  const result = await launchWith(attempted, [], commands, openingNovel(null));
  assert.equal(result.novel.creativeCarryoverContractSchemaVersion, carryover.CREATIVE_CARRYOVER_CONTRACT_SCHEMA_VERSION);
  assert.deepEqual(carryover.parseAdoptedAdaptationCarryoverContract(result.novel.creativeCarryoverContractJson), attempted);
  assert.match(commands[0].launchInput.storyInput, /重试时新生成的方案/);
  assert.equal(commands[0].launchInput.openingCarryoverContractHash, artifactContentHash(result.novel.creativeCarryoverContractJson));
});

test("opening retry preserves an adopted contract, including one saved by a concurrent retry", async () => {
  const attempted = { ...buildContract(true), documentTitle: "重试时新生成的方案" };
  const saved = buildContract(true);
  for (const [existing, options] of [[openingNovel(saved), {}], [openingNovel(null), { concurrentContract: saved }]]) {
    const commands = [];
    const result = await launchWith(attempted, [], commands, existing, [], undefined, options);
    assert.equal(result.novel.creativeCarryoverContractJson, JSON.stringify(saved));
    const storyInput = commands[0].launchInput.storyInput;
    assert.doesNotMatch(storyInput, /重试时新生成的方案/);
    assert.match(storyInput, /参考小说/);
  }
});

test("opening retry keeps a missing contract when the run already exists or the reference has changed", async () => {
  const attempted = buildContract(true);
  for (const [contract, options] of [[attempted, { runExists: true }],
    [{ ...attempted, bookAnalysisId: "different-analysis" }, {}], [attempted, { referenceClosenessMode: "structure_only" }]]) {
    const commands = [];
    const result = await launchWith(contract, [], commands, openingNovel(null), [], undefined, options);
    assert.equal(result.novel.creativeCarryoverContractJson, null);
    assert.doesNotMatch(commands[0].launchInput.storyInput, /已确认创作承接合同/);
    assert.equal(commands[0].launchInput.openingCarryoverContractHash, artifactContentHash(null));
  }
});

test("opening retry replaces the saved book goal before a run exists", async () => {
  const goal = require("@ai-novel/shared/types/director/bookGoal");
  const first = goal.normalizeBookGoal({
    authorStatement: "第一版结局",
    authorStatementSource: "ai_suggested",
    scaleLabel: "宗门",
    updatedAt: "2026-12-17T00:00:00.000Z",
  }, "2026-12-17T00:00:00.000Z");
  const second = goal.normalizeBookGoal({
    authorStatement: "重试后的结局",
    authorStatementSource: "author_locked",
    scaleLabel: "九州",
    updatedAt: "2026-12-17T01:00:00.000Z",
  }, "2026-12-17T01:00:00.000Z");
  const existing = { ...openingNovel(null), bookGoalJson: goal.serializeBookGoal(first) };
  const replaced = await launchWith(null, [], [], existing, [], undefined, { bookGoal: second });
  assert.equal(replaced.novel.bookGoalJson, goal.serializeBookGoal(second));
  const kept = await launchWith(null, [], [], { ...openingNovel(null), bookGoalJson: goal.serializeBookGoal(first) }, [], undefined, {
    bookGoal: second,
    runExists: true,
  });
  assert.equal(kept.novel.bookGoalJson, goal.serializeBookGoal(first));
  const cleared = await launchWith(null, [], [], { ...openingNovel(null), bookGoalJson: goal.serializeBookGoal(first) });
  assert.equal(cleared.novel.bookGoalJson, null);
});

test("unadopted or missing carryover contract writes no contract fields and leaves storyInput clean", async () => {
  for (const contract of [buildContract(false), null]) {
    const created = [];
    const commands = [];
    await launchWith(contract, created, commands);
    assert.equal(created[0].creativeCarryoverContractJson, null);
    assert.equal(created[0].creativeCarryoverContractSchemaVersion, null);
    assert.doesNotMatch(commands[0].launchInput.storyInput, /已确认创作承接合同/);
  }
});

test("V2 opening rejects an adopted contract with a mismatched source or closeness mode", async () => {
  const contract = { ...buildContract(true), closenessMode: "structure_only" };
  await assert.rejects(
    launchWith(contract, [], [], null, [], undefined, { referenceBookAnalysisId: "different-analysis" }),
    /与当前创作模式、参考拆书或贴近方式不一致/,
  );
  await assert.rejects(
    launchWith(contract, [], [], null, [], undefined, { referenceClosenessMode: "same_genre_skeleton" }),
    /与当前创作模式、参考拆书或贴近方式不一致/,
  );
});
