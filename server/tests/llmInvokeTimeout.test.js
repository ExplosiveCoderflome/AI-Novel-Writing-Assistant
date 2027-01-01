// The quality gate starts with an empty database. Load a private schema before Prisma imports.
require("../scripts/testing/sqlite-preload.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");

const {
  DEFAULT_LLM_REQUEST_TIMEOUT_MS,
  DEFAULT_LLM_STREAM_IDLE_TIMEOUT_MS,
  DEFAULT_TRANSPORT_HEADERS_BODY_TIMEOUT_MS,
  createStreamTimeoutController,
  getActiveEnforcedSilentTimeoutMs,
  resolveDefaultLlmRequestTimeoutMs,
  resolveDefaultStreamIdleTimeoutMs,
  runWithEnforcedTimeout,
  shouldDisableDefaultTransportTimeouts,
} = require("../dist/llm/invokeTimeout.js");
const { attachLLMRequestLimiter } = require("../dist/llm/requestLimiter.js");
const {
  createResponseAbortController,
  runWithRequestAbortSignal,
  streamToSSE,
} = require("../dist/llm/streaming.js");
const promptRunner = require("../dist/prompting/core/promptRunner.js");
const { chapterWriterPrompt } = require("../dist/prompting/prompts/novel/chapterWriter.prompts.js");
const { genreTreePrompt } = require("../dist/prompting/prompts/genre/genre.prompts.js");
const { createLlmLiveRetryMessage } = require("@ai-novel/shared/types/llmLive");

test("default LLM request and stream idle timeouts provide safe non-empty defaults and honor explicit overrides (#500)", () => {
  const prevDefault = process.env.LLM_DEFAULT_TIMEOUT_MS;
  const prevIdle = process.env.LLM_STREAM_IDLE_TIMEOUT_MS;
  delete process.env.LLM_DEFAULT_TIMEOUT_MS;
  delete process.env.LLM_STREAM_IDLE_TIMEOUT_MS;
  try {
    assert.equal(resolveDefaultLlmRequestTimeoutMs(undefined), DEFAULT_LLM_REQUEST_TIMEOUT_MS);
    assert.equal(resolveDefaultLlmRequestTimeoutMs(45_000), 45_000);
    assert.equal(resolveDefaultStreamIdleTimeoutMs(undefined), DEFAULT_LLM_STREAM_IDLE_TIMEOUT_MS);
    assert.equal(resolveDefaultStreamIdleTimeoutMs(600_000), 600_000);
  } finally {
    if (prevDefault === undefined) delete process.env.LLM_DEFAULT_TIMEOUT_MS;
    else process.env.LLM_DEFAULT_TIMEOUT_MS = prevDefault;
    if (prevIdle === undefined) delete process.env.LLM_STREAM_IDLE_TIMEOUT_MS;
    else process.env.LLM_STREAM_IDLE_TIMEOUT_MS = prevIdle;
  }
});

test("timeout resolvers honor explicit > env > context fallback > global default and sanitize invalid values", () => {
  const cases = [
    {
      name: "request timeout",
      envKey: "LLM_DEFAULT_TIMEOUT_MS",
      globalDefault: DEFAULT_LLM_REQUEST_TIMEOUT_MS,
      resolve: resolveDefaultLlmRequestTimeoutMs,
      fallback: 900_000,
    },
    {
      name: "stream idle timeout",
      envKey: "LLM_STREAM_IDLE_TIMEOUT_MS",
      globalDefault: DEFAULT_LLM_STREAM_IDLE_TIMEOUT_MS,
      resolve: resolveDefaultStreamIdleTimeoutMs,
      fallback: 480_000,
    },
  ];

  for (const item of cases) {
    const previous = process.env[item.envKey];
    try {
      delete process.env[item.envKey];
      // Single-arg call retains global default
      assert.equal(item.resolve(undefined), item.globalDefault, `${item.name}: global default`);
      // Context fallback applies when env and explicit override are absent
      assert.equal(item.resolve(undefined, item.fallback), item.fallback, `${item.name}: context fallback`);
      // Fractional fallback is floored
      assert.equal(item.resolve(undefined, 123_456.9), 123_456, `${item.name}: fractional fallback`);
      // Invalid fallback safely degrades to global default
      for (const badFallback of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
        assert.equal(item.resolve(undefined, badFallback), item.globalDefault, `${item.name}: bad fallback ${badFallback}`);
      }
      // Valid positive env overrides context fallback
      process.env[item.envKey] = "320000";
      assert.equal(item.resolve(undefined, item.fallback), 320_000, `${item.name}: env overrides fallback`);
      // Explicit positive override beats env and fallback
      assert.equal(item.resolve(45_000.8, item.fallback), 45_000, `${item.name}: explicit beats env and fallback`);
      // Blank or invalid env falls back to context fallback
      for (const badEnv of ["", "   ", "0", "-5", "abc"]) {
        process.env[item.envKey] = badEnv;
        assert.equal(item.resolve(undefined, item.fallback), item.fallback, `${item.name}: bad env ${JSON.stringify(badEnv)}`);
      }
    } finally {
      if (previous === undefined) delete process.env[item.envKey];
      else process.env[item.envKey] = previous;
    }
  }
});

test("runWithEnforcedTimeout aborts stalled streams on idle timeout (#500)", async () => {
  let aborted = false;
  await assert.rejects(
    () => runWithEnforcedTimeout({
      label: "test.stalled",
      idleTimeoutMs: 40,
      run: (signal) => new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => {
          aborted = true;
          reject(signal.reason);
        }, { once: true });
      }),
    }),
    (error) => {
      assert.equal(error.name, "TimeoutError");
      assert.match(error.message, /stalled with no response/);
      return true;
    },
  );
  assert.equal(aborted, true);
});

test("runWithEnforcedTimeout keeps active streams alive when touchActivity resets the idle timer (#500)", async () => {
  const result = await runWithEnforcedTimeout({
    label: "test.active_stream",
    idleTimeoutMs: 60,
    run: async (_signal, touchActivity) => {
      for (let i = 0; i < 4; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 25));
        touchActivity();
      }
      return "completed";
    },
  });
  assert.equal(result, "completed");
});

test("createStreamTimeoutController aborts stalled stream reads and keeps active streams alive (#500)", async () => {
  const stalled = createStreamTimeoutController({
    label: "test.stream_stalled",
    idleTimeoutMs: 35,
  });
  try {
    await assert.rejects(
      () => stalled.raceWithTimeout(new Promise(() => {})),
      (error) => {
        assert.equal(error.name, "TimeoutError");
        assert.match(error.message, /stalled with no response/);
        return true;
      },
    );
    assert.equal(stalled.signal.aborted, true);
  } finally {
    stalled.dispose();
  }

  const active = createStreamTimeoutController({
    label: "test.stream_active",
    idleTimeoutMs: 60,
  });
  try {
    for (let i = 0; i < 4; i += 1) {
      await active.raceWithTimeout(new Promise((resolve) => setTimeout(resolve, 25)));
      active.touchActivity();
    }
    assert.equal(active.signal.aborted, false);
  } finally {
    active.dispose();
  }
});

test("streamTextPrompt closes underlying iterator on early break and releases concurrency-1 limiter permit", async () => {
  let closedCount = 0;
  let callCount = 0;
  const baseClient = {
    async stream() {
      callCount += 1;
      const myCall = callCount;
      return {
        async *[Symbol.asyncIterator]() {
          try {
            yield { content: `chunk-${myCall}-1` };
            yield { content: `chunk-${myCall}-2` };
          } finally {
            closedCount += 1;
          }
        },
      };
    },
    async invoke() { return { content: "" }; },
    async batch() { return []; },
  };
  const limitedClient = attachLLMRequestLimiter(baseClient, {
    provider: "openai",
    model: "beta-early-break-test",
    concurrencyLimit: 1,
  });
  const writerInput = { novelTitle: "测试书", chapterOrder: 1, chapterTitle: "测试章" };

  promptRunner.setPromptRunnerLLMFactoryForTests(async () => limitedClient);
  try {
    const first = await promptRunner.streamTextPrompt({ asset: chapterWriterPrompt, promptInput: writerInput });
    for await (const chunk of first.stream) {
      assert.equal(chunk.content, "chunk-1-1");
      break;
    }
    await assert.rejects(
      first.complete,
      (error) => {
        assert.equal(error.name, "AbortError");
        return true;
      },
      "early break must reject complete instead of settling partial prose as success",
    );
    assert.equal(closedCount, 1, "early break must close underlying iterator and release limiter permit");

    const second = await promptRunner.streamTextPrompt({ asset: chapterWriterPrompt, promptInput: writerInput });
    const collected = [];
    for await (const chunk of second.stream) {
      collected.push(chunk.content);
    }
    assert.deepEqual(collected, ["chunk-2-1", "chunk-2-2"]);
    assert.equal(closedCount, 2);
  } finally {
    promptRunner.setPromptRunnerLLMFactoryForTests(undefined);
  }
});

test("streamTextPrompt timeout does not hang on stalled iterator.return() and emits zero unhandledRejection", async () => {
  const unhandled = [];
  const onUnhandled = (reason) => { unhandled.push(reason); };
  process.on("unhandledRejection", onUnhandled);

  const stalledClient = {
    async stream() {
      return {
        [Symbol.asyncIterator]() {
          return {
            next: () => new Promise(() => {}),
            return: () => new Promise(() => {}),
          };
        },
      };
    },
    async invoke() { return { content: "" }; },
    async batch() { return []; },
  };
  const writerInput = { novelTitle: "测试书", chapterOrder: 1, chapterTitle: "测试章" };

  promptRunner.setPromptRunnerLLMFactoryForTests(async () => stalledClient);
  try {
    const startedAt = Date.now();
    const run = await promptRunner.streamTextPrompt({
      asset: chapterWriterPrompt,
      promptInput: writerInput,
      options: { idleTimeoutMs: 30 },
    });
    await assert.rejects(
      async () => {
        for await (const _chunk of run.stream) {
          // never yields
        }
      },
      (error) => {
        assert.equal(error.name, "TimeoutError");
        return true;
      },
    );
    const elapsedMs = Date.now() - startedAt;
    assert.ok(elapsedMs < 500, `timeout cleanup should be bounded, took ${elapsedMs}ms`);
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal(unhandled.length, 0, "must not emit unhandledRejection when caller only catches stream error");
  } finally {
    promptRunner.setPromptRunnerLLMFactoryForTests(undefined);
    process.off("unhandledRejection", onUnhandled);
  }
});

