const assert = require("node:assert/strict");
const test = require("node:test");
require("./fixtures/compatibilitySettings.cjs");

const {
  writingModelScope,
  requestWritingModel,
  writingTargetOrDefault,
} = require("../dist/platform/llm/execution/WritingModelScope.js");
const {
  getLLMSelectionSettings,
  syncPrimaryLLMSelectionFromRoutes,
} = require("../dist/services/settings/LLMSelectionSettingsService.js");
const {
  withLlmExecutionPolicy,
} = require("../dist/platform/llm/execution/LLMExecutionScope.js");
const factory = require("../dist/llm/factory.js");
const fallbackSettings = require("../dist/llm/structuredFallbackSettings.js");
const { resolveStructuredOutputProfile } = require("../dist/llm/structuredOutput.js");
const {
  runStructuredPrompt,
  runTextPrompt,
  streamTextPrompt,
  streamStructuredPrompt,
  setPromptRunnerLLMFactoryForTests,
} = require("../dist/prompting/core/promptRunner.js");
const {
  runtimeFallbackAnswerPrompt,
} = require("../dist/prompting/prompts/agent/runtime.prompts.js");
const {
  conversationSummaryPrompt,
} = require("../dist/prompting/prompts/agent/conversationSummary.prompt.js");
const {
  resolveEffectiveReviewModelKey,
} = require("../dist/services/novel/manuscriptReview/types.js");
const {
  TitleGenerationService,
} = require("../dist/services/title/TitleGenerationService.js");
const {
  AssistantSessionService,
} = require("../dist/modules/assistantSessions/service.js");
const {
  BookAnalysisCommandService,
} = require("../dist/services/bookAnalysis/application/BookAnalysisCommandService.js");
const {
  StyleExtractionTaskService,
} = require("../dist/services/styleEngine/StyleExtractionTaskService.js");
const { prisma } = require("../dist/db/prisma.js");

function encodeHeader(value) {
  return encodeURIComponent(JSON.stringify(value));
}

function runScopeMiddleware({ method = "POST", path = "/novels/1/generate", header }, nextFn) {
  return new Promise((resolve, reject) => {
    let statusSent = null;
    const req = {
      method,
      path,
      get(name) {
        return name.toLowerCase() === "x-writing-model" ? header : undefined;
      },
    };
    const res = {
      sendStatus(code) {
        statusSent = code;
        resolve({ statusSent, ranNext: false });
      },
    };
    writingModelScope(req, res, async () => {
      try {
        const result = await nextFn();
        resolve({ statusSent, ranNext: true, result });
      } catch (error) {
        reject(error);
      }
    });
  });
}

function installOfflineModelStub(t, respond) {
  const originals = [
    factory.resolveLLMClientOptions,
    factory.createLLMFromResolvedOptions,
    factory.getLLM,
    fallbackSettings.getStructuredFallbackSettings,
  ];
  const resolvedCalls = [];
  const invokedCalls = [];
  factory.resolveLLMClientOptions = async (provider, options = {}) => {
    const resolvedProvider = provider || "deepseek";
    const resolvedModel = options.model || "offline-model";
    resolvedCalls.push({ provider: resolvedProvider, model: resolvedModel, taskType: options.taskType });
    return {
      provider: resolvedProvider,
      model: resolvedModel,
      apiKey: "offline-mock",
      baseURL: "https://api.moonshot.cn/v1",
      temperature: 0.2,
      requestProtocol: "openai_compatible",
      structuredProfile: resolveStructuredOutputProfile({
        provider: resolvedProvider,
        model: resolvedModel,
        executionMode: "structured",
      }),
    };
  };
  const makeClient = (provider, model) => ({
    async invoke() {
      invokedCalls.push({ provider, model, mode: "invoke" });
      return { content: respond({ provider, model, mode: "invoke" }), response_metadata: {} };
    },
    async stream() {
      invokedCalls.push({ provider, model, mode: "stream" });
      const text = respond({ provider, model, mode: "stream" });
      async function* gen() {
        yield { content: text, response_metadata: {} };
      }
      return gen();
    },
  });
  factory.createLLMFromResolvedOptions = (resolved) => makeClient(resolved.provider, resolved.model);
  factory.getLLM = async (provider, options = {}) => makeClient(provider || "deepseek", options.model || "offline-model");
  setPromptRunnerLLMFactoryForTests(async (provider, options = {}) => makeClient(provider || "deepseek", options.model || "offline-model"));
  fallbackSettings.getStructuredFallbackSettings = async () => ({ enabled: false, retryCount: 0 });
  t.after(() => {
    setPromptRunnerLLMFactoryForTests();
    [
      factory.resolveLLMClientOptions,
      factory.createLLMFromResolvedOptions,
      factory.getLLM,
      fallbackSettings.getStructuredFallbackSettings,
    ] = originals;
  });
  return { resolvedCalls, invokedCalls };
}

