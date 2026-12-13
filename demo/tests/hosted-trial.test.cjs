"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const { DEFAULT_POLICY } = require("../src/config.cjs");
const { Registry } = require("../src/control/registry.cjs");
const { serveStatic } = require("../src/control/static.cjs");
const { createModelGateway } = require("../src/models/gateway.cjs");
const { HostedModelPool, parseHostedProviders } = require("../src/models/hostedPool.cjs");
const { utc8Window } = require("../src/models/ledger.cjs");

function createTempConfig(overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "demo-hosted-trial-"));
  return {
    ...DEFAULT_POLICY,
    dataDir: dir,
    host: "127.0.0.1",
    port: 0,
    adminToken: "a".repeat(32),
    maxRequestBytes: 1024 * 1024,
    maxResponseBytes: 1024 * 1024,
    modelTimeoutMs: 5000,
    keyWaitMs: 2000,
    modelPollMs: 500,
    hostedProviders: [
      {
        id: "modelscope-primary",
        label: "ModelScope Primary",
        baseURL: "https://api-inference.modelscope.cn/v1",
        model: "Qwen/Qwen2.5-72B-Instruct",
        contextWindow: 128000,
        apiKey: "ms-secret-primary-key",
        dailyRequestLimit: 10,
        dailyTokenLimit: 100000,
        priority: 1,
      },
      {
        id: "backup-api",
        label: "Backup Trial API",
        baseURL: "https://api.backup-trial.example/v1",
        model: "backup-chat-v1",
        contextWindow: 128000,
        apiKey: "backup-secret-key",
        dailyRequestLimit: 10,
        dailyTokenLimit: 100000,
        priority: 2,
      },
    ],
    ...overrides,
  };
}

async function startHarness(t, config, { transport, turnstileFetch } = {}) {
  const registry = new Registry(config);
  const gateway = createModelGateway(config, registry, {
    resolveHost: async () => [{ address: "93.184.216.34", family: 4 }],
    transport,
    turnstileFetch,
  });
  const server = http.createServer(async (req, res) => {
    if (req.url.startsWith("/internal/model/")) {
      await gateway.handler(req, res);
      return;
    }
    const visitorId = req.headers["x-test-visitor"];
    const visitor = registry.getVisitor(visitorId);
    if (visitor && await gateway.browserHandler(req, res, visitor)) return;
    res.writeHead(404);
    res.end();
  });
  server.keepAliveTimeout = 10;
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  gateway.setAddress(origin);
  t.after(async () => {
    server.closeIdleConnections?.();
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(() => resolve()));
    await gateway.close();
    registry.close();
    fs.rmSync(config.dataDir, { recursive: true, force: true });
  });
  return { origin, registry, gateway };
}

function makeOkResponse(text, totalTokens = 120) {
  const payload = JSON.stringify({
    id: "cmpl-1",
    choices: [{ message: { role: "assistant", content: text } }],
    usage: { total_tokens: totalTokens },
  });
  return {
    ok: true,
    status: 200,
    headers: new Headers({ "content-type": "application/json" }),
    body: (async function* () {
      yield Buffer.from(payload, "utf8");
    })(),
  };
}

test("parseHostedProviders validates entries, rejects non-HTTPS endpoints, and sorts by priority", () => {
  const parsed = parseHostedProviders(JSON.stringify([
    { id: "second", baseURL: "https://b.example/v1", model: "m2", apiKey: "k2", priority: 2 },
    { id: "first", baseURL: "https://a.example/v1", model: "m1", apiKey: "k1", priority: 1 },
  ]));
  assert.deepEqual(parsed.map((p) => p.id), ["first", "second"]);
  assert.throws(() => parseHostedProviders([{ id: "bad", baseURL: "http://127.0.0.1/v1", model: "m", apiKey: "k" }]));
  assert.throws(() => parseHostedProviders([{ id: "dup", baseURL: "https://a.example/v1", model: "m", apiKey: "k" }, { id: "dup", baseURL: "https://b.example/v1", model: "m", apiKey: "k" }]));
});

