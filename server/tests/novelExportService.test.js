const test = require("node:test");
const assert = require("node:assert/strict");

const { NovelExportService } = require("../dist/modules/export/novelExport.service.js");
const { prisma } = require("../dist/db/prisma.js");

test("buildExportContent uses novel title plus timestamp as export filename", async () => {
  const originalFindUnique = prisma.novel.findUnique;

  prisma.novel.findUnique = async () => ({
    title: "霓虹档案 / Neon Archive",
    description: "都市异能悬疑",
    narrativeForm: "long_novel",
    shortStorySegments: [],
    chapters: [
      {
        order: 1,
        title: "误入局中",
        content: "第一章正文",
      },
    ],
  });

  try {
    const service = new NovelExportService();
    const result = await service.buildExportContent("novel_export_demo", "txt");

    assert.match(result.fileName, /^霓虹档案 _ Neon Archive-\d{8}-\d{6}\.txt$/);
    assert.equal(result.contentType, "text/plain; charset=utf-8");
    assert.match(result.content, /第一章正文/);
  } finally {
    prisma.novel.findUnique = originalFindUnique;
  }
});

test("saved prose backup remains readable without final approval while formal delivery keeps its gate", async (t) => {
  const originalFindUnique = prisma.novel.findUnique;
  t.after(() => { prisma.novel.findUnique = originalFindUnique; });
  let reads = 0;
  const novel = {
    title: "访客的手稿", description: null, narrativeForm: "long_novel",
    directorVersion: "v2", directorEpoch: 0, estimatedChapterCount: 1,
    manuscriptProject: null, finalReviewApproval: null, shortStorySegments: [],
    chapters: [{ id: "c1", order: 1, title: "开篇", content: "已保存的第一章", chapterStatus: "completed", generationState: "approved", riskFlags: null },
      { id: "c2", order: 2, title: "未写", content: "", chapterStatus: "planned", generationState: "idle", riskFlags: null }],
  };
  prisma.novel.findUnique = async () => { reads++; return novel; };
  const service = new NovelExportService();
  const backup = await service.buildSavedDraftExport("visitor-book");
  assert.match(backup.fileName, /已保存正文备份.*\.txt$/);
  assert.match(backup.content, /【已保存正文备份】/);
  assert.match(backup.content, /已保存的第一章/);
  assert.doesNotMatch(backup.content, /第2章|本章暂无内容/);
  assert.equal(reads, 1);
  novel.chapters = novel.chapters.slice(0, 1);
  await assert.rejects(service.buildExportContent("visitor-book", "txt"), error => error.status === 409 || error.statusCode === 409);
});

test("saved prose backup reads short story segments without inventing chapter content", async (t) => {
  const originalFindUnique = prisma.novel.findUnique;
  t.after(() => { prisma.novel.findUnique = originalFindUnique; });
  prisma.novel.findUnique = async () => ({
    title: "短篇手稿", description: null, narrativeForm: "short_story", manuscriptProject: null,
    chapters: [], shortStorySegments: [{ order: 1, content: "开头正文" }, { order: 2, content: "结尾正文" }],
  });
  const backup = await new NovelExportService().buildSavedDraftExport("short-story");
  assert.match(backup.content, /开头正文\n\n结尾正文/);
  assert.doesNotMatch(backup.content, /暂无章节/);
});

