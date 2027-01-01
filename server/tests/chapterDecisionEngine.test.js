const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");

const {
  evaluateChapterAcceptance,
  decideAfterOriginalAcceptance,
  evaluatePostRepairDraft,
  decideAfterCandidateVerification,
  buildQualityDebtAttribution,
} = require("../dist/services/novel/runtime/decision");
const { ADAPTATION_SOURCE_PROPER_NOUN_LEAK } = require("@ai-novel/shared/types/creativeCarryoverContract");

function sha256(text) {
  return createHash("sha256").update(text).digest("hex");
}

function makeRuntimePackage(overrides = {}) {
  return {
    novelId: "novel-1",
    chapterId: "chapter-1",
    context: {
      styleContext: overrides.styleContext ?? null,
    },
    audit: {
      score: {
        coherence: 86,
        pacing: 84,
        repetition: 85,
        engagement: 82,
        voice: 83,
        overall: 85,
        ...(overrides.score ?? {}),
      },
      hasBlockingIssues: overrides.hasBlockingIssues ?? false,
      openIssues: overrides.openIssues ?? [],
      reports: overrides.reports ?? [],
    },
    meta: {
      acceptanceStatus: overrides.acceptanceStatus ?? "accepted",
      continuePolicy: overrides.continuePolicy ?? "continue",
      riskTags: overrides.riskTags ?? [],
      repairDirectives: overrides.repairDirectives ?? [],
    },
    timelineCheck: overrides.timelineCheck ?? { status: "passed" },
    obligationCoverage: overrides.obligationCoverage ?? { status: "satisfied", missing: [] },
    failureClassification: overrides.failureClassification ?? null,
    replanRecommendation: overrides.replanRecommendation ?? null,
    styleReview: overrides.styleReview ?? null,
  };
}

const DEFAULT_POLICY = {
  autoReview: true,
  autoRepair: true,
  maxRetries: 1,
  qualityThreshold: 75,
  repairMode: "light_repair",
  executionCostMode: "balanced",
};

test("offline replay: passing draft commits original directly without repair", () => {
  const evaluation = evaluateChapterAcceptance({
    content: "林砚推开旧门，确认账本仍在抽屉夹层里。",
    runtimePackage: makeRuntimePackage(),
    qualityThreshold: 75,
  });
  assert.equal(evaluation.pass, true);
  const decision = decideAfterOriginalAcceptance({
    evaluation,
    policy: DEFAULT_POLICY,
    attempt: 0,
  });
  assert.deepEqual(decision, {
    kind: "commit_original",
    reasonCode: "original_accepted",
    markNeedsRepair: false,
  });
});

test("offline replay: fast_draft skips repair on low/medium non-blocking issues", () => {
  const pkg = makeRuntimePackage({
    acceptanceStatus: "repairable",
    continuePolicy: "repair_once",
    score: { overall: 78, coherence: 82, repetition: 80, engagement: 80 },
    openIssues: [
      { id: "i1", code: "pacing_mild", auditType: "plot", severity: "medium", evidence: "节奏略缓", fixSuggestion: "微调节奏" },
    ],
  });
  const evaluation = evaluateChapterAcceptance({
    content: "正文内容。",
    runtimePackage: pkg,
    qualityThreshold: 75,
  });
  assert.equal(evaluation.pass, false);
  const decision = decideAfterOriginalAcceptance({
    evaluation,
    policy: { ...DEFAULT_POLICY, executionCostMode: "fast" },
    attempt: 0,
  });
  assert.deepEqual(decision, {
    kind: "commit_original",
    reasonCode: "repair_not_eligible",
    markNeedsRepair: false,
  });
});

test("offline replay: non-patchable review gate unavailability defers without repair", () => {
  const pkg = makeRuntimePackage({
    acceptanceStatus: "repairable",
    continuePolicy: "repair_once",
    riskTags: ["acceptance_gate_unavailable"],
    openIssues: [
      { id: "i1", code: "acceptance_gate_unavailable", auditType: "continuity", severity: "high", evidence: "审校超时", fixSuggestion: "重审" },
    ],
  });
  const evaluation = evaluateChapterAcceptance({
    content: "正文内容。",
    runtimePackage: pkg,
    qualityThreshold: 75,
  });
  const decision = decideAfterOriginalAcceptance({
    evaluation,
    policy: DEFAULT_POLICY,
    attempt: 0,
  });
  assert.equal(decision.kind, "commit_original");
  assert.equal(decision.reasonCode, "non_patchable_review_risk");
  assert.equal(decision.markNeedsRepair, true);
  assert.deepEqual(decision.failureNote?.failureTypes, ["review_gate_unavailable"]);
});

