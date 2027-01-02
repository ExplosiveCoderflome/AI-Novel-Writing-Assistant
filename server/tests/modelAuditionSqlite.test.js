require("../scripts/testing/sqlite-preload.cjs");
const assert = require("node:assert/strict");
const test = require("node:test");
const express = require("express");
const { once } = require("node:events");
const { prisma } = require("../dist/db/prisma");
const { errorHandler } = require("../dist/middleware/errorHandler");
const { registerModelAuditionRoutes } = require("../dist/modules/novel/production/http/modelAuditionRoutes");
const { computeProseHash, readScopedStoryState } = require("../dist/services/novel/context");
const { authorVisibleNovelSnapshotWhere } = require("../dist/services/novel/snapshot/internalNovelSnapshots");
const { setLlmLiveFactoryObservationEnabledForTests } = require("../dist/platform/llm/live/liveConfig");
const { llmLiveBroker } = require("../dist/platform/llm/live/LlmLiveBroker");
const proxy = require("../dist/services/settings/modelProxy");
const { getLLM } = require("../dist/llm/factory");
const { secretStore } = require("../dist/services/settings/secretStore");
const { undoSecondDraftReceipt } = require("../dist/services/novel/editing");
const { saveInvocationHistorySettings, invocationPayloadStore } = require("../dist/platform/llm/usage");
const { actOnTrial, getTrial } = require("../dist/services/novel/audition");

const book = "audition-book";
const excerpt = "掌柜照例摆好两只杯子。";
const source = {
  chapterId: "fork", chapterOrder: 3, question: "写一场告别，不说再见。",
  note: "private-note",
  selection: {
    baselineHash: computeProseHash(excerpt),
    routes: [
      { label: "one", summary: "hidden-candidate", trialSceneDraft: "hidden-original", decision: "preferred" },
      { label: "two", summary: "not-rejected", decision: "unmarked" },
    ],
  },
};
const target = (model) => ({ provider: "openai", model });
const targets = [target("writer-one"), target("writer-two")];
const ref = (view) => ({ id: view.id, version: view.version });
const start = (view) => ({ ...ref(view), action: "start", outputLimit: 1024, targets, confirmed: true });
const act = (command) => actOnTrial(book, command, new AbortController().signal);

function response(model, content, finish = "stop") {
  const frames = [
    { choices: [{ index: 0, delta: { role: "assistant", content }, finish_reason: null }] },
    { choices: [{ index: 0, delta: {}, finish_reason: finish }], usage: { prompt_tokens: 201, completion_tokens: 28, total_tokens: 229 } },
  ];
  const sse = frames.map((frame) => "data: " + JSON.stringify({ id: "test", model, ...frame }) + "\n\n").join("");
  return new Response(sse + "data: [DONE]\n\n", { headers: { "Content-Type": "text/event-stream" } });
}

