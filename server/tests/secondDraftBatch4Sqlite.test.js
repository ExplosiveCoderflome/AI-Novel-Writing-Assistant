require("../scripts/testing/sqlite-preload.cjs");
const assert = require("node:assert/strict");
const test = require("node:test");
const { prisma } = require("../dist/db/prisma.js");
const promptRunner = require("../dist/prompting/core/promptRunner.js");
const {
  generateSecondDraftPlan,
  prepareSafeChapterRewriteCandidate,
  applySecondDraftProposals,
  undoSecondDraftReceipt,
  getSecondDraftSessionView,
  updateSecondDraftPendingSession,
  generateAiSafeChapterRewrite,
  previewSafeChapterRewriteWithImpact,
  setSecondDraftImpactAnalyzerForTests,
  deriveNextPassHint,
} = require("../dist/services/novel/editing/index.js");
const { computeProseHash } = require("../dist/services/novel/context/index.js");

async function cleanupNovel(novelId) {
  await prisma.chapterArtifactSyncCheckpoint.deleteMany({ where: { novelId } });
  await prisma.novelSnapshot.deleteMany({ where: { novelId } });
  await prisma.chapterSummary.deleteMany({ where: { novelId } });
  await prisma.creativeDecision.deleteMany({ where: { novelId } });
  await prisma.chapter.deleteMany({ where: { novelId } });
  await prisma.novel.deleteMany({ where: { id: novelId } });
}

test("Batch 4 D7: pending plan + exclusions persist across reload; multi-pass hint and undo receipts recover", async () => {
  const novelId = "d7-batch4-session-novel";
  await cleanupNovel(novelId);
  await prisma.novel.create({ data: { id: novelId, title: "二稿会话持久化测试" } });

  for (let order = 1; order <= 3; order += 1) {
    await prisma.chapter.create({
      data: {
        id: `${novelId}-c${order}`,
        novelId,
        order,
        title: `第${order}章`,
        content: order === 1
          ? "林舟心里涌起一阵难以言喻的难过，他盯着桌上的旧信沉默了许久。"
          : `第${order}章标准草稿正文，保持结构连贯。`,
        authorProvenance: "ai_generated",
      },
    });
  }

  promptRunner.setPromptRunnerStructuredInvokerForTests(async () => ({
    data: {
      summary: "连续性轮次发现一处情绪解释腔。",
      proposals: [
        {
          pass: "continuity",
          priority: "p0",
          chapterOrder: 1,
          targetQuote: "林舟心里涌起一阵难以言喻的难过",
          replacementText: "林舟把茶杯推远半寸，指节慢慢收紧",
          reason: "用具体动作替代内心解释腔",
          dependsOnChapterOrders: [],
        },
      ],
    },
    tokenUsage: null,
    repairUsed: false,
    repairAttempts: 0,
    diagnostics: {},
  }));

  try {
    assert.deepEqual(
      deriveNextPassHint({ completedPasses: ["continuity"], lastPassesExecuted: ["continuity"] }),
      ["structure", "language"],
    );

    const plan = await generateSecondDraftPlan({
      novelId,
      fromChapterOrder: 1,
      toChapterOrder: 3,
      passes: ["continuity"],
    });
    assert.equal(plan.proposals.length, 1);

    const excludedId = plan.proposals[0].proposalId;
    await updateSecondDraftPendingSession({
      novelId,
      excludedProposalIds: [excludedId],
    });

    // Simulate refresh/reload: read session view without in-memory state
    const reloaded = await getSecondDraftSessionView(novelId);
    assert.ok(reloaded.pendingSession, "pending plan must survive reload");
    assert.equal(reloaded.pendingSession.plan.planId, plan.planId);
    assert.deepEqual(reloaded.pendingSession.excludedProposalIds, [excludedId]);
    assert.equal(reloaded.pendingSession.proposalStatuses[excludedId], "skipped");

    // Un-exclude and apply
    await updateSecondDraftPendingSession({
      novelId,
      excludedProposalIds: [],
    });
    const originalProse = (await prisma.chapter.findUnique({ where: { id: `${novelId}-c1` } })).content;
    const applied = await applySecondDraftProposals({
      novelId,
      proposals: plan.proposals,
      excludeProposalIds: [],
    });
    assert.deepEqual(applied.appliedIds, [plan.proposals[0].proposalId]);
    assert.ok(applied.undoReceipt);

    const afterApplySession = await getSecondDraftSessionView(novelId);
    assert.ok(afterApplySession.pendingSession);
    assert.equal(afterApplySession.pendingSession.proposalStatuses[plan.proposals[0].proposalId], "accepted");
    assert.deepEqual(afterApplySession.pendingSession.nextPassHint, ["structure", "language"]);
    assert.ok(afterApplySession.undoableReceipts.some((receipt) => receipt.receiptId === applied.undoReceipt.receiptId));

    // Byte-identical undo via recovered receipt
    const recoveredReceipt = afterApplySession.undoableReceipts.find(
      (receipt) => receipt.receiptId === applied.undoReceipt.receiptId,
    );
    const undone = await undoSecondDraftReceipt({ novelId, receipt: recoveredReceipt });
    assert.deepEqual(undone.restoredProposalIds, [plan.proposals[0].proposalId]);
    const restored = await prisma.chapter.findUnique({ where: { id: `${novelId}-c1` } });
    assert.equal(restored.content, originalProse);
  } finally {
    promptRunner.setPromptRunnerStructuredInvokerForTests(undefined);
    await cleanupNovel(novelId);
  }
});