test("streamToSSE does not invoke onDone when response ends mid-stream and streamStructuredPrompt does not invoke fallback on early break", async () => {
  const writerClient = {
    async stream() {
      return (async function* () {
        yield { content: "第一段" };
        yield { content: "第二段" };
        yield { content: "第三段" };
      })();
    },
    async invoke() { return { content: "" }; },
    async batch() { return []; },
  };
  let fallbackCalled = 0;
  promptRunner.setPromptRunnerLLMFactoryForTests(async () => writerClient);
  promptRunner.setPromptRunnerStructuredInvokerForTests(async () => {
    fallbackCalled += 1;
    throw new Error("fallback should not be called on early break");
  });
  try {
    const textRun = await promptRunner.streamTextPrompt({
      asset: chapterWriterPrompt,
      promptInput: { novelTitle: "测试书", chapterOrder: 1, chapterTitle: "测试章" },
    });
    let onDoneCalls = 0;
    let writes = 0;
    const fakeRes = {
      writableEnded: false,
      setHeader() {},
      flushHeaders() {},
      write() {
        writes += 1;
        if (writes === 1) {
          this.writableEnded = true;
        }
      },
      end() { this.writableEnded = true; },
    };
    await streamToSSE(fakeRes, textRun.stream, async () => {
      onDoneCalls += 1;
    });
    assert.equal(onDoneCalls, 0, "onDone must never save truncated content after early SSE termination");
    await assert.rejects(textRun.complete, (error) => error.name === "AbortError");

    const structuredRun = await promptRunner.streamStructuredPrompt({
      asset: genreTreePrompt,
      promptInput: {
        prompt: "都市异能",
        retry: false,
        forceJson: true,
      },
    });
    for await (const _chunk of structuredRun.stream) {
      break;
    }
    await assert.rejects(structuredRun.complete, (error) => error.name === "AbortError");
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(fallbackCalled, 0, "early structured stream exit must not trigger fallback LLM request");
  } finally {
    promptRunner.setPromptRunnerLLMFactoryForTests(undefined);
    promptRunner.setPromptRunnerStructuredInvokerForTests(undefined);
  }
});

test("streamTextPrompt timeout releases concurrency-1 limiter permit even when underlying iterator.return() stalls forever", async () => {
  let callIndex = 0;
  const rawClient = {
    async stream() {
      callIndex += 1;
      if (callIndex === 1) {
        return {
          [Symbol.asyncIterator]() {
            return {
              next: () => new Promise(() => {}),
              return: () => new Promise(() => {}),
            };
          },
        };
      }
      return (async function* () {
        yield { content: "second-ok" };
      })();
    },
    async invoke() { return { content: "ok" }; },
    async batch() { return []; },
  };
  const limitedClient = attachLLMRequestLimiter(rawClient, {
    provider: "openai",
    model: `stalled-timeout-release-${Date.now()}`,
    concurrencyLimit: 1,
  });
  const writerInput = { novelTitle: "测试书", chapterOrder: 1, chapterTitle: "测试章" };

  promptRunner.setPromptRunnerLLMFactoryForTests(async () => limitedClient);
  try {
    const first = await promptRunner.streamTextPrompt({
      asset: chapterWriterPrompt,
      promptInput: writerInput,
      options: { idleTimeoutMs: 30 },
    });
    await assert.rejects(async () => {
      for await (const _chunk of first.stream) {
        // never yields
      }
    }, (error) => error.name === "TimeoutError");

    const startedSecond = Date.now();
    const second = await promptRunner.streamTextPrompt({
      asset: chapterWriterPrompt,
      promptInput: writerInput,
    });
    const chunks = [];
    for await (const chunk of second.stream) {
      chunks.push(chunk.content);
    }
    assert.deepEqual(chunks, ["second-ok"]);
    assert.ok(Date.now() - startedSecond < 500, "second request must acquire permit promptly after stalled first timeout");
  } finally {
    promptRunner.setPromptRunnerLLMFactoryForTests(undefined);
  }
});

