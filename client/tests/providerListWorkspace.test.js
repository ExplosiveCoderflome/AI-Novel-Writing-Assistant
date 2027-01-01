import test from "node:test";
import assert from "node:assert/strict";
import { mountEnvironment } from "./support/strictComponentHarness.js";

test("Provider list groups active routes, humanizes raw JSON balance errors, lazy-loads compatibility, and runs batch health checks", async (t) => {
  const { require, document, components: c } = await mountEnvironment(t, "http://localhost/settings", [
    "export { default as SettingsPage } from './pages/settings/SettingsPage';",
    "export { apiClient } from './api/client';",
    "export { resolveProviderBalancePresentation, resolveProviderHealth } from './pages/settings/models/providerHealthPresentation';",
  ], { visual: true });

  const { act, createElement: h } = require("react");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  const { MemoryRouter } = require("react-router-dom");
  const root = require("react-dom/client").createRoot(document.getElementById("root"));
  const cache = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: 0 } },
  });

  const providers = [
    {
      provider: "deepseek",
      kind: "builtin",
      name: "DeepSeek",
      currentModel: "deepseek-flash",
      currentImageModel: null,
      currentBaseURL: "https://api.deepseek.com/v1",
      currentAuthMode: "bearer",
      requestProtocol: "openai_compatible",
      models: ["deepseek-flash", "deepseek-pro", "deepseek-chat"],
      imageModels: [],
      defaultModel: "deepseek-flash",
      defaultImageModel: null,
      defaultBaseURL: "https://api.deepseek.com/v1",
      requiresApiKey: true,
      hasApiKey: true,
      isConfigured: true,
      isActive: true,
      reasoningEnabled: true,
      reasoningEffort: "high",
      supportsReasoningEffort: true,
      hiddenModels: [],
      concurrencyLimit: 0,
      requestIntervalMs: 0,
      supportsImageGeneration: false,
    },
    {
      provider: "siliconflow",
      kind: "builtin",
      name: "SiliconFlow",
      currentModel: "Qwen/Qwen2.5-7B-Instruct",
      currentImageModel: "black-forest-labs/FLUX.1-schnell",
      currentBaseURL: "https://api.siliconflow.cn/v1",
      currentAuthMode: "bearer",
      requestProtocol: "openai_compatible",
      models: ["Qwen/Qwen2.5-7B-Instruct"],
      imageModels: ["black-forest-labs/FLUX.1-schnell"],
      defaultModel: "Qwen/Qwen2.5-7B-Instruct",
      defaultImageModel: "black-forest-labs/FLUX.1-schnell",
      defaultBaseURL: "https://api.siliconflow.cn/v1",
      requiresApiKey: true,
      hasApiKey: true,
      isConfigured: true,
      isActive: true,
      reasoningEnabled: false,
      reasoningEffort: null,
      supportsReasoningEffort: false,
      hiddenModels: [],
      concurrencyLimit: 0,
      requestIntervalMs: 0,
      supportsImageGeneration: true,
    },
    {
      provider: "openai",
      kind: "builtin",
      name: "OpenAI",
      currentModel: "gpt-5",
      currentImageModel: null,
      currentBaseURL: "https://api.openai.com/v1",
      currentAuthMode: "bearer",
      requestProtocol: "openai_responses",
      models: ["gpt-5", "gpt-5-mini"],
      imageModels: [],
      defaultModel: "gpt-5",
      defaultImageModel: null,
      defaultBaseURL: "https://api.openai.com/v1",
      requiresApiKey: true,
      hasApiKey: true,
      isConfigured: true,
      isActive: true,
      reasoningEnabled: false,
      reasoningEffort: null,
      supportsReasoningEffort: true,
      hiddenModels: [],
      concurrencyLimit: 0,
      requestIntervalMs: 0,
      supportsImageGeneration: false,
    },
  ];

  const compatCalls = [];
  const testedProviders = [];
  const savedPayloads = [];

  c.apiClient.defaults.adapter = async (config) => {
    const url = String(config.url ?? "");
    if (url === "/settings/api-keys" && config.method === "get") {
      return { config, status: 200, headers: {}, data: { success: true, data: providers } };
    }
    if (url === "/settings/api-keys/balances" && config.method === "get") {
      return {
        config,
        status: 200,
        headers: {},
        data: {
          success: true,
          data: [
            {
              provider: "deepseek",
              status: "available",
              currency: "CNY",
              availableBalance: 0.89,
              cashBalance: 0.89,
              voucherBalance: null,
              chargeBalance: null,
              toppedUpBalance: null,
              grantedBalance: null,
              fetchedAt: "2027-01-01T14:00:00Z",
              canRefresh: true,
            },
            {
              provider: "siliconflow",
              status: "error",
              currency: null,
              availableBalance: null,
              error: "{\"code\":30014,\"data\":null,\"message\":\"Token is invalid.\"}",
              fetchedAt: "2027-01-01T14:00:00Z",
              canRefresh: true,
            },
          ],
        },
      };
    }
    if (url === "/llm/model-routes" && config.method === "get") {
      const taskTypes = ["planner", "writer", "review", "summary", "chat"];
      return {
        config,
        status: 200,
        headers: {},
        data: {
          success: true,
          data: {
            useProviderDefaultOutputLimit: false,
            taskTypes,
            routes: [],
            effectiveRoutes: taskTypes.map((taskType) => ({
              taskType,
              source: "default",
              provider: "deepseek",
              model: "deepseek-flash",
              temperature: 0.7,
              maxTokens: null,
              requestProtocol: "auto",
              structuredResponseFormat: "auto",
              reasoningEffort: null,
              available: true,
              missingConfigReasons: [],
            })),
          },
        },
      };
    }
    if (url.startsWith("/settings/model-compat/")) {
      compatCalls.push(url);
      return {
        config,
        status: 200,
        headers: {},
        data: {
          success: true,
          data: {
            profile: {
              structuredModes: ["json_schema"],
              failedModes: [],
              thinkingToggle: { supported: true, control: "reasoning_effort", effort: true },
              source: "builtin_default",
              maxContext: 128000,
              maxOutputTokens: 8192,
            },
            status: { state: "idle" },
            autoProbe: false,
          },
        },
      };
    }
    if (url === "/llm/test" && config.method === "post") {
      const body = JSON.parse(config.data);
      testedProviders.push(body.provider);
      const ok = body.provider !== "siliconflow";
      return {
        config,
        status: 200,
        headers: {},
        data: {
          success: true,
          data: {
            success: ok,
            latency: ok ? 35 : 80,
            plain: ok ? { ok: true, latency: 35 } : { ok: false, error: "401 Unauthorized" },
            structured: ok ? { ok: true, latency: 35 } : null,
          },
        },
      };
    }
    if (url === "/settings/api-keys/deepseek" && config.method === "put") {
      const payload = JSON.parse(config.data);
      savedPayloads.push(payload);
      if (payload.model) providers[0] = { ...providers[0], currentModel: payload.model };
      return { config, status: 200, headers: {}, data: { success: true, data: providers[0] } };
    }
    return { config, status: 200, headers: {}, data: { success: true, data: null } };
  };

  const flush = (fn) => act(async () => {
    fn?.();
    await new Promise((resolve) => setTimeout(resolve, 45));
  });

  try {
    await flush(() => root.render(
      h(MemoryRouter, null, h(QueryClientProvider, { client: cache }, h(c.SettingsPage, { embedded: true }))),
    ));
    await flush();

    // 1. Zero /settings/model-compat/* network requests on list mount!
    assert.equal(compatCalls.length, 0, "list view must NOT eagerly fetch /settings/model-compat/* for every provider");

    // 2. DeepSeek is pinned in active-duty group; SiliconFlow raw JSON balance error is humanized cleanly
    const text = document.body.textContent;
    assert.ok(text.includes("当前路由在用 (1)"), `expected in-use group, got: ${text}`);
    assert.ok(text.includes("在用 · 全部任务"), `expected all-tasks usage pill, got: ${text}`);
    assert.ok(text.includes("需检查 (1)"), `expected 1 issue from SiliconFlow invalid token, got: ${text}`);
    assert.ok(text.includes("密钥无效"), `expected humanized invalid-key label, got: ${text}`);
    assert.ok(!text.includes("{\"code\":30014"), "raw JSON error blob must NOT dump directly onto the provider list row");
    assert.ok(!text.includes("不支持图像生成"), "non-image providers must NOT display noisy unsupported image placeholders");

    // 3. One-click Batch Health Check tests all 3 providers and reports pass/fail counts
    const batchBtn = [...document.querySelectorAll("button")].find((el) => el.textContent?.includes("全部测活"));
    assert.ok(batchBtn, "expected batch test button");
    await flush(() => batchBtn.click());
    await flush();
    assert.equal(testedProviders.length, 3, "batch health check should test all 3 configured providers");
    assert.ok(document.body.textContent.includes("测活完成：2 个正常，1 个需检查"), document.body.textContent);

    // 4. Click DeepSeek row -> opens inline detail workspace (zero nested modal!)
    const deepseekRow = document.querySelector('[data-provider-row="deepseek"] button');
    assert.ok(deepseekRow);
    await flush(() => deepseekRow.click());
    const detail = document.querySelector('[data-testid="provider-detail-workspace"]');
    assert.ok(detail, "clicking provider row must open inline ProviderDetailWorkspace");
    assert.equal(document.querySelector('[role="dialog"]'), null, "opening detail must NOT spawn a nested modal dialog");

    // Still zero compat requests while on Tab 1 ("连接与模型")
    assert.equal(compatCalls.length, 0, "compat must stay lazy until Capabilities tab is opened");

    // 5. Switch to Model Catalog tab -> 1-click Set as default model
    const modelsTab = detail.querySelector('[data-provider-detail-tab="models"]');
    assert.ok(modelsTab);
    await flush(() => modelsTab.click());
    const setDefaultBtn = [...detail.querySelectorAll("button")].find((el) => el.textContent?.trim() === "设为默认");
    assert.ok(setDefaultBtn, "expected Set as default button for non-default model");
    await flush(() => setDefaultBtn.click());
    assert.equal(savedPayloads.at(-1)?.model, "deepseek-pro");

    // 6. Switch to Capabilities tab -> NOW lazily fetches /settings/model-compat/deepseek exactly once
    const capTab = detail.querySelector('[data-provider-detail-tab="capabilities"]');
    assert.ok(capTab);
    await flush(() => capTab.click());
    await flush();
    assert.equal(compatCalls.length, 1, "opening Capabilities tab must fetch compat for ONLY the selected provider");
    assert.match(compatCalls[0], /\/settings\/model-compat\/deepseek/);
  } finally {
    await act(() => root.unmount());
    cache.clear();
  }
});
