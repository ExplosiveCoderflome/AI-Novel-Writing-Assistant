const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { loadRuntimeSource } = require("./sourceHarness.cjs");

function fixture() {
  const rows = new Map();
  const state = { revision: "v1", calls: 0, fail: false, identityFails: false, unavailable: false, styleUnavailable: false, mutateDuringRun: false };
  const { ChapterQualityGateService } = loadRuntimeSource("ChapterQualityGateService.ts", {
    "../../../db/prisma": { prisma: { chapterArtifactSyncCheckpoint: {
      findUnique: async ({ where }) => rows.get(JSON.stringify(where)) ?? null,
      findFirst: async () => [...rows.values()].at(-1) ?? null,
      upsert: async ({ where, create, update }) => rows.set(JSON.stringify(where), rows.has(JSON.stringify(where)) ? { ...rows.get(JSON.stringify(where)), ...update } : create),
    } } },
    "./ChapterAcceptanceAssessmentService": {},
    "./chapterRuntimePackageBuilders": { hashContent: (value) => crypto.createHash("sha256").update(value).digest("hex"), rememberCacheValue: (map, key, value) => map.set(key, value) },
  });
  const create = () => new ChapterQualityGateService({ acceptanceAssessmentService: {
    getCacheIdentity: async () => { if (state.identityFails) throw Error("config unavailable"); return state.revision; },
    assess: async () => {
      state.calls++;
      if (state.fail) throw Error("request failed");
      if (state.mutateDuringRun) state.revision = "v2";
      return { assessment: { riskTags: state.unavailable ? ["acceptance_gate_unavailable"] : state.styleUnavailable ? ['style_review_unavailable'] : [], blockingIssues: [] } };
    },
  } });
  return { state, rows, create, input: { novelId: "n", chapterId: "c", content: "draft", request: {}, contextPackage: { chapter: { title: "Chapter", order: 1 } } } };
}

test("cache coalesces concurrent misses before persistent lookup resolves", async () => {
  const h = fixture(); const gate = h.create();
  await Promise.all([gate.runAcceptanceGate(h.input), gate.runAcceptanceGate(h.input)]);
  assert.equal(h.state.calls, 1);
  assert.equal(h.rows.size, 1);
});

test('partial style failure cannot freeze a missing check in memory or persistent cache', async () => {
  const h = fixture(); const gate = h.create(); h.state.styleUnavailable = true;
  await gate.runAcceptanceGate(h.input); await gate.runAcceptanceGate(h.input);
  assert.equal(h.state.calls, 2); assert.equal(h.rows.size, 0);
  h.state.styleUnavailable = false;
  await gate.runAcceptanceGate(h.input); await gate.runAcceptanceGate(h.input);
  assert.equal(h.state.calls, 3); assert.equal(h.rows.size, 1);
});

test("rejected request clears in-flight slot and can be retried", async () => {
  const h = fixture(); const gate = h.create(); h.state.fail = true;
  await assert.rejects(gate.runAcceptanceGate(h.input), /request failed/);
  h.state.fail = false;
  await gate.runAcceptanceGate(h.input);
  assert.equal(h.state.calls, 2);
});

test("unavailable result clears slot without writing a successful cache", async () => {
  const h = fixture(); const gate = h.create(); h.state.unavailable = true;
  const traces = [], originalInfo = console.info;
  try {
    console.info = (_label, value) => traces.push(value);
    await gate.runAcceptanceGate(h.input);
  } finally { console.info = originalInfo; }
  assert.equal(traces.find(trace => trace.stage === 'acceptance').status, 'degraded');
  assert.equal(h.rows.size, 0);
  h.state.unavailable = false;
  await gate.runAcceptanceGate(h.input);
  await gate.runAcceptanceGate(h.input);
  assert.equal(h.state.calls, 2);
});

test("configuration identity changes invalidate memory and persistent caches", async () => {
  const h = fixture(); const gate = h.create();
  await gate.runAcceptanceGate(h.input);
  h.state.revision = "v2";
  await gate.runAcceptanceGate(h.input);
  await h.create().runAcceptanceGate(h.input);
  assert.equal(h.state.calls, 2);
});

