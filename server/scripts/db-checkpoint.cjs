#!/usr/bin/env node
"use strict";

/**
 * Local SQLite staged checkpoint utility for fast, zero-token-waste prompt/workflow testing.
 *
 * Usage (from repo root or server/):
 *   pnpm --filter @ai-novel/server run db:checkpoint -- save <name> [--note "description"]
 *   pnpm --filter @ai-novel/server run db:checkpoint -- list
 *   pnpm --filter @ai-novel/server run db:checkpoint -- restore <name> --yes
 *   pnpm --filter @ai-novel/server run db:checkpoint -- delete <name>
 */

const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const serverDir = path.resolve(__dirname, "..");
const dbPath = path.resolve(process.env.DB_CHECKPOINT_TARGET || path.join(serverDir, "dev.db"));
const checkpointDir = path.resolve(process.env.DB_CHECKPOINT_DIR || path.join(serverDir, ".checkpoints"));

function usage() {
  console.log([
    "SQLite 阶段检查点工具（本地研发/调优测试用）",
    "",
    "用法：",
    "  pnpm --filter @ai-novel/server run db:checkpoint -- save <名称> [--note \"备注\"]",
    "  pnpm --filter @ai-novel/server run db:checkpoint -- list",
    "  pnpm --filter @ai-novel/server run db:checkpoint -- restore <名称> --yes",
    "  pnpm --filter @ai-novel/server run db:checkpoint -- delete <名称>",
    "",
    "示例：",
    "  pnpm --filter @ai-novel/server run db:checkpoint -- save pre-prose --note \"开书完成，正文0章\"",
    "  pnpm --filter @ai-novel/server run db:checkpoint -- restore pre-prose --yes",
  ].join("\n"));
}

function assertValidName(name) {
  if (!name || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(name)) {
    throw new Error(`检查点名称无效："${name ?? ""}"。仅支持字母、数字、点、下划线和短横线（1-64字符）。`);
  }
}

function checkpointFiles(name) {
  return {
    db: path.join(checkpointDir, `${name}.sqlite`),
    meta: path.join(checkpointDir, `${name}.meta.json`),
  };
}

function inspectDatabaseSummary(filePath) {
  const db = new DatabaseSync(filePath, { readOnly: true });
  try {
    const integrity = db.prepare("PRAGMA quick_check").get();
    const integrityOk = Object.values(integrity || {})[0] === "ok";
    const novelCols = db.prepare("PRAGMA table_info(Novel)").all().map((row) => row.name);
    const hasMode = novelCols.includes("promptConstraintMode");
    const novels = db.prepare(`
      SELECT id, title, ${hasMode ? "promptConstraintMode," : ""} updatedAt
      FROM Novel
      ORDER BY updatedAt DESC
      LIMIT 3
    `).all().map((novel) => {
      const ch = db.prepare(`
        SELECT count(*) AS total,
               sum(CASE WHEN length(trim(coalesce(content, ''))) > 0 THEN 1 ELSE 0 END) AS written
        FROM Chapter
        WHERE novelId = ?
      `).get(novel.id);
      return {
        id: novel.id,
        title: novel.title,
        mode: hasMode ? novel.promptConstraintMode : "strict",
        chaptersTotal: Number(ch?.total ?? 0),
        chaptersWritten: Number(ch?.written ?? 0),
      };
    });
    return { integrityOk, novels };
  } finally {
    db.close();
  }
}

function saveCheckpoint(name, note) {
  assertValidName(name);
  if (!fs.existsSync(dbPath)) {
    throw new Error(`未找到目标数据库：${dbPath}`);
  }
  fs.mkdirSync(checkpointDir, { recursive: true });
  const files = checkpointFiles(name);
  const tempPath = `${files.db}.tmp-${process.pid}`;
  if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);

  const db = new DatabaseSync(dbPath);
  try {
    db.exec(`VACUUM INTO '${tempPath.replace(/'/g, "''")}'`);
  } finally {
    db.close();
  }

  const summary = inspectDatabaseSummary(tempPath);
  if (!summary.integrityOk) {
    fs.unlinkSync(tempPath);
    throw new Error("检查点完整性校验未通过，已中止保存。");
  }

  if (fs.existsSync(files.db)) fs.unlinkSync(files.db);
  fs.renameSync(tempPath, files.db);

  const stat = fs.statSync(files.db);
  const meta = {
    name,
    note: note || "",
    createdAt: new Date().toISOString(),
    sizeBytes: stat.size,
    sourceDb: dbPath,
    novels: summary.novels,
  };
  fs.writeFileSync(files.meta, `${JSON.stringify(meta, null, 2)}\n`, "utf8");

  console.log(`已保存检查点 "${name}" (${(stat.size / 1024 / 1024).toFixed(1)} MB) -> ${files.db}`);
  if (meta.novels.length > 0) {
    console.log("最近书籍状态：");
    for (const n of meta.novels) {
      console.log(`  - ${n.title} [${n.mode}] 已写 ${n.chaptersWritten}/${n.chaptersTotal} 章`);
    }
  }
}

