const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Database = require("better-sqlite3");
const { PrismaClient } = require("@prisma/client");
const { PrismaBetterSqlite3 } = require("@prisma/adapter-better-sqlite3");
const { initializeTemporarySqliteDatabase } = require("./testInfrastructure/tempSqliteDatabase.cjs");

let prisma;
let originalPrisma;
let tempDir;

test.before(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "market-radar-543-551-"));
  const url = initializeTemporarySqliteDatabase(tempDir, "fixture.db", { autoCleanup: true });
  prisma = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url }) });
  const prismaModule = require("../dist/db/prisma");
  originalPrisma = prismaModule.prisma;
  prismaModule.prisma = prisma;
});

test.after(async () => {
  if (originalPrisma) {
    require("../dist/db/prisma").prisma = originalPrisma;
  }
  await prisma?.$disconnect();
  if (tempDir) {
    assert.equal(fs.realpathSync(path.dirname(tempDir)), fs.realpathSync(os.tmpdir()));
    assert.ok(path.basename(tempDir).startsWith("market-radar-543-551-"));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

async function seedGenreAndStoryMode() {
  const genre = await prisma.novelGenre.upsert({
    where: { id: "genre-urban-545" },
    update: {},
    create: {
      id: "genre-urban-545",
      name: "都市脑洞",
      description: "高概念都市爽文",
      template: "都市脑洞模板",
    },
  });
  const storyMode = await prisma.novelStoryMode.upsert({
    where: { id: "mode-upgrade-545" },
    update: {},
    create: {
      id: "mode-upgrade-545",
      name: "逆袭升级流",
      description: "持续破局升级",
      profileJson: JSON.stringify({
        coreDrive: "不断突破阶层限制",
        readerReward: "频繁正反馈与反转爽点",
        conflictCeiling: "幕后垄断势力",
        paceProfile: "快节奏",
      }),
    },
  });
  return { genre, storyMode };
}

test("#545: brief persists before resource recommendation; failure preserves paid brief and retry only runs step 2", async () => {
  const promptRunner = require("../dist/prompting/core/promptRunner");
  const { novelCreateResourceRecommendationService } = require("../dist/services/novel/NovelCreateResourceRecommendationService");
  const { marketRadarService } = require("../dist/modules/marketRadar/application/MarketRadarService");
  const { genre, storyMode } = await seedGenreAndStoryMode();

  const scan = await prisma.marketScanRun.create({
    data: {
      id: "scan-545",
      status: "succeeded",
      progress: 1,
      requestedPlatformsJson: JSON.stringify(["fanqie"]),
      snapshots: {
        create: {
          id: "snap-545",
          platform: "fanqie",
          listKey: "new_book",
          listLabel: "新书榜",
          channel: "general",
          sourceUrl: "https://example.com/fanqie",
          items: {
            create: {
              id: "item-545",
              rank: 1,
              title: "规则测试作品",
              sourceUrl: "https://example.com/book-545",
            },
          },
        },
      },
      reports: {
        create: {
          id: "report-545",
          summary: "本期市场摘要",
          structuredDataJson: JSON.stringify({
            signals: [{
              id: "sig-545",
              kind: "opportunity",
              label: "反套路职场逆袭",
              summary: "主角靠信息差反制上司并建立独立渠道",
              direction: "current",
              heat: 88,
              crowding: 35,
              recommended: true,
            }],
            productionFoundationSync: {},
          }),
        },
      },
    },
  });

  let step1Calls = 0;
  let step2Calls = 0;
  let failStep2 = true;
  let lastStep2Input = null;
  const originalResolveRequired = novelCreateResourceRecommendationService.resolveRequired;

  promptRunner.setPromptRunnerStructuredInvokerForTests(async (input) => {
    if (input.label.startsWith("market_radar.creative_brief")) {
      step1Calls += 1;
      assert.equal(input.reasoningEnabled, false);
      assert.equal(input.promptMeta?.taskId, scan.id);
      return {
        data: {
          summary: "聚焦反套路职场逆袭的差异化开书简报",
          creativeSeed: {
            openingIdea: "刚被顶替功劳的基层审计员意外获得财务异常回溯能力，开局当场戳穿部门黑账并保住项目主导权。",
            coreAdvantage: "能回溯任意票据和合同背后的隐藏流向",
            bookSellingPoint: "职场降维反杀与高密度爽点反转",
            first30ChapterPromise: "前30章完成从背锅新人到独立审计顾问的逆袭，拿下首个大案",
          },
          promptBlock: "围绕反套路职场逆袭展开，保持快节奏爽点。",
        },
        repairUsed: false,
        repairAttempts: 0,
        tokenUsage: null,
        diagnostics: {
          target: { provider: "deepseek", model: "deepseek-chat" },
          strategy: "json_schema",
          profile: "standard",
          reasoningForcedOff: false,
          fallbackAvailable: false,
          fallbackUsed: false,
          errorCategory: null,
        },
      };
    }
    throw new Error(`Unexpected prompt: ${input.label}`);
  });

  novelCreateResourceRecommendationService.resolveRequired = async (input) => {
    step2Calls += 1;
    lastStep2Input = input;
    if (failStep2) {
      throw new Error("资源推荐模型超时");
    }
    return {
      genreId: genre.id,
      primaryStoryModeId: storyMode.id,
      recommendation: {
        summary: "推荐都市脑洞 + 逆袭升级流",
        genre: { id: genre.id, name: genre.name, path: genre.name, source: "ai_recommended", reason: "贴合职场反杀" },
        primaryStoryMode: { id: storyMode.id, name: storyMode.name, path: storyMode.name, source: "ai_recommended", reason: "持续反转" },
        secondaryStoryMode: null,
        powerSystem: { mode: "none", reason: "现代职场无需战力体系", source: "ai_recommended" },
        caution: null,
        recommendedAt: new Date().toISOString(),
      },
      promptBlock: "题材基底：都市脑洞",
    };
  };

  try {
    const brief = await marketRadarService.createBrief({
      reportId: "report-545",
      signalIds: ["sig-545"],
      influenceMode: "differentiate",
    });

    assert.equal(step1Calls, 1);
    assert.equal(step2Calls, 1);
    assert.equal(lastStep2Input.taskId, scan.id);
    assert.equal(lastStep2Input.stage, "market_radar");
    assert.equal(lastStep2Input.itemKey, "brief_resource_recommendation");
    assert.equal(lastStep2Input.entrypoint, "market_radar");
    assert.equal(lastStep2Input.reasoningEnabled, false);

    // Step 1 brief MUST be persisted even though Step 2 failed
    assert.ok(brief.id);
    assert.equal(brief.foundationStatus, "failed");
    assert.match(brief.foundationWarning ?? "", /资源推荐模型超时/);
    assert.equal(brief.productionFoundation, null);
    assert.ok(brief.creativeSeed?.openingIdea.includes("基层审计员"));

    const persisted = await marketRadarService.getBrief(brief.id);
    assert.equal(persisted?.foundationStatus, "failed");
    assert.equal(persisted?.summary, brief.summary);

    // Downstream consumer handles missing productionFoundation cleanly
    const candidateBrief = await marketRadarService.getBriefForCandidateInput(brief.id, {
      idea: brief.creativeSeed.openingIdea,
    });
    assert.ok(candidateBrief.marketBriefPrompt.includes("围绕反套路职场逆袭展开"));

    // Retry only runs Step 2 — Step 1 must NOT be called again
    failStep2 = false;
    const retried = await marketRadarService.retryBriefFoundation(brief.id);
    assert.equal(step1Calls, 1);
    assert.equal(step2Calls, 2);
    assert.equal(retried.id, brief.id);
    assert.equal(retried.foundationStatus, "resolved");
    assert.equal(retried.foundationWarning, null);
    assert.equal(retried.productionFoundation?.genre.id, genre.id);
    assert.equal(retried.productionFoundation?.genre.source, "market_recommended");

    // Second retry is idempotent (0 additional LLM calls)
    const idempotent = await marketRadarService.retryBriefFoundation(brief.id);
    assert.equal(step1Calls, 1);
    assert.equal(step2Calls, 2);
    assert.equal(idempotent.foundationStatus, "resolved");
  } finally {
    promptRunner.setPromptRunnerStructuredInvokerForTests();
    novelCreateResourceRecommendationService.resolveRequired = originalResolveRequired;
  }
});

test("#551: startScan never falls back past a newer failed run, returns reused metadata, and honors force=true", async () => {
  const { marketRadarService } = require("../dist/modules/marketRadar/application/MarketRadarService");
  await prisma.marketScanRun.deleteMany({});
  const oldImmediate = global.setImmediate;
  let scheduledCollects = 0;
  global.setImmediate = () => {
    scheduledCollects += 1;
    return {};
  };

  try {
    const now = Date.now();
    // 1. Older succeeded run + newer failed run within 30 min -> must NOT reuse older succeeded run
    await prisma.marketScanRun.create({
      data: {
        id: "scan-551-old-ok",
        status: "succeeded",
        progress: 1,
        requestedPlatformsJson: JSON.stringify(["fanqie"]),
        createdAt: new Date(now - 5 * 60 * 1000),
      },
    });
    await prisma.marketScanRun.create({
      data: {
        id: "scan-551-new-fail",
        status: "failed",
        progress: 1,
        requestedPlatformsJson: JSON.stringify(["fanqie"]),
        lastError: "采集失败",
        createdAt: new Date(now - 1 * 60 * 1000),
      },
    });

    const afterFailure = await marketRadarService.startScan(["fanqie"]);
    assert.notEqual(afterFailure.id, "scan-551-old-ok");
    assert.notEqual(afterFailure.id, "scan-551-new-fail");
    assert.equal(afterFailure.reused, false);
    assert.equal(scheduledCollects, 1);

    // 2. While that new scan is queued, even force=true reuses the active scan instead of duplicating
    const activeReuse = await marketRadarService.startScan(["fanqie"], { force: true });
    assert.equal(activeReuse.id, afterFailure.id);
    assert.equal(activeReuse.reused, true);
    assert.equal(scheduledCollects, 1);

    // 3. Mark it ready -> normal startScan reuses it with reused=true; force=true starts a new scan
    await prisma.marketScanRun.update({
      where: { id: afterFailure.id },
      data: { status: "ready", progress: 1, finishedAt: new Date() },
    });
    const normalReuse = await marketRadarService.startScan(["fanqie"]);
    assert.equal(normalReuse.id, afterFailure.id);
    assert.equal(normalReuse.reused, true);
    assert.equal(scheduledCollects, 1);

    const forced = await marketRadarService.startScan(["fanqie"], { force: true });
    assert.notEqual(forced.id, afterFailure.id);
    assert.equal(forced.reused, false);
    assert.equal(scheduledCollects, 2);
  } finally {
    global.setImmediate = oldImmediate;
  }
});

test("#543 & #544: analysis persists resolved provider/model on success, logs stage/platform and preserves progress on failure", async () => {
  const promptRunner = require("../dist/prompting/core/promptRunner");
  const { marketRadarService } = require("../dist/modules/marketRadar/application/MarketRadarService");
  const { genre, storyMode } = await seedGenreAndStoryMode();

  const createTwoPlatformScan = async (id) => prisma.marketScanRun.create({
    data: {
      id,
      status: "ready",
      progress: 1,
      requestedPlatformsJson: JSON.stringify(["fanqie", "qidian"]),
      snapshots: {
        create: [
          {
            id: `${id}-snap-fq`,
            platform: "fanqie",
            listKey: "new_book",
            listLabel: "新书榜",
            channel: "general",
            sourceUrl: "https://example.com/fq",
            items: {
              create: { id: `${id}-item-fq`, rank: 1, title: "番茄测试书", sourceUrl: "https://example.com/fq1" },
            },
          },
          {
            id: `${id}-snap-qd`,
            platform: "qidian",
            listKey: "new_book",
            listLabel: "新书榜",
            channel: "general",
            sourceUrl: "https://example.com/qd",
            items: {
              create: { id: `${id}-item-qd`, rank: 1, title: "起点测试书", sourceUrl: "https://example.com/qd1" },
            },
          },
        ],
      },
    },
  });

  // Case A: Failure on qidian digest -> logs structured error, preserves progress < 1, includes stage/platform in lastError
  await createTwoPlatformScan("scan-544-fail");
  const loggedErrors = [];
  const originalConsoleError = console.error;
  console.error = (...args) => { loggedErrors.push(args); };
  const scheduled = [];
  const oldImmediate = global.setImmediate;
  global.setImmediate = (fn) => { scheduled.push(fn); return {}; };

  promptRunner.setPromptRunnerStructuredInvokerForTests(async (input) => {
    if (input.promptMeta?.itemKey === "digest_fanqie") {
      return {
        data: {
          platformSummary: "番茄摘要",
          signals: [{ kind: "genre", label: "都市脑洞", summary: "高概念", heat: 80, crowding: 40 }],
        },
        repairUsed: false,
        repairAttempts: 0,
        tokenUsage: null,
        diagnostics: {
          target: { provider: "deepseek", model: "deepseek-chat" },
          strategy: "json_schema",
          profile: "standard",
          reasoningForcedOff: false,
          fallbackAvailable: false,
          fallbackUsed: false,
          errorCategory: null,
        },
      };
    }
    if (input.promptMeta?.itemKey === "digest_qidian") {
      // Wait briefly so fanqie finishes and advances progress to 0.40 first
      await new Promise((resolve) => setTimeout(resolve, 25));
      throw new Error("上游模型输出截断");
    }
    throw new Error(`Unexpected prompt: ${input.label}`);
  });

  try {
    const started = await marketRadarService.startAnalysis("scan-544-fail", {
      selectedItemIds: ["scan-544-fail-item-fq", "scan-544-fail-item-qd"],
    });
    assert.equal(started.status, "analyzing");
    assert.equal(scheduled.length, 1);

    await scheduled[0]();
    let failedRun = await marketRadarService.getScan("scan-544-fail");
    for (let i = 0; i < 40 && failedRun?.status === "analyzing"; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 25));
      failedRun = await marketRadarService.getScan("scan-544-fail");
    }
    assert.equal(failedRun.status, "ready");
    assert.ok(failedRun.progress < 1, `Expected failed progress < 1, got ${failedRun.progress}`);
    assert.ok(failedRun.progress >= 0.4, `Expected fanqie digest progress >= 0.4, got ${failedRun.progress}`);
    assert.match(failedRun.lastError ?? "", /起点中文网分榜摘要/);
    assert.match(failedRun.lastError ?? "", /上游模型输出截断/);

    const structuredLog = loggedErrors.find((entry) => entry[0] === "[market-radar] analysis failed");
    assert.ok(structuredLog, "Expected structured console.error log for analysis failure");
    assert.equal(structuredLog[1].runId, "scan-544-fail");
    assert.equal(structuredLog[1].stage, "platform_digest");
    assert.equal(structuredLog[1].platform, "qidian");

    // Case B: Full success -> persists resolvedProvider / resolvedModel from diagnostics.target even when options omitted them
    await createTwoPlatformScan("scan-543-ok");
    scheduled.length = 0;

    promptRunner.setPromptRunnerStructuredInvokerForTests(async (input) => {
      if (input.label.startsWith("market_radar.platform_digest")) {
        return {
          data: {
            platformSummary: "平台摘要",
            signals: [{ kind: "genre", label: "都市脑洞", summary: "高概念", heat: 82, crowding: 38 }],
          },
          repairUsed: false,
          repairAttempts: 0,
          tokenUsage: null,
          diagnostics: {
            target: { provider: "deepseek", model: "deepseek-chat" },
            strategy: "json_schema",
            profile: "standard",
            reasoningForcedOff: false,
            fallbackAvailable: false,
            fallbackUsed: false,
            errorCategory: null,
          },
        };
      }
      if (input.label.startsWith("market_radar.cross_platform_synthesis")) {
        return {
          data: {
            summary: "综合市场趋势结论",
            signals: [{
              id: "sig-ok-1",
              kind: "opportunity",
              label: "反套路职场逆袭",
              summary: "主角靠专业技能与信息差破局",
              direction: "current",
              heat: 85,
              crowding: 32,
              recommended: true,
            }],
            productionFoundation: {
              genre: { existingId: genre.id, name: genre.name, reason: "契合市场热点" },
              primaryStoryMode: { existingId: storyMode.id, name: storyMode.name, reason: "节奏紧凑" },
              secondaryStoryMode: null,
            },
          },
          repairUsed: false,
          repairAttempts: 0,
          tokenUsage: null,
          diagnostics: {
            target: { provider: "openai", model: "gpt-4.1-mini" },
            strategy: "json_schema",
            profile: "standard",
            reasoningForcedOff: false,
            fallbackAvailable: true,
            fallbackUsed: true,
            errorCategory: null,
          },
        };
      }
      throw new Error(`Unexpected prompt: ${input.label}`);
    });

    await marketRadarService.startAnalysis("scan-543-ok", {
      selectedItemIds: ["scan-543-ok-item-fq", "scan-543-ok-item-qd"],
    });
    assert.equal(scheduled.length, 1);
    await scheduled[0]();
    let succeededRun = await marketRadarService.getScan("scan-543-ok");
    for (let i = 0; i < 40 && succeededRun?.status === "analyzing"; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 25));
      succeededRun = await marketRadarService.getScan("scan-543-ok");
    }
    assert.equal(succeededRun.status, "succeeded");
    assert.equal(succeededRun.progress, 1);
    assert.equal(succeededRun.provider, "openai");
    assert.equal(succeededRun.model, "gpt-4.1-mini");
    assert.equal(succeededRun.fallbackUsed, true);
    assert.equal(succeededRun.executionDiagnostics?.fallbackUsed, true);
    assert.deepEqual(succeededRun.executionDiagnostics?.fallbackStages, ["cross_platform_synthesis"]);
    assert.equal(succeededRun.report?.fallbackUsed, true);
    assert.equal(succeededRun.report?.executionDiagnostics?.fallbackUsed, true);
    assert.equal(succeededRun.report?.summary, "综合市场趋势结论");
  } finally {
    console.error = originalConsoleError;
    global.setImmediate = oldImmediate;
    promptRunner.setPromptRunnerStructuredInvokerForTests();
  }
});

