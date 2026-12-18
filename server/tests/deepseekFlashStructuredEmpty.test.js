require("./fixtures/compatibilitySettings.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { z } = require("zod");
const store = require("../dist/llm/compatibility/store.js");
store.recordFailedMode = async () => {};
const compat = require("../dist/llm/compatibility/index.js");
const factory = require("../dist/llm/factory.js");
const structuredFallbackSettings = require("../dist/llm/structuredFallbackSettings.js");
const { isDeepSeekThinkingModeProvider, resolveProviderReasoningBehavior } = require("../dist/llm/reasoning.js");
const structuredInvoke = require("../dist/llm/structuredInvoke.js");

const schema = z.object({ ok: z.literal(true) });
const official = {
  provider: "deepseek",
  model: "deepseek-flash",
  baseURL: "https://api.deepseek.com/v1",
};
const emptyFixture = {
  ...official,
  model: "deepseek-flash-empty-fixture",
};

function staleProfile(input, source = "probed") {
  return {
    ...compat.builtinCapability(input),
    source,
    reasoningRequired: true,
    thinkingToggle: { supported: false, control: source === "probed" ? "thinking" : "none", effort: true },
  };
}

test("official DeepSeek Flash structured calls disable thinking despite a stale probe", async (t) => {
  factory.setProviderSecretCache("deepseek", { key: "fixture-key", reasoningEnabled: true, reasoningEffort: "high" });
  t.after(() => factory.setProviderSecretCache("deepseek", null));
  for (const model of ["deepseek-flash", "deepseek-v4-flash", "vendor/deepseek-v4.1-flash"]) {
    const input = { ...official, model };
    await compat.saveCapability(input, staleProfile(input));
    assert.equal(isDeepSeekThinkingModeProvider("deepseek", input.baseURL, model), true, model);
    for (const reasoningEnabled of [undefined, true]) {
      const resolved = await factory.resolveLLMClientOptions("deepseek", {
        ...input,
        executionMode: "structured",
        structuredStrategy: "json_object",
        reasoningEnabled,
        reasoningEffort: "high",
      });
      assert.equal(resolved.structuredProfile.requiresNonThinkingForStructured, true, model);
      assert.equal(resolved.structuredProfile.supportsReasoningToggle, true, model);
      assert.equal(resolved.reasoningEnabled, false, model);
      assert.equal(resolved.reasoningForcedOff, true, model);
      assert.deepEqual(resolved.modelKwargs.thinking, { type: "disabled" }, model);
      assert.equal(resolved.modelKwargs.reasoning_effort, undefined, model);
    }
    const plain = await factory.resolveLLMClientOptions("deepseek", {
      ...input,
      reasoningEnabled: true,
      reasoningEffort: "high",
    });
    assert.equal(plain.reasoningEnabled, true, model);
    assert.equal(plain.executionMode, "plain");
    assert.notDeepEqual(plain.modelKwargs?.thinking, { type: "disabled" }, model);
    const plainOff = await factory.resolveLLMClientOptions("deepseek", {
      ...input,
      reasoningEnabled: false,
    });
    assert.equal(plainOff.reasoningEnabled, false, model);
    assert.deepEqual(plainOff.modelKwargs.thinking, { type: "disabled" }, model);
    assert.equal(plainOff.modelKwargs.reasoning_effort, undefined, model);
  }
});

test("a user override cannot suppress the official DeepSeek Flash thinking-off parameter", async (t) => {
  factory.setProviderSecretCache("deepseek", { key: "fixture-key" });
  t.after(() => factory.setProviderSecretCache("deepseek", null));
  const input = { ...official, model: "deepseek-pro" };
  await compat.saveCapability(input, staleProfile(input, "user_override"));
  const resolved = await factory.resolveLLMClientOptions("deepseek", {
    ...input,
    executionMode: "structured",
  });
  assert.equal(resolved.reasoningEnabled, false);
  assert.deepEqual(resolved.modelKwargs.thinking, { type: "disabled" });
  assert.equal(resolved.modelKwargs.reasoning_effort, undefined);
});

test("official DeepSeek Flash disables thinking on Responses and Anthropic protocols", async (t) => {
  factory.setProviderSecretCache("deepseek", { key: "fixture-key", reasoningEnabled: true, reasoningEffort: "high" });
  t.after(() => factory.setProviderSecretCache("deepseek", null));
  const input = { ...official, model: "deepseek-v4-flash" };
  await compat.saveCapability(input, staleProfile(input));

  const responsesOff = resolveProviderReasoningBehavior({
    provider: "deepseek",
    baseURL: input.baseURL,
    model: input.model,
    requestProtocol: "openai_responses",
    reasoningEnabled: false,
    minimizeRequiredThinking: true,
  });
  assert.equal(responsesOff.reasoningEnabled, false);
  assert.equal(responsesOff.reasoningEffort, null);
  assert.deepEqual(responsesOff.modelKwargs, { reasoning: { effort: "none" } });
  assert.equal(responsesOff.modelKwargs.reasoning_effort, undefined);

  for (const requestProtocol of ["openai_responses", "anthropic"]) {
    for (const reasoningEnabled of [undefined, true]) {
      const resolved = await factory.resolveLLMClientOptions("deepseek", {
        ...input,
        executionMode: "structured",
        requestProtocol,
        reasoningEnabled,
        reasoningEffort: "high",
      });
      assert.equal(resolved.requestProtocol, requestProtocol);
      assert.equal(resolved.reasoningEnabled, false, requestProtocol);
      assert.equal(resolved.reasoningForcedOff, true, requestProtocol);
      if (requestProtocol === "openai_responses") {
        assert.deepEqual(resolved.modelKwargs, { reasoning: { effort: "none" } }, requestProtocol);
      } else {
        assert.deepEqual(resolved.modelKwargs, { thinking: { type: "disabled" } }, requestProtocol);
      }
    }
    const plainOff = await factory.resolveLLMClientOptions("deepseek", {
      ...input,
      requestProtocol,
      reasoningEnabled: false,
    });
    assert.equal(plainOff.reasoningEnabled, false, requestProtocol);
    if (requestProtocol === "openai_responses") {
      assert.deepEqual(plainOff.modelKwargs, { reasoning: { effort: "none" } }, requestProtocol);
    } else {
      assert.deepEqual(plainOff.modelKwargs, { thinking: { type: "disabled" } }, requestProtocol);
    }
  }

  const responsesOn = await factory.resolveLLMClientOptions("deepseek", {
    ...input,
    requestProtocol: "openai_responses",
    reasoningEnabled: true,
    reasoningEffort: "max",
  });
  assert.equal(responsesOn.reasoningEnabled, true);
  assert.deepEqual(responsesOn.modelKwargs.reasoning, { effort: "max" });

  const relay = resolveProviderReasoningBehavior({
    provider: "custom_relay_flash",
    baseURL: "https://relay.invalid/v1",
    model: "deepseek-flash",
    requestProtocol: "openai_responses",
    reasoningEnabled: false,
    minimizeRequiredThinking: true,
  });
  assert.equal(relay.modelKwargs, undefined);
  assert.equal(relay.reasoningEnabled, false);
});

test("anthropic transport sends thinking disabled for official DeepSeek", async () => {
  const { HumanMessage } = require("@langchain/core/messages");
  const { createAnthropicLLM } = require("../dist/llm/anthropicClient.js");
  const original = global.fetch;
  let body;
  global.fetch = async (_url, init) => {
    body = JSON.parse(init.body);
    return new Response(JSON.stringify({
      content: [{ type: "text", text: "ok" }],
      usage: { input_tokens: 1, output_tokens: 1 },
    }));
  };
  try {
    const llm = createAnthropicLLM({
      model: "deepseek-flash",
      baseURL: "https://api.deepseek.com/anthropic",
      temperature: 0.2,
      maxTokens: 32,
      apiKey: "fixture",
      modelKwargs: { thinking: { type: "disabled" } },
    });
    await llm.invoke([new HumanMessage("ok")]);
    assert.deepEqual(body.thinking, { type: "disabled" });
    assert.equal(body.model, "deepseek-flash");
  } finally {
    global.fetch = original;
  }
});

test("relay endpoints keep omitting an unconfirmed thinking control", async (t) => {
  const input = { provider: "custom_relay_flash", model: "deepseek-flash", baseURL: "https://relay.invalid/v1" };
  factory.setProviderSecretCache(input.provider, { key: "fixture-key" });
  t.after(() => factory.setProviderSecretCache(input.provider, null));
  await compat.saveCapability(input, staleProfile(input));
  const resolved = await factory.resolveLLMClientOptions(input.provider, {
    ...input,
    executionMode: "structured",
    reasoningEnabled: true,
  });
  assert.equal(resolved.modelKwargs?.thinking, undefined);
  assert.equal(resolved.reasoningEnabled, true);
});

function installInvokeMock(t, handler) {
  const originalResolve = factory.resolveLLMClientOptions;
  const originalCreate = factory.createLLMFromResolvedOptions;
  const originalFallback = structuredFallbackSettings.getStructuredFallbackSettings;
  factory.resolveLLMClientOptions = async (provider, options = {}) => originalResolve(provider, options);
  factory.createLLMFromResolvedOptions = (resolved) => ({
    stream: async () => handler(resolved),
  });
  structuredFallbackSettings.getStructuredFallbackSettings = async () => ({
    enabled: false,
    provider: "deepseek",
    model: "deepseek-chat",
    temperature: 0.2,
    maxTokens: null,
    retryCount: 3,
  });
  t.after(() => {
    factory.resolveLLMClientOptions = originalResolve;
    factory.createLLMFromResolvedOptions = originalCreate;
    structuredFallbackSettings.getStructuredFallbackSettings = originalFallback;
  });
}

test("empty responses expose finish reason, HTTP status and thinking-only evidence", async (t) => {
  factory.setProviderSecretCache("deepseek", { key: "fixture-key" });
  t.after(() => factory.setProviderSecretCache("deepseek", null));
  const calls = [];
  installInvokeMock(t, (resolved) => {
    calls.push(resolved.structuredStrategy);
    return (async function* () {
      yield {
        content: "",
        additional_kwargs: { reasoning_content: "只在思考，没有正文" },
        response_metadata: { finish_reason: "stop", http_status: 200 },
      };
    })();
  });
  await assert.rejects(
    () => structuredInvoke.invokeStructuredLlmDetailed({
      ...emptyFixture,
      schema,
      label: "novel.volume.beat_sheet@v3",
      systemPrompt: "只返回 JSON。",
      userPrompt: "返回 ok。",
      structuredStrategy: "prompt_json",
      maxRepairAttempts: 0,
      disableFallbackModel: true,
      transportRetryCount: 0,
    }),
    (error) => {
      assert.equal(error.category, "empty_response");
      assert.equal(error.diagnostics.response.failureReason, "empty_response");
      assert.equal(error.diagnostics.response.finishReason, "stop");
      assert.equal(error.diagnostics.response.httpStatus, 200);
      assert.ok(error.diagnostics.response.reasoningChars > 0);
      assert.match(error.message, /结束原因 stop/);
      assert.match(error.message, /HTTP 200/);
      assert.match(error.message, /只收到思考内容/);
      assert.equal(structuredInvoke.summarizeStructuredOutputFailure({ error }).category, "empty_response");
      assert.match(structuredInvoke.summarizeStructuredOutputFailure({ error }).summary, /只收到思考内容/);
      return true;
    },
  );
  assert.deepEqual(calls, ["prompt_json"]);
});

test("all structured strategies returning empty is a provider empty response and is not retried", async (t) => {
  factory.setProviderSecretCache("deepseek", { key: "fixture-key" });
  t.after(() => factory.setProviderSecretCache("deepseek", null));
  const calls = [];
  installInvokeMock(t, (resolved) => {
    calls.push(resolved.structuredStrategy);
    assert.deepEqual(resolved.modelKwargs.thinking, { type: "disabled" });
    return (async function* () {
      yield { content: "", response_metadata: { finish_reason: "stop" } };
    })();
  });
  await assert.rejects(
    () => structuredInvoke.invokeStructuredLlmDetailed({
      ...emptyFixture,
      schema,
      label: "novel.volume.beat_sheet@v3",
      systemPrompt: "只返回 JSON。",
      userPrompt: "返回 ok。",
      maxRepairAttempts: 0,
      disableFallbackModel: true,
    }),
    (error) => {
      assert.equal(error.category, "empty_response");
      assert.match(error.message, /渠道空响应/);
      assert.match(error.message, /原生 JSON/);
      assert.match(error.message, /工具调用/);
      assert.match(error.message, /提示词 JSON/);
      assert.match(error.message, /结束原因 stop/);
      assert.match(error.message, /没有收到正文或思考内容/);
      assert.doesNotMatch(error.message, /传输|网络错误/);
      return true;
    },
  );
  assert.deepEqual(calls, ["json_object", "tool_calling", "prompt_json"]);
});

test("an empty native response still falls through to the next structured strategy", async (t) => {
  factory.setProviderSecretCache("deepseek", { key: "fixture-key" });
  t.after(() => factory.setProviderSecretCache("deepseek", null));
  const calls = [];
  installInvokeMock(t, (resolved) => {
    calls.push(resolved.structuredStrategy);
    if (resolved.structuredStrategy !== "tool_calling") {
      return (async function* () {
        yield { content: "", response_metadata: { finish_reason: "stop" } };
      })();
    }
    return (async function* () {
      yield { content: "", tool_call_chunks: [{ index: 0, args: "{\"ok\":true}" }] };
    })();
  });
  const result = await structuredInvoke.invokeStructuredLlmDetailed({
    ...emptyFixture,
    schema,
    label: "novel.volume.beat_sheet@v3",
    systemPrompt: "只返回 JSON。",
    userPrompt: "返回 ok。",
    maxRepairAttempts: 0,
    disableFallbackModel: true,
  });
  assert.deepEqual(result.data, { ok: true });
  assert.deepEqual(calls, ["json_object", "tool_calling"]);
});
