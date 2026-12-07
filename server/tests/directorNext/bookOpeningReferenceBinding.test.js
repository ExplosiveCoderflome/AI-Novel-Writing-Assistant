const test = require("node:test");
const assert = require("node:assert/strict");
const { loadRuntimeSource } = require("../novelProduction/sourceHarness.cjs");
const { createEmptyOpeningBrief, isOpeningBriefLaunchable } = require("../../dist/app/director/bookOpeningAgent/brief");
const { launchBookOpeningSchema } = require("@ai-novel/shared/types/director/bookOpeningAgent");

function harness() {
  const launched = [], saved = [], reads = [];
  const errors = { AppError: class AppError extends Error {} };
  const reference = loadRuntimeSource("../../../app/director/bookOpeningAgent/reference.ts", {
    "../../../middleware/errorHandler": errors,
    "../../../services/novel/NovelReferenceService": { novelReferenceService: {
      getAnalysisSummaryMeta: async id => {
        reads.push(id);
        return ["ref-A", "ref-B"].includes(id)
          ? { id, documentTitle: `Book ${id.slice(-1)}`, title: "Analysis" } : null;
      },
    } },
  });
  const { launchBookFromOpeningSession } = loadRuntimeSource("../../../app/director/bookOpeningAgent/launch.ts", {
    "../../../middleware/errorHandler": errors,
    "./reference": reference,
    "./brief": { isOpeningBriefLaunchable },
    "../newBook": { launchNewDirectorBook: async request => {
      launched.push(request);
      return { novel: { id: "new-book", title: request.title }, workflowTaskId: "run" };
    } },
  });
  const brief = {
    ...createEmptyOpeningBrief("en"), workingTitle: "New novel", logline: "A clerk solves a grain theft.",
    referenceBookAnalysisId: "ref-A", referenceBookTitle: "Book A",
    referenceClosenessMode: "same_genre_skeleton", referenceCarryoverSummary: "Old reference plan A",
  };
  return { launched, saved, reads, brief, ...reference,
    launch: (overrides, selectedBrief = brief) => launchBookFromOpeningSession({
      db: { agentConversationTurn: { update: async input => saved.push(JSON.parse(input.data.resultPayloadJson)) } },
      sessionId: "session", latestCompletedTurnId: "turn",
      latestPayload: { brief: selectedBrief, quickReplies: [], readyToLaunch: true, missingNotes: [] },
      conversationSummary: "", overrides: launchBookOpeningSchema.parse(overrides),
    }),
  };
}

test("launch schema preserves an explicit reference and null detach", () => {
  assert.equal(launchBookOpeningSchema.parse({ referenceBookAnalysisId: null }).referenceBookAnalysisId, null);
  assert.equal(launchBookOpeningSchema.parse({ referenceBookAnalysisId: "ref-B" }).referenceBookAnalysisId, "ref-B");
});

for (const id of [null, ""]) test(`detach ${JSON.stringify(id)} applies at launch without another chat turn`, async () => {
  const h = harness(); await h.launch({ referenceBookAnalysisId: id });
  assert.equal(h.launched[0].referenceBookAnalysisId, undefined);
  assert.equal(h.launched[0].referenceClosenessMode, undefined);
  assert.doesNotMatch(h.launched[0].idea, /Book A|Old reference plan A/);
  assert.equal(h.saved[0].brief.referenceBookAnalysisId, null);
  assert.equal(h.saved[0].brief.referenceBookTitle, "");
  assert.equal(h.saved[0].brief.referenceCarryoverSummary, "");
  assert.deepEqual(h.reads, []);
});

test("switching references verifies the selected analysis and persists its mode and title", async () => {
  const h = harness(); await h.launch({ referenceBookAnalysisId: "ref-B", referenceClosenessMode: "structure_only" });
  assert.deepEqual(h.reads, ["ref-B"]);
  assert.equal(h.launched[0].referenceBookAnalysisId, "ref-B");
  assert.equal(h.launched[0].referenceClosenessMode, "structure_only");
  assert.match(h.launched[0].idea, /Book B/);
  assert.doesNotMatch(h.launched[0].idea, /Book A|Old reference plan A/);
  assert.equal(h.saved[0].brief.referenceBookTitle, "Book B");
  assert.equal(h.saved[0].brief.referenceClosenessMode, "structure_only");
});

test("unavailable reference cannot create a novel or fall back to the old reference", async () => {
  const h = harness();
  await assert.rejects(h.launch({ referenceBookAnalysisId: "missing" }), /参考拆书不可用/);
  assert.equal(h.launched.length, 0); assert.equal(h.saved.length, 0);
});

test("omitting the override preserves the verified saved binding; original opening stays opt-in", async () => {
  const bound = harness(); await bound.launch({});
  assert.equal(bound.launched[0].referenceBookAnalysisId, "ref-A");
  assert.match(bound.launched[0].idea, /Old reference plan A/);
  const original = harness(); await original.launch({}, { ...original.brief,
    referenceBookAnalysisId: null, referenceBookTitle: "", referenceClosenessMode: null, referenceCarryoverSummary: "" });
  assert.deepEqual(original.reads, []);
  assert.equal(original.launched[0].referenceBookAnalysisId, undefined);
});

test("chat reference resolution clears a prior carryover summary when the binding or mode changes", async () => {
  const h = harness();
  const changed = await h.resolveOpeningReferenceBrief(h.brief, { referenceClosenessMode: "structure_only" });
  assert.equal(changed.brief.referenceClosenessMode, "structure_only");
  assert.equal(changed.brief.referenceCarryoverSummary, "");
  const detached = await h.resolveOpeningReferenceBrief(h.brief, { referenceBookAnalysisId: null });
  assert.equal(detached.binding, null);
  assert.equal(detached.brief.referenceCarryoverSummary, "");
});
