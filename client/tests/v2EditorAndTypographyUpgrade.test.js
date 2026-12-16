import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_READING_DISPLAY,
  READING_FONT_OPTIONS,
  normalizeReadingDisplayPreferences,
  readingTextStyle,
} from "../src/pages/directorNext/workspace/reading/displayPreferences.ts";
import {
  resolveDirectorEditorLeaveAction,
  resolveRevisionFocusParagraph,
  toEditorChapterFromWorkspaceProse,
} from "../src/pages/directorNext/workspace/editing/directorChapterAdapter.ts";
import {
  isFollowUpHandled,
  loadStageSummaryTriage,
  resolveFollowUpTriageState,
  saveStageSummaryTriage,
} from "../src/pages/directorNext/workspace/batchSummary/stageSummaryTriage.ts";
import {
  DEFAULT_STAGE_SUMMARY_DRAWER_WIDTH,
  MIN_STAGE_SUMMARY_DRAWER_WIDTH,
  applySideBySideDrawerElementStyles,
  clampStageSummaryDrawerWidth,
  computeSideBySideDrawerGeometry,
  readSavedStageSummaryDrawerWidth,
  saveStageSummaryDrawerWidth,
  setDrawerElementsResizing,
} from "../src/pages/directorNext/workspace/batchSummary/drawerLayout.ts";
import zhMessages from "../src/i18n/locales/zh-CN/features/directorNext/messages.ts";
import enMessages from "../src/i18n/locales/en/features/directorNext/messages.ts";

test("prose display typography uses crisp modern CJK stack without SimSun and supports 3 line-height presets", () => {
  const defaultStyle = readingTextStyle(DEFAULT_READING_DISPLAY);
  assert.equal(defaultStyle.fontSize, "17px");
  assert.equal(defaultStyle.lineHeight, "1.95");
  assert.doesNotMatch(defaultStyle.fontFamily, /SimSun/);
  assert.match(defaultStyle.fontFamily, /Microsoft YaHei/);

  for (const option of READING_FONT_OPTIONS) {
    assert.doesNotMatch(option.family, /SimSun/, `Font option ${option.value} should not force SimSun`);
  }

  assert.equal(normalizeReadingDisplayPreferences({ lineHeight: 1.75 }).lineHeight, 1.75);
  assert.equal(normalizeReadingDisplayPreferences({ lineHeight: 2.2 }).lineHeight, 2.2);
  assert.equal(normalizeReadingDisplayPreferences({ lineHeight: 99 }).lineHeight, 1.95);
});

test("toEditorChapterFromWorkspaceProse adapts single-chapter workspace payload without requiring full novel detail", () => {
  const chapter = toEditorChapterFromWorkspaceProse("novel-1", {
    id: "ch-4",
    order: 4,
    title: "三日结案令",
    content: "林仲衡没回账房，直接拐进前堂东廊。",
    hasContent: true,
    contentLoaded: true,
    contentAvailability: "loaded",
    contentHash: "hash-4",
    contentVersion: "ver-4",
    wordCount: 18,
    status: "completed",
    qualityDebt: {
      source: "manual_review",
      reason: "局部过渡偏快",
      attemptsUsed: 1,
      attemptsAllowed: 2,
    },
    authorProvenance: "human_edited",
    humanEditedAt: "2026-12-16T08:00:00.000Z",
    updatedAt: "2026-12-16T08:00:00.000Z",
    activeManuscriptProjectId: null,
    executionPlan: {
      taskSheet: "完成三日结案交锋",
      sceneCards: "场景一：东廊对峙",
      targetWordCount: 3000,
      mustAvoid: "不要提前揭露幕后黑手",
    },
  });

  assert.equal(chapter.id, "ch-4");
  assert.equal(chapter.novelId, "novel-1");
  assert.equal(chapter.order, 4);
  assert.equal(chapter.title, "三日结案令");
  assert.equal(chapter.authorProvenance, "human_edited");
  assert.equal(chapter.taskSheet, "完成三日结案交锋");
  assert.equal(chapter.targetWordCount, 3000);
  assert.match(chapter.riskFlags ?? "", /局部过渡偏快/);
});