test("#546: LLM usage tracking persists marketScanRunId without overloading workflowTaskId or runId, and SQLite migration upgrades legacy table", async () => {
  const { runWithLlmUsageTracking } = require("../dist/llm/usageTracking");
  const { attachLLMUsageTracking } = require("../dist/llm/compatibility/invocation");

  const fakeLlm = {
    invoke: async () => ({
      content: "ok",
      usage_metadata: { input_tokens: 120, output_tokens: 45, total_tokens: 165 },
    }),
    stream: async () => ({ async *[Symbol.asyncIterator]() {} }),
    batch: async () => [],
  };

  const tracked = attachLLMUsageTracking(fakeLlm, {
    provider: "deepseek",
    model: "deepseek-chat",
    requestProtocol: "openai-compatible",
    promptMeta: {
      promptId: "market_radar.platform_digest",
      promptVersion: "v2",
      stage: "market_radar",
      taskId: "scan-546-ctx",
    },
  });

  await runWithLlmUsageTracking({ marketScanRunId: "scan-546-ctx", stage: "market_radar" }, async () => {
    await tracked.invoke("hello");
  });

  const rows = await prisma.llmInvocationUsageRecord.findMany({
    where: { marketScanRunId: "scan-546-ctx" },
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].marketScanRunId, "scan-546-ctx");
  assert.equal(rows[0].runId, null);
  assert.equal(rows[0].workflowTaskId, null);
  assert.equal(rows[0].stage, "market_radar");
  assert.equal(rows[0].promptId, "market_radar.platform_digest");
  assert.equal(rows[0].totalTokens, 165);

  // Also test fallback from promptMeta.taskId when stage === "market_radar" without explicit AsyncLocalStorage wrapper
  const trackedFallback = attachLLMUsageTracking({
    invoke: async () => ({
      content: "ok",
      usage_metadata: { input_tokens: 50, output_tokens: 20, total_tokens: 70 },
    }),
    stream: async () => ({ async *[Symbol.asyncIterator]() {} }),
    batch: async () => [],
  }, {
    provider: "deepseek",
    model: "deepseek-chat",
    requestProtocol: "openai-compatible",
    promptMeta: {
      promptId: "novel.create.resource_recommendation",
      promptVersion: "v1",
      stage: "market_radar",
      taskId: "scan-546-meta",
    },
  });
  await trackedFallback.invoke("hello");
  const metaRows = await prisma.llmInvocationUsageRecord.findMany({
    where: { marketScanRunId: "scan-546-meta" },
  });
  assert.equal(metaRows.length, 1);
  assert.equal(metaRows[0].workflowTaskId, null);

  // Verify SQLite incremental migration cleanly adds column & index to an existing table
  const migDir = fs.mkdtempSync(path.join(os.tmpdir(), "llm-usage-546-mig-"));
  try {
    const db = new Database(path.join(migDir, "legacy.db"));
    db.exec(`
      CREATE TABLE "LlmInvocationUsageRecord" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "runId" TEXT,
        "startedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "finishedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "requestProtocol" TEXT NOT NULL DEFAULT 'openai-compatible',
        "status" TEXT NOT NULL DEFAULT 'completed',
        "cacheUsageStatus" TEXT NOT NULL DEFAULT 'unavailable'
      );
      INSERT INTO "LlmInvocationUsageRecord" ("id") VALUES ('legacy-1');
    `);
    const sql = fs.readFileSync(
      path.resolve(__dirname, "../src/prisma/migrations.sqlite/20261223231500_llm_usage_market_scan_run_id/migration.sql"),
      "utf8",
    );
    db.exec(sql);
    db.prepare('INSERT INTO "LlmInvocationUsageRecord" ("id", "marketScanRunId") VALUES (?, ?)').run("new-1", "scan-mig-1");
    const migrated = db.prepare('SELECT "id", "marketScanRunId" FROM "LlmInvocationUsageRecord" ORDER BY "id" ASC').all();
    assert.deepEqual(migrated, [
      { id: "legacy-1", marketScanRunId: null },
      { id: "new-1", marketScanRunId: "scan-mig-1" },
    ]);
    db.close();
  } finally {
    assert.equal(fs.realpathSync(path.dirname(migDir)), fs.realpathSync(os.tmpdir()));
    assert.ok(path.basename(migDir).startsWith("llm-usage-546-mig-"));
    fs.rmSync(migDir, { recursive: true, force: true });
  }
});

