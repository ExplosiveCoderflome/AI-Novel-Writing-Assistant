const test = require("node:test");
const assert = require("node:assert/strict");
const { loadRuntimeSource } = require("../novelProduction/sourceHarness.cjs");
const carryover = require("@ai-novel/shared/types/creativeCarryoverContract");
const { buildCandidateReferenceContext } = loadRuntimeSource("../director/reference/CandidateReferenceContext.ts", {
  "@ai-novel/shared/types/creativeCarryoverContract": carryover,
  "../../NovelReferenceService.js": { novelReferenceService: {
    buildReferenceFromAnalysisId: async id => id ? "Reference analysis" : "",
  } },
});

test("explicit structure-only mode reaches candidate and resource recommendation context", async () => {
  const context = await buildCandidateReferenceContext({ referenceBookAnalysisId: "ref", referenceClosenessMode: "structure_only" });
  assert.match(context.referenceAnalysisPrompt, /结构借鉴/);
  assert.match(context.promptBlock, /题材与剧情可自由创新/);
  assert.doesNotMatch(context.promptBlock, /必须保持与原书一致的题材赛道/);
});

test("same-genre, continuation and original contexts preserve their own boundaries", async () => {
  const same = await buildCandidateReferenceContext({ referenceBookAnalysisId: "ref" });
  assert.match(same.promptBlock, /同题仿写/);
  const continued = await buildCandidateReferenceContext({ writingMode: "continuation", continuationBookAnalysisId: "ref", referenceClosenessMode: "structure_only" });
  assert.match(continued.promptBlock, /续写来源约束/);
  assert.doesNotMatch(continued.promptBlock, /结构借鉴/);
  const original = await buildCandidateReferenceContext({});
  assert.equal(original.promptBlock, "");
});
