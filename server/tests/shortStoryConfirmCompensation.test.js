const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { PrismaClient } = require("@prisma/client");
const { PrismaBetterSqlite3 } = require("@prisma/adapter-better-sqlite3");
const { initializeTemporarySqliteDatabase } = require("./testInfrastructure/tempSqliteDatabase.cjs");
const { CreationStudioService } = require("../dist/modules/novel/creation-studio/application/CreationStudioService");
const { ShortStoryProductionService } = require("../dist/modules/novel/short-story/application/ShortStoryProductionService");

let prisma;
let tempDir;
let sequence = 0;
const direction = {
  id: "d1", title: "样例短篇", premise: "追查一份证据", coreExperience: "揭露真相",
  protagonist: "调查员", centralConflict: "证据遭到隐瞒", endingPromise: "真相公开", styleKeywords: ["紧凑"],
};
const request = (key, overrides = {}) => ({
  directionId: "d1", narrativeForm: "short_story", targetWordCount: 3000,
  writingPlatform: "fanqie_free", idempotencyKey: key, ...overrides,
});

test.before(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "short-confirm-"));
  prisma = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: initializeTemporarySqliteDatabase(tempDir, "fixture.db", { autoCleanup: true }) }) });
  require("../dist/db/prisma").prisma = prisma;
});
test.after(async () => {
  await prisma?.$disconnect();
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
});

async function fixture(seedLanguage = "zh-CN") {
  const id = `confirm-${++sequence}`;
  const task = await prisma.novelWorkflowTask.create({
    data: {
      lane: "creation_studio", title: id, status: "waiting_approval",
      seedPayloadJson: JSON.stringify({ idea: "一个追查证据的故事", writingLanguage: seedLanguage }),
    },
  });
  const intent = await prisma.novelIntentVersion.create({
    data: {
      workflowTaskId: task.id, version: 1, status: "proposed", source: "initial",
      originalExpression: "一个追查证据的故事",
      structuredIntentJson: JSON.stringify({
        understanding: "追查证据", recommendedTargetWordCount: 3000,
        directions: [direction], productionFoundation: { genre: { id: null }, primaryStoryMode: { id: null } },
      }),
      impactScopeJson: "{}",
    },
  });
  await prisma.novelWorkflowTask.update({
    where: { id: task.id },
    data: { seedPayloadJson: JSON.stringify({ idea: "一个追查证据的故事", writingLanguage: seedLanguage, currentIntentVersionId: intent.id }) },
  });
  return task;
}

function service(deps = {}) {
  const instance = new CreationStudioService(deps);
  instance.workflowService = {
    getTaskByIdWithoutHealing: (id) => prisma.novelWorkflowTask.findUnique({ where: { id } }),
    async attachNovelToTask(id, novelId) {
      return prisma.novelWorkflowTask.update({ where: { id }, data: { novelId } });
    },
    async markTaskRunning(id, input) {
      const existing = await prisma.novelWorkflowTask.findUnique({ where: { id }, select: { seedPayloadJson: true } });
      const mergedSeed = input.seedPayload
        ? JSON.stringify({ ...(existing?.seedPayloadJson ? JSON.parse(existing.seedPayloadJson) : {}), ...input.seedPayload })
        : existing?.seedPayloadJson;
      return prisma.novelWorkflowTask.update({
        where: { id },
        data: { status: "running", currentItemKey: input.itemKey, seedPayloadJson: mergedSeed },
      });
    },
  };
  instance.runInterpretation = async () => {};
  return instance;
}

