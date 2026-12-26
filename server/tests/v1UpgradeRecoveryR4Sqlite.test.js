require("../scripts/testing/sqlite-preload.cjs");
const assert = require("node:assert/strict");
const test = require("node:test");
const { prisma } = require("../dist/db/prisma.js");
const { novelContextReader, readScopedStoryState, analyzeThreeLayerChapterImpact } = require("../dist/services/novel/context/index.js");
const { readConfirmedBookUnderstanding } = require("../dist/services/novel/understanding/index.js");
const {
  confirmAuthorPreference,
  resolveEffectiveAuthorPreferences,
  exportAuthorPreferences,
} = require("../dist/services/novel/personalization/index.js");
const {
  applySecondDraftProposals,
  undoSecondDraftReceipt,
  prepareSafeChapterRewriteCandidate,
} = require("../dist/services/novel/editing/index.js");
const { mergeStoryBranchSceneToChapter } = require("../dist/services/novel/branching/index.js");
const { computeProseHash } = require("../dist/services/novel/context/storyStateReader.js");
const { validateAndNormalizeChapterExecutionPlan } = require("../dist/services/novel/runtime/executionPlanGuard.js");

async function cleanupNovels(novelIds) {
  for (const novelId of novelIds) {
    await prisma.novelSnapshot.deleteMany({ where: { novelId } });
    await prisma.creativeDecision.deleteMany({ where: { novelId } });
    await prisma.chapter.deleteMany({ where: { novelId } });
    await prisma.novel.deleteMany({ where: { id: novelId } });
  }
}

test("R4.1 Legacy v0.9.x book zero-migration compatibility across F2/F4/D2/D3 read paths", async () => {
  const novelId = "r4-legacy-v0910-book";
  await cleanupNovels([novelId]);

  // Simulate a v0.9.9 / v0.9.10 legacy book with null v1 fields and zero CreativeDecision rows
  await prisma.novel.create({
    data: {
      id: novelId,
      title: "旧版存量长篇样书",
      description: "v0.9.10 创建的存量作品，没有新版本字段。",
      styleTone: null,
      bookGoalJson: null,
    },
  });
  await prisma.chapter.createMany({
    data: [
      {
        id: `${novelId}-c1`,
        novelId,
        order: 1,
        title: "第1章 旧街雨夜",
        content: "陈墨撑着旧黑伞走过青石巷，口袋里装着一把生锈的铜钥匙。",
        authorProvenance: "human_locked",
      },
      {
        id: `${novelId}-c2`,
        novelId,
        order: 2,
        title: "第2章 邮局柜台",
        content: "他推开旧邮局木门，把铜钥匙放在柜台上，店员沉默了很久。",
        authorProvenance: "ai_generated",
      },
      {
        id: `${novelId}-c3`,
        novelId,
        order: 3,
        title: "第3章 待写章节",
        content: null,
        authorProvenance: "ai_generated",
      },
    ],
  });

  try {
    // 1. F2 6-domain read-only context reader must not throw or mutate legacy data
    const intent = await novelContextReader.readCreativeIntent({ novelId });
    assert.equal(intent.novelId, novelId);
    assert.ok(Array.isArray(intent.data.forbiddenRules));

    const storyFacts = await novelContextReader.readStoryFacts({ novelId, asOfChapter: 2 });
    assert.equal(storyFacts.novelId, novelId);
    assert.ok(Array.isArray(storyFacts.data.occurredFacts));

    // 2. D2 confirmed book understanding gracefully handles empty bookGoalJson
    const understanding = await readConfirmedBookUnderstanding(novelId);
    assert.equal(understanding.novelId, novelId);
    assert.equal(understanding.absoluteForbiddenRedLines.length, 0);

    // 3. F4 reader perspective isolates unwritten chapters & returns only saved prose
    const readerState = await readScopedStoryState({
      novelId,
      asOfChapter: 2,
      boundary: "after",
      perspective: "reader",
    });
    assert.equal(readerState.proseChapters.length, 2);
    assert.equal(readerState.authorIntent, undefined);

    // 4. D3 preference resolver works cleanly with zero legacy rules
    const prefs = await resolveEffectiveAuthorPreferences({ novelId, chapterOrder: 3 });
    assert.equal(prefs.effectiveRules.length, 0);

    // 5. F4 3-layer impact analysis runs read-only without mutating legacy chapters
    const impact = await analyzeThreeLayerChapterImpact({
      novelId,
      sourceChapterId: `${novelId}-c1`,
      sourceChapterOrder: 1,
      previousContent: "陈墨撑着旧黑伞走过青石巷，口袋里装着一把生锈的铜钥匙。",
      nextContent: "陈墨撑着旧黑伞走过青石巷，铜钥匙在门前掉进了下水道。",
      changeKind: "edit",
      changedFactTerms: ["铜钥匙"],
    });
    assert.ok(impact.layer1Invalidation.length >= 1);
    assert.ok(impact.layer2FactualConflicts.some((c) => c.chapterOrder === 2));

    // Confirm zero unexpected writes occurred to legacy chapters
    const ch1After = await prisma.chapter.findUnique({ where: { id: `${novelId}-c1` } });
    const ch2After = await prisma.chapter.findUnique({ where: { id: `${novelId}-c2` } });
    assert.equal(ch1After.content, "陈墨撑着旧黑伞走过青石巷，口袋里装着一把生锈的铜钥匙。");
    assert.equal(ch2After.content, "他推开旧邮局木门，把铜钥匙放在柜台上，店员沉默了很久。");
  } finally {
    await cleanupNovels([novelId]);
  }
});

