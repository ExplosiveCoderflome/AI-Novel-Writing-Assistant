const test = require("node:test");
const assert = require("node:assert/strict");
const { stubDatabaseMethod } = require("./legacyDirector/databasePorts.js");
require("../dist/app.js");
const { NovelDirectorService } = require("../dist/services/novel/director/NovelDirectorService.js");
const { NovelDirectorConfirmRuntime } = require("../dist/services/novel/director/runtime/novelDirectorConfirmRuntime.js");
const { prisma } = require("../dist/db/prisma.js");
const { novelCreateResourceRecommendationService } = require("../dist/services/novel/NovelCreateResourceRecommendationService.js");
const { writingPlatformProfileService } = require("../dist/modules/novel/writing-platform/application/WritingPlatformProfileService.js");
const promptRunner = require("../dist/prompting/core/promptRunner.js");

test.beforeEach((t) => {
  stubDatabaseMethod(t, prisma.appSetting, "findUnique", async () => null);
});

function buildDirectorInput(overrides = {}) {
  return {
    idea: "A beginner writer wants AI to turn a rough concept into a full novel project.",
    batchId: "batch_dedup_demo",
    round: 1,
    candidate: {
      id: "candidate_dedup_demo",
      workingTitle: "同名项目防重演示",
      logline: "A novice writer watches AI turn one idea into a complete guided project.",
      positioning: "Beginner-friendly AI novel production story",
      sellingPoint: "Low-cognitive-load guidance with a strong completion loop",
      coreConflict: "The writer needs one reliable path instead of conflicting project branches.",
      protagonistPath: "From hesitation to confident long-form completion",
      endingDirection: "The book finally lands because the workflow stops splitting",
      hookStrategy: "Each step removes one blocker and raises one clearer promise",
      progressionLoop: "Choose, confirm, execute, validate, continue",
      whyItFits: "It keeps the workflow concrete and easy for beginners to follow.",
      toneKeywords: ["guided", "clear", "completion"],
      targetChapterCount: 60,
    },
    workflowTaskId: "task_dedup_demo",
    runMode: "auto_to_ready",
    writingMode: "original",
    projectMode: "ai_led",
    narrativePov: "third_person",
    pacePreference: "balanced",
    emotionIntensity: "medium",
    aiFreedom: "medium",
    estimatedChapterCount: 60,
    ...overrides,
  };
}

function buildNovel(id = "novel_dedup_demo") {
  return {
    id,
    title: "同名项目防重演示",
    description: "A deduplicated director-confirm result.",
  };
}

function buildSeedPayloadJson(runMode = "auto_to_ready") {
  return JSON.stringify({
    directorSession: {
      runMode,
      isBackgroundRunning: true,
      lockedScopes: [],
      phase: "story_macro",
    },
  });
}

function buildResumeTargetJson(novelId, taskId) {
  return JSON.stringify({
    route: "/novels/:id/edit",
    novelId,
    taskId,
    stage: "story_macro",
  });
}

