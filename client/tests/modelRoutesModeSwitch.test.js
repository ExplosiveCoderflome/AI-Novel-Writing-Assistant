import test from "node:test";
import assert from "node:assert/strict";
import { mountEnvironment } from "./support/strictComponentHarness.js";

test("P0-1 regression: ModelRoutesPage switches cleanly between unified single-model and advanced per-task routing without hook errors", async (t) => {
  const { require, document, components: c } = await mountEnvironment(t, "http://localhost/settings/model-routes", [
    "export { default as ModelRoutesPage } from './pages/settings/ModelRoutesPage';",
    "export { apiClient } from './api/client';",
  ], { visual: true });

  const { act, createElement: h } = require("react");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  const { MemoryRouter } = require("react-router-dom");
  const root = require("react-dom/client").createRoot(document.getElementById("root"));
  const cache = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: 0 },
    },
  });

  const taskTypes = [
    "planner",
    "writer",
    "review",
    "light_review",
    "critical_review",
    "repair",
    "replan",
    "state_resolution",
    "summary",
    "fact_extraction",
    "chat",
  ];

  c.apiClient.defaults.adapter = async (config) => {
    const reqUrl = String(config.url ?? "");
    if (reqUrl.endsWith("/settings/api-keys")) {
      return {
        config,
        status: 200,
        headers: {},
        data: {
          success: true,
          data: [
            {
              provider: "deepseek",
              kind: "builtin",
              name: "DeepSeek",
              currentModel: "deepseek-flash",
              currentImageModel: null,
              currentBaseURL: "https://api.deepseek.com/v1",
              currentAuthMode: "bearer",
              requestProtocol: "openai_compatible",
              models: ["deepseek-flash", "deepseek-pro"],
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
          ],
        },
      };
    }
    if (reqUrl.endsWith("/llm/model-routes")) {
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
    if (reqUrl.endsWith("/llm/model-routes/presets")) {
      return { config, status: 200, headers: {}, data: { success: true, data: [] } };
    }
    if (reqUrl.endsWith("/llm/model-routes/connectivity")) {
      return { config, status: 200, headers: {}, data: { success: true, data: null } };
    }
    if (reqUrl.endsWith("/llm/structured-fallback")) {
      return {
        config,
        status: 200,
        headers: {},
        data: {
          success: true,
          data: {
            enabled: false,
            provider: "deepseek",
            model: "deepseek-flash",
            temperature: 0.2,
            maxTokens: null,
            retryCount: 1,
            requestProtocol: "auto",
            structuredResponseFormat: "auto",
            reasoningEffort: null,
            overrides: {},
            healthCooldown: { enabled: false, failureThreshold: 3, cooldownMs: 60000 },
          },
        },
      };
    }
    if (reqUrl.endsWith("/llm/model-routes/fallback")) {
      return {
        config,
        status: 200,
        headers: {},
        data: {
          success: true,
          data: {
            enabled: false,
            healthCooldown: { enabled: false, failureThreshold: 3, cooldownMs: 60000 },
            chains: {},
            coolingDownTargets: [],
          },
        },
      };
    }
    return { config, status: 200, headers: {}, data: { success: true, data: null } };
  };

  const flush = (fn) => act(async () => {
    fn?.();
    await new Promise((resolve) => setTimeout(resolve, 60));
  });
  const clickButton = (substring) => flush(() => {
    const btn = [...document.querySelectorAll("button")].find((node) => node.textContent.includes(substring));
    assert.ok(btn && !btn.disabled, `expected enabled button matching "${substring}", body=${document.body.textContent.slice(0, 300)}`);
    btn.click();
  });

  try {
    await flush(() => root.render(
      h(MemoryRouter, null, h(QueryClientProvider, { client: cache }, h(c.ModelRoutesPage))),
    ));
    await flush();
    // Starts in unified mode since all 11 routes share deepseek/deepseek-flash
    assert.ok(document.body.textContent.includes("统一使用一个默认模型"), "should render unified view initially");
    assert.ok(document.body.textContent.includes("11 项"), `expected 11 tasks loaded, got: ${document.body.textContent.slice(0, 300)}`);

    // Switch to advanced per-task mode (previously threw "Rendered more hooks than during the previous render")
    await clickButton("按任务精细分配（11 项）");
    assert.ok(document.body.textContent.includes("一键切换新厂商") || document.body.textContent.includes("保存"), "should render advanced task routes");

    // Switch back to unified mode and back to advanced mode again to verify hook stability
    await clickButton("统一单模型（推荐）");
    assert.ok(document.body.textContent.includes("统一使用一个默认模型"), "should return to unified view cleanly");

    await clickButton("按任务精细分配（11 项）");
    assert.ok(document.body.textContent.includes("保存"), "should re-enter advanced view cleanly");
  } finally {
    await act(() => root.unmount());
    cache.clear();
  }
});
