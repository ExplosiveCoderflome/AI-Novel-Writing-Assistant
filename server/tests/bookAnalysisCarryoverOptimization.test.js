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
const { prisma } = require("../dist/db/prisma.js");
const { BookAnalysisCommandService } = require("../dist/services/bookAnalysis/application/BookAnalysisCommandService.js");
const {
  normalizeBookAnalysisStructuredDataWithWarnings,
  renderNotesForPrompt,
} = require("../dist/services/bookAnalysis/shared/bookAnalysis.utils.js");
const { CreativeCarryoverContractService } = require("../dist/services/novel/director/reference/CreativeCarryoverContractService.js");
const { NovelContinuationService } = require("../dist/services/novel/NovelContinuationService.js");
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
    startOffset: index * 40_000,
    endOffset: (index + 1) * 40_000,
  }));
  const adaptationRange = buildRecommendedSourceRangeForGoal(chapters, "adaptation", BOOK_ANALYSIS_MAX_SINGLE_RUN_CHARS);
  assert.deepEqual(adaptationRange, { startChapterIndex: 0, endChapterIndex: 3 });

  const continuationRange = buildRecommendedSourceRangeForGoal(chapters, "continuation", BOOK_ANALYSIS_MAX_SINGLE_RUN_CHARS);
  assert.deepEqual(continuationRange, { startChapterIndex: 6, endChapterIndex: 9 });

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

  const sectionUpdates = [];
  stubDatabaseMethod(t, prisma.bookAnalysis, "findUnique", async () => ({
    id: "analysis-1",
    status: "succeeded",
    sections: [
      { sectionKey: "overview", status: "succeeded", frozen: false, aiContent: "总览", editedContent: null, structuredDataJson: null },
      { sectionKey: "plot_structure", status: "succeeded", frozen: false, aiContent: "结构", editedContent: null, structuredDataJson: null },
      { sectionKey: "market_highlights", status: "idle", frozen: true, aiContent: null, editedContent: null, structuredDataJson: null },
      { sectionKey: "timeline", status: "idle", frozen: true, aiContent: null, editedContent: null, structuredDataJson: null },
    ],
  }));
  stubDatabaseMethod(t, prisma, "$transaction", async (fn) => fn({
    bookAnalysis: {
      updateMany: async () => ({ count: 1 }),
    },
    bookAnalysisSection: {
      updateMany: async (args) => {
        sectionUpdates.push(args);
        return { count: 1 };
      },
    },
  }));

  const detail = await service.supplementSections("analysis-1", ["plot_structure", "market_highlights"]);
  assert.equal(detail.id, "analysis-1");
  assert.equal(sectionUpdates.length, 1);
  assert.deepEqual(sectionUpdates[0].where.sectionKey.in, ["market_highlights"]);
  assert.deepEqual(sectionUpdates[0].data, { frozen: false, status: "idle" });
  assert.deepEqual(enqueued, [{ analysisId: "analysis-1", kind: "full" }]);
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
