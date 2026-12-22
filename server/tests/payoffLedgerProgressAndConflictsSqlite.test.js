const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

function runScenario(name, bodySource) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), `payoff-progress-${name}-`));
  const dbPath = path.join(directory, "test.db");
  const script = String.raw`
const assert = require("node:assert/strict");
const { prisma } = require("./dist/db/prisma");
const { ensureRuntimeDatabaseReady } = require("./dist/db/runtimeMigrations");
const { PayoffLedgerSyncService } = require("./dist/services/payoff/PayoffLedgerSyncService");
const promptRunner = require("./dist/prompting/core/promptRunner");

(async () => {
  await ensureRuntimeDatabaseReady();
  ${bodySource}
  await prisma.$disconnect();
})().catch(async (error) => {
  console.error(error);
  await prisma.$disconnect().catch(() => undefined);
  process.exit(1);
});
`;
  const env = {
    ...process.env,
    AI_NOVEL_RUNTIME: "desktop",
    DATABASE_URL: `file:${dbPath.replace(/\\/g, "/")}`,
  };
  delete env.NODE_TEST_CONTEXT;
  const result = spawnSync(process.execPath, ["-e", script], {
    cwd: path.resolve(__dirname, ".."),
    env,
    encoding: "utf8",
    timeout: 60_000,
  });
  try {
    assert.equal(
      result.status,
      0,
      `Scenario ${name} failed (status=${result.status})\nSTDOUT:\n${result.stdout}\nSTDERR:\n${result.stderr}`,
    );
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

test("Payoff Phase 4: zero-progress healing, blank high-order chapter skipping, conflict reconciliation, unknown-progress preservation, idempotency, and terminal-state protection", () => {
  runScenario("payoff-all-7", String.raw`
  const now = new Date("2026-12-22T00:00:00.000Z");

  // 1 & 3 & 6 & 7: Novel with ONLY planned chapters (no prose), outline present,
  // historical erroneous overdue item + open payoff_overdue conflict + unrelated audit conflict + paid_off & failed terminal rows.
  await prisma.novel.create({ data: { id: "novel-zero", title: "零正文测试书" } });
  await prisma.chapter.createMany({
    data: [
      { id: "z-ch-1", novelId: "novel-zero", order: 1, title: "第一章", content: "" },
      { id: "z-ch-2", novelId: "novel-zero", order: 2, title: "第二章", content: "   \n\t " },
      { id: "z-ch-10", novelId: "novel-zero", order: 10, title: "第十章", content: "" },
    ],
  });
  await prisma.payoffLedgerItem.createMany({
    data: [
      {
        id: "p-err-overdue",
        novelId: "novel-zero",
        ledgerKey: "key_ch3_payoff",
        title: "第三章阶段回报",
        summary: "第三章完成第一次反压",
        scopeType: "book",
        currentStatus: "overdue",
        targetStartChapterOrder: 1,
        targetEndChapterOrder: 3,
        statusReason: "历史误标逾期",
        sourceRefsJson: "[]",
        evidenceJson: "[]",
        riskSignalsJson: "[]",
      },
      {
        id: "p-paid",
        novelId: "novel-zero",
        ledgerKey: "key_paid",
        title: "已兑现伏笔",
        summary: "已兑现",
        scopeType: "book",
        currentStatus: "paid_off",
        targetStartChapterOrder: 1,
        targetEndChapterOrder: 3,
        sourceRefsJson: "[]",
        evidenceJson: "[]",
        riskSignalsJson: "[]",
      },
      {
        id: "p-failed",
        novelId: "novel-zero",
        ledgerKey: "key_failed",
        title: "已放弃伏笔",
        summary: "已放弃",
        scopeType: "book",
        currentStatus: "failed",
        targetStartChapterOrder: 1,
        targetEndChapterOrder: 3,
        sourceRefsJson: "[]",
        evidenceJson: "[]",
        riskSignalsJson: "[]",
      },
    ],
  });
  await prisma.openConflict.createMany({
    data: [
      {
        id: "oc-payoff-overdue",
        novelId: "novel-zero",
        sourceType: "payoff_ledger",
        conflictType: "payoff_overdue",
        conflictKey: "payoff:key_ch3_payoff:payoff_overdue",
        title: "payoff/payoff_overdue",
        summary: "历史错误逾期冲突",
        severity: "high",
        status: "open",
        evidenceJson: "[]",
        affectedCharacterIdsJson: "[]",
      },
      {
        id: "oc-payoff-other",
        novelId: "novel-zero",
        sourceType: "payoff_ledger",
        conflictType: "payoff_regressed",
        conflictKey: "payoff:key_other:payoff_regressed",
        title: "payoff/payoff_regressed",
        summary: "其他伏笔类型冲突",
        severity: "medium",
        status: "open",
        evidenceJson: "[]",
        affectedCharacterIdsJson: "[]",
      },
      {
        id: "oc-audit",
        novelId: "novel-zero",
        sourceType: "audit_report",
        conflictType: "continuity",
        conflictKey: "audit:ch1:timeline",
        title: "audit/continuity",
        summary: "其他来源冲突必须保留",
        severity: "high",
        status: "open",
        evidenceJson: "[]",
        affectedCharacterIdsJson: "[]",
      },
    ],
  });

  // Outline exists and 0 written chapters -> syncLedger must deterministically heal DB overdue row and resolve erroneous payoff_overdue conflict WITHOUT calling LLM
  const outlineService = new PayoffLedgerSyncService(async () => ({
    plans: [{ id: "plan-1", title: "第三章回报", payoffChapterOrders: [3] }],
  }));
  const zeroSync1 = await outlineService.syncLedger("novel-zero", {});
  const zeroSync2 = await outlineService.syncLedger("novel-zero", {});
  assert.equal(zeroSync1.summary.overdueCount, 0);
  assert.equal(zeroSync1.summary.pendingCount, 1);
  assert.equal(zeroSync2.summary.overdueCount, 0);

  const healedRow = await prisma.payoffLedgerItem.findUniqueOrThrow({ where: { id: "p-err-overdue" } });
  assert.equal(healedRow.currentStatus, "pending_payoff", "zero-progress sync must persist healed pending_payoff status to DB");
  const paidRow = await prisma.payoffLedgerItem.findUniqueOrThrow({ where: { id: "p-paid" } });
  assert.equal(paidRow.currentStatus, "paid_off", "paid_off terminal state must remain untouched");
  const failedRow = await prisma.payoffLedgerItem.findUniqueOrThrow({ where: { id: "p-failed" } });
  assert.equal(failedRow.currentStatus, "failed", "failed terminal state must remain untouched");

  const resolvedPayoffConflict = await prisma.openConflict.findUniqueOrThrow({ where: { id: "oc-payoff-overdue" } });
  assert.equal(resolvedPayoffConflict.status, "resolved", "erroneous payoff_overdue conflict must be resolved on zero-progress sync");
  const keptOtherPayoffConflict = await prisma.openConflict.findUniqueOrThrow({ where: { id: "oc-payoff-other" } });
  assert.equal(keptOtherPayoffConflict.status, "open", "non-overdue payoff conflict must be preserved");
  const keptAuditConflict = await prisma.openConflict.findUniqueOrThrow({ where: { id: "oc-audit" } });
  assert.equal(keptAuditConflict.status, "open", "non-payoff source conflict must be preserved");
  assert.equal(await prisma.openConflict.count({ where: { novelId: "novel-zero" } }), 3, "repeated zero-progress sync must not create duplicate conflicts");

  // 2: High chapter orders are blank, lower chapter order has valid prose -> effective progress is the lower written chapter
  await prisma.novel.create({ data: { id: "novel-blank-high", title: "高章空白测试书" } });
  await prisma.chapter.createMany({
    data: [
      { id: "bh-1", novelId: "novel-blank-high", order: 1, title: "第一章", content: "第一章正文" },
      { id: "bh-2", novelId: "novel-blank-high", order: 2, title: "第二章", content: "第二章正文" },
      { id: "bh-5", novelId: "novel-blank-high", order: 5, title: "第五章", content: "   " },
      { id: "bh-6", novelId: "novel-blank-high", order: 6, title: "第六章", content: "" },
    ],
  });
  await prisma.payoffLedgerItem.create({
    data: {
      id: "bh-p1",
      novelId: "novel-blank-high",
      ledgerKey: "bh_ch3",
      title: "第三章伏笔",
      summary: "第3章兑现",
      scopeType: "book",
      currentStatus: "overdue",
      targetStartChapterOrder: 1,
      targetEndChapterOrder: 3,
      sourceRefsJson: "[]",
      evidenceJson: "[]",
      riskSignalsJson: "[]",
    },
  });
  const plainService = new PayoffLedgerSyncService(async () => null);
  const bhRead = await plainService.getPayoffLedger("novel-blank-high", { syncIfMissing: false });
  assert.equal(bhRead.summary.overdueCount, 0, "effective progress is chapter 2 so ch3 payoff is not overdue");
  assert.equal(bhRead.items[0].currentStatus, "pending_payoff");

  // 4: Real overdue payoff + progress query fails (unknown progress) -> MUST keep trusted overdue status (NOT reset to chapter 0!)
  await prisma.novel.create({ data: { id: "novel-unknown", title: "未知进度测试书" } });
  await prisma.chapter.create({
    data: { id: "uk-5", novelId: "novel-unknown", order: 5, title: "第五章", content: "第五章正文" },
  });
  await prisma.payoffLedgerItem.create({
    data: {
      id: "uk-p1",
      novelId: "novel-unknown",
      ledgerKey: "uk_real_overdue",
      title: "真实已逾期伏笔",
      summary: "应在第3章兑现，现已到第5章",
      scopeType: "book",
      currentStatus: "overdue",
      targetStartChapterOrder: 1,
      targetEndChapterOrder: 3,
      statusReason: "已推进至第5章仍未兑现",
      sourceRefsJson: "[]",
      evidenceJson: "[]",
      riskSignalsJson: "[]",
    },
  });
  const origFindMany = prisma.chapter.findMany.bind(prisma.chapter);
  prisma.chapter.findMany = async (args) => {
    if (args?.where?.novelId === "novel-unknown") {
      throw new Error("simulated DB progress query failure");
    }
    return origFindMany(args);
  };
  try {
    const unknownFallback = await plainService.syncLedger("novel-unknown", {});
    assert.equal(unknownFallback.summary.overdueCount, 1, "unknown progress on query failure must preserve real overdue status instead of coercing to chapter 0");
    assert.equal(unknownFallback.items[0].currentStatus, "overdue");
    assert.equal(
      unknownFallback.items[0].riskSignals.some((signal) => signal.code === "sync_stale"),
      true,
      "immediate fallback response must already include sync_stale risk signal",
    );
    const dbRowAfterFail = await prisma.payoffLedgerItem.findUniqueOrThrow({ where: { id: "uk-p1" } });
    assert.match(dbRowAfterFail.riskSignalsJson ?? "", /sync_stale/, "sync failure must record stale signal");
  } finally {
    prisma.chapter.findMany = origFindMany;
  }

  // 5: Model sync fails AFTER progress is confirmed (known chapter 5) -> keeps previous items with stale signal and accurate chapter-5 overdue projection
  promptRunner.setPromptRunnerLLMFactoryForTests(async () => {
    throw new Error("simulated LLM outage");
  });
  try {
    const modelFailFallback = await plainService.syncLedger("novel-unknown", {});
    assert.equal(modelFailFallback.summary.overdueCount, 1, "model failure with confirmed chapter 5 progress must keep accurate overdue projection");
    assert.equal(modelFailFallback.items[0].currentStatus, "overdue");
  } finally {
    promptRunner.setPromptRunnerLLMFactoryForTests(undefined);
  }

  // 8 (P2-03a): Concurrent update to paid_off while zero-progress reconciliation is waiting on outline read
  // MUST NOT be overwritten back to pending_payoff.
  await prisma.novel.create({ data: { id: "novel-concurrent-paid", title: "并发兑现测试书" } });
  await prisma.chapter.create({
    data: { id: "cp-1", novelId: "novel-concurrent-paid", order: 1, title: "第一章", content: "" },
  });
  await prisma.payoffLedgerItem.create({
    data: {
      id: "cp-p1",
      novelId: "novel-concurrent-paid",
      ledgerKey: "cp_payoff_1",
      title: "并发兑现伏笔",
      summary: "第3章目标",
      scopeType: "book",
      currentStatus: "overdue",
      targetStartChapterOrder: 1,
      targetEndChapterOrder: 3,
      statusReason: "旧误标逾期",
      sourceRefsJson: "[]",
      evidenceJson: "[]",
      riskSignalsJson: "[]",
    },
  });
  const concurrentService = new PayoffLedgerSyncService(async () => {
    // Simulate another writer marking this payoff as paid_off while syncLedger awaits outline read
    await prisma.payoffLedgerItem.update({
      where: { id: "cp-p1" },
      data: { currentStatus: "paid_off", statusReason: "已在并发同步中兑现" },
    });
    return {
      source: "outline",
      plans: [{ title: "计划伏笔", chapterOrder: 3 }],
    };
  });
  const concurrentResp = await concurrentService.syncLedger("novel-concurrent-paid", {});
  const cpRowAfter = await prisma.payoffLedgerItem.findUniqueOrThrow({ where: { id: "cp-p1" } });
  assert.equal(cpRowAfter.currentStatus, "paid_off", "P2-03a: zero-progress reconciliation must not overwrite concurrent paid_off status");
  assert.equal(concurrentResp.items[0].currentStatus, "paid_off");

  // 9 (P2-03b): After zero-progress heal sets '当前尚未写出正文' reason, resuming writing to chapter 8
  // for a targetEndChapterOrder=5 payoff must show overdue AND refresh statusReason to match chapter 8.
  await prisma.novel.create({ data: { id: "novel-resume-write", title: "恢复写作原因刷新测试书" } });
  await prisma.chapter.create({
    data: { id: "rw-1", novelId: "novel-resume-write", order: 1, title: "第一章", content: "" },
  });
  await prisma.payoffLedgerItem.create({
    data: {
      id: "rw-p1",
      novelId: "novel-resume-write",
      ledgerKey: "rw_payoff_ch5",
      title: "第五章兑现伏笔",
      summary: "第5章兑现",
      scopeType: "book",
      currentStatus: "overdue",
      targetStartChapterOrder: 1,
      targetEndChapterOrder: 5,
      statusReason: "历史误标逾期",
      sourceRefsJson: "[]",
      evidenceJson: "[]",
      riskSignalsJson: "[]",
    },
  });
  await outlineService.syncLedger("novel-resume-write", {});
  const rwHealed = await prisma.payoffLedgerItem.findUniqueOrThrow({ where: { id: "rw-p1" } });
  assert.equal(rwHealed.currentStatus, "pending_payoff");
  assert.match(rwHealed.statusReason ?? "", /尚未写出正文/);

  // Now author writes up to chapter 8
  await prisma.chapter.create({
    data: { id: "rw-8", novelId: "novel-resume-write", order: 8, title: "第八章", content: "第八章完整正文内容" },
  });
  const rwResumed = await plainService.getPayoffLedger("novel-resume-write", { syncIfMissing: false });
  assert.equal(rwResumed.summary.overdueCount, 1);
  assert.equal(rwResumed.items[0].currentStatus, "overdue");
  assert.doesNotMatch(rwResumed.items[0].statusReason ?? "", /尚未写出正文/, "P2-03b: statusReason must not keep stale zero-progress message after writing resumes");
  assert.match(rwResumed.items[0].statusReason ?? "", /第 8 章/, "P2-03b: statusReason must reflect actual chapter 8 progress");
  `);
});