test("pre-transaction failure marks only claimed confirmation failed and same-key retry creates one novel", async () => {
  const task = await fixture();
  const studio = service();
  const production = require("../dist/modules/novel/short-story/application/ShortStoryProductionService").shortStoryProductionService;
  const originalSchedule = production.schedule;
  production.schedule = () => {};
  const { writingPlatformProfileService } = require("../dist/modules/novel/writing-platform");
  const original = writingPlatformProfileService.snapshot;
  let fail = true;
  writingPlatformProfileService.snapshot = async () => { if (fail) throw Error("snapshot interrupted"); return { profileVersion: 1 }; };
  try {
    await assert.rejects(studio.confirm(task.id, request("same")), /snapshot interrupted/);
    assert.equal((await prisma.creationStudioConfirmation.findUnique({ where: { workflowTaskId: task.id } })).status, "failed");
    fail = false;
    const result = await studio.confirm(task.id, request("same"));
    assert.equal(await prisma.novel.count({ where: { id: result.novelId } }), 1);
  } finally { writingPlatformProfileService.snapshot = original; production.schedule = originalSchedule; }
});

test("#529 concurrent retries after a failed confirmation atomically claim once and never create duplicate novels", async () => {
  const task = await fixture();
  const studio = service();
  const production = require("../dist/modules/novel/short-story/application/ShortStoryProductionService").shortStoryProductionService;
  const originalSchedule = production.schedule;
  production.schedule = () => {};
  const { writingPlatformProfileService } = require("../dist/modules/novel/writing-platform");
  const original = writingPlatformProfileService.snapshot;
  let fail = true;
  writingPlatformProfileService.snapshot = async () => {
    if (fail) throw new Error("snapshot transient error");
    await new Promise((resolve) => setTimeout(resolve, 40));
    return { profileVersion: 1 };
  };
  try {
    const beforeCount = await prisma.novel.count({ where: { narrativeForm: "short_story" } });
    await assert.rejects(studio.confirm(task.id, request("concurrent-key")), /snapshot transient error/);
    assert.equal((await prisma.creationStudioConfirmation.findUnique({ where: { workflowTaskId: task.id } })).status, "failed");
    fail = false;
    const outcomes = await Promise.allSettled([
      studio.confirm(task.id, request("concurrent-key")),
      studio.confirm(task.id, request("concurrent-key")),
    ]);
    const fulfilled = outcomes.filter((item) => item.status === "fulfilled");
    const rejected = outcomes.filter((item) => item.status === "rejected");
    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 1);
    assert.equal(rejected[0].reason.statusCode, 409);
    const afterCount = await prisma.novel.count({ where: { narrativeForm: "short_story" } });
    assert.equal(afterCount - beforeCount, 1);
  } finally { writingPlatformProfileService.snapshot = original; production.schedule = originalSchedule; }
});

test("#529 crashed claimed confirmation stays blocked within lease and reclaims atomically after lease expires", async () => {
  const task = await fixture();
  // Longer lease absorbs scheduling delay under full quality-suite CPU load.
  const claimLeaseMs = 2500;
  const studio = service({ claimLeaseMs });
  const production = require("../dist/modules/novel/short-story/application/ShortStoryProductionService").shortStoryProductionService;
  const originalSchedule = production.schedule;
  production.schedule = () => {};
  const { writingPlatformProfileService } = require("../dist/modules/novel/writing-platform");
  const original = writingPlatformProfileService.snapshot;
  writingPlatformProfileService.snapshot = async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
    return { profileVersion: 1 };
  };
  try {
    await prisma.creationStudioConfirmation.create({
      data: { workflowTaskId: task.id, idempotencyKey: "crashed-claim", narrativeForm: "short_story", status: "claimed" },
    });
    await assert.rejects(studio.confirm(task.id, request("crashed-claim")), (error) => error.statusCode === 409);

    await prisma.creationStudioConfirmation.update({
      where: { workflowTaskId: task.id },
      data: { updatedAt: new Date(Date.now() - claimLeaseMs - 500) },
    });
    const beforeCount = await prisma.novel.count({ where: { narrativeForm: "short_story" } });
    const outcomes = await Promise.allSettled([
      studio.confirm(task.id, request("crashed-claim")),
      studio.confirm(task.id, request("crashed-claim")),
    ]);
    assert.equal(outcomes.filter((item) => item.status === "fulfilled").length, 1);
    assert.equal(outcomes.filter((item) => item.status === "rejected").length, 1);
    assert.equal(await prisma.novel.count({ where: { narrativeForm: "short_story" } }) - beforeCount, 1);
  } finally { writingPlatformProfileService.snapshot = original; production.schedule = originalSchedule; }
});

