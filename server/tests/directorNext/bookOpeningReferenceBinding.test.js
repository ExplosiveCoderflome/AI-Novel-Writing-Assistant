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
    "@ai-novel/shared/types/novelDirector": require("@ai-novel/shared/types/novelDirector"),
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

test("the real conversation stream finishes only after a delayed brief commit or persisted failure", async t => {
  for (const failCommit of [false, true]) await t.test(failCommit ? "failed commit" : "successful commit", async () => {
    const entered = Promise.withResolvers(), release = Promise.withResolvers(), terminal = Promise.withResolvers();
    const events = [];
    let row;
    const errors = {AppError: class AppError extends Error {}};
    const {agentReplyLive} = loadRuntimeSource("../../../modules/agentConversation/AgentReplyLive.ts", {
      "@langchain/core/output_parsers": {parsePartialJson: JSON.parse},
      "../../llm/reasoning": {ThinkTagStreamFilter: class {}},
      "../../platform/llm/live/LlmLiveBroker": {COMPLETED_SESSION_RETENTION_MS: 1, llmLiveBroker: {subscribe: () => () => {}}},
    });
    const conversation = loadRuntimeSource("../../../modules/agentConversation/index.ts", {
      "../../middleware/errorHandler": errors, "./AgentReplyLive": {agentReplyLive},
      "./http/streamReply": {}, "./discussionHistory": {recentAgentDiscussion: () => []},
    });
    const db = {agentConversationTurn: {
      findMany: async () => row ? [{...row}] : [],
      create: async ({data}) => (row = {...data, createdAt: new Date(), replyText: null, resultPayloadJson: null}),
      updateMany: async ({data}) => { Object.assign(row, data); return {count: 1}; },
    }, $transaction: async callback => {
      let staged;
      await callback({agentConversationTurn: {updateMany: async ({data}) => {staged = data; return {count: 1};}}});
      entered.resolve();
      await release.promise;
      if (failCommit) throw Error("injected commit failure");
      Object.assign(row, staged);
      events.push("committed");
    }};
    const brief = require("../../dist/app/director/bookOpeningAgent/brief");
    const {BookOpeningAgentService} = loadRuntimeSource("../../../app/director/bookOpeningAgent/service.ts", {
      zod: require("zod"), "../../../db/prisma": {prisma: db}, "../../../middleware/errorHandler": errors,
      "../../../modules/agentConversation": conversation, "../../../modules/director": {artifactContentHash: () => "hash"},
      "../../../llm/usageTracking": {runWithLlmUsageTracking: (_, run) => run()},
      "../../../prompting/core/promptRunner": {streamStructuredPrompt: async () => ({stream: (async function* () {})(),
        complete: Promise.resolve({output: {replyText: "方案就绪", brief: {workingTitle: "小店", logline: "修表匠最后的选择"}, readyToLaunch: true, quickReplies: [], missingNotes: []}})})},
      "../../../prompting/prompts/novel/director/bookOpeningAgent.prompt": {bookOpeningAgentPrompt: {}},
      "../../../services/settings/LLMSelectionSettingsService": {getLLMSelectionSettings: async () => ({provider: "deepseek", model: "test"})},
      "../../../services/novel/NovelReferenceService": {},
      "./brief": {...brief, loadOpeningCatalog: async () => ({genres: [], storyModes: []})}, "./launch": {},
      "./reference": {resolveOpeningReferenceBrief: async value => ({brief: value, binding: null})},
    });
    const service = new BookOpeningAgentService(db);
    const receipt = await service.sendMessage("session", {requestId: "turn", requestText: "一个修表匠的故事"});
    agentReplyLive.subscribe(receipt.turnId, frame => {if (frame.done) {events.push("done"); terminal.resolve();}});
    await entered.promise;
    assert.deepEqual(events, []);
    assert.equal((await service.getSession("session")).brief, null);
    release.resolve();
    await terminal.promise;
    if (failCommit) {
      assert.equal(row.status, "failed");
      assert.equal((await service.getSession("session")).brief, null);
      assert.deepEqual(events, ["done"]);
    } else {
      assert.deepEqual(events, ["committed", "done"]);
      const state = await service.getSession("session");
      assert.equal(state.readyToLaunch, true);
      assert.equal(state.brief.workingTitle, "小店");
    }
  });
});
