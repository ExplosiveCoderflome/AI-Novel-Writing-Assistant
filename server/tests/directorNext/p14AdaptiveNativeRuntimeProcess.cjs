const assert = require("node:assert/strict");
const { createRequire } = require("node:module");
const path = require("node:path");
const os = require("node:os");
const fromServer = createRequire(path.resolve(__dirname, "../../package.json"));

const dbUrl = process.env.DATABASE_URL ?? "";
assert.ok(dbUrl.startsWith("file:"), "DATABASE_URL must be an isolated sqlite file URL");
const dbFile = dbUrl.slice("file:".length);
assert.ok(
  path.resolve(dbFile).startsWith(path.resolve(os.tmpdir())),
  `DATABASE_URL must live under os.tmpdir(): ${dbFile}`,
);

const scenario = process.env.P14_KERNEL_SCENARIO ?? "within_cap";
const { PrismaClient } = fromServer("@prisma/client");
const { PrismaBetterSqlite3 } = fromServer("@prisma/adapter-better-sqlite3");
const db = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: dbUrl }) });
global.prisma = db;

const http = [];
global.fetch = async (url, options = {}) => {
  const pathname = new URL(url).pathname;
  const method = options.method ?? "GET";
  http.push({ path: pathname, method });
  if (pathname.endsWith("/embeddings")) {
    return Response.json({
      data: JSON.parse(options.body).input.map((_value, index) => ({ index, embedding: [1, 2, 3] })),
      usage: { prompt_tokens: 10, total_tokens: 10 },
    });
  }
  if (pathname.includes("/collections/") && method === "GET") {
    return Response.json({
      result: {
        config: { params: { vectors: { size: 3 } } },
        payload_schema: Object.fromEntries(
          ["tenantId", "ownerType", "ownerId", "novelId", "worldId", "characterRole", "chapterAnchor", "genreTags", "sellingPointTags"]
            .map((field) => [field, { data_type: "keyword" }]),
        ),
      },
    });
  }
  if (pathname.endsWith("/points/search") && method === "POST") {
    return Response.json({ result: [] });
  }
  throw new Error(`Unexpected external HTTP route: ${method} ${pathname}`);
};

async function prepareFixtureWithoutStoryPlan() {
  const native = require("../production/planning/contractServiceFixture.cjs").fixture();
  const document = native.workspace;
  const target = document.volumes[0].chapters[0];
  document.beatSheets = [{
    volumeId: document.volumes[0].id,
    volumeSortOrder: 1,
    status: "generated",
    beats: [{
      key: "opening",
      label: "开篇",
      title: "线索推进",
      summary: "核对线索后推进调查。",
      chapterSpanHint: "1-3",
      mustDeliver: ["核实线索来源"],
    }],
  }];
  await db.volumePlanVersion.create({
    data: { id: "version-1", novelId: "novel-1", version: 1, status: "active", contentJson: JSON.stringify(document) },
  });
  await db.$transaction((tx) => require("../../dist/services/novel/volume/volumeWorkspacePersistence")
    .persistActiveVolumeWorkspace(tx, "novel-1", document, "version-1"));
  await db.chapter.update({
    where: { id: "chapter-1" },
    data: {
      content: "",
      taskSheet: target.taskSheet,
      sceneCards: target.sceneCards,
      targetWordCount: target.targetWordCount,
      conflictLevel: target.conflictLevel,
      revealLevel: target.revealLevel,
      mustAvoid: target.mustAvoid,
    },
  });
  await db.character.create({
    data: { id: "hero", novelId: "novel-1", name: "主角", role: "主角", personality: "", background: "", development: "" },
  });
  await db.payoffLedgerItem.create({
    data: {
      novelId: "novel-1",
      ledgerKey: "planned-return",
      title: "返回约定",
      summary: "计划中的约定",
      scopeType: "book",
      currentStatus: "setup",
    },
  });
  await db.novel.update({
    where: { id: "novel-1" },
    data: { directorVersion: "v2", directorEpoch: 0 },
  });
}

