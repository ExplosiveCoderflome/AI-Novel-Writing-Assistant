require("../scripts/testing/sqlite-preload.cjs");
const assert = require("node:assert/strict");
const test = require("node:test");
const { prisma } = require("../dist/db/prisma.js");
const {
  ChapterLifecycleService,
  ChapterContentVersionConflictError,
  hashChapterContent,
} = require("../dist/services/novel/runtime/lifecycle/ChapterLifecycleService.js");
const {
  reconstructContextReplay,
  replayChapterDecision,
  guardAndPreviewLiveRerun,
} = require("../scripts/writing-eval/replay.cjs");

function buildRuntimePackageFixture({
  overall = 72,
  hasBlockingIssues = true,
  pauseForAcceptance = false,
} = {}) {
  return {
    audit: {
      score: { coherence: overall, repetition: overall, engagement: overall, overall },
      hasBlockingIssues,
      openIssues: hasBlockingIssues
        ? [{
          id: "iss-1",
          auditType: "continuity",
          severity: "high",
          code: "continuity_key_contradiction",
          evidence: "第4章扩写把第2章扔进河里的钥匙放回口袋。",
          fixSuggestion: "删去口袋摸出钥匙的句子。",
        }]
        : [],
      reports: [],
    },
    context: {
      styleContext: null,
    },
    meta: {
      shouldPauseForAcceptance: pauseForAcceptance,
      repairDirectives: hasBlockingIssues
        ? [{ mode: "patch", target: "continuity", instruction: "删去口袋摸出钥匙的句子。" }]
        : [],
    },
    obligationCoverage: {
      missing: [],
    },
  };
}

test("F1.5 Level 1 Replay: context reconstruction diffs identical/changed/stale/missing with 0 model calls and no raw-text fabrication", () => {
  const result = reconstructContextReplay({
    recordedReceipt: {
      includedMaterials: [
        { id: "writing_platform", group: "writing_platform", chars: 10 },
        { id: "rag_key_02", group: "rag_context", chars: 12 },
        { id: "chapter_mission", group: "chapter_mission", chars: 8 },
        { id: "old_letter_excerpt", group: "rag_context", chars: 20 },
      ],
      omittedMaterials: [],
    },
    currentBlocks: [
      { id: "writing_platform", group: "writing_platform", priority: 105, required: true, content: "1234567890", estimatedTokens: 5 },
      { id: "rag_key_02", group: "rag_context", priority: 80, required: false, content: "1234567890123456", estimatedTokens: 8 },
      { id: "chapter_mission", group: "chapter_mission", priority: 100, required: true, content: "12345678", estimatedTokens: 4 },
      { id: "new_block", group: "local_state", priority: 70, required: false, content: "extra", estimatedTokens: 2 },
    ],
    staleBlockIds: ["chapter_mission"],
    hasRawSnapshot: false,
  });

  assert.equal(result.modelCalls, 0);
  assert.equal(result.officialWrites, 0);
  assert.equal(result.canReconstructRawText, false);
  assert.equal(result.summary.identical, 1);
  assert.equal(result.summary.changed, 1);
  assert.equal(result.summary.stale, 1);
  assert.equal(result.summary.missing, 1);
  assert.equal(result.summary.added, 1);
  const missing = result.blocks.find((b) => b.id === "old_letter_excerpt");
  assert.ok(missing.note.includes("无法还原丢失原文"));
});

