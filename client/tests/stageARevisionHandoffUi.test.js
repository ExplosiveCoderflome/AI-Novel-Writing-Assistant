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

test("Stage A (A8): buildReaderBeforeAfterComparison enforces same-condition fairness and ignores unmodified chapters", async (t) => {
  const { components } = await mountEnvironment(t, "http://localhost/", [
    "export { buildReaderBeforeAfterComparison } from './pages/directorNext/workspace/studio/readerBeforeAfterComparison';",
  ], { visual: false });

  const makeRun = (overrides = {}) => ({
    novelId: "n1",
    persona: "target_reader",
    mode: "cumulative_chapter_read",
    standaloneMode: false,
    disclaimer: "仅供参考",
    strictZeroPlanningInput: true,
    blockedSpoilerCategories: [],
    readingCurve: [],
    dropZones: [],
    staleChapterOrders: [],
    chapterMemories: [{
      chapterId: "ch-1",
      chapterOrder: 1,
      chapterTitle: "第一章",
      sourceContentHash: "hash-before",
      previousChapterContentHash: null,
      persona: "target_reader",
      stale: false,
      understoodEvents: ["事件一"],
      openQuestions: ["主角为何退让？", "信件来自哪里？"],
      speculationsAndMisunderstandings: ["猜测：主角在忍耐"],
      characterImpressions: [],
      memorableMoments: [],
      emotionalShift: "偏平淡",
      fatigueLevel: 6,
      fatigueReasons: [],
      continueReadingInterest: 60,
      continueReadingReason: "一般",
      observations: [],
      editorStructuralNotes: [],
      verifiedQuotes: [],
      rejectedUnverifiedQuotes: [],
    }],
    ...overrides,
  });

  // 1. Mismatched persona or standaloneMode -> null
  assert.equal(
    components.buildReaderBeforeAfterComparison(makeRun(), makeRun({ persona: "senior_editor" })),
    null,
  );
  assert.equal(
    components.buildReaderBeforeAfterComparison(makeRun(), makeRun({ standaloneMode: true })),
    null,
  );

  // 2. Same sourceContentHash (unmodified prose) -> null (no false improvement)
  assert.equal(
    components.buildReaderBeforeAfterComparison(makeRun(), makeRun()),
    null,
  );

  // 3. Modified prose -> accurate deterministic diff
  const after = makeRun({
    chapterMemories: [{
      ...makeRun().chapterMemories[0],
      sourceContentHash: "hash-after",
      continueReadingInterest: 81,
      fatigueLevel: 3,
      openQuestions: ["信件来自哪里？", "门外敲门的是谁？"],
    }],
  });
  const diff = components.buildReaderBeforeAfterComparison(makeRun(), after);
  assert.ok(diff);
  assert.equal(diff.changedChapters.length, 1);
  assert.equal(diff.changedChapters[0].interestDelta, 21);
  assert.equal(diff.changedChapters[0].fatigueDelta, -3);
  assert.deepEqual(diff.changedChapters[0].questionsRemovedExact, ["主角为何退让？"]);
  assert.deepEqual(diff.changedChapters[0].questionsAddedExact, ["门外敲门的是谁？"]);
});

