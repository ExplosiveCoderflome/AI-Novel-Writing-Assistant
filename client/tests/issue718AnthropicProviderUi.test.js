import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { presentApiError, setLocale } from "../src/i18n/index.ts";
import {
  formatProviderProtocolLabel,
  getRecommendedTestProtocol,
  hasProviderTestProtocolMismatch,
  inferSuggestedProtocolFromBaseUrl,
  presentProviderTest,
} from "../src/pages/settings/models/providerPresentation.ts";
import { formatConnectivityStatus } from "../src/pages/settings/models/routes/presentation/index.ts";
import {
  getStructuredResponseFormatOptions,
  resolveEffectiveRouteProtocol,
} from "../src/pages/settings/modelRoutes.utils.ts";
import { mountEnvironment } from "./support/strictComponentHarness.js";

const { JSDOM } = createRequire(new URL("../../site/package.json", import.meta.url))("jsdom");
const clientDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("issue718 provider presentation infers anthropic URLs and warns on protocol mismatch in zh-CN and en", async (t) => {
  t.after(() => setLocale("zh-CN"));

  assert.equal(inferSuggestedProtocolFromBaseUrl("https://api.deepseek.com/anthropic"), "anthropic");
  assert.equal(inferSuggestedProtocolFromBaseUrl("https://api.deepseek.com/anthropic/v1/messages"), "anthropic");
  assert.equal(inferSuggestedProtocolFromBaseUrl("https://api.anthropic.com/v1"), "anthropic");
  assert.equal(inferSuggestedProtocolFromBaseUrl("https://api.deepseek.com/v1"), null);
  assert.equal(inferSuggestedProtocolFromBaseUrl("not-a-url"), null);

  const mismatch = {
    response: {
      success: true,
      data: {
        success: true,
        model: "deepseek-chat",
        latency: 48,
        requestProtocol: "anthropic",
        testedProtocol: "openai_compatible",
        recommendedProtocol: "anthropic",
        protocolMismatch: true,
        configuredProtocolError: "404 Not Found",
        plain: { ok: true, latency: 20, error: null, requestProtocol: "anthropic" },
        structured: {
          ok: true,
          latency: 28,
          error: null,
          requestProtocol: "anthropic",
          strategy: "prompt_json",
          reasoningForcedOff: false,
          fallbackAvailable: false,
          fallbackUsed: false,
          errorCategory: null,
          nativeJsonObject: false,
          nativeJsonSchema: false,
          profileFamily: "anthropic",
        },
      },
    },
  };

  assert.equal(getRecommendedTestProtocol(mismatch), "anthropic");
  assert.equal(hasProviderTestProtocolMismatch(mismatch), true);

  await setLocale("zh-CN");
  assert.equal(formatProviderProtocolLabel("anthropic"), "Anthropic");
  const zh = presentProviderTest(mismatch);
  assert.match(zh, /OpenAI 兼容/);
  assert.match(zh, /Anthropic/);
  assert.match(zh, /404/);

  await setLocale("en");
  const en = presentProviderTest(mismatch);
  assert.match(en, /OpenAI-compatible/);
  assert.match(en, /Anthropic/);
  assert.match(en, /404/);
});

