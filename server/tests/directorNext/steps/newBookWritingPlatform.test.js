const test = require("node:test");
const assert = require("node:assert/strict");
const { loadRuntimeSource } = require("../../novelProduction/sourceHarness.cjs");

function launch(input, existing = null, recommended = "qidian_male", assertOpeningOwner, onRecommendation = () => {}) {
  const created = [];
  const commands = [];
  let recommendationCalls = 0;
  let currentNovel = existing;
  const { launchNewDirectorBook } = loadRuntimeSource("../../../app/director/newBook.ts", {
    "../../db/prisma": { prisma: {
      novel: {
        findUnique: async () => currentNovel,
        update: async ({ data }) => (currentNovel = { ...currentNovel, ...data }),
        updateMany: async ({ where, data }) => {
          if (!currentNovel || currentNovel.id !== where.id
            || currentNovel.writingPlatformSnapshotJson !== where.writingPlatformSnapshotJson) return { count: 0 };
          currentNovel = { ...currentNovel, ...data };
          return { count: 1 };
        },
      },
      directorNextRun: { findFirst: async () => null },
    } },
    "../../services/novel/NovelCoreService": {
      NovelCoreService: class { async createNovel(value) { created.push(value); return { id: "director-opening-book-task", ...value }; } },
    },
    "../../services/novel/novelCoreSupport": { queueRagUpsert: () => {} },
    "../../services/settings/LLMSelectionSettingsService": { getLLMSelectionSettings: async () => ({ provider: "deepseek", model: "test" }) },
    "./services": { getDirectorProductionServices: () => ({ http: { commandService: { execute: async (command) => { commands.push(command); return { runId: "run" }; } } } }) },
    "../../middleware/errorHandler": { AppError: Error },
    "../../services/styleEngine/StyleBindingService": { StyleBindingService: class { async ensureNovelDefault() {} } },
    "../../services/novel/director/reference": { referenceStyleBindingService: {} },
    "../../modules/novel/writing-platform": {
      writingPlatformProfileService: {
        snapshot: async (platform, narrativeForm) => ({ platform, narrativeForm, profileVersion: 2, label: "测试平台", guidance: {} }),
      },
    },
    "../../modules/novel/director-routing": { assertNovelDirectorVersion: async () => {} },
    "../../modules/director": { artifactContentHash: (value) => String(value) },
    "../../services/novel/director/runtime/novelDirectorHelpers": { normalizeDirectorTargetChapterCount: () => 60 },
    "../../services/novel/NovelReferenceService": { novelReferenceService: { buildV2OpeningReferenceBlock: async () => "" } },
    "../../prompting/prompts/novel/writingPlatformRecommendation.prompts": { writingPlatformRecommendationPrompt: {} },
    "../../prompting/core/promptRunner": { runStructuredPrompt: async () => {
      recommendationCalls++;
      onRecommendation();
      return { output: { platform: recommended ?? "qidian_male" } };
    } },
    "@ai-novel/shared/types/creativeCarryoverContract": require("@ai-novel/shared/types/creativeCarryoverContract"),
    "@ai-novel/shared/types/director/bookGoal": require("@ai-novel/shared/types/director/bookGoal"),
  });
  const result = launchNewDirectorBook({
    candidate: { workingTitle: "平台测试", logline: "平台测试故事", recommendedWritingPlatform: recommended },
    idea: "平台测试故事", runMode: "auto_to_execution", ...input,
  }, "task", "original_opening", assertOpeningOwner);
  return result.then((value) => ({ value, created, commands, recommendationCalls }));
}

test("V2 opening forwards an explicitly selected target platform to common novel creation", async () => {
  const result = await launch({ writingPlatformPreference: "fanqie_free" });
  assert.equal(result.created[0].writingPlatformPreference, "fanqie_free");
  assert.equal(result.recommendationCalls, 0);
});

test("continuation opening forwards its explicitly selected target platform", async () => {
  const result = await launch({ writingMode: "continuation", writingPlatformPreference: "fanqie_free" });
  assert.equal(result.created[0].writingPlatformPreference, "fanqie_free");
  assert.equal(result.recommendationCalls, 0);
});

test("continuation opening resolves AI recommendation from the candidate", async () => {
  const result = await launch({ writingMode: "continuation", writingPlatformPreference: "ai_recommend" }, null, "qidian_male");
  assert.equal(result.created[0].writingPlatformPreference, "qidian_male");
  assert.equal(result.recommendationCalls, 0);
});

test("V2 opening uses candidate AI recommendation without another model call", async () => {
  const result = await launch({ writingPlatformPreference: "ai_recommend" }, null, "qidian_male");
  assert.equal(result.created[0].writingPlatformPreference, "qidian_male");
  assert.equal(result.recommendationCalls, 0);
});

test("V2 opening without a platform choice keeps the existing empty-platform behavior", async () => {
  const result = await launch({});
  assert.equal(result.created[0].writingPlatformPreference, undefined);
  assert.equal(result.recommendationCalls, 0);
});

test("V2 opening runs the registered recommendation when AI recommendation has no candidate result", async () => {
  const result = await launch({ writingPlatformPreference: "ai_recommend" }, null, null);
  assert.equal(result.created[0].writingPlatformPreference, "qidian_male");
  assert.equal(result.recommendationCalls, 1);
});

test("V2 opening checks command ownership before requesting a fallback platform recommendation", async () => {
  let recommendationCalls = 0;
  await assert.rejects(
    launch(
      { writingPlatformPreference: "ai_recommend" }, null, null,
      async () => { throw new Error("lease lost"); },
      () => { recommendationCalls++; },
    ),
    /lease lost/,
  );
  assert.equal(recommendationCalls, 0);
});

