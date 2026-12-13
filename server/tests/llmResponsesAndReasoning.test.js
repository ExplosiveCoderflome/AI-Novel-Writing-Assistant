require("./fixtures/compatibilitySettings.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { once } = require("node:events");
const { prisma } = require("../dist/db/prisma");
const auth = require("../dist/middleware/auth");
const factory = require("../dist/llm/factory.js");
const {
  resolveProviderReasoningBehavior,
  supportsProviderReasoningEffort,
} = require("../dist/llm/reasoning.js");
const {
  resolveStructuredOutputProfile,
  classifyStructuredOutputFailure,
} = require("../dist/llm/structuredOutput.js");
const {
  formatConnectivityDiagnosticHint,
  llmConnectivityService,
} = require("../dist/llm/connectivity.js");
const {
  getProviderRequestProtocol,
  saveProviderRequestProtocol,
  deleteProviderRequestProtocol,
  getModelRouteReasoningEffort,
  saveModelRouteReasoningEffort,
} = require("../dist/services/settings/ProviderProtocolSettingsService.js");
const { normalizeRequestProtocol } = require("../dist/llm/modelRouter.js");

test("supportsProviderReasoningEffort allows OpenAI-compatible and Responses providers while excluding Anthropic and Ollama", () => {
  assert.equal(supportsProviderReasoningEffort("openai", "https://api.openai.com/v1", "gpt-5", "openai_responses"), true);
  assert.equal(supportsProviderReasoningEffort("custom_relay", "https://relay.example.com/v1", "gpt-5", "openai_compatible"), true);
  assert.equal(supportsProviderReasoningEffort("deepseek", "https://api.deepseek.com/v1", "deepseek-flash", "openai_compatible"), true);
  assert.equal(supportsProviderReasoningEffort("anthropic", "https://api.anthropic.com", "claude-sonnet-4-5", "anthropic"), false);
  assert.equal(supportsProviderReasoningEffort("custom_relay", "https://relay.example.com/v1", "claude-sonnet-4-5", "anthropic"), false);
  assert.equal(supportsProviderReasoningEffort("ollama", "http://127.0.0.1:11434/v1", "qwen3:8b", "openai_compatible"), false);
});

test("resolveProviderReasoningBehavior maps effort by protocol and omits effort by default on generic relays", () => {
  const responsesDefault = resolveProviderReasoningBehavior({
    provider: "custom_relay",
    baseURL: "https://relay.example.com/v1",
    model: "gpt-5",
    requestProtocol: "openai_responses",
    reasoningEnabled: true,
    reasoningEffort: null,
  });
  assert.equal(responsesDefault.modelKwargs, undefined);
  assert.equal(responsesDefault.reasoningEffort, null);

  const responsesMedium = resolveProviderReasoningBehavior({
    provider: "custom_relay",
    baseURL: "https://relay.example.com/v1",
    model: "gpt-5",
    requestProtocol: "openai_responses",
    reasoningEnabled: true,
    reasoningEffort: "medium",
  });
  assert.equal(responsesMedium.reasoningEffort, "medium");
  assert.deepEqual(responsesMedium.modelKwargs, { reasoning: { effort: "medium" } });
  assert.equal("reasoning_effort" in (responsesMedium.modelKwargs ?? {}), false);

  const responsesMinimal = resolveProviderReasoningBehavior({
    provider: "custom_relay",
    baseURL: "https://relay.example.com/v1",
    model: "gpt-5",
    requestProtocol: "openai_responses",
    reasoningEnabled: false,
    minimizeRequiredThinking: true,
  });
  assert.deepEqual(responsesMinimal.modelKwargs, { reasoning: { effort: "low" } });

  const chatDefault = resolveProviderReasoningBehavior({
    provider: "custom_relay",
    baseURL: "https://relay.example.com/v1",
    model: "gpt-5",
    requestProtocol: "openai_compatible",
    reasoningEnabled: true,
    reasoningEffort: null,
  });
  assert.equal(chatDefault.modelKwargs, undefined);

  const chatMedium = resolveProviderReasoningBehavior({
    provider: "custom_relay",
    baseURL: "https://relay.example.com/v1",
    model: "gpt-5",
    requestProtocol: "openai_compatible",
    reasoningEnabled: true,
    reasoningEffort: "medium",
  });
  assert.equal(chatMedium.reasoningEffort, "medium");
  assert.deepEqual(chatMedium.modelKwargs, { reasoning_effort: "medium" });

  const deepseekDefault = resolveProviderReasoningBehavior({
    provider: "deepseek",
    baseURL: "https://api.deepseek.com/v1",
    model: "deepseek-flash",
    requestProtocol: "openai_compatible",
    reasoningEnabled: true,
    reasoningEffort: null,
  });
  assert.equal(deepseekDefault.reasoningEffort, "high");
  assert.deepEqual(deepseekDefault.modelKwargs, {
    thinking: { type: "enabled" },
    reasoning_effort: "high",
  });
});

test("createLLMFromResolvedOptions configures ChatOpenAI for Responses API with text.format and reasoning.effort", () => {
  const responsesBehavior = resolveProviderReasoningBehavior({
    provider: "custom_relay",
    baseURL: "https://relay.example.com/v1",
    model: "gpt-5",
    requestProtocol: "openai_responses",
    reasoningEnabled: true,
    reasoningEffort: "high",
  });
  const llm = factory.createLLMFromResolvedOptions({
    provider: "custom_relay",
    model: "gpt-5",
    apiKey: "sk-test",
    baseURL: "https://relay.example.com/v1",
    authMode: "bearer",
    temperature: 0.7,
    maxTokens: 2048,
    timeoutMs: 30000,
    requestProtocol: "openai_responses",
    reasoningEnabled: responsesBehavior.reasoningEnabled,
    reasoningEffort: responsesBehavior.reasoningEffort,
    modelKwargs: responsesBehavior.modelKwargs,
  });

  assert.equal(llm.useResponsesApi, true);
  const jsonObjectParams = llm.invocationParams({
    response_format: { type: "json_object" },
  });
  assert.equal(jsonObjectParams.max_output_tokens, 2048);
  assert.deepEqual(jsonObjectParams.text.format, { type: "json_object" });
  assert.deepEqual(jsonObjectParams.reasoning, { effort: "high" });
  assert.equal("reasoning_effort" in jsonObjectParams, false);

  const jsonSchemaParams = llm.invocationParams({
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "chapter_plan",
        strict: true,
        schema: {
          type: "object",
          properties: { ok: { type: "boolean" } },
          required: ["ok"],
          additionalProperties: false,
        },
      },
    },
  });
  assert.equal(jsonSchemaParams.text.format.type, "json_schema");
  assert.equal(jsonSchemaParams.text.format.name, "chapter_plan");
  assert.equal(jsonSchemaParams.text.format.strict, true);
});

