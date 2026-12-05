const test = require("node:test");
const assert = require("node:assert/strict");
const { stubDatabaseMethod } = require("./legacyDirector/databasePorts.js");
require("../dist/app.js");
const {
  getDirectorLlmOptionsFromSeedPayload,
} = require("../dist/services/novel/director/runtime/novelDirectorHelpers.js");
const {
  readDirectorTaskState,
  toDirectorTaskDataView,
} = require("../dist/services/novel/director/state/DirectorStateReader.js");
const { NovelDirectorService } = require("../dist/services/novel/director/NovelDirectorService.js");
const {
  runDirectorStructuredOutlinePhase,
} = require("../dist/services/novel/director/phases/novelDirectorPipelinePhases.js");
const {
  runDirectorTrackedStep,
} = require("../dist/services/novel/director/projections/directorProgressTracker.js");
const {
  buildVolumeWorkspaceDocument,
} = require("../dist/services/novel/volume/volumeWorkspaceDocument.js");
const { prisma } = require("../dist/db/prisma.js");

const originalNovelWorkflowTaskFindUnique = prisma.novelWorkflowTask.findUnique;
test.afterEach(() => {
  prisma.novelWorkflowTask.findUnique = originalNovelWorkflowTaskFindUnique;
});

function buildDirectorInput(overrides = {}) {
  return {
    idea: "A courier discovers a hidden rule-bound city underworld.",
    batchId: "batch_1",
    round: 1,
    candidate: {
      id: "candidate_1",
      workingTitle: "Rulebound Courier",
      logline: "A courier is dragged into a hidden network of rules, debts and urban anomalies.",
      positioning: "Urban rule-based growth thriller",
      sellingPoint: "Rule anomalies + grassroots climb",
      coreConflict: "To survive she must exploit the same rules that are hunting her.",
      protagonistPath: "From self-preserving courier to rule-breaking operator.",
      endingDirection: "Costly breakthrough with room for escalation.",
      hookStrategy: "Every delivery exposes one deeper rule and one stronger predator.",
      progressionLoop: "Discover rule, pay cost, gain leverage, strike back.",
      whyItFits: "Strong serialized pressure and fast beginner-friendly drive.",
      toneKeywords: ["urban", "rules", "growth"],
      targetChapterCount: 30,
    },
    workflowTaskId: "task_retry_demo",
    provider: "deepseek",
    model: "deepseek-chat",
    temperature: 0.7,
    runMode: "auto_to_ready",
    writingMode: "original",
    projectMode: "ai_led",
    narrativePov: "third_person",
    pacePreference: "balanced",
    emotionIntensity: "medium",
    aiFreedom: "medium",
    estimatedChapterCount: 30,
    ...overrides,
  };
}

function stubDirectorRuntimeNode(service, onRunNode) {
  const originalRunNode = service.directorRuntime.runNode;
  service.directorRuntime.runNode = async (contract, input, collectArtifacts) => {
    onRunNode?.(contract, input);
    const output = await contract.run();
    return {
      status: "completed",
      output,
      runtimeSnapshot: null,
      producedArtifacts: collectArtifacts ? await collectArtifacts(output) : output?.artifacts ?? [],
    };
  };
  return () => {
    service.directorRuntime.runNode = originalRunNode;
  };
}

function routeTaskReaderThroughWorkflowMock(service) {
  prisma.novelWorkflowTask.findUnique = async ({ where }) => service.workflowService.getTaskById(where.id);
  service.testTaskStateUpdates = [];
  service.workflowService.updateTaskWithRetry = async (input) => {
    service.testTaskStateUpdates.push(input);
    return input;
  };
  service.directorRuntime.initializeRun = async () => null;
  service.directorRuntime.recordRunResumed = async () => undefined;
  service.directorRuntime.getSnapshot = async () => null;
}

function createVolumeChapter(input) {
  return {
    id: input.id,
    volumeId: input.volumeId,
    chapterOrder: input.chapterOrder,
    beatKey: input.beatKey ?? null,
    title: input.title ?? `第${input.chapterOrder}章`,
    summary: input.summary ?? `第${input.chapterOrder}章摘要`,
    purpose: input.purpose ?? null,
    exclusiveEvent: input.exclusiveEvent ?? null,
    endingState: input.endingState ?? null,
    nextChapterEntryState: input.nextChapterEntryState ?? null,
    conflictLevel: input.conflictLevel ?? null,
    revealLevel: input.revealLevel ?? null,
    targetWordCount: input.targetWordCount ?? null,
    mustAvoid: input.mustAvoid ?? null,
    taskSheet: input.taskSheet ?? null,
    sceneCards: input.sceneCards ?? null,
    payoffRefs: input.payoffRefs ?? [],
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
  };
}

function createSceneCards(chapter) {
  return JSON.stringify({
    targetWordCount: chapter.targetWordCount ?? 2600,
    lengthBudget: {
      targetWordCount: chapter.targetWordCount ?? 2600,
      softMinWordCount: 2200,
      softMaxWordCount: 3000,
      hardMaxWordCount: 3400,
    },
    scenes: [
      {
        key: `${chapter.id}-scene-1`,
        title: "起势",
        purpose: "推进目标",
        mustAdvance: ["主线"],
        mustPreserve: ["人物动机"],
        entryState: "进入冲突",
        exitState: "压力升级",
        forbiddenExpansion: [],
        targetWordCount: 800,
      },
      {
        key: `${chapter.id}-scene-2`,
        title: "交锋",
        purpose: "制造压力",
        mustAdvance: ["冲突"],
        mustPreserve: ["设定边界"],
        entryState: "压力升级",
        exitState: "代价显形",
        forbiddenExpansion: [],
        targetWordCount: 900,
      },
      {
        key: `${chapter.id}-scene-3`,
        title: "落点",
        purpose: "形成钩子",
        mustAdvance: ["章末推进"],
        mustPreserve: ["后续入口"],
        entryState: "代价显形",
        exitState: "进入下一章",
        forbiddenExpansion: [],
        targetWordCount: 900,
      },
    ],
  });
}

function createStructuredOutlineWorkspace() {
  return buildVolumeWorkspaceDocument({
    novelId: "novel_resume_outline",
    volumes: [
      {
        id: "volume-1",
        novelId: "novel_resume_outline",
        sortOrder: 1,
        title: "第一卷",
        summary: "第一卷摘要",
        openingHook: "开卷抓手",
        mainPromise: "主承诺",
        primaryPressureSource: "压力源",
        coreSellingPoint: "核心卖点",
        escalationMode: "升级方式",
        protagonistChange: "主角变化",
        midVolumeRisk: "中段风险",
        climax: "高潮",
        payoffType: "兑现类型",
        nextVolumeHook: "下卷钩子",
        resetPoint: null,
        openPayoffs: [],
        status: "active",
        sourceVersionId: null,
        chapters: [
          createVolumeChapter({
            id: "volume-1-chapter-1",
            volumeId: "volume-1",
            chapterOrder: 1,
            beatKey: "v1_open",
            purpose: "已完成",
            conflictLevel: 2,
            revealLevel: 1,
            targetWordCount: 2400,
            mustAvoid: "避免跑题",
            taskSheet: "执行任务单",
            sceneCards: createSceneCards({
              id: "volume-1-chapter-1",
              targetWordCount: 2400,
            }),
          }),
        ],
        createdAt: new Date(0).toISOString(),
        updatedAt: new Date(0).toISOString(),
      },
      {
        id: "volume-2",
        novelId: "novel_resume_outline",
        sortOrder: 2,
        title: "第二卷",
        summary: "第二卷摘要",
        openingHook: "第二卷开卷抓手",
        mainPromise: "第二卷主承诺",
        primaryPressureSource: "第二卷压力源",
        coreSellingPoint: "第二卷核心卖点",
        escalationMode: "第二卷升级方式",
        protagonistChange: "第二卷主角变化",
        midVolumeRisk: "第二卷中段风险",
        climax: "第二卷高潮",
        payoffType: "第二卷兑现类型",
        nextVolumeHook: "第二卷下卷钩子",
        resetPoint: null,
        openPayoffs: [],
        status: "active",
        sourceVersionId: null,
        chapters: [],
        createdAt: new Date(0).toISOString(),
        updatedAt: new Date(0).toISOString(),
      },
    ],
    beatSheets: [
      {
        volumeId: "volume-1",
        volumeSortOrder: 1,
        status: "generated",
        beats: [
          {
            key: "v1_open",
            label: "第一卷开局",
            summary: "第一卷先立住局面。",
            chapterSpanHint: "1-1章",
            mustDeliver: ["立住局面"],
          },
        ],
      },
      {
        volumeId: "volume-2",
        volumeSortOrder: 2,
        status: "generated",
        beats: [
          {
            key: "v2_open",
            label: "第二卷开局",
            summary: "第二卷重新点火。",
            chapterSpanHint: "1-1章",
            mustDeliver: ["重新点火"],
          },
        ],
      },
    ],
    strategyPlan: null,
    critiqueReport: null,
    rebalanceDecisions: [],
    source: "volume",
    activeVersionId: null,
  });
}

