"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { randomBytes } = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");
const { loadConfig } = require("../src/config.cjs");
const { startDemo } = require("../src/start.cjs");
const { verifyTemplate } = require("../src/build/template.cjs");

function withDatabase(filename, callback, readOnly = true) {
  const db = new DatabaseSync(filename, { readOnly });
  try { return callback(db); } finally { db.close(); }
}

function request(runtime, route, cookie, options = {}) {
  return fetch(runtime.url + route, {
    ...options, signal: AbortSignal.timeout(60000),
    headers: { origin: runtime.url, ...(cookie ? { cookie } : {}), ...options.headers },
  });
}

async function session(runtime) {
  const status = await request(runtime, "/api/demo/status");
  const bootstrap = status.headers.getSetCookie().find(value => value.startsWith("ai_novel_demo_boot=")).split(";")[0];
  const response = await request(runtime, "/api/demo/sessions", bootstrap, { method: "POST" });
  assert.equal(response.status, 201);
  const line = response.headers.getSetCookie().find(value => value.startsWith("ai_novel_demo="));
  assert.match(line, /HttpOnly/);
  const { visitorId } = await response.json();
  return { id: visitorId, cookie: line.split(";")[0], row: runtime.registry.getVisitor(visitorId) };
}

async function jsonOk(response) {
  const json = await response.json();
  assert.equal(response.ok, true, JSON.stringify(json));
  assert.equal(json.success, true, JSON.stringify(json));
  return json.data;
}

async function novelTitles(runtime, visitor) {
  const data = await jsonOk(await request(runtime, "/api/novels", visitor.cookie));
  return data.items.map(book => book.title);
}

async function mockSupplier(expected) {
  const calls = [];
  const rejected = [];
  const titles = [
    ["钟楼寄来的空白信", "literary"], ["我替失踪的邮差上夜班", "conflict"], ["当第七封信到达", "suspense"],
    ["在旧城听见明天", "high_concept"], ["无名站台：最后一次投递", "suspense"], ["一张车票，两个人生", "literary"],
  ].map(([title, style]) => ({ title, style, clickRate: 85, angle: "来信的主人", reason: "寻找旧信背后的失踪者" }));
  const result = JSON.stringify({ titles });
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    const { model } = input;
    const expectedCall = expected.get(model);
    if (!expectedCall || req.headers.authorization !== "Bearer " + expectedCall.key ||
        req.headers["x-fixture-origin"] !== new URL(expectedCall.profile.baseURL).origin || req.url !== "/v1/chat/completions") {
      rejected.push(model);
      res.writeHead(400); res.end(); return;
    }
    calls.push(model);
    const base = { id: "test-completion", model, created: 1700000000 };
    const usage = { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 };
    if (input.stream) {
      res.writeHead(200, { "content-type": "text/event-stream" });
      for (const [delta, reason] of [[{ role: "assistant", content: result }, null], [{}, "stop"]]) {
        res.write("data: " + JSON.stringify({ ...base, object: "chat.completion.chunk",
          choices: [{ index: 0, delta, finish_reason: reason }], ...(reason ? { usage } : {}) }) + "\n\n");
      }
      res.end("data: [DONE]\n\n");
    } else {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ...base, object: "chat.completion", usage,
        choices: [{ index: 0, message: { role: "assistant", content: result }, finish_reason: "stop" }] }));
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const localOrigin = "http://127.0.0.1:" + server.address().port;
  return { localOrigin, calls, rejected, modelNetwork: {
    resolveHost: async () => [{ address: "8.8.8.8", family: 4 }],
    transport: (url, options) => {
      const upstream = new URL(url);
      const headers = new Headers(options.headers);
      headers.set("x-fixture-origin", upstream.origin);
      return fetch(localOrigin + upstream.pathname, { ...options, headers });
    },
  }, close() { return new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }); } };
}

