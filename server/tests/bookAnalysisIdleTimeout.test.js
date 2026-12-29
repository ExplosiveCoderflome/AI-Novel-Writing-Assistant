require("./fixtures/compatibilitySettings.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { z } = require("zod");

const bookAnalysisConfig = require("../dist/services/bookAnalysis/shared/bookAnalysis.config.js");
const {
  buildBookAnalysisPromptOptions,
  BOOK_ANALYSIS_STAGES,
  BOOK_ANALYSIS_ENTRYPOINTS,
} = require("../dist/services/bookAnalysis/shared/bookAnalysis.invocation.js");
const promptRunner = require("../dist/prompting/core/promptRunner.js");
const { bookAnalysisSectionPrompt } = require("../dist/prompting/prompts/bookAnalysis/bookAnalysis.prompts.js");
const factory = require("../dist/llm/factory.js");
const { invokeStructuredLlmDetailed } = require("../dist/llm/structuredInvoke.js");
const structuredFallbackSettings = require("../dist/llm/structuredFallbackSettings.js");
const { resolveStructuredOutputProfile } = require("../dist/llm/structuredOutput.js");

const { DocumentChapterService } = require("../dist/services/knowledge/DocumentChapterService.js");
const { BookAnalysisBudgetGuard } = require("../dist/services/bookAnalysis/caching/bookAnalysis.budget.js");

const IDLE_ENV_KEYS = [
  "BOOK_ANALYSIS_SECTION_IDLE_TIMEOUT_MS",
  "BOOK_ANALYSIS_NOTES_IDLE_TIMEOUT_MS",
  "BOOK_ANALYSIS_HELPER_IDLE_TIMEOUT_MS",
  "BOOK_ANALYSIS_STREAM_IDLE_TIMEOUT_MS",
  "LLM_STREAM_IDLE_TIMEOUT_MS",
  "BOOK_ANALYSIS_SECTION_TIMEOUT_MS",
  "BOOK_ANALYSIS_NOTES_TIMEOUT_MS",
  "BOOK_ANALYSIS_HELPER_TIMEOUT_MS",
  "DOCUMENT_CHAPTER_SPLIT_TIMEOUT_MS",
];

function withEnv(values, run) {
  const originals = new Map(IDLE_ENV_KEYS.map((key) => [key, process.env[key]]));
  const restore = () => {
    for (const [key, value] of originals) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
  for (const key of IDLE_ENV_KEYS) delete process.env[key];
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined) process.env[key] = value;
  }
  try {
    return run();
  } finally {
    restore();
  }
}

