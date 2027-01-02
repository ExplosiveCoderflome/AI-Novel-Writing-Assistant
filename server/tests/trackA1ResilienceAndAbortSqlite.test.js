const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const Sqlite = require("better-sqlite3");
const { fullSchemaSql } = require("./production/persistence/sqliteFixture.cjs");

const database = join(mkdtempSync(join(tmpdir(), "track-a1-resilience-")), "isolated.sqlite");
const sqlite = new Sqlite(database);
sqlite.exec(fullSchemaSql());
sqlite.close();
process.env.DATABASE_URL = `file:${database}`;
process.env.AI_NOVEL_DATABASE_MODE = "sqlite";

const { prisma } = require("../dist/db/prisma");
const { executeStreamWithRouteFallback } = require("../dist/llm/routeFallbackExecutor");
const { runOutlineProposalStructuredCall } = require("../dist/modules/planning/outline/application/outlineProposalStructuredCall");
const {
  AgentConversationStore,
  streamAgentReply,
} = require("../dist/modules/agentConversation");

test.after(async () => {
  await prisma.$disconnect();
});

test("#584: executeStreamWithRouteFallback retries retryable pre-first-chunk open & read errors, never retries after first chunk or on 401", async () => {
  // 1. Open error (503) retries once and succeeds.
  let openCalls = 0;
  const retryEvents = [];
  const openRes = await executeStreamWithRouteFallback({
    mode: "structured",
    taskType: "planner",
    primaryProvider: "deepseek",
    primaryModel: "deepseek-chat",
    maxPrimaryPreFirstChunkRetries: 1,
    primaryRetryDelayMs: 5,
    onPrimaryRetry: (info) => retryEvents.push(info),
    createLlm: async () => ({}),
    openAttempt: async () => {
      openCalls += 1;
      if (openCalls === 1) {
        const err = new Error("Service Unavailable");
        err.status = 503;
        throw err;
      }
      return {
        rawStream: (async function* () {
          yield { content: "{\"ok\":true}" };
        })(),
        resolved: { provider: "deepseek", model: "deepseek-chat" },
        state: undefined,
      };
    },
  });
  const chunks1 = [];
  for await (const chunk of openRes.stream) chunks1.push(chunk.content);
  assert.equal(openCalls, 2);
  assert.equal(retryEvents.length, 1);
  assert.deepEqual(chunks1, ["{\"ok\":true}"]);

  // 2. First iterator.next() error (429) before any chunk retries once and succeeds.
  let streamCalls = 0;
  const readRes = await executeStreamWithRouteFallback({
    mode: "structured",
    taskType: "planner",
    primaryProvider: "deepseek",
    primaryModel: "deepseek-chat",
    maxPrimaryPreFirstChunkRetries: 1,
    primaryRetryDelayMs: 5,
    createLlm: async () => ({}),
    openAttempt: async () => {
      streamCalls += 1;
      const attemptNo = streamCalls;
      return {
        rawStream: (async function* () {
          if (attemptNo === 1) {
            const err = new Error("Too Many Requests");
            err.status = 429;
            throw err;
          }
          yield { content: "recovered" };
        })(),
        resolved: { provider: "deepseek", model: "deepseek-chat" },
        state: undefined,
      };
    },
  });
  const chunks2 = [];
  for await (const chunk of readRes.stream) chunks2.push(chunk.content);
  assert.equal(streamCalls, 2);
  assert.deepEqual(chunks2, ["recovered"]);

  // 3. Mid-stream error AFTER first chunk MUST NOT retry.
  let midCalls = 0;
  const midRes = await executeStreamWithRouteFallback({
    mode: "structured",
    taskType: "planner",
    primaryProvider: "deepseek",
    primaryModel: "deepseek-chat",
    maxPrimaryPreFirstChunkRetries: 1,
    primaryRetryDelayMs: 5,
    createLlm: async () => ({}),
    openAttempt: async () => {
      midCalls += 1;
      return {
        rawStream: (async function* () {
          yield { content: "part-1" };
          const err = new Error("Connection reset");
          err.code = "ECONNRESET";
          throw err;
        })(),
        resolved: { provider: "deepseek", model: "deepseek-chat" },
        state: undefined,
      };
    },
  });
  await assert.rejects(async () => {
    for await (const _ of midRes.stream) {
      // drain
    }
  }, /Connection reset/);
  assert.equal(midCalls, 1);

  // 4. Non-retryable 401 error MUST NOT retry.
  let authCalls = 0;
  await assert.rejects(async () => {
    await executeStreamWithRouteFallback({
      mode: "structured",
      taskType: "planner",
      primaryProvider: "deepseek",
      primaryModel: "deepseek-chat",
      maxPrimaryPreFirstChunkRetries: 1,
      primaryRetryDelayMs: 5,
      createLlm: async () => ({}),
      openAttempt: async () => {
        authCalls += 1;
        const err = new Error("Unauthorized");
        err.status = 401;
        throw err;
      },
    });
  }, /Unauthorized/);
  assert.equal(authCalls, 1);
});

