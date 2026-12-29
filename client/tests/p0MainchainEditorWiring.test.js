import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { mountEnvironment } from "./support/strictComponentHarness.js";
import zhChapterEditor from "../src/i18n/locales/zh-CN/features/chapterEditor/messages.ts";
import enChapterEditor from "../src/i18n/locales/en/features/chapterEditor/messages.ts";
import {
  extractManualEditObservation,
  getProposalReadyObservations,
  loadEditObservationState,
  markObservationsConsumed,
  dismissPreferenceCandidate,
  filterDismissedCandidates,
  isProposalRetryDue,
  markProposalFailed,
  normalizeConfirmPreferenceScope,
  recordEditObservation,
} from "../src/lib/authorPreferences/editObservationQueue.ts";
import {
  buildRouteChoiceSignal,
  recordAuthorDecisionSignal,
} from "../src/lib/authorPreferences/authorSignals.ts";
import {
  buildHistoricalImpactBookEditPrompt,
  buildHistoricalImpactBranchingPrefill,
  filterEvidenceAnchoredImpact,
  shouldDisplayImpactReminder,
} from "../src/lib/chapterChangeImpact/changeImpactHandoff.ts";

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

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: (key) => { map.delete(key); },
    clear: () => { map.clear(); },
  };
}

test("P0-2 & P0-3 chapterEditor zh-CN and en i18n keys match 1:1 with author-facing copy", () => {
  for (const section of ["preferenceProposal", "historicalImpact"]) {
    const zhKeys = collectLeafKeys(zhChapterEditor[section]);
    const enKeys = collectLeafKeys(enChapterEditor[section]);
    assert.deepEqual(zhKeys, enKeys, `chapterEditor.${section} zh-CN and en keys must match 1:1`);
    assert.ok(zhKeys.length >= 10);
    const allZh = JSON.stringify(zhChapterEditor[section]);
    assert.doesNotMatch(allZh, /PromptAsset|SQLite|Prisma|F[0-5]|D[1-8]|v1\.0/i);
  }
});

test("P0-2 editObservationQueue: ignores passive/no-op/snapshot saves, requires >= 2 active edits, deduplicates, and never widens scope", () => {
  const storage = createMemoryStorage();
  const novelId = "queue-novel-1";

  // Passive retention, model auto-repair, snapshot restore, and identical text are ignored
  assert.equal(
    extractManualEditObservation({
      chapterId: "c1", chapterOrder: 1,
      beforeContent: "她心里很紧张。", afterContent: "她把茶杯推远。",
      signalSource: "passive_retention",
    }),
    null,
  );
  assert.equal(
    extractManualEditObservation({
      chapterId: "c1", chapterOrder: 1,
      beforeContent: "她心里很紧张。", afterContent: "她把茶杯推远。",
      signalSource: "model_auto_repair",
    }),
    null,
  );
  assert.equal(
    extractManualEditObservation({
      chapterId: "c1", chapterOrder: 1,
      beforeContent: "她心里很紧张。", afterContent: "她把茶杯推远。",
      isSnapshotRestore: true,
    }),
    null,
  );
  assert.equal(
    extractManualEditObservation({
      chapterId: "c1", chapterOrder: 1,
      beforeContent: "她心里很紧张。", afterContent: "她心里很紧张。",
    }),
    null,
  );

  // 1 active edit NEVER triggers proposal
  const obs1 = extractManualEditObservation({
    chapterId: "c1", chapterOrder: 1,
    beforeContent: "第一段不变。\n\n她心里涌起一阵难以言喻的难过。",
    afterContent: "第一段不变。\n\n她把茶杯推远半寸，指节收紧。",
  });
  assert.ok(obs1);
  assert.equal(obs1.beforeText, "她心里涌起一阵难以言喻的难过。");
  assert.equal(obs1.afterText, "她把茶杯推远半寸，指节收紧。");

  let state = recordEditObservation(novelId, obs1, storage);
  assert.equal(getProposalReadyObservations(state), null);

  // Duplicate consecutive edit with same fingerprint does NOT trigger
  state = recordEditObservation(novelId, { ...obs1, observationId: "dup-1" }, storage);
  assert.equal(state.pending.length, 1);
  assert.equal(getProposalReadyObservations(state), null);

  // 2nd distinct active edit DOES trigger proposal
  const obs2 = extractManualEditObservation({
    chapterId: "c2", chapterOrder: 2,
    beforeContent: "他眼神中闪过一丝复杂的情绪。",
    afterContent: "他把打火机按灭，转身关上了窗。",
  });
  assert.ok(obs2);
  state = recordEditObservation(novelId, obs2, storage);
  const ready = getProposalReadyObservations(state);
  assert.ok(ready && ready.length === 2);

  // Narrow scopes without their target are rejected, never widened to the whole book.
  assert.deepEqual(
    normalizeConfirmPreferenceScope({ recommendedScope: "character" }, 2),
    { ok: false, scope: "character", missing: "characterId" },
  );
  assert.deepEqual(
    normalizeConfirmPreferenceScope({ recommendedScope: "scene" }, 2, { scope: "scene", sceneTag: "  " }),
    { ok: false, scope: "scene", missing: "sceneTag" },
  );
  for (const order of [0, null, undefined, 1.5]) {
    assert.deepEqual(
      normalizeConfirmPreferenceScope({ recommendedScope: "once" }, order),
      { ok: false, scope: "once", missing: "chapterOrder" },
    );
  }
  assert.deepEqual(normalizeConfirmPreferenceScope({ recommendedScope: "once" }, 3), { ok: true, scope: "once", chapterOrder: 4 });
  assert.deepEqual(
    normalizeConfirmPreferenceScope({ recommendedScope: "once" }, 3, { scope: "once", chapterOrder: 7 }),
    { ok: true, scope: "once", chapterOrder: 7 },
  );
  assert.deepEqual(
    normalizeConfirmPreferenceScope({ recommendedScope: "book" }, 3, { scope: "scene", sceneTag: " 雨夜审讯 " }),
    { ok: true, scope: "scene", sceneTag: "雨夜审讯" },
  );
  assert.deepEqual(
    normalizeConfirmPreferenceScope({ recommendedScope: "character" }, 3, { scope: "character", characterId: "char-a" }),
    { ok: true, scope: "character", characterId: "char-a" },
  );
  assert.deepEqual(normalizeConfirmPreferenceScope({ recommendedScope: "character" }, 3, { scope: "book" }), { ok: true, scope: "book" });

  // Dismiss filters candidate and consume clears queue
  const candidate = { dimension: "emotion", title: "克制情绪", ruleStatement: "优先写动作", recommendedScope: "book", supportingExamples: [] };
  const afterDismiss = dismissPreferenceCandidate(novelId, candidate, storage);
  assert.equal(filterDismissedCandidates([candidate], afterDismiss.dismissedSignatures).length, 0);

  markObservationsConsumed(novelId, undefined, storage);
  assert.equal(loadEditObservationState(novelId, storage).pending.length, 0);
});

