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
  assert.match(apiSrc, /\/novels\/\$\{novelId\}\/v1\/understanding\/goal-change-preview/);
  assert.match(apiSrc, /\/novels\/\$\{novelId\}\/v1\/reader\/cold-read/);
  assert.match(apiSrc, /\/novels\/\$\{novelId\}\/v1\/preferences/);
  assert.match(apiSrc, /\/novels\/\$\{novelId\}\/v1\/second-draft\/session/);
  assert.match(apiSrc, /\/novels\/\$\{novelId\}\/v1\/second-draft\/plan/);
  assert.match(apiSrc, /\/novels\/\$\{novelId\}\/v1\/second-draft\/apply/);
  assert.match(apiSrc, /\/novels\/\$\{novelId\}\/v1\/second-draft\/undo/);
  assert.match(apiSrc, /\/safe-rewrite-preview/);
  assert.match(apiSrc, /\/safe-rewrite-generate/);
  assert.match(secondDraftSrc, /getNovelSecondDraftSession/);
  assert.match(secondDraftSrc, /nextPassAction|jumpToReaderAction/);

  assert.match(viewSrc, /getNovelConfirmedUnderstanding/);
  assert.match(viewSrc, /asOfChapter/);
  assert.match(viewSrc, /previewNovelGoalChangeImpact/);
  assert.match(viewSrc, /queryKey: \["novel-v1-understanding", book\.novel\.id, asOfChapter\]/);
  assert.match(readerSrc, /runNovelIndependentReader/);
  assert.match(readerSrc, /result\.disclaimer/);
  assert.match(readerSrc, /onHandoffToBookEdit/);
  assert.match(secondDraftSrc, /applyNovelSecondDraftProposals/);
  assert.match(secondDraftSrc, /status === "pending" && !excludedIds.has/);
  assert.match(secondDraftSrc, /excludeProposalIds: Array.from\(currentExcluded\)/);
  assert.doesNotMatch(secondDraftSrc, /setExcludedIds\(\(prev\) => \{/);
  assert.match(secondDraftSrc, /setPlan\(null\)/);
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
  assert.match(safeRewriteSrc, /generateSafeWholeChapterRewrite/);
  assert.match(safeRewriteSrc, /undoNovelSecondDraftReceipt/);
  assert.match(branchingSrc, /exploreNovelStoryBranches/);
  assert.doesNotMatch(branchingSrc, /previewNovelStoryBranchMerge/);
  assert.doesNotMatch(branchingSrc, /mergeNovelStoryBranchScene/);
  assert.match(branchingSrc, /readerStudio\.branching\.readOnlyNotice/);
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

test("R3 BeginnerAuthorFocusStrip is wired cleanly with 1:1 i18n", () => {
  const zhFocusKeys = collectLeafKeys(zhBookOverview.focusStrip);
  const enFocusKeys = collectLeafKeys(enBookOverview.focusStrip);
  assert.deepEqual(zhFocusKeys, enFocusKeys, "zh-CN and en bookOverview.focusStrip keys must match 1:1");
  assert.ok(zhFocusKeys.length >= 10);

  const overviewSrc = read("../src/pages/directorNext/workspace/assets/BookOverviewDetail.tsx");
  const focusStripSrc = read("../src/pages/directorNext/workspace/assets/BeginnerAuthorFocusStrip.tsx");

  assert.match(overviewSrc, /BeginnerAuthorFocusStrip/);
  assert.match(focusStripSrc, /kind: "production_flow"/);
  assert.match(focusStripSrc, /kind: "reader_studio"/);
  assert.match(focusStripSrc, /onHandoffToBookEdit/);
});

test("auditions hide identities until a ballot and require a separate, scoped prose confirmation", async (t) => {
  const { require, document, components } = await mountEnvironment(t, "http://localhost/", [
    "export { BlindScenes } from './pages/directorNext/workspace/studio/audition/BlindScenes';",
    "export { SceneAdoption } from './pages/directorNext/workspace/studio/audition/SceneAdoption';",
    "export { apiClient } from './api/client';",
    "export { setLocale } from './i18n';",
  ], { visual: true });
  const { act, createElement: h } = require("react");
  const { createRoot } = require("react-dom/client");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false, gcTime: 0 } } });
  const root = createRoot(document.getElementById("root"));
  const original = components.apiClient.defaults.adapter;
  const votes = [];
  const applied = [];
  const view = { id: "trial", version: "v1", chapterOrder: 3, candidates: ["杯子响了。", "一人付了一半。"] };
  const writer = (model) => ({
    actual: { provider: "hidden-provider", model }, status: "complete", attempts: 1, elapsedMs: 70,
    tokens: { input: 10, output: 15, total: 25 },
  });
  const zh = zhReaderStudio.audition;
  const button = (label) => {
    const found = [...document.querySelectorAll("button")].find((node) => node.textContent.trim() === label);
    assert.ok(found, "Missing button " + label + " in " + document.body.textContent);
    return found;
  };
  const click = async (label) => {
    await act(async () => button(label).click());
    await flushUi(act);
  };
  function render() {
    return act(async () => root.render(h(QueryClientProvider, { client },
      h(components.BlindScenes, { view, onVote: (...args) => votes.push(args) }),
      view.outcome && h(components.SceneAdoption, { novelId: "novel", view, adopt: (command) => applied.push(command) }),
    )));
  }
  try {
    await components.setLocale("zh-CN");
    await render();
    assert.equal(document.querySelectorAll("article").length, 2);
    assert.doesNotMatch(document.body.textContent, /hidden-provider|writer-one|writer-two/);
    assert.equal(button(zh.reveal).disabled, true);
    for (const label of Object.values(zh.ballot)) button(label);
    await click(zh.ballot.b);
    assert.deepEqual(votes, []);
    await click(zh.reveal);
    assert.deepEqual(votes, [["b", ""]]);
    assert.doesNotMatch(document.body.textContent, /hidden-provider/);
    view.outcome = { vote: "b", writers: [writer("writer-two"), writer("writer-one")] };
    await render();
    assert.match(document.querySelector("article").textContent, /writer-two/);
    assert.equal(document.querySelector("fieldset"), null);
    assert.deepEqual(applied, []);
    components.apiClient.defaults.adapter = async (config) => {
      assert.equal(config.url, "/novels/novel/v1/model-auditions/trial/passage");
      return { status: 200, statusText: "OK", headers: {}, config, data: { success: true, data: {
        chapterOrder: 4, chapterId: "next", targetHash: "current", forkHash: "changed",
        changedExcerpt: "更新后的前文", content: "开头。\r\n原文。\r\n尾声。",
      } } };
    };
    await click(zh.compare);
    await click(zh.a);
    const textarea = document.querySelector("textarea");
    await act(async () => {
      textarea.focus();
      textarea.setSelectionRange(4, 7);
      document.dispatchEvent(new document.defaultView.Event("selectionchange"));
    });
    const confirm = zh.confirm.replace("{{order}}", "4");
    assert.equal(button(confirm).disabled, true);
    await act(async () => document.querySelector('input[type="checkbox"]').click());
    assert.deepEqual(applied, []);
    await click(confirm);
    assert.deepEqual(applied, [{
      action: "adopt", id: "trial", version: "v1", confirmed: true, candidate: "a",
      chapterId: "next", targetHash: "current", forkHash: "changed", quote: "原文。", reviewedChangedFork: true,
    }]);
    await act(async () => components.setLocale("en"));
    assert.ok(document.body.textContent.includes(enReaderStudio.audition.ballot.b));
    assert.ok(document.body.textContent.includes(enReaderStudio.audition.reviewed));
  } finally {
    components.apiClient.defaults.adapter = original;
    await act(async () => root.unmount());
    client.clear();
  }
});

