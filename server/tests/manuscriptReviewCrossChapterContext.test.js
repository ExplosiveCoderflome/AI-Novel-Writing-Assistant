const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  FOCUSED_CROSS_CHAPTER_MAX_PEERS,
  FOCUSED_CROSS_CHAPTER_MAX_PER_CHAPTER_CHARS,
  FOCUSED_CROSS_CHAPTER_MIN_PER_CHAPTER_CHARS,
  FOCUSED_CROSS_CHAPTER_TOTAL_BUDGET_CHARS,
  buildPeerChapterSummariesForFocusedReview,
  computeTaskChapterSourceHashMap,
  resolveFocusedReviewMode,
  summarizeChapterProseForContext,
} = require("../dist/services/novel/manuscriptReview/crossChapterContext");
const {
  anchorAndVerifyQuoteInParagraphs,
} = require("../dist/services/novel/manuscriptReview/quoteAnchoring");
const {
  chapterInsufficientDefaultMessage,
  checkupAllInsufficientSummaryMessage,
  checkupInFlightDriftSummaryMessage,
  coverageNoteZeroCheckedMessage,
  focusedAllInsufficientConclusionMessage,
  focusedInFlightDriftConclusionMessage,
  resolveReviewChapterErrorUiMessage,
  resolveReviewTaskLastErrorUiMessage,
} = require("../dist/services/novel/manuscriptReview/reviewMessages");

test("focused review cross-chapter context: 3 chapters, 1 chapter, and >40 chapter budget cap", () => {
  const threeChapters = [
    { id: "c1", order: 1, title: "第一章", content: "林舟在门口停步。" },
    { id: "c2", order: 2, title: "第二章", content: "周宁低声解释原委。" },
    { id: "c3", order: 3, title: "第三章", content: "两人各自收起信件。" },
  ];

  assert.equal(resolveFocusedReviewMode(null, 3), "cross_chapter");
  assert.equal(resolveFocusedReviewMode(null, 1), "single_chapter");
  assert.equal(resolveFocusedReviewMode({ reviewMode: "single_chapter" }, 3), "single_chapter");

  const peersForCh2 = buildPeerChapterSummariesForFocusedReview(threeChapters, 2);
  assert.deepEqual(peersForCh2.map((p) => p.chapterOrder), [1, 3]);
  assert.equal(peersForCh2[0].summary, "林舟在门口停步。");
  assert.equal(peersForCh2[1].summary, "两人各自收起信件。");

  assert.deepEqual(buildPeerChapterSummariesForFocusedReview([threeChapters[0]], 1), []);

  // Over 40 peer chapters must cap count and respect per-chapter budget bounds.
  const manyChapters = Array.from({ length: 60 }, (_, idx) => ({
    id: `m-${idx + 1}`,
    order: idx + 1,
    title: `第${idx + 1}章`,
    content: `开端${idx + 1}-`.padEnd(1000, "字") + `-结尾${idx + 1}`,
  }));
  const peersForMid = buildPeerChapterSummariesForFocusedReview(manyChapters, 30);
  assert.equal(peersForMid.length, FOCUSED_CROSS_CHAPTER_MAX_PEERS);
  assert.ok(peersForMid.some((p) => p.chapterOrder === 1), "first peer should be included");
  assert.ok(peersForMid.some((p) => p.chapterOrder === 60), "last peer should be included");
  assert.ok(peersForMid.some((p) => p.chapterOrder === 29), "previous adjacent peer should be included");
  assert.ok(peersForMid.some((p) => p.chapterOrder === 31), "next adjacent peer should be included");
  const expectedPerPeer = Math.max(
    FOCUSED_CROSS_CHAPTER_MIN_PER_CHAPTER_CHARS,
    Math.min(
      FOCUSED_CROSS_CHAPTER_MAX_PER_CHAPTER_CHARS,
      Math.floor(FOCUSED_CROSS_CHAPTER_TOTAL_BUDGET_CHARS / FOCUSED_CROSS_CHAPTER_MAX_PEERS),
    ),
  );
  for (const peer of peersForMid) {
    assert.ok(peer.summary.length <= expectedPerPeer, `summary exceeded budget: ${peer.summary.length} > ${expectedPerPeer}`);
    assert.ok(peer.summary.includes("…"), "truncated summary should include ellipsis marker");
  }

  assert.equal(summarizeChapterProseForContext("  第一段\r\n第二段  ", 100), "第一段\n第二段");
  assert.equal(summarizeChapterProseForContext("", 100), "");
});

