const test = require("node:test");
const assert = require("node:assert/strict");

test("quality debt display descriptors identify system explanations and preserve authored reasons",()=>{
  const flags=(codes=[],reason="",pauseReason="")=>JSON.stringify({qualityLoop:{terminalAction:"defer_and_continue",overallStatus:"risk",recommendedAction:"patch_repair",pauseReason,signals:[{status:"risk",reason,issueCodes:codes}]}});
  const unavailable=readChapterQualityDebtDetails(flags(["acceptance_gate_unavailable"],"模型原始诊断"));
  assert.equal(unavailable.reasonUiMessage?.key,"chapterQuality:reviewUnavailable");
  assert.match(unavailable.reason,/审校未完成/);
  const style=readChapterQualityDebtDetails(flags(["style_review_unavailable"]));
  assert.equal(style.reasonUiMessage?.key,"chapterQuality:styleReviewUnavailable");
  const fallback=readChapterQualityDebtDetails(flags());
  assert.equal(fallback.reasonUiMessage?.key,"chapterQuality:localQualityItems");
  assert.equal(readChapterQualityDebtDetails(flags([],"用户中文原因")).reasonUiMessage,undefined);
  assert.equal(readChapterQualityDebtDetails(flags([],"","用户中文暂停说明")).reasonUiMessage,undefined);
});

const {
  buildChapterQualityLoopAssessment,
  classifyChapterQualityLoopRiskFlags,
  hasChapterQualityLoopReplanRequiredRiskFlags,
  hasContinuableChapterQualityLoopRiskFlags,
  readChapterQualityDebtDetails,
} = require("../../shared/dist/types/chapterQualityLoop.js");
const {
  buildChapterQualityLoopChapterUpdate,
} = require("../dist/services/novel/quality/ChapterQualityLoopService.js");
const {
  chapterNeedsRepairTicket,
} = require("../dist/services/novel/director/runtime/DirectorWorkspaceArtifactInventory.js");

function score(overrides = {}) {
  return {
    coherence: 88,
    repetition: 88,
    pacing: 86,
    voice: 85,
    engagement: 88,
    overall: 87,
    ...overrides,
  };
}

test("buildChapterQualityLoopAssessment continues when quality signals are valid", () => {
  const assessment = buildChapterQualityLoopAssessment({
    chapterId: "chapter-1",
    chapterOrder: 1,
    score: score(),
    issues: [],
    evaluatedAt: "2026-04-30T00:00:00.000Z",
  });

  assert.equal(assessment.overallStatus, "valid");
  assert.equal(assessment.recommendedAction, "continue");
  assert.equal(assessment.patchFirstRequired, false);
  assert.equal(assessment.recheckRequired, false);
  assert.equal(assessment.signals.length, 4);
});

test("buildChapterQualityLoopAssessment requires patch-first repair for local quality risk", () => {
  const assessment = buildChapterQualityLoopAssessment({
    chapterId: "chapter-2",
    chapterOrder: 2,
    score: score({ engagement: 68, overall: 70 }),
    issues: [{
      severity: "high",
      category: "pacing",
      evidence: "结尾缺少推进和拉力。",
      fixSuggestion: "补强结尾钩子。",
    }],
    evaluatedAt: "2026-04-30T00:00:00.000Z",
  });

  assert.equal(assessment.overallStatus, "risk");
  assert.equal(assessment.recommendedAction, "patch_repair");
  assert.equal(assessment.patchFirstRequired, true);
  assert.equal(assessment.recheckRequired, true);
});