test("D3 queue keeps a failed batch and backs off before the next attempt", () => {
  const storage = createMemoryStorage();
  const novelId = "queue-retry-novel";
  for (const [order, before, after] of [[1, "她心里很紧张。", "她把茶杯推远。"], [2, "他十分生气地说话。", "他把门带上了。"]]) {
    recordEditObservation(novelId, extractManualEditObservation({
      chapterId: `c${order}`, chapterOrder: order, beforeContent: before, afterContent: after,
    }), storage);
  }
  const ids = loadEditObservationState(novelId, storage).pending.map((item) => item.observationId);

  const first = markProposalFailed(novelId, ids, 1_000, storage);
  assert.equal(first.pending.length, 2);
  assert.deepEqual(first.proposalRetry, { failedBatchIds: ids, attempts: 1, nextRetryAt: 31_000 });
  assert.equal(isProposalRetryDue(first, 30_999), false);
  assert.equal(isProposalRetryDue(first, 31_000), true);
  assert.equal(markProposalFailed(novelId, ids, 31_000, storage).proposalRetry.nextRetryAt, 91_000);

  // Recording more edits keeps the backoff; consuming after a success clears it.
  const afterRecord = recordEditObservation(novelId, extractManualEditObservation({
    chapterId: "c3", chapterOrder: 3, beforeContent: "天气非常寒冷。", afterContent: "她呵出一团白气。",
  }), storage);
  assert.equal(afterRecord.proposalRetry.attempts, 2);
  assert.equal(markObservationsConsumed(novelId, ids, storage).proposalRetry, undefined);
});

test("D3 explicit approvals, rejections and route choices are queued apart from passive signals", () => {
  const storage = createMemoryStorage();
  const novelId = "queue-signal-novel";
  const base = { chapterId: "c1", chapterOrder: 1, beforeText: "她很难过地离开了。", afterText: "她把钥匙放下，带上了门。" };
  for (const signalSource of ["passive_retention", "model_auto_repair"]) {
    assert.equal(recordAuthorDecisionSignal(novelId, { ...base, signalSource }, storage), null);
  }
  const approved = recordAuthorDecisionSignal(novelId, { ...base, signalSource: "active_approval" }, storage);
  assert.equal(approved.pending[0].signalSource, "active_approval");
  assert.equal(getProposalReadyObservations(approved), null);

  const session = {
    forkChapterId: "c2",
    forkAfterChapterOrder: 2,
    routes: [
      { branchId: "a", label: "正面对质", summary: "当场揭穿旧信真相。" },
      { branchId: "b", label: "暗中调查", summary: "先藏起旧信再追查。" },
    ],
  };
  assert.equal(buildRouteChoiceSignal({ ...session, routes: [session.routes[0]] }, "a"), null);
  const choice = buildRouteChoiceSignal(session, "b");
  assert.match(choice.afterText, /暗中调查/);
  assert.match(choice.beforeText, /正面对质/);
  const state = recordAuthorDecisionSignal(novelId, choice, storage);
  assert.deepEqual(getProposalReadyObservations(state).map((item) => item.signalSource), ["active_approval", "route_choice"]);
});

