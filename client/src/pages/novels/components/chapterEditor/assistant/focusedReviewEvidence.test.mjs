import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript-legacy";
import { replaceChapterSelection } from "@ai-novel/shared/types/chapterEditor/document";
import { matchesReviewSource, matchesSelectionPreview, reviewTarget } from "./focusedReviewRevision.ts";
import { mountEnvironment } from "../../../../../../tests/support/strictComponentHarness.js";
import {
  advanceFocusedReviewFocus,
  EMPTY_FOCUSED_REVIEW_FOCUS,
  locateFocusedReviewEvidence,
  locateFocusedReviewIssues,
  resolveChapterEditorFocus,
  resolveFocusedReviewRange,
} from "./focusedReviewEvidence.ts";

const issue = (evidenceQuote) => ({
  severity: "medium",
  category: "pacing",
  evidence: "中段推进不足。",
  evidenceQuote,
  fixSuggestion: "补充行动结果。",
});

test("focused review evidence resolves an exact source range", () => {
  const content = "顾沉推开门，雨声压过了街道。\n\n林晚收起铜钥，低声道：‘我会回来的。’";
  const result = locateFocusedReviewEvidence(content, issue("林晚收起铜钥，低声道：‘我会回来的。’"));

  assert.equal(result.status, "located");
  assert.equal(result.matchMode, "exact");
  assert.deepEqual(result.candidateParagraphIndices, [1]);
  assert.equal(content.slice(result.candidateRanges[0].from, result.candidateRanges[0].to), "林晚收起铜钥，低声道：‘我会回来的。’");
});

test("focused review evidence matches full quote across punctuation/whitespace differences and preserves boundary punctuation without falling back to the whole paragraph", () => {
  const content = "前文铺垫。\n\n林晚收起铜钥，低声道：‘我会回来的。’ 门外风声骤紧。";
  const result = locateFocusedReviewEvidence(content, issue("林晚收起铜钥，低声道: '我会回来的。'"));

  assert.equal(result.status, "located");
  assert.equal(result.matchMode, "normalized");
  assert.deepEqual(result.candidateParagraphIndices, [1]);
  const matchedSpan = content.slice(result.candidateRanges[0].from, result.candidateRanges[0].to);
  assert.equal(matchedSpan, "林晚收起铜钥，低声道：‘我会回来的。’");
  assert.equal(matchedSpan.includes("门外风声骤紧"), false);

  const wrappedResult = locateFocusedReviewEvidence(content, issue("'我会回来的。'"));
  assert.equal(wrappedResult.status, "located");
  assert.equal(wrappedResult.matchMode, "normalized");
  assert.equal(content.slice(wrappedResult.candidateRanges[0].from, wrappedResult.candidateRanges[0].to), "‘我会回来的。’");
});

test("focused review evidence keeps repeated and self-overlapping source sentences ambiguous", () => {
  const crossParagraph = "顾沉说：我会回来的。\n\n雨停了。\n\n林晚说：我会回来的。";
  const crossResult = locateFocusedReviewEvidence(crossParagraph, issue("我会回来的。"));

  assert.equal(crossResult.status, "ambiguous");
  assert.deepEqual(crossResult.candidateParagraphIndices, [0, 2]);
  assert.equal(crossResult.candidateRanges.length, 2);

  const sameParagraph = "他说我会回来的，停顿片刻又说我会回来的。";
  const sameResult = locateFocusedReviewEvidence(sameParagraph, issue("我会回来的"));
  assert.equal(sameResult.status, "ambiguous");
  assert.deepEqual(sameResult.candidateParagraphIndices, [0]);
  assert.equal(sameResult.candidateRanges.length, 2);
  assert.equal(sameParagraph.slice(sameResult.candidateRanges[0].from, sameResult.candidateRanges[0].to), "我会回来的");
  assert.equal(sameParagraph.slice(sameResult.candidateRanges[1].from, sameResult.candidateRanges[1].to), "我会回来的");

  const exactOverlap = "哈哈哈哈哈";
  const exactOverlapResult = locateFocusedReviewEvidence(exactOverlap, issue("哈哈哈哈"));
  assert.equal(exactOverlapResult.status, "ambiguous");
  assert.equal(exactOverlapResult.matchMode, "exact");
  assert.deepEqual(exactOverlapResult.candidateRanges, [
    { from: 0, to: 4 },
    { from: 1, to: 5 },
  ]);

  const normalizedOverlap = "哈，哈，哈，哈，哈";
  const normalizedOverlapResult = locateFocusedReviewEvidence(normalizedOverlap, issue("哈哈哈哈"));
  assert.equal(normalizedOverlapResult.status, "ambiguous");
  assert.equal(normalizedOverlapResult.matchMode, "normalized");
  assert.equal(normalizedOverlapResult.candidateRanges.length, 2);
  assert.equal(
    normalizedOverlap.slice(normalizedOverlapResult.candidateRanges[0].from, normalizedOverlapResult.candidateRanges[0].to),
    "哈，哈，哈，哈",
  );
  assert.equal(
    normalizedOverlap.slice(normalizedOverlapResult.candidateRanges[1].from, normalizedOverlapResult.candidateRanges[1].to),
    "哈，哈，哈，哈",
  );
  assert.notEqual(normalizedOverlapResult.candidateRanges[0].from, normalizedOverlapResult.candidateRanges[1].from);
});