test("personal model audition uses sealed text, bounded independent requests and server-side reveal", async (t) => {
  setLlmLiveFactoryObservationEnabledForTests(true);
  t.after(() => setLlmLiveFactoryObservationEnabledForTests(undefined));
  const app = express();
  app.use(express.json());
  registerModelAuditionRoutes(app);
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => { server.close(); await prisma.$disconnect(); });
  const root = "http://127.0.0.1:" + server.address().port + "/" + book + "/v1/model-auditions";
  async function post(command, expected = 200) {
    const r = await fetch(root, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(command),
    });
    const payload = await r.json();
    assert.equal(r.status, expected, JSON.stringify(payload));
    return payload.data;
  }
  await prisma.novel.create({ data: { id: book, title: "hidden-title" } });
  await prisma.chapter.createMany({ data: [
    { id: "fork", novelId: book, order: 3, title: "hidden-chapter", content: excerpt },
    { id: "later", novelId: book, order: 4, title: "secret", content: "hidden-ending", authorProvenance: "human_locked" },
  ] });
  const tasks = ["writer", "planner", "review"];
  await prisma.modelRouteConfig.createMany({
    data: tasks.map((taskType) => ({ taskType, provider: "openai", model: "ordinary-" + taskType })),
  });
  await saveInvocationHistorySettings({ enabled: true, retentionDays: 7, maxMb: 100 });
  const calls = [];
  const payloads = [];
  t.mock.method(invocationPayloadStore, "save", async (...args) => payloads.push(args));
  t.mock.method(secretStore, "getProvider", async (provider) => ({
    provider, isActive: true, baseURL: "http://127.0.0.1:1/v1", key: "fixture-only", model: "writer-one",
  }));
  const prose = ["掌柜，这回分开算。", "酒钱压在第二只杯底。"];
  let mode = "ok";
  let notify;
  t.mock.method(proxy, "modelFetch", async (_url, init) => {
    const req = JSON.parse(init.body);
    calls.push(req);
    if (mode === "wait") {
      notify();
      await new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(init.signal.reason), { once: true }));
    }
    if (mode === "failed") throw new Error("mocked transport failure");
    if (req.model === "cold-reader") {
      const scene = prose.find((p) => JSON.stringify(req.messages).includes(p));
      return response(req.model, JSON.stringify({
        understoodEvents: [], openQuestions: [], speculationsAndMisunderstandings: [],
        characterImpressions: [], memorableMoments: [], emotionalShift: "不安", fatigueLevel: 1,
        fatigueReasons: [], continueReadingInterest: 80, continueReadingReason: "酒钱",
        observations: [{ kind: "observed", statement: "反常", exactQuote: scene === prose[0] ? scene : "伪造引文" }],
      }));
    }
    return response(req.model, req.model === targets[0].model ? prose[0] : prose[1], mode === "limit" ? "length" : "stop");
  });

  const saved = await post({ action: "save", source });
  assert.equal(saved.state, "saved");
  assert.equal(saved.source.selection.routes[1].decision, "unmarked");
  assert.equal(calls.length, 0);
  await post({ ...start(saved), confirmed: false }, 400);
  await post({ ...start(saved), outputLimit: 0 }, 400);
  await post({ ...start(saved), targets: [targets[0], targets[0]] }, 400);
  await assert.rejects(getTrial("wrong-book", saved.id), { statusCode: 409 });
  assert.equal(await prisma.novelSnapshot.count({ where: authorVisibleNovelSnapshotWhere(book) }), 0);
  const hidden = await readScopedStoryState({
    novelId: book, asOfChapter: 3, boundary: "after", perspective: "reader", revisionId: saved.id, purpose: "test",
  });
  assert.deepEqual(hidden.proseChapters, []);
  await prisma.chapter.update({ where: { id: "fork" }, data: { content: "new-secret" } });
  await post({ action: "save", source }, 409);
  const blind = await post({ ...start(saved), reader: target("cold-reader") });
  assert.equal(blind.state, "blind", JSON.stringify(blind));
  assert.deepEqual([...blind.candidates].sort(), [...prose].sort());
  assert.equal(calls.length, 4);
  assert.deepEqual(calls.map((c) => c.model), ["writer-one", "writer-two", "cold-reader", "cold-reader"]);
  assert.deepEqual(calls[0].messages, calls[1].messages);
  for (const [i, call] of calls.entries()) {
    const messages = JSON.stringify(call.messages);
    assert.ok(messages.includes(excerpt));
    assert.doesNotMatch(messages, /hidden-|private-note|not-rejected|new-secret/);
    assert.equal(messages.includes(source.question), i < 2);
    assert.equal(prose.filter((p) => messages.includes(p)).length, i < 2 ? 0 : 1);
    assert.equal(call.max_tokens ?? call.max_completion_tokens, 1024);
  }
  assert.equal(payloads.length, 0);
  assert.equal((await fetch(root + "/" + blind.id + "/passage")).status, 409);
  const reload = await (await fetch(root + "/" + blind.id)).json();
  assert.deepEqual(reload.data, blind);
  assert.doesNotMatch(JSON.stringify([blind, reload, await (await fetch(root)).json()]), /writer-one|writer-two|cold-reader|elapsedMs|hidden-candidate|private-note|hidden-original/);
  assert.equal(llmLiveBroker.getSnapshots({}).length, 0);
  await post(start(saved), 409);
  assert.equal(calls.length, 4);
  const vote = { action: "vote", ...ref(blind), vote: "tie", reason: "both quiet" };
  const result = await post(vote);
  assert.equal(result.source.note, "private-note");
  assert.equal(result.outcome.vote, "tie");
  for (const [i, text] of blind.candidates.entries()) {
    const receipt = result.outcome.writers[i];
    assert.deepEqual(receipt.actual, targets[prose.indexOf(text)]);
    assert.equal(receipt.attempts, 1);
    assert.equal(receipt.tokens.total, 229);
    const read = result.outcome.readings[i];
    assert.equal(read.quote, text === prose[0] ? text : "", JSON.stringify(read));
    assert.equal(read.receipt.status, text === prose[0] ? "complete" : "unverified");
  }
  await post(vote, 409);
  assert.equal((await prisma.chapter.findUnique({ where: { id: "later" } })).content, "hidden-ending");
  assert.equal(await prisma.creativeDecision.count(), 0);
  const retry = () => act({ action: "retry", ...ref(result) });
  const repeat = await retry();
  assert.equal(repeat.excerpt, excerpt);
  assert.ok(!repeat.outcome && !repeat.candidates);
  mode = "limit";
  const over = await act(start(repeat));
  assert.equal(over.state, "failed");
  assert.equal(over.unsuccessful[0].status, "budget");
  assert.equal(calls.length, 5);
  mode = "failed";
  const failed = await act(start(await retry()));
  assert.equal(failed.state, "failed");
  assert.equal(calls.length, 6);
  mode = "wait";
  const waiting = await retry();
  const inFlight = new Promise((resolve) => { notify = resolve; });
  const pending = act(start(waiting));
  await inFlight;
  await assert.rejects(act(start(waiting)), { statusCode: 409 });
  await assert.rejects(act({ action: "cancel", id: waiting.id, version: "stale" }), { statusCode: 409 });
  await act({ action: "cancel", ...ref(waiting) });
  assert.equal((await pending).state, "cancelled");
  assert.equal(calls.length, 7);
  // A process exit must not auto-charge the next time the author opens this record.
  const interrupted = await retry();
  const where = { id: interrupted.id };
  const data = JSON.parse((await prisma.novelSnapshot.findUnique({ where })).snapshotData);
  data.view.state = "running";
  const previousMode = process.env.AI_NOVEL_MULTI_INSTANCE;
  try {
    process.env.AI_NOVEL_MULTI_INSTANCE = "true";
    data.startedAt = Date.now() - Math.ceil(process.uptime() * 1000) - 1000;
    await prisma.novelSnapshot.update({ where, data: { snapshotData: JSON.stringify(data) } });
    assert.equal((await getTrial(book, interrupted.id)).state, "running");
    data.startedAt = Date.now() - 451_000;
    await prisma.novelSnapshot.update({ where, data: { snapshotData: JSON.stringify(data) } });
    assert.equal((await getTrial(book, interrupted.id)).state, "interrupted");
  } finally {
    if (previousMode === undefined) delete process.env.AI_NOVEL_MULTI_INSTANCE;
    else process.env.AI_NOVEL_MULTI_INSTANCE = previousMode;
  }
  data.startedAt = 1;
  data.progress = [result.outcome.writers[0]];
  await prisma.novelSnapshot.update({ where, data: { snapshotData: JSON.stringify(data) } });
  const recovered = await getTrial(book, interrupted.id);
  assert.equal(recovered.state, "interrupted");
  assert.deepEqual(recovered.unsuccessful, data.progress);
  assert.equal(calls.length, 7);

  mode = "ok";
  const noReader = await post(start(await retry()));
  assert.equal(calls.length, 9);
  assert.deepEqual(calls[7].messages, calls[0].messages);
  assert.deepEqual(calls[8].messages, calls[1].messages);
  const negative = await post({ action: "vote", ...ref(noReader), vote: "neither", reason: "private-reason" });
  assert.equal(negative.outcome.vote, "neither");
  assert.equal(negative.outcome.readings, undefined);

  // The same revealed trial can be checked against current prose, never as a blind input.
  const passageUrl = root + "/" + result.id + "/passage";
  const passage = async () => (await (await fetch(passageUrl)).json()).data;
  assert.equal((await fetch(passageUrl)).status, 409); // manually locked
  const setNext = (patch) => prisma.chapter.update({ where: { id: "later" }, data: patch });
  const readNext = async () => (await prisma.chapter.findUnique({ where: { id: "later" } })).content;
  await setNext({ authorProvenance: "human_edited", content: "开头。原文。结尾。" });
  const next = await passage();
  assert.equal(next.changedExcerpt, "new-secret");
  const adopt = {
    action: "adopt", ...ref(result), candidate: "b", confirmed: true,
    chapterId: next.chapterId, targetHash: next.targetHash, forkHash: next.forkHash,
    quote: "原文。", reviewedChangedFork: true,
  };
  await post({ ...adopt, reviewedChangedFork: false }, 409);
  await post({ ...adopt, confirmed: false }, 400);
  await post({ ...adopt, quote: "。" }, 400);
  await setNext({ content: "作者又改了。" });
  await post(adopt, 409);
  assert.equal(await readNext(), "作者又改了。");
  await setNext({ content: next.content, authorProvenance: "human_locked" });
  await post(adopt, 409);
  await setNext({ authorProvenance: "human_edited" });
  const adopted = await post(adopt);
  assert.equal(adopted.adoption.state, "adopted");
  assert.equal(adopted.adoption.candidate, "b");
  assert.equal(adopted.outcome.vote, "tie");
  assert.equal(await readNext(), "开头。" + blind.candidates[1] + "结尾。");
  await post(adopt, 409);
  const undo = await undoSecondDraftReceipt({ novelId: book, receipt: adopted.adoption.receipt });
  assert.equal(undo.restoredProposalIds.length, 1);
  assert.equal(await readNext(), next.content);
  const reverted = await getTrial(book, result.id);
  assert.equal(reverted.adoption.state, "undone");
  assert.equal(reverted.outcome.vote, "tie");
  assert.equal(calls.length, 9);
  await act({ action: "forget", ...ref(reverted) });
  await assert.rejects(getTrial(book, result.id), { statusCode: 409 });

  // Ordinary requests must still use the independent saved routes and respect the history setting.
  assert.equal(payloads.length, 0);
  for (const taskType of tasks) {
    const llm = await getLLM(undefined, { taskType });
    const stream = await llm.stream("ordinary " + taskType);
    for await (const chunk of stream) assert.ok(chunk);
  }
  assert.deepEqual(calls.slice(9).map((call) => call.model), tasks.map((task) => "ordinary-" + task));
  assert.equal(payloads.length, 3);
  // A normal registered prompt (unlike a bare SDK stream) opens a public live session.
  const { runStructuredPrompt } = require("../dist/prompting/core/promptRunner");
  const { independentReaderChapterPrompt } = require("../dist/prompting/prompts/novel/reader/independentReader.prompts");
  await runStructuredPrompt({
    asset: independentReaderChapterPrompt,
    promptInput: {
      bookTitle: "Fixture", chapterTitle: "Chapter", persona: "target_reader", chapterOrder: 1,
      prose: prose[0], priorMemorySummary: null,
    },
    options: { ...target("cold-reader"), taskId: "ordinary-read" },
  });
  assert.equal(llmLiveBroker.getSnapshots({ taskId: "ordinary-read" }).length, 1);
  assert.equal(payloads.length, 4);
});
