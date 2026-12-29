require("../scripts/testing/sqlite-preload.cjs");
const assert = require("node:assert/strict");
const test = require("node:test");
const express = require("express");
const { prisma } = require("../dist/db/prisma.js");
const promptRunner = require("../dist/prompting/core/promptRunner.js");
const { registerNovelV1StudioRoutes } = require("../dist/modules/novel/production/http/novelV1StudioRoutes.js");
const { errorHandler } = require("../dist/middleware/errorHandler.js");
const llmRouter = require("../dist/routes/llm.js").default;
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
  app.use(errorHandler);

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
    assert.ok(prevJson.data.proposal);
    assert.ok(prevJson.data.candidate);
    assert.ok("impactReport" in prevJson.data, "safe-rewrite preview must include three-layer impact report field");

    const sessionBeforeRes = await fetch(`${baseUrl}/api/novels/${novelId}/v1/second-draft/session`);
    assert.equal(sessionBeforeRes.status, 200);
    const sessionBeforeJson = await sessionBeforeRes.json();
    assert.ok(sessionBeforeJson.data);
    assert.ok(Array.isArray(sessionBeforeJson.data.undoableReceipts));

    const applyRes = await fetch(`${baseUrl}/api/novels/${novelId}/v1/second-draft/apply`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ proposals: [prevJson.data.proposal] }),
    });
    const applyJson = await applyRes.json();
    assert.equal(applyJson.data.appliedIds.length, 1);
    assert.equal((await prisma.chapter.findUnique({ where: { id: ch1.id } })).content, "新版第1章正文：雨停了，她在柜台放下一枚旧邮戳。");

    const sessionAfterRes = await fetch(`${baseUrl}/api/novels/${novelId}/v1/second-draft/session`);
    const sessionAfterJson = await sessionAfterRes.json();
    const listedReceipt = sessionAfterJson.data.undoableReceipts[0];
    assert.ok(listedReceipt);
    assert.equal("beforeContent" in (listedReceipt.entries[0] ?? {}), false);
    assert.equal("afterContent" in (listedReceipt.entries[0] ?? {}), false);

    const undoRes = await fetch(`${baseUrl}/api/novels/${novelId}/v1/second-draft/undo`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ receipt: listedReceipt }),
    });
    assert.equal((await undoRes.json()).data.restoredProposalIds.length, 1);
    assert.equal((await prisma.chapter.findUnique({ where: { id: ch1.id } })).content, "雨夜里她推开旧邮局木门，把十年前的旧信放在柜台上。");

    // 4b. Safe whole-chapter rewrite preview on locked chapter returns 409 with bilingual uiMessage
    const lockedCh = await prisma.chapter.create({
      data: {
        id: `${novelId}-c-locked`,
        novelId,
        order: 9,
        title: "锁定章",
        content: "作者定稿正文。",
        authorProvenance: "human_locked",
      },
    });
    const lockedPrevRes = await fetch(`${baseUrl}/api/novels/${novelId}/v1/chapters/${lockedCh.id}/safe-rewrite-preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ candidateContent: "试图覆盖锁定章", reason: "测试" }),
    });
    assert.equal(lockedPrevRes.status, 409);
    const lockedPrevJson = await lockedPrevRes.json();
    assert.equal(lockedPrevJson.success, false);
    assert.equal(lockedPrevJson.uiMessage?.key, "serviceErrors:secondDraftSafeRewriteChapterLocked");

    // 5. Security & schema validation guards: cross-novel isolation + strict Zod + DB-backed undo verification
    const victimNovelId = "v1-studio-http-victim";
    await cleanupNovel(victimNovelId);
    try {
      await prisma.novel.create({ data: { id: victimNovelId, title: "另一本作品" } });
      const victimCh = await prisma.chapter.create({
        data: {
          id: `${victimNovelId}-c1`,
          novelId: victimNovelId,
          order: 1,
          title: "第1章",
          content: "另一本作品的原始受保护正文。",
          authorProvenance: "ai_generated",
        },
      });
      const victimRuleRes = await fetch(`${baseUrl}/api/novels/${victimNovelId}/v1/preferences/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dimension: "language",
          title: "简洁短句",
          ruleStatement: "多用短句推进节奏",
          scope: "book",
        }),
      });
      const victimRuleId = (await victimRuleRes.json()).data.id;

      // Cross-novel revoke attempt must fail and leave victim's rule intact
      const crossRevokeRes = await fetch(`${baseUrl}/api/novels/${novelId}/v1/preferences/${victimRuleId}`, {
        method: "DELETE",
      });
      assert.equal((await crossRevokeRes.json()).data.revoked, false);
      const victimPrefsAfter = await (await fetch(`${baseUrl}/api/novels/${victimNovelId}/v1/preferences`)).json();
      assert.equal(victimPrefsAfter.data.effectiveRules.length, 1);

      // Malformed apply/undo payloads must be rejected with HTTP 400
      const badApplyRes = await fetch(`${baseUrl}/api/novels/${novelId}/v1/second-draft/apply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ proposals: [{ invalid: true }] }),
      });
      assert.equal(badApplyRes.status, 400);

      const badUndoRes = await fetch(`${baseUrl}/api/novels/${novelId}/v1/second-draft/undo`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ receipt: { forged: true } }),
      });
      assert.equal(badUndoRes.status, 400);

      // Forged cross-novel undo receipt must be blocked and never overwrite victim chapter
      const forgedUndoRes = await fetch(`${baseUrl}/api/novels/${novelId}/v1/second-draft/undo`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          receipt: {
            receiptId: "forged-rcpt",
            novelId: victimNovelId,
            snapshotId: "non-existent-snapshot",
            appliedAt: new Date().toISOString(),
            entries: [{
              proposalId: "forged-prop",
              chapterId: victimCh.id,
              chapterOrder: 1,
              beforeContent: "被恶意注入的正文",
              afterContent: "另一本作品的原始受保护正文。",
              beforeContentHash: "0000000000000000",
              afterContentHash: "0000000000000000",
            }],
          },
        }),
      });
      const forgedUndoJson = await forgedUndoRes.json();
      assert.equal(forgedUndoJson.data.restoredProposalIds.length, 0);
      assert.ok(forgedUndoJson.data.blockedItems.length > 0);
      assert.equal((await prisma.chapter.findUnique({ where: { id: victimCh.id } })).content, "另一本作品的原始受保护正文。");

      // 6. Range refine guards (fromChapterOrder > toChapterOrder must return HTTP 400)
      const invalidReaderRangeRes = await fetch(`${baseUrl}/api/novels/${novelId}/v1/reader/cold-read`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fromChapterOrder: 5, toChapterOrder: 2 }),
      });
      assert.equal(invalidReaderRangeRes.status, 400);

      const invalidPlanRangeRes = await fetch(`${baseUrl}/api/novels/${novelId}/v1/second-draft/plan`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fromChapterOrder: 5, toChapterOrder: 2 }),
      });
      assert.equal(invalidPlanRangeRes.status, 400);

      // 7. Shared SecondDraftProposalItem status enum parity ("accepted" & "stale" must pass Zod validation)
      const sharedStatusApplyRes = await fetch(`${baseUrl}/api/novels/${novelId}/v1/second-draft/apply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          proposals: [
            { ...prevJson.data.proposal, proposalId: "prop-accepted", status: "accepted" },
            { ...prevJson.data.proposal, proposalId: "prop-stale", status: "stale" },
          ],
          excludeProposalIds: ["prop-accepted", "prop-stale"],
        }),
      });
      assert.equal(sharedStatusApplyRes.status, 200, "shared SecondDraftProposalItem status values must be accepted by HTTP schema");
      const sharedStatusApplyJson = await sharedStatusApplyRes.json();
      assert.deepEqual(sharedStatusApplyJson.data.skippedIds, ["prop-accepted", "prop-stale"]);

      // 8. SecondDraft plan 20-chapter cap returns HTTP 400 with uiMessage
      const capNovelId = "v1-studio-http-cap-novel";
      await cleanupNovel(capNovelId);
      try {
        await prisma.novel.create({ data: { id: capNovelId, title: "上限测试书" } });
        await prisma.chapter.createMany({
          data: Array.from({ length: 21 }, (_, idx) => ({
            id: `${capNovelId}-c${idx + 1}`,
            novelId: capNovelId,
            order: idx + 1,
            title: `第${idx + 1}章`,
            content: `第${idx + 1}章正文`,
          })),
        });
        const overCapRes = await fetch(`${baseUrl}/api/novels/${capNovelId}/v1/second-draft/plan`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ fromChapterOrder: 1, toChapterOrder: 21 }),
        });
        assert.equal(overCapRes.status, 400);
        const overCapJson = await overCapRes.json();
        assert.equal(overCapJson.uiMessage?.key, "serviceErrors:secondDraftPlanChapterLimitExceeded");
      } finally {
        await cleanupNovel(capNovelId);
      }
    } finally {
      await cleanupNovel(victimNovelId);
    }
  } finally {
    server.close();
    promptRunner.setPromptRunnerStructuredInvokerForTests(undefined);
    await cleanupNovel(novelId);
  }
});

