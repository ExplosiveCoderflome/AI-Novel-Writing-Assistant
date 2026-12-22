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

test("deep virtual editor remaps selection and syncs parent on external partial replacement with single undo, and renders focus highlight", async t => {
  const { require, document, components, dom } = await mountEnvironment(t, "http://localhost/", [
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

  const replaceFrom = 200;
  const replaceTo = 240;
  const replacementText = "【改写后的新段落内容，比原句更长一些】";
  let draft = prose;
  let selection = { from: 999, to: 1000, text: "stale" };
  let cursor = null;
  let setExternalValue;
  let setFocus;

  function Host() {
    const [value, setValue] = useState(prose);
    const [focusRange, setFocusRange] = useState(null);
    const [focusRequestKey, setFocusRequestKey] = useState(0);
    setExternalValue = next => {
      draft = next;
      setValue(next);
    };
    setFocus = (range) => {
      setFocusRange(range);
      setFocusRequestKey(k => k + 1);
    };
    return createElement(components.ChapterTextEditor, {
      value,
      focusRange,
      focusSource: "diagnostic",
      focusRequestKey,
      onChange: next => {
        draft = next;
        setValue(next);
      },
      onSelectionChange: next => { selection = next; },
      onCursorChange: next => { cursor = next; },
    });
  }

  try {
    await act(async () => root.render(createElement(Host)));
    const surface = document.querySelector('[contenteditable="true"]');
    assert.ok(surface);
    const { EditorView } = require("@codemirror/view");
    const view = EditorView.findFromDOM(surface);

    // 1. Select the target range, then apply an external partial candidate replacement
    await act(async () => {
      view.focus();
      view.dispatch({ selection: { anchor: replaceFrom, head: replaceTo } });
    });
    assert.deepEqual(selection, {
      from: replaceFrom,
      to: replaceTo,
      text: prose.slice(replaceFrom, replaceTo),
    });

    const updated = prose.slice(0, replaceFrom) + replacementText + prose.slice(replaceTo);
    await act(async () => {
      setExternalValue(updated);
    });
    const expectedCaret = replaceFrom + replacementText.length;
    assert.equal(view.state.selection.main.from, expectedCaret);
    assert.equal(view.state.selection.main.to, expectedCaret);
    assert.equal(selection, null, "stale selection should be cleared after external replacement");
    assert.equal(cursor, expectedCaret, "cursor should sync to end of inserted candidate");

    // Single undo step restores original document
    await act(async () => {
      require("@codemirror/commands").undo(view);
    });
    assert.equal(draft, prose);

    // 2. Shared prefix/suffix rewrite maps overlapping selection to sentence end (selTo + delta), not mid-sentence
    const sharedDoc = "他慢慢地走进房间。\n\n" + prose;
    await act(async () => {
      view.focus();
      setExternalValue(sharedDoc);
    });
    await act(async () => {
      view.focus();
      view.dispatch({ selection: { anchor: 0, head: 8 } }); // "他慢慢地走进房间"
    });
    const sharedRewriteSameLen = "他缓缓地走进房间。\n\n" + prose;
    await act(async () => {
      view.focus();
      setExternalValue(sharedRewriteSameLen);
    });
    assert.equal(view.state.selection.main.from, 8, "same-length shared-suffix rewrite should land at sentence end");
    assert.equal(view.state.selection.main.to, 8);
    assert.equal(selection, null);
    assert.equal(cursor, 8);

    await act(async () => {
      view.focus();
      view.dispatch({ selection: { anchor: 0, head: 8 } }); // "他缓缓地走进房间"
    });
    const sharedRewriteLonger = "他非常缓缓地走进房间。\n\n" + prose;
    await act(async () => {
      view.focus();
      setExternalValue(sharedRewriteLonger);
    });
    assert.equal(view.state.selection.main.from, 10, "longer shared-suffix rewrite should land at selTo + delta");
    assert.equal(view.state.selection.main.to, 10);
    assert.equal(selection, null);
    assert.equal(cursor, 10);

    // 3. Caret strictly after an external replacement shifts by exact UTF-16 delta
    await act(async () => {
      view.focus();
      setExternalValue(prose);
    });
    const caretAfter = 600;
    await act(async () => {
      view.focus();
      view.dispatch({ selection: { anchor: caretAfter, head: caretAfter } });
    });
    await act(async () => {
      view.focus();
      setExternalValue(updated);
    });
    const delta = replacementText.length - (replaceTo - replaceFrom);
    assert.equal(view.state.selection.main.from, caretAfter + delta);
    assert.equal(cursor, caretAfter + delta);

    // 4. Unfocused external replacement clears parent selection/cursor instead of reporting cursor 0
    await act(async () => {
      view.contentDOM.blur();
      setExternalValue("外部快照正文\n\n" + prose);
    });
    assert.equal(selection, null, "unfocused external update must clear stale selection");
    assert.equal(cursor, null, "unfocused external update must not report cursor 0 to parent");

    // 5. Locating a diagnostic focusRange renders a visible mark decoration even when unfocused
    await act(async () => {
      setFocus({ from: 0, to: 6 });
    });
    const highlightEl = document.querySelector('[data-focus-highlight="true"]');
    assert.ok(highlightEl, "virtual editor should render visible focus highlight decoration");
    assert.equal(highlightEl.textContent, "外部快照正文");
  } finally {
    await act(async () => root.unmount());
  }
});

test("deep virtual editor preserves undo history across entering and cancelling AI preview", async t => {
  const { require, document, components, dom } = await mountEnvironment(t, "http://localhost/", [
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
  let setPreviewState;
  function Host() {
    const [value, setValue] = useState(prose);
    const [preview, setPreview] = useState(null);
    setPreviewState = setPreview;
    return createElement(components.ChapterTextEditor, {
      documentKey: "chapter-undo-preview",
      value,
      preview,
      onChange: next => {
        draft = next;
        setValue(next);
      },
      onSelectionChange() {},
      onCursorChange() {},
    });
  }

  try {
    await act(async () => root.render(createElement(Host)));
    const surface = document.querySelector('[contenteditable="true"]');
    assert.ok(surface);
    const { EditorView } = require("@codemirror/view");
    const view = EditorView.findFromDOM(surface);

    // 1. Make a manual edit
    await act(async () => {
      view.focus();
      view.dispatch({ changes: { from: 0, insert: "手动新增句。" } });
    });
    assert.ok(draft.startsWith("手动新增句。"));

    // 2. Enter AI inline preview
    await act(async () => {
      setPreviewState({
        mode: "inline",
        from: 0,
        to: 6,
        originalText: "手动新增句。",
        candidateText: "AI 建议句。",
        diffChunks: [
          { id: "c1", type: "delete", text: "手动新增句。" },
          { id: "c2", type: "insert", text: "AI 建议句。" },
        ],
        selectedChangeIds: new Set(["c1", "c2"]),
      });
    });

    // 3. Cancel preview and press Ctrl+Z (undo)
    await act(async () => {
      setPreviewState(null);
    });
    const surfaceAfter = document.querySelector('[contenteditable="true"]');
    const viewAfter = EditorView.findFromDOM(surfaceAfter);
    assert.equal(viewAfter, view, "VirtualChapterEditor must remain mounted across AI preview");
    await act(async () => {
      require("@codemirror/commands").undo(viewAfter);
    });
    assert.equal(draft, prose, "undo history must survive entering and cancelling AI preview");
  } finally {
    await act(async () => root.unmount());
  }
});
