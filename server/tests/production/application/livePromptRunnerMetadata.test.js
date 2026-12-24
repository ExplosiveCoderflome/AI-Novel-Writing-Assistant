const test = require("node:test");
const assert = require("node:assert/strict");
const { loadRuntimeSource } = require("../../novelProduction/sourceHarness.cjs");

function fixture({ failure, primaryUsage = null } = {}) {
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
        return { stream: async function* () { yield { content: "{}" }; } };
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
      invokeStructuredLlmDetailed: async () => ({ data: {}, tokenUsage: null, repairUsed: false, repairAttempts: 0, diagnostics: {} }),
      parseStructuredLlmRawContentDetailed: async ({ tokenUsage }) => ({
        data: {}, tokenUsage: tokenUsage ? { totalTokens: tokenUsage.totalTokens + 12 } : null,
        repairUsed: Boolean(tokenUsage), repairAttempts: tokenUsage ? 1 : 0, diagnostics: {},
      }),
      formatLivePrompt: () => "rendered actual prompt",
    },
    "../../llm/structuredOutput": {
      buildStructuredResponseFormat: () => null,
      resolveStructuredOutputProfile: () => ({ supportsReasoningToggle: true }),
      selectStructuredOutputStrategy: () => "prompt_json",
    },
    "../../llm/usageTracking": { extractLlmTokenUsage: () => null, mergeStreamTokenUsage: () => primaryUsage },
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
  const f = fixture({ primaryUsage: { totalTokens: 100 } });
  const asset = { ...f.asset, mode: "structured", outputSchema: {} };
  const result = await f.runner.streamStructuredPrompt({ asset, promptInput: {} });
  for await (const _chunk of result.stream) {}
  assert.equal((await result.complete).meta.tokenUsage.totalTokens, 112);
  assert.equal(f.sessions[0].usage.totalTokens, 112);
});
