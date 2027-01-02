import test from "node:test";
import assert from "node:assert/strict";
import { mountEnvironment } from "./support/strictComponentHarness.js";

test("world wizard passes the selected genre to both steps and excludes unchecked properties", async t => {
  const { require, document, components, dom } = await mountEnvironment(t, "http://localhost/worlds", [
    "export { default as Wizard } from './pages/worlds/WorldGenerator';",
    "export { apiClient } from './api/client';",
    "export { useLLMStore } from './store/llmStore';",
  ], { visual: true });
  const { act, createElement: h } = require("react");
  const { MemoryRouter } = require("react-router-dom");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  const root = require("react-dom/client").createRoot(document.getElementById("root"));
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { gcTime: 0 } } });
  components.useLLMStore.getState().setSelection({ provider: "deepseek", model: "writer-only" });
  let analysis, skeleton;
  components.apiClient.defaults.adapter = async config => {
    if (config.url === "/worlds/skeleton/generate") skeleton = JSON.parse(config.data);
    const data = config.url === "/genres" ? [{ id: "child", name: "旧城", children: [] }] : skeleton ? null : [];
    return { config, status: 200, headers: {}, data: { success: true, data } };
  };
  t.mock.method(globalThis, "fetch", async (_, init) => {
    analysis = JSON.parse(init.body);
    const fullContent = JSON.stringify({
      conceptCard: { summary: "雨季的邮局", templateKey: "custom", worldType: "都市" },
      propertyOptions: ["邮路", "魔法"].map(name => ({ id: name, name, targetLayer: "society", description: name })),
    });
    return new Response("data: " + JSON.stringify({ type: "done", fullContent }) + "\n\n");
  });
  const flush = fn => act(async () => { fn(); await new Promise(resolve => setTimeout(resolve, 25)); });
  const key = node => flush(() => node.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  const button = text => [...document.querySelectorAll("button")].find(node => node.textContent.trim() === text);
  const type = (node, text) => flush(() => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, "value").set.call(node, text);
    node.dispatchEvent(new Event("input", { bubbles: true }));
  });
  try {
    await flush(() => root.render(h(QueryClientProvider, { client: cache }, h(MemoryRouter, null, h(components.Wizard)))));
    await flush(() => {});
    await key(button("请选择题材基底"));
    await key([...document.querySelectorAll('[role="option"]')].find(node => node.textContent === "旧城"));
    await type(document.querySelector("textarea"), "梅雨季的信");
    await flush(() => button("生成概念卡与属性选项").click());
    assert.equal(analysis.genreId, "child");
    const options = document.querySelectorAll('fieldset input[type="checkbox"]');
    assert.equal(options.length, 2);
    await flush(() => options[1].click());
    await type(document.querySelector('textarea[aria-label="邮路"]'), "只在城内");
    await flush(() => button("生成世界骨架").click());
    assert.equal(skeleton.genreId, "child");
    for (const request of [analysis, skeleton]) {
      assert.equal(request.provider, undefined);
      assert.equal(request.model, undefined);
    }
    assert.deepEqual(skeleton.blueprint.propertySelections.map(p => [p.name, p.detail]), [["邮路", "只在城内"]]);
  } finally {
    await act(() => root.unmount());
    cache.clear();
  }
});
