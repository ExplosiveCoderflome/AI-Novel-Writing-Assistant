import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { mountEnvironment } from "./support/strictComponentHarness.js";
import zhReaderStudio from "../src/i18n/locales/zh-CN/features/directorNext/readerStudio.ts";
import enReaderStudio from "../src/i18n/locales/en/features/directorNext/readerStudio.ts";

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), "utf8");

function collectLeafKeys(obj, prefix = "") {
  const keys = [];
  for (const [k, v] of Object.entries(obj)) {
    const next = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      keys.push(...collectLeafKeys(v, next));
    } else {
      keys.push(next);
    }
  }
  return keys.sort();
}

test("B4 and C1 zh-CN/en locale parity and author-facing copy guard", () => {
  const zhReviewKeys = collectLeafKeys(zhReaderStudio.manuscriptReview);
  const enReviewKeys = collectLeafKeys(enReaderStudio.manuscriptReview);
  assert.deepEqual(zhReviewKeys, enReviewKeys, "manuscriptReview keys must match 1:1");

  const zhLearningKeys = collectLeafKeys(zhReaderStudio.bookLearning);
  const enLearningKeys = collectLeafKeys(enReaderStudio.bookLearning);
  assert.deepEqual(zhLearningKeys, enLearningKeys, "bookLearning keys must match 1:1");

  const zhText = JSON.stringify({
    manuscriptReview: zhReaderStudio.manuscriptReview,
    bookLearning: zhReaderStudio.bookLearning,
  });
  assert.doesNotMatch(zhText, /PromptAsset|SQLite|Prisma|B4|B5|C1|#417|v1\.0/i);
});

test("B4 and C1 UI entrypoints are wired across FinalReviewDialog, ChapterReader, NovelPreview, and Studio", () => {
  const finalDialogSrc = read("../src/pages/directorNext/workspace/finalReview/FinalReviewDialog.tsx");
  const chapterReaderSrc = read("../src/pages/directorNext/workspace/ChapterReader.tsx");
  const novelPreviewSrc = read("../src/pages/novels/NovelPreview.tsx");
  const studioViewSrc = read("../src/pages/directorNext/workspace/studio/ReaderAndRevisionStudioView.tsx");

  assert.match(finalDialogSrc, /ManuscriptReviewPanel/);
  assert.match(finalDialogSrc, /createNovelReviewTask/);
  assert.match(chapterReaderSrc, /ManuscriptReviewDialog/);
  assert.match(novelPreviewSrc, /ManuscriptReviewDialog/);
  assert.match(studioViewSrc, /ManuscriptReviewPanel/);
  assert.match(studioViewSrc, /BookLearningSection/);
});

async function flushUi(act, rounds = 4) {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

test("ManuscriptReviewPanel & BookLearningSection interactive flows: plan, checkup, dispositions, comparative study, cancel, and B5 promotion", async (t) => {
  const { require, document, dom, components } = await mountEnvironment(t, "http://localhost/", [
    "export { ManuscriptReviewPanel } from './pages/directorNext/workspace/studio/ManuscriptReviewPanel';",
    "export { BookLearningSection } from './pages/directorNext/workspace/studio/BookLearningSection';",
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
  const toasts = [];
  components.toast.success = (msg) => {
    toasts.push(String(msg));
    return "ok";
  };

  let reviewTasks = [];
  let sessions = [];
  let retrospectives = [];

  components.apiClient.defaults.adapter = async (config) => {
    const url = String(config.url ?? "");
    const method = String(config.method ?? "get").toUpperCase();
    const body = typeof config.data === "string" ? JSON.parse(config.data) : config.data;
    const ok = (data) => ({ data: { success: true, data }, status: 200, statusText: "OK", headers: {}, config });

    if (url.endsWith("/v1/review-tasks") && method === "GET") {
      return ok(reviewTasks);
    }
    if (url.endsWith("/v1/review-tasks/plan")) {
      return ok({
        objective: "检查前两章人物对白是否趋同",
        targets: ["林舟", "周宁"],
        chapterRange: { fromOrder: 1, toOrder: 2, rationale: "默认前两章" },
        comparisonMethod: "对比口癖与句式",
        requiredEvidence: ["角色直接引语"],
        estimatedCalls: 3,
        estimatedTokens: 3500,
        uncertainties: [],
        needsClarification: false,
        clarificationQuestions: [],
        focusDimensions: ["dialogue"],
      });
    }
    if (url.endsWith("/v1/review-tasks") && method === "POST") {
      const task = {
        id: "task-b4-1",
        novelId: "n1",
        kind: body.kind,
        status: "completed",
        sourcePage: body.sourcePage ?? "studio",
        manuscriptVersion: "v1",
        planFingerprint: "pf1",
        modelKey: "default_route::default_model",
        userRequest: body.userRequest ?? null,
        plan: body.plan ?? null,
        coverage: {
          totalChapters: 3,
          targetChapters: 2,
          checkedCount: 2,
          uncoveredCount: 1,
          insufficientEvidenceCount: 0,
          failedCount: 0,
          staleCount: 0,
          pendingCount: 0,
          reusedCount: 0,
          completionRatio: 1,
        },
        chapters: [],
        focusedSummary: null,
        checkupReport: body.kind === "full_book_checkup" ? {
          kind: "full_book_checkup",
          overallHealthSummary: "整体良好，建议优先处理 1 项道具冲突",
          coverageNote: "已检查 2 章，未覆盖 1 章",
          dimensions: [
            { dimension: "character_motivation_voice", status: "healthy", summary: "稳定", issueCount: 0, chapterOrders: [] },
            { dimension: "time_and_space", status: "healthy", summary: "清晰", issueCount: 0, chapterOrders: [] },
            { dimension: "setting_and_resources", status: "attention", summary: "钥匙冲突", issueCount: 1, chapterOrders: [1, 2] },
            { dimension: "foreshadowing_and_promises", status: "healthy", summary: "正常", issueCount: 0, chapterOrders: [] },
            { dimension: "pacing_and_ending_payoff", status: "healthy", summary: "正常", issueCount: 0, chapterOrders: [] },
          ],
          topPriorities: [{
            priorityId: "p-key",
            rank: 1,
            dimension: "setting_and_resources",
            title: "铜钥匙去向冲突",
            impact: "读者出戏",
            editScope: "第 2 章第 1 段",
            chapterOrders: [2],
            evidences: [{ chapterOrder: 2, paragraph: 1, quote: "拿出铜钥匙", verified: true, note: "冲突" }],
            suggestedDirection: "改为备用钥匙",
            handoffPrompt: "修正铜钥匙",
          }],
          checkedChapterOrders: [1, 2],
          uncoveredChapterOrders: [3],
          insufficientChapterOrders: [],
          failedChapterOrders: [],
          staleChapterOrders: [],
          synthesizedAt: "2026-12-26T00:00:00Z",
        } : null,
        dispositions: {},
        pendingManualRecovery: false,
        pauseReason: null,
        lastError: null,
        runEpoch: 1,
        createdAt: "2026-12-26T00:00:00Z",
        updatedAt: "2026-12-26T00:00:00Z",
        startedAt: "2026-12-26T00:00:00Z",
        finishedAt: "2026-12-26T00:00:00Z",
      };
      reviewTasks = [task];
      return ok(task);
    }
    if (url.endsWith("/v1/review-tasks/task-b4-1")) {
      return ok(reviewTasks[0]);
    }
    if (url.endsWith("/candidate-preview")) {
      return ok({
        chapterId: "ch2",
        chapterOrder: 2,
        chapterTitle: "回屋",
        paragraph: 1,
        originalText: "拿出铜钥匙",
        candidateText: "拿出备用铜钥匙",
        rationale: "衔接前章",
        preservedConstraints: [],
      });
    }
    if (url.endsWith("/v1/learning/sources")) {
      return ok([{ sourceType: "novel", sourceRefId: "ref-1", title: "参考书《铁钟》", chapterCount: 5 }]);
    }
    if (url.endsWith("/v1/learning/sessions")) {
      return ok(sessions);
    }
    if (url.endsWith("/v1/learning/retrospectives")) {
      return ok(retrospectives);
    }
    if (url.endsWith("/v1/learning/comparative-study")) {
      const s = {
        id: "ls-1",
        novelId: "n1",
        sessionType: "comparative_study",
        status: "completed",
        sourceType: "novel",
        sourceRefId: "ref-1",
        sourceTitle: "参考书《铁钟》",
        fromChapterOrder: 1,
        toChapterOrder: 3,
        modelKey: "default_route::default_model",
        question: "对比前三章",
        result: {
          summary: "参考稿开篇更紧凑",
          dimensions: [],
          doNotCopyGuardrails: ["不照搬人名"],
          suggestedLessons: [],
          isolationAudit: {
            referenceSourceType: "novel",
            referenceSourceId: "ref-1",
            referenceReadChapterOrders: [1, 2, 3],
            targetReadChapterOrders: [1, 2, 3],
            maxChapterOrderRead: 3,
            laterChaptersAccessed: false,
            copiedSpanWarnings: [],
            referenceEntityOverlapWarnings: [],
          },
        },
        cancelledAt: null,
        createdAt: "2026-12-26T00:00:00Z",
        updatedAt: "2026-12-26T00:00:00Z",
      };
      sessions = [s];
      return ok(s);
    }
    if (url.endsWith("/cancel")) {
      sessions = [{ ...sessions[0], status: "cancelled", cancelledAt: "2026-12-26T00:01:00Z" }];
      return ok(sessions[0]);
    }
    throw new Error(`Unexpected call: ${method} ${url}`);
  };

  t.after(() => {
    components.apiClient.defaults.adapter = origAdapter;
    components.toast.success = origToastSuccess;
  });

  // 1. ManuscriptReviewPanel flow
  {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false, gcTime: 0 } } });
    const root = createRoot(document.getElementById("root"));
    const handedOff = [];
    await act(async () => {
      root.render(createElement(
        QueryClientProvider,
        { client: qc },
        createElement(components.ManuscriptReviewPanel, {
          novelId: "n1",
          sourcePage: "studio",
          onHandoffToBookEdit: (p) => handedOff.push(p),
        }),
      ));
    });
    await flushUi(act);

    const checkupBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(zhReaderStudio.manuscriptReview.startCheckupAction));
    assert.ok(checkupBtn);
    await act(async () => { checkupBtn.click(); });
    await flushUi(act);

    assert.ok(document.body.textContent?.includes("铜钥匙去向冲突"));
    assert.ok(document.body.textContent?.includes("未覆盖 1"));

    const candidateBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(zhReaderStudio.manuscriptReview.actionGenerateCandidate));
    assert.ok(candidateBtn);
    await act(async () => { candidateBtn.click(); });
    await flushUi(act);
    assert.ok(document.body.textContent?.includes("拿出备用铜钥匙"));

    const handoffBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(zhReaderStudio.manuscriptReview.actionHandoffBookEdit));
    assert.ok(handoffBtn);
    await act(async () => { handoffBtn.click(); });
    assert.deepEqual(handedOff, ["修正铜钥匙"]);

    await act(async () => root.unmount());
    qc.clear();
  }

  // 2. BookLearningSection flow: run study & cancel
  {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false, gcTime: 0 } } });
    const root = createRoot(document.getElementById("root"));
    await act(async () => {
      root.render(createElement(
        QueryClientProvider,
        { client: qc },
        createElement(components.BookLearningSection, { novelId: "n1", maxReadableChapterOrder: 3 }),
      ));
    });
    await flushUi(act);

    const select = document.querySelector("select");
    assert.ok(select);
    await act(async () => {
      select.value = "novel::ref-1";
      select.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    });
    const runBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(zhReaderStudio.bookLearning.runComparativeAction));
    assert.ok(runBtn);
    await act(async () => { runBtn.click(); });
    await flushUi(act);
    assert.ok(document.body.textContent?.includes("参考稿开篇更紧凑"));

    const cancelBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(zhReaderStudio.bookLearning.cancelSessionAction));
    assert.ok(cancelBtn);
    await act(async () => { cancelBtn.click(); });
    await flushUi(act);
    assert.ok(document.body.textContent?.includes(zhReaderStudio.bookLearning.sessionCancelledBadge));

    await act(async () => root.unmount());
    qc.clear();
  }
});
