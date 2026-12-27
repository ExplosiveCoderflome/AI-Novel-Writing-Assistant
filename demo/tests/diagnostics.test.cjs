"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtemp, mkdir, writeFile } = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { startGateway } = require("../src/control/index.cjs");
const { loadConfig } = require("../src/config.cjs");
const { childEnvironment } = require("../src/sandboxes/runtime.cjs");
const { initDemoSentry, closeDemoSentry } = require("../src/control/diagnostics.cjs");

test("demo childEnvironment forwards only non-empty SENTRY_* configuration", () => {
  const prev = {
    SENTRY_DSN: process.env.SENTRY_DSN,
    SENTRY_ENVIRONMENT: process.env.SENTRY_ENVIRONMENT,
    SENTRY_RELEASE: process.env.SENTRY_RELEASE,
    SENTRY_TRACES_SAMPLE_RATE: process.env.SENTRY_TRACES_SAMPLE_RATE,
  };
  try {
    process.env.SENTRY_DSN = "https://examplePublicKey@o0.ingest.sentry.io/0";
    process.env.SENTRY_ENVIRONMENT = "demo";
    delete process.env.SENTRY_RELEASE;
    process.env.SENTRY_TRACES_SAMPLE_RATE = "0.05";
    const env = childEnvironment(
      { directory: os.tmpdir(), databasePath: path.join(os.tmpdir(), "ws.db") },
      null,
      "access",
    );
    assert.equal(env.SENTRY_DSN, "https://examplePublicKey@o0.ingest.sentry.io/0");
    assert.equal(env.SENTRY_ENVIRONMENT, "demo");
    assert.equal(env.SENTRY_TRACES_SAMPLE_RATE, "0.05");
    assert.equal(Object.hasOwn(env, "SENTRY_RELEASE"), false);
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test("demo gateway health endpoint and admin sentry-test protection", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "anw-demo-diag-"));
  const config = {
    ...loadConfig({}),
    port: 0,
    dataDir,
    clientDir: path.join(dataDir, "client"),
    adminToken: "demo-admin-secret-token-for-diagnostics-test",
  };
  await mkdir(config.clientDir);
  await writeFile(path.join(config.clientDir, "index.html"), "demo");
  const manager = { async close() {} };
  const gateway = await startGateway(config, { manager });
  t.after(gateway.close);

  const healthRes = await fetch(`${gateway.url}/api/health`);
  assert.equal(healthRes.status, 200);
  const health = await healthRes.json();
  assert.equal(health.success, true);
  assert.equal(health.demo, true);
  assert.equal(health.status, "ok");
  assert.equal(typeof health.uptimeSeconds, "number");

  const forbiddenRes = await fetch(`${gateway.url}/api/demo/admin/sentry-test`, {
    method: "POST",
    headers: { origin: gateway.url },
  });
  assert.equal(forbiddenRes.status, 403);

  const unconfiguredRes = await fetch(`${gateway.url}/api/demo/admin/sentry-test`, {
    method: "POST",
    headers: {
      origin: gateway.url,
      authorization: `Bearer ${config.adminToken}`,
    },
  });
  assert.equal(unconfiguredRes.status, 503);
  const body = await unconfiguredRes.json();
  assert.equal(body.code, "DEMO_SENTRY_NOT_CONFIGURED");
});