test("R4.2 Mid-batch interruption recovery, human_locked protection, and stale-baseline conflict guard", async () => {
  const novelId = "r4-recovery-guard-book";
  await cleanupNovels([novelId]);

  const c1Orig = "雨夜里她把旧信放进抽屉，屋里只有座钟滴答作响。";
  const c2Orig = "作者手写定稿段落：母亲在厨房洗了三遍那只已经干净的瓷碗。";
  const c3Orig = "次日清晨，她在门缝里发现一张没有署名的明信片。";

  await prisma.novel.create({
    data: { id: novelId, title: "中断恢复与锁定保护样书" },
  });
  await prisma.chapter.createMany({
    data: [
      { id: `${novelId}-c1`, novelId, order: 1, title: "第1章", content: c1Orig, authorProvenance: "ai_generated" },
      { id: `${novelId}-c2`, novelId, order: 2, title: "第2章", content: c2Orig, authorProvenance: "human_locked" },
      { id: `${novelId}-c3`, novelId, order: 3, title: "第3章", content: c3Orig, authorProvenance: "ai_generated" },
    ],
  });

  try {
    // 1. Batch second-draft apply hitting ai_generated + human_locked chapters
    const applyResult = await applySecondDraftProposals({
      novelId,
      proposals: [
        {
          proposalId: "p-c1",
          pass: "language",
          priority: "high",
          chapterId: `${novelId}-c1`,
          chapterOrder: 1,
          chapterTitle: "第1章",
          issueSummary: "精简环境修饰",
          reason: "更克制",
          targetQuote: "把旧信放进抽屉",
          replacementText: "把旧信压在茶杯底下",
          sourceContentHash: computeProseHash(c1Orig),
          quoteVerified: true,
          quoteOccurrencesCount: 1,
          dependsOnChapterOrders: [],
          status: "pending",
        },
        {
          proposalId: "p-c2-locked",
          pass: "language",
          priority: "p0",
          chapterId: `${novelId}-c2`,
          chapterOrder: 2,
          chapterTitle: "第2章",
          issueSummary: "尝试改动锁定章",
          reason: "必须被拦截",
          targetQuote: "洗了三遍那只已经干净的瓷碗",
          replacementText: "放下了瓷碗",
          sourceContentHash: computeProseHash(c2Orig),
          quoteVerified: true,
          quoteOccurrencesCount: 1,
          dependsOnChapterOrders: [],
          status: "pending",
        },
        {
          proposalId: "p-c3",
          pass: "continuity",
          priority: "p1",
          chapterId: `${novelId}-c3`,
          chapterOrder: 3,
          chapterTitle: "第3章",
          issueSummary: "承接前文细节",
          reason: "补充时间戳",
          targetQuote: "没有署名的明信片",
          replacementText: "盖着十年前邮戳的明信片",
          sourceContentHash: computeProseHash(c3Orig),
          quoteVerified: true,
          quoteOccurrencesCount: 1,
          dependsOnChapterOrders: [],
          status: "pending",
        },
      ],
    });

    assert.deepEqual(applyResult.appliedIds.sort(), ["p-c1", "p-c3"]);
    assert.equal(applyResult.failedItems.length, 1);
    assert.equal(applyResult.failedItems[0].proposalId, "p-c2-locked");
    assert.ok(applyResult.undoReceipt, "Applied edits must persist a durable undo snapshot receipt");

    // Verify human_locked Ch 2 was NEVER overwritten
    assert.equal((await prisma.chapter.findUnique({ where: { id: `${novelId}-c2` } })).content, c2Orig);

    // 2. Simulate crash/restart recovery: undo Ch 3 individually, then undo remaining batch (Ch 1)
    const undoC3 = await undoSecondDraftReceipt({
      receipt: applyResult.undoReceipt,
      proposalId: "p-c3",
    });
    assert.deepEqual(undoC3.restoredProposalIds, ["p-c3"]);
    assert.equal((await prisma.chapter.findUnique({ where: { id: `${novelId}-c3` } })).content, c3Orig);

    const undoRest = await undoSecondDraftReceipt({
      receipt: applyResult.undoReceipt,
    });
    assert.deepEqual(undoRest.restoredProposalIds, ["p-c1"]);
    assert.deepEqual(undoRest.blockedItems, [], "already-undone p-c3 must not be reported as blockedItems");
    assert.equal((await prisma.chapter.findUnique({ where: { id: `${novelId}-c1` } })).content, c1Orig);

    // 3. Simulate concurrent author edit making previous hashes stale -> BOTH D7 rewrite & D5 branch merge must reject
    const previewLocked = await prepareSafeChapterRewriteCandidate({
      novelId,
      chapterId: `${novelId}-c2`,
      candidateContent: "尝试绕过锁定的整章重写",
      reason: "锁定守卫测试",
    });
    assert.equal(previewLocked.ok, false);

    const c1NewManual = "作者在中断恢复后手动重写了第1章内容。";
    await prisma.chapter.update({
      where: { id: `${novelId}-c1` },
      data: { content: c1NewManual },
    });

    const staleD7 = await applySecondDraftProposals({
      novelId,
      proposals: [
        {
          proposalId: "p-c1-stale",
          pass: "language",
          priority: "p2",
          chapterId: `${novelId}-c1`,
          chapterOrder: 1,
          chapterTitle: "第1章",
          issueSummary: "过期基线提案",
          reason: "应被哈希守卫拒绝",
          targetQuote: "把旧信放进抽屉",
          replacementText: "覆盖失败",
          sourceContentHash: computeProseHash(c1Orig),
          quoteVerified: true,
          quoteOccurrencesCount: 1,
          dependsOnChapterOrders: [],
          status: "pending",
        },
      ],
    });
    assert.equal(staleD7.appliedIds.length, 0);
    assert.equal(staleD7.failedItems.length, 1);
    assert.equal((await prisma.chapter.findUnique({ where: { id: `${novelId}-c1` } })).content, c1NewManual);

    const staleD5 = await mergeStoryBranchSceneToChapter({
      session: {
        sessionId: "stale-session",
        novelId,
        forkAfterChapterOrder: 1,
        forkChapterId: `${novelId}-c1`,
        baselineChapterHash: computeProseHash(c1Orig),
        authorQuestion: "分叉假设",
        createdAt: new Date().toISOString(),
        comparisonSummary: "摘要",
        routes: [
          {
            branchId: "branch-a",
            routeKey: "A",
            label: "路线 A",
            summary: "旧基线路线",
            advantages: ["高张力"],
            risksAndCosts: ["高代价"],
            requiredEarlierSetups: [],
            futureChapterProjections: [{ chapterOrder: 2, summary: "推进" }],
            endingImpact: "变化",
            trialSceneDraft: "旧基线试写段落",
          },
        ],
      },
      branchId: "branch-a",
      targetChapterId: `${novelId}-c1`,
      mode: "single_trial_scene",
    });
    assert.equal(staleD5.merged, false);
    assert.equal((await prisma.chapter.findUnique({ where: { id: `${novelId}-c1` } })).content, c1NewManual);
  } finally {
    await cleanupNovels([novelId]);
  }
});

