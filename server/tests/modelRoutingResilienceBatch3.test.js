require("./fixtures/compatibilitySettings.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { once } = require("node:events");
const { z } = require("zod");

const { prisma } = require("../dist/db/prisma.js");
const auth = require("../dist/middleware/auth.js");
const factory = require("../dist/llm/factory.js");
const structuredFallbackSettings = require("../dist/llm/structuredFallbackSettings.js");
const routeFallbackSettings = require("../dist/llm/routeFallbackSettings.js");
const { targetHealthRegistry, TargetHealthRegistry } = require("../dist/llm/targetHealthRegistry.js");
const { classifyFallbackEligibility } = require("../dist/llm/fallbackEligibility.js");
const { filterCompatibleFallbackCandidates } = require("../dist/llm/modelCapabilities.js");
const { executeWithRouteFallback } = require("../dist/llm/routeFallbackExecutor.js");
const { resolveStructuredOutputProfile } = require("../dist/llm/structuredOutput.js");
const structuredInvoke = require("../dist/llm/structuredInvoke.js");
const { ProductionBudgetExceededError } = require("../dist/modules/production/common");

function mockAppSettingsStore(t) {
  const store = new Map();
  const origFindUnique = prisma.appSetting.findUnique;
  const origFindMany = prisma.appSetting.findMany;
  const origUpsert = prisma.appSetting.upsert;
  const origTx = prisma.$transaction;

  prisma.appSetting.findUnique = async ({ where }) => {
    const val = store.get(where.key);
    return val === undefined ? null : { key: where.key, value: val };
  };
  prisma.appSetting.findMany = async ({ where } = {}) => {
    const keys = where?.key?.in;
    return [...store.entries()]
      .filter(([key]) => !keys || keys.includes(key))
      .map(([key, value]) => ({ key, value }));
  };
  prisma.appSetting.upsert = async ({ where, create, update }) => {
    const key = where?.key ?? create?.key;
    const value = update?.value ?? create?.value;
    store.set(key, value);
    return { key, value };
  };
  prisma.$transaction = async (ops) => Promise.all(ops);

  structuredFallbackSettings.resetStructuredFallbackSettingsCacheForTests();
  routeFallbackSettings.resetRouteFallbackSettingsCacheForTests();
  targetHealthRegistry.clear();

  t.after(() => {
    prisma.appSetting.findUnique = origFindUnique;
    prisma.appSetting.findMany = origFindMany;
    prisma.appSetting.upsert = origUpsert;
    prisma.$transaction = origTx;
    structuredFallbackSettings.resetStructuredFallbackSettingsCacheForTests();
    routeFallbackSettings.resetRouteFallbackSettingsCacheForTests();
    targetHealthRegistry.clear();
  });

  return store;
}

test("#618/#549: classifyFallbackEligibility allows only 429/5xx/408/network/timeout and blocks 401/403/400/cancel/budget", () => {
  assert.equal(classifyFallbackEligibility(Object.assign(new Error("429 too many requests"), { status: 429 })).eligible, true);
  assert.equal(classifyFallbackEligibility(Object.assign(new Error("500 internal error"), { status: 500 })).eligible, true);
  assert.equal(classifyFallbackEligibility(Object.assign(new Error("503 bad gateway"), { status: 503 })).eligible, true);
  assert.equal(classifyFallbackEligibility(Object.assign(new Error("408 timeout"), { status: 408 })).eligible, true);
  assert.equal(classifyFallbackEligibility(Object.assign(new Error("connect failed"), { code: "ECONNRESET" })).eligible, true);
  assert.equal(classifyFallbackEligibility(Object.assign(new Error("request timed out"), { name: "TimeoutError" })).eligible, true);

  assert.equal(classifyFallbackEligibility(Object.assign(new Error("401 unauthorized"), { status: 401 })).eligible, false);
  assert.equal(classifyFallbackEligibility(Object.assign(new Error("403 forbidden"), { status: 403 })).eligible, false);
  assert.equal(classifyFallbackEligibility(Object.assign(new Error("400 bad request"), { status: 400 })).eligible, false);
  assert.equal(classifyFallbackEligibility(Object.assign(new Error("422 unprocessable"), { status: 422 })).eligible, false);
  assert.equal(classifyFallbackEligibility(Object.assign(new Error("402 payment required"), { status: 402 })).eligible, false);

  const ac = new AbortController();
  ac.abort();
  assert.equal(classifyFallbackEligibility(new Error("500 internal"), ac.signal).eligible, false);
  assert.equal(classifyFallbackEligibility(new ProductionBudgetExceededError("budget_exceeded")).eligible, false);
});

test("#618/#549: TargetHealthRegistry honors failureThreshold, cooldown expiry, Retry-After, and success reset", () => {
  const reg = new TargetHealthRegistry();
  const target = { provider: "openai", model: "gpt-primary" };
  const t0 = 1_700_000_000_000;

  reg.recordFailure(target, { failureThreshold: 2, cooldownMs: 60_000 }, "503", t0);
  assert.equal(reg.isCoolingDown(target, t0 + 1_000), false);
  reg.recordFailure(target, { failureThreshold: 2, cooldownMs: 60_000 }, "503", t0 + 2_000);
  assert.equal(reg.isCoolingDown(target, t0 + 10_000), true);
  assert.equal(reg.isCoolingDown(target, t0 + 63_000), false);

  // Retry-After triggers immediate cooldown overriding threshold
  reg.recordSuccess(target);
  reg.recordFailure(target, { failureThreshold: 5, cooldownMs: 60_000 }, "429", t0, { retryAfterMs: 120_000 });
  assert.equal(reg.isCoolingDown(target, t0 + 60_000), true);
  assert.equal(reg.isCoolingDown(target, t0 + 121_000), false);

  // One success clears failure counter & cooldown
  reg.recordSuccess(target);
  assert.equal(reg.getState(target), null);
});

test("#618 Stage 2: filterCompatibleFallbackCandidates reuses #607 preflight rules and compatibility store", () => {
  const result = filterCompatibleFallbackCandidates(
    [
      { provider: "deepseek", model: "deepseek-chat" },
      { provider: "openai", model: "gpt-4o-mini" },
    ],
    {
      structuredOutput: true,
      strictJsonSchema: true,
    },
  );
  assert.equal(result.compatible.length, 1);
  assert.equal(result.compatible[0].provider, "openai");
  assert.equal(result.skipped.length, 1);
  assert.equal(result.skipped[0].provider ?? result.skipped[0].candidate.provider, "deepseek");
});

test("#618: routeFallbackExecutor isolates request identity, blocks non-retryable failures, and skips cooling-down primary", async (t) => {
  mockAppSettingsStore(t);
  await routeFallbackSettings.saveRouteFallbackSettings({
    enabled: true,
    healthCooldown: { enabled: true, failureThreshold: 2, cooldownMs: 60_000 },
    chains: {
      writer: [
        {
          provider: "openai",
          model: "gpt-backup",
          requestProtocol: "openai_compatible",
          reasoningEffort: "low",
          temperature: 0.4,
          maxTokens: 8192,
        },
      ],
    },
  });

  const observedCalls = [];
  let primaryMode = "503";
  const createLlm = async (provider, options) => {
    const resolved = {
      provider: provider ?? "anthropic",
      model: options.model ?? "claude-primary",
      requestProtocol: options.requestProtocol ?? "anthropic",
      reasoningEffort: options.reasoningEffort ?? "high",
      temperature: options.temperature ?? 0.9,
      maxTokens: options.maxTokens ?? 16384,
      routeDegraded: options.routeDegraded,
      routeDegradedReason: options.routeDegradedReason,
      primaryErrorSummary: options.primaryErrorSummary,
      fallbackUsed: options.fallbackUsed,
    };
    observedCalls.push(resolved);
    return {
      __resolved: resolved,
      invoke: async () => "ok",
    };
  };
  const origGetResolved = factory.getResolvedLLMClientOptionsFromInstance;
  factory.getResolvedLLMClientOptionsFromInstance = (llm) => llm.__resolved;
  t.after(() => { factory.getResolvedLLMClientOptionsFromInstance = origGetResolved; });

  // 1. 401 must NEVER fallback or record cooldown
  primaryMode = "401";
  await assert.rejects(() => executeWithRouteFallback({
    taskType: "writer",
    primaryProvider: "anthropic",
    primaryModel: "claude-primary",
    createLlm,
    runAttempt: async (_llm, resolved) => {
      if (resolved.provider === "anthropic") throw Object.assign(new Error("401 invalid api key"), { status: 401 });
      return "should-not-hit";
    },
  }), /401/);
  assert.equal(observedCalls.length, 1);
  assert.equal(targetHealthRegistry.isCoolingDown({ provider: "anthropic", model: "claude-primary" }), false);

  // 2. Retryable 503 degrades cleanly with isolated identity (no anthropic/high leakage!)
  observedCalls.length = 0;
  primaryMode = "503";
  const run1 = await executeWithRouteFallback({
    taskType: "writer",
    primaryProvider: "anthropic",
    primaryModel: "claude-primary",
    createLlm,
    runAttempt: async (_llm, resolved) => {
      if (resolved.provider === "anthropic") throw Object.assign(new Error("503 service unavailable"), { status: 503 });
      return `ok-from-${resolved.provider}`;
    },
  });
  assert.equal(run1.value, "ok-from-openai");
  assert.equal(run1.meta.fallbackUsed, true);
  assert.equal(run1.meta.routeDegraded, true);
  assert.match(run1.meta.primaryErrorSummary ?? "", /503/);
  const backupCall = observedCalls.find((c) => c.provider === "openai");
  assert.equal(backupCall.requestProtocol, "openai_compatible");
  assert.equal(backupCall.reasoningEffort, "low");
  assert.equal(backupCall.temperature, 0.4);
  assert.equal(backupCall.maxTokens, 8192);

  // 3. Second 503 opens cooldown -> third call skips primary directly!
  observedCalls.length = 0;
  await executeWithRouteFallback({
    taskType: "writer",
    primaryProvider: "anthropic",
    primaryModel: "claude-primary",
    createLlm,
    runAttempt: async (_llm, resolved) => {
      if (resolved.provider === "anthropic") throw Object.assign(new Error("503 service unavailable"), { status: 503 });
      return "ok";
    },
  });
  assert.equal(targetHealthRegistry.isCoolingDown({ provider: "anthropic", model: "claude-primary" }), true);

  observedCalls.length = 0;
  const run3 = await executeWithRouteFallback({
    taskType: "writer",
    primaryProvider: "anthropic",
    primaryModel: "claude-primary",
    createLlm,
    runAttempt: async (_llm, resolved) => `direct-${resolved.provider}`,
  });
  assert.equal(run3.value, "direct-openai");
  assert.equal(observedCalls.length, 1, "cooling-down primary must be skipped completely");
  assert.equal(observedCalls[0].provider, "openai");
  assert.ok(primaryMode.length > 0);
});

test("#549: per-taskType override affects only market_radar, honors health cooldown, and enforces transport-only fallback", async (t) => {
  mockAppSettingsStore(t);
  await structuredFallbackSettings.saveStructuredFallbackSettings({
    enabled: false,
    provider: "deepseek",
    model: "deepseek-chat",
    retryCount: 0,
    overrides: {
      market_radar: {
        enabled: true,
        provider: "openai",
        model: "gpt-radar-backup",
        temperature: 0.15,
        retryCount: 0,
      },
    },
    healthCooldown: {
      enabled: true,
      failureThreshold: 2,
      cooldownMs: 60_000,
    },
  });

  const origResolve = factory.resolveLLMClientOptions;
  const origCreateLLM = factory.createLLMFromResolvedOptions;
  const calls = [];
  let failPrimaryWith = { status: 503, message: "503 upstream down" };

  factory.resolveLLMClientOptions = async (provider, options = {}) => ({
    provider: provider ?? "deepseek",
    providerName: provider ?? "deepseek",
    model: options.model ?? "deepseek-chat",
    temperature: options.temperature ?? 0.2,
    apiKey: "test-key",
    baseURL: "https://fixture.invalid/v1",
    authMode: "bearer",
    maxTokens: options.maxTokens ?? 4096,
    concurrencyLimit: 0,
    requestIntervalMs: 0,
    reasoningEnabled: false,
    reasoningEffort: options.reasoningEffort ?? null,
    includeRawResponse: false,
    requestProtocol: options.requestProtocol ?? "openai_compatible",
    executionMode: options.executionMode ?? "structured",
    structuredProfile: resolveStructuredOutputProfile({ provider: provider ?? "deepseek", model: options.model ?? "deepseek-chat", executionMode: "structured" }),
    structuredStrategy: options.structuredStrategy ?? "prompt_json",
    reasoningForcedOff: false,
    taskType: options.taskType,
    promptMeta: options.promptMeta,
  });
  factory.createLLMFromResolvedOptions = (resolved) => ({
    stream: async function* () {
      calls.push({ provider: resolved.provider, model: resolved.model, stage: resolved.promptMeta?.stage ?? null });
      if (resolved.provider === "deepseek") {
        throw Object.assign(new Error(failPrimaryWith.message), { status: failPrimaryWith.status });
      }
      yield { content: JSON.stringify({ ok: true }) };
    },
  });
  t.after(() => {
    factory.resolveLLMClientOptions = origResolve;
    factory.createLLMFromResolvedOptions = origCreateLLM;
  });

  const makeInput = (stage) => ({
    provider: "deepseek",
    model: "deepseek-chat",
    label: `test.${stage}`,
    taskType: "planner",
    schema: z.object({ ok: z.boolean() }),
    systemPrompt: "JSON",
    userPrompt: "ok",
    structuredStrategy: "prompt_json",
    maxRepairAttempts: 0,
    transportRetryCount: 0,
    promptMeta: {
      promptId: `p.${stage}`,
      promptVersion: "v1",
      taskType: "planner",
      stage,
      contextBlockIds: [],
      droppedContextBlockIds: [],
      summarizedContextBlockIds: [],
      customAddendumBlockIds: [],
      estimatedInputTokens: 1,
      repairUsed: false,
      repairAttempts: 0,
      semanticRetryUsed: false,
      semanticRetryAttempts: 0,
    },
  });

  // 1. Non-radar stage stays on global (disabled) -> throws primary 503
  await assert.rejects(() => structuredInvoke.invokeStructuredLlmDetailed(makeInput("chapter_planning")), /503/);
  assert.equal(calls.length, 1);

  // 2. Override enforces strictTransportOnly: 401 on market_radar MUST NOT fallback
  targetHealthRegistry.clear();
  calls.length = 0;
  failPrimaryWith = { status: 401, message: "401 unauthorized" };
  await assert.rejects(() => structuredInvoke.invokeStructuredLlmDetailed(makeInput("market_radar")), /401/);
  assert.equal(calls.length, 1);

  // 3. Two 5xx failures on market_radar fallback to override AND open cooldown; third call skips primary
  targetHealthRegistry.clear();
  calls.length = 0;
  failPrimaryWith = { status: 503, message: "503 upstream down" };
  const r1 = await structuredInvoke.invokeStructuredLlmDetailed(makeInput("market_radar"));
  const r2 = await structuredInvoke.invokeStructuredLlmDetailed(makeInput("market_radar"));
  assert.equal(r1.diagnostics.fallbackUsed, true);
  assert.equal(r1.diagnostics.routeDegraded, true);
  assert.equal(r2.diagnostics.fallbackUsed, true);
  assert.equal(targetHealthRegistry.isCoolingDown({ provider: "deepseek", model: "deepseek-chat" }), true);

  calls.length = 0;
  const r3 = await structuredInvoke.invokeStructuredLlmDetailed(makeInput("market_radar"));
  assert.equal(r3.diagnostics.fallbackUsed, true);
  assert.deepEqual(calls.map((c) => c.provider), ["openai"], "3rd call must skip cooling-down primary");
});

test("#618/#549 HTTP API: /llm/model-routes/fallback and /llm/structured-fallback overrides round-trip cleanly", async (t) => {
  mockAppSettingsStore(t);
  t.mock.method(auth, "authMiddleware", (_req, _res, next) => next());
  const router = require("../dist/routes/llm.js").default;
  const { errorHandler } = require("../dist/middleware/errorHandler.js");
  const app = express();
  app.use(express.json());
  app.use("/llm", router);
  app.use(errorHandler);
  const server = app.listen(0);
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const baseUrl = `http://127.0.0.1:${server.address().port}/llm`;

  const putRouteFallback = await fetch(`${baseUrl}/model-routes/fallback`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      enabled: true,
      healthCooldown: { enabled: true, failureThreshold: 3, cooldownMs: 90_000 },
      chains: {
        writer: [{ provider: "openai", model: "gpt-4o-mini", requestProtocol: "openai_compatible" }],
      },
    }),
  });
  assert.equal(putRouteFallback.status, 200);
  const getRouteFallback = await (await fetch(`${baseUrl}/model-routes/fallback`)).json();
  assert.equal(getRouteFallback.data.enabled, true);
  assert.equal(getRouteFallback.data.healthCooldown.failureThreshold, 3);
  assert.equal(getRouteFallback.data.chains.writer[0].model, "gpt-4o-mini");

  const invalidCooldown = await fetch(`${baseUrl}/model-routes/fallback`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ healthCooldown: { cooldownMs: 100 } }),
  });
  assert.equal(invalidCooldown.status, 400);

  const putStructured = await fetch(`${baseUrl}/structured-fallback`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      overrides: { market_radar: { enabled: true, provider: "openai", model: "gpt-radar", retryCount: 2 } },
      healthCooldown: { enabled: true, failureThreshold: 2, cooldownMs: 60_000 },
    }),
  });
  assert.equal(putStructured.status, 200);
  const getStructured = await (await fetch(`${baseUrl}/structured-fallback`)).json();
  assert.equal(getStructured.data.overrides.market_radar.model, "gpt-radar");
  assert.equal(getStructured.data.healthCooldown.enabled, true);

  // Item 6: partial healthCooldown update preserves previously saved threshold and cooldownMs
  const partialUpdate = await fetch(`${baseUrl}/model-routes/fallback`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ healthCooldown: { enabled: false } }),
  });
  assert.equal(partialUpdate.status, 200);
  const afterPartial = await (await fetch(`${baseUrl}/model-routes/fallback`)).json();
  assert.equal(afterPartial.data.healthCooldown.enabled, false);
  assert.equal(afterPartial.data.healthCooldown.failureThreshold, 3);
  assert.equal(afterPartial.data.healthCooldown.cooldownMs, 90_000);

  const partialCooldownMs = await fetch(`${baseUrl}/model-routes/fallback`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ healthCooldown: { cooldownMs: 120_000 } }),
  });
  assert.equal(partialCooldownMs.status, 200);
  const afterCooldownMs = await (await fetch(`${baseUrl}/model-routes/fallback`)).json();
  assert.equal(afterCooldownMs.data.healthCooldown.enabled, false);
  assert.equal(afterCooldownMs.data.healthCooldown.failureThreshold, 3);
  assert.equal(afterCooldownMs.data.healthCooldown.cooldownMs, 120_000);
});