test("#529 post-transaction interruption preserves confirmed English writingLanguage on both replay and startup recovery", async () => {
  const production = require("../dist/modules/novel/short-story/application/ShortStoryProductionService").shortStoryProductionService;
  const originalSchedule = production.schedule;
  production.schedule = () => {};
  try {
    // 1. Replay path
    const taskReplay = await fixture("zh-CN");
    const studio = service();
    const realAttach = studio.workflowService.attachNovelToTask;
    let fail = true;
    studio.workflowService.attachNovelToTask = async (...args) => { if (fail) throw Error("attach crash"); return realAttach(...args); };
    await assert.rejects(
      studio.confirm(taskReplay.id, request("en-replay", { writingLanguage: "en", targetWordCount: 1800 })),
      /attach crash/,
    );
    fail = false;
    const replayed = await studio.confirm(taskReplay.id, request("en-replay", { writingLanguage: "en", targetWordCount: 1800 }));
    const savedNovel = await prisma.novel.findUniqueOrThrow({ where: { id: replayed.novelId } });
    const savedTask = await prisma.novelWorkflowTask.findUniqueOrThrow({ where: { id: taskReplay.id } });
    assert.equal(savedNovel.writingLanguage, "en");
    assert.equal(JSON.parse(savedTask.seedPayloadJson).writingLanguage, "en");

    // 2. Startup recovery path
    const taskStartup = await fixture("zh-CN");
    const studio2 = service();
    studio2.workflowService.attachNovelToTask = async () => { throw new Error("process died after commit"); };
    await assert.rejects(
      studio2.confirm(taskStartup.id, request("en-startup", { writingLanguage: "en", targetWordCount: 1800 })),
      /process died after commit/,
    );
    const recoveryService = new ShortStoryProductionService();
    const scheduled = [];
    recoveryService.schedule = (id) => scheduled.push(id);
    await recoveryService.recoverPending();
    assert.ok(scheduled.includes(taskStartup.id));
    const recoveredTask = await prisma.novelWorkflowTask.findUniqueOrThrow({ where: { id: taskStartup.id } });
    assert.equal(recoveredTask.status, "running");
    assert.equal(JSON.parse(recoveredTask.seedPayloadJson).writingLanguage, "en");
  } finally { production.schedule = originalSchedule; }
});

test("post-transaction attach failure preserves confirmed record; replay attaches, starts and schedules once", async () => {
  const task = await fixture();
  const studio = service();
  const realAttach = studio.workflowService.attachNovelToTask;
  let fail = true;
  studio.workflowService.attachNovelToTask = async (...args) => { if (fail) throw Error("attach interrupted"); return realAttach(...args); };
  let scheduled = 0;
  const production = require("../dist/modules/novel/short-story/application/ShortStoryProductionService").shortStoryProductionService;
  const originalSchedule = production.schedule;
  production.schedule = () => { scheduled++; };
  try {
    await assert.rejects(studio.confirm(task.id, request("attach")), /attach interrupted/);
    const confirmation = await prisma.creationStudioConfirmation.findUnique({ where: { workflowTaskId: task.id } });
    assert.equal(confirmation.status, "confirmed");
    assert.ok(confirmation.novelId);
    fail = false;
    await studio.confirm(task.id, request("attach"));
    assert.equal((await prisma.novelWorkflowTask.findUnique({ where: { id: task.id } })).novelId, confirmation.novelId);
    assert.equal((await prisma.novelWorkflowTask.findUnique({ where: { id: task.id } })).status, "running");
    assert.equal(scheduled, 1);
    await studio.confirm(task.id, request("attach"));
    assert.equal(scheduled, 1);
  } finally { production.schedule = originalSchedule; }
});

