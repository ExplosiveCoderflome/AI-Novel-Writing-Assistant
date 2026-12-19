const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const express = require("express");
const Sqlite = require("better-sqlite3");
const { fullSchemaSql } = require("../production/persistence/sqliteFixture.cjs");

const database = join(mkdtempSync(join(tmpdir(), "v2-batch-stage-summary-")), "isolated.sqlite");
const sqlite = new Sqlite(database);
sqlite.exec(fullSchemaSql());
sqlite.close();
process.env.DATABASE_URL = `file:${database}`;
process.env.AI_NOVEL_DATABASE_MODE = "sqlite";

const { prisma } = require("../../dist/db/prisma");
const { errorHandler } = require("../../dist/middleware/errorHandler");
const { createDirectorNextRouter } = require("../../dist/modules/director/http/routes");
const { PrismaArtifactLedger } = require("../../dist/modules/director/infrastructure/prismaArtifactLedger");
const {
  getBatchStageSummaryCoverage,
  normalizeBatchStageSummaryRange,
} = require("@ai-novel/shared/types/director/batchStageSummary");
const {
  BATCH_STAGE_SUMMARY_ARTIFACT_TYPE,
  generateDirectorBatchStageSummary,
  readDirectorBatchStageSummary,
  triggerBatchStageSummaryIfEnabled,
  updateDirectorBatchStageSummarySettings,
} = require("../../dist/app/director/workspace/batchStageSummary");

test.after(async () => {
  await prisma.$disconnect();
});

async function seedWrittenNovel(tag, chapterCount = 3) {
  const novel = await prisma.novel.create({
    data: {
      title: `阶段复盘测试-${tag}`,
      description: "测试开书简介与核心卖点",
      directorVersion: "v2",
      estimatedChapterCount: Math.max(chapterCount, 20),
    },
  });
  const chapters = [];
  for (let order = 1; order <= chapterCount; order += 1) {
    const chapter = await prisma.chapter.create({
      data: {
        novelId: novel.id,
        order,
        title: `第${order}章 试炼开端`,
        content: `第${order}章正文开篇：林砚推开旧院木门，夜雨顺着檐角滴落。随后他发现暗格里的铜印，决定明日清晨潜入账房。`,
        taskSheet: `第${order}章任务：完成夜雨潜入与铜印伏笔。`,
        sceneCards: `场景一：旧院雨夜；场景二：暗格发现铜印。`,
        generationState: "drafted",
        chapterStatus: "completed",
      },
    });
    chapters.push(chapter);
  }
  return { novel, chapters };
}

function makeMockSummary(orders, quotesByOrder = {}) {
  return {
    overallVerdict: `第 ${orders[0]}–${orders[orders.length - 1]} 章整体推进稳健，核心钩子清楚。`,
    healthStatus: "minor_drift",
    topPriorities: ["补强第 2 章中段人物动机过渡"],
    chapterChecks: orders.map((order) => ({
      chapterOrder: order,
      chapterTitle: `第${order}章 试炼开端`,
      outlineAlignment: order === 2 ? "minor_drift" : "aligned",
      alignmentNote: `第 ${order} 章基本按细纲推进。`,
      sceneCoverage: [
        { sceneTitle: "旧院雨夜", status: "covered", note: "气氛与动作到位" },
      ],
      highlightOrGap: `第 ${order} 章结尾留有明确悬念。`,
      evidenceQuotes: quotesByOrder[order] ?? [`林砚推开旧院木门，夜雨顺着檐角滴落。`],
    })),
    transitions: orders.slice(1).map((order, idx) => ({
      fromOrder: orders[idx],
      toOrder: order,
      smoothness: "smooth",
      note: `第 ${orders[idx]} 章到第 ${order} 章衔接自然。`,
    })),
    pacingAndHooks: {
      payoffVerdict: "信息揭示节奏得当，阶段小回报清晰。",
      hookStrength: "strong",
      rhythmNote: "开篇节奏紧凑，适合继续推进下一批。",
    },
    suggestedFollowUps: [
      {
        id: "follow-1",
        category: "transition_gap",
        affectedChapterOrders: [orders[0], 999],
        title: "强化账房行动前的情绪铺垫",
        detail: "进入账房前可以增加一句角色顾虑，让决定更可信。",
        handoffPrompt: "请检查并微调潜入账房前的心理过渡句，不要改动铜印发现结果。",
      },
    ],
  };
}

