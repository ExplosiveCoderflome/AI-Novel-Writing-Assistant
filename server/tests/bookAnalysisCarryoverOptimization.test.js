const { budgetTransaction } = require("./bookAnalysisBudgetTransactionFixture.js");
const test = require("node:test");
const assert = require("node:assert/strict");

const {
  BOOK_ANALYSIS_MAX_SINGLE_RUN_CHARS,
  BOOK_ANALYSIS_PRESETS,
} = require("../../shared/dist/types/bookAnalysis.js");
const { REQUIRED_SECTIONS_BY_CARRYOVER_MODE } = require("../../shared/dist/types/creativeCarryoverContract.js");
const {
  buildRecommendedSourceRangeForGoal,
  evaluateBookAnalysisSourceCoverage,
  evaluateCarryoverCoverageWarning,
  formatBookAnalysisSourceCoverageForPrompt,
} = require("../../shared/dist/utils/bookAnalysisCoverage.js");
const {
  normalizeBookAnalysisForeshadowingLedger,
  normalizeBookAnalysisPacingBeats,
} = require("../../shared/dist/utils/bookAnalysisPacing.js");
const { prisma } = require("../dist/db/prisma.js");
const { BookAnalysisCommandService } = require("../dist/services/bookAnalysis/application/BookAnalysisCommandService.js");
const { BookAnalysisChapterMicroService } = require("../dist/services/bookAnalysis/application/BookAnalysisChapterMicroService.js");
const {
  normalizeBookAnalysisStructuredDataWithWarnings,
  renderNotesForPrompt,
} = require("../dist/services/bookAnalysis/shared/bookAnalysis.utils.js");
const { CreativeCarryoverContractService } = require("../dist/services/novel/director/reference/CreativeCarryoverContractService.js");
const { buildCandidateReferenceContext } = require("../dist/services/novel/director/reference/CandidateReferenceContext.js");
const { NovelContinuationService } = require("../dist/services/novel/NovelContinuationService.js");
const { novelReferenceService } = require("../dist/services/novel/NovelReferenceService.js");
const promptRunner = require("../dist/prompting/core/promptRunner.js");
const { buildAdaptationCarryover } = require("./fixtures/adaptationCarryover.cjs");
const { stubDatabaseMethod } = require("./legacyDirector/databasePorts.js");

test("goal-oriented book analysis presets satisfy downstream carryover required sections", () => {
  const byKey = new Map(BOOK_ANALYSIS_PRESETS.map((preset) => [preset.key, preset]));
  const adaptationPreset = byKey.get("adaptation");
  const continuationPreset = byKey.get("continuation");
  assert.ok(adaptationPreset, "adaptation preset exists");
  assert.ok(continuationPreset, "continuation preset exists");

  for (const required of REQUIRED_SECTIONS_BY_CARRYOVER_MODE.adaptation) {
    assert.ok(adaptationPreset.sectionKeys.includes(required), `adaptation preset includes ${required}`);
  }
  for (const required of REQUIRED_SECTIONS_BY_CARRYOVER_MODE.continuation) {
    assert.ok(continuationPreset.sectionKeys.includes(required), `continuation preset includes ${required}`);
  }
  assert.ok(continuationPreset.sectionKeys.includes("timeline"));
});

