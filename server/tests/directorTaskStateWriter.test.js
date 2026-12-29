const test = require("node:test");
const assert = require("node:assert/strict");

const Module = require("node:module");
const originalLoad = Module._load;
let DirectorTaskStateWriter;
let NovelWorkflowService;
let NovelWorkflowApplicationService;
try {
  // Intercept before importing the service graph: these are memory-only tests.
  Module._load = function (request, parent, isMain) {
    if (/[\\/]db[\\/]prisma(?:\.js)?$/.test(request)) return { prisma: {} };
    return originalLoad.call(this, request, parent, isMain);
  };
  ({ DirectorTaskStateWriter } = require("../dist/services/novel/director/state/index.js"));
  ({ NovelWorkflowService } = require("../dist/services/novel/workflow/NovelWorkflowService.js"));
  ({ NovelWorkflowApplicationService } = require("../dist/services/novel/workflow/NovelWorkflowApplicationService.js"));
} finally {
  Module._load = originalLoad;
}

const {
  parseNovelWorkflowBootstrapBody,
  novelWorkflowBootstrapOptions,
} = require("../dist/services/novel/workflow/http/novelWorkflowBootstrapBody.js");

function referenceContract(closenessMode) {
  return {
    schemaVersion: 1, mode: "adaptation", adopted: true, closenessMode,
    bookAnalysisId: "analysis-1", documentId: "document-1", documentVersionId: "version-1",
    documentVersionNumber: 1, usedSectionKeys: ["plot_structure"], generatedAt: "2026-12-07T00:00:00.000Z",
    sourceTraits: ["强冲突"], bookRealization: ["使用新角色承接冲突节奏"],
    openingChapters: [1, 2, 3].map(chapterNumber => ({ chapterNumber, direction: `第${chapterNumber}章推进冲突` })),
    basis: [{ sectionKey: "plot_structure", fieldKeys: [], summary: "阶段结构" }],
    continuationFocus: null,
    adaptationFocus: { hooks: ["悬念"], conflictLoops: ["反击"], payoffRhythm: ["三章回报"], conversionPlan: "更换人物与世界" },
  };
}

function candidateReferenceHarness() {
  let task = {
    id: "candidate-reference", lane: "auto_director", novelId: null, status: "waiting_approval",
    seedPayloadJson: "{}", resumeTargetJson: null,
  };
  const writes = [];
  let beforeWrite;
  const store = {
    async getTaskById() { return task; },
    async updateTaskWithRetry({ where, data }) {
      if (beforeWrite) { beforeWrite(); beforeWrite = undefined; }
      if ((Object.hasOwn(where, "seedPayloadJson") && where.seedPayloadJson !== task.seedPayloadJson)
        || (Object.hasOwn(where, "novelId") && where.novelId !== task.novelId)) {
        throw Object.assign(new Error("Concurrent task update"), { code: "P2025" });
      }
      writes.push({ where, data });
      task = { ...task, ...data };
      return task;
    },
  };
  const application = new NovelWorkflowApplicationService(store);
  const writer = new DirectorTaskStateWriter({
    getTaskById: store.getTaskById,
    bootstrapTask: application.bootstrapTask.bind(application),
  });
  return {
    writer, writes,
    get task() { return task; },
    patchTask(patch) { task = { ...task, ...patch }; },
    beforeWrite(callback) { beforeWrite = callback; },
    initialize(directorState) {
      return writer.initializeTask({ workflowTaskId: task.id, lane: "auto_director", directorState });
    },
    adopt(contract, extra = {}) {
      const input = parseNovelWorkflowBootstrapBody({
        workflowTaskId: task.id, lane: "auto_director",
        seedPayload: { creativeCarryoverContract: contract, ...extra },
      });
      return writer.initializeTask(input, novelWorkflowBootstrapOptions(input));
    },
  };
}