test("writingModelScope validates headers, isolates concurrent POST scopes, and skips non-POST or excluded paths", async () => {
  const valid = await runScopeMiddleware(
    { method: "POST", path: "/novels/abc/continue", header: encodeHeader({ provider: "kimi", model: "kimi-k3.1-pro" }) },
    async () => requestWritingModel(),
  );
  assert.equal(valid.ranNext, true);
  assert.deepEqual(valid.result, { provider: "kimi", model: "kimi-k3.1-pro" });

  for (const badHeader of [
    "not-json",
    encodeHeader({ provider: "kimi" }),
    encodeHeader({ provider: "", model: "kimi-k3.1-pro" }),
    encodeHeader({ provider: "kimi", model: "kimi-k3.1-pro", extra: true }),
  ]) {
    const res = await runScopeMiddleware(
      { method: "POST", path: "/novels/abc/continue", header: badHeader },
      async () => "should-not-run",
    );
    assert.equal(res.ranNext, false);
    assert.equal(res.statusSent, 400);
  }

  const getRes = await runScopeMiddleware(
    { method: "GET", path: "/novels/abc", header: encodeHeader({ provider: "kimi", model: "kimi-k3.1-pro" }) },
    async () => requestWritingModel(),
  );
  assert.equal(getRes.ranNext, true);
  assert.equal(getRes.result, undefined);

  for (const excludedPath of ["/settings/llm", "/llm/test", "/diagnostics/export", "/setup/quick"]) {
    const excluded = await runScopeMiddleware(
      { method: "POST", path: excludedPath, header: encodeHeader({ provider: "kimi", model: "kimi-k3.1-pro" }) },
      async () => requestWritingModel(),
    );
    assert.equal(excluded.ranNext, true);
    assert.equal(excluded.result, undefined);
  }

  const [reqA, reqB] = await Promise.all([
    runScopeMiddleware(
      { method: "POST", path: "/market-radar/run", header: encodeHeader({ provider: "openai", model: "gpt-4.1" }) },
      async () => {
        await new Promise((r) => setTimeout(r, 25));
        return requestWritingModel();
      },
    ),
    runScopeMiddleware(
      { method: "POST", path: "/market-radar/run", header: encodeHeader({ provider: "qwen", model: "qwen-max" }) },
      async () => {
        await new Promise((r) => setTimeout(r, 10));
        return requestWritingModel();
      },
    ),
  ]);
  assert.deepEqual(reqA.result, { provider: "openai", model: "gpt-4.1" });
  assert.deepEqual(reqB.result, { provider: "qwen", model: "qwen-max" });
});

