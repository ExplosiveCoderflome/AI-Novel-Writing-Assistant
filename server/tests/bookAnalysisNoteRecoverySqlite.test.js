const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { initializeTemporarySqliteDatabase } = require("./testInfrastructure/tempSqliteDatabase.cjs");

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "book-analysis-note-recovery-sqlite-"));
process.env.AI_NOVEL_RUNTIME = "desktop";
process.env.DATABASE_URL = initializeTemporarySqliteDatabase(tempDir, "fixture.db", { autoCleanup: true });
process.env.BOOK_ANALYSIS_NOTES_CONCURRENCY = "1";

const { prisma } = require("../dist/db/prisma.js");
const promptRunner = require("../dist/prompting/core/promptRunner.js");
const { attachLLMUsageTracking } = require("../dist/llm/usageTracking.js");
const { StructuredOutputError } = require("../dist/llm/structuredOutput.js");
const { AppError } = require("../dist/middleware/errorHandler.js");
const {
  BookAnalysisBudgetExceededError,
  BookAnalysisBudgetGuard,
} = require("../dist/services/bookAnalysis/caching/bookAnalysis.budget.js");
const { BookAnalysisSourceCacheService } = require("../dist/services/bookAnalysis/caching/bookAnalysis.cache.js");
const { AnalysisCancelledError } = require("../dist/services/bookAnalysis/generation/lifecycle.js");
const { extractBookAnalysisErrorTokenUsage } = require("../dist/services/bookAnalysis/shared/bookAnalysis.invocation.js");

test.after(() => prisma.$disconnect());

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeUsage(totalTokens, promptTokens = Math.floor(totalTokens * 0.7)) {
  const completionTokens = Math.max(0, totalTokens - promptTokens);
  return { promptTokens, completionTokens, totalTokens };
}

function makeTruncatedError(tokenUsage) {
  return new StructuredOutputError({
    category: "output_budget_exhausted",
    message: "output_budget_exhausted",
    diagnostics: { tokenUsage },
  });
}

const CHINESE_NUMERALS = ["一", "二", "三", "四", "五"];

function buildLongContent(segmentCount = 1) {
  const sections = [];
  for (let i = 1; i <= segmentCount; i += 1) {
    const marker = String.fromCharCode(0x4e00 + i);
    const chapterNum = CHINESE_NUMERALS[i - 1] ?? String(i);
    sections.push(`第${chapterNum}章 风起${marker}\n${marker.repeat(2600)}\n${marker.repeat(2600)}`);
  }
  return sections.join("\n\n");
}

async function createFixture({ budgetTokens = 5000, segmentCount = 1 } = {}) {
  const content = buildLongContent(segmentCount);
  const document = await prisma.knowledgeDocument.create({
    data: { title: "拆书截断恢复用例", fileName: "recovery.txt" },
  });
  const version = await prisma.knowledgeDocumentVersion.create({
    data: {
      documentId: document.id,
      versionNumber: 1,
      content,
      contentHash: createHash("sha256").update(content).digest("hex"),
      charCount: content.length,
    },
  });
  const analysis = await prisma.bookAnalysis.create({
    data: {
      documentId: document.id,
      documentVersionId: version.id,
      title: document.title,
      status: "running",
      budgetTokens,
      usedTokens: 0,
      reservedTokens: 0,
    },
  });
  return {
    analysis,
    version,
    content,
    input: {
      analysisId: analysis.id,
      documentVersionId: version.id,
      content,
      provider: "deepseek",
      model: "deepseek-chat",
    },
  };
}

function successOutput(summary, extra = {}) {
  return {
    summary,
    plotPoints: [],
    timelineEvents: [],
    characters: [],
    worldbuilding: [],
    themes: [],
    styleTechniques: [],
    marketHighlights: [],
    readerSignals: [],
    weaknessSignals: [],
    properNouns: [],
    openingHooks: [],
    endingStates: [],
    foreshadowingPlanted: [],
    foreshadowingResolved: [],
    evidence: [],
    ...extra,
  };
}

