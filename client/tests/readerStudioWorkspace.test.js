import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { mountEnvironment } from "./support/strictComponentHarness.js";
import zhReaderStudio from "../src/i18n/locales/zh-CN/features/directorNext/readerStudio.ts";
import enReaderStudio from "../src/i18n/locales/en/features/directorNext/readerStudio.ts";
import zhModelManagement from "../src/i18n/locales/zh-CN/features/settingsPages/modelManagement.ts";
import enModelManagement from "../src/i18n/locales/en/features/settingsPages/modelManagement.ts";
import zhBookOverview from "../src/i18n/locales/zh-CN/features/directorNext/bookOverview.ts";
import enBookOverview from "../src/i18n/locales/en/features/directorNext/bookOverview.ts";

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

test("readerStudio zh-CN and en locale bundles have identical key parity and author-facing copy", () => {
  const zhKeys = collectLeafKeys(zhReaderStudio);
  const enKeys = collectLeafKeys(enReaderStudio);
  assert.deepEqual(zhKeys, enKeys, "zh-CN and en readerStudio keys must match 1:1");
  assert.ok(zhKeys.length >= 40);

  // Author-facing copy guard: no internal implementation jargon like PromptAsset/SQLite/F4/v1.0
  const allZhText = JSON.stringify(zhReaderStudio);
  assert.doesNotMatch(allZhText, /PromptAsset|SQLite|Prisma|F[0-5]|v1\.0/i);
});

test("NovelWorkspace mounts reader_studio lazily with zero nested card bloat and wires D1/D2/D3/D7 APIs", () => {
  const workspaceSrc = read("../src/pages/directorNext/workspace/NovelWorkspace.tsx");
  const directorySrc = read("../src/pages/directorNext/workspace/ResourceDirectory.tsx");
  const apiSrc = read("../src/api/novel/v1Studio.ts");
  const viewSrc = read("../src/pages/directorNext/workspace/studio/ReaderAndRevisionStudioView.tsx");
  const readerSrc = read("../src/pages/directorNext/workspace/studio/ReaderCurveSection.tsx");
  const secondDraftSrc = read("../src/pages/directorNext/workspace/studio/SecondDraftSection.tsx");
  const prefsSrc = read("../src/pages/directorNext/workspace/studio/AuthorPreferenceSection.tsx");

  assert.match(workspaceSrc, /ReaderAndRevisionStudioView/);
  assert.match(workspaceSrc, /selected\.kind === "reader_studio"/);
  assert.match(directorySrc, /kind: "reader_studio"/);

  assert.match(apiSrc, /\/novels\/\$\{novelId\}\/v1\/understanding/);
  assert.match(apiSrc, /\/novels\/\$\{novelId\}\/v1\/reader\/cold-read/);
  assert.match(apiSrc, /\/novels\/\$\{novelId\}\/v1\/preferences/);
  assert.match(apiSrc, /\/novels\/\$\{novelId\}\/v1\/second-draft\/plan/);
  assert.match(apiSrc, /\/novels\/\$\{novelId\}\/v1\/second-draft\/apply/);
  assert.match(apiSrc, /\/novels\/\$\{novelId\}\/v1\/second-draft\/undo/);
  assert.match(apiSrc, /\/safe-rewrite-preview/);

  assert.match(viewSrc, /getNovelConfirmedUnderstanding/);
  assert.match(readerSrc, /runNovelIndependentReader/);
  assert.match(readerSrc, /result\.disclaimer/);
  assert.match(readerSrc, /onHandoffToBookEdit/);
  assert.match(secondDraftSrc, /applyNovelSecondDraftProposals/);
  assert.match(secondDraftSrc, /undoNovelSecondDraftReceipt/);
  assert.match(secondDraftSrc, /SafeChapterRewriteBox/);
  assert.match(prefsSrc, /confirmNovelAuthorPreference/);
  assert.match(prefsSrc, /revokeNovelAuthorPreference/);

  // D5 Story Branching & D7 Safe Whole-Chapter Rewrite UI wiring
  const safeRewriteSrc = read("../src/pages/directorNext/workspace/studio/SafeChapterRewriteBox.tsx");
  const branchingSrc = read("../src/pages/directorNext/workspace/studio/StoryBranchingSection.tsx");
  assert.match(viewSrc, /StoryBranchingSection/);
  assert.match(viewSrc, /activeTab === "branching"/);
  assert.match(apiSrc, /\/novels\/\$\{novelId\}\/v1\/branching\/explore/);
  assert.match(apiSrc, /\/novels\/\$\{novelId\}\/v1\/branching\/preview-merge/);
  assert.match(apiSrc, /\/novels\/\$\{novelId\}\/v1\/branching\/merge/);
  assert.match(safeRewriteSrc, /previewSafeWholeChapterRewrite/);
  assert.match(safeRewriteSrc, /undoNovelSecondDraftReceipt/);
  assert.match(branchingSrc, /exploreNovelStoryBranches/);
  assert.match(branchingSrc, /previewNovelStoryBranchMerge/);
  assert.match(branchingSrc, /mergeNovelStoryBranchScene/);
  assert.match(viewSrc, /visitedTabs/, "inactive tabs must stay mounted so second-draft plan and undo receipt survive tab switches");
  assert.match(viewSrc, /hidden=\{activeTab !== "second_draft"\}/);
});

