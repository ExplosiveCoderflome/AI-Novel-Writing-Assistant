const {test} = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const os = require("node:os");

// Exercise the deployment boundaries without a database connection or a provider.
const dbModule = require.resolve("../dist/db/prisma");
const activeChecks = [];
const db = {
  ...Object.fromEntries(["directorNextRunControl","directorRunCommand","novelWorkflowTask","generationJob",
    "novelSideEffectJob","shortStoryRevisionJob"].map(name => [name, {async findFirst(input) {activeChecks.push([name, input]); return null;}}])),
  appSetting: {async findMany() {return [];}, async findUnique() {return null;}},
};
require.cache[dbModule] = {id: dbModule, filename: dbModule, loaded: true, exports: {prisma: db}};
const config = require("../dist/platform/deployment/demo/config");
const {demoRequestPolicy} = require("../dist/platform/deployment/demo/http");
const {trackDemoModelRequest, isDemoSandboxBusy} = require("../dist/platform/deployment/demo/activity");
const {resolveModel} = require("../dist/llm/modelRouter");
const paths = require("../dist/runtime/appPaths");
const root = path.join(os.tmpdir(), "ai-novel-demo-fixture");
const env = {AI_NOVEL_DEPLOYMENT: "demo-sandbox", AI_NOVEL_DEMO_SANDBOX_DIR: root,
  DATABASE_URL: "file:" + path.join(root, "visitor.db"), AI_NOVEL_ACCESS_TOKEN: "fixture-only",
  OPENAI_API_KEY: "local-proxy-only", OPENAI_BASE_URL: "http://127.0.0.1:4321/internal/model/v1",
  AI_NOVEL_DEMO_MODEL: "fixture-model", AI_NOVEL_DEMO_CONTEXT_WINDOW: "65536",
  AI_NOVEL_DEMO_PROFILE_BASE_URL: "https://fixture.example/v1"};

function applyEnv(t) {
  const before = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  t.after(() => {for (const [key, value] of Object.entries(before)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }});
}
function request(method, path, body = {}, query = {}) {
  let code = 200, data, forwarded = false;
  const response = {status(value){code = value; return this;}, json(value){data=value;}};
  demoRequestPolicy({method, path, body, query}, response, () => {forwarded=true;});
  return {code, data, forwarded};
}

