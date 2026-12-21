#!/usr/bin/env node
/**
 * Real packaged desktop launch smoke verification.
 * Launches the packaged Electron binary with an isolated AI_NOVEL_APP_DATA_DIR,
 * verifies server health, renderer readiness, app shell mount, main window show,
 * absence of preload/renderer fatal errors, and manuscript/preference retention
 * across restarts.
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { parseArgs } = require("node:util");

const repoRoot = path.resolve(__dirname, "..", "..");
const defaultDistDir = path.join(repoRoot, "desktop", "build", "dist");

const REQUIRED_STARTUP_MILESTONES = [
  "Desktop server is healthy",
  "renderer-ready:",
  "main-window-shown:",
  "app-shell-ready:",
];

const FATAL_LOG_MARKERS = [
  "Unable to load preload script",
  "[desktop.main.preload-error]",
  "[desktop.main.renderer-load-failed]",
  "[desktop.main.renderer-gone]",
  "[desktop.main.startup-recovery]",
  "[desktop.main.bootstrap]",
];

function detectDefaultPlatformKey(platform = process.platform, arch = process.arch) {
  if (platform === "win32") return "win-x64";
  if (platform === "darwin") return arch === "arm64" ? "mac-arm64" : "mac-x64";
  return "linux-x64";
}

function resolvePackagedExecutable(distDir, platformKey) {
  switch (platformKey) {
    case "win-x64":
      return path.join(distDir, "win-unpacked", "Biz Novel Studio.exe");
    case "mac-x64":
      return path.join(distDir, "mac", "Biz Novel Studio.app", "Contents", "MacOS", "Biz Novel Studio");
    case "mac-arm64":
      return path.join(distDir, "mac-arm64", "Biz Novel Studio.app", "Contents", "MacOS", "Biz Novel Studio");
    case "linux-x64": {
      const unpackedDir = path.join(distDir, "linux-unpacked");
      if (fs.existsSync(unpackedDir)) {
        for (const candidate of ["biz-novel-studio", "Biz Novel Studio"]) {
          const full = path.join(unpackedDir, candidate);
          if (fs.existsSync(full)) return full;
        }
      }
      return path.join(unpackedDir, "biz-novel-studio");
    }
    default:
      throw new Error(`Unsupported platform key for launch smoke: ${platformKey}`);
  }
}

function findFatalLogMarker(logText, stderrText = "") {
  const combined = `${logText}\n${stderrText}`;
  for (const marker of FATAL_LOG_MARKERS) {
    if (combined.includes(marker)) {
      return marker;
    }
  }
  return null;
}

function findMissingMilestones(logText) {
  return REQUIRED_STARTUP_MILESTONES.filter((marker) => !logText.includes(marker));
}

function extractHealthyServerUrl(logText) {
  const match = /Desktop server is healthy at (http:\/\/127\.0\.0\.1:\d+\/api\/health)/i.exec(logText);
  return match ? match[1] : null;
}

function spawnSyncIgnore(command, args) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: "ignore", windowsHide: true });
    child.once("error", () => resolve());
    child.once("exit", () => resolve());
  });
}

async function killProcessTree(pid, platform = process.platform) {
  if (!pid) return;
  if (platform === "win32") {
    await spawnSyncIgnore("taskkill", ["/PID", String(pid), "/T", "/F"]);
    return;
  }
  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    try { process.kill(pid, "SIGTERM"); } catch { /* Already exited. */ }
  }
  await new Promise((resolve) => setTimeout(resolve, 600));
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    try { process.kill(pid, "SIGKILL"); } catch { /* Already exited. */ }
  }
}

function buildLaunchArgs(platformKey, env = process.env) {
  const args = ["--enable-logging"];
  if (platformKey === "linux-x64" && env.CI === "true") {
    args.push("--no-sandbox", "--disable-gpu");
  }
  return args;
}

