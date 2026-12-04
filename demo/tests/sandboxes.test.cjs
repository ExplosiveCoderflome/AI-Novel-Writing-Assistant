"use strict";

const assert = require("node:assert/strict");
const { test, before } = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");
const { buildTemplate, verifyTemplate } = require("../src/build/template.cjs");
const { SandboxManager } = require("../src/sandboxes/index.cjs");
const { childEnvironment, createChildStderrForwarder, redactChildLog } = require("../src/sandboxes/runtime.cjs");
const { hasDurableWork } = require("../src/sandboxes/activity.cjs");

const rootDir = path.resolve(__dirname, "../..");
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "ai-novel-sandbox-test-"));
const paths = {
  rootDir, templatePath: path.join(scratch, "template.sqlite"), templateManifestPath: path.join(scratch, "template.json"),
};
let template;
const stubDirectory = path.join(scratch, "test-server");
const serverEntry = path.join(stubDirectory, "app.cjs");

before(() => {
  template = buildTemplate({ ...paths, appCommit: "a".repeat(40) });
  fs.mkdirSync(path.join(stubDirectory, "db"), { recursive: true });
  fs.mkdirSync(path.join(stubDirectory, "platform", "deployment"), { recursive: true });
  fs.writeFileSync(path.join(stubDirectory, "db", "prisma.js"), "exports.prisma = { $disconnect: async () => {} };");
  fs.writeFileSync(path.join(stubDirectory, "platform", "deployment", "demo.js"),
    "exports.isDemoSandboxBusy = () => require('node:fs').existsSync('in-flight');");
  fs.writeFileSync(serverEntry, [
    "const http = require('node:http');",
    "exports.startServer = async options => {",
    " const server = http.createServer((req, res) => {",
    "   res.end(JSON.stringify({pid:process.pid,db:process.env.DATABASE_URL,cwd:process.cwd()}));",
    " });",
    " await new Promise(ok => server.listen(options.port, options.host, ok));",
    " return {server, close: () => new Promise(ok => server.close(ok))};",
    "};",
  ].join("\n"));
});
// Keep generated databases available for restore and inspection.

function fixture(t, extra = {}) {
  const dataDir = fs.mkdtempSync(path.join(scratch, "registry-"));
  const visitors = new Map();
  const config = {
    ...paths, dataDir, serverEntry, maxActiveRuntimes: 2, maxConcurrentProvisions: 2,
    minFreeBytes: 0, maxSandboxBytes: 64 * 1024 ** 2, maxStorageBytes: 1024 ** 3, idleMs: 600000,
    shutdownTimeoutMs: 3000,
    modelAccess: () => ({ key: "internal-test-key", model: "stub", profileBaseURL: "https://fixture.example/v1",
      contextWindow: 65536, baseURL: "http://127.0.0.1:1/internal/model/v1" }),
    ...extra,
  };
  const registry = { getVisitor: id => visitors.get(id) };
  const manager = new SandboxManager({ config, registry });
  t.after(() => manager.close());
  function visitor() {
    const id = randomUUID();
    const directory = path.join(dataDir, "sandboxes", id);
    const result = { id, directory, databasePath: path.join(directory, "workspace.db"),
      status: "provisioning", expiresAt: Date.now() + 100000, createdAt: Date.now() };
    visitors.set(id, result);
    return result;
  }
  async function ready() {
    const item = visitor();
    await manager.provision(item);
    item.status = "ready";
    return item;
  }
  return { config, registry, manager, visitor, ready };
}

function accessDatabase(filename, callback, readOnly = false) {
  const db = new DatabaseSync(filename, { readOnly });
  try { return callback(db); } finally { db.close(); }
}

