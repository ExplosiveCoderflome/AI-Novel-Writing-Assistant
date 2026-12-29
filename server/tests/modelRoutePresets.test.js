const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { initializeTemporarySqliteDatabase } = require("./testInfrastructure/tempSqliteDatabase.cjs");

test("model route presets support save, update, apply (with structured fallback), delete, and validation", () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "model-route-presets-"));
  const databaseUrl = initializeTemporarySqliteDatabase(tempDir, "test.db", { autoCleanup: true });

  const script = String.raw`
const assert = require("node:assert/strict");
const { prisma } = require("./dist/db/prisma");
const {
  listModelRoutePresets,
  saveModelRoutePreset,
  applyModelRoutePreset,
  deleteModelRoutePreset,
} = require("./dist/llm/modelRoutePresets.js");
const { listModelRouteConfigs } = require("./dist/llm/modelRouter.js");
const { getStructuredFallbackAdminSettings } = require("./dist/llm/structuredFallbackSettings.js");
const { getUseProviderDefaultOutputLimit } = require("./dist/platform/llm/execution/index.js");

(async () => {
  assert.deepEqual(await listModelRoutePresets(), []);

  await assert.rejects(
    () => saveModelRoutePreset({ name: "   ", routes: [{ taskType: "writer", provider: "deepseek", model: "deepseek-chat" }] }),
    /方案名称不能为空/,
  );

  const saved = await saveModelRoutePreset({
    name: "DeepSeek 主力",
    description: "写作与摘要分档",
    routes: [
      {
        taskType: "writer",
        provider: "deepseek",
        model: "deepseek-reasoner",
        temperature: 0.8,
        maxTokens: 8192,
        requestProtocol: "openai_compatible",
        structuredResponseFormat: "auto",
        reasoningEffort: "high",
      },
      {
        taskType: "summary",
        provider: "deepseek",
        model: "deepseek-chat",
        temperature: 0.3,
        maxTokens: null,
        requestProtocol: "auto",
        structuredResponseFormat: "json_object",
        reasoningEffort: null,
      },
    ],
    structuredFallback: {
      enabled: true,
      provider: "deepseek",
      model: "deepseek-chat",
      temperature: 0.2,
      maxTokens: 4096,
      retryCount: 2,
      requestProtocol: "openai_compatible",
      structuredResponseFormat: "json_object",
      reasoningEffort: null,
    },
    useProviderDefaultOutputLimit: true,
  });

  assert.equal(saved.name, "DeepSeek 主力");
  assert.equal(saved.routes.length, 2);

  const updated = await saveModelRoutePreset({
    id: saved.id,
    name: "DeepSeek 主力 v2",
    description: "更新后",
    routes: saved.routes,
    structuredFallback: saved.structuredFallback,
    useProviderDefaultOutputLimit: true,
  });
  assert.equal(updated.id, saved.id);
  assert.equal(updated.name, "DeepSeek 主力 v2");
  assert.equal((await listModelRoutePresets()).length, 1);

  const applied = await applyModelRoutePreset(saved.id, { includeStructuredFallback: true });
  assert.equal(applied.appliedCount, 2);
  assert.equal(applied.preset.name, "DeepSeek 主力 v2");

  const routes = await listModelRouteConfigs();
  const writer = routes.find((item) => item.taskType === "writer");
  const summary = routes.find((item) => item.taskType === "summary");
  assert.equal(writer?.provider, "deepseek");
  assert.equal(writer?.model, "deepseek-reasoner");
  assert.equal(writer?.temperature, 0.8);
  assert.equal(writer?.maxTokens, 8192);
  assert.equal(summary?.model, "deepseek-chat");
  assert.equal(summary?.temperature, 0.3);

  const fallback = await getStructuredFallbackAdminSettings();
  assert.equal(fallback.enabled, true);
  assert.equal(fallback.model, "deepseek-chat");
  assert.equal(fallback.retryCount, 2);
  assert.equal(await getUseProviderDefaultOutputLimit(), true);

  assert.equal(await deleteModelRoutePreset(saved.id), true);
  assert.equal(await deleteModelRoutePreset(saved.id), false);
  assert.deepEqual(await listModelRoutePresets(), []);

  await assert.rejects(() => applyModelRoutePreset(saved.id), /找不到指定的路由方案/);
  await prisma.$disconnect();
})().catch(async (error) => {
  console.error(error);
  await prisma.$disconnect().catch(() => undefined);
  process.exit(1);
});
`;

  const env = {
    ...process.env,
    NODE_ENV: "test",
    AI_NOVEL_RUNTIME: "desktop",
    DATABASE_URL: databaseUrl,
  };
  delete env.NODE_TEST_CONTEXT;

  const result = spawnSync(process.execPath, ["-e", script], {
    cwd: path.resolve(__dirname, ".."),
    env,
    encoding: "utf8",
    timeout: 60_000,
  });

  assert.equal(
    result.status,
    0,
    `modelRoutePresets scenario failed (status=${result.status})\nSTDOUT:\n${result.stdout}\nSTDERR:\n${result.stderr}`,
  );
});