test("streamToSSE aborts on real HTTP client disconnect (destroyed/closed with writableEnded=false) without running onDone and recovers chapter status", async () => {
  const { EventEmitter } = require("node:events");
  const { ChapterStreamGenerationOrchestrator } = require("../dist/services/novel/runtime/ChapterStreamGenerationOrchestrator.js");

  const statusHistory = [];
  const savedContents = [];
  let releaseSecondChunk;
  const secondChunkGate = new Promise((resolve) => { releaseSecondChunk = resolve; });
  let streamClosed = 0;

  const orchestrator = new ChapterStreamGenerationOrchestrator({
    assembler: {
      assemble: async () => ({
        novel: { id: "n1", title: "测试书" },
        chapter: { id: "c1", order: 1, title: "第一章", content: "原有正文", status: "pending_review" },
        contextPackage: { chapterWriteContext: {} },
      }),
    },
    preparationService: { prepare: async () => undefined },
    readinessService: { assertReady: () => undefined },
    validateRequest: (input) => input,
    ensureNovelCharacters: async () => undefined,
    agentRuntime: { createChapterGenRun: async () => "run-1" },
    contentFinalizationService: {
      markChapterStatus: async (_chapterId, status) => { statusHistory.push(status); },
      finalizeChapterContent: async ({ content }) => {
        savedContents.push(content);
        return { finalContent: content, runtimePackage: { audit: { hasBlockingIssues: false } } };
      },
    },
    chapterWritingGraph: {
      createChapterStream: async () => ({
        stream: {
          [Symbol.asyncIterator]() {
            let step = 0;
            return {
              async next() {
                step += 1;
                if (step === 1) return { done: false, value: { content: "第一段" } };
                await secondChunkGate;
                if (step === 2) return { done: false, value: { content: "第二段" } };
                return { done: true, value: undefined };
              },
              async return() {
                streamClosed += 1;
                releaseSecondChunk();
                return { done: true, value: undefined };
              },
            };
          },
        },
        onDone: async (fullContent) => {
          savedContents.push(fullContent);
          return { finalContent: fullContent };
        },
      }),
    },
  });

  const { stream, onDone } = await orchestrator.createChapterStream("n1", "c1", {});
  assert.deepEqual(statusHistory, ["generating"]);

  const fakeRes = Object.assign(new EventEmitter(), {
    writableEnded: false,
    destroyed: false,
    closed: false,
    setHeader() {},
    flushHeaders() {},
    write() {
      // Simulate real HTTP client AbortController.abort() right after chunk 1:
      // writableEnded remains false while destroyed/closed become true and "close" fires.
      this.destroyed = true;
      this.closed = true;
      this.emit("close");
    },
    end() { this.writableEnded = true; },
  });

  await streamToSSE(fakeRes, stream, onDone);
  assert.equal(streamClosed, 1, "underlying chapter stream must close immediately on client disconnect");
  assert.equal(savedContents.length, 0, "original chapter content must never be overwritten after stop");
  assert.deepEqual(statusHistory, ["generating", "pending_review"], "chapter must leave generating state on abort");

  // Also test fresh empty chapter recovers to pending_generation when response ends early
  const emptyStatusHistory = [];
  const emptyOrchestrator = new ChapterStreamGenerationOrchestrator({
    assembler: {
      assemble: async () => ({
        novel: { id: "n1", title: "测试书" },
        chapter: { id: "c2", order: 2, title: "第二章", content: "", status: "pending_generation" },
        contextPackage: { chapterWriteContext: {} },
      }),
    },
    preparationService: { prepare: async () => undefined },
    readinessService: { assertReady: () => undefined },
    validateRequest: (input) => input,
    ensureNovelCharacters: async () => undefined,
    agentRuntime: { createChapterGenRun: async () => "run-2" },
    contentFinalizationService: {
      markChapterStatus: async (_chapterId, status) => { emptyStatusHistory.push(status); },
      finalizeChapterContent: async () => { throw new Error("must not finalize"); },
    },
    chapterWritingGraph: {
      createChapterStream: async () => ({
        stream: (async function* () {
          yield { content: "一段" };
          yield { content: "二段" };
        })(),
        onDone: async () => { throw new Error("must not call onDone"); },
      }),
    },
  });
  const emptyRun = await emptyOrchestrator.createChapterStream("n1", "c2", {});
  const endedRes = {
    writableEnded: false,
    setHeader() {},
    flushHeaders() {},
    write() { this.writableEnded = true; },
    end() { this.writableEnded = true; },
  };
  await streamToSSE(endedRes, emptyRun.stream, emptyRun.onDone);
  assert.deepEqual(emptyStatusHistory, ["generating", "pending_generation"]);

  // Real local HTTP server + fetch AbortController.abort() verification
  const http = require("node:http");
  let httpOnDoneCalls = 0;
  let httpClosedCount = 0;
  let releaseHttpChunk2;
  const httpChunk2Gate = new Promise((resolve) => { releaseHttpChunk2 = resolve; });
  const server = http.createServer(async (_req, res) => {
    const httpStream = {
      [Symbol.asyncIterator]() {
        let step = 0;
        return {
          async next() {
            step += 1;
            if (step === 1) return { done: false, value: { content: "真实HTTP第一段" } };
            await httpChunk2Gate;
            if (step === 2) return { done: false, value: { content: "真实HTTP第二段" } };
            return { done: true, value: undefined };
          },
          async return() {
            httpClosedCount += 1;
            releaseHttpChunk2();
            return { done: true, value: undefined };
          },
        };
      },
    };
    await streamToSSE(res, httpStream, async () => { httpOnDoneCalls += 1; });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const { port } = server.address();
    const ac = new AbortController();
    const resp = await fetch(`http://127.0.0.1:${port}/sse`, { method: "POST", signal: ac.signal });
    const reader = resp.body.getReader();
    const firstRead = await reader.read();
    const decoded = new TextDecoder().decode(firstRead.value);
    assert.match(decoded, /真实HTTP第一段/);
    ac.abort();
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(httpClosedCount, 1, "real HTTP client abort must close underlying stream");
    assert.equal(httpOnDoneCalls, 0, "real HTTP client abort must never run onDone");
  } finally {
    releaseHttpChunk2?.();
    await new Promise((resolve) => server.close(resolve));
  }
});

function createMinimalChapterWriteContext() {
  return {
    bookContract: {
      title: "测试书",
      genre: "悬疑",
      targetAudience: "大众",
      sellingPoint: "反转",
      first30ChapterPromise: "查清真相",
      narrativeTone: "冷峻",
      narrativePov: "third_person",
      pacePreference: "balanced",
      emotionIntensity: "medium",
      aiFreedom: "medium",
      coreConflict: "追查失踪案",
      hardRules: [],
      taboos: [],
      stagePayoffs: [],
    },
    volumeWindow: null,
    chapterMission: {
      order: 1,
      title: "第一章",
      objective: "主角调查线索",
      expectation: "发现第一条线索",
      planRole: "setup",
      targetWordCount: null,
      mustAdvance: [],
      mustPreserve: [],
      riskNotes: [],
      forbiddenExpansion: [],
      hookTarget: "发现异样",
      sceneGoals: [],
    },
    nextAction: "generate",
    chapterBoundary: null,
    chapterStateGoal: null,
    readerExperience: null,
    participants: [],
    characterHardFacts: [],
    characterDynamicStates: [],
    worldRules: [],
    openConflictSummaries: [],
    pendingPayoffs: [],
    payoffDirectives: [],
    continuationConstraints: [],
    characterGuidance: [],
    characterBehaviorGuides: [],
    activeRelationStages: [],
    pendingCandidateGuards: [],
    ledgerUrgentItems: [],
    ledgerOverdueItems: [],
    ledgerPendingItems: [],
    completedMilestones: [],
    relationStages: [],
    pendingCharacterCandidates: [],
    chapterReviewNotes: [],
    recentChapterSummaries: [],
    previousChapterContent: "",
    nextChapterPreview: "",
    activeSteeringDirectives: [],
    styleGuide: "",
    antiAiRules: [],
    forbiddenPatterns: [],
    openingConstraints: [],
    savedReferenceSummary: "",
    ragContext: "",
  };
}

test("route-level createResponseAbortController cancels in-flight model HTTP connection during connect phase and restores chapter status immediately", async () => {
  const http = require("node:http");
  const { ChapterStreamGenerationOrchestrator } = require("../dist/services/novel/runtime/ChapterStreamGenerationOrchestrator.js");
  const { ChapterWritingGraph } = require("../dist/services/novel/chapterWritingGraph.js");

  // Local mock LLM HTTP server that holds the first connection open until client aborts it
  let modelReqCount = 0;
  let firstModelReqClosed = false;
  let resolveFirstModelReqConnected, rejectFirstModelReqConnected;
  const firstModelReqConnected = new Promise((resolve, reject) => {
    resolveFirstModelReqConnected = resolve;
    rejectFirstModelReqConnected = reject;
  });
  const modelServer = http.createServer((req, res) => {
    modelReqCount += 1;
    if (modelReqCount === 1) {
      req.on("close", () => { firstModelReqClosed = true; });
      resolveFirstModelReqConnected();
      // Never send headers on request 1 (simulates slow/hanging connect phase)
      return;
    }
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end("second-model-ok");
  });
  await new Promise((resolve) => modelServer.listen(0, "127.0.0.1", resolve));
  const modelPort = modelServer.address().port;

  const rawClient = {
    async stream(_messages, options) {
      const resp = await fetch(`http://127.0.0.1:${modelPort}/v1/chat/completions`, {
        method: "POST",
        signal: options?.signal,
      });
      const text = await resp.text();
      return (async function* () { yield { content: text }; })();
    },
    async invoke() { return { content: "ok" }; },
    async batch() { return []; },
  };
  const limitedClient = attachLLMRequestLimiter(rawClient, {
    provider: "openai",
    model: `connect-abort-route-${Date.now()}`,
    concurrencyLimit: 1,
  });

  const statusHistory = [];
  const graph = new ChapterWritingGraph({
    enforceOpeningDiversity: async (_n, _o, _t, content) => ({ content, rewritten: false, maxSimilarity: 0 }),
    saveDraftAndArtifacts: async () => undefined,
    logInfo: () => undefined,
    logWarn: () => undefined,
  });
  const orchestrator = new ChapterStreamGenerationOrchestrator({
    assembler: {
      assemble: async () => ({
        novel: { id: "n1", title: "测试书" },
        chapter: { id: "c1", order: 1, title: "第一章", content: "", status: "pending_generation" },
        contextPackage: {
          chapter: { id: "c1", order: 1, title: "第一章", content: "", targetWordCount: null },
          continuation: { enabled: false, sourceTitle: "", segments: [] },
          chapterWriteContext: createMinimalChapterWriteContext(),
        },
      }),
    },
    preparationService: { prepare: async () => undefined },
    readinessService: { assertReady: () => undefined },
    validateRequest: (input) => input,
    ensureNovelCharacters: async () => undefined,
    agentRuntime: { createChapterGenRun: async () => "run-connect" },
    contentFinalizationService: {
      markChapterStatus: async (_chapterId, status) => { statusHistory.push(status); },
      finalizeChapterContent: async () => { throw new Error("must not finalize"); },
    },
    chapterWritingGraph: graph,
  });

  const appServer = http.createServer(async (_req, res) => {
    const requestAbort = createResponseAbortController(res);
    try {
      const { stream, onDone } = await runWithRequestAbortSignal(requestAbort.signal, () => (
        orchestrator.createChapterStream("n1", "c1", {})
      ));
      if (requestAbort.isClosed()) {
        await stream[Symbol.asyncIterator]().return?.().catch(() => undefined);
        return;
      }
      await streamToSSE(res, stream, onDone, requestAbort.signal);
    } catch (error) {
      // Fail setup immediately if generation exits before reaching the mock model.
      rejectFirstModelReqConnected(error);
    } finally {
      requestAbort.dispose();
    }
  });
  await new Promise((resolve) => appServer.listen(0, "127.0.0.1", resolve));
  const appPort = appServer.address().port;

  promptRunner.setPromptRunnerLLMFactoryForTests(async () => limitedClient);
  try {
    const ac = new AbortController();
    const reqPromise = fetch(`http://127.0.0.1:${appPort}/generate`, {
      method: "POST",
      signal: ac.signal,
    }).catch(() => undefined);

    const timer = setTimeout(() => rejectFirstModelReqConnected(new Error("Mock model did not receive the request")), 10000);
    try { await firstModelReqConnected; } finally { clearTimeout(timer); }
    const abortStart = Date.now();
    ac.abort();
    await reqPromise;
    const closeDeadline = Date.now() + 800;
    while (!firstModelReqClosed && Date.now() < closeDeadline) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }

    assert.equal(firstModelReqClosed, true, "underlying model HTTP connection must close immediately on client stop");
    assert.deepEqual(statusHistory, ["generating", "pending_generation"], "chapter must leave generating state immediately without waiting for idle timeout");
    assert.ok(Date.now() - abortStart < 1000);

    // Concurrency-1 permit must already be free for a subsequent request
    const nextRun = await promptRunner.streamTextPrompt({
      asset: chapterWriterPrompt,
      promptInput: { novelTitle: "测试书", chapterOrder: 2, chapterTitle: "第二章" },
    });
    const chunks = [];
    for await (const chunk of nextRun.stream) chunks.push(chunk.content);
    assert.deepEqual(chunks, ["second-model-ok"]);
  } finally {
    promptRunner.setPromptRunnerLLMFactoryForTests(undefined);
    appServer.closeAllConnections?.();
    modelServer.closeAllConnections?.();
    await new Promise((resolve) => appServer.close(resolve));
    await new Promise((resolve) => modelServer.close(resolve));
  }
});

test("stopping during continuityNode inside writerResult.onDone never overwrites original chapter prose", async () => {
  const { EventEmitter } = require("node:events");
  const { ChapterStreamGenerationOrchestrator } = require("../dist/services/novel/runtime/ChapterStreamGenerationOrchestrator.js");
  const { ChapterWritingGraph } = require("../dist/services/novel/chapterWritingGraph.js");

  let resolveContinuityEntered;
  const continuityEntered = new Promise((resolve) => { resolveContinuityEntered = resolve; });
  let releaseContinuity;
  const continuityGate = new Promise((resolve) => { releaseContinuity = resolve; });
  const savedDrafts = [];
  const statusHistory = [];
  let finalizeCalls = 0;

  const graph = new ChapterWritingGraph({
    enforceOpeningDiversity: async (_n, _o, _t, content) => {
      resolveContinuityEntered();
      await continuityGate;
      return { content, rewritten: false, maxSimilarity: 0 };
    },
    saveDraftAndArtifacts: async (_n, _c, content) => {
      savedDrafts.push(content);
    },
    logInfo: () => undefined,
    logWarn: () => undefined,
  });

  const writerClient = {
    async stream() {
      return (async function* () {
        yield { content: "新生成的章节正文内容" };
      })();
    },
    async invoke() { return { content: "ok" }; },
    async batch() { return []; },
  };

  const orchestrator = new ChapterStreamGenerationOrchestrator({
    assembler: {
      assemble: async () => ({
        novel: { id: "n1", title: "测试书" },
        chapter: { id: "c1", order: 1, title: "第一章", content: "ORIGINAL", status: "pending_review" },
        contextPackage: {
          chapter: { id: "c1", order: 1, title: "第一章", content: "", targetWordCount: null },
          continuation: { enabled: false, sourceTitle: "", segments: [] },
          chapterWriteContext: createMinimalChapterWriteContext(),
        },
      }),
    },
    preparationService: { prepare: async () => undefined },
    readinessService: { assertReady: () => undefined },
    validateRequest: (input) => input,
    ensureNovelCharacters: async () => undefined,
    agentRuntime: { createChapterGenRun: async () => "run-post" },
    contentFinalizationService: {
      markChapterStatus: async (_chapterId, status) => { statusHistory.push(status); },
      finalizeChapterContent: async () => {
        finalizeCalls += 1;
        return { finalContent: "bad", runtimePackage: { audit: { hasBlockingIssues: false } } };
      },
    },
    chapterWritingGraph: graph,
  });

  promptRunner.setPromptRunnerLLMFactoryForTests(async () => writerClient);
  try {
    const fakeRes = Object.assign(new EventEmitter(), {
      writableEnded: false,
      destroyed: false,
      closed: false,
      setHeader() {},
      flushHeaders() {},
      write() {},
      end() { this.writableEnded = true; },
    });
    const requestAbort = createResponseAbortController(fakeRes);
    const ssePromise = (async () => {
      const { stream, onDone } = await runWithRequestAbortSignal(requestAbort.signal, () => (
        orchestrator.createChapterStream("n1", "c1", {})
      ));
      await streamToSSE(fakeRes, stream, onDone, requestAbort.signal);
    })();

    // Wait until streaming has finished and continuityNode is running inside writerResult.onDone
    await continuityEntered;
    // Simulate client clicking Stop during post-stream draft organization
    fakeRes.destroyed = true;
    fakeRes.closed = true;
    fakeRes.emit("close");
    releaseContinuity();
    await ssePromise;
    requestAbort.dispose();

    assert.equal(savedDrafts.length, 0, "saveDraftAndArtifacts must NOT overwrite ORIGINAL after stop during continuityNode");
    assert.equal(finalizeCalls, 0, "finalizeChapterContent must NOT execute after stop");
    assert.deepEqual(statusHistory, ["generating", "pending_review"], "chapter status must restore to pending_review while keeping ORIGINAL");
  } finally {
    promptRunner.setPromptRunnerLLMFactoryForTests(undefined);
  }
});