test("retry model override changes effective selection without rewriting the launch input", () => {
  const launch = {
    novelId: "novel_retry_demo",
    directorInput: buildDirectorInput(),
  };
  const state = readDirectorTaskState({
    seedPayloadJson: JSON.stringify({ ...launch, llmOverride: {
      provider: "openai", model: "gpt-5-mini", temperature: 1,
    } }),
  });
  const effective = toDirectorTaskDataView(state);

  assert.equal(state.launch.directorInput.model, launch.directorInput.model);
  assert.equal(effective.directorInput.provider, "openai");
  assert.equal(effective.directorInput.model, "gpt-5-mini");
  assert.equal(effective.directorInput.temperature, 1);
  assert.equal(effective.directorInput.candidate.workingTitle, "Rulebound Courier");
});

test("retry model override changes candidate-stage effective selection before director input exists", () => {
  const state = readDirectorTaskState({ seedPayloadJson: JSON.stringify({
    idea: "A courier discovers a hidden rule-bound city underworld.",
    provider: "custom_coding_plan",
    model: "kimi-k2.5",
    temperature: 0.8,
    candidateStage: {
      mode: "generate",
    },
    llmOverride: {
      provider: "glm",
      model: "glm-5",
      temperature: 0.6,
    },
  }) });
  const effective = toDirectorTaskDataView(state);

  assert.equal(state.launch.model, "kimi-k2.5");
  assert.equal(effective.provider, "glm");
  assert.equal(effective.model, "glm-5");
  assert.equal(effective.temperature, 0.6);
  assert.deepEqual(getDirectorLlmOptionsFromSeedPayload(effective), {
    provider: "glm",
    model: "glm-5",
    temperature: 0.6,
  });
});

test("generateCandidates marks workflow task failed when candidate-stage generation throws", async (t) => {
  const service = new NovelDirectorService();
  t.mock.method(service.directorRuntime, "initializeRun", async () => null);
  t.mock.method(service.directorRuntimeOrchestrator, "runStepModule", async ({ runner }) => runner());
  t.mock.method(service, "withWorkflowTaskUsage", async (_taskId, runner) => runner());
  const originalGenerate = service.candidateStageService.generateCandidates;
  const originalMarkTaskFailed = service.workflowService.markTaskFailed;
  const failures = [];

  service.candidateStageService.generateCandidates = async () => {
    throw new Error("结构化输出解析失败");
  };
  service.workflowService.markTaskFailed = async (taskId, message) => {
    failures.push([taskId, message]);
    return null;
  };

  try {
    await assert.rejects(
      service.generateCandidates({
        idea: "A courier discovers a hidden rule-bound city underworld.",
        workflowTaskId: "task_candidate_failed",
      }),
      /结构化输出解析失败/,
    );
    assert.deepEqual(failures, [
      ["task_candidate_failed", "结构化输出解析失败"],
    ]);
  } finally {
    service.candidateStageService.generateCandidates = originalGenerate;
    service.workflowService.markTaskFailed = originalMarkTaskFailed;
  }
});

test("continueTask resumes queued candidate-stage tasks before novel creation", async () => {
  const service = new NovelDirectorService();
  routeTaskReaderThroughWorkflowMock(service);
  const originalGetTaskById = service.workflowService.getTaskById;
  const originalScheduleBackgroundRun = service.scheduleBackgroundRun;
  const originalGenerate = service.candidateStageService.generateCandidates;
  const resumed = [];

  service.workflowService.getTaskById = async () => ({
    id: "task_candidate_resume",
    lane: "auto_director",
    status: "queued",
    novelId: null,
    checkpointType: null,
    currentItemKey: "candidate_direction_batch",
    seedPayloadJson: JSON.stringify({
      idea: "A courier discovers a hidden rule-bound city underworld.",
      provider: "custom_coding_plan",
      model: "kimi-k2.5",
      temperature: 0.8,
      runMode: "auto_to_ready",
      candidateStage: {
        mode: "generate",
      },
    }),
  });
  service.scheduleBackgroundRun = (taskId, runner) => {
    void runner();
  };
  service.candidateStageService.generateCandidates = async (input) => {
    resumed.push(input);
    return { batch: { id: "batch_resume" } };
  };

  try {
    await service.continueTask("task_candidate_resume");
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(resumed.length, 1);
    assert.equal(resumed[0].workflowTaskId, "task_candidate_resume");
    assert.equal(resumed[0].provider, "custom_coding_plan");
    assert.equal(resumed[0].model, "kimi-k2.5");
    assert.equal(resumed[0].temperature, 0.8);
  } finally {
    service.workflowService.getTaskById = originalGetTaskById;
    service.scheduleBackgroundRun = originalScheduleBackgroundRun;
    service.candidateStageService.generateCandidates = originalGenerate;
  }
});