test("#618/#549 item 1: streamTextPrompt & streamStructuredPrompt fall back before first chunk and track health on completion", async (t) => {
  mockAppSettingsStore(t);
  const promptRunner = require("../dist/prompting/core/promptRunner.js");
  const { chapterWriterPrompt } = require("../dist/prompting/prompts/novel/chapterWriter.prompts.js");
  const { genreTreePrompt } = require("../dist/prompting/prompts/genre/genre.prompts.js");

  await routeFallbackSettings.saveRouteFallbackSettings({
    enabled: true,
    healthCooldown: { enabled: true, failureThreshold: 1, cooldownMs: 60_000 },
    chains: {
      writer: [{ provider: "openai", model: "gpt-backup", requestProtocol: "openai_compatible" }],
      planner: [{ provider: "openai", model: "gpt-planner-backup", requestProtocol: "openai_compatible" }],
    },
  });

  const origGetResolved = factory.getResolvedLLMClientOptionsFromInstance;
  factory.getResolvedLLMClientOptionsFromInstance = (llm) => llm.__resolved;
  t.after(() => {
    factory.getResolvedLLMClientOptionsFromInstance = origGetResolved;
    promptRunner.setPromptRunnerLLMFactoryForTests(undefined);
  });

  let primaryBehavior = "fail_first_chunk_503";
  let backupShouldFailMid = false;
  const factoryCalls = [];
  const validGenreTree = { name: "都市", description: "都市题材", children: [] };

  promptRunner.setPromptRunnerLLMFactoryForTests(async (provider, options = {}) => {
    const resolvedProvider = provider ?? "anthropic";
    const resolvedModel = options.model ?? "claude-primary";
    factoryCalls.push({ provider: resolvedProvider, model: resolvedModel });
    const resolved = {
      provider: resolvedProvider,
      model: resolvedModel,
      requestProtocol: options.requestProtocol ?? "openai_compatible",
      reasoningEnabled: false,
      maxTokens: options.maxTokens ?? 4096,
      executionMode: options.executionMode ?? "plain",
      structuredStrategy: options.structuredStrategy ?? "prompt_json",
      structuredProfile: resolveStructuredOutputProfile({
        provider: resolvedProvider,
        model: resolvedModel,
        executionMode: options.executionMode ?? "plain",
      }),
      routeDegraded: options.routeDegraded,
      routeDegradedReason: options.routeDegradedReason,
      primaryErrorSummary: options.primaryErrorSummary,
      fallbackUsed: options.fallbackUsed,
    };
    return {
      __resolved: resolved,
      stream: async () => ({
        async *[Symbol.asyncIterator]() {
          if (resolvedProvider === "anthropic") {
            if (primaryBehavior === "fail_first_chunk_503") {
              throw Object.assign(new Error("503 upstream overloaded"), { status: 503 });
            }
            if (primaryBehavior === "fail_first_chunk_401") {
              throw Object.assign(new Error("401 unauthorized"), { status: 401 });
            }
            if (primaryBehavior === "fail_after_first_chunk_503") {
              yield { content: "partial-" };
              throw Object.assign(new Error("503 dropped mid-stream"), { status: 503 });
            }
            yield { content: "primary-ok" };
            return;
          }
          if (backupShouldFailMid) {
            yield { content: "backup-partial-" };
            throw Object.assign(new Error("503 backup mid-stream"), { status: 503 });
          }
          if (options.executionMode === "structured") {
            yield { content: JSON.stringify(validGenreTree) };
          } else {
            yield { content: "backup-ok" };
          }
        },
      }),
    };
  });

  const writerInput = { novelTitle: "测试书", chapterOrder: 1, chapterTitle: "测试章" };
  const genreInput = { prompt: "都市异能", retry: false, forceJson: true };

  // 1a. First-chunk 503 triggers fallback, records primary cooldown, and backup success clears backup state
  const handle1 = await promptRunner.streamTextPrompt({
    asset: chapterWriterPrompt,
    promptInput: writerInput,
    options: { provider: "anthropic", model: "claude-primary" },
  });
  let text1 = "";
  for await (const chunk of handle1.stream) text1 += chunk.content;
  const done1 = await handle1.complete;
  assert.equal(text1, "backup-ok");
  assert.equal(done1.meta.fallbackUsed, true);
  assert.equal(done1.meta.routeDegraded, true);
  assert.equal(done1.meta.resolvedProvider, "openai");
  assert.equal(done1.meta.resolvedModel, "gpt-backup");
  assert.equal(targetHealthRegistry.isCoolingDown({ provider: "anthropic", model: "claude-primary" }), true);
  assert.equal(targetHealthRegistry.isCoolingDown({ provider: "openai", model: "gpt-backup" }), false);

  // 1b. Pre-first-chunk 401 does NOT fallback and does NOT open cooldown
  targetHealthRegistry.clear();
  factoryCalls.length = 0;
  primaryBehavior = "fail_first_chunk_401";
  const handle401 = await promptRunner.streamTextPrompt({
    asset: chapterWriterPrompt,
    promptInput: writerInput,
    options: { provider: "anthropic", model: "claude-primary" },
  });
  await assert.rejects(async () => {
    for await (const _chunk of handle401.stream) {
      // no chunk
    }
  }, /401/);
  assert.equal(factoryCalls.length, 1);
  assert.equal(targetHealthRegistry.isCoolingDown({ provider: "anthropic", model: "claude-primary" }), false);

  // 1c. Mid-stream 503 after first chunk does NOT switch streams, and records primary failure for cooldown
  targetHealthRegistry.clear();
  factoryCalls.length = 0;
  primaryBehavior = "fail_after_first_chunk_503";
  const handleMid = await promptRunner.streamTextPrompt({
    asset: chapterWriterPrompt,
    promptInput: writerInput,
    options: { provider: "anthropic", model: "claude-primary" },
  });
  const midChunks = [];
  await assert.rejects(async () => {
    for await (const chunk of handleMid.stream) midChunks.push(chunk.content);
  }, /503 dropped mid-stream/);
  assert.deepEqual(midChunks, ["partial-"]);
  assert.equal(factoryCalls.length, 1);
  assert.equal(targetHealthRegistry.isCoolingDown({ provider: "anthropic", model: "claude-primary" }), true);

  // 1d. streamStructuredPrompt primary failure before first chunk falls back via route chain
  targetHealthRegistry.clear();
  factoryCalls.length = 0;
  primaryBehavior = "fail_first_chunk_503";
  backupShouldFailMid = false;
  const sHandle = await promptRunner.streamStructuredPrompt({
    asset: genreTreePrompt,
    promptInput: genreInput,
    options: { provider: "anthropic", model: "claude-primary" },
  });
  let sRaw = "";
  for await (const chunk of sHandle.stream) sRaw += chunk.content;
  const sDone = await sHandle.complete;
  assert.equal(sRaw, JSON.stringify(validGenreTree));
  assert.deepEqual(sDone.output, validGenreTree);
  assert.equal(sDone.meta.fallbackUsed, true);
  assert.equal(sDone.meta.routeDegraded, true);
  assert.equal(sDone.meta.resolvedProvider, "openai");
  assert.equal(sDone.meta.resolvedModel, "gpt-planner-backup");
});