test("template is created from clean schema, verified on reuse and contains no user data", t => {
  t.diagnostic("保留的沙盒测试数据：" + scratch);
  assert.deepEqual(buildTemplate(paths).manifest, template.manifest);
  accessDatabase(paths.templatePath, db => {
    for (const name of ["APIKey", "AppSetting", "NovelWorkflowTask", "LlmInvocationUsageRecord"]) {
      assert.equal(db.prepare('SELECT count(*) AS rows FROM "' + name + '"').get().rows, 0);
    }
    assert.equal(
      db.prepare("SELECT count(*) AS rows FROM \"Novel\" WHERE id NOT LIKE 'demo-sample-novel-%'").get().rows,
      0,
    );
    assert.equal(
      db.prepare("SELECT count(*) AS rows FROM \"Novel\" WHERE id LIKE 'demo-sample-novel-%'").get().rows,
      2,
    );
    for (const name of ["AntiAiRule", "StyleTemplate", "StyleProfile"]) {
      assert.ok(db.prepare('SELECT count(*) AS rows FROM "' + name + '"').get().rows > 0, name + " should be pre-seeded");
    }
  }, true);
  const staleManifest = path.join(scratch, "stale.json");
  fs.writeFileSync(staleManifest, JSON.stringify({ ...template.manifest, schemaHash: "other" }));
  assert.throws(() => verifyTemplate({ ...paths, templateManifestPath: staleManifest }), /不兼容/);
  assert.equal(hasDurableWork(paths.templatePath), false);
});

test("same-visitor creation converges, storage admission and runtime capacity read current policy", async t => {
  const { config, registry, manager, visitor, ready } = fixture(t);
  const first = visitor();
  await Promise.all([manager.provision(first), manager.provision(first)]);
  first.status = "ready";
  const second = await ready();
  assert.notEqual(fs.statSync(first.databasePath).ino, fs.statSync(second.databasePath).ino);
  config.maxSandboxBytes = 1;
  await assert.rejects(manager.provision(visitor()), { statusCode: 507 });
  config.maxActiveRuntimes = 1;
  const [a, b] = await Promise.all([manager.acquire(first), manager.acquire(first)]);
  try {
    assert.equal(a.port, b.port);
    assert.equal(a.accessToken, b.accessToken);
    await assert.rejects(manager.acquire(second), { statusCode: 503 });
    const info = await (await fetch("http://127.0.0.1:" + a.port)).json();
    assert.equal(info.cwd, first.directory);
    assert.equal(info.db, "file:" + first.databasePath);
    const restarted = new SandboxManager({ config, registry });
    try { await assert.rejects(restarted.acquire(first), { statusCode: 503 }); }
    finally { await restarted.close(); }
  } finally { a.release(); b.release(); }
});

test("idle eviction preserves a durable or in-flight task and restart reopens the same private DB", async t => {
  const { config, registry, manager, ready } = fixture(t);
  const first = await ready();
  const second = await ready();
  const lease = await manager.acquire(first);
  accessDatabase(first.databasePath, db => {
    db.prepare("INSERT INTO AppSetting(key,value,updatedAt) VALUES ('marker','only-first',0)").run();
    db.prepare("INSERT INTO MarketScanRun(id,status,requestedPlatformsJson,updatedAt) VALUES ('scan','queued','[]',0)").run();
  });
  assert.equal(accessDatabase(second.databasePath, db => db.prepare("SELECT count(*) n FROM AppSetting").get().n), 0);
  config.idleMs = 0;
  await manager.sweepIdle();
  assert.equal(manager.entries.size, 1);
  lease.release();
  await manager.sweepIdle();
  assert.equal(manager.entries.size, 1);
  accessDatabase(first.databasePath, db => db.exec("UPDATE MarketScanRun SET status='succeeded'"));
  const marker = path.join(first.directory, "in-flight");
  fs.writeFileSync(marker, "");
  await manager.sweepIdle();
  assert.equal(manager.entries.size, 1);
  fs.unlinkSync(marker);
  await manager.sweepIdle();
  assert.equal(manager.entries.size, 0);
  const restored = new SandboxManager({ config, registry });
  t.after(() => restored.close());
  assert.equal(restored.entries.size, 0);
  const again = await restored.acquire(first);
  try {
    assert.equal(accessDatabase(first.databasePath, db => db.prepare("SELECT value FROM AppSetting WHERE key='marker'").get().value), "only-first");
  } finally { again.release(); }
});