async function invokeTrackedFakeUsage(totalTokens) {
  const usage = makeUsage(totalTokens);
  const fakeLlm = attachLLMUsageTracking({
    invoke: async () => ({
      content: "ok",
      usage_metadata: {
        input_tokens: usage.promptTokens,
        output_tokens: usage.completionTokens,
        total_tokens: usage.totalTokens,
      },
    }),
    stream: async () => ({ async *[Symbol.asyncIterator]() {} }),
    batch: async () => [],
  }, {
    provider: "deepseek",
    model: "deepseek-chat",
    requestProtocol: "openai-compatible",
  });
  await fakeLlm.invoke("tracked");
  return usage;
}

test("B2: concurrent cancellation sharing one AbortSignal.reason never double-bills an adjacent zero-usage worker", { timeout: 10_000 }, async (t) => {
  process.env.BOOK_ANALYSIS_NOTES_CONCURRENCY = "2";
  t.after(() => { process.env.BOOK_ANALYSIS_NOTES_CONCURRENCY = "1"; });

  const { analysis, input } = await createFixture({ budgetTokens: 10_000, segmentCount: 2 });
  const controller = new AbortController();
  const sharedAbort = new AnalysisCancelledError();
  const worker1FinishedHalf1 = createDeferred();
  const worker2Started = createDeferred();
  const callsByLabel = new Map();
  let worker1Label = null;

  t.mock.method(promptRunner, "runStructuredPrompt", async ({ promptInput }) => {
    const label = promptInput.segmentLabel;
    if (worker1Label === null) {
      worker1Label = label;
    }
    const count = (callsByLabel.get(label) ?? 0) + 1;
    callsByLabel.set(label, count);

    if (label === worker1Label) {
      if (count === 1) {
        throw makeTruncatedError(makeUsage(100));
      }
      if (count === 2) {
        // Wait for worker 2 to enter its call before aborting so both workers share the exact abort reason.
        await worker2Started.promise;
        controller.abort(sharedAbort);
        worker1FinishedHalf1.resolve();
        return { output: successOutput("左半完成"), meta: { tokenUsage: makeUsage(400) } };
      }
    }

    worker2Started.resolve();
    await worker1FinishedHalf1.promise;
    throw controller.signal.reason;
  });

  await assert.rejects(
    new BookAnalysisSourceCacheService().getOrBuildSourceNotes({
      ...input,
      signal: controller.signal,
    }),
    (error) => error === sharedAbort,
  );

  assert.equal(extractBookAnalysisErrorTokenUsage(sharedAbort), null);
  const persisted = await prisma.bookAnalysis.findUniqueOrThrow({ where: { id: analysis.id } });
  assert.equal(persisted.usedTokens, 500);
  assert.equal(persisted.reservedTokens, 0);
  const cachedCount = await prisma.bookAnalysisSourceCache.count({
    where: { documentVersionId: analysis.documentVersionId },
  });
  assert.equal(cachedCount, 0);
});

