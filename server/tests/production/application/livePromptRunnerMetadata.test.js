const test = require("node:test");
const assert = require("node:assert/strict");
const { loadRuntimeSource } = require("../../novelProduction/sourceHarness.cjs");

const { sumTokenUsage } = require("../../../dist/platform/llm/usage/domain/mergeUsage");

// Stubs that return opened.rawStream must dispose the real timeout guard; otherwise
// each streaming case leaks the default 90s idle setTimeout and the process hangs.
function streamWithTimeoutGuardDispose(opened) {
  const rawStream = opened.rawStream;
  return {
    async *[Symbol.asyncIterator]() {
      try {
        yield* rawStream;
      } finally {
        opened.timeoutGuard?.dispose();
      }
    },
  };
}

function fixture({ failure, primaryUsage = null, retryUsage = null, content = "{}" } = {}) {
  const sessions = [];
  const resolved = {
    provider: "routed-provider",
    model: "routed-model",
    reasoningEnabled: false,
    maxTokens: 4096,
    requestProtocol: "openai_compatible",
    structuredStrategy: "prompt_json",
    structuredProfile: { supportsReasoningToggle: true },
  };
  const liveSession = {
    phase() {}, observe: callback => callback(), delta() {}, reasoning() {}, usage() {}, complete() {}, fail() {},
  };
  const runner = loadRuntimeSource("../../../prompting/core/promptRunner.ts", {
    "../../platform/llm/execution/WritingModelScope": { requestWritingModel: () => undefined },
    "@ai-novel/shared/types/llmLive": {
      LLM_LIVE_SYSTEM_MESSAGES: {
        receivingContent: {}, receivingStructured: {}, organizing: {}, checking: {}, repairing: {},
      },
      createLlmLiveRetryMessage: () => ({}),
    },
    "../../platform/llm/diagnostics/StructuredDiagnosticStore": {
      finishStructuredDiagnostic: async () => {}, recordStructuredBusinessFailure: async () => {},
    },
    "../../platform/llm/diagnostics/structuredEvidence": {
      classifyResponseEvidence: () => null, emptyResponseEvidence: () => ({}), observeStructuredChunk: () => {},
      terminalResponseReason: () => false,
    },
    "../../platform/llm/retries": { claimModelRequest: async () => {}, currentModelRequestBudget: () => undefined },
    "@langchain/core/messages": { HumanMessage: class { constructor(content) { this.content = content; } } },
    "../../llm/factory": {
      getLLM: async () => {
        if (failure) throw failure;
        return { stream: async function* () { yield { content }; } };
      },
      getResolvedLLMClientOptionsFromInstance: () => resolved,
    },
    "../../llm/invokeTimeout": require("../../../dist/llm/invokeTimeout"),
    "./promptRunnerPolicy": require("../../../dist/prompting/core/promptRunnerPolicy"),
    "../../llm/compatibility": { createInvocationParseScope: () => ({ run: operation => operation(), save: async () => {} }) },
    "../../llm/structuredInvoke": {
      invokeStructuredLlmDetailed: async () => ({ data: {}, tokenUsage: retryUsage, repairUsed: false, repairAttempts: 0, diagnostics: {} }),
      parseStructuredLlmRawContentDetailed: async ({ tokenUsage }) => ({
        data: {}, tokenUsage: retryUsage ? sumTokenUsage(tokenUsage, retryUsage) : sumTokenUsage(tokenUsage, tokenUsage && { promptTokens: 10, completionTokens: 2, totalTokens: 12 }),
        repairUsed: Boolean(tokenUsage && !retryUsage), repairAttempts: tokenUsage && !retryUsage ? 1 : 0, diagnostics: {},
      }),
      formatLivePrompt: () => "rendered actual prompt",
    },
    "../../llm/structuredOutput": {
      buildStructuredResponseFormat: () => null,
      resolveStructuredOutputProfile: () => ({ supportsReasoningToggle: true }),
      selectStructuredOutputStrategy: () => "prompt_json",
    },
    "../../llm/usageTracking": { sumTokenUsage, extractLlmTokenUsage: () => null, mergeStreamTokenUsage: () => primaryUsage },
    "../../runtime/memoryTelemetry": { logMemoryUsage: () => {} },
    "../../services/novel/novelP0Utils": { toText: value => value || "" },
    "../../services/novel/runtime/chapterContextDeliveryReceipt": { recordChapterContextDeliveryReceipt: async () => {} },
    "../../platform/llm/live/llmLiveSession": { beginLlmLiveSession: input => { sessions.push(input);
      return { ...liveSession, bindTarget() {}, fail(error) { input.failure = error; }, usage(value) { input.usage = value; } }; } },
    "../../platform/llm/live/liveConfig": { isLlmLiveFactoryObservationEnabled: () => false },
    "../../platform/llm/live/liveContext": {
      runWithActiveLlmLiveSession: (_s, fn) => fn(),
      runWithLlmLiveAttemptKind: (_k, fn) => fn(),
    },
    "../../llm/routeFallbackExecutor": {
      closeStreamIteratorBounded: async (iterator) => { await iterator?.return?.(); },
      executeWithRouteFallback: async (input) => {
        const llm = await input.createLlm(input.primaryProvider, {
          fallbackProvider: "deepseek",
          model: input.primaryModel,
          temperature: input.temperature,
          reasoningEnabled: input.reasoningEnabled,
          maxTokens: input.maxTokens,
          automaticMaxTokens: input.automaticMaxTokens,
          timeoutMs: input.timeoutMs,
          taskType: input.taskType,
          promptMeta: input.promptMeta,
        });
        const value = await input.runAttempt(llm, resolved, {
          provider: resolved.provider, model: resolved.model, isFallback: false,
          routeDegraded: false, routeDegradedReason: null, primaryErrorSummary: null,
        });
        return { value, llm, resolved, meta: { resolvedProvider: resolved.provider, resolvedModel: resolved.model, fallbackUsed: false, routeDegraded: false, routeDegradedReason: null, primaryErrorSummary: null } };
      },
      executeStreamWithRouteFallback: async (input) => {
        const llm = await input.createLlm(input.primaryProvider, {
          fallbackProvider: "deepseek",
          model: input.primaryModel,
          temperature: input.temperature,
          reasoningEnabled: input.reasoningEnabled,
          maxTokens: input.maxTokens,
          automaticMaxTokens: input.automaticMaxTokens,
          timeoutMs: input.timeoutMs,
          taskType: input.taskType,
          promptMeta: input.promptMeta,
          ...(input.mode === "structured" ? { executionMode: "structured" } : {}),
        });
        const opened = await input.openAttempt(llm, resolved, {
          provider: resolved.provider, model: resolved.model, isFallback: false,
          routeDegraded: false, routeDegradedReason: null, primaryErrorSummary: null,
        });
        const meta = { resolvedProvider: resolved.provider, resolvedModel: resolved.model, fallbackUsed: false, routeDegraded: false, routeDegradedReason: null, primaryErrorSummary: null };
        return {
          stream: streamWithTimeoutGuardDispose(opened),
          getMeta: () => meta,
          getResolved: () => opened.resolved ?? resolved,
          getState: () => opened.state,
          initialResolved: opened.resolved ?? resolved,
          initialState: opened.state,
        };
      },
    },
    "../../llm/reasoning": { ReasoningStreamCollector: class { push() { return ""; } flush() { return ""; } } },
    "./writingLanguageRepair": { resolveStructuredRepairGuidance: () => "" },
    "./promptInvocationScope": {
      runWithPromptInvocationScope: (run) => run(),
      captureCurrentPromptInvocationScope: () => null,
      resumeCurrentPromptInvocationScope: (_scope, run) => run(),
      iteratePromptInvocationScope: (_scope, stream) => stream,
    },
    "./promptStreamCapture": loadRuntimeSource("../../../prompting/core/promptStreamCapture.ts", {
      "../../platform/llm/diagnostics/structuredEvidence": { observeStructuredChunk: () => {} },
      "../../llm/usageTracking": { extractLlmTokenUsage: () => null, mergeStreamTokenUsage: () => primaryUsage },
      "../../services/novel/novelP0Utils": { toText: value => value || "" },
      "../../llm/routeFallbackExecutor": { closeStreamIteratorBounded: async (iterator) => { await iterator?.return?.(); } },
      "../../llm/reasoning": { ReasoningStreamCollector: class { push() { return ""; } flush() { return ""; } } },
    }),
    "../execution/describePrompt": {
      prepareEffectivePromptExecution: async input => ({
        messages: [{ content: "rendered actual prompt" }],
        context: { blocks: [], selectedBlockIds: [], droppedBlockIds: [], summarizedBlockIds: [], estimatedInputTokens: 1 },
        invocation: { promptId: input.asset.id, promptVersion: input.asset.version, taskType: input.asset.taskType,
          contextBlockIds: [], droppedContextBlockIds: [], summarizedContextBlockIds: [], customAddendumBlockIds: [],
          estimatedInputTokens: 1, repairUsed: false, repairAttempts: 0, semanticRetryUsed: false, semanticRetryAttempts: 0 },
      }),
    },
    "../execution/preparePrompt": {
      buildPromptInvocationMeta: (_asset, _context, repairUsed, repairAttempts, semanticRetryUsed, semanticRetryAttempts) => ({
        contextBlockIds: [], droppedContextBlockIds: [], summarizedContextBlockIds: [], customAddendumBlockIds: [],
        estimatedInputTokens: 1, repairUsed, repairAttempts, semanticRetryUsed, semanticRetryAttempts,
      }),
      preparePromptExecution: () => {}, resolvePromptOverlaysForAsset: () => {},
    },
    "../diagnostics/promptRunnerDiagnostics": loadRuntimeSource("../../../prompting/diagnostics/promptRunnerDiagnostics.ts", {
      "node:crypto": require("node:crypto"),
      "../../services/novel/novelP0Utils": { toText: value => value || "" },
      "../../services/novel/runtime/chapterContextDeliveryReceipt": { recordChapterContextDeliveryReceipt: async () => {} },
      "../core/promptQualityTelemetry": { recordPromptQualityEvent: () => {} },
    }),
  });
  const asset = { id: "test.live", version: "v1", taskType: "writer", mode: "text", render: () => [{ content: "rendered actual prompt" }] };
  return { runner, asset, sessions, resolved };
}

