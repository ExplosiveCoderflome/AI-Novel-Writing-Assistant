import assert from "node:assert/strict";
import test from "node:test";
import { mountEnvironment } from "./support/strictComponentHarness.js";
import zh from "../src/i18n/locales/zh-CN/features/directorNext/readerStudio.ts";
import en from "../src/i18n/locales/en/features/directorNext/readerStudio.ts";

test("book insights load on demand, link to writer settings and never change assignments", async (t) => {
  const { require, dom, document, components: c } = await mountEnvironment(t, "http://localhost/", [
    "export { AuditionInsightsPanel } from './pages/directorNext/workspace/studio/audition/AuditionInsightsPanel';",
    "export { AuditionRecord, NewBrief } from './pages/directorNext/workspace/studio/audition/AuditionRecord';",
    "export { SettingsModalContext } from './pages/settings/settingsModalState';",
    "export { apiClient } from './api/client';",
    "export { setLocale } from './i18n';",
  ], { visual: true });
  const { act, createElement: h } = require("react");
  const { createRoot } = require("react-dom/client");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0, retry: false } } });
  const root = createRoot(document.getElementById("root"));
  const original = c.apiClient.defaults.adapter;
  const events = [];
  const changes = [];
  const labels = zh.audition;
  const button = (text) => {
    const found = [...document.querySelectorAll("button")].find((b) => b.textContent === text);
    assert.ok(found, text + " missing in " + document.body.textContent);
    return found;
  };
  const click = async (text) => {
    await act(async () => button(text).click());
    for (let i = 0; i < 3; i++) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  };
  const input = (el, text) => act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value").set.call(el, text);
    el.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
  const view = {
    id: "trial", version: "v2", question: "原题", source: { note: "旧备注" },
    outcome: { vote: "b", reason: "对白自然" },
  };
  const props = { view, busy: false, submit: (command) => changes.push(command) };
  c.apiClient.defaults.adapter = async (config) => {
    events.push([config.method, config.url]);
    return { config, status: 200, statusText: "OK", headers: {}, data: { success: true, data: {
      reworked: 2,
      tasks: [{
        task: "dialogue", valid: 3, distinct: 2, firstChapter: 4, lastChapter: 6,
        failed: 1, waiting: 0, amended: 0, skipped: 0, unavailable: 0,
        models: [{ provider: "test", model: "Model One", wins: 1, ties: 1, losses: 0, neither: 1, adopted: 2, undone: 1 }],
        cost: {
          finished: 4, tokens: 1250, minutes: 7, timed: 1, unknownUsage: 0, bills: 4,
          totals: { CNY: 200000 }, perRetained: { currency: "CNY", micros: 200000 },
        },
      }],
    } } };
  };
  try {
    await c.setLocale("zh-CN");
    await act(async () => root.render(h(QueryClientProvider, { client },
      h(c.SettingsModalContext.Provider, { value: { openSettings: (arg) => events.push(arg) } },
        h(c.AuditionInsightsPanel, { novelId: "novel" }),
        h(c.AuditionRecord, props),
        h(c.NewBrief, props),
      ),
    )));
    assert.deepEqual(events, []);
    await click(labels.insights);
    assert.match(document.body.textContent, /2 道不同原题 · 3 次有效盲选/);
    assert.match(document.body.textContent, /CNY\s*0\.20/);
    assert.deepEqual([...document.querySelectorAll("tbody td")].map((el) => el.textContent), ["1", "1", "0", "1", "2", "1"]);
    await click(labels.settings);
    assert.deepEqual(events, [["get", "/novels/novel/v1/model-auditions/insights"], { tab: "routing", taskType: "writer" }]);

    const time = document.querySelector('input[inputmode="numeric"]');
    const amount = document.querySelector('input[inputmode="decimal"]');
    await input(time, "12");
    await input(amount, "-0.1");
    assert.equal(button(labels.saveRecord).disabled, true);
    await input(amount, "0.024567");
    await click(labels.saveRecord);
    assert.deepEqual(changes[0], {
      action: "amend", id: "trial", version: "v2", note: "旧备注", decision: { vote: "b", reason: "对白自然" },
      editingMinutes: 12, bill: { currency: "CNY", micros: 24567 },
    });
    assert.equal(button(labels.saveNew).disabled, true);
    await input(document.querySelector('textarea[aria-label="' + labels.newLabel + '"]'), "后来他认出了掌柜。");
    await click(labels.saveNew);
    assert.deepEqual(changes[1], { action: "rework", id: "trial", version: "v2", question: "后来他认出了掌柜。" });
    assert.equal(events.length, 2);
    await act(async () => c.setLocale("en"));
    assert.ok(document.body.textContent.includes(en.audition.task.dialogue));
    assert.ok(document.body.textContent.includes(en.audition.excludedRework));
    assert.doesNotMatch(document.body.textContent, /readerStudio\.audition\./);

    const withdrawn = { ...view, outcome: { ...view.outcome, vote: "withdrawn" } };
    await act(async () => root.render(h(c.AuditionRecord, { ...props, view: withdrawn })));
    assert.ok(document.body.textContent.includes(en.audition.withdrawn));
    await act(async () => c.setLocale("zh-CN"));
    assert.ok(document.body.textContent.includes(labels.withdrawn));
  } finally {
    c.apiClient.defaults.adapter = original;
    await act(async () => root.unmount());
    client.clear();
  }
});
