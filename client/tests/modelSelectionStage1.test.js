import test from "node:test";
import assert from "node:assert/strict";
import { mountEnvironment } from "./support/strictComponentHarness.js";

function flush(act, fn) {
  return act(async () => {
    fn?.();
    await new Promise((resolve) => setTimeout(resolve, 25));
  });
}

test("LLMSelector keeps a newly selected model when async provider refresh resolves, and falls back with latest temperature if removed", async (t) => {
  const { require, document, components: c } = await mountEnvironment(t, "http://localhost/settings", [
    "export { default as LLMSelector } from './components/common/LLMSelector';",
    "export { useLLMStore } from './store/llmStore';",
    "export { queryKeys } from './api/queryKeys';",
    "export { apiClient } from './api/client';",
    "export { setLocale } from './i18n';",
  ]);
  const { act, createElement: h } = require("react");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  const root = require("react-dom/client").createRoot(document.getElementById("root"));
  const cache = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity }, mutations: { gcTime: 0 } },
  });
  const providers = [
    {
      provider: "openai", kind: "builtin", name: "OpenAI", currentModel: "gpt-4o-mini",
      isActive: true, isConfigured: true, models: ["gpt-4o-mini", "gpt-4o"], defaultModel: "gpt-4o-mini",
    },
    {
      provider: "anthropic", kind: "builtin", name: "Anthropic", currentModel: "claude-default",
      isActive: true, isConfigured: true, models: ["claude-default", "claude-alt", "claude-legacy"], defaultModel: "claude-default",
    },
  ];
  cache.setQueryData(c.queryKeys.settings.apiKeys, { success: true, data: providers });

  let refreshDeferred = Promise.withResolvers();
  c.apiClient.defaults.adapter = async (config) => {
    if (config.url === "/settings/api-keys/anthropic/refresh-models") {
      const data = await refreshDeferred.promise;
      return { config, status: 200, headers: {}, data: { success: true, data } };
    }
    return { config, status: 200, headers: {}, data: { success: true, data: {} } };
  };

  let latest = { provider: "openai", model: "gpt-4o-mini", temperature: 0.7 };
  const changes = [];
  const render = () => root.render(h(QueryClientProvider, { client: cache }, h(c.LLMSelector, {
    value: latest,
    onChange(next) {
      latest = next;
      changes.push(next);
      render();
    },
    showParameters: false,
    showBadge: false,
    showHelperText: false,
  })));

  try {
    c.useLLMStore.getState().setSelection(latest);
    await flush(act, render);

    // Trigger provider switch -> starts async refresh.
    const providerTrigger = document.querySelectorAll('[role="combobox"]')[0];
    await flush(act, () => providerTrigger.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })));
    await flush(act, () => providerTrigger.click());
    const anthropicOption = Array.from(document.querySelectorAll('[role="option"]')).find((el) => el.textContent.includes("Anthropic"));
    assert.ok(anthropicOption, "expected Anthropic provider option");
    await flush(act, () => anthropicOption.click());
    assert.equal(latest.provider, "anthropic");
    assert.equal(latest.model, "claude-default");

    // Before refresh resolves, user picks claude-alt (which IS still in refreshed list).
    const modelTrigger = document.querySelector("button:not([role='combobox'])");
    assert.ok(modelTrigger, "expected model SearchableSelect trigger");
    await flush(act, () => modelTrigger.click());
    const altOption = Array.from(document.querySelectorAll("button, [role='option']")).find((el) => el.textContent.trim() === "claude-alt");
    assert.ok(altOption, "expected claude-alt model option");
    await flush(act, () => altOption.click());
    assert.equal(latest.model, "claude-alt");

    // Async refresh resolves with claude-default as currentModel: must NOT bounce back from claude-alt!
    await flush(act, () => refreshDeferred.resolve({
      provider: "anthropic",
      currentModel: "claude-default",
      models: ["claude-default", "claude-alt", "claude-new"],
    }));
    assert.equal(latest.provider, "anthropic");
    assert.equal(latest.model, "claude-alt");
    const cachedProviders = cache.getQueryData(c.queryKeys.settings.apiKeys).data;
    assert.ok(cachedProviders.find((p) => p.provider === "anthropic").models.includes("claude-new"));

    // Now switch back to openai then anthropic, pick claude-legacy and adjust temperature; refresh drops claude-legacy -> fallback keeps new temperature.
    refreshDeferred = Promise.withResolvers();
    await flush(act, () => {
      latest = { provider: "openai", model: "gpt-4o-mini", temperature: 0.7 };
      render();
    });
    await flush(act, () => providerTrigger.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })));
    await flush(act, () => providerTrigger.click());
    const anthropicAgain = Array.from(document.querySelectorAll('[role="option"]')).find((el) => el.textContent.includes("Anthropic"));
    await flush(act, () => anthropicAgain.click());
    await flush(act, () => {
      latest = { provider: "anthropic", model: "claude-legacy", temperature: 0.3 };
      render();
    });
    await flush(act, () => refreshDeferred.resolve({
      provider: "anthropic",
      currentModel: "claude-default",
      models: ["claude-default", "claude-alt"],
    }));
    assert.equal(latest.provider, "anthropic");
    assert.equal(latest.model, "claude-default");
    assert.equal(latest.temperature, 0.3);
  } finally {
    await act(() => root.unmount());
    cache.clear();
  }
});

