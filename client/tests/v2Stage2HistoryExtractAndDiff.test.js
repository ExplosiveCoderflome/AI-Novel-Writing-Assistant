import test from "node:test";
import assert from "node:assert/strict";
import {
  alignParagraphDiff,
  applyParagraphAdoption,
  applyParagraphAdoptionWithCursor,
  buildHistoryComparisonMarkdown,
  buildHistoryExtractFilename,
  createHistoryAdoptionSession,
  insertTextAtCursor,
  pushHistoryAdoption,
  remapCursorAfterTextEdit,
  resetHistoryAdoption,
  resolveCurrentCompareChapterProse,
  resolveHistoryComparisonExportState,
  splitParagraphSegments,
  undoHistoryAdoption,
} from "../src/pages/directorNext/workspace/history/paragraphDiff.ts";
import zhHistoryAndCurve from "../src/i18n/locales/zh-CN/features/directorNext/historyAndCurve.ts";
import enHistoryAndCurve from "../src/i18n/locales/en/features/directorNext/historyAndCurve.ts";

test("alignParagraphDiff aligns unchanged, modified, current-only, and history-only paragraphs via LCS", () => {
  const currentText = [
    "第一段：雨夜的客栈格外安静。",
    "第二段：林砚把改写后的密信压在茶盏底下。",
    "新增当前段：窗外传来急促的马蹄声。",
    "第三段：掌柜低头拨弄算盘，一言不发。",
  ].join("\n\n");

  const historicalText = [
    "第一段：雨夜的客栈格外安静。",
    "第二段：林砚将旧版密信折成三折藏进袖口。",
    "第三段：掌柜低头拨弄算盘，一言不发。",
    "第四段：仅旧稿存在的伏笔段落，墙角铜铃轻响。",
  ].join("\n\n");

  const diff = alignParagraphDiff(currentText, historicalText);
  assert.equal(diff.summary.sameCount, 2);
  assert.equal(diff.summary.modifiedCount, 1);
  assert.equal(diff.summary.currentOnlyCount, 1);
  assert.equal(diff.summary.historyOnlyCount, 1);
  assert.equal(diff.summary.hasDifferences, true);

  assert.equal(diff.rows[0].status, "same");
  assert.equal(diff.rows[1].status, "modified");
  assert.equal(diff.rows[2].status, "current_only");
  assert.equal(diff.rows[3].status, "same");
  assert.equal(diff.rows[4].status, "history_only");
  assert.equal(diff.rows[4].insertAfterCurrentIndex, 3);
});

test("splitParagraphSegments supports single-newline Chinese manuscripts as well as blank-line manuscripts", () => {
  const denseText = "第一段。\n第二段。\n第三段。";
  const segments = splitParagraphSegments(denseText);
  assert.equal(segments.length, 3);
  assert.equal(denseText.slice(segments[1].from, segments[1].to), "第二段。");
});

test("T08 Ch 38 selective adoption replaces ONLY the chosen paragraph and leaves all other paragraphs untouched", () => {
  const ch38Current = [
    "第38章第一段：黎明前雾气弥漫在河谷。",
    "第38章第二段：当前修改后的台词略显平淡。",
    "第38章第三段：两人沿石阶向城门走去。",
    "第38章第四段：当前新增的城防巡逻细节。",
    "第38章第五段：钟声敲响，交易正式开始。",
  ].join("\n\n");

  const ch38History = [
    "第38章第一段：黎明前雾气弥漫在河谷。",
    "第38章第二段：历史稿中更有张力的反问：“你真以为这封信能出城？”",
    "第38章第三段：两人沿石阶向城门走去。",
    "第38章第四段：旧稿中的城门旧事。",
    "第38章第五段：钟声敲响，交易正式开始。",
    "第38章第六段：仅历史稿保留的尾声伏笔。",
  ].join("\n\n");

  const diff = alignParagraphDiff(ch38Current, ch38History);
  const modifiedRow2 = diff.rows.find((row) => row.current?.index === 1 && row.status === "modified");
  assert.ok(modifiedRow2);

  // Adopt ONLY paragraph 2
  const afterReplace = applyParagraphAdoption(ch38Current, modifiedRow2, "replace");
  const resultingParagraphs = splitParagraphSegments(afterReplace).map((item) => item.text);
  assert.deepEqual(resultingParagraphs, [
    "第38章第一段：黎明前雾气弥漫在河谷。",
    "第38章第二段：历史稿中更有张力的反问：“你真以为这封信能出城？”",
    "第38章第三段：两人沿石阶向城门走去。",
    "第38章第四段：当前新增的城防巡逻细节。",
    "第38章第五段：钟声敲响，交易正式开始。",
  ]);

  // Also test inserting a history_only paragraph without touching any existing paragraph
  const diffAfter = alignParagraphDiff(afterReplace, ch38History);
  const historyOnlyRow = diffAfter.rows.find((row) => row.status === "history_only");
  assert.ok(historyOnlyRow);
  const afterInsert = applyParagraphAdoption(afterReplace, historyOnlyRow, "insert_after");
  const afterInsertParagraphs = splitParagraphSegments(afterInsert).map((item) => item.text);
  assert.equal(afterInsertParagraphs.length, 6);
  assert.equal(afterInsertParagraphs[3], "第38章第四段：当前新增的城防巡逻细节。");
  assert.equal(afterInsertParagraphs[5], "第38章第六段：仅历史稿保留的尾声伏笔。");
});

