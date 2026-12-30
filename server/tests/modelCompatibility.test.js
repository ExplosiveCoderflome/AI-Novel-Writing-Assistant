const test = require("node:test");
const assert = require("node:assert/strict");
const { z } = require("zod");
const { rows } = require("./fixtures/compatibilitySettings.cjs");
const fixtures = require("./fixtures/modelCompatibility.json");
const compat = require("../dist/llm/compatibility/index.js");
const factory = require("../dist/llm/factory.js");
const { probeModel, setAutoProbe, autoProbeEnabled, probeIfEnabled, probeStatus } = require("../dist/llm/compatibility/probing.js");
const { resolveProviderReasoningBehavior, ReasoningStreamCollector } = require("../dist/llm/reasoning.js");
const { resolveStructuredOutputProfile, structuredStrategySequence } = require("../dist/llm/structuredOutput.js");
const { invokeStructuredLlmDetailed } = require("../dist/llm/structuredInvoke.js");
const schema = z.object({ ok: z.literal(true) });
const identity = (name) => ({ provider: "custom_" + name, model: name, baseURL: "https://fixture.invalid/v1" });
const stream = async function* (chunks) { for (const chunk of chunks) yield chunk; };
function mockClients(t, handler) {
  const originalResolve = factory.resolveLLMClientOptions;
  const originalCreate = factory.createLLMFromResolvedOptions;
  const originalGet = factory.getLLM;
  t.after(() => { factory.resolveLLMClientOptions = originalResolve; factory.createLLMFromResolvedOptions = originalCreate; factory.getLLM = originalGet; });
  factory.resolveLLMClientOptions = async (provider, options = {}) => ({
    provider, providerName: provider, model: options.model, baseURL: options.baseURL,
    temperature: 0.2, authMode: "none", concurrencyLimit: 0, requestIntervalMs: 0,
    requestProtocol: "openai_compatible", structuredStrategy: options.structuredStrategy,
    executionMode: options.executionMode ?? "plain", maxTokens: options.maxTokens,
    reasoningEnabled: options.reasoningEnabled ?? false,
    ...resolveProviderReasoningBehavior({ provider, model: options.model, baseURL: options.baseURL, reasoningEnabled: options.reasoningEnabled ?? false }),
  });
  factory.createLLMFromResolvedOptions = (resolved) => ({ stream: async (messages, options) => handler(resolved, messages, options) });
}
async function saveModes(input, modes, source = "user_override") {
  return compat.saveCapability(input, { ...compat.builtinCapability(input), structuredModes: modes, source });
}

test("builtins cover common families and Spark MaaS defaults to prompt-only", () => {
  for (const provider of ["deepseek", "qwen", "glm", "kimi", "openai", "anthropic", "gemini", "minimax", "grok"]) {
    assert.notEqual(compat.resolveCapability({ provider }).family, "unknown", provider);
  }
  const spark = { provider: "custom_xfyun", model: "spark-x2.6", baseURL: "https://maas-api.cn-huabei-1.xf-yun.com/v1" };
  assert.deepEqual(compat.resolveCapability(spark).structuredModes, ["prompt_only"]);
  assert.deepEqual(structuredStrategySequence(resolveStructuredOutputProfile(spark), schema), ["prompt_json"]);
  assert.deepEqual(compat.resolveCapability(identity("unknown")).structuredModes, ["prompt_only"]);
});

test("DeepSeek defaults require the built-in provider and its official endpoint", () => {
  for (const input of [
    { provider: "custom_relay", baseURL: "https://relay.invalid/v1" },
    { provider: "custom_relay", baseURL: "https://api.deepseek.com/v1" },
    { provider: "deepseek", baseURL: "https://relay.invalid/v1" },
    { provider: "openai", baseURL: "https://relay.invalid/v1" },
    { provider: "siliconflow", baseURL: "https://api.siliconflow.cn/v1" },
  ]) {
    for (const model of ["deepseek-flash", "vendor/deepseek-v4.1-flash"]) {
      const profile = compat.resolveCapability({ ...input, model });
      assert.notEqual(profile.family, "deepseek");
      assert.equal(profile.thinkingToggle.supported, false);
      const behavior = resolveProviderReasoningBehavior({ ...input, model, reasoningEnabled: true });
      assert.equal(behavior.modelKwargs, undefined);
      assert.equal(behavior.reasoningEffort, null);
    }
  }
});

test("unprobed custom structured requests turn reasoning off even without a known toggle", async (t) => {
  for (const provider of ["custom_unprobed", "openai", "deepseek"]) {
    factory.setProviderSecretCache(provider, { key: "fixture-key" });
    t.after(() => factory.setProviderSecretCache(provider, null));
    for (const model of ["vendor/deepseek-v4.1-flash", "relay-model"]) {
      const input = { provider, model, baseURL: "https://unprobed.invalid/v1" };
      assert.equal(compat.storedCapability(input), undefined);
      for (const reasoningEnabled of [undefined, true, false]) {
        const resolved = await factory.resolveLLMClientOptions(provider, { ...input, executionMode: "structured", reasoningEnabled });
        assert.equal(resolved.structuredProfile.requiresNonThinkingForStructured, true);
        assert.equal(resolved.reasoningEnabled, false);
        assert.equal(resolved.reasoningForcedOff, reasoningEnabled !== false);
        const body = factory.createLLMFromResolvedOptions(resolved).invocationParams({});
        assert.equal(body.thinking, undefined);
        assert.equal(body.reasoning_effort, undefined);
      }
      const plain = await factory.resolveLLMClientOptions(provider, input);
      assert.equal(plain.reasoningEnabled, true);
      assert.equal(plain.reasoningForcedOff, false);
      assert.equal(plain.modelKwargs, undefined);
    }
  }
});

test("stored probe results keep structured thinking off and still drive toggle kwargs", async (t) => {
  // Contract (v0.8.8 / candidate-budget wiki): new structured calls default thinking
  // off; tasks may opt in explicitly; probe toggles only decide whether off can be
  // sent as kwargs; reasoningRequired models still think.
  const input = identity("probed-thinking-control");
  factory.setProviderSecretCache(input.provider, { key: "fixture-key" });
  t.after(() => factory.setProviderSecretCache(input.provider, null));

  await compat.saveCapability(input, {
    ...compat.builtinCapability(input),
    source: "probed",
    thinkingToggle: { supported: true, control: "enable_thinking", effort: false },
  });
  {
    const resolved = await factory.resolveLLMClientOptions(input.provider, { ...input, executionMode: "structured" });
    assert.equal(resolved.reasoningEnabled, false);
    assert.equal(resolved.reasoningForcedOff, true);
    assert.deepEqual(resolved.modelKwargs, { enable_thinking: false });
    const off = await factory.resolveLLMClientOptions(input.provider, {
      ...input, executionMode: "structured", reasoningEnabled: false,
    });
    assert.equal(off.reasoningEnabled, false);
    assert.deepEqual(off.modelKwargs, { enable_thinking: false });
    // Toggle-supported structured profile still forces thinking off even if asked on.
    const on = await factory.resolveLLMClientOptions(input.provider, {
      ...input, executionMode: "structured", reasoningEnabled: true,
    });
    assert.equal(on.reasoningEnabled, false);
    assert.equal(on.reasoningForcedOff, true);
    assert.deepEqual(on.modelKwargs, { enable_thinking: false });
  }

  await compat.saveCapability(input, {
    ...compat.builtinCapability(input),
    source: "probed",
    thinkingToggle: { supported: false, control: "enable_thinking", effort: false },
  });
  {
    const resolved = await factory.resolveLLMClientOptions(input.provider, { ...input, executionMode: "structured" });
    assert.equal(resolved.reasoningEnabled, false);
    assert.equal(resolved.modelKwargs, undefined);
    const off = await factory.resolveLLMClientOptions(input.provider, {
      ...input, executionMode: "structured", reasoningEnabled: false,
    });
    assert.equal(off.reasoningEnabled, false);
    assert.equal(off.modelKwargs, undefined);
    // Without a usable toggle, explicit on is honored (no requiresNonThinking force).
    const on = await factory.resolveLLMClientOptions(input.provider, {
      ...input, executionMode: "structured", reasoningEnabled: true,
    });
    assert.equal(on.reasoningEnabled, true);
    assert.equal(on.reasoningForcedOff, false);
    assert.equal(on.modelKwargs, undefined);
  }

  await compat.saveCapability(input, {
    ...compat.builtinCapability(input),
    source: "probed",
    thinkingToggle: { supported: false, control: "none", effort: false },
    reasoningRequired: true,
  });
  {
    const resolved = await factory.resolveLLMClientOptions(input.provider, { ...input, executionMode: "structured" });
    assert.equal(resolved.reasoningEnabled, true);
    assert.equal(resolved.reasoningForcedOff, false);
  }
});

test("user override wins over a later probe; host isolation and hostless override are preserved", async () => {
  const input = identity("precedence");
  await saveModes(input, ["tool_calling", "prompt_only"]);
  await saveModes(input, ["json_schema", "prompt_only"], "probed");
  assert.equal(compat.resolveCapability(input).source, "user_override");
  assert.equal(compat.resolveCapability(input).structuredModes[0], "tool_calling");
  assert.equal(compat.resolveCapability({ ...input, baseURL: "https://other.invalid" }).source, "builtin_default");
  await saveModes({ ...input, baseURL: undefined }, ["json_object", "prompt_only"]);
  assert.equal(compat.resolveCapability({ ...input, baseURL: "https://other.invalid" }).source, "user_override");
  const freshStore = require.resolve("../dist/llm/compatibility/store.js");
  const originalStore = require.cache[freshStore];
  delete require.cache[freshStore];
  const reloaded = require(freshStore);
  require.cache[freshStore] = originalStore;
  assert.equal((await reloaded.loadCapability(input)).structuredModes[0], "tool_calling");
  await reloaded.clearCapabilityOverride(input);
  assert.equal(reloaded.resolveCapability(input).source, "probed");
  assert.equal(reloaded.resolveCapability(input).structuredModes[0], "json_schema");
});

