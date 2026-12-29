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
  trimChapterHeadSnippet,
  trimChapterTailSnippet,
} = require("../dist/services/novel/editing/index.js");
const { computeProseHash } = require("../dist/services/novel/context/index.js");
const { NovelCoreService } = require("../dist/services/novel/NovelCoreService.js");
const { readDirectorBookHistory } = require("../dist/app/director/workspace/bookHistory.js");
const { previewRestoreFromSnapshot } = require("../dist/services/novel/snapshot/novelSnapshotRestoreService.js");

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
    for (const receipt of afterApplySession.undoableReceipts) {
      assert.equal("beforeContent" in (receipt.entries[0] ?? {}), false, "session list must not ship full beforeContent");
      assert.equal("afterContent" in (receipt.entries[0] ?? {}), false, "session list must not ship full afterContent");
      assert.ok(receipt.chapterCount >= 1);
      assert.ok(Array.isArray(receipt.affectedChapterOrders));
    }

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

test("Batch 4: second-draft session/apply snapshots stay out of version history and restore", async () => {
  const novelId = "d7-batch4-snapshot-isolation";
  await cleanupNovel(novelId);
  await prisma.novel.create({ data: { id: novelId, title: "会话快照隔离" } });
  await prisma.chapter.create({
    data: {
      id: `${novelId}-c1`,
      novelId,
      order: 1,
      title: "第1章",
      content: "林舟心里涌起一阵难以言喻的难过，他盯着桌上的旧信沉默了许久。",
      authorProvenance: "ai_generated",
    },
  });
  await prisma.novelSnapshot.create({
    data: {
      novelId,
      triggerType: "manual",
      label: "作者可见存档",
      snapshotData: JSON.stringify({ chapters: [{ id: `${novelId}-c1`, order: 1, title: "第1章", content: "可见存档正文" }] }),
    },
  });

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
    const plan = await generateSecondDraftPlan({
      novelId,
      fromChapterOrder: 1,
      toChapterOrder: 1,
      passes: ["continuity"],
    });
    const applied = await applySecondDraftProposals({
      novelId,
      proposals: plan.proposals,
    });
    assert.equal(applied.appliedIds.length, 1);

    const sessionRow = await prisma.novelSnapshot.findFirst({
      where: { novelId, triggerType: "second_draft_session" },
    });
    const applyRow = await prisma.novelSnapshot.findFirst({
      where: { novelId, triggerType: "second_draft_apply" },
    });
    assert.ok(sessionRow, "pending session snapshot must still be stored internally");
    assert.ok(applyRow, "apply undo snapshot must still be stored internally");

    const core = new NovelCoreService();
    const listed = await core.listNovelSnapshots(novelId);
    assert.equal(listed.some((item) => item.triggerType === "second_draft_session"), false);
    assert.equal(listed.some((item) => item.triggerType === "second_draft_apply"), false);
    assert.ok(listed.some((item) => item.label === "作者可见存档"));

    const chapterListed = await core.listChapterSnapshots(novelId, `${novelId}-c1`);
    assert.equal(chapterListed.some((item) => item.triggerType === "second_draft_session"), false);
    assert.equal(chapterListed.some((item) => item.triggerType === "second_draft_apply"), false);
    assert.equal(chapterListed.some((item) => item.id === sessionRow.id || item.id === applyRow.id), false);

    const history = await readDirectorBookHistory(novelId);
    // Director history normalizes unknown trigger types to `manual`, so assert by snapshot id.
    assert.equal(history.snapshots.some((item) => item.id === sessionRow.id), false);
    assert.equal(history.snapshots.some((item) => item.id === applyRow.id), false);
    assert.equal(history.historyLayers.snapshotCount, listed.length);

    await assert.rejects(
      () => core.getChapterSnapshot(novelId, `${novelId}-c1`, sessionRow.id),
      (error) => error?.statusCode === 404,
    );
    await assert.rejects(
      () => core.getChapterSnapshot(novelId, `${novelId}-c1`, applyRow.id),
      (error) => error?.statusCode === 404,
    );
    await assert.rejects(
      () => previewRestoreFromSnapshot(novelId, sessionRow.id),
      (error) => error?.statusCode === 404 || /未找到目标版本快照/.test(String(error?.message ?? error)),
    );
    await assert.rejects(
      () => previewRestoreFromSnapshot(novelId, applyRow.id),
      (error) => error?.statusCode === 404 || /未找到目标版本快照/.test(String(error?.message ?? error)),
    );
    const chapterBeforeRestore = (await prisma.chapter.findUnique({ where: { id: `${novelId}-c1` } })).content;
    await assert.rejects(
      () => core.restoreFromSnapshot(novelId, sessionRow.id),
      (error) => error?.statusCode === 404,
    );
    await assert.rejects(
      () => core.restoreFromSnapshot(novelId, applyRow.id),
      (error) => error?.statusCode === 404,
    );
    assert.equal((await prisma.chapter.findUnique({ where: { id: `${novelId}-c1` } })).content, chapterBeforeRestore);
  } finally {
    promptRunner.setPromptRunnerStructuredInvokerForTests(undefined);
    await cleanupNovel(novelId);
  }
});

