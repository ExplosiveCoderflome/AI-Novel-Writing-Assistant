require("./fixtures/compatibilitySettings.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { once } = require("node:events");
const { prisma } = require("../dist/db/prisma");
const auth = require("../dist/middleware/auth");
const { errorHandler } = require("../dist/middleware/errorHandler");
const { MODEL_ROUTE_TASK_TYPES, listEffectiveModelRoutes } = require("../dist/llm/modelRouter");
const { checkModelRouteCompatibility } = require("../dist/llm/modelCapabilities");
const {
  resolveAssistantVisionCapability,
} = require("../dist/modules/assistantSessions/visionCapability");
const { assistantSessionsRouter } = require("../dist/modules/assistantSessions/router");
const { secretStore } = require("../dist/services/settings/secretStore");
const llmSelectionService = require("../dist/services/settings/LLMSelectionSettingsService");
const llmRouter = require("../dist/routes/llm").default;
const outlineRoutes = require("../dist/modules/planning/outline/http/outlineRoutes").default;
const { OutlineWorkbenchConversation } = require("../dist/modules/planning/outline/conversation/OutlineWorkbenchConversation");

test.mock.method(auth, "authMiddleware", (_req, _res, next) => next());

async function startTestApp(mount) {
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

test("Batch 2C: GET /llm/model-routes returns effectiveRoutes with default source, accurate temperatures, null maxTokens, and missingConfigReasons", async (t) => {
  const origFindManyRoutes = prisma.modelRouteConfig.findMany;
  const origFindManyKeys = prisma.aPIKey.findMany;
  const origDeepseekKey = process.env.DEEPSEEK_API_KEY;
  delete process.env.DEEPSEEK_API_KEY;

  t.after(() => {
    prisma.modelRouteConfig.findMany = origFindManyRoutes;
    prisma.aPIKey.findMany = origFindManyKeys;
    if (origDeepseekKey === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = origDeepseekKey;
  });

  const savedRows = [];
  let keyRows = [];
  prisma.modelRouteConfig.findMany = async () => savedRows;
  prisma.aPIKey.findMany = async () => keyRows;

  const { baseUrl, close } = await startTestApp((app) => app.use("/llm", llmRouter));
  t.after(close);

  // 1. Clean DB with no API key -> all default routes, missing_api_key reported, maxTokens null (never 3200)
  const res1 = await fetch(`${baseUrl}/llm/model-routes`);
  assert.equal(res1.status, 200);
  const body1 = await res1.json();
  assert.equal(body1.data.routes.length, 0);
  assert.equal(body1.data.effectiveRoutes.length, MODEL_ROUTE_TASK_TYPES.length);

  const byTask1 = new Map(body1.data.effectiveRoutes.map((item) => [item.taskType, item]));
  assert.equal(byTask1.get("planner").source, "default");
  assert.equal(byTask1.get("planner").temperature, 0.3);
  assert.equal(byTask1.get("planner").maxTokens, null);
  assert.equal(byTask1.get("planner").available, false);
  assert.deepEqual(byTask1.get("planner").missingConfigReasons, ["missing_api_key"]);
  assert.equal(byTask1.get("writer").source, "default");
  assert.equal(byTask1.get("writer").temperature, 0.8);
  assert.equal(byTask1.get("writer").maxTokens, null);
  assert.equal(byTask1.get("review").temperature, 0.2);
  assert.equal(byTask1.get("critical_review").temperature, 0.1);
  assert.ok(body1.data.effectiveRoutes.every((item) => item.maxTokens !== 3200));

  // 2. With provider key configured -> default routes become available: true
  keyRows = [{ provider: "deepseek", key: "sk-test", model: "deepseek-flash", baseURL: null, isActive: true }];
  const res2 = await fetch(`${baseUrl}/llm/model-routes`);
  const body2 = await res2.json();
  assert.ok(body2.data.effectiveRoutes.every((item) => item.available === true && item.missingConfigReasons.length === 0));

  // 3. After saving one override -> that task is source: "saved", others remain source: "default"
  const origUpsert = prisma.modelRouteConfig.upsert;
  const origTx = prisma.$transaction;
  t.after(() => {
    prisma.modelRouteConfig.upsert = origUpsert;
    prisma.$transaction = origTx;
  });
  prisma.modelRouteConfig.upsert = async ({ create }) => {
    const row = {
      taskType: create.taskType,
      provider: create.provider,
      model: create.model,
      temperature: create.temperature,
      maxTokens: create.maxTokens,
      requestProtocol: create.requestProtocol,
      structuredResponseFormat: create.structuredResponseFormat,
    };
    savedRows.push(row);
    return row;
  };
  prisma.$transaction = async (cb) => cb({ modelRouteConfig: prisma.modelRouteConfig, appSetting: prisma.appSetting });

  const saveRes = await fetch(`${baseUrl}/llm/model-routes`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      taskType: "planner",
      provider: "deepseek",
      model: "deepseek-pro",
      temperature: 0.45,
      requestProtocol: "auto",
      structuredResponseFormat: "auto",
    }),
  });
  assert.equal(saveRes.status, 200);

  const res3 = await fetch(`${baseUrl}/llm/model-routes`);
  const body3 = await res3.json();
  const byTask3 = new Map(body3.data.effectiveRoutes.map((item) => [item.taskType, item]));
  assert.equal(byTask3.get("planner").source, "saved");
  assert.equal(byTask3.get("planner").model, "deepseek-pro");
  assert.equal(byTask3.get("planner").temperature, 0.45);
  assert.equal(byTask3.get("writer").source, "default");
  assert.equal(byTask3.get("writer").temperature, 0.8);

  // 4. Custom provider with missing baseURL & empty model reports missing_model and missing_base_url
  savedRows.push({
    taskType: "repair",
    provider: "custom_empty",
    model: "",
    temperature: 0.4,
    maxTokens: null,
    requestProtocol: "auto",
    structuredResponseFormat: "auto",
  });
  const effective4 = await listEffectiveModelRoutes();
  const repair = effective4.find((item) => item.taskType === "repair");
  assert.equal(repair.available, false);
  assert.ok(repair.missingConfigReasons.includes("missing_model"));
  assert.ok(repair.missingConfigReasons.includes("missing_base_url"));
});