test("an existing candidate task can adopt another closeness and continue generating without changing its launch or run state", async () => {
  const harness = candidateReferenceHarness();
  const original = referenceContract("same_genre_skeleton");
  await harness.initialize({
    creativeCarryoverContract: original, referenceClosenessMode: original.closenessMode,
    model: "launch-model", runMode: "auto_to_ready", batches: [{ id: "batch-1", candidates: [] }],
    referenceBookAnalysisId: "analysis-1",
  });
  for (const mode of ["structure_only", "same_genre_skeleton"]) {
    const next = referenceContract(mode);
    const expectedSeed = harness.task.seedPayloadJson;
    await harness.adopt(next); // Matches the browser's contract-only adoption payload.
    const saved = JSON.parse(harness.task.seedPayloadJson);
    assert.deepEqual(saved.creativeCarryoverContract, next);
    assert.equal(saved.referenceClosenessMode, mode);
    assert.equal(saved.model, "launch-model");
    assert.equal(saved.runMode, "auto_to_ready");
    assert.equal(saved.referenceBookAnalysisId, "analysis-1");
    assert.deepEqual(saved.batches, [{ id: "batch-1", candidates: [] }]);
    assert.equal(harness.writes.at(-1).where.seedPayloadJson, expectedSeed);
    assert.equal(harness.writes.at(-1).where.novelId, null);
    await harness.initialize({ creativeCarryoverContract: next, referenceClosenessMode: mode });
  }
  const saved = harness.task.seedPayloadJson;
  await assert.rejects(harness.initialize({
    creativeCarryoverContract: referenceContract("structure_only"), referenceClosenessMode: "structure_only",
  }), error => error.statusCode === 409
    && error.details?.code === "DIRECTOR_LAUNCH_CONTRACT_IMMUTABLE"
    && error.details?.uiMessage?.key === "serviceErrors:directorLaunchContractImmutable"
    && !/launch contract/i.test(error.message));
  assert.equal(harness.task.seedPayloadJson, saved);
  await harness.adopt(null);
  assert.equal(JSON.parse(harness.task.seedPayloadJson).creativeCarryoverContract, null);
  assert.equal(Object.hasOwn(JSON.parse(harness.task.seedPayloadJson), "referenceClosenessMode"), false);
});

for (const boundary of ["attached novel", "confirmed input"]) {
  test(`reference adoption remains frozen after ${boundary}`, async () => {
    const harness = candidateReferenceHarness();
    harness.patchTask(boundary === "attached novel"
      ? { novelId: "novel-1" }
      : { seedPayloadJson: JSON.stringify({ directorInput: { idea: "已确认方向" } }) });
    await assert.rejects(harness.adopt(referenceContract("structure_only")), error => error.statusCode === 409);
    assert.equal(harness.writes.length, 0);
  });
}

test("reference adoption rejects mismatched modes, unadopted plans and unrelated launch changes", async () => {
  const harness = candidateReferenceHarness();
  await harness.initialize({ model: "original-model" });
  for (const [contract, extra, pattern] of [
    [referenceContract("structure_only"), { referenceClosenessMode: "same_genre_skeleton" }, /不一致/],
    [{ ...referenceContract("structure_only"), adopted: false }, {}, /采用完整/],
    [referenceContract("structure_only"), { model: "different-model" }, error => error.statusCode === 409
      && error.details?.code === "DIRECTOR_LAUNCH_CONTRACT_IMMUTABLE"
      && error.details?.conflictField === "model"
      && error.details?.uiMessage?.key === "serviceErrors:directorLaunchContractImmutable"],
    [referenceContract("structure_only"), { directorInput: { idea: "确认同时修改" } }, /方向已确认/],
  ]) {
    const saved = harness.task.seedPayloadJson;
    await assert.rejects(harness.adopt(contract, extra), pattern);
    assert.equal(harness.task.seedPayloadJson, saved);
  }
});

test("concurrent confirmation prevents reference adoption from overwriting the newer snapshot", async () => {
  const harness = candidateReferenceHarness();
  await harness.initialize({ referenceClosenessMode: "same_genre_skeleton" });
  const confirmed = JSON.stringify({ directorInput: { idea: "并发确认方向" } });
  harness.beforeWrite(() => harness.patchTask({ seedPayloadJson: confirmed, novelId: "novel-1" }));
  await assert.rejects(harness.adopt(referenceContract("structure_only")), error => error.statusCode === 409);
  assert.equal(harness.task.seedPayloadJson, confirmed);
  assert.equal(harness.task.novelId, "novel-1");
});

