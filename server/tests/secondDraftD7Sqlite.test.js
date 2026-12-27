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
  setSecondDraftImpactAnalyzerForTests,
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

test("D7 SecondDraftPlan scopes stage-scoped red lines by selected chapter range (single, single-stage, cross-stage)", async () => {
  const novelId = "d7-stage-redlines-novel";
  await prisma.storyMacroPlan.deleteMany({ where: { novelId } });
  await prisma.bookContract.deleteMany({ where: { novelId } });
  await cleanupNovel(novelId);

  const stage1Text = "开篇阶段严禁主角离开旧码头";
  const stage2Text = "中段阶段严禁揭露档案篡改主谋";
  const stage3Text = "终局阶段严禁借助外力强行洗白";

  await prisma.novel.create({
    data: { id: novelId, title: "二稿阶段红线测试书", estimatedChapterCount: 30 },
  });
  await prisma.bookContract.create({
    data: {
      novelId,
      readingPromise: "克制写实",
      coreSellingPoint: "旧案追查",
      protagonistFantasy: "理性翻案",
      chapter3Payoff: "旧单据",
      chapter10Payoff: "离开码头",
      chapter30Payoff: "庭审对质",
      escalationLadder: "线索 -> 追查 -> 对质",
      relationshipMainline: "互信",
      absoluteRedLinesJson: JSON.stringify([
        { text: "全书红线：绝不降智", scope: "whole_book" },
        { text: stage1Text, scope: { stageId: "stage_1" } },
        { text: stage2Text, scope: { stageId: "stage_2" } },
        { text: stage3Text, scope: { stageId: "stage_3" } },
      ]),
    },
  });
  await prisma.storyMacroPlan.create({
    data: {
      novelId,
      storyInput: "三阶段测试",
      constraintEngineJson: JSON.stringify({
        roadmap: {
          stageScopeMode: "expanding",
          stages: [
            { stageId: "stage_1", name: "阶段一", stageScope: "码头", changeFocus: "a", triggerAndDecision: "b", costAndConsequence: "c", exitEvidence: "d" },
            { stageId: "stage_2", name: "阶段二", stageScope: "省城", changeFocus: "a", triggerAndDecision: "b", costAndConsequence: "c", exitEvidence: "d" },
            { stageId: "stage_3", name: "阶段三", stageScope: "法庭", changeFocus: "a", triggerAndDecision: "b", costAndConsequence: "c", exitEvidence: "d" },
          ],
        },
      }),
    },
  });
  await prisma.chapter.createMany({
    data: [3, 6, 12, 13].map((order) => ({
      id: `${novelId}-c${order}`,
      novelId,
      order,
      title: `第${order}章`,
      content: `第${order}章正文内容。`,
      authorProvenance: "ai_generated",
    })),
  });

  const capturedPrompts = [];
  promptRunner.setPromptRunnerStructuredInvokerForTests(async ({ messages }) => {
    capturedPrompts.push(messages.map((m) => String(m.content)).join("\n"));
    return {
      data: { summary: "ok", proposals: [] },
      tokenUsage: null,
      repairUsed: false,
      repairAttempts: 0,
      diagnostics: {},
    };
  });

  try {
    // Single chapter in stage_1
    await generateSecondDraftPlan({ novelId, fromChapterOrder: 3, toChapterOrder: 3, passes: ["language"] });
    const promptCh3 = capturedPrompts[capturedPrompts.length - 1];
    assert.ok(promptCh3.includes("全书红线：绝不降智"));
    assert.ok(promptCh3.includes(stage1Text));
    assert.ok(!promptCh3.includes(stage2Text));
    assert.ok(!promptCh3.includes(stage3Text));

    // Multi-chapter range within stage_2 (12..13)
    await generateSecondDraftPlan({ novelId, fromChapterOrder: 12, toChapterOrder: 13, passes: ["language"] });
    const promptStage2 = capturedPrompts[capturedPrompts.length - 1];
    assert.ok(promptStage2.includes(stage2Text));
    assert.ok(!promptStage2.includes(stage1Text));
    assert.ok(!promptStage2.includes(stage3Text));

    // Cross-stage range spanning stage_1 & stage_2 (6..12)
    await generateSecondDraftPlan({ novelId, fromChapterOrder: 6, toChapterOrder: 12, passes: ["language"] });
    const promptCross = capturedPrompts[capturedPrompts.length - 1];
    assert.ok(promptCross.includes(`[stage:stage_1] ${stage1Text}`));
    assert.ok(promptCross.includes(`[stage:stage_2] ${stage2Text}`));
    assert.ok(!promptCross.includes(stage3Text));
  } finally {
    promptRunner.setPromptRunnerStructuredInvokerForTests(undefined);
    await prisma.storyMacroPlan.deleteMany({ where: { novelId } });
    await prisma.bookContract.deleteMany({ where: { novelId } });
    await cleanupNovel(novelId);
  }
});