test("LLMSelector searchPlaceholder is localized in zh-CN and en", async (t) => {
  const { require, document, components: c } = await mountEnvironment(t, "http://localhost/settings", [
    "export { default as LLMSelector } from './components/common/LLMSelector';",
    "export { useLLMStore } from './store/llmStore';",
    "export { queryKeys } from './api/queryKeys';",
    "export { setLocale } from './i18n';",
  ]);
  const { act, createElement: h } = require("react");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  const root = require("react-dom/client").createRoot(document.getElementById("root"));
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity }, mutations: { gcTime: 0 } } });
  cache.setQueryData(c.queryKeys.settings.apiKeys, {
    success: true,
    data: [{
      provider: "openai", kind: "builtin", name: "OpenAI", currentModel: "gpt-4o",
      isActive: true, isConfigured: true, models: ["gpt-4o"], defaultModel: "gpt-4o",
    }],
  });
  const render = () => root.render(h(QueryClientProvider, { client: cache }, h(c.LLMSelector, {
    value: { provider: "openai", model: "gpt-4o", temperature: 0.7 },
    onChange() {},
  })));
  t.after(() => c.setLocale("zh-CN"));

  try {
    await flush(act, () => c.setLocale("zh-CN"));
    await flush(act, render);
    const modelTrigger = document.querySelector("button:not([role='combobox'])");
    assert.ok(modelTrigger, "expected model SearchableSelect trigger");
    await flush(act, () => modelTrigger.click());
    assert.equal(document.querySelector("input[placeholder]")?.getAttribute("placeholder"), "搜索模型");
    await flush(act, () => modelTrigger.click());

    await flush(act, () => c.setLocale("en"));
    await flush(act, render);
    await flush(act, () => document.querySelector("button:not([role='combobox'])").click());
    assert.equal(document.querySelector("input[placeholder]")?.getAttribute("placeholder"), "Search models");
  } finally {
    await act(() => root.unmount());
    cache.clear();
  }
});

test("LLMSelectionBootstrap hydrates immediately without waiting 700ms", async (t) => {
  const { require, document, components: c } = await mountEnvironment(t, "http://localhost/", [
    "export { default as Bootstrap } from './components/layout/LLMSelectionBootstrap';",
    "export { useLLMStore } from './store/llmStore';",
    "export { apiClient } from './api/client';",
  ]);
  const { act, createElement: h } = require("react");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  const root = require("react-dom/client").createRoot(document.getElementById("root"));
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity }, mutations: { gcTime: 0 } } });
  const requestedUrls = [];
  c.apiClient.defaults.adapter = async (config) => {
    requestedUrls.push(config.url);
    if (config.url === "/settings/llm-selection") {
      return { config, status: 200, headers: {}, data: { success: true, data: { provider: "openai", model: "gpt-4o", temperature: 0.6 } } };
    }
    return {
      config, status: 200, headers: {},
      data: {
        success: true,
        data: [{
          provider: "openai", kind: "builtin", name: "OpenAI", currentModel: "gpt-4o",
          isActive: true, isConfigured: true, models: ["gpt-4o"], defaultModel: "gpt-4o",
        }],
      },
    };
  };

  try {
    c.useLLMStore.setState(c.useLLMStore.getInitialState(), true);
    await flush(act, () => root.render(h(QueryClientProvider, { client: cache }, h(c.Bootstrap))));
    await flush(act);
    assert.ok(requestedUrls.includes("/settings/llm-selection"));
    assert.ok(requestedUrls.includes("/settings/api-keys"), "api-keys query should fire immediately");
    assert.equal(c.useLLMStore.getState().hasHydratedSelection, true);
    assert.equal(c.useLLMStore.getState().provider, "openai");
    assert.equal(c.useLLMStore.getState().model, "gpt-4o");
  } finally {
    await act(() => root.unmount());
    cache.clear();
  }
});