test("buildChapterQualityLoopAssessment routes rolling window failures to replan", () => {
  const assessment = buildChapterQualityLoopAssessment({
    chapterId: "chapter-3",
    chapterOrder: 3,
    score: score(),
    issues: [],
    runtimePackage: {
      context: {
        chapter: { order: 3 },
      },
      audit: {
        reports: [],
        openIssues: [],
      },
      replanRecommendation: {
        recommended: true,
        action: "stop_for_replan",
        scope: "global_book",
        reason: "连续三章推进偏离主线。",
        blockingIssueIds: ["issue-1"],
        blockingLedgerKeys: [],
        affectedChapterOrders: [3, 4],
      },
      failureClassification: {
        code: "replan_required",
        summary: "章节职责与计划窗口失配。",
        decisionReason: "需要重排邻近章节。",
        blockingObligations: [{
          kind: "goal_change",
          summary: "角色目标变化未兑现。",
          evidence: "正文没有体现目标变化。",
        }],
      },
    },
    evaluatedAt: "2026-04-30T00:00:00.000Z",
  });

  assert.equal(assessment.overallStatus, "invalid");
  assert.equal(assessment.recommendedAction, "replan");
  assert.equal(assessment.patchFirstRequired, false);
  assert.equal(assessment.recheckRequired, true);
  assert.equal(
    assessment.signals.find((signal) => signal.artifactType === "rolling_window_review").status,
    "invalid",
  );
  assert.equal(assessment.rootCauseCode, "replan_required");
  assert.equal(assessment.blockingObligations[0].kind, "goal_change");
});

test("buildChapterQualityLoopAssessment accepts a manual review replan decision without a runtime package", () => {
  const assessment = buildChapterQualityLoopAssessment({
    chapterId: "chapter-manual-replan",
    chapterOrder: 8,
    score: score(),
    issues: [],
    replanRecommendation: {
      recommended: true,
      action: "stop_for_replan",
      scope: "global_book",
      reason: "后续章节窗口需要重新安排。",
      blockingIssueIds: ["issue-manual-replan"],
    },
    evaluatedAt: "2026-04-30T00:00:00.000Z",
  });

  assert.equal(assessment.overallStatus, "invalid");
  assert.equal(assessment.recommendedAction, "replan");
  assert.deepEqual(
    assessment.signals.find((signal) => signal.artifactType === "rolling_window_review").issueCodes,
    ["issue-manual-replan"],
  );
});

test("buildChapterQualityLoopAssessment keeps local replan suggestions as patch repair", () => {
  const assessment = buildChapterQualityLoopAssessment({
    chapterId: "chapter-local-plan",
    chapterOrder: 4,
    score: score({ overall: 74, engagement: 72 }),
    issues: [{
      severity: "high",
      category: "pacing",
      evidence: "本章缺少明确结果。",
      fixSuggestion: "补一个局部兑现结果。",
    }],
    runtimePackage: {
      context: {
        chapter: { order: 4 },
      },
      audit: {
        reports: [],
        openIssues: [],
      },
      replanRecommendation: {
        recommended: true,
        action: "local_patch_plan",
        reason: "局部章节计划需要修正。",
        blockingIssueIds: ["issue-local"],
        blockingLedgerKeys: [],
        affectedChapterOrders: [4],
      },
      failureClassification: {
        code: "draft_obligation_unmet",
        summary: "章节局部义务未满足。",
        decisionReason: "需要局部修复。",
        blockingObligations: [],
      },
    },
    evaluatedAt: "2026-04-30T00:00:00.000Z",
  });

  assert.equal(assessment.recommendedAction, "patch_repair");
  assert.notEqual(assessment.rootCauseCode, "replan_required");
});

test("buildChapterQualityLoopAssessment treats low repetition control as a repair risk", () => {
  const assessment = buildChapterQualityLoopAssessment({
    chapterId: "chapter-repetition",
    chapterOrder: 5,
    score: score({ repetition: 60 }),
    issues: [],
    evaluatedAt: "2026-04-30T00:00:00.000Z",
  });

  assert.equal(assessment.overallStatus, "invalid");
  assert.equal(assessment.recommendedAction, "patch_repair");
});

