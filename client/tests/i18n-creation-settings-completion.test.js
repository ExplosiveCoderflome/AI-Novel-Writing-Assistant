import test from "node:test";
import assert from "node:assert/strict";
import { unlink } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { nodeStyles } from "./support/nodeStyles.js";

test("switching language preserves creation and settings inputs", async t => {
  const { JSDOM } = createRequire(new URL("../../site/package.json", import.meta.url))("jsdom");
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost/" });
  const { document, Event, HTMLInputElement, HTMLTextAreaElement } = dom.window;
  const restore = [];
  t.after(() => { restore.reverse().forEach(fn => fn()); dom.window.close(); });
  const { HTMLFormElement, DocumentFragment, MutationObserver, getComputedStyle } = dom.window;
  for (const [name, value] of Object.entries({ window: dom.window, document, HTMLFormElement, DocumentFragment, MutationObserver, getComputedStyle, IS_REACT_ACT_ENVIRONMENT: true })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    restore.push(() => previous ? Object.defineProperty(globalThis, name, previous) : delete globalThis[name]);
  }

  const src = fileURLToPath(new URL("../src", import.meta.url));
  const output = new URL(`./.creation-settings-${process.pid}.mjs`, import.meta.url);
  const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
  await build({
    stdin: { resolveDir: src, contents: [
      "export { default as Create } from './pages/novels/NovelCreate';",
      "export { default as Characters } from './pages/novels/components/characterPanel/SupplementalCharacterDialog';",
      "export { default as Settings } from './pages/settings/views/SettingsOverviewPage';",
      "export { default as Style } from './pages/settings/components/StyleEngineRuntimeSettingsCard';",
      "export { default as Setup } from './components/onboarding/QuickSetupDialog';",
      "export { setLocale } from './i18n';",
      "export { queryKeys } from './api/queryKeys';",
      "export { apiClient } from './api/client';",
    ].join("\n") },
    outfile: fileURLToPath(output), bundle: true, packages: "external", platform: "node", format: "esm",
    jsx: "automatic", alias: { "@": src }, define: { "import.meta.env": "{}" }, logLevel: "silent",
    plugins: [nodeStyles, {
      name: "creation-settings-leaves",
      setup(builder) {
        builder.onResolve({ filter: /\/components\/NovelBasicInfoForm$/ }, () => ({ path: "form", namespace: "test" }));
        builder.onResolve({ filter: /^@\/components\/ui\/dialog$/ }, args =>
          /(?:SupplementalCharacterDialog|QuickSetupDialog)\.tsx$/.test(args.importer)
            ? { path: "dialog", namespace: "test" } : null);
        builder.onLoad({ filter: /.*/, namespace: "test" }, ({ path }) => ({
          loader: "jsx", resolveDir: src,
          contents: path === "form"
            ? 'export default function Form({basicForm,onFormChange,onSubmit,submitLabel}) {return <><input id="title" value={basicForm.title} onChange={e=>onFormChange({title:e.target.value})}/><button onClick={onSubmit}>{submitLabel}</button></>}'
            : 'export const Dialog=({open,children})=>open?children:null;export const AppDialogContent=({children,footer})=><>{children}{footer}</>;export const DialogContent=({children})=>children,DialogDescription=DialogContent,DialogHeader=DialogContent,DialogTitle=DialogContent;',
        }));
      },
    }],
  });
  t.after(() => unlink(output));
  const { Create, Characters, Settings, Style, Setup, apiClient, queryKeys, setLocale } = await import(output.href);
  const { act, createElement: h } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
  const { MemoryRouter } = await import("react-router-dom");
  const root = createRoot(document.querySelector("#root"));
  const cache = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime: Infinity, retry: false }, mutations: { gcTime: Infinity, retry: false } } });
  const calls = [];
  const style = { minStyleExtractionTimeoutMs: 60000, maxStyleExtractionTimeoutMs: 900000, styleExtractionTimeoutMs: 600000, defaultStyleExtractionTimeoutMs: 600000 };
  apiClient.defaults.adapter = async config => {
    const body = config.data && JSON.parse(config.data);
    calls.push({ method: config.method, url: config.url, body });
    let data = [];
    if (config.url === "/novel-workflows/bootstrap") data = { id: body.workflowTaskId };
    if (config.url === "/novels" && config.method === "post") data = {};
    if (config.url === "/settings/custom-providers/models") data = { models: ["中文模型"] };
    if (config.url === "/settings/quick-setup/complete") data = { provider: "custom-test", model: body.model };
    if (config.url === "/settings/style-engine-runtime") data = style;
    return { data: { success: true, data }, status: 200, statusText: "OK", headers: {}, config };
  };
  const flush = cb => act(async () => { await cb(); await new Promise(resolve => setTimeout(resolve, 10)); });
  const locale = value => flush(() => setLocale(value));
  const show = (component, props) => flush(() => root.render(h(MemoryRouter, {}, h(QueryClientProvider, { client: cache }, h(component, props)))));
  const text = () => document.body.textContent;
  const button = label => {
    const node = [...document.querySelectorAll("button")].find(item => item.textContent.includes(label));
    assert.ok(node, label);
    return node;
  };
  const click = node => flush(() => node.click());
  const type = (node, value) => flush(() => {
    const prototype = node.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value").set.call(node, value);
    node.dispatchEvent(new Event("input", { bubbles: true }));
  });
  try {
    await t.test("manual setup retains the title, workflow seed and create payload", async () => {
      await locale("zh-CN");
      await show(Create);
      const field = document.querySelector("#title");
      await type(field, "我的中文故事");
      const count = calls.length;
      await locale("en");
      assert.equal(calls.length, count);
      assert.equal(document.querySelector("#title"), field);
      assert.equal(field.value, "我的中文故事");
      assert.ok(text().includes("Create a novel project"));
      await click(button("Create and open project"));
      const seed = calls.find(call => call.url === "/novel-workflows/bootstrap").body;
      const created = calls.find(call => call.url === "/novels" && call.method === "post").body;
      assert.equal(seed.seedPayload.basicForm.title, field.value);
      assert.equal(seed.lane, "manual_create");
      assert.equal(created.manualWorkflowTaskId, seed.workflowTaskId);
      assert.equal(created.title, field.value);
      assert.equal(created.writingMode, "original");
    });
    await t.test("candidate validation, free text and numeric request survive a switch", async () => {
      const payloads = [];
      await locale("zh-CN");
      await show(Characters, { open: true, characters: [], selectedCharacterId: "",
        onGenerateSupplementalCharacters: async payload => { payloads.push(payload); return {}; } });
      const count = document.querySelector("#supplemental-character-count");
      const prompt = document.querySelector("textarea");
      await type(count, "0");
      await type(prompt, " 保留中文角色要求 ");
      await locale("en");
      assert.equal(document.querySelector("#supplemental-character-count"), count);
      assert.equal(count.getAttribute("aria-invalid"), "true");
      assert.match(document.querySelector("#supplemental-count-error").textContent, /whole number/);
      const generate = button("Generate supporting character candidates");
      assert.equal(generate.disabled, true);
      assert.deepEqual(payloads, []);
      await type(count, "3");
      await click(generate);
      assert.deepEqual(payloads, [{ mode: "auto", anchorCharacterIds: [], targetCastRole: "auto", count: 3,
        userPrompt: "保留中文角色要求", useWorldContext: true, worldFocusHints: { forceCompliance: true } }]);
    });
    await t.test("readiness badges, route actions and style timeout use the same settings", async () => {
      const rows = {
        apiKeys: [{ name: "用户的服务商", isConfigured: true, isActive: true, currentModel: "我的模型" }],
        modelRoutes: { routes: [{ provider: "custom-test", model: "我的模型" }] },
        modelRouteConnectivity: { testedAt: "2026-07-08T06:00:00Z", statuses: [{ plain: { ok: false } }] },
        rag: { providers: [], enabled: false }, styleEngineRuntime: style,
      };
      for (const [id, data] of Object.entries(rows)) cache.setQueryData(queryKeys.settings[id], { data });
      await locale("zh-CN");
      await show(Settings);
      const links = [...document.querySelectorAll("main a")].map(node => node.href);
      const count = calls.length;
      await locale("en");
      assert.equal(calls.length, count);
      assert.ok(text().includes("1 route failed."));
      assert.ok(text().includes("1 task route configured"));
      assert.ok(text().includes("用户的服务商 · 我的模型"));
      assert.equal([...document.querySelectorAll("main a")].find(node => node.textContent === "Check model routing").getAttribute("href"), "/settings/model-routes");
      assert.deepEqual([...document.querySelectorAll("main a")].map(node => node.href), links);
      await show(Style);
      const preset = button("Long samples");
      await click(preset);
      await click(document.querySelector("[aria-expanded=false]"));
      const input = document.querySelector('input[type="number"]');
      assert.equal(input.value, "15");
      await type(input, "12");
      await locale("zh-CN");
      assert.equal(button("长文提取"), preset);
      assert.equal(document.querySelector('input[type="number"]'), input);
      assert.equal(input.value, "12");
      assert.equal(calls.length, count);
      await click(button("保存设置"));
      assert.deepEqual(calls.find(call => call.method === "put").body, { styleExtractionTimeoutMs: 720000 });
    });
    await t.test("provider setup translates a previous preview without repeating it or replacing the draft", async () => {
      await locale("zh-CN");
      await show(Setup, { open: true, status: { providers: [], readyForCreation: false }, loading: false, error: false });
      await click(button("添加第三方厂商"));
      const fields = document.querySelectorAll("input");
      await type(fields[0], "我的厂商");
      await type(fields[2], "https://provider.example/v1");
      await click(button("获取模型列表"));
      assert.ok(text().includes("找到 1 个可用模型"));
      await type(fields[3], " 用户模型 ");
      const count = calls.length;
      await locale("en");
      assert.equal(calls.length, count);
      assert.equal(document.querySelectorAll("input")[3], fields[3]);
      assert.equal(fields[3].value, " 用户模型 ");
      assert.ok(text().includes("Found 1 available model."));
      assert.ok(text().includes("Choose a provider"));
      await click(button("Test and Finish Setup"));
      assert.deepEqual(calls.find(call => call.url === "/settings/quick-setup/complete").body,
        { providerKind: "custom", customProviderName: "我的厂商", baseURL: "https://provider.example/v1", model: "用户模型" });
    });
  } finally {
    await act(() => root.unmount());
    cache.clear();
  }
});