test("changing a visitor profile preserves active work and recycles children when switching to or from read-only access", async t => {
  const older = { baseURL: "https://first.example/v1", model: "first", contextWindow: 4096 };
  const newer = { baseURL: "https://second.example/v1", model: "second", contextWindow: 32768 };
  let profile = older;
  let proxyToken = "private-proxy";
  const modelAccess = () => {
    if (!profile) return null;
    return { key: proxyToken, baseURL: "http://127.0.0.1:2/internal/model/v1", model: profile.model,
      profileBaseURL: profile.baseURL, contextWindow: profile.contextWindow };
  };
  const { manager, ready, config } = fixture(t, { modelAccess });
  const visitor = await ready();
  const lease = await manager.acquire(visitor);
  await manager.beforeModelChange(visitor, { ...older }, older);
  assert.equal(manager.entries.size, 1);
  await assert.rejects(manager.beforeModelChange(visitor, newer, older), { code: "DEMO_MODEL_BUSY", statusCode: 409 });
  profile = null;
  await assert.rejects(manager.acquire(visitor), { code: "DEMO_MODEL_BUSY" });
  profile = older;
  lease.release();
  config.isModelBusy = () => true;
  await assert.rejects(manager.beforeModelChange(visitor, null, older), { statusCode: 409 });
  config.isModelBusy = () => false;
  const inflight = path.join(visitor.directory, "in-flight");
  fs.writeFileSync(inflight, "");
  await assert.rejects(manager.beforeModelChange(visitor, newer, older), { statusCode: 409 });
  fs.unlinkSync(inflight);
  const change = manager.beforeModelChange(visitor, newer, older);
  await assert.rejects(manager.acquire(visitor), { statusCode: 409 });
  await change;
  assert.equal(manager.entries.size, 0);
  profile = newer;
  const replacement = await manager.acquire(visitor);
  assert.notEqual(lease.accessToken, replacement.accessToken);
  proxyToken = "renewed-private-proxy";
  await assert.rejects(manager.acquire(visitor), { statusCode: 409 });
  replacement.release();
  const renewed = await manager.acquire(visitor);
  assert.notEqual(renewed.accessToken, replacement.accessToken);
  renewed.release();
  await manager.beforeModelChange(visitor, null, newer);
  profile = null;
  const reader = await manager.acquire(visitor);
  assert.equal(manager.entries.get(visitor.id).profile, null);
  assert.notEqual(reader.accessToken, renewed.accessToken);
  reader.release();
  // Saved work from an interrupted gateway belongs to the writable instance, not its reader.
  accessDatabase(visitor.databasePath, db => db.exec("INSERT INTO MarketScanRun(id,status,requestedPlatformsJson,updatedAt) VALUES ('prior','queued','[]',0)"));
  await manager.beforeModelChange(visitor, older, null);
  assert.equal(manager.entries.size, 0);
});

test("untrusted paths, obsolete databases, expired visitors and missing artifact fail before startup", async t => {
  const { manager, ready, visitor } = fixture(t);
  const valid = await ready();
  accessDatabase(valid.databasePath, db => db.exec("UPDATE _DemoTemplate SET schemaHash='stale'"));
  await assert.rejects(manager.acquire(valid), /不兼容/);
  const bad = visitor();
  bad.directory = scratch;
  await assert.rejects(manager.provision(bad), /路径无效/);
  valid.expiresAt = Date.now() - 1;
  await assert.rejects(manager.acquire(valid), { statusCode: 401 });
  assert.throws(() => verifyTemplate({ ...paths, templatePath: path.join(scratch, "missing") }), /缺少/);
});