test("source coverage evaluator and long-book range recommender distinguish opening vs ending scopes", () => {
  const totalChars = 500_000;
  const full = evaluateBookAnalysisSourceCoverage({ totalChars });
  assert.equal(full.kind, "full");
  assert.equal(full.coversOpening, true);
  assert.equal(full.coversEnding, true);
  assert.equal(evaluateCarryoverCoverageWarning("continuation", full), null);
  assert.equal(evaluateCarryoverCoverageWarning("adaptation", full), null);

  const openingOnly = evaluateBookAnalysisSourceCoverage({
    totalChars,
    sourceStartOffset: 0,
    sourceEndOffset: 150_000,
    sourceScopeLabel: "第 1-30 章",
  });
  assert.equal(openingOnly.kind, "opening");
  assert.equal(openingOnly.coversOpening, true);
  assert.equal(openingOnly.coversEnding, false);
  assert.match(evaluateCarryoverCoverageWarning("continuation", openingOnly) ?? "", /未覆盖原文结尾/);
  assert.equal(evaluateCarryoverCoverageWarning("adaptation", openingOnly), null);
  assert.match(formatBookAnalysisSourceCoverageForPrompt(openingOnly), /未覆盖结局/);

  const endingOnly = evaluateBookAnalysisSourceCoverage({
    totalChars,
    sourceStartOffset: 360_000,
    sourceEndOffset: 500_000,
    sourceScopeLabel: "第 81-100 章",
  });
  assert.equal(endingOnly.kind, "ending");
  assert.equal(endingOnly.coversOpening, false);
  assert.equal(endingOnly.coversEnding, true);
  assert.equal(evaluateCarryoverCoverageWarning("continuation", endingOnly), null);
  assert.match(evaluateCarryoverCoverageWarning("adaptation", endingOnly) ?? "", /未覆盖原文开篇/);

  const chapters = Array.from({ length: 10 }, (_, index) => ({
    chapterIndex: index,
    startOffset: index * 200_000,
    endOffset: (index + 1) * 200_000,
  }));
  const adaptationRange = buildRecommendedSourceRangeForGoal(chapters, "adaptation", BOOK_ANALYSIS_MAX_SINGLE_RUN_CHARS);
  assert.deepEqual(adaptationRange, { startChapterIndex: 0, endChapterIndex: 6 });

  const continuationRange = buildRecommendedSourceRangeForGoal(chapters, "continuation", BOOK_ANALYSIS_MAX_SINGLE_RUN_CHARS);
  assert.deepEqual(continuationRange, { startChapterIndex: 3, endChapterIndex: 9 });

  const shortBook = chapters.slice(0, 3);
  assert.equal(buildRecommendedSourceRangeForGoal(shortBook, "adaptation", BOOK_ANALYSIS_MAX_SINGLE_RUN_CHARS), null);
});

test("structured data normalization preserves up to 20 sourceProperNouns and carryover-oriented fields", () => {
  const twentyFiveNouns = Array.from({ length: 25 }, (_, i) => `专名${i + 1}`);
  const overview = normalizeBookAnalysisStructuredDataWithWarnings("overview", {
    oneLinePositioning: "悬疑开局",
    sourceProperNouns: twentyFiveNouns,
  });
  assert.equal(overview.structuredData.sourceProperNouns.length, 20);
  assert.deepEqual(overview.normalizationWarnings, ["sourceProperNouns"]);

  const plot = normalizeBookAnalysisStructuredDataWithWarnings("plot_structure", {
    openingThreeChapters: ["第1章夜审抛钩子", "第2章反压升格", "第3章小胜兑现"],
    unresolvedThreads: ["幕后黑手仍未露面"],
  });
  assert.deepEqual(plot.structuredData.openingThreeChapters, ["第1章夜审抛钩子", "第2章反压升格", "第3章小胜兑现"]);
  assert.deepEqual(plot.structuredData.unresolvedThreads, ["幕后黑手仍未露面"]);

  const characters = normalizeBookAnalysisStructuredDataWithWarnings("character_system", {
    endingCharacterStates: ["主角潜入王城外围待命"],
  });
  assert.deepEqual(characters.structuredData.endingCharacterStates, ["主角潜入王城外围待命"]);

  const rendered = renderNotesForPrompt([{
    sourceLabel: "第1章",
    summary: "开篇冲突",
    plotPoints: ["遭遇围剿"],
    timelineEvents: [],
    characters: ["林砚"],
    worldbuilding: [],
    themes: [],
    styleTechniques: [],
    marketHighlights: [],
    readerSignals: [],
    weaknessSignals: [],
    properNouns: ["林砚", "霜月城"],
    openingHooks: ["开场三百字抛死局"],
    endingStates: ["林砚逃入地下暗河"],
    evidence: [],
  }], "plot_structure");
  assert.match(rendered, /开篇钩子与切入：开场三百字抛死局/);
  assert.match(rendered, /末段状态与未完线索：林砚逃入地下暗河/);
});

