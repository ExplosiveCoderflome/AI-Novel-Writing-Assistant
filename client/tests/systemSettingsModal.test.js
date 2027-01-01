import test from "node:test";
import assert from "node:assert/strict";
import { mountEnvironment } from "./support/strictComponentHarness.js";

test("writingModelHeaders never auto-hijacks global routes and emits X-Writing-Model only on explicit override", async (t) => {
  const { components: c } = await mountEnvironment(t, "http://localhost/", [
    "export { writingModelHeaders } from './lib/writingModelHeaders';",
    "export { summarizeActiveModelRouting } from './pages/settings/models/routes/routeGroups';",
  ]);

  assert.deepEqual(c.writingModelHeaders(), {});
  assert.deepEqual(c.writingModelHeaders({ provider: "openai", model: "" }), {});
  const explicit = c.writingModelHeaders({ provider: "openai", model: "gpt-4o" });
  assert.equal(
    explicit["X-Writing-Model"],
    encodeURIComponent(JSON.stringify({ provider: "openai", model: "gpt-4o" })),
  );

  assert.equal(c.summarizeActiveModelRouting([], false).mode, "unconfigured");
  assert.equal(
    c.summarizeActiveModelRouting([
      { taskType: "planner", provider: "deepseek", model: "deepseek-chat" },
      { taskType: "writer", provider: "deepseek", model: "deepseek-chat" },
      { taskType: "summary", provider: "deepseek", model: "deepseek-chat" },
    ], true).mode,
    "single",
  );
  assert.equal(
    c.summarizeActiveModelRouting([
      { taskType: "planner", provider: "anthropic", model: "claude-sonnet" },
      { taskType: "writer", provider: "anthropic", model: "claude-sonnet" },
      { taskType: "summary", provider: "google", model: "gemini-flash" },
      { taskType: "chat", provider: "google", model: "gemini-flash" },
    ], true).mode,
    "dual",
  );
  assert.equal(
    c.summarizeActiveModelRouting([
      { taskType: "planner", provider: "anthropic", model: "claude-sonnet" },
      { taskType: "writer", provider: "deepseek", model: "deepseek-chat" },
      { taskType: "summary", provider: "google", model: "gemini-flash" },
    ], true).mode,
    "multi",
  );
});

test("SystemSettingsDialog opens from NavbarModelSettingsTrigger, supports Ctrl+, search filtering, and bridges /settings/* routes", async (t) => {
  const { require, document, components: c } = await mountEnvironment(t, "http://localhost/", [
    "export { ThemeProvider } from './components/theme/ThemeProvider';",
    "export { SettingsModalProvider } from './pages/settings/SettingsModalContext';",
    "export { NavbarModelSettingsTrigger } from './pages/settings/models/NavbarModelSettingsTrigger';",
    "export { SettingsRouteBridge } from './pages/settings/components/SettingsShell';",
    "export { apiClient } from './api/client';",
  ], { visual: true });

  if (!document.defaultView.matchMedia) {
    document.defaultView.matchMedia = () => ({
      matches: false,
      media: "",
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    });
  }

  const { act, createElement: h } = require("react");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  const { MemoryRouter, Route, Routes } = require("react-router-dom");
  const root = require("react-dom/client").createRoot(document.getElementById("root"));
  const cache = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: 0 } },
  });

  const taskTypes = ["planner", "writer", "review", "repair", "summary", "fact_extraction", "chat"];
  c.apiClient.defaults.adapter = async (config) => {
    const reqUrl = String(config.url ?? "");
    if (reqUrl.endsWith("/settings/api-keys")) {
      return {
        config,
        status: 200,
        headers: {},
        data: {
          success: true,
          data: [{
            provider: "deepseek",
            kind: "builtin",
            name: "DeepSeek",
            currentModel: "deepseek-chat",
            currentImageModel: null,
            currentBaseURL: "https://api.deepseek.com/v1",
            currentAuthMode: "bearer",
            requestProtocol: "openai_compatible",
            models: ["deepseek-chat", "deepseek-reasoner"],
            imageModels: [],
            defaultModel: "deepseek-chat",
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
          }],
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
              model: "deepseek-chat",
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
    return { config, status: 200, headers: {}, data: { success: true, data: null } };
  };

  const flush = (fn) => act(async () => {
    fn?.();
    await new Promise((resolve) => setTimeout(resolve, 60));
  });

  try {
    await flush(() => root.render(
      h(
        c.ThemeProvider,
        null,
        h(
          QueryClientProvider,
          { client: cache },
          h(
            MemoryRouter,
            { initialEntries: ["/settings/models"] },
            h(
              c.SettingsModalProvider,
              null,
              h(
                Routes,
                null,
                h(Route, { path: "/", element: h(c.NavbarModelSettingsTrigger) }),
                h(Route, { path: "/settings/*", element: h(c.SettingsRouteBridge) }),
              ),
            ),
          ),
        ),
      ),
    ));
    await flush();

    // Visiting /settings/models via SettingsRouteBridge opens the modal on the "providers" tab and lands cleanly on "/"
    const dialog = document.querySelector('[data-testid="system-settings-dialog"]');
    assert.ok(dialog, "SettingsRouteBridge must open SystemSettingsDialog");
    const providersTab = dialog.querySelector('[data-settings-tab="providers"]');
    assert.equal(providersTab?.getAttribute("aria-selected"), "true", "/settings/models must activate providers tab");

    // All 5 consolidated settings tabs exist
    for (const id of ["routing", "providers", "director", "appearance", "maintenance"]) {
      assert.ok(dialog.querySelector(`[data-settings-tab="${id}"]`), `expected tab ${id}`);
    }

    // Typing in settings search filters tabs cleanly and jumps to the matched tab
    const header = dialog.querySelector("header");
    assert.ok(header, "expected settings dialog header");
    assert.ok(
      header.className.includes("pr-14") && !header.className.includes("sm:px-"),
      "settings header must preserve right clearance for DialogClose on sm+ viewports",
    );
    const searchInput = dialog.querySelector('input[type="search"]');
    assert.ok(searchInput, "expected settings search input");
    await flush(() => {
      const setter = Object.getOwnPropertyDescriptor(document.defaultView.HTMLInputElement.prototype, "value").set;
      setter.call(searchInput, "外观");
      searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    assert.ok(dialog.querySelector('[data-settings-tab="appearance"]'), "search should match appearance tab");
    assert.equal(dialog.querySelector('[data-settings-tab="maintenance"]'), null, "search should filter non-matching tabs");

    // Pressing Ctrl+, closes the open modal; pressing Ctrl+, again reopens it
    await flush(() => {
      document.defaultView.dispatchEvent(new document.defaultView.KeyboardEvent("keydown", {
        key: ",",
        ctrlKey: true,
        bubbles: true,
      }));
    });
    assert.equal(document.querySelector('[data-testid="system-settings-dialog"]'), null, "Ctrl+, must close open settings dialog");

    const trigger = document.querySelector('[data-testid="navbar-settings-trigger"]');
    assert.ok(trigger, "NavbarModelSettingsTrigger must render cleanly on Home");
    assert.ok(trigger.textContent.includes("deepseek-chat"), `trigger should display active model, got: ${trigger.textContent}`);

    await flush(() => trigger.click());
    assert.ok(document.querySelector('[data-testid="system-settings-dialog"]'), "clicking NavbarModelSettingsTrigger must open SystemSettingsDialog");
  } finally {
    await act(() => root.unmount());
    cache.clear();
  }
});
