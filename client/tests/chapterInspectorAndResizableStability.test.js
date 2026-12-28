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
    "export { parseReaderSpeculationItem, resolveReaderAttentionNotes, formatScannableQuote } from './pages/directorNext/workspace/studio/readerNoteFormatting';",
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
    components.resolveReaderAttentionNotes({
      observations: [
        { kind: "speculated", statement: "主角可能隐瞒了身份" },
        { kind: "insufficient_evidence", statement: "重生契机尚未交代" },
        { kind: "observed", statement: "何雨柱拒绝借粮" },
      ],
      speculationsAndMisunderstandings: ["猜测：这行不应覆盖结构化字段"],
    }),
    [
      { kind: "speculation", text: "主角可能隐瞒了身份" },
      { kind: "gap", text: "重生契机尚未交代" },
    ],
  );
  assert.deepEqual(
    components.resolveReaderAttentionNotes({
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
  const skippedRun = { ...makeRun(95, 2, "ch-2", "当众顶回借粮话"), standaloneMode: true };
  const skipped = components.mergeSingleChapterRunIntoReaderCache(
    "novel-cache-1",
    "target_reader",
    skippedRun,
  );
  assert.equal(skipped, "skipped_mode_mismatch");
  assert.equal(components.loadReaderStudioCache("novel-cache-1").byPersona.target_reader.result.chapterMemories.length, 1);
  // Callers must keep the fresh result when merge is skipped — never reload mismatched cache over it.
  assert.equal(
    skippedRun.chapterMemories[0].continueReadingInterest,
    95,
    "fresh skipped_mode_mismatch result must remain usable without cache overwrite",
  );
  assert.notEqual(
    components.loadReaderStudioCache("novel-cache-1").byPersona.target_reader.result.chapterMemories[0].continueReadingInterest,
    95,
  );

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
  assert.match(
    deepEdits[0].focus.instruction,
    /补齐连续性。参考建议改法：第二章新句/,
    "deep-edit handoff instruction must use i18n template instead of hardcoded Chinese glue",
  );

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
