const test = require("node:test");
const assert = require("node:assert/strict");

const { resolveProviderAuthHeaders, resolveOpenAICompatibleRequestHeaders } = require("../dist/llm/authHeaders.js");

const provider = "custom_runtime_auth";

test("runtime auth headers contain exactly the configured credential", () => {
  const common = { provider, builtIn: false, protocol: "openai_compatible", apiKey: "secret" };
  assert.deepEqual(resolveProviderAuthHeaders({ ...common, authMode: "none" }), {});
  assert.deepEqual(resolveProviderAuthHeaders({ ...common, authMode: "x-api-key" }), { "x-api-key": "secret" });
  assert.deepEqual(resolveProviderAuthHeaders({ ...common, authMode: "bearer" }), { Authorization: "Bearer secret" });
});

test("custom fetch removes SDK authorization before applying x-api-key or none", () => {
  const base = { authorization: "Bearer injected", "x-api-key": "old", "content-type": "application/json" };
  const common = { provider, builtIn: false, protocol: "openai_compatible", apiKey: "secret" };
  const xKey = resolveOpenAICompatibleRequestHeaders(base, { ...common, authMode: "x-api-key" });
  assert.equal(xKey.get("authorization"), null);
  assert.equal(xKey.get("x-api-key"), "secret");
  const none = resolveOpenAICompatibleRequestHeaders(base, { ...common, authMode: "none" });
  assert.equal(none.get("authorization"), null);
  assert.equal(none.get("x-api-key"), null);
  assert.equal(none.get("content-type"), "application/json");
});

test("built-in Anthropic keeps x-api-key and Ollama keeps its existing placeholder bearer", () => {
  assert.deepEqual(resolveProviderAuthHeaders({ provider: "anthropic", builtIn: true, protocol: "anthropic", authMode: "bearer", apiKey: "secret" }), { "x-api-key": "secret" });
  assert.deepEqual(resolveProviderAuthHeaders({ provider: "ollama", builtIn: true, protocol: "openai_compatible", authMode: "bearer" }), { Authorization: "Bearer ollama" });
});