test("child receives only the local proxy token and its visitor's public profile", () => {
  const visitor = { directory: scratch, databasePath: path.join(scratch, "workspace.db") };
  const env = childEnvironment(visitor, { key: "test-proxy", model: "demo", baseURL: "loopback",
    profileBaseURL: "https://fixture.example/v1", contextWindow: 65536 }, "access");
  assert.equal(env.AI_NOVEL_DEMO_PROFILE_BASE_URL, "https://fixture.example/v1");
  assert.equal(env.AI_NOVEL_DEMO_CONTEXT_WINDOW, "65536");
  assert.deepEqual(JSON.parse(env.PRODUCTION_KERNEL_MODEL_WINDOWS), [{ provider: "openai", model: "demo", contextWindow: 65536 }]);
  assert.equal(env.OPENAI_API_KEY, "test-proxy");
  assert.equal(env.DOTENV_CONFIG_PATH, os.devNull);
  assert.equal(env.TMPDIR, path.join(scratch, "tmp"));
  for (const name of ["ANTHROPIC_API_KEY", "DEMO_MODEL_API_KEY", "NODE_OPTIONS", "HTTP_PROXY", "HTTPS_PROXY", "CODEX_HOME"]) {
    assert.equal(Object.hasOwn(env, name), false);
  }
  const reader = childEnvironment(visitor, null, "access");
  assert.equal(reader.AI_NOVEL_DEMO_READ_ONLY, "true");
  for (const name of ["OPENAI_MODEL", "OPENAI_API_KEY", "OPENAI_BASE_URL", "ANTHROPIC_API_KEY",
    "AI_NOVEL_DEMO_MODEL", "AI_NOVEL_DEMO_PROFILE_BASE_URL", "PRODUCTION_KERNEL_MODEL_WINDOWS"]) {
    assert.equal(Object.hasOwn(reader, name), false);
  }
});

test("child stderr is forwarded with secrets, headers and full upstream URLs redacted and bounded", () => {
  const sanitized = redactChildLog('POST https://provider.example/v1/chat/completions?token=live Authorization: Bearer secret-value apiKey=plain-secret sk-proj-super-secret x-demo-visitor: visitor-secret');
  assert.doesNotMatch(sanitized, /secret-value|plain-secret|live|sk-proj-super-secret|visitor-secret/);
  assert.match(sanitized, /https:\/\/provider\.example\/…/);
  assert.match(sanitized, /\[redacted\]/);
  const lines = [];
  const forward = createChildStderrForwarder({ id: "visitor" }, line => lines.push(line));
  forward.push(Buffer.from("startup failed: fetch https://internal.example/path?key=secret failed\n"));
  forward.close();
  assert.equal(lines.length, 1);
  assert.match(lines[0], /sandbox visitor stderr: startup failed: fetch https:\/\/internal\.example\/… failed/);
  assert.doesNotMatch(lines[0], /secret/);
  const bounded = [];
  const boundedForward = createChildStderrForwarder({ id: "bounded" }, line => bounded.push(line));
  boundedForward.push(Buffer.from("x".repeat(2000) + "\n"));
  boundedForward.close();
  assert.equal(Buffer.byteLength(bounded[0].split("stderr: ")[1]), 1000);
});

test("runtime capacity preserves busy visitors and reuses an idle seat on the same network", async t => {
  const {manager, ready} = fixture(t, {maxRuntimesPerNetwork: 1, maxActiveRuntimes: 2});
  const [first, second] = await Promise.all([ready(), ready()]);
  const other = await ready();
  first.creationIpHash = second.creationIpHash = "network-a";
  other.creationIpHash = "network-b";
  const active = await manager.acquire(first);
  await assert.rejects(manager.acquire(second), {statusCode: 503});
  const independent = await manager.acquire(other);
  active.release();
  const replacement = await manager.acquire(second);
  assert.equal(manager.entries.has(first.id), false);
  assert.ok(fs.existsSync(first.databasePath));
  assert.equal(manager.entries.has(other.id), true);
  independent.release();
  replacement.release();
});
