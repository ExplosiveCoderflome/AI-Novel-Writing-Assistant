const test = require("node:test");
const assert = require("node:assert/strict");

const {
  applyDeterministicOverdueStatus,
  buildPayoffLedgerResponse,
  buildSyntheticPayoffIssues,
  classifyPayoffLedgerItems,
  mergePreservedBookContractSourceRefs,
  normalizePayoffLedgerIdentity,
  projectPayoffLedgerItemForChapter,
  resolveEffectivePayoffWindow,
  resolvePayoffLedgerSyncLedgerKey,
  sanitizePayoffLedgerSyncItem,
} = require("../dist/services/payoff/payoffLedgerShared.js");
const {
  buildBookContractPayoffSources,
  hasBookContractPayoffChanges,
  resolveBookContractPayoffWindow,
} = require("../dist/services/payoff/sources/bookContractPayoffSources.js");
const { PayoffLedgerSyncService } = require("../dist/services/payoff/PayoffLedgerSyncService.js");
const { prisma } = require("../dist/db/prisma.js");

function createLedgerItem(overrides = {}) {
  return {
    id: overrides.id ?? `ledger-${Math.random().toString(16).slice(2)}`,
    novelId: overrides.novelId ?? "novel-1",
    ledgerKey: overrides.ledgerKey ?? "ledger-key",
    title: overrides.title ?? "女二情报钥匙",
    summary: overrides.summary ?? "女二手里的情报会成为第一次反压的钥匙。",
    scopeType: overrides.scopeType ?? "volume",
    currentStatus: overrides.currentStatus ?? "pending_payoff",
    targetStartChapterOrder: overrides.targetStartChapterOrder ?? 5,
    targetEndChapterOrder: overrides.targetEndChapterOrder ?? 6,
    firstSeenChapterOrder: overrides.firstSeenChapterOrder ?? 3,
    lastTouchedChapterOrder: overrides.lastTouchedChapterOrder ?? 4,
    lastTouchedChapterId: overrides.lastTouchedChapterId ?? "chapter-4",
    setupChapterId: overrides.setupChapterId ?? "chapter-3",
    payoffChapterId: overrides.payoffChapterId ?? null,
    lastSnapshotId: overrides.lastSnapshotId ?? "snapshot-4",
    sourceRefs: overrides.sourceRefs ?? [{
      kind: "volume_open_payoff",
      refId: "volume-1",
      refLabel: "第一卷开放伏笔",
      chapterId: null,
      chapterOrder: 4,
      volumeId: "volume-1",
      volumeSortOrder: 1,
    }],
    evidence: overrides.evidence ?? [{
      summary: "第四章已经明确提到女二掌握关键情报。",
      chapterId: "chapter-4",
      chapterOrder: 4,
    }],
    riskSignals: overrides.riskSignals ?? [],
    statusReason: overrides.statusReason !== undefined ? overrides.statusReason : "需要在第5-6章把情报转化为反压动作。",
    confidence: overrides.confidence ?? 0.91,
    createdAt: overrides.createdAt ?? "2026-04-05T10:00:00.000Z",
    updatedAt: overrides.updatedAt ?? "2026-04-05T10:00:00.000Z",
  };
}