async function waitForHealthyLaunch({ executablePath, platformKey, dataDir, timeoutMs }) {
  const logPath = path.join(dataDir, "logs", "desktop-main.log");
  const args = buildLaunchArgs(platformKey, process.env);
  let stderrBuffer = "";
  let exited = false;
  let exitCode = null;

  const child = spawn(executablePath, args, {
    cwd: path.dirname(executablePath),
    detached: process.platform !== "win32",
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      AI_NOVEL_APP_DATA_DIR: dataDir,
      AI_NOVEL_DESKTOP_DISABLE_UPDATER: "true",
      AI_NOVEL_STARTUP_TIMEOUT_MS: String(Math.max(timeoutMs, 30_000)),
    },
  });

  child.stderr?.on("data", (chunk) => {
    stderrBuffer += chunk.toString("utf8");
    if (stderrBuffer.length > 32_768) {
      stderrBuffer = stderrBuffer.slice(-32_768);
    }
  });
  child.once("exit", (code) => {
    exited = true;
    exitCode = code;
  });

  try {
    await new Promise((resolve, reject) => {
      child.once("spawn", resolve);
      child.once("error", reject);
    });

    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const logText = fs.existsSync(logPath) ? fs.readFileSync(logPath, "utf8") : "";
      const fatal = findFatalLogMarker(logText, stderrBuffer);
      if (fatal) {
        throw new Error(
          `Detected fatal desktop startup marker "${fatal}".\n--- desktop-main.log ---\n${logText.slice(-4000)}\n--- stderr ---\n${stderrBuffer.slice(-2000)}`,
        );
      }

      const missing = findMissingMilestones(logText);
      if (missing.length === 0) {
        const healthUrl = extractHealthyServerUrl(logText);
        if (!healthUrl) {
          throw new Error(`Healthy startup milestones found, but could not parse health URL from ${logPath}.`);
        }
        const response = await fetch(healthUrl, { signal: AbortSignal.timeout(5_000) });
        if (!response.ok) {
          throw new Error(`Desktop server health check at ${healthUrl} returned HTTP ${response.status}.`);
        }
        return { logPath, healthUrl, logText };
      }

      if (exited) {
        throw new Error(
          `Packaged desktop app exited prematurely (code=${exitCode}) before reaching milestones: ${missing.join(", ")}.\n--- desktop-main.log ---\n${logText.slice(-4000)}\n--- stderr ---\n${stderrBuffer.slice(-2000)}`,
        );
      }

      await new Promise((resolve) => setTimeout(resolve, 400));
    }

    const finalLog = fs.existsSync(logPath) ? fs.readFileSync(logPath, "utf8") : "(log file not created)";
    const missing = findMissingMilestones(finalLog);
    throw new Error(
      `Timed out after ${timeoutMs}ms waiting for startup milestones: ${missing.join(", ")}.\n--- desktop-main.log ---\n${finalLog.slice(-4000)}\n--- stderr ---\n${stderrBuffer.slice(-2000)}`,
    );
  } finally {
    await killProcessTree(child.pid, process.platform);
  }
}

function loadBetterSqlite3() {
  const desktopNodeModules = path.join(repoRoot, "desktop");
  const resolved = require.resolve("better-sqlite3", { paths: [desktopNodeModules, repoRoot] });
  return require(resolved);
}

function seedManuscriptSentinel(dataDir) {
  const dbPath = path.join(dataDir, "data", "dev.db");
  if (!fs.existsSync(dbPath)) {
    throw new Error(`Expected initialized desktop SQLite database at ${dbPath}`);
  }
  const BetterSqlite3 = loadBetterSqlite3();
  const db = new BetterSqlite3(dbPath);
  const sentinelId = "launch-smoke-sentinel-novel";
  const sentinelTitle = "Launch Smoke Sentinel Novel";
  try {
    const columns = db.prepare("PRAGMA table_info('Novel')").all();
    const columnNames = new Set(columns.map((col) => col.name));
    if (!columnNames.has("id") || !columnNames.has("title")) {
      throw new Error("Desktop SQLite database is missing expected Novel table schema.");
    }
    const now = new Date().toISOString();
    const insertCols = ["id", "title"];
    const insertVals = [sentinelId, sentinelTitle];
    if (columnNames.has("createdAt")) { insertCols.push("createdAt"); insertVals.push(now); }
    if (columnNames.has("updatedAt")) { insertCols.push("updatedAt"); insertVals.push(now); }
    const placeholders = insertCols.map(() => "?").join(", ");
    db.prepare(`INSERT OR REPLACE INTO "Novel" (${insertCols.map((c) => `"${c}"`).join(", ")}) VALUES (${placeholders})`).run(...insertVals);
  } finally {
    db.close();
  }

  const localePrefPath = path.join(dataDir, "ui-locale.json");
  fs.writeFileSync(localePrefPath, `${JSON.stringify({ uiLocale: "zh-CN", uiFontSize: "large" })}\n`, "utf8");
  return { dbPath, sentinelId, sentinelTitle, localePrefPath };
}