test("#618 item 2: executeWithRouteFallback and executeStreamWithRouteFallback stay pinned to primary inside execution policy", async (t) => {
  mockAppSettingsStore(t);
  const { withLlmExecutionPolicy } = require("../dist/platform/llm/execution");
  const { executeStreamWithRouteFallback } = require("../dist/llm/routeFallbackExecutor.js");

  await routeFallbackSettings.saveRouteFallbackSettings({
    enabled: true,
    healthCooldown: { enabled: true, failureThreshold: 1, cooldownMs: 60_000 },
    chains: {
      writer: [{ provider: "openai", model: "gpt-backup" }],
    },
  });
  // Put primary into cooldown to verify policy ignores dynamic cooldown skipping too
  targetHealthRegistry.recordFailure(
    { provider: "anthropic", model: "claude-primary" },
    { failureThreshold: 1, cooldownMs: 60_000 },
    "503",
  );
  assert.equal(targetHealthRegistry.isCoolingDown({ provider: "anthropic", model: "claude-primary" }), true);

  const origGetResolved = factory.getResolvedLLMClientOptionsFromInstance;
  factory.getResolvedLLMClientOptionsFromInstance = (llm) => llm.__resolved;
  t.after(() => { factory.getResolvedLLMClientOptionsFromInstance = origGetResolved; });

  const seenTargets = [];
  const createLlm = async (provider, options = {}) => {
    const target = { provider: provider ?? "anthropic", model: options.model ?? "claude-primary" };
    seenTargets.push(target);
    return { __resolved: target };
  };
  const policy = {
    fallback: {
      enabled: false,
      provider: "deepseek",
      model: "deepseek-chat",
      temperature: 0.2,
      maxTokens: null,
      retryCount: 0,
      requestProtocol: "auto",
      structuredResponseFormat: "auto",
      reasoningEffort: null,
    },
    assertConfiguration: (cfg) => {
      if (cfg.provider !== "anthropic" || cfg.model !== "claude-primary") {
        throw new Error("Kernel model configuration snapshot changed");
      }
    },
    assertRequest: () => {},
  };

  await withLlmExecutionPolicy(policy, async () => {
    const nonStream = await executeWithRouteFallback({
      taskType: "writer",
      primaryProvider: "anthropic",
      primaryModel: "claude-primary",
      createLlm,
      runAttempt: async (_llm, resolved) => {
        policy.assertConfiguration(resolved);
        return "kernel-primary";
      },
    });
    assert.equal(nonStream.value, "kernel-primary");
    assert.equal(nonStream.meta.fallbackUsed, false);

    const streamed = await executeStreamWithRouteFallback({
      mode: "text",
      taskType: "writer",
      primaryProvider: "anthropic",
      primaryModel: "claude-primary",
      createLlm,
      openAttempt: async (_llm, resolved) => {
        policy.assertConfiguration(resolved);
        return {
          rawStream: (async function* () { yield { content: "kernel-stream" }; })(),
          resolved,
          state: undefined,
        };
      },
    });
    let out = "";
    for await (const chunk of streamed.stream) out += chunk.content;
    assert.equal(out, "kernel-stream");
    assert.equal(streamed.getMeta().fallbackUsed, false);
  });

  assert.deepEqual(seenTargets, [
    { provider: "anthropic", model: "claude-primary" },
    { provider: "anthropic", model: "claude-primary" },
  ]);
});