test("ordinary reader, editing, preference and branching tasks leave model routing to the server", () => {
  for (const file of ["ReaderCurveSection", "StoryBranchingSection", "SecondDraftSection", "SafeChapterRewriteBox"]) {
    assert.doesNotMatch(read("../src/pages/directorNext/workspace/studio/" + file + ".tsx"), /useLLMStore/);
  }
  assert.doesNotMatch(read("../src/components/chapterEditing/useManualEditPreferenceProposal.ts"), /useLLMStore/);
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
  let sessionUndoableReceipts = [];
  let sessionPending = null;
  const toReceiptSummary = (receipt) => {
    const affectedChapterOrders = [...new Set((receipt.entries ?? []).map((entry) => entry.chapterOrder))].sort((a, b) => a - b);
    return {
      receiptId: receipt.receiptId,
      novelId: receipt.novelId,
      snapshotId: receipt.snapshotId,
      appliedAt: receipt.appliedAt,
      createdAt: receipt.appliedAt,
      chapterCount: affectedChapterOrders.length,
      affectedChapterOrders,
      entries: (receipt.entries ?? []).map((entry) => ({
        proposalId: entry.proposalId,
        chapterId: entry.chapterId,
        chapterOrder: entry.chapterOrder,
        beforeContentHash: entry.beforeContentHash,
        afterContentHash: entry.afterContentHash,
      })),
    };
  };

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
    if (url.endsWith("/v1/second-draft/session") && method === "GET") {
      return ok({
        pendingSession: sessionPending,
        undoableReceipts: sessionUndoableReceipts.map(toReceiptSummary),
      });
    }
    if (url.endsWith("/v1/second-draft/session") && method === "PUT") {
      if (!sessionPending) return ok(null);
      const excludedProposalIds = Array.isArray(body?.excludedProposalIds) ? body.excludedProposalIds : sessionPending.excludedProposalIds;
      const proposalStatuses = { ...sessionPending.proposalStatuses };
      for (const proposal of sessionPending.plan.proposals) {
        if (excludedProposalIds.includes(proposal.proposalId) && proposalStatuses[proposal.proposalId] === "pending") {
          proposalStatuses[proposal.proposalId] = "skipped";
        }
        if (!excludedProposalIds.includes(proposal.proposalId) && proposalStatuses[proposal.proposalId] === "skipped") {
          proposalStatuses[proposal.proposalId] = "pending";
        }
      }
      sessionPending = {
        ...sessionPending,
        excludedProposalIds,
        proposalStatuses,
        plan: {
          ...sessionPending.plan,
          proposals: sessionPending.plan.proposals.map((proposal) => ({
            ...proposal,
            status: proposalStatuses[proposal.proposalId] ?? proposal.status,
          })),
        },
      };
      return ok(sessionPending);
    }
    if (url.endsWith("/v1/second-draft/plan")) {
      const plan = {
        planId: "plan-1",
        novelId: "novel-studio-1",
        summary: "发现 2 条可精修建议",
        passesExecuted: Array.isArray(body?.passes) && body.passes.length ? body.passes : ["continuity", "structure", "language"],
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
      };
      sessionPending = {
        sessionId: "sd-session-1",
        novelId: "novel-studio-1",
        plan,
        excludedProposalIds: [],
        proposalStatuses: Object.fromEntries(plan.proposals.map((item) => [item.proposalId, "pending"])),
        fromChapterOrder: 1,
        toChapterOrder: 2,
        selectedPasses: plan.passesExecuted,
        completedPasses: [],
        nextPassHint: null,
        updatedAt: "2026-12-25T00:00:00Z",
      };
      return ok(plan);
    }
    if (url.endsWith("/v1/second-draft/apply")) {
      const proposals = body.proposals ?? [];
      const undoReceipt = {
        receiptId: `rcpt-${sessionUndoableReceipts.length + 1}`,
        novelId: "novel-studio-1",
        snapshotId: `snap-${sessionUndoableReceipts.length + 1}`,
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
      };
      sessionUndoableReceipts = [undoReceipt, ...sessionUndoableReceipts.filter((item) => item.receiptId !== undoReceipt.receiptId)];
      if (sessionPending) {
        const proposalStatuses = { ...sessionPending.proposalStatuses };
        for (const proposal of proposals) proposalStatuses[proposal.proposalId] = "accepted";
        const completedPasses = Array.from(new Set([...(sessionPending.completedPasses ?? []), ...sessionPending.plan.passesExecuted]));
        const remainingPasses = ["continuity", "structure", "language"].filter((pass) => !completedPasses.includes(pass));
        const allSettled = sessionPending.plan.proposals.every((proposal) => {
          const status = proposalStatuses[proposal.proposalId] ?? proposal.status;
          return status === "accepted" || status === "skipped";
        });
        if (allSettled && remainingPasses.length === 0) {
          sessionPending = null;
        } else {
          sessionPending = {
            ...sessionPending,
            proposalStatuses,
            completedPasses,
            nextPassHint: remainingPasses.length ? remainingPasses : null,
            plan: {
              ...sessionPending.plan,
              proposals: sessionPending.plan.proposals.map((proposal) => ({
                ...proposal,
                status: proposalStatuses[proposal.proposalId] ?? proposal.status,
              })),
            },
          };
        }
      }
      return ok({
        appliedIds: proposals.map((p) => p.proposalId),
        skippedIds: [],
        failedItems: [],
        impactedDownstreamChapterCounts: {},
        undoReceipt,
      });
    }
    if (url.endsWith("/v1/second-draft/undo")) {
      const result = undoResponseFactory(body);
      const receiptId = body?.receipt?.receiptId;
      if (receiptId && Array.isArray(result.restoredProposalIds)) {
        sessionUndoableReceipts = sessionUndoableReceipts
          .map((receipt) => {
            if (receipt.receiptId !== receiptId) return receipt;
            const remaining = receipt.entries.filter((entry) => !result.restoredProposalIds.includes(entry.proposalId));
            return remaining.length > 0 ? { ...receipt, entries: remaining } : null;
          })
          .filter(Boolean);
      }
      return ok(result);
    }
    if (url.includes("/safe-rewrite-preview") || url.includes("/safe-rewrite-generate")) {
      return ok({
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
        impactReport: {
          novelId: "novel-studio-1",
          sourceChapterId: "ch-1",
          sourceChapterOrder: 1,
          previousContentHash: "h1",
          nextContentHash: "h2",
          changeKind: "edit",
          scannedDownstreamChapterCount: 0,
          unchangedDownstreamChapterCount: 0,
          layer1Invalidation: [],
          layer2FactualConflicts: [],
          layer3MotivationReview: [],
          notes: [],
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
    assert.equal(document.body.textContent?.includes("发现 2 条可精修建议"), false, "cleared session must drop the stale plan from the UI");
    assert.ok(document.body.textContent?.includes(zhReaderStudio.secondDraft.batchCompletedHint), "cleared session must show the completed-batch hint");
    const applyReq = requests.filter((r) => r.url.endsWith("/v1/second-draft/apply")).at(-1);
    assert.deepEqual((applyReq?.body?.proposals ?? []).map((item) => item.proposalId).sort(), ["p-1", "p-2"]);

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

  // 4. StoryBranchingSection: read-only route exploration shows readOnlyNotice and hides merge controls
  {
    const queryClient = createTestQueryClient();
    const root = createRoot(document.getElementById("root"));
    requests.length = 0;

    await act(async () => {
      root.render(createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(components.StoryBranchingSection, { novelId: "novel-studio-1", chapters }),
      ));
    });

    assert.ok(document.body.textContent?.includes(zhReaderStudio.branching.readOnlyNotice));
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

    assert.ok(document.body.textContent?.includes("路线 A：隐瞒真相"));
    assert.equal([...document.querySelectorAll("button")].some((b) => b.textContent?.includes(zhReaderStudio.branching.previewMergeAction)), false);
    assert.equal([...document.querySelectorAll("button")].some((b) => b.textContent?.includes(zhReaderStudio.branching.confirmMergeAction)), false);
    assert.equal(requests.some((r) => r.url.includes("/v1/branching/merge")), false);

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
    const moreToolsBtn = [...document.querySelectorAll("button")].find((el) => el.textContent?.includes(zhReaderStudio.tabs.moreToolsShow));
    assert.ok(secondDraftTab && moreToolsBtn);
    await act(async () => { moreToolsBtn.click(); });
    await flushUi(act);
    const branchingTab = [...document.querySelectorAll("[role='tab']")].find((el) => el.textContent?.includes(zhReaderStudio.tabs.branching));
    assert.ok(branchingTab);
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

test("Batch 4 second-draft UI: exclusion badge, pending-only apply, and remaining-item apply", async (t) => {
  const { require, document, components } = await mountEnvironment(t, "http://localhost/", [
    "export { SecondDraftSection } from './pages/directorNext/workspace/studio/SecondDraftSection';",
    "export { apiClient } from './api/client';",
    "export { setLocale } from './i18n';",
  ], { visual: true });

  const { act, createElement } = require("react");
  const { createRoot } = require("react-dom/client");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  await components.setLocale("zh-CN");

  const requests = [];
  const origAdapter = components.apiClient.defaults.adapter;
  let sessionPending = null;
  let sessionUndoableReceipts = [];
  let applyCalls = 0;
  const plan = {
    planId: "plan-partial",
    novelId: "novel-studio-1",
    summary: "发现 2 条可精修建议",
    passesExecuted: ["continuity"],
    skippedPasses: [],
    rejectedUnverifiedCount: 0,
    createdAt: "2026-12-25T00:00:00Z",
    proposals: [
      {
        proposalId: "p-1",
        pass: "continuity",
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
  };

  t.after(() => {
    components.apiClient.defaults.adapter = origAdapter;
  });
  components.apiClient.defaults.adapter = async (config) => {
    const url = String(config.url ?? "");
    const method = String(config.method ?? "get").toUpperCase();
    const body = typeof config.data === "string" ? JSON.parse(config.data) : config.data;
    requests.push({ method, url, body });
    const ok = (data) => ({ data: { success: true, data }, status: 200, statusText: "OK", headers: {}, config });
    if (url.endsWith("/v1/second-draft/session") && method === "GET") {
      return ok({ pendingSession: sessionPending, undoableReceipts: sessionUndoableReceipts });
    }
    if (url.endsWith("/v1/second-draft/session") && method === "PUT") {
      const excludedProposalIds = Array.isArray(body?.excludedProposalIds) ? body.excludedProposalIds : [];
      const proposalStatuses = { ...(sessionPending?.proposalStatuses ?? {}) };
      for (const proposal of plan.proposals) {
        if (excludedProposalIds.includes(proposal.proposalId) && proposalStatuses[proposal.proposalId] === "pending") {
          proposalStatuses[proposal.proposalId] = "skipped";
        }
        if (!excludedProposalIds.includes(proposal.proposalId) && proposalStatuses[proposal.proposalId] === "skipped") {
          proposalStatuses[proposal.proposalId] = "pending";
        }
      }
      sessionPending = {
        sessionId: "sd-session-partial",
        novelId: "novel-studio-1",
        plan: {
          ...plan,
          proposals: plan.proposals.map((proposal) => ({
            ...proposal,
            status: proposalStatuses[proposal.proposalId] ?? proposal.status,
          })),
        },
        excludedProposalIds,
        proposalStatuses,
        fromChapterOrder: 1,
        toChapterOrder: 2,
        selectedPasses: ["continuity"],
        completedPasses: sessionPending?.completedPasses ?? [],
        nextPassHint: sessionPending?.nextPassHint ?? null,
        updatedAt: "2026-12-25T00:00:00Z",
      };
      return ok(sessionPending);
    }
    if (url.endsWith("/v1/second-draft/plan")) {
      sessionPending = {
        sessionId: "sd-session-partial",
        novelId: "novel-studio-1",
        plan,
        excludedProposalIds: [],
        proposalStatuses: { "p-1": "pending", "p-2": "pending" },
        fromChapterOrder: 1,
        toChapterOrder: 2,
        selectedPasses: ["continuity"],
        completedPasses: [],
        nextPassHint: null,
        updatedAt: "2026-12-25T00:00:00Z",
      };
      return ok(plan);
    }
    if (url.endsWith("/v1/second-draft/apply")) {
      applyCalls += 1;
      const proposals = body.proposals ?? [];
      const proposalStatuses = { ...(sessionPending?.proposalStatuses ?? {}) };
      const appliedIds = [];
      const failedItems = [];
      for (const proposal of proposals) {
        if (applyCalls === 1 && proposal.proposalId === "p-2") {
          failedItems.push({ proposalId: "p-2", chapterOrder: 2, reason: "first pass leaves p-2 pending" });
          continue;
        }
        proposalStatuses[proposal.proposalId] = "accepted";
        appliedIds.push(proposal.proposalId);
      }
      sessionPending = {
        ...(sessionPending ?? {}),
        proposalStatuses,
        completedPasses: ["continuity"],
        nextPassHint: ["structure", "language"],
        plan: {
          ...plan,
          proposals: plan.proposals.map((proposal) => ({
            ...proposal,
            status: proposalStatuses[proposal.proposalId] ?? proposal.status,
          })),
        },
      };
      const undoReceipt = {
        receiptId: `rcpt-partial-${sessionUndoableReceipts.length + 1}`,
        novelId: "novel-studio-1",
        snapshotId: `snap-partial-${sessionUndoableReceipts.length + 1}`,
        appliedAt: "2026-12-25T00:00:00Z",
        createdAt: "2026-12-25T00:00:00Z",
        chapterCount: 1,
        affectedChapterOrders: proposals.map((item) => item.chapterOrder),
        entries: proposals.map((item) => ({
          proposalId: item.proposalId,
          chapterId: item.chapterId,
          chapterOrder: item.chapterOrder,
          beforeContentHash: `before-${item.proposalId}`,
          afterContentHash: `after-${item.proposalId}`,
        })),
      };
      sessionUndoableReceipts = [undoReceipt, ...sessionUndoableReceipts];
      return ok({
        appliedIds,
        skippedIds: [],
        failedItems,
        impactedDownstreamChapterCounts: {},
        undoReceipt: {
          ...undoReceipt,
          entries: undoReceipt.entries.map((entry) => ({
            ...entry,
            beforeContent: "before",
            afterContent: "after",
          })),
        },
      });
    }
    throw new Error(`Unexpected API call: ${method} ${url}`);
  };

  const chapters = [
    { id: "ch-1", order: 1, title: "雨夜旧信", content: "旧正文内容", wordCount: 5, status: "completed", updatedAt: "2026-12-25T00:00:00Z", contentVersion: "v1", qualityDebt: null },
    { id: "ch-2", order: 2, title: "柜台对质", content: "旧二章正文", wordCount: 5, status: "completed", updatedAt: "2026-12-25T00:00:00Z", contentVersion: "v1", qualityDebt: null },
  ];
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false, gcTime: 0 } } });
  const root = createRoot(document.getElementById("root"));
  await act(async () => {
    root.render(createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(components.SecondDraftSection, { novelId: "novel-studio-1", chapters, maxReadableChapterOrder: 2 }),
    ));
  });
  await flushUi(act);

  const genBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(zhReaderStudio.secondDraft.generateAction));
  assert.ok(genBtn);
  await act(async () => { genBtn.click(); });
  await flushUi(act);

  const p2Checkbox = [...document.querySelectorAll("label")].find((label) => label.textContent?.includes("柜台对质"))?.querySelector("input");
  assert.ok(p2Checkbox);
  await act(async () => { p2Checkbox.click(); });
  await flushUi(act);
  const p2Label = [...document.querySelectorAll("label")].find((label) => label.textContent?.includes("柜台对质"));
  assert.ok(p2Label?.textContent?.includes(zhReaderStudio.secondDraft.statusSkipped), "excluding an item must immediately show the skipped badge");
  await act(async () => { p2Checkbox.click(); });
  await flushUi(act);
  const p2LabelRestored = [...document.querySelectorAll("label")].find((label) => label.textContent?.includes("柜台对质"));
  assert.ok(p2LabelRestored?.textContent?.includes(zhReaderStudio.secondDraft.statusPending), "re-including an item must immediately restore the pending badge");

  const applyBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("采纳所选修改"));
  assert.ok(applyBtn);
  await act(async () => { applyBtn.click(); });
  await flushUi(act);
  const firstApply = requests.filter((item) => item.url.endsWith("/v1/second-draft/apply")).at(-1);
  assert.deepEqual((firstApply?.body?.proposals ?? []).map((item) => item.proposalId).sort(), ["p-1", "p-2"]);
  assert.ok(document.body.textContent?.includes(zhReaderStudio.secondDraft.statusAccepted), "accepted items must stay visible after partial apply");

  const applyRemaining = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("采纳所选修改"));
  assert.ok(applyRemaining);
  await act(async () => { applyRemaining.click(); });
  await flushUi(act);
  const secondApply = requests.filter((item) => item.url.endsWith("/v1/second-draft/apply")).at(-1);
  assert.deepEqual((secondApply?.body?.proposals ?? []).map((item) => item.proposalId), ["p-2"]);

  await act(async () => root.unmount());
  queryClient.clear();
});

