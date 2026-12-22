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
const promptRunner = require("../dist/prompting/core/promptRunner.js");
const { chapterWriterPrompt } = require("../dist/prompting/prompts/novel/chapterWriter.prompts.js");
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

test("createLlmLiveRetryMessage preserves retry countdown and attempt parameters for i18n (#506)", () => {
  assert.deepEqual(
    createLlmLiveRetryMessage({ seconds: 2, attempt: 2, maxAttempts: 3 }),
    {
      key: "liveExecution:presentation.systemRetrying",
      params: { seconds: 2, attempt: 2, maxAttempts: 3 },
    },
  );
});
