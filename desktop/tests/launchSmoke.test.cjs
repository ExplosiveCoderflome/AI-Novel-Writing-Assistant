const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  buildLaunchArgs,
  cleanupSmokeRoot,
  detectDefaultPlatformKey,
  extractHealthyServerUrl,
  findFatalLogMarker,
  findMissingMilestones,
  resolvePackagedExecutable,
  seedManuscriptSentinel,
  verifyManuscriptSentinel,
} = require("../scripts/verify-desktop-launch.cjs");

test("launch smoke cleanup retries recursive temp directory removal", () => {
  let removedRoot;
  let removalOptions;

  cleanupSmokeRoot("/tmp/anw-launch-smoke-test", (smokeRoot, options) => {
    removedRoot = smokeRoot;
    removalOptions = options;
  });

  assert.equal(removedRoot, "/tmp/anw-launch-smoke-test");
  assert.equal(removalOptions.recursive, true);
  assert.equal(removalOptions.force, true);
  assert.ok(removalOptions.maxRetries >= 5);
  assert.ok(removalOptions.retryDelay > 0);
});

test("launch smoke resolves executables across Windows, macOS, and Linux", (t) => {
  const distDir = fs.mkdtempSync(path.join(os.tmpdir(), "anw-launch-paths-"));
  t.after(() => fs.rmSync(distDir, { recursive: true, force: true }));

  assert.equal(detectDefaultPlatformKey("win32", "x64"), "win-x64");
  assert.equal(detectDefaultPlatformKey("darwin", "arm64"), "mac-arm64");
  assert.equal(detectDefaultPlatformKey("darwin", "x64"), "mac-x64");
  assert.equal(detectDefaultPlatformKey("linux", "x64"), "linux-x64");

  assert.equal(
    resolvePackagedExecutable(distDir, "win-x64"),
    path.join(distDir, "win-unpacked", "Biz Novel Studio.exe"),
  );
  assert.equal(
    resolvePackagedExecutable(distDir, "mac-arm64"),
    path.join(distDir, "mac-arm64", "Biz Novel Studio.app", "Contents", "MacOS", "Biz Novel Studio"),
  );
  assert.equal(
    resolvePackagedExecutable(distDir, "mac-x64"),
    path.join(distDir, "mac", "Biz Novel Studio.app", "Contents", "MacOS", "Biz Novel Studio"),
  );
  assert.equal(
    resolvePackagedExecutable(distDir, "linux-x64"),
    path.join(distDir, "linux-unpacked", "biz-novel-studio"),
  );
  assert.deepEqual(buildLaunchArgs("linux-x64", { CI: "true" }), ["--enable-logging"]);
  assert.deepEqual(buildLaunchArgs("win-x64", { CI: "true" }), ["--enable-logging"]);
});

test("launch smoke detects preload/recovery failures and enforces all four startup milestones", () => {
  const healthyLog = [
    "[desktop.server.process] Desktop server is healthy at http://127.0.0.1:43123/api/health.",
    "[desktop.bootstrap.stage] server-healthy: Desktop server is healthy on 127.0.0.1:43123.",
    "[desktop.bootstrap.stage] renderer-ready: Renderer bootstrap shell is ready.",
    "[desktop.bootstrap.stage] main-window-shown: 主窗口已经显示。",
    "[desktop.bootstrap.stage] app-shell-ready: Renderer application shell is ready.",
  ].join("\n");

  assert.equal(findFatalLogMarker(healthyLog), null);
  assert.deepEqual(findMissingMilestones(healthyLog), []);
  assert.equal(extractHealthyServerUrl(healthyLog), "http://127.0.0.1:43123/api/health");

  // v0.9.5 regression: server healthy, but preload failed so renderer never became ready.
  const brokenLog = "[desktop.server.process] Desktop server is healthy at http://127.0.0.1:43123/api/health.\n";
  assert.equal(
    findFatalLogMarker(brokenLog, "Unable to load preload script: app.asar/dist/preload.js"),
    "Unable to load preload script",
  );
  assert.equal(
    findFatalLogMarker("[desktop.main.preload-error] module not found"),
    "[desktop.main.preload-error]",
  );
  assert.equal(
    findFatalLogMarker("[desktop.main.startup-recovery] Opening native recovery window"),
    "[desktop.main.startup-recovery]",
  );
  assert.deepEqual(findMissingMilestones(brokenLog), [
    "renderer-ready:",
    "main-window-shown:",
    "app-shell-ready:",
  ]);
});

test("launch smoke sentinel seeds and verifies existing manuscript and user preference retention", (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "anw-launch-sentinel-"));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const dbDir = path.join(dataDir, "data");
  fs.mkdirSync(dbDir, { recursive: true });
  const dbPath = path.join(dbDir, "dev.db");

  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(dbPath);
  db.exec('CREATE TABLE "Novel" ("id" TEXT PRIMARY KEY, "title" TEXT NOT NULL, "createdAt" TEXT, "updatedAt" TEXT);');
  db.exec(`CREATE TABLE Chapter (id TEXT PRIMARY KEY, novelId TEXT, title TEXT, "order" INTEGER, content TEXT, createdAt TEXT, updatedAt TEXT);
    CREATE TABLE Character (id TEXT PRIMARY KEY, novelId TEXT, name TEXT, role TEXT, createdAt TEXT, updatedAt TEXT);`);
  db.close();

  const sentinel = seedManuscriptSentinel(dataDir);
  verifyManuscriptSentinel(dataDir, sentinel);

  assert.match(sentinel.content, /回信/);
  verifyManuscriptSentinel(dataDir, sentinel);
  const tampered = new DatabaseSync(dbPath);
  tampered.prepare('UPDATE Chapter SET content = NULL WHERE novelId = ?').run(sentinel.sentinelId);
  tampered.close();
  assert.throws(() => verifyManuscriptSentinel(dataDir, sentinel), /Manuscript sentinel was lost/);
});
