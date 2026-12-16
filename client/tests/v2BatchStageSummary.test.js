import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_STAGE_SUMMARY_SPAN,
  buildFollowUpHandoffPrompt,
  buildFullRecapHandoffPrompt,
  resolveDefaultStageSummaryRange,
  validateStageSummaryRange,
} from "../src/pages/directorNext/workspace/batchSummary/batchStageSummaryViewModel.ts";
import zhBatchStageSummary from "../src/i18n/locales/zh-CN/features/directorNext/batchStageSummary.ts";
import enBatchStageSummary from "../src/i18n/locales/en/features/directorNext/batchStageSummary.ts";

test("resolveDefaultStageSummaryRange picks latest N written chapters and handles empty or sparse orders", () => {
  assert.equal(resolveDefaultStageSummaryRange([]), null);
  assert.deepEqual(resolveDefaultStageSummaryRange([1]), { from: 1, to: 1 });
  assert.deepEqual(resolveDefaultStageSummaryRange([1, 2, 3, 4, 5], 3), { from: 3, to: 5 });
  assert.deepEqual(resolveDefaultStageSummaryRange([5, 1, 3, 2, 2], 3), { from: 2, to: 5 });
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
