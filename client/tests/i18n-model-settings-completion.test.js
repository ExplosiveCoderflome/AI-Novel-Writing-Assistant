import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { unlink } from "node:fs/promises";
import { nodeStyles } from "./support/nodeStyles.js";

test("language changes re-render saved provider tests, receipts and event options without sending requests", async t => {
  const { JSDOM } = createRequire(new URL("../../site/package.json", import.meta.url))("jsdom");
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost/" });
  const { document, HTMLInputElement, Event } = dom.window;
  if (!dom.window.HTMLElement.prototype.scrollIntoView) {
    dom.window.HTMLElement.prototype.scrollIntoView = () => {};
  }
  if (!dom.window.HTMLElement.prototype.hasPointerCapture) {
    dom.window.HTMLElement.prototype.hasPointerCapture = () => false;
  }
  if (!dom.window.HTMLElement.prototype.releasePointerCapture) {
    dom.window.HTMLElement.prototype.releasePointerCapture = () => {};
  }
  if (!dom.window.ResizeObserver) {
    dom.window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  }
  const restore = [];
  t.after(() => { restore.reverse().forEach(fn => fn()); dom.window.close(); });
  const globals = {
    window: dom.window,
    document,
    navigator: dom.window.navigator,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true,
    ResizeObserver: dom.window.ResizeObserver,
  };
  for (const name of ["HTMLElement", "HTMLFormElement", "HTMLInputElement", "HTMLSelectElement", "HTMLButtonElement", "SVGElement", "Node", "Element", "DocumentFragment", "Event", "CustomEvent", "MouseEvent", "KeyboardEvent", "MutationObserver"]) {
    globals[name] = dom.window[name];
  }
  for (const [name, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    restore.push(() => previous ? Object.defineProperty(globalThis, name, previous) : delete globalThis[name]);
  }

  const src = fileURLToPath(new URL("../src", import.meta.url));
  const output = new URL(`./.model-settings-${process.pid}.mjs`, import.meta.url);
  const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
  await build({
    stdin: { resolveDir: src, contents: [
      "export { default as Settings } from './pages/settings/SettingsPage';",
      "export { apiClient } from './api/client';",
      "export { setLocale } from './i18n';",
      "export * from './pages/settings/autoDirectorEventOptions';",
    ].join("\n") },
    outfile: fileURLToPath(output), bundle: true, packages: "external", platform: "node", format: "esm",
    jsx: "automatic", alias: { "@": src }, define: { "import.meta.env": "{}" }, logLevel: "silent",
    plugins: [nodeStyles, {
      name: "in-place-dialog",
      setup(builder) {
        builder.onResolve({ filter: /^@\/components\/ui\/dialog$/ }, () => ({ path: "dialog", namespace: "test" }));
        builder.onLoad({ filter: /.*/, namespace: "test" }, () => ({ loader: "jsx", resolveDir: src, contents:
          'export const Dialog=({open,children})=>open?children:null;export const AppDialogContent=({children,footer})=><section role="dialog">{children}{footer}</section>;' }));
      },
    }],
  });
  t.after(() => unlink(output));
  const { apiClient, Settings, setLocale, AUTO_DIRECTOR_EVENT_OPTIONS, summarizeSelectedAutoDirectorEvents } = await import(output.href);
  const { act, createElement: h } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
  const root = createRoot(document.querySelector("#root"));
  const cache = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, staleTime: Infinity, retry: false }, mutations: { gcTime: Infinity, retry: false } } });
  const calls = [];
  const provider = { provider: "custom_example", name: "中文厂商", kind: "custom", isConfigured: true, isActive: true,
    currentModel: "模型甲", currentBaseURL: "https://provider.example/v1", currentAuthMode: "bearer", models: ["模型甲"], hiddenModels: [] };
  apiClient.defaults.adapter = async config => {
    calls.push({ method: config.method, url: config.url, body: config.data && JSON.parse(config.data) });
    let response = { success: true, data: null };
    if (config.url === "/settings/api-keys") response.data = [provider];
    if (config.url === "/settings/api-keys/balances") response.data = [];
    if (config.url === "/llm/test") response.data = { latency: 12, plain: { ok: true, latency: 3 },
      structured: { ok: false, errorCategory: "provider_error", error: "原始诊断 <E42>" } };
    if (config.method === "put") response = { success: true, message: "厂商配置已保存，但模型列表刷新失败。", uiMessage: { key: "settingsPages:modelManagement.savedWithoutModels" } };
    return { data: response, status: 200, statusText: "OK", headers: {}, config };
  };
  const flush = callback => act(async () => { await callback(); await new Promise(resolve => setTimeout(resolve, 15)); });
  const button = (label, scope = document) => {
    const element = [...scope.querySelectorAll("button")].find(item => item.textContent.trim() === label);
    assert.ok(element, label);
    return element;
  };
  try {
    await flush(() => setLocale("zh-CN"));
    await flush(() => root.render(h(QueryClientProvider, { client: cache }, h(Settings))));
    await flush(() => {});
    await flush(() => button("测试连接").click());
    await flush(() => button("管理连接").click());
    const detail = document.querySelector('[data-testid="provider-detail-workspace"]');
    assert.ok(detail, "provider detail workspace should render inline");
    const name = [...detail.querySelectorAll("input")].find(input => input.value === "中文厂商");
    await flush(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(name, "保留我的草稿");
      name.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await flush(() => button("测试连接", detail).click());
    assert.match(detail.textContent, /连接测试完成/);
    const beforeSwitch = calls.length;
    await flush(() => setLocale("en"));
    assert.equal(calls.length, beforeSwitch);
    assert.ok(name.isConnected);
    assert.equal(name.value, "保留我的草稿");
    assert.match(detail.textContent, /Connection test completed in 12 ms/);
    assert.match(detail.textContent, /原始诊断 <E42>/);
    assert.match(detail.textContent, /Error category provider_error/);
    const confirmations = [];
    window.confirm = message => { confirmations.push(message); return false; };
    await flush(() => button("Delete", detail).click());
    assert.deepEqual(confirmations, ["Delete the custom provider 中文厂商?"]);
    assert.equal(calls.length, beforeSwitch);
    await flush(() => button("Save", detail).click());
    assert.match(document.body.textContent, /Provider settings saved\. The model list could not be refreshed/);
    const saved = calls.find(call => call.method === "put");
    assert.equal(saved.body.displayName, "保留我的草稿");
    assert.equal(saved.body.model, "模型甲");
    const count = calls.length;
    const options = AUTO_DIRECTOR_EVENT_OPTIONS.slice(0, 3);
    const codes = options.map(option => option.code);
    assert.equal(options[0].label, "Approval needed");
    assert.match(summarizeSelectedAutoDirectorEvents(codes), /3 events in total/);
    await flush(() => setLocale("zh-CN"));
    assert.equal(calls.length, count);
    assert.match(document.body.textContent, /厂商配置已保存，但模型列表刷新失败/);
    assert.equal(options[0].label, "自动继续待处理");
    assert.deepEqual(codes, options.map(option => option.code));
  } finally {
    await flush(() => root.unmount());
    cache.clear();
  }
});
