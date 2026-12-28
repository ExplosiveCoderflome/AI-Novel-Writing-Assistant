import assert from "node:assert/strict";
import test from "node:test";
import { mountEnvironment } from "./support/strictComponentHarness.js";

async function flushUi(act, rounds = 4) {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

test("ResizableWorkspace preserves left subtree identity when right pane collapses and reopens", async (t) => {
  const { require, document, components } = await mountEnvironment(t, "http://localhost/", [
    "export { ResizableWorkspace } from './components/layout/resizableWorkspace';",
  ], { visual: true });

  const { act, createElement, useEffect, useState } = require("react");
  const { createRoot } = require("react-dom/client");

  let leftMountCount = 0;
  let leftUnmountCount = 0;

  function LeftProbe() {
    useEffect(() => {
      leftMountCount += 1;
      return () => {
        leftUnmountCount += 1;
      };
    }, []);
    return createElement("div", { "data-testid": "left-probe" }, "Book Directory & Prose");
  }

  let setRightOpenExternal = null;
  function Harness() {
    const [rightOpen, setRightOpen] = useState(true);
    setRightOpenExternal = setRightOpen;
    return createElement(components.ResizableWorkspace, {
      id: "director-stability-test",
      label: "Resize",
      defaultLeft: 78,
      minLeft: 580,
      minRight: 280,
      breakpoint: 920,
      left: createElement(LeftProbe),
      right: rightOpen ? createElement("aside", { "data-testid": "director-pane" }, "Director") : null,
    });
  }

  const host = document.createElement("div");
  Object.defineProperty(host, "clientWidth", { configurable: true, value: 1400 });
  document.body.appendChild(host);
  const root = createRoot(host);

  await act(async () => {
    root.render(createElement(Harness));
  });
  await flushUi(act, 2);

  assert.equal(leftMountCount, 1);
  assert.equal(leftUnmountCount, 0);
  assert.ok(document.querySelector("[data-testid='director-pane']"));

  await act(async () => {
    setRightOpenExternal(false);
  });
  await flushUi(act, 2);

  assert.equal(leftMountCount, 1, "collapsing right pane must NOT remount left workspace");
  assert.equal(leftUnmountCount, 0, "collapsing right pane must NOT unmount left workspace");
  assert.equal(document.querySelector("[data-testid='director-pane']"), null);

  await act(async () => {
    setRightOpenExternal(true);
  });
  await flushUi(act, 2);

  assert.equal(leftMountCount, 1, "reopening right pane must NOT remount left workspace");
  assert.equal(leftUnmountCount, 0, "reopening right pane must NOT unmount left workspace");
  assert.ok(document.querySelector("[data-testid='director-pane']"));

  await act(async () => root.unmount());
});

test("readerNoteFormatting prefers structured observations and falls back to legacy prefixes", async (t) => {
  const { require, document, components } = await mountEnvironment(t, "http://localhost/", [
    "export { parseReaderSpeculationItem, resolveChapterReaderAttentionNotes, formatScannableQuote } from './pages/directorNext/workspace/studio/readerNoteFormatting';",
test("readerNoteFormatting strips prefixes cleanly and ChapterInspectorRail anchors quotes in-place", async (t) => {
  const { require, document, components } = await mountEnvironment(t, "http://localhost/", [
    "export { parseReaderSpeculationItem, formatScannableQuote } from './pages/directorNext/workspace/studio/readerNoteFormatting';",
    "export { ChapterInspectorRail } from './pages/directorNext/workspace/ChapterInspectorRail';",
    "export { apiClient } from './api/client';",
    "export { setLocale } from './i18n';",
  ], { visual: true });

  assert.deepEqual(components.parseReaderSpeculationItem("猜测：何雨柱前世很落魄"), {
    kind: "speculation",
    text: "何雨柱前世很落魄",
  });
  assert.deepEqual(components.parseReaderSpeculationItem("信息不足：尚未交代前世全貌"), {
    kind: "gap",
    text: "尚未交代前世全貌",
  });
  assert.deepEqual(components.parseReaderSpeculationItem("可能误解：以为娄晓娥已经结婚"), {
    kind: "misreading",
    text: "以为娄晓娥已经结婚",
  });
  assert.deepEqual(
    components.resolveChapterReaderAttentionNotes({
      observations: [
        { kind: "speculated", statement: "主角可能隐瞒了身份" },
        { kind: "insufficient_evidence", statement: "重生契机尚未交代" },
        { kind: "observed", statement: "何雨柱拒绝借粮" },
      ],
      speculationsAndMisunderstandings: ["主角可能隐瞒了身份。", "可能误解：以为娄晓娥已经结婚"],
    }),
    [
      { kind: "speculation", text: "主角可能隐瞒了身份" },
      { kind: "gap", text: "重生契机尚未交代" },
      { kind: "misreading", text: "以为娄晓娥已经结婚" },
    ],
    "structured observations must merge with free-text notes without dropping misreadings or duplicating",
  );
  assert.deepEqual(
    components.resolveChapterReaderAttentionNotes({
      observations: [],
      speculationsAndMisunderstandings: ["猜测：历史缓存仍靠前缀兼容"],
    }),
    [{ kind: "speculation", text: "历史缓存仍靠前缀兼容" }],
  );

  const { act, createElement } = require("react");
  const { createRoot } = require("react-dom/client");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  await components.setLocale("zh-CN");

  const origAdapter = components.apiClient.defaults.adapter;
  t.after(() => {
    components.apiClient.defaults.adapter = origAdapter;
  });

  components.apiClient.defaults.adapter = async (config) => {
    const url = String(config.url ?? "");
    const ok = (data) => ({ data: { success: true, data }, status: 200, statusText: "OK", headers: {}, config });
    if (url.includes("/v1/reader/memories")) {
      return ok({
        novelId: "novel-1",
        persona: "target_reader",
        disclaimer: "仅供参考",
        memories: [{
          novelId: "novel-1",
          chapterId: "ch-1",
          chapterOrder: 1,
          chapterTitle: "睁眼撞上借粮",
          persona: "target_reader",
          understoodEvents: ["何雨柱醒来回到年轻时", "拒绝秦淮茹借粮"],
          openQuestions: ["何雨柱怎么重生的？"],
          speculationsAndMisunderstandings: ["猜测：何雨柱前世很落魄", "信息不足：尚未交代具体契机"],
          emotionalShift: "从压抑转向爽快",
          continueReadingInterest: 82,
          continueReadingReason: "重生反击爽感立住",
          fatigueLevel: 2,
          verifiedQuotes: [{
            chapterId: "ch-1",
            chapterOrder: 1,
            exactQuote: "柱子这话，在理。",
            verified: true,
            occurrences: [{ from: 10, to: 18 }, { from: 80, to: 88 }],
          }],
          rejectedUnverifiedQuotes: [],
          sourceContentHash: "hash-1",
          stale: false,
          createdAt: "2026-12-28T00:00:00Z",
        }],
        staleChapterOrders: [],
      });
    }
    if (url.includes("/v1/second-draft/session")) {
      return ok({ pendingSession: null, undoableReceipts: [] });
    }
    throw new Error(`Unexpected request: ${url}`);
  };

  const locatedCalls = [];
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false, gcTime: 0 } },
  });
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);

  await act(async () => {
    root.render(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(components.ChapterInspectorRail, {
          novelId: "novel-1",
          chapter: {
            id: "ch-1",
            order: 1,
            title: "睁眼撞上借粮",
            content: "正文内容。柱子这话，在理。",
            wordCount: 12,
            status: "completed",
            updatedAt: "2026-12-28T00:00:00Z",
            qualityDebt: null,
          },
          activeTab: "reader",
          onTabChange: () => {},
          returnToStudioTab: "reader",
          onReturnToStudio: () => {},
          onClose: () => {},
          onLocateQuoteInChapter: (quote, occ) => locatedCalls.push({ quote, occ }),
        }),
      ),
    );
  });
  await flushUi(act, 4);

  const text = document.body.textContent ?? "";
  assert.match(text, /返回全书试读总览/);
  assert.match(text, /82/);
  assert.match(text, /何雨柱前世很落魄/);
  assert.doesNotMatch(text, /猜测：何雨柱前世很落魄/, "prefix should be extracted into a semantic badge");
  const details = document.querySelector("details");
  assert.ok(details, "understood events should render in a collapsible disclosure");
  assert.equal(details.open, false, "understood events must be collapsed by default");

  const quoteBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("柱子这话，在理。"));
  assert.ok(quoteBtn, "quote locate button should be rendered");
  await act(async () => { quoteBtn.click(); });
  await act(async () => { quoteBtn.click(); });
  assert.deepEqual(locatedCalls, [
    { quote: "柱子这话，在理。", occ: 0 },
    { quote: "柱子这话，在理。", occ: 1 },
  ]);

  await act(async () => root.unmount());
  queryClient.clear();
});

