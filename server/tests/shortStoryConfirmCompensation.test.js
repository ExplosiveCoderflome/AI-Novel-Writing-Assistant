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
const direction = { id: "d1", title: "样例短篇", premise: "追查一份证据", coreExperience: "揭露真相",
  protagonist: "调查员", centralConflict: "证据遭到隐瞒", endingPromise: "真相公开", styleKeywords: ["紧凑"] };
const request = (key) => ({ directionId: "d1", narrativeForm: "short_story", targetWordCount: 3000,
  writingPlatform: "fanqie_free", idempotencyKey: key });

test.before(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "short-confirm-"));
  prisma = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: initializeTemporarySqliteDatabase(tempDir, "fixture.db") }) });
  require("../dist/db/prisma").prisma = prisma;
});
test.after(async () => {
  await prisma?.$disconnect();
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
});

async function fixture() {
  const id = `confirm-${++sequence}`;
  const task = await prisma.novelWorkflowTask.create({ data: { lane: "creation_studio", title: id, status: "waiting_approval",
    seedPayloadJson: JSON.stringify({ idea: "一个追查证据的故事", writingLanguage: "zh-CN" }) } });
  const intent = await prisma.novelIntentVersion.create({ data: { workflowTaskId: task.id, version: 1, status: "proposed", source: "initial",
    originalExpression: "一个追查证据的故事", structuredIntentJson: JSON.stringify({ understanding: "追查证据", recommendedTargetWordCount: 3000,
    directions: [direction], productionFoundation: { genre: { id: null }, primaryStoryMode: { id: null } } }), impactScopeJson: "{}" } });
  await prisma.novelWorkflowTask.update({ where: { id: task.id }, data: { seedPayloadJson: JSON.stringify({ idea: "一个追查证据的故事", writingLanguage: "zh-CN", currentIntentVersionId: intent.id }) } });
  return task;
}

