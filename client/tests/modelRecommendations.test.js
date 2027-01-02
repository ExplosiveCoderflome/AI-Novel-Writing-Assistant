import assert from "node:assert/strict";
import test from "node:test";
import { mountEnvironment } from "./support/strictComponentHarness.js";
import zh from "../src/i18n/locales/zh-CN/features/directorNext/readerStudio.ts";
import en from "../src/i18n/locales/en/features/directorNext/readerStudio.ts";

test("recommendations need confirmation, then prefill only the matching original task without starting a run", async (t) => {
  const { require, document, components: c } = await mountEnvironment(t, "http://localhost/", [
    "export { AuditionInsightsPanel } from './pages/directorNext/workspace/studio/audition/AuditionInsightsPanel';",
    "export { AuditionSetup } from './pages/directorNext/workspace/studio/audition/AuditionSetup';",
    "export { apiClient } from './api/client';",
    "export { setLocale } from './i18n';",
    "export { dependsOnAuditionSettings } from './api/queryKeys';",
  ], { visual: true });
  const { act, createElement: h } = require("react");
  const { createRoot } = require("react-dom/client");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0, retry: false }, mutations: { gcTime: 0 } } });
  const root = createRoot(document.getElementById("root"));
  const original = c.apiClient.defaults.adapter;
  const labels = zh.audition.recommendation;
  const requests = [];
  const starts = [];
  let available = ["blue"];
  const provider = "fiction-studio";
  const preferred = { provider, model: "blue" };
  const alternative = { provider, model: "amber" };
  const suggestion = {
    task: "dialogue", preferred, alternative, basis: "preference", outputLimit: 512, distinct: 4, wins: 3, losses: 0,
    ties: 1, neither: 0, mixed: 0, retained: 2, alternativeRetained: 0, undone: 0, alternativeUndone: 1,
  };
  const plan = { revision: "current", tasks: [{ task: "dialogue", state: "ready", distinct: 4 }],
    planner: { provider, model: "planning" }, stale: false };
  const url = "/novels/book/v1/model-auditions";
  c.apiClient.defaults.adapter = async (config) => {
    if (config.method === "post") {
      requests.push([config.url, JSON.parse(config.data)]);
      plan.tasks = [{ task: "dialogue", state: "recommended", distinct: 4, suggestion }];
      plan.generatedAt = new Date().toISOString();
    }
    const data = config.url === "/settings/api-keys"
      ? [{ isConfigured: true, isActive: true, provider, name: "Studio", currentModel: "amber", models: available }]
      : { recommendations: structuredClone(plan), tasks: [], reworked: 0 };
    return { config, status: 200, statusText: "OK", headers: {}, data: { success: true, data } };
  };
  const buttons = () => [...document.querySelectorAll("button")];
  const button = (label) => {
    const found = buttons().find((node) => node.textContent === label);
    assert.ok(found, label + " missing in " + document.body.textContent);
    return found;
  };
  async function flush() {
    for (let i = 0; i < 5; i++) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  }
  async function click(label) {
    await act(async () => button(label).click());
    await flush();
  }
  async function render(view) {
    await act(async () => root.render(h(QueryClientProvider, { client },
      h(c.AuditionInsightsPanel, { novelId: "book" }),
      view && h(c.AuditionSetup, { key: view.id, novelId: "book", view, busy: false, start: (input) => starts.push(input) }),
    )));
    await flush();
  }
  const view = { id: "scene1", version: "start-v1", source: { task: "dialogue" } };
  try {
    await c.setLocale("zh-CN");
    await render();
    await click(zh.audition.insights);
    assert.match(document.body.textContent, /fiction-studio \/ planning/);
    assert.deepEqual(requests, []);
    await click(labels.confirm);
    assert.deepEqual(requests, [[url + "/recommendations", { confirmed: true, revision: "current" }]]);
    assert.match(document.body.textContent, /fiction-studio \/ blue/);
    assert.match(document.body.textContent, /3 胜 0 负/);
    const fill = labels.fill.replace("{{limit}}", "512");
    await render({ ...view, id: "emotion", source: { task: "emotion" } });
    assert.equal(buttons().some((node) => node.textContent === fill), false);
    await render({ ...view, id: "new-clues", reworked: true });
    assert.equal(buttons().some((node) => node.textContent === fill), false);
    await render(view);
    assert.equal(button(zh.audition.start).disabled, true);
    await click(fill);
    assert.deepEqual(starts, []);
    assert.equal(button(zh.audition.start).disabled, false);
    assert.ok(document.body.textContent.includes(labels.filled));
    await click(zh.audition.start);
    assert.equal(starts.length, 1);
    assert.equal(starts[0].outputLimit, 512);
    assert.deepEqual(starts[0].targets, [preferred, alternative]);
    await act(async () => c.setLocale("en"));
    assert.ok(document.body.textContent.includes(en.audition.recommendation.filled));
    assert.doesNotMatch(document.body.textContent, /readerStudio\.audition\./);
    assert.equal(requests.length, 1);

    // After a settings save, refresh both the picker and the book report without a paid request.
    available = [];
    plan.tasks = [{ task: "dialogue", state: "unavailable", distinct: 4 }];
    await act(async () => client.invalidateQueries({ predicate: c.dependsOnAuditionSettings }));
    await flush();
    assert.ok(document.body.textContent.includes(en.audition.recommendation.unavailable));
    assert.ok(document.body.textContent.includes(en.audition.noModels));
    assert.equal(c.dependsOnAuditionSettings({ queryKey: ["model-auditions", "book", "scene1"] }), false);
    assert.equal(requests.length, 1);
  } finally {
    c.apiClient.defaults.adapter = original;
    await act(async () => root.unmount());
    client.clear();
  }
});