test("studioLocalCache persists reader runs per persona, merges single-chapter reads, and restores without API calls", async (t) => {
  const { require, document, components } = await mountEnvironment(t, "http://localhost/", [
    "export { ReaderCurveSection } from './pages/directorNext/workspace/studio/ReaderCurveSection';",
    "export { loadReaderStudioCache, saveReaderStudioRunCache, mergeSingleChapterRunIntoReaderCache, clearReaderStudioCache, loadStudioViewState, saveStudioViewState } from './pages/directorNext/workspace/studio/studioLocalCache';",
    "export { apiClient } from './api/client';",
    "export { setLocale } from './i18n';",
  ], { visual: true });

  const { act, createElement } = require("react");
  const { createRoot } = require("react-dom/client");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  await components.setLocale("zh-CN");

  const makeRun = (interest, chapterOrder = 1, chapterId = "ch-1", title = "睁眼撞上借粮") => ({
    novelId: "novel-cache-1",
    persona: "target_reader",
    mode: "cumulative_chapter_read",
    disclaimer: "仅供参考",
    strictZeroPlanningInput: true,
    blockedSpoilerCategories: [],
    chapterMemories: [{
      novelId: "novel-cache-1",
      chapterId,
      chapterOrder,
      chapterTitle: title,
      persona: "target_reader",
      understoodEvents: ["事件一"],
      openQuestions: ["疑问一"],
      speculationsAndMisunderstandings: ["猜测：主角留了后手"],
      emotionalShift: "从压抑转向爽快",
      continueReadingInterest: interest,
      continueReadingReason: "节奏稳",
      fatigueLevel: 2,
      verifiedQuotes: [],
      rejectedUnverifiedQuotes: [],
      sourceContentHash: `hash-${chapterOrder}-${interest}`,
      stale: false,
      createdAt: "2026-12-28T07:00:00Z",
    }],
    readingCurve: [{
      chapterOrder,
      chapterId,
      chapterTitle: title,
      interestScore: interest,
      fatigueLevel: 2,
      stale: false,
    }],
    dropZones: [],
    staleChapterOrders: [],
    standaloneMode: false,
  });

  // 1. Save studio view state & reader run
  components.saveStudioViewState({ novelId: "novel-cache-1", activeTab: "second_draft", asOfChapter: 3 });
  assert.deepEqual(components.loadStudioViewState("novel-cache-1"), {
    schemaVersion: 1,
    novelId: "novel-cache-1",
    activeTab: "second_draft",
    asOfChapter: 3,
    updatedAt: components.loadStudioViewState("novel-cache-1").updatedAt,
  });

  components.saveReaderStudioRunCache({
    novelId: "novel-cache-1",
    persona: "target_reader",
    entry: {
      result: {
        ...makeRun(15, 1, "ch-1", "睁眼撞上借粮"),
        dropZones: [{
          startChapterOrder: 1,
          endChapterOrder: 2,
          severity: "high",
          averageInterest: 15,
          rootCauses: ["旧疲劳原因"],
          suggestedBookEditBrief: "调整节奏",
          verifiedQuotes: [],
        }],
      },
      baseline: null,
      fromOrder: 1,
      toOrder: 2,
      standalone: false,
      selectedMemoryChapterId: "ch-1",
      savedAt: "2026-12-28T07:10:00Z",
    },
  });

  // 2a. Standalone single-chapter read MUST NOT overwrite or mix into a cumulative multi-chapter cache
  const skipped = components.mergeSingleChapterRunIntoReaderCache(
    "novel-cache-1",
    "target_reader",
    { ...makeRun(95, 2, "ch-2", "当众顶回借粮话"), standaloneMode: true },
  );
  assert.equal(skipped, "skipped_mode_mismatch");
  assert.equal(components.loadReaderStudioCache("novel-cache-1").byPersona.target_reader.result.chapterMemories.length, 1);

  // 2b. Same-mode single-chapter merge updates memories AND clears stale dropZones
  const mergedStatus = components.mergeSingleChapterRunIntoReaderCache(
    "novel-cache-1",
    "target_reader",
    makeRun(88, 2, "ch-2", "当众顶回借粮话"),
  );
  assert.equal(mergedStatus, "merged");
  const merged = components.loadReaderStudioCache("novel-cache-1");
  assert.equal(merged.byPersona.target_reader.result.chapterMemories.length, 2);
  assert.equal(merged.byPersona.target_reader.result.chapterMemories[1].continueReadingInterest, 88);
  assert.deepEqual(merged.byPersona.target_reader.result.dropZones, [], "stale dropZones must be cleared when a chapter score changes");

  // 3. Mounting ReaderCurveSection restores cached data immediately with ZERO API calls
  let apiCalls = 0;
  const origAdapter = components.apiClient.defaults.adapter;
  t.after(() => {
    components.apiClient.defaults.adapter = origAdapter;
  });
  components.apiClient.defaults.adapter = async () => {
    apiCalls += 1;
    throw new Error("Should not call API when restoring from local cache");
  };

  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false, gcTime: 0 } },
  });
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);

  await act(async () => {
    root.render(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(components.ReaderCurveSection, {
          novelId: "novel-cache-1",
          maxReadableChapterOrder: 5,
        }),
      ),
    );
  });
  await flushUi(act, 2);

  assert.equal(apiCalls, 0);
  const text = document.body.textContent ?? "";
  assert.match(text, /已恢复上次本地缓存的试读记录/);
  assert.match(text, /当众顶回借粮话/);
  assert.match(text, /88\/100/);

  // 4. Clearing cache removes the persona entry and clears the rendered run
  const clearBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("清除缓存"));
  assert.ok(clearBtn, "clear cache button should be visible");
  await act(async () => { clearBtn.click(); });
  await flushUi(act, 2);
  assert.equal(components.loadReaderStudioCache("novel-cache-1"), null);

  await act(async () => root.unmount());
  queryClient.clear();
});

