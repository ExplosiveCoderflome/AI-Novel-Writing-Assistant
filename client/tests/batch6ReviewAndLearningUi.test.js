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
  const retroPayloads = [];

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
    if (url.endsWith("/v1/learning/retrospectives") && method === "GET") {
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
          dimensions: [{
            dimension: "opening_conflict",
            referenceApproach: "开篇直入危机",
            targetApproach: "先铺环境氛围",
            reasonForDifference: "题材预期不同",
            applicableConditions: ["连载前三章需要强留存"],
            suggestedAdjustment: "适度提前异常事件",
          }],
          doNotCopyGuardrails: ["不照搬人名"],
          suggestedLessons: [{
            lessonId: "comp-lesson-1",
            dimension: "plot",
            title: "前置异常信号",
            ruleStatement: "首章前五百字尽量出现明确异常事件。",
            scope: "book",
            rationale: "增强开篇抓力",
          }],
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
    if (url.endsWith("/v1/learning/post-revision-recheck")) {
      const recheck = {
        id: "recheck-1",
        novelId: "n1",
        sessionType: "post_revision_recheck",
        status: "completed",
        sourceType: null,
        sourceRefId: null,
        sourceTitle: null,
        fromChapterOrder: body.fromChapterOrder,
        toChapterOrder: body.toChapterOrder,
        modelKey: "default_route::default_model",
        question: body.originalQuestion,
        result: {
          originalQuestion: body.originalQuestion,
          modelKey: "default_route::default_model",
          fromChapterOrder: body.fromChapterOrder,
          toChapterOrder: body.toChapterOrder,
          overallVerdict: "开篇节奏改善明显",
          improvedItems: [{
            itemId: "imp-1",
            title: "动作切入更快",
            detail: "第一段即有冲突动作",
            chapterOrder: body.fromChapterOrder,
            beforeQuote: "他坐了很久。",
            beforeQuoteVerified: true,
            afterQuote: "汽笛响起。",
            afterQuoteVerified: false,
          }],
          unresolvedItems: [],
          indeterminateItems: [],
          newRisks: ["节奏加快后需补足环境锚点"],
          suggestedLessons: [{
            lessonId: "recheck-lesson-1",
            dimension: "structure",
            title: "动作开篇配环境锚点",
            ruleStatement: "加快动作切入的同时保留一处空间细节。",
            scope: "book",
            rationale: "避免画面悬空",
          }],
        },
        cancelledAt: null,
        createdAt: "2026-12-26T00:02:00Z",
        updatedAt: "2026-12-26T00:02:00Z",
      };
      sessions = [recheck, ...sessions];
      return ok(recheck);
    }
    if (url.endsWith("/v1/learning/retrospectives") && method === "POST") {
      retroPayloads.push(body);
      const created = {
        id: `retro-${retroPayloads.length}`,
        novelId: "n1",
        sessionId: body.sessionId ?? null,
        chapterOrder: body.chapterOrder ?? null,
        keptWhat: body.keptWhat,
        whyChanged: body.whyChanged,
        outcome: body.outcome,
        outcomeSummary: body.outcomeSummary,
        lessons: (body.lessons ?? []).map((l) => ({ ...l, selected: Boolean(l.selected), promotedRuleId: null })),
        promotedRuleIds: [],
        createdAt: "2026-12-26T00:03:00Z",
        updatedAt: "2026-12-26T00:03:00Z",
      };
      retrospectives = [created, ...retrospectives];
      return ok(created);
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

    const selectTrigger = document.querySelector('[role="combobox"]');
    assert.ok(selectTrigger);
    await act(async () => {
      selectTrigger.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    await flushUi(act);
    const refOption = [...document.querySelectorAll('[role="option"]')].find((el) => el.textContent?.includes("参考书《铁钟》"));
    assert.ok(refOption);
    await act(async () => {
      refOption.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    await flushUi(act);
    const runBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(zhReaderStudio.bookLearning.runComparativeAction));
    assert.ok(runBtn);
    await act(async () => { runBtn.click(); });
    await flushUi(act);
    assert.ok(document.body.textContent?.includes("参考稿开篇更紧凑"));
    assert.ok(document.body.textContent?.includes("连载前三章需要强留存"), "applicableConditions must render");
    assert.ok(document.body.textContent?.includes("前置异常信号"), "comparative suggestedLessons must render");
    const preCancelDraftBtns = [...document.querySelectorAll("button")].filter((b) => b.textContent?.includes(zhReaderStudio.bookLearning.useLessonDraftAction));
    assert.equal(preCancelDraftBtns.length, 1);

    const cancelBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(zhReaderStudio.bookLearning.cancelSessionAction));
    assert.ok(cancelBtn);
    await act(async () => { cancelBtn.click(); });
    await flushUi(act);
    assert.ok(document.body.textContent?.includes(zhReaderStudio.bookLearning.sessionCancelledBadge));
    assert.ok(!document.body.textContent?.includes("前置异常信号"), "cancelled comparative result must stay hidden (NB-47)");

    // Helper to set controlled input/textarea values reliably in React
    const setControlValue = (el, val) => {
      const proto = el.tagName === "TEXTAREA" ? dom.window.HTMLTextAreaElement.prototype : dom.window.HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value").set;
      setter.call(el, val);
      el.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    };

    const getLabeledControl = (labelText) => {
      const label = [...document.querySelectorAll("label")].find((l) => l.textContent?.includes(labelText));
      assert.ok(label, `missing label: ${labelText}`);
      return label.querySelector("input, textarea, select");
    };

    // Saving retrospective WITHOUT any post-revision recheck must NOT bind to cancelled comparative session[0]!
    await act(async () => {
      setControlValue(getLabeledControl(zhReaderStudio.bookLearning.keptWhatLabel), "保留雨声");
      setControlValue(getLabeledControl(zhReaderStudio.bookLearning.whyChangedLabel), "压缩心理说明");
      setControlValue(getLabeledControl(zhReaderStudio.bookLearning.outcomeSummaryLabel), "无复查手动复盘");
    });
    const saveRetroBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(zhReaderStudio.bookLearning.saveRetroAction));
    assert.ok(saveRetroBtn);
    await act(async () => { saveRetroBtn.click(); });
    await flushUi(act);
    assert.equal(retroPayloads.length, 1);
    assert.equal(retroPayloads[0].sessionId, null);
    assert.equal(retroPayloads[0].chapterOrder, null);

    // Run post-revision recheck on chapter 2 -> verify quotes, verification tags, newRisks, and suggestedLessons render
    await act(async () => {
      setControlValue(getLabeledControl(zhReaderStudio.bookLearning.recheckQuestionLabel), "开篇是否拖沓？");
      setControlValue(getLabeledControl(zhReaderStudio.bookLearning.recheckChapterLabel), "2");
      setControlValue(getLabeledControl(zhReaderStudio.bookLearning.beforeTextLabel), "他坐了很久。");
    });
    const recheckBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(zhReaderStudio.bookLearning.runRecheckAction));
    assert.ok(recheckBtn);
    await act(async () => { recheckBtn.click(); });
    await flushUi(act);

    const bodyText = document.body.textContent ?? "";
    assert.ok(bodyText.includes(zhReaderStudio.bookLearning.newRisksHeading), "newRisksHeading must render");
    assert.ok(bodyText.includes("节奏加快后需补足环境锚点"), "newRisks content must render");
    assert.ok(bodyText.includes(zhReaderStudio.bookLearning.quoteVerifiedTag), "quoteVerifiedTag must render");
    assert.ok(bodyText.includes(zhReaderStudio.bookLearning.quoteUnverifiedTag), "quoteUnverifiedTag must render");
    assert.ok(bodyText.includes("他坐了很久。"), "beforeQuote must render");
    assert.ok(bodyText.includes("汽笛响起。"), "afterQuote must render");
    assert.ok(bodyText.includes("动作开篇配环境锚点"), "recheck suggestedLessons must render");

    // Apply suggested lesson draft from active recheck-1 (cancelled comparative result stays hidden per NB-47)
    const useDraftBtns = [...document.querySelectorAll("button")].filter((b) => b.textContent?.includes(zhReaderStudio.bookLearning.useLessonDraftAction));
    assert.equal(useDraftBtns.length, 1);
    await act(async () => {
      useDraftBtns[useDraftBtns.length - 1].click();
      setControlValue(getLabeledControl(zhReaderStudio.bookLearning.recheckChapterLabel), "9");
      setControlValue(getLabeledControl(zhReaderStudio.bookLearning.keptWhatLabel), "保留汽笛声");
      setControlValue(getLabeledControl(zhReaderStudio.bookLearning.whyChangedLabel), "加快开场");
      setControlValue(getLabeledControl(zhReaderStudio.bookLearning.outcomeSummaryLabel), "复查确认改善");
    });
    await act(async () => { saveRetroBtn.click(); });
    await flushUi(act);
    assert.equal(retroPayloads.length, 2);
    assert.equal(retroPayloads[1].sessionId, "recheck-1");
    assert.equal(retroPayloads[1].chapterOrder, 2);
    assert.equal(retroPayloads[1].lessons[0].title, "动作开篇配环境锚点");

    await act(async () => root.unmount());
    qc.clear();
  }
});