test("hosted trial activates without visitor API key, fails over on 429, and guards provider keys", async (t) => {
  const seenCalls = [];
  let shouldEchoSecret = false;
  const config = createTempConfig();
  const { origin, registry, gateway } = await startHarness(t, config, {
    transport: async (url, init) => {
      const body = JSON.parse(init.body);
      seenCalls.push({ url, auth: init.headers.authorization, model: body.model, maxTokens: body.max_tokens });
      if (url.includes("modelscope")) {
        return { ok: false, status: 429, headers: new Headers(), body: null };
      }
      if (shouldEchoSecret) {
        return makeOkResponse("leak backup-secret-key", 120);
      }
      return makeOkResponse("备用通道正常输出开场段落", 180);
    },
  });

  const { visitor } = registry.reserve("tok".repeat(15).slice(0, 43), "198.51.100.10");

  // 1. Activate hosted trial mode.
  const activateRes = await fetch(`${origin}/api/demo/model/hosted`, {
    method: "POST",
    headers: { "x-test-visitor": visitor.id, "content-type": "application/json" },
    body: JSON.stringify({}),
  });
  assert.equal(activateRes.status, 200);
  const activated = await activateRes.json();
  assert.equal(activated.configured, true);
  assert.equal(activated.mode, "hosted");
  assert.equal(activated.hosted.available, true);
  assert.equal(activated.hosted.visitorRemainingRequests, 25);
  assert.ok(!JSON.stringify(activated).includes("ms-secret-primary-key"));

  // 2. Dispatch model request: primary returns 429, automatically fails over to backup with backup model ID and un-clamped max_tokens.
  const access = gateway.modelAccess(visitor);
  assert.equal(access.mode, "hosted");
  const modelRes = await fetch(`${access.baseURL}/chat/completions`, {
    method: "POST",
    headers: { authorization: `Bearer ${access.key}`, "content-type": "application/json" },
    body: JSON.stringify({
      model: access.model,
      messages: [{ role: "user", content: "写一段开场" }],
      max_tokens: 16000,
    }),
  });
  assert.equal(modelRes.status, 200);
  const text = await modelRes.text();
  assert.equal(seenCalls.length, 2);
  assert.equal(seenCalls[0].model, "Qwen/Qwen2.5-72B-Instruct");
  assert.equal(seenCalls[0].maxTokens, 16000);
  assert.equal(seenCalls[1].model, "backup-chat-v1");
  assert.equal(seenCalls[1].maxTokens, 16000);
  assert.equal(seenCalls[1].auth, "Bearer backup-secret-key");
  assert.ok(text.includes("备用通道正常输出开场段落"));
  // A 429 from primary that fails over to backup must only charge 1 successful visitor request.
  const statusAfterFailoverRes = await fetch(`${origin}/api/demo/model`, {
    headers: { "x-test-visitor": visitor.id },
  });
  const statusAfterFailover = await statusAfterFailoverRes.json();
  assert.equal(statusAfterFailover.hosted.visitorUsedRequests, 1);
  assert.equal(statusAfterFailover.hosted.visitorRemainingRequests, 24);

  // 3. Response guard aborts delivery if upstream ever echoes the active provider's key.
  shouldEchoSecret = true;
  let leakAborted = false;
  let leakedKey = false;
  try {
    const leakRes = await fetch(`${access.baseURL}/chat/completions`, {
      method: "POST",
      headers: { authorization: `Bearer ${access.key}`, "content-type": "application/json" },
      body: JSON.stringify({
        model: access.model,
        messages: [{ role: "user", content: "echo" }],
      }),
    });
    const leakBody = await leakRes.text();
    leakedKey = leakBody.includes("backup-secret-key");
  } catch {
    leakAborted = true;
  }
  assert.equal(leakAborted, true, "responseGuard must abort the stream when upstream echoes provider key");
  assert.equal(leakedKey, false, "provider key must never be delivered to caller");
  shouldEchoSecret = false;

  // 4. Admin summary reports usage and cooldown without exposing any API key.
  const admin = gateway.hostedAdminSummary();
  assert.ok(!JSON.stringify(admin).includes("ms-secret-primary-key"));
  assert.ok(!JSON.stringify(admin).includes("backup-secret-key"));
  const primaryAdmin = admin.providers.find((p) => p.id === "modelscope-primary");
  assert.ok(primaryAdmin.cooldownUntil, "primary should be in cooldown after 429");
  gateway.resetHostedCooldown("modelscope-primary");
  assert.equal(gateway.hostedAdminSummary().providers.find((p) => p.id === "modelscope-primary").cooldownUntil, null);

  // 5. Disabling hosted trial via runtime policy immediately blocks hosted calls with 503.
  registry.setPolicy({ hostedTrialEnabled: false });
  const disabledRes = await fetch(`${access.baseURL}/chat/completions`, {
    method: "POST",
    headers: { authorization: `Bearer ${access.key}`, "content-type": "application/json" },
    body: JSON.stringify({ model: access.model, messages: [{ role: "user", content: "hi" }] }),
  });
  assert.equal(disabledRes.status, 503);
  const disabledBody = await disabledRes.json();
  assert.equal(disabledBody.error.code, "DEMO_HOSTED_DISABLED");
});

