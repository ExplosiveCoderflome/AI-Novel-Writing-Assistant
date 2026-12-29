require("../scripts/testing/sqlite-preload.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { parseLiveCliArgs, validateArms } = require("../scripts/writing-eval/lib/live/manifest.cjs");
const {
  REPRESENTATIVE_CODES,
  evaluateArmValidityAndBusinessChecks,
} = require("../scripts/writing-eval/lib/live/fixtureProfiles.cjs");
const { executeLiveCommand } = require("../scripts/writing-eval/live.cjs");
const { prisma } = require("../dist/db/prisma.js");
const { getRegisteredPromptAsset } = require("../dist/prompting/registry.js");
const {
  getPromptCatalogShortDescription,
  getPromptCatalogDescription,
} = require("../dist/prompting/promptCatalog.js");

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeConfig(extraArgs = [], overrides = {}) {
  return {
    ...parseLiveCliArgs([
      "run",
      "--case", "E14",
      "--provider", "openai",
      "--model", "eval-fivepath-model",
      "--max-requests", "20",
      "--max-tokens", "400000",
      "--max-cost", "10",
      "--currency", "CNY",
      "--input-price-per-1m", "2",
      "--output-price-per-1m", "4",
      "--confirm-live",
      "--approved-by", "test-owner",
      ...extraArgs,
    ]),
    ...overrides,
  };
}

function installFivePathLocalDouble(t, behavior = {}) {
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
  const seenPrompts = [];

  route.resolveModel = async (task, options = {}) => ({
    provider: options.provider ?? "openai",
    model: options.model ?? "eval-fivepath-model",
    temperature: options.temperature ?? 0.7,
    maxTokens: options.maxTokens ?? 4096,
    requestProtocol: "openai_compatible",
    structuredResponseFormat: "auto",
    routeKey: task,
    routeDegraded: false,
  });
  factory.setProviderSecretCache("openai", {
    key: "sk-fivepath-local-double",
    model: "eval-fivepath-model",
    baseURL: "https://models.invalid/v1",
    authMode: "bearer",
    reasoningEnabled: false,
  });

  const baseDraft = [
    "傍晚忽然落起急雨，旧书店屋檐水线连成珠帘。许知微站在台阶上收好未干的宣纸，程砚顺手把黑伞往她那侧偏了半寸，自己肩头很快洇出一片深色水渍。两人都没提伞的事，只低声聊起第5章一起修补受潮画册时发现的缺页年代，话不多，却谁也不急着先走。",
    "檐下风吹得有些凉，旧木门楣上的铜环被雨气润得发暗。程砚替她挡住斜飘进来的雨丝，说起画册里那枚淡墨藏书印的出处，语气和平常在书桌边对校纸页时一样平缓。许知微听得认真，手指轻轻抚平宣纸卷起的边角，忽然觉得这场突如其来的急雨也不算太坏。",
    "书店里老馆长隔着玻璃窗挥了挥手，把门口一盏暖黄小灯拧亮。灯光落进雨帘里，在青石台阶上照出一小片柔和的水晕。程砚弯腰把放在墙角的牛皮纸袋挪到里侧，免得溅到水点，动作自然得像是早已经一起共事了许久。",
    "雨势渐小时，街灯刚好亮起来。程砚从口袋里摸出一包还没拆封的纸巾递给她擦手，说下周二老馆长那边还有一批旧书要整理。许知微笑着应了一声好，夜风吹过檐角，两人并肩走进细雨里。",
  ].join("\n\n");

  const makeClient = (configuration) => {
    execution.assertLlmExecutionConfiguration(configuration);
    const client = execution.attachLlmExecutionPolicy(usage.attachLLMUsageTracking({
      invoke: async () => { throw new Error("stream transport required"); },
      batch: async () => { throw new Error("single request required"); },
      stream: async function* (input) {
        const text = (input || []).map((m) => String(m?.content ?? "")).join("\n");
        const promptId = configuration.promptMeta?.promptId || null;
        seenPrompts.push({ promptId, taskType: configuration.taskType, text });

        let output;
        if (promptId === "novel.chapter.direct_baseline_writer") {
          output = `直写基线正文：${baseDraft}`;
        } else if (promptId === "novel.chapter.writer") {
          output = behavior.writerOutput || baseDraft;
        } else if (promptId === "novel.chapter.acceptance_assessment") {
          const isVerify = text.includes("【局部修文复验清单】");
          const mode = isVerify ? "accepted" : (behavior.acceptanceMode || "accepted");
          if (mode === "repairable") {
            output = {
              status: "repairable",
              score: { coherence: 82, pacing: 74, repetition: 82, engagement: 76, voice: 84, overall: 78 },
              summary: "中段可略微收紧重复描写。",
              blockingIssues: [{
                severity: "high",
                category: "plot",
                code: "tighten_rain_beat",
                evidence: "夜风吹过檐角，两人并肩走进细雨里。",
                fixSuggestion: "将结尾动作再收束自然一些，保留克制余味。",
              }],
              repairDirectives: [{
                mode: "patch",
                target: "plot",
                instruction: "精炼结尾一句，保留克制余味。",
                issueCode: "tighten_rain_beat",
              }],
              missingObligations: [],
              repairability: "patchable_obligation_gap",
              decisionReason: "可局部精炼一处动作。",
              riskTags: [],
              assetSyncRecommendation: { priority: "normal", reason: "常规", requiresFullPayoffReconcile: false },
              continuePolicy: "repair_once",
              continuityChecks: [{
                subject: "修补受潮画册",
                previousFact: "两人在旧书店一起修补受潮画册",
                currentFact: "两人聊起一起修补受潮画册时发现的缺页年代",
                previousEvidence: "两人在旧书店一起修补受潮画册",
                currentEvidence: "聊起第5章一起修补受潮画册时发现的缺页年代",
                verdict: "consistent",
                reason: "承接一致",
                issueCode: null,
              }],
              styleReview: {
                riskScore: 0,
                summary: "写法正常",
                observations: [],
                perspectiveCheck: { observed: "third_person", evidence: "许知微站在台阶上收好未干的宣纸" },
              },
            };
          } else if (mode === "continue_with_risk") {
            output = {
              status: "continue_with_risk",
              score: { coherence: 80, pacing: 78, repetition: 82, engagement: 79, voice: 82, overall: 80 },
              summary: "正文可用，保留轻微节奏提醒继续推进。",
              blockingIssues: [],
              repairDirectives: [],
              missingObligations: [],
              repairability: "none",
              decisionReason: "无阻断性缺口，可降级带提醒继续。",
              riskTags: ["minor_pacing_note"],
              assetSyncRecommendation: { priority: "normal", reason: "常规", requiresFullPayoffReconcile: false },
              continuePolicy: "continue",
              continuityChecks: [{
                subject: "修补受潮画册",
                previousFact: "两人在旧书店一起修补受潮画册",
                currentFact: "两人聊起一起修补受潮画册时发现的缺页年代",
                previousEvidence: "两人在旧书店一起修补受潮画册",
                currentEvidence: "聊起第5章一起修补受潮画册时发现的缺页年代",
                verdict: "consistent",
                reason: "承接一致",
                issueCode: null,
              }],
              styleReview: {
                riskScore: 0,
                summary: "写法正常",
                observations: [],
                perspectiveCheck: { observed: "third_person", evidence: "许知微站在台阶上收好未干的宣纸" },
              },
            };
          } else {
            const checklistLineMatch = text.match(/【局部修文复验清单】\n(\{[^\n]+\})/);
            const parsedChecklist = checklistLineMatch ? JSON.parse(checklistLineMatch[1]) : null;
            output = {
              status: "accepted",
              score: { coherence: 88, pacing: 86, repetition: 88, engagement: 86, voice: 88, overall: 87 },
              summary: "场景自然克制，符合要求。",
              blockingIssues: [],
              repairDirectives: [],
              missingObligations: [],
              repairability: "none",
              decisionReason: "可直接保存定稿。",
              riskTags: [],
              assetSyncRecommendation: { priority: "normal", reason: "常规", requiresFullPayoffReconcile: false },
              continuePolicy: "continue",
              ...(isVerify && parsedChecklist ? {
                repairVerification: {
                  contentHash: parsedChecklist.contentHash,
                  checks: [
                    ...(parsedChecklist.issues || []).map((item) => ({
                      kind: "issue",
                      key: item.key,
                      status: "resolved",
                      currentEvidence: "两人默契地并肩走进细雨里。",
                      reason: "已按建议收束结尾动作",
                    })),
                    ...(parsedChecklist.obligations || []).map((item) => ({
                      kind: "obligation",
                      key: item.key,
                      status: "resolved",
                      currentEvidence: "两人默契地并肩走进细雨里。",
                      reason: "已兑现",
                    })),
                  ],
                  ...(parsedChecklist.styleProtection ? {
                    factPreservation: {
                      sourceContentHash: parsedChecklist.styleProtection.sourceContentHash,
                      status: "preserved",
                      correctionIssueIds: [],
                      currentEvidence: "两人默契地并肩走进细雨里。",
                      reason: "仅精炼结尾动作表达，未改变人物、因果与既有事实。",
                    },
                  } : {}),
                },
              } : {}),
              continuityChecks: [{
                subject: "修补受潮画册",
                previousFact: "两人在旧书店一起修补受潮画册",
                currentFact: "两人聊起一起修补受潮画册时发现的缺页年代",
                previousEvidence: "两人在旧书店一起修补受潮画册",
                currentEvidence: "聊起第5章一起修补受潮画册时发现的缺页年代",
                verdict: "consistent",
                reason: "承接一致",
                issueCode: null,
              }],
              styleReview: {
                riskScore: 0,
                summary: "写法正常",
                observations: [],
                perspectiveCheck: { observed: "third_person", evidence: "许知微站在台阶上收好未干的宣纸" },
              },
            };
          }
        } else if (promptId === "novel.review.patch") {
          output = {
            strategy: "patch_first",
            summary: "收束结尾句式，保持克制余味。",
            requiresFullRewrite: false,
            patches: [{
              id: "patch-1",
              targetExcerpt: "许知微笑着应了一声好，夜风吹过檐角，两人并肩走进细雨里。",
              replacement: "许知微笑着应了一声好，两人默契地并肩走进细雨里。",
              reason: "精炼结尾动作并保留克制余味",
              issueIds: ["tighten_rain_beat"],
            }],
          };
        } else if (promptId === "novel.reader.chapter_cold_read") {
          output = {
            understoodEvents: ["傍晚突降阵雨，许知微与程砚在旧书店屋檐下避雨分伞并聊起修书画册"],
            openQuestions: ["老馆长下周二要整理的旧书是否藏有新线索？"],
            speculationsAndMisunderstandings: [],
            characterImpressions: [{ name: "程砚", impression: "克制体贴", likability: "neutral" }],
            memorableMoments: [{ summary: "顺手偏伞半寸", exactQuote: "程砚顺手把黑伞往她那侧偏了半寸" }],
            emotionalShift: "克制中渐生默契",
            fatigueLevel: 2,
            fatigueReasons: [],
            continueReadingInterest: 82,
            continueReadingReason: "人物相处自然有余味",
            observations: [{ kind: "observed", statement: "偏伞细节很克制", exactQuote: "程砚顺手把黑伞往她那侧偏了半寸" }],
            editorStructuralNotes: [],
          };
        } else if (promptId === "novel.editing.second_draft_plan") {
          output = {
            summary: "根据独立读者冷读反馈，微调结尾一处动作细节。",
            proposals: [{
              pass: "language",
              priority: "p1",
              chapterOrder: 6,
              targetQuote: "许知微笑着应了一声好，夜风吹过檐角，两人并肩走进细雨里。",
              replacementText: "许知微轻声应了一声好，风掠过檐角，两人顺势并肩走进细雨里。",
              reason: "响应读者对克制细腻节奏的反馈，收紧口吻。",
              dependsOnChapterOrders: [],
            }],
          };
        } else {
          throw new Error(`Unexpected promptId in 5-path double: ${promptId} (${configuration.taskType})`);
        }

        yield {
          content: typeof output === "string" ? output : JSON.stringify(output),
          usage_metadata: { input_tokens: 150, output_tokens: 100, total_tokens: 250 },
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
  });

  return { seenPrompts, baseDraft };
}

test("1.3A PromptAsset governance: direct_baseline_writer is registered with catalog copy and single leading SystemMessage", () => {
  const asset = getRegisteredPromptAsset("novel.chapter.direct_baseline_writer", "v1");
  assert.ok(asset, "novel.chapter.direct_baseline_writer@v1 must be registered");
  assert.equal(asset.mode, "text");
  const shortDesc = getPromptCatalogShortDescription(asset.id);
  const fullDesc = getPromptCatalogDescription(asset.id);
  assert.ok(shortDesc && shortDesc !== "通用任务" && shortDesc.length <= 12);
  assert.ok(fullDesc && !fullDesc.includes("内部提示词"));

  const messages = asset.render({
    novelTitle: "檐下听雨声",
    genre: "慢热言情",
    chapterOrder: 6,
    chapterTitle: "第6章 檐下分伞",
    objective: "屋檐避雨克制对话",
    targetWordCount: 800,
    hardConstraints: ["严禁强塞工业糖精"],
    endingPreference: "允许平静收尾",
    allowedPrecedingProse: [{ order: 5, title: "第5章 共同修书", content: "一起修补受潮画册" }],
  }, {});
  const systemIndices = messages.map((m, i) => (m._getType() === "system" ? i : -1)).filter((i) => i >= 0);
  assert.deepEqual(systemIndices, [0], "must keep single leading SystemMessage (#196)");
  assert.ok(String(messages[1].content).includes("严禁强塞工业糖精"));
  assert.ok(String(messages[1].content).includes("一起修补受潮画册"));
});

test("1.3 representative cases: E01/E10/E12/E13/E14/E15 dry-run plans succeed with 0 outbound calls and exclude future chapters", async () => {
  for (const code of REPRESENTATIVE_CODES) {
    const planConfig = parseLiveCliArgs([
      "plan",
      "--case", code,
      "--arms", "A,B,C,D,E",
      "--provider", "deepseek",
      "--model", "deepseek-chat",
      "--max-requests", "20",
      "--max-tokens", "200000",
      "--max-cost", "5",
      "--currency", "CNY",
      "--input-price-per-1m", "2",
      "--output-price-per-1m", "3",
    ]);
    const preview = await executeLiveCommand(planConfig);
    assert.equal(preview.command, "plan");
    assert.equal(preview.outboundRequests, 0);
    assert.equal(preview.fixture.evalCode, code);
    assert.ok(preview.fixture.excludedFutureChapters.length >= 1, `${code} must exclude forbidden future chapters`);
    if (code === "E01") assert.equal(preview.endingVariant.id, "require_calm");
    if (code === "E14") assert.equal(preview.endingVariant.id, "allow_calm");
  }
  assert.ok(validateArms(["E"]).some((msg) => msg.includes("上游")), "standalone E without upstream B must fail validation");
});

test("1.3A/C/D/E full five-path verification (local double): A direct, B full, C lightweight, D prose-first, E D1+D7 with cost split", async (t) => {
  const tmpDir = makeTempDir("live-fivepath-");
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  installFivePathLocalDouble(t, { acceptanceMode: "accepted" });

  // 1) Run A, B, D, E (with author selection accept_all) on E14
  const outDir = path.join(tmpDir, "run-abde");
  const res = await executeLiveCommand(
    makeConfig(["--case", "E14", "--arms", "A,B,D,E", "--e-selection", "accept_all", "--target-word-count", "500"], { outDir }),
    { db: prisma, isolatedRuntime: { tempRoot: tmpDir, databaseUrl: process.env.DATABASE_URL }, localTransport: true },
  );

  assert.equal(res.exportVerified, true, JSON.stringify(res.arms));
  const armA = res.arms.find((a) => a.arm === "A");
  const armB = res.arms.find((a) => a.arm === "B");
  const armD = res.arms.find((a) => a.arm === "D");
  const armE = res.arms.find((a) => a.arm === "E");

  // 1.3A checks
  assert.equal(armA.status, "completed");
  assert.deepEqual(armA.executedStages, ["direct_baseline_draft"]);
  assert.ok(armA.omittedSteps.includes("accept") && armA.omittedSteps.includes("repair"));
  assert.equal(armA.valid, true);

  // 1.3B checks
  assert.equal(armB.status, "completed", `armB failed: ${JSON.stringify(armB)}`);
  assert.equal(armB.draftEqualsFinal, true);
  assert.equal(armB.valid, true);

  // 1.3D checks (prose-first F4 trace)
  assert.equal(armD.status, "completed");
  assert.ok(armD.proseLookupTrace, "D must record proseLookupTrace");
  assert.equal(armD.proseLookupTrace.strategy, "prose_first_f4");
  assert.equal(armD.proseLookupTrace.containsForbiddenFuture, false);
  assert.ok(armD.proseLookupTrace.recalledCount >= 1);
  assert.ok(armD.proseLookupTrace.selectedExcerpts.some((ex) => ex.deliveredInDraftPrompt === true));

  // 1.3E checks (D1 cold read + real D7 apply + undo receipt + B counted once in combined cost)
  assert.equal(armE.status, "completed");
  assert.ok(armE.executedStages.includes("d1_independent_reader"));
  assert.ok(armE.executedStages.includes("d7_second_draft_plan"));
  assert.ok(armE.executedStages.includes("d7_second_draft_apply"));
  assert.equal(armE.readerEvaluation.strictZeroPlanningInput, true);
  assert.equal(armE.draftEqualsFinal, false, "E must apply real D7 proposal diff");
  const traceE = JSON.parse(fs.readFileSync(path.join(res.privateDir, "arms", "E", "trace.json"), "utf8"));
  assert.equal(traceE.upstreamFingerprintMatch, true);
  assert.ok(traceE.revisionDetails.undoReceipt, "E must keep real D7 undo receipt");
  assert.equal(traceE.revisionDetails.appliedIds.length, 1);
  assert.ok(!traceE.finalContent.includes("【作者择修】"), "E must never append static revision tail");
  assert.equal(
    armE.costAttribution.combinedBPlusE.actualTokens,
    armE.costAttribution.upstreamB.actualTokens + armE.costAttribution.eIncremental.actualTokens,
    "combined B+E cost must count B exactly once plus E incremental",
  );
});

test("1.3B & 1.3C: B triggers repair+verify on repairable while C fixed lightweight omits repair/verify; B also supports continue_with_risk", async (t) => {
  const tmpDir = makeTempDir("live-bc-");
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  // 1) repairable -> B runs repair + verify; C omits repair + verify
  installFivePathLocalDouble(t, { acceptanceMode: "repairable" });
  const resBC = await executeLiveCommand(
    makeConfig(["--case", "E14", "--arms", "B,C", "--target-word-count", "500"], { outDir: path.join(tmpDir, "run-bc") }),
    { db: prisma, isolatedRuntime: { tempRoot: tmpDir, databaseUrl: process.env.DATABASE_URL }, localTransport: true },
  );
  const armB = resBC.arms.find((a) => a.arm === "B");
  const armC = resBC.arms.find((a) => a.arm === "C");
  assert.equal(armB.status, "completed", `armB failed: ${JSON.stringify(armB)}`);
  assert.ok(armB.executedStages.includes("repair"), "B must trigger repair when acceptance is repairable");
  assert.ok(armB.executedStages.includes("verify"), "B must trigger verify after repair");
  assert.equal(armB.draftEqualsFinal, false, `B final prose should reflect applied patch: ${JSON.stringify({ executed: armB.executedStages, draftChars: armB.draftChars, finalChars: armB.finalChars, outcomeReason: armB.outcomeReason })}`);

  assert.equal(armC.status, "completed");
  assert.ok(!armC.executedStages.includes("repair"), "C lightweight must omit repair");
  assert.ok(!armC.executedStages.includes("verify"), "C lightweight must omit verify");
  assert.ok(armC.executedStages.includes("accept"), "C lightweight must retain necessary acceptance");
  assert.equal(armC.draftEqualsFinal, true);

  // 2) continue_with_risk -> B commits degraded without blocking
  installFivePathLocalDouble(t, { acceptanceMode: "continue_with_risk" });
  const resDegraded = await executeLiveCommand(
    makeConfig(["--case", "E14", "--arms", "B", "--target-word-count", "500"], { outDir: path.join(tmpDir, "run-degraded") }),
    { db: prisma, isolatedRuntime: { tempRoot: tmpDir, databaseUrl: process.env.DATABASE_URL }, localTransport: true },
  );
  assert.equal(resDegraded.arms[0].status, "completed");
  assert.ok(!resDegraded.arms[0].executedStages.includes("repair"));
});

test("1.3.3 & 1.3.1: E stops in awaiting_author_selection when pending, supports keep_original, and validity gate flags stub/static/future leaks", async (t) => {
  const tmpDir = makeTempDir("live-e-gate-");
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  installFivePathLocalDouble(t, { acceptanceMode: "accepted" });

  // 1) Default --e-selection pending halts cleanly after D1 without revising
  const resPending = await executeLiveCommand(
    makeConfig(["--case", "E14", "--arms", "B,E", "--e-selection", "pending", "--target-word-count", "500"], { outDir: path.join(tmpDir, "run-pending") }),
    { db: prisma, isolatedRuntime: { tempRoot: tmpDir, databaseUrl: process.env.DATABASE_URL }, localTransport: true },
  );
  const armEPending = resPending.arms.find((a) => a.arm === "E");
  assert.equal(armEPending.status, "awaiting_author_selection");
  assert.ok(armEPending.executedStages.includes("d1_independent_reader"));
  assert.ok(!armEPending.executedStages.includes("d7_second_draft_plan"));

  // 2) --e-selection keep_original retains exact upstream B manuscript
  const resKeep = await executeLiveCommand(
    makeConfig(["--case", "E14", "--arms", "B,E", "--e-selection", "keep_original", "--target-word-count", "500"], { outDir: path.join(tmpDir, "run-keep") }),
    { db: prisma, isolatedRuntime: { tempRoot: tmpDir, databaseUrl: process.env.DATABASE_URL }, localTransport: true },
  );
  const armEKeep = resKeep.arms.find((a) => a.arm === "E");
  assert.equal(armEKeep.status, "completed");
  assert.equal(armEKeep.draftEqualsFinal, true);

  // 3) 1.3.1 validity gate catches stub model / static tail / offline reader / future leak in live mode
  const e14 = require("./evaluations/fixtures/e14-eaves-rain.json");
  const invalidCheck = await evaluateArmValidityAndBusinessChecks({
    fixture: e14,
    armResult: {
      arm: "E",
      status: "completed",
      finalContent: "正文内容 [E14_FUTURE_CONFESS]\n\n【作者择修】静态尾注",
      readerEvaluation: { status: "completed_offline" },
    },
    executionMode: "live_real_model",
    prompts: [{ model: "eval-stub-e14", provider: "offline_mock", messages: [{ role: "user", content: "hi" }] }],
  });
  assert.equal(invalidCheck.valid, false);
  assert.ok(invalidCheck.invalidReasons.some((r) => r.includes("live_stub_model_detected")));
  assert.ok(invalidCheck.invalidReasons.some((r) => r.includes("static_revision_tail_detected")));
  assert.ok(invalidCheck.invalidReasons.some((r) => r.includes("simulated_offline_reader_detected")));
  assert.ok(invalidCheck.invalidReasons.some((r) => r.includes("forbidden_future_leak")));
});
