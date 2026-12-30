import test from "node:test";
import assert from "node:assert/strict";
import { setLocale } from "../src/i18n/index.ts";
import {
  formatProviderProtocolLabel,
  getRecommendedTestProtocol,
  hasProviderTestProtocolMismatch,
  inferSuggestedProtocolFromBaseUrl,
  presentProviderTest,
} from "../src/pages/settings/models/providerPresentation.ts";
import { mountEnvironment } from "./support/strictComponentHarness.js";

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