test("#618 item 3: non-retryable error on first fallback candidate continues to next candidate; terminal error aborts", async (t) => {
  mockAppSettingsStore(t);
  await routeFallbackSettings.saveRouteFallbackSettings({
    enabled: true,
    healthCooldown: { enabled: true, failureThreshold: 1, cooldownMs: 60_000 },
    chains: {
      writer: [
        { provider: "openai", model: "gpt-bad-key" },
        { provider: "gemini", model: "gemini-good" },
      ],
    },
  });

  const origGetResolved = factory.getResolvedLLMClientOptionsFromInstance;
  factory.getResolvedLLMClientOptionsFromInstance = (llm) => llm.__resolved;
  t.after(() => { factory.getResolvedLLMClientOptionsFromInstance = origGetResolved; });

  const createLlm = async (provider, options = {}) => ({
    __resolved: { provider: provider ?? "anthropic", model: options.model ?? "claude-primary" },
  });

  // backup1 throws 401 -> must NOT abort chain, continues to backup2 (gemini-good)
  const visited = [];
  const result = await executeWithRouteFallback({
    taskType: "writer",
    primaryProvider: "anthropic",
    primaryModel: "claude-primary",
    createLlm,
    runAttempt: async (_llm, resolved) => {
      visited.push(resolved.model);
      if (resolved.model === "claude-primary") throw Object.assign(new Error("503 down"), { status: 503 });
      if (resolved.model === "gpt-bad-key") throw Object.assign(new Error("401 invalid key"), { status: 401 });
      return "ok-gemini";
    },
  });
  assert.equal(result.value, "ok-gemini");
  assert.deepEqual(visited, ["claude-primary", "gpt-bad-key", "gemini-good"]);
  assert.equal(targetHealthRegistry.isCoolingDown({ provider: "openai", model: "gpt-bad-key" }), false);

  // backup1 throws terminal budget error -> must abort immediately without calling backup2
  targetHealthRegistry.clear();
  visited.length = 0;
  await assert.rejects(() => executeWithRouteFallback({
    taskType: "writer",
    primaryProvider: "anthropic",
    primaryModel: "claude-primary",
    createLlm,
    runAttempt: async (_llm, resolved) => {
      visited.push(resolved.model);
      if (resolved.model === "claude-primary") throw Object.assign(new Error("503 down"), { status: 503 });
      throw new ProductionBudgetExceededError("budget_exceeded");
    },
  }), ProductionBudgetExceededError);
  assert.deepEqual(visited, ["claude-primary", "gpt-bad-key"]);

  // primary cooling down and all backups fail -> message distinguishes failure from cooldown
  targetHealthRegistry.clear();
  targetHealthRegistry.recordFailure(
    { provider: "anthropic", model: "claude-primary" },
    { failureThreshold: 1, cooldownMs: 60_000 },
    "503",
  );
  await assert.rejects(() => executeWithRouteFallback({
    taskType: "writer",
    primaryProvider: "anthropic",
    primaryModel: "claude-primary",
    createLlm,
    runAttempt: async (_llm, resolved) => {
      throw Object.assign(new Error(`400 bad request from ${resolved.model}`), { status: 400 });
    },
  }), /所有备用目标均失败/);
});