test("confirmCandidate reuses an already attached novel instead of creating a duplicate", async (t) => {
  const service = new NovelDirectorService();
  stubDatabaseMethod(t, prisma.novelWorkflowTask, "findUnique", ({ where }) => {
    assert.equal(where.id, "task_dedup_demo");
    return service.workflowService.getTaskByIdWithoutHealing(where.id);
  });
  const originals = {
    bootstrapTask: service.workflowService.bootstrapTask,
    getTaskByIdWithoutHealing: service.workflowService.getTaskByIdWithoutHealing,
    claimAutoDirectorNovelCreation: service.workflowService.claimAutoDirectorNovelCreation,
    getNovelById: service.novelContextService.getNovelById,
    createNovel: service.novelContextService.createNovel,
  };
  let createCalls = 0;
  let claimCalls = 0;
  const runtimeInitializations = [];

  service.workflowService.getTaskByIdWithoutHealing = async () => ({
    id: "task_dedup_demo",
    lane: "auto_director",
    novelId: "novel_existing_demo",
    seedPayloadJson: buildSeedPayloadJson(),
    resumeTargetJson: buildResumeTargetJson("novel_existing_demo", "task_dedup_demo"),
  });
  service.workflowService.claimAutoDirectorNovelCreation = async () => {
    claimCalls += 1;
    throw new Error("claimAutoDirectorNovelCreation should not run when the task already has a novel.");
  };
  service.novelContextService.getNovelById = async (id) => buildNovel(id);
  service.novelContextService.createNovel = async () => {
    createCalls += 1;
    throw new Error("createNovel should not run for an already attached workflow task.");
  };
  service.directorRuntime.initializeRun = async (input) => {
    runtimeInitializations.push(input);
    return null;
  };

  try {
    const result = await service.confirmCandidate(buildDirectorInput());
    assert.equal(result.novel.id, "novel_existing_demo");
    assert.equal(result.workflowTaskId, "task_dedup_demo");
    assert.equal(createCalls, 0);
    assert.equal(claimCalls, 0);
    assert.deepEqual(runtimeInitializations.map((item) => item.novelId), ["novel_existing_demo"]);
  } finally {
    service.workflowService.bootstrapTask = originals.bootstrapTask;
    service.workflowService.getTaskByIdWithoutHealing = originals.getTaskByIdWithoutHealing;
    service.workflowService.claimAutoDirectorNovelCreation = originals.claimAutoDirectorNovelCreation;
    service.novelContextService.getNovelById = originals.getNovelById;
    service.novelContextService.createNovel = originals.createNovel;
  }
});

test("confirmCandidate returns the in-flight novel instead of creating a second project", async (t) => {
  const service = new NovelDirectorService();
  let canonicalTaskRow = null;
  stubDatabaseMethod(t, prisma.novelWorkflowTask, "findUnique", async ({ where }) => {
    assert.equal(where.id, "task_dedup_demo");
    return canonicalTaskRow;
  });
  const originals = {
    bootstrapTask: service.workflowService.bootstrapTask,
    claimAutoDirectorNovelCreation: service.workflowService.claimAutoDirectorNovelCreation,
    getTaskByIdWithoutHealing: service.workflowService.getTaskByIdWithoutHealing,
    getNovelById: service.novelContextService.getNovelById,
    createNovel: service.novelContextService.createNovel,
  };
  let createCalls = 0;
  let pollCalls = 0;
  let waitingForCreation = false;
  const runtimeInitializations = [];

  service.workflowService.bootstrapTask = async () => ({
    id: "task_dedup_demo",
    novelId: null,
    seedPayloadJson: buildSeedPayloadJson(),
    resumeTargetJson: null,
  });
  service.workflowService.claimAutoDirectorNovelCreation = async () => {
    waitingForCreation = true;
    return {
    status: "in_progress",
    task: {
      id: "task_dedup_demo",
      lane: "auto_director",
      novelId: null,
      status: "running",
      lastError: null,
      seedPayloadJson: buildSeedPayloadJson(),
      resumeTargetJson: null,
    },
    };
  };
  service.workflowService.getTaskByIdWithoutHealing = async () => {
    if (waitingForCreation) pollCalls += 1;
    return canonicalTaskRow = {
      id: "task_dedup_demo",
      lane: "auto_director",
      novelId: waitingForCreation ? "novel_existing_demo" : null,
      status: "running",
      lastError: null,
      seedPayloadJson: buildSeedPayloadJson(),
      resumeTargetJson: buildResumeTargetJson("novel_existing_demo", "task_dedup_demo"),
    };
  };
  service.novelContextService.getNovelById = async (id) => buildNovel(id);
  service.novelContextService.createNovel = async () => {
    createCalls += 1;
    throw new Error("createNovel should not run while another confirmation is already creating the project.");
  };
  service.directorRuntime.initializeRun = async (input) => {
    runtimeInitializations.push(input);
    return null;
  };

  try {
    const result = await service.confirmCandidate(buildDirectorInput());
    assert.equal(result.novel.id, "novel_existing_demo");
    assert.equal(result.workflowTaskId, "task_dedup_demo");
    assert.equal(createCalls, 0);
    assert.equal(pollCalls, 1);
    assert.deepEqual(runtimeInitializations.map((item) => item.novelId), [null, "novel_existing_demo"]);
  } finally {
    service.workflowService.bootstrapTask = originals.bootstrapTask;
    service.workflowService.claimAutoDirectorNovelCreation = originals.claimAutoDirectorNovelCreation;
    service.workflowService.getTaskByIdWithoutHealing = originals.getTaskByIdWithoutHealing;
    service.novelContextService.getNovelById = originals.getNovelById;
    service.novelContextService.createNovel = originals.createNovel;
  }
});

