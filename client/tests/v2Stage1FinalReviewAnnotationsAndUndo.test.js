import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { nodeStyles } from "./support/nodeStyles.js";

test("reviewUndoHistory & finalReviewAnnotations handle multi-step undo, filtering, collapsing, stale evidence, and cross-chapter linking", async () => {
  const clientRoot = fileURLToPath(new URL("..", import.meta.url));
  const bundlePath = path.join(clientRoot, "tests", `.final-review-pure-${process.pid}-${Date.now()}.mjs`);
  const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
  try {
    await build({
      stdin: {
        resolveDir: clientRoot,
        loader: "ts",
        contents: `
export * from "./src/pages/directorNext/workspace/editing/reviewUndoHistory";
export * from "./src/pages/directorNext/workspace/finalReview/finalReviewAnnotations";
`,
      },
      bundle: true,
      platform: "node",
      format: "esm",
      packages: "external",
      outfile: bundlePath,
      alias: { "@": path.join(clientRoot, "src") },
      define: { "import.meta.env": "{}" },
      logLevel: "silent",
    });

    const mod = await import(pathToFileURL(bundlePath).href);

    // 1. Multi-step undo preserves earlier accepted edits on the same chapter and isolates other chapters
    const base = { "1": "原文一段", "2": "原文二段", "3": "原文三段" };
    const afterRound1 = { ...base, "1": "第一轮改写一段" };
    const afterRound2 = { ...afterRound1, "1": "第二轮改写一段", "2": "第二轮改写二段" };
    let stack = [];
    stack = mod.pushReviewUndoEntry(stack, mod.createReviewUndoEntry({
      chapterId: "ch-1",
      currentFields: base,
      nextFields: afterRound1,
      kind: "accept_suggestions",
      previousFindingResolutions: { "ch-1:0": null },
    }));
    stack = mod.pushReviewUndoEntry(stack, mod.createReviewUndoEntry({
      chapterId: "ch-2",
      currentFields: { "1": "二章原文" },
      nextFields: { "1": "二章改写" },
      kind: "accept_suggestions",
    }));
    stack = mod.pushReviewUndoEntry(stack, mod.createReviewUndoEntry({
      chapterId: "ch-1",
      currentFields: afterRound1,
      nextFields: afterRound2,
      kind: "accept_suggestions",
    }));
    assert.equal(mod.countChapterUndoEntries(stack, "ch-1"), 2);
    assert.equal(mod.countChapterUndoEntries(stack, "ch-2"), 1);

    const pop1 = mod.popChapterUndoEntry(stack, "ch-1");
    assert.ok(pop1.entry);
    stack = pop1.nextStack;
    const restoredAfterPop1 = mod.applyReviewUndoEntry(afterRound2, base, pop1.entry);
    assert.deepEqual(restoredAfterPop1, afterRound1);
    assert.equal(mod.countChapterUndoEntries(stack, "ch-2"), 1);

    const pop2 = mod.popChapterUndoEntry(stack, "ch-1");
    assert.ok(pop2.entry);
    stack = pop2.nextStack;
    const restoredAfterPop2 = mod.applyReviewUndoEntry(restoredAfterPop1, base, pop2.entry);
    assert.equal(restoredAfterPop2, undefined);
    const undoneResolutions = mod.applyFindingResolutionsUndo(
      { "ch-1:0": { status: "accepted", updatedAt: "2026-12-15T10:00:00.000Z", sourceHash: "h1" } },
      pop2.entry.previousFindingResolutions,
    );
    assert.equal(undoneResolutions["ch-1:0"], undefined);

    // 2. Filtering, resolved collapsing, stale evidence detection, and AI-structured cross-chapter linking
    const chapters = [
      {
        id: "ch-1",
        order: 1,
        title: "落钥",
        content: "窗外落雨。\n\n林晚把铜钥丢进了井里。",
        sourceHash: "h1",
        findings: null,
      },
      {
        id: "ch-2",
        order: 2,
        title: "重逢",
        content: "次日清晨。\n\n林晚从袖中掏出铜钥打开门锁。",
        sourceHash: "h2",
        findings: null,
      },
      {
        id: "ch-3",
        order: 3,
        title: "插曲",
        content: "集市喧闹。\n\n顾沉在茶铺停了一刻。",
        sourceHash: "h3",
        findings: null,
      },
    ];
    const reports = {
      "ch-1": [
        {
          paragraph: 2,
          quote: "林晚把铜钥丢进了井里。",
          problem: "弃钥动机略快。",
          advice: "补一句内心决断。",
          category: "continuity",
          characterNames: ["林晚"],
          crossChapterTag: "铜钥去向",
        },
        {
          paragraph: 1,
          quote: "窗外落雨。",
          problem: "开篇节奏偏平。",
          advice: "带入当下紧迫感。",
          category: "pacing",
        },
      ],
      "ch-2": [
        {
          paragraph: 2,
          quote: "林晚从袖中掏出铜钥打开门锁。",
          problem: "上一章已丢入井中，此处未交代来源。",
          advice: "写明这是备用铜钥。",
          category: "continuity",
          characterNames: ["林晚"],
          crossChapterTag: "铜钥去向",
        },
      ],
      "ch-3": [
        {
          paragraph: 2,
          quote: "顾沉在茶铺停了一刻。",
          problem: "旧版未分类建议。",
          advice: "略作精简。",
        },
      ],
    };
    const items = mod.collectReviewFindings(
      chapters,
      reports,
      { "ch-1": { "1": "窗外落雨。", "2": "林晚把铜钥收进了暗袋。" } },
      {
        "ch-1:1": { status: "kept", updatedAt: "2026-12-15T10:00:00.000Z", sourceHash: "h1" },
      },
    );
    assert.equal(items.length, 4);
    assert.equal(items[0].evidenceStale, true);
    assert.equal(items[1].isResolved, true);
    assert.equal(items[3].category, "uncategorized");

    const { activeItems, resolvedItems } = mod.partitionFindingsForCollapse(
      mod.filterReviewFindings(items, "ch-1", {
        scope: "chapter",
        category: "all",
        characterName: "all",
        status: "all",
      }),
    );
    assert.equal(activeItems.length, 1);
    assert.equal(resolvedItems.length, 1);
    assert.equal(resolvedItems[0].key, "ch-1:1");

    const byChar = mod.filterReviewFindings(items, "ch-1", {
      scope: "all_chapters",
      category: "all",
      characterName: "林晚",
      status: "all",
    });
    assert.deepEqual(byChar.map((i) => i.key), ["ch-1:0", "ch-2:0"]);

    const related = mod.findRelatedCrossChapterFindings(items, items[0]);
    assert.deepEqual(related.map((i) => i.key), ["ch-2:0"]);
    // Uncategorized / unrelated finding must not be linked via regex heuristics
    assert.deepEqual(mod.findRelatedCrossChapterFindings(items, items[3]), []);
  } finally {
    if (fs.existsSync(bundlePath)) fs.unlinkSync(bundlePath);
  }
});