test("Batch 4 second-draft UI: exclusion persist is not issued from a state updater, apply sends exclude ids, and failed persist rolls back", async (t) => {
  const { require, document, components } = await mountEnvironment(t, "http://localhost/", [
    "export { SecondDraftSection } from './pages/directorNext/workspace/studio/SecondDraftSection';",
    "export { apiClient } from './api/client';",
    "export { setLocale } from './i18n';",
    "export { toast } from './components/ui/toast';",
  ], { visual: true });

  const { act, createElement, StrictMode } = require("react");
  const { createRoot } = require("react-dom/client");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  await components.setLocale("zh-CN");

  const requests = [];
  const origAdapter = components.apiClient.defaults.adapter;
  const origToastError = components.toast.error;
  const toastErrors = [];
  let sessionPending = null;
  let failNextPut = false;
  const plan = {
    planId: "plan-exclude-apply",
    novelId: "novel-studio-1",
    summary: "发现 2 条可精修建议",
    passesExecuted: ["continuity"],
    skippedPasses: [],
    rejectedUnverifiedCount: 0,
    createdAt: "2026-12-25T00:00:00Z",
    proposals: [
      {
        proposalId: "p-1",
        pass: "continuity",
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
  };

  t.after(() => {
    components.apiClient.defaults.adapter = origAdapter;
    components.toast.error = origToastError;
  });
  components.toast.error = (msg) => {
    toastErrors.push(String(msg));
    return "err";
  };
  components.apiClient.defaults.adapter = async (config) => {
    const url = String(config.url ?? "");
    const method = String(config.method ?? "get").toUpperCase();
    const body = typeof config.data === "string" ? JSON.parse(config.data) : config.data;
    requests.push({ method, url, body });
    const ok = (data) => ({ data: { success: true, data }, status: 200, statusText: "OK", headers: {}, config });
    if (url.endsWith("/v1/second-draft/session") && method === "GET") {
      return ok({ pendingSession: sessionPending, undoableReceipts: [] });
    }
    if (url.endsWith("/v1/second-draft/session") && method === "PUT") {
      if (failNextPut) {
        failNextPut = false;
        throw new Error("session persist failed");
      }
      const excludedProposalIds = Array.isArray(body?.excludedProposalIds) ? body.excludedProposalIds : [];
      const proposalStatuses = { ...(sessionPending?.proposalStatuses ?? { "p-1": "pending", "p-2": "pending" }) };
      for (const proposal of plan.proposals) {
        if (excludedProposalIds.includes(proposal.proposalId) && proposalStatuses[proposal.proposalId] === "pending") {
          proposalStatuses[proposal.proposalId] = "skipped";
        }
        if (!excludedProposalIds.includes(proposal.proposalId) && proposalStatuses[proposal.proposalId] === "skipped") {
          proposalStatuses[proposal.proposalId] = "pending";
        }
      }
      sessionPending = {
        sessionId: "sd-session-exclude",
        novelId: "novel-studio-1",
        plan: {
          ...plan,
          proposals: plan.proposals.map((proposal) => ({
            ...proposal,
            status: proposalStatuses[proposal.proposalId] ?? proposal.status,
          })),
        },
        excludedProposalIds,
        proposalStatuses,
        fromChapterOrder: 1,
        toChapterOrder: 2,
        selectedPasses: ["continuity"],
        completedPasses: sessionPending?.completedPasses ?? [],
        nextPassHint: sessionPending?.nextPassHint ?? null,
        updatedAt: "2026-12-25T00:00:00Z",
      };
      return ok(sessionPending);
    }
    if (url.endsWith("/v1/second-draft/plan")) {
      sessionPending = {
        sessionId: "sd-session-exclude",
        novelId: "novel-studio-1",
        plan,
        excludedProposalIds: [],
        proposalStatuses: { "p-1": "pending", "p-2": "pending" },
        fromChapterOrder: 1,
        toChapterOrder: 2,
        selectedPasses: ["continuity"],
        completedPasses: [],
        nextPassHint: null,
        updatedAt: "2026-12-25T00:00:00Z",
      };
      return ok(plan);
    }
    if (url.endsWith("/v1/second-draft/apply")) {
      const proposals = body.proposals ?? [];
      const excludeProposalIds = body.excludeProposalIds ?? [];
      const proposalStatuses = { ...(sessionPending?.proposalStatuses ?? {}) };
      const appliedIds = [];
      for (const proposal of proposals) {
        if (excludeProposalIds.includes(proposal.proposalId)) continue;
        proposalStatuses[proposal.proposalId] = "accepted";
        appliedIds.push(proposal.proposalId);
      }
      for (const proposalId of excludeProposalIds) {
        proposalStatuses[proposalId] = "skipped";
      }
      sessionPending = sessionPending
        ? {
          ...sessionPending,
          excludedProposalIds: excludeProposalIds,
          proposalStatuses,
          completedPasses: ["continuity"],
          nextPassHint: ["structure", "language"],
        }
        : sessionPending;
      return ok({
        appliedIds,
        skippedIds: excludeProposalIds,
        failedItems: [],
        impactedDownstreamChapterCounts: {},
        undoReceipt: {
          receiptId: "rcpt-exclude-apply",
          novelId: "novel-studio-1",
          snapshotId: "snap-exclude-apply",
          appliedAt: "2026-12-25T00:00:00Z",
          createdAt: "2026-12-25T00:00:00Z",
          chapterCount: 1,
          affectedChapterOrders: [1],
          entries: appliedIds.map((proposalId) => ({
            proposalId,
            chapterId: "ch-1",
            chapterOrder: 1,
            beforeContentHash: "before",
            afterContentHash: "after",
            beforeContent: "before",
            afterContent: "after",
          })),
        },
      });
    }
    throw new Error(`Unexpected API call: ${method} ${url}`);
  };

  const chapters = [
    { id: "ch-1", order: 1, title: "雨夜旧信", content: "旧正文内容", wordCount: 5, status: "completed", updatedAt: "2026-12-25T00:00:00Z", contentVersion: "v1", qualityDebt: null },
    { id: "ch-2", order: 2, title: "柜台对质", content: "旧二章正文", wordCount: 5, status: "completed", updatedAt: "2026-12-25T00:00:00Z", contentVersion: "v1", qualityDebt: null },
  ];
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false, gcTime: 0 } } });
  const root = createRoot(document.getElementById("root"));
  await act(async () => {
    root.render(createElement(
      StrictMode,
      null,
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(components.SecondDraftSection, { novelId: "novel-studio-1", chapters, maxReadableChapterOrder: 2 }),
      ),
    ));
  });
  await flushUi(act);

  const genBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(zhReaderStudio.secondDraft.generateAction));
  assert.ok(genBtn);
  await act(async () => { genBtn.click(); });
  await flushUi(act);

  failNextPut = true;
  const p2Checkbox = [...document.querySelectorAll("label")].find((label) => label.textContent?.includes("柜台对质"))?.querySelector("input");
  assert.ok(p2Checkbox);
  await act(async () => { p2Checkbox.click(); });
  await flushUi(act, 8);
  const p2AfterFail = [...document.querySelectorAll("label")].find((label) => label.textContent?.includes("柜台对质"));
  assert.ok(p2AfterFail?.textContent?.includes(zhReaderStudio.secondDraft.statusPending), "failed exclusion persist must roll the badge back to pending");
  assert.ok(toastErrors.length > 0, "failed exclusion persist must surface an error");

  const putCountBeforeToggle = requests.filter((item) => item.method === "PUT" && item.url.endsWith("/v1/second-draft/session")).length;
  await act(async () => { p2Checkbox.click(); });
  await flushUi(act);
  const putCountAfterToggle = requests.filter((item) => item.method === "PUT" && item.url.endsWith("/v1/second-draft/session")).length;
  assert.equal(putCountAfterToggle, putCountBeforeToggle + 1, "one exclusion toggle must persist once under StrictMode");
  const p2Skipped = [...document.querySelectorAll("label")].find((label) => label.textContent?.includes("柜台对质"));
  assert.ok(p2Skipped?.textContent?.includes(zhReaderStudio.secondDraft.statusSkipped));

  const applyBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("采纳所选修改"));
  assert.ok(applyBtn);
  await act(async () => { applyBtn.click(); });
  await flushUi(act, 8);
  const applyReq = requests.filter((item) => item.url.endsWith("/v1/second-draft/apply")).at(-1);
  assert.deepEqual((applyReq?.body?.proposals ?? []).map((item) => item.proposalId), ["p-1"]);
  assert.deepEqual(applyReq?.body?.excludeProposalIds ?? [], ["p-2"]);

  await act(async () => root.unmount());
  queryClient.clear();
});