test("promptRunner live sessions use resolved target and actual prompt metadata for all three entrances", async () => {
  const f = fixture();
  await f.runner.runTextPrompt({ asset: f.asset, promptInput: {}, options: { reasoningEnabled: true } });
  const streamedText = await f.runner.streamTextPrompt({ asset: f.asset, promptInput: {}, options: { reasoningEnabled: true } });
  for await (const _chunk of streamedText.stream) {}
  await streamedText.complete;

  const structuredAsset = { ...f.asset, mode: "structured", outputSchema: {} };
  const streamedStructured = await f.runner.streamStructuredPrompt({ asset: structuredAsset, promptInput: {}, options: { reasoningEnabled: true } });
  for await (const _chunk of streamedStructured.stream) {}
  await streamedStructured.complete;

  assert.equal(f.sessions.length, 3);
  for (const session of f.sessions) {
    assert.equal(session.provider, f.resolved.provider);
    assert.equal(session.model, f.resolved.model);
    assert.equal(session.promptText, "rendered actual prompt");
    assert.equal(session.reasoningEnabled, f.resolved.reasoningEnabled);
  }
});

test("resolution errors produce one failed session per entry without claiming a target or sent prompt", async () => {
  const failure = new Error("route unavailable");
  const f = fixture({ failure });
  for (const name of ["runTextPrompt", "streamTextPrompt", "streamStructuredPrompt"]) {
    const asset = name === "streamStructuredPrompt" ? { ...f.asset, mode: "structured", outputSchema: {} } : f.asset;
    await assert.rejects(f.runner[name]({ asset, promptInput: {}, options: { model: "requested" } }), error => error === failure);
  }
  assert.deepEqual(f.sessions.map(session => session.mode), ["text", "text", "structured"]);
  for (const session of f.sessions) {
    assert.equal(session.failure, failure);
    assert.equal(session.model, undefined);
    assert.equal(session.provider, undefined);
    assert.equal(session.promptText, undefined);
    assert.equal(session.promptMeta.promptId, f.asset.id);
  }
});

