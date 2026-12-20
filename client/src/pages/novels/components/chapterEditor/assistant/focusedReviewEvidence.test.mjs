import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript-legacy";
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