test("a generation already saving its snapshot cannot restore a concurrently replaced reference", async () => {
  const harness = candidateReferenceHarness();
  const original = referenceContract("same_genre_skeleton");
  await harness.initialize({ creativeCarryoverContract: original, referenceClosenessMode: original.closenessMode });
  const adopted = JSON.stringify({
    creativeCarryoverContract: referenceContract("structure_only"), referenceClosenessMode: "structure_only",
  });
  harness.beforeWrite(() => harness.patchTask({ seedPayloadJson: adopted }));
  await assert.rejects(harness.initialize({ creativeCarryoverContract: original }), error => error.statusCode === 409);
  assert.equal(harness.task.seedPayloadJson, adopted);
});

test("semantic state transitions delegate to their workflow application methods", async () => {
  const calls = [];
  const workflow = {
    async recordCheckpoint(taskId, input) {
      calls.push(["completed", taskId, input]);
      return { id: taskId, status: "succeeded" };
    },
    async cancelTask(taskId) {
      calls.push(["cancelled", taskId]);
      return { id: taskId, status: "cancelled" };
    },
    async requeueTaskForRecovery(taskId, message, patch) {
      calls.push(["manual-recovery", taskId, message, patch]);
      return { id: taskId, status: "queued", pendingManualRecovery: true };
    },
  };
  const writer = new DirectorTaskStateWriter(workflow);

  await writer.markCompleted("task-complete", {
    stage: "chapter_execution",
    itemLabel: "全书已完成",
    checkpointSummary: "全书正文已完成。",
  });
  await writer.markCancelled("task-cancelled");
  await writer.markPendingManualRecovery("task-paused", "等待用户恢复", { stage: "chapter_execution" });

  assert.deepEqual(calls, [
    ["completed", "task-complete", {
      stage: "chapter_execution",
      checkpointType: "workflow_completed",
      itemLabel: "全书已完成",
      checkpointSummary: "全书正文已完成。",
    }],
    ["cancelled", "task-cancelled"],
    ["manual-recovery", "task-paused", "等待用户恢复", { stage: "chapter_execution" }],
  ]);
});

test("markRunning does not clear a pending manual recovery lock", async () => {
  const task = {
    id: "task-locked",
    novelId: "novel-1",
    lane: "auto_director",
    status: "queued",
    progress: 0.2,
    startedAt: null,
    checkpointType: "chapter_batch_ready",
    checkpointSummary: "等待用户恢复",
    currentStage: "chapter_execution",
    currentItemKey: "chapter_batch_ready",
    currentItemLabel: "等待用户恢复",
    pendingManualRecovery: true,
    cancelRequestedAt: null,
    seedPayloadJson: null,
  };
  const updates = [];
  const workflow = new NovelWorkflowService();
  workflow.getTaskById = async () => task;
  workflow.buildResumeTarget = () => ({ route: "/novels/novel-1/edit" });
  workflow.updateWorkflowTaskWithNotifications = async ({ before, data }) => {
    updates.push(data);
    return { ...before, ...data };
  };
  const writer = new DirectorTaskStateWriter(workflow);

  const updated = await writer.markRunning("task-locked", {
    stage: "chapter_execution",
    itemLabel: "正在执行章节",
    itemKey: "chapter_execution",
  });

  assert.equal(updated.pendingManualRecovery, true);
  assert.equal(Object.hasOwn(updates[0], "pendingManualRecovery"), false);
});

test("clearing manual recovery requires a command id and preserves its transaction", async () => {
  const updates = [];
  const transaction = { name: "caller transaction" };
  const writer = new DirectorTaskStateWriter({
    async updateTaskManyWithRetry(args, tx) {
      updates.push({ args, tx });
      return { count: 1 };
    },
  });

  assert.throws(() => writer.clearPendingManualRecovery({ where: { id: "task-1" } }), /user command id/);
  assert.throws(() => writer.updateRunState({ where: { id: "task-1" }, data: { pendingManualRecovery: false } }), /clearPendingManualRecovery/);
  assert.throws(
    () => writer.updateRunState({ where: { id: "task-1" }, data: { pendingManualRecovery: { set: false } } }, { many: true }),
    /clearPendingManualRecovery/,
  );

  await writer.clearPendingManualRecovery({ userCommandId: "command-1", where: { id: "task-1" } }, { transaction });
  assert.equal(updates.length, 1);
  assert.equal(updates[0].args.data.pendingManualRecovery, false);
  assert.equal(updates[0].tx, transaction);
});