test("Batch 0A D7: concurrent author-v2 save + human_locked rejects stale candidate and protects author draft", async () => {
  const novelId = "d7-concurrent-lock-novel";
  await cleanupNovel(novelId);
  await prisma.novel.create({ data: { id: novelId, title: "并发锁保护测试书" } });
  const { computeProseHash } = require("../dist/services/novel/context/index.js");

  const v1 = "第一版草稿：林舟在雨夜打开了旧信封。";
  const authorV2 = "作者手改定稿 author-v2：林舟没有拆信，直接把信封锁进了铁盒。";
  const ch = await prisma.chapter.create({
    data: { id: `${novelId}-c1`, novelId, order: 1, title: "第1章", content: v1, authorProvenance: "ai_generated" },
  });

  const proposal = {
    proposalId: "prop-stale-v1",
    pass: "language",
    priority: "p0",
    chapterId: ch.id,
    chapterOrder: 1,
    chapterTitle: "第1章",
    sourceContentHash: computeProseHash(v1),
    isWholeChapterRewrite: false,
    targetQuote: "林舟在雨夜打开了旧信封",
    replacementText: "旧候选试图写入的文本",
    quoteVerified: true,
    quoteOccurrencesCount: 1,
    reason: "测试并发锁保护",
    dependsOnChapterOrders: [],
    status: "pending",
  };

  try {
    // (a) Author saves author-v2 and locks before apply starts
    await prisma.chapter.update({
      where: { id: ch.id },
      data: { content: authorV2, authorProvenance: "human_locked", humanEditedAt: new Date() },
    });

    const lockedRes = await applySecondDraftProposals({ novelId, proposals: [proposal] });
    assert.deepEqual(lockedRes.appliedIds, []);
    assert.equal(lockedRes.undoReceipt, null);
    assert.equal(lockedRes.failedItems.length, 1);
    assert.equal(lockedRes.failedItems[0].uiMessage?.key, "serviceErrors:secondDraftApplyChapterLocked");
    assert.equal(await prisma.novelSnapshot.count({ where: { novelId } }), 0);
    const chAfterLocked = await prisma.chapter.findUniqueOrThrow({ where: { id: ch.id } });
    assert.equal(chAfterLocked.content, authorV2);
    assert.equal(chAfterLocked.authorProvenance, "human_locked");

    // (b) Reset chapter to unlocked v1 and simulate in-transaction TOCTOU right before updateMany
    await prisma.chapter.update({
      where: { id: ch.id },
      data: { content: v1, authorProvenance: "ai_generated", humanEditedAt: null },
    });

    let sawConditionalWhere = false;
    const origTransaction = prisma.$transaction.bind(prisma);
    prisma.$transaction = async (fn, options) => origTransaction(async (tx) => {
      const origUpdateMany = tx.chapter.updateMany.bind(tx.chapter);
      tx.chapter.updateMany = async (args) => {
        if (
          args?.where?.id === ch.id
          && args?.where?.novelId === novelId
          && args?.where?.updatedAt instanceof Date
          && args?.where?.authorProvenance?.not === "human_locked"
        ) {
          sawConditionalWhere = true;
          // Simulate another writer saving author-v2 + human_locked right before our conditional UPDATE
          return { count: 0 };
        }
        return origUpdateMany(args);
      };
      return fn(tx);
    }, options);

    let raceRes;
    try {
      raceRes = await applySecondDraftProposals({ novelId, proposals: [proposal] });
    } finally {
      prisma.$transaction = origTransaction;
    }

    assert.equal(sawConditionalWhere, true, "updateMany must fence id, novelId, updatedAt, and authorProvenance != human_locked");
    assert.deepEqual(raceRes.appliedIds, []);
    assert.equal(raceRes.undoReceipt, null);
    assert.equal(raceRes.failedItems.length, 1);
    assert.equal(raceRes.failedItems[0].uiMessage?.key, "serviceErrors:secondDraftApplyConcurrentConflict");
    assert.equal(raceRes.failedItems[0].uiMessage?.params?.chapterOrder, 1);
    assert.equal(await prisma.novelSnapshot.count({ where: { novelId } }), 0, "rolled-back conflict must not leave snapshot");
    const chAfterRace = await prisma.chapter.findUniqueOrThrow({ where: { id: ch.id } });
    assert.equal(chAfterRace.content, v1);
    assert.equal(chAfterRace.authorProvenance, "ai_generated");
  } finally {
    await cleanupNovel(novelId);
  }
});