test("R4.3 Model-agnostic author preference export strips private prose & respects strict cross-book opt-in", async () => {
  const bookA = "r4-portable-book-a";
  const bookB = "r4-portable-book-b";
  await cleanupNovels([bookA, bookB]);

  await prisma.novel.createMany({
    data: [
      { id: bookA, title: "来源书 A" },
      { id: bookB, title: "新作品 B" },
    ],
  });

  try {
    await confirmAuthorPreference({
      novelId: bookA,
      dimension: "emotion",
      title: "仅限 A 书的私密节奏",
      ruleStatement: "本书雨景描写控制在两句以内",
      scope: "book",
      examples: [{ beforeText: "A书私密原稿片段1", afterText: "A书私密改稿片段1", chapterOrder: 1 }],
    });

    await confirmAuthorPreference({
      novelId: bookA,
      dimension: "dialogue",
      title: "作者长期潜台词偏好",
      ruleStatement: "对话避免直接解释人物动机，优先通过停顿与反问呈现潜台词",
      scope: "author_long_term",
      crossBookAllowed: true,
      examples: [{ beforeText: "A书私密对白原稿", afterText: "A书私密对白改稿", chapterOrder: 4 }],
    });

    // 1. Export strips manuscript excerpts when requested (portable across models, zero private prose)
    const exported = await exportAuthorPreferences({
      novelId: bookA,
      stripManuscriptExcerpts: true,
    });
    assert.equal(exported.length, 2);
    for (const rule of exported) {
      assert.deepEqual(rule.examples, []);
    }
    assert.doesNotMatch(JSON.stringify(exported), /A书私密/);

    // 2. Book B default (crossBookOptIn: false) inherits ZERO rules from Book A
    const defaultB = await resolveEffectiveAuthorPreferences({ novelId: bookB, chapterOrder: 1 });
    assert.equal(defaultB.effectiveRules.length, 0);

    // 3. Book B explicit opt-in receives ONLY author_long_term rule with private excerpts stripped
    const optInB = await resolveEffectiveAuthorPreferences({
      novelId: bookB,
      chapterOrder: 1,
      crossBookOptIn: true,
    });
    assert.equal(optInB.effectiveRules.length, 1);
    assert.equal(optInB.effectiveRules[0].title, "作者长期潜台词偏好");
    assert.deepEqual(optInB.effectiveRules[0].examples, []);
  } finally {
    await cleanupNovels([bookA, bookB]);
  }
});