test("default autoRunOnBatchComplete is OFF (0 LLM calls), toggling ON triggers once and stays idempotent on unchanged batch", async () => {
  const { novel } = await seedWrittenNovel("auto-toggle", 3);
  let llmCalls = 0;
  const llmRunner = async () => {
    llmCalls += 1;
    return makeMockSummary([1, 2, 3]);
  };

  const initial = await readDirectorBatchStageSummary(novel.id);
  assert.equal(initial.settings.autoRunOnBatchComplete, false);
  assert.equal(initial.latest, null);
  assert.deepEqual(initial.availableRange, { from: 1, to: 3 });

  // Auto-trigger MUST do nothing when toggle is OFF
  const skipped = await triggerBatchStageSummaryIfEnabled(
    { novelId: novel.id, range: { from: 1, to: 3 } },
    { llmRunner },
  );
  assert.equal(skipped.triggered, false);
  assert.equal(skipped.reason, "disabled");
  assert.equal(llmCalls, 0);

  const afterSkippedCount = await prisma.directorNextArtifact.count({
    where: { novelId: novel.id, type: BATCH_STAGE_SUMMARY_ARTIFACT_TYPE },
  });
  assert.equal(afterSkippedCount, 0);

  // Turn toggle ON and trigger
  const updated = await updateDirectorBatchStageSummarySettings(novel.id, {
    autoRunOnBatchComplete: true,
  });
  assert.equal(updated.autoRunOnBatchComplete, true);

  const firstAuto = await triggerBatchStageSummaryIfEnabled(
    { novelId: novel.id, range: { from: 1, to: 3 } },
    { llmRunner },
  );
  assert.equal(firstAuto.triggered, true);
  assert.equal(firstAuto.result?.record?.status, "completed");
  assert.equal(firstAuto.result?.record?.triggerMode, "auto");
  assert.equal(firstAuto.result?.record?.freshness.status, "fresh");
  assert.equal(llmCalls, 1);

  // Re-triggering auto on identical unchanged chapters should be idempotent (0 extra LLM calls)
  const secondAuto = await triggerBatchStageSummaryIfEnabled(
    { novelId: novel.id, range: { from: 1, to: 3 } },
    { llmRunner },
  );
  assert.equal(secondAuto.triggered, true);
  assert.equal(secondAuto.result?.deduplicated, true);
  assert.equal(llmCalls, 1);
});

test("skips archived manuscript chapters, strips hallucinated quotes, sanitizes orders, and keeps GET strictly read-only", async () => {
  const { novel, chapters } = await seedWrittenNovel("archived-and-quotes", 3);
  const project = await prisma.manuscriptProject.create({
    data: {
      novel: { connect: { id: novel.id } },
      status: "ready",
    },
  });
  await prisma.manuscriptUnit.createMany({
    data: [
      {
        projectId: project.id,
        originalTitle: chapters[0].title,
        chapterId: chapters[0].id,
        displayOrder: 1,
        status: "active",
      },
      {
        projectId: project.id,
        originalTitle: chapters[1].title,
        chapterId: chapters[1].id,
        displayOrder: 2,
        status: "archived",
      },
      {
        projectId: project.id,
        originalTitle: chapters[2].title,
        chapterId: chapters[2].id,
        displayOrder: 3,
        status: "active",
      },
    ],
  });

  let capturedOrders = [];
  const generated = await generateDirectorBatchStageSummary(
    novel.id,
    { from: 1, to: 3, triggerMode: "manual" },
    {
      llmRunner: async ({ promptInput }) => {
        capturedOrders = promptInput.chapters.map((c) => c.order);
        return makeMockSummary([1, 3], {
          1: [
            "林砚推开旧院木门，夜雨顺着檐角滴落。",
            "这是一句正文里完全不存在的幻觉引文。",
          ],
          3: ["决定明日清晨潜入账房。"],
        });
      },
    },
  );

  assert.deepEqual(capturedOrders, [1, 3]);
  assert.ok(generated.record);
  assert.match(generated.record.coverageNote ?? "", /未纳入审阅/);
  assert.equal(generated.record.coverageDetails.skipped, 1);
  assert.deepEqual(generated.record.summary.chapterChecks[0].evidenceQuotes, [
    "林砚推开旧院木门，夜雨顺着檐角滴落。",
  ]);
  assert.deepEqual(generated.record.summary.suggestedFollowUps[0].affectedChapterOrders, [1]);

  const countBeforeRead = await prisma.directorNextArtifact.count({
    where: { novelId: novel.id, type: BATCH_STAGE_SUMMARY_ARTIFACT_TYPE },
  });
  const readProjection = await readDirectorBatchStageSummary(novel.id, { from: 1, to: 3 });
  const countAfterRead = await prisma.directorNextArtifact.count({
    where: { novelId: novel.id, type: BATCH_STAGE_SUMMARY_ARTIFACT_TYPE },
  });
  assert.equal(countBeforeRead, countAfterRead);
  assert.equal(readProjection.latest?.id, generated.record.id);
  assert.equal(readProjection.latest?.freshness.status, "fresh");
});

test("derives freshness=stale automatically when either prose or chapter plan changes, then returns fresh after regenerate", async () => {
  const { novel, chapters } = await seedWrittenNovel("freshness", 3);
  const llmRunner = async () => makeMockSummary([1, 2, 3]);

  await generateDirectorBatchStageSummary(novel.id, { from: 1, to: 3 }, { llmRunner });
  let projection = await readDirectorBatchStageSummary(novel.id, { from: 1, to: 3 });
  assert.equal(projection.latest?.freshness.status, "fresh");

  // Prose edit on Ch 2 marks summary stale
  await prisma.chapter.update({
    where: { id: chapters[1].id },
    data: { content: `${chapters[1].content}\n新增一段改写后的冲突对白。` },
  });
  projection = await readDirectorBatchStageSummary(novel.id, { from: 1, to: 3 });
  assert.equal(projection.latest?.freshness.status, "stale");
  assert.deepEqual(projection.latest?.freshness.changedChapterOrders, [2]);

  // Regenerate restores fresh
  await generateDirectorBatchStageSummary(novel.id, { from: 1, to: 3 }, { llmRunner });
  projection = await readDirectorBatchStageSummary(novel.id, { from: 1, to: 3 });
  assert.equal(projection.latest?.freshness.status, "fresh");

  // Plan edit on Ch 3 also marks summary stale
  await prisma.chapter.update({
    where: { id: chapters[2].id },
    data: { taskSheet: "更新后的第 3 章任务单：改成正面谈判。" },
  });
  projection = await readDirectorBatchStageSummary(novel.id, { from: 1, to: 3 });
  assert.equal(projection.latest?.freshness.status, "stale");
  assert.deepEqual(projection.latest?.freshness.changedChapterOrders, [3]);
});