test("mid-stream stop on existing chapter never overwrites pending_review with pending_generation when inner next() rejects on abort", async () => {
  const { EventEmitter } = require("node:events");
  const { ChapterStreamGenerationOrchestrator } = require("../dist/services/novel/runtime/ChapterStreamGenerationOrchestrator.js");
  const { ChapterWritingGraph } = require("../dist/services/novel/chapterWritingGraph.js");

  const statusHistory = [];
  const savedDrafts = [];
  let resolveChunk1Sent;
  const chunk1Sent = new Promise((resolve) => { resolveChunk1Sent = resolve; });

  const abortAwareClient = {
    async stream(_messages, options) {
      return {
        [Symbol.asyncIterator]() {
          let i = 0;
          return {
            async next() {
              i += 1;
              if (i === 1) return { done: false, value: { content: "第一段" } };
              return await new Promise((_resolve, reject) => {
                const err = new Error("aborted by client");
                err.name = "AbortError";
                if (options?.signal?.aborted) {
                  reject(err);
                  return;
                }
                options?.signal?.addEventListener("abort", () => reject(err), { once: true });
              });
            },
            async return() { return { done: true, value: undefined }; },
          };
        },
      };
    },
    async invoke() { return { content: "ok" }; },
    async batch() { return []; },
  };

  const graph = new ChapterWritingGraph({
    enforceOpeningDiversity: async (_n, _o, _t, content) => ({ content, rewritten: false, maxSimilarity: 0 }),
    saveDraftAndArtifacts: async (_n, _c, content) => { savedDrafts.push(content); },
    logInfo: () => undefined,
    logWarn: () => undefined,
  });
  const orchestrator = new ChapterStreamGenerationOrchestrator({
    assembler: {
      assemble: async () => ({
        novel: { id: "n1", title: "测试书" },
        chapter: { id: "c-mid-stop", order: 1, title: "第一章", content: "ORIGINAL", status: "pending_review" },
        contextPackage: {
          chapter: { id: "c-mid-stop", order: 1, title: "第一章", content: "ORIGINAL", targetWordCount: null },
          continuation: { enabled: false, sourceTitle: "", segments: [] },
          chapterWriteContext: createMinimalChapterWriteContext(),
        },
      }),
    },
    preparationService: { prepare: async () => undefined },
    readinessService: { assertReady: () => undefined },
    validateRequest: (input) => input,
    ensureNovelCharacters: async () => undefined,
    agentRuntime: { createChapterGenRun: async () => "run-mid" },
    contentFinalizationService: {
      markChapterStatus: async (_chapterId, status) => { statusHistory.push(status); },
      finalizeChapterContent: async () => { throw new Error("must not finalize"); },
    },
    chapterWritingGraph: graph,
  });

  promptRunner.setPromptRunnerLLMFactoryForTests(async () => abortAwareClient);
  try {
    const fakeRes = Object.assign(new EventEmitter(), {
      writableEnded: false,
      destroyed: false,
      closed: false,
      setHeader() {},
      flushHeaders() {},
      write(chunk) {
        if (String(chunk).includes("第一段")) {
          resolveChunk1Sent();
        }
      },
      end() { this.writableEnded = true; },
    });
    const requestAbort = createResponseAbortController(fakeRes);
    const runPromise = (async () => {
      const { stream, onDone } = await runWithRequestAbortSignal(requestAbort.signal, () => (
        orchestrator.createChapterStream("n1", "c-mid-stop", {})
      ));
      await streamToSSE(fakeRes, stream, onDone, requestAbort.signal);
    })();

    await chunk1Sent;
    fakeRes.destroyed = true;
    fakeRes.closed = true;
    fakeRes.emit("close");
    await runPromise;
    await new Promise((resolve) => setTimeout(resolve, 30));
    requestAbort.dispose();

    assert.equal(savedDrafts.length, 0);
    assert.deepEqual(statusHistory, ["generating", "pending_review"], "status must stay pending_review and never flip to pending_generation");
  } finally {
    promptRunner.setPromptRunnerLLMFactoryForTests(undefined);
  }
});

test("stop-then-regenerate fences stale attempt status recovery and propagates abort to rewriteIfTooSimilar", async () => {
  const { EventEmitter } = require("node:events");
  const { ChapterStreamGenerationOrchestrator } = require("../dist/services/novel/runtime/ChapterStreamGenerationOrchestrator.js");
  const { ChapterWritingGraph } = require("../dist/services/novel/chapterWritingGraph.js");

  const chapterId = "c-race-regen";
  let currentStatus = "pending_generation";
  const statusLog = [];
  let rewriteSignalObserved = null;
  let resolveOldDiversity;
  const oldDiversityGate = new Promise((resolve) => { resolveOldDiversity = resolve; });
  let resolveOldEntered;
  const oldEntered = new Promise((resolve) => { resolveOldEntered = resolve; });
  let attemptCount = 0;

  const graph = new ChapterWritingGraph({
    enforceOpeningDiversity: async (_n, _o, _t, content) => {
      if (attemptCount === 1) {
        resolveOldEntered();
        await oldDiversityGate;
      }
      return { content, rewritten: false, maxSimilarity: 0 };
    },
    saveDraftAndArtifacts: async () => undefined,
    logInfo: () => undefined,
    logWarn: () => undefined,
  });

  const sharedSnippet = "这是一个用于触发防重复改写检测的超长测试句段，确保相似度明显超过阈值。".repeat(3);
  const writerClient = {
    async stream(_messages, options) {
      attemptCount += 1;
      const idx = attemptCount;
      if (idx > 2) {
        rewriteSignalObserved = options?.signal ?? null;
        return (async function* () {
          yield { content: "完全不同且不重复的改写后全新段落内容，已经脱离原模板句式。" };
        })();
      }
      return (async function* () {
        yield { content: idx === 1 ? sharedSnippet : "全新生成的第二轮章节正文内容" };
      })();
    },
    async invoke(_messages, options) {
      rewriteSignalObserved = options?.signal ?? null;
      return { content: "改写后的正文" };
    },
    async batch() { return []; },
  };

  const orchestrator = new ChapterStreamGenerationOrchestrator({
    assembler: {
      assemble: async () => ({
        novel: { id: "n1", title: "测试书" },
        chapter: { id: chapterId, order: 1, title: "第一章", content: "", status: currentStatus },
        contextPackage: {
          chapter: { id: chapterId, order: 1, title: "第一章", content: "", targetWordCount: null },
          continuation: { enabled: false, sourceTitle: "", segments: [], antiCopyCorpus: [] },
          chapterWriteContext: createMinimalChapterWriteContext(),
        },
      }),
    },
    preparationService: { prepare: async () => undefined },
    readinessService: { assertReady: () => undefined },
    validateRequest: (input) => input,
    ensureNovelCharacters: async () => undefined,
    agentRuntime: { createChapterGenRun: async () => "run-race" },
    contentFinalizationService: {
      markChapterStatus: async (_cid, status) => {
        currentStatus = status;
        statusLog.push(status);
      },
      finalizeChapterContent: async ({ content }) => {
        currentStatus = "pending_review";
        statusLog.push("pending_review");
        return { finalContent: content, runtimePackage: { audit: { hasBlockingIssues: false } } };
      },
    },
    chapterWritingGraph: graph,
  });

  promptRunner.setPromptRunnerLLMFactoryForTests(async () => writerClient);
  try {
    // 1) Start attempt 1 and wait until it enters post-stream continuityNode
    const res1 = Object.assign(new EventEmitter(), {
      writableEnded: false, destroyed: false, closed: false,
      setHeader() {}, flushHeaders() {}, write() {}, end() { this.writableEnded = true; },
    });
    const abort1 = createResponseAbortController(res1);
    const attempt1Promise = (async () => {
      const { stream, onDone } = await runWithRequestAbortSignal(abort1.signal, () => (
        orchestrator.createChapterStream("n1", chapterId, {})
      ));
      await streamToSSE(res1, stream, onDone, abort1.signal);
    })();

    await oldEntered;
    // User stops attempt 1 while oldDiversityGate is still pending
    res1.destroyed = true;
    res1.closed = true;
    res1.emit("close");

    // 2) User immediately starts attempt 2, which completes cleanly -> pending_review
    const res2 = Object.assign(new EventEmitter(), {
      writableEnded: false, destroyed: false, closed: false,
      setHeader() {}, flushHeaders() {}, write() {}, end() { this.writableEnded = true; },
    });
    const abort2 = createResponseAbortController(res2);
    const { stream: stream2, onDone: onDone2 } = await runWithRequestAbortSignal(abort2.signal, () => (
      orchestrator.createChapterStream("n1", chapterId, {})
    ));
    await streamToSSE(res2, stream2, onDone2, abort2.signal);
    abort2.dispose();
    assert.equal(currentStatus, "pending_review");

    // 3) Now attempt 1 finally finishes unwinding — it MUST NOT overwrite attempt 2's pending_review!
    resolveOldDiversity();
    await attempt1Promise;
    abort1.dispose();
    assert.equal(currentStatus, "pending_review", "stale aborted attempt must never overwrite newer attempt's pending_review status");

    // 4) Also directly verify NovelContinuationService.rewriteIfTooSimilar propagates AbortSignal
    const { NovelContinuationService } = require("../dist/services/novel/NovelContinuationService.js");
    const contService = new NovelContinuationService();
    const contAc = new AbortController();
    const rewriteResult = await contService.rewriteIfTooSimilar({
      novelId: "n1",
      chapterTitle: "第一章",
      content: sharedSnippet,
      continuationPack: { enabled: true, antiCopyCorpus: [sharedSnippet] },
      signal: contAc.signal,
    });
    assert.ok(rewriteSignalObserved, "rewriteIfTooSimilar must pass AbortSignal into runTextPrompt");
    assert.equal(rewriteResult.rewritten, true);

    contAc.abort(new Error("user stopped"));
    await assert.rejects(
      () => contService.rewriteIfTooSimilar({
        novelId: "n1",
        chapterTitle: "第一章",
        content: sharedSnippet,
        continuationPack: { enabled: true, antiCopyCorpus: [sharedSnippet] },
        signal: contAc.signal,
      }),
      (error) => error.name === "AbortError",
    );
  } finally {
    promptRunner.setPromptRunnerLLMFactoryForTests(undefined);
  }
});

