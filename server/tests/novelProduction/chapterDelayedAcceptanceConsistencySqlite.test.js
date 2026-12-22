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
  `);
});