test("#549 item 4: same-provider structured override inherits base protocol/format/reasoningEffort; cross-provider stays isolated", async (t) => {
  mockAppSettingsStore(t);
  await structuredFallbackSettings.saveStructuredFallbackSettings({
    enabled: false,
    provider: "openai",
    model: "gpt-base",
    requestProtocol: "openai_responses",
    structuredResponseFormat: "json_schema",
    reasoningEffort: "high",
    overrides: {
      same_inherit: { enabled: true, model: "gpt-override" },
      same_clear_effort: { enabled: true, provider: "openai", model: "gpt-override-no-effort", reasoningEffort: null },
      cross_provider: { enabled: true, provider: "deepseek", model: "deepseek-chat" },
    },
  });

  const inherited = await structuredFallbackSettings.getStructuredFallbackSettingsForTask("same_inherit");
  assert.equal(inherited.settings.provider, "openai");
  assert.equal(inherited.settings.model, "gpt-override");
  assert.equal(inherited.settings.requestProtocol, "openai_responses");
  assert.equal(inherited.settings.structuredResponseFormat, "json_schema");
  assert.equal(inherited.settings.reasoningEffort, "high");

  const cleared = await structuredFallbackSettings.getStructuredFallbackSettingsForTask("same_clear_effort");
  assert.equal(cleared.settings.requestProtocol, "openai_responses");
  assert.equal(cleared.settings.structuredResponseFormat, "json_schema");
  assert.equal(cleared.settings.reasoningEffort, null);

  const cross = await structuredFallbackSettings.getStructuredFallbackSettingsForTask("cross_provider");
  assert.equal(cross.settings.provider, "deepseek");
  assert.equal(cross.settings.requestProtocol, "auto");
  assert.equal(cross.settings.structuredResponseFormat, "auto");
  assert.equal(cross.settings.reasoningEffort, null);
});