test("QuickSetupDialog syncs llmStore with backend activeSelection for both existing and new defaults", async (t) => {
  const { require, document, components: c } = await mountEnvironment(t, "http://localhost/settings", [
    "export { default as QuickSetupDialog } from './components/onboarding/QuickSetupDialog';",
    "export { useLLMStore } from './store/llmStore';",
    "export { apiClient } from './api/client';",
  ], { visual: true });
  const { act, createElement: h } = require("react");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  const { MemoryRouter } = require("react-router-dom");
  const root = require("react-dom/client").createRoot(document.getElementById("root"));
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { gcTime: 0 } } });
  const status = {
    readyForCreation: false,
    providers: [{
      id: "openai", kind: "builtin", name: "OpenAI", requiresApiKey: true, configured: true, active: true,
      currentModel: "gpt-4o", defaultModel: "gpt-4o", currentBaseURL: "https://api.openai.com/v1",
      defaultBaseURL: "https://api.openai.com/v1", models: ["gpt-4o"],
    }],
    selectedProvider: "openai",
    selectedModel: "gpt-4o",
    routeCoverage: { configured: 0, total: 11, missingTaskTypes: [] },
    blockingReasons: [],
    recommendedAction: "configure_provider",
  };

  let nextActiveSelection = { provider: "openai", model: "gpt-4o", temperature: 0.7 };
  c.apiClient.defaults.adapter = async (config) => {
    if (config.method === "post" && config.url === "/settings/quick-setup/complete") {
      return {
        config, status: 200, headers: {},
        data: {
          success: true,
          data: {
            status,
            provider: "custom_relay",
            model: "relay-model",
            activeSelection: nextActiveSelection,
            plainConnectionReady: true,
            structuredConnectionReady: true,
          },
        },
      };
    }
    return { config, status: 200, headers: {}, data: { success: true, data: {} } };
  };

  const setInputValue = (input, value) => {
    const setter = Object.getOwnPropertyDescriptor(document.defaultView.HTMLInputElement.prototype, "value").set;
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  };

  const runCustomSetup = async (key) => {
    await flush(act, () => root.render(h(MemoryRouter, null, h(QueryClientProvider, { client: cache }, h(c.QuickSetupDialog, {
      key,
      open: true,
      onOpenChange() {},
      status,
      loading: false,
      error: false,
      onRetry() {},
      forceConfiguration: true,
    })))));
    const customButton = Array.from(document.querySelectorAll("button")).find((btn) => btn.textContent.includes("第三方") || btn.textContent.includes("custom") || btn.textContent.includes("自定义"));
    assert.ok(customButton, "expected custom provider button");
    await flush(act, () => customButton.click());
    const inputs = document.querySelectorAll("input");
    await flush(act, () => {
      setInputValue(inputs[0], "Relay");
      setInputValue(inputs[2], "https://relay.invalid/v1");
      setInputValue(inputs[3], "relay-model");
    });
    const submitButton = Array.from(document.querySelectorAll("button")).find((btn) => btn.textContent.includes("检测") || btn.textContent.includes("完成"));
    assert.ok(submitButton && !submitButton.disabled, "expected enabled submit button");
    await flush(act, () => submitButton.click());
  };

  try {
    c.useLLMStore.getState().setSelection({ provider: "openai", model: "gpt-4o", temperature: 0.7 });
    await runCustomSetup("keep-existing");
    assert.equal(c.useLLMStore.getState().provider, "openai");
    assert.equal(c.useLLMStore.getState().model, "gpt-4o");

    nextActiveSelection = { provider: "custom_relay", model: "relay-model", temperature: 0.7 };
    await runCustomSetup("init-new");
    assert.equal(c.useLLMStore.getState().provider, "custom_relay");
    assert.equal(c.useLLMStore.getState().model, "relay-model");
  } finally {
    await act(() => root.unmount());
    cache.clear();
  }
});