test("NB5: real InvocationUsageObserver with reportUsage and reportFailureUsage does not double-count tokens", async (t) => {
  // (a) Recovery success path: 120 (truncated) + 200 (half 1) + 180 (half 2) = 500.
  const successFixture = await createFixture({ budgetTokens: 5000, segmentCount: 1 });
  let successCalls = 0;
  t.mock.method(promptRunner, "runStructuredPrompt", async () => {
    successCalls += 1;
    if (successCalls === 1) {
      const usage = await invokeTrackedFakeUsage(120);
      throw makeTruncatedError(usage);
    }
    const usage = await invokeTrackedFakeUsage(successCalls === 2 ? 200 : 180);
    return { output: successOutput(`成功-${successCalls}`), meta: { tokenUsage: usage } };
  });

  await new BookAnalysisSourceCacheService().getOrBuildSourceNotes(successFixture.input);
  const afterSuccess = await prisma.bookAnalysis.findUniqueOrThrow({ where: { id: successFixture.analysis.id } });
  assert.equal(afterSuccess.usedTokens, 500);
  assert.equal(afterSuccess.reservedTokens, 0);

  // (b) Late failure path: 120 (truncated) + 200 (half 1) + 50 (half 2 auth error) = 370.
  const failFixture = await createFixture({ budgetTokens: 5000, segmentCount: 1 });
  let failCalls = 0;
  t.mock.method(promptRunner, "runStructuredPrompt", async () => {
    failCalls += 1;
    if (failCalls === 1) {
      const usage = await invokeTrackedFakeUsage(120);
      throw makeTruncatedError(usage);
    }
    if (failCalls === 2) {
      const usage = await invokeTrackedFakeUsage(200);
      return { output: successOutput("左半"), meta: { tokenUsage: usage } };
    }
    const usage = await invokeTrackedFakeUsage(50);
    throw Object.assign(new Error("401 unauthorized"), { status: 401, tokenUsage: usage });
  });

  await assert.rejects(
    new BookAnalysisSourceCacheService().getOrBuildSourceNotes(failFixture.input),
    /401 unauthorized/,
  );
  const afterFail = await prisma.bookAnalysis.findUniqueOrThrow({ where: { id: failFixture.analysis.id } });
  assert.equal(afterFail.usedTokens, 370);
  assert.equal(afterFail.reservedTokens, 0);
  const failCacheCount = await prisma.bookAnalysisSourceCache.count({
    where: { documentVersionId: failFixture.analysis.documentVersionId },
  });
  assert.equal(failCacheCount, 0);
});

test("NB5: null summary from a split half throws 502, skips cache write, and settles all spent tokens", async (t) => {
  const { analysis, input } = await createFixture({ budgetTokens: 5000, segmentCount: 1 });
  let calls = 0;
  t.mock.method(promptRunner, "runStructuredPrompt", async () => {
    calls += 1;
    if (calls === 1) {
      throw makeTruncatedError(makeUsage(100));
    }
    if (calls === 2) {
      return { output: successOutput("左半"), meta: { tokenUsage: makeUsage(150) } };
    }
    return { output: successOutput("   "), meta: { tokenUsage: makeUsage(80) } };
  });

  await assert.rejects(
    new BookAnalysisSourceCacheService().getOrBuildSourceNotes(input),
    (error) => error instanceof AppError && error.statusCode === 502,
  );

  const persisted = await prisma.bookAnalysis.findUniqueOrThrow({ where: { id: analysis.id } });
  assert.equal(persisted.usedTokens, 330);
  assert.equal(persisted.reservedTokens, 0);
  const cachedCount = await prisma.bookAnalysisSourceCache.count({
    where: { documentVersionId: analysis.documentVersionId },
  });
  assert.equal(cachedCount, 0);
});

