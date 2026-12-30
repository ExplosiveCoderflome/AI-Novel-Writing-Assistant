require("../scripts/testing/sqlite-preload.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { once } = require("node:events");
const { prisma } = require("../dist/db/prisma");
const auth = require("../dist/middleware/auth");
const { errorHandler } = require("../dist/middleware/errorHandler");
const llmRouter = require("../dist/routes/llm").default;
const { registerModelCompatibilityRoutes } = require("../dist/llm/compatibility/http");
const compat = require("../dist/llm/compatibility");
const factory = require("../dist/llm/factory");
const { resolveEffectiveModelRoutePreflight } = require("../dist/llm/effectiveModelConfig");
const { classifyVisionSupport, resolveModelCapabilities, resolveModelCapacitySummary } = require("../dist/llm/modelCapabilities");
const { saveProviderRequestProtocol } = require("../dist/services/settings/ProviderProtocolSettingsService");
const { saveStructuredFallbackSettings } = require("../dist/llm/structuredFallbackSettings");
const { saveRouteFallbackSettings } = require("../dist/llm/routeFallbackSettings");
const { saveUseProviderDefaultOutputLimit } = require("../dist/platform/llm/execution");
const { saveLLMSelectionSettings, getLLMSelectionSettings } = require("../dist/services/settings/LLMSelectionSettingsService");
const { createKernelPromptPreparer, captureKernelModelPolicy, createKernelFrozenModelPolicy } = require("../dist/app/director/productionKernel");
const {
  buildKernelPatchPromptRequest,
  checkArtifactPromptContextBudget,
  createArtifactExtractionPort,
  createPayoffExtractionPort,
  createTimelineArtifactPorts,
} = require("../dist/modules/production");
const { patchInput } = require("./production/prompts/nativeFixture.cjs");
const { resolveShortStoryConfiguredContextWindow } = require("../dist/modules/novel/short-story/application/shortStoryAuditPolicy");
const { resolveConfiguredModelContextWindow } = require("../dist/llm/effectiveModelConfig");
const { computeEffectiveOutputBudget } = require("../dist/llm/outputBudgetResolver");

test.mock.method(auth, "authMiddleware", (_req, _res, next) => next());

async function startApp(mount) {
  const app = express();
  app.use(express.json());
  mount(app);
  app.use(errorHandler);
  const server = app.listen(0);
  await once(server, "listening");
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test("Stage 1A: per-model independent capacity overrides, cross-provider isolation, non-default editing, field-level reset, and restart persistence", async (t) => {
  await prisma.aPIKey.upsert({
    where: { provider: "custom_relay_a" },
    create: {
      provider: "custom_relay_a",
      displayName: "Relay A",
      key: "sk-a",
      model: "model-default",
      baseURL: "https://relay-a.invalid/v1",
      authMode: "bearer",
      isActive: true,
    },
    update: {
      key: "sk-a",
      model: "model-default",
      baseURL: "https://relay-a.invalid/v1",
      isActive: true,
    },
  });
  await prisma.aPIKey.upsert({
    where: { provider: "custom_relay_b" },
    create: {
      provider: "custom_relay_b",
      displayName: "Relay B",
      key: "sk-b",
      model: "model-shared",
      baseURL: "https://relay-b.invalid/v1",
      authMode: "bearer",
      isActive: true,
    },
    update: {
      key: "sk-b",
      model: "model-shared",
      baseURL: "https://relay-b.invalid/v1",
      isActive: true,
    },
  });
  await factory.loadProviderApiKeys();

  const { baseUrl, close } = await startApp((app) => {
    registerModelCompatibilityRoutes(app);
  });
  t.after(close);

  // Save probed structured capability first on a non-default model under relay_a
  const nonDefaultIdentity = {
    provider: "custom_relay_a",
    model: "model-shared",
    baseURL: "https://relay-a.invalid/v1",
  };
  await compat.saveCapability(nonDefaultIdentity, {
    ...compat.builtinCapability(nonDefaultIdentity),
    source: "probed",
    structuredModes: ["json_object", "prompt_only"],
    thinkingToggle: { supported: true, control: "enable_thinking", effort: false },
  });

  // Edit non-default model capacity via HTTP PUT with model param (1,000,000 context, 128,000 output)
  const putA = await fetch(`${baseUrl}/model-compat/custom_relay_a`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: "model-shared",
      capacityOverride: { maxContext: 1_000_000, maxOutputTokens: 128_000 },
    }),
  });
  assert.equal(putA.status, 200);
  const putAData = (await putA.json()).data;
  assert.equal(putAData.model, "model-shared");
  assert.equal(putAData.capacity.contextWindow.value, 1_000_000);
  assert.equal(putAData.capacity.contextWindow.source, "user_override");
  assert.equal(putAData.capacity.maxOutputTokens.value, 128_000);
  assert.equal(putAData.capacity.maxOutputTokens.source, "user_override");
  // Saving capacityOverride MUST NOT freeze probed structuredModes into user_override!
  assert.equal(putAData.profile.source, "probed");
  assert.deepEqual(putAData.profile.structuredModes, ["json_object", "prompt_only"]);

  // Provider's default model stayed untouched
  const providerRow = await prisma.aPIKey.findUnique({ where: { provider: "custom_relay_a" } });
  assert.equal(providerRow.model, "model-default");

  // Same-named model under relay_b gets independent limits
  const putB = await fetch(`${baseUrl}/model-compat/custom_relay_b`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: "model-shared",
      capacityOverride: { maxContext: 128_000, maxOutputTokens: 16_384 },
    }),
  });
  assert.equal(putB.status, 200);

  // Simulate process restart by clearing in-memory cache completely
  compat.invalidateCapabilityCache();

  const getA = await (await fetch(`${baseUrl}/model-compat/custom_relay_a?model=model-shared`)).json();
  const getB = await (await fetch(`${baseUrl}/model-compat/custom_relay_b?model=model-shared`)).json();
  const getADefault = await (await fetch(`${baseUrl}/model-compat/custom_relay_a?model=model-default`)).json();

  assert.equal(getA.data.capacity.contextWindow.value, 1_000_000);
  assert.equal(getA.data.capacity.maxOutputTokens.value, 128_000);
  assert.equal(getB.data.capacity.contextWindow.value, 128_000);
  assert.equal(getB.data.capacity.maxOutputTokens.value, 16_384);
  assert.equal(getADefault.data.capacity.contextWindow.value, null);
  assert.equal(getADefault.data.capacity.maxOutputTokens.value, null);

  // Subsequent probe update MUST NOT overwrite user's capacityOverride
  await compat.saveCapability(nonDefaultIdentity, {
    ...compat.builtinCapability(nonDefaultIdentity),
    source: "probed",
    structuredModes: ["json_schema", "json_object", "prompt_only"],
  });
  const afterProbe = await compat.loadCapability(nonDefaultIdentity, { fresh: true });
  assert.equal(afterProbe.maxContext, 1_000_000);
  assert.equal(afterProbe.maxOutputTokens, 128_000);
  assert.equal(afterProbe.structuredModes[0], "json_schema");

  // Save a manual structured override, then reset ONLY maxContext -> structured override & maxOutputTokens stay intact!
  await compat.saveCapability(nonDefaultIdentity, {
    ...afterProbe,
    source: "user_override",
    structuredModes: ["tool_calling", "prompt_only"],
  });
  const resetContextRes = await fetch(`${baseUrl}/model-compat/custom_relay_a`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: "model-shared",
      capacityOverride: { maxContext: null },
    }),
  });
  assert.equal(resetContextRes.status, 200);
  const resetData = (await resetContextRes.json()).data;
  assert.equal(resetData.capacity.contextWindow.userOverride, null);
  assert.equal(resetData.capacity.maxOutputTokens.value, 128_000);
  assert.equal(resetData.profile.source, "user_override");
  assert.deepEqual(resetData.profile.structuredModes, ["tool_calling", "prompt_only"]);
});