function modelAPI(runtime, visitor, suffix = "", method = "GET", value) {
  return request(runtime, "/api/demo/model" + suffix, visitor.cookie, {
    method, headers: { "x-demo-visitor": visitor.id, ...(value ? { "content-type": "application/json" } : {}) },
    body: value ? JSON.stringify(value) : undefined,
  });
}

async function configure(runtime, visitor, profile) {
  const response = await modelAPI(runtime, visitor, "", "PUT", profile);
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.deepEqual(body.profile, profile);
  assert.equal(body.configured, true);
  return body.profileVersion;
}

function generateTitles(runtime, visitor, model) {
  return request(runtime, "/api/title-library/generate", visitor.cookie, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ mode: "brief", brief: "邮差在一封无名信里找到旧车票。", count: 3, provider: "openai", model }),
  });
}

async function generateWithBrowser(runtime, visitor, other, fixture, version) {
  const generating = generateTitles(runtime, visitor, fixture.profile.model);
  const finished = generating.then(async response => ({ response }));
  const deadline = Date.now() + 30000;
  let pending;
  while (!pending && Date.now() < deadline) {
    const update = await Promise.race([finished, modelAPI(runtime, visitor, "/requests").then(response => response.json())]);
    if (update.response) assert.fail("生成接口在浏览器授权前返回 " + update.response.status + " " + await update.response.text());
    assert.ok(Array.isArray(update.requests));
    pending = update.requests[0];
  }
  assert.ok(pending, "生成请求应为当前浏览器创建一次授权");
  assert.equal(pending.model, fixture.profile.model);
  assert.equal(pending.baseURL, fixture.profile.baseURL);
  assert.equal(pending.profileVersion, version);
  assert.ok(pending.deadline > Date.now());
  const suffix = "/requests/" + pending.id + "/authorize";
  assert.equal((await modelAPI(runtime, other, suffix, "POST", { apiKey: "cross-visitor-test" })).status, 404);
  const approval = await modelAPI(runtime, visitor, suffix, "POST", { apiKey: fixture.key });
  assert.deepEqual(await approval.json(), { authorized: true });
  const result = await jsonOk(await generating);
  assert.ok(result.titles.some(item => item.title === "钟楼寄来的空白信"));
  assert.equal((await modelAPI(runtime, visitor, suffix, "POST", { apiKey: "replay-test" })).status, 404);
}

function assertNoStoredKeys(directory, keys) {
  for (const file of fs.readdirSync(directory, { withFileTypes: true })) {
    const filename = path.join(directory, file.name);
    if (file.isDirectory()) assertNoStoredKeys(filename, keys);
    else if (file.isFile()) {
      const bytes = fs.readFileSync(filename);
      assert.ok(keys.every(key => !bytes.includes(key)), "凭据不应写入 " + filename);
    }
  }
}

async function assertUnconfigured(runtime, visitor) {
  assert.equal((await (await modelAPI(runtime, visitor)).json()).configured, false);
  const status = await jsonOk(await request(runtime, "/api/settings/quick-setup/status", visitor.cookie));
  assert.equal(status.readyForCreation, false);
  const blocked = await generateTitles(runtime, visitor, "unregistered-model");
  assert.equal(blocked.status, 412);
  assert.equal((await blocked.json()).code, "DEMO_MODEL_REQUIRED");
  assert.deepEqual((await (await modelAPI(runtime, visitor, "/requests")).json()).requests, []);
}