test("model-internal AbortError during onDone without user disconnect emits SSE error instead of false done", async () => {
  const { EventEmitter } = require("node:events");
  const { ChapterStreamGenerationOrchestrator } = require("../dist/services/novel/runtime/ChapterStreamGenerationOrchestrator.js");

  const frames = [];
  const statusHistory = [];
  const orchestrator = new ChapterStreamGenerationOrchestrator({
    assembler: {
      assemble: async () => ({
        novel: { id: "n1", title: "测试书" },
        chapter: { id: "c-internal-abort", order: 1, title: "第一章", content: "", status: "pending_generation" },
        contextPackage: { chapterWriteContext: {} },
      }),
    },
    preparationService: { prepare: async () => undefined },
    readinessService: { assertReady: () => undefined },
    validateRequest: (input) => input,
    ensureNovelCharacters: async () => undefined,
    agentRuntime: { createChapterGenRun: async () => "run-int" },
    contentFinalizationService: {
      markChapterStatus: async (_cid, status) => { statusHistory.push(status); },
      finalizeChapterContent: async () => { throw new Error("must not finalize"); },
    },
    chapterWritingGraph: {
      createChapterStream: async () => ({
        stream: (async function* () { yield { content: "初稿" }; })(),
        onDone: async () => {
          const err = new Error("internal length-extension model aborted");
          err.name = "AbortError";
          throw err;
        },
      }),
    },
  });

  const fakeRes = Object.assign(new EventEmitter(), {
    writableEnded: false, destroyed: false, closed: false,
    setHeader() {}, flushHeaders() {},
    write(raw) { frames.push(String(raw)); },
    end() { this.writableEnded = true; },
  });
  const requestAbort = createResponseAbortController(fakeRes);
  const { stream, onDone } = await runWithRequestAbortSignal(requestAbort.signal, () => (
    orchestrator.createChapterStream("n1", "c-internal-abort", {})
  ));
  await streamToSSE(fakeRes, stream, onDone, requestAbort.signal);
  requestAbort.dispose();

  const joined = frames.join("\n");
  assert.match(joined, /"type":"error"/, "internal model AbortError must emit an SSE error frame");
  assert.doesNotMatch(joined, /"type":"done"/, "internal model AbortError must never emit false done frame");
  assert.deepEqual(statusHistory, ["generating", "pending_generation"]);
});

test("stopping during acceptance and regenerating blocks stale acceptance from persisting or setting needs_repair (#509 P1-1)", async () => {
  const { EventEmitter } = require("node:events");
  const { ChapterStreamGenerationOrchestrator } = require("../dist/services/novel/runtime/ChapterStreamGenerationOrchestrator.js");
  const { ChapterContentFinalizationService } = require("../dist/services/novel/runtime/ChapterContentFinalizationService.js");
  const { openConflictService } = require("../dist/services/state/OpenConflictService.js");

  const chapterId = "c-accept-race";
  const statusHistory = [];
  let persistedAcceptanceCalls = 0;
  let acceptanceRunCount = 0;
  let resolveOldAcceptanceEntered;
  const oldAcceptanceEntered = new Promise((resolve) => { resolveOldAcceptanceEntered = resolve; });
  let releaseOldAcceptance;
  const oldAcceptanceGate = new Promise((resolve) => { releaseOldAcceptance = resolve; });
  let releaseAttempt2Stream;
  const attempt2StreamGate = new Promise((resolve) => { releaseAttempt2Stream = resolve; });

  const originalListOpenConflicts = openConflictService.listOpenConflicts;
  openConflictService.listOpenConflicts = async () => [];

  const finalizationService = new ChapterContentFinalizationService({
    qualityGateService: {
      runAcceptanceGate: async (input) => {
        acceptanceRunCount += 1;
        assert.equal(input.persistAssessment, false, "ownership-guarded acceptance must defer persistence until ownership re-check");
        if (acceptanceRunCount === 1) {
          resolveOldAcceptanceEntered();
          await oldAcceptanceGate;
        }
        return {
          assessment: {
            status: "repairable",
            score: { coherence: 60, repetition: 80, pacing: 70, voice: 80, engagement: 70, overall: 70 },
            summary: "needs repair",
            blockingIssues: [{ severity: "high", category: "plot", code: "plot_gap", evidence: "x", fixSuggestion: "y" }],
            repairDirectives: [],
            riskTags: [],
            assetSyncRecommendation: { priority: "normal", reason: "r", requiresFullPayoffReconcile: false },
            continuePolicy: "repair_once",
          },
          score: { coherence: 60, repetition: 80, pacing: 70, voice: 80, engagement: 70, overall: 70 },
          issues: [{ severity: "high", category: "pacing", evidence: "x", fixSuggestion: "y" }],
          auditReports: [],
        };
      },
      persistAcceptanceResult: async () => {
        persistedAcceptanceCalls += 1;
      },
    },
    artifactSyncService: { syncChapterArtifacts: async () => undefined },
    plannerService: { buildNextChapterPlan: async () => null },
    agentRuntime: { finishChapterGenRun: async () => undefined },
    timelineFinalizer: { finalizeCurrentContent: async () => ({ checkpointWritten: true }) },
    lifecycleService: {
      markChapterStatus: async (_cid, status) => { statusHistory.push(status); },
    },
  });

  let streamCount = 0;
  const orchestrator = new ChapterStreamGenerationOrchestrator({
    assembler: {
      assemble: async () => ({
        novel: { id: "n1", title: "测试书" },
        chapter: { id: chapterId, order: 1, title: "第一章", content: "", status: "pending_generation" },
        contextPackage: {
          chapter: { id: chapterId, order: 1, title: "第一章", content: "" },
          openAuditIssues: [],
          pendingReviewProposalCount: 0,
          nextAction: "generate",
          chapterWriteContext: {},
        },
      }),
    },
    preparationService: { prepare: async () => undefined },
    readinessService: { assertReady: () => undefined },
    validateRequest: (input) => input,
    ensureNovelCharacters: async () => undefined,
    agentRuntime: { createChapterGenRun: async () => "run-acc" },
    contentFinalizationService: finalizationService,
    chapterWritingGraph: {
      createChapterStream: async () => {
        streamCount += 1;
        const current = streamCount;
        return {
          stream: (async function* () {
            if (current === 2) {
              await attempt2StreamGate;
            }
            yield { content: `draft-${current}` };
          })(),
          onDone: async (content) => ({ finalContent: content }),
        };
      },
    },
  });

  try {
    // 1) Start attempt 1 and wait until it is inside runAcceptanceGate
    const res1 = Object.assign(new EventEmitter(), {
      writableEnded: false, destroyed: false, closed: false,
      setHeader() {}, flushHeaders() {}, write() {}, end() { this.writableEnded = true; },
    });
    const abort1 = createResponseAbortController(res1);
    const attempt1 = (async () => {
      const { stream, onDone } = await runWithRequestAbortSignal(abort1.signal, () => (
        orchestrator.createChapterStream("n1", chapterId, {})
      ));
      await streamToSSE(res1, stream, onDone, abort1.signal);
    })();
    await oldAcceptanceEntered;

    // 2) User stops attempt 1, then immediately starts attempt 2 (stays in "generating")
    res1.destroyed = true;
    res1.closed = true;
    res1.emit("close");

    const res2 = Object.assign(new EventEmitter(), {
      writableEnded: false, destroyed: false, closed: false,
      setHeader() {}, flushHeaders() {}, write() {}, end() { this.writableEnded = true; },
    });
    const abort2 = createResponseAbortController(res2);
    const attempt2 = (async () => {
      const { stream, onDone } = await runWithRequestAbortSignal(abort2.signal, () => (
        orchestrator.createChapterStream("n1", chapterId, {})
      ));
      await streamToSSE(res2, stream, onDone, abort2.signal);
    })();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(statusHistory.at(-1), "generating");

    // 3) Old attempt 1's acceptance finally resolves — MUST NOT persist or set needs_repair!
    releaseOldAcceptance();
    await attempt1;
    abort1.dispose();

    assert.equal(persistedAcceptanceCalls, 0, "stale attempt 1 must not persist acceptance result");
    assert.equal(statusHistory.at(-1), "generating", "attempt 2's generating status must NOT be overwritten by stale attempt 1");
    assert.equal(statusHistory.includes("needs_repair"), false);

    // Cleanup attempt 2
    releaseAttempt2Stream();
    await attempt2;
    abort2.dispose();
  } finally {
    openConflictService.listOpenConflicts = originalListOpenConflicts;
  }
});