test("continueTask ignores stale candidate-stage state after the workflow has entered story macro", async () => {
  const service = new NovelDirectorService();
  routeTaskReaderThroughWorkflowMock(service);
  const originalGetTaskById = service.workflowService.getTaskById;
  const originalResolveAssetFirstRecovery = service.resolveAssetFirstRecovery;
  const originalGetVolumes = service.volumeService.getVolumes;
  const originalMarkTaskRunning = service.workflowService.markTaskRunning;
  const originalScheduleBackgroundRun = service.scheduleBackgroundRun;
  const originalGenerate = service.candidateStageService.generateCandidates;
  const originalRunDirectorPipeline = service.runDirectorPipeline;
  const runningCalls = [];
  const scheduledRuns = [];
  const pipelineRuns = [];
  let candidateResumeCount = 0;

  service.workflowService.getTaskById = async () => ({
    id: "task_story_macro_resume",
    lane: "auto_director",
    status: "queued",
    novelId: "novel_story_macro_resume",
    checkpointType: null,
    currentItemKey: "story_macro",
    seedPayloadJson: JSON.stringify({
      idea: "A courier discovers a hidden rule-bound city underworld.",
      provider: "custom_coding_plan",
      model: "kimi-k2.5",
      temperature: 0.8,
      runMode: "auto_to_ready",
      candidateStage: {
        mode: "generate",
      },
      directorInput: buildDirectorInput({
        workflowTaskId: "task_story_macro_resume",
      }),
      directorSession: {
        runMode: "auto_to_ready",
        phase: "story_macro",
        isBackgroundRunning: true,
        lockedScopes: ["basic", "story_macro", "character", "outline", "structured", "chapter", "pipeline"],
        reviewScope: null,
      },
    }),
  });
  service.resolveAssetFirstRecovery = async () => null;
  service.volumeService.getVolumes = async () => null;
  service.workflowService.markTaskRunning = async (taskId, input) => {
    runningCalls.push({ taskId, ...input });
    return null;
  };
  service.scheduleBackgroundRun = (taskId, runner) => {
    scheduledRuns.push(taskId);
    void runner();
  };
  service.candidateStageService.generateCandidates = async () => {
    candidateResumeCount += 1;
    return { batch: { id: "batch_should_not_resume" } };
  };
  service.runDirectorPipeline = async (input) => {
    pipelineRuns.push(input);
  };

  try {
    await service.continueTask("task_story_macro_resume");
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(candidateResumeCount, 0);
    assert.equal(service.testTaskStateUpdates.length, 1);
    assert.equal(service.testTaskStateUpdates[0].data.title, "Rulebound Courier");
    const persistedRunState = JSON.parse(service.testTaskStateUpdates[0].data.seedPayloadJson);
    assert.equal(persistedRunState.candidateStage, null);
    assert.equal(runningCalls.length, 1);
    assert.equal(runningCalls[0].stage, "story_macro");
    assert.equal(runningCalls[0].itemKey, "book_contract");
    assert.equal(scheduledRuns.length, 1);
    assert.equal(pipelineRuns.length, 1);
    assert.equal(pipelineRuns[0].novelId, "novel_story_macro_resume");
    assert.equal(pipelineRuns[0].startPhase, "story_macro");
    assert.equal(pipelineRuns[0].scope, "book");
  } finally {
    service.workflowService.getTaskById = originalGetTaskById;
    service.resolveAssetFirstRecovery = originalResolveAssetFirstRecovery;
    service.volumeService.getVolumes = originalGetVolumes;
    service.workflowService.markTaskRunning = originalMarkTaskRunning;
    service.scheduleBackgroundRun = originalScheduleBackgroundRun;
    service.candidateStageService.generateCandidates = originalGenerate;
    service.runDirectorPipeline = originalRunDirectorPipeline;
  }
});

test("resolveAssetFirstRecovery uses the runtime default resolver without recursive callback", async () => {
  const service = new NovelDirectorService();
  const originalResolveFromAssets = service.continueRuntime.resolveAssetFirstRecoveryFromAvailableAssets;
  const calls = [];

  service.continueRuntime.resolveAssetFirstRecoveryFromAvailableAssets = async (input) => {
    calls.push(input);
    return null;
  };

  try {
    const result = await service.resolveAssetFirstRecovery({
      novelId: "novel_no_recursion",
      directorInput: buildDirectorInput({
        workflowTaskId: "task_no_recursion",
      }),
    });

    assert.equal(result, null);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].novelId, "novel_no_recursion");
  } finally {
    service.continueRuntime.resolveAssetFirstRecoveryFromAvailableAssets = originalResolveFromAssets;
  }
});

test("continueTask resumes auto-director tasks that are still marked running after manual-recovery pause", async () => {
  const service = new NovelDirectorService();
  routeTaskReaderThroughWorkflowMock(service);
  const originalContinueCandidateStageTask = service.continueCandidateStageTask;
  const originalGetTaskById = service.workflowService.getTaskById;
  const originalResolveAssetFirstRecovery = service.resolveAssetFirstRecovery;
  const originalAssertHighMemoryDirectorStartAllowed = service.assertHighMemoryDirectorStartAllowed;
  const originalGetVolumes = service.volumeService.getVolumes;
  const originalMarkTaskRunning = service.workflowService.markTaskRunning;
  const originalScheduleBackgroundRun = service.scheduleBackgroundRun;
  const originalRunDirectorPipeline = service.runDirectorPipeline;
  const runningCalls = [];
  const scheduledRuns = [];
  const pipelineRuns = [];

  service.continueCandidateStageTask = async () => false;
  service.resolveAssetFirstRecovery = async () => null;
  service.assertHighMemoryDirectorStartAllowed = async () => undefined;
  service.volumeService.getVolumes = async () => null;
  service.workflowService.getTaskById = async () => ({
    id: "task_recovery_resume",
    lane: "auto_director",
    status: "running",
    pendingManualRecovery: true,
    novelId: "novel_recovery_resume",
    checkpointType: null,
    currentItemKey: "chapter_detail_bundle",
    resumeTargetJson: JSON.stringify({
      stage: "structured",
      volumeId: "volume_1",
    }),
    seedPayloadJson: JSON.stringify({
      directorInput: buildDirectorInput({
        workflowTaskId: "task_recovery_resume",
      }),
      directorSession: {
        runMode: "auto_to_execution",
        phase: "structured_outline",
        isBackgroundRunning: false,
        lockedScopes: ["basic", "story_macro", "character", "outline", "structured", "chapter", "pipeline"],
        reviewScope: null,
      },
    }),
  });
  service.workflowService.markTaskRunning = async (taskId, input) => {
    runningCalls.push({ taskId, ...input });
    return null;
  };
  service.scheduleBackgroundRun = (taskId, runner) => {
    scheduledRuns.push(taskId);
    void runner();
  };
  service.runDirectorPipeline = async (input) => {
    pipelineRuns.push(input);
  };

  try {
    await service.continueTask("task_recovery_resume");
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(service.testTaskStateUpdates.length, 1);
    assert.equal(JSON.parse(service.testTaskStateUpdates[0].data.resumeTargetJson).volumeId, "volume_1");
    assert.equal(runningCalls.length, 1);
    assert.equal(runningCalls[0].stage, "structured_outline");
    assert.equal(runningCalls[0].volumeId, "volume_1");
    assert.equal(scheduledRuns.length, 1);
    assert.equal(pipelineRuns.length, 1);
    assert.equal(pipelineRuns[0].startPhase, "structured_outline");
    assert.equal(pipelineRuns[0].scope, "volume:volume_1");
  } finally {
    service.continueCandidateStageTask = originalContinueCandidateStageTask;
    service.workflowService.getTaskById = originalGetTaskById;
    service.resolveAssetFirstRecovery = originalResolveAssetFirstRecovery;
    service.assertHighMemoryDirectorStartAllowed = originalAssertHighMemoryDirectorStartAllowed;
    service.volumeService.getVolumes = originalGetVolumes;
    service.workflowService.markTaskRunning = originalMarkTaskRunning;
    service.scheduleBackgroundRun = originalScheduleBackgroundRun;
    service.runDirectorPipeline = originalRunDirectorPipeline;
  }
});

