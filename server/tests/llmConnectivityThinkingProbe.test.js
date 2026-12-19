require("./fixtures/compatibilitySettings.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { once } = require("node:events");
const factory = require("../dist/llm/factory.js");
const { llmConnectivityService } = require("../dist/llm/connectivity.js");

function mockFactory(t, streamFactory) {
  t.mock.method(factory, "resolveLLMClientOptions", async (provider, options) => ({
    provider,
    model: options.model,
    requestProtocol: options.requestProtocol,
  }));
  t.mock.method(factory, "getLLM", async (_provider, options) => ({
    stream: async function* () {
      yield* streamFactory(options);
    },
  }));
}

function thinkingBudgetStream(options) {
  const budget = Number(options.maxTokens ?? 0);
  const thinkingOff = options.reasoningEnabled === false;
  // Thinking models spend a tiny probe budget on reasoning and emit no visible body.
  // Gemini Flash-class models cannot fully disable thinking, so they still need room
  // for a short visible reply after reasoning. Models that can turn thinking off
  // should be asked to do so for this connectivity check.
  if ((!thinkingOff && budget <= 16) || budget < 64) {
    return [{
      content: "",
      additional_kwargs: { reasoning_content: "先判断如何只回复 ok" },
    }];
  }
  return [{ content: "ok" }];
}

test("plain connectivity accepts thinking models that need more than a 16-token visible reply", async (t) => {
  const seen = [];
  mockFactory(t, function* (options) {
    seen.push({
      model: options.model,
      maxTokens: options.maxTokens,
      reasoningEnabled: options.reasoningEnabled,
      minimizeRequiredThinking: options.minimizeRequiredThinking,
    });
    yield* thinkingBudgetStream(options);
  });

  for (const [provider, model] of [
    ["deepseek", "deepseek-v4.1-flash"],
    ["gemini", "gemini-3.7-flash"],
    ["custom_aliyun", "deepseek-v4.1-flash-1214"],
  ]) {
    const result = await llmConnectivityService.testConnection({
      provider,
      model,
      requestProtocol: "openai_compatible",
      probeMode: "plain",
    });
    assert.equal(result.ok, true, `${model} should pass plain connectivity`);
    assert.equal(result.plain.ok, true);
    assert.equal(typeof result.plain.latency, "number");
    assert.ok(result.plain.latency >= 0);
  }

  assert.equal(seen.length, 3);
  for (const call of seen) {
    assert.equal(call.reasoningEnabled, false, `${call.model} probe should request thinking off`);
    assert.equal(call.minimizeRequiredThinking, true, `${call.model} probe should reuse required-thinking minimization`);
    assert.ok(call.maxTokens >= 256, `${call.model} probe budget must leave room after thinking`);
  }
});

test("plain connectivity fails when the model only returns thinking and no visible body", async (t) => {
  mockFactory(t, function* () {
    yield {
      content: "",
      additional_kwargs: { reasoning_content: "先判断如何只回复 ok" },
    };
  });

  const thinkingOnly = await llmConnectivityService.testConnection({
    provider: "gemini",
    model: "gemini-3.7-flash",
    requestProtocol: "openai_compatible",
    probeMode: "plain",
  });
  assert.equal(thinkingOnly.ok, false);
  assert.match(thinkingOnly.error, /空正文/);
  assert.match(thinkingOnly.error, /只收到思考内容/);
});

test("plain connectivity reuses Gemini required-thinking minimization instead of inventing kwargs", async (t) => {
  factory.setProviderSecretCache("gemini", {
    key: "fixture",
    model: "gemini-3.7-flash",
    baseURL: "https://generativelanguage.googleapis.com/v1beta/openai",
    reasoningEnabled: true,
  });
  t.after(() => factory.setProviderSecretCache("gemini", null));

  const resolved = await factory.resolveLLMClientOptions("gemini", {
    model: "gemini-3.7-flash",
    baseURL: "https://generativelanguage.googleapis.com/v1beta/openai",
    maxTokens: 512,
    reasoningEnabled: false,
    minimizeRequiredThinking: true,
    requestProtocol: "openai_compatible",
  });
  assert.equal(resolved.modelKwargs.reasoning_effort, "low");

  const plainDefault = await factory.resolveLLMClientOptions("gemini", {
    model: "gemini-3.7-flash",
    baseURL: "https://generativelanguage.googleapis.com/v1beta/openai",
    maxTokens: 512,
    reasoningEnabled: false,
    requestProtocol: "openai_compatible",
  });
  assert.equal(plainDefault.modelKwargs?.reasoning_effort, undefined);
});

test("plain connectivity still fails when the channel returns no visible text or thinking", async (t) => {
  mockFactory(t, function* () {
    yield { content: "" };
  });

  const empty = await llmConnectivityService.testConnection({
    provider: "gemini",
    model: "gemini-3.7-flash",
    requestProtocol: "openai_compatible",
    probeMode: "plain",
  });
  assert.equal(empty.ok, false);
  assert.match(empty.error, /空正文/);
});

test("plain connectivity still fails when the provider cannot be reached", async (t) => {
  t.mock.method(factory, "resolveLLMClientOptions", async (provider, options) => ({
    provider,
    model: options.model,
    requestProtocol: options.requestProtocol,
  }));
  t.mock.method(factory, "getLLM", async () => ({
    stream: async () => {
      throw new TypeError("fetch failed", { cause: Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }) });
    },
  }));

  const failed = await llmConnectivityService.testConnection({
    provider: "deepseek",
    model: "deepseek-v4.1-flash",
    requestProtocol: "openai_compatible",
    probeMode: "plain",
  });
  assert.equal(failed.ok, false);
  assert.match(failed.error, /无法连接模型服务|网络|API 地址/);
});

test("POST /llm/test keeps missing latency as null instead of coercing it to 0", async (t) => {
  const auth = require("../dist/middleware/auth");
  t.mock.method(auth, "authMiddleware", (_req, _res, next) => next());
  const original = llmConnectivityService.testConnection;
  llmConnectivityService.testConnection = async () => ({
    provider: "gemini",
    model: "gemini-3.7-flash",
    ok: false,
    latency: null,
    error: "模型连接已建立，但返回了空正文，无法确认渠道可用。请检查渠道协议、模型能力及思考设置。",
    requestProtocol: "openai_compatible",
    plain: {
      ok: false,
      latency: null,
      error: "模型连接已建立，但返回了空正文，无法确认渠道可用。请检查渠道协议、模型能力及思考设置。",
      requestProtocol: "openai_compatible",
    },
    structured: {
      ok: true,
      latency: 188,
      error: null,
      requestProtocol: "openai_compatible",
      strategy: "json_schema",
      reasoningForcedOff: false,
      fallbackAvailable: true,
      fallbackUsed: false,
      errorCategory: null,
      nativeJsonObject: true,
      nativeJsonSchema: true,
      profileFamily: "gemini",
    },
  });
  t.after(() => {
    llmConnectivityService.testConnection = original;
  });

  const llmRouter = require("../dist/routes/llm").default;
  const { errorHandler } = require("../dist/middleware/errorHandler");
  const app = express();
  app.use(express.json());
  app.use("/llm", llmRouter);
  app.use(errorHandler);
  const server = app.listen(0);
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const response = await fetch(`http://127.0.0.1:${server.address().port}/llm/test`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      provider: "gemini",
      apiKey: "test-key",
      model: "gemini-3.7-flash",
    }),
  });
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.data.latency, null);
  assert.notEqual(payload.data.latency, 0);
});