test("#545 boundary: concurrent retryBriefFoundation deduplicates LLM calls and late failure never overwrites resolved foundation", async () => {
  const { MarketRadarService } = require("../dist/modules/marketRadar/application/MarketRadarService");
  const { novelCreateResourceRecommendationService } = require("../dist/services/novel/NovelCreateResourceRecommendationService");
  const { genre, storyMode } = await seedGenreAndStoryMode();

  const scan = await prisma.marketScanRun.create({
    data: {
      id: "scan-545-race",
      status: "succeeded",
      progress: 1,
      requestedPlatformsJson: JSON.stringify(["fanqie"]),
      reports: {
        create: {
          id: "report-545-race",
          summary: "并发简报测试",
          structuredDataJson: JSON.stringify({ signals: [], productionFoundationSync: {} }),
        },
      },
    },
  });
  const createPendingBrief = (id) => prisma.marketCreativeBrief.create({
    data: {
      id,
      reportId: "report-545-race",
      influenceMode: "differentiate",
      selectedSignalsJson: JSON.stringify({
        signals: [{ id: "s1", kind: "opportunity", label: "信号", summary: "摘要", direction: "current", heat: 80, crowding: 30, recommended: true }],
        creativeSeed: {
          openingIdea: "开局思路",
          coreAdvantage: "核心优势",
          bookSellingPoint: "卖点",
          first30ChapterPromise: "承诺",
        },
        productionFoundation: null,
        foundationStatus: "failed",
        foundationWarning: "上次失败",
      }),
      summary: "简报摘要",
      promptBlock: "Prompt块",
    },
  });

  const makeFoundation = () => ({
    genreId: genre.id,
    primaryStoryModeId: storyMode.id,
    recommendation: {
      summary: "推荐都市脑洞",
      genre: { id: genre.id, name: genre.name, path: genre.name, source: "ai_recommended", reason: "匹配" },
      primaryStoryMode: { id: storyMode.id, name: storyMode.name, path: storyMode.name, source: "ai_recommended", reason: "匹配" },
      secondaryStoryMode: null,
      powerSystem: { mode: "none", reason: "无", source: "ai_recommended" },
      caution: null,
      recommendedAt: new Date().toISOString(),
    },
    promptBlock: "题材基底：都市脑洞",
  });

  const originalResolveRequired = novelCreateResourceRecommendationService.resolveRequired;
  try {
    // 1. Same-instance concurrent retries coalesce onto a single LLM call
    await createPendingBrief("brief-545-singleflight");
    let singleFlightCalls = 0;
    novelCreateResourceRecommendationService.resolveRequired = async () => {
      singleFlightCalls += 1;
      await new Promise((resolve) => setTimeout(resolve, 40));
      return makeFoundation();
    };
    const serviceA = new MarketRadarService();
    const [r1, r2] = await Promise.all([
      serviceA.retryBriefFoundation("brief-545-singleflight"),
      serviceA.retryBriefFoundation("brief-545-singleflight"),
    ]);
    assert.equal(singleFlightCalls, 1);
    assert.equal(r1.productionFoundation?.genre.id, genre.id);
    assert.equal(r2.productionFoundation?.genre.id, genre.id);

    // Different service instances cannot rely on sharing an in-memory promise.
    const inst1 = new MarketRadarService();
    const inst2 = new MarketRadarService();
    await createPendingBrief("brief-545-cross-race");
    singleFlightCalls = 0;
    const results = await Promise.all([inst1, inst2].map(service => service.retryBriefFoundation("brief-545-cross-race")));
    assert.equal(singleFlightCalls, 1);
    assert.ok(results.every(result => result.productionFoundation?.genre.id === genre.id));

    // Concurrent failure is shared. A subsequent explicit retry can claim the same brief.
    const failedId = "brief-545-failed-shared";
    await createPendingBrief(failedId);
    let failedCalls = 0;
    novelCreateResourceRecommendationService.resolveRequired = async () => {
      failedCalls += 1;
      await new Promise(resolve => setTimeout(resolve, 40));
      throw new Error("上次失败");
    };
    const failures = await Promise.allSettled([inst1, inst2].map(service => service.retryBriefFoundation(failedId)));
    assert.equal(failedCalls, 1);
    assert.ok(failures.every(item => item.status === "rejected" && item.reason.message.includes("上次失败")));
    novelCreateResourceRecommendationService.resolveRequired = async () => makeFoundation();
    assert.equal((await inst2.retryBriefFoundation(failedId)).foundationStatus, "resolved");

    // A recovered owner finishes before a stale worker returns an error.
    const staleId = "brief-545-expired";
    await createPendingBrief(staleId);
    let calls = 0;
    novelCreateResourceRecommendationService.resolveRequired = async () => {
      if (++calls > 1) return makeFoundation();
      const row = await prisma.marketCreativeBrief.findUniqueOrThrow({ where: { id: staleId } });
      const selection = JSON.parse(row.selectedSignalsJson);
      selection.foundationLease.expiresAt = Date.now() - 1;
      await prisma.marketCreativeBrief.update({
        where: { id: staleId },
        data: { selectedSignalsJson: JSON.stringify(selection) },
      });
      assert.equal((await inst2.getBrief(staleId)).foundationStatus, "failed");
      const recovered = await inst2.retryBriefFoundation(staleId);
      assert.equal(recovered.foundationStatus, "resolved");
      throw new Error("迟到的推荐失败");
    };
    const late = await inst1.retryBriefFoundation(staleId);
    assert.equal(calls, 2);
    assert.equal(late.foundationStatus, "resolved");
    const dbRow = await inst1.getBrief(staleId);
    assert.equal(dbRow?.foundationStatus, "resolved");
    assert.equal(dbRow?.productionFoundation?.genre.id, genre.id);
    assert.equal(dbRow?.foundationWarning, null);
    assert.ok(scan.id);
  } finally {
    novelCreateResourceRecommendationService.resolveRequired = originalResolveRequired;
  }
});

