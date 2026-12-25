require("./fixtures/compatibilitySettings.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { z } = require("zod");

const compat = require("../dist/llm/compatibility/store.js");
compat.recordFailedMode = async () => {}; // Persistence and cache invalidation are covered by modelCompatibility.test.js.
const factory = require("../dist/llm/factory.js");
const structuredFallbackSettings = require("../dist/llm/structuredFallbackSettings.js");
const { buildStructuredResponseFormat, resolveStructuredOutputProfile } = require("../dist/llm/structuredOutput.js");
const structuredInvoke = require("../dist/llm/structuredInvoke.js");
const { plannerOutputSchema } = require("../dist/services/planner/plannerSchemas.js");
const { normalizePlannerOutput } = require("../dist/services/planner/PlannerService.js");

test("parseStructuredLlmRawContentDetailed recovers when repair output is truncated but completable", async () => {
  const originalGetLLM = factory.getLLM;

  factory.getLLM = async () => ({
    stream: async function* () {
      yield { content: "{\"value\":\"fixed\"" };
    },
  });

  try {
    const result = await structuredInvoke.parseStructuredLlmRawContentDetailed({
      rawContent: "这不是合法 JSON。",
      schema: z.object({
        value: z.string(),
      }),
      provider: "deepseek",
      model: "deepseek-chat",
      label: "structured.invoke.test",
      maxRepairAttempts: 1,
    });

    assert.deepEqual(result.data, { value: "fixed" });
    assert.equal(result.repairUsed, true);
    assert.equal(result.repairAttempts, 1);
  } finally {
    factory.getLLM = originalGetLLM;
  }
});

test("fallback JSON repair keeps the current task type and fallback reasoning", async () => {
  const originalGetLLM = factory.getLLM;
  let repairOptions;
  factory.getLLM = async (_provider, options) => {
    repairOptions = options;
    return {
      stream: async function* () {
        yield { content: "{\"value\":\"fixed\"}" };
      },
    };
  };
  try {
    const result = await structuredInvoke.parseStructuredLlmRawContentDetailed({
      rawContent: "这不是合法 JSON。",
      schema: z.object({ value: z.string() }),
      provider: "openai",
      model: "fallback-model",
      label: "structured.invoke.fallback.repair",
      maxRepairAttempts: 1,
      taskType: "planner",
      reasoningEffort: "high",
      fallbackUsed: true,
    });
    assert.deepEqual(result.data, { value: "fixed" });
    assert.equal(repairOptions.taskType, "planner");
    assert.equal(repairOptions.reasoningEffort, "high");
  } finally {
    factory.getLLM = originalGetLLM;
  }
});

test("structured live usage includes the primary stream and JSON repair attempt", async () => {
  const originalResolveOptions = factory.resolveLLMClientOptions;
  const originalCreateLLM = factory.createLLMFromResolvedOptions;
  const originalGetLLM = factory.getLLM;
  const originalGetResolved = factory.getResolvedLLMClientOptionsFromInstance;
  const usage = require("../dist/llm/usageTracking");
  const { llmLiveBroker } = require("../dist/platform/llm/live/LlmLiveBroker.js");
  const profile = resolveStructuredOutputProfile({ provider: "openai", model: "fixture-live", executionMode: "structured" });
  const primaryUsage = { input_tokens: 1000, output_tokens: 200, total_tokens: 1200, input_token_details: { cache_read: 100 }, output_token_details: { reasoning: 30 } };
  const repairUsage = { input_tokens: 300, output_tokens: 50, total_tokens: 350, input_token_details: { cache_read: 50 }, output_token_details: { reasoning: 5 } };
  let primaryContent = "not valid JSON";
  const resolved = options => ({
    provider: "openai", providerName: "fixture", model: "fixture-live", temperature: 0.2,
    apiKey: "fixture-key", baseURL: "https://models.invalid/v1", authMode: "bearer",
    maxTokens: options.maxTokens ?? 9000, budgetTrace: undefined, timeoutMs: undefined,
    concurrencyLimit: 0, requestIntervalMs: 0, reasoningEnabled: false, reasoningEffort: null,
    modelKwargs: undefined, includeRawResponse: false, requestProtocol: "openai_compatible",
    executionMode: "structured", structuredProfile: profile,
    structuredStrategy: options.structuredStrategy ?? "prompt_json", reasoningForcedOff: false,
    taskType: options.taskType, promptMeta: options.promptMeta,
  });
  const tracked = (content, tokenUsage) => usage.attachLLMUsageTracking({
    invoke: async () => ({ content, usage_metadata: tokenUsage }),
    batch: async () => [],
    stream: async function* () { yield { content, usage_metadata: tokenUsage }; },
  }, { provider: "openai", model: "fixture-live", requestProtocol: "openai_compatible", structuredMode: "prompt_json" });
  factory.resolveLLMClientOptions = async (_provider, options = {}) => resolved(options);
  factory.createLLMFromResolvedOptions = () => tracked(primaryContent, primaryUsage);
  let repairs = ['{"value":"fixed"}'];
  factory.getLLM = async () => tracked(repairs.shift() ?? '{}', repairUsage);
  factory.getResolvedLLMClientOptionsFromInstance = () => resolved({ structuredStrategy: "prompt_json" });
  try {
    const result = await structuredInvoke.invokeStructuredLlmDetailed({
      provider: "openai", model: "fixture-live", label: "structured.live.batch2.622", taskType: "planner",
      schema: z.object({ value: z.string() }), systemPrompt: "只返回 JSON。", userPrompt: "返回 value。",
      structuredStrategy: "prompt_json", maxRepairAttempts: 1, disableFallbackModel: true,
    });
    assert.deepEqual(result.data, { value: "fixed" });
    const snapshot = llmLiveBroker.getSnapshots({}).find(item => item.context.label === "structured.live.batch2.622");
    assert.ok(snapshot);
    assert.equal(snapshot.tokenUsage.promptTokens, 1300);
    assert.equal(snapshot.tokenUsage.completionTokens, 250);
    assert.equal(snapshot.tokenUsage.totalTokens, 1550);
    assert.equal(snapshot.tokenUsage.reasoningTokens, 35);
    assert.equal(snapshot.tokenUsage.inputCache.cacheHitTokens, 150);
    assert.equal(snapshot.tokenUsage.inputCache.cacheMissTokens, 1150);

    const runner = require("../dist/prompting/core/promptRunner");
    runner.setPromptRunnerLLMFactoryForTests(async () => tracked(primaryContent, primaryUsage));
    try {
      repairs = ['{"name":"都市","description":"异能成长","children":[]}'];
      const { genreTreePrompt: asset } = require("../dist/prompting/prompts/genre/genre.prompts");
      const handle = await runner.streamStructuredPrompt({ asset, promptInput: { prompt: "都市异能", forceJson: true }, options: { provider: "openai", model: "fixture-live" } });
      for await (const _chunk of handle.stream) {}
      const { meta } = await handle.complete;
      const live = llmLiveBroker.getSnapshots({}).find(item => item.context.label?.endsWith(asset.id + "@" + asset.version));
      assert.equal(meta.tokenUsage.totalTokens, 1550);
      assert.deepEqual(live.tokenUsage.inputCache, snapshot.tokenUsage.inputCache);
      assert.deepEqual(meta.tokenUsage.inputCache, live.tokenUsage.inputCache);
    } finally {
      runner.setPromptRunnerLLMFactoryForTests(null);
    }
    assert.deepEqual(result.tokenUsage.inputCache, snapshot.tokenUsage.inputCache);
    primaryContent = '{"value":"direct"}';
    const direct = await structuredInvoke.invokeStructuredLlmDetailed({
      provider: "openai", model: "fixture-live", label: "structured.live.batch2.622.direct", taskType: "planner",
      schema: z.object({ value: z.string() }), systemPrompt: "只返回 JSON。", userPrompt: "返回 value。",
      structuredStrategy: "prompt_json", maxRepairAttempts: 0, disableFallbackModel: true,
    });
    assert.deepEqual(direct.data, { value: "direct" });
    const directSnapshot = llmLiveBroker.getSnapshots({}).find(item => item.context.label === "structured.live.batch2.622.direct");
    assert.ok(directSnapshot);
    assert.equal(directSnapshot.tokenUsage.promptTokens, 1000);
    assert.equal(directSnapshot.tokenUsage.completionTokens, 200);

    assert.equal(directSnapshot.context.reasoningEnabled, false);
    assert.match(directSnapshot.context.promptText, /返回 value。/);
    primaryContent = '{}';
    const attempt = label => structuredInvoke.invokeStructuredLlmDetailed({
      provider: "openai", model: "fixture-live", label, taskType: "planner",
      schema: z.object({ value: z.string() }), systemPrompt: "只返回 JSON。", userPrompt: "返回 value。",
      structuredStrategy: "prompt_json", maxRepairAttempts: 2, disableFallbackModel: true, transportRetryCount: 0,
    });
    for (const success of [true, false]) {
      const label = "structured.live.two-repairs." + success;
      repairs = ['{}', success ? '{"value":"ok"}' : '{}'];
      if (success) assert.equal((await attempt(label)).tokenUsage.totalTokens, 1900);
      else await assert.rejects(attempt(label));
      const sessions = llmLiveBroker.getSnapshots({}).filter(item => item.context.label === label);
      assert.equal(sessions.length, 1);
      assert.equal(sessions[0].phase, success ? "completed" : "failed");
      const totals = sessions[0].tokenUsage;
      assert.equal(totals.totalTokens, 1900);
      assert.equal(totals.reasoningTokens, 40);
      assert.equal(totals.inputCache.cacheHitTokens, 200);
      assert.equal(totals.inputCache.cacheMissTokens, 1400);
    }
  } finally {
    factory.resolveLLMClientOptions = originalResolveOptions;
    factory.createLLMFromResolvedOptions = originalCreateLLM;
    factory.getLLM = originalGetLLM;
    factory.getResolvedLLMClientOptionsFromInstance = originalGetResolved;
  }
});

test("parseStructuredLlmRawContentDetailed unwraps singleton array wrappers for object schemas before repair", async () => {
  const result = await structuredInvoke.parseStructuredLlmRawContentDetailed({
    rawContent: JSON.stringify([{ value: "wrapped" }]),
    schema: z.object({
      value: z.string(),
    }),
    provider: "deepseek",
    model: "deepseek-chat",
    label: "structured.invoke.singleton.unwrap",
    maxRepairAttempts: 0,
    strategy: "prompt_json",
    profile: resolveStructuredOutputProfile({
      provider: "deepseek",
      model: "deepseek-chat",
      executionMode: "structured",
    }),
  });

  assert.deepEqual(result.data, { value: "wrapped" });
  assert.equal(result.repairUsed, false);
  assert.equal(result.repairAttempts, 0);
});

test("parseStructuredLlmRawContentDetailed preserves planner goal aliases after singleton unwrap", async () => {
  const result = await structuredInvoke.parseStructuredLlmRawContentDetailed({
    rawContent: JSON.stringify([{
      title: "第 3 章",
      goal: "接到鬼宅委托并决定前往现场",
      participants: ["林渊", "委托人"],
      reveals: ["城南旧宅出现异常阴气"],
      riskNotes: ["不要把委托写成背景复述"],
      hookTarget: "章末留下进宅前的危险预感",
      planRole: "progress",
      phaseLabel: "委托启动",
      mustAdvance: ["确认鬼宅地址"],
      mustPreserve: ["主角仍在摸索事务所运营"],
      scenes: [{
        title: "陌生来电",
        sceneGoal: "让委托人说出鬼宅地址",
        conflict: "电话断续且信息不完整",
        reveal: "旧宅里出现无法解释的脚步声",
        emotionBeat: "疑虑升高",
      }],
    }]),
    schema: plannerOutputSchema,
    provider: "deepseek",
    model: "deepseek-chat",
    label: "structured.invoke.planner.alias.unwrap",
    maxRepairAttempts: 0,
    strategy: "prompt_json",
    profile: resolveStructuredOutputProfile({
      provider: "deepseek",
      model: "deepseek-chat",
      executionMode: "structured",
    }),
  });
  const normalized = normalizePlannerOutput(result.data);

  assert.equal(normalized.objective, "接到鬼宅委托并决定前往现场");
  assert.equal(normalized.scenes[0].objective, "让委托人说出鬼宅地址");
  assert.equal(result.repairUsed, false);
});

test("parseStructuredLlmRawContentDetailed accepts markdown fenced JSON without invoking repair", async () => {
  const result = await structuredInvoke.parseStructuredLlmRawContentDetailed({
    rawContent: "```json\n{\"value\":\"fenced\"}\n```",
    schema: z.object({
      value: z.string(),
    }),
    provider: "deepseek",
    model: "deepseek-chat",
    label: "structured.invoke.fenced.json",
    maxRepairAttempts: 0,
    strategy: "prompt_json",
    profile: resolveStructuredOutputProfile({
      provider: "deepseek",
      model: "deepseek-chat",
      executionMode: "structured",
    }),
  });

  assert.deepEqual(result.data, { value: "fenced" });
  assert.equal(result.repairUsed, false);
  assert.equal(result.repairAttempts, 0);
});

test("parseStructuredLlmRawContentDetailed rejects empty model output without invoking JSON repair", async () => {
  const originalGetLLM = factory.getLLM;
  let repairInvoked = false;

  factory.getLLM = async () => {
    repairInvoked = true;
    throw new Error("repair should not run for an empty response");
  };

  try {
    await assert.rejects(async () => structuredInvoke.parseStructuredLlmRawContentDetailed({
      rawContent: "   ",
      schema: z.object({
        value: z.string(),
      }),
      provider: "deepseek",
      model: "deepseek-v4-flash",
      label: "structured.invoke.empty",
      maxRepairAttempts: 1,
      strategy: "json_object",
      profile: resolveStructuredOutputProfile({
        provider: "deepseek",
        model: "deepseek-v4-flash",
        executionMode: "structured",
      }),
    }), /STRUCTURED_OUTPUT:empty_response.*模型返回了空内容/i);
    assert.equal(repairInvoked, false);
  } finally {
    factory.getLLM = originalGetLLM;
  }
});

test("parseStructuredLlmRawContentDetailed preserves singleton arrays when schema expects a top-level array", async () => {
  const result = await structuredInvoke.parseStructuredLlmRawContentDetailed({
    rawContent: JSON.stringify([{ value: "wrapped" }]),
    schema: z.array(z.object({
      value: z.string(),
    })).length(1),
    provider: "deepseek",
    model: "deepseek-chat",
    label: "structured.invoke.singleton.array",
    maxRepairAttempts: 0,
    strategy: "prompt_json",
    profile: resolveStructuredOutputProfile({
      provider: "deepseek",
      model: "deepseek-chat",
      executionMode: "structured",
    }),
  });

  assert.deepEqual(result.data, [{ value: "wrapped" }]);
  assert.equal(result.repairUsed, false);
  assert.equal(result.repairAttempts, 0);
});

test("parseStructuredLlmRawContentDetailed does not collapse multi-item arrays for object schemas", async () => {
  await assert.rejects(async () => structuredInvoke.parseStructuredLlmRawContentDetailed({
    rawContent: JSON.stringify([{ value: "first" }, { value: "second" }]),
    schema: z.object({
      value: z.string(),
    }),
    provider: "deepseek",
    model: "deepseek-chat",
    label: "structured.invoke.multi-item.array",
    maxRepairAttempts: 0,
    strategy: "prompt_json",
    profile: resolveStructuredOutputProfile({
      provider: "deepseek",
      model: "deepseek-chat",
      executionMode: "structured",
    }),
  }), /STRUCTURED_OUTPUT:schema_mismatch/i);
});

test("parseStructuredLlmRawContentDetailed surfaces schema mismatch for missing required fields", async () => {
  await assert.rejects(async () => structuredInvoke.parseStructuredLlmRawContentDetailed({
    rawContent: JSON.stringify({ value: "present" }),
    schema: z.object({
      value: z.string(),
      requiredField: z.string(),
    }),
    provider: "deepseek",
    model: "deepseek-chat",
    label: "structured.invoke.missing.field",
    maxRepairAttempts: 0,
    strategy: "prompt_json",
    profile: resolveStructuredOutputProfile({
      provider: "deepseek",
      model: "deepseek-chat",
      executionMode: "structured",
    }),
  }), /STRUCTURED_OUTPUT:schema_mismatch/i);
});

test("parseStructuredLlmRawContentDetailed reports schema mismatch when AI repair still misses required fields", async () => {
  const originalGetLLM = factory.getLLM;

  factory.getLLM = async () => ({
    stream: async function* () {
      yield { content: "{\"value\":\"fixed\"}" };
    },
  });

  try {
    await assert.rejects(async () => structuredInvoke.parseStructuredLlmRawContentDetailed({
      rawContent: "not valid json",
      schema: z.object({
        value: z.string(),
        requiredField: z.string(),
      }),
      provider: "deepseek",
      model: "deepseek-chat",
      label: "structured.invoke.repair.schema-mismatch",
      maxRepairAttempts: 1,
      strategy: "prompt_json",
      profile: resolveStructuredOutputProfile({
        provider: "deepseek",
        model: "deepseek-chat",
        executionMode: "structured",
      }),
    }), /STRUCTURED_OUTPUT:schema_mismatch/i);
  } finally {
    factory.getLLM = originalGetLLM;
  }
});

test("JSON repair receives the target schema when the original output cannot be parsed", async () => {
  const originalGetLLM = factory.getLLM;
  let capturedMessages = [];

  factory.getLLM = async () => ({
    stream: async function* (messages) {
      capturedMessages = messages;
      yield { content: '{"value":"fixed","requiredField":"restored"}' };
    },
  });

  try {
    const result = await structuredInvoke.parseStructuredLlmRawContentDetailed({
      rawContent: '{"value":"broken"',
      schema: z.object({
        value: z.string(),
        requiredField: z.string(),
      }),
      provider: "deepseek",
      model: "deepseek-chat",
      label: "structured.invoke.repair.schema-contract",
      maxRepairAttempts: 1,
      strategy: "prompt_json",
      profile: resolveStructuredOutputProfile({
        provider: "deepseek",
        model: "deepseek-chat",
        executionMode: "structured",
      }),
    });

    const repairPrompt = capturedMessages.map((message) => String(message.content)).join("\n");
    assert.deepEqual(result.data, { value: "fixed", requiredField: "restored" });
    assert.match(repairPrompt, /目标 JSON Schema/);
    assert.match(repairPrompt, /requiredField/);
  } finally {
    factory.getLLM = originalGetLLM;
  }
});

test("summarizeStructuredOutputFailure tells users to retry or switch models for incomplete JSON", () => {
  const summary = structuredInvoke.summarizeStructuredOutputFailure({
    error: new Error("Unexpected end of JSON input"),
    fallbackAvailable: true,
  });

  assert.equal(summary.category, "incomplete_json");
  assert.equal(summary.failureCode, "STRUCTURED_OUTPUT_INCOMPLETE_JSON");
  assert.match(summary.summary, /截断|不完整/);
  assert.match(summary.summary, /重试/);
  assert.match(summary.summary, /更强模型|备用模型/);
});

test("invokeStructuredLlmDetailed degrades through unsupported and empty native JSON before using fallback models", async () => {
  const originalResolveOptions = factory.resolveLLMClientOptions;
  const originalCreateLLM = factory.createLLMFromResolvedOptions;
  const originalGetFallbackSettings = structuredFallbackSettings.getStructuredFallbackSettings;
  const calls = [];
  const providerDefaults = {
    openai: ["gpt-5-mini", "https://api.openai.com/v1"],
    gemini: ["gemini-2.5-flash", "https://generativelanguage.googleapis.com/v1beta/openai"],
    glm: ["glm-4.5-air", "https://open.bigmodel.cn/api/paas/v4"],
    qwen: ["qwen3.6-plus", "https://dashscope.aliyuncs.com/compatible-mode/v1"],
    kimi: ["kimi-k2.5", "https://api.moonshot.cn/v1"],
    grok: ["grok-4", "https://api.x.ai/v1"],
    deepseek: ["deepseek-v4-flash", "https://api.deepseek.com/v1"],
  };

  factory.resolveLLMClientOptions = async (provider, options = {}) => {
    const resolvedProvider = provider ?? "openai";
    const [defaultModel, defaultBaseURL] = providerDefaults[resolvedProvider]
      ?? ["custom-model", "https://proxy.example.com/v1"];
    const resolvedModel = options.model ?? defaultModel;
    const baseURL = options.baseURL ?? defaultBaseURL;
    const structuredProfile = options.executionMode === "structured"
      ? resolveStructuredOutputProfile({
        provider: resolvedProvider,
        model: resolvedModel,
        baseURL,
        executionMode: "structured",
      })
      : null;
    return {
      provider: resolvedProvider,
      providerName: resolvedProvider,
      model: resolvedModel,
      temperature: options.temperature ?? 0.3,
      apiKey: "test-key",
      baseURL,
      maxTokens: options.maxTokens,
      reasoningEnabled: !(structuredProfile?.requiresNonThinkingForStructured),
      modelKwargs: undefined,
      includeRawResponse: false,
      executionMode: options.executionMode ?? "plain",
      structuredProfile,
      structuredStrategy: options.structuredStrategy ?? null,
      reasoningForcedOff: Boolean(structuredProfile?.requiresNonThinkingForStructured),
      taskType: options.taskType,
      promptMeta: options.promptMeta,
    };
  };
  factory.createLLMFromResolvedOptions = (resolved) => ({
    stream: async function* () {
      calls.push({
        provider: resolved.provider,
        strategy: resolved.structuredStrategy,
      });
      if (resolved.provider === "openai" && resolved.structuredStrategy === "json_schema") {
        throw new Error("response_format is not supported");
      }
      if (resolved.structuredStrategy !== "prompt_json") {
        return;
      }
      yield { content: "{\"value\":\"primary-prompt-json\"}" };
    },
  });
  structuredFallbackSettings.getStructuredFallbackSettings = async () => ({
    enabled: true,
    provider: "deepseek",
    model: "deepseek-chat",
    temperature: 0.2,
    maxTokens: null,
    retryCount: 0,
  });

  try {
    const result = await structuredInvoke.invokeStructuredLlmDetailed({
      provider: "openai",
      model: "gpt-4o-mini",
      label: "structured.invoke.compat.primary",
      taskType: "planner",
      schema: z.object({
        value: z.string(),
      }),
      systemPrompt: "只返回 JSON。",
      userPrompt: "给我一个 value。",
      disableFallbackModel: false,
    });

    assert.deepEqual(result.data, { value: "primary-prompt-json" });
    assert.equal(result.diagnostics.fallbackUsed, false);
    assert.deepEqual(calls, [
      { provider: "openai", strategy: "json_schema" },
      { provider: "openai", strategy: "json_object" },
      { provider: "openai", strategy: "tool_calling" },
      { provider: "openai", strategy: "prompt_json" },
    ]);

    const nativeJsonProviders = [
      ["gemini", "gemini-2.5-flash", ["json_schema", "json_object", "tool_calling", "prompt_json"]],
      ["glm", "glm-4.5-air", ["json_object", "tool_calling", "prompt_json"]],
      ["qwen", "qwen3.6-plus", ["json_object", "tool_calling", "prompt_json"]],
      ["kimi", "kimi-k2.5", ["json_object", "tool_calling", "prompt_json"]],
      ["grok", "grok-4", ["json_object", "tool_calling", "prompt_json"]],
      ["deepseek", "deepseek-v4-flash", ["json_object", "tool_calling", "prompt_json"]],
    ];
    for (const [provider, model, expectedStrategies] of nativeJsonProviders) {
      calls.length = 0;
      const providerResult = await structuredInvoke.invokeStructuredLlmDetailed({
        provider,
        model,
        label: `structured.invoke.compat.${provider}-empty-json`,
        taskType: "planner",
        schema: z.object({
          value: z.string(),
        }),
        systemPrompt: "只返回 JSON。",
        userPrompt: "给我一个 value。",
      });

      assert.deepEqual(providerResult.data, { value: "primary-prompt-json" }, provider);
      assert.deepEqual(
        calls,
        expectedStrategies.map((strategy) => ({ provider, strategy })),
        provider,
      );
    }
  } finally {
    factory.resolveLLMClientOptions = originalResolveOptions;
    factory.createLLMFromResolvedOptions = originalCreateLLM;
    structuredFallbackSettings.getStructuredFallbackSettings = originalGetFallbackSettings;
  }
});

test("invokeStructuredLlmDetailed switches to the configured fallback model after primary transport failure", async () => {
  const originalResolveOptions = factory.resolveLLMClientOptions;
  const originalCreateLLM = factory.createLLMFromResolvedOptions;
  const originalGetFallbackSettings = structuredFallbackSettings.getStructuredFallbackSettings;
  const calls = [];
  let failureStage;

  factory.resolveLLMClientOptions = async (provider, options = {}) => {
    if (provider === "deepseek" && failureStage === "resolve") throw new Error("missing backup URL");
    const resolvedProvider = provider ?? "openai";
    const resolvedModel = options.model ?? (resolvedProvider === "deepseek" ? "deepseek-chat" : "gpt-4o-mini");
    const baseURL = options.baseURL ?? (resolvedProvider === "deepseek"
      ? "https://api.deepseek.com/v1"
      : "https://api.openai.com/v1");
    const structuredProfile = options.executionMode === "structured"
      ? resolveStructuredOutputProfile({
        provider: resolvedProvider,
        model: resolvedModel,
        baseURL,
        executionMode: "structured",
      })
      : null;
    return {
      provider: resolvedProvider,
      providerName: resolvedProvider,
      model: resolvedModel,
      temperature: options.temperature ?? 0.3,
      apiKey: "test-key",
      baseURL,
      maxTokens: options.maxTokens,
      reasoningEnabled: !(structuredProfile?.requiresNonThinkingForStructured),
      modelKwargs: undefined,
      includeRawResponse: false,
      executionMode: options.executionMode ?? "plain",
      structuredProfile,
      structuredStrategy: options.structuredStrategy ?? null,
      reasoningForcedOff: Boolean(structuredProfile?.requiresNonThinkingForStructured),
      taskType: options.taskType,
      promptMeta: options.promptMeta,
    };
  };
  factory.createLLMFromResolvedOptions = (resolved) => ({
    stream: async function* () {
      calls.push({
        provider: resolved.provider,
        strategy: resolved.structuredStrategy,
      });
      if (resolved.provider === "openai") {
        throw Object.assign(new Error("401 primary structured output failed"), { status: 401 });
      }
      if (failureStage === "invoke") throw new Error("backup offline");
      yield { content: "{\"value\":\"fallback-ok\"}" };
    },
  });
  structuredFallbackSettings.getStructuredFallbackSettings = async () => ({
    enabled: true,
    provider: "deepseek",
    model: "deepseek-chat",
    temperature: 0.2,
    maxTokens: null,
    retryCount: 0,
  });

  try {
    const invoke = () => structuredInvoke.invokeStructuredLlmDetailed({
      provider: "openai",
      model: "gpt-4o-mini",
      label: "structured.invoke.compat.fallback",
      taskType: "planner",
      schema: z.object({
        value: z.string(),
      }),
      systemPrompt: "只返回 JSON。",
      userPrompt: "给我一个 value。",
      disableFallbackModel: false,
    });

    const result = await invoke();
    assert.deepEqual(result.data, { value: "fallback-ok" });
    assert.equal(result.diagnostics.fallbackUsed, true);
    assert.deepEqual(calls, [
      { provider: "openai", strategy: "json_schema" },
      { provider: "deepseek", strategy: "json_object" },
    ]);
    for (failureStage of ["resolve", "invoke"]) {
      await assert.rejects(invoke(), error => {
        assert.equal(error.category, "transport_error");
        assert.equal(error.diagnostics.fallback_error.stage, failureStage);
        const { summary } = structuredInvoke.summarizeStructuredOutputFailure({ error });
        assert.match(summary, /401/);
        assert.match(summary, failureStage === "resolve" ? /missing backup URL/ : /backup offline/);
        return true;
      });
    }
  } finally {
    factory.resolveLLMClientOptions = originalResolveOptions;
    factory.createLLMFromResolvedOptions = originalCreateLLM;
    structuredFallbackSettings.getStructuredFallbackSettings = originalGetFallbackSettings;
  }
});

test("invokeStructuredLlmDetailed can disable repair replay on the fallback model", async () => {
  const originalResolveOptions = factory.resolveLLMClientOptions;
  const originalCreateLLM = factory.createLLMFromResolvedOptions;
  const originalGetFallbackSettings = structuredFallbackSettings.getStructuredFallbackSettings;
  const calls = [];

  factory.resolveLLMClientOptions = async (provider, options = {}) => {
    const resolvedProvider = provider ?? "openai";
    const resolvedModel = options.model ?? (resolvedProvider === "deepseek" ? "deepseek-chat" : "gpt-4o-mini");
    const baseURL = options.baseURL ?? (resolvedProvider === "deepseek"
      ? "https://api.deepseek.com/v1"
      : "https://api.openai.com/v1");
    const structuredProfile = options.executionMode === "structured"
      ? resolveStructuredOutputProfile({provider: resolvedProvider, model: resolvedModel, baseURL, executionMode: "structured"})
      : null;
    return {
      provider: resolvedProvider,
      providerName: resolvedProvider,
      model: resolvedModel,
      temperature: options.temperature ?? 0.3,
      apiKey: "test-key",
      baseURL,
      maxTokens: options.maxTokens,
      reasoningEnabled: !(structuredProfile?.requiresNonThinkingForStructured),
      modelKwargs: undefined,
      includeRawResponse: false,
      executionMode: options.executionMode ?? "plain",
      structuredProfile,
      structuredStrategy: options.structuredStrategy ?? null,
      reasoningForcedOff: Boolean(structuredProfile?.requiresNonThinkingForStructured),
      taskType: options.taskType,
      promptMeta: options.promptMeta,
    };
  };
  factory.createLLMFromResolvedOptions = (resolved) => ({
    stream: async function* () {
      calls.push({provider: resolved.provider, strategy: resolved.structuredStrategy});
      if (resolved.provider === "openai") throw new Error("primary structured output failed");
      yield {content: "malformed fallback JSON"};
    },
  });
  structuredFallbackSettings.getStructuredFallbackSettings = async () => ({
    enabled: true,
    provider: "deepseek",
    model: "deepseek-chat",
    temperature: 0.2,
    maxTokens: null,
    retryCount: 0,
  });

  try {
    await assert.rejects(() => structuredInvoke.invokeStructuredLlmDetailed({
      provider: "openai",
      model: "gpt-4o-mini",
      label: "structured.invoke.fallback.repair-budget",
      taskType: "planner",
      schema: z.object({value: z.string()}),
      systemPrompt: "只返回 JSON。",
      userPrompt: "给我一个 value。",
      maxRepairAttempts: 1,
      fallbackMaxRepairAttempts: 0,
    }), /STRUCTURED_OUTPUT/);
    assert.deepEqual(calls, [
      {provider: "openai", strategy: "json_schema"},
      {provider: "deepseek", strategy: "json_object"},
      {provider: "deepseek", strategy: "tool_calling"},
      {provider: "deepseek", strategy: "prompt_json"},
    ]);
  } finally {
    factory.resolveLLMClientOptions = originalResolveOptions;
    factory.createLLMFromResolvedOptions = originalCreateLLM;
    structuredFallbackSettings.getStructuredFallbackSettings = originalGetFallbackSettings;
  }
});

test("invokeStructuredLlmDetailed retries transport failures using the configured retry count", async () => {
  const originalResolveOptions = factory.resolveLLMClientOptions;
  const originalCreateLLM = factory.createLLMFromResolvedOptions;
  const originalGetFallbackSettings = structuredFallbackSettings.getStructuredFallbackSettings;
  const calls = [];

  factory.resolveLLMClientOptions = async (provider, options = {}) => {
    const resolvedProvider = provider ?? "openai";
    const resolvedModel = options.model ?? "gpt-4o-mini";
    const baseURL = options.baseURL ?? "https://api.openai.com/v1";
    const structuredProfile = options.executionMode === "structured"
      ? resolveStructuredOutputProfile({
        provider: resolvedProvider,
        model: resolvedModel,
        baseURL,
        executionMode: "structured",
      })
      : null;
    return {
      provider: resolvedProvider,
      providerName: resolvedProvider,
      model: resolvedModel,
      temperature: options.temperature ?? 0.3,
      apiKey: "test-key",
      baseURL,
      maxTokens: options.maxTokens,
      reasoningEnabled: !(structuredProfile?.requiresNonThinkingForStructured),
      modelKwargs: undefined,
      includeRawResponse: false,
      executionMode: options.executionMode ?? "plain",
      structuredProfile,
      structuredStrategy: options.structuredStrategy ?? null,
      reasoningForcedOff: Boolean(structuredProfile?.requiresNonThinkingForStructured),
      taskType: options.taskType,
      promptMeta: options.promptMeta,
    };
  };
  factory.createLLMFromResolvedOptions = (resolved) => ({
    stream: async function* () {
      calls.push({
        provider: resolved.provider,
        strategy: resolved.structuredStrategy,
      });
      if (calls.length === 1) {
        throw new Error("Our servers are currently overloaded. Please try again later.");
      }
      yield { content: "{\"value\":\"retried-ok\"}" };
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

  try {
    const result = await structuredInvoke.invokeStructuredLlmDetailed({
      provider: "openai",
      model: "gpt-4o-mini",
      label: "structured.invoke.compat.transport-retry",
      taskType: "planner",
      schema: z.object({
        value: z.string(),
      }),
      systemPrompt: "只返回 JSON。",
      userPrompt: "给我一个 value。",
    });

    assert.deepEqual(result.data, { value: "retried-ok" });
    assert.equal(result.diagnostics.fallbackUsed, false);
    assert.deepEqual(calls, [
      { provider: "openai", strategy: "json_schema" },
      { provider: "openai", strategy: "json_schema" },
    ]);
  } finally {
    factory.resolveLLMClientOptions = originalResolveOptions;
    factory.createLLMFromResolvedOptions = originalCreateLLM;
    structuredFallbackSettings.getStructuredFallbackSettings = originalGetFallbackSettings;
  }
});

test("invokeStructuredLlmDetailed preserves explicit Anthropic protocol through repair calls", async () => {
  const originalResolveOptions = factory.resolveLLMClientOptions;
  const originalCreateLLM = factory.createLLMFromResolvedOptions;
  const originalGetLLM = factory.getLLM;
  const resolveCalls = [];
  let repairRequestProtocol = null;

  factory.resolveLLMClientOptions = async (provider, options = {}) => {
    resolveCalls.push({
      provider,
      requestProtocol: options.requestProtocol,
      structuredStrategy: options.structuredStrategy,
      executionMode: options.executionMode,
    });
    const resolvedProvider = provider ?? "openai";
    const resolvedModel = options.model ?? "claude-sonnet-4-5";
    const requestProtocol = options.requestProtocol === "anthropic" ? "anthropic" : "openai_compatible";
    const structuredProfile = options.executionMode === "structured"
      ? resolveStructuredOutputProfile({
        provider: resolvedProvider,
        model: resolvedModel,
        requestProtocol,
        executionMode: "structured",
      })
      : null;
    return {
      provider: resolvedProvider,
      providerName: resolvedProvider,
      model: resolvedModel,
      temperature: options.temperature ?? 0.3,
      apiKey: "test-key",
      baseURL: options.baseURL ?? "https://api.anthropic.com",
      maxTokens: options.maxTokens,
      requestProtocol,
      reasoningEnabled: true,
      modelKwargs: undefined,
      includeRawResponse: false,
      executionMode: options.executionMode ?? "plain",
      structuredProfile,
      structuredStrategy: options.structuredStrategy ?? null,
      reasoningForcedOff: false,
      taskType: options.taskType,
      promptMeta: options.promptMeta,
    };
  };
  factory.createLLMFromResolvedOptions = () => ({
    stream: async function* () {
      yield { content: "not-json" };
    },
  });
  factory.getLLM = async (_provider, options = {}) => {
    repairRequestProtocol = options.requestProtocol ?? null;
    return {
      stream: async function* () {
        yield { content: "{\"value\":\"fixed\"}" };
      },
    };
  };

  try {
    const result = await structuredInvoke.invokeStructuredLlmDetailed({
      provider: "openai",
      model: "claude-sonnet-4-5",
      requestProtocol: "anthropic",
      label: "structured.invoke.anthropic.repair",
      taskType: "planner",
      schema: z.object({
        value: z.string(),
      }),
      systemPrompt: "只返回 JSON。",
      userPrompt: "给我一个 value。",
      disableFallbackModel: true,
    });

    assert.deepEqual(result.data, { value: "fixed" });
    assert.equal(resolveCalls[0].requestProtocol, "anthropic");
    assert.equal(resolveCalls[1].requestProtocol, "anthropic");
    assert.deepEqual(resolveCalls.map((call) => call.structuredStrategy), [undefined, "prompt_json"]);
    assert.equal(repairRequestProtocol, "anthropic");
  } finally {
    factory.resolveLLMClientOptions = originalResolveOptions;
    factory.createLLMFromResolvedOptions = originalCreateLLM;
    factory.getLLM = originalGetLLM;
  }
});

test("parseStructuredLlmRawContentDetailed ignores generated string length limits while preserving trim normalization", async () => {
  const result = await structuredInvoke.parseStructuredLlmRawContentDetailed({
    rawContent: JSON.stringify({
      summary: "  short  ",
      hook: "toolongvalue",
      code: "  abcd  ",
    }),
    schema: z.object({
      summary: z.string().trim().min(10),
      hook: z.string().max(5),
      code: z.string().trim().length(3),
    }),
    provider: "deepseek",
    model: "deepseek-chat",
    label: "structured.invoke.length.relaxed",
    maxRepairAttempts: 0,
    strategy: "prompt_json",
    profile: resolveStructuredOutputProfile({
      provider: "deepseek",
      model: "deepseek-chat",
      executionMode: "structured",
    }),
  });

  assert.deepEqual(result.data, {
    summary: "short",
    hook: "toolongvalue",
    code: "abcd",
  });
  assert.equal(result.repairUsed, false);
  assert.equal(result.repairAttempts, 0);
});

test("parseStructuredLlmRawContentDetailed trims oversized arrays to exact schema length without invoking repair", async () => {
  const result = await structuredInvoke.parseStructuredLlmRawContentDetailed({
    rawContent: JSON.stringify({
      chapters: [
        { title: "a" },
        { title: "b" },
        { title: "c" },
      ],
    }),
    schema: z.object({
      chapters: z.array(z.object({
        title: z.string(),
      })).length(2),
    }),
    provider: "deepseek",
    model: "deepseek-chat",
    label: "structured.invoke.array.trim",
    maxRepairAttempts: 0,
    strategy: "prompt_json",
    profile: resolveStructuredOutputProfile({
      provider: "deepseek",
      model: "deepseek-chat",
      executionMode: "structured",
    }),
  });

  assert.deepEqual(result.data, {
    chapters: [
      { title: "a" },
      { title: "b" },
    ],
  });
  assert.equal(result.repairUsed, false);
  assert.equal(result.repairAttempts, 0);
});

test("parseStructuredLlmRawContentDetailed does not invent missing array items when output is undersized", async () => {
  await assert.rejects(() => structuredInvoke.parseStructuredLlmRawContentDetailed({
    rawContent: JSON.stringify({
      chapters: [
        { title: "a" },
      ],
    }),
    schema: z.object({
      chapters: z.array(z.object({
        title: z.string(),
      })).length(2),
    }),
    provider: "deepseek",
    model: "deepseek-chat",
    label: "structured.invoke.array.undersized",
    maxRepairAttempts: 0,
    strategy: "prompt_json",
    profile: resolveStructuredOutputProfile({
      provider: "deepseek",
      model: "deepseek-chat",
      executionMode: "structured",
    }),
  }), /STRUCTURED_OUTPUT:schema_mismatch/i);
});

test("buildStructuredResponseFormat keeps string length limits in json schema sent to the model", () => {
  const responseFormat = buildStructuredResponseFormat({
    strategy: "json_schema",
    schema: z.object({
      summary: z.string().trim().min(10).max(50),
      items: z.array(z.object({
        code: z.string().length(3),
      })).max(4),
    }),
    label: "structured.invoke.length.schema",
  });

  const serializedSchema = JSON.stringify(responseFormat?.json_schema?.schema ?? {});

  assert.equal(serializedSchema.includes("minLength"), true);
  assert.equal(serializedSchema.includes("maxLength"), true);
  assert.equal(serializedSchema.includes("maxItems"), true);
});

test("provider-level reasoningEffort stays aligned between production preflight and structured invocation (P1-02)", async (t) => {
  const { createKernelPromptPreparer } = require("../dist/app/director/productionKernel/prompts/preflight.js");
  const { patchInput } = require("./production/prompts/nativeFixture.cjs");
  const { buildKernelPatchPromptRequest } = require("../dist/modules/production/index.js");
  const provider = "custom_p1_02_effort";
  const model = "gpt-5-mini";
  const originalCreateLLM = factory.createLLMFromResolvedOptions;
  const originalGetFallback = structuredFallbackSettings.getStructuredFallbackSettings;
  const { prisma } = require("../dist/db/prisma.js");
  const originalFindUniqueRoute = prisma.modelRouteConfig.findUnique;
  factory.setProviderSecretCache(provider, {
    key: "test-key",
    model,
    baseURL: "https://custom.invalid/v1",
    authMode: "bearer",
    requestProtocol: "openai_compatible",
    reasoningEnabled: true,
    reasoningEffort: "high",
  });
  prisma.modelRouteConfig.findUnique = async () => null;
  structuredFallbackSettings.getStructuredFallbackSettings = async () => ({
    enabled: false,
    provider: "deepseek",
    model: "deepseek-chat",
    temperature: 0.2,
    maxTokens: null,
    retryCount: 0,
    requestProtocol: "auto",
    structuredResponseFormat: "auto",
    reasoningEffort: null,
  });
  let observedStructuredResolved = null;
  factory.createLLMFromResolvedOptions = (resolved) => {
    observedStructuredResolved = resolved;
    const assertConfiguration = require("../dist/platform/llm/execution").assertLlmExecutionConfiguration;
    assertConfiguration(resolved);
    return {
      stream: async function* () {
        yield { content: JSON.stringify({ revisedContent: "修后正文", summary: "ok" }) };
      },
    };
  };
  t.after(() => {
    factory.setProviderSecretCache(provider, null);
    factory.createLLMFromResolvedOptions = originalCreateLLM;
    structuredFallbackSettings.getStructuredFallbackSettings = originalGetFallback;
    prisma.modelRouteConfig.findUnique = originalFindUniqueRoute;
  });

  const request = buildKernelPatchPromptRequest(patchInput());
  request.options = { provider, model, maxTokens: 4096 };
  const preparer = createKernelPromptPreparer({
    contextWindowFor: async () => 128000,
    readFallback: structuredFallbackSettings.getStructuredFallbackSettings,
  });
  const prepared = await preparer.prepare(request);
  await prepared.execute(async () => {
    const result = await structuredInvoke.invokeStructuredLlmDetailed({
      provider,
      model,
      maxTokens: 4096,
      taskType: request.asset.taskType,
      label: `${request.asset.id}@${request.asset.version}`,
      schema: z.object({ revisedContent: z.string(), summary: z.string() }),
      systemPrompt: "只返回 JSON。",
      userPrompt: "修文。",
      maxRepairAttempts: 0,
      transportRetryCount: 0,
    });
    assert.equal(result.data.revisedContent, "修后正文");
  });
  assert.ok(observedStructuredResolved);
  assert.equal(observedStructuredResolved.reasoningEnabled, false);
});

test("aborting during structured fallback preserves cancellation instead of wrapping primary failure (P2-04)", async (t) => {
  const originalResolveOptions = factory.resolveLLMClientOptions;
  const originalCreateLLM = factory.createLLMFromResolvedOptions;
  const originalGetFallbackSettings = structuredFallbackSettings.getStructuredFallbackSettings;
  const controller = new AbortController();

  factory.resolveLLMClientOptions = async (provider, options = {}) => ({
    provider: provider ?? "openai",
    providerName: provider ?? "openai",
    model: options.model ?? "gpt-4o-mini",
    temperature: options.temperature ?? 0.3,
    apiKey: "test-key",
    baseURL: "https://models.invalid/v1",
    authMode: "bearer",
    maxTokens: options.maxTokens ?? 4096,
    reasoningEnabled: false,
    reasoningEffort: options.reasoningEffort ?? null,
    modelKwargs: undefined,
    includeRawResponse: false,
    requestProtocol: "openai_compatible",
    executionMode: options.executionMode ?? "plain",
    structuredProfile: options.executionMode === "structured"
      ? resolveStructuredOutputProfile({ provider: provider ?? "openai", model: options.model ?? "gpt-4o-mini", executionMode: "structured" })
      : null,
    structuredStrategy: options.structuredStrategy ?? null,
    reasoningForcedOff: false,
    taskType: options.taskType,
  });
  factory.createLLMFromResolvedOptions = (resolved) => ({
    stream: async function* () {
      if (resolved.provider === "openai") {
        throw new Error("primary upstream 502");
      }
      controller.abort(new Error("user cancelled fallback"));
      const abortError = new Error("This operation was aborted");
      abortError.name = "AbortError";
      throw abortError;
    },
  });
  structuredFallbackSettings.getStructuredFallbackSettings = async () => ({
    enabled: true,
    provider: "deepseek",
    model: "deepseek-chat",
    temperature: 0.2,
    maxTokens: null,
    retryCount: 0,
    requestProtocol: "auto",
    structuredResponseFormat: "auto",
    reasoningEffort: null,
  });
  t.after(() => {
    factory.resolveLLMClientOptions = originalResolveOptions;
    factory.createLLMFromResolvedOptions = originalCreateLLM;
    structuredFallbackSettings.getStructuredFallbackSettings = originalGetFallbackSettings;
  });

  await assert.rejects(
    () => structuredInvoke.invokeStructuredLlmDetailed({
      provider: "openai",
      model: "gpt-4o-mini",
      label: "structured.fallback.cancel.p2_04",
      taskType: "planner",
      schema: z.object({ value: z.string() }),
      systemPrompt: "只返回 JSON。",
      userPrompt: "返回 value。",
      signal: controller.signal,
      transportRetryCount: 0,
      maxRepairAttempts: 0,
    }),
    (error) => {
      assert.equal(controller.signal.aborted, true);
      assert.equal(error?.diagnostics?.response?.failureReason, "cancelled");
      assert.equal(error?.diagnostics?.target?.provider, "deepseek");
      assert.equal(error?.diagnostics?.fallback_error, undefined);
      return true;
    },
  );
});
