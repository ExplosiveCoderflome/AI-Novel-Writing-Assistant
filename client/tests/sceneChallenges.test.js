import assert from "node:assert/strict";
import test from "node:test";
import { mountEnvironment } from "./support/strictComponentHarness.js";
import zh from "../src/i18n/locales/zh-CN/features/directorNext/readerStudio.ts";
import en from "../src/i18n/locales/en/features/directorNext/readerStudio.ts";

test("return to a saved problem, opt into material, review one model and apply a passage separately", async (t) => {
  const { require, dom, document, components: c } = await mountEnvironment(t, "http://localhost/", [
    "export { SceneAudition } from './pages/directorNext/workspace/studio/audition/SceneAudition';",
    "export { apiClient } from './api/client';",
    "export { setLocale } from './i18n';",
  ], { visual: true });
  const { act, createElement: h } = require("react");
  const { createRoot } = require("react-dom/client");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0, retry: false }, mutations: { gcTime: 0 } } });
  const root = createRoot(document.getElementById("root"));
  const original = c.apiClient.defaults.adapter;
  const target = { provider: "studio", model: "only-writer" };
  const receipt = { target, actual: target, status: "complete", attempts: 1, tokens: null, elapsedMs: 4 };
  const question = "写一场无声的告别。";
  const shared = { question, excerpt: "兄弟二人各自坐下。", chapterOrder: 3, language: "zh", createdAt: "2027-01-01T12:00:00Z" };
  const saved = {
    ...shared, id: "problem", version: "v1", revisit: true, state: "revealed",
    candidates: ["开门。", "关门。"], outcome: { vote: "neither", reason: "说得太直白。", writers: [receipt, receipt] },
    source: { note: "私人备注", selection: { routes: [
      { label: "旧计划", summary: "让兄弟拔剑。", decision: "rejected" },
      { label: "另一条路", summary: "待定的可能", decision: "unmarked" },
    ] } },
  };
  const base = "/novels/book/v1/model-auditions";
  const views = [saved];
  const posts = [];
  const urls = [];
  c.apiClient.defaults.adapter = async (config) => {
    urls.push(config.url);
    let data;
    if (config.method === "post") {
      const cmd = JSON.parse(config.data);
      posts.push(cmd);
      if (cmd.action === "challenge") {
        data = { ...shared, source: { note: "" }, id: "attempt", version: "v2", state: "saved",
          challengeOf: saved.id, guidance: cmd.guidance, avoid: cmd.avoid };
        views.push(data);
      } else if (cmd.action === "solve") {
        data = Object.assign(views[1], { state: "drafted", version: "v3", draft: { text: "两人各付各的酒钱。", receipt } });
      } else if (cmd.action === "resolve" || cmd.action === "bookmark") {
        data = Object.assign(saved, { revisit: !!cmd.revisit, resolved: cmd.action === "resolve", version: cmd.action });
      } else data = views[1];
    } else if (config.url === "/settings/api-keys") {
      data = [{ isConfigured: true, isActive: true, provider: target.provider, name: "Studio", currentModel: target.model, models: [] }];
    } else if (config.url === base) {
      data = views.map(({ id, version, state, revisit, resolved, challengeOf }) => ({
        id, version, state, revisit, resolved, challengeOf, question, chapterOrder: 3, createdAt: shared.createdAt,
      }));
    } else if (config.url === base + "/attempt/passage") {
      data = { chapterId: "next", chapterOrder: 4, forkHash: "fork", targetHash: "target", content: "原文。" };
    } else data = views.find((row) => config.url === base + "/" + row.id);
    assert.ok(data, "Unexpected endpoint " + config.url);
    return { config, status: 200, statusText: "OK", headers: {}, data: { success: true, data: structuredClone(data) } };
  };
  const labels = zh.audition;
  const challenge = labels.challenge;
  const text = () => document.body.textContent;
  async function flush() {
    for (let i = 0; i < 6; i++) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  }
  async function click(label) {
    const el = [...document.querySelectorAll("button, summary")].find((node) => node.textContent.includes(label));
    assert.ok(el, label + " missing from " + text());
    assert.ok(!el.disabled, label + " disabled");
    await act(async () => el.click());
    await flush();
  }
  const input = (el, value) => act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value").set.call(el, value);
    el.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
  try {
    await c.setLocale("zh-CN");
    await act(async () => root.render(h(QueryClientProvider, { client },
      h(c.SceneAudition, { novelId: "book", session: null, question: "", preferredBranchId: null }))));
    await click(labels.title);
    await click(challenge.list.replace("{{total}}", "1"));
    await click(question);
    await click(challenge.new);
    await click(challenge.material);
    const copies = [...document.querySelectorAll("button")].filter((b) => b.textContent === challenge.copy);
    assert.equal(copies.length, 2);
    const [goal, avoid] = document.querySelectorAll("fieldset textarea");
    assert.equal(goal.value, "");
    assert.equal(avoid.value, "");
    await input(goal, "留一点余地。");
    await act(async () => copies[1].click());
    assert.equal(avoid.value, saved.outcome.reason);
    assert.deepEqual(posts, []);
    await click(challenge.prepare);
    assert.deepEqual(posts, [{ action: "challenge", id: "problem", version: "v1", guidance: "留一点余地。", avoid: saved.outcome.reason }]);
    assert.ok(text().includes(challenge.writer));
    assert.ok(text().includes(challenge.excluded));
    assert.ok(!text().includes(labels.reader));
    assert.doesNotMatch(text(), /私人备注|让兄弟拔剑|待定的可能/);
    assert.ok(!urls.includes(base + "/insights"));
    await click(challenge.start);
    assert.deepEqual(posts[1], { action: "solve", id: "attempt", version: "v2", confirmed: true, outputLimit: 1024, target });
    assert.ok(text().includes("两人各付各的酒钱。"));
    assert.ok(!text().includes(labels.ballot.a));
    await click(labels.compare);
    assert.ok(!text().includes(labels.selectDraft));
    const area = document.querySelector("textarea[readonly]");
    await act(async () => {
      area.focus();
      area.setSelectionRange(0, 3);
      document.dispatchEvent(new dom.window.Event("selectionchange"));
    });
    assert.equal(posts.length, 2);
    await click(labels.confirm.replace("{{order}}", "4"));
    assert.equal(posts[2].action, "adopt");
    assert.equal(posts[2].candidate, "a");
    assert.equal(posts[2].quote, "原文。");
    await click(challenge.back);
    assert.ok(text().includes(challenge.attempts.replace("{{total}}", "1")));
    await click(challenge.resolve);
    assert.equal(posts[3].action, "resolve");
    await click(challenge.reopen);
    assert.equal(posts[4].revisit, true);
    await act(async () => c.setLocale("en"));
    assert.ok(text().includes(en.audition.challenge.new));
    assert.doesNotMatch(text(), /readerStudio\.audition\./);
  } finally {
    c.apiClient.defaults.adapter = original;
    await act(async () => root.unmount());
    client.clear();
  }
});