test("Stage 1B: 128K output works when explicitly requested without inflating ordinary task budgets or being truncated by 32K caps", async () => {
  await saveUseProviderDefaultOutputLimit(false);
  await prisma.aPIKey.upsert({
    where: { provider: "custom_highcap" },
    create: {
      provider: "custom_highcap",
      displayName: "High Cap Relay",
      key: "sk-hc",
      model: "ultra-1m",
      baseURL: "https://highcap.invalid/v1",
      authMode: "bearer",
      isActive: true,
    },
    update: {
      key: "sk-hc",
      model: "ultra-1m",
      baseURL: "https://highcap.invalid/v1",
      isActive: true,
    },
  });
  await factory.loadProviderApiKeys();

  const identity = { provider: "custom_highcap", model: "ultra-1m", baseURL: "https://highcap.invalid/v1" };
  await compat.saveCapacityOverride(identity, { maxContext: 1_000_000, maxOutputTokens: 128_000 });

  // 1. Persisting 128,000 in LLMSelectionSettings is NOT truncated to 32,768
  const savedSel = await saveLLMSelectionSettings({
    provider: "custom_highcap",
    model: "ultra-1m",
    temperature: 0.7,
    maxTokens: 128_000,
  });
  assert.equal(savedSel.maxTokens, 128_000);
  assert.equal((await getLLMSelectionSettings()).maxTokens, 128_000);

  // 2. Explicit 128,000 request honors 128,000
  const explicit128k = await factory.resolveLLMClientOptions("custom_highcap", {
    model: "ultra-1m",
    maxTokens: 128_000,
  });
  assert.equal(explicit128k.maxTokens, 128_000);
  assert.equal(explicit128k.budgetTrace.source, "task");

  // 3. Ordinary chapter task without explicit 128K stays at default task budget (16,384), NOT inflated to 128,000!
  const normalTask = await factory.resolveLLMClientOptions("custom_highcap", {
    model: "ultra-1m",
  });
  assert.equal(normalTask.maxTokens, 16_384);
  assert.equal(normalTask.budgetTrace.source, "automatic");

  // 3b. P0-2 regression: preflight with blank route maxTokens MUST match runtime (16,384 task_default),
  // NOT report model capability ceiling 128,000 as effective task output!
  const highCapPreflight = await resolveEffectiveModelRoutePreflight({
    taskType: "writer",
    provider: "custom_highcap",
    model: "ultra-1m",
    maxTokens: null,
  });
  assert.equal(highCapPreflight.effectiveSummary.effectiveMaxTokens, normalTask.maxTokens);
  assert.equal(highCapPreflight.effectiveSummary.effectiveMaxTokens, 16_384);
  assert.equal(highCapPreflight.effectiveSummary.budgetSource, "task_default");
  assert.equal(highCapPreflight.effectiveSummary.maxOutputTokens, 128_000);
  assert.equal(highCapPreflight.effectiveSummary.contextWindow, 1_000_000);

  // 4. Capabilities on custom relay reflect user_override instead of unknown, while vision stays "unknown" (never falsely unsupported)
  const caps = resolveModelCapabilities(identity);
  assert.equal(caps.capabilitySource, "user_override");
  assert.equal(caps.contextWindow, 1_000_000);
  assert.equal(caps.maxOutputTokens, 128_000);
  assert.equal(classifyVisionSupport(caps), "unknown");
  const summary = resolveModelCapacitySummary(identity);
  assert.equal(summary.contextWindow.source, "user_override");
  assert.equal(summary.maxOutputTokens.source, "user_override");
});