test("Stage A (A3/A4/A5/A6/A7): Reader enqueue, SecondDraft handoff to DeepEdit queue & BookEdit, and status settlement", async (t) => {
  const { require, document, components } = await mountEnvironment(t, "http://localhost/", [
    "export { SecondDraftSection } from './pages/directorNext/workspace/studio/SecondDraftSection';",
    "export { ReaderCurveSection } from './pages/directorNext/workspace/studio/ReaderCurveSection';",
    "export { apiClient } from './api/client';",
    "export { toast } from './components/ui/toast';",
    "export { setLocale } from './i18n';",
  ], { visual: true });

  const { act, createElement } = require("react");
  const { createRoot } = require("react-dom/client");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  await components.setLocale("zh-CN");

  const requests = [];
  const origAdapter = components.apiClient.defaults.adapter;
  const origSuccess = components.toast.success;
  const origInfo = components.toast.info;
  const origError = components.toast.error;
  components.toast.success = () => "ok";
  components.toast.info = () => "info";
  components.toast.error = () => "err";
  t.after(() => {
    components.apiClient.defaults.adapter = origAdapter;
    components.toast.success = origSuccess;
    components.toast.info = origInfo;
    components.toast.error = origError;
  });

  let sessionUpdatedAt = "2026-12-28T09:10:00Z";
  let statuses = { "p-reader-1": "modified_unverified", "p-scan-2": "pending" };

  components.apiClient.defaults.adapter = async (config) => {
    const url = String(config.url ?? "");
    const method = String(config.method ?? "get").toUpperCase();
    const body = typeof config.data === "string" ? JSON.parse(config.data) : config.data;
    requests.push({ method, url, body });
    const ok = (data) => ({ data: { success: true, data }, status: 200, statusText: "OK", headers: {}, config });

    if (url.endsWith("/v1/second-draft/session") && method === "GET") {
      return ok({
        pendingSession: {
          sessionId: "sd-stage-a",
          novelId: "novel-stage-a",
          excludedProposalIds: [],
          proposalStatuses: { ...statuses },
          fromChapterOrder: 1,
          toChapterOrder: 2,
          selectedPasses: ["structure", "language"],
          completedPasses: [],
          nextPassHint: null,
          updatedAt: sessionUpdatedAt,
          plan: {
            planId: "plan-stage-a",
            novelId: "novel-stage-a",
            summary: "2 条待统筹问题",
            passesExecuted: ["structure", "language"],
            skippedPasses: [],
            rejectedUnverifiedCount: 0,
            createdAt: "2026-12-28T09:00:00Z",
            proposals: [
              {
                proposalId: "p-reader-1",
                pass: "structure",
                priority: "p0",
                chapterId: "ch-1",
                chapterOrder: 1,
                chapterTitle: "第一章",
                sourceContentHash: "h1",
                isWholeChapterRewrite: false,
                targetQuote: "",
                replacementText: "",
                quoteVerified: false,
                quoteOccurrencesCount: 0,
                reason: "读者对主角动机产生疑问",
                dependsOnChapterOrders: [2],
                status: statuses["p-reader-1"],
                source: "independent_reader",
                handoff: {
                  source: "independent_reader",
                  readerFeedback: "疑问：为何突然反悔？",
                  affectedChapterOrders: [1, 2],
                },
              },
              {
                proposalId: "p-scan-2",
                pass: "language",
                priority: "p1",
                chapterId: "ch-2",
                chapterOrder: 2,
                chapterTitle: "第二章",
                sourceContentHash: "h2",
                isWholeChapterRewrite: false,
                targetQuote: "原句二",
                replacementText: "新句二",
                quoteVerified: true,
                quoteOccurrencesCount: 1,
                reason: "精简冗余",
                dependsOnChapterOrders: [],
                status: statuses["p-scan-2"],
                source: "second_draft_scan",
              },
            ],
          },
        },
        undoableReceipts: [],
      });
    }
    if (url.endsWith("/v1/second-draft/session") && method === "PUT") {
      statuses = { ...statuses, ...(body?.proposalStatuses ?? {}) };
      sessionUpdatedAt = `2026-12-28T09:11:0${requests.length}Z`;
      return ok({
        sessionId: "sd-stage-a",
        novelId: "novel-stage-a",
        excludedProposalIds: [],
        proposalStatuses: { ...statuses },
        fromChapterOrder: 1,
        toChapterOrder: 2,
        selectedPasses: ["structure", "language"],
        completedPasses: [],
        nextPassHint: null,
        updatedAt: sessionUpdatedAt,
        plan: {
          planId: "plan-stage-a",
          novelId: "novel-stage-a",
          summary: "2 条待统筹问题",
          passesExecuted: ["structure", "language"],
          skippedPasses: [],
          rejectedUnverifiedCount: 0,
          createdAt: "2026-12-28T09:00:00Z",
          proposals: [],
        },
      });
    }
    throw new Error(`Unexpected request: ${method} ${url}`);
  };

  const deepEditCalls = [];
  const bookEditPrompts = [];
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
        createElement(components.SecondDraftSection, {
          novelId: "novel-stage-a",
          chapters: [
            { id: "ch-1", order: 1, title: "第一章", content: "正文一", wordCount: 3, status: "completed", updatedAt: "", qualityDebt: null },
            { id: "ch-2", order: 2, title: "第二章", content: "原句二", wordCount: 3, status: "completed", updatedAt: "", qualityDebt: null },
          ],
          maxReadableChapterOrder: 2,
          onOpenChapterDeepEdit: (chapterId, focus, queue, idx) => deepEditCalls.push({ chapterId, focus, queue, idx }),
          onHandoffToBookEdit: (prompt) => bookEditPrompts.push(prompt),
        }),
      ),
    );
  });
  await flushUi(act, 4);

  // Verify source badge & handoff-only item cannot be batch-applied directly
  const text = document.body.textContent ?? "";
  assert.match(text, /来自独立试读/);
  assert.match(text, /已修改·待核验/);
  assert.match(text, /采纳所选修改（1）/, "only the auto-applicable quote proposal should be counted for batch apply");

  // Click "进入章节精修" on first proposal -> passes full 2-item revisionQueue
  const deepEditBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("进入章节精修"));
  assert.ok(deepEditBtn, "enter chapter revision button should exist");
  await act(async () => { deepEditBtn.click(); });
  await flushUi(act, 2);
  assert.equal(deepEditCalls.length, 1);
  assert.equal(deepEditCalls[0].chapterId, "ch-1");
  assert.equal(deepEditCalls[0].focus.proposalId, "p-reader-1");
  assert.equal(deepEditCalls[0].focus.source, "independent_reader");
  assert.equal(deepEditCalls[0].queue.length, 2);

  // Click "交给改书助手调整" -> builds cross-chapter brief
  const bookEditBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("交给改书助手调整"));
  assert.ok(bookEditBtn, "handoff to book edit button should exist");
  await act(async () => { bookEditBtn.click(); });
  await flushUi(act, 2);
  assert.equal(bookEditPrompts.length, 1);
  assert.match(bookEditPrompts[0], /第 1、2 章/);
  assert.match(bookEditPrompts[0], /读者对主角动机产生疑问/);

  // Click "确认已解决" on modified_unverified item -> transitions to accepted
  const resolveBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("确认已解决"));
  assert.ok(resolveBtn, "mark resolved button should appear on modified_unverified item");
  await act(async () => { resolveBtn.click(); });
  await flushUi(act, 2);
  const putCall = requests.find((r) => r.method === "PUT" && r.body?.proposalStatuses?.["p-reader-1"] === "accepted");
  assert.ok(putCall, "clicking mark resolved should persist accepted status");

  await act(async () => root.unmount());
  queryClient.clear();
});

