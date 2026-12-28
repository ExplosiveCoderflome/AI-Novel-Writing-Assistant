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

test("Stage B2 behavioral: selection context injects excerpt into focusContext and drives selection quick actions", async (t) => {
  const { require, document, components } = await mountEnvironment(t, "http://localhost/", [
    "export { BookAssistantContextActions } from './pages/directorNext/workspace/bookEditAgent/BookAssistantContextActions';",
    "export { withFocusSelection, normalizeFocusSelectedText } from './pages/directorNext/workspace/workspaceFocus';",
    "export { setLocale } from './i18n';",
  ], { visual: true });

  const { act, createElement } = require("react");
  const { createRoot } = require("react-dom/client");
  await components.setLocale("zh-CN");

  // 1. Pure helper checks
  assert.equal(components.normalizeFocusSelectedText("   \n  "), null);
  assert.equal(components.normalizeFocusSelectedText("第一句\n\n  第二句 "), "第一句 第二句");
  const longText = "甲".repeat(300);
  const truncated = components.normalizeFocusSelectedText(longText, 40);
  assert.equal(truncated.length, 40);
  assert.ok(truncated.endsWith("…"));

  const baseChapterFocus = {
    label: "第 5 章 · 暗室旧账",
    context: "作者当前正在阅读第 5 章《暗室旧账》。",
    kind: "chapter",
    chapterId: "ch-5",
    chapterOrder: 5,
    chapterTitle: "暗室旧账",
    hasProse: true,
  };
  const enriched = components.withFocusSelection(baseChapterFocus, "  他把铜钥匙塞进袖口，却没告诉门外的阿青。 ");
  assert.equal(enriched.selectedText, "他把铜钥匙塞进袖口，却没告诉门外的阿青。");
  assert.ok(enriched.context.includes("他把铜钥匙塞进袖口，却没告诉门外的阿青。"));

  // Non-chapter or unwritten chapter must ignore selectedText
  const worldFocus = components.withFocusSelection({ label: "世界观", context: "world", kind: "world" }, "ignored");
  assert.equal(worldFocus.selectedText, undefined);

  // 2. Component interaction checks
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);

  try {
    const prefilled = [];
    const refineSelectionCalls = [];
    let clearedCount = 0;

    await act(async () => {
      root.render(createElement(components.BookAssistantContextActions, {
        focusContext: enriched,
        onPrefillPrompt: (text) => prefilled.push(text),
        onInspectChapterSelection: (id, quote) => refineSelectionCalls.push({ id, quote }),
        onClearSelection: () => { clearedCount += 1; },
      }));
    });
    await flushUi(act);

    const selectionCard = container.querySelector("[data-assistant-selection-context]");
    assert.ok(selectionCard, "selection context strip should render when selectedText is present");
    assert.ok(selectionCard.textContent?.includes("他把铜钥匙塞进袖口，却没告诉门外的阿青。"));

    const findBtn = (label) => [...container.querySelectorAll("button")].find((b) => b.textContent?.includes(label));
    const refineSelBtn = findBtn("精修这段选区");
    const checkLogicBtn = findBtn("检查这段逻辑与设定");
    const downstreamBtn = findBtn("评估这段对后续影响");
    const clearBtn = container.querySelector('button[aria-label="清除选区关注"]');
    assert.ok(refineSelBtn && checkLogicBtn && downstreamBtn && clearBtn);

    await act(async () => { refineSelBtn.click(); });
    await act(async () => { checkLogicBtn.click(); });
    await act(async () => { downstreamBtn.click(); });
    await act(async () => { clearBtn.click(); });

    assert.deepEqual(refineSelectionCalls, [{ id: "ch-5", quote: "他把铜钥匙塞进袖口，却没告诉门外的阿青。" }]);
    assert.equal(prefilled.length, 2);
    assert.ok(prefilled[0].includes("第 5 章") && prefilled[0].includes("他把铜钥匙塞进袖口"));
    assert.ok(prefilled[1].includes("暗室旧账") && prefilled[1].includes("他把铜钥匙塞进袖口"));
    assert.equal(clearedCount, 1);

    // Verify English locale renders cleanly without CJK in button labels
    await components.setLocale("en");
    await act(async () => {
      root.render(createElement(components.BookAssistantContextActions, {
        focusContext: { ...baseChapterFocus, selectedText: "He hid the brass key in his sleeve." },
        onPrefillPrompt: () => {},
        onInspectChapterSelection: () => {},
        onClearSelection: () => {},
      }));
    });
    await flushUi(act);
    const enSelCard = container.querySelector("[data-assistant-selection-context]");
    assert.ok(enSelCard?.textContent?.includes("Refine Selection"));
    assert.ok(enSelCard?.textContent?.includes("Check Selection Logic"));
    assert.doesNotMatch(enSelCard?.textContent ?? "", /[\u4e00-\u9fff]/);
  } finally {
    await act(async () => { root.unmount(); });
    container.remove();
  }
});