test("T08 insertTextAtCursor inserts strictly at cursor offset without overwriting surrounding text", () => {
  const draft = "开头句子。中间保留内容。结尾句子。";
  const inserted = "【历史补句】";
  // Even if selection range [5, 11] was active, additive cursor insert never deletes "中间保留内容"
  const result = insertTextAtCursor(draft, inserted, { start: 5, end: 11 });
  assert.equal(result.nextText, "开头句子。【历史补句】中间保留内容。结尾句子。");
  assert.equal(result.nextCursor, 5 + inserted.length);
  assert.ok(result.nextText.includes("中间保留内容"));
});

test("T08 HistoryAdoptionSession remaps cursor across paragraph replace/insert and restores cursor on undo/reset", () => {
  const initialText = "第一段短句。\n\n第二段：光标在这里结束。";
  const initialCursor = { start: initialText.indexOf("光标"), end: initialText.indexOf("光标") };
  let session = createHistoryAdoptionSession(initialText, initialCursor);

  const historyText = "第一段被替换为一段更长的历史版本正文内容。\n\n第二段：光标在这里结束。";
  const diff = alignParagraphDiff(session.currentText, historyText);
  const firstModifiedRow = diff.rows[0];
  assert.equal(firstModifiedRow.status, "modified");

  // Replacing paragraph 1 shifts cursor in paragraph 2 cleanly to still point right before "光标"
  const replaced = applyParagraphAdoptionWithCursor(session.currentText, firstModifiedRow, "replace", session.cursor);
  session = pushHistoryAdoption(session, replaced.nextText, replaced.nextCursor);
  assert.equal(session.currentText.slice(session.cursor.start, session.cursor.start + 2), "光标");

  // Now inserting at cursor lands right before "光标" instead of drifting into the middle of another sentence
  const inserted = insertTextAtCursor(session.currentText, "【插句】", session.cursor);
  session = pushHistoryAdoption(session, inserted.nextText, { start: inserted.nextCursor, end: inserted.nextCursor });
  assert.ok(session.currentText.includes("第二段：【插句】光标在这里结束。"));

  // Undo restores BOTH text and remapped cursor right before "光标"
  session = undoHistoryAdoption(session);
  assert.equal(session.currentText.slice(session.cursor.start, session.cursor.start + 2), "光标");
  assert.equal(session.currentText.includes("【插句】"), false);

  // Second undo restores initial text and initial cursor
  session = undoHistoryAdoption(session);
  assert.equal(session.currentText, initialText);
  assert.deepEqual(session.cursor, initialCursor);

  // Reset restores both base text and base cursor
  const directShift = remapCursorAfterTextEdit({ start: 20, end: 24 }, 5, 10, 15);
  assert.deepEqual(directShift, { start: 30, end: 34 });
  session = pushHistoryAdoption(session, "临时文本", { start: 2, end: 2 });
  session = resetHistoryAdoption(session);
  assert.equal(session.currentText, initialText);
  assert.deepEqual(session.cursor, initialCursor);
});

