const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { initializeTemporarySqliteDatabase } = require("./testInfrastructure/tempSqliteDatabase.cjs");

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "demo-sample-novels-"));
process.env.DATABASE_URL = initializeTemporarySqliteDatabase(tempDir, "test.sqlite", { autoCleanup: true });
process.env.NODE_ENV = "test";
process.env.AI_NOVEL_RUNTIME = "desktop";
process.env.AI_NOVEL_APP_DATA_DIR = tempDir;

const { prisma } = require("../dist/db/prisma");
const { ensureSystemResourceStarterData } = require("../dist/services/bootstrap/SystemResourceBootstrapService");
const { seedDemoSampleNovels } = require("../dist/db/demoSampleNovels");
const { getFirstNovelOnboardingProjection } = require("../dist/modules/setup/onboarding/application/FirstNovelOnboardingService");

test.after(async () => {
  await prisma.$disconnect();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test("seedDemoSampleNovels seeds bilingual 0-key sample works without falsely graduating onboarding", async () => {
  await ensureSystemResourceStarterData({ mode: "sync_existing" });
  const seeded = await seedDemoSampleNovels();
  assert.equal(seeded.novelsSeeded, 2);

  // Idempotent on second run.
  const seededAgain = await seedDemoSampleNovels();
  assert.equal(seededAgain.novelsSeeded, 2);

  const zh = await prisma.novel.findUniqueOrThrow({
    where: { id: "demo-sample-novel-zh" },
    include: {
      characters: true,
      chapters: { orderBy: { order: "asc" } },
      world: true,
      volumePlans: true,
      bookContract: true,
      payoffLedgerItems: true,
    },
  });
  assert.equal(zh.writingLanguage, "zh-CN");
  assert.equal(zh.creationExperience, "professional");
  assert.equal(zh.characters.length, 3);
  assert.equal(zh.chapters.length, 3);
  assert.ok(zh.chapters[0].content && zh.chapters[0].content.length > 200);
  assert.ok(zh.chapters[1].content && zh.chapters[1].content.length > 200);
  assert.equal(zh.chapters[2].content, "");
  assert.ok(zh.world);
  assert.equal(zh.volumePlans.length, 1);
  assert.ok(zh.bookContract);
  assert.ok(zh.payoffLedgerItems.length >= 2);
  const zhBindings = await prisma.styleBinding.findMany({ where: { targetType: "novel", targetId: "demo-sample-novel-zh" } });
  assert.ok(zhBindings.length >= 1);

  const en = await prisma.novel.findUniqueOrThrow({
    where: { id: "demo-sample-novel-en" },
    include: { characters: true, chapters: { orderBy: { order: "asc" } }, world: true, volumePlans: true },
  });
  assert.equal(en.writingLanguage, "en");
  assert.equal(en.characters.length, 3);
  assert.equal(en.chapters.length, 3);
  assert.ok(en.chapters[0].content && en.chapters[0].content.length > 200);
  assert.ok(en.chapters[1].content && en.chapters[1].content.length > 200);
  assert.equal(en.chapters[2].content, "");
  assert.ok(en.world);
  assert.equal(en.volumePlans.length, 1);

  const onboarding = await getFirstNovelOnboardingProjection();
  assert.equal(onboarding.graduated, false);
  assert.equal(onboarding.novel, null);
});
