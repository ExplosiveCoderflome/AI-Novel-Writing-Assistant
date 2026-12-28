const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const express = require("express");
const Sqlite = require("better-sqlite3");
const { fullSchemaSql } = require("../../production/persistence/sqliteFixture.cjs");
const root = mkdtempSync(join(tmpdir(), "issue485-"));
const dbFile = join(root, "opening.sqlite");
const sqlite = new Sqlite(dbFile);
sqlite.exec(fullSchemaSql());
sqlite.close();
process.env.DATABASE_URL = "file:" + dbFile.replaceAll("\\", "/");
process.env.AI_NOVEL_DATABASE_MODE = "sqlite";
process.env.DIRECTOR_NEXT_ENABLED = "true";
const { prisma } = require("../../../dist/db/prisma");
const { errorHandler } = require("../../../dist/middleware/errorHandler");
const { createOriginalOpeningEntry, executeOpeningCommand } = require("../../../dist/app/director/opening");
const { getOpeningRetryPreview, prepareOpeningRetry } = require("../../../dist/app/director/opening/recovery");
const { AutoDirectorFollowUpService } = require("../../../dist/services/task/autoDirectorFollowUps/AutoDirectorFollowUpService");
const { DirectorTaskStateWriter } = require("../../../dist/services/novel/director/state/DirectorTaskStateWriter");
const { novelCreateResourceRecommendationService } = require("../../../dist/services/novel/NovelCreateResourceRecommendationService");
const { resolveModel } = require("../../../dist/llm/modelRouter");
const model = "codex/same-model";
const current = { provider: "custom:current", model, temperature: 0.6 };
const planner = { provider: "custom:planner", model, temperature: 0.25 };
const original = { provider: "ollama", model, temperature: 0.4 };
const taskById = id => prisma.novelWorkflowTask.findUniqueOrThrow({ where: { id } });
const commandById = id => prisma.directorRunCommand.findUniqueOrThrow({ where: { id } });
const selection = (preview, source) => {
  const { provider, model, temperature } = preview.options.find(item => item.source === source);
  return { failedCommandId: preview.failedCommandId, source, provider, model, temperature };
};
async function seed(id, commandType = "generate_candidates", key = "candidatesRequest", changes = {}) {
  const input = { idea: "保留想法", feedback: "保留反馈", workflowTaskId: id, estimatedChapterCount: 127, ...original };
  const seedPayloadJson = JSON.stringify({ ...input, basicForm: { title: "书名" }, batches: [] });
  await prisma.novelWorkflowTask.create({ data: {
    id, lane: "auto_director", directorVersion: "v2", title: "开书测试", status: "failed",
    pendingManualRecovery: true, seedPayloadJson, lastError: "transport error", ...changes,
  } });
  return prisma.directorRunCommand.create({ data: {
    taskId: id, commandType, idempotencyKey: "initial", status: "failed",
    errorMessage: "transport error", payloadJson: JSON.stringify({ [key]: input, extra: "keep" }),
  } });
}

test.before(async () => {
  for (const { provider } of [original, current, planner]) {
    await prisma.aPIKey.create({ data: {
      provider, model, isActive: provider !== "ollama", displayName: provider + " display",
      baseURL: "https://example.invalid/v1", key: "fixture-only",
    } });
  }
  await prisma.appSetting.create({ data: { key: "llm.currentSelection", value: JSON.stringify(current) } });
  await prisma.modelRouteConfig.create({ data: { taskType: "planner", ...planner } });
});
test.after(async () => {
  await prisma.$disconnect();
  if (process.env.ANW_TEST_KEEP_TEMP_DB !== "1") {
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  }
});