test("requestWritingModel respects explicit provider/model/baseURL and active LLM execution policy without splicing", async () => {
  await runScopeMiddleware(
    { method: "POST", path: "/titles/generate", header: encodeHeader({ provider: "kimi", model: "kimi-k3.1-pro" }) },
    async () => {
      assert.deepEqual(requestWritingModel({}), { provider: "kimi", model: "kimi-k3.1-pro" });
      assert.equal(requestWritingModel({ provider: "deepseek" }), undefined);
      assert.equal(requestWritingModel({ model: "gpt-4.1" }), undefined);
      assert.equal(requestWritingModel({ baseURL: "https://custom.example/v1" }), undefined);
      assert.deepEqual(writingTargetOrDefault({}), { provider: "kimi", model: "kimi-k3.1-pro" });
      assert.deepEqual(writingTargetOrDefault({ provider: "openai" }), { provider: "openai", model: undefined });
      assert.deepEqual(writingTargetOrDefault({ model: "custom-model" }), { provider: "deepseek", model: "custom-model" });

      const insidePolicy = await withLlmExecutionPolicy(
        {
          fallback: { enabled: false, provider: "deepseek", model: "deepseek-chat" },
          assertConfiguration() {},
          assertRequest() {},
        },
        async () => requestWritingModel({}),
      );
      assert.equal(insidePolicy, undefined);
    },
  );
});

test("resolveLLMClientOptions applies requestWritingModel on taskType paths while keeping explicit targets", async (t) => {
  factory.setProviderSecretCache("kimi", {
    provider: "kimi",
    key: "test-kimi-key",
    model: "kimi-k3.1-pro",
    baseURL: "https://api.moonshot.cn/v1",
    isActive: true,
  });
  factory.setProviderSecretCache("openai", {
    provider: "openai",
    key: "test-openai-key",
    model: "gpt-4.1",
    baseURL: "https://api.openai.com/v1",
    isActive: true,
  });
  t.after(() => {
    factory.setProviderSecretCache("kimi", null);
    factory.setProviderSecretCache("openai", null);
  });

  await runScopeMiddleware(
    { method: "POST", path: "/market-radar/scan", header: encodeHeader({ provider: "kimi", model: "kimi-k3.2-flash" }) },
    async () => {
      const fromScope = await factory.resolveLLMClientOptions(undefined, { taskType: "planner" });
      assert.equal(fromScope.provider, "kimi");
      assert.equal(fromScope.model, "kimi-k3.2-flash");

      const explicit = await factory.resolveLLMClientOptions("openai", { taskType: "planner", model: "gpt-4.1" });
      assert.equal(explicit.provider, "openai");
      assert.equal(explicit.model, "gpt-4.1");
    },
  );
});

test("promptRunner applies X-Writing-Model across all four entrypoints (structured, text, stream text, stream structured)", async (t) => {
  const compressionReply = JSON.stringify({
    summary: "压缩后的对话摘要，保留主线事实。",
    keyDecisions: ["主角重生回 1975 年"],
    openQuestions: [],
  });
  const { invokedCalls } = installOfflineModelStub(t, () => compressionReply);

  const compressionInput = {
    assistantKindLabel: "开书助手",
    turns: [{ requestText: "想写年代四合院", replyText: "好的，以厨师重生开局" }],
  };
  const fallbackTextInput = {
    toolList: "无",
    goal: "回答作者问题",
    structuredIntentJson: "{}",
    summary: "已完成",
    groundingFacts: "无",
  };

  await runScopeMiddleware(
    { method: "POST", path: "/novels/1/run", header: encodeHeader({ provider: "kimi", model: "kimi-k3.2-flash" }) },
    async () => {
      const s1 = await runStructuredPrompt({ asset: conversationSummaryPrompt, promptInput: compressionInput });
      assert.ok(s1.output.summary.includes("压缩后的对话摘要"));

      const t1 = await runTextPrompt({ asset: runtimeFallbackAnswerPrompt, promptInput: fallbackTextInput });
      assert.ok(t1.output.length > 0);

      const st = await streamTextPrompt({ asset: runtimeFallbackAnswerPrompt, promptInput: fallbackTextInput });
      for await (const _chunk of st.stream) {
        // drain
      }
      await st.complete;

      const ss = await streamStructuredPrompt({ asset: conversationSummaryPrompt, promptInput: compressionInput });
      for await (const _chunk of ss.stream) {
        // drain
      }
      const ssOut = await ss.complete;
      assert.ok(ssOut.output.summary.includes("压缩后的对话摘要"));
    },
  );

  assert.equal(invokedCalls.length, 4);
  for (const call of invokedCalls) {
    assert.equal(call.provider, "kimi");
    assert.equal(call.model, "kimi-k3.2-flash");
  }
});