test("computeTaskChapterSourceHashMap invalidates peer hashes on cross-chapter edits only", () => {
  const baseChapters = [
    { id: "c1", order: 1, title: "一", content: "第一章正文内容。" },
    { id: "c2", order: 2, title: "二", content: "第二章正文内容。" },
    { id: "c3", order: 3, title: "三", content: "第三章正文内容。" },
    { id: "c4", order: 4, title: "四", content: "第四章范围外正文。" },
  ];
  const editedCh1 = baseChapters.map((c) => (
    c.id === "c1" ? { ...c, content: "第一章修订后的正文内容。" } : c
  ));
  const editedCh4 = baseChapters.map((c) => (
    c.id === "c4" ? { ...c, content: "第四章范围外修订内容。" } : c
  ));

  const crossBase = computeTaskChapterSourceHashMap({
    novelId: "n1",
    kind: "focused_review",
    allChapters: baseChapters,
    targetChapterIds: ["c1", "c2", "c3"],
  });
  const crossAfterCh1 = computeTaskChapterSourceHashMap({
    novelId: "n1",
    kind: "focused_review",
    allChapters: editedCh1,
    targetChapterIds: ["c1", "c2", "c3"],
  });
  const crossAfterCh4 = computeTaskChapterSourceHashMap({
    novelId: "n1",
    kind: "focused_review",
    allChapters: editedCh4,
    targetChapterIds: ["c1", "c2", "c3"],
  });

  assert.notEqual(crossAfterCh1.get("c1"), crossBase.get("c1"));
  assert.notEqual(crossAfterCh1.get("c2"), crossBase.get("c2"), "adjacent ch 2 hash must expire when ch 1 changes");
  assert.notEqual(crossAfterCh1.get("c3"), crossBase.get("c3"), "peer ch 3 hash must expire when ch 1 changes");
  assert.equal(crossAfterCh4.get("c1"), crossBase.get("c1"), "out-of-range ch 4 edit must not expire ch 1");
  assert.equal(crossAfterCh4.get("c2"), crossBase.get("c2"), "out-of-range ch 4 edit must not expire ch 2");
  assert.equal(crossAfterCh4.get("c3"), crossBase.get("c3"), "out-of-range ch 4 edit must not expire ch 3");

  // Single-chapter mode: editing ch 1 only invalidates ch 1.
  const singlePlan = { reviewMode: "single_chapter", chapterRange: { fromOrder: 1, toOrder: 3, rationale: "" } };
  const singleBase = computeTaskChapterSourceHashMap({
    novelId: "n1",
    kind: "focused_review",
    allChapters: baseChapters,
    targetChapterIds: ["c1", "c2", "c3"],
    plan: singlePlan,
  });
  const singleAfterCh1 = computeTaskChapterSourceHashMap({
    novelId: "n1",
    kind: "focused_review",
    allChapters: editedCh1,
    targetChapterIds: ["c1", "c2", "c3"],
    plan: singlePlan,
  });
  assert.notEqual(singleAfterCh1.get("c1"), singleBase.get("c1"));
  assert.equal(singleAfterCh1.get("c2"), singleBase.get("c2"));
  assert.equal(singleAfterCh1.get("c3"), singleBase.get("c3"));
});