test("Stage 1C-1: preflight aligns with runtime on protocol, endpoint cap, provider-default limit, and task-appropriate fallback", async (t) => {
  await prisma.aPIKey.upsert({
    where: { provider: "custom_preflight" },
    create: {
      provider: "custom_preflight",
      displayName: "Preflight Relay",
      key: "sk-pf",
      model: "pf-model",
      baseURL: "https://preflight.invalid/v1",
      authMode: "bearer",
      isActive: true,
    },
    update: {
      key: "sk-pf",
      model: "pf-model",
      baseURL: "https://preflight.invalid/v1",
      isActive: true,
    },
  });
  await saveProviderRequestProtocol("custom_preflight", "openai_responses");
  await factory.reloadProviderSecretCache("custom_preflight");

  const identity = { provider: "custom_preflight", model: "pf-model", baseURL: "https://preflight.invalid/v1" };
  await compat.saveCapacityOverride(identity, { maxContext: 256_000, maxOutputTokens: 4_096 });
  await saveUseProviderDefaultOutputLimit(false);
  await saveStructuredFallbackSettings({
    enabled: true,
    provider: "openai",
    model: "gpt-fallback",
  });
  await saveRouteFallbackSettings({
    enabled: false,
    chains: {},
  });
  t.after(async () => {
    await saveUseProviderDefaultOutputLimit(false);
    await saveStructuredFallbackSettings({ enabled: false });
    await saveRouteFallbackSettings({ enabled: false, chains: {} });
  });

  // Case A: route asks 8192, model cap is 4096, protocol is "auto" (provider default openai_responses)
  const writerPreflight = await resolveEffectiveModelRoutePreflight({
    taskType: "writer",
    provider: "custom_preflight",
    model: "pf-model",
    requestProtocol: "auto",
    maxTokens: 8_192,
  });
  const writerRuntime = await factory.resolveLLMClientOptions("custom_preflight", {
    model: "pf-model",
    requestProtocol: "auto",
    maxTokens: 8_192,
  });
  assert.equal(writerPreflight.effectiveSummary.requestProtocol, "openai_responses");
  assert.equal(writerPreflight.effectiveSummary.requestProtocol, writerRuntime.requestProtocol);
  assert.equal(writerPreflight.effectiveSummary.effectiveMaxTokens, 4_096);
  assert.equal(writerPreflight.effectiveSummary.effectiveMaxTokens, writerRuntime.maxTokens);
  assert.equal(writerPreflight.effectiveSummary.budgetSource, "endpoint_cap");
  assert.equal(writerPreflight.effectiveSummary.contextWindow, 256_000);
  // Text task (`writer`) MUST NOT report global structuredFallbackSettings as enabled!
  assert.equal(writerPreflight.effectiveSummary.fallbackScope, "route_chain");
  assert.equal(writerPreflight.effectiveSummary.fallbackEnabled, false);
  assert.equal(writerPreflight.effectiveSummary.fallbackTarget, null);

  // Enable route fallback chain for writer -> now writer preflight reports route chain backup
  await saveRouteFallbackSettings({
    enabled: true,
    chains: { writer: [{ provider: "deepseek", model: "deepseek-backup" }] },
  });
  const writerWithChain = await resolveEffectiveModelRoutePreflight({
    taskType: "writer",
    provider: "custom_preflight",
    model: "pf-model",
    requestProtocol: "auto",
    maxTokens: 8_192,
  });
  assert.equal(writerWithChain.effectiveSummary.fallbackEnabled, true);
  assert.deepEqual(writerWithChain.effectiveSummary.fallbackTarget, {
    provider: "deepseek",
    model: "deepseek-backup",
  });

  // Structured task (`planner`) still reports structured fallback
  const plannerPreflight = await resolveEffectiveModelRoutePreflight({
    taskType: "planner",
    provider: "custom_preflight",
    model: "pf-model",
    requestProtocol: "auto",
    maxTokens: 8_192,
  });
  assert.equal(plannerPreflight.effectiveSummary.fallbackScope, "structured_fallback");
  assert.equal(plannerPreflight.effectiveSummary.fallbackEnabled, true);
  assert.deepEqual(plannerPreflight.effectiveSummary.fallbackTarget, {
    provider: "openai",
    model: "gpt-fallback",
  });

  // Case B: enable useProviderDefaultOutputLimit -> preflight & runtime both omit limit
  await saveUseProviderDefaultOutputLimit(true);
  const defaultLimitPreflight = await resolveEffectiveModelRoutePreflight({
    taskType: "writer",
    provider: "custom_preflight",
    model: "pf-model",
    requestProtocol: "auto",
    maxTokens: 8_192,
  });
  const defaultLimitRuntime = await factory.resolveLLMClientOptions("custom_preflight", {
    model: "pf-model",
    requestProtocol: "auto",
    maxTokens: 8_192,
  });
  assert.equal(defaultLimitPreflight.effectiveSummary.effectiveMaxTokens, null);
  assert.equal(defaultLimitPreflight.effectiveSummary.budgetSource, "provider_default");
  assert.equal(defaultLimitRuntime.maxTokens, undefined);
  assert.equal(defaultLimitRuntime.budgetTrace.source, "provider");

  // Also verify HTTP route /llm/model-routes/preflight returns identical summary
  const { baseUrl, close } = await startApp((app) => app.use("/llm", llmRouter));
  t.after(close);
  const httpRes = await fetch(`${baseUrl}/llm/model-routes/preflight`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      taskType: "writer",
      provider: "custom_preflight",
      model: "pf-model",
      requestProtocol: "auto",
      maxTokens: 8_192,
    }),
  });
  assert.equal(httpRes.status, 200);
  const httpBody = await httpRes.json();
  assert.equal(httpBody.data.effectiveSummary.requestProtocol, "openai_responses");
  assert.equal(httpBody.data.effectiveSummary.budgetSource, "provider_default");
  assert.equal(httpBody.data.effectiveSummary.effectiveMaxTokens, null);
});

