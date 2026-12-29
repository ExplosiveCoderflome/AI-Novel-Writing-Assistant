// The quality gate starts with an empty database. Load a private schema before Prisma imports.
require("../scripts/testing/sqlite-preload.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { setImmediate: flush } = require("node:timers/promises");

const fixtures = require("./fixtures/modelCompatibility.json");
const factory = require("../dist/llm/factory.js");
const { attachLLMRequestLimiter } = require("../dist/llm/requestLimiter");
const { createStreamTimeoutController, runWithEnforcedTimeout } = require("../dist/llm/invokeTimeout");
const { probeModel } = require("../dist/llm/compatibility/probing.js");
const { resolveProviderReasoningBehavior } = require("../dist/llm/reasoning.js");

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const stream = async function* (chunks) {
  for (const chunk of chunks) yield chunk;
};
const identity = (name) => ({
  provider: "custom_" + name,
  model: name,
  baseURL: "https://fixture.invalid/v1",
});

function limited(t, handlers) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  return attachLLMRequestLimiter({
    invoke: handlers.invoke ?? (async () => ({ content: "" })),
    stream: handlers.stream,
    batch: async () => [],
  }, {
    provider: "openai",
    model: t.name,
    concurrencyLimit: 1,
  });
}

function mockLimitedProbeClient(t, client) {
  const originalResolve = factory.resolveLLMClientOptions;
  const originalCreate = factory.createLLMFromResolvedOptions;
  t.after(() => {
    factory.resolveLLMClientOptions = originalResolve;
    factory.createLLMFromResolvedOptions = originalCreate;
  });
  factory.resolveLLMClientOptions = async (provider, options = {}) => ({
    provider,
    providerName: provider,
    model: options.model,
    baseURL: options.baseURL,
    temperature: 0.2,
    authMode: "none",
    concurrencyLimit: 1,
    requestIntervalMs: 0,
    requestProtocol: "openai_compatible",
    structuredStrategy: options.structuredStrategy,
    executionMode: options.executionMode ?? "plain",
    maxTokens: options.maxTokens,
    reasoningEnabled: options.reasoningEnabled ?? false,
    ...resolveProviderReasoningBehavior({
      provider,
      model: options.model,
      baseURL: options.baseURL,
      reasoningEnabled: options.reasoningEnabled ?? false,
    }),
  });
  factory.createLLMFromResolvedOptions = () => client;
}

// Node's native AbortSignal.timeout is not driven by t.mock.timers. Replace it
// with a setTimeout-based abort so fake time advances the old probe deadline.
function installMockableAbortSignalTimeout(t) {
  const original = AbortSignal.timeout;
  AbortSignal.timeout = (ms) => {
    const controller = new AbortController();
    const timeoutError = new Error(`The operation was aborted due to timeout after ${ms}ms`);
    timeoutError.name = "TimeoutError";
    setTimeout(() => {
      controller.abort(timeoutError);
    }, ms);
    return controller.signal;
  };
  t.after(() => {
    AbortSignal.timeout = original;
  });
}

// Documents the pre-fix failure: a 20s deadline without runWithQueuePause expires
// during a longer concurrency-1 queue wait before the provider stream starts.
test("without runWithQueuePause a 20s deadline expires during a 25s concurrency-1 queue", async (t) => {
  const client = limited(t, {
    async invoke() {
      await delay(25_000);
      return { content: "" };
    },
    async stream(_messages, options) {
      options?.signal?.throwIfAborted?.();
      return stream(fixtures.ok);
    },
  });
  const holder = client.invoke("hold");
  const guard = createStreamTimeoutController({ label: "compat_probe", timeoutMs: 20_000 });
  try {
    // Intentionally omit runWithQueuePause so the deadline keeps ticking in queue.
    const queued = guard.raceWithTimeout(client.stream([], { signal: guard.signal }));
    await flush();
    t.mock.timers.tick(20_000);
    await flush();
    await assert.rejects(queued, { name: "TimeoutError" });
  } finally {
    guard.dispose();
  }
  t.mock.timers.tick(5_000);
  await flush();
  await holder;
});

// Mirrors probe's fixed path: pause the deadline while acquiring, then stream.
test("runWithQueuePause lets a 20s deadline survive a 25s concurrency-1 queue", async (t) => {
  const client = limited(t, {
    async invoke() {
      await delay(25_000);
      return { content: "" };
    },
    async stream(_messages, options) {
      options?.signal?.throwIfAborted?.();
      return stream(fixtures.ok);
    },
  });
  const holder = client.invoke("hold");
  const result = runWithEnforcedTimeout({
    label: "compat_probe",
    timeoutMs: 20_000,
    run: async (signal) => {
      const opened = await client.stream([], { signal });
      const chunks = [];
      for await (const chunk of opened) chunks.push(chunk);
      return chunks.length;
    },
  });
  await flush();
  t.mock.timers.tick(25_000);
  await flush();
  assert.equal(await result, 1);
  await holder;
});

// End-to-end: probeModel must not time out solely because it waited for a slot.
// installMockableAbortSignalTimeout makes a reverted AbortSignal.timeout(20000)
// probe fail under fake timers (native AbortSignal.timeout would not).
test("probeModel does not consume its 20s timeout while queued behind concurrency-1", async (t) => {
  installMockableAbortSignalTimeout(t);
  const input = identity("probe-queue-budget");
  const client = limited(t, {
    async invoke() {
      await delay(25_000);
      return { content: "" };
    },
    async stream(_messages, options) {
      options?.signal?.throwIfAborted?.();
      return stream(options.tools ? fixtures.tool : fixtures.ok);
    },
  });
  mockLimitedProbeClient(t, client);

  const holder = client.invoke("hold");
  const probing = probeModel(input, { allowNetwork: true, requestDelayMs: 0 });
  await flush();
  t.mock.timers.tick(25_000);
  await flush();
  const result = await probing;
  await holder;
  assert.deepEqual(result.structuredModes, ["json_schema", "json_object", "tool_calling", "prompt_only"]);
  assert.deepEqual(result.failedModes, []);
});
