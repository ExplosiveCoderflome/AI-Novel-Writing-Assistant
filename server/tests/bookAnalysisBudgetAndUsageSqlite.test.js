const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const test = require("node:test");
const express = require("express");
const { z } = require("zod");

const {
  prisma,
  createAnalysisFixture,
  createDeferred,
  createNoopDocumentChapterService,
} = require("./bookAnalysisRecoveryFixture.js");
const {
  BookAnalysisBudgetExceededError,
  BookAnalysisBudgetGuard,
} = require("../dist/services/bookAnalysis/caching/bookAnalysis.budget.js");
const { BookAnalysisSourceCacheService } = require("../dist/services/bookAnalysis/caching/bookAnalysis.cache.js");
const { BookAnalysisGenerationService } = require("../dist/services/bookAnalysis/bookAnalysis.generation.js");
const { BookAnalysisWatchdogService } = require("../dist/services/bookAnalysis/application/BookAnalysisWatchdogService.js");
const { BookAnalysisCommandService } = require("../dist/services/bookAnalysis/application/BookAnalysisCommandService.js");
const { BookAnalysisQueryService } = require("../dist/services/bookAnalysis/application/BookAnalysisQueryService.js");
const { BookAnalysisChapterMicroService } = require("../dist/services/bookAnalysis/application/BookAnalysisChapterMicroService.js");
const { BookAnalysisCharacterService } = require("../dist/services/bookAnalysis/bookAnalysisCharacter/BookAnalysisCharacterService.js");
const { BookAnalysisCharacterAppearanceService } = require("../dist/services/bookAnalysis/bookAnalysisCharacter/BookAnalysisCharacterAppearanceService.js");
const { BookAnalysisCharacterAppearanceTermService } = require("../dist/services/bookAnalysis/bookAnalysisCharacter/BookAnalysisCharacterAppearanceTermService.js");
const {
  BOOK_ANALYSIS_ENTRYPOINTS,
  BOOK_ANALYSIS_STAGES,
  runBookAnalysisTrackedScope,
} = require("../dist/services/bookAnalysis/shared/bookAnalysis.invocation.js");
const { runWithHttpRequestAbort } = require("../dist/modules/bookAnalysis/http/requestAbort.js");
const { bookAnalysisCharacterRouter } = require("../dist/modules/bookAnalysis/http/bookAnalysisCharacterRoutes.js");
const { bookAnalysisCharacterAppearanceService } = require("../dist/services/bookAnalysis/bookAnalysisCharacter/BookAnalysisCharacterAppearanceService.js");
const { errorHandler } = require("../dist/middleware/errorHandler.js");
const promptRunner = require("../dist/prompting/core/promptRunner.js");
const { runWithEnforcedTimeout } = require("../dist/llm/invokeTimeout.js");
const {
  attachLLMUsageTracking,
  runWithLlmUsageTracking,
} = require("../dist/llm/usageTracking.js");
const { claimModelRequest } = require("../dist/platform/llm/retries/index.js");
const { StructuredOutputError } = require("../dist/llm/structuredOutput.js");
const { parseStructuredLlmRawContentDetailed } = require("../dist/llm/structuredInvokeParser.js");
const llmFactory = require("../dist/llm/factory.js");

