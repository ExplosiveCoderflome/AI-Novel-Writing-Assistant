"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { randomBytes } = require("node:crypto");
const { loadConfig } = require("../src/config.cjs");
const { startDemo } = require("../src/start.cjs");
const { verifyTemplate } = require("../src/build/template.cjs");

function request(runtime, route, cookie, options = {}) {
  return fetch(runtime.url + route, {
    ...options,
    signal: AbortSignal.timeout(60000),
    headers: { origin: runtime.url, ...(cookie ? { cookie } : {}), ...options.headers },
  });
}

async function createSession(runtime) {
  const status = await request(runtime, "/api/demo/status");
  assert.equal(status.status, 200);
  const statusBody = await status.json();
  assert.equal(statusBody.demo, true);
  assert.equal(statusBody.showcaseOnly, true);
  assert.equal(statusBody.aiEnabled, false);
  assert.equal(statusBody.exportEnabled, false);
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

test("showcase sandbox: key-free browsing of all novel layers, isolated editable copy, nightly wipe reset, and strict AI/export/traversal blocks", { timeout: 120000 }, async t => {
  const base = loadConfig({});
  if (!fs.existsSync(base.serverEntry) || !fs.existsSync(base.templatePath)) {
    assert.fail("缺少 Demo 构建产物。请先运行 pnpm build:demo。");
  }
  verifyTemplate(base);

  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "ai-novel-demo-showcase-e2e-"));
  const adminToken = randomBytes(24).toString("hex");
  const config = {
    ...base,
    host: "127.0.0.1",
    port: 0,
    dataDir,
    adminToken,
    maxSandboxes: 6,
    maxActiveRuntimes: 3,
    maxCreatesPerIp: 10,
    maxSpacesPerNetwork: 10,
    maxRuntimesPerNetwork: 3,
    idleMs: 120000,
    sessionTtlMs: 3600000,
    cookieSecure: false,
  };
  const runtime = await startDemo(config);
  t.after(async () => {
    await runtime.close();
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  // 1. Key-free visitor entry sees the complete pre-seeded novel & every layer.
  const alice = await createSession(runtime);
  const bob = await createSession(runtime);

  const listed = await jsonOk(await request(runtime, "/api/novels", alice.cookie));
  const sample = listed.items.find(book => book.id === "demo-sample-novel-zh");
  assert.ok(sample, "pre-seeded Chinese sample novel should be visible immediately without API Key");

  const detail = await jsonOk(await request(runtime, `/api/novels/${sample.id}`, alice.cookie));
  assert.ok(detail.world, "world layer should load");
  assert.ok(detail.characters.length >= 3, "character layer should load");
  assert.ok(detail.chapters.length >= 3, "chapter layer should load");

  const volumes = await jsonOk(await request(runtime, `/api/novels/${sample.id}/volumes`, alice.cookie));
  assert.ok(volumes && Array.isArray(volumes.volumes) && volumes.volumes.length >= 1, "volume/outline layer should load");

  const payoffLedger = await jsonOk(await request(runtime, `/api/novels/${sample.id}/payoff-ledger`, alice.cookie));
  assert.ok(Array.isArray(payoffLedger.items) && payoffLedger.items.length >= 2, "payoff ledger layer should load without LLM sync");

  const styleProfiles = await jsonOk(await request(runtime, "/api/style-profiles", alice.cookie));
  assert.ok(Array.isArray(styleProfiles) && styleProfiles.length >= 1, "style engine samples should load");

  const styleBindings = await jsonOk(await request(runtime, `/api/style-bindings?targetType=novel&targetId=${sample.id}`, alice.cookie));
  assert.ok(Array.isArray(styleBindings) && styleBindings.length >= 1, "sample novel style binding should load");

  // 2. Editable isolated sandbox: Alice edits Chapter 1, persists on re-read, Bob remains untouched.
  const ch1 = detail.chapters[0];
  const originalContent = ch1.content;
  const editedContent = originalContent + "\n\n【访客沙盒编辑验收标记】";
  const saveRes = await request(runtime, `/api/novels/${sample.id}/chapters/${ch1.id}`, alice.cookie, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: ch1.title, content: editedContent }),
  });
  assert.equal(saveRes.status, 200, "manual chapter save must succeed inside visitor sandbox");

  const aliceReload = await jsonOk(await request(runtime, `/api/novels/${sample.id}/chapters/${ch1.id}`, alice.cookie));
  assert.equal(aliceReload.content, editedContent, "edited chapter must persist on reload");

  const bobChapter = await jsonOk(await request(runtime, `/api/novels/${sample.id}/chapters/${ch1.id}`, bob.cookie));
  assert.equal(bobChapter.content, originalContent, "another visitor's sandbox must stay completely isolated");

  // 3. Direct AI generation and model configuration endpoints are rejected server-side.
  for (const [method, route, body] of [
    ["GET", "/api/demo/model", undefined],
    ["PUT", "/api/demo/model", { baseURL: "https://api.deepseek.com/v1", model: "deepseek-chat", contextWindow: 65536 }],
    ["POST", "/api/title-library/generate", { mode: "brief", brief: "test", count: 3 }],
    ["POST", "/api/novels", { title: "禁止新建" }],
    ["POST", `/api/novels/${sample.id}/chapters/${ch1.id}/generate`, {}],
    ["POST", "/api/director-next/commands", { type: "start" }],
    ["POST", "/api/llm/test", { provider: "deepseek" }],
  ]) {
    const res = await request(runtime, route, alice.cookie, {
      method,
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    assert.equal(res.status, 403, `${method} ${route} must be rejected with 403`);
    const json = await res.json();
    assert.equal(json.code, "DEMO_AI_DISABLED", `${method} ${route} must return DEMO_AI_DISABLED`);
  }

  // 4. Exports and comic path traversal payloads are strictly unreachable.
  for (const route of [
    `/api/novels/${sample.id}/export?format=txt`,
    `/api/novels/${sample.id}/export-saved-draft`,
    `/api/worlds/${detail.world.id}/export`,
    "/api/diagnostics/export",
    "/api/comic/export-jobs/job1/artifacts/ep1.png",
    "/api/comic/export-jobs/..%2f..%2fetc/artifacts/passwd",
    "/api/comic/export-jobs/..%2f..%2fetc/archive",
  ]) {
    const res = await request(runtime, route, alice.cookie);
    assert.ok(res.status === 400 || res.status === 403, `${route} must be rejected (got ${res.status})`);
  }

  // 5. Manual wipe resets all sandboxes back to the clean pre-seeded novel.
  const wipeRes = await request(runtime, "/api/demo/admin/wipe", null, {
    method: "POST",
    headers: { authorization: `Bearer ${adminToken}` },
  });
  assert.equal(wipeRes.status, 200);
  assert.equal((await request(runtime, "/api/novels", alice.cookie)).status, 401, "wiped session must expire");

  const charlie = await createSession(runtime);
  const restored = await jsonOk(await request(runtime, `/api/novels/${sample.id}/chapters/${ch1.id}`, charlie.cookie));
  assert.equal(restored.content, originalContent, "fresh visitor after wipe must see original pre-seeded content");
});
