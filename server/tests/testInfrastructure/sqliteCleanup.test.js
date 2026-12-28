const assert = require("node:assert/strict");
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const server = path.resolve(__dirname, "../..");
const preload = path.join(server, "scripts/testing/sqlite-preload.cjs");
const helper = path.join(__dirname, "tempSqliteDatabase.cjs");

function sandbox(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sqlite-cleanup-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const env = { ...process.env, TMPDIR: dir, TEMP: dir, TMP: dir };
  for (const key of ["NODE_TEST_CONTEXT", "ANW_TEST_KEEP_TEMP_DB", "ANW_TEST_SQLITE_PARENT_DIR", "ANW_TEST_SKIP_SQLITE_PRELOAD"]) {
    delete env[key];
  }
  return { dir, env };
}

function run(env, args) {
  const result = spawnSync(process.execPath, args, { cwd: server, env, encoding: "utf8", timeout: 30000 });
  assert.ifError(result.error);
  return result;
}

test("sqlite cleanup: standalone preload preserves failure status but removes the private DB and keeps template", t => {
  const { dir, env } = sandbox(t);
  const result = run(env, ["-r", preload, "-e", "process.exitCode = 7"]);
  assert.equal(result.status, 7, result.stderr);
  assert.match(result.stdout, /anw-suite-sqlite-.*tests\.sqlite/);
  assert.deepEqual(fs.readdirSync(dir).filter(name => name.startsWith("anw-suite-sqlite-")), []);
  assert.ok(fs.readdirSync(path.join(dir, "ai-novel-test-sqlite-cache")).some(name => name.endsWith(".db")));
});

test("sqlite cleanup: KEEP preserves a preload fixture under the requested parent", t => {
  const { dir, env } = sandbox(t);
  const parent = fs.mkdtempSync(path.join(dir, "anw-suite-run-"));
  const result = run({ ...env, ANW_TEST_SQLITE_PARENT_DIR: parent, ANW_TEST_KEEP_TEMP_DB: "1" }, ["-r", preload, "-e", ""]);
  assert.equal(result.status, 0, result.stderr);
  const children = fs.readdirSync(parent);
  assert.equal(children.length, 1);
  assert.ok(fs.existsSync(path.join(parent, children[0], "tests.sqlite")));
});

test("sqlite cleanup: a direct fixture survives a synchronous child and disappears only on owner exit", t => {
  const { dir, env } = sandbox(t);
  const result = run(env, ["-e", `
    const fs = require("node:fs");
    const path = require("node:path");
    const root = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "direct-fixture-"));
    const url = require(${JSON.stringify(helper)}).initializeTemporarySqliteDatabase(root, "fixture.db", { autoCleanup: true });
    require("node:child_process").execFileSync(process.execPath, ["-e",
      'require("node:fs").statSync(process.env.DATABASE_URL.slice(5))'], { env: {...process.env, DATABASE_URL:url} });
    fs.statSync(path.join(root, "fixture.db"));
  `]);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(fs.readdirSync(dir).filter(name => name.startsWith("direct-fixture-")), []);
});

test("sqlite cleanup: shared cache, populated, nested and replaced directories are never removed", t => {
  const { dir, env } = sandbox(t);
  const cache = path.join(dir, "ai-novel-test-sqlite-cache");
  fs.mkdirSync(cache);
  const existing = fs.mkdtempSync(path.join(dir, "existing-"));
  fs.writeFileSync(path.join(existing, "author.txt"), "keep");
  const nested = fs.mkdtempSync(path.join(existing, "nested-"));
  const result = run(env, ["-e", `
    const fs = require("node:fs");
    const path = require("node:path");
    const init = require(${JSON.stringify(helper)}).initializeTemporarySqliteDatabase;
    for (const dir of ${JSON.stringify([cache, existing, nested])}) init(dir, "fixture.db", { autoCleanup: true });
    const root = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "replacement-"));
    init(root, "fixture.db", { autoCleanup: true });
    fs.renameSync(root, root + ".old");
    fs.mkdirSync(root);
    fs.writeFileSync(path.join(root, "sentinel"), "keep");
    process.stdout.write(root);
  `]);
  assert.equal(result.status, 0, result.stderr);
  for (const root of [cache, existing, nested]) assert.ok(fs.existsSync(path.join(root, "fixture.db")));
  assert.equal(fs.readFileSync(path.join(result.stdout, "sentinel"), "utf8"), "keep");
});