test("post-transaction schedule failure leaves confirmation confirmed and replay does not duplicate the novel", async () => {
  const task = await fixture();
  const studio = service();
  const production = require("../dist/modules/novel/short-story/application/ShortStoryProductionService").shortStoryProductionService;
  const originalSchedule = production.schedule;
  let fail = true;
  production.schedule = () => { if (fail) throw Error("schedule interrupted"); };
  try {
    await assert.rejects(studio.confirm(task.id, request("schedule")), /schedule interrupted/);
    const first = await prisma.creationStudioConfirmation.findUnique({ where: { workflowTaskId: task.id } });
    assert.equal(first.status, "confirmed");
    fail = false;
    await studio.confirm(task.id, request("schedule"));
    assert.equal(await prisma.novel.count({ where: { id: first.novelId } }), 1);
    assert.equal((await prisma.novelWorkflowTask.findUnique({ where: { id: task.id } })).status, "running");
  } finally { production.schedule = originalSchedule; }
});

test("failed short-story confirmation stays retryable when a later validation error happens", async () => {
  const task = await fixture();
  const studio = service();
  const production = require("../dist/modules/novel/short-story/application/ShortStoryProductionService").shortStoryProductionService;
  const originalSchedule = production.schedule;
  production.schedule = () => {};
  const { writingPlatformProfileService } = require("../dist/modules/novel/writing-platform");
  const original = writingPlatformProfileService.snapshot;
  writingPlatformProfileService.snapshot = async () => { throw Error("snapshot interrupted"); };
  try {
    await assert.rejects(studio.confirm(task.id, request("retry-validate")), /snapshot interrupted/);
    assert.equal((await prisma.creationStudioConfirmation.findUnique({ where: { workflowTaskId: task.id } })).status, "failed");
    await assert.rejects(studio.confirm(task.id, { ...request("retry-validate"), directionId: "missing" }), /所选方向已失效/);
    assert.equal((await prisma.creationStudioConfirmation.findUnique({ where: { workflowTaskId: task.id } })).status, "failed");
    writingPlatformProfileService.snapshot = original;
    const result = await studio.confirm(task.id, request("retry-validate"));
    assert.equal(await prisma.novel.count({ where: { id: result.novelId } }), 1);
  } finally { writingPlatformProfileService.snapshot = original; production.schedule = originalSchedule; }
});

test("#529 startup recovery paginates beyond 20 confirmations and 20 queued tasks while skipping checkpoints and cancellations", async () => {
  const pendingConfirmTaskIds = [];
  for (let i = 0; i < 24; i++) {
    const n = await prisma.novel.create({ data: { title: `待启动确认-${i}`, narrativeForm: "short_story" } });
    const t = await prisma.novelWorkflowTask.create({ data: { lane: "creation_studio", title: `pc-${i}`, status: "waiting_approval" } });
    await prisma.creationStudioConfirmation.create({
      data: { workflowTaskId: t.id, idempotencyKey: `pc-${i}`, narrativeForm: "short_story", novelId: n.id, productionTaskId: t.id, status: "confirmed" },
    });
    pendingConfirmTaskIds.push(t.id);
  }
  const queuedTaskIds = [];
  for (let i = 0; i < 24; i++) {
    const n = await prisma.novel.create({ data: { title: `排队任务-${i}`, narrativeForm: "short_story" } });
    const t = await prisma.novelWorkflowTask.create({ data: { novelId: n.id, lane: "creation_studio", title: `qt-${i}`, status: "queued" } });
    queuedTaskIds.push(t.id);
  }
  const pausedNovel = await prisma.novel.create({ data: { title: "待检查", narrativeForm: "short_story" } });
  const pausedTask = await prisma.novelWorkflowTask.create({
    data: { novelId: pausedNovel.id, lane: "creation_studio", title: "paused", status: "waiting_approval", checkpointType: "step_review_required" },
  });
  await prisma.creationStudioConfirmation.create({
    data: { workflowTaskId: pausedTask.id, idempotencyKey: "paused-review", narrativeForm: "short_story", novelId: pausedNovel.id, productionTaskId: pausedTask.id, status: "confirmed" },
  });
  const cancelledNovel = await prisma.novel.create({ data: { title: "已取消", narrativeForm: "short_story" } });
  const cancelledTask = await prisma.novelWorkflowTask.create({
    data: { lane: "creation_studio", title: "cancelled", status: "waiting_approval", cancelRequestedAt: new Date() },
  });
  await prisma.creationStudioConfirmation.create({
    data: { workflowTaskId: cancelledTask.id, idempotencyKey: "cancelled-1", narrativeForm: "short_story", novelId: cancelledNovel.id, productionTaskId: cancelledTask.id, status: "confirmed" },
  });

  const production = new ShortStoryProductionService();
  const scheduled = [];
  production.schedule = (id) => scheduled.push(id);
  await production.recoverPending();

  for (const id of pendingConfirmTaskIds) assert.ok(scheduled.includes(id), `missing confirmed recovery ${id}`);
  for (const id of queuedTaskIds) assert.ok(scheduled.includes(id), `missing queued recovery ${id}`);
  assert.equal(scheduled.includes(pausedTask.id), false);
  assert.equal(scheduled.includes(cancelledTask.id), false);
});