test("markdown and json exports run inside payoff read scope, include short story prose, and omit fake quality score when no reports exist (#742, #743, #746)", async (t) => {
  const { payoffLedgerReadOnly } = require("../dist/services/payoff/readScope.js");
  const { PayoffLedgerSyncService } = require("../dist/services/payoff/PayoffLedgerSyncService.js");
  const originals = {
    chapterFindMany: prisma.chapter.findMany,
    manuscriptProjectFindUnique: prisma.manuscriptProject.findUnique,
    generationJobFindFirst: prisma.generationJob.findFirst,
    storyPlanFindMany: prisma.storyPlan.findMany,
    auditReportFindMany: prisma.auditReport.findMany,
    characterTimelineFindMany: prisma.characterTimeline.findMany,
    shortStorySegmentFindMany: prisma.shortStorySegment.findMany,
  };
  t.after(() => {
    prisma.chapter.findMany = originals.chapterFindMany;
    prisma.manuscriptProject.findUnique = originals.manuscriptProjectFindUnique;
    prisma.generationJob.findFirst = originals.generationJobFindFirst;
    prisma.storyPlan.findMany = originals.storyPlanFindMany;
    prisma.auditReport.findMany = originals.auditReportFindMany;
    prisma.characterTimeline.findMany = originals.characterTimelineFindMany;
    prisma.shortStorySegment.findMany = originals.shortStorySegmentFindMany;
  });

  prisma.chapter.findMany = async () => [];
  prisma.manuscriptProject.findUnique = async () => null;
  prisma.generationJob.findFirst = async () => null;
  prisma.storyPlan.findMany = async () => [];
  prisma.auditReport.findMany = async () => [];
  prisma.characterTimeline.findMany = async () => [];
  prisma.shortStorySegment.findMany = async () => [
    { id: "seg-1", order: 1, content: "火钳夹着那本破书，灶台上的煤火还亮着。", createdAt: new Date(0), updatedAt: new Date(0) },
    { id: "seg-2", order: 2, content: "她翻开第一页，墨迹未干。", createdAt: new Date(0), updatedAt: new Date(0) },
  ];

  const ledgerService = new PayoffLedgerSyncService(async () => null);
  let syncCalls = 0;
  let sawReadScope = 0;
  ledgerService.loadLedgerRows = async () => [];
  ledgerService.syncLedger = async () => {
    syncCalls += 1;
    throw new Error("export must never invoke payoff syncLedger");
  };

  const service = new NovelExportService();
  service.storyMacroPlanService = { getPlan: async () => null };
  service.novelService = {
    getNovelById: async () => ({
      id: "short-story-export",
      title: "奶奶的阴间离婚官司",
      description: "测试短篇导出",
      narrativeForm: "short_story",
      writingLanguage: "zh-CN",
      writingMode: "original",
      status: "draft",
      chapters: [],
      characters: [],
      plotBeats: [],
      bible: null,
      bookContract: null,
      genre: null,
      primaryStoryMode: null,
      secondaryStoryMode: null,
      world: null,
      createdAt: new Date(0),
      updatedAt: new Date(0),
    }),
    getWorldSlice: async () => null,
    listCharacterRelations: async () => [],
    listCharacterCastOptions: async () => [],
    getVolumes: async () => null,
    getLatestStateSnapshot: async () => null,
    getPayoffLedger: async (novelId) => {
      if (payoffLedgerReadOnly()) sawReadScope += 1;
      return ledgerService.getPayoffLedger(novelId);
    },
    getQualityReport: async (novelId) => ({
      novelId,
      summary: { coherence: 0, repetition: 100, pacing: 0, voice: 0, engagement: 0, overall: 20 },
      chapterReports: [],
    }),
  };

  const markdown = await service.buildExportContent("short-story-export", "markdown", "full");
  const json = await service.buildExportContent("short-story-export", "json", "full");

  assert.equal(syncCalls, 0, "export must never trigger payoff ledger auto-sync");
  assert.equal(sawReadScope, 2, "both markdown and json exports must execute within payoff read scope");

  // #742: short story prose and meaningful segment/word statistics
  assert.match(markdown.content, /火钳夹着那本破书，灶台上的煤火还亮着。/);
  assert.match(markdown.content, /她翻开第一页，墨迹未干。/);
  assert.match(markdown.content, /分段总数：2/);
  assert.match(markdown.content, /已有正文分段：2/);
  assert.doesNotMatch(markdown.content, /章节总数：0/);
  assert.doesNotMatch(markdown.content, /已有正文章节：0/);

  const parsed = JSON.parse(json.content);
  assert.equal(parsed.data.chapter.shortStory.segmentCount, 2);
  assert.equal(parsed.data.chapter.shortStory.nonEmptySegmentCount, 2);
  assert.equal(
    parsed.data.chapter.shortStory.content,
    "火钳夹着那本破书，灶台上的煤火还亮着。\n\n她翻开第一页，墨迹未干。",
  );
  assert.ok(parsed.data.chapter.shortStory.wordCount > 0);

  // #746: no fake overall:20 score when QualityReport is empty
  assert.doesNotMatch(markdown.content, /总体质量分：20/);
  assert.match(markdown.content, /质量状态：未评估（暂无质量报告）/);
  assert.match(markdown.content, /质量报告数：0/);
  assert.equal(parsed.data.pipeline.qualityReport.hasQualityReport, false);
  assert.equal(parsed.data.pipeline.qualityReport.totalReports, 0);
  assert.equal(parsed.data.pipeline.qualityReport.summary, null);

  // Control: assessed quality report still outputs real score
  service.novelService.getQualityReport = async (novelId) => ({
    novelId,
    summary: { coherence: 88, repetition: 92, pacing: 84, voice: 86, engagement: 90, overall: 88 },
    chapterReports: [{ chapterId: "c1", coherence: 88, repetition: 92, pacing: 84, voice: 86, engagement: 90, overall: 88 }],
    totalReports: 1,
  });
  const assessedMd = await service.buildExportContent("short-story-export", "markdown", "full");
  const assessedJson = JSON.parse((await service.buildExportContent("short-story-export", "json", "full")).content);
  assert.match(assessedMd.content, /总体质量分：88/);
  assert.match(assessedMd.content, /质量报告数：1/);
  assert.equal(assessedJson.data.pipeline.qualityReport.hasQualityReport, true);
  assert.equal(assessedJson.data.pipeline.qualityReport.totalReports, 1);
  assert.equal(assessedJson.data.pipeline.qualityReport.summary.overall, 88);
});