test("Stage 1C-2: director preflight evaluates primary (131K/16K) and fallback (32K/4K) budgets independently without false cross-model rejection", async () => {
  const base = {
    provider: "openai",
    providerName: "fixture",
    model: "primary-131k",
    temperature: 0.3,
    baseURL: "https://models.invalid/v1",
    authMode: "bearer",
    apiKey: "fixture-key",
    concurrencyLimit: 0,
    requestIntervalMs: 0,
    reasoningEnabled: false,
    reasoningEffort: null,
    includeRawResponse: false,
    requestProtocol: "openai_compatible",
    executionMode: "plain",
    reasoningForcedOff: false,
    modelRoute: "repair",
    routeDegraded: false,
  };

  const resolveModel = async (provider, options) => ({
    ...base,
    provider,
    model: options.model,
    temperature: options.temperature ?? 0.3,
    maxTokens: options.model === "fallback-32k" ? 4_096 : (options.maxTokens ?? 16_384),
    executionMode: options.executionMode ?? "plain",
    structuredStrategy: options.structuredStrategy ?? null,
    taskType: options.taskType,
  });

  const preparer = createKernelPromptPreparer({
    resolveModel,
    contextWindowFor: async (_provider, model) => (model === "fallback-32k" ? 32_768 : 131_072),
    readFallback: async () => ({
      enabled: true,
      provider: "openai",
      model: "fallback-32k",
      temperature: 0.2,
      maxTokens: 4_096,
      retryCount: 1,
      requestProtocol: "auto",
      structuredResponseFormat: "auto",
      reasoningEffort: null,
    }),
  });

  // Construct ~20,000-token input:
  // Primary: 20,000 + 16,384 + 1,024 = 37,408 <= 131,072 (OK)
  // Fallback: 20,000 + 4,096 + 1,024 = 25,120 <= 32,768 (OK)
  // Old buggy cross-model check: 20,000 + 16,384 + 1,024 = 37,408 > 32,768 (FALSE REJECT!)
  const request = buildKernelPatchPromptRequest({
    ...patchInput(),
    chapterContent: "这一段用来构造两万左右的上下文预算测试正文。".repeat(900),
  });
  request.options = {
    ...request.options,
    provider: "openai",
    model: "primary-131k",
    maxTokens: 16_384,
  };

  const prepared = await preparer.prepare(request);
  assert.ok(prepared.description.identity);
  assert.ok(Array.isArray(prepared.description.targetBudgets) && prepared.description.targetBudgets.length >= 2);
  // P0-3 regression: downstream chapter extraction, payoff extraction, and timeline extraction
  // MUST NOT falsely reject multi-target primary(131K/16K)+fallback(32K/4K) descriptions!
  assert.equal(checkArtifactPromptContextBudget(prepared.description, 1024).ok, true);

  const chapterExtractPort = createArtifactExtractionPort({
    read: async () => ({
      novelTitle: "测试书",
      chapterTitle: "第1章",
      characterNames: [],
      worldRules: [],
      recentSummaries: [],
      previousCharacterStates: [],
      previousLocations: [],
      previousFactions: [],
    }),
    describePrompt: async () => prepared.description,
    invokePrompt: async () => ({ output: {} }),
  });
  const extractedPrepared = await chapterExtractPort.prepare({
    content: "章节正文",
    contentHash: "hash-1",
    run: {
      progress: { unit: { novelId: "n1", chapterId: "c1", order: 1 } },
      snapshots: {
        profile: { capabilities: [] },
        model: { provider: "openai", model: "primary-131k", configVersion: "v1" },
      },
      artifacts: {},
    },
  });
  assert.ok(extractedPrepared.inputFingerprint);

  const payoffPort = createPayoffExtractionPort({
    read: async () => ({
      novelTitle: "测试书",
      chapterOrder: 1,
      chapterTitle: "第1章",
      chapterContent: "章节正文",
      existingPayoffs: [],
    }),
    describePrompt: async () => prepared.description,
    invokePrompt: async () => ({ output: {} }),
  });
  const payoffPrepared = await payoffPort.prepare({
    content: "章节正文",
    contentHash: "hash-1",
    run: {
      progress: { unit: { novelId: "n1", chapterId: "c1", order: 1 } },
      snapshots: { profile: { capabilities: [] }, model: { provider: "openai", model: "primary-131k" } },
      artifacts: {},
    },
  });
  assert.ok(payoffPrepared.inputFingerprint);

  const timelinePorts = createTimelineArtifactPorts({
    extractor: { extractFromChapter: async () => ({}), normalizeEvents: () => [], normalizeHooks: () => [] },
    checker: { checkChapter: () => ({ passed: true, violations: [] }) },
    consumer: { apply: async () => {} },
    describePrompt: async () => prepared.description,
  });
  const timelinePrepared = await timelinePorts.extraction.prepare({
    content: "章节正文",
    contentHash: "hash-1",
    run: {
      progress: { unit: { novelId: "n1", chapterId: "c1", order: 1 } },
      snapshots: { profile: { capabilities: [] }, model: { provider: "openai", model: "primary-131k" } },
      artifacts: {
        prepared: {
          novelTitle: "测试书",
          chapterTitle: "第1章",
          contextPackage: {
            chapter: { expectation: "推进主线" },
            timelineContext: { events: [] },
          },
        },
      },
    },
  });
  assert.ok(timelinePrepared.inputFingerprint);

  // Real overflow on fallback inside downstream extraction MUST still reject!
  const overflowDescription = {
    ...prepared.description,
    targetBudgets: [
      { provider: "openai", model: "primary-131k", contextWindow: 131_072, outputTokens: 16_384, inputTokenCount: 24_406 },
      { provider: "openai", model: "fallback-32k", contextWindow: 10_000, outputTokens: 4_096, inputTokenCount: 24_406 },
    ],
  };
  assert.equal(checkArtifactPromptContextBudget(overflowDescription, 1024).ok, false);

  // Real overflow on fallback (window = 10,000 < 20,000 + 4,096 + 1,024) MUST still reject with clear target identity!
  const tightPreparer = createKernelPromptPreparer({
    resolveModel,
    contextWindowFor: async (_provider, model) => (model === "fallback-32k" ? 10_000 : 131_072),
    readFallback: async () => ({
      enabled: true,
      provider: "openai",
      model: "fallback-32k",
      temperature: 0.2,
      maxTokens: 4_096,
      retryCount: 1,
      requestProtocol: "auto",
      structuredResponseFormat: "auto",
      reasoningEffort: null,
    }),
  });
  await assert.rejects(
    () => tightPreparer.prepare(request),
    /fallback-32k.*上下文|context/i,
  );
});

