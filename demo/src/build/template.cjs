"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { createHash, randomUUID } = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");

const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const schemaFile = rootDir => path.join(rootDir, "server", "src", "prisma", "schema.sqlite.prisma");

function verifyDatabase(filename, schemaHash, quickCheck = false, appCommit) {
  const db = new DatabaseSync(filename, { readOnly: true });
  try {
    const stamp = db.prepare('SELECT schemaHash, appCommit FROM "_DemoTemplate" WHERE id = 1').get();
    if (stamp?.schemaHash !== schemaHash || (appCommit && stamp.appCommit !== appCommit)) {
      throw new Error("沙盒数据库结构与当前服务不兼容。");
    }
    if (quickCheck && db.prepare("PRAGMA quick_check").get().quick_check !== "ok") {
      throw new Error("沙盒数据库完整性检查失败。");
    }
  } finally {
    db.close();
  }
}

function verifyTemplate(config) {
  const { rootDir, templatePath, templateManifestPath } = config;
  if (!fs.existsSync(templatePath) || !fs.existsSync(templateManifestPath)) {
    throw new Error("缺少 Demo 模板或清单。请先运行 Demo 构建，并核对模板路径。");
  }
  const manifest = JSON.parse(fs.readFileSync(templateManifestPath, "utf8"));
  const expected = digest(fs.readFileSync(schemaFile(rootDir)));
  if (manifest.format !== 1 || !/^[a-f0-9]{40,64}$/.test(manifest.appCommit) || manifest.schemaHash !== expected) {
    throw new Error("Demo 模板版本与当前 SQLite schema 不兼容。请构建并选择匹配的模板。");
  }
  if (manifest.databaseHash !== digest(fs.readFileSync(templatePath))) throw new Error("Demo 模板校验和不匹配。");
  if (["-wal", "-shm", "-journal"].some(suffix => fs.existsSync(templatePath + suffix))) {
    throw new Error("Demo 模板包含活动日志文件。");
  }
  verifyDatabase(templatePath, expected, true, manifest.appCommit);
  return manifest;
}

function migrationSql(rootDir) {
  const serverDir = path.join(rootDir, "server");
  const cli = require.resolve("prisma/build/index.js", { paths: [serverDir] });
  const result = spawnSync(process.execPath, [cli, "migrate", "diff", "--config", "prisma.config.ts",
    "--from-empty", "--to-schema", schemaFile(rootDir), "--script"], {
    cwd: serverDir, encoding: "utf8", maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, AI_NOVEL_DATABASE_MODE: "sqlite", DATABASE_URL: "file::memory:" },
  });
  if (result.error) throw result.error;
  if (result.status !== 0 || !result.stdout.includes("CREATE TABLE")) throw new Error("生成 Demo SQLite 建表语句失败。");
  return result.stdout;
}

function readCommit(rootDir) {
  const result = spawnSync("git", ["rev-parse", "HEAD"], { cwd: rootDir, encoding: "utf8" });
  if (result.status !== 0) throw new Error("无法读取构建提交，请提供 appCommit。");
  return result.stdout.trim();
}

// Read-only sandboxes cannot create their starter style assets on first read.
// Bake the compiled bootstrap service into the template so every visitor reads existing rows.
function seedTemplate(rootDir, databasePath) {
  const entry = path.join(rootDir, "server", "dist", "db", "seed.js");
  if (!fs.existsSync(entry)) throw new Error("缺少已编译的 Demo 种子脚本。请先运行 pnpm build:demo。");
  const env = {};
  for (const key of ["PATH", "HOME", "SystemRoot", "WINDIR", "LANG", "LC_ALL", "TZ", "NODE_OPTIONS"]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  Object.assign(env, {
    NODE_ENV: "production",
    AI_NOVEL_DATABASE_MODE: "sqlite",
    AI_NOVEL_DEMO_SEED_SAMPLES: "1",
    DATABASE_URL: "file:" + databasePath,
  });
  const result = spawnSync(process.execPath, [entry], {
    cwd: rootDir, encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error("Demo 模板系统资源写入失败。" + (result.stderr.trim() ? " " + result.stderr.trim() : ""));
}

// Publish with an exclusive link on the same volume. Concurrent builders cannot replace either artifact.
function buildTemplate(config) {
  let { templatePath, templateManifestPath } = config;
  const schemaHash = digest(fs.readFileSync(schemaFile(config.rootDir)));
  if (fs.existsSync(templateManifestPath)) {
    const previous = JSON.parse(fs.readFileSync(templateManifestPath, "utf8"));
    if (previous.schemaHash !== schemaHash) {
      const versions = path.join(path.dirname(templatePath), "versions", schemaHash);
      templatePath = path.join(versions, "template.sqlite");
      templateManifestPath = path.join(versions, "template.json");
    }
  }
  const paths = { ...config, templatePath, templateManifestPath };
  if (fs.existsSync(templatePath) || fs.existsSync(templateManifestPath)) {
    return { templatePath, templateManifestPath, manifest: verifyTemplate(paths) };
  }
  const appCommit = config.appCommit ?? readCommit(config.rootDir);
  if (!/^[a-f0-9]{40,64}$/.test(appCommit)) throw new Error("无效的 Demo 构建提交。");
  const sql = migrationSql(config.rootDir);
  fs.mkdirSync(path.dirname(templatePath), { recursive: true });
  fs.mkdirSync(path.dirname(templateManifestPath), { recursive: true });
  const nonce = randomUUID();
  const temporaryDb = templatePath + "." + nonce + ".tmp";
  const temporaryManifest = templateManifestPath + "." + nonce + ".tmp";
  try {
    fs.closeSync(fs.openSync(temporaryDb, "wx", 0o600));
    const db = new DatabaseSync(temporaryDb);
    try {
      db.exec("PRAGMA journal_mode = DELETE;");
      db.exec(sql);
      db.exec("PRAGMA journal_mode = DELETE;");
    } finally {
      db.close();
    }
    seedTemplate(config.rootDir, temporaryDb);
    const stamped = new DatabaseSync(temporaryDb);
    try {
      stamped.exec("PRAGMA journal_mode = DELETE;");
      stamped.exec('CREATE TABLE "_DemoTemplate" (id INTEGER PRIMARY KEY CHECK (id = 1), schemaHash TEXT NOT NULL, appCommit TEXT NOT NULL)');
      stamped.prepare('INSERT INTO "_DemoTemplate" VALUES (1, ?, ?)').run(schemaHash, appCommit);
      stamped.exec("PRAGMA journal_mode = DELETE;");
    } finally {
      stamped.close();
    }
    verifyDatabase(temporaryDb, schemaHash, true);
    const manifest = { format: 1, schemaHash, appCommit, databaseHash: digest(fs.readFileSync(temporaryDb)) };
    fs.writeFileSync(temporaryManifest, JSON.stringify(manifest, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    fs.linkSync(temporaryDb, templatePath);
    fs.linkSync(temporaryManifest, templateManifestPath);
    // The files have exclusive published names; readonly modes follow temporary-link removal below.
  } finally {
    fs.rmSync(temporaryDb, { force: true });
    fs.rmSync(temporaryManifest, { force: true });
  }
  fs.chmodSync(templatePath, 0o444);
  fs.chmodSync(templateManifestPath, 0o444);
  return { templatePath, templateManifestPath, manifest: verifyTemplate(paths) };
}

module.exports = { buildTemplate, verifyTemplate, verifyDatabase };
