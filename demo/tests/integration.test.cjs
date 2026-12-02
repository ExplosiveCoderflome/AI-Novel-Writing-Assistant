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

async function mockSupplier(key, model) {
  const calls = [];
  const titles = [
    ["钟楼寄来的空白信", "literary"], ["我替失踪的邮差上夜班", "conflict"], ["当第七封信到达", "suspense"],
    ["在旧城听见明天", "high_concept"], ["无名站台：最后一次投递", "suspense"], ["一张车票，两个人生", "literary"],
  ].map(([title, style]) => ({ title, style, clickRate: 85, angle: "来信的主人", reason: "寻找旧信背后的失踪者" }));
  const result = JSON.stringify({ titles });
  const server = http.createServer(async (req, res) => {
    if (req.headers.authorization !== "Bearer " + key || req.url !== "/v1/chat/completions") {
      res.writeHead(400); res.end(); return;
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    calls.push({ model: input.model });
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
  return { url: "http://127.0.0.1:" + server.address().port + "/v1", calls,
    close() { return new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }); } };
}

test("built demo isolates identical novel IDs, authenticates private runtimes and restores both DBs", { timeout: 180000 }, async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "ai-novel-demo-integration-"));
  t.diagnostic("保留的集成测试数据：" + dataDir);
  const modelApiKey = randomBytes(32).toString("hex");
  const model = "fixture-text-model";
  const upstream = await mockSupplier(modelApiKey, model);
  t.after(() => upstream.close());
  const config = { ...loadConfig({}), dataDir, port: 0, host: "127.0.0.1", model, modelApiKey,
    adminToken: randomBytes(32).toString("hex"), modelContextWindow: 65536, modelBaseURL: upstream.url, idleMs: 600000 };
  const template = verifyTemplate(config);
  let runtime = await startDemo(config);
  t.after(() => runtime.close());
  const [a, b] = await Promise.all([session(runtime), session(runtime)]);
  assert.notEqual(a.id, b.id);
  for (const [visitor, title] of [[a, "访客甲的手稿"], [b, "访客乙的手稿"]]) {
    const capabilities = await jsonOk(await request(runtime, "/api/runtime/capabilities", visitor.cookie));
    assert.equal(capabilities.demo, true);
    assert.equal(capabilities.features.rag, false);
    // A repeated primary key also exercises isolation when the initial contents came from one template.
    withDatabase(visitor.row.databasePath, db => {
      db.prepare("INSERT INTO Novel(id,title,updatedAt) VALUES ('same-novel',?,0)").run(title);
      assert.equal(db.prepare("SELECT schemaHash FROM _DemoTemplate WHERE id=1").get().schemaHash, template.schemaHash);
    }, false);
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
  assert.deepEqual(await novelTitles(runtime, a), ["访客甲的手稿"]);
  assert.deepEqual(await novelTitles(runtime, b), ["访客乙的手稿"]);
  const generated = await jsonOk(await request(runtime, "/api/title-library/generate", a.cookie, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ mode: "brief", brief: "邮差在一封无名信里找到旧车票。", count: 3, provider: "openai", model }),
  }));
  assert.ok(generated.titles.some(item => item.title === "钟楼寄来的空白信"));
  assert.ok(upstream.calls.length > 0);
  assert.ok(upstream.calls.every(call => call.model === model));
  for (const visitor of [a, b]) {
    withDatabase(visitor.row.databasePath, db => {
      assert.equal(db.prepare('SELECT count(*) AS n FROM "APIKey" WHERE key IS NOT NULL').get().n, 0);
      assert.equal(db.prepare("SELECT count(*) AS n FROM AppSetting WHERE instr(value,?)>0").get(modelApiKey).n, 0);
    });
  }
  withDatabase(path.join(dataDir, "usage.sqlite"), db => {
    assert.ok(db.prepare("SELECT count(*) AS n FROM ModelReservation WHERE visitorId=? AND settled=20").get(a.id).n > 0);
    assert.equal(db.prepare("SELECT count(*) AS n FROM ModelReservation WHERE visitorId=?").get(b.id).n, 0);
  });
  await runtime.close();
  runtime = await startDemo(config);
  assert.equal(runtime.manager.entries.size, 0);
  assert.deepEqual(await novelTitles(runtime, b), ["访客乙的手稿"]);
  assert.deepEqual(await novelTitles(runtime, a), ["访客甲的手稿"]);
});
