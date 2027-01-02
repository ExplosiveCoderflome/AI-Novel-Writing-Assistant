require("../scripts/testing/sqlite-preload.cjs");
const assert = require("node:assert/strict");
const test = require("node:test");
const { once } = require("node:events");
const express = require("express");
const { prisma } = require("../dist/db/prisma");
const { registerModelAuditionRoutes } = require("../dist/modules/novel/production/http/modelAuditionRoutes");
const { errorHandler } = require("../dist/middleware/errorHandler");
const { llmLiveBroker } = require("../dist/platform/llm/live/LlmLiveBroker");
const proxy = require("../dist/services/settings/modelProxy");

const quote = "妹妹依旧每日为失踪的父亲留一副碗筷。";
const suggestion = "让他下意识地把多出的碗收回柜里。";
const connection = "留碗的习惯也许解释了他为什么不肯在家吃饭。";
const chapter = "春天到了。春天到了。" + quote;
const question = "如何写出他不肯回家的缘由？";
const excerpt = "他扣上碗，推开门。";
const scope = { chapterId: "later", part: 0 };

function stream(model, content) {
  const events = [
    { choices: [{ index: 0, delta: { role: "assistant", content }, finish_reason: null }] },
    { choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 500, completion_tokens: 80, total_tokens: 580 } },
  ];
  return new Response(events.map((chunk) => "data: " + JSON.stringify({ id: "test", model, ...chunk }) + "\n\n").join("")
    + "data: [DONE]\n\n", { headers: { "Content-Type": "text/event-stream" } });
}

