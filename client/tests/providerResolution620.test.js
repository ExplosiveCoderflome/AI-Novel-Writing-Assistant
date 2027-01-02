import test from "node:test";
import assert from "node:assert/strict";
import { mountEnvironment } from "./support/strictComponentHarness.js";
import en from "../src/i18n/locales/en/features/settingsPages/modelManagement.ts";

test("#620 settings load only on request and copy a limited configuration summary", async (t) => {
  const { require, document, dom, components } = await mountEnvironment(t, "http://localhost/", [
    "export { ProviderResolution } from './pages/settings/components/ProviderResolution';",
    "export { ResolutionDetails } from './components/liveExecution/usage/ResolutionDetails';",
    "export { apiClient } from './api/client';",
    "export { toast } from './components/ui/toast';",
    "export { setLocale } from './i18n';",
  ], { visual: true });
  const { act, createElement } = require("react");
  const { createRoot } = require("react-dom/client");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  await components.setLocale("en");
  const client = new QueryClient();
  const root = createRoot(document.getElementById("root"));
  const requests = [];
  let copied = "";
  Object.defineProperty(dom.window.navigator, "clipboard", {
    value: { writeText: async (text) => { copied = text; } }, configurable: true,
  });
  const resolutionDiagnostics = {
    host: "relay.example.com", authMode: "x-api-key", protocol: "openai_responses",
    reasoningEnabled: true, reasoningEffort: "high", source: "cache", cachedAt: null,
    route: "provider", fallbackUsed: false, routeDegraded: false, extra: "private-value",
  };
  const original = components.apiClient.defaults.adapter;
  t.mock.method(components.toast, "success", () => "ok");
  components.apiClient.defaults.adapter = async (config) => {
    requests.push(config.url);
    const data = { resolutionDiagnostics, provider: "custom_relay", model: "demo-model", savedMatches: false,
      apiKey: "private-value", baseURL: "https://relay.example.com/private-path?key=private-value" };
    return { data: { success: true, data }, status: 200, statusText: "OK", headers: {}, config };
  };
  try {
    await act(async () => root.render(createElement(QueryClientProvider, { client },
      createElement(components.ProviderResolution, { provider: "custom_relay" }))));
    assert.deepEqual(requests, []);
    await act(async () => document.querySelector("summary").click());
    for (let i = 0; i < 5; i++) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    assert.deepEqual(requests, ["/settings/model-compat/custom_relay/resolution"]);
    assert.ok(document.body.textContent.includes(en.resolution.different));
    assert.match(document.body.textContent, /x-api-key/);
    await act(async () => [...document.querySelectorAll("button")].find((b) => b.textContent === en.resolution.copy).click());
    assert.doesNotMatch(copied, /private-|https:|apiKey|baseURL/);
    assert.equal(JSON.parse(copied).protocol, "openai_responses");
    assert.equal(JSON.parse(copied).savedMatches, false);
    await act(async () => root.render(createElement(components.ResolutionDetails, {
      value: { ...resolutionDiagnostics, fallbackUsed: true, failure: "request", httpStatus: 429 },
    })));
    assert.ok(document.body.textContent.includes(en.resolution.fallback));
    assert.ok(document.body.textContent.includes(en.resolution.failure.request));
    assert.match(document.body.textContent, /HTTP 429/);
    assert.equal(requests.length, 1);
  } finally {
    components.apiClient.defaults.adapter = original;
    await act(async () => root.unmount());
    client.clear();
  }
});
