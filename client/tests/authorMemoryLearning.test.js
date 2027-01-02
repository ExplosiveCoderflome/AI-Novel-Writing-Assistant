import assert from "node:assert/strict";
import test from "node:test";
import { mountEnvironment } from "./support/strictComponentHarness.js";
import zh from "../src/i18n/locales/zh-CN/features/settingsPages/authorMemory.ts";
import en from "../src/i18n/locales/en/features/settingsPages/authorMemory.ts";

test("review learned choices, resize either surface and carry the draft into the full page", async (t) => {
  const { require, dom, document, components } = await mountEnvironment(t, "http://localhost/", [
    "export { AuthorMemoryDrawer } from './pages/authorMemory/AuthorMemoryDrawer';",
    "export { default as Page } from './pages/authorMemory/AuthorMemoryPage';",
    "export { apiClient } from './api/client';",
    "export { setLocale } from './i18n';",
  ], { visual: true });
  const { createElement: h, act } = require("react");
  const { createRoot } = require("react-dom/client");
  const { QueryClientProvider, QueryClient } = require("@tanstack/react-query");
  const { MemoryRouter } = require("react-router-dom");
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0, retry: false }, mutations: { gcTime: 0 } } });
  const root = createRoot(document.getElementById("root"));
  const api = components.apiClient;
  const original = api.defaults.adapter;
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: dom.window.localStorage });
  const evidence = [{ source: "active_edit", chapterOrder: 2 }, { source: "rejected_suggestion", chapterOrder: 5 }];
  let pending = ["甲", "乙", "丙"].map((name, i) => ({
    id: "q" + i, novelId: "book" + i, novelTitle: "小说" + name, title: "克制",
    dimension: "emotion", ruleStatement: "用动作表现情绪" + name, evidence,
  }));
  const writes = [];
  api.defaults.adapter = async (config) => {
    let data;
    if (config.method === "get" && config.url === "/author-memory") {
      data = { version: 1, defaultInheritForNovels: false, rules: [], writingIdentity: "", personalRedLines: [] };
    } else if (config.method === "get" && config.url.endsWith("/observations")) {
      data = pending;
    } else if (config.url === "/author-memory/history") {
      data = [{ id: "history", title: "历史记录" }];
    } else if (config.url === "/author-memory/history/history" && config.method === "get") {
      data = { state: "ready", revision: "r1", planner: { provider: "local", model: "review-model" },
        pairs: [1, 2].map((chapterOrder) => ({ source: "trial_vote", chapterOrder, beforeText: "old text", afterText: "kept text" })) };
    } else if (config.url === "/author-memory/history/history") {
      writes.push(JSON.parse(config.data));
      data = { count: 0, tokens: 580 };
    } else if (config.method === "post") {
      const command = JSON.parse(config.data);
      writes.push(command);
      pending = pending.filter((row) => row.id !== command.id);
      data = { rule: command.action === "dismiss" ? null : { id: "new" } };
    } else throw new Error(config.url);
    return { data: { success: true, data: structuredClone(data) }, config, headers: {}, status: 200, statusText: "OK" };
  };
  async function flush() {
    for (let i = 0; i < 6; i++) await act(async () => new Promise((resolve) => setTimeout(resolve, 1)));
  }
  async function render(page) {
    await act(async () => root.render(h(QueryClientProvider, { client }, h(MemoryRouter, {},
      page ? h(components.Page) : h(components.AuthorMemoryDrawer, { open: true, onOpenChange() {} })))));
    await flush();
  }
  const button = (label) => [...document.querySelectorAll("button")].find((el) => el.textContent.trim() === label);
  async function click(label) {
    assert.ok(button(label) && !button(label).disabled, "expected " + label);
    await act(async () => button(label).click());
    await flush();
  }
  const separator = () => document.querySelector('[role="separator"]');
  const textarea = (label) => document.querySelector('textarea[aria-label="' + label + '"]');
  const key = "workspace-width:author-memory-drawer:right";
  try {
    await components.setLocale("zh-CN");
    await render(false);
    assert.ok(document.body.textContent.includes("小说甲"));
    assert.ok(document.body.textContent.includes("第 5 章"));
    assert.equal(document.body.style.pointerEvents, "");
    const handle = separator();
    assert.equal(handle.getAttribute("aria-label"), zh.resizeDrawer);
    handle.parentElement.style.gridTemplateColumns = "600px 448px";
    handle.setPointerCapture = () => {};
    const pointer = async (name, x) => {
      const event = new dom.window.MouseEvent(name, { bubbles: true, button: 0, clientX: x });
      Object.assign(event, { pointerId: 1, isPrimary: true });
      await act(async () => handle.dispatchEvent(event));
    };
    await pointer("pointerdown", 600);
    await pointer("pointermove", 500);
    await pointer("pointerup", 500);
    assert.equal(localStorage.getItem(key), "548px");
    await act(async () => handle.dispatchEvent(new dom.window.KeyboardEvent("keydown", { bubbles: true, key: "Home" })));
    assert.equal(localStorage.getItem(key), "352px");
    await act(async () => handle.dispatchEvent(new dom.window.KeyboardEvent("keydown", { bubbles: true, key: "ArrowLeft" })));
    assert.equal(localStorage.getItem(key), "460px");
    await click(zh.kinds.craft);
    assert.ok(!document.body.textContent.includes(zh.memoryStarters.equalLeads));
    await click("+ " + zh.memoryStarters.showEmotion);
    assert.equal(writes.length, 0);
    assert.equal(textarea(zh.rememberInputLabel).value, zh.memoryStarters.showEmotion);
    assert.ok(button("+ " + zh.memoryStarters.dialogue).disabled);

    await render(true);
    assert.equal(separator().getAttribute("aria-label"), zh.resizeProfilePane);
    assert.equal(textarea(zh.rememberInputLabel).value, zh.memoryStarters.showEmotion);
    await click(zh.learning.correct);
    const field = textarea(zh.learning.correct);
    await act(async () => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, "value").set.call(field, "情绪转折时用动作");
      field.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
    await click(zh.learning.book);
    assert.deepEqual(writes[0], { action: "confirm", id: "q0", novelId: "book0", scope: "book", statement: "情绪转折时用动作" });
    await click(zh.learning.dismiss);
    assert.deepEqual(writes[1], { action: "dismiss", id: "q1", novelId: "book1" });
    await act(async () => components.setLocale("en"));
    await flush();
    assert.ok(document.body.textContent.includes(en.learning.off));
    await click(en.learning.personal);
    assert.equal(writes[2].scope, "author_long_term");
    assert.equal(writes.length, 3);
    await render(false);
    assert.equal(separator().parentElement.style.getPropertyValue("--right-preferred"), "460px");
    await act(async () => separator().dispatchEvent(new dom.window.MouseEvent("dblclick", { bubbles: true })));
    assert.equal(localStorage.getItem(key), null);
    assert.ok(document.body.textContent.includes(en.learning.empty));
    await click(en.learning.history);
    await click(en.learning.preview);
    assert.match(document.body.textContent, /review-model/);
    assert.match(document.body.textContent, /kept text/);
    assert.equal(writes.length, 3);
    await click(en.learning.analyze);
    assert.deepEqual(writes[3], { revision: "r1", confirmed: true, limit: 1536 });
    assert.match(document.body.textContent, /580/);
    assert.ok(document.body.textContent.includes(en.learning.abstain));
    assert.ok(!button(en.learning.analyze));
    assert.doesNotMatch(document.body.textContent, /authorMemory\./);
  } finally {
    api.defaults.adapter = original;
    await act(async () => root.unmount());
    client.clear();
    if (storage) Object.defineProperty(globalThis, "localStorage", storage);
    else delete globalThis.localStorage;
  }
});