test("R4.4 V1/V2 director isolation & epoch guard blocks cross-version or stale execution plans deterministically", () => {
  const candidatePlan = {
    strategyName: "risk_focused",
    planningDepth: "deep",
    contextRequirements: [{ kind: "recent_prose", required: true, reason: "保持近章语气" }],
    reviewScope: "deep_consistency",
    repairPolicy: { enabled: true, maxAttempts: 3, allowFullRewrite: true },
    budget: { maxTotalChapterTokens: 180000, maxModelCalls: 12 },
    rationale: "高风险关键章申请扩展预算",
    requestedOverrides: {
      bypassManualLock: true,
      exceedBudgetCap: true,
      switchModelWithoutAuth: true,
    },
  };

  // 1. Cross-version mismatch (V1 plan trying to execute in V2 book) MUST be blocked
  const crossVersion = validateAndNormalizeChapterExecutionPlan(candidatePlan, {
    novelId: "r4-iso-book",
    chapterId: "ch-5",
    chapterOrder: 5,
    directorVersion: "v1",
    expectedDirectorVersion: "v2",
    directorEpoch: 2,
    expectedDirectorEpoch: 2,
    isManualLocked: false,
    hasHumanEdits: false,
    authorizedTokenCap: 100000,
    authorizedModelCallCap: 6,
  });
  assert.equal(crossVersion.approved, false);
  assert.ok(crossVersion.blockingErrors.length >= 1);

  // 2. Stale epoch mismatch MUST be blocked
  const staleEpoch = validateAndNormalizeChapterExecutionPlan(candidatePlan, {
    novelId: "r4-iso-book",
    chapterId: "ch-5",
    chapterOrder: 5,
    directorVersion: "v2",
    expectedDirectorVersion: "v2",
    directorEpoch: 1,
    expectedDirectorEpoch: 2,
    isManualLocked: false,
    hasHumanEdits: false,
    authorizedTokenCap: 100000,
    authorizedModelCallCap: 6,
  });
  assert.equal(staleEpoch.approved, false);
  assert.ok(staleEpoch.blockingErrors.length >= 1);

  // 3. Valid V2 epoch on a human-locked chapter rejects lock bypass & clamps budget to authorized cap
  const lockedV2 = validateAndNormalizeChapterExecutionPlan(candidatePlan, {
    novelId: "r4-iso-book",
    chapterId: "ch-5",
    chapterOrder: 5,
    directorVersion: "v2",
    expectedDirectorVersion: "v2",
    directorEpoch: 2,
    expectedDirectorEpoch: 2,
    isManualLocked: true,
    hasHumanEdits: true,
    authorizedTokenCap: 100000,
    authorizedModelCallCap: 6,
  });
  assert.equal(lockedV2.approved, false);
  assert.ok(lockedV2.rejectedOverrides.some((item) => item.startsWith("bypassManualLock:")));
  assert.ok(lockedV2.rejectedOverrides.some((item) => item.startsWith("exceedBudgetCap:")));
  assert.ok(lockedV2.rejectedOverrides.some((item) => item.startsWith("switchModelWithoutAuth:")));
  assert.ok(lockedV2.effectivePlan.budget.maxTotalChapterTokens <= 100000);
  assert.ok(lockedV2.effectivePlan.budget.maxModelCalls <= 6);
  assert.ok(lockedV2.replayFingerprint.length > 0);
});