test("Batch 0A D7: injected impact analysis failure still returns valid undoReceipt that restores prose", async () => {
  const novelId = "d7-impact-throw-novel";
  await cleanupNovel(novelId);
  await prisma.novel.create({ data: { id: novelId, title: "影响分析异常测试书" } });
  const { computeProseHash } = require("../dist/services/novel/context/index.js");

  const origContent = "原始正文甲：他推开窗看见雪落满了院子。";
  const ch = await prisma.chapter.create({
    data: { id: `${novelId}-c1`, novelId, order: 1, title: "第1章", content: origContent, authorProvenance: "ai_generated" },
  });

  setSecondDraftImpactAnalyzerForTests(async () => {
    throw new Error("simulated impact analysis boom");
  });

  try {
    const applied = await applySecondDraftProposals({
      novelId,
      proposals: [{
        proposalId: "prop-impact-1",
        pass: "language",
        priority: "p0",
        chapterId: ch.id,
        chapterOrder: 1,
        chapterTitle: "第1章",
        sourceContentHash: computeProseHash(origContent),
        isWholeChapterRewrite: false,
        targetQuote: "他推开窗看见雪落满了院子",
        replacementText: "他推开木窗，院里已铺满一层薄雪",
        quoteVerified: true,
        quoteOccurrencesCount: 1,
        reason: "语言收紧",
        dependsOnChapterOrders: [],
        status: "pending",
      }],
    });

    assert.deepEqual(applied.appliedIds, ["prop-impact-1"]);
    assert.ok(applied.undoReceipt, "undoReceipt must be returned even when impact analysis throws");
    assert.ok(applied.undoReceipt.snapshotId);
    assert.equal(applied.undoReceipt.entries.length, 1);
    assert.equal(applied.impactAnalysisDegraded, true);
    assert.equal(applied.warnings?.[0]?.uiMessage?.key, "serviceErrors:secondDraftApplyImpactAnalysisDegraded");

    const undoRes = await undoSecondDraftReceipt({ novelId, receipt: applied.undoReceipt });
    assert.deepEqual(undoRes.restoredProposalIds, ["prop-impact-1"]);
    assert.deepEqual(undoRes.blockedItems, []);
    const restored = await prisma.chapter.findUniqueOrThrow({ where: { id: ch.id } });
    assert.equal(restored.content, origContent);
  } finally {
    setSecondDraftImpactAnalyzerForTests(undefined);
    await cleanupNovel(novelId);
  }
});

test("Batch 0A D7: same-chapter batch apply (P1 + P2) allows undoing non-last item P1 independently and blocks overlapping dependency", async () => {
  const novelId = "d7-same-chapter-partial-undo";
  await cleanupNovel(novelId);
  await prisma.novel.create({ data: { id: novelId, title: "同章部分撤回测试书" } });
  const { computeProseHash } = require("../dist/services/novel/context/index.js");

  const orig = "甲句原文本在此。中间过渡文字保持不动。乙句原文本在此。";
  const ch = await prisma.chapter.create({
    data: { id: `${novelId}-c1`, novelId, order: 1, title: "第1章", content: orig, authorProvenance: "ai_generated" },
  });

  try {
    const applied = await applySecondDraftProposals({
      novelId,
      proposals: [
        {
          proposalId: "p1",
          pass: "language",
          priority: "p0",
          chapterId: ch.id,
          chapterOrder: 1,
          chapterTitle: "第1章",
          sourceContentHash: computeProseHash(orig),
          isWholeChapterRewrite: false,
          targetQuote: "甲句原文本在此",
          replacementText: "甲句修订文本在此",
          quoteVerified: true,
          quoteOccurrencesCount: 1,
          reason: "修订甲句",
          dependsOnChapterOrders: [],
          status: "pending",
        },
        {
          proposalId: "p2",
          pass: "language",
          priority: "p1",
          chapterId: ch.id,
          chapterOrder: 1,
          chapterTitle: "第1章",
          sourceContentHash: computeProseHash(orig),
          isWholeChapterRewrite: false,
          targetQuote: "乙句原文本在此",
          replacementText: "乙句修订文本在此",
          quoteVerified: true,
          quoteOccurrencesCount: 1,
          reason: "修订乙句",
          dependsOnChapterOrders: [],
          status: "pending",
        },
      ],
    });
    assert.deepEqual(applied.appliedIds, ["p1", "p2"]);

    // Undo non-last item P1 alone -> P1 reverted, P2 stays applied, provenance stays human_edited
    const undoP1 = await undoSecondDraftReceipt({ novelId, receipt: applied.undoReceipt, proposalId: "p1" });
    assert.deepEqual(undoP1.restoredProposalIds, ["p1"]);
    assert.deepEqual(undoP1.blockedItems, []);
    const afterUndoP1 = await prisma.chapter.findUniqueOrThrow({ where: { id: ch.id } });
    assert.equal(afterUndoP1.content, "甲句原文本在此。中间过渡文字保持不动。乙句修订文本在此。");
    assert.equal(afterUndoP1.authorProvenance, "human_edited");

    // Undo remaining item P2 alone -> restores exact original prose, authorProvenance, and humanEditedAt
    const undoP2 = await undoSecondDraftReceipt({ novelId, receipt: applied.undoReceipt, proposalId: "p2" });
    assert.deepEqual(undoP2.restoredProposalIds, ["p2"]);
    assert.deepEqual(undoP2.blockedItems, []);
    const afterUndoP2 = await prisma.chapter.findUniqueOrThrow({ where: { id: ch.id } });
    assert.equal(afterUndoP2.content, orig);
    assert.equal(afterUndoP2.authorProvenance, "ai_generated");
    assert.equal(afterUndoP2.humanEditedAt, null);

    // Overlapping edits: P2 modifies text introduced by P1 -> single undo of P1 is blocked cleanly; batch undo succeeds
    const overlapApplied = await applySecondDraftProposals({
      novelId,
      proposals: [
        {
          proposalId: "ov-1",
          pass: "language",
          priority: "p0",
          chapterId: ch.id,
          chapterOrder: 1,
          chapterTitle: "第1章",
          sourceContentHash: computeProseHash(orig),
          isWholeChapterRewrite: false,
          targetQuote: "甲句原文本在此",
          replacementText: "过渡新词乙",
          quoteVerified: true,
          quoteOccurrencesCount: 1,
          reason: "第一步修改",
          dependsOnChapterOrders: [],
          status: "pending",
        },
        {
          proposalId: "ov-2",
          pass: "language",
          priority: "p1",
          chapterId: ch.id,
          chapterOrder: 1,
          chapterTitle: "第1章",
          sourceContentHash: computeProseHash(orig),
          isWholeChapterRewrite: false,
          targetQuote: "过渡新词乙",
          replacementText: "最终融合句",
          quoteVerified: true,
          quoteOccurrencesCount: 1,
          reason: "依赖第一步的修改",
          dependsOnChapterOrders: [],
          status: "pending",
        },
      ],
    });
    assert.deepEqual(overlapApplied.appliedIds, ["ov-1", "ov-2"]);

    const blockedOverlap = await undoSecondDraftReceipt({
      novelId,
      receipt: overlapApplied.undoReceipt,
      proposalId: "ov-1",
    });
    assert.deepEqual(blockedOverlap.restoredProposalIds, []);
    assert.equal(blockedOverlap.blockedItems[0]?.uiMessage?.key, "serviceErrors:secondDraftUndoOverlapDependency");
    assert.equal(
      (await prisma.chapter.findUniqueOrThrow({ where: { id: ch.id } })).content,
      "最终融合句。中间过渡文字保持不动。乙句原文本在此。",
    );

    const batchOverlapUndo = await undoSecondDraftReceipt({
      novelId,
      receipt: overlapApplied.undoReceipt,
    });
    assert.deepEqual(batchOverlapUndo.restoredProposalIds.sort(), ["ov-1", "ov-2"]);
    assert.deepEqual(batchOverlapUndo.blockedItems, []);
    assert.equal((await prisma.chapter.findUniqueOrThrow({ where: { id: ch.id } })).content, orig);
  } finally {
    await cleanupNovel(novelId);
  }
});

