import assert from "node:assert/strict";
import test from "node:test";
import { mountEnvironment } from "./support/strictComponentHarness.js";
import zhBookEdit from "../src/i18n/locales/zh-CN/features/directorNext/bookEditAgent.ts";
import enBookEdit from "../src/i18n/locales/en/features/directorNext/bookEditAgent.ts";
import zhReaderStudio from "../src/i18n/locales/zh-CN/features/directorNext/readerStudio.ts";
import enReaderStudio from "../src/i18n/locales/en/features/directorNext/readerStudio.ts";

async function flushUi(act, rounds = 4) {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

test("Stage B2/B3: AI Writing Assistant & directoryGroups zh-CN/en i18n parity with zero CJK leaks", () => {
  assert.equal(zhBookEdit.bookEditAgentButton, "AI 创作助手");
  assert.equal(zhBookEdit.bookEditAgentTitle, "AI 创作助手");
  assert.equal(enBookEdit.bookEditAgentButton, "AI Writing Assistant");
  assert.equal(enBookEdit.bookEditAgentTitle, "AI Writing Assistant");

  const zhBookKeys = Object.keys(zhBookEdit).sort();
  const enBookKeys = Object.keys(enBookEdit).sort();
  assert.deepEqual(zhBookKeys, enBookKeys);
  assert.doesNotMatch(JSON.stringify(enBookEdit), /[\u4e00-\u9fff]/, "en bookEditAgent must not leak CJK");

  const zhGroupKeys = Object.keys(zhReaderStudio.directoryGroups).sort();
  const enGroupKeys = Object.keys(enReaderStudio.directoryGroups).sort();
  assert.deepEqual(zhGroupKeys, enGroupKeys);
  assert.deepEqual(zhGroupKeys, ["creativeTools", "manuscript", "overview", "readerRevision", "storyMaterials"]);
  assert.doesNotMatch(JSON.stringify(enReaderStudio.directoryGroups), /[\u4e00-\u9fff]/);
});

test("Stage B2 behavioral: BookAssistantContextActions renders chapter vs world quick actions and routes clicks cleanly", async (t) => {
  const { require, document, components } = await mountEnvironment(t, "http://localhost/", [
    "export { BookAssistantContextActions } from './pages/directorNext/workspace/bookEditAgent/BookAssistantContextActions';",
    "export { setLocale } from './i18n';",
  ], { visual: true });

  const { act, createElement } = require("react");
  const { createRoot } = require("react-dom/client");
  await components.setLocale("zh-CN");

  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);

  try {
    const prefilled = [];
    const coldReadCalls = [];
    const reviseCalls = [];
    const studioTabCalls = [];

    // 1. Readable chapter focus
    await act(async () => {
      root.render(createElement(components.BookAssistantContextActions, {
        focusContext: {
          label: "第 12 章 · 雨夜旧信",
          context: "chapter context",
          kind: "chapter",
          chapterId: "ch-12",
          chapterOrder: 12,
          chapterTitle: "雨夜旧信",
          hasProse: true,
        },
        onPrefillPrompt: (text) => prefilled.push(text),
        onOpenChapterReader: (id) => coldReadCalls.push(id),
        onInspectChapter: (id) => reviseCalls.push(id),
        onOpenStudioTab: (tab) => studioTabCalls.push(tab),
      }));
    });
    await flushUi(act);

    const findBtn = (label) => [...container.querySelectorAll("button")].find((b) => b.textContent?.includes(label));
    assert.ok(container.textContent?.includes("当前关注：第 12 章 · 雨夜旧信"));

    const coldReadBtn = findBtn("独立试读本章");
    const reviseBtn = findBtn("精修本章");
    const diagnoseBtn = findBtn("检查本章问题");
    const downstreamBtn = findBtn("调整后续剧情");
    assert.ok(coldReadBtn && reviseBtn && diagnoseBtn && downstreamBtn);

    await act(async () => { coldReadBtn.click(); });
    await act(async () => { reviseBtn.click(); });
    await act(async () => { diagnoseBtn.click(); });
    await act(async () => { downstreamBtn.click(); });

    assert.deepEqual(coldReadCalls, ["ch-12"]);
    assert.deepEqual(reviseCalls, ["ch-12"]);
    assert.equal(prefilled.length, 2);
    assert.ok(prefilled[0].includes("第 12 章"));
    assert.ok(prefilled[1].includes("雨夜旧信"));

    // 2. World focus
    await act(async () => {
      root.render(createElement(components.BookAssistantContextActions, {
        focusContext: {
          label: "世界观设定",
          context: "world context",
          kind: "world",
        },
        onPrefillPrompt: (text) => prefilled.push(text),
        onOpenStudioTab: (tab) => studioTabCalls.push(tab),
      }));
    });
    await flushUi(act);

    const worldBtn = findBtn("检查设定一致性");
    const openReaderBtn = findBtn("打开独立试读");
    const openSecondDraftBtn = findBtn("打开全书精修");
    assert.ok(worldBtn && openReaderBtn && openSecondDraftBtn);

    await act(async () => { worldBtn.click(); });
    await act(async () => { openReaderBtn.click(); });
    await act(async () => { openSecondDraftBtn.click(); });

    assert.equal(prefilled.length, 3);
    assert.deepEqual(studioTabCalls, ["reader", "second_draft"]);
  } finally {
    await act(async () => { root.unmount(); });
    container.remove();
  }
});