test("ChapterInspectorRail stays read-only for second-draft proposals, supports cross-chapter locate, and hands off to deep edit", async (t) => {
  const { require, document, components } = await mountEnvironment(t, "http://localhost/", [
    "export { ChapterInspectorRail } from './pages/directorNext/workspace/ChapterInspectorRail';",
    "export { apiClient } from './api/client';",
    "export { setLocale } from './i18n';",
  ], { visual: true });

  const { act, createElement } = require("react");
  const { createRoot } = require("react-dom/client");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  await components.setLocale("zh-CN");

  const origAdapter = components.apiClient.defaults.adapter;
  t.after(() => {
    components.apiClient.defaults.adapter = origAdapter;
  });

  components.apiClient.defaults.adapter = async (config) => {
    const url = String(config.url ?? "");
    const ok = (data) => ({ data: { success: true, data }, status: 200, statusText: "OK", headers: {}, config });
    if (url.includes("/v1/second-draft/session")) {
      return ok({
        pendingSession: {
          sessionId: "sd-1",
          novelId: "novel-cross-1",
          excludedProposalIds: [],
          proposalStatuses: { "p-1": "pending", "p-2": "pending" },
          fromChapterOrder: 1,
          toChapterOrder: 2,
          selectedPasses: ["continuity", "language"],
          completedPasses: [],
          nextPassHint: null,
          updatedAt: "2026-12-28T07:50:00Z",
          plan: {
            planId: "plan-cross-1",
            novelId: "novel-cross-1",
            summary: "2 条建议",
            passesExecuted: ["continuity", "language"],
            skippedPasses: [],
            rejectedUnverifiedCount: 0,
            createdAt: "2026-12-28T07:50:00Z",
            proposals: [
              {
                proposalId: "p-1",
                pass: "language",
                priority: "p1",
                chapterId: "ch-1",
                chapterOrder: 1,
                chapterTitle: "第一章",
                sourceContentHash: "h1",
                isWholeChapterRewrite: false,
                targetQuote: "第一章原句",
                replacementText: "第一章新句",
                quoteVerified: true,
                quoteOccurrencesCount: 1,
                reason: "更利落",
                dependsOnChapterOrders: [],
                status: "pending",
              },
              {
                proposalId: "p-2",
                pass: "continuity",
                priority: "p0",
                chapterId: "ch-2",
                chapterOrder: 2,
                chapterTitle: "第二章",
                sourceContentHash: "h2",
                isWholeChapterRewrite: false,
                targetQuote: "第二章原句",
                replacementText: "第二章新句",
                quoteVerified: true,
                quoteOccurrencesCount: 1,
                reason: "补齐连续性",
                dependsOnChapterOrders: [1],
                status: "pending",
              },
            ],
          },
        },
        undoableReceipts: [],
      });
    }
    throw new Error(`Unexpected request: ${url}`);
  };

  const switches = [];
  const deepEdits = [];
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false, gcTime: 0 } },
  });
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);

  const ch1 = {
    id: "ch-1",
    order: 1,
    title: "第一章",
    content: "第一章原句在这里。",
    wordCount: 9,
    status: "completed",
    updatedAt: "2026-12-28T07:50:00Z",
    qualityDebt: null,
  };
  const ch2 = {
    id: "ch-2",
    order: 2,
    title: "第二章",
    content: "第二章原句在这里。",
    wordCount: 9,
    status: "completed",
    updatedAt: "2026-12-28T07:50:00Z",
    qualityDebt: null,
  };

  await act(async () => {
    root.render(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(components.ChapterInspectorRail, {
          novelId: "novel-cross-1",
          chapter: ch1,
          chapters: [ch1, ch2],
          activeTab: "second_draft",
          onTabChange: () => {},
          onClose: () => {},
          onSwitchChapter: (chapterId, quote, occ) => switches.push({ chapterId, quote, occ }),
          onOpenChapterDeepEdit: (chapterId, focus) => deepEdits.push({ chapterId, focus }),
        }),
      ),
    );
  });
  await flushUi(act, 4);

  // Must NOT render duplicate session mutation controls
  const allBtnTexts = [...document.querySelectorAll("button")].map((b) => b.textContent ?? "");
  assert.ok(!allBtnTexts.some((txt) => txt.includes("整章重写") || txt.includes("采纳所选修改")), "must not duplicate batch apply or whole-chapter rewrite");

  // Switch scope to all scanned chapters and jump to chapter 2 proposal
  const allBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("全部已扫（2）"));
  assert.ok(allBtn, "all-scanned scope button should be rendered");
  await act(async () => { allBtn.click(); });
  await flushUi(act, 2);

  const jumpCh2Btn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("切至第 2 章定位"));
  assert.ok(jumpCh2Btn, "cross-chapter locate button for chapter 2 should render");
  await act(async () => { jumpCh2Btn.click(); });
  assert.deepEqual(switches, [{ chapterId: "ch-2", quote: "第二章原句", occ: 0 }]);

  // Hand off proposal directly to Deep Revision editor with quote + reason
  const deepEditBtns = [...document.querySelectorAll("button")].filter((b) => b.textContent?.includes("带此建议进深入精修"));
  assert.equal(deepEditBtns.length, 2);
  await act(async () => { deepEditBtns[1].click(); });
  assert.equal(deepEdits.length, 1);
  assert.equal(deepEdits[0].chapterId, "ch-2");
  assert.equal(deepEdits[0].focus.quote, "第二章原句");
  assert.match(deepEdits[0].focus.detail, /补齐连续性/);
  assert.equal(deepEdits[0].focus.instruction, "补齐连续性。参考建议改法：第二章新句");

  await act(async () => { await components.setLocale("en"); });
  await flushUi(act, 2);
  const enDeepEditBtns = [...document.querySelectorAll("button")].filter((b) => b.textContent?.includes("Open in Deep Revision"));
  assert.equal(enDeepEditBtns.length, 2);
  await act(async () => { enDeepEditBtns[1].click(); });
  assert.equal(deepEdits.length, 2);
  assert.doesNotMatch(deepEdits[1].focus.instruction, /参考建议改法/);
  assert.equal(deepEdits[1].focus.instruction, "补齐连续性. Suggested direction: 第二章新句");

  await act(async () => root.unmount());
  queryClient.clear();
});

