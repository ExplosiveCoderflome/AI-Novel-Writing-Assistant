/**
 * Build disposable SQLite databases that match the historical v0.9.9 / v0.9.10
 * migration set (everything before 20261226100000_batch6_review_tasks_and_learning).
 *
 * These fixtures apply real migration SQL from migrations.sqlite rather than
 * inserting rows into the current schema with null fields.
 */
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const Database = require("better-sqlite3");
const { ensureCachedFile } = require("./tempSqliteDatabase.cjs");

const serverRoot = path.resolve(__dirname, "../..");
const migrationsDir = path.join(serverRoot, "src/prisma/migrations.sqlite");
const BATCH6_MIGRATION = "20261226100000_batch6_review_tasks_and_learning";

/** v0.9.9 and v0.9.10 share the same SQLite migration tip; labels distinguish upgrade paths. */
const LEGACY_VERSIONS = Object.freeze({
  "v0.9.9": Object.freeze({
    label: "v0.9.9",
    appVersion: "0.9.9",
    exclusiveCutoff: BATCH6_MIGRATION,
  }),
  "v0.9.10": Object.freeze({
    label: "v0.9.10",
    appVersion: "0.9.10",
    exclusiveCutoff: BATCH6_MIGRATION,
  }),
});

function listMigrationNames() {
  return fs.readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort((left, right) => left.localeCompare(right));
}

function checksumForMigration(migrationName) {
  const sql = fs.readFileSync(path.join(migrationsDir, migrationName, "migration.sql"), "utf8");
  return crypto.createHash("sha256").update(sql).digest("hex");
}