test("identity lookup failure bypasses old cache without blocking assessment", async () => {
  const h = fixture(); const gate = h.create();
  await gate.runAcceptanceGate(h.input);
  h.state.identityFails = true;
  await gate.runAcceptanceGate(h.input);
  assert.equal(h.state.calls, 2);
  assert.equal(h.rows.size, 1);
});

test("configuration mutation during assessment does not publish stale result", async () => {
  const h = fixture(); const gate = h.create(); h.state.mutateDuringRun = true;
  await gate.runAcceptanceGate(h.input);
  assert.equal(h.rows.size, 0);
  h.state.mutateDuringRun = false;
  await gate.runAcceptanceGate(h.input);
  assert.equal(h.state.calls, 2);
});

test("legacy cache schema is ignored without deleting historical rows", async () => {
  const h = fixture();
  await h.create().runAcceptanceGate(h.input);
  for (const row of h.rows.values()) {
    const payload = JSON.parse(row.metadataJson); payload.schemaVersion = 1; row.metadataJson = JSON.stringify(payload);
  }
  await h.create().runAcceptanceGate(h.input);
  assert.equal(h.state.calls, 2);
  assert.equal(h.rows.size, 1);
});

test("cache identity renders effective context, overrides and model without volatile package metadata", async () => {
  const state = { context: "original", slot: "default", template: "official", model: "model-a", version: "v1", maxTokens: 16384 };
  let resolvedOptions;
  const asset = { id: "acceptance", get version() { return state.version; }, slots: [{}], taskType: "review" };
  const { buildAcceptanceCacheIdentity } = loadRuntimeSource("acceptance/cacheIdentity.ts", {
    "./styleReview": require("../../dist/services/novel/runtime/acceptance/styleReview"),
    "node:crypto": crypto,
    "../../../../llm/factory": { resolveLLMClientOptions: async (_provider, options) => { resolvedOptions = options; return { provider: "p", model: state.model, maxTokens: state.maxTokens, apiKey: "secret", baseURL: "local" }; } },
    "../../../../prompting/execution": { prepareEffectivePromptExecution: async ({ promptInput, contextBlocks }) => ({ messages: [
      { getType: () => "human", content: JSON.stringify({ promptInput, contextBlocks, slot: state.slot }) },
      { getType: () => "system", content: state.template },
    ] }) },
    "../../../../prompting/context/promptContextResolution": { resolvePromptContextBlocksForAsset: async () => ({ blocks: [state.context] }) },
    "../../../../prompting/prompts/novel/chapterLayeredContext": { buildChapterReviewContextBlocks: () => [] },
    "../../../../prompting/prompts/novel/chapterAcceptance.prompts": { chapterAcceptanceAssessmentPrompt: asset,
      resolveChapterAcceptanceOutputTokens: require('../../dist/prompting/prompts/novel/chapterAcceptance.prompts').resolveChapterAcceptanceOutputTokens },
  });
  const input = { novelId: "n", chapterId: "c", novelTitle: "N", chapterTitle: "C", chapterOrder: 1, content: "draft", contextPackage: { generatedAt: "old" } };
  const original = await buildAcceptanceCacheIdentity(input);
  assert.equal(resolvedOptions.automaticMaxTokens, require('../../dist/prompting/prompts/novel/chapterAcceptance.prompts').resolveChapterAcceptanceOutputTokens(input));
  assert.equal(Object.hasOwn(resolvedOptions, 'maxTokens'), false);
  state.maxTokens = 32768;
  assert.notEqual(await buildAcceptanceCacheIdentity(input), original, 'resolved route output limit is part of cache identity');
  state.maxTokens = 16384;
  assert.match(original, /^[a-f0-9]{64}$/);
  assert.equal(await buildAcceptanceCacheIdentity({ ...input, contextPackage: { generatedAt: "new" } }), original);
  for (const key of ['context', 'slot', 'template', 'model', 'version']) {
    const previous = state[key]; state[key] = "changed";
    assert.notEqual(await buildAcceptanceCacheIdentity(input), original, key);
    state[key] = previous;
  }
  assert.notEqual(await buildAcceptanceCacheIdentity({ ...input, targetWordCount: 9000 }), original);
  assert.notEqual(await buildAcceptanceCacheIdentity({ ...input, repairReviewBaseline: { blockingIssues: [], missingObligations: [], repairDirectives: [] } }), original);
  const { StyleCompiler } = require('../../dist/services/styleEngine/StyleCompiler');
  const compiledBlocks = new StyleCompiler().compile({ styleProfile: { narrativeRules: {}, characterRules: {}, languageRules: {}, rhythmRules: {} },
    antiAiRules: [{ id: 'r', name: '规则', type: 'forbidden', enabled: true, severity: 'high', autoRewrite: false, promptInstruction: '禁止总结' }] });
  const enabledContext = { styleContext: { compiledBlocks }, postGenerationStyleReviewEnabled: true };
  const enabledIdentity = await buildAcceptanceCacheIdentity({ ...input, contextPackage: enabledContext });
  const bookContext = { ...enabledContext, bookContract: { narrativePov: 'third_person' } };
  const thirdPersonIdentity = await buildAcceptanceCacheIdentity({ ...input, contextPackage: bookContext });
  assert.notEqual(thirdPersonIdentity, enabledIdentity);
  assert.notEqual(await buildAcceptanceCacheIdentity({ ...input, contextPackage: {
    ...bookContext, bookContract: { narrativePov: 'first_person' },
  } }), thirdPersonIdentity, 'book perspective is part of both the rendered context and cache identity');
  assert.notEqual(await buildAcceptanceCacheIdentity({ ...input, contextPackage: { ...enabledContext, postGenerationStyleReviewEnabled: false } }), enabledIdentity);
  compiledBlocks.contract.meta.antiAiRulePolicies = [{ id: 'r', name: '规则', type: 'forbidden', severity: 'high', autoRewrite: true }];
  assert.notEqual(await buildAcceptanceCacheIdentity({ ...input, contextPackage: enabledContext }), enabledIdentity);
  const beforeCues = await buildAcceptanceCacheIdentity({ ...input, contextPackage: enabledContext });
  compiledBlocks.contract.meta.antiAiRulePolicies[0].detectPatterns = ["new cue"];
  assert.notEqual(await buildAcceptanceCacheIdentity({ ...input, contextPackage: enabledContext }), beforeCues);
  enabledContext.styleSignalPolicy = require('../../../shared/dist/types/styleEngine.js').createStyleSignalPolicy();
  const scanIdentity = await buildAcceptanceCacheIdentity({ ...input, contextPackage: enabledContext });
  assert.notEqual(scanIdentity, enabledIdentity);
  enabledContext.styleSignalPolicy.longSentenceCharacters = 90;
  assert.notEqual(await buildAcceptanceCacheIdentity({ ...input, contextPackage: enabledContext }), scanIdentity);
  const thresholdIdentity = await buildAcceptanceCacheIdentity({ ...input, contextPackage: enabledContext });
  enabledContext.styleSignalPolicy.transitionTerms.push('因此可以认为');
  assert.notEqual(await buildAcceptanceCacheIdentity({ ...input, contextPackage: enabledContext }), thresholdIdentity,
    'zero findings cannot hide policy changes from cache identity');
});

test('acceptance receives the mission length when chapter metadata has no target', async () => {
  const h = fixture();
  let received;
  const { ChapterQualityGateService } = loadRuntimeSource('ChapterQualityGateService.ts', {
    '../../../db/prisma': { prisma: {} },
    './ChapterAcceptanceAssessmentService': {},
    './chapterRuntimePackageBuilders': { hashContent: () => 'hash', rememberCacheValue: () => {} },
  });
  const gate = new ChapterQualityGateService({ acceptanceAssessmentService: { assess: async input => {
    received = input;
    return { assessment: { riskTags: [], blockingIssues: [] } };
  } } });
  await gate.runAcceptanceGate({ ...h.input, contextPackage: { ...h.input.contextPackage, chapterWriteContext: { chapterMission: { targetWordCount: 3200 } } } });
  assert.equal(received.targetWordCount, 3200);
});
