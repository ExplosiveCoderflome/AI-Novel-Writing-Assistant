import test from "node:test";
import assert from "node:assert/strict";
import { mountEnvironment } from "./support/strictComponentHarness.js";

test("the interface language selector preserves the follow-up filter, URL and HTTP parameters", async t => {
  const { require, dom, document, components } = await mountEnvironment(t,
    "http://localhost/auto-director/follow-ups?section=pending&page=2", [
      "export { default as LanguageSelect } from './components/i18n/LanguageSelect';",
      "export { default as FollowUps } from './pages/autoDirectorFollowUps/AutoDirectorFollowUpCenterPage';",
      "export { apiClient } from './api/client';",
    ]);
  const { LanguageSelect, FollowUps, apiClient } = components;
  const { createElement: h, act } = require("react");
  const { createRoot } = require("react-dom/client");
  const { BrowserRouter } = require("react-router-dom");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } } });
  const requests = [];
  const overviewPath = "/auto-director/follow-ups/overview";
  const listPath = "/auto-director/follow-ups";
  // Synthetic empty queue. Keeping the transport as the only substitute exercises
  // the production router, route parsing, query keys, Axios calls and controls.
  const counters = { countersBySection: {}, countersByReason: {} };
  apiClient.defaults.adapter = async config => {
    requests.push({ method: config.method, url: config.url, section: config.params?.section, page: config.params?.page });
    assert.equal(config.method, "get");
    assert.ok([overviewPath, listPath].includes(config.url));
    const data = config.url === overviewPath ? { ...counters, totalCount: 0 } : {
      ...counters, items: [], pagination: { page: config.params.page, pageSize: 20, total: 0 },
      summaryCounters: { recoveredToday: 0, completedToday: 0 },
      availableFilters: { sections: [], reasons: [], statuses: [], channelTypes: [] },
    };
    return { config, status: 200, statusText: "OK", headers: {}, data: { success: true, data } };
  };
  const root = createRoot(document.getElementById("root"));
  const filter = label => [...document.querySelectorAll("button[aria-pressed]")].find(button => button.firstElementChild.textContent === label);
  const applyLanguage = async (trigger, value) => {
    const targetLabel = value === "en" ? "English" : "简体中文";
    await act(async () => {
      trigger.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    const option = [...document.querySelectorAll('[role="option"]')].find(node => node.textContent.trim() === targetLabel);
    assert.ok(option, `missing option ${targetLabel}`);
    await act(async () => {
      option.dispatchEvent(new dom.window.MouseEvent("pointermove", { bubbles: true }));
      option.dispatchEvent(new dom.window.MouseEvent("pointerup", { bubbles: true }));
      option.click();
    });
    assert.equal(document.documentElement.lang, value);
    assert.equal(dom.window.localStorage.getItem("ai-novel.ui.locale"), value);
  };
  try {
    await act(async () => root.render(h(QueryClientProvider, { client: queries },
      h(BrowserRouter, {}, h(LanguageSelect), h(FollowUps)))));
    const select = document.querySelector('button[role="combobox"][aria-label="界面语言"]');
    assert.ok(select);
    assert.match(select.textContent, /简体中文/);
    const pending = filter("待处理");
    assert.equal(pending.getAttribute("aria-pressed"), "true");
    const initialUrl = dom.window.location.href;
    const initialRequests = [...requests];
    assert.equal(initialRequests.length, 2);
    assert.deepEqual(initialRequests.find(request => request.url === overviewPath),
      { method: "get", url: overviewPath, section: undefined, page: undefined });
    assert.deepEqual(initialRequests.find(request => request.url === listPath),
      { method: "get", url: listPath, section: "pending", page: 2 });
    await applyLanguage(select, "en");
    assert.equal(document.querySelector('button[role="combobox"][aria-label="Interface language"]'), select);
    assert.equal(filter("Pending"), pending);
    assert.equal(pending.getAttribute("aria-pressed"), "true");
    assert.equal(dom.window.location.href, initialUrl);
    assert.deepEqual(requests, initialRequests);

    const all = filter("All");
    await act(async () => all.click());
    assert.equal(all.getAttribute("aria-pressed"), "true");
    assert.equal(dom.window.location.search, "?page=1");
    assert.deepEqual(requests.at(-1), { method: "get", url: listPath, section: undefined, page: 1 });
    const validation = filter("Needs validation");
    await act(async () => validation.click());
    assert.equal(validation.getAttribute("aria-pressed"), "true");
    assert.equal(new URLSearchParams(dom.window.location.search).get("section"), "needs_validation");
    assert.deepEqual(requests.at(-1), { method: "get", url: listPath, section: "needs_validation", page: 1 });
    await applyLanguage(select, "zh-CN");
    assert.equal(filter("需校验"), validation);
    assert.equal(validation.getAttribute("aria-pressed"), "true");
    assert.equal(new URLSearchParams(dom.window.location.search).get("section"), "needs_validation");
    assert.equal(requests.length, 4);
    const fetched = queries.getQueryCache().getAll().filter(query => query.state.dataUpdateCount > 0);
    assert.equal(fetched.length, 4);
    assert.ok(fetched.every(query => query.state.status === "success"));
  } finally {
    await act(async () => root.unmount());
    queries.clear();
  }
});