test("Review P1 second-draft UI: rapid 10 sequential toggles advance updatedAt without 409 self-conflict, and failed save blocks apply", async (t) => {
  const { require, document, components } = await mountEnvironment(t, "http://localhost/", [
    "export { SecondDraftSection } from './pages/directorNext/workspace/studio/SecondDraftSection';",
    "export { apiClient } from './api/client';",
    "export { toast } from './components/ui/toast';",
  ], { visual: true });

  const { act, createElement } = require("react");
  const { createRoot } = require("react-dom/client");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");

  const origAdapter = components.apiClient.defaults.adapter;
  const origToastError = components.toast.error;
  const toastErrors = [];
  components.toast.error = (message) => { toastErrors.push(String(message ?? "")); };
  t.after(() => {
    components.apiClient.defaults.adapter = origAdapter;
    components.toast.error = origToastError;
  });

  const proposals = Array.from({ length: 10 }, (_, idx) => ({
    proposalId: `p-${idx + 1}`,
    pass: "language",
    priority: "p0",
    chapterId: "ch-1",
    chapterOrder: 1,
    chapterTitle: `雨夜旧信-${idx + 1}`,
    sourceContentHash: "h1",
    isWholeChapterRewrite: false,
    targetQuote: `原句${idx + 1}`,
    replacementText: `新句${idx + 1}`,
    quoteVerified: true,
    quoteOccurrencesCount: 1,
    reason: `理由${idx + 1}`,
    dependsOnChapterOrders: [],
    status: "pending",
  }));

  let version = 0;
  let forceConflictNextPut = false;
  let session = {
    sessionId: "sd-session-rapid",
    novelId: "novel-rapid",
    plan: {
      planId: "plan-rapid",
      novelId: "novel-rapid",
      summary: "10 条建议",
      passesExecuted: ["language"],
      skippedPasses: [],
      rejectedUnverifiedCount: 0,
      createdAt: "2026-12-28T00:00:00.000Z",
      proposals,
    },
    excludedProposalIds: [],
    proposalStatuses: Object.fromEntries(proposals.map((p) => [p.proposalId, "pending"])),
    fromChapterOrder: 1,
    toChapterOrder: 1,
    selectedPasses: ["language"],
    completedPasses: [],
    nextPassHint: null,
    updatedAt: "2026-12-28T00:00:00.000Z",
  };

  const putHistory = [];
  const applyCalls = [];

  components.apiClient.defaults.adapter = async (config) => {
    const url = String(config.url ?? "");
    const method = String(config.method ?? "get").toUpperCase();
    const body = typeof config.data === "string" ? JSON.parse(config.data) : (config.data ?? {});
    const ok = (data) => ({ data: { success: true, data }, status: 200, statusText: "OK", headers: {}, config });
    const conflictError = () => {
      const err = new Error("Request failed with status code 409");
      err.isAxiosError = true;
      err.config = config;
      err.response = {
        status: 409,
        statusText: "Conflict",
        data: { success: false, error: "二稿会话已在其他窗口更新" },
        headers: {},
        config,
      };
      return err;
    };

    if (method === "GET" && url.endsWith("/v1/second-draft/session")) {
      return ok({ pendingSession: session, undoableReceipts: [] });
    }
    if (method === "PUT" && url.endsWith("/v1/second-draft/session")) {
      await new Promise((resolve) => setTimeout(resolve, 5));
      putHistory.push({
        expectedSessionId: body.expectedSessionId,
        expectedPlanId: body.expectedPlanId,
        expectedUpdatedAt: body.expectedUpdatedAt,
        excludedProposalIds: body.excludedProposalIds,
      });
      if (forceConflictNextPut || (body.expectedUpdatedAt && body.expectedUpdatedAt !== session.updatedAt)) {
        forceConflictNextPut = false;
        throw conflictError();
      }
      version += 1;
      const excluded = Array.isArray(body.excludedProposalIds) ? body.excludedProposalIds : [];
      const nextStatuses = Object.fromEntries(
        proposals.map((p) => [p.proposalId, excluded.includes(p.proposalId) ? "skipped" : "pending"]),
      );
      session = {
        ...session,
        excludedProposalIds: excluded,
        proposalStatuses: nextStatuses,
        updatedAt: `2026-12-28T00:00:${String(version).padStart(2, "0")}.000Z`,
      };
      return ok(session);
    }
    if (method === "POST" && url.endsWith("/v1/second-draft/apply")) {
      applyCalls.push(body);
      return ok({
        appliedIds: (body.proposals ?? []).map((p) => p.proposalId),
        skippedIds: body.excludeProposalIds ?? [],
        failedItems: [],
        impactedDownstreamChapterCounts: {},
        undoReceipt: null,
      });
    }
    throw new Error(`Unexpected API call: ${method} ${url}`);
  };

  const chapters = [
    { id: "ch-1", order: 1, title: "雨夜旧信", content: "正文内容", wordCount: 4, status: "completed", updatedAt: "2026-12-28T00:00:00Z", contentVersion: "v1", qualityDebt: null },
  ];
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false, gcTime: 0 } } });
  const root = createRoot(document.getElementById("root"));
  await act(async () => {
    root.render(createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(components.SecondDraftSection, { novelId: "novel-rapid", chapters, maxReadableChapterOrder: 1 }),
    ));
  });
  await flushUi(act, 6);

  // Rapidly uncheck all 10 proposals back-to-back without waiting between clicks!
  const checkboxes = [...document.querySelectorAll("input[type='checkbox']")];
  assert.equal(checkboxes.length, 10);
  await act(async () => {
    for (let i = 0; i < 10; i += 1) {
      checkboxes[i].click();
    }
  });
  await new Promise((resolve) => setTimeout(resolve, 180));
  await flushUi(act, 8);

  assert.equal(toastErrors.length, 0, `Rapid 10 toggles must produce ZERO 409 self-conflicts, got: ${toastErrors.join("; ")}`);
  assert.equal(putHistory.length, 10);
  assert.equal(session.excludedProposalIds.length, 10, "All 10 rapid exclusions must persist cleanly");

  // Re-check proposal 10 rapidly, and click Apply immediately while persist is still in flight ->
  // Apply MUST wait for persist to finish and submit only proposal 10!
  await act(async () => {
    checkboxes[9].click();
  });
  const applyBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("采纳所选修改"));
  assert.ok(applyBtn);
  await act(async () => {
    applyBtn.click();
  });
  await new Promise((resolve) => setTimeout(resolve, 80));
  await flushUi(act, 8);
  assert.equal(applyCalls.length, 1);
  assert.deepEqual(applyCalls[0].proposals.map((p) => p.proposalId), ["p-10"]);
  assert.equal(applyCalls[0].excludeProposalIds.length, 9);

  // Now simulate a real 409 conflict on toggle -> must preserve local selection (normalized error.status === 409)
  // AND clicking Apply MUST abort without calling /v1/second-draft/apply!
  forceConflictNextPut = true;
  await act(async () => {
    checkboxes[8].click();
  });
  await new Promise((resolve) => setTimeout(resolve, 60));
  await flushUi(act, 6);
  assert.equal(checkboxes[8].checked, true, "409 conflict (via normalized error.status) must keep local toggle state for review");

  await act(async () => {
    applyBtn.click();
  });
  await new Promise((resolve) => setTimeout(resolve, 40));
  await flushUi(act, 6);
  assert.equal(applyCalls.length, 1, "Apply MUST abort when latest selection persist failed");

  await act(async () => root.unmount());
  queryClient.clear();
});

