const test = require("node:test");
const assert = require("node:assert/strict");

const { prisma } = require("../dist/db/prisma.js");
const promptRunner = require("../dist/prompting/core/promptRunner.js");
const { auditService } = require("../dist/services/audit/AuditService.js");
const { openConflictService } = require("../dist/services/state/OpenConflictService.js");
const { payoffLedgerSyncService } = require("../dist/services/payoff/PayoffLedgerSyncService.js");
const { plannerService } = require("../dist/services/planner/PlannerService.js");
const { GenerationContextAssembler } = require("../dist/services/novel/runtime/GenerationContextAssembler.js");
const { NovelCoreReviewService } = require("../dist/services/novel/novelCoreReviewService.js");
const { chapterQualityLoopService } = require("../dist/services/novel/quality/ChapterQualityLoopService.js");
const { directorAutomationLedgerEventService } = require("../dist/services/novel/director/runtime/DirectorAutomationLedgerEventService.js");
const novelCoreShared = require("../dist/services/novel/novelCoreShared.js");
const { ragServices } = require("../dist/services/rag/index.js");

function createAssembledContextPackage() {
  return {
    chapter: {
      id: "chapter-1",
      title: "第1章",
      order: 1,
      content: "章节正文",
      expectation: "推进冲突",
      supportingContextText: "",
    },
    plan: {
      id: "plan-1",
      chapterId: "chapter-1",
      planRole: "pressure",
      phaseLabel: "起势",
      title: "第1章计划",
      objective: "推进冲突",
      participants: ["主角"],
      reveals: [],
      riskNotes: [],
      mustAdvance: ["推进冲突"],
      mustPreserve: ["压迫感"],
      sourceIssueIds: [],
      replannedFromPlanId: null,
      hookTarget: "留下下一轮压力",
      rawPlanJson: null,
      scenes: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
    stateSnapshot: null,
    openConflicts: [],
    storyWorldSlice: null,
    characterRoster: [{
      id: "char-1",
      name: "主角",
      role: "主角",
      personality: "倔强",
      currentState: "受压",
      currentGoal: "翻盘",
    }],
    creativeDecisions: [],
    openAuditIssues: [],
    previousChaptersSummary: [],
    openingHint: "Recent openings: none.",
    continuation: {
      enabled: false,
      sourceType: null,
      sourceId: null,
      sourceTitle: "",
      systemRule: "",
      humanBlock: "",
      antiCopyCorpus: [],
    },
    styleContext: null,
    ledgerPendingItems: [],
    ledgerUrgentItems: [],
    ledgerOverdueItems: [],
    ledgerSummary: null,
    characterDynamics: {
      novelId: "novel-1",
      currentVolume: {
        id: "volume-1",
        title: "第一卷",
        sortOrder: 1,
        startChapterOrder: 1,
        endChapterOrder: 10,
        currentChapterOrder: 1,
      },
      summary: "第一卷需要建立压迫源。",
      pendingCandidateCount: 0,
      characters: [{
        characterId: "char-1",
        name: "主角",
        role: "主角",
        castRole: "lead",
        currentState: "受压",
        currentGoal: "翻盘",
        volumeRoleLabel: "破局者",
        volumeResponsibility: "撑住第一轮压迫并开始反击",
        isCoreInVolume: true,
        plannedChapterOrders: [1],
        appearanceCount: 1,
        lastAppearanceChapterOrder: 1,
        absenceSpan: 0,
        absenceRisk: "none",
        factionLabel: "主角方",
        stanceLabel: "反扑",
      }],
      relations: [],
      candidates: [],
      factionTracks: [],
      assignments: [],
    },
    bookContract: {
      title: "测试小说",
      genre: "都市",
      targetAudience: "新手向男频读者",
      sellingPoint: "高压开局",
      first30ChapterPromise: "尽快兑现压迫与反压",
      narrativePov: "limited-third-person",
      pacePreference: "fast",
      emotionIntensity: "high",
      toneGuardrails: [],
      hardConstraints: [],
    },
    macroConstraints: null,
    volumeWindow: {
      volumeId: "volume-1",
      sortOrder: 1,
      title: "第一卷",
      missionSummary: "建立压迫源",
      adjacentSummary: "无",
      pendingPayoffs: ["伏笔A"],
      softFutureSummary: "无",
    },
    chapterMission: {
      chapterId: "chapter-1",
      chapterOrder: 1,
      title: "第1章",
      objective: "推进冲突",
      expectation: "推进冲突",
      planRole: "pressure",
      hookTarget: "留下下一轮压力",
      mustAdvance: ["推进冲突"],
      mustPreserve: ["压迫感"],
      riskNotes: [],
    },
    chapterWriteContext: {
      bookContract: {
        title: "测试小说",
        genre: "都市",
        targetAudience: "新手向男频读者",
        sellingPoint: "高压开局",
        first30ChapterPromise: "尽快兑现压迫与反压",
        narrativePov: "limited-third-person",
        pacePreference: "fast",
        emotionIntensity: "high",
        toneGuardrails: [],
        hardConstraints: [],
      },
      macroConstraints: null,
      volumeWindow: {
        volumeId: "volume-1",
        sortOrder: 1,
        title: "第一卷",
        missionSummary: "建立压迫源",
        adjacentSummary: "无",
        pendingPayoffs: ["伏笔A"],
        softFutureSummary: "无",
      },
      chapterMission: {
        chapterId: "chapter-1",
        chapterOrder: 1,
        title: "第1章",
        objective: "推进冲突",
        expectation: "推进冲突",
        planRole: "pressure",
        hookTarget: "留下下一轮压力",
        mustAdvance: ["推进冲突"],
        mustPreserve: ["压迫感"],
        riskNotes: [],
      },
      nextAction: "write_chapter",
      chapterStateGoal: null,
      protectedSecrets: [],
      payoffDirectives: [],
      chapterBoundary: null,
      lengthBudget: null,
      scenePlan: null,
      participants: [{
        id: "char-1",
        name: "主角",
        role: "主角",
        personality: "倔强",
        currentState: "受压",
        currentGoal: "翻盘",
      }],
      characterBehaviorGuides: [{
        characterId: "char-1",
        name: "主角",
        role: "主角",
        castRole: "lead",
        volumeRoleLabel: "破局者",
        volumeResponsibility: "撑住第一轮压迫并开始反击",
        currentGoal: "翻盘",
        currentState: "受压",
        factionLabel: "主角方",
        stanceLabel: "反扑",
        relationStageLabels: [],
        relationRiskNotes: [],
        plannedChapterOrders: [1],
        absenceRisk: "none",
        absenceSpan: 0,
        isCoreInVolume: true,
        shouldPreferAppearance: true,
      }],
      activeRelationStages: [],
      pendingCandidateGuards: [],
      ledgerPendingItems: [],
      ledgerUrgentItems: [],
      ledgerOverdueItems: [],
      ledgerSummary: null,
      localStateSummary: "主角刚被压住。",
      openConflictSummaries: ["第一次反压尚未开始。"],
      recentChapterSummaries: [],
      openingAntiRepeatHint: "Recent openings: none.",
      styleConstraints: [],
      continuationConstraints: [],
      ragFacts: [],
    },
    chapterReviewContext: {
      marker: "shared-review-context",
    },
    chapterRepairContext: null,
    promptBudgetProfiles: [],
  };
}

test("manual review and manual audit pass assembled chapter review context into audit service", async () => {
  const originalChapterFindFirst = prisma.chapter.findFirst;
  const originalChapterUpdate = prisma.chapter.update;
  const originalQualityReportCreate = prisma.qualityReport.create;
  const originalBuildReplanRecommendation = plannerService.buildReplanRecommendation;
  const originalReplan = plannerService.replan;
  const originalAuditChapter = auditService.auditChapter;
  const originalAssemble = GenerationContextAssembler.prototype.assemble;

  const auditCalls = [];
  const chapterUpdateCalls = [];
  let replanCallCount = 0;
  prisma.chapter.findFirst = async () => ({
    id: "chapter-1",
    title: "第1章",
    content: "章节正文",
    novel: { title: "测试小说" },
  });
  prisma.chapter.update = async (payload) => {
    chapterUpdateCalls.push(payload);
    return null;
  };
  prisma.qualityReport.create = async () => null;
  plannerService.buildReplanRecommendation = () => ({
    recommended: true,
    action: "stop_for_replan",
    scope: "global_book",
    reason: "需要重新安排后续章节窗口。",
    blockingIssueIds: ["issue-review-replan"],
  });
  plannerService.replan = async () => {
    replanCallCount += 1;
    return null;
  };
  GenerationContextAssembler.prototype.assemble = async () => ({
    novel: { id: "novel-1", title: "测试小说" },
    chapter: { id: "chapter-1", title: "第1章", order: 1, content: "章节正文", expectation: "推进冲突" },
    contextPackage: createAssembledContextPackage(),
  });
  auditService.auditChapter = async (_novelId, _chapterId, scope, options = {}) => {
    auditCalls.push([scope, options.contextPackage?.chapterReviewContext?.marker]);
    return {
      score: {
        coherence: 85,
        repetition: 90,
        pacing: 82,
        voice: 81,
        engagement: 84,
        overall: 84,
      },
      issues: [],
      auditReports: [],
    };
  };

  try {
    const service = new NovelCoreReviewService();
    const reviewResult = await service.reviewChapter("novel-1", "chapter-1", {});
    await service.auditChapter("novel-1", "chapter-1", "plot", {});
    assert.deepEqual(auditCalls, [
      ["full", "shared-review-context"],
      ["plot", "shared-review-context"],
    ]);
    assert.equal(chapterUpdateCalls.length, 1);
    assert.equal(chapterUpdateCalls[0].where.id, "chapter-1");
    assert.equal(chapterUpdateCalls[0].data.generationState, "reviewed");
    assert.equal(chapterUpdateCalls[0].data.chapterStatus, "needs_repair");
    assert.equal(JSON.parse(chapterUpdateCalls[0].data.riskFlags).qualityLoop.recommendedAction, "replan");
    assert.equal(reviewResult.replanRecommendation.action, "stop_for_replan");
    assert.equal(reviewResult.qualityAssessment.recommendedAction, "replan");
    assert.equal(replanCallCount, 0);
  } finally {
    prisma.chapter.findFirst = originalChapterFindFirst;
    prisma.chapter.update = originalChapterUpdate;
    prisma.qualityReport.create = originalQualityReportCreate;
    plannerService.buildReplanRecommendation = originalBuildReplanRecommendation;
    plannerService.replan = originalReplan;
    auditService.auditChapter = originalAuditChapter;
    GenerationContextAssembler.prototype.assemble = originalAssemble;
  }
});

test("focused review returns guidance without mutating audit reports, conflicts, payoff ledger, or quality state", async () => {
  const originalChapterFindFirst = prisma.chapter.findFirst;
  const originalChapterUpdate = prisma.chapter.update;
  const originalNovelFindUnique = prisma.novel.findUnique;
  const originalQualityReportCreate = prisma.qualityReport.create;
  const originalTransaction = prisma.$transaction;
  const originalAuditReportDeleteMany = prisma.auditReport.deleteMany;
  const originalAuditReportCreate = prisma.auditReport.create;
  const originalStoryStateSnapshotFindFirst = prisma.storyStateSnapshot.findFirst;
  const originalBuildReplanRecommendation = plannerService.buildReplanRecommendation;
  const originalRecordAssessment = chapterQualityLoopService.recordAssessment;
  const originalSyncFromAuditReports = openConflictService.syncFromAuditReports;
  const originalSyncLedger = payoffLedgerSyncService.syncLedger;
  const originalAssemble = GenerationContextAssembler.prototype.assemble;
  const originalBuildContextBlock = ragServices.hybridRetrievalService.buildContextBlock;
  const originalRunStructuredPrompt = promptRunner.runStructuredPrompt;

  let chapterUpdateCount = 0;
  let qualityReportCount = 0;
  let replanCount = 0;
  let assessmentCount = 0;
  let transactionCount = 0;
  let auditReportDeleteCount = 0;
  let auditReportCreateCount = 0;
  let snapshotLookupCount = 0;
  let openConflictSyncCount = 0;
  let payoffLedgerSyncCount = 0;
  let capturedPromptInput = null;

  prisma.chapter.findFirst = async () => ({
    id: "chapter-1",
    title: "第1章",
    order: 1,
    content: "林默说：“这件事我们必须现在解决。”顾寒说：“这件事我们必须现在解决。”",
    novel: { title: "测试小说" },
  });
  prisma.novel.findUnique = async () => null;
  prisma.chapter.update = async () => {
    chapterUpdateCount += 1;
    return null;
  };
  prisma.qualityReport.create = async () => {
    qualityReportCount += 1;
    return null;
  };
  prisma.$transaction = async () => {
    transactionCount += 1;
    return null;
  };
  prisma.auditReport.deleteMany = async () => {
    auditReportDeleteCount += 1;
    return { count: 0 };
  };
  prisma.auditReport.create = async () => {
    auditReportCreateCount += 1;
    return null;
  };
  prisma.storyStateSnapshot.findFirst = async () => {
    snapshotLookupCount += 1;
    return null;
  };
  plannerService.buildReplanRecommendation = () => {
    replanCount += 1;
    return null;
  };
  chapterQualityLoopService.recordAssessment = async () => {
    assessmentCount += 1;
    return null;
  };
  openConflictService.syncFromAuditReports = async () => {
    openConflictSyncCount += 1;
    return null;
  };
  payoffLedgerSyncService.syncLedger = async () => {
    payoffLedgerSyncCount += 1;
    return null;
  };
  ragServices.hybridRetrievalService.buildContextBlock = async () => "";
  GenerationContextAssembler.prototype.assemble = async () => ({
    novel: { id: "novel-1", title: "测试小说" },
    chapter: {
      id: "chapter-1",
      title: "第1章",
      order: 1,
      content: "林默说：“这件事我们必须现在解决。”顾寒说：“这件事我们必须现在解决。”",
      expectation: "推进冲突",
    },
    contextPackage: {
      ...createAssembledContextPackage(),
      chapterReviewContext: null,
    },
  });
  promptRunner.runStructuredPrompt = async ({ promptInput }) => {
    capturedPromptInput = promptInput;
    return {
      output: {
        score: { coherence: 85, repetition: 76, pacing: 82, voice: 70, engagement: 84, overall: 79 },
        issues: [{
          severity: "medium",
          category: "voice",
          evidence: "林默与顾寒对白句式完全一致，缺少说话习惯区分。",
          evidenceQuote: "顾寒说：“这件事我们必须现在解决。”",
          fixSuggestion: "将顾寒的台词改为更简短克制的反问或指令。",
        }],
        auditReports: [{
          auditType: "character",
          overallScore: 70,
          summary: "两位角色对白趋同。",
          issues: [{
            severity: "medium",
            code: "voice_overlap",
            description: "林默与顾寒句式趋同",
            evidence: "两句台词完全相同",
            fixSuggestion: "拉开两人称谓与句式节奏。",
          }],
        }],
      },
    };
  };

  try {
    const service = new NovelCoreReviewService();
    const result = await service.reviewChapter("novel-1", "chapter-1", {
      focusRequest: "检查主要角色的说话方式是否过于相似",
    });

    assert.equal(capturedPromptInput.focusRequest, "检查主要角色的说话方式是否过于相似");
    assert.equal(result.qualityAssessment, null);
    assert.equal(result.replanRecommendation, null);
    assert.equal(result.score.voice, 70);
    assert.equal(result.issues.length, 1);
    assert.equal(result.issues[0].evidenceQuote, "顾寒说：“这件事我们必须现在解决。”");
    assert.equal(result.auditReports.length, 4);
    assert.ok(result.auditReports.every((report) => report.id.startsWith("ephemeral:chapter-1:")));
    assert.equal(chapterUpdateCount, 0);
    assert.equal(qualityReportCount, 0);
    assert.equal(replanCount, 0);
    assert.equal(assessmentCount, 0);
    assert.equal(transactionCount, 0);
    assert.equal(auditReportDeleteCount, 0);
    assert.equal(auditReportCreateCount, 0);
    assert.equal(snapshotLookupCount, 0);
    assert.equal(openConflictSyncCount, 0);
    assert.equal(payoffLedgerSyncCount, 0);

    // Direct read-only audit with empty content also stays in memory without touching persisted reports.
    const emptyReadOnly = await auditService.auditChapter("novel-1", "chapter-1", "full", {
      content: "   ",
      persist: false,
    });
    assert.equal(emptyReadOnly.auditReports.length, 4);
    assert.ok(emptyReadOnly.auditReports.every((report) => report.id.startsWith("ephemeral:chapter-1:")));
    assert.equal(transactionCount, 0);
    assert.equal(auditReportDeleteCount, 0);
    assert.equal(auditReportCreateCount, 0);
    assert.equal(openConflictSyncCount, 0);
    assert.equal(payoffLedgerSyncCount, 0);
  } finally {
    prisma.chapter.findFirst = originalChapterFindFirst;
    prisma.chapter.update = originalChapterUpdate;
    prisma.novel.findUnique = originalNovelFindUnique;
    prisma.qualityReport.create = originalQualityReportCreate;
    prisma.$transaction = originalTransaction;
    prisma.auditReport.deleteMany = originalAuditReportDeleteMany;
    prisma.auditReport.create = originalAuditReportCreate;
    prisma.storyStateSnapshot.findFirst = originalStoryStateSnapshotFindFirst;
    plannerService.buildReplanRecommendation = originalBuildReplanRecommendation;
    chapterQualityLoopService.recordAssessment = originalRecordAssessment;
    openConflictService.syncFromAuditReports = originalSyncFromAuditReports;
    payoffLedgerSyncService.syncLedger = originalSyncLedger;
    GenerationContextAssembler.prototype.assemble = originalAssemble;
    ragServices.hybridRetrievalService.buildContextBlock = originalBuildContextBlock;
    promptRunner.runStructuredPrompt = originalRunStructuredPrompt;
  }
});

test("manual recheck keeps local quality findings as continuable debt", async () => {
  const originalChapterFindFirst = prisma.chapter.findFirst;
  const originalChapterUpdate = prisma.chapter.update;
  const originalQualityReportCreate = prisma.qualityReport.create;
  const originalBuildReplanRecommendation = plannerService.buildReplanRecommendation;
  const originalAuditChapter = auditService.auditChapter;
  const originalAssemble = GenerationContextAssembler.prototype.assemble;
  const originalRecordQualityLoopAssessment = directorAutomationLedgerEventService.recordQualityLoopAssessment;

  const chapterUpdateCalls = [];
  prisma.chapter.findFirst = async () => ({
    id: "chapter-1",
    order: 1,
    title: "第1章",
    content: "已保存正文",
    riskFlags: null,
    repairHistory: null,
    chapterStatus: "completed",
    generationState: "approved",
    novel: { title: "测试小说" },
  });
  prisma.chapter.update = async (payload) => {
    chapterUpdateCalls.push(payload);
    return null;
  };
  prisma.qualityReport.create = async () => null;
  plannerService.buildReplanRecommendation = () => ({
    recommended: true,
    action: "local_patch_plan",
    scope: "local_window",
    reason: "只需修复本章推进。",
    blockingIssueIds: ["issue-local"],
  });
  GenerationContextAssembler.prototype.assemble = async () => ({
    novel: { id: "novel-1", title: "测试小说" },
    chapter: { id: "chapter-1", title: "第1章", order: 1, content: "已保存正文", expectation: "推进冲突" },
    contextPackage: createAssembledContextPackage(),
  });
  auditService.auditChapter = async () => ({
    score: {
      coherence: 72,
      repetition: 82,
      pacing: 66,
      voice: 80,
      engagement: 68,
      overall: 69,
    },
    issues: [{
      severity: "high",
      category: "pacing",
      evidence: "本章结尾没有形成有效推进。",
      fixSuggestion: "补足本章结果。",
    }],
    auditReports: [],
  });
  directorAutomationLedgerEventService.recordQualityLoopAssessment = async () => null;

  try {
    const service = new NovelCoreReviewService();
    const result = await service.reviewChapter("novel-1", "chapter-1", { content: "修改后的正文" });

    assert.equal(result.qualityAssessment.recommendedAction, "patch_repair");
    assert.equal(chapterUpdateCalls.length, 1);
    const qualityLoop = JSON.parse(chapterUpdateCalls[0].data.riskFlags).qualityLoop;
    assert.equal(qualityLoop.source, "repair_recheck");
    assert.equal(qualityLoop.terminalAction, "defer_and_continue");
    assert.equal(chapterUpdateCalls[0].data.chapterStatus, "completed");
    assert.equal(chapterUpdateCalls[0].data.generationState, "approved");

    plannerService.buildReplanRecommendation = () => ({
      recommended: false,
      action: "continue_with_warning",
      scope: "local_window",
      reason: "可以继续。",
      blockingIssueIds: [],
    });
    auditService.auditChapter = async () => ({
      score: {
        coherence: 90,
        repetition: 90,
        pacing: 88,
        voice: 88,
        engagement: 90,
        overall: 90,
      },
      issues: [],
      auditReports: [],
    });
    const passed = await service.reviewChapter("novel-1", "chapter-1", { content: "通过复审的正文" });
    assert.equal(passed.qualityAssessment.recommendedAction, "continue");
    const clearedLoop = JSON.parse(chapterUpdateCalls[1].data.riskFlags).qualityLoop;
    assert.equal(Object.hasOwn(clearedLoop, "terminalAction"), false);
  } finally {
    prisma.chapter.findFirst = originalChapterFindFirst;
    prisma.chapter.update = originalChapterUpdate;
    prisma.qualityReport.create = originalQualityReportCreate;
    plannerService.buildReplanRecommendation = originalBuildReplanRecommendation;
    auditService.auditChapter = originalAuditChapter;
    GenerationContextAssembler.prototype.assemble = originalAssemble;
    directorAutomationLedgerEventService.recordQualityLoopAssessment = originalRecordQualityLoopAssessment;
  }
});

test("repair stream builds prompt blocks from the assembled repair context package", async () => {
  const originalNovelFindUnique = prisma.novel.findUnique;
  const originalChapterFindFirst = prisma.chapter.findFirst;
  const originalBibleFindUnique = prisma.novelBible.findUnique;
  const originalStreamTextPrompt = promptRunner.streamTextPrompt;
  const originalAssemble = GenerationContextAssembler.prototype.assemble;
  const originalBuildContextBlock = ragServices.hybridRetrievalService.buildContextBlock;

  let capturedContextBlocks = null;
  prisma.novel.findUnique = async () => ({ id: "novel-1", title: "测试小说" });
  prisma.chapter.findFirst = async () => ({
    id: "chapter-1",
    title: "第1章",
    content: "章节正文",
  });
  prisma.novelBible.findUnique = async () => ({ rawContent: "作品圣经" });
  ragServices.hybridRetrievalService.buildContextBlock = async () => "";
  GenerationContextAssembler.prototype.assemble = async () => ({
    novel: { id: "novel-1", title: "测试小说" },
    chapter: { id: "chapter-1", title: "第1章", order: 1, content: "章节正文", expectation: "推进冲突" },
    contextPackage: createAssembledContextPackage(),
  });
  promptRunner.streamTextPrompt = async ({ contextBlocks }) => {
    capturedContextBlocks = contextBlocks;
    return {
      stream: {
        async *[Symbol.asyncIterator]() {
          yield { content: "修复片段" };
        },
      },
      complete: Promise.resolve({ output: "修复片段" }),
    };
  };

  try {
    const service = new NovelCoreReviewService();
    await service.createRepairStream("novel-1", "chapter-1", {
      reviewIssues: [{
        severity: "high",
        category: "pacing",
        evidence: "第一次反压没有实际落地。",
        fixSuggestion: "让主角在本章拿到明确反压结果。",
      }],
      repairMode: "heavy_repair",
    });

    assert.ok(Array.isArray(capturedContextBlocks));
    assert.ok(capturedContextBlocks.some((block) => block.id === "character_dynamics"));
    assert.ok(capturedContextBlocks.some((block) => block.id === "structure_obligations"));
    assert.ok(capturedContextBlocks.some((block) => block.id === "repair_boundaries"));
  } finally {
    prisma.novel.findUnique = originalNovelFindUnique;
    prisma.chapter.findFirst = originalChapterFindFirst;
    prisma.novelBible.findUnique = originalBibleFindUnique;
    promptRunner.streamTextPrompt = originalStreamTextPrompt;
    GenerationContextAssembler.prototype.assemble = originalAssemble;
    ragServices.hybridRetrievalService.buildContextBlock = originalBuildContextBlock;
  }
});

test("manual review and manual audit fail loudly when chapter context assembly breaks", async () => {
  const originalChapterFindFirst = prisma.chapter.findFirst;
  const originalAuditChapter = auditService.auditChapter;
  const originalAssemble = GenerationContextAssembler.prototype.assemble;
  const originalLogPipelineError = novelCoreShared.logPipelineError;

  const loggedFailures = [];
  let auditCallCount = 0;
  prisma.chapter.findFirst = async () => ({
    id: "chapter-1",
    title: "第1章",
    content: "章节正文",
    novel: { title: "测试小说" },
  });
  GenerationContextAssembler.prototype.assemble = async () => {
    throw new Error("volume window missing");
  };
  auditService.auditChapter = async () => {
    auditCallCount += 1;
    return null;
  };
  novelCoreShared.logPipelineError = (message, meta) => {
    loggedFailures.push({ message, meta });
  };

  try {
    const service = new NovelCoreReviewService();
    await assert.rejects(
      service.reviewChapter("novel-1", "chapter-1", {}),
      /章节上下文装配失败，无法继续章节审阅/,
    );
    await assert.rejects(
      service.auditChapter("novel-1", "chapter-1", "plot", {}),
      /章节上下文装配失败，无法继续章节审计/,
    );
    assert.equal(auditCallCount, 0);
    assert.equal(loggedFailures.length, 2);
    assert.deepEqual(
      loggedFailures.map((entry) => entry.meta?.operation),
      ["review", "audit"],
    );
  } finally {
    prisma.chapter.findFirst = originalChapterFindFirst;
    auditService.auditChapter = originalAuditChapter;
    GenerationContextAssembler.prototype.assemble = originalAssemble;
    novelCoreShared.logPipelineError = originalLogPipelineError;
  }
});

test("repair stream fails loudly when chapter context assembly breaks", async () => {
  const originalNovelFindUnique = prisma.novel.findUnique;
  const originalChapterFindFirst = prisma.chapter.findFirst;
  const originalBibleFindUnique = prisma.novelBible.findUnique;
  const originalAssemble = GenerationContextAssembler.prototype.assemble;
  const originalLogPipelineError = novelCoreShared.logPipelineError;

  const loggedFailures = [];
  prisma.novel.findUnique = async () => ({ id: "novel-1", title: "测试小说" });
  prisma.chapter.findFirst = async () => ({
    id: "chapter-1",
    title: "第1章",
    content: "章节正文",
    novel: { title: "测试小说" },
  });
  prisma.novelBible.findUnique = async () => ({ rawContent: "作品圣经" });
  GenerationContextAssembler.prototype.assemble = async () => {
    throw new Error("legacy volume data missing");
  };
  novelCoreShared.logPipelineError = (message, meta) => {
    loggedFailures.push({ message, meta });
  };

  try {
    const service = new NovelCoreReviewService();
    await assert.rejects(
      service.createRepairStream("novel-1", "chapter-1", {
        reviewIssues: [{
          severity: "high",
          category: "pacing",
          evidence: "第一次反压没有实际落地。",
          fixSuggestion: "让主角在本章拿到明确反压结果。",
        }],
      }),
      /章节上下文装配失败，无法继续章节修复/,
    );
    assert.equal(loggedFailures.length, 1);
    assert.equal(loggedFailures[0]?.meta?.operation, "repair");
  } finally {
    prisma.novel.findUnique = originalNovelFindUnique;
    prisma.chapter.findFirst = originalChapterFindFirst;
    prisma.novelBible.findUnique = originalBibleFindUnique;
    GenerationContextAssembler.prototype.assemble = originalAssemble;
    novelCoreShared.logPipelineError = originalLogPipelineError;
  }
});
