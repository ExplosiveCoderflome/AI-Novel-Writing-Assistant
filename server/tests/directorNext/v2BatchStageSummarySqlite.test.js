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

  // A subsequent failed call for the EXACT SAME unchanged fingerprint must not clobber the completed summary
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
  const afterClobberAttempt = await readDirectorBatchStageSummary(novel.id, { from: 1, to: 3 });
  assert.equal(afterClobberAttempt.latest?.status, "completed");
});

test("long ranges (>5 chapters) disclose excerpted coverage honestly via coverageNote", async () => {
  const { novel } = await seedWrittenNovel("long-range-7ch", 7);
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