test("deduplicates concurrent identical triggers into a single LLM invocation", async () => {
  const { novel } = await seedWrittenNovel("concurrent-dedupe", 3);
  let llmCalls = 0;
  let releaseLlm;
  const gate = new Promise((resolve) => {
    releaseLlm = resolve;
  });

  const llmRunner = async () => {
    llmCalls += 1;
    await gate;
    return makeMockSummary([1, 2, 3]);
  };

  const p1 = generateDirectorBatchStageSummary(novel.id, { from: 1, to: 3 }, { llmRunner });
  const p2 = generateDirectorBatchStageSummary(novel.id, { from: 1, to: 3 }, { llmRunner });
  await new Promise((resolve) => setTimeout(resolve, 30));
  releaseLlm();

  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(llmCalls, 1);
  assert.equal(r1.record?.status, "completed");
  assert.equal(r2.record?.id, r1.record?.id);
  assert.equal(r1.deduplicated || r2.deduplicated, true);
});

test("atomic write guard discards stale in-flight summary when chapter prose changes mid-flight", async () => {
  const { novel, chapters } = await seedWrittenNovel("midflight-stale-guard", 3);
  let releaseOldLlm;
  const oldGate = new Promise((resolve) => {
    releaseOldLlm = resolve;
  });

  const oldGenerationPromise = generateDirectorBatchStageSummary(
    novel.id,
    { from: 1, to: 3 },
    {
      llmRunner: async () => {
        await oldGate;
        return makeMockSummary([1, 2, 3]);
      },
    },
  );

  // Give the old generation time to load V1 context and enter LLM wait
  await new Promise((resolve) => setTimeout(resolve, 40));

  // Author saves newer V2 prose for Ch 2 while V1 summary is still running
  await prisma.chapter.update({
    where: { id: chapters[1].id },
    data: { content: "第2章全新V2正文：林砚推开旧院木门，夜雨顺着檐角滴落。改为直接揭破账房阴谋。" },
  });

  // Generate and persist V2 summary first
  const v2Result = await generateDirectorBatchStageSummary(
    novel.id,
    { from: 1, to: 3 },
    {
      llmRunner: async () => ({
        ...makeMockSummary([1, 2, 3]),
        overallVerdict: "V2最新正文复盘结论",
      }),
    },
  );
  assert.equal(v2Result.staleDiscarded, false);
  assert.equal(v2Result.record?.summary?.overallVerdict, "V2最新正文复盘结论");

  // Now release the slow V1 summary; atomic CAS guard MUST discard it
  releaseOldLlm();
  const v1Result = await oldGenerationPromise;
  assert.equal(v1Result.staleDiscarded, true);
  assert.equal(v1Result.skippedReason, "stale_version");

  // Latest stored record MUST remain V2
  const projection = await readDirectorBatchStageSummary(novel.id, { from: 1, to: 3 });
  assert.equal(projection.latest?.id, v2Result.record?.id);
  assert.equal(projection.latest?.summary?.overallVerdict, "V2最新正文复盘结论");
  assert.equal(projection.latest?.freshness.status, "fresh");
});

test("non-blocking auto failure persists failed status without throwing, and manual retry recovers cleanly", async () => {
  const { novel } = await seedWrittenNovel("failure-recovery", 3);
  await updateDirectorBatchStageSummarySettings(novel.id, { autoRunOnBatchComplete: true });

  const failedAuto = await triggerBatchStageSummaryIfEnabled(
    { novelId: novel.id, range: { from: 1, to: 3 } },
    {
      llmRunner: async () => {
        throw new Error("模拟上游模型超时 504");
      },
    },
  );
  assert.equal(failedAuto.triggered, true);
  assert.equal(failedAuto.result?.record?.status, "failed");
  assert.match(failedAuto.result?.record?.error ?? "", /504/);

  const afterFail = await readDirectorBatchStageSummary(novel.id, { from: 1, to: 3 });
  assert.equal(afterFail.latest?.status, "failed");

  // Manual retry succeeds
  const recovered = await generateDirectorBatchStageSummary(
    novel.id,
    { from: 1, to: 3, triggerMode: "manual" },
    { llmRunner: async () => makeMockSummary([1, 2, 3]) },
  );
  assert.equal(recovered.record?.status, "completed");
  assert.equal(recovered.record?.freshness.status, "fresh");

  // A subsequent failed call for the EXACT SAME unchanged fingerprint must not clobber the completed summary,
  // AND MUST explicitly surface the error message so UI does not mistake it for a fresh success.
  const clobberAttempt = await generateDirectorBatchStageSummary(
    novel.id,
    { from: 1, to: 3, triggerMode: "manual" },
    {
      llmRunner: async () => {
        throw new Error("偶发网络抖动");
      },
    },
  );
  assert.equal(clobberAttempt.skippedReason, "existing_completed_same_version");
  assert.match(clobberAttempt.error ?? "", /偶发网络抖动/);
  const afterClobberAttempt = await readDirectorBatchStageSummary(novel.id, { from: 1, to: 3 });
  assert.equal(afterClobberAttempt.latest?.status, "completed");
});

