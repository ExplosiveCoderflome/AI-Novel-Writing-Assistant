const test = require("node:test");
const assert = require("node:assert/strict");
const { stubDatabaseMethod } = require("./legacyDirector/databasePorts.js");

const { prisma } = require("../dist/db/prisma.js");
const { secretStore } = require("../dist/services/settings/secretStore/index.js");
const { llmConnectivityService } = require("../dist/llm/connectivity.js");
const quickSetup = require("../dist/modules/setup/onboarding/application/QuickSetupService.js");
const firstNovel = require("../dist/modules/setup/onboarding/application/FirstNovelOnboardingService.js");

function restore(target, originals) {
  for (const [key, value] of Object.entries(originals)) {
    target[key] = value;
  }
}

test("a bundled local model is not a configured service until a connection is explicitly declared", async (t) => {
  const modelRouter = require("../dist/llm/modelRouter.js");
  const environment = { OLLAMA_MODEL: process.env.OLLAMA_MODEL, OLLAMA_BASE_URL: process.env.OLLAMA_BASE_URL };
  for (const key of Object.keys(environment)) delete process.env[key];
  t.after(() => {
    for (const [key, value] of Object.entries(environment)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
  t.mock.method(secretStore, "listProviders", async () => []);
  t.mock.method(modelRouter, "resolveModel", async () => ({ provider: "ollama", model: "llama3.2" }));
  stubDatabaseMethod(t, prisma.appSetting, "findUnique", async () => null);
  const unconfigured = await quickSetup.getQuickSetupStatus();
  assert.equal(unconfigured.providers.find(item => item.id === "ollama").configured, false);
  assert.equal(unconfigured.readyForCreation, false);
  process.env.OLLAMA_BASE_URL = "http://127.0.0.1:11434/v1";
  const declared = await quickSetup.getQuickSetupStatus();
  assert.equal(declared.providers.find(item => item.id === "ollama").configured, true);
  assert.equal(declared.readyForCreation, true);
});

test("quick setup applies a verified model to every core creative route without exposing the key", async () => {
  const secretOriginals = {
    getProvider: secretStore.getProvider,
    upsertProvider: secretStore.upsertProvider,
    listProviders: secretStore.listProviders,
  };
  const connectivityOriginal = llmConnectivityService.testConnection;
  const appSettingOriginals = {
    findUnique: prisma.appSetting.findUnique,
    upsert: prisma.appSetting.upsert,
  };
  const routeOriginals = {
    findUnique: prisma.modelRouteConfig.findUnique,
    upsert: prisma.modelRouteConfig.upsert,
  };
  const transactionOriginal = prisma.$transaction;
  const savedRoutes = new Map();
  const savedSettings = new Map();
  let savedProvider = null;
  let selection = null;

  secretStore.getProvider = async () => null;
  secretStore.upsertProvider = async (provider, input) => {
    savedProvider = { provider, ...input };
    return {
      provider,
      displayName: input.displayName ?? null,
      key: input.key ?? null,
      model: input.model ?? null,
      baseURL: input.baseURL ?? null,
      isActive: true,
      reasoningEnabled: true,
      concurrencyLimit: 0,
      requestIntervalMs: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
  };
  secretStore.listProviders = async () => savedProvider ? [{
    ...savedProvider,
    displayName: null,
    isActive: true,
    reasoningEnabled: true,
    concurrencyLimit: 0,
    requestIntervalMs: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
  }] : [];
  llmConnectivityService.testConnection = async ({ provider, model }) => ({
    provider,
    model,
    ok: true,
    latency: 5,
    error: null,
    requestProtocol: "openai_responses",
    plain: {
      ok: true,
      latency: 3,
      error: null,
      requestProtocol: "openai_responses",
    },
    structured: {
      ok: true,
      latency: 5,
      error: null,
      requestProtocol: "openai_responses",
      strategy: "json_object",
      reasoningForcedOff: false,
      fallbackAvailable: false,
      fallbackUsed: false,
      errorCategory: null,
      nativeJsonObject: true,
      nativeJsonSchema: false,
      profileFamily: "openai",
    },
  });
  prisma.appSetting.findUnique = async () => selection
    ? { key: "llm.currentSelection", value: selection }
    : null;
  prisma.appSetting.upsert = async ({ where, create, update }) => {
    const key = where?.key ?? create?.key;
    const value = update?.value ?? create?.value;
    savedSettings.set(key, value);
    if (key === "llm.currentSelection") selection = value;
    return { key, value };
  };
  prisma.modelRouteConfig.findUnique = async ({ where }) => savedRoutes.get(where.taskType) ?? null;
  prisma.modelRouteConfig.upsert = async ({ where, create, update }) => {
    const value = { ...(savedRoutes.get(where.taskType) ? update : create) };
    savedRoutes.set(where.taskType, value);
    return value;
  };
  prisma.$transaction = async (callback) => callback({
    modelRouteConfig: prisma.modelRouteConfig,
    appSetting: prisma.appSetting,
  });

  try {
    const result = await quickSetup.completeQuickSetup({
      providerKind: "builtin",
      provider: "deepseek",
      apiKey: "secret-test-key",
      baseURL: "https://api.deepseek.com/v1",
      model: "deepseek-chat",
    });
    assert.equal(result.status.readyForCreation, true);
    assert.equal(result.status.routeCoverage.configured, result.status.routeCoverage.total);
    assert.equal(savedRoutes.size, result.status.routeCoverage.total);
    assert.equal(savedSettings.get("provider.requestProtocol.deepseek"), "openai_responses");
    assert.equal(result.provider, "deepseek");
    assert.deepEqual(result.activeSelection, {
      provider: "deepseek",
      model: "deepseek-chat",
      temperature: 0.7,
    });
    assert.equal(JSON.stringify(result).includes("secret-test-key"), false);
  } finally {
    restore(secretStore, secretOriginals);
    llmConnectivityService.testConnection = connectivityOriginal;
    restore(prisma.appSetting, appSettingOriginals);
    restore(prisma.modelRouteConfig, routeOriginals);
    prisma.$transaction = transactionOriginal;
  }
});

const finishedWork = require("../dist/modules/setup/onboarding/infrastructure/finishedWork.js");

const book = {
  id: "book", title: "首部作品", narrativeForm: "long_novel", creationExperience: "professional",
  directorVersion: "v1", directorEpoch: 0, manuscriptProject: null, updatedAt: new Date(100),
};
const task = {
  id: "task", lane: "auto_director", novelId: null, novel: null, directorVersion: "v2", directorEpoch: 0,
  updatedAt: new Date(110), currentStage: null, checkpointType: null, currentItemLabel: null,
  checkpointSummary: null, pendingManualRecovery: false, lastError: null, resumeTargetJson: null,
};

function fixture(t, { ready = true, completed = null, opening = null, novel = null, run = null, bookTask = null } = {}) {
  t.mock.method(quickSetup, "getQuickSetupStatus", async () => ({
    readyForCreation: ready, selectedProvider: ready ? "deepseek" : null, selectedModel: ready ? "model" : null,
  }));
  t.mock.method(finishedWork, "readFinishedWork", async () => completed);
  stubDatabaseMethod(t, prisma.novelWorkflowTask, "findFirst", async ({ where }) => where.novelId ? bookTask : opening);
  stubDatabaseMethod(t, prisma.novel, "findFirst", async () => novel);
  stubDatabaseMethod(t, prisma.directorNextRun, "findFirst", async () => run);
  stubDatabaseMethod(t, prisma.novelWorkflowTask, "updateMany", () => assert.fail("a guide read must never change a workflow"));
  stubDatabaseMethod(t, prisma.directorNextRunControl, "updateMany", () => assert.fail("a guide read must never resume a run"));
}

test("graduation follows the finished book even when another task is newer and no model is configured", async t => {
  const novel = { ...book, creationExperience: "simple" };
  const chapter = { id: "first chapter", novelId: novel.id, order: 1, title: "来电" };
  const unrelated = { ...book, id: "other", title: "另一部作品" };
  fixture(t, { ready: false, completed: { novel, chapter }, opening: { ...task, novelId: unrelated.id, novel: unrelated }, novel: unrelated });
  const result = await firstNovel.getFirstNovelOnboardingProjection();
  assert.equal(result.graduated, true);
  assert.equal(result.completedCount, 4);
  assert.ok(result.milestones.every(item => item.status === "completed"));
  assert.equal(result.novel.id, chapter.novelId);
  assert.equal(result.directorTask, null);
  assert.equal(result.firstReadableChapter.id, chapter.id);
  assert.equal(result.primaryAction.route, "/novels/book/simple?chapterId=first%20chapter");
  assert.equal(result.refreshWhileRunning, false);
  assert.equal(result.headlineUiMessage.key, "onboarding:guideFirstChapterReadable");
  assert.deepEqual(result.descriptionUiMessage.params, {title: novel.title, title2: chapter.title});
  assert.equal(result.descriptionUiMessage.fallback, result.description);
  assert.equal(result.primaryAction.labelUiMessage.key, "onboarding:guideReadFirstChapter");
  for (const item of [...result.milestones, ...result.optionalEnhancements]) {
    assert.equal(item.titleUiMessage.fallback, item.title);
    assert.equal(item.descriptionUiMessage.fallback, item.description);
  }
});

test("V1 production handoff remains actionable within preparation", async t => {
  fixture(t, { novel: book, opening: { ...task, status: "waiting_approval", directorVersion: "v1", novelId: book.id, novel: book,
    checkpointType: "production_experience_required", currentStage: "节奏 / 拆章" } });
  const result = await firstNovel.getFirstNovelOnboardingProjection();
  assert.equal(result.graduated, false);
  assert.deepEqual(result.milestones.map(item => item.key), ["environment","idea_direction","preparation","first_chapter"]);
  assert.equal(result.currentMilestone, "preparation");
  assert.equal(result.primaryAction.label, "选择创作方式");
  assert.equal(result.primaryAction.route, "/novels/book/edit");
});

test("a failed opening returns to its original idea with either creation lane and without a model", async t => {
  for (const [lane, route] of [["auto_director", "/novels/auto-director?taskId=task"], ["creation_studio", "/create?taskId=task"]]) {
    await t.test(lane, async t => {
      fixture(t, { ready: false, opening: { ...task, lane, checkpointType: "candidate_selection_required",
        status: "failed", lastError: "检测模型连接后重试", pendingManualRecovery: true }, novel: book });
      const result = await firstNovel.getFirstNovelOnboardingProjection();
      assert.equal(result.novel, null, "a failed idea has no book yet");
      assert.equal(result.currentMilestone, "idea_direction");
      assert.match(result.headline, /失败/);
      assert.equal(result.milestones[1].status, "attention");
      assert.equal(result.primaryAction.route, route);
      assert.equal(result.refreshWhileRunning, false);
    });
  }
});

test("V2 uses current-epoch book state after the opening succeeds", async t => {
  const novel = { ...book, directorVersion: "v2" };
  for (const [status, headline, poll] of [
    ["waiting_gate", /确认/, false], ["paused", /暂停/, false], ["failed", /问题/, false],
    ["cancelled", /取消/, false], ["queued", /排队/, true], ["running", /写正文/, true], ["completed", /导演台/, false],
  ]) {
    await t.test(status, async t => {
      fixture(t, { novel, opening: { ...task, novelId: novel.id, novel, status: "succeeded",
        resumeTargetJson: JSON.stringify({ route: "/lab/director/:novelId", novelId: novel.id }) },
        run: { id: "actual", contractJson: JSON.stringify({ executionEpoch: 0 }), control: { status, cursorStepId: "chapter_batch" } } });
      const result = await firstNovel.getFirstNovelOnboardingProjection();
      assert.equal(result.novel.id, novel.id);
      assert.equal(result.directorTask, null);
      assert.equal(result.primaryAction.route, "/lab/director/book");
      assert.equal(result.currentMilestone, "first_chapter");
      assert.equal(result.refreshWhileRunning, poll);
      assert.match(result.headline, headline);
      assert.equal(result.headlineUiMessage.fallback, result.headline);
      assert.equal(result.descriptionUiMessage.fallback, result.description);
      assert.equal(result.primaryAction.labelUiMessage.fallback, result.primaryAction.label);
      assert.equal(result.graduated, false, "a finished run alone is not a finished manuscript");
    });
  }
  await t.test("creation studio confirmation owns the book even before the bridge is linked", async t => {
    fixture(t, { novel, opening: { ...task, lane: "creation_studio", status: "succeeded",
      creationStudioConfirmation: { novel, productionTaskId: "run", status: "handed_off", updatedAt: task.updatedAt } },
      run: { id: "old", contractJson: JSON.stringify({ executionEpoch: 7 }), control: { status: "paused", cursorStepId: "chapter_batch" } } });
    const result = await firstNovel.getFirstNovelOnboardingProjection();
    assert.equal(result.primaryAction.route, "/lab/director/book");
    assert.equal(result.currentMilestone, "preparation");
    assert.doesNotMatch(result.headline, /暂停/);
  });
  await t.test("a reserved novel id does not complete a failed creation studio handoff", async t => {
    const reserved = { ...novel, updatedAt: new Date(200) };
    fixture(t, { novel: reserved, opening: { ...task, lane: "creation_studio", status: "waiting_approval",
      creationStudioConfirmation: { novel: reserved, productionTaskId: null, status: "failed", updatedAt: new Date(201) } } });
    const result = await firstNovel.getFirstNovelOnboardingProjection();
    assert.equal(result.novel, null);
    assert.equal(result.primaryAction.route, "/create?taskId=task");
    assert.match(result.headline, /确认失败/);
    assert.equal(result.refreshWhileRunning, false);
  });
});

test("short story waits at its own studio and reads its finished manuscript", async t => {
  const novel = { ...book, narrativeForm: "short_story" };
  await t.test("pending replan stays in the story", async t => {
    fixture(t, { novel, opening: { ...task, novelId: novel.id, novel, lane: "creation_studio", status: "waiting_approval",
      currentStage: "全篇审校", checkpointType: "replan_required", checkpointSummary: "需要确认结局方向" } });
    const result = await firstNovel.getFirstNovelOnboardingProjection();
    assert.equal(result.currentMilestone, "first_chapter");
    assert.equal(result.milestones.at(-1).title, "短篇成稿");
    assert.equal(result.milestones.at(-1).status, "attention");
    assert.equal(result.primaryAction.route, "/novels/book/story");
    assert.equal(result.graduated, false);
    assert.equal(result.refreshWhileRunning, false);
  });
  await t.test("finished story is readable with no configured model", async t => {
    fixture(t, { completed: { novel, chapter: null }, ready: false });
    const result = await firstNovel.getFirstNovelOnboardingProjection();
    assert.equal(result.graduated, true);
    assert.equal(result.firstReadableChapter, null);
    assert.equal(result.novel.narrativeForm, "short_story");
    assert.equal(result.primaryAction.label, "阅读短篇成稿");
    assert.equal(result.primaryAction.route, "/novels/book/story");
    assert.equal(result.primaryAction.labelUiMessage.key, "onboarding:guideReadShortStory");
    assert.deepEqual(result.descriptionUiMessage.params, {title: novel.title});
    assert.equal(result.milestones.at(-1).resultSummaryUiMessage.key, "onboarding:guideFullShortStoryReadable");
  });
});

test("read-only Demo requires no provider profile and filters unavailable enhancements", async t => {
  const saved = { deployment: process.env.AI_NOVEL_DEPLOYMENT, readonly: process.env.AI_NOVEL_DEMO_READ_ONLY };
  t.after(() => {
    if (saved.deployment === undefined) delete process.env.AI_NOVEL_DEPLOYMENT;
    else process.env.AI_NOVEL_DEPLOYMENT = saved.deployment;
    if (saved.readonly === undefined) delete process.env.AI_NOVEL_DEMO_READ_ONLY;
    else process.env.AI_NOVEL_DEMO_READ_ONLY = saved.readonly;
  });
  process.env.AI_NOVEL_DEPLOYMENT = "demo-sandbox";
  process.env.AI_NOVEL_DEMO_READ_ONLY = "true";
  const status = await quickSetup.getQuickSetupStatus();
  assert.equal(status.readyForCreation, false);
  assert.equal(status.selectedProvider, null);
  assert.equal(status.selectedModel, null);
  assert.deepEqual(status.providers, []);
  assert.equal(status.routeCoverage.missingTaskTypes.length, status.routeCoverage.total);
  fixture(t, { ready: false });
  const result = await firstNovel.getFirstNovelOnboardingProjection();
  assert.equal(result.currentMilestone, "environment");
  assert.deepEqual(result.optionalEnhancements.map(item => item.key), ["style"]);
  process.env.AI_NOVEL_DEPLOYMENT = "";
  assert.deepEqual((await firstNovel.getFirstNovelOnboardingProjection()).optionalEnhancements.map(item => item.key), ["knowledge","style","image"]);
});

test("saved work query requires an actual first chapter or a fully saved short story", async t => {
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE Novel(id TEXT, title TEXT, creationExperience TEXT, narrativeForm TEXT, updatedAt INTEGER);
    CREATE TABLE Chapter(id TEXT, title TEXT, novelId TEXT, "order" INTEGER, chapterStatus TEXT, generationState TEXT, content TEXT, updatedAt INTEGER);
    CREATE TABLE ShortStoryPlan(id TEXT, novelId TEXT, status TEXT);
    CREATE TABLE ShortStorySegment(id TEXT, planId TEXT, content TEXT, status TEXT);
    CREATE TABLE ManuscriptProject(id TEXT, novelId TEXT);
    CREATE TABLE ManuscriptUnit(projectId TEXT, chapterId TEXT, status TEXT, displayOrder INTEGER);
    INSERT INTO Novel VALUES ('long','长篇','simple','long_novel',10),('short','短篇','professional','short_story',20);
    INSERT INTO Chapter VALUES ('ch7','第七章','long',7,'completed','published','第七章的正文',20);
    INSERT INTO ShortStoryPlan VALUES ('plan','short','completed');
  `);
  const read = () => finishedWork.readFinishedWork({ $queryRaw: async query => db.prepare(query.sql).all(...query.values) });
  assert.equal(await read(), null, "chapter seven and a plan without segments are not readable first works");
  db.prepare("INSERT INTO Chapter VALUES ('ch1','第一章','long',1,'completed','approved',?,1)").run(" \r\n\t　");
  assert.equal(await read(), null, "blank chapter one cannot graduate the guide");
  db.exec("UPDATE Chapter SET content='首章正文' WHERE id='ch1'");
  const long = await read();
  assert.equal(long.novel.id, "long");
  assert.equal(long.chapter.id, "ch1");
  db.prepare("INSERT INTO ShortStorySegment VALUES ('s1','plan','第一节','completed'),('s2','plan',?,'completed')").run("　\t");
  assert.equal((await read()).novel.id, "long", "an empty section keeps the incomplete story out");
  db.exec("UPDATE ShortStorySegment SET content='第二节', status='generating' WHERE id='s2'");
  assert.equal((await read()).novel.id, "long");
  db.exec("UPDATE ShortStorySegment SET status='completed' WHERE id='s2'");
  const short = await read();
  assert.equal(short.novel.id, "short");
  assert.equal(short.chapter, null);
  db.exec("UPDATE ShortStoryPlan SET status='reviewing'");
  assert.equal((await read()).novel.id, "long");
});

test("quick setup synchronizes probed request protocol into provider secret cache immediately (P2-01)", async (t) => {
  const factory = require("../dist/llm/factory.js");
  const provider = "custom_quick_setup_p2_01";
  const settings = new Map();
  let storedProvider = null;

  t.mock.method(secretStore, "getProvider", async (id) => (id === provider ? storedProvider : null));
  t.mock.method(secretStore, "createProvider", async (id, input) => {
    storedProvider = {
      provider: id,
      displayName: input.displayName ?? null,
      key: input.key ?? null,
      model: input.model ?? null,
      baseURL: input.baseURL ?? null,
      authMode: "bearer",
      isActive: true,
      reasoningEnabled: true,
      reasoningEffort: null,
      concurrencyLimit: 0,
      requestIntervalMs: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    return storedProvider;
  });
  t.mock.method(secretStore, "updateProvider", async (id, input) => {
    storedProvider = { ...storedProvider, ...input, provider: id };
    return storedProvider;
  });
  t.mock.method(secretStore, "listProviders", async () => (storedProvider ? [storedProvider] : []));
  t.mock.method(llmConnectivityService, "testConnection", async ({ model }) => ({
    provider,
    model,
    ok: true,
    latency: 5,
    error: null,
    requestProtocol: "anthropic",
    plain: { ok: true, latency: 3, error: null, requestProtocol: "anthropic" },
    structured: {
      ok: true,
      latency: 5,
      error: null,
      requestProtocol: "anthropic",
      strategy: "prompt_json",
      reasoningForcedOff: false,
      fallbackAvailable: false,
      fallbackUsed: false,
      errorCategory: null,
      nativeJsonObject: false,
      nativeJsonSchema: false,
      profileFamily: "anthropic",
    },
  }));
  stubDatabaseMethod(t, prisma.appSetting, "findUnique", async ({ where }) => (
    settings.has(where.key) ? { key: where.key, value: settings.get(where.key) } : null
  ));
  stubDatabaseMethod(t, prisma.appSetting, "findMany", async () => []);
  stubDatabaseMethod(t, prisma.appSetting, "upsert", async ({ where, create, update }) => {
    const key = where?.key ?? create?.key;
    const value = update?.value ?? create?.value;
    settings.set(key, value);
    return { key, value };
  });
  stubDatabaseMethod(t, prisma.modelRouteConfig, "findUnique", async () => null);
  stubDatabaseMethod(t, prisma.modelRouteConfig, "upsert", async ({ create }) => create);
  stubDatabaseMethod(t, prisma, "$transaction", async (fn) => (
    typeof fn === "function"
      ? fn({ modelRouteConfig: prisma.modelRouteConfig, appSetting: prisma.appSetting })
      : Promise.all(fn)
  ));
  t.after(() => {
    factory.setProviderSecretCache(provider, null);
  });

  storedProvider = {
    provider,
    displayName: "Quick Anthropic",
    key: "sk-ant-test",
    model: "claude-sonnet-4-5",
    baseURL: "https://relay.invalid",
    authMode: "bearer",
    isActive: true,
    reasoningEnabled: true,
    reasoningEffort: null,
    concurrencyLimit: 0,
    requestIntervalMs: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  await quickSetup.completeQuickSetup({
    providerKind: "custom",
    provider,
    customProviderName: "Quick Anthropic",
    apiKey: "sk-ant-test",
    model: "claude-sonnet-4-5",
    baseURL: "https://relay.invalid",
  });

  const resolved = await factory.resolveLLMClientOptions(provider, { model: "claude-sonnet-4-5" });
  assert.equal(resolved.requestProtocol, "anthropic");
});