async function assertReadable(runtime, visitor, fixture, other) {
  const titles = await novelTitles(runtime, visitor);
  assert.ok(titles.includes(fixture.title), "expected visitor novel in shelf: " + JSON.stringify(titles));
  assert.ok(!titles.includes(other.title), "unexpected other visitor novel in shelf: " + JSON.stringify(titles));
  for (const route of ["/api/style-profiles", "/api/style-templates", "/api/style-bindings",
    "/api/anti-ai-rules", "/api/anti-ai-rules/effective"]) {
    await jsonOk(await request(runtime, route, visitor.cookie));
  }
  const novel = await jsonOk(await request(runtime, "/api/novels/same-novel", visitor.cookie));
  assert.equal(novel.title, fixture.title);
  const shelf = await jsonOk(await request(runtime, "/api/novels/same-novel/simple-shelf", visitor.cookie));
  assert.ok(JSON.stringify(shelf).includes(fixture.content));
  const exported = await request(runtime, "/api/novels/same-novel/export?format=txt", visitor.cookie);
  if (fixture.needsFinalReview) {
    assert.equal(exported.status, 409); // The official final export still requires its saved confirmation.
    await exported.text();
  } else {
    assert.equal(exported.status, 200);
    assert.ok((await exported.text()).includes(fixture.content));
  }
  const backup = await request(runtime, "/api/novels/same-novel/export-saved-draft", visitor.cookie);
  assert.equal(backup.status, 200);
  assert.match(backup.headers.get("content-disposition"), /attachment/);
  const text = await backup.text();
  assert.ok(text.includes(fixture.title) && text.includes(fixture.content));
  assert.ok(!text.includes(other.content));
  const wrongVisitor = await request(runtime, "/api/novels/same-novel/export", visitor.cookie, {
    headers: {"x-demo-visitor": other.id},
  });
  assert.equal(wrongVisitor.status, 409);
  await jsonOk(await request(runtime, "/api/onboarding/first-novel", visitor.cookie));
}