test("V2 opening retry does not replace an existing target platform snapshot", async () => {
  const existing = {
    id: "director-opening-book-task", directorVersion: "v2", writingMode: "original",
    writingPlatform: "fanqie_free", writingPlatformProfileVersion: "existing-v1", writingPlatformSnapshotJson: "saved-snapshot",
    creativeCarryoverContractJson: null, referenceBookAnalysisId: null, bookGoalJson: null,
  };
  const result = await launch({ writingPlatformPreference: "ai_recommend" }, existing, undefined);
  assert.equal(result.created.length, 0);
  assert.equal(result.recommendationCalls, 0);
  assert.equal(result.value.novel.writingPlatform, "fanqie_free");
  assert.equal(result.value.novel.writingPlatformSnapshotJson, "saved-snapshot");
});

test("V2 opening retry fills a missing snapshot from the existing platform without replacing it", async () => {
  const existing = {
    id: "director-opening-book-task", directorVersion: "v2", writingMode: "original",
    writingPlatform: "fanqie_free", writingPlatformProfileVersion: null, writingPlatformSnapshotJson: null,
    creativeCarryoverContractJson: null, referenceBookAnalysisId: null, bookGoalJson: null,
  };
  const result = await launch({ writingPlatformPreference: "qidian_male" }, existing, undefined);
  assert.equal(result.created.length, 0);
  assert.equal(result.recommendationCalls, 0);
  assert.equal(result.value.novel.writingPlatform, "fanqie_free");
  assert.equal(result.value.novel.writingPlatformProfileVersion, 2);
  assert.deepEqual(JSON.parse(result.value.novel.writingPlatformSnapshotJson), {
    platform: "fanqie_free", narrativeForm: "long_novel", profileVersion: 2,
    label: "测试平台", guidance: {},
  });
});

test("V2 opening aborts before creating a novel if ownership is lost during platform recommendation (P1-03)", async () => {
  let owned = true;
  const created = [];
  const { launchNewDirectorBook } = loadRuntimeSource("../../../app/director/newBook.ts", {
    "../../db/prisma": { prisma: {
      novel: { findUnique: async () => null, update: async () => {} },
      directorNextRun: { findFirst: async () => null },
      $transaction: async (fn) => fn({ novel: { create: async () => {} } }),
    } },
    "../../services/novel/NovelCoreService": {
      NovelCoreService: class { async createNovel(value) { created.push(value); return { id: "director-opening-book-task", ...value }; } },
    },
    "../../services/novel/novelCoreSupport": { queueRagUpsert: () => {} },
    "../../services/settings/LLMSelectionSettingsService": { getLLMSelectionSettings: async () => ({ provider: "deepseek", model: "test" }) },
    "./services": { getDirectorProductionServices: () => ({ http: { commandService: { execute: async () => ({ runId: "run" }) } } }) },
    "../../middleware/errorHandler": { AppError: Error },
    "../../services/styleEngine/StyleBindingService": { StyleBindingService: class { async ensureNovelDefault() {} } },
    "../../services/novel/director/reference": { referenceStyleBindingService: {} },
    "../../modules/novel/writing-platform": { writingPlatformProfileService: { snapshot: async () => ({ platform: "qidian_male", profileVersion: 2 }) } },
    "../../modules/novel/director-routing": { assertNovelDirectorVersion: async () => {} },
    "../../modules/director": { artifactContentHash: (value) => String(value) },
    "../../services/novel/director/runtime/novelDirectorHelpers": { normalizeDirectorTargetChapterCount: () => 60 },
    "../../services/novel/NovelReferenceService": { novelReferenceService: { buildV2OpeningReferenceBlock: async () => "" } },
    "../../prompting/prompts/novel/writingPlatformRecommendation.prompts": { writingPlatformRecommendationPrompt: {} },
    "../../prompting/core/promptRunner": { runStructuredPrompt: async () => {
      owned = false;
      return { output: { platform: "qidian_male" } };
    } },
    "@ai-novel/shared/types/creativeCarryoverContract": require("@ai-novel/shared/types/creativeCarryoverContract"),
    "@ai-novel/shared/types/director/bookGoal": require("@ai-novel/shared/types/director/bookGoal"),
  });

  await assert.rejects(
    launchNewDirectorBook(
      { candidate: { workingTitle: "取消测试", logline: "取消测试" }, idea: "取消测试", writingPlatformPreference: "ai_recommend" },
      "task-cancel",
      "original_opening",
      async () => { if (!owned) throw new Error("opening ownership lost"); },
    ),
    /opening ownership lost/,
  );
  assert.equal(created.length, 0);
});

test("V2 continuation opening retry backfills a missing target platform snapshot (P2-07)", async () => {
  const existing = {
    id: "director-opening-book-task", directorVersion: "v2", writingMode: "continuation",
    writingPlatform: null, writingPlatformProfileVersion: null, writingPlatformSnapshotJson: null,
    creativeCarryoverContractJson: null, referenceBookAnalysisId: null, bookGoalJson: null,
  };
  const result = await launch({ writingMode: "continuation", writingPlatformPreference: "fanqie_free" }, existing, undefined);
  assert.equal(result.created.length, 0);
  assert.equal(result.value.novel.writingPlatform, "fanqie_free");
  assert.equal(result.value.novel.writingPlatformProfileVersion, 2);
  assert.deepEqual(JSON.parse(result.value.novel.writingPlatformSnapshotJson), {
    platform: "fanqie_free", narrativeForm: "long_novel", profileVersion: 2,
    label: "测试平台", guidance: {},
  });
});