test("Stage 1C-3 & 1C-4: unified configured maxContext feeds director/short-story, running frozen snapshot stays intact, and worker refresh picks up DB updates", async (t) => {
  const prevEnv = process.env.PRODUCTION_KERNEL_MODEL_WINDOWS;
  delete process.env.PRODUCTION_KERNEL_MODEL_WINDOWS;
  t.after(() => {
    if (prevEnv === undefined) delete process.env.PRODUCTION_KERNEL_MODEL_WINDOWS;
    else process.env.PRODUCTION_KERNEL_MODEL_WINDOWS = prevEnv;
  });

  await prisma.aPIKey.upsert({
    where: { provider: "custom_worker_sync" },
    create: {
      provider: "custom_worker_sync",
      displayName: "Worker Sync Provider",
      key: "sk-ws",
      model: "ws-model",
      baseURL: "https://worker-sync.invalid/v1",
      authMode: "bearer",
      isActive: true,
    },
    update: {
      key: "sk-ws",
      model: "ws-model",
      baseURL: "https://worker-sync.invalid/v1",
      isActive: true,
    },
  });
  await saveProviderRequestProtocol("custom_worker_sync", "openai_compatible");
  await factory.loadProviderApiKeys();

  const identity = {
    provider: "custom_worker_sync",
    model: "ws-model",
    baseURL: "https://worker-sync.invalid/v1",
  };
  await compat.saveCapacityOverride(identity, { maxContext: 200_000, maxOutputTokens: 32_768 });

  // 1. Short-story unified window reads user-saved DB maxContext without env var
  const shortStoryWin = await resolveShortStoryConfiguredContextWindow("custom_worker_sync", "ws-model");
  assert.equal(shortStoryWin, 200_000);

  // 1b. P1-4 regression: user-saved maxContext (1,000,000) MUST take precedence over legacy env PRODUCTION_KERNEL_MODEL_WINDOWS (32,768),
  // and resetting user maxContext to null falls back to env (32,768)!
  process.env.PRODUCTION_KERNEL_MODEL_WINDOWS = JSON.stringify([
    { provider: "custom_worker_sync", model: "ws-model", contextWindow: 32_768 },
  ]);
  await compat.saveCapacityOverride(identity, { maxContext: 1_000_000 });
  const preflightOverEnv = await resolveEffectiveModelRoutePreflight({
    taskType: "writer",
    provider: "custom_worker_sync",
    model: "ws-model",
  });
  assert.equal(preflightOverEnv.effectiveSummary.contextWindow, 1_000_000);
  assert.equal(await resolveConfiguredModelContextWindow("custom_worker_sync", "ws-model", { fresh: true }), 1_000_000);
  assert.equal(await resolveShortStoryConfiguredContextWindow("custom_worker_sync", "ws-model"), 1_000_000);

  await compat.saveCapacityOverride(identity, { maxContext: null });
  assert.equal(await resolveConfiguredModelContextWindow("custom_worker_sync", "ws-model", { fresh: true }), 32_768);
  assert.equal(await resolveShortStoryConfiguredContextWindow("custom_worker_sync", "ws-model"), 32_768);

  delete process.env.PRODUCTION_KERNEL_MODEL_WINDOWS;
  await compat.saveCapacityOverride(identity, { maxContext: 200_000 });

  // 2. Director captureKernelModelPolicy reads user-saved DB maxContext without env var
  const contract = {
    novelId: "novel-stage1",
    modelConfig: { route: "custom_worker_sync", model: "ws-model" },
  };
  const policy1 = await captureKernelModelPolicy(contract);
  assert.equal(policy1.windows[0].contextWindow, 200_000);

  // 3. Frozen snapshot on an already-running director retains 200,000 even after DB changes to 500,000
  const frozen = createKernelFrozenModelPolicy(policy1, () => captureKernelModelPolicy(contract));
  await compat.saveCapacityOverride(identity, { maxContext: 500_000, maxOutputTokens: 64_000 });
  assert.equal(await frozen.contextWindowFor("custom_worker_sync", "ws-model"), 200_000);
  // And assertCurrent detects the drift against frozen snapshot
  await assert.rejects(() => frozen.assertCurrent(), /snapshot|冲突|conflict/i);

  // 4. Simulate another process updating DB protocol directly (bypassing in-memory listener)
  await prisma.appSetting.upsert({
    where: { key: "provider.requestProtocol.custom_worker_sync" },
    create: { key: "provider.requestProtocol.custom_worker_sync", value: "openai_responses" },
    update: { value: "openai_responses" },
  });
  // Before worker refresh, stale cache still holds openai_compatible
  const beforeRefresh = await factory.resolveLLMClientOptions("custom_worker_sync", { model: "ws-model" });
  assert.equal(beforeRefresh.requestProtocol, "openai_compatible");

  // Worker refresh picks up new DB protocol + new maxOutputTokens immediately
  await factory.refreshRuntimeProviderSettings();
  const afterRefresh = await factory.resolveLLMClientOptions("custom_worker_sync", {
    model: "ws-model",
    maxTokens: 64_000,
    fresh: true,
  });
  assert.equal(afterRefresh.requestProtocol, "openai_responses");
  assert.equal(afterRefresh.maxTokens, 64_000);
});

