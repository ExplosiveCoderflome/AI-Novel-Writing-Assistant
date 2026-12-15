const test = require("node:test");
const assert = require("node:assert/strict");
const {
  BOOK_ANALYSIS_MAX_BUDGET_TOKENS,
  BOOK_ANALYSIS_MAX_SINGLE_RUN_CHARS,
} = require("@ai-novel/shared/types/bookAnalysis");
const {
  estimateBookAnalysisResumeBudget,
  estimateBookAnalysisUsage,
} = require("@ai-novel/shared/utils/bookAnalysisBudget");
const { prisma } = require("../dist/db/prisma.js");
const { markFailed } = require("../dist/services/bookAnalysis/generation/lifecycle.js");
const { BookAnalysisSourceCacheService } = require("../dist/services/bookAnalysis/caching/bookAnalysis.cache.js");
const { BookAnalysisCommandService } = require("../dist/services/bookAnalysis/application/BookAnalysisCommandService.js");
const { BookAnalysisTaskQueue } = require("../dist/services/bookAnalysis/infrastructure/bookAnalysis.queue.js");
const { serializeAnalysisRow } = require("../dist/services/bookAnalysis/infrastructure/bookAnalysis.serialization.js");
const {
  buildSourceSegments,
  partitionNotesForHierarchicalMerge,
} = require("../dist/services/bookAnalysis/shared/bookAnalysis.utils.js");

function makeSampleNote(index) {
  return {
    sourceLabel: `片段 ${index}`,
    summary: `第 ${index} 段剧情推进摘要`,
    plotPoints: [`事件 ${index}`],
    timelineEvents: [`时间点 ${index}`],
    characters: [`角色 ${index}`],
    worldbuilding: [`规则 ${index}`],
    themes: ["成长"],
    styleTechniques: ["快节奏"],
    marketHighlights: ["反转"],
    readerSignals: ["高张力"],
    weaknessSignals: [],
    properNouns: [`专名${index}`],
    openingHooks: index === 1 ? ["开篇三百字强冲突"] : [],
    endingStates: index === 24 ? ["末段终局主角突破"] : [],
    tensionScore: ((index - 1) % 5) + 1,
    emotionTone: "紧张",
    payoffType: "反杀",
    foreshadowingPlanted: [`伏笔${index}`],
    foreshadowingResolved: [],
    evidence: [{ label: `证据${index}`, excerpt: `原文摘录${index}`, sourceLabel: `片段 ${index}` }],
  };
}

test("long-form segmentation covers up to ~1.5M chars without dropping head or tail and rejects overflow", () => {
  const halfMillion = `开篇锚点${"甲".repeat(499_990)}结尾锚点`;
  const segments500k = buildSourceSegments(halfMillion);
  assert.ok(segments500k.length > 12 && segments500k.length <= 96);
  assert.ok(segments500k.every((seg) => seg.content.length <= 16_000));
  assert.ok(segments500k[0].content.startsWith("开篇锚点"));
  assert.ok(segments500k.at(-1).content.endsWith("结尾锚点"));

  const nearCeiling = `首字${"乙".repeat(BOOK_ANALYSIS_MAX_SINGLE_RUN_CHARS - 20)}末字`;
  const segmentsNearCeiling = buildSourceSegments(nearCeiling);
  assert.ok(segmentsNearCeiling.length <= 96);
  assert.ok(segmentsNearCeiling[0].content.startsWith("首字"));
  assert.ok(segmentsNearCeiling.at(-1).content.endsWith("末字"));

  assert.throws(
    () => buildSourceSegments("丙".repeat(BOOK_ANALYSIS_MAX_SINGLE_RUN_CHARS + 50_000)),
    { statusCode: 400, message: /缩小.*范围/ },
  );
});

