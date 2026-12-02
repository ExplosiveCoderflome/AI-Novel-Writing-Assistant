"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { mkdtemp } = require("node:fs/promises");
const { setTimeout: delay } = require("node:timers/promises");
const { DatabaseSync } = require("node:sqlite");
const { loadConfig } = require("../src/config.cjs");
const { createModelGateway } = require("../src/models/gateway.cjs");
const { ModelLedger } = require("../src/models/ledger.cjs");

async function listen(server) {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return "http://127.0.0.1:" + server.address().port;
}

function stop(server) {
  return new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
}

async function fixture(t, opts = {}) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "novel-demo-model-"));
  const calls = [];
  let reply = (_req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ choices: [], usage: { total_tokens: 7 } }));
  };
  const upstream = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    calls.push({ auth: req.headers.authorization, body: JSON.parse(Buffer.concat(chunks)), path: req.url });
    reply(req, res);
  });
  const origin = await listen(upstream);
  const config = { ...loadConfig({}), dataDir, modelBaseURL: origin + "/v1",
    modelApiKey: "fixture-supplier-secret-only", model: "fixture-text", maxOutputTokens: 16, maxModelQueue: 0, ...opts };
  const visitors = new Map(["A", "B"].map(id => [id, { id, status: "ready", expiresAt: Date.now() + 60000 }]));
  const gateway = createModelGateway(config, { getVisitor: id => visitors.get(id) });
  const app = http.createServer(gateway.handler);
  const url = await listen(app);
  gateway.setAddress(url);
  const keys = Object.fromEntries([...visitors.values()].map(visitor => [visitor.id, gateway.modelAccess(visitor)]));
  async function call(key, body = {}, route = "/chat/completions", options = {}) {
    const input = route === "/responses" ? { input: "一句开场白" } : { messages: [{ role: "user", content: "一句开场白" }] };
    return fetch(url + "/internal/model/v1" + route, { method: "POST",
      headers: { authorization: "Bearer " + key, "content-type": "application/json" },
      body: JSON.stringify({ ...input, ...body }), ...options });
  }
  function rows() {
    const db = new DatabaseSync(path.join(dataDir, "usage.sqlite"), { readOnly: true });
    try { return db.prepare("SELECT visitorId, reserved, settled, status FROM ModelReservation ORDER BY createdAt, rowid").all(); }
    finally { db.close(); }
  }
  let closing;
  function close() {
    return closing ??= (async () => { await stop(app); await stop(upstream); await gateway.close(); })();
  }
  t.after(close);
  return { config, calls, keys, visitors, gateway, call, close, rows, reply(fn) { reply = fn; } };
}

test("只接纳有效访客，固定模型并截短输出上限，密钥只交给模拟供应商", async t => {
  const f = await fixture(t);
  assert.notEqual(f.keys.A.key, f.keys.B.key);
  assert.ok(!JSON.stringify(f.keys).includes(f.config.modelApiKey));
  assert.equal((await f.call("unknown")).status, 401);
  f.visitors.get("B").expiresAt = Date.now() - 1;
  assert.equal((await f.call(f.keys.B.key)).status, 401);
  assert.equal(f.calls.length, 0);
  assert.equal(f.rows().length, 0);
  const chat = await f.call(f.keys.A.key, { model: "caller-model", max_completion_tokens: 200 });
  assert.equal(chat.status, 200);
  assert.ok(!(await chat.text()).includes(f.config.modelApiKey));
  const responses = await f.call(f.keys.A.key, { model: "caller-model", max_output_tokens: 200 }, "/responses");
  assert.equal(responses.status, 200);
  assert.equal(f.calls[0].auth, "Bearer " + f.config.modelApiKey);
  assert.equal(f.calls[0].body.model, f.config.model);
  assert.equal(f.calls[0].body.max_completion_tokens ?? f.calls[0].body.max_tokens, 16);
  assert.equal(f.calls[1].body.model, f.config.model);
  assert.equal(f.calls[1].body.max_output_tokens, 16);
  assert.deepEqual(f.rows().map(row => [row.visitorId, row.settled, row.status]), [["A", 7, "settled"], ["A", 7, "settled"]]);
});