test("long ranges (>5 chapters) disclose excerpted coverage honestly via coverageNote", async () => {
  const { novel, chapters } = await seedWrittenNovel("long-range-7ch", 7);
  await prisma.chapter.update({ where: { id: chapters[0].id }, data: { content: "雨落在瓦上。".repeat(900) } });
  let capturedPromptInput = null;
  const result = await generateDirectorBatchStageSummary(
    novel.id,
    { from: 1, to: 7 },
    {
      llmRunner: async ({ promptInput }) => {
        capturedPromptInput = promptInput;
        return makeMockSummary([1, 2, 3, 4, 5, 6, 7]);
      },
    },
  );
  assert.ok(capturedPromptInput);
  assert.equal(capturedPromptInput.chapters.length, 7);
  assert.match(result.record?.coverageNote ?? "", /超过 5 章/);
  assert.equal(result.record.coverageDetails.excerpted, 1);
});

test("HTTP routes expose GET/PUT settings/POST generate with strict validation", async () => {
  const { novel } = await seedWrittenNovel("http-routes", 3);
  const app = express();
  app.use(express.json());
  app.use(
    "/api/director-next",
    createDirectorNextRouter({
      commandService: { execute: async () => ({ runId: "r1", controlVersion: 1 }) },
      projectionService: { get: async () => null },
      runRepository: {
        findActiveRunIdByNovel: async () => null,
        listRunIds: async () => [],
        getContract: async () => null,
        getControl: async () => null,
      },
      eventLog: { list: async () => [] },
      readBatchStageSummary: readDirectorBatchStageSummary,
      updateBatchStageSummarySettings: updateDirectorBatchStageSummarySettings,
      generateBatchStageSummary: (novelId, input) =>
        generateDirectorBatchStageSummary(novelId, input, {
          llmRunner: async () => makeMockSummary([1, 2, 3]),
        }),
    }),
  );
  app.use(errorHandler);

  const server = app.listen(0);
  await once(server, "listening");
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/api/director-next`;

  try {
    // 1. Default GET returns autoRun=false
    const res1 = await fetch(`${baseUrl}/novels/${novel.id}/batch-stage-summary`);
    assert.equal(res1.status, 200);
    const body1 = await res1.json();
    assert.equal(body1.data.settings.autoRunOnBatchComplete, false);
    assert.equal(body1.data.latest, null);

    // 2. Invalid reversed range returns 400
    const resInvalid = await fetch(`${baseUrl}/novels/${novel.id}/batch-stage-summary?from=3&to=1`);
    assert.equal(resInvalid.status, 400);

    // 3. PUT settings updates toggle
    const resPut = await fetch(`${baseUrl}/novels/${novel.id}/batch-stage-summary/settings`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ autoRunOnBatchComplete: true }),
    });
    assert.equal(resPut.status, 200);
    const bodyPut = await resPut.json();
    assert.equal(bodyPut.data.autoRunOnBatchComplete, true);

    // 4. POST generate succeeds and persists
    const resGen = await fetch(`${baseUrl}/novels/${novel.id}/batch-stage-summary/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ from: 1, to: 3 }),
    });
    assert.equal(resGen.status, 200);
    const bodyGen = await resGen.json();
    assert.equal(bodyGen.data.record.status, "completed");
    assert.equal(bodyGen.data.record.freshness.status, "fresh");

    // 5. Unknown novel returns 404
    const res404 = await fetch(`${baseUrl}/novels/missing-novel-id/batch-stage-summary`);
    assert.equal(res404.status, 404);
  } finally {
    server.close();
  }
});