test("Stage 6 HTTP API routes: D5 isolated story branching explore & preview-merge stay read-only while merge is disabled with 403 uiMessage", async () => {
  const novelId = "v1-branching-http-novel";
  await cleanupNovel(novelId);

  await prisma.novel.create({
    data: {
      id: novelId,
      title: "分支推演样书",
      styleTone: "悬疑推进",
    },
  });
  const ch1 = await prisma.chapter.create({
    data: {
      id: `${novelId}-c1`,
      novelId,
      order: 1,
      title: "第1章 雨夜来信",
      content: "她在窗边拆开旧信封，手指停在泛黄的邮戳上。",
      authorProvenance: "ai_generated",
    },
  });
  const ch2 = await prisma.chapter.create({
    data: {
      id: `${novelId}-c2`,
      novelId,
      order: 2,
      title: "第2章 暗室微光",
      content: "她把信纸折回衣袋，抬头看向窗外雨幕。",
      authorProvenance: "ai_generated",
    },
  });

  promptRunner.setPromptRunnerStructuredInvokerForTests(async () => ({
    data: {
      comparisonSummary: "两条路线分别指向合作追查与独自隐瞒。",
      routes: [
        {
          routeKey: "route_a",
          label: "路线 A：隐瞒真相独自调查",
          summary: "主角烧掉旧信副本，选择独自面对幕后人。",
          advantages: ["增强孤立悬疑张力"],
          risksAndCosts: ["与同伴信任破裂"],
          requiredEarlierSetups: ["第1章需补足她不信任同伴的理由"],
          futureChapterProjections: [{ chapterOrder: 2, beatSummary: "她谎称信封是空的。" }],
          endingImpact: "结局更偏向代价型和解。",
          trialSceneDraft: "她把打火机按响，火苗舔过信纸边缘，只留下半枚邮戳。",
        },
        {
          routeKey: "route_b",
          label: "路线 B：向同伴坦白旧信",
          summary: "主角当晚联系同伴，一起对照档案。",
          advantages: ["双人互动更紧密"],
          risksAndCosts: ["线索暴露给监听者"],
          requiredEarlierSetups: [],
          futureChapterProjections: [{ chapterOrder: 2, beatSummary: "两人深夜在档案室碰头。" }],
          endingImpact: "双线协作收束。",
          trialSceneDraft: "她拍下信纸照片发给同伴，三分钟后门铃响了。",
        },
      ],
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
  app.use(errorHandler);

  const server = app.listen(0);
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const expRes = await fetch(`${baseUrl}/api/novels/${novelId}/v1/branching/explore`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        forkAfterChapterOrder: 1,
        authorQuestion: "如果她隐瞒旧信会怎样？",
        projectionChapters: 3,
        includeTrialScene: true,
      }),
    });
    assert.equal(expRes.status, 200);
    const expJson = await expRes.json();
    assert.equal(expJson.success, true);
    assert.equal(expJson.data.routes.length, 2);
    // Isolated: canonical chapter must be untouched
    assert.equal((await prisma.chapter.findUnique({ where: { id: ch1.id } })).content, "她在窗边拆开旧信封，手指停在泛黄的邮戳上。");

    const branchId = expJson.data.routes[0].branchId;
    const prevRes = await fetch(`${baseUrl}/api/novels/${novelId}/v1/branching/preview-merge`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session: expJson.data, branchId, mode: "single_trial_scene" }),
    });
    assert.equal(prevRes.status, 200);
    const prevJson = await prevRes.json();
    assert.equal(prevJson.data.baselineValid, true);
    assert.ok(prevJson.data.prerequisiteWarnings.length >= 1);

    // Direct calls to POST /:id/v1/branching/merge MUST ALL be rejected with 403 + bilingual uiMessage
    // and leave target chapter content, provenance, humanEditedAt, and snapshots completely untouched.
    const ch2Before = await prisma.chapter.findUniqueOrThrow({ where: { id: ch2.id } });
    const sessionWithoutTrialScene = {
      ...expJson.data,
      routes: expJson.data.routes.map((route) => ({ ...route, trialSceneDraft: "" })),
    };

    const mergePayloads = [
      { label: "valid with hash", novel: novelId, body: { session: expJson.data, branchId, targetChapterId: ch2.id, mode: "single_trial_scene", expectedTargetChapterHash: prevJson.data.targetChapterHash } },
      { label: "omitted hash", novel: novelId, body: { session: expJson.data, branchId, targetChapterId: ch2.id, mode: "single_trial_scene" } },
      { label: "empty trialSceneDraft", novel: novelId, body: { session: sessionWithoutTrialScene, branchId, targetChapterId: ch2.id, mode: "single_trial_scene" } },
      { label: "historical target", novel: novelId, body: { session: expJson.data, branchId, targetChapterId: ch1.id, mode: "single_trial_scene" } },
      { label: "malformed body", novel: novelId, body: { session: { invalid: true } } },
      { label: "cross-novel target", novel: "v1-branching-http-other", body: { session: expJson.data, branchId, targetChapterId: ch2.id, mode: "single_trial_scene" } },
    ];

    for (const testCase of mergePayloads) {
      const mergeRes = await fetch(`${baseUrl}/api/novels/${testCase.novel}/v1/branching/merge`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(testCase.body),
      });
      assert.equal(mergeRes.status, 403, `${testCase.label} must return 403`);
      const mergeJson = await mergeRes.json();
      assert.equal(mergeJson.success, false, testCase.label);
      assert.equal(mergeJson.code, "STORY_BRANCH_MERGE_DISABLED", testCase.label);
      assert.equal(mergeJson.uiMessage?.key, "serviceErrors:storyBranchMergeDisabled", testCase.label);
      assert.equal(mergeJson.data?.merged, false, testCase.label);
    }

    assert.equal((await prisma.chapter.findUniqueOrThrow({ where: { id: ch1.id } })).content, "她在窗边拆开旧信封，手指停在泛黄的邮戳上。");
    const ch2After = await prisma.chapter.findUniqueOrThrow({ where: { id: ch2.id } });
    assert.equal(ch2After.content, ch2Before.content);
    assert.equal(ch2After.authorProvenance, ch2Before.authorProvenance);
    assert.equal(ch2After.humanEditedAt, ch2Before.humanEditedAt);
    assert.equal(await prisma.novelSnapshot.count({ where: { novelId } }), 0);
  } finally {
    server.close();
    promptRunner.setPromptRunnerStructuredInvokerForTests(undefined);
    await cleanupNovel(novelId);
  }
});