test("Batch 1 D2 understanding renders adoptedDomains and missingReasonUiMessages in zh-CN and en without leaking Chinese in en", async (t) => {
  const { require, document, components } = await mountEnvironment(t, "http://localhost/", [
    "export { ReaderAndRevisionStudioView } from './pages/directorNext/workspace/studio/ReaderAndRevisionStudioView';",
    "export { apiClient } from './api/client';",
    "export { setLocale } from './i18n';",
  ], { visual: true });

  const { act, createElement } = require("react");
  const { createRoot } = require("react-dom/client");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  const origAdapter = components.apiClient.defaults.adapter;

  components.apiClient.defaults.adapter = async (config) => {
    const url = String(config.url ?? "");
    const ok = (data) => ({ data: { success: true, data }, status: 200, statusText: "OK", headers: {}, config });
    if (url.includes("/v1/understanding")) {
      return ok({
        novelId: "novel-d2-i18n",
        title: "Sample Book",
        asOfChapter: 5,
        whatAuthorWantsToExpress: "Family reconciliation",
        desiredReaderExperience: "Quiet warmth",
        absoluteForbiddenRedLines: ["No supernatural powers"],
        currentStoryPosition: { latestWrittenChapterOrder: 5, openConflictCount: 2, pendingPayoffCount: 1 },
        intentVersion: "v1",
        provenanceSources: ["Novel"],
        missingReasons: ["当前作品尚未绑定独立世界观记录。"],
        missingReasonUiMessages: [
          { key: "serviceErrors:understandingMissingWorld" },
          { key: "serviceErrors:understandingMissingBookContract" },
        ],
        adoptedDomains: [
          { domain: "creative_intent", completeness: "partial", asOfChapter: 5, adoptedSummary: "Family reconciliation", sourceTables: ["Novel"], missingReasons: [] },
          { domain: "world_facts", completeness: "missing", asOfChapter: null, adoptedSummary: null, sourceTables: [], missingReasons: [] },
          { domain: "narrative_state", completeness: "complete", asOfChapter: 5, adoptedSummary: "open:2 payoff:1", sourceTables: ["OpenConflict"], missingReasons: [] },
        ],
      });
    }
    return ok({});
  };
  t.after(() => {
    components.apiClient.defaults.adapter = origAdapter;
  });

  const book = {
    novel: { id: "novel-d2-i18n", title: "Sample Book", estimatedChapterCount: 10, writingLanguage: "en" },
    chapters: [{ id: "c1", order: 1, title: "Ch 1", content: "Prose", wordCount: 5, status: "completed", updatedAt: "2026-12-27T00:00:00Z", contentVersion: "v1", qualityDebt: null }],
    materials: { description: "", characterCount: 0, volumeCount: 0, openQualityDebtCount: 0, story: {}, world: null, characters: [], volumes: [] },
    planning: { volumes: [], beatSheets: [] },
    reviewContexts: {},
  };

  for (const locale of ["zh-CN", "en"]) {
    await components.setLocale(locale);
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false, gcTime: 0 } },
    });
    const root = createRoot(document.getElementById("root"));
    await act(async () => {
      root.render(createElement(
        QueryClientProvider,
        { client: qc },
        createElement(components.ReaderAndRevisionStudioView, { book }),
      ));
    });
    await flushUi(act);

    const section = document.querySelector("section");
    assert.ok(section, `understanding section must render in ${locale}`);
    const text = section.textContent ?? "";
    if (locale === "zh-CN") {
      assert.ok(text.includes("当前采用资料"));
      assert.ok(text.includes("创作意图 (部分)"));
      assert.ok(text.includes("世界观设定 (缺失)"));
      assert.ok(text.includes("叙事状态 (完整)"));
      assert.ok(text.includes("尚未绑定独立世界观记录"));
    } else {
      assert.ok(text.includes("Adopted Sources"));
      assert.ok(text.includes("Creative Intent (Partial)"));
      assert.ok(text.includes("World Facts (Missing)"));
      assert.ok(text.includes("Narrative State (Complete)"));
      assert.ok(text.includes("not linked to a dedicated world record"));
      assert.ok(!/[\u4e00-\u9fff]/.test(text), `English understanding section leaked Chinese text: ${text}`);
    }
    await act(async () => root.unmount());
    qc.clear();
  }
});