test("resolveStructuredOutputProfile and error classifier support openai_responses", () => {
  assert.equal(normalizeRequestProtocol("openai_responses"), "openai_responses");
  const profile = resolveStructuredOutputProfile({
    provider: "custom_relay",
    model: "gpt-5",
    requestProtocol: "openai_responses",
  });
  assert.equal(profile.family, "openai_responses");
  assert.equal(profile.nativeJsonSchema, true);
  assert.equal(profile.nativeJsonObject, true);
  assert.equal(profile.preferredStructuredStrategy, "json_schema");

  assert.equal(
    classifyStructuredOutputFailure({
      error: new Error("400 Unsupported parameter: text.format is not supported"),
    }),
    "unsupported_native_json",
  );
});

test("connectivity diagnostics explain Responses API 404 and unsupported reasoning effort without silent fallback", async (t) => {
  const notFoundHint = formatConnectivityDiagnosticHint(
    Object.assign(new Error("404 Invalid URL (POST /v1/responses)"), { status: 404 }),
    "openai_responses",
    null,
  );
  assert.match(notFoundHint ?? "", /Responses API/);

  const effortHint = formatConnectivityDiagnosticHint(
    Object.assign(new Error("400 Unknown parameter: 'reasoning_effort'"), { status: 400 }),
    "openai_compatible",
    "high",
  );
  assert.match(effortHint ?? "", /思考强度参数/);

  const seenProtocols = [];
  t.mock.method(factory, "resolveLLMClientOptions", async (provider, options) => ({
    provider,
    model: options.model,
    requestProtocol: options.requestProtocol,
  }));
  t.mock.method(factory, "getLLM", async (_provider, options) => {
    seenProtocols.push(options.requestProtocol);
    return {
      stream: async () => {
        throw Object.assign(new Error("404 Invalid URL (POST /v1/responses)"), { status: 404 });
      },
    };
  });

  const result = await llmConnectivityService.testConnection({
    provider: "custom_relay",
    model: "gpt-5",
    requestProtocol: "openai_responses",
    reasoningEffort: "medium",
    probeMode: "plain",
  });
  assert.equal(result.ok, false);
  assert.deepEqual(seenProtocols, ["openai_responses"]);
  assert.match(result.error ?? "", /Responses API/);
});

test("ProviderProtocolSettingsService and /llm/model-routes persist openai_responses and route reasoningEffort", async (t) => {
  await saveProviderRequestProtocol("custom_responses_test", "openai_responses");
  assert.equal(await getProviderRequestProtocol("custom_responses_test"), "openai_responses");
  await deleteProviderRequestProtocol("custom_responses_test");
  assert.equal(await getProviderRequestProtocol("custom_responses_test"), "openai_compatible");

  await saveModelRouteReasoningEffort("planner", "high");
  assert.equal(await getModelRouteReasoningEffort("planner"), "high");
  await saveModelRouteReasoningEffort("planner", null);
  assert.equal(await getModelRouteReasoningEffort("planner"), null);

  t.mock.method(auth, "authMiddleware", (_req, _res, next) => next());
  const llmRouter = require("../dist/routes/llm").default;
  const { errorHandler } = require("../dist/middleware/errorHandler");
  let savedRoute = null;
  const originalUpsert = prisma.modelRouteConfig.upsert;
  const originalFindMany = prisma.modelRouteConfig.findMany;
  prisma.modelRouteConfig.upsert = async (input) => {
    savedRoute = input.create;
    return savedRoute;
  };
  prisma.modelRouteConfig.findMany = async () => (savedRoute ? [savedRoute] : []);
  t.after(() => {
    prisma.modelRouteConfig.upsert = originalUpsert;
    prisma.modelRouteConfig.findMany = originalFindMany;
  });

  const app = express();
  app.use(express.json());
  app.use("/llm", llmRouter);
  app.use(errorHandler);
  const server = app.listen(0);
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const baseUrl = `http://127.0.0.1:${server.address().port}/llm/model-routes`;
  const putRes = await fetch(baseUrl, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      taskType: "planner",
      provider: "openai",
      model: "gpt-5",
      requestProtocol: "openai_responses",
      structuredResponseFormat: "json_schema",
      reasoningEffort: "medium",
    }),
  });
  assert.equal(putRes.status, 200);
  assert.equal(savedRoute.requestProtocol, "openai_responses");

  const getRes = await fetch(baseUrl);
  const payload = await getRes.json();
  const plannerRoute = payload.data.routes.find((item) => item.taskType === "planner");
  assert.equal(plannerRoute.requestProtocol, "openai_responses");
  assert.equal(plannerRoute.reasoningEffort, "medium");
});