test("Batch 0A D7: structured bilingual uiMessage keys on safe-rewrite, apply, and undo refusals", async () => {
  const novelId = "d7-uimessage-refusals-novel";
  await cleanupNovel(novelId);
  await prisma.novel.create({ data: { id: novelId, title: "二稿双语错误测试书" } });
  const { computeProseHash } = require("../dist/services/novel/context/index.js");

  const chLocked = await prisma.chapter.create({
    data: { id: `${novelId}-locked`, novelId, order: 1, title: "锁定章", content: "已锁定原文", authorProvenance: "human_locked" },
  });
  const chEmpty = await prisma.chapter.create({
    data: { id: `${novelId}-empty`, novelId, order: 2, title: "空章", content: "   ", authorProvenance: "ai_generated" },
  });
  const chNormal = await prisma.chapter.create({
    data: { id: `${novelId}-normal`, novelId, order: 3, title: "正常章", content: "重复句。重复句。", authorProvenance: "ai_generated" },
  });

  try {
    const missingRewrite = await prepareSafeChapterRewriteCandidate({ novelId, chapterId: "non-existent", candidateContent: "x", reason: "r" });
    assert.equal(missingRewrite.ok, false);
    assert.equal(missingRewrite.uiMessage?.key, "serviceErrors:secondDraftChapterNotFound");

    const lockedRewrite = await prepareSafeChapterRewriteCandidate({ novelId, chapterId: chLocked.id, candidateContent: "x", reason: "r" });
    assert.equal(lockedRewrite.ok, false);
    assert.equal(lockedRewrite.uiMessage?.key, "serviceErrors:secondDraftSafeRewriteChapterLocked");

    const emptyRewrite = await prepareSafeChapterRewriteCandidate({ novelId, chapterId: chEmpty.id, candidateContent: "x", reason: "r" });
    assert.equal(emptyRewrite.ok, false);
    assert.equal(emptyRewrite.uiMessage?.key, "serviceErrors:secondDraftSafeRewriteEmptyProse");

    const emptyCand = await prepareSafeChapterRewriteCandidate({ novelId, chapterId: chNormal.id, candidateContent: "   ", reason: "r" });
    assert.equal(emptyCand.ok, false);
    assert.equal(emptyCand.uiMessage?.key, "serviceErrors:secondDraftSafeRewriteCandidateEmpty");

    const normalHash = computeProseHash(chNormal.content);
    const applyRefusals = await applySecondDraftProposals({
      novelId,
      proposals: [
        {
          proposalId: "r-stale", pass: "language", priority: "p0", chapterId: chNormal.id, chapterOrder: 3,
          chapterTitle: "正常章", sourceContentHash: "wronghash", isWholeChapterRewrite: false,
          targetQuote: "不存在", replacementText: "新", quoteVerified: true, quoteOccurrencesCount: 1,
          reason: "r", dependsOnChapterOrders: [], status: "pending",
        },
        {
          proposalId: "r-missing-q", pass: "language", priority: "p0", chapterId: chNormal.id, chapterOrder: 3,
          chapterTitle: "正常章", sourceContentHash: normalHash, isWholeChapterRewrite: false,
          targetQuote: "不存在", replacementText: "新", quoteVerified: true, quoteOccurrencesCount: 1,
          reason: "r", dependsOnChapterOrders: [], status: "pending",
        },
        {
          proposalId: "r-ambig", pass: "language", priority: "p0", chapterId: chNormal.id, chapterOrder: 3,
          chapterTitle: "正常章", sourceContentHash: normalHash, isWholeChapterRewrite: false,
          targetQuote: "重复句", replacementText: "新", quoteVerified: true, quoteOccurrencesCount: 2,
          reason: "r", dependsOnChapterOrders: [], status: "pending",
        },
      ],
    });
    assert.equal(applyRefusals.failedItems.find((i) => i.proposalId === "r-stale")?.uiMessage?.key, "serviceErrors:secondDraftApplyBaselineStale");
    assert.equal(applyRefusals.failedItems.find((i) => i.proposalId === "r-missing-q")?.uiMessage?.key, "serviceErrors:secondDraftApplyQuoteNotFound");
    assert.equal(applyRefusals.failedItems.find((i) => i.proposalId === "r-ambig")?.uiMessage?.key, "serviceErrors:secondDraftApplyQuoteAmbiguous");

    const mismatchUndo = await undoSecondDraftReceipt({
      novelId,
      receipt: {
        receiptId: "rcpt-other",
        novelId: "other-novel",
        snapshotId: "snap-other",
        appliedAt: new Date().toISOString(),
        entries: [{
          proposalId: "x", chapterId: chNormal.id, chapterOrder: 3,
          beforeContent: "a", afterContent: "b", beforeContentHash: "ha", afterContentHash: "hb",
        }],
      },
    });
    assert.equal(mismatchUndo.blockedItems[0]?.uiMessage?.key, "serviceErrors:secondDraftUndoNovelMismatch");

    const planEmpty = await generateSecondDraftPlan({ novelId, fromChapterOrder: 2, toChapterOrder: 2, passes: ["language"] });
    assert.equal(planEmpty.summaryUiMessage?.key, "serviceErrors:secondDraftPlanNoReadableChaptersOrPasses");
  } finally {
    await cleanupNovel(novelId);
  }
});

