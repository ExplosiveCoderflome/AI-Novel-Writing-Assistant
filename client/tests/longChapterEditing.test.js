import assert from "node:assert/strict";
import test from "node:test";
import { mountEnvironment } from "./support/strictComponentHarness.js";

const prose = ("月".repeat(158) + "\n\n").repeat(15_000);

for (const mode of ["inline", "deep"]) {
  test(mode + " editor bounds rendered text and preserves edits at the end of a 2.4M chapter", async t => {
    const { require, document, components, dom } = await mountEnvironment(t, "http://localhost/", [
      "export { InlineChapterBodyEditor } from './pages/directorNext/workspace/editing/InlineChapterBodyEditor';",
      "export { default as ChapterTextEditor } from './pages/novels/components/chapterEditor/ChapterTextEditor';",
    ], { visual: true });
    for (const name of ["Document", "Window", "ShadowRoot"]) {
      globalThis[name] = dom.window[name];
      t.after(() => { delete globalThis[name]; });
    }
    dom.window.Range.prototype.getClientRects = () => [];
    dom.window.Range.prototype.getBoundingClientRect = () => new dom.window.DOMRect();
    const { act, createElement, useState } = require("react");
    const { createRoot } = require("react-dom/client");
    const root = createRoot(document.getElementById("root"));
    let draft = prose;
    let selection;
    function Host() {
      const [value, setValue] = useState(prose);
      const change = next => {
        draft = next;
        setValue(next);
      };
      return mode === "inline"
        ? createElement(components.InlineChapterBodyEditor, {
            title: "初见", content: value, readingStyle: {}, dirty: value !== prose,
            onContentChange: change, onSelectionChange: (from, to) => { selection = { from, to }; },
          })
        : createElement(components.ChapterTextEditor, {
            value, onChange: change, onSelectionChange: next => { selection = next; }, onCursorChange() {},
          });
    }
    try {
      await act(async () => root.render(createElement(Host)));
      const surface = document.querySelector('#inline-chapter-body, [contenteditable="true"]');
      assert.ok(surface);
      const rendered = surface.value ?? surface.textContent;
      assert.ok(rendered.length < 100_000, "rendered " + rendered.length + " characters in the editable surface");
      const { EditorView } = require("@codemirror/view");
      const view = EditorView.findFromDOM(surface);
      const from = prose.length - 5;
      const insert = " 影🌙\n桥\n\n";
      const expected = prose.slice(0, from) + insert + prose.slice(from);
      await act(async () => {
        view.focus();
        view.dispatch({ changes: { from, insert }, selection: { anchor: from, head: from + insert.length } });
      });
      assert.ok(draft === expected);
      assert.deepEqual(selection, mode === "inline"
        ? { from, to: from + insert.length }
        : { from, to: from + insert.length, text: insert });
      assert.ok(surface.textContent.length < 100_000);
      await act(async () => { require("@codemirror/commands").undo(view); });
      assert.ok(draft === prose);
    } finally {
      await act(async () => root.unmount());
    }
  });
}
