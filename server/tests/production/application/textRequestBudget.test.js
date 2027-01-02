const test = require('node:test');
const assert = require('node:assert/strict');
const { loadRuntimeSource } = require('../../novelProduction/sourceHarness.cjs');
const budget = require('../../../dist/platform/llm/retries');

function fixture() {
  const events = [];
  const noop = () => {};
  const exports = loadRuntimeSource('../../../prompting/core/promptRunner.ts', {
    '../../platform/llm/execution/WritingModelScope': { requestWritingModel: () => undefined },
    '@ai-novel/shared/types/llmLive': {
      LLM_LIVE_SYSTEM_MESSAGES: { receivingContent: '', organizing: '' },
      createLlmLiveRetryMessage: () => ({}),
    },
    '../../platform/llm/diagnostics/StructuredDiagnosticStore': { recordStructuredBusinessFailure: async () => {}, finishStructuredDiagnostic: async () => {} },
    '../../platform/llm/diagnostics/structuredEvidence': {},
    '../../platform/llm/retries': budget,
    '../../services/novel/runtime/chapterContextDeliveryReceipt': { recordChapterContextDeliveryReceipt: async () => {} },
    '@langchain/core/messages': { HumanMessage: class { constructor(content) { this.content = content; } } },
    '../../llm/factory': { getResolvedLLMClientOptionsFromInstance: () => ({provider:'openai',model:'fixture',maxTokens:6000}), getLLM: async () => { events.push('factory'); return { stream: async () => {
      events.push('stream'); return { async *[Symbol.asyncIterator]() { yield { content: '正文' }; } };
    } }; } },
    '../../llm/invokeTimeout': require('../../../dist/llm/invokeTimeout'),
    // promptRunner imports createInvocationParseScope for structured parse ownership;
    // text budget tests only need a pass-through scope so the isolation harness can load.
    '../../llm/compatibility': {
      createInvocationParseScope: () => ({
        run: (operation) => operation(),
        save: async () => {},
      }),
    },
    '../../llm/structuredInvoke': { formatLivePrompt: () => '' },
    '../../llm/structuredOutput': {},
    '../../llm/usageTracking': { extractLlmTokenUsage: () => null, mergeStreamTokenUsage: () => null },
    '../../runtime/memoryTelemetry': { logMemoryUsage: noop },
    '../../services/novel/novelP0Utils': { toText: value => value || '' },
    '../../platform/llm/live/llmLiveSession': { beginLlmLiveSession: () => ({ phase: noop, observe: call => call(), bindTarget: noop, delta: noop, reasoning: noop, usage: noop, complete: noop, fail: noop }) },
    '../../platform/llm/live/liveConfig': { isLlmLiveFactoryObservationEnabled: () => false },
    '../../platform/llm/live/liveContext': {
      runWithActiveLlmLiveSession: (_s, fn) => fn(),
      runWithLlmLiveAttemptKind: (_k, fn) => fn(),
    },
    '../../llm/routeFallbackExecutor': {
      closeStreamIteratorBounded: async (iterator) => { await iterator?.return?.(); },
      executeWithRouteFallback: async (input) => {
        const llm = await input.createLlm(input.primaryProvider, { taskType: input.taskType });
        const resolved = { provider: 'openai', model: 'fixture', maxTokens: 6000 };
        const value = await input.runAttempt(llm, resolved, { isFallback: false, routeDegraded: false, routeDegradedReason: null, primaryErrorSummary: null });
        return { value, llm, resolved, meta: { fallbackUsed: false, routeDegraded: false, routeDegradedReason: null, primaryErrorSummary: null } };
      },
      executeStreamWithRouteFallback: async (input) => {
        const llm = await input.createLlm(input.primaryProvider, { taskType: input.taskType });
        const resolved = { provider: 'openai', model: 'fixture', maxTokens: 6000 };
        const opened = await input.openAttempt(llm, resolved, { isFallback: false, routeDegraded: false, routeDegradedReason: null, primaryErrorSummary: null });
        const meta = { fallbackUsed: false, routeDegraded: false, routeDegradedReason: null, primaryErrorSummary: null };
        const stream = (async function* () {
          try {
            yield* opened.rawStream;
          } finally {
            opened.timeoutGuard?.dispose?.();
          }
        })();
        return {
          stream,
          getMeta: () => meta,
          getResolved: () => opened.resolved ?? resolved,
          getState: () => opened.state,
          initialResolved: opened.resolved ?? resolved,
          initialState: opened.state,
        };
      },
    },
    '../../llm/reasoning': { ReasoningStreamCollector: class { push() { return ''; } flush() { return ''; } } },
    './writingLanguageRepair': { resolveStructuredRepairGuidance: () => '' },
    './promptRunnerPolicy': require('../../../dist/prompting/core/promptRunnerPolicy'),
    './promptInvocationScope': {
      runWithPromptInvocationScope: (run) => run(),
      captureCurrentPromptInvocationScope: () => null,
      resumeCurrentPromptInvocationScope: (_scope, run) => run(),
      iteratePromptInvocationScope: (_scope, stream) => stream,
    },
    './promptStreamCapture': loadRuntimeSource('../../../prompting/core/promptStreamCapture.ts', {
      '../../platform/llm/diagnostics/structuredEvidence': { observeStructuredChunk: () => {} },
      '../../llm/usageTracking': { extractLlmTokenUsage: () => null, mergeStreamTokenUsage: () => null },
      '../../services/novel/novelP0Utils': { toText: value => value || '' },
      '../../llm/routeFallbackExecutor': { closeStreamIteratorBounded: async (iterator) => { await iterator?.return?.(); } },
      '../../llm/reasoning': { ReasoningStreamCollector: class { push() { return ''; } flush() { return ''; } } },
    }),
    '../execution/describePrompt': {
      prepareEffectivePromptExecution: async input => ({
        messages: input.asset.render(input.promptInput),
        context: { blocks: [], selectedBlockIds: [], droppedBlockIds: [], summarizedBlockIds: [], estimatedInputTokens: 1 },
        invocation: {
          promptId: input.asset.id, promptVersion: input.asset.version, taskType: input.asset.taskType,
          contextBlockIds: [], droppedContextBlockIds: [], summarizedContextBlockIds: [], customAddendumBlockIds: [],
          estimatedInputTokens: 1, repairUsed: false, repairAttempts: 0, semanticRetryUsed: false, semanticRetryAttempts: 0,
        },
      }),
    },
    '../execution/preparePrompt': {
      buildPromptInvocationMeta: () => ({
        contextBlockIds: [], droppedContextBlockIds: [], summarizedContextBlockIds: [], customAddendumBlockIds: [],
        estimatedInputTokens: 1, repairUsed: false, repairAttempts: 0, semanticRetryUsed: false, semanticRetryAttempts: 0,
      }),
      preparePromptExecution: noop,
      resolvePromptOverlaysForAsset: noop,
    },
    '../diagnostics/promptRunnerDiagnostics': loadRuntimeSource('../../../prompting/diagnostics/promptRunnerDiagnostics.ts', {
      'node:crypto': require('node:crypto'),
      '../../services/novel/novelP0Utils': { toText: value => value || '' },
      '../../services/novel/runtime/chapterContextDeliveryReceipt': { recordChapterContextDeliveryReceipt: async () => {} },
      '../core/promptQualityTelemetry': { recordPromptQualityEvent: noop },
    }),
  });
  return { events, ...exports, asset: { id: 'test.text', version: 'v1', mode: 'text', taskType: 'writer', render: () => [{ content: '写作' }] } };
}
for (const method of ['runTextPrompt', 'streamTextPrompt']) {
  test(`${method} reserves before its physical text request`, async () => {
    const f = fixture();
    const result = await budget.withModelRequestBudget({ remaining: () => 1, beforeRequest: async () => { f.events.push('reserve'); } },
      () => f[method]({ asset: f.asset, promptInput: {} }));
    if (method === 'streamTextPrompt') { for await (const chunk of result.stream) {} await result.complete; }
    assert.deepEqual(f.events, ['factory', 'reserve', 'stream']);
  });
  test(`${method} cannot send a request when reservation fails`, async () => {
    const f = fixture();
    await assert.rejects(budget.withModelRequestBudget({ remaining: () => 0, beforeRequest: async () => { throw new Error('no budget'); } },
      () => f[method]({ asset: f.asset, promptInput: {} })), /no budget/);
    assert.equal(f.events.includes('stream'), false);
  });
}
test('text requests without a budget context retain their existing behavior', async () => {
  const f = fixture();
  assert.equal((await f.runTextPrompt({ asset: f.asset, promptInput: {} })).output, '正文');
  assert.deepEqual(f.events, ['factory', 'stream']);
});
