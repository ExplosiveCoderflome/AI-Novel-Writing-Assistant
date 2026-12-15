import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { nodeStyles } from "./support/nodeStyles.js";

test("ChapterReader displays ambiguous evidence notice, cycles through matching paragraphs, and clears stale locate state on edit or new content", async () => {
  const clientRoot = fileURLToPath(new URL("..", import.meta.url));
  const outputPath = path.join(clientRoot, "tests", `.chapter-reader-locate-${process.pid}-${Date.now()}.mjs`);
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
    "HTMLButtonElement",
    "HTMLInputElement",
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
    const idx = this.getAttribute?.("data-paragraph-index");
    if (idx != null) scrolledParagraphs.push(Number(idx));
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
import { i18n, setLocale } from "./src/i18n";
import { apiClient } from "./src/api/client";
import { ChapterReader } from "./src/pages/directorNext/workspace/ChapterReader";

export async function mountReader(initialChapter) {
  await setLocale("zh-CN");
  apiClient.defaults.adapter = async (config) => ({
    config,
    status: 200,
    statusText: "OK",
    headers: {},
    data: { success: true, data: { contrastPairs: [] } },
  });
  const cache = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity, gcTime: Infinity },
      mutations: { retry: false, gcTime: 0 },
    },
  });
  const root = createRoot(document.getElementById("root"));
  let currentChapter = initialChapter;
  const render = () => root.render(
    <QueryClientProvider client={cache}>
      <ChapterReader
        novelId="novel-locate-test"
        chapter={currentChapter}
        chapters={[currentChapter]}
        characters={[]}
        canInlineEdit
        readingDisplay={{ fontSize: 17, font: "default" }}
        onReadingDisplayChange={() => {}}
        onCharacter={() => {}}
        onChapter={() => {}}
      />
    </QueryClientProvider>,
  );
  const flush = (fn) => act(async () => {
    await fn?.();
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  await flush(render);
  return {
    flush,
    t: (key) => i18n.t(key, { ns: "directorNext" }),
    updateChapter: (nextChapter) => flush(() => {
      currentChapter = nextChapter;
      render();
    }),
    cleanup: async () => {
      await flush(() => root.unmount());
      cache.clear();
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
          name: "chapter-reader-locate-fixture",
          setup(builder) {
            builder.onResolve({ filter: /^\.\/changes\/ChapterChangeReportPanel$/ }, () => ({
              path: "change-report-fixture",
              namespace: "fixture",
            }));
            builder.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
              resolveDir: clientRoot,
              loader: "tsx",
              contents: `
import React from "react";
export function ChapterChangeReportPanel({ onLocateEvidence }) {
  return (
    <section data-change-report-fixture>
      <button type="button" data-locate="ambiguous" onClick={() => onLocateEvidence(["我会回来的。"])}>
        定位重复句
      </button>
      <button type="button" data-locate="disambiguated" onClick={() => onLocateEvidence(["我会回来的。", "林晚收起铜钥，低声道：“我会回来的。”"])}>
        定位林晚原句
      </button>
      <button type="button" data-locate="missing" onClick={() => onLocateEvidence(["完全不存在的原句"])}>
        定位缺失句
      </button>
    </section>
  );
}
`,
            }));
          },
        },
      ],
    });

    const { mountReader } = await import(pathToFileURL(outputPath).href);
    const doc = dom.window.document;
    const baseChapter = {
      id: "ch-locate-1",
      order: 1,
      title: "雨夜旧账",
      content: [
        "顾沉说：“我会回来的。”说完便转身走入雨幕。",
        "厅内只剩烛火轻轻摇曳。",
        "林晚收起铜钥，低声道：“我会回来的。”",
      ].join("\n\n"),
      hasContent: true,
      contentAvailability: "loaded",
      contentHash: "hash-v1",
      contentVersion: "ver-1",
      status: "completed",
      qualityDebt: null,
      wordCount: 52,
      updatedAt: "2026-12-15T10:00:00.000Z",
      authorProvenance: "ai_generated",
      humanEditedAt: null,
    };

    handle = await mountReader(baseChapter);

    const findButton = (text) => [...doc.querySelectorAll("button")].find((el) => el.textContent?.trim() === text);
    const highlightedParagraphIndices = () => [...doc.querySelectorAll("p[data-paragraph-index]")]
      .filter((el) => el.className.includes("bg-primary/12"))
      .map((el) => Number(el.getAttribute("data-paragraph-index")));

    // 1. Trigger ambiguous short quote -> shows 1/2 notice + "下一处" button + highlights paragraph 0
    await handle.flush(() => doc.querySelector('[data-locate="ambiguous"]').click());
    assert.ok(doc.body.textContent.includes("本章有 2 处包含该引句（当前第 1/2 处）"));
    assert.deepEqual(highlightedParagraphIndices(), [0]);
    assert.equal(scrolledParagraphs.at(-1), 0);

    const nextMatchBtn = findButton("下一处");
    assert.ok(nextMatchBtn, "Expected '下一处' button when multiple candidate paragraphs match");

    // 2. Click "下一处" -> advances to 2/2 and highlights paragraph 2
    await handle.flush(() => nextMatchBtn.click());
    assert.ok(doc.body.textContent.includes("本章有 2 处包含该引句（当前第 2/2 处）"));
    assert.deepEqual(highlightedParagraphIndices(), [2]);
    assert.equal(scrolledParagraphs.at(-1), 2);

    // 3. Click "下一处" again -> wraps back to 1/2 and highlights paragraph 0
    await handle.flush(() => findButton("下一处").click());
    assert.ok(doc.body.textContent.includes("本章有 2 处包含该引句（当前第 1/2 处）"));
    assert.deepEqual(highlightedParagraphIndices(), [0]);

    // 4. Trigger short + full quote -> disambiguates directly to paragraph 2 and clears ambiguous banner
    await handle.flush(() => doc.querySelector('[data-locate="disambiguated"]').click());
    assert.equal(doc.body.textContent.includes("本章有 2 处包含该引句"), false);
    assert.equal(findButton("下一处"), undefined);
    assert.deepEqual(highlightedParagraphIndices(), [2]);

    // 5. Re-trigger ambiguity, then enter inline editing -> clears stale ambiguous notice & button
    await handle.flush(() => doc.querySelector('[data-locate="ambiguous"]').click());
    assert.ok(findButton("下一处"));
    const editBtn = findButton(handle.t("proseEditDirectly"));
    assert.ok(editBtn, "Expected inline edit button");
    await handle.flush(() => editBtn.click());
    assert.equal(doc.body.textContent.includes("本章有 2 处包含该引句"), false);
    assert.equal(findButton("下一处"), undefined);

    // Exit inline edit cleanly without changes
    const cancelEditBtn = findButton(handle.t("cancelButton"));
    assert.ok(cancelEditBtn);
    await handle.flush(() => cancelEditBtn.click());

    // 6. Re-trigger ambiguity, receive a newer saved chapter version, and click "查看新内容" -> clears stale ambiguous state
    await handle.flush(() => doc.querySelector('[data-locate="ambiguous"]').click());
    assert.ok(findButton("下一处"));
    await handle.updateChapter({
      ...baseChapter,
      content: "全新的修订正文，只有这一段。",
      contentHash: "hash-v2",
      contentVersion: "ver-2",
      updatedAt: "2026-12-15T10:05:00.000Z",
    });
    const viewNewBtn = findButton(handle.t("viewNewContent"));
    assert.ok(viewNewBtn, "Expected '查看新内容' button when chapter updates in background");
    await handle.flush(() => viewNewBtn.click());
    assert.equal(doc.body.textContent.includes("本章有 2 处包含该引句"), false);
    assert.equal(findButton("下一处"), undefined);
    assert.deepEqual(highlightedParagraphIndices(), []);
  } finally {
    if (handle) await handle.cleanup();
    restore.reverse().forEach((reset) => reset());
    dom.window.close();
    if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath);
  }
});
