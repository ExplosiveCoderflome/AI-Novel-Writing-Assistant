require("./fixtures/compatibilitySettings.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { z } = require("zod");
const factory = require("../dist/llm/factory.js");
const structuredFallbackSettings = require("../dist/llm/structuredFallbackSettings.js");
const structuredInvoke = require("../dist/llm/structuredInvoke.js");
const { resolveStructuredOutputProfile } = require("../dist/llm/structuredOutput.js");
const { emptyResponseEvidence } = require("../dist/platform/llm/diagnostics/structuredEvidence.js");

const schema = z.object({ value: z.string() });
const profile = resolveStructuredOutputProfile({
  provider: "deepseek",
  model: "deepseek-chat",
  baseURL: "https://api.deepseek.com/v1",
  executionMode: "structured",
});

function input() {
  return {
    provider: "deepseek",
    model: "deepseek-chat",
    baseURL: "https://api.deepseek.com/v1",
    requestProtocol: "openai_compatible",
    structuredStrategy: "prompt_json",
    label: "structured.invoke.response-classification",
    taskType: "planner",
    schema,
    systemPrompt: "只返回 JSON。",
    userPrompt: "返回 value。",
    maxRepairAttempts: 0,
    disableFallbackModel: true,
  };
}

test("structured invocation distinguishes empty, reasoning exhaustion, truncation and network errors", async (t) => {
  const originalResolve = factory.resolveLLMClientOptions;
  const originalCreate = factory.createLLMFromResolvedOptions;
  const originalFallback = structuredFallbackSettings.getStructuredFallbackSettings;
  let scenario;
  let calls = 0;
  factory.resolveLLMClientOptions = async (provider, options = {}) => ({
    provider,
    providerName: provider,
    model: options.model ?? "deepseek-chat",
    temperature: options.temperature ?? 0.3,
    apiKey: "test-key",
    baseURL: options.baseURL,
    maxTokens: options.maxTokens,
    requestProtocol: options.requestProtocol ?? "openai_compatible",
    reasoningEnabled: false,
    reasoningForcedOff: true,
    modelKwargs: undefined,
    includeRawResponse: false,
    executionMode: options.executionMode ?? "plain",
    structuredProfile: options.executionMode === "structured" ? profile : null,
    structuredStrategy: options.structuredStrategy ?? null,
    taskType: options.taskType,
    promptMeta: options.promptMeta,
  });
  factory.createLLMFromResolvedOptions = () => ({
    stream: async function* () {
      calls += 1;
      if (scenario.error) throw scenario.error;
      for (const chunk of scenario.chunks) yield chunk;
    },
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

  const scenarios = [
    {
      name: "empty response",
      chunks: [],
      category: "empty_response",
      reason: "empty_response",
      message: /模型返回了空内容/,
    },
    {
      name: "reasoning exhausted",
      chunks: [{
        content: "",
        additional_kwargs: { reasoning_content: "仍在思考" },
        response_metadata: { finish_reason: "length" },
      }],
      category: "reasoning_budget_exhausted",
      reason: "reasoning_budget_exhausted",
      message: /只返回了思考内容.*关闭深度思考或提高输出 Token 上限/,
    },
    {
      name: "content truncated",
      chunks: [{ content: "{\"value\":\"unfinished", response_metadata: { finish_reason: "length" } }],
      category: "output_budget_exhausted",
      reason: "output_budget_exhausted",
      message: /被截断.*提高输出 Token 上限/,
    },
    {
      name: "network failure",
      error: Object.assign(new Error("socket reset"), { code: "ECONNRESET" }),
      chunks: [],
      category: "transport_error",
      reason: "network",
      message: /网络错误.*渠道地址/,
    },
  ];

  for (const current of scenarios) {
    scenario = current;
    calls = 0;
    await assert.rejects(
      () => structuredInvoke.invokeStructuredLlmDetailed(input()),
      (error) => {
        assert.equal(error.category, current.category, current.name);
        assert.equal(error.diagnostics.response.failureReason, current.reason, current.name);
        assert.match(error.message, current.message, current.name);
        return true;
      },
    );
    assert.equal(
      calls,
      current.category === "transport_error" ? 2 : 1,
      current.category === "transport_error"
        ? "network errors keep the existing single transport retry"
        : `${current.name} must not enter generic transport retries`,
    );
  }
});

test("raw parser uses response evidence for reasoning-only and truncated outputs", async () => {
  const base = input();
  delete base.systemPrompt;
  delete base.userPrompt;
  delete base.structuredStrategy;
  delete base.disableFallbackModel;
  const reasoningEvidence = {
    ...emptyResponseEvidence(128),
    finishReason: "length",
    reasoningChars: 64,
  };
  await assert.rejects(
    () => structuredInvoke.parseStructuredLlmRawContentDetailed({
      ...base,
      rawContent: "",
      responseEvidence: reasoningEvidence,
      strategy: "prompt_json",
      profile,
    }),
    (error) => error.category === "reasoning_budget_exhausted"
      && error.diagnostics.response === reasoningEvidence,
  );

  const truncatedEvidence = {
    ...emptyResponseEvidence(128),
    finishReason: "max_tokens",
    contentChars: 19,
  };
  await assert.rejects(
    () => structuredInvoke.parseStructuredLlmRawContentDetailed({
      ...base,
      rawContent: "{\"value\":\"unfinished",
      responseEvidence: truncatedEvidence,
      strategy: "prompt_json",
      profile,
    }),
    (error) => error.category === "output_budget_exhausted"
      && error.diagnostics.response === truncatedEvidence,
  );
});

test("automatic output truncation expands once up to 32K with reasoning off and never overrides explicit/frozen budgets (#753/#754)", async (t) => {
  const { describeStructuredBudgetTruncation } = require("../dist/platform/llm/diagnostics/structuredEvidence.js");
  const originalResolve = factory.resolveLLMClientOptions;
  const originalCreate = factory.createLLMFromResolvedOptions;
  const originalFallback = structuredFallbackSettings.getStructuredFallbackSettings;
  const seenOptions = [];
  let endpointCap = null;
  let budgetSource = "automatic";
  let succeedOnSecond = true;

  factory.resolveLLMClientOptions = async (provider, options = {}) => {
    const auto = options.automaticMaxTokens ?? 16384;
    const effective = endpointCap != null ? Math.min(auto, endpointCap) : auto;
    const source = budgetSource === "automatic" && endpointCap != null && auto > endpointCap
      ? "endpoint"
      : budgetSource;
    seenOptions.push({
      executionMode: options.executionMode,
      maxTokens: options.maxTokens,
      automaticMaxTokens: options.automaticMaxTokens,
      reasoningEnabled: options.reasoningEnabled,
      reasoningEffort: options.reasoningEffort,
      effective,
      source,
    });
    return {
      provider,
      providerName: provider,
      model: options.model ?? "doubao-seed-2-2-turbo",
      temperature: options.temperature ?? 0.3,
      apiKey: "test-key",
      baseURL: options.baseURL,
      maxTokens: source === "provider" ? undefined : effective,
      budgetTrace: {
        requestedMaxTokens: source === "task" ? effective : null,
        routeMaxTokens: source === "route" ? effective : null,
        automaticMaxTokens: source === "automatic" ? effective : null,
        source,
        endpointMaxTokens: endpointCap,
        frozenMaxTokens: source === "frozen" ? effective : null,
        structuredMaxTokens: null,
        finalMaxTokens: source === "provider" ? null : effective,
      },
      requestProtocol: options.requestProtocol ?? "openai_compatible",
      reasoningEnabled: options.reasoningEnabled ?? true,
      reasoningForcedOff: options.reasoningEnabled === false,
      modelKwargs: undefined,
      includeRawResponse: false,
      executionMode: options.executionMode ?? "plain",
      structuredProfile: options.executionMode === "structured" ? profile : null,
      structuredStrategy: options.structuredStrategy ?? null,
      taskType: options.taskType,
      promptMeta: options.promptMeta,
    };
  };
  let streamCalls = 0;
  factory.createLLMFromResolvedOptions = () => ({
    stream: async function* () {
      streamCalls += 1;
      if (succeedOnSecond && streamCalls === 2) {
        yield {
          content: "{\"value\":\"recovered\"}",
          response_metadata: { finish_reason: "stop" },
          usage_metadata: { input_tokens: 13565, output_tokens: 13860, total_tokens: 27425 },
        };
        return;
      }
      yield {
        content: "{\"value\":\"truncated",
        response_metadata: { finish_reason: "length" },
        usage_metadata: { input_tokens: 17976, output_tokens: 16384, total_tokens: 34360 },
      };
    },
  });
  structuredFallbackSettings.getStructuredFallbackSettings = async () => ({
    enabled: false,
    provider: "deepseek",
    model: "deepseek-chat",
    temperature: 0.2,
    maxTokens: null,
    retryCount: 1,
  });
  t.after(() => {
    factory.resolveLLMClientOptions = originalResolve;
    factory.createLLMFromResolvedOptions = originalCreate;
    structuredFallbackSettings.getStructuredFallbackSettings = originalFallback;
  });

  // 1. Automatic 16K truncation retries once at 32K with reasoning disabled and succeeds.
  const recovered = await structuredInvoke.invokeStructuredLlmDetailed({
    ...input(),
    model: "doubao-seed-2-2-turbo",
    taskType: "fact_extraction",
    reasoningEffort: "high",
  });
  assert.deepEqual(recovered.data, { value: "recovered" });
  assert.equal(streamCalls, 2);
  const structuredCalls = seenOptions.filter((row) => row.executionMode === "structured");
  assert.equal(structuredCalls.length, 2);
  assert.equal(structuredCalls[0].effective, 16384);
  assert.equal(structuredCalls[1].automaticMaxTokens, 32768);
  assert.equal(structuredCalls[1].reasoningEnabled, false);
  assert.equal(structuredCalls[1].reasoningEffort, null);
  assert.equal(recovered.tokenUsage.completionTokens, 16384 + 13860);

  // 2. When the expanded 32K retry STILL truncates, it stops after 2 calls with actionable #754 guidance.
  seenOptions.length = 0;
  streamCalls = 0;
  succeedOnSecond = false;
  await assert.rejects(
    () => structuredInvoke.invokeStructuredLlmDetailed({
      ...input(),
      model: "doubao-seed-2-2-turbo",
      taskType: "fact_extraction",
    }),
    (error) => {
      assert.equal(error.category, "output_budget_exhausted");
      assert.match(error.message, /32,768 Token.*任务默认自动预算/);
      assert.match(error.message, /事实提取.*doubao-seed-2-2-turbo.*不会生效/);
      return true;
    },
  );
  assert.equal(streamCalls, 2);

  // 3. Explicit route / frozen / provider budgets are never silently expanded.
  for (const lockedSource of ["route", "frozen", "provider"]) {
    seenOptions.length = 0;
    streamCalls = 0;
    budgetSource = lockedSource;
    await assert.rejects(
      () => structuredInvoke.invokeStructuredLlmDetailed({
        ...input(),
        model: "doubao-seed-2-2-turbo",
        taskType: "fact_extraction",
      }),
      (error) => error.category === "output_budget_exhausted",
    );
    assert.equal(streamCalls, 1, `source=${lockedSource} must not auto-expand`);
  }

  // 4. Truncation descriptions cover endpoint, route, frozen, and automatic sources clearly (including reasoning exhaustion & all task route labels).
  const endpointMsg = describeStructuredBudgetTruncation({
    ...emptyResponseEvidence(24576, {
      requestedMaxTokens: null,
      routeMaxTokens: null,
      automaticMaxTokens: 32768,
      source: "endpoint",
      endpointMaxTokens: 24576,
      frozenMaxTokens: null,
      structuredMaxTokens: null,
      finalMaxTokens: 24576,
    }),
    failureReason: "output_budget_exhausted",
  }, { taskType: "fact_extraction", model: "doubao-seed-2-2-turbo" });
  assert.match(endpointMsg, /模型最大输出长度封顶.*设置 → 模型与厂商/);

  const reasoningRouteMsg = describeStructuredBudgetTruncation({
    ...emptyResponseEvidence(16384, {
      requestedMaxTokens: null,
      routeMaxTokens: 16384,
      automaticMaxTokens: null,
      source: "route",
      endpointMaxTokens: null,
      frozenMaxTokens: null,
      structuredMaxTokens: null,
      finalMaxTokens: 16384,
    }),
    failureReason: "reasoning_budget_exhausted",
  }, { taskType: "state_resolution", model: "deepseek-reasoner" });
  assert.match(reasoningRouteMsg, /只返回了思考内容.*剧情状态结算.*关闭深度思考或调高/);

  // 5. Automatic reasoning exhaustion also expands once to 32K with reasoning disabled.
  seenOptions.length = 0;
  streamCalls = 0;
  budgetSource = "automatic";
  succeedOnSecond = true;
  factory.createLLMFromResolvedOptions = () => ({
    stream: async function* () {
      streamCalls += 1;
      if (streamCalls === 2) {
        yield {
          content: "{\"value\":\"recovered-after-reasoning\"}",
          response_metadata: { finish_reason: "stop" },
          usage_metadata: { input_tokens: 1000, output_tokens: 500, total_tokens: 1500 },
        };
        return;
      }
      yield {
        content: "",
        additional_kwargs: { reasoning_content: "深度思考耗尽了自动预算" },
        response_metadata: { finish_reason: "length" },
        usage_metadata: { input_tokens: 1000, output_tokens: 16384, total_tokens: 17384 },
      };
    },
  });
  const reasoningRecovered = await structuredInvoke.invokeStructuredLlmDetailed({
    ...input(),
    model: "doubao-seed-2-2-turbo",
    taskType: "state_resolution",
    reasoningEffort: "high",
  });
  assert.deepEqual(reasoningRecovered.data, { value: "recovered-after-reasoning" });
  assert.equal(streamCalls, 2);
  const reasoningCalls = seenOptions.filter((row) => row.executionMode === "structured");
  assert.equal(reasoningCalls[1].automaticMaxTokens, 32768);
  assert.equal(reasoningCalls[1].reasoningEnabled, false);
});
