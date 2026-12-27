"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { mkdtemp, mkdir, writeFile } = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { setTimeout: delay } = require("node:timers/promises");
const { Registry, startGateway } = require("../src/control/index.cjs");
const { loadConfig } = require("../src/config.cjs");

async function fixture(t, overrides = {}) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "novel-demo-control-"));
  const config = { ...loadConfig({}), port: 0, dataDir, clientDir: path.join(dataDir, "client"),
    adminToken: "integration-test-admin-secret", ...overrides };
  await mkdir(config.clientDir);
  await writeFile(path.join(config.clientDir, "index.html"), "public application");
  const instances = new Map();
  let releases = 0;
  let streamGone;
  const upstreamDisconnected = new Promise(resolve => { streamGone = resolve; });
  const manager = {
    async provision(visitor) {
      await delay(12);
      const accessToken = "private-" + visitor.id;
      const server = http.createServer((req, res) => {
        if (req.headers.authorization !== "Bearer " + accessToken) { res.writeHead(401); res.end(); return; }
        if (req.url === "/api/events") {
          res.writeHead(200, { "content-type": "text/event-stream" });
          res.write("data: ready\n\n");
          res.once("close", streamGone);
        } else {
          res.setHeader("set-cookie", "child=example");
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify({ visitorId: visitor.id, cookie: req.headers.cookie ?? null }));
        }
      });
      await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
      instances.set(visitor.id, { server, accessToken });
    },
    async acquire(visitor) {
      const { server, accessToken } = instances.get(visitor.id);
      return { port: server.address().port, accessToken, release() { releases++; } };
    },
    async close() {
      await Promise.all([...instances.values()].map(({ server }) => new Promise(resolve => {
        server.close(resolve);
        server.closeAllConnections();
      })));
    },
  };
  const gateway = await startGateway(config, { manager, modelHandler: async (_req, res) => { res.writeHead(204); res.end(); } });
  t.after(gateway.close);
  const { url } = gateway;
  function request(route, init = {}) { return fetch(url + route, init); }
  function create(cookieHeader) {
    return request("/api/demo/sessions", { method: "POST", headers: { origin: url, ...(cookieHeader ? { cookie: cookieHeader } : {}) } });
  }
  return { ...gateway, config, manager, instances, request, create, releases: () => releases, upstreamDisconnected };
}

function credential(response, name) {
  return response.headers.getSetCookie().find(line => line.startsWith(name + "=")).split(";")[0];
}