test("buildChapterQualityLoopAssessment includes prose quality risk as local patch repair input", () => {
  const assessment = buildChapterQualityLoopAssessment({
    chapterId: "chapter-prose-risk",
    chapterOrder: 6,
    score: score(),
    issues: [],
    runtimePackage: {
      context: {
        chapter: { order: 6 },
      },
      audit: {
        reports: [],
        openIssues: [{
          auditType: "mode_fit",
          severity: "high",
          code: "prose_negative_flip",
          evidence: "第 3 行：不是害怕，而是清醒。",
          fixSuggestion: "改成具体动作和感官细节。",
        }],
      },
      failureClassification: {
        code: "none",
        summary: "未触发全局重规划。",
        decisionReason: null,
        blockingObligations: [],
      },
    },
    evaluatedAt: "2026-04-30T00:00:00.000Z",
  });

  const proseSignal = assessment.signals.find((signal) => signal.artifactType === "prose_quality");
  assert.equal(proseSignal.status, "risk");
  assert.deepEqual(proseSignal.issueCodes, ["prose_negative_flip"]);
  assert.equal(assessment.overallStatus, "risk");
  assert.equal(assessment.recommendedAction, "patch_repair");
  assert.equal(assessment.rootCauseCode, "none");
});

test("buildChapterQualityLoopAssessment keeps advisory prose findings non-blocking", () => {
  const assessment = buildChapterQualityLoopAssessment({
    chapterId: "chapter-prose-advisory",
    chapterOrder: 7,
    score: score(),
    issues: [],
    runtimePackage: {
      context: {
        chapter: { order: 7 },
      },
      audit: {
        reports: [],
        openIssues: [{
          auditType: "mode_fit",
          severity: "medium",
          code: "prose_long_paragraph",
          evidence: "第 8 行：段落过长。",
          fixSuggestion: "拆成更短段落。",
        }],
      },
      failureClassification: {
        code: "none",
        summary: "未触发全局重规划。",
        decisionReason: null,
        blockingObligations: [],
      },
    },
    evaluatedAt: "2026-04-30T00:00:00.000Z",
  });

  const proseSignal = assessment.signals.find((signal) => signal.artifactType === "prose_quality");
  assert.equal(proseSignal.status, "valid");
  assert.deepEqual(proseSignal.issueCodes, ["prose_long_paragraph"]);
  assert.equal(assessment.recommendedAction, "continue");
});

test("buildChapterQualityLoopAssessment never escalates a local finding from repair history", () => {
  const assessment = buildChapterQualityLoopAssessment({
    chapterId: "chapter-history",
    chapterOrder: 6,
    score: score({ repetition: 60 }),
    issues: [],
    previousRepairHistory: [
      "[quality_loop old] action=patch_repair budget=rewrite_chapter",
      "[quality_loop old] action=patch_repair budget=replan_window",
      "[quality_loop old] action=patch_repair budget=hard_stop",
    ].join("\n"),
    evaluatedAt: "2026-04-30T00:03:00.000Z",
  });

  assert.equal(assessment.recommendedAction, "patch_repair");
  assert.equal(assessment.patchFirstRequired, true);
  assert.equal(assessment.budget, undefined);
});

test("buildChapterQualityLoopChapterUpdate clears stale repair state after a valid repair recheck", () => {
  const assessment = buildChapterQualityLoopAssessment({
    chapterId: "chapter-4",
    chapterOrder: 4,
    score: score(),
    issues: [],
    evaluatedAt: "2026-04-30T00:00:00.000Z",
  });

  const update = buildChapterQualityLoopChapterUpdate({
    content: "这是一段已保存的正文。",
    riskFlags: JSON.stringify({ qualityLoop: { overallStatus: "risk", recommendedAction: "patch_repair", terminalAction: "defer_and_continue" } }),
    repairHistory: "[quality_loop old] status=invalid action=replan",
    chapterStatus: "needs_repair",
    generationState: "reviewed",
  }, assessment, "repair_recheck");

  assert.equal(update.chapterStatus, "completed");
  assert.equal(update.generationState, "approved");
  assert.equal(typeof update.riskFlags, "string");
  const riskFlags = JSON.parse(update.riskFlags);
  assert.equal(riskFlags.qualityLoop.recommendedAction, "continue");
  assert.equal(riskFlags.qualityLoop.source, "repair_recheck");
  assert.equal(Object.hasOwn(riskFlags.qualityLoop, "completionBlocked"), false);
  assert.equal(Object.hasOwn(riskFlags.qualityLoop, "terminalAction"), false);
  assert.equal(classifyChapterQualityLoopRiskFlags(update.riskFlags), "none");
  assert.equal(hasContinuableChapterQualityLoopRiskFlags(update.riskFlags), true);
  assert.equal(readChapterQualityDebtDetails(update.riskFlags), null);
  assert.equal(chapterNeedsRepairTicket({ chapterStatus: update.chapterStatus, riskFlags: update.riskFlags }), false);
});

