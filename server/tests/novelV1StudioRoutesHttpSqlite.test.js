require("../scripts/testing/sqlite-preload.cjs");
const assert = require("node:assert/strict");
const test = require("node:test");
const express = require("express");
const { prisma } = require("../dist/db/prisma.js");
const promptRunner = require("../dist/prompting/core/promptRunner.js");
const { registerNovelV1StudioRoutes } = require("../dist/modules/novel/production/http/novelV1StudioRoutes.js");
const { z } = require("zod");

async function cleanupNovel(novelId) {
  await prisma.novelSnapshot.deleteMany({ where: { novelId } });
  await prisma.creativeDecision.deleteMany({ where: { novelId } });
  await prisma.chapter.deleteMany({ where: { novelId } });
  await prisma.novel.deleteMany({ where: { id: novelId } });
}

test("Stage 6 P0 HTTP API routes: D2 understanding, D1 reader cold-read, D3 preference lifecycle, and D7 safe rewrite + undo", async () => {
  const novelId = "v1-studio-http-novel";
  await cleanupNovel(novelId);

  await prisma.novel.create({
    data: {
      id: novelId,
      title: "HTTP 验收样书",
      styleTone: "温情克制",
      bookGoalJson: JSON.stringify({
        coreConflict: "母女和解",
        forbiddenDirections: ["严禁超自然力量"],
      }),
    },
  });
  const ch1 = await prisma.chapter.create({
    data: {
      id: `${novelId}-c1`,
      novelId,
      order: 1,
      title: "第1章",
      content: "雨夜里她推开旧邮局木门，把十年前的旧信放在柜台上。",
      authorProvenance: "ai_generated",
    },
  });

  promptRunner.setPromptRunnerStructuredInvokerForTests(async () => ({
    data: {
      understoodEvents: ["主角在雨夜将十年前旧信放到柜台"],
      openQuestions: ["旧信里写了什么？"],
      speculationsAndMisunderstandings: [],
      characterImpressions: [{ name: "主角", impression: "克制冷静", likability: "positive" }],
      memorableMoments: [{ summary: "雨夜旧信", exactQuote: "把十年前的旧信放在柜台上" }],
      emotionalShift: "安静悬疑",
      fatigueLevel: 1,
      fatigueReasons: [],
      continueReadingInterest: 85,
      continueReadingReason: "好奇旧信来历",
      observations: [{ kind: "observed", statement: "放上旧信", exactQuote: "把十年前的旧信放在柜台上" }],
      editorStructuralNotes: [],
    },
    tokenUsage: null,
    repairUsed: false,
    repairAttempts: 0,
    diagnostics: {},
  }));

  const app = express();
  app.use(express.json());
  const router = express.Router();
  registerNovelV1StudioRoutes({
    router,
    idParamsSchema: z.object({ id: z.string().trim().min(1) }),
  });
  app.use("/api/novels", router);
  app.use((err, _req, res, _next) => {
    res.status(err.statusCode || 500).json({ success: false, error: err.message });
  });

  const server = app.listen(0);
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    // 1. D2 GET understanding
    const undRes = await fetch(`${baseUrl}/api/novels/${novelId}/v1/understanding`);
    assert.equal(undRes.status, 200);
    const undJson = await undRes.json();
    assert.equal(undJson.success, true);
    assert.ok(undJson.data.absoluteForbiddenRedLines.includes("严禁超自然力量"));

    // 2. D1 POST independent reader cold-read
    const readRes = await fetch(`${baseUrl}/api/novels/${novelId}/v1/reader/cold-read`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fromChapterOrder: 1, toChapterOrder: 1, persona: "target_reader" }),
    });
    assert.equal(readRes.status, 200);
    const readJson = await readRes.json();
    assert.equal(readJson.data.strictZeroPlanningInput, true);
    assert.equal(readJson.data.chapterMemories[0].verifiedQuotes.length, 1);

    // 3. D3 POST confirm -> GET preferences -> DELETE revoke
    const confRes = await fetch(`${baseUrl}/api/novels/${novelId}/v1/preferences/confirm`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        dimension: "emotion",
        title: "克制动作表达",
        ruleStatement: "多用日常动作传递情绪",
        scope: "book",
      }),
    });
    assert.equal(confRes.status, 201);
    const confJson = await confRes.json();
    const ruleId = confJson.data.id;

    const listRes = await fetch(`${baseUrl}/api/novels/${novelId}/v1/preferences?chapterOrder=2`);
    const listJson = await listRes.json();
    assert.equal(listJson.data.effectiveRules.length, 1);

    const delRes = await fetch(`${baseUrl}/api/novels/${novelId}/v1/preferences/${ruleId}`, { method: "DELETE" });
    assert.equal((await delRes.json()).data.revoked, true);

    const listAfterRes = await fetch(`${baseUrl}/api/novels/${novelId}/v1/preferences?chapterOrder=3`);
    assert.equal((await listAfterRes.json()).data.effectiveRules.length, 0);

    // 4. D7 POST safe-rewrite-preview -> apply -> undo
    const prevRes = await fetch(`${baseUrl}/api/novels/${novelId}/v1/chapters/${ch1.id}/safe-rewrite-preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        candidateContent: "新版第1章正文：雨停了，她在柜台放下一枚旧邮戳。",
        reason: "HTTP 闭环验证",
      }),
    });
    assert.equal(prevRes.status, 200);
    const prevJson = await prevRes.json();

    const applyRes = await fetch(`${baseUrl}/api/novels/${novelId}/v1/second-draft/apply`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ proposals: [prevJson.data.proposal] }),
    });
    const applyJson = await applyRes.json();
    assert.equal(applyJson.data.appliedIds.length, 1);
    assert.equal((await prisma.chapter.findUnique({ where: { id: ch1.id } })).content, "新版第1章正文：雨停了，她在柜台放下一枚旧邮戳。");

    const undoRes = await fetch(`${baseUrl}/api/novels/${novelId}/v1/second-draft/undo`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ receipt: applyJson.data.undoReceipt }),
    });
    assert.equal((await undoRes.json()).data.restoredProposalIds.length, 1);
    assert.equal((await prisma.chapter.findUnique({ where: { id: ch1.id } })).content, "雨夜里她推开旧邮局木门，把十年前的旧信放在柜台上。");
  } finally {
    server.close();
    promptRunner.setPromptRunnerStructuredInvokerForTests(undefined);
    await cleanupNovel(novelId);
  }
});
