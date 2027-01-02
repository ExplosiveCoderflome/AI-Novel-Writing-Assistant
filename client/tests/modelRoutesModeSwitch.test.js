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
    // When all effective routes use the same model, ModelRoutesPage starts cleanly in unified single-model mode
    assert.ok(document.body.textContent.includes("统一使用一个主力模型"), `expected unified single-model default, got: ${document.body.textContent.slice(0, 300)}`);

    // Switch to dual-model (fast + strong) mode
    await clickButton("快慢双模型（省钱提速）");
    assert.ok(document.body.textContent.includes("主力创作模型"), "should render dual-model primary slot");
    assert.ok(document.body.textContent.includes("轻量辅助模型"), "should render dual-model lightweight slot");

    // Switch to 5-group functional task view (non-anthropomorphic task names)
    await clickButton("按任务分配（5 项）");
    for (const groupName of ["策划与规划", "正文写作", "审校与修文", "摘要与整理", "日常对话"]) {
      assert.ok(document.body.textContent.includes(groupName), `expected functional task group ${groupName}`);
    }

    // Expand collapsible 11-route advanced details and switch back to unified mode cleanly (no React hook error)
    const advancedDetails = document.querySelector('[data-testid="advanced-all-routes-details"]');
    assert.ok(advancedDetails, "expected collapsible 11-route advanced details");
    await flush(() => { advancedDetails.open = true; });
    assert.ok(document.body.textContent.includes("11 项"), "advanced details should expose all 11 routes");

    await clickButton("统一单模型");
    assert.ok(document.body.textContent.includes("统一使用一个主力模型"), "should toggle back to unified view cleanly");
  } finally {
    await act(() => root.unmount());
    cache.clear();
  }
});

test("chapter plan, replan and audit requests leave the model to their task routes", async (t) => {
  const { require, document, components: c } = await mountEnvironment(t, "http://localhost/", [
    "export { useNovelEditChapterRuntime } from './pages/novels/hooks/useNovelEditChapterRuntime';",
    "export { apiClient } from './api/client';",
  ]);
  const { act, createElement: h } = require("react");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  const root = require("react-dom/client").createRoot(document.getElementById("root"));
  const queryClient = new QueryClient({ defaultOptions: { mutations: { gcTime: 0, retry: false } } });
  const bodies = [];
  c.apiClient.defaults.adapter = async (config) => {
    bodies.push(JSON.parse(config.data ?? "{}"));
    return { config, status: 200, statusText: "OK", headers: {}, data: { success: true, data: {} } };
  };
  let actions;
  function Fixture() {
    actions = c.useNovelEditChapterRuntime({
      novelId: "book", selectedChapterId: "chapter", openAuditIssueIds: [], queryClient,
      llm: { provider: "deepseek", model: "writer-only", temperature: 0.75 },
      chapterSSE: {}, repairSSE: {}, setChapterOperationMessage() {}, setReviewResult() {},
      invalidateNovelDetail: async () => {},
    });
    return null;
  }
  try {
    await act(async () => root.render(h(QueryClientProvider, { client: queryClient }, h(Fixture))));
    await act(async () => {
      await actions.generateChapterPlanMutation.mutateAsync();
      await actions.replanChapterMutation.mutateAsync();
      await actions.fullAuditMutation.mutateAsync();
    });
    assert.equal(bodies.length, 3);
    for (const body of bodies) {
      assert.equal(body.provider, undefined);
      assert.equal(body.model, undefined);
    }
    assert.deepEqual(bodies.map(body => body.temperature), [undefined, undefined, 0.1]);
  } finally {
    await act(async () => root.unmount());
    queryClient.clear();
  }
});