function service() {
  const instance = new CreationStudioService();
  instance.workflowService = {
    getTaskByIdWithoutHealing: (id) => prisma.novelWorkflowTask.findUnique({ where: { id } }),
    async attachNovelToTask(id, novelId) {
      const row = await prisma.novelWorkflowTask.update({ where: { id }, data: { novelId } });
      return row;
    },
    async markTaskRunning(id, input) {
      return prisma.novelWorkflowTask.update({ where: { id }, data: { status: "running", currentItemKey: input.itemKey } });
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
    assert.equal(await prisma.novel.count({ where: { narrativeForm: "short_story" } }), sequence);
  } finally { writingPlatformProfileService.snapshot = original; production.schedule = originalSchedule; }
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

test("recovery rejects confirmations whose task violates short-story execution invariants", async () => {
  const novel = await prisma.novel.create({ data: { title: "恢复校验", narrativeForm: "short_story" } });
  const task = await prisma.novelWorkflowTask.create({ data: { lane: "creation_studio", title: "等待", status: "waiting_approval" } });
  await prisma.creationStudioConfirmation.create({ data: { workflowTaskId: task.id, idempotencyKey: "recover", narrativeForm: "short_story",
    novelId: novel.id, productionTaskId: task.id, status: "confirmed" } });
  const production = new ShortStoryProductionService();
  const scheduled = [];
  production.schedule = (id) => scheduled.push(id);
  await production.recoverPending();
  assert.ok(scheduled.includes(task.id));
  await prisma.novelWorkflowTask.update({ where: { id: task.id }, data: { status: "waiting_approval", checkpointType: "replan_required" } });
  scheduled.length = 0;
  await production.recoverPending();
  assert.equal(scheduled.includes(task.id), false);
});

test("post-transaction markTaskRunning failure preserves confirmed record; replay starts and schedules once", async () => {
  const task = await fixture();
  const studio = service();
  const realMark = studio.workflowService.markTaskRunning;
  let fail = true;
  studio.workflowService.markTaskRunning = async (...args) => { if (fail) throw Error("markRunning interrupted"); return realMark(...args); };
  let scheduled = 0;
  const production = require("../dist/modules/novel/short-story/application/ShortStoryProductionService").shortStoryProductionService;
  const originalSchedule = production.schedule;
  production.schedule = () => { scheduled++; };
  try {
    await assert.rejects(studio.confirm(task.id, request("mark-running")), /markRunning interrupted/);
    const confirmation = await prisma.creationStudioConfirmation.findUnique({ where: { workflowTaskId: task.id } });
    assert.equal(confirmation.status, "confirmed");
    assert.ok(confirmation.novelId);
    assert.equal((await prisma.novelWorkflowTask.findUnique({ where: { id: task.id } })).status, "waiting_approval");
    fail = false;
    await studio.confirm(task.id, request("mark-running"));
    assert.equal((await prisma.novelWorkflowTask.findUnique({ where: { id: task.id } })).status, "running");
    assert.equal(scheduled, 1);
    await studio.confirm(task.id, request("mark-running"));
    assert.equal(scheduled, 1);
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

test("recovery skips cancelled or manual-recovery tasks and is not starved by historical completed confirmations", async () => {
  for (let i = 0; i < 21; i++) {
    const doneNovel = await prisma.novel.create({ data: { title: `历史完成-${i}`, narrativeForm: "short_story" } });
    const doneTask = await prisma.novelWorkflowTask.create({ data: { novelId: doneNovel.id, lane: "creation_studio", title: `done-${i}`, status: "succeeded" } });
    await prisma.creationStudioConfirmation.create({ data: { workflowTaskId: doneTask.id, idempotencyKey: `done-${i}`, narrativeForm: "short_story",
      novelId: doneNovel.id, productionTaskId: doneTask.id, status: "confirmed" } });
  }
  const pendingNovel = await prisma.novel.create({ data: { title: "新待恢复", narrativeForm: "short_story" } });
  const pendingTask = await prisma.novelWorkflowTask.create({ data: { lane: "creation_studio", title: "新待恢复", status: "waiting_approval" } });
  await prisma.creationStudioConfirmation.create({ data: { workflowTaskId: pendingTask.id, idempotencyKey: "pending-new", narrativeForm: "short_story",
    novelId: pendingNovel.id, productionTaskId: pendingTask.id, status: "confirmed" } });
  const cancelledNovel = await prisma.novel.create({ data: { title: "已取消", narrativeForm: "short_story" } });
  const cancelledTask = await prisma.novelWorkflowTask.create({ data: { lane: "creation_studio", title: "已取消", status: "waiting_approval", cancelRequestedAt: new Date() } });
  await prisma.creationStudioConfirmation.create({ data: { workflowTaskId: cancelledTask.id, idempotencyKey: "cancelled-1", narrativeForm: "short_story",
    novelId: cancelledNovel.id, productionTaskId: cancelledTask.id, status: "confirmed" } });
  const production = new ShortStoryProductionService();
  const scheduled = [];
  production.schedule = (id) => scheduled.push(id);
  await production.recoverPending();
  assert.ok(scheduled.includes(pendingTask.id));
  assert.equal(scheduled.includes(cancelledTask.id), false);
});

test("recovery does not resume short stories paused for step review or replan", async () => {
  const pausedNovel = await prisma.novel.create({ data: { title: "待检查", narrativeForm: "short_story" } });
  const pausedTask = await prisma.novelWorkflowTask.create({ data: {
    novelId: pausedNovel.id, lane: "creation_studio", title: "待检查", status: "waiting_approval",
    checkpointType: "step_review_required",
  } });
  await prisma.creationStudioConfirmation.create({ data: {
    workflowTaskId: pausedTask.id, idempotencyKey: "paused-review", narrativeForm: "short_story",
    novelId: pausedNovel.id, productionTaskId: pausedTask.id, status: "confirmed",
  } });
  for (let i = 0; i < 21; i++) {
    const blockedNovel = await prisma.novel.create({ data: { title: `待重规划-${i}`, narrativeForm: "short_story" } });
    const blockedTask = await prisma.novelWorkflowTask.create({ data: {
      novelId: blockedNovel.id, lane: "creation_studio", title: `replan-${i}`, status: "waiting_approval",
      checkpointType: "replan_required",
    } });
    await prisma.creationStudioConfirmation.create({ data: {
      workflowTaskId: blockedTask.id, idempotencyKey: `replan-${i}`, narrativeForm: "short_story",
      novelId: blockedNovel.id, productionTaskId: blockedTask.id, status: "confirmed",
    } });
  }
  const pendingNovel = await prisma.novel.create({ data: { title: "检查点后仍待启动", narrativeForm: "short_story" } });
  const pendingTask = await prisma.novelWorkflowTask.create({ data: { lane: "creation_studio", title: "仍待启动", status: "waiting_approval" } });
  await prisma.creationStudioConfirmation.create({ data: {
    workflowTaskId: pendingTask.id, idempotencyKey: "pending-after-checkpoints", narrativeForm: "short_story",
    novelId: pendingNovel.id, productionTaskId: pendingTask.id, status: "confirmed",
  } });
  const production = new ShortStoryProductionService();
  const scheduled = [];
  production.schedule = (id) => scheduled.push(id);
  await production.recoverPending();
  assert.equal(scheduled.includes(pausedTask.id), false);
  assert.equal((await prisma.novelWorkflowTask.findUnique({ where: { id: pausedTask.id } })).status, "waiting_approval");
  assert.ok(scheduled.includes(pendingTask.id));
});