function createMigrationsTable(database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS "_prisma_migrations" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "checksum" TEXT NOT NULL,
      "finished_at" DATETIME,
      "migration_name" TEXT NOT NULL,
      "logs" TEXT,
      "rolled_back_at" DATETIME,
      "started_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "applied_steps_count" INTEGER NOT NULL DEFAULT 0
    );
  `);
}

function applyMigration(database, migrationName) {
  const migrationSql = fs.readFileSync(
    path.join(migrationsDir, migrationName, "migration.sql"),
    "utf8",
  );
  const checksum = checksumForMigration(migrationName);
  const migrationId = crypto.randomUUID();
  const startedAt = new Date().toISOString();

  database.prepare(
    `INSERT INTO "_prisma_migrations" (
      id, checksum, migration_name, started_at, applied_steps_count
    ) VALUES (?, ?, ?, ?, 0)`,
  ).run(migrationId, checksum, migrationName, startedAt);

  try {
    database.exec("BEGIN");
    database.exec(migrationSql);
    database.prepare(
      `UPDATE "_prisma_migrations"
       SET finished_at = ?, applied_steps_count = 1
       WHERE id = ?`,
    ).run(new Date().toISOString(), migrationId);
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    database.prepare(
      `UPDATE "_prisma_migrations" SET logs = ? WHERE id = ?`,
    ).run(error instanceof Error ? error.stack || error.message : String(error), migrationId);
    throw error;
  }
}

function computeLegacySchemaFingerprint(exclusiveCutoff) {
  const hash = crypto.createHash("sha256");
  hash.update("legacy-sqlite-v1\0");
  hash.update(`${exclusiveCutoff}\0`);
  for (const name of listMigrationNames()) {
    if (name >= exclusiveCutoff) continue;
    hash.update(`\0${name}\0`);
    hash.update(fs.readFileSync(path.join(migrationsDir, name, "migration.sql")));
  }
  return hash.digest("hex").slice(0, 16);
}

function buildLegacySchemaDatabase(targetPath, exclusiveCutoff) {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  if (fs.existsSync(targetPath)) {
    fs.rmSync(targetPath, { force: true });
  }
  const database = new Database(targetPath);
  try {
    createMigrationsTable(database);
    for (const migrationName of listMigrationNames()) {
      if (migrationName >= exclusiveCutoff) {
        continue;
      }
      applyMigration(database, migrationName);
    }
    const applied = database.prepare(
      `SELECT COUNT(*) AS count FROM "_prisma_migrations" WHERE finished_at IS NOT NULL`,
    ).get();
    const expected = listMigrationNames().filter((name) => name < exclusiveCutoff).length;
    if (applied.count !== expected) {
      throw new Error(`legacy fixture expected ${expected} migrations, got ${applied.count}`);
    }
    const batch6 = database.prepare(
      `SELECT name FROM sqlite_master WHERE type='table' AND name='ManuscriptReviewTask'`,
    ).get();
    if (batch6) {
      throw new Error("legacy fixture must not include batch6 ManuscriptReviewTask before upgrade");
    }
  } finally {
    database.close();
  }
}

function resolveLegacyTemplatePath(versionKey) {
  const version = LEGACY_VERSIONS[versionKey];
  if (!version) {
    throw new Error(`Unsupported legacy version: ${versionKey}`);
  }
  const fingerprint = computeLegacySchemaFingerprint(version.exclusiveCutoff);
  return ensureCachedFile(`legacy-${version.label}-${fingerprint}.db`, (_buildDir, tempFilePath) => {
    buildLegacySchemaDatabase(tempFilePath, version.exclusiveCutoff);
  });
}

/**
 * Copy a cached historical schema DB into `tempDir` and return absolute paths.
 */
function materializeLegacyDatabase(tempDir, versionKey, fileName = "legacy.db") {
  const root = path.resolve(tempDir);
  const databasePath = path.resolve(root, fileName);
  const relative = path.relative(root, databasePath);
  if (
    !fs.statSync(root).isDirectory()
    || relative.startsWith("..")
    || path.isAbsolute(relative)
    || fs.existsSync(databasePath)
  ) {
    throw new Error("Expected a new database path inside a temporary fixture directory");
  }

  const templatePath = resolveLegacyTemplatePath(versionKey);
  fs.copyFileSync(templatePath, databasePath);
  return {
    version: LEGACY_VERSIONS[versionKey],
    databasePath,
    databaseUrl: `file:${databasePath.replace(/\\/g, "/")}`,
  };
}

function withDesktopRuntime(databasePath, appDataDir, run) {
  const previous = {
    runtime: process.env.AI_NOVEL_RUNTIME,
    databaseUrl: process.env.DATABASE_URL,
    appDataDir: process.env.AI_NOVEL_APP_DATA_DIR,
  };
  process.env.AI_NOVEL_RUNTIME = "desktop";
  process.env.DATABASE_URL = `file:${databasePath.replace(/\\/g, "/")}`;
  process.env.AI_NOVEL_APP_DATA_DIR = appDataDir;

  return Promise.resolve()
    .then(run)
    .finally(() => {
      if (previous.runtime == null) delete process.env.AI_NOVEL_RUNTIME;
      else process.env.AI_NOVEL_RUNTIME = previous.runtime;
      if (previous.databaseUrl == null) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previous.databaseUrl;
      if (previous.appDataDir == null) delete process.env.AI_NOVEL_APP_DATA_DIR;
      else process.env.AI_NOVEL_APP_DATA_DIR = previous.appDataDir;
    });
}

/**
 * Run ensureRuntimeDatabaseReady in an isolated desktop child process against `databasePath`.
 * Using a child process avoids contaminating the parent Prisma singleton URL.
 */
function upgradeLegacyDatabaseInChild(databasePath, appDataDir) {
  const databaseUrl = `file:${databasePath.replace(/\\/g, "/")}`;
  execFileSync(
    process.execPath,
    ["-e", "require('./dist/db/runtimeMigrations').ensureRuntimeDatabaseReady()"],
    {
      cwd: serverRoot,
      env: {
        ...process.env,
        NODE_ENV: "test",
        DATABASE_URL: databaseUrl,
        AI_NOVEL_RUNTIME: "desktop",
        AI_NOVEL_APP_DATA_DIR: appDataDir,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
}

function seedLegacyBook(databasePath, options = {}) {
  const versionLabel = options.versionLabel ?? "v0.9.10";
  const novelId = options.novelId ?? `legacy-${versionLabel.replace(/\./g, "")}-book`;
  const secretKey = options.secretKey ?? `sk-LEGACY_${versionLabel.replace(/\./g, "")}_API_KEY_9f3a2b`;
  const threeMonthsAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
  const db = new Database(databasePath);
  try {
    db.exec("PRAGMA foreign_keys = ON;");
    db.prepare(
      `INSERT INTO "Novel" (
        id, title, description, writingLanguage, narrativeForm, status, writingMode,
        creationExperience, directorEpoch, storyWorldSliceSchemaVersion, updatedAt
      ) VALUES (?, ?, ?, 'zh-CN', 'long_novel', 'draft', 'original', 'professional', 0, 1, CURRENT_TIMESTAMP)`,
    ).run(
      novelId,
      `${versionLabel} 存量长篇样书`,
      `${versionLabel} 真实迁移结构夹具：含章节、人物关系、授权偏好与三个月前修改理由。`,
    );

    const chapters = [
      {
        id: `${novelId}-c1`,
        order: 1,
        title: "第1章 旧街雨夜",
        content: "陈墨撑着旧黑伞走过青石巷，口袋里装着一把生锈的铜钥匙。",
        provenance: "human_locked",
      },
      {
        id: `${novelId}-c2`,
        order: 2,
        title: "第2章 邮局柜台",
        content: "他推开旧邮局木门，把铜钥匙放在柜台上，店员沉默了很久。",
        provenance: "ai_generated",
      },
      {
        id: `${novelId}-c3`,
        order: 3,
        title: "第3章 未写草稿",
        content: "",
        provenance: "ai_generated",
      },
    ];
    const insertChapter = db.prepare(
      `INSERT INTO "Chapter" (
        id, novelId, "order", title, content, generationState, chapterStatus,
        authorProvenance, updatedAt
      ) VALUES (?, ?, ?, ?, ?, 'approved', 'completed', ?, CURRENT_TIMESTAMP)`,
    );
    for (const chapter of chapters) {
      insertChapter.run(
        chapter.id,
        novelId,
        chapter.order,
        chapter.title,
        chapter.content,
        chapter.provenance,
      );
    }

    db.prepare(
      `INSERT INTO "Character" (
        id, novelId, name, role, gender, currentGoal, currentState, secret, updatedAt
      ) VALUES (?, ?, ?, ?, 'unknown', ?, ?, ?, CURRENT_TIMESTAMP)`,
    ).run(
      `${novelId}-char-a`,
      novelId,
      "陈墨",
      "protagonist",
      "找回十年前寄出的信",
      "站在旧邮局柜台前",
      "铜钥匙来历只有他知道",
    );
    db.prepare(
      `INSERT INTO "Character" (
        id, novelId, name, role, gender, currentGoal, currentState, updatedAt
      ) VALUES (?, ?, ?, ?, 'unknown', ?, ?, CURRENT_TIMESTAMP)`,
    ).run(
      `${novelId}-char-b`,
      novelId,
      "店员",
      "supporting",
      "守住柜台后的旧档案",
      "沉默地看着钥匙",
    );
    db.prepare(
      `INSERT INTO "CharacterRelation" (
        id, novelId, sourceCharacterId, targetCharacterId, surfaceRelation,
        hiddenTension, updatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
    ).run(
      `${novelId}-rel-1`,
      novelId,
      `${novelId}-char-a`,
      `${novelId}-char-b`,
      "顾客与店员",
      "店员似乎认识那把铜钥匙",
    );

    const preferencePayload = {
      novelId,
      dimension: "emotion",
      title: "雨景克制",
      ruleStatement: "雨景描写控制在两句以内",
      scope: "book",
      characterId: null,
      sceneTag: null,
      chapterOrder: null,
      exceptions: [],
      examples: [{ beforeText: "旧稿私密例句", afterText: "克制改写例句", chapterOrder: 1 }],
      active: true,
      crossBookAllowed: false,
      confirmedAt: threeMonthsAgo,
      revokedAt: null,
    };
    db.prepare(
      `INSERT INTO "CreativeDecision" (
        id, novelId, category, content, importance, createdAt, updatedAt
      ) VALUES (?, ?, 'author_preference_rule', ?, 'high', ?, ?)`,
    ).run(
      `${novelId}-pref-1`,
      novelId,
      JSON.stringify(preferencePayload),
      threeMonthsAgo,
      threeMonthsAgo,
    );

    // Three-month-old edit rationale that is not yet a batch6 retrospective row.
    db.prepare(
      `INSERT INTO "CreativeDecision" (
        id, novelId, chapterId, category, content, importance, createdAt, updatedAt
      ) VALUES (?, ?, ?, 'manual_edit_rationale', ?, 'normal', ?, ?)`,
    ).run(
      `${novelId}-reason-1`,
      novelId,
      `${novelId}-c1`,
      JSON.stringify({
        chapterOrder: 1,
        whyChanged: "把伞色从蓝改成黑，避免与后文邮局招牌撞色",
        keptWhat: "铜钥匙与青石巷动作不变",
        recordedAt: threeMonthsAgo,
      }),
      threeMonthsAgo,
      threeMonthsAgo,
    );

    db.prepare(
      `INSERT INTO "APIKey" (
        id, provider, displayName, key, model, authMode, isActive,
        reasoningEnabled, hiddenModels, availableModels, concurrencyLimit,
        requestIntervalMs, createdAt, updatedAt
      ) VALUES (?, ?, ?, ?, ?, 'bearer', 1, 1, '[]', '[]', 0, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
    ).run(
      `${novelId}-apikey`,
      `legacy-${versionLabel}-provider`,
      `${versionLabel} fixture key`,
      secretKey,
      "fixture-chat",
    );

    db.prepare(
      `INSERT INTO "ModelRouteConfig" (
        id, taskType, provider, model, temperature, requestProtocol,
        structuredResponseFormat, createdAt, updatedAt
      ) VALUES (?, 'writer', ?, ?, 0.7, 'auto', 'auto', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
    ).run(
      `${novelId}-route-writer`,
      `legacy-${versionLabel}-provider`,
      "fixture-chat",
    );

    db.prepare(
      `INSERT INTO "AppSetting" (key, value, createdAt, updatedAt)
       VALUES (?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
    ).run(
      `legacy.${versionLabel}.modelRoute`,
      JSON.stringify({
        provider: `legacy-${versionLabel}-provider`,
        model: "fixture-chat",
        note: "pre-upgrade route",
      }),
    );

    const fkIssues = db.prepare("PRAGMA foreign_key_check").all();
    if (fkIssues.length > 0) {
      throw new Error(`legacy seed foreign_key_check failed: ${JSON.stringify(fkIssues)}`);
    }

    return {
      novelId,
      secretKey,
      chapterIds: chapters.map((chapter) => chapter.id),
      characterIds: [`${novelId}-char-a`, `${novelId}-char-b`],
      relationId: `${novelId}-rel-1`,
      preferenceId: `${novelId}-pref-1`,
      editReasonId: `${novelId}-reason-1`,
      threeMonthsAgo,
      chapterContents: Object.fromEntries(chapters.map((chapter) => [chapter.id, chapter.content])),
      chapterProvenance: Object.fromEntries(chapters.map((chapter) => [chapter.id, chapter.provenance])),
    };
  } finally {
    db.close();
  }
}

function readUpgradeProbe(databasePath) {
  const db = new Database(databasePath, { readonly: true });
  try {
    const tables = new Set(
      db.prepare(`SELECT name FROM sqlite_master WHERE type='table'`).all().map((row) => row.name),
    );
    const migrations = db.prepare(
      `SELECT migration_name FROM "_prisma_migrations"
       WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
       ORDER BY migration_name ASC`,
    ).all().map((row) => row.migration_name);
    const fkIssues = db.prepare("PRAGMA foreign_key_check").all();
    return { tables, migrations, fkIssues };
  } finally {
    db.close();
  }
}

module.exports = {
  BATCH6_MIGRATION,
  LEGACY_VERSIONS,
  listMigrationNames,
  materializeLegacyDatabase,
  upgradeLegacyDatabaseInChild,
  seedLegacyBook,
  readUpgradeProbe,
  withDesktopRuntime,
  makeTempDir(prefix = "legacy-sqlite-") {
    return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  },
};
