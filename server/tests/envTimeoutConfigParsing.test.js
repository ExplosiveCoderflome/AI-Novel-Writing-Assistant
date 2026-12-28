const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { PrismaClient } = require("@prisma/client");
const { PrismaBetterSqlite3 } = require("@prisma/adapter-better-sqlite3");
const { initializeTemporarySqliteDatabase } = require("./testInfrastructure/tempSqliteDatabase.cjs");
const config = require("../dist/services/bookAnalysis/shared/bookAnalysis.config.js");
const { asInt, asFloat } = require("../dist/config/rag.js");
const db = require("../dist/db/prisma.js");
const { parseClampedInt } = require("../dist/services/settings/ragLegacyCompatibility.js");
const {
  getRagEmbeddingSettings,
} = require("../dist/services/settings/RagSettingsService.js");
const {
  getRagRuntimeSettings,
} = require("../dist/services/settings/RagRuntimeSettingsService.js");
const {
  HTTP_TIMEOUT_MS_KEY,
  QDRANT_TIMEOUT_MS_KEY,
  RAG_EMBEDDING_TIMEOUT_MS_KEY,
} = require("../dist/services/settings/ragSettingKeys.js");
const {
  parseTimeoutMs: parseStyleEngineTimeoutMs,
  DEFAULT_STYLE_EXTRACTION_TIMEOUT_MS,
  MIN_STYLE_EXTRACTION_TIMEOUT_MS,
  MAX_STYLE_EXTRACTION_TIMEOUT_MS,
} = require("../dist/services/settings/StyleEngineRuntimeSettingsService.js");
const {
  parseTimeoutMs: parseStyleExtractionTaskTimeoutMs,
} = require("../dist/services/styleEngine/StyleExtractionTaskService.js");
const {
  parseWorldGenerationTimeoutValue,
  DEFAULT_WORLD_GENERATION_TIMEOUT_MS,
  MIN_WORLD_GENERATION_TIMEOUT_MS,
  MAX_WORLD_GENERATION_TIMEOUT_MS,
} = require("../dist/services/settings/worldGeneration/timeoutSettings.js");

