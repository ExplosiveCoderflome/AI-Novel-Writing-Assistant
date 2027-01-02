import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  DEFAULT_QUICK_SWITCH_TEMPERATURE,
  buildQuickProviderSwitchDrafts,
  groupRouteTaskTypes,
} from "../src/pages/settings/models/routes/routeGroups.ts";

const { JSDOM } = createRequire(new URL("../../site/package.json", import.meta.url))("jsdom");

const clientDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const nodeStyles = {
  name: "ignore-styles",
  setup(build) {
    build.onResolve({ filter: /\.css$/ }, (args) => ({ path: args.path, namespace: "css" }));
    build.onLoad({ filter: /.*/, namespace: "css" }, () => ({ contents: "", loader: "js" }));
  },
};

test("routeGroups splits tasks into 3 clear tiers and quick switch preserves tuning while resetting stale provider protocols", () => {
  const groups = groupRouteTaskTypes([
    "planner", "writer", "review", "light_review", "critical_review",
    "repair", "replan", "state_resolution", "summary", "fact_extraction", "chat",
  ]);
  assert.deepEqual(groups.map((item) => item.id), ["core", "review", "background"]);
  assert.deepEqual(groups[0].taskTypes, ["planner", "writer", "repair", "replan"]);
  assert.deepEqual(groups[1].taskTypes, ["review", "light_review", "critical_review"]);
  assert.deepEqual(groups[2].taskTypes, ["summary", "fact_extraction", "state_resolution", "chat"]);

  const existing = {
    writer: {
      provider: "anthropic",
      model: "claude-sonnet-4",
      temperature: "0.85",
      maxTokens: "12000",
      requestProtocol: "anthropic",
      structuredResponseFormat: "prompt_json",
      reasoningEffort: "",
    },
    summary: {
      provider: "anthropic",
      model: "claude-haiku-4",
      temperature: "0.25",
      maxTokens: "4096",
      requestProtocol: "anthropic",
      structuredResponseFormat: "prompt_json",
      reasoningEffort: "",
    },
  };

  const switched = buildQuickProviderSwitchDrafts({
    targetTaskTypes: ["writer", "summary"],
    getCurrentDraft: (taskType) => existing[taskType],
    provider: "openai",
    primaryModel: "gpt-5",
    lightweightModel: "gpt-5-mini",
    preserveTuning: true,
  });

  assert.equal(switched.writer.provider, "openai");
  assert.equal(switched.writer.model, "gpt-5");
  assert.equal(switched.writer.temperature, "0.85");
  assert.equal(switched.writer.maxTokens, "12000");
  assert.equal(switched.writer.requestProtocol, "auto");
  assert.equal(switched.writer.structuredResponseFormat, "auto");

  assert.equal(switched.summary.provider, "openai");
  assert.equal(switched.summary.model, "gpt-5-mini");
  assert.equal(switched.summary.temperature, "0.25");
  assert.equal(switched.summary.maxTokens, "4096");
  assert.equal(switched.summary.requestProtocol, "auto");

  const clearedTempSwitched = buildQuickProviderSwitchDrafts({
    targetTaskTypes: ["writer", "summary"],
    getCurrentDraft: (taskType) => existing[taskType],
    provider: "openai",
    primaryModel: "gpt-5",
    lightweightModel: "gpt-5-mini",
    preserveTuning: false,
    temperature: "",
    maxTokens: "",
  });
  assert.equal(clearedTempSwitched.writer.temperature, DEFAULT_QUICK_SWITCH_TEMPERATURE);
  assert.equal(clearedTempSwitched.summary.temperature, DEFAULT_QUICK_SWITCH_TEMPERATURE);
  assert.equal(clearedTempSwitched.writer.maxTokens, "");
  assert.equal(clearedTempSwitched.summary.maxTokens, "");

  const whitespaceTempSwitched = buildQuickProviderSwitchDrafts({
    targetTaskTypes: ["writer", "summary"],
    getCurrentDraft: (taskType) => existing[taskType],
    provider: "openai",
    primaryModel: "gpt-5",
    preserveTuning: false,
    temperature: "   ",
    maxTokens: "",
  });
  assert.equal(whitespaceTempSwitched.writer.temperature, "0.7");
  assert.equal(whitespaceTempSwitched.summary.temperature, "0.7");
});