function createExpressApp() {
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

test("B01 atomic DB reservation blocks concurrent overshoot and settles idempotently (#569)", async () => {
  const { analysis } = await createAnalysisFixture({
    status: "running",
    budgetTokens: 1000,
    usedTokens: 0,
  });

  const guard = new BookAnalysisBudgetGuard(analysis.id);
  const [first, second] = await Promise.allSettled([
    guard.reserve(600),
    guard.reserve(600),
  ]);

  const fulfilled = [first, second].filter((item) => item.status === "fulfilled");
  const rejected = [first, second].filter((item) => item.status === "rejected");
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert.ok(rejected[0].reason instanceof BookAnalysisBudgetExceededError);
  assert.equal(rejected[0].reason.remainingTokens, 400);

  const midRow = await prisma.bookAnalysis.findUniqueOrThrow({ where: { id: analysis.id } });
  assert.equal(midRow.reservedTokens, 600);
  assert.equal(midRow.usedTokens, 0);

  const reservation = fulfilled[0].value;
  const firstSettle = await reservation.settle({ promptTokens: 300, completionTokens: 150, totalTokens: 450 });
  assert.equal(firstSettle.duplicateIgnored, false);
  assert.equal(firstSettle.chargedTokens, 450);
  assert.equal(firstSettle.releasedTokens, 600);

  // Duplicate settle / release callbacks must be ignored without double-charging.
  const duplicateSettle = await reservation.settle({ promptTokens: 300, completionTokens: 150, totalTokens: 450 });
  const duplicateRelease = await reservation.release();
  assert.equal(duplicateSettle.duplicateIgnored, true);
  assert.equal(duplicateRelease.duplicateIgnored, true);

  const finalRow = await prisma.bookAnalysis.findUniqueOrThrow({ where: { id: analysis.id } });
  assert.equal(finalRow.reservedTokens, 0);
  assert.equal(finalRow.usedTokens, 450);
});

test("B02 concurrent source notes cannot both pass a tight budget ceiling (#569)", async (t) => {
  process.env.BOOK_ANALYSIS_NOTES_CONCURRENCY = "2";
  t.after(() => {
    process.env.BOOK_ANALYSIS_NOTES_CONCURRENCY = "1";
  });

  const content = [
    "第一章 雪夜",
    "正文描写".repeat(220),
    "第二章 暗潮",
    "正文描写".repeat(220),
    "第三章 破局",
    "正文描写".repeat(220),
  ].join("\n\n");
  const { analysis, version } = await createAnalysisFixture({
    status: "running",
    budgetTokens: 500,
    usedTokens: 0,
  });
  await prisma.knowledgeDocumentVersion.update({
    where: { id: version.id },
    data: { content, charCount: content.length },
  });

  const firstEntered = createDeferred();
  const releaseFirst = createDeferred();
  let modelCalls = 0;

  t.mock.method(promptRunner, "runStructuredPrompt", async ({ promptInput }) => {
    modelCalls += 1;
    firstEntered.resolve();
    await releaseFirst.promise;
    return {
      output: { summary: promptInput.segmentLabel },
      meta: { tokenUsage: { promptTokens: 150, completionTokens: 50, totalTokens: 200 } },
    };
  });

  const cacheService = new BookAnalysisSourceCacheService();
  const runPromise = cacheService.getOrBuildSourceNotes({
    analysisId: analysis.id,
    documentVersionId: version.id,
    content,
    provider: "deepseek",
  });

  await firstEntered.promise;
  // Give the second concurrent worker a moment to attempt reservation and get blocked.
  await new Promise((resolve) => setTimeout(resolve, 40));
  releaseFirst.resolve();

  await assert.rejects(runPromise, BookAnalysisBudgetExceededError);
  assert.equal(modelCalls, 1);

  const persisted = await prisma.bookAnalysis.findUniqueOrThrow({ where: { id: analysis.id } });
  assert.equal(persisted.usedTokens, 200);
  assert.equal(persisted.reservedTokens, 0);
});

test("B03 stale reservation crash recovery reclaims orphaned reservedTokens (#569)", async () => {
  const staleTime = new Date(Date.now() - 30 * 60 * 1000);
  const { analysis } = await createAnalysisFixture({
    status: "failed",
    budgetTokens: 1000,
    usedTokens: 100,
  });
  await prisma.$executeRaw`
    UPDATE "BookAnalysis"
    SET "reservedTokens" = 900, "updatedAt" = ${staleTime}
    WHERE "id" = ${analysis.id}
  `;

  const guard = new BookAnalysisBudgetGuard(analysis.id);
  const reservation = await guard.reserve(500);
  assert.equal(reservation.reservedTokens, 500);
  await reservation.release();

  const afterRelease = await prisma.bookAnalysis.findUniqueOrThrow({ where: { id: analysis.id } });
  assert.equal(afterRelease.reservedTokens, 0);

  // Watchdog startup pause also clears orphaned reservedTokens on interrupted running rows.
  const { analysis: interrupted } = await createAnalysisFixture({
    status: "running",
    budgetTokens: 1000,
    usedTokens: 50,
  });
  await prisma.bookAnalysis.update({
    where: { id: interrupted.id },
    data: { reservedTokens: 400 },
  });
  const watchdog = new BookAnalysisWatchdogService(() => {});
  await watchdog.markPendingAnalysesForManualRecovery();
  const pausedRow = await prisma.bookAnalysis.findUniqueOrThrow({ where: { id: interrupted.id } });
  assert.equal(pausedRow.pendingManualRecovery, true);
  assert.equal(pausedRow.reservedTokens, 0);
});

test("B04 post-generation validation failure still records consumed tokens and releases reservation (#568)", async () => {
  const { analysis } = await createAnalysisFixture({
    status: "queued",
    budgetTokens: 5000,
    usedTokens: 0,
    sections: [
      { sectionKey: "overview", status: "idle", frozen: false },
      { sectionKey: "plot_structure", status: "idle", frozen: true },
      { sectionKey: "timeline", status: "idle", frozen: true },
      { sectionKey: "character_system", status: "idle", frozen: true },
      { sectionKey: "worldbuilding", status: "idle", frozen: true },
      { sectionKey: "themes", status: "idle", frozen: true },
      { sectionKey: "style_technique", status: "idle", frozen: true },
      { sectionKey: "market_highlights", status: "idle", frozen: true },
    ],
  });

  const generation = new BookAnalysisGenerationService(
    { getOrBuildSourceNotes: async () => ({ notes: [], segmentCount: 1, cacheHit: true }) },
    {
      generateSection: async () => ({
        markdown: "   ", // Triggers assertReadableSectionResult failure after billing.
        structuredData: {},
        normalizationWarnings: [],
        evidence: [],
        tokenUsage: { promptTokens: 220, completionTokens: 100, totalTokens: 320 },
      }),
    },
    createNoopDocumentChapterService(),
  );

  await generation.runFullAnalysis(analysis.id);

  const persisted = await prisma.bookAnalysis.findUniqueOrThrow({
    where: { id: analysis.id },
    include: { sections: true },
  });
  assert.equal(persisted.status, "failed");
  assert.equal(persisted.usedTokens, 320);
  assert.equal(persisted.reservedTokens, 0);
  assert.equal(persisted.sections.find((s) => s.sectionKey === "overview").status, "failed");
});

test("B05 repair usage, semantic retry usage, StructuredOutputError usage, and retry budget guard (#568 #569)", async (t) => {
  // (a) JSON repair sums initial + repair usage into parsed.tokenUsage.
  const repairLlmStub = {
    stream: async () => ({
      async *[Symbol.asyncIterator]() {
        yield {
          content: JSON.stringify({ title: "修复成功" }),
          usage_metadata: { input_tokens: 40, output_tokens: 20, total_tokens: 60 },
        };
      },
    }),
  };
  const getLlmMock = t.mock.method(llmFactory, "getLLM", async () => repairLlmStub);
  try {
    const repaired = await parseStructuredLlmRawContentDetailed({
      label: "test.repair.usage",
      rawContent: "{broken json",
      schema: z.object({ title: z.string() }),
      tokenUsage: { promptTokens: 100, completionTokens: 50, totalTokens: 150 },
      provider: "deepseek",
      model: "deepseek-chat",
      maxRepairAttempts: 1,
      strategy: "prompt_json",
      profile: {
        nativeJsonSchema: false,
        nativeJsonObject: true,
        requiresNonThinkingForStructured: false,
        supportsReasoningToggle: false,
        preferredStructuredStrategy: "prompt_json",
        family: "deepseek",
      },
    });
    assert.equal(repaired.repairUsed, true);
    assert.equal(repaired.tokenUsage.totalTokens, 210);
    assert.equal(repaired.tokenUsage.promptTokens, 140);
    assert.equal(repaired.tokenUsage.completionTokens, 70);
  } finally {
    getLlmMock.mock.restore();
  }

  // (b) StructuredOutputError with diagnostics.tokenUsage is recorded by runWithReservation on catch.
  const { analysis } = await createAnalysisFixture({
    status: "running",
    budgetTokens: 500,
    usedTokens: 0,
  });
  const guard = new BookAnalysisBudgetGuard(analysis.id);
  await assert.rejects(
    guard.runWithReservation({ estimatedTokens: 200 }, async () => {
      throw new StructuredOutputError({
        message: "schema mismatch",
        category: "schema_mismatch",
        diagnostics: {
          strategy: "prompt_json",
          profile: {
            nativeJsonSchema: false,
            nativeJsonObject: false,
            requiresNonThinkingForStructured: false,
            supportsReasoningToggle: false,
            preferredStructuredStrategy: "prompt_json",
            family: "generic",
          },
          reasoningForcedOff: false,
          fallbackAvailable: false,
          fallbackUsed: false,
          errorCategory: "schema_mismatch",
          tokenUsage: { promptTokens: 180, completionTokens: 70, totalTokens: 250 },
        },
      });
    }),
    /schema mismatch/,
  );
  const afterError = await prisma.bookAnalysis.findUniqueOrThrow({ where: { id: analysis.id } });
  assert.equal(afterError.usedTokens, 250);
  assert.equal(afterError.reservedTokens, 0);

  // (c) Per-physical-request budget guard blocks automatic retry #2 when attempt #1 exhausted budget.
  await prisma.bookAnalysis.update({
    where: { id: analysis.id },
    data: { budgetTokens: 300, usedTokens: 0, reservedTokens: 0 },
  });
  let secondAttemptDispatched = false;
  await assert.rejects(
    guard.runWithReservation({ estimatedTokens: 150 }, async () => {
      // Simulate attempt #1 via tracked LLM hitting 320 tokens (>= budget 300).
      await claimModelRequest();
      const fakeLlm = attachLLMUsageTracking({
        invoke: async () => ({
          content: "ok",
          usage_metadata: { input_tokens: 220, output_tokens: 100, total_tokens: 320 },
        }),
        stream: async () => ({ async *[Symbol.asyncIterator]() {} }),
        batch: async () => [],
      }, { provider: "deepseek", model: "deepseek-chat", requestProtocol: "openai-compatible" });
      await fakeLlm.invoke("attempt-1");

      // Attempt #2 (automatic retry / repair) must be blocked BEFORE dispatch.
      await claimModelRequest();
      secondAttemptDispatched = true;
    }),
    BookAnalysisBudgetExceededError,
  );
  assert.equal(secondAttemptDispatched, false);
  const afterRetryBlock = await prisma.bookAnalysis.findUniqueOrThrow({ where: { id: analysis.id } });
  assert.equal(afterRetryBlock.usedTokens, 320);
  assert.equal(afterRetryBlock.reservedTokens, 0);
});

test("B06 unknown usage warning does not fabricate tokens and partial cancelled usage settles once (#568)", async () => {
  const { analysis } = await createAnalysisFixture({
    status: "running",
    budgetTokens: 1000,
    usedTokens: 0,
  });
  const guard = new BookAnalysisBudgetGuard(analysis.id);

  // Real LLM invocation returning no usage_metadata marks usage unknown without fabricating tokens.
  const warnings = [];
  const origWarn = console.warn;
  console.warn = (...args) => warnings.push(args);
  try {
    await guard.runWithReservation({ estimatedTokens: 200 }, async () => {
      const fakeLlm = attachLLMUsageTracking({
        invoke: async () => ({ content: "no-usage" }),
        stream: async () => ({ async *[Symbol.asyncIterator]() {} }),
        batch: async () => [],
      }, { provider: "deepseek", model: "deepseek-chat", requestProtocol: "openai-compatible" });
      await fakeLlm.invoke("hello");
    });
  } finally {
    console.warn = origWarn;
  }
  assert.ok(warnings.some((args) => String(args[0]).includes("marking usage as unknown")));
  const rowAfterUnknown = await prisma.bookAnalysis.findUniqueOrThrow({ where: { id: analysis.id } });
  assert.equal(rowAfterUnknown.usedTokens, 0);
  assert.equal(rowAfterUnknown.reservedTokens, 0);

  // Aborted stream that yielded partial usage before cancellation records that partial usage exactly once.
  const controller = new AbortController();
  await assert.rejects(
    guard.runWithReservation({ estimatedTokens: 200, signal: controller.signal }, async () => {
      const fakeLlm = attachLLMUsageTracking({
        invoke: async () => ({}),
        stream: async () => ({
          async *[Symbol.asyncIterator]() {
            yield { content: "half", usage_metadata: { input_tokens: 90, output_tokens: 40, total_tokens: 130 } };
            controller.abort(new Error("user cancelled"));
            throw new Error("user cancelled");
          },
        }),
        batch: async () => [],
      }, { provider: "deepseek", model: "deepseek-chat", requestProtocol: "openai-compatible" });
      const stream = await fakeLlm.stream("hello");
      for await (const _chunk of stream) {
        // consume until abort
      }
    }),
    /user cancelled/,
  );
  const rowAfterPartial = await prisma.bookAnalysis.findUniqueOrThrow({ where: { id: analysis.id } });
  assert.equal(rowAfterPartial.usedTokens, 130);
  assert.equal(rowAfterPartial.reservedTokens, 0);
});

test("B07 explicit total timeout aborts slow-drip streams even when idle timeout resets (#567)", async () => {
  let chunksProduced = 0;
  await assert.rejects(
    runWithEnforcedTimeout({
      label: "bookAnalysis.slow-drip",
      timeoutMs: 80,
      idleTimeoutMs: 500,
      run: async (signal, touchActivity) => {
        while (!signal.aborted) {
          chunksProduced += 1;
          touchActivity?.();
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        throw signal.reason ?? new Error("aborted");
      },
    }),
    /timed out after 80ms/i,
  );
  assert.ok(chunksProduced >= 2);
});

test("B08 usage tracking persists bookAnalysisId, stage, and outlineProjectId without polluting novel ledger (#575 #558)", async () => {
  const { analysis } = await createAnalysisFixture({ status: "running" });

  // Even when nested inside an unrelated novel/director context, runBookAnalysisTrackedScope isolates attribution.
  await runWithLlmUsageTracking({
    novelId: "unrelated-novel-id",
    workflowTaskId: "unrelated-workflow-id",
    directorNextRunId: "unrelated-run-id",
    marketScanRunId: "unrelated-scan-id",
  }, async () => {
    await runBookAnalysisTrackedScope(analysis.id, BOOK_ANALYSIS_STAGES.section, async () => {
      const fakeLlm = attachLLMUsageTracking({
        invoke: async () => ({
          content: "ok",
          usage_metadata: { input_tokens: 120, output_tokens: 80, total_tokens: 200 },
        }),
        stream: async () => ({ async *[Symbol.asyncIterator]() {} }),
        batch: async () => [],
      }, {
        provider: "deepseek",
        model: "deepseek-chat",
        requestProtocol: "openai-compatible",
        promptMeta: {
          promptId: "bookAnalysis.section.generate",
          promptVersion: "v1",
          stage: BOOK_ANALYSIS_STAGES.section,
          entrypoint: BOOK_ANALYSIS_ENTRYPOINTS.sectionGenerate,
          taskId: analysis.id,
        },
      });
      await fakeLlm.invoke("section prompt");
    });
  });

  const analysisRecords = await prisma.llmInvocationUsageRecord.findMany({
    where: { bookAnalysisId: analysis.id },
  });
  assert.equal(analysisRecords.length, 1);
  assert.equal(analysisRecords[0].bookAnalysisId, analysis.id);
  assert.equal(analysisRecords[0].stage, BOOK_ANALYSIS_STAGES.section);
  assert.equal(analysisRecords[0].promptId, "bookAnalysis.section.generate");
  assert.equal(analysisRecords[0].totalTokens, 200);
  assert.equal(analysisRecords[0].novelId, null);
  assert.equal(analysisRecords[0].workflowTaskId, null);
  assert.equal(analysisRecords[0].runId, null);
  assert.equal(analysisRecords[0].marketScanRunId, null);
  assert.equal(analysisRecords[0].outlineProjectId, null);

  // Verify outlineProjectId column & index persist cleanly for Batch 5 (#558).
  await runWithLlmUsageTracking({
    outlineProjectId: "outline-proj-1",
    stage: "outline_workbench",
  }, async () => {
    const fakeLlm = attachLLMUsageTracking({
      invoke: async () => ({
        content: "outline",
        usage_metadata: { input_tokens: 50, output_tokens: 30, total_tokens: 80 },
      }),
      stream: async () => ({ async *[Symbol.asyncIterator]() {} }),
      batch: async () => [],
    }, {
      provider: "deepseek",
      model: "deepseek-chat",
      requestProtocol: "openai-compatible",
      promptMeta: {
        promptId: "outline.workbench_dialogue",
        promptVersion: "v1",
        stage: "outline_workbench",
      },
    });
    await fakeLlm.invoke("outline prompt");
  });

  const outlineRecords = await prisma.llmInvocationUsageRecord.findMany({
    where: { outlineProjectId: "outline-proj-1" },
  });
  assert.equal(outlineRecords.length, 1);
  assert.equal(outlineRecords[0].outlineProjectId, "outline-proj-1");
  assert.equal(outlineRecords[0].bookAnalysisId, null);
  assert.equal(outlineRecords[0].stage, "outline_workbench");
});

test("B09 auxiliary services pass explicit timeoutMs, stage, entrypoint, and signal (#567 #575 #576)", async (t) => {
  const { analysis, version } = await createAnalysisFixture({
    status: "succeeded",
    budgetTokens: 50_000,
    usedTokens: 0,
  });
  const capturedOptions = [];
  const controller = new AbortController();

  // 1. Chapter micro
  const promptMock = t.mock.method(promptRunner, "runStructuredPrompt", async ({ options }) => {
    capturedOptions.push({ kind: "micro", options });
    return {
      output: {
        openingHook300: "hook",
        conflictCycle: "cycle",
        scenes: [],
        infoRevealCraft: "craft",
        dialogueAndSubtext: "dialogue",
        endingHookFormula: "formula",
        reusableTakeaways: [],
      },
      meta: { tokenUsage: { promptTokens: 40, completionTokens: 20, totalTokens: 60 } },
    };
  });
  const microService = new BookAnalysisChapterMicroService({
    ensureChaptersForVersion: async () => ({
      documentVersionId: version.id,
      splitter: "rule",
      chapters: [{ chapterIndex: 0, title: "第一章", startOffset: 0, endOffset: 100, charCount: 100 }],
    }),
  });
  try {
    await microService.analyzeChapters(analysis.id, {
      chapterIndices: [0],
      signal: controller.signal,
    });
  } finally {
    promptMock.mock.restore();
  }

  // 2. Character identify + profile
  const charService = new BookAnalysisCharacterService(
    { getOrBuildSourceNotes: async () => ({ notes: [], segmentCount: 1, cacheHit: true }) },
    async ({ asset, options }) => {
      capturedOptions.push({ kind: asset.id, options });
      if (asset.id === "bookAnalysis.character.identify") {
        return {
          output: { candidates: [{ name: "林策", roleHint: "主角", importance: "high", briefDescription: "简介", occurringChapters: [] }] },
          meta: { tokenUsage: { promptTokens: 30, completionTokens: 20, totalTokens: 50 } },
        };
      }
      return {
        output: { character: { name: "林策", role: "主角", profile: { appearance: "黑衣" }, arcs: [], scenes: [], evidence: [] } },
        meta: { tokenUsage: { promptTokens: 50, completionTokens: 30, totalTokens: 80 } },
      };
    },
  );
  const chars = await charService.identifyCharacterCandidates(analysis.id, {}, { signal: controller.signal });
  await charService.generateCharacterProfile(analysis.id, chars[0].id, {
    generationDepth: "standard",
    selectedDimensions: ["basic", "appearance"],
  }, { signal: controller.signal });

  // 3. Appearance scan + consolidate
  const appearanceService = new BookAnalysisCharacterAppearanceService(
    { getOrBuildSourceNotes: async () => ({ notes: [], segmentCount: 1, cacheHit: true }) },
    {
      ensureChaptersForVersion: async () => ({
        documentVersionId: version.id,
        splitter: "rule",
        chapters: [{ chapterIndex: 0, title: "第一章", startOffset: 0, endOffset: 100, charCount: 100 }],
      }),
    },
    async ({ asset, options }) => {
      capturedOptions.push({ kind: asset.id, options });
      if (asset.id.includes("snapshot")) {
        return {
          output: {
            appearance: { outfit: "青衫" },
            evidence: [],
            summaryCaption: "青衫初登场",
            contextSceneRefs: [],
            candidateTerms: [{ text: "青衫", category: "outfit" }],
          },
          meta: { tokenUsage: { promptTokens: 30, completionTokens: 20, totalTokens: 50 } },
        };
      }
      return {
        output: { consolidatedAppearance: { outfit: "青衫" }, variantPolicy: {} },
        meta: { tokenUsage: { promptTokens: 20, completionTokens: 20, totalTokens: 40 } },
      };
    },
  );
  await appearanceService.scanAppearance(analysis.id, chars[0].id, { targetPercent: 100 }, { signal: controller.signal });

  // 4. Appearance term merge
  const terms = await prisma.bookAnalysisCharacterAppearanceTerm.findMany({ where: { characterId: chars[0].id } });
  const termService = new BookAnalysisCharacterAppearanceTermService(async ({ asset, options }) => {
    capturedOptions.push({ kind: asset.id, options });
    return {
      output: {
        mergedAppearance: "青衫黑发",
        acceptedTermIds: [terms[0].id],
        ignoredTermIds: [],
        consolidatedAppearancePatch: { outfit: "青衫" },
        mergeNotes: ["已合并"],
      },
      meta: { tokenUsage: { promptTokens: 20, completionTokens: 20, totalTokens: 40 } },
    };
  });
  await termService.mergeTerms(analysis.id, chars[0].id, [terms[0].id], { signal: controller.signal });

  assert.equal(capturedOptions.length, 6);
  for (const item of capturedOptions) {
    assert.ok(typeof item.options.timeoutMs === "number" && item.options.timeoutMs >= 5_000, `${item.kind} missing timeoutMs`);
    assert.ok(
      typeof item.options.idleTimeoutMs === "number"
        && item.options.idleTimeoutMs > 0
        && item.options.idleTimeoutMs <= item.options.timeoutMs,
      `${item.kind} missing or invalid idleTimeoutMs`,
    );
    assert.ok(typeof item.options.stage === "string" && item.options.stage.startsWith("book_analysis."), `${item.kind} missing stage`);
    assert.ok(typeof item.options.entrypoint === "string" && item.options.entrypoint.startsWith("book_analysis."), `${item.kind} missing entrypoint`);
    assert.equal(item.options.signal, controller.signal, `${item.kind} missing signal`);
  }

  const persisted = await prisma.bookAnalysis.findUniqueOrThrow({ where: { id: analysis.id } });
  assert.equal(persisted.usedTokens, 60 + 50 + 80 + 50 + 40 + 40);
  assert.equal(persisted.reservedTokens, 0);
});

test("B10 HTTP client disconnect aborts auxiliary profile generation, skips DB write, and restores character status (#576)", async () => {
  const { analysis } = await createAnalysisFixture({
    status: "succeeded",
    budgetTokens: 10_000,
    usedTokens: 0,
  });
  const character = await prisma.bookAnalysisCharacter.create({
    data: {
      analysisId: analysis.id,
      name: "顾沉",
      role: "反派",
      status: "candidate",
      generationDepth: "standard",
      selectedDimensionsJson: JSON.stringify(["basic"]),
      sortOrder: 0,
    },
  });

  const entered = createDeferred();
  const release = createDeferred();
  let observedSignal = null;

  const charService = new BookAnalysisCharacterService(
    { getOrBuildSourceNotes: async () => ({ notes: [], segmentCount: 1, cacheHit: true }) },
    async ({ options }) => {
      observedSignal = options.signal;
      entered.resolve();
      await release.promise;
      return {
        output: { character: { name: "顾沉", role: "反派", profile: { appearance: "不应落库" }, arcs: [], scenes: [], evidence: [] } },
        meta: { tokenUsage: { promptTokens: 60, completionTokens: 40, totalTokens: 100 } },
      };
    },
  );

  const req = new EventEmitter();
  const res = new EventEmitter();
  res.writableEnded = false;

  const runPromise = runWithHttpRequestAbort(req, res, (signal) =>
    charService.generateCharacterProfile(analysis.id, character.id, {
      generationDepth: "standard",
      selectedDimensions: ["basic"],
    }, { signal }),
  );

  await entered.promise;
  assert.equal(observedSignal?.aborted, false);
  // Simulate user closing page / client disconnecting before response finishes.
  res.emit("close");
  assert.equal(observedSignal?.aborted, true);
  release.resolve();

  await assert.rejects(runPromise, /取消/);

  const persistedChar = await prisma.bookAnalysisCharacter.findUniqueOrThrow({ where: { id: character.id } });
  assert.equal(persistedChar.status, "candidate");
  assert.equal(persistedChar.profileJson, null);

  const persistedAnalysis = await prisma.bookAnalysis.findUniqueOrThrow({ where: { id: analysis.id } });
  // Paid tokens from the in-flight response are still recorded, and reservation is released.
  assert.equal(persistedAnalysis.usedTokens, 100);
  assert.equal(persistedAnalysis.reservedTokens, 0);
});

test("B11 appearance scan job cancel route aborts in-flight scan, prevents later chapters, and preserves cancelled status (#576)", async (t) => {
  process.env.BOOK_ANALYSIS_APPEARANCE_CHAPTER_CONCURRENCY = "1";
  t.after(() => {
    process.env.BOOK_ANALYSIS_APPEARANCE_CHAPTER_CONCURRENCY = "6";
  });

  const { analysis, version } = await createAnalysisFixture({
    status: "succeeded",
    budgetTokens: 20_000,
    usedTokens: 0,
  });
  const character = await prisma.bookAnalysisCharacter.create({
    data: {
      analysisId: analysis.id,
      name: "沈清",
      role: "主角",
      status: "generated",
      generationDepth: "standard",
      selectedDimensionsJson: JSON.stringify(["appearance"]),
      sortOrder: 0,
    },
  });

  const chapter1Started = createDeferred();
  const chapter1Gate = createDeferred();
  const scannedChapters = [];
  let capturedSignal = null;

  const customAppearanceService = new BookAnalysisCharacterAppearanceService(
    { getOrBuildSourceNotes: async () => ({ notes: [], segmentCount: 1, cacheHit: true }) },
    {
      ensureChaptersForVersion: async () => ({
        documentVersionId: version.id,
        splitter: "rule",
        chapters: [
          { chapterIndex: 0, title: "第一章", startOffset: 0, endOffset: 80, charCount: 80 },
          { chapterIndex: 1, title: "第二章", startOffset: 80, endOffset: 160, charCount: 80 },
        ],
      }),
    },
    async ({ promptInput, options }) => {
      scannedChapters.push(promptInput.chapter?.chapterIndex ?? -1);
      capturedSignal = options.signal;
      chapter1Started.resolve();
      await chapter1Gate.promise;
      return {
        output: {
          appearance: { outfit: "不应写入" },
          evidence: [],
          summaryCaption: "不应写入",
          contextSceneRefs: [],
          candidateTerms: [],
        },
        meta: { tokenUsage: { promptTokens: 50, completionTokens: 30, totalTokens: 80 } },
      };
    },
  );

  // Route delegates to singleton `bookAnalysisCharacterAppearanceService`; stub its methods to forward to our isolated test instance.
  const enqueueMock = t.mock.method(
    bookAnalysisCharacterAppearanceService,
    "enqueueAppearanceScan",
    (...args) => customAppearanceService.enqueueAppearanceScan(...args),
  );
  const getMock = t.mock.method(
    bookAnalysisCharacterAppearanceService,
    "getAppearanceScanJob",
    (...args) => customAppearanceService.getAppearanceScanJob(...args),
  );
  const cancelMock = t.mock.method(
    bookAnalysisCharacterAppearanceService,
    "cancelAppearanceScanJob",
    (...args) => customAppearanceService.cancelAppearanceScanJob(...args),
  );

  try {
    await withServer(createExpressApp(), async (baseUrl) => {
      const enqueueRes = await fetch(
        `${baseUrl}/api/book-analysis/${analysis.id}/characters/${character.id}/appearance/scan`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ targetPercent: 100 }),
        },
      );
      assert.equal(enqueueRes.status, 202);
      const enqueueBody = await enqueueRes.json();
      const jobId = enqueueBody.data.jobId;

      await chapter1Started.promise;
      assert.equal(capturedSignal?.aborted, false);

      const cancelRes = await fetch(
        `${baseUrl}/api/book-analysis/${analysis.id}/characters/${character.id}/appearance/scan-jobs/${jobId}/cancel`,
        { method: "POST" },
      );
      assert.equal(cancelRes.status, 200);
      const cancelBody = await cancelRes.json();
      assert.equal(cancelBody.data.status, "cancelled");
      assert.equal(capturedSignal?.aborted, true);

      chapter1Gate.resolve();
      await new Promise((resolve) => setTimeout(resolve, 60));

      const statusRes = await fetch(
        `${baseUrl}/api/book-analysis/${analysis.id}/characters/${character.id}/appearance/scan-jobs/${jobId}`,
      );
      assert.equal(statusRes.status, 200);
      const statusBody = await statusRes.json();
      assert.equal(statusBody.data.status, "cancelled");
    });

    // Second chapter must never be dispatched, and no snapshot should have been persisted after cancellation.
    assert.deepEqual(scannedChapters, [0]);
    const snapshots = await prisma.bookAnalysisCharacterAppearanceSnapshot.findMany({
      where: { characterId: character.id },
    });
    assert.equal(snapshots.length, 0);

    // Archiving analysis also cancels active appearance scan jobs.
    const command = new BookAnalysisCommandService(new BookAnalysisQueryService());
    const cancelAllSpy = t.mock.method(bookAnalysisCharacterAppearanceService, "cancelJobsForAnalysis", () => {});
    try {
      await command.updateAnalysisStatus(analysis.id, "archived");
      assert.equal(cancelAllSpy.mock.callCount(), 1);
    } finally {
      cancelAllSpy.mock.restore();
    }
  } finally {
    enqueueMock.mock.restore();
    getMock.mock.restore();
    cancelMock.mock.restore();
  }
});