test("partitionNotesForHierarchicalMerge bypasses <=12 notes and preserves opening/ending verbatim for >12 notes", () => {
  const shortNotes = Array.from({ length: 12 }, (_, idx) => makeSampleNote(idx + 1));
  assert.equal(partitionNotesForHierarchicalMerge(shortNotes), null);

  const longNotes = Array.from({ length: 24 }, (_, idx) => makeSampleNote(idx + 1));
  const partitioned = partitionNotesForHierarchicalMerge(longNotes);
  assert.ok(partitioned);
  assert.equal(partitioned.first.sourceLabel, "片段 1");
  assert.deepEqual(partitioned.first.openingHooks, ["开篇三百字强冲突"]);
  assert.equal(partitioned.last.sourceLabel, "片段 24");
  assert.deepEqual(partitioned.last.endingStates, ["末段终局主角突破"]);
  assert.ok(partitioned.middleGroups.length >= 1 && partitioned.middleGroups.length <= 10);
  const coveredMiddleCount = partitioned.middleGroups.reduce((sum, group) => sum + group.notes.length, 0);
  assert.equal(coveredMiddleCount, 22);
});

test("BookAnalysisSourceCacheService runs cached hierarchical Map-Reduce for >12 segments and reuses reduce cache", async () => {
  const originalFindMany = prisma.bookAnalysisSourceCache.findMany;
  const originalUpsert = prisma.bookAnalysisSourceCache.upsert;
  const cacheStore = new Map();

  prisma.bookAnalysisSourceCache.findMany = async ({ where }) => {
    const scopeList = where.sourceScopeKey.in;
    return scopeList
      .filter((scopeKey) => cacheStore.has(scopeKey))
      .map((scopeKey) => ({ sourceScopeKey: scopeKey, notesJson: cacheStore.get(scopeKey) }));
  };
  prisma.bookAnalysisSourceCache.upsert = async ({ create }) => {
    cacheStore.set(create.sourceScopeKey, create.notesJson);
    return create;
  };

  const service = new BookAnalysisSourceCacheService();
  let mapCalls = 0;
  let reduceCalls = 0;
  service.buildSingleSourceNote = async ({ segment }) => {
    mapCalls += 1;
    return {
      note: {
        ...makeSampleNote(mapCalls),
        sourceLabel: segment.label,
        openingHooks: mapCalls === 1 ? ["首段开篇钩子"] : [],
        endingStates: segment.content.includes("终局锚点") ? ["末段终局状态"] : [],
      },
      tokenUsage: { promptTokens: 1000, completionTokens: 200, totalTokens: 1200 },
    };
  };
  service.buildMergedStageNote = async ({ stageLabel, notes }) => {
    reduceCalls += 1;
    return {
      note: {
        ...makeSampleNote(reduceCalls),
        sourceLabel: stageLabel,
        summary: `归并 ${notes.length} 条子笔记：${stageLabel}`,
      },
      tokenUsage: { promptTokens: 800, completionTokens: 200, totalTokens: 1000 },
    };
  };

  try {
    // 250,000 chars -> ~18 segments (>12), triggers hierarchical reduce
    const longContent = `${"长篇正文内容".repeat(41_660)}终局锚点`;
    const stagesSeen = new Set();
    const firstRun = await service.getOrBuildSourceNotes({
      documentVersionId: "ver-long-1",
      content: longContent,
      provider: "deepseek",
      model: "deepseek-chat",
      sourceScopeKey: "full",
      onProgress: async (update) => {
        stagesSeen.add(update.stage);
      },
    });

    assert.ok(firstRun.segmentCount > 12);
    assert.ok(firstRun.notes.length <= 12);
    assert.equal(mapCalls, firstRun.segmentCount);
    assert.ok(reduceCalls >= 1 && reduceCalls <= 10);
    assert.ok(stagesSeen.has("preparing_notes"));
    assert.ok(stagesSeen.has("reducing_notes"));
    // Verbatim opening and ending preserved
    assert.deepEqual(firstRun.notes[0].openingHooks, ["首段开篇钩子"]);
    assert.deepEqual(firstRun.notes.at(-1).endingStates, ["末段终局状态"]);

    // Second run with warm segment + reduce cache: 0 LLM calls!
    const reduceCallsAfterFirstRun = reduceCalls;
    const secondRun = await service.getOrBuildSourceNotes({
      documentVersionId: "ver-long-1",
      content: longContent,
      provider: "deepseek",
      model: "deepseek-chat",
      sourceScopeKey: "full",
    });
    assert.equal(secondRun.cacheHit, true);
    assert.equal(mapCalls, firstRun.segmentCount);
    assert.equal(reduceCalls, reduceCallsAfterFirstRun);
  } finally {
    prisma.bookAnalysisSourceCache.findMany = originalFindMany;
    prisma.bookAnalysisSourceCache.upsert = originalUpsert;
  }
});

