/**
 * R4 Batch 6A: real historical v0.9.9 / v0.9.10 SQLite schema fixtures →
 * upgrade migration, model-route swap, offline restart, backup/restore, FK integrity.
 */
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const Database = require("better-sqlite3");
const {
  BATCH6_MIGRATION,
  LEGACY_VERSIONS,
  materializeLegacyDatabase,
  upgradeLegacyDatabaseInChild,
  seedLegacyBook,
  readUpgradeProbe,
  makeTempDir,
} = require("./testInfrastructure/legacySqliteFixture.cjs");

const BATCH6_TABLES = [
  "ManuscriptReviewTask",
  "ManuscriptReviewTaskChapter",
  "BookLearningSession",
  "BookLearningRetrospective",
];

function assertBookIntact(databasePath, seed) {
  const db = new Database(databasePath, { readonly: true });
  try {
    const novel = db.prepare(`SELECT id, title, description FROM "Novel" WHERE id = ?`).get(seed.novelId);
    assert.ok(novel, "upgraded DB must retain Novel row");
    assert.match(novel.title, /存量长篇样书/);

    for (const [chapterId, content] of Object.entries(seed.chapterContents)) {
      const row = db.prepare(`SELECT content, authorProvenance FROM "Chapter" WHERE id = ?`).get(chapterId);
      assert.ok(row, `chapter ${chapterId} must survive upgrade`);
      assert.equal(row.content, content);
      assert.equal(
        row.authorProvenance,
        seed.chapterProvenance[chapterId],
        `chapter ${chapterId} authorProvenance must survive upgrade`,
      );
    }

    const relation = db.prepare(
      `SELECT surfaceRelation, hiddenTension FROM "CharacterRelation" WHERE id = ?`,
    ).get(seed.relationId);
    assert.equal(relation.surfaceRelation, "顾客与店员");
    assert.equal(relation.hiddenTension, "店员似乎认识那把铜钥匙");

    const preference = db.prepare(
      `SELECT content FROM "CreativeDecision" WHERE id = ?`,
    ).get(seed.preferenceId);
    assert.match(preference.content, /雨景描写控制在两句以内/);

    const editReason = db.prepare(
      `SELECT content, createdAt FROM "CreativeDecision" WHERE id = ?`,
    ).get(seed.editReasonId);
    assert.match(editReason.content, /把伞色从蓝改成黑/);
    assert.equal(editReason.createdAt, seed.threeMonthsAgo);

    const apiKey = db.prepare(`SELECT key FROM "APIKey" WHERE id = ?`).get(`${seed.novelId}-apikey`);
    assert.equal(apiKey.key, seed.secretKey);

    const route = db.prepare(
      `SELECT provider, model FROM "ModelRouteConfig" WHERE id = ?`,
    ).get(`${seed.novelId}-route-writer`);
    assert.ok(route);

    const fkIssues = db.prepare("PRAGMA foreign_key_check").all();
    assert.deepEqual(fkIssues, [], "upgrade must not break foreign keys");
  } finally {
    db.close();
  }
}

function assertBatch6Present(databasePath) {
  const probe = readUpgradeProbe(databasePath);
  assert.ok(probe.migrations.includes(BATCH6_MIGRATION), "batch6 migration must be recorded");
  for (const tableName of BATCH6_TABLES) {
    assert.ok(probe.tables.has(tableName), `missing batch6 table ${tableName}`);
  }
  assert.deepEqual(probe.fkIssues, [], "batch6 upgrade foreign_key_check must be clean");
}

function swapModelRoute(databasePath, seed, nextModel) {
  const db = new Database(databasePath);
  try {
    db.prepare(
      `UPDATE "ModelRouteConfig"
       SET model = ?, updatedAt = CURRENT_TIMESTAMP
       WHERE id = ?`,
    ).run(nextModel, `${seed.novelId}-route-writer`);
    db.prepare(
      `INSERT INTO "AppSetting" (key, value, createdAt, updatedAt)
       VALUES (?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updatedAt = CURRENT_TIMESTAMP`,
    ).run(
      `legacy.upgrade.modelRoute`,
      JSON.stringify({
        provider: `legacy-fixture-provider`,
        model: nextModel,
        note: "post-upgrade model swap",
      }),
    );
  } finally {
    db.close();
  }
}

function readModelRoute(databasePath, seed) {
  const db = new Database(databasePath, { readonly: true });
  try {
    return db.prepare(
      `SELECT model FROM "ModelRouteConfig" WHERE id = ?`,
    ).get(`${seed.novelId}-route-writer`);
  } finally {
    db.close();
  }
}

