const { before, after, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { once } = require("node:events");
const express = require("express");
const { z } = require("zod");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "batch6-c1-learning-"));
Object.assign(process.env, {
  AI_NOVEL_RUNTIME: "desktop",
  AI_NOVEL_APP_DATA_DIR: dir,
  DATABASE_URL: "file:" + path.join(dir, "batch6-c1.db").replaceAll("\\", "/"),
});

const { prisma } = require("../dist/db/prisma");
const { ensureRuntimeDatabaseReady } = require("../dist/db/runtimeMigrations");
const runner = require("../dist/prompting/core/promptRunner");
const {
  listAuthorizedReferenceSources,
  runComparativeStudy,
  cancelLearningSession,
  recoverInterruptedLearningSessionsOnStartup,
  listLearningSessions,
  runPostRevisionRecheck,
  createRetrospective,
  promoteRetrospectiveLessonsToPreferences,
  auditComparativeIsolation,
} = require("../dist/services/novel/learning");
const { resolveEffectiveAuthorPreferences } = require("../dist/services/novel/personalization");
const {
  registerNovelBookLearningRoutes,
} = require("../dist/modules/novel/production/http/novelBookLearningRoutes");

let server;
let baseUrl;

before(async () => {
  await ensureRuntimeDatabaseReady();
  const app = express();
  app.use(express.json());
  const router = express.Router();
  registerNovelBookLearningRoutes({
    router,
    idParamsSchema: z.object({ id: z.string().trim().min(1) }),
  });
  app.use("/api/novels", router);
  app.use(require("../dist/middleware/errorHandler").errorHandler);
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  baseUrl = `http://127.0.0.1:${server.address().port}/api/novels`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  await prisma.$disconnect();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function seedBooksForLearning() {
  await prisma.novel.create({
    data: { id: "c1-target", title: "本书《雾港》", description: "港口悬疑" },
  });
  await prisma.character.create({
    data: { id: "c1-target-char", novelId: "c1-target", name: "沈渡", role: "主角" },
  });
  for (let i = 1; i <= 5; i += 1) {
    await prisma.chapter.create({
      data: {
        id: `c1-target-ch-${i}`,
        novelId: "c1-target",
        order: i,
        title: `雾港第${i}章`,
        content: i <= 3
          ? `雾港第${i}章正文：沈渡在码头巡查，雨滴打在玻璃上。`
          : `FUTURE_TARGET_SECRET_CH${i} 不应被前三章学习读取。`,
        chapterStatus: "completed",
        generationState: "approved",
      },
    });
  }

  // Reference novel with 5 chapters + sentinel in ch 4-5
  await prisma.novel.create({
    data: { id: "c1-ref-novel", title: "参考书《铁钟》", description: "工业悬疑" },
  });
  await prisma.character.create({
    data: { id: "c1-ref-char", novelId: "c1-ref-novel", name: "顾铁崖", role: "主角" },
  });
  for (let i = 1; i <= 5; i += 1) {
    await prisma.chapter.create({
      data: {
        id: `c1-ref-ch-${i}`,
        novelId: "c1-ref-novel",
        order: i,
        title: `铁钟第${i}章`,
        content: i <= 3
          ? `铁钟第${i}章正文：顾铁崖站在高炉阴影里听见一声沉闷钟响，随后发现账簿少了一页。`
          : `FUTURE_REF_SECRET_CH${i} 绝不允许出现在前三章学习输入中。`,
        chapterStatus: "completed",
        generationState: "approved",
      },
    });
  }
}

test("C1 same-range comparative study strictly isolates future chapters, detects copied spans/names, and keeps book unchanged on cancel", async (t) => {
  await seedBooksForLearning();

  const sources = await listAuthorizedReferenceSources("c1-target");
  assert.ok(sources.some((s) => s.sourceType === "novel" && s.sourceRefId === "c1-ref-novel"));
  assert.equal(sources.some((s) => s.sourceRefId === "c1-target"), false, "self novel must not appear as reference source");

  const snapshotBefore = {
    chapters: await prisma.chapter.findMany({ where: { novelId: "c1-target" }, orderBy: { order: "asc" } }),
    characters: await prisma.character.findMany({ where: { novelId: "c1-target" } }),
    decisions: await prisma.creativeDecision.findMany({ where: { novelId: "c1-target" } }),
  };

  let capturedInput = null;
  t.mock.method(runner, "runStructuredPrompt", async ({ asset, promptInput }) => {
    assert.equal(asset.id, "novel.learning.comparative_study");
    capturedInput = promptInput;
    return {
      output: {
        summary: "参考稿开篇冲突更紧，建议本书前置异常事件。",
        dimensions: [
          {
            dimension: "opening_conflict",
            referenceApproach: "开篇直接抛出现场异常",
            targetApproach: "先铺环境氛围再引入异象",
            reasonForDifference: "题材节奏取向不同",
            applicableConditions: ["读者期待快入戏"],
            suggestedAdjustment: "可参考顾铁崖的做法：顾铁崖站在高炉阴影里听见一声沉闷钟响，随后发现账簿少了一页。",
          },
          {
            dimension: "character_entrance",
            referenceApproach: "以动作带出人物",
            targetApproach: "静态站位引入",
            reasonForDifference: "镜头密度差异",
            applicableConditions: ["需要快速立住主角"],
            suggestedAdjustment: "给沈渡增加一个职业性小动作。",
          },
          {
            dimension: "information_density",
            referenceApproach: "每段埋一条线索",
            targetApproach: "氛围描写占比偏高",
            reasonForDifference: "取舍不同",
            applicableConditions: ["连载前三章留存"],
            suggestedAdjustment: "删去重复的天气描写。",
          },
          {
            dimension: "payoff_timing",
            referenceApproach: "第 1 章末小兑现",
            targetApproach: "第 3 章才出现转折",
            reasonForDifference: "蓄力长度不同",
            applicableConditions: ["悬疑线需要阶段性反馈"],
            suggestedAdjustment: "在第 2 章给出一次小型验证结果。",
          },
        ],
        doNotCopyGuardrails: ["禁止照搬高炉、铁钟与账簿桥段", "禁止使用参考书角色名"],
        suggestedLessons: [],
      },
    };
  });

  const session = await runComparativeStudy({
    novelId: "c1-target",
    sourceType: "novel",
    sourceRefId: "c1-ref-novel",
    fromChapterOrder: 1,
    toChapterOrder: 3,
  });

  // Strict isolation assertion: chapters 4-5 MUST NEVER enter the model prompt!
  const serializedPrompt = JSON.stringify(capturedInput);
  assert.doesNotMatch(serializedPrompt, /FUTURE_REF_SECRET_CH/);
  assert.doesNotMatch(serializedPrompt, /FUTURE_TARGET_SECRET_CH/);
  assert.deepEqual(capturedInput.referenceChapters.map((c) => c.order), [1, 2, 3]);
  assert.deepEqual(capturedInput.targetChapters.map((c) => c.order), [1, 2, 3]);

  // Isolation audit detects leaked verbatim span and reference entity name!
  assert.equal(session.result.isolationAudit.laterChaptersAccessed, false);
  assert.equal(session.result.isolationAudit.maxChapterOrderRead, 3);
  assert.ok(session.result.isolationAudit.copiedSpanWarnings.length > 0);
  assert.ok(session.result.isolationAudit.referenceEntityOverlapWarnings.some((w) => w.includes("顾铁崖")));

  // Cancel learning -> target book stays 100% identical!
  const cancelled = await cancelLearningSession("c1-target", session.id);
  assert.equal(cancelled.status, "cancelled");
  assert.ok(cancelled.cancelledAt);

  const snapshotAfter = {
    chapters: await prisma.chapter.findMany({ where: { novelId: "c1-target" }, orderBy: { order: "asc" } }),
    characters: await prisma.character.findMany({ where: { novelId: "c1-target" } }),
    decisions: await prisma.creativeDecision.findMany({ where: { novelId: "c1-target" } }),
  };
  assert.deepEqual(snapshotAfter, snapshotBefore);
});

test("C1 post-revision recheck verifies quotes, separates indeterminate items, and promotes only selected retrospective lessons to B5 idempotently", async (t) => {
  t.mock.method(runner, "runStructuredPrompt", async ({ asset, promptInput }) => {
    assert.equal(asset.id, "novel.learning.post_revision_recheck");
    assert.equal(promptInput.originalQuestion, "开篇冲突是否偏慢？");
    return {
      output: {
        overallVerdict: "开篇切入速度明显提升，长期人设效果仍待后续章节验证。",
        improvedItems: [{
          itemId: "imp-1",
          title: "首段出现明确动作",
          detail: "直接从异常声响切入。",
          chapterOrder: 1,
          beforeQuote: "他坐在桌前想了很久。",
          afterQuote: "汽笛响到第三声，沈渡猛地抓起雨衣。",
        }],
        unresolvedItems: [{
          itemId: "unr-1",
          title: "配角动机未补充",
          detail: "本段仍未出现配角反应。",
          chapterOrder: 1,
          afterQuote: "不存在的伪造引句",
        }],
        indeterminateItems: [{
          itemId: "ind-1",
          title: "对后续悬念留存的影响",
          detail: "单章样本不足以判断。",
          chapterOrder: 1,
          uncertaintyReason: "需要结合第 2～3 章承接判断",
        }],
        newRisks: [],
        suggestedLessons: [],
      },
    };
  });

  const recheck = await runPostRevisionRecheck({
    novelId: "c1-target",
    originalQuestion: "开篇冲突是否偏慢？",
    fromChapterOrder: 1,
    toChapterOrder: 1,
    revisions: [{
      chapterOrder: 1,
      beforeContent: "他坐在桌前想了很久。雨一直在下。",
      afterContent: "汽笛响到第三声，沈渡猛地抓起雨衣。",
    }],
  });

  assert.equal(recheck.result.improvedItems[0].beforeQuoteVerified, true);
  assert.equal(recheck.result.improvedItems[0].afterQuoteVerified, true);
  assert.equal(recheck.result.unresolvedItems[0].afterQuoteVerified, false);
  assert.equal(recheck.result.indeterminateItems[0].uncertaintyReason, "需要结合第 2～3 章承接判断");

  // Save retrospective with 2 lessons; promote ONLY 1 lesson to B5 preferences
  const retro = await createRetrospective({
    novelId: "c1-target",
    sessionId: recheck.id,
    chapterOrder: 1,
    keptWhat: "保留了港口的雨声与紧迫氛围",
    whyChanged: "原首段思考过于静态",
    outcome: "improved",
    outcomeSummary: "动作起笔更抓人",
    lessons: [
      {
        lessonId: "lesson-keep",
        dimension: "plot",
        title: "动作与异响开场",
        ruleStatement: "章节开头优先用可感知的动作或异响直接带入冲突。",
        scope: "book",
      },
      {
        lessonId: "lesson-skip",
        dimension: "language",
        title: "未选中的临时尝试",
        ruleStatement: "仅做单章尝试，暂不写入全书规则。",
        scope: "book",
      },
    ],
  });

  const promoted1 = await promoteRetrospectiveLessonsToPreferences({
    novelId: "c1-target",
    retrospectiveId: retro.id,
    selectedLessonIds: ["lesson-keep"],
  });
  assert.equal(promoted1.promotedRules.length, 1);
  assert.equal(promoted1.promotedRules[0].title, "动作与异响开场");

  // Promote again -> strictly idempotent (zero duplicate rules created)
  const promoted2 = await promoteRetrospectiveLessonsToPreferences({
    novelId: "c1-target",
    retrospectiveId: retro.id,
    selectedLessonIds: ["lesson-keep"],
  });
  assert.equal(promoted2.promotedRules.length, 0);

  const activePrefs = await resolveEffectiveAuthorPreferences({ novelId: "c1-target" });
  assert.equal(activePrefs.effectiveRules.length, 1);
  assert.equal(activePrefs.effectiveRules[0].title, "动作与异响开场");

  // Verify HTTP endpoint returns sessions and retrospectives
  const retroRes = await fetch(`${baseUrl}/c1-target/v1/learning/retrospectives`);
  assert.equal(retroRes.status, 200);
  const retroJson = await retroRes.json();
  assert.equal(retroJson.data.length, 1);
  assert.equal(retroJson.data[0].promotedRuleIds.length, 1);
});

test("C1 source isolation rejects unheaded reference documents, strictly slices headed fallbacks, and audits actual chapter orders", async (t) => {
  const unheadedContent = "这是一段没有分章也没有标题的整本书正文，包含绝密后续结局内容 UNHEADED_FUTURE_SECRET。";
  await prisma.knowledgeDocument.create({
    data: {
      id: "c1-doc-unheaded",
      title: "无章节标题参考稿",
      fileName: "unheaded.txt",
      kind: "user_upload",
      status: "enabled",
    },
  });
  await prisma.knowledgeDocumentVersion.create({
    data: {
      id: "c1-doc-unheaded-v1",
      documentId: "c1-doc-unheaded",
      versionNumber: 1,
      content: unheadedContent,
      contentHash: "hash-unheaded-1",
      charCount: unheadedContent.length,
    },
  });
  await prisma.knowledgeDocument.update({
    where: { id: "c1-doc-unheaded" },
    data: { activeVersionId: "c1-doc-unheaded-v1" },
  });

  const headedContent = [
    "第1章 初遇\n雨夜港口响起汽笛。",
    "第2章 暗潮\n沈船日志少了一页。",
    "第3章 试探\n老船长避而不谈。",
    "第4章 绝密\nHEADED_FUTURE_SECRET_CH4 绝不能进入前三章。",
  ].join("\n\n");
  await prisma.knowledgeDocument.create({
    data: {
      id: "c1-doc-headed",
      title: "有章节标题参考稿",
      fileName: "headed.txt",
      kind: "user_upload",
      status: "enabled",
    },
  });
  await prisma.knowledgeDocumentVersion.create({
    data: {
      id: "c1-doc-headed-v1",
      documentId: "c1-doc-headed",
      versionNumber: 1,
      content: headedContent,
      contentHash: "hash-headed-1",
      charCount: headedContent.length,
    },
  });
  await prisma.knowledgeDocument.update({
    where: { id: "c1-doc-headed" },
    data: { activeVersionId: "c1-doc-headed-v1" },
  });

  let modelCalled = false;
  let capturedHeadedInput = null;
  t.mock.method(runner, "runStructuredPrompt", async ({ promptInput }) => {
    modelCalled = true;
    capturedHeadedInput = promptInput;
    return {
      output: {
        summary: "有章参考稿对比完成。",
        dimensions: [{
          dimension: "opening_conflict",
          referenceApproach: "汽笛开场",
          targetApproach: "雨夜巡查",
          reasonForDifference: "切入速度不同",
          applicableConditions: ["快节奏开篇"],
          suggestedAdjustment: "保留本书设定",
        }],
        doNotCopyGuardrails: [],
        suggestedLessons: [],
      },
    };
  });

  await assert.rejects(
    () => runComparativeStudy({
      novelId: "c1-target",
      sourceType: "knowledge_document",
      sourceRefId: "c1-doc-unheaded",
      fromChapterOrder: 1,
      toChapterOrder: 2,
    }),
    (err) => err.statusCode === 409 && err.details?.uiMessage?.key === "serviceErrors:learningReferenceChaptersUnsplittable",
  );
  assert.equal(modelCalled, false, "unheaded reference manuscript must be rejected before calling model");

  const headedSession = await runComparativeStudy({
    novelId: "c1-target",
    sourceType: "knowledge_document",
    sourceRefId: "c1-doc-headed",
    fromChapterOrder: 1,
    toChapterOrder: 3,
  });
  assert.doesNotMatch(JSON.stringify(capturedHeadedInput), /HEADED_FUTURE_SECRET_CH4/);
  assert.deepEqual(capturedHeadedInput.referenceChapters.map((c) => c.order), [1, 2, 3]);
  assert.equal(headedSession.result.isolationAudit.maxChapterOrderRead, 3);
  assert.equal(headedSession.result.isolationAudit.laterChaptersAccessed, false);

  // Requesting 1..8 when ref has 4 chapters and target has 5 chapters reports actual max 5, not requested 8.
  const actualMaxSession = await runComparativeStudy({
    novelId: "c1-target",
    sourceType: "knowledge_document",
    sourceRefId: "c1-doc-headed",
    fromChapterOrder: 1,
    toChapterOrder: 8,
  });
  assert.deepEqual(actualMaxSession.result.isolationAudit.referenceReadChapterOrders, [1, 2, 3, 4]);
  assert.deepEqual(actualMaxSession.result.isolationAudit.targetReadChapterOrders, [1, 2, 3, 4, 5]);
  assert.equal(actualMaxSession.result.isolationAudit.maxChapterOrderRead, 5);
  assert.equal(actualMaxSession.result.isolationAudit.laterChaptersAccessed, false);

  const shortRefAudit = auditComparativeIsolation({
    referenceSourceType: "novel",
    referenceSourceId: "ref-x",
    referenceChapters: [{ order: 1, title: "一", content: "a" }, { order: 2, title: "二", content: "b" }],
    targetChapters: [{ order: 1, title: "一", content: "c" }, { order: 3, title: "三", content: "d" }],
    referenceEntityNames: [],
    targetCharacterNames: [],
    requestedToChapterOrder: 5,
    generatedAdviceText: "ok",
  });
  assert.equal(shortRefAudit.maxChapterOrderRead, 3);
  assert.equal(shortRefAudit.laterChaptersAccessed, false);

  const leakedAudit = auditComparativeIsolation({
    referenceSourceType: "novel",
    referenceSourceId: "ref-x",
    referenceChapters: [{ order: 1, title: "一", content: "a" }, { order: 4, title: "四", content: "secret" }],
    targetChapters: [{ order: 1, title: "一", content: "c" }],
    referenceEntityNames: [],
    targetCharacterNames: [],
    requestedToChapterOrder: 3,
    generatedAdviceText: "ok",
  });
  assert.equal(leakedAudit.maxChapterOrderRead, 4);
  assert.equal(leakedAudit.laterChaptersAccessed, true);
});

test("C1 createRetrospective validates session type, status, and chapter range", async () => {
  const sessions = await prisma.bookLearningSession.findMany({ where: { novelId: "c1-target" } });
  const compSession = sessions.find((s) => s.sessionType === "comparative_study");
  const recheckSession = sessions.find((s) => s.sessionType === "post_revision_recheck" && s.status === "completed");
  assert.ok(compSession);
  assert.ok(recheckSession);

  await assert.rejects(
    () => createRetrospective({
      novelId: "c1-target",
      sessionId: compSession.id,
      chapterOrder: 1,
      keptWhat: "保留",
      whyChanged: "原因",
      outcome: "improved",
      outcomeSummary: "小结",
      lessons: [],
    }),
    (err) => err.statusCode === 409 && err.details?.uiMessage?.key === "serviceErrors:learningRetrospectiveInvalidSession",
  );

  await assert.rejects(
    () => createRetrospective({
      novelId: "c1-target",
      sessionId: recheckSession.id,
      chapterOrder: recheckSession.toChapterOrder + 2,
      keptWhat: "保留",
      whyChanged: "原因",
      outcome: "improved",
      outcomeSummary: "小结",
      lessons: [],
    }),
    (err) => err.statusCode === 400 && err.details?.uiMessage?.key === "serviceErrors:learningRetrospectiveChapterOutOfRange",
  );

  const cancelledRecheck = await prisma.bookLearningSession.create({
    data: {
      novelId: "c1-target",
      sessionType: "post_revision_recheck",
      status: "cancelled",
      fromChapterOrder: 1,
      toChapterOrder: 1,
      modelKey: "default_route::default_model",
      question: "已取消复查",
      requestJson: "{}",
      cancelledAt: new Date(),
    },
  });
  await assert.rejects(
    () => createRetrospective({
      novelId: "c1-target",
      sessionId: cancelledRecheck.id,
      chapterOrder: 1,
      keptWhat: "保留",
      whyChanged: "原因",
      outcome: "improved",
      outcomeSummary: "小结",
      lessons: [],
    }),
    (err) => err.statusCode === 409 && err.details?.uiMessage?.key === "serviceErrors:learningRetrospectiveInvalidSession",
  );

  const unlinked = await createRetrospective({
    novelId: "c1-target",
    sessionId: null,
    chapterOrder: null,
    keptWhat: "保留节奏",
    whyChanged: "手动复盘",
    outcome: "mixed",
    outcomeSummary: "无关联复查也可保存",
    lessons: [],
  });
  assert.equal(unlinked.sessionId, null);
  assert.equal(unlinked.chapterOrder, null);
});

test("C1 counts Chinese chapter headings directly on enabled unindexed TXT knowledge documents and completes 1-3 comparison", async (t) => {
  const txtContent = [
    "第一章 雨夜渡口",
    "渡船靠岸时，陈默捏紧了怀里的铜牌。",
    "",
    "第二章 铁锁旧箱",
    "箱盖弹开，泛黄的名单被海风吹散。",
    "",
    "第三章 暗巷来客",
    "拐角灯笼骤灭，有人轻声唤出他的旧名。",
  ].join("\n");

  await prisma.knowledgeDocument.create({
    data: {
      id: "c1-doc-cn-idle",
      title: "中文三章未索引参考稿",
      fileName: "cn-3ch.txt",
      kind: "user_upload",
      status: "enabled",
      latestIndexStatus: "idle",
    },
  });
  await prisma.knowledgeDocumentVersion.create({
    data: {
      id: "c1-doc-cn-idle-v1",
      documentId: "c1-doc-cn-idle",
      versionNumber: 1,
      content: txtContent,
      charCount: txtContent.length,
      contentHash: "cn-3ch-hash",
    },
  });
  await prisma.knowledgeDocument.update({
    where: { id: "c1-doc-cn-idle" },
    data: { activeVersionId: "c1-doc-cn-idle-v1" },
  });

  const sources = await listAuthorizedReferenceSources("c1-target");
  const cnDoc = sources.find((s) => s.sourceType === "knowledge_document" && s.sourceRefId === "c1-doc-cn-idle");
  assert.ok(cnDoc, "enabled idle knowledge document must be listed as an authorized source");
  assert.equal(cnDoc.chapterCount, 3);
  assert.match(cnDoc.subtitle, /已识别 3 章（原文直读）/);

  t.mock.method(runner, "runStructuredPrompt", async ({ asset, promptInput }) => {
    assert.equal(asset.id, "novel.learning.comparative_study");
    assert.equal(promptInput.referenceChapters.length, 3);
    return {
      output: {
        summary: "已完成 1-3 章原文直读对比。",
        dimensions: [{
          dimension: "opening_conflict",
          referenceApproach: "雨夜渡口直接落动作",
          targetApproach: "同样从港口起笔",
          reasonForDifference: "节奏相近",
          applicableConditions: ["悬疑开篇"],
          suggestedAdjustment: "可强化第三章暗巷悬念钩子",
        }],
        doNotCopyGuardrails: ["不照搬人物与情节"],
        suggestedLessons: [],
      },
    };
  });

  const study = await runComparativeStudy({
    novelId: "c1-target",
    sourceType: "knowledge_document",
    sourceRefId: "c1-doc-cn-idle",
    fromChapterOrder: 1,
    toChapterOrder: 3,
    question: "对比前 3 章开篇钩子",
  });
  assert.equal(study.status, "completed");
  assert.equal(study.fromChapterOrder, 1);
  assert.equal(study.toChapterOrder, 3);
});

test("C1 recoverInterruptedLearningSessionsOnStartup marks stale running sessions failed without touching terminal or newer ones", async () => {
  const cutoff = new Date(Date.now() - 1_000);
  const staleRunning = await prisma.bookLearningSession.create({
    data: {
      novelId: "c1-target",
      sessionType: "comparative_study",
      status: "running",
      fromChapterOrder: 1,
      toChapterOrder: 2,
      modelKey: "default_route::default_model",
      question: "重启中断测试",
      requestJson: "{}",
      updatedAt: new Date(cutoff.getTime() - 10_000),
    },
  });
  const newerRunning = await prisma.bookLearningSession.create({
    data: {
      novelId: "c1-target",
      sessionType: "comparative_study",
      status: "running",
      fromChapterOrder: 1,
      toChapterOrder: 2,
      modelKey: "default_route::default_model",
      question: "新启动运行中会话",
      requestJson: "{}",
      updatedAt: new Date(cutoff.getTime() + 60_000),
    },
  });
  const completedSession = await prisma.bookLearningSession.create({
    data: {
      novelId: "c1-target",
      sessionType: "comparative_study",
      status: "completed",
      fromChapterOrder: 1,
      toChapterOrder: 2,
      modelKey: "default_route::default_model",
      question: "已完成会话不应改动",
      requestJson: "{}",
      resultJson: JSON.stringify({ summary: "ok" }),
      updatedAt: new Date(cutoff.getTime() - 10_000),
    },
  });

  const recovered = await recoverInterruptedLearningSessionsOnStartup({ startedAt: cutoff });
  assert.equal(recovered.failedCount, 1);

  const sessions = await listLearningSessions("c1-target");
  const recoveredView = sessions.find((s) => s.id === staleRunning.id);
  const newerView = sessions.find((s) => s.id === newerRunning.id);
  const completedView = sessions.find((s) => s.id === completedSession.id);

  assert.equal(recoveredView?.status, "failed");
  assert.equal(recoveredView?.result, null);
  assert.match(recoveredView?.errorMessage ?? "", /重启/);
  assert.deepEqual(recoveredView?.errorUiMessage, {
    key: "serviceErrors:learningSessionInterruptedOnRestart",
  });
  assert.equal(newerView?.status, "running");
  assert.equal(completedView?.status, "completed");

  const finalSweep = await recoverInterruptedLearningSessionsOnStartup();
  assert.equal(finalSweep.failedCount, 1);
  const sweptView = await prisma.bookLearningSession.findUnique({ where: { id: newerRunning.id } });
  assert.equal(sweptView?.status, "failed");
});