test("dynamic usage estimator and resume budget calculation scale realistically and fix over/under-estimation", () => {
  const shortQuick = estimateBookAnalysisUsage({ sourceCharCount: 30_000, sectionCount: 4 });
  const mediumFull = estimateBookAnalysisUsage({ sourceCharCount: 180_000, sectionCount: 8 });
  const longFull = estimateBookAnalysisUsage({ sourceCharCount: 500_000, sectionCount: 8 });
  const epicFull = estimateBookAnalysisUsage({ sourceCharCount: 1_450_000, sectionCount: 8 });

  assert.equal(shortQuick.usesHierarchicalMerge, false);
  assert.ok(shortQuick.recommendedBudgetTokens >= 100_000 && shortQuick.recommendedBudgetTokens <= 250_000);

  // Direct-path books (120k-187,600 chars) stay <=12 segments and never report hierarchical merge
  assert.equal(mediumFull.estimatedSegmentCount, 12);
  assert.equal(mediumFull.estimatedReduceCalls, 0);
  assert.equal(mediumFull.usesHierarchicalMerge, false);
  // 180k + 8 sections previously crashed at 200k default; dynamic recommendation should comfortably clear real cost
  assert.ok(mediumFull.recommendedBudgetTokens >= 500_000);
  assert.ok(longFull.usesHierarchicalMerge);
  assert.ok(longFull.recommendedBudgetTokens > mediumFull.recommendedBudgetTokens);
  assert.ok(epicFull.recommendedBudgetTokens > longFull.recommendedBudgetTokens);
  assert.ok(epicFull.recommendedBudgetTokens <= BOOK_ANALYSIS_MAX_BUDGET_TOKENS);

  // Full-book serialized detail exposes documentVersion.charCount so resume budget does not under-estimate
  const serializedFullBook = serializeAnalysisRow({
    id: "analysis-full-600k",
    documentId: "doc-600k",
    documentVersionId: "ver-600k",
    title: "六十万字全文拆书",
    status: "failed",
    summary: null,
    provider: "deepseek",
    model: "deepseek-chat",
    temperature: 0.3,
    maxTokens: null,
    budgetTokens: 200_000,
    usedTokens: 205_000,
    userFocusInstruction: null,
    sourceStartChapterIndex: null,
    sourceEndChapterIndex: null,
    sourceStartOffset: null,
    sourceEndOffset: null,
    sourceScopeLabel: null,
    progress: 0.2,
    heartbeatAt: null,
    currentStage: "preparing_notes",
    currentItemKey: null,
    currentItemLabel: null,
    cancelRequestedAt: null,
    attemptCount: 1,
    maxAttempts: 1,
    lastError: "budget_exceeded",
    lastRunAt: new Date("2026-12-15T00:00:00Z"),
    publishedDocumentId: null,
    createdAt: new Date("2026-12-15T00:00:00Z"),
    updatedAt: new Date("2026-12-15T00:00:00Z"),
    document: { id: "doc-600k", title: "长篇", fileName: "book.txt", activeVersionId: "ver-600k", activeVersionNumber: 1 },
    documentVersion: { id: "ver-600k", versionNumber: 1, charCount: 600_000 },
  });
  assert.equal(serializedFullBook.sourceCharCount, 600_000);
  const fullBookResumeBudget = estimateBookAnalysisResumeBudget({
    usedTokens: serializedFullBook.usedTokens ?? 0,
    remainingSectionCount: 8,
    completedSectionCount: 0,
    sourceCharCount: serializedFullBook.sourceCharCount,
    currentStage: serializedFullBook.currentStage,
    progress: serializedFullBook.progress,
  });
  assert.ok(fullBookResumeBudget >= 900_000, `expected 600k full-book resume budget >= 900k, got ${fullBookResumeBudget}`);

  // Resume bug fix 1: paused after notes + 1/8 sections (used=205k) must NOT multiply 205k by 7 remaining sections (~1.9M)
  const resumeAfter1Section = estimateBookAnalysisResumeBudget({
    usedTokens: 205_000,
    remainingSectionCount: 7,
    completedSectionCount: 1,
    sourceCharCount: 180_000,
    currentStage: "generating_sections",
    progress: 0.52,
  });
  assert.ok(resumeAfter1Section >= 350_000 && resumeAfter1Section <= 650_000, `unexpected resume budget: ${resumeAfter1Section}`);

  // Resume bug fix 2: paused mid-notes on a 500k book (0 sections done) accounts for remaining notes + all 8 sections
  const resumeMidNotes = estimateBookAnalysisResumeBudget({
    usedTokens: 180_000,
    remainingSectionCount: 8,
    completedSectionCount: 0,
    sourceCharCount: 500_000,
    currentStage: "preparing_notes",
    progress: 0.22,
  });
  assert.ok(resumeMidNotes >= 750_000, `expected mid-notes resume budget >= 750k, got ${resumeMidNotes}`);

  // Resume bug fix 3 (#424 P1): 500k book failing at 10% progress during preparing_notes recommends >= 1.1M tokens
  const resumeEarly10Pct = estimateBookAnalysisResumeBudget({
    usedTokens: 120_000,
    remainingSectionCount: 8,
    completedSectionCount: 0,
    sourceCharCount: 500_000,
    currentStage: "preparing_notes",
    progress: 0.1,
  });
  assert.ok(resumeEarly10Pct >= 1_100_000, `expected 500k book at 10% progress resume budget >= 1.1M, got ${resumeEarly10Pct}`);

  // Legacy cleared DB rows (progress=1, currentStage=null, 0 completed sections) also recover realistic notes budget
  const resumeLegacyCleared = estimateBookAnalysisResumeBudget({
    usedTokens: 120_000,
    remainingSectionCount: 8,
    completedSectionCount: 0,
    sourceCharCount: 500_000,
    currentStage: null,
    progress: 1,
  });
  assert.ok(resumeLegacyCleared >= 900_000, `expected legacy cleared 500k resume budget >= 900k, got ${resumeLegacyCleared}`);
});