test("P2-2: editing previous chapter ending marks Ch 2-3 recap stale, blocks mid-flight stale write, and invalidates auto-run reuse", async () => {
  const { novel, chapters } = await seedWrittenNovel("prev-boundary-freshness", 3);
  await updateDirectorBatchStageSummarySettings(novel.id, { autoRunOnBatchComplete: true });
  let llmCalls = 0;

  const first = await triggerBatchStageSummaryIfEnabled(
    { novelId: novel.id, range: { from: 2, to: 3 } },
    {
      llmRunner: async () => {
        llmCalls += 1;
        return makeMockSummary([2, 3]);
      },
    },
  );
  assert.equal(llmCalls, 1);
  assert.equal(first.result?.record?.freshness.status, "fresh");
  assert.equal(first.result?.record?.previousBoundary?.chapterOrder, 1);

  // Edit Ch 1 ending (previous boundary for Ch 2-3)
  await prisma.chapter.update({
    where: { id: chapters[0].id },
    data: { content: `${chapters[0].content}\n改写后的第一章结尾：林砚当场烧毁了铜印。` },
  });

  const staleRead = await readDirectorBatchStageSummary(novel.id, { from: 2, to: 3 });
  assert.equal(staleRead.latest?.freshness.status, "stale");
  assert.deepEqual(staleRead.latest?.freshness.changedChapterOrders, [1]);

  // Auto-trigger MUST NOT reuse stale result; it must re-invoke LLM
  const rerun = await triggerBatchStageSummaryIfEnabled(
    { novelId: novel.id, range: { from: 2, to: 3 } },
    {
      llmRunner: async () => {
        llmCalls += 1;
        return makeMockSummary([2, 3]);
      },
    },
  );
  assert.equal(llmCalls, 2);
  assert.equal(rerun.result?.deduplicated, false);
  assert.equal(rerun.result?.record?.freshness.status, "fresh");

  // Mid-flight edit of Ch 1 ending must discard the stale in-flight Ch 2-3 recap
  let releaseLlm;
  const gate = new Promise((resolve) => { releaseLlm = resolve; });
  const slowGen = generateDirectorBatchStageSummary(
    novel.id,
    { from: 2, to: 3 },
    {
      llmRunner: async () => {
        await gate;
        return makeMockSummary([2, 3]);
      },
    },
  );
  await new Promise((resolve) => setTimeout(resolve, 40));
  await prisma.chapter.update({
    where: { id: chapters[0].id },
    data: { content: "第一章最新结尾：林砚把铜印交给了巡夜官。" },
  });
  releaseLlm();
  const slowResult = await slowGen;
  assert.equal(slowResult.staleDiscarded, true);
  assert.equal(slowResult.skippedReason, "stale_version");
});

test("P2-3: strictly drops hallucinated chapter checks, bogus transitions, and fabricated follow-ups without misattribution", async () => {
  const { novel } = await seedWrittenNovel("hallucinated-chapters", 3);
  const generated = await generateDirectorBatchStageSummary(
    novel.id,
    { from: 2, to: 3 },
    {
      llmRunner: async () => ({
        overallVerdict: "第 2-3 章复盘。",
        healthStatus: "minor_drift",
        topPriorities: ["补足过渡"],
        chapterChecks: [
          {
            chapterOrder: 99,
            chapterTitle: "虚构第99章A",
            outlineAlignment: "drifted",
            alignmentNote: "虚构说明A",
            sceneCoverage: [],
            highlightOrGap: "虚构缺口A",
            evidenceQuotes: [],
          },
          {
            chapterOrder: 99,
            chapterTitle: "虚构第99章B",
            outlineAlignment: "drifted",
            alignmentNote: "虚构说明B",
            sceneCoverage: [],
            highlightOrGap: "虚构缺口B",
            evidenceQuotes: [],
          },
          {
            chapterOrder: 2,
            chapterTitle: "第2章 试炼开端",
            outlineAlignment: "aligned",
            alignmentNote: "第 2 章正常落地。",
            sceneCoverage: [],
            highlightOrGap: "节奏稳定。",
            evidenceQuotes: ["林砚推开旧院木门，夜雨顺着檐角滴落。"],
          },
          {
            chapterOrder: 2,
            chapterTitle: "重复的第2章",
            outlineAlignment: "drifted",
            alignmentNote: "重复条目应被去重。",
            sceneCoverage: [],
            highlightOrGap: "重复",
            evidenceQuotes: [],
          },
          {
            chapterOrder: 3,
            chapterTitle: "第3章 试炼开端",
            outlineAlignment: "aligned",
            alignmentNote: "第 3 章正常落地。",
            sceneCoverage: [],
            highlightOrGap: "结尾有钩子。",
            evidenceQuotes: [],
          },
        ],
        transitions: [
          { fromOrder: 99, toOrder: 99, smoothness: "broken", note: "虚构过渡" },
          { fromOrder: 1, toOrder: 2, smoothness: "smooth", note: "第 1 章到第 2 章自然承接。" },
          { fromOrder: 2, toOrder: 3, smoothness: "smooth", note: "第 2 章到第 3 章自然承接。" },
          { fromOrder: 2, toOrder: 3, smoothness: "broken", note: "重复过渡应被去重。" },
        ],
        pacingAndHooks: {
          payoffVerdict: "正常",
          hookStrength: "moderate",
          rhythmNote: "正常",
        },
        suggestedFollowUps: [
          {
            id: "bogus-99",
            category: "outline_drift",
            affectedChapterOrders: [99],
            title: "修改虚构第 99 章",
            detail: "虚构章节问题",
            handoffPrompt: "请修改第 99 章。",
          },
          {
            id: "mixed-2-99",
            category: "transition_gap",
            affectedChapterOrders: [2, 99],
            title: "优化第 2 章承接",
            detail: "第 2 章开篇需要承接雨夜。",
            handoffPrompt: "请优化第 2 章开篇。",
          },
        ],
      }),
    },
  );

  const summary = generated.record?.summary;
  assert.ok(summary);
  assert.deepEqual(summary.chapterChecks.map((c) => c.chapterOrder), [2, 3]);
  assert.deepEqual(
    summary.transitions.map((t) => `${t.fromOrder}->${t.toOrder}`),
    ["1->2", "2->3"],
  );
  assert.deepEqual(summary.suggestedFollowUps.map((f) => f.id), ["mixed-2-99"]);
  assert.deepEqual(summary.suggestedFollowUps[0].affectedChapterOrders, [2]);
});

