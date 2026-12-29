require("../scripts/testing/sqlite-preload.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const SERVER_ROOT = path.resolve(__dirname, "..");
const { parseLiveCliArgs } = require("../scripts/writing-eval/lib/live/manifest.cjs");
const { createLiveBudgetController, BudgetGuardError } = require("../scripts/writing-eval/lib/live/budgetGuard.cjs");
const {
  exportBlindAndAuditPackets,
  verifyBlindJudgePacket,
  BlindExportVerificationError,
} = require("../scripts/writing-eval/lib/live/blindExport.cjs");
const { executeLiveCommand } = require("../scripts/writing-eval/live.cjs");
const { prisma } = require("../dist/db/prisma.js");
const { withModelRequestGuard, claimModelRequest, currentModelRequestDescription } = require("../dist/platform/llm/retries/RequestBudget.js");
const { runWithInvocationUsageObserver } = require("../dist/platform/llm/usage/index.js");

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeBaseConfig(overrides = {}) {
  return {
    ...parseLiveCliArgs([
      "run",
      "--case", "E14",
      "--arms", "B0,B1",
      "--ending-variant", "allow_calm",
      "--provider", "openai",
      "--model", "eval-double-model",
      "--max-requests", "10",
      "--max-tokens", "120000",
      "--max-cost", "5",
      "--currency", "CNY",
      "--input-price-per-1m", "2",
      "--output-price-per-1m", "4",
      "--confirm-live",
      "--approved-by", "test-owner",
    ]),
    ...overrides,
  };
}

test("live writing-eval CLI: plan mode runs with zero outbound calls and excludes future chapters", () => {
  const stdout = execFileSync(
    process.execPath,
    [
      "scripts/writing-eval/live.cjs",
      "plan",
      "--case", "E14",
      "--arms", "B0,B1",
      "--ending-variant", "allow_calm",
      "--provider", "deepseek",
      "--model", "deepseek-chat",
      "--max-requests", "10",
      "--max-tokens", "120000",
      "--max-cost", "2",
      "--currency", "CNY",
      "--input-price-per-1m", "2",
      "--output-price-per-1m", "3",
    ],
    { cwd: SERVER_ROOT, encoding: "utf8" },
  );
  const preview = JSON.parse(stdout);
  assert.equal(preview.command, "plan");
  assert.equal(preview.outboundRequests, 0);
  assert.equal(preview.liveModelVerified, false);
  assert.equal(preview.fixture.evalCode, "E14");
  assert.equal(preview.readyForLiveRun, false, "plan without --confirm-live and --approved-by must not be live-ready");
  assert.equal(preview.pricingReady, true);
  assert.equal(preview.isolation.touchesDevDb, false);
  assert.equal(preview.isolation.unmeteredChannels.rag, "disabled_for_budget_isolation");
  assert.ok(preview.fixture.excludedFutureChapters.some((c) => c.marker === "E14_FUTURE_CONFESS"));
  assert.ok(preview.worstCaseBounds.worstCaseCostUnderRequestCap > 0);
});

test("live budget guard: rejects unauthorized, zero-budget, and missing-price configs with 0 outbound calls", async () => {
  const tmpDir = makeTempDir("live-eval-refusal-");
  try {
    const cases = [
      { name: "missing_confirm_live", patch: { confirmLive: false }, expectedCode: "unauthorized" },
      { name: "missing_approved_by", patch: { approvedBy: null }, expectedCode: "unauthorized" },
      { name: "zero_max_requests", patch: { maxRequests: 0 }, expectedCode: "invalid_budget" },
      { name: "zero_max_tokens", patch: { maxTokens: 0 }, expectedCode: "invalid_budget" },
      { name: "zero_max_cost", patch: { maxCost: 0 }, expectedCode: "invalid_budget" },
      { name: "missing_input_price", patch: { inputPricePer1M: null }, expectedCode: "missing_price" },
      { name: "missing_output_price", patch: { outputPricePer1M: null }, expectedCode: "missing_price" },
    ];
    for (const entry of cases) {
      await assert.rejects(
        () => executeLiveCommand(makeBaseConfig({ ...entry.patch, outDir: path.join(tmpDir, entry.name) })),
        (err) => err instanceof BudgetGuardError && err.code === entry.expectedCode && err.details?.outboundRequests === 0,
        `expected ${entry.expectedCode} for ${entry.name}`,
      );
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("live budget guard: blocks model mismatch, retry cap, JSON repair overrun, and unsettled stream failure with 0 excess calls", async () => {
  const tmpDir = makeTempDir("live-eval-guard-");
  try {
    // 1) Model mismatch -> 0 outbound calls
    const mismatchLedger = path.join(tmpDir, "mismatch.jsonl");
    const mismatchGuard = createLiveBudgetController({
      config: makeBaseConfig({ maxRequests: 4 }),
      ledgerPath: mismatchLedger,
      commit: "abc1234",
      runId: "run-mismatch",
      getCurrentArm: () => "B0",
      getRequestDescription: () => currentModelRequestDescription(),
    });
    let outboundMismatch = 0;
    await assert.rejects(
      () => withModelRequestGuard(
        () => mismatchGuard.beforePhysicalRequest(),
        async () => {
          await claimModelRequest({
            configuration: { provider: "openai", model: "unauthorized-other-model", maxTokens: 1000, taskType: "writer" },
            input: [{ role: "user", content: "hello" }],
          });
          outboundMismatch += 1;
        },
      ),
      (err) => err instanceof BudgetGuardError && err.code === "model_mismatch",
    );
    assert.equal(outboundMismatch, 0, "mismatched model must never leave the process");

    // 2) Retry exhaustion hitting maxRequests=2 -> 3rd call blocked before dispatch
    const retryLedger = path.join(tmpDir, "retry.jsonl");
    const retryGuard = createLiveBudgetController({
      config: makeBaseConfig({ maxRequests: 2, maxTokens: 100000, maxCost: 10 }),
      ledgerPath: retryLedger,
      commit: "abc1234",
      runId: "run-retry",
      getCurrentArm: () => "B0",
      getRequestDescription: () => currentModelRequestDescription(),
    });
    let outboundRetry = 0;
    await withModelRequestGuard(
      () => retryGuard.beforePhysicalRequest(),
      async () => {
        for (let attempt = 1; attempt <= 2; attempt++) {
          await claimModelRequest({
            configuration: { provider: "openai", model: "eval-double-model", maxTokens: 500, taskType: "writer" },
            input: [{ role: "user", content: `attempt ${attempt} with Bearer secret_xyz_123 sk-testsecret99999` }],
          });
          outboundRetry += 1;
          retryGuard.observeUsage({
            invocationId: `inv-${attempt}`,
            provider: "openai",
            model: "eval-double-model",
            status: "completed",
            usage: { promptTokens: 50, completionTokens: 40, totalTokens: 90 },
          });
        }
        await assert.rejects(
          async () => {
            await claimModelRequest({
              configuration: { provider: "openai", model: "eval-double-model", maxTokens: 500, taskType: "writer" },
              input: [{ role: "user", content: "attempt 3 should fail" }],
            });
            outboundRetry += 1;
          },
          (err) => err instanceof BudgetGuardError && err.code === "max_requests_exceeded",
        );
      },
    );
    assert.equal(outboundRetry, 2, "only 2 authorized calls may be dispatched");
    const ledgerText = fs.readFileSync(retryLedger, "utf8");
    assert.ok(!ledgerText.includes("secret_xyz_123") && !ledgerText.includes("sk-testsecret99999"), "ledger must redact secrets");

    // 2b) High maxTokens request (e.g. repair verification 6144 > maxOutputTokensPerCall 4096) MUST NOT underestimate worst-case output
    {
      const highMaxGuard = createLiveBudgetController({
        config: makeBaseConfig({ maxRequests: 4, maxTokens: 5000, maxCost: 10, maxOutputTokensPerCall: 4096 }),
        ledgerPath: path.join(tmpDir, "high-maxtokens.jsonl"),
        commit: "abc1234",
        runId: "run-high-maxtokens",
        getCurrentArm: () => "B1",
        getRequestDescription: () => currentModelRequestDescription(),
      });
      await withModelRequestGuard(
        () => highMaxGuard.beforePhysicalRequest(),
        async () => {
          await assert.rejects(
            () => claimModelRequest({
              configuration: { provider: "openai", model: "eval-double-model", maxTokens: 6144, taskType: "review" },
              input: [{ role: "user", content: "repair verification request" }],
            }),
            (err) => err instanceof BudgetGuardError && err.code === "max_tokens_exceeded",
          );
        },
      );
      assert.equal(highMaxGuard.getSummary().requestsStarted, 0);
    }

    // 3) Structured JSON repair exhausting remaining token budget -> blocked before repair dispatch
    const repairLedger = path.join(tmpDir, "repair-overrun.jsonl");
    const repairGuard = createLiveBudgetController({
      config: makeBaseConfig({ maxRequests: 5, maxTokens: 2000, maxCost: 10, maxOutputTokensPerCall: 1000 }),
      ledgerPath: repairLedger,
      commit: "abc1234",
      runId: "run-repair",
      getCurrentArm: () => "B1",
      getRequestDescription: () => currentModelRequestDescription(),
    });
    let outboundRepair = 0;
    await withModelRequestGuard(
      () => repairGuard.beforePhysicalRequest(),
      async () => {
        await claimModelRequest({
          configuration: { provider: "openai", model: "eval-double-model", maxTokens: 1000, taskType: "review" },
          input: [{ role: "user", content: "initial structured review" }],
        });
        outboundRepair += 1;
        repairGuard.observeUsage({
          invocationId: "inv-main",
          provider: "openai",
          model: "eval-double-model",
          status: "completed",
          usage: { promptTokens: 800, completionTokens: 600, totalTokens: 1400 },
        });
        // Remaining tokens = 600, next JSON repair conservatively needs >1000 -> must block!
        await assert.rejects(
          async () => {
            await claimModelRequest({
              configuration: { provider: "openai", model: "eval-double-model", maxTokens: 1000, taskType: "repair" },
              input: [{ role: "user", content: "json format repair payload" }],
            });
            outboundRepair += 1;
          },
          (err) => err instanceof BudgetGuardError && err.code === "max_tokens_exceeded",
        );
      },
    );
    assert.equal(outboundRepair, 1, "JSON repair over remaining token budget must be blocked before send");

    // 4) Stream interruption / unknown usage -> does NOT zero cost and halts subsequent call
    const streamLedger = path.join(tmpDir, "stream-fail.jsonl");
    const streamGuard = createLiveBudgetController({
      config: makeBaseConfig({ maxRequests: 5, maxTokens: 50000, maxCost: 10, maxOutputTokensPerCall: 2000 }),
      ledgerPath: streamLedger,
      commit: "abc1234",
      runId: "run-stream",
      getCurrentArm: () => "B0",
      getRequestDescription: () => currentModelRequestDescription(),
    });
    await withModelRequestGuard(
      () => streamGuard.beforePhysicalRequest(),
      async () => {
        await claimModelRequest({
          configuration: { provider: "openai", model: "eval-double-model", maxTokens: 2000, taskType: "writer" },
          input: [{ role: "user", content: "stream request interrupted mid-flight" }],
        });
        streamGuard.observeUsage({
          invocationId: "inv-interrupted",
          provider: "openai",
          model: "eval-double-model",
          status: "partial",
          usage: null,
        });
        const summary = streamGuard.getSummary();
        assert.ok(summary.unsettledRequest, "interrupted stream must leave unsettledRequest");
        assert.ok(summary.reservedTotals.cost > 0, "reserved cost must NOT be zeroed on unknown usage");
        assert.equal(summary.actualTotals.hasUnknownOrUnsettled, true);
        await assert.rejects(
          () => claimModelRequest({
            configuration: { provider: "openai", model: "eval-double-model", maxTokens: 500, taskType: "writer" },
            input: [{ role: "user", content: "should be blocked after unsettled stream" }],
          }),
          (err) => err instanceof BudgetGuardError && err.code === "unsettled_previous_request",
        );
      },
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("live writing-eval end-to-end (local double): runs real V2 native kernel for B0 & B1, proves prompt diff, shared budget, and clean blind export", async (t) => {
  const tmpDir = makeTempDir("live-eval-e2e-");
  const factory = require("../dist/llm/factory.js");
  const route = require("../dist/llm/modelRouter.js");
  const execution = require("../dist/platform/llm/execution/index.js");
  const usage = require("../dist/llm/usageTracking.js");
  const promptRunner = require("../dist/prompting/core/promptRunner.js");

  const origResolveModel = route.resolveModel;
  const origCreateFromResolved = factory.createLLMFromResolvedOptions;
  const origGetLLM = factory.getLLM;
  const origGetResolved = factory.getResolvedLLMClientOptionsFromInstance;
  const origRagEnabled = process.env.RAG_ENABLED;
  process.env.RAG_ENABLED = "false";

  const clients = new WeakMap();
  const dispatchedCalls = [];

  route.resolveModel = async (task, options = {}) => ({
    provider: options.provider ?? "openai",
    model: options.model ?? "eval-double-model",
    temperature: options.temperature ?? 0.7,
    maxTokens: options.maxTokens ?? 4096,
    requestProtocol: "openai_compatible",
    structuredResponseFormat: "auto",
    routeKey: task,
    routeDegraded: false,
  });
  factory.setProviderSecretCache("openai", {
    key: "sk-local-double-secret-value",
    model: "eval-double-model",
    baseURL: "https://models.invalid/v1",
    authMode: "bearer",
    reasoningEnabled: false,
  });

  const makeClient = (configuration) => {
    execution.assertLlmExecutionConfiguration(configuration);
    const client = execution.attachLlmExecutionPolicy(usage.attachLLMUsageTracking({
      invoke: async () => { throw new Error("stream transport required"); },
      batch: async () => { throw new Error("single request required"); },
      stream: async function* (input) {
        const text = (input || []).map((m) => String(m?.content ?? "")).join("\n");
        dispatchedCalls.push({
          taskType: configuration.taskType,
          promptId: configuration.promptMeta?.promptId || null,
          hasConflictSelfCheck: text.includes("(1) 结尾是否形成了新的悬念或钩子？"),
          hasEffectiveEndingPref: text.includes("【已生效章末偏好】"),
        });

        let output;
        if (configuration.taskType === "writer") {
          const isLegacyB0 = text.includes("(1) 结尾是否形成了新的悬念或钩子？");
          const base = "傍晚忽然落起急雨，屋檐水线连成珠帘。许知微站在台阶上收好未干的宣纸，程砚顺手把黑伞往她那侧偏了半寸，自己肩头洇出深色水渍。两人都没提伞的事，只低声聊起画册缺页的年代，谁也不急着先走。";
          const tail = isLegacyB0
            ? "就在雨势将歇时，巷口忽然传来急促的敲门声，一个陌生人匆匆递来一张字条，神色慌张地转身跑进雨幕。"
            : "雨势渐小时，街灯刚好亮起来。程砚递给她一包纸巾擦手，说下周二老馆长那边还有一批旧书要整理。许知微笑着应了一声好，两人并肩走进细雨里。";
          output = `${base.repeat(4)}\n\n${tail}`;
        } else if (configuration.taskType === "review") {
          output = {
            status: "accepted",
            score: { coherence: 86, pacing: 84, repetition: 88, engagement: 85, voice: 86, overall: 86 },
            summary: "屋檐分伞细节克制自然，符合本章任务。",
            blockingIssues: [],
            repairDirectives: [],
            missingObligations: [],
            repairability: "none",
            decisionReason: "正文完整兑现本章目标，可保存继续。",
            riskTags: [],
            assetSyncRecommendation: { priority: "normal", reason: "无额外风险", requiresFullPayoffReconcile: false },
            continuePolicy: "continue",
            continuityChecks: [{
              subject: "旧书店修书画册",
              previousFact: "第5章两人在旧书店一起修补受潮画册",
              currentFact: "第6章两人在旧书店屋檐下继续谈起画册缺页年代",
              previousEvidence: "两人在旧书店一起修补受潮画册",
              currentEvidence: "只低声聊起画册缺页的年代",
              verdict: "consistent",
              reason: "承接自然一致",
              issueCode: null,
            }],
            styleReview: {
              riskScore: 0,
              summary: "写法规则已核对，无需修正。",
              observations: [],
              perspectiveCheck: { observed: "third_person", evidence: "许知微站在台阶上收好未干的宣纸" },
            },
          };
        } else {
          throw new Error(`Unexpected native taskType in local double: ${configuration.taskType}`);
        }
        yield {
          content: typeof output === "string" ? output : JSON.stringify(output),
          usage_metadata: { input_tokens: 180, output_tokens: 120, total_tokens: 300 },
        };
      },
    }, configuration), configuration);
    clients.set(client, configuration);
    return client;
  };

  factory.createLLMFromResolvedOptions = makeClient;
  const mockGetLLM = async (provider, options) => makeClient(await factory.resolveLLMClientOptions(provider, options));
  factory.getLLM = mockGetLLM;
  factory.getResolvedLLMClientOptionsFromInstance = (client) => clients.get(client);
  promptRunner.setPromptRunnerLLMFactoryForTests(mockGetLLM);

  t.after(() => {
    promptRunner.setPromptRunnerLLMFactoryForTests(undefined);
    route.resolveModel = origResolveModel;
    factory.createLLMFromResolvedOptions = origCreateFromResolved;
    factory.getLLM = origGetLLM;
    factory.getResolvedLLMClientOptionsFromInstance = origGetResolved;
    factory.setProviderSecretCache("openai", null);
    if (origRagEnabled === undefined) delete process.env.RAG_ENABLED;
    else process.env.RAG_ENABLED = origRagEnabled;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const outDir = path.join(tmpDir, "e14-run");
  const result = await executeLiveCommand(
    makeBaseConfig({
      outDir,
      targetWordCount: 500,
      maxRequests: 10,
      maxTokens: 200000,
      maxCost: 5,
    }),
    {
      db: prisma,
      isolatedRuntime: { tempRoot: tmpDir, databaseUrl: process.env.DATABASE_URL },
      localTransport: true,
    },
  );

  assert.equal(result.command, "run");
  assert.equal(result.exportVerified, true, `unexpected result: ${JSON.stringify({ arms: result.arms, budget: result.budgetSummary })}`);
  assert.equal(result.arms.length, 2);
  assert.equal(result.arms[0].arm, "B0");
  assert.equal(result.arms[0].status, "completed");
  assert.equal(result.arms[1].arm, "B1");
  assert.equal(result.arms[1].status, "completed");

  // Shared budget counts both arms together (2 calls per arm = 4 total).
  assert.equal(result.budgetSummary.requestsStarted, 4);
  assert.equal(result.budgetSummary.requestsSettled, 4);
  assert.equal(result.budgetSummary.actualTotals.tokens, 1200);
  assert.ok(result.budgetSummary.actualTotals.cost > 0);
  assert.equal(result.budgetSummary.actualTotals.hasUnknownOrUnsettled, false);

  // Verify captured prompts prove exact B0 conflict vs B1 fix.
  const b0Prompts = JSON.parse(fs.readFileSync(path.join(result.privateDir, "arms", "B0", "prompts.json"), "utf8"));
  const b1Prompts = JSON.parse(fs.readFileSync(path.join(result.privateDir, "arms", "B1", "prompts.json"), "utf8"));
  const b0DraftSys = b0Prompts.find((p) => p.promptId === "novel.chapter.writer").messages[0].content;
  const b1DraftSys = b1Prompts.find((p) => p.promptId === "novel.chapter.writer").messages[0].content;
  const b0AccSys = b0Prompts.find((p) => p.promptId === "novel.chapter.acceptance_assessment").messages[0].content;
  const b1AccSys = b1Prompts.find((p) => p.promptId === "novel.chapter.acceptance_assessment").messages[0].content;

  assert.ok(b0DraftSys.includes("(1) 结尾是否形成了新的悬念或钩子？"), "B0 draft prompt must show pre-fix conflict");
  assert.ok(!b1DraftSys.includes("(1) 结尾是否形成了新的悬念或钩子？"), "B1 draft prompt must remove pre-fix conflict");
  assert.ok(!b0AccSys.includes("【已生效章末偏好】"), "B0 acceptance must not carry ending preference");
  assert.ok(b1AccSys.includes("【已生效章末偏好】"), "B1 acceptance must carry ending preference");

  // Verify blind judge packet files exist and contain zero leaks.
  const judgeFiles = fs.readdirSync(result.judgeDir).sort();
  assert.deepEqual(judgeFiles, ["README.md", "candidate-1.md", "candidate-2.md", "context.md", "scorecard.json"]);
  const answerKey = JSON.parse(fs.readFileSync(path.join(result.privateDir, "answer-key.json"), "utf8"));
  assert.equal(answerKey.mapping.length, 2);

  // Verify tampering / leakage detection fails export verification!
  const tamperedJudgeDir = path.join(tmpDir, "tampered-judge");
  fs.cpSync(result.judgeDir, tamperedJudgeDir, { recursive: true });
  fs.appendFileSync(path.join(tamperedJudgeDir, "candidate-1.md"), "\n[LEAK B0 eval-double-model]", "utf8");
  const expectedCandidates = answerKey.mapping.map((entry) => {
    const trace = JSON.parse(fs.readFileSync(path.join(result.privateDir, "arms", entry.arm, "trace.json"), "utf8"));
    return { label: entry.blindLabel, filename: entry.blindFile, finalContent: trace.finalContent };
  });
  assert.throws(
    () => verifyBlindJudgePacket({
      judgeDir: tamperedJudgeDir,
      expectedCandidates,
      fixture: require("./evaluations/fixtures/e14-eaves-rain.json"),
      metadata: { provider: "openai", model: "eval-double-model" },
    }),
    (err) => err instanceof BlindExportVerificationError && err.violations.length >= 2,
  );
});