test("buildChapterQualityLoopChapterUpdate records repair candidate selection without storing draft text", () => {
  const assessment = buildChapterQualityLoopAssessment({
    chapterId: "chapter-selection",
    chapterOrder: 4,
    score: score({ overall: 70 }),
    issues: [],
    evaluatedAt: "2026-09-07T00:00:00.000Z",
  });
  const repairSelection = {
    selected: "original",
    reasonCode: "original_retained_no_clear_improvement",
    reason: "修复候选没有形成明确的结构化质量改善，因此保留原稿。",
    originalContentHash: "original-hash",
    candidateContentHash: "candidate-hash",
    originalScore: 70,
    candidateScore: 72,
  };

  const update = buildChapterQualityLoopChapterUpdate({
    content: "应只存在于章节正文中的文本",
    riskFlags: null,
    repairHistory: null,
    chapterStatus: "needs_repair",
    generationState: "reviewed",
  }, assessment, "repair_recheck", "defer_and_continue", null, repairSelection);

  const riskFlags = JSON.parse(update.riskFlags);
  assert.deepEqual(riskFlags.qualityLoop.repairSelection, repairSelection);
  assert.equal(update.riskFlags.includes("应只存在于章节正文中的文本"), false);
});

test("buildChapterQualityLoopChapterUpdate marks exhausted auto repair as deferred continue", () => {
  const assessment = buildChapterQualityLoopAssessment({
    chapterId: "chapter-5",
    chapterOrder: 5,
    score: score({ engagement: 69, overall: 70 }),
    issues: [{
      severity: "high",
      category: "pacing",
      evidence: "结尾仍然缺少推进。",
      fixSuggestion: "补足章节收束。",
    }],
    evaluatedAt: "2026-04-30T00:00:00.000Z",
  });

  const update = buildChapterQualityLoopChapterUpdate({
    content: "这是一段已保存的正文。",
    riskFlags: JSON.stringify({ qualityLoop: { recommendedAction: "patch_repair" } }),
    repairHistory: "[quality_loop old] status=invalid action=patch_repair",
    chapterStatus: "needs_repair",
    generationState: "reviewed",
  }, assessment, "repair_recheck", "defer_and_continue");

  assert.equal(update.chapterStatus, "completed");
  assert.equal(update.generationState, "approved");
  assert.equal(typeof update.riskFlags, "string");
  const riskFlags = JSON.parse(update.riskFlags);
  assert.equal(riskFlags.qualityLoop.terminalAction, "defer_and_continue");
  assert.equal(riskFlags.qualityLoop.source, "repair_recheck");
  assert.match(update.repairHistory, /terminal=defer_and_continue/);
});

test("buildChapterQualityLoopChapterUpdate keeps a blocked manual review at a recoverable reviewed state", () => {
  const assessment = buildChapterQualityLoopAssessment({
    chapterId: "chapter-manual-blocked",
    chapterOrder: 9,
    score: score({ overall: 68, engagement: 66 }),
    issues: [{
      severity: "high",
      category: "pacing",
      evidence: "本章没有形成有效推进。",
      fixSuggestion: "补足本章结果。",
    }],
    evaluatedAt: "2026-04-30T00:00:00.000Z",
  });

  const update = buildChapterQualityLoopChapterUpdate({
    content: "这是一段已保存的正文。",
    riskFlags: null,
    repairHistory: null,
    chapterStatus: "generating",
    generationState: "drafted",
  }, assessment, "manual_review");

  assert.equal(update.chapterStatus, "needs_repair");
  assert.equal(update.generationState, "reviewed");
});