test("P2-5: scoped prose loading reads 0 prose rows on empty overview and O(range) rows on large 60-chapter book", async () => {
  const { novel } = await seedWrittenNovel("scoped-60ch", 60);
  const originalFindMany = prisma.chapter.findMany.bind(prisma.chapter);
  let totalChapterProseRowsLoaded = 0;

  prisma.chapter.findMany = async (args) => {
    const rows = await originalFindMany(args);
    if (args?.select?.content) {
      totalChapterProseRowsLoaded += rows.length;
    }
    return rows;
  };

  try {
    // 1. Opening overview + range with 0 saved recaps must read ZERO prose rows!
    const emptyOverview = await readDirectorBatchStageSummary(novel.id);
    const emptyScoped = await readDirectorBatchStageSummary(novel.id, { from: 58, to: 60 });
    assert.deepEqual(emptyOverview.availableRange, { from: 1, to: 60 });
    assert.equal(emptyScoped.latest, null);
    assert.equal(totalChapterProseRowsLoaded, 0);

    // 2. Generating Ch 58-60 loads ONLY Ch 57-60 (4 rows in context + 4 rows in CAS transaction = 8 rows, NEVER 60!)
    totalChapterProseRowsLoaded = 0;
    const gen = await generateDirectorBatchStageSummary(
      novel.id,
      { from: 58, to: 60 },
      { llmRunner: async () => makeMockSummary([58, 59, 60]) },
    );
    assert.equal(gen.record?.status, "completed");
    assert.ok(
      totalChapterProseRowsLoaded <= 8,
      `Expected <= 8 scoped chapter prose reads, got ${totalChapterProseRowsLoaded}`,
    );

    // 3. Reading Ch 58-60 after generation loads ONLY 4 rows (Ch 57-60)
    totalChapterProseRowsLoaded = 0;
    const readAfter = await readDirectorBatchStageSummary(novel.id, { from: 58, to: 60 });
    assert.equal(readAfter.latest?.freshness.status, "fresh");
    assert.equal(totalChapterProseRowsLoaded, 4);
  } finally {
    prisma.chapter.findMany = originalFindMany;
  }
});

test("P2-6: rejects runId belonging to another novel when persisting stage summary", async () => {
  const { novel: novelA } = await seedWrittenNovel("run-owner-A", 2);
  const { novel: novelB } = await seedWrittenNovel("run-owner-B", 2);

  const runB = await prisma.directorNextRun.create({
    data: {
      id: `run_other_${Date.now()}`,
      novelId: novelB.id,
      driver: "auto",
      planVersion: "director-next-plan-v1",
      contractJson: "{}",
    },
  });

  const result = await generateDirectorBatchStageSummary(
    novelA.id,
    { from: 1, to: 2, runId: runB.id },
    { llmRunner: async () => makeMockSummary([1, 2]) },
  );
  assert.equal(result.record?.status, "completed");
  assert.equal(result.record?.runId, null);
});

test("P3-7: querying an older range beyond top-20 recent recaps still returns its saved summary", async () => {
  const { novel } = await seedWrittenNovel("older-range-25", 25);
  const first = await generateDirectorBatchStageSummary(
    novel.id,
    { from: 1, to: 2 },
    { llmRunner: async () => makeMockSummary([1, 2]) },
  );
  assert.ok(first.record);

  // Create 22 newer summaries on later ranges so chapters:1-2 falls outside global top-20
  for (let order = 3; order <= 24; order += 1) {
    await generateDirectorBatchStageSummary(
      novel.id,
      { from: order, to: order + 1 },
      { llmRunner: async () => makeMockSummary([order, order + 1]) },
    );
  }

  const olderRead = await readDirectorBatchStageSummary(novel.id, { from: 1, to: 2 });
  assert.equal(olderRead.latest?.id, first.record.id);
  assert.deepEqual(olderRead.latest?.range, { from: 1, to: 2 });
});

test("P3-8: auto-trigger with >20-chapter batch clamps to trailing 20-chapter window cleanly without bogus model error", async () => {
  const { novel } = await seedWrittenNovel("auto-22ch-window", 22);
  await updateDirectorBatchStageSummarySettings(novel.id, { autoRunOnBatchComplete: true });
  let capturedRange = null;

  const autoRes = await triggerBatchStageSummaryIfEnabled(
    { novelId: novel.id, range: { from: 1, to: 22 } },
    {
      llmRunner: async ({ promptInput }) => {
        capturedRange = promptInput.range;
        return makeMockSummary(promptInput.chapters.map((c) => c.order));
      },
    },
  );
  assert.equal(autoRes.triggered, true);
  assert.equal(autoRes.reason, "triggered");
  assert.deepEqual(capturedRange, { from: 3, to: 22 });
  assert.equal(autoRes.result?.record?.status, "completed");
  assert.match(autoRes.result?.record?.coverageNote ?? "", /末尾窗口覆盖第 3-22 章/);

  // Shared normalizeBatchStageSummaryRange used by frontend prose review MUST match backend range exactly
  const frontendNormalized = normalizeBatchStageSummaryRange({ from: 1, to: 22 });
  assert.deepEqual(frontendNormalized.range, { from: 3, to: 22 });
  const frontendRead = await readDirectorBatchStageSummary(novel.id, frontendNormalized.range);
  assert.equal(frontendRead.latest?.id, autoRes.result?.record?.id);
  assert.deepEqual(frontendRead.latest.coverageDetails, { originalSpan: 22, excerpted: 0, skipped: 0 });
});

