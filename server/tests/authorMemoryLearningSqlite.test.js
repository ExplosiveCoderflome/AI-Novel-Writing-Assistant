require("../scripts/testing/sqlite-preload.cjs");
const assert = require("node:assert/strict");
const test = require("node:test");
const express = require("express");
const { prisma } = require("../dist/db/prisma.js");
const memory = require("../dist/services/novel/personalization/index.js");
const { isInternalNovelSnapshotTrigger } = require("../dist/services/novel/snapshot/internalNovelSnapshots.js");
const { errorHandler } = require("../dist/middleware/errorHandler.js");
const routes = require("../dist/routes/authorMemory.js").default;
const runner = require("../dist/prompting/core/promptRunner.js");
const { authorPreferenceExtractPrompt } = require("../dist/prompting/prompts/novel/personalization/authorPreference.prompts.js");

const evidence = (novelId) => [
  { novelId, observationId: "a", chapterOrder: 2, signalSource: "active_edit",
    beforeText: "她感到心烦。", afterText: "她转动杯子。", authorReason: "私人理由甲" },
  { novelId, observationId: "b", chapterOrder: 5, signalSource: "rejected_suggestion",
    beforeText: "她感到一阵失落。", afterText: "她重新折起信纸。" },
];
const proposed = {
  dimension: "emotion", title: "转折留白", ruleStatement: "遇到情绪转折，先写动作。",
  recommendedScope: "book", memoryKind: "craft", evidenceNumbers: [1, 2],
};
function mock(t, candidates) {
  let calls = 0;
  runner.setPromptRunnerStructuredInvokerForTests(async () => {
    calls++;
    return { data: { candidates }, tokenUsage: null, diagnostics: {}, repairUsed: false, repairAttempts: 0 };
  });
  t.after(() => runner.setPromptRunnerStructuredInvokerForTests(undefined));
  return () => calls;
}
async function book(id) {
  await prisma.novel.create({ data: { id, title: "Book " + id } });
  return () => memory.proposeAuthorPreferencesFromEdits({ novelId: id, observations: evidence(id) });
}

test("D3 prompt preserves decision direction, references independent evidence and abstains on ambiguity", () => {
  const rendered = authorPreferenceExtractPrompt.render({ bookTitle: "Book", observations: evidence("A") });
  assert.equal(authorPreferenceExtractPrompt.version, "v2");
  assert.match(rendered[0].content, /不得把被拒内容当成偏好/);
  assert.match(rendered[0].content, /否定或难以归因/);
  assert.match(rendered[1].content, /样例 #2.*rejected_suggestion[\s\S]*改前：她感到一阵失落。[\s\S]*改后：她重新折起信纸。/);
});

test("neither a repeated edit nor passive retention nor a different book can supply the second sample", async (t) => {
  const count = mock(t, []);
  const novelId = "learning-volume";
  const run = await book(novelId);
  const [one, two] = evidence(novelId);
  const result = await memory.proposeAuthorPreferencesFromEdits({ novelId, observations: [
    one, { ...one, observationId: "dup" }, { ...two, observationId: "a" },
    { ...two, signalSource: "model_auto_repair" }, { ...two, signalSource: "passive_retention" },
    { ...two, novelId: "elsewhere" },
  ] });
  assert.equal(result.eligibleActiveCount, 1);
  assert.equal(count(), 0);
  assert.deepEqual((await run()).candidates, []);
  assert.equal(count(), 1);
});

test("a failed storage operation is distinct from an unsuccessful model request", async (t) => {
  const count = mock(t, [proposed]);
  const missing = "learning-deleted-during-review";
  const result = await memory.proposeAuthorPreferencesFromEdits({ novelId: missing, observations: evidence(missing) });
  assert.equal(result.observationSaveFailed, true);
  assert.deepEqual(result.candidates, []);
  assert.equal(count(), 1);
});

test("invented excerpts, repeated or out-of-range ordinals and copied prose never become observations", async (t) => {
  const run = await book("learning-invalid");
  mock(t, [
    { ...proposed, evidenceNumbers: [2, 2] },
    { ...proposed, evidenceNumbers: [1, 3] },
    { ...proposed, evidenceNumbers: [1] },
    { ...proposed, ruleStatement: "她转动杯子。" },
    { ...proposed, evidenceNumbers: undefined, supportingExamples: [
      { chapterOrder: 2, beforeText: "made up", afterText: "invented" },
    ] },
    { ...proposed, recommendedScope: "scene", evidenceNumbers: [1] },
  ]);
  const result = await run();
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].recommendedScope, "scene");
  assert.equal(result.candidates[0].learningId, undefined);
  assert.equal((await memory.listObservations()).length, 0);
});