test("Batch 4 #647: neighbor snippets use previous tail and next head; concurrent edit rejects rebound baseline", async () => {
  assert.equal(trimChapterTailSnippet("ABCDEFGHIJ", 4), "GHIJ");
  assert.equal(trimChapterHeadSnippet("ABCDEFGHIJ", 4), "ABCD");

  const novelId = "d7-batch4-ai-neighbor-baseline";
  await cleanupNovel(novelId);
  await prisma.novel.create({ data: { id: novelId, title: "衔接与基线" } });
  const prevTailMarker = "上一章结尾标记XYZ";
  const nextHeadMarker = "下一章开头标记ABC";
  const nextTailMarker = "下一章结尾不应出现";
  await prisma.chapter.create({
    data: {
      id: `${novelId}-c1`,
      novelId,
      order: 1,
      title: "第1章",
      content: `${"前文填充。".repeat(200)}${prevTailMarker}`,
      authorProvenance: "ai_generated",
    },
  });
  const ch2 = await prisma.chapter.create({
    data: {
      id: `${novelId}-c2`,
      novelId,
      order: 2,
      title: "第2章",
      content: "第2章原始正文：雨夜里林舟独自守在邮局门外。",
      authorProvenance: "ai_generated",
    },
  });
  await prisma.chapter.create({
    data: {
      id: `${novelId}-c3`,
      novelId,
      order: 3,
      title: "第3章",
      content: `${nextHeadMarker}${"后文填充。".repeat(200)}${nextTailMarker}`,
      authorProvenance: "ai_generated",
    },
  });

  let capturedMessages = null;
  promptRunner.setPromptRunnerStructuredInvokerForTests(async (input) => {
    capturedMessages = input.messages;
    return {
      data: {
        rewrittenContent: "第2章重写正文：雨停后林舟推开邮局木门。",
        summary: "理顺衔接",
      },
      tokenUsage: null,
      repairUsed: false,
      repairAttempts: 0,
      diagnostics: {},
    };
  });

  try {
    const generated = await generateAiSafeChapterRewrite({
      novelId,
      chapterId: ch2.id,
      reason: "核对相邻章衔接",
    });
    assert.equal(generated.ok, true);
    const rendered = (Array.isArray(capturedMessages) ? capturedMessages : [])
      .map((message) => (typeof message?.content === "string" ? message.content : JSON.stringify(message?.content ?? "")))
      .join("\n");
    assert.ok(rendered.includes(prevTailMarker), "previous chapter context must use the previous chapter tail");
    const nextHeadSection = rendered.split("【下一章开头")[1] ?? "";
    assert.ok(nextHeadSection.includes(nextHeadMarker), "next chapter context must use the next chapter head");
    assert.equal(nextHeadSection.includes(nextTailMarker), false, "next chapter context must not use the next chapter tail");

    promptRunner.setPromptRunnerStructuredInvokerForTests(async () => {
      await prisma.chapter.update({
        where: { id: ch2.id },
        data: { content: "作者在模型生成期间改过的正文。" },
      });
      return {
        data: {
          rewrittenContent: "不应绑定到并发新稿的候选正文。",
          summary: "并发改稿",
        },
        tokenUsage: null,
        repairUsed: false,
        repairAttempts: 0,
        diagnostics: {},
      };
    });
    const stale = await generateAiSafeChapterRewrite({
      novelId,
      chapterId: ch2.id,
      reason: "并发生成",
    });
    assert.equal(stale.ok, false);
    assert.equal(stale.uiMessage.key, "serviceErrors:secondDraftApplyBaselineStale");
    assert.equal((await prisma.chapter.findUnique({ where: { id: ch2.id } })).content, "作者在模型生成期间改过的正文。");
  } finally {
    promptRunner.setPromptRunnerStructuredInvokerForTests(undefined);
    await cleanupNovel(novelId);
  }
});

test("Batch 4: apply marks excludeProposalIds skipped even when those items are omitted from proposals", async () => {
  const novelId = "d7-batch4-apply-exclude-omitted";
  await cleanupNovel(novelId);
  await prisma.novel.create({ data: { id: novelId, title: "排除项随应用收口" } });
  await prisma.chapter.create({
    data: {
      id: `${novelId}-c1`,
      novelId,
      order: 1,
      title: "第1章",
      content: "林舟心里涌起一阵难以言喻的难过，他盯着桌上的旧信沉默了许久。",
      authorProvenance: "ai_generated",
    },
  });
  await prisma.chapter.create({
    data: {
      id: `${novelId}-c2`,
      novelId,
      order: 2,
      title: "第2章",
      content: "雨夜里她推开旧邮局木门，把十年前的旧信放在柜台上。",
      authorProvenance: "ai_generated",
    },
  });

  promptRunner.setPromptRunnerStructuredInvokerForTests(async () => ({
    data: {
      summary: "两章各有一处可精修建议。",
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
        {
          pass: "continuity",
          priority: "p1",
          chapterOrder: 2,
          targetQuote: "雨夜里她推开旧邮局木门",
          replacementText: "雨停后她推开旧邮局木门",
          reason: "时间线更清楚",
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
    const plan = await generateSecondDraftPlan({
      novelId,
      fromChapterOrder: 1,
      toChapterOrder: 2,
      passes: ["continuity"],
    });
    assert.equal(plan.proposals.length, 2);
    const keep = plan.proposals.find((item) => item.chapterOrder === 1);
    const excluded = plan.proposals.find((item) => item.chapterOrder === 2);
    assert.ok(keep && excluded);

    const applied = await applySecondDraftProposals({
      novelId,
      proposals: [keep],
      excludeProposalIds: [excluded.proposalId],
    });
    assert.deepEqual(applied.appliedIds, [keep.proposalId]);
    assert.deepEqual(applied.skippedIds, [excluded.proposalId]);

    const session = await getSecondDraftSessionView(novelId);
    assert.ok(session.pendingSession);
    assert.equal(session.pendingSession.proposalStatuses[keep.proposalId], "accepted");
    assert.equal(session.pendingSession.proposalStatuses[excluded.proposalId], "skipped");
  } finally {
    promptRunner.setPromptRunnerStructuredInvokerForTests(undefined);
    await cleanupNovel(novelId);
  }
});