test("Batch 4 #647: AI whole-chapter rewrite blocks locked chapters before model; apply invalidates & undo restores", async () => {
  const novelId = "d7-batch4-ai-rewrite-novel";
  await cleanupNovel(novelId);
  await prisma.novel.create({ data: { id: novelId, title: "AI整章重写测试" } });

  const originalProse = "第2章原始正文：雨夜里林舟独自守在邮局门外，把旧邮戳按进掌心。";
  const rewrittenProse = "第2章重写正文：雨还没停，林舟推开老邮局木门，把挂号单放上柜台。";
  const ch2 = await prisma.chapter.create({
    data: {
      id: `${novelId}-c2`,
      novelId,
      order: 2,
      title: "第2章",
      content: originalProse,
      authorProvenance: "ai_generated",
    },
  });
  const chLocked = await prisma.chapter.create({
    data: {
      id: `${novelId}-c3`,
      novelId,
      order: 3,
      title: "第3章",
      content: "锁定正文不可重写",
      authorProvenance: "human_locked",
    },
  });

  let modelCalls = 0;
  promptRunner.setPromptRunnerStructuredInvokerForTests(async () => {
    modelCalls += 1;
    return {
      data: {
        rewrittenContent: rewrittenProse,
        summary: "理顺句式并强化主动选择",
      },
      tokenUsage: null,
      repairUsed: false,
      repairAttempts: 0,
      diagnostics: {},
    };
  });

  const invalidationCalls = [];
  setSecondDraftImpactAnalyzerForTests(async (input) => {
    invalidationCalls.push({
      persistInvalidation: input.persistInvalidation === true,
      chapterOrder: input.sourceChapterOrder,
    });
    return {
      novelId: input.novelId,
      sourceChapterId: input.sourceChapterId,
      sourceChapterOrder: input.sourceChapterOrder,
      previousContentHash: computeProseHash(input.previousContent),
      nextContentHash: computeProseHash(input.nextContent),
      changeKind: input.changeKind,
      scannedDownstreamChapterCount: 0,
      unchangedDownstreamChapterCount: 0,
      layer1Invalidation: [{ artifactKind: "chapter_summary", chapterOrder: input.sourceChapterOrder, reason: "test" }],
      layer2FactualConflicts: [],
      layer3MotivationReview: [],
      notes: [],
      persistedInvalidationCount: input.persistInvalidation ? 1 : 0,
    };
  });

  try {
    const locked = await generateAiSafeChapterRewrite({
      novelId,
      chapterId: chLocked.id,
      reason: "测试锁定拦截",
    });
    assert.equal(locked.ok, false);
    assert.equal(locked.uiMessage.key, "serviceErrors:secondDraftSafeRewriteChapterLocked");
    assert.equal(modelCalls, 0, "locked chapters must be blocked before model call");

    const generated = await generateAiSafeChapterRewrite({
      novelId,
      chapterId: ch2.id,
      reason: "整理可读性",
    });
    assert.equal(generated.ok, true);
    assert.equal(generated.preview.candidate.candidateContent, rewrittenProse);
    assert.ok(generated.preview.impactReport);
    assert.equal(generated.preview.impactReport.persistedInvalidationCount, 0);
    assert.equal(
      (await prisma.chapter.findUnique({ where: { id: ch2.id } })).content,
      originalProse,
      "AI generate must not write chapter yet",
    );

    // Stale baseline candidate must be rejected on apply
    const staleProposal = {
      ...generated.preview.proposal,
      sourceContentHash: "stale-hash",
    };
    const staleApply = await applySecondDraftProposals({
      novelId,
      proposals: [staleProposal],
    });
    assert.equal(staleApply.appliedIds.length, 0);
    assert.equal(staleApply.failedItems[0].uiMessage.key, "serviceErrors:secondDraftApplyBaselineStale");

    const applied = await applySecondDraftProposals({
      novelId,
      proposals: [generated.preview.proposal],
      label: "safe-rewrite-ai:ch2",
    });
    assert.equal(applied.appliedIds.length, 1);
    assert.ok(applied.undoReceipt);
    assert.equal((await prisma.chapter.findUnique({ where: { id: ch2.id } })).content, rewrittenProse);
    assert.ok(invalidationCalls.some((call) => call.persistInvalidation === true));

    const session = await getSecondDraftSessionView(novelId);
    assert.ok(session.undoableReceipts.some((receipt) => receipt.receiptId === applied.undoReceipt.receiptId));

    const undone = await undoSecondDraftReceipt({ novelId, receipt: applied.undoReceipt });
    assert.deepEqual(undone.restoredProposalIds, [generated.preview.proposal.proposalId]);
    assert.equal((await prisma.chapter.findUnique({ where: { id: ch2.id } })).content, originalProse);

    // Manual preview path still works with impact report
    const manual = await previewSafeChapterRewriteWithImpact({
      novelId,
      chapterId: ch2.id,
      candidateContent: "手动候选正文：柜台灯光亮着。",
      reason: "手动提交",
    });
    assert.equal(manual.ok, true);
    assert.ok(manual.preview.impactReport);
  } finally {
    setSecondDraftImpactAnalyzerForTests(undefined);
    promptRunner.setPromptRunnerStructuredInvokerForTests(undefined);
    await cleanupNovel(novelId);
  }
});

test("Batch 4: prepareSafeChapterRewriteCandidate still blocks locked/empty without model", async () => {
  const novelId = "d7-batch4-prepare-guards";
  await cleanupNovel(novelId);
  await prisma.novel.create({ data: { id: novelId, title: "准备态守卫" } });
  const locked = await prisma.chapter.create({
    data: {
      id: `${novelId}-locked`,
      novelId,
      order: 1,
      title: "锁定",
      content: "锁定正文",
      authorProvenance: "human_locked",
    },
  });
  try {
    const result = await prepareSafeChapterRewriteCandidate({
      novelId,
      chapterId: locked.id,
      candidateContent: "新正文",
      reason: "测试",
    });
    assert.equal(result.ok, false);
    assert.equal(result.uiMessage.key, "serviceErrors:secondDraftSafeRewriteChapterLocked");
  } finally {
    await cleanupNovel(novelId);
  }
});
