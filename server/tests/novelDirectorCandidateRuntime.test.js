const test = require("node:test");
const assert = require("node:assert/strict");

const {
  NovelDirectorCandidateRuntime,
} = require("../dist/services/novel/director/runtime/novelDirectorCandidateRuntime.js");
const { buildWorkflowSeedPayload } = require("../dist/services/novel/director/runtime/novelDirectorHelpers");
const { readDirectorTaskState, toDirectorTaskDataView } = require("../dist/services/novel/director/state/DirectorStateReader");

test("candidate runtime forces explicit candidate commands past completed-step reuse", async () => {
  let capturedStepInput = null;
  const usageCalls = [];
  const runtime = new NovelDirectorCandidateRuntime({
    workflowService: {
      markTaskFailed: async () => undefined,
    },
    candidateStageService: {},
    directorRuntime: {
      initializeRun: async () => undefined,
    },
    runtimeOrchestrator: {
      runStepModule: async (input) => {
        capturedStepInput = input;
        return input.runner();
      },
    },
    scheduleBackgroundRun: () => undefined,
    withWorkflowTaskUsage: async (workflowTaskId, runner) => {
      usageCalls.push(workflowTaskId);
      return runner();
    },
  });

  const result = await runtime.runWithFailureHandling(
    "task-1",
    async () => ({ batch: { id: "batch-2" } }),
    "candidate_refine",
  );

  assert.deepEqual(result, { batch: { id: "batch-2" } });
  assert.equal(capturedStepInput.module.nodeKey, "candidate_refine");
  assert.equal(capturedStepInput.reuseCompletedStep, false);
  assert.deepEqual(usageCalls, ["task-1"]);
});

test("candidate runtime resumes a candidate-generation retry after the command marks an approval gate", async () => {
  const resumed = [];
  const runtime = new NovelDirectorCandidateRuntime({
    workflowService: {
      markTaskFailed: async () => undefined,
    },
    candidateStageService: {
      generateCandidates: async (input) => {
        resumed.push(input);
        return { batch: { id: "batch-retried" } };
      },
    },
    directorRuntime: {
      initializeRun: async () => undefined,
    },
    runtimeOrchestrator: {},
    scheduleBackgroundRun: (_taskId, runner) => {
      void runner();
    },
    withWorkflowTaskUsage: async (_workflowTaskId, runner) => runner(),
  });

  const handled = await runtime.continueTask("task-candidate-retry", {
    novelId: null,
    status: "running",
    checkpointType: null,
    currentItemKey: "approve_gate",
    directorTaskData: {
      idea: "A young heir uses battlefield simulations to survive a family conspiracy.",
      marketBriefId: "market-brief-1",
      referenceBookAnalysisId: "reference-1",
      referenceBookAnalysisSections: ["plot_structure"],
      referenceClosenessMode: "structure_only",
      provider: "custom_kkrich",
      model: "gpt-5.6-terra",
      temperature: 0.7,
      candidateStage: { mode: "generate" },
      directorSession: { phase: "candidate_selection" },
    },
  });

  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(handled, true);
  assert.equal(resumed.length, 1);
  assert.equal(resumed[0].workflowTaskId, "task-candidate-retry");
  assert.equal(resumed[0].marketBriefId, "market-brief-1");
  assert.equal(resumed[0].referenceBookAnalysisId, "reference-1");
  assert.deepEqual(resumed[0].referenceBookAnalysisSections, ["plot_structure"]);
  assert.equal(resumed[0].referenceClosenessMode, "structure_only");
  assert.equal(resumed[0].provider, "custom_kkrich");
  assert.equal(resumed[0].model, "gpt-5.6-terra");
});

test("reference selection and an adopted carryover survive persisted seed restoration", () => {
  const contract = {
    schemaVersion: 1, mode: "adaptation", closenessMode: "structure_only", adopted: true,
    bookAnalysisId: "ref", documentId: "doc", documentVersionId: "version", documentVersionNumber: 1,
    usedSectionKeys: ["plot_structure"], generatedAt: "2026-12-07T00:00:00.000Z",
    sourceTraits: ["hooks"], bookRealization: ["new world"],
    openingChapters: [1, 2, 3].map(chapterNumber => ({ chapterNumber, direction: "new plot" })),
    basis: [{ sectionKey: "plot_structure", fieldKeys: [], summary: "pacing" }],
    adaptationFocus: { hooks: ["hook"], conflictLoops: ["conflict"], payoffRhythm: ["payoff"], conversionPlan: "new setting" },
    continuationFocus: null,
  };
  const seed = buildWorkflowSeedPayload({ idea: "A new story", referenceBookAnalysisId: "ref",
    referenceBookAnalysisSections: ["plot_structure"], referenceClosenessMode: "structure_only", creativeCarryoverContract: contract });
  const state = readDirectorTaskState({ seedPayloadJson: JSON.stringify(seed) });
  const runtime = new NovelDirectorCandidateRuntime({});
  const restored = runtime.buildCandidateStageBaseRequest("task", toDirectorTaskDataView(state));
  assert.equal(restored.referenceBookAnalysisId, "ref");
  assert.equal(restored.referenceClosenessMode, "structure_only");
  assert.equal(restored.creativeCarryoverContract.adopted, true);
  assert.equal(restored.creativeCarryoverContract.closenessMode, "structure_only");
});

test("candidate snapshots distinguish an unset self-rating from zero through recovery", () => {
  const runtime = new NovelDirectorCandidateRuntime({});
  for (const score of [undefined, 0, 60, 100]) {
    const seed = buildWorkflowSeedPayload({ idea: "A story", resourceReadyScore: score });
    const view = toDirectorTaskDataView(readDirectorTaskState({ seedPayloadJson: JSON.stringify(seed) }));
    assert.equal(view.basicForm.resourceReadyScore, score ?? null);
    const request = runtime.buildCandidateStageBaseRequest("task", view);
    assert.equal(request.resourceReadyScore, score);
    assert.equal(buildWorkflowSeedPayload(request).basicForm.resourceReadyScore, score ?? null);
  }
  const legacy = runtime.buildCandidateStageBaseRequest("task", {
    idea: "A story", resourceReadyScore: 0, basicForm: { resourceReadyScore: 70 },
  });
  assert.equal(legacy.resourceReadyScore, 0);
});
