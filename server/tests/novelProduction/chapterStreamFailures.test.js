const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

test('empty, truncated and failed chapter streams remain recoverable without exiting the server process', () => {
  const harnessPath = path.join(__dirname, 'sourceHarness.cjs');
  const script = String.raw`
const assert = require('node:assert/strict');
const {loadRuntimeSource} = require(${JSON.stringify(harnessPath)});

async function runScenario(mode) {
  const status = [];
  let saved = 0;
  let finalized = 0;
  const streamError = new Error('synthetic provider stream failure');
  const {ChapterWritingGraph} = loadRuntimeSource('../chapterWritingGraph.ts', {
    '../../platform/llm/execution/WritingModelScope': {
      requestWritingModel: () => undefined,
      writingTargetOrDefault: (input) => ({provider: input.provider ?? 'deepseek', model: input.model}),
    },
    '../../llm/streaming': {getCurrentRequestAbortSignal: () => undefined},
    '../../llm/compatibility': {runWithInvocationChain: run => run(), runWithCapturedInvocationChain: (_chain, run) => run(), getCurrentInvocationChain: () => null},
    '../../prompting/core/contextBudget': {createContextBlock: value => value},
    '../../prompting/core/promptRunner': {
      runTextPrompt: async () => ({output: ''}),
      streamTextPrompt: async () => ({
        complete: mode === 'error' ? Promise.reject(streamError)
          : Promise.resolve({output: mode === 'empty' ? '' : 'partial draft'}),
        stream: (async function* () {
          if (mode !== 'empty') yield {
            content: 'partial',
            response_metadata: mode === 'truncated' ? {finish_reason: 'length'} : {},
          };
          if (mode === 'error') throw streamError;
        })(),
      }),
    },
    '../../prompting/context/promptContextResolution': {
      resolvePromptContextBlocksForAsset: async input => ({blocks: input.fallbackBlocks}),
    },
    '../../prompting/prompts/novel/chapterLayeredContext': {
      resolveTargetWordRange: () => ({targetWordCount: null, minWordCount: null, maxWordCount: null}),
      buildChapterWriterContextBlocks: () => [],
      sanitizeWriterContextBlocks: blocks => ({allowedBlocks: blocks, removedBlockIds: []}),
    },
    '../../prompting/prompts/novel/chapterWriter.prompts': {chapterWriterPrompt: {}},
    '../../llm/modelRouter': {resolveModel: async () => ({routeMaxTokens: undefined, maxTokens: 16384})},
    '@ai-novel/shared/types/novel': {normalizeWritingLanguage: value => value ?? 'zh'},
    './steering/bookSteeringDirectives': {
      formatActiveSteeringDirectivesForPrompt: () => '',
      readBookSteeringDirectives: async () => [],
    },
    './NovelContinuationService': {NovelContinuationService: class {
      async rewriteIfTooSimilar(input) { return {content: input.content, rewritten: false, maxSimilarity: 0}; }
    }},
    './runtime/chapterEmptyContentError': {
      assertChapterContentNotEmpty(content) {
        if (!content || !content.trim()) throw Object.assign(new Error('empty chapter'), {
          code: 'CHAPTER_EMPTY_CONTENT',
          details: {trimmedLength: 0, rawLength: 0, source: 'test'},
        });
        return content;
      },
    },
    '../../db/prisma': {prisma: {novel: {findUnique: async () => null}}},
    './novelP0Utils': {toText: value => typeof value === 'string' ? value : ''},
    './runtime/writing': {buildContinuationBudget: () => null},
  });
  const graph = new ChapterWritingGraph({
    enforceOpeningDiversity: async (_novelId, _order, _title, content) => ({content, rewritten: false, maxSimilarity: 0}),
    saveDraftAndArtifacts: async () => { saved += 1; },
    logInfo: () => {}, logWarn: () => {},
  });
  const writerHashes = [];
  const createChapterStream = graph.createChapterStream.bind(graph);
  graph.createChapterStream = async input => {
    writerHashes.push(input.options?.expectedContentHash);
    return createChapterStream(input);
  };
  const assembled = {
    novel: {title: 'Fixture'},
    chapter: {id: 'chapter-1', order: 1, title: 'Chapter'},
    contextPackage: {
      chapter: {},
      chapterWriteContext: {chapterMission: {targetWordCount: null}},
      continuation: {}, nextAction: 'write', pendingReviewProposalCount: 0, openAuditIssues: [],
    },
  };
  const attemptGuardModule = loadRuntimeSource('lifecycle/ChapterGenerationAttemptGuard.ts', {});
  const {ChapterStreamGenerationOrchestrator} = loadRuntimeSource('ChapterStreamGenerationOrchestrator.ts', {
    '../../../llm/streaming': {getCurrentRequestAbortSignal: () => undefined},
    '../../../llm/compatibility': {runWithInvocationChain: run => run(), runWithCapturedInvocationChain: (_chain, run) => run(), getCurrentInvocationChain: () => null},
    '../novelP0Utils': {toText: value => typeof value === 'string' ? value : ''},
    './lifecycle': {
      ChapterContentVersionConflictError: class extends Error {},
      hashChapterContent: value => 'hash:' + (value ?? ''),
      ...attemptGuardModule,
    },
    './chapterEmptyContentError': {
      assertChapterContentNotEmpty(content) {
        if (!content || !content.trim()) throw Object.assign(new Error('empty chapter'), {
          code: 'CHAPTER_EMPTY_CONTENT',
          details: {trimmedLength: 0, rawLength: 0, source: 'test'},
        });
        return content;
      },
      isChapterEmptyContentError: error => error && error.code === 'CHAPTER_EMPTY_CONTENT',
    },
  });
  const orchestrator = new ChapterStreamGenerationOrchestrator({
    assembler: {assemble: async () => assembled},
    preparationService: {prepare: async () => {}},
    chapterWritingGraph: graph,
    readinessService: {assertReady: () => {}},
    contentFinalizationService: {
      markChapterStatus: async (_id, value) => status.push(value),
      finalizeChapterContent: async input => {
        finalized += 1;
        return {finalContent: input.content, runtimePackage: {audit: {hasBlockingIssues: false}}};
      },
    },
    agentRuntime: {createChapterGenRun: async () => 'run-1'},
    validateRequest: input => input,
    ensureNovelCharacters: async () => {},
  });

  const result = await orchestrator.createChapterStream('novel-1', 'chapter-1', {});
  let failed = false;
  let errorMessage = '';
  let content = '';
  try {
    for await (const chunk of result.stream) content += chunk.content;
    await result.onDone(content, {writeFrame: () => {}});
  } catch (error) {
    failed = true;
    errorMessage = error instanceof Error ? error.message : String(error);
  }
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(failed, true, mode + ' must fail the chapter');
  assert.equal(finalized, 0, mode + ' must not finalize a false success');
  assert.equal(saved, 0, mode + ' must not save partial or empty text');
  assert.equal(status.at(-1), 'pending_generation', mode + ' must be recoverable');
  if (mode === 'empty') {
    assert.equal(writerHashes.length, 2, 'empty content must trigger exactly one writer retry');
    assert.equal(writerHashes[1], 'hash:', 'the retried writer must keep the baseline version fence');
  }
  return errorMessage;
}

async function runConflictScenario() {
  const status = [];
  let finalized = 0;
  class ConflictError extends Error {
    constructor() {
      super('concurrent author edit');
      this.name = 'ChapterContentVersionConflictError';
    }
  }
  const attemptGuardModule = loadRuntimeSource('lifecycle/ChapterGenerationAttemptGuard.ts', {});
  const {ChapterStreamGenerationOrchestrator} = loadRuntimeSource('ChapterStreamGenerationOrchestrator.ts', {
    '../../../llm/streaming': {getCurrentRequestAbortSignal: () => undefined},
    '../../../llm/compatibility': {runWithInvocationChain: run => run(), runWithCapturedInvocationChain: (_chain, run) => run(), getCurrentInvocationChain: () => null},
    '../novelP0Utils': {toText: value => typeof value === 'string' ? value : ''},
    './lifecycle': {
      ChapterContentVersionConflictError: ConflictError,
      hashChapterContent: value => 'hash:' + (value ?? ''),
      ...attemptGuardModule,
    },
    './chapterEmptyContentError': {
      assertChapterContentNotEmpty: content => content,
      isChapterEmptyContentError: () => false,
    },
  });
  const orchestrator = new ChapterStreamGenerationOrchestrator({
    assembler: {assemble: async () => ({
      novel: {title: 'Fixture'},
      chapter: {id: 'chapter-1', order: 1, title: 'Chapter', content: '作者刚保存的正文'},
      contextPackage: {},
    })},
    preparationService: {prepare: async () => {}},
    chapterWritingGraph: {createChapterStream: async () => ({
      stream: (async function* () { yield {content: 'generated'}; })(),
      onDone: async () => { throw new ConflictError(); },
    })},
    readinessService: {assertReady: () => {}},
    contentFinalizationService: {
      markChapterStatus: async (_id, value) => status.push(value),
      finalizeChapterContent: async () => { finalized += 1; throw new Error('must not finalize'); },
    },
    agentRuntime: {createChapterGenRun: async () => 'run-1'},
    validateRequest: input => input,
    ensureNovelCharacters: async () => {},
  });

  const result = await orchestrator.createChapterStream('novel-1', 'chapter-1', {});
  await assert.rejects(() => result.onDone('generated', {writeFrame: () => {}}), /concurrent author edit/);
  assert.equal(finalized, 0, 'a rejected save must not finalize the chapter');
  assert.equal(status.at(-1), 'pending_review', 'the preserved author text must return to review');
}

async function runTruncatedDiagnosticsScenario(resolvedModel) {
  const warnings = [];
  const {ChapterWritingGraph} = loadRuntimeSource('../chapterWritingGraph.ts', {
    '../../platform/llm/execution/WritingModelScope': {
      requestWritingModel: () => undefined,
      writingTargetOrDefault: (input) => ({provider: input.provider ?? 'deepseek', model: input.model}),
    },
    '../../llm/streaming': {getCurrentRequestAbortSignal: () => undefined},
    '../../llm/compatibility': {runWithInvocationChain: run => run(), runWithCapturedInvocationChain: (_chain, run) => run(), getCurrentInvocationChain: () => null},
    '../../prompting/core/contextBudget': {createContextBlock: value => value},
    '../../prompting/core/promptRunner': {
      runTextPrompt: async () => ({output: ''}),
      streamTextPrompt: async () => ({
        resolvedModel,
        complete: Promise.resolve({output: 'partial draft'}),
        stream: (async function* () {
          yield {content: 'partial', response_metadata: {finish_reason: 'length'}};
        })(),
      }),
    },
    '../../prompting/context/promptContextResolution': {
      resolvePromptContextBlocksForAsset: async input => ({blocks: input.fallbackBlocks}),
    },
    '../../prompting/prompts/novel/chapterLayeredContext': {
      resolveTargetWordRange: () => ({targetWordCount: null, minWordCount: null, maxWordCount: null}),
      buildChapterWriterContextBlocks: () => [],
      sanitizeWriterContextBlocks: blocks => ({allowedBlocks: blocks, removedBlockIds: []}),
    },
    '../../prompting/prompts/novel/chapterWriter.prompts': {chapterWriterPrompt: {}},
    '../../llm/modelRouter': {resolveModel: async () => ({routeMaxTokens: undefined, maxTokens: 16384})},
    '@ai-novel/shared/types/novel': {normalizeWritingLanguage: value => value ?? 'zh'},
    './steering/bookSteeringDirectives': {
      formatActiveSteeringDirectivesForPrompt: () => '',
      readBookSteeringDirectives: async () => [],
    },
    './NovelContinuationService': {NovelContinuationService: class {}},
    './runtime/chapterEmptyContentError': {assertChapterContentNotEmpty: content => content},
    '../../db/prisma': {prisma: {novel: {findUnique: async () => null}}},
    './novelP0Utils': {toText: value => typeof value === 'string' ? value : ''},
    './runtime/writing': {buildContinuationBudget: () => null},
  });
  const graph = new ChapterWritingGraph({
    enforceOpeningDiversity: async (_novelId, _order, _title, content) => ({content, rewritten: false, maxSimilarity: 0}),
    saveDraftAndArtifacts: async () => {},
    logInfo: () => {},
    logWarn: (...args) => warnings.push(args),
  });
  const result = await graph.createChapterStream({
    novelId: 'novel-1',
    novelTitle: 'Fixture',
    chapter: {id: 'chapter-1', order: 1, title: 'Chapter'},
    contextPackage: {
      chapter: {},
      chapterWriteContext: {chapterMission: {targetWordCount: null}},
      continuation: {},
    },
    options: {},
  });
  let caught;
  try {
    for await (const _chunk of result.stream) { /* consume */ }
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof Error, 'truncated stream must throw');
  assert.equal(warnings.length, 1);
  return {message: caught.message, warning: warnings[0]};
}

(async () => {
  for (const mode of ['empty', 'truncated', 'error']) await runScenario(mode);
  await runConflictScenario();
  const routeCase = await runTruncatedDiagnosticsScenario({
    provider: 'deepseek',
    model: 'deepseek-chat',
    maxTokens: 4096,
    budgetTrace: {source: 'route', finalMaxTokens: 4096},
  });
  assert.match(routeCase.message, /deepseek\/deepseek-chat/);
  assert.match(routeCase.message, /4096 Token/);
  assert.match(routeCase.message, /模型路由上限/);
  assert.match(routeCase.message, /模型路由管理/);
  assert.equal(routeCase.warning[1].maxTokens, 4096);
  assert.equal(routeCase.warning[1].budgetSource, 'route');

  const endpointCase = await runTruncatedDiagnosticsScenario({
    provider: 'qwen',
    model: 'qwen-plus',
    maxTokens: 3000,
    budgetTrace: {source: 'endpoint', finalMaxTokens: 3000},
  });
  assert.match(endpointCase.message, /qwen\/qwen-plus/);
  assert.match(endpointCase.message, /3000 Token/);
  assert.match(endpointCase.message, /模型兼容性输出上限/);
  assert.match(endpointCase.message, /模型兼容性/);

  process.stdout.write('chapter-stream-failures-verified\n');
})().catch(error => { console.error(error); process.exitCode = 1; });
`;
  const child = spawnSync(process.execPath, ['--unhandled-rejections=strict', '-e', script], {
    encoding: 'utf8',
    timeout: 15000,
  });
  assert.equal(child.status, 0, child.stderr || child.stdout);
  assert.match(child.stdout, /chapter-stream-failures-verified/);
});