function listCheckpoints() {
  if (!fs.existsSync(checkpointDir)) {
    console.log("当前没有已保存的检查点。");
    return;
  }
  const entries = fs.readdirSync(checkpointDir)
    .filter((file) => file.endsWith(".sqlite"))
    .sort();
  if (entries.length === 0) {
    console.log("当前没有已保存的检查点。");
    return;
  }
  console.log(`检查点目录：${checkpointDir}\n`);
  for (const file of entries) {
    const name = file.slice(0, -".sqlite".length);
    const files = checkpointFiles(name);
    const stat = fs.statSync(files.db);
    let meta = null;
    if (fs.existsSync(files.meta)) {
      try {
        meta = JSON.parse(fs.readFileSync(files.meta, "utf8"));
      } catch {
        meta = null;
      }
    }
    const latest = meta?.novels?.[0];
    const bookDesc = latest
      ? `${latest.title} [${latest.mode}] 已写 ${latest.chaptersWritten}/${latest.chaptersTotal} 章`
      : "无元数据";
    console.log(
      `- ${name} | ${(stat.size / 1024 / 1024).toFixed(1)} MB | ${meta?.createdAt || stat.mtime.toISOString()} | ${bookDesc}${meta?.note ? ` | 备注: ${meta.note}` : ""}`,
    );
  }
}

function restoreCheckpoint(name, confirmed) {
  assertValidName(name);
  const files = checkpointFiles(name);
  if (!fs.existsSync(files.db)) {
    throw new Error(`检查点不存在："${name}" (${files.db})`);
  }
  if (!confirmed) {
    throw new Error(
      `恢复操作会覆盖当前数据库 ${dbPath}（恢复前会自动备份当前库）。确认恢复请追加 --yes 参数：\n  pnpm --filter @ai-novel/server run db:checkpoint -- restore ${name} --yes`,
    );
  }

  // Verify checkpoint before touching live DB
  const srcCheck = inspectDatabaseSummary(files.db);
  if (!srcCheck.integrityOk) {
    throw new Error(`检查点文件校验失败，拒绝恢复：${files.db}`);
  }

  // Create automatic safety backup of current DB (using a valid checkpoint name so it can be listed, restored, or deleted)
  fs.mkdirSync(checkpointDir, { recursive: true });
  const backupShortName = `auto-pre-restore-${new Date().toISOString().replace(/[:.]/g, "-")}`;
  const backupFiles = checkpointFiles(backupShortName);
  const backupPath = backupFiles.db;
  if (fs.existsSync(dbPath)) {
    const liveDb = new DatabaseSync(dbPath);
    try {
      liveDb.exec(`VACUUM INTO '${backupPath.replace(/'/g, "''")}'`);
    } finally {
      liveDb.close();
    }
    const backupStat = fs.statSync(backupPath);
    if (backupStat.size <= 0) {
      throw new Error(`恢复前自动备份失败：${backupPath}`);
    }
    const backupSummary = inspectDatabaseSummary(backupPath);
    fs.writeFileSync(
      backupFiles.meta,
      `${JSON.stringify({
        name: backupShortName,
        note: `恢复 "${name}" 前的自动备份`,
        createdAt: new Date().toISOString(),
        sizeBytes: backupStat.size,
        sourceDb: dbPath,
        novels: backupSummary.novels,
      }, null, 2)}\n`,
      "utf8",
    );
    console.log(`恢复前已自动备份当前库 "${backupShortName}" (${(backupStat.size / 1024 / 1024).toFixed(1)} MB) -> ${backupPath}`);
  }

  // Remove stale WAL/SHM sidecars if present before replacing the DB file
  for (const suffix of ["-wal", "-shm"]) {
    const sidecar = `${dbPath}${suffix}`;
    if (fs.existsSync(sidecar)) {
      try {
        fs.unlinkSync(sidecar);
      } catch (err) {
        console.warn(`提示：未能移除 ${path.basename(sidecar)}（若开发服务正占用连接，建议先停止 dev 服务再恢复）：${err.message}`);
      }
    }
  }

  fs.copyFileSync(files.db, dbPath);
  const restored = inspectDatabaseSummary(dbPath);
  if (!restored.integrityOk) {
    throw new Error(`恢复后数据库完整性校验失败，请从自动备份还原：${backupPath}`);
  }

  console.log(`已恢复检查点 "${name}" -> ${dbPath}`);
  if (restored.novels.length > 0) {
    console.log("恢复后最近书籍状态：");
    for (const n of restored.novels) {
      console.log(`  - ${n.title} [${n.mode}] 已写 ${n.chaptersWritten}/${n.chaptersTotal} 章`);
    }
  }
}

function deleteCheckpoint(name) {
  assertValidName(name);
  const files = checkpointFiles(name);
  if (!fs.existsSync(files.db) && !fs.existsSync(files.meta)) {
    throw new Error(`检查点不存在："${name}"`);
  }
  if (fs.existsSync(files.db)) fs.unlinkSync(files.db);
  if (fs.existsSync(files.meta)) fs.unlinkSync(files.meta);
  console.log(`已删除检查点 "${name}"。`);
}

function parseArgs(argv) {
  const args = argv.filter((arg) => arg !== "--");
  const command = args[0];
  const name = args[1];
  const confirmed = args.includes("--yes") || args.includes("-y");
  const noteIdx = args.indexOf("--note");
  const note = noteIdx >= 0 ? args[noteIdx + 1] || "" : "";
  return { command, name, confirmed, note };
}

function main() {
  const { command, name, confirmed, note } = parseArgs(process.argv.slice(2));
  if (!command || command === "help" || command === "--help" || command === "-h") {
    usage();
    return;
  }
  if (command === "save") {
    saveCheckpoint(name, note);
    return;
  }
  if (command === "list") {
    listCheckpoints();
    return;
  }
  if (command === "restore") {
    restoreCheckpoint(name, confirmed);
    return;
  }
  if (command === "delete") {
    deleteCheckpoint(name);
    return;
  }
  throw new Error(`未知子命令："${command}"。运行 --help 查看用法。`);
}

try {
  main();
} catch (error) {
  console.error(`[db:checkpoint] ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
