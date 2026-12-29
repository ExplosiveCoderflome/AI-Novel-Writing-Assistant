const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

function runScenario(name, bodySource) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), `acceptance-consistency-${name}-`));
  const dbPath = path.join(directory, "test.db");
  const script = String.raw`
const assert = require("node:assert/strict");
const { prisma } = require("./dist/db/prisma");
const { ensureRuntimeDatabaseReady } = require("./dist/db/runtimeMigrations");
const { ChapterAcceptanceAssessmentService } = require("./dist/services/novel/runtime/ChapterAcceptanceAssessmentService");
const { ChapterQualityGateService } = require("./dist/services/novel/runtime/ChapterQualityGateService");
const { ChapterContentFinalizationService } = require("./dist/services/novel/runtime/ChapterContentFinalizationService");
const { ChapterLifecycleService } = require("./dist/services/novel/runtime/lifecycle");
const { openConflictService } = require("./dist/services/state/OpenConflictService");

function createStubAssessmentOutput(overrides = {}) {
  return {
    status: "repairable",
    score: { coherence: 68, pacing: 74, repetition: 80, engagement: 72, voice: 78, overall: 74 },
    summary: "存在跨章时间线冲突需要定向修复。",
    blockingIssues: [{
      severity: "high",
      category: "continuity",
      code: "timeline_conflict",
      evidence: "上一章已是深夜，本章开场突然变成正午。",
      fixSuggestion: "将本章开场时间改为次日清晨或承接深夜场景。",
    }],
    repairDirectives: [{
      mode: "patch",
      target: "continuity",
      instruction: "修正开场时间承接。",
      issueCode: "timeline_conflict",
    }],
    missingObligations: [],
    repairability: "patchable_obligation_gap",
    decisionReason: "存在明确可局部修补的连续性冲突。",
    riskTags: ["timeline_conflict"],
    assetSyncRecommendation: { priority: "normal", reason: "sync", requiresFullPayoffReconcile: false },
    continuePolicy: "repair_once",
    ...overrides,
  };
}

function createServices(assessOutputFactory, options = {}) {
  let assessCalls = 0;
  let buildReplanCalls = 0;
  const acceptanceService = new ChapterAcceptanceAssessmentService();
  acceptanceService.prepareExecution = undefined;
  acceptanceService.getCacheIdentity = async () => options.cacheIdentity ?? null;
  acceptanceService.invokeAssessment = async (input) => {
    assessCalls += 1;
    return assessOutputFactory(input, assessCalls);
  };
  const qualityGateService = new ChapterQualityGateService({
    acceptanceAssessmentService: acceptanceService,
  });
  const lifecycleService = new ChapterLifecycleService();
  const finalizer = new ChapterContentFinalizationService({
    qualityGateService,
    artifactSyncService: {
      syncChapterArtifacts: async () => ({ status: "completed", contentHash: "h", completedArtifacts: [] }),
    },
    plannerService: {
      shouldTriggerReplanFromAudit: () => false,
      buildReplanRecommendation: () => {
        buildReplanCalls += 1;
        return { recommended: false, reason: "", blockingIssueIds: [], affectedChapterOrders: [] };
      },
    },
    agentRuntime: { finishChapterGenRun: async () => undefined },
    timelineFinalizer: { finalizeCurrentContent: async () => ({ checkpointWritten: true }) },
    lifecycleService,
  });
  return {
    finalizer,
    qualityGateService,
    getAssessCalls: () => assessCalls,
    getBuildReplanCalls: () => buildReplanCalls,
  };
}

function createContextPackage(chapter) {
  return {
    chapter: { id: chapter.id, order: chapter.order, title: chapter.title },
    openAuditIssues: [],
    openConflicts: [],
    pendingReviewProposalCount: 0,
    nextAction: "write",
  };
}

(async () => {
  await ensureRuntimeDatabaseReady();
  await prisma.novel.create({ data: { id: "novel-1", title: "验收一致性测试书" } });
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
    cwd: path.resolve(__dirname, "..", ".."),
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

test("B01/B02/B03: delayed acceptance persistence returns real DB report/issue IDs, refreshed open conflicts, preserves candidate isolation, and fences stale commits", () => {
  runScenario("b01-b02-b03", String.raw`
  // B01: manual generation with assertExecutionOwnership defers persistence until commit,
  // and returned runtimePackage must contain real DB report/issue IDs + refreshed openConflicts
  // while keeping non-persisted prose diagnostics distinct.
  const ch1 = await prisma.chapter.create({
    data: {
      id: "ch-b01",
      novelId: "novel-1",
      order: 1,
      title: "第一章",
      content: "正午的阳光洒在街上，他突然笑了。他突然笑了。他突然笑了。他突然笑了。",
      chapterStatus: "generating",
    },
  });
  const s1 = createServices(() => createStubAssessmentOutput());
  let listOpenConflictsCalls = 0;
  let outerReportFindManyCalls = 0;
  const origListOpenConflicts = openConflictService.listOpenConflicts.bind(openConflictService);
  const origAuditReportFindMany = prisma.auditReport.findMany.bind(prisma.auditReport);
  openConflictService.listOpenConflicts = async (...args) => {
    listOpenConflictsCalls += 1;
    return origListOpenConflicts(...args);
  };
  prisma.auditReport.findMany = async (...args) => {
    outerReportFindManyCalls += 1;
    return origAuditReportFindMany(...args);
  };
  let res1;
  try {
    res1 = await s1.finalizer.finalizeChapterContent({
      novelId: "novel-1",
      chapterId: ch1.id,
      request: {},
      contextPackage: createContextPackage(ch1),
      content: ch1.content,
      runId: null,
      startMs: null,
      assertExecutionOwnership: async () => undefined,
    });
  } finally {
    openConflictService.listOpenConflicts = origListOpenConflicts;
    prisma.auditReport.findMany = origAuditReportFindMany;
  }
  assert.equal(s1.getBuildReplanCalls(), 1, "B01/P2-3: manual stream finalizeChapterContent must assemble runtimePackage only once");
  assert.equal(listOpenConflictsCalls, 2, "B01/P2-3: openConflicts should only be read once by syncFromAuditReports and once by the single runtimePackage assembly");
  assert.equal(outerReportFindManyCalls, 0, "B01/P2-3: persistAcceptanceReports must return transaction-created reports directly without an outer findMany");
  assert.equal(s1.getAssessCalls(), 1, "B01: acceptance model must only be called once");
  const dbReports1 = await prisma.auditReport.findMany({
    where: { novelId: "novel-1", chapterId: ch1.id },
    include: { issues: { orderBy: { createdAt: "asc" } } },
  });
  assert.equal(dbReports1.length, 1, "B01: exactly one persisted continuity audit report");
  assert.equal(dbReports1[0].issues.length, 1);
  const dbReportId = dbReports1[0].id;
  const dbIssueId = dbReports1[0].issues[0].id;

  const returnedContinuityReport = res1.runtimePackage.audit.reports.find((r) => r.auditType === "continuity");
  assert.ok(returnedContinuityReport, "B01: continuity report must be present in runtimePackage");
  assert.equal(returnedContinuityReport.id, dbReportId, "B01: returned report ID must match persisted DB ID");
  assert.equal(returnedContinuityReport.issues[0].id, dbIssueId, "B01: returned report issue ID must match persisted DB ID");
  const returnedOpenIssue = res1.runtimePackage.audit.openIssues.find((i) => i.code === "timeline_conflict");
  assert.ok(returnedOpenIssue, "B01: openIssues must include timeline_conflict");
  assert.equal(returnedOpenIssue.id, dbIssueId, "B01: openIssues ID must be locatable in prisma.auditIssue");
  const lookedUpIssue = await prisma.auditIssue.findUnique({ where: { id: returnedOpenIssue.id } });
  assert.ok(lookedUpIssue, "B01: returned issue ID must resolve in DB for targeted repair");

  // Refreshed openConflicts must include the conflict created from the persisted audit report
  const dbConflicts1 = await prisma.openConflict.findMany({
    where: { novelId: "novel-1", chapterId: ch1.id, status: "open" },
  });
  assert.ok(dbConflicts1.length >= 1, "B01: persisting acceptance should create an open conflict");
  assert.ok(
    res1.runtimePackage.context.openConflicts.some((c) => c.id === dbConflicts1[0].id),
    "B01: returned runtimePackage.context.openConflicts must include newly persisted conflict",
  );

  // B02: pipeline deferred candidate evaluation (deferTerminalCommit=true) must NOT persist before commit,
  // and after commitFinalizedChapterContent the evaluation's runtimePackage must refresh to real DB IDs + conflicts.
  const ch2 = await prisma.chapter.create({
    data: {
      id: "ch-b02",
      novelId: "novel-1",
      order: 2,
      title: "第二章",
      content: "候选正文内容，剧情连贯但存在一个高风险连续性缺口。",
      chapterStatus: "generating",
    },
  });
  const s2 = createServices(() => createStubAssessmentOutput());
  const candidateEval = await s2.finalizer.finalizeChapterContent({
    novelId: "novel-1",
    chapterId: ch2.id,
    request: {},
    contextPackage: createContextPackage(ch2),
    content: ch2.content,
    runId: null,
    startMs: null,
    deferTerminalCommit: true,
  });
  assert.equal(
    await prisma.auditReport.count({ where: { chapterId: ch2.id } }),
    0,
    "B02: deferTerminalCommit=true must not persist candidate acceptance reports prematurely",
  );
  await s2.finalizer.commitFinalizedChapterContent({
    novelId: "novel-1",
    chapterId: ch2.id,
    request: {},
    contextPackage: createContextPackage(ch2),
    runId: null,
    startMs: null,
    evaluation: candidateEval,
  });
  assert.equal(s2.getAssessCalls(), 1, "B02: commit must not re-invoke acceptance model");
  const dbReports2 = await prisma.auditReport.findMany({
    where: { chapterId: ch2.id },
    include: { issues: true },
  });
  assert.equal(dbReports2.length, 1);
  assert.equal(
    candidateEval.runtimePackage.audit.reports.find((r) => r.auditType === "continuity")?.id,
    dbReports2[0].id,
    "B02: committed evaluation runtimePackage must refresh to persisted report ID",
  );
  assert.equal(
    candidateEval.runtimePackage.audit.openIssues.find((i) => i.code === "timeline_conflict")?.id,
    dbReports2[0].issues[0].id,
    "B02: committed evaluation openIssues must refresh to persisted issue ID",
  );
  const dbConflicts2 = await prisma.openConflict.findMany({
    where: { novelId: "novel-1", chapterId: ch2.id, status: "open" },
  });
  assert.ok(
    candidateEval.runtimePackage.context.openConflicts.some((c) => c.id === dbConflicts2[0].id),
    "B02: committed evaluation openConflicts must refresh after persistence",
  );

  // B03: stale acceptance commit for old prose must be rejected and never overwrite newer prose's reports
  const ch3 = await prisma.chapter.create({
    data: {
      id: "ch-b03",
      novelId: "novel-1",
      order: 3,
      title: "第三章",
      content: "旧正文版本A",
      chapterStatus: "generating",
    },
  });
  const s3 = createServices((input) => createStubAssessmentOutput({ summary: "验收:" + input.content }));
  const staleEval = await s3.finalizer.finalizeChapterContent({
    novelId: "novel-1",
    chapterId: ch3.id,
    request: {},
    contextPackage: createContextPackage(ch3),
    content: "旧正文版本A",
    runId: null,
    startMs: null,
    deferTerminalCommit: true,
    assertExecutionOwnership: async () => undefined,
  });
  // Newer prose replaces chapter content and commits its own report
  await prisma.chapter.update({ where: { id: ch3.id }, data: { content: "新正文版本B" } });
  const freshRes = await s3.finalizer.finalizeChapterContent({
    novelId: "novel-1",
    chapterId: ch3.id,
    request: {},
    contextPackage: createContextPackage(ch3),
    content: "新正文版本B",
    runId: null,
    startMs: null,
    assertExecutionOwnership: async () => undefined,
  });
  assert.ok(freshRes.runtimePackage.audit.reports.some((r) => r.summary === "验收:新正文版本B"));

  await assert.rejects(
    () => s3.finalizer.commitFinalizedChapterContent({
      novelId: "novel-1",
      chapterId: ch3.id,
      request: {},
      contextPackage: createContextPackage(ch3),
      runId: null,
      startMs: null,
      evaluation: staleEval,
      assertExecutionOwnership: async () => undefined,
    }),
    (err) => err && err.name === "ChapterContentVersionConflictError",
  );
  const dbReports3 = await prisma.auditReport.findMany({ where: { chapterId: ch3.id } });
  assert.equal(dbReports3.length, 1);
  assert.equal(dbReports3[0].summary, "验收:新正文版本B", "B03: stale commit must not overwrite fresh report");

  // B04 (P2-1): A cached result produced with persistAssessment=false (synthetic acceptance: IDs)
  // must be persisted to DB and return real DB report/issue IDs when a subsequent call requests persistAssessment=true,
  // without re-invoking the acceptance model.
  const ch4 = await prisma.chapter.create({
    data: {
      id: "ch-b04",
      novelId: "novel-1",
      order: 4,
      title: "第四章",
      content: "缓存命中后需要落库的正文版本。",
      chapterStatus: "generating",
    },
  });
  const s4 = createServices(() => createStubAssessmentOutput(), { cacheIdentity: "stable-identity-b04" });
  const unpersisted = await s4.qualityGateService.runAcceptanceGate({
    novelId: "novel-1",
    chapterId: ch4.id,
    contextPackage: createContextPackage(ch4),
    content: ch4.content,
    request: {},
    persistAssessment: false,
  });
  assert.equal(s4.getAssessCalls(), 1);
  assert.equal(await prisma.auditReport.count({ where: { chapterId: ch4.id } }), 0, "B04: persistAssessment=false must not write DB");
  assert.match(unpersisted.auditReports[0].id, /^acceptance:/, "B04: unpersisted report uses synthetic ID");

  const persistedFromCache = await s4.qualityGateService.runAcceptanceGate({
    novelId: "novel-1",
    chapterId: ch4.id,
    contextPackage: createContextPackage(ch4),
    content: ch4.content,
    request: {},
    persistAssessment: true,
  });
  assert.equal(s4.getAssessCalls(), 1, "B04: cache hit must NOT re-invoke acceptance model");
  const dbReports4 = await prisma.auditReport.findMany({
    where: { chapterId: ch4.id },
    include: { issues: { orderBy: { createdAt: "asc" } } },
  });
  assert.equal(dbReports4.length, 1, "B04: persistAssessment=true after unpersisted cache hit must persist report to DB");
  assert.equal(persistedFromCache.auditReports[0].id, dbReports4[0].id, "B04: returned report ID must be real DB ID, not synthetic");
  assert.equal(persistedFromCache.auditReports[0].issues[0].id, dbReports4[0].issues[0].id, "B04: returned issue ID must be real DB ID");
  assert.equal(
    await prisma.openConflict.count({ where: { novelId: "novel-1", chapterId: ch4.id, status: "open" } }) >= 1,
    true,
    "B04: persisting cached acceptance must also sync open conflicts",
  );

  // B04b (P2-04): Repeating persistAssessment=true for the same prose & acceptance must be idempotent
  // and keep the first call's report/issue IDs valid in DB.
  const firstReportId4 = persistedFromCache.auditReports[0].id;
  const firstIssueId4 = persistedFromCache.auditReports[0].issues[0].id;
  const persistedSecondTime = await s4.qualityGateService.runAcceptanceGate({
    novelId: "novel-1",
    chapterId: ch4.id,
    contextPackage: createContextPackage(ch4),
    content: ch4.content,
    request: {},
    persistAssessment: true,
  });
  assert.equal(s4.getAssessCalls(), 1, "B04b: second persisted call must still hit cache without re-invoking model");
  assert.equal(persistedSecondTime.auditReports[0].id, firstReportId4, "B04b: repeated persisted call must keep report ID stable");
  assert.equal(persistedSecondTime.auditReports[0].issues[0].id, firstIssueId4, "B04b: repeated persisted call must keep issue ID stable");
  assert.ok(
    await prisma.auditIssue.findUnique({ where: { id: firstIssueId4 } }),
    "B04b: issue ID returned by first persisted call must remain valid in DB",
  );

  // B05 (P2-02): Delayed acceptance commit must preserve styleReview rewrite decision & originalContent
  // across all 3 paths: adopt candidate, reject candidate (keep original), and repair failure.
  // B05a: Adopt candidate
  const ch5a = await prisma.chapter.create({
    data: { id: "ch-b05a", novelId: "novel-1", order: 5, title: "第五章", content: "修文后候选正文", chapterStatus: "generating" },
  });
  const s5a = createServices(() => createStubAssessmentOutput());
  const eval5a = await s5a.finalizer.finalizeChapterContent({
    novelId: "novel-1",
    chapterId: ch5a.id,
    request: {},
    contextPackage: createContextPackage(ch5a),
    content: ch5a.content,
    runId: null,
    startMs: null,
    deferTerminalCommit: true,
  });
  const passedGuard = { status: "passed", summary: "修文校验通过", attempts: 1, originalRiskScore: 70, finalRiskScore: 20 };
  eval5a.runtimePackage.styleReview = {
    ...eval5a.runtimePackage.styleReview,
    autoRewritten: true,
    originalContent: "修文前的原始正文",
    rewriteGuard: passedGuard,
  };
  await s5a.finalizer.commitFinalizedChapterContent({
    novelId: "novel-1",
    chapterId: ch5a.id,
    request: {},
    contextPackage: createContextPackage(ch5a),
    runId: null,
    startMs: null,
    evaluation: eval5a,
  });
  const dbReports5a = await prisma.auditReport.findMany({ where: { chapterId: ch5a.id }, include: { issues: true } });
  assert.equal(eval5a.runtimePackage.audit.reports[0].id, dbReports5a[0].id, "B05a: real DB report ID refreshed");
  assert.equal(eval5a.runtimePackage.styleReview.autoRewritten, true, "B05a: autoRewritten must be preserved after commit");
  assert.equal(eval5a.runtimePackage.styleReview.originalContent, "修文前的原始正文", "B05a: originalContent must be preserved after commit");
  assert.deepEqual(eval5a.runtimePackage.styleReview.rewriteGuard, passedGuard, "B05a: rewriteGuard must be preserved after commit");
  assert.equal(eval5a.runtimePackage.draft.generationState, "repaired", "B05a: draft generationState should remain repaired");

  // B05b: Reject candidate (keep original with rejected rewriteGuard)
  const ch5b = await prisma.chapter.create({
    data: { id: "ch-b05b", novelId: "novel-1", order: 6, title: "第六章", content: "保留的原稿正文", chapterStatus: "generating" },
  });
  const s5b = createServices(() => createStubAssessmentOutput());
  const eval5b = await s5b.finalizer.finalizeChapterContent({
    novelId: "novel-1",
    chapterId: ch5b.id,
    request: {},
    contextPackage: createContextPackage(ch5b),
    content: ch5b.content,
    runId: null,
    startMs: null,
    deferTerminalCommit: true,
  });
  const rejectedGuard = { status: "rejected", summary: "候选稿引入新问题，已回退保留原稿", attempts: 1, originalRiskScore: 55, finalRiskScore: 68 };
  eval5b.runtimePackage.styleReview = {
    ...eval5b.runtimePackage.styleReview,
    rewriteGuard: rejectedGuard,
  };
  await s5b.finalizer.commitFinalizedChapterContent({
    novelId: "novel-1",
    chapterId: ch5b.id,
    request: {},
    contextPackage: createContextPackage(ch5b),
    runId: null,
    startMs: null,
    evaluation: eval5b,
  });
  assert.equal(eval5b.runtimePackage.styleReview.autoRewritten, false);
  assert.equal(eval5b.runtimePackage.styleReview.originalContent, null);
  assert.deepEqual(eval5b.runtimePackage.styleReview.rewriteGuard, rejectedGuard, "B05b: rejected rewriteGuard must be preserved after commit");

  // B05c: Repair failure (no autoRewrite, failure rewriteGuard preserved if attached)
  const ch5c = await prisma.chapter.create({
    data: { id: "ch-b05c", novelId: "novel-1", order: 7, title: "第七章", content: "修文失败后保留的原稿", chapterStatus: "generating" },
  });
  const s5c = createServices(() => createStubAssessmentOutput());
  const eval5c = await s5c.finalizer.finalizeChapterContent({
    novelId: "novel-1",
    chapterId: ch5c.id,
    request: {},
    contextPackage: createContextPackage(ch5c),
    content: ch5c.content,
    runId: null,
    startMs: null,
    deferTerminalCommit: true,
  });
  const failedGuard = { status: "failed", summary: "修文执行失败，保留原稿继续流程", attempts: 1 };
  eval5c.runtimePackage.styleReview = {
    ...eval5c.runtimePackage.styleReview,
    rewriteGuard: failedGuard,
  };
  await s5c.finalizer.commitFinalizedChapterContent({
    novelId: "novel-1",
    chapterId: ch5c.id,
    request: {},
    contextPackage: createContextPackage(ch5c),
    runId: null,
    startMs: null,
    evaluation: eval5c,
  });
  assert.equal(eval5c.runtimePackage.styleReview.autoRewritten, false);
  assert.deepEqual(eval5c.runtimePackage.styleReview.rewriteGuard, failedGuard, "B05c: failed rewriteGuard must be preserved after commit");
  `);
});

test("B06: returning to an earlier draft restores its report and conflict without repeating assessment", () => {
  runScenario("cache-aba", String.raw`
  const chapter = await prisma.chapter.create({ data: {
    id: "aba", novelId: "novel-1", order: 1, title: "回到旧稿", content: "正文 A",
  } });
  const services = createServices(input => createStubAssessmentOutput({ summary: input.content }), { cacheIdentity: "same" });
  const check = async content => {
    await prisma.chapter.update({ where: { id: chapter.id }, data: { content } });
    const result = await services.qualityGateService.runAcceptanceGate({
      novelId: chapter.novelId, chapterId: chapter.id, request: {}, content, contextPackage: createContextPackage(chapter),
    });
    const report = result.auditReports[0];
    const issueId = report.issues[0].id;
    assert.equal(await prisma.auditReport.count({ where: { id: report.id, summary: content } }), 1);
    assert.equal(await prisma.openConflict.count({ where: { chapterId: chapter.id, status: "open", sourceIssueId: issueId } }), 1);
    return issueId;
  };
  await check("正文 A");
  await check("正文 B");
  const restored = await check("正文 A");
  assert.equal(await check("正文 A"), restored);
  assert.equal(services.getAssessCalls(), 2);
  `);
});

test("B07: an author save during manual repair review prevents stale reports, conflicts and approval", () => {
  runScenario("stale-repair", String.raw`
  const { ManualChapterStore } = require("./dist/services/novel/chapterEditor/persistence/ManualChapterStore");
  const { ChapterRepairStreamRuntime } = require("./dist/services/novel/runtime/repair/ChapterRepairStreamRuntime");
  const { hashChapterContent } = require("./dist/services/novel/runtime/lifecycle");
  const editor = new ManualChapterStore();
  const ch = await prisma.chapter.create({ data: {
    id: "repair", novelId: "novel-1", order: 1, title: "人工更新", content: "初稿",
  } });
  const services = createServices(async () => {
    await editor.updateChapter(ch.novelId, ch.id, { expectedContent: "修订稿 A", content: "作者稿 B" });
    await prisma.auditReport.create({ data: { id: "fresh", novelId: ch.novelId, chapterId: ch.id,
      auditType: "continuity", summary: "作者稿 B" } });
    return createStubAssessmentOutput({ summary: "修订稿 A" });
  });
  const runtime = new ChapterRepairStreamRuntime({
    lifecycleService: new ChapterLifecycleService(), contentFinalizationService: services.finalizer,
    artifactSyncService: { syncChapterArtifacts: async () => assert.fail("must not sync stale artifacts") },
  });
  await assert.rejects(runtime.finalizeRepairResult({
    novelId: ch.novelId, chapterId: ch.id, options: {}, content: "修订稿 A",
    expectedContentHash: hashChapterContent(ch.content), contextPackage: createContextPackage(ch), helpers: { writeFrame() {} },
  }), { name: "ChapterContentVersionConflictError" });
  const row = await prisma.chapter.findUniqueOrThrow({ where: { id: ch.id } });
  assert.equal(row.content, "作者稿 B");
  assert.equal(row.chapterStatus, "pending_review");
  assert.deepEqual((await prisma.auditReport.findMany({ where: { chapterId: ch.id } })).map(r => r.id), ["fresh"]);
  assert.equal(await prisma.openConflict.count({ where: { chapterId: ch.id } }), 0);
  `);
});
