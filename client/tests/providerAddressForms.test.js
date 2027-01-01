import test from "node:test";
import assert from "node:assert/strict";
import { mountEnvironment } from "./support/strictComponentHarness.js";

for (const [component, buttons] of [
  ["pages/settings/SettingsPage", ["添加厂商", "自定义厂商"]],
  ["components/onboarding/QuickSetupDialog", ["添加第三方厂商"]],
]) {
  test(`provider address: ${component} displays the reason and fills the confirmed URL on retry`, async t => {
    const { require, document, components: c } = await mountEnvironment(t, "http://localhost/settings", [
      `export { default as Form } from './${component}';`,
      "export { apiClient } from './api/client';",
    ], { visual: true });
    const { act, createElement: h } = require("react");
    const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
    const { MemoryRouter } = require("react-router-dom");
    const root = require("react-dom/client").createRoot(document.getElementById("root"));
    const cache = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: 0 } } });
    const requests = [];
    const baseURL = "https://gateway.invalid/";
    const resolvedBaseURL = baseURL + "v1";
    const error = "目标地址返回了网页内容而非 JSON 数据，请检查 API 地址是否缺少 /v1 路径。";
    c.apiClient.defaults.adapter = async config => {
      if (config.method === "get") return { config, status: 200, headers: {}, data: { success: true, data: [] } };
      assert.equal(config.url, "/settings/custom-providers/models");
      requests.push(JSON.parse(config.data).baseURL);
      if (requests.length === 1) {
        throw Object.assign(new Error("HTTP 400"), { config, response: { status: 400, data: { error } } });
      }
      const data = { resolvedBaseURL, models: ["gpt-4o"], defaultModel: "gpt-4o" };
      return { config, status: 200, headers: {}, data: { success: true, data } };
    };
    const flush = fn => act(async () => { fn(); await new Promise(resolve => setTimeout(resolve, 15)); });
    const click = label => flush(() => {
      const button = [...document.querySelectorAll("button")].find(node => node.textContent.includes(label));
      assert.ok(button && !button.disabled, label);
      button.click();
    });
    try {
      const status = { providers: [], readyForCreation: false, readback: { version: "v1", selection: null, routes: [] } };
      await flush(() => root.render(h(MemoryRouter, null, h(QueryClientProvider, { client: cache },
        h(c.Form, { open: true, status, onOpenChange() {} })))));
      for (const label of buttons) await click(label);
      const address = document.querySelector('input[placeholder="https://api.example.com/v1"]');
      assert.ok(address);
      await flush(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(address, baseURL);
        address.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await click("获取模型列表");
      assert.ok(document.body.textContent.includes(error));
      assert.equal(address.value, baseURL);
      await click("获取模型列表");
      assert.deepEqual(requests, [baseURL, baseURL]);
      assert.equal(address.value, resolvedBaseURL);
      assert.ok([...document.querySelectorAll("input")].some(field => field.value === "gpt-4o"));
    } finally {
      await act(() => root.unmount());
      cache.clear();
    }
  });

  test(`provider address: ${component} shows the server auth retry uiMessage inline without generic override`, async t => {
    const { require, document, components: c } = await mountEnvironment(t, "http://localhost/settings", [
      `export { default as Form } from './${component}';`,
      "export { apiClient } from './api/client';",
    ], { visual: true });
    const { act, createElement: h } = require("react");
    const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
    const { MemoryRouter } = require("react-router-dom");
    const root = require("react-dom/client").createRoot(document.getElementById("root"));
    const cache = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: 0 } } });
    const baseURL = "https://gateway.invalid/";
    const detail = "原地址：目标地址返回了网页内容而非 JSON 数据，请检查 API 地址是否缺少 /v1 路径。 已尝试补全 /v1 路径：获取模型列表失败（HTTP 403）。鉴权失败，请检查 API Key 和访问权限。";
    c.apiClient.defaults.adapter = async config => {
      if (config.method === "get") return { config, status: 200, headers: {}, data: { success: true, data: [] } };
      assert.equal(config.url, "/settings/custom-providers/models");
      throw Object.assign(new Error("HTTP 400"), {
        config,
        response: {
          status: 400,
          data: {
            success: false,
            error: detail,
            uiMessage: { key: "serviceErrors:modelEndpointRetryAuth", params: { status: 403 } },
          },
        },
      });
    };
    const flush = fn => act(async () => { fn(); await new Promise(resolve => setTimeout(resolve, 15)); });
    const click = label => flush(() => {
      const button = [...document.querySelectorAll("button")].find(node => node.textContent.includes(label));
      assert.ok(button && !button.disabled, label);
      button.click();
    });
    try {
      const status = { providers: [], readyForCreation: false, readback: { version: "v1", selection: null, routes: [] } };
      await flush(() => root.render(h(MemoryRouter, null, h(QueryClientProvider, { client: cache },
        h(c.Form, { open: true, status, onOpenChange() {} })))));
      for (const label of buttons) await click(label);
      const address = document.querySelector('input[placeholder="https://api.example.com/v1"]');
      assert.ok(address);
      await flush(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(address, baseURL);
        address.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await click("获取模型列表");
      const text = document.body.textContent;
      assert.ok(text.includes("原地址无法获取模型列表，补全 /v1 后鉴权失败（HTTP 403），请检查 API Key 和访问权限。"), text);
      assert.ok(!text.includes("模型服务拒绝访问"), text);
    } finally {
      await act(() => root.unmount());
      cache.clear();
    }
  });

  test(`provider address: ${component} ignores late preview responses after the address changes`, async t => {
    const { require, document, components: c } = await mountEnvironment(t, "http://localhost/settings", [
      `export { default as Form } from './${component}';`,
      "export { apiClient } from './api/client';",
    ], { visual: true });
    const { act, createElement: h } = require("react");
    const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
    const { MemoryRouter } = require("react-router-dom");
    const root = require("react-dom/client").createRoot(document.getElementById("root"));
    const cache = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: 0 } } });
    const pending = [];
    c.apiClient.defaults.adapter = config => {
      if (config.method === "get") return Promise.resolve({ config, status: 200, headers: {}, data: { success: true, data: [] } });
      assert.equal(config.url, "/settings/custom-providers/models");
      return new Promise((resolve, reject) => pending.push({ config, resolve, reject }));
    };
    const flush = fn => act(async () => { fn(); await new Promise(resolve => setTimeout(resolve, 15)); });
    const click = label => flush(() => {
      const button = [...document.querySelectorAll("button")].find(node => node.textContent.includes(label));
      assert.ok(button && !button.disabled, label);
      button.click();
    });
    const setAddress = (address, value) => flush(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(address, value);
      address.dispatchEvent(new Event("input", { bubbles: true }));
    });
    try {
      const status = { providers: [], readyForCreation: false, readback: { version: "v1", selection: null, routes: [] } };
      await flush(() => root.render(h(MemoryRouter, null, h(QueryClientProvider, { client: cache },
        h(c.Form, { open: true, status, onOpenChange() {} })))));
      for (const label of buttons) await click(label);
      const address = document.querySelector('input[placeholder="https://api.example.com/v1"]');
      assert.ok(address);
      const firstURL = "https://first.invalid/";
      await setAddress(address, firstURL);
      await click("获取模型列表");
      assert.equal(pending.length, 1);
      const secondURL = "https://second.invalid/";
      await setAddress(address, secondURL);
      await flush(() => pending[0].resolve({
        config: pending[0].config,
        status: 200,
        headers: {},
        data: { success: true, data: { resolvedBaseURL: firstURL + "v1", models: ["gpt-4o"], defaultModel: "gpt-4o" } },
      }));
      assert.equal(address.value, secondURL);
      assert.ok(!document.body.textContent.includes("gpt-4o"));
      await click("获取模型列表");
      assert.equal(pending.length, 2);
      const thirdURL = "https://third.invalid/";
      await setAddress(address, thirdURL);
      const detail = "原地址：目标地址返回了网页内容而非 JSON 数据，请检查 API 地址是否缺少 /v1 路径。 已尝试补全 /v1 路径：获取模型列表失败（HTTP 403）。鉴权失败，请检查 API Key 和访问权限。";
      await flush(() => pending[1].reject(Object.assign(new Error("HTTP 400"), {
        config: pending[1].config,
        response: {
          status: 400,
          data: {
            success: false,
            error: detail,
            uiMessage: { key: "serviceErrors:modelEndpointRetryAuth", params: { status: 403 } },
          },
        },
      })));
      assert.equal(address.value, thirdURL);
      assert.ok(!document.body.textContent.includes("原地址无法获取模型列表"));
      assert.ok(!document.body.textContent.includes("模型服务拒绝访问"));
    } finally {
      await act(() => root.unmount());
      cache.clear();
    }
  });
}