test("#556: runOutlineProposalStructuredCall enforces explicit total timeoutMs from LLM_DEFAULT_TIMEOUT_MS", async () => {
  const prevEnv = process.env.LLM_DEFAULT_TIMEOUT_MS;
  process.env.LLM_DEFAULT_TIMEOUT_MS = "45000";
  try {
    let seenOptions = null;
    await runOutlineProposalStructuredCall(
      {
        asset: { id: "outline.test", version: "v1", taskType: "planner", mode: "structured" },
        promptInput: { hello: "world" },
      },
      {
        invoke: async (arg) => {
          seenOptions = arg.options;
          return { output: { ok: true }, meta: {} };
        },
      },
    );
    assert.equal(seenOptions.timeoutMs, 45000);

    await runOutlineProposalStructuredCall(
      {
        asset: { id: "outline.test", version: "v1", taskType: "planner", mode: "structured" },
        promptInput: { hello: "world" },
        options: { timeoutMs: 12000 },
      },
      {
        invoke: async (arg) => {
          seenOptions = arg.options;
          return { output: { ok: true }, meta: {} };
        },
      },
    );
    assert.equal(seenOptions.timeoutMs, 12000);
  } finally {
    if (prevEnv === undefined) delete process.env.LLM_DEFAULT_TIMEOUT_MS;
    else process.env.LLM_DEFAULT_TIMEOUT_MS = prevEnv;
  }
});

test("#557/#588: AgentConversationStore.stop aborts the active turn's AbortSignal immediately", async () => {
  const store = new AgentConversationStore(prisma);
  const scopeKey = "abort-test-scope";
  let observedSignal = null;
  let releaseAnswer;
  const answerBlocker = new Promise((resolve) => {
    releaseAnswer = resolve;
  });

  await store.startReply(
    {
      scopeKey,
      requestId: "turn_abort_1",
      requestText: "hello",
      contextVersion: "v1",
    },
    async (signal) => {
      observedSignal = signal;
      signal.addEventListener("abort", () => releaseAnswer(), { once: true });
      await answerBlocker;
    },
    () => "failed",
  );

  assert.ok(observedSignal);
  assert.equal(observedSignal.aborted, false);
  await store.stop(scopeKey, "turn_abort_1", "interrupted", "本轮讨论已结束。");
  assert.equal(observedSignal.aborted, true);

  const row = await prisma.agentConversationTurn.findUnique({ where: { id: "turn_abort_1" } });
  assert.equal(row.status, "interrupted");
  assert.equal(row.activeSlot, null);
});