test("resolveDirectorEditorLeaveAction blocks while busy and prompts confirmation for dirty draft or active candidate", () => {
  assert.equal(
    resolveDirectorEditorLeaveAction({ isDirty: true, isBusy: true, hasCandidate: false }),
    "blocked_busy",
  );
  assert.equal(
    resolveDirectorEditorLeaveAction({ isDirty: true, isBusy: false, hasCandidate: false }),
    "confirm_leave",
  );
  assert.equal(
    resolveDirectorEditorLeaveAction({ isDirty: false, isBusy: false, hasCandidate: true }),
    "confirm_leave",
  );
  assert.equal(
    resolveDirectorEditorLeaveAction({ isDirty: false, isBusy: false, hasCandidate: false }),
    "close_immediately",
  );
});

test("resolveRevisionFocusParagraph locates exact quote paragraph and falls back cleanly when quote is absent", () => {
  const prose = [
    "第一段：林仲衡没回账房，直接拐进前堂东廊。",
    "第二段：周仓把铜镇尺往旁边一挪，慢吞吞开口问起身份。",
    "第三段：账房核账，见差就问，这是本分。",
  ].join("\n\n");

  assert.deepEqual(
    resolveRevisionFocusParagraph(prose, { quote: "周仓把铜镇尺往旁边一挪" }),
    { paragraph: 2, matchedByQuote: true },
  );
  assert.deepEqual(
    resolveRevisionFocusParagraph(prose, { quote: "不存在的原句", paragraph: 3 }),
    { paragraph: 3, matchedByQuote: false },
  );
  assert.deepEqual(
    resolveRevisionFocusParagraph(prose, { quote: null, paragraph: null }),
    { paragraph: 1, matchedByQuote: false },
  );
  assert.equal(resolveRevisionFocusParagraph("   ", { quote: "任意" }), null);
});

test("stageSummaryTriage persists valid statuses, ignores corrupt storage, and flags needsRecheck when affected chapters change", () => {
  const store = new Map();
  const storage = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, value),
  };

  saveStageSummaryTriage("novel-1", "rec-1", {
    f1: "resolved",
    f2: "kept_original",
    f3: "deferred",
  }, storage);

  const loaded = loadStageSummaryTriage("novel-1", "rec-1", storage);
  assert.deepEqual(loaded, { f1: "resolved", f2: "kept_original", f3: "deferred" });
  assert.equal(isFollowUpHandled(loaded.f1), true);
  assert.equal(isFollowUpHandled(loaded.f2), true);
  assert.equal(isFollowUpHandled(loaded.f3), false);

  const recheckAffected = resolveFollowUpTriageState(
    { id: "f1", affectedChapterOrders: [2, 3] },
    loaded,
    { status: "stale", changedChapterOrders: [2] },
  );
  assert.equal(recheckAffected.status, "resolved");
  assert.equal(recheckAffected.needsRecheck, true);

  const unaffected = resolveFollowUpTriageState(
    { id: "f3", affectedChapterOrders: [4] },
    loaded,
    { status: "stale", changedChapterOrders: [2] },
  );
  assert.equal(unaffected.status, "deferred");
  assert.equal(unaffected.needsRecheck, false);

  assert.deepEqual(loadStageSummaryTriage("novel-1", "rec-corrupt", { getItem: () => "{broken" }), {});
});