test("Batch 2C: checkModelRouteCompatibility and POST /llm/model-routes/preflight return structured bilingual uiMessages", async (t) => {
  // Pure unit checks for all issue & warning branches
  const strictFail = checkModelRouteCompatibility({
    provider: "deepseek",
    model: "deepseek-flash",
    requirements: { strictJsonSchema: true, minContextWindow: 200_000, minOutputTokens: 16_000 },
  });
  assert.equal(strictFail.compatible, false);
  assert.deepEqual(
    strictFail.blockingIssueUiMessages.map((item) => item.key),
    [
      "settingsPages:modelManagement.routePreflight.issues.strictJsonSchemaUnsupported",
      "settingsPages:modelManagement.routePreflight.issues.contextWindowInsufficient",
    ],
  );
  assert.equal(strictFail.blockingIssueUiMessages[0].params.target, "deepseek/deepseek-flash");
  assert.equal(strictFail.blockingIssueUiMessages[1].params.limit, 128_000);
  assert.equal(strictFail.blockingIssueUiMessages[1].params.required, 200_000);
  assert.equal(
    strictFail.warningUiMessages[0].key,
    "settingsPages:modelManagement.routePreflight.warnings.maxOutputTokensBelowRecommended",
  );
  assert.equal(strictFail.warningUiMessages[0].params.limit, 8_192);
  assert.equal(strictFail.warningUiMessages[0].params.recommended, 16_000);
  assert.equal(strictFail.blockingIssues.length, strictFail.blockingIssueUiMessages.length);
  assert.equal(strictFail.warnings.length, strictFail.warningUiMessages.length);

  const unknownRelay = checkModelRouteCompatibility({
    provider: "deepseek",
    model: "deepseek-flash",
    baseURL: "https://relay.example.invalid/v1",
    requirements: { strictJsonSchema: true, streaming: true, toolCalling: true, minContextWindow: 100_000, minOutputTokens: 8_000 },
  });
  assert.equal(unknownRelay.compatible, true);
  assert.deepEqual(
    unknownRelay.warningUiMessages.map((item) => item.key),
    [
      "settingsPages:modelManagement.routePreflight.warnings.strictJsonSchemaUnknown",
      "settingsPages:modelManagement.routePreflight.warnings.streamingUnknown",
      "settingsPages:modelManagement.routePreflight.warnings.toolCallingUnknown",
      "settingsPages:modelManagement.routePreflight.warnings.contextWindowUnknown",
      "settingsPages:modelManagement.routePreflight.warnings.maxOutputTokensUnknown",
    ],
  );

  // HTTP endpoint check
  const origFindUniqueKey = prisma.aPIKey.findUnique;
  t.after(() => { prisma.aPIKey.findUnique = origFindUniqueKey; });
  prisma.aPIKey.findUnique = async () => ({ baseURL: "https://relay.example.invalid/v1", authMode: "bearer" });

  const { baseUrl, close } = await startTestApp((app) => app.use("/llm", llmRouter));
  t.after(close);

  const res = await fetch(`${baseUrl}/llm/model-routes/preflight`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      taskType: "planner",
      provider: "deepseek",
      model: "deepseek-flash",
      structuredResponseFormat: "json_schema",
    }),
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.data.compatibility.compatible, true);
  assert.equal(
    body.data.compatibility.warningUiMessages[0].key,
    "settingsPages:modelManagement.routePreflight.warnings.strictJsonSchemaUnknown",
  );
  assert.equal(body.data.effectiveSummary.requestProtocol, "openai_compatible");
  assert.equal(body.data.effectiveSummary.authMode, "bearer");
});