test("#544 boundary: late digest from failed round 1 cannot advance progress of retried round 2 (analysisToken fence + AbortSignal)", async () => {
  const promptRunner = require("../dist/prompting/core/promptRunner");
  const { MarketRadarService } = require("../dist/modules/marketRadar/application/MarketRadarService");
  const service = new MarketRadarService();

  await prisma.marketScanRun.create({
    data: {
      id: "scan-544-fence",
      status: "ready",
      progress: 1,
      requestedPlatformsJson: JSON.stringify(["fanqie", "qidian"]),
      snapshots: {
        create: [
          {
            id: "snap-544-f-fq",
            platform: "fanqie",
            listKey: "new_book",
            listLabel: "新书榜",
            channel: "general",
            sourceUrl: "https://example.com/fq",
            items: { create: { id: "item-544-f-fq", rank: 1, title: "书A", sourceUrl: "https://example.com/a" } },
          },
          {
            id: "snap-544-f-qd",
            platform: "qidian",
            listKey: "new_book",
            listLabel: "新书榜",
            channel: "general",
            sourceUrl: "https://example.com/qd",
            items: { create: { id: "item-544-f-qd", rank: 1, title: "书B", sourceUrl: "https://example.com/b" } },
          },
        ],
      },
    },
  });

  let round = 1;
  let round1FanqieSignal = null;
  let releaseRound1Fanqie;
  const round1FanqieGate = new Promise((resolve) => { releaseRound1Fanqie = resolve; });
  let releaseRound2;
  const round2Gate = new Promise((resolve) => { releaseRound2 = resolve; });
  const scheduled = [];
  const oldImmediate = global.setImmediate;
  const originalConsoleError = console.error;
  console.error = () => {};
  global.setImmediate = (fn) => { scheduled.push(fn); return {}; };

  promptRunner.setPromptRunnerStructuredInvokerForTests(async (input) => {
    if (round === 1) {
      if (input.promptMeta?.itemKey === "digest_qidian") {
        throw new Error("第一轮起点摘要失败");
      }
      if (input.promptMeta?.itemKey === "digest_fanqie") {
        round1FanqieSignal = input.signal;
        // Intentionally wait even after abort to verify DB analysisToken fence too
        await round1FanqieGate;
        return {
          data: {
            platformSummary: "第一轮迟到番茄摘要",
            signals: [{ kind: "genre", label: "玄幻", summary: "旧结果", heat: 70, crowding: 30 }],
          },
          repairUsed: false,
          repairAttempts: 0,
          tokenUsage: null,
          diagnostics: {
            target: { provider: "deepseek", model: "deepseek-chat" },
            strategy: "json_schema",
            profile: "standard",
            reasoningForcedOff: false,
            fallbackAvailable: false,
            fallbackUsed: false,
            errorCategory: null,
          },
        };
      }
    }
    // Round 2 stays paused while Round 1 late digest finishes
    await round2Gate;
    throw new Error("第二轮测试结束");
  });

  try {
    await service.startAnalysis("scan-544-fence", { selectedItemIds: ["item-544-f-fq", "item-544-f-qd"] });
    scheduled[0]();

    // Wait for Round 1 to fail and revert status to ready
    let afterR1 = await service.getScan("scan-544-fence");
    for (let i = 0; i < 40 && afterR1?.status === "analyzing"; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      afterR1 = await service.getScan("scan-544-fence");
    }
    assert.equal(afterR1.status, "ready");
    assert.equal(round1FanqieSignal?.aborted, true, "Expected Round 1 sibling digest AbortSignal to be aborted on failure");

    // Start Round 2 immediately
    round = 2;
    const startedR2 = await service.startAnalysis("scan-544-fence", { selectedItemIds: ["item-544-f-fq", "item-544-f-qd"] });
    assert.equal(startedR2.status, "analyzing");
    assert.equal(startedR2.progress, 0.05);
    scheduled[1]();

    // Release Round 1's late digest and verify it CANNOT touch Round 2's progress (0.05)
    releaseRound1Fanqie();
    await new Promise((resolve) => setTimeout(resolve, 60));

    const duringR2 = await service.getScan("scan-544-fence");
    assert.equal(duringR2.status, "analyzing");
    assert.equal(duringR2.progress, 0.05, `Late Round 1 digest corrupted Round 2 progress to ${duringR2.progress}`);

    // Clean up Round 2
    releaseRound2();
    await new Promise((resolve) => setTimeout(resolve, 60));
  } finally {
    console.error = originalConsoleError;
    global.setImmediate = oldImmediate;
    promptRunner.setPromptRunnerStructuredInvokerForTests();
  }
});

