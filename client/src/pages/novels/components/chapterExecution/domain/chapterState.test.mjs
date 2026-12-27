import assert from "node:assert/strict";
import test from "node:test";

import {
  classifyChapterQualityLoopRiskFlags,
  hasContinuableChapterQualityLoopRiskFlags,
  readChapterQualityDebtDetails,
} from "@ai-novel/shared/types/chapterQualityLoop";
import {
  chapterHasContinuableQualityLoop,
  chapterMatchesQueueFilter,
  resolveDisplayedChapterStatus,
} from "./chapterState.ts";

function makeChapter(overrides = {}) {
  return {
    id: "chapter-1",
    novelId: "novel-1",
    order: 1,
    title: "第一章",
    content: "这是一段已经保存的正文内容。",
    chapterStatus: "needs_repair",
    generationState: "reviewed",
    riskFlags: null,
    ...overrides,
  };
}

test("failed repair recheck with completionBlocked stays needs_repair for reviewed and repaired chapters", () => {
  const qualityLoops = [
    { overallStatus: "risk", recommendedAction: "patch_repair", completionBlocked: true },
    { overallStatus: "valid", recommendedAction: "continue", completionBlocked: true },
    { overallStatus: "valid", recommendedAction: "continue", allowChapterCompletion: false },
  ];
  for (const qualityLoop of qualityLoops) {
    const riskFlags = JSON.stringify({ qualityLoop });
    assert.equal(classifyChapterQualityLoopRiskFlags(riskFlags), "blocking");
    assert.equal(hasContinuableChapterQualityLoopRiskFlags(riskFlags), false);
    assert.equal(readChapterQualityDebtDetails(riskFlags), null);
    for (const generationState of ["reviewed", "repaired"]) {
      const chapter = makeChapter({ generationState, riskFlags });
      assert.equal(resolveDisplayedChapterStatus(chapter), "needs_repair");
      assert.equal(chapterHasContinuableQualityLoop(chapter), false);
      assert.equal(chapterMatchesQueueFilter(chapter, "review"), true);
      assert.equal(chapterMatchesQueueFilter(chapter, "completed"), false);
    }
  }
});

test("passed repair recheck clears quality debt and displays completed", () => {
  const riskFlags = JSON.stringify({
    qualityLoop: {
      source: "repair_recheck",
      overallStatus: "valid",
      recommendedAction: "continue",
    },
  });
  const chapter = makeChapter({
    chapterStatus: "completed",
    generationState: "approved",
    riskFlags,
  });
  assert.equal(classifyChapterQualityLoopRiskFlags(riskFlags), "none");
  assert.equal(hasContinuableChapterQualityLoopRiskFlags(riskFlags), true);
  assert.equal(readChapterQualityDebtDetails(riskFlags), null);
  assert.equal(resolveDisplayedChapterStatus(chapter), "completed");
  assert.equal(chapterHasContinuableQualityLoop(chapter), true);
  assert.equal(chapterMatchesQueueFilter(chapter, "completed"), true);
});

test("non-blocking deferred quality debt keeps pending_review projection", () => {
  const riskFlags = JSON.stringify({
    qualityLoop: {
      overallStatus: "risk",
      recommendedAction: "patch_repair",
      terminalAction: "defer_and_continue",
    },
  });
  const chapter = makeChapter({ generationState: "reviewed", riskFlags });
  assert.equal(classifyChapterQualityLoopRiskFlags(riskFlags), "non_blocking_quality_debt");
  assert.equal(hasContinuableChapterQualityLoopRiskFlags(riskFlags), true);
  assert.ok(readChapterQualityDebtDetails(riskFlags));
  assert.equal(resolveDisplayedChapterStatus(chapter), "pending_review");
  assert.equal(chapterHasContinuableQualityLoop(chapter), true);
});