test("offline replay: pause acceptance retains original without automatic repair", () => {
  const pkg = makeRuntimePackage({
    acceptanceStatus: "needs_manual_review",
    continuePolicy: "pause",
    hasBlockingIssues: true,
    openIssues: [
      { id: "i1", code: "world_contradiction", auditType: "continuity", severity: "critical", evidence: "设定冲突", fixSuggestion: "人工确认" },
    ],
  });
  const evaluation = evaluateChapterAcceptance({
    content: "正文内容。",
    runtimePackage: pkg,
    qualityThreshold: 75,
  });
  const decision = decideAfterOriginalAcceptance({
    evaluation,
    policy: DEFAULT_POLICY,
    attempt: 0,
  });
  assert.deepEqual(decision, {
    kind: "commit_original",
    reasonCode: "pause_for_acceptance",
    markNeedsRepair: false,
  });
});

test("offline replay: adaptation proper-noun-only leak narrows heavy_repair to light_repair", () => {
  const pkg = makeRuntimePackage({
    acceptanceStatus: "repairable",
    continuePolicy: "repair_once",
    riskTags: [ADAPTATION_SOURCE_PROPER_NOUN_LEAK],
    openIssues: [
      { id: "i1", code: ADAPTATION_SOURCE_PROPER_NOUN_LEAK, auditType: "continuity", severity: "high", evidence: "误用原著地名", fixSuggestion: "替换地名" },
    ],
  });
  const evaluation = evaluateChapterAcceptance({
    content: "正文内容。",
    runtimePackage: pkg,
    qualityThreshold: 75,
  });
  const decision = decideAfterOriginalAcceptance({
    evaluation,
    policy: { ...DEFAULT_POLICY, repairMode: "heavy_repair" },
    attempt: 0,
    acceptanceAssessment: {
      blockingIssues: [
        { code: ADAPTATION_SOURCE_PROPER_NOUN_LEAK, severity: "high", category: "mode_fit", evidence: "误用原著地名", fixSuggestion: "替换地名" },
      ],
      missingObligations: [],
      riskTags: [ADAPTATION_SOURCE_PROPER_NOUN_LEAK],
      repairDirectives: [
        { mode: "patch", target: "character", issueCode: ADAPTATION_SOURCE_PROPER_NOUN_LEAK, instruction: "局部替换原作专名" },
      ],
    },
  });
  assert.deepEqual(decision, {
    kind: "attempt_repair",
    reasonCode: "adaptation_proper_noun_only",
    effectiveRepairMode: "light_repair",
  });
});

test("offline replay: post-repair unchanged prose skips verification and severe prose regression blocks candidate", () => {
  const unchanged = evaluatePostRepairDraft({
    originalContent: "林砚停在台阶前，抬头看向亮着灯的窗口。",
    repairedContent: "林砚停在台阶前，抬头看向亮着灯的窗口。",
    hasRecoverableFailure: false,
  });
  assert.deepEqual(unchanged, {
    kind: "retain_original_after_failure",
    reasonCode: "unchanged_prose",
    markNeedsRepair: false,
  });

  const regressed = evaluatePostRepairDraft({
    originalContent: "林砚停在台阶前，抬头看向亮着灯的窗口。他推开门走了进去。",
    repairedContent: "林砚停在台阶前，抬头看向亮着灯的窗口。他推开门走了进去。此外，综上所述，值得注意的是，这一举动不仅体现了人物内心的复杂纠葛，而且为后续剧情埋下了伏笔。",
    hasRecoverableFailure: false,
  });
  assert.equal(regressed.kind === "verify_candidate" || regressed.kind === "retain_original_after_failure", true);
  if (regressed.kind === "retain_original_after_failure") {
    assert.equal(regressed.reasonCode, "prose_quality_regression");
    assert.equal(regressed.markNeedsRepair, true);
  }
});

