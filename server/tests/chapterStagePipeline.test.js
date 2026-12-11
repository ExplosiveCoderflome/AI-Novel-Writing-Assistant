const test = require("node:test");
const assert = require("node:assert/strict");

const {
  BUILTIN_CHAPTER_ROUTE_PROFILES,
  resolveChapterRouteProfile,
  expandRouteStages,
  runChapterStagePipeline,
} = require("../dist/services/novel/runtime/pipeline");

function createStubDeps(overrides = {}) {
  const calls = [];
  let savedContent = overrides.initialContent ?? "";
  const deps = {
    validateRequest: (input) => ({ ...input }),
    ensureNovelCharacters: async () => { calls.push("ensure_characters"); },
    assemble: async () => {
      calls.push("assemble");
      return {
        novel: { id: "n1", title: "测试小说" },
        chapter: { id: "c1", title: "第一章", order: 1, content: savedContent, expectation: null },
        contextPackage: { chapter: { order: 1 }, styleContext: null },
      };
    },
    generateDraftFromWriter: async () => {
      calls.push("writer");
      return { content: overrides.writerContent ?? "生成的初稿正文。" };
    },
    saveDraftAndArtifacts: async (_n, _c, content, state) => {
      savedContent = content;
      calls.push(`save:${state}`);
    },
    finalizeChapterContent: async ({ content }) => {
      calls.push("accept");
      return {
        finalContent: content,
        needsRepair: overrides.needsRepair ?? false,
        runtimePackage: {
          novelId: "n1",
          chapterId: "c1",
          context: { styleContext: null },
          audit: {
            score: { coherence: 88, pacing: 85, repetition: 86, engagement: 84, voice: 85, overall: 86, ...(overrides.score ?? {}) },
            hasBlockingIssues: overrides.hasBlockingIssues ?? false,
            openIssues: overrides.openIssues ?? [],
            reports: [],
          },
          meta: {
            acceptanceStatus: overrides.acceptanceStatus ?? "accepted",
            continuePolicy: overrides.continuePolicy ?? "continue",
            riskTags: [],
            repairDirectives: [],
          },
          timelineCheck: { status: "passed" },
        },
      };
    },
    commitFinalizedChapterContent: async () => { calls.push("commit"); },
    syncFinalChapterArtifacts: async (_n, _c, content) => {
      calls.push("reconcile");
      return { status: "completed", contentHash: content, completedArtifacts: ["artifact_delta"] };
    },
    markChapterGenerationState: async (_id, state) => { calls.push(`mark:${state}`); },
    markChapterNeedsRepair: async () => { calls.push("mark:needs_repair"); },
  };
  return { deps, calls, getSavedContent: () => savedContent };
}

test("route profile resolution supports standard, fast_draft, imitation, and manual routes", () => {
  assert.equal(resolveChapterRouteProfile({}).id, "standard");
  assert.equal(resolveChapterRouteProfile({ executionCostMode: "fast" }).id, "fast_draft");
  assert.equal(resolveChapterRouteProfile({ routeId: "imitation" }).id, "imitation");
  assert.equal(resolveChapterRouteProfile({ routeId: "manual_review" }).defaults?.autoRepair, false);
  assert.deepEqual(
    expandRouteStages({
      ...BUILTIN_CHAPTER_ROUTE_PROFILES.standard,
      extensions: {
        before: { draft: ["scene_rehearsal"] },
        after: { draft: ["emotion_arc_check", "voice_polish"] },
      },
    }),
    ["prepare", "scene_rehearsal", "draft", "emotion_arc_check", "voice_polish", "review_and_repair", "commit", "reconcile"],
  );
});

test("pluggable custom stages inject before and after draft without modifying core runner", async () => {
  const { deps, calls } = createStubDeps({ writerContent: "原始初稿。" });
  const customStages = [
    {
      id: "pre_draft_scene_sim",
      async execute(state) {
        calls.push("stage:pre_draft_scene_sim");
        state.extensions.sceneBeat = "雨夜对峙";
      },
    },
    {
      id: "post_draft_polish",
      async execute(state) {
        calls.push("stage:post_draft_polish");
        state.content = `${state.content}（已注入:${state.extensions.sceneBeat}）`;
      },
    },
  ];
  const result = await runChapterStagePipeline({
    deps,
    novelId: "n1",
    chapterId: "c1",
    options: {
      routeProfile: {
        ...BUILTIN_CHAPTER_ROUTE_PROFILES.standard,
        id: "custom_experimental",
        extensions: {
          before: { draft: ["pre_draft_scene_sim"] },
          after: { draft: ["post_draft_polish"] },
        },
      },
      customStages,
    },
  });

  assert.equal(result.pass, true);
  assert.equal(result.routeId, "custom_experimental");
  assert.deepEqual(
    result.stageTrace.map((entry) => entry.stageId),
    ["prepare", "pre_draft_scene_sim", "draft", "post_draft_polish", "review_and_repair", "commit", "reconcile"],
  );
  assert.ok(calls.indexOf("stage:pre_draft_scene_sim") < calls.indexOf("writer"));
  assert.ok(calls.indexOf("writer") < calls.indexOf("stage:post_draft_polish"));
  assert.ok(calls.indexOf("stage:post_draft_polish") < calls.indexOf("accept"));
  assert.equal(result.artifactSyncResult.contentHash, "原始初稿。（已注入:雨夜对峙）");
});

test("manual_review route skips draft and never attempts repair on failing chapter", async () => {
  const { deps, calls } = createStubDeps({
    initialContent: "作者已保存的正文。",
    acceptanceStatus: "repairable",
    continuePolicy: "repair_once",
    hasBlockingIssues: true,
    score: { overall: 68 },
  });
  const result = await runChapterStagePipeline({
    deps,
    novelId: "n1",
    chapterId: "c1",
    options: { routeId: "manual_review" },
  });

  assert.equal(result.pass, false);
  assert.equal(result.routeId, "manual_review");
  assert.equal(calls.includes("writer"), false);
  assert.equal(result.retryCountUsed, 0);
  assert.deepEqual(
    result.stageTrace.map((entry) => `${entry.stageId}:${entry.status}`),
    ["prepare:executed", "review_and_repair:executed", "commit:executed", "reconcile:executed"],
  );
});

test("unregistered stage in custom route fails fast before invoking any model", async () => {
  const { deps, calls } = createStubDeps();
  await assert.rejects(
    () => runChapterStagePipeline({
      deps,
      novelId: "n1",
      chapterId: "c1",
      options: {
        routeProfile: {
          id: "broken_route",
          description: "missing stage",
          stages: ["prepare", "nonexistent_stage", "commit"],
        },
      },
    }),
    /unregistered stage "nonexistent_stage"/,
  );
  assert.deepEqual(calls, []);
});