test("side-by-side drawer geometry shifts stage recap left when AI Book Edit opens and clamps cleanly on narrow screens", () => {
  // 1. Only stage summary open -> flush to right edge (offset 0)
  const solo = computeSideBySideDrawerGeometry({
    viewportWidth: 1600,
    bookEditOpen: false,
    bookEditWidth: 640,
    stageSummaryOpen: true,
    stageSummaryWidth: 500,
  });
  assert.equal(solo.stageSummaryRightOffset, 0);
  assert.equal(solo.stageSummaryWidth, 500);

  // 2. Both open on 1600px desktop -> stage recap shifts left by exact AI Book Edit width
  const dual = computeSideBySideDrawerGeometry({
    viewportWidth: 1600,
    bookEditOpen: true,
    bookEditWidth: 640,
    stageSummaryOpen: true,
    stageSummaryWidth: 500,
  });
  assert.equal(dual.bookEditWidth, 640);
  assert.equal(dual.stageSummaryRightOffset, 640);
  assert.equal(dual.stageSummaryWidth, 500);
  assert.ok(dual.bookEditWidth + dual.stageSummaryWidth < 1600);

  // 3. Narrow 900px screen -> both drawers stay clamped inside viewport without clipping off-screen
  const narrow = computeSideBySideDrawerGeometry({
    viewportWidth: 900,
    bookEditOpen: true,
    bookEditWidth: 640,
    stageSummaryOpen: true,
    stageSummaryWidth: 500,
  });
  assert.ok(narrow.bookEditWidth >= 380);
  assert.ok(narrow.stageSummaryWidth >= MIN_STAGE_SUMMARY_DRAWER_WIDTH);
  assert.ok(narrow.stageSummaryRightOffset + narrow.stageSummaryWidth <= 900);

  // 4. Persistence & clamping
  const store = new Map();
  const storage = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, value),
  };
  assert.equal(readSavedStageSummaryDrawerWidth(storage, 1440), DEFAULT_STAGE_SUMMARY_DRAWER_WIDTH);
  saveStageSummaryDrawerWidth(612, storage);
  assert.equal(readSavedStageSummaryDrawerWidth(storage, 1440), 612);
  assert.equal(clampStageSummaryDrawerWidth(120, 1440, 0), MIN_STAGE_SUMMARY_DRAWER_WIDTH);

  // 5. Element-local style writer updates only the two drawer elements (GPU translate3d, never documentElement)
  const bookEditEl = { style: { width: "", transform: "", transition: "" } };
  const stageSummaryEl = { style: { width: "", transform: "", transition: "" } };
  applySideBySideDrawerElementStyles(dual, { bookEditEl, stageSummaryEl });
  assert.equal(bookEditEl.style.width, "min(100vw, 640px)");
  assert.equal(stageSummaryEl.style.width, "min(100vw, 500px)");
  assert.equal(stageSummaryEl.style.transform, "translate3d(-640px, 0, 0)");
  setDrawerElementsResizing(true, { bookEditEl, stageSummaryEl });
  assert.equal(stageSummaryEl.style.transition, "none");
  setDrawerElementsResizing(false, { bookEditEl, stageSummaryEl });
  assert.equal(stageSummaryEl.style.transition, "");
});

test("new typography i18n keys exist in both zh-CN and en without leaked CJK in en", () => {
  const keys = [
    "lineHeightLabel",
    "lineHeightCompact",
    "lineHeightComfortable",
    "lineHeightRelaxed",
    "fontOptionDefault",
    "fontOptionSong",
    "fontOptionSans",
    "fontOptionKai",
  ];
  for (const key of keys) {
    assert.equal(typeof zhMessages[key], "string");
    assert.equal(typeof enMessages[key], "string");
    assert.ok(zhMessages[key].trim().length > 0);
    assert.ok(enMessages[key].trim().length > 0);
    assert.equal(/[\u4e00-\u9fff]/.test(enMessages[key]), false, `en.${key} leaked CJK`);
  }
});

test("header guide i18n keys and deep revision entry point have full zh-CN/en parity", () => {
  assert.equal(zhMessages.chapterAiReviewAction, "深入精修");
  assert.equal(enMessages.chapterAiReviewAction, "Deep revision");
  assert.equal(/[\u4e00-\u9fff]/.test(enMessages.proseOpenAiRevisionComparisonAndQualityChecks), false);

  const zhGuide = zhMessages.headerGuide;
  const enGuide = enMessages.headerGuide;
  assert.deepEqual(Object.keys(zhGuide).sort(), Object.keys(enGuide).sort());
  for (const [key, value] of Object.entries(enGuide)) {
    assert.equal(typeof value, "string");
    assert.ok(value.trim().length > 0, `en.headerGuide.${key} is empty`);
    assert.equal(/[\u4e00-\u9fff]/.test(value), false, `en.headerGuide.${key} leaked CJK`);
  }
});