test("quoteAnchoring and reviewMessages return structured bilingual UiMessage keys", () => {
  const short = anchorAndVerifyQuoteInParagraphs({ "1": "啊。" }, 1, "啊");
  assert.equal(short.verified, false);
  assert.equal(short.rejectionReasonUiMessage?.key, "directorNext:readerStudio.manuscriptReview.quoteTooShort");

  const dup = anchorAndVerifyQuoteInParagraphs({ "1": "他点点头。", "2": "他又一次说：他点点头。" }, 99, "他点点头");
  assert.equal(dup.verified, false);
  assert.equal(dup.rejectionReasonUiMessage?.key, "directorNext:readerStudio.manuscriptReview.quoteAmbiguous");
  assert.equal(dup.rejectionReasonUiMessage?.params?.paragraphs, "1, 2");

  const miss = anchorAndVerifyQuoteInParagraphs({ "1": "雨夜无声。" }, 1, "完全不存在的句子");
  assert.equal(miss.verified, false);
  assert.equal(miss.rejectionReasonUiMessage?.key, "directorNext:readerStudio.manuscriptReview.quoteNotFound");

  assert.equal(
    resolveReviewChapterErrorUiMessage({ isStale: true, errorMessage: "anything", result: null })?.key,
    "directorNext:readerStudio.manuscriptReview.chapterStaleNotice",
  );
  assert.equal(
    resolveReviewChapterErrorUiMessage({
      isStale: false,
      errorMessage: chapterInsufficientDefaultMessage().text,
      result: null,
    })?.key,
    "directorNext:readerStudio.manuscriptReview.chapterStatusInsufficientEvidence",
  );
  assert.equal(
    resolveReviewChapterErrorUiMessage({ isStale: false, errorMessage: "raw upstream 502 error", result: null }),
    null,
  );

  const focusedAllIns = focusedAllInsufficientConclusionMessage({ total: 3, insufficient: 3, uncovered: 0, stale: 0 });
  assert.equal(focusedAllIns.uiMessage.key, "directorNext:readerStudio.manuscriptReview.focusedAllInsufficientConclusion");
  const checkupAllIns = checkupAllInsufficientSummaryMessage({ total: 3, insufficient: 3, uncovered: 0, stale: 0 });
  assert.equal(checkupAllIns.uiMessage.key, "directorNext:readerStudio.manuscriptReview.checkupAllInsufficientSummary");
  const focusedDrift = focusedInFlightDriftConclusionMessage({ total: 3, stale: 3 });
  assert.equal(focusedDrift.uiMessage.key, "directorNext:readerStudio.manuscriptReview.focusedInFlightDriftConclusion");
  const checkupDrift = checkupInFlightDriftSummaryMessage({ total: 3, stale: 3 });
  assert.equal(checkupDrift.uiMessage.key, "directorNext:readerStudio.manuscriptReview.checkupInFlightDriftSummary");
  const zeroCov = coverageNoteZeroCheckedMessage({ uncovered: 0, insufficient: 3, failed: 0, stale: 0 });
  assert.equal(zeroCov.uiMessage.key, "directorNext:readerStudio.manuscriptReview.coverageNoteZeroChecked");

  assert.equal(
    resolveReviewTaskLastErrorUiMessage({
      kind: "focused_review",
      status: "insufficient_evidence",
      lastError: focusedAllIns.text,
      coverage: {
        totalChapters: 3,
        targetChapters: 3,
        checkedCount: 0,
        uncoveredCount: 0,
        insufficientEvidenceCount: 3,
        failedCount: 0,
        staleCount: 0,
        pendingCount: 0,
        reusedCount: 0,
        completionRatio: 0,
      },
      focusedSummary: null,
      checkupReport: null,
    })?.key,
    "directorNext:readerStudio.manuscriptReview.focusedAllInsufficientConclusion",
  );
});

test("manuscript review prompts and services do not reintroduce fixed maxTokens: 3200", () => {
  const filesToCheck = [
    path.resolve(__dirname, "../src/prompting/prompts/novel/review/manuscriptReview.prompts.ts"),
    path.resolve(__dirname, "../src/services/novel/manuscriptReview/FocusedReviewPlanService.ts"),
    path.resolve(__dirname, "../src/services/novel/manuscriptReview/chapterInspection.ts"),
    path.resolve(__dirname, "../src/services/novel/manuscriptReview/crossChapterContext.ts"),
    path.resolve(__dirname, "../src/services/novel/manuscriptReview/ManuscriptReviewSynthesis.ts"),
    path.resolve(__dirname, "../src/services/novel/manuscriptReview/ManuscriptReviewTaskRunner.ts"),
    path.resolve(__dirname, "../src/services/novel/manuscriptReview/ManuscriptReviewTaskStore.ts"),
  ];
  for (const filePath of filesToCheck) {
    const content = fs.readFileSync(filePath, "utf8");
    assert.doesNotMatch(content, /maxTokens\s*:\s*3200\b/, `${path.basename(filePath)} must not set maxTokens: 3200`);
  }
});