test("continueTask resumes auto execution in the background instead of blocking the request", async () => {
  const service = new NovelDirectorService();
  routeTaskReaderThroughWorkflowMock(service);
  const originalContinueCandidateStageTask = service.continueCandidateStageTask;
  const originalGetTaskById = service.workflowService.getTaskById;
  const originalResolveAssetFirstRecovery = service.resolveAssetFirstRecovery;
  const originalMarkTaskRunning = service.workflowService.markTaskRunning;
  const originalScheduleBackgroundRun = service.scheduleBackgroundRun;
  const originalRunFromReady = service.autoExecutionRuntime.runFromReady;
  const runningCalls = [];
  const scheduledRuns = [];
  const runtimeCalls = [];
  const restoreDirectorRunNode = stubDirectorRuntimeNode(service);

  service.continueCandidateStageTask = async () => false;
  service.resolveAssetFirstRecovery = async () => ({
    type: "auto_execution",
    resumeCheckpointType: "chapter_batch_ready",
  });
  service.workflowService.getTaskById = async () => ({
    id: "task_auto_execution_resume",
    lane: "auto_director",
    status: "failed",
    pendingManualRecovery: false,
    novelId: "novel_auto_execution_resume",
    checkpointType: "chapter_batch_ready",
    currentItemKey: "quality_repair",
    resumeTargetJson: JSON.stringify({
      stage: "pipeline",
      chapterId: "chapter_2",
    }),
    lastError: "Chapter generation is blocked until review is resolved.",
    seedPayloadJson: JSON.stringify({
      directorInput: buildDirectorInput({
        workflowTaskId: "task_auto_execution_resume",
        runMode: "auto_to_execution",
      }),
      directorSession: {
        runMode: "auto_to_execution",
        phase: "chapter_execution",
        isBackgroundRunning: false,
        lockedScopes: ["basic", "story_macro", "character", "outline", "structured", "chapter", "pipeline"],
        reviewScope: null,
      },
      autoExecution: {
        enabled: true,
        mode: "chapter_range",
        scopeLabel: "第 2-10 章",
        startOrder: 2,
        endOrder: 10,
        totalChapterCount: 9,
        nextChapterId: "chapter_2",
        nextChapterOrder: 2,
        remainingChapterCount: 9,
        remainingChapterIds: ["chapter_2"],
        remainingChapterOrders: [2, 3, 4, 5, 6, 7, 8, 9, 10],
        pipelineJobId: "pipeline_existing",
        pipelineStatus: "failed",
      },
    }),
  });
  service.workflowService.markTaskRunning = async (taskId, input) => {
    runningCalls.push({ taskId, ...input });
    return null;
  };
  service.scheduleBackgroundRun = (taskId, runner) => {
    scheduledRuns.push({ taskId, runner });
  };
  service.autoExecutionRuntime.runFromReady = async (input) => {
    runtimeCalls.push(input);
  };

  try {
    await service.continueTask("task_auto_execution_resume", {
      continuationMode: "auto_execute_range",
      forceResume: true,
    });
    assert.equal(runningCalls.length, 1);
    assert.equal(runningCalls[0].taskId, "task_auto_execution_resume");
    assert.equal(runningCalls[0].stage, "chapter_execution");
    assert.equal(runningCalls[0].itemKey, "chapter_execution");
    assert.equal(runningCalls[0].clearCheckpoint, true);
    assert.equal(scheduledRuns.length, 1);
    assert.equal(runtimeCalls.length, 0);

    await scheduledRuns[0].runner();

    assert.equal(runtimeCalls.length, 1);
    assert.equal(runtimeCalls[0].taskId, "task_auto_execution_resume");
    assert.equal(runtimeCalls[0].novelId, "novel_auto_execution_resume");
    assert.equal(runtimeCalls[0].resumeCheckpointType, "chapter_batch_ready");
    assert.equal(runtimeCalls[0].allowSkipReviewBlockedChapter, true);
    assert.equal(runtimeCalls[0].resumePendingManualRecovery, true);
  } finally {
    service.continueCandidateStageTask = originalContinueCandidateStageTask;
    service.workflowService.getTaskById = originalGetTaskById;
    service.resolveAssetFirstRecovery = originalResolveAssetFirstRecovery;
    service.workflowService.markTaskRunning = originalMarkTaskRunning;
    service.scheduleBackgroundRun = originalScheduleBackgroundRun;
    service.autoExecutionRuntime.runFromReady = originalRunFromReady;
    restoreDirectorRunNode();
  }
});

test("continueTask lets full_book_autopilot recover review-blocked chapter checkpoints", async () => {
  const service = new NovelDirectorService();
  routeTaskReaderThroughWorkflowMock(service);
  const originalContinueCandidateStageTask = service.continueCandidateStageTask;
  const originalGetTaskById = service.workflowService.getTaskById;
  const originalResolveAssetFirstRecovery = service.resolveAssetFirstRecovery;
  const originalMarkTaskRunning = service.workflowService.markTaskRunning;
  const originalScheduleBackgroundRun = service.scheduleBackgroundRun;
  const originalRunFromReady = service.autoExecutionRuntime.runFromReady;
  const runningCalls = [];
  const scheduledRuns = [];
  const runtimeCalls = [];
  const restoreDirectorRunNode = stubDirectorRuntimeNode(service);

  service.continueCandidateStageTask = async () => false;
  service.resolveAssetFirstRecovery = async () => ({
    type: "auto_execution",
    resumeCheckpointType: "chapter_batch_ready",
  });
  service.workflowService.getTaskById = async () => ({
    id: "task_full_book_autopilot_resume",
    lane: "auto_director",
    status: "failed",
    pendingManualRecovery: false,
    novelId: "novel_full_book_autopilot_resume",
    checkpointType: "chapter_batch_ready",
    currentItemKey: "quality_repair",
    resumeTargetJson: JSON.stringify({
      stage: "pipeline",
      chapterId: "chapter_6",
    }),
    lastError: "Chapter generation is blocked until review is resolved. 2 pending state proposal(s)",
    seedPayloadJson: JSON.stringify({
      directorInput: buildDirectorInput({
        workflowTaskId: "task_full_book_autopilot_resume",
        runMode: "full_book_autopilot",
      }),
      directorSession: {
        runMode: "full_book_autopilot",
        phase: "chapter_execution",
        isBackgroundRunning: false,
        lockedScopes: ["basic", "story_macro", "character", "outline", "structured", "chapter", "pipeline"],
        reviewScope: null,
      },
      autoExecution: {
        enabled: true,
        mode: "book",
        scopeLabel: "full book",
        startOrder: 6,
        endOrder: 30,
        totalChapterCount: 25,
        nextChapterId: "chapter_6",
        nextChapterOrder: 6,
        remainingChapterCount: 25,
        remainingChapterIds: ["chapter_6"],
        remainingChapterOrders: [6, 7, 8, 9, 10],
        pipelineJobId: "pipeline_full_book_existing",
        pipelineStatus: "failed",
      },
    }),
  });
  service.workflowService.markTaskRunning = async (taskId, input) => {
    runningCalls.push({ taskId, ...input });
    return null;
  };
  service.scheduleBackgroundRun = (taskId, runner) => {
    scheduledRuns.push({ taskId, runner });
  };
  service.autoExecutionRuntime.runFromReady = async (input) => {
    runtimeCalls.push(input);
  };

  try {
    await service.continueTask("task_full_book_autopilot_resume", {
      continuationMode: "resume",
    });
    assert.equal(runningCalls.length, 1);
    assert.equal(runningCalls[0].stage, "chapter_execution");
    assert.equal(scheduledRuns.length, 1);
    assert.equal(runtimeCalls.length, 0);

    await scheduledRuns[0].runner();

    assert.equal(runtimeCalls.length, 1);
    assert.equal(runtimeCalls[0].taskId, "task_full_book_autopilot_resume");
    assert.equal(runtimeCalls[0].novelId, "novel_full_book_autopilot_resume");
    assert.equal(runtimeCalls[0].resumeCheckpointType, "chapter_batch_ready");
    assert.equal(runtimeCalls[0].allowSkipReviewBlockedChapter, true);
    assert.equal(runtimeCalls[0].approveAutoExecutionScope, true);
  } finally {
    service.continueCandidateStageTask = originalContinueCandidateStageTask;
    service.workflowService.getTaskById = originalGetTaskById;
    service.resolveAssetFirstRecovery = originalResolveAssetFirstRecovery;
    service.workflowService.markTaskRunning = originalMarkTaskRunning;
    service.scheduleBackgroundRun = originalScheduleBackgroundRun;
    service.autoExecutionRuntime.runFromReady = originalRunFromReady;
    restoreDirectorRunNode();
  }
});

