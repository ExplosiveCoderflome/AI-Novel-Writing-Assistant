const test = require("node:test");
const assert = require("node:assert/strict");

const {
  DEFAULT_LLM_REQUEST_TIMEOUT_MS,
  DEFAULT_LLM_STREAM_IDLE_TIMEOUT_MS,
  createStreamTimeoutController,
  resolveDefaultLlmRequestTimeoutMs,
  resolveDefaultStreamIdleTimeoutMs,
  runWithEnforcedTimeout,
} = require("../dist/llm/invokeTimeout.js");
const { attachLLMRequestLimiter } = require("../dist/llm/requestLimiter.js");
const { streamToSSE } = require("../dist/llm/streaming.js");
const promptRunner = require("../dist/prompting/core/promptRunner.js");
const { chapterWriterPrompt } = require("../dist/prompting/prompts/novel/chapterWriter.prompts.js");
const { genreTreePrompt } = require("../dist/prompting/prompts/genre/genre.prompts.js");
const { createLlmLiveRetryMessage } = require("@ai-novel/shared/types/llmLive");

test("default LLM request and stream idle timeouts provide safe non-empty defaults and honor explicit overrides (#500)", () => {
  assert.equal(resolveDefaultLlmRequestTimeoutMs(undefined), DEFAULT_LLM_REQUEST_TIMEOUT_MS);
  assert.equal(resolveDefaultLlmRequestTimeoutMs(45_000), 45_000);
  assert.equal(resolveDefaultStreamIdleTimeoutMs(undefined), DEFAULT_LLM_STREAM_IDLE_TIMEOUT_MS);
  assert.equal(resolveDefaultStreamIdleTimeoutMs(600_000), 600_000);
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
