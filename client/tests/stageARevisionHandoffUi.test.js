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