test("continueTask upgrades an explicit auto-execution continuation to execution mode", async () => {
  const service = new NovelDirectorService();
  routeTaskReaderThroughWorkflowMock(service);
  const originalContinueCandidateStageTask = service.continueCandidateStageTask;
  const originalGetTaskById = service.workflowService.getTaskById;
  const originalResolveAssetFirstRecovery = service.resolveAssetFirstRecovery;
  const originalMarkTaskRunning = service.workflowService.markTaskRunning;
  const originalScheduleBackgroundRun = service.scheduleBackgroundRun;
  const originalRunFromReady = service.autoExecutionRuntime.runFromReady;
  const originalGetSnapshot = service.directorRuntime.getSnapshot;
  const recoveryInputs = [];
  const runningCalls = [];
  const scheduledRuns = [];
  const runtimeCalls = [];
  const runtimeNodeInputs = [];
  const restoreDirectorRunNode = stubDirectorRuntimeNode(service, (contract, input) => {
    runtimeNodeInputs.push({ nodeKey: contract.nodeKey, input });
  });

  service.continueCandidateStageTask = async () => false;
  service.resolveAssetFirstRecovery = async (input) => {
    recoveryInputs.push(input);
    return {
      type: "auto_execution",
      resumeCheckpointType: "chapter_batch_ready",
    };
  };
  service.workflowService.getTaskById = async () => ({
    id: "task_chapter_range_execution_continue",
    lane: "auto_director",
    status: "waiting_approval",
    pendingManualRecovery: false,
    novelId: "novel_chapter_range_execution_continue",
    checkpointType: "chapter_batch_ready",
    currentItemKey: "chapter_batch_ready",
    resumeTargetJson: JSON.stringify({
      stage: "pipeline",
      chapterId: "chapter_1",
    }),
    seedPayloadJson: JSON.stringify({
      runMode: "auto_to_ready",
      directorInput: buildDirectorInput({
        workflowTaskId: "task_chapter_range_execution_continue",
        runMode: "auto_to_ready",
      }),
      directorSession: {
        runMode: "auto_to_ready",
        phase: "chapter_execution",
        isBackgroundRunning: false,
        lockedScopes: ["basic", "story_macro", "character", "outline", "structured", "chapter", "pipeline"],
        reviewScope: null,
      },
      autoExecution: {
        enabled: true,
        mode: "chapter_range",
        scopeLabel: "front 10",
        startOrder: 1,
        endOrder: 10,
        totalChapterCount: 10,
        nextChapterId: "chapter_1",
        nextChapterOrder: 1,
        remainingChapterCount: 10,
        remainingChapterIds: ["chapter_1"],
        remainingChapterOrders: [1],
        pipelineJobId: null,
        pipelineStatus: null,
      },
    }),
  });
  service.workflowService.markTaskRunning = async (taskId, input) => {
    runningCalls.push({ taskId, ...input });
    return null;
  };
  service.scheduleBackgroundRun = (taskId, runner) => {
    scheduledRuns.push({ taskId, runner });
  };
  service.directorRuntime.getSnapshot = async () => ({
    policy: { mode: "run_until_gate" },
    steps: [
      {
        status: "waiting_approval",
        nodeKey: "chapter_execution_node",
        targetType: "novel",
        targetId: "novel_chapter_range_execution_continue",
      },
    ],
    artifacts: [],
  });
  service.autoExecutionRuntime.runFromReady = async (input) => {
    runtimeCalls.push(input);
  };

  try {
    await service.continueTask("task_chapter_range_execution_continue", {
      continuationMode: "auto_execute_range",
    });

    assert.equal(recoveryInputs.length, 1);
    assert.equal(recoveryInputs[0].directorInput.runMode, "auto_to_execution");
    assert.equal(runningCalls.length, 1);
    assert.equal(runningCalls[0].stage, "chapter_execution");
    const persistedRunState = JSON.parse(service.testTaskStateUpdates[0].data.seedPayloadJson);
    assert.equal(persistedRunState.runMode, "auto_to_ready");
    assert.equal(persistedRunState.directorSession.runMode, "auto_to_execution");
    assert.equal(scheduledRuns.length, 1);

    await scheduledRuns[0].runner();

    assert.equal(runtimeCalls.length, 1);
    assert.equal(runtimeCalls[0].request.runMode, "auto_to_execution");
    assert.equal(runtimeCalls[0].resumeCheckpointType, "chapter_batch_ready");
    assert.equal(runtimeNodeInputs[0]?.nodeKey, "chapter_execution_node");
    assert.equal(runtimeNodeInputs[0]?.input?.policy?.policy?.mode, "auto_safe_scope");
    assert.equal(runtimeNodeInputs[0]?.input?.policy?.policy?.allowExpensiveReview, true);
  } finally {
    service.continueCandidateStageTask = originalContinueCandidateStageTask;
    service.workflowService.getTaskById = originalGetTaskById;
    service.resolveAssetFirstRecovery = originalResolveAssetFirstRecovery;
    service.workflowService.markTaskRunning = originalMarkTaskRunning;
    service.scheduleBackgroundRun = originalScheduleBackgroundRun;
    service.autoExecutionRuntime.runFromReady = originalRunFromReady;
    service.directorRuntime.getSnapshot = originalGetSnapshot;
    restoreDirectorRunNode();
  }
});

test("continueTask does not skip the current chapter when approving a waiting auto-execution checkpoint", async () => {
  const service = new NovelDirectorService();
  routeTaskReaderThroughWorkflowMock(service);
  const originalContinueCandidateStageTask = service.continueCandidateStageTask;
  const originalGetTaskById = service.workflowService.getTaskById;
  const originalResolveAssetFirstRecovery = service.resolveAssetFirstRecovery;
  const originalMarkTaskRunning = service.workflowService.markTaskRunning;
  const originalScheduleBackgroundRun = service.scheduleBackgroundRun;
  const originalRunFromReady = service.autoExecutionRuntime.runFromReady;
  const runningCalls = [];
  const scheduledRuns = [];
  const runtimeCalls = [];
  const restoreDirectorRunNode = stubDirectorRuntimeNode(service);

  service.continueCandidateStageTask = async () => false;
  service.resolveAssetFirstRecovery = async () => ({
    type: "auto_execution",
    resumeCheckpointType: "chapter_batch_ready",
  });
  service.workflowService.getTaskById = async () => ({
    id: "task_waiting_auto_execution_resume",
    lane: "auto_director",
    status: "waiting_approval",
    pendingManualRecovery: false,
    novelId: "novel_waiting_auto_execution_resume",
    checkpointType: "chapter_batch_ready",
    currentItemKey: "quality_repair",
    resumeTargetJson: JSON.stringify({
      stage: "pipeline",
      chapterId: "chapter_6",
    }),
    lastError: "Chapter generation is blocked until review is resolved.",
    seedPayloadJson: JSON.stringify({
      directorInput: buildDirectorInput({
        workflowTaskId: "task_waiting_auto_execution_resume",
        runMode: "auto_to_execution",
      }),
      directorSession: {
        runMode: "auto_to_execution",
        phase: "chapter_execution",
        isBackgroundRunning: false,
        lockedScopes: ["basic", "story_macro", "character", "outline", "structured", "chapter", "pipeline"],
        reviewScope: null,
      },
      autoExecution: {
        enabled: true,
        mode: "chapter_range",
        scopeLabel: "第 5-8 章",
        startOrder: 5,
        endOrder: 8,
        totalChapterCount: 4,
        nextChapterId: "chapter_6",
        nextChapterOrder: 6,
        remainingChapterCount: 3,
        remainingChapterIds: ["chapter_6", "chapter_7", "chapter_8"],
        remainingChapterOrders: [6, 7, 8],
        pipelineJobId: "pipeline_waiting",
        pipelineStatus: "failed",
      },
    }),
  });
  service.workflowService.markTaskRunning = async (taskId, input) => {
    runningCalls.push({ taskId, ...input });
    return null;
  };
  service.scheduleBackgroundRun = (taskId, runner) => {
    scheduledRuns.push({ taskId, runner });
  };
  service.autoExecutionRuntime.runFromReady = async (input) => {
    runtimeCalls.push(input);
  };

  try {
    await service.continueTask("task_waiting_auto_execution_resume", {
      continuationMode: "auto_execute_range",
    });
    assert.equal(runningCalls.length, 1);
    assert.equal(scheduledRuns.length, 1);
    assert.equal(runtimeCalls.length, 0);

    await scheduledRuns[0].runner();

    assert.equal(runtimeCalls.length, 1);
    assert.equal(runtimeCalls[0].taskId, "task_waiting_auto_execution_resume");
    assert.equal(runtimeCalls[0].novelId, "novel_waiting_auto_execution_resume");
    assert.equal(runtimeCalls[0].resumeCheckpointType, "chapter_batch_ready");
    assert.equal(runtimeCalls[0].allowSkipReviewBlockedChapter, false);
  } finally {
    service.continueCandidateStageTask = originalContinueCandidateStageTask;
    service.workflowService.getTaskById = originalGetTaskById;
    service.resolveAssetFirstRecovery = originalResolveAssetFirstRecovery;
    service.workflowService.markTaskRunning = originalMarkTaskRunning;
    service.scheduleBackgroundRun = originalScheduleBackgroundRun;
    service.autoExecutionRuntime.runFromReady = originalRunFromReady;
    restoreDirectorRunNode();
  }
});

