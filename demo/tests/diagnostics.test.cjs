"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtemp, mkdir, writeFile } = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { startGateway } = require("../src/control/index.cjs");
const { loadConfig } = require("../src/config.cjs");
const { childEnvironment } = require("../src/sandboxes/runtime.cjs");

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