async function flushAsync(times = 60) {
  for (let index = 0; index < times; index += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

const schema = z.object({ value: z.string() });

function mockStructuredInvoke(t, handler) {
  const originalResolve = factory.resolveLLMClientOptions;
  const originalCreate = factory.createLLMFromResolvedOptions;
  const originalFallback = structuredFallbackSettings.getStructuredFallbackSettings;
  t.after(() => {
    factory.resolveLLMClientOptions = originalResolve;
    factory.createLLMFromResolvedOptions = originalCreate;
    structuredFallbackSettings.getStructuredFallbackSettings = originalFallback;
  });
  factory.resolveLLMClientOptions = async (provider, options = {}) => {
    const resolvedProvider = provider ?? "deepseek";
    const resolvedModel = options.model ?? "deepseek-chat";
    const baseURL = options.baseURL ?? "https://api.deepseek.com/v1";
    const requestProtocol = options.requestProtocol ?? "openai_compatible";
    return {
      provider: resolvedProvider,
      providerName: resolvedProvider,
      model: resolvedModel,
      baseURL,
      temperature: options.temperature ?? 0.3,
      apiKey: "test-key",
      authMode: "bearer",
      concurrencyLimit: 0,
      requestIntervalMs: 0,
      maxTokens: options.maxTokens,
      reasoningEnabled: false,
      reasoningForcedOff: true,
      modelKwargs: undefined,
      includeRawResponse: false,
      executionMode: options.executionMode ?? "plain",
      requestProtocol,
      structuredStrategy: options.structuredStrategy ?? null,
      structuredProfile: options.executionMode === "structured"
        ? resolveStructuredOutputProfile({
          provider: resolvedProvider,
          model: resolvedModel,
          baseURL,
          requestProtocol,
          executionMode: "structured",
        })
        : null,
      taskType: options.taskType,
      promptMeta: options.promptMeta,
    };
  };
  factory.createLLMFromResolvedOptions = () => ({
    stream: async (...args) => handler(...args),
  });
  structuredFallbackSettings.getStructuredFallbackSettings = async () => ({
    enabled: false,
    provider: "deepseek",
    model: "deepseek-chat",
    temperature: 0.2,
    maxTokens: null,
    retryCount: 0,
  });
}

test("idle timeouts default to 180s, honor the dedicated -> stream -> LLM env chain, and keep readInt blank fallback clamping", () => {
  withEnv({}, () => {
    assert.equal(bookAnalysisConfig.getBookAnalysisSectionIdleTimeoutMs(), 180_000);
    assert.equal(bookAnalysisConfig.getBookAnalysisNotesIdleTimeoutMs(), 180_000);
    assert.equal(bookAnalysisConfig.getBookAnalysisHelperIdleTimeoutMs(), 180_000);
  });

  withEnv({
    BOOK_ANALYSIS_SECTION_IDLE_TIMEOUT_MS: "200000",
    BOOK_ANALYSIS_NOTES_IDLE_TIMEOUT_MS: "190000",
    BOOK_ANALYSIS_HELPER_IDLE_TIMEOUT_MS: "185000",
    BOOK_ANALYSIS_STREAM_IDLE_TIMEOUT_MS: "160000",
    LLM_STREAM_IDLE_TIMEOUT_MS: "150000",
  }, () => {
    assert.equal(bookAnalysisConfig.getBookAnalysisSectionIdleTimeoutMs(), 200_000);
    assert.equal(bookAnalysisConfig.getBookAnalysisNotesIdleTimeoutMs(), 190_000);
    assert.equal(bookAnalysisConfig.getBookAnalysisHelperIdleTimeoutMs(), 185_000);
  });

  withEnv({
    BOOK_ANALYSIS_STREAM_IDLE_TIMEOUT_MS: "160000",
    LLM_STREAM_IDLE_TIMEOUT_MS: "150000",
  }, () => {
    assert.equal(bookAnalysisConfig.getBookAnalysisSectionIdleTimeoutMs(), 160_000);
    assert.equal(bookAnalysisConfig.getBookAnalysisNotesIdleTimeoutMs(), 160_000);
    assert.equal(bookAnalysisConfig.getBookAnalysisHelperIdleTimeoutMs(), 160_000);
  });

  withEnv({ LLM_STREAM_IDLE_TIMEOUT_MS: "150000" }, () => {
    assert.equal(bookAnalysisConfig.getBookAnalysisSectionIdleTimeoutMs(), 150_000);
    assert.equal(bookAnalysisConfig.getBookAnalysisNotesIdleTimeoutMs(), 150_000);
    assert.equal(bookAnalysisConfig.getBookAnalysisHelperIdleTimeoutMs(), 150_000);
  });

  for (const blank of ["", "   ", "NaN", "not-a-number"]) {
    withEnv({
      BOOK_ANALYSIS_SECTION_IDLE_TIMEOUT_MS: blank,
      BOOK_ANALYSIS_NOTES_IDLE_TIMEOUT_MS: blank,
      BOOK_ANALYSIS_HELPER_IDLE_TIMEOUT_MS: blank,
    }, () => {
      assert.equal(bookAnalysisConfig.getBookAnalysisSectionIdleTimeoutMs(), 180_000, `section fallback for ${JSON.stringify(blank)}`);
      assert.equal(bookAnalysisConfig.getBookAnalysisNotesIdleTimeoutMs(), 180_000, `notes fallback for ${JSON.stringify(blank)}`);
      assert.equal(bookAnalysisConfig.getBookAnalysisHelperIdleTimeoutMs(), 180_000, `helper fallback for ${JSON.stringify(blank)}`);
    });
  }

  withEnv({
    BOOK_ANALYSIS_SECTION_IDLE_TIMEOUT_MS: "NaN",
    BOOK_ANALYSIS_STREAM_IDLE_TIMEOUT_MS: "   ",
    LLM_STREAM_IDLE_TIMEOUT_MS: "150000",
  }, () => {
    assert.equal(bookAnalysisConfig.getBookAnalysisSectionIdleTimeoutMs(), 150_000);
  });

  // Upstream #684 readInt contract: blank/non-numeric fall back; explicit zero/negative clamp to the floor.
  for (const raw of ["1000", "0", "-5", "29999"]) {
    withEnv({ BOOK_ANALYSIS_SECTION_IDLE_TIMEOUT_MS: raw }, () => {
      assert.equal(bookAnalysisConfig.getBookAnalysisSectionIdleTimeoutMs(), 30_000, `"${raw}" clamps to 30s floor`);
    });
  }
  withEnv({ BOOK_ANALYSIS_SECTION_IDLE_TIMEOUT_MS: "999999999" }, () => {
    assert.equal(bookAnalysisConfig.getBookAnalysisSectionIdleTimeoutMs(), 1_800_000);
  });
  withEnv({ BOOK_ANALYSIS_SECTION_IDLE_TIMEOUT_MS: " 45000.9 " }, () => {
    assert.equal(bookAnalysisConfig.getBookAnalysisSectionIdleTimeoutMs(), 45_000);
  });
});

test("buildBookAnalysisPromptOptions passes idleTimeoutMs and never lets it exceed the total timeout", () => {
  withEnv({}, () => {
    const section = buildBookAnalysisPromptOptions({
      provider: "deepseek",
      model: "deepseek-chat",
      timeoutKind: "section",
      stage: BOOK_ANALYSIS_STAGES.section,
      entrypoint: BOOK_ANALYSIS_ENTRYPOINTS.sectionGenerate,
    });
    assert.equal(section.timeoutMs, 300_000);
    assert.equal(section.idleTimeoutMs, 180_000);

    const notes = buildBookAnalysisPromptOptions({
      provider: "deepseek",
      model: "deepseek-chat",
      timeoutKind: "notes",
      stage: BOOK_ANALYSIS_STAGES.notes,
      entrypoint: BOOK_ANALYSIS_ENTRYPOINTS.notesSegment,
    });
    assert.equal(notes.timeoutMs, 240_000);
    assert.equal(notes.idleTimeoutMs, 180_000);

    const helper = buildBookAnalysisPromptOptions({
      provider: "deepseek",
      model: "deepseek-chat",
      timeoutKind: "helper",
      stage: BOOK_ANALYSIS_STAGES.helperChapterMicro,
      entrypoint: BOOK_ANALYSIS_ENTRYPOINTS.chapterMicro,
    });
    assert.equal(helper.timeoutMs, 240_000);
    assert.equal(helper.idleTimeoutMs, 180_000);
  });

  withEnv({ BOOK_ANALYSIS_HELPER_IDLE_TIMEOUT_MS: "150000" }, () => {
    const helper = buildBookAnalysisPromptOptions({
      provider: "deepseek",
      timeoutKind: "helper",
      stage: BOOK_ANALYSIS_STAGES.helperChapterMicro,
      entrypoint: BOOK_ANALYSIS_ENTRYPOINTS.chapterMicro,
    });
    assert.equal(helper.idleTimeoutMs, 150_000);
  });

  withEnv({ BOOK_ANALYSIS_SECTION_TIMEOUT_MS: "120000" }, () => {
    const clampedByTotal = buildBookAnalysisPromptOptions({
      provider: "deepseek",
      timeoutKind: "section",
      stage: BOOK_ANALYSIS_STAGES.section,
      entrypoint: BOOK_ANALYSIS_ENTRYPOINTS.sectionGenerate,
    });
    assert.equal(clampedByTotal.timeoutMs, 120_000);
    assert.equal(clampedByTotal.idleTimeoutMs, 120_000);
  });

  withEnv({
    BOOK_ANALYSIS_SECTION_IDLE_TIMEOUT_MS: "200000",
    BOOK_ANALYSIS_SECTION_TIMEOUT_MS: "120000",
  }, () => {
    const clampedByConfiguredTotal = buildBookAnalysisPromptOptions({
      provider: "deepseek",
      timeoutKind: "section",
      stage: BOOK_ANALYSIS_STAGES.section,
      entrypoint: BOOK_ANALYSIS_ENTRYPOINTS.sectionGenerate,
    });
    assert.equal(clampedByConfiguredTotal.idleTimeoutMs, 120_000);
  });

  withEnv({ BOOK_ANALYSIS_SECTION_IDLE_TIMEOUT_MS: "500000" }, () => {
    const clampedByExplicitTotal = buildBookAnalysisPromptOptions({
      provider: "deepseek",
      timeoutKind: "section",
      timeoutMs: 60_000,
      stage: BOOK_ANALYSIS_STAGES.section,
      entrypoint: BOOK_ANALYSIS_ENTRYPOINTS.sectionGenerate,
    });
    assert.equal(clampedByExplicitTotal.timeoutMs, 60_000);
    assert.equal(clampedByExplicitTotal.idleTimeoutMs, 60_000);
  });

  withEnv({}, () => {
    const withOverride = buildBookAnalysisPromptOptions({
      provider: "deepseek",
      timeoutKind: "section",
      timeoutMs: 90_000,
      stage: BOOK_ANALYSIS_STAGES.section,
      entrypoint: BOOK_ANALYSIS_ENTRYPOINTS.sectionGenerate,
    });
    assert.equal(withOverride.idleTimeoutMs, 90_000);

    const tinyOverride = buildBookAnalysisPromptOptions({
      provider: "deepseek",
      timeoutKind: "section",
      timeoutMs: 20_000,
      stage: BOOK_ANALYSIS_STAGES.section,
      entrypoint: BOOK_ANALYSIS_ENTRYPOINTS.sectionGenerate,
    });
    assert.equal(tinyOverride.idleTimeoutMs, 20_000);

    const routedWithoutProvider = buildBookAnalysisPromptOptions({
      timeoutKind: "helper",
      timeoutMs: 120_000,
      stage: BOOK_ANALYSIS_STAGES.helperChapterSplit,
      entrypoint: BOOK_ANALYSIS_ENTRYPOINTS.chapterSplit,
    });
    assert.equal(routedWithoutProvider.provider, undefined);
    assert.equal("provider" in routedWithoutProvider, false);
    assert.equal(routedWithoutProvider.timeoutMs, 120_000);
    assert.equal(routedWithoutProvider.idleTimeoutMs, 120_000);

    assert.equal(bookAnalysisConfig.resolveBookAnalysisIdleTimeoutMs("section", Number.NaN), 180_000);
    assert.equal(bookAnalysisConfig.resolveBookAnalysisIdleTimeoutMs("section", 0), 180_000);
    assert.equal(bookAnalysisConfig.resolveBookAnalysisIdleTimeoutMs("section", -100), 180_000);
    assert.equal(bookAnalysisConfig.resolveBookAnalysisIdleTimeoutMs("section", 45_000.9), 45_000);
  });

  withEnv({ BOOK_ANALYSIS_SECTION_IDLE_TIMEOUT_MS: "150000" }, () => {
    assert.equal(bookAnalysisConfig.resolveBookAnalysisIdleTimeoutMs("section", Number.NaN), 150_000);
    assert.equal(bookAnalysisConfig.resolveBookAnalysisIdleTimeoutMs("section", 0), 150_000);
    assert.equal(bookAnalysisConfig.resolveBookAnalysisIdleTimeoutMs("section", -100), 150_000);
    assert.equal(bookAnalysisConfig.resolveBookAnalysisIdleTimeoutMs("section", 45_000.9), 45_000);
  });
});

test("DocumentChapterService applies helper idle timeout only to book-analysis-scoped AI chapter split", async (t) => {
  const captured = [];
  t.mock.method(promptRunner, "runStructuredPrompt", async ({ options }) => {
    captured.push(options);
    return {
      output: { chapters: [] },
      meta: { tokenUsage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 } },
    };
  });
  t.mock.method(BookAnalysisBudgetGuard.prototype, "runWithReservation", async (_input, runner) => {
    return runner({ reportUsage: () => {} });
  });

  const service = new DocumentChapterService();
  const sampleContent = "一段用于验证 AI 切章超时选项的无标题正文。";

  await withEnv({}, async () => {
    await service.splitContentWithLlm(sampleContent, {
      documentVersionId: "ver-default",
      analysisId: "analysis-default",
    });
  });

  await withEnv({ DOCUMENT_CHAPTER_SPLIT_TIMEOUT_MS: "240000" }, async () => {
    await service.splitContentWithLlm(sampleContent, {
      documentVersionId: "ver-240s",
      analysisId: "analysis-240s",
    });
  });

  await withEnv({
    DOCUMENT_CHAPTER_SPLIT_TIMEOUT_MS: "240000",
    BOOK_ANALYSIS_HELPER_IDLE_TIMEOUT_MS: "150000",
  }, async () => {
    await service.splitContentWithLlm(sampleContent, {
      documentVersionId: "ver-helper-env",
      analysisId: "analysis-helper-env",
    });
  });

  await withEnv({
    DOCUMENT_CHAPTER_SPLIT_TIMEOUT_MS: "240000",
    BOOK_ANALYSIS_STREAM_IDLE_TIMEOUT_MS: "160000",
  }, async () => {
    await service.splitContentWithLlm(sampleContent, {
      documentVersionId: "ver-stream-env",
      analysisId: "analysis-stream-env",
    });
  });

  await withEnv({
    BOOK_ANALYSIS_HELPER_IDLE_TIMEOUT_MS: "150000",
    BOOK_ANALYSIS_STREAM_IDLE_TIMEOUT_MS: "160000",
  }, async () => {
    await service.splitContentWithLlm(sampleContent, {
      documentVersionId: "ver-standalone",
    });
  });

  assert.equal(captured.length, 5);

  assert.equal(captured[0].timeoutMs, 120_000);
  assert.equal(captured[0].idleTimeoutMs, 120_000);
  assert.equal(captured[0].provider, undefined);
  assert.equal(captured[0].stage, BOOK_ANALYSIS_STAGES.helperChapterSplit);
  assert.equal(captured[0].entrypoint, BOOK_ANALYSIS_ENTRYPOINTS.chapterSplit);

  assert.equal(captured[1].timeoutMs, 240_000);
  assert.equal(captured[1].idleTimeoutMs, 180_000);

  assert.equal(captured[2].timeoutMs, 240_000);
  assert.equal(captured[2].idleTimeoutMs, 150_000);

  assert.equal(captured[3].timeoutMs, 240_000);
  assert.equal(captured[3].idleTimeoutMs, 160_000);

  assert.equal(captured[4].idleTimeoutMs, undefined);
  assert.equal(captured[4].stage, "knowledge.chapter_split");
});

test("book analysis structured call chain survives past the legacy 90s idle default and fails on the 180s idle timeout", async (t) => {
  mockStructuredInvoke(t, () => ({
    [Symbol.asyncIterator]() {
      return { next: () => new Promise(() => {}) };
    },
  }));
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => t.mock.timers.reset());

  const options = {
    ...buildBookAnalysisPromptOptions({
      provider: "deepseek",
      model: "deepseek-chat",
      timeoutKind: "section",
      stage: BOOK_ANALYSIS_STAGES.section,
      entrypoint: BOOK_ANALYSIS_ENTRYPOINTS.sectionGenerate,
    }),
    structuredTransportRetryCount: 0,
  };
  assert.equal(options.timeoutMs, 300_000);
  assert.equal(options.idleTimeoutMs, 180_000);

  let outcome = null;
  const running = promptRunner.runStructuredPrompt({
    asset: bookAnalysisSectionPrompt,
    promptInput: {
      sectionKey: "overview",
      sectionTitle: "总览",
      promptFocus: "梳理全书定位与卖点",
      notesText: "示例笔记：主角在第一章获得关键线索。",
    },
    options,
  }).then(
    (value) => { outcome = { ok: true, value }; },
    (error) => { outcome = { ok: false, error }; },
  );

  await flushAsync();
  t.mock.timers.tick(90_000);
  await flushAsync();
  assert.equal(outcome, null, "stream without chunks must not be killed at the legacy 90s default");

  t.mock.timers.tick(90_000);
  await flushAsync(120);
  await running;
  assert.ok(outcome && outcome.ok === false, "stream without chunks must fail once 180s elapse");
  assert.equal(outcome.error.category, "transport_error");
  assert.equal(outcome.error.diagnostics.response.failureReason, "timeout");
  assert.match(outcome.error.message, /^\[STRUCTURED_OUTPUT:transport_error\]/);
});