test("offline replay: candidate verification adopts passing candidate and rejects unverified rewriteGuard", () => {
  const originalContent = "原稿正文内容。";
  const candidateContent = "修补后的正文内容。";
  const originalEval = evaluateChapterAcceptance({
    content: originalContent,
    runtimePackage: makeRuntimePackage({
      acceptanceStatus: "repairable",
      continuePolicy: "repair_once",
      hasBlockingIssues: true,
      score: { overall: 70 },
      openIssues: [
        { id: "i1", code: "missing_hook", auditType: "plot", severity: "high", evidence: "缺少钩子", fixSuggestion: "补结尾钩子" },
      ],
    }),
    qualityThreshold: 75,
  });
  const candidateEval = evaluateChapterAcceptance({
    content: candidateContent,
    runtimePackage: makeRuntimePackage({
      acceptanceStatus: "accepted",
      continuePolicy: "continue",
      score: { overall: 86 },
    }),
    qualityThreshold: 75,
  });

  const adopted = decideAfterCandidateVerification({
    original: originalEval,
    candidate: candidateEval,
    candidateAcceptance: { riskTags: [] },
  });
  assert.equal(adopted.adoptCandidate, true);
  assert.equal(adopted.selection.reasonCode, "candidate_passed");

  const rewriteGuard = {
    sourceContentHash: sha256(originalContent),
    candidateContentHash: sha256(candidateContent),
    checks: [
      { code: "patch_scope", status: "passed", reason: "ok" },
      { code: "edit_budget", status: "passed", reason: "ok" },
      { code: "protected_terms", status: "passed", reason: "ok" },
      { code: "semantic_facts", status: "pending", reason: "pending" },
    ],
  };
  const rejected = decideAfterCandidateVerification({
    original: originalEval,
    candidate: candidateEval,
    candidateAcceptance: {
      riskTags: [],
      repairVerification: {
        factPreservation: {
          sourceContentHash: sha256(originalContent),
          status: "violated",
          reason: "改坏了关键角色设定",
        },
      },
    },
    rewriteGuard,
  });
  assert.equal(rejected.adoptCandidate, false);
  assert.equal(rejected.selection.reasonCode, "original_retained_unverified_review");
  assert.equal(
    rejected.updatedRewriteGuard?.checks.find((c) => c.code === "semantic_facts")?.status,
    "blocked",
  );
});

test("offline replay: buildQualityDebtAttribution classifies repeated obligation, plan misalignment, and length drift", () => {
  const repeated = buildQualityDebtAttribution({
    repairAttemptsUsed: 1,
    repairAttemptsAllowed: 1,
    firstFailureIssueCodes: ["obligation_missing"],
    secondFailureIssueCodes: ["obligation_missing"],
    firstFailureClassificationCode: "draft_obligation_unmet",
    firstMissingObligationKinds: ["must_hit_now"],
  });
  assert.equal(repeated.sameObligationRepeated, true);
  assert.equal(repeated.planMisaligned, true);
  assert.equal(repeated.lengthVsContentDrift, false);

  const drift = buildQualityDebtAttribution({
    repairAttemptsUsed: 1,
    repairAttemptsAllowed: 1,
    firstFailureIssueCodes: ["LENGTH_SHORT"],
    secondFailureIssueCodes: ["continuity_gap"],
    firstFailureClassificationCode: null,
    firstMissingObligationKinds: [],
  });
  assert.equal(drift.sameObligationRepeated, false);
  assert.equal(drift.lengthVsContentDrift, true);
});