test("hosted daily visitor and network limits enforce quota without blocking BYOK visitors", async (t) => {
  const config = createTempConfig({
    hostedVisitorDailyRequests: 2,
    hostedNetworkDailyRequests: 3,
    hostedHourlySharePercent: 100,
  });
  const { origin, registry, gateway } = await startHarness(t, config, {
    transport: async () => makeOkResponse("ok", 100),
  });

  const { visitor: v1 } = registry.reserve("a".repeat(43), "203.0.113.5");
  const { visitor: v2 } = registry.reserve("b".repeat(43), "203.0.113.5");

  await fetch(`${origin}/api/demo/model/hosted`, {
    method: "POST",
    headers: { "x-test-visitor": v1.id, "content-type": "application/json" },
    body: "{}",
  });
  const access1 = gateway.modelAccess(v1);

  for (let i = 0; i < 2; i++) {
    const res = await fetch(`${access1.baseURL}/chat/completions`, {
      method: "POST",
      headers: { authorization: `Bearer ${access1.key}`, "content-type": "application/json" },
      body: JSON.stringify({ model: access1.model, messages: [{ role: "user", content: "hi" }] }),
    });
    assert.equal(res.status, 200);
  }
  // 3rd call for visitor 1 exceeds visitor daily limit (2).
  const blockedV1 = await fetch(`${access1.baseURL}/chat/completions`, {
    method: "POST",
    headers: { authorization: `Bearer ${access1.key}`, "content-type": "application/json" },
    body: JSON.stringify({ model: access1.model, messages: [{ role: "user", content: "hi" }] }),
  });
  assert.equal(blockedV1.status, 429);
  const blockedBody = await blockedV1.json();
  assert.equal(blockedBody.error.code, "DEMO_HOSTED_QUOTA_EXHAUSTED");

  // Visitor 2 on same IP gets 1 more call (network limit 3), then 2nd call hits network daily limit.
  await fetch(`${origin}/api/demo/model/hosted`, {
    method: "POST",
    headers: { "x-test-visitor": v2.id, "content-type": "application/json" },
    body: "{}",
  });
  const access2 = gateway.modelAccess(v2);
  const okV2 = await fetch(`${access2.baseURL}/chat/completions`, {
    method: "POST",
    headers: { authorization: `Bearer ${access2.key}`, "content-type": "application/json" },
    body: JSON.stringify({ model: access2.model, messages: [{ role: "user", content: "hi" }] }),
  });
  assert.equal(okV2.status, 200);
  const blockedNet = await fetch(`${access2.baseURL}/chat/completions`, {
    method: "POST",
    headers: { authorization: `Bearer ${access2.key}`, "content-type": "application/json" },
    body: JSON.stringify({ model: access2.model, messages: [{ role: "user", content: "hi" }] }),
  });
  assert.equal(blockedNet.status, 429);

  // Visitor 1 switches seamlessly to BYOK and succeeds immediately despite hosted exhaustion!
  const putByok = await fetch(`${origin}/api/demo/model`, {
    method: "PUT",
    headers: { "x-test-visitor": v1.id, "content-type": "application/json" },
    body: JSON.stringify({
      baseURL: "https://api-inference.modelscope.cn/v1",
      model: "Qwen/Qwen2.5-72B-Instruct",
      contextWindow: 128000,
    }),
  });
  assert.equal(putByok.status, 200);
  const byokState = await putByok.json();
  assert.equal(byokState.mode, "byok");
  const byokAccess = gateway.modelAccess(v1);
  assert.equal(byokAccess.mode, "byok");

  const callPromise = fetch(`${byokAccess.baseURL}/chat/completions`, {
    method: "POST",
    headers: { authorization: `Bearer ${byokAccess.key}`, "content-type": "application/json" },
    body: JSON.stringify({ model: byokAccess.model, messages: [{ role: "user", content: "byok" }] }),
  });
  const pendingRes = await fetch(`${origin}/api/demo/model/requests`, {
    headers: { "x-test-visitor": v1.id },
  });
  const { requests } = await pendingRes.json();
  assert.equal(requests.length, 1);
  await fetch(`${origin}/api/demo/model/requests/${requests[0].id}/authorize`, {
    method: "POST",
    headers: { "x-test-visitor": v1.id, "content-type": "application/json" },
    body: JSON.stringify({ apiKey: "visitor-own-key" }),
  });
  const byokResult = await callPromise;
  assert.equal(byokResult.status, 200);
});