test("Stage B3 behavioral: ResourceDirectory groups into 5 clear sections and deep-links studio tabs", async (t) => {
  const { require, document, components } = await mountEnvironment(t, "http://localhost/", [
    "export { ResourceDirectory } from './pages/directorNext/workspace/ResourceDirectory';",
    "export { setLocale } from './i18n';",
  ], { visual: true });

  const { act, createElement } = require("react");
  const { createRoot } = require("react-dom/client");
  await components.setLocale("zh-CN");

  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);

  const sampleBook = {
    novel: { id: "n1", title: "测试书", estimatedChapterCount: 20, status: "writing" },
    chapters: [{ id: "c1", order: 1, title: "第一章", content: "正文", wordCount: 100, status: "completed", updatedAt: "", qualityDebt: null }],
    planning: null,
    materials: {
      description: "",
      world: null,
      volumes: [],
      characters: [],
    },
  };

  try {
    const selectedTabs = [];
    const selectedItems = [];

    await act(async () => {
      root.render(createElement(components.ResourceDirectory, {
        book: sampleBook,
        selected: { kind: "reader_studio" },
        activeStudioTab: "second_draft",
        onSelect: (item) => selectedItems.push(item),
        onSelectStudioTab: (tab) => selectedTabs.push(tab),
      }));
    });
    await flushUi(act);

    const text = container.textContent ?? "";
    for (const heading of ["全书概览", "大纲与正文", "试读与精修", "故事资料", "创作工具"]) {
      assert.ok(text.includes(heading), `directory should include group heading: ${heading}`);
    }

    // Active studio tab gets aria-current="true"
    const secondDraftBtn = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("二稿精修"));
    assert.ok(secondDraftBtn);
    assert.equal(secondDraftBtn.getAttribute("aria-current"), "true");

    // Deep-link clicks route to exact studio tabs
    const prefsBtn = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("本书创作偏好"));
    const branchingBtn = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("剧情推演"));
    const learningBtn = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("拆书学习"));
    const reviewBtn = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("专项审查"));
    assert.ok(prefsBtn && branchingBtn && learningBtn && reviewBtn);

    await act(async () => { prefsBtn.click(); });
    await act(async () => { branchingBtn.click(); });
    await act(async () => { learningBtn.click(); });
    await act(async () => { reviewBtn.click(); });

    assert.deepEqual(selectedTabs, ["preferences", "branching", "learning", "focused_review"]);
    assert.equal(selectedItems.length, 0);
  } finally {
    await act(async () => { root.unmount(); });
    container.remove();
  }
});