test("regression (#424): markFailed preserves progress & currentStage and 96 short chapters (~192k chars) pack cleanly", async () => {
  // 1. markFailed must NOT overwrite progress to 1 or clear currentStage
  const originalUpdate = prisma.bookAnalysis.update;
  let capturedUpdateData = null;
  prisma.bookAnalysis.update = async (args) => {
    capturedUpdateData = args.data;
    return { id: args.where.id, ...args.data };
  };
  try {
    await markFailed("analysis-budget-10pct", "Token budget exceeded");
    assert.equal(capturedUpdateData.status, "failed");
    assert.equal(capturedUpdateData.lastError, "Token budget exceeded");
    assert.equal("progress" in capturedUpdateData, false, "markFailed must preserve persisted progress");
    assert.equal("currentStage" in capturedUpdateData, false, "markFailed must preserve persisted currentStage");
    assert.equal(capturedUpdateData.currentItemKey, null, "markFailed clears active item key");
    assert.equal(capturedUpdateData.currentItemLabel, null, "markFailed clears active item label");
  } finally {
    prisma.bookAnalysis.update = originalUpdate;
  }

  // 2. 96 short chapters (~2,000 chars each, ~192,000 total) must pack into ~14-18 balanced segments instead of 96 tiny calls
  const shortChapterBody = "主角在旧巷中推演局势，伏笔层层推进，暗线逐渐浮出水面。".repeat(80);
  const ninetySixChaptersText = Array.from(
    { length: 96 },
    (_, idx) => `第${idx + 1}章 节点${idx + 1}\n${shortChapterBody}`,
  ).join("\n\n");
  assert.ok(ninetySixChaptersText.length > 188_000 && ninetySixChaptersText.length < 220_000);

  const packedSegments = buildSourceSegments(ninetySixChaptersText);
  const estimate = estimateBookAnalysisUsage({
    sourceCharCount: ninetySixChaptersText.length,
    sectionCount: 8,
  });
  assert.ok(
    packedSegments.length >= 13 && packedSegments.length <= 20,
    `Expected ~14-18 packed chapter segments for 192k/96-chapter book, got ${packedSegments.length}`,
  );
  assert.ok(
    Math.abs(packedSegments.length - estimate.estimatedSegmentCount) <= 4,
    `Expected packed segments (${packedSegments.length}) to align closely with budget estimate (${estimate.estimatedSegmentCount})`,
  );
  assert.ok(packedSegments[0].label.includes("第1章"), "Packed chapter segments preserve chapter boundary labels");
});