test("issue718 SettingsPage exposes Anthropic protocol, auto-detects /anthropic, and switches on mismatch", async (t) => {
  const { require, document, components: c } = await mountEnvironment(t, "http://localhost/settings", [
    "export { default as Form } from './pages/settings/SettingsPage';",
    "export { apiClient } from './api/client';",
  ], { visual: true });
  const { act, createElement: h } = require("react");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  const { MemoryRouter } = require("react-router-dom");
  const root = require("react-dom/client").createRoot(document.getElementById("root"));
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: 0 } } });
  const savedPayloads = [];
  const providers = [
    {
      provider: "deepseek",
      kind: "builtin",
      name: "DeepSeek",
      currentModel: "deepseek-chat",
      currentImageModel: null,
      currentBaseURL: "https://api.deepseek.com/anthropic",
      currentAuthMode: "bearer",
      requestProtocol: "openai_compatible",
      models: ["deepseek-chat"],
      imageModels: [],
      defaultModel: "deepseek-chat",
      defaultImageModel: null,
      defaultBaseURL: "https://api.deepseek.com/v1",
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
  c.apiClient.defaults.adapter = async (config) => {
    if (config.url === "/settings/api-keys" && config.method === "get") {
      return { config, status: 200, headers: {}, data: { success: true, data: providers } };
    }
    if (config.url === "/settings/api-keys/deepseek" && config.method === "put") {
      const payload = JSON.parse(config.data);
      savedPayloads.push(payload);
      providers[0] = { ...providers[0], requestProtocol: payload.requestProtocol ?? providers[0].requestProtocol };
      return { config, status: 200, headers: {}, data: { success: true, data: { ...providers[0] } } };
    }
    if (config.url === "/llm/test" && config.method === "post") {
      return {
        config,
        status: 200,
        headers: {},
        data: {
          success: true,
          data: {
            success: true,
            model: "deepseek-chat",
            latency: 40,
            requestProtocol: "anthropic",
            testedProtocol: "openai_compatible",
            recommendedProtocol: "anthropic",
            protocolMismatch: true,
            configuredProtocolError: "404 Not Found",
            plain: { ok: true, latency: 18, error: null, requestProtocol: "anthropic" },
            structured: {
              ok: true,
              latency: 22,
              error: null,
              requestProtocol: "anthropic",
              strategy: "prompt_json",
              reasoningForcedOff: false,
              fallbackAvailable: false,
              fallbackUsed: false,
              errorCategory: null,
              nativeJsonObject: false,
              nativeJsonSchema: false,
              profileFamily: "anthropic",
            },
          },
        },
      };
    }
    if (config.url?.startsWith("/settings/model-compat/")) {
      return {
        config,
        status: 200,
        headers: {},
        data: {
          success: true,
          data: {
            profile: {
              structuredModes: ["prompt_only"],
              failedModes: [],
              thinkingToggle: { supported: false, control: "none", effort: false },
              source: "builtin_default",
            },
            status: { state: "idle" },
            autoProbe: false,
          },
        },
      };
    }
    return { config, status: 200, headers: {}, data: { success: true, data: [] } };
  };
  const flush = (fn) => act(async () => { fn?.(); await new Promise((resolve) => setTimeout(resolve, 35)); });
  try {
    await flush(() => root.render(h(MemoryRouter, null, h(QueryClientProvider, { client: cache }, h(c.Form)))));
    await flush();

    // Test on card triggers mismatch warning + 1-click switch & save.
    const testBtn = [...document.querySelectorAll("button")].find((node) => node.textContent?.includes("测试连接"));
    assert.ok(testBtn);
    await flush(() => testBtn.click());
    assert.ok(document.body.textContent.includes("404"), document.body.textContent);
    const switchAndSaveBtn = [...document.querySelectorAll("button")].find((node) => node.textContent?.includes("切换为 Anthropic 并保存"));
    assert.ok(switchAndSaveBtn, "1-click switch and save button should render");
    await flush(() => switchAndSaveBtn.click());
    assert.equal(savedPayloads.length, 1);
    assert.equal(savedPayloads[0].requestProtocol, "anthropic");
    assert.ok(document.body.textContent.includes("DeepSeek 的请求协议已切换为 Anthropic。"), document.body.textContent);
    assert.ok(!document.body.textContent.includes("OpenAI Chat Completions"), document.body.textContent);

    // Switch back to openai_compatible + /anthropic URL to verify inline dialog hint and clearing stale results.
    providers[0] = { ...providers[0], requestProtocol: "openai_compatible" };
    await flush(() => cache.invalidateQueries());
    const configBtn = [...document.querySelectorAll("button")].find((node) => node.textContent?.includes("配置连接"));
    assert.ok(configBtn);
    await flush(() => configBtn.click());
    const dialog = document.querySelector('[role="dialog"]');
    assert.ok(dialog);
    assert.ok(dialog.textContent.includes("Anthropic 兼容（/v1/messages）"), dialog.textContent);
    assert.ok(dialog.textContent.includes("看起来是 Anthropic 兼容路径"), dialog.textContent);

    // Test inside dialog, then edit baseURL -> stale dialog test result clears.
    const dialogTestBtn = [...dialog.querySelectorAll("button")].find((node) => node.textContent?.includes("测试连接"));
    assert.ok(dialogTestBtn);
    await flush(() => dialogTestBtn.click());
    assert.ok(dialog.textContent.includes("404"), dialog.textContent);
    const urlInput = [...dialog.querySelectorAll("input")].find((node) => node.value === "https://api.deepseek.com/anthropic");
    assert.ok(urlInput);
    const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    await flush(() => {
      nativeSetter.call(urlInput, "https://api.deepseek.com/v1");
      urlInput.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
    assert.ok(!dialog.textContent.includes("结构化正常"), "changing baseURL should clear stale dialog test result");

    // Re-test on card, open dialog, save -> stale card test result clears.
    const closeBtn = [...dialog.querySelectorAll("button")].find((node) => node.textContent?.includes("Close") || node.getAttribute("aria-label") === "Close" || node.getAttribute("aria-label") === "关闭");
    if (closeBtn) await flush(() => closeBtn.click());
    await flush(() => {
      const cardTestBtn = [...document.querySelectorAll("button")].find((node) => node.textContent?.includes("测试连接"));
      cardTestBtn?.click();
    });
    assert.ok(document.body.textContent.includes("404"));
    const openAgainBtn = [...document.querySelectorAll("button")].find((node) => node.textContent?.includes("配置连接"));
    await flush(() => openAgainBtn.click());
    const dialogAgain = document.querySelector('[role="dialog"]');
    const saveBtn = [...dialogAgain.querySelectorAll("button")].find((node) => node.textContent?.trim() === "保存");
    assert.ok(saveBtn);
    await flush(() => saveBtn.click());
    assert.ok(!document.body.textContent.includes("当前配置的「OpenAI 兼容」协议测试失败"), "saving from dialog should clear stale card test result");
  } finally {
    await act(() => root.unmount());
    cache.clear();
  }
});

test("issue718 route utils resolve effective protocol and structured format options for auto routes", () => {
  const anthropicDeepseek = { provider: "deepseek", requestProtocol: "anthropic" };
  const openaiCompatibleDeepseek = { provider: "deepseek", requestProtocol: "openai_compatible" };

  assert.equal(resolveEffectiveRouteProtocol("auto", anthropicDeepseek, "deepseek"), "anthropic");
  assert.equal(resolveEffectiveRouteProtocol("openai_compatible", anthropicDeepseek, "deepseek"), "openai_compatible");
  assert.equal(resolveEffectiveRouteProtocol("auto", undefined, "anthropic"), "anthropic");
  assert.equal(resolveEffectiveRouteProtocol("auto", openaiCompatibleDeepseek, "deepseek"), "openai_compatible");
  assert.equal(resolveEffectiveRouteProtocol("auto", undefined, "deepseek"), "auto");

  assert.deepEqual(
    getStructuredResponseFormatOptions("auto", anthropicDeepseek, "deepseek"),
    ["prompt_json"],
  );
  assert.deepEqual(
    getStructuredResponseFormatOptions("openai_compatible", anthropicDeepseek, "deepseek"),
    ["auto", "json_schema", "json_object", "tool_calling", "prompt_json"],
  );
  assert.deepEqual(
    getStructuredResponseFormatOptions("auto", undefined, "anthropic"),
    ["prompt_json"],
  );
  assert.deepEqual(
    getStructuredResponseFormatOptions("anthropic"),
    ["prompt_json"],
  );
  assert.deepEqual(
    getStructuredResponseFormatOptions("auto", openaiCompatibleDeepseek, "deepseek"),
    ["auto", "json_schema", "json_object", "tool_calling", "prompt_json"],
  );
});

test("issue718 ModelRouteRow and ModelRouteFields follow provider effectiveProtocol when draft protocol is auto", async () => {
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

  const output = path.join(clientDir, "tests", `.issue718-route-forms-${process.pid}.mjs`);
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
          import { i18n, setLocale } from "./src/i18n";
          import ModelRouteFields from "./src/pages/settings/ModelRouteFields";
          import { ModelRouteRow } from "./src/pages/settings/models/routes/ModelRouteRow";

          export async function mountForms() {
            await setLocale("zh-CN");
            const providerConfigs = [
              {
                provider: "deepseek",
                kind: "builtin",
                name: "DeepSeek",
                displayName: "DeepSeek",
                currentModel: "deepseek-chat",
                currentBaseURL: "https://api.deepseek.com/anthropic",
                requestProtocol: "anthropic",
                models: ["deepseek-chat"],
                isConfigured: true,
                isActive: true,
              },
              {
                provider: "openai",
                kind: "builtin",
                name: "OpenAI",
                displayName: "OpenAI",
                currentModel: "gpt-5",
                currentBaseURL: "https://api.openai.com/v1",
                requestProtocol: "openai_compatible",
                models: ["gpt-5"],
                isConfigured: true,
                isActive: true,
              },
            ];
            const draft = {
              provider: "deepseek",
              model: "deepseek-chat",
              temperature: "0.7",
              maxTokens: "",
              requestProtocol: "auto",
              structuredResponseFormat: "auto",
              reasoningEffort: "high",
            };
            const fieldPatches = [];
            const rowPatches = [];
            const root = createRoot(document.querySelector("main"));
            const flush = (fn) => act(async () => { await fn?.(); await new Promise((r) => setTimeout(r, 20)); });
            await flush(() => root.render(
              <div>
                <section data-testid="fields">
                  <ModelRouteFields
                    draft={draft}
                    providerConfigs={providerConfigs}
                    providerOptions={["deepseek", "openai"]}
                    onPatch={(patch) => fieldPatches.push(patch)}
                    temperaturePlaceholder="0.7"
                    maxTokensPlaceholder=""
                    modelEmptyText="empty"
                    manualModelPlaceholder=""
                    useProviderDefaultOutputLimit
                  />
                </section>
                <section data-testid="row">
                  <ModelRouteRow
                    taskType="planner"
                    title="故事规划"
                    description="规划"
                    draft={draft}
                    defaultTemperature={0.3}
                    useProviderDefaultOutputLimit
                    providerConfigs={providerConfigs}
                    providerOptions={["deepseek", "openai"]}
                    providerName="DeepSeek"
                    isUsingDefaultRoute={false}
                    isDirty={false}
                    isSaving={false}
                    connectivityState="idle"
                    matchesTest={false}
                    justCheckedDefault={false}
                    renderPreflight={() => null}
                    onPatch={(patch) => rowPatches.push(patch)}
                    onSave={() => {}}
                  />
                </section>
              </div>
            ));
            // Switch draft to openai first so we can verify switching back to deepseek (anthropic) resets fields.
            const rerenderWithOpenAI = () => flush(() => root.render(
              <div>
                <section data-testid="fields">
                  <ModelRouteFields
                    draft={{ ...draft, provider: "openai", model: "gpt-5" }}
                    providerConfigs={providerConfigs}
                    providerOptions={["deepseek", "openai"]}
                    onPatch={(patch) => fieldPatches.push(patch)}
                    temperaturePlaceholder="0.7"
                    maxTokensPlaceholder=""
                    modelEmptyText="empty"
                    manualModelPlaceholder=""
                    useProviderDefaultOutputLimit
                  />
                </section>
                <section data-testid="row">
                  <ModelRouteRow
                    taskType="planner"
                    title="故事规划"
                    description="规划"
                    draft={{ ...draft, provider: "openai", model: "gpt-5" }}
                    defaultTemperature={0.3}
                    useProviderDefaultOutputLimit
                    providerConfigs={providerConfigs}
                    providerOptions={["deepseek", "openai"]}
                    providerName="OpenAI"
                    isUsingDefaultRoute={false}
                    isDirty={false}
                    isSaving={false}
                    connectivityState="idle"
                    matchesTest={false}
                    justCheckedDefault={false}
                    renderPreflight={() => null}
                    onPatch={(patch) => rowPatches.push(patch)}
                    onSave={() => {}}
                  />
                </section>
              </div>
            ));
            return {
              fieldPatches,
              rowPatches,
              flush,
              rerenderWithOpenAI,
              t: (key) => i18n.t(key, { ns: "settingsPages" }),
              cleanup: async () => { await flush(() => root.unmount()); },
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
        {
          name: "ignore-styles",
          setup(builder) {
            builder.onResolve({ filter: /\.css$/ }, (args) => ({ path: args.path, namespace: "css" }));
            builder.onLoad({ filter: /.*/, namespace: "css" }, () => ({ contents: "", loader: "js" }));
          },
        },
        {
          name: "ui-stubs-718",
          setup(builder) {
            builder.onResolve({ filter: /^react(?:\/jsx-runtime)?$/ }, (args) => ({ path: args.path, external: true }));
            builder.onResolve({ filter: /^@\/components\/ui\/select$/ }, () => ({ path: "select", namespace: "stub" }));
            builder.onResolve({ filter: /^@\/components\/common\/SearchableSelect$/ }, () => ({ path: "search", namespace: "stub" }));
            builder.onLoad({ filter: /.*/, namespace: "stub" }, ({ path: stub }) => ({
              loader: "jsx",
              contents: stub === "select"
                ? 'import React from "react"; export function Select({value,onValueChange,disabled,children}){return <select value={value} disabled={disabled} onChange={e=>onValueChange(e.target.value)}>{children}</select>;} export const SelectTrigger=()=>null,SelectValue=()=>null; export function SelectContent({children}){return <>{children}</>;} export function SelectItem({value,children}){return <option value={value}>{children}</option>;}'
                : 'import React from "react"; export default function Search({value,onValueChange,options,placeholder,disabled}){return <select value={value??""} disabled={disabled} onChange={e=>onValueChange(e.target.value)}><option value="">{placeholder}</option>{options.map(o=><option key={o.value} value={o.value}>{o.label??o.value}</option>)}</select>;}',
            }));
          },
        },
      ],
    });

    const { mountForms } = await import(pathToFileURL(output).href);
    const h = await mountForms();
    cleanup = h.cleanup;

    // 1. ModelRouteFields with draft.requestProtocol="auto" and provider.requestProtocol="anthropic"
    const fieldsEl = document.querySelector('[data-testid="fields"]');
    const fieldSelects = fieldsEl.querySelectorAll("select");
    // [0]=provider, [1]=model, [2]=requestProtocol, [3]=structuredResponseFormat, [4]=reasoningEffort
    assert.equal(fieldSelects[3].value, "prompt_json");
    assert.deepEqual([...fieldSelects[3].querySelectorAll("option")].map((opt) => opt.value), ["prompt_json"]);
    assert.equal(fieldSelects[4].disabled, true);
    assert.ok(
      !fieldsEl.textContent.includes(h.t("routesProviderDefaultOutputFieldHelp")),
      "ModelRouteFields must not show provider-default output limit help for effective Anthropic protocol",
    );

    // 2. Expand ModelRouteRow and verify same constraints
    const rowEl = document.querySelector('[data-testid="row"]');
    const expandBtn = [...rowEl.querySelectorAll("button")].find((el) => el.getAttribute("aria-expanded") !== null);
    assert.ok(expandBtn);
    await h.flush(() => expandBtn.click());
    const rowSelects = rowEl.querySelectorAll("select");
    // [0]=provider, [1]=model, [2]=requestProtocol, [3]=structuredResponseFormat, [4]=reasoningEffort
    assert.equal(rowSelects[3].value, "prompt_json");
    assert.deepEqual([...rowSelects[3].querySelectorAll("option")].map((opt) => opt.value), ["prompt_json"]);
    assert.equal(rowSelects[4].disabled, true);
    assert.ok(
      !rowEl.textContent.includes(h.t("routesProviderDefaultOutputFieldHelp")),
      "ModelRouteRow must not show provider-default output limit help for effective Anthropic protocol",
    );

    // 3. Switching provider from OpenAI to Anthropic-configured DeepSeek resets format & reasoningEffort
    await h.rerenderWithOpenAI();
    const fieldsAfter = document.querySelector('[data-testid="fields"]').querySelectorAll("select");
    const rowAfter = document.querySelector('[data-testid="row"]').querySelectorAll("select");
    await h.flush(() => {
      fieldsAfter[0].value = "deepseek";
      fieldsAfter[0].dispatchEvent(new window.Event("change", { bubbles: true }));
      rowAfter[0].value = "deepseek";
      rowAfter[0].dispatchEvent(new window.Event("change", { bubbles: true }));
    });
    assert.equal(h.fieldPatches.at(-1).structuredResponseFormat, "prompt_json");
    assert.equal(h.fieldPatches.at(-1).reasoningEffort, "");
    assert.equal(h.rowPatches.at(-1).structuredResponseFormat, "prompt_json");
    assert.equal(h.rowPatches.at(-1).reasoningEffort, "");
  } finally {
    if (cleanup) await cleanup();
    restore.reverse().forEach((reset) => reset());
    dom.window.close();
    if (fs.existsSync(output)) fs.unlinkSync(output);
  }
});

