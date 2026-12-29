import assert from "node:assert/strict";
import test from "node:test";
import { mountEnvironment } from "./support/strictComponentHarness.js";
import zhBookOverview from "../src/i18n/locales/zh-CN/features/directorNext/bookOverview.ts";
import enBookOverview from "../src/i18n/locales/en/features/directorNext/bookOverview.ts";
import zhReaderStudio from "../src/i18n/locales/zh-CN/features/directorNext/readerStudio.ts";
import enReaderStudio from "../src/i18n/locales/en/features/directorNext/readerStudio.ts";

async function flushUi(act, rounds = 4) {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

test("Stage 5 i18n parity & beginner plain-language guard (zh-CN/en 1:1, zero jargon, zero CJK in en)", () => {
  const zhFocusKeys = Object.keys(zhBookOverview.focusStrip).sort();
  const enFocusKeys = Object.keys(enBookOverview.focusStrip).sort();
  assert.deepEqual(zhFocusKeys, enFocusKeys);
  assert.doesNotMatch(JSON.stringify(enBookOverview.focusStrip), /[\u4e00-\u9fff]/);
  // Essential beginner path must not expose technical jargon
  assert.doesNotMatch(JSON.stringify(zhBookOverview.focusStrip), /模型路由|伏笔台账|验收合同|PromptAsset|SQLite/i);

  const zhTabKeys = Object.keys(zhReaderStudio.tabs).sort();
  const enTabKeys = Object.keys(enReaderStudio.tabs).sort();
  assert.deepEqual(zhTabKeys, enTabKeys);
  assert.doesNotMatch(JSON.stringify(enReaderStudio.tabs), /[\u4e00-\u9fff]/);
});

test("Stage 5.2 & 5.3 behavioral: BeginnerAuthorFocusStrip surfaces progress, ONE primary action, always-visible safety/recovery alerts, and expandable pro tools", async (t) => {
  const { require, document, components } = await mountEnvironment(t, "http://localhost/", [
    "export { BeginnerAuthorFocusStrip } from './pages/directorNext/workspace/assets/BeginnerAuthorFocusStrip';",
    "export { setLocale } from './i18n';",
  ], { visual: true });

  const { act, createElement } = require("react");
  const { createRoot } = require("react-dom/client");
  await components.setLocale("zh-CN");

  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);

  const baseBook = {
    novel: { id: "n-stage5", title: "测试新书", estimatedChapterCount: 20, status: "writing" },
    chapters: [
      { id: "c1", order: 1, title: "雨夜开篇", content: "雨声敲在窗台，主角推开了旧木门。", wordCount: 500, status: "completed", updatedAt: "", qualityDebt: null },
      { id: "c2", order: 2, title: "中断章节", content: "", wordCount: 0, status: "error", updatedAt: "", qualityDebt: null },
    ],
    planning: null,
    materials: { description: "", world: null, volumes: [], characters: [] },
  };

  try {
    const selections = [];
    const studioTabs = [];
    const handoffs = [];

    await act(async () => {
      root.render(createElement(components.BeginnerAuthorFocusStrip, {
        book: baseBook,
        onSelect: (sel) => selections.push(sel),
        onSelectStudioTab: (tab) => studioTabs.push(tab),
        onHandoffToBookEdit: (prompt) => handoffs.push(prompt),
      }));
    });
    await flushUi(act);

    // 1. Progress & latest prose visible
    assert.ok(container.textContent?.includes("已完成 1 / 20 章"));
    assert.ok(container.textContent?.includes("第 1 章 · 雨夜开篇"));

    // 2. Safety/recovery alert MUST be visible even while optional tools are collapsed!
    const alertEl = container.querySelector('[role="alert"]');
    assert.ok(alertEl, "safety/recovery alert must stay visible when optional tools are collapsed");
    assert.ok(alertEl.textContent?.includes("有 1 个章节需要先处理再继续"));

    // 3. Optional pro tools are collapsed by default
    const moreBtn = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("更多创作工具"));
    assert.ok(moreBtn);
    assert.equal(moreBtn.getAttribute("aria-expanded"), "false");
    assert.ok(!container.textContent?.includes("剧情推演"), "pro tools should stay collapsed by default");

    // 4. Experienced authors can expand optional tools in 1 click and route directly
    await act(async () => { moreBtn.click(); });
    await flushUi(act);
    assert.equal(moreBtn.getAttribute("aria-expanded"), "true");
    assert.ok(container.textContent?.includes("剧情推演"));
    assert.ok(container.textContent?.includes("拆书学习"));

    const branchingBtn = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("剧情推演"));
    assert.ok(branchingBtn);
    await act(async () => { branchingBtn.click(); });
    assert.deepEqual(studioTabs, ["branching"]);

    // 5. Recovery button navigates directly to affected chapter
    const recoverBtn = [...alertEl.querySelectorAll("button")].find((b) => b.textContent?.includes("去查看问题章节"));
    assert.ok(recoverBtn);
    await act(async () => { recoverBtn.click(); });
    assert.deepEqual(selections, [{ kind: "chapter", id: "c2" }]);
  } finally {
    await act(async () => { root.unmount(); });
    container.remove();
  }
});