test("same model on a different provider: HTTP preview, disabled legacy retry, routing, follow-up and dispatch", async t => {
  const id = "switch";
  const failed = await seed(id);
  const task = await taskById(id);
  const scheduled = [];
  const app = express();
  app.use(express.json());
  app.use(createOriginalOpeningEntry({ schedule: commandId => scheduled.push(commandId), readTask: taskById }));
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}/tasks/${id}/opening-retry`;
  const post = body => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const preview = (await (await fetch(url)).json()).data;
  assert.equal(preview.failedCommandId, failed.id);
  assert.equal(preview.options[0].unavailable, "disabled");
  assert.deepEqual(preview.options.map(item => item.provider), [original.provider, current.provider, planner.provider]);
  assert.doesNotMatch(JSON.stringify(preview), /fixture-only|example.invalid|保留想法/);
  const followUps = new AutoDirectorFollowUpService();
  const detail = await followUps.getDetail(id);
  assert.equal(detail.openingRetry, true);
  assert.equal(detail.validationSummary, null);
  assert.deepEqual(detail.availableActions.map(a => a.code), ["open_detail"]);
  const choice = selection(preview, "route");
  assert.equal((await post({})).status, 409);
  assert.equal((await post(selection(preview, "original"))).status, 409);
  assert.equal((await post({ ...choice, provider: current.provider })).status, 409);
  assert.equal((await post({ ...choice, apiKey: "forbidden" })).status, 400);
  assert.deepEqual(await taskById(id), task);
  assert.deepEqual(scheduled, []);
  const response = await post(choice);
  assert.equal(response.status, 202);
  const { commandId } = (await response.json()).data;
  assert.deepEqual(scheduled, [commandId]);
  assert.equal((await prepareOpeningRetry(id, choice)).commandId, commandId);
  await assert.rejects(prepareOpeningRetry(id, selection(preview, "current")), { statusCode: 409 });
  assert.equal(await prisma.directorRunCommand.count({ where: { taskId: id } }), 2);
  assert.deepEqual(await commandById(failed.id), failed);
  const command = await commandById(commandId);
  const request = JSON.parse(command.payloadJson).candidatesRequest;
  assert.deepEqual(request, { ...JSON.parse(failed.payloadJson).candidatesRequest, ...planner });
  const queued = await taskById(id);
  assert.equal(queued.pendingManualRecovery, false);
  assert.equal(queued.status, "queued");
  assert.deepEqual(JSON.parse(queued.seedPayloadJson), { ...JSON.parse(task.seedPayloadJson), llmOverride: planner });
  const writer = new DirectorTaskStateWriter();
  await writer.initializeTask({ workflowTaskId: id, lane: "auto_director", directorState: { ...planner, batches: [] } });
  const after = JSON.parse((await taskById(id)).seedPayloadJson);
  assert.equal(after.provider, original.provider);
  assert.deepEqual(after.llmOverride, planner);
  let received;
  t.mock.method(novelCreateResourceRecommendationService, "resolveRequired", async input => {
    received = input;
    throw new Error("stop before network");
  });
  await assert.rejects(executeOpeningCommand(commandId), /stop before network/);
  assert.equal(received.provider, planner.provider);
  assert.equal(received.model, model);
  assert.equal(received.temperature, planner.temperature);
  assert.equal((await resolveModel("planner", received)).provider, planner.provider);
  const next = await followUps.getDetail(id);
  assert.equal(next.currentModel, planner.provider + "/" + model);
  assert.equal(next.task.provider, planner.provider);
  assert.equal(next.openingRetry, true);
  await assert.rejects(prepareOpeningRetry(id, choice), { statusCode: 409 });
  assert.equal((await taskById(id)).pendingManualRecovery, true);
  const nextPreview = await getOpeningRetryPreview(id);
  assert.equal(nextPreview.failedCommandId, commandId);
  assert.equal(selection(nextPreview, "original").provider, planner.provider);
  const second = await prepareOpeningRetry(id, selection(nextPreview, "current"));
  const nextRequest = JSON.parse((await commandById(second.commandId)).payloadJson).candidatesRequest;
  assert.deepEqual(nextRequest, { ...request, ...current });
  assert.equal(JSON.parse((await taskById(id)).seedPayloadJson).provider, original.provider);
});

test("an unpinned historical model never guesses a provider or unlocks on an empty request", async () => {
  const id = "unpinned";
  const failed = await seed(id);
  const input = { idea: "保留想法", model };
  await prisma.directorRunCommand.update({ where: { id: failed.id }, data: {
    payloadJson: JSON.stringify({ candidatesRequest: input }),
  } });
  const preview = await getOpeningRetryPreview(id);
  assert.deepEqual(preview.options.map(option => option.source), ["current", "route"]);
  await assert.rejects(prepareOpeningRetry(id), { statusCode: 409 });
  assert.equal((await taskById(id)).pendingManualRecovery, true);
  const accepted = await prepareOpeningRetry(id, selection(preview, "route"));
  assert.deepEqual(JSON.parse((await commandById(accepted.commandId)).payloadJson).candidatesRequest, { ...input, ...planner });
});

test("a late error from an expired lease cannot pause a newer retry", async t => {
  const id = "late-error";
  await seed(id);
  const first = await prepareOpeningRetry(id, selection(await getOpeningRetryPreview(id), "current"));
  let replacement;
  t.mock.method(novelCreateResourceRecommendationService, "resolveRequired", async () => {
    await prisma.directorRunCommand.update({ where: { id: first.commandId }, data: { leaseExpiresAt: new Date(0) } });
    replacement = await prepareOpeningRetry(id, selection(await getOpeningRetryPreview(id), "route"));
    throw new Error("late transport error");
  });
  await assert.rejects(executeOpeningCommand(first.commandId), /late transport error/);
  assert.equal((await commandById(first.commandId)).status, "stale");
  assert.equal((await commandById(replacement.commandId)).status, "queued");
  const task = await taskById(id);
  assert.equal(task.pendingManualRecovery, false);
  assert.equal(task.lastError, null);
  assert.deepEqual(JSON.parse(task.seedPayloadJson).llmOverride, planner);
});

test("new candidate rounds preserve the original launch until a deliberate confirmation", async () => {
  const id = "round";
  await seed(id);
  await prepareOpeningRetry(id, selection(await getOpeningRetryPreview(id), "route"));
  const writer = new DirectorTaskStateWriter();
  const task = { workflowTaskId: id, lane: "auto_director" };
  await writer.prepareOpeningCommand({ ...task, directorState: { ...current, batches: [] } });
  await writer.initializeTask({ ...task, directorState: { ...current, batches: [] } });
  await assert.rejects(writer.initializeTask({ ...task, directorState: { ...planner } }), { statusCode: 409 });
  const snapshot = JSON.parse((await taskById(id)).seedPayloadJson);
  assert.equal(snapshot.provider, original.provider);
  assert.deepEqual(snapshot.llmOverride, current);
  await writer.initializeTask({ ...task, directorState: { ...planner, directorInput: { ...planner, candidate: { id: "picked" } } } },
    { replaceLaunchContract: "candidate_confirmation" });
  const confirmed = JSON.parse((await taskById(id)).seedPayloadJson);
  assert.equal(confirmed.directorInput.provider, planner.provider);
  assert.equal(confirmed.llmOverride, undefined);
});

test("a successful retry reaches candidate selection without overwriting the original provider", async t => {
  const { NovelDirectorCandidateStageService } = require("../../../dist/services/novel/director/phases/novelDirectorCandidateStage");
  const id = "success";
  const failed = await seed(id);
  const { commandId } = await prepareOpeningRetry(id, selection(await getOpeningRetryPreview(id), "route"));
  t.mock.method(novelCreateResourceRecommendationService, "resolveRequired", async input => {
    assert.equal(input.provider, planner.provider);
    return { genreId: "genre", primaryStoryModeId: "mode", recommendation: {}, promptBlock: "fixture" };
  });
  const batch = { id: "batch", round: 1, roundLabel: "第 1 轮", candidates: [{ id: "a" }, { id: "b" }] };
  t.mock.method(NovelDirectorCandidateStageService.prototype, "generateBatch", async ({ options, idea }) => {
    assert.equal(idea, "保留想法");
    assert.equal(options.provider, planner.provider);
    assert.equal(options.model, planner.model);
    return { batch };
  });
  await executeOpeningCommand(commandId);
  const task = await taskById(id);
  const state = JSON.parse(task.seedPayloadJson);
  assert.equal(task.status, "waiting_approval");
  assert.equal(task.checkpointType, "candidate_selection_required");
  assert.equal(task.pendingManualRecovery, false);
  assert.deepEqual(state.batches, [batch]);
  assert.equal(state.provider, original.provider);
  assert.deepEqual(state.llmOverride, planner);
  assert.deepEqual(await commandById(failed.id), failed);
  assert.equal((await commandById(commandId)).status, "succeeded");
  await assert.rejects(getOpeningRetryPreview(id), { statusCode: 409 });

  const { DirectorCommandService } = require("../../../dist/services/novel/director/commands/DirectorCommandService");
  const next = await new DirectorCommandService().enqueueRefineCandidatesCommand({
    workflowTaskId: id, directorVersion: "v2", idea: "保留想法", feedback: "再生成一次",
    runMode: "auto_to_ready", previousBatches: [batch], ...current,
  });
  const refinement = JSON.parse((await commandById(next.commandId)).payloadJson).refinementRequest;
  assert.equal(refinement.provider, current.provider);
  assert.deepEqual(refinement.previousBatches, [batch]);
  assert.equal(JSON.parse((await taskById(id)).seedPayloadJson).provider, original.provider);
});

test("late success cannot overwrite completed replacement candidates, even on the same model", async t => {
  const { NovelDirectorCandidateStageService } = require("../../../dist/services/novel/director/phases/novelDirectorCandidateStage");
  const id = "late-success";
  await seed(id);
  const first = await prepareOpeningRetry(id, selection(await getOpeningRetryPreview(id), "current"));
  const batch = { id: "replacement", round: 1, roundLabel: "第 1 轮", candidates: [{ id: "a" }, { id: "b" }] };
  let replacement, completed;
  t.mock.method(novelCreateResourceRecommendationService, "resolveRequired", async () =>
    ({ genreId: "genre", primaryStoryModeId: "mode", recommendation: {}, promptBlock: "fixture" }));
  t.mock.method(NovelDirectorCandidateStageService.prototype, "generateBatch", async () => {
    if (replacement) return { batch };
    await prisma.directorRunCommand.update({ where: { id: first.commandId }, data: { leaseExpiresAt: new Date(0) } });
    replacement = await prepareOpeningRetry(id, selection(await getOpeningRetryPreview(id), "original"));
    await executeOpeningCommand(replacement.commandId);
    completed = await taskById(id);
    return { batch: { ...batch, id: "expired" } };
  });
  await assert.rejects(executeOpeningCommand(first.commandId), { statusCode: 409 });
  assert.equal((await commandById(first.commandId)).status, "stale");
  assert.equal((await commandById(replacement.commandId)).status, "succeeded");
  assert.deepEqual(await taskById(id), completed);
  const state = JSON.parse(completed.seedPayloadJson);
  assert.deepEqual(state.batches, [batch]);
  assert.equal(state.directorCommandResults[first.commandId], undefined);
  assert.deepEqual(state.directorCommandResults[replacement.commandId].result.batch, batch);
});

test("a superseded confirmation cannot attach its book or complete the replacement task", async t => {
  const id = "late-confirm";
  await seed(id, "confirm_candidate", "confirmRequest");
  const first = await prepareOpeningRetry(id, selection(await getOpeningRetryPreview(id), "current"));
  let replacement, queued;
  t.mock.method(require("../../../dist/app/director/newBook"), "launchNewDirectorBook", async (_, taskId, source, checkOwner) => {
    assert.equal(taskId, id);
    assert.equal(source, "original_opening");
    await checkOwner();
    await prisma.directorRunCommand.update({ where: { id: first.commandId }, data: { leaseExpiresAt: new Date(0) } });
    replacement = await prepareOpeningRetry(id, selection(await getOpeningRetryPreview(id), "route"));
    queued = await taskById(id);
    await assert.rejects(checkOwner(), { statusCode: 409 });
    return { novel: { id: "director-opening-book-" + id } };
  });
  await assert.rejects(executeOpeningCommand(first.commandId), { statusCode: 409 });
  assert.equal((await commandById(first.commandId)).status, "stale");
  assert.equal((await commandById(replacement.commandId)).status, "queued");
  assert.deepEqual(await taskById(id), queued);
  assert.equal(queued.novelId, null);
});

test("a cancellation after preview cannot be undone by a stale submit", async () => {
  const id = "cancel-after-preview";
  await seed(id);
  const request = selection(await getOpeningRetryPreview(id), "route");
  const cancelled = await prisma.novelWorkflowTask.update({ where: { id }, data: {
    status: "cancelled", cancelRequestedAt: new Date(), pendingManualRecovery: false,
  } });
  await assert.rejects(prepareOpeningRetry(id, request), { statusCode: 409 });
  assert.deepEqual(await taskById(id), cancelled);
  assert.equal(await prisma.directorRunCommand.count({ where: { taskId: id } }), 1);
});

test("malformed settings reject preview and submission without changing data or releasing recovery", async () => {
  for (const [index, invalid] of ['{"idea":"old",', "[]", "null", "42", ""].entries()) {
    const id = "bad-seed-" + index;
    const failed = await seed(id);
    const choice = selection(await getOpeningRetryPreview(id), "current");
    const before = await prisma.novelWorkflowTask.update({ where: { id }, data: { seedPayloadJson: invalid } });
    await assert.rejects(getOpeningRetryPreview(id), { statusCode: 409 });
    await assert.rejects(prepareOpeningRetry(id, choice), { statusCode: 409 });
    assert.deepEqual(await taskById(id), before);
    assert.deepEqual(await commandById(failed.id), failed);
    assert.equal(await prisma.directorRunCommand.count({ where: { taskId: id } }), 1);
  }
});

test("task detail only offers model selection for recoverable V2 openings", async () => {
  const { NovelWorkflowTaskAdapter } = require("../../../dist/services/task/adapters/NovelWorkflowTaskAdapter");
  const adapter = new NovelWorkflowTaskAdapter();
  for (const [key, changes, expected] of [
    ["paused", { status: "queued" }, true],
    ["failed", { pendingManualRecovery: false }, true],
    ["legacy", { directorVersion: "v1" }, false],
    ["cancelling", { cancelRequestedAt: new Date() }, false],
    ["cancelled", { status: "cancelled" }, false],
    ["done", { status: "succeeded" }, false],
  ]) {
    const id = "picker-" + key;
    await seed(id, undefined, undefined, changes);
    const before = await taskById(id);
    assert.equal(Boolean((await adapter.detail(id)).meta.openingRetry), expected, key);
    assert.equal(Boolean((await adapter.detailCompact(id)).meta.openingRetry), expected, key);
    assert.deepEqual(await taskById(id), before);
  }
});

test("follow-up list, counts and detail use only the latest opening lease without mutating it", async () => {
  const svc = new AutoDirectorFollowUpService();
  const before = (await svc.getOverview()).countersByReason.manual_recovery_required;
  for (const [status, lease, offset, interrupted] of [
    ["running", "running", 60000, false], ["queued", "leased", null, false],
    ["queued", "leased", -60000, true], ["running", "running", -60000, true],
  ]) {
    const id = "lease-" + status + "-" + offset;
    const old = await seed(id, undefined, undefined, { status, pendingManualRecovery: false, lastError: null });
    const task = await taskById(id);
    await prisma.directorRunCommand.update({ where: { id: old.id }, data: {
      createdAt: new Date(0), status: "running", leaseOwner: "old", leaseExpiresAt: new Date(1),
    } });
    const latest = await prisma.directorRunCommand.create({ data: {
      taskId: id, commandType: old.commandType, payloadJson: old.payloadJson, idempotencyKey: "latest",
      leaseOwner: "current", status: lease, leaseExpiresAt: offset === null ? null : new Date(Date.now() + offset),
    } });
    const detail = await svc.getDetail(id, { heal: false });
    const item = (await svc.list({ pageSize: 100 })).items.find(entry => entry.taskId === id);
    assert.equal(item.reason, interrupted ? "manual_recovery_required" : "auto_progress_running");
    assert.equal(item.status, detail.task.status);
    assert.equal(item.reasonLabel, detail.reasonLabel);
    assert.equal(Boolean(detail.task.meta.openingRetry), interrupted);
    assert.equal(Boolean(detail.openingRetry), interrupted);
    assert.equal(Boolean(item.openingRetry), interrupted);
    assert.equal((await svc.getOverview()).countersByReason.manual_recovery_required, before + Number(interrupted));
    assert.deepEqual(await taskById(id), task);
    assert.deepEqual(await commandById(latest.id), latest);
    if (interrupted) {
      assert.equal(item.supportsBatch, false);
      assert.deepEqual(detail.availableActions.map(a => a.code), ["open_detail"]);
      await prepareOpeningRetry(id, selection(await getOpeningRetryPreview(id), "current"));
      assert.equal((await commandById(latest.id)).status, "stale");
      assert.equal((await svc.getDetail(id)).openingRetry, undefined);
    } else {
      await assert.rejects(getOpeningRetryPreview(id), { statusCode: 409 });
    }
  }
});

test("all pre-book command shapes preserve their original input and apply only the chosen model", async () => {
  for (const [type, key] of [
    ["generate_candidates", "candidatesRequest"], ["refine_candidates", "refinementRequest"],
    ["patch_candidate", "candidatePatchRequest"], ["refine_titles", "titleRefineRequest"], ["confirm_candidate", "confirmRequest"],
  ]) {
    const old = await seed(type, type, key);
    const choice = selection(await getOpeningRetryPreview(type), "current");
    const retried = await prepareOpeningRetry(type, choice);
    const payload = JSON.parse((await commandById(retried.commandId)).payloadJson);
    assert.deepEqual(payload, { [key]: { ...JSON.parse(old.payloadJson)[key], ...current }, extra: "keep" });
    assert.deepEqual(await commandById(old.id), old);
  }
});

test("stale settings and supplier disabled after enqueue stop retries without losing the manual lock", async () => {
  const id = "changed";
  await seed(id);
  const preview = await getOpeningRetryPreview(id);
  const choice = selection(preview, "route");
  await prisma.modelRouteConfig.update({ where: { taskType: "planner" }, data: { temperature: 0.1 } });
  await assert.rejects(prepareOpeningRetry(id, choice), { statusCode: 409 });
  assert.equal((await taskById(id)).pendingManualRecovery, true);
  assert.equal(await prisma.directorRunCommand.count({ where: { taskId: id } }), 1);
  const { commandId } = await prepareOpeningRetry(id, selection(preview, "current"));
  await prisma.aPIKey.update({ where: { provider: current.provider }, data: { isActive: false } });
  await assert.rejects(executeOpeningCommand(commandId), /已停用/);
  assert.equal((await commandById(commandId)).status, "failed");
  assert.equal((await taskById(id)).pendingManualRecovery, true);
});

test("V1, cancelled, non-opening and invalid requests are never unlocked", async () => {
  for (const [id, changes, type, key] of [
    ["v1", { directorVersion: "v1" }], ["cancelled", { status: "cancelled" }], ["finished", { status: "succeeded" }],
    ["cancelling", { cancelRequestedAt: new Date() }],
    ["production", {}, "continue"], ["invalid", {}, "generate_candidates", "wrongKey"],
  ]) {
    await seed(id, type, key, changes);
    await assert.rejects(getOpeningRetryPreview(id), { statusCode: 409 });
    await assert.rejects(prepareOpeningRetry(id), { statusCode: 409 });
    assert.equal((await taskById(id)).pendingManualRecovery, true);
  }
});

for (const directorVersion of ["v2", "v1"]) {
  test(`opening candidate flow (${directorVersion}): switching model or temperature before refine/patch/refine_titles preserves launch and clears override on confirm`, async () => {
    const { DirectorCommandService } = require("../../../dist/services/novel/director/commands/DirectorCommandService");
    const commands = new DirectorCommandService();
    const writer = new DirectorTaskStateWriter();
    const modelA = { provider: "custom:current", model: "model-a", temperature: 0.7 };
    const modelB = { provider: "custom:planner", model: "model-b", temperature: 0.4 };
    const batch = { id: `batch-${directorVersion}`, round: 1, roundLabel: "第 1 轮", candidates: [{ id: `cand-${directorVersion}`, workingTitle: "初始书名" }] };

    // 1. Initial candidate generation stores model A in launch (no llmOverride yet).
    const generated = await commands.enqueueGenerateCandidatesCommand({
      idea: "开书测试灵感",
      runMode: "auto_to_ready",
      directorVersion,
      ...modelA,
    });
    const taskId = generated.taskId;
    let saved = JSON.parse((await taskById(taskId)).seedPayloadJson);
    assert.equal(saved.provider, modelA.provider);
    assert.equal(saved.model, modelA.model);
    assert.equal(saved.temperature, modelA.temperature);
    assert.equal(saved.llmOverride, undefined);

    // Mark batch generated and task waiting for approval (simulates completing round 1).
    await writer.updateDirectorRunState(taskId, { batches: [batch] }, {
      status: "waiting_approval",
      checkpointType: "candidate_selection_required",
    });
    await prisma.directorRunCommand.update({
      where: { id: generated.commandId },
      data: { status: "succeeded" },
    });

    // 2. Author switches top model to model B and clicks "都不合适，换一批" (refine_candidates).
    const refined = await commands.enqueueRefineCandidatesCommand({
      workflowTaskId: taskId,
      directorVersion,
      idea: "开书测试灵感",
      feedback: "换个节奏更快的",
      runMode: "auto_to_ready",
      previousBatches: [batch],
      ...modelB,
    });
    saved = JSON.parse((await taskById(taskId)).seedPayloadJson);
    assert.equal(saved.provider, modelA.provider);
    assert.equal(saved.model, modelA.model);
    assert.equal(saved.temperature, modelA.temperature);
    assert.deepEqual(saved.llmOverride, modelB);
    const refinePayload = JSON.parse((await commandById(refined.commandId)).payloadJson).refinementRequest;
    assert.equal(refinePayload.provider, modelB.provider);
    assert.equal(refinePayload.model, modelB.model);
    assert.equal(refinePayload.temperature, modelB.temperature);

    // Active worker writes progress with model B; stale worker echoing model A gets 409.
    await writer.initializeTask({
      workflowTaskId: taskId,
      lane: "auto_director",
      directorState: { idea: "开书测试灵感", runMode: "auto_to_ready", batches: [batch], ...modelB },
    });
    await assert.rejects(
      writer.initializeTask({
        workflowTaskId: taskId,
        lane: "auto_director",
        directorState: { idea: "开书测试灵感", runMode: "auto_to_ready", batches: [batch], ...modelA },
      }),
      error => error.statusCode === 409 && error.details?.uiMessage?.key === "serviceErrors:openingRetryChanged",
    );

    // Finish refine command, then change only temperature via patch_candidate and refine_titles.
    await prisma.directorRunCommand.update({
      where: { id: refined.commandId },
      data: { status: "succeeded" },
    });
    const patched = await commands.enqueuePatchCandidateCommand({
      workflowTaskId: taskId,
      directorVersion,
      idea: "开书测试灵感",
      runMode: "auto_to_ready",
      previousBatches: [batch],
      batchId: batch.id,
      candidateId: batch.candidates[0].id,
      feedback: "加强主角动机",
      provider: modelB.provider,
      model: modelB.model,
      temperature: 0.2,
    });
    saved = JSON.parse((await taskById(taskId)).seedPayloadJson);
    assert.equal(saved.temperature, modelA.temperature);
    assert.deepEqual(saved.llmOverride, { ...modelB, temperature: 0.2 });
    await prisma.directorRunCommand.update({
      where: { id: patched.commandId },
      data: { status: "succeeded" },
    });

    const retitled = await commands.enqueueRefineTitlesCommand({
      workflowTaskId: taskId,
      directorVersion,
      idea: "开书测试灵感",
      runMode: "auto_to_ready",
      previousBatches: [batch],
      batchId: batch.id,
      candidateId: batch.candidates[0].id,
      feedback: "更短更有冲击力",
      provider: modelB.provider,
      model: modelB.model,
      temperature: 0.85,
    });
    saved = JSON.parse((await taskById(taskId)).seedPayloadJson);
    assert.deepEqual(saved.llmOverride, { ...modelB, temperature: 0.85 });
    await prisma.directorRunCommand.update({
      where: { id: retitled.commandId },
      data: { status: "succeeded" },
    });

    // 3. Confirm candidate freezes selected model into launch and clears llmOverride for both v1 and v2.
    await commands.enqueueConfirmCandidateCommand({
      workflowTaskId: taskId,
      directorVersion,
      idea: "开书测试灵感",
      runMode: "auto_to_ready",
      batchId: batch.id,
      round: 1,
      candidate: batch.candidates[0],
      provider: modelB.provider,
      model: modelB.model,
      temperature: 0.85,
    });
    saved = JSON.parse((await taskById(taskId)).seedPayloadJson);
    assert.equal(saved.provider, modelB.provider);
    assert.equal(saved.model, modelB.model);
    assert.equal(saved.temperature, 0.85);
    assert.equal(saved.llmOverride, undefined);
  });
}