test("classifyPayoffLedgerItems separates pending urgent overdue and paid-off items", () => {
  const items = [
    createLedgerItem({
      ledgerKey: "pending",
      title: "女二情报钥匙",
      currentStatus: "pending_payoff",
      targetStartChapterOrder: 5,
      targetEndChapterOrder: 6,
    }),
    createLedgerItem({
      ledgerKey: "setup",
      title: "黑市账户异常",
      currentStatus: "setup",
      targetStartChapterOrder: 6,
      targetEndChapterOrder: 6,
    }),
    createLedgerItem({
      ledgerKey: "overdue",
      title: "旧线索回收",
      currentStatus: "overdue",
      targetStartChapterOrder: 3,
      targetEndChapterOrder: 4,
    }),
    createLedgerItem({
      ledgerKey: "paid",
      title: "第一次反压试探",
      currentStatus: "paid_off",
      targetStartChapterOrder: 4,
      targetEndChapterOrder: 4,
      payoffChapterId: "chapter-4",
      lastTouchedChapterOrder: 4,
    }),
    createLedgerItem({
      ledgerKey: "superseded",
      title: "被新合同替换的旧回报",
      currentStatus: "failed",
      riskSignals: [{
        code: "source_superseded",
        severity: "low",
        summary: "旧来源已失效。",
        stale: true,
      }],
    }),
  ];

  const classified = classifyPayoffLedgerItems(items, 5);

  assert.deepEqual(classified.pendingItems.map((item) => item.ledgerKey), ["pending", "setup"]);
  assert.deepEqual(classified.urgentItems.map((item) => item.ledgerKey), ["pending", "setup"]);
  assert.deepEqual(classified.overdueItems.map((item) => item.ledgerKey), ["overdue"]);
  assert.deepEqual(classified.paidOffItems.map((item) => item.ledgerKey), ["paid"]);
  assert.equal(buildSyntheticPayoffIssues(items, 5).some((issue) => issue.ledgerKey === "superseded"), false);
});

test("buildSyntheticPayoffIssues surfaces overdue missing progress and payoff risk signals", () => {
  const items = [
    createLedgerItem({
      ledgerKey: "overdue",
      title: "黑市账户异常",
      currentStatus: "overdue",
      targetStartChapterOrder: 3,
      targetEndChapterOrder: 4,
      statusReason: "目标窗口已经过去，但主角还没真正查到账本问题。",
    }),
    createLedgerItem({
      ledgerKey: "missing-progress",
      title: "女二情报钥匙",
      currentStatus: "pending_payoff",
      targetStartChapterOrder: 5,
      targetEndChapterOrder: 5,
    }),
    createLedgerItem({
      ledgerKey: "paid-without-setup",
      title: "仓促兑现",
      currentStatus: "paid_off",
      riskSignals: [{
        code: "payoff_paid_without_setup",
        severity: "critical",
        summary: "没有铺垫就直接兑现了关键收益。",
      }],
    }),
    createLedgerItem({
      ledgerKey: "regressed",
      title: "旧线索回退",
      currentStatus: "hinted",
      riskSignals: [{
        code: "payoff_regressed",
        severity: "high",
        summary: "已兑现线索被错误重置为待观察状态。",
      }],
    }),
  ];

  const issues = buildSyntheticPayoffIssues(items, 5);
  const byKey = new Map(issues.map((issue) => [`${issue.ledgerKey}:${issue.code}`, issue]));

  assert.match(byKey.get("overdue:payoff_overdue").description, /超过目标窗口/);
  assert.match(byKey.get("missing-progress:payoff_missing_progress").description, /进入应触碰窗口/);
  assert.match(byKey.get("paid-without-setup:payoff_paid_without_setup").description, /专项风险/);
  assert.equal(byKey.get("paid-without-setup:payoff_paid_without_setup").severity, "critical");
  assert.match(byKey.get("regressed:payoff_regressed").fixSuggestion, /新的账本项/);
});

test("buildPayoffLedgerResponse orders items by risk and computes summary counts", () => {
  const response = buildPayoffLedgerResponse([
    createLedgerItem({
      ledgerKey: "paid",
      title: "第一次反压试探",
      currentStatus: "paid_off",
      updatedAt: "2026-04-05T10:00:03.000Z",
    }),
    createLedgerItem({
      ledgerKey: "pending",
      title: "女二情报钥匙",
      currentStatus: "pending_payoff",
      updatedAt: "2026-04-05T10:00:02.000Z",
    }),
    createLedgerItem({
      ledgerKey: "overdue",
      title: "黑市账户异常",
      currentStatus: "overdue",
      targetEndChapterOrder: 4,
      updatedAt: "2026-04-05T10:00:04.000Z",
    }),
  ], 5);

  assert.deepEqual(response.items.map((item) => item.ledgerKey), ["overdue", "pending", "paid"]);
  assert.equal(response.summary.pendingCount, 1);
  assert.equal(response.summary.overdueCount, 1);
  assert.equal(response.summary.paidOffCount, 1);
  assert.equal(response.updatedAt, "2026-04-05T10:00:04.000Z");
});