test("demo bootstrap confines SQLite, generated files, logs and the model endpoint", t => {
  applyEnv(t);
  config.validateDemoEnvironment();
  assert.equal(paths.resolveGeneratedImagesRoot(), path.join(root, "storage", "generated-images"));
  assert.equal(paths.resolveLogsRoot(), path.join(root, "logs"));
  assert.equal(config.runtimeCapabilities().features.rag, false);
  process.env.DATABASE_URL = "file:" + path.join(root, "..", "unrelated.db");
  assert.throws(config.demoDatabaseUrl);
  process.env.AI_NOVEL_DEMO_PROFILE_BASE_URL = "https://example.invalid/v1?token=not-allowed";
  assert.throws(config.demoPublicModelProfile);
  process.env.OPENAI_BASE_URL = "https://other.invalid/v1";
  assert.throws(config.demoModelConnection);
  process.env.AI_NOVEL_DEPLOYMENT = "normal";
  assert.equal(config.runtimeCapabilities().demo, false);
});
test("demo exposes the writing flow and sanitized model selection", async t => {
  applyEnv(t);
  for (const [method, path] of [["POST","/novels"], ["POST","/creation-studio/confirm"], ["PUT","/novels/book/chapters/c"],
    ["POST","/director-next/commands"], ["GET","/tasks"], ["POST","/novels/book/export"],
    ["GET","/style-profiles"], ["GET","/style-templates"], ["GET","/anti-ai-rules"], ["GET","/anti-ai-rules/effective"],
    ["POST","/style-extractions/from-text"], ["POST","/style-extraction-tasks/from-text"],
    ["POST","/style-detection/check"], ["POST","/style-detection/rewrite"]]) {
    assert.equal(request(method, path, {text:"https://example.invalid is part of my story"}).forwarded, true);
  }
  const item = request("GET", "/settings/api-keys").data.data[0];
  assert.equal(item.currentBaseURL, env.AI_NOVEL_DEMO_PROFILE_BASE_URL);
  assert.equal(item.contextWindow, 65536);
  assert.equal(config.demoModelConnection().baseURL, env.OPENAI_BASE_URL);
  assert.equal(JSON.stringify(item).includes(env.OPENAI_BASE_URL), false);
  assert.deepEqual(item.models, ["fixture-model"]);
  assert.equal(JSON.stringify(item).includes(env.OPENAI_API_KEY), false);
  const route = await resolveModel("writer", {provider: "deepseek", model: "another-model"});
  assert.equal(route.provider, "openai");
  assert.equal(route.model, "fixture-model");
});
test("demo rejects private administration, external services and request-supplied transport", t => {
  applyEnv(t);
  for (const [method, path] of [["POST","/rag/connection-tests/qdrant"],["GET","/settings/api-keys/balances"],
    ["PUT","/settings/llm-selection"], ["POST","/settings/quick-setup/complete"], ["POST","/llm/test"],
    ["GET","/images"], ["POST","/auto-director/channel-callbacks/wecom"], ["POST","/tasks/recovery-candidates/resume-all"],
    ["PUT","/assistant-sessions/retention-policy"], ["POST","/assistant-sessions/cleanup"],
    ["GET","/assistant-sessions/cleanup"], ["POST","/assistant-sessions/unknown_kind/global/sessions"]]) {
    assert.equal(request(method, path).code, 403, `${method} ${path} should be denied`);
  }
  assert.equal(request("POST", "/assistant-sessions/book_opening/global/sessions/s1/compress", {provider: "deepseek", model: "other"}).code, 403);
  assert.equal(request("GET", "/assistant-sessions/vision-capability", {}, {baseURL: "https://example.invalid"}).code, 403);
  assert.equal(request("POST", "/novels", {metadata:[{baseURL:"https://example.invalid"}]}).code,403);
  assert.equal(request("POST", "/novels", {}, {apiKey:"arbitrary"}).code,403);
});
test("demo allows scoped assistant session workflows and blocks admin mutations in both normal and read-only modes", t => {
  applyEnv(t);
  for (const [method, path] of [
    ["GET", "/assistant-sessions/book_opening/global/sessions"],
    ["POST", "/assistant-sessions/book_opening/global/sessions"],
    ["PATCH", "/assistant-sessions/book_edit/novel-1/sessions/s1"],
    ["DELETE", "/assistant-sessions/outline_workbench/outline-1/sessions/s1"],
    ["POST", "/assistant-sessions/book_opening/global/sessions/s1/compress"],
    ["DELETE", "/assistant-sessions/book_edit/novel-1/sessions/s1/summary"],
    ["GET", "/assistant-sessions/vision-capability"],
    ["GET", "/assistant-sessions/retention-policy"],
    ["POST", "/assistant-sessions/attachments/prepare"],
  ]) {
    assert.equal(request(method, path).forwarded, true, `${method} ${path} should be forwarded`);
  }
  process.env.AI_NOVEL_DEMO_READ_ONLY = "true";
  t.after(() => { delete process.env.AI_NOVEL_DEMO_READ_ONLY; });
  for (const path of [
    "/assistant-sessions/book_opening/global/sessions",
    "/assistant-sessions/vision-capability",
    "/assistant-sessions/retention-policy",
  ]) {
    assert.equal(request("GET", path).forwarded, true, `read-only GET ${path} should be forwarded`);
  }
  for (const [method, path] of [
    ["POST", "/assistant-sessions/book_opening/global/sessions"],
    ["PATCH", "/assistant-sessions/book_edit/novel-1/sessions/s1"],
    ["DELETE", "/assistant-sessions/outline_workbench/outline-1/sessions/s1"],
    ["POST", "/assistant-sessions/book_opening/global/sessions/s1/compress"],
    ["DELETE", "/assistant-sessions/book_edit/novel-1/sessions/s1/summary"],
    ["POST", "/assistant-sessions/attachments/prepare"],
  ]) {
    assert.equal(request(method, path).code, 412, `read-only ${method} ${path} should return 412`);
  }
  for (const [method, path] of [
    ["PUT", "/assistant-sessions/retention-policy"],
    ["POST", "/assistant-sessions/cleanup"],
  ]) {
    const res = request(method, path);
    assert.equal(res.code, 403, `read-only ${method} ${path} should still return 403`);
    assert.equal(res.data.code, "DEMO_FEATURE_DISABLED");
  }
});
test("read-only demo reads style assets without attempting seed writes", async t => {
  applyEnv(t);
  process.env.AI_NOVEL_DEMO_READ_ONLY = "true";
  t.after(() => { delete process.env.AI_NOVEL_DEMO_READ_ONLY; });
  for (const path of ["/style-profiles", "/style-templates", "/anti-ai-rules", "/anti-ai-rules/effective", "/style-bindings"]) {
    assert.equal(request("GET", path).forwarded, true);
  }
  for (const path of ["/style-extractions/from-text", "/style-extraction-tasks/from-text",
    "/style-detection/check", "/style-detection/rewrite"]) {
    assert.equal(request("POST", path).code, 412);
  }
  const {ensureSystemResourceStarterData, seedStyleEngineStarterData} = require("../dist/services/bootstrap/SystemResourceBootstrapService");
  const expected = {styleTemplatesCreated: 0, styleTemplatesUpdated: 0, antiAiRulesCreated: 0,
    antiAiRulesUpdated: 0, styleProfilesCreated: 0, styleProfilesUpdated: 0};
  assert.deepEqual(await seedStyleEngineStarterData(), expected);
  assert.deepEqual(await ensureSystemResourceStarterData(), {
    genresCreated: 0, genresUpdated: 0, storyModesCreated: 0, storyModesUpdated: 0, ...expected,
  });
});

