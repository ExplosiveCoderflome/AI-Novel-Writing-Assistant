import test from "node:test";
import { getBatchStageSummaryCoverage } from "@ai-novel/shared/types/director/batchStageSummary";
import assert from "node:assert/strict";
import {
  BATCH_STAGE_SUMMARY_IN_FLIGHT_POLL_MS,
  MAX_STAGE_SUMMARY_SPAN,
  buildFollowUpHandoffPrompt,
  buildFullRecapHandoffPrompt,
  normalizeBatchStageSummaryRange,
  resolveBatchStageSummaryPollInterval,
  resolveDefaultStageSummaryRange,
  resolveProseReviewSafeClose,
  validateStageSummaryRange,
} from "../src/pages/directorNext/workspace/batchSummary/batchStageSummaryViewModel.ts";
import zhBatchStageSummary from "../src/i18n/locales/zh-CN/features/directorNext/batchStageSummary.ts";
import enBatchStageSummary from "../src/i18n/locales/en/features/directorNext/batchStageSummary.ts";

test("resolveDefaultStageSummaryRange picks latest N written chapters and keeps sparse orders within max 20-chapter span", () => {
  assert.equal(resolveDefaultStageSummaryRange([]), null);
  assert.deepEqual(resolveDefaultStageSummaryRange([1]), { from: 1, to: 1 });
  assert.deepEqual(resolveDefaultStageSummaryRange([1, 2, 3, 4, 5], 3), { from: 3, to: 5 });
  assert.deepEqual(resolveDefaultStageSummaryRange([5, 1, 3, 2, 2], 3), { from: 2, to: 5 });
  // Sparse chapters [1, 25, 26] MUST NOT produce 1-26 (span 26 > 20)
  const sparse = resolveDefaultStageSummaryRange([1, 25, 26], 3);
  assert.deepEqual(sparse, { from: 25, to: 26 });
  assert.equal(validateStageSummaryRange(sparse.from, sparse.to), true);
});

test("validateStageSummaryRange enforces valid positive bounds and 20-chapter maximum span", () => {
  assert.equal(validateStageSummaryRange(1, 3), true);
  assert.equal(validateStageSummaryRange(1, MAX_STAGE_SUMMARY_SPAN), true);
  assert.equal(validateStageSummaryRange(1, MAX_STAGE_SUMMARY_SPAN + 1), false);
  assert.equal(validateStageSummaryRange(4, 2), false);
  assert.equal(validateStageSummaryRange(0, 3), false);
});

test("handoff prompt builders generate grounded read-only prompts for single item and full recap", () => {
  const followUpPrompt = buildFollowUpHandoffPrompt(
    { range: { from: 1, to: 3 } },
    {
      id: "f1",
      category: "transition_gap",
      affectedChapterOrders: [2, 3],
      title: "第二章到第三章情绪落差过大",
      detail: "第二章结尾仍在追查线索，第三章开篇直接跳到庆功宴。",
      handoffPrompt: "请在第 3 章开头补足过渡段，说明线索移交结果后再切入宴会。",
    },
  );
  assert.match(followUpPrompt, /第 1–3 章/);
  assert.match(followUpPrompt, /第 2 章、第 3 章/);
  assert.match(followUpPrompt, /补足过渡段/);

  const fullPrompt = buildFullRecapHandoffPrompt({
    id: "rec-1",
    novelId: "n-1",
    runId: null,
    scope: "chapters:1-3",
    range: { from: 1, to: 3 },
    status: "completed",
    triggerMode: "manual",
    generatedAt: "2026-12-16T00:00:00.000Z",
    fingerprint: "fp-1",
    chapterHashes: {},
    chapterOrdersById: {},
    planHashes: {},
    coverageNote: null,
    error: null,
    freshness: { status: "fresh", changedChapterOrders: [], reason: null },
    summary: {
      overallVerdict: "前三章开篇立意明确，但第二章节奏偏快。",
      healthStatus: "minor_drift",
      topPriorities: ["补强第二章人物对话过渡"],
      chapterChecks: [],
      transitions: [],
      pacingAndHooks: {
        payoffVerdict: "阶段爽点清晰",
        hookStrength: "strong",
        rhythmNote: "整体紧凑",
      },
      suggestedFollowUps: [
        {
          id: "f1",
          category: "outline_drift",
          affectedChapterOrders: [2],
          title: "补强对手戏",
          detail: "原细纲中的试探对话被一笔带过。",
          handoffPrompt: "请展开第 2 章试探对话。",
        },
      ],
    },
  });
  assert.match(fullPrompt, /整体结论：前三章开篇立意明确/);
  assert.match(fullPrompt, /补强第二章人物对话过渡/);
  assert.match(fullPrompt, /\[第 2 章\] 补强对手戏/);
});