test("#551 boundary: concurrent force scans create only one run and active scans older than 30 min are still reused", async () => {
  const { MarketRadarService } = require("../dist/modules/marketRadar/application/MarketRadarService");
  const service = new MarketRadarService();
  await prisma.marketScanRun.deleteMany({});
  const oldImmediate = global.setImmediate;
  let scheduledCollects = 0;
  global.setImmediate = () => {
    scheduledCollects += 1;
    return {};
  };

  try {
    // 1. Two concurrent force=true scans for the same platform set must create ONLY ONE MarketScanRun
    const [scanA, scanB] = await Promise.all([
      service.startScan(["jinjiang"], { force: true }),
      service.startScan(["jinjiang"], { force: true }),
    ]);
    assert.equal(scanA.id, scanB.id);
    assert.deepEqual([scanA.reused, scanB.reused].sort(), [false, true]);
    assert.equal(scheduledCollects, 1);
    const jjCount = await prisma.marketScanRun.count({
      where: { requestedPlatformsJson: JSON.stringify(["jinjiang"]) },
    });
    assert.equal(jjCount, 1);

    // 2. Active scan older than 30 minutes (45 min old, status=running) must still be reused even with force=true
    const oldRunning = await prisma.marketScanRun.create({
      data: {
        id: "scan-551-old-running",
        status: "running",
        progress: 0.4,
        requestedPlatformsJson: JSON.stringify(["qidian"]),
        createdAt: new Date(Date.now() - 45 * 60 * 1000),
      },
    });
    const reusedNormal = await service.startScan(["qidian"]);
    const reusedForce = await service.startScan(["qidian"], { force: true });
    assert.equal(reusedNormal.id, oldRunning.id);
    assert.equal(reusedNormal.reused, true);
    assert.equal(reusedForce.id, oldRunning.id);
    assert.equal(reusedForce.reused, true);
    assert.equal(scheduledCollects, 1);

    // 3. Verify SQLite incremental migration for analysisToken cleanly alters legacy MarketScanRun
    const migDir = fs.mkdtempSync(path.join(os.tmpdir(), "market-scan-token-mig-"));
    try {
      const db = new Database(path.join(migDir, "legacy.db"));
      db.exec(`
        CREATE TABLE "MarketScanRun" (
          "id" TEXT NOT NULL PRIMARY KEY,
          "status" TEXT NOT NULL DEFAULT 'queued',
          "progress" REAL NOT NULL DEFAULT 0,
          "requestedPlatformsJson" TEXT NOT NULL
        );
        INSERT INTO "MarketScanRun" ("id", "requestedPlatformsJson") VALUES ('legacy-scan', '["fanqie"]');
      `);
      const sql = fs.readFileSync(
        path.resolve(__dirname, "../src/prisma/migrations.sqlite/20261223235000_market_scan_analysis_token/migration.sql"),
        "utf8",
      );
      db.exec(sql);
      db.prepare('UPDATE "MarketScanRun" SET "analysisToken" = ? WHERE "id" = ?').run("tok-1", "legacy-scan");
      const row = db.prepare('SELECT "id", "analysisToken" FROM "MarketScanRun" WHERE "id" = ?').get("legacy-scan");
      assert.deepEqual(row, { id: "legacy-scan", analysisToken: "tok-1" });
      db.close();
    } finally {
      assert.equal(fs.realpathSync(path.dirname(migDir)), fs.realpathSync(os.tmpdir()));
      assert.ok(path.basename(migDir).startsWith("market-scan-token-mig-"));
      fs.rmSync(migDir, { recursive: true, force: true });
    }
  } finally {
    global.setImmediate = oldImmediate;
  }
});

