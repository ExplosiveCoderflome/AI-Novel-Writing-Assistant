const test = require("node:test");
const assert = require("node:assert/strict");
const { buildAdaptationCarryover } = require("../fixtures/adaptationCarryover.cjs");
const { loadRuntimeSource } = require("../novelProduction/sourceHarness.cjs");
const { clampOpeningText, createEmptyOpeningBrief, isOpeningBriefLaunchable } = require("../../dist/app/director/bookOpeningAgent/brief");
const { launchBookOpeningSchema } = require("@ai-novel/shared/types/director/bookOpeningAgent");

function harness({ generateCarryover = async input => ({ status: "ready", contract: buildAdaptationCarryover({
  bookAnalysisId: input.bookAnalysisId, closenessMode: input.closenessMode, adopted: false,
}) }) } = {}) {
  const launched = [], saved = [], reads = [], generationInputs = [];
  const errors = { AppError: class AppError extends Error {} };
  const reference = loadRuntimeSource("../../../app/director/bookOpeningAgent/reference.ts", {
    "@ai-novel/shared/types/director/bookOpeningAgent": require("@ai-novel/shared/types/director/bookOpeningAgent"),
    "./brief": { clampOpeningText },
    "../../../middleware/errorHandler": errors,
    "../../../services/novel/NovelReferenceService": { novelReferenceService: {
      getAnalysisSummaryMeta: async id => {
        reads.push(id);
        if (id === "ref-emoji") {
          return { id, documentTitle: `${"书".repeat(199)}🔥超长标题`, title: "Analysis" };
        }
        return ["ref-A", "ref-B"].includes(id)
          ? { id, documentTitle: `Book ${id.slice(-1)}`, title: "Analysis" } : null;
      },
    } },
  });
  const { launchBookFromOpeningSession } = loadRuntimeSource("../../../app/director/bookOpeningAgent/launch.ts", {
    "@ai-novel/shared/types/novelDirector": require("@ai-novel/shared/types/novelDirector"),
    "@ai-novel/shared/types/chapterLengthControl": require("@ai-novel/shared/types/chapterLengthControl"),
    "@ai-novel/shared/types/writingLanguageDefaults": require("@ai-novel/shared/types/writingLanguageDefaults"),
    "../../../middleware/errorHandler": errors,
    "../../../services/novel/director/reference": { creativeCarryoverContractService: {
      generate: async input => { generationInputs.push(input); return generateCarryover(input); },
    } },
    "../../../services/settings/LLMSelectionSettingsService": {
      getLLMSelectionSettings: async () => ({ provider: "deepseek", model: "default-model" }),
    },
    "./reference": reference,
    "./brief": { isOpeningBriefLaunchable },
    "./trial": {
      formatTrialPreferenceForLaunch: () => ({ styleToneTags: [], ideaGuidanceLine: "" }),
      listOpeningTrialScenes: async () => ({ trialScenes: [], adoptedTrialPreference: null }),
      toTrialPreference: value => value,
    },
    "../bookGoal": {
      buildFallbackBookGoalFromStatement: () => null,
      buildOpeningBriefBookGoalContext: () => "",
      organizeBookGoalFromInput: async () => null,
    },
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
  return { launched, saved, reads, generationInputs, brief, ...reference,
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
  assert.deepEqual(h.generationInputs, []);
});

test("switching references verifies the selected analysis and persists its mode and title", async () => {
  const h = harness(); await h.launch({
    referenceBookAnalysisId: "ref-B", referenceClosenessMode: "structure_only",
    writingLanguage: "zh-CN", provider: "openai", model: "selected-model",
  });
  assert.deepEqual(h.reads, ["ref-B"]);
  assert.equal(h.launched[0].referenceBookAnalysisId, "ref-B");
  assert.equal(h.launched[0].referenceClosenessMode, "structure_only");
  assert.match(h.launched[0].idea, /Book B/);
  assert.doesNotMatch(h.launched[0].idea, /Book A|Old reference plan A/);
  assert.equal(h.saved[0].brief.referenceBookTitle, "Book B");
  assert.equal(h.saved[0].brief.referenceClosenessMode, "structure_only");
  assert.deepEqual(h.generationInputs, [{
    bookAnalysisId: "ref-B", closenessMode: "structure_only", mode: "adaptation",
    writingLanguage: "zh-CN", provider: "openai", model: "selected-model",
  }]);
  assert.deepEqual(h.launched[0].creativeCarryoverContract, buildAdaptationCarryover({
    bookAnalysisId: "ref-B", closenessMode: "structure_only", adopted: true,
  }));
});

test("insufficient material and generation errors keep the saved reference plan and allow launch", async t => {
  const warn = t.mock.method(console, "warn", () => {});
  const outcomes = [
    async () => ({ status: "insufficient_material", missingSectionTitles: ["情节结构"] }),
    async () => { throw new Error("model unavailable"); },
  ];
  for (const generateCarryover of outcomes) {
    const h = harness({ generateCarryover });
    const launched = await h.launch({});
    assert.equal(launched.novelId, "new-book");
    assert.equal(h.saved[0].launchedNovelId, "new-book");
    assert.equal(h.launched[0].referenceBookAnalysisId, "ref-A");
    assert.match(h.launched[0].idea, /Old reference plan A/);
    assert.equal(h.launched[0].creativeCarryoverContract, undefined);
    assert.deepEqual(h.generationInputs, [{
      bookAnalysisId: "ref-A", closenessMode: "same_genre_skeleton", mode: "adaptation",
      writingLanguage: "en", provider: "deepseek", model: "default-model",
    }]);
  }
  assert.equal(warn.mock.callCount(), 2);
});

test("unavailable reference cannot create a novel or fall back to the old reference", async () => {
  const h = harness();
  await assert.rejects(h.launch({ referenceBookAnalysisId: "missing" }), /参考拆书不可用/);
  assert.equal(h.launched.length, 0); assert.equal(h.saved.length, 0);
});

test("a short-story brief does not generate a long-novel carryover contract", async () => {
  const h = harness();
  await assert.rejects(h.launch({}, { ...h.brief, narrativeForm: "short_story" }), /转到短篇创作/);
  assert.deepEqual(h.generationInputs, []);
  assert.deepEqual(h.launched, []);
});

test("omitting the override preserves the verified saved binding; original opening stays opt-in", async () => {
  const bound = harness(); await bound.launch({});
  assert.equal(bound.launched[0].referenceBookAnalysisId, "ref-A");
  assert.match(bound.launched[0].idea, /Old reference plan A/);
  const original = harness(); await original.launch({}, { ...original.brief,
    referenceBookAnalysisId: null, referenceBookTitle: "", referenceClosenessMode: null, referenceCarryoverSummary: "" });
  assert.deepEqual(original.reads, []);
  assert.deepEqual(original.generationInputs, []);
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
  const emojiRes = await h.resolveOpeningReferenceBrief(h.brief, { referenceBookAnalysisId: "ref-emoji" });
  assert.ok(emojiRes.brief.referenceBookTitle.length <= 200);
  assert.equal(/[\uD800-\uDBFF]$/.test(emojiRes.brief.referenceBookTitle), false);
});

test("the real conversation stream finishes only after a delayed brief commit or persisted failure", async t => {
  t.mock.method(console, "error", () => {});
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
      "node:crypto": require("node:crypto"),
      "@ai-novel/shared/types/agentConversation/turn": require("@ai-novel/shared/types/agentConversation/turn"),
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
    const history = require("../../dist/app/director/bookOpeningAgent/history");
    const {BookOpeningAgentService} = loadRuntimeSource("../../../app/director/bookOpeningAgent/service.ts", {
      zod: require("zod"), "../../../db/prisma": {prisma: db}, "../../../middleware/errorHandler": errors,
      "../../../modules/agentConversation": conversation, "../../../modules/director": {artifactContentHash: () => "hash"},
      "../../../modules/assistantSessions": require("../../dist/modules/assistantSessions"),
      "../../../llm/usageTracking": {runWithLlmUsageTracking: (_, run) => run()},
      "../../../llm/invokeTimeout": {resolveDefaultLlmRequestTimeoutMs: () => 60_000},
      "./turnTelemetry": {runBookOpeningObservedTurn: (_meta, run) => run()},
      "../../../prompting/core/promptRunner": {streamStructuredPrompt: async () => ({stream: (async function* () {})(),
        complete: Promise.resolve({output: {replyText: "方案就绪", brief: {workingTitle: "小店", logline: "修表匠最后的选择"}, readyToLaunch: true, quickReplies: [], missingNotes: []}})})},
      "../../../prompting/prompts/novel/director/bookOpeningAgent.prompt": {bookOpeningAgentPrompt: {}, selectBookOpeningAgentPrompt: () => ({})},
      "../../../services/settings/LLMSelectionSettingsService": {getLLMSelectionSettings: async () => ({provider: "deepseek", model: "test"})},
      "../../../services/novel/NovelReferenceService": {},
      "../../../services/novel/personalization": {resolvePreBookAssistantAuthorMemoryText: async () => ""},
      "./brief": {...brief, loadOpeningCatalog: async () => ({genres: [], storyModes: []})}, "./history": history, "./launch": {},
      "../bookGoal": { buildOpeningBriefBookGoalContext: () => "", suggestBookEndingOptionsFromContext: async () => ({ options: [], note: null }) },
      "./reference": {resolveOpeningReferenceBrief: async value => ({brief: value, binding: null})},
      "./trial": { listOpeningTrialScenes: async () => ({ trialScenes: [], adoptedTrialPreference: null }) },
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
      assert.match(row.replyText, /injected commit failure/);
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

test("relaxed over-length model output completes and persists a clamped brief instead of failing the turn", async t => {
  const errMock = t.mock.method(console, "error", () => {});
  const terminal = Promise.withResolvers();
  let row;
  const errors = { AppError: class AppError extends Error {} };
  const { agentReplyLive } = loadRuntimeSource("../../../modules/agentConversation/AgentReplyLive.ts", {
    "@langchain/core/output_parsers": { parsePartialJson: JSON.parse },
    "../../llm/reasoning": { ThinkTagStreamFilter: class {} },
    "../../platform/llm/live/LlmLiveBroker": { COMPLETED_SESSION_RETENTION_MS: 1, llmLiveBroker: { subscribe: () => () => {} } },
  });
  const conversation = loadRuntimeSource("../../../modules/agentConversation/index.ts", {
    "node:crypto": require("node:crypto"),
    "@ai-novel/shared/types/agentConversation/turn": require("@ai-novel/shared/types/agentConversation/turn"),
    "../../middleware/errorHandler": errors, "./AgentReplyLive": { agentReplyLive },
    "./http/streamReply": {}, "./discussionHistory": { recentAgentDiscussion: () => [] },
  });
  const db = {
    agentConversationTurn: {
      findMany: async () => (row ? [{ ...row }] : []),
      create: async ({ data }) => (row = { ...data, createdAt: new Date(), replyText: null, resultPayloadJson: null }),
      updateMany: async ({ data }) => { Object.assign(row, data); return { count: 1 }; },
    },
    $transaction: async callback => {
      await callback({ agentConversationTurn: { updateMany: async ({ data }) => { Object.assign(row, data); return { count: 1 }; } } });
    },
  };
  const brief = require("../../dist/app/director/bookOpeningAgent/brief");
  const history = require("../../dist/app/director/bookOpeningAgent/history");
  const { BOOK_OPENING_FIELD_LIMITS } = require("@ai-novel/shared/types/director/bookOpeningAgent");
  const { BookOpeningAgentService } = loadRuntimeSource("../../../app/director/bookOpeningAgent/service.ts", {
    zod: require("zod"), "../../../db/prisma": { prisma: db }, "../../../middleware/errorHandler": errors,
    "../../../modules/agentConversation": conversation, "../../../modules/director": { artifactContentHash: () => "hash" },
    "../../../modules/assistantSessions": require("../../dist/modules/assistantSessions"),
    "../../../llm/usageTracking": { runWithLlmUsageTracking: (_, run) => run() },
    "../../../llm/invokeTimeout": { resolveDefaultLlmRequestTimeoutMs: () => 60_000 },
    "./turnTelemetry": { runBookOpeningObservedTurn: (_meta, run) => run() },
    "../../../prompting/core/promptRunner": {
      streamStructuredPrompt: async () => ({
        stream: (async function* () {})(),
        complete: Promise.resolve({
          output: {
            replyText: "开书方案已整理完成，右侧可直接查看并立项。",
            brief: {
              workingTitle: "青云旧账",
              logline: "小账房借盐税旧案撬动州府暗网。",
              positioning: "高反转悬疑权谋定位。".repeat(45),
              referenceCarryoverSummary: "保留原书高密度悬念和层层反杀节奏，全面替换为架空漕运衙门与全新人物网。".repeat(55),
            },
            readyToLaunch: true,
            quickReplies: ["", "继续把前三十章的节奏拉紧一点并补充反派布局".repeat(8)],
            missingNotes: [""],
          },
        }),
      }),
    },
    "../../../prompting/prompts/novel/director/bookOpeningAgent.prompt": { bookOpeningAgentPrompt: {}, selectBookOpeningAgentPrompt: () => ({}) },
    "../../../services/settings/LLMSelectionSettingsService": { getLLMSelectionSettings: async () => ({ provider: "deepseek", model: "test" }) },
    "../../../services/novel/NovelReferenceService": {
      novelReferenceService: {
        buildFramingReferenceFromAnalysisId: async () => "参考书提要",
      },
    },
    "../../../services/novel/personalization": {
      resolvePreBookAssistantAuthorMemoryText: async () => "",
    },
    "./brief": { ...brief, loadOpeningCatalog: async () => ({ genres: [], storyModes: [] }) },
    "./history": history,
    "./launch": {},
    "../bookGoal": { buildOpeningBriefBookGoalContext: () => "", suggestBookEndingOptionsFromContext: async () => ({ options: [], note: null }) },
    "./reference": {
      resolveOpeningReferenceBrief: async value => ({
        brief: value,
        binding: { analysisId: "ref-A", title: "示例参考书", closenessMode: "same_genre_skeleton" },
      }),
    },
    "./trial": { listOpeningTrialScenes: async () => ({ trialScenes: [], adoptedTrialPreference: null }) },
  });

  const service = new BookOpeningAgentService(db);
  const receipt = await service.sendMessage("session-overflow", {
    requestId: "turn-overflow",
    requestText: "按参考书来一本漕运查案新书",
    referenceBookAnalysisId: "ref-A",
  });
  agentReplyLive.subscribe(receipt.turnId, frame => { if (frame.done) terminal.resolve(); });
  await terminal.promise;

  assert.equal(errMock.mock.callCount(), 0);
  assert.equal(row.status, "completed");
  const state = await service.getSession("session-overflow");
  assert.equal(state.readyToLaunch, true);
  assert.ok(state.brief);
  assert.equal(state.brief.workingTitle, "青云旧账");
  assert.ok(state.brief.positioning.length <= BOOK_OPENING_FIELD_LIMITS.positioning);
  assert.ok(state.brief.referenceCarryoverSummary.length <= BOOK_OPENING_FIELD_LIMITS.referenceCarryoverSummary);
  assert.equal(state.quickReplies.length, 1);
  assert.ok(state.quickReplies[0].length <= BOOK_OPENING_FIELD_LIMITS.quickReplyItem);
  assert.deepEqual(state.missingNotes, []);
});