test("P2-A: exposes inFlight=true while background auto-recap runs and clears after completion", async () => {
  const { novel } = await seedWrittenNovel("inflight-visibility", 3);
  await updateDirectorBatchStageSummarySettings(novel.id, { autoRunOnBatchComplete: true });
  let releaseLlm;
  const gate = new Promise((resolve) => { releaseLlm = resolve; });
  let llmCalls = 0;

  const autoPromise = triggerBatchStageSummaryIfEnabled(
    { novelId: novel.id, range: { from: 1, to: 3 } },
    {
      llmRunner: async () => {
        llmCalls += 1;
        await gate;
        return makeMockSummary([1, 2, 3]);
      },
    },
  );

  // Give background trigger time to register in-flight state
  await new Promise((resolve) => setTimeout(resolve, 40));

  const whileRunning = await readDirectorBatchStageSummary(novel.id, { from: 1, to: 3 });
  assert.equal(whileRunning.inFlight, true);
  assert.deepEqual(whileRunning.inFlightRange, { from: 1, to: 3 });
  assert.equal(whileRunning.latest, null);

  releaseLlm();
  await autoPromise;

  const afterFinished = await readDirectorBatchStageSummary(novel.id, { from: 1, to: 3 });
  assert.equal(afterFinished.inFlight, false);
  assert.equal(afterFinished.inFlightRange, null);
  assert.equal(afterFinished.latest?.status, "completed");
  assert.equal(llmCalls, 1);
});

test("P2-B: rejects empty-after-filter summary as failed (never reusable) and drops follow-ups whose text references fabricated chapters", async () => {
  const { novel } = await seedWrittenNovel("invalid-output-guard", 3);
  await updateDirectorBatchStageSummarySettings(novel.id, { autoRunOnBatchComplete: true });
  let llmCalls = 0;

  // 1. All chapterChecks fabricated (only Ch 99) -> must fail, NOT save as completed
  const invalidRun = await triggerBatchStageSummaryIfEnabled(
    { novelId: novel.id, range: { from: 2, to: 3 } },
    {
      llmRunner: async () => {
        llmCalls += 1;
        return {
          overallVerdict: "只胡编了第99章。",
          healthStatus: "on_track",
          topPriorities: [],
          chapterChecks: [
            {
              chapterOrder: 99,
              chapterTitle: "虚构第99章",
              outlineAlignment: "aligned",
              alignmentNote: "虚构说明",
              sceneCoverage: [],
              highlightOrGap: "虚构",
              evidenceQuotes: [],
            },
          ],
          transitions: [],
          pacingAndHooks: {
            payoffVerdict: "正常",
            hookStrength: "moderate",
            rhythmNote: "正常",
          },
          suggestedFollowUps: [],
        };
      },
    },
  );
  assert.equal(invalidRun.result?.record?.status, "failed");
  assert.match(invalidRun.result?.error ?? "", /未覆盖第 2-3 章内的任何有效章节/);

  const reloaded = await readDirectorBatchStageSummary(novel.id, { from: 2, to: 3 });
  assert.deepEqual(invalidRun.result.errorUiMessage, {
    key: "serviceErrors:theReviewCoveredNoValidChaptersInAndWasRejected",
    params: { value: "2", second: "3" },
  });
  assert.deepEqual(reloaded.latest.errorUiMessage, invalidRun.result.errorUiMessage);

  // 2. Subsequent auto-trigger MUST NOT reuse the failed invalid run; also test polluted follow-up text mentioning Ch 99
  const validRun = await triggerBatchStageSummaryIfEnabled(
    { novelId: novel.id, range: { from: 2, to: 3 } },
    {
      llmRunner: async () => {
        llmCalls += 1;
        return {
          ...makeMockSummary([2, 3]),
          suggestedFollowUps: [
            {
              id: "polluted-mixed-text",
              category: "outline_drift",
              affectedChapterOrders: [2, 99],
              title: "调整第 2 章与第 99 章设定",
              detail: "第 2 章和第 99 章冲突。",
              handoffPrompt: "请修改第 2 章和第 99 章的出场顺序。",
            },
            {
              id: "clean-with-prev-ch1",
              category: "transition_gap",
              affectedChapterOrders: [2],
              title: "强化第 2 章承接第 1 章雨夜",
              detail: "第 2 章开篇需要承接第 1 章结尾的夜雨氛围。",
              handoffPrompt: "请在第 2 章开头补一句呼应第 1 章夜雨的过渡。",
            },
          ],
        };
      },
    },
  );
  assert.equal(llmCalls, 2);
  assert.equal(validRun.result?.record?.status, "completed");
  assert.deepEqual(
    validRun.result?.record?.summary?.suggestedFollowUps.map((f) => f.id),
    ["clean-with-prev-ch1"],
  );
});