test("run state updates cannot change the immutable launch contract", async () => {
  const currentState = {
    directorInput: { idea: "原始创意", runMode: "auto_to_ready" },
    runMode: "auto_to_ready",
    provider: "openai",
    model: "gpt-original",
    temperature: 0.2,
    directorSession: { phase: "story_macro" },
  };
  const workflow = {
    async getTaskById() {
      return { id: "task-1", lane: "auto_director", seedPayloadJson: JSON.stringify(currentState) };
    },
    async bootstrapTask(input) {
      return input;
    },
  };
  const writer = new DirectorTaskStateWriter(workflow);

  await assert.rejects(
    writer.initializeTask({
      workflowTaskId: "task-1",
      lane: "auto_director",
      title: "原始创意",
      directorState: {
        launch: {
          directorInput: { idea: "被改写的创意", runMode: "auto_to_ready" },
          runMode: "auto_to_ready",
          provider: "openai",
          model: "gpt-original",
          temperature: 0.2,
        },
        run: { directorSession: { phase: "story_macro" } },
      },
    }),
    error => error.statusCode === 409
      && error.details?.code === "DIRECTOR_LAUNCH_CONTRACT_IMMUTABLE"
      && error.details?.conflictField === "directorInput"
      && error.details?.uiMessage?.key === "serviceErrors:directorLaunchContractImmutable",
  );
});

test("updateDirectorRunState persists run data while preserving launch fields", async () => {
  const existing = {
    id: "task-run-patch",
    lane: "auto_director",
    seedPayloadJson: JSON.stringify({
      idea: "保持启动创意",
      runMode: "full_book_autopilot",
      model: "gpt-launch",
      autoExecution: { nextChapterId: "chapter-1" },
    }),
    resumeTargetJson: null,
  };
  const updates = [];
  const workflow = {
    async getTaskById() { return existing; },
    async updateTaskWithRetry(args) {
      updates.push(args);
      return args;
    },
  };
  const writer = new DirectorTaskStateWriter(workflow);

  await writer.updateDirectorRunState("task-run-patch", {
    autoExecution: { nextChapterId: "chapter-2" },
    llmOverride: { model: "gpt-run-override" },
    stepCalibration: { action: "regenerate", stepId: "story_macro" },
  });

  assert.equal(updates.length, 1);
  const persisted = JSON.parse(updates[0].data.seedPayloadJson);
  assert.equal(persisted.idea, "保持启动创意");
  assert.equal(persisted.runMode, "full_book_autopilot");
  assert.equal(persisted.model, "gpt-launch");
  assert.equal(persisted.autoExecution.nextChapterId, "chapter-2");
  assert.equal(persisted.llmOverride.model, "gpt-run-override");
  assert.equal(persisted.stepCalibration.action, "regenerate");
  await assert.rejects(
    () => writer.updateDirectorRunState("task-run-patch", { directorRuntime: { status: "running" } }),
    /cannot update directorRuntime/,
  );
});

test("updateDirectorRunStateMany keeps the caller filter and transaction while serializing run fields", async () => {
  const existing = {
    id: "task-run-many",
    lane: "auto_director",
    seedPayloadJson: JSON.stringify({ runMode: "stage_review", productionExperience: null }),
  };
  const calls = [];
  const transaction = { name: "selection transaction" };
  const writer = new DirectorTaskStateWriter({
    async getTaskById() { return existing; },
    async updateTaskManyWithRetry(args, tx) {
      calls.push({ args, tx });
      return { count: 1 };
    },
  });

  const result = await writer.updateDirectorRunStateMany({
    where: { id: "task-run-many", checkpointType: "production_experience_required" },
    data: { status: "waiting_approval" },
  }, { productionExperience: "professional" }, { transaction });

  assert.deepEqual(result, { count: 1 });
  assert.deepEqual(calls[0].args.where, { id: "task-run-many", checkpointType: "production_experience_required" });
  assert.equal(calls[0].args.data.status, "waiting_approval");
  assert.equal(JSON.parse(calls[0].args.data.seedPayloadJson).productionExperience, "professional");
  assert.equal(calls[0].tx, transaction);
});