test("Batch 2C: vision capability returns structured reasonUiMessage across all states and honors explicit provider/model", async (t) => {
  t.mock.method(secretStore, "getProvider", async (provider) => {
    if (provider === "siliconflow") {
      return { baseURL: "https://relay.example.invalid/v1" };
    }
    if (provider === "deepseek") {
      return { baseURL: "https://api.deepseek.com/v1" };
    }
    if (provider === "openai") {
      return { baseURL: "https://api.openai.com/v1" };
    }
    if (provider === "custom_nomodel") {
      return { baseURL: "https://custom.invalid/v1", model: "" };
    }
    return null;
  });
  t.mock.method(llmSelectionService, "getLLMSelectionSettings", async () => ({
    provider: "deepseek",
    model: "deepseek-flash",
    temperature: 0.7,
  }));

  const supported = await resolveAssistantVisionCapability({
    assistantKind: "outline_workbench",
    provider: "openai",
    model: "gpt-5",
  });
  assert.equal(supported.state, "supported");
  assert.equal(supported.reasonUiMessage.key, "agentConversation:visionReasonSupported");
  assert.equal(supported.reasonUiMessage.params.model, "openai/gpt-5");

  const unsupported = await resolveAssistantVisionCapability({
    assistantKind: "book_opening",
    provider: "deepseek",
    model: "deepseek-flash",
  });
  assert.equal(unsupported.state, "unsupported");
  assert.equal(unsupported.reasonUiMessage.key, "agentConversation:visionReasonUnsupported");
  assert.equal(unsupported.reasonUiMessage.params.model, "deepseek/deepseek-flash");

  const unknown = await resolveAssistantVisionCapability({
    assistantKind: "book_edit",
    provider: "siliconflow",
    model: "deepseek-ai/DeepSeek-V3",
  });
  assert.equal(unknown.state, "unknown");
  assert.equal(unknown.reasonUiMessage.key, "agentConversation:visionReasonUnknown");
  assert.match(unknown.reason, /静默忽略/);

  // Partial explicit provider without model must NOT mix with unrelated selection model
  const partialUnconfigured = await resolveAssistantVisionCapability({
    assistantKind: "book_opening",
    provider: "custom_nomodel",
  });
  assert.equal(partialUnconfigured.state, "unknown");
  assert.equal(partialUnconfigured.model, null);
  assert.equal(partialUnconfigured.reasonUiMessage.key, "agentConversation:visionReasonModelUnconfigured");

  // HTTP endpoint forwards explicit provider & model query parameters
  const { baseUrl, close } = await startTestApp((app) => app.use("/assistant-sessions", assistantSessionsRouter()));
  t.after(close);

  const res = await fetch(
    `${baseUrl}/assistant-sessions/vision-capability?assistantKind=outline_workbench&provider=openai&model=gpt-5`,
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.data.state, "supported");
  assert.equal(body.data.provider, "openai");
  assert.equal(body.data.model, "gpt-5");
  assert.equal(body.data.reasonUiMessage.key, "agentConversation:visionReasonSupported");
});