test("Batch 0A: bilingual read-only branching notice and localized SecondDraftSection English feedback", async (t) => {
  const { require, document, components } = await mountEnvironment(t, "http://localhost/", [
    "export { StoryBranchingSection } from './pages/directorNext/workspace/studio/StoryBranchingSection';",
    "export { SecondDraftSection } from './pages/directorNext/workspace/studio/SecondDraftSection';",
    "export { apiClient } from './api/client';",
    "export { toast } from './components/ui/toast';",
    "export { localizeMessage, setLocale } from './i18n';",
  ], { visual: true });

  const { act, createElement } = require("react");
  const { createRoot } = require("react-dom/client");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");

  await components.setLocale("en");
  t.after(() => components.setLocale("zh-CN"));

  // Check all Batch 0A serviceErrors keys localize cleanly in English with zero leaked CJK
  const checks = [
    [{ key: "serviceErrors:storyBranchMergeDisabled" }, /read-only/i],
    [{ key: "serviceErrors:secondDraftApplyChapterLocked" }, /locked/i],
    [{ key: "serviceErrors:secondDraftApplyConcurrentConflict", params: { chapterOrder: 3 } }, /Chapter 3/],
    [{ key: "serviceErrors:secondDraftApplyImpactAnalysisDegraded" }, /undo receipt/i],
    [{ key: "serviceErrors:secondDraftUndoOverlapDependency" }, /overlaps/i],
    [{ key: "serviceErrors:secondDraftUndoChapterLocked" }, /locked/i],
    [{ key: "serviceErrors:secondDraftUndoChapterModified", params: { currentHash: "a1", expectedHash: "b2" } }, /modified/i],
    [{ key: "serviceErrors:secondDraftUndoConcurrentConflict" }, /concurrently/i],
    [{ key: "serviceErrors:secondDraftUndoSnapshotConcurrentConflict" }, /snapshot.*concurrently|concurrently/i],
    [{ key: "serviceErrors:secondDraftSafeRewriteChapterLocked" }, /locked/i],
    [{ key: "serviceErrors:storyBranchBaselineChanged", params: { chapterOrder: 2, baselineHash: "a1", currentHash: "b2" } }, /chapter 2/i],
  ];
  for (const [descriptor, pattern] of checks) {
    const rendered = components.localizeMessage(descriptor, "中文回退");
    assert.match(rendered, pattern, descriptor.key);
    assert.doesNotMatch(rendered, /[\u4e00-\u9fff]/, `${descriptor.key} must not leak Chinese in English locale`);
  }

  const toastErrors = [];
  const toastInfos = [];
  const origAdapter = components.apiClient.defaults.adapter;
  const origToastError = components.toast.error;
  const origToastInfo = components.toast.info;
  components.toast.error = (msg) => { toastErrors.push(String(msg)); return "err"; };
  components.toast.info = (msg) => { toastInfos.push(String(msg)); return "info"; };

  let applyMode = "degraded";
  let sessionUndoableReceiptsEn = [];
  let sessionPendingEn = null;
  const toReceiptSummaryEn = (receipt) => {
    const affectedChapterOrders = [...new Set((receipt.entries ?? []).map((entry) => entry.chapterOrder))].sort((a, b) => a - b);
    return {
      receiptId: receipt.receiptId,
      novelId: receipt.novelId,
      snapshotId: receipt.snapshotId,
      appliedAt: receipt.appliedAt,
      createdAt: receipt.appliedAt,
      chapterCount: affectedChapterOrders.length,
      affectedChapterOrders,
      entries: (receipt.entries ?? []).map((entry) => ({
        proposalId: entry.proposalId,
        chapterId: entry.chapterId,
        chapterOrder: entry.chapterOrder,
        beforeContentHash: entry.beforeContentHash,
        afterContentHash: entry.afterContentHash,
      })),
    };
  };
  components.apiClient.defaults.adapter = async (config) => {
    const url = String(config.url ?? "");
    const method = String(config.method || "get").toLowerCase();
    const body = typeof config.data === "string" ? JSON.parse(config.data) : config.data;
    const ok = (data) => ({ data: { success: true, data }, status: 200, statusText: "OK", headers: {}, config });
    if (url.endsWith("/v1/second-draft/session") && method === "get") {
      return ok({
        pendingSession: sessionPendingEn,
        undoableReceipts: sessionUndoableReceiptsEn.map(toReceiptSummaryEn),
      });
    }
    if (url.endsWith("/v1/second-draft/session") && method === "put") {
      return ok(sessionPendingEn);
    }
    if (url.endsWith("/v1/second-draft/plan")) {
      const plan = {
        planId: "plan-en",
        novelId: "novel-en",
        summary: "中文摘要回退",
        summaryUiMessage: { key: "serviceErrors:secondDraftPlanNoReadableChaptersOrPasses" },
        passesExecuted: ["language"],
        skippedPasses: [],
        rejectedUnverifiedCount: 0,
        createdAt: "2026-12-27T00:00:00Z",
        proposals: [{
          proposalId: "p-en-1",
          pass: "language",
          priority: "p0",
          chapterId: "ch-1",
          chapterOrder: 1,
          chapterTitle: "Ch 1",
          sourceContentHash: "h1",
          isWholeChapterRewrite: false,
          targetQuote: "old",
          replacementText: "new",
          quoteVerified: true,
          quoteOccurrencesCount: 1,
          reason: "tighten",
          impactWarning: "中文警告回退",
          impactWarningUiMessage: { key: "serviceErrors:secondDraftSafeRewriteImpactWarning" },
          dependsOnChapterOrders: [],
          status: "pending",
        }],
      };
      sessionPendingEn = {
        sessionId: "sd-session-en",
        novelId: "novel-en",
        plan,
        excludedProposalIds: [],
        proposalStatuses: { "p-en-1": "pending" },
        fromChapterOrder: 1,
        toChapterOrder: 1,
        selectedPasses: ["language"],
        completedPasses: [],
        nextPassHint: null,
        updatedAt: "2026-12-27T00:00:00Z",
      };
      return ok(plan);
    }
    if (url.endsWith("/v1/second-draft/apply")) {
      if (applyMode === "degraded") {
        const undoReceipt = {
          receiptId: "rcpt-en",
          novelId: "novel-en",
          snapshotId: "snap-en",
          appliedAt: "2026-12-27T00:00:00Z",
          entries: [{
            proposalId: "p-en-1",
            chapterId: "ch-1",
            chapterOrder: 1,
            beforeContent: "old",
            afterContent: "new",
            beforeContentHash: "h1",
            afterContentHash: "h2",
          }],
        };
        sessionUndoableReceiptsEn = [undoReceipt];
        return ok({
          appliedIds: ["p-en-1"],
          skippedIds: [],
          failedItems: [],
          impactedDownstreamChapterCounts: {},
          impactAnalysisDegraded: true,
          warnings: [{
            message: "中文降级警告",
            uiMessage: { key: "serviceErrors:secondDraftApplyImpactAnalysisDegraded" },
          }],
          undoReceipt,
        });
      }
      return ok({
        appliedIds: [],
        skippedIds: [],
        failedItems: [{
          proposalId: "p-en-1",
          chapterOrder: 1,
          reason: "中文并发冲突",
          uiMessage: { key: "serviceErrors:secondDraftApplyConcurrentConflict", params: { chapterOrder: 1 } },
        }],
        impactedDownstreamChapterCounts: {},
        undoReceipt: null,
      });
    }
    if (url.endsWith("/v1/second-draft/undo")) {
      return ok({
        restoredProposalIds: [],
        blockedItems: [{
          proposalId: "p-en-1",
          reason: "中文重叠依赖",
          uiMessage: { key: "serviceErrors:secondDraftUndoOverlapDependency" },
        }],
      });
    }
    throw new Error(`Unexpected URL: ${url}`);
  };
  t.after(() => {
    components.apiClient.defaults.adapter = origAdapter;
    components.toast.error = origToastError;
    components.toast.info = origToastInfo;
  });

  const chapters = [
    { id: "ch-1", order: 1, title: "Ch 1", content: "old", wordCount: 1, status: "completed", updatedAt: "2026-12-27T00:00:00Z", contentVersion: "v1", qualityDebt: null },
  ];

  // StoryBranchingSection renders English readOnlyNotice
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false, gcTime: 0 } } });
  const root1 = createRoot(document.getElementById("root"));
  await act(async () => {
    root1.render(createElement(
      QueryClientProvider,
      { client: qc },
      createElement(components.StoryBranchingSection, { novelId: "novel-en", chapters }),
    ));
  });
  await flushUi(act);
  assert.ok(document.body.textContent?.includes(enReaderStudio.branching.readOnlyNotice));
  await act(async () => root1.unmount());

  // SecondDraftSection renders English uiMessage for degraded warning and blocked undo
  const root = createRoot(document.getElementById("root"));
  await act(async () => {
    root.render(createElement(
      QueryClientProvider,
      { client: qc },
      createElement(components.SecondDraftSection, { novelId: "novel-en", chapters, maxReadableChapterOrder: 1 }),
    ));
  });
  const genBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(enReaderStudio.secondDraft.generateAction));
  assert.ok(genBtn);
  await act(async () => { genBtn.click(); });
  await flushUi(act);
  assert.ok(document.body.textContent?.includes("No readable prose or revision pass"));
  assert.ok(document.body.textContent?.includes("automatically backs up the previous draft"));

  const applyBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("Apply Selected"));
  assert.ok(applyBtn);
  await act(async () => { applyBtn.click(); });
  await flushUi(act);
  assert.ok(toastInfos.some((msg) => /undo receipt/i.test(msg) && !/[\u4e00-\u9fff]/.test(msg)));

  const undoBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(enReaderStudio.secondDraft.undoBatch));
  assert.ok(undoBtn);
  await act(async () => { undoBtn.click(); });
  await flushUi(act);
  assert.ok(toastErrors.some((msg) => /overlaps/i.test(msg) && !/[\u4e00-\u9fff]/.test(msg)));

  applyMode = "conflict";
  toastErrors.length = 0;
  const applyBtn2 = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("Apply Selected"));
  assert.ok(applyBtn2);
  await act(async () => { applyBtn2.click(); });
  await flushUi(act);
  assert.ok(toastErrors.some((msg) => /Chapter 1/.test(msg) && /concurrently/i.test(msg) && !/[\u4e00-\u9fff]/.test(msg)));

  await act(async () => root.unmount());
  qc.clear();
});

