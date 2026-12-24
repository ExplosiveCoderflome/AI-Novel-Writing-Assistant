require("./fixtures/compatibilitySettings.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");

const { createLLMFromResolvedOptions, resolveLLMClientOptions, setProviderSecretCache } = require("../dist/llm/factory.js");

test("Ollama saved thinking-off reaches SDK request parameters in text and structured modes", async (t) => {
  setProviderSecretCache("ollama", { model: "qwen3.5:9b", baseURL: "http://127.0.0.1:11434/v1", reasoningEnabled: false });
  t.after(() => setProviderSecretCache("ollama", null));
  for (const executionMode of ["plain", "structured"]) {
    const resolved = await resolveLLMClientOptions("ollama", { model: "qwen3.5:9b", executionMode, maxTokens: 3200 });
    const llm = createLLMFromResolvedOptions(resolved);
    const body = llm.invocationParams({});
    assert.equal(body.reasoning_effort, "none");
    assert.equal(body.max_tokens, 3200);
    assert.equal(body.think, undefined);
    assert.equal(body.enable_thinking, undefined);
  }
});

test("OpenAI-compatible clients leave retries to explicit product workflows", () => {
  const llm = createLLMFromResolvedOptions({
    provider: "custom",
    providerName: "Custom",
    model: "test-model",
    temperature: 0.2,
    baseURL: "http://127.0.0.1:1/v1",
    authMode: "none",
    concurrencyLimit: 1,
    requestIntervalMs: 0,
    reasoningEnabled: false,
    reasoningEffort: null,
    includeRawResponse: false,
    requestProtocol: "openai",
    executionMode: "text",
    structuredProfile: null,
    structuredStrategy: null,
    reasoningForcedOff: false,
  });

  assert.equal(llm.caller.maxRetries, 0);
});

test("explicit provider and model inherit route preferences only when the saved route identity matches", async (t) => {
  const { prisma } = require("../dist/db/prisma.js");
  const originalFind = prisma.modelRouteConfig.findUnique;
  prisma.modelRouteConfig.findUnique = async ({ where }) => where.taskType === "planner" ? {
    taskType: "planner", provider: "deepseek", model: "deepseek-chat", temperature: 0.4, maxTokens: 2222,
    requestProtocol: "openai_responses", structuredResponseFormat: "json_schema",
  } : null;
  t.after(() => { prisma.modelRouteConfig.findUnique = originalFind; });
  const { rows } = require("./fixtures/compatibilitySettings.cjs");
  rows.set("modelRoute.reasoningEffort.planner", "high");
  t.after(() => rows.delete("modelRoute.reasoningEffort.planner"));
  setProviderSecretCache("openai", { key: "sk-test", model: "gpt-4o", baseURL: "https://api.openai.com/v1" });
  setProviderSecretCache("deepseek", { key: "sk-test", model: "deepseek-chat", baseURL: "https://api.deepseek.com/v1" });
  t.after(() => { setProviderSecretCache("openai", null); setProviderSecretCache("deepseek", null); });

  const mismatched = await resolveLLMClientOptions("openai", {
    model: "gpt-4o", taskType: "planner", executionMode: "structured",
  });
  assert.equal(mismatched.requestProtocol, "openai_compatible");
  assert.equal(mismatched.modelRoute, undefined);
  assert.notEqual(mismatched.maxTokens, 2222);
  assert.notEqual(mismatched.reasoningEffort, "high");

  const matched = await resolveLLMClientOptions("deepseek", {
    model: "deepseek-chat", taskType: "planner", executionMode: "structured",
  });
  assert.equal(matched.requestProtocol, "openai_responses");
  assert.equal(matched.modelRoute, "planner");
  assert.equal(matched.maxTokens, 2222);
});

test("fallback model resolution keeps the current task type so a scoped output budget can be found", async (t) => {
  const { withLlmTaskOutputBudgets } = require("../dist/platform/llm/execution");
  setProviderSecretCache("openai", { key: "sk-test", model: "fallback-model", baseURL: "https://api.openai.com/v1" });
  t.after(() => setProviderSecretCache("openai", null));
  const budgets = [{ provider: "openai", model: "fallback-model", taskType: "repair", maxTokens: 3000 }];

  await assert.rejects(
    () => withLlmTaskOutputBudgets(budgets, () => resolveLLMClientOptions("openai", {
      model: "fallback-model", temperature: 0.2, maxTokens: 3000, executionMode: "structured",
    })),
    (error) => error.code === "llm_output_budget_capture_missing" && error.message.includes("未指定"),
  );

  const resolved = await withLlmTaskOutputBudgets(budgets, () => resolveLLMClientOptions("openai", {
    model: "fallback-model", temperature: 0.2, maxTokens: 3000, executionMode: "structured", taskType: "repair",
  }));
  assert.equal(resolved.taskType, "repair");
  assert.equal(resolved.maxTokens, 3000);
  assert.equal(resolved.modelRoute, undefined);
});
