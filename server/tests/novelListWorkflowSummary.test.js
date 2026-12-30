const test = require("node:test");
const assert = require("node:assert/strict");

const { NovelCoreCrudService } = require("../dist/services/novel/novelCoreCrudService.js");
const { prisma } = require("../dist/db/prisma.js");

test("listNovels attaches latest visible auto director summary, skips archived tasks, and exposes deduplicated token usage", async () => {
  const originals = {
    queryRaw: prisma.$queryRaw,
    novelFindMany: prisma.novel.findMany,
    novelCount: prisma.novel.count,
    workflowFindMany: prisma.novelWorkflowTask.findMany,
    imageAssetFindMany: prisma.imageAsset.findMany,
    imageTaskFindMany: prisma.imageGenerationTask.findMany,
    archiveFindMany: prisma.taskCenterArchive.findMany,
    directorStepFindMany: prisma.directorStepRun.findMany,
  };

  prisma.$queryRaw = async query => !query.sql.includes("LlmInvocationUsageRecord") ? [] : [
    {novelId:"novel_1",promptTokens:1290,completionTokens:660,totalTokens:1950,llmCallCount:5,lastTokenRecordedAt:new Date("2026-04-02T09:27:00.000Z")},
    {novelId:"novel_2",promptTokens:30,completionTokens:30,totalTokens:60,llmCallCount:1,lastTokenRecordedAt:new Date("2026-04-01T08:00:00.000Z")},
  ];
  prisma.novel.findMany = async () => ([
    {
      id: "novel_1",
      title: "自动导演中的小说",
      description: "测试列表页导演摘要",
      targetAudience: null,
      bookSellingPoint: null,
      competingFeel: null,
      first30ChapterPromise: null,
      commercialTagsJson: null,
      status: "draft",
      writingMode: "original",
      projectMode: null,
      narrativePov: null,
      pacePreference: null,
      styleTone: null,
      emotionIntensity: null,
      aiFreedom: null,
      defaultChapterLength: null,
      estimatedChapterCount: null,
      projectStatus: "in_progress",
      storylineStatus: "not_started",
      outlineStatus: "not_started",
      resourceReadyScore: 25,
      sourceNovelId: null,
      sourceKnowledgeDocumentId: null,
      continuationBookAnalysisId: null,
      continuationBookAnalysisSections: null,
      outline: null,
      structuredOutline: null,
      genreId: null,
      primaryStoryModeId: null,
      secondaryStoryModeId: null,
      worldId: null,
      createdAt: new Date("2026-04-02T08:00:00.000Z"),
      updatedAt: new Date("2026-04-02T09:00:00.000Z"),
      genre: null,
      primaryStoryMode: null,
      secondaryStoryMode: null,
      world: null,
      bible: null,
      bookContract: null,
      _count: {
        chapters: 0,
        characters: 0,
        plotBeats: 0,
      },
    },
    {
      id: "novel_2",
      title: "普通草稿",
      description: null,
      targetAudience: null,
      bookSellingPoint: null,
      competingFeel: null,
      first30ChapterPromise: null,
      commercialTagsJson: null,
      status: "draft",
      writingMode: "original",
      projectMode: null,
      narrativePov: null,
      pacePreference: null,
      styleTone: null,
      emotionIntensity: null,
      aiFreedom: null,
      defaultChapterLength: null,
      estimatedChapterCount: null,
      projectStatus: "not_started",
      storylineStatus: "not_started",
      outlineStatus: "not_started",
      resourceReadyScore: 0,
      sourceNovelId: null,
      sourceKnowledgeDocumentId: null,
      continuationBookAnalysisId: null,
      continuationBookAnalysisSections: null,
      outline: null,
      structuredOutline: null,
      genreId: null,
      primaryStoryModeId: null,
      secondaryStoryModeId: null,
      worldId: null,
      createdAt: new Date("2026-04-02T07:00:00.000Z"),
      updatedAt: new Date("2026-04-02T07:30:00.000Z"),
      genre: null,
      primaryStoryMode: null,
      secondaryStoryMode: null,
      world: null,
      bible: null,
      bookContract: null,
      _count: {
        chapters: 1,
        characters: 1,
        plotBeats: 0,
      },
    },
  ]);

  prisma.novel.count = async () => 2;

  prisma.novelWorkflowTask.findMany = async () => ([
    {
      id: "task_archived",
      title: "自动导演中的小说",
      novelId: "novel_1",
      lane: "auto_director",
      status: "waiting_approval",
      progress: 0.9,
      currentStage: "chapter_execution",
      currentItemKey: "chapter_execution",
      currentItemLabel: "前 10 章可进入章节执行",
      checkpointType: "chapter_batch_ready",
      checkpointSummary: "这条任务应该被归档过滤。",
      resumeTargetJson: null,
      seedPayloadJson: null,
      updatedAt: new Date("2026-04-02T09:30:00.000Z"),
      heartbeatAt: new Date("2026-04-02T09:30:00.000Z"),
      finishedAt: null,
      milestonesJson: null,
      lastError: null,
    },
    {
      id: "task_visible",
      title: "自动导演中的小说",
      novelId: "novel_1",
      lane: "auto_director",
      status: "running",
      progress: 0.45,
      currentStage: "character_setup",
      currentItemKey: "character_setup",
      currentItemLabel: "正在生成角色阵容",
      checkpointType: "character_setup_required",
      checkpointSummary: "当前正在处理角色准备。",
      resumeTargetJson: null,
      seedPayloadJson: null,
      heartbeatAt: new Date("2026-04-02T09:20:00.000Z"),
      finishedAt: null,
      milestonesJson: null,
      lastError: null,
      updatedAt: new Date("2026-04-02T09:20:00.000Z"),
    },
  ]);

  prisma.imageAsset.findMany = async () => [];
  // This test owns an isolated list fixture; absent live steps must not query a developer database.
  prisma.directorStepRun.findMany = async () => [];
  prisma.imageGenerationTask.findMany = async () => [];

  prisma.taskCenterArchive.findMany = async () => ([
    {
      taskId: "task_archived",
    },
  ]);

  try {
    const service = new NovelCoreCrudService();
    const result = await service.listNovels({ page: 1, limit: 20 });

    assert.equal(result.items.length, 2);
    assert.equal(result.items[0].latestAutoDirectorTask.id, "task_visible");
    assert.equal(result.items[0].latestAutoDirectorTask.status, "running");
    assert.equal(result.items[0].latestAutoDirectorTask.currentItemLabel, "正在生成角色阵容");
    assert.equal(result.items[0].latestAutoDirectorTask.displayStatus, "角色准备进行中");
    assert.equal(result.items[0].latestAutoDirectorTask.resumeAction, "查看当前进度");
    assert.equal(result.items[0].latestAutoDirectorTask.lastHealthyStage, "角色准备");
    assert.equal(result.items[0].latestAutoDirectorTask.nextActionLabel, "查看当前进度");
    assert.equal(result.items[0].tokenUsage.totalTokens, 1950);
    assert.equal(result.items[0].tokenUsage.promptTokens, 1290);
    assert.equal(result.items[0].tokenUsage.completionTokens, 660);
    assert.equal(result.items[0].tokenUsage.llmCallCount, 5);
    assert.equal(result.items[0].tokenUsage.lastRecordedAt, "2026-04-02T09:27:00.000Z");
    assert.equal(result.items[1].latestAutoDirectorTask, null);
    assert.equal(result.items[1].tokenUsage.totalTokens, 60);
    assert.deepEqual(result.workbenchSummary, { running: 1, waiting: 0, ready: 1, issue: 0 });
  } finally {
    prisma.$queryRaw = originals.queryRaw;
    prisma.novel.findMany = originals.novelFindMany;
    prisma.novel.count = originals.novelCount;
    prisma.novelWorkflowTask.findMany = originals.workflowFindMany;
    prisma.imageAsset.findMany = originals.imageAssetFindMany;
    prisma.imageGenerationTask.findMany = originals.imageTaskFindMany;
    prisma.taskCenterArchive.findMany = originals.archiveFindMany;
    prisma.directorStepRun.findMany = originals.directorStepFindMany;
  }
});