test("continueTask replans the affected window before continuing from a replan checkpoint", async (t) => {
  stubDatabaseMethod(t, prisma.chapter, "findFirst", async ({ where, orderBy }) => {
    assert.equal(where.novelId, "novel_quality_repair_skip_normalized");
    assert.deepEqual(where.OR, [{ content: null }, { content: "" }]);
    assert.deepEqual(orderBy, { order: "asc" });
    return null;
  });
  stubDatabaseMethod(t, prisma.replanRun, "findFirst", async () => null);
  const service = new NovelDirectorService();
  routeTaskReaderThroughWorkflowMock(service);
  const originalContinueCandidateStageTask = service.continueCandidateStageTask;
  const originalGetTaskById = service.workflowService.getTaskById;
  const originalResolveAssetFirstRecovery = service.resolveAssetFirstRecovery;
  const originalMarkTaskRunning = service.workflowService.markTaskRunning;
  const originalScheduleBackgroundRun = service.scheduleBackgroundRun;
  const originalRunFromReady = service.autoExecutionRuntime.runFromReady;
  const originalReplanNovel = service.novelService.replanNovel;
  const runningCalls = [];
  const scheduledRuns = [];
  const runtimeCalls = [];
  const replanCalls = [];
  const restoreDirectorRunNode = stubDirectorRuntimeNode(service);

  service.continueCandidateStageTask = async () => false;
  service.resolveAssetFirstRecovery = async () => ({
    type: "auto_execution",
    resumeCheckpointType: "replan_required",
  });
  service.workflowService.getTaskById = async () => ({
    id: "task_quality_repair_skip_normalized",
    lane: "auto_director",
    status: "waiting_approval",
    pendingManualRecovery: false,
    novelId: "novel_quality_repair_skip_normalized",
    checkpointType: "replan_required",
    currentStage: "质量修复",
    currentItemKey: "quality_repair",
    resumeTargetJson: JSON.stringify({
      stage: "pipeline",
      chapterId: "chapter_6",
    }),
    lastError: "当前章需要先处理质量修复建议。",
    seedPayloadJson: JSON.stringify({
      directorInput: buildDirectorInput({
        workflowTaskId: "task_quality_repair_skip_normalized",
        runMode: "auto_to_execution",
      }),
      directorSession: {
        runMode: "auto_to_execution",
        phase: "chapter_execution",
        isBackgroundRunning: false,
        lockedScopes: ["basic", "story_macro", "character", "outline", "structured", "chapter", "pipeline"],
        reviewScope: null,
      },
      autoExecution: {
        enabled: true,
        mode: "chapter_range",
        scopeLabel: "第 5-8 章",
        startOrder: 5,
        endOrder: 8,
        totalChapterCount: 4,
        nextChapterId: "chapter_6",
        nextChapterOrder: 6,
        remainingChapterCount: 3,
        remainingChapterIds: ["chapter_6", "chapter_7", "chapter_8"],
        remainingChapterOrders: [6, 7, 8],
        pipelineJobId: "pipeline_waiting",
        pipelineStatus: "failed",
      },
    }),
  });
  service.workflowService.markTaskRunning = async (taskId, input) => {
    runningCalls.push({ taskId, ...input });
    return null;
  };
  service.scheduleBackgroundRun = (taskId, runner) => {
    scheduledRuns.push({ taskId, runner });
  };
  service.autoExecutionRuntime.runFromReady = async (input) => {
    runtimeCalls.push(input);
  };
  service.novelService.replanNovel = async (novelId, input) => {
    replanCalls.push({ novelId, ...input });
    return { affectedChapterIds: ["chapter_5", "chapter_6", "chapter_7"] };
  };

  try {
    await service.continueTask("task_quality_repair_skip_normalized", {
      continuationMode: "auto_execute_range",
    });
    assert.equal(runningCalls.length, 1);
    assert.equal(runningCalls[0].stage, "quality_repair");
    assert.equal(scheduledRuns.length, 1);

    await scheduledRuns[0].runner();

    assert.equal(replanCalls.length, 1);
    assert.equal(replanCalls[0].novelId, "novel_quality_repair_skip_normalized");
    assert.equal(replanCalls[0].chapterId, "chapter_6");
    assert.equal(replanCalls[0].windowSize, 3);
    assert.equal(replanCalls[0].triggerType, "director_replan_recovery");
    assert.equal(runtimeCalls.length, 1);
    assert.equal(runtimeCalls[0].resumeCheckpointType, "replan_required");
    assert.equal(runtimeCalls[0].skipCurrentQualityRepair, true);
    assert.equal(runtimeCalls[0].approveAutoExecutionScope, true);
    assert.equal(runningCalls[0].clearCheckpoint, false);
  } finally {
    service.continueCandidateStageTask = originalContinueCandidateStageTask;
    service.workflowService.getTaskById = originalGetTaskById;
    service.resolveAssetFirstRecovery = originalResolveAssetFirstRecovery;
    service.workflowService.markTaskRunning = originalMarkTaskRunning;
    service.scheduleBackgroundRun = originalScheduleBackgroundRun;
    service.autoExecutionRuntime.runFromReady = originalRunFromReady;
    service.novelService.replanNovel = originalReplanNovel;
    restoreDirectorRunNode();
  }
});