test("resolveEffectiveReviewModelKey, TitleGenerationService, and AssistantSessionService follow X-Writing-Model when target is omitted", async (t) => {
  // 1. resolveEffectiveReviewModelKey (shared by ManuscriptReviewTaskRunner & BookLearningService)
  await runScopeMiddleware(
    { method: "POST", path: "/novels/1/manuscript-review", header: encodeHeader({ provider: "kimi", model: "kimi-k3.1-pro" }) },
    async () => {
      const resolved = await resolveEffectiveReviewModelKey({ taskType: "review" });
      assert.equal(resolved.provider, "kimi");
      assert.equal(resolved.model, "kimi-k3.1-pro");
      assert.equal(resolved.modelKey, "kimi::kimi-k3.1-pro");

      const explicit = await resolveEffectiveReviewModelKey({
        taskType: "review",
        provider: "openai",
        model: "gpt-4.1",
      });
      assert.equal(explicit.provider, "openai");
      assert.equal(explicit.model, "gpt-4.1");
      assert.equal(explicit.modelKey, "openai::gpt-4.1");
    },
  );

  // 2. TitleGenerationService uses the same request model for both capability probe and generation
  const titlesPayload = JSON.stringify({
    titles: [
      { title: "暗巷无声：我在旧城修钟表", style: "suspense", hookType: "abnormal_situation", angle: "反差日常", clickRate: 88, reason: "反差感强且画面感足" },
      { title: "我在四合院掌勺三十年", style: "conflict", hookType: "direct_conflict", angle: "年代厨艺", clickRate: 85, reason: "年代烟火气与冲突明确" },
      { title: "借条压在碗底那天", style: "literary", hookType: "identity_gap", angle: "人物情感", clickRate: 82, reason: "生活细节抓人有余韵" },
    ],
  });
  const titleStub = installOfflineModelStub(t, () => titlesPayload);

  await runScopeMiddleware(
    { method: "POST", path: "/titles/generate", header: encodeHeader({ provider: "kimi", model: "kimi-k3.2-flash" }) },
    async () => {
      const titleService = new TitleGenerationService();
      const result = await titleService.generateTitleIdeas({
        mode: "brief",
        brief: "年代四合院厨师重生守护家人的故事",
        count: 3,
      });
      assert.equal(result.titles.length, 3);
    },
  );
  assert.ok(titleStub.resolvedCalls.length >= 2);
  for (const call of titleStub.resolvedCalls) {
    assert.equal(call.provider, "kimi");
    assert.equal(call.model, "kimi-k3.2-flash");
  }
  assert.ok(titleStub.invokedCalls.length >= 1);
  assert.equal(titleStub.invokedCalls[0].provider, "kimi");
  assert.equal(titleStub.invokedCalls[0].model, "kimi-k3.2-flash");

  // 3. AssistantSessionService.compressSession adopts X-Writing-Model instead of falling back to planner route
  const compressStub = installOfflineModelStub(t, () => JSON.stringify({
    summary: "已确认四合院开篇背景与核心人物关系。",
    keyDecisions: ["主角重生回 1975 年"],
    openQuestions: [],
  }));
  const fakeDb = {
    agentConversationTurn: {
      findMany: async () => [
        { id: "t1", scopeKey: "book_opening:n1:default", status: "completed", requestText: "我想写一本四合院年代文", replyText: "好的，以厨师重生切入", createdAt: new Date("2026-01-01T00:00:00Z") },
        { id: "t2", scopeKey: "book_opening:n1:default", status: "completed", requestText: "突出生活质感和护家动机", replyText: "已记入开篇基调", createdAt: new Date("2026-01-01T00:01:00Z") },
        { id: "t3", scopeKey: "book_opening:n1:default", status: "completed", requestText: "继续细化前两章冲突", replyText: "准备细化", createdAt: new Date("2026-01-01T00:02:00Z") },
      ],
    },
    appSetting: {
      findUnique: async () => null,
      upsert: async () => ({ key: "k", value: "{}" }),
    },
  };
  const sessionService = new AssistantSessionService(fakeDb);
  await runScopeMiddleware(
    { method: "POST", path: "/assistant-sessions/book_opening/n1/default/compress", header: encodeHeader({ provider: "kimi", model: "kimi-k3.1-pro" }) },
    async () => {
      await sessionService.compressSession("book_opening", "n1", "default", { keepRecentTurns: 1 });
    },
  );
  assert.ok(compressStub.invokedCalls.length >= 1);
  assert.equal(compressStub.invokedCalls[0].provider, "kimi");
  assert.equal(compressStub.invokedCalls[0].model, "kimi-k3.1-pro");
});