test("superseded concurrent chapter generation emits SSE error instead of false done (#509 P1-2)", async () => {
  const { EventEmitter } = require("node:events");
  const { ChapterStreamGenerationOrchestrator } = require("../dist/services/novel/runtime/ChapterStreamGenerationOrchestrator.js");

  const chapterId = "c-concurrent-sse";
  const frames1 = [];
  const frames2 = [];
  const finalizedContents = [];
  let releaseDraft1;
  const draft1Gate = new Promise((resolve) => { releaseDraft1 = resolve; });
  let streamIndex = 0;

  const orchestrator = new ChapterStreamGenerationOrchestrator({
    assembler: {
      assemble: async () => ({
        novel: { id: "n1", title: "测试书" },
        chapter: { id: chapterId, order: 1, title: "第一章", content: "", status: "pending_generation" },
        contextPackage: { chapterWriteContext: {} },
      }),
    },
    preparationService: { prepare: async () => undefined },
    readinessService: { assertReady: () => undefined },
    validateRequest: (input) => input,
    ensureNovelCharacters: async () => undefined,
    agentRuntime: { createChapterGenRun: async () => "run-conc" },
    contentFinalizationService: {
      markChapterStatus: async () => undefined,
      finalizeChapterContent: async (input) => {
        await input.assertExecutionOwnership?.();
        finalizedContents.push(input.content);
        return { finalContent: input.content, runtimePackage: { audit: { hasBlockingIssues: false } } };
      },
    },
    chapterWritingGraph: {
      createChapterStream: async () => {
        streamIndex += 1;
        const idx = streamIndex;
        return {
          stream: (async function* () {
            if (idx === 1) {
              await draft1Gate;
            }
            yield { content: `draft ${idx}` };
          })(),
          onDone: async (content) => ({ finalContent: content }),
        };
      },
    },
  });

  const res1 = Object.assign(new EventEmitter(), {
    writableEnded: false, destroyed: false, closed: false,
    setHeader() {}, flushHeaders() {},
    write(raw) { frames1.push(String(raw)); },
    end() { this.writableEnded = true; },
  });
  const res2 = Object.assign(new EventEmitter(), {
    writableEnded: false, destroyed: false, closed: false,
    setHeader() {}, flushHeaders() {},
    write(raw) { frames2.push(String(raw)); },
    end() { this.writableEnded = true; },
  });

  const abort1 = createResponseAbortController(res1);
  const run1 = (async () => {
    const { stream, onDone } = await runWithRequestAbortSignal(abort1.signal, () => (
      orchestrator.createChapterStream("n1", chapterId, {})
    ));
    await streamToSSE(res1, stream, onDone, abort1.signal);
  })();
  await new Promise((resolve) => setTimeout(resolve, 20));

  // Second concurrent generation starts and finishes while first is still connected
  const abort2 = createResponseAbortController(res2);
  const { stream: s2, onDone: d2 } = await runWithRequestAbortSignal(abort2.signal, () => (
    orchestrator.createChapterStream("n1", chapterId, {})
  ));
  await streamToSSE(res2, s2, d2, abort2.signal);
  abort2.dispose();

  // First generation finishes streaming while its client is still connected
  releaseDraft1();
  await run1;
  abort1.dispose();

  assert.deepEqual(finalizedContents, ["draft 2"]);
  assert.match(frames2.join("\n"), /"type":"done"/);
  assert.match(frames1.join("\n"), /"type":"error"/, "superseded request must emit SSE error");
  assert.doesNotMatch(frames1.join("\n"), /"type":"done"/, "superseded unsaved request must NEVER emit false done");
});

test("superseded attempt cannot persist draft inside ChapterWritingGraph.onDone while newer attempt saves cleanly (#509 P1-1)", async () => {
  const { EventEmitter } = require("node:events");
  const { ChapterStreamGenerationOrchestrator } = require("../dist/services/novel/runtime/ChapterStreamGenerationOrchestrator.js");
  const { ChapterWritingGraph } = require("../dist/services/novel/chapterWritingGraph.js");

  const chapterId = "c-superseded-write";
  let persistedContent = "";
  let persistCalls = 0;
  let attemptIdx = 0;
  let resolveOldInContinuity;
  const oldInContinuity = new Promise((resolve) => { resolveOldInContinuity = resolve; });
  let releaseOldContinuity;
  const oldContinuityGate = new Promise((resolve) => { releaseOldContinuity = resolve; });
  const frames1 = [];
  const frames2 = [];

  const graph = new ChapterWritingGraph({
    enforceOpeningDiversity: async (_n, _o, _t, content) => {
      if (content === "draft-1") {
        resolveOldInContinuity();
        await oldContinuityGate;
      }
      return { content, rewritten: false, maxSimilarity: 0 };
    },
    saveDraftAndArtifacts: async (_n, _c, content, _state, saveOpts) => {
      await saveOpts?.assertExecutionOwnership?.();
      persistCalls += 1;
      persistedContent = content;
    },
    logInfo: () => undefined,
    logWarn: () => undefined,
  });

  const writerClient = {
    async stream() {
      attemptIdx += 1;
      const idx = attemptIdx;
      return (async function* () {
        yield { content: `draft-${idx}` };
      })();
    },
    async invoke() { return { content: "ok" }; },
    async batch() { return []; },
  };

  const orchestrator = new ChapterStreamGenerationOrchestrator({
    assembler: {
      assemble: async () => ({
        novel: { id: "n1", title: "测试书" },
        chapter: { id: chapterId, order: 1, title: "第一章", content: persistedContent, status: "pending_generation" },
        contextPackage: {
          chapter: { id: chapterId, order: 1, title: "第一章", content: persistedContent, targetWordCount: null },
          continuation: { enabled: false, sourceTitle: "", segments: [] },
          chapterWriteContext: createMinimalChapterWriteContext(),
        },
      }),
    },
    preparationService: { prepare: async () => undefined },
    readinessService: { assertReady: () => undefined },
    validateRequest: (input) => input,
    ensureNovelCharacters: async () => undefined,
    agentRuntime: { createChapterGenRun: async () => "run-write-fence" },
    contentFinalizationService: {
      markChapterStatus: async () => undefined,
      finalizeChapterContent: async (input) => {
        await input.assertExecutionOwnership?.();
        return { finalContent: input.content, runtimePackage: { audit: { hasBlockingIssues: false } } };
      },
    },
    chapterWritingGraph: graph,
  });

  promptRunner.setPromptRunnerLLMFactoryForTests(async () => writerClient);
  try {
    const res1 = Object.assign(new EventEmitter(), {
      writableEnded: false, destroyed: false, closed: false,
      setHeader() {}, flushHeaders() {},
      write(raw) { frames1.push(String(raw)); },
      end() { this.writableEnded = true; },
    });
    const abort1 = createResponseAbortController(res1);
    const run1 = (async () => {
      const { stream, onDone } = await runWithRequestAbortSignal(abort1.signal, () => (
        orchestrator.createChapterStream("n1", chapterId, {})
      ));
      await streamToSSE(res1, stream, onDone, abort1.signal);
    })();
    await oldInContinuity;

    // Start attempt 2 while attempt 1 is paused inside continuityNode before saving
    const res2 = Object.assign(new EventEmitter(), {
      writableEnded: false, destroyed: false, closed: false,
      setHeader() {}, flushHeaders() {},
      write(raw) { frames2.push(String(raw)); },
      end() { this.writableEnded = true; },
    });
    const abort2 = createResponseAbortController(res2);
    const run2 = (async () => {
      const { stream, onDone } = await runWithRequestAbortSignal(abort2.signal, () => (
        orchestrator.createChapterStream("n1", chapterId, {})
      ));
      await streamToSSE(res2, stream, onDone, abort2.signal);
    })();

    // Unblock attempt 1 while attempt 2 is active — attempt 1 MUST NOT save draft-1!
    releaseOldContinuity();
    await Promise.all([run1, run2]);
    abort1.dispose();
    abort2.dispose();

    assert.equal(persistCalls, 1, "only attempt 2 may persist draft content");
    assert.equal(persistedContent, "draft-2", "superseded attempt 1 must never write draft-1 to DB");
    assert.match(frames1.join("\n"), /"type":"error"/);
    assert.match(frames2.join("\n"), /"type":"done"/);
  } finally {
    promptRunner.setPromptRunnerLLMFactoryForTests(undefined);
  }
});