test("BookAnalysisCommandService.supplementSections unfreezes only requested missing sections and queues full run", async (t) => {
  const queryService = {
    ensureAnalysisSections: async () => {},
    getAnalysisById: async (id) => ({ id, status: "queued", sections: [] }),
  };
  const service = new BookAnalysisCommandService(queryService);
  const enqueued = [];
  service.enqueueTask = (task) => enqueued.push(task);

  const analysisUpdates = [];
  const sectionUpdates = [];
  stubDatabaseMethod(t, prisma.bookAnalysis, "findUnique", async () => ({
    id: "analysis-1",
    status: "succeeded",
    sections: [
      { sectionKey: "overview", status: "succeeded", frozen: false, aiContent: "总览", editedContent: null, structuredDataJson: null },
      { sectionKey: "plot_structure", status: "succeeded", frozen: false, aiContent: "结构", editedContent: null, structuredDataJson: null },
      { sectionKey: "worldbuilding", status: "succeeded", frozen: true, aiContent: "已冻结可读设定", editedContent: null, structuredDataJson: null },
      { sectionKey: "market_highlights", status: "idle", frozen: true, aiContent: null, editedContent: null, structuredDataJson: null },
      { sectionKey: "timeline", status: "idle", frozen: true, aiContent: null, editedContent: null, structuredDataJson: null },
    ],
  }));
  stubDatabaseMethod(t, prisma, "$transaction", async (fn) => fn({
    bookAnalysis: {
      updateMany: async (args) => {
        analysisUpdates.push(args);
        return { count: 1 };
      },
    },
    bookAnalysisSection: {
      updateMany: async (args) => {
        sectionUpdates.push(args);
        return { count: 1 };
      },
    },
  }));

  const detail = await service.supplementSections("analysis-1", ["plot_structure", "worldbuilding", "market_highlights"]);
  assert.equal(detail.id, "analysis-1");
  assert.equal(analysisUpdates.length, 1);
  assert.equal(analysisUpdates[0].data.attemptCount, 0);
  assert.equal(sectionUpdates.length, 1);
  assert.deepEqual(sectionUpdates[0].where.sectionKey.in, ["market_highlights"]);
  assert.ok(Array.isArray(sectionUpdates[0].where.OR), "section reset preserves frozen readable guard");
  assert.deepEqual(sectionUpdates[0].data, { frozen: false, status: "idle" });
  assert.ok(analysisUpdates[0].data.lastRunAt instanceof Date);
  assert.deepEqual(enqueued, [{ analysisId: "analysis-1", kind: "full", queuedRunAt: analysisUpdates[0].data.lastRunAt }]);
});

test("CreativeCarryoverContractService returns missingSectionKeys, coverageWarning, and merges overview sourceProperNouns", async (t) => {
  const service = new CreativeCarryoverContractService();

  // 1. insufficient_material includes missingSectionKeys
  stubDatabaseMethod(t, prisma.bookAnalysis, "findUnique", async () => ({
    id: "analysis-quick",
    title: "快速拆书",
    status: "succeeded",
    documentId: "doc-1",
    documentVersionId: "v-1",
    sourceStartOffset: null,
    sourceEndOffset: null,
    sourceScopeLabel: null,
    document: { title: "原书" },
    documentVersion: { id: "v-1", versionNumber: 1, content: "正文" },
    characters: [],
    sections: [
      { sectionKey: "plot_structure", title: "剧情结构", aiContent: "结构", editedContent: null, structuredDataJson: null },
      { sectionKey: "style_technique", title: "文风与技法", aiContent: "文风", editedContent: null, structuredDataJson: null },
      { sectionKey: "market_highlights", title: "商业化卖点", aiContent: null, editedContent: null, structuredDataJson: null },
    ],
  }));
  const missing = await service.generate({ mode: "adaptation", bookAnalysisId: "analysis-quick" });
  assert.equal(missing.status, "insufficient_material");
  assert.deepEqual(missing.missingSectionKeys, ["market_highlights"]);
  assert.deepEqual(missing.missingSectionTitles, ["商业化卖点"]);

  // 2. adaptation merges overview.sourceProperNouns even with empty characters; continuation opening-only warns
  const fullContent = "甲".repeat(400_000);
  stubDatabaseMethod(t, prisma.bookAnalysis, "findUnique", async () => ({
    id: "analysis-opening",
    title: "开篇拆书",
    status: "succeeded",
    documentId: "doc-1",
    documentVersionId: "v-1",
    sourceStartOffset: 0,
    sourceEndOffset: 100_000,
    sourceScopeLabel: "第 1-20 章",
    document: { title: "原书" },
    documentVersion: { id: "v-1", versionNumber: 1, content: fullContent },
    characters: [],
    sections: [
      {
        sectionKey: "overview",
        title: "拆书总览",
        aiContent: "总览",
        editedContent: null,
        structuredDataJson: JSON.stringify({ sourceProperNouns: ["霜月城", "沈长风", "皇帝"] }),
      },
      { sectionKey: "plot_structure", title: "剧情结构", aiContent: "结构", editedContent: null, structuredDataJson: null },
      { sectionKey: "style_technique", title: "文风与技法", aiContent: "文风", editedContent: null, structuredDataJson: null },
      { sectionKey: "market_highlights", title: "商业化卖点", aiContent: "卖点", editedContent: null, structuredDataJson: null },
    ],
  }));

  const baseContract = buildAdaptationCarryover();
  let capturedPromptInput = null;
  t.mock.method(promptRunner, "runStructuredPrompt", async ({ promptInput }) => {
    capturedPromptInput = promptInput;
    return {
      output: {
        sourceTraits: baseContract.sourceTraits,
        bookRealization: baseContract.bookRealization,
        openingChapters: baseContract.openingChapters,
        basis: baseContract.basis,
        continuationFocus: null,
        adaptationFocus: {
          ...baseContract.adaptationFocus,
          forbiddenSourceProperNouns: ["青冥殿"],
        },
      },
    };
  });

  const ready = await service.generate({ mode: "adaptation", bookAnalysisId: "analysis-opening" });
  assert.equal(ready.status, "ready");
  assert.equal(ready.coverageWarning, null);
  assert.equal(ready.sourceCoverage?.kind, "opening");
  assert.match(capturedPromptInput.sourceCoverageText, /开篇片段/);
  const nouns = ready.contract.adaptationFocus?.forbiddenSourceProperNouns ?? [];
  assert.ok(nouns.includes("青冥殿"));
  assert.ok(nouns.includes("霜月城"));
  assert.ok(nouns.includes("沈长风"));
  assert.ok(!nouns.includes("皇帝"), "generic terms remain filtered out");
});