test("BookAnalysis and StyleExtraction persist requestWritingModel at creation and preserve saved target on later retries", async (t) => {
  const createdBookAnalyses = [];
  const createdStyleTasks = [];
  const origDocFind = prisma.knowledgeDocument.findUnique;
  const origDocVerFind = prisma.knowledgeDocumentVersion.findUnique;
  const origTransaction = prisma.$transaction;
  const origAnalysisFind = prisma.bookAnalysis.findUnique;
  const origStyleCreate = prisma.styleExtractionTask.create;
  const origStyleUpdate = prisma.styleExtractionTask.update;
  const origStyleFind = prisma.styleExtractionTask.findUnique;

  prisma.knowledgeDocument.findUnique = async () => ({
    id: "doc-1",
    title: "示例原著",
    status: "active",
    activeVersionId: "ver-1",
    versions: [{ id: "ver-1", versionNumber: 1 }],
  });
  prisma.knowledgeDocumentVersion.findUnique = async () => ({
    id: "ver-1",
    content: "这是一段足够长的测试原文内容。".repeat(30),
  });
  prisma.$transaction = async (fn) => fn({
    bookAnalysis: {
      create: async ({ data }) => {
        createdBookAnalyses.push(data);
        return { id: "ba-1", ...data };
      },
    },
    bookAnalysisSection: {
      createMany: async () => ({ count: 0 }),
    },
  });
  prisma.bookAnalysis.findUnique = async () => ({
    id: "ba-1",
    title: "拆书任务",
    status: "queued",
    provider: createdBookAnalyses[0]?.provider,
    model: createdBookAnalyses[0]?.model,
    sections: [],
    document: { title: "示例原著" },
    documentVersion: { versionNumber: 1 },
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  prisma.styleExtractionTask.create = async ({ data }) => {
    createdStyleTasks.push(data);
    return { id: "st-1", ...data, createdAt: new Date(), updatedAt: new Date() };
  };
  prisma.styleExtractionTask.update = async ({ data }) => ({ id: "st-1", ...createdStyleTasks[0], ...data });
  prisma.styleExtractionTask.findUnique = async () => ({ id: "st-1", ...createdStyleTasks[0] });

  t.after(() => {
    prisma.knowledgeDocument.findUnique = origDocFind;
    prisma.knowledgeDocumentVersion.findUnique = origDocVerFind;
    prisma.$transaction = origTransaction;
    prisma.bookAnalysis.findUnique = origAnalysisFind;
    prisma.styleExtractionTask.create = origStyleCreate;
    prisma.styleExtractionTask.update = origStyleUpdate;
    prisma.styleExtractionTask.findUnique = origStyleFind;
  });

  await runScopeMiddleware(
    { method: "POST", path: "/book-analysis", header: encodeHeader({ provider: "kimi", model: "kimi-k3.1-pro" }) },
    async () => {
      const cmd = new BookAnalysisCommandService({
        ensureAnalysisSections: async () => undefined,
        getAnalysisById: async () => ({
          id: "ba-1",
          provider: createdBookAnalyses[0]?.provider,
          model: createdBookAnalyses[0]?.model,
        }),
      });
      cmd.enqueueTask = () => undefined;
      await cmd.createAnalysis({ documentId: "doc-1" });
    },
  );
  assert.equal(createdBookAnalyses.length, 1);
  assert.equal(createdBookAnalyses[0].provider, "kimi");
  assert.equal(createdBookAnalyses[0].model, "kimi-k3.1-pro");

  await runScopeMiddleware(
    { method: "POST", path: "/style-engine/extraction-tasks", header: encodeHeader({ provider: "qwen", model: "qwen-max" }) },
    async () => {
      const styleSvc = new StyleExtractionTaskService();
      styleSvc.scheduleTask = () => undefined;
      await styleSvc.createTask({
        name: "风格提取测试",
        sourceType: "from_text",
        sourceText: "这是一段用来测试风格提取的中文长文本样本。".repeat(20),
        presetKey: "balanced",
      });
    },
  );
  assert.equal(createdStyleTasks.length, 1);
  assert.equal(createdStyleTasks[0].provider, "qwen");
  assert.equal(createdStyleTasks[0].model, "qwen-max");

  await runScopeMiddleware(
    { method: "POST", path: "/book-analysis/ba-1/retry", header: encodeHeader({ provider: "openai", model: "gpt-4.1" }) },
    async () => {
      assert.equal(
        requestWritingModel({ provider: createdBookAnalyses[0].provider, model: createdBookAnalyses[0].model }),
        undefined,
      );
      assert.equal(
        requestWritingModel({ provider: createdStyleTasks[0].provider, model: createdStyleTasks[0].model }),
        undefined,
      );
    },
  );
});

test("System Settings ModelRouteConfig acts as single source of truth when X-Writing-Model is omitted", async () => {
  // Without X-Writing-Model or explicit provider/model, writingTargetOrDefault defers to ModelRouteConfig instead of hardcoding deepseek
  assert.deepEqual(writingTargetOrDefault({}), { provider: undefined, model: undefined });
  assert.deepEqual(writingTargetOrDefault({ model: "custom-model" }), { provider: "deepseek", model: "custom-model" });
  assert.deepEqual(writingTargetOrDefault({ provider: "openai" }), { provider: "openai", model: undefined });

  const savedSettings = new Map();
  const savedRoutes = new Map([
    ["planner", { taskType: "planner", provider: "anthropic", model: "claude-sonnet", temperature: 0.3, maxTokens: null }],
    ["writer", { taskType: "writer", provider: "deepseek", model: "deepseek-chat", temperature: 0.8, maxTokens: 8192 }],
  ]);
  const fakeDb = {
    modelRouteConfig: {
      findUnique: async ({ where }) => savedRoutes.get(where.taskType) ?? null,
      findMany: async () => [...savedRoutes.values()],
    },
    appSetting: {
      findUnique: async ({ where }) => (savedSettings.has(where.key) ? { key: where.key, value: savedSettings.get(where.key) } : null),
      upsert: async ({ where, update, create }) => {
        const value = savedSettings.has(where.key) ? update.value : create.value;
        savedSettings.set(where.key, value);
        return { key: where.key, value };
      },
    },
  };

  // Syncing routes updates llm.currentSelection to the primary writer route
  const synced = await syncPrimaryLLMSelectionFromRoutes(fakeDb);
  assert.deepEqual(synced, { provider: "deepseek", model: "deepseek-chat", temperature: 0.8, maxTokens: 8192 });

  // Task-specific lookup resolves planner -> claude-sonnet and writer -> deepseek-chat, falling back to synced selection for unsaved tasks
  const plannerTarget = await getLLMSelectionSettings(fakeDb, { taskType: "planner" });
  assert.equal(plannerTarget.provider, "anthropic");
  assert.equal(plannerTarget.model, "claude-sonnet");

  const writerTarget = await getLLMSelectionSettings(fakeDb, { taskType: "writer" });
  assert.equal(writerTarget.provider, "deepseek");
  assert.equal(writerTarget.model, "deepseek-chat");

  const chatFallback = await getLLMSelectionSettings(fakeDb, { taskType: "chat" });
  assert.equal(chatFallback.provider, "deepseek");
  assert.equal(chatFallback.model, "deepseek-chat");
});