test("Stage 5.2 behavioral: ReaderAndRevisionStudioView defaults to 2 core tabs + expandable More Tools, and auto-expands on direct pro-tab deep link", async (t) => {
  const { require, document, components } = await mountEnvironment(t, "http://localhost/", [
    "export { ReaderAndRevisionStudioView } from './pages/directorNext/workspace/studio/ReaderAndRevisionStudioView';",
    "export { setLocale } from './i18n';",
  ], { visual: true });

  const { act, createElement } = require("react");
  const { createRoot } = require("react-dom/client");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  await components.setLocale("zh-CN");

  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false, gcTime: 0 },
    },
  });

  const sampleBook = {
    novel: { id: "n-stage5-studio", title: "工作室减法测试", estimatedChapterCount: 20, status: "writing" },
    chapters: [
      { id: "c1", order: 1, title: "第一章", content: "测试正文内容。", wordCount: 200, status: "completed", updatedAt: "", qualityDebt: null },
    ],
    planning: null,
    materials: { description: "", world: null, volumes: [], characters: [] },
  };

  try {
    // 1. Default open shows only 2 core tabs (Independent Reader + Second Draft) + collapsed More Tools button
    await act(async () => {
      root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(components.ReaderAndRevisionStudioView, {
        book: sampleBook,
        preview: true,
      })));
    });
    await flushUi(act);

    const initialTabs = [...container.querySelectorAll('[role="tab"]')];
    assert.equal(initialTabs.length, 2, "Studio default should surface only 2 core tabs for clarity");

    const toggleBtn = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("更多工具"));
    assert.ok(toggleBtn);
    assert.equal(toggleBtn.getAttribute("aria-expanded"), "false");

    // 2. Clicking More Tools expands all 6 tabs for experienced authors
    await act(async () => { toggleBtn.click(); });
    await flushUi(act);
    assert.equal(container.querySelectorAll('[role="tab"]').length, 6);

    // 3. Direct deep-link to a pro tab (branching) auto-expands and selects it
    await act(async () => {
      root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(components.ReaderAndRevisionStudioView, {
        book: sampleBook,
        preview: true,
        initialStudioRequest: { tab: "branching", nonce: 99 },
      })));
    });
    await flushUi(act);
    const branchingTab = [...container.querySelectorAll('[role="tab"]')].find((b) => b.textContent?.includes("剧情推演"));
    assert.ok(branchingTab);
    assert.equal(branchingTab.getAttribute("aria-selected"), "true");
  } finally {
    await act(async () => { root.unmount(); });
    queryClient.clear();
    container.remove();
  }
});