test("optional Turnstile verification gates hosted trial activation once per visitor session", async (t) => {
  let verifyCalls = 0;
  const config = createTempConfig({
    turnstileSiteKey: "site-key-test",
    turnstileSecretKey: "secret-key-test",
  });
  const { origin, registry } = await startHarness(t, config, {
    transport: async () => makeOkResponse("ok", 50),
    turnstileFetch: async (_url, init) => {
      verifyCalls += 1;
      const body = String(init.body);
      const ok = body.includes("response=valid-token");
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: ok }),
      };
    },
  });

  const { visitor } = registry.reserve("c".repeat(43), "198.51.100.22");
  const missingToken = await fetch(`${origin}/api/demo/model/hosted`, {
    method: "POST",
    headers: { "x-test-visitor": visitor.id, "content-type": "application/json" },
    body: JSON.stringify({}),
  });
  assert.equal(missingToken.status, 400);
  assert.equal((await missingToken.json()).code, "DEMO_TURNSTILE_REQUIRED");

  const badToken = await fetch(`${origin}/api/demo/model/hosted`, {
    method: "POST",
    headers: { "x-test-visitor": visitor.id, "content-type": "application/json" },
    body: JSON.stringify({ turnstileToken: "bad-token" }),
  });
  assert.equal(badToken.status, 403);
  assert.equal((await badToken.json()).code, "DEMO_TURNSTILE_FAILED");

  const okToken = await fetch(`${origin}/api/demo/model/hosted`, {
    method: "POST",
    headers: { "x-test-visitor": visitor.id, "content-type": "application/json" },
    body: JSON.stringify({ turnstileToken: "valid-token" }),
  });
  assert.equal(okToken.status, 200);
  const okBody = await okToken.json();
  assert.equal(okBody.hosted.turnstileRequired, false);
  assert.equal(verifyCalls, 2);

  // Re-activating within the same session does not re-call Turnstile.
  const second = await fetch(`${origin}/api/demo/model/hosted`, {
    method: "POST",
    headers: { "x-test-visitor": visitor.id, "content-type": "application/json" },
    body: JSON.stringify({}),
  });
  assert.equal(second.status, 200);
  assert.equal(verifyCalls, 2);
});