test("NovelContinuationService prioritizes endingCharacterStates, unresolvedThreads, and tail timeline nodes", async (t) => {
  stubDatabaseMethod(t, prisma.novel, "findUnique", async () => ({
    id: "novel-cont",
    writingMode: "continuation",
    sourceNovelId: null,
    sourceKnowledgeDocumentId: "doc-1",
    continuationBookAnalysisId: "analysis-end",
    continuationBookAnalysisSections: JSON.stringify(["character_system", "timeline", "plot_structure"]),
  }));
  stubDatabaseMethod(t, prisma.bookAnalysis, "findFirst", async () => ({
    id: "analysis-end",
    title: "终局拆书",
    document: { title: "前作" },
    documentVersion: { versionNumber: 1 },
    sections: [
      {
        sectionKey: "character_system",
        title: "人物系统",
        structuredDataJson: JSON.stringify({
          protagonistPositioning: "开篇出身寒门",
          endingCharacterStates: ["主角终局断剑退守北关"],
        }),
        aiContent: null,
        editedContent: null,
      },
      {
        sectionKey: "timeline",
        title: "故事时间线",
        structuredDataJson: JSON.stringify({
          timeNodes: [
            { label: "节点1开篇入宗", phase: "开篇" },
            { label: "节点2中期大比", phase: "中期" },
            { label: "节点3北境失守", phase: "后期" },
            { label: "节点4决战受创", phase: "终局" },
            { label: "节点5封山闭关留书", phase: "尾声" },
          ],
        }),
        aiContent: null,
        editedContent: null,
      },
      {
        sectionKey: "plot_structure",
        title: "剧情结构",
        structuredDataJson: JSON.stringify({
          mainlineSummary: "全书主线",
          unresolvedThreads: ["北关地底密匣尚未开启"],
        }),
        aiContent: null,
        editedContent: null,
      },
    ],
  }));

  const pack = await new NovelContinuationService().buildChapterContextPack("novel-cont");
  assert.match(pack.humanBlock, /阶段终局人物状态: 主角终局断剑退守北关/);
  assert.match(pack.humanBlock, /未完线索与伏笔: 北关地底密匣尚未开启/);
  assert.match(pack.humanBlock, /节点5封山闭关留书/);
  assert.doesNotMatch(pack.humanBlock, /节点1开篇入宗/, "ending summary takes tail timeline nodes rather than early head nodes");
});

