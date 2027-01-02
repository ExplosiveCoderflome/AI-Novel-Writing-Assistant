import assert from "node:assert/strict";
import test from "node:test";
import { mountEnvironment } from "./support/strictComponentHarness.js";
import zh from "../src/i18n/locales/zh-CN/features/directorNext/readerStudio.ts";
import en from "../src/i18n/locales/en/features/directorNext/readerStudio.ts";

test("retry past problems only after budget confirmation, compare earlier work and save an independent decision", async (t) => {
  const { require, document, components: c } = await mountEnvironment(t, "http://localhost/", [
    "export { SceneAudition } from './pages/directorNext/workspace/studio/audition/SceneAudition';",
    "export { dependsOnAuditionSettings } from './api/queryKeys';",
    "export { apiClient } from './api/client';",
    "export { setLocale } from './i18n';",
  ], { visual: true });
  const { act, createElement: h } = require("react");
  const { createRoot } = require("react-dom/client");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0, retry: false }, mutations: { gcTime: 0 } } });
  const root = createRoot(document.getElementById("root"));
  const original = c.apiClient.defaults.adapter;
  const a = zh.audition;
  const labels = a.rechallenge;
  const base = "/novels/book/v1/model-auditions";
  const path = base + "/rechallenge";
  const target = { provider: "test", model: "new-writer" };
  const receipt = { target, actual: target, status: "complete", attempts: 1, tokens: null, elapsedMs: 4 };
  const saved = {
    question: "他会回家吗？", excerpt: "兄弟二人各自坐下。", chapterOrder: 3, language: "zh",
    id: "problem", version: "v1", revisit: true, state: "revealed", createdAt: "2027-01-01T00:00:00Z",
    candidates: ["开门。", "关门。"], source: { note: "private-note" },
  };
  const problems = Array.from({ length: 7 }, (_, index) => ({
    id: index ? "p" + index : saved.id, version: "v1", chapterOrder: 3, language: "zh", excerpt: saved.excerpt,
    question: index ? "other " + index : saved.question, tried: index === 6 ? [target] : [],
  }));
  const calls = [];
  const posts = [];
  const other = { provider: "other", model: "first-in-list" };
  let writer = other;
  let attempt, latest, cancelled = false;
  c.apiClient.defaults.adapter = async (config) => {
    const cmd = config.method === "post" && JSON.parse(config.data);
    calls.push(config.url);
    if (cmd) posts.push([config.url, cmd]);
    let data;
    if (config.url === path && cmd) {
      assert.ok(config.signal);
      if (latest) {
        await new Promise((resolve) => config.signal.addEventListener("abort", resolve, { once: true }));
        cancelled = true;
        config.signal.throwIfAborted();
      }
      attempt = { ...problems[0], id: "draft", state: "drafted", createdAt: saved.createdAt, version: "d1",
        source: { note: "" }, challengeOf: saved.id, rechallengeId: "round", draft: { receipt, text: "两人各付各的酒钱。" } };
      latest = { id: "round", target, startedAt: saved.createdAt, status: "completed",
        items: [{ state: "drafted", problemId: saved.id, chapterOrder: 3, attemptId: "draft", requests: 1, tokens: 577 }] };
      problems[0].tried.push(target);
      data = latest;
    } else if (config.url === path) {
      data = { revision: latest ? "changed" : writer === target ? "ready" : "before", writer, targets: [other, target], problems, latest };
    } else if (config.url === path + "/latest") data = latest ?? null;
    else if (config.url === base && cmd) {
      attempt = { ...attempt, version: "d2", reviewDecision: cmd.decision };
      data = attempt;
    } else if (config.url === base) {
      data = [saved, attempt].filter(Boolean).map(({ candidates, excerpt, source, draft, ...row }) => row);
    } else if (config.url === base + "/problem") data = saved;
    else if (config.url === base + "/draft") data = attempt;
    else if (config.url === base + "/draft/passage") {
      data = { chapterId: "next", chapterOrder: 4, forkHash: "fork", targetHash: "target", content: "原文。" };
    } else throw new Error("Unexpected endpoint " + config.url);
    return { config, status: 200, statusText: "OK", headers: {}, data: { success: true, data: structuredClone(data) } };
  };
  async function flush() {
    for (let i = 0; i < 7; i++) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  }
  const text = () => document.body.textContent;
  const button = (label) => [...document.querySelectorAll("button")].find((el) => el.textContent === label);
  async function click(label) {
    const el = button(label);
    assert.ok(el && !el.disabled, label + " missing or disabled: " + text());
    await act(async () => el.click());
    await flush();
  }
  const boxes = () => [...document.querySelectorAll("input[type=checkbox]")];
  try {
    await c.setLocale("zh-CN");
    await act(async () => root.render(h(QueryClientProvider, { client },
      h(c.SceneAudition, { novelId: "book", session: null, question: "", preferredBranchId: null }))));
    await flush();
    await click(a.title);
    assert.ok(!calls.includes(path));
    await click(labels.title);
    assert.equal(boxes().length, 7);
    await act(async () => boxes()[0].click());
    await click(labels.check);
    assert.ok(button(labels.send));
    writer = target;
    await act(async () => client.invalidateQueries({ predicate: c.dependsOnAuditionSettings }));
    await flush();
    assert.ok(!button(labels.send));
    assert.equal(boxes().length, 6);
    assert.ok(button(labels.check).disabled);
    for (let i = 0; i < 5; i++) await act(async () => boxes()[i].click());
    assert.ok(boxes()[5].disabled);
    await click(labels.check);
    assert.ok(text().includes("5120"));
    assert.ok(text().includes(saved.excerpt));
    assert.ok(!text().includes("private-note"));
    await click(labels.edit);
    for (let i = 1; i < 5; i++) await act(async () => boxes()[i].click());
    await click(labels.check);
    await act(async () => c.setLocale("en"));
    assert.ok(text().includes(en.audition.rechallenge.notice));
    assert.doesNotMatch(text(), /readerStudio\.audition\./);
    await act(async () => c.setLocale("zh-CN"));
    assert.deepEqual(posts, []);
    await click(labels.send);
    assert.deepEqual(posts, [[path, { confirmed: true, revision: "ready", target, outputLimit: 1024,
      problems: ["problem"], totalOutputLimit: 1024 }]]);
    assert.ok(text().includes(labels.status.completed));
    assert.ok(text().includes("577"));
    await click(labels.read);
    assert.ok(text().includes(attempt.draft.text));
    assert.ok(!calls.includes(base + "/problem"));
    await click(labels.compare);
    assert.ok(saved.candidates.every((scene) => text().includes(scene)));
    await click(labels.keep);
    assert.deepEqual(posts[1], [base, { action: "review_rechallenge", id: "draft", version: "d1", decision: "keep" }]);
    assert.equal(button(labels.keep).getAttribute("aria-pressed"), "true");
    await click(labels.title);
    assert.equal(boxes().length, 5);
    assert.equal(posts.length, 2);
    await act(async () => boxes()[0].click());
    await click(labels.check);
    await click(labels.send);
    assert.ok(button(a.collapse).disabled);
    await click(labels.stop);
    assert.ok(cancelled);
    assert.equal(posts.length, 3);
    assert.ok(!button(a.collapse).disabled);
  } finally {
    c.apiClient.defaults.adapter = original;
    await act(async () => root.unmount());
    client.clear();
  }
});