test("provider address: SettingsPage requires a new key when changing a keyed provider baseURL without blocking keyless custom providers", async t => {
  const { require, document, components: c } = await mountEnvironment(t, "http://localhost/settings", [
    "export { default as Form } from './pages/settings/SettingsPage';",
    "export { apiClient } from './api/client';",
  ], { visual: true });
  const { act, createElement: h } = require("react");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  const { MemoryRouter } = require("react-router-dom");
  const root = require("react-dom/client").createRoot(document.getElementById("root"));
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: 0 } } });
  const providers = [
    {
      provider: "openai",
      kind: "builtin",
      name: "OpenAI",
      currentModel: "gpt-5",
      currentImageModel: null,
      currentBaseURL: "https://api.openai.com/v1",
      currentAuthMode: "bearer",
      requestProtocol: "openai_compatible",
      models: ["gpt-5"],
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
      supportsReasoningEffort: false,
      hiddenModels: [],
      concurrencyLimit: 0,
      requestIntervalMs: 0,
      supportsImageGeneration: false,
    },
    {
      provider: "custom_local",
      kind: "custom",
      name: "Local Relay",
      displayName: "Local Relay",
      currentModel: "qwen3",
      currentImageModel: null,
      currentBaseURL: "http://127.0.0.1:8080/v1",
      currentAuthMode: "none",
      requestProtocol: "openai_compatible",
      models: ["qwen3"],
      imageModels: [],
      defaultModel: "qwen3",
      defaultImageModel: null,
      defaultBaseURL: "http://127.0.0.1:8080/v1",
      requiresApiKey: false,
      hasApiKey: false,
      isConfigured: true,
      isActive: true,
      reasoningEnabled: false,
      reasoningEffort: null,
      supportsReasoningEffort: false,
      hiddenModels: [],
      concurrencyLimit: 0,
      requestIntervalMs: 0,
      supportsImageGeneration: false,
    },
  ];
  c.apiClient.defaults.adapter = async config => {
    if (config.url === "/settings/api-keys") {
      return { config, status: 200, headers: {}, data: { success: true, data: providers } };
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
  const flush = fn => act(async () => { fn?.(); await new Promise(resolve => setTimeout(resolve, 30)); });
  const setValue = (input, value) => flush(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const getDetailButton = label => {
    const detail = document.querySelector('[data-testid="provider-detail-workspace"]');
    assert.ok(detail, "detail workspace should be open");
    return [...detail.querySelectorAll("button")].find(node => node.textContent.trim() === label);
  };
  const openConfigByName = name => flush(() => {
    const heading = [...document.querySelectorAll("*")].find(node => node.children.length === 0 && node.textContent.trim() === name);
    assert.ok(heading, `${name} should render (body: ${document.body.textContent})`);
    let container = heading.parentElement;
    let configButton = null;
    while (container && !configButton) {
      configButton = [...container.querySelectorAll("button")].find(
        btn => btn.textContent.includes("配置连接") || btn.textContent.includes("管理连接"),
      );
      container = container.parentElement;
    }
    assert.ok(configButton, `config button for ${name}`);
    configButton.click();
  });
  try {
    await flush(() => root.render(h(MemoryRouter, null, h(QueryClientProvider, { client: cache }, h(c.Form)))));
    await flush();
    await openConfigByName("OpenAI");
    const urlInput = document.querySelector('[data-testid="provider-detail-workspace"] input[placeholder="https://api.openai.com/v1"]');
    const keyInput = document.querySelector('[data-testid="provider-detail-workspace"] input[type="password"]');
    assert.ok(urlInput && keyInput);
    assert.equal(getDetailButton("保存")?.disabled, false);
    assert.equal(getDetailButton("测试连接")?.disabled, false);

    await setValue(urlInput, "https://other.example.com/v1");
    assert.ok(document.querySelector('[data-testid="provider-detail-workspace"]').textContent.includes("修改接口地址（baseURL）时必须重新输入 API Key"));
    assert.equal(getDetailButton("保存")?.disabled, true);
    assert.equal(getDetailButton("测试连接")?.disabled, true);

    await setValue(keyInput, "sk-new-key");
    assert.ok(!document.querySelector('[data-testid="provider-detail-workspace"]').textContent.includes("修改接口地址（baseURL）时必须重新输入 API Key"));
    assert.equal(getDetailButton("保存")?.disabled, false);
    assert.equal(getDetailButton("测试连接")?.disabled, false);

    // Close detail workspace by pressing Escape and verify keyless custom provider is not blocked.
    await flush(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    await openConfigByName("Local Relay");
    const customUrlInput = document.querySelector('[data-testid="provider-detail-workspace"] input[placeholder="http://127.0.0.1:8080/v1"]');
    assert.ok(customUrlInput);
    await setValue(customUrlInput, "http://127.0.0.1:9090/v1");
    assert.ok(!document.querySelector('[data-testid="provider-detail-workspace"]').textContent.includes("修改接口地址（baseURL）时必须重新输入 API Key"));
    assert.equal(getDetailButton("保存")?.disabled, false);
    assert.equal(getDetailButton("测试连接")?.disabled, false);
  } finally {
    await act(() => root.unmount());
    cache.clear();
  }
});