test("streamed structured repair totals include primary usage even without an attempt observer", async () => {
  const f = fixture({ primaryUsage: { promptTokens: 90, completionTokens: 10, totalTokens: 100 } });
  const asset = { ...f.asset, mode: "structured", outputSchema: {} };
  const result = await f.runner.streamStructuredPrompt({ asset, promptInput: {} });
  for await (const _chunk of result.stream) {}
  assert.equal((await result.complete).meta.tokenUsage.totalTokens, 112);
  assert.equal(f.sessions[0].usage.totalTokens, 112);
});

const primaryUsage = {
  promptTokens: 90, completionTokens: 10, totalTokens: 100,
  inputCache: { cacheHitTokens: 30, cacheMissTokens: 60, cacheWriteTokens: 2, cacheUsageStatus: "reported" },
};
const retryUsage = {
  promptTokens: 10, completionTokens: 2, totalTokens: 12,
  inputCache: { cacheHitTokens: 3, cacheMissTokens: 7, cacheWriteTokens: 1, cacheUsageStatus: "reported" },
};

for (const content of ["{}", ""]) {
  test(`structured metadata includes cache usage after ${content ? "semantic retry" : "empty stream fallback"}`, async () => {
    const f = fixture({ primaryUsage, retryUsage, content });
    let validations = 0;
    const asset = {
      ...f.asset, mode: "structured", outputSchema: {}, semanticRetryPolicy: { maxAttempts: 1 },
      postValidate() {
        if (content && validations++ === 0) throw new Error("retry");
        return {};
      },
    };
    const result = await f.runner.streamStructuredPrompt({ asset, promptInput: {} });
    for await (const _chunk of result.stream) {}
    const { meta } = await result.complete;
    const expectedCache = content
      ? { cacheHitTokens: 36, cacheMissTokens: 74, cacheWriteTokens: 4, cacheUsageStatus: "reported" }
      : { cacheHitTokens: 33, cacheMissTokens: 67, cacheWriteTokens: 3, cacheUsageStatus: "reported" };
    assert.deepEqual(meta.tokenUsage.inputCache, expectedCache);
  });
}