test("updateDirectorRunStateFromTaskData keeps the launch contract fixed", async () => {
  const existing = {
    id: "task-flat-update",
    lane: "auto_director",
    seedPayloadJson: JSON.stringify({
      directorInput: { idea: "启动创意", runMode: "auto_to_ready" },
      runMode: "auto_to_ready",
      model: "gpt-launch",
    }),
  };
  const updates = [];
  const writer = new DirectorTaskStateWriter({
    async getTaskById() { return existing; },
    async updateTaskWithRetry(args) { updates.push(args); return args; },
  });

  await writer.updateDirectorRunStateFromTaskData("task-flat-update", {
    directorInput: { idea: "运行时变更", runMode: "full_book_autopilot" },
    runMode: "full_book_autopilot",
    model: "gpt-launch",
    autoExecution: { nextChapterId: "chapter-8" },
    resumeTarget: { stage: "pipeline", chapterId: "chapter-8" },
  });
  assert.equal(updates.length, 1);
  const persisted = JSON.parse(updates[0].data.seedPayloadJson);
  assert.equal(persisted.runMode, "auto_to_ready");
  assert.equal(persisted.model, "gpt-launch");
  assert.equal(persisted.directorInput.idea, "启动创意");
  assert.equal(persisted.directorInput.runMode, "auto_to_ready");
  assert.equal(persisted.autoExecution.nextChapterId, "chapter-8");
  assert.equal(updates[0].data.resumeTargetJson, JSON.stringify({ stage: "pipeline", chapterId: "chapter-8" }));
});

test("run updates ignore the deprecated director runtime snapshot", async () => {
  const existing = {
    id: "task-legacy-runtime",
    lane: "auto_director",
    seedPayloadJson: JSON.stringify({
      runMode: "auto_to_ready",
      directorRuntime: { status: "running", currentStep: "legacy-step" },
    }),
  };
  const updates = [];
  const writer = new DirectorTaskStateWriter({
    async getTaskById() { return existing; },
    async updateTaskWithRetry(args) { updates.push(args); return args; },
  });

  await writer.updateDirectorRunStateFromTaskData("task-legacy-runtime", {
    runMode: "auto_to_ready",
    directorRuntime: { status: "running", currentStep: "legacy-step" },
    directorSession: { phase: "chapter_execution" },
  });

  assert.equal(updates.length, 1);
  const persisted = JSON.parse(updates[0].data.seedPayloadJson);
  assert.equal(persisted.directorRuntime, undefined);
  assert.equal(persisted.runMode, "auto_to_ready");
  assert.deepEqual(persisted.directorSession, { phase: "chapter_execution" });
});

for (const pendingManualRecovery of [false, { set: false }]) {
  for (const entrypoint of ["updateRunState", "updateRunStateMany", "updateDirectorRunState", "updateDirectorRunStateMany", "updateDirectorRunStateFromTaskData"]) {
    test(`${entrypoint} rejects manual recovery clear ${JSON.stringify(pendingManualRecovery)} before persistence`, async () => {
      const writes = [];
      const writer = new DirectorTaskStateWriter({
        async getTaskById() {
          return { id: "task-locked", lane: "auto_director", pendingManualRecovery: true, seedPayloadJson: "{}" };
        },
        async updateTaskWithRetry(args) { writes.push(args); return args; },
        async updateTaskManyWithRetry(args) { writes.push(args); return { count: 1 }; },
      });
      const data = { pendingManualRecovery };
      await assert.rejects(async () => {
        if (entrypoint === "updateRunState") return writer.updateRunState({ where: { id: "task-locked" }, data });
        if (entrypoint === "updateRunStateMany") return writer.updateRunState({ where: { id: "task-locked" }, data }, { many: true });
        if (entrypoint === "updateDirectorRunStateMany") return writer.updateDirectorRunStateMany({ where: { id: "task-locked" }, data }, {});
        return writer[entrypoint]("task-locked", { directorSession: { phase: "chapter_execution" } }, data);
      }, /clearPendingManualRecovery/);
      assert.deepEqual(writes, []);
    });
  }
}