test("并发创建复用同一访客，独立会话代理凭据、SPA、配额及内部模型入口", async t => {
  const f = await fixture(t, { maxSandboxes: 2 });
  const initial = await f.request("/api/demo/status");
  assert.equal((await initial.json()).hasSession, false);
  const pre = credential(initial, "ai_novel_demo_boot");
  const [first, replay] = await Promise.all([f.create(pre), f.create(pre)]);
  assert.deepEqual([first.status, replay.status].sort(), [200, 201]);
  const firstStatus = await first.json();
  assert.equal(firstStatus.visitorId, (await replay.json()).visitorId);
  assert.equal(f.instances.size, 0, "starting an empty session allocates no database");
  const a = credential(first, "ai_novel_demo");
  const cookieLine = first.headers.getSetCookie()[0];
  assert.match(cookieLine, /HttpOnly/);
  assert.match(cookieLine, /SameSite=Strict/);
  const stored = f.registry.getVisitor(firstStatus.visitorId);
  assert.equal(stored.databasePath, path.join(f.config.dataDir, "sandboxes", stored.id, "workspace.db"));
  assert.equal(stored.tokenHash, undefined);
  const second = await f.create();
  const b = credential(second, "ai_novel_demo");
  const bStatus = await second.json();
  assert.notEqual(firstStatus.visitorId, bStatus.visitorId);
  const staleWrite = await f.request("/api/novels", { method: "POST", headers: {
    cookie: a, origin: f.url, "x-demo-visitor": bStatus.visitorId,
  } });
  assert.equal(staleWrite.status, 409);
  assert.equal((await staleWrite.json()).code, "DEMO_SESSION_CHANGED");
  const staleStream = await f.request("/api/events?demoVisitorId=" + bStatus.visitorId, { headers: { cookie: a } });
  assert.equal(staleStream.status, 409);
  for (const [cookie, id] of [[a, firstStatus.visitorId], [b, bStatus.visitorId]]) {
    const response = await f.request("/api/novels", { headers: { cookie, authorization: "Bearer browser" } });
    assert.deepEqual(await response.json(), { visitorId: id, cookie: null });
    assert.equal(response.headers.get("set-cookie"), null);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
  }
  const extra = credential(await f.create(), "ai_novel_demo");
  const capacity = await f.request("/api/novels", {headers: {cookie: extra}});
  assert.equal(capacity.status, 503);
  assert.ok(capacity.headers.get("retry-after"));
  assert.equal((await f.create(a)).status, 200);
  assert.equal((await f.request("/api/novels")).status, 401);
  assert.equal((await f.request("/api/access/session", { headers: { cookie: a } })).status, 404);
  assert.equal((await f.request("/api/demo/sessions", { method: "POST", headers: { origin: "https://another.example" } })).status, 403);
  assert.equal((await f.request("/internal/model/v1/models")).status, 204);
  assert.equal(await (await f.request("/novels/work")).text(), "public application");
  const head = await f.request("/novels/work", { method: "HEAD" });
  assert.equal(await head.text(), "");
});

test("SSE 首帧立即到达，关闭浏览器连接后关闭上游并仅归还一次实例", { timeout: 10000 }, async t => {
  const f = await fixture(t);
  const session = await f.create();
  const cookie = credential(session, "ai_novel_demo");
  const { visitorId } = await session.json();
  const abort = new AbortController();
  const response = await f.request("/api/events?demoVisitorId=" + visitorId, { headers: { cookie }, signal: abort.signal });
  assert.equal(response.headers.get("x-accel-buffering"), "no");
  const reader = response.body.getReader();
  assert.match(new TextDecoder().decode((await reader.read()).value), /data: ready/);
  assert.equal(f.releases(), 0);
  abort.abort();
  await f.upstreamDisconnected;
  assert.equal(f.releases(), 1);
});

test("注册创建限频，管理凭据与访客分开，限额动态应用且重启后保留", async t => {
  const f = await fixture(t, { maxCreatesPerIp: 1 });
  const cookie = credential(await f.create(), "ai_novel_demo");
  assert.equal((await f.create()).status, 429);
  const route = "/api/demo/admin/policy";
  assert.equal((await f.request(route, { headers: { cookie } })).status, 403);
  const admin = { authorization: "Bearer " + f.config.adminToken, origin: f.url, "content-type": "application/json" };
  assert.equal((await f.request(route, { method: "PUT", headers: admin, body: JSON.stringify({ dataDir: "." }) })).status, 400);
  const updated = await f.request(route, { method: "PUT", headers: admin, body: JSON.stringify({ maxCreatesPerIp: 2 }) });
  assert.equal((await updated.json()).policy.maxCreatesPerIp, 2);
  assert.equal((await f.create()).status, 201);
  await f.close();
  const restored = new Registry({ ...f.config, maxCreatesPerIp: 1 });
  try { assert.equal(restored.getPolicy().maxCreatesPerIp, 2); }
  finally { restored.close(); }
});