test("confirm runtime creates the novel through the standard runtime node", async (t) => {
  const calls = [];
  const backgroundRuns = [];
  const builtSeeds = [];
  let taskRow = null;
  stubDatabaseMethod(t, prisma.novelWorkflowTask, "findUnique", async ({ where }) => {
    assert.equal(where.id, "task_dedup_demo");
    return taskRow;
  });
  const input = buildDirectorInput({
    targetAudience: "新手作者",
    bookSellingPoint: "低门槛完成整本书",
    competingFeel: "稳定推进",
    first30ChapterPromise: "前 30 章持续兑现成长",
    commercialTags: ["AI 写作", "长篇完成"],
    writingPlatformPreference: "fanqie_free",
  });
  const originals = {
    resolveRequired: novelCreateResourceRecommendationService.resolveRequired,
    snapshot: writingPlatformProfileService.snapshot,
    runStructuredPrompt: promptRunner.runStructuredPrompt,
  };
  novelCreateResourceRecommendationService.resolveRequired = async () => ({
    genreId: "genre_demo",
    primaryStoryModeId: "story_mode_demo",
    secondaryStoryModeId: null,
    recommendation: {
      summary: "稳定的测试推荐",
      genre: { id: "genre_demo", name: "测试题材", path: "测试题材", reason: "测试选择" },
      primaryStoryMode: { id: "story_mode_demo", name: "测试推进", path: "测试推进", reason: "测试选择" },
      secondaryStoryMode: null,
    },
  });
  writingPlatformProfileService.snapshot = async () => ({ profileVersion: "test-v1" });
  promptRunner.runStructuredPrompt = async () => {
    throw new Error("confirm runtime must not invoke an external model in this test");
  };
  const runtime = new NovelDirectorConfirmRuntime({
    workflowService: {
      bootstrapTask: async ({ novelId, seedPayload }) => {
        calls.push(["bootstrapTask", novelId ?? null]);
        taskRow = {
          id: "task_dedup_demo",
          lane: "auto_director",
          status: "running",
          cancelRequestedAt: null,
          novelId: novelId ?? null,
          seedPayloadJson: JSON.stringify(seedPayload),
          resumeTargetJson: novelId ? buildResumeTargetJson(novelId, "task_dedup_demo") : null,
        };
        return taskRow;
      },
      getTaskById: async () => taskRow,
      updateTaskWithRetry: async ({ data }) => {
        taskRow = { ...taskRow, ...data };
        return taskRow;
      },
      claimAutoDirectorNovelCreation: async () => {
        calls.push(["claim"]);
        return { status: "claimed" };
      },
      markTaskRunning: async (_taskId, state) => {
        calls.push(["markTaskRunning", state.stage, state.itemKey]);
      },
      attachNovelToTask: async (_taskId, novelId, stage) => {
        calls.push(["attachNovelToTask", novelId, stage]);
        taskRow = { ...taskRow, novelId };
      },
      markTaskFailed: async (_taskId, message) => {
        calls.push(["markTaskFailed", message]);
      },
      getTaskByIdWithoutHealing: async () => taskRow,
    },
    novelContextService: {
      createNovel: async (payload) => {
        calls.push(["createNovel", payload.title]);
        return buildNovel("novel_created_demo");
      },
      getNovelById: async (id) => buildNovel(id),
    },
    directorRuntime: {
      initializeRun: async ({ novelId, entrypoint }) => {
        calls.push(["initializeRun", novelId ?? null, entrypoint]);
      },
      analyzeWorkspace: async ({ novelId }) => {
        calls.push(["analyzeWorkspace", novelId]);
        return {
          inventory: { artifacts: [] },
        };
      },
    },
    runtimeOrchestrator: {
      runStepModule: async ({ module, runner, collectArtifacts }) => {
        calls.push(["runStepModule", module.nodeKey, module.reads.join(","), module.writes.join(",")]);
        const output = await runner();
        await collectArtifacts?.(output);
        return output;
      },
      markRunning: async (_taskId, stage, itemKey) => {
        calls.push(["runtimeMarkTaskRunning", stage, itemKey]);
      },
    },
    pipelineRuntime: {
      runPipeline: async () => {
        calls.push(["runPipeline"]);
      },
    },
    buildDirectorSeedPayload: (directorInput, novelId, extra) => {
      builtSeeds.push({ directorInput, novelId, extra });
      return {
        novelId,
        ...extra,
      };
    },
    enrichDirectorStyleContext: async (value) => value,
    ensurePrimaryNovelStyleBinding: async (novelId) => {
      calls.push(["ensureStyleBinding", novelId]);
    },
    withWorkflowTaskUsage: async (_taskId, runner) => runner(),
    scheduleBackgroundRun: (_taskId, runner) => {
      backgroundRuns.push(runner);
    },
  });
  const originalNovelUpdate = prisma.novel.update;
  prisma.novel.update = async ({ where, data }) => {
    calls.push(["updateNovel", where.id, data.creationExperience]);
    return buildNovel(where.id);
  };
  let result;
  try {
    result = await runtime.confirmCandidate(input);
  } finally {
    prisma.novel.update = originalNovelUpdate;
    novelCreateResourceRecommendationService.resolveRequired = originals.resolveRequired;
    writingPlatformProfileService.snapshot = originals.snapshot;
    promptRunner.runStructuredPrompt = originals.runStructuredPrompt;
  }

  assert.equal(result.novel.id, "novel_created_demo");
  assert.equal(backgroundRuns.length, 1);
  assert.ok(calls.some((call) => call[0] === "updateNovel" && call[2] === undefined));
  assert.equal(builtSeeds[0].directorInput.runMode, "full_book_autopilot");
  assert.equal(builtSeeds[0].extra.productionExperience, undefined);
  assert.deepEqual(builtSeeds[0].extra.startupPreparation, {
    strategy: "fast_start",
    routeWindow: { min: 3, target: 5, detailAhead: 1 },
    backgroundEnrichment: "after_first_draft",
  });
  assert.ok(calls.some((call) => (
    call[0] === "runStepModule"
    && call[1] === "novel_create"
    && call[2] === "candidate_batch,book_seed"
  )));
  assert.ok(calls.some((call) => (
    call[0] === "markTaskRunning"
    && call[1] === "auto_director"
    && call[2] === "novel_create"
  )));
  assert.ok(calls.some((call) => call[0] === "analyzeWorkspace" && call[1] === "novel_created_demo"));
  assert.ok(calls.some((call) => call[0] === "attachNovelToTask" && call[1] === "novel_created_demo"));
  assert.equal(taskRow.novelId, "novel_created_demo");
  assert.equal(JSON.parse(taskRow.seedPayloadJson).directorSession.phase, "story_macro");
});