test("BookLearningSection preserves active post-revision recheck across comparative study, cancel, and ignores failed/cancelled rechecks", async (t) => {
  const { require, document, dom, components } = await mountEnvironment(t, "http://localhost/", [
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
  components.toast.success = () => "ok";

  const makeRecheckResult = (verdict) => ({
    originalQuestion: "第三章冲突是否清晰？",
    modelKey: "default_route::default_model",
    fromChapterOrder: 3,
    toChapterOrder: 3,
    overallVerdict: verdict,
    improvedItems: [{
      itemId: "imp-reg-1",
      title: "冲突节点更早出现",
      detail: "对话后立即引入阻拦动作",
      chapterOrder: 3,
      beforeQuote: "他在门口站了一会儿。",
      beforeQuoteVerified: true,
      afterQuote: "铁门被猛地撞上。",
      afterQuoteVerified: false,
    }],
    unresolvedItems: [],
    indeterminateItems: [],
    newRisks: ["需要补写人物手部伤势衔接"],
    suggestedLessons: [{
      lessonId: "recheck-reg-lesson-1",
      dimension: "conflict",
      title: "阻拦动作紧接对话",
      ruleStatement: "对峙结尾直接接物理阻拦动作，增强张力。",
      scope: "book",
      rationale: "避免情绪断档",
    }],
  });

  let sessions = [
    {
      id: "recheck-failed-initial",
      novelId: "n1",
      sessionType: "post_revision_recheck",
      status: "failed",
      sourceType: null,
      sourceRefId: null,
      sourceTitle: null,
      fromChapterOrder: 1,
      toChapterOrder: 1,
      modelKey: "default_route::default_model",
      question: "失败的旧复查",
      result: makeRecheckResult("不应展示的失败复查结论"),
      cancelledAt: null,
      createdAt: "2026-12-26T00:02:00Z",
      updatedAt: "2026-12-26T00:02:00Z",
    },
    {
      id: "recheck-cancelled-initial",
      novelId: "n1",
      sessionType: "post_revision_recheck",
      status: "cancelled",
      sourceType: null,
      sourceRefId: null,
      sourceTitle: null,
      fromChapterOrder: 2,
      toChapterOrder: 2,
      modelKey: "default_route::default_model",
      question: "已取消的旧复查",
      result: makeRecheckResult("不应展示的已取消复查结论"),
      cancelledAt: "2026-12-26T00:01:30Z",
      createdAt: "2026-12-26T00:01:00Z",
      updatedAt: "2026-12-26T00:01:30Z",
    },
  ];
  let retrospectives = [];
  const retroPayloads = [];
  let recheckCallCount = 0;

  components.apiClient.defaults.adapter = async (config) => {
    const url = String(config.url ?? "");
    const method = String(config.method ?? "get").toUpperCase();
    const body = typeof config.data === "string" ? JSON.parse(config.data) : config.data;
    const ok = (data) => ({ data: { success: true, data }, status: 200, statusText: "OK", headers: {}, config });

    if (url.endsWith("/v1/learning/sources")) {
      return ok([{ sourceType: "novel", sourceRefId: "ref-2", title: "参考书《暗潮》", chapterCount: 5 }]);
    }
    if (url.endsWith("/v1/learning/sessions")) {
      return ok(sessions);
    }
    if (url.endsWith("/v1/learning/retrospectives") && method === "GET") {
      return ok(retrospectives);
    }
    if (url.endsWith("/v1/learning/post-revision-recheck")) {
      recheckCallCount += 1;
      if (recheckCallCount === 1) {
        const recheck = {
          id: "recheck-active",
          novelId: "n1",
          sessionType: "post_revision_recheck",
          status: "completed",
          sourceType: null,
          sourceRefId: null,
          sourceTitle: null,
          fromChapterOrder: body.fromChapterOrder,
          toChapterOrder: body.toChapterOrder,
          modelKey: "default_route::default_model",
          question: body.originalQuestion,
          result: makeRecheckResult("第三章冲突节奏明显提升"),
          cancelledAt: null,
          createdAt: "2026-12-26T00:03:00Z",
          updatedAt: "2026-12-26T00:03:00Z",
        };
        sessions = [recheck, ...sessions];
        return ok(recheck);
      }
      const failedNext = {
        id: "recheck-failed-next",
        novelId: "n1",
        sessionType: "post_revision_recheck",
        status: "failed",
        sourceType: null,
        sourceRefId: null,
        sourceTitle: null,
        fromChapterOrder: body.fromChapterOrder,
        toChapterOrder: body.toChapterOrder,
        modelKey: "default_route::default_model",
        question: body.originalQuestion,
        result: null,
        cancelledAt: null,
        createdAt: "2026-12-26T00:06:00Z",
        updatedAt: "2026-12-26T00:06:00Z",
      };
      sessions = [failedNext, ...sessions];
      return ok(failedNext);
    }
    if (url.endsWith("/v1/learning/comparative-study")) {
      const comp = {
        id: "comp-after-recheck",
        novelId: "n1",
        sessionType: "comparative_study",
        status: "completed",
        sourceType: "novel",
        sourceRefId: "ref-2",
        sourceTitle: "参考书《暗潮》",
        fromChapterOrder: body.fromChapterOrder,
        toChapterOrder: body.toChapterOrder,
        modelKey: "default_route::default_model",
        question: "对比节奏",
        result: {
          summary: "暗潮第三章信息压缩更紧",
          dimensions: [{
            dimension: "information_density",
            referenceApproach: "只留一条核心线索",
            targetApproach: "并置两条暗线",
            reasonForDifference: "悬疑重心不同",
            applicableConditions: ["中段提速时使用"],
            suggestedAdjustment: "将次要暗线后移",
          }],
          doNotCopyGuardrails: ["不照搬桥段"],
          suggestedLessons: [],
          isolationAudit: {
            referenceSourceType: "novel",
            referenceSourceId: "ref-2",
            referenceReadChapterOrders: [1, 2, 3],
            targetReadChapterOrders: [1, 2, 3],
            maxChapterOrderRead: 3,
            laterChaptersAccessed: false,
            copiedSpanWarnings: [],
            referenceEntityOverlapWarnings: [],
          },
        },
        cancelledAt: null,
        createdAt: "2026-12-26T00:04:00Z",
        updatedAt: "2026-12-26T00:04:00Z",
      };
      sessions = [comp, ...sessions];
      return ok(comp);
    }
    if (url.endsWith("/cancel")) {
      const match = url.match(/\/sessions\/([^/]+)\/cancel$/);
      const targetId = match ? decodeURIComponent(match[1]) : "";
      let updated = null;
      sessions = sessions.map((s) => {
        if (s.id !== targetId) return s;
        updated = { ...s, status: "cancelled", cancelledAt: "2026-12-26T00:05:00Z" };
        return updated;
      });
      if (!updated) {
        throw new Error(`Session not found for cancel: ${targetId}`);
      }
      return ok(updated);
    }
    if (url.endsWith("/v1/learning/retrospectives") && method === "POST") {
      retroPayloads.push(body);
      const created = {
        id: `retro-reg-${retroPayloads.length}`,
        novelId: "n1",
        sessionId: body.sessionId ?? null,
        chapterOrder: body.chapterOrder ?? null,
        keptWhat: body.keptWhat,
        whyChanged: body.whyChanged,
        outcome: body.outcome,
        outcomeSummary: body.outcomeSummary,
        lessons: (body.lessons ?? []).map((l) => ({ ...l, selected: Boolean(l.selected), promotedRuleId: null })),
        promotedRuleIds: [],
        createdAt: "2026-12-26T00:05:30Z",
        updatedAt: "2026-12-26T00:05:30Z",
      };
      retrospectives = [created, ...retrospectives];
      return ok(created);
    }
    throw new Error(`Unexpected call: ${method} ${url}`);
  };

  t.after(() => {
    components.apiClient.defaults.adapter = origAdapter;
    components.toast.success = origToastSuccess;
  });

  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false, gcTime: 0 } } });
  const root = createRoot(document.getElementById("root"));
  await act(async () => {
    root.render(createElement(
      QueryClientProvider,
      { client: qc },
      createElement(components.BookLearningSection, { novelId: "n1", maxReadableChapterOrder: 5 }),
    ));
  });
  await flushUi(act);

  // 1. Pre-existing failed and cancelled rechecks must NOT render
  assert.equal(document.body.textContent?.includes("不应展示的失败复查结论"), false);
  assert.equal(document.body.textContent?.includes("不应展示的已取消复查结论"), false);

  const setControlValue = (el, val) => {
    const proto = el.tagName === "TEXTAREA" ? dom.window.HTMLTextAreaElement.prototype : dom.window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value").set;
    setter.call(el, val);
    el.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  };
  const getLabeledControl = (labelText) => {
    const label = [...document.querySelectorAll("label")].find((l) => l.textContent?.includes(labelText));
    assert.ok(label, `missing label: ${labelText}`);
    return label.querySelector("input, textarea, select");
  };

  // 2. Run post-revision recheck on chapter 3
  await act(async () => {
    setControlValue(getLabeledControl(zhReaderStudio.bookLearning.recheckQuestionLabel), "第三章冲突是否清晰？");
    setControlValue(getLabeledControl(zhReaderStudio.bookLearning.recheckChapterLabel), "3");
    setControlValue(getLabeledControl(zhReaderStudio.bookLearning.beforeTextLabel), "他在门口站了一会儿。");
  });
  const recheckBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(zhReaderStudio.bookLearning.runRecheckAction));
  assert.ok(recheckBtn);
  await act(async () => { recheckBtn.click(); });
  await flushUi(act);

  const assertRecheckVisible = (label) => {
    const text = document.body.textContent ?? "";
    assert.ok(text.includes("第三章冲突节奏明显提升"), `${label}: overallVerdict must render`);
    assert.ok(text.includes(zhReaderStudio.bookLearning.newRisksHeading), `${label}: newRisksHeading must render`);
    assert.ok(text.includes("需要补写人物手部伤势衔接"), `${label}: newRisks content must render`);
    assert.ok(text.includes("他在门口站了一会儿。"), `${label}: beforeQuote must render`);
    assert.ok(text.includes("铁门被猛地撞上。"), `${label}: afterQuote must render`);
    assert.ok(text.includes(zhReaderStudio.bookLearning.quoteVerifiedTag), `${label}: quoteVerifiedTag must render`);
    assert.ok(text.includes(zhReaderStudio.bookLearning.quoteUnverifiedTag), `${label}: quoteUnverifiedTag must render`);
    assert.ok(text.includes("阻拦动作紧接对话"), `${label}: recheck suggestedLessons must render`);
  };
  assertRecheckVisible("after recheck");

  // 3. Run comparative study afterwards (prepended as sessions[0]) -> recheck display must remain intact
  const selectTrigger = document.querySelector('[role="combobox"]');
  assert.ok(selectTrigger);
  await act(async () => {
    selectTrigger.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  await flushUi(act);
  const ref2Option = [...document.querySelectorAll('[role="option"]')].find((el) => el.textContent?.includes("暗潮"));
  assert.ok(ref2Option);
  await act(async () => {
    ref2Option.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  await flushUi(act);
  const runStudyBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(zhReaderStudio.bookLearning.runComparativeAction));
  assert.ok(runStudyBtn);
  await act(async () => { runStudyBtn.click(); });
  await flushUi(act);

  assert.ok(document.body.textContent?.includes("暗潮第三章信息压缩更紧"), "comparative summary must render");
  assertRecheckVisible("after comparative study");

  // 4. Cancel the comparative study -> cancelled badge renders, recheck display remains intact
  const cancelBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(zhReaderStudio.bookLearning.cancelSessionAction));
  assert.ok(cancelBtn);
  await act(async () => { cancelBtn.click(); });
  await flushUi(act);

  assert.ok(document.body.textContent?.includes(zhReaderStudio.bookLearning.sessionCancelledBadge));
  assertRecheckVisible("after cancelling comparative study");

  // 5. Mutate recheckChapterOrder to 7 and save retrospective -> must still bind recheck-active & chapter 3
  const saveRetroBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(zhReaderStudio.bookLearning.saveRetroAction));
  assert.ok(saveRetroBtn);
  await act(async () => {
    setControlValue(getLabeledControl(zhReaderStudio.bookLearning.recheckChapterLabel), "7");
    setControlValue(getLabeledControl(zhReaderStudio.bookLearning.keptWhatLabel), "保留撞门声");
    setControlValue(getLabeledControl(zhReaderStudio.bookLearning.whyChangedLabel), "拉紧第三章冲突");
    setControlValue(getLabeledControl(zhReaderStudio.bookLearning.outcomeSummaryLabel), "对比后复盘仍绑定修后复查");
  });
  await act(async () => { saveRetroBtn.click(); });
  await flushUi(act);

  assert.equal(retroPayloads.length, 1);
  assert.equal(retroPayloads[0].sessionId, "recheck-active");
  assert.equal(retroPayloads[0].chapterOrder, 3);

  // 6. Subsequent failed recheck clears activeRecheckSession -> next retro save sends null sessionId/chapterOrder,
  //    while latestRecheck still falls back only to completed post_revision_recheck (recheck-active)
  await act(async () => { recheckBtn.click(); });
  await flushUi(act);
  assertRecheckVisible("after failed recheck fallback");
  assert.equal(document.body.textContent?.includes("不应展示的失败复查结论"), false);

  await act(async () => {
    setControlValue(getLabeledControl(zhReaderStudio.bookLearning.keptWhatLabel), "保留门锁细节");
    setControlValue(getLabeledControl(zhReaderStudio.bookLearning.whyChangedLabel), "失败复查后手动记录");
    setControlValue(getLabeledControl(zhReaderStudio.bookLearning.outcomeSummaryLabel), "失败复查不绑定会话");
  });
  await act(async () => { saveRetroBtn.click(); });
  await flushUi(act);

  assert.equal(retroPayloads.length, 2);
  assert.equal(retroPayloads[1].sessionId, null);
  assert.equal(retroPayloads[1].chapterOrder, null);

  await act(async () => root.unmount());
  qc.clear();
});

