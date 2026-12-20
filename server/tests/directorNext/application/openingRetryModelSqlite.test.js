const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

test("V2 opening retry rebinds only the selected model and preserves failed commands", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opening-retry-"));
  process.env.AI_NOVEL_RUNTIME = "desktop";
  process.env.AI_NOVEL_APP_DATA_DIR = dir;
  process.env.DATABASE_URL = "file:" + path.join(dir, "retry.db").replace(/\\/g, "/");
  const { prisma } = require("../../../dist/db/prisma");
  const { ensureRuntimeDatabaseReady } = require("../../../dist/db/runtimeMigrations");
  const { prepareOpeningRetry } = require("../../../dist/app/director/opening/recovery");
  const { AutoDirectorFollowUpService } = require("../../../dist/services/task/autoDirectorFollowUps/AutoDirectorFollowUpService");
  t.after(async () => {
    await prisma.$disconnect();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await ensureRuntimeDatabaseReady();
  const original = { provider: "ollama", model: "same-model" };
  const selected = { provider: "custom_gateway", model: "same-model" };
  await prisma.aPIKey.create({ data: { ...original, isActive: false } });
  await prisma.aPIKey.create({ data: { ...selected, isActive: true, key: "test" } });
  const requests = {
    generate_candidates: "candidatesRequest", refine_candidates: "refinementRequest",
    patch_candidate: "candidatePatchRequest", refine_titles: "titleRefineRequest", confirm_candidate: "confirmRequest",
  };
  for (const [commandType, field] of Object.entries(requests)) {
    const taskId = "opening-" + commandType;
    const seed = { ...original, idea: "保留想法", temperature: 0.3, basicForm: { title: "原题" }, batches: [] };
    if (commandType === "refine_candidates") seed.llmOverride = { ...original, temperature: 0.4 };
    const task = await prisma.novelWorkflowTask.create({ data: {
      id: taskId, directorVersion: "v2", lane: "auto_director", title: "开书", status: "failed",
      currentItemKey: "candidate_direction_batch", pendingManualRecovery: true, seedPayloadJson: JSON.stringify(seed),
    } });
    const request = { ...seed, workflowTaskId: taskId, feedback: "保留反馈" };
    const failed = await prisma.directorRunCommand.create({ data: {
      taskId, commandType, status: "failed", idempotencyKey: "initial",
      payloadJson: JSON.stringify({ [field]: request }),
    } });
    if (commandType === "generate_candidates") {
      const detail = await new AutoDirectorFollowUpService().getDetail(taskId, { heal: false });
      const action = detail.availableActions.find(item => item.code === "go_candidate_selection");
      assert.equal(action.kind, "navigation");
      assert.equal(action.targetUrl, detail.task.sourceRoute);
      assert.ok(action.targetUrl.includes(taskId));
      assert.ok(!detail.availableActions.some(item => item.code === "continue_generic"));
    }
    await assert.rejects(prepareOpeningRetry(taskId), /停用/);
    await assert.rejects(prepareOpeningRetry(taskId, { ...selected, provider: "custom_removed" }), /移除/);
    assert.deepEqual(await prisma.novelWorkflowTask.findUniqueOrThrow({ where: { id: taskId } }), task);
    const accepted = await prepareOpeningRetry(taskId, selected);
    const duplicate = await prepareOpeningRetry(taskId, { ...selected, model: "different" });
    assert.equal(duplicate.commandId, accepted.commandId);
    assert.equal(await prisma.directorRunCommand.count({ where: { taskId } }), 2);
    const getCommand = id => prisma.directorRunCommand.findUniqueOrThrow({ where: { id } });
    assert.deepEqual(await getCommand(failed.id), failed);
    const next = await getCommand(accepted.commandId);
    assert.deepEqual(JSON.parse(next.payloadJson), { [field]: { ...request, ...selected } });
    const updated = await prisma.novelWorkflowTask.findUniqueOrThrow({ where: { id: taskId } });
    assert.equal(updated.pendingManualRecovery, false);
    if (seed.llmOverride) seed.llmOverride = { ...seed.llmOverride, ...selected };
    assert.deepEqual(JSON.parse(updated.seedPayloadJson), { ...seed, ...selected });
  }

  await t.test("follow-ups expose interrupted openings without claiming or rewriting them", async () => {
    const service = new AutoDirectorFollowUpService();
    const cases = [
      ["running", "running", 60000, false],
      ["queued", "leased", null, false],
      ["queued", "leased", -60000, true],
      ["running", "running", -60000, true],
    ];
    for (const [status, commandStatus, offset, interrupted] of cases) {
      const taskId = "lease-" + status + "-" + offset;
      const task = await prisma.novelWorkflowTask.create({ data: {
        id: taskId, directorVersion: "v2", lane: "auto_director", title: "开书", status,
        currentItemKey: "candidate_direction_batch", seedPayloadJson: JSON.stringify(original),
      } });
      const data = {
        taskId, commandType: "generate_candidates", leaseOwner: "worker", status: commandStatus,
        payloadJson: JSON.stringify({ candidatesRequest: { ...original, workflowTaskId: taskId } }),
      };
      // An older expired command must not hide a newer live or undated lease.
      await prisma.directorRunCommand.create({ data: {
        ...data, idempotencyKey: "older", createdAt: new Date(0), leaseExpiresAt: new Date(1),
      } });
      const latest = await prisma.directorRunCommand.create({ data: {
        ...data, idempotencyKey: "latest", leaseExpiresAt: offset === null ? null : new Date(Date.now() + offset),
      } });
      const detail = await service.getDetail(taskId, { heal: false });
      const action = detail.availableActions.find(item => item.code === "go_candidate_selection");
      assert.equal(Boolean(action), interrupted);
      assert.equal(detail.candidateSelectionUrl, interrupted ? detail.task.sourceRoute : null);
      assert.ok(!detail.availableActions.some(item => item.code === "continue_generic"));
      const item = (await service.list()).items.find(entry => entry.taskId === taskId);
      assert.equal(item.reason, interrupted ? "manual_recovery_required" : "auto_progress_running");
      assert.equal(item.status, detail.task.status);
      assert.equal(item.reasonLabel, detail.reasonLabel);
      assert.equal(item.availableActions.some(entry => entry.code === "go_candidate_selection"), interrupted);
      assert.equal((await service.getOverview()).countersByReason.manual_recovery_required, interrupted ? 1 : 0);
      assert.deepEqual(await prisma.novelWorkflowTask.findUniqueOrThrow({ where: { id: taskId } }), task);
      assert.deepEqual(await prisma.directorRunCommand.findUniqueOrThrow({ where: { id: latest.id } }), latest);
      if (interrupted) {
        assert.equal(action.targetUrl, detail.task.sourceRoute);
        const retry = await prepareOpeningRetry(taskId, selected);
        const next = await prisma.directorRunCommand.findUniqueOrThrow({ where: { id: retry.commandId } });
        assert.equal(JSON.parse(next.payloadJson).candidatesRequest.provider, selected.provider);
        assert.equal((await prisma.directorRunCommand.findUniqueOrThrow({ where: { id: latest.id } })).status, "stale");
      }
    }
  });

  // Clients that send an empty body retain the exact original payload.
  const taskId = "opening-legacy";
  const seedPayloadJson = JSON.stringify({ ...selected, idea: "原始想法" });
  await prisma.novelWorkflowTask.create({ data: {
    id: taskId, directorVersion: "v2", lane: "auto_director", title: "开书", status: "failed",
    pendingManualRecovery: true, seedPayloadJson: "invalid",
  } });
  const payloadJson = JSON.stringify({ candidatesRequest: { ...selected, workflowTaskId: taskId } }, null, 2);
  await prisma.directorRunCommand.create({ data: {
    taskId, commandType: "generate_candidates", status: "failed", idempotencyKey: "initial", payloadJson,
  } });
  await assert.rejects(prepareOpeningRetry(taskId, selected), /开书设置无法读取/);
  assert.equal(await prisma.directorRunCommand.count({ where: { taskId } }), 1);
  await prisma.novelWorkflowTask.update({ where: { id: taskId }, data: { seedPayloadJson } });
  const accepted = await prepareOpeningRetry(taskId);
  const next = await prisma.directorRunCommand.findUniqueOrThrow({ where: { id: accepted.commandId } });
  assert.equal(next.payloadJson, payloadJson);
  const updated = await prisma.novelWorkflowTask.findUniqueOrThrow({ where: { id: taskId } });
  assert.equal(updated.seedPayloadJson, seedPayloadJson);
});
