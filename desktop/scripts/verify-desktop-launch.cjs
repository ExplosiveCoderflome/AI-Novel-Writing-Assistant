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
  "[desktop.main.startup-recovery-fallback]",
  "[desktop.main.startup-timeout]",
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
    case "linux-x64":
      return path.join(distDir, "linux-unpacked", "biz-novel-studio");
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

function buildLaunchArgs() {
  return ["--enable-logging"];
}

async function waitForHealthyLaunch({ executablePath, dataDir, timeoutMs, legacy = false, recovery = false }) {
  const logPath = path.join(dataDir, "logs", "desktop-main.log");
  const args = buildLaunchArgs();
  if (recovery) args.push("--startup-recovery");
  const env = { ...process.env, AI_NOVEL_APP_DATA_DIR: dataDir, AI_NOVEL_DESKTOP_DISABLE_UPDATER: "true" };
  delete env.AI_NOVEL_STARTUP_TIMEOUT_MS;
  delete env.NODE_OPTIONS;
  const missingSignals = text => recovery
    ? ["[desktop.recovery.ready] Recovery window visible (manual)."].filter(key => !text.includes(key))
    : findMissingMilestones(text).filter(key => !legacy || key !== "app-shell-ready:");
  let stderrBuffer = "";
  let exited = false;
  let exitCode = null;

  const child = spawn(executablePath, args, {
    cwd: path.dirname(executablePath),
    detached: process.platform !== "win32",
    // SW_HIDE can suppress the first ShowWindow call (the recovery window has no splash).
    windowsHide: false,
    stdio: ["ignore", "ignore", "pipe"],
    env,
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

      const missing = missingSignals(logText);
      if (recovery && (logText.includes("server-starting:") || fs.existsSync(path.join(dataDir, "data", "dev.db")))) {
        throw new Error("Recovery mode must not start the server or initialize the writing database");
      }
      if (missing.length === 0 && !exited) {
        if (recovery) return { logPath, logText };
        const healthUrl = extractHealthyServerUrl(logText);
        if (!healthUrl) {
          throw new Error(`Healthy startup milestones found, but could not parse health URL from ${logPath}.`);
        }
        const response = await fetch(healthUrl, { signal: AbortSignal.timeout(5_000) });
        if (!response.ok) {
          throw new Error(`Desktop server health check at ${healthUrl} returned HTTP ${response.status}.`);
        }
        if (exited) throw new Error(`Desktop app exited during health check (${exitCode}).`);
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
    const missing = missingSignals(finalLog);
    throw new Error(
      `Timed out after ${timeoutMs}ms waiting for startup milestones: ${missing.join(", ")}.\n--- desktop-main.log ---\n${finalLog.slice(-4000)}\n--- stderr ---\n${stderrBuffer.slice(-2000)}`,
    );
  } finally {
    if (!exited) await killProcessTree(child.pid, process.platform);
  }
}

const { DatabaseSync } = require("node:sqlite");

function seedManuscriptSentinel(dataDir) {
  const dbPath = path.join(dataDir, "data", "dev.db");
  if (!fs.existsSync(dbPath)) throw new Error(`Expected initialized desktop SQLite database at ${dbPath}`);
  const db = new DatabaseSync(dbPath);
  const sentinelId = "launch-smoke-sentinel-novel";
  const sentinelTitle = "Launch Smoke Sentinel Novel";
  const content = "第一章\n阿岚打开了旧信。";
  const now = new Date().toISOString();
  try {
    db.exec("BEGIN");
    db.prepare('INSERT INTO Novel (id,title,createdAt,updatedAt) VALUES (?,?,?,?)').run(sentinelId, sentinelTitle, now, now);
    db.prepare('INSERT INTO Chapter (id,novelId,title,"order",content,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?)')
      .run("chapter-1", sentinelId, "旧信", 1, content, now, now);
    db.prepare('INSERT INTO Character (id,novelId,name,role,createdAt,updatedAt) VALUES (?,?,?,?,?,?)')
      .run("character-1", sentinelId, "阿岚", "主角", now, now);
    db.exec("COMMIT");
  } finally {
    db.close();
  }
  const localePrefPath = path.join(dataDir, "ui-locale.json");
  fs.writeFileSync(localePrefPath, JSON.stringify({ uiLocale: "en", uiFontSize: "large" }));
  return { dbPath, sentinelId, sentinelTitle, content, localePrefPath };
}

function verifyManuscriptSentinel(dataDir, sentinel) {
  const dbPath = path.join(dataDir, "data", "dev.db");
  if (!fs.existsSync(dbPath) || dbPath !== sentinel.dbPath) throw new Error("Missing test database");
  const db = new DatabaseSync(dbPath);
  try {
    const row = db.prepare(`SELECT n.title, c.title AS chapter, c.content, p.name, p.role FROM Novel n
      JOIN Chapter c ON c.novelId=n.id JOIN Character p ON p.novelId=n.id
      WHERE n.id=? AND c.id='chapter-1' AND c."order"=1 AND p.id='character-1'`).get(sentinel.sentinelId);
    if (row?.title !== sentinel.sentinelTitle || row.chapter !== "旧信" || row.content !== sentinel.content
        || row.name !== "阿岚" || row.role !== "主角") {
      throw new Error(`Manuscript sentinel was lost or altered after relaunch: ${JSON.stringify(row)}`);
    }
    const next = sentinel.content + "\n她接着写下回信。";
    db.prepare("UPDATE Chapter SET content=? WHERE id='chapter-1'").run(next);
    if (db.prepare("SELECT content FROM Chapter WHERE id='chapter-1'").get()?.content !== next) {
      throw new Error("Cannot continue editing after upgrade");
    }
    sentinel.content = next;
  } finally {
    db.close();
  }
  const savedPref = JSON.parse(fs.readFileSync(sentinel.localePrefPath, "utf8"));
  if (savedPref.uiLocale !== "en" || savedPref.uiFontSize !== "large") {
    throw new Error(`User display preference was lost after relaunch: ${JSON.stringify(savedPref)}`);
  }
}

function cleanupSmokeRoot(smokeRoot, rmSync = fs.rmSync) {
  rmSync(smokeRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

function parseCli(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      platform: { type: "string", default: detectDefaultPlatformKey() },
      dist: { type: "string", default: defaultDistDir },
      "timeout-ms": { type: "string" },
      "skip-upgrade-fixture": { type: "boolean", default: false },
    },
    strict: true,
  });
  // Rosetta may translate Electron for over a minute before the app gets control.
  // This host deadline does not change either production startup timeout.
  const translated = process.arch === "arm64" && values.platform === "mac-x64";
  const timeoutMs = Number(values["timeout-ms"] ?? (translated ? 240_000 : 90_000));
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
    const recoveryDir = path.join(smokeRoot, "recovery");
    fs.mkdirSync(recoveryDir);
    await waitForHealthyLaunch({ executablePath, dataDir: recoveryDir, timeoutMs: options.timeoutMs, recovery: true });
    console.log("[verify:desktop:launch] isolated recovery window visible and bridge ready without starting the server.");
  } finally {
    cleanupSmokeRoot(smokeRoot);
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
  waitForHealthyLaunch,
  seedManuscriptSentinel,
  verifyManuscriptSentinel,
  cleanupSmokeRoot,
};

if (require.main === module) {
  main().catch((error) => {
    console.error("[verify:desktop:launch] failed.", error);
    process.exit(1);
  });
}
