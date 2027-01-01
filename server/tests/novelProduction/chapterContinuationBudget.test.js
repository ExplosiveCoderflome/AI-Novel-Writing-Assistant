const test = require('node:test');
const assert = require('node:assert/strict');
const { loadRuntimeSource, invocationChainPassthrough } = require('./sourceHarness.cjs');

test('chapter 17 continuation gets only the remaining character and output allowance', () => {
  const { buildContinuationBudget } = loadRuntimeSource('writing/ContinuationBudget.ts', {});
  const budget = buildContinuationBudget(2315, { targetWordCount: 3200, minWordCount: 2720, maxWordCount: 3680 });
  assert.equal(budget.minAdditionalCharacters, 405);
  assert.equal(budget.targetAdditionalCharacters, 885);
  assert.equal(budget.maxAdditionalCharacters, 1365);
  assert.equal(budget.maxOutputTokens, 2794);
  assert.ok(budget.maxOutputTokens >= budget.maxAdditionalCharacters * 2);
});

test('adequate drafts and unspecified or invalid ranges need no paid extension', () => {
  const { buildContinuationBudget } = loadRuntimeSource('writing/ContinuationBudget.ts', {});
  const range = { targetWordCount: 3200, minWordCount: 2720, maxWordCount: 3680 };
  for (const current of [2720, 3200, 7906, NaN, -1]) assert.equal(buildContinuationBudget(current, range), null);
  assert.equal(buildContinuationBudget(2315, { targetWordCount: null, minWordCount: null, maxWordCount: null }), null);
});

test('long continuation allowance grows with the remaining chapter range', () => {
  const { buildContinuationBudget } = loadRuntimeSource('writing/ContinuationBudget.ts', {});
  const budget = buildContinuationBudget(0, { targetWordCount: 10000, minWordCount: 8500, maxWordCount: 11500 });
  assert.equal(budget.maxAdditionalCharacters, 11500);
  assert.equal(budget.maxOutputTokens, 23064);
});

function graphFixture(output, streaming = false) {
  const calls = [], warnings = [], progress = [];
  const { ChapterWritingGraph } = loadRuntimeSource('../chapterWritingGraph.ts', {
    '../../platform/llm/execution/WritingModelScope': {
      requestWritingModel: () => undefined,
      writingTargetOrDefault: (input) => ({ provider: input.provider ?? 'deepseek', model: input.model }),
    },
    '../../llm/streaming': { getCurrentRequestAbortSignal: () => undefined },
    '../../llm/compatibility': invocationChainPassthrough,
    '../../prompting/core/contextBudget': { createContextBlock: value => value },
    '../../prompting/core/promptRunner': {
      runTextPrompt: async request => { calls.push(request); return { output }; },
      streamTextPrompt: async request => { calls.push(request); return {
        complete: Promise.resolve({ output }),
        stream: (async function* () { yield { content: output }; })(),
      }; },
    },
    '../../prompting/context/promptContextResolution': { resolvePromptContextBlocksForAsset: async input => ({ blocks: input.fallbackBlocks }) },
    '../../prompting/prompts/novel/chapterLayeredContext': {
      resolveTargetWordRange: target => target ? { targetWordCount: target, minWordCount: Math.floor(target * .85), maxWordCount: Math.floor(target * 1.15) } : { targetWordCount: null, minWordCount: null, maxWordCount: null },
      buildChapterWriterContextBlocks: () => [], sanitizeWriterContextBlocks: blocks => ({ allowedBlocks: blocks, removedBlockIds: [] }),
    },
    '../../prompting/prompts/novel/chapterWriter.prompts': { chapterWriterPrompt: {} },
    '../../llm/modelRouter': { resolveModel: async () => ({ routeMaxTokens: undefined, maxTokens: 16384 }) },
    '@ai-novel/shared/types/novel': { normalizeWritingLanguage: value => value ?? 'zh' },
    './steering/bookSteeringDirectives': {
      formatActiveSteeringDirectivesForPrompt: () => '',
      readBookSteeringDirectives: async () => [],
    },
    './NovelContinuationService': { NovelContinuationService: class {} },
    './runtime/chapterEmptyContentError': {},
    '../../db/prisma': { prisma: { novel: { findUnique: async () => null } } },
    './novelP0Utils': { toText: value => value },
    './runtime/writing': { ...loadRuntimeSource('writing/ContinuationBudget.ts', {}), ...loadRuntimeSource('writing/ContinuationJoin.ts', {}) },
  });
  const graph = new ChapterWritingGraph({ logInfo: () => {}, logWarn: (...args) => warnings.push(args) });
  const original = '字'.repeat(2315);
  const input = { novelId: 'n', novelTitle: '本书', chapter: { id: 'c', order: 17, title: '封城令下' }, content: original,
    contextPackage: { chapter: {}, chapterWriteContext: { chapterMission: { targetWordCount: 3200 } } }, options: {},
    ...(streaming ? { onDraftProgress: (content, state) => progress.push({ content, state }) } : {}),
  };
  return { graph, calls, warnings, progress, original, input, run: () => graph.enforceTargetLength(input) };
}

test('bounded extension appends to the draft and receives a small output allowance', async () => {
  const h = graphFixture('续'.repeat(885));
  assert.equal(await h.run(), `${h.original}\n\n${'续'.repeat(885)}`);
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].promptInput.continuationBudget.targetAdditionalCharacters, 885);
  assert.equal(h.calls[0].options.maxTokens, 2792);
});