test("F5 HTTP API route: POST /api/llm/model-routes/preflight returns effective summary & compatibility diagnostics", async () => {
  const app = express();
  app.use(express.json());
  app.use("/api/llm", llmRouter);
  app.use((err, _req, res, _next) => {
    res.status(err.statusCode || 500).json({ success: false, error: err.message });
  });

  const server = app.listen(0);
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    // 1. Official catalog model (deepseek-chat)
    const okRes = await fetch(`${baseUrl}/api/llm/model-routes/preflight`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        taskType: "writer",
        provider: "deepseek",
        model: "deepseek-chat",
        requestProtocol: "auto",
        structuredResponseFormat: "auto",
        maxTokens: 4096,
        temperature: 0.7,
      }),
    });
    assert.equal(okRes.status, 200);
    const okJson = await okRes.json();
    assert.equal(okJson.success, true);
    assert.equal(okJson.data.compatibility.compatible, true);
    assert.equal(okJson.data.effectiveSummary.capabilitySource, "builtin_catalog");
    assert.equal(okJson.data.effectiveSummary.effectiveMaxTokens, 4096);
    assert.equal(okJson.data.effectiveSummary.budgetSource, "saved_task_route");

    // 2. Unknown relay requesting strict json_schema must stay honest (unknown) and flag compatibility
    const relayRes = await fetch(`${baseUrl}/api/llm/model-routes/preflight`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        taskType: "planner",
        provider: "custom_relay_999",
        model: "mystery-model-x",
        baseURL: "https://relay.example.invalid/v1",
        requestProtocol: "openai_compatible",
        structuredResponseFormat: "json_schema",
      }),
    });
    assert.equal(relayRes.status, 200);
    const relayJson = await relayRes.json();
    assert.equal(relayJson.success, true);
    assert.equal(relayJson.data.effectiveSummary.capabilitySource, "unknown");
    assert.ok(relayJson.data.compatibility.unknownCapabilities.length > 0);
    assert.ok(
      relayJson.data.compatibility.warnings.length > 0 || relayJson.data.compatibility.blockingIssues.length > 0,
      "Unknown relay with strict json_schema must emit warnings or blocking issues",
    );
  } finally {
    server.close();
  }
});