test("focused review evidence rejects paraphrased, clause-only, stitched, and fuzzy quotes", () => {
  const content = "顾沉推开门，雨声压过了街道，廊下灯笼摇晃。\n\n林晚收起铜钥，低声道：‘我会回来的。’";
  const cases = [
    issue(),
    issue("不存在的原句"),
    // Paraphrased sentence (similar tokens/4-grams, not verbatim)
    issue("林晚把铜钥收好后轻声说道我会回来的"),
    // Fabricated quote embedding a real full clause from paragraph 0
    issue("顾沉推开门，雨声压过了街道。然后他把钥匙扔进了火炉。"),
    // Fabricated quote embedding a real clause + rewritten ending
    issue("顾沉推开门，雨声压过了街道，随后纵身跃入暴雨中的江水。"),
    // Cross-paragraph stitched quote
    issue("顾沉推开门，我会回来的。"),
    // Punctuation-only / very short non-exact quote
    issue("……"),
    issue("顾沉！"),
  ];
  const results = locateFocusedReviewIssues(content, cases);

  assert.equal(results[0].status, "unavailable");
  assert.deepEqual(results[0].candidateRanges, []);

  for (let index = 1; index < results.length; index += 1) {
    assert.equal(results[index].status, "missing", `case ${index} should be missing`);
    assert.deepEqual(results[index].candidateParagraphIndices, []);
    assert.deepEqual(results[index].candidateRanges, []);
  }
});

test("focused review focus clears cleanly on manual cursor, selection, diagnostic switch, or stale content", () => {
  const content = "顾沉说：我会回来的。\n\n雨停了。\n\n林晚说：我会回来的。";
  const locations = locateFocusedReviewIssues(content, [issue("我会回来的。")]);

  const firstLocate = advanceFocusedReviewFocus(EMPTY_FOCUSED_REVIEW_FOCUS, locations, 0);
  assert.deepEqual(firstLocate, { issueIndex: 0, candidateCursor: 0 });
  const range0 = resolveFocusedReviewRange({
    stale: false,
    locations,
    focus: firstLocate,
    hasManualCursorOrSelection: false,
    hasDiagnosticFocus: false,
  });
  assert.deepEqual(range0, locations[0].candidateRanges[0]);
  assert.deepEqual(
    resolveChapterEditorFocus({
      isIdle: true,
      selection: null,
      cursorOffset: null,
      diagnosticRange: null,
      focusedReviewRange: range0,
    }),
    { focusSource: "focused-review", focusRange: range0 },
  );

  // Cycling to next occurrence on the same ambiguous issue
  const secondLocate = advanceFocusedReviewFocus(firstLocate, locations, 0);
  assert.deepEqual(secondLocate, { issueIndex: 0, candidateCursor: 1 });

  // Clicking into the manuscript sets cursorOffset and clears focused review focus
  const rangeAfterManualClick = resolveFocusedReviewRange({
    stale: false,
    locations,
    focus: secondLocate,
    hasManualCursorOrSelection: true,
    hasDiagnosticFocus: false,
  });
  assert.equal(rangeAfterManualClick, null);
  assert.deepEqual(
    resolveChapterEditorFocus({
      isIdle: true,
      selection: null,
      cursorOffset: 12,
      diagnosticRange: null,
      focusedReviewRange: range0,
    }),
    { focusSource: "selection", focusRange: null },
  );

  // Switching to a diagnostic card and toggling it off never falls back to cleared focused review
  assert.deepEqual(
    resolveChapterEditorFocus({
      isIdle: true,
      selection: null,
      cursorOffset: null,
      diagnosticRange: null,
      focusedReviewRange: resolveFocusedReviewRange({
        stale: false,
        locations,
        focus: EMPTY_FOCUSED_REVIEW_FOCUS,
        hasManualCursorOrSelection: false,
        hasDiagnosticFocus: false,
      }),
    }),
    { focusSource: "selection", focusRange: null },
  );

  // Editing the manuscript invalidates old focused review ranges immediately
  assert.equal(
    resolveFocusedReviewRange({
      stale: true,
      locations,
      focus: secondLocate,
      hasManualCursorOrSelection: false,
      hasDiagnosticFocus: false,
    }),
    null,
  );
});