test("utc8Window calculates Beijing natural-day boundary cleanly", () => {
  const beforeMidnight = utc8Window(Date.parse("2026-12-11T15:59:00.000Z")); // 23:59 UTC+8
  const afterMidnight = utc8Window(Date.parse("2026-12-11T16:01:00.000Z")); // 00:01 UTC+8 next day
  assert.equal(beforeMidnight.dayKey, "2026-12-11");
  assert.equal(afterMidnight.dayKey, "2026-12-12");
});

test("hosted pool ignores 400/404 and client aborts without cooling down healthy providers", async (t) => {
  const pool = new HostedModelPool({
    hostedTrialEnabled: true,
    hostedProviders: [
      {
        id: "modelscope-primary",
        label: "ModelScope Primary",
        baseURL: "https://api-inference.modelscope.cn/v1",
        model: "Qwen/Qwen2.5-72B-Instruct",
        contextWindow: 128000,
        apiKey: "ms-secret-primary-key",
        dailyRequestLimit: 10,
        dailyTokenLimit: 100000,
        priority: 1,
      },
    ],
  });
  pool.markFailure("modelscope-primary", 400);
  pool.markFailure("modelscope-primary", 404);
  pool.markFailure("modelscope-primary", 400);
  assert.equal(pool.cooldownUntil("modelscope-primary"), 0);

  const config = createTempConfig({
    hostedProviders: [
      {
        id: "only-provider",
        label: "Only Provider",
        baseURL: "https://api-inference.modelscope.cn/v1",
        model: "Qwen/Qwen2.5-72B-Instruct",
        contextWindow: 128000,
        apiKey: "only-key",
        dailyRequestLimit: 100,
        dailyTokenLimit: 1000000,
        priority: 1,
      },
    ],
  });
  const { origin, registry, gateway } = await startHarness(t, config, {
    transport: async (_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
    }),
  });
  const { visitor } = registry.reserve("d".repeat(43), "198.51.100.33");
  await fetch(`${origin}/api/demo/model/hosted`, {
    method: "POST",
    headers: { "x-test-visitor": visitor.id, "content-type": "application/json" },
    body: "{}",
  });
  const access = gateway.modelAccess(visitor);
  for (let i = 0; i < 4; i++) {
    const abortCtrl = new AbortController();
    const pending = fetch(`${access.baseURL}/chat/completions`, {
      method: "POST",
      headers: { authorization: `Bearer ${access.key}`, "content-type": "application/json" },
      body: JSON.stringify({ model: access.model, messages: [{ role: "user", content: "中文提示".repeat(500) }] }),
      signal: abortCtrl.signal,
    }).catch(() => {});
    setTimeout(() => abortCtrl.abort(), 15);
    await pending;
  }
  await new Promise((r) => setTimeout(r, 30));
  const summary = gateway.hostedAdminSummary();
  assert.equal(summary.providers[0].cooldownUntil, null);
});