test("normalizePayoffLedgerIdentity removes spacing and common punctuation", () => {
  assert.equal(
    normalizePayoffLedgerIdentity("第一次小成功：复习完一门课，并测试通过！"),
    normalizePayoffLedgerIdentity("第一次小成功 复习完一门课并测试通过"),
  );
});

test("resolvePayoffLedgerSyncLedgerKey reuses unfinished ledger item with matching title", () => {
  const existingRows = [
    createLedgerItem({
      ledgerKey: "first_success_volume",
      title: "第一次小成功：复习完一门课并测试通过",
      scopeType: "volume",
      currentStatus: "pending_payoff",
      targetEndChapterOrder: 50,
      lastTouchedChapterOrder: 50,
      updatedAt: "2026-04-05T10:00:03.000Z",
    }),
    createLedgerItem({
      ledgerKey: "first_small_success",
      title: "第一次小成功：复习完一门课并测试通过",
      scopeType: "book",
      currentStatus: "pending_payoff",
      targetEndChapterOrder: 46,
      lastTouchedChapterOrder: 45,
      updatedAt: "2026-04-05T10:00:02.000Z",
    }),
  ];

  const resolvedKey = resolvePayoffLedgerSyncLedgerKey({
    ledgerKey: "review_first_success",
    title: "第一次小成功 复习完一门课并测试通过",
    scopeType: "book",
    currentStatus: "overdue",
    targetStartChapterOrder: null,
    targetEndChapterOrder: null,
    riskSignals: [],
  }, existingRows);

  assert.equal(resolvedKey, "first_small_success");
});

test("resolvePayoffLedgerSyncLedgerKey does not reuse paid-off or failed title matches", () => {
  const existingRows = [
    createLedgerItem({
      ledgerKey: "paid_first_success",
      title: "第一次小成功：复习完一门课并测试通过",
      currentStatus: "paid_off",
      updatedAt: "2026-04-05T10:00:03.000Z",
    }),
    createLedgerItem({
      ledgerKey: "failed_first_success",
      title: "第一次小成功：复习完一门课并测试通过",
      currentStatus: "failed",
      updatedAt: "2026-04-05T10:00:02.000Z",
    }),
  ];

  const resolvedKey = resolvePayoffLedgerSyncLedgerKey({
    ledgerKey: "review_first_success",
    title: "第一次小成功：复习完一门课并测试通过",
    scopeType: "book",
    currentStatus: "pending_payoff",
    targetStartChapterOrder: null,
    targetEndChapterOrder: null,
    riskSignals: [],
  }, existingRows);

  assert.equal(resolvedKey, "review_first_success");
});

test("sanitizePayoffLedgerSyncItem downgrades overdue without explicit payoff window", () => {
  const item = sanitizePayoffLedgerSyncItem({
    ledgerKey: "review_first_success",
    title: "第一次小成功：复习完一门课并测试通过",
    scopeType: "book",
    currentStatus: "overdue",
    targetStartChapterOrder: null,
    targetEndChapterOrder: null,
    payoffChapterId: null,
    payoffChapterOrder: null,
    riskSignals: [],
    statusReason: "已过合理兑现窗口，但尚未完成测试。",
  });

  assert.equal(item.currentStatus, "pending_payoff");
  assert.equal(item.riskSignals.length, 1);
  assert.equal(item.riskSignals[0].code, "payoff_missing_progress");
});