test("Pullfrog P1: settings, completed, and failed stage summary artifacts stay 100% compatible with PrismaArtifactLedger.listByNovel", async () => {
  const { novel } = await seedWrittenNovel("ledger-compat", 3);

  // 1. Toggle settings ON (writes settings artifact)
  await updateDirectorBatchStageSummarySettings(novel.id, { autoRunOnBatchComplete: true });

  // 2. Write a failed stage summary artifact
  const failed = await generateDirectorBatchStageSummary(
    novel.id,
    { from: 1, to: 3, triggerMode: "manual" },
    {
      llmRunner: async () => {
        throw new Error("模拟模型超时");
      },
    },
  );
  assert.equal(failed.record?.status, "failed");

  // 3. Write a completed stage summary artifact
  const completed = await generateDirectorBatchStageSummary(
    novel.id,
    { from: 1, to: 3, triggerMode: "manual" },
    { llmRunner: async () => makeMockSummary([1, 2, 3]) },
  );
  assert.equal(completed.record?.status, "completed");

  // Auxiliary stage-summary rows stay on valid ledger statuses and are excluded from
  // PrismaArtifactLedger.listByNovel so they cannot poison director projections.
  const ledger = new PrismaArtifactLedger(prisma);
  const refs = await ledger.listByNovel(novel.id);
  assert.equal(refs.length, 0);
  const stored = await prisma.directorNextArtifact.findMany({ where: { novelId: novel.id } });
  assert.equal(stored.length, 3);
  for (const row of stored) {
    assert.ok(
      ["draft", "confirmed", "user_edited", "stale"].includes(row.status),
      `Unexpected DirectorNextArtifact status: ${row.status}`,
    );
  }
});

test("partial recaps survive failures, upgrade historical records, and resume missing chapters only", async () => {
  const { novel } = await seedWrittenNovel("partial-retry");
  const input = { from: 1, to: 3, triggerMode: "auto" };
  const run = (llmRunner, triggerMode = "auto") =>
    generateDirectorBatchStageSummary(novel.id, { ...input, triggerMode }, { llmRunner });
  const first = await run(async () => makeMockSummary([1, 1, 99]));
  assert.equal(first.record.status, "partial");
  assert.deepEqual(getBatchStageSummaryCoverage(first.record), {
    total: 3, checked: 1, missingOrders: [2, 3], transitions: 0, totalTransitions: 2,
  });
  const artifact = await prisma.directorNextArtifact.findFirstOrThrow({
    where: { novelId: novel.id, type: BATCH_STAGE_SUMMARY_ARTIFACT_TYPE },
  });
  assert.equal(artifact.status, "draft");
  await prisma.directorNextArtifact.update({
    where: { id: artifact.id },
    data: { status: "confirmed", contentRef: JSON.stringify({ ...JSON.parse(artifact.contentRef), status: "completed" }) },
  });
  assert.equal((await readDirectorBatchStageSummary(novel.id)).latest.status, "partial");
  const failed = await run(async () => { throw new Error("provider unavailable"); });
  assert.equal(failed.record.id, first.record.id);
  assert.equal(failed.skippedReason, "existing_partial_same_version");
  const unchanged = await run(async () => makeMockSummary([1, 80]));
  assert.ok(unchanged.error);
  assert.equal(unchanged.errorUiMessage.key, "serviceErrors:batchRecapNoNewChecks");
  assert.equal(unchanged.record.errorUiMessage, undefined);
  assert.equal(unchanged.record.id, first.record.id);
  const second = await run(async ({ promptInput }) => {
    assert.deepEqual(promptInput.chapters.map((c) => c.order), [2, 3]);
    assert.deepEqual(promptInput.checkedChapters.map((c) => c.order), [1]);
    return makeMockSummary([2]);
  });
  assert.equal(second.record.status, "partial");
  const completed = await run(async ({ promptInput }) => {
    assert.deepEqual(promptInput.chapters.map((c) => c.order), [3]);
    return makeMockSummary([3]);
  }, "manual");
  assert.equal(completed.record.status, "completed");
  assert.deepEqual(completed.record.summary.chapterChecks.map((c) => c.chapterOrder), [1, 2, 3]);
  const cached = await run(async () => assert.fail("unexpected model call"));
  assert.equal(cached.deduplicated, true);
  assert.equal(cached.record.id, completed.record.id);
  const regression = await run(async () => makeMockSummary([1]), "manual");
  assert.equal(regression.record.id, completed.record.id);
  assert.ok(regression.error);
  assert.equal(regression.errorUiMessage.key, "serviceErrors:batchRecapKeptPrevious");
  assert.equal(regression.record.errorUiMessage, undefined);
});

test("editing a chapter invalidates partial recap progress and rechecks the current batch", async () => {
  const { novel, chapters } = await seedWrittenNovel("partial-edited");
  const input = { from: 1, to: 3, triggerMode: "auto" };
  await generateDirectorBatchStageSummary(novel.id, input, { llmRunner: async () => makeMockSummary([1]) });
  await prisma.chapter.update({ where: { id: chapters[0].id }, data: { content: "这章已经重写。" } });
  const result = await generateDirectorBatchStageSummary(novel.id, input, {
    llmRunner: async ({ promptInput }) => {
      assert.deepEqual(promptInput.chapters.map((c) => c.order), [1, 2, 3]);
      assert.equal(promptInput.checkedChapters, undefined);
      return makeMockSummary([2, 3]);
    },
  });
  assert.equal(result.record.status, "partial");
  assert.deepEqual(getBatchStageSummaryCoverage(result.record).missingOrders, [1]);
});
