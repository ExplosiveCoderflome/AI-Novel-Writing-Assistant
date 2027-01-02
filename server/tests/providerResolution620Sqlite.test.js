require("../scripts/testing/sqlite-preload.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { prisma } = require("../dist/db/prisma");
const { secretStore } = require("../dist/services/settings/secretStore");
const { registerModelCompatibilityRoutes } = require("../dist/llm/compatibility/http");
const { resolveLLMClientOptions, inspectProviderResolution, setProviderSecretCache, createLLMFromResolvedOptions,
  invalidateProviderSecretCache, reloadProviderSecretCache } = require("../dist/llm/factory");
const { attachLLMUsageTracking } = require("../dist/llm/usageTracking");
const { runWithInvocationUsageObserver } = require("../dist/platform/llm/usage");
const { projectInvocation } = require("../dist/platform/llm/usage/domain/invocationProjection");

const provider = "custom_diag_620";
const saved = {
  provider, displayName: "Test relay", key: "fake-private-value", model: "gpt-5",
  isActive: true, reasoningEnabled: false, authMode: "x-api-key",
  baseURL: "https://relay.example.com/tenant-private/v1?key=private-query",
};
const assertSafe = (value) => assert.doesNotMatch(JSON.stringify(value),
  /fake-private-value|private-query|tenant-private|private-body|private-error|primary-secret/);

test("#620 default preview is read-only, reflects actual cache and shows saved drift", async (t) => {
  let current = saved;
  t.mock.method(secretStore, "getProvider", async () => current);
  t.after(() => setProviderSecretCache(provider, null));
  const app = express();
  registerModelCompatibilityRoutes(app);
  const server = app.listen(0, "127.0.0.1");
  await require("node:events").once(server, "listening");
  t.after(() => server.close());
  const read = async () => {
    const response = await fetch("http://127.0.0.1:" + server.address().port + "/model-compat/" + provider + "/resolution");
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const body = await response.json();
    assertSafe(body);
    return body.data;
  };
  const cold = await read();
  assert.equal(cold.resolutionDiagnostics.source, "saved");
  assert.equal(cold.resolutionDiagnostics.authMode, "x-api-key");
  assert.equal(cold.resolutionDiagnostics.host, "relay.example.com");
  const { diagnosticHost, readResolution } = require("../dist/platform/llm/usage/domain/resolutionDiagnostics");
  const host = diagnosticHost("http://local_relay:8000/tenant-private?key=private-query");
  assert.equal(readResolution({ ...cold.resolutionDiagnostics, host }).host, "local_relay");
  assert.equal(readResolution({ ...cold.resolutionDiagnostics, host: "local_relay/path?query" }), undefined);
  assert.equal(cold.savedMatches, true);
  assert.equal((await read()).resolutionDiagnostics.source, "saved", "reading must not prime cache");
  const resolved = await resolveLLMClientOptions(provider);
  assert.equal(cold.model, resolved.model);
  assert.equal(cold.resolutionDiagnostics.protocol, resolved.requestProtocol);
  assert.equal(cold.resolutionDiagnostics.reasoningEnabled, resolved.reasoningEnabled);
  current = { ...saved, authMode: "none", model: "other-model" };
  const cached = await read();
  assert.equal(cached.resolutionDiagnostics.source, "cache");
  assert.ok(cached.resolutionDiagnostics.cachedAt);
  assert.equal(cached.savedMatches, false);
  assert.equal(cached.resolutionDiagnostics.authMode, resolved.authMode);
  assert.equal((await resolveLLMClientOptions(provider)).model, saved.model);
  await reloadProviderSecretCache(provider);
  const fresh = await read();
  assert.equal(fresh.savedMatches, true);
  assert.equal(fresh.resolutionDiagnostics.authMode, "none");
  assert.equal(fresh.model, current.model);
  invalidateProviderSecretCache(provider);
  assert.equal((await inspectProviderResolution(provider)).resolutionDiagnostics.source, "saved");
  assert.equal(await prisma.llmInvocationUsageRecord.count(), 0);
});

test("#620 journal keeps actual protocol and fallback outcome without error text or extra attempts", async (t) => {
  setProviderSecretCache(provider, { ...saved, requestProtocol: "openai_responses" });
  t.after(() => setProviderSecretCache(provider, null));
  const resolved = await resolveLLMClientOptions(provider, {
    fallbackUsed: true, routeDegraded: true, primaryErrorSummary: "primary-secret", executionMode: "structured",
  });
  const ids = [];
  const mock = {
    invoke: async () => { throw Object.assign(new Error("private-error"), { status: 429 }); },
    stream: async function* () {}, batch: async () => [],
  };
  const tracked = attachLLMUsageTracking(mock, resolved, [saved.key]);
  await runWithInvocationUsageObserver((entry) => { ids.push(entry.invocationId); }, async () => {
    await assert.rejects(tracked.invoke("private-body"), /private-error/);
  });
  assert.equal(ids.length, 1);
  const row = await prisma.llmInvocationUsageRecord.findUniqueOrThrow({ where: { id: ids[0] } });
  assertSafe(row);
  const item = projectInvocation(row);
  assert.deepEqual(item.budgetTrace, resolved.budgetTrace);
  assert.equal(item.status, "failed");
  assert.equal(item.resolutionDiagnostics.protocol, "openai_responses");
  assert.equal(item.resolutionDiagnostics.fallbackUsed, true);
  assert.equal(item.resolutionDiagnostics.routeDegraded, true);
  assert.equal(item.resolutionDiagnostics.failure, "request");
  assert.equal(item.resolutionDiagnostics.httpStatus, 429);
  const valid = { ...resolved.resolutionDiagnostics, nestedError: "private-error" };
  const parsed = projectInvocation({ ...row, status: "completed", structureStatus: "invalid",
    budgetTraceJson: JSON.stringify({ resolutionDiagnostics: valid }) });
  assertSafe(parsed);
  assert.equal(parsed.resolutionDiagnostics.failure, "structure");
  assert.equal(parsed.budgetTrace, null);
  for (const old of [null, "{", JSON.stringify(resolved.budgetTrace)]) {
    assert.equal(projectInvocation({ ...row, budgetTraceJson: old }).resolutionDiagnostics, undefined);
  }
});

test("#620 successful backup uses the previewed auth and protocol on the wire and records one attempt", async (t) => {
  const relay = express();
  const requests = [];
  relay.use(express.json());
  relay.post("/tenant-private/v1/chat/completions", (req, res) => {
    requests.push({
      model: req.body.model, expectedKey: req.get("x-api-key") === saved.key,
      authorization: Boolean(req.get("authorization")),
    });
    res.json({
      id: "chatcmpl-test", object: "chat.completion", created: 1, model: req.body.model,
      choices: [{ index: 0, message: { role: "assistant", content: "relay-ok" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 },
    });
  });
  const server = relay.listen(0, "127.0.0.1");
  await require("node:events").once(server, "listening");
  t.after(() => server.close());
  const baseURL = "http://127.0.0.1:" + server.address().port + "/tenant-private/v1";
  const local = { ...saved, baseURL, model: "offline-model", requestProtocol: "openai_compatible" };
  t.mock.method(secretStore, "getProvider", async () => local);
  setProviderSecretCache(provider, local);
  t.after(() => setProviderSecretCache(provider, null));
  const preview = await inspectProviderResolution(provider);
  const resolved = await resolveLLMClientOptions(provider, { fallbackUsed: true });
  assert.equal(resolved.baseURL, baseURL);
  assert.equal(requests.length, 0);
  const client = createLLMFromResolvedOptions(resolved);
  const ids = [];
  await runWithInvocationUsageObserver((entry) => { ids.push(entry.invocationId); }, async () => {
    assert.equal((await client.invoke("private-body")).content, "relay-ok");
  });
  assert.deepEqual(requests, [{ model: preview.model, expectedKey: true, authorization: false }]);
  assert.equal(ids.length, 1);
  const row = await prisma.llmInvocationUsageRecord.findUniqueOrThrow({ where: { id: ids[0] } });
  assertSafe(row);
  const item = projectInvocation(row);
  assert.equal(item.status, "completed");
  assert.equal(item.totalTokens, 5);
  assert.deepEqual(item.resolutionDiagnostics, { ...preview.resolutionDiagnostics, fallbackUsed: true });
});