test("confirmed, rejected and corrected observations share an atomic decision between editor and memory", async (t) => {
  const run = await book("learning-book");
  const count = mock(t, [proposed]);
  const proposal = (await run()).candidates[0];
  const id = proposal.learningId, novelId = "learning-book";
  assert.ok(id);
  assert.equal(proposal.supportingExamples[1].afterText, "她重新折起信纸。");
  const app = express();
  app.use(express.json());
  app.use("/memory", routes);
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => server.close());
  const url = "http://127.0.0.1:" + server.address().port + "/memory/observations";
  const act = (payload) => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
  const data = (await (await fetch(url)).json()).data;
  assert.deepEqual(data.map((row) => row.id), [id]);
  assert.deepEqual(data[0].evidence, [{ chapterOrder: 2, source: "active_edit" }, { chapterOrder: 5, source: "rejected_suggestion" }]);
  assert.doesNotMatch(JSON.stringify(data), /私人理由甲|转动杯子|折起信纸|beforeText/);
  assert.equal(count(), 1);
  assert.equal((await memory.getPersonalAuthorMemoryProfile()).rules.length, 0);
  assert.equal(await prisma.creativeDecision.count({ where: { novelId } }), 0);
  const snapshot = await prisma.novelSnapshot.findUnique({ where: { id } });
  assert.equal(isInternalNovelSnapshotTrigger(snapshot.triggerType), true);
  const decision = { action: "confirm", id, novelId, scope: "book", statement: "转折时留白。" };
  assert.equal((await act({ ...decision, scope: "scene" })).status, 400);
  assert.equal((await act({ ...decision, novelId: "other" })).status, 409);
  assert.equal((await act({ ...decision, extra: true })).status, 400);
  const results = await Promise.all([act(decision), act(decision)]);
  assert.deepEqual(results.map((row) => row.status).sort(), [200, 409]);
  const saved = (await results.find((r) => r.ok).json()).data.rule;
  assert.equal(saved.ruleStatement, decision.statement);
  assert.equal(saved.scope, "book");
  assert.equal(await prisma.creativeDecision.count({ where: { novelId } }), 1);
  assert.equal((await memory.getPersonalAuthorMemoryProfile()).rules.length, 0);
  assert.equal((await run()).candidates.length, 0);
  assert.equal((await memory.listObservations()).length, 0);
  assert.equal((await prisma.novelSnapshot.findUnique({ where: { id } })).snapshotData, "{}");
});

test("dismissal survives replay, book deletion drops only its own pending observations", async (t) => {
  mock(t, [proposed]);
  const run = await book("learning-dismiss");
  const other = await book("learning-other");
  const id = (await run()).candidates[0].learningId;
  await other();
  await memory.decideObservation({ action: "dismiss", novelId: "learning-dismiss", id });
  assert.deepEqual((await run()).candidates, []);
  assert.equal((await memory.listObservations())[0].novelId, "learning-other");
  await prisma.novel.delete({ where: { id: "learning-other" } });
  assert.equal((await memory.listObservations()).length, 0);
});