test("serveStatic conditionally allows Cloudflare Turnstile in CSP only when Turnstile is configured", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "demo-csp-"));
  const clientDir = path.join(dir, "client");
  const adminPath = path.join(dir, "admin.html");
  fs.mkdirSync(clientDir, { recursive: true });
  fs.writeFileSync(path.join(clientDir, "index.html"), "<!doctype html><html><body>ok</body></html>");
  fs.writeFileSync(adminPath, "<!doctype html><html><body>admin</body></html>");

  let activeConfig = { clientDir, adminPagePath: adminPath, turnstileSiteKey: "", turnstileSecretKey: "" };
  const server = http.createServer(async (req, res) => {
    await serveStatic(activeConfig, req, res, req.url);
  });
  server.keepAliveTimeout = 10;
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    server.closeIdleConnections?.();
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(() => resolve()));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const strictRes = await fetch(`${origin}/`);
  const strictCsp = strictRes.headers.get("content-security-policy");
  assert.ok(!strictCsp.includes("challenges.cloudflare.com"));

  activeConfig = { clientDir, adminPagePath: adminPath, turnstileSiteKey: "site-k", turnstileSecretKey: "sec-k" };
  const turnstileRes = await fetch(`${origin}/`);
  const turnstileCsp = turnstileRes.headers.get("content-security-policy");
  assert.ok(turnstileCsp.includes("script-src 'self' https://challenges.cloudflare.com"));
  assert.ok(turnstileCsp.includes("frame-src https://challenges.cloudflare.com"));

  // /demo-admin never relaxes CSP even when Turnstile is configured for visitors.
  const adminRes = await fetch(`${origin}/demo-admin`);
  const adminCsp = adminRes.headers.get("content-security-policy");
  assert.ok(!adminCsp.includes("challenges.cloudflare.com"));
});

test("hosted gateway forwards enable_thinking, applies provider defaultParams, omits max_tokens when absent, and migrates legacy hostedMaxOutputTokens policy", async (t) => {
  assert.throws(() => parseHostedProviders([{
    id: "bad-param",
    baseURL: "https://api-inference.modelscope.cn/v1",
    model: "deepseek-ai/DeepSeek-V4.1-Flash-1017",
    apiKey: "k",
    defaultParams: { unknown_key: true },
  }]));

  const seenBodies = [];
  const config = createTempConfig({
    hostedProviders: [
      {
        id: "modelscope-deepseek",
        label: "ModelScope DeepSeek",
        baseURL: "https://api-inference.modelscope.cn/v1",
        model: "deepseek-ai/DeepSeek-V4.1-Flash-1017",
        contextWindow: 128000,
        apiKey: "ms-key-123",
        dailyRequestLimit: 20,
        dailyTokenLimit: 500000,
        priority: 1,
        defaultParams: { enable_thinking: false },
      },
    ],
  });
  const { origin, registry, gateway } = await startHarness(t, config, {
    transport: async (_url, init) => {
      seenBodies.push(JSON.parse(init.body));
      return makeOkResponse("正文回复", 200);
    },
  });

  // Simulate an existing staging database that previously stored deprecated hostedMaxOutputTokens: 4096.
  const existing = JSON.parse(registry.db.prepare("SELECT settings FROM policy WHERE id=1").get().settings);
  registry.db.prepare("UPDATE policy SET settings = ? WHERE id = 1").run(JSON.stringify({ ...existing, hostedMaxOutputTokens: 4096 }));
  const migratedPolicy = registry.getPolicy();
  assert.equal("hostedMaxOutputTokens" in migratedPolicy, false);

  const { visitor } = registry.reserve("e".repeat(43), "198.51.100.44");
  const activateRes = await fetch(`${origin}/api/demo/model/hosted`, {
    method: "POST",
    headers: { "x-test-visitor": visitor.id, "content-type": "application/json" },
    body: "{}",
  });
  assert.equal(activateRes.status, 200);
  const activated = await activateRes.json();
  assert.equal(activated.hosted.maxOutputTokens, null);

  const access = gateway.modelAccess(visitor);
  // Request without max_tokens or enable_thinking: inherits provider defaultParams and omits max_tokens.
  const res1 = await fetch(`${access.baseURL}/chat/completions`, {
    method: "POST",
    headers: { authorization: `Bearer ${access.key}`, "content-type": "application/json" },
    body: JSON.stringify({ model: access.model, messages: [{ role: "user", content: "生成方向" }] }),
  });
  assert.equal(res1.status, 200);
  assert.equal(seenBodies[0].enable_thinking, false);
  assert.equal("max_tokens" in seenBodies[0], false);

  // Explicit enable_thinking and large max_tokens pass through untouched.
  const res2 = await fetch(`${access.baseURL}/chat/completions`, {
    method: "POST",
    headers: { authorization: `Bearer ${access.key}`, "content-type": "application/json" },
    body: JSON.stringify({
      model: access.model,
      messages: [{ role: "user", content: "生成多方向" }],
      enable_thinking: true,
      max_tokens: 24576,
    }),
  });
  assert.equal(res2.status, 200);
  assert.equal(seenBodies[1].enable_thinking, true);
  assert.equal(seenBodies[1].max_tokens, 24576);
});

