require("../scripts/testing/sqlite-preload.cjs");
const assert = require("node:assert/strict");
const test = require("node:test");
const { prisma } = require("../dist/db/prisma");
const { getAuditionInsights, actOnTrial } = require("../dist/services/novel/audition");

const book = "comparison-book";
const provider = "local";
const bill = { currency: "CNY", micros: 120000 };
const receipt = (model) => ({
  target: { provider, model }, actual: { provider, model }, status: "complete", attempts: 1,
  tokens: { total: 50, input: 40, output: 10 }, elapsedMs: 2600,
});
const trial = (id, vote, fields = {}, extras = {}, novelId = book) => {
  const view = {
    id, version: "v1", chapterOrder: 7, question: "private-question", language: "zh", excerpt: "private-excerpt",
    source: { task: "dialogue", chapterId: "ch-7", note: "private-note" },
    state: "revealed", candidates: ["private-a", "private-b"],
    outcome: { writers: [receipt("one"), receipt("two")], vote, reason: "private-reason" },
    bill, ...fields,
  };
  return { id, novelId, triggerType: "model_audition", snapshotData: JSON.stringify({ view, ...extras }) };
};

test("insights separate tasks, books and invoice currencies and never infer editing time", async (t) => {
  t.after(() => prisma.$disconnect());
  await prisma.novel.createMany({ data: [{ id: book, title: "one" }, { id: "other", title: "two" }] });
  const applied = { candidate: "b", snapshotId: "new-snapshot", proposalId: "my-proposal" };
  await prisma.novelSnapshot.createMany({ data: [
    trial("primary", "a", { editingMinutes: 3 }, { applied }),
    trial("again", "a"),
    trial("different", "b", { source: { chapterId: "ch-9", task: "dialogue" }, chapterOrder: 9 }),
    trial("tie", "tie"),
    trial("negative", "neither", { editingMinutes: 0 }),
    trial("skipped", "skip"),
    trial("failure", undefined, { state: "failed", outcome: undefined, unsuccessful: [receipt("third")] }),
    trial("author-correction", "b", { voteChanged: true }),
    trial("with-clues", "a", { reworked: true }),
    trial("other-book", "b", {}, {}, "other"),
    // Adjacent ids keep the two same-proposal references in the same page, with different receipt owners.
    trial("primary-missing", "b", { source: { task: "emotion" } }, {
      applied: { candidate: "b", snapshotId: "foreign", proposalId: "my-proposal" },
    }),
    trial("mismatch", "a", {
      source: { task: "scene" }, outcome: { vote: "a", writers: [receipt("one"), receipt("one")] },
    }),
    ...Array.from({ length: 37 }, (_, i) => trial("page-" + i, "a", {
      source: { task: "conflict" }, state: "blind", outcome: undefined,
    })),
    ...["new-snapshot", "foreign"].map((id) => ({
      id, novelId: id === "foreign" ? "other" : book, triggerType: "second_draft_apply",
      snapshotData: JSON.stringify({ secondDraftUndoEntries: [{ proposalId: "my-proposal", chapterId: "ch-8" }] }),
    })),
  ] });

  const summary = await getAuditionInsights(book);
  assert.doesNotMatch(JSON.stringify(summary), /private-|my-proposal|third|ch-7|other-book/);
  assert.equal(summary.reworked, 1);
  const row = summary.tasks.find((item) => item.task === "dialogue");
  assert.deepEqual([row.valid, row.distinct, row.firstChapter, row.lastChapter], [5, 2, 7, 9]);
  assert.deepEqual([row.failed, row.skipped, row.amended], [1, 1, 1]);
  assert.deepEqual(row.models, [
    { provider, model: "one", wins: 2, losses: 1, ties: 1, neither: 1, adopted: 0, undone: 0 },
    { provider, model: "two", wins: 1, losses: 2, ties: 1, neither: 1, adopted: 1, undone: 0 },
  ]);
  assert.deepEqual([row.cost.minutes, row.cost.timed, row.cost.finished, row.cost.tokens], [3, 2, 8, 750]);
  assert.deepEqual(row.cost.perRetained, { currency: "CNY", micros: 960000 });
  assert.equal(summary.tasks.find((item) => item.task === "conflict").waiting, 37);
  assert.equal(summary.tasks.find((item) => item.task === "emotion").unavailable, 1);
  assert.equal(summary.tasks.find((item) => item.task === "scene").valid, 0);
  assert.deepEqual((await getAuditionInsights("absent")).tasks, []);
  assert.equal((await getAuditionInsights("other")).tasks[0].valid, 1);

  const editBill = (version, value) => actOnTrial(book, {
    action: "amend", id: "failure", version, note: "", bill: value, editingMinutes: null,
  }, new AbortController().signal);
  const amended = await editBill("v1", { currency: "USD", micros: 2500 });
  const mixed = (await getAuditionInsights(book)).tasks.find((item) => item.task === "dialogue").cost;
  assert.deepEqual(mixed.totals, { CNY: 840000, USD: 2500 });
  assert.equal(mixed.perRetained, undefined);
  await editBill(amended.version, null);
  const partial = (await getAuditionInsights(book)).tasks.find((item) => item.task === "dialogue").cost;
  assert.equal(partial.perRetained, undefined);
  assert.equal(partial.bills, 7);
});
