import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { nodeStyles } from "./support/nodeStyles.js";
import { chapterParagraphs } from "../../shared/types/chapterEditor/document.ts";
import {
  DEFAULT_READING_DISPLAY,
  READING_FONT_OPTIONS,
  normalizeReadingDisplayPreferences,
  readingTextStyle,
} from "../src/pages/directorNext/workspace/reading/displayPreferences.ts";
import {
  buildDirectorChapterEditorMountKey,
  chapterEditorDraftStorageRawKey,
  discardChapterEditorDraftStorage,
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

test("same-chapter revision queue navigation remounts a clean editor session and discards tab draft storage", () => {
  const novelId = "novel-same-chapter-queue";
  const chapterId = "ch-1";
  const storage = new Map();
  const fakeStorage = {
    removeItem(key) {
      storage.delete(key);
    },
    setItem(key, value) {
      storage.set(key, value);
    },
  };
  const rawKey = chapterEditorDraftStorageRawKey(novelId, chapterId);
  fakeStorage.setItem(rawKey, JSON.stringify({
    version: 1,
    content: "未保存草稿",
    savedContent: "已保存正文",
    savedUpdatedAt: "2026-12-28T00:00:00.000Z",
  }));

  const beforeKey = buildDirectorChapterEditorMountKey({
    novelId,
    chapterId,
    revisionSessionEpoch: 3,
  });
  discardChapterEditorDraftStorage({
    novelId,
    chapterId,
    storage: fakeStorage,
  });
  const afterKey = buildDirectorChapterEditorMountKey({
    novelId,
    chapterId,
    revisionSessionEpoch: 4,
  });

  assert.equal(beforeKey, `${novelId}:${chapterId}:3`);
  assert.equal(afterKey, `${novelId}:${chapterId}:4`);
  assert.notEqual(beforeKey, afterKey, "epoch bump must remount DirectorChapterEditor for same chapter");
  assert.equal(storage.has(rawKey), false, "discarded draft must not remain for the next issue");
});

test("resolveRevisionFocusParagraph aligns with chapterParagraphs indexing and does not falsely fall back to P1 on unmatched quotes", () => {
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
  // Unmatched quote with no explicit paragraph must NOT falsely select paragraph 1.
  assert.equal(resolveRevisionFocusParagraph(prose, { quote: "改稿后已经删除的原句" }), null);
  assert.equal(resolveRevisionFocusParagraph(prose, { quote: null, paragraph: null }), null);
  assert.equal(resolveRevisionFocusParagraph("   ", { quote: "任意" }), null);

  // Leading blank lines and triple newlines must keep 1-based paragraph index aligned with chapterParagraphs.
  const paddedProse = "\n\n第一段开场。\n\n\n目标段落：周仓拍了拍镇尺。";
  const resolved = resolveRevisionFocusParagraph(paddedProse, { quote: "周仓拍了拍镇尺" });
  assert.ok(resolved);
  assert.equal(resolved.matchedByQuote, true);
  const editorParagraph = chapterParagraphs(paddedProse).find((item) => item.index === resolved.paragraph);
  assert.ok(editorParagraph?.text.includes("周仓拍了拍镇尺"));

  // Reader quote jumps pick the requested occurrence and wrap around.
  const repeated = ["她进了门。", "中间段落。", "确认她进了门时门锁没响，她进了门。"].join("\n\n");
  assert.deepEqual(
    [0, 1, 2, 3].map((quoteOccurrenceIndex) => (
      resolveRevisionFocusParagraph(repeated, { quote: "她进了门", quoteOccurrenceIndex })?.paragraph
    )),
    [1, 3, 3, 1],
  );

  // Overlapping hits use the same start positions as quote verification, not non-overlapping splits.
  const overlapping = ["哈哈哈她笑了。", "中间段落。", "结尾哈哈。"].join("\n\n");
  assert.deepEqual(
    [0, 1, 2].map((quoteOccurrenceIndex) => (
      resolveRevisionFocusParagraph(overlapping, { quote: "哈哈", quoteOccurrenceIndex })?.paragraph
    )),
    [1, 1, 3],
  );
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
  const bookEditEl = { style: { width: "", transform: "", transition: "", top: "", bottom: "" } };
  const stageSummaryEl = { style: { width: "", transform: "", transition: "", top: "", bottom: "" } };
  applySideBySideDrawerElementStyles({ ...dual, topOffset: 112, bottomOffset: 8 }, { bookEditEl, stageSummaryEl });
  assert.equal(bookEditEl.style.width, "min(100vw, 640px)");
  assert.equal(bookEditEl.style.top, "112px");
  assert.equal(bookEditEl.style.bottom, "8px");
  assert.equal(stageSummaryEl.style.width, "min(100vw, 500px)");
  assert.equal(stageSummaryEl.style.transform, "translate3d(-640px, 0, 0)");
  assert.equal(stageSummaryEl.style.top, "112px");
  assert.equal(stageSummaryEl.style.bottom, "8px");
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

test("UI behavioral regressions: same-tab font sync, unclipped More menu, tooltip dismiss, Escape guard, and debounced mouseup reader selection", async () => {
  const clientDir = fileURLToPath(new URL("../", import.meta.url));
  const bundlePath = path.join(clientDir, "tests", `.v2-editor-ui-regressions-${process.pid}.mjs`);
  const { JSDOM } = createRequire(new URL("../../site/package.json", import.meta.url))("jsdom");
  const { build } = createRequire(import.meta.resolve("vite"))("esbuild");

  await build({
    stdin: {
      resolveDir: clientDir,
      loader: "tsx",
      contents: `
import React, { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useReadingDisplayPreferences } from "./src/pages/directorNext/workspace/reading";
import { DirectorHeaderTools } from "./src/pages/directorNext/components/DirectorHeaderTools";
import { ChapterReader } from "./src/pages/directorNext/workspace/ChapterReader";
import { BatchStageSummaryDialog } from "./src/pages/directorNext/workspace/batchSummary/BatchStageSummaryDialog";
import { BookEditAgentDrawer } from "./src/pages/directorNext/workspace/bookEditAgent/BookEditAgentDrawer";
import { BookEditPlanCard } from "./src/pages/directorNext/workspace/bookEditAgent/BookEditPlanCard";

function FontSyncProbe() {
  const a = useReadingDisplayPreferences();
  const b = useReadingDisplayPreferences();
  return (
    <div>
      <span data-testid="font-a">{a.preferences.font}</span>
      <span data-testid="font-b">{b.preferences.font}</span>
      <button type="button" onClick={() => a.updatePreferences({ ...a.preferences, font: "kai" })}>
        switch-kai
      </button>
    </div>
  );
}

function DrawerEscapeProbe({
  onCloseStageSummary,
  onCloseBookEdit,
}: {
  onCloseStageSummary: () => void;
  onCloseBookEdit: () => void;
}) {
  const [suppressed, setSuppressed] = useState(true);
  const [open, setOpen] = useState(true);
  const [nonce, setNonce] = useState(1);
  return (
    <>
      <button data-testid="toggle-edit" onClick={() => setOpen(v => !v)} />
      <button data-testid="new-request" onClick={() => setNonce(v => v + 1)} />
      <div data-testid="plan">
        <BookEditPlanCard turnId="first" defaultCollapsedWhenApplied={nonce > 1}
          plan={{ planId: "first", summary: "旧方案", writtenChapterImpacts: [], appliedOperationIds: ["op"],
            operations: [{ id: "op", targetType: "book_contract", label: "阅读承诺", field: "readingPromise",
              before: "旧承诺", after: "新承诺", reason: "完善" }] }} />
      </div>
      <button type="button" data-testid="toggle-escape-guard" onClick={() => setSuppressed((v) => !v)}>
        toggle-escape-guard
      </button>
      <BatchStageSummaryDialog
        novelId=""
        writtenChapters={[{ id: "ch-1", order: 1, title: "三日结案令" }]}
        open={true}
        onClose={onCloseStageSummary}
        suppressEscapeClose={suppressed}
      />
      <BookEditAgentDrawer
        novelId=""
        open={open}
        prefillRequest={{ text: "改稿" + nonce, nonce }}
        onClose={onCloseBookEdit}
        suppressEscapeClose={suppressed}
      />
    </>
  );
}

export async function runUiRegressions() {
  const rootEl = document.getElementById("root");
  const root = createRoot(rootEl);
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { gcTime: Infinity },
    },
  });
  let stageSummaryCloseCount = 0;
  let bookEditCloseCount = 0;
  const chapter = {
    id: "ch-1",
    order: 1,
    title: "三日结案令",
    content: "林仲衡没回账房，直接拐进前堂东廊。\\n\\n周仓把铜镇尺往旁边一挪，慢吞吞开口。",
    wordCount: 38,
    status: "completed",
    hasContent: true,
    updatedAt: "2026-12-16T08:00:00.000Z",
    authorProvenance: "ai_generated",
    humanEditedAt: null,
    executionPlan: null,
    qualityDebt: null,
  };
  try {
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <FontSyncProbe />
            <div data-testid="header-tools-host">
              <DirectorHeaderTools
                novelId="n1"
                preview={false}
                previewOnly={false}
                returnOrigin={null}
                hasReviewParam={false}
                bookEditOpen={false}
                stageSummaryOpen={false}
                directorOpen={true}
                onToggleBookEdit={() => {}}
                onToggleStageSummary={() => {}}
                onOpenBookHistory={() => {}}
                onToggleDirector={() => {}}
              />
            </div>
            <ChapterReader
              novelId="n1"
              chapter={chapter}
              chapters={[chapter]}
              characters={[]}
              readingDisplay={{ fontSize: 17, font: "default", lineHeight: 1.95 }}
              onReadingDisplayChange={() => {}}
              onSelect={() => {}}
              onCharacter={() => {}}
              onEdit={() => {}}
            />
            <DrawerEscapeProbe
              onCloseStageSummary={() => { stageSummaryCloseCount += 1; }}
              onCloseBookEdit={() => { bookEditCloseCount += 1; }}
            />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });

    // 1. Same-tab live sync between two useReadingDisplayPreferences() instances
    const switchBtn = [...document.querySelectorAll("button")].find((btn) => btn.textContent?.trim() === "switch-kai");
    await act(async () => { switchBtn.click(); });
    const fontA = document.querySelector("[data-testid='font-a']")?.textContent;
    const fontB = document.querySelector("[data-testid='font-b']")?.textContent;

    // 2. Keyboard focus opens ActionTooltip; opening the "更多" menu disables & immediately hides it.
    //    Also verify the real DirectorHeaderTools root container (and every ancestor of [role='menu'])
    //    does NOT apply [&_a]:h-8 which caused multi-line menu links to overlap.
    const moreBtn = [...document.querySelectorAll("button")].find((btn) => btn.textContent?.trim() === "更多");
    await act(async () => { moreBtn.focus(); });
    const tooltipVisibleOnFocus = Boolean(document.querySelector("[role='tooltip']"));
    await act(async () => { moreBtn.click(); });
    const tooltipVisibleAfterMenuOpen = Boolean(document.querySelector("[role='tooltip']"));

    const menu = document.querySelector("[role='menu']");
    const menuLinks = menu ? [...menu.querySelectorAll("a[role='menuitem']")] : [];
    const headerToolsHost = document.querySelector("[data-testid='header-tools-host']");
    const headerToolsRoot = headerToolsHost?.firstElementChild ?? null;
    const menuAncestors = [];
    for (let el = menu?.parentElement ?? null; el && el !== rootEl; el = el.parentElement) {
      menuAncestors.push(el);
    }
    const headerToolsRootIsMenuAncestor = Boolean(headerToolsRoot && menuAncestors.includes(headerToolsRoot));
    const anyAncestorForcesAnchorHeight = menuAncestors.some((el) => (el.className ?? "").includes("[&_a]:h-8"));
    const anyMenuLinkHasFixedH8 = menuLinks.some((link) => /\\bh-8\\b/.test(link.className ?? ""));

    // 3. Both side drawers must ignore Escape when suppressEscapeClose is true (e.g. fullscreen editor open)
    await act(async () => {
      window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape" }));
    });
    const closeCountWhileSuppressed = stageSummaryCloseCount;
    const bookEditCloseWhileSuppressed = bookEditCloseCount;
    const toggleGuardBtn = document.querySelector("[data-testid='toggle-escape-guard']");
    await act(async () => { toggleGuardBtn.click(); });
    await act(async () => {
      window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape" }));
    });
    const closeCountAfterUnsuppressed = stageSummaryCloseCount;
    const bookEditCloseAfterUnsuppressed = bookEditCloseCount;

    const draft = () => document.querySelector("footer textarea")?.value;
    const plan = document.querySelector("[data-testid='plan']");
    const initialDraft = draft();
    const latestExpanded = !plan.textContent.includes("展开详情");
    const toggle = document.querySelector("[data-testid='toggle-edit']");
    await act(async () => toggle.click());
    await act(async () => toggle.click());
    const reopenedDraft = draft();
    await act(async () => document.querySelector("[data-testid='new-request']").click());
    const freshDraft = draft();
    const historyCollapsed = plan.textContent.includes("展开详情");
    if (historyCollapsed) await act(async () => plan.querySelector("button").click());
    const manuallyExpanded = plan.textContent.includes("收起详情");

    // 4. Reader selection must NOT pop up mid-drag; only after mouseup + 80ms delay
    const firstParagraph = document.querySelector("p[data-paragraph-index='0']");
    const textNode = firstParagraph.firstChild;
    const range = document.createRange();
    range.setStart(textNode, 0);
    range.setEnd(textNode, 8);
    range.getBoundingClientRect = () => ({ top: 100, bottom: 120, left: 20, right: 180, width: 160, height: 20 });
    const liveSelection = {
      rangeCount: 1,
      isCollapsed: false,
      anchorNode: textNode,
      focusNode: textNode,
      getRangeAt: () => range,
      removeAllRanges: () => {},
    };
    window.getSelection = () => liveSelection;

    await act(async () => {
      firstParagraph.dispatchEvent(new window.MouseEvent("mousedown", { bubbles: true }));
      document.dispatchEvent(new window.Event("selectionchange"));
    });
    const shownDuringDrag = Boolean(document.querySelector("section[aria-label='选段标注与 AI 改写']"));

    await act(async () => {
      window.dispatchEvent(new window.MouseEvent("mouseup", { bubbles: true }));
    });
    const shownImmediatelyAfterMouseUp = Boolean(document.querySelector("section[aria-label='选段标注与 AI 改写']"));

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 120));
    });
    const panel = document.querySelector("section[aria-label='选段标注与 AI 改写']");
    const shownAfterDelay = Boolean(panel);
    const panelRepeatsQuote = Boolean(panel?.textContent?.includes("“林仲衡没回账房”"));

    return {
      fontA,
      fontB,
      tooltipVisibleOnFocus,
      tooltipVisibleAfterMenuOpen,
      menuLinkCount: menuLinks.length,
      headerToolsRootIsMenuAncestor,
      anyAncestorForcesAnchorHeight,
      anyMenuLinkHasFixedH8,
      closeCountWhileSuppressed,
      closeCountAfterUnsuppressed,
      bookEditCloseWhileSuppressed,
      bookEditCloseAfterUnsuppressed,
      initialDraft, reopenedDraft, freshDraft, latestExpanded, historyCollapsed, manuallyExpanded,
      shownDuringDrag,
      shownImmediatelyAfterMouseUp,
      shownAfterDelay,
      panelRepeatsQuote,
    };
  } finally {
    await act(async () => root.unmount());
    queryClient.clear();
  }
}
      `,
    },
    bundle: true,
    platform: "node",
    format: "esm",
    packages: "external",
    alias: { "@": path.join(clientDir, "src") },
    define: { "import.meta.env": "{}" },
    outfile: bundlePath,
    plugins: [nodeStyles],
  });

  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost/" });
  Object.defineProperty(dom.window.navigator, "language", { configurable: true, value: "zh-CN" });
  Object.defineProperty(dom.window.navigator, "languages", { configurable: true, value: ["zh-CN"] });
  const restore = [];
  for (const name of ["window", "document", "navigator", "HTMLElement", "HTMLInputElement", "Element", "Node", "Event", "MouseEvent", "KeyboardEvent", "FocusEvent", "localStorage", "sessionStorage"]) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
    restore.push(() => (descriptor ? Object.defineProperty(globalThis, name, descriptor) : delete globalThis[name]));
    Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
  }
  const actEnvDescriptor = Object.getOwnPropertyDescriptor(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  restore.push(() => (
    actEnvDescriptor ? Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", actEnvDescriptor) : delete globalThis.IS_REACT_ACT_ENVIRONMENT
  ));
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { configurable: true, value: true });

  try {
    const { runUiRegressions } = await import(pathToFileURL(bundlePath).href);
    const result = await runUiRegressions();
    assert.equal(result.fontA, "kai");
    assert.equal(result.fontB, "kai");
    assert.equal(result.tooltipVisibleOnFocus, true);
    assert.equal(result.tooltipVisibleAfterMenuOpen, false);
    assert.equal(result.menuLinkCount, 2);
    assert.equal(result.headerToolsRootIsMenuAncestor, true);
    assert.equal(result.anyAncestorForcesAnchorHeight, false);
    assert.equal(result.anyMenuLinkHasFixedH8, false);
    assert.equal(result.closeCountWhileSuppressed, 0);
    assert.equal(result.closeCountAfterUnsuppressed, 1);
    assert.equal(result.bookEditCloseWhileSuppressed, 0);
    assert.equal(result.bookEditCloseAfterUnsuppressed, 1);
    assert.deepEqual([result.initialDraft, result.reopenedDraft, result.freshDraft], ["改稿1", "", "改稿2"]);
    assert.deepEqual([result.latestExpanded, result.historyCollapsed, result.manuallyExpanded], [true, true, true]);
    assert.equal(result.shownDuringDrag, false);
    assert.equal(result.shownImmediatelyAfterMouseUp, false);
    assert.equal(result.shownAfterDelay, true);
    assert.equal(result.panelRepeatsQuote, false);

    // Ensure DirectorNovelPage suppresses Escape on both drawers for every overlay modal (order-independent)
    const directorPageSrc = fs.readFileSync(
      path.join(clientDir, "src/pages/directorNext/DirectorNovelPage.tsx"),
      "utf8",
    );
    const bookEditBlock = directorPageSrc.match(/<BookEditAgentDrawer[\s\S]*?\/>/)?.[0] ?? "";
    const bookEditSuppressExpr = bookEditBlock.match(/suppressEscapeClose=\{([^}]+)\}/)?.[1] ?? "";
    for (const token of ["editingChapterId", "bookHistoryOpen", 'params.get("delivery") === "review"']) {
      assert.ok(bookEditSuppressExpr.includes(token), `BookEditAgentDrawer suppressEscapeClose missing ${token}`);
    }
    const stageSummaryBlock = directorPageSrc.match(/<BatchStageSummaryDialog[\s\S]*?\/>/)?.[0] ?? "";
    const stageSummarySuppressExpr = stageSummaryBlock.match(/suppressEscapeClose=\{([^}]+)\}/)?.[1] ?? "";
    for (const token of ["bookEditOpen", "editingChapterId", "bookHistoryOpen", 'params.get("delivery") === "review"']) {
      assert.ok(stageSummarySuppressExpr.includes(token), `BatchStageSummaryDialog suppressEscapeClose missing ${token}`);
    }
  } finally {
    for (const reset of restore.reverse()) reset();
    dom.window.close();
    if (fs.existsSync(bundlePath)) fs.unlinkSync(bundlePath);
  }
});

