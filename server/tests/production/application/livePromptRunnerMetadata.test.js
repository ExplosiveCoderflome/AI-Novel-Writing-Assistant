const test = require("node:test");
const assert = require("node:assert/strict");
const { loadRuntimeSource } = require("../../novelProduction/sourceHarness.cjs");

const { sumTokenUsage } = require("../../../dist/platform/llm/usage/domain/mergeUsage");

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
    "@ai-novel/shared/types/llmLive": { LLM_LIVE_SYSTEM_MESSAGES: {
      receivingContent: {}, receivingStructured: {}, organizing: {}, checking: {}, repairing: {},
    } },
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
    "../../llm/invokeTimeout": {
      resolveDefaultStreamIdleTimeoutMs: () => undefined,
      runWithEnforcedTimeout: async ({ run }) => run(undefined, () => {}),
      createStreamTimeoutController: () => ({ signal: undefined, touchActivity() {}, dispose() {}, raceWithTimeout: value => value }),
    },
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
      return { ...liveSession, fail(error) { input.failure = error; }, usage(value) { input.usage = value; } }; } },
    "../../llm/reasoning": { ReasoningStreamCollector: class { push() { return ""; } flush() { return ""; } } },
    "./writingLanguageRepair": { resolveStructuredRepairGuidance: () => "" },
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
    "./promptQualityTelemetry": { recordPromptQualityEvent: () => {} },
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