test("sqlite cleanup: runner removes the entire private tree after a file process crashes", t => {
  const { dir, env } = sandbox(t);
  const runner = path.join(dir, "scripts/run-tests.cjs");
  fs.mkdirSync(path.join(dir, "scripts/testing"), { recursive: true });
  fs.mkdirSync(path.join(dir, "tests"));
  fs.copyFileSync(path.join(server, "scripts/run-tests.cjs"), runner);
  fs.writeFileSync(path.join(dir, "scripts/testing/sqlite-preload.cjs"), `require(${JSON.stringify(preload)});`);
  const output = path.join(dir, "observed.json");
  fs.writeFileSync(path.join(dir, "tests/crash.test.js"), `
    require("node:fs").writeFileSync(${JSON.stringify(output)}, JSON.stringify({
      pid: process.pid, root: process.env.AI_NOVEL_APP_DATA_DIR, parent: process.env.ANW_TEST_SQLITE_PARENT_DIR,
    }));
    process.kill(process.pid, "SIGKILL");
  `);
  const result = run(env, [runner, "fast"]);
  assert.notEqual(result.status, 0);
  const observed = JSON.parse(fs.readFileSync(output, "utf8"));
  assert.match(path.basename(path.dirname(observed.root)), /^anw-suite-run-/);
  assert.equal(path.dirname(observed.root), observed.parent);
  assert.equal(fs.existsSync(observed.parent), false);
  assert.equal(fs.existsSync(observed.root), false);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  test("sqlite cleanup: standalone preload cleans on " + signal, { skip: process.platform === "win32" }, t => {
    const { dir, env } = sandbox(t);
    const result = run(env, ["-r", preload, "-e", `
      setTimeout(() => process.exit(42), 5000);
      process.kill(process.pid, "${signal}");
    `]);
    assert.equal(result.signal, signal);
    assert.deepEqual(fs.readdirSync(dir).filter(name => name.startsWith("anw-suite-sqlite-")), []);
  });
}

test("sqlite cleanup: the runner refuses to delete a replacement at its original path", t => {
  const { dir, env } = sandbox(t);
  const runner = path.join(dir, "scripts/run-tests.cjs");
  fs.mkdirSync(path.join(dir, "scripts/testing"), { recursive: true });
  fs.mkdirSync(path.join(dir, "tests"));
  fs.copyFileSync(path.join(server, "scripts/run-tests.cjs"), runner);
  fs.writeFileSync(path.join(dir, "scripts/testing/sqlite-preload.cjs"), "");
  fs.writeFileSync(path.join(dir, "tests/replace.test.js"), `
    const fs = require("node:fs");
    const parent = process.env.ANW_TEST_SQLITE_PARENT_DIR;
    fs.renameSync(parent, parent + ".old");
    fs.mkdirSync(parent);
    fs.writeFileSync(parent + "/sentinel", "keep");
  `);
  const result = run(env, [runner, "fast"]);
  const replacement = fs.readdirSync(dir).find(name => /^anw-suite-run-[a-z0-9]{6}$/i.test(name));
  assert.ok(replacement, "replacement must survive cleanup");
  assert.equal(fs.readFileSync(path.join(dir, replacement, "sentinel"), "utf8"), "keep");
  assert.notEqual(result.status, 0);
});

test("sqlite cleanup: a non-test acceptance caller keeps its directory and files on normal exit", t => {
  const { dir, env } = sandbox(t);
  const result = run(env, ["-e", `
    const fs = require("node:fs");
    const path = require("node:path");
    const directory = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "anw-i18n-browser-"));
    const url = require(${JSON.stringify(helper)}).initializeTemporarySqliteDatabase(directory, "fixture.db");
    fs.writeFileSync(path.join(directory, "session.json"), JSON.stringify({ url }));
    let closing = false;
    function close() {
      if (closing) return; closing = true;
      fs.writeFileSync(path.join(directory, "requests.json"), JSON.stringify([{ path: "/api/ping" }]));
    }
    process.on("SIGINT", close); process.on("SIGTERM", close);
    close();
    process.stdout.write(directory);
    process.exit(0);
  `]);
  assert.equal(result.status, 0, result.stderr);
  const directory = result.stdout.trim();
  assert.match(path.basename(directory), /^anw-i18n-browser-/);
  for (const name of ["fixture.db", "session.json", "requests.json"]) {
    assert.equal(fs.existsSync(path.join(directory, name)), true, name);
  }
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  test("sqlite cleanup: acceptance close handler keeps its directory on " + signal, { skip: process.platform === "win32" }, t => {
    const { dir, env } = sandbox(t);
    const result = run(env, ["-e", `
      const fs = require("node:fs");
      const path = require("node:path");
      const directory = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "anw-i18n-browser-"));
      const url = require(${JSON.stringify(helper)}).initializeTemporarySqliteDatabase(directory, "fixture.db", { autoCleanup: false });
      fs.writeFileSync(path.join(directory, "session.json"), JSON.stringify({ url }));
      let closing = false;
      function close() {
        if (closing) return; closing = true;
        try {
          fs.writeFileSync(path.join(directory, "requests.json"), JSON.stringify([{ path: "/api/ping" }]));
        } catch (error) {
          console.error("CLOSE_FAILED", error.code);
          process.exit(70);
        }
        process.exit(0);
      }
      process.on("SIGINT", close); process.on("SIGTERM", close);
      process.stdout.write(directory);
      setTimeout(() => process.exit(42), 5000);
      process.kill(process.pid, "${signal}");
    `]);
    assert.equal(result.signal, null, result.stderr);
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stderr, /CLOSE_FAILED|ENOENT/);
    const directory = result.stdout.trim();
    assert.match(path.basename(directory), /^anw-i18n-browser-/);
    for (const name of ["fixture.db", "session.json", "requests.json"]) {
      assert.equal(fs.existsSync(path.join(directory, name)), true, name);
    }
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(directory, "requests.json"), "utf8")), [{ path: "/api/ping" }]);
  });
}

