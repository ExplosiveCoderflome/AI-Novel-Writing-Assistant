const assert = require("node:assert/strict");
const test = require("node:test");

const {
  isOpenAiOnlyOfficialBaseUrl,
} = require("../../shared/dist/types/llm.js");
const { PROVIDERS } = require("../dist/llm/providers.js");
const {
  resolveEffectiveProviderProtocol,
  reconcileUnsupportedAnthropicProviderProtocols,
} = require("../dist/services/settings/ProviderProtocolSettingsService.js");
const { prisma } = require("../dist/db/prisma.js");
const {
  resolveConnectivityDiagnosticHint,
} = require("../dist/llm/connectivity.js");
const {
  resolveLLMClientOptions,
} = require("../dist/llm/factory.js");

test("isOpenAiOnlyOfficialBaseUrl matches official Moonshot OpenAI endpoints without blocking /anthropic or custom relays", () => {
  assert.equal(isOpenAiOnlyOfficialBaseUrl("kimi", undefined), true);
  assert.equal(isOpenAiOnlyOfficialBaseUrl("kimi", "https://api.moonshot.cn/v1"), true);
  assert.equal(isOpenAiOnlyOfficialBaseUrl("kimi", "https://api.moonshot.ai/v1"), true);
  assert.equal(isOpenAiOnlyOfficialBaseUrl("custom_moonshot", "https://api.moonshot.cn/v1"), true);
  assert.equal(isOpenAiOnlyOfficialBaseUrl("kimi", "https://api.moonshot.cn/anthropic"), false);
  assert.equal(isOpenAiOnlyOfficialBaseUrl("kimi", "https://relay.example.com/anthropic"), false);
  assert.equal(isOpenAiOnlyOfficialBaseUrl("anthropic", "https://api.anthropic.com"), false);
});

test("built-in Kimi provider defaults to active Kimi K3 models instead of retired moonshot-v1-32k", () => {
  assert.equal(PROVIDERS.kimi.defaultModel, "kimi-k3.1-pro");
  assert.ok(PROVIDERS.kimi.models.includes("kimi-k3.1-pro"));
  assert.ok(PROVIDERS.kimi.models.includes("kimi-k3.2-flash"));
  assert.equal(PROVIDERS.kimi.models.includes("moonshot-v1-32k"), false);
});

test("resolveEffectiveProviderProtocol and resolveLLMClientOptions auto-correct Anthropic protocol on api.moonshot.cn/v1", async () => {
  assert.equal(
    resolveEffectiveProviderProtocol("kimi", "anthropic", "https://api.moonshot.cn/v1"),
    "openai_compatible",
  );
  assert.equal(
    resolveEffectiveProviderProtocol("kimi", "anthropic", "https://relay.example.com/anthropic"),
    "anthropic",
  );

  const resolved = await resolveLLMClientOptions("kimi", {
    apiKey: "test-kimi-key",
    baseURL: "https://api.moonshot.cn/v1",
    model: "kimi-k3.1-pro",
    requestProtocol: "anthropic",
  });
  assert.equal(resolved.requestProtocol, "openai_compatible");
  assert.equal(resolved.baseURL, "https://api.moonshot.cn/v1");
});