test("fallback tries schema, object, tool, prompt; persisted failures are skipped on the next invocation", async (t) => {
  const input = identity("fallback-chain");
  await saveModes(input, ["json_schema", "json_object", "tool_calling", "prompt_only"], "probed");
  const calls = [];
  mockClients(t, (resolved) => {
    calls.push(resolved.structuredStrategy);
    if (resolved.structuredStrategy === "tool_calling") throw new Error("tool_choice not supported");
    if (resolved.structuredStrategy !== "prompt_json") throw Object.assign(new Error(fixtures.unsupported.message), { status: 400 });
    return stream(fixtures.ok);
  });
  const invoke = () => invokeStructuredLlmDetailed({ ...input, schema, label: "compat.fixture.chain", systemPrompt: "JSON", userPrompt: "ok", disableFallbackModel: true, maxRepairAttempts: 0 });
  assert.deepEqual((await invoke()).data, { ok: true });
  assert.deepEqual(calls, ["json_schema", "json_object", "tool_calling", "prompt_json"]);
  assert.deepEqual(compat.resolveCapability(input).failedModes, ["json_schema", "json_object", "tool_calling"]);
  const stored = [...rows.values()].map((value) => { try { return JSON.parse(value); } catch { return null; } }).find((value) => value?.failedModes?.length === 3);
  assert.ok(stored);
  calls.length = 0;
  await invoke();
  assert.deepEqual(calls, ["prompt_json"]);
});

test("tool call arguments stream into Zod and stop the chain on success", async (t) => {
  const input = identity("tool-success");
  await saveModes(input, ["tool_calling", "prompt_only"]);
  const calls = [];
  mockClients(t, (resolved, messages, options) => {
    calls.push(resolved.structuredStrategy);
    assert.equal(options.tools[0].function.name, "structured_output");
    assert.equal(options.tool_choice.function.name, "structured_output");
    return stream(fixtures.tool);
  });
  const result = await invokeStructuredLlmDetailed({ ...input, schema, label: "compat.fixture.tool", systemPrompt: "JSON", userPrompt: "ok", disableFallbackModel: true });
  assert.deepEqual(result.data, { ok: true });
  assert.deepEqual(calls, ["tool_calling"]);
});

test("prompt and tool validation failures each reuse exactly one repair with schema feedback", async (t) => {
  mockClients(t, () => stream(fixtures.invalid));
  let repairs = 0;
  factory.getLLM = async () => ({ stream: async (messages) => {
    repairs += 1;
    assert.match(messages.map((message) => message.content).join(""), /ok/);
    return stream(fixtures.ok);
  } });
  for (const mode of ["prompt_only", "tool_calling"]) {
    const input = identity("repair-" + mode);
    await saveModes(input, [mode, "prompt_only"]);
    if (mode === "tool_calling") factory.createLLMFromResolvedOptions = () => ({ stream: async () => stream([{ content: "", tool_call_chunks: [{ index: 0, args: '{"wrong":false}' }] }]) });
    const result = await invokeStructuredLlmDetailed({ ...input, schema, label: "compat.fixture.repair", systemPrompt: "JSON", userPrompt: "ok", disableFallbackModel: true });
    assert.equal(result.repairAttempts, 1);
    assert.deepEqual(result.data, { ok: true });
  }
  assert.equal(repairs, 2);
});

test("MaaS mode-specific transport rejection falls back and persists the failed mode", async (t) => {
  const input = { provider: "custom_spark_fixture", model: "spark-x2.6", baseURL: "https://maas-api.cn-huabei-1.xf-yun.com/v1" };
  await saveModes(input, ["json_object", "prompt_only"], "probed");
  const calls = [];
  mockClients(t, (resolved) => {
    calls.push(resolved.structuredStrategy);
    if (resolved.structuredStrategy === "json_object") throw Object.assign(new Error(fixtures.sparkTransport.message), { status: 400 });
    return stream(fixtures.ok);
  });
  assert.deepEqual((await invokeStructuredLlmDetailed({ ...input, schema, label: "compat.fixture.spark", systemPrompt: "JSON", userPrompt: "ok", disableFallbackModel: true })).data, { ok: true });
  assert.deepEqual(calls, ["json_object", "prompt_json"]);
  assert.deepEqual(compat.resolveCapability(input).failedModes, ["json_object"]);
});

test("unprobed relay thinking-off omits vendor controls and accepts content without reasoning", () => {
  const behavior = resolveProviderReasoningBehavior({ provider: "custom_deepseek_fixture", model: "vendor/deepseek-v4.1-flash", baseURL: "https://fixture.invalid/v1", reasoningEnabled: false, reasoningEffort: "max" });
  assert.equal(behavior.modelKwargs, undefined);
  assert.equal(behavior.reasoningEffort, null);
  const collector = new ReasoningStreamCollector();
  assert.equal(collector.push(fixtures.ok[0], fixtures.ok[0].content) + collector.flush(), "");
});

test("probes require opt-in, use cheap-first trials, save supported modes and verify thinking-off", async (t) => {
  const input = { provider: "deepseek", baseURL: "https://api.deepseek.com/v1", model: "vendor/deepseek-v4.1-flash" };
  const calls = [];
  mockClients(t, (resolved, messages, options) => {
    calls.push(options.response_format?.type ?? (options.tools ? "tool_calling" : "prompt_only"));
    assert.deepEqual(resolved.modelKwargs, { thinking: { type: "disabled" } });
    assert.equal(resolved.maxTokens, 512);
    return stream(options.tools ? fixtures.tool : fixtures.ok);
  });
  await assert.rejects(probeModel(input, { allowNetwork: false }), /opt-in/);
  assert.equal(calls.length, 0);
  const result = await probeModel(input, { allowNetwork: true, requestDelayMs: 0 });
  assert.deepEqual(calls, ["json_object", "json_schema", "tool_calling", "prompt_only"]);
  assert.deepEqual(result.structuredModes, ["json_schema", "json_object", "tool_calling", "prompt_only"]);
  assert.equal(result.thinkingToggle.supported, true);
  assert.ok(result.probedAt);
  assert.equal(result.source, "probed");
});

test("unknown service thinking control is learned from reasoning-on/off fixture evidence", async (t) => {
  const input = identity("thinking-discovery");
  mockClients(t, (resolved, messages, options) => stream(options.tools ? fixtures.tool : resolved.modelKwargs?.enable_thinking === false ? fixtures.ok : fixtures.thinking));
  const result = await probeModel(input, { allowNetwork: true, requestDelayMs: 0 });
  assert.equal(result.thinkingToggle.supported, true);
  assert.equal(result.thinkingToggle.control, "enable_thinking");
  assert.equal(result.reasoningField, "reasoning_content");
});

test("auth and rate limits do not poison capability modes; automatic probes stay opt-in", async (t) => {
  const input = identity("auth-failure");
  await saveModes(input, ["json_object", "prompt_only"], "probed");
  let requests = 0;
  mockClients(t, () => { requests += 1; throw Object.assign(new Error("API key should never appear in output"), { status: 401 }); });
  await probeIfEnabled(input);
  assert.equal(requests, 0);
  await assert.rejects(probeModel(input, { allowNetwork: true }));
  assert.deepEqual(compat.resolveCapability(input).failedModes, []);
  await setAutoProbe(input.provider, true);
  assert.equal(await autoProbeEnabled(input.provider), true);
  await probeIfEnabled(input);
  for (let tick = 0; tick < 30 && (await probeStatus(input)).state === "running"; tick += 1) await new Promise(setImmediate);
  const status = await probeStatus(input);
  assert.equal(status.state, "failed");
  assert.doesNotMatch(status.message, /API key/);
});

test("concurrent mode failures accumulate without losing a persisted failure", async () => {
  const input = identity("concurrent");
  await saveModes(input, ["json_schema", "json_object", "tool_calling", "prompt_only"], "probed");
  await Promise.all([compat.recordFailedMode(input, "json_schema"), compat.recordFailedMode(input, "json_object")]);
  assert.deepEqual(compat.resolveCapability(input).failedModes, ["json_schema", "json_object"]);
});

test("generic transport errors, auth and rate limits do not become mode failures", () => {
  assert.equal(compat.implicatesStructuredMode({ category: "transport_error", message: "[STRUCTURED_OUTPUT:transport_error] primary structured output failed" }), false);
  for (const httpStatus of [401, 403, 429]) {
    assert.equal(compat.implicatesStructuredMode({ category: "unsupported_native_json", message: "response_format rejected", httpStatus }), false);
  }
  assert.equal(compat.implicatesStructuredMode({ category: "malformed_json", message: "unexpected token", failureReason: "output_budget_exhausted" }), false);
  assert.equal(compat.implicatesStructuredMode({ category: "transport_error", message: fixtures.sparkTransport.message }), true);
});

test("raw LangChain deltas preserve reasoning evidence during a probe", async (t) => {
  const input = identity("raw-reasoning");
  mockClients(t, (resolved, messages, options) => {
    assert.equal(resolved.includeRawResponse, true);
    if (options.tools) return stream(fixtures.tool);
    return stream([{ content: '{"ok":true}', additional_kwargs: { __raw_response: { choices: [{ delta: { reasoning_content: "Still thinking despite the flag." } }] } } }]);
  });
  const result = await probeModel(input, { allowNetwork: true, requestDelayMs: 0 });
  assert.equal(result.thinkingToggle.supported, false);
  assert.equal(result.reasoningField, "reasoning_content");
});

test("a transient probe network error preserves the last successful profile", async (t) => {
  const input = identity("probe-outage");
  await saveModes(input, ["json_schema", "prompt_only"], "probed");
  mockClients(t, () => { throw new TypeError("fetch failed"); });
  await assert.rejects(probeModel(input, { allowNetwork: true }));
  assert.deepEqual(compat.resolveCapability(input).structuredModes, ["json_schema", "prompt_only"]);
  assert.deepEqual(compat.resolveCapability(input).failedModes, []);
});

