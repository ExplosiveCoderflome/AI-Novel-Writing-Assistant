const { rows } = require("./fixtures/compatibilitySettings.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { saveCapability, loadCapability, builtinCapability, capabilityProfileSchema } = require("../dist/llm/compatibility");
const { resolveLLMClientOptions, createLLMFromResolvedOptions, setProviderSecretCache } = require("../dist/llm/factory");
const { withLlmTaskOutputBudgets } = require("../dist/platform/llm/execution");
const router = require("../dist/llm/modelRouter");

test("model output limits persist, isolate models/endpoints and reach plain and structured SDK requests", async (t) => {
  const provider = "custom_output_limit";
  const resolveModel = router.resolveModel;
  router.resolveModel = async (task) => ({ provider, model: "model-a", routeKey: task, maxTokens: 8192 });
  t.after(() => { router.resolveModel = resolveModel; });
  const identity = { provider, model: "model-a", baseURL: "https://output.invalid/v1" };
  setProviderSecretCache(provider, { model: identity.model, baseURL: identity.baseURL, key: "fixture" });
  t.after(() => setProviderSecretCache(provider, null));
  const profile = { ...builtinCapability(identity), source: "user_override", maxOutputTokens: 32768 };
  await saveCapability(identity, profile);
  assert.equal((await loadCapability(identity)).maxOutputTokens, 32768);
  assert.ok([...rows.values()].some((value) => JSON.parse(value).maxOutputTokens === 32768));
  for (const executionMode of ["plain", "structured"]) {
    const options = await resolveLLMClientOptions(provider, { maxTokens: 8192, executionMode, structuredStrategy: "json_object" });
    assert.equal(options.maxTokens, 8192);
    assert.equal(createLLMFromResolvedOptions(options).invocationParams({}).max_tokens, 8192);
  }
  const bounded = await resolveLLMClientOptions(provider, { automaticMaxTokens: 50000 });
  assert.equal(bounded.maxTokens, 32768);
  assert.equal(bounded.budgetTrace.source, "endpoint");
  assert.equal(bounded.budgetTrace.automaticMaxTokens, 50000);
  assert.equal((await resolveLLMClientOptions(provider, { model: "model-b", maxTokens: 4096 })).maxTokens, 4096);
  assert.equal((await resolveLLMClientOptions(provider, { baseURL: "https://other.invalid/v1", maxTokens: 4096 })).maxTokens, 4096);
  const scoped = await withLlmTaskOutputBudgets([{ provider, model: identity.model, taskType: "review", maxTokens: 2048 }],
    () => resolveLLMClientOptions(provider, { taskType: "review" }));
  assert.equal(scoped.maxTokens, 2048);
  await saveCapability(identity, { ...profile, maxOutputTokens: undefined });
  assert.equal((await resolveLLMClientOptions(provider, { maxTokens: 4096 })).maxTokens, 4096);
});

test("output limit validation accepts old profiles and rejects invalid limits", () => {
  const { MAX_MODEL_TOKEN_LIMIT } = require("@ai-novel/shared/types/llm");
  const profile = builtinCapability({ provider: "ollama", model: "test" });
  assert.equal(capabilityProfileSchema.parse(profile).maxOutputTokens, undefined);
  assert.equal(capabilityProfileSchema.safeParse({ ...profile, maxOutputTokens: 128000, maxContext: 1000000 }).success, true);
  for (const maxOutputTokens of [0, -1, 1.5, MAX_MODEL_TOKEN_LIMIT + 1]) {
    assert.equal(capabilityProfileSchema.safeParse({ ...profile, maxOutputTokens }).success, false);
  }
});

test("structure defaults to thinking off and leaves room for mandatory reasoning without raising a user cap", async t => {
  const provider = "custom_thinking_budget", model = "fixture-thinking", baseURL = "https://thinking.invalid/v1";
  const identity = { provider, model, baseURL };
  setProviderSecretCache(provider, { model, baseURL, key: "fixture", reasoningEnabled: true });
  t.after(() => setProviderSecretCache(provider, null));
  const structured = { executionMode: "structured", structuredStrategy: "prompt_json" };
  assert.equal((await resolveLLMClientOptions(provider, structured)).reasoningEnabled, false);
  assert.equal((await resolveLLMClientOptions(provider)).reasoningEnabled, true);
  await saveCapability(identity, { ...builtinCapability(identity), source: "probed", reasoningRequired: true });
  const automatic = await resolveLLMClientOptions(provider, structured);
  assert.equal(automatic.maxTokens, 24576);
  assert.equal(automatic.budgetTrace.reasoningReserveTokens, 8192);
  assert.equal((await resolveLLMClientOptions(provider, { ...structured, maxTokens: 16384 })).maxTokens, 16384);
});

for (const scope of ["beat_sheet", "skeleton"]) {
  test(`volume ${scope} honors planner limits and reserves automatic thinking tokens`, async t => {
    const { generateVolumePlanDocument } = require("../dist/services/novel/volume/volumeGenerationOrchestrator");
    const context = require("../dist/services/novel/volume/generation/context");
    const runner = require("../dist/prompting/core/promptRunner");
    const provider = "custom_kuaipao_deepseek", model = "deepseek-v4.1-flash-1214";
    const identity = { provider, model, baseURL: "https://thinking.invalid/v1" };
    setProviderSecretCache(provider, { ...identity, key: "fixture" });
    t.after(() => setProviderSecretCache(provider, null));
    await saveCapability(identity, { ...builtinCapability(identity), source: "user_override",
      reasoningRequired: true, maxOutputTokens: 65536 });
    t.mock.method(context, "loadGenerationContext", async () => ({
      novel: { title: "Budget", estimatedChapterCount: 30, characters: [] }, storyMacroPlan: null,
    }));
    const volume = { id: "v1", sortOrder: 1, title: "Volume", chapters: [], openPayoffs: [] };
    const workspace = { novelId: "novel", volumes: [volume], beatSheets: [],
      strategyPlan: { recommendedVolumeCount: 1, volumes: [volume], uncertainties: [] } };
    const prompt = t.mock.method(runner, "runStructuredPrompt", async () => ({ output: { beats: [], volumes: [volume] } }));
    await generateVolumePlanDocument({ novelId: workspace.novelId, workspace,
      options: { scope, provider, model, targetVolumeId: volume.id } });
    const [{ asset, options }] = prompt.mock.calls[0].arguments;
    assert.equal(asset.taskType, "planner");
    let routeMaxTokens;
    t.mock.method(router, "resolveModel", async () => ({ provider, model, routeKey: "planner",
      routeMaxTokens, maxTokens: routeMaxTokens ?? 16384 }));
    for (routeMaxTokens of [32768, undefined, 4096]) {
      const resolved = await resolveLLMClientOptions(options.provider, {
        ...options, taskType: asset.taskType, executionMode: "structured",
      });
      assert.equal(resolved.maxTokens, routeMaxTokens ?? 24576);
      assert.equal(resolved.budgetTrace.source, routeMaxTokens ? "route" : "automatic");
      assert.equal(resolved.budgetTrace.requestedMaxTokens, null);
    }
  });
}

test("chapter acceptance, recheck and patch honor route limits and reserve automatic thinking tokens", async t => {
  const { buildKernelAcceptancePromptRequest, buildKernelPatchPromptRequest } = require("../dist/modules/production");
  const { input, patchInput } = require("./production/prompts/nativeFixture.cjs");
  const provider = "custom_chapter_budget", model = "deepseek-v4.1-flash-1214";
  const identity = { provider, model, baseURL: "https://thinking.invalid/v1" };
  setProviderSecretCache(provider, { ...identity, key: "fixture" });
  t.after(() => setProviderSecretCache(provider, null));
  await saveCapability(identity, { ...builtinCapability(identity), source: "user_override",
    reasoningRequired: true, maxOutputTokens: 65536 });
  let routeMaxTokens;
  t.mock.method(router, "resolveModel", async task => ({ provider, model, routeKey: task,
    routeMaxTokens, maxTokens: routeMaxTokens ?? 16384 }));
  const context = async request => ({ blocks: request.fallbackBlocks });
  const chapter = { ...input(), provider, model };
  const repairReviewBaseline = { blockingIssues: [], repairDirectives: [], missingObligations: [] };
  for (const { asset, options } of [
    await buildKernelAcceptancePromptRequest(chapter, context),
    await buildKernelAcceptancePromptRequest({ ...chapter, repairReviewBaseline }, context),
    buildKernelPatchPromptRequest({ ...patchInput(), provider, model }),
  ]) {
    for (routeMaxTokens of [32768, undefined, 2048]) {
      const resolved = await resolveLLMClientOptions(options.provider, {
        ...options, taskType: asset.taskType, executionMode: "structured",
      });
      assert.equal(resolved.maxTokens, routeMaxTokens ?? 24576);
      assert.equal(resolved.budgetTrace.source, routeMaxTokens ? "route" : "automatic");
      assert.equal(resolved.budgetTrace.requestedMaxTokens, null);
    }
  }
});

test("writer output inherits route and automatic budgets while explicit limits remain exact", async t => {
  const provider = "custom_writer_budget_fixture";
  const model = "fixture-reasoning-writer";
  const baseURL = "https://writer-budget.invalid/v1";
  const identity = { provider, model, baseURL };
  const resolveModel = router.resolveModel;
  let routeLimit = 8192;
  router.resolveModel = async (_task, override = {}) => ({
    provider: override.provider ?? provider,
    model: override.model ?? model,
    temperature: 0.8,
    maxTokens: routeLimit ?? 16384,
    routeMaxTokens: routeLimit,
    requestProtocol: "openai_compatible",
    structuredResponseFormat: "auto",
    routeKey: "writer",
    routeDegraded: false,
  });
  setProviderSecretCache(provider, { model, baseURL, key: "fixture" });
  t.after(() => {
    router.resolveModel = resolveModel;
    setProviderSecretCache(provider, null);
  });
  await saveCapability(identity, {
    ...builtinCapability(identity),
    source: "user_override",
    reasoningRequired: true,
  });

  const routed = await resolveLLMClientOptions(undefined, { taskType: "writer", reasoningEnabled: false });
  assert.equal(routed.budgetTrace.requestedMaxTokens, null);
  assert.equal(routed.budgetTrace.routeMaxTokens, 8192);
  assert.equal(routed.budgetTrace.reasoningReserveTokens, 8192);
  assert.equal(routed.maxTokens, 16384);

  routeLimit = undefined;
  const automatic = await resolveLLMClientOptions(undefined, { taskType: "writer", reasoningEnabled: false });
  assert.equal(automatic.budgetTrace.routeMaxTokens, null);
  assert.equal(automatic.budgetTrace.automaticMaxTokens, 16384);
  assert.equal(automatic.maxTokens, 24576);

  routeLimit = 8192;
  const explicit = await resolveLLMClientOptions(provider, {
    model, baseURL, taskType: "writer", reasoningEnabled: false, maxTokens: 4096,
  });
  assert.equal(explicit.budgetTrace.requestedMaxTokens, 4096);
  assert.equal(explicit.budgetTrace.reasoningReserveTokens, undefined);
  assert.equal(explicit.maxTokens, 4096);
});

test("Gemini uses its documented structured thinking control for optional and mandatory families", async t => {
  setProviderSecretCache("gemini", { key: "fixture", reasoningEnabled: true });
  t.after(() => setProviderSecretCache("gemini", null));
  const common = { baseURL: "https://generativelanguage.googleapis.com/v1beta/openai", executionMode: "structured" };
  const flash = await resolveLLMClientOptions("gemini", { ...common, model: "gemini-2.5-flash" });
  const pro = await resolveLLMClientOptions("gemini", { ...common, model: "gemini-2.5-pro" });
  assert.equal(flash.modelKwargs.reasoning_effort, "none");
  assert.equal(flash.maxTokens, 16384);
  assert.equal(pro.modelKwargs.reasoning_effort, "low");
  assert.equal(pro.maxTokens, 24576);
  assert.equal(pro.reasoningEnabled, true);
});
