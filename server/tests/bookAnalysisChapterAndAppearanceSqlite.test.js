const assert = require("node:assert/strict");
const test = require("node:test");
const express = require("express");

const {
  prisma,
  createAnalysisFixture,
  createDeferred,
} = require("./bookAnalysisRecoveryFixture.js");
const { DocumentChapterService } = require("../dist/services/knowledge/DocumentChapterService.js");
const { getDocumentChaptersSafely } = require("../dist/services/bookAnalysis/generation/documentChapters.js");
const { BookAnalysisCharacterAppearanceService, bookAnalysisCharacterAppearanceService } = require("../dist/services/bookAnalysis/bookAnalysisCharacter/BookAnalysisCharacterAppearanceService.js");
const { BookAnalysisWatchdogService } = require("../dist/services/bookAnalysis/application/BookAnalysisWatchdogService.js");
const { BookAnalysisCommandService } = require("../dist/services/bookAnalysis/application/BookAnalysisCommandService.js");
const { BookAnalysisBudgetGuard } = require("../dist/services/bookAnalysis/caching/bookAnalysis.budget.js");
const { bookAnalysisCharacterRouter } = require("../dist/modules/bookAnalysis/http/bookAnalysisCharacterRoutes.js");
const { errorHandler } = require("../dist/middleware/errorHandler.js");
const { BookAnalysisRequestAbortedError } = require("../dist/services/bookAnalysis/shared/bookAnalysis.invocation.js");
const { attachLLMUsageTracking } = require("../dist/llm/usageTracking.js");
const promptRunner = require("../dist/prompting/core/promptRunner.js");

function createCharacterApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/book-analysis/:id/characters", bookAnalysisCharacterRouter);
  app.use(errorHandler);
  return app;
}