test("paused work can go idle and an in-flight model request holds the sandbox", async t => {
  applyEnv(t);
  const end = trackDemoModelRequest();
  assert.equal(await isDemoSandboxBusy(), true);
  end();
  assert.equal(await isDemoSandboxBusy(), false);
  assert.equal(activeChecks.find(([name]) => name === "generationJob")[1].where.pendingManualRecovery, false);
  assert.deepEqual(activeChecks.find(([name]) => name === "directorNextRunControl")[1].where.status.in, ["queued","running"]);
  assert.deepEqual(activeChecks.find(([name]) => name === "novelSideEffectJob")[1].where.status.in, ["pending","queued","processing","running"]);
});

test("chapter finalization saves summary, facts and receipt with no index job", async t => {
  applyEnv(t);
  const {createFactsWriter} = require("../dist/modules/production/infrastructure/storyState/persistence/facts");
  const {RagIndexService} = require("../dist/services/rag/RagIndexService");
  const calls = [];
  const record = name => async () => {calls.push(name);};
  const tx = {chapter: {update: record("chapter")}, chapterSummary: {upsert: record("summary")},
    novelFactEntry: {findMany: async () => [], create: record("fact")},
    chapterArtifactSyncCheckpoint: {upsert: record("receipt")}, ragIndexJob: {upsert: () => assert.fail("RAG job created")}};
  const result = await createFactsWriter()({tx, context: {content: "正文", run: {progress: {unit: {
    novelId:"book", chapterId:"chapter", order:1}}}}, output: {summary:"摘要", concreteFacts:[{
      text:"主角返回故乡", category:"event"}], stateDeltas:{characterStates:[]}}});
  assert.deepEqual(result, {concreteFactCount:1, ragJobIds:[]});
  assert.deepEqual(calls, ["chapter","summary","fact","receipt"]);
  const index = new RagIndexService({}, {});
  assert.equal(await index.enqueueUpsert("chapter", "chapter"), null);
  assert.equal(await index.enqueueDelete("character", "character"), null);
  await assert.rejects(index.enqueueReindex("all"), /未启用/);
});

test("demo resolves thinking-off capability from upstream profile URL while keeping physical transport on local gateway", async t => {
  applyEnv(t);
  const {resolveLLMClientOptions} = require("../dist/llm/factory");

  process.env.AI_NOVEL_DEMO_PROFILE_BASE_URL = "https://api-inference.modelscope.cn/v1";
  process.env.AI_NOVEL_DEMO_MODEL = "deepseek-ai/DeepSeek-V4.1-Flash-1017";
  const modelScopeResolved = await resolveLLMClientOptions("openai", { executionMode: "structured" });
  assert.equal(modelScopeResolved.baseURL, env.OPENAI_BASE_URL);
  assert.equal(modelScopeResolved.reasoningEnabled, false);
  assert.deepEqual(modelScopeResolved.modelKwargs, { enable_thinking: false });

  const modelScopePlain = await resolveLLMClientOptions("openai");
  assert.equal(modelScopePlain.reasoningEnabled, false);
  assert.deepEqual(modelScopePlain.modelKwargs, { enable_thinking: false });

  process.env.AI_NOVEL_DEMO_PROFILE_BASE_URL = "https://api.deepseek.com/v1";
  process.env.AI_NOVEL_DEMO_MODEL = "deepseek-v4.1-flash";
  const deepSeekResolved = await resolveLLMClientOptions("openai", { executionMode: "structured" });
  assert.equal(deepSeekResolved.baseURL, env.OPENAI_BASE_URL);
  assert.equal(deepSeekResolved.reasoningEnabled, false);
  assert.deepEqual(deepSeekResolved.modelKwargs, { thinking: { type: "disabled" } });
});