test("studioLocalCache and ResizableWorkspace isolate browser keys for Demo visitors", async (t) => {
  const { components } = await mountEnvironment(t, "http://localhost/", [
    "export { saveStudioViewState, loadStudioViewState } from './pages/directorNext/workspace/studio/studioLocalCache';",
    "export { scopedBrowserKey, setDemoVisitorNamespace } from './lib/demoSession';",
  ]);

  // JSDOM may omit fetch; demoSession patches it when first enabling a visitor namespace.
  if (typeof window.fetch !== "function") {
    window.fetch = async () => ({
      status: 200,
      ok: true,
      clone() { return this; },
      async json() { return {}; },
    });
  }

  components.setDemoVisitorNamespace("visitor-a");
  components.saveStudioViewState({
    novelId: "novel-demo",
    activeTab: "reader",
    asOfChapter: 2,
  });
  assert.equal(components.loadStudioViewState("novel-demo")?.asOfChapter, 2);
  assert.match(components.scopedBrowserKey("director_studio_cache:v1:view:novel-demo"), /^demo:visitor-a:/);
  assert.match(components.scopedBrowserKey("resizable-workspace:director-novel-layout:right:px"), /^demo:visitor-a:/);

  components.setDemoVisitorNamespace("visitor-b");
  assert.equal(components.loadStudioViewState("novel-demo"), null, "visitor B must not read visitor A studio view state");
  components.saveStudioViewState({
    novelId: "novel-demo",
    activeTab: "second_draft",
    asOfChapter: 5,
  });
  assert.equal(components.loadStudioViewState("novel-demo")?.activeTab, "second_draft");

  components.setDemoVisitorNamespace("visitor-a");
  assert.equal(components.loadStudioViewState("novel-demo")?.asOfChapter, 2, "visitor A state remains isolated");
  components.setDemoVisitorNamespace("");
});

