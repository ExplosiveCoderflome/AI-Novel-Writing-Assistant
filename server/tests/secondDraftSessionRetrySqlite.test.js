require("../scripts/testing/sqlite-preload.cjs");
const assert = require("node:assert/strict");
const test = require("node:test");
const { prisma } = require("../dist/db/prisma");
const editing = require("../dist/services/novel/editing");
const { ManualChapterStore } = require("../dist/services/novel/chapterEditor/persistence/ManualChapterStore");
const { applyBranchScene, previewBranchScene, latestBranchDraft, storeBranchDraft } =
  require("../dist/services/novel/branching/BranchSceneService");
const { stubDatabaseMethod } = require("./legacyDirector/databasePorts");

const original = "  她拆开信。\r\n\r\n　她拆开信。  \n尾声";
const revised = "她收起了信。";
async function fixture(novelId) {
  await prisma.novel.create({ data: { id: novelId, title: "二稿冲突" } });
  const chapter = await prisma.chapter.create({ data: {
    novelId, order: 2, title: "信", content: original, authorProvenance: "ai_generated",
  } });
  const issue = async (reason) => (await editing.enqueueRevisionIssueIntoSecondDraftSession({
    novelId, issue: {
      chapterId: chapter.id, chapterOrder: 2, source: "independent_reader", reason,
      targetQuote: "尾声", replacementText: "终章",
    },
  })).proposal.proposalId;
  const first = await issue("核对信件状态");
  const second = await issue("检查结尾");
  return {
    novelId, chapter, first, second,
    read: () => prisma.chapter.findUniqueOrThrow({ where: { id: chapter.id } }),
    session: () => editing.readSecondDraftPendingSession(novelId),
    save: () => new ManualChapterStore().updateChapter(novelId, chapter.id, { content: revised }),
  };
}

// SQLite serializes writers. Change the actual session between the read and the
// conditional update so the real SQL predicate misses, without timing sleeps.
function race(t, novelId, beforeWrite) {
  const transaction = prisma.$transaction.bind(prisma);
  const calls = { writes: 0, transactions: 0, draftConsumptions: 0 };
  stubDatabaseMethod(t, prisma, "$transaction", (fn, options) => {
    if (typeof fn !== "function") return transaction(fn, options);
    return transaction(async (tx) => {
      const snapshot = tx.novelSnapshot;
      const updateMany = snapshot.updateMany.bind(snapshot);
      const originalUpdate = snapshot.updateMany;
      snapshot.updateMany = async (args) => {
        if (args.where.novelId === novelId && args.where.triggerType === "story_branch_draft") {
          calls.draftConsumptions++;
        }
        if (args.where.novelId === novelId && args.data.label?.startsWith("second-draft-session:")) {
          assert.equal(typeof args.where.snapshotData, "string");
          const payload = JSON.parse(args.where.snapshotData);
          const attempt = ++calls.writes;
          if (beforeWrite(payload.session, attempt)) {
            await snapshot.update({ where: { id: args.where.id }, data: { snapshotData: JSON.stringify(payload) } });
          }
        }
        return updateMany(args);
      };
      calls.transactions++;
      try { return await fn(tx); }
      finally { snapshot.updateMany = originalUpdate; }
    }, options);
  });
  return calls;
}

test("manual save retries only linked status changes and preserves concurrent exclusions", async (t) => {
  const f = await fixture("retry-manual");
  const future = "2099-01-01T00:00:00.000Z";
  const calls = race(t, f.novelId, (session, attempt) => {
    if (attempt !== 1) return false;
    session.excludedProposalIds = [f.first];
    session.proposalStatuses[f.first] = "skipped";
    session.updatedAt = future;
    return true;
  });
  await f.save();
  assert.equal(calls.writes, 2);
  assert.equal(calls.transactions, 1);
  assert.equal((await f.read()).content, revised);
  const current = await f.session();
  assert.deepEqual(current.excludedProposalIds, [f.first]);
  assert.equal(current.proposalStatuses[f.first], "skipped");
  assert.equal(current.proposalStatuses[f.second], "modified_unverified");
  assert.ok(current.updatedAt > future);
});

test("already resolved issues require no second write and stay resolved", async (t) => {
  const f = await fixture("retry-settled");
  const calls = race(t, f.novelId, (session) => {
    session.proposalStatuses[f.first] = "confirmed_keep";
    session.proposalStatuses[f.second] = "rejected";
    return true;
  });
  await f.save();
  assert.equal(calls.writes, 1);
  assert.equal((await f.read()).content, revised);
  assert.deepEqual((await f.session()).proposalStatuses, { [f.first]: "confirmed_keep", [f.second]: "rejected" });
});