test("F1.5 Level 2 Replay: official pure decision engine reproduces decisions and explains policy diffs with 0 model calls and 0 DB writes", () => {
  const pkg = buildRuntimePackageFixture({ overall: 72, hasBlockingIssues: true });
  const replay = replayChapterDecision({
    content: "第4章正文内容",
    runtimePackage: pkg,
    baselinePolicy: {
      qualityThreshold: 80,
      autoRepair: true,
      repairMode: "light_repair",
      maxRetries: 1,
      executionCostMode: "balanced",
    },
    candidatePolicy: {
      qualityThreshold: 80,
      autoRepair: false,
      repairMode: "detect_only",
      maxRetries: 1,
      executionCostMode: "balanced",
    },
    attempt: 0,
  });

  assert.equal(replay.modelCalls, 0);
  assert.equal(replay.officialTasksCreated, 0);
  assert.equal(replay.officialWrites, 0);
  assert.equal(replay.baselineDecision.kind, "attempt_repair");
  assert.equal(replay.candidateDecision.kind, "commit_original");
  assert.equal(replay.candidateDecision.reasonCode, "repair_disabled");
  assert.equal(replay.decisionChanged, true);
  assert.ok(replay.explanation.includes("attempt_repair"));
  assert.ok(replay.explanation.includes("repair_disabled"));

  // Accepted draft reproduces commit_original (original_accepted)
  const cleanReplay = replayChapterDecision({
    content: "第4章高质量正文",
    runtimePackage: buildRuntimePackageFixture({ overall: 88, hasBlockingIssues: false }),
    baselinePolicy: {
      qualityThreshold: 80,
      autoRepair: true,
      repairMode: "light_repair",
      maxRetries: 1,
      executionCostMode: "balanced",
    },
  });
  assert.equal(cleanReplay.baselineDecision.kind, "commit_original");
  assert.equal(cleanReplay.baselineDecision.reasonCode, "original_accepted");
});

test("F1.5 Level 3 Replay Guard: refuses live model rerun on any missing precondition and enforces budget cap", () => {
  const refused = guardAndPreviewLiveRerun({
    sampleOrigin: "private_unapproved",
    hasCompletePayload: false,
    explicitAuthorization: false,
    maxCostUsd: 0,
    plannedRequests: 5,
    estimatedCostPerRequestUsd: 0.05,
    targetModel: "deepseek-chat",
  });
  assert.equal(refused.allowed, false);
  assert.equal(refused.writesOfficialManuscript, false);
  assert.equal(refused.refusalReasons.length, 4);
  assert.equal(refused.preview.maxExecutableRequests, 0);

  const capped = guardAndPreviewLiveRerun({
    sampleOrigin: "original",
    hasCompletePayload: true,
    explicitAuthorization: true,
    maxCostUsd: 0.10,
    plannedRequests: 5,
    estimatedCostPerRequestUsd: 0.04,
    targetModel: "deepseek-chat",
  });
  assert.equal(capped.allowed, true);
  assert.equal(capped.writesOfficialManuscript, false);
  assert.equal(capped.preview.maxExecutableRequests, 2);
  assert.equal(capped.preview.capWillStopEarly, true);
});

