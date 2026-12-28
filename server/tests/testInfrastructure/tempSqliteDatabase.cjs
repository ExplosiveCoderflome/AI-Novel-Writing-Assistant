const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const serverRoot = path.resolve(__dirname, "../..");
const cacheRoot = path.join(os.tmpdir(), "ai-novel-test-sqlite-cache");
const sleepArray = new Int32Array(new SharedArrayBuffer(4));
const lockTimeoutMs = 120_000;

const temporaryRoots = new Map();

function cleanupTemporaryDatabases() {
  for (const [root, original] of temporaryRoots) {
    try {
      const current = fs.lstatSync(root);
      if (current.isDirectory() && current.dev === original.dev && current.ino === original.ino
        && current.birthtimeMs === original.birthtimeMs) {
        fs.rmSync(root, { recursive: true, force: true, maxRetries: 2 });
      }
    } catch (error) {
      // Cleanup must not obscure the original test result. The runner retries its own tree.
      if (error.code !== "ENOENT") console.warn("[test-sqlite] fixture cleanup failed", root, error.code);
    }
  }
  temporaryRoots.clear();
}

function registerTemporaryDatabase(root) {
  if (process.env.ANW_TEST_KEEP_TEMP_DB === "1" || temporaryRoots.has(root)) return;
  const parent = path.dirname(root);
  const runDir = process.env.ANW_TEST_SQLITE_PARENT_DIR;
  if (parent !== path.resolve(os.tmpdir()) && (!runDir || parent !== path.resolve(runDir))) return;
  // Only adopt fresh mkdtemp fixtures. Never infer ownership from an inherited URL,
  // an arbitrary populated directory, or a symlink into a different tree.
  const stat = fs.lstatSync(root);
  if (!stat.isDirectory() || !/-[A-Za-z0-9]{6}$/.test(path.basename(root))
    || root === path.resolve(cacheRoot) || root === path.resolve(os.homedir())
    || root === path.resolve(process.cwd()) || root === path.resolve(serverRoot)
    || (stat.birthtimeMs > 0 && stat.birthtimeMs < performance.timeOrigin - 1)) return;
  if (fs.readdirSync(root).some(name => name !== "fixture.env" || fs.lstatSync(path.join(root, name)).size !== 0)) return;

  temporaryRoots.set(root, stat);
  if (temporaryRoots.size !== 1) return;
  process.once("exit", cleanupTemporaryDatabases);
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.once(signal, () => {
      cleanupTemporaryDatabases();
      // Preserve the default termination signal if no other shutdown handler owns it.
      if (!process.listenerCount(signal)) process.kill(process.pid, signal);
    });
  }
}

function sleepSync(ms) {
  Atomics.wait(sleepArray, 0, 0, ms);
}

function hasNonEmptyFile(filePath) {
  try {
    return fs.statSync(filePath).size > 0;
  } catch {
    return false;
  }
}

function publishAtomic(sourcePath, targetPath) {
  try {
    fs.renameSync(sourcePath, targetPath);
  } catch (error) {
    if (!hasNonEmptyFile(targetPath)) throw error;
  }
}

function ensureCachedFile(cacheKey, buildToTempPath) {
  fs.mkdirSync(cacheRoot, { recursive: true });
  const targetPath = path.join(cacheRoot, cacheKey);
  if (hasNonEmptyFile(targetPath)) return targetPath;

  const lockPath = `${targetPath}.lock`;
  const deadline = Date.now() + lockTimeoutMs;

  while (Date.now() < deadline) {
    if (hasNonEmptyFile(targetPath)) return targetPath;

    let lockFd = null;
    try {
      lockFd = fs.openSync(lockPath, "wx");
    } catch (error) {
      if (error && error.code === "EEXIST") {
        try {
          const stat = fs.statSync(lockPath);
          if (Date.now() - stat.mtimeMs > lockTimeoutMs) {
            fs.rmSync(lockPath, { force: true });
            continue;
          }
        } catch {
          continue;
        }
        sleepSync(50);
        continue;
      }
      throw error;
    }

    const buildDir = fs.mkdtempSync(path.join(cacheRoot, "build-"));
    try {
      if (!hasNonEmptyFile(targetPath)) {
        const tempFilePath = path.join(buildDir, cacheKey);
        buildToTempPath(buildDir, tempFilePath);
        publishAtomic(tempFilePath, targetPath);
      }
      return targetPath;
    } finally {
      try { fs.closeSync(lockFd); } catch { /* ignore */ }
      fs.rmSync(lockPath, { force: true });
      fs.rmSync(buildDir, { recursive: true, force: true });
    }
  }

  return null;
}

function computeRuntimeMigrationsFingerprint() {
  const migrationsDir = path.join(serverRoot, "src/prisma/migrations");
  const runnerPath = path.join(serverRoot, "dist/db/runtimeMigrations.js");
  if (!fs.existsSync(migrationsDir) || !fs.existsSync(runnerPath)) return null;

  const hash = crypto.createHash("sha256");
  hash.update("v1\0");
  hash.update(fs.readFileSync(runnerPath));

  const entries = fs.readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort((left, right) => left.localeCompare(right));

  for (const name of entries) {
    const sqlPath = path.join(migrationsDir, name, "migration.sql");
    if (!fs.existsSync(sqlPath)) continue;
    hash.update(`\0${name}\0`);
    hash.update(fs.readFileSync(sqlPath));
  }
  return hash.digest("hex").slice(0, 16);
}

function runRuntimeMigrations(appDataDir, databasePath) {
  const databaseUrl = `file:${databasePath.replace(/\\/g, "/")}`;
  execFileSync(process.execPath, ["-e", "require('./dist/db/runtimeMigrations').ensureRuntimeDatabaseReady()"], {
    cwd: serverRoot,
    env: { ...process.env, NODE_ENV: "test", DATABASE_URL: databaseUrl,
      AI_NOVEL_RUNTIME: "desktop", AI_NOVEL_APP_DATA_DIR: appDataDir },
    stdio: ["ignore", "ignore", "pipe"],
  });
}

function initializeTemporarySqliteDatabase(tempDir, filename, options = {}) {
  const root = path.resolve(tempDir);
  const databasePath = path.resolve(root, filename);
  const relative = path.relative(root, databasePath);
  if (!fs.statSync(root).isDirectory() || relative.startsWith("..") || path.isAbsolute(relative)
    || fs.existsSync(databasePath)) throw new Error("Expected a new database inside a temporary fixture directory");

  // Non-test callers own their directories; only explicit test fixtures opt in to cleanup.
  if (options.autoCleanup === true) registerTemporaryDatabase(root);
  const fingerprint = computeRuntimeMigrationsFingerprint();
  const templatePath = fingerprint
    ? ensureCachedFile(`runtime-${fingerprint}.db`, (buildDir, tempFilePath) => {
      runRuntimeMigrations(buildDir, tempFilePath);
    })
    : null;

  if (templatePath) {
    fs.copyFileSync(templatePath, databasePath);
  } else {
    runRuntimeMigrations(root, databasePath);
  }
  return `file:${databasePath.replace(/\\/g, "/")}`;
}

module.exports = { initializeTemporarySqliteDatabase, ensureCachedFile };