test("#551: match the full platform set before limiting history, and coordinate force across instances", async () => {
  const { MarketRadarService } = require("../dist/modules/marketRadar/application/MarketRadarService");
  const left = new MarketRadarService();
  const right = new MarketRadarService();
  let scheduled = 0;
  left.collectRankings = right.collectRankings = async () => { scheduled += 1; };
  const requested = ["fanqie", "qidian", "jinjiang"];
  const saved = JSON.stringify(["jinjiang", "fanqie", "qidian"]);
  const now = Date.now();
  const id = "scan-551-match";
  await prisma.marketScanRun.create({
    data: { id, requestedPlatformsJson: saved, status: "ready", progress: 1, createdAt: new Date(now - 300000) },
  });
  await prisma.marketScanRun.createMany({
    data: Array.from({ length: 21 }, (_, index) => ({
      id: "scan-551-other-" + index, requestedPlatformsJson: '["fanqie"]',
      status: "running", createdAt: new Date(now - index * 1000),
    })),
  });
  const snapshot = await left.startScan(requested);
  assert.equal(snapshot.id, id);
  assert.equal(snapshot.reused, true);
  await prisma.marketScanRun.update({ where: { id }, data: { status: "analyzing" } });
  assert.equal((await right.startScan(requested, { force: true })).id, id);
  await prisma.marketScanRun.update({ where: { id }, data: { status: "failed" } });
  const [a, b] = await Promise.all([
    left.startScan(requested, { force: true }),
    right.startScan([...requested].reverse(), { force: true }),
  ]);
  assert.notEqual(a.id, id);
  assert.equal(a.id, b.id);
  assert.notEqual(a.reused, b.reused);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(scheduled, 1);
});