test("book contract payoff sources keep stable refs and deterministic chapter windows", () => {
  const sources = buildBookContractPayoffSources({
    chapter3Payoff: "  主角获得第一次明确优势  ",
    chapter10Payoff: "主角完成第一轮反压",
    chapter30Payoff: "揭开长期谜团的第一层答案",
  });

  assert.deepEqual(sources.map((item) => ({
    refId: item.refId,
    payoff: item.payoff,
    window: [item.targetStartChapterOrder, item.targetEndChapterOrder],
  })), [
    {
      refId: "book_contract.chapter3Payoff",
      payoff: "主角获得第一次明确优势",
      window: [1, 3],
    },
    {
      refId: "book_contract.chapter10Payoff",
      payoff: "主角完成第一轮反压",
      window: [4, 10],
    },
    {
      refId: "book_contract.chapter30Payoff",
      payoff: "揭开长期谜团的第一层答案",
      window: [11, 30],
    },
  ]);
});

test("book contract payoff change detection ignores formatting-only edits", () => {
  const previous = {
    chapter3Payoff: "主角获得第一次明确优势",
    chapter10Payoff: "主角完成第一轮反压",
    chapter30Payoff: "揭开长期谜团",
  };

  assert.equal(hasBookContractPayoffChanges(previous, {
    ...previous,
    chapter3Payoff: " 主角获得第一次明确优势 ",
  }), false);
  assert.equal(hasBookContractPayoffChanges(previous, {
    ...previous,
    chapter10Payoff: "主角完成第一轮反压并获得关键证据",
  }), true);
  assert.equal(hasBookContractPayoffChanges(null, {
    chapter3Payoff: "",
    chapter10Payoff: "",
    chapter30Payoff: "",
  }), false);
});

test("resolveEffectivePayoffWindow backfills book contract windows and preserves previous windows on delta updates (#497)", () => {
  const bookContractPayoffs = buildBookContractPayoffSources({
    chapter3Payoff: "前三章完成第一只表的完整闭环",
    chapter10Payoff: "前十章揭示修表铺暗线",
    chapter30Payoff: "收表人第一次强行改命",
  });

  // Model omits window on book_contract.chapter3Payoff -> deterministically backfilled to 1-3
  const backfilled = resolveEffectivePayoffWindow({
    targetStartChapterOrder: null,
    targetEndChapterOrder: null,
    sourceRefs: [{ refId: "book_contract.chapter3Payoff" }],
    bookContractPayoffs,
  });
  assert.deepEqual(backfilled, { targetStartChapterOrder: 1, targetEndChapterOrder: 3 });

  // Model loosens deadline beyond contract -> tightened back to contract ceiling
  const tightened = resolveEffectivePayoffWindow({
    targetStartChapterOrder: 2,
    targetEndChapterOrder: 8,
    sourceRefs: [{ refId: "book_contract.chapter3Payoff" }],
    bookContractPayoffs,
  });
  assert.deepEqual(tightened, { targetStartChapterOrder: 2, targetEndChapterOrder: 3 });

  // Delta update omits window on non-contract item -> preserves previous window instead of wiping to null
  const preserved = resolveEffectivePayoffWindow({
    targetStartChapterOrder: null,
    targetEndChapterOrder: null,
    sourceRefs: [{ refId: "chapter-2" }],
    bookContractPayoffs,
    previous: { targetStartChapterOrder: 4, targetEndChapterOrder: 10 },
  });
  assert.deepEqual(preserved, { targetStartChapterOrder: 4, targetEndChapterOrder: 10 });

  // Multi-source contract match picks earliest deadline
  const earliest = resolveBookContractPayoffWindow({
    sourceRefs: [
      { refId: "book_contract.chapter10Payoff" },
      { refId: "book_contract.chapter3Payoff" },
    ],
    bookContractPayoffs,
  });
  assert.deepEqual(earliest, { targetStartChapterOrder: 1, targetEndChapterOrder: 3 });

  // Preserves bound book_contract source refs when chapter delta omits them
  const mergedRefs = mergePreservedBookContractSourceRefs(
    [{ kind: "chapter_payoff_ref", refId: null, refLabel: "第6章" }],
    [{ kind: "major_payoff", refId: "book_contract.chapter3Payoff", refLabel: "Book Contract 第 3 章阶段回报" }],
    bookContractPayoffs,
  );
  assert.equal(mergedRefs.some((ref) => ref.refId === "book_contract.chapter3Payoff"), true);

  // Explicit empty contract payoff list drops removed book_contract refs instead of falling back
  const clearedContractRefs = mergePreservedBookContractSourceRefs(
    [{ kind: "chapter_payoff_ref", refId: null, refLabel: "第6章" }],
    [{ kind: "major_payoff", refId: "book_contract.chapter3Payoff", refLabel: "Book Contract 第 3 章阶段回报" }],
    [],
  );
  assert.equal(clearedContractRefs.some((ref) => ref.refId === "book_contract.chapter3Payoff"), false);

  // Undefined contract payoff list preserves book_contract refs as fallback
  const fallbackContractRefs = mergePreservedBookContractSourceRefs(
    [{ kind: "chapter_payoff_ref", refId: null, refLabel: "第6章" }],
    [{ kind: "major_payoff", refId: "book_contract.chapter3Payoff", refLabel: "Book Contract 第 3 章阶段回报" }],
    undefined,
  );
  assert.equal(fallbackContractRefs.some((ref) => ref.refId === "book_contract.chapter3Payoff"), true);
});