test("demo sentry aligns excluded integrations and strips uncaught prose/prompts", async (t) => {
  let capturedOptions = null;
  const fakeSentry = {
    getDefaultIntegrations: () => [
      { name: "OnUncaughtException" },
      { name: "NodeFetch" },
      { name: "ChildProcess" },
      { name: "ConversationId" },
      { name: "Http" },
      { name: "Modules" },
    ],
    NodeClient: class {
      constructor(options) {
        capturedOptions = options;
      }
      init() {}
      close() { return Promise.resolve(true); }
    },
    Scope: class {
      setClient() {}
      setTag() {}
    },
    makeNodeTransport: () => ({ send: async () => ({ statusCode: 200 }), flush: async () => true }),
    defaultStackParser: () => [],
  };

  t.after(() => closeDemoSentry());

  const initResult = initDemoSentry({}, {
    env: { SENTRY_DSN: "https://examplePublicKey@o0.ingest.sentry.io/0", SENTRY_ENVIRONMENT: "demo" },
    sentry: fakeSentry,
  });
  assert.equal(initResult.configured, true);
  assert.deepEqual(capturedOptions.integrations.map((item) => item.name), ["OnUncaughtException"]);

  const sanitized = capturedOptions.beforeSend({
    message: "林晚推开青铜古门 SYSTEM_PROMPT: DEMO_SECRET",
    exception: {
      values: [{ type: "Error", value: "林晚推开青铜古门 SYSTEM_PROMPT: DEMO_SECRET" }],
    },
    tags: { app_component: "demo-gateway" },
  });
  const serialized = JSON.stringify(sanitized);
  assert.equal(serialized.includes("林晚推开青铜古门"), false);
  assert.equal(serialized.includes("DEMO_SECRET"), false);
  assert.match(serialized, /Demo gateway error/);
});

test("demo gateway proxies diagnostics send-once and feedback for authenticated sessions and rejects unauthenticated or cross-origin calls", async (t) => {
  const http = require("node:http");
  const upstreamCalls = [];
  const upstream = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    upstreamCalls.push({
      method: req.method,
      url: req.url,
      body: Buffer.concat(chunks).toString("utf8"),
    });
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ success: true, data: { sent: false, reason: "sentry_not_configured" } }));
  });
  await new Promise((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  const upstreamPort = upstream.address().port;
  t.after(() => new Promise((resolve) => upstream.close(resolve)));

  const dataDir = await mkdtemp(path.join(os.tmpdir(), "anw-demo-diag-proxy-"));
  const config = {
    ...loadConfig({}),
    port: 0,
    dataDir,
    clientDir: path.join(dataDir, "client"),
    adminToken: "demo-admin-secret-token-for-diagnostics-proxy",
  };
  await mkdir(config.clientDir);
  await writeFile(path.join(config.clientDir, "index.html"), "demo");
  const manager = {
    async provision() {},
    async acquire() {
      return {
        port: upstreamPort,
        accessToken: "internal-sandbox-token",
        release() {},
      };
    },
    async close() {},
  };
  const gateway = await startGateway(config, { manager });
  t.after(gateway.close);

  // Unauthenticated request -> 401
  const unauthRes = await fetch(`${gateway.url}/api/diagnostics/send-once`, {
    method: "POST",
    headers: { origin: gateway.url, "content-type": "application/json" },
    body: JSON.stringify({ source: "error_guidance" }),
  });
  assert.equal(unauthRes.status, 401);

  // Cross-origin request -> 403
  const crossRes = await fetch(`${gateway.url}/api/diagnostics/feedback`, {
    method: "POST",
    headers: { origin: "https://evil.example", "content-type": "application/json" },
    body: JSON.stringify({ description: "cross origin test" }),
  });
  assert.equal(crossRes.status, 403);

  // Create visitor session via same-origin POST
  const sessionRes = await fetch(`${gateway.url}/api/demo/sessions`, {
    method: "POST",
    headers: { origin: gateway.url },
  });
  assert.equal(sessionRes.status, 201);
  const cookieHeader = sessionRes.headers.get("set-cookie").split(";")[0];

  for (const endpoint of ["/api/diagnostics/send-once", "/api/diagnostics/feedback"]) {
    const res = await fetch(`${gateway.url}${endpoint}`, {
      method: "POST",
      headers: {
        origin: gateway.url,
        cookie: cookieHeader,
        "content-type": "application/json",
      },
      body: JSON.stringify(
        endpoint.endsWith("feedback")
          ? { description: "Demo user bug feedback test" }
          : { source: "api_error_toast" },
      ),
    });
    assert.equal(res.status, 200, `Expected 200 for ${endpoint}`);
  }
  assert.deepEqual(
    upstreamCalls.map((c) => `${c.method} ${c.url}`),
    ["POST /api/diagnostics/send-once", "POST /api/diagnostics/feedback"],
  );
});
