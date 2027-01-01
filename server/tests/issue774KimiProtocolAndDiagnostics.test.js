const assert = require("node:assert/strict");
const test = require("node:test");

const {
  isOpenAiOnlyOfficialBaseUrl,
} = require("../../shared/dist/types/llm.js");
const { PROVIDERS } = require("../dist/llm/providers.js");
const {
  resolveEffectiveProviderProtocol,
} = require("../dist/services/settings/ProviderProtocolSettingsService.js");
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
    Object.assign(new Error('404 {"type":"error","error":{"type":"not_found_error","message":"model: claude-old does not exist"}}'), { status: 404 }),
    "anthropic",
    null,
    "https://api.anthropic.com",
    "anthropic",
    "claude-old",
  );
  assert.equal(anthropicModelNotFound?.uiMessage?.key, "serviceErrors:connectivityModelNotFound");
  assert.deepEqual(anthropicModelNotFound?.uiMessage?.params, { model: "claude-old" });
});