test("#618/#549 item 5: route-side healthCooldown is ignored when route fallback is disabled", async (t) => {
  mockAppSettingsStore(t);
  const { resolveStructuredFallbackPlan } = require("../dist/llm/structuredFallbackPlan.js");

  await routeFallbackSettings.saveRouteFallbackSettings({
    enabled: false,
    healthCooldown: { enabled: true, failureThreshold: 1, cooldownMs: 60_000 },
    chains: {},
  });
  await structuredFallbackSettings.saveStructuredFallbackSettings({
    enabled: false,
    healthCooldown: { enabled: false, failureThreshold: 2, cooldownMs: 60_000 },
  });

  const disabledPlan = await resolveStructuredFallbackPlan({
    primaryTarget: { provider: "deepseek", model: "deepseek-chat" },
    taskType: "planner",
    defaultTemperature: 0.3,
  });
  assert.equal(disabledPlan.healthCooldown.enabled, false);

  await routeFallbackSettings.saveRouteFallbackSettings({ enabled: true });
  const enabledPlan = await resolveStructuredFallbackPlan({
    primaryTarget: { provider: "deepseek", model: "deepseek-chat" },
    taskType: "planner",
    defaultTemperature: 0.3,
  });
  assert.equal(enabledPlan.healthCooldown.enabled, true);
  assert.equal(enabledPlan.healthCooldown.failureThreshold, 1);
});

