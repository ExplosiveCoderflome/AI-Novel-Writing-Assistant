const test = require("node:test");
const assert = require("node:assert/strict");
const { loadRuntimeSource } = require("../../novelProduction/sourceHarness.cjs");
const carryover = require("@ai-novel/shared/types/creativeCarryoverContract");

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

function launchWith(contract, created, commands = [], existingNovel = null, styleOpening = [], explicitStyle) {
  const { launchNewDirectorBook } = loadRuntimeSource("../../../app/director/newBook.ts", {
    "../../db/prisma": { prisma: { novel: { findUnique: async () => existingNovel, update: async () => {} } } },
    "../../services/novel/NovelCoreService": {
      NovelCoreService: class {
        async createNovel(input) { created.push(input); return { id: input.id }; }
      },
    },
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
    "../../services/novel/director/runtime/novelDirectorHelpers": chapterCountHelpers,
    "../../services/novel/NovelReferenceService": {
      novelReferenceService: {
        buildV2OpeningReferenceBlock: async ({ adoptedCarryover }) => (
          adoptedCarryover ? carryover.formatCreativeCarryoverPromptBlock(adoptedCarryover) : ""
        ),
      },
    },
    "@ai-novel/shared/types/creativeCarryoverContract": carryover,
  });
  return launchNewDirectorBook({
    candidate: { workingTitle: "测试", logline: "故事", targetChapterCount: 60 },
    idea: "测试故事",
    creativeCarryoverContract: contract,
    referenceBookAnalysisId: contract?.bookAnalysisId,
    styleProfileId: explicitStyle,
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
  assert.deepEqual(styleOpening, [{ novelId: "director-opening-book-source", referenceBookAnalysisId: "analysis-1",
    writingMode: undefined, closenessMode: "same_genre_skeleton", provider: "deepseek", model: "test" }]);
});

test("opening skips automatic style when an explicit style was selected", async () => {
  const styleOpening = [];
  await launchWith(buildContract(true), [], [], null, styleOpening, "chosen-by-author");
  assert.deepEqual(styleOpening, []);
});

test("opening retry uses the already persisted contract, including a previous fallback without one", async () => {
  const attempted = { ...buildContract(true), documentTitle: "重试时新生成的方案" };
  for (const saved of [buildContract(true), null]) {
    const created = [];
    const commands = [];
    await launchWith(attempted, created, commands, {
      id: "director-opening-book-source",
      directorVersion: "v2",
      creativeCarryoverContractJson: saved ? JSON.stringify(saved) : null,
    });
    assert.deepEqual(created, []);
    const storyInput = commands[0].launchInput.storyInput;
    assert.doesNotMatch(storyInput, /重试时新生成的方案/);
    assert.equal(storyInput.includes("已确认创作承接合同"), Boolean(saved));
  }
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
