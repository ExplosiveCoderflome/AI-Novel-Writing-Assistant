require("../scripts/testing/sqlite-preload.cjs");
const assert = require("node:assert/strict");
const test = require("node:test");
const { once } = require("node:events");
const express = require("express");
const { prisma } = require("../dist/db/prisma");
const { errorHandler } = require("../dist/middleware/errorHandler");
const { registerModelAuditionRoutes } = require("../dist/modules/novel/production/http/modelAuditionRoutes");
const { authorVisibleNovelSnapshotWhere } = require("../dist/services/novel/snapshot/internalNovelSnapshots");
const { llmLiveBroker } = require("../dist/platform/llm/live/LlmLiveBroker");
const proxy = require("../dist/services/settings/modelProxy");

const book = "advice-book";
const first = { provider: "fixture-writers", model: "amber-private" };
const second = { provider: first.provider, model: "blue-private" };
function receipt(target) {
  return { target, actual: target, status: "complete", attempts: 1, elapsedMs: 50, tokens: null };
}

function sample(id, task, vote, opts = {}) {
  const models = opts.reversed ? [second, first] : [first, second];
  const view = {
    id, version: "v1", state: "revealed", chapterOrder: 6, outputLimit: opts.limit ?? 1024, language: "zh",
    question: "hidden-brief-" + (opts.brief ?? id), excerpt: "hidden-excerpt", source: { task, note: "hidden-note" },
    candidates: ["hidden-first", "hidden-second"], reworked: !!opts.reworked, voteChanged: !!opts.changed,
    outcome: { vote, reason: "hidden-reason", writers: models.map(receipt) },
  };
  const applied = opts.used && { candidate: opts.used, proposalId: "p-" + id, snapshotId: "s-" + id };
  return {
    novelId: opts.novelId ?? book, id, triggerType: "model_audition",
    snapshotData: JSON.stringify({ view, applied }),
  };
}
function edit(id) {
  return { novelId: book, id: "s-" + id, triggerType: "second_draft_apply",
    snapshotData: JSON.stringify({ secondDraftUndoEntries: [{ proposalId: "p-" + id }] }) };
}
function streamResponse(content) {
  const chunks = [
    { choices: [{ index: 0, delta: { role: "assistant", content }, finish_reason: null }] },
    { choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 500, completion_tokens: 80, total_tokens: 580 } },
  ];
  return new Response(chunks.map((chunk) => "data: " + JSON.stringify({ id: "test", model: "adviser", ...chunk }) + "\n\n").join("")
    + "data: [DONE]\n\n", { headers: { "Content-Type": "text/event-stream" } });
}