test("F5 ModelRoutePreflightBadge and settings API wire preflight check with 1:1 zh/en i18n", () => {
  const zhPreflightKeys = collectLeafKeys(zhModelManagement.routePreflight);
  const enPreflightKeys = collectLeafKeys(enModelManagement.routePreflight);
  assert.deepEqual(zhPreflightKeys, enPreflightKeys, "zh-CN and en routePreflight keys must match 1:1");
  assert.ok(zhPreflightKeys.length >= 15);

  const settingsApiSrc = read("../src/api/settings.ts");
  const preflightBadgeSrc = read("../src/pages/settings/models/routes/ModelRoutePreflightBadge.tsx");
  const modelRoutesPageSrc = read("../src/pages/settings/ModelRoutesPage.tsx");

  assert.match(settingsApiSrc, /\/llm\/model-routes\/preflight/);
  assert.match(preflightBadgeSrc, /preflightModelRoute/);
  assert.match(preflightBadgeSrc, /modelManagement\.routePreflight\.summaryLine/);
  assert.match(modelRoutesPageSrc, /ModelRoutePreflightBadge/);
});

test("R3 BeginnerAuthorFocusStrip and #646 ApprovalPreference scope notice are wired cleanly with 1:1 i18n", () => {
  const zhFocusKeys = collectLeafKeys(zhBookOverview.focusStrip);
  const enFocusKeys = collectLeafKeys(enBookOverview.focusStrip);
  assert.deepEqual(zhFocusKeys, enFocusKeys, "zh-CN and en bookOverview.focusStrip keys must match 1:1");
  assert.ok(zhFocusKeys.length >= 10);

  const overviewSrc = read("../src/pages/directorNext/workspace/assets/BookOverviewDetail.tsx");
  const focusStripSrc = read("../src/pages/directorNext/workspace/assets/BeginnerAuthorFocusStrip.tsx");
  const approvalCardSrc = read("../src/pages/settings/AutoDirectorApprovalPreferenceCard.tsx");

  assert.match(overviewSrc, /BeginnerAuthorFocusStrip/);
  assert.match(focusStripSrc, /kind: "production_flow"/);
  assert.match(focusStripSrc, /kind: "reader_studio"/);
  assert.match(focusStripSrc, /onHandoffToBookEdit/);
  assert.match(approvalCardSrc, /approvalPreferencesScopeNote/);
  assert.doesNotMatch(approvalCardSrc, /"收起审批授权偏好"/);
});