test("Batch 2C: outline conversation route accepts optional provider/model without breaking existing callers", async (t) => {
  const captured = [];
  t.mock.method(OutlineWorkbenchConversation.prototype, "send", async (_projectId, input) => {
    captured.push({ provider: input.provider, model: input.model, requestText: input.requestText });
    return { turnId: input.requestId };
  });

  const { baseUrl, close } = await startTestApp((app) => app.use("/outlines", outlineRoutes));
  t.after(close);

  const withModel = await fetch(`${baseUrl}/outlines/p1/conversation/turns`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      requestId: "r1",
      requestText: "测试模型透传",
      baseVersion: 1,
      provider: "openai",
      model: "gpt-5",
    }),
  });
  assert.equal(withModel.status, 200);

  const withoutModel = await fetch(`${baseUrl}/outlines/p1/conversation/turns`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      requestId: "r2",
      requestText: "无显式模型",
      baseVersion: 1,
    }),
  });
  assert.equal(withoutModel.status, 200);

  assert.deepEqual(captured, [
    { provider: "openai", model: "gpt-5", requestText: "测试模型透传" },
    { provider: undefined, model: undefined, requestText: "无显式模型" },
  ]);
});

test("Batch 2C R2: inactive provider keys are treated as unavailable for default routes", async (t) => {
  const origFindManyRoutes = prisma.modelRouteConfig.findMany;
  const origFindManyKeys = prisma.aPIKey.findMany;
  const origDeepseekKey = process.env.DEEPSEEK_API_KEY;
  delete process.env.DEEPSEEK_API_KEY;
  t.after(() => {
    prisma.modelRouteConfig.findMany = origFindManyRoutes;
    prisma.aPIKey.findMany = origFindManyKeys;
    if (origDeepseekKey === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = origDeepseekKey;
  });

  prisma.modelRouteConfig.findMany = async () => [];
  prisma.aPIKey.findMany = async () => ([
    { provider: "deepseek", key: "sk-inactive", model: "deepseek-flash", baseURL: null, isActive: false },
  ]);

  const effective = await listEffectiveModelRoutes();
  assert.ok(effective.every((item) => item.available === false));
  assert.ok(effective.every((item) => item.missingConfigReasons.includes("missing_api_key")));
});

test("Batch 2C R2: omitting temperature on save uses task DEFAULT_ROUTES temperature", async (t) => {
  const savedRows = [];
  const origFindManyRoutes = prisma.modelRouteConfig.findMany;
  const origFindManyKeys = prisma.aPIKey.findMany;
  const origUpsert = prisma.modelRouteConfig.upsert;
  const origTx = prisma.$transaction;
  const origDeepseekKey = process.env.DEEPSEEK_API_KEY;
  process.env.DEEPSEEK_API_KEY = "sk-env";
  t.after(() => {
    prisma.modelRouteConfig.findMany = origFindManyRoutes;
    prisma.aPIKey.findMany = origFindManyKeys;
    prisma.modelRouteConfig.upsert = origUpsert;
    prisma.$transaction = origTx;
    if (origDeepseekKey === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = origDeepseekKey;
  });

  prisma.modelRouteConfig.findMany = async () => savedRows;
  prisma.aPIKey.findMany = async () => ([
    { provider: "deepseek", key: "sk-test", model: "deepseek-flash", baseURL: null, isActive: true },
  ]);
  prisma.modelRouteConfig.upsert = async ({ create }) => {
    savedRows.push(create);
    return create;
  };
  prisma.$transaction = async (cb) => cb({ modelRouteConfig: prisma.modelRouteConfig, appSetting: prisma.appSetting });

  const { baseUrl, close } = await startTestApp((app) => app.use("/llm", llmRouter));
  t.after(close);

  const saveRes = await fetch(`${baseUrl}/llm/model-routes`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      taskType: "planner",
      provider: "deepseek",
      model: "deepseek-flash",
      requestProtocol: "auto",
      structuredResponseFormat: "auto",
    }),
  });
  assert.equal(saveRes.status, 200);
  assert.equal(savedRows[0].temperature, 0.3);
});