test("T07 Markdown export supports localized English labels as well as default Chinese labels", () => {
  const englishMd = buildHistoryComparisonMarkdown({
    chapterOrder: 12,
    chapterTitle: "Old Branch",
    snapshotLabel: "Manual snapshot",
    snapshotCreatedAt: "2026-12-16 10:00:00",
    currentText: "Paragraph one.\n\nParagraph two revised.",
    historicalText: "Paragraph one.\n\nParagraph two original.",
    labels: {
      untitledChapter: "Untitled chapter",
      fieldSeparator: ": ",
      formatChapterHeading: (order, title) => `Ch. ${order} · ${title}`,
      snapshotLabelField: "Snapshot",
      snapshotTimeField: "Captured at",
      exportModeField: "Export mode",
      deletedExtractMode: "Read-only extraction of deleted chapter",
      paragraphCompareMode: "Paragraph comparison (read-only)",
      deletedChapterNotice: "Deleted from live book.",
      historicalProseHeading: "Snapshot prose",
      emptyProsePlaceholder: "(Empty)",
      formatSummaryLine: (s) => `${s.totalRows} paragraphs · ${s.modifiedCount} revised`,
      formatParagraphHeading: (seq, status) => `Paragraph ${seq} (${status})`,
      currentProseSubheading: "Current saved prose",
      historyProseSubheading: "Selected version",
    },
  });
  assert.match(englishMd, /^# Ch\. 12 · Old Branch/m);
  assert.match(englishMd, /- Export mode: Paragraph comparison \(read-only\)/);
  assert.match(englishMd, /### Current saved prose/);
  assert.match(englishMd, /### Selected version/);
});

test("T07 Markdown export handles both deleted read-only chapters and paragraph comparison reports", () => {
  const deletedMd = buildHistoryComparisonMarkdown({
    chapterOrder: 12,
    chapterTitle: "旧线支路",
    snapshotLabel: "删除前快照",
    snapshotCreatedAt: "2026-12-16 10:00:00",
    isDeletedChapter: true,
    currentText: "",
    historicalText: "已删章节正文第一段。",
  });
  assert.match(deletedMd, /已删章节只读提取/);
  assert.match(deletedMd, /未对正式书稿执行任何恢复或写入/);
  assert.match(deletedMd, /已删章节正文第一段。/);

  const compareMd = buildHistoryComparisonMarkdown({
    chapterOrder: 38,
    chapterTitle: "城门夜谈",
    snapshotLabel: "手动存档",
    snapshotCreatedAt: "2026-12-16 10:05:00",
    currentText: "第一段\n\n第二段新版",
    historicalText: "第一段\n\n第二段旧版",
  });
  assert.match(compareMd, /改写 1/);
  assert.match(compareMd, /### 当前正文/);
  assert.match(compareMd, /### 历史版本/);

  const filename = buildHistoryExtractFilename({
    chapterOrder: 38,
    chapterTitle: "城门/夜谈:重逢",
    kind: "compare",
    ext: "md",
  });
  assert.equal(filename, "ch38_城门_夜谈_重逢_compare.md");
});

test("PR #432 audit: Markdown comparison export is blocked while current chapter prose is loading or failed, while deleted chapters stay exportable", () => {
  assert.deepEqual(
    resolveHistoryComparisonExportState({
      hasSnapshotDetail: true,
      isDeletedChapter: false,
      currentChapterNeedsLoad: true,
      currentProseLoading: true,
      currentProseError: false,
      currentProseLoaded: false,
    }),
    { canExportMarkdown: false, blockedReason: "current_loading" },
  );
  assert.deepEqual(
    resolveHistoryComparisonExportState({
      hasSnapshotDetail: true,
      isDeletedChapter: false,
      currentChapterNeedsLoad: true,
      currentProseLoading: false,
      currentProseError: true,
      currentProseLoaded: false,
    }),
    { canExportMarkdown: false, blockedReason: "current_error" },
  );
  assert.deepEqual(
    resolveHistoryComparisonExportState({
      hasSnapshotDetail: true,
      isDeletedChapter: false,
      currentChapterNeedsLoad: true,
      currentProseLoading: false,
      currentProseError: false,
      currentProseLoaded: true,
    }),
    { canExportMarkdown: true, blockedReason: null },
  );
  assert.deepEqual(
    resolveHistoryComparisonExportState({
      hasSnapshotDetail: true,
      isDeletedChapter: true,
      currentChapterNeedsLoad: false,
      currentProseLoading: false,
      currentProseError: false,
      currentProseLoaded: false,
    }),
    { canExportMarkdown: true, blockedReason: null },
  );
});

test("beta audit #432 P2: resolveCurrentCompareChapterProse never leaks stale cached prose when cleared or actively refetching", () => {
  // Case 1: Chapter prose was cleared to null/empty in workspace (currentChapterNeedsLoad=false),
  // while React Query still holds stale cached text from an earlier open.
  const clearedChapter = resolveCurrentCompareChapterProse({
    isDeletedChapter: false,
    currentChapterNeedsLoad: false,
    currentChapterContent: null,
    fetchedProseRecordExists: true,
    fetchedProseContent: "旧缓存里的章节正文",
    isLoading: false,
    isFetching: false,
    isError: false,
    isFetched: true,
  });
  assert.deepEqual(clearedChapter, { text: "", ready: true, loading: false, failed: false });

  // Case 2: Unloaded chapter is refetching fresh prose (isFetching=true, isLoading=false because stale cache exists)
  const refetchingChapter = resolveCurrentCompareChapterProse({
    isDeletedChapter: false,
    currentChapterNeedsLoad: true,
    currentChapterContent: null,
    fetchedProseRecordExists: true,
    fetchedProseContent: "旧缓存里的章节正文",
    isLoading: false,
    isFetching: true,
    isError: false,
    isFetched: true,
  });
  assert.deepEqual(refetchingChapter, { text: "", ready: false, loading: true, failed: false });
  assert.deepEqual(
    resolveHistoryComparisonExportState({
      hasSnapshotDetail: true,
      isDeletedChapter: false,
      currentChapterNeedsLoad: true,
      currentProseLoading: refetchingChapter.loading,
      currentProseError: refetchingChapter.failed,
      currentProseLoaded: refetchingChapter.ready,
    }),
    { canExportMarkdown: false, blockedReason: "current_loading" },
  );
});

test("historyAndCurve zh-CN and en locale dictionaries maintain exact key parity", () => {
  const zhKeys = Object.keys(zhHistoryAndCurve).sort();
  const enKeys = Object.keys(enHistoryAndCurve).sort();
  assert.deepEqual(zhKeys, enKeys);
  for (const key of zhKeys) {
    assert.ok(String(zhHistoryAndCurve[key]).trim().length > 0, `zh-CN key ${key} must be non-empty`);
    assert.ok(String(enHistoryAndCurve[key]).trim().length > 0, `en key ${key} must be non-empty`);
  }
});
