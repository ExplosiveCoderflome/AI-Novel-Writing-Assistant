const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  classifyFallbackEligibility,
  shouldSkipFallbackCandidate,
  formatFallbackSwitchReason,
} = require("../dist/llm/fallbackEligibility.js");
const { executeStreamWithRouteFallback } = require("../dist/llm/routeFallbackExecutor.js");
const routeFallbackSettings = require("../dist/llm/routeFallbackSettings.js");
const { withModelRequestBudget } = require("../dist/platform/llm/retries");
const { createLiveBudgetController } = require("../scripts/writing-eval/lib/live/budgetGuard.cjs");
const { parseLiveCliArgs } = require("../scripts/writing-eval/lib/live/manifest.cjs");

test("Stage 3: unified fallback candidate gating skips same-provider during Retry-After rate limit and formats switch reasons", () => {
  const rateLimitErr = Object.assign(new Error("429 Too Many Requests"), {
    status: 429,
    headers: { "retry-after": "15" },
  });
  const eligibility = classifyFallbackEligibility(rateLimitErr);
  assert.equal(eligibility.eligible, true);
  assert.equal(eligibility.reason, "rate_limited");
  assert.ok(eligibility.retryAfterMs > 0);

  const sameProviderGate = shouldSkipFallbackCandidate({
    candidate: { provider: "deepseek", model: "deepseek-backup", strictTransportOnly: true },
    primaryProvider: "deepseek",
    primaryCoolingDown: false,
    primaryEligibility: eligibility,
    candidateCoolingDown: false,
  });
  assert.equal(sameProviderGate.skip, true);
  assert.equal(sameProviderGate.reason, "same_provider_rate_limited");

  const crossProviderGate = shouldSkipFallbackCandidate({
    candidate: { provider: "openai", model: "gpt-backup", strictTransportOnly: true },
    primaryProvider: "deepseek",
    primaryCoolingDown: false,
    primaryEligibility: eligibility,
    candidateCoolingDown: false,
  });
  assert.equal(crossProviderGate.skip, false);

  const reason = formatFallbackSwitchReason({
    primaryCoolingDown: false,
    primaryErrorSummary: "429 Too Many Requests",
    candidate: { provider: "openai", model: "gpt-backup" },
  });
  assert.match(reason, /openai\/gpt-backup/);
});

test("Stage 3: streaming fallback switches before first chunk, never silently rewrites mid-stream, and stops on exhausted budget or abort", async (t) => {
  const origGetRouteSettings = routeFallbackSettings.getRouteFallbackSettings;
  t.after(() => {
    routeFallbackSettings.getRouteFallbackSettings = origGetRouteSettings;
  });
  routeFallbackSettings.getRouteFallbackSettings = async () => ({
    enabled: true,
    healthCooldown: { enabled: false, failureThreshold: 3, cooldownMs: 60_000 },
    chains: {
      writer: [
        { provider: "deepseek", model: "same-provider-backup", requestProtocol: "auto", structuredResponseFormat: "auto", reasoningEffort: null },
        { provider: "openai", model: "cross-provider-backup", requestProtocol: "auto", structuredResponseFormat: "auto", reasoningEffort: null },
      ],
    },
  });

  // 1. Mid-stream error after first chunk MUST NOT switch to backup!
  const attemptedMidStream = [];
  const midStreamOpened = await executeStreamWithRouteFallback({
    mode: "text",
    taskType: "writer",
    primaryProvider: "deepseek",
    primaryModel: "primary-model",
    createLlm: async (provider, opts) => ({ provider, model: opts?.model }),
    openAttempt: async (_llm, _resolved, spec) => {
      attemptedMidStream.push(`${spec.provider}/${spec.model}`);
      async function* gen() {
        yield "第一章开头已输出";
        throw Object.assign(new Error("503 upstream disconnect"), { status: 503 });
      }
      return { rawStream: gen(), state: {} };
    },
  });

  const chunks = [];
  await assert.rejects(async () => {
    for await (const chunk of midStreamOpened.stream) {
      chunks.push(chunk);
    }
  }, /503/);
  assert.deepEqual(chunks, ["第一章开头已输出"]);
  assert.deepEqual(attemptedMidStream, ["deepseek/primary-model"]);

  // 2. Pre-first-chunk 429 with Retry-After skips same-provider backup and switches to cross-provider backup!
  const attemptedPreChunk = [];
  const preChunkOpened = await executeStreamWithRouteFallback({
    mode: "text",
    taskType: "writer",
    primaryProvider: "deepseek",
    primaryModel: "primary-model",
    createLlm: async (provider, opts) => ({ provider, model: opts?.model }),
    openAttempt: async (_llm, _resolved, spec) => {
      attemptedPreChunk.push(`${spec.provider}/${spec.model}`);
      if (!spec.isFallback) {
        async function* failBeforeFirst() {
          throw Object.assign(new Error("429 rate limited"), { status: 429, headers: { "retry-after": "10" } });
        }
        return { rawStream: failBeforeFirst(), state: {} };
      }
      async function* okGen() {
        yield "来自跨厂商备用的完整正文";
      }
      return { rawStream: okGen(), state: {} };
    },
  });
  const backupChunks = [];
  for await (const chunk of preChunkOpened.stream) {
    backupChunks.push(chunk);
  }
  assert.deepEqual(backupChunks, ["来自跨厂商备用的完整正文"]);
  assert.deepEqual(attemptedPreChunk, ["deepseek/primary-model", "openai/cross-provider-backup"]);
  assert.equal(preChunkOpened.getMeta().fallbackUsed, true);
  assert.equal(preChunkOpened.getMeta().resolvedProvider, "openai");

  // 3. Exhausted RequestBudget stops fallback immediately
  const attemptedBudget = [];
  await withModelRequestBudget(
    { remaining: () => 0, beforeRequest: async () => {} },
    async () => {
      const budgetOpened = await executeStreamWithRouteFallback({
        mode: "text",
        taskType: "writer",
        primaryProvider: "deepseek",
        primaryModel: "primary-model",
        createLlm: async (provider, opts) => ({ provider, model: opts?.model }),
        openAttempt: async (_llm, _resolved, spec) => {
          attemptedBudget.push(`${spec.provider}/${spec.model}`);
          async function* failGen() {
            throw Object.assign(new Error("503 service unavailable"), { status: 503 });
          }
          return { rawStream: failGen(), state: {} };
        },
      });
      await assert.rejects(async () => {
        for await (const _chunk of budgetOpened.stream) { /* noop */ }
      }, /503/);
    },
  );
  assert.deepEqual(attemptedBudget, ["deepseek/primary-model"]);
});