test("listNovels aggregates workbenchSummary across all pages and includes Director V2 long novels (#744)", async (t) => {
  const originals = {
    queryRaw: prisma.$queryRaw,
    novelFindMany: prisma.novel.findMany,
    novelCount: prisma.novel.count,
    workflowFindMany: prisma.novelWorkflowTask.findMany,
    imageAssetFindMany: prisma.imageAsset.findMany,
    imageTaskFindMany: prisma.imageGenerationTask.findMany,
    archiveFindMany: prisma.taskCenterArchive.findMany,
    directorStepFindMany: prisma.directorStepRun.findMany,
    directorNextRunFindMany: prisma.directorNextRun.findMany,
    shortStoryPlanFindMany: prisma.shortStoryPlan.findMany,
    manuscriptProjectFindMany: prisma.manuscriptProject.findMany,
  };
  t.after(() => {
    prisma.$queryRaw = originals.queryRaw;
    prisma.novel.findMany = originals.novelFindMany;
    prisma.novel.count = originals.novelCount;
    prisma.novelWorkflowTask.findMany = originals.workflowFindMany;
    prisma.imageAsset.findMany = originals.imageAssetFindMany;
    prisma.imageGenerationTask.findMany = originals.imageTaskFindMany;
    prisma.taskCenterArchive.findMany = originals.archiveFindMany;
    prisma.directorStepRun.findMany = originals.directorStepFindMany;
    prisma.directorNextRun.findMany = originals.directorNextRunFindMany;
    prisma.shortStoryPlan.findMany = originals.shortStoryPlanFindMany;
    prisma.manuscriptProject.findMany = originals.manuscriptProjectFindMany;
  });

  const allCatalogBooks = [
    { id: "v2_idle", narrativeForm: "long_novel", directorVersion: "v2", directorEpoch: 0 },
    { id: "v2_gate", narrativeForm: "long_novel", directorVersion: "v2", directorEpoch: 0 },
    { id: "ss_done", narrativeForm: "short_story", directorVersion: "v1", directorEpoch: 0 },
    { id: "ss_running", narrativeForm: "short_story", directorVersion: "v1", directorEpoch: 0 },
    { id: "ss_failed", narrativeForm: "short_story", directorVersion: "v1", directorEpoch: 0 },
  ];

  prisma.$queryRaw = async () => [];
  prisma.novel.count = async () => allCatalogBooks.length;
  prisma.novel.findMany = async (args) => {
    if (args?.take === 1) {
      return [{
        id: "v2_idle",
        directorVersion: "v2",
        directorEpoch: 0,
        title: "导演 V2 新建长篇",
        description: null,
        targetAudience: null,
        bookSellingPoint: null,
        competingFeel: null,
        first30ChapterPromise: null,
        commercialTagsJson: null,
        status: "draft",
        writingMode: "original",
        narrativeForm: "long_novel",
        projectMode: null,
        narrativePov: null,
        pacePreference: null,
        styleTone: null,
        emotionIntensity: null,
        aiFreedom: null,
        defaultChapterLength: null,
        estimatedChapterCount: 60,
        projectStatus: "not_started",
        storylineStatus: "not_started",
        outlineStatus: "not_started",
        resourceReadyScore: null,
        sourceNovelId: null,
        sourceKnowledgeDocumentId: null,
        continuationBookAnalysisId: null,
        continuationBookAnalysisSections: null,
        genreId: null,
        primaryStoryModeId: null,
        secondaryStoryModeId: null,
        worldId: null,
        createdAt: new Date("2026-12-30T08:00:00.000Z"),
        updatedAt: new Date("2026-12-30T08:00:00.000Z"),
        genre: null,
        world: null,
        novelWorld: null,
        shortStoryPlan: null,
        _count: { chapters: 0, characters: 0, plotBeats: 0 },
      }];
    }
    return allCatalogBooks;
  };
  prisma.directorNextRun.findMany = async () => [
    {
      id: "run_gate",
      novelId: "v2_gate",
      contractJson: JSON.stringify({ executionEpoch: 0 }),
      control: { status: "waiting_gate", cursorStepId: null, pauseJson: null },
    },
  ];
  prisma.shortStoryPlan.findMany = async () => [
    {
      novelId: "ss_done",
      status: "completed",
      novel: { writingLanguage: "zh-CN" },
      segments: [{ content: "短篇完稿正文内容" }],
    },
  ];
  prisma.novelWorkflowTask.findMany = async (args) => {
    if (args?.where?.lane !== "creation_studio") return [];
    return [
      {
        id: "cs_done",
        novelId: "ss_done",
        lane: "creation_studio",
        status: "succeeded",
        progress: 1,
        currentStage: "done",
        currentItemKey: null,
        currentItemLabel: null,
        checkpointType: null,
        checkpointSummary: null,
        resumeTargetJson: null,
        seedPayloadJson: null,
        pendingManualRecovery: false,
        lastError: null,
        heartbeatAt: null,
        finishedAt: new Date(),
        milestonesJson: null,
        title: "完稿短篇",
        updatedAt: new Date(),
      },
      {
        id: "cs_run",
        novelId: "ss_running",
        lane: "creation_studio",
        status: "running",
        progress: 0.4,
        currentStage: "drafting",
        currentItemKey: null,
        currentItemLabel: null,
        checkpointType: null,
        checkpointSummary: null,
        resumeTargetJson: null,
        seedPayloadJson: null,
        pendingManualRecovery: false,
        lastError: null,
        heartbeatAt: new Date(),
        finishedAt: null,
        milestonesJson: null,
        title: "推进中短篇",
        updatedAt: new Date(),
      },
      {
        id: "cs_fail",
        novelId: "ss_failed",
        lane: "creation_studio",
        status: "failed",
        progress: 0.2,
        currentStage: "drafting",
        currentItemKey: null,
        currentItemLabel: null,
        checkpointType: null,
        checkpointSummary: null,
        resumeTargetJson: null,
        seedPayloadJson: null,
        pendingManualRecovery: false,
        lastError: "boom",
        heartbeatAt: null,
        finishedAt: new Date(),
        milestonesJson: null,
        title: "失败短篇",
        updatedAt: new Date(),
      },
    ];
  };
  prisma.imageAsset.findMany = async () => [];
  prisma.imageGenerationTask.findMany = async () => [];
  prisma.taskCenterArchive.findMany = async () => [];
  prisma.directorStepRun.findMany = async () => [];
  prisma.manuscriptProject.findMany = async () => [];

  const service = new NovelCoreCrudService();
  const result = await service.listNovels({ page: 1, limit: 1 });
  assert.equal(result.items.length, 1);
  assert.equal(result.total, 5);
  assert.deepEqual(result.workbenchSummary, { running: 1, waiting: 1, ready: 2, issue: 1 });
  const bucketSum = result.workbenchSummary.running
    + result.workbenchSummary.waiting
    + result.workbenchSummary.ready
    + result.workbenchSummary.issue;
  assert.equal(bucketSum, result.total);
});
