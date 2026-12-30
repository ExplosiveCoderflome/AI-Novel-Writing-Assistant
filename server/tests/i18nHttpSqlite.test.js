const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const {initializeTemporarySqliteDatabase} = require("./testInfrastructure/tempSqliteDatabase.cjs");

async function listen(t, server) {
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });
  return `http://127.0.0.1:${server.address().port}`;
}

test("isolated HTTP producers preserve author data, recovery state and public diagnostics", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "i18n-http-sqlite-"));
  const envFile = path.join(root, "fixture.env");
  fs.writeFileSync(envFile, "");
  const upstream = {status: 200, body: "{}", calls: 0};
  const providerUrl = await listen(t, http.createServer((req, res) => {
    upstream.calls++;
    res.writeHead(req.headers.authorization === "Bearer fixture-provider-key" ? upstream.status : 401,
      {"Content-Type": "application/json"});
    res.end(upstream.body);
  }));
  const fixture = {
    NODE_ENV: "test", AI_NOVEL_RUNTIME: "desktop", AI_NOVEL_DATABASE_MODE: "sqlite", AI_NOVEL_APP_DATA_DIR: root,
    DOTENV_CONFIG_PATH: envFile, AI_NOVEL_ACCESS_TOKEN: "fixture-access-key", AI_NOVEL_LOG_CLEANUP_ENABLED: "false",
    DIRECTOR_NEXT_ENABLED: "true",
    DEEPSEEK_BASE_URL: providerUrl, SILICONFLOW_BASE_URL: providerUrl, KIMI_BASE_URL: providerUrl,
    DEEPSEEK_API_KEY: "fixture-provider-key", SILICONFLOW_API_KEY: "fixture-provider-key", KIMI_API_KEY: "fixture-provider-key",
    DATABASE_URL: initializeTemporarySqliteDatabase(root, "fixture.sqlite", { autoCleanup: true }),
  };
  const prior = Object.fromEntries(Object.keys(fixture).map(key => [key, process.env[key]]));
  Object.assign(process.env, fixture);
  t.after(() => {
    for (const [key, value] of Object.entries(prior)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
  const {prisma} = require("../dist/db/prisma");
  t.after(() => prisma.$disconnect());
  const {createApp} = require("../dist/app");
  const base = await listen(t, http.createServer(createApp()));
  t.diagnostic(`Local HTTP fixture: ${root}`);
  const request = async (route, {lang = "en", method = "GET", json} = {}) => {
    const response = await fetch(base + route, {
      method, headers: {Authorization: "Bearer fixture-access-key", "Accept-Language": lang, "Content-Type": "application/json"},
      ...(json ? {body: JSON.stringify(json)} : {}),
    });
    return {response, body: await response.json()};
  };

  await t.test("authentication and field validation expose descriptors without echoing credentials or rejected values", async () => {
    const unauthorized = await fetch(base + "/api/access/session", {headers: {Authorization: "Bearer wrong-fixture-key"}});
    assert.equal(unauthorized.status, 401);
    const denied = await unauthorized.json();
    assert.equal(denied.code, "ACCESS_TOKEN_REQUIRED");
    assert.equal(denied.uiMessage.key, "errors:tokenRequired");
    assert.doesNotMatch(JSON.stringify(denied), /wrong-fixture-key|fixture-access-key/);
    const secret = "private-rejected-name";
    for (const lang of ["en", "zh-CN"]) {
      const {response, body} = await request("/api/director-next/novels/fixture/characters/fictional/profile", {
        lang, method: "PATCH", json: {changes: [{field: "name", before: "原名", after: secret + "\n另一行"}]},
      });
      assert.equal(response.status, 400);
      assert.equal(response.headers.get("x-request-id"), body.requestId);
      assert.equal(body.uiMessage.key, "errors:validationFailed");
      assert.equal(body.uiDetails[0].key, "validation:characterProfile.name");
      assert.deepEqual(body.uiDetails[0].fieldPath, ["changes", 0, "after"]);
      assert.ok(!JSON.stringify(body).includes(secret));
    }
    assert.equal(await prisma.character.count(), 0);
  });

  await t.test("setup reasons follow the actual model routes and the first-novel headline follows readiness", async () => {
    const {SUPPORTED_PROVIDERS} = require("../dist/llm/providers");
    const {MODEL_ROUTE_TASK_TYPES} = require("../dist/llm/modelRouter");
    await prisma.$transaction(SUPPORTED_PROVIDERS.map(provider => prisma.aPIKey.upsert({
      where: {provider}, create: {provider, isActive: false}, update: {isActive: false},
    })));
    const quick = async () => (await request("/api/settings/quick-setup/status")).body.data;
    const journey = async () => (await request("/api/onboarding/first-novel")).body.data;
    const blocked = await quick();
    assert.equal(blocked.readyForCreation, false);
    assert.deepEqual(blocked.blockingReasonUiMessages.map(reason => reason.key), [
      "onboarding:completion.missingDefaultModel", "onboarding:completion.unroutedTasks",
    ]);
    assert.deepEqual(blocked.blockingReasonUiMessages.map(reason => reason.fallback), blocked.blockingReasons);
    assert.equal(blocked.blockingReasonUiMessages[1].params.count, blocked.routeCoverage.missingTaskTypes.length);
    const setup = await journey();
    assert.equal(setup.headlineUiMessage.key, "onboarding:guideConnectModel");
    assert.equal(setup.headline, setup.headlineUiMessage.fallback);
    assert.equal(setup.primaryAction.kind, "open_quick_setup");

    await prisma.aPIKey.update({where: {provider: "ollama"}, data: {isActive: true, model: "fixture-local-model"}});
    await prisma.$transaction(MODEL_ROUTE_TASK_TYPES.map(taskType => prisma.modelRouteConfig.upsert({
      where: {taskType}, create: {taskType, provider: "ollama", model: "fixture-local-model"},
      update: {provider: "ollama", model: "fixture-local-model"},
    })));
    const ready = await quick();
    assert.equal(ready.readyForCreation, true);
    assert.deepEqual(ready.blockingReasons, []);
    assert.deepEqual(ready.blockingReasonUiMessages, []);
    const idea = await journey();
    assert.equal(idea.headlineUiMessage.key, "onboarding:guideStartIdea");
    assert.equal(idea.headline, idea.headlineUiMessage.fallback);
    assert.equal(idea.primaryAction.route, "/novels/auto-director");
    assert.equal(upstream.calls, 0);
  });

  await t.test("reading a persisted director pause through the task list and book projection keeps its source and checkpoint", async () => {
    const novel = await prisma.novel.create({data: {title: "作者自定的书名", directorVersion: "v1"}});
    const task = await prisma.novelWorkflowTask.create({data: {
      novelId: novel.id, lane: "auto_director", directorVersion: "v1", status: "queued", title: "作者自定任务",
      progress: 0.375, currentStage: "chapter_execution", currentItemKey: "chapter_execution",
      currentItemLabel: "模型生成的章节名", checkpointType: "chapter_batch_ready", checkpointSummary: "作者保留的检查记录",
      pendingManualRecovery: true, resumeTargetJson: JSON.stringify({route: "/lab/director/:novelId", novelId: novel.id}),
    }});
    const source = "/lab/director/" + novel.id;
    for (const lang of ["en", "zh-CN"]) {
      const records = await request("/api/tasks?kind=novel_workflow", {lang});
      assert.equal(records.response.status, 200);
      const row = records.body.data.items.find(item => item.id === task.id);
      assert.equal(row.pendingManualRecovery, true);
      assert.equal(row.title, task.title);
      assert.equal(row.checkpointSummary, task.checkpointSummary);
      assert.equal(row.currentItemLabel, task.currentItemLabel);
      assert.equal(row.sourceRoute, source);
      assert.equal(row.uiMessages.recoveryHint.key, "taskMetadata:workflow.reason.manual");
      const book = await request("/api/novels/director/book-automation/" + novel.id, {lang});
      assert.equal(book.response.status, 200);
      const projected = book.body.data.projection;
      assert.equal(projected.latestTask.id, task.id);
      assert.equal(projected.latestTask.progress, task.progress);
      assert.equal(projected.latestTask.pendingManualRecovery, true);
      assert.equal(projected.requiresUserAction, true);
      assert.ok(projected.dashboardView.uiMessages.statusLabel.key.startsWith("directorMetadata:"));
    }
    assert.deepEqual(await prisma.novelWorkflowTask.findUnique({where: {id: task.id}}), task);
    assert.equal(await prisma.directorRunCommand.count(), 0);
  });

  await t.test("the balance route distinguishes a known diagnostic from identical upstream text and keeps zero balances", async () => {
    const balance = provider => request("/api/settings/api-keys/" + provider + "/refresh-balance", {method: "POST"});
    const before = upstream.calls;
    for (const [id, provider, payload] of [
      ["deepseek", "DeepSeek", {balance_infos: [{}]}], ["siliconflow", "SiliconFlow", null], ["kimi", "Kimi", {data: {}}],
    ]) {
      upstream.body = JSON.stringify(payload);
      const {response, body} = await balance(id);
      assert.equal(response.status, 200);
      assert.equal(body.data.status, "error");
      assert.equal(body.data.availableBalance, null);
      assert.deepEqual(body.data.errorUiMessage, {key: "settingsPages:modelManagement.balanceDataMissing", params: {provider}});
      assert.equal(body.data.error, provider + " 未返回可用余额信息。");
      assert.ok(!JSON.stringify(body).includes("fixture-provider-key"));
    }
    upstream.status = 429;
    upstream.body = " ";
    const limited = await balance("deepseek");
    assert.deepEqual(limited.body.data.errorUiMessage, {key: "settingsPages:modelManagement.balanceHttpError", params: {status: 429}});
    upstream.body = "DeepSeek 未返回可用余额信息。";
    const opaque = await balance("deepseek");
    assert.equal(opaque.body.data.error, upstream.body);
    assert.equal(opaque.body.data.errorUiMessage, undefined);
    upstream.body = "The supplied fixture-provider-key cannot read balances. Provider detail ABC.";
    const echoed = await balance("deepseek");
    assert.ok(!JSON.stringify(echoed.body).includes("fixture-provider-key"));
    assert.equal(echoed.body.data.error, "The supplied [redacted] cannot read balances. Provider detail ABC.");
    assert.equal(echoed.body.data.errorUiMessage, undefined);
    upstream.status = 200;
    upstream.body = JSON.stringify({balance_infos: [{currency: "CNY", total_balance: "0"}]});
    const available = await balance("deepseek");
    assert.equal(available.body.data.status, "available");
    assert.equal(available.body.data.availableBalance, 0);
    assert.equal(available.body.data.currency, "CNY");
    assert.equal(available.body.data.error, null);
    assert.deepEqual(available.body.data.uiMessage, {key: "settingsPages:modelManagement.providerBalanceRefreshed", params: {provider: "DeepSeek"}});
    assert.equal(upstream.calls - before, 7);
  });
});