function chapter(order) {
  return {
    id: `ch-${order}`,
    order,
    title: `第${order}章`,
    content: `第${order}章正文。`,
    wordCount: 6,
    status: "completed",
    updatedAt: "2026-12-28T00:00:00Z",
    qualityDebt: null,
  };
}

function memory(order, interest, overrides = {}) {
  return {
    chapterId: `ch-${order}`,
    chapterOrder: order,
    chapterTitle: `第${order}章`,
    persona: "target_reader",
    understoodEvents: ["事件"],
    openQuestions: [],
    speculationsAndMisunderstandings: [],
    characterImpressions: [],
    memorableMoments: [],
    emotionalShift: `第${order}章情绪`,
    continueReadingInterest: interest,
    continueReadingReason: "节奏稳",
    fatigueLevel: 2,
    fatigueReasons: [],
    observations: [],
    editorStructuralNotes: [],
    verifiedQuotes: [],
    rejectedUnverifiedQuotes: [],
    sourceContentHash: `hash-${order}`,
    previousChapterContentHash: null,
    stale: false,
    ...overrides,
  };
}

function run(novelId, memories, standaloneMode = false) {
  return {
    novelId,
    persona: "target_reader",
    mode: "cumulative_chapter_read",
    disclaimer: "仅供参考",
    strictZeroPlanningInput: true,
    blockedSpoilerCategories: [],
    chapterMemories: memories,
    readingCurve: [],
    dropZones: [],
    staleChapterOrders: [],
    standaloneMode,
  };
}