test("empty-content retry respects attempt ownership and post-save acceptance stop restores pending_review (#509 P1-2 & P2-1)", async () => {
  const { EventEmitter } = require("node:events");
  const { ChapterStreamGenerationOrchestrator } = require("../dist/services/novel/runtime/ChapterStreamGenerationOrchestrator.js");

  // Case A (P1-2): stale empty-content retry failing must NOT overwrite attempt 2's generating status
  const retryChapterId = "c-empty-retry-race";
  const retryStatuses = [];
  let retryAttempt = 0;
  let resolveRetryInFlight;
  const retryInFlight = new Promise((resolve) => { resolveRetryInFlight = resolve; });
  let releaseRetry;
  const retryGate = new Promise((resolve) => { releaseRetry = resolve; });
  let releaseAttempt2;
  const attempt2Gate = new Promise((resolve) => { releaseAttempt2 = resolve; });

  const retryOrchestrator = new ChapterStreamGenerationOrchestrator({
    assembler: {
      assemble: async () => ({
        novel: { id: "n1", title: "测试书" },
        chapter: { id: retryChapterId, order: 1, title: "第一章", content: "", status: "pending_generation" },
        contextPackage: { chapterWriteContext: {} },
      }),
    },
    preparationService: { prepare: async () => undefined },
    readinessService: { assertReady: () => undefined },
    validateRequest: (input) => input,
    ensureNovelCharacters: async () => undefined,
    agentRuntime: { createChapterGenRun: async () => "run-retry" },
    contentFinalizationService: {
      markChapterStatus: async (_cid, status) => { retryStatuses.push(status); },
      finalizeChapterContent: async (input) => {
        await input.assertExecutionOwnership?.();
        return { finalContent: input.content, runtimePackage: { audit: { hasBlockingIssues: false } } };
      },
    },
    chapterWritingGraph: {
      createChapterStream: async (input) => {
        retryAttempt += 1;
        const idx = retryAttempt;
        return {
          stream: (async function* () {
            if (idx === 1) {
              yield { content: "" };
            } else if (idx === 2) {
              // Empty retry of attempt 1
              resolveRetryInFlight();
              await retryGate;
              yield { content: "" };
            } else {
              // Attempt 2
              await attempt2Gate;
              yield { content: "attempt-2-prose" };
            }
          })(),
          onDone: async (content, doneOpts) => {
            await doneOpts?.assertExecutionOwnership?.();
            await input.options?.assertExecutionOwnership?.();
            return { finalContent: content };
          },
        };
      },
    },
  });

  const r1 = Object.assign(new EventEmitter(), {
    writableEnded: false, destroyed: false, closed: false,
    setHeader() {}, flushHeaders() {}, write() {}, end() { this.writableEnded = true; },
  });
  const a1 = createResponseAbortController(r1);
  const run1 = (async () => {
    const { stream, onDone } = await runWithRequestAbortSignal(a1.signal, () => (
      retryOrchestrator.createChapterStream("n1", retryChapterId, {})
    ));
    await streamToSSE(r1, stream, onDone, a1.signal);
  })();
  await retryInFlight;

  const r2 = Object.assign(new EventEmitter(), {
    writableEnded: false, destroyed: false, closed: false,
    setHeader() {}, flushHeaders() {}, write() {}, end() { this.writableEnded = true; },
  });
  const a2 = createResponseAbortController(r2);
  const run2 = (async () => {
    const { stream, onDone } = await runWithRequestAbortSignal(a2.signal, () => (
      retryOrchestrator.createChapterStream("n1", retryChapterId, {})
    ));
    await streamToSSE(r2, stream, onDone, a2.signal);
  })();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(retryStatuses.at(-1), "generating");

  // Unblock stale empty retry — it must NOT reset status to pending_generation while attempt 2 is generating
  releaseRetry();
  await run1;
  a1.dispose();
  assert.equal(retryStatuses.at(-1), "generating", "stale empty retry failure must not overwrite attempt 2's generating status");

  releaseAttempt2();
  await run2;
  a2.dispose();

  // Case B (P2-1): blank chapter saves draft, then user stops during acceptance -> recovers to pending_review (NOT pending_generation)
  const postSaveStatuses = [];
  let resolveInAcceptance;
  const inAcceptance = new Promise((resolve) => { resolveInAcceptance = resolve; });
  let releaseAcceptance;
  const acceptanceGate = new Promise((resolve) => { releaseAcceptance = resolve; });

  const postSaveOrchestrator = new ChapterStreamGenerationOrchestrator({
    assembler: {
      assemble: async () => ({
        novel: { id: "n1", title: "测试书" },
        chapter: { id: "c-post-save-stop", order: 1, title: "第一章", content: "", status: "pending_generation" },
        contextPackage: { chapterWriteContext: {} },
      }),
    },
    preparationService: { prepare: async () => undefined },
    readinessService: { assertReady: () => undefined },
    validateRequest: (input) => input,
    ensureNovelCharacters: async () => undefined,
    agentRuntime: { createChapterGenRun: async () => "run-ps" },
    contentFinalizationService: {
      markChapterStatus: async (_cid, status) => { postSaveStatuses.push(status); },
      finalizeChapterContent: async (input) => {
        resolveInAcceptance();
        await acceptanceGate;
        await input.assertExecutionOwnership?.();
        return { finalContent: input.content, runtimePackage: { audit: { hasBlockingIssues: false } } };
      },
    },
    chapterWritingGraph: {
      createChapterStream: async () => ({
        stream: (async function* () { yield { content: "已落库的新草稿正文" }; })(),
        onDone: async (content) => ({ finalContent: content }),
      }),
    },
  });

  const r3 = Object.assign(new EventEmitter(), {
    writableEnded: false, destroyed: false, closed: false,
    setHeader() {}, flushHeaders() {}, write() {}, end() { this.writableEnded = true; },
  });
  const a3 = createResponseAbortController(r3);
  const run3 = (async () => {
    const { stream, onDone } = await runWithRequestAbortSignal(a3.signal, () => (
      postSaveOrchestrator.createChapterStream("n1", "c-post-save-stop", {})
    ));
    await streamToSSE(r3, stream, onDone, a3.signal);
  })();
  await inAcceptance;
  r3.destroyed = true;
  r3.closed = true;
  r3.emit("close");
  releaseAcceptance();
  await run3;
  a3.dispose();

  assert.deepEqual(
    postSaveStatuses,
    ["generating", "pending_review"],
    "stopping after draft is already persisted must recover to pending_review instead of pending_generation",
  );
});