test("buildChapterQualityLoopChapterUpdate keeps chapter non-completed and blocking when allowChapterCompletion is false", () => {
  const assessment = buildChapterQualityLoopAssessment({
    chapterId: "chapter-repair-rejected",
    chapterOrder: 10,
    score: score({ coherence: 84, repetition: 82, pacing: 82, voice: 82, engagement: 82, overall: 84 }),
    issues: [],
    evaluatedAt: "2026-04-30T00:00:00.000Z",
  });

  assert.equal(assessment.recommendedAction, "continue");
  const update = buildChapterQualityLoopChapterUpdate(
    {
      content: "这是一段已保存的正文。",
      riskFlags: JSON.stringify({
        qualityLoop: {
          overallStatus: "risk",
          recommendedAction: "patch_repair",
          terminalAction: "defer_and_continue",
        },
      }),
      repairHistory: null,
      chapterStatus: "generating",
      generationState: "repaired",
    },
    assessment,
    "repair_recheck",
    null,
    null,
    null,
    { allowChapterCompletion: false },
  );

  assert.equal(update.chapterStatus, "needs_repair");
  assert.equal(update.generationState, "reviewed");
  const qualityLoop = JSON.parse(update.riskFlags).qualityLoop;
  assert.equal(qualityLoop.overallStatus, "risk");
  assert.equal(qualityLoop.recommendedAction, "patch_repair");
  assert.equal(qualityLoop.patchFirstRequired, true);
  assert.equal(qualityLoop.recheckRequired, true);
  assert.equal(qualityLoop.completionBlocked, true);
  assert.equal(Object.hasOwn(qualityLoop, "terminalAction"), false);
  assert.equal(classifyChapterQualityLoopRiskFlags(update.riskFlags), "blocking");
  assert.equal(hasContinuableChapterQualityLoopRiskFlags(update.riskFlags), false);
  assert.equal(readChapterQualityDebtDetails(update.riskFlags), null);
  assert.equal(hasChapterQualityLoopReplanRequiredRiskFlags(update.riskFlags), false);
  assert.equal(chapterNeedsRepairTicket({ chapterStatus: update.chapterStatus, riskFlags: update.riskFlags }), true);
  assert.match(update.repairHistory, /status=risk action=patch_repair completion_blocked=true/);

  const deferredBlocked = buildChapterQualityLoopChapterUpdate(
    {
      content: "这是一段已保存的正文。",
      riskFlags: null,
      repairHistory: null,
      chapterStatus: "generating",
      generationState: "repaired",
    },
    assessment,
    "repair_recheck",
    "defer_and_continue",
    null,
    null,
    { allowChapterCompletion: false },
  );
  const deferredBlockedLoop = JSON.parse(deferredBlocked.riskFlags).qualityLoop;
  assert.equal(Object.hasOwn(deferredBlockedLoop, "terminalAction"), false);
  assert.equal(deferredBlockedLoop.completionBlocked, true);
  assert.equal(classifyChapterQualityLoopRiskFlags(deferredBlocked.riskFlags), "blocking");
  assert.equal(hasContinuableChapterQualityLoopRiskFlags(deferredBlocked.riskFlags), false);
  assert.equal(readChapterQualityDebtDetails(deferredBlocked.riskFlags), null);
  assert.equal(
    chapterNeedsRepairTicket({ chapterStatus: deferredBlocked.chapterStatus, riskFlags: deferredBlocked.riskFlags }),
    true,
  );
});

test("quality loop projection classifies explicit completion-blocked valid/continue flags as blocking", () => {
  for (const extra of [{ completionBlocked: true }, { allowChapterCompletion: false }]) {
    const riskFlags = JSON.stringify({
      qualityLoop: {
        overallStatus: "valid",
        recommendedAction: "continue",
        ...extra,
      },
    });
    assert.equal(classifyChapterQualityLoopRiskFlags(riskFlags), "blocking");
    assert.equal(hasContinuableChapterQualityLoopRiskFlags(riskFlags), false);
    assert.equal(readChapterQualityDebtDetails(riskFlags), null);
    assert.equal(hasChapterQualityLoopReplanRequiredRiskFlags(riskFlags), false);
  }
});