test("ModelRoutesPage supports saving presets, one-click switching to a new provider with preserved tuning, and restoring presets", async () => {
  const dom = new JSDOM("<!doctype html><html><body><main></main></body></html>", { url: "http://localhost/" });
  const restore = [];
  const globals = {
    window: dom.window,
    document: dom.window.document,
    Node: dom.window.Node,
    Element: dom.window.Element,
    HTMLElement: dom.window.HTMLElement,
    HTMLInputElement: dom.window.HTMLInputElement,
    HTMLSelectElement: dom.window.HTMLSelectElement,
    Event: dom.window.Event,
    MouseEvent: dom.window.MouseEvent,
    KeyboardEvent: dom.window.KeyboardEvent,
    localStorage: dom.window.localStorage,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const [key, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    restore.push(() => (old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key]));
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }

  const output = path.join(clientDir, "tests", `.model-routes-presets-${process.pid}.mjs`);
  let cleanup;
  try {
    const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
    await build({
      stdin: {
        resolveDir: clientDir,
        loader: "tsx",
        contents: `
          import React, { act } from "react";
          import { createRoot } from "react-dom/client";
          import { MemoryRouter } from "react-router-dom";
          import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
          import { i18n, setLocale } from "./src/i18n";
          import { apiClient } from "./src/api/client";
          import ModelRoutesPage from "./src/pages/settings/ModelRoutesPage";

          export async function mountPage() {
            await setLocale("zh-CN");
            const calls = [];
            let presets = [];
            let routes = [
              { taskType: "writer", provider: "deepseek", model: "deepseek-reasoner", temperature: 0.85, maxTokens: 8192, requestProtocol: "auto", structuredResponseFormat: "auto", reasoningEffort: null },
              { taskType: "summary", provider: "deepseek", model: "deepseek-chat", temperature: 0.25, maxTokens: null, requestProtocol: "auto", structuredResponseFormat: "auto", reasoningEffort: null },
            ];
            const providers = [
              { provider: "deepseek", displayName: "DeepSeek", isConfigured: true, isActive: true, currentModel: "deepseek-chat", models: ["deepseek-chat", "deepseek-reasoner"] },
              { provider: "openai", displayName: "OpenAI", isConfigured: true, isActive: true, currentModel: "gpt-5", models: ["gpt-5", "gpt-5-mini"] },
            ];

            apiClient.defaults.adapter = async (config) => {
              const body = config.data ? JSON.parse(config.data) : undefined;
              calls.push({ url: config.url, method: config.method, body });
              const ok = (data) => ({ config, status: 200, statusText: "OK", headers: {}, data: { success: true, data } });
              if (config.url === "/settings/api-keys") return ok(providers);
              if (config.url === "/llm/model-routes" && config.method === "get") {
                return ok({ taskTypes: ["writer", "summary"], routes, effectiveRoutes: routes.map((r) => ({ ...r, source: "saved", available: true, missingConfigReasons: [] })), useProviderDefaultOutputLimit: false });
              }
              if (config.url === "/llm/model-routes/batch" && config.method === "put") {
                routes = routes.map((row) => body.routes.find((u) => u.taskType === row.taskType) ?? row);
                return ok(null);
              }
              if (config.url === "/llm/model-routes/presets" && config.method === "get") return ok(presets);
              if (config.url === "/llm/model-routes/presets" && config.method === "post") {
                const created = { id: "preset-1", ...body, createdAt: "2026-12-29T10:00:00Z", updatedAt: "2026-12-29T10:00:00Z" };
                presets = [created, ...presets.filter((p) => p.id !== created.id)];
                return ok(created);
              }
              if (config.url === "/llm/model-routes/presets/preset-1/apply" && config.method === "post") {
                const preset = presets.find((p) => p.id === "preset-1");
                routes = preset.routes;
                return ok({ preset, appliedCount: preset.routes.length });
              }
              if (config.url === "/llm/model-routes/presets/preset-1" && config.method === "delete") {
                presets = presets.filter((p) => p.id !== "preset-1");
                return ok({ deleted: true });
              }
              if (config.url === "/llm/model-routes/presets/missing/apply" && config.method === "post") {
                return Promise.reject({
                  response: {
                    status: 404,
                    data: {
                      success: false,
                      error: "找不到指定的路由方案。",
                      uiMessage: { key: "settingsPages:routePresets.notFound" },
                    },
                  },
                  message: "Request failed with status code 404",
                });
              }
              if (config.url === "/llm/model-routes/connectivity") return ok(null);
              if (config.url === "/llm/structured-fallback") {
                return ok({ enabled: false, provider: "deepseek", model: "deepseek-chat", temperature: 0.2, maxTokens: null, retryCount: 1, requestProtocol: "auto", structuredResponseFormat: "auto", reasoningEffort: null });
              }
              if (config.url === "/llm/model-routes/fallback") {
                return ok({ enabled: false, healthCooldown: { enabled: false, failureThreshold: 2, cooldownMs: 60000 }, chains: {}, coolingDownTargets: [] });
              }
              return ok(null);
            };

            const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity, staleTime: Infinity }, mutations: { retry: false, gcTime: 0 } } });
            const root = createRoot(document.querySelector("main"));
            const flush = (fn) => act(async () => { await fn?.(); await new Promise((r) => setTimeout(r, 25)); });
            await flush(() => root.render(<MemoryRouter><QueryClientProvider client={client}><ModelRoutesPage /></QueryClientProvider></MemoryRouter>));
            await flush();
            return {
              calls,
              flush,
              setLocale,
              t: (key, params) => i18n.t(key, { ns: "settingsPages", ...params }),
              cleanup: async () => { await flush(() => root.unmount()); client.clear(); },
            };
          }
        `,
      },
      bundle: true,
      platform: "node",
      format: "esm",
      packages: "external",
      jsx: "automatic",
      alias: { "@": path.join(clientDir, "src") },
      define: { "import.meta.env": "{}" },
      outfile: output,
      logLevel: "silent",
      plugins: [
        nodeStyles,
        {
          name: "ui-stubs",
          setup(builder) {
            builder.onResolve({ filter: /^react(?:\/jsx-runtime)?$/ }, (args) => ({ path: args.path, external: true }));
            builder.onResolve({ filter: /^@\/components\/ui\/select$/ }, () => ({ path: "select", namespace: "stub" }));
            builder.onResolve({ filter: /^@\/components\/common\/SearchableSelect$/ }, () => ({ path: "search", namespace: "stub" }));
            builder.onResolve({ filter: /^@\/components\/ui\/toast$/ }, () => ({ path: "toast", namespace: "stub" }));
            builder.onLoad({ filter: /.*/, namespace: "stub" }, ({ path: stub }) => ({
              loader: "jsx",
              contents: stub === "select"
                ? 'import React from "react"; export function Select({value,onValueChange,disabled,children}){return <select value={value} disabled={disabled} onChange={e=>onValueChange(e.target.value)}>{children}</select>;} export const SelectTrigger=()=>null,SelectValue=()=>null; export function SelectContent({children}){return <>{children}</>;} export function SelectItem({value,children}){return <option value={value}>{children}</option>;}'
                : stub === "search"
                  ? 'import React from "react"; export default function Search({value,onValueChange,options,placeholder,disabled}){return <select value={value??""} disabled={disabled} onChange={e=>onValueChange(e.target.value)}><option value="">{placeholder}</option>{options.map(o=><option key={o.value} value={o.value}>{o.label??o.value}</option>)}</select>;}'
                  : 'export const toast = { success(){}, error(){}, info(){} };',
            }));
          },
        },
      ],
    });

    const { mountPage } = await import(pathToFileURL(output).href);
    const h = await mountPage();
    cleanup = h.cleanup;

    const btn = (label, scope = document) => {
      const found = [...scope.querySelectorAll("button")].find((el) => el.textContent.trim().startsWith(label));
      assert.ok(found, `Button not found: ${label}`);
      return found;
    };
    const click = (el) => h.flush(() => el.click());
    const type = (el, value) => h.flush(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const select = (el, value) => h.flush(() => {
      el.value = value;
      el.dispatchEvent(new Event("change", { bubbles: true }));
    });

    // 1. Save current DeepSeek setup as a preset
    await click(btn(h.t("routePresets.saveCurrentButton")));
    const nameInput = document.querySelector(`input[aria-label="${h.t("routePresets.nameLabel")}"]`);
    await type(nameInput, "DeepSeek 原配置");
    await click(btn(h.t("routePresets.confirmSaveButton")));
    const savePresetCall = h.calls.find((c) => c.url === "/llm/model-routes/presets" && c.method === "post");
    assert.ok(savePresetCall, "must POST /llm/model-routes/presets");
    assert.equal(savePresetCall.body.name, "DeepSeek 原配置");
    assert.equal(savePresetCall.body.routes.length, 2);

    // 2. Open "按任务分配（5 项）" -> expand collapsible 11-route advanced tools to run quick switch
    await click(btn(h.t("modelManagement.routeSetupMode.tasksTab")));
    const advancedDetails = document.querySelector('[data-testid="advanced-all-routes-details"]');
    assert.ok(advancedDetails, "expected advanced routes details container");
    await h.flush(() => { advancedDetails.open = true; });

    // Quick switch all tasks to OpenAI (gpt-5 primary + gpt-5-mini lightweight) & save directly, preserving temperatures
    const quickCard = [...document.querySelectorAll("h3")].find((el) => el.textContent.includes(h.t("applyAModelToMultipleTasks"))).closest(".bg-card");
    const selects = quickCard.querySelectorAll("select");
    await select(selects[0], "openai");
    await select(selects[1], "gpt-5");
    await select(selects[2], "gpt-5-mini");
    await click(btn(h.t("quickSwitch.applyAndSaveButton", { count: 2 }), quickCard));

    const batchCall = h.calls.find((c) => c.url === "/llm/model-routes/batch" && c.method === "put");
    assert.ok(batchCall, "quick switch & save must PUT /llm/model-routes/batch");
    const writerSaved = batchCall.body.routes.find((r) => r.taskType === "writer");
    const summarySaved = batchCall.body.routes.find((r) => r.taskType === "summary");
    assert.equal(writerSaved.provider, "openai");
    assert.equal(writerSaved.model, "gpt-5");
    assert.equal(writerSaved.temperature, 0.85, "must preserve writer temperature");
    assert.equal(summarySaved.provider, "openai");
    assert.equal(summarySaved.model, "gpt-5-mini");
    assert.equal(summarySaved.temperature, 0.25, "must preserve summary temperature");

    // 2b. Disable preserveTuning, clear temperature input, and verify batch save sends 0.7 (not old temperatures)
    const preserveSwitch = quickCard.querySelector(`button[role="switch"][aria-label="${h.t("quickSwitch.preserveTuningLabel")}"]`);
    assert.ok(preserveSwitch, "preserveTuning switch must exist");
    await click(preserveSwitch);
    assert.equal(preserveSwitch.getAttribute("aria-checked"), "false");
    const tempInput = quickCard.querySelector(`input[aria-label="${h.t("temperature")}"]`);
    assert.ok(tempInput, "temperature input must appear when preserveTuning is off");
    await type(tempInput, "");
    await click(btn(h.t("quickSwitch.applyAndSaveButton", { count: 2 }), quickCard));
    const batchCalls = h.calls.filter((c) => c.url === "/llm/model-routes/batch" && c.method === "put");
    assert.equal(batchCalls.length, 2);
    const clearedBatchCall = batchCalls[1];
    assert.equal(clearedBatchCall.body.routes.find((r) => r.taskType === "writer").temperature, 0.7);
    assert.equal(clearedBatchCall.body.routes.find((r) => r.taskType === "summary").temperature, 0.7);

    // 3. One-click restore saved DeepSeek preset
    const presetsSection = document.querySelector(`section[aria-label="${h.t("routePresets.title")}"]`);
    assert.ok(presetsSection, "expected route presets section");
    await click(btn(h.t("routePresets.applyButton"), presetsSection));
    const applyCall = h.calls.find((c) => c.url === "/llm/model-routes/presets/preset-1/apply" && c.method === "post");
    assert.ok(applyCall, "apply preset must POST /llm/model-routes/presets/:id/apply");

    // 4. Delete preset
    const deleteBtn = document.querySelector(`button[aria-label="${h.t("routePresets.deleteAria", { name: "DeepSeek 原配置" })}"]`);
    assert.ok(deleteBtn);
    await click(deleteBtn);
    const deleteCall = h.calls.find((c) => c.url === "/llm/model-routes/presets/preset-1" && c.method === "delete");
    assert.ok(deleteCall, "delete preset must DELETE /llm/model-routes/presets/:id");
  } finally {
    if (cleanup) await cleanup();
    restore.reverse().forEach((reset) => reset());
    dom.window.close();
    if (fs.existsSync(output)) fs.unlinkSync(output);
  }
});

test("ModelRoutesPage localizes preset mutation errors using uiMessage when locale is en", async () => {
  const dom = new JSDOM("<!doctype html><html><body><main></main></body></html>", { url: "http://localhost/" });
  const restore = [];
  const globals = {
    window: dom.window,
    document: dom.window.document,
    Node: dom.window.Node,
    Element: dom.window.Element,
    HTMLElement: dom.window.HTMLElement,
    HTMLInputElement: dom.window.HTMLInputElement,
    HTMLSelectElement: dom.window.HTMLSelectElement,
    Event: dom.window.Event,
    MouseEvent: dom.window.MouseEvent,
    KeyboardEvent: dom.window.KeyboardEvent,
    localStorage: dom.window.localStorage,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const [key, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    restore.push(() => (old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key]));
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }

  const output = path.join(clientDir, "tests", `.model-routes-i18n-err-${process.pid}.mjs`);
  let cleanup;
  try {
    const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
    await build({
      stdin: {
        resolveDir: clientDir,
        loader: "tsx",
        contents: `
          import React, { act } from "react";
          import { createRoot } from "react-dom/client";
          import { MemoryRouter } from "react-router-dom";
          import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
          import { i18n, setLocale } from "./src/i18n";
          import { apiClient } from "./src/api/client";
          import ModelRoutesPage from "./src/pages/settings/ModelRoutesPage";

          export const toastErrors = [];
          export async function mountPage() {
            await setLocale("en");
            const routes = [
              { taskType: "writer", provider: "deepseek", model: "deepseek-chat", temperature: 0.7, maxTokens: null, requestProtocol: "auto", structuredResponseFormat: "auto", reasoningEffort: null },
            ];
            const providers = [
              { provider: "deepseek", displayName: "DeepSeek", isConfigured: true, isActive: true, currentModel: "deepseek-chat", models: ["deepseek-chat"] },
            ];
            const presets = [
              { id: "preset-missing", name: "Missing", routes, createdAt: "2026-12-29T10:00:00Z", updatedAt: "2026-12-29T10:00:00Z" },
            ];
            apiClient.defaults.adapter = async (config) => {
              const ok = (data) => ({ config, status: 200, statusText: "OK", headers: {}, data: { success: true, data } });
              if (config.url === "/settings/api-keys") return ok(providers);
              if (config.url === "/llm/model-routes" && config.method === "get") {
                return ok({ taskTypes: ["writer"], routes, effectiveRoutes: routes.map((r) => ({ ...r, source: "saved", available: true, missingConfigReasons: [] })), useProviderDefaultOutputLimit: false });
              }
              if (config.url === "/llm/model-routes/presets" && config.method === "get") return ok(presets);
              if (config.url === "/llm/model-routes/presets/preset-missing/apply" && config.method === "post") {
                const err = new Error("找不到指定的路由方案。");
                err.uiMessage = { key: "settingsPages:routePresets.notFound" };
                err.response = {
                  status: 404,
                  data: {
                    success: false,
                    error: "找不到指定的路由方案。",
                    uiMessage: { key: "settingsPages:routePresets.notFound" },
                  },
                };
                throw err;
              }
              if (config.url === "/llm/model-routes/connectivity") return ok(null);
              if (config.url === "/llm/structured-fallback") {
                return ok({ enabled: false, provider: "deepseek", model: "deepseek-chat", temperature: 0.2, maxTokens: null, retryCount: 1, requestProtocol: "auto", structuredResponseFormat: "auto", reasoningEffort: null });
              }
              if (config.url === "/llm/model-routes/fallback") {
                return ok({ enabled: false, healthCooldown: { enabled: false, failureThreshold: 2, cooldownMs: 60000 }, chains: {}, coolingDownTargets: [] });
              }
              return ok(null);
            };
            const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity, staleTime: Infinity }, mutations: { retry: false, gcTime: 0 } } });
            const root = createRoot(document.querySelector("main"));
            const flush = (fn) => act(async () => { await fn?.(); await new Promise((r) => setTimeout(r, 25)); });
            await flush(() => root.render(<MemoryRouter><QueryClientProvider client={client}><ModelRoutesPage /></QueryClientProvider></MemoryRouter>));
            await flush();
            return {
              flush,
              t: (key, params) => i18n.t(key, { ns: "settingsPages", ...params }),
              cleanup: async () => { await flush(() => root.unmount()); await setLocale("zh-CN"); client.clear(); },
            };
          }
        `,
      },
      bundle: true,
      platform: "node",
      format: "esm",
      packages: "external",
      jsx: "automatic",
      alias: { "@": path.join(clientDir, "src") },
      define: { "import.meta.env": "{}" },
      outfile: output,
      logLevel: "silent",
      plugins: [
        nodeStyles,
        {
          name: "ui-stubs-err",
          setup(builder) {
            builder.onResolve({ filter: /^react(?:\/jsx-runtime)?$/ }, (args) => ({ path: args.path, external: true }));
            builder.onResolve({ filter: /^@\/components\/ui\/select$/ }, () => ({ path: "select", namespace: "stub" }));
            builder.onResolve({ filter: /^@\/components\/common\/SearchableSelect$/ }, () => ({ path: "search", namespace: "stub" }));
            builder.onResolve({ filter: /^@\/components\/ui\/toast$/ }, () => ({ path: "toast", namespace: "stub" }));
            builder.onLoad({ filter: /.*/, namespace: "stub" }, ({ path: stub }) => ({
              loader: "jsx",
              contents: stub === "select"
                ? 'import React from "react"; export function Select({value,onValueChange,disabled,children}){return <select value={value} disabled={disabled} onChange={e=>onValueChange(e.target.value)}>{children}</select>;} export const SelectTrigger=()=>null,SelectValue=()=>null; export function SelectContent({children}){return <>{children}</>;} export function SelectItem({value,children}){return <option value={value}>{children}</option>;}'
                : stub === "search"
                  ? 'import React from "react"; export default function Search({value,onValueChange,options,placeholder,disabled}){return <select value={value??""} disabled={disabled} onChange={e=>onValueChange(e.target.value)}><option value="">{placeholder}</option>{options.map(o=><option key={o.value} value={o.value}>{o.label??o.value}</option>)}</select>;}'
                  : 'export const capturedErrors = []; export const toast = { success(){}, error(msg){ capturedErrors.push(msg); globalThis.__modelRoutesCapturedToastErrors?.push(msg); }, info(){} };',
            }));
          },
        },
      ],
    });

    const capturedErrors = [];
    globalThis.__modelRoutesCapturedToastErrors = capturedErrors;
    const { mountPage } = await import(pathToFileURL(output).href);
    const h = await mountPage();
    cleanup = h.cleanup;

    const applyBtn = [...document.querySelectorAll("button")].find((el) => el.textContent.trim().startsWith(h.t("routePresets.applyButton")));
    assert.ok(applyBtn);
    await h.flush(() => applyBtn.click());

    const expectedEn = h.t("routePresets.notFound");
    assert.equal(expectedEn, "The requested route preset could not be found.");
    assert.ok(capturedErrors.includes(expectedEn), `expected localized English toast error, got: ${JSON.stringify(capturedErrors)}`);
    const statusTexts = [...document.querySelectorAll('[role="status"]')].map((el) => el.textContent ?? "");
    assert.ok(statusTexts.some((text) => text.includes(expectedEn)), `expected localized English status text, got: ${JSON.stringify(statusTexts)}`);
  } finally {
    delete globalThis.__modelRoutesCapturedToastErrors;
    if (cleanup) await cleanup();
    restore.reverse().forEach((reset) => reset());
    dom.window.close();
    if (fs.existsSync(output)) fs.unlinkSync(output);
  }
});