test("continueTask keeps the replan checkpoint when window replanning fails", async (t) => {
  stubDatabaseMethod(t, prisma.chapter, "findFirst", async ({ where }) => {
    assert.equal(where.novelId, "novel_replan_failure");
    return null;
  });
  stubDatabaseMethod(t, prisma.replanRun, "findFirst", async () => null);
  const service = new NovelDirectorService();
  routeTaskReaderThroughWorkflowMock(service);
  const originalContinueCandidateStageTask = service.continueCandidateStageTask;
  const originalGetTaskById = service.workflowService.getTaskById;
  const originalResolveAssetFirstRecovery = service.resolveAssetFirstRecovery;
  const originalMarkTaskRunning = service.workflowService.markTaskRunning;
  const originalScheduleBackgroundRun = service.scheduleBackgroundRun;
  const originalRunFromReady = service.autoExecutionRuntime.runFromReady;
  const originalReplanNovel = service.novelService.replanNovel;
  const scheduledRuns = [];
  const runtimeCalls = [];

  service.continueCandidateStageTask = async () => false;
  service.resolveAssetFirstRecovery = async () => ({
    type: "auto_execution",
    resumeCheckpointType: "replan_required",
  });
  service.workflowService.getTaskById = async () => ({
    id: "task_replan_failure",
    lane: "auto_director",
    status: "failed",
    pendingManualRecovery: false,
    novelId: "novel_replan_failure",
    checkpointType: "replan_required",
    currentStage: "质量修复",
    currentItemKey: "quality_repair",
    resumeTargetJson: JSON.stringify({ stage: "pipeline", chapterId: "chapter_14" }),
    lastError: "相邻章节计划需要调整。",
    seedPayloadJson: JSON.stringify({
      directorInput: buildDirectorInput({ workflowTaskId: "task_replan_failure", runMode: "auto_to_execution" }),
      autoExecution: {
        enabled: true,
        mode: "chapter_range",
        startOrder: 14,
        endOrder: 20,
        nextChapterId: "chapter_14",
        nextChapterOrder: 14,
        remainingChapterIds: ["chapter_14"],
        remainingChapterOrders: [14],
        remainingChapterCount: 1,
        pipelineJobId: "pipeline_failed",
        pipelineStatus: "succeeded",
      },
    }),
  });
  service.workflowService.markTaskRunning = async (_taskId, input) => {
    assert.equal(input.clearCheckpoint, false);
    return null;
  };
  service.scheduleBackgroundRun = (_taskId, runner) => scheduledRuns.push(runner);
  service.novelService.replanNovel = async () => {
    throw new Error("重规划模型调用失败");
  };
  service.autoExecutionRuntime.runFromReady = async (input) => runtimeCalls.push(input);

  try {
    await service.continueTask("task_replan_failure", { continuationMode: "auto_execute_range" });
    await assert.rejects(scheduledRuns[0](), /重规划模型调用失败/);
    assert.equal(runtimeCalls.length, 0);
  } finally {
    service.continueCandidateStageTask = originalContinueCandidateStageTask;
    service.workflowService.getTaskById = originalGetTaskById;
    service.resolveAssetFirstRecovery = originalResolveAssetFirstRecovery;
    service.workflowService.markTaskRunning = originalMarkTaskRunning;
    service.scheduleBackgroundRun = originalScheduleBackgroundRun;
    service.autoExecutionRuntime.runFromReady = originalRunFromReady;
    service.novelService.replanNovel = originalReplanNovel;
  }
});

test("continueTask resumes structured outline when stale chapter_range checkpoint lacks a fully detailed range", async () => {
  const service = new NovelDirectorService();
  routeTaskReaderThroughWorkflowMock(service);
  const originalContinueCandidateStageTask = service.continueCandidateStageTask;
  const originalGetTaskById = service.workflowService.getTaskById;
  const originalResolveAssetFirstRecovery = service.resolveAssetFirstRecovery;
  const originalAssertHighMemoryDirectorStartAllowed = service.assertHighMemoryDirectorStartAllowed;
  const originalMarkTaskRunning = service.workflowService.markTaskRunning;
  const originalScheduleBackgroundRun = service.scheduleBackgroundRun;
  const originalRunDirectorPipeline = service.runDirectorPipeline;
  const originalRunFromReady = service.autoExecutionRuntime.runFromReady;
  const runningCalls = [];
  const scheduledRuns = [];
  const pipelineRuns = [];
  const runtimeCalls = [];

  service.continueCandidateStageTask = async () => false;
  service.resolveAssetFirstRecovery = async () => ({
    type: "phase",
    phase: "structured_outline",
  });
  service.assertHighMemoryDirectorStartAllowed = async () => undefined;
  service.workflowService.getTaskById = async () => ({
    id: "task_stale_chapter_range_resume",
    lane: "auto_director",
    status: "waiting_approval",
    pendingManualRecovery: false,
    novelId: "novel_stale_chapter_range_resume",
    checkpointType: "chapter_batch_ready",
    currentItemKey: "chapter_batch_ready",
    resumeTargetJson: JSON.stringify({
      stage: "structured_outline",
      volumeId: "volume_1",
    }),
    seedPayloadJson: JSON.stringify({
      directorInput: buildDirectorInput({
        workflowTaskId: "task_stale_chapter_range_resume",
        runMode: "auto_to_ready",
      }),
      directorSession: {
        runMode: "auto_to_ready",
        phase: "front10_ready",
        isBackgroundRunning: false,
        lockedScopes: ["basic", "story_macro", "character", "outline", "structured", "chapter", "pipeline"],
        reviewScope: null,
      },
      autoExecution: {
        enabled: true,
        mode: "chapter_range",
        scopeLabel: "第 1-10 章",
        startOrder: 1,
        endOrder: 10,
        totalChapterCount: 10,
        nextChapterId: "chapter_1",
        nextChapterOrder: 1,
      },
    }),
  });
  service.workflowService.markTaskRunning = async (taskId, input) => {
    runningCalls.push({ taskId, ...input });
    return null;
  };
  service.scheduleBackgroundRun = (taskId, runner) => {
    scheduledRuns.push({ taskId, runner });
  };
  service.runDirectorPipeline = async (input) => {
    pipelineRuns.push(input);
  };
  service.autoExecutionRuntime.runFromReady = async (input) => {
    runtimeCalls.push(input);
  };

  try {
    await service.continueTask("task_stale_chapter_range_resume", {
      continuationMode: "auto_execute_range",
    });

    assert.equal(service.testTaskStateUpdates.length, 1);
    assert.equal(JSON.parse(service.testTaskStateUpdates[0].data.resumeTargetJson).volumeId, "volume_1");
    assert.equal(runningCalls.length, 1);
    assert.equal(runningCalls[0].stage, "structured_outline");
    assert.equal(scheduledRuns.length, 1);
    assert.equal(runtimeCalls.length, 0);

    await scheduledRuns[0].runner();

    assert.equal(pipelineRuns.length, 1);
    assert.equal(pipelineRuns[0].taskId, "task_stale_chapter_range_resume");
    assert.equal(pipelineRuns[0].novelId, "novel_stale_chapter_range_resume");
    assert.equal(pipelineRuns[0].startPhase, "structured_outline");
    assert.equal(pipelineRuns[0].input.runMode, "auto_to_execution");
    assert.equal(pipelineRuns[0].approveAutoExecutionScope, true);
    assert.equal(runtimeCalls.length, 0);
  } finally {
    service.continueCandidateStageTask = originalContinueCandidateStageTask;
    service.workflowService.getTaskById = originalGetTaskById;
    service.resolveAssetFirstRecovery = originalResolveAssetFirstRecovery;
    service.assertHighMemoryDirectorStartAllowed = originalAssertHighMemoryDirectorStartAllowed;
    service.workflowService.markTaskRunning = originalMarkTaskRunning;
    service.scheduleBackgroundRun = originalScheduleBackgroundRun;
    service.runDirectorPipeline = originalRunDirectorPipeline;
    service.autoExecutionRuntime.runFromReady = originalRunFromReady;
  }
});