test("Stage 1C-5 (P1 regression): built-in providers with default baseURL, explicit official URL, env baseURL, and custom relay share exact identity across save, preflight, runtime, director, and short-story", async (t) => {
  const prevEnvWindows = process.env.PRODUCTION_KERNEL_MODEL_WINDOWS;
  const prevDeepseekBase = process.env.DEEPSEEK_BASE_URL;
  delete process.env.PRODUCTION_KERNEL_MODEL_WINDOWS;
  delete process.env.DEEPSEEK_BASE_URL;
  t.after(() => {
    if (prevEnvWindows === undefined) delete process.env.PRODUCTION_KERNEL_MODEL_WINDOWS;
    else process.env.PRODUCTION_KERNEL_MODEL_WINDOWS = prevEnvWindows;
    if (prevDeepseekBase === undefined) delete process.env.DEEPSEEK_BASE_URL;
    else process.env.DEEPSEEK_BASE_URL = prevDeepseekBase;
  });

  await saveUseProviderDefaultOutputLimit(false);

  const { baseUrl, close } = await startApp((app) => {
    registerModelCompatibilityRoutes(app);
  });
  t.after(close);

  // 1. Built-in OpenAI with blank/null baseURL in DB (user left API URL blank -> uses default official URL)
  await prisma.aPIKey.upsert({
    where: { provider: "openai" },
    create: {
      provider: "openai",
      key: "sk-openai-default",
      model: "gpt-5",
      baseURL: null,
      authMode: "bearer",
      isActive: true,
    },
    update: {
      key: "sk-openai-default",
      model: "gpt-5",
      baseURL: null,
      isActive: true,
    },
  });
  await factory.reloadProviderSecretCache("openai");

  const putOpenAi = await fetch(`${baseUrl}/model-compat/openai`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: "gpt-5",
      capacityOverride: { maxContext: 1_000_000, maxOutputTokens: 4_096 },
    }),
  });
  assert.equal(putOpenAi.status, 200);
  compat.invalidateCapabilityCache();

  // Verify ALL readers agree when DB baseURL is null (default URL)
  const openaiPreflight = await resolveEffectiveModelRoutePreflight({
    taskType: "writer",
    provider: "openai",
    model: "gpt-5",
    maxTokens: null,
  });
  const openaiRuntime = await factory.resolveLLMClientOptions("openai", { model: "gpt-5", fresh: true });
  const openaiDirectorWindow = await resolveConfiguredModelContextWindow("openai", "gpt-5", { fresh: true });
  const openaiShortStoryWindow = await resolveShortStoryConfiguredContextWindow("openai", "gpt-5");
  const openaiPolicy = await captureKernelModelPolicy({
    novelId: "novel-openai-default",
    modelConfig: { route: "openai", model: "gpt-5" },
  });

  assert.equal(openaiPreflight.effectiveSummary.contextWindow, 1_000_000);
  assert.equal(openaiPreflight.effectiveSummary.effectiveMaxTokens, 4_096);
  assert.equal(openaiPreflight.effectiveSummary.effectiveMaxTokens, openaiRuntime.maxTokens);
  assert.equal(openaiPreflight.effectiveSummary.budgetSource, "endpoint_cap");
  assert.equal(openaiDirectorWindow, 1_000_000);
  assert.equal(openaiShortStoryWindow, 1_000_000);
  assert.equal(openaiPolicy.windows[0].contextWindow, 1_000_000);

  // 2. Explicit official default URL produces the exact same identity & readback
  await prisma.aPIKey.update({
    where: { provider: "openai" },
    data: { baseURL: "https://api.openai.com/v1" },
  });
  await factory.reloadProviderSecretCache("openai");
  compat.invalidateCapabilityCache();

  const openaiExplicitPreflight = await resolveEffectiveModelRoutePreflight({
    taskType: "writer",
    provider: "openai",
    model: "gpt-5",
    maxTokens: null,
  });
  assert.equal(openaiExplicitPreflight.effectiveSummary.contextWindow, 1_000_000);
  assert.equal(openaiExplicitPreflight.effectiveSummary.effectiveMaxTokens, 4_096);
  assert.equal(await resolveConfiguredModelContextWindow("openai", "gpt-5", { fresh: true }), 1_000_000);

  // 3. Built-in DeepSeek with env-specified DEEPSEEK_BASE_URL (DB baseURL is null)
  process.env.DEEPSEEK_BASE_URL = "https://env-deepseek-relay.invalid/v1";
  await prisma.aPIKey.upsert({
    where: { provider: "deepseek" },
    create: {
      provider: "deepseek",
      key: "sk-ds-env",
      model: "deepseek-pro",
      baseURL: null,
      authMode: "bearer",
      isActive: true,
    },
    update: {
      key: "sk-ds-env",
      model: "deepseek-pro",
      baseURL: null,
      isActive: true,
    },
  });
  await factory.reloadProviderSecretCache("deepseek");

  const putDs = await fetch(`${baseUrl}/model-compat/deepseek`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: "deepseek-pro",
      capacityOverride: { maxContext: 512_000, maxOutputTokens: 8_192 },
    }),
  });
  assert.equal(putDs.status, 200);
  compat.invalidateCapabilityCache();

  const dsPreflight = await resolveEffectiveModelRoutePreflight({
    taskType: "writer",
    provider: "deepseek",
    model: "deepseek-pro",
    maxTokens: null,
  });
  const dsRuntime = await factory.resolveLLMClientOptions("deepseek", { model: "deepseek-pro", fresh: true });
  assert.equal(dsPreflight.effectiveSummary.contextWindow, 512_000);
  assert.equal(dsPreflight.effectiveSummary.effectiveMaxTokens, 8_192);
  assert.equal(dsRuntime.maxTokens, 8_192);
  assert.equal(await resolveConfiguredModelContextWindow("deepseek", "deepseek-pro", { fresh: true }), 512_000);
  assert.equal(await resolveShortStoryConfiguredContextWindow("deepseek", "deepseek-pro"), 512_000);

  // 4. Built-in Anthropic with default URL (baseURL null) + custom relay isolation
  await prisma.aPIKey.upsert({
    where: { provider: "anthropic" },
    create: {
      provider: "anthropic",
      key: "sk-ant-default",
      model: "claude-sonnet-4-5",
      baseURL: null,
      authMode: "x-api-key",
      isActive: true,
    },
    update: {
      key: "sk-ant-default",
      model: "claude-sonnet-4-5",
      baseURL: null,
      isActive: true,
    },
  });
  await factory.reloadProviderSecretCache("anthropic");

  const putAnt = await fetch(`${baseUrl}/model-compat/anthropic`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: "claude-sonnet-4-5",
      capacityOverride: { maxContext: 800_000, maxOutputTokens: 6_144 },
    }),
  });
  assert.equal(putAnt.status, 200);
  compat.invalidateCapabilityCache();

  const antPreflight = await resolveEffectiveModelRoutePreflight({
    taskType: "writer",
    provider: "anthropic",
    model: "claude-sonnet-4-5",
    maxTokens: null,
  });
  assert.equal(antPreflight.effectiveSummary.contextWindow, 800_000);
  assert.equal(antPreflight.effectiveSummary.effectiveMaxTokens, 6_144);
  assert.equal(await resolveConfiguredModelContextWindow("anthropic", "claude-sonnet-4-5", { fresh: true }), 800_000);
  assert.equal(await resolveShortStoryConfiguredContextWindow("anthropic", "claude-sonnet-4-5"), 800_000);

  // Custom relay URL for same model stays isolated from official Anthropic host
  const customRelayPreflight = await resolveEffectiveModelRoutePreflight({
    taskType: "writer",
    provider: "anthropic",
    model: "claude-sonnet-4-5",
    baseURL: "https://other-anthropic-relay.invalid",
    maxTokens: null,
  });
  assert.equal(customRelayPreflight.effectiveSummary.contextWindow, null);
  assert.equal(customRelayPreflight.effectiveSummary.effectiveMaxTokens, 16_384);
});