test("browser keys authorize each visitor's physical call and private manuscripts survive a gateway restart", { timeout: 180000 }, async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "ai-novel-demo-integration-"));
  t.diagnostic("保留的集成测试数据：" + dataDir);
  const fixtures = ["a", "b"].map((label, index) => ({
    profile: { baseURL: "https://" + label + ".example.com/v1", model: "fixture-text-" + label, contextWindow: 32768 << index },
    key: randomBytes(32).toString("hex"), title: ["访客甲的手稿", "访客乙的手稿"][index],
    content: ["钟楼下的邮差打开了第一封信。", "云层上的列车响起第二声汽笛。"][index], needsFinalReview: index === 1,
  }));
  const upstream = await mockSupplier(new Map(fixtures.map(item => [item.profile.model, item])));
  t.after(() => upstream.close());
  const trap = randomBytes(32).toString("hex");
  const config = { ...loadConfig({}), dataDir, port: 0, host: "127.0.0.1", adminToken: randomBytes(32).toString("hex"),
    allowedProviderHosts: ["a.example.com", "b.example.com", "api.deepseek.com"],
    keyWaitMs: 1500, modelPollMs: 250, idleMs: 600000,
    model: "unused-platform-model", modelApiKey: trap, modelContextWindow: 1024, modelBaseURL: upstream.localOrigin + "/platform-trap" };
  const template = verifyTemplate(config);
  const start = () => startDemo(config, { modelNetwork: upstream.modelNetwork });
  let runtime = await start();
  t.after(() => runtime.close());
  const visitors = await Promise.all([session(runtime), session(runtime)]);
  assert.notEqual(visitors[0].id, visitors[1].id);
  for (const [i, visitor] of visitors.entries()) {
    fixtures[i].id = visitor.id;
    const capabilities = await jsonOk(await request(runtime, "/api/runtime/capabilities", visitor.cookie));
    assert.equal(capabilities.demo, true);
    assert.equal(capabilities.features.rag, false);
    assert.equal(capabilities.features.visitorModelSettings, true);
    await assertUnconfigured(runtime, visitor);
    const initialTitles = await novelTitles(runtime, visitor);
    assert.ok(initialTitles.includes("雾港守灯人（示例）"), "expected Chinese sample novel: " + JSON.stringify(initialTitles));
    assert.ok(initialTitles.includes("The Glass Harbor (Sample)"), "expected English sample novel: " + JSON.stringify(initialTitles));
    assert.equal(initialTitles.length, 2);
  }
  assert.equal(runtime.manager.entries.size, 2);
  for (const [i, visitor] of visitors.entries()) {
    const fixture = fixtures[i];
    withDatabase(visitor.row.databasePath, db => {
      db.prepare("INSERT INTO Novel(id,title,updatedAt) VALUES ('same-novel',?,0)").run(fixture.title);
      if (fixture.needsFinalReview) db.exec("UPDATE Novel SET directorVersion='v2', estimatedChapterCount=1 WHERE id='same-novel'");
      db.prepare('INSERT INTO Chapter(id,title,"order",content,novelId,chapterStatus,updatedAt) VALUES (?,?,?,?,?,?,0)')
        .run("chapter", "开场", 1, fixture.content, "same-novel", "completed");
      assert.equal(db.prepare("SELECT schemaHash FROM _DemoTemplate WHERE id=1").get().schemaHash, template.schemaHash);
    }, false);
    await assertReadable(runtime, visitor, fixture, fixtures[1-i]);
    fixture.version = await configure(runtime, visitor, fixture.profile);
    const settings = await jsonOk(await request(runtime, "/api/settings/api-keys", visitor.cookie));
    assert.equal(settings[0].currentModel, fixture.profile.model);
    assert.equal(settings[0].currentBaseURL, fixture.profile.baseURL);
    assert.equal(settings[0].contextWindow, fixture.profile.contextWindow);
    const lease = await runtime.manager.acquire(visitor.row);
    try {
      const denied = await fetch("http://127.0.0.1:" + lease.port + "/api/novels");
      assert.equal(denied.status, 401);
    } finally { lease.release(); }
    const denied = await request(runtime, "/api/settings/rag", visitor.cookie, {
      method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ enabled: true }),
    });
    assert.equal(denied.status, 403);
  }
  for (const [i, visitor] of visitors.entries()) {
    await generateWithBrowser(runtime, visitor, visitors[1-i], fixtures[i], fixtures[i].version);
    withDatabase(visitor.row.databasePath, db => {
      assert.equal(db.prepare('SELECT count(*) AS n FROM "APIKey" WHERE key IS NOT NULL').get().n, 0);
    });
  }
  const countSettled = () => withDatabase(path.join(dataDir, "usage.sqlite"), db => visitors.map(visitor =>
    db.prepare("SELECT count(*) AS n FROM ModelReservation WHERE visitorId=? AND settled=20").get(visitor.id).n));
  assert.deepEqual(countSettled(), [1, 1]);
  const unattended = await generateTitles(runtime, visitors[0], fixtures[0].profile.model);
  assert.equal(unattended.ok, false);
  assert.deepEqual(upstream.rejected, []);
  assert.deepEqual(upstream.calls, fixtures.map(item => item.profile.model));
  assert.deepEqual(countSettled(), [1, 1]);
  withDatabase(path.join(dataDir, "usage.sqlite"), db => {
    assert.equal(db.prepare("SELECT count(*) AS n FROM ModelReservation").get().n, 2);
  });
  await runtime.close();
  assertNoStoredKeys(dataDir, [...fixtures.map(item => item.key), trap]);
  for (const visitor of visitors) withDatabase(visitor.row.databasePath, db => {
    db.exec("INSERT INTO NovelWorkflowTask(id,novelId,lane,title,status,pendingManualRecovery,updatedAt) " +
      "VALUES ('paused','same-novel','auto_director','上次保存的任务','running',1,0)");
    db.exec("INSERT INTO ChapterArtifactSyncCheckpoint(id,novelId,chapterId,contentHash,artifactType,syncMode,status,updatedAt) " +
      "VALUES ('checkpoint','same-novel','chapter','hash','timeline_finalization','final','running',0)");
  }, false);
  runtime = await start();
  // The gateway's profile map and browser keys are gone. The same cookie must still reach its manuscripts.
  for (const [i, visitor] of visitors.entries()) {
    await assertUnconfigured(runtime, visitor);
    await assertReadable(runtime, visitor, fixtures[i], fixtures[1-i]);
    const task = await jsonOk(await request(runtime, "/api/tasks/novel_workflow/paused", visitor.cookie));
    assert.equal(task.id, "paused");
  }
  config.idleMs = 0;
  await runtime.manager.sweepIdle();
  assert.equal(runtime.manager.entries.size, 0);
  config.idleMs = 600000;
  for (const [i, visitor] of visitors.entries()) {
    await assertReadable(runtime, visitor, fixtures[i], fixtures[1-i]);
    withDatabase(visitor.row.databasePath, db => {
      const task = db.prepare("SELECT status, pendingManualRecovery, updatedAt FROM NovelWorkflowTask WHERE id = 'paused'").get();
      assert.deepEqual({...task}, {status:"running", pendingManualRecovery:1, updatedAt:0});
      assert.equal(db.prepare("SELECT status FROM ChapterArtifactSyncCheckpoint WHERE id='checkpoint'").get().status, "running");
    });
  }
  assert.deepEqual(countSettled(), [1, 1]);
  assert.deepEqual(upstream.calls, fixtures.map(item => item.profile.model));
  await runtime.close();
  assertNoStoredKeys(dataDir, [...fixtures.map(item => item.key), trap]);
});