function verifyManuscriptSentinel(dataDir, sentinel) {
  const BetterSqlite3 = loadBetterSqlite3();
  const db = new BetterSqlite3(sentinel.dbPath, { readonly: true, fileMustExist: true });
  try {
    const row = db.prepare('SELECT id, title FROM "Novel" WHERE id = ?').get(sentinel.sentinelId);
    if (!row || row.title !== sentinel.sentinelTitle) {
      throw new Error(`Manuscript sentinel was lost or altered after relaunch: ${JSON.stringify(row)}`);
    }
  } finally {
    db.close();
  }
  const savedPref = JSON.parse(fs.readFileSync(sentinel.localePrefPath, "utf8"));
  if (savedPref.uiLocale !== "zh-CN" || savedPref.uiFontSize !== "large") {
    throw new Error(`User display preference was lost after relaunch: ${JSON.stringify(savedPref)}`);
  }
}

function parseCli(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      platform: { type: "string", default: detectDefaultPlatformKey() },
      dist: { type: "string", default: defaultDistDir },
      "timeout-ms": { type: "string", default: "90000" },
      "skip-upgrade-fixture": { type: "boolean", default: false },
    },
    strict: true,
  });
  const timeoutMs = Number(values["timeout-ms"]);
  if (!Number.isFinite(timeoutMs) || timeoutMs < 5_000) {
    throw new Error(`Invalid --timeout-ms value: ${values["timeout-ms"]}`);
  }
  return {
    platformKey: values.platform,
    distDir: path.resolve(repoRoot, values.dist),
    timeoutMs,
    skipUpgradeFixture: values["skip-upgrade-fixture"] === true,
  };
}

async function main() {
  const options = parseCli(process.argv.slice(2));
  const executablePath = resolvePackagedExecutable(options.distDir, options.platformKey);
  if (!fs.existsSync(executablePath)) {
    throw new Error(`Packaged desktop executable not found for ${options.platformKey}: ${executablePath}`);
  }

  const smokeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "anw-launch-smoke-"));
  const dataDir = path.join(smokeRoot, "data");
  fs.mkdirSync(dataDir, { recursive: true });

  try {
    console.log(`[verify:desktop:launch] launching ${executablePath} (${options.platformKey})...`);
    const first = await waitForHealthyLaunch({
      executablePath,
      platformKey: options.platformKey,
      dataDir,
      timeoutMs: options.timeoutMs,
    });
    console.log(`[verify:desktop:launch] clean first-launch passed (${first.healthUrl}).`);

    if (!options.skipUpgradeFixture) {
      const sentinel = seedManuscriptSentinel(dataDir);
      // Clear log so the second launch must independently reach every milestone.
      fs.rmSync(first.logPath, { force: true });
      const second = await waitForHealthyLaunch({
        executablePath,
        platformKey: options.platformKey,
        dataDir,
        timeoutMs: options.timeoutMs,
      });
      verifyManuscriptSentinel(dataDir, sentinel);
      console.log(`[verify:desktop:launch] relaunch + manuscript/preference retention passed (${second.healthUrl}).`);
    }
  } finally {
    fs.rmSync(smokeRoot, { recursive: true, force: true });
  }
}

module.exports = {
  REQUIRED_STARTUP_MILESTONES,
  FATAL_LOG_MARKERS,
  detectDefaultPlatformKey,
  resolvePackagedExecutable,
  findFatalLogMarker,
  findMissingMilestones,
  extractHealthyServerUrl,
  buildLaunchArgs,
  parseCli,
  seedManuscriptSentinel,
  verifyManuscriptSentinel,
};

if (require.main === module) {
  main().catch((error) => {
    console.error("[verify:desktop:launch] failed.", error);
    process.exit(1);
  });
}