test("unusable native probe results select prompt-only after a valid plain response", async (t) => {
  const input = identity("probe-native-empty");
  mockClients(t, (resolved, messages, options) => stream(options.response_format || options.tools ? [] : fixtures.ok));
  const result = await probeModel(input, { allowNetwork: true, requestDelayMs: 0 });
  assert.deepEqual(result.structuredModes, ["prompt_only"]);
  assert.deepEqual(result.failedModes, ["json_object", "json_schema", "tool_calling"]);
});

test("adding prompt JSON constraints preserves caller messages and their cache boundary", async (t) => {
  const { HumanMessage, SystemMessage } = require("@langchain/core/messages");
  const { declarePromptCacheBoundary, getPromptCacheBoundary } = require("../dist/platform/llm/cache/index.js");
  const input = identity("prompt-immutable");
  const messages = [new SystemMessage("Return JSON"), new HumanMessage("ok")];
  declarePromptCacheBoundary(messages, { messageIndex: 0 });
  mockClients(t, (resolved, received) => {
    assert.notEqual(received, messages);
    assert.equal(received.length, 3);
    assert.equal(getPromptCacheBoundary(received).messageIndex, 0);
    return stream(fixtures.ok);
  });
  await invokeStructuredLlmDetailed({ ...input, messages, schema, label: "compat.fixture.immutable", disableFallbackModel: true });
  assert.equal(messages.length, 2);
});