test("quality loop projection classifies deferred patch repair as non-blocking debt", () => {
  const riskFlags = JSON.stringify({
    qualityLoop: {
      overallStatus: "invalid",
      recommendedAction: "patch_repair",
      rootCauseCode: "draft_repair_exhausted",
      terminalAction: "defer_and_continue",
    },
  });

  assert.equal(classifyChapterQualityLoopRiskFlags(riskFlags), "non_blocking_quality_debt");
  assert.equal(hasContinuableChapterQualityLoopRiskFlags(riskFlags), true);
});

test("quality loop projection classifies deferred prose risk as non-blocking debt", () => {
  const riskFlags = JSON.stringify({
    qualityLoop: {
      overallStatus: "risk",
      recommendedAction: "patch_repair",
      rootCauseCode: "draft_repair_exhausted",
      terminalAction: "defer_and_continue",
      signals: [{
        artifactType: "prose_quality",
        status: "risk",
        issueCodes: ["prose_ai_self_reference"],
      }],
    },
  });

  assert.equal(classifyChapterQualityLoopRiskFlags(riskFlags), "non_blocking_quality_debt");
  assert.equal(hasContinuableChapterQualityLoopRiskFlags(riskFlags), true);
});

test("quality debt details read source, current repair attempts, reason and unresolved issue codes", () => {
  const details = readChapterQualityDebtDetails(JSON.stringify({
    qualityLoop: {
      terminalAction: "defer_and_continue",
      source: "repair_recheck",
      evaluatedAt: "2026-08-31T10:00:00.000Z",
      overallStatus: "risk",
      recommendedAction: "patch_repair",
      qualityDebtAttribution: {
        repairAttemptsUsed: 0,
        repairAttemptsAllowed: 0,
        firstFailureIssueCodes: ["old_issue"],
        secondFailureIssueCodes: ["current_issue"],
      },
      signals: [{
        artifactType: "prose_quality",
        status: "risk",
        reason: "章节结尾缺少有效推进。",
        issueCodes: ["current_issue", "signal_issue"],
      }],
    },
  }));

  assert.deepEqual(details, {
    source: "repair_recheck",
    evaluatedAt: "2026-08-31T10:00:00.000Z",
    repairAttemptsUsed: 0,
    repairAttemptsAllowed: 0,
    reason: "章节结尾缺少有效推进。",
    issueCodes: ["current_issue", "signal_issue"],
  });
});

test("quality debt details keep unknown historical repair attempts explicit", () => {
  const details = readChapterQualityDebtDetails(JSON.stringify({
    qualityLoop: {
      terminalAction: "defer_and_continue",
      overallStatus: "invalid",
      recommendedAction: "patch_repair",
    },
  }));

  assert.equal(details?.repairAttemptsUsed, null);
  assert.equal(details?.repairAttemptsAllowed, 1);
  assert.equal(details?.source, null);
  assert.equal(readChapterQualityDebtDetails("{}"), null);
});

test("quality debt details exclude cleared reviews and explicit replanning", () => {
  const cleared = JSON.stringify({
    qualityLoop: {
      source: "repair_recheck",
      overallStatus: "valid",
      recommendedAction: "continue",
    },
  });
  const replan = JSON.stringify({
    qualityLoop: {
      terminalAction: "defer_and_continue",
      rootCauseCode: "replan_required",
      recommendedAction: "replan",
    },
  });

  assert.equal(readChapterQualityDebtDetails(cleared), null);
  assert.equal(readChapterQualityDebtDetails(replan), null);
});

test("quality loop projection treats deferred local obligation gaps as non-blocking debt", () => {
  const riskFlags = JSON.stringify({
    qualityLoop: {
      overallStatus: "risk",
      recommendedAction: "patch_repair",
      rootCauseCode: "draft_obligation_unmet",
      terminalAction: "defer_and_continue",
      blockingObligations: [{ kind: "must_hit_now", summary: "补足本章目标变化" }],
    },
  });

  assert.equal(classifyChapterQualityLoopRiskFlags(riskFlags), "non_blocking_quality_debt");
  assert.equal(hasContinuableChapterQualityLoopRiskFlags(riskFlags), true);
});