test("失败和过期空间释放在线名额，旧记录保留且不能再次访问", async t => {
  const f = await fixture(t, { maxSandboxes: 1, sessionTtlMs: 400 });
  const first = credential(await f.create(), "ai_novel_demo");
  const original = f.manager.provision;
  f.manager.provision = async () => { throw new Error("fixture"); };
  assert.equal((await f.request("/api/novels", {headers:{cookie:first}})).status, 503);
  f.manager.provision = original;
  const second = credential(await f.create(), "ai_novel_demo");
  assert.equal((await f.request("/api/novels", {headers:{cookie:second}})).status, 200);
  await delay(450);
  assert.equal((await f.request("/api/novels", {headers:{cookie:second}})).status, 401);
  const third = credential(await f.create(), "ai_novel_demo");
  assert.equal((await f.request("/api/novels", {headers:{cookie:third}})).status, 200);
  assert.equal(f.registry.db.prepare("SELECT count(*) AS n FROM visitors").get().n, 3);
});

test("复制尚未完成的库立即占用数据库名额", async t => {
  const f = await fixture(t, { maxSandboxes: 1, maxConcurrentProvisions: 2 });
  let entered, unlock;
  const started = new Promise(resolve => { entered = resolve; });
  const latch = new Promise(resolve => { unlock = resolve; });
  const original = f.manager.provision;
  f.manager.provision = async visitor => { entered(); await latch; await original(visitor); };
  const a = credential(await f.create(), "ai_novel_demo");
  const b = credential(await f.create(), "ai_novel_demo");
  const first = f.request("/api/novels", {headers:{cookie:a}});
  try {
    await started;
    const full = await f.request("/api/novels", {headers:{cookie:b}});
    assert.equal(full.status, 503);
    assert.equal((await full.json()).code, "DEMO_CAPACITY_FULL");
  } finally { unlock(); }
  assert.equal((await first).status, 200);
});

test("写入前检查访客存储，容量满仍能读取已有作品", async t => {
  const f = await fixture(t);
  const cookie = credential(await f.create(), "ai_novel_demo");
  f.manager.assertStorage = () => { throw Object.assign(new Error("full"), { statusCode: 507, code: "DEMO_STORAGE_LIMIT" }); };
  const write = await f.request("/api/novels", { method: "POST", headers: { cookie, origin: f.url } });
  assert.equal(write.status, 507);
  assert.equal(f.releases(), 0);
  assert.equal((await f.request("/api/novels", { headers: { cookie } })).status, 200);
});

test("request size, encoding, rate and concurrency are bounded before a child is acquired", async t => {
  const f = await fixture(t, {maxBusinessBytes: 16, requestsPerMinute: 4, concurrentRequests: 1});
  const cookie = credential(await f.create(), "ai_novel_demo");
  const headers = {cookie, origin:f.url};
  const post = body => f.request("/api/novels", {method:"POST", headers, body});
  assert.equal((await post("x".repeat(17))).status, 413);
  assert.equal((await f.request("/api/novels", {method:"POST", headers:{...headers,"content-encoding":"gzip"}, body:"x"})).status, 400);
  assert.equal((await f.request("/api/novels", {method:"POST", headers, body:require("node:stream").Readable.from(["x".repeat(10),"x".repeat(10)]), duplex:"half"})).status, 413);
  assert.equal(f.instances.size, 0);
  const controller = new AbortController();
  const stream = await f.request("/api/events", {headers, signal:controller.signal});
  assert.equal(stream.status, 200);
  assert.equal((await f.request("/api/novels",{headers})).status, 429);
  controller.abort();
  await f.upstreamDisconnected;
  assert.equal((await post("x")).status, 429);
});

test("only the configured peer can identify client networks and share public live seats", async t => {
  const f = await fixture(t, {trustedProxy:"127.0.0.1", maxSpacesPerNetwork:1});
  const make = ip => f.request("/api/demo/sessions",{method:"POST",headers:{origin:f.url,"x-real-ip":ip}});
  assert.equal((await make("2001:db8:100:1::1")).status,201);
  assert.equal((await make("2001:db8:100:1::2")).status,429);
  assert.equal((await make("2001:db8:100:2::1")).status,201);
  assert.equal((await f.create()).status,400);
  const {visitorNetwork} = require("../src/control/network.cjs");
  assert.equal(visitorNetwork({socket:{remoteAddress:"192.0.2.1"},headers:{"x-real-ip":"1.1.1.1"}},f.config),"192.0.2.1");
  assert.equal(f.instances.size,0);
});