test("SQLite growth limit rolls back oversized saves and leaves the manuscript editable and exportable", {timeout: 90000}, async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "ai-novel-demo-budget-"));
  const defaults = loadConfig({});
  const maxSandboxBytes = fs.statSync(defaults.templatePath).size * 3 + 1024 ** 2;
  const runtime = await startDemo({
    ...defaults,
    dataDir,
    port: 0,
    maxSandboxBytes,
    adminToken: randomBytes(32).toString("hex"),
    allowedProviderHosts: ["writer.example"],
  }, {
    modelNetwork: {resolveHost: async () => [{address: "8.8.8.8", family: 4}], transport: () => assert.fail("unexpected model call")},
  });
  t.after(() => runtime.close());
  const visitor = await session(runtime);
  assert.equal(fs.existsSync(visitor.row.databasePath), false);
  await configure(runtime, visitor, {baseURL: "https://writer.example/v1", model: "writer", contextWindow: 8192});
  const sampleTitles = ["The Glass Harbor (Sample)", "雾港守灯人（示例）"];
  assert.deepEqual([...(await novelTitles(runtime, visitor))].sort(), [...sampleTitles].sort());
  const baselineWorlds = withDatabase(visitor.row.databasePath, db => db.prepare("SELECT count(*) n FROM World").get().n);
  withDatabase(visitor.row.databasePath, db => {
    db.prepare("INSERT INTO Novel(id,title,updatedAt) VALUES ('book',?,0)").run("保留的手稿");
    db.prepare('INSERT INTO Chapter(id,novelId,"order",title,content,updatedAt) VALUES (?,?,?,?,?,0)')
      .run("chapter", "book", 1, "第一章", "雨点打在窗上。");
  }, false);
  const save = (name, description) => request(runtime, "/api/worlds", visitor.cookie, {
    method: "POST", headers: {"content-type": "application/json"}, body: JSON.stringify({name, description}),
  });
  const full = await Promise.all(["设定甲", "设定乙"].map(name => save(name, "a".repeat(768 * 1024))));
  for (const result of full) {
    const payload = await result.json();
    assert.equal(result.status, 507, JSON.stringify(payload));
    assert.equal(payload.code, "DEMO_STORAGE_LIMIT");
  }
  const small = await save("保留下来的设定", "雨停了。");
  await jsonOk(small);
  const exported = await request(runtime, "/api/novels/book/export?format=txt", visitor.cookie);
  assert.equal(exported.status, 200);
  assert.match(await exported.text(), /雨点打在窗上/);
  withDatabase(visitor.row.databasePath, db => {
    assert.equal(db.prepare("PRAGMA quick_check").get().quick_check, "ok");
    assert.equal(db.prepare("SELECT count(*) n FROM World").get().n, baselineWorlds + 1);
  });
  assert.ok(require("../src/sandboxes/files.cjs").directoryBytes(visitor.row.directory) <= maxSandboxBytes);
});