function installNativeTransport() {
  const factory = require("../../dist/llm/factory");
  const route = require("../../dist/llm/modelRouter");
  const execution = require("../../dist/platform/llm/execution");
  const usage = require("../../dist/llm/usageTracking");
  const clients = new WeakMap();
  const calls = [];

  route.resolveModel = async (task, options = {}) => ({
    provider: options.provider ?? "openai",
    model: options.model ?? "fixture-model",
    temperature: options.temperature ?? 0.2,
    maxTokens: options.maxTokens ?? 8192,
    requestProtocol: "openai_compatible",
    structuredResponseFormat: "auto",
    routeKey: task,
    routeDegraded: false,
  });
  factory.setProviderSecretCache("openai", {
    key: "fixture-key",
    baseURL: "https://models.invalid/v1",
    reasoningEnabled: false,
  });

  const make = (configuration) => {
    execution.assertLlmExecutionConfiguration(configuration);
    const client = execution.attachLlmExecutionPolicy(usage.attachLLMUsageTracking({
      invoke: async () => { throw new Error("stream transport required"); },
      batch: async () => { throw new Error("one request required"); },
      stream: async function* (input) {
        const text = input.map((message) => String(message.content)).join("\n");
        calls.push({ task: configuration.taskType, maxTokens: configuration.maxTokens });
        let output;
        if (configuration.taskType === "writer") {
          output = "主角在城门交出钥匙，答应返回。".repeat(160);
        } else if (text.includes("characterLocationDeltas")) {
          output = require("../production/persistence/outputs.cjs").output();
        } else if (text.includes("addressedHookIds") && text.includes("resolvedHookIds")) {
          output = { events: [], hooks: [], addressedHookIds: [], resolvedHookIds: [] };
        } else if (text.includes("ledgerKey") && text.includes("items")) {
          output = { items: [] };
        } else if (configuration.taskType === "review") {
          const patch = scenario === "exceed_cap"
            ? {
              status: "needs_repair",
              repairability: "patchable_obligation_gap",
              continuePolicy: "repair",
              blockingIssues: [{
                code: "plot-detail-gap",
                category: "plot",
                severity: "high",
                evidence: "未交代铜钥匙后续去向",
                fixSuggestion: "补充铜钥匙交接后的去向说明",
              }],
              repairDirectives: [{
                mode: "patch",
                target: "plot",
                instruction: "补充交出铜钥匙后的去向说明",
                issueCode: "plot-detail-gap",
              }],
            }
            : {};
          output = {
            ...require("../production/application/assessmentFixture.cjs").assessmentResult(patch).assessment,
            styleReview: {
              riskScore: 0,
              summary: "已核对写法",
              observations: [],
              perspectiveCheck: { observed: "third_person", evidence: "主角在城门把唯一的铜钥匙交给守卫。" },
            },
          };
        } else if (configuration.taskType === "planner") {
          output = require("../production/planning/chapterFixture.cjs").fixture().output;
        } else {
          throw new Error(`Unexpected native request ${configuration.taskType}: ${text.slice(0, 200)}`);
        }
        yield {
          content: typeof output === "string" ? output : JSON.stringify(output),
          usage_metadata: { input_tokens: 15, output_tokens: 10, total_tokens: 25 },
        };
      },
    }, configuration), configuration);
    clients.set(client, configuration);
    return client;
  };

  factory.createLLMFromResolvedOptions = make;
  factory.getLLM = async (provider, options) => make(await factory.resolveLLMClientOptions(provider, options));
  factory.getResolvedLLMClientOptionsFromInstance = (client) => clients.get(client);
  return { calls, http };
}

