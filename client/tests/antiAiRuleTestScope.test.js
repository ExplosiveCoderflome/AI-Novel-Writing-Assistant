import test from "node:test";
import assert from "node:assert/strict";
import { buildPayload, countTestRules, emptyForm } from "../src/pages/antiAiRules/antiAiRulesPage.shared.ts";

test("temporarily testing a global or style-bound rule does not double-count it", () => {
  assert.equal(countTestRules(["global", "style"], ["global", "style", "extra"]), 3);
});

test("test counts include distinct preview rules and handle empty scopes", () => {
  assert.equal(countTestRules([], []), 0);
  assert.equal(countTestRules(["global"], []), 1);
  assert.equal(countTestRules([], ["preview", "preview"]), 1);
  assert.equal(countTestRules(["global"], ["preview"]), 2);
});

test("#795 clearing instructions survives JSON serialization", () => {
  const payload = JSON.parse(JSON.stringify(buildPayload({ ...emptyForm, key: "test", name: "rule",
    description: "description", detectPatternsText: "", promptInstruction: "  ", rewriteSuggestion: "" })));
  assert.equal(payload.promptInstruction, null);
  assert.equal(payload.rewriteSuggestion, null);
});

test("#794 and #797 switch labels, empty states, load errors and test language with the locale", async (t) => {
  const { mountEnvironment } = await import("./support/strictComponentHarness.js");
  const { require, document, components: c } = await mountEnvironment(t, "http://localhost/", [
    "export { default as Page } from './pages/antiAiRules/AntiAiRulesPage';",
    "export { apiClient } from './api/client';",
    "export { setLocale } from './i18n';",
  ], { visual: true });
  const { createRoot } = require("react-dom/client");
  const { act, createElement: h } = require("react");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  const root = createRoot(document.getElementById("root"));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false, gcTime: 0 } } });
  const original = c.apiClient.defaults.adapter;
  const languages = [];
  const requests = [];
  let fail = false;
  c.apiClient.defaults.adapter = async (config) => {
    const effective = config.url.endsWith("/effective");
    if (fail) throw new Error("offline");
    if (config.url.startsWith("/style-detection/")) {
      requests.push([config.url, JSON.parse(config.data).writingLanguage]);
      const data = config.url.endsWith("/rewrite") ? { content: "English revision" }
        : { summary: "Checked in Chinese", riskScore: 0, violations: [], appliedRuleIds: [] };
      return { config, status: 200, statusText: "OK", headers: {}, data: { success: true, data } };
    }
    if (effective) languages.push(config.params.writingLanguage);
    const data = effective ? { effectiveRules: [], globalBaselineRules: [], styleSpecificRules: [] }
      : config.url.endsWith("/anti-ai-rules") ? [{ id: "rule", key: "sample", name: "Custom",
        description: "Details", type: "risk", severity: "medium", enabled: true, detectPatterns: [] }] : [];
    return { config, status: 200, statusText: "OK", headers: {}, data: { success: true, data } };
  };
  async function flush() {
    for (let i = 0; i < 4; i++) await act(async () => new Promise(resolve => setTimeout(resolve, 0)));
  }
  try {
    await c.setLocale("en");
    await act(async () => root.render(h(QueryClientProvider, { client }, h(c.Page))));
    await flush();
    const body = () => document.body.textContent;
    assert.match(body(), /Risk.*Medium/);
    assert.match(body(), /Style-specific/);
    assert.match(body(), /No global defaults/);
    assert.match(body(), /No additional style-specific rules/);
    assert.doesNotMatch(body(), /[\u4e00-\u9fff]/);
    const input = document.getElementById("anti-ai-test-content");
    const buttons = () => input.closest("section").querySelectorAll("button");
    await act(async () => {
      const view = document.defaultView;
      Object.getOwnPropertyDescriptor(view.HTMLTextAreaElement.prototype, "value").set.call(input, "He paused.");
      input.dispatchEvent(new view.Event("input", { bubbles: true }));
    });
    await act(async () => buttons()[1].click());
    await flush();
    assert.match(body(), /English revision/);
    await act(async () => c.setLocale("zh-CN"));
    await flush();
    assert.match(body(), /写法专属可用/);
    assert.match(body(), /没有全局默认规则/);
    assert.doesNotMatch(body(), /English revision/);
    assert.equal(input.value, "He paused.");
    await act(async () => buttons()[0].click());
    await flush();
    assert.deepEqual(requests, [["/style-detection/rewrite", "en"], ["/style-detection/check", "zh-CN"]]);
    assert.deepEqual([...new Set(languages)], ["en", "zh-CN"]);
    await act(async () => c.setLocale("en"));
    await flush();
    fail = true;
    await act(async () => client.invalidateQueries());
    await flush();
    assert.match(body(), /Could not load rules/);
    assert.match(body(), /Could not load the active rules/);
    assert.doesNotMatch(body(), /[\u4e00-\u9fff]/);
  } finally {
    c.apiClient.defaults.adapter = original;
    await act(async () => root.unmount());
    client.clear();
  }
});
