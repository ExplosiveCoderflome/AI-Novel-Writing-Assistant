require("./fixtures/compatibilitySettings.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const express = require("express");
const { z } = require("zod");
const { HumanMessage } = require("@langchain/core/messages");
const { DEFAULT_MODEL_OUTPUT_TOKENS } = require("@ai-novel/shared/types/llm");
const { explainModelError } = require("@ai-novel/shared/errors");

const compatStore = require("../dist/llm/compatibility/store.js");
const originalRecordFailedMode = compatStore.recordFailedMode;
compatStore.recordFailedMode = async () => {};
const compat = require("../dist/llm/compatibility/index.js");
const { createAnthropicLLM } = require("../dist/llm/anthropicClient.js");
const { resolveStructuredOutputProfile } = require("../dist/llm/structuredOutput.js");
const { resolveStructuredTargetStrategyOrder } = require("../dist/llm/structuredExecutionPlan.js");
const factory = require("../dist/llm/factory.js");
const structuredFallbackSettings = require("../dist/llm/structuredFallbackSettings.js");
const structuredInvoke = require("../dist/llm/structuredInvoke.js");
const { isLikelyAnthropicBaseUrl, llmConnectivityService } = require("../dist/llm/connectivity.js");
const { buildProviderModelHeaders } = require("../dist/llm/modelCatalog.js");
const { completeQuickSetup } = require("../dist/modules/setup/onboarding/application/QuickSetupService.js");
const { prisma } = require("../dist/db/prisma.js");
const protocolSettings = require("../dist/services/settings/ProviderProtocolSettingsService.js");
const { secretStore } = require("../dist/services/settings/secretStore/index.js");

const schema = z.object({ ok: z.literal(true) });

test.after(() => {
  compatStore.recordFailedMode = originalRecordFailedMode;
});

function sseResponse(events) {
  const payload = events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
  return new Response(payload, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
}

test("anthropicClient normalizes /anthropic, /v1, and /messages URLs without duplicating segments", async () => {
  const originalFetch = global.fetch;
  const requestedUrls = [];
  global.fetch = async (url) => {
    requestedUrls.push(String(url));
    return new Response(JSON.stringify({ content: [{ type: "text", text: "ok" }] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  try {
    for (const [baseURL, expected] of [
      ["https://api.deepseek.com/anthropic", "https://api.deepseek.com/anthropic/v1/messages"],
      ["https://api.deepseek.com/anthropic/", "https://api.deepseek.com/anthropic/v1/messages"],
      ["https://api.deepseek.com/anthropic/v1", "https://api.deepseek.com/anthropic/v1/messages"],
      ["https://api.deepseek.com/anthropic/v1/messages", "https://api.deepseek.com/anthropic/v1/messages"],
      ["https://relay.invalid/messages", "https://relay.invalid/messages"],
    ]) {
      const llm = createAnthropicLLM({
        model: "deepseek-chat",
        baseURL,
        temperature: 0.2,
        provider: "deepseek",
        builtIn: true,
        authMode: "bearer",
      });
      await llm.invoke([new HumanMessage("hi")]);
      assert.equal(requestedUrls.at(-1), expected, baseURL);
    }
  } finally {
    global.fetch = originalFetch;
  }
});

test("anthropicClient emits thinking chunks on stream and invoke and preserves HTTP status/headers", async () => {
  const originalFetch = global.fetch;
  try {
    global.fetch = async () => sseResponse([
      { type: "content_block_start", content_block: { type: "thinking", thinking: "思考开端" } },
      { type: "content_block_delta", delta: { type: "thinking_delta", thinking: "思考继续" } },
      { type: "content_block_start", content_block: { type: "text", text: "{" } },
      { type: "content_block_delta", delta: { type: "text_delta", text: "\"ok\":true}" } },
      { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 12 } },
      { type: "message_stop" },
    ]);
    const llm = createAnthropicLLM({
      model: "deepseek-reasoner",
      baseURL: "https://api.deepseek.com/anthropic",
      temperature: 0.1,
      provider: "deepseek",
      builtIn: true,
      authMode: "bearer",
    });
    let text = "";
    let thinking = "";
    let stopReason = null;
    for await (const chunk of await llm.stream([new HumanMessage("test")])) {
      text += typeof chunk.content === "string" ? chunk.content : "";
      if (chunk.additional_kwargs?.reasoning_content) {
        thinking += chunk.additional_kwargs.reasoning_content;
      }
      if (chunk.response_metadata?.stop_reason) {
        stopReason = chunk.response_metadata.stop_reason;
      }
    }
    assert.equal(text, '{"ok":true}');
    assert.equal(thinking, "思考开端思考继续");
    assert.equal(stopReason, "end_turn");

    global.fetch = async () => new Response(JSON.stringify({
      content: [
        { type: "thinking", thinking: "先推理" },
        { type: "text", text: "最终答复" },
      ],
    }), { status: 200, headers: { "content-type": "application/json" } });
    const message = await llm.invoke([new HumanMessage("test")]);
    assert.equal(message.content, "最终答复");
    assert.equal(message.additional_kwargs.reasoning_content, "先推理");

    global.fetch = async () => new Response("not found", {
      status: 404,
      statusText: "Not Found",
      headers: { "retry-after": "3" },
    });
    await assert.rejects(
      () => llm.invoke([new HumanMessage("test")]),
      (error) => {
        assert.equal(error.status, 404);
        assert.equal(error.statusCode, 404);
        assert.equal(error.headers.get("retry-after"), "3");
        assert.equal(explainModelError(error)?.code, "model_endpoint_not_found");
        return true;
      },
    );
  } finally {
    global.fetch = originalFetch;
  }
});

test("anthropic protocol never inherits cached openai_compatible tool_calling modes", async (t) => {
  const input = {
    provider: "deepseek",
    model: "deepseek-chat",
    baseURL: "https://api.deepseek.com/anthropic",
  };
  await compat.saveCapability(input, {
    ...compat.builtinCapability(input),
    source: "probed",
    structuredModes: ["json_object", "tool_calling", "prompt_only"],
    failedModes: [],
  });
  factory.setProviderSecretCache("deepseek", { key: "fixture-key", requestProtocol: "anthropic" });
  t.after(() => factory.setProviderSecretCache("deepseek", null));

  const profile = resolveStructuredOutputProfile({
    ...input,
    executionMode: "structured",
    requestProtocol: "anthropic",
  });
  assert.deepEqual(profile.structuredModes, ["prompt_only"]);
  assert.equal(profile.nativeJsonObject, false);
  assert.equal(profile.nativeJsonSchema, false);
  assert.equal(profile.preferredStructuredStrategy, "prompt_json");
  assert.deepEqual(
    resolveStructuredTargetStrategyOrder({
      profile,
      schema,
      requestProtocol: "anthropic",
      preferredStrategy: "tool_calling",
    }),
    ["prompt_json"],
  );

  const calls = [];
  const originalCreate = factory.createLLMFromResolvedOptions;
  const originalFallback = structuredFallbackSettings.getStructuredFallbackSettings;
  factory.createLLMFromResolvedOptions = (resolved) => ({
    stream: async () => {
      calls.push(resolved.structuredStrategy);
      if (resolved.structuredStrategy === "tool_calling") {
        // Simulates old blank-content failure when tool_calling leaked into Anthropic.
        return (async function* () {
          yield { content: '{"ok":true}' };
        })();
      }
      return (async function* () {
        yield { content: '{"ok":true}', response_metadata: { stop_reason: "end_turn" } };
      })();
    },
  });
  structuredFallbackSettings.getStructuredFallbackSettings = async () => ({
    enabled: false,
    provider: "deepseek",
    model: "deepseek-chat",
    temperature: 0.2,
    maxTokens: null,
    retryCount: 0,
  });
  t.after(() => {
    factory.createLLMFromResolvedOptions = originalCreate;
    structuredFallbackSettings.getStructuredFallbackSettings = originalFallback;
  });

  const result = await structuredInvoke.invokeStructuredLlmDetailed({
    ...input,
    requestProtocol: "anthropic",
    schema,
    label: "short_story.segment.write@v8",
    systemPrompt: "output json",
    userPrompt: "ok",
    maxRepairAttempts: 0,
    disableFallbackModel: true,
    transportRetryCount: 0,
  });
  assert.deepEqual(result.data, { ok: true });
  assert.deepEqual(calls, ["prompt_json"]);
});

test("anthropic thinking-only max_tokens stream classifies as reasoning_budget_exhausted", async (t) => {
  const originalFetch = global.fetch;
  const originalFallback = structuredFallbackSettings.getStructuredFallbackSettings;
  factory.setProviderSecretCache("deepseek", { key: "fixture-key", requestProtocol: "anthropic" });
  structuredFallbackSettings.getStructuredFallbackSettings = async () => ({
    enabled: false,
    provider: "deepseek",
    model: "deepseek-chat",
    temperature: 0.2,
    maxTokens: null,
    retryCount: 0,
  });
  global.fetch = async () => sseResponse([
    { type: "content_block_delta", delta: { type: "thinking_delta", thinking: "一直在思考没有正文" } },
    { type: "message_delta", delta: { stop_reason: "max_tokens" }, usage: { output_tokens: 512 } },
    { type: "message_stop" },
  ]);
  t.after(() => {
    global.fetch = originalFetch;
    factory.setProviderSecretCache("deepseek", null);
    structuredFallbackSettings.getStructuredFallbackSettings = originalFallback;
  });

  await assert.rejects(
    () => structuredInvoke.invokeStructuredLlmDetailed({
      provider: "deepseek",
      model: "deepseek-chat",
      baseURL: "https://api.deepseek.com/anthropic",
      requestProtocol: "anthropic",
      schema,
      label: "short_story.plan@v5",
      systemPrompt: "output json",
      userPrompt: "ok",
      maxRepairAttempts: 0,
      disableFallbackModel: true,
      transportRetryCount: 0,
    }),
    (error) => {
      assert.equal(error.category, "reasoning_budget_exhausted");
      assert.ok(error.diagnostics.response.reasoningChars > 0);
      assert.equal(error.diagnostics.response.finishReason, "max_tokens");
      return true;
    },
  );
});

test("connectivity reports protocol mismatch honestly and exposes fields through POST /llm/test", async (t) => {
  assert.equal(isLikelyAnthropicBaseUrl("https://api.deepseek.com/anthropic"), true);
  assert.equal(isLikelyAnthropicBaseUrl("https://api.deepseek.com/anthropic/v1/messages"), true);
  assert.equal(isLikelyAnthropicBaseUrl("https://api.deepseek.com/v1"), false);

  const calls = [];
  t.mock.method(factory, "resolveLLMClientOptions", async (provider, options) => ({
    provider,
    model: options.model,
    baseURL: options.baseURL,
    requestProtocol: options.requestProtocol,
  }));
  t.mock.method(factory, "getLLM", async (_provider, options) => ({
    stream: async function* () {
      calls.push(options.requestProtocol);
      if (options.requestProtocol !== "anthropic") {
        throw Object.assign(new Error("404 Not Found"), { status: 404 });
      }
      yield { content: "ok" };
    },
  }));

  const mismatch = await llmConnectivityService.testConnection({
    provider: "deepseek",
    model: "deepseek-chat",
    baseURL: "https://api.deepseek.com/anthropic",
    requestProtocol: "openai_compatible",
    probeMode: "plain",
  });
  assert.equal(mismatch.ok, true);
  assert.equal(mismatch.requestProtocol, "anthropic");
  assert.equal(mismatch.testedProtocol, "openai_compatible");
  assert.equal(mismatch.recommendedProtocol, "anthropic");
  assert.equal(mismatch.protocolMismatch, true);
  assert.match(mismatch.configuredProtocolError, /404/);

  calls.length = 0;
  const matched = await llmConnectivityService.testConnection({
    provider: "deepseek",
    model: "deepseek-chat",
    baseURL: "https://api.deepseek.com/anthropic",
    requestProtocol: "anthropic",
    probeMode: "plain",
  });
  assert.equal(matched.ok, true);
  assert.equal(matched.protocolMismatch, false);
  assert.equal(matched.recommendedProtocol, null);
  assert.deepEqual(calls, ["anthropic"]);

  calls.length = 0;
  const autoDetected = await llmConnectivityService.testConnection({
    provider: "deepseek",
    model: "deepseek-chat",
    baseURL: "https://api.deepseek.com/anthropic",
    requestProtocol: "auto",
    probeMode: "plain",
  });
  assert.equal(autoDetected.ok, true);
  assert.equal(autoDetected.requestProtocol, "anthropic");
  assert.equal(autoDetected.protocolMismatch, false);
  assert.deepEqual(calls, ["anthropic"]);

  const auth = require("../dist/middleware/auth");
  t.mock.method(auth, "authMiddleware", (_req, _res, next) => next());
  t.mock.method(llmConnectivityService, "testConnection", async () => mismatch);
  const llmRouter = require("../dist/routes/llm").default;
  const { errorHandler } = require("../dist/middleware/errorHandler");
  const app = express();
  app.use(express.json());
  app.use("/llm", llmRouter);
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const res = await fetch(`http://127.0.0.1:${server.address().port}/llm/test`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      provider: "deepseek",
      apiKey: "sk-test-new",
      model: "deepseek-chat",
      baseURL: "https://api.deepseek.com/anthropic",
      requestProtocol: "openai_compatible",
      probeMode: "plain",
    }),
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.data.requestProtocol, "anthropic");
  assert.equal(body.data.testedProtocol, "openai_compatible");
  assert.equal(body.data.recommendedProtocol, "anthropic");
  assert.equal(body.data.protocolMismatch, true);
  assert.match(body.data.configuredProtocolError, /404/);
});

test("modelCatalog adds anthropic-version header when protocol is anthropic including keyless custom providers", () => {
  const headers = buildProviderModelHeaders("deepseek", "sk-test", "bearer", "anthropic");
  assert.equal(headers.Authorization, "Bearer sk-test");
  assert.ok(headers["anthropic-version"]);

  const keylessHeaders = buildProviderModelHeaders("custom_anthropic_relay", undefined, "none", "anthropic");
  assert.equal(keylessHeaders.Authorization, undefined);
  assert.equal(keylessHeaders["x-api-key"], undefined);
  assert.equal(keylessHeaders["anthropic-version"], process.env.ANTHROPIC_VERSION ?? "2023-06-01");
});

test("QuickSetup probes with auto protocol and saves anthropic even if prior protocol was openai_responses", async (t) => {
  const savedRoutes = [];
  const savedProtocols = [];
  t.mock.method(secretStore, "getProvider", async () => ({
    provider: "deepseek",
    key: "sk-old",
    baseURL: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
    isActive: true,
  }));
  t.mock.method(secretStore, "upsertProvider", async (provider, input) => ({ provider, ...input }));
  t.mock.method(secretStore, "listProviders", async () => [{
    provider: "deepseek",
    key: "sk-new",
    baseURL: "https://api.deepseek.com/anthropic",
    model: "deepseek-chat",
    isActive: true,
  }]);
  t.mock.method(protocolSettings, "saveProviderRequestProtocol", async (provider, protocol) => {
    savedProtocols.push({ provider, protocol });
    return protocol;
  });
  const originalRouteFind = prisma.modelRouteConfig.findUnique;
  const originalRouteUpsert = prisma.modelRouteConfig.upsert;
  const originalTransaction = prisma.$transaction;
  const mockRouteUpsert = async ({ where, create }) => {
    savedRoutes.push({ taskType: where.taskType, ...create });
    return create;
  };
  prisma.modelRouteConfig.findUnique = async () => null;
  prisma.modelRouteConfig.upsert = mockRouteUpsert;
  prisma.$transaction = async (fn) => fn({
    modelRouteConfig: { upsert: mockRouteUpsert },
    appSetting: prisma.appSetting,
  });
  t.after(() => {
    prisma.modelRouteConfig.findUnique = originalRouteFind;
    prisma.modelRouteConfig.upsert = originalRouteUpsert;
    prisma.$transaction = originalTransaction;
  });
  let seenProbeRequestProtocol = null;
  t.mock.method(llmConnectivityService, "testConnection", async (input) => {
    seenProbeRequestProtocol = input.requestProtocol;
    return {
      provider: input.provider,
      model: input.model,
      ok: true,
      latency: 20,
      error: null,
      requestProtocol: "anthropic",
      testedProtocol: input.requestProtocol,
      recommendedProtocol: null,
      protocolMismatch: false,
      configuredProtocolError: null,
      plain: { ok: true, latency: 20, error: null, requestProtocol: "anthropic" },
      structured: {
        ok: true,
        latency: 30,
        error: null,
        requestProtocol: "anthropic",
        strategy: "prompt_json",
        reasoningForcedOff: false,
        fallbackAvailable: false,
        fallbackUsed: false,
        errorCategory: null,
        nativeJsonObject: false,
        nativeJsonSchema: false,
        profileFamily: "anthropic",
      },
    };
  });

  const result = await completeQuickSetup({
    providerKind: "builtin",
    provider: "deepseek",
    model: "deepseek-chat",
    apiKey: "sk-new",
    baseURL: "https://api.deepseek.com/anthropic",
  });
  assert.equal(seenProbeRequestProtocol, "auto");
  assert.equal(result.provider, "deepseek");
  assert.ok(savedProtocols.some((item) => item.provider === "deepseek" && item.protocol === "anthropic"));
  assert.ok(savedRoutes.some((item) => item.taskType === "planner" && item.requestProtocol === "anthropic"));
});

test("book opening planner and unbound-outline writer preserve anthropic protocol and default output budget", async (t) => {
  factory.setProviderSecretCache("deepseek", {
    key: "fixture-key",
    model: "deepseek-chat",
    baseURL: "https://api.deepseek.com/anthropic",
    requestProtocol: "anthropic",
    authMode: "bearer",
  });
  const originalRouteFind = prisma.modelRouteConfig.findUnique;
  prisma.modelRouteConfig.findUnique = async ({ where }) => {
    if (where.taskType === "writer") {
      return {
        taskType: "writer",
        provider: "deepseek",
        model: "deepseek-chat",
        temperature: 0.8,
        maxTokens: null,
        requestProtocol: "auto",
        structuredResponseFormat: "auto",
      };
    }
    return null;
  };
  t.after(() => {
    factory.setProviderSecretCache("deepseek", null);
    prisma.modelRouteConfig.findUnique = originalRouteFind;
  });

  const bookOpening = await factory.resolveLLMClientOptions("deepseek", {
    model: "deepseek-chat",
    taskType: "planner",
  });
  assert.equal(bookOpening.requestProtocol, "anthropic");
  assert.equal(bookOpening.baseURL, "https://api.deepseek.com/anthropic");
  assert.equal(bookOpening.maxTokens, DEFAULT_MODEL_OUTPUT_TOKENS);
  assert.notEqual(bookOpening.maxTokens, 3200);

  const unboundWriter = await factory.resolveLLMClientOptions(undefined, {
    taskType: "writer",
  });
  assert.equal(unboundWriter.provider, "deepseek");
  assert.equal(unboundWriter.requestProtocol, "anthropic");
  assert.equal(unboundWriter.maxTokens, DEFAULT_MODEL_OUTPUT_TOKENS);
  assert.notEqual(unboundWriter.maxTokens, 3200);
});

test("connectivity probeMode both reuses fallback protocol for structured check without redundant 404s", async (t) => {
  const plainProtocols = [];
  const structuredProtocols = [];
  const originalCreate = factory.createLLMFromResolvedOptions;
  t.mock.method(factory, "resolveLLMClientOptions", async (provider, options) => ({
    provider,
    model: options.model,
    baseURL: options.baseURL,
    requestProtocol: options.requestProtocol,
    authMode: "bearer",
    temperature: options.temperature ?? 0.2,
    maxTokens: options.maxTokens,
  }));
  t.mock.method(factory, "getLLM", async (_provider, options) => ({
    stream: async function* () {
      plainProtocols.push(options.requestProtocol);
      if (options.requestProtocol !== "anthropic") {
        throw Object.assign(new Error("404 Not Found"), { status: 404 });
      }
      yield { content: "ok" };
    },
  }));
  factory.createLLMFromResolvedOptions = (resolved) => ({
    stream: async function* () {
      structuredProtocols.push(resolved.requestProtocol);
      if (resolved.requestProtocol !== "anthropic") {
        throw Object.assign(new Error("404 Not Found"), { status: 404 });
      }
      yield { content: '{"status":"ok"}', response_metadata: { stop_reason: "end_turn" } };
    },
  });
  t.after(() => {
    factory.createLLMFromResolvedOptions = originalCreate;
  });

  const result = await llmConnectivityService.testConnection({
    provider: "deepseek",
    model: "deepseek-chat",
    baseURL: "https://api.deepseek.com/anthropic",
    requestProtocol: "openai_compatible",
    probeMode: "both",
  });
  assert.equal(result.ok, true);
  assert.equal(result.plain.ok, true);
  assert.equal(result.structured.ok, true);
  assert.equal(result.protocolMismatch, true);
  assert.equal(result.testedProtocol, "openai_compatible");
  assert.equal(result.recommendedProtocol, "anthropic");
  assert.deepEqual(plainProtocols, ["openai_compatible", "anthropic"]);
  assert.deepEqual(structuredProtocols, ["anthropic"]);
});

test("reconcileLegacyAnthropicProviderProtocols migrates saved Anthropic URLs and openai_compatible routes once", async (t) => {
  const settingsRows = new Map();
  const routeRows = new Map([
    ["planner", { taskType: "planner", provider: "deepseek", requestProtocol: "openai_compatible", structuredResponseFormat: "json_object" }],
    ["writer", { taskType: "writer", provider: "openai", requestProtocol: "openai_compatible", structuredResponseFormat: "auto" }],
  ]);
  const apiKeyRows = [
    { provider: "deepseek", baseURL: "https://api.deepseek.com/anthropic" },
    { provider: "custom_relay_anth", baseURL: "https://relay.invalid/anthropic/v1" },
    { provider: "openai", baseURL: "https://api.openai.com/v1" },
  ];
  settingsRows.set("provider.requestProtocol.deepseek", "openai_compatible");

  const origSettingFindUnique = prisma.appSetting.findUnique;
  const origSettingFindMany = prisma.appSetting.findMany;
  const origSettingUpsert = prisma.appSetting.upsert;
  const origApiKeyFindMany = prisma.aPIKey.findMany;
  const origRouteFindMany = prisma.modelRouteConfig.findMany;
  const origRouteUpdate = prisma.modelRouteConfig.update;

  prisma.appSetting.findUnique = async ({ where }) => settingsRows.has(where.key)
    ? { key: where.key, value: settingsRows.get(where.key) }
    : null;
  prisma.appSetting.findMany = async ({ where }) => [...settingsRows.entries()]
    .filter(([key]) => !where?.key?.startsWith || key.startsWith(where.key.startsWith))
    .map(([key, value]) => ({ key, value }));
  prisma.appSetting.upsert = async ({ where, create, update }) => {
    const value = settingsRows.has(where.key) ? update.value : create.value;
    settingsRows.set(where.key, value);
    return { key: where.key, value };
  };
  prisma.aPIKey.findMany = async () => apiKeyRows;
  prisma.modelRouteConfig.findMany = async () => [...routeRows.values()];
  prisma.modelRouteConfig.update = async ({ where, data }) => {
    const next = { ...routeRows.get(where.taskType), ...data };
    routeRows.set(where.taskType, next);
    return next;
  };
  t.after(() => {
    prisma.appSetting.findUnique = origSettingFindUnique;
    prisma.appSetting.findMany = origSettingFindMany;
    prisma.appSetting.upsert = origSettingUpsert;
    prisma.aPIKey.findMany = origApiKeyFindMany;
    prisma.modelRouteConfig.findMany = origRouteFindMany;
    prisma.modelRouteConfig.update = origRouteUpdate;
  });

  const first = await protocolSettings.reconcileLegacyAnthropicProviderProtocols();
  assert.equal(first.skipped, false);
  assert.deepEqual(first.migratedProviders.sort(), ["custom_relay_anth", "deepseek"]);
  assert.deepEqual(first.migratedRoutes, ["planner"]);
  assert.equal(settingsRows.get("provider.requestProtocol.deepseek"), "anthropic");
  assert.equal(settingsRows.get("provider.requestProtocol.custom_relay_anth"), "anthropic");
  assert.equal(settingsRows.has("provider.requestProtocol.openai"), false);
  assert.equal(routeRows.get("planner").requestProtocol, "anthropic");
  assert.equal(routeRows.get("planner").structuredResponseFormat, "prompt_json");
  assert.equal(routeRows.get("writer").requestProtocol, "openai_compatible");

  // Re-running respects a manual switch back after the one-shot migration completed.
  settingsRows.set("provider.requestProtocol.deepseek", "openai_compatible");
  const second = await protocolSettings.reconcileLegacyAnthropicProviderProtocols();
  assert.equal(second.skipped, true);
  assert.equal(settingsRows.get("provider.requestProtocol.deepseek"), "openai_compatible");
});

test("resolveDefaultProviderProtocol and factory override handle Anthropic URLs without inheriting openai_compatible", async (t) => {
  assert.equal(isLikelyAnthropicBaseUrl("https://api.anthropic.com/v1"), true);
  assert.equal(isLikelyAnthropicBaseUrl("  https://api.deepseek.com/anthropic  "), true);
  assert.equal(protocolSettings.resolveDefaultProviderProtocol("deepseek", "https://api.deepseek.com/anthropic"), "anthropic");
  assert.equal(protocolSettings.resolveEffectiveProviderProtocol("deepseek", null, "https://api.deepseek.com/anthropic"), "anthropic");

  factory.setProviderSecretCache("deepseek", {
    key: "fixture-key",
    model: "deepseek-chat",
    baseURL: "https://api.deepseek.com/v1",
    requestProtocol: "openai_compatible",
    authMode: "bearer",
  });
  t.after(() => factory.setProviderSecretCache("deepseek", null));

  const overridden = await factory.resolveLLMClientOptions("deepseek", {
    model: "deepseek-chat",
    baseURL: "https://api.deepseek.com/anthropic",
    requestProtocol: "auto",
  });
  assert.equal(overridden.requestProtocol, "anthropic");

  const defaultFromUrl = await factory.resolveLLMClientOptions("deepseek", {
    model: "deepseek-chat",
    baseURL: "https://api.deepseek.com/anthropic",
  });
  assert.equal(defaultFromUrl.requestProtocol, "anthropic");
});

test("connectivity never silently falls back for explicit openai_responses on /anthropic URLs and prefers saved anthropic on auto", async (t) => {
  const seen = [];
  t.mock.method(factory, "resolveLLMClientOptions", async (provider, options) => ({
    provider,
    model: options.model,
    baseURL: options.baseURL,
    requestProtocol: options.requestProtocol,
  }));
  t.mock.method(factory, "getLLM", async (_provider, options) => ({
    stream: async function* () {
      seen.push(options.requestProtocol);
      if (options.requestProtocol !== "anthropic") {
        throw Object.assign(new Error("404 Not Found"), { status: 404 });
      }
      yield { content: "ok" };
    },
  }));

  const responsesOnAnthropic = await llmConnectivityService.testConnection({
    provider: "deepseek",
    model: "deepseek-chat",
    baseURL: "https://api.deepseek.com/anthropic",
    requestProtocol: "openai_responses",
    probeMode: "plain",
  });
  assert.equal(responsesOnAnthropic.ok, false);
  assert.equal(responsesOnAnthropic.protocolMismatch, false);
  assert.equal(responsesOnAnthropic.recommendedProtocol, null);
  assert.deepEqual(seen, ["openai_responses"]);
  assert.match(responsesOnAnthropic.error ?? "", /Anthropic 兼容（\/v1\/messages）/);

  seen.length = 0;
  const origFindUnique = prisma.appSetting.findUnique;
  prisma.appSetting.findUnique = async ({ where }) => where.key === "provider.requestProtocol.deepseek"
    ? { key: where.key, value: "anthropic" }
    : null;
  t.after(() => { prisma.appSetting.findUnique = origFindUnique; });

  const autoSaved = await llmConnectivityService.testConnection({
    provider: "deepseek",
    model: "deepseek-chat",
    requestProtocol: "auto",
    probeMode: "plain",
  });
  assert.equal(autoSaved.ok, true);
  assert.equal(autoSaved.requestProtocol, "anthropic");
  assert.deepEqual(seen, ["anthropic"]);
});

test("anthropicClient handles uppercase /V1 URLs and preserves SSE error type/code", async () => {
  const originalFetch = global.fetch;
  const requestedUrls = [];
  try {
    global.fetch = async (url) => {
      requestedUrls.push(String(url));
      return new Response(JSON.stringify({ content: [{ type: "text", text: "ok" }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const llm = createAnthropicLLM({
      model: "deepseek-chat",
      baseURL: "https://api.deepseek.com/anthropic/V1",
      temperature: 0.2,
      provider: "deepseek",
      builtIn: true,
      authMode: "bearer",
    });
    await llm.invoke([new HumanMessage("hi")]);
    assert.equal(requestedUrls[0], "https://api.deepseek.com/anthropic/V1/messages");

    global.fetch = async () => sseResponse([
      { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } },
    ]);
    await assert.rejects(
      async () => {
        for await (const _chunk of await llm.stream([new HumanMessage("hi")])) {
          // consume
        }
      },
      (error) => {
        assert.equal(error.code, "authentication_error");
        assert.equal(error.type, "authentication_error");
        assert.equal(explainModelError(error)?.code, "model_authentication_failed");
        return true;
      },
    );
  } finally {
    global.fetch = originalFetch;
  }
});

test("GET /settings/model-compat/:provider and POST /llm/model-routes/preflight report prompt_only/prompt_json for anthropic", async (t) => {
  const auth = require("../dist/middleware/auth");
  t.mock.method(auth, "authMiddleware", (_req, _res, next) => next());
  const { errorHandler } = require("../dist/middleware/errorHandler");
  const { registerModelCompatibilityRoutes } = require("../dist/llm/compatibility/http");
  const llmRouter = require("../dist/routes/llm").default;
  const input = {
    provider: "deepseek",
    model: "deepseek-chat",
    baseURL: "https://api.deepseek.com/anthropic",
  };
  await compat.saveCapability(input, {
    ...compat.builtinCapability(input),
    source: "probed",
    structuredModes: ["json_object", "tool_calling", "prompt_only"],
    failedModes: [],
  });
  factory.setProviderSecretCache("deepseek", {
    key: "fixture-key",
    model: "deepseek-chat",
    baseURL: "https://api.deepseek.com/anthropic",
    requestProtocol: "anthropic",
    authMode: "bearer",
  });
  const origApiKeyFindUnique = prisma.aPIKey.findUnique;
  prisma.aPIKey.findUnique = async () => ({
    provider: "deepseek",
    baseURL: "https://api.deepseek.com/anthropic",
    authMode: "bearer",
    isActive: true,
  });
  t.after(() => {
    factory.setProviderSecretCache("deepseek", null);
    prisma.aPIKey.findUnique = origApiKeyFindUnique;
  });

  const compatRouter = express.Router();
  registerModelCompatibilityRoutes(compatRouter);
  const app = express();
  app.use(express.json());
  app.use("/settings", compatRouter);
  app.use("/llm", llmRouter);
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const compatRes = await fetch(`http://127.0.0.1:${server.address().port}/settings/model-compat/deepseek`);
  assert.equal(compatRes.status, 200);
  const compatBody = await compatRes.json();
  assert.deepEqual(compatBody.data.profile.structuredModes, ["prompt_only"]);
  assert.deepEqual(compatBody.data.profile.failedModes, []);

  const preflightRes = await fetch(`http://127.0.0.1:${server.address().port}/llm/model-routes/preflight`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      taskType: "planner",
      provider: "deepseek",
      model: "deepseek-chat",
      baseURL: "https://api.deepseek.com/anthropic",
      requestProtocol: "anthropic",
      structuredResponseFormat: "json_schema",
    }),
  });
  assert.equal(preflightRes.status, 200);
  const preflightBody = await preflightRes.json();
  assert.equal(preflightBody.data.compatibility.capabilities.structuredOutput.preferredStrategy, "prompt_json");
  assert.equal(preflightBody.data.compatibility.capabilities.structuredOutput.jsonSchema, "unsupported");
  assert.equal(preflightBody.data.compatibility.compatible, false);
  assert.equal(preflightBody.data.effectiveSummary.requestProtocol, "anthropic");

  // Auto and omitted requestProtocol with an Anthropic baseURL override resolve to "anthropic".
  prisma.aPIKey.findUnique = async () => ({
    provider: "deepseek",
    baseURL: "https://api.deepseek.com/v1",
    authMode: "bearer",
    isActive: true,
  });
  for (const requestProtocol of ["auto", undefined]) {
    const autoRes = await fetch(`http://127.0.0.1:${server.address().port}/llm/model-routes/preflight`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        taskType: "planner",
        provider: "deepseek",
        model: "deepseek-chat",
        baseURL: "https://api.deepseek.com/anthropic",
        ...(requestProtocol ? { requestProtocol } : {}),
        structuredResponseFormat: "json_schema",
      }),
    });
    assert.equal(autoRes.status, 200);
    const autoBody = await autoRes.json();
    assert.equal(autoBody.data.effectiveSummary.requestProtocol, "anthropic");
    assert.equal(autoBody.data.compatibility.compatible, false);
    assert.equal(autoBody.data.compatibility.capabilities.structuredOutput.preferredStrategy, "prompt_json");
  }

  // PUT /settings/model-compat/:provider scopes override and clear to the resolved protocol key only.
  const openAiIdentity = { ...input, baseURL: "https://api.deepseek.com/v1", requestProtocol: "openai_compatible" };
  await compat.saveCapability(openAiIdentity, {
    ...compat.builtinCapability(openAiIdentity),
    source: "probed",
    structuredModes: ["json_object", "prompt_only"],
    failedModes: [],
  });
  const overridePayload = {
    ...compat.builtinCapability({ ...input, requestProtocol: "anthropic" }),
    structuredModes: ["prompt_only"],
  };
  const putOverrideRes = await fetch(`http://127.0.0.1:${server.address().port}/settings/model-compat/deepseek`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ override: overridePayload }),
  });
  assert.equal(putOverrideRes.status, 200);
  assert.equal(compat.resolveCapability({ ...input, requestProtocol: "anthropic" }).source, "user_override");
  assert.equal(compat.resolveCapability(openAiIdentity).source, "probed");
  assert.deepEqual(compat.resolveCapability(openAiIdentity).structuredModes, ["json_object", "prompt_only"]);

  const clearOverrideRes = await fetch(`http://127.0.0.1:${server.address().port}/settings/model-compat/deepseek`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ override: null }),
  });
  assert.equal(clearOverrideRes.status, 200);
  assert.equal(compat.resolveCapability(openAiIdentity).source, "probed");
  assert.deepEqual(compat.resolveCapability(openAiIdentity).structuredModes, ["json_object", "prompt_only"]);
});