function countMissingEditRetrospectives(databasePath, novelId) {
  const db = new Database(databasePath, { readonly: true });
  try {
    // Old books keep CreativeDecision rationales; batch6 retrospective table is empty until authored.
    const legacyReasons = db.prepare(
      `SELECT COUNT(*) AS count FROM "CreativeDecision"
       WHERE novelId = ? AND category = 'manual_edit_rationale'`,
    ).get(novelId);
    const retrospectives = db.prepare(
      `SELECT COUNT(*) AS count FROM "BookLearningRetrospective" WHERE novelId = ?`,
    ).get(novelId);
    return {
      legacyReasonCount: legacyReasons.count,
      retrospectiveCount: retrospectives.count,
    };
  } finally {
    db.close();
  }
}

for (const versionKey of Object.keys(LEGACY_VERSIONS)) {
  test(`R4 legacy ${versionKey}: upgrade migration preserves book/relations/preferences and creates batch6 tables`, async () => {
    const tempDir = makeTempDir(`legacy-${versionKey}-upgrade-`);
    try {
      const { databasePath } = materializeLegacyDatabase(tempDir, versionKey, "upgrade.db");
      const seed = seedLegacyBook(databasePath, {
        versionLabel: versionKey,
        novelId: `legacy-${versionKey.replace(/\./g, "")}-upgrade`,
      });

      const before = readUpgradeProbe(databasePath);
      assert.equal(before.tables.has("ManuscriptReviewTask"), false);
      assert.ok(!before.migrations.includes(BATCH6_MIGRATION));

      upgradeLegacyDatabaseInChild(databasePath, tempDir);

      assertBatch6Present(databasePath);
      assertBookIntact(databasePath, seed);

      const missing = countMissingEditRetrospectives(databasePath, seed.novelId);
      assert.equal(missing.legacyReasonCount, 1, "three-month-old edit rationale must remain readable");
      assert.equal(
        missing.retrospectiveCount,
        0,
        "old books without batch6 retrospectives must honestly report empty, not invent rows",
      );
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  test(`R4 legacy ${versionKey}: model swap + offline restart recovery stays idempotent`, async () => {
    const tempDir = makeTempDir(`legacy-${versionKey}-restart-`);
    try {
      const { databasePath } = materializeLegacyDatabase(tempDir, versionKey, "restart.db");
      const seed = seedLegacyBook(databasePath, {
        versionLabel: versionKey,
        novelId: `legacy-${versionKey.replace(/\./g, "")}-restart`,
      });

      upgradeLegacyDatabaseInChild(databasePath, tempDir);
      swapModelRoute(databasePath, seed, "fixture-chat-v2");
      assert.equal(readModelRoute(databasePath, seed).model, "fixture-chat-v2");

      // Simulate offline restart: run runtime migrations again against the same file.
      upgradeLegacyDatabaseInChild(databasePath, tempDir);
      upgradeLegacyDatabaseInChild(databasePath, tempDir);

      assertBatch6Present(databasePath);
      assertBookIntact(databasePath, seed);
      assert.equal(
        readModelRoute(databasePath, seed).model,
        "fixture-chat-v2",
        "model route change must survive offline restart / remigration",
      );
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  test(`R4 legacy ${versionKey}: backup copy restore round-trip keeps upgraded data intact`, async () => {
    const tempDir = makeTempDir(`legacy-${versionKey}-backup-`);
    try {
      const { databasePath } = materializeLegacyDatabase(tempDir, versionKey, "live.db");
      const seed = seedLegacyBook(databasePath, {
        versionLabel: versionKey,
        novelId: `legacy-${versionKey.replace(/\./g, "")}-backup`,
      });
      upgradeLegacyDatabaseInChild(databasePath, tempDir);
      swapModelRoute(databasePath, seed, "fixture-chat-restored");

      const backupPath = path.join(tempDir, "backup-copy.db");
      fs.copyFileSync(databasePath, backupPath);

      // Wipe live DB and restore from backup (file-level desktop backup drill).
      fs.rmSync(databasePath, { force: true });
      fs.copyFileSync(backupPath, databasePath);

      // Restored DB should already be upgraded; remigration must be a no-op.
      upgradeLegacyDatabaseInChild(databasePath, tempDir);
      assertBatch6Present(databasePath);
      assertBookIntact(databasePath, seed);
      assert.equal(readModelRoute(databasePath, seed).model, "fixture-chat-restored");
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
}