test("issue718 connectivity diagnostic hints render bilingually across presentApiError, presentProviderTest, and formatConnectivityStatus", async (t) => {
  t.after(() => setLocale("zh-CN"));

  const cjk = /[\u4e00-\u9fff]/;
  const anthropicHintMsg = {
    key: "serviceErrors:connectivityResponsesOnAnthropicUrl",
    fallback: "当前接口地址看起来是 Anthropic 兼容路径，不支持 Responses API（/v1/responses）。建议将请求协议切换为「Anthropic 兼容（/v1/messages）」。",
  };
  const genericResponsesHintMsg = {
    key: "serviceErrors:connectivityResponsesUnsupported",
    fallback: "当前接口地址似乎不支持 Responses API（/v1/responses）。建议将请求协议切回「OpenAI 兼容（Chat Completions）」，或确认基础地址填写到 /v1。",
  };
  const effortHintMsg = {
    key: "serviceErrors:connectivityReasoningEffortUnsupported",
    params: { effort: "high" },
    fallback: "当前模型或中转不支持思考强度参数（high）。",
  };

  // zh-CN assertions
  await setLocale("zh-CN");
  assert.match(
    presentApiError(400, { error: anthropicHintMsg.fallback, uiMessage: anthropicHintMsg }).title,
    /Anthropic 兼容（\/v1\/messages）/,
  );
  assert.match(
    presentApiError(400, { error: genericResponsesHintMsg.fallback, uiMessage: genericResponsesHintMsg }).title,
    /OpenAI 兼容（Chat Completions）/,
  );
  assert.match(
    presentApiError(400, { error: effortHintMsg.fallback, uiMessage: effortHintMsg }).title,
    /思考强度参数（high）/,
  );

  // en assertions (no CJK characters leaked)
  await setLocale("en");
  for (const [uiMessage, expectedPattern] of [
    [anthropicHintMsg, /Anthropic-compatible \(\/v1\/messages\)/],
    [genericResponsesHintMsg, /OpenAI-compatible \(Chat Completions\)/],
    [effortHintMsg, /reasoning effort parameter \(high\)/],
  ]) {
    const presented = presentApiError(400, { error: uiMessage.fallback, uiMessage });
    assert.match(presented.title, expectedPattern);
    assert.doesNotMatch(presented.title, cjk);
  }

  // presentProviderTest with Error carrying uiMessage
  const errorWithDescriptor = Object.assign(new Error(anthropicHintMsg.fallback), {
    status: 400,
    uiMessage: anthropicHintMsg,
  });
  await setLocale("zh-CN");
  assert.match(presentProviderTest({ error: errorWithDescriptor }), /Anthropic 兼容（\/v1\/messages）/);
  await setLocale("en");
  const enTestError = presentProviderTest({ error: errorWithDescriptor });
  assert.match(enTestError, /Anthropic-compatible \(\/v1\/messages\)/);
  assert.doesNotMatch(enTestError, cjk);

  // presentProviderTest with partial response carrying plain & structured errorUiMessage
  const partialResponse = {
    response: {
      success: true,
      data: {
        success: false,
        model: "deepseek-chat",
        latency: null,
        requestProtocol: "openai_responses",
        plain: {
          ok: false,
          latency: null,
          error: anthropicHintMsg.fallback,
          errorUiMessage: anthropicHintMsg,
          requestProtocol: "openai_responses",
        },
        structured: {
          ok: false,
          latency: null,
          error: effortHintMsg.fallback,
          errorUiMessage: effortHintMsg,
          requestProtocol: "openai_compatible",
          strategy: null,
          reasoningForcedOff: false,
          fallbackAvailable: false,
          fallbackUsed: false,
          errorCategory: "transport_error",
          nativeJsonObject: false,
          nativeJsonSchema: false,
          profileFamily: null,
        },
      },
    },
  };
  await setLocale("zh-CN");
  const zhPartial = presentProviderTest(partialResponse);
  assert.match(zhPartial, /Anthropic 兼容（\/v1\/messages）/);
  assert.match(zhPartial, /思考强度参数（high）/);
  await setLocale("en");
  const enPartial = presentProviderTest(partialResponse);
  assert.match(enPartial, /Anthropic-compatible \(\/v1\/messages\)/);
  assert.match(enPartial, /reasoning effort parameter \(high\)/);
  assert.doesNotMatch(enPartial, cjk);

  // formatConnectivityStatus renders localized plain and structured errors
  const routeStatus = {
    taskType: "planner",
    testedProtocol: "openai_responses",
    testedFormat: "auto",
    testedReasoningEffort: null,
    recommendation: null,
    provider: "deepseek",
    model: "deepseek-chat",
    ok: false,
    latency: null,
    error: anthropicHintMsg.fallback,
    errorUiMessage: anthropicHintMsg,
    requestProtocol: "openai_responses",
    plain: partialResponse.response.data.plain,
    structured: partialResponse.response.data.structured,
  };
  await setLocale("zh-CN");
  const zhRoute = formatConnectivityStatus(routeStatus);
  assert.match(zhRoute, /Anthropic 兼容（\/v1\/messages）/);
  assert.match(zhRoute, /思考强度参数（high）/);
  await setLocale("en");
  const enRoute = formatConnectivityStatus(routeStatus);
  assert.match(enRoute, /Anthropic-compatible \(\/v1\/messages\)/);
  assert.match(enRoute, /reasoning effort parameter \(high\)/);
  assert.doesNotMatch(enRoute, cjk);
});