test("并发在供应商入口前限制，访客和全站请求总数独立", async t => {
  const f = await fixture(t, { maxModelConcurrency: 1, maxModelQueue: 0, maxVisitorRequests: 1, maxGlobalRequests: 2 });
  let sent, finish;
  const arrived = new Promise(resolve => { sent = resolve; });
  f.reply((_req, res) => {
    finish = () => { res.writeHead(200, { "content-type": "application/json" }); res.end('{"usage":{"total_tokens":5}}'); };
    sent();
  });
  const first = f.call(f.keys.A.key);
  try {
    await arrived;
    for (const key of [f.keys.A.key, f.keys.B.key]) {
      const busy = await f.call(key);
      assert.equal(busy.status, 429);
      assert.equal((await busy.json()).error.code, "DEMO_MODEL_BUSY");
    }
    assert.equal(f.calls.length, 1);
  } finally { finish(); }
  assert.equal((await first).status, 200);
  f.reply((_req, res) => { res.end('{"usage":{"total_tokens":5}}'); });
  assert.equal((await f.call(f.keys.A.key)).status, 429);
  assert.equal((await f.call(f.keys.B.key)).status, 200);
  f.config.maxVisitorRequests = 10;
  assert.equal((await f.call(f.keys.A.key)).status, 429);
  assert.equal(f.calls.length, 2);
});

test("流中断且供应商未返回用量时保留预留，重启后访客和全站 token 限额继续生效", async t => {
  const f = await fixture(t);
  f.reply((_req, res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write('data: {"choices":[{"delta":{"content":"开场"}}]}\n\n');
  });
  const abort = new AbortController();
  const stream = await f.call(f.keys.A.key, { stream: true }, "/chat/completions", { signal: abort.signal });
  const reader = stream.body.getReader();
  assert.match(new TextDecoder().decode((await reader.read()).value), /开场/);
  abort.abort();
  for (let i = 0; i < 100 && f.gateway.isBusy("A"); i++) await delay(10);
  assert.equal(f.gateway.isBusy("A"), false);
  const [record] = f.rows();
  assert.equal(record.status, "unknown");
  assert.equal(record.settled, null);
  assert.ok(record.reserved > 16);
  await f.close();
  const ledger = new ModelLedger({ ...f.config, maxVisitorTokens: record.reserved, maxGlobalTokens: record.reserved + 5 });
  try {
    assert.throws(() => ledger.reserve("another-A", "A", 1), { code: "DEMO_MODEL_QUOTA" });
    ledger.reserve("another-B", "B", 5);
    assert.throws(() => ledger.reserve("final-B", "B", 1), { code: "DEMO_MODEL_QUOTA" });
  } finally { ledger.close(); }
  assert.equal(f.calls.length, 1);
});

test("供应商诊断留在上游，访客看不到其凭据", async t => {
  const f = await fixture(t);
  f.reply((req, res) => {
    res.writeHead(401, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: { message: "Invalid credential " + req.headers.authorization } }));
  });
  const failed = await f.call(f.keys.A.key);
  assert.ok(failed.status >= 400);
  assert.ok(!(await failed.text()).includes(f.config.modelApiKey));
});

test("保留正文结构化输出与应用内函数契约，禁用远程工具及跨调用历史", async t => {
  const f = await fixture(t);
  const schema = { type: "object", additionalProperties: false, properties: { title: { type: "string" } }, required: ["title"] };
  const format = { type: "json_schema", json_schema: { name: "chapter", schema, strict: true } };
  const tools = [{ type: "function", function: { name: "read_summary", parameters: schema } }];
  const chat = await f.call(f.keys.A.key, { n: 3, store: true, response_format: format, tools });
  assert.equal(chat.status, 200);
  assert.deepEqual(f.calls[0].body.response_format, format);
  assert.deepEqual(f.calls[0].body.tools, tools);
  assert.equal(f.calls[0].body.n, 1);
  assert.equal(f.calls[0].body.store, false);
  const history = await f.call(f.keys.A.key, { previous_response_id: "prior-demo-response" }, "/responses");
  assert.equal(history.status, 400);
  const remoteTool = await f.call(f.keys.A.key, { tools: [{ type: "web_search_preview" }] }, "/responses");
  assert.equal(remoteTool.status, 400);
  assert.equal(f.calls.length, 1);
  assert.equal(f.rows().length, 1);
});

test("两个协议在流末尾返回实际用量时分别按供应商记录结算", async t => {
  const f = await fixture(t);
  f.reply((req, res) => {
    const frame = req.url.endsWith("/responses")
      ? { type: "response.completed", response: { usage: { input_tokens: 8, output_tokens: 3 } } }
      : { choices: [], usage: { total_tokens: 9 } };
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end("data: " + JSON.stringify(frame) + "\n\ndata: [DONE]\n\n");
  });
  for (const route of ["/chat/completions", "/responses"]) {
    const response = await f.call(f.keys.A.key, { stream: true }, route);
    assert.match(await response.text(), /\[DONE\]/);
  }
  assert.equal(f.calls[0].body.stream_options.include_usage, true);
  assert.deepEqual(f.rows().map(row => row.settled), [9, 11]);
});
