require("./fixtures/compatibilitySettings.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const { HumanMessage } = require("@langchain/core/messages");
const { z } = require("zod");
const { builtinCapability, saveCapability } = require("../dist/llm/compatibility");
const { prisma } = require("../dist/db/prisma");
const { invokeStructuredLlmDetailed, summarizeStructuredOutputFailure } = require("../dist/llm/structuredInvoke");
const fallbackSettings = require("../dist/llm/structuredFallbackSettings");
const { streamStructuredPrompt } = require("../dist/prompting/core/promptRunner");
const { shortStoryPlanPrompt } = require("../dist/prompting/prompts/shortStory/shortStory.prompts");
const { withLlmTaskOutputBudgets, withRequiredLlmOutputLimit, saveUseProviderDefaultOutputLimit } = require("../dist/platform/llm/execution");
const {
  resolveLLMClientOptions,
  getLLM,
  setProviderSecretCache,
} = require("../dist/llm/factory.js");

const PROVIDER = "custom_modelscope";
const BASE_URL = "https://api-inference.modelscope.cn/v1";
const MODEL = "Qwen/Qwen3.5-397B-A17B";

function configureProvider() {
  setProviderSecretCache(PROVIDER, {
    key: "test-key",
    model: MODEL,
    baseURL: BASE_URL,
    reasoningEnabled: false,
  });
}

test("structured explicit maxTokens reaches the request configuration", async () => {
  configureProvider();
  try {
    const resolved = await resolveLLMClientOptions(PROVIDER, {
      executionMode: "structured",
      structuredStrategy: "prompt_json",
      maxTokens: 32768,
    });
    assert.equal(resolved.maxTokens, 32768);
    assert.equal(resolved.budgetTrace.source, "task");
  } finally {
    setProviderSecretCache(PROVIDER, null);
  }
});

test("the persisted output policy reaches physical requests and restores configured limits when disabled", async (t) => {
  const requests = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const request = JSON.parse(body);
    requests.push(request);
    if (request.stream) {
      const repair = request.messages.some(message => String(message.content).includes("你是 JSON 修复器"));
      const truncated = request.model === "truncated";
      let content = '{"wrong":true}';
      if (truncated) content = '{"ok":';
      if (repair || request.model === "alternate") content = '{"ok":true}';
      const chunks = [
        { delta: { content }, finish_reason: null },
        { delta: {}, finish_reason: truncated ? "length" : "stop" },
      ];
      res.setHeader("Content-Type", "text/event-stream");
      for (const choice of chunks) {
        res.write("data: " + JSON.stringify({
          id: "fixture", created: 1, model: request.model, object: "chat.completion.chunk",
          choices: [{ index: 0, ...choice }],
        }) + "\n\n");
      }
      res.end("data: [DONE]\n\n");
      return;
    }
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({
      id: "fixture", created: 1, model: MODEL, object: "chat.completion",
      choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: "完成。" } }],
      usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 },
    }));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  const create = prisma.llmInvocationUsageRecord.create;
  prisma.llmInvocationUsageRecord.create = async ({ data }) => data;
  t.after(() => { prisma.llmInvocationUsageRecord.create = create; });
  const baseURL = `http://127.0.0.1:${server.address().port}/v1`;
  const llm = await getLLM(PROVIDER, { model: MODEL, apiKey: "fixture", baseURL });
  const response = await llm.invoke([new HumanMessage("简短回答")]);
  assert.equal(requests[0].max_tokens, 16384);
  assert.equal(response.content, "完成。");
  assert.equal(response.response_metadata.finish_reason, "stop");

  const identity = { provider: PROVIDER, model: MODEL, baseURL };
  await saveCapability(identity, { ...builtinCapability(identity), source: "probed", maxOutputTokens: 8192,
    thinkingToggle: { supported: true, control: "thinking", effort: false } });
  const limited = await getLLM(PROVIDER, { model: MODEL, apiKey: "fixture", baseURL, executionMode: "structured" });
  await limited.invoke([new HumanMessage("简短回答")]);
  assert.equal(requests[1].max_tokens, 8192);
  assert.deepEqual(requests[1].thinking, { type: "disabled" });

  await saveUseProviderDefaultOutputLimit(true);
  t.after(() => saveUseProviderDefaultOutputLimit(false));
  const options = { model: MODEL, apiKey: "fixture", baseURL, maxTokens: 5000 };
  const providerDefault = await getLLM(PROVIDER, { ...options, modelKwargs: { max_completion_tokens: 6000 } });
  await providerDefault.invoke([new HumanMessage("简短回答")]);

  const findRoute = prisma.modelRouteConfig.findUnique;
  t.after(() => { prisma.modelRouteConfig.findUnique = findRoute; });
  prisma.modelRouteConfig.findUnique = async () => ({
    provider: PROVIDER, model: MODEL, temperature: 0.2, maxTokens: 60000,
    requestProtocol: "openai_compatible", structuredResponseFormat: "prompt_json",
  });
  const structured = {
    ...options, provider: PROVIDER, taskType: "planner", structuredStrategy: "prompt_json",
    label: "fixture.output-limit", schema: z.object({ ok: z.literal(true) }),
    systemPrompt: "Return JSON", userPrompt: "ok", disableFallbackModel: true, transportRetryCount: 0,
  };
  const result = await invokeStructuredLlmDetailed({ ...structured, maxRepairAttempts: 1 });
  assert.deepEqual(result.data, { ok: true });
  assert.equal(result.repairUsed, true);
  await assert.rejects(invokeStructuredLlmDetailed({ ...structured, model: "truncated", maxRepairAttempts: 0 }), error => {
    assert.equal(error.category, "output_budget_exhausted");
    assert.equal(error.diagnostics.response.maxTokens, null);
    assert.equal(error.diagnostics.response.budgetTrace.finalMaxTokens, null);
    assert.equal(error.diagnostics.response.budgetTrace.source, "provider");
    assert.match(summarizeStructuredOutputFailure({ error }).summary, /服务商默认上限/);
    return true;
  });
  setProviderSecretCache(PROVIDER, { key: "fixture", baseURL, model: MODEL });
  t.after(() => setProviderSecretCache(PROVIDER, null));
  t.mock.method(fallbackSettings, "getStructuredFallbackSettings", async () => ({
    enabled: true, provider: PROVIDER, model: "alternate", temperature: 0.2, maxTokens: 12000, retryCount: 0,
  }));
  const fallback = await invokeStructuredLlmDetailed({
    ...structured, model: "truncated", maxRepairAttempts: 0, disableFallbackModel: false,
  });
  assert.equal(fallback.diagnostics.fallbackUsed, true);
  const streamed = await streamStructuredPrompt({
    asset: shortStoryPlanPrompt,
    promptInput: {
      originalIdea: "A missing letter", understanding: "Trace the letter before dawn", targetWordCount: 3000,
      direction: {
        id: "original", title: "A Missing Letter", premise: "A courier discovers a missing letter",
        coreExperience: "Uncover a secret", protagonist: "Lin", centralConflict: "The letter is hidden",
        endingPromise: "Recover the letter", styleKeywords: ["direct"],
      },
    },
    options: { provider: PROVIDER, model: "truncated", maxTokens: 5000 },
  });
  const rejected = assert.rejects(streamed.complete, /服务商默认上限/);
  for await (const _chunk of streamed.stream) { /* consume the response */ }
  await rejected;
  assert.deepEqual(requests.slice(2).map(request => request.model), [
    MODEL, MODEL, MODEL, "truncated", "truncated", "alternate", "truncated",
  ]);
  for (const request of requests.slice(2)) {
    assert.ok(!Object.hasOwn(request, "max_tokens"));
    assert.ok(!Object.hasOwn(request, "max_completion_tokens"));
  }

  const anthropic = await resolveLLMClientOptions(PROVIDER, { ...options, requestProtocol: "anthropic" });
  assert.equal(anthropic.maxTokens, 5000);
  const reserved = await withRequiredLlmOutputLimit(() => resolveLLMClientOptions(PROVIDER, options));
  assert.equal(reserved.maxTokens, 5000);
  const frozen = await withLlmTaskOutputBudgets([{ provider: PROVIDER, model: MODEL, taskType: "planner", maxTokens: 2500 }],
    () => resolveLLMClientOptions(PROVIDER, { ...options, taskType: "planner" }));
  assert.equal(frozen.maxTokens, 2500);

  await saveUseProviderDefaultOutputLimit(false);
  const restored = await getLLM(PROVIDER, { ...options, maxTokens: undefined, taskType: "planner" });
  await restored.invoke([new HumanMessage("简短回答")]);
  assert.equal(requests.at(-1).max_tokens, 8192, "restores the route and its model compatibility cap");
});