for (const scenario of [
  { name: "omitted", patch: {}, expected: { route: "/novels/novel-1/edit", chapterId: "saved-chapter" }, writesColumn: false },
  { name: "explicit null", patch: { resumeTarget: null }, expected: null, writesColumn: true },
  { name: "object", patch: { resumeTarget: { route: "/novels/novel-1/edit", chapterId: "next-chapter" } }, expected: { route: "/novels/novel-1/edit", chapterId: "next-chapter" }, writesColumn: true },
]) {
  test(`flat run update respects ${scenario.name} resume target`, async () => {
    let task = {
      id: "task-resume", lane: "auto_director", seedPayloadJson: JSON.stringify({ runMode: "auto_to_ready" }),
      resumeTargetJson: JSON.stringify({ route: "/novels/novel-1/edit", chapterId: "saved-chapter" }),
    };
    const writes = [];
    const writer = new DirectorTaskStateWriter({
      async getTaskById() { return task; },
      async updateTaskWithRetry({ data }) { writes.push(data); task = { ...task, ...data }; return task; },
    });
    await writer.updateDirectorRunStateFromTaskData(task.id, { directorSession: { phase: "chapter_execution" }, ...scenario.patch });
    assert.deepEqual(JSON.parse(task.resumeTargetJson), scenario.expected);
    assert.equal(Object.hasOwn(writes[0], "resumeTargetJson"), scenario.writesColumn);
    assert.equal(Object.hasOwn(JSON.parse(task.seedPayloadJson), "resumeTarget"), false);
  });
}

test("candidate checkpoint and retry use workflow transitions and preserve the manual lock", async () => {
  let task = {
    id: "task-candidate", lane: "auto_director", novelId: null, status: "running", progress: 0.1,
    checkpointType: null, pendingManualRecovery: true, cancelRequestedAt: null, attemptCount: 2,
    seedPayloadJson: JSON.stringify({ idea: "候选创意" }), milestonesJson: "[]",
  };
  const workflow = new NovelWorkflowService();
  workflow.getTaskById = async () => task;
  workflow.updateWorkflowTaskWithNotifications = async ({ data }) => (task = { ...task, ...data });
  const writer = new DirectorTaskStateWriter(workflow);
  await writer.markCandidateSelectionRequired(task.id, { summary: "请选择故事方向", seedPayload: { batches: [{ id: "batch-1" }] } });
  assert.equal(task.status, "waiting_approval");
  assert.equal(task.checkpointType, "candidate_selection_required");
  assert.deepEqual(JSON.parse(task.seedPayloadJson).batches, [{ id: "batch-1" }]);
  assert.equal(JSON.parse(task.seedPayloadJson).idea, "候选创意");
  assert.equal(task.pendingManualRecovery, true);
  await writer.retryTask(task.id);
  assert.equal(task.attemptCount, 3);
  assert.equal(task.status, "waiting_approval");
  assert.equal(task.pendingManualRecovery, true);
});

test("model retry override updates run state while preserving the launch contract", async () => {
  let task = {
    id: "task-model", lane: "auto_director", novelId: "novel-1",
    seedPayloadJson: JSON.stringify({
      directorInput: { idea: "创意", provider: "deepseek", model: "original-model", temperature: 0.7 },
      provider: "deepseek", model: "original-model", temperature: 0.7,
    }),
  };
  const initialLaunch = JSON.parse(task.seedPayloadJson);
  const workflow = {
    async getTaskById() { return task; },
    async updateTaskWithRetry({ data }) { task = { ...task, ...data }; return task; },
  };
  const application = new NovelWorkflowApplicationService(workflow);
  await application.applyAutoDirectorLlmOverride(task.id, { model: "retry-model", temperature: 0.3 });

  const saved = JSON.parse(task.seedPayloadJson);
  assert.equal(saved.model, initialLaunch.model);
  assert.deepEqual(saved.directorInput, { ...initialLaunch.directorInput, writingLanguage: "zh-CN" });
  assert.deepEqual(saved.llmOverride, { model: "retry-model", temperature: 0.3 });
});