test("P2-3 editObservationQueue: captures pure-insert and pure-delete paragraph edits with compact anchors", () => {
  const storage = createMemoryStorage();
  const novelId = "queue-insert-delete-novel";
  const longPara = "雨声顺着屋檐滑落。".repeat(42); // > 320 chars

  // Tiny (< 4 chars) pure insertion is still ignored
  assert.equal(
    extractManualEditObservation({
      chapterId: "c1", chapterOrder: 1,
      beforeContent: "第一段内容。",
      afterContent: "第一段内容。\n\n嗯。",
    }),
    null,
  );

  // Pure insertion after a long paragraph stays distinct (never truncated equal to anchor)
  const insertAfterLong = extractManualEditObservation({
    chapterId: "c1", chapterOrder: 1,
    beforeContent: `${longPara}\n\n尾段收束。`,
    afterContent: `${longPara}\n\n她把信封折成细条塞进袖口，指尖发凉。\n\n尾段收束。`,
  });
  assert.ok(insertAfterLong);
  assert.ok(insertAfterLong.beforeText.length >= 1 && insertAfterLong.afterText.length >= 1);
  assert.notEqual(insertAfterLong.beforeText, insertAfterLong.afterText);
  assert.match(insertAfterLong.afterText, /信封折成细条/);

  // Pure insertion at the very start (no prefix, uses suffix anchor)
  const insertAtStart = extractManualEditObservation({
    chapterId: "c1", chapterOrder: 1,
    beforeContent: "原有首段继续推进。",
    afterContent: "天色沉得像浸过水的铁。\n\n原有首段继续推进。",
  });
  assert.ok(insertAtStart);
  assert.notEqual(insertAtStart.beforeText, insertAtStart.afterText);
  assert.match(insertAtStart.afterText, /浸过水的铁/);

  // Pure deletion in the middle / after long paragraph
  const pureDelete = extractManualEditObservation({
    chapterId: "c2", chapterOrder: 2,
    beforeContent: `${longPara}\n\n这一段是作者决定删掉的多余心理独白。\n\n尾段不变。`,
    afterContent: `${longPara}\n\n尾段不变。`,
  });
  assert.ok(pureDelete);
  assert.notEqual(pureDelete.beforeText, pureDelete.afterText);
  assert.match(pureDelete.beforeText, /多余心理独白/);

  // Pure deletion at the very start (uses suffix anchor)
  const deleteAtStart = extractManualEditObservation({
    chapterId: "c2", chapterOrder: 2,
    beforeContent: "开篇先交代一段冗长背景说明。\n\n门铃突然响了。",
    afterContent: "门铃突然响了。",
  });
  assert.ok(deleteAtStart);
  assert.notEqual(deleteAtStart.beforeText, deleteAtStart.afterText);
  assert.match(deleteAtStart.beforeText, /冗长背景说明/);

  // Two pure insert/delete observations are sufficient to trigger proposal
  recordEditObservation(novelId, insertAfterLong, storage);
  const state = recordEditObservation(novelId, pureDelete, storage);
  const ready = getProposalReadyObservations(state);
  assert.ok(ready && ready.length === 2);
});