function setEnv(t, key, value) {
  const previous = process.env[key];
  t.after(() => {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  });
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

for (const value of [undefined, "", "  ", "invalid"]) {
  test(`book analysis uses defaults for ${JSON.stringify(value)}`, (t) => {
    setEnv(t, "BOOK_ANALYSIS_NOTES_TIMEOUT_MS", value);
    setEnv(t, "BOOK_ANALYSIS_SECTION_TIMEOUT_MS", value);
    setEnv(t, "BOOK_ANALYSIS_NOTES_CONCURRENCY", value);
    assert.equal(config.getBookAnalysisNotesTimeoutMs(), 240_000);
    assert.equal(config.getBookAnalysisSectionTimeoutMs(), 300_000);
    assert.equal(config.getBookAnalysisNotesConcurrency(), 2);
  });
}

test("book analysis still clamps explicit zero and floors valid numbers", (t) => {
  setEnv(t, "BOOK_ANALYSIS_NOTES_TIMEOUT_MS", "0");
  setEnv(t, "BOOK_ANALYSIS_SECTION_TIMEOUT_MS", " 12345.6 ");
  setEnv(t, "BOOK_ANALYSIS_NOTES_CONCURRENCY", "100");
  assert.equal(config.getBookAnalysisNotesTimeoutMs(), 5_000);
  assert.equal(config.getBookAnalysisSectionTimeoutMs(), 12_345);
  assert.equal(config.getBookAnalysisNotesConcurrency(), 8);
});

for (const value of [undefined, "", "  ", "invalid"]) {
  test(`rag asInt/asFloat use fallback for ${JSON.stringify(value)}`, () => {
    assert.equal(asInt(value, 30_000, 5_000, 300_000), 30_000);
    assert.equal(asFloat(value, 1, 0, 1), 1);
  });
}

test("rag asInt/asFloat clamp explicit zero and keep valid numbers", () => {
  assert.equal(asInt("0", 30_000, 5_000, 300_000), 5_000);
  assert.equal(asInt(" 12345.6 ", 30_000, 5_000, 300_000), 12_345);
  assert.equal(asInt("999999", 30_000, 5_000, 300_000), 300_000);
  assert.equal(asFloat("0", 1, 0, 1), 0);
  assert.equal(asFloat(" 0.75 ", 1, 0, 1), 0.75);
  assert.equal(asFloat("2", 1, 0, 1), 1);
});

for (const value of [undefined, null, "", "  ", "invalid"]) {
  test(`style engine parseTimeoutMs uses fallback for ${JSON.stringify(value)}`, () => {
    assert.equal(
      parseStyleEngineTimeoutMs(
        value,
        DEFAULT_STYLE_EXTRACTION_TIMEOUT_MS,
        MIN_STYLE_EXTRACTION_TIMEOUT_MS,
        MAX_STYLE_EXTRACTION_TIMEOUT_MS,
      ),
      DEFAULT_STYLE_EXTRACTION_TIMEOUT_MS,
    );
  });
}

test("style engine parseTimeoutMs clamps explicit zero and floors valid numbers", () => {
  assert.equal(
    parseStyleEngineTimeoutMs(
      "0",
      DEFAULT_STYLE_EXTRACTION_TIMEOUT_MS,
      MIN_STYLE_EXTRACTION_TIMEOUT_MS,
      MAX_STYLE_EXTRACTION_TIMEOUT_MS,
    ),
    MIN_STYLE_EXTRACTION_TIMEOUT_MS,
  );
  assert.equal(
    parseStyleEngineTimeoutMs(
      " 240000.9 ",
      DEFAULT_STYLE_EXTRACTION_TIMEOUT_MS,
      MIN_STYLE_EXTRACTION_TIMEOUT_MS,
      MAX_STYLE_EXTRACTION_TIMEOUT_MS,
    ),
    240_000,
  );
  assert.equal(
    parseStyleEngineTimeoutMs(
      "9999999",
      DEFAULT_STYLE_EXTRACTION_TIMEOUT_MS,
      MIN_STYLE_EXTRACTION_TIMEOUT_MS,
      MAX_STYLE_EXTRACTION_TIMEOUT_MS,
    ),
    MAX_STYLE_EXTRACTION_TIMEOUT_MS,
  );
});

for (const value of [undefined, "", "  ", "invalid"]) {
  test(`style extraction task parseTimeoutMs uses fallback for ${JSON.stringify(value)}`, () => {
    assert.equal(parseStyleExtractionTaskTimeoutMs(value, 10_000, 5_000, 60_000), 10_000);
  });
}

test("style extraction task parseTimeoutMs clamps explicit zero and floors valid numbers", () => {
  assert.equal(parseStyleExtractionTaskTimeoutMs("0", 10_000, 5_000, 60_000), 5_000);
  assert.equal(parseStyleExtractionTaskTimeoutMs(" 12345.6 ", 10_000, 5_000, 60_000), 12_345);
  assert.equal(parseStyleExtractionTaskTimeoutMs("999999", 10_000, 5_000, 60_000), 60_000);
});

for (const value of [undefined, null, "", "  ", "invalid"]) {
  test(`world generation timeout uses default for ${JSON.stringify(value)}`, () => {
    assert.equal(parseWorldGenerationTimeoutValue(value), DEFAULT_WORLD_GENERATION_TIMEOUT_MS);
  });
}

test("world generation timeout clamps explicit zero and floors valid numbers", () => {
  assert.equal(parseWorldGenerationTimeoutValue("0"), MIN_WORLD_GENERATION_TIMEOUT_MS);
  assert.equal(parseWorldGenerationTimeoutValue(" 180000.9 "), 180_000);
  assert.equal(parseWorldGenerationTimeoutValue("9999999"), MAX_WORLD_GENERATION_TIMEOUT_MS);
});

for (const value of [undefined, null, "", "  ", "invalid"]) {
  test(`parseClampedInt uses fallback for ${JSON.stringify(value)}`, () => {
    assert.equal(parseClampedInt(value, 30_000, 5_000, 300_000), 30_000);
  });
}

test("parseClampedInt clamps explicit zero and floors valid numbers", () => {
  assert.equal(parseClampedInt("0", 30_000, 5_000, 300_000), 5_000);
  assert.equal(parseClampedInt(" 12345.6 ", 30_000, 5_000, 300_000), 12_345);
  assert.equal(parseClampedInt("999999", 30_000, 5_000, 300_000), 300_000);
});

describe("rag persisted blank numeric settings", { concurrency: 1 }, () => {
  let tempDir;
  let testPrisma;
  let originalPrisma;

  test.before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "rag-blank-settings-"));
    const url = initializeTemporarySqliteDatabase(tempDir, "fixture.db", { autoCleanup: true });
    testPrisma = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url }) });
    await testPrisma.$executeRawUnsafe(
      'CREATE TABLE IF NOT EXISTS "AppSetting" ("key" TEXT NOT NULL PRIMARY KEY, "value" TEXT NOT NULL, "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" DATETIME NOT NULL)',
    );
    originalPrisma = db.prisma;
    db.prisma = testPrisma;
  });

  test.after(async () => {
    if (originalPrisma) {
      db.prisma = originalPrisma;
    }
    await testPrisma?.$disconnect();
    if (tempDir) {
      assert.equal(fs.realpathSync(path.dirname(tempDir)), fs.realpathSync(os.tmpdir()));
      assert.ok(path.basename(tempDir).startsWith("rag-blank-settings-"));
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  test("blank AppSetting values fall back instead of clamping to min", async () => {
    const runtimeDefaults = await getRagRuntimeSettings();
    const embeddingDefaults = await getRagEmbeddingSettings();

    await testPrisma.appSetting.create({ data: { key: HTTP_TIMEOUT_MS_KEY, value: "" } });
    await testPrisma.appSetting.create({ data: { key: QDRANT_TIMEOUT_MS_KEY, value: "  " } });
    await testPrisma.appSetting.create({ data: { key: RAG_EMBEDDING_TIMEOUT_MS_KEY, value: "" } });

    const runtimeBlank = await getRagRuntimeSettings();
    const embeddingBlank = await getRagEmbeddingSettings();
    assert.equal(runtimeBlank.httpTimeoutMs, runtimeDefaults.httpTimeoutMs);
    assert.equal(runtimeBlank.qdrantTimeoutMs, runtimeDefaults.qdrantTimeoutMs);
    assert.equal(embeddingBlank.embeddingTimeoutMs, embeddingDefaults.embeddingTimeoutMs);
    assert.notEqual(runtimeBlank.httpTimeoutMs, 1000);
    assert.notEqual(embeddingBlank.embeddingTimeoutMs, 5000);

    await testPrisma.appSetting.update({ where: { key: HTTP_TIMEOUT_MS_KEY }, data: { value: "0" } });
    await testPrisma.appSetting.update({ where: { key: RAG_EMBEDDING_TIMEOUT_MS_KEY }, data: { value: "0" } });
    const runtimeZero = await getRagRuntimeSettings();
    const embeddingZero = await getRagEmbeddingSettings();
    assert.equal(runtimeZero.httpTimeoutMs, 1000);
    assert.equal(embeddingZero.embeddingTimeoutMs, 5000);
  });
});
