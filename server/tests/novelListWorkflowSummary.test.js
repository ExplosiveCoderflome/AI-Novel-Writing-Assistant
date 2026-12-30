const test = require("node:test");
const assert = require("node:assert/strict");

const { NovelCoreCrudService } = require("../dist/services/novel/novelCoreCrudService.js");
const { prisma } = require("../dist/db/prisma.js");

test("listNovels attaches latest visible auto director summary, skips archived tasks, and exposes deduplicated token usage", async () => {
  const originals = {
    directorNextRunFindMany: prisma.directorNextRun.findMany,
    manuscriptProjectFindMany: prisma.manuscriptProject.findMany,
    queryRaw: prisma.$queryRaw,
    novelFindMany: prisma.novel.findMany,
    novelCount: prisma.novel.count,
    workflowFindMany: prisma.novelWorkflowTask.findMany,
    imageAssetFindMany: prisma.imageAsset.findMany,
    imageTaskFindMany: prisma.imageGenerationTask.findMany,
    archiveFindMany: prisma.taskCenterArchive.findMany,
    directorStepFindMany: prisma.directorStepRun.findMany,
  };

  prisma.directorNextRun.findMany = async () => [];
  prisma.manuscriptProject.findMany = async () => [];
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
    prisma.directorNextRun.findMany = originals.directorNextRunFindMany;
    prisma.manuscriptProject.findMany = originals.manuscriptProjectFindMany;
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
    { id: "v1_switched", narrativeForm: "long_novel", directorVersion: "v1", directorEpoch: 2 },
    { id: "v1_paused", narrativeForm: "long_novel", directorVersion: "v1", directorEpoch: 2 },
    { id: "ss_blank", narrativeForm: "short_story", directorVersion: "v1", directorEpoch: 0 },
    { id: "ss_english", narrativeForm: "short_story", directorVersion: "v1", directorEpoch: 0 },
  ];

  // Exercise the real summary SQL, including the order of archive/epoch filtering and LIMIT.
  const db = new (require("better-sqlite3"))(":memory:");
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE Novel (id TEXT PRIMARY KEY, narrativeForm TEXT, directorEpoch INTEGER, writingLanguage TEXT);
    CREATE TABLE NovelWorkflowTask (id TEXT PRIMARY KEY, novelId TEXT, lane TEXT, directorVersion TEXT,
      directorEpoch INTEGER, status TEXT, pendingManualRecovery INTEGER, updatedAt INTEGER);
    CREATE TABLE TaskCenterArchive (taskKind TEXT, taskId TEXT);
    CREATE TABLE DirectorNextRun (id TEXT PRIMARY KEY, novelId TEXT, contractJson TEXT, createdAt INTEGER);
    CREATE TABLE DirectorNextRunControl (runId TEXT PRIMARY KEY, status TEXT);
    INSERT INTO DirectorNextRun VALUES ('r1','v2_gate','{}',1),('r2','v2_gate','{"executionEpoch":0}',2);
    INSERT INTO DirectorNextRunControl VALUES ('r1','failed'),('r2','waiting_gate');
    CREATE TABLE ShortStoryPlan (id TEXT, novelId TEXT, status TEXT);
    CREATE TABLE ShortStorySegment (planId TEXT, content TEXT);
    INSERT INTO NovelWorkflowTask VALUES
      ('archived','v1_switched','auto_director','v1',2,'running',0,4),
      ('old','v1_switched','auto_director','v1',0,'failed',0,3),
      ('foreign','v1_switched','auto_director','v2',2,'failed',0,2),
      ('older','v1_paused','auto_director','v1',2,'running',0,1),
      ('paused','v1_paused','auto_director','v1',2,'queued',1,2),
      ('done','ss_done','creation_studio',NULL,NULL,'failed',0,1),
      ('draft','ss_running','creation_studio',NULL,NULL,'running',0,1),
      ('error','ss_failed','creation_studio',NULL,NULL,'failed',0,1),
      ('blank','ss_blank','creation_studio',NULL,NULL,'failed',0,1),
      ('english','ss_english','creation_studio',NULL,NULL,'failed',0,1);
    INSERT INTO TaskCenterArchive VALUES ('novel_workflow','archived');
    INSERT INTO ShortStoryPlan VALUES ('p1','ss_done','completed'),('p2','ss_blank','completed'),('p3','ss_english','completed');
    INSERT INTO ShortStorySegment VALUES ('p1','正文'),('p2','　 '),('p3','...');
  `);
  for (const book of allCatalogBooks) {
    db.prepare("INSERT INTO Novel VALUES (?,?,?,?)").run(book.id, book.narrativeForm, book.directorEpoch,
      book.id === "ss_english" ? "en" : "zh-CN");
  }
  prisma.$queryRaw = async query => {
    if (query.sql.includes("LlmInvocationUsageRecord") || query.sql.includes('FROM "Chapter"')) return [];
    assert.ok(!query.values.includes("v2_idle"));
    return db.prepare(query.sql).all(...query.values);
  };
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
  prisma.directorNextRun.findMany = async args => {
    assert.deepEqual(args.where.novelId.in, ["v2_idle"]);
    return [];
  };
  prisma.shortStoryPlan.findMany = async args => {
    assert.deepEqual(args.where.novelId.in, ["ss_english"]);
    return [{ novelId: "ss_english", status: "completed", novel: { writingLanguage: "en" }, segments: [{ content: "..." }] }];
  };
  prisma.novelWorkflowTask.findMany = async args => {
    assert.deepEqual(args.where.novelId.in, ["v2_idle"]);
    return [];
  };
  prisma.imageAsset.findMany = async () => [];
  prisma.imageGenerationTask.findMany = async () => [];
  prisma.taskCenterArchive.findMany = async () => [];
  prisma.directorStepRun.findMany = async () => [];
  prisma.manuscriptProject.findMany = async () => [];

  const service = new NovelCoreCrudService();
  const result = await service.listNovels({ page: 1, limit: 1 });
  assert.equal(result.items.length, 1);
  assert.equal(result.total, 9);
  assert.deepEqual(result.workbenchSummary, { running: 1, waiting: 1, ready: 3, issue: 4 });
  const bucketSum = result.workbenchSummary.running
    + result.workbenchSummary.waiting
    + result.workbenchSummary.ready
    + result.workbenchSummary.issue;
  assert.equal(bucketSum, result.total);
});