async function flushUi(act, rounds = 4) {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

test("ReaderStudio interactive regressions: preview query guard, blockedItems undo feedback, cache invalidation, and tab keep-alive", async (t) => {
  const { require, document, dom, components } = await mountEnvironment(t, "http://localhost/", [
    "export { AuthorPreferenceSection } from './pages/directorNext/workspace/studio/AuthorPreferenceSection';",
    "export { SecondDraftSection } from './pages/directorNext/workspace/studio/SecondDraftSection';",
    "export { SafeChapterRewriteBox } from './pages/directorNext/workspace/studio/SafeChapterRewriteBox';",
    "export { StoryBranchingSection } from './pages/directorNext/workspace/studio/StoryBranchingSection';",
    "export { ReaderAndRevisionStudioView } from './pages/directorNext/workspace/studio/ReaderAndRevisionStudioView';",
    "export { apiClient } from './api/client';",
    "export { toast } from './components/ui/toast';",
    "export { setLocale } from './i18n';",
  ], { visual: true });

  const { act, createElement } = require("react");
  const { createRoot } = require("react-dom/client");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  await components.setLocale("zh-CN");

  const requests = [];
  const toastErrors = [];
  const toastSuccesses = [];
  const origAdapter = components.apiClient.defaults.adapter;
  const origToastError = components.toast.error;
  const origToastSuccess = components.toast.success;

  let undoResponseFactory = () => ({ restoredProposalIds: [], blockedItems: [] });

  components.toast.error = (msg) => {
    toastErrors.push(String(msg));
    return "err";
  };
  components.toast.success = (msg) => {
    toastSuccesses.push(String(msg));
    return "ok";
  };
  components.apiClient.defaults.adapter = async (config) => {
    const url = String(config.url ?? "");
    const method = String(config.method ?? "get").toUpperCase();
    const body = typeof config.data === "string" ? JSON.parse(config.data) : config.data;
    requests.push({ method, url, body });

    const ok = (data) => ({ data: { success: true, data }, status: 200, statusText: "OK", headers: {}, config });
    if (url.endsWith("/v1/understanding")) {
      return ok({
        novelId: "novel-studio-1",
        title: "试读样书",
        whatAuthorWantsToExpress: "现实悬疑",
        desiredReaderExperience: "克制留白",
        absoluteForbiddenRedLines: ["严禁超自然力量"],
        currentStoryPosition: { latestWrittenChapterOrder: 2, openConflictCount: 1, pendingPayoffCount: 1 },
        intentVersion: "v1",
        provenanceSources: ["Novel"],
        missingReasons: [],
      });
    }
    if (url.endsWith("/v1/preferences") && method === "GET") {
      return ok({
        novelId: "novel-studio-1",
        crossBookOptIn: false,
        effectiveRules: [{
          id: "rule-1",
          novelId: "novel-studio-1",
          dimension: "dialogue",
          title: "潜台词优先",
          ruleStatement: "对白减少解释腔",
          scope: "book",
          exceptions: [],
          examples: [],
          active: true,
          crossBookAllowed: false,
          confirmedAt: "2026-12-25T00:00:00Z",
          revokedAt: null,
        }],
        suppressedByExceptionRuleIds: [],
        suppressedByHardConstraintNote: "",
      });
    }
    if (url.endsWith("/v1/second-draft/plan")) {
      return ok({
        planId: "plan-1",
        novelId: "novel-studio-1",
        summary: "发现 2 条可精修建议",
        passesExecuted: ["continuity", "structure", "language"],
        skippedPasses: [],
        rejectedUnverifiedCount: 0,
        createdAt: "2026-12-25T00:00:00Z",
        proposals: [
          {
            proposalId: "p-1",
            pass: "language",
            priority: "p0",
            chapterId: "ch-1",
            chapterOrder: 1,
            chapterTitle: "雨夜旧信",
            sourceContentHash: "h1",
            isWholeChapterRewrite: false,
            targetQuote: "原句一",
            replacementText: "新句一",
            quoteVerified: true,
            quoteOccurrencesCount: 1,
            reason: "更克制",
            dependsOnChapterOrders: [],
            status: "pending",
          },
          {
            proposalId: "p-2",
            pass: "continuity",
            priority: "p1",
            chapterId: "ch-2",
            chapterOrder: 2,
            chapterTitle: "柜台对质",
            sourceContentHash: "h2",
            isWholeChapterRewrite: false,
            targetQuote: "原句二",
            replacementText: "新句二",
            quoteVerified: true,
            quoteOccurrencesCount: 1,
            reason: "衔接前章",
            dependsOnChapterOrders: [],
            status: "pending",
          },
        ],
      });
    }
    if (url.endsWith("/v1/second-draft/apply")) {
      const proposals = body.proposals ?? [];
      return ok({
        appliedIds: proposals.map((p) => p.proposalId),
        skippedIds: [],
        failedItems: [],
        impactedDownstreamChapterCounts: {},
        undoReceipt: {
          receiptId: "rcpt-1",
          novelId: "novel-studio-1",
          snapshotId: "snap-1",
          appliedAt: "2026-12-25T00:00:00Z",
          entries: proposals.map((p) => ({
            proposalId: p.proposalId,
            chapterId: p.chapterId,
            chapterOrder: p.chapterOrder,
            beforeContent: p.targetQuote,
            afterContent: p.replacementText,
            beforeContentHash: `before-${p.proposalId}`,
            afterContentHash: `after-${p.proposalId}`,
          })),
        },
      });
    }
    if (url.endsWith("/v1/second-draft/undo")) {
      return ok(undoResponseFactory(body));
    }
    if (url.includes("/safe-rewrite-preview")) {
      return ok({
        ok: true,
        candidate: {
          candidateId: "rw-1",
          novelId: "novel-studio-1",
          chapterId: "ch-1",
          chapterOrder: 1,
          chapterTitle: "雨夜旧信",
          sourceContentHash: "h1",
          previousContent: "旧正文内容",
          candidateContent: "新重写正文内容",
          reason: "强化主角动作",
          createdAt: "2026-12-25T00:00:00Z",
        },
        proposal: {
          proposalId: "rw-1",
          pass: "structure",
          priority: "p0",
          chapterId: "ch-1",
          chapterOrder: 1,
          chapterTitle: "雨夜旧信",
          sourceContentHash: "h1",
          isWholeChapterRewrite: true,
          targetQuote: "旧正文内容",
          replacementText: "新重写正文内容",
          quoteVerified: true,
          quoteOccurrencesCount: 1,
          reason: "强化主角动作",
          dependsOnChapterOrders: [],
          status: "pending",
        },
      });
    }
    if (url.endsWith("/v1/branching/explore")) {
      return ok({
        sessionId: "sess-1",
        novelId: "novel-studio-1",
        forkAfterChapterOrder: 1,
        forkChapterId: "ch-1",
        baselineChapterHash: "h1",
        authorQuestion: "如果她烧掉旧信会怎样？",
        comparisonSummary: "两条路线对比",
        status: "draft",
        mainlineUntouched: true,
        createdAt: "2026-12-25T00:00:00Z",
        routes: [{
          branchId: "sess-1:route_a",
          routeKey: "route_a",
          label: "路线 A：隐瞒真相",
          summary: "主角烧掉旧信独自调查",
          advantages: ["悬疑张力强"],
          risksAndCosts: ["同伴疏远"],
          requiredEarlierSetups: ["第1章需补动机"],
          futureChapterProjections: [{ chapterOrder: 2, beatSummary: "独自查档" }],
          endingImpact: "高代价和解",
          trialSceneDraft: "火苗舔过信纸边缘。",
        }],
      });
    }
    if (url.endsWith("/v1/branching/preview-merge")) {
      return ok({
        sessionId: "sess-1",
        branchId: "sess-1:route_a",
        mode: "single_trial_scene",
        baselineValid: true,
        prerequisiteWarnings: ["确认前期铺垫"],
        targetChapterOrders: [2],
      });
    }
    if (url.endsWith("/v1/branching/merge")) {
      return ok({
        merged: true,
        snapshotId: "snap-branch-1",
        mergedChapterOrder: 2,
        previousContent: "旧二章正文",
        mergedContent: "火苗舔过信纸边缘。",
        prerequisiteWarnings: [],
      });
    }
    throw new Error(`Unexpected API call: ${method} ${url}`);
  };

  t.after(() => {
    components.apiClient.defaults.adapter = origAdapter;
    components.toast.error = origToastError;
    components.toast.success = origToastSuccess;
  });

  const chapters = [
    { id: "ch-1", order: 1, title: "雨夜旧信", content: "旧正文内容", wordCount: 5, status: "completed", updatedAt: "2026-12-25T00:00:00Z", contentVersion: "v1", qualityDebt: null },
    { id: "ch-2", order: 2, title: "柜台对质", content: "旧二章正文", wordCount: 5, status: "completed", updatedAt: "2026-12-25T00:00:00Z", contentVersion: "v1", qualityDebt: null },
  ];

  const createTestQueryClient = () => new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false, gcTime: 0 },
    },
  });

  // 1. AuthorPreferenceSection: preview=true must NOT query /v1/preferences
  {
    const queryClient = createTestQueryClient();
    const root = createRoot(document.getElementById("root"));
    requests.length = 0;
    await act(async () => {
      root.render(createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(components.AuthorPreferenceSection, { novelId: "novel-studio-1", preview: true }),
      ));
    });
    await flushUi(act);
    assert.equal(requests.filter((r) => r.url.includes("/v1/preferences")).length, 0, "preview mode must disable preferences query");
    await act(async () => root.unmount());
    queryClient.clear();
  }

  // 2. SecondDraftSection: apply invalidates history & prose caches; blocked undo surfaces blockedItems toast & preserves remaining receipt
  {
    const queryClient = createTestQueryClient();
    const invalidatedKeys = [];
    const origInvalidate = queryClient.invalidateQueries.bind(queryClient);
    queryClient.invalidateQueries = async (filters, options) => {
      if (filters?.queryKey) invalidatedKeys.push(JSON.stringify(filters.queryKey));
      return origInvalidate(filters, options);
    };

    const root = createRoot(document.getElementById("root"));
    toastErrors.length = 0;
    await act(async () => {
      root.render(createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(components.SecondDraftSection, {
          novelId: "novel-studio-1",
          chapters,
          maxReadableChapterOrder: 2,
        }),
      ));
    });

    const genBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(zhReaderStudio.secondDraft.generateAction));
    assert.ok(genBtn);
    await act(async () => { genBtn.click(); });
    await flushUi(act);

    const applyBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("采纳所选修改"));
    assert.ok(applyBtn);
    invalidatedKeys.length = 0;
    await act(async () => { applyBtn.click(); });
    await flushUi(act);

    assert.ok(invalidatedKeys.includes(JSON.stringify(["director-book-history", "novel-studio-1"])), "second-draft apply must invalidate history cache");
    assert.ok(invalidatedKeys.includes(JSON.stringify(["director-workspace-chapter-prose", "novel-studio-1"])), "second-draft apply must invalidate chapter prose cache");

    // Trigger batch undo where p-1 restores cleanly and p-2 is blocked due to subsequent manual edit
    undoResponseFactory = () => ({
      restoredProposalIds: ["p-1"],
      blockedItems: [{ proposalId: "p-2", reason: "章节在应用后又发生了新修改" }],
    });
    const undoBatchBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(zhReaderStudio.secondDraft.undoBatch));
    assert.ok(undoBatchBtn, "undo batch button must render after apply");
    invalidatedKeys.length = 0;
    await act(async () => { undoBatchBtn.click(); });
    await flushUi(act);

    assert.ok(toastErrors.some((msg) => msg.includes("章节在应用后又发生了新修改")), "blockedItems reason must be surfaced in error toast");
    assert.ok(invalidatedKeys.includes(JSON.stringify(["director-book-history", "novel-studio-1"])), "undo must invalidate history cache");
    assert.ok(invalidatedKeys.includes(JSON.stringify(["director-workspace-chapter-prose", "novel-studio-1"])), "undo must invalidate chapter prose cache");
    // Remaining blocked item p-2 must stay in undoReceipt so banner stays visible (only restored p-1 removed)
    const remainingUndoBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(zhReaderStudio.secondDraft.undoBatch));
    assert.ok(remainingUndoBtn, "un-restored blocked items must remain in undo receipt");

    await act(async () => root.unmount());
    queryClient.clear();
  }

  // 3. SafeChapterRewriteBox: confirm invalidates history & prose; blocked undo keeps receipt & shows error toast
  {
    const queryClient = createTestQueryClient();
    const invalidatedKeys = [];
    const origInvalidate = queryClient.invalidateQueries.bind(queryClient);
    queryClient.invalidateQueries = async (filters, options) => {
      if (filters?.queryKey) invalidatedKeys.push(JSON.stringify(filters.queryKey));
      return origInvalidate(filters, options);
    };
    const root = createRoot(document.getElementById("root"));
    toastErrors.length = 0;

    await act(async () => {
      root.render(createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(components.SafeChapterRewriteBox, { novelId: "novel-studio-1", chapters }),
      ));
    });

    const textarea = document.querySelector("textarea");
    assert.ok(textarea);
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, "value").set;
      setter.call(textarea, "新重写正文内容");
      textarea.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
    const previewBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(zhReaderStudio.safeRewrite.previewAction));
    assert.ok(previewBtn);
    await act(async () => { previewBtn.click(); });
    await flushUi(act);

    const confirmBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(zhReaderStudio.safeRewrite.confirmAction));
    assert.ok(confirmBtn);
    invalidatedKeys.length = 0;
    await act(async () => { confirmBtn.click(); });
    await flushUi(act);

    assert.ok(invalidatedKeys.includes(JSON.stringify(["director-book-history", "novel-studio-1"])));
    assert.ok(invalidatedKeys.includes(JSON.stringify(["director-workspace-chapter-prose", "novel-studio-1"])));

    undoResponseFactory = () => ({
      restoredProposalIds: [],
      blockedItems: [{ proposalId: "rw-1", reason: "章节已被作者锁定，请先解锁再撤回" }],
    });
    const undoRewriteBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(zhReaderStudio.safeRewrite.undoAction));
    assert.ok(undoRewriteBtn);
    await act(async () => { undoRewriteBtn.click(); });
    await flushUi(act);

    assert.ok(toastErrors.some((msg) => msg.includes("章节已被作者锁定")), "SafeChapterRewriteBox must show blockedItems reason");
    assert.ok(
      [...document.querySelectorAll("button")].some((b) => b.textContent?.includes(zhReaderStudio.safeRewrite.undoAction)),
      "blocked undo must keep undo receipt intact",
    );

    await act(async () => root.unmount());
    queryClient.clear();
  }

  // 4. StoryBranchingSection: confirm merge invalidates history & chapter prose caches
  {
    const queryClient = createTestQueryClient();
    const invalidatedKeys = [];
    const origInvalidate = queryClient.invalidateQueries.bind(queryClient);
    queryClient.invalidateQueries = async (filters, options) => {
      if (filters?.queryKey) invalidatedKeys.push(JSON.stringify(filters.queryKey));
      return origInvalidate(filters, options);
    };
    const root = createRoot(document.getElementById("root"));

    await act(async () => {
      root.render(createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(components.StoryBranchingSection, { novelId: "novel-studio-1", chapters }),
      ));
    });

    const input = document.querySelector("input[type='text']");
    assert.ok(input);
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set;
      setter.call(input, "如果她烧掉旧信会怎样？");
      input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
    const exploreBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(zhReaderStudio.branching.exploreAction));
    assert.ok(exploreBtn);
    await act(async () => { exploreBtn.click(); });
    await flushUi(act);

    const previewMergeBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(zhReaderStudio.branching.previewMergeAction));
    assert.ok(previewMergeBtn);
    await act(async () => { previewMergeBtn.click(); });
    await flushUi(act);

    const confirmMergeBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(zhReaderStudio.branching.confirmMergeAction));
    assert.ok(confirmMergeBtn);
    invalidatedKeys.length = 0;
    await act(async () => { confirmMergeBtn.click(); });
    await flushUi(act);

    assert.ok(invalidatedKeys.includes(JSON.stringify(["director-book-history", "novel-studio-1"])), "branch merge must invalidate history cache");
    assert.ok(invalidatedKeys.includes(JSON.stringify(["director-workspace-chapter-prose", "novel-studio-1"])), "branch merge must invalidate chapter prose cache");

    await act(async () => root.unmount());
    queryClient.clear();
  }

  // 5. ReaderAndRevisionStudioView: switching tabs keeps second_draft mounted with hidden attribute
  {
    const queryClient = createTestQueryClient();
    const root = createRoot(document.getElementById("root"));
    const book = {
      novel: { id: "novel-studio-1", title: "试读样书", estimatedChapterCount: 2, writingLanguage: "zh-CN" },
      chapters,
      materials: { description: "", characterCount: 0, volumeCount: 0, openQualityDebtCount: 0, story: {}, world: null, characters: [], volumes: [] },
      planning: { volumes: [], beatSheets: [] },
      reviewContexts: {},
    };
    await act(async () => {
      root.render(createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(components.ReaderAndRevisionStudioView, { book }),
      ));
    });
    await flushUi(act);

    const secondDraftTab = [...document.querySelectorAll("[role='tab']")].find((el) => el.textContent?.includes(zhReaderStudio.tabs.secondDraft));
    const branchingTab = [...document.querySelectorAll("[role='tab']")].find((el) => el.textContent?.includes(zhReaderStudio.tabs.branching));
    assert.ok(secondDraftTab && branchingTab);
    await act(async () => { secondDraftTab.click(); });
    await flushUi(act);
    const genBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(zhReaderStudio.secondDraft.generateAction));
    assert.ok(genBtn);
    await act(async () => { genBtn.click(); });
    await flushUi(act);
    assert.ok(document.body.textContent?.includes("发现 2 条可精修建议"));

    // Switch away to branching and back -> second-draft plan must still be mounted & preserved!
    await act(async () => { branchingTab.click(); });
    await flushUi(act);
    const hiddenPanels = [...document.querySelectorAll("[role='tabpanel']")].filter((p) => p.hidden);
    assert.ok(hiddenPanels.some((p) => p.textContent?.includes("发现 2 条可精修建议")), "second_draft panel must stay mounted while hidden");

    await act(async () => { secondDraftTab.click(); });
    await flushUi(act);
    assert.ok(document.body.textContent?.includes("发现 2 条可精修建议"));

    await act(async () => root.unmount());
    queryClient.clear();
  }
});