test("review targets the confirmed occurrence and never widens or borrows a different occurrence", () => {
  const text = "🌧️ 雨停了。她推开门。雨停了。\n\n她停下。";
  const location = locateFocusedReviewEvidence(text, issue("雨停了。"));
  const current = { issueIndex: 1, candidateCursor: 1 };
  assert.equal(reviewTarget(text, location, 1, EMPTY_FOCUSED_REVIEW_FOCUS), null);
  assert.equal(reviewTarget(text, location, 0, current), null);
  const selected = reviewTarget(text, location, 1, current);
  assert.equal(selected.from, text.lastIndexOf("雨停了。"));
  assert.equal(replaceChapterSelection(text, selected, "雨又下了。"), "🌧️ 雨停了。她推开门。雨又下了。\n\n她停下。");
  assert.ok(matchesSelectionPreview(selected, { scope: "selection", targetRange: selected }));
  for (const wrong of [{ ...selected, from: 0 }, { ...selected, to: text.length }, { ...selected, text: "旧句" }]) {
    assert.equal(matchesSelectionPreview(selected, { scope: "selection", targetRange: wrong }), false);
  }
  assert.equal(matchesSelectionPreview(selected, { scope: "chapter", targetRange: selected }), false);
});

test("normalized evidence preserves manuscript punctuation, missing evidence requires a valid manual range", () => {
  const text = "门外，风声骤紧。  ";
  const auto = locateFocusedReviewEvidence(text, issue("门外, 风声骤紧."));
  const missing = locateFocusedReviewEvidence(text, issue("作者并没有写的句子"));
  const focus = EMPTY_FOCUSED_REVIEW_FOCUS;
  assert.equal(reviewTarget(text, auto, 0, focus).text, "门外，风声骤紧。");
  assert.equal(reviewTarget(text, missing, 0, focus), null);
  const manual = { from: 3, to: 7, text: "风声骤紧" };
  assert.deepEqual(reviewTarget(text, missing, 0, focus, manual), manual);
  for (const bad of [{ ...manual, text: "风声渐弱" }, { from: 8, to: 10, text: "  " }, { ...manual, from: -1 }, { ...manual, to: 20 }]) {
    assert.equal(reviewTarget(text, auto, 0, focus, bad), null);
  }
  const source = { novelId: "book", chapterId: "chapter", updatedAt: "v1", contentSnapshot: text };
  assert.equal(matchesReviewSource(source, { ...source }), true);
  for (const field of Object.keys(source)) {
    assert.equal(matchesReviewSource(source, { ...source, [field]: "changed" }), false);
  }
});