test("settings endpoints require network consent, resolve the configured host and save an override", async (t) => {
  const express = require("express");
  const { once } = require("node:events");
  const { registerModelCompatibilityRoutes } = require("../dist/llm/compatibility/http.js");
  const probing = require("../dist/llm/compatibility/probe.js");
  const { errorHandler } = require("../dist/middleware/errorHandler.js");
  const input = identity("settings-http");
  const originalResolve = factory.resolveLLMClientOptions;
  const originalStart = probing.startProbe;
  let requested;
  factory.resolveLLMClientOptions = async () => ({ ...input });
  probing.startProbe = async (identity, consent) => { requested = { identity, consent }; };
  t.after(() => { factory.resolveLLMClientOptions = originalResolve; probing.startProbe = originalStart; });
  const app = express();
  app.use(express.json());
  registerModelCompatibilityRoutes(app);
  app.use(errorHandler);
  const server = app.listen(0);
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}/model-compat/${input.provider}`;
  const send = (method, path, body) => fetch(url + path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const denied = await send("POST", "/probe", { model: input.model });
  assert.equal(denied.status, 400);
  assert.equal(requested, undefined);
  const accepted = await send("POST", "/probe", { model: input.model, allowNetwork: true });
  assert.equal(accepted.status, 202);
  assert.equal(requested.identity.baseURL, input.baseURL);
  assert.equal(requested.consent, true);
  const override = { ...compat.builtinCapability(input), structuredModes: ["tool_calling", "prompt_only"] };
  assert.equal((await send("PUT", "", { override })).status, 200);
  const result = await (await fetch(url)).json();
  assert.equal(result.data.profile.source, "user_override");
  assert.equal(result.data.profile.structuredModes[0], "tool_calling");
  assert.equal(result.data.autoProbe, false);
  const key = [...rows.keys()].find(k => k.includes(input.provider) && k.endsWith(".user_override"));
  assert.ok(key);
  const original = rows.get(key);
  mockClients(t, (_resolved, _messages, options) => stream(options.tools ? fixtures.tool : fixtures.ok));
  const detected = await probeModel(input, { allowNetwork: true, requestDelayMs: 0 });
  await compat.recordFailedMode(input, "json_schema");
  assert.equal(rows.get(key), original);
  assert.equal(compat.resolveCapability(input).source, "user_override");
  factory.resolveLLMClientOptions = async () => input;
  for (let i = 0; i < 2; i++) {
    assert.equal((await send("PUT", "", { override: null })).status, 200);
    const { data } = await (await fetch(url)).json();
    assert.equal(data.profile.source, "probed");
    assert.deepEqual(data.profile.structuredModes, detected.structuredModes);
    assert.equal(rows.has(key), false);
  }
  mockClients(t, (_resolved, _messages, options) => stream(options.response_format || options.tools ? [] : fixtures.ok));
  const updated = await probeModel(input, { allowNetwork: true, requestDelayMs: 0 });
  assert.deepEqual(updated.structuredModes, ["prompt_only"]);
  assert.deepEqual(compat.resolveCapability(input).structuredModes, ["prompt_only"]);
});

test("capability cache isolates openai_compatible, openai_responses, and anthropic on the same host", async (t) => {
  const { deleteProviderCapabilities } = require("../dist/llm/compatibility/probing.js");
  const provider = "custom_protocol_iso_host";
  const model = "shared-model";
  const baseV1 = { provider, model, baseURL: "https://shared-host.invalid/v1", requestProtocol: "openai_compatible" };
  const baseResponses = { provider, model, baseURL: "https://shared-host.invalid/v1", requestProtocol: "openai_responses" };
  const baseAnthropic = { provider, model, baseURL: "https://shared-host.invalid/anthropic", requestProtocol: "anthropic" };
  const hostlessOpenAI = { provider, model, requestProtocol: "openai_compatible" };

  t.after(async () => {
    await deleteProviderCapabilities(provider);
  });

  assert.notEqual(compat.identityKey(baseV1), compat.identityKey(baseResponses));
  assert.notEqual(compat.identityKey(baseV1), compat.identityKey(baseAnthropic));
  assert.notEqual(compat.identityKey(baseResponses), compat.identityKey(baseAnthropic));
  // Omitting requestProtocol on /v1 stays backward-compatible with openai_compatible 3-tuple key.
  assert.equal(
    compat.identityKey({ provider, model, baseURL: "https://shared-host.invalid/v1" }),
    compat.identityKey(baseV1),
  );
  // Omitting requestProtocol on /anthropic resolves to the anthropic key.
  assert.equal(
    compat.identityKey({ provider, model, baseURL: "https://shared-host.invalid/anthropic" }),
    compat.identityKey(baseAnthropic),
  );

  await saveModes(baseV1, ["json_object", "tool_calling", "prompt_only"], "probed");
  await compat.recordFailedMode(baseV1, "json_object");
  await saveModes(baseResponses, ["json_schema", "prompt_only"], "probed");
  await saveModes(hostlessOpenAI, ["tool_calling", "prompt_only"], "user_override");

  assert.deepEqual(compat.resolveCapability(baseV1).structuredModes, ["tool_calling", "prompt_only"]);
  assert.deepEqual(compat.resolveCapability(baseResponses).structuredModes, ["json_schema", "prompt_only"]);
  assert.deepEqual(compat.resolveCapability(baseResponses).failedModes, []);
  assert.equal(compat.resolveCapability(baseAnthropic).source, "builtin_default");
  assert.deepEqual(compat.resolveCapability(baseAnthropic).structuredModes, ["prompt_only"]);
  assert.deepEqual(compat.resolveCapability(baseAnthropic).failedModes, []);

  // Hostless override on openai_compatible must not leak to anthropic or openai_responses.
  assert.equal(
    compat.resolveCapability({ provider, model, baseURL: "https://other.invalid/anthropic" }).source,
    "builtin_default",
  );
  assert.equal(
    compat.resolveCapability({ provider, model, baseURL: "https://other.invalid/v1", requestProtocol: "openai_responses" }).source,
    "builtin_default",
  );

  await deleteProviderCapabilities(provider);
  assert.equal(compat.storedCapability(baseV1), undefined);
  assert.equal(compat.storedCapability(baseResponses), undefined);
  assert.equal(compat.storedCapability(baseAnthropic), undefined);
});

test("protocol-isolated read/write paths stay consistent on custom URLs across openai_responses, openai_compatible, and anthropic", async (t) => {
  const { deleteProviderCapabilities } = require("../dist/llm/compatibility/probing.js");
  const {
    supportsProviderReasoningEffort,
    isGlmThinkingModeProvider,
    isMiniMaxCompatibleProvider,
  } = require("../dist/llm/reasoning.js");
  const { filterCompatibleFallbackCandidates } = require("../dist/llm/modelCapabilities.js");

  const provider = "custom_relay_consistency";
  const model = "relay-model";
  const v1BaseURL = "https://relay-consistency.invalid/v1";
  const anthBaseURL = "https://relay-consistency.invalid/anthropic";

  t.after(async () => {
    await deleteProviderCapabilities(provider);
  });

  // 1. builtinCapability exposes native modes for explicit openai_responses and prompt_only for anthropic
  assert.deepEqual(
    compat.builtinCapability({ provider, model, baseURL: v1BaseURL, requestProtocol: "openai_responses" }).structuredModes,
    ["json_schema", "json_object", "tool_calling", "prompt_only"],
  );
  assert.deepEqual(
    compat.builtinCapability({ provider, model, baseURL: anthBaseURL }).structuredModes,
    ["prompt_only"],
  );
  assert.deepEqual(
    compat.builtinCapability({ provider, model, baseURL: v1BaseURL, requestProtocol: "anthropic" }).structuredModes,
    ["prompt_only"],
  );

  // 2. invokeStructuredLlmDetailed + recordFailedMode on explicit openai_responses isolates failures
  //    and falls back from json_schema -> json_object instead of collapsing to prompt_only.
  const originalResolve = factory.resolveLLMClientOptions;
  const originalCreate = factory.createLLMFromResolvedOptions;
  const originalGet = factory.getLLM;
  t.after(() => {
    factory.resolveLLMClientOptions = originalResolve;
    factory.createLLMFromResolvedOptions = originalCreate;
    factory.getLLM = originalGet;
  });
  const calls = [];
  factory.resolveLLMClientOptions = async (prov, options = {}) => {
    const protocol = options.requestProtocol ?? "openai_compatible";
    return {
      provider: prov,
      providerName: prov,
      model: options.model,
      baseURL: options.baseURL,
      temperature: 0.2,
      authMode: "none",
      concurrencyLimit: 0,
      requestIntervalMs: 0,
      requestProtocol: protocol,
      structuredStrategy: options.structuredStrategy,
      executionMode: options.executionMode ?? "plain",
      maxTokens: options.maxTokens,
      reasoningEnabled: options.reasoningEnabled ?? false,
      ...resolveProviderReasoningBehavior({
        provider: prov,
        model: options.model,
        baseURL: options.baseURL,
        requestProtocol: protocol,
        reasoningEnabled: options.reasoningEnabled ?? false,
      }),
    };
  };
  factory.createLLMFromResolvedOptions = (resolved) => ({
    stream: async () => {
      calls.push(resolved.structuredStrategy);
      if (resolved.structuredStrategy === "json_schema") {
        throw Object.assign(new Error(fixtures.unsupported.message), { status: 400 });
      }
      return stream(fixtures.ok);
    },
  });

  const invokeResp = () => invokeStructuredLlmDetailed({
    provider,
    model,
    baseURL: v1BaseURL,
    requestProtocol: "openai_responses",
    schema,
    label: "compat.fixture.responses-isolation",
    systemPrompt: "JSON",
    userPrompt: "ok",
    disableFallbackModel: true,
    maxRepairAttempts: 0,
  });

  assert.deepEqual((await invokeResp()).data, { ok: true });
  assert.deepEqual(calls, ["json_schema", "json_object"]);
  assert.deepEqual(
    compat.resolveCapability({ provider, model, baseURL: v1BaseURL, requestProtocol: "openai_responses" }).failedModes,
    ["json_schema"],
  );
  assert.deepEqual(
    compat.resolveCapability({ provider, model, baseURL: v1BaseURL, requestProtocol: "openai_compatible" }).failedModes,
    [],
  );
  assert.deepEqual(
    compat.resolveCapability({ provider, model, baseURL: v1BaseURL, requestProtocol: "anthropic" }).failedModes,
    [],
  );

  // Second call skips failed json_schema and goes straight to json_object
  calls.length = 0;
  assert.deepEqual((await invokeResp()).data, { ok: true });
  assert.deepEqual(calls, ["json_object"]);

  // 3. structuredOutput, reasoning helpers, and fallback candidate filter agree on inferred/explicit protocol
  assert.equal(
    resolveStructuredOutputProfile({ provider, model, baseURL: anthBaseURL, requestProtocol: "auto" }).preferredStructuredStrategy,
    "prompt_json",
  );
  assert.deepEqual(
    resolveStructuredOutputProfile({ provider, model, baseURL: anthBaseURL }).structuredModes,
    ["prompt_only"],
  );
  assert.equal(supportsProviderReasoningEffort(provider, anthBaseURL, model, "auto"), false);
  assert.equal(supportsProviderReasoningEffort(provider, v1BaseURL, model, "anthropic"), false);
  assert.equal(supportsProviderReasoningEffort(provider, v1BaseURL, model, "openai_responses"), true);
  assert.equal(
    resolveProviderReasoningBehavior({ provider, baseURL: anthBaseURL, model, reasoningEnabled: false }).includeRawResponse,
    false,
  );
  assert.equal(
    resolveProviderReasoningBehavior({ provider: "anthropic", baseURL: "https://api.anthropic.com/v1", model: "claude-sonnet-4", reasoningEnabled: false }).includeRawResponse,
    false,
  );

  // Protocol-scoped helpers isolate GLM thinking toggle and MiniMax family check
  const glmIdentityAnth = { provider: "glm", model: "glm-4.5", baseURL: "https://open.bigmodel.cn/anthropic", requestProtocol: "anthropic" };
  await compat.saveCapability(glmIdentityAnth, {
    ...compat.builtinCapability(glmIdentityAnth),
    source: "user_override",
    thinkingToggle: { supported: false, control: "none", effort: false },
  });
  assert.equal(isGlmThinkingModeProvider("glm", "https://open.bigmodel.cn/anthropic", "glm-4.5", "anthropic"), false);
  assert.equal(isGlmThinkingModeProvider("glm", "https://open.bigmodel.cn/api/paas/v4", "glm-4.5", "openai_compatible"), true);
  await deleteProviderCapabilities("glm");

  assert.equal(isMiniMaxCompatibleProvider("minimax", "https://api.minimax.io/v1", "MiniMax-M2", "openai_compatible"), true);
  assert.equal(isMiniMaxCompatibleProvider("minimax", "https://api.minimax.io/anthropic", "MiniMax-M2", "anthropic"), true);

  // filterCompatibleFallbackCandidates rejects anthropic strictJsonSchema candidate and keeps openai_responses
  const filtered = filterCompatibleFallbackCandidates(
    [
      { provider, model, baseURL: v1BaseURL, requestProtocol: "anthropic" },
      { provider, model, baseURL: v1BaseURL, requestProtocol: "openai_responses" },
    ],
    { structuredOutput: true, strictJsonSchema: true, requiredStructuredMode: "json_schema" },
  );
  assert.equal(filtered.skipped.length, 2, "anthropic rejects strict json_schema and openai_responses has recorded failedMode json_schema");
  const filteredFresh = filterCompatibleFallbackCandidates(
    [
      { provider, model: "fresh-model", baseURL: v1BaseURL, requestProtocol: "anthropic" },
      { provider, model: "fresh-model", baseURL: v1BaseURL, requestProtocol: "openai_responses" },
    ],
    { structuredOutput: true, strictJsonSchema: true, requiredStructuredMode: "json_schema" },
  );
  assert.equal(filteredFresh.compatible.length, 1);
  assert.equal(filteredFresh.compatible[0].requestProtocol, "openai_responses");
  assert.equal(filteredFresh.skipped.length, 1);
  assert.equal(filteredFresh.skipped[0].candidate.requestProtocol, "anthropic");
});

test("legacy 3-tuple capability keys remain compatible for built-in anthropic and migrate safely for responses/anthropic", async (t) => {
  const { prisma } = require("../dist/db/prisma.js");
  const {
    deleteProviderCapabilities,
    migrateLegacyCapabilityProtocolKeys,
    LEGACY_CAPABILITY_PROTOCOL_KEY_MIGRATION,
    probeStatus,
  } = require("../dist/llm/compatibility/probing.js");
  const origApiKeyFindMany = prisma.aPIKey.findMany;
  const origApiKeyFindUnique = prisma.aPIKey.findUnique;
  const origModelRouteFindMany = prisma.modelRouteConfig.findMany;
  const apiKeyRows = [
    { provider: "anthropic", baseURL: "https://api.anthropic.com/v1" },
    { provider: "custom_resp_mig", baseURL: "https://resp-mig.invalid/v1" },
    { provider: "custom_anth_mig", baseURL: "https://anth-mig.invalid/anthropic" },
    { provider: "custom_ds_switched", baseURL: "https://ds-switched.invalid/anthropic" },
  ];
  prisma.aPIKey.findMany = async () => apiKeyRows;
  prisma.aPIKey.findUnique = async ({ where }) => apiKeyRows.find((r) => r.provider === where?.provider) ?? null;
  prisma.modelRouteConfig.findMany = async () => [];

  const legacyKey = (provider, model, baseURL) => encodeURIComponent(
    JSON.stringify([provider, model.trim().toLowerCase(), baseURL ? new URL(baseURL).host.toLowerCase() : ""]),
  );
  const protoKey = (provider, model, baseURL, protocol) => encodeURIComponent(
    JSON.stringify([provider, model.trim().toLowerCase(), baseURL ? new URL(baseURL).host.toLowerCase() : "", protocol]),
  );

  t.after(async () => {
    prisma.aPIKey.findMany = origApiKeyFindMany;
    prisma.aPIKey.findUnique = origApiKeyFindUnique;
    prisma.modelRouteConfig.findMany = origModelRouteFindMany;
    rows.delete(LEGACY_CAPABILITY_PROTOCOL_KEY_MIGRATION);
    rows.delete("provider.requestProtocol.custom_resp_mig");
    rows.delete("provider.requestProtocol.custom_anth_mig");
    rows.delete("provider.requestProtocol.custom_ds_switched");
    await deleteProviderCapabilities("anthropic");
    await deleteProviderCapabilities("custom_resp_mig");
    await deleteProviderCapabilities("custom_anth_mig");
    await deleteProviderCapabilities("custom_ds_switched");
    compat.invalidateCapabilityCache();
  });

  // Reset migration marker & caches
  rows.delete(LEGACY_CAPABILITY_PROTOCOL_KEY_MIGRATION);
  compat.invalidateCapabilityCache();

  // 1. Built-in anthropic keeps canonical 3-tuple key under anthropic protocol,
  //    and isolates openai_compatible / openai_responses onto 4-tuple keys.
  const anthIdentity = { provider: "anthropic", model: "claude-sonnet-4", baseURL: "https://api.anthropic.com/v1", requestProtocol: "anthropic" };
  const anthLegacyId = legacyKey("anthropic", "claude-sonnet-4", "https://api.anthropic.com/v1");
  assert.equal(compat.identityKey(anthIdentity), anthLegacyId);
  assert.notEqual(compat.identityKey({ ...anthIdentity, requestProtocol: "openai_compatible" }), anthLegacyId);
  assert.notEqual(compat.identityKey({ ...anthIdentity, requestProtocol: "openai_responses" }), anthLegacyId);

  const anthProbedProfile = {
    ...compat.builtinCapability(anthIdentity),
    source: "probed",
    structuredModes: ["prompt_only"],
    failedModes: [],
    thinkingToggle: { supported: true, control: "thinking", effort: false },
    probedAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  };
  const anthOverrideProfile = {
    ...anthProbedProfile,
    source: "user_override",
    reasoningRequired: true,
    maxContext: 200_000,
  };
  rows.set(`modelCompatibility.v1.${anthLegacyId}.probed`, JSON.stringify(anthProbedProfile));
  rows.set(`modelCompatibility.v1.${anthLegacyId}.user_override`, JSON.stringify(anthOverrideProfile));
  rows.set(`modelCompatibility.v1.${anthLegacyId}.capacity_override`, JSON.stringify({
    maxContext: 500_000,
    maxOutputTokens: 16_384,
    updatedAt: "2026-12-02T00:00:00.000Z",
  }));
  rows.set(`modelCompatibility.probe.${anthLegacyId}`, JSON.stringify({ state: "succeeded", message: "探测完成" }));

  // 2. Non-anthropic openai_responses provider: legacy 3-tuple records migrate to 4-tuple and are deleted from 3-tuple
  rows.set("provider.requestProtocol.custom_resp_mig", "openai_responses");
  const respLegacyId = legacyKey("custom_resp_mig", "gpt-resp", "https://resp-mig.invalid/v1");
  const respTargetId = protoKey("custom_resp_mig", "gpt-resp", "https://resp-mig.invalid/v1", "openai_responses");
  const respProbed = {
    family: "openai",
    structuredModes: ["json_schema", "json_object", "prompt_only"],
    failedModes: ["json_schema"],
    thinkingToggle: { supported: false, control: "none", effort: true },
    reasoningField: "reasoning",
    source: "probed",
    updatedAt: "2026-12-01T00:00:00.000Z",
  };
  const respOverride = {
    ...respProbed,
    source: "user_override",
    structuredModes: ["json_object", "prompt_only"],
    failedModes: [],
  };
  rows.set(`modelCompatibility.v1.${respLegacyId}.probed`, JSON.stringify(respProbed));
  rows.set(`modelCompatibility.v1.${respLegacyId}.user_override`, JSON.stringify(respOverride));
  rows.set(`modelCompatibility.v1.${respLegacyId}.capacity_override`, JSON.stringify({
    maxContext: 256_000,
    updatedAt: "2026-12-02T00:00:00.000Z",
  }));
  rows.set(`modelCompatibility.probe.${respLegacyId}`, JSON.stringify({ state: "succeeded", message: "legacy resp" }));

  // 3. Non-anthropic anthropic provider with Anthropic-only profile migrates to 4-tuple and removes 3-tuple
  rows.set("provider.requestProtocol.custom_anth_mig", "anthropic");
  const customAnthLegacyId = legacyKey("custom_anth_mig", "claude-proxy", "https://anth-mig.invalid/anthropic");
  const customAnthTargetId = protoKey("custom_anth_mig", "claude-proxy", "https://anth-mig.invalid/anthropic", "anthropic");
  const customAnthProbed = {
    family: "anthropic",
    structuredModes: ["prompt_only"],
    failedModes: [],
    thinkingToggle: { supported: true, control: "thinking", effort: false },
    reasoningField: "reasoning",
    source: "probed",
    updatedAt: "2026-12-01T00:00:00.000Z",
  };
  rows.set(`modelCompatibility.v1.${customAnthLegacyId}.probed`, JSON.stringify(customAnthProbed));
  rows.set(`modelCompatibility.probe.${customAnthLegacyId}`, JSON.stringify({ state: "succeeded", message: "legacy anth" }));

  // 4. Non-anthropic provider switched from OpenAI-compatible to anthropic:
  //    OpenAI-compatible 3-tuple profile MUST NOT migrate to anthropic (and capacity from user_override is preserved).
  rows.set("provider.requestProtocol.custom_ds_switched", "anthropic");
  const dsLegacyId = legacyKey("custom_ds_switched", "ds-model", "https://ds-switched.invalid/anthropic");
  const dsTargetId = protoKey("custom_ds_switched", "ds-model", "https://ds-switched.invalid/anthropic", "anthropic");
  const dsOpenAiProbed = {
    family: "deepseek",
    structuredModes: ["json_object", "tool_calling", "prompt_only"],
    failedModes: ["json_object"],
    thinkingToggle: { supported: true, control: "thinking", effort: true },
    reasoningField: "reasoning_content",
    source: "probed",
    updatedAt: "2026-12-01T00:00:00.000Z",
  };
  const dsOpenAiOverride = {
    ...dsOpenAiProbed,
    source: "user_override",
    maxContext: 128_000,
    maxOutputTokens: 8_192,
  };
  rows.set(`modelCompatibility.v1.${dsLegacyId}.probed`, JSON.stringify(dsOpenAiProbed));
  rows.set(`modelCompatibility.v1.${dsLegacyId}.user_override`, JSON.stringify(dsOpenAiOverride));
  rows.set(`modelCompatibility.probe.${dsLegacyId}`, JSON.stringify({ state: "succeeded", message: "legacy openai" }));

  // Run one-time migration
  const firstRun = await migrateLegacyCapabilityProtocolKeys();
  assert.equal(firstRun.skipped, false);
  assert.equal(rows.get(LEGACY_CAPABILITY_PROTOCOL_KEY_MIGRATION), "done");

  // Built-in anthropic untouched on 3-tuple, readable under anthropic, isolated from openai_compatible/openai_responses
  assert.equal(rows.has(`modelCompatibility.v1.${anthLegacyId}.probed`), true);
  assert.equal(rows.has(`modelCompatibility.v1.${anthLegacyId}.user_override`), true);
  const loadedAnth = await compat.loadCapability(anthIdentity, { fresh: true });
  assert.equal(loadedAnth.source, "user_override");
  assert.equal(loadedAnth.reasoningRequired, true);
  assert.equal(loadedAnth.maxContext, 500_000);
  assert.equal((await probeStatus(anthIdentity)).state, "succeeded");
  const loadedAnthAsOpenAi = await compat.loadCapability({ ...anthIdentity, requestProtocol: "openai_compatible" }, { fresh: true });
  assert.equal(loadedAnthAsOpenAi.source, "builtin_default");
  assert.equal(loadedAnthAsOpenAi.reasoningRequired, undefined);
  assert.equal(loadedAnthAsOpenAi.maxContext, 500_000, "capacity_override is protocol-independent");

  // openai_responses migrated and deleted from 3-tuple so openai_compatible never misreads it
  assert.equal(rows.has(`modelCompatibility.v1.${respLegacyId}.probed`), false);
  assert.equal(rows.has(`modelCompatibility.v1.${respLegacyId}.user_override`), false);
  assert.equal(rows.has(`modelCompatibility.probe.${respLegacyId}`), false);
  assert.equal(rows.has(`modelCompatibility.v1.${respTargetId}.probed`), true);
  assert.equal(rows.has(`modelCompatibility.v1.${respTargetId}.user_override`), true);
  assert.equal(rows.has(`modelCompatibility.probe.${respTargetId}`), true);
  const respIdentity = { provider: "custom_resp_mig", model: "gpt-resp", baseURL: "https://resp-mig.invalid/v1", requestProtocol: "openai_responses" };
  const loadedResp = await compat.loadCapability(respIdentity, { fresh: true });
  assert.equal(loadedResp.source, "user_override");
  assert.deepEqual(loadedResp.structuredModes, ["json_object", "prompt_only"]);
  assert.equal(loadedResp.maxContext, 256_000);
  assert.equal((await probeStatus(respIdentity)).message, "legacy resp");
  const loadedRespAsCompat = await compat.loadCapability({ ...respIdentity, requestProtocol: "openai_compatible" }, { fresh: true });
  assert.equal(loadedRespAsCompat.source, "builtin_default");
  assert.equal(compat.storedCapacityOverride({ ...respIdentity, requestProtocol: "openai_compatible" }).maxContext, 256_000);

  // Anthropic-only custom provider record migrated and deleted from 3-tuple
  assert.equal(rows.has(`modelCompatibility.v1.${customAnthLegacyId}.probed`), false);
  assert.equal(rows.has(`modelCompatibility.probe.${customAnthLegacyId}`), false);
  assert.equal(rows.has(`modelCompatibility.v1.${customAnthTargetId}.probed`), true);
  assert.equal(rows.has(`modelCompatibility.probe.${customAnthTargetId}`), true);
  const customAnthIdentity = { provider: "custom_anth_mig", model: "claude-proxy", baseURL: "https://anth-mig.invalid/anthropic", requestProtocol: "anthropic" };
  assert.equal((await compat.loadCapability(customAnthIdentity, { fresh: true })).source, "probed");
  assert.equal((await probeStatus(customAnthIdentity)).message, "legacy anth");
  assert.equal((await compat.loadCapability({ ...customAnthIdentity, requestProtocol: "openai_compatible" }, { fresh: true })).source, "builtin_default");

  // OpenAI-compatible record stayed on 3-tuple; anthropic does NOT misread it, and capacity was preserved
  assert.equal(rows.has(`modelCompatibility.v1.${dsLegacyId}.probed`), true);
  assert.equal(rows.has(`modelCompatibility.v1.${dsLegacyId}.user_override`), true);
  assert.equal(rows.has(`modelCompatibility.probe.${dsLegacyId}`), true);
  assert.equal(rows.has(`modelCompatibility.v1.${dsTargetId}.probed`), false);
  assert.equal(rows.has(`modelCompatibility.v1.${dsTargetId}.user_override`), false);
  assert.equal(rows.has(`modelCompatibility.probe.${dsTargetId}`), false);
  const dsAnthIdentity = { provider: "custom_ds_switched", model: "ds-model", baseURL: "https://ds-switched.invalid/anthropic", requestProtocol: "anthropic" };
  const loadedDsAnth = await compat.loadCapability(dsAnthIdentity, { fresh: true });
  assert.equal(loadedDsAnth.source, "builtin_default");
  assert.deepEqual(loadedDsAnth.structuredModes, ["prompt_only"]);
  assert.equal(loadedDsAnth.maxContext, 128_000, "capacity from legacy user_override preserved");
  assert.equal(loadedDsAnth.maxOutputTokens, 8_192, "capacity from legacy user_override preserved");
  const loadedDsCompat = await compat.loadCapability({ ...dsAnthIdentity, requestProtocol: "openai_compatible" }, { fresh: true });
  assert.equal(loadedDsCompat.source, "user_override");
  assert.deepEqual(loadedDsCompat.structuredModes, ["json_object", "tool_calling", "prompt_only"]);

  // Second run is idempotent
  const secondRun = await migrateLegacyCapabilityProtocolKeys();
  assert.equal(secondRun.skipped, true);
  assert.deepEqual(secondRun.migratedKeys, []);
});

test("Spark MaaS stays prompt_only even when requestProtocol is openai_responses", () => {
  const { getJsonCapability } = require("../dist/llm/capabilities.js");
  const { filterCompatibleFallbackCandidates } = require("../dist/llm/modelCapabilities.js");

  const sparkCases = [
    { provider: "custom_xfyun", model: "spark-x2.6", baseURL: "https://maas-api.cn-huabei-1.xf-yun.com/v1", requestProtocol: "openai_responses" },
    { provider: "spark", model: "generalv3.5", baseURL: "https://relay.invalid/v1", requestProtocol: "openai_responses" },
    { provider: "custom_relay", model: "xfyun-spark-pro", baseURL: "https://relay.invalid/v1", requestProtocol: "openai_responses" },
  ];

  for (const spark of sparkCases) {
    const builtin = compat.builtinCapability(spark);
    assert.equal(builtin.family, "spark");
    assert.deepEqual(builtin.structuredModes, ["prompt_only"]);

    const resolved = compat.resolveCapability(spark);
    assert.deepEqual(resolved.structuredModes, ["prompt_only"]);

    const structured = resolveStructuredOutputProfile(spark);
    assert.deepEqual(structured.structuredModes, ["prompt_only"]);
    assert.equal(structured.nativeJsonSchema, false);
    assert.equal(structured.nativeJsonObject, false);
    assert.equal(structured.preferredStructuredStrategy, "prompt_json");

    assert.deepEqual(
      getJsonCapability(spark.provider, spark.model, spark.baseURL, spark.requestProtocol),
      { supportsJsonObject: false, supportsJsonSchema: false },
    );
  }

  const filtered = filterCompatibleFallbackCandidates(
    [
      { provider: "custom_xfyun", model: "spark-x2.6", baseURL: "https://maas-api.cn-huabei-1.xf-yun.com/v1", requestProtocol: "openai_responses" },
      { provider: "custom_other", model: "gpt-resp-ok", baseURL: "https://other.invalid/v1", requestProtocol: "openai_responses" },
    ],
    { structuredOutput: true, strictJsonSchema: true, requiredStructuredMode: "json_schema" },
  );
  assert.deepEqual(filtered.compatible.map((c) => c.model), ["gpt-resp-ok"]);
  assert.deepEqual(filtered.skipped.map((s) => s.candidate.model), ["spark-x2.6"]);
});

test("legacy 3-tuple migration handles route-level protocols, bidirectional isolation, sibling consistency, and lossless capacity merging", async (t) => {
  const { prisma } = require("../dist/db/prisma.js");
  const {
    deleteProviderCapabilities,
    migrateLegacyCapabilityProtocolKeys,
    LEGACY_CAPABILITY_PROTOCOL_KEY_MIGRATION,
    probeStatus,
  } = require("../dist/llm/compatibility/probing.js");
  const origApiKeyFindMany = prisma.aPIKey.findMany;
  const origApiKeyFindUnique = prisma.aPIKey.findUnique;
  const origModelRouteFindMany = prisma.modelRouteConfig.findMany;

  const apiKeyRows = [
    { provider: "anthropic", baseURL: "https://api.anthropic.com/v1", model: "claude-switched" },
    { provider: "custom_route_resp", baseURL: "https://route-resp.invalid/v1", model: "default-model" },
    { provider: "custom_route_anth", baseURL: "https://route-anth.invalid/v1", model: "default-model" },
    { provider: "custom_sibling_mix", baseURL: "https://sibling-mix.invalid/anthropic", model: "mix-model" },
    { provider: "custom_mixed_routes", baseURL: "https://mixed-routes.invalid/v1", model: "dual-model" },
    { provider: "custom_preexist_4t", baseURL: "https://preexist-4t.invalid/v1", model: "resp-model" },
    { provider: "custom_anth_probe_on_resp", baseURL: "https://anth-on-resp.invalid/v1", model: "claude-via-proxy" },
  ];
  const routeRows = [
    // 1. Single-model route override to openai_responses (provider stays default openai_compatible)
    { provider: "custom_route_resp", model: "resp-only", requestProtocol: "openai_responses" },
    // 2. Single-model route override to anthropic (provider stays default openai_compatible)
    { provider: "custom_route_anth", model: "anth-only", requestProtocol: "anthropic" },
    { provider: "custom_route_anth", model: "openai-on-anth-route", requestProtocol: "openai_compatible" },
    { provider: "custom_route_anth", model: "openai-on-anth-route", requestProtocol: "anthropic" },
    // 5. Same (provider, model) actively using BOTH openai_compatible (auto -> default) and openai_responses
    { provider: "custom_mixed_routes", model: "dual-model", requestProtocol: "auto" },
    { provider: "custom_mixed_routes", model: "dual-model", requestProtocol: "openai_responses" },
  ];
  prisma.aPIKey.findMany = async () => apiKeyRows;
  prisma.aPIKey.findUnique = async ({ where }) => apiKeyRows.find((r) => r.provider === where?.provider) ?? null;
  prisma.modelRouteConfig.findMany = async () => routeRows;

  const legacyKey = (provider, model, baseURL) => encodeURIComponent(
    JSON.stringify([provider, model.trim().toLowerCase(), baseURL ? new URL(baseURL).host.toLowerCase() : ""]),
  );
  const protoKey = (provider, model, baseURL, protocol) => encodeURIComponent(
    JSON.stringify([provider, model.trim().toLowerCase(), baseURL ? new URL(baseURL).host.toLowerCase() : "", protocol]),
  );

  const providers = apiKeyRows.map((row) => row.provider);
  t.after(async () => {
    prisma.aPIKey.findMany = origApiKeyFindMany;
    prisma.aPIKey.findUnique = origApiKeyFindUnique;
    prisma.modelRouteConfig.findMany = origModelRouteFindMany;
    rows.delete(LEGACY_CAPABILITY_PROTOCOL_KEY_MIGRATION);
    rows.delete("provider.requestProtocol.anthropic");
    rows.delete("provider.requestProtocol.custom_sibling_mix");
    rows.delete("provider.requestProtocol.custom_preexist_4t");
    rows.delete("provider.requestProtocol.custom_anth_probe_on_resp");
    for (const provider of providers) {
      await deleteProviderCapabilities(provider);
    }
    compat.invalidateCapabilityCache();
  });

  rows.delete(LEGACY_CAPABILITY_PROTOCOL_KEY_MIGRATION);
  compat.invalidateCapabilityCache();

  const openAiProfile = (source, extra = {}) => ({
    family: "openai",
    structuredModes: ["json_schema", "json_object", "prompt_only"],
    failedModes: ["json_schema"],
    thinkingToggle: { supported: false, control: "none", effort: true },
    reasoningField: "reasoning",
    source,
    updatedAt: "2026-12-01T00:00:00.000Z",
    ...extra,
  });
  const anthropicOnlyProfile = (source, extra = {}) => ({
    family: "anthropic",
    structuredModes: ["prompt_only"],
    failedModes: [],
    thinkingToggle: { supported: true, control: "thinking", effort: false },
    reasoningField: "reasoning",
    source,
    updatedAt: "2026-12-01T00:00:00.000Z",
    ...extra,
  });

  // Case 1: Single-model route override to openai_responses
  const routeRespLegacyId = legacyKey("custom_route_resp", "resp-only", "https://route-resp.invalid/v1");
  const routeRespTargetId = protoKey("custom_route_resp", "resp-only", "https://route-resp.invalid/v1", "openai_responses");
  rows.set(`modelCompatibility.v1.${routeRespLegacyId}.probed`, JSON.stringify(openAiProfile("probed")));
  rows.set(`modelCompatibility.v1.${routeRespLegacyId}.user_override`, JSON.stringify(openAiProfile("user_override", {
    maxContext: 192_000,
    maxOutputTokens: 16_000,
  })));
  rows.set(`modelCompatibility.probe.${routeRespLegacyId}`, JSON.stringify({ state: "succeeded", message: "route resp" }));

  // Case 2a: Single-model route override to anthropic with Anthropic-only profile -> migrates to anthropic 4-tuple
  const routeAnthOnlyLegacyId = legacyKey("custom_route_anth", "anth-only", "https://route-anth.invalid/v1");
  const routeAnthOnlyTargetId = protoKey("custom_route_anth", "anth-only", "https://route-anth.invalid/v1", "anthropic");
  rows.set(`modelCompatibility.v1.${routeAnthOnlyLegacyId}.probed`, JSON.stringify(anthropicOnlyProfile("probed")));
  rows.set(`modelCompatibility.probe.${routeAnthOnlyLegacyId}`, JSON.stringify({ state: "succeeded", message: "route anth" }));

  // Case 2b: Single-model route override to anthropic with OpenAI-compatible profile -> stays on 3-tuple, capacity preserved
  const routeAnthOpenAiLegacyId = legacyKey("custom_route_anth", "openai-on-anth-route", "https://route-anth.invalid/v1");
  const routeAnthOpenAiTargetId = protoKey("custom_route_anth", "openai-on-anth-route", "https://route-anth.invalid/v1", "anthropic");
  rows.set(`modelCompatibility.v1.${routeAnthOpenAiLegacyId}.probed`, JSON.stringify(openAiProfile("probed")));
  rows.set(`modelCompatibility.v1.${routeAnthOpenAiLegacyId}.user_override`, JSON.stringify(openAiProfile("user_override", {
    maxContext: 128_000,
  })));

  // Case 3: Built-in anthropic switched to openai_compatible -> Anthropic-only 3-tuple stays on 3-tuple, capacity preserved
  rows.set("provider.requestProtocol.anthropic", "openai_compatible");
  const builtInAnthLegacyId = legacyKey("anthropic", "claude-switched", "https://api.anthropic.com/v1");
  const builtInAnthOpenAiId = protoKey("anthropic", "claude-switched", "https://api.anthropic.com/v1", "openai_compatible");
  rows.set(`modelCompatibility.v1.${builtInAnthLegacyId}.probed`, JSON.stringify(anthropicOnlyProfile("probed")));
  rows.set(`modelCompatibility.v1.${builtInAnthLegacyId}.user_override`, JSON.stringify(anthropicOnlyProfile("user_override", {
    maxContext: 200_000,
  })));
  rows.set(`modelCompatibility.probe.${builtInAnthLegacyId}`, JSON.stringify({ state: "succeeded", message: "builtin anth" }));

  // Case 4: Sibling OpenAI-compatible .probed + prompt_only .user_override + partial .capacity_override on anthropic provider
  rows.set("provider.requestProtocol.custom_sibling_mix", "anthropic");
  const siblingLegacyId = legacyKey("custom_sibling_mix", "mix-model", "https://sibling-mix.invalid/anthropic");
  const siblingAnthId = protoKey("custom_sibling_mix", "mix-model", "https://sibling-mix.invalid/anthropic", "anthropic");
  rows.set(`modelCompatibility.v1.${siblingLegacyId}.probed`, JSON.stringify(openAiProfile("probed")));
  rows.set(`modelCompatibility.v1.${siblingLegacyId}.user_override`, JSON.stringify(anthropicOnlyProfile("user_override", {
    maxContext: 300_000,
    maxOutputTokens: 32_000,
  })));
  rows.set(`modelCompatibility.v1.${siblingLegacyId}.capacity_override`, JSON.stringify({
    maxOutputTokens: 8_192,
    updatedAt: "2026-12-02T00:00:00.000Z",
  }));
  rows.set(`modelCompatibility.probe.${siblingLegacyId}`, JSON.stringify({ state: "succeeded", message: "sibling openai" }));

  // Case 5: Mixed openai_compatible (auto) + openai_responses routes on same (provider, model) -> stays on 3-tuple, capacity preserved
  const mixedLegacyId = legacyKey("custom_mixed_routes", "dual-model", "https://mixed-routes.invalid/v1");
  const mixedRespId = protoKey("custom_mixed_routes", "dual-model", "https://mixed-routes.invalid/v1", "openai_responses");
  rows.set(`modelCompatibility.v1.${mixedLegacyId}.probed`, JSON.stringify(openAiProfile("probed")));
  rows.set(`modelCompatibility.v1.${mixedLegacyId}.user_override`, JSON.stringify(openAiProfile("user_override", {
    maxContext: 400_000,
  })));

  // Case 6: Pre-existing 4-tuple .user_override (no capacity) + legacy 3-tuple .user_override (with maxContext)
  rows.set("provider.requestProtocol.custom_preexist_4t", "openai_responses");
  const preexistLegacyId = legacyKey("custom_preexist_4t", "resp-model", "https://preexist-4t.invalid/v1");
  const preexistTargetId = protoKey("custom_preexist_4t", "resp-model", "https://preexist-4t.invalid/v1", "openai_responses");
  const existingTargetOverride = openAiProfile("user_override", { structuredModes: ["json_object", "prompt_only"], failedModes: [] });
  rows.set(`modelCompatibility.v1.${preexistTargetId}.user_override`, JSON.stringify(existingTargetOverride));
  rows.set(`modelCompatibility.v1.${preexistLegacyId}.user_override`, JSON.stringify(openAiProfile("user_override", {
    structuredModes: ["json_schema", "prompt_only"],
    maxContext: 512_000,
  })));

  // Case 7: Anthropic-only .probed on non-anthropic provider configured as openai_responses -> MUST NOT move to openai_responses
  rows.set("provider.requestProtocol.custom_anth_probe_on_resp", "openai_responses");
  const anthOnRespLegacyId = legacyKey("custom_anth_probe_on_resp", "claude-via-proxy", "https://anth-on-resp.invalid/v1");
  const anthOnRespTargetId = protoKey("custom_anth_probe_on_resp", "claude-via-proxy", "https://anth-on-resp.invalid/v1", "openai_responses");
  rows.set(`modelCompatibility.v1.${anthOnRespLegacyId}.probed`, JSON.stringify(anthropicOnlyProfile("probed")));
  rows.set(`modelCompatibility.probe.${anthOnRespLegacyId}`, JSON.stringify({ state: "succeeded", message: "anth probe" }));

  const res = await migrateLegacyCapabilityProtocolKeys();
  assert.equal(res.skipped, false);

  // Assert Case 1: route-level openai_responses migrated + capacity preserved across protocols
  assert.equal(rows.has(`modelCompatibility.v1.${routeRespLegacyId}.probed`), false);
  assert.equal(rows.has(`modelCompatibility.v1.${routeRespLegacyId}.user_override`), false);
  assert.equal(rows.has(`modelCompatibility.probe.${routeRespLegacyId}`), false);
  assert.equal(rows.has(`modelCompatibility.v1.${routeRespTargetId}.probed`), true);
  assert.equal(rows.has(`modelCompatibility.v1.${routeRespTargetId}.user_override`), true);
  assert.equal(rows.has(`modelCompatibility.probe.${routeRespTargetId}`), true);
  const routeRespIdentity = { provider: "custom_route_resp", model: "resp-only", baseURL: "https://route-resp.invalid/v1", requestProtocol: "openai_responses" };
  assert.equal((await compat.loadCapability(routeRespIdentity, { fresh: true })).source, "user_override");
  assert.equal((await probeStatus(routeRespIdentity)).message, "route resp");
  const routeRespAsCompat = await compat.loadCapability({ ...routeRespIdentity, requestProtocol: "openai_compatible" }, { fresh: true });
  assert.equal(routeRespAsCompat.source, "builtin_default");
  assert.equal(routeRespAsCompat.maxContext, 192_000);
  assert.equal(routeRespAsCompat.maxOutputTokens, 16_000);

  // Assert Case 2a & 2b: route-level anthropic
  assert.equal(rows.has(`modelCompatibility.v1.${routeAnthOnlyLegacyId}.probed`), false);
  assert.equal(rows.has(`modelCompatibility.probe.${routeAnthOnlyLegacyId}`), false);
  assert.equal(rows.has(`modelCompatibility.v1.${routeAnthOnlyTargetId}.probed`), true);
  assert.equal(rows.has(`modelCompatibility.probe.${routeAnthOnlyTargetId}`), true);
  assert.equal(rows.has(`modelCompatibility.v1.${routeAnthOpenAiLegacyId}.probed`), true);
  assert.equal(rows.has(`modelCompatibility.v1.${routeAnthOpenAiLegacyId}.user_override`), true);
  assert.equal(rows.has(`modelCompatibility.v1.${routeAnthOpenAiTargetId}.probed`), false);
  const routeAnthOpenAiCap = JSON.parse(rows.get(`modelCompatibility.v1.${routeAnthOpenAiLegacyId}.capacity_override`));
  assert.equal(routeAnthOpenAiCap.maxContext, 128_000);

  // Assert Case 3: built-in anthropic stays on 3-tuple and is not misread as openai_compatible
  assert.equal(rows.has(`modelCompatibility.v1.${builtInAnthLegacyId}.probed`), true);
  assert.equal(rows.has(`modelCompatibility.v1.${builtInAnthLegacyId}.user_override`), true);
  assert.equal(rows.has(`modelCompatibility.probe.${builtInAnthLegacyId}`), true);
  assert.equal(rows.has(`modelCompatibility.v1.${builtInAnthOpenAiId}.probed`), false);
  assert.equal(rows.has(`modelCompatibility.v1.${builtInAnthOpenAiId}.user_override`), false);
  const builtInAnthAsOpenAi = await compat.loadCapability({ provider: "anthropic", model: "claude-switched", baseURL: "https://api.anthropic.com/v1", requestProtocol: "openai_compatible" }, { fresh: true });
  assert.equal(builtInAnthAsOpenAi.source, "builtin_default");
  assert.equal(builtInAnthAsOpenAi.maxContext, 200_000);

  // Assert Case 4: sibling consistency + partial capacity merge (keeps existing maxOutputTokens, adds missing maxContext)
  assert.equal(rows.has(`modelCompatibility.v1.${siblingLegacyId}.probed`), true);
  assert.equal(rows.has(`modelCompatibility.v1.${siblingLegacyId}.user_override`), true);
  assert.equal(rows.has(`modelCompatibility.probe.${siblingLegacyId}`), true);
  assert.equal(rows.has(`modelCompatibility.v1.${siblingAnthId}.probed`), false);
  assert.equal(rows.has(`modelCompatibility.v1.${siblingAnthId}.user_override`), false);
  const siblingCap = JSON.parse(rows.get(`modelCompatibility.v1.${siblingLegacyId}.capacity_override`));
  assert.equal(siblingCap.maxContext, 300_000);
  assert.equal(siblingCap.maxOutputTokens, 8_192, "existing explicit capacity field must not be overwritten");

  // Assert Case 5: mixed openai_compatible + openai_responses stays on 3-tuple, capacity preserved
  assert.equal(rows.has(`modelCompatibility.v1.${mixedLegacyId}.probed`), true);
  assert.equal(rows.has(`modelCompatibility.v1.${mixedLegacyId}.user_override`), true);
  assert.equal(rows.has(`modelCompatibility.v1.${mixedRespId}.probed`), false);
  assert.equal(rows.has(`modelCompatibility.v1.${mixedRespId}.user_override`), false);
  const mixedAsResp = await compat.loadCapability({ provider: "custom_mixed_routes", model: "dual-model", baseURL: "https://mixed-routes.invalid/v1", requestProtocol: "openai_responses" }, { fresh: true });
  assert.equal(mixedAsResp.source, "builtin_default");
  assert.equal(mixedAsResp.maxContext, 400_000);

  // Assert Case 6: pre-existing 4-tuple .user_override is not overwritten, legacy 3-tuple deleted, capacity preserved
  assert.equal(rows.has(`modelCompatibility.v1.${preexistLegacyId}.user_override`), false);
  assert.deepEqual(JSON.parse(rows.get(`modelCompatibility.v1.${preexistTargetId}.user_override`)).structuredModes, ["json_object", "prompt_only"]);
  const preexistCap = JSON.parse(rows.get(`modelCompatibility.v1.${preexistLegacyId}.capacity_override`));
  assert.equal(preexistCap.maxContext, 512_000);

  // Assert Case 7: Anthropic-only .probed on openai_responses provider stays on 3-tuple
  assert.equal(rows.has(`modelCompatibility.v1.${anthOnRespLegacyId}.probed`), true);
  assert.equal(rows.has(`modelCompatibility.probe.${anthOnRespLegacyId}`), true);
  assert.equal(rows.has(`modelCompatibility.v1.${anthOnRespTargetId}.probed`), false);
  assert.equal(rows.has(`modelCompatibility.probe.${anthOnRespTargetId}`), false);
});

test("legacy 3-tuple user_override capacity survives upgrade on default protocol and later switch to anthropic or openai_responses", async (t) => {
  const { prisma } = require("../dist/db/prisma.js");
  const {
    deleteProviderCapabilities,
    migrateLegacyCapabilityProtocolKeys,
    LEGACY_CAPABILITY_PROTOCOL_KEY_MIGRATION,
  } = require("../dist/llm/compatibility/probing.js");
  const origApiKeyFindMany = prisma.aPIKey.findMany;
  const origApiKeyFindUnique = prisma.aPIKey.findUnique;
  const origModelRouteFindMany = prisma.modelRouteConfig.findMany;

  const apiKeyRows = [
    { provider: "custom_default_then_switch", baseURL: "https://default-switch.invalid/v1", model: "default-model" },
    { provider: "custom_default_partial_cap", baseURL: "https://default-partial.invalid/v1", model: "partial-model" },
    { provider: "anthropic", baseURL: "https://api.anthropic.com/v1", model: "claude-default-switch" },
  ];
  prisma.aPIKey.findMany = async () => apiKeyRows;
  prisma.aPIKey.findUnique = async ({ where }) => apiKeyRows.find((r) => r.provider === where?.provider) ?? null;
  prisma.modelRouteConfig.findMany = async () => [];

  const legacyKey = (provider, model, baseURL) => encodeURIComponent(
    JSON.stringify([provider, model.trim().toLowerCase(), baseURL ? new URL(baseURL).host.toLowerCase() : ""]),
  );

  const providers = apiKeyRows.map((row) => row.provider);
  t.after(async () => {
    prisma.aPIKey.findMany = origApiKeyFindMany;
    prisma.aPIKey.findUnique = origApiKeyFindUnique;
    prisma.modelRouteConfig.findMany = origModelRouteFindMany;
    rows.delete(LEGACY_CAPABILITY_PROTOCOL_KEY_MIGRATION);
    for (const provider of providers) {
      await deleteProviderCapabilities(provider);
    }
    compat.invalidateCapabilityCache();
  });

  rows.delete(LEGACY_CAPABILITY_PROTOCOL_KEY_MIGRATION);
  compat.invalidateCapabilityCache();

  const defaultSwitchLegacyId = legacyKey("custom_default_then_switch", "default-model", "https://default-switch.invalid/v1");
  rows.set(`modelCompatibility.v1.${defaultSwitchLegacyId}.user_override`, JSON.stringify({
    family: "openai",
    structuredModes: ["json_schema", "json_object", "prompt_only"],
    failedModes: [],
    thinkingToggle: { supported: false, control: "none", effort: true },
    reasoningField: "reasoning",
    maxContext: 256_000,
    maxOutputTokens: 16_384,
    source: "user_override",
    updatedAt: "2026-12-01T00:00:00.000Z",
  }));

  const defaultPartialLegacyId = legacyKey("custom_default_partial_cap", "partial-model", "https://default-partial.invalid/v1");
  rows.set(`modelCompatibility.v1.${defaultPartialLegacyId}.user_override`, JSON.stringify({
    family: "openai",
    structuredModes: ["json_object", "prompt_only"],
    failedModes: [],
    thinkingToggle: { supported: false, control: "none", effort: false },
    reasoningField: "none",
    maxContext: 300_000,
    maxOutputTokens: 24_000,
    source: "user_override",
    updatedAt: "2026-12-01T00:00:00.000Z",
  }));
  rows.set(`modelCompatibility.v1.${defaultPartialLegacyId}.capacity_override`, JSON.stringify({
    maxOutputTokens: 8_192,
    updatedAt: "2026-12-02T00:00:00.000Z",
  }));

  const builtInAnthLegacyId = legacyKey("anthropic", "claude-default-switch", "https://api.anthropic.com/v1");
  rows.set(`modelCompatibility.v1.${builtInAnthLegacyId}.user_override`, JSON.stringify({
    family: "anthropic",
    structuredModes: ["prompt_only"],
    failedModes: [],
    thinkingToggle: { supported: true, control: "thinking", effort: false },
    reasoningField: "reasoning",
    maxContext: 200_000,
    maxOutputTokens: 12_000,
    source: "user_override",
    updatedAt: "2026-12-01T00:00:00.000Z",
  }));

  const res = await migrateLegacyCapabilityProtocolKeys();
  assert.equal(res.skipped, false);
  assert.equal(rows.get(LEGACY_CAPABILITY_PROTOCOL_KEY_MIGRATION), "done");

  // All 3 legacy 3-tuple .user_override rows remain intact
  assert.equal(rows.has(`modelCompatibility.v1.${defaultSwitchLegacyId}.user_override`), true);
  assert.equal(rows.has(`modelCompatibility.v1.${defaultPartialLegacyId}.user_override`), true);
  assert.equal(rows.has(`modelCompatibility.v1.${builtInAnthLegacyId}.user_override`), true);

  // All 3 .capacity_override rows exist with exact merged values
  assert.deepEqual(
    JSON.parse(rows.get(`modelCompatibility.v1.${defaultSwitchLegacyId}.capacity_override`)),
    { maxContext: 256_000, maxOutputTokens: 16_384, updatedAt: "2026-12-01T00:00:00.000Z" },
  );
  assert.deepEqual(
    JSON.parse(rows.get(`modelCompatibility.v1.${defaultPartialLegacyId}.capacity_override`)),
    { maxContext: 300_000, maxOutputTokens: 8_192, updatedAt: "2026-12-02T00:00:00.000Z" },
  );
  assert.deepEqual(
    JSON.parse(rows.get(`modelCompatibility.v1.${builtInAnthLegacyId}.capacity_override`)),
    { maxContext: 200_000, maxOutputTokens: 12_000, updatedAt: "2026-12-01T00:00:00.000Z" },
  );

  // Simulate switching protocols after upgrade (without re-running migration)
  const switchedToAnth = {
    provider: "custom_default_then_switch",
    model: "default-model",
    baseURL: "https://default-switch.invalid/anthropic",
    requestProtocol: "anthropic",
  };
  const loadedSwitchedAnth = await compat.loadCapability(switchedToAnth, { fresh: true });
  assert.equal(loadedSwitchedAnth.source, "builtin_default");
  assert.equal(loadedSwitchedAnth.maxContext, 256_000);
  assert.equal(loadedSwitchedAnth.maxOutputTokens, 16_384);
  assert.deepEqual(compat.storedCapacityOverride(switchedToAnth), {
    maxContext: 256_000,
    maxOutputTokens: 16_384,
    hasAny: true,
  });

  const switchedToResp = {
    provider: "custom_default_then_switch",
    model: "default-model",
    baseURL: "https://default-switch.invalid/v1",
    requestProtocol: "openai_responses",
  };
  const loadedSwitchedResp = await compat.loadCapability(switchedToResp, { fresh: true });
  assert.equal(loadedSwitchedResp.source, "builtin_default");
  assert.equal(loadedSwitchedResp.maxContext, 256_000);
  assert.equal(loadedSwitchedResp.maxOutputTokens, 16_384);
  assert.deepEqual(compat.storedCapacityOverride(switchedToResp), {
    maxContext: 256_000,
    maxOutputTokens: 16_384,
    hasAny: true,
  });

  const partialSwitchedResp = {
    provider: "custom_default_partial_cap",
    model: "partial-model",
    baseURL: "https://default-partial.invalid/v1",
    requestProtocol: "openai_responses",
  };
  const loadedPartialResp = await compat.loadCapability(partialSwitchedResp, { fresh: true });
  assert.equal(loadedPartialResp.maxContext, 300_000);
  assert.equal(loadedPartialResp.maxOutputTokens, 8_192);

  for (const requestProtocol of ["openai_compatible", "openai_responses"]) {
    const builtInAnthSwitched = {
      provider: "anthropic",
      model: "claude-default-switch",
      baseURL: "https://api.anthropic.com/v1",
      requestProtocol,
    };
    const loadedBuiltInAnth = await compat.loadCapability(builtInAnthSwitched, { fresh: true });
    assert.equal(loadedBuiltInAnth.source, "builtin_default");
    assert.equal(loadedBuiltInAnth.maxContext, 200_000);
    assert.equal(loadedBuiltInAnth.maxOutputTokens, 12_000);
  }
});
