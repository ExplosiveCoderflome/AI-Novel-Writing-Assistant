import test from "node:test";
import assert from "node:assert/strict";
import { mountEnvironment } from "./support/strictComponentHarness.js";

test("title workshop binds suggestions to the source book and confirms a title-only edit", async t => {
  const { require, document, components: c, dom } = await mountEnvironment(t, "http://localhost/titles", [
    "export { default as Panel } from './pages/titles/components/TitleFactoryPanel';",
    "export { toast } from './components/ui/toast';",
    "export { apiClient } from './api/client';",
    "export { useLLMStore } from './store/llmStore';",
  ], { visual: true });
  const { act, createElement: h } = require("react");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  const root = require("react-dom/client").createRoot(document.getElementById("root"));
  const cache = new QueryClient({ defaultOptions: {
    queries: { retry: false, gcTime: 0 },
    mutations: { gcTime: 0 },
  } });
  c.useLLMStore.getState().setSelection({ provider: "deepseek", model: "writer-only", temperature: 0.7 });
  const books = [{ id: "a", title: "甲书" }, { id: "b", title: "乙书" }];
  const success = t.mock.method(c.toast, "success", () => {});
  const requests = [];
  const wait = Promise.withResolvers();
  c.apiClient.defaults.adapter = async config => {
    if (config.method === "get") {
      const data = config.url === "/settings/api-keys"
        ? [{ provider: "kimi", name: "Kimi", isConfigured: true, isActive: true, currentModel: "planner-only" }]
        : config.url === "/llm/model-routes"
          ? { effectiveRoutes: [{ taskType: "planner", provider: "kimi", model: "planner-only" }] }
          : undefined;
      assert.ok(data, "unexpected GET " + config.url);
      return { config, status: 200, headers: {}, data: { success: true, data } };
    }
    requests.push([config.method, config.url, JSON.parse(config.data)]);
    if (requests.length === 1) await wait.promise;
    const data = { titles: [{ title: "梅雨的来信", style: "literary", clickRate: 78, angle: "重逢", reason: "旧友" }] };
    return { config, status: 200, headers: {}, data: { success: true, data } };
  };
  const flush = fn => act(async () => { fn(); await new Promise(resolve => setTimeout(resolve, 20)); });
  const button = text => [...document.querySelectorAll("button")].find(el => el.textContent.trim() === text);
  const click = text => flush(() => button(text).click());
  async function choose(title) {
    await flush(() => document.getElementById("title-factory-novel").dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    const option = [...document.querySelectorAll('[role="option"]')].find(el => el.textContent === title);
    await flush(() => option.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  }
  try {
    await flush(() => root.render(h(QueryClientProvider, { client: cache }, h(c.Panel, { genreTree: [], novels: books }))));
    await choose("甲书");
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set;
    await flush(() => document.querySelectorAll("input[placeholder]").forEach((input, i) => {
      setter.call(input, ["温情", "不写凶案"][i]);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }));
    await click("生成标题");
    assert.match(document.querySelector('[data-testid="active-route-model-pill"]').textContent, /planner-only/);
    for (const key of ["provider", "model", "temperature", "maxTokens"]) {
      assert.equal(requests[0][2][key], undefined, "title requests must not override the planner route: " + key);
    }
    assert.equal(requests[0][2].titleStyle, "温情");
    assert.equal(requests[0][2].titleAvoid, "不写凶案");
    await choose("乙书");
    await flush(() => wait.resolve());
    assert.equal(button("设为本书书名"), undefined);
    assert.equal(success.mock.callCount(), 0, "late results for another book must be silent");
    await click("生成标题");
    assert.equal(requests[1][2].titleAvoid, undefined);
    assert.equal(success.mock.callCount(), 1);
    await flush(() => {
      const style = document.querySelector("input[placeholder]");
      setter.call(style, "含蓄");
      style.dispatchEvent(new Event("input", { bubbles: true }));
    });
    assert.ok(button("设为本书书名"), "editing preferences should preserve previous candidates");
    await click("设为本书书名");
    assert.match(document.querySelector('[role="dialog"]').textContent, /乙书.*梅雨的来信/);
    await click("取消");
    assert.equal(requests.length, 2);
    await click("设为本书书名");
    await flush(() => [...document.querySelectorAll('[role="dialog"] button')].find(el => el.textContent === "设为本书书名").click());
    assert.deepEqual(requests[2], ["put", "/novels/b", { title: "梅雨的来信" }]);
  } finally {
    wait.resolve();
    await act(() => root.unmount());
    cache.clear();
  }
});