test("structured route maxTokens survives when task options omit maxTokens", async () => {
  configureProvider();
  const original = prisma.modelRouteConfig.findUnique;
  prisma.modelRouteConfig.findUnique = async () => ({
    provider: PROVIDER,
    model: MODEL,
    temperature: 0.2,
    maxTokens: 32768,
    requestProtocol: "openai_compatible",
    structuredResponseFormat: "prompt_json",
  });
  try {
    const resolved = await resolveLLMClientOptions(PROVIDER, {
      taskType: "fact_extraction",
      executionMode: "structured",
      structuredStrategy: "prompt_json",
      automaticMaxTokens: 40960,
    });
    assert.equal(resolved.modelRoute, "fact_extraction");
    assert.equal(resolved.maxTokens, 32768);
    assert.equal(resolved.budgetTrace.source, "route");
  } finally {
    prisma.modelRouteConfig.findUnique = original;
    setProviderSecretCache(PROVIDER, null);
  }
});

test("structured defaults without explicit or route budget send 16K", async () => {
  configureProvider();
  const original = prisma.modelRouteConfig.findUnique;
  prisma.modelRouteConfig.findUnique = async () => null;
  try {
    const resolved = await resolveLLMClientOptions(PROVIDER, {
      executionMode: "structured",
      structuredStrategy: "prompt_json",
    });
    assert.equal(resolved.maxTokens, 16384);
    assert.equal(resolved.budgetTrace.source, "automatic");
    assert.equal(resolved.budgetTrace.finalMaxTokens, 16384);
  } finally {
    prisma.modelRouteConfig.findUnique = original;
    setProviderSecretCache(PROVIDER, null);
  }
});
