require("./fixtures/compatibilitySettings.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { z } = require("zod");

const { prisma } = require("../dist/db/prisma.js");
const factory = require("../dist/llm/factory.js");
const structuredFallbackSettings = require("../dist/llm/structuredFallbackSettings.js");
const { resolveStructuredOutputProfile } = require("../dist/llm/structuredOutput.js");
const structuredInvoke = require("../dist/llm/structuredInvoke.js");
const { attachLLMUsageTracking } = require("../dist/llm/usageTracking.js");
const { summarizeUsage } = require("../dist/platform/llm/usage/index.js");
const { LlmLiveBroker, llmLiveBroker } = require("../dist/platform/llm/live/LlmLiveBroker.js");
const {
  isLlmLiveFactoryObservationEnabled,
  setLlmLiveFactoryObservationEnabledForTests,
  setLlmLiveLimitsForTests,
} = require("../dist/platform/llm/live/liveConfig.js");
const {
  runWithActiveLlmLiveSession,
  runWithLlmLiveAttemptKind,
} = require("../dist/platform/llm/live/liveContext.js");
const promptRunner = require("../dist/prompting/core/promptRunner.js");

function makeTrackedLlm({ provider, model, streamFn, invokeFn }) {
  return attachLLMUsageTracking(
    {
      invoke: invokeFn ?? (async () => ({ content: "{}" })),
      batch: async () => [],
      stream: streamFn,
    },
    { provider, model, requestProtocol: "openai_compatible", structuredMode: "prompt_json" },
  );
}

test("#627: factory observation switch defaults to false", () => {
  const prev = process.env.AI_NOVEL_LLM_LIVE_FACTORY_OBSERVE;
  delete process.env.AI_NOVEL_LLM_LIVE_FACTORY_OBSERVE;
  setLlmLiveFactoryObservationEnabledForTests(undefined);
  try {
    assert.equal(isLlmLiveFactoryObservationEnabled(), false);
  } finally {
    if (prev !== undefined) process.env.AI_NOVEL_LLM_LIVE_FACTORY_OBSERVE = prev;
  }
});

test("#627: factory observation binds resolved target and records main/repair/fallback/semantic-retry attempts matching LlmInvocationUsageRecord", async (t) => {
  const savedRecords = [];
  const origCreate = prisma.llmInvocationUsageRecord.create;
  const origUpdateMany = prisma.llmInvocationUsageRecord.updateMany;
  prisma.llmInvocationUsageRecord.create = async ({ data }) => {
    savedRecords.push(data);
    return data;
  };
  prisma.llmInvocationUsageRecord.updateMany = async () => ({ count: 1 });
  const origResolve = factory.resolveLLMClientOptions;
  const origCreateLLM = factory.createLLMFromResolvedOptions;
  const origGetLLM = factory.getLLM;
  const origGetFallback = structuredFallbackSettings.getStructuredFallbackSettings;

  setLlmLiveFactoryObservationEnabledForTests(true);
  t.after(() => {
    setLlmLiveFactoryObservationEnabledForTests(undefined);
    prisma.llmInvocationUsageRecord.create = origCreate;
    prisma.llmInvocationUsageRecord.updateMany = origUpdateMany;
    factory.resolveLLMClientOptions = origResolve;
    factory.createLLMFromResolvedOptions = origCreateLLM;
    factory.getLLM = origGetLLM;
    structuredFallbackSettings.getStructuredFallbackSettings = origGetFallback;
    promptRunner.setPromptRunnerStructuredInvokerForTests(undefined);
  });

  const makeResolved = (provider, model, options = {}) => ({
    provider,
    providerName: provider,
    model,
    temperature: options.temperature ?? 0.2,
    apiKey: "fixture-key",
    baseURL: "https://fixture.invalid/v1",
    authMode: "bearer",
    maxTokens: options.maxTokens ?? 4096,
    concurrencyLimit: 0,
    requestIntervalMs: 0,
    reasoningEnabled: true,
    reasoningEffort: null,
    includeRawResponse: false,
    requestProtocol: "openai_compatible",
    executionMode: options.executionMode ?? "structured",
    structuredProfile: resolveStructuredOutputProfile({ provider, model, executionMode: "structured" }),
    structuredStrategy: options.structuredStrategy ?? "prompt_json",
    reasoningForcedOff: false,
    taskType: options.taskType,
    promptMeta: options.promptMeta,
  });

  let mainCall = 0;
  factory.resolveLLMClientOptions = async (provider, options = {}) => makeResolved(provider ?? "openai", options.model ?? "gpt-test", options);
  factory.createLLMFromResolvedOptions = (resolved) => {
    // Call real target binding helper behavior via active context
    const { getActiveLlmLiveContext } = require("../dist/platform/llm/live/liveContext.js");
    getActiveLlmLiveContext()?.session.bindTarget({
      provider: resolved.provider,
      model: resolved.model,
      reasoningEnabled: resolved.reasoningEnabled,
    });
    return makeTrackedLlm({
      provider: resolved.provider,
      model: resolved.model,
      streamFn: async function* () {
        mainCall += 1;
        if (mainCall === 1) {
          yield {
            content: "not-json",
            usage_metadata: { input_tokens: 100, output_tokens: 20, total_tokens: 120, input_token_details: { cache_read: 10 } },
          };
          return;
        }
        yield {
          content: JSON.stringify({ name: "semantic-ok", description: "d", children: [] }),
          usage_metadata: { input_tokens: 80, output_tokens: 15, total_tokens: 95, input_token_details: { cache_read: 5 } },
        };
      },
    });
  };
  factory.getLLM = async (provider, options = {}) => {
    const resolved = makeResolved(provider ?? "openai", options.model ?? "gpt-test", options);
    return makeTrackedLlm({
      provider: resolved.provider,
      model: resolved.model,
      streamFn: async function* () {
        yield {
          content: JSON.stringify({ name: "needs-semantic-retry", description: "d", children: [] }),
          usage_metadata: { input_tokens: 50, output_tokens: 10, total_tokens: 60, input_token_details: { cache_read: 0 } },
        };
      },
    });
  };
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

  const { genreTreePrompt } = require("../dist/prompting/prompts/genre/genre.prompts.js");
  const asset = {
    ...genreTreePrompt,
    repairPolicy: { maxAttempts: 1 },
    semanticRetryPolicy: { maxAttempts: 1 },
    postValidate: (output) => {
      if (output.name === "needs-semantic-retry") {
        throw new Error("业务校验触发语义重试");
      }
      return output;
    },
  };

  const result = await promptRunner.runStructuredPrompt({
    asset,
    promptInput: { prompt: "测试工厂自动观测提示词", forceJson: true },
    options: { taskId: "task-627-unified", provider: "openai", model: "gpt-test" },
  });
  assert.equal(result.output.name, "semantic-ok");

  const snapshots = llmLiveBroker.getSnapshots({ taskId: "task-627-unified" });
  assert.equal(snapshots.length, 1, "main + repair + semantic-retry must merge into ONE logical session");
  const snap = snapshots[0];
  assert.equal(snap.phase, "completed");
  assert.equal(snap.context.provider, "openai");
  assert.equal(snap.context.model, "gpt-test");
  assert.equal(snap.context.reasoningEnabled, true);
  assert.match(snap.context.promptText, /测试工厂自动观测提示词/);
  assert.equal(snap.attempts.length, 3);
  assert.deepEqual(snap.attempts.map((a) => a.kind), ["main", "repair", "semantic-retry"]);

  const expectedSum = summarizeUsage(snap.attempts.map((a) => a.tokenUsage));
  assert.equal(snap.tokenUsage.promptTokens, expectedSum.promptTokens);
  assert.equal(snap.tokenUsage.completionTokens, expectedSum.completionTokens);
  assert.equal(snap.tokenUsage.totalTokens, expectedSum.totalTokens);
  assert.equal(snap.tokenUsage.promptTokens, 230);
  assert.equal(snap.tokenUsage.completionTokens, 45);
  assert.equal(snap.tokenUsage.totalTokens, 275);

  // Reconcile 1:1 with persisted LlmInvocationUsageRecord by id (invocationId)
  const recordById = new Map(savedRecords.map((r) => [r.id ?? r.invocationId, r]));
  for (const attempt of snap.attempts) {
    assert.ok(recordById.has(attempt.invocationId), `missing DB record for ${attempt.invocationId}`);
    assert.equal(recordById.get(attempt.invocationId).totalTokens, attempt.tokenUsage.totalTokens);
  }
});

test("#628: reasoning, promptText, and attempts enforce configurable limits while preserving true totalReasoningChars", (t) => {
  setLlmLiveLimitsForTests({ maxReasoningChars: 20, maxPromptChars: 15, maxAttempts: 2 });
  t.after(() => setLlmLiveLimitsForTests(undefined));

  const broker = new LlmLiveBroker();
  const events = [];
  broker.subscribe({}, (event) => events.push(event));

  const session = broker.begin({
    label: "truncate-test",
    mode: "structured",
    promptText: "0123456789ABCDEFGHIJ",
  });
  session.reasoning("abcdefghij");
  session.reasoning("0123456789KLMNO");
  session.reasoning("1234567890123456789012345"); // single SSE delta > 20 chars

  const reasoningEvents = events.filter((e) => e.type === "reasoning_delta");
  for (const ev of reasoningEvents) {
    assert.ok(ev.content.length <= 20, `SSE reasoning_delta exceeded cap: ${ev.content.length}`);
  }
  assert.equal(reasoningEvents.at(-1).reasoningTruncated, true);

  session.recordAttempt({ invocationId: "a1", kind: "main", status: "completed", startedAt: "2026-01-01T00:00:00Z" }, { promptTokens: 10, completionTokens: 2, totalTokens: 12 });
  session.recordAttempt({ invocationId: "a2", kind: "retry", status: "completed", startedAt: "2026-01-01T00:00:01Z" }, { promptTokens: 10, completionTokens: 3, totalTokens: 13 });
  session.recordAttempt({ invocationId: "a3", kind: "fallback", status: "completed", startedAt: "2026-01-01T00:00:02Z" }, { promptTokens: 10, completionTokens: 5, totalTokens: 15 });
  session.complete();

  const [snap] = broker.getSnapshots({});
  assert.equal(snap.context.promptText, "0123456789ABCDE");
  assert.equal(snap.context.promptTextTruncated, true);
  assert.equal(snap.context.promptTextTotalChars, 20);
  assert.equal(snap.reasoning.length, 20);
  assert.equal(snap.reasoning, "67890123456789012345");
  assert.equal(snap.reasoningTruncated, true);
  assert.equal(snap.totalReasoningChars, 50); // 10 + 15 + 25 exact cumulative count!
  assert.equal(snap.attempts.length, 2);
  assert.deepEqual(snap.attempts.map((a) => a.invocationId), ["a2", "a3"]);
  assert.equal(snap.attemptsTruncated, true);
  assert.equal(snap.totalAttempts, 3);
  // Aggregate tokenUsage still sums ALL 3 physical attempts (not just truncated tail)!
  assert.equal(snap.tokenUsage.totalTokens, 40);
});

test("#629: transport retry waiting uses waiting_retry phase and never emits a phantom completed empty card (flag OFF and ON)", async (t) => {
  const origResolve = factory.resolveLLMClientOptions;
  const origCreateLLM = factory.createLLMFromResolvedOptions;
  const origGetFallback = structuredFallbackSettings.getStructuredFallbackSettings;
  t.after(() => {
    setLlmLiveFactoryObservationEnabledForTests(undefined);
    factory.resolveLLMClientOptions = origResolve;
    factory.createLLMFromResolvedOptions = origCreateLLM;
    structuredFallbackSettings.getStructuredFallbackSettings = origGetFallback;
  });

  for (const factoryObserve of [false, true]) {
    setLlmLiveFactoryObservationEnabledForTests(factoryObserve);
    const taskId = `task-629-${factoryObserve ? "on" : "off"}`;
    const observedPhases = [];
    const unsubscribe = llmLiveBroker.subscribe({ taskId }, (event) => {
      if (event.type === "phase_changed") {
        observedPhases.push({ id: event.interactionId, phase: event.phase });
      }
    });

    let callCount = 0;
    factory.resolveLLMClientOptions = async (provider, options = {}) => ({
      provider: provider ?? "openai",
      providerName: provider ?? "openai",
      model: options.model ?? "gpt-retry",
      temperature: 0.2,
      apiKey: "fixture-key",
      baseURL: "https://fixture.invalid/v1",
      authMode: "bearer",
      maxTokens: 4096,
      concurrencyLimit: 0,
      requestIntervalMs: 0,
      reasoningEnabled: false,
      reasoningEffort: null,
      includeRawResponse: false,
      requestProtocol: "openai_compatible",
      executionMode: "structured",
      structuredProfile: resolveStructuredOutputProfile({ provider: provider ?? "openai", model: "gpt-retry", executionMode: "structured" }),
      structuredStrategy: "prompt_json",
      reasoningForcedOff: false,
      taskType: options.taskType,
      promptMeta: options.promptMeta,
    });
    factory.createLLMFromResolvedOptions = () => makeTrackedLlm({
      provider: "openai",
      model: "gpt-retry",
      streamFn: async function* () {
        callCount += 1;
        if (callCount === 1) {
          throw Object.assign(new Error("503 service unavailable"), { status: 503 });
        }
        yield {
          content: JSON.stringify({ value: "recovered-after-retry" }),
          usage_metadata: { input_tokens: 40, output_tokens: 10, total_tokens: 50 },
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
      requestProtocol: "auto",
      structuredResponseFormat: "auto",
      reasoningEffort: null,
    });

    try {
      const result = await structuredInvoke.invokeStructuredLlmDetailed({
        provider: "openai",
        model: "gpt-retry",
        label: `retry.card.${factoryObserve ? "on" : "off"}`,
        taskType: "planner",
        promptMeta: {
          promptId: "retry.test",
          promptVersion: "v1",
          taskType: "planner",
          taskId,
          contextBlockIds: [],
          droppedContextBlockIds: [],
          summarizedContextBlockIds: [],
          customAddendumBlockIds: [],
          estimatedInputTokens: 1,
          repairUsed: false,
          repairAttempts: 0,
          semanticRetryUsed: false,
          semanticRetryAttempts: 0,
        },
        schema: z.object({ value: z.string() }),
        systemPrompt: "JSON only",
        userPrompt: "return value",
        structuredStrategy: "prompt_json",
        maxRepairAttempts: 0,
      });
      assert.equal(result.data.value, "recovered-after-retry");

      assert.ok(observedPhases.some((entry) => entry.phase === "waiting_retry"), "must emit waiting_retry phase");
      const snapshots = llmLiveBroker.getSnapshots({ taskId });
      const emptyCompletedCards = snapshots.filter((s) => s.phase === "completed" && s.totalChars === 0 && !s.tokenUsage);
      assert.equal(emptyCompletedCards.length, 0, "must never leave a completed card with no output and no usage");
      const completed = snapshots.filter((s) => s.phase === "completed");
      assert.equal(completed.length, 1);
      assert.equal(completed[0].tokenUsage.totalTokens, 50);
      if (factoryObserve) {
        assert.equal(snapshots.length, 1);
      }
    } finally {
      unsubscribe();
    }
  }
});

test("#627: runWithActiveLlmLiveSession and runWithLlmLiveAttemptKind preserve isolated attempt kind tags", async () => {
  const broker = new LlmLiveBroker();
  const session = broker.begin({ label: "kind-test", mode: "text" });
  const seen = [];
  await runWithActiveLlmLiveSession(session, async () => {
    seen.push(require("../dist/platform/llm/live/liveContext.js").getActiveLlmLiveContext().attemptKind);
    await runWithLlmLiveAttemptKind("fallback", async () => {
      seen.push(require("../dist/platform/llm/live/liveContext.js").getActiveLlmLiveContext().attemptKind);
    });
    seen.push(require("../dist/platform/llm/live/liveContext.js").getActiveLlmLiveContext().attemptKind);
  }, { attemptKind: "main" });
  assert.deepEqual(seen, ["main", "fallback", "main"]);
});