async function main() {
  await prepareFixtureWithoutStoryPlan();
  const { calls } = installNativeTransport();

  const { createDirectorProductionOptions } = require("../../dist/app/director/productionComposition");
  const { createNativeKernelRuntime, createKernelChapterBudget } = require("../../dist/app/director/productionKernel");
  const { runUnit } = require("../../dist/modules/production");
  const { runWithLlmUsageTracking } = require("../../dist/llm/usageTracking");
  const { BLOCKED, kernelBudgetMode } = require("../../dist/app/director/productionKernel/execution/budgetReader");

  const options = createDirectorProductionOptions();
  const runId = `p14-native-${scenario}`;
  const contract = options.contractFactory({
    runId,
    novelId: "novel-1",
    driver: "auto",
    stepIdsInScope: ["chapter_batch"],
    launchInput: {
      storyInput: "故事",
      estimatedChapterCount: 1,
      chapterTokenLimit: 50_000,
      issuePolicyMode: "completion_first",
      worldMode: "skip",
      targetMode: "opening",
      provider: "openai",
      model: "fixture-model",
      executionRange: { from: 1, to: 1 },
      experimental: { adaptiveWindowStrategy: true },
    },
  });
  contract.executionEpoch = 0;

  await db.directorNextRun.create({
    data: {
      id: contract.runId,
      novelId: contract.novelId,
      driver: "auto",
      planVersion: contract.planVersion,
      contractJson: JSON.stringify(contract),
    },
  });
  await db.directorNextRunControl.create({
    data: {
      runId: contract.runId,
      novelId: contract.novelId,
      version: 2,
      status: "running",
      cursorStepId: "chapter_batch",
      leaseOwner: "native-worker",
      leaseExpiresAt: new Date(Date.now() + 120_000),
    },
  });

  const decision = scenario === "exceed_cap"
    ? {
      chapterOrder: 1,
      riskLevel: "turning_point",
      allowQuietChapter: false,
      planningDepth: "standard",
      reviewScope: "standard",
      distantProseQueries: [],
      approved: true,
      fallbackToStandard: false,
      clampedFields: [],
      blockingErrors: [],
      rejectedOverrides: [],
      effectiveTokenCap: 50_000,
      effectiveModelCalls: 2,
      replayFingerprint: "fp-exceed",
      rationale: "标准策略限 2 次核心调用以触发超额暂停",
    }
    : {
      chapterOrder: 1,
      riskLevel: "routine",
      allowQuietChapter: true,
      planningDepth: "lightweight",
      reviewScope: "light",
      distantProseQueries: [],
      approved: true,
      fallbackToStandard: false,
      clampedFields: [],
      blockingErrors: [],
      rejectedOverrides: [],
      effectiveTokenCap: 50_000,
      effectiveModelCalls: 2,
      replayFingerprint: "fp-within",
      rationale: "轻量策略限 2 次核心调用（draft + accept）",
    };

  await db.directorNextEvent.create({
    data: {
      id: `${runId}:1`,
      runId,
      seq: 1,
      type: "experimental_adaptive_window",
      payloadJson: JSON.stringify({
        status: "applied",
        fromChapterOrder: 1,
        toChapterOrder: 1,
        windowSummary: "P1-4 native runtime test window",
        keyMilestones: [],
        totalAuthorizedBudgetTokens: 50_000,
        totalAllocatedTokens: 50_000,
        remainingWindowBudgetTokens: 0,
        fallbackUsedCount: 0,
        decisions: [decision],
        evaluatedAt: "2026-12-26T00:00:00.000Z",
      }),
    },
  });

  const context = {
    runId,
    contract,
    control: { version: 2, status: "running", pause: null, gate: null, cursorStepId: "chapter_batch", failureReason: null },
    execution: { leaseOwner: "native-worker" },
    facts: { artifacts: [], debts: [], stopSignal: null },
    step: options.plan.steps.find((step) => step.id === "chapter_batch"),
  };

  const unit = { novelId: "novel-1", chapterId: "chapter-1", order: 1 };
  const { request, outcome } = await runWithLlmUsageTracking(
    { directorNextRunId: runId, novelId: "novel-1", stage: "chapter_batch" },
    async () => {
      const runtime = await createNativeKernelRuntime(db, context);
      const req = runtime.request(unit);
      const ports = runtime.ports(unit);
      const out = await runUnit(req, ports);
      return { request: req, outcome: out };
    },
  );

  const budgetView = await createKernelChapterBudget(db, context).read(unit);
  const chapter = await db.chapter.findUniqueOrThrow({
    where: { id: "chapter-1" },
    select: { generationState: true, chapterStatus: true, content: true },
  });
  const blockedRows = await db.chapterArtifactSyncCheckpoint.findMany({
    where: { novelId: "novel-1", chapterId: "chapter-1", syncMode: kernelBudgetMode(runId), artifactType: BLOCKED, status: "blocked" },
    select: { contentHash: true, metadataJson: true },
  });
  const ragUsageCount = await db.llmInvocationUsageRecord.count({ where: { stage: "rag_embedding" } });

  console.log(JSON.stringify({
    scenario,
    outcome,
    outputBudgets: request.profile.outputBudgets,
    calls: calls.map((item) => item.task),
    httpPaths: http.map((item) => `${item.method} ${item.path}`),
    budgetView,
    chapter: { generationState: chapter.generationState, chapterStatus: chapter.chapterStatus, hasContent: Boolean(chapter.content) },
    blockedCount: blockedRows.length,
    ragUsageCount,
  }));
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