test('chapter 17 overshoot is rejected without truncating, saving or calling another model', async () => {
  for (const streaming of [false, true]) {
    const h = graphFixture('续'.repeat(5533), streaming);
    assert.equal(await h.run(), h.original);
    assert.equal(h.calls.length, 1);
    assert.equal(h.warnings[0][1].additionalCharacters, 5533);
    if (streaming) assert.deepEqual(h.progress.at(-1), { content: h.original, state: 'checking' });
  }
});

test('already adequate drafts skip continuation completely', async () => {
  const h = graphFixture('unused'); h.input.content = '字'.repeat(2720);
  assert.equal(await h.run(), h.input.content);
  assert.equal(h.calls.length, 0);
});

test('initial Writer request uses the resolved mission target even when chapter metadata is empty', async () => {
  const h = graphFixture('正文');
  h.input.contextPackage.chapterWriteContext.chapterMission.targetWordCount = 1800;
  h.input.contextPackage.continuation = {};
  await h.graph.createChapterStream(h.input);
  assert.equal(h.calls[0].promptInput.targetWordCount, 1800);
  assert.equal(h.calls[0].promptInput.minWordCount, 1530);
  assert.equal(h.calls[0].promptInput.maxWordCount, 2070);
  assert.equal(h.calls[0].options.maxTokens, undefined);
});

test('continuation drops only copied ending, before checking allowance, for both paths (#511)', async () => {
  const ending = '她把最后一封信投入街角的绿色邮筒。';
  for (const stream of [true, false]) {
    for (const next of ['', '灯'.repeat(1360)]) {
      const h = graphFixture(ending + '\n\n' + next, stream);
      h.input.content = h.original.slice(0, -ending.length) + ending;
      const result = await h.run();
      assert.equal(result, h.input.content + (next ? '\n\n' + next : ''));
      assert.equal(h.calls.length, 1);
      if (stream) assert.equal(h.progress.at(-1).content, result);
    }
  }
});

test('continuation preserves intentional echoes and keeps the final paragraphs (#511)', () => {
  const { draftTail, continuationAfterOverlap: join } = loadRuntimeSource('writing/ContinuationJoin.ts', {});
  const ending = '她把最后一封信投入街角的绿色邮筒。';
  assert.equal(join(ending, '她把最后一封信投入\r\n街角的绿色邮筒。天亮了。'), '天亮了。');
  assert.equal(join('雨停了。\n她合上信封。', '她合上信封。\n邮差进门了。'), '邮差进门了。');
  assert.equal(join('走吧。', '走吧。她又催了一次。'), '走吧。她又催了一次。');
  assert.equal(join('他转过身。明天先自己核邮戳。', '明天先自己核邮戳。\n\n他关掉台灯。'), '他关掉台灯。');
  assert.equal(join('他说要明天先自己核邮戳。', '明天先自己核邮戳。\n他关掉台灯。'), '明天先自己核邮戳。\n他关掉台灯。');
  assert.equal(join('把信压进投递包最里层', '压进投递包最里层，拉链拉到顶。'), '压进投递包最里层，拉链拉到顶。');
  assert.equal(join(ending, '她没有投信。'), '她没有投信。');
  assert.equal(draftTail('雨'.repeat(5000) + '\n' + ending.repeat(100)), ending.repeat(100));
});

test('tight context budget keeps the actual end of the draft within the remaining tokens', async () => {
  const h = graphFixture('续'.repeat(800));
  h.input.content = ('雨'.repeat(100) + '\n').repeat(22) + '真实结尾。';
  await h.run();
  const { createContextBlock } = require('../../dist/prompting/core/contextBudget');
  const { selectContextBlocks } = require('../../dist/prompting/core/contextSelection');
  const draft = h.calls[0].contextBlocks.find(b => b.group === 'current_draft_excerpt');
  const result = selectContextBlocks([
    createContextBlock({ id: 'prior', group: 'chapter_mission', content: '雨'.repeat(9000), priority: 100, required: true }),
    createContextBlock(draft),
  ], { maxTokensBudget: 8000 });
  const excerpt = result.selectedBlocks.find(b => b.id === draft.id);
  assert.ok(excerpt.estimatedTokens <= 1250);
  assert.ok(excerpt.content.endsWith('真实结尾。'));
  assert.ok(h.input.content.endsWith(excerpt.content));
});

test('free mode skips auto-extension for naturally complete drafts and only recovers truncated stubs', async () => {
  // 2450 chars for target 3200 (~76.6% >= 75%): free mode skips writer_extend completely.
  const naturalFree = graphFixture('unused');
  naturalFree.input.content = '字'.repeat(2450);
  naturalFree.input.contextPackage.chapterWriteContext.promptConstraintMode = 'free';
  assert.equal(await naturalFree.run(), naturalFree.input.content);
  assert.equal(naturalFree.calls.length, 0);

  // 1200 chars for target 3200 (37.5% < 75%): free mode recovers toward 90% target (2880 -> +1680).
  const stubFree = graphFixture('续'.repeat(900));
  stubFree.input.content = '字'.repeat(1200);
  stubFree.input.contextPackage.chapterWriteContext.promptConstraintMode = 'free';
  const recovered = await stubFree.run();
  assert.equal(recovered, `${stubFree.input.content}\n\n${'续'.repeat(900)}`);
  assert.equal(stubFree.calls.length, 1);
  assert.equal(stubFree.calls[0].promptInput.promptConstraintMode, 'free');
  assert.equal(stubFree.calls[0].promptInput.continuationBudget.targetAdditionalCharacters, 1680);
});