test("Pullfrog regression: built-in reference warning emits without silent truncation, and computeEffectiveOutputBudget preserves low fallbackBaseMaxTokens", async (t) => {
  const prevDeepseekBase = process.env.DEEPSEEK_BASE_URL;
  delete process.env.DEEPSEEK_BASE_URL;
  t.after(() => {
    if (prevDeepseekBase === undefined) delete process.env.DEEPSEEK_BASE_URL;
    else process.env.DEEPSEEK_BASE_URL = prevDeepseekBase;
  });

  await saveUseProviderDefaultOutputLimit(false);
  await prisma.aPIKey.upsert({
    where: { provider: "deepseek" },
    create: {
      provider: "deepseek",
      key: "sk-ds-ref",
      model: "deepseek-chat",
      baseURL: null,
      authMode: "bearer",
      isActive: true,
    },
    update: {
      key: "sk-ds-ref",
      model: "deepseek-chat",
      baseURL: null,
      isActive: true,
    },
  });
  await factory.reloadProviderSecretCache("deepseek");
  // Ensure no hard user capacity override exists for deepseek-chat
  await compat.saveCapacityOverride(
    { provider: "deepseek", model: "deepseek-chat", baseURL: "https://api.deepseek.com/v1" },
    { maxContext: null, maxOutputTokens: null },
  );

  // Built-in catalog reference for deepseek-chat is 8,192 while task default is 16,384:
  // Preflight MUST NOT silently clamp runtime, MUST match runtime (16,384), and MUST emit the reference warning.
  const preflight = await resolveEffectiveModelRoutePreflight({
    taskType: "writer",
    provider: "deepseek",
    model: "deepseek-chat",
    maxTokens: null,
  });
  const runtime = await factory.resolveLLMClientOptions("deepseek", { model: "deepseek-chat", fresh: true });
  assert.equal(preflight.effectiveSummary.effectiveMaxTokens, 16_384);
  assert.equal(runtime.maxTokens, 16_384);
  assert.equal(preflight.effectiveSummary.maxOutputTokens, 8_192);
  assert.ok(
    preflight.compatibility.warningUiMessages?.some(
      (msg) => msg.key === "settingsPages:modelManagement.routePreflight.warnings.effectiveOutputExceedsBuiltinReference",
    ),
    "expected effectiveOutputExceedsBuiltinReference warning when task default exceeds built-in reference",
  );

  // Low fallbackBaseMaxTokens (e.g. route default 6144 / 4096 / 8192) MUST be preserved without inflating to 16384
  for (const lowLimit of [4_096, 6_144, 8_192]) {
    const budget = computeEffectiveOutputBudget({
      fallbackBaseMaxTokens: lowLimit,
      providerSetsLimit: false,
    });
    assert.equal(budget.maxTokens, lowLimit);
    assert.equal(budget.effectiveMaxTokens, lowLimit);
  }
});