test("quality loop projection keeps replan required blocking even when deferred", () => {
  const riskFlags = JSON.stringify({
    qualityLoop: {
      overallStatus: "invalid",
      recommendedAction: "replan",
      rootCauseCode: "replan_required",
      terminalAction: "defer_and_continue",
      blockingObligations: [{ kind: "must_hit_now", summary: "比武环节" }],
    },
  });

  assert.equal(classifyChapterQualityLoopRiskFlags(riskFlags), "blocking");
  assert.equal(hasContinuableChapterQualityLoopRiskFlags(riskFlags), false);
});

test("quality loop replan flag is exposed separately from ordinary quality debt", () => {
  const qualityDebt = JSON.stringify({
    qualityLoop: {
      recommendedAction: "patch_repair",
      terminalAction: "defer_and_continue",
    },
  });
  const replan = JSON.stringify({
    qualityLoop: {
      recommendedAction: "replan",
      rootCauseCode: "replan_required",
    },
  });

  assert.equal(hasChapterQualityLoopReplanRequiredRiskFlags(qualityDebt), false);
  assert.equal(hasChapterQualityLoopReplanRequiredRiskFlags(replan), true);
});

test("buildChapterQualityLoopAssessment marks style_review_unavailable as prose_quality risk instead of valid continue", () => {
  const assessment = buildChapterQualityLoopAssessment({
    chapterId: "chapter-style-unavailable",
    chapterOrder: 11,
    score: score({ coherence: 90, repetition: 90, pacing: 90, voice: 90, engagement: 90, overall: 90 }),
    issues: [],
    runtimePackage: {
      context: { chapter: { order: 11 } },
      meta: { riskTags: ["style_review_unavailable"] },
      audit: {
        reports: [],
        openIssues: [{
          auditType: "mode_fit",
          severity: "medium",
          code: "style_review_unavailable",
          evidence: "写法检查引用校验失败。",
          fixSuggestion: "正文已保留，请从章节页面重新检查写法。",
        }],
      },
      failureClassification: {
        code: "none",
        summary: "未触发全局重规划。",
        decisionReason: null,
        blockingObligations: [],
      },
    },
    evaluatedAt: "2026-12-26T00:00:00.000Z",
  });

  const proseSignal = assessment.signals.find((signal) => signal.artifactType === "prose_quality");
  assert.equal(proseSignal.status, "risk");
  assert.deepEqual(proseSignal.issueCodes, ["style_review_unavailable"]);
  assert.match(proseSignal.reason, /写法检查未完成/);
  assert.equal(assessment.overallStatus, "risk");
  assert.equal(assessment.recommendedAction, "patch_repair");
  assert.equal(assessment.patchFirstRequired, true);
  assert.equal(assessment.recheckRequired, true);

  const blockedUpdate = buildChapterQualityLoopChapterUpdate(
    {
      content: "已有正文。",
      riskFlags: null,
      repairHistory: null,
      chapterStatus: "needs_repair",
      generationState: "reviewed",
    },
    assessment,
    "repair_recheck",
    null,
    null,
    null,
    { allowChapterCompletion: false },
  );
  assert.equal(blockedUpdate.chapterStatus, "needs_repair");
  assert.equal(blockedUpdate.generationState, "reviewed");
  assert.match(blockedUpdate.repairHistory, /prose_quality:risk/);
  assert.equal(classifyChapterQualityLoopRiskFlags(blockedUpdate.riskFlags), "blocking");
  assert.equal(hasContinuableChapterQualityLoopRiskFlags(blockedUpdate.riskFlags), false);

  const deferredUpdate = buildChapterQualityLoopChapterUpdate(
    {
      content: "已有正文。",
      riskFlags: null,
      repairHistory: null,
      chapterStatus: "needs_repair",
      generationState: "reviewed",
    },
    assessment,
    "pipeline_review",
    "defer_and_continue",
  );
  assert.equal(classifyChapterQualityLoopRiskFlags(deferredUpdate.riskFlags), "non_blocking_quality_debt");
  const details = readChapterQualityDebtDetails(deferredUpdate.riskFlags);
  assert.ok(details);
  assert.equal(details.reasonUiMessage?.key, "chapterQuality:styleReviewUnavailable");
  assert.ok(details.issueCodes.includes("style_review_unavailable"));
});
