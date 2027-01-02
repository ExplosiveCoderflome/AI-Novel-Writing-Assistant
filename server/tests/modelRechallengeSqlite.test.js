require("../scripts/testing/sqlite-preload.cjs");
const assert = require("node:assert/strict");
const test = require("node:test");
const { once } = require("node:events");
const express = require("express");
const { prisma } = require("../dist/db/prisma");
const { registerModelAuditionRoutes } = require("../dist/modules/novel/production/http/modelAuditionRoutes");
const { errorHandler } = require("../dist/middleware/errorHandler");
const { startRechallenge } = require("../dist/services/novel/audition");
const { authorVisibleNovelSnapshotWhere } = require("../dist/services/novel/snapshot/internalNovelSnapshots");
const proxy = require("../dist/services/settings/modelProxy");

function stream(model, content) {
  const events = [
    { choices: [{ index: 0, delta: { role: "assistant", content }, finish_reason: null }] },
    { choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 500, completion_tokens: 80, total_tokens: 580 } },
  ];
  return new Response(events.map((chunk) => "data: " + JSON.stringify({ id: "test", model, ...chunk }) + "\n\n").join("")
    + "data: [DONE]\n\n", { headers: { "Content-Type": "text/event-stream" } });
}

test("historical problems use a fresh, bounded and replay-safe round per book", { timeout: 40000 }, async (t) => {
  const app = express();
  app.use(express.json());
  registerModelAuditionRoutes(app);
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => { server.close(); await prisma.$disconnect(); });
  const root = "http://127.0.0.1:" + server.address().port + "/book/v1/model-auditions";
  const api = async (path, data, expected = 200) => {
    const res = await fetch(root + path, data ? {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
    } : {});
    const body = await res.json();
    assert.equal(res.status, expected, JSON.stringify(body).slice(0, 500));
    if (expected === 200) assert.equal(res.headers.get("cache-control"), "no-store");
    return body.data;
  };
  const target = { provider: "openai", model: "new-writer" };
  const excerpt = "他扣上碗，推开门。";
  await prisma.novel.createMany({ data: [{ id: "book", title: "private-title" }, { id: "other", title: "second" }] });
  await prisma.chapter.createMany({ data: [
    { id: "fork", novelId: "book", order: 7, title: "private-chapter", content: excerpt },
    { id: "next", novelId: "book", order: 8, title: "next", content: "private-next" },
  ] });
  await prisma.aPIKey.create({ data: { ...target, key: "fixture-only", baseURL: "http://127.0.0.1:1/v1" } });
  const ref = ({ id, version }) => ({ id, version });
  const save = (question) => api("", {
    action: "save", source: { chapterId: "fork", chapterOrder: 7, question, note: "private-note" },
  });
  const mark = (v) => api("", { action: "bookmark", ...ref(v), revisit: true });
  const board = () => api("/rechallenge");
  const latest = () => api("/rechallenge/latest");
  const plan = (view, ...problems) => ({
    confirmed: true, revision: view.revision, target, outputLimit: 512, totalOutputLimit: 512 * problems.length,
    problems: problems.map((p) => p.id),
  });
  const submit = (request, status) => api("/rechallenge", request, status);
  const calls = [];
  let mode = "ok", notify, release;
  t.mock.method(proxy, "modelFetch", async (_url, init) => {
    const req = JSON.parse(init.body);
    calls.push(req);
    if (mode === "fail") throw new Error("fixture outage");
    if (mode === "wait") {
      notify();
      await new Promise((resolve) => { release = resolve; });
    }
    if (mode === "cancel") {
      notify();
      await new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(init.signal.reason), { once: true }));
    }
    return stream(req.model, req.model === target.model ? "他把碗放回柜里。" : "private-old");
  });

  assert.equal(await latest(), null);
  const one = await mark(await save("父亲离开后他为什么不回家？"));
  await mark(await save(one.question));
  const two = await mark(await save("妹妹为什么不让他走？"));
  const done = await mark(await save("private-done"));
  await api("", { action: "resolve", ...ref(done) });
  await mark(await api("", { action: "rework", ...ref(two), question: "private-rework" }));
  const beforeSwitch = await board();
  const newest = { ...target, model: "just-released" };
  await prisma.modelRouteConfig.create({ data: { taskType: "writer", ...newest } });
  await submit(plan(beforeSwitch, two), 409);
  const switched = await board();
  assert.deepEqual(switched.writer, newest);
  assert.ok(switched.targets.some((t) => t.model === newest.model));
  await prisma.aPIKey.updateMany({ where: { provider: target.provider }, data: { hiddenModels: JSON.stringify([newest.model]) } });
  const hidden = await board();
  assert.ok(!hidden.writer && !hidden.targets.some((t) => t.model === newest.model));
  await submit({ ...plan(hidden, two), target: newest }, 409);
  await prisma.modelRouteConfig.updateMany({ where: { taskType: "writer" }, data: { model: target.model } });
  const preview = await board();
  assert.deepEqual(preview.writer, target);
  assert.equal(preview.problems.length, 2);
  assert.doesNotMatch(JSON.stringify(preview), /private-|127\.0\.0\.1|fixture-only/);
  assert.ok(preview.targets.some((t) => t.provider === target.provider && t.model === target.model));
  const picked = preview.problems.find((item) => item.question === one.question);
  const request = plan(preview, picked, two);
  await submit({ ...request, confirmed: false }, 400);
  await submit({ ...request, totalOutputLimit: 1023 }, 400);
  await submit({ ...request, guidance: "extra" }, 400);
  await submit(plan(preview, two, two), 400);
  await submit(plan(preview, one, two, one, two, one, two), 400);
  await submit(plan(preview, done), 409);
  await submit({ ...request, target: { ...target, model: "unconfigured-model" } }, 409);
  await api("", { action: "review_rechallenge", ...ref(two), decision: "keep" }, 409);
  assert.equal(calls.length, 0);

  mode = "wait";
  const waiting = new Promise((resolve) => { notify = resolve; });
  const first = submit(request);
  await Promise.race([waiting, first.then(() => assert.fail("missing first call"))]);
  try {
    assert.deepEqual((await latest()).items.map((i) => i.state), ["running", "waiting"]);
    await submit(request, 409);
    await api("", { action: "resolve", ...ref(two) });
  } finally { release(); }
  const stopped = await first;
  assert.equal(stopped.status, "stale");
  assert.deepEqual(stopped.items.map((i) => i.state), ["drafted", "skipped"]);
  assert.equal(calls.length, 1);
  assert.deepEqual(await latest(), stopped);
  await submit(request, 409);
  const updated = await board();
  assert.deepEqual(updated.problems[0].tried, [target]);
  await submit(plan(updated, updated.problems[0]), 409);
  const old = await api("/" + stopped.items[0].attemptId);
  assert.equal(old.challengeOf, picked.id);
  assert.equal(old.rechallengeId, stopped.id);
  assert.equal(old.source.note, "");
  const reviewed = await api("", { action: "review_rechallenge", ...ref(old), decision: "prefer" });
  assert.equal((await api("/" + old.id)).reviewDecision, "prefer");
  await api("", { action: "review_rechallenge", ...ref(old), decision: "keep" }, 409);
  assert.equal((await api("", { action: "review_rechallenge", ...ref(reviewed), decision: "keep" })).reviewDecision, "keep");
  assert.equal((await api("")).find((row) => row.id === old.id).reviewDecision, "keep");
  assert.equal((await api("/" + picked.id)).revisit, true);

  mode = "ok";
  const third = await mark(await save("谁推开门？"));
  const blind = await api("", {
    action: "start", ...ref(third), confirmed: true, outputLimit: 512,
    targets: ["writer-one", "writer-two"].map((model) => ({ ...target, model })),
  });
  assert.equal(blind.state, "blind");
  assert.doesNotMatch(JSON.stringify((await board()).problems), /writer-one|writer-two|谁推开门/);
  const revealed = await api("", { action: "vote", ...ref(blind), vote: "neither", reason: "private-vote" });
  await mark(await save(third.question));
  const fourth = await mark(await save("写出他的迟疑。"));
  const batch = await board();
  const tried = batch.problems.find((item) => item.id === third.id).tried;
  assert.deepEqual(tried.map((m) => m.model).sort(), ["writer-one", "writer-two"]);
  const before = await api("/insights");
  const success = await submit(plan(batch, revealed, fourth));
  assert.equal(success.status, "completed");
  assert.deepEqual(success.items.map((item) => [item.state, item.requests, item.tokens]), [["drafted", 1, 580], ["drafted", 1, 580]]);
  assert.equal(calls.length, 5);
  for (const [index, question] of [one.question, third.question, fourth.question].entries()) {
    const call = calls.filter((entry) => entry.model === target.model)[index];
    assert.equal(call.max_tokens ?? call.max_completion_tokens, 512);
    const sent = JSON.stringify(call.messages);
    assert.ok(sent.includes(excerpt) && sent.includes(question));
    assert.doesNotMatch(sent, /private-|他把碗放回柜里/);
  }
  assert.deepEqual((await api("/" + revealed.id)).outcome, revealed.outcome);
  assert.deepEqual((await api("/insights")).tasks, before.tasks);
  assert.equal((await prisma.chapter.findUnique({ where: { id: "next" } })).content, "private-next");
  assert.equal(await prisma.novelSnapshot.count({ where: authorVisibleNovelSnapshotWhere("book") }), 0);
  assert.doesNotMatch(JSON.stringify(await latest()), /private-|他把碗放回柜里|谁推开门/);

  const fifth = await mark(await save("他藏起了什么？"));
  const sixth = await mark(await save("门外站着谁？"));
  const pair = async () => plan(await board(), fifth, sixth);
  mode = "fail";
  const failure = await submit(await pair());
  assert.equal(failure.status, "failed");
  assert.deepEqual(failure.items.map((i) => i.state), ["failed", "skipped"]);
  assert.equal(calls.length, 6);
  mode = "cancel";
  const abort = new AbortController();
  const dispatched = new Promise((resolve) => { notify = resolve; });
  const active = startRechallenge("book", await pair(), abort.signal);
  await Promise.race([dispatched, active.then(() => assert.fail("missing cancellable call"))]);
  abort.abort();
  const cancelled = await active;
  assert.equal(cancelled.status, "cancelled");
  assert.deepEqual(cancelled.items.map((i) => i.state), ["cancelled", "skipped"]);
  assert.equal(calls.length, 7);
  assert.deepEqual(await latest(), cancelled);
  const expired = { ...cancelled, status: "running", items: [{ ...cancelled.items[0], state: "running" }, { ...cancelled.items[1], state: "waiting" }] };
  await prisma.novelSnapshot.updateMany({ where: { novelId: "book", triggerType: "model_audition_rechallenge" },
    data: { label: "1", snapshotData: JSON.stringify(expired) } });
  assert.equal((await latest()).status, "interrupted");
  assert.deepEqual((await latest()).items.map((i) => i.state), ["interrupted", "skipped"]);
  const stale = await pair();
  await prisma.aPIKey.updateMany({ where: { provider: target.provider }, data: { baseURL: "http://127.0.0.1:2/v1" } });
  await submit(stale, 409);
  assert.equal(calls.length, 7);
});