test("connectivity diagnostics expose structured bilingual uiMessages across plain, structured, POST /llm/test, and custom relay preflight", async (t) => {
  const { resolveConnectivityDiagnosticHint } = require("../dist/llm/connectivity.js");
  const { checkModelRouteCompatibility } = require("../dist/llm/modelCapabilities.js");

  const anthropicHint = resolveConnectivityDiagnosticHint(
    Object.assign(new Error("404 Not Found"), { status: 404 }),
    "openai_responses",
    undefined,
    "https://api.deepseek.com/anthropic",
  );
  assert.equal(anthropicHint?.uiMessage?.key, "serviceErrors:connectivityResponsesOnAnthropicUrl");

  const genericResponsesHint = resolveConnectivityDiagnosticHint(
    Object.assign(new Error("404 Not Found"), { status: 404 }),
    "openai_responses",
    undefined,
    "https://relay.invalid/v1",
  );
  assert.equal(genericResponsesHint?.uiMessage?.key, "serviceErrors:connectivityResponsesUnsupported");

  const effortHint = resolveConnectivityDiagnosticHint(
    Object.assign(new Error("unsupported reasoning_effort parameter"), { status: 400 }),
    "openai_compatible",
    "high",
    "https://relay.invalid/v1",
  );
  assert.equal(effortHint?.uiMessage?.key, "serviceErrors:connectivityReasoningEffortUnsupported");
  assert.deepEqual(effortHint?.uiMessage?.params, { effort: "high" });

  // End-to-end connectivity service checks (plain & structured)
  const originalCreate = factory.createLLMFromResolvedOptions;
  t.mock.method(factory, "resolveLLMClientOptions", async (provider, options) => ({
    provider,
    model: options.model,
    baseURL: options.baseURL,
    requestProtocol: options.requestProtocol,
    authMode: "bearer",
    temperature: options.temperature ?? 0.2,
    maxTokens: options.maxTokens,
  }));
  t.mock.method(factory, "getLLM", async () => ({
    stream: async () => {
      throw Object.assign(new Error("404 Not Found"), { status: 404 });
    },
  }));
  factory.createLLMFromResolvedOptions = () => ({
    stream: async () => {
      throw Object.assign(new Error("404 Not Found"), { status: 404 });
    },
  });
  t.after(() => {
    factory.createLLMFromResolvedOptions = originalCreate;
  });

  const plainFail = await llmConnectivityService.testConnection({
    provider: "deepseek",
    model: "deepseek-chat",
    baseURL: "https://api.deepseek.com/anthropic",
    requestProtocol: "openai_responses",
    probeMode: "plain",
  });
  assert.equal(plainFail.ok, false);
  assert.equal(plainFail.errorUiMessage?.key, "serviceErrors:connectivityResponsesOnAnthropicUrl");
  assert.equal(plainFail.plain?.errorUiMessage?.key, "serviceErrors:connectivityResponsesOnAnthropicUrl");

  const structuredFail = await llmConnectivityService.testConnection({
    provider: "deepseek",
    model: "deepseek-chat",
    baseURL: "https://api.deepseek.com/anthropic",
    requestProtocol: "openai_responses",
    probeMode: "structured",
  });
  assert.equal(structuredFail.ok, false);
  assert.equal(structuredFail.errorUiMessage?.key, "serviceErrors:connectivityResponsesOnAnthropicUrl");
  assert.equal(structuredFail.structured?.errorUiMessage?.key, "serviceErrors:connectivityResponsesOnAnthropicUrl");

  const v1ResponsesFail = await llmConnectivityService.testConnection({
    provider: "deepseek",
    model: "deepseek-chat",
    baseURL: "https://relay.invalid/",
    requestProtocol: "openai_responses",
    probeMode: "plain",
  });
  assert.equal(v1ResponsesFail.ok, false);
  assert.equal(v1ResponsesFail.errorUiMessage?.key, "serviceErrors:connectivityResponsesUnsupported");

  t.mock.method(factory, "getLLM", async () => ({
    stream: async () => {
      throw Object.assign(new Error("400 invalid reasoning_effort"), { status: 400 });
    },
  }));
  const effortFail = await llmConnectivityService.testConnection({
    provider: "deepseek",
    model: "deepseek-chat",
    baseURL: "https://relay.invalid/v1",
    requestProtocol: "openai_compatible",
    reasoningEffort: "high",
    probeMode: "plain",
  });
  assert.equal(effortFail.ok, false);
  assert.equal(effortFail.errorUiMessage?.key, "serviceErrors:connectivityReasoningEffortUnsupported");
  assert.deepEqual(effortFail.errorUiMessage?.params, { effort: "high" });

  // HTTP POST /llm/test forwards diagnostic uiMessage without being overwritten by customConnectionHint
  const auth = require("../dist/middleware/auth");
  t.mock.method(auth, "authMiddleware", (_req, _res, next) => next());
  const llmRouter = require("../dist/routes/llm").default;
  const { errorHandler } = require("../dist/middleware/errorHandler");
  const origApiKeyFindUnique = prisma.aPIKey.findUnique;
  prisma.aPIKey.findUnique = async () => null;
  t.after(() => { prisma.aPIKey.findUnique = origApiKeyFindUnique; });

  const responsesMap = new Map([
    ["deepseek|https://api.deepseek.com/anthropic", plainFail],
    ["custom_relay_anth|https://relay.invalid/anthropic", plainFail],
    ["custom_relay_root|https://relay.invalid/", v1ResponsesFail],
  ]);
  t.mock.method(llmConnectivityService, "testConnection", async (input) => (
    responsesMap.get(`${input.provider}|${input.baseURL}`) ?? plainFail
  ));

  const app = express();
  app.use(express.json());
  app.use("/llm", llmRouter);
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const port = server.address().port;

  for (const [provider, baseURL, expectedKey] of [
    ["deepseek", "https://api.deepseek.com/anthropic", "serviceErrors:connectivityResponsesOnAnthropicUrl"],
    ["custom_relay_anth", "https://relay.invalid/anthropic", "serviceErrors:connectivityResponsesOnAnthropicUrl"],
    ["custom_relay_root", "https://relay.invalid/", "serviceErrors:connectivityResponsesUnsupported"],
  ]) {
    const res = await fetch(`http://127.0.0.1:${port}/llm/test`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        provider,
        apiKey: "sk-test",
        model: "test-model",
        baseURL,
        requestProtocol: "openai_responses",
        probeMode: "plain",
      }),
    });
    assert.equal(res.status, 400, `${provider} ${baseURL}`);
    const body = await res.json();
    assert.equal(body.uiMessage?.key, expectedKey, `${provider} ${baseURL}`);
    assert.equal(typeof body.error, "string");
  }

  // Preflight blocks strict json_schema on custom relay explicitly configured with anthropic protocol
  const customCompat = checkModelRouteCompatibility({
    provider: "custom_relay",
    model: "claude-relay",
    baseURL: "https://relay.invalid/v1",
    requestProtocol: "anthropic",
    requirements: { strictJsonSchema: true },
  });
  assert.equal(customCompat.compatible, false);
  assert.equal(
    customCompat.blockingIssueUiMessages[0]?.key,
    "settingsPages:modelManagement.routePreflight.issues.strictJsonSchemaUnsupported",
  );

  const preflightRes = await fetch(`http://127.0.0.1:${port}/llm/model-routes/preflight`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      taskType: "planner",
      provider: "custom_relay",
      model: "claude-relay",
      baseURL: "https://relay.invalid/v1",
      requestProtocol: "anthropic",
      structuredResponseFormat: "json_schema",
    }),
  });
  assert.equal(preflightRes.status, 200);
  const preflightBody = await preflightRes.json();
  assert.equal(preflightBody.data.compatibility.compatible, false);
  assert.equal(
    preflightBody.data.compatibility.blockingIssueUiMessages[0]?.key,
    "settingsPages:modelManagement.routePreflight.issues.strictJsonSchemaUnsupported",
  );
  assert.equal(preflightBody.data.effectiveSummary.requestProtocol, "anthropic");

  // Merge semantic check: resolveEffectiveModelRoutePreflight honors explicit /anthropic baseURL override
  // for both requestProtocol: "auto" and omitted requestProtocol, and respects protocol-independent capacity_override.
  const origApiKeyFindUniqueBefore = prisma.aPIKey.findUnique;
  prisma.aPIKey.findUnique = async ({ where }) => (
    where?.provider === "deepseek"
      ? { baseURL: "https://api.deepseek.com/v1", authMode: "bearer", isActive: true }
      : null
  );
  const compat = require("../dist/llm/compatibility");
  await compat.saveCapacityOverride(
    { provider: "deepseek", model: "deepseek-chat", baseURL: "https://api.deepseek.com/anthropic", requestProtocol: "anthropic" },
    { maxContext: 300_000, maxOutputTokens: 12_000 },
  );
  t.after(async () => {
    prisma.aPIKey.findUnique = origApiKeyFindUniqueBefore;
    await compat.clearCapabilityOverride(
      { provider: "deepseek", model: "deepseek-chat", baseURL: "https://api.deepseek.com/anthropic", requestProtocol: "anthropic" },
      { includeCapacity: true },
    );
  });

  for (const requestProtocol of ["auto", undefined]) {
    const overrideRes = await fetch(`http://127.0.0.1:${port}/llm/model-routes/preflight`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        taskType: "planner",
        provider: "deepseek",
        model: "deepseek-chat",
        baseURL: "https://api.deepseek.com/anthropic",
        ...(requestProtocol !== undefined ? { requestProtocol } : {}),
        structuredResponseFormat: "json_schema",
      }),
    });
    assert.equal(overrideRes.status, 200);
    const overrideBody = await overrideRes.json();
    assert.equal(overrideBody.data.effectiveSummary.requestProtocol, "anthropic");
    assert.equal(overrideBody.data.compatibility.compatible, false);
    assert.equal(overrideBody.data.effectiveSummary.contextWindow, 300_000);
    assert.equal(overrideBody.data.effectiveSummary.maxOutputTokens, 12_000);
    assert.equal(overrideBody.data.effectiveSummary.effectiveMaxTokens, 12_000);
  }
});
