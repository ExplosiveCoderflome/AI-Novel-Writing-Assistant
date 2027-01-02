import assert from "node:assert/strict";
import test from "node:test";
import { mountEnvironment } from "./support/strictComponentHarness.js";
import zh from "../src/i18n/locales/zh-CN/features/directorNext/readerStudio.ts";
import en from "../src/i18n/locales/en/features/directorNext/readerStudio.ts";

test("later passage reminders, explicit check, no-match, quoted preview and editable handoff", async (t) => {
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
  const a = zh.audition;
  const labels = a.clues;
  const base = "/novels/book/v1/model-auditions";
  const path = base + "/problem/clues";
  const entry = {
    id: "problem", version: "v1", question: "为什么不肯回家？", chapterOrder: 7, createdAt: "2027-01-01T12:00:00Z",
    revisit: true, state: "failed",
  };
  const view = { ...entry, excerpt: "他扣上饭碗。", source: { chapterId: "fork", note: "" }, language: "zh" };
  const chapters = [{ id: "fork", order: 7 }, { id: "next", order: 8 }, { id: "later", order: 60 }];
  const quote = "屋里永远多一副碗筷。";
  const connection = "也许与失踪的父亲有关。";
  const suggestion = "他下意识收起那只碗。";
  const posts = [];
  const checked = new Set();
  let saved;
  c.apiClient.defaults.adapter = async (config) => {
    const command = config.method === "post" && JSON.parse(config.data);
    if (command) posts.push([config.url, command]);
    let data;
    if (config.url === path) {
      const { chapterId, part } = command || config.params;
      assert.equal(chapterId, "later");
      if (command) {
        checked.add(part);
        entry.lastClueCheck = { chapterId, part, order: 60, found: part === 1 };
      }
      data = {
        chapterId, chapterOrder: 60, part, parts: 2, passage: part ? quote : "没有明显联系的片段。",
        planner: { provider: "test", model: "planner" }, revision: "proof" + part, busy: false,
        clues: checked.has(part) ? (part ? [{ quote, connection, suggestion }] : []) : undefined,
      };
    } else if (config.url === base + "/problem") data = view;
    else if (config.url === base && command) {
      saved = { ...view, id: "attempt", version: "v2", state: "saved", revisit: false,
        challengeOf: entry.id, guidance: command.guidance, clueChapterOrder: 60 };
      data = saved;
    } else if (config.url === base) data = [entry];
    else if (config.url === base + "/attempt") data = saved;
    else if (config.url === "/settings/api-keys") data = [];
    else throw new Error(config.url);
    return { config, status: 200, statusText: "OK", headers: {}, data: { success: true, data: structuredClone(data) } };
  };
  async function flush() {
    for (let i = 0; i < 7; i++) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  }
  async function render(chs) {
    await act(async () => root.render(h(QueryClientProvider, { client },
      h(c.SceneAudition, { novelId: "book", session: null, question: "", preferredBranchId: null, clueChapters: chs }))));
    await flush();
  }
  const text = () => document.body.textContent;
  const button = (label) => [...document.querySelectorAll("button")].find((el) => el.textContent === label);
  async function click(label) {
    const el = button(label);
    assert.ok(el && !el.disabled, label + " missing or disabled: " + text());
    await act(async () => el.click());
    await flush();
  }
  try {
    await c.setLocale("zh-CN");
    await render(chapters.slice(0, 2));
    assert.ok(!button(labels.review), "the potential adoption target must not trigger a reminder");
    await render(chapters);
    await click(labels.review);
    await click(labels.open.replace("{{order}}", "60"));
    assert.match(text(), /没有明显联系的片段/);
    assert.deepEqual(posts, []);
    await click(labels.confirm);
    assert.ok(text().includes(labels.none));
    await click(labels.next);
    assert.equal(posts.length, 1);
    assert.ok(text().includes(quote));
    await click(labels.confirm);
    assert.deepEqual(posts[1], [path, { chapterId: "later", part: 1, revision: "proof1", confirmed: true }]);
    assert.ok(text().includes(connection));
    await click(a.collapse);
    assert.ok(text().includes(labels.found.replace("{{later}}", "60").replace("{{earlier}}", "7")));
    await click(labels.review);
    await click(labels.reopen.replace("{{order}}", "60").replace("{{part}}", "2"));
    await act(async () => c.setLocale("en"));
    assert.ok(text().includes(en.audition.clues.use));
    assert.doesNotMatch(text(), /readerStudio\.audition\./);
    await act(async () => c.setLocale("zh-CN"));
    await click(labels.use);
    const field = [...document.querySelectorAll("textarea")].find((el) => el.value === suggestion);
    assert.ok(field);
    const edited = "他把多出来的碗推到柜子深处。";
    await act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value").set.call(field, edited);
      field.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
    await render(chapters.slice(0, 2));
    assert.ok(button(a.challenge.prepare).disabled);
    await render(chapters);
    assert.equal(posts.length, 2);
    await click(a.challenge.prepare);
    assert.deepEqual(posts[2], [base, {
      action: "challenge", id: entry.id, version: "v1", guidance: edited, avoid: "",
      clue: { chapterId: "later", part: 1, revision: "proof1", index: 0 },
    }]);
    assert.ok(text().includes(edited));
    assert.ok(!text().includes(quote) && !text().includes(connection));
    assert.equal(posts.length, 3);
  } finally {
    c.apiClient.defaults.adapter = original;
    await act(async () => root.unmount());
    client.clear();
  }
});