test("Stage 3: writing-eval live budget controller records complete model attribution (protocol, reasoning, budgetSource, retries, fallback, actual tokens)", (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "eval-attr-stage3-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const config = parseLiveCliArgs([
    "run",
    "--case", "E14",
    "--arms", "B0",
    "--ending-variant", "allow_calm",
    "--provider", "openai",
    "--model", "gpt-5",
    "--max-requests", "5",
    "--max-tokens", "100000",
    "--max-cost", "2",
    "--currency", "USD",
    "--input-price-per-1m", "2",
    "--output-price-per-1m", "8",
    "--confirm-live",
    "--approved-by", "stage3-test",
  ]);
  const controller = createLiveBudgetController({
    config,
    ledgerPath: path.join(tmpDir, "requests.jsonl"),
    commit: "test-commit",
    runId: "run-stage3",
    getCurrentArm: () => "B0",
  });

  controller.beforePhysicalRequest({
    configuration: {
      provider: "openai",
      model: "gpt-5",
      requestProtocol: "openai_responses",
      reasoningEnabled: true,
      reasoningEffort: "high",
      maxTokens: 16_384,
      budgetTrace: { source: "route" },
      fallbackUsed: false,
      routeDegraded: false,
      temperature: 0.7,
      taskType: "writer",
    },
    input: [{ role: "user", content: "写一段开头" }],
  });
  controller.observeUsage({
    invocationId: "inv-1",
    provider: "openai",
    model: "gpt-5",
    requestProtocol: "openai_responses",
    budgetTrace: { source: "route" },
    attemptNumber: 2,
    status: "completed",
    finishReason: "stop",
    durationMs: 1200,
    usage: { promptTokens: 400, completionTokens: 600, totalTokens: 1000 },
  });

  const summary = controller.getSummary();
  const armAttr = summary.byArm.B0.attribution;
  assert.deepEqual(armAttr.providers, ["openai"]);
  assert.deepEqual(armAttr.models, ["gpt-5"]);
  assert.deepEqual(armAttr.requestProtocols, ["openai_responses"]);
  assert.deepEqual(armAttr.reasoningStates, ["on:high"]);
  assert.deepEqual(armAttr.budgetSources, ["route"]);
  assert.deepEqual(armAttr.effectiveMaxTokens, [16_384]);
  assert.equal(armAttr.retryCount, 1);
  assert.equal(armAttr.fallbackCount, 0);
  assert.equal(summary.actualTotals.tokens, 1000);

  const ledger = controller.getLedgerEntries();
  assert.equal(ledger[0].requestProtocol, "openai_responses");
  assert.equal(ledger[0].reasoningEnabled, true);
  assert.equal(ledger[0].budgetSource, "route");
  assert.equal(ledger[1].attemptNumber, 2);
  assert.equal(ledger[1].actualTotalTokens, 1000);
});
