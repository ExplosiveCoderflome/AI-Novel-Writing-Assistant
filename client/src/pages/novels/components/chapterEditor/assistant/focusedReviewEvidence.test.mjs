import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript-legacy";
import { computeChapterContentDigest } from "@ai-novel/shared/utils/chapterContentDigest";
import { createReviewNotebook, reportMatchesDraft, uniqueReviewIssues } from "./reviewNotebook.ts";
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
    notebook: { record: { current: null, progress: issues.map(() => ({ status: "pending" })) }, warning: null, saved: true },
    onProgress() {},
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
    assert.equal(document.querySelector("article textarea").maxLength, 800);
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

function reviewFixture() {
  const source = { novelId: "n", chapterId: "c", updatedAt: "v1", contentSnapshot: "前文。雨停了。后文。" };
  const score = { overall: 80, coherence: 81, repetition: 82, voice: 83, pacing: 84, engagement: 85 };
  const issues = [issue("雨停了。"), { ...issue(null), category: "logic" }];
  const report = { score, issues, request: "检查动作", updatedAt: source.updatedAt, digest: computeChapterContentDigest(source.contentSnapshot) };
  const memory = new Map();
  const storage = { getItem: (key) => memory.get(key) ?? null, setItem: (key, value) => memory.set(key, value) };
  const make = () => createReviewNotebook("review", "n", "c", () => storage);
  const book = make();
  book.update({ instruction: "下一轮的问题", report, progress: issues.map(() => ({ status: "pending" })) });
  return { make, book, source, storage, report };
}

test("reopening restores review drafts, dispositions and last position without storing chapter prose", () => {
  const { book, make, source, storage, report } = reviewFixture();
  book.mark(0, { status: "kept" });
  book.mark(1, { status: "deferred", note: "保留动作，减少解释" });
  const reloaded = make().getSnapshot();
  assert.equal(reloaded.saved, true);
  assert.equal(reloaded.record.instruction, "下一轮的问题");
  assert.deepEqual(reloaded.record.report, report);
  assert.equal(reloaded.record.current, 1);
  assert.deepEqual(reloaded.record.progress, [{ status: "kept" }, { status: "deferred", note: "保留动作，减少解释" }]);
  assert.ok(!storage.getItem("review").includes(source.contentSnapshot));
  assert.ok(reportMatchesDraft(reloaded.record, source));
  for (const field of ["chapterId", "novelId", "updatedAt", "contentSnapshot"]) {
    assert.equal(reportMatchesDraft(reloaded.record, { ...source, [field]: "other" }), false);
  }
  assert.equal(createReviewNotebook("review", "other", "c", () => storage).getSnapshot().record.report, null);
  assert.deepEqual(uniqueReviewIssues([...report.issues, { ...report.issues[0] }]), report.issues);
});

test("conflicting tabs, corrupt records and unavailable storage keep unsaved changes in memory without overwriting a copy", () => {
  const { book, make, storage } = reviewFixture();
  const second = make();
  book.mark(0, { status: "accepted" });
  second.update({ instruction: "do not lose this" });
  assert.equal(second.getSnapshot().warning, "changed");
  assert.equal(second.getSnapshot().record.instruction, "do not lose this");
  assert.equal(make().getSnapshot().record.progress[0].status, "accepted");
  const quota = make();
  const previous = storage.getItem("review");
  const set = storage.setItem;
  storage.setItem = () => { throw new Error("quota"); };
  quota.update({ instruction: "new notes" });
  assert.equal(quota.getSnapshot().warning, "unavailable");
  assert.equal(quota.getSnapshot().saved, false);
  assert.equal(quota.getSnapshot().record.instruction, "new notes");
  assert.equal(storage.getItem("review"), previous);
  storage.setItem = set;
  storage.setItem("review", "{");
  const invalid = make();
  assert.equal(invalid.getSnapshot().warning, "invalid");
  invalid.update({ instruction: "unsent" });
  assert.equal(storage.getItem("review"), "{");
  const denied = createReviewNotebook("review", "n", "c", () => { throw new Error("denied"); });
  assert.equal(denied.getSnapshot().warning, "unavailable");
});

test("review list resumes the last open issue, filters handled items, reopens them and exposes unsaved notes", async (t) => {
  const { require, document, components } = await mountEnvironment(t, "http://localhost/", [
    "export { default as Panel } from './pages/novels/components/chapterEditor/assistant/FocusedReviewPanel';",
    "export { setLocale } from './i18n';",
  ], { visual: true });
  const { act, createElement } = require("react");
  const root = require("react-dom/client").createRoot(document.getElementById("root"));
  const { book, make, report, source } = reviewFixture();
  book.mark(1, { status: "deferred" });
  const fresh = make();
  const props = {
    instruction: "检查", focus: EMPTY_FOCUSED_REVIEW_FOCUS, selection: null, locked: false,
    result: { ...report, ...source, locations: locateFocusedReviewIssues(source.contentSnapshot, report.issues) },
    onProgress: fresh.mark, onInstructionChange() {},
  };
  const render = () => act(async () => root.render(createElement(components.Panel, { ...props, notebook: fresh.getSnapshot() })));
  const click = async (label) => {
    const button = [...document.querySelectorAll("button")].find((b) => b.textContent === label);
    assert.ok(button, label);
    await act(async () => button.click());
    await render();
  };
  try {
    await components.setLocale("zh-CN");
    await render();
    assert.match(document.querySelector("article").textContent, /已暂缓/);
    await click("保留原文");
    assert.equal(document.querySelectorAll("article").length, 1);
    await click("保留原文");
    assert.equal(document.querySelectorAll("article").length, 0);
    await click("全部问题");
    await click("重新打开");
    assert.equal(make().getSnapshot().record.progress[1].status, "pending");
    make().update({ instruction: "external" });
    fresh.update({ instruction: "my notes" });
    await render();
    assert.match(document.querySelector('[role="alert"]').textContent, /另一窗口/);
    assert.match(document.querySelector("details textarea").value, /my notes/);
    assert.equal(make().getSnapshot().record.instruction, "external");
  } finally {
    await act(async () => root.unmount());
  }
});