test("runDirectorStructuredOutlinePhase resumes from the first incomplete beat and missing detail mode", async () => {
  const originals = {
    chapterFindMany: prisma.chapter.findMany,
    transaction: prisma.$transaction,
  };
  const baseWorkspace = createStructuredOutlineWorkspace();
  const chapterListCompletedWorkspace = buildVolumeWorkspaceDocument({
    ...baseWorkspace,
    volumes: baseWorkspace.volumes.map((volume) => (
      volume.id === "volume-2"
        ? {
          ...volume,
          chapters: [
            createVolumeChapter({
              id: "volume-2-chapter-1",
              volumeId: "volume-2",
              chapterOrder: 1,
              beatKey: "v2_open",
              purpose: "第二卷章节目标",
              conflictLevel: 3,
              revealLevel: 2,
              targetWordCount: 2600,
              mustAvoid: "不要提前透底",
              taskSheet: null,
            }),
          ],
        }
        : volume
    )),
  });
  const detailCompletedWorkspace = buildVolumeWorkspaceDocument({
    ...chapterListCompletedWorkspace,
    volumes: chapterListCompletedWorkspace.volumes.map((volume) => (
      volume.id === "volume-2"
        ? {
          ...volume,
          chapters: volume.chapters.map((chapter) => ({
            ...chapter,
            purpose: chapter.purpose ?? "第二卷章节目标",
            exclusiveEvent: "第二卷章节独占事件",
            endingState: "第二卷章节结束态",
            nextChapterEntryState: "第二卷章节下章入口",
            conflictLevel: chapter.conflictLevel ?? 3,
            revealLevel: chapter.revealLevel ?? 2,
            targetWordCount: chapter.targetWordCount ?? 2600,
            mustAvoid: chapter.mustAvoid ?? "不要提前透底",
            taskSheet: "第二卷章节任务单",
            sceneCards: createSceneCards({
              ...chapter,
              targetWordCount: chapter.targetWordCount ?? 2600,
            }),
          })),
        }
        : volume
    )),
  });

  const generateCalls = [];
  const persistCalls = [];
  const runningUpdates = [];
  const workflowRunningCalls = [];
  const checkpointCalls = [];
  prisma.chapter.findMany = async () => [{ id: "volume-2-chapter-1" }];
  prisma.$transaction = async (callback) => callback({
    chapter: { updateMany: async () => ({ count: 1 }) },
    chapterSummary: { deleteMany: async () => ({ count: 0 }) },
    consistencyFact: { deleteMany: async () => ({ count: 0 }) },
    characterTimeline: { deleteMany: async () => ({ count: 0 }) },
    characterCandidate: { deleteMany: async () => ({ count: 0 }) },
    characterFactionTrack: { deleteMany: async () => ({ count: 0 }) },
    characterRelationStage: { deleteMany: async () => ({ count: 0 }) },
    qualityReport: { deleteMany: async () => ({ count: 0 }) },
    auditReport: { deleteMany: async () => ({ count: 0 }) },
    stateChangeProposal: { deleteMany: async () => ({ count: 0 }) },
    openConflict: { deleteMany: async () => ({ count: 0 }) },
    storyStateSnapshot: { deleteMany: async () => ({ count: 0 }) },
  });

  try {
    await runDirectorStructuredOutlinePhase({
      taskId: "task_structured_resume",
      novelId: "novel_resume_outline",
      request: buildDirectorInput({
        workflowTaskId: "task_structured_resume",
        runMode: "auto_to_execution",
        writingLanguage: "zh-CN",
        autoExecutionPlan: {
          mode: "volume",
          volumeOrder: 2,
        },
      }),
      baseWorkspace,
      dependencies: {
        workflowService: {
          getTaskById: async (taskId) => ({
            id: taskId,
            lane: "auto_director",
            novelId: "novel_resume_outline",
            seedPayloadJson: JSON.stringify({
              directorInput: buildDirectorInput({
                workflowTaskId: taskId,
                runMode: "auto_to_execution",
                writingLanguage: "zh-CN",
                autoExecutionPlan: { mode: "volume", volumeOrder: 2 },
              }),
              runMode: "auto_to_execution",
              autoExecutionPlan: { mode: "volume", volumeOrder: 2 },
            }),
            resumeTargetJson: null,
          }),
          updateTaskWithRetry: async (input) => input,
          bootstrapTask: async () => ({ id: "task_structured_resume" }),
          markTaskRunning: async (taskId, input) => {
            workflowRunningCalls.push({ taskId, ...input });
            return null;
          },
          recordCheckpoint: async (taskId, input) => {
            checkpointCalls.push({ taskId, ...input });
            return null;
          },
        },
        novelContextService: {
          listChapters: async () => [
          {
            id: "volume-2-chapter-1",
            order: 2,
            generationState: "planned",
              conflictLevel: 3,
              revealLevel: 2,
              targetWordCount: 2600,
              mustAvoid: "不要提前透底",
              taskSheet: "第二卷章节任务单",
              sceneCards: createSceneCards({
                id: "volume-2-chapter-1",
                targetWordCount: 2600,
              }),
            },
          ],
          updateNovel: async () => null,
        },
        characterDynamicsService: {
          rebuildDynamics: async () => null,
        },
        characterPreparationService: {},
        volumeService: {
          generateVolumes: async (novelId, options) => {
            generateCalls.push({ novelId, ...options });
            if (options.scope === "chapter_list") {
              return chapterListCompletedWorkspace;
            }
            if (options.scope === "chapter_detail") {
              return detailCompletedWorkspace;
            }
            throw new Error(`unexpected scope: ${options.scope}`);
          },
          updateVolumes: async (novelId, workspace) => {
            persistCalls.push({ novelId, workspace });
            return workspace;
          },
          updateVolumesWithOptions: async (novelId, workspace) => {
            persistCalls.push({ novelId, workspace });
            return workspace;
          },
          syncVolumeChapters: async () => ({ preview: [] }),
          syncVolumeChaptersWithOptions: async () => ({ preview: [] }),
        },
      },
      callbacks: {
        buildDirectorSeedPayload: (request, novelId, extra = {}) => ({
          directorInput: request,
          novelId,
          ...extra,
        }),
        markDirectorTaskRunning: async (taskId, stage, itemKey, itemLabel, progress, options) => {
          runningUpdates.push({
            taskId,
            stage,
            itemKey,
            itemLabel,
            progress,
            options,
          });
        },
      },
    });
  } finally {
    prisma.chapter.findMany = originals.chapterFindMany;
    prisma.$transaction = originals.transaction;
  }

  assert.deepEqual(
    generateCalls.map((call) => ({
      scope: call.scope,
      targetVolumeId: call.targetVolumeId ?? null,
      targetChapterId: call.targetChapterId ?? null,
      detailMode: call.detailMode ?? null,
    })),
    [
      {
        scope: "chapter_list",
        targetVolumeId: "volume-2",
        targetChapterId: null,
        detailMode: null,
      },
      {
        scope: "chapter_detail",
        targetVolumeId: "volume-2",
        targetChapterId: "volume-2-chapter-1",
        detailMode: "task_sheet",
      },
    ],
  );
  const chapterListCall = generateCalls.find((call) => call.scope === "chapter_list");
  assert.equal(chapterListCall.persistIntermediateDocuments, true);
  assert.equal(chapterListCall.generationMode, "single_beat");
  assert.equal(chapterListCall.targetBeatKey, "v2_open");
  assert.equal(persistCalls.length, 3);
  assert.ok(runningUpdates.some((update) => (
    update.itemKey === "chapter_detail_bundle"
    && update.options?.chapterId === "volume-2-chapter-1"
    && update.options?.volumeId === "volume-2"
  )));
  assert.ok(workflowRunningCalls.some((call) => call.itemKey === "chapter_list" && call.volumeId === "volume-2"));
  assert.equal(checkpointCalls.length, 1);
  assert.equal(checkpointCalls[0].volumeId, "volume-2");
  assert.equal(checkpointCalls[0].chapterId, "volume-2-chapter-1");
});

test("runDirectorTrackedStep aborts the run helper signal when heartbeat observes cancellation", { timeout: 8000 }, async () => {
  let markCallCount = 0;
  let helperSignal = null;

  await assert.rejects(
    () => runDirectorTrackedStep({
      taskId: "task_cancel_signal",
      stage: "structured_outline",
      itemKey: "beat_sheet",
      itemLabel: "正在生成节奏板",
      progress: 0.72,
      heartbeatMs: 5000,
      callbacks: {
        markDirectorTaskRunning: async () => {
          markCallCount += 1;
          if (markCallCount > 1) {
            throw new Error("WORKFLOW_TASK_CANCELLED");
          }
        },
      },
      run: async ({ signal }) => {
        helperSignal = signal;
        assert.ok(signal, "expected tracked step helper to expose an AbortSignal");
        await new Promise((resolve, reject) => {
          const timeout = setTimeout(() => {
            reject(new Error("expected heartbeat cancellation to abort the signal"));
          }, 6500);
          signal.addEventListener("abort", () => {
            clearTimeout(timeout);
            reject(signal.reason ?? new Error("aborted"));
          }, { once: true });
        });
      },
    }),
    /取消|cancel/i,
  );

  assert.ok(helperSignal?.aborted);
  assert.ok(markCallCount > 1);
});