test("#529 stale confirmation request resuming after lease expiry is fenced and cannot create a second novel or overwrite confirmation", async () => {
  const task = await fixture();
  const studio = service({ claimLeaseMs: 60 });
  const production = require("../dist/modules/novel/short-story/application/ShortStoryProductionService").shortStoryProductionService;
  const originalSchedule = production.schedule;
  production.schedule = () => {};
  const { writingPlatformProfileService } = require("../dist/modules/novel/writing-platform");
  const original = writingPlatformProfileService.snapshot;

  let releaseStaleA;
  let staleAEntered;
  const staleAEnteredPromise = new Promise((resolve) => { staleAEntered = resolve; });
  const staleAGate = new Promise((resolve) => { releaseStaleA = resolve; });
  let callIndex = 0;
  writingPlatformProfileService.snapshot = async () => {
    const current = ++callIndex;
    if (current === 1) {
      staleAEntered();
      await staleAGate;
    }
    return { profileVersion: 1 };
  };

  try {
    const beforeCount = await prisma.novel.count({ where: { narrativeForm: "short_story" } });
    // 1. Request A claims and blocks inside snapshot
    const promiseA = studio.confirm(task.id, request("stale-fence-key"));
    await staleAEnteredPromise;

    // 2. Wait until A's lease expires, then Request B reclaims and succeeds
    await new Promise((resolve) => setTimeout(resolve, 100));
    const resultB = await studio.confirm(task.id, request("stale-fence-key"));

    // 3. Unblock stale Request A; it must be fenced before creating a second novel
    releaseStaleA();
    await assert.rejects(promiseA, (error) => error.statusCode === 409);

    const afterCount = await prisma.novel.count({ where: { narrativeForm: "short_story" } });
    assert.equal(afterCount - beforeCount, 1, "expired request A must never create a second novel");
    const savedTask = await prisma.novelWorkflowTask.findUniqueOrThrow({ where: { id: task.id } });
    const savedConfirmation = await prisma.creationStudioConfirmation.findUniqueOrThrow({ where: { workflowTaskId: task.id } });
    assert.equal(savedTask.novelId, resultB.novelId);
    assert.equal(savedConfirmation.novelId, resultB.novelId);
    assert.equal(savedConfirmation.status, "confirmed");
    assert.equal(savedConfirmation.leaseToken, null);
  } finally {
    writingPlatformProfileService.snapshot = original;
    production.schedule = originalSchedule;
  }
});