test("B12 old analyses retain live reservations and late settlement cannot release a successor", async () => {
  const old = new Date(Date.now() - 3_600_000);
  const { analysis } = await createAnalysisFixture({ status: "succeeded", budgetTokens: 1000 });
  const where = { id: analysis.id };
  const guard = new BookAnalysisBudgetGuard(analysis.id);
  await prisma.bookAnalysis.update({ where, data: { updatedAt: old } });
  const a = await guard.reserve(600);
  await assert.rejects(guard.reserve(600), BookAnalysisBudgetExceededError);
  await prisma.bookAnalysis.update({ where, data: { status: "running", attemptCount: 1, lastRunAt: old, heartbeatAt: old } });
  await new BookAnalysisWatchdogService(() => {}).recoverTimedOutAnalyses();
  const b = await guard.reserve(600);
  await a.settle({ promptTokens: 30, completionTokens: 20, totalTokens: 50 });
  const state = await prisma.bookAnalysis.findUniqueOrThrow({ where });
  assert.equal(state.usedTokens, 50);
  assert.equal(state.reservedTokens, 600);
  await b.release();
  assert.equal(await prisma.bookAnalysisReservation.count({ where: { analysisId: analysis.id } }), 0);
});

test("B13 scoped cancellation and tracked provider failures settle known usage once", async () => {
  const { withExecutionSignal } = require("../dist/platform/runtime/execution");
  const { analysis } = await createAnalysisFixture({ budgetTokens: 1000 });
  const guard = new BookAnalysisBudgetGuard(analysis.id);
  const controller = new AbortController();
  const tokenUsage = { promptTokens: 30, completionTokens: 20, totalTokens: 50 };
  const llm = attachLLMUsageTracking({
    invoke: async () => { throw Object.assign(new Error("provider"), { tokenUsage }); },
    stream: async () => ({ async *[Symbol.asyncIterator]() {
      yield { content: "partial", usage_metadata: { input_tokens: 90, output_tokens: 40, total_tokens: 130 } };
      controller.abort(new Error("cancelled"));
      throw controller.signal.reason;
    } }),
    batch: async () => [],
  }, { provider: "openai", model: "fixture", requestProtocol: "openai-compatible" });
  await assert.rejects(guard.runWithReservation({ estimatedTokens: 200 }, () => llm.invoke("hi")), /provider/);
  await assert.rejects(withExecutionSignal(controller.signal, () => guard.runWithReservation({
    estimatedTokens: 200, signal: controller.signal,
  }, async () => {
    for await (const chunk of await llm.stream("hi")) assert.equal(chunk.content, "partial");
  })), /cancelled/);
  const row = await prisma.bookAnalysis.findUniqueOrThrow({ where: { id: analysis.id } });
  assert.equal(row.usedTokens, 180);
  assert.equal(row.reservedTokens, 0);
});

test("B14 failed settlement rejects the successful result without repeating the paid call", async () => {
  const { analysis } = await createAnalysisFixture({ budgetTokens: 1000 });
  const guard = new BookAnalysisBudgetGuard(analysis.id);
  let calls = 0;
  await prisma.$executeRawUnsafe(`CREATE TRIGGER reject_fixture_charge BEFORE UPDATE OF usedTokens ON BookAnalysis
    WHEN NEW.usedTokens = 77 BEGIN SELECT RAISE(ABORT, 'fixture charge failure'); END`);
  await assert.rejects(guard.runWithReservation({ estimatedTokens: 200 }, async (scope) => {
    calls += 1;
    scope.reportUsage({ promptTokens: 57, completionTokens: 20, totalTokens: 77 });
    return "success";
  }), /fixture charge failure/);
  assert.equal(calls, 1);
  assert.equal((await prisma.bookAnalysis.findUniqueOrThrow({ where: { id: analysis.id } })).reservedTokens, 200);
});
