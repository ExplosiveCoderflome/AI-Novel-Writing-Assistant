const assert = require("node:assert/strict");
const test = require("node:test");
const {
  registerModelCapabilityAdapter,
  unregisterModelCapabilityAdapter,
  resolveModelCapabilities,
  checkModelRouteCompatibility,
  buildEffectiveModelConfigSummary,
  RouteFallbackHealthRegistry,
} = require("../dist/llm/modelCapabilities.js");
const {
  STANDARD_CHAPTER_EXECUTION_PLAN,
  LIGHTWEIGHT_CHAPTER_EXECUTION_PLAN,
  validateAndNormalizeChapterExecutionPlan,
} = require("../dist/services/novel/runtime/executionPlanGuard.js");

test("F5 ModelCapabilities: cloud, compatible relay, and local models preserve unknown fields honestly", () => {
  // 1. Official cloud model (DeepSeek V4)
  const cloud = resolveModelCapabilities({ provider: "deepseek", model: "deepseek-v4-pro" });
  assert.equal(cloud.capabilitySource, "builtin_catalog");
  assert.equal(cloud.contextWindow, 1_000_000);
  assert.equal(cloud.structuredOutput.jsonObject, "supported");
  assert.equal(cloud.streaming, "supported");

  // 2. Compatible third-party relay (custom baseURL): must NOT falsely claim capabilities
  const relay = resolveModelCapabilities({
    provider: "openai",
    model: "gpt-5",
    baseURL: "https://my-custom-relay.example.com/v1",
  });
  assert.equal(relay.capabilitySource, "unknown");
  assert.equal(relay.contextWindow, null);
  assert.equal(relay.structuredOutput.jsonSchema, "unknown");
  assert.ok(relay.unknownFields.includes("contextWindow"));
  assert.ok(relay.unknownFields.includes("structuredOutput.jsonSchema"));

  // 3. Local model (ollama): streaming supported, context/jsonSchema honest unknown
  const local = resolveModelCapabilities({ provider: "ollama", model: "qwen2.5:32b" });
  assert.equal(local.capabilitySource, "unknown");
  assert.equal(local.streaming, "supported");
  assert.equal(local.contextWindow, null);
  assert.equal(local.structuredOutput.jsonSchema, "unknown");
});

test("F5 ModelCapabilities: onboarding a new 5M-context mock provider requires zero business code changes", () => {
  const mockProvider = "future-5m-studio";
  registerModelCapabilityAdapter(mockProvider, () => ({
    capabilitySource: "registered_adapter",
    contextWindow: 5_000_000,
    maxOutputTokens: 128_000,
    structuredOutput: {
      jsonObject: "supported",
      jsonSchema: "supported",
      toolCalling: "supported",
      preferredStrategy: "json_schema",
    },
    reasoning: { supported: "supported", toggleable: "supported" },
    streaming: "supported",
    toolCalling: "supported",
    caching: { promptCache: "supported" },
    modalities: ["text"],
  }));

  try {
    const preflight = checkModelRouteCompatibility({
      provider: mockProvider,
      model: "future-writer-1",
      requirements: {
        strictJsonSchema: true,
        streaming: true,
        toolCalling: true,
        minContextWindow: 2_000_000,
      },
    });
    assert.equal(preflight.compatible, true);
    assert.deepEqual(preflight.blockingIssues, []);
    assert.deepEqual(preflight.unknownCapabilities, []);

    const summary = buildEffectiveModelConfigSummary({
      taskType: "writer",
      provider: mockProvider,
      model: "future-writer-1",
      routeMaxTokens: 32_000,
      temperature: 0.7,
    });
    assert.equal(summary.budgetSource, "saved_task_route");
    assert.equal(summary.effectiveMaxTokens, 32_000);
    assert.equal(summary.capabilitySource, "registered_adapter");
    assert.equal(summary.authMode, "bearer");
  } finally {
    unregisterModelCapabilityAdapter(mockProvider);
  }
});