test("Stage A review fixes: companion queue filters settled items, hides empty quote UI, and pending external can settle", async (t) => {
  const { require, document, components } = await mountEnvironment(t, "http://localhost/", [
    "export { ChapterSecondDraftCompanionTab } from './pages/directorNext/workspace/ChapterSecondDraftCompanionTab';",
    "export { SecondDraftSection } from './pages/directorNext/workspace/studio/SecondDraftSection';",
    "export { apiClient } from './api/client';",
    "export { toast } from './components/ui/toast';",
    "export { setLocale, localizeMessage } from './i18n';",
  ], { visual: true });

  const { act, createElement } = require("react");
  const { createRoot } = require("react-dom/client");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  await components.setLocale("en");

  // summaryUiMessage must win over hardcoded Chinese fallback in English mode
  const englishSummary = components.localizeMessage(
    { key: "serviceErrors:secondDraftEnqueuedIssuePlanSummary" },
    "已汇入待处理的精修问题清单，可逐条进入章节精修或转交改书助手。",
  );
  assert.match(englishSummary, /Queued revision issues/i);
  assert.doesNotMatch(englishSummary, /已汇入/);

  const origAdapter = components.apiClient.defaults.adapter;
  const origError = components.toast.error;
  const toastErrors = [];
  components.toast.error = (message) => {
    toastErrors.push(String(message));
    return "err";
  };
  t.after(() => {
    components.apiClient.defaults.adapter = origAdapter;
    components.toast.error = origError;
  });

  let statuses = {
    "p-pending-empty": "pending",
    "p-accepted": "accepted",
    "p-scan": "pending",
    "p-excluded": "pending",
  };
  let failNextPut = false;
  let sessionUpdatedAt = "2026-12-28T10:00:00Z";

  const proposals = [
    {
      proposalId: "p-pending-empty",
      pass: "structure",
      priority: "p0",
      chapterId: "ch-1",
      chapterOrder: 1,
      chapterTitle: "Chapter 1",
      sourceContentHash: "h1",
      isWholeChapterRewrite: false,
      targetQuote: "",
      replacementText: "",
      quoteVerified: false,
      quoteOccurrencesCount: 0,
      reason: "Reader confusion about motive",
      dependsOnChapterOrders: [],
      status: "pending",
      source: "independent_reader",
      handoff: { source: "independent_reader", readerFeedback: "Why retreat?", affectedChapterOrders: [1] },
    },
    {
      proposalId: "p-accepted",
      pass: "language",
      priority: "p1",
      chapterId: "ch-1",
      chapterOrder: 1,
      chapterTitle: "Chapter 1",
      sourceContentHash: "h1b",
      isWholeChapterRewrite: false,
      targetQuote: "old line",
      replacementText: "new line",
      quoteVerified: true,
      quoteOccurrencesCount: 1,
      reason: "Already settled wording",
      dependsOnChapterOrders: [],
      status: "accepted",
      source: "second_draft_scan",
    },
    {
      proposalId: "p-scan",
      pass: "language",
      priority: "p1",
      chapterId: "ch-1",
      chapterOrder: 1,
      chapterTitle: "Chapter 1",
      sourceContentHash: "h1c",
      isWholeChapterRewrite: false,
      targetQuote: "tighten this sentence",
      replacementText: "tight sentence",
      quoteVerified: true,
      quoteOccurrencesCount: 1,
      reason: "Trim redundancy",
      dependsOnChapterOrders: [],
      status: "pending",
      source: "second_draft_scan",
    },

    {
      proposalId: "p-excluded",
      pass: "language",
      priority: "p1",
      chapterId: "ch-1",
      chapterOrder: 1,
      chapterTitle: "Chapter 1",
      sourceContentHash: "h1d",
      isWholeChapterRewrite: false,
      targetQuote: "excluded line",
      replacementText: "excluded rewrite",
      quoteVerified: true,
      quoteOccurrencesCount: 1,
      reason: "Excluded wording",
      dependsOnChapterOrders: [],
      status: "pending",
      source: "second_draft_scan",
    },
  ];

  components.apiClient.defaults.adapter = async (config) => {
    const url = String(config.url ?? "");
    const method = String(config.method ?? "get").toUpperCase();
    const body = typeof config.data === "string" ? JSON.parse(config.data) : config.data;
    const ok = (data) => ({ data: { success: true, data }, status: 200, statusText: "OK", headers: {}, config });
    if (url.endsWith("/v1/second-draft/session") && method === "GET") {
      return ok({
        pendingSession: {
          sessionId: "sd-review-fixes",
          novelId: "novel-review-fixes",
          excludedProposalIds: ["p-excluded"],
          proposalStatuses: { ...statuses },
          fromChapterOrder: 1,
          toChapterOrder: 1,
          selectedPasses: ["structure", "language"],
          completedPasses: [],
          nextPassHint: null,
          updatedAt: sessionUpdatedAt,
          plan: {
            planId: "plan-review-fixes",
            novelId: "novel-review-fixes",
            summary: "已汇入待处理的精修问题清单，可逐条进入章节精修或转交改书助手。",
            summaryUiMessage: { key: "serviceErrors:secondDraftEnqueuedIssuePlanSummary" },
            passesExecuted: ["structure", "language"],
            skippedPasses: [],
            rejectedUnverifiedCount: 0,
            createdAt: "2026-12-28T09:00:00Z",
            proposals: proposals.map((item) => ({ ...item, status: statuses[item.proposalId] ?? item.status })),
          },
        },
        undoableReceipts: [],
      });
    }
    if (url.endsWith("/v1/second-draft/session") && method === "PUT") {
      if (failNextPut) {
        failNextPut = false;
        return {
          data: { success: false, data: null, error: "status update rejected" },
          status: 200,
          statusText: "OK",
          headers: {},
          config,
        };
      }
      statuses = { ...statuses, ...(body?.proposalStatuses ?? {}) };
      sessionUpdatedAt = "2026-12-28T10:01:00Z";
      return ok({
        sessionId: "sd-review-fixes",
        novelId: "novel-review-fixes",
        excludedProposalIds: [],
        proposalStatuses: { ...statuses },
        fromChapterOrder: 1,
        toChapterOrder: 1,
        selectedPasses: ["structure", "language"],
        completedPasses: [],
        nextPassHint: null,
        updatedAt: sessionUpdatedAt,
        plan: {
          planId: "plan-review-fixes",
          novelId: "novel-review-fixes",
          summary: "queued",
          summaryUiMessage: { key: "serviceErrors:secondDraftEnqueuedIssuePlanSummary" },
          passesExecuted: ["structure", "language"],
          skippedPasses: [],
          rejectedUnverifiedCount: 0,
          createdAt: "2026-12-28T09:00:00Z",
          proposals: [],
        },
      });
    }
    throw new Error(`Unexpected request: ${method} ${url}`);
  };

  const deepEditCalls = [];
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false, gcTime: 0 } },
  });
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const chapter = {
    id: "ch-1",
    order: 1,
    title: "Chapter 1",
    content: "tighten this sentence",
    wordCount: 3,
    status: "completed",
    updatedAt: "",
    qualityDebt: null,
  };

  await act(async () => {
    root.render(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(components.ChapterSecondDraftCompanionTab, {
          novelId: "novel-review-fixes",
          chapter,
          onOpenChapterDeepEdit: (chapterId, focus, queue, idx) => deepEditCalls.push({ chapterId, focus, queue, idx }),
        }),
      ),
    );
  });
  await flushUi(act, 4);

  const companionText = document.body.textContent ?? "";
  assert.match(companionText, /Reader confusion about motive/);
  assert.match(companionText, /without a literal replacement|未预设字面替换/);
  // The empty-quote card must not expose locate / before-after chrome; quote-bearing cards still may.
  const emptyCard = [...document.querySelectorAll("article")].find((node) =>
    (node.textContent ?? "").includes("Reader confusion about motive"));
  assert.ok(emptyCard, "empty-quote proposal card should render");
  assert.equal(
    [...emptyCard.querySelectorAll("button")].some((b) => /\bLocate\b|定位到原文|Jump and locate/i.test(b.textContent ?? "")),
    false,
    "empty quote must hide locate action",
  );
  assert.doesNotMatch(
    emptyCard.textContent ?? "",
    /Current Prose|Suggested Revision|改前原文|建议改为/,
    "empty quote must hide before/after blocks",
  );

  const openDeepEdit = [...document.querySelectorAll("button")].find((b) =>
    /Open in Deep Revision|带此建议进深入精修/.test(b.textContent ?? ""));
  assert.ok(openDeepEdit, "deep edit button should exist on companion card");
  await act(async () => { openDeepEdit.click(); });
  await flushUi(act, 2);
  assert.equal(deepEditCalls.length, 1);
  assert.deepEqual(
    deepEditCalls[0].queue.map((item) => item.focus.proposalId),
    ["p-pending-empty", "p-scan"],
    "accepted proposals must be filtered out of continuous queue",
  );

  const excludedCard = [...document.querySelectorAll("article")].find((node) =>
    (node.textContent ?? "").includes("Excluded wording"));
  const excludedDeepEdit = [...excludedCard.querySelectorAll("button")].find((b) =>
    /Open in Deep Revision/.test(b.textContent ?? ""));
  await act(async () => { excludedDeepEdit.click(); });
  await flushUi(act, 2);
  assert.equal(deepEditCalls[1].focus.proposalId, "p-excluded", "clicking an excluded proposal opens that proposal");
  assert.equal(deepEditCalls[1].queue[deepEditCalls[1].idx].focus.proposalId, "p-excluded");

  await act(async () => root.unmount());

  // SecondDraftSection: pending external issue can settle; failed status update rolls back + toasts
  const host2 = document.createElement("div");
  document.body.appendChild(host2);
  const root2 = createRoot(host2);
  await act(async () => {
    root2.render(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(components.SecondDraftSection, {
          novelId: "novel-review-fixes",
          chapters: [chapter],
          maxReadableChapterOrder: 1,
        }),
      ),
    );
  });
  await flushUi(act, 4);

  const sectionText = document.body.textContent ?? "";
  assert.match(sectionText, /Queued revision issues/i, "summaryUiMessage must render English copy");
  assert.doesNotMatch(sectionText, /已汇入待处理的精修问题清单/);

  const resolvePending = [...document.querySelectorAll("button")].find((b) => /Mark Resolved|确认已解决/.test(b.textContent ?? ""));
  assert.ok(resolvePending, "pending external issue without quote must still offer settle actions");

  failNextPut = true;
  await act(async () => { resolvePending.click(); });
  await flushUi(act, 3);
  assert.ok(toastErrors.some((msg) => /status update rejected|Could not update|未能更新/.test(msg)));
  assert.equal(statuses["p-pending-empty"], "pending", "failed update must not stick optimistic accepted status");

  const resolvePendingAgain = [...document.querySelectorAll("button")].find((b) => /Mark Resolved|确认已解决/.test(b.textContent ?? ""));
  assert.ok(resolvePendingAgain, "settle action must remain available after failed update rollback");
  await act(async () => { resolvePendingAgain.click(); });
  await flushUi(act, 3);
  assert.equal(statuses["p-pending-empty"], "accepted");

  await act(async () => root2.unmount());
  queryClient.clear();
});

