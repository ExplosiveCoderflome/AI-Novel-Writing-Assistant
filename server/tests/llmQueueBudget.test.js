const test = require("node:test");
const assert = require("node:assert/strict");
const { getEventListeners } = require("node:events");
const { setImmediate: flush } = require("node:timers/promises");
const { attachLLMRequestLimiter } = require("../dist/llm/requestLimiter");
const { attachLLMRequestGuard } = require("../dist/llm/requestGuard");
const { runWithEnforcedTimeout } = require("../dist/llm/invokeTimeout");

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const never = () => new Promise(() => {});
function limited(t, invoke) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  return attachLLMRequestLimiter({ invoke, stream: never, batch: never }, {
    provider: "openai", model: t.name, concurrencyLimit: 1,
  });
}
function invoke(client, id, options = {}) {
  return runWithEnforcedTimeout({
    timeoutMs: 120, idleTimeoutMs: 80, ...options,
    run: (signal) => client.invoke(id, { signal }),
  });
}

test("queue budget: four 45ms calls survive a 135ms single-slot wait with 80/120ms limits", async (t) => {
  let active = 0;
  let peak = 0;
  const client = limited(t, async (id) => {
    peak = Math.max(peak, ++active);
    await delay(45);
    active--;
    return id;
  });
  const calls = Promise.allSettled([1, 2, 3, 4].map((id) => invoke(client, id)));
  await flush();
  for (let i = 0; i < 4; i++) {
    t.mock.timers.tick(45);
    await flush();
  }
  assert.deepEqual((await calls).map((r) => r.value ?? r.reason.name), [1, 2, 3, 4]);
  assert.equal(peak, 1);
});

test("queue budget: 60ms real stall aborts slot holder and immediately admits its successor", async (t) => {
  const starts = [];
  const client = limited(t, async (id, { signal }) => {
    starts.push([Date.now(), signal]);
    return id === 1 ? never() : id;
  });
  const result = Promise.allSettled([1, 2].map((id) => invoke(client, id, { idleTimeoutMs: 60 })));
  await flush();
  t.mock.timers.tick(59);
  assert.equal(starts[0][1].aborted, false);
  assert.equal(starts.length, 1);
  t.mock.timers.tick(1);
  await flush();
  const [first, second] = await result;
  assert.equal(first.reason.name, "TimeoutError");
  assert.equal(starts[0][1].aborted, true);
  assert.equal(second.value, 2);
  assert.equal(starts[1][0] - starts[0][0], 60);
});

test("queue budget: abort removes only the queued waiter and releases its listener immediately", async (t) => {
  const upstream = new AbortController();
  const starts = [];
  const client = limited(t, async (id) => {
    starts.push(id);
    if (id === 1) await delay(45);
    return id;
  });
  const first = invoke(client, 1);
  const second = invoke(client, 2, { signal: upstream.signal });
  const third = invoke(client, 3);
  await flush();
  upstream.abort();
  await assert.rejects(second, { name: "AbortError" });
  assert.equal(getEventListeners(upstream.signal, "abort").length, 0);
  assert.deepEqual(starts, [1]);
  t.mock.timers.tick(45);
  assert.deepEqual(await Promise.all([first, third]), [1, 3]);
  assert.deepEqual(starts, [1, 3]);
});

test("queue budget: nested guard pauses both deadlines, preserving spent outer execution time", async (t) => {
  let started;
  const client = limited(t, async (id, { signal } = {}) => {
    if (id === "holder") return delay(150);
    started = signal;
    return never();
  });
  const holder = client.invoke("holder");
  attachLLMRequestGuard(client, { provider: "openai", model: t.name, timeoutMs: 100 });
  const result = assert.rejects(runWithEnforcedTimeout({
    timeoutMs: 100, idleTimeoutMs: 200,
    run: async (signal) => {
      await delay(25);
      return client.invoke("next", { signal });
    },
  }), { name: "TimeoutError" });
  await flush();
  t.mock.timers.tick(25);
  await flush();
  t.mock.timers.tick(125);
  await holder;
  await flush();
  assert.equal(started?.aborted, false);
  t.mock.timers.tick(74);
  assert.equal(started.aborted, false);
  t.mock.timers.tick(1);
  assert.equal(started.aborted, true);
  await result;
});

test("queue budget: an explicit cancellation reason still rejects queued work as AbortError", async (t) => {
  const client = limited(t, () => delay(45));
  const holder = invoke(client, 1);
  const upstream = new AbortController();
  const waiter = invoke(client, 2, { signal: upstream.signal });
  await flush();
  upstream.abort(new Error("cancelled by caller"));
  await assert.rejects(waiter, { name: "AbortError", message: "cancelled by caller" });
  t.mock.timers.tick(45);
  await holder;
});
