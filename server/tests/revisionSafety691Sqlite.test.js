require("../scripts/testing/sqlite-preload.cjs");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const test = require("node:test");
const { prisma } = require("../dist/db/prisma.js");
const runner = require("../dist/prompting/core/promptRunner.js");
const editing = require("../dist/services/novel/editing/index.js");
const { runIndependentReaderColdRead } = require("../dist/services/novel/reader/index.js");

const novelId = "review-691-two-passes";
const view = () => editing.getSecondDraftSessionView(novelId);
const contents = async () => (await prisma.chapter.findMany({
  where: { novelId }, orderBy: { order: "asc" }, select: { content: true },
})).map((chapter) => chapter.content);

function bind(session) {
  return {
    novelId,
    expectedSessionId: session.sessionId,
    expectedPlanId: session.plan.planId,
    expectedUpdatedAt: session.updatedAt,
  };
}

function reopenInFreshProcess() {
  // Inherit only this suite's temporary SQLite URL. Do not preload a second empty fixture.
  assert.match(process.env.DATABASE_URL, /^file:.*anw-suite-sqlite-/);
  const output = execFileSync(process.execPath, ["-e", `
    const { getSecondDraftSessionView } = require("./dist/services/novel/editing/index.js");
    const { prisma } = require("./dist/db/prisma.js");
    getSecondDraftSessionView("${novelId}").then(async (view) => {
      await prisma.$disconnect();
      console.log("VIEW=" + JSON.stringify(view));
    });
  `], { encoding: "utf8", cwd: require("node:path").resolve(__dirname, ".."), timeout: 30000 });
  return JSON.parse(output.split(/\r?\n/).find((line) => line.startsWith("VIEW=")).slice(5));
}

test("#691 two passes over 20 chapters: stale windows, re-open, partial and batch undo, cold re-read", async (t) => {
  t.after(() => runner.setPromptRunnerStructuredInvokerForTests(undefined));
  const original = Array.from({ length: 20 }, (_, i) => "  第" + (i + 1) + "章\r\n林舟打开信封。\r\n尾声  ");
  await prisma.novel.create({ data: { id: novelId, title: "复读回归" } });
  await prisma.chapter.createMany({ data: original.map((content, i) => ({
    novelId, order: i + 1, title: "第" + (i + 1) + "章", content, authorProvenance: "ai_generated",
  })) });
  const calls = [];
  function fixedOutput(data) {
    runner.setPromptRunnerStructuredInvokerForTests(async ({ messages }) => {
      calls.push(messages.map((m) => m.content).join("\n"));
      return { data, tokenUsage: null, repairUsed: false, repairAttempts: 0, diagnostics: {} };
    });
  }
  async function plan(pass, before, after) {
    fixedOutput({
      summary: "两处相关的修改，请分开确认。",
      proposals: [4, 8].map((chapterOrder) => ({
        pass, priority: "p1", chapterOrder, targetQuote: before, replacementText: after,
        reason: "保持信件状态一致", dependsOnChapterOrders: chapterOrder === 8 ? [4] : [],
        impactWarning: "请核对后续拆信动作",
      })),
    });
    return editing.generateSecondDraftPlan({ novelId, fromChapterOrder: 1, toChapterOrder: 20, passes: [pass] });
  }

  const first = await plan("continuity", "打开信封", "拿起信封");
  const before = (await view()).pendingSession;
  const [a, b] = first.proposals;
  const excluded = await editing.updateSecondDraftPendingSession({
    ...bind(before), excludedProposalIds: [a.proposalId],
  });
  const conflict = (error) => error.statusCode === 409
    && error.display?.uiMessage?.key === "serviceErrors:secondDraftSessionStaleConflict";
  for (const attempt of [
    { ...bind(before), proposals: [b] },
    { ...bind(excluded), proposals: [a] },
    { ...bind(excluded), proposals: [{ ...b, replacementText: "窗口修改了原案" }] },
    { ...bind(excluded), proposals: [b, b] },
  ]) {
    await assert.rejects(editing.applySecondDraftProposals(attempt), conflict);
  }
  assert.deepEqual(await contents(), original);
  assert.deepEqual((await view()).undoableReceipts, []);
  const current = await editing.updateSecondDraftPendingSession({ ...bind(excluded), excludedProposalIds: [] });
  const firstResult = await editing.applySecondDraftProposals({ ...bind(current), proposals: [a, b] });
  assert.deepEqual(firstResult.appliedIds, [a.proposalId, b.proposalId]);
  assert.ok(firstResult.impactedDownstreamChapterCounts[4] >= 1);
  const afterFirst = await contents();
  assert.deepEqual(afterFirst, original.map((s, i) => [3, 7].includes(i) ? s.replace("打开", "拿起") : s));

  const second = await plan("language", "拿起信封", "捏住了信封一角");
  assert.match(calls[1], /林舟拿起信封/);
  const loaded = reopenInFreshProcess();
  assert.deepEqual(loaded.pendingSession.completedPasses, ["continuity"]);
  assert.equal(loaded.pendingSession.plan.planId, second.planId);
  assert.equal(loaded.pendingSession.plan.proposals[1].impactWarning, "请核对后续拆信动作");
  assert.deepEqual(loaded.pendingSession.plan.proposals[1].dependsOnChapterOrders, [4]);
  const secondResult = await editing.applySecondDraftProposals({
    ...bind(loaded.pendingSession), proposals: second.proposals,
    excludeProposalIds: [second.proposals[1].proposalId],
  });
  assert.deepEqual(secondResult.appliedIds, [second.proposals[0].proposalId]);
  const reopened = reopenInFreshProcess();
  assert.equal(reopened.undoableReceipts.length, 2);
  const [latest, earlier] = reopened.undoableReceipts;
  assert.equal(latest.receiptId, secondResult.undoReceipt.receiptId);
  assert.equal(earlier.receiptId, firstResult.undoReceipt.receiptId);
  assert.equal((await contents())[3], afterFirst[3].replace("拿起信封", "捏住了信封一角"));
  await editing.undoSecondDraftReceipt({ novelId, receipt: latest });
  assert.deepEqual(await contents(), afterFirst);
  await editing.undoSecondDraftReceipt({ novelId, receipt: earlier, proposalId: a.proposalId });
  assert.equal((await contents())[3], original[3]);
  assert.equal((await contents())[7], afterFirst[7]);
  await editing.undoSecondDraftReceipt({ novelId, receipt: earlier });
  assert.deepEqual(await contents(), original);

  fixedOutput({
    understoodEvents: ["林舟拆信"], openQuestions: [], speculationsAndMisunderstandings: [],
    characterImpressions: [], memorableMoments: [], emotionalShift: "平静", fatigueLevel: 1,
    fatigueReasons: [], continueReadingInterest: 70, continueReadingReason: "期待下文",
    observations: [], editorStructuralNotes: [],
  });
  const read = await runIndependentReaderColdRead({
    novelId, fromChapterOrder: 4, toChapterOrder: 4, standaloneMode: true,
  });
  assert.equal(read.chapterMemories.length, 1);
  assert.match(calls.at(-1), /林舟打开信封/);
  assert.doesNotMatch(calls.at(-1), /捏住了信封一角|拿起信封/);
});