test("#529 stale confirmation request failing after B reclaims cannot mark B's live claim failed", async () => {
  const task = await fixture();
  const studio = service({ claimLeaseMs: 60 });
  const production = require("../dist/modules/novel/short-story/application/ShortStoryProductionService").shortStoryProductionService;
  const originalSchedule = production.schedule;
  production.schedule = () => {};
  const { writingPlatformProfileService } = require("../dist/modules/novel/writing-platform");
  const original = writingPlatformProfileService.snapshot;

  let failA;
  let aEntered;
  let bEntered;
  let releaseB;
  const aEnteredPromise = new Promise((resolve) => { aEntered = resolve; });
  const bEnteredPromise = new Promise((resolve) => { bEntered = resolve; });
  const aGate = new Promise((_resolve, reject) => { failA = reject; });
  const bGate = new Promise((resolve) => { releaseB = resolve; });
  let callIndex = 0;
  writingPlatformProfileService.snapshot = async () => {
    const current = ++callIndex;
    if (current === 1) {
      aEntered();
      await aGate;
    }
    bEntered();
    await bGate;
    return { profileVersion: 1 };
  };

  try {
    const promiseA = studio.confirm(task.id, request("stale-fail-key"));
    await aEnteredPromise;
    await new Promise((resolve) => setTimeout(resolve, 100));
    const promiseB = studio.confirm(task.id, request("stale-fail-key"));
    await bEnteredPromise;

    failA(new Error("stale A network timeout"));
    await assert.rejects(promiseA, /stale A network timeout/);

    const duringB = await prisma.creationStudioConfirmation.findUniqueOrThrow({ where: { workflowTaskId: task.id } });
    assert.equal(duringB.status, "claimed", "stale A's catch must not flip B's active claim to failed");
    assert.ok(duringB.leaseToken);

    releaseB();
    const resultB = await promiseB;
    const finalConfirmation = await prisma.creationStudioConfirmation.findUniqueOrThrow({ where: { workflowTaskId: task.id } });
    assert.equal(finalConfirmation.status, "confirmed");
    assert.equal(finalConfirmation.novelId, resultB.novelId);
  } finally {
    writingPlatformProfileService.snapshot = original;
    production.schedule = originalSchedule;
  }
});

test("V2 long novel handoff finalizes the reserved book and replays a partially bound run once", async () => {
  const { launchNewDirectorBook } = require("../dist/app/director/newBook");
  await require("../dist/services/settings/LLMSelectionSettingsService").saveLLMSelectionSettings({
    provider: "openai", model: "test-no-invocation",
  });
  for (const interrupted of [false, true]) {
    const task = await fixture();
    const studio = new CreationStudioService();
    const input = request("handoff-" + task.id, { narrativeForm: "long_novel", targetWordCount: 100000 });
    const where = { workflowTaskId: task.id };
    const before = await prisma.novel.count();
    let launched;
    if (interrupted) {
      studio.configureLongNovelLauncher(async (...args) => {
        launched = await launchNewDirectorBook(...args);
        throw new Error("interrupted after opening run");
      });
      await assert.rejects(studio.confirm(task.id, input), /interrupted after opening run/);
      const partial = await prisma.creationStudioConfirmation.findUniqueOrThrow({ where });
      assert.equal(partial.novelId, launched.novel.id);
      assert.equal(partial.productionTaskId, null);
      assert.equal(partial.status, "failed");
      // Simulate the same binding left by a process that crashed before cleanup.
      await prisma.creationStudioConfirmation.update({ where, data: {
        status: "claimed", leaseToken: "expired", leaseExpiresAt: new Date(0),
      } });
    }
    studio.configureLongNovelLauncher(launchNewDirectorBook);
    const result = await studio.confirm(task.id, input);
    if (interrupted) assert.equal(result.productionTaskId, launched.workflowTaskId);
    assert.deepEqual(await studio.confirm(task.id, input), result);
    assert.equal(await prisma.novel.count(), before + 1);
    assert.equal(await prisma.directorNextRun.count({ where: { novelId: result.novelId } }), 1);
    const confirmation = await prisma.creationStudioConfirmation.findUniqueOrThrow({ where });
    assert.equal(confirmation.status, "handed_off");
    assert.equal(confirmation.novelId, result.novelId);
    assert.equal(confirmation.productionTaskId, result.productionTaskId);
    assert.equal(confirmation.leaseToken, null);
    assert.equal((await prisma.novelWorkflowTask.findUniqueOrThrow({ where: { id: task.id } })).status, "succeeded");
  }
});