test("cross-origin hosted failover strips primary thinking controls and applies backup defaultParams", async (t) => {
  const seen = [];
  const config = createTempConfig({
    hostedProviders: [
      {
        id: "modelscope-primary",
        label: "ModelScope Primary",
        baseURL: "https://api-inference.modelscope.cn/v1",
        model: "deepseek-ai/DeepSeek-V4.1-Flash-1017",
        contextWindow: 128000,
        apiKey: "ms-primary-key",
        dailyRequestLimit: 10,
        dailyTokenLimit: 200000,
        priority: 1,
      },
      {
        id: "backup-deepseek",
        label: "Backup DeepSeek",
        baseURL: "https://api.backup-deepseek.example/v1",
        model: "deepseek-v4.1-flash",
        contextWindow: 128000,
        apiKey: "backup-key",
        dailyRequestLimit: 10,
        dailyTokenLimit: 200000,
        priority: 2,
        defaultParams: { thinking: { type: "disabled" } },
      },
    ],
  });
  const { origin, registry, gateway } = await startHarness(t, config, {
    transport: async (url, init) => {
      seen.push({ url, body: JSON.parse(init.body) });
      if (url.includes("modelscope")) {
        return { ok: false, status: 429, headers: new Headers(), body: null };
      }
      return makeOkResponse("备用源响应", 150);
    },
  });

  const { visitor } = registry.reserve("f".repeat(43), "198.51.100.55");
  await fetch(`${origin}/api/demo/model/hosted`, {
    method: "POST",
    headers: { "x-test-visitor": visitor.id, "content-type": "application/json" },
    body: "{}",
  });
  const access = gateway.modelAccess(visitor);
  const res = await fetch(`${access.baseURL}/chat/completions`, {
    method: "POST",
    headers: { authorization: `Bearer ${access.key}`, "content-type": "application/json" },
    body: JSON.stringify({
      model: access.model,
      messages: [{ role: "user", content: "生成方向" }],
      enable_thinking: false,
    }),
  });
  assert.equal(res.status, 200);
  assert.equal(seen.length, 2);
  assert.equal(seen[0].body.enable_thinking, false);
  assert.equal("enable_thinking" in seen[1].body, false);
  assert.deepEqual(seen[1].body.thinking, { type: "disabled" });
});