test("P0-3 changeImpactHandoff: keeps only evidence-anchored conflicts and needs_review motivation items", () => {
  const report = {
    novelId: "n1",
    sourceChapterId: "c1",
    sourceChapterOrder: 1,
    previousContentHash: "aaa",
    nextContentHash: "bbb",
    changeKind: "edit",
    scannedDownstreamChapterCount: 3,
    unchangedDownstreamChapterCount: 1,
    layer1Invalidation: [
      { artifactKind: "chapter_summary", chapterOrder: 1, reason: "stale" },
      { artifactKind: "reader_memory", chapterOrder: 3, reason: "stale" },
    ],
    layer2FactualConflicts: [
      {
        chapterOrder: 2,
        chapterId: "c2",
        chapterTitle: "第二章",
        matchedTerm: "青铜钥匙",
        sourceQuote: "林岚把青铜钥匙压在枕下",
        startOffset: 0,
        endOffset: 11,
        reason: "引用已变更钥匙",
        certainty: "medium",
        suggestedAction: "核对",
      },
      {
        chapterOrder: 3,
        chapterId: "c3",
        chapterTitle: "第三章",
        matchedTerm: "无证据词",
        sourceQuote: "",
        startOffset: 0,
        endOffset: 0,
        reason: "应被过滤",
        certainty: "low",
        suggestedAction: "忽略",
      },
    ],
    layer3MotivationReview: [
      {
        chapterOrder: 2,
        chapterId: "c2",
        chapterTitle: "第二章",
        relatedCharacters: ["林岚"],
        reason: "需复核动机",
        certainty: "medium",
        status: "needs_review",
        authorDecisionRequired: true,
      },
      {
        chapterOrder: 3,
        chapterId: "c3",
        chapterTitle: "第三章",
        relatedCharacters: ["路人"],
        reason: "非 authorDecisionRequired 应被过滤",
        certainty: "low",
        status: "needs_review",
        authorDecisionRequired: false,
      },
    ],
    notes: [],
  };

  assert.equal(shouldDisplayImpactReminder(report), true);
  assert.equal(shouldDisplayImpactReminder({ ...report, scannedDownstreamChapterCount: 0 }), false);

  const filtered = filterEvidenceAnchoredImpact(report);
  assert.equal(filtered.invalidationMinOrder, 1);
  assert.equal(filtered.invalidationMaxOrder, 3);
  assert.equal(filtered.factualConflicts.length, 1);
  assert.equal(filtered.factualConflicts[0].matchedTerm, "青铜钥匙");
  assert.equal(filtered.motivationReviews.length, 1);
  assert.equal(filtered.motivationReviews[0].chapterOrder, 2);

  const zhPrompt = buildHistoricalImpactBookEditPrompt(report, "旧钥匙", "zh-CN");
  assert.match(zhPrompt, /林岚把青铜钥匙压在枕下/);
  assert.match(zhPrompt, /不要直接静默改写后文/);

  const branching = buildHistoricalImpactBranchingPrefill(report, "旧钥匙", "zh-CN");
  assert.equal(branching.forkAfterChapterOrder, 1);
  assert.match(branching.authorQuestion, /青铜钥匙/);
});