test("TaskDrawer retryOverride resists global model changes until taskId changes and is sent on retry", async (t) => {
  const { require, document, components: c } = await mountEnvironment(t, "http://localhost/novels/novel-1/edit", [
    "export { useNovelEditorContext, useNovelEditorDirectorCommands } from './pages/novels/novelEditor';",
    "export { useLLMStore } from './store/llmStore';",
    "export { apiClient } from './api/client';",
  ]);
  const { act, createElement: h } = require("react");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  const { MemoryRouter, Route, Routes } = require("react-router-dom");
  const root = require("react-dom/client").createRoot(document.getElementById("root"));
  const cache = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity }, mutations: { gcTime: 0 } },
  });

  const retryPayloads = [];
  let activeTaskId = "task-1";
  c.apiClient.defaults.adapter = async (config) => {
    if (config.url === "/novel-workflows/novels/novel-1/auto-director") {
      return {
        config, status: 200, headers: {},
        data: {
          success: true,
          data: {
            id: activeTaskId,
            novelId: "novel-1",
            lane: "auto_director",
            status: "failed",
            title: "Test task",
            currentStage: "chapter_execution",
            progress: 0.5,
            meta: { seedPayload: {} },
          },
        },
      };
    }
    if (config.url?.includes("/retry")) {
      retryPayloads.push(JSON.parse(config.data));
      return { config, status: 200, headers: {}, data: { success: true, data: { id: activeTaskId, status: "queued" } } };
    }
    return { config, status: 200, headers: {}, data: { success: true, data: null } };
  };

  let latestContext;
  let latestCommands;
  function Probe() {
    const context = c.useNovelEditorContext();
    const commands = c.useNovelEditorDirectorCommands(context);
    latestContext = context;
    latestCommands = commands;
    return null;
  }

  try {
    c.useLLMStore.getState().setSelection({ provider: "openai", model: "gpt-top-1", temperature: 0.7 });
    await flush(act, () => root.render(h(QueryClientProvider, { client: cache }, h(MemoryRouter, { initialEntries: ["/novels/novel-1/edit"] },
      h(Routes, null, h(Route, { path: "/novels/:id/edit", element: h(Probe) })),
    ))));
    assert.equal(latestContext.retryOverride.model, "gpt-top-1");

    // User manually picks a retry model in TaskDrawer.
    await flush(act, () => latestContext.setRetryOverride({ provider: "anthropic", model: "claude-retry", temperature: 0.3 }));
    assert.equal(latestContext.retryOverride.model, "claude-retry");

    // Top navbar global model changes: must NOT reset retryOverride.
    await flush(act, () => c.useLLMStore.getState().setSelection({ provider: "google", model: "gemini-top-2", temperature: 0.9 }));
    assert.equal(latestContext.retryOverride.provider, "anthropic");
    assert.equal(latestContext.retryOverride.model, "claude-retry");
    assert.equal(latestContext.retryOverride.temperature, 0.3);

    // Retrying submits the TaskDrawer retryOverride, not the global navbar model.
    await flush(act, () => latestCommands.retryAutoDirectorWithCurrentModelMutation.mutate());
    assert.equal(retryPayloads.length, 1);
    assert.deepEqual(retryPayloads[0].llmOverride, {
      provider: "anthropic",
      model: "claude-retry",
      temperature: 0.3,
    });

    // Switching to another task resets retryOverride to current global selection.
    activeTaskId = "task-2";
    await flush(act, () => {
      void cache.invalidateQueries();
    });
    assert.equal(latestContext.retryOverride.provider, "google");
    assert.equal(latestContext.retryOverride.model, "gemini-top-2");
    assert.equal(latestContext.retryOverride.temperature, 0.9);
  } finally {
    await act(() => root.unmount());
    cache.clear();
  }
});