test("resolveConnectivityDiagnosticHint distinguishes Anthropic 404 from Kimi/Moonshot model-not-found 404", () => {
  const anthropic404 = resolveConnectivityDiagnosticHint(
    Object.assign(new Error("404 Not Found"), { status: 404 }),
    "anthropic",
    null,
    "https://api.moonshot.cn/v1",
    "kimi",
    "kimi-k3.1-pro",
  );
  assert.equal(anthropic404?.uiMessage?.key, "serviceErrors:connectivityAnthropicUnsupported");

  const modelNotFound = resolveConnectivityDiagnosticHint(
    Object.assign(new Error('404 {"error":{"message":"The resource moonshot-v1-32k was not found","type":"resource_not_found_error"}}'), { status: 404 }),
    "openai_compatible",
    null,
    "https://api.moonshot.cn/v1",
    "kimi",
    "moonshot-v1-32k",
  );
  assert.equal(modelNotFound?.uiMessage?.key, "serviceErrors:connectivityModelNotFound");
  assert.deepEqual(modelNotFound?.uiMessage?.params, { model: "moonshot-v1-32k" });

  const kimiGeneric404 = resolveConnectivityDiagnosticHint(
    Object.assign(new Error("404 page not found"), { status: 404 }),
    "openai_compatible",
    null,
    "https://api.moonshot.cn/v1",
    "kimi",
    "old-model",
  );
  assert.equal(kimiGeneric404?.uiMessage?.key, "serviceErrors:connectivityModelNotFound");
  assert.deepEqual(kimiGeneric404?.uiMessage?.params, { model: "old-model" });

  const anthropicModelNotFound = resolveConnectivityDiagnosticHint(
    Object.assign(new Error('404 {"type":"error","error":{"type":"not_found_error","message":"model: claude-3-5-sonnet-20240620"}}'), { status: 404 }),
    "anthropic",
    null,
    "https://api.anthropic.com",
    "anthropic",
    "claude-3-5-sonnet-20240620",
  );
  assert.equal(anthropicModelNotFound?.uiMessage?.key, "serviceErrors:connectivityModelNotFound");
  assert.deepEqual(anthropicModelNotFound?.uiMessage?.params, { model: "claude-3-5-sonnet-20240620" });
});

test("reconcileUnsupportedAnthropicProviderProtocols corrects saved Kimi Anthropic protocol and routes once", async (t) => {
  const settings = new Map([
    ["provider.requestProtocol.kimi", "anthropic"],
    ["provider.requestProtocol.anthropic", "anthropic"],
  ]);
  const updatedRoutes = [];
  const origAppSetting = prisma.appSetting;
  const origApiKey = prisma.aPIKey;
  const origModelRoute = prisma.modelRouteConfig;
  prisma.appSetting = {
    findUnique: async ({ where }) => (settings.has(where.key) ? { value: settings.get(where.key) } : null),
    findMany: async ({ where }) => {
      const prefix = where?.key?.startsWith ?? "";
      return [...settings.entries()]
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, value]) => ({ key, value }));
    },
    upsert: async ({ where, create, update }) => {
      settings.set(where.key, update?.value ?? create.value);
      return { key: where.key, value: settings.get(where.key) };
    },
  };
  prisma.aPIKey = {
    findMany: async () => [
      { provider: "kimi", baseURL: "https://api.moonshot.cn/v1" },
      { provider: "anthropic", baseURL: "https://api.anthropic.com" },
    ],
  };
  prisma.modelRouteConfig = {
    findMany: async () => [
      { taskType: "writer", provider: "kimi", requestProtocol: "anthropic" },
      { taskType: "planner", provider: "anthropic", requestProtocol: "anthropic" },
    ],
    update: async ({ where, data }) => {
      updatedRoutes.push({ taskType: where.taskType, ...data });
      return { taskType: where.taskType, ...data };
    },
  };
  t.after(() => {
    prisma.appSetting = origAppSetting;
    prisma.aPIKey = origApiKey;
    prisma.modelRouteConfig = origModelRoute;
  });

  const first = await reconcileUnsupportedAnthropicProviderProtocols();
  assert.equal(first.skipped, false);
  assert.deepEqual(first.migratedProviders, ["kimi"]);
  assert.deepEqual(first.migratedRoutes, ["writer"]);
  assert.equal(settings.get("provider.requestProtocol.kimi"), "openai_compatible");
  assert.equal(settings.get("provider.requestProtocol.anthropic"), "anthropic");
  assert.deepEqual(updatedRoutes, [{ taskType: "writer", requestProtocol: "openai_compatible" }]);

  const second = await reconcileUnsupportedAnthropicProviderProtocols();
  assert.equal(second.skipped, true);
  assert.deepEqual(second.migratedProviders, []);
});