test("PR #677 NB-3: BookLearningSection surfaces failed background comparative study alert and toast", async (t) => {
  const { require, document, dom, components } = await mountEnvironment(t, "http://localhost/", [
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
  const origToastError = components.toast.error;
  const toastErrors = [];
  components.toast.error = (msg) => {
    toastErrors.push(String(msg));
    return "err";
  };

  let sessions = [];
  let failWithoutMessage = false;
  components.apiClient.defaults.adapter = async (config) => {
    const url = String(config.url ?? "");
    const method = String(config.method ?? "get").toUpperCase();
    const ok = (data) => ({ data: { success: true, data }, status: 200, statusText: "OK", headers: {}, config });
    if (url.endsWith("/v1/learning/sources")) {
      return ok([{
        sourceType: "novel",
        sourceRefId: "ref-fail-1",
        title: "参考样书",
        chapterCount: 3,
      }]);
    }
    if (url.endsWith("/v1/learning/retrospectives")) {
      return ok([]);
    }
    if (url.endsWith("/v1/learning/sessions") && method === "GET") {
      return ok(sessions);
    }
    if (url.endsWith("/v1/learning/comparative-study") && method === "POST") {
      const running = {
        id: "comp-fail-1",
        novelId: "n1",
        sessionType: "comparative_study",
        status: "running",
        sourceType: "novel",
        sourceRefId: "ref-fail-1",
        sourceTitle: "参考样书",
        fromChapterOrder: 1,
        toChapterOrder: 2,
        modelKey: "default_route::default_model",
        question: "对比节奏",
        result: null,
        cancelledAt: null,
        createdAt: "2026-12-27T00:00:00Z",
        updatedAt: "2026-12-27T00:00:00Z",
      };
      sessions = [{
        ...running,
        status: "failed",
        ...(failWithoutMessage ? {} : { errorMessage: "模型服务超时，请重试" }),
        updatedAt: "2026-12-27T00:00:02Z",
      }];
      return ok(running);
    }
    throw new Error(`Unexpected request: ${method} ${url}`);
  };
  t.after(() => {
    components.apiClient.defaults.adapter = origAdapter;
    components.toast.error = origToastError;
  });

  const qc = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false, gcTime: 0 },
    },
  });
  const root = createRoot(document.getElementById("root"));
  await act(async () => {
    root.render(createElement(
      QueryClientProvider,
      { client: qc },
      createElement(components.BookLearningSection, { novelId: "n1", maxReadableChapterOrder: 3 }),
    ));
  });
  await flushUi(act);

  const selectTrigger = document.querySelector('[role="combobox"]');
  assert.ok(selectTrigger);
  await act(async () => {
    selectTrigger.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  await flushUi(act);
  const refFailOption = [...document.querySelectorAll('[role="option"]')].find((el) => el.textContent?.includes("参考样书"));
  assert.ok(refFailOption);
  await act(async () => {
    refFailOption.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  await flushUi(act);
  const runBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(zhReaderStudio.bookLearning.runComparativeAction));
  assert.ok(runBtn);
  await act(async () => { runBtn.click(); });
  await flushUi(act, 8);

  const alertEl = document.querySelector("[role='alert']");
  assert.ok(alertEl, "failed comparative study must render role=alert banner");
  assert.ok(alertEl.textContent?.includes(zhReaderStudio.bookLearning.comparativeFailedHeading));
  assert.ok(alertEl.textContent?.includes("模型服务超时，请重试"));
  assert.ok(toastErrors.some((msg) => msg.includes("模型服务超时，请重试")), "toast.error must fire when watched study transitions to failed");

  // Also verify fallback copy when errorMessage is absent
  failWithoutMessage = true;
  toastErrors.length = 0;
  await act(async () => { runBtn.click(); });
  await flushUi(act, 8);

  const fallbackAlert = document.querySelector("[role='alert']");
  assert.ok(fallbackAlert);
  assert.ok(fallbackAlert.textContent?.includes(zhReaderStudio.bookLearning.comparativeFailedFallback));
  assert.ok(toastErrors.some((msg) => msg.includes(zhReaderStudio.bookLearning.comparativeFailedFallback)));

  await act(async () => root.unmount());
  qc.clear();
});

test("Batch 2B: ManuscriptReviewPanel localizes all 7 chapter statuses, surfaces all-insufficient banner without Completed label, and retries insufficient_evidence chapter in zh-CN & en", async (t) => {
  const { require, document, components } = await mountEnvironment(t, "http://localhost/", [
    "export { ManuscriptReviewPanel } from './pages/directorNext/workspace/studio/ManuscriptReviewPanel';",
    "export { apiClient } from './api/client';",
    "export { setLocale } from './i18n';",
  ], { visual: true });

  const { act, createElement } = require("react");
  const { createRoot } = require("react-dom/client");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");

  const origAdapter = components.apiClient.defaults.adapter;
  t.after(() => {
    components.apiClient.defaults.adapter = origAdapter;
  });

  const retryCalls = [];
  const allSevenChaptersTask = {
    id: "task-all-seven",
    novelId: "n-b2b",
    kind: "focused_review",
    status: "insufficient_evidence",
    sourcePage: "studio",
    manuscriptVersion: "v1",
    planFingerprint: "pf-b2b",
    modelKey: "default_route::default_model",
    userRequest: "Check cross-chapter consistency",
    plan: null,
    coverage: {
      totalChapters: 7,
      targetChapters: 6,
      checkedCount: 0,
      uncoveredCount: 1,
      insufficientEvidenceCount: 2,
      failedCount: 1,
      staleCount: 1,
      pendingCount: 2,
      reusedCount: 0,
      completionRatio: 0,
    },
    chapters: [
      { chapterId: "c1", chapterOrder: 1, chapterTitle: "Ch 1", sourceHash: "h1", currentSourceHash: "h1", cacheKey: "k1", status: "pending", isStale: false, reusedFromTaskId: null, attemptCount: 0, errorMessage: null, errorMessageUiMessage: null, checkedAt: null, result: null },
      { chapterId: "c2", chapterOrder: 2, chapterTitle: "Ch 2", sourceHash: "h2", currentSourceHash: "h2", cacheKey: "k2", status: "running", isStale: false, reusedFromTaskId: null, attemptCount: 1, errorMessage: null, errorMessageUiMessage: null, checkedAt: null, result: null },
      { chapterId: "c3", chapterOrder: 3, chapterTitle: "Ch 3", sourceHash: "h3", currentSourceHash: "h3", cacheKey: "k3", status: "checked", isStale: false, reusedFromTaskId: null, attemptCount: 1, errorMessage: null, errorMessageUiMessage: null, checkedAt: "2026-12-27T00:00:00Z", result: null },
      {
        chapterId: "c4",
        chapterOrder: 4,
        chapterTitle: "Ch 4",
        sourceHash: "h4",
        currentSourceHash: "h4",
        cacheKey: "k4",
        status: "insufficient_evidence",
        isStale: false,
        reusedFromTaskId: null,
        attemptCount: 1,
        errorMessage: "模型给出的引句均未能在当前正文中核验命中",
        errorMessageUiMessage: { key: "directorNext:readerStudio.manuscriptReview.quotesAllUnverified" },
        checkedAt: "2026-12-27T00:00:00Z",
        result: null,
      },
      {
        chapterId: "c5",
        chapterOrder: 5,
        chapterTitle: "Ch 5",
        sourceHash: "h5",
        currentSourceHash: "h5",
        cacheKey: "k5",
        status: "failed",
        isStale: false,
        reusedFromTaskId: null,
        attemptCount: 1,
        errorMessage: "单章检查失败",
        errorMessageUiMessage: { key: "directorNext:readerStudio.manuscriptReview.chapterCheckFailed" },
        checkedAt: null,
        result: null,
      },
      {
        chapterId: "c6",
        chapterOrder: 6,
        chapterTitle: "Ch 6",
        sourceHash: "h6",
        currentSourceHash: "h6-new",
        cacheKey: "k6",
        status: "stale",
        isStale: true,
        reusedFromTaskId: null,
        attemptCount: 1,
        errorMessage: "该章或相邻章节已更新，原有审查结果已过期，需复查",
        errorMessageUiMessage: { key: "directorNext:readerStudio.manuscriptReview.chapterStaleNotice" },
        checkedAt: "2026-12-27T00:00:00Z",
        result: null,
      },
      {
        chapterId: "c7",
        chapterOrder: 7,
        chapterTitle: "Ch 7",
        sourceHash: "h7",
        currentSourceHash: "h7",
        cacheKey: "k7",
        status: "uncovered",
        isStale: false,
        reusedFromTaskId: null,
        attemptCount: 0,
        errorMessage: "章节正文缺失或已清空",
        errorMessageUiMessage: { key: "directorNext:readerStudio.manuscriptReview.chapterContentMissing" },
        checkedAt: null,
        result: null,
      },
    ],
    focusedSummary: {
      kind: "focused_review",
      outcome: "insufficient_evidence",
      conclusion: "本次专项审查目标范围内共 7 章，已检查 0 章（证据不足 2 / 未覆盖 1 / 过期 1），未能形成有效的跨章结论。",
      conclusionUiMessage: {
        key: "directorNext:readerStudio.manuscriptReview.focusedAllInsufficientConclusion",
        params: { total: 7, insufficient: 2, uncovered: 1, stale: 1 },
      },
      coverageNote: "已检查 0 章，未能形成审查结论（未覆盖 1 / 证据不足 2 / 失败 1 / 过期 1）。",
      coverageNoteUiMessage: {
        key: "directorNext:readerStudio.manuscriptReview.coverageNoteZeroChecked",
        params: { uncovered: 1, insufficient: 2, failed: 1, stale: 1 },
      },
      groups: [],
      checkedChapterOrders: [],
      uncoveredChapterOrders: [7],
      insufficientChapterOrders: [4],
      failedChapterOrders: [5],
      staleChapterOrders: [6],
      synthesizedAt: "2026-12-27T00:00:00Z",
    },
    checkupReport: null,
    dispositions: {},
    pendingManualRecovery: false,
    pauseReason: null,
    lastError: "本次专项审查目标范围内共 7 章，已检查 0 章（证据不足 2 / 未覆盖 1 / 过期 1），未能形成有效的跨章结论。",
    lastErrorUiMessage: {
      key: "directorNext:readerStudio.manuscriptReview.focusedAllInsufficientConclusion",
      params: { total: 7, insufficient: 2, uncovered: 1, stale: 1 },
    },
    runEpoch: 1,
    createdAt: "2026-12-27T00:00:00Z",
    updatedAt: "2026-12-27T00:00:00Z",
    startedAt: "2026-12-27T00:00:00Z",
    finishedAt: "2026-12-27T00:00:00Z",
  };

  components.apiClient.defaults.adapter = async (config) => {
    const url = String(config.url ?? "");
    const method = String(config.method ?? "get").toUpperCase();
    const ok = (data) => ({ data: { success: true, data }, status: 200, statusText: "OK", headers: {}, config });
    if (url.endsWith("/v1/review-tasks") && method === "GET") return ok([allSevenChaptersTask]);
    if (url.endsWith("/v1/review-tasks/task-all-seven") && method === "GET") return ok(allSevenChaptersTask);
    if (url.includes("/chapters/") && url.endsWith("/retry") && method === "POST") {
      retryCalls.push(url);
      return ok(allSevenChaptersTask);
    }
    throw new Error(`Unexpected request: ${method} ${url}`);
  };

  const qc = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false, gcTime: 0 },
    },
  });
  const root = createRoot(document.getElementById("root"));

  // Check zh-CN
  await components.setLocale("zh-CN");
  await act(async () => {
    root.render(createElement(
      QueryClientProvider,
      { client: qc },
      createElement(components.ManuscriptReviewPanel, { novelId: "n-b2b", sourcePage: "studio" }),
    ));
  });
  await flushUi(act, 6);

  const details = document.querySelector("details");
  assert.ok(details);
  details.open = true;

  const zhText = document.body.textContent ?? "";
  assert.ok(document.querySelector("[data-insufficient-evidence-banner]"), "must render insufficient evidence banner");
  assert.ok(zhText.includes(zhReaderStudio.manuscriptReview.allInsufficientBannerHeading));
  assert.ok(zhText.includes(zhReaderStudio.manuscriptReview.statusInsufficientEvidence));
  assert.ok(!zhText.includes(`· ${zhReaderStudio.manuscriptReview.statusCompleted}`), "must not show ordinary Completed status");

  for (const labelKey of [
    "chapterStatusPending",
    "chapterStatusRunning",
    "chapterStatusChecked",
    "chapterStatusInsufficientEvidence",
    "chapterStatusFailed",
    "chapterStatusStale",
    "chapterStatusUncovered",
  ]) {
    assert.ok(zhText.includes(zhReaderStudio.manuscriptReview[labelKey]), `zh-CN missing ${labelKey}`);
  }
  assert.doesNotMatch(zhText, /\b(?:insufficient_evidence|no_relevant_signal)\b/, "must not expose raw English enum");

  // Retry button must appear for insufficient_evidence, failed, and stale chapters (3 buttons)
  const retryButtons = [...details.querySelectorAll("button")].filter((b) => (
    b.textContent?.includes(zhReaderStudio.manuscriptReview.retryChapterAction)
  ));
  assert.equal(retryButtons.length, 3, "failed, stale, and insufficient_evidence chapters should each expose retry");
  await act(async () => { retryButtons[0].click(); });
  await flushUi(act, 4);
  assert.ok(retryCalls.some((url) => url.endsWith("/chapters/c4/retry")), "clicking retry on ch 4 must invoke retry API");

  // Check en locale: zero raw enum & zero Chinese leaked from server UiMessage fields
  await components.setLocale("en");
  await act(async () => {
    root.render(createElement(
      QueryClientProvider,
      { client: qc },
      createElement(components.ManuscriptReviewPanel, { novelId: "n-b2b", sourcePage: "studio" }),
    ));
  });
  await flushUi(act, 6);

  const enText = document.body.textContent ?? "";
  assert.ok(enText.includes(enReaderStudio.manuscriptReview.allInsufficientBannerHeading));
  assert.ok(enText.includes(enReaderStudio.manuscriptReview.statusInsufficientEvidence));
  assert.ok(enText.includes(enReaderStudio.manuscriptReview.quotesAllUnverified));
  assert.ok(enText.includes(enReaderStudio.manuscriptReview.chapterStaleNotice));
  assert.ok(enText.includes(enReaderStudio.manuscriptReview.chapterContentMissing));
  assert.doesNotMatch(enText, /\binsufficient_evidence\b/, "en locale must not expose raw insufficient_evidence enum");
  assert.doesNotMatch(enText, /[\u4e00-\u9fff]/, "en locale must not leak Chinese from localized UiMessage fields");

  await act(async () => root.unmount());
  qc.clear();
});