function unboundCandidateHarness(directorVersion) {
  let task = {
    id: `candidate-${directorVersion}`,
    lane: "auto_director",
    directorVersion,
    novelId: null,
    status: "waiting_approval",
    seedPayloadJson: "{}",
    resumeTargetJson: null,
  };
  const writes = [];
  let beforeWrite;
  const store = {
    async getTaskById() { return task; },
    async updateTaskWithRetry({ where, data }) {
      if (beforeWrite) { beforeWrite(); beforeWrite = undefined; }
      if ((Object.hasOwn(where, "seedPayloadJson") && where.seedPayloadJson !== task.seedPayloadJson)
        || (Object.hasOwn(where, "novelId") && where.novelId !== task.novelId)) {
        throw Object.assign(new Error("Concurrent task update"), { code: "P2025" });
      }
      writes.push({ where, data });
      task = { ...task, ...data };
      return task;
    },
  };
  const application = new NovelWorkflowApplicationService(store);
  const writer = new DirectorTaskStateWriter({
    getTaskById: store.getTaskById,
    bootstrapTask: application.bootstrapTask.bind(application),
  });
  return {
    writer, writes,
    get task() { return task; },
    patchTask(patch) { task = { ...task, ...patch }; },
    beforeWrite(callback) { beforeWrite = callback; },
    prepare(directorState) {
      return writer.prepareOpeningCommand({
        workflowTaskId: task.id,
        lane: "auto_director",
        directorVersion,
        directorState,
      });
    },
    initialize(directorState, options) {
      return writer.initializeTask({
        workflowTaskId: task.id,
        lane: "auto_director",
        directorVersion,
        directorState,
      }, options);
    },
  };
}

