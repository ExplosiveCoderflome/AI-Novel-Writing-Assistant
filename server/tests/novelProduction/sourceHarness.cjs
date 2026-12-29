const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript-legacy");

// Isolated source loads of chapter writer/runtime files now import the invocation-chain helpers.
const invocationChainPassthrough = {
  runWithInvocationChain: (run) => run(),
  runWithCapturedInvocationChain: (_chain, run) => run(),
  getCurrentInvocationChain: () => null,
};

// Only explicit doubles can cross the module boundary: no production DB or LLM imports.
function loadRuntimeSource(filename, imports) {
  const sourcePath = path.resolve(__dirname, "../../src/services/novel/runtime", filename);
  const source = ts.transpileModule(fs.readFileSync(sourcePath, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName: sourcePath,
  }).outputText;
  const exports = {};
  const evaluate = vm.runInThisContext(
    `(function(require, exports) {\n${source}\n})`, { filename: sourcePath },
  );
  evaluate((id) => {
    if (!Object.hasOwn(imports, id)) throw new Error(`Unmocked production dependency: ${id}`);
    return imports[id];
  }, exports);
  return exports;
}

function createPipelineHarness({
  content = "original draft",
  scores = [90],
  repairError,
  repairContent = "repair candidate",
  repairMetadata = {},
  acceptanceMeta = {},
  acceptanceAssessment,
  recheckAssessment,
  auditHasBlockingIssues = false,
  timelineStatus,
  stopAt,
  artifactSyncStatus = "completed",
  completedArtifacts,
  reviewRetrySummary,
  evaluate,
} = {}) {
  const events = [];
  const committedContents = [];
  const syncedContents = [];
  const reviewBaselines = [];
  const styleBaselines = [];
  let persisted = content;
  let reviewIndex = 0;
  let budget = 0;
  let approved = false;
  let finalizedResult;
  const selectionModule = loadRuntimeSource("selection/ChapterRepairCandidateSelection.ts", {
    "node:crypto": { createHash: require("node:crypto").createHash },
  });
  const repairEligibilityModule = loadRuntimeSource("repair/ChapterRepairEligibility.ts", {
    "@ai-novel/shared/types/creativeCarryoverContract": require("@ai-novel/shared/types/creativeCarryoverContract"),
  });
  const proseQualityModule = loadRuntimeSource("proseQuality/ProseQualityDetector.ts", {});
  const decisionModule = loadRuntimeSource("decision/chapterDecisionEngine.ts", {
    "../../director/reference/AdaptationProperNounCheck": require("../../dist/services/novel/director/reference/AdaptationProperNounCheck.js"),
    "../../../styleEngine/styleGenerationSanitizer": { detectForbiddenStyleEntities: () => [] },
    "../proseQuality": proseQualityModule,
    "../repair/ChapterRepairEligibility": repairEligibilityModule,
    "../selection/ChapterRepairCandidateSelection": selectionModule,
  });
  const artifactSyncResultModule = {
    ChapterArtifactSyncBoundaryError: class extends Error {
      constructor(result) { super(result.reason); this.result = result; }
    },
  };
  const routeProfilesModule = loadRuntimeSource("pipeline/routeProfiles.ts", {});
  const stageRegistryModule = loadRuntimeSource("pipeline/stageRegistry.ts", {});
  const builtinStagesModule = loadRuntimeSource("pipeline/builtinStages.ts", {
    "node:crypto": { createHash: require("node:crypto").createHash },
    "../decision": decisionModule,
    "../acceptance": {
      currentChapterReviewRetryBudget: () => reviewRetrySummary ? { loadSummary: async () => ({ ...reviewRetrySummary }) } : undefined,
      buildInitialAcceptanceContextFingerprint: () => "harness-initial-acceptance-fingerprint",
    },
    "../artifactSync/ChapterArtifactSyncResult": artifactSyncResultModule,
    "../chapterEmptyContentError": { assertChapterContentNotEmpty: (value) => value, isChapterEmptyContentError: () => false },
    "../../chapterPatchRepairService": { ChapterPatchRepairFailedError: class extends Error {} },
    "../repair/chapterRepairRuntime": {
      runChapterRepairText: async () => {
        events.push("repair");
        if (repairError) throw repairError;
        return { content: repairContent, ...repairMetadata };
      },
    },
  });
  const stageRunnerModule = loadRuntimeSource("pipeline/stageRunner.ts", {
    "./builtinStages": builtinStagesModule,
    "./routeProfiles": routeProfilesModule,
    "./stageRegistry": stageRegistryModule,
  });
  const { runPipelineChapterWithRuntime } = loadRuntimeSource("chapterRuntimePipeline.ts", {
    "./pipeline": {
      ...routeProfilesModule,
      ...stageRegistryModule,
      ...builtinStagesModule,
      ...stageRunnerModule,
    },
    "./artifactSync/ChapterArtifactSyncResult": artifactSyncResultModule,
    "../../../llm/compatibility": invocationChainPassthrough,
  });
  const deps = {
    loadFinalizedChapterResult: async () => finalizedResult && { content: persisted, result: finalizedResult },
    persistFinalizedChapterResult: async (_novel, _chapter, value, result) => {
      assertFinalContent(value);
      events.push("finalized_checkpoint");
      finalizedResult = JSON.parse(JSON.stringify(result));
    },
    validateRequest: () => ({}),
    ensureNovelCharacters: async () => {},
    assemble: async () => ({ novel: { title: "Novel" }, chapter: { title: "Chapter", content: persisted }, contextPackage: {} }),
    generateDraftFromWriter: async () => { events.push("writer"); return { content: "generated draft" }; },
    saveDraftAndArtifacts: async (_novel, _chapter, value) => {
      persisted = value;
      events.push("save");
      if (stopAt === "after_save") throw new Error("after_save");
    },
    finalizeChapterContent: async ({ content: value, repairReviewBaseline, styleRewriteBaseline }) => {
      reviewBaselines.push(repairReviewBaseline);
      styleBaselines.push(styleRewriteBaseline);
      events.push("acceptance");
      if (stopAt === "recheck" && reviewIndex > 0) throw new Error("recheck");
      const score = scores[Math.min(reviewIndex++, scores.length - 1)];
      const evaluation = {
        finalContent: value,
        runtimePackage: {
          novelId: "n", chapterId: "c",
          audit: { score: { coherence: score, repetition: score, engagement: score, overall: score }, openIssues: [], reports: [], hasBlockingIssues: auditHasBlockingIssues },
          context: {}, meta: { acceptanceStatus: score >= 80 ? "accepted" : "repairable", ...acceptanceMeta },
          styleReview: { report: null, autoRewritten: false, originalContent: null },
          ...(timelineStatus ? { timelineCheck: { status: timelineStatus } } : {}),
        },
        needsRepair: score < 80,
        ...(acceptanceAssessment ? { acceptanceResult: { assessment: reviewIndex > 1 && recheckAssessment ? recheckAssessment : acceptanceAssessment } } : {}),
      };
      return evaluate ? evaluate(evaluation, { content: value, index: reviewIndex - 1 }) : evaluation;
    },
    commitFinalizedChapterContent: async ({ evaluation }) => {
      events.push("terminal_commit");
      committedContents.push(evaluation.finalContent);
    },
    markChapterGenerationState: async (_id, state) => {
      events.push(state);
      if (state === "approved") approved = true;
    },
    markChapterNeedsRepair: async () => events.push("needs_repair"),
    syncFinalChapterArtifacts: async (_novel, _chapter, value) => {
      events.push("artifact_sync");
      syncedContents.push(value);
      if (stopAt === "artifact_sync") throw new Error("artifact_sync");
      return {
        status: artifactSyncStatus,
        contentHash: value,
        completedArtifacts: completedArtifacts ?? (artifactSyncStatus === "completed" ? ["artifact_delta"] : []),
        reason: artifactSyncStatus === "completed" ? undefined : `artifact sync ${artifactSyncStatus}`,
      };
    },
  };
  function assertFinalContent(value) {
    if (value !== persisted) throw new Error("checkpoint must describe the retained saved draft");
  }
  return {
    events,
    reviewBaselines,
    styleBaselines,
    get content() { return persisted; },
    get budget() { return budget; },
    get approved() { return approved; },
    get committedContents() { return [...committedContents]; },
    get syncedContents() { return [...syncedContents]; },
    resume: () => { stopAt = undefined; artifactSyncStatus = "completed"; },
    run: (options = {}, hooks = {}) => runPipelineChapterWithRuntime(deps, "n", "c", options, {
      onRetryConsumed: async () => { budget++; }, ...hooks,
    }),
  };
}

module.exports = { loadRuntimeSource, createPipelineHarness, invocationChainPassthrough };