for (const signal of ["SIGINT", "SIGTERM"]) {
  test("sqlite cleanup: runner forwards " + signal + " to its own child and removes the private tree", { skip: process.platform === "win32" }, async t => {
    const { dir, env } = sandbox(t);
    const runner = path.join(dir, "scripts/run-tests.cjs");
    fs.mkdirSync(path.join(dir, "scripts/testing"), { recursive: true });
    fs.mkdirSync(path.join(dir, "tests"));
    fs.copyFileSync(path.join(server, "scripts/run-tests.cjs"), runner);
    fs.writeFileSync(path.join(dir, "scripts/testing/sqlite-preload.cjs"), `require(${JSON.stringify(preload)});`);
    const output = path.join(dir, "observed.json");
    fs.writeFileSync(path.join(dir, "tests/hang.test.js"), `
      require("node:fs").writeFileSync(${JSON.stringify(output)}, JSON.stringify({
        pid: process.pid, root: process.env.AI_NOVEL_APP_DATA_DIR, parent: process.env.ANW_TEST_SQLITE_PARENT_DIR,
      }));
      setInterval(() => {}, 1000);
    `);
    const child = spawn(process.execPath, [runner, "fast"], { cwd: dir, env, stdio: ["ignore", "pipe", "pipe"] });
    let observed = null;
    t.after(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      if (observed) {
        try { process.kill(observed.pid, "SIGKILL"); } catch {}
      }
    });
    const deadline = Date.now() + 15000;
    while ((!fs.existsSync(output) || fs.statSync(output).size === 0) && Date.now() < deadline) {
      if (child.exitCode !== null || child.signalCode !== null) break;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.equal(fs.existsSync(output), true, "runner child test must start");
    observed = JSON.parse(fs.readFileSync(output, "utf8"));
    assert.match(path.basename(path.dirname(observed.root)), /^anw-suite-run-/);
    assert.equal(path.dirname(observed.root), observed.parent);
    child.kill(signal);
    const closed = await new Promise(resolve => {
      const timer = setTimeout(() => resolve({ timedOut: true }), 15000);
      child.once("close", (status, closeSignal) => { clearTimeout(timer); resolve({ status, signal: closeSignal, timedOut: false }); });
    });
    let alive = true;
    try { process.kill(observed.pid, 0); } catch (error) { alive = error.code !== "ESRCH"; }
    if (alive) { try { process.kill(observed.pid, "SIGKILL"); } catch {} }
    assert.equal(closed.timedOut, false, "runner must exit after forwarding the signal");
    assert.equal(closed.signal, signal);
    assert.equal(alive, false, "runner must terminate its own child process");
    assert.equal(fs.existsSync(observed.parent), false);
    assert.equal(fs.existsSync(observed.root), false);
  });
}