test("late reports cannot take over another chapter, and only a verified save acknowledges the chosen passage", async (t) => {
  const { require, document, components } = await mountEnvironment(t, "http://localhost/", [
    "export { useChapterReview } from './pages/novels/components/chapterEditor/assistant/useChapterReview';",
    "export { useCandidateAcceptance } from './pages/novels/components/chapterEditor/review/useCandidateAcceptance';",
    "export { apiClient } from './api/client';",
    "export { toast } from './components/ui/toast';",
  ], { visual: true });
  const { act, createElement } = require("react");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false, gcTime: 0 } } });
  const root = require("react-dom/client").createRoot(document.getElementById("root"));
  const { source, report } = reviewFixture();
  const saved = [], applied = [], writes = [], requests = [];
  let review, accept, mode = "review", resolveReview;
  let chapterId = "c";
  const oldAdapter = components.apiClient.defaults.adapter;
  const { success, error } = components.toast;
  components.toast.success = components.toast.error = () => "notice";
  components.apiClient.defaults.adapter = async (config) => {
    const body = JSON.parse(config.data);
    const ok = (data) => ({ data: { success: true, data }, status: 200, statusText: "OK", headers: {}, config });
    if (config.url.endsWith("/review")) {
      requests.push(body);
      if (mode === "review") return new Promise((resolve) => { resolveReview = () => resolve(ok(report)); });
      return mode === "bad-review" ? ok(null) : ok(report);
    }
    if (config.url.endsWith("/snapshots")) return ok(mode === "bad-snapshot" ? null : { id: "snap" });
    assert.equal(config.method, "put");
    writes.push(body);
    return ok({ id: chapterId, content: mode === "wrong-save" ? "other" : body.content, updatedAt: "v2" });
  };
  function Probe() {
    review = components.useChapterReview({
      source: { ...source, chapterId }, blocked: false, onReview: async () => {}, clearFocus() {},
    });
    accept = components.useCandidateAcceptance({
      novelId: source.novelId, chapter: { id: chapterId, order: 1 },
      session: { mode: "revision", status: "ready", scope: "selection", targetRange: { from: 3, to: 7, text: "雨停了。" } },
      candidate: { content: "雨又下了。", diffChunks: [
        { id: "a", type: "delete", text: "雨停了。" }, { id: "b", type: "insert", text: "雨又下了。" },
      ] },
      selectedChangeIds: new Set(["change-1"]),
      content: source.contentSnapshot, sourceSnapshot: source.contentSnapshot, savedContent: source.contentSnapshot,
      savedUpdatedAt: "v1", acknowledgeSave: (...args) => saved.push(args), onAccepted: async (data) => applied.push(data),
    });
    return null;
  }
  const render = () => act(async () => root.render(createElement(QueryClientProvider, { client }, createElement(Probe))));
  const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  try {
    await render();
    await act(async () => review.setInstruction("检查动作"));
    await act(async () => review.runFocused());
    assert.equal(requests[0].focusRequest, "检查动作");
    assert.equal(requests[0].content, source.contentSnapshot);
    chapterId = "next";
    await render();
    await act(async () => resolveReview());
    await flush();
    assert.equal(review.result, null);
    assert.equal(review.instruction, "");
    chapterId = "c";
    await render();
    assert.equal(review.instruction, "检查动作");
    mode = "ok";
    await act(async () => review.runFocused());
    await flush();
    assert.equal(review.result.issues.length, 2);
    assert.equal(review.stale, false);
    mode = "bad-review";
    await act(async () => review.runFocused());
    await flush();
    assert.ok(review.error);
    assert.equal(review.result.issues.length, 2);
    mode = "bad-snapshot";
    await act(async () => { await assert.rejects(accept.mutateAsync()); });
    assert.equal(writes.length, 0);
    mode = "wrong-save";
    await act(async () => { await assert.rejects(accept.mutateAsync()); });
    assert.equal(saved.length, 0);
    assert.equal(applied.length, 0);
    mode = "ok";
    await act(async () => { await accept.mutateAsync(); });
    assert.deepEqual(writes[1], { content: "前文。雨又下了。后文。", expectedUpdatedAt: "v1", expectedContent: source.contentSnapshot });
    assert.equal(saved.length, 1);
    assert.equal(applied[0].fullyAccepted, true);
  } finally {
    await act(async () => root.unmount());
    client.clear();
    components.apiClient.defaults.adapter = oldAdapter;
    Object.assign(components.toast, { success, error });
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
