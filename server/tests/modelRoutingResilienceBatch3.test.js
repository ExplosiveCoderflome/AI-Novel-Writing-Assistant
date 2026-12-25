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
});