test("Batch 1 studio asOfChapter selector and goal-change preview call the matching APIs", async (t) => {
  const { require, document, dom, components } = await mountEnvironment(t, "http://localhost/", [
    "export { ReaderAndRevisionStudioView } from './pages/directorNext/workspace/studio/ReaderAndRevisionStudioView';",
    "export { apiClient } from './api/client';",
  ], { visual: true });

  const { act, createElement } = require("react");
  const { createRoot } = require("react-dom/client");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  const origAdapter = components.apiClient.defaults.adapter;
  const understandingCalls = [];
  const previewCalls = [];

  components.apiClient.defaults.adapter = async (config) => {
    const url = String(config.url ?? "");
    const ok = (data) => ({ data: { success: true, data }, status: 200, statusText: "OK", headers: {}, config });
    if (url.includes("/v1/understanding/goal-change-preview")) {
      previewCalls.push({ url, body: typeof config.data === "string" ? JSON.parse(config.data) : config.data });
      return ok({
        novelId: "novel-asof-preview",
        changedFields: [{ field: "endingDirection", before: "旧结局", after: "新结局方向" }],
        writtenChapterCount: 2,
        latestWrittenChapterOrder: 2,
        affectedWrittenChapters: [{
          chapterId: "ch-1",
          chapterOrder: 1,
          chapterTitle: "开篇",
          impactKind: "goal_alignment_review",
          matchedTerms: [],
          reason: "第 1 章写于目标变更前，建议核对是否与新目标保持一致",
          reasonUiMessage: { key: "serviceErrors:understandingGoalChangeChapterReview", params: { chapterOrder: 1 } },
          authorDecisionRequired: true,
        }],
        affectedWrittenChapterCount: 1,
        affectedWrittenChaptersTruncated: false,
        affectedPayoffs: [],
        openConflictCount: 0,
        impactSummary: "检测到 1 项变更",
        impactSummaryUiMessage: {
          key: "serviceErrors:understandingGoalChangeSummary",
          params: { changedCount: 1, writtenCount: 2, affectedChapterCount: 1, affectedPayoffCount: 0 },
        },
        notes: [],
        noteUiMessages: [],
      });
    }
    if (url.includes("/v1/understanding")) {
      understandingCalls.push({ url, params: config.params ?? null });
      return ok({
        novelId: "novel-asof-preview",
        title: "截止章样书",
        asOfChapter: config.params?.asOfChapter ?? null,
        whatAuthorWantsToExpress: "旧结局",
        desiredReaderExperience: null,
        absoluteForbiddenRedLines: ["[stage:stage-1] 开篇不提前揭露底牌"],
        currentStoryPosition: { latestWrittenChapterOrder: 2, openConflictCount: 0, pendingPayoffCount: 0 },
        intentVersion: "v1",
        provenanceSources: ["Novel"],
        missingReasons: [],
        adoptedDomains: [],
      });
    }
    return ok({});
  };
  t.after(() => {
    components.apiClient.defaults.adapter = origAdapter;
  });

  const book = {
    novel: { id: "novel-asof-preview", title: "截止章样书", estimatedChapterCount: 2, writingLanguage: "zh-CN" },
    chapters: [
      { id: "ch-1", order: 1, title: "开篇", content: "第一章正文", wordCount: 5, status: "completed", updatedAt: "2026-12-27T00:00:00Z", contentVersion: "v1", qualityDebt: null },
      { id: "ch-2", order: 2, title: "转折", content: "第二章正文", wordCount: 5, status: "completed", updatedAt: "2026-12-27T00:00:00Z", contentVersion: "v1", qualityDebt: null },
    ],
    materials: { description: "", characterCount: 0, volumeCount: 0, openQualityDebtCount: 0, story: {}, world: null, characters: [], volumes: [] },
    planning: { volumes: [], beatSheets: [] },
    reviewContexts: {},
  };

  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false, gcTime: 0 } },
  });
  const root = createRoot(document.getElementById("root"));
  await act(async () => {
    root.render(createElement(
      QueryClientProvider,
      { client: qc },
      createElement(components.ReaderAndRevisionStudioView, { book }),
    ));
  });
  await flushUi(act);

  assert.ok(understandingCalls.length >= 1);
  assert.equal(understandingCalls[0].params?.asOfChapter, undefined);

  // Default state keeps consensus details and goal-preview form collapsed so tabs appear immediately
  assert.equal(document.querySelector('section [role="combobox"]'), null, "asOfChapter select should be collapsed by default");
  const expandConsensusBtn = [...document.querySelectorAll("button")].find((button) => (
    button.textContent?.includes(zhReaderStudio.consensus.expandDetails)
  ));
  assert.ok(expandConsensusBtn, "expand consensus button must be visible");
  await act(async () => { expandConsensusBtn.click(); });
  await flushUi(act);
  assert.ok(document.body.textContent?.includes("阶段 1"), "raw [stage:stage-1] prefix must render as readable stage badge");
  assert.equal(document.body.textContent?.includes("[stage:stage-1]"), false, "raw [stage:stage-1] tag must not leak to UI");

  const selectTrigger = document.querySelector('section [role="combobox"]');
  assert.ok(selectTrigger);
  await act(async () => {
    selectTrigger.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  await flushUi(act);
  const chapter1Option = [...document.querySelectorAll('[role="option"]')].find((el) => (
    el.textContent?.includes("截至第 1 章")
  ));
  assert.ok(chapter1Option, "chapter 1 option must render in global Select popover");
  await act(async () => {
    chapter1Option.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  await flushUi(act);
  assert.ok(
    understandingCalls.some((call) => Number(call.params?.asOfChapter) === 1),
    "switching asOfChapter must request understanding with the selected cutoff",
  );
  assert.ok(
    qc.getQueryCache().getAll().some((query) => (
      Array.isArray(query.queryKey)
      && query.queryKey[0] === "novel-v1-understanding"
      && query.queryKey[2] === 1
    )),
    "queryKey must include the selected asOfChapter",
  );

  const openGoalPreviewBtn = [...document.querySelectorAll("button")].find((button) => (
    button.textContent?.includes(zhReaderStudio.consensus.goalPreviewTrigger)
  ));
  assert.ok(openGoalPreviewBtn, "goal preview trigger button must be visible");
  await act(async () => { openGoalPreviewBtn.click(); });
  await flushUi(act);

  const endingInput = [...document.querySelectorAll("input")].find((input) => (
    input.previousElementSibling?.textContent === zhReaderStudio.goalPreviewEndingLabel
    || input.parentElement?.textContent?.includes(zhReaderStudio.goalPreviewEndingLabel)
  ));
  assert.ok(endingInput);
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set;
    setter.call(endingInput, "新结局方向");
    endingInput.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
  const previewBtn = [...document.querySelectorAll("button")].find((button) => (
    button.textContent?.includes(zhReaderStudio.goalPreviewAction)
  ));
  assert.ok(previewBtn);
  await act(async () => { previewBtn.click(); });
  await flushUi(act);

  assert.equal(previewCalls.length, 1);
  assert.equal(previewCalls[0].body.nextEndingDirection, "新结局方向");
  assert.ok(document.body.textContent?.includes("检测到 1 项变更"));
  assert.ok(document.body.textContent?.includes("第 1 章写于目标变更前"));

  await act(async () => root.unmount());
  qc.clear();
});

test("Batch 1 studio goal preview sends cleared fields and empty forbidden directions", async (t) => {
  const { require, document, dom, components } = await mountEnvironment(t, "http://localhost/", [
    "export { ReaderAndRevisionStudioView } from './pages/directorNext/workspace/studio/ReaderAndRevisionStudioView';",
    "export { apiClient } from './api/client';",
  ], { visual: true });

  const { act, createElement } = require("react");
  const { createRoot } = require("react-dom/client");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  const origAdapter = components.apiClient.defaults.adapter;
  const previewCalls = [];

  components.apiClient.defaults.adapter = async (config) => {
    const url = String(config.url ?? "");
    const ok = (data) => ({ data: { success: true, data }, status: 200, statusText: "OK", headers: {}, config });
    if (url.includes("/v1/understanding/goal-change-preview")) {
      previewCalls.push({ url, body: typeof config.data === "string" ? JSON.parse(config.data) : config.data });
      return ok({
        novelId: "novel-goal-clear",
        changedFields: [{ field: "endingDirection", before: "旧结局", after: null }],
        writtenChapterCount: 1,
        latestWrittenChapterOrder: 1,
        affectedWrittenChapters: [],
        affectedWrittenChapterCount: 0,
        affectedWrittenChaptersTruncated: false,
        affectedPayoffs: [],
        openConflictCount: 0,
        impactSummary: "检测到清空变更",
        impactSummaryUiMessage: {
          key: "serviceErrors:understandingGoalChangeSummary",
          params: { changedCount: 1, writtenCount: 1, affectedChapterCount: 0, affectedPayoffCount: 0 },
        },
        notes: [],
        noteUiMessages: [],
      });
    }
    if (url.includes("/v1/understanding")) {
      return ok({
        novelId: "novel-goal-clear",
        title: "清空预览样书",
        asOfChapter: null,
        whatAuthorWantsToExpress: "旧结局",
        desiredReaderExperience: "旧基调",
        absoluteForbiddenRedLines: ["旧禁区"],
        currentStoryPosition: { latestWrittenChapterOrder: 1, openConflictCount: 0, pendingPayoffCount: 0 },
        intentVersion: "v1",
        provenanceSources: ["Novel"],
        missingReasons: [],
        adoptedDomains: [],
      });
    }
    return ok({});
  };
  t.after(() => {
    components.apiClient.defaults.adapter = origAdapter;
  });

  const book = {
    novel: { id: "novel-goal-clear", title: "清空预览样书", estimatedChapterCount: 1, writingLanguage: "zh-CN" },
    chapters: [
      { id: "ch-1", order: 1, title: "开篇", content: "第一章正文", wordCount: 5, status: "completed", updatedAt: "2026-12-27T00:00:00Z", contentVersion: "v1", qualityDebt: null },
    ],
    materials: { description: "", characterCount: 0, volumeCount: 0, openQualityDebtCount: 0, story: {}, world: null, characters: [], volumes: [] },
    planning: { volumes: [], beatSheets: [] },
    reviewContexts: {},
  };

  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false, gcTime: 0 } },
  });
  const root = createRoot(document.getElementById("root"));
  await act(async () => {
    root.render(createElement(
      QueryClientProvider,
      { client: qc },
      createElement(components.ReaderAndRevisionStudioView, { book }),
    ));
  });
  await flushUi(act);

  const openGoalPreviewBtn = [...document.querySelectorAll("button")].find((button) => (
    button.textContent?.includes(zhReaderStudio.consensus.goalPreviewTrigger)
  ));
  assert.ok(openGoalPreviewBtn, "goal preview trigger button must be visible");
  await act(async () => { openGoalPreviewBtn.click(); });
  await flushUi(act);

  const endingInput = [...document.querySelectorAll("input")].find((input) => (
    input.previousElementSibling?.textContent === zhReaderStudio.goalPreviewEndingLabel
    || input.parentElement?.textContent?.includes(zhReaderStudio.goalPreviewEndingLabel)
  ));
  const forbiddenInput = [...document.querySelectorAll("textarea")].find((input) => (
    input.previousElementSibling?.textContent === zhReaderStudio.goalPreviewForbiddenLabel
    || input.parentElement?.textContent?.includes(zhReaderStudio.goalPreviewForbiddenLabel)
  ));
  assert.ok(endingInput);
  assert.ok(forbiddenInput);

  const setInputValue = (element, value, proto) => {
    const setter = Object.getOwnPropertyDescriptor(proto, "value").set;
    setter.call(element, value);
    element.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  };

  await act(async () => {
    setInputValue(endingInput, "临时结局", dom.window.HTMLInputElement.prototype);
    setInputValue(forbiddenInput, "临时禁区", dom.window.HTMLTextAreaElement.prototype);
  });
  await act(async () => {
    setInputValue(endingInput, "", dom.window.HTMLInputElement.prototype);
    setInputValue(forbiddenInput, "", dom.window.HTMLTextAreaElement.prototype);
  });

  const previewBtn = [...document.querySelectorAll("button")].find((button) => (
    button.textContent?.includes(zhReaderStudio.goalPreviewAction)
  ));
  assert.ok(previewBtn);
  await act(async () => { previewBtn.click(); });
  await flushUi(act);

  assert.equal(previewCalls.length, 1);
  assert.equal(previewCalls[0].body.nextEndingDirection, "");
  assert.deepEqual(previewCalls[0].body.nextForbiddenDirections, []);
  assert.equal(previewCalls[0].body.nextCoreConflict, undefined);
  assert.equal(previewCalls[0].body.nextStyleTone, undefined);
  assert.ok(document.body.textContent?.includes("检测到 1 项变更"));
  assert.ok(document.body.textContent?.includes("结局方向"));

  await act(async () => root.unmount());
  qc.clear();
});