async function setup(t, entries, handler = () => null) {
  const env = await mountEnvironment(t, "http://localhost/", [
    ...entries,
    "export * from './pages/directorNext/workspace/studio/studioLocalCache';",
    "export { apiClient } from './api/client';",
    "export { setLocale } from './i18n';",
  ], { visual: true });
  const { require, document, components } = env;
  const { act, createElement } = require("react");
  const { createRoot } = require("react-dom/client");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  await components.setLocale("zh-CN");
  components.apiClient.defaults.adapter = async (config) => ({
    data: { success: true, data: await handler(String(config.url ?? ""), config) },
    status: 200,
    statusText: "OK",
    headers: {},
    config,
  });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false, gcTime: 0 } },
  });
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const render = async (element) => {
    await act(async () => {
      root.render(createElement(QueryClientProvider, { client: queryClient }, element));
    });
    await flushUi(act);
  };
  const cleanup = async () => {
    await act(async () => root.unmount());
    queryClient.clear();
  };
  const press = async (node) => {
    await act(async () => {
      node.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    await flushUi(act, 2);
  };
  return { ...env, act, h: createElement, host, render, cleanup, press };
}

function cacheRun(components, novelId, memories, standalone = false) {
  components.saveReaderStudioRunCache({
    novelId,
    persona: "target_reader",
    entry: {
      result: run(novelId, memories, standalone),
      baseline: null,
      fromOrder: memories[0].chapterOrder,
      toOrder: memories[memories.length - 1].chapterOrder,
      standalone,
      selectedMemoryChapterId: memories[0].chapterId,
      savedAt: "2026-12-28T00:00:00Z",
    },
  });
}

const emptyMemories = { novelId: "n", persona: "target_reader", disclaimer: "", memories: [], staleChapterOrders: [] };

test("Select shows placeholder without an empty option and selects the empty option when present", async (t) => {
  const { components, h, host, render, cleanup, document, press } = await setup(t, [
    "export * from './components/ui/select';",
  ]);
  const { Select, SelectTrigger, SelectValue, SelectContent, SelectGroup, SelectItem } = components;
  const composed = (value, withEmpty, onValueChange = () => {}) => h(Select, { value, onValueChange },
    h(SelectTrigger, null, h(SelectValue, { placeholder: "请选择模板" })),
    h(SelectContent, null,
      h(SelectGroup, null,
        withEmpty ? h(SelectItem, { value: "" }, "不使用模板") : null,
        h(SelectItem, { value: "w1" }, "仙侠世界"),
      ),
    ),
  );
  const trigger = () => host.querySelector('[role="combobox"]');

  const picked = [];
  await render(composed("", false, (next) => picked.push(next)));
  assert.equal(trigger().textContent, "请选择模板");
  assert.ok(trigger().hasAttribute("data-placeholder"));

  await press(trigger());
  await press([...document.querySelectorAll('[role="option"]')].find((el) => el.textContent === "仙侠世界"));
  assert.deepEqual(picked, ["w1"]);
  assert.equal(trigger().textContent, "请选择模板", "an empty controlled value must stay controlled after picking");

  await render(composed("w1", false));
  assert.equal(trigger().textContent, "仙侠世界");
  await render(composed("", false));
  assert.equal(trigger().textContent, "请选择模板", "resetting a controlled value to empty must restore the placeholder");

  await render(h(Select, {
    key: "options-placeholder",
    value: "",
    placeholder: "请选择章节",
    options: [{ value: "1", label: "第一章" }],
  }));
  assert.equal(trigger().textContent, "请选择章节");

  await render(h(Select, {
    key: "options-empty",
    value: "",
    placeholder: "请选择章节",
    options: [{ value: "", label: "全部章节" }, { value: "1", label: "第一章" }],
  }));
  assert.equal(trigger().textContent, "全部章节");

  const changes = [];
  await render(composed("w1", true, (next) => changes.push(next)));
  await press(trigger());
  const emptyOption = [...document.querySelectorAll('[role="option"]')].find((el) => el.textContent === "不使用模板");
  assert.ok(emptyOption);
  await press(emptyOption);
  assert.deepEqual(changes, [""]);

  await render(composed("", true));
  assert.equal(trigger().textContent, "不使用模板");
  assert.equal(trigger().hasAttribute("data-placeholder"), false);
  await cleanup();
});

test("ChapterInspectorRail badges follow the current chapter", async (t) => {
  const { components, h, host, render, cleanup } = await setup(t, [
    "export { ChapterInspectorRail } from './pages/directorNext/workspace/ChapterInspectorRail';",
  ], (url) => {
    if (url.includes("/v1/reader/memories")) return emptyMemories;
    if (url.includes("/v1/second-draft/session")) {
      return {
        pendingSession: {
          sessionId: "sd-1",
          novelId: "badge-novel",
          excludedProposalIds: [],
          proposalStatuses: { p1: "pending", p2: "pending" },
          fromChapterOrder: 1,
          toChapterOrder: 2,
          selectedPasses: ["language"],
          completedPasses: [],
          nextPassHint: null,
          updatedAt: "2026-12-28T00:00:00Z",
          plan: {
            planId: "plan-1",
            novelId: "badge-novel",
            summary: "建议",
            passesExecuted: ["language"],
            skippedPasses: [],
            rejectedUnverifiedCount: 0,
            createdAt: "2026-12-28T00:00:00Z",
            proposals: [1, 2].map((order) => ({
              proposalId: `p${order}`,
              pass: "language",
              priority: "p1",
              chapterId: `ch-${order}`,
              chapterOrder: order,
              chapterTitle: `第${order}章`,
              sourceContentHash: `hash-${order}`,
              isWholeChapterRewrite: false,
              targetQuote: "正文",
              replacementText: "新正文",
              quoteVerified: true,
              quoteOccurrencesCount: 1,
              reason: "更利落",
              dependsOnChapterOrders: [],
              status: "pending",
            })),
          },
        },
        undoableReceipts: [],
      };
    }
    return null;
  });
  cacheRun(components, "badge-novel", [memory(1, 82), memory(2, 64), memory(3, 64)]);
  const chapters = [chapter(1), chapter(2), chapter(3)];
  const rail = (order, activeTab) => h(components.ChapterInspectorRail, {
    novelId: "badge-novel",
    chapter: chapters[order - 1],
    chapters,
    activeTab,
    onTabChange: () => {},
    onClose: () => {},
  });
  const tabText = (label) => [...host.querySelectorAll('[role="tab"]')]
    .find((tab) => tab.textContent.startsWith(label)).textContent;

  await render(rail(1, "reader"));
  assert.equal(tabText("读者试读"), "读者试读82", "cached score must survive initial mount");

  await render(rail(2, "reader"));
  assert.equal(tabText("读者试读"), "读者试读64", "active tab must show the new chapter score");

  await render(rail(3, "reader"));
  assert.equal(tabText("读者试读"), "读者试读64", "an identical score on the next chapter must still show");

  await render(rail(3, "reference"));
  assert.equal(tabText("读者试读"), "读者试读64");
  await render(rail(1, "reference"));
  assert.equal(tabText("读者试读"), "读者试读", "inactive tab must drop the previous chapter score");

  await render(rail(1, "second_draft"));
  assert.equal(tabText("精修建议"), "精修建议1");
  await render(rail(2, "second_draft"));
  assert.equal(tabText("精修建议"), "精修建议1", "an identical pending count on the next chapter must still show");
  await render(rail(2, "reference"));
  await render(rail(3, "reference"));
  assert.equal(tabText("精修建议"), "精修建议", "inactive tab must drop the previous chapter pending count");
  await cleanup();
});

test("ChapterReaderCompanionTab shows the fresh result when the cached mode does not match", async (t) => {
  const requests = [];
  const { components, h, host, act, render, cleanup } = await setup(t, [
    "export { ChapterReaderCompanionTab } from './pages/directorNext/workspace/ChapterReaderCompanionTab';",
  ], (url, config) => {
    if (url.includes("/v1/reader/memories")) return emptyMemories;
    if (url.includes("/v1/reader/cold-read")) {
      requests.push(JSON.parse(config.data));
      return run("mismatch-novel", [memory(3, 91, { standalone: true, emotionalShift: "新的单章试读结果" })], true);
    }
    return null;
  });
  cacheRun(components, "mismatch-novel", [memory(1, 40)]);
  const chapters = [chapter(1), chapter(2), chapter(3)];
  await render(h(components.ChapterReaderCompanionTab, {
    novelId: "mismatch-novel",
    chapter: chapters[2],
    chapters,
    curveBannerOpen: false,
    onToggleCurveBanner: () => {},
  }));
  const readButton = [...host.querySelectorAll("button")].find((b) => b.textContent === "试读本章");
  assert.ok(readButton);
  await act(async () => readButton.click());
  await flushUi(act, 6);

  assert.equal(requests.length, 1);
  assert.equal(requests[0].standaloneMode, true);
  assert.match(host.textContent, /新的单章试读结果/);
  const cached = components.loadReaderStudioCache("mismatch-novel").byPersona.target_reader;
  assert.deepEqual(cached.result.chapterMemories.map((m) => m.chapterId), ["ch-1"]);
  await cleanup();
});

test("ChapterReaderCompanionTab keeps possible misreadings next to structured observations", async (t) => {
  const { components, h, host, render, cleanup } = await setup(t, [
    "export { ChapterReaderCompanionTab } from './pages/directorNext/workspace/ChapterReaderCompanionTab';",
  ], () => emptyMemories);
  cacheRun(components, "notes-novel", [memory(1, 70, {
    observations: [{ kind: "speculated", statement: "主角可能隐瞒了身份" }],
    speculationsAndMisunderstandings: ["可能误解：以为娄晓娥已经结婚"],
  })]);
  await render(h(components.ChapterReaderCompanionTab, {
    novelId: "notes-novel",
    chapter: chapter(1),
    chapters: [chapter(1)],
    curveBannerOpen: false,
    onToggleCurveBanner: () => {},
  }));
  assert.match(host.textContent, /猜测主角可能隐瞒了身份/);
  assert.match(host.textContent, /误解以为娄晓娥已经结婚/);
  await cleanup();
});

test("changing the consensus cutoff keeps the latest chosen studio tab", async (t) => {
  const { components, h, host, act, render, cleanup, document, press } = await setup(t, [
    "export { ReaderAndRevisionStudioView } from './pages/directorNext/workspace/studio/ReaderAndRevisionStudioView';",
  ]);
  const novelId = "cutoff-novel";
  components.saveStudioViewState({ novelId, activeTab: "reader", asOfChapter: "latest" });
  await render(h(components.ReaderAndRevisionStudioView, {
    book: { novel: { id: novelId, title: "测试书" }, chapters: [chapter(1), chapter(2)], materials: { characters: [] } },
  }));

  const preferencesTab = [...host.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent.includes("本书创作偏好"));
  await act(async () => preferencesTab.click());
  await flushUi(act);
  assert.equal(components.loadStudioViewState(novelId).activeTab, "preferences");

  const expand = [...host.querySelectorAll("button")].find((b) => b.textContent.includes("查看共识"));
  await act(async () => expand.click());
  await flushUi(act);
  await press(host.querySelector('[role="combobox"][aria-label="查看到第几章"]'));
  const option = [...document.querySelectorAll('[role="option"]')].find((el) => el.textContent.includes("截至第 1 章"));
  await press(option);

  const saved = components.loadStudioViewState(novelId);
  assert.equal(saved.asOfChapter, 1);
  assert.equal(saved.activeTab, "preferences");
  await cleanup();
});

test("ResizableWorkspace stores its width under the Demo visitor namespace", async (t) => {
  const { components, h, host, act, render, cleanup } = await setup(t, [
    "export { ResizableWorkspace } from './components/layout/resizableWorkspace';",
    "export { setDemoVisitorNamespace } from './lib/demoSession';",
  ]);
  if (typeof window.fetch !== "function") window.fetch = async () => ({ status: 200 });
  components.setDemoVisitorNamespace("visitor-a");
  await render(h(components.ResizableWorkspace, {
    id: "demo-layout",
    label: "Resize",
    defaultLeft: 20,
    minLeft: 100,
    minRight: 100,
    breakpoint: 0,
    left: h("div", null, "L"),
    right: h("div", null, "R"),
  }));
  const separator = host.querySelector('[role="separator"]');
  assert.ok(separator);
  await act(async () => {
    separator.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  });
  assert.ok(window.localStorage.getItem("demo:visitor-a:resizable-workspace:demo-layout:left:px"));
  assert.equal(window.localStorage.getItem("resizable-workspace:demo-layout:left:px"), null);
  components.setDemoVisitorNamespace("");
  await cleanup();
});