test("NB5: split recovery persists merged note to SQLite and subsequent lookup hits cache", async (t) => {
  const { analysis, input } = await createFixture({ budgetTokens: 5000, segmentCount: 1 });
  let calls = 0;
  t.mock.method(promptRunner, "runStructuredPrompt", async () => {
    calls += 1;
    if (calls === 1) {
      throw makeTruncatedError(makeUsage(100));
    }
    if (calls === 2) {
      return {
        output: successOutput("左摘要", {
          plotPoints: ["L1", "L2", "L3", "L4", "L5"],
          endingStates: ["LS1", "LS2", "LS3", "LS4"],
          evidence: [
            { label: "证", excerpt: "LE1" },
            { label: "证", excerpt: "LE2" },
            { label: "证", excerpt: "LE3" },
          ],
          tensionScore: 2,
        }),
        meta: { tokenUsage: makeUsage(160) },
      };
    }
    return {
      output: successOutput("右摘要", {
        plotPoints: ["R1", "R2", "R3", "R4", "R5"],
        endingStates: ["RS1", "RS2", "RS3", "RS4"],
        evidence: [
          { label: "证", excerpt: "RE1" },
          { label: "证", excerpt: "RE2" },
          { label: "证", excerpt: "RE3" },
        ],
        tensionScore: 5,
      }),
      meta: { tokenUsage: makeUsage(140) },
    };
  });

  const service = new BookAnalysisSourceCacheService();
  const first = await service.getOrBuildSourceNotes(input);
  assert.equal(first.cacheHit, false);
  assert.equal(calls, 3);
  assert.deepEqual(first.notes[0].plotPoints, ["L1", "L2", "L3", "R1", "R2"]);
  assert.deepEqual(first.notes[0].endingStates, ["RS1", "RS2", "RS3", "RS4"]);
  assert.deepEqual(first.notes[0].evidence.map((item) => item.excerpt), ["LE1", "LE2", "RE1"]);
  assert.equal(first.notes[0].tensionScore, 5);

  const afterFirst = await prisma.bookAnalysis.findUniqueOrThrow({ where: { id: analysis.id } });
  assert.equal(afterFirst.usedTokens, 400);
  assert.equal(afterFirst.reservedTokens, 0);

  const second = await service.getOrBuildSourceNotes(input);
  assert.equal(second.cacheHit, true);
  assert.equal(calls, 3);
  assert.deepEqual(second.notes, first.notes);

  const afterSecond = await prisma.bookAnalysis.findUniqueOrThrow({ where: { id: analysis.id } });
  assert.equal(afterSecond.usedTokens, 400);
  assert.equal(afterSecond.reservedTokens, 0);
});

test("NB6: concurrent sibling perceives intermediate recovery usage via expanded DB reservation without double-billing", { timeout: 10_000 }, async (t) => {
  process.env.BOOK_ANALYSIS_NOTES_CONCURRENCY = "2";
  t.after(() => { process.env.BOOK_ANALYSIS_NOTES_CONCURRENCY = "1"; });

  // For ~5200-char input, initial reservation is ~2345 tokens (< budget 5000, leaving ~2655).
  // After truncation (1200) + half 1 (1500) = 2700 (> initial reservation), reservedTokens expands to 2700,
  // leaving only 2300 so a sibling requesting 2500 is blocked before Worker 1 settles.
  const { analysis, input } = await createFixture({ budgetTokens: 5000, segmentCount: 1 });
  const half1Synced = createDeferred();
  const releaseHalf2 = createDeferred();
  let calls = 0;

  t.mock.method(promptRunner, "runStructuredPrompt", async () => {
    calls += 1;
    if (calls === 1) {
      throw makeTruncatedError(makeUsage(1200));
    }
    if (calls === 2) {
      return { output: successOutput("左半"), meta: { tokenUsage: makeUsage(1500) } };
    }
    half1Synced.resolve();
    await releaseHalf2.promise;
    return { output: successOutput("右半"), meta: { tokenUsage: makeUsage(400) } };
  });

  const runPromise = new BookAnalysisSourceCacheService().getOrBuildSourceNotes(input);
  await half1Synced.promise;

  const mid = await prisma.bookAnalysis.findUniqueOrThrow({ where: { id: analysis.id } });
  assert.equal(mid.reservedTokens, 2700);

  const siblingGuard = new BookAnalysisBudgetGuard(analysis.id);
  await assert.rejects(
    siblingGuard.reserve(2500, { allowLastSlotWhenIdle: false }),
    BookAnalysisBudgetExceededError,
  );

  releaseHalf2.resolve();
  await runPromise;

  const final = await prisma.bookAnalysis.findUniqueOrThrow({ where: { id: analysis.id } });
  assert.equal(final.usedTokens, 3100);
  assert.equal(final.reservedTokens, 0);
});