test("later clues require scoped consent, verified evidence, current text and a separate handoff", async (t) => {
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
  await prisma.novel.createMany({ data: [{ id: "book", title: "hidden-title" }, { id: "other", title: "hidden-other" }] });
  await prisma.chapter.createMany({ data: [
    { id: "early", novelId: "book", order: 7, title: "hidden-chapter", content: excerpt },
    { id: "target", novelId: "book", order: 8, title: "hidden-current", content: "hidden-target" },
    { id: "later", novelId: "book", order: 60, title: "hidden-title", content: chapter },
    { id: "long", novelId: "book", order: 61, title: "long", content: "🌿".repeat(5100) + "hidden-end" },
    { id: "foreign", novelId: "other", order: 80, title: "other", content: "hidden-foreign" },
  ] });
  await prisma.aPIKey.create({ data: { provider: "openai", model: "planner-one", key: "test-only", baseURL: "http://127.0.0.1:1/v1" } });
  await prisma.modelRouteConfig.create({ data: { taskType: "planner", provider: "openai", model: "planner-one" } });
  const saved = await api("", {
    action: "save", source: { chapterId: "early", chapterOrder: 7, question, note: "hidden-note" },
  });
  const path = "/" + saved.id + "/clues";
  const preview = (args = scope, status) => api(path + "?" + new URLSearchParams(args), null, status);
  const ref = (view) => ({ id: view.id, version: view.version });
  const scan = (view, status, extra = {}) => api(path, {
    ...scope, confirmed: true, revision: view.revision, ...extra,
  }, status);
  const calls = [];
  let mode = "match", notify, release;
  t.mock.method(proxy, "modelFetch", async (_url, init) => {
    const req = JSON.parse(init.body);
    calls.push(req);
    if (req.model === "writer-one") return stream(req.model, "他把碗推进柜里。");
    if (mode === "wait") {
      notify();
      await new Promise((resolve) => { release = resolve; });
    }
    if (mode === "invalid") return stream(req.model, "{}");
    const cited = mode === "invented" ? "从未出现过的引文。" : mode === "ambiguous" ? "春天到了。" : quote;
    const clue = { quote: cited, connection, suggestion };
    return stream(req.model, JSON.stringify({ clues: mode === "none" ? [] : mode === "duplicate" ? [clue, clue] : [clue] }));
  });
  await preview(scope, 409);
  const problem = await api("", { action: "bookmark", ...ref(saved), revisit: true });
  for (const chapterId of ["foreign", "early", "target"]) await preview({ chapterId, part: 0 }, 409);
  await preview({ ...scope, part: 1 }, 409);
  await preview({ ...scope, part: -1 }, 400);
  const first = await preview({ chapterId: "long", part: 0 });
  assert.equal(first.parts, 2);
  assert.equal(Array.from(first.passage).length, 5000);
  assert.ok(!first.passage.includes("hidden-end"));
  assert.match((await preview({ chapterId: "long", part: 1 })).passage, /hidden-end$/);
  const ready = await preview();
  assert.equal(ready.passage, chapter);
  assert.equal(ready.clues, undefined);
  assert.deepEqual(ready.planner, { provider: "openai", model: "planner-one" });
  await scan(ready, 400, { confirmed: false });
  await scan(ready, 400, { passage: "replacement" });
  await scan(first, 409);
  assert.equal(calls.length, 0);
  for (const action of ["invented", "ambiguous", "duplicate", "invalid"]) {
    mode = action;
    await scan(ready, action === "invalid" ? 502 : 422);
    assert.equal((await preview()).clues, undefined);
  }
  assert.equal(calls.length, 4);
  const update = (content) => prisma.chapter.update({ where: { id: "later" }, data: { content } });
  mode = "wait";
  const inflight = new Promise((resolve) => { notify = resolve; });
  const pending = scan(ready, 409);
  await Promise.race([inflight, pending.then(() => assert.fail("expected model request"))]);
  try {
    assert.ok((await preview()).busy);
    await scan(ready, 409);
    await update("新写的内容。" + chapter);
  } finally { release(); }
  await pending;
  await scan(ready, 409);
  assert.equal(calls.length, 5);
  mode = "none";
  const noMatch = await scan(await preview());
  assert.deepEqual(noMatch.clues, []);
  assert.deepEqual(await scan(noMatch), noMatch);
  assert.equal(calls.length, 6);
  await update(chapter);
  mode = "match";
  const result = await scan(ready);
  assert.deepEqual(result.clues, [{ quote, connection, suggestion }]);
  assert.deepEqual(await preview(), result);
  assert.deepEqual(await scan(result), result);
  assert.equal(calls.length, 7);
  for (const call of calls) {
    assert.equal(call.model, "planner-one");
    assert.equal(call.max_tokens ?? call.max_completion_tokens, 1200);
    const messages = JSON.stringify(call.messages);
    assert.doesNotMatch(messages, /hidden-|test-only/);
    for (const part of [question, excerpt, quote]) assert.ok(messages.includes(part));
  }
  assert.deepEqual(await api("/" + saved.id), problem);
  const list = await api("");
  assert.doesNotMatch(JSON.stringify(list), /留一副碗筷|多出的碗/);
  assert.deepEqual(list[0].lastClueCheck, { ...scope, order: 60, found: true });
  const before = await api("/insights");
  const clue = { ...scope, revision: result.revision, index: 0 };
  const newDraft = { action: "challenge", ...ref(problem), guidance: suggestion, avoid: "", clue };
  await api("", { ...newDraft, clue: { ...clue, index: 1 } }, 409);
  const attempt = await api("", newDraft);
  assert.equal(attempt.clueChapterOrder, 60);
  assert.doesNotMatch(JSON.stringify(attempt), /留一副碗筷|留碗的习惯/);
  assert.equal(calls.length, 7);
  const solve = { action: "solve", ...ref(attempt), target: { provider: "openai", model: "writer-one" }, confirmed: true, outputLimit: 512 };
  await update("已经改稿。");
  await api("", newDraft, 409);
  await api("", solve, 409);
  assert.equal(calls.length, 7);
  await update(chapter);
  assert.equal((await api("", solve)).state, "drafted");
  assert.equal(calls.length, 8);
  const writing = JSON.stringify(calls.at(-1).messages);
  assert.ok(writing.includes(suggestion));
  assert.doesNotMatch(writing, /留一副碗筷|留碗的习惯|hidden-/);
  assert.deepEqual(await api("/insights"), before);
  await api("", { action: "resolve", ...ref(problem) });
  await preview(scope, 409);
  await scan(ready, 409);
  assert.equal(calls.length, 8);
  assert.equal(llmLiveBroker.getSnapshots({}).length, 0);
});
