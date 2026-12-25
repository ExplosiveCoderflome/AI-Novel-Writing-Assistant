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
} = require("../dist/services/novel/editing/index.js");

async function cleanupNovel(novelId) {
  await prisma.novelSnapshot.deleteMany({ where: { novelId } });
  await prisma.chapterSummary.deleteMany({ where: { novelId } });
  await prisma.creativeDecision.deleteMany({ where: { novelId } });
  await prisma.chapter.deleteMany({ where: { novelId } });
  await prisma.novel.deleteMany({ where: { id: novelId } });
}

test("D7 Core Second-Draft Loop (20-chapter sample): verified quotes, selective apply with exclude, stale/lock guards, and per-item + whole-batch undo", async () => {
  const novelId = "d7-second-draft-novel";
  await cleanupNovel(novelId);
  await prisma.novel.create({ data: { id: novelId, title: "二稿闭环测试书" } });

  const chapters = [];
  for (let order = 1; order <= 20; order += 1) {
    chapters.push({
      id: `${novelId}-c${order}`,
      novelId,
      order,
      title: `第${order}章`,
      content: order === 4
        ? "林舟心里涌起一阵难以言喻的难过，他盯着桌上的旧信沉默了许久。"
        : order === 8
          ? "林舟再次重复翻查同一份邮局登记簿，没有任何新线索。"
          : order === 12
            ? "这一章已被作者定稿锁定，不允许二稿自动改写。"
            : `第${order}章标准草稿正文，保持结构连贯。`,
      authorProvenance: order === 12 ? "human_locked" : "ai_generated",
    });
  }
  await prisma.chapter.createMany({ data: chapters });

  promptRunner.setPromptRunnerStructuredInvokerForTests(async () => ({
    data: {
      summary: "共识别出语言解释腔、中段重复查档与一处需排除项。",
      proposals: [
        {
          pass: "language",
          priority: "p0",
          chapterOrder: 4,
          targetQuote: "林舟心里涌起一阵难以言喻的难过",
          replacementText: "林舟把茶杯推远半寸，指节慢慢收紧",
          reason: "用具体动作替代内心解释腔",
          dependsOnChapterOrders: [],
        },
        {
          pass: "structure",
          priority: "p1",
          chapterOrder: 8,
          targetQuote: "再次重复翻查同一份邮局登记簿",
          replacementText: "直接拿着旧邮戳向老员工摊牌",
          reason: "消除中段重复调查疲劳",
          dependsOnChapterOrders: [4],
        },
        {
          pass: "continuity",
          priority: "p0",
          chapterOrder: 12,
          targetQuote: "不允许二稿自动改写",
          replacementText: "试图修改已锁定章节",
          reason: "测试锁定章节保护",
          dependsOnChapterOrders: [],
        },
        {
          // Fabricated quote that does not exist in Ch 4 -> must be dropped deterministically!
          pass: "language",
          priority: "p2",
          chapterOrder: 4,
          targetQuote: "完全不存在于原文的虚构句子",
          replacementText: "不应入选",
          reason: "测试未核验引文过滤",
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
      toChapterOrder: 20,
      passes: ["continuity", "structure", "language"],
    });

    assert.equal(plan.proposals.length, 3);
    assert.equal(plan.rejectedUnverifiedCount, 1, "fabricated quote must be dropped");

    const propCh4 = plan.proposals.find((p) => p.chapterOrder === 4);
    const propCh8 = plan.proposals.find((p) => p.chapterOrder === 8);
    const propCh12 = plan.proposals.find((p) => p.chapterOrder === 12);

    // Apply batch excluding propCh8; propCh12 must fail due to human_locked; propCh4 applies cleanly
    const applyRes = await applySecondDraftProposals({
      novelId,
      proposals: plan.proposals,
      excludeProposalIds: [propCh8.proposalId],
    });
    assert.deepEqual(applyRes.appliedIds, [propCh4.proposalId]);
    assert.deepEqual(applyRes.skippedIds, [propCh8.proposalId]);
    assert.equal(applyRes.failedItems.length, 1);
    assert.equal(applyRes.failedItems[0].chapterOrder, 12);
    assert.ok(applyRes.failedItems[0].reason.includes("锁定"));
    assert.ok(applyRes.undoReceipt);
    assert.ok(applyRes.impactedDownstreamChapterCounts[4] >= 1);

    const ch4Updated = await prisma.chapter.findUnique({ where: { id: `${novelId}-c4` } });
    assert.ok(ch4Updated.content.includes("林舟把茶杯推远半寸"));
    const ch8Untouched = await prisma.chapter.findUnique({ where: { id: `${novelId}-c8` } });
    assert.ok(ch8Untouched.content.includes("再次重复翻查同一份邮局登记簿"));

    // Undo restores Ch 4 byte-for-byte identically!
    const undoRes = await undoSecondDraftReceipt({ receipt: applyRes.undoReceipt });
    assert.deepEqual(undoRes.restoredProposalIds, [propCh4.proposalId]);
    const ch4Restored = await prisma.chapter.findUnique({ where: { id: `${novelId}-c4` } });
    assert.equal(ch4Restored.content, "林舟心里涌起一阵难以言喻的难过，他盯着桌上的旧信沉默了许久。");

    // Stale baseline protection: manual edit on Ch 8 rejects old proposal!
    await prisma.chapter.update({
      where: { id: `${novelId}-c8` },
      data: { content: "作者刚刚手动改写了第8章新正文。" },
    });
    const staleApply = await applySecondDraftProposals({
      novelId,
      proposals: [propCh8],
    });
    assert.equal(staleApply.appliedIds.length, 0);
    assert.ok(staleApply.failedItems[0].reason.includes("基线已过期"));
  } finally {
    promptRunner.setPromptRunnerStructuredInvokerForTests(undefined);
    await cleanupNovel(novelId);
  }
});

test("D7 Safe Whole-Chapter Rewrite (#647): blocks locked chapters, snapshots before replacing, and supports clean undo", async () => {
  const novelId = "d7-safe-rewrite-novel";
  await cleanupNovel(novelId);
  await prisma.novel.create({ data: { id: novelId, title: "安全整章重写测试" } });

  const originalProse = "第5章原始正文：雨夜里林舟独自守在邮局门外。";
  const rewrittenProse = "第5章全新候选正文：雨停之前，林舟推开老邮局木门，把十年前的挂号单放上柜台。";
  const ch5 = await prisma.chapter.create({
    data: { id: `${novelId}-c5`, novelId, order: 5, title: "第5章", content: originalProse, authorProvenance: "ai_generated" },
  });
  const ch6Locked = await prisma.chapter.create({
    data: { id: `${novelId}-c6`, novelId, order: 6, title: "第6章", content: "锁定正文", authorProvenance: "human_locked" },
  });

  try {
    // Locked chapter is refused immediately
    const lockedAttempt = await prepareSafeChapterRewriteCandidate({
      novelId,
      chapterId: ch6Locked.id,
      candidateContent: "尝试覆盖锁定章",
      reason: "测试锁定保护",
    });
    assert.equal(lockedAttempt.ok, false);
    assert.ok(lockedAttempt.reason.includes("锁定"));

    // Unlocked chapter produces previewable candidate without mutating DB yet
    const prep = await prepareSafeChapterRewriteCandidate({
      novelId,
      chapterId: ch5.id,
      candidateContent: rewrittenProse,
      reason: "强化主角主动选择",
    });
    assert.equal(prep.ok, true);
    const ch5BeforeConfirm = await prisma.chapter.findUnique({ where: { id: ch5.id } });
    assert.equal(ch5BeforeConfirm.content, originalProse, "preparing candidate must not write to DB");

    // Confirm apply -> replaces prose + records snapshot + supports undo
    const applied = await applySecondDraftProposals({
      novelId,
      proposals: [prep.proposal],
      label: "safe-whole-chapter-rewrite:ch5",
    });
    assert.equal(applied.appliedIds.length, 1);
    const ch5AfterConfirm = await prisma.chapter.findUnique({ where: { id: ch5.id } });
    assert.equal(ch5AfterConfirm.content, rewrittenProse);
    assert.equal(ch5AfterConfirm.authorProvenance, "human_edited", "author-confirmed rewrite must mark chapter as human_edited");
    assert.ok(ch5AfterConfirm.humanEditedAt, "author-confirmed rewrite must stamp humanEditedAt");

    // Undo whole-chapter rewrite restores exact original prose even if client tampered beforeContent
    const tamperedReceipt = {
      ...applied.undoReceipt,
      entries: applied.undoReceipt.entries.map((entry) => ({
        ...entry,
        beforeContent: "客户端篡改后的假原稿",
      })),
    };
    const undone = await undoSecondDraftReceipt({ novelId, receipt: tamperedReceipt });
    assert.equal(undone.restoredProposalIds.length, 1);
    const ch5AfterUndo = await prisma.chapter.findUnique({ where: { id: ch5.id } });
    assert.equal(ch5AfterUndo.content, originalProse, "undo must restore authoritative DB snapshot prose");
    assert.equal(ch5AfterUndo.authorProvenance, "ai_generated", "undo must restore prior authorProvenance");
    assert.equal(ch5AfterUndo.humanEditedAt, null, "undo must restore prior humanEditedAt");

    // Ambiguous duplicate targetQuote in the same chapter must be skipped instead of silently replacing first match
    const dupChapter = await prisma.chapter.create({
      data: {
        id: `${novelId}-c7`,
        novelId,
        order: 7,
        title: "第7章",
        content: "他沉默了片刻。转身之后，他沉默了片刻。",
        authorProvenance: "ai_generated",
      },
    });
    const dupPrep = await prepareSafeChapterRewriteCandidate({
      novelId,
      chapterId: dupChapter.id,
      candidateContent: "用于获取基线哈希",
      reason: "test",
    });
    assert.equal(dupPrep.ok, true);
    const dupApply = await applySecondDraftProposals({
      novelId,
      proposals: [{
        ...dupPrep.proposal,
        proposalId: "sd-prop-dup",
        isWholeChapterRewrite: false,
        targetQuote: "他沉默了片刻",
        replacementText: "他把茶杯放下",
        quoteOccurrencesCount: 2,
      }],
    });
    assert.equal(dupApply.appliedIds.length, 0);
    assert.equal(dupApply.failedItems.length, 1);
    assert.ok(dupApply.failedItems[0].reason.includes("多次"));
  } finally {
    await cleanupNovel(novelId);
  }
});

test("D7 SecondDraftService enforces 20-chapter & 120,000-char caps with localized uiMessage and handles single-then-batch undo idempotently", async () => {
  const novelId = "d7-limits-and-idempotent-undo-novel";
  await cleanupNovel(novelId);
  await prisma.novel.create({ data: { id: novelId, title: "二稿上限与幂等撤回测试书" } });

  try {
    // 1. > 20 readable chapters must throw AppError(400) with uiMessage
    await prisma.chapter.createMany({
      data: Array.from({ length: 21 }, (_, idx) => ({
        id: `${novelId}-ch-${idx + 1}`,
        novelId,
        order: idx + 1,
        title: `第${idx + 1}章`,
        content: `第${idx + 1}章正文内容。`,
        authorProvenance: "ai_generated",
      })),
    });
    await assert.rejects(
      () => generateSecondDraftPlan({ novelId, fromChapterOrder: 1, toChapterOrder: 21, passes: ["language"] }),
      (error) => {
        assert.equal(error.statusCode, 400);
        assert.equal(error.details?.uiMessage?.key, "serviceErrors:secondDraftPlanChapterLimitExceeded");
        assert.equal(error.details?.uiMessage?.params?.maxChapters, 20);
        assert.equal(error.details?.uiMessage?.params?.selectedChapters, 21);
        return true;
      },
    );

    // 2. > 120,000 total chars within <= 20 chapters must throw AppError(400) with uiMessage
    const largeProse = "雨".repeat(25_000);
    for (let order = 1; order <= 5; order += 1) {
      await prisma.chapter.update({
        where: { id: `${novelId}-ch-${order}` },
        data: { content: largeProse },
      });
    }
    await assert.rejects(
      () => generateSecondDraftPlan({ novelId, fromChapterOrder: 1, toChapterOrder: 5, passes: ["language"] }),
      (error) => {
        assert.equal(error.statusCode, 400);
        assert.equal(error.details?.uiMessage?.key, "serviceErrors:secondDraftPlanCharLimitExceeded");
        assert.equal(error.details?.uiMessage?.params?.totalChars, 125_000);
        assert.equal(error.details?.uiMessage?.params?.maxChars, 120_000);
        return true;
      },
    );

    // 3. Single undo then batch undo (client-filtered receipt AND duplicate full receipt) must NOT report false blockedItems
    const ch10Orig = "第十章原始段落甲。";
    const ch11Orig = "第十一章原始段落乙。";
    await prisma.chapter.update({ where: { id: `${novelId}-ch-10` }, data: { content: ch10Orig } });
    await prisma.chapter.update({ where: { id: `${novelId}-ch-11` }, data: { content: ch11Orig } });

    const { computeProseHash } = require("../dist/services/novel/context/index.js");
    const applied = await applySecondDraftProposals({
      novelId,
      proposals: [
        {
          proposalId: "prop-10",
          pass: "language",
          priority: "p0",
          chapterId: `${novelId}-ch-10`,
          chapterOrder: 10,
          chapterTitle: "第10章",
          sourceContentHash: computeProseHash(ch10Orig),
          isWholeChapterRewrite: false,
          targetQuote: "原始段落甲",
          replacementText: "修订段落甲",
          quoteVerified: true,
          quoteOccurrencesCount: 1,
          reason: "语言优化",
          dependsOnChapterOrders: [],
          status: "pending",
        },
        {
          proposalId: "prop-11",
          pass: "language",
          priority: "p0",
          chapterId: `${novelId}-ch-11`,
          chapterOrder: 11,
          chapterTitle: "第11章",
          sourceContentHash: computeProseHash(ch11Orig),
          isWholeChapterRewrite: false,
          targetQuote: "原始段落乙",
          replacementText: "修订段落乙",
          quoteVerified: true,
          quoteOccurrencesCount: 1,
          reason: "语言优化",
          dependsOnChapterOrders: [],
          status: "pending",
        },
      ],
    });
    assert.deepEqual(applied.appliedIds, ["prop-10", "prop-11"]);

    // Undo prop-10 individually
    const singleUndo = await undoSecondDraftReceipt({
      novelId,
      receipt: applied.undoReceipt,
      proposalId: "prop-10",
    });
    assert.deepEqual(singleUndo.restoredProposalIds, ["prop-10"]);
    assert.deepEqual(singleUndo.blockedItems, []);
    assert.equal((await prisma.chapter.findUnique({ where: { id: `${novelId}-ch-10` } })).content, ch10Orig);

    // Client removes prop-10 from receipt.entries and clicks "Undo All"
    const clientFilteredReceipt = {
      ...applied.undoReceipt,
      entries: applied.undoReceipt.entries.filter((e) => e.proposalId !== "prop-10"),
    };
    const batchUndo = await undoSecondDraftReceipt({
      novelId,
      receipt: clientFilteredReceipt,
    });
    assert.deepEqual(batchUndo.restoredProposalIds, ["prop-11"]);
    assert.deepEqual(batchUndo.blockedItems, [], "already-undone prop-10 must NOT be reported as blockedItems");
    assert.equal((await prisma.chapter.findUnique({ where: { id: `${novelId}-ch-11` } })).content, ch11Orig);

    // Duplicate submission of original full receipt must also be an idempotent no-op with zero blockedItems
    const duplicateUndo = await undoSecondDraftReceipt({
      novelId,
      receipt: applied.undoReceipt,
    });
    assert.deepEqual(duplicateUndo.restoredProposalIds, []);
    assert.deepEqual(duplicateUndo.blockedItems, [], "duplicate receipt submit must not emit false blockedItems");
  } finally {
    await cleanupNovel(novelId);
  }
});