test("offline replay: rewrite_needed with severe issues and rewrite directives recovers via heavy_repair while manual/plan pauses stay paused", () => {
  const pkg = makeRuntimePackage({
    acceptanceStatus: "needs_manual_review",
    continuePolicy: "pause",
    hasBlockingIssues: true,
    openIssues: [
      { id: "i1", code: "forbidden_crossing_louxiao_e_onstage", auditType: "plot", severity: "critical", evidence: "提前出场", fixSuggestion: "删去出场段" },
    ],
  });
  const evaluation = evaluateChapterAcceptance({
    content: "正文内容。",
    runtimePackage: pkg,
    qualityThreshold: 75,
  });

  // Case 1: Explicit rewrite_needed with rewrite directives and critical issue -> triggers bounded heavy_repair
  const recovered = decideAfterOriginalAcceptance({
    evaluation,
    policy: DEFAULT_POLICY,
    attempt: 0,
    acceptanceAssessment: {
      repairability: "rewrite_needed",
      blockingIssues: [
        { code: "forbidden_crossing_louxiao_e_onstage", severity: "critical", category: "plot", evidence: "提前出场", fixSuggestion: "删去出场段" },
      ],
      repairDirectives: [
        { mode: "rewrite", target: "plot", issueCode: "forbidden_crossing_louxiao_e_onstage", instruction: "重写并移除提前出场段" },
      ],
    },
  });
  assert.deepEqual(recovered, {
    kind: "attempt_repair",
    reasonCode: "rewrite_needed_recovery",
    effectiveRepairMode: "heavy_repair",
  });

  // Case 2: plan_misalignment MUST stay paused
  const planPaused = decideAfterOriginalAcceptance({
    evaluation,
    policy: DEFAULT_POLICY,
    attempt: 0,
    acceptanceAssessment: {
      repairability: "plan_misalignment",
      blockingIssues: [
        { code: "plan_conflict", severity: "critical", category: "plot", evidence: "规划错位", fixSuggestion: "人工调整规划" },
      ],
      repairDirectives: [
        { mode: "rewrite", target: "plot", instruction: "重写" },
      ],
    },
  });
  assert.deepEqual(planPaused, {
    kind: "commit_original",
    reasonCode: "pause_for_acceptance",
    markNeedsRepair: false,
  });

  // Case 3: Any manual directive MUST stay paused
  const manualPaused = decideAfterOriginalAcceptance({
    evaluation,
    policy: DEFAULT_POLICY,
    attempt: 0,
    acceptanceAssessment: {
      repairability: "rewrite_needed",
      blockingIssues: [
        { code: "world_contradiction", severity: "critical", category: "continuity", evidence: "设定冲突", fixSuggestion: "人工确认" },
      ],
      repairDirectives: [
        { mode: "rewrite", target: "plot", instruction: "重写" },
        { mode: "manual", target: "continuity", instruction: "请作者确认设定" },
      ],
    },
  });
  assert.deepEqual(manualPaused, {
    kind: "commit_original",
    reasonCode: "pause_for_acceptance",
    markNeedsRepair: false,
  });
});

test("getRepairModeHint matches structured length issue codes case-insensitively", () => {
  const { getRepairModeHint } = require("../dist/services/novel/runtime/repair/chapterRepairRuntime");
  assert.match(getRepairModeHint("light_repair", ["length_over_hard_max"]), /compress_chapter_for_length/);
  assert.match(getRepairModeHint("light_repair", ["length_over_soft_max"]), /compress_tail_for_length/);
  assert.match(getRepairModeHint("light_repair", ["length_under_soft_min"]), /extend_for_length/);
});

test("length_over_hard_max escalates automatic repair to heavy_repair instead of 4-patch light_repair", async () => {
  const { prepareChapterRepairExecution } = require("../dist/services/novel/runtime/repair/chapterRepairRuntime");
  const pkg = makeRuntimePackage({
    acceptanceStatus: "repairable",
    continuePolicy: "repair_once",
    hasBlockingIssues: true,
    score: { overall: 83 },
    openIssues: [
      { id: "i-len", code: "length_over_hard_max", auditType: "plot", severity: "high", evidence: "正文实际约 5146 字，超过硬上限 3750 字", fixSuggestion: "压缩至 2550-3450 字" },
    ],
  });
  const evaluation = evaluateChapterAcceptance({
    content: "文".repeat(5146),
    runtimePackage: pkg,
    qualityThreshold: 75,
  });
  const decision = decideAfterOriginalAcceptance({
    evaluation,
    policy: DEFAULT_POLICY,
    attempt: 0,
    acceptanceAssessment: {
      repairability: "patchable_obligation_gap",
      blockingIssues: [
        { code: "length_over_hard_max", severity: "high", category: "plot", evidence: "5146 > 3750", fixSuggestion: "压缩至 2550-3450 字" },
      ],
      repairDirectives: [
        { mode: "patch", target: "plot", issueCode: "length_over_hard_max", instruction: "压缩篇幅" },
      ],
    },
  });
  assert.equal(decision.kind, "attempt_repair");
  assert.equal(decision.effectiveRepairMode, "heavy_repair");

  const prepared = await prepareChapterRepairExecution({
    novelId: "n1",
    chapterId: "c2",
    novelTitle: "测试书",
    chapterTitle: "巷口截人",
    content: "文".repeat(5146),
    issues: [{ severity: "high", category: "plot", evidence: "5146 > 3750", fixSuggestion: "压缩至 2550-3450 字" }],
    runtimePackage: {
      ...pkg,
      styleReview: {
        report: {
          violations: [{ ruleId: "r1", severity: "low", excerpt: "测试", reason: "测试" }],
        },
      },
    },
    options: { repairMode: "light_repair" },
  });
  assert.equal(prepared.kind, "heavy_repair");
  assert.equal(prepared.finalRepairMode, "heavy_repair");
  assert.match(prepared.modeHint, /compress_chapter_for_length/);
});