test("summed usage preserves unknown cache coverage and optional details", () => {
  const { inputCache, ...plain } = retryUsage;
  assert.equal(sumTokenUsage(plain, plain).inputCache, undefined);
  assert.equal(sumTokenUsage(plain, plain).reasoningTokens, undefined);
  assert.equal(sumTokenUsage(primaryUsage, plain).inputCache.cacheUsageStatus, "unavailable");
  const invalid = { ...plain, inputCache: { cacheUsageStatus: "invalid" } };
  assert.equal(sumTokenUsage(plain, invalid).inputCache.cacheUsageStatus, "invalid");
  const partial = { ...plain, reasoningTokens: 1, inputCache: { ...inputCache, cacheWriteTokens: undefined } };
  const sum = sumTokenUsage(primaryUsage, partial);
  assert.equal(sum.inputCache.cacheWriteTokens, null);
  assert.equal(sum.reasoningTokens, 1);
});

test("real LlmLiveBroker does not double-count empty-stream fallback or semantic retry across cards while keeping global usage observers intact (P2-05)", async () => {
  const { LlmLiveBroker } = require("../../../dist/platform/llm/live/LlmLiveBroker");
  const { captureInvocationUsageObserver, runWithInvocationUsageObserver } = require("../../../dist/platform/llm/usage");

  for (const mode of ["empty_fallback", "semantic_retry"]) {
    const broker = new LlmLiveBroker();
    const globalRecords = [];
    const primaryCardUsage = { promptTokens: 80, completionTokens: 20, totalTokens: 100 };
    const secondaryCardUsage = { promptTokens: 10, completionTokens: 2, totalTokens: 12 };

    const runner = loadRuntimeSource("../../../prompting/core/promptRunner.ts", {
      "../../platform/llm/execution/WritingModelScope": { requestWritingModel: () => undefined },
      "@ai-novel/shared/types/llmLive": {
        LLM_LIVE_SYSTEM_MESSAGES: {
          receivingContent: {}, receivingStructured: {}, organizing: {}, checking: {}, repairing: {},
        },
        createLlmLiveRetryMessage: () => ({}),
      },
      "../../platform/llm/diagnostics/StructuredDiagnosticStore": {
        finishStructuredDiagnostic: async () => {}, recordStructuredBusinessFailure: async () => {},
      },
      "../../platform/llm/diagnostics/structuredEvidence": {
        classifyResponseEvidence: () => null, emptyResponseEvidence: () => ({}), observeStructuredChunk: () => {},
        terminalResponseReason: () => false,
      },
      "../../platform/llm/retries": { claimModelRequest: async () => {}, currentModelRequestBudget: () => undefined },
      "@langchain/core/messages": { HumanMessage: class { constructor(content) { this.content = content; } } },
      "../../llm/factory": {
        getLLM: async () => ({
          stream: async function* () {
            const notify = captureInvocationUsageObserver();
            await notify({ invocationId: `${mode}-primary`, usage: primaryCardUsage });
            yield { content: mode === "empty_fallback" ? "" : "{}" };
          },
        }),
        getResolvedLLMClientOptionsFromInstance: () => ({
          provider: "openai", model: "gpt-test", reasoningEnabled: false, maxTokens: 4096,
          requestProtocol: "openai_compatible", structuredStrategy: "prompt_json",
          structuredProfile: { supportsReasoningToggle: true },
        }),
      },
      "../../llm/invokeTimeout": require("../../../dist/llm/invokeTimeout"),
      "./promptRunnerPolicy": require("../../../dist/prompting/core/promptRunnerPolicy"),
      "../../llm/compatibility": { createInvocationParseScope: () => ({ run: operation => operation(), save: async () => {} }) },
      "../../llm/structuredInvoke": {
        invokeStructuredLlmDetailed: async ({ label }) => {
          const innerSession = broker.begin({ label, mode: "structured", provider: "openai", model: "gpt-test" });
          await innerSession.observe(async () => {
            const notify = captureInvocationUsageObserver();
            await notify({ invocationId: `${mode}-secondary`, usage: secondaryCardUsage });
          });
          innerSession.complete();
          return { data: {}, tokenUsage: secondaryCardUsage, repairUsed: false, repairAttempts: 0, diagnostics: {} };
        },
        parseStructuredLlmRawContentDetailed: async ({ tokenUsage }) => ({
          data: {}, tokenUsage, repairUsed: false, repairAttempts: 0, diagnostics: {},
        }),
        formatLivePrompt: () => "rendered prompt",
      },
      "../../llm/structuredOutput": {
        buildStructuredResponseFormat: () => null,
        resolveStructuredOutputProfile: () => ({ supportsReasoningToggle: true }),
        selectStructuredOutputStrategy: () => "prompt_json",
      },
      "../../llm/usageTracking": { sumTokenUsage, extractLlmTokenUsage: () => null, mergeStreamTokenUsage: () => primaryCardUsage },
      "../../runtime/memoryTelemetry": { logMemoryUsage: () => {} },
      "../../services/novel/novelP0Utils": { toText: value => value || "" },
      "../../services/novel/runtime/chapterContextDeliveryReceipt": { recordChapterContextDeliveryReceipt: async () => {} },
      "../../platform/llm/live/llmLiveSession": {
        beginLlmLiveSession: (input) => broker.begin({ label: input.label, mode: input.mode, provider: input.provider, model: input.model }),
      },
      "../../platform/llm/live/liveConfig": { isLlmLiveFactoryObservationEnabled: () => false },
      "../../platform/llm/live/liveContext": {
        runWithActiveLlmLiveSession: (_s, fn) => fn(),
        runWithLlmLiveAttemptKind: (_k, fn) => fn(),
      },
      "../../llm/routeFallbackExecutor": {
        closeStreamIteratorBounded: async (iterator) => { await iterator?.return?.(); },
        executeWithRouteFallback: async (input) => {
          const llm = await input.createLlm(input.primaryProvider, { taskType: input.taskType });
          const value = await input.runAttempt(llm, undefined, { isFallback: false, routeDegraded: false, routeDegradedReason: null, primaryErrorSummary: null });
          return { value, llm, resolved: undefined, meta: { fallbackUsed: false, routeDegraded: false, routeDegradedReason: null, primaryErrorSummary: null } };
        },
        executeStreamWithRouteFallback: async (input) => {
          const llm = await input.createLlm(input.primaryProvider, { taskType: input.taskType, ...(input.mode === "structured" ? { executionMode: "structured" } : {}) });
          const opened = await input.openAttempt(llm, undefined, { isFallback: false, routeDegraded: false, routeDegradedReason: null, primaryErrorSummary: null });
          const meta = { fallbackUsed: false, routeDegraded: false, routeDegradedReason: null, primaryErrorSummary: null };
          return {
            stream: streamWithTimeoutGuardDispose(opened),
            getMeta: () => meta,
            getResolved: () => opened.resolved,
            getState: () => opened.state,
            initialResolved: opened.resolved,
            initialState: opened.state,
          };
        },
      },
      "../../llm/reasoning": { ReasoningStreamCollector: class { push() { return ""; } flush() { return ""; } } },
      "./writingLanguageRepair": { resolveStructuredRepairGuidance: () => "" },
      "./promptInvocationScope": {
        runWithPromptInvocationScope: (run) => run(),
        captureCurrentPromptInvocationScope: () => null,
        resumeCurrentPromptInvocationScope: (_scope, run) => run(),
        iteratePromptInvocationScope: (_scope, stream) => stream,
      },
      "./promptStreamCapture": loadRuntimeSource("../../../prompting/core/promptStreamCapture.ts", {
        "../../platform/llm/diagnostics/structuredEvidence": { observeStructuredChunk: () => {} },
        "../../llm/usageTracking": { extractLlmTokenUsage: () => null, mergeStreamTokenUsage: () => primaryCardUsage },
        "../../services/novel/novelP0Utils": { toText: value => value || "" },
        "../../llm/routeFallbackExecutor": { closeStreamIteratorBounded: async (iterator) => { await iterator?.return?.(); } },
        "../../llm/reasoning": { ReasoningStreamCollector: class { push() { return ""; } flush() { return ""; } } },
      }),
      "../execution/describePrompt": {
        prepareEffectivePromptExecution: async (input) => ({
          messages: [{ content: "rendered prompt" }],
          context: { blocks: [], selectedBlockIds: [], droppedBlockIds: [], summarizedBlockIds: [], estimatedInputTokens: 1 },
          invocation: { promptId: input.asset.id, promptVersion: input.asset.version, taskType: input.asset.taskType,
            contextBlockIds: [], droppedContextBlockIds: [], summarizedContextBlockIds: [], customAddendumBlockIds: [],
            estimatedInputTokens: 1, repairUsed: false, repairAttempts: 0, semanticRetryUsed: false, semanticRetryAttempts: 0 },
        }),
      },
      "../execution/preparePrompt": {
        buildPromptInvocationMeta: (_asset, _context, repairUsed, repairAttempts, semanticRetryUsed, semanticRetryAttempts) => ({
          contextBlockIds: [], droppedContextBlockIds: [], summarizedContextBlockIds: [], customAddendumBlockIds: [],
          estimatedInputTokens: 1, repairUsed, repairAttempts, semanticRetryUsed, semanticRetryAttempts,
        }),
        preparePromptExecution: () => {}, resolvePromptOverlaysForAsset: () => {},
      },
      "../diagnostics/promptRunnerDiagnostics": loadRuntimeSource("../../../prompting/diagnostics/promptRunnerDiagnostics.ts", {
        "node:crypto": require("node:crypto"),
        "../../services/novel/novelP0Utils": { toText: value => value || "" },
        "../../services/novel/runtime/chapterContextDeliveryReceipt": { recordChapterContextDeliveryReceipt: async () => {} },
        "../core/promptQualityTelemetry": { recordPromptQualityEvent: () => {} },
      }),
    });

    let validations = 0;
    const asset = {
      id: `test.${mode}`, version: "v1", taskType: "planner", mode: "structured", outputSchema: {},
      semanticRetryPolicy: { maxAttempts: 1 },
      render: () => [{ content: "rendered prompt" }],
      postValidate() {
        if (mode === "semantic_retry" && validations++ === 0) throw new Error("semantic retry needed");
        return {};
      },
    };
    const result = await runWithInvocationUsageObserver(
      (record) => { globalRecords.push(record); },
      async () => {
        const handle = await runner.streamStructuredPrompt({ asset, promptInput: {} });
        for await (const _chunk of handle.stream) {}
        return handle.complete;
      },
    );

    const cards = broker.getSnapshots({});
    assert.equal(cards.length, 2, `${mode} should produce two distinct live cards`);
    const totals = cards.map((card) => card.tokenUsage?.totalTokens).sort((a, b) => b - a);
    assert.deepEqual(totals, [100, 12], `${mode} must attribute 100 to outer card and 12 to inner card without double-counting`);
    assert.equal(result.meta.tokenUsage.totalTokens, 112);
    assert.deepEqual(globalRecords.map((r) => r.usage.totalTokens), [100, 12]);
  }
});