test("#553: orphaned running turns are recovered on startup and streamAgentReply immediately closes orphaned SSE streams", async () => {
  // Seed a stale running turn as if left behind by a prior server restart.
  await prisma.agentConversationTurn.create({
    data: {
      id: "turn_orphan_1",
      scopeKey: "outline-orphan-scope",
      requestText: "generate outline",
      contextVersion: "1",
      activeSlot: "running",
      status: "running",
      createdAt: new Date(Date.now() - 20 * 60_000),
    },
  });

  // 1. Before recovery runs, if a client connects to SSE for an orphaned running turn, streamAgentReply must immediately send done:true and end().
  const written = [];
  let ended = false;
  const fakeRes = Object.assign(new EventEmitter(), {
    destroyed: false,
    writableEnded: false,
    setHeader() {},
    flushHeaders() {},
    write(chunk) {
      written.push(String(chunk));
      return true;
    },
    end() {
      ended = true;
      this.writableEnded = true;
      this.emit("close");
    },
  });
  streamAgentReply(fakeRes, "turn_orphan_1", "running");
  assert.equal(ended, true, "Orphaned running SSE stream must close immediately");
  assert.ok(written.some((chunk) => chunk.includes('"done":true')), "Orphaned SSE stream must emit done:true frame");

  // 2. Startup recovery marks orphaned turns as interrupted and clears activeSlot.
  const recoveredCount = await AgentConversationStore.recoverOrphanedRunningTurns(prisma, {
    multiInstance: false,
  });
  assert.equal(recoveredCount, 1);
  const recovered = await prisma.agentConversationTurn.findUnique({ where: { id: "turn_orphan_1" } });
  assert.equal(recovered.status, "interrupted");
  assert.equal(recovered.activeSlot, null);
  assert.match(recovered.replyText, /重启/);
});

test("#584 review fix: AgentReplyLive keeps collecting preview deltas after waiting_retry -> streaming on the same interaction", async () => {
  const { agentReplyLive } = require("../dist/modules/agentConversation");
  const { beginLlmLiveSession } = require("../dist/platform/llm/live/llmLiveSession");

  const turnId = "turn_retry_preview_1";
  const snapshots = [];
  agentReplyLive.begin(turnId);
  const unsubscribe = agentReplyLive.subscribe(turnId, (snapshot) => snapshots.push(snapshot));

  try {
    await agentReplyLive.during(turnId, "正在构思…", true, async (itemKey) => {
      const session = beginLlmLiveSession({
        label: "test.retry@v1",
        mode: "structured",
        promptMeta: { itemKey },
      });
      session.phase("streaming", "首次尝试");
      session.phase("waiting_retry", "等待重试");
      session.phase("streaming", "重试中");
      session.delta("{\"replyText\":\"重试后的实时预览\"}");
      session.phase("validating", "校验中");
      session.complete();
    });
  } finally {
    unsubscribe();
    agentReplyLive.end(turnId);
  }

  assert.ok(
    snapshots.some((snap) => snap.text === "重试后的实时预览"),
    `Expected preview text after waiting_retry -> streaming, got: ${JSON.stringify(snapshots.map((s) => s.text))}`,
  );
});

test("repeated recovery releases fresh orphans after the grace period and protects long local and peer replies", async () => {
  const { registerActiveAgentTurn } = require("../dist/modules/agentConversation");
  const now = new Date();
  const later = new Date(now.getTime() + 16 * 60_000);
  const store = new AgentConversationStore(prisma);
  const input = id => ({ scopeKey: id, requestId: id, requestText: "test", contextVersion: "1" });
  for (const id of ["abandoned", "local", "peer"]) await store.start(input(id));
  const active = registerActiveAgentTurn("local");
  try {
    await AgentConversationStore.recoverOrphanedRunningTurns(prisma, { multiInstance: true, now });
    assert.equal((await store.history("abandoned"))[0].status, "running");
    await prisma.appSetting.create({ data: {
      key: "agentConversation.activeTurns.test-peer", value: JSON.stringify(["peer"]), updatedAt: later,
    } });
    await AgentConversationStore.recoverOrphanedRunningTurns(prisma, { multiInstance: true, now: later });
    assert.equal((await store.history("abandoned"))[0].status, "interrupted");
    for (const id of ["local", "peer"]) assert.equal((await store.history(id))[0].status, "running");
    assert.equal((await store.start({ ...input("abandoned"), requestId: "retry" })).created, true);
    await store.stop("abandoned", "retry", "interrupted", "test");
    await AgentConversationStore.recoverOrphanedRunningTurns(prisma, {
      multiInstance: true, now: new Date(later.getTime() + 16 * 60_000),
    });
    assert.equal((await store.history("peer"))[0].status, "interrupted");
    assert.equal((await store.history("local"))[0].status, "running");
    assert.equal((await store.history("abandoned")).find(turn => turn.id === "retry").replyText, "test");
  } finally {
    active.dispose();
  }
});
