require("../scripts/testing/sqlite-preload.cjs");
const assert = require("node:assert/strict");
const test = require("node:test");
const express = require("express");
const { z } = require("zod");
const { prisma } = require("../dist/db/prisma.js");
const runner = require("../dist/prompting/core/promptRunner.js");
const { registerNovelV1StudioRoutes } = require("../dist/modules/novel/production/http/novelV1StudioRoutes.js");
const { errorHandler } = require("../dist/middleware/errorHandler.js");
const { authorVisibleNovelSnapshotWhere } = require("../dist/services/novel/snapshot/internalNovelSnapshots.js");

test("#691 D5: server-owned scenes can replace only one confirmed paragraph and undo byte for byte", async (t) => {
  const novelId = "branch-scene-691";
  const original = "  开头📖\r\n\t她拆开信。  \r\n\r\n　她拆开信。  \n尾声 \n";
  const replacement = "她放下信，朝门外看去。";
  const fork = "她捡起了那封信。";
  await prisma.novel.create({ data: { id: novelId, title: "试演" } });
  await prisma.chapter.createMany({ data: [fork, original, "仅此一段"].map((content, index) => ({
    id: "trial-" + index, novelId, order: index + 1, content, title: "信" + index, authorProvenance: "ai_generated",
  })) });
  const read = () => prisma.chapter.findUniqueOrThrow({ where: { id: "trial-1" } });
  const change = (data, id = "trial-1") => prisma.chapter.update({ where: { id }, data });
  runner.setPromptRunnerStructuredInvokerForTests(async () => ({
    data: {
      comparisonSummary: "三种选择",
      routes: [replacement, null, "另一封信"].map((trialSceneDraft, index) => ({
        routeKey: "same-key", label: "路线" + index, summary: "禁止当作试写",
        advantages: [], risksAndCosts: [], requiredEarlierSetups: ["第二封信的来历"],
        futureChapterProjections: [{ chapterOrder: 2, beatSummary: "回到书房" }],
        endingImpact: "影响二人关系", trialSceneDraft,
      })),
    }, tokenUsage: null, repairUsed: false, repairAttempts: 0, diagnostics: {},
  }));
  const app = express();
  const router = express.Router();
  registerNovelV1StudioRoutes({ router, idParamsSchema: z.object({ id: z.string().min(1) }) });
  app.use(express.json());
  app.use("/api/novels", router);
  app.use(errorHandler);
  const server = app.listen(0);
  t.after(() => { server.close(); runner.setPromptRunnerStructuredInvokerForTests(undefined); });

  async function request(path, body, status = 200, book = novelId) {
    const url = "http://127.0.0.1:" + server.address().port + "/api/novels/" + book + "/v1/" + path;
    const res = await fetch(url, body ? {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    } : {});
    const json = await res.json();
    assert.equal(res.status, status, path + " " + JSON.stringify(json).slice(0, 400));
    return json.data;
  }
  const explore = () => request("branching/explore", {
    forkAfterChapterOrder: 1, authorQuestion: "她放下信会怎样？", includeTrialScene: true, saveDraft: true,
  });
  const ref = (draft) => ({
    sessionId: draft.sessionId, branchId: draft.routes[0].branchId, targetChapterId: "trial-1",
  });
  const select = async (draft) => {
    const target = await request("branching/scene-target", ref(draft));
    assert.equal(target.trialScene, replacement);
    assert.equal(target.paragraphs[2].offset, original.lastIndexOf("她拆开信。"));
    return {
      ...ref(draft), targetChapterOrder: 2, targetHash: target.targetHash,
      targetUpdatedAt: target.targetUpdatedAt, confirmed: true,
      original: target.paragraphs[2].text, offset: target.paragraphs[2].offset,
    };
  };
  const apply = (body, status, book) => request("branching/apply-scene", body, status, book);
  const draft = await explore();
  assert.deepEqual(await request("branching/draft"), draft);
  assert.equal(new Set(draft.routes.map((r) => r.branchId)).size, 3);
  assert.equal(await prisma.novelSnapshot.count({ where: authorVisibleNovelSnapshotWhere(novelId) }), 0);
  const input = await select(draft);
  await apply(input, 409, "other-book");
  for (const override of [
    { original: undefined }, { offset: undefined }, { confirmed: false }, { trialScene: "伪造" },
    { original }, { offset: 0 }, { targetChapterId: "trial-0" }, { targetChapterId: "trial-2" },
    { branchId: draft.routes[1].branchId }, { mode: "whole_route" },
  ]) await apply({ ...input, ...override }, 400);
  await apply({ ...input, targetHash: "expired" }, 409);
  await change({ authorProvenance: "human_locked" });
  await apply(input, 409);
  await change({ authorProvenance: "ai_generated", content: original + " " });
  await apply(input, 409);
  assert.equal((await read()).content, original + " ");
  await change({ content: original });
  const fresh = await select(draft);
  await change({ content: fork + " " }, "trial-0");
  await apply(fresh, 409);
  await request("branching/discard", { sessionId: draft.sessionId });
  assert.equal(await request("branching/draft"), null);
  await apply(fresh, 409);
  assert.equal((await read()).content, original);
  assert.deepEqual((await request("second-draft/session")).undoableReceipts, []);

  const next = await explore();
  const confirmed = await select(next);
  const result = await apply(confirmed);
  assert.deepEqual(result.appliedIds, [next.sessionId]);
  assert.ok(result.undoReceipt);
  assert.ok(result.impactedDownstreamChapterCounts[2] >= 1);
  assert.equal((await read()).content, "  开头📖\r\n\t她拆开信。  \r\n\r\n　" + replacement + "  \n尾声 \n");
  assert.equal(await request("branching/draft"), null);
  await apply(confirmed, 409);
  const receipt = (await request("second-draft/session")).undoableReceipts[0];
  assert.equal(receipt.receiptId, result.undoReceipt.receiptId);
  const undo = await request("second-draft/undo", { receipt });
  assert.deepEqual(undo.restoredProposalIds, result.appliedIds);
  const restored = await read();
  assert.equal(restored.content, original);
  assert.equal(restored.authorProvenance, "ai_generated");
  assert.equal(restored.humanEditedAt, null);
  assert.equal(await prisma.novelSnapshot.count({ where: authorVisibleNovelSnapshotWhere(novelId) }), 0);
  await apply(confirmed, 409);
});
