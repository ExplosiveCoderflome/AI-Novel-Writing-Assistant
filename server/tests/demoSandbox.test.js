const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const os = require("node:os");

// Exercise the showcase deployment boundaries without a database connection or a provider.
const dbModule = require.resolve("../dist/db/prisma");
const activeChecks = [];
const db = {
  ...Object.fromEntries([
    "directorNextRunControl",
    "directorRunCommand",
    "novelWorkflowTask",
    "generationJob",
    "novelSideEffectJob",
    "shortStoryRevisionJob",
  ].map(name => [name, { async findFirst(input) { activeChecks.push([name, input]); return null; } }])),
  appSetting: { async findMany() { return []; }, async findUnique() { return null; } },
  modelRouteConfig: { async findMany() { return []; } },
  aPIKey: { async findMany() { return []; } },
};
require.cache[dbModule] = { id: dbModule, filename: dbModule, loaded: true, exports: { prisma: db } };

const config = require("../dist/platform/deployment/demo/config");
const { demoRequestPolicy } = require("../dist/platform/deployment/demo/http");
const { trackDemoModelRequest, isDemoSandboxBusy } = require("../dist/platform/deployment/demo/activity");
const { resolveModel, readPlannerModel, listEffectiveModelRoutes } = require("../dist/llm/modelRouter");
const { resolveLLMClientOptions } = require("../dist/llm/factory");
const paths = require("../dist/runtime/appPaths");
const root = path.join(os.tmpdir(), "ai-novel-demo-fixture");

const env = {
  AI_NOVEL_DEPLOYMENT: "demo-sandbox",
  AI_NOVEL_DEMO_SANDBOX_DIR: root,
  DATABASE_URL: "file:" + path.join(root, "visitor.db"),
  AI_NOVEL_ACCESS_TOKEN: "fixture-only",
};