test("PR #677 NB-1: StoryBranchingSection re-previews when changing target chapter and sends matching hash on merge", async (t) => {
  const { require, document, dom, components } = await mountEnvironment(t, "http://localhost/", [
    "export { StoryBranchingSection } from './pages/directorNext/workspace/studio/StoryBranchingSection';",
    "export { apiClient } from './api/client';",
    "export { toast } from './components/ui/toast';",
    "export { setLocale } from './i18n';",
  ], { visual: true });

  const { act, createElement } = require("react");
  const { createRoot } = require("react-dom/client");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  await components.setLocale("zh-CN");

  const previewRequests = [];
  const mergeRequests = [];
  const origAdapter = components.apiClient.defaults.adapter;
  const origToastSuccess = components.toast.success;
  components.toast.success = () => "ok";

  const chapters = [
    { id: "ch-1", order: 1, title: "第一章", content: "第一章正文内容", chapterStatus: "completed", generationState: "approved", updatedAt: "2026-12-27T00:00:00Z" },
    { id: "ch-2", order: 2, title: "第二章", content: "第二章正文内容", chapterStatus: "completed", generationState: "approved", updatedAt: "2026-12-27T00:00:00Z" },
    { id: "ch-3", order: 3, title: "第三章", content: "第三章正文内容", chapterStatus: "completed", generationState: "approved", updatedAt: "2026-12-27T00:00:00Z" },
  ];
  const hashById = { "ch-2": "hash-ch2", "ch-3": "hash-ch3" };
  const orderById = { "ch-2": 2, "ch-3": 3 };

  components.apiClient.defaults.adapter = async (config) => {
    const url = String(config.url ?? "");
    const method = String(config.method ?? "get").toUpperCase();
    const body = typeof config.data === "string" ? JSON.parse(config.data) : config.data;
    const ok = (data) => ({ data: { success: true, data }, status: 200, statusText: "OK", headers: {}, config });
    if (url.endsWith("/v1/branching/explore")) {
      return ok({
        sessionId: "sess-nb1",
        novelId: "novel-nb1",
        forkAfterChapterOrder: 1,
        forkChapterId: "ch-1",
        baselineChapterHash: "hash-ch1",
        authorQuestion: "分叉到第三章测试",
        comparisonSummary: "两条路线对比",
        status: "draft",
        mainlineUntouched: true,
        createdAt: "2026-12-27T00:00:00Z",
        routes: [{
          branchId: "sess-nb1:a",
          routeKey: "a",
          label: "路线 A",
          summary: "摘要",
          advantages: ["优点"],
          risksAndCosts: ["风险"],
          requiredEarlierSetups: [],
          futureChapterProjections: [{ chapterOrder: 2, beatSummary: "推进" }],
          endingImpact: "收束",
          trialSceneDraft: "新试写正文",
        }],
      });
    }
    if (url.endsWith("/v1/branching/preview-merge")) {
      previewRequests.push(body);
      const tid = body.targetChapterId ?? "ch-2";
      return ok({
        sessionId: "sess-nb1",
        branchId: body.branchId,
        mode: body.mode,
        baselineValid: true,
        prerequisiteWarnings: [],
        targetChapterOrders: [orderById[tid]],
        targetChapterId: tid,
        targetChapterOrder: orderById[tid],
        targetChapterHash: hashById[tid],
      });
    }
    if (url.endsWith("/v1/branching/merge")) {
      mergeRequests.push(body);
      return ok({
        merged: true,
        snapshotId: "snap-nb1",
        mergedChapterOrder: orderById[body.targetChapterId],
        previousContent: "旧正文",
        mergedContent: "新试写正文",
        prerequisiteWarnings: [],
      });
    }
    throw new Error(`Unexpected API call: ${method} ${url}`);
  };
  t.after(() => {
    components.apiClient.defaults.adapter = origAdapter;
    components.toast.success = origToastSuccess;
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
      createElement(components.StoryBranchingSection, { novelId: "novel-nb1", chapters }),
    ));
  });
  await flushUi(act);

  // Set fork chapter to ch-1
  const forkSelect = document.querySelector("select");
  assert.ok(forkSelect);
  await act(async () => {
    forkSelect.value = "1";
    forkSelect.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  });
  const input = document.querySelector("input[type='text']");
  assert.ok(input);
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set;
    setter.call(input, "如果推迟到第三章发生？");
    input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
  const exploreBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(zhReaderStudio.branching.exploreAction));
  assert.ok(exploreBtn);
  await act(async () => { exploreBtn.click(); });
  await flushUi(act);

  const previewBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(zhReaderStudio.branching.previewMergeAction));
  assert.ok(previewBtn);
  await act(async () => { previewBtn.click(); });
  await flushUi(act);

  assert.equal(previewRequests.length, 1);
  assert.equal(previewRequests[0].targetChapterId, "ch-2");

  // Select ch-3 in the target chapter dropdown -> must re-preview ch-3
  const selects = [...document.querySelectorAll("select")];
  const targetSelect = selects[1];
  assert.ok(targetSelect, "merge target select must be rendered");
  await act(async () => {
    targetSelect.value = "ch-3";
    targetSelect.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  });
  await flushUi(act);

  assert.equal(previewRequests.length, 2, "changing target chapter must trigger re-preview");
  assert.equal(previewRequests[1].targetChapterId, "ch-3");

  const confirmBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(zhReaderStudio.branching.confirmMergeAction));
  assert.ok(confirmBtn);
  await act(async () => { confirmBtn.click(); });
  await flushUi(act);

  assert.equal(mergeRequests.length, 1);
  assert.equal(mergeRequests[0].targetChapterId, "ch-3");
  assert.equal(mergeRequests[0].expectedTargetChapterHash, "hash-ch3");

  await act(async () => root.unmount());
  qc.clear();
});