test("BookAnalysisCommandService.createAnalysis uses dynamic budget when omitted and preserves null for explicit unlimited", async () => {
  const originals = {
    findDoc: prisma.knowledgeDocument.findUnique,
    findVer: prisma.knowledgeDocumentVersion.findUnique,
    transaction: prisma.$transaction,
    enqueue: BookAnalysisTaskQueue.prototype.enqueue,
    envBudget: process.env.BOOK_ANALYSIS_BUDGET_TOKENS,
  };
  delete process.env.BOOK_ANALYSIS_BUDGET_TOKENS;

  const createdPayloads = [];
  prisma.knowledgeDocument.findUnique = async () => ({
    id: "doc-1",
    title: "测试长篇",
    status: "active",
    activeVersionId: "ver-1",
    versions: [{ id: "ver-1", versionNumber: 1 }],
  });
  prisma.knowledgeDocumentVersion.findUnique = async () => ({
    content: "测试长篇正文内容。".repeat(20_000), // 180,000 chars
  });
  prisma.$transaction = async (cb) => cb({
    bookAnalysis: {
      create: async ({ data }) => {
        createdPayloads.push(data);
        return { id: `analysis-${createdPayloads.length}` };
      },
    },
    bookAnalysisSection: {
      createMany: async () => ({ count: 8 }),
    },
  });
  BookAnalysisTaskQueue.prototype.enqueue = () => {};

  const service = new BookAnalysisCommandService({
    ensureAnalysisSections: async () => {},
    getAnalysisById: async (id) => ({ id, sections: [] }),
  });

  try {
    // 1. Omitted budgetTokens -> dynamic recommendation (>= 500k for 180k chars × 8 sections)
    await service.createAnalysis({
      documentId: "doc-1",
      includeTimeline: true,
    });
    assert.equal(typeof createdPayloads[0].budgetTokens, "number");
    assert.ok(createdPayloads[0].budgetTokens >= 500_000);

    // 2. Explicit null budgetTokens -> preserved as null (unlimited)
    await service.createAnalysis({
      documentId: "doc-1",
      includeTimeline: true,
      budgetTokens: null,
    });
    assert.equal(createdPayloads[1].budgetTokens, null);
  } finally {
    prisma.knowledgeDocument.findUnique = originals.findDoc;
    prisma.knowledgeDocumentVersion.findUnique = originals.findVer;
    prisma.$transaction = originals.transaction;
    BookAnalysisTaskQueue.prototype.enqueue = originals.enqueue;
    if (originals.envBudget !== undefined) {
      process.env.BOOK_ANALYSIS_BUDGET_TOKENS = originals.envBudget;
    }
  }
});