test("hosted SSE settles trailing usage inside guard.tail, no-space data frames, prompt+completion, and falls back to actual text when usage is omitted", async (t) => {
  let callIndex = 0;
  const config = createTempConfig({
    hostedVisitorDailyRequests: 25,
    hostedVisitorDailyTokens: 300000,
    hostedNetworkDailyTokens: 600000,
    hostedProviders: [
      {
        id: "modelscope-stream",
        label: "ModelScope",
        baseURL: "https://api-inference.modelscope.cn/v1",
        model: "Qwen/Qwen2.5-72B-Instruct",
        contextWindow: 128000,
        // Long key ensures the trailing SSE usage frame lands inside responseGuard's tail buffer.
        apiKey: "ms-very-long-secret-api-key-that-holds-trailing-sse-usage-bytes-1234567890",
        dailyRequestLimit: 100,
        dailyTokenLimit: 1000000,
        priority: 1,
      },
    ],
  });
  const { origin, registry, gateway } = await startHarness(t, config, {
    transport: async () => {
      callIndex += 1;
      if (callIndex === 1) {
        // No space after "data:" and prompt_tokens + completion_tokens (no total_tokens), at tail without trailing newline.
        const sse = [
          'data:{"choices":[{"delta":{"content":"雨夜里的灯塔。"}}]}\n\n',
          'data:{"choices":[],"usage":{"prompt_tokens":320,"completion_tokens":80}}',
        ].join("");
        return {
          ok: true,
          status: 200,
          headers: new Headers({ "content-type": "text/event-stream" }),
          body: (async function* () {
            yield Buffer.from(sse, "utf8");
          })(),
        };
      }
      // Second call: completed 200 OK stream with NO usage field at all; should settle from actual input+output instead of inflated 2048 floor.
      const sseNoUsage = 'data: {"choices":[{"delta":{"content":"简短回复"}}]}\n\ndata: [DONE]\n\n';
      return {
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "text/event-stream" }),
        body: (async function* () {
          yield Buffer.from(sseNoUsage, "utf8");
        })(),
      };
    },
  });

  const { visitor } = registry.reserve("g".repeat(43), "198.51.100.77");
  await fetch(`${origin}/api/demo/model/hosted`, {
    method: "POST",
    headers: { "x-test-visitor": visitor.id, "content-type": "application/json" },
    body: "{}",
  });
  const access = gateway.modelAccess(visitor);

  const res1 = await fetch(`${access.baseURL}/chat/completions`, {
    method: "POST",
    headers: { authorization: `Bearer ${access.key}`, "content-type": "application/json" },
    body: JSON.stringify({ model: access.model, stream: true, messages: [{ role: "user", content: "写一句开场" }] }),
  });
  assert.equal(res1.status, 200);
  await res1.text();

  const status1 = await (await fetch(`${origin}/api/demo/model`, {
    headers: { "x-test-visitor": visitor.id },
  })).json();
  assert.equal(status1.hosted.visitorDailyTokens, 300000);
  assert.equal(status1.hosted.visitorUsedTokens, 400);
  assert.equal(status1.hosted.visitorRemainingTokens, 299600);

  const res2 = await fetch(`${access.baseURL}/chat/completions`, {
    method: "POST",
    headers: { authorization: `Bearer ${access.key}`, "content-type": "application/json" },
    body: JSON.stringify({ model: access.model, stream: true, messages: [{ role: "user", content: "继续" }] }),
  });
  assert.equal(res2.status, 200);
  await res2.text();

  const status2 = await (await fetch(`${origin}/api/demo/model`, {
    headers: { "x-test-visitor": visitor.id },
  })).json();
  assert.equal(status2.hosted.visitorUsedRequests, 2);
  // Fallback settlement uses actual input + output text rather than keeping the 2048-token pre-reservation floor.
  assert.ok(status2.hosted.visitorUsedTokens > 400 && status2.hosted.visitorUsedTokens < 1000,
    `expected actual-text fallback settlement, got ${status2.hosted.visitorUsedTokens}`);

  // When token quota runs out while requests remain, error explicitly cites insufficient Token quota.
  registry.setPolicy({ hostedVisitorDailyTokens: status2.hosted.visitorUsedTokens + 50 });
  const tokenBlocked = await fetch(`${access.baseURL}/chat/completions`, {
    method: "POST",
    headers: { authorization: `Bearer ${access.key}`, "content-type": "application/json" },
    body: JSON.stringify({ model: access.model, stream: true, messages: [{ role: "user", content: "再来一章" }] }),
  });
  assert.equal(tokenBlocked.status, 429);
  const blockedPayload = await tokenBlocked.json();
  assert.equal(blockedPayload.error.code, "DEMO_HOSTED_TOKEN_QUOTA_EXHAUSTED");
  assert.match(blockedPayload.error.message, /Token/);
});