test("streamTextPrompt & streamStructuredPrompt resolvedModel reflects backup target after pre-first-chunk fallback (including ChapterWritingGraph truncation diagnostics)", async (t) => {
  mockAppSettingsStore(t);
  const promptRunner = require("../dist/prompting/core/promptRunner.js");
  const { chapterWriterPrompt } = require("../dist/prompting/prompts/novel/chapterWriter.prompts.js");
  const { genreTreePrompt } = require("../dist/prompting/prompts/genre/genre.prompts.js");
  const { loadRuntimeSource, invocationChainPassthrough } = require("./novelProduction/sourceHarness.cjs");

  await routeFallbackSettings.saveRouteFallbackSettings({
    enabled: true,
    healthCooldown: { enabled: false, failureThreshold: 2, cooldownMs: 60_000 },
    chains: {
      writer: [{ provider: "openai", model: "gpt-backup", requestProtocol: "openai_compatible" }],
      planner: [{ provider: "openai", model: "gpt-planner-backup", requestProtocol: "openai_compatible" }],
    },
  });

  const origGetResolved = factory.getResolvedLLMClientOptionsFromInstance;
  factory.getResolvedLLMClientOptionsFromInstance = (llm) => llm.__resolved;
  t.after(() => {
    factory.getResolvedLLMClientOptionsFromInstance = origGetResolved;
    promptRunner.setPromptRunnerLLMFactoryForTests(undefined);
  });

  let backupChunkFactory = () => ({ content: "backup-ok" });
  promptRunner.setPromptRunnerLLMFactoryForTests(async (provider, options = {}) => {
    const resolvedProvider = provider ?? "anthropic";
    const resolvedModel = options.model ?? "claude-primary";
    const isStructured = options.executionMode === "structured";
    const resolved = resolvedProvider === "anthropic"
      ? {
        provider: resolvedProvider,
        model: resolvedModel,
        requestProtocol: options.requestProtocol ?? "openai_compatible",
        reasoningEnabled: false,
        maxTokens: isStructured ? 12000 : 16384,
        budgetTrace: { source: "route", finalMaxTokens: isStructured ? 12000 : 16384 },
        modelRoute: isStructured ? "planner" : "writer",
        executionMode: options.executionMode ?? "plain",
        structuredStrategy: options.structuredStrategy ?? "prompt_json",
        structuredProfile: resolveStructuredOutputProfile({
          provider: resolvedProvider,
          model: resolvedModel,
          executionMode: options.executionMode ?? "plain",
        }),
      }
      : {
        provider: resolvedProvider,
        model: resolvedModel,
        requestProtocol: options.requestProtocol ?? "openai_compatible",
        reasoningEnabled: false,
        maxTokens: isStructured ? 4096 : 2048,
        budgetTrace: {
          source: isStructured ? "structured" : "endpoint",
          finalMaxTokens: isStructured ? 4096 : 2048,
        },
        modelRoute: isStructured ? "planner" : "writer",
        executionMode: options.executionMode ?? "plain",
        structuredStrategy: options.structuredStrategy ?? "prompt_json",
        structuredProfile: resolveStructuredOutputProfile({
          provider: resolvedProvider,
          model: resolvedModel,
          executionMode: options.executionMode ?? "plain",
        }),
        routeDegraded: options.routeDegraded,
        routeDegradedReason: options.routeDegradedReason,
        primaryErrorSummary: options.primaryErrorSummary,
        fallbackUsed: options.fallbackUsed,
      };
    return {
      __resolved: resolved,
      stream: async () => ({
        async *[Symbol.asyncIterator]() {
          if (resolvedProvider === "anthropic") {
            throw Object.assign(new Error("503 upstream overloaded"), { status: 503 });
          }
          yield backupChunkFactory({ isStructured });
        },
      }),
    };
  });

  // 1. streamTextPrompt: primary before iteration, backup on first chunk & after completion
  const handle = await promptRunner.streamTextPrompt({
    asset: chapterWriterPrompt,
    promptInput: { novelTitle: "测试书", chapterOrder: 1, chapterTitle: "测试章" },
    options: { provider: "anthropic", model: "claude-primary" },
  });
  assert.deepEqual(handle.resolvedModel, {
    provider: "anthropic",
    model: "claude-primary",
    maxTokens: 16384,
    budgetTrace: { source: "route", finalMaxTokens: 16384 },
    modelRoute: "writer",
  });
  let observedOnFirstChunk;
  let text = "";
  for await (const chunk of handle.stream) {
    if (!observedOnFirstChunk) {
      observedOnFirstChunk = handle.resolvedModel;
    }
    text += chunk.content;
  }
  assert.equal(text, "backup-ok");
  assert.deepEqual(observedOnFirstChunk, {
    provider: "openai",
    model: "gpt-backup",
    maxTokens: 2048,
    budgetTrace: { source: "endpoint", finalMaxTokens: 2048 },
    modelRoute: "writer",
  });
  const completedText = await handle.complete;
  assert.equal(completedText.meta.resolvedProvider, "openai");
  assert.equal(completedText.meta.resolvedModel, "gpt-backup");
  assert.deepEqual(handle.resolvedModel, observedOnFirstChunk);

  // 2. streamStructuredPrompt: primary before iteration, backup on first chunk & after completion
  const validGenreTree = { name: "都市", description: "都市题材", children: [] };
  backupChunkFactory = () => ({ content: JSON.stringify(validGenreTree) });
  const sHandle = await promptRunner.streamStructuredPrompt({
    asset: genreTreePrompt,
    promptInput: { prompt: "都市异能", retry: false, forceJson: true },
    options: { provider: "anthropic", model: "claude-primary" },
  });
  assert.deepEqual(sHandle.resolvedModel, {
    provider: "anthropic",
    model: "claude-primary",
    maxTokens: 12000,
    budgetTrace: { source: "route", finalMaxTokens: 12000 },
    modelRoute: "planner",
  });
  let sObservedOnFirstChunk;
  let sRaw = "";
  for await (const chunk of sHandle.stream) {
    if (!sObservedOnFirstChunk) {
      sObservedOnFirstChunk = sHandle.resolvedModel;
    }
    sRaw += chunk.content;
  }
  assert.equal(sRaw, JSON.stringify(validGenreTree));
  assert.deepEqual(sObservedOnFirstChunk, {
    provider: "openai",
    model: "gpt-planner-backup",
    maxTokens: 4096,
    budgetTrace: { source: "structured", finalMaxTokens: 4096 },
    modelRoute: "planner",
  });
  const completedStructured = await sHandle.complete;
  assert.equal(completedStructured.meta.resolvedProvider, "openai");
  assert.equal(completedStructured.meta.resolvedModel, "gpt-planner-backup");
  assert.deepEqual(sHandle.resolvedModel, sObservedOnFirstChunk);

  // 3. ChapterWritingGraph.createChapterStream truncation logs & error report backup target
  backupChunkFactory = () => ({
    content: "partial backup",
    response_metadata: { finish_reason: "length" },
  });
  const warnings = [];
  const { ChapterWritingGraph } = loadRuntimeSource("../chapterWritingGraph.ts", {
    "../../platform/llm/execution/WritingModelScope": {
      requestWritingModel: () => undefined,
      writingTargetOrDefault: (input) => ({ provider: input.provider ?? "deepseek", model: input.model }),
    },
    "../../llm/streaming": { getCurrentRequestAbortSignal: () => undefined },
    "../../llm/compatibility": invocationChainPassthrough,
    "../../prompting/core/contextBudget": { createContextBlock: (value) => value },
    "../../prompting/core/promptRunner": promptRunner,
    "../../prompting/context/promptContextResolution": {
      resolvePromptContextBlocksForAsset: async (input) => ({ blocks: input.fallbackBlocks }),
    },
    "../../prompting/prompts/novel/chapterLayeredContext": {
      resolveTargetWordRange: () => ({ targetWordCount: null, minWordCount: null, maxWordCount: null }),
      buildChapterWriterContextBlocks: () => [],
      sanitizeWriterContextBlocks: (blocks) => ({ allowedBlocks: blocks, removedBlockIds: [] }),
    },
    "../../prompting/prompts/novel/chapterWriter.prompts": { chapterWriterPrompt },
    "../../llm/modelRouter": { resolveModel: async () => ({ routeMaxTokens: undefined, maxTokens: 16384 }) },
    "@ai-novel/shared/types/novel": { normalizeWritingLanguage: (value) => value ?? "zh" },
    "./steering/bookSteeringDirectives": {
      formatActiveSteeringDirectivesForPrompt: () => "",
      readBookSteeringDirectives: async () => [],
    },
    "./NovelContinuationService": { NovelContinuationService: class {} },
    "./runtime/chapterEmptyContentError": { assertChapterContentNotEmpty: (content) => content },
    "../../db/prisma": { prisma: { novel: { findUnique: async () => null } } },
    "./novelP0Utils": { toText: (value) => (typeof value === "string" ? value : "") },
    "./runtime/writing": { buildContinuationBudget: () => null },
  });
  const graph = new ChapterWritingGraph({
    enforceOpeningDiversity: async (_novelId, _order, _title, content) => ({
      content,
      rewritten: false,
      maxSimilarity: 0,
    }),
    saveDraftAndArtifacts: async () => {},
    logInfo: () => {},
    logWarn: (...args) => warnings.push(args),
  });
  const graphStream = await graph.createChapterStream({
    novelId: "novel-1",
    novelTitle: "Fixture",
    chapter: { id: "chapter-1", order: 1, title: "Chapter" },
    contextPackage: {
      chapter: {},
      chapterWriteContext: { chapterMission: { targetWordCount: null } },
      continuation: {},
    },
    options: { provider: "anthropic", model: "claude-primary" },
  });
  let caught;
  try {
    for await (const _chunk of graphStream.stream) {
      // consume until truncation error
    }
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof Error, "truncated backup stream must throw");
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0][1].provider, "openai");
  assert.equal(warnings[0][1].model, "gpt-backup");
  assert.equal(warnings[0][1].maxTokens, 2048);
  assert.equal(warnings[0][1].budgetSource, "endpoint");
  assert.match(caught.message, /openai\/gpt-backup/);
  assert.match(caught.message, /2048 Token/);
  assert.match(caught.message, /模型兼容性输出上限/);
  assert.doesNotMatch(caught.message, /claude-primary/);
  assert.doesNotMatch(caught.message, /16384 Token/);
});