test("pacingBeats and foreshadowingLedger normalize cleanly and unresolved clues flow into continuation", async (t) => {
  const beats = normalizeBookAnalysisPacingBeats([
    { segmentLabel: "第1-5章", tensionScore: 7, emotionTone: "开篇拉满", payoffType: "信息差反转", summary: "快速抛钩" },
    { segmentLabel: "第6-10章", tensionScore: 2, emotionTone: "蓄力铺垫", summary: "展开支线" },
  ]);
  assert.equal(beats.length, 2);
  assert.equal(beats[0].tensionScore, 5);
  assert.equal(beats[0].payoffType, "信息差反转");

  const ledger = normalizeBookAnalysisForeshadowingLedger([
    { clue: "密信落款之谜", status: "unresolved", plantedAt: "第2章", note: "指向高层内鬼" },
    { clue: "玉佩来历", status: "resolved", plantedAt: "第1章", resolvedAt: "第15章" },
    "黑衣人真实身份",
  ]);
  assert.equal(ledger.length, 3);
  assert.equal(ledger[0].status, "unresolved");
  assert.equal(ledger[1].status, "resolved");
  assert.equal(ledger[2].status, "unresolved");

  const plot = normalizeBookAnalysisStructuredDataWithWarnings("plot_structure", {
    pacingBeats: beats,
    foreshadowingLedger: ledger,
  });
  assert.equal(plot.structuredData.pacingBeats.length, 2);
  assert.equal(plot.structuredData.foreshadowingLedger.length, 3);

  const rendered = renderNotesForPrompt([{
    sourceLabel: "第1-3章",
    summary: "开篇反杀",
    plotPoints: ["遭遇试探"],
    timelineEvents: [],
    characters: [],
    worldbuilding: [],
    themes: [],
    styleTechniques: [],
    marketHighlights: [],
    readerSignals: [],
    weaknessSignals: [],
    tensionScore: 4,
    emotionTone: "悬念紧绷",
    payoffType: "反手打脸",
    foreshadowingPlanted: ["神秘铜钥"],
    foreshadowingResolved: [],
    evidence: [],
  }], "plot_structure");
  assert.match(rendered, /节奏与情绪：张力=4\/5；基调=悬念紧绷；爽点\/回报=反手打脸/);
  assert.match(rendered, /埋设伏笔：神秘铜钥/);

  stubDatabaseMethod(t, prisma.novel, "findUnique", async () => ({
    id: "novel-ledger",
    writingMode: "continuation",
    sourceNovelId: null,
    sourceKnowledgeDocumentId: "doc-1",
    continuationBookAnalysisId: "analysis-ledger",
    continuationBookAnalysisSections: JSON.stringify(["plot_structure"]),
  }));
  stubDatabaseMethod(t, prisma.bookAnalysis, "findFirst", async () => ({
    id: "analysis-ledger",
    title: "伏笔拆书",
    document: { title: "前作" },
    documentVersion: { versionNumber: 1 },
    sections: [{
      sectionKey: "plot_structure",
      title: "剧情结构",
      structuredDataJson: JSON.stringify({ foreshadowingLedger: ledger }),
      aiContent: null,
      editedContent: null,
    }],
  }));
  const contPack = await new NovelContinuationService().buildChapterContextPack("novel-ledger");
  assert.match(contPack.humanBlock, /密信落款之谜/);
  assert.doesNotMatch(contPack.humanBlock, /玉佩来历/, "resolved foreshadowing is excluded from unfinished threads");
});