test("FinalReviewDialog renders margin annotations, filters, resolved collapse, cross-chapter return trail, and unified step-by-step undo", async () => {
  const clientRoot = fileURLToPath(new URL("..", import.meta.url));
  const outputPath = path.join(clientRoot, "tests", `.final-review-ui-${process.pid}-${Date.now()}.mjs`);
  const { JSDOM } = createRequire(new URL("../../site/package.json", import.meta.url))("jsdom");
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost/" });
  const restore = [];
  const scrolledParagraphs = [];
  let handle = null;

  const globals = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    localStorage: dom.window.localStorage,
    sessionStorage: dom.window.sessionStorage,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const key of [
    "HTMLElement",
    "HTMLFormElement",
    "HTMLButtonElement",
    "HTMLInputElement",
    "HTMLSelectElement",
    "HTMLTextAreaElement",
    "SVGElement",
    "DocumentFragment",
    "Node",
    "Element",
    "Event",
    "CustomEvent",
    "MouseEvent",
    "KeyboardEvent",
    "MutationObserver",
  ]) {
    globals[key] = dom.window[key];
  }
  dom.window.HTMLElement.prototype.scrollIntoView = function () {
    const key = this.getAttribute?.("data-paragraph-key");
    if (key != null) scrolledParagraphs.push(key);
  };
  if (!dom.window.ResizeObserver) {
    dom.window.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
  globals.ResizeObserver = dom.window.ResizeObserver;

  for (const [key, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    restore.push(() => (old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key]));
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }

  try {
    const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
    await build({
      stdin: {
        resolveDir: clientRoot,
        loader: "tsx",
        contents: `
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { setLocale } from "./src/i18n";
import { FinalReviewDialog } from "./src/pages/directorNext/workspace/finalReview/FinalReviewDialog";

export async function mountFinalReview() {
  await setLocale("zh-CN");
  const cache = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity, gcTime: Infinity },
      mutations: { retry: false, gcTime: 0 },
    },
  });
  let root = createRoot(document.getElementById("root"));
  let activeCache = cache;
  const render = (targetRoot = root, targetCache = activeCache) => targetRoot.render(
    <QueryClientProvider client={targetCache}>
      <FinalReviewDialog novelId="novel-review-ui" onClose={() => {}} />
    </QueryClientProvider>,
  );
  const flush = (fn) => act(async () => {
    await fn?.();
    await new Promise((resolve) => setTimeout(resolve, 40));
  });
  await flush(() => render());
  await flush();
  return {
    flush,
    remount: async () => {
      await new Promise((resolve) => setTimeout(resolve, 420));
      await flush(() => root.unmount());
      activeCache.clear();
      activeCache = new QueryClient({
        defaultOptions: {
          queries: { retry: false, staleTime: Infinity, gcTime: Infinity },
          mutations: { retry: false, gcTime: 0 },
        },
      });
      root = createRoot(document.getElementById("root"));
      await flush(() => render(root, activeCache));
      await flush();
    },
    cleanup: async () => {
      await flush(() => root.unmount());
      activeCache.clear();
    },
  };
}
`,
      },
      bundle: true,
      platform: "node",
      format: "esm",
      packages: "external",
      jsx: "automatic",
      alias: { "@": path.join(clientRoot, "src") },
      define: { "import.meta.env": "{}" },
      outfile: outputPath,
      logLevel: "silent",
      plugins: [
        nodeStyles,
        {
          name: "final-review-ui-fixtures",
          setup(builder) {
            builder.onResolve({ filter: /^@\/components\/ui\/dialog$/ }, () => ({
              path: "dialog",
              namespace: "fixture",
            }));
            builder.onResolve({ filter: /^\.\/api$/ }, () => ({
              path: "final-review-api",
              namespace: "fixture",
            }));
            builder.onResolve({ filter: /^\.\.\/editing\/discussion\/ReviewDiscussion$/ }, () => ({
              path: "review-discussion",
              namespace: "fixture",
            }));
            builder.onLoad({ filter: /.*/, namespace: "fixture" }, (args) => {
              if (args.path === "dialog") {
                return {
                  resolveDir: clientRoot,
                  loader: "tsx",
                  contents: `
import React from "react";
export const Dialog = ({ open, children }) => (open ? <section role="dialog">{children}</section> : null);
export const AppDialogContent = ({ title, description, footer, children }) => (
  <section>
    <h2>{title}</h2>
    <p>{description}</p>
    {children}
    <footer>{footer}</footer>
  </section>
);
`,
                };
              }
              if (args.path === "final-review-api") {
                return {
                  resolveDir: clientRoot,
                  loader: "ts",
                  contents: `
export async function readFinalReview() {
  return {
    version: "${"a".repeat(64)}",
    confirmedVersion: window.testConfirmedVersion ?? null,
    chapters: [
      {
        id: "ch-1",
        order: 1,
        title: "雨夜失钥",
        content: "窗外雷声滚滚。\\n\\n林晚把铜钥丢进了深井。\\n\\n顾沉转身离去。",
        sourceHash: "hash-ch-1",
        findings: [
          {
            paragraph: 2,
            quote: "林晚把铜钥丢进了深井。",
            problem: "林晚弃钥的动机交代偏略。",
            advice: "补一句她弃钥时的犹豫。",
            category: "continuity",
            characterNames: ["林晚"],
            crossChapterTag: "铜钥去向",
          },
          {
            paragraph: 3,
            quote: "顾沉转身离去。",
            problem: "结尾收束偏急。",
            advice: "增加一个回头动作。",
            category: "pacing",
            characterNames: ["顾沉"],
          },
        ],
      },
      {
        id: "ch-2",
        order: 2,
        title: "旧门重开",
        content: "天色微亮。\\n\\n林晚取出铜钥打开了祠堂门。",
        sourceHash: "hash-ch-2",
        findings: [
          {
            paragraph: 2,
            quote: "林晚取出铜钥打开了祠堂门。",
            problem: "上章铜钥已落井，此处未说明来源。",
            advice: "写明这是另一把备用铜钥。",
            category: "continuity",
            characterNames: ["林晚"],
            crossChapterTag: "铜钥去向",
          },
        ],
      },
    ],
  };
}
export async function readFinalDeliveryReadiness() { return null; }
export async function inspectChapter() { return []; }
export async function approveManuscript() { return { confirmedVersion: "${"b".repeat(64)}" }; }
export async function downloadFinalManuscript() {}
`,
                };
              }
              return {
                resolveDir: clientRoot,
                loader: "tsx",
                contents: `
import React from "react";
export function ReviewDiscussion({ draft, onAccept }) {
  return (
    <section data-discussion-fixture>
      <button
        type="button"
        data-accept-round="1"
        onClick={() => onAccept([{ field: "2", before: draft["2"], value: "林晚咬了咬牙，把铜钥丢进了深井。", reason: "补充弃钥犹豫" }])}
      >
        采纳第一轮改法
      </button>
      <button
        type="button"
        data-accept-round="2"
        onClick={() => onAccept([{ field: "2", before: draft["2"], value: "林晚深吸一口气，将铜钥狠心投入深井。", reason: "再强化动作" }])}
      >
        采纳第二轮改法
      </button>
    </section>
  );
}
`,
              };
            });
          },
        },
      ],
    });

    const { mountFinalReview } = await import(pathToFileURL(outputPath).href);
    const doc = dom.window.document;
    handle = await mountFinalReview();

    const findButton = (text) => [...doc.querySelectorAll("button")].find((el) => el.textContent?.trim() === text);
    const findButtonContaining = (text) => [...doc.querySelectorAll("button")].find((el) => el.textContent?.includes(text));

    // 1. Margin annotations appear right beside paragraph 2 and paragraph 3
    const p2Notes = doc.querySelector('[data-margin-annotations="2"]');
    const p3Notes = doc.querySelector('[data-margin-annotations="3"]');
    assert.ok(p2Notes?.textContent?.includes("林晚弃钥的动机交代偏略。"));
    assert.ok(p3Notes?.textContent?.includes("结尾收束偏急。"));

    // 2. Click paragraph 3's margin annotation -> focuses ch-1:1 and scrolls to paragraph 3
    await handle.flush(() => p3Notes.querySelector("button").click());
    assert.equal(scrolledParagraphs.at(-1), "3");

    // 3. Keep original on ch-1:1 -> collapses under "已处理问题（1）· 展开"
    const ch1Finding1 = doc.querySelector('[data-finding-key="ch-1:1"]');
    const keepBtn = [...ch1Finding1.querySelectorAll("button")].find((el) => el.textContent?.trim() === "保留原文");
    await handle.flush(() => keepBtn.click());
    assert.equal(Boolean(doc.querySelector('[data-finding-key="ch-1:1"]')), false, "Resolved finding should collapse by default");
    const collapseToggle = findButtonContaining("已处理问题（1）");
    assert.ok(collapseToggle, "Expected collapsed resolved toggle");
    await handle.flush(() => collapseToggle.click());
    assert.equal(Boolean(doc.querySelector('[data-finding-key="ch-1:1"]')), true, "Expanded resolved section should show ch-1:1");

    // Reopen ch-1:1
    const reopenBtn = [...doc.querySelector('[data-finding-key="ch-1:1"]').querySelectorAll("button")]
      .find((el) => el.textContent?.trim() === "重新打开");
    await handle.flush(() => reopenBtn.click());
    assert.equal(doc.querySelector('[data-finding-key="ch-1:1"]')?.getAttribute("data-finding-status"), "open");

    // 4. Focus ch-1:0 -> displays cross-chapter related button for Ch. 2 Para. 2; jump & return back!
    await handle.flush(() => p2Notes.querySelector("button").click());
    const crossJumpBtn = findButton("第 2 章 · 第 2 段");
    assert.ok(crossJumpBtn, "Expected cross-chapter link button to Ch. 2 Para. 2");
    await handle.flush(() => crossJumpBtn.click());
    assert.ok(doc.body.textContent.includes("第 2 章 · 旧门重开"));
    const returnBtn = findButtonContaining("返回上一处（第 1 章）");
    assert.ok(returnBtn, "Expected return button back to Chapter 1");
    await handle.flush(() => returnBtn.click());
    assert.ok(doc.body.textContent.includes("第 1 章 · 雨夜失钥"));

    // 5. Filter across all chapters by character "林晚" -> shows ch-1:0 and ch-2:0, hides ch-1:1 (顾沉)
    await handle.flush(() => findButtonContaining("全书已查问题").click());
    const charSelect = doc.querySelector('[role="combobox"][aria-label="全部人物"]');
    assert.ok(charSelect);
    await handle.flush(() => {
      charSelect.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    const linwanOption = [...doc.querySelectorAll('[role="option"]')].find((el) => el.textContent?.trim() === "林晚");
    assert.ok(linwanOption);
    await handle.flush(() => {
      linwanOption.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    assert.equal(Boolean(doc.querySelector('[data-finding-key="ch-1:0"]')), true);
    assert.equal(Boolean(doc.querySelector('[data-finding-key="ch-2:0"]')), true);
    assert.equal(Boolean(doc.querySelector('[data-finding-key="ch-1:1"]')), false);
    await handle.flush(() => findButton("清除筛选").click());
    await handle.flush(() => findButton("本章问题").click());

    // 6. Accept 2 rounds on paragraph 2 -> auto-marks finding ch-1:0 as accepted + evidenceStale, then step-by-step Undo!
    await handle.flush(() => doc.querySelector('[data-accept-round="1"]').click());
    await handle.flush(() => doc.querySelector('[data-accept-round="2"]').click());
    assert.ok(doc.querySelector('[data-paragraph-key="2"]').textContent.includes("将铜钥狠心投入深井"));
    const undoBtn2 = findButton("撤销上一步（2）");
    assert.ok(undoBtn2, "Expected unified undo button with 2 steps");

    // Undo step 2 -> preserves Round 1!
    await handle.flush(() => undoBtn2.click());
    assert.ok(doc.querySelector('[data-paragraph-key="2"]').textContent.includes("咬了咬牙"));
    const undoBtn1 = findButton("撤销上一步（1）");
    assert.ok(undoBtn1, "Expected unified undo button with 1 step remaining");

    // Undo step 1 -> restores original text AND reopens ch-1:0 back to open!
    await handle.flush(() => undoBtn1.click());
    assert.ok(doc.querySelector('[data-paragraph-key="2"]').textContent.includes("林晚把铜钥丢进了深井。"));
    assert.equal(findButtonContaining("撤销上一步"), undefined);
    assert.equal(doc.querySelector('[data-finding-key="ch-1:0"]')?.getAttribute("data-finding-status"), "open");

    // 7. Regression: accept suggestion -> finding collapses as accepted -> single-paragraph undo ("撤回第 2 段修改") reopens finding and persists cleanly across reopen
    await handle.flush(() => doc.querySelector('[data-accept-round="1"]').click());
    assert.equal(Boolean(doc.querySelector('[data-finding-key="ch-1:0"]')), false, "Accepted finding should collapse by default");
    const singleUndoBtn = findButton("撤回第 2 段修改");
    assert.ok(singleUndoBtn, "Expected single-paragraph undo button for paragraph 2");
    await handle.flush(() => singleUndoBtn.click());
    assert.ok(doc.querySelector('[data-paragraph-key="2"]').textContent.includes("林晚把铜钥丢进了深井。"));
    assert.equal(
      doc.querySelector('[data-finding-key="ch-1:0"]')?.getAttribute("data-finding-status"),
      "open",
      "Single-paragraph undo must reopen auto-accepted finding on that paragraph",
    );
    await handle.remount();
    assert.equal(
      doc.querySelector('[data-finding-key="ch-1:0"]')?.getAttribute("data-finding-status"),
      "open",
      "Reopening after single-paragraph undo must not revive stale accepted resolution",
    );
    // Continuing after approval starts a new review, even if the original receipt still exists.
    dom.window.testConfirmedVersion = "c".repeat(64);
    await handle.remount();
    await handle.flush(() => findButton("继续核对正文").click());
    await handle.flush(() => doc.querySelector('[data-accept-round="1"]').click());
    const accepted = doc.querySelector('[data-paragraph-key="2"]').textContent;
    assert.ok(accepted.includes("林晚咬了咬牙"));
    await handle.remount();
    assert.ok(doc.querySelector('[data-paragraph-key="2"]').textContent.includes("林晚咬了咬牙"));
    assert.ok(findButton("撤回第 2 段修改"));
  } finally {
    if (handle) await handle.cleanup();
    restore.reverse().forEach((reset) => reset());
    dom.window.close();
    if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath);
  }
});