test("review panel needs an explicit duplicate match, exposes the exact selection and disables stale suggestions", async (t) => {
  const { require, document, components } = await mountEnvironment(t, "http://localhost/", [
    "export { default as Panel } from './pages/novels/components/chapterEditor/assistant/FocusedReviewPanel';",
    "export { setLocale } from './i18n';",
  ], { visual: true });
  const { act, createElement } = require("react");
  const root = require("react-dom/client").createRoot(document.getElementById("root"));
  const contentSnapshot = "同一句。还有同一句。";
  const issues = [issue("同一句。"), issue(null)];
  const calls = [];
  const props = {
    instruction: "", result: { request: "检查", score: {}, issues, contentSnapshot, locations: locateFocusedReviewIssues(contentSnapshot, issues) },
    focus: EMPTY_FOCUSED_REVIEW_FOCUS, onInstructionChange() {}, onUseSuggestion: (...args) => calls.push(args),
    onLocateIssue: (index) => { props.focus = advanceFocusedReviewFocus(props.focus, props.result.locations, index); },
  };
  const render = () => act(async () => root.render(createElement(components.Panel, props)));
  const find = (text, index = 0) => [...document.querySelectorAll("article")[index].querySelectorAll("button")]
    .find((button) => button.textContent === text);
  try {
    await components.setLocale("zh-CN");
    await render();
    assert.equal(find("只改这处"), undefined);
    await act(async () => find("定位正文").click());
    await render();
    await act(async () => find("查看下一处").click());
    await render();
    await act(async () => find("只改这处").click());
    assert.equal(document.querySelector("blockquote").textContent, "同一句。");
    assert.equal(props.focus.candidateCursor, 1);
    assert.deepEqual(calls, []);
    await act(async () => find("生成对比预览").click());
    assert.deepEqual(calls, [[0, issues[0].fixSuggestion, false]]);
    props.selection = { from: 4, to: 6, text: "还有" };
    await render();
    await act(async () => find("用我的选段", 1).click());
    assert.equal(document.querySelector("blockquote").textContent, "还有");
    props.stale = true;
    await render();
    assert.equal(document.querySelector("blockquote"), null);
    assert.equal(find("生成对比预览", 1), undefined);
    assert.equal(find("用我的选段", 1), undefined);
  } finally {
    await act(async () => root.unmount());
  }
});

test("ChapterEditorShell clears focused review focus in onSelectionChange, onCursorChange, and handleFocusDiagnostic", () => {
  const shellPath = new URL("../ChapterEditorShell.tsx", import.meta.url);
  const source = fs.readFileSync(shellPath, "utf8");
  const ast = ts.createSourceFile("ChapterEditorShell.tsx", source, ts.ScriptTarget.Latest, true);

  const handlerTexts = new Map();
  let hasClearHelper = false;
  let editorFocusSourceProp = null;
  let editorFocusRangeProp = null;

  function visit(node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      if (node.name.text === "clearFocusedReviewFocus" && node.initializer) {
        const text = node.initializer.getText(ast);
        hasClearHelper = text.includes("setFocusedReviewIssueIndex") && text.includes("setFocusedReviewCandidateCursor");
      }
      if (node.name.text === "handleFocusDiagnostic" && node.initializer) {
        handlerTexts.set("handleFocusDiagnostic", node.initializer.getText(ast));
      }
    }
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      if (node.tagName.getText(ast) === "ChapterTextEditor") {
        for (const prop of node.attributes.properties) {
          if (!ts.isJsxAttribute(prop) || !prop.initializer) continue;
          const propName = prop.name.getText(ast);
          const propText = prop.initializer.getText(ast);
          if (propName === "onSelectionChange" || propName === "onCursorChange") {
            handlerTexts.set(propName, propText);
          } else if (propName === "focusSource") {
            editorFocusSourceProp = propText;
          } else if (propName === "focusRange") {
            editorFocusRangeProp = propText;
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);

  assert.equal(hasClearHelper, true, "ChapterEditorShell must define clearFocusedReviewFocus resetting issueIndex and candidateCursor");
  for (const name of ["onSelectionChange", "onCursorChange", "handleFocusDiagnostic"]) {
    const body = handlerTexts.get(name);
    assert.ok(body, `Expected ${name} in ChapterEditorShell.tsx`);
    assert.match(body, /clearFocusedReviewFocus\(\)/, `${name} must call clearFocusedReviewFocus()`);
  }
  assert.equal(editorFocusSourceProp, "{editorFocus.focusSource}");
  assert.equal(editorFocusRangeProp, "{editorFocus.focusRange}");
});