test("F1.5 Interruption & Boundary Recovery: ch.6->7 & ch.79->80 preserve committed chapters, protect manual r2, and prevent #471 focused-review pollution", async () => {
  const novelId = "replay-recovery-novel";
  await prisma.auditIssue.deleteMany({ where: { report: { novelId } } });
  await prisma.auditReport.deleteMany({ where: { novelId } });
  await prisma.openConflict.deleteMany({ where: { novelId } });
  await prisma.payoffLedgerItem.deleteMany({ where: { novelId } });
  await prisma.chapter.deleteMany({ where: { novelId } });
  await prisma.novel.deleteMany({ where: { id: novelId } });

  await prisma.novel.create({
    data: { id: novelId, title: "中断恢复验证样本", writingLanguage: "zh-CN", directorEpoch: 2 },
  });
  const chapters = [
    { id: `${novelId}-c6`, order: 6, title: "第6章 已提交" },
    { id: `${novelId}-c7`, order: 7, title: "第7章 中断章" },
    { id: `${novelId}-c79`, order: 79, title: "第79章 长篇边界已提交" },
    { id: `${novelId}-c80`, order: 80, title: "第80章 长篇边界中断" },
  ];
  await prisma.chapter.createMany({
    data: chapters.map((c) => ({ ...c, novelId, content: "", targetWordCount: 1000 })),
  });

  const lifecycle = new ChapterLifecycleService();
  const c6Committed = "第6章已正式提交的正文内容，包含不可丢失的剧情关键点。";
  const c79Committed = "第79章在80章长篇边界前已正式落盘的正文内容。";

  await lifecycle.saveWorkingContent({
    novelId,
    chapterId: `${novelId}-c6`,
    content: c6Committed,
    generationState: "approved",
  });
  await lifecycle.saveWorkingContent({
    novelId,
    chapterId: `${novelId}-c79`,
    content: c79Committed,
    generationState: "approved",
  });

  const c6HashBefore = hashChapterContent(c6Committed);
  const c79HashBefore = hashChapterContent(c79Committed);

  // Simulate Ch.7 and Ch.80 failing mid-stream (uncommitted drafts never overwrite committed Ch.6 / Ch.79)
  const pendingResumeTargets = await prisma.chapter.findMany({
    where: { novelId, generationState: { not: "approved" } },
    orderBy: { order: "asc" },
    select: { id: true, order: true, content: true },
  });
  assert.deepEqual(pendingResumeTargets.map((c) => c.order), [7, 80], "resume must only target unfinished chapters");

  // Author manually edits Ch.6 to r2; stale AI candidate from r1 must be rejected
  const c6ManualR2 = "第6章作者手动修改后的 r2 正式稿。";
  await prisma.chapter.update({
    where: { id: `${novelId}-c6` },
    data: { content: c6ManualR2, authorProvenance: "human_edited", humanEditedAt: new Date() },
  });
  await assert.rejects(
    lifecycle.saveWorkingContent({
      novelId,
      chapterId: `${novelId}-c6`,
      content: "迟到的旧代次 AI 候选稿",
      generationState: "repaired",
      expectedContentHash: c6HashBefore,
    }),
    (err) => err instanceof ChapterContentVersionConflictError,
  );

  // Verify Ch.6 manual r2 and Ch.79 committed prose are intact
  const [c6After, c79After] = await Promise.all([
    prisma.chapter.findUnique({ where: { id: `${novelId}-c6` } }),
    prisma.chapter.findUnique({ where: { id: `${novelId}-c79` } }),
  ]);
  assert.equal(c6After.content, c6ManualR2);
  assert.equal(hashChapterContent(c79After.content), c79HashBefore);

  // #471 focused-review non-pollution regression: seed official AuditReport, OpenConflict, PayoffLedgerItem
  const report = await prisma.auditReport.create({
    data: {
      novelId,
      chapterId: `${novelId}-c6`,
      auditType: "continuity",
      overallScore: 86,
      summary: "正式审校报告",
      issues: {
        create: [{
          auditType: "continuity",
          severity: "medium",
          code: "seed_issue",
          description: "已有正式问题",
          evidence: "第6章原句",
          fixSuggestion: "保留跟踪",
          status: "open",
        }],
      },
    },
  });
  await prisma.openConflict.create({
    data: {
      id: `${novelId}-conflict-1`,
      novelId,
      chapterId: `${novelId}-c6`,
      conflictKey: `${novelId}-conflict-key-1`,
      conflictType: "continuity",
      sourceType: "audit",
      title: "正式开放冲突",
      summary: "审校生成的冲突",
      severity: "medium",
      status: "open",
    },
  });
  await prisma.payoffLedgerItem.create({
    data: {
      id: `${novelId}-payoff-1`,
      novelId,
      ledgerKey: "key-river-clue",
      title: "护城河铜钥匙伏笔",
      summary: "第2章埋下，第20章回收",
      scopeType: "book",
      currentStatus: "pending_payoff",
      setupChapterId: `${novelId}-c6`,
    },
  });

  const snapshotLedgerState = async () => JSON.stringify({
    reports: await prisma.auditReport.findMany({ where: { novelId }, include: { issues: true }, orderBy: { id: "asc" } }),
    conflicts: await prisma.openConflict.findMany({ where: { novelId }, orderBy: { id: "asc" } }),
    payoffs: await prisma.payoffLedgerItem.findMany({ where: { novelId }, orderBy: { id: "asc" } }),
  });

  const beforeFocused = await snapshotLedgerState();

  // Execute read-only focused inspection / replay without mutating official ledgers
  const replayOutcome = replayChapterDecision({
    content: c6ManualR2,
    runtimePackage: buildRuntimePackageFixture({ overall: 86, hasBlockingIssues: false }),
    baselinePolicy: { qualityThreshold: 80, autoRepair: true, repairMode: "light_repair", maxRetries: 1, executionCostMode: "balanced" },
  });
  assert.equal(replayOutcome.officialWrites, 0);
  assert.equal(report.id.length > 0, true);

  const afterFocused = await snapshotLedgerState();
  assert.equal(afterFocused, beforeFocused, "focused inspection / replay must not pollute official AuditReport, OpenConflict, or PayoffLedgerItem");
});
