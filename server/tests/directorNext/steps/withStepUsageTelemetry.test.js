const assert = require("node:assert/strict");
const test = require("node:test");

const { withStepUsage } = require("../../../dist/app/director/usage/withStepUsage.js");
const { captureInvocationUsageObserver } = require("../../../dist/platform/llm/usage/index.js");
const { applyEvent, createPlanOrchestrator } = require("../../../dist/modules/director/domain");
const { RunExecutor, StepRegistry, FactsLoader } = require("../../../dist/modules/director/application");
const { plan, contract, artifact } = require("../fixtures.js");

function makeInvocationRecord(overrides = {}) {
  const now = new Date();
  return {
    invocationId: overrides.invocationId ?? "inv-1",
    provider: "deepseek",
    model: "deepseek-chat",
    requestProtocol: "openai-compatible",
    runId: "run-telemetry",
    generationJobId: null,
    workflowTaskId: null,
    novelId: "novel-telemetry",
    chapterId: null,
    stage: "story_macro",
    promptId: null,
    promptVersion: null,
    status: overrides.status ?? "completed",
    startedAt: now,
    finishedAt: now,
    usage: overrides.usage ?? null,
  };
}

function createHarness(rawHandlers, contractOverrides = {}) {
  const runContract = contract({
    runId: "run-telemetry",
    novelId: "novel-telemetry",
    tokenBudget: null,
    ...contractOverrides,
  });
  let control = { version: 1, status: "running", pause: null, gate: null, cursorStepId: null, failureReason: null };
  const artifacts = [artifact("novel_seed", { status: "confirmed" })];
  const debts = [];
  const events = [];

  const runRepository = {
    getContract: async () => runContract,
    getControl: async () => control,
    transition: async (_runId, event, expectedVersion) => {
      if (control.version !== expectedVersion) throw new Error("version conflict");
      control = applyEvent(control, event, expectedVersion);
      return control;
    },
  };
  const artifactLedger = {
    listByNovel: async () => artifacts,
    record: async (input) => {
      const next = {
        type: input.type,
        scope: input.scope,
        version: artifacts.filter((item) => item.type === input.type && item.scope === input.scope).length + 1,
        status: input.status,
        protectedUserContent: input.protectedUserContent,
      };
      artifacts.push(next);
      return next;
    },
  };
  const qualityDebtRepository = {
    listByNovel: async () => debts,
    record: async (input) => { debts.push({ chapterOrder: input.chapterOrder, code: input.code }); },
  };
  const eventLog = {
    list: async () => events,
    append: async (input) => { events.push({ seq: events.length + 1, type: input.type, payload: input.payload, createdAt: new Date() }); },
  };

  const wrappedHandlers = withStepUsage(rawHandlers);
  const stepRegistry = new StepRegistry();
  for (const [id, handler] of Object.entries(wrappedHandlers)) {
    stepRegistry.register(id, handler);
  }
  const planRegistry = { get: (version) => (version === plan.version ? plan : null) };
  const factsLoader = new FactsLoader({
    runRepository,
    artifactLedger,
    qualityDebtRepository,
    eventLog,
  });
  const executor = new RunExecutor({
    factsLoader,
    planRegistry,
    orchestrator: createPlanOrchestrator(),
    runRepository,
    artifactLedger,
    qualityDebtRepository,
    eventLog,
    stepRegistry,
  });

  return { runContract, events, executor };
}

test("withStepUsage aggregates observed LLM usage into step_finished and token_usage events, including failed invocations with usage", async () => {
  const { runContract, events, executor } = createHarness({
    story_macro: async (context) => {
      const notify = captureInvocationUsageObserver();
      await notify(makeInvocationRecord({
        invocationId: "inv-1",
        status: "completed",
        usage: { promptTokens: 300, completionTokens: 120, totalTokens: 420 },
      }));
      await notify(makeInvocationRecord({
        invocationId: "inv-2",
        status: "failed",
        usage: { promptTokens: 80, completionTokens: 0, totalTokens: 80 },
      }));
      return {
        artifact: {
          scope: context.contract.scope,
          status: "draft",
          protectedUserContent: false,
          contentRef: "macro:1",
          contentHash: "hash-a",
        },
      };
    },
    character_cast: async (context) => ({
      artifact: {
        scope: context.contract.scope,
        status: "draft",
        protectedUserContent: false,
        contentRef: "cast:1",
        contentHash: "hash-b",
      },
    }),
    volume_strategy: async (context) => {
      const notify = captureInvocationUsageObserver();
      await notify(makeInvocationRecord({
        invocationId: "inv-3",
        status: "completed",
        usage: { promptTokens: 100, completionTokens: 50, totalTokens: 0 },
      }));
      return {
        artifact: {
          scope: context.contract.scope,
          status: "draft",
          protectedUserContent: false,
          contentRef: "volume:1",
          contentHash: "hash-c",
        },
      };
    },
    chapter_list: async (context) => ({
      artifact: {
        scope: context.contract.scope,
        status: "draft",
        protectedUserContent: false,
        contentRef: "chapters:1",
        contentHash: "hash-d",
      },
    }),
  });

  assert.equal((await executor.runOnce(runContract.runId)).kind, "executed");
  assert.equal((await executor.runOnce(runContract.runId)).kind, "executed");
  assert.equal((await executor.runOnce(runContract.runId)).kind, "executed");

  const finished = events.filter((event) => event.type === "step_finished");
  const tokenEvents = events.filter((event) => event.type === "token_usage");

  assert.deepEqual(
    finished.map((event) => [event.payload.stepId, event.payload.tokensUsed]),
    [
      ["story_macro", 500],
      ["character_cast", 0],
      ["volume_strategy", 150],
    ],
  );
  assert.deepEqual(
    tokenEvents.map((event) => event.payload.tokensUsed),
    [500, 150],
  );
});

test("withStepUsage feeds RunExecutor budget enforcement when contract.tokenBudget is configured", async () => {
  const { runContract, executor } = createHarness(
    {
      story_macro: async (context) => {
        const notify = captureInvocationUsageObserver();
        await notify(makeInvocationRecord({
          invocationId: "inv-budget",
          usage: { promptTokens: 300, completionTokens: 150, totalTokens: 450 },
        }));
        return {
          artifact: {
            scope: context.contract.scope,
            status: "draft",
            protectedUserContent: false,
            contentRef: "macro:1",
            contentHash: "hash-a",
          },
        };
      },
      character_cast: async () => {
        throw new Error("character_cast should not execute once tokenBudget is exceeded");
      },
      volume_strategy: async () => ({}),
      chapter_list: async () => ({}),
    },
    { tokenBudget: 400 },
  );

  assert.equal((await executor.runOnce(runContract.runId)).kind, "executed");
  assert.deepEqual(await executor.runOnce(runContract.runId), { kind: "rejected", code: "budget_exceeded" });
});