function applyEnv(t) {
  const keys = [
    ...Object.keys(env),
    "OPENAI_API_KEY",
    "OPENAI_BASE_URL",
    "AI_NOVEL_DEMO_MODEL",
    "AI_NOVEL_DEMO_CONTEXT_WINDOW",
    "AI_NOVEL_DEMO_PROFILE_BASE_URL",
    "AI_NOVEL_DEMO_READ_ONLY",
  ];
  const before = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  for (const key of keys) delete process.env[key];
  Object.assign(process.env, env);
  t.after(() => {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

function request(method, reqPath, body = {}, query = {}) {
  let code = 200;
  let data;
  let forwarded = false;
  let ended = false;
  const response = {
    status(value) { code = value; return this; },
    json(value) { data = value; return this; },
    end() { ended = true; return this; },
  };
  demoRequestPolicy({ method, path: reqPath, body, query }, response, () => { forwarded = true; });
  return { code, data, forwarded, ended };
}

test("demo showcase bootstrap requires no API keys and confines SQLite, files, and logs", async (t) => {
  applyEnv(t);
  config.validateDemoEnvironment();
  assert.equal(paths.resolveGeneratedImagesRoot(), path.join(root, "storage", "generated-images"));
  assert.equal(paths.resolveLogsRoot(), path.join(root, "logs"));

  const caps = config.runtimeCapabilities();
  assert.equal(caps.demo, true);
  assert.equal(caps.showcaseOnly, true);
  assert.equal(caps.features.aiGeneration, false);
  assert.equal(caps.features.exports, false);
  assert.equal(caps.features.visitorModelSettings, false);
  assert.equal(caps.features.rag, false);
  assert.equal(caps.features.comic, false);

  // LLM runtime kill-switch blocks any direct model resolution or client creation.
  assert.throws(() => config.demoModel(), (err) => err.statusCode === 403 && err.details?.code === "DEMO_AI_DISABLED");
  assert.throws(() => config.demoModelConnection(), (err) => err.statusCode === 403 && err.details?.code === "DEMO_AI_DISABLED");
  await assert.rejects(() => resolveModel("writer"), (err) => err.statusCode === 403 && err.details?.code === "DEMO_AI_DISABLED");
  await assert.rejects(() => readPlannerModel(db), (err) => err.statusCode === 403 && err.details?.code === "DEMO_AI_DISABLED");
  await assert.rejects(() => resolveLLMClientOptions("deepseek"), (err) => err.statusCode === 403 && err.details?.code === "DEMO_AI_DISABLED");

  const routes = await listEffectiveModelRoutes();
  assert.ok(routes.every((route) => route.available === false));

  process.env.DATABASE_URL = "file:" + path.join(root, "..", "unrelated.db");
  assert.throws(config.demoDatabaseUrl);

  process.env.AI_NOVEL_DEPLOYMENT = "normal";
  assert.equal(config.runtimeCapabilities().demo, false);
});

test("demo showcase allows browsing all novel layers and manual sandbox edits", (t) => {
  applyEnv(t);

  // Read-only browsing across every showcase layer
  for (const reqPath of [
    "/novels",
    "/novels/demo-sample-novel-zh",
    "/novels/demo-sample-novel-zh/chapters",
    "/novels/demo-sample-novel-zh/characters",
    "/novels/demo-sample-novel-zh/volumes",
    "/novels/demo-sample-novel-zh/payoff-ledger",
    "/novels/demo-sample-novel-zh/book-contract",
    "/worlds",
    "/worlds/demo-sample-world-zh",
    "/base-characters",
    "/style-profiles",
    "/style-templates",
    "/style-bindings",
    "/anti-ai-rules",
    "/anti-ai-rules/effective",
    "/tasks",
    "/onboarding/first-novel",
  ]) {
    assert.equal(request("GET", reqPath).forwarded, true, `GET ${reqPath} should be allowed`);
  }

  // Manual CRUD edits inside visitor's own isolated copy
  for (const [method, reqPath] of [
    ["PUT", "/novels/demo-sample-novel-zh"],
    ["DELETE", "/novels/demo-sample-novel-zh"],
    ["POST", "/novels/demo-sample-novel-zh/chapters"],
    ["PUT", "/novels/demo-sample-novel-zh/chapters/demo-sample-ch-zh-1"],
    ["DELETE", "/novels/demo-sample-novel-zh/chapters/demo-sample-ch-zh-1"],
    ["POST", "/novels/demo-sample-novel-zh/characters"],
    ["PUT", "/novels/demo-sample-novel-zh/characters/demo-sample-char-zh-1"],
    ["DELETE", "/novels/demo-sample-novel-zh/characters/demo-sample-char-zh-1"],
    ["PUT", "/novels/demo-sample-novel-zh/volumes"],
    ["PUT", "/novels/demo-sample-novel-zh/book-contract"],
    ["PUT", "/worlds/demo-sample-world-zh"],
    ["POST", "/style-bindings"],
    ["DELETE", "/style-bindings/sb-1"],
  ]) {
    assert.equal(
      request(method, reqPath, { content: "我在灯塔日志里写下了一句新笔记 https://example.invalid" }).forwarded,
      true,
      `${method} ${reqPath} should be allowed as manual edit`,
    );
  }

  // Sanitized empty model/provider views
  assert.deepEqual(request("GET", "/settings/api-keys").data.data, []);
  assert.deepEqual(request("GET", "/llm/providers").data.data, {});
  assert.equal(request("GET", "/settings/llm-selection").data.data, null);
  assert.equal(request("GET", "/llm-live/stream").code, 204);
});

test("demo showcase strictly rejects all AI generation, model, export, and comic artifact endpoints", (t) => {
  applyEnv(t);

  // All AI generation / opening / assistant / director execution endpoints -> 403 DEMO_AI_DISABLED
  for (const [method, reqPath] of [
    ["POST", "/novels"],
    ["POST", "/novels/resource-recommendation"],
    ["POST", "/novels/demo-sample-novel-zh/chapters/ch1/generate"],
    ["POST", "/novels/demo-sample-novel-zh/chapters/ch1/review"],
    ["POST", "/novels/demo-sample-novel-zh/chapters/ch1/repair"],
    ["POST", "/novels/demo-sample-novel-zh/chapters/ch1/editor/continue-preview"],
    ["POST", "/novels/demo-sample-novel-zh/chapters/ch1/editor/rewrite-preview"],
    ["POST", "/novels/demo-sample-novel-zh/volumes/generate"],
    ["POST", "/novels/demo-sample-novel-zh/characters/c1/evolve"],
    ["POST", "/director-next/commands"],
    ["POST", "/director-next/book-opening-agent/sessions/s1/messages"],
    ["POST", "/creation-studio/confirm"],
    ["POST", "/novel-workflows/bootstrap"],
    ["POST", "/assistant-sessions/book_opening/global/sessions"],
    ["POST", "/assistant-sessions/book_opening/global/sessions/s1/compress"],
    ["POST", "/character-conversations/c1/messages"],
    ["POST", "/style-extractions/from-text"],
    ["POST", "/style-extraction-tasks/from-text"],
    ["POST", "/style-detection/check"],
    ["POST", "/style-detection/rewrite"],
    ["POST", "/style-profiles/p1/test-write"],
    ["POST", "/anti-ai-rules/ai-draft"],
    ["POST", "/worlds/generate"],
    ["POST", "/worlds/w1/refine"],
    ["POST", "/title-library/generate"],
    ["POST", "/llm/test"],
    ["POST", "/tasks/recovery-candidates/novel_workflow/t1/resume"],
  ]) {
    const res = request(method, reqPath);
    assert.equal(res.code, 403, `${method} ${reqPath} should return 403`);
    assert.equal(res.data.code, "DEMO_AI_DISABLED", `${method} ${reqPath} should return DEMO_AI_DISABLED`);
  }

  // All export & file artifact endpoints -> 403 DEMO_EXPORT_DISABLED
  for (const [method, reqPath] of [
    ["GET", "/novels/demo-sample-novel-zh/export"],
    ["GET", "/novels/demo-sample-novel-zh/export-saved-draft"],
    ["POST", "/novels/demo-sample-novel-zh/export-as-document"],
    ["GET", "/worlds/demo-sample-world-zh/export"],
    ["GET", "/outlines/o1/export"],
    ["GET", "/diagnostics/export"],
    ["GET", "/comic/export-jobs/job1/artifacts/ep1.png"],
    ["GET", "/comic/export-jobs/../../etc/artifacts/passwd"],
    ["GET", "/comic/export-jobs/job1/archive"],
    ["POST", "/comic/episodes/ep1/export"],
    ["GET", "/director-next/novels/demo-sample-novel-zh/final-review/exports/v1"],
  ]) {
    const res = request(method, reqPath);
    assert.equal(res.code, 403, `${method} ${reqPath} should return 403`);
    assert.equal(res.data.code, "DEMO_EXPORT_DISABLED", `${method} ${reqPath} should return DEMO_EXPORT_DISABLED`);
  }

  // Smuggled transport / provider fields rejected
  assert.equal(request("PUT", "/novels/demo-sample-novel-zh", { provider: "deepseek" }).code, 403);
  assert.equal(request("PUT", "/novels/demo-sample-novel-zh", { apiKey: "sk-123" }).code, 403);
  assert.equal(request("GET", "/novels", {}, { baseURL: "https://example.invalid" }).code, 403);
  assert.equal(request("PUT", "/novels/demo-sample-novel-zh", { requestProtocol: "openai" }).code, 403);

  // Diagnostic one-shot submission allows provider/model/requestProtocol metadata tags while still blocking secrets
  assert.equal(
    request("POST", "/diagnostics/send-once", {
      provider: "deepseek",
      model: "deepseek-chat",
      requestProtocol: "openai_chat_completions",
    }).forwarded,
    true,
  );
  assert.equal(
    request("POST", "/diagnostics/send-once", {
      provider: "deepseek",
      apiKey: "sk-should-be-blocked",
    }).code,
    403,
  );

  // Disabled feature areas rejected
  for (const [method, reqPath] of [
    ["POST", "/rag/connection-tests/qdrant"],
    ["GET", "/settings/api-keys/balances"],
    ["PUT", "/settings/llm-selection"],
    ["POST", "/settings/quick-setup/complete"],
    ["GET", "/images"],
    ["GET", "/comic/projects"],
    ["POST", "/auto-director/channel-callbacks/wecom"],
  ]) {
    assert.equal(request(method, reqPath).code, 403, `${method} ${reqPath} should be denied`);
  }
});

test("paused work can go idle and an in-flight model request holds the sandbox", async (t) => {
  applyEnv(t);
  const end = trackDemoModelRequest();
  assert.equal(await isDemoSandboxBusy(), true);
  end();
  assert.equal(await isDemoSandboxBusy(), false);
  assert.equal(activeChecks.find(([name]) => name === "generationJob")[1].where.pendingManualRecovery, false);
  assert.deepEqual(activeChecks.find(([name]) => name === "directorNextRunControl")[1].where.status.in, ["queued", "running"]);
});

test("prisma.config.ts dependency closure stays independent of @ai-novel/shared and errorHandler", () => {
  const fs = require("node:fs");
  const { execFileSync } = require("node:child_process");
  const serverRoot = path.resolve(__dirname, "..");
  const entry = path.join(serverRoot, "prisma.config.ts");
  const visited = new Set();
  const queue = [entry];
  const importPattern = /(?:import|export)\s+(?:type\s+)?(?:[^"'`]*?\s+from\s+)?["']([^"']+)["']/g;

  while (queue.length > 0) {
    const file = queue.shift();
    if (visited.has(file)) continue;
    visited.add(file);
    const source = fs.readFileSync(file, "utf8");
    for (const match of source.matchAll(importPattern)) {
      const specifier = match[1];
      assert.doesNotMatch(
        specifier,
        /^@ai-novel\/shared(?:\/|$)/,
        `${path.relative(serverRoot, file)} must not depend on @ai-novel/shared before prisma:generate`,
      );
      assert.doesNotMatch(
        specifier,
        /middleware\/errorHandler|deployment\/demo\/config|runtime\/appPaths|config\/diagnostics/,
        `${path.relative(serverRoot, file)} must not pull errorHandler, demo/config, appPaths, or diagnostics into prisma.config.ts`,
      );
      if (specifier.startsWith(".")) {
        const base = path.resolve(path.dirname(file), specifier);
        const candidates = [base, `${base}.ts`, path.join(base, "index.ts")];
        const resolved = candidates.find((candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
        assert.ok(resolved, `Unable to resolve relative import ${specifier} from ${path.relative(serverRoot, file)}`);
        queue.push(resolved);
      }
    }
  }

  assert.ok(visited.has(path.join(serverRoot, "src", "config", "database.ts")));
  assert.ok(visited.has(path.join(serverRoot, "src", "platform", "deployment", "demo", "env.ts")));

  // Runtime check in a fresh process where @ai-novel/shared cannot be resolved at all (simulating fresh checkout before build).
  const probeScript = [
    "const Module = require('node:module');",
    "const orig = Module._resolveFilename;",
    "Module._resolveFilename = function(req, ...rest) {",
    "  if (req === '@ai-novel/shared' || req.startsWith('@ai-novel/shared/')) throw new Error('blocked @ai-novel/shared: ' + req);",
    "  return orig.call(this, req, ...rest);",
    "};",
    "const { resolveDatabaseRuntimeConfig } = require('./dist/config/database');",
    "const pg = resolveDatabaseRuntimeConfig();",
    "if (pg.provider !== 'postgresql' || !pg.prismaSchemaPath.endsWith('schema.prisma')) throw new Error('bad pg config: ' + JSON.stringify(pg));",
    "delete process.env.DATABASE_URL; delete process.env.AI_NOVEL_DATABASE_MODE;",
    "const sqlite = resolveDatabaseRuntimeConfig();",
    "if (sqlite.provider !== 'sqlite' || !sqlite.prismaSchemaPath.endsWith('schema.sqlite.prisma')) throw new Error('bad sqlite config: ' + JSON.stringify(sqlite));",
    "console.log('ok');",
  ].join("\n");

  const output = execFileSync(process.execPath, ["-e", probeScript], {
    cwd: serverRoot,
    encoding: "utf8",
    env: {
      ...process.env,
      AI_NOVEL_DATABASE_MODE: "postgresql",
      DATABASE_URL: "postgresql://pgaccept:ci@127.0.0.1:45432/ai_novel_test",
      AI_NOVEL_DEPLOYMENT: "",
    },
  });
  assert.equal(output.trim(), "ok");
});