for (const directorVersion of ["v1", "v2"]) {
  test(`unbound ${directorVersion} candidate task keeps initial launch baseline, allows model/temperature switches, guards stale workers, and clears override on confirm`, async () => {
    const harness = unboundCandidateHarness(directorVersion);

    // Round 1: first prepareOpeningCommand stores model A in launch (no llmOverride).
    await harness.prepare({ idea: "故事想法", runMode: "auto_to_ready", provider: "openai", model: "model-a", temperature: 0.7 });
    let saved = JSON.parse(harness.task.seedPayloadJson);
    assert.equal(saved.provider, "openai");
    assert.equal(saved.model, "model-a");
    assert.equal(saved.temperature, 0.7);
    assert.equal(saved.llmOverride, undefined);

    // Same model again (including omitting temperature) creates no redundant override or false conflict.
    await harness.prepare({ idea: "故事想法", runMode: "auto_to_ready", provider: "openai", model: "model-a" });
    saved = JSON.parse(harness.task.seedPayloadJson);
    assert.equal(saved.llmOverride, undefined);
    assert.equal(saved.temperature, 0.7);

    // prepareOpeningCommand=false with no override does not throw TypeError and still rejects tampering.
    await assert.rejects(
      harness.initialize({ idea: "故事想法", runMode: "auto_to_ready", provider: "anthropic", model: "tampered" }),
      error => error.statusCode === 409
        && error.details?.code === "DIRECTOR_LAUNCH_CONTRACT_IMMUTABLE"
        && error.details?.conflictField === "provider"
        && error.details?.uiMessage?.key === "serviceErrors:directorLaunchContractImmutable",
    );

    // First model switch (simulates switching top selector then clicking "refine candidates").
    const expectedBeforeSwitch = harness.task.seedPayloadJson;
    await harness.prepare({ idea: "故事想法", runMode: "auto_to_ready", provider: "anthropic", model: "model-b", temperature: 0.4 });
    assert.equal(harness.writes.at(-1).where.seedPayloadJson, expectedBeforeSwitch);
    saved = JSON.parse(harness.task.seedPayloadJson);
    assert.equal(saved.provider, "openai");
    assert.equal(saved.model, "model-a");
    assert.equal(saved.temperature, 0.7);
    assert.deepEqual(saved.llmOverride, { provider: "anthropic", model: "model-b", temperature: 0.4 });

    // Active worker persists progress with model B.
    await harness.initialize({ idea: "故事想法", runMode: "auto_to_ready", provider: "anthropic", model: "model-b", temperature: 0.4, batches: [{ id: "b2", candidates: [] }] });

    // Stale worker echoing model A is rejected with 409 openingRetryChanged.
    await assert.rejects(
      harness.initialize({ idea: "故事想法", runMode: "auto_to_ready", provider: "openai", model: "model-a", temperature: 0.7 }),
      error => error.statusCode === 409 && error.details?.uiMessage?.key === "serviceErrors:openingRetryChanged",
    );

    // Second switch back to original model updates override while keeping launch intact.
    await harness.prepare({ idea: "故事想法", runMode: "auto_to_ready", provider: "openai", model: "model-a", temperature: 0.7 });
    saved = JSON.parse(harness.task.seedPayloadJson);
    assert.equal(saved.model, "model-a");
    assert.deepEqual(saved.llmOverride, { provider: "openai", model: "model-a", temperature: 0.7 });

    // Switching only temperature (full payload and temperature-only payload).
    await harness.prepare({ idea: "故事想法", runMode: "auto_to_ready", temperature: 0.25 });
    saved = JSON.parse(harness.task.seedPayloadJson);
    assert.equal(saved.temperature, 0.7);
    assert.deepEqual(saved.llmOverride, { provider: "openai", model: "model-a", temperature: 0.25 });
    await assert.rejects(
      harness.initialize({ idea: "故事想法", runMode: "auto_to_ready", provider: "openai", model: "model-a", temperature: 0.7 }),
      error => error.statusCode === 409 && error.details?.uiMessage?.key === "serviceErrors:openingRetryChanged",
    );

    // Concurrent switch specifying model without temperature must not inherit stale baseline temperature.
    await harness.prepare({ idea: "故事想法", runMode: "auto_to_ready", provider: "anthropic", model: "model-c" });
    saved = JSON.parse(harness.task.seedPayloadJson);
    assert.deepEqual(saved.llmOverride, { provider: "anthropic", model: "model-c" });
    await harness.initialize({ idea: "故事想法", runMode: "auto_to_ready", provider: "anthropic", model: "model-c", temperature: null });

    // Confirmation replaces launch contract and clears llmOverride for both v1 and v2.
    await harness.initialize({
      idea: "故事想法",
      runMode: "auto_to_ready",
      provider: "anthropic",
      model: "model-c",
      temperature: 0.5,
      directorInput: { idea: "故事想法", runMode: "auto_to_ready", provider: "anthropic", model: "model-c", temperature: 0.5 },
    }, { replaceLaunchContract: "candidate_confirmation" });
    saved = JSON.parse(harness.task.seedPayloadJson);
    assert.equal(saved.provider, "anthropic");
    assert.equal(saved.model, "model-c");
    assert.equal(saved.temperature, 0.5);
    assert.equal(saved.llmOverride, undefined);
  });

  test(`concurrent seedPayload update during ${directorVersion} model switch returns 409 without overwriting`, async () => {
    const harness = unboundCandidateHarness(directorVersion);
    await harness.prepare({ idea: "故事想法", runMode: "auto_to_ready", provider: "openai", model: "model-a", temperature: 0.7 });
    const newer = JSON.stringify({
      idea: "故事想法",
      runMode: "auto_to_ready",
      provider: "openai",
      model: "model-a",
      temperature: 0.7,
      llmOverride: { provider: "google", model: "gemini-new", temperature: 0.3 },
    });
    harness.beforeWrite(() => harness.patchTask({ seedPayloadJson: newer }));
    await assert.rejects(
      harness.prepare({ idea: "故事想法", runMode: "auto_to_ready", provider: "anthropic", model: "model-b", temperature: 0.6 }),
      error => error.statusCode === 409
        && error.details?.uiMessage?.key === "serviceErrors:theBookDirectionChangedRefreshBeforeContinuing",
    );
    assert.equal(harness.task.seedPayloadJson, newer);
  });

  test(`bound ${directorVersion} task keeps launch contract immutable even with prepareOpeningCommand`, async () => {
    const harness = unboundCandidateHarness(directorVersion);
    await harness.prepare({ idea: "故事想法", runMode: "auto_to_ready", provider: "openai", model: "model-a", temperature: 0.7 });
    harness.patchTask({ novelId: "novel-bound" });
    await assert.rejects(
      harness.prepare({ idea: "故事想法", runMode: "auto_to_ready", provider: "anthropic", model: "model-b", temperature: 0.4 }),
      error => error.statusCode === 409
        && error.details?.code === "DIRECTOR_LAUNCH_CONTRACT_IMMUTABLE"
        && error.details?.conflictField === "provider"
        && error.details?.uiMessage?.key === "serviceErrors:directorLaunchContractImmutable",
    );
  });
}
