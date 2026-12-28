const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { PrismaClient } = require("@prisma/client");
const { PrismaBetterSqlite3 } = require("@prisma/adapter-better-sqlite3");
const { initializeTemporarySqliteDatabase } = require("./testInfrastructure/tempSqliteDatabase.cjs");
const db = require("../dist/db/prisma.js");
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