async function withServer(app, fn) {
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  try {
    return await fn(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function createKnowledgeVersion(content, title = "切章测试文档") {
  const doc = await prisma.knowledgeDocument.create({
    data: {
      title,
      fileName: `${title}.txt`,
      status: "enabled",
      activeVersionNumber: 1,
    },
  });
  const version = await prisma.knowledgeDocumentVersion.create({
    data: {
      documentId: doc.id,
      versionNumber: 1,
      content,
      contentHash: `hash-${doc.id}`,
      charCount: content.length,
    },
  });
  await prisma.knowledgeDocument.update({
    where: { id: doc.id },
    data: { activeVersionId: version.id },
  });
  return { doc, version };
}

test("C01 AI chapter split removes DeepSeek hardcoding and uses planner route (#579)", async (t) => {
  const originalRunStructuredPrompt = promptRunner.runStructuredPrompt;
  const capturedCalls = [];
  t.after(() => {
    promptRunner.runStructuredPrompt = originalRunStructuredPrompt;
  });

  const text = [
    "序幕 雨夜来客",
    "旧巷尽头挂着一盏昏黄的灯笼，林烬推开木门时鞋底沾满泥水，柜台后的掌柜抬眼看了一眼，没有说话，只把半碗温茶往前推了推。".repeat(4),
    "中段 暗室交易",
    "密室墙上钉着七张发黄的地图，林烬伸手摸到其中一张边角已经烧焦的契约，才意识到十年前失踪的镖队根本没有出城。".repeat(4),
    "终段 城门对峙",
    "黎明前的大雾笼罩北城门，林烬手握残印站在石桥中央，对面火光摇曳，真正的幕后主使终于走出了轿帘。".repeat(4),
  ].join("\n\n");
  const { version } = await createKnowledgeVersion(text, "非DeepSeek切章");

  promptRunner.runStructuredPrompt = async (call) => {
    capturedCalls.push(call);
    const secondStart = text.indexOf("中段 暗室交易");
    const thirdStart = text.indexOf("终段 城门对峙");
    return {
      output: {
        chapters: [
          { title: "序幕 雨夜来客", startOffset: 0, endOffset: secondStart },
          { title: "中段 暗室交易", startOffset: secondStart, endOffset: thirdStart },
          { title: "终段 城门对峙", startOffset: thirdStart, endOffset: text.length },
        ],
      },
      meta: { tokenUsage: { promptTokens: 120, completionTokens: 40, totalTokens: 160 } },
    };
  };

  const service = new DocumentChapterService();
  const result = await service.rebuildChaptersForVersion(version.id);

  assert.equal(capturedCalls.length, 1);
  assert.equal(capturedCalls[0].options?.provider, undefined);
  assert.equal(typeof capturedCalls[0].options?.timeoutMs, "number");
  assert.equal(result.splitter, "llm");
  assert.equal(result.coverage, "full");
  assert.equal(result.fallbackReason, undefined);
  assert.equal(result.chapters.length, 3);
});

test("C02 rule chapter split succeeds with zero LLM calls (#579)", async (t) => {
  const originalRunStructuredPrompt = promptRunner.runStructuredPrompt;
  let llmCalls = 0;
  t.after(() => {
    promptRunner.runStructuredPrompt = originalRunStructuredPrompt;
  });

  promptRunner.runStructuredPrompt = async () => {
    llmCalls += 1;
    throw new Error("LLM should not be called when rule splitting succeeds");
  };

  const text = [
    "第一章 雪夜归客",
    "北风卷着碎雪拍打城门，守城校尉提灯巡查时发现石阶上留着一道陌生脚印。".repeat(5),
    "第二章 密信浮现",
    "客栈二楼油灯未灭，林烬拆开蜡封，纸页上只有短短三行暗语。".repeat(5),
    "第三章 暗巷交锋",
    "钟声敲过三更，巷口突然亮起火把，四名黑衣人同时从屋檐跃下。".repeat(5),
  ].join("\n\n");
  const { version } = await createKnowledgeVersion(text, "规则切章");

  const service = new DocumentChapterService();
  const result = await service.rebuildChaptersForVersion(version.id);

  assert.equal(llmCalls, 0);
  assert.equal(result.splitter, "rule");
  assert.equal(result.coverage, "full");
  assert.equal(result.fallbackReason, undefined);
  assert.equal(result.chapters.length, 3);
});

test("C03 long document without rule headings falls back cleanly without truncated AI split (#579)", async (t) => {
  const originalRunStructuredPrompt = promptRunner.runStructuredPrompt;
  let llmCalls = 0;
  t.after(() => {
    promptRunner.runStructuredPrompt = originalRunStructuredPrompt;
  });

  promptRunner.runStructuredPrompt = async () => {
    llmCalls += 1;
    throw new Error("Long document without rule headings should not run truncated prefix LLM split");
  };

  const text = "这是一段没有标准章节标题的长篇连续正文内容用于验证长文档不会只切前段而遗漏后半部分。".repeat(700);
  assert.ok(text.length > 24_000);
  const { version } = await createKnowledgeVersion(text, "长文档无标题");

  const service = new DocumentChapterService();
  const result = await service.rebuildChaptersForVersion(version.id);

  assert.equal(llmCalls, 0);
  assert.equal(result.splitter, "single");
  assert.equal(result.fallbackReason, "content_too_long");
  assert.equal(result.coverage, "full");
  assert.equal(result.chapters.length, 1);
  assert.equal(result.chapters[0].startOffset, 0);
  assert.equal(result.chapters[0].endOffset, text.length);
});

test("C04 partial or failing AI split returns explicit fallbackReason and book analysis degrades safely (#579)", async (t) => {
  const originalRunStructuredPrompt = promptRunner.runStructuredPrompt;
  t.after(() => {
    promptRunner.runStructuredPrompt = originalRunStructuredPrompt;
  });

  const text = "无标题故事段落内容持续推进剧情发展并描写人物冲突与伏笔。".repeat(30);
  const { version: v1 } = await createKnowledgeVersion(text, "AI返回残缺范围");
  promptRunner.runStructuredPrompt = async () => ({
    output: {
      chapters: [
        { title: "开头部分", startOffset: 0, endOffset: Math.floor(text.length * 0.2) },
        { title: "中段部分", startOffset: Math.floor(text.length * 0.2), endOffset: Math.floor(text.length * 0.4) },
      ],
    },
  });

  const service = new DocumentChapterService();
  const partialRes = await service.rebuildChaptersForVersion(v1.id);
  assert.equal(partialRes.splitter, "single");
  assert.equal(partialRes.fallbackReason, "llm_empty_or_invalid");
  assert.equal(partialRes.chapters.length, 1);

  const { version: v2 } = await createKnowledgeVersion(text, "AI调用失败");
  promptRunner.runStructuredPrompt = async () => {
    throw new Error("provider unavailable");
  };
  const failedRes = await service.rebuildChaptersForVersion(v2.id);
  assert.equal(failedRes.splitter, "single");
  assert.equal(failedRes.fallbackReason, "llm_unavailable");
  assert.equal(failedRes.chapters.length, 1);

  // getDocumentChaptersSafely degrades non-abort errors to inline single chapter,
  // but rethrows explicit cancellation errors.
  const degraded = await getDocumentChaptersSafely(
    {
      ensureChaptersForVersion: async () => {
        throw new Error("storage busy");
      },
    },
    v2.id,
    text,
    { analysisId: "analysis-safe-test" },
  );
  assert.equal(degraded.length, 1);
  assert.equal(degraded[0].endOffset, text.length);

  await assert.rejects(
    () => getDocumentChaptersSafely(
      {
        ensureChaptersForVersion: async () => {
          throw new BookAnalysisRequestAbortedError("用户已取消");
        },
      },
      v2.id,
      text,
      { analysisId: "analysis-abort-test" },
    ),
    (error) => error instanceof BookAnalysisRequestAbortedError,
  );
});

test("C05 cancelling AI chapter split aborts immediately and does not write single-chapter cache (#579)", async (t) => {
  const originalRunStructuredPrompt = promptRunner.runStructuredPrompt;
  t.after(() => {
    promptRunner.runStructuredPrompt = originalRunStructuredPrompt;
  });

  const text = "无标题故事段落内容持续推进剧情发展并描写人物冲突与伏笔。".repeat(30);
  const { version } = await createKnowledgeVersion(text, "取消切章");

  const started = createDeferred();
  const controller = new AbortController();
  promptRunner.runStructuredPrompt = async (call) => {
    started.resolve();
    return new Promise((_resolve, reject) => {
      const signal = call.options?.signal;
      if (signal?.aborted) {
        reject(new BookAnalysisRequestAbortedError("aborted"));
        return;
      }
      signal?.addEventListener("abort", () => {
        reject(new BookAnalysisRequestAbortedError("aborted"));
      }, { once: true });
    });
  };

  const service = new DocumentChapterService();
  const pending = service.rebuildChaptersForVersion(version.id, undefined, { signal: controller.signal });
  await started.promise;
  controller.abort();

  await assert.rejects(
    () => pending,
    (error) => error instanceof BookAnalysisRequestAbortedError || error?.name === "AbortError",
  );

  const persisted = await prisma.documentChapter.findMany({ where: { documentVersionId: version.id } });
  assert.equal(persisted.length, 0);
});

test("C06 rebuild failure preserves existing chapters/manual summary, deduplicates concurrent calls, and separates usage (#579)", async (t) => {
  const originalRunStructuredPrompt = promptRunner.runStructuredPrompt;
  t.after(() => {
    promptRunner.runStructuredPrompt = originalRunStructuredPrompt;
  });

  const text = [
    "序幕 雨夜来客",
    "旧巷尽头挂着一盏昏黄的灯笼，林烬推开木门时鞋底沾满泥水，掌柜把温茶推了过来。".repeat(4),
    "中段 暗室交易",
    "密室墙上钉着七张发黄的地图，林烬摸到烧焦的契约，察觉镖队失踪另有隐情。".repeat(4),
    "终段 城门对峙",
    "北城门大雾弥漫，林烬亮出残印，幕后主使终于现身。".repeat(4),
  ].join("\n\n");
  const { version } = await createKnowledgeVersion(text, "重建保护与去重");

  // 1) Concurrent calls deduplicate into a single LLM invocation and record standalone usage (bookAnalysisId = null).
  const gate = createDeferred();
  let llmCalls = 0;
  promptRunner.runStructuredPrompt = async () => {
    llmCalls += 1;
    await gate.promise;
    const trackedLlm = attachLLMUsageTracking({
      invoke: async () => ({
        content: "chapters",
        usage_metadata: { input_tokens: 80, output_tokens: 20, total_tokens: 100 },
      }),
      stream: async () => ({ async *[Symbol.asyncIterator]() {} }),
      batch: async () => [],
    }, {
      provider: "openai",
      model: "gpt-test",
      requestProtocol: "openai-compatible",
      promptMeta: {
        promptId: "bookAnalysis.chapter.split",
        promptVersion: "v1",
        stage: "knowledge.chapter_split",
      },
    });
    await trackedLlm.invoke("split prompt");
    const secondStart = text.indexOf("中段 暗室交易");
    const thirdStart = text.indexOf("终段 城门对峙");
    return {
      output: {
        chapters: [
          { title: "序幕 雨夜来客", startOffset: 0, endOffset: secondStart },
          { title: "中段 暗室交易", startOffset: secondStart, endOffset: thirdStart },
          { title: "终段 城门对峙", startOffset: thirdStart, endOffset: text.length },
        ],
      },
      meta: { tokenUsage: { promptTokens: 80, completionTokens: 20, totalTokens: 100 } },
    };
  };

  const service = new DocumentChapterService();
  const p1 = service.ensureChaptersForVersion(version.id);
  const p2 = service.ensureChaptersForVersion(version.id);
  gate.resolve();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(llmCalls, 1);
  assert.equal(r1.chapters.length, 3);
  assert.equal(r2.chapters.length, 3);

  const standaloneUsage = await prisma.llmInvocationUsageRecord.findMany({
    where: { stage: "knowledge.chapter_split" },
  });
  assert.ok(standaloneUsage.length >= 1);
  assert.equal(standaloneUsage[standaloneUsage.length - 1].bookAnalysisId, null);

  // Add manual summary to chapter 0, then force rebuild failure: existing 3 chapters + manual summary must stay intact!
  await prisma.documentChapter.update({
    where: { documentVersionId_chapterIndex: { documentVersionId: version.id, chapterIndex: 0 } },
    data: { summary: "人工整理的序幕摘要" },
  });
  promptRunner.runStructuredPrompt = async () => {
    throw new Error("model down during rebuild");
  };
  const rebuiltOnFailure = await service.rebuildChaptersForVersion(version.id);
  assert.equal(rebuiltOnFailure.fallbackReason, "llm_unavailable");
  assert.equal(rebuiltOnFailure.chapters.length, 3);
  assert.equal(rebuiltOnFailure.chapters[0].summary, "人工整理的序幕摘要");

  // 2) Book-analysis-scoped chapter split tracks bookAnalysisId & charges budget.
  const { analysis, version: analysisVersion } = await createAnalysisFixture({
    content: text,
    status: "running",
    budgetTokens: 5000,
    usedTokens: 0,
  });
  let scopedOptions = null;
  promptRunner.runStructuredPrompt = async (call) => {
    scopedOptions = call.options ?? null;
    const trackedLlm = attachLLMUsageTracking({
      invoke: async () => ({
        content: "chapters",
        usage_metadata: { input_tokens: 150, output_tokens: 50, total_tokens: 200 },
      }),
      stream: async () => ({ async *[Symbol.asyncIterator]() {} }),
      batch: async () => [],
    }, {
      provider: "openai",
      model: "gpt-test",
      requestProtocol: "openai-compatible",
      promptMeta: {
        promptId: "bookAnalysis.chapter.split",
        promptVersion: "v1",
        stage: "book_analysis.helper.chapter_split",
      },
    });
    await trackedLlm.invoke("split prompt");
    const secondStart = text.indexOf("中段 暗室交易");
    const thirdStart = text.indexOf("终段 城门对峙");
    return {
      output: {
        chapters: [
          { title: "序幕 雨夜来客", startOffset: 0, endOffset: secondStart },
          { title: "中段 暗室交易", startOffset: secondStart, endOffset: thirdStart },
          { title: "终段 城门对峙", startOffset: thirdStart, endOffset: text.length },
        ],
      },
      meta: { tokenUsage: { promptTokens: 150, completionTokens: 50, totalTokens: 200 } },
    };
  };
  const idleEnvKeys = [
    "DOCUMENT_CHAPTER_SPLIT_TIMEOUT_MS",
    "BOOK_ANALYSIS_HELPER_IDLE_TIMEOUT_MS",
    "BOOK_ANALYSIS_STREAM_IDLE_TIMEOUT_MS",
    "LLM_STREAM_IDLE_TIMEOUT_MS",
  ];
  const originalIdleEnv = new Map(idleEnvKeys.map((key) => [key, process.env[key]]));
  for (const key of idleEnvKeys) delete process.env[key];
  let scopedResult;
  try {
    scopedResult = await service.rebuildChaptersForVersion(analysisVersion.id, undefined, { analysisId: analysis.id });
  } finally {
    for (const [key, value] of originalIdleEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
  assert.equal(scopedResult.splitter, "llm");
  assert.equal(scopedOptions?.stage, "book_analysis.helper.chapter_split");
  assert.equal(scopedOptions?.provider, undefined);
  assert.equal(scopedOptions?.timeoutMs, 120_000);
  assert.equal(scopedOptions?.idleTimeoutMs, 120_000);
  const updatedAnalysis = await prisma.bookAnalysis.findUniqueOrThrow({ where: { id: analysis.id } });
  assert.equal(updatedAnalysis.usedTokens, 200);
  assert.equal(updatedAnalysis.reservedTokens, 0);
  const scopedUsage = await prisma.llmInvocationUsageRecord.findMany({
    where: { bookAnalysisId: analysis.id, stage: "book_analysis.helper.chapter_split" },
  });
  assert.equal(scopedUsage.length, 1);
  assert.equal(scopedUsage[0].totalTokens, 200);
});

test("A01 appearance scan persists DB job, deduplicates concurrent clicks, checks budget and archive (#577)", async () => {
  const { analysis } = await createAnalysisFixture({
    content: "第一章 登场\n林烬身穿玄色长袍立于雪中。\n\n第二章 换装\n林烬换上灰布短打潜入夜色。",
    status: "succeeded",
    budgetTokens: 10_000,
    usedTokens: 0,
  });
  const character = await prisma.bookAnalysisCharacter.create({
    data: {
      analysisId: analysis.id,
      name: "林烬",
      role: "主角",
      status: "generated",
    },
  });

  const gate = createDeferred();
  const appearanceService = new BookAnalysisCharacterAppearanceService(
    { getOrBuildSourceNotes: async () => ({ notes: [], segmentCount: 1, cacheHit: true }) },
    {
      ensureChaptersForVersion: async (documentVersionId) => ({
        documentVersionId,
        splitter: "rule",
        chapters: [
          { chapterIndex: 0, title: "第一章 登场", startOffset: 0, endOffset: 30, charCount: 30 },
          { chapterIndex: 1, title: "第二章 换装", startOffset: 30, endOffset: 60, charCount: 30 },
        ],
      }),
    },
    async () => {
      await gate.promise;
      return {
        output: {
          summaryCaption: "玄色长袍",
          appearance: { attire: "玄色长袍" },
          consolidatedAppearance: { attire: "玄色长袍" },
          variantPolicy: {},
          evidence: [],
          contextSceneRefs: [],
          candidateTerms: [],
        },
        meta: { tokenUsage: { promptTokens: 50, completionTokens: 25, totalTokens: 75 } },
      };
    },
  );

  const [jobA, jobB] = await Promise.all([
    appearanceService.enqueueAppearanceScan(analysis.id, character.id, { targetPercent: 50 }),
    appearanceService.enqueueAppearanceScan(analysis.id, character.id, { targetPercent: 50 }),
  ]);
  assert.equal(jobA.jobId, jobB.jobId);
  const activeRows = await prisma.bookAnalysisAppearanceScanJob.findMany({
    where: { analysisId: analysis.id, characterId: character.id },
  });
  assert.equal(activeRows.length, 1);

  gate.resolve();
  for (let i = 0; i < 40; i += 1) {
    const current = await appearanceService.getAppearanceScanJob(jobA.jobId);
    if (current.status === "succeeded") {
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  const doneJob = await appearanceService.getAppearanceScanJob(jobA.jobId);
  assert.equal(doneJob.status, "succeeded");

  // Budget exhausted fails fast before creating a new DB job.
  await prisma.bookAnalysis.update({
    where: { id: analysis.id },
    data: { budgetTokens: 100, usedTokens: 100 },
  });
  await assert.rejects(
    () => appearanceService.enqueueAppearanceScan(analysis.id, character.id, { targetPercent: 100 }),
    (error) => error?.statusCode === 409,
  );
  const countAfterBudgetReject = await prisma.bookAnalysisAppearanceScanJob.count({
    where: { analysisId: analysis.id, characterId: character.id },
  });
  assert.equal(countAfterBudgetReject, 1);

  // Archived analysis rejects new scan.
  await prisma.bookAnalysis.update({
    where: { id: analysis.id },
    data: { status: "archived", budgetTokens: 10_000, usedTokens: 0 },
  });
  await assert.rejects(
    () => appearanceService.enqueueAppearanceScan(analysis.id, character.id, { targetPercent: 100 }),
    (error) => error?.statusCode === 400,
  );
});

test("A02 cancelling queued job skips model; cancelling running job aborts and preserves snapshots (#577)", async (t) => {
  process.env.BOOK_ANALYSIS_APPEARANCE_SCAN_CONCURRENCY = "1";
  process.env.BOOK_ANALYSIS_APPEARANCE_CHAPTER_CONCURRENCY = "1";
  t.after(() => {
    delete process.env.BOOK_ANALYSIS_APPEARANCE_SCAN_CONCURRENCY;
    delete process.env.BOOK_ANALYSIS_APPEARANCE_CHAPTER_CONCURRENCY;
  });

  const { analysis } = await createAnalysisFixture({
    content: [
      "第一章 雪夜",
      "林烬披着玄色斗篷站在城头。".repeat(20),
      "第二章 客栈",
      "林烬换上素白长衫坐在窗边。".repeat(20),
    ].join("\n\n"),
    status: "succeeded",
    budgetTokens: 20_000,
    usedTokens: 0,
  });
  const char1 = await prisma.bookAnalysisCharacter.create({
    data: { analysisId: analysis.id, name: "林烬", role: "主角", status: "generated" },
  });
  const char2 = await prisma.bookAnalysisCharacter.create({
    data: { analysisId: analysis.id, name: "沈青", role: "配角", status: "generated" },
  });

  // Pre-seed an existing snapshot for char1 so we verify cancellation preserves existing snapshots.
  const existingAppearance = await prisma.bookAnalysisCharacterAppearance.create({
    data: {
      characterId: char1.id,
      coveragePercent: 25,
      lastIndexedChapterIndex: 0,
    },
  });
  await prisma.bookAnalysisCharacterAppearanceSnapshot.create({
    data: {
      appearanceId: existingAppearance.id,
      characterId: char1.id,
      chapterIndex: 0,
      chapterTitle: "第一章 雪夜",
      summaryCaption: "既有玄色斗篷快照",
      manuallyEdited: true,
    },
  });

  const char1Started = createDeferred();
  const char1LateResolve = createDeferred();
  let char1Calls = 0;
  let char2Calls = 0;

  const appearanceService = new BookAnalysisCharacterAppearanceService(
    { getOrBuildSourceNotes: async () => ({ notes: [], segmentCount: 1, cacheHit: true }) },
    {
      ensureChaptersForVersion: async (documentVersionId) => ({
        documentVersionId,
        splitter: "rule",
        chapters: [
          { chapterIndex: 0, title: "第一章 雪夜", startOffset: 0, endOffset: 80, charCount: 80 },
          { chapterIndex: 1, title: "第二章 客栈", startOffset: 80, endOffset: 160, charCount: 80 },
        ],
      }),
    },
    async ({ promptInput }) => {
      const charName = promptInput?.character?.name ?? "";
      if (charName === "沈青") {
        char2Calls += 1;
        return { output: { summaryCaption: "不应该运行", appearance: {}, evidence: [], candidateTerms: [] } };
      }
      char1Calls += 1;
      char1Started.resolve();
      // Ignore abort briefly to simulate late provider response after cancel!
      await char1LateResolve.promise;
      return {
        output: {
          summaryCaption: "迟到结果",
          appearance: { attire: "迟到结果" },
          consolidatedAppearance: { attire: "迟到结果" },
          variantPolicy: {},
          evidence: [],
          contextSceneRefs: [],
          candidateTerms: [],
        },
        meta: { tokenUsage: { promptTokens: 40, completionTokens: 20, totalTokens: 60 } },
      };
    },
  );

  const job1 = await appearanceService.enqueueAppearanceScan(analysis.id, char1.id, { targetPercent: 100 });
  await char1Started.promise;
  // Concurrency=1 keeps job2 queued behind job1.
  const job2 = await appearanceService.enqueueAppearanceScan(analysis.id, char2.id, { targetPercent: 100 });
  assert.equal(job2.status, "queued");

  // Cancel queued job2 first -> must never call model.
  const cancelled2 = await appearanceService.cancelAppearanceScanJob(analysis.id, char2.id, job2.jobId);
  assert.equal(cancelled2.status, "cancelled");

  // Cancel running job1 while provider call is still in-flight -> late completion must not overwrite cancelled!
  const cancelled1 = await appearanceService.cancelAppearanceScanJob(analysis.id, char1.id, job1.jobId);
  assert.equal(cancelled1.status, "cancelled");
  char1LateResolve.resolve();
  await new Promise((resolve) => setTimeout(resolve, 100));

  const job1Final = await appearanceService.getAppearanceScanJob(job1.jobId);
  assert.equal(job1Final.status, "cancelled");
  assert.equal(char2Calls, 0);
  assert.equal(char1Calls, 1);

  const preservedSnapshot = await prisma.bookAnalysisCharacterAppearanceSnapshot.findFirst({
    where: { appearanceId: existingAppearance.id, chapterIndex: 0 },
  });
  assert.equal(preservedSnapshot?.summaryCaption, "既有玄色斗篷快照");
});

test("A03 server restart marks orphaned scan jobs interrupted, HTTP routes return interrupted/404, and rescan works cleanly (#577)", async (t) => {
  const { analysis } = await createAnalysisFixture({
    content: "第一章 登场\n林烬身穿玄色长袍立于雪中。\n\n第二章 夜行\n林烬戴起斗笠步入雨巷。",
    status: "succeeded",
    budgetTokens: 20_000,
    usedTokens: 300,
  });
  const character = await prisma.bookAnalysisCharacter.create({
    data: { analysisId: analysis.id, name: "林烬", role: "主角", status: "generated" },
  });
  const appearance = await prisma.bookAnalysisCharacterAppearance.create({
    data: {
      characterId: character.id,
      coveragePercent: 50,
      lastIndexedChapterIndex: 0,
    },
  });
  await prisma.bookAnalysisCharacterAppearanceSnapshot.create({
    data: {
      appearanceId: appearance.id,
      characterId: character.id,
      chapterIndex: 0,
      chapterTitle: "第一章 登场",
      summaryCaption: "重启前已保存的快照",
    },
  });

  // Insert orphaned running job directly into DB (as left behind after process crash/restart).
  // Note: BookAnalysis itself has status = "succeeded" (0 running BookAnalysis rows) to verify watchdog does NOT skip scan recovery!
  const orphaned = await prisma.bookAnalysisAppearanceScanJob.create({
    data: {
      analysisId: analysis.id,
      characterId: character.id,
      targetPercent: 100,
      status: "running",
      startedAt: new Date(Date.now() - 300_000),
      heartbeatAt: new Date(Date.now() - 300_000),
    },
  });

  const watchdog = new BookAnalysisWatchdogService(() => {});
  await watchdog.markPendingAnalysesForManualRecovery();

  // Verify DB state & preserved snapshot & unchanged usedTokens (no automatic LLM retry!).
  const afterRestart = await prisma.bookAnalysisAppearanceScanJob.findUniqueOrThrow({ where: { id: orphaned.id } });
  assert.equal(afterRestart.status, "interrupted");
  assert.ok(afterRestart.error && afterRestart.error.length > 0);
  const analysisAfterRestart = await prisma.bookAnalysis.findUniqueOrThrow({ where: { id: analysis.id } });
  assert.equal(analysisAfterRestart.usedTokens, 300);
  const snapshotAfterRestart = await prisma.bookAnalysisCharacterAppearanceSnapshot.findFirst({
    where: { appearanceId: appearance.id, chapterIndex: 0 },
  });
  assert.equal(snapshotAfterRestart?.summaryCaption, "重启前已保存的快照");

  // Verify HTTP routes: GET /:jobId, GET /latest, and 404 for unknown jobId.
  const app = createCharacterApp();
  await withServer(app, async (baseUrl) => {
    const jobRes = await fetch(`${baseUrl}/api/book-analysis/${analysis.id}/characters/${character.id}/appearance/scan-jobs/${orphaned.id}`);
    assert.equal(jobRes.status, 200);
    const jobBody = await jobRes.json();
    assert.equal(jobBody.data.status, "interrupted");

    const latestRes = await fetch(`${baseUrl}/api/book-analysis/${analysis.id}/characters/${character.id}/appearance/scan-jobs/latest`);
    assert.equal(latestRes.status, 200);
    const latestBody = await latestRes.json();
    assert.equal(latestBody.data.jobId, orphaned.id);
    assert.equal(latestBody.data.status, "interrupted");

    const missingRes = await fetch(`${baseUrl}/api/book-analysis/${analysis.id}/characters/${character.id}/appearance/scan-jobs/non-existent-job`);
    assert.equal(missingRes.status, 404);
  });

  // Verify user-triggered re-scan creates a new job and only charges new usage (does not double-charge old 300).
  const freshService = new BookAnalysisCharacterAppearanceService(
    { getOrBuildSourceNotes: async () => ({ notes: [], segmentCount: 1, cacheHit: true }) },
    {
      ensureChaptersForVersion: async (documentVersionId) => ({
        documentVersionId,
        splitter: "rule",
        chapters: [
          { chapterIndex: 0, title: "第一章 登场", startOffset: 0, endOffset: 30, charCount: 30 },
          { chapterIndex: 1, title: "第二章 夜行", startOffset: 30, endOffset: 60, charCount: 30 },
        ],
      }),
    },
    async () => ({
      output: {
        summaryCaption: "斗笠雨巷",
        appearance: { headwear: "斗笠" },
        consolidatedAppearance: { headwear: "斗笠" },
        variantPolicy: {},
        evidence: [],
        contextSceneRefs: [],
        candidateTerms: [],
      },
      meta: { tokenUsage: { promptTokens: 70, completionTokens: 30, totalTokens: 100 } },
    }),
  );
  const rescanJob = await freshService.enqueueAppearanceScan(analysis.id, character.id, { targetPercent: 100 });
  assert.notEqual(rescanJob.jobId, orphaned.id);
  for (let i = 0; i < 40; i += 1) {
    const current = await freshService.getAppearanceScanJob(rescanJob.jobId);
    if (current.status === "succeeded") {
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  const rescanFinal = await freshService.getAppearanceScanJob(rescanJob.jobId);
  assert.equal(rescanFinal.status, "succeeded");
  const finalAnalysis = await prisma.bookAnalysis.findUniqueOrThrow({ where: { id: analysis.id } });
  // Consolidate + 1 remaining chapter = 2 calls max, definitely >= 400 and never double-counting prior 300.
  assert.ok(finalAnalysis.usedTokens >= 400 && finalAnalysis.usedTokens <= 500);
  assert.equal(finalAnalysis.reservedTokens, 0);
});

test("A04 stale recovery only interrupts stale orphaned scan jobs and archiving cancels active scan jobs (#577)", async () => {
  const { analysis } = await createAnalysisFixture({
    content: "第一章 登场\n林烬站在雪中。",
    status: "succeeded",
    budgetTokens: 20_000,
    usedTokens: 0,
  });
  const charStale = await prisma.bookAnalysisCharacter.create({
    data: { analysisId: analysis.id, name: "过期角色", role: "配角", status: "generated" },
  });
  const charFresh = await prisma.bookAnalysisCharacter.create({
    data: { analysisId: analysis.id, name: "活跃角色", role: "配角", status: "generated" },
  });

  const staleJob = await prisma.bookAnalysisAppearanceScanJob.create({
    data: {
      analysisId: analysis.id,
      characterId: charStale.id,
      targetPercent: 50,
      status: "running",
      startedAt: new Date(Date.now() - 300_000),
      heartbeatAt: new Date(Date.now() - 300_000),
    },
  });
  const freshJob = await prisma.bookAnalysisAppearanceScanJob.create({
    data: {
      analysisId: analysis.id,
      characterId: charFresh.id,
      targetPercent: 50,
      status: "running",
      startedAt: new Date(),
      heartbeatAt: new Date(),
    },
  });

  const cutoff = new Date(Date.now() - 180_000);
  const interruptedCount = await bookAnalysisCharacterAppearanceService.markInterruptedScanJobs({
    onlyStaleBefore: cutoff,
  });
  assert.equal(interruptedCount, 1);

  const staleAfter = await prisma.bookAnalysisAppearanceScanJob.findUniqueOrThrow({ where: { id: staleJob.id } });
  const freshAfter = await prisma.bookAnalysisAppearanceScanJob.findUniqueOrThrow({ where: { id: freshJob.id } });
  assert.equal(staleAfter.status, "interrupted");
  assert.equal(freshAfter.status, "running");

  // Archiving the analysis cancels the remaining active scan job in DB.
  const commandService = new BookAnalysisCommandService(
    { getAnalysisById: async (id) => ({ id, status: "archived" }) },
    new DocumentChapterService(),
    { removeAnalysisTasks: () => {} },
    () => {},
  );
  await commandService.updateAnalysisStatus(analysis.id, "archived");
  const freshAfterArchive = await prisma.bookAnalysisAppearanceScanJob.findUniqueOrThrow({ where: { id: freshJob.id } });
  assert.equal(freshAfterArchive.status, "cancelled");
});

function splitResult(ranges = [[0, 300], [300, 600], [600, 1000]]) {
  return {
    output: { chapters: ranges.map(([startOffset, endOffset], i) => ({ startOffset, endOffset, title: `p${i}` })) },
    meta: { tokenUsage: { promptTokens: 30, completionTokens: 20, totalTokens: 50 } },
  };
}

test("C07 missing non-whitespace at any position never becomes a complete AI split", async (t) => {
  const { version } = await createKnowledgeVersion("a".repeat(1000));
  const service = new DocumentChapterService();
  for (const ranges of [
    [[140, 300], [300, 600], [600, 1000]],
    [[0, 300], [440, 600], [600, 1000]],
    [[0, 300], [300, 600], [600, 860]],
  ]) {
    const mock = t.mock.method(promptRunner, "runStructuredPrompt", async () => splitResult(ranges));
    const result = await service.rebuildChaptersForVersion(version.id);
    assert.equal(result.splitter, "single");
    assert.equal(result.chapters[0].charCount, 1000);
    mock.mock.restore();
  }
});

test("C08 edits committed during rebuild survive and temporary failures do not poison shared chapters", async (t) => {
  const { analysis, version } = await createAnalysisFixture({ content: "a".repeat(1000), budgetTokens: 1000, usedTokens: 1000 });
  const service = new DocumentChapterService();
  const entered = createDeferred(), gate = createDeferred();
  let calls = 0;
  t.mock.method(promptRunner, "runStructuredPrompt", async () => {
    if (++calls === 2) { entered.resolve(); await gate.promise; }
    return splitResult();
  });
  const fallback = await service.ensureChaptersForVersion(version.id, undefined, { analysisId: analysis.id });
  assert.equal(fallback.fallbackReason, "budget_exceeded");
  assert.equal((await service.listChapters(version.id)).length, 0);
  const result = await service.ensureChaptersForVersion(version.id);
  assert.equal(result.splitter, "llm");
  const rebuild = service.rebuildChaptersForVersion(version.id);
  await entered.promise;
  await service.updateChapter(version.id, 0, { title: "mine", summary: "edited" });
  gate.resolve();
  await assert.rejects(rebuild, /已保留最新内容/);
  const [chapter] = await service.listChapters(version.id);
  assert.equal(chapter.title, "mine");
  assert.equal(chapter.summary, "edited");
});

test("C09 separate instances share one charge and cancelling the owner leaves other waiters alive", async (t) => {
  const { withExecutionSignal } = require("../dist/platform/runtime/execution");
  const { analysis, version } = await createAnalysisFixture({ content: "a".repeat(1000), budgetTokens: 1000 });
  const controller = new AbortController();
  const entered = createDeferred(), gate = createDeferred();
  const mock = t.mock.method(promptRunner, "runStructuredPrompt", async ({ options }) => {
    entered.resolve(); await gate.promise; options.signal.throwIfAborted(); return splitResult();
  });
  const first = withExecutionSignal(controller.signal, () => new DocumentChapterService().ensureChaptersForVersion(
    version.id, undefined, { analysisId: analysis.id, signal: controller.signal },
  ));
  await entered.promise;
  const joined = createDeferred();
  const other = new AbortController();
  const addListener = other.signal.addEventListener.bind(other.signal);
  t.mock.method(other.signal, "addEventListener", (...args) => { addListener(...args); joined.resolve(); });
  const second = new DocumentChapterService().rebuildChaptersForVersion(version.id, undefined, { signal: other.signal });
  await joined.promise;
  controller.abort();
  await assert.rejects(first, { name: "AbortError" });
  gate.resolve();
  assert.equal((await second).splitter, "llm");
  assert.equal(mock.mock.callCount(), 1);
  const row = await prisma.bookAnalysis.findUniqueOrThrow({ where: { id: analysis.id } });
  assert.equal(row.usedTokens, 50);
  assert.equal(row.reservedTokens, 0);
});

for (const action of ["cancel", "interrupt", "edit", "archive"]) {
  test(`A05 cross-instance scan ownership protects results on ${action}`, async () => {
    const { waitForCondition } = require("./bookAnalysisRecoveryFixture.js");
    const { analysis } = await createAnalysisFixture({ status: "succeeded", budgetTokens: 100000 });
    const analysisId = analysis.id;
    const { id: characterId } = await prisma.bookAnalysisCharacter.create({
      data: { analysisId, name: "hero", role: "hero", status: "generated" },
    });
    const gate = createDeferred();
    let calls = 0;
    const make = () => new BookAnalysisCharacterAppearanceService(
      { getOrBuildSourceNotes: async () => ({ notes: [], segmentCount: 1, cacheHit: true }) },
      { ensureChaptersForVersion: async () => ({ chapters: [{ chapterIndex: 0, title: "one", startOffset: 0, endOffset: 30 }] }) },
      async () => {
        calls += 1;
        await gate.promise;
        return {
          output: { summaryCaption: "late", appearance: { attire: "black" }, consolidatedAppearance: { attire: "black" },
            variantPolicy: {}, evidence: [], contextSceneRefs: [], candidateTerms: [{ text: "black" }] },
          meta: { tokenUsage: { promptTokens: 30, completionTokens: 20, totalTokens: 50 } },
        };
      },
    );
    const a = make(), b = make();
    const [job, duplicate] = await Promise.all([a, b].map((service) => service.enqueueAppearanceScan(analysisId, characterId, { targetPercent: 100 })));
    assert.equal(job.jobId, duplicate.jobId);
    await waitForCondition(() => calls === 1);
    assert.equal(await b.markInterruptedScanJobs(), 0);
    const remote = a.scanJobControllers.has(job.jobId) ? b : a;
    const where = { characterId };
    if (action === "cancel") await remote.cancelAppearanceScanJob(analysisId, characterId, job.jobId);
    if (action === "interrupt") {
      await prisma.bookAnalysisAppearanceScanJob.update({ where: { id: job.jobId }, data: { heartbeatAt: new Date(0) } });
      assert.equal(await remote.markInterruptedScanJobs(), 1);
    }
    if (action === "archive") {
      await prisma.bookAnalysis.update({ where: { id: analysisId }, data: { status: "archived" } });
      await remote.cancelJobsForAnalysis(analysisId);
    }
    if (action === "edit") {
      const { id: appearanceId } = await prisma.bookAnalysisCharacterAppearance.findUniqueOrThrow({ where });
      await prisma.bookAnalysisCharacterAppearanceSnapshot.create({
        data: { appearanceId, characterId, chapterIndex: 0, manuallyEdited: true, summaryCaption: "manual" },
      });
    }
    gate.resolve();
    await waitForCondition(() => !a.scanJobControllers.size && !b.scanJobControllers.size);
    const snapshots = await prisma.bookAnalysisCharacterAppearanceSnapshot.findMany({ where });
    assert.equal(await prisma.bookAnalysisCharacterAppearanceTerm.count({ where }), 0);
    if (action === "edit") {
      assert.equal(snapshots[0].summaryCaption, "manual");
      assert.equal(snapshots[0].manuallyEdited, true);
    } else {
      assert.equal(snapshots.length, 0);
      assert.equal(calls, 1);
      assert.equal((await a.getAppearanceScanJob(job.jobId)).status, action === "interrupt" ? "interrupted" : "cancelled");
      assert.equal((await prisma.bookAnalysisCharacterAppearance.findUniqueOrThrow({ where })).consolidatedAppearanceJson, null);
      assert.equal((await prisma.bookAnalysis.findUniqueOrThrow({ where: { id: analysisId } })).usedTokens, 50);
    }
  });
}


test("C10 missing version fails without waiting for the split lease", { timeout: 3000 }, async () => {
  await assert.rejects(new DocumentChapterService().ensureChaptersForVersion("missing-version"), /version not found/i);
});

test("C11 chapter fallback propagates failed settlement", async (t) => {
  const { BookAnalysisSettlementError } = require("../dist/services/bookAnalysis/caching/bookAnalysis.budget.js");
  const content = "a".repeat(1000);
  const { analysis, version } = await createAnalysisFixture({ content, budgetTokens: 1000 });
  t.mock.method(BookAnalysisBudgetGuard.prototype, "runWithReservation", async () => {
    throw new BookAnalysisSettlementError("fixture settlement failure");
  });
  await assert.rejects(getDocumentChaptersSafely(new DocumentChapterService(), version.id, content,
    { analysisId: analysis.id }), BookAnalysisSettlementError);
});
