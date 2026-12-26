const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

test("auto-prepare promotes gateable planning artifacts under auto driver and startup pauses legacy running V2 runs", () => {
  const root = path.resolve(__dirname, "../../../..");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "director-acceptance-fixes-"));
  const script = path.join(dir, "drill.cjs");
  fs.writeFileSync(script, String.raw`
const assert = require("node:assert/strict");
const path = require("node:path");
const server = path.join(process.env.DIRECTOR_NEXT_REPO_ROOT, "server");
const { prisma } = require(path.join(server, "dist/db/prisma"));
const { ensureRuntimeDatabaseReady } = require(path.join(server, "dist/db/runtimeMigrations"));
const { createProductionStepRegistry, directorProductionPlan } = require(path.join(server, "dist/modules/director/steps"));
const { createDirectorNextServices } = require(path.join(server, "dist/modules/director"));
const { project } = require(path.join(server, "dist/modules/director/domain"));
const { PrismaRunRepository } = require(path.join(server, "dist/modules/director/infrastructure"));
const {
  SERVER_RESTARTED_DIRECTOR_PAUSE_REASON,
  pauseInterruptedDirectorNextRunsOnStartup,
  reconcileOrphanDirectorNextGenerationJobs,
  reconcileStaleEpochDirectorNextRuns,
} = require(path.join(server, "dist/app/director/orphanJobs"));
const {
  CHAPTER_ARTIFACT_BOUNDARY_TYPE,
  buildChapterArtifactContentHash,
} = require(path.join(server, "dist/services/novel/runtime/artifactSync"));

async function main() {
  await ensureRuntimeDatabaseReady();

  // --- Issue 1: Step registry auto promotion ---
  const stepIds = directorProductionPlan.steps.map((s) => s.id);
  const draftHandlers = Object.fromEntries(
    stepIds.map((id) => [
      id,
      async (context) => ({
        artifact: {
          scope: context?.contract?.scope ?? "book",
          status: "draft",
          protectedUserContent: false,
          contentRef: id + ":ref",
          contentHash: id + ":hash",
        },
      }),
    ]),
  );
  const wrappedRegistry = createProductionStepRegistry(draftHandlers);
  for (const gateableStepId of ["character_setup", "volume_strategy"]) {
    const stepDef = directorProductionPlan.steps.find((s) => s.id === gateableStepId);
    const autoOut = await wrappedRegistry.get(gateableStepId)({
      runId: "r-auto",
      step: stepDef,
      contract: { driver: "auto" },
    });
    assert.equal(autoOut.artifact.status, "confirmed", gateableStepId + " must be confirmed under auto driver");

    const assistedOut = await wrappedRegistry.get(gateableStepId)({
      runId: "r-assisted",
      step: stepDef,
      contract: { driver: "assisted" },
    });
    assert.equal(assistedOut.artifact.status, "draft", gateableStepId + " must stay draft under assisted driver");

    const noContractOut = await wrappedRegistry.get(gateableStepId)({
      runId: "r-outline",
      step: stepDef,
    });
    assert.equal(noContractOut.artifact.status, "draft", gateableStepId + " without contract must stay draft");
  }

  // Full 7-step auto planning finishes cleanly and handing off to assisted does NOT re-open character_cast gate
  await prisma.novel.create({ data: { id: "auto-plan-book", title: "自动准备书", directorVersion: "v2" } });
  const planningSteps = directorProductionPlan.steps
    .filter((s) => !["chapter_detail_bundle", "execution_contract_sync", "chapter_batch"].includes(s.id))
    .map((s) => s.id);
  const autoServices = createDirectorNextServices({
    plan: directorProductionPlan,
    stepRegistry: wrappedRegistry,
    contractFactory: (input) => ({
      runId: input.runId,
      novelId: input.novelId,
      driver: input.driver,
      planVersion: directorProductionPlan.version,
      scope: "book",
      stepIdsInScope: input.stepIdsInScope,
      chapterRange: null,
      modelConfig: { route: "stub", model: "no-ai", version: "v1" },
      issuePolicy: { mode: "completion_first", version: "v1" },
      tokenBudget: null,
      rejectionBudget: 3,
    }),
    prepareOpen: async () => [{
      type: "novel_seed",
      scope: "book",
      status: "confirmed",
      protectedUserContent: true,
      contentRef: "seed:auto-plan-book",
      contentHash: "seed-hash",
    }],
  });
  const openedAuto = await autoServices.http.commandService.execute({
    type: "open_run",
    novelId: "auto-plan-book",
    driver: "auto",
    stepIdsInScope: planningSteps,
    idempotencyKey: "auto-plan-open",
  });
  for (let i = 0; i < 12; i += 1) {
    const ticked = await autoServices.worker.tick();
    if (!ticked) break;
  }
  const repo = new PrismaRunRepository();
  const autoControl = await repo.getControl(openedAuto.runId);
  assert.equal(autoControl.status, "completed", "auto planning 7/7 must complete without waiting_gate");
  const castArtifact = await prisma.directorNextArtifact.findFirst({
    where: { novelId: "auto-plan-book", type: "character_cast", scope: "book" },
    orderBy: { version: "desc" },
  });
  assert.equal(castArtifact.status, "confirmed");
  const volArtifact = await prisma.directorNextArtifact.findFirst({
    where: { novelId: "auto-plan-book", type: "volume_strategy", scope: "book" },
    orderBy: { version: "desc" },
  });
  assert.equal(volArtifact.status, "confirmed");

  // Re-opening with assisted on the same completed book planning scope must NOT stall at waiting_gate for character_cast
  const followAssisted = await autoServices.http.commandService.execute({
    type: "open_run",
    novelId: "auto-plan-book",
    driver: "assisted",
    stepIdsInScope: planningSteps,
    idempotencyKey: "follow-assisted-open",
  });
  await autoServices.worker.tick();
  const followControl = await repo.getControl(followAssisted.runId);
  assert.equal(followControl.status, "completed", "assisted follow-up on auto-prepared book must not re-open character_cast gate");

  // Unbound-outline full-auto writing (driver=auto with executionRange) still completes without opening gates
  await prisma.novel.create({ data: { id: "unbound-auto-write", title: "全自动写作回归书", directorVersion: "v2" } });
  const writeServices = createDirectorNextServices({
    plan: directorProductionPlan,
    stepRegistry: wrappedRegistry,
    contractFactory: (input) => ({
      runId: input.runId,
      novelId: input.novelId,
      driver: input.driver,
      planVersion: directorProductionPlan.version,
      scope: "chapters:1-3",
      stepIdsInScope: input.stepIdsInScope,
      chapterRange: { from: 1, to: 3 },
      modelConfig: { route: "stub", model: "no-ai", version: "v1" },
      issuePolicy: { mode: "completion_first", version: "v1" },
      tokenBudget: null,
      rejectionBudget: 3,
    }),
    prepareOpen: async () => [{
      type: "novel_seed",
      scope: "chapters:1-3",
      status: "confirmed",
      protectedUserContent: true,
      contentRef: "seed:unbound",
      contentHash: "seed-unbound-hash",
    }],
  });
  const writeRun = await writeServices.http.commandService.execute({
    type: "open_run",
    novelId: "unbound-auto-write",
    driver: "auto",
    stepIdsInScope: null,
    idempotencyKey: "unbound-write-open",
  });
  for (let i = 0; i < 16; i += 1) {
    const ticked = await writeServices.worker.tick();
    if (!ticked) break;
  }
  assert.equal((await repo.getControl(writeRun.runId)).status, "completed");

  // stage_review (assisted) still pauses at character_cast gate
  await prisma.novel.create({ data: { id: "assisted-stage-book", title: "逐阶段确认书", directorVersion: "v2" } });
  const assistedRun = await autoServices.http.commandService.execute({
    type: "open_run",
    novelId: "assisted-stage-book",
    driver: "assisted",
    stepIdsInScope: planningSteps,
    idempotencyKey: "assisted-stage-open",
  });
  for (let i = 0; i < 10; i += 1) {
    const ticked = await autoServices.worker.tick();
    if (!ticked) break;
    const ctrl = await repo.getControl(assistedRun.runId);
    if (ctrl.status === "waiting_gate") break;
  }
  const gatedCtrl = await repo.getControl(assistedRun.runId);
  assert.equal(gatedCtrl.status, "waiting_gate");
  assert.deepEqual(gatedCtrl.gate.artifactTypes, ["character_cast"]);

  // --- Issue 4: Startup pause of legacy running V2 runs ---
  let workerStepCalls = 0;
  const restartServices = createDirectorNextServices({
    plan: directorProductionPlan,
    stepRegistry: createProductionStepRegistry(Object.fromEntries(
      stepIds.map((id) => [
        id,
        async () => {
          workerStepCalls += 1;
          return {
            artifact: {
              scope: "book",
              status: "confirmed",
              protectedUserContent: false,
              contentRef: id + ":restart",
              contentHash: id + ":restart-hash",
            },
          };
        },
      ]),
    )),
    contractFactory: (input) => ({
      runId: input.runId,
      novelId: input.novelId,
      driver: input.driver,
      planVersion: directorProductionPlan.version,
      scope: "book",
      stepIdsInScope: input.stepIdsInScope,
      chapterRange: null,
      modelConfig: { route: "stub", model: "no-ai", version: "v1" },
      issuePolicy: { mode: "completion_first", version: "v1" },
      tokenBudget: null,
      rejectionBudget: 3,
    }),
    prepareOpen: async () => [{
      type: "novel_seed",
      scope: "book",
      status: "confirmed",
      protectedUserContent: true,
      contentRef: "seed:restart",
      contentHash: "seed-restart-hash",
    }],
  });

  // Cancel assisted-stage-book active gate run? Leave it as waiting_gate to verify startup does NOT touch waiting_gate.
  await prisma.novel.create({ data: { id: "legacy-running-book", title: "旧库运行中书", directorVersion: "v2" } });
  const ch6 = await prisma.chapter.create({
    data: { id: "legacy-ch6", novelId: "legacy-running-book", order: 6, title: "第六章", content: "已有草稿" },
  });
  const checkpoint667 = await prisma.chapterArtifactSyncCheckpoint.create({
    data: {
      novelId: "legacy-running-book",
      chapterId: ch6.id,
      artifactType: CHAPTER_ARTIFACT_BOUNDARY_TYPE,
      syncMode: "manual",
      status: "pending",
      contentHash: buildChapterArtifactContentHash("已有草稿"),
      metadataJson: JSON.stringify({ outcome: "manual_save" }),
    },
  });
  const v1Task = await prisma.novelWorkflowTask.create({
    data: { id: "v1-isolated-task", novelId: "legacy-running-book", lane: "auto_director", title: "V1 任务", status: "running", pendingManualRecovery: false, seedPayloadJson: "{}" },
  });
  const legacyRunning = await restartServices.http.commandService.execute({
    type: "open_run",
    novelId: "legacy-running-book",
    driver: "auto",
    stepIdsInScope: planningSteps,
    idempotencyKey: "legacy-running-open",
  });
  await prisma.directorNextRunControl.update({
    where: { runId: legacyRunning.runId },
    data: {
      status: "running",
      version: 2,
      cursorStepId: "chapter_batch",
      leaseOwner: "dead-process-1",
      leaseExpiresAt: new Date(Date.now() - 60_000),
      heartbeatAt: new Date(Date.now() - 60_000),
    },
  });
  await prisma.generationJob.create({
    data: {
      id: "legacy-running-job",
      novelId: "legacy-running-book",
      startOrder: 6,
      endOrder: 6,
      status: "running",
      executionOwner: "dead-process-1",
      executionLeaseExpiresAt: new Date(Date.now() - 60_000),
      heartbeatAt: new Date(Date.now() - 60_000),
      payload: JSON.stringify({ directorNext: { runId: legacyRunning.runId, decisions: [] } }),
    },
  });

  // Also create a queued run and a paused run to confirm they remain untouched
  await prisma.novel.create({ data: { id: "queued-book", title: "排队书", directorVersion: "v2" } });
  const queuedRun = await restartServices.http.commandService.execute({
    type: "open_run",
    novelId: "queued-book",
    driver: "auto",
    stepIdsInScope: planningSteps,
    idempotencyKey: "queued-open",
  });
  await prisma.novel.create({ data: { id: "user-paused-book", title: "手动暂停书", directorVersion: "v2" } });
  const userPausedRun = await restartServices.http.commandService.execute({
    type: "open_run",
    novelId: "user-paused-book",
    driver: "auto",
    stepIdsInScope: planningSteps,
    idempotencyKey: "user-paused-open",
  });
  await repo.transition(userPausedRun.runId, { type: "start" }, 0);
  await repo.transition(userPausedRun.runId, { type: "pause", pause: { kind: "manual_recovery", reason: "user_requested_pause" } }, 1);
  const userPausedBefore = await repo.getControl(userPausedRun.runId);

  // Run exact startup reconciliation sequence
  await reconcileStaleEpochDirectorNextRuns();
  const pausedRes = await pauseInterruptedDirectorNextRunsOnStartup();
  assert.deepEqual(pausedRes.runIds, [legacyRunning.runId]);
  assert.equal(pausedRes.paused, 1);
  const jobRes = await reconcileOrphanDirectorNextGenerationJobs({ isStartup: true });
  assert.equal(jobRes.leaseCleared, 1);

  // Verify legacy running run is paused safely with clear stop_signal and leases cleared
  const pausedRow = await prisma.directorNextRunControl.findUniqueOrThrow({ where: { runId: legacyRunning.runId } });
  assert.equal(pausedRow.status, "paused");
  assert.equal(pausedRow.cursorStepId, null);
  assert.equal(pausedRow.leaseOwner, null);
  assert.equal(pausedRow.leaseExpiresAt, null);
  assert.equal(pausedRow.heartbeatAt, null);
  assert.deepEqual(JSON.parse(pausedRow.pauseJson), {
    kind: "manual_recovery",
    reason: SERVER_RESTARTED_DIRECTOR_PAUSE_REASON,
  });
  const stopEvent = await prisma.directorNextEvent.findFirst({
    where: { runId: legacyRunning.runId, type: "stop_signal" },
    orderBy: { seq: "desc" },
  });
  assert.ok(stopEvent);
  assert.equal(JSON.parse(stopEvent.payloadJson).reason, SERVER_RESTARTED_DIRECTOR_PAUSE_REASON);

  // GenerationJob remains resumable with dead lease cleared
  const jobAfter = await prisma.generationJob.findUniqueOrThrow({ where: { id: "legacy-running-job" } });
  assert.equal(jobAfter.status, "running");
  assert.equal(jobAfter.executionOwner, null);
  assert.equal(jobAfter.executionLeaseExpiresAt, null);

  // Other runs, V1 task, and #667 checkpoint remain untouched
  assert.equal((await repo.getControl(assistedRun.runId)).status, "waiting_gate");
  assert.equal((await repo.getControl(queuedRun.runId)).status, "queued");
  assert.deepEqual(await repo.getControl(userPausedRun.runId), userPausedBefore);
  assert.equal((await prisma.novelWorkflowTask.findUniqueOrThrow({ where: { id: v1Task.id } })).status, "running");
  assert.equal((await prisma.chapterArtifactSyncCheckpoint.findUniqueOrThrow({ where: { id: checkpoint667.id } })).status, "pending");

  // Projected dashboard view shows friendly Chinese restart-pause explanation & resume action
  const legacyContract = await repo.getContract(legacyRunning.runId);
  const legacyControl = await repo.getControl(legacyRunning.runId);
  const dashboard = project({
    contract: legacyContract,
    control: legacyControl,
    plan: directorProductionPlan,
    facts: { artifacts: [], debts: [], stopSignal: JSON.parse(stopEvent.payloadJson) },
    artifactTypes: {},
    sourceRoute: "/lab/director/legacy-running-book",
  });
  assert.equal(dashboard.headline, "服务重启后已安全暂停，等待你确认继续");
  assert.match(dashboard.detail, /静默消耗模型额度/);
  assert.equal(dashboard.availableActions.find((a) => a.primary).command, "resume");

  // Worker must NOT auto-resume the paused run (zero step calls!)
  await prisma.directorNextRunControl.update({ where: { runId: queuedRun.runId }, data: { status: "cancelled" } });
  const tickedWithoutResume = await restartServices.worker.tick();
  assert.equal(tickedWithoutResume, false, "worker must not auto-resume server_restarted paused run");
  assert.equal(workerStepCalls, 0);

  // Explicit user resume clears stop_signal, transitions to running, and worker executes
  await restartServices.http.commandService.execute({
    type: "resume",
    runId: legacyRunning.runId,
    expectedVersion: legacyControl.version,
    idempotencyKey: "user-explicit-resume",
  });
  const resumedControl = await repo.getControl(legacyRunning.runId);
  assert.equal(resumedControl.status, "running");
  const clearedEvent = await prisma.directorNextEvent.findFirst({
    where: { runId: legacyRunning.runId, type: "stop_signal_cleared" },
    orderBy: { seq: "desc" },
  });
  assert.ok(clearedEvent);
  const tickedAfterResume = await restartServices.worker.tick();
  assert.equal(tickedAfterResume, true);
  assert.ok(workerStepCalls >= 1);

  await prisma.$disconnect();
}

main().catch(async (error) => {
  console.error(error);
  await prisma.$disconnect();
  process.exitCode = 1;
});
`);

  const env = {
    ...process.env,
    NODE_ENV: "test",
    AI_NOVEL_RUNTIME: "desktop",
    AI_NOVEL_APP_DATA_DIR: dir,
    DIRECTOR_NEXT_REPO_ROOT: root,
    DATABASE_URL: "file:" + path.join(dir, "acceptance.db").replace(/\\/g, "/"),
  };
  const result = execFileSync(process.execPath, [script], { cwd: root, env, encoding: "utf8", timeout: 60000 });
  void result;
});