test("Batch 0A D7 undo: blocks locked/modified chapters and rolls back transaction + snapshot on conditional updateMany count=0 race", async () => {
  const novelId = "d7-undo-concurrent-guard-novel";
  await cleanupNovel(novelId);
  await prisma.novel.create({ data: { id: novelId, title: "撤回并发与锁定保护测试书" } });
  const { computeProseHash } = require("../dist/services/novel/context/index.js");

  const ch1Orig = "第一章原始句：雨夜里灯火昏黄。";
  const ch2Orig = "第二章原始句：窗外的风声停了下来。";
  const ch1 = await prisma.chapter.create({
    data: { id: `${novelId}-c1`, novelId, order: 1, title: "第1章", content: ch1Orig, authorProvenance: "ai_generated" },
  });
  const ch2 = await prisma.chapter.create({
    data: { id: `${novelId}-c2`, novelId, order: 2, title: "第2章", content: ch2Orig, authorProvenance: "ai_generated" },
  });

  try {
    const applied = await applySecondDraftProposals({
      novelId,
      proposals: [
        {
          proposalId: "p1",
          pass: "language",
          priority: "p0",
          chapterId: ch1.id,
          chapterOrder: 1,
          chapterTitle: "第1章",
          sourceContentHash: computeProseHash(ch1Orig),
          isWholeChapterRewrite: false,
          targetQuote: "雨夜里灯火昏黄",
          replacementText: "雨夜里檐灯发暗",
          quoteVerified: true,
          quoteOccurrencesCount: 1,
          reason: "语言收紧",
          dependsOnChapterOrders: [],
          status: "pending",
        },
        {
          proposalId: "p2",
          pass: "language",
          priority: "p0",
          chapterId: ch2.id,
          chapterOrder: 2,
          chapterTitle: "第2章",
          sourceContentHash: computeProseHash(ch2Orig),
          isWholeChapterRewrite: false,
          targetQuote: "窗外的风声停了下来",
          replacementText: "窗外骤然安静下来",
          quoteVerified: true,
          quoteOccurrencesCount: 1,
          reason: "节奏收紧",
          dependsOnChapterOrders: [],
          status: "pending",
        },
      ],
    });
    assert.deepEqual(applied.appliedIds, ["p1", "p2"]);
    assert.ok(applied.undoReceipt);

    const ch1Applied = (await prisma.chapter.findUniqueOrThrow({ where: { id: ch1.id } })).content;
    const ch2Applied = (await prisma.chapter.findUniqueOrThrow({ where: { id: ch2.id } })).content;
    const snapshotBeforeUndo = (await prisma.novelSnapshot.findUniqueOrThrow({
      where: { id: applied.undoReceipt.snapshotId },
    })).snapshotData;

    // (a) Pre-check human_locked blocks undo and leaves snapshot untouched
    await prisma.chapter.update({
      where: { id: ch1.id },
      data: { authorProvenance: "human_locked" },
    });
    const lockedUndo = await undoSecondDraftReceipt({
      novelId,
      receipt: applied.undoReceipt,
      proposalId: "p1",
    });
    assert.deepEqual(lockedUndo.restoredProposalIds, []);
    assert.equal(lockedUndo.blockedItems.length, 1);
    assert.equal(lockedUndo.blockedItems[0].proposalId, "p1");
    assert.equal(lockedUndo.blockedItems[0].uiMessage?.key, "serviceErrors:secondDraftUndoChapterLocked");
    const ch1AfterLockedUndo = await prisma.chapter.findUniqueOrThrow({ where: { id: ch1.id } });
    assert.equal(ch1AfterLockedUndo.content, ch1Applied);
    assert.equal(ch1AfterLockedUndo.authorProvenance, "human_locked");
    assert.equal(
      (await prisma.novelSnapshot.findUniqueOrThrow({ where: { id: applied.undoReceipt.snapshotId } })).snapshotData,
      snapshotBeforeUndo,
    );

    // Unlock back to human_edited
    await prisma.chapter.update({
      where: { id: ch1.id },
      data: { authorProvenance: "human_edited" },
    });

    // (b) Pre-check modified prose blocks undo with differing currentHash/expectedHash and leaves snapshot untouched
    const manualEdit = "第一章作者后续手改稿：他合上了旧账本。";
    await prisma.chapter.update({
      where: { id: ch1.id },
      data: { content: manualEdit },
    });
    const modifiedUndo = await undoSecondDraftReceipt({
      novelId,
      receipt: applied.undoReceipt,
      proposalId: "p1",
    });
    assert.deepEqual(modifiedUndo.restoredProposalIds, []);
    assert.equal(modifiedUndo.blockedItems.length, 1);
    assert.equal(modifiedUndo.blockedItems[0].proposalId, "p1");
    assert.equal(modifiedUndo.blockedItems[0].uiMessage?.key, "serviceErrors:secondDraftUndoChapterModified");
    const modParams = modifiedUndo.blockedItems[0].uiMessage?.params;
    assert.ok(modParams?.currentHash && modParams?.expectedHash);
    assert.notEqual(modParams.currentHash, modParams.expectedHash);
    assert.equal((await prisma.chapter.findUniqueOrThrow({ where: { id: ch1.id } })).content, manualEdit);
    assert.equal(
      (await prisma.novelSnapshot.findUniqueOrThrow({ where: { id: applied.undoReceipt.snapshotId } })).snapshotData,
      snapshotBeforeUndo,
    );

    // Restore ch1 back to post-apply content
    await prisma.chapter.update({
      where: { id: ch1.id },
      data: { content: ch1Applied, authorProvenance: "human_edited" },
    });

    // (c) In-transaction TOCTOU updateMany count=0 race on ch1 after ch2 was updated inside the same transaction
    let sawConditionalWhere = false;
    const origTransaction = prisma.$transaction.bind(prisma);
    prisma.$transaction = async (fn, options) => origTransaction(async (tx) => {
      const origUpdateMany = tx.chapter.updateMany.bind(tx.chapter);
      tx.chapter.updateMany = async (args) => {
        if (
          args?.where?.id === ch1.id
          && args?.where?.novelId === novelId
          && args?.where?.updatedAt instanceof Date
          && args?.where?.authorProvenance?.not === "human_locked"
        ) {
          sawConditionalWhere = true;
          return { count: 0 };
        }
        return origUpdateMany(args);
      };
      return fn(tx);
    }, options);

    let raceUndo;
    try {
      raceUndo = await undoSecondDraftReceipt({
        novelId,
        receipt: applied.undoReceipt,
      });
    } finally {
      prisma.$transaction = origTransaction;
    }

    assert.equal(sawConditionalWhere, true, "undo updateMany must fence id, novelId, updatedAt, and authorProvenance != human_locked");
    assert.deepEqual(raceUndo.restoredProposalIds, []);
    assert.equal(raceUndo.blockedItems.length, 1);
    assert.equal(raceUndo.blockedItems[0].proposalId, "p1");
    assert.equal(raceUndo.blockedItems[0].uiMessage?.key, "serviceErrors:secondDraftUndoConcurrentConflict");

    // Both ch1 and ch2 must still have post-apply prose (real rollback reverted ch2 too)
    const ch1AfterRace = await prisma.chapter.findUniqueOrThrow({ where: { id: ch1.id } });
    const ch2AfterRace = await prisma.chapter.findUniqueOrThrow({ where: { id: ch2.id } });
    assert.equal(ch1AfterRace.content, ch1Applied);
    assert.equal(ch1AfterRace.authorProvenance, "human_edited");
    assert.equal(ch2AfterRace.content, ch2Applied);
    assert.equal(ch2AfterRace.authorProvenance, "human_edited");

    // Snapshot must remain unchanged (no secondDraftUndoneProposalIds persisted)
    const snapshotAfterRace = (await prisma.novelSnapshot.findUniqueOrThrow({
      where: { id: applied.undoReceipt.snapshotId },
    })).snapshotData;
    assert.equal(snapshotAfterRace, snapshotBeforeUndo);
  } finally {
    await cleanupNovel(novelId);
  }
});

