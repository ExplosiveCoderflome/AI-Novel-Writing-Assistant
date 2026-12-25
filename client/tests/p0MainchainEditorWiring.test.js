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
  normalizeConfirmPreferenceScope,
  recordEditObservation,
} from "../src/lib/authorPreferences/editObservationQueue.ts";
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

test("P0-2 editObservationQueue: ignores passive/no-op/snapshot saves, requires >= 2 active edits, deduplicates, and normalizes scope", () => {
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

  // Scope normalization ensures character/scene without explicit ids confirm as book scope
  assert.deepEqual(normalizeConfirmPreferenceScope({ recommendedScope: "character" }, 2), { scope: "book", chapterOrder: null });
  assert.deepEqual(normalizeConfirmPreferenceScope({ recommendedScope: "once" }, 3), { scope: "once", chapterOrder: 3 });

  // Dismiss filters candidate and consume clears queue
  const candidate = { dimension: "emotion", title: "克制情绪", ruleStatement: "优先写动作", recommendedScope: "book", supportingExamples: [] };
  const afterDismiss = dismissPreferenceCandidate(novelId, candidate, storage);
  assert.equal(filterDismissedCandidates([candidate], afterDismiss.dismissedSignatures).length, 0);

  markObservationsConsumed(novelId, undefined, storage);
  assert.equal(loadEditObservationState(novelId, storage).pending.length, 0);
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
  assert.match(editPageSrc, /hasDownstreamChapters/);
  assert.match(editPageSrc, /onHandoffToBookEdit/);
  assert.match(editPageSrc, /onHandoffToStoryBranching/);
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