test("one explicit planning call recommends by book and task using only verified anonymous direct comparisons", async (t) => {
  const app = express();
  app.use(express.json());
  registerModelAuditionRoutes(app);
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => { server.close(); await prisma.$disconnect(); });
  const root = "http://127.0.0.1:" + server.address().port + "/" + book + "/v1/model-auditions";
  async function report() {
    const response = await fetch(root + "/insights");
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    return body.data.recommendations;
  }
  async function generate(plan, status = 200, extra = {}) {
    const response = await fetch(root + "/recommendations", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ revision: plan.revision, confirmed: true, ...extra }),
    });
    const body = await response.json();
    assert.equal(response.status, status, JSON.stringify(body));
    return body.data?.recommendations;
  }
  await prisma.novel.createMany({ data: [{ id: book, title: "hidden-title" }, { id: "foreign", title: "other" }] });
  const baseURL = "http://127.0.0.1:1/v1";
  await prisma.aPIKey.createMany({ data: [
    { provider: "openai", model: "adviser", key: "test-only", baseURL },
    { provider: first.provider, model: first.model, availableModels: JSON.stringify([second.model]), authMode: "none", baseURL },
  ] });
  await prisma.modelRouteConfig.createMany({ data: [
    { taskType: "planner", provider: "openai", model: "adviser" },
    { taskType: "writer", ...second },
  ] });
  await prisma.novelSnapshot.createMany({ data: [
    sample("s1", "scene", "a"), sample("s2", "scene", "b", { reversed: true, brief: "s1" }),
    sample("s3", "scene", "a", { limit: 512 }), sample("s4", "scene", "a", { changed: true }),
    sample("s5", "scene", "a", { reworked: true }), sample("s6", "scene", "a", { novelId: "foreign" }),
    sample("s7", "scene", "skip"), sample("s8", "scene", "a", { novelId: "foreign" }),
    sample("m1", "emotion", "a"), sample("m2", "emotion", "b"), sample("m3", "emotion", "a"),
    sample("m4", "emotion", "b", { brief: "m3" }),
    sample("n1", "suspense", "neither"), sample("n2", "suspense", "tie"), sample("n3", "suspense", "neither"),
  ] });
  const calls = [];
  let responseMode = "normal";
  let unblock;
  let started;
  t.mock.method(proxy, "modelFetch", async (_url, init) => {
    const request = JSON.parse(init.body);
    calls.push(request);
    const json = request.messages.map((msg) => msg.content).find((value) => typeof value === "string" && value.startsWith('{"pairs":'));
    if (!json) throw new Error("Missing anonymous projection");
    const pairs = JSON.parse(json).pairs;
    const choices = pairs.map((row) => ({
      task: row.task, pair: row.pair, side: row.task === "dialogue" ? "left" : "right",
      basis: row.task === "dialogue" ? "preference" : "retained",
    }));
    if (responseMode === "invalid") return streamResponse("{}");
    if (responseMode === "invented") choices[0].pair = "P100";
    if (responseMode === "wrong") choices[0].side = choices[0].side === "left" ? "right" : "left";
    if (responseMode === "duplicate") choices[1] = choices[0];
    if (responseMode === "abstain") {
      choices[0] = { task: choices[0].task, side: "none", pair: "", basis: "uncertain" };
    }
    if (responseMode === "wait") {
      started();
      await new Promise((resolve) => { unblock = resolve; });
    }
    return streamResponse(JSON.stringify({ choices }));
  });
  const task = (plan, id) => plan.tasks.find((row) => row.task === id);
  const sparse = await report();
  assert.equal(task(sparse, "scene").distinct, 1);
  assert.equal(task(sparse, "scene").state, "insufficient");
  assert.equal(task(sparse, "emotion").state, "inconclusive");
  assert.equal(task(sparse, "suspense").state, "inconclusive");
  await generate(sparse, 409);
  assert.equal(calls.length, 0);
  await prisma.novelSnapshot.createMany({ data: [
    sample("d1", "dialogue", "a"), sample("d2", "dialogue", "b", { reversed: true }),
    sample("d3", "dialogue", "tie"), sample("d4", "dialogue", "a", { brief: "d1" }),
    sample("c1", "conflict", "b", { used: "b" }), sample("c2", "conflict", "a", { reversed: true, used: "a" }),
    sample("c3", "conflict", "neither"), edit("c1"), edit("c2"),
  ] });
  const ready = await report();
  assert.equal(task(ready, "dialogue").state, "ready");
  assert.equal(task(ready, "conflict").state, "ready");
  assert.deepEqual(ready.planner, { provider: "openai", model: "adviser" });
  await generate(sparse, 409);
  await generate(ready, 400, { confirmed: false });
  await generate(ready, 400, { pairs: [] });
  assert.equal(calls.length, 0);
  for (const mode of ["invented", "wrong", "duplicate"]) {
    responseMode = mode;
    await generate(ready, 422);
    assert.equal((await report()).generatedAt, undefined);
  }
  assert.equal(calls.length, 3);
  // Two independent service instances share the database, but not their in-memory state.
  const entry = require.resolve("../dist/services/novel/audition/recommendations");
  const previous = require.cache[entry];
  delete require.cache[entry];
  const peer = require(entry);
  require.cache[entry] = previous;
  const confirmElsewhere = (preview) => peer.recommendWritingModels(book,
    { confirmed: true, revision: preview.revision }, new AbortController().signal);

  responseMode = "wait";
  const firstCall = new Promise((resolve) => { started = resolve; });
  const generating = generate(ready);
  let plan;
  await Promise.race([firstCall, generating.then(() => assert.fail("Expected a request to the planner"))]);
  try {
    responseMode = "normal";
    await assert.rejects(confirmElsewhere(ready), { statusCode: 409 });
    assert.equal(calls.length, 4);
  } finally {
    unblock();
    plan = await generating;
  }
  assert.equal(calls.length, 4);
  const suggestion = task(plan, "dialogue").suggestion;
  assert.deepEqual(suggestion.preferred, first);
  assert.equal(suggestion.wins, 2);
  assert.equal(suggestion.ties, 1);
  assert.equal(suggestion.distinct, 3);
  assert.deepEqual(task(plan, "conflict").suggestion.preferred, second);
  assert.equal(task(plan, "conflict").suggestion.retained, 2);
  for (const call of calls) {
    assert.equal(call.model, "adviser");
    assert.equal(call.max_tokens ?? call.max_completion_tokens, 1024);
    assert.doesNotMatch(JSON.stringify(call.messages), /hidden-|private|advice-book|fixture-writers|s-foreign|test-only/);
  }
  assert.equal(llmLiveBroker.getSnapshots({}).length, 0);
  // A new group below threshold must not renumber existing comparisons and cause another paid call.
  await prisma.novelSnapshot.create({ data: sample("c4", "conflict", "a", { limit: 2048 }) });
  assert.deepEqual(await report(), plan);
  assert.deepEqual(await generate(ready), plan);
  assert.equal(calls.length, 4);
  assert.equal(await prisma.novelSnapshot.count({ where: authorVisibleNovelSnapshotWhere(book) }), 0);
  const saved = await prisma.novelSnapshot.findFirst({ where: { novelId: book, triggerType: "model_audition_plan" } });
  assert.doesNotMatch(saved.snapshotData, /private|hidden-|fixture-writers/);
  assert.equal((await prisma.modelRouteConfig.findUnique({ where: { taskType: "writer" } })).model, second.model);
  await prisma.aPIKey.update({ where: { provider: first.provider }, data: { hiddenModels: JSON.stringify([second.model]) } });
  const disabled = await report();
  assert.equal(disabled.stale, true);
  assert.equal(task(disabled, "dialogue").state, "unavailable");
  await generate(plan, 409);
  await prisma.aPIKey.update({ where: { provider: first.provider }, data: { hiddenModels: "[]" } });
  await prisma.novelSnapshot.create({ data: sample("d5", "dialogue", "a") });
  const next = await report();
  assert.ok(next.stale);
  responseMode = "wait";
  const flight = new Promise((resolve) => { started = resolve; });
  const pending = generate(next, 409);
  await Promise.race([flight, pending.then(() => assert.fail("Expected a request to the planner"))]);
  try {
    responseMode = "normal";
    await generate(next, 409);
    await assert.rejects(confirmElsewhere(next), { statusCode: 409 });
    await prisma.novelSnapshot.create({ data: sample("d6", "dialogue", "a") });
  } finally {
    unblock();
  }
  await pending;
  assert.equal(calls.length, 5);
  // Simulate a worker exiting mid-request. A live claim blocks another charge and leaves
  // the earlier result intact. An expired claim is replaceable only on explicit confirmation.
  const planRow = { id: saved.id };
  const released = await prisma.novelSnapshot.findUnique({ where: planRow });
  assert.equal(released.label, null);
  assert.equal(released.snapshotData, saved.snapshotData);
  await prisma.novelSnapshot.update({ where: planRow, data: { label: (Date.now() + 120000) + ":other" } });
  const fresh = await report();
  await generate(fresh, 409);
  await prisma.novelSnapshot.update({ where: planRow, data: { label: "1:other" } });
  assert.deepEqual(await report(), fresh);
  assert.equal(calls.length, 5);
  responseMode = "abstain";
  const partial = await generate(fresh);
  assert.equal(partial.tasks.filter((row) => row.state === "abstained").length, 1);
  assert.equal(partial.tasks.filter((row) => row.state === "recommended").length, 1);
  assert.equal(calls.length, 6);
  await prisma.novelSnapshot.create({ data: sample("d7", "dialogue", "a") });
  const changed = await report();
  responseMode = "invalid";
  await generate(changed, 502);
  assert.equal(calls.length, 7, "malformed output must not trigger a second model call");
  assert.deepEqual(await report(), changed);
});