test("Stage A (A9 + #705 needs-revision + focused_review enqueue): SecondDraftSection semantic check & reopen and ManuscriptReviewPanel enqueue", async (t) => {
  const { require, document, components } = await mountEnvironment(t, "http://localhost/", [
    "export { SecondDraftSection } from './pages/directorNext/workspace/studio/SecondDraftSection';",
    "export { ManuscriptReviewPanel } from './pages/directorNext/workspace/studio/ManuscriptReviewPanel';",
    "export { apiClient } from './api/client';",
    "export { toast } from './components/ui/toast';",
    "export { setLocale } from './i18n';",
  ], { visual: true });

  const { act, createElement } = require("react");
  const { createRoot } = require("react-dom/client");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  await components.setLocale("zh-CN");

  const origAdapter = components.apiClient.defaults.adapter;
  const origToastSuccess = components.toast.success;
  const origToastError = components.toast.error;
  const toastSuccesses = [];
  const toastErrors = [];
  const verifyCalls = [];
  const enqueueCalls = [];
  components.toast.success = (msg) => { toastSuccesses.push(String(msg)); return "ok"; };
  components.toast.error = (msg) => { toastErrors.push(String(msg)); return "err"; };
  t.after(() => {
    components.apiClient.defaults.adapter = origAdapter;
    components.toast.success = origToastSuccess;
    components.toast.error = origToastError;
  });

  const statuses = { "p-focused": "modified_unverified" };
  let failPut = false;
  const makeSession = () => ({
    sessionId: "sess-a9",
    novelId: "novel-a9",
    plan: {
      planId: "plan-a9",
      novelId: "novel-a9",
      summary: "精修清单",
      passesExecuted: ["structure"],
      skippedPasses: [],
      proposals: [{
        proposalId: "p-focused",
        pass: "structure",
        priority: "p1",
        chapterId: "ch-1",
        chapterOrder: 1,
        chapterTitle: "第一章",
        sourceContentHash: "h1",
        isWholeChapterRewrite: false,
        targetQuote: "主角沉默地坐在屋里",
        replacementText: "",
        quoteVerified: true,
        quoteOccurrencesCount: 1,
        reason: "主角行动偏被动",
        dependsOnChapterOrders: [],
        status: statuses["p-focused"],
        source: "focused_review",
        handoff: { source: "focused_review", affectedChapterOrders: [1] },
      }],
      rejectedUnverifiedCount: 0,
      createdAt: "2026-12-28T10:00:00.000Z",
    },
    excludedProposalIds: [],
    proposalStatuses: { ...statuses },
    fromChapterOrder: 1,
    toChapterOrder: 1,
    selectedPasses: ["structure"],
    completedPasses: [],
    nextPassHint: null,
    updatedAt: "2026-12-28T10:00:00.000Z",
  });

  const reviewTask = {
    id: "task-fr-1",
    novelId: "novel-a9",
    kind: "focused_review",
    status: "completed",
    sourcePage: "studio",
    userRequest: "检查主角动机",
    createdAt: "2026-12-28T10:00:00.000Z",
    updatedAt: "2026-12-28T10:01:00.000Z",
    coverage: {
      totalChapters: 1,
      checkedCount: 1,
      uncoveredCount: 0,
      insufficientCount: 0,
      failedCount: 0,
      staleCount: 0,
      reusedCount: 0,
    },
    chapters: [{
      chapterId: "ch-1",
      chapterOrder: 1,
      chapterTitle: "第一章",
      status: "checked",
    }],
    dispositions: {},
    focusedSummary: {
      conclusion: "主角在第 1 章行动偏被动",
      coverageNote: "已检查第 1 章",
      groups: [{
        groupId: "grp-1",
        title: "开篇被动",
        summary: "主角没有主动回应挑衅",
        impact: "削弱读者代入感",
        editScope: "第 1 章",
        recommendedAction: "补一个主动试探动作",
        chapterOrders: [1],
        evidences: [{ chapterOrder: 1, paragraph: 2, verified: true, quote: "主角沉默地坐在屋里" }],
      }],
    },
  };

  components.apiClient.defaults.adapter = async (config) => {
    const url = String(config.url ?? "");
    const method = String(config.method ?? "get").toLowerCase();
    const ok = (data) => ({ data: { success: true, data }, status: 200, statusText: "OK", headers: {}, config });
    if (method === "get" && url.includes("/v1/second-draft/session")) {
      return ok({ pendingSession: makeSession(), undoableReceipts: [] });
    }
    if (method === "post" && url.includes("/v1/second-draft/session/issues/p-focused/verify")) {
      verifyCalls.push(url);
      return ok({
        proposalId: "p-focused",
        novelId: "novel-a9",
        chapterId: "ch-1",
        chapterOrder: 1,
        verifiedContentHash: "h2",
        verifiedExactContentHash: "eh2",
        promptVersion: "novel.editing.issue_semantic_verify@v1",
        provider: "deepseek",
        model: "deepseek-chat",
        cached: true,
        verifiedAt: "2026-12-28T10:05:00.000Z",
        verdict: "partially_addressed",
        confidence: "medium",
        summary: "已增加拍桌动作，但仍缺少对账房的直接质问。",
        evidenceQuote: "主角把账本拍在桌上",
        evidenceQuoteVerified: true,
        remainingGap: "缺少当面质问的台词收口。",
        suggestedNextStep: "建议退回仍需修改后补两句质问对话。",
        advisoryOnly: true,
      });
    }
    if (method === "put" && url.includes("/v1/second-draft/session")) {
      if (failPut) {
        failPut = false;
        return { data: { success: false, error: "update rejected" }, status: 200, statusText: "OK", headers: {}, config };
      }
      const body = typeof config.data === "string" ? JSON.parse(config.data) : config.data;
      Object.assign(statuses, body.proposalStatuses ?? {});
      return ok(makeSession());
    }
    if (method === "get" && url.includes("/review-tasks/task-fr-1")) {
      return ok(reviewTask);
    }
    if (method === "get" && url.includes("/review-tasks")) {
      return ok([reviewTask]);
    }
    if (method === "post" && url.includes("/v1/second-draft/session/issues")) {
      const body = typeof config.data === "string" ? JSON.parse(config.data) : config.data;
      enqueueCalls.push(body);
      return ok({ session: makeSession(), proposal: makeSession().plan.proposals[0], deduplicated: false });
    }
    if (method === "put" && url.includes("/dispositions")) {
      return ok(reviewTask);
    }
    return ok({});
  };

  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false, gcTime: 0 } },
  });
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const chapter = {
    id: "ch-1",
    order: 1,
    title: "第一章",
    content: "主角把账本拍在桌上。",
    wordCount: 10,
    status: "completed",
    updatedAt: "2026-12-28T10:00:00.000Z",
    qualityDebt: null,
  };

  try {

  await act(async () => {
    root.render(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(components.SecondDraftSection, {
          novelId: "novel-a9",
          chapters: [chapter],
          maxReadableChapterOrder: 1,
        }),
      ),
    );
  });
  await flushUi(act, 4);

  assert.match(host.textContent ?? "", /来自专项审查/);

  // 1. Trigger A9 semantic check
  const verifyBtn = [...host.querySelectorAll("button")].find((b) => (b.textContent ?? "").includes("AI 语义核验"));
  assert.ok(verifyBtn, "A9 semantic verification button should render");
  await act(async () => { verifyBtn.click(); });
  await flushUi(act, 3);

  assert.equal(verifyCalls.length, 1);
  const verifyCard = host.querySelector('[data-issue-semantic-verification="p-focused"]');
  assert.ok(verifyCard, "advisory verification card should render");
  assert.match(verifyCard.textContent ?? "", /部分改善/);
  assert.match(verifyCard.textContent ?? "", /已复用缓存/);
  assert.match(verifyCard.textContent ?? "", /仅供核验参考/);
  assert.equal(statuses["p-focused"], "modified_unverified", "semantic check must never auto-close issue");

  // 1b. Subsequent chapter prose edit (chapter.updatedAt advances) MUST invalidate the stale verification card
  await act(async () => {
    root.render(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(components.SecondDraftSection, {
          novelId: "novel-a9",
          chapters: [{ ...chapter, content: "主角把账本拍在桌上，当场质问账房。", updatedAt: "2026-12-28T10:12:00.000Z" }],
          maxReadableChapterOrder: 1,
        }),
      ),
    );
  });
  await flushUi(act, 3);
  assert.equal(
    host.querySelector('[data-issue-semantic-verification="p-focused"]'),
    null,
    "stale semantic verification card must clear after chapter prose is edited",
  );

  // 2. Trigger 「仍需修改」— first fail (must NOT show success toast), then succeed
  const reopenBtn = [...host.querySelectorAll("button")].find((b) => (b.textContent ?? "").includes("仍需修改"));
  assert.ok(reopenBtn, "Still Needs Revision button should render on modified_unverified issue");
  failPut = true;
  await act(async () => { reopenBtn.click(); });
  await flushUi(act, 3);
  assert.equal(statuses["p-focused"], "modified_unverified");
  assert.equal(toastSuccesses.length, 0, "failed reopen must not show false success toast");
  assert.ok(toastErrors.length > 0);

  const reopenBtn2 = [...host.querySelectorAll("button")].find((b) => (b.textContent ?? "").includes("仍需修改"));
  await act(async () => { reopenBtn2.click(); });
  await flushUi(act, 3);
  assert.equal(statuses["p-focused"], "pending");
  assert.ok(toastSuccesses.some((m) => m.includes("待修队列")));

  // 3. ManuscriptReviewPanel: click 「加入精修清单」 on focused review finding group
  await act(async () => {
    root.render(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(components.ManuscriptReviewPanel, {
          novelId: "novel-a9",
          sourcePage: "studio",
        }),
      ),
    );
  });
  await flushUi(act, 4);

  const enqueueBtn = [...host.querySelectorAll("button")].find((b) => (b.textContent ?? "").includes("加入精修清单"));
  assert.ok(enqueueBtn, "ManuscriptReviewPanel finding group should expose Add to Revision Plan button");
  await act(async () => { enqueueBtn.click(); });
  await flushUi(act, 3);
  assert.equal(enqueueCalls.length, 1);
  assert.equal(enqueueCalls[0].source, "focused_review");
  assert.equal(enqueueCalls[0].chapterOrder, 1);
  assert.equal(enqueueCalls[0].targetQuote, "主角沉默地坐在屋里");
  assert.ok(toastSuccesses.some((m) => m.includes("全书精修清单")));
  } finally {
    await act(async () => root.unmount());
    host.remove();
    queryClient.clear();
  }
});
