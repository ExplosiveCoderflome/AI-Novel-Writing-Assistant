import test from "node:test";
import assert from "node:assert/strict";
import { mountEnvironment } from "./support/strictComponentHarness.js";

test("a provider refresh cannot overwrite QuickSetup's saved selection with Ollama", async t => {
  const { require, document, components: c } = await mountEnvironment(t, "http://localhost/settings", [
    "export {default as Selector} from './components/common/LLMSelector';",
    "export {default as Bootstrap} from './components/layout/LLMSelectionBootstrap';",
    "export {default as Overview} from './pages/settings/views/SettingsOverviewPage';",
    "export {useLLMStore} from './store/llmStore'; export {queryKeys} from './api/queryKeys';",
    "export {apiClient} from './api/client';",
  ]);
  const { act, createElement: h } = require("react");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  const { MemoryRouter } = require("react-router-dom");
  const root = require("react-dom/client").createRoot(document.getElementById("root"));
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity },
    mutations: { gcTime: 0 } } });
  const keys = c.queryKeys.settings;
  const ollama = { provider: "ollama", kind: "builtin", name: "Ollama", currentModel: "llama3.2", isActive: true,
    isConfigured: true, models: ["llama3.2"], defaultModel: "llama3.2" };
  const saved = { provider: "custom_kuaipao_deepseek", model: "deepseek-v4.1-flash-1214", temperature: 0.7 };
  const custom = { ...ollama, provider: saved.provider, kind: "custom", name: "Kuaipao DeepSeek", currentModel: saved.model,
    models: [saved.model], defaultModel: saved.model };
  const refresh = Promise.withResolvers();
  const writes = [];
  c.apiClient.defaults.adapter = async config => {
    if (config.method === "put") writes.push(JSON.parse(config.data));
    const data = config.url === "/settings/api-keys" ? await refresh.promise : saved;
    return { config, status: 200, headers: {}, data: { success: true, data } };
  };
  for (const [key, data] of [[keys.apiKeys, [ollama]], [keys.llmSelection, saved], [keys.modelRoutes, { routes: [] }],
    [keys.modelRouteConnectivity, null], [keys.rag, null], [keys.styleEngineRuntime, null]]) {
    cache.setQueryData(key, { success: true, data });
  }
  const render = () => root.render(h(MemoryRouter, null, h(QueryClientProvider, { client: cache },
    h(c.Bootstrap), h(c.Selector), h(c.Overview))));
  const flush = fn => act(async () => { fn?.(); await new Promise(resolve => setTimeout(resolve, 20)); });
  const check = () => {
    assert.deepEqual(writes, []);
    assert.equal(c.useLLMStore.getState().provider, saved.provider);
    assert.match(document.querySelector('[role="combobox"]').textContent, /Kuaipao DeepSeek/);
    assert.ok(document.body.textContent.includes(`${custom.name} · ${saved.model}`));
    assert.doesNotMatch(document.body.textContent, /Ollama/);
  };
  try {
    c.useLLMStore.getState().setSelection({ provider: ollama.provider, model: ollama.currentModel });
    await flush(render);
    await flush(() => { void cache.invalidateQueries({ queryKey: keys.apiKeys }); });
    await flush(() => c.useLLMStore.getState().setSelection(saved));
    assert.deepEqual(writes, []);
    await flush(() => refresh.resolve([ollama, custom]));
    check();
    await flush(() => root.render(null));
    c.useLLMStore.setState(c.useLLMStore.getInitialState(), true);
    cache.removeQueries({ queryKey: keys.llmSelection });
    await flush(render);
    await flush();
    check();
  } finally {
    await act(() => root.unmount());
    cache.clear();
  }
});
