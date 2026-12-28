const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { initializeTemporarySqliteDatabase } = require("./testInfrastructure/tempSqliteDatabase.cjs");

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "i18n-native-assets-"));
process.env.DATABASE_URL = initializeTemporarySqliteDatabase(tempDir, "test.sqlite", { autoCleanup: true });
process.env.NODE_ENV = "test";
process.env.AI_NOVEL_RUNTIME = "desktop";
process.env.AI_NOVEL_APP_DATA_DIR = tempDir;

const {
  filterAssetTreeByLanguage,
  getWritingLanguageScaleDefaults,
  matchesAssetLanguage,
  resolveBuiltInAssetLanguage,
} = require("@ai-novel/shared/types/writingLanguageDefaults");
const { prisma } = require("../dist/db/prisma");
const { ensureSystemResourceStarterData } = require("../dist/services/bootstrap/SystemResourceBootstrapService");
const { AntiAiPolicyResolver } = require("../dist/services/styleEngine/AntiAiPolicyResolver");

test.after(async () => {
  await prisma.$disconnect();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test("writingLanguageDefaults distinguishes zh-CN, en, and custom starter assets plus scale defaults", () => {
  const zhScale = getWritingLanguageScaleDefaults("zh-CN");
  const enScale = getWritingLanguageScaleDefaults("en");
  assert.equal(zhScale.shortStoryDefaultWords, 8000);
  assert.equal(zhScale.longNovelDefaultWords, 200000);
  assert.equal(zhScale.defaultChapterLength, 2800);
  assert.equal(enScale.shortStoryDefaultWords, 4500);
  assert.equal(enScale.longNovelDefaultWords, 80000);
  assert.equal(enScale.defaultChapterLength, 2000);

  assert.equal(resolveBuiltInAssetLanguage("genre", "genre_fantasy_root"), "zh-CN");
  assert.equal(resolveBuiltInAssetLanguage("genre", "genre_en_fantasy_root"), "en");
  assert.equal(resolveBuiltInAssetLanguage("genre", "custom_my_genre"), null);

  assert.equal(resolveBuiltInAssetLanguage("storyMode", "story_mode_power_root"), "zh-CN");
  assert.equal(resolveBuiltInAssetLanguage("storyMode", "story_mode_en_character_root"), "en");
  assert.equal(resolveBuiltInAssetLanguage("storyMode", "user_mode_1"), null);

  assert.equal(resolveBuiltInAssetLanguage("antiAiRule", "forbid-explicit-psychology"), "zh-CN");
  assert.equal(resolveBuiltInAssetLanguage("antiAiRule", "en-forbid-ai-cliches"), "en");
  assert.equal(resolveBuiltInAssetLanguage("antiAiRule", "my-custom-rule"), null);

  assert.equal(matchesAssetLanguage(null, "en"), true);
  assert.equal(matchesAssetLanguage(null, "zh-CN"), true);
  assert.equal(matchesAssetLanguage("zh-CN", "en"), false);

  const tree = [
    { id: "genre_fantasy_root", children: [{ id: "custom_child", children: [] }] },
    { id: "genre_urban_root", children: [] },
    { id: "genre_en_fantasy_root", children: [] },
  ];
  const enTree = filterAssetTreeByLanguage(tree, "en", "genre");
  assert.deepEqual(enTree.map((node) => node.id), ["genre_fantasy_root", "genre_en_fantasy_root"]);
  assert.deepEqual(enTree[0].children.map((node) => node.id), ["custom_child"]);
});

test("starter bootstrap seeds native English assets and AntiAiPolicyResolver isolates global baselines by novel language", async () => {
  await ensureSystemResourceStarterData({ mode: "missing_only" });

  const enGenres = (await prisma.novelGenre.findMany()).filter((row) => row.id.startsWith("genre_en_"));
  const enStoryModes = (await prisma.novelStoryMode.findMany()).filter((row) => row.id.startsWith("story_mode_en_"));
  const enTemplates = (await prisma.styleTemplate.findMany()).filter((row) => row.key.startsWith("en-"));
  const enStarterProfiles = (await prisma.styleProfile.findMany()).filter((row) =>
    row.sourceRefId?.startsWith("starter-style-profile:en-"),
  );

  assert.ok(enGenres.length >= 15, `expected English genres, got ${enGenres.length}`);
  assert.ok(enStoryModes.length >= 10, `expected English story modes, got ${enStoryModes.length}`);
  assert.equal(enTemplates.length, 3);
  assert.equal(enStarterProfiles.length, 3);

  const resolver = new AntiAiPolicyResolver();
  const enNovel = await prisma.novel.create({ data: { title: "Glass Harbor", writingLanguage: "en" } });
  const zhNovel = await prisma.novel.create({ data: { title: "雾港手记", writingLanguage: "zh-CN" } });

  const enEffective = await resolver.resolveEffectiveRules({ novelId: enNovel.id });
  const zhEffective = await resolver.resolveEffectiveRules({ novelId: zhNovel.id });

  assert.ok(enEffective.globalBaselineRules.length >= 4);
  assert.ok(enEffective.globalBaselineRules.every((item) => item.rule.key.startsWith("en-")));
  assert.equal(enEffective.globalBaselineRules[0].sourceLabel, "Global default");

  assert.ok(zhEffective.globalBaselineRules.length >= 4);
  assert.ok(zhEffective.globalBaselineRules.every((item) => !item.rule.key.startsWith("en-")));
  assert.equal(zhEffective.globalBaselineRules[0].sourceLabel, "全局默认");
});