test("total request timeout fires at the total budget rather than the larger idle budget", async (t) => {
  mockStructuredInvoke(t, () => ({
    [Symbol.asyncIterator]() {
      return { next: () => new Promise(() => {}) };
    },
  }));
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => t.mock.timers.reset());

  let outcome = null;
  const running = invokeStructuredLlmDetailed({
    provider: "deepseek",
    model: "deepseek-chat",
    structuredStrategy: "prompt_json",
    schema,
    label: "book_analysis.section.total-timeout",
    systemPrompt: "只返回 JSON。",
    userPrompt: "返回 value。",
    timeoutMs: 300_000,
    idleTimeoutMs: 420_000,
    transportRetryCount: 0,
    maxRepairAttempts: 0,
    disableFallbackModel: true,
  }).then(
    (value) => { outcome = { ok: true, value }; },
    (error) => { outcome = { ok: false, error }; },
  );

  await flushAsync();
  t.mock.timers.tick(299_000);
  await flushAsync();
  assert.equal(outcome, null);
  t.mock.timers.tick(1_000);
  await flushAsync(120);
  await running;
  assert.ok(outcome && outcome.ok === false);
  assert.equal(outcome.error.category, "transport_error");
  assert.equal(outcome.error.diagnostics.response.failureReason, "timeout");
  assert.match(outcome.error.message, /^\[STRUCTURED_OUTPUT:transport_error\]/);
});