test("BookAnalysisChapterMicroService analyzes chapters, caches results, and respects batch limit", async (t) => {
  const stored = new Map();
  const chapterService = {
    ensureChaptersForVersion: async () => ({
      documentVersionId: "v-1",
      splitter: "heading",
      chapters: [
        { id: "c1", chapterIndex: 0, title: "第一章 深夜来客", startOffset: 0, endOffset: 20, charCount: 20 },
        { id: "c2", chapterIndex: 1, title: "第二章 纸条预言", startOffset: 20, endOffset: 40, charCount: 20 },
      ],
    }),
  };
  const service = new BookAnalysisChapterMicroService(chapterService);

  stubDatabaseMethod(t, prisma.bookAnalysis, "findUnique", async () => ({
    id: "analysis-micro",
    documentId: "doc-1",
    documentVersionId: "v-1",
    status: "succeeded",
    provider: "deepseek",
    model: "deepseek-chat",
    temperature: 0.3,
    maxTokens: null,
    budgetTokens: 200_000,
    usedTokens: 0,
    document: { id: "doc-1", title: "测试小说" },
    documentVersion: { id: "v-1", content: "第一章正文内容测试文本一二三四五六七八九十第二章正文内容测试文本一二三四五六七八九十" },
    sections: [],
  }));
  stubDatabaseMethod(t, prisma.bookAnalysisSourceCache, "findMany", async () => (
    Array.from(stored.values()).map((notesJson) => ({ notesJson }))
  ));
  const budget = budgetTransaction({ budgetTokens: 200_000, usedTokens: 0 });
  stubDatabaseMethod(t, prisma, "$transaction", async (fn) => fn({
    ...budget,
    bookAnalysisSourceCache: {
      upsert: async ({ create }) => {
        stored.set(create.sourceScopeKey, create.notesJson);
        return create;
      },
    },
    bookAnalysis: {
      ...budget.bookAnalysis,
      updateMany: async () => ({ count: 0 }),
      update: async () => ({ budgetTokens: 200_000, usedTokens: 500 }),
      findUnique: async () => ({ budgetTokens: 200_000, usedTokens: 500 }),
    },
  }));

  let promptCalls = 0;
  t.mock.method(promptRunner, "runStructuredPrompt", async () => {
    promptCalls += 1;
    return {
      output: {
        openingHook300: "开篇用异常顾客打破日常秩序",
        conflictCycle: ["异象出现", "主角验证", "预言成真留钩"],
        scenes: [{
          sceneLabel: "场景1：深夜便利店",
          goal: "守夜盘点",
          conflict: "神秘顾客留下明日纸条",
          turnOrPayoff: "纸条上写出主角秘密",
          technique: "日常细节与反常事件并置",
        }],
        infoRevealCraft: ["通过收银台小票交代时间异常"],
        dialogueAndSubtext: ["简短克制对白制造悬念"],
        endingHookFormula: "章末纸条第一条立刻应验",
        reusableTakeaways: ["先写可感知的日常秩序，再在前300字塞入一个可验证的反常点"],
      },
      meta: { tokenUsage: { promptTokens: 300, completionTokens: 200, totalTokens: 500 } },
    };
  });

  await assert.rejects(
    () => service.analyzeChapters("analysis-micro", { chapterIndices: [0, 1, 2, 3] }),
    /最多精拆 3 个章节/,
  );

  const firstRun = await service.analyzeChapters("analysis-micro", { chapterIndices: [0] });
  assert.equal(promptCalls, 1);
  assert.equal(firstRun.length, 1);
  assert.equal(firstRun[0].chapterIndex, 0);
  assert.match(firstRun[0].openingHook300, /异常顾客/);

  // Re-running without regenerate reuses cached result
  const cachedRun = await service.analyzeChapters("analysis-micro", { chapterIndices: [0], regenerate: false });
  assert.equal(promptCalls, 1);
  assert.equal(cachedRun.length, 1);
});

test("CandidateReferenceContext isolates adaptation from worldbuilding/timeline and guides selling-point distillation", async (t) => {
  const stages = [];
  t.mock.method(novelReferenceService, "buildReferenceFromAnalysisId", async (_id, stage) => {
    stages.push(stage);
    return "## 商业化卖点\n- 读者爽点: 信息差反杀";
  });

  const adaptation = await buildCandidateReferenceContext({
    writingMode: "original",
    referenceBookAnalysisId: "analysis-1",
    referenceClosenessMode: "same_genre_skeleton",
  });
  assert.deepEqual(stages, ["adaptation_candidate"]);
  assert.match(adaptation.referenceAnalysisPrompt, /核心的 1 个卖点引擎/);
  assert.match(adaptation.referenceAnalysisPrompt, /严禁机械换皮或拼盘缝合/);

  const continuation = await buildCandidateReferenceContext({
    writingMode: "continuation",
    continuationBookAnalysisId: "analysis-1",
  });
  assert.deepEqual(stages, ["adaptation_candidate", "outline"]);
  assert.match(continuation.referenceAnalysisPrompt, /续写来源约束/);
});