test("deterministic overdue projection flags past-window pending items and populates fallback statusReason (#497)", () => {
  const downgraded = sanitizePayoffLedgerSyncItem({
    ledgerKey: "no_window_item",
    title: "无窗口伏笔",
    scopeType: "book",
    currentStatus: "overdue",
    targetStartChapterOrder: null,
    targetEndChapterOrder: null,
    riskSignals: [],
    statusReason: "",
  });
  assert.equal(downgraded.currentStatus, "pending_payoff");
  assert.match(downgraded.statusReason, /缺少明确目标窗口/);

  const pastWindowPending = createLedgerItem({
    ledgerKey: "book_contract_chapter3_payoff",
    title: "前三章完成第一只表的完整闭环",
    currentStatus: "pending_payoff",
    targetStartChapterOrder: 1,
    targetEndChapterOrder: 3,
    statusReason: null,
  });

  // At chapter 6, window 1-3 is deterministically overdue even if model left status as pending_payoff
  const response = buildPayoffLedgerResponse([pastWindowPending], 6);
  assert.equal(response.summary.overdueCount, 1);
  assert.equal(response.items[0].currentStatus, "overdue");
  assert.match(response.items[0].statusReason, /截止第 3 章/);

  // At chapter 3 (still within window), item stays pending
  const inWindow = projectPayoffLedgerItemForChapter(pastWindowPending, 3);
  assert.equal(inWindow.currentStatus, "pending_payoff");

  // applyDeterministicOverdueStatus upgrades unfinished past-window items but never overrides paid_off
  const paidOff = applyDeterministicOverdueStatus(
    { currentStatus: "paid_off", targetEndChapterOrder: 3, statusReason: null },
    6,
  );
  assert.equal(paidOff.currentStatus, "paid_off");

  // Past-window pending_payoff item must NOT be double-counted into pending/urgent AND overdue,
  // even when the model also attached a payoff_missing_progress riskSignal.
  const pastWindowWithMissingProgressSignal = createLedgerItem({
    ...pastWindowPending,
    riskSignals: [{
      code: "payoff_missing_progress",
      severity: "medium",
      summary: "近两章未推进该伏笔",
    }],
  });
  const classified = classifyPayoffLedgerItems([pastWindowWithMissingProgressSignal], 6);
  assert.equal(classified.overdueItems.length, 1);
  assert.equal(classified.pendingItems.length, 0);
  assert.equal(classified.urgentItems.length, 0);
  const syntheticIssues = buildSyntheticPayoffIssues([pastWindowWithMissingProgressSignal], 6);
  assert.equal(syntheticIssues.length, 1);
  assert.equal(syntheticIssues[0].code, "payoff_overdue");

  // Historical/erroneous overdue row whose targetEndChapterOrder (3) has NOT been passed yet at chapter 2
  // must project consistently as pending_payoff in both summary and item detail, and heal on sync.
  const prematureOverdueItem = createLedgerItem({
    ledgerKey: "historical_premature_overdue",
    title: "第3章才到期的伏笔",
    currentStatus: "overdue",
    targetStartChapterOrder: 1,
    targetEndChapterOrder: 3,
    statusReason: "历史错误写入的逾期状态",
  });
  const ch2Response = buildPayoffLedgerResponse([prematureOverdueItem], 2);
  assert.equal(ch2Response.summary.overdueCount, 0);
  assert.equal(ch2Response.summary.pendingCount, 1);
  assert.equal(ch2Response.items[0].currentStatus, "pending_payoff");
  assert.equal(buildSyntheticPayoffIssues([prematureOverdueItem], 2).some((i) => i.code === "payoff_overdue"), false);

  const healedOnSync = applyDeterministicOverdueStatus(
    { currentStatus: "overdue", targetEndChapterOrder: 3, statusReason: "旧逾期说明" },
    2,
  );
  assert.equal(healedOnSync.currentStatus, "pending_payoff");
});

