import test from "node:test";
import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const client = fileURLToPath(new URL("..", import.meta.url));
const editor = "./src/pages/novels/components/chapterEditor";

test("chapter editor keeps selected edits and chapter identity when the language changes", async () => {
  const { JSDOM } = createRequire(new URL("../../site/package.json", import.meta.url))("jsdom");
  const dom = new JSDOM('<main id="root"></main>', { url: "http://localhost" });
  const output = path.join(client, "tests", `.chapter-editor-locale-${process.pid}.mjs`);
  const restore = [];
  let app;

  try {
    for (const [key, value] of Object.entries({
      window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement,
      navigator: dom.window.navigator, localStorage: dom.window.localStorage, IS_REACT_ACT_ENVIRONMENT: true,
    })) {
      const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
      restore.push(() => descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key]);
      Object.defineProperty(globalThis, key, { configurable: true, value });
    }

    const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
    await build({
      stdin: { resolveDir: client, loader: "tsx", contents: `
        import React, { act } from "react";
        import { createRoot } from "react-dom/client";
        import { setLocale } from "./src/i18n";
        import ChapterEditorSidebar from "${editor}/ChapterEditorSidebar";
        import ChapterEditorDirectorPanel from "${editor}/ChapterEditorDirectorPanel";
        import { useCandidateReview } from "${editor}/review/useCandidateReview";

        const original = "甲乙";
        const candidate = {
          id: "candidate-1", label: "作者的修改", content: "甲丙",
          diffChunks: [{ id: "a", type: "equal", text: "甲" }, { id: "b", type: "delete", text: "乙" },
            { id: "c", type: "insert", text: "丙" }],
        };
        const broken = { ...candidate, content: "甲" };
        const ready = {
          status: "ready", mode: "revision", viewMode: "block", scope: "selection",
          sessionId: "session-1", activeCandidateId: candidate.id, candidates: [candidate],
          targetRange: { from: 0, to: 2, text: original },
        };
        const savedErrors = [
          { key: "chapterEditor:presentation.aiReturnedNoRevisionTryAgain" },
          new Error("模型诊断原文 401"),
        ];
        export async function mount(element) {
          const root = createRoot(element);
          let locks = 0;
          const noop = () => {};
          function Editor({ invalid }) {
            const current = invalid ? broken : candidate;
            const review = useCandidateReview(ready.sessionId, original, current);
            return <>
              <ChapterEditorSidebar chapter={{ id: "chapter-1", order: 1, title: "原稿标题" }} workspace={null}
                workspaceStatus="ready" isLocked wordCount={1500} onToggleLock={() => locks++}/>
              <ChapterEditorDirectorPanel session={ready} activeCandidate={current} diffChanges={review.changes}
                reviewError={review.error} selectedDiffChangeIds={review.selectedChangeIds}
                onToggleDiffChange={review.toggleChange} hasSelectedChanges={review.resultText !== original}
                onSaveContrastOnAcceptChange={noop}/>
              {savedErrors.map((errorMessage, index) => <ChapterEditorDirectorPanel key={index}
                session={{ ...ready, status: "error", errorMessage }} activeCandidate={null}
                diffChanges={[]} selectedDiffChangeIds={new Set()} />)}
              <output>{review.resultText}</output>
            </>;
          }
          await setLocale("zh-CN");
          const render = invalid => act(() => root.render(<Editor invalid={invalid}/>));
          await render(false);
          return { render, locks: () => locks, click: node => act(() => node.click()),
            locale: lang => act(() => setLocale(lang)), close: () => act(() => root.unmount()) };
        }
      ` },
      bundle: true, platform: "node", packages: "external", format: "esm", jsx: "automatic",
      alias: { "@": path.join(client, "src") }, define: { "import.meta.env": "{}" }, outfile: output,
    });
    const { mount } = await import(pathToFileURL(output).href);
    const doc = dom.window.document;
    app = await mount(doc.getElementById("root"));
    const button = label => [...doc.querySelectorAll("button")].find(node => node.textContent.trim() === label);
    const change = doc.querySelector("input[type=checkbox]");
    assert.ok(button("解除锁定"));
    assert.equal(change.checked, true);
    await app.click(change);
    assert.equal(doc.querySelector("output").textContent, "甲乙");

    await app.locale("en");
    assert.equal(change, doc.querySelector("input[type=checkbox]"));
    assert.equal(change.checked, false);
    assert.equal(app.locks(), 0);
    assert.match(doc.body.textContent, /原稿标题/);
    assert.match(doc.body.textContent, /作者的修改/);
    assert.match(doc.body.textContent, /Characters: 1,500/);
    assert.match(doc.body.textContent, /AI returned no revision/);
    assert.match(doc.body.textContent, /模型诊断原文 401/);
    assert.match(doc.body.textContent, /When I accept this revision/);
    await app.click(button("Unlock"));
    assert.equal(app.locks(), 1);

    await app.render(true);
    assert.match(doc.body.textContent, /comparison is incomplete/);
    await app.locale("zh-CN");
    assert.match(doc.body.textContent, /候选与原文的对比不完整/);
    assert.equal(doc.querySelector("output").textContent, "甲乙");
    assert.equal(change.checked, false);
  } finally {
    await app?.close();
    for (const reset of restore.reverse()) reset();
    dom.window.close();
    await rm(output, { force: true });
  }
});