test("confirm runtime aborts before novel creation when task is cancelled during platform recommendation", async (t) => {
  let taskRow = null;
  let createCalls = 0;
  stubDatabaseMethod(t, prisma.novelWorkflowTask, "findUnique", async ({ where }) => {
    assert.equal(where.id, "task_dedup_cancel");
    return taskRow;
  });
  const input = buildDirectorInput({
    workflowTaskId: "task_dedup_cancel",
    targetAudience: "新手作者",
    bookSellingPoint: "低门槛完成整本书",
    competingFeel: "稳定推进",
    first30ChapterPromise: "前 30 章持续兑现成长",
    commercialTags: ["AI 写作", "长篇完成"],
    writingPlatformPreference: "ai_recommend",
  });
  const originals = {
    resolveRequired: novelCreateResourceRecommendationService.resolveRequired,
    snapshot: writingPlatformProfileService.snapshot,
    runStructuredPrompt: promptRunner.runStructuredPrompt,
  };
  novelCreateResourceRecommendationService.resolveRequired = async () => ({
    genreId: "genre_demo",
    primaryStoryModeId: "story_mode_demo",
    secondaryStoryModeId: null,
    recommendation: {
      summary: "稳定的测试推荐",
      genre: { id: "genre_demo", name: "测试题材", path: "测试题材", reason: "测试选择" },
      primaryStoryMode: { id: "story_mode_demo", name: "测试推进", path: "测试推进", reason: "测试选择" },
      secondaryStoryMode: null,
    },
  });
  writingPlatformProfileService.snapshot = async () => {
    throw new Error("platform snapshot should not run after cancellation");
  };
  promptRunner.runStructuredPrompt = async () => {
    taskRow = { ...taskRow, status: "cancelled", cancelRequestedAt: new Date("2026-12-25T05:00:00.000Z") };
    return { output: { platform: "fanqie_free" } };
  };
  const runtime = new NovelDirectorConfirmRuntime({
    workflowService: {
      bootstrapTask: async ({ novelId, seedPayload }) => {
        taskRow = {
          id: "task_dedup_cancel",
          lane: "auto_director",
          status: "running",
          cancelRequestedAt: null,
          novelId: novelId ?? null,
          seedPayloadJson: JSON.stringify(seedPayload),
          resumeTargetJson: null,
        };
        return taskRow;
      },
      getTaskById: async () => taskRow,
      updateTaskWithRetry: async ({ data }) => {
        taskRow = { ...taskRow, ...data };
        return taskRow;
      },
      claimAutoDirectorNovelCreation: async () => ({ status: "claimed" }),
      markTaskRunning: async () => {},
      attachNovelToTask: async () => {
        throw new Error("attachNovelToTask should not run after cancellation");
      },
      markTaskFailed: async () => {},
      getTaskByIdWithoutHealing: async () => taskRow,
    },
    novelContextService: {
      createNovel: async () => {
        createCalls += 1;
        return buildNovel("should_not_exist");
      },
      getNovelById: async (id) => buildNovel(id),
    },
    directorRuntime: {
      initializeRun: async () => {},
      analyzeWorkspace: async () => ({ inventory: { artifacts: [] } }),
    },
    runtimeOrchestrator: {
      runStepModule: async ({ runner }) => runner(),
      markRunning: async () => {},
    },
    pipelineRuntime: {
      runPipeline: async () => {},
    },
    buildDirectorSeedPayload: (directorInput, novelId, extra) => ({ novelId, ...extra }),
    enrichDirectorStyleContext: async (value) => value,
    ensurePrimaryNovelStyleBinding: async () => {},
    withWorkflowTaskUsage: async (_taskId, runner) => runner(),
    scheduleBackgroundRun: () => {},
  });

  try {
    await assert.rejects(() => runtime.confirmCandidate(input), /WORKFLOW_TASK_CANCELLED/);
    assert.equal(createCalls, 0);
  } finally {
    novelCreateResourceRecommendationService.resolveRequired = originals.resolveRequired;
    writingPlatformProfileService.snapshot = originals.snapshot;
    promptRunner.runStructuredPrompt = originals.runStructuredPrompt;
  }
});