test("PayoffLedgerSyncService resolves chapter order from latest written chapter in descending cursor batches", async () => {
  const originalFindMany = prisma.chapter.findMany;
  const rows = [
    { order: 10, content: "   " },
    { order: 2, content: "第二章正文内容" },
    { order: 1, content: "第一章正文内容" },
  ];
  const calls = [];
  prisma.chapter.findMany = async (args) => {
    calls.push({ take: args?.take, lt: args?.where?.order?.lt ?? null });
    const filtered = rows
      .filter((row) => (args?.where?.order?.lt != null ? row.order < args.where.order.lt : true))
      .sort((a, b) => b.order - a.order);
    return typeof args?.take === "number" ? filtered.slice(0, args.take) : filtered;
  };
  try {
    const service = new PayoffLedgerSyncService();
    const resolvedOrder = await service.getResolvedChapterOrder("novel-1", {});
    assert.equal(resolvedOrder, 2);
    assert.deepEqual(calls, [
      { take: 1, lt: null },
      { take: 20, lt: 10 },
    ]);
  } finally {
    prisma.chapter.findMany = originalFindMany;
  }
});

test("PayoffLedgerSyncService heals historically overdue rows when novel has zero written chapters (#509 review)", async () => {
  const originalChapterFindMany = prisma.chapter.findMany;
  const originalLedgerFindMany = prisma.payoffLedgerItem.findMany;
  const now = new Date("2026-12-22T00:00:00.000Z");
  prisma.chapter.findMany = async () => [];
  prisma.payoffLedgerItem.findMany = async () => [{
    id: "row-premature",
    novelId: "novel-unwritten",
    ledgerKey: "book_contract_ch3",
    title: "第三章阶段回报",
    summary: "第三章兑现第一次反压",
    scopeType: "book",
    currentStatus: "overdue",
    targetStartChapterOrder: 1,
    targetEndChapterOrder: 3,
    firstSeenChapterOrder: null,
    lastTouchedChapterOrder: null,
    lastTouchedChapterId: null,
    setupChapterId: null,
    payoffChapterId: null,
    lastSnapshotId: null,
    sourceRefsJson: "[]",
    evidenceJson: "[]",
    riskSignalsJson: "[]",
    statusReason: "历史错误写入的逾期状态",
    confidence: 0.9,
    createdAt: now,
    updatedAt: now,
  }];
  try {
    const service = new PayoffLedgerSyncService(async () => null);
    const response = await service.getPayoffLedger("novel-unwritten", { syncIfMissing: false });
    assert.equal(response.summary.overdueCount, 0);
    assert.equal(response.summary.pendingCount, 1);
    assert.equal(response.items[0].currentStatus, "pending_payoff");
    assert.match(response.items[0].statusReason ?? "", /尚未写出正文/);
  } finally {
    prisma.chapter.findMany = originalChapterFindMany;
    prisma.payoffLedgerItem.findMany = originalLedgerFindMany;
  }
});