test("public origin enforces Secure cookies, HSTS and a frame policy on HTML", async t => {
  const config=loadConfig({DEMO_PUBLIC_ORIGIN:"https://demo.example",DEMO_COOKIE_SECURE:"false"});
  const f=await fixture(t,{cookieSecure:config.cookieSecure,publicOrigin:config.publicOrigin});
  const res=await f.request("/api/demo/status");
  assert.match(res.headers.getSetCookie()[0], /; Secure/);
  const page=await f.request("/");
  assert.match(page.headers.get("content-security-policy"),/frame-ancestors 'none'/);
  assert.equal(page.headers.get("x-frame-options"),"DENY");
  assert.ok(page.headers.get("strict-transport-security"));
});

test("admin policy endpoint rate limits repeated invalid credentials per network", async t => {
  const f = await fixture(t);
  const bad = () => f.request("/api/demo/admin/policy", { headers: { authorization: "Bearer wrong-token" } });
  for (let i = 0; i < 5; i++) assert.equal((await bad()).status, 403);
  const limited = await bad();
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get("retry-after")) >= 1);
});

test("default business payload limit supports base64 assistant attachments within policy ceiling", () => {
  const { DEFAULT_POLICY, loadConfig } = require("../src/config.cjs");
  const { validatePatch } = require("../src/control/policy.cjs");
  const maxEncodedSingleImageBytes = Math.ceil((8 * 1024 * 1024 * 4) / 3) + 64 * 1024;
  assert.ok(DEFAULT_POLICY.maxBusinessBytes >= maxEncodedSingleImageBytes);
  assert.equal(validatePatch({ maxBusinessBytes: DEFAULT_POLICY.maxBusinessBytes }), true);
  assert.equal(validatePatch({ maxBusinessBytes: 20 * 1024 * 1024 + 1 }), false);
  const config = loadConfig({});
  assert.equal(config.maxAssistantTurnBytes, 32 * 1024 * 1024);
  assert.ok(config.maxAssistantTurnBytes >= 4 * 6 * 1024 * 1024);
});

test("assistant turn POST routes use maxAssistantTurnBytes while other business routes keep maxBusinessBytes", async t => {
  const f = await fixture(t, { maxBusinessBytes: 16, maxAssistantTurnBytes: 64 });
  const cookie = credential(await f.create(), "ai_novel_demo");
  const headers = { cookie, origin: f.url, "content-type": "application/json" };
  const body32 = JSON.stringify({ text: "a".repeat(21) });
  assert.equal(Buffer.byteLength(body32), 32);
  const body65 = "x".repeat(65);

  const regular = await f.request("/api/novels", { method: "POST", headers, body: body32 });
  assert.equal(regular.status, 413);

  const nonPost = await f.request("/api/outlines/o1/conversation/turns", { method: "PUT", headers, body: body32 });
  assert.equal(nonPost.status, 413);

  const assistantRoutes = [
    "/api/director-next/book-opening-agent/sessions/s1/messages",
    "/api/director-next/novels/n1/book-edit-agent/messages",
    "/api/outlines/o1/conversation/turns",
    "/api/outlines/o1/volumes/v1/conversation/turns",
    "/api/outlines/o1/chapters/c1/conversation/turns",
  ];
  for (const route of assistantRoutes) {
    assert.equal((await f.request(route, { method: "POST", headers, body: body32 })).status, 200, `expected 200 for ${route}`);
    assert.equal((await f.request(route, { method: "POST", headers, body: body65 })).status, 413, `expected 413 for oversized ${route}`);
  }
});