test("Batch 0A D7 undo: optimistic snapshot updateMany prevents lost secondDraftUndoneProposalIds across concurrent multi-chapter undos", async () => {
  const novelId = "d7-undo-snapshot-optimistic-novel";
  await cleanupNovel(novelId);
  await prisma.novel.create({ data: { id: novelId, title: "撤回快照乐观锁测试书" } });
  const { computeProseHash } = require("../dist/services/novel/context/index.js");

  const ch1Orig = "甲句原文本。中间文字不动。乙句原文本。";
  const ch2Orig = "第二章原始段落在此。";
  const ch1 = await prisma.chapter.create({
    data: { id: `${novelId}-c1`, novelId, order: 1, title: "第1章", content: ch1Orig, authorProvenance: "ai_generated" },
  });
  const ch2 = await prisma.chapter.create({
    data: { id: `${novelId}-c2`, novelId, order: 2, title: "第2章", content: ch2Orig, authorProvenance: "ai_generated" },
  });

  try {
    // (a) Exact stale-read lost-update race against real SQLite
    const applied = await applySecondDraftProposals({
      novelId,
      proposals: [
        {
          proposalId: "p1a",
          pass: "language",
          priority: "p0",
          chapterId: ch1.id,
          chapterOrder: 1,
          chapterTitle: "第1章",
          sourceContentHash: computeProseHash(ch1Orig),
          isWholeChapterRewrite: false,
          targetQuote: "甲句原文本",
          replacementText: "甲句新文本",
          quoteVerified: true,
          quoteOccurrencesCount: 1,
          reason: "修订甲句",
          dependsOnChapterOrders: [],
          status: "pending",
        },
        {
          proposalId: "p1b",
          pass: "language",
          priority: "p1",
          chapterId: ch1.id,
          chapterOrder: 1,
          chapterTitle: "第1章",
          sourceContentHash: computeProseHash(ch1Orig),
          isWholeChapterRewrite: false,
          targetQuote: "乙句原文本",
          replacementText: "乙句新文本",
          quoteVerified: true,
          quoteOccurrencesCount: 1,
          reason: "修订乙句",
          dependsOnChapterOrders: [],
          status: "pending",
        },
        {
          proposalId: "p2",
          pass: "language",
          priority: "p0",
          chapterId: ch2.id,
          chapterOrder: 2,
          chapterTitle: "第2章",
          sourceContentHash: computeProseHash(ch2Orig),
          isWholeChapterRewrite: false,
          targetQuote: "第二章原始段落在此",
          replacementText: "第二章修订段落在此",
          quoteVerified: true,
          quoteOccurrencesCount: 1,
          reason: "修订第二章",
          dependsOnChapterOrders: [],
          status: "pending",
        },
      ],
    });
    assert.deepEqual(applied.appliedIds, ["p1a", "p1b", "p2"]);
    assert.ok(applied.undoReceipt);

    const ch2Applied = (await prisma.chapter.findUniqueOrThrow({ where: { id: ch2.id } })).content;
    const staleSnapshotRow = await prisma.novelSnapshot.findUniqueOrThrow({
      where: { id: applied.undoReceipt.snapshotId },
    });

    // Commit undo of p1a first -> DB snapshot now holds secondDraftUndoneProposalIds: ["p1a"]
    const undoP1a = await undoSecondDraftReceipt({
      novelId,
      receipt: applied.undoReceipt,
      proposalId: "p1a",
    });
    assert.deepEqual(undoP1a.restoredProposalIds, ["p1a"]);
    assert.deepEqual(undoP1a.blockedItems, []);
    const snapAfterP1a = JSON.parse((await prisma.novelSnapshot.findUniqueOrThrow({
      where: { id: applied.undoReceipt.snapshotId },
    })).snapshotData);
    assert.deepEqual(snapAfterP1a.secondDraftUndoneProposalIds, ["p1a"]);

    // Simulate concurrent undo of p2 that read staleSnapshotRow before p1a committed
    let sawSnapshotOptimisticWhere = false;
    const origTransaction = prisma.$transaction.bind(prisma);
    prisma.$transaction = async (fn, options) => origTransaction(async (tx) => {
      const origFindFirst = tx.novelSnapshot.findFirst.bind(tx.novelSnapshot);
      tx.novelSnapshot.findFirst = async (args) => {
        if (args?.where?.id === applied.undoReceipt.snapshotId) {
          return {
            id: staleSnapshotRow.id,
            novelId: staleSnapshotRow.novelId,
            snapshotData: staleSnapshotRow.snapshotData,
          };
        }
        return origFindFirst(args);
      };
      const origSnapshotUpdateMany = tx.novelSnapshot.updateMany.bind(tx.novelSnapshot);
      tx.novelSnapshot.updateMany = async (args) => {
        if (
          args?.where?.id === applied.undoReceipt.snapshotId
          && args?.where?.novelId === novelId
          && args?.where?.snapshotData === staleSnapshotRow.snapshotData
        ) {
          sawSnapshotOptimisticWhere = true;
        }
        return origSnapshotUpdateMany(args);
      };
      return fn(tx);
    }, options);

    let raceUndoP2;
    try {
      raceUndoP2 = await undoSecondDraftReceipt({
        novelId,
        receipt: applied.undoReceipt,
        proposalId: "p2",
      });
    } finally {
      prisma.$transaction = origTransaction;
    }

    assert.equal(sawSnapshotOptimisticWhere, true, "snapshot updateMany must match id, novelId, and original snapshotData");
    assert.deepEqual(raceUndoP2.restoredProposalIds, []);
    assert.equal(raceUndoP2.blockedItems.length, 1);
    assert.equal(raceUndoP2.blockedItems[0].proposalId, "p2");
    assert.equal(raceUndoP2.blockedItems[0].uiMessage?.key, "serviceErrors:secondDraftUndoSnapshotConcurrentConflict");

    // ch2 must be rolled back to post-apply prose and p1a must remain recorded in snapshot
    const ch2AfterConflict = await prisma.chapter.findUniqueOrThrow({ where: { id: ch2.id } });
    assert.equal(ch2AfterConflict.content, ch2Applied);
    assert.equal(ch2AfterConflict.authorProvenance, "human_edited");
    const snapAfterConflict = JSON.parse((await prisma.novelSnapshot.findUniqueOrThrow({
      where: { id: applied.undoReceipt.snapshotId },
    })).snapshotData);
    assert.deepEqual(snapAfterConflict.secondDraftUndoneProposalIds, ["p1a"]);

    // Retry p2 normally -> succeeds and merges into ["p1a", "p2"]
    const retryP2 = await undoSecondDraftReceipt({
      novelId,
      receipt: applied.undoReceipt,
      proposalId: "p2",
    });
    assert.deepEqual(retryP2.restoredProposalIds, ["p2"]);
    assert.deepEqual(retryP2.blockedItems, []);
    const ch2Restored = await prisma.chapter.findUniqueOrThrow({ where: { id: ch2.id } });
    assert.equal(ch2Restored.content, ch2Orig);
    assert.equal(ch2Restored.authorProvenance, "ai_generated");
    const snapAfterP2 = JSON.parse((await prisma.novelSnapshot.findUniqueOrThrow({
      where: { id: applied.undoReceipt.snapshotId },
    })).snapshotData);
    assert.deepEqual(snapAfterP2.secondDraftUndoneProposalIds, ["p1a", "p2"]);

    // Undo p1b -> succeeds cleanly because p1a was NOT lost (no false secondDraftUndoChapterModified)
    const undoP1b = await undoSecondDraftReceipt({
      novelId,
      receipt: applied.undoReceipt,
      proposalId: "p1b",
    });
    assert.deepEqual(undoP1b.restoredProposalIds, ["p1b"]);
    assert.deepEqual(undoP1b.blockedItems, []);
    const ch1Restored = await prisma.chapter.findUniqueOrThrow({ where: { id: ch1.id } });
    assert.equal(ch1Restored.content, ch1Orig);
    assert.equal(ch1Restored.authorProvenance, "ai_generated");
    const snapAfterAll = JSON.parse((await prisma.novelSnapshot.findUniqueOrThrow({
      where: { id: applied.undoReceipt.snapshotId },
    })).snapshotData);
    assert.deepEqual(snapAfterAll.secondDraftUndoneProposalIds, ["p1a", "p2", "p1b"]);

    // (b) Real concurrent Promise.all smoke check across two chapters
    const batch2 = await applySecondDraftProposals({
      novelId,
      proposals: [
        {
          proposalId: "c1-a",
          pass: "language",
          priority: "p0",
          chapterId: ch1.id,
          chapterOrder: 1,
          chapterTitle: "第1章",
          sourceContentHash: computeProseHash(ch1Orig),
          isWholeChapterRewrite: false,
          targetQuote: "甲句原文本",
          replacementText: "甲句并发文本",
          quoteVerified: true,
          quoteOccurrencesCount: 1,
          reason: "并发测试一",
          dependsOnChapterOrders: [],
          status: "pending",
        },
        {
          proposalId: "c2-a",
          pass: "language",
          priority: "p0",
          chapterId: ch2.id,
          chapterOrder: 2,
          chapterTitle: "第2章",
          sourceContentHash: computeProseHash(ch2Orig),
          isWholeChapterRewrite: false,
          targetQuote: "第二章原始段落在此",
          replacementText: "第二章并发段落在此",
          quoteVerified: true,
          quoteOccurrencesCount: 1,
          reason: "并发测试二",
          dependsOnChapterOrders: [],
          status: "pending",
        },
      ],
    });
    assert.deepEqual(batch2.appliedIds, ["c1-a", "c2-a"]);

    const [res1, res2] = await Promise.all([
      undoSecondDraftReceipt({ novelId, receipt: batch2.undoReceipt, proposalId: "c1-a" }),
      undoSecondDraftReceipt({ novelId, receipt: batch2.undoReceipt, proposalId: "c2-a" }),
    ]);

    for (const [id, result] of [["c1-a", res1], ["c2-a", res2]]) {
      if (result.blockedItems[0]?.uiMessage?.key === "serviceErrors:secondDraftUndoSnapshotConcurrentConflict") {
        const retried = await undoSecondDraftReceipt({ novelId, receipt: batch2.undoReceipt, proposalId: id });
        assert.deepEqual(retried.restoredProposalIds, [id]);
        assert.deepEqual(retried.blockedItems, []);
      } else {
        assert.deepEqual(result.restoredProposalIds, [id]);
        assert.deepEqual(result.blockedItems, []);
      }
    }

    assert.equal((await prisma.chapter.findUniqueOrThrow({ where: { id: ch1.id } })).content, ch1Orig);
    assert.equal((await prisma.chapter.findUniqueOrThrow({ where: { id: ch2.id } })).content, ch2Orig);
    const batch2Snap = JSON.parse((await prisma.novelSnapshot.findUniqueOrThrow({
      where: { id: batch2.undoReceipt.snapshotId },
    })).snapshotData);
    assert.deepEqual([...batch2Snap.secondDraftUndoneProposalIds].sort(), ["c1-a", "c2-a"]);
  } finally {
    await cleanupNovel(novelId);
  }
});