test("Stage B2 behavioral: long selection preserves untruncated raw quote and exact occurrenceIndex, and ChapterReader preserves selection when clicking assistant surface", async (t) => {
  const { require, dom, document, components } = await mountEnvironment(t, "http://localhost/", [
    "export { BookAssistantContextActions } from './pages/directorNext/workspace/bookEditAgent/BookAssistantContextActions';",
    "export { withFocusSelection } from './pages/directorNext/workspace/workspaceFocus';",
    "export { ChapterReader } from './pages/directorNext/workspace/ChapterReader';",
    "export { DirectorHeaderTools } from './pages/directorNext/components/DirectorHeaderTools';",
    "export { setLocale } from './i18n';",
  ], { visual: true });
  const window = dom.window;

  const { act, createElement } = require("react");
  const { createRoot } = require("react-dom/client");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  await components.setLocale("zh-CN");

  // 1. Long selection (>240 chars) + occurrenceIndex=2 passes untruncated raw quote & exact occurrenceIndex
  const longQuote = "雨点砸在瓦片上，他把账本折成三折藏进衣襟里，没有回头看院门口的灯笼。".repeat(9);
  assert.ok(longQuote.length > 260);
  const enriched = components.withFocusSelection({
    label: "第 8 章 · 雨夜藏账",
    context: "作者正在阅读第 8 章。",
    kind: "chapter",
    chapterId: "ch-8",
    chapterOrder: 8,
    chapterTitle: "雨夜藏账",
    hasProse: true,
  }, longQuote, 2);

  assert.equal(enriched.selectedText.length, 240);
  assert.ok(enriched.selectedText.endsWith("…"));
  assert.equal(enriched.selectedTextRaw, longQuote);
  assert.equal(enriched.selectedQuoteOccurrenceIndex, 2);

  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false, gcTime: 0 },
    },
  });

  try {
    const inspectCalls = [];
    await act(async () => {
      root.render(createElement(components.BookAssistantContextActions, {
        focusContext: enriched,
        onPrefillPrompt: () => {},
        onInspectChapterSelection: (chapterId, quote, occurrenceIndex) => {
          inspectCalls.push({ chapterId, quote, occurrenceIndex });
        },
      }));
    });
    await flushUi(act);

    const refineBtn = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("精修这段选区"));
    assert.ok(refineBtn);
    await act(async () => { refineBtn.click(); });
    assert.deepEqual(inspectCalls, [{ chapterId: "ch-8", quote: longQuote, occurrenceIndex: 2 }]);

    // 2. ChapterReader preserves selected prose when clicking DirectorHeaderTools assistant button
    const selectionEvents = [];
    const prose = "门轴吱呀响了一声。\n\n门轴吱呀响了一声，他又回头看了一眼。";
    const sampleChapter = {
      id: "ch-8",
      order: 8,
      title: "雨夜藏账",
      content: prose,
      wordCount: prose.length,
      status: "completed",
      updatedAt: "2026-12-28T10:00:00Z",
      qualityDebt: null,
    };

    await act(async () => {
      root.render(
        createElement(
          QueryClientProvider,
          { client: queryClient },
          createElement(
            "div",
            null,
            createElement(components.DirectorHeaderTools, {
              showBookEdit: true,
              bookEditOpen: false,
              onToggleBookEdit: () => {},
            }),
            createElement("button", { type: "button", id: "outside-neutral-btn" }, "其他区域"),
            createElement(components.ChapterReader, {
              novelId: "novel-sel-test",
              chapter: sampleChapter,
              characters: [],
              chapters: [sampleChapter],
              readingDisplay: { fontSize: "base", lineHeight: "relaxed", maxWidth: "comfortable" },
              onReadingDisplayChange: () => {},
              onCharacter: () => {},
              onChapter: () => {},
              onSelectionTextChange: (text, occurrenceIndex) => {
                selectionEvents.push({ text, occurrenceIndex });
              },
            }),
          ),
        ),
      );
    });
    await flushUi(act);

    const assistantToggleBtn = container.querySelector('[data-ai-assistant-surface="toggle"]');
    assert.ok(assistantToggleBtn, "DirectorHeaderTools assistant toggle must expose data-ai-assistant-surface='toggle'");

    const secondParagraph = container.querySelector('[data-paragraph-index="1"]');
    assert.ok(secondParagraph && secondParagraph.firstChild, "second paragraph should render");

    // Simulate selecting the 2nd occurrence of "门轴吱呀响了一声" in paragraph 1
    let mockCollapsed = false;
    const range = document.createRange();
    range.setStart(secondParagraph.firstChild, 0);
    range.setEnd(secondParagraph.firstChild, 8);
    range.getBoundingClientRect = () => ({ top: 40, bottom: 60, left: 10, right: 120, width: 110, height: 20 });
    window.getSelection = () => ({
      isCollapsed: mockCollapsed,
      rangeCount: mockCollapsed ? 0 : 1,
      toString: () => (mockCollapsed ? "" : "门轴吱呀响了一声"),
      getRangeAt: () => range,
    });

    await act(async () => {
      secondParagraph.dispatchEvent(new window.MouseEvent("mousedown", { bubbles: true }));
      window.dispatchEvent(new window.MouseEvent("mouseup", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 120));
    });
    await flushUi(act);

    const lastSelected = selectionEvents[selectionEvents.length - 1];
    assert.deepEqual(lastSelected, { text: "门轴吱呀响了一声", occurrenceIndex: 1 });

    // Now click the assistant toggle button (browser collapses DOM selection on mousedown!)
    const eventsBeforeAssistantClick = selectionEvents.length;
    await act(async () => {
      assistantToggleBtn.dispatchEvent(new window.MouseEvent("mousedown", { bubbles: true }));
      mockCollapsed = true;
      document.dispatchEvent(new window.Event("selectionchange"));
      assistantToggleBtn.dispatchEvent(new window.MouseEvent("mouseup", { bubbles: true }));
      // Even an async selectionchange after mouseup must NOT clear selection
      document.dispatchEvent(new window.Event("selectionchange"));
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    await flushUi(act);

    assert.equal(
      selectionEvents.length,
      eventsBeforeAssistantClick,
      "clicking assistant toggle must NOT clear selected prose before drawer opens",
    );

    // Clicking an unrelated outside element MUST clear selection normally
    const outsideBtn = container.querySelector("#outside-neutral-btn");
    assert.ok(outsideBtn);
    await act(async () => {
      outsideBtn.dispatchEvent(new window.MouseEvent("mousedown", { bubbles: true }));
    });
    await flushUi(act);
    assert.equal(selectionEvents[selectionEvents.length - 1]?.text, null);
  } finally {
    await act(async () => { root.unmount(); });
    container.remove();
    queryClient.clear();
  }
});