test("ChapterTextEditor debounces pointer drag and keyboard selection commits before showing the quick toolbar", async () => {
  const clientDir = fileURLToPath(new URL("../", import.meta.url));
  const bundlePath = path.join(clientDir, "tests", `.v2-chapter-text-editor-debounce-${process.pid}.mjs`);
  const { JSDOM } = createRequire(new URL("../../site/package.json", import.meta.url))("jsdom");
  const { build } = createRequire(import.meta.resolve("vite"))("esbuild");

  await build({
    stdin: {
      resolveDir: clientDir,
      loader: "tsx",
      contents: `
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import ChapterTextEditor from "./src/pages/novels/components/chapterEditor/ChapterTextEditor";

export async function runEditorSelectionDebounce() {
  const rootEl = document.getElementById("root");
  const root = createRoot(rootEl);
  const selectionCommits: Array<{ from: number; to: number; text: string } | null> = [];
  try {
    await act(async () => {
      root.render(
        <ChapterTextEditor
          value={"林仲衡没回账房，直接拐进前堂东廊。\\n\\n周仓把铜镇尺往旁边一挪，慢吞吞开口。"}
          onChange={() => {}}
          onSelectionChange={(sel) => { selectionCommits.push(sel); }}
          onCursorChange={() => {}}
          onQuickOperation={() => {}}
        />,
      );
    });

    const plateContent = document.querySelector("[data-testid='plate-content']") as HTMLElement;
    const firstParagraph = plateContent.querySelector("p[data-slate-node='element']") as HTMLElement;
    const textNode = firstParagraph.firstChild as Text;
    await act(async () => { plateContent.focus(); });

    const range = document.createRange();
    range.setStart(textNode, 0);
    range.setEnd(textNode, 7);
    range.getBoundingClientRect = () => ({ top: 140, bottom: 162, left: 40, right: 200, width: 160, height: 22 } as DOMRect);
    const liveSelection = {
      rangeCount: 1,
      isCollapsed: false,
      anchorNode: textNode,
      focusNode: textNode,
      getRangeAt: () => range,
      removeAllRanges: () => {},
    };
    window.getSelection = () => liveSelection as unknown as Selection;
    (globalThis as Record<string, unknown>).__testPlateEditor.selection = {
      anchor: { path: [0, 0], offset: 0 },
      focus: { path: [0, 0], offset: 7 },
    };

    // 1. Mid-drag pointer selection must NOT commit or show the floating toolbar
    await act(async () => {
      plateContent.dispatchEvent(new window.MouseEvent("mousedown", { bubbles: true }));
      (globalThis as Record<string, () => void>).__firePlateSelectionChange?.();
    });
    const commitsDuringDrag = selectionCommits.length;
    const toolbarDuringDrag = Boolean(document.querySelector("[role='toolbar']"));

    // 2. Immediately after mouseup (before 80ms delay) it must still wait
    await act(async () => {
      window.dispatchEvent(new window.MouseEvent("mouseup", { bubbles: true }));
    });
    const commitsImmediatelyAfterMouseUp = selectionCommits.length;
    const toolbarImmediatelyAfterMouseUp = Boolean(document.querySelector("[role='toolbar']"));

    // 3. After >80ms pointer delay, selection commits once and toolbar appears
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 120));
    });
    const commitsAfterPointerDelay = selectionCommits.length;
    const committedPointerText = selectionCommits.at(-1)?.text ?? null;
    const toolbarAfterPointerDelay = Boolean(document.querySelector("[role='toolbar']"));

    // 4. Keyboard selection debounces for 180ms before committing
    selectionCommits.length = 0;
    (globalThis as Record<string, unknown>).__testPlateEditor.selection = {
      anchor: { path: [0, 0], offset: 0 },
      focus: { path: [0, 0], offset: 4 },
    };
    await act(async () => {
      plateContent.dispatchEvent(new window.KeyboardEvent("keyup", { bubbles: true, key: "ArrowRight", shiftKey: true }));
    });
    const commitsImmediatelyAfterKeyUp = selectionCommits.length;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 220));
    });
    const commitsAfterKeyboardDelay = selectionCommits.length;
    const committedKeyboardText = selectionCommits.at(-1)?.text ?? null;

    return {
      commitsDuringDrag,
      toolbarDuringDrag,
      commitsImmediatelyAfterMouseUp,
      toolbarImmediatelyAfterMouseUp,
      commitsAfterPointerDelay,
      committedPointerText,
      toolbarAfterPointerDelay,
      commitsImmediatelyAfterKeyUp,
      commitsAfterKeyboardDelay,
      committedKeyboardText,
    };
  } finally {
    await act(async () => root.unmount());
    delete (globalThis as Record<string, unknown>).__testPlateEditor;
    delete (globalThis as Record<string, unknown>).__firePlateSelectionChange;
  }
}
      `,
    },
    bundle: true,
    platform: "node",
    format: "esm",
    packages: "external",
    alias: { "@": path.join(clientDir, "src") },
    define: { "import.meta.env": "{}" },
    outfile: bundlePath,
    plugins: [
      nodeStyles,
      {
        name: "platejs-react-test-seam",
        setup(pluginBuild) {
          pluginBuild.onResolve({ filter: /^platejs\/react$/ }, () => ({
            path: "platejs/react",
            namespace: "platejs-react-seam",
          }));
          pluginBuild.onLoad({ filter: /.*/, namespace: "platejs-react-seam" }, () => ({
            loader: "tsx",
            resolveDir: clientDir,
            contents: `
import React, { createContext, useContext, useRef } from "react";
export const ParagraphPlugin = {};
const PlateCtx = createContext<{ editor: any }>({ editor: null });
export function usePlateEditor(opts: any) {
  const ref = useRef<any>(null);
  if (!ref.current) {
    ref.current = {
      children: opts.value,
      selection: null,
      tf: {
        setValue(next: any) { this.children = next; },
        select() {},
        focus() {},
      },
    };
  }
  (globalThis as any).__testPlateEditor = ref.current;
  return ref.current;
}
export function Plate({ editor, onSelectionChange, children }: any) {
  (globalThis as any).__firePlateSelectionChange = onSelectionChange;
  return <PlateCtx.Provider value={{ editor }}>{children}</PlateCtx.Provider>;
}
export function PlateContent(props: any) {
  const { editor } = useContext(PlateCtx);
  return (
    <div contentEditable={true} suppressContentEditableWarning tabIndex={0} data-testid="plate-content" {...props}>
      {(editor?.children ?? []).map((node: any, idx: number) => (
        <p key={idx} data-slate-node="element">
          {(node.children ?? []).map((leaf: any) => leaf.text).join("")}
        </p>
      ))}
    </div>
  );
}
            `,
          }));
        },
      },
    ],
  });

  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost/" });
  Object.defineProperty(dom.window.navigator, "language", { configurable: true, value: "zh-CN" });
  Object.defineProperty(dom.window.navigator, "languages", { configurable: true, value: ["zh-CN"] });
  dom.window.HTMLElement.prototype.scrollIntoView = () => {};
  const restore = [];
  for (const name of ["window", "document", "navigator", "HTMLElement", "HTMLInputElement", "Element", "Node", "NodeFilter", "Event", "MouseEvent", "KeyboardEvent", "getComputedStyle", "localStorage", "sessionStorage"]) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
    restore.push(() => (descriptor ? Object.defineProperty(globalThis, name, descriptor) : delete globalThis[name]));
    Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
  }
  for (const [name, value] of Object.entries({
    IS_REACT_ACT_ENVIRONMENT: true,
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
  })) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
    restore.push(() => (descriptor ? Object.defineProperty(globalThis, name, descriptor) : delete globalThis[name]));
    Object.defineProperty(globalThis, name, { configurable: true, value });
  }

  try {
    const { runEditorSelectionDebounce } = await import(pathToFileURL(bundlePath).href);
    const result = await runEditorSelectionDebounce();
    assert.equal(result.commitsDuringDrag, 0);
    assert.equal(result.toolbarDuringDrag, false);
    assert.equal(result.commitsImmediatelyAfterMouseUp, 0);
    assert.equal(result.toolbarImmediatelyAfterMouseUp, false);
    assert.equal(result.commitsAfterPointerDelay, 1);
    assert.equal(result.committedPointerText, "林仲衡没回账房");
    assert.equal(result.toolbarAfterPointerDelay, true);
    assert.equal(result.commitsImmediatelyAfterKeyUp, 0);
    assert.equal(result.commitsAfterKeyboardDelay, 1);
    assert.equal(result.committedKeyboardText, "林仲衡没");
  } finally {
    for (const reset of restore.reverse()) reset();
    dom.window.close();
    if (fs.existsSync(bundlePath)) fs.unlinkSync(bundlePath);
  }
});