test("Batch3 D1 reader: gap warning offers a standalone read, quotes cycle occurrences, and rereads show deltas", async (t) => {
  const { require, document, components } = await mountEnvironment(t, "http://localhost/", [
    "export { ReaderCurveSection } from './pages/directorNext/workspace/studio/ReaderCurveSection';",
    "export { apiClient } from './api/client';",
    "export { setLocale } from './i18n';",
  ], { visual: true });
  const { act, createElement } = require("react");
  const { createRoot } = require("react-dom/client");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  await components.setLocale("en");
  t.after(() => components.setLocale("zh-CN"));

  const bodies = [];
  let interest = 60;
  const origAdapter = components.apiClient.defaults.adapter;
  components.apiClient.defaults.adapter = async (config) => {
    const body = JSON.parse(config.data);
    bodies.push(body);
    interest += 5;
    const gap = !body.standaloneMode;
    const data = {
      novelId: "novel-reader",
      persona: "target_reader",
      mode: "cumulative_chapter_read",
      disclaimer: "中文免责声明",
      disclaimerUiMessage: { key: "serviceErrors:independentReaderDisclaimer" },
      chapterMemories: [{
        chapterId: "ch-1",
        chapterOrder: 1,
        chapterTitle: "Opening",
        sourceContentHash: `hash-${interest}`,
        stale: false,
        understoodEvents: [],
        openQuestions: [],
        speculationsAndMisunderstandings: [],
        emotionalShift: "curious",
        continueReadingReason: "the letter",
        continueReadingInterest: interest,
        fatigueLevel: 3,
        verifiedQuotes: [
          { chapterId: "ch-1", chapterOrder: 1, exactQuote: "the door", verified: true, occurrences: [{ from: 0, to: 8 }, { from: 20, to: 28 }] },
        ],
        rejectedUnverifiedQuotes: [],
      }],
      readingCurve: [],
      dropZones: [],
      staleChapterOrders: [],
      curveInsufficientDataReason: "中文原因",
      curveInsufficientDataReasonUiMessage: { key: "serviceErrors:readerCurveInsufficientData", params: { chapterCount: 1 } },
      continuityBlocked: gap,
      blockedChapterOrder: gap ? 3 : undefined,
      missingChapterOrders: gap ? [2] : [],
      continuityWarning: gap ? "中文缺章" : undefined,
      continuityWarningUiMessage: gap
        ? { key: "serviceErrors:readerContinuityMissingChapters", params: { missingChapters: "2", blockedChapterOrder: 3 } }
        : undefined,
    };
    return { data: { success: true, data }, status: 200, statusText: "OK", headers: {}, config };
  };
  t.after(() => {
    components.apiClient.defaults.adapter = origAdapter;
  });

  const located = [];
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false, gcTime: 0 } } });
  const root = createRoot(document.getElementById("root"));
  await act(async () => {
    root.render(createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(components.ReaderCurveSection, {
        novelId: "novel-reader",
        maxReadableChapterOrder: 3,
        onLocateQuote: (request) => located.push(request),
      }),
    ));
  });
  const click = async (text) => {
    const button = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(text));
    assert.ok(button, `missing button: ${text}`);
    await act(async () => { button.click(); });
    await flushUi(act);
  };

  await click(enReaderStudio.reader.runAction);
  assert.match(document.querySelector("[role='alert']").textContent, /chapter 3 did not inherit/);
  assert.doesNotMatch(document.body.textContent, /[\u4e00-\u9fff]/, "English reader results must use uiMessage copy");

  await click("the door");
  await click("the door");
  await click("the door");
  assert.deepEqual(located.map((item) => item.occurrenceIndex), [0, 1, 0]);
  assert.equal(located[0].chapterId, "ch-1");

  await click("Read chapter 3 on its own");
  assert.equal(bodies.at(-1).standaloneMode, true);
  assert.equal(bodies.at(-1).fromChapterOrder, 3);
  assert.equal(bodies.at(-1).toChapterOrder, 3);

  await click(enReaderStudio.reader.runAction);
  assert.ok(document.body.textContent.includes(enReaderStudio.reader.comparisonNote));
  assert.match(document.body.textContent, /75\/100 \(\+5\)/);

  await act(async () => root.unmount());
  queryClient.clear();
});