test("#545 heartbeat: lease renewal keeps foundationStatus pending and clears stale warning while retry runs", async () => {
  const { resolveBriefFoundation } = require("../dist/modules/marketRadar/application/briefFoundationLease");
  const { MarketRadarService } = require("../dist/modules/marketRadar/application/MarketRadarService");
  const { genre, storyMode } = await seedGenreAndStoryMode();

  const scan = await prisma.marketScanRun.create({
    data: {
      id: "scan-545-heartbeat",
      status: "succeeded",
      progress: 1,
      requestedPlatformsJson: JSON.stringify(["fanqie"]),
      reports: {
        create: {
          id: "report-545-heartbeat",
          summary: "心跳续租测试",
          structuredDataJson: JSON.stringify({ signals: [], productionFoundationSync: {} }),
        },
      },
    },
  });
  const briefRow = await prisma.marketCreativeBrief.create({
    data: {
      id: "brief-545-heartbeat",
      reportId: "report-545-heartbeat",
      influenceMode: "differentiate",
      selectedSignalsJson: JSON.stringify({
        signals: [{ id: "s1", kind: "opportunity", label: "信号", summary: "摘要", direction: "current", heat: 80, crowding: 30, recommended: true }],
        creativeSeed: { openingIdea: "开局", coreAdvantage: "优势", bookSellingPoint: "卖点", first30ChapterPromise: "承诺" },
        productionFoundation: null,
        foundationStatus: "failed",
        foundationWarning: "上次失败报错",
      }),
      summary: "简报摘要",
      promptBlock: "Prompt块",
    },
  });

  const service = new MarketRadarService();
  let initialLeaseExpiresAt = 0;
  let observedRenewedLease = false;
  // Longer lease absorbs timer jitter under full quality-suite CPU load; heartbeat stays frequent.
  const leaseMs = 2500;
  const resolved = await resolveBriefFoundation(briefRow, async () => {
    const claimed = await prisma.marketCreativeBrief.findUniqueOrThrow({ where: { id: briefRow.id } });
    initialLeaseExpiresAt = JSON.parse(claimed.selectedSignalsJson).foundationLease.expiresAt;
    // Wait until a heartbeat has actually extended the lease — do not assume timers fire on schedule under suite load.
    const waitDeadline = Date.now() + 8000;
    while (Date.now() < waitDeadline) {
      await new Promise((resolve) => setTimeout(resolve, 25));
      const midRow = await prisma.marketCreativeBrief.findUniqueOrThrow({ where: { id: briefRow.id } });
      const midParsed = JSON.parse(midRow.selectedSignalsJson);
      if (midParsed.foundationLease?.expiresAt > initialLeaseExpiresAt) {
        observedRenewedLease = true;
        assert.equal(midParsed.foundationStatus, "pending");
        assert.equal(midParsed.foundationWarning, null);
        const projected = await service.getBrief(briefRow.id);
        assert.equal(projected?.foundationStatus, "pending");
        assert.equal(projected?.foundationWarning, null);
        break;
      }
    }
    return {
      summary: "推荐都市脑洞",
      genre: { id: genre.id, name: genre.name, path: genre.name, source: "market_recommended", reason: "匹配" },
      primaryStoryMode: { id: storyMode.id, name: storyMode.name, path: storyMode.name, source: "market_recommended", reason: "匹配" },
      secondaryStoryMode: null,
      powerSystem: { mode: "none", reason: "无", source: "ai_recommended" },
      caution: null,
      recommendedAt: new Date().toISOString(),
    };
  }, { leaseMs, pollMs: 10 });

  assert.equal(observedRenewedLease, true, "Expected lease heartbeat to renew expiresAt during slow recommendation");
  const finalParsed = JSON.parse(resolved.selectedSignalsJson);
  assert.equal(finalParsed.foundationStatus, "resolved");
  assert.equal(finalParsed.foundationWarning, null);
  assert.equal(finalParsed.productionFoundation?.genre.id, genre.id);
  assert.ok(scan.id);
});