test("ChapterTextEditor scrolls once on focused-review locate and never pulls cursor back after manual focus or click", async () => {
  const clientDir = fileURLToPath(new URL("../", import.meta.url));
  const bundlePath = path.join(clientDir, "tests", `.v2-chapter-text-editor-focus-stay-${process.pid}.mjs`);
  const { JSDOM } = createRequire(new URL("../../site/package.json", import.meta.url))("jsdom");
  const { build } = createRequire(import.meta.resolve("vite"))("esbuild");

  await build({
    stdin: {
      resolveDir: clientDir,
      loader: "tsx",
      contents: `
import React, { act, useState } from "react";
import { createRoot } from "react-dom/client";
import ChapterTextEditor from "./src/pages/novels/components/chapterEditor/ChapterTextEditor";
import {
  advanceFocusedReviewFocus,
  EMPTY_FOCUSED_REVIEW_FOCUS,
  locateFocusedReviewIssues,
  resolveChapterEditorFocus,
  resolveFocusedReviewRange,
} from "./src/pages/novels/components/chapterEditor/assistant/focusedReviewEvidence";

const CONTENT = "顾沉推开门，雨声压过了街道。\\n\\n中段过渡描写。\\n\\n林晚收起铜钥，低声道：‘我会回来的。’";

export async function runFocusedReviewScrollStay(scrollLog: Array<{ text: string; behavior?: string }>) {
  const rootEl = document.getElementById("root");
  const root = createRoot(rootEl);
  const locations = locateFocusedReviewIssues(CONTENT, [{
    severity: "medium",
    category: "pacing",
    evidence: "证据",
    evidenceQuote: "林晚收起铜钥，低声道：‘我会回来的。’",
    fixSuggestion: "建议",
  }]);

  let controls: {
    locate: () => void;
  } | null = null;

  function Harness() {
    const [selection, setSelection] = useState<{ from: number; to: number; text: string } | null>(null);
    const [cursorOffset, setCursorOffset] = useState<number | null>(null);
    const [focusState, setFocusState] = useState(EMPTY_FOCUSED_REVIEW_FOCUS);
    const [focusRequestKey, setFocusRequestKey] = useState(0);

    controls = {
      locate: () => {
        const next = advanceFocusedReviewFocus(focusState, locations, 0);
        if (!next) return;
        setSelection(null);
        setCursorOffset(null);
        setFocusState(next);
        setFocusRequestKey((value) => value + 1);
      },
    };

    const focusedReviewRange = resolveFocusedReviewRange({
      stale: false,
      locations,
      focus: focusState,
      hasManualCursorOrSelection: Boolean(selection) || cursorOffset !== null,
      hasDiagnosticFocus: false,
    });
    const editorFocus = resolveChapterEditorFocus({
      isIdle: true,
      selection,
      cursorOffset,
      diagnosticRange: null,
      focusedReviewRange,
    });

    return (
      <ChapterTextEditor
        value={CONTENT}
        onChange={() => {}}
        onSelectionChange={(next) => {
          setSelection(next);
          if (next) {
            setCursorOffset(null);
            setFocusState(EMPTY_FOCUSED_REVIEW_FOCUS);
            setFocusRequestKey(0);
          }
        }}
        onCursorChange={(offset) => {
          setCursorOffset(offset);
          if (offset !== null) {
            (globalThis as Record<string, ((value: number) => void) | undefined>).__onTestCursorChange?.(offset);
            setSelection(null);
            setFocusState(EMPTY_FOCUSED_REVIEW_FOCUS);
            setFocusRequestKey(0);
          }
        }}
        onQuickOperation={() => {}}
        focusRequestKey={focusRequestKey}
        focusSource={editorFocus.focusSource}
        focusRange={editorFocus.focusRange}
      />
    );
  }

  try {
    await act(async () => {
      root.render(<Harness />);
    });

    // 1. Clicking locate scrolls once to paragraph 2
    await act(async () => {
      controls?.locate();
    });
    const scrollsAfterLocate = scrollLog.length;
    const firstScrollTarget = scrollLog[0]?.text ?? null;

    // 2. Focusing the editor surface before cursor change must NOT scroll back
    const plateContent = document.querySelector("[data-testid='plate-content']") as HTMLElement;
    await act(async () => {
      plateContent.focus();
    });
    const scrollsAfterSurfaceFocus = scrollLog.length;

    // 3. Clicking into paragraph 0 fires real Plate collapsed selection -> ChapterTextEditor onCursorChange
    const cursorOffsets: number[] = [];
    (globalThis as Record<string, unknown>).__onTestCursorChange = (offset: number) => cursorOffsets.push(offset);
    (globalThis as Record<string, unknown>).__testFocusStayEditor.selection = {
      anchor: { path: [0, 0], offset: 3 },
      focus: { path: [0, 0], offset: 3 },
    };
    await act(async () => {
      (globalThis as Record<string, () => void>).__fireFocusStaySelectionChange?.();
    });
    const scrollsAfterManualClick = scrollLog.length;
    const observedCursorOffset = cursorOffsets.at(-1) ?? null;

    // 4. Clicking locate again jumps back cleanly once
    await act(async () => {
      controls?.locate();
    });
    const scrollsAfterSecondLocate = scrollLog.length;

    return {
      scrollsAfterLocate,
      firstScrollTarget,
      scrollsAfterSurfaceFocus,
      scrollsAfterManualClick,
      observedCursorOffset,
      scrollsAfterSecondLocate,
    };
  } finally {
    await act(async () => { root.unmount(); });
  }
}
      `,
    },
    bundle: true,
    platform: "node",
    format: "esm",
    packages: "external",
    alias: { "@": path.join(clientDir, "src") },
    define: { "import.meta.env": "{}" },
    outfile: bundlePath,
    plugins: [
      {
        name: "stub-platejs-focus-stay",
        setup(b) {
          b.onResolve({ filter: /^platejs(\/.*)?$/ }, () => ({ path: "platejs-stub", namespace: "platejs-stub" }));
          b.onLoad({ filter: /.*/, namespace: "platejs-stub" }, () => ({
            loader: "tsx",
            resolveDir: clientDir,
            contents: `
import React, { createContext, useContext, useRef } from "react";
export const ParagraphPlugin = {};
const PlateCtx = createContext<any>(null);
export function usePlateEditor(opts: any) {
  const ref = useRef<any>(null);
  if (!ref.current) {
    ref.current = {
      children: opts?.value ?? [],
      selection: null,
      tf: { setValue(v: any) { ref.current.children = v; } },
      api: { nodes() { return []; } },
    };
  }
  (globalThis as Record<string, unknown>).__testFocusStayEditor = ref.current;
  return ref.current;
}
export function Plate({ editor, onSelectionChange, children }: any) {
  (globalThis as Record<string, unknown>).__fireFocusStaySelectionChange = () => onSelectionChange?.({ editor, value: editor.children });
  return <PlateCtx.Provider value={{ editor }}>{children}</PlateCtx.Provider>;
}
export function PlateContent(props: any) {
  const { editor } = useContext(PlateCtx);
  return (
    <div contentEditable={true} suppressContentEditableWarning tabIndex={0} data-testid="plate-content" {...props}>
      {(editor?.children ?? []).map((node: any, idx: number) => (
        <p key={idx} data-slate-node="element">
          {(node.children ?? []).map((leaf: any) => leaf.text).join("")}
        </p>
      ))}
    </div>
  );
}
            `,
          }));
        },
      },
    ],
  });

  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost/" });
  Object.defineProperty(dom.window.navigator, "language", { configurable: true, value: "zh-CN" });
  Object.defineProperty(dom.window.navigator, "languages", { configurable: true, value: ["zh-CN"] });
  const scrollLog = [];
  dom.window.HTMLElement.prototype.scrollIntoView = function (options) {
    scrollLog.push({ text: this.textContent ?? "", behavior: options?.behavior });
  };
  const restore = [];
  for (const name of ["window", "document", "navigator", "HTMLElement", "HTMLInputElement", "Element", "Node", "NodeFilter", "Event", "MouseEvent", "KeyboardEvent", "getComputedStyle", "localStorage", "sessionStorage"]) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
    restore.push(() => (descriptor ? Object.defineProperty(globalThis, name, descriptor) : delete globalThis[name]));
    Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
  }
  for (const [name, value] of Object.entries({
    IS_REACT_ACT_ENVIRONMENT: true,
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
  })) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
    restore.push(() => (descriptor ? Object.defineProperty(globalThis, name, descriptor) : delete globalThis[name]));
    Object.defineProperty(globalThis, name, { configurable: true, value });
  }

  try {
    const { runFocusedReviewScrollStay } = await import(pathToFileURL(bundlePath).href);
    const result = await runFocusedReviewScrollStay(scrollLog);
    assert.equal(result.scrollsAfterLocate, 1);
    assert.equal(result.firstScrollTarget, "林晚收起铜钥，低声道：‘我会回来的。’");
    assert.equal(result.scrollsAfterSurfaceFocus, 1);
    assert.equal(result.scrollsAfterManualClick, 1);
    assert.equal(result.observedCursorOffset, 3);
    assert.equal(result.scrollsAfterSecondLocate, 2);
  } finally {
    for (const reset of restore.reverse()) reset();
    dom.window.close();
    if (fs.existsSync(bundlePath)) fs.unlinkSync(bundlePath);
  }
});