test("long-term confirmation from the inbox never enables inheritance or exports private examples", async (t) => {
  mock(t, [proposed]);
  const novelId = "learning-personal";
  const run = await book(novelId);
  const id = (await run()).candidates[0].learningId;
  const result = await memory.decideObservation({ action: "confirm", scope: "author_long_term", novelId, id });
  assert.equal(result.rule.sourceOrigin, "personal_profile");
  const profile = await memory.getPersonalAuthorMemoryProfile();
  assert.equal(profile.rules[0].memoryKind, "craft");
  assert.equal(profile.defaultInheritForNovels, false);
  assert.equal((await memory.getNovelPersonalPreferencePolicy(novelId)).inheritMode, "default");
  assert.doesNotMatch(JSON.stringify(await memory.exportPersonalAuthorMemory()), /私人理由甲|转动杯子|折起信纸|learning-personal/);
  const next = await book("learning-editor");
  const nextId = (await next()).candidates[0].learningId;
  const decision = { action: "confirm", scope: "author_long_term", novelId: "learning-editor", id: nextId, fromEditor: true };
  await assert.rejects(memory.decideObservation(decision), (e) => e.statusCode === 409 || e.status === 409);
  await memory.decideObservation({ ...decision, statement: "更克制地呈现情绪。" });
  assert.equal((await memory.getNovelPersonalPreferencePolicy("learning-editor")).inheritMode, "enabled");
  assert.equal((await memory.getNovelPersonalPreferencePolicy(novelId)).inheritMode, "default");
});