test("Batch 2C R2: localReview keeps provider/model out of promptInput while forwarding them as options", async () => {
  const source = require("node:fs").readFileSync(
    require("node:path").join(__dirname, "../src/modules/planning/outline/conversation/localReview.ts"),
    "utf8",
  );
  assert.match(source, /const\s*\{\s*provider,\s*model,/);
  assert.match(source, /const sharedPromptInput = \{/);
  assert.match(source, /options:\s*\{\s*itemKey,\s*stage:\s*"outline_(?:volume|chapter)_review",\s*entrypoint:\s*"outline_workbench",\s*taskId:\s*turnId,\s*\.\.\.modelOptions\s*\}/);
  assert.match(source, /const modelOptions = \{[\s\S]*provider:[\s\S]*model[\s\S]*\};/);
  assert.doesNotMatch(source, /promptInput:[^\n]*(?:provider|model)/);
  assert.doesNotMatch(source, /promptInput:\s*\{[^}]*\.\.\.input/);
  assert.doesNotMatch(source, /sharedPromptInput[\s\S]{0,120}provider/);
});

test("Batch 2C R2: volume/chapter and character-impact conversation turns forward provider/model", async (t) => {
  const workbenchCaptured = [];
  const impactCaptured = [];
  const { CharacterImpactConversation } = require("../dist/modules/planning/outline/characterImpact/CharacterImpactConversation");

  t.mock.method(OutlineWorkbenchConversation.prototype, "send", async (_projectId, input) => {
    workbenchCaptured.push({
      provider: input.provider,
      model: input.model,
      target: input.target,
      requestText: input.requestText,
    });
    return { turnId: input.requestId };
  });
  t.mock.method(CharacterImpactConversation.prototype, "send", async (_projectId, input) => {
    impactCaptured.push({
      provider: input.provider,
      model: input.model,
      characterId: input.characterId,
      requestText: input.requestText,
    });
    return { turnId: input.requestId };
  });

  const { baseUrl, close } = await startTestApp((app) => app.use("/outlines", outlineRoutes));
  t.after(close);

  const volumeRes = await fetch(`${baseUrl}/outlines/p1/volumes/v1/conversation/turns`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      requestId: "vol-1",
      requestText: "评审本卷",
      baseVersion: 1,
      provider: "openai",
      model: "gpt-5",
    }),
  });
  assert.equal(volumeRes.status, 200);

  const chapterRes = await fetch(`${baseUrl}/outlines/p1/chapters/c1/conversation/turns`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      requestId: "ch-1",
      requestText: "评审本章",
      baseVersion: 1,
      provider: "openai",
      model: "gpt-5",
    }),
  });
  assert.equal(chapterRes.status, 200);

  const impactRes = await fetch(`${baseUrl}/outlines/p1/character-impact/conversation/turns`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      requestId: "ci-1",
      characterId: "char-1",
      requestText: "人物联动",
      baseVersion: 1,
      provider: "openai",
      model: "gpt-5",
    }),
  });
  assert.equal(impactRes.status, 200);

  assert.deepEqual(workbenchCaptured, [
    {
      provider: "openai",
      model: "gpt-5",
      target: { kind: "volume", id: "v1" },
      requestText: "评审本卷",
    },
    {
      provider: "openai",
      model: "gpt-5",
      target: { kind: "chapter", id: "c1" },
      requestText: "评审本章",
    },
  ]);
  assert.deepEqual(impactCaptured, [
    {
      provider: "openai",
      model: "gpt-5",
      characterId: "char-1",
      requestText: "人物联动",
    },
  ]);
});

test("Batch 2C R2: OutlineWorkbenchConversation passes provider/model into history compression", async () => {
  const source = require("node:fs").readFileSync(
    require("node:path").join(__dirname, "../src/modules/planning/outline/conversation/OutlineWorkbenchConversation.ts"),
    "utf8",
  );
  assert.match(
    source,
    /prepareConversationHistoryWindow\(\{[\s\S]*?\.\.\.\(input\.provider \? \{ provider: input\.provider as LLMProvider \} : \{\}\)[\s\S]*?\.\.\.\(input\.model \? \{ model: input\.model \} : \{\}\)/,
  );
});