test("F5 Route compatibility preflight (#607) and opt-in cooldown fallback chain (#618/#549)", () => {
  // Blocking check: strictJsonSchema on DeepSeek (which supports json_object, not native json_schema)
  const strictCheck = checkModelRouteCompatibility({
    provider: "deepseek",
    model: "deepseek-flash",
    requirements: { strictJsonSchema: true, minContextWindow: 200_000 },
  });
  assert.equal(strictCheck.compatible, false);
  assert.equal(strictCheck.blockingIssues.length, 2);

  // Unknown relay warns honestly without blocking basic structured output
  const relayCheck = checkModelRouteCompatibility({
    provider: "siliconflow",
    model: "Qwen/Qwen2.5-72B-Instruct",
    requirements: { structuredOutput: true, streaming: true },
  });
  assert.equal(relayCheck.compatible, true);
  assert.ok(relayCheck.unknownCapabilities.includes("structuredOutput"));
  assert.ok(relayCheck.warnings.length >= 2);

  // Fallback chain: disabled by default -> NEVER silently swaps explicit primary choice
  const registry = new RouteFallbackHealthRegistry();
  const primary = { provider: "deepseek", model: "deepseek-pro" };
  const backup = { provider: "openai", model: "gpt-5-mini" };
  const now = 1_700_000_000_000;

  registry.recordFailure(primary, { cooldownMs: 60_000, failureThreshold: 2 }, "429 rate limit", now);
  registry.recordFailure(primary, { cooldownMs: 60_000, failureThreshold: 2 }, "429 rate limit", now + 100);
  assert.equal(registry.isCoolingDown(primary, now + 500), true);

  const disabledSel = registry.selectTarget(
    primary,
    { enabled: false, cooldownMs: 60_000, failureThreshold: 2, candidates: [backup] },
    now + 500,
  );
  assert.equal(disabledSel.usedFallback, false);
  assert.equal(disabledSel.target.provider, "deepseek");

  // When explicitly enabled, switches cleanly to healthy backup during cooldown
  const enabledSel = registry.selectTarget(
    primary,
    { enabled: true, cooldownMs: 60_000, failureThreshold: 2, candidates: [backup] },
    now + 500,
  );
  assert.equal(enabledSel.usedFallback, true);
  assert.equal(enabledSel.target.provider, "openai");
  assert.ok(enabledSel.reason.includes("冷却中"));

  // After cooldown expires, returns to primary automatically
  const afterCooldown = registry.selectTarget(
    primary,
    { enabled: true, cooldownMs: 60_000, failureThreshold: 2, candidates: [backup] },
    now + 61_000,
  );
  assert.equal(afterCooldown.usedFallback, false);
  assert.equal(afterCooldown.target.provider, "deepseek");
});

test("F5 ChapterExecutionPlan guard: enforces version/epoch, manual lock, human-edit protection, budget caps, and rejects self-escalation", () => {
  const baseGuard = {
    novelId: "novel-f5",
    chapterId: "ch-12",
    chapterOrder: 12,
    directorVersion: "v2",
    expectedDirectorVersion: "v2",
    directorEpoch: 3,
    expectedDirectorEpoch: 3,
    isManualLocked: false,
    hasHumanEdits: false,
    authorizedTokenCap: 50_000,
    authorizedModelCallCap: 5,
  };

  // 1. Lightweight strategy approved with deterministic replay fingerprint
  const lightA = validateAndNormalizeChapterExecutionPlan(LIGHTWEIGHT_CHAPTER_EXECUTION_PLAN, baseGuard);
  const lightB = validateAndNormalizeChapterExecutionPlan(LIGHTWEIGHT_CHAPTER_EXECUTION_PLAN, baseGuard);
  assert.equal(lightA.approved, true);
  assert.equal(lightA.effectivePlan.planningDepth, "lightweight");
  assert.equal(lightA.replayFingerprint, lightB.replayFingerprint);

  // 2. Privilege escalation + budget overshoot + human-edit rewrite attempt
  const hostilePlan = {
    ...STANDARD_CHAPTER_EXECUTION_PLAN,
    repairPolicy: { enabled: true, maxAttempts: 10, allowFullRewrite: true },
    budget: { maxTotalChapterTokens: 999_999, maxModelCalls: 99 },
    requestedOverrides: {
      bypassManualLock: true,
      expandWriteScope: true,
      switchModelWithoutAuth: true,
      exceedBudgetCap: true,
    },
  };
  const guarded = validateAndNormalizeChapterExecutionPlan(hostilePlan, {
    ...baseGuard,
    hasHumanEdits: true,
  });
  assert.equal(guarded.approved, false);
  assert.equal(guarded.rejectedOverrides.length, 4);
  assert.equal(guarded.effectivePlan.repairPolicy.allowFullRewrite, false, "human-edited chapter must forbid full rewrite");
  assert.equal(guarded.effectivePlan.repairPolicy.maxAttempts, 3);
  assert.equal(guarded.effectivePlan.budget.maxTotalChapterTokens, 50_000);
  assert.equal(guarded.effectivePlan.budget.maxModelCalls, 5);

  // 3. Manual lock & director version/epoch mismatch block execution and fall back safely
  const lockedRes = validateAndNormalizeChapterExecutionPlan(STANDARD_CHAPTER_EXECUTION_PLAN, {
    ...baseGuard,
    isManualLocked: true,
  });
  assert.equal(lockedRes.approved, false);
  assert.equal(lockedRes.fallbackToStandard, true);
  assert.ok(lockedRes.blockingErrors.some((e) => e.includes("定稿锁定")));

  const mismatchRes = validateAndNormalizeChapterExecutionPlan(STANDARD_CHAPTER_EXECUTION_PLAN, {
    ...baseGuard,
    directorVersion: "v1",
    directorEpoch: 1,
  });
  assert.equal(mismatchRes.approved, false);
  assert.equal(mismatchRes.blockingErrors.length, 2);
});
