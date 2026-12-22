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