test("P0-2 & P0-3 static wiring covers ChapterEditorShell, ChapterReader, NovelWorkspace, DirectorNovelPage, Studio, and NovelChapterEdit", () => {
  const shellSrc = read("../src/pages/novels/components/chapterEditor/ChapterEditorShell.tsx");
  const readerSrc = read("../src/pages/directorNext/workspace/ChapterReader.tsx");
  const workspaceSrc = read("../src/pages/directorNext/workspace/NovelWorkspace.tsx");
  const pageSrc = read("../src/pages/directorNext/DirectorNovelPage.tsx");
  const studioSrc = read("../src/pages/directorNext/workspace/studio/ReaderAndRevisionStudioView.tsx");
  const branchingSrc = read("../src/pages/directorNext/workspace/studio/StoryBranchingSection.tsx");
  const editPageSrc = read("../src/pages/novels/NovelChapterEdit.tsx");

  assert.match(branchingSrc, /useManualEditPreferenceProposal/);
  assert.match(branchingSrc, /recordSignal/);
  assert.match(branchingSrc, /sceneChapterOrder:\s*forkOrder \+ 1/);
  assert.match(branchingSrc, /AuthorPreferenceCandidateBanner/);
  for (const src of [shellSrc, readerSrc]) {
    assert.match(src, /useManualEditPreferenceProposal/);
    assert.match(src, /AuthorPreferenceCandidateBanner/);
    assert.match(src, /useHistoricalChapterImpact/);
    assert.match(src, /HistoricalChapterImpactBanner/);
  }
  assert.match(workspaceSrc, /onHandoffToStoryBranching/);
  assert.match(workspaceSrc, /initialStudioRequest/);
  assert.match(pageSrc, /openStudioRequest/);
  assert.match(pageSrc, /bookEditPrefillPrompt/);
  assert.match(studioSrc, /initialStudioRequest/);
  assert.match(branchingSrc, /initialPrefill/);
  assert.match(branchingSrc, /buildRouteChoiceSignal/);
  assert.match(shellSrc, /recordRevisionDecision\("accepted"/);
  assert.match(shellSrc, /recordRevisionDecision\("rejected"/);
  assert.ok(shellSrc.split("\n").length <= 1300, "ChapterEditorShell must stay within the file size limit");
  assert.match(editPageSrc, /hasDownstreamChapters/);
  assert.match(editPageSrc, /onHandoffToBookEdit/);
  assert.match(editPageSrc, /onHandoffToStoryBranching/);
  // P2-2: ChapterReader marks version-history restores as isSnapshotRestore
  assert.match(readerSrc, /loadedFromVersionHistory/);
  assert.match(readerSrc, /isSnapshotRestore:\s*wasSnapshotRestore/);
  // P2-5: Studio handoff clears consumed request
  assert.match(workspaceSrc, /onConsumeStudioRequest/);
  assert.match(pageSrc, /onConsumeOpenStudioRequest/);
});

test("P0-2 & P0-3 banners render cleanly and fire confirm, revoke, ignore, and handoff callbacks", async (t) => {
  const { require, document, components } = await mountEnvironment(t, "http://localhost/", [
    "export { AuthorPreferenceCandidateBanner } from './components/chapterEditing/AuthorPreferenceCandidateBanner';",
    "export { HistoricalChapterImpactBanner } from './components/chapterEditing/HistoricalChapterImpactBanner';",
    "export { setLocale } from './i18n';",
  ], { visual: true });

  const { act, createElement } = require("react");
  const { createRoot } = require("react-dom/client");
  await components.setLocale("zh-CN");

  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  try {
    let confirmed = null;
    let dismissed = null;
    let revoked = null;
    const candidate = {
      dimension: "emotion",
      title: "克制情绪表达",
      ruleStatement: "多用具体动作呈现情绪波动",
      recommendedScope: "book",
      supportingExamples: [{ beforeText: "她很难过", afterText: "她擦了两遍杯子", chapterOrder: 1 }],
    };

    await act(async () => {
      root.render(
        createElement(components.AuthorPreferenceCandidateBanner, {
          candidates: [candidate],
          recentlyConfirmed: [{ id: "rule-1", title: "已启用规则" }],
          onConfirm: (c) => { confirmed = c; },
          onDismiss: (c) => { dismissed = c; },
          onRevoke: (id) => { revoked = id; },
        }),
      );
    });
    const buttons = Array.from(container.querySelectorAll("button"));
    const confirmBtn = buttons.find((b) => b.textContent?.includes("确认启用"));
    const ignoreBtn = buttons.find((b) => b.textContent?.includes("忽略"));
    const revokeBtn = buttons.find((b) => b.textContent?.includes("撤销"));
    assert.ok(confirmBtn && ignoreBtn && revokeBtn);
    await act(async () => {
      confirmBtn.click();
      ignoreBtn.click();
      revokeBtn.click();
    });
    assert.equal(confirmed?.title, "克制情绪表达");
    assert.equal(dismissed?.title, "克制情绪表达");
    assert.equal(revoked, "rule-1");

    let bookEditPrompt = null;
    let branchingReq = null;
    let impactDismissed = false;
    const impactReport = {
      novelId: "n1",
      sourceChapterId: "c1",
      sourceChapterOrder: 1,
      previousContentHash: "a",
      nextContentHash: "b",
      changeKind: "edit",
      scannedDownstreamChapterCount: 2,
      unchangedDownstreamChapterCount: 1,
      layer1Invalidation: [{ artifactKind: "chapter_summary", chapterOrder: 1, reason: "stale" }],
      layer2FactualConflicts: [{
        chapterOrder: 2,
        chapterId: "c2",
        chapterTitle: "第二章",
        matchedTerm: "青铜钥匙",
        sourceQuote: "林岚紧握青铜钥匙",
        startOffset: 4,
        endOffset: 12,
        reason: "引用",
        certainty: "medium",
        suggestedAction: "核对",
      }],
      layer3MotivationReview: [{
        chapterOrder: 2,
        chapterId: "c2",
        chapterTitle: "第二章",
        relatedCharacters: ["林岚"],
        reason: "需复核动机连贯性",
        certainty: "medium",
        status: "needs_review",
        authorDecisionRequired: true,
      }],
      notes: [],
    };

    await act(async () => {
      root.render(
        createElement(components.HistoricalChapterImpactBanner, {
          report: impactReport,
          chapterTitle: "旧钥匙",
          onDismiss: () => { impactDismissed = true; },
          onHandoffToBookEdit: (p) => { bookEditPrompt = p; },
          onHandoffToStoryBranching: (r) => { branchingReq = r; },
        }),
      );
    });
    assert.match(container.textContent, /林岚紧握青铜钥匙/);
    assert.match(container.textContent, /待作者复核/);
    const impactButtons = Array.from(container.querySelectorAll("button"));
    await act(async () => {
      impactButtons.find((b) => b.textContent?.includes("带入改书助手"))?.click();
      impactButtons.find((b) => b.textContent?.includes("去推演后续分支"))?.click();
      impactButtons.find((b) => b.textContent?.trim() === "忽略")?.click();
    });
    assert.ok(bookEditPrompt?.includes("青铜钥匙"));
    assert.equal(branchingReq?.forkAfterChapterOrder, 1);
    assert.equal(impactDismissed, true);
  } finally {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  }
});

test("P2-4 useHistoricalChapterImpact clears stale report on subsequent no-impact or final-chapter save", async (t) => {
  const { require, document, components } = await mountEnvironment(t, "http://localhost/", [
    "export { useHistoricalChapterImpact } from './components/chapterEditing/useHistoricalChapterImpact';",
    "export { apiClient } from './api/client';",
  ]);

  const { act, createElement } = require("react");
  const { createRoot } = require("react-dom/client");
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);

  const originalPost = components.apiClient.post;
  let mockResponseBody = { success: true, data: { triggered: false, report: null } };
  components.apiClient.post = async () => ({ data: mockResponseBody });
  t.after(() => {
    components.apiClient.post = originalPost;
  });

  let latestHook = null;
  function Harness() {
    latestHook = components.useHistoricalChapterImpact({ novelId: "n-impact" });
    return createElement("div", { "data-has-impact": String(Boolean(latestHook.impactState)) }, latestHook.impactState?.chapterTitle ?? "none");
  }

  try {
    await act(async () => {
      root.render(createElement(Harness));
    });

    // 1. Triggered save sets impactState
    mockResponseBody = {
      success: true,
      data: {
        triggered: true,
        report: {
          novelId: "n-impact",
          sourceChapterId: "c1",
          sourceChapterOrder: 1,
          previousContentHash: "a",
          nextContentHash: "b",
          changeKind: "edit",
          scannedDownstreamChapterCount: 2,
          unchangedDownstreamChapterCount: 0,
          layer1Invalidation: [{ artifactKind: "chapter_summary", chapterOrder: 1, reason: "stale" }],
          layer2FactualConflicts: [],
          layer3MotivationReview: [],
          notes: [],
        },
      },
    };
    await act(async () => {
      await latestHook.analyzeSavedChapter({
        chapterId: "c1", chapterOrder: 1, chapterTitle: "第一章",
        beforeContent: "旧版本内容", afterContent: "新版本内容", hasDownstreamChapters: true,
      });
    });
    assert.equal(latestHook.impactState?.chapterTitle, "第一章");

    // 2. Subsequent no-impact save MUST clear previous report
    mockResponseBody = {
      success: true,
      data: { triggered: false, report: null },
    };
    await act(async () => {
      await latestHook.analyzeSavedChapter({
        chapterId: "c1", chapterOrder: 1, chapterTitle: "第一章",
        beforeContent: "新版本内容", afterContent: "微调后无影响内容", hasDownstreamChapters: true,
      });
    });
    assert.equal(latestHook.impactState, null, "Stale impact banner must clear after a no-impact save");

    // 3. Re-populate then save with hasDownstreamChapters: false MUST also clear
    mockResponseBody = {
      success: true,
      data: {
        triggered: true,
        report: {
          novelId: "n-impact",
          sourceChapterId: "c1",
          sourceChapterOrder: 1,
          previousContentHash: "c",
          nextContentHash: "d",
          changeKind: "edit",
          scannedDownstreamChapterCount: 1,
          unchangedDownstreamChapterCount: 0,
          layer1Invalidation: [{ artifactKind: "chapter_summary", chapterOrder: 1, reason: "stale" }],
          layer2FactualConflicts: [],
          layer3MotivationReview: [],
          notes: [],
        },
      },
    };
    await act(async () => {
      await latestHook.analyzeSavedChapter({
        chapterId: "c1", chapterOrder: 1, chapterTitle: "第一章",
        beforeContent: "微调后无影响内容", afterContent: "再次变更内容", hasDownstreamChapters: true,
      });
    });
    assert.ok(latestHook.impactState);

    await act(async () => {
      await latestHook.analyzeSavedChapter({
        chapterId: "c1", chapterOrder: 1, chapterTitle: "第一章",
        beforeContent: "再次变更内容", afterContent: "末章保存内容", hasDownstreamChapters: false,
      });
    });
    assert.equal(latestHook.impactState, null, "Stale impact banner must clear when hasDownstreamChapters is false");
  } finally {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  }
});

test("P2-5 & P2-6 ReaderAndRevisionStudioView consumes studioRequest once and StoryBranchingSection preserves edits on chapters refresh", async (t) => {
  const { require, document, components } = await mountEnvironment(t, "http://localhost/", [
    "export { ReaderAndRevisionStudioView } from './pages/directorNext/workspace/studio/ReaderAndRevisionStudioView';",
    "export { StoryBranchingSection } from './pages/directorNext/workspace/studio/StoryBranchingSection';",
    "export { apiClient } from './api/client';",
    "export { setLocale } from './i18n';",
  ]);

  const originalGet = components.apiClient.get;
  components.apiClient.get = async () => ({ data: { success: true, data: null } });
  t.after(() => {
    components.apiClient.get = originalGet;
  });

  const { act, createElement } = require("react");
  const { createRoot } = require("react-dom/client");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  await components.setLocale("zh-CN");

  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false, gcTime: 0 },
    },
  });

  const makeChapters = (suffix = "") => [
    { id: "c1", order: 1, title: `第一章${suffix}`, content: "正文一", wordCount: 3, status: "saved", updatedAt: "2026-01-01", qualityDebt: null },
    { id: "c2", order: 2, title: `第二章${suffix}`, content: "正文二", wordCount: 3, status: "saved", updatedAt: "2026-01-01", qualityDebt: null },
  ];
  const makeBook = (chapters) => ({
    novel: { id: "studio-novel-1", title: "测试书" },
    chapters,
    materials: { characters: [] },
  });

  try {
    // P2-5: initialStudioRequest is consumed via callback; remounting with null returns to reader tab
    const consumedNonces = [];
    const req = {
      tab: "branching",
      branchingPrefill: { forkAfterChapterOrder: 1, authorQuestion: "初始预填问题", nonce: 101 },
      nonce: 101,
    };
    await act(async () => {
      root.render(
        createElement(
          QueryClientProvider,
          { client: queryClient },
          createElement(components.ReaderAndRevisionStudioView, {
            key: "mount-1",
            book: makeBook(makeChapters()),
            initialStudioRequest: req,
            onConsumeStudioRequest: (nonce) => consumedNonces.push(nonce),
          }),
        ),
      );
    });
    assert.deepEqual(consumedNonces, [101]);
    const branchingTab1 = Array.from(container.querySelectorAll("[role='tab']")).find((b) => b.getAttribute("aria-selected") === "true");
    assert.ok(branchingTab1?.textContent?.includes("分支") || branchingTab1?.textContent?.includes("推演"));

    await act(async () => {
      root.render(
        createElement(
          QueryClientProvider,
          { client: queryClient },
          createElement(components.ReaderAndRevisionStudioView, {
            key: "mount-2",
            book: makeBook(makeChapters()),
            initialStudioRequest: null,
          }),
        ),
      );
    });
    const tabs2 = Array.from(container.querySelectorAll("[role='tab']"));
    assert.equal(tabs2[0]?.getAttribute("aria-selected"), "true", "Remounting after consumed request must default back to reader tab");

    // P2-6: StoryBranchingSection preserves user-typed question and fork selection across chapters array refresh
    const prefill1 = { forkAfterChapterOrder: 1, authorQuestion: "旧预填问题", nonce: 201 };
    await act(async () => {
      root.render(
        createElement(
          QueryClientProvider,
          { client: queryClient },
          createElement(components.StoryBranchingSection, {
            novelId: "studio-novel-1",
            chapters: makeChapters("A"),
            initialPrefill: prefill1,
          }),
        ),
      );
    });
    const input = container.querySelector("input[type='text']");
    const selectTrigger = () => container.querySelector('[role="combobox"]');
    assert.ok(input && selectTrigger());
    assert.equal(input.value, "旧预填问题");
    assert.equal(selectTrigger().getAttribute("data-select-value"), "1");

    const nativeInputSetter = Object.getOwnPropertyDescriptor(document.defaultView.HTMLInputElement.prototype, "value").set;
    await act(async () => {
      nativeInputSetter.call(input, "作者修改后的问题");
      input.dispatchEvent(new document.defaultView.Event("input", { bubbles: true }));
      selectTrigger().dispatchEvent(new document.defaultView.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    const chapter2Option = [...document.querySelectorAll('[role="option"]')].find((el) => el.textContent?.includes("第 2 章"));
    assert.ok(chapter2Option);
    await act(async () => {
      chapter2Option.dispatchEvent(new document.defaultView.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    assert.equal(input.value, "作者修改后的问题");
    assert.equal(selectTrigger().getAttribute("data-select-value"), "2");

    // Simulate background polling refreshing `chapters` with brand new array & object references
    await act(async () => {
      root.render(
        createElement(
          QueryClientProvider,
          { client: queryClient },
          createElement(components.StoryBranchingSection, {
            novelId: "studio-novel-1",
            chapters: makeChapters("B"),
            initialPrefill: prefill1,
          }),
        ),
      );
    });
    assert.equal(container.querySelector("input[type='text']").value, "作者修改后的问题", "Polling refresh must not overwrite typed question");
    assert.equal(selectTrigger().getAttribute("data-select-value"), "2", "Polling refresh must not overwrite selected fork chapter");

    // A genuinely new nonce updates the prefill
    await act(async () => {
      root.render(
        createElement(
          QueryClientProvider,
          { client: queryClient },
          createElement(components.StoryBranchingSection, {
            novelId: "studio-novel-1",
            chapters: makeChapters("C"),
            initialPrefill: { forkAfterChapterOrder: 1, authorQuestion: "全新预填问题", nonce: 202 },
          }),
        ),
      );
    });
    assert.equal(container.querySelector("input[type='text']").value, "全新预填问题");
    assert.equal(selectTrigger().getAttribute("data-select-value"), "1");
  } finally {
    await act(async () => {
      root.unmount();
    });
    queryClient.clear();
    container.remove();
  }
});

test("D3 hook keeps queued edits when proposing fails, retries after the backoff, and confirms the chosen scope", async (t) => {
  const { require, document, window, components } = await mountEnvironment(t, "http://localhost/", [
    "export { useManualEditPreferenceProposal } from './components/chapterEditing/useManualEditPreferenceProposal';",
    "export { AuthorPreferenceCandidateBanner } from './components/chapterEditing/AuthorPreferenceCandidateBanner';",
    "export { apiClient } from './api/client';",
    "export { setLocale } from './i18n';",
  ], { visual: true });
  const { act, createElement } = require("react");
  const { createRoot } = require("react-dom/client");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  await components.setLocale("zh-CN");

  const storage = createMemoryStorage();
  const win = window ?? globalThis.window;
  Object.defineProperty(win, "localStorage", { configurable: true, value: storage });

  const originalNow = Date.now;
  let now = 1_000_000;
  Date.now = () => now;
  const originalGet = components.apiClient.get;
  const originalPost = components.apiClient.post;
  const posts = [];
  let proposeFails = true;
  const candidate = {
    dimension: "emotion",
    title: "克制情绪表达",
    ruleStatement: "多用具体动作呈现情绪波动",
    recommendedScope: "character",
    supportingExamples: [{ beforeText: "她很难过", afterText: "她擦了两遍杯子", chapterOrder: 1 }],
  };
  const managedGets = [];
  components.apiClient.get = async (url, config) => {
    managedGets.push({ url, params: config?.params });
    return { data: { success: true, data: { characters: [{ id: "char-a", name: "陈默" }], sceneTagOptions: ["雨夜审讯"], groups: [], totalActive: 0 } } };
  };
  components.apiClient.post = async (url, payload) => {
    posts.push({ url, payload });
    if (url.endsWith("/preferences/propose")) {
      if (proposeFails) throw new Error("offline");
      return { data: { success: true, data: { candidates: [candidate] } } };
    }
    return { data: { success: true, data: { id: "rule-1", ...payload } } };
  };
  t.after(() => {
    Date.now = originalNow;
    components.apiClient.get = originalGet;
    components.apiClient.post = originalPost;
  });

  let hook = null;
  function Harness() {
    hook = components.useManualEditPreferenceProposal({ novelId: "hook-novel", chapterOrder: 3, sceneChapterOrder: 4 });
    return createElement(components.AuthorPreferenceCandidateBanner, {
      candidates: hook.candidates,
      recentlyConfirmed: hook.recentlyConfirmed,
      targets: hook.scopeTargets,
      onConfirm: hook.confirmCandidate,
      onDismiss: hook.dismissCandidate,
    });
  }
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false, gcTime: 0 } } });
  const save = (order, beforeContent, afterContent) => act(async () => {
    await hook.recordManualSave({ chapterId: `c${order}`, chapterOrder: order, beforeContent, afterContent });
  });
  const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
  const pending = () => loadEditObservationState("hook-novel", storage).pending.length;
  const proposals = () => posts.filter((item) => item.url.endsWith("/preferences/propose"));

  try {
    await act(async () => {
      root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(Harness)));
    });
    await save(1, "她心里很紧张。", "她把茶杯推远。");
    await save(2, "他十分生气地说话。", "他把门带上了。");
    assert.equal(proposals().length, 1);
    assert.equal(pending(), 2, "a failed proposal must keep the queued edits");

    now += 1_000;
    await save(3, "天气非常寒冷。", "她呵出一团白气。");
    assert.equal(proposals().length, 1, "no retry before the backoff elapses");
    assert.equal(pending(), 3);

    now += 60_000;
    proposeFails = false;
    await save(3, "屋里十分安静。", "只剩挂钟在走。");
    await flush();
    assert.equal(proposals().length, 2);
    assert.equal(proposals()[1].payload.observations.length, 4);
    assert.equal(pending(), 0, "a successful proposal consumes its batch");
    await flush();
    const managed = managedGets.find((item) => String(item.url).includes("/preferences/managed"));
    assert.equal(managed?.params?.chapterOrder, 4, "scene suggestions must use sceneChapterOrder, not the once-scope chapter");

    assert.match(container.textContent, /改前：她很难过/);
    assert.match(container.textContent, /改后：她擦了两遍杯子/);
    const confirmButton = () => Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.includes("确认启用"));
    assert.equal(confirmButton().disabled, true, "a character rule cannot be confirmed before choosing the character");
    const selects = container.querySelectorAll("select");
    assert.equal(selects[0].value, "character");
    const setSelect = Object.getOwnPropertyDescriptor(document.defaultView.HTMLSelectElement.prototype, "value").set;
    await act(async () => {
      setSelect.call(selects[1], "char-a");
      selects[1].dispatchEvent(new document.defaultView.Event("change", { bubbles: true }));
    });
    assert.equal(confirmButton().disabled, false);
    await act(async () => { confirmButton().click(); });
    await flush();
    const confirm = posts.find((item) => item.url.endsWith("/preferences/confirm"));
    assert.equal(confirm.payload.scope, "character");
    assert.equal(confirm.payload.characterId, "char-a");
    assert.equal(confirm.payload.chapterOrder, null);
    assert.match(container.textContent, /仅在角色「陈默」出场的章节生效/);
  } finally {
    await act(async () => { root.unmount(); });
    queryClient.clear();
    container.remove();
  }
});