test("Batch 2B: ManuscriptReviewPanel renders all-insufficient full_book_checkup honestly in zh-CN & en with all 5 dimNoCheckedEvidence summaries", async (t) => {
  const { require, document, components } = await mountEnvironment(t, "http://localhost/", [
    "export { ManuscriptReviewPanel } from './pages/directorNext/workspace/studio/ManuscriptReviewPanel';",
    "export { apiClient } from './api/client';",
    "export { setLocale } from './i18n';",
  ], { visual: true });

  const { act, createElement } = require("react");
  const { createRoot } = require("react-dom/client");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");

  const origAdapter = components.apiClient.defaults.adapter;
  t.after(() => {
    components.apiClient.defaults.adapter = origAdapter;
  });

  const checkupAllInsufficientTask = {
    id: "task-checkup-ins",
    novelId: "n-b2b-checkup",
    kind: "full_book_checkup",
    status: "insufficient_evidence",
    sourcePage: "studio",
    manuscriptVersion: "v1",
    planFingerprint: "pf-checkup",
    modelKey: "default_route::default_model",
    userRequest: null,
    plan: null,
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
    chapters: [1, 2, 3].map((order) => ({
      chapterId: `cc-${order}`,
      chapterOrder: order,
      chapterTitle: `Ch ${order}`,
      sourceHash: `hc-${order}`,
      currentSourceHash: `hc-${order}`,
      cacheKey: `kc-${order}`,
      status: "insufficient_evidence",
      isStale: false,
      reusedFromTaskId: null,
      attemptCount: 1,
      errorMessage: "证据不足",
      errorMessageUiMessage: { key: "directorNext:readerStudio.manuscriptReview.chapterStatusInsufficientEvidence" },
      checkedAt: "2026-12-27T00:00:00Z",
      result: null,
    })),
    focusedSummary: null,
    checkupReport: {
      kind: "full_book_checkup",
      outcome: "insufficient_evidence",
      overallHealthSummary: "本次全书体检目标范围内共 3 章，已检查 0 章（证据不足 3 / 未覆盖 0 / 过期 0），未能形成有效的体检结论。",
      overallHealthSummaryUiMessage: {
        key: "directorNext:readerStudio.manuscriptReview.checkupAllInsufficientSummary",
        params: { total: 3, insufficient: 3, uncovered: 0, stale: 0 },
      },
      coverageNote: "已检查 0 章，未能形成审查结论（未覆盖 0 / 证据不足 3 / 失败 0 / 过期 0）。",
      coverageNoteUiMessage: {
        key: "directorNext:readerStudio.manuscriptReview.coverageNoteZeroChecked",
        params: { uncovered: 0, insufficient: 3, failed: 0, stale: 0 },
      },
      dimensions: [
        "character_motivation_voice",
        "time_and_space",
        "setting_and_resources",
        "foreshadowing_and_promises",
        "pacing_and_ending_payoff",
      ].map((dimension) => ({
        dimension,
        status: "insufficient_evidence",
        summary: "暂无已检查章节证据。",
        summaryUiMessage: { key: "directorNext:readerStudio.manuscriptReview.dimNoCheckedEvidence" },
        issueCount: 0,
        chapterOrders: [],
      })),
      topPriorities: [],
      checkedChapterOrders: [],
      uncoveredChapterOrders: [],
      insufficientChapterOrders: [1, 2, 3],
      failedChapterOrders: [],
      staleChapterOrders: [],
      synthesizedAt: "2026-12-27T00:00:00Z",
    },
    dispositions: {},
    pendingManualRecovery: false,
    pauseReason: null,
    lastError: "本次全书体检目标范围内共 3 章，已检查 0 章（证据不足 3 / 未覆盖 0 / 过期 0），未能形成有效的体检结论。",
    lastErrorUiMessage: {
      key: "directorNext:readerStudio.manuscriptReview.checkupAllInsufficientSummary",
      params: { total: 3, insufficient: 3, uncovered: 0, stale: 0 },
    },
    runEpoch: 1,
    createdAt: "2026-12-27T00:00:00Z",
    updatedAt: "2026-12-27T00:00:00Z",
    startedAt: "2026-12-27T00:00:00Z",
    finishedAt: "2026-12-27T00:00:00Z",
  };

  components.apiClient.defaults.adapter = async (config) => {
    const url = String(config.url ?? "");
    const method = String(config.method ?? "get").toUpperCase();
    const ok = (data) => ({ data: { success: true, data }, status: 200, statusText: "OK", headers: {}, config });
    if (url.endsWith("/v1/review-tasks") && method === "GET") return ok([checkupAllInsufficientTask]);
    if (url.endsWith("/v1/review-tasks/task-checkup-ins") && method === "GET") return ok(checkupAllInsufficientTask);
    throw new Error(`Unexpected request: ${method} ${url}`);
  };

  const qc = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false, gcTime: 0 },
    },
  });
  const root = createRoot(document.getElementById("root"));

  await components.setLocale("zh-CN");
  await act(async () => {
    root.render(createElement(
      QueryClientProvider,
      { client: qc },
      createElement(components.ManuscriptReviewPanel, { novelId: "n-b2b-checkup", sourcePage: "studio" }),
    ));
  });
  await flushUi(act, 6);

  const zhText = document.body.textContent ?? "";
  assert.ok(document.querySelector("[data-insufficient-evidence-banner]"));
  assert.ok(!zhText.includes(`· ${zhReaderStudio.manuscriptReview.statusCompleted}`));
  assert.ok(zhText.includes(zhReaderStudio.manuscriptReview.statusInsufficientEvidence));
  const zhDimMatches = zhText.split(zhReaderStudio.manuscriptReview.dimNoCheckedEvidence).length - 1;
  assert.equal(zhDimMatches, 5, "all 5 checkup dimensions must show localized dimNoCheckedEvidence in zh-CN");

  await components.setLocale("en");
  await act(async () => {
    root.render(createElement(
      QueryClientProvider,
      { client: qc },
      createElement(components.ManuscriptReviewPanel, { novelId: "n-b2b-checkup", sourcePage: "studio" }),
    ));
  });
  await flushUi(act, 6);

  const enText = document.body.textContent ?? "";
  assert.ok(document.querySelector("[data-insufficient-evidence-banner]"));
  assert.ok(!enText.includes(`· ${enReaderStudio.manuscriptReview.statusCompleted}`));
  assert.ok(enText.includes(enReaderStudio.manuscriptReview.statusInsufficientEvidence));
  const enDimMatches = enText.split(enReaderStudio.manuscriptReview.dimNoCheckedEvidence).length - 1;
  assert.equal(enDimMatches, 5, "all 5 checkup dimensions must show localized dimNoCheckedEvidence in en");
  assert.doesNotMatch(enText, /\binsufficient_evidence\b/);
  assert.doesNotMatch(enText, /[\u4e00-\u9fff]/, "en locale must not leak Chinese in full_book_checkup view");

  await act(async () => root.unmount());
  qc.clear();
});
