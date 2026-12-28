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