test("switching the plan in the same snapshot aborts manual save without writing to the new plan", async (t) => {
  const f = await fixture("retry-replaced");
  const calls = race(t, f.novelId, (session) => {
    session.plan.planId = "replacement";
    return true;
  });
  await assert.rejects(f.save(), (error) => error.statusCode === 409
    && error.display?.uiMessage?.key === "serviceErrors:secondDraftSessionStaleConflict");
  assert.equal(calls.writes, 1);
  assert.deepEqual(await f.read(), f.chapter);
});

test("explicit adoption never retries over a newer author selection", async (t) => {
  const f = await fixture("retry-explicit");
  const current = await f.session();
  const calls = race(t, f.novelId, (session) => {
    session.excludedProposalIds = [f.first];
    session.proposalStatuses[f.first] = "skipped";
    return true;
  });
  await assert.rejects(editing.applySecondDraftProposals({
    novelId: f.novelId, expectedSessionId: current.sessionId,
    expectedPlanId: current.plan.planId, expectedUpdatedAt: current.updatedAt,
    proposals: current.plan.proposals.filter((item) => item.proposalId === f.first),
  }), (error) => error.statusCode === 409
    && error.display?.uiMessage?.key === "serviceErrors:secondDraftSessionStaleConflict");
  assert.equal(calls.writes, 1);
  assert.deepEqual(await f.read(), f.chapter);
  assert.deepEqual((await editing.getSecondDraftSessionView(f.novelId)).undoableReceipts, []);
});

test("a database failure is not treated as a stale suggestion", async (t) => {
  const f = await fixture("retry-error");
  const failure = new Error("simulated storage failure");
  const calls = race(t, f.novelId, () => { throw failure; });
  await assert.rejects(f.save(), (error) => error === failure);
  assert.equal(calls.writes, 1);
  assert.deepEqual(await f.read(), f.chapter);
});

test("persistent conflicts roll back a scene, then a temporary race consumes it only once and undo is exact", async (t) => {
  const f = await fixture("retry-scene");
  const { novelId } = f;
  const fork = await prisma.chapter.create({ data: { novelId, order: 1, title: "前章", content: "她拿起信。" } });
  const draft = {
    sessionId: "retry-draft", novelId, savedDraft: true, status: "draft", forkChapterId: fork.id,
    forkAfterChapterOrder: 1, authorQuestion: "换个动作", routes: [{ branchId: "route", trialSceneDraft: revised }],
  };
  await storeBranchDraft(draft, fork);
  const ref = { sessionId: draft.sessionId, branchId: "route", targetChapterId: f.chapter.id };
  const target = await previewBranchScene(novelId, ref);
  const apply = () => applyBranchScene(novelId, {
    ...ref, confirmed: true, targetChapterOrder: 2, targetHash: target.targetHash,
    targetUpdatedAt: target.targetUpdatedAt, offset: target.paragraphs[1].offset, original: target.paragraphs[1].text,
  });
  const calls = race(t, novelId, (session, attempt) => {
    if (attempt > 5) return false;
    session.updatedAt = new Date(Date.parse(session.updatedAt) + 1).toISOString();
    return true;
  });
  await assert.rejects(apply(), (error) => error.statusCode === 409
    && error.details?.code === "SECOND_DRAFT_LINKED_UPDATE_CONFLICT"
    && error.display?.uiMessage?.key === "serviceErrors:secondDraftLinkedUpdateConflict");
  assert.equal(calls.writes, 3);
  assert.equal(calls.draftConsumptions, 1);
  assert.deepEqual(await f.read(), f.chapter);
  assert.deepEqual(await latestBranchDraft(novelId), draft);
  assert.deepEqual((await editing.getSecondDraftSessionView(novelId)).undoableReceipts, []);
  const result = await apply();
  assert.equal(calls.writes, 6);
  assert.equal(calls.draftConsumptions, 2);
  assert.equal((await f.read()).content, "  她拆开信。\r\n\r\n　她收起了信。  \n尾声");
  assert.equal(await latestBranchDraft(novelId), null);
  assert.equal((await editing.getSecondDraftSessionView(novelId)).undoableReceipts.length, 1);
  await editing.undoSecondDraftReceipt({ novelId, receipt: result.undoReceipt });
  assert.equal((await f.read()).content, original);
});
