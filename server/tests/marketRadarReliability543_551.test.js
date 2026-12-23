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
  const url = initializeTemporarySqliteDatabase(tempDir, "fixture.db");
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