test("streamTextPrompt connection-setup timeout releases concurrency-1 limiter permit and closes late stream", async () => {
  let startedCalls = 0;
  let resolveHungConnect;
  let lateIteratorClosed = 0;
  const rawClient = {
    async stream() {
      startedCalls += 1;
      if (startedCalls === 1) {
        // Ignore signal and hang during connection setup until manually unblocked later
        return await new Promise((resolve) => { resolveHungConnect = resolve; });
      }
      return (async function* () {
        yield { content: `ok-${startedCalls}` };
      })();
    },
    async invoke() { return { content: "ok" }; },
    async batch() { return []; },
  };
  const limitedClient = attachLLMRequestLimiter(rawClient, {
    provider: "openai",
    model: `connect-hang-release-${Date.now()}`,
    concurrencyLimit: 1,
  });
  const writerInput = { novelTitle: "测试书", chapterOrder: 1, chapterTitle: "测试章" };

  promptRunner.setPromptRunnerLLMFactoryForTests(async () => limitedClient);
  try {
    await assert.rejects(
      () => promptRunner.streamTextPrompt({
        asset: chapterWriterPrompt,
        promptInput: writerInput,
        options: { idleTimeoutMs: 30 },
      }),
      (error) => error.name === "TimeoutError",
    );

    // 2nd and 3rd requests must acquire permit and succeed even while 1st connection is still hung
    for (const expected of ["ok-2", "ok-3"]) {
      const run = await promptRunner.streamTextPrompt({
        asset: chapterWriterPrompt,
        promptInput: writerInput,
      });
      const chunks = [];
      for await (const chunk of run.stream) {
        chunks.push(chunk.content);
      }
      assert.deepEqual(chunks, [expected]);
    }
    assert.equal(startedCalls, 3);

    // Unblock late connection from request 1 and confirm it is cleaned up automatically
    resolveHungConnect({
      [Symbol.asyncIterator]() {
        return {
          next: async () => ({ done: true, value: undefined }),
          return: async () => { lateIteratorClosed += 1; return { done: true, value: undefined }; },
        };
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(lateIteratorClosed, 1, "late connection stream must be closed automatically");
  } finally {
    promptRunner.setPromptRunnerLLMFactoryForTests(undefined);
  }
});

test("createLlmLiveRetryMessage preserves retry countdown and attempt parameters for i18n (#506)", () => {
  assert.deepEqual(
    createLlmLiveRetryMessage({ seconds: 2, attempt: 2, maxAttempts: 3 }),
    {
      key: "liveExecution:presentation.systemRetrying",
      params: { seconds: 2, attempt: 2, maxAttempts: 3 },
    },
  );
});

test("stream disconnect right after step.done recovers chapter status instead of leaving generating stuck (#509 review)", async () => {
  const { EventEmitter } = require("node:events");
  const { ChapterStreamGenerationOrchestrator } = require("../dist/services/novel/runtime/ChapterStreamGenerationOrchestrator.js");

  const statuses = [];
  let onDoneCalled = false;
  const res = Object.assign(new EventEmitter(), {
    writableEnded: false,
    destroyed: false,
    closed: false,
    setHeader() {},
    flushHeaders() {},
    write() {},
    end() { this.writableEnded = true; },
  });
  const abortHandle = createResponseAbortController(res);

  const orchestrator = new ChapterStreamGenerationOrchestrator({
    assembler: {
      assemble: async () => ({
        novel: { id: "n1", title: "测试书" },
        chapter: { id: "c-done-disconnect", order: 1, title: "第一章", content: "", status: "pending_generation" },
        contextPackage: { chapterWriteContext: {} },
      }),
    },
    preparationService: { prepare: async () => undefined },
    readinessService: { assertReady: () => undefined },
    validateRequest: (input) => input,
    ensureNovelCharacters: async () => undefined,
    agentRuntime: { createChapterGenRun: async () => "run-done-disconnect" },
    contentFinalizationService: {
      markChapterStatus: async (_cid, status) => { statuses.push(status); },
      finalizeChapterContent: async () => {
        onDoneCalled = true;
        return { finalContent: "ok", runtimePackage: { audit: { hasBlockingIssues: false } } };
      },
    },
    chapterWritingGraph: {
      createChapterStream: async () => ({
        stream: {
          [Symbol.asyncIterator]() {
            let emitted = false;
            return {
              async next() {
                if (!emitted) {
                  emitted = true;
                  return { done: false, value: { content: "一段正文" } };
                }
                // Simulate client closing in the exact window where step.done resolves before onDone starts
                res.destroyed = true;
                res.closed = true;
                res.emit("close");
                return { done: true, value: undefined };
              },
              async return() {
                return { done: true, value: undefined };
              },
            };
          },
        },
        onDone: async () => {
          onDoneCalled = true;
          return { finalContent: "一段正文" };
        },
      }),
    },
  });

  try {
    const { stream, onDone } = await runWithRequestAbortSignal(abortHandle.signal, () => (
      orchestrator.createChapterStream("n1", "c-done-disconnect", {})
    ));
    await streamToSSE(res, stream, onDone, abortHandle.signal);
  } finally {
    abortHandle.dispose();
  }

  assert.equal(onDoneCalled, false, "onDone must not run after client disconnect");
  assert.deepEqual(
    statuses,
    ["generating", "pending_generation"],
    "disconnecting right as step.done arrives must still recover status out of generating",
  );
});

test("disconnect after needs_repair commit preserves needs_repair and writeAcceptedFacts does not swallow ownership errors (#509 review)", async () => {
  const { EventEmitter } = require("node:events");
  const { ChapterStreamGenerationOrchestrator } = require("../dist/services/novel/runtime/ChapterStreamGenerationOrchestrator.js");
  const { ChapterContentFinalizationService } = require("../dist/services/novel/runtime/ChapterContentFinalizationService.js");
  const { novelEventBus } = require("../dist/events/publisher.js");

  // Part A: once needs_repair is committed, subsequent client disconnect must NOT overwrite it to pending_review
  const statuses = [];
  const res = Object.assign(new EventEmitter(), {
    writableEnded: false,
    destroyed: false,
    closed: false,
    setHeader() {},
    flushHeaders() {},
    write() {},
    end() { this.writableEnded = true; },
  });
  const abortHandle = createResponseAbortController(res);

  const orchestrator = new ChapterStreamGenerationOrchestrator({
    assembler: {
      assemble: async () => ({
        novel: { id: "n1", title: "测试书" },
        chapter: { id: "c-needs-repair-disconnect", order: 1, title: "第一章", content: "", status: "pending_generation" },
        contextPackage: { chapterWriteContext: {} },
      }),
    },
    preparationService: { prepare: async () => undefined },
    readinessService: { assertReady: () => undefined },
    validateRequest: (input) => input,
    ensureNovelCharacters: async () => undefined,
    agentRuntime: { createChapterGenRun: async () => "run-needs-repair" },
    contentFinalizationService: {
      markChapterStatus: async (_cid, status) => { statuses.push(status); },
      finalizeChapterContent: async (input) => {
        statuses.push("needs_repair");
        input.onTerminalStatusCommitted?.();
        // Client disconnects right after needs_repair has been persisted
        res.destroyed = true;
        res.closed = true;
        res.emit("close");
        return { finalContent: input.content, runtimePackage: { audit: { hasBlockingIssues: true } } };
      },
    },
    chapterWritingGraph: {
      createChapterStream: async () => ({
        stream: (async function* () { yield { content: "有缺口的草稿正文" }; })(),
        onDone: async (content) => ({ finalContent: content }),
      }),
    },
  });

  try {
    const { stream, onDone } = await runWithRequestAbortSignal(abortHandle.signal, () => (
      orchestrator.createChapterStream("n1", "c-needs-repair-disconnect", {})
    ));
    await streamToSSE(res, stream, onDone, abortHandle.signal);
  } finally {
    abortHandle.dispose();
  }

  assert.deepEqual(
    statuses,
    ["generating", "needs_repair"],
    "disconnecting after needs_repair terminal commit must not revert status to pending_review",
  );

  // Part B: ownership error before writeAcceptedFacts must propagate instead of being swallowed and emitting chapter:finalized
  let ownershipCalls = 0;
  let finalizedEmitted = false;
  const originalEmit = novelEventBus.emit.bind(novelEventBus);
  novelEventBus.emit = async (event) => {
    if (event?.type === "chapter:finalized" && event?.payload?.chapterId === "c-fact-ownership") {
      finalizedEmitted = true;
    }
    return originalEmit(event);
  };
  try {
    const finalizer = new ChapterContentFinalizationService({
      qualityGateService: { runAcceptanceGate: async () => { throw new Error("unused"); } },
      artifactSyncService: { syncChapterArtifacts: async () => ({ status: "completed", contentHash: "h", completedArtifacts: [] }) },
      plannerService: {},
      agentRuntime: { finishChapterGenRun: async () => undefined },
      timelineFinalizer: { finalizeCurrentContent: async () => ({ checkpointWritten: true }) },
      lifecycleService: { markChapterStatus: async () => undefined },
    });

    await assert.rejects(
      () => finalizer.commitFinalizedChapterContent({
        novelId: "n1",
        chapterId: "c-fact-ownership",
        request: {},
        contextPackage: { chapter: { order: 1 }, chapterWriteContext: { obligationContract: { mustHitNow: ["义务1"] } } },
        runId: null,
        startMs: null,
        deferTimelineFinalization: true,
        deferArtifactBackgroundSync: false,
        evaluation: {
          finalContent: "正文",
          needsRepair: false,
          runtimePackage: { audit: { hasBlockingIssues: false }, obligationCoverage: { status: "satisfied", missing: [], summary: "ok" } },
        },
        assertExecutionOwnership: async () => {
          ownershipCalls += 1;
          if (ownershipCalls >= 3) {
            const err = new Error("superseded");
            err.code = "CHAPTER_STREAM_SUPERSEDED";
            throw err;
          }
        },
      }),
      (error) => error?.code === "CHAPTER_STREAM_SUPERSEDED",
    );
    assert.equal(finalizedEmitted, false, "superseded commit must not emit chapter:finalized");
  } finally {
    novelEventBus.emit = originalEmit;
  }
});

test("queue budget: streamTextPrompt waits beyond idle and total limits then enforces idle on the actual stream", async (t) => {
  const client = attachLLMRequestLimiter({
    async invoke() { await new Promise((resolve) => setTimeout(resolve, 170)); },
    async stream() {
      return (async function* () {
        yield { content: "已开始" };
        await new Promise(() => {});
      })();
    },
  }, { provider: "openai", model: t.name, concurrencyLimit: 1 });
  promptRunner.setPromptRunnerLLMFactoryForTests(async () => client);
  t.after(() => promptRunner.setPromptRunnerLLMFactoryForTests(undefined));
  const holder = client.invoke("hold");
  const result = await promptRunner.streamTextPrompt({
    asset: chapterWriterPrompt,
    promptInput: { novelTitle: "测试书", chapterOrder: 1, chapterTitle: "测试章" },
    options: { idleTimeoutMs: 60, timeoutMs: 120 },
  });
  const complete = assert.rejects(result.complete, { name: "TimeoutError" });
  const chunks = [];
  await assert.rejects(async () => {
    for await (const chunk of result.stream) chunks.push(chunk.content);
  }, { name: "TimeoutError" });
  assert.deepEqual(chunks, ["已开始"]);
  await Promise.all([holder, complete]);
});

test("queue budget: streamStructuredPrompt admits a queued stream without starting a fallback", async (t) => {
  const client = attachLLMRequestLimiter({
    async invoke() { await new Promise((resolve) => setTimeout(resolve, 160)); },
    async stream() { return (async function* () { yield { content: "{" }; yield { content: "}" }; })(); },
  }, { provider: "openai", model: t.name, concurrencyLimit: 1 });
  promptRunner.setPromptRunnerLLMFactoryForTests(async () => client);
  t.after(() => promptRunner.setPromptRunnerLLMFactoryForTests(undefined));
  const holder = client.invoke("hold");
  const result = await promptRunner.streamStructuredPrompt({
    asset: genreTreePrompt, promptInput: { prompt: "都市异能", retry: false, forceJson: true },
    options: { idleTimeoutMs: 60, timeoutMs: 120 },
  });
  const chunks = [];
  for await (const chunk of result.stream) {
    chunks.push(chunk.content);
    break;
  }
  assert.deepEqual(chunks, ["{"]);
  await assert.rejects(result.complete, { name: "AbortError" });
  await holder;
});

test("getActiveEnforcedSilentTimeoutMs and shouldDisableDefaultTransportTimeouts track nested timeout guards accurately", async () => {
  assert.equal(DEFAULT_TRANSPORT_HEADERS_BODY_TIMEOUT_MS, 300_000);
  assert.equal(getActiveEnforcedSilentTimeoutMs(), null);
  assert.equal(shouldDisableDefaultTransportTimeouts(null), false);
  assert.equal(shouldDisableDefaultTransportTimeouts(undefined), false);
  assert.equal(shouldDisableDefaultTransportTimeouts(0), false);
  assert.equal(shouldDisableDefaultTransportTimeouts(-1), false);
  assert.equal(shouldDisableDefaultTransportTimeouts(Number.NaN), false);
  assert.equal(shouldDisableDefaultTransportTimeouts(Number.POSITIVE_INFINITY), false);
  assert.equal(shouldDisableDefaultTransportTimeouts(90_000), false);
  assert.equal(shouldDisableDefaultTransportTimeouts(180_000), false);
  assert.equal(shouldDisableDefaultTransportTimeouts(300_000), false);
  assert.equal(shouldDisableDefaultTransportTimeouts(480_000), true);

  await runWithEnforcedTimeout({
    label: "default-90s",
    idleTimeoutMs: 90_000,
    timeoutMs: 180_000,
    run: async () => {
      assert.equal(getActiveEnforcedSilentTimeoutMs(), 90_000);
      assert.equal(shouldDisableDefaultTransportTimeouts(getActiveEnforcedSilentTimeoutMs()), false);
    },
  });

  await runWithEnforcedTimeout({
    label: "total-only-600s",
    timeoutMs: 600_000,
    run: async () => {
      assert.equal(getActiveEnforcedSilentTimeoutMs(), 600_000);
      assert.equal(shouldDisableDefaultTransportTimeouts(getActiveEnforcedSilentTimeoutMs()), true);
    },
  });

  const signalOnly = new AbortController();
  await runWithEnforcedTimeout({
    label: "signal-only",
    signal: signalOnly.signal,
    run: async () => {
      assert.equal(getActiveEnforcedSilentTimeoutMs(), null);
      assert.equal(shouldDisableDefaultTransportTimeouts(getActiveEnforcedSilentTimeoutMs()), false);
    },
  });

  await runWithEnforcedTimeout({
    label: "outer-market-radar",
    idleTimeoutMs: 480_000,
    timeoutMs: 900_000,
    run: async () => {
      assert.equal(getActiveEnforcedSilentTimeoutMs(), 480_000);
      assert.equal(shouldDisableDefaultTransportTimeouts(getActiveEnforcedSilentTimeoutMs()), true);

      // Inner guard with signal only inherits the outer 480s limit.
      await runWithEnforcedTimeout({
        label: "inner-signal-only",
        signal: signalOnly.signal,
        run: async () => {
          assert.equal(getActiveEnforcedSilentTimeoutMs(), 480_000);
          assert.equal(shouldDisableDefaultTransportTimeouts(getActiveEnforcedSilentTimeoutMs()), true);
        },
      });

      // Inner guard with a tighter 120s budget caps the effective silent wait below 300s.
      await runWithEnforcedTimeout({
        label: "inner-tight",
        timeoutMs: 120_000,
        run: async () => {
          assert.equal(getActiveEnforcedSilentTimeoutMs(), 120_000);
          assert.equal(shouldDisableDefaultTransportTimeouts(getActiveEnforcedSilentTimeoutMs()), false);
        },
      });
    },
  });
});