test("resolveProseReviewSafeClose protects unsaved drafts when handing off to AI Book Edit", () => {
  // 1. Busy submit blocks closing/handoff
  assert.equal(
    resolveProseReviewSafeClose({
      busy: true,
      hasUnsavedDraft: false,
      hasStaleConflicts: false,
      saveStatus: "saved",
      flushDraftNow: () => ({ ok: true, savedAt: "now" }),
    }).action,
    "blocked_busy",
  );

  // 2. Saving state flushes synchronously before closing/handoff
  let flushed = 0;
  const savingOk = resolveProseReviewSafeClose({
    busy: false,
    hasUnsavedDraft: true,
    hasStaleConflicts: false,
    saveStatus: "saving",
    flushDraftNow: () => {
      flushed += 1;
      return { ok: true, savedAt: "2026-12-16T10:00:00Z" };
    },
  });
  assert.equal(flushed, 1);
  assert.equal(savingOk.action, "close_and_handoff");
  assert.equal(savingOk.persistedResult?.ok, true);

  // 3. Saving flush failure prompts discard confirmation instead of losing edits
  const savingErr = resolveProseReviewSafeClose({
    busy: false,
    hasUnsavedDraft: true,
    hasStaleConflicts: false,
    saveStatus: "saving",
    flushDraftNow: () => ({ ok: false, error: "QuotaExceededError", copyableText: "draft" }),
  });
  assert.equal(savingErr.action, "prompt_discard");
  assert.equal(savingErr.persistedResult?.ok, false);

  // 4. Existing save error blocks silent close
  const existingErr = resolveProseReviewSafeClose({
    busy: false,
    hasUnsavedDraft: true,
    hasStaleConflicts: false,
    saveStatus: "error",
    flushDraftNow: () => ({ ok: true, savedAt: "unused" }),
  });
  assert.equal(existingErr.action, "prompt_discard");

  // 5. Already saved draft allows clean close & handoff
  const alreadySaved = resolveProseReviewSafeClose({
    busy: false,
    hasUnsavedDraft: true,
    hasStaleConflicts: false,
    saveStatus: "saved",
    flushDraftNow: () => {
      throw new Error("should not flush when already saved");
    },
  });
  assert.equal(alreadySaved.action, "close_and_handoff");
});

test("normalizeBatchStageSummaryRange and poll interval keep frontend and backend aligned for >20-chapter batches and background runs", () => {
  const normal = normalizeBatchStageSummaryRange({ from: 1, to: 3 });
  assert.deepEqual(normal.range, { from: 1, to: 3 });
  assert.equal(normal.clamped, false);

  const overLimit = normalizeBatchStageSummaryRange({ from: 1, to: 21 });
  assert.deepEqual(overLimit.range, { from: 2, to: 21 });
  assert.equal(overLimit.clamped, true);

  assert.equal(resolveBatchStageSummaryPollInterval({ inFlight: true }), BATCH_STAGE_SUMMARY_IN_FLIGHT_POLL_MS);
  assert.equal(resolveBatchStageSummaryPollInterval({ inFlight: false }), false);
  assert.equal(resolveBatchStageSummaryPollInterval(null), false);
});

test("zh-CN and en batchStageSummary locale bundles have exact key parity and no leaked CJK in en", () => {
  const zhKeys = Object.keys(zhBatchStageSummary).sort();
  const enKeys = Object.keys(enBatchStageSummary).sort();
  assert.deepEqual(enKeys, zhKeys);

  for (const key of enKeys) {
    const zhVal = zhBatchStageSummary[key];
    const enVal = enBatchStageSummary[key];
    assert.equal(typeof zhVal, "string");
    assert.equal(typeof enVal, "string");
    assert.ok(zhVal.trim().length > 0, `zh-CN.${key} must not be empty`);
    assert.ok(enVal.trim().length > 0, `en.${key} must not be empty`);
    assert.equal(/[\u4e00-\u9fff]/.test(enVal), false, `en.${key} must not contain CJK characters: ${enVal}`);
  }
});

test("coverage counts sparse written chapters and the previous boundary separately", () => {
  const coverage = getBatchStageSummaryCoverage({
    chapterOrdersById: { first: 3, last: 5, middle: 4 },
    previousBoundary: { chapterOrder: 1 },
    summary: {
      chapterChecks: [{ chapterOrder: 3 }, { chapterOrder: 3 }, { chapterOrder: 5 }, { chapterOrder: 8 }],
      transitions: [
        { fromOrder: 1, toOrder: 3 }, { fromOrder: 3, toOrder: 5 },
        { fromOrder: 1, toOrder: 3 }, { fromOrder: 4, toOrder: 5 },
      ],
    },
  });
  assert.deepEqual(coverage, { total: 3, checked: 2, missingOrders: [4], transitions: 2, totalTransitions: 3 });
});