test("trial history only sends reviewed pairs, validates retained rewrites, supersedes repeated briefs and stops replay", async (t) => {
  const novelId = "trial-learning";
  const proxy = require("../dist/services/settings/modelProxy");
  const target = (name) => ({ provider: "private-writer", model: name });
  const receipt = (model) => ({ actual: target(model), target: target(model), status: "complete", attempts: 1 });
  const writers = [receipt("first"), receipt("second")];
  const trial = (id, overrides = {}, extra = {}) => ({
    id, novelId, triggerType: "model_audition",
    snapshotData: JSON.stringify({
      view: {
        id, version: "v1", state: "revealed", chapterOrder: 6, language: "zh", outputLimit: 1024,
        question: "hidden-question-" + id, excerpt: "hidden-excerpt", source: { chapterId: "ch", note: "hidden-note" },
        candidates: ["kept-" + id, "other-" + id], outcome: { vote: "a", reason: "hidden-reason", writers },
        ...overrides,
      }, ...extra,
    }),
  });
  await prisma.novel.create({ data: { id: novelId, title: "hidden-title" } });
  await prisma.aPIKey.create({ data: { provider: "openai", model: "adviser", key: "fixture", baseURL: "http://127.0.0.1:1/v1" } });
  await prisma.modelRouteConfig.create({ data: { taskType: "planner", provider: "openai", model: "adviser" } });
  const applied = { candidate: "a", snapshotId: "history-receipt", proposalId: "prop" };
  const payload = { secondDraftUndoEntries: [{
    proposalId: "prop", chapterId: "chapter-7", chapterOrder: 7,
    beforeContent: "hidden-prefix-original-passage-hidden-postfix",
    afterContent: "hidden-prefix-selected-rewrite-hidden-postfix",
  }] };
  const rewrite = {
    state: "drafted", challengeOf: "origin", question: "hidden-question-origin", candidates: undefined, outcome: undefined,
    draft: { text: "selected-rewrite", receipt: writers[0] }, avoid: "hidden-avoid", guidance: "hidden-guidance",
  };
  await prisma.novelSnapshot.createMany({ data: [
    trial("changed", { voteChanged: true }), trial("closed", { state: "blind" }),
    trial("amended", { reworked: true }), trial("withdrawn", { outcome: { vote: "withdrawn", writers } }),
    trial("tied", { outcome: { vote: "tie", writers } }), trial("orphan", { ...rewrite, challengeOf: "missing" }, { applied }),
    trial("origin", { state: "saved", outcome: undefined }), trial("unadopted", rewrite),
    trial("kept"), trial("duplicate", { question: "hidden-question-kept" }),
  ] });
  const calls = [];
  let mutate;
  let invalid = false;
  t.mock.method(proxy, "modelFetch", async (_url, init) => {
    calls.push(JSON.parse(init.body));
    if (mutate) await mutate();
    const content = invalid ? "{}" : JSON.stringify({ candidates: [{ ...proposed, ruleStatement: "用对话中的停顿传达犹疑。" }] });
    const chunks = [
      { choices: [{ index: 0, delta: { role: "assistant", content }, finish_reason: null }] },
      { choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 500, completion_tokens: 80, total_tokens: 580 } },
    ];
    return new Response(chunks.map((chunk) => "data: " + JSON.stringify({ id: "test", model: "adviser", ...chunk }) + "\n\n").join("")
      + "data: [DONE]\n\n", { headers: { "Content-Type": "text/event-stream" } });
  });
  const app = express();
  app.use(express.json());
  app.use("/memory", routes);
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => server.close());
  const base = "http://127.0.0.1:" + server.address().port + "/memory/history";
  const url = base + "/" + novelId;
  const preview = async () => (await (await fetch(url)).json()).data;
  const send = (request) => fetch(url, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(request),
  });
  assert.deepEqual((await (await fetch(base)).json()).data, [{ id: novelId, title: "hidden-title" }]);
  assert.equal((await preview()).state, "insufficient");
  await prisma.novelSnapshot.createMany({ data: [
    trial("rechallenge", rewrite, { applied }),
    { id: applied.snapshotId, novelId, triggerType: "second_draft_apply", snapshotData: JSON.stringify(payload) },
  ] });
  const first = await preview();
  assert.equal(first.state, "ready");
  assert.deepEqual(first.pairs.map((item) => item.source).sort(), ["challenge_adopted", "trial_vote"]);
  assert.doesNotMatch(JSON.stringify(first), /hidden-|private-writer/);
  const request = { confirmed: true, limit: 1536, revision: first.revision };
  assert.equal((await send({ ...request, confirmed: false })).status, 400);
  assert.equal((await send({ ...request, revision: "stale" })).status, 409);
  assert.equal(calls.length, 0);
  const responses = await Promise.all([send(request), send(request)]);
  const outcomes = await Promise.all(responses.map((res) => res.json()));
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409], JSON.stringify(outcomes));
  assert.equal(calls.length, 1);
  const transcript = JSON.stringify(calls[0]);
  assert.match(transcript, /original-passage/);
  assert.match(transcript, /selected-rewrite/);
  assert.doesNotMatch(transcript, /hidden-|private-writer|trial-learning/);
  assert.equal((await preview()).state, "reviewed");
  assert.equal((await send(request)).status, 409);
  assert.equal(calls.length, 1);
  const suggestion = (await memory.listObservations()).find((item) => item.novelId === novelId);
  assert.ok(suggestion);
  assert.doesNotMatch(JSON.stringify(suggestion), /original-passage|selected-rewrite|digest|history-receipt/);
  const undo = () => prisma.novelSnapshot.update({
    where: { id: applied.snapshotId }, data: { snapshotData: JSON.stringify({ ...payload, secondDraftUndoneProposalIds: ["prop"] }) },
  });
  await undo();
  assert.equal((await preview()).state, "insufficient");
  await assert.rejects(memory.decideObservation({ novelId, id: suggestion.id, action: "confirm", scope: "book" }),
    (error) => error.statusCode === 409);
  assert.equal(await prisma.creativeDecision.count({ where: { novelId } }), 0);
  await memory.decideObservation({ novelId, id: suggestion.id, action: "dismiss" });
  await prisma.novelSnapshot.update({ where: { id: applied.snapshotId }, data: { snapshotData: JSON.stringify(payload) } });
  await prisma.novelSnapshot.create({ data: trial("new-pair") });
  const next = await preview();
  mutate = undo;
  assert.equal((await send({ ...request, revision: next.revision })).status, 409);
  assert.equal(calls.length, 2);
  assert.equal((await memory.listObservations()).some((row) => row.novelId === novelId), false);
  mutate = undefined;
  const previous = await preview();
  await prisma.aPIKey.updateMany({ where: { provider: "openai" }, data: { baseURL: "http://127.0.0.1:2/v1" } });
  assert.equal((await send({ ...request, revision: previous.revision })).status, 409);
  const fresh = await preview();
  assert.equal(fresh.state, "ready");
  const cancelled = new AbortController();
  cancelled.abort();
  await assert.rejects(memory.learnHistory(novelId, { ...request, revision: fresh.revision }, cancelled.signal));
  assert.equal(calls.length, 2);
  invalid = true;
  const failed = await send({ ...request, revision: fresh.revision });
  assert.equal(failed.status, 502);
  assert.equal((await failed.json()).uiMessage.key, "serviceErrors:memoryHistoryFailed");
  assert.equal((await send({ ...request, revision: fresh.revision })).status, 409);
  assert.equal(calls.length, 3);
});