test("PR #770: analyzeRankings passes 8m idle / 15m total timeouts, honors env overrides, and keeps createBrief unchanged", async () => {
  const promptRunner = require("../dist/prompting/core/promptRunner");
  const { novelCreateResourceRecommendationService } = require("../dist/services/novel/NovelCreateResourceRecommendationService");
  const { MarketRadarService } = require("../dist/modules/marketRadar/application/MarketRadarService");
  const { genre, storyMode } = await seedGenreAndStoryMode();
  const service = new MarketRadarService();

  const buildRun = async (id) => prisma.marketScanRun.create({
    data: {
      id,
      status: "ready",
      progress: 1,
      requestedPlatformsJson: JSON.stringify(["fanqie"]),
      snapshots: {
        create: {
          id: `${id}-snap`,
          platform: "fanqie",
          listKey: "new_book",
          listLabel: "新书榜",
          channel: "general",
          sourceUrl: "https://example.com/fanqie",
          items: {
            create: {
              id: `${id}-item`,
              rank: 1,
              title: "超时透传测试作品",
              sourceUrl: `https://example.com/${id}`,
            },
          },
        },
      },
    },
  });

  const runDefault = await buildRun("scan-770-default");
  const runEnv = await buildRun("scan-770-env");

  const captured = [];
  const scheduled = [];
  const oldImmediate = global.setImmediate;
  const originalResolveRequired = novelCreateResourceRecommendationService.resolveRequired;
  const prevIdle = process.env.LLM_STREAM_IDLE_TIMEOUT_MS;
  const prevTotal = process.env.LLM_DEFAULT_TIMEOUT_MS;

  global.setImmediate = (fn) => { scheduled.push(fn); return {}; };
  promptRunner.setPromptRunnerStructuredInvokerForTests(async (input) => {
    captured.push({
      label: input.label,
      idleTimeoutMs: input.idleTimeoutMs,
      timeoutMs: input.timeoutMs,
      maxTokens: input.maxTokens,
      taskId: input.promptMeta?.taskId,
    });
    const baseDiagnostics = {
      target: { provider: "deepseek", model: "deepseek-chat" },
      strategy: "json_schema",
      profile: "standard",
      reasoningForcedOff: false,
      fallbackAvailable: false,
      fallbackUsed: false,
      errorCategory: null,
    };
    if (input.label.startsWith("market_radar.platform_digest")) {
      return {
        data: {
          platformSummary: "满足最小长度要求的平台市场归纳摘要内容。",
          signals: Array.from({ length: 5 }, (_, idx) => ({
            id: `sig-${idx + 1}`,
            kind: "genre",
            label: `信号${idx + 1}`,
            summary: "这是一条用于验证分析超时的有效市场信号摘要。",
            direction: "current",
            heat: 70,
            crowding: 40,
            evidenceItemIds: [input.promptMeta?.taskId === runDefault.id ? "scan-770-default-item" : "scan-770-env-item"],
            recommended: idx === 0,
          })),
        },
        repairUsed: false,
        repairAttempts: 0,
        tokenUsage: null,
        diagnostics: baseDiagnostics,
      };
    }
    if (input.label.startsWith("market_radar.cross_platform_synthesis")) {
      const evidenceId = input.promptMeta?.taskId === runDefault.id ? "scan-770-default-item" : "scan-770-env-item";
      const makeBase = (name, existingId) => ({
        existingId,
        name,
        description: "用于测试跨平台综合分析的稳定基底描述。",
        template: "用于测试跨平台综合分析的稳定基底模板内容。",
        reason: "基于榜单证据得出的推荐理由说明。",
        evidenceItemIds: [evidenceId],
      });
      return {
        data: {
          summary: "满足最小长度要求的跨平台市场综合分析摘要文本。",
          signals: Array.from({ length: 8 }, (_, idx) => ({
            id: `syn-sig-${idx + 1}`,
            kind: idx === 0 ? "opportunity" : "genre",
            label: `综合信号${idx + 1}`,
            summary: "这是一条用于验证跨平台综合分析超时的信号摘要。",
            direction: "current",
            heat: 75,
            crowding: 35,
            evidenceItemIds: [evidenceId],
            recommended: idx === 0,
          })),
          productionFoundation: {
            genre: makeBase(genre.name, genre.id),
            primaryStoryMode: { ...makeBase(storyMode.name, storyMode.id), profile: undefined },
            secondaryStoryMode: null,
          },
        },
        repairUsed: false,
        repairAttempts: 0,
        tokenUsage: null,
        diagnostics: baseDiagnostics,
      };
    }
    if (input.label.startsWith("market_radar.creative_brief")) {
      return {
        data: {
          summary: "用于校验创作简报不继承分析超时的简报摘要内容。",
          promptBlock: "围绕选定市场信号生成原创开书约束，避免复刻具体作品信息，保持题材与推进一致。",
          creativeSeed: {
            openingIdea: "基层审计员在背锅危机中获得票据回溯能力，开局当场戳穿黑账并保住关键项目主导权。",
            coreAdvantage: "能识别并回溯异常账目背后的真实流向，但每次回溯都有明确次数与冷却边界。",
            bookSellingPoint: "信息差降维反杀与持续升级的职场破局爽点。",
            first30ChapterPromise: "前30章从边缘新人逆袭为独立顾问并拿下首个核心大案。",
          },
        },
        repairUsed: false,
        repairAttempts: 0,
        tokenUsage: null,
        diagnostics: baseDiagnostics,
      };
    }
    throw new Error(`Unexpected prompt: ${input.label}`);
  });
  novelCreateResourceRecommendationService.resolveRequired = async () => ({
    genreId: genre.id,
    primaryStoryModeId: storyMode.id,
    recommendation: {
      summary: "推荐都市脑洞",
      genre: { id: genre.id, name: genre.name, path: genre.name, source: "ai_recommended", reason: "匹配" },
      primaryStoryMode: { id: storyMode.id, name: storyMode.name, path: storyMode.name, source: "ai_recommended", reason: "匹配" },
      secondaryStoryMode: null,
      powerSystem: { mode: "none", reason: "无", source: "ai_recommended" },
      caution: null,
      recommendedAt: new Date().toISOString(),
    },
    promptBlock: "题材基底：都市脑洞",
  });

  const waitUntilFinished = async (scanId) => {
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      const scan = await service.getScan(scanId);
      if (scan && scan.status !== "analyzing") return scan;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`Timed out waiting for scan ${scanId}`);
  };

  try {
    // 1. Default env: digest & synthesis receive 8m idle / 15m total and preserve maxTokens (3000 / 6000)
    delete process.env.LLM_STREAM_IDLE_TIMEOUT_MS;
    delete process.env.LLM_DEFAULT_TIMEOUT_MS;
    await service.startAnalysis(runDefault.id, { selectedItemIds: ["scan-770-default-item"] });
    scheduled.shift()();
    const finishedDefault = await waitUntilFinished(runDefault.id);
    assert.equal(finishedDefault.status, "succeeded", finishedDefault.lastError ?? "");

    const defaultDigest = captured.find((item) => item.taskId === runDefault.id && item.label.startsWith("market_radar.platform_digest"));
    const defaultSynth = captured.find((item) => item.taskId === runDefault.id && item.label.startsWith("market_radar.cross_platform_synthesis"));
    assert.deepEqual(
      { idleTimeoutMs: defaultDigest?.idleTimeoutMs, timeoutMs: defaultDigest?.timeoutMs, maxTokens: defaultDigest?.maxTokens },
      { idleTimeoutMs: 8 * 60_000, timeoutMs: 15 * 60_000, maxTokens: 3_000 },
    );
    assert.deepEqual(
      { idleTimeoutMs: defaultSynth?.idleTimeoutMs, timeoutMs: defaultSynth?.timeoutMs, maxTokens: defaultSynth?.maxTokens },
      { idleTimeoutMs: 8 * 60_000, timeoutMs: 15 * 60_000, maxTokens: 6_000 },
    );

    // 2. Sync createBrief must NOT inherit background analysis timeouts and keeps maxTokens 2800
    assert.ok(finishedDefault.report?.id);
    await service.createBrief({
      reportId: finishedDefault.report.id,
      signalIds: [finishedDefault.report.signals[0].id],
      influenceMode: "differentiate",
    });
    const briefCall = captured.find((item) => item.label.startsWith("market_radar.creative_brief"));
    assert.deepEqual(
      { idleTimeoutMs: briefCall?.idleTimeoutMs, timeoutMs: briefCall?.timeoutMs, maxTokens: briefCall?.maxTokens },
      { idleTimeoutMs: undefined, timeoutMs: undefined, maxTokens: 2_800 },
    );

    // 3. Explicit env vars override the 8m / 15m context defaults on both digest and synthesis
    process.env.LLM_STREAM_IDLE_TIMEOUT_MS = "120000";
    process.env.LLM_DEFAULT_TIMEOUT_MS = "300000";
    await service.startAnalysis(runEnv.id, { selectedItemIds: ["scan-770-env-item"] });
    scheduled.shift()();
    const finishedEnv = await waitUntilFinished(runEnv.id);
    assert.equal(finishedEnv.status, "succeeded", finishedEnv.lastError ?? "");

    const envDigest = captured.find((item) => item.taskId === runEnv.id && item.label.startsWith("market_radar.platform_digest"));
    const envSynth = captured.find((item) => item.taskId === runEnv.id && item.label.startsWith("market_radar.cross_platform_synthesis"));
    assert.deepEqual(
      { idleTimeoutMs: envDigest?.idleTimeoutMs, timeoutMs: envDigest?.timeoutMs },
      { idleTimeoutMs: 120_000, timeoutMs: 300_000 },
    );
    assert.deepEqual(
      { idleTimeoutMs: envSynth?.idleTimeoutMs, timeoutMs: envSynth?.timeoutMs },
      { idleTimeoutMs: 120_000, timeoutMs: 300_000 },
    );
  } finally {
    global.setImmediate = oldImmediate;
    promptRunner.setPromptRunnerStructuredInvokerForTests();
    novelCreateResourceRecommendationService.resolveRequired = originalResolveRequired;
    if (prevIdle === undefined) delete process.env.LLM_STREAM_IDLE_TIMEOUT_MS;
    else process.env.LLM_STREAM_IDLE_TIMEOUT_MS = prevIdle;
    if (prevTotal === undefined) delete process.env.LLM_DEFAULT_TIMEOUT_MS;
    else process.env.LLM_DEFAULT_TIMEOUT_MS = prevTotal;
  }
});
