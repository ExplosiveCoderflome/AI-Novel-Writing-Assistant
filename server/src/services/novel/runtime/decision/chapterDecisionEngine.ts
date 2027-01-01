import type { ChapterRuntimePackage } from "@ai-novel/shared/types/chapterRuntime";
import type { QualityScore, ReviewIssue } from "@ai-novel/shared/types/novel";
import type { StyleRewriteGuard } from "@ai-novel/shared/types/styleEngine";
import type { ChapterAcceptanceAssessmentResult } from "../ChapterAcceptanceAssessmentService";
import { hasOnlyAdaptationProperNounIssue } from "../../director/reference/AdaptationProperNounCheck";
import { detectForbiddenStyleEntities } from "../../../styleEngine/styleGenerationSanitizer";
import { detectNewSevereProseFindings } from "../proseQuality";
import { shouldAttemptAutomaticRepair } from "../repair/ChapterRepairEligibility";
import { selectChapterRepairCandidate } from "../selection/ChapterRepairCandidateSelection";
import type {
  CandidateSelectionDecision,
  ChapterDecisionPolicy,
  ChapterEvaluationSummary,
  ChapterQualityDebtAttribution,
  OriginalAcceptanceDecision,
  PostRepairDraftDecision,
} from "./chapterDecisionTypes";

export const DEFAULT_QUALITY_THRESHOLD = { coherence: 80, repetition: 75, engagement: 75 } as const;
export const NON_PATCHABLE_REVIEW_ISSUE_CODES = new Set([
  "acceptance_gate_unavailable",
  "style_review_unavailable",
]);

const AUDIT_CATEGORY_MAP: Record<"continuity" | "character" | "plot" | "mode_fit", ReviewIssue["category"]> = {
  continuity: "coherence",
  character: "logic",
  plot: "pacing",
  mode_fit: "coherence",
};

const LENGTH_ISSUE_CODE_PREFIXES = ["LENGTH_", "length_"];

export function isChapterQualityPass(score: QualityScore, qualityThreshold: number): boolean {
  return score.coherence >= DEFAULT_QUALITY_THRESHOLD.coherence
    && score.repetition >= DEFAULT_QUALITY_THRESHOLD.repetition
    && score.engagement >= DEFAULT_QUALITY_THRESHOLD.engagement
    && score.overall >= qualityThreshold;
}

export function toReviewIssues(runtimePackage: ChapterRuntimePackage): ReviewIssue[] {
  const issues = runtimePackage.audit.openIssues.map((issue) => ({
    severity: issue.severity,
    category: AUDIT_CATEGORY_MAP[issue.auditType],
    evidence: issue.evidence,
    fixSuggestion: issue.fixSuggestion,
  }));
  return issues.length > 0
    ? issues
    : runtimePackage.audit.reports.flatMap((report) => report.issues.map((issue) => ({
      severity: issue.severity,
      category: AUDIT_CATEGORY_MAP[report.auditType],
      evidence: issue.evidence,
      fixSuggestion: issue.fixSuggestion,
    })));
}

export function toAcceptanceDirectiveIssues(runtimePackage: ChapterRuntimePackage): ReviewIssue[] {
  const directives = runtimePackage.meta?.repairDirectives ?? [];
  return directives.map((directive) => ({
    severity: directive.mode === "manual" || directive.mode === "rewrite" ? "high" : "medium",
    category: directive.target === "character"
      ? "logic"
      : directive.target === "plot" || directive.target === "ending"
        ? "pacing"
        : directive.target === "voice"
          ? "voice"
          : "coherence",
    evidence: `acceptance_directive:${directive.target}`,
    fixSuggestion: directive.instruction,
  }));
}

export function detectStyleReferenceLeakageIssues(
  content: string,
  runtimePackage: ChapterRuntimePackage,
): ReviewIssue[] {
  const leakedEntities = detectForbiddenStyleEntities(
    content,
    runtimePackage.context.styleContext,
  );
  if (leakedEntities.length === 0) {
    return [];
  }
  return [{
    severity: "critical",
    category: "voice",
    evidence: "Generated chapter contains source-reference entities from the bound style profile.",
    fixSuggestion: "Rewrite the chapter with transferable style guidance only; remove source-work names, places, titles, catchphrases, and iconic plot references.",
  }];
}

export function shouldDeferNonPatchableReviewRisk(
  runtimePackage: ChapterRuntimePackage,
): boolean {
  const openIssues = runtimePackage.audit.openIssues ?? [];
  return openIssues.length > 0
    && openIssues.every((issue) => typeof issue.code === "string"
      && NON_PATCHABLE_REVIEW_ISSUE_CODES.has(issue.code));
}

export function extractRuntimeIssueCodes(runtimePackage: ChapterRuntimePackage): string[] {
  return (runtimePackage.audit.openIssues ?? [])
    .map((issue) => issue.code)
    .filter((code): code is string => typeof code === "string" && code.trim().length > 0);
}

export function extractMissingObligationKinds(runtimePackage: ChapterRuntimePackage): string[] {
  return (runtimePackage.obligationCoverage?.missing ?? [])
    .map((item) => String(item.kind))
    .filter((kind) => kind.trim().length > 0);
}

/** Pure evaluation of an acceptance assessment into structured pass/issue flags. */
export function evaluateChapterAcceptance(input: {
  content: string;
  runtimePackage: ChapterRuntimePackage;
  qualityThreshold: number;
}): ChapterEvaluationSummary {
  const styleLeakageIssues = detectStyleReferenceLeakageIssues(input.content, input.runtimePackage);
  const issues: ReviewIssue[] = [
    ...toReviewIssues(input.runtimePackage),
    ...toAcceptanceDirectiveIssues(input.runtimePackage),
    ...styleLeakageIssues,
  ];
  const acceptanceStatus = input.runtimePackage.meta?.acceptanceStatus;
  const continuePolicy = input.runtimePackage.meta?.continuePolicy;
  const riskTags = input.runtimePackage.meta?.riskTags ?? [];
  const shouldPauseForAcceptance = continuePolicy === "pause" || acceptanceStatus === "needs_manual_review";
  const shouldRepairFromAcceptance = continuePolicy === "repair_once" || acceptanceStatus === "repairable";
  const hasAcceptanceGateUnavailable = riskTags.includes("acceptance_gate_unavailable");
  const hasStyleReviewUnavailable = riskTags.includes("style_review_unavailable");
  const pass = !shouldPauseForAcceptance
    && !hasStyleReviewUnavailable
    && !shouldRepairFromAcceptance
    && !input.runtimePackage.audit.hasBlockingIssues
    && input.runtimePackage.timelineCheck?.status !== "failed"
    && isChapterQualityPass(input.runtimePackage.audit.score, input.qualityThreshold)
    && styleLeakageIssues.length === 0;

  return {
    content: input.content,
    runtimePackage: input.runtimePackage,
    issues,
    styleLeakageIssues,
    pass,
    shouldPauseForAcceptance,
    shouldRepairFromAcceptance,
    hasAcceptanceGateUnavailable,
    hasStyleReviewUnavailable,
  };
}

function hasHardLengthOverrun(
  runtimePackage: ChapterRuntimePackage,
  assessment?: ChapterAcceptanceAssessmentResult["assessment"],
): boolean {
  const openMatch = (runtimePackage.audit?.openIssues ?? []).some(
    (issue) => issue.code?.trim().toLowerCase() === "length_over_hard_max",
  );
  if (openMatch) {
    return true;
  }
  return (assessment?.blockingIssues ?? []).some(
    (issue) => issue.code?.trim().toLowerCase() === "length_over_hard_max",
  );
}

/** Pure decision after evaluating the initial draft. */
export function decideAfterOriginalAcceptance(input: {
  evaluation: ChapterEvaluationSummary;
  policy: ChapterDecisionPolicy;
  attempt: number;
  acceptanceAssessment?: ChapterAcceptanceAssessmentResult["assessment"];
}): OriginalAcceptanceDecision {
  const { evaluation, policy, attempt } = input;
  const effectiveMaxRetries = Math.max(0, Math.min(policy.maxRetries, 1));

  if (evaluation.pass) {
    return { kind: "commit_original", reasonCode: "original_accepted", markNeedsRepair: false };
  }
  if (evaluation.shouldPauseForAcceptance) {
    // Only recover via one bounded heavy_repair when acceptance explicitly diagnosed an executable
    // chapter-level rewrite (NOT plan_misalignment and ZERO manual-only directives) for high/critical defects.
    const directives = input.acceptanceAssessment?.repairDirectives
      ?? evaluation.runtimePackage.meta?.repairDirectives
      ?? [];
    const hasSevereBlockingIssue = (input.acceptanceAssessment?.blockingIssues ?? []).some(
      (issue) => issue.severity === "critical" || issue.severity === "high",
    ) || (evaluation.runtimePackage.audit?.openIssues ?? []).some(
      (issue) => issue.severity === "critical" || issue.severity === "high",
    );
    const canAutoRecoverRewrite = policy.autoRepair
      && policy.repairMode !== "detect_only"
      && attempt < effectiveMaxRetries
      && input.acceptanceAssessment?.repairability === "rewrite_needed"
      && directives.length > 0
      && directives.some((directive) => directive.mode === "rewrite")
      && directives.every((directive) => directive.mode !== "manual")
      && hasSevereBlockingIssue;
    if (canAutoRecoverRewrite) {
      return {
        kind: "attempt_repair",
        reasonCode: "rewrite_needed_recovery",
        effectiveRepairMode: "heavy_repair",
      };
    }
    return { kind: "commit_original", reasonCode: "pause_for_acceptance", markNeedsRepair: false };
  }
  if (!policy.autoRepair || policy.repairMode === "detect_only") {
    return { kind: "commit_original", reasonCode: "repair_disabled", markNeedsRepair: false };
  }
  if (attempt >= effectiveMaxRetries) {
    return { kind: "commit_original", reasonCode: "repair_attempt_exhausted", markNeedsRepair: false };
  }
  if (shouldDeferNonPatchableReviewRisk(evaluation.runtimePackage)) {
    return {
      kind: "commit_original",
      reasonCode: "non_patchable_review_risk",
      markNeedsRepair: true,
      failureNote: {
        code: "review_gate_unavailable",
        message: "本章部分检查未完成，正文已保留，请从章节页面重新审校。",
        failureTypes: ["review_gate_unavailable"],
      },
    };
  }
  if (evaluation.styleLeakageIssues.length === 0 && !shouldAttemptAutomaticRepair(
    evaluation.runtimePackage,
    policy.repairMode,
    {
      executionCostMode: policy.executionCostMode,
      qualityThreshold: policy.qualityThreshold,
    },
  )) {
    return { kind: "commit_original", reasonCode: "repair_not_eligible", markNeedsRepair: false };
  }

  const adaptationOnly = hasOnlyAdaptationProperNounIssue(input.acceptanceAssessment);
  const needsWholeChapterLengthCompression = !adaptationOnly
    && hasHardLengthOverrun(evaluation.runtimePackage, input.acceptanceAssessment);
  return {
    kind: "attempt_repair",
    reasonCode: evaluation.styleLeakageIssues.length > 0
      ? "style_leakage"
      : adaptationOnly
        ? "adaptation_proper_noun_only"
        : "quality_repair",
    effectiveRepairMode: adaptationOnly
      ? "light_repair"
      : needsWholeChapterLengthCompression
        ? "heavy_repair"
        : policy.repairMode,
  };
}

/** Pure decision immediately after a repair attempt produces output. */
export function evaluatePostRepairDraft(input: {
  originalContent: string;
  repairedContent: string;
  hasRecoverableFailure: boolean;
}): PostRepairDraftDecision {
  if (input.hasRecoverableFailure) {
    return {
      kind: "retain_original_after_failure",
      reasonCode: "recoverable_repair_failure",
      markNeedsRepair: true,
    };
  }
  if (input.repairedContent === input.originalContent) {
    return {
      kind: "retain_original_after_failure",
      reasonCode: "unchanged_prose",
      markNeedsRepair: false,
    };
  }
  const newProseFindings = detectNewSevereProseFindings(input.originalContent, input.repairedContent);
  if (newProseFindings.length > 0) {
    return {
      kind: "retain_original_after_failure",
      reasonCode: "prose_quality_regression",
      markNeedsRepair: true,
      failureNote: {
        code: "prose_quality_regression",
        message: `修文新增严重表达问题，保留原稿：${[...new Set(newProseFindings.map((finding) => finding.message))].join("；")}`,
        failureTypes: ["prose_quality_regression"],
      },
    };
  }
  return {
    kind: "verify_candidate",
    candidateContent: input.repairedContent,
  };
}

/** Pure rewrite-guard semantic fact reconciliation for a repaired candidate. */
export function resolveCandidateRewriteGuard(input: {
  rewriteGuard?: StyleRewriteGuard;
  acceptanceAssessment?: ChapterAcceptanceAssessmentResult["assessment"];
}): StyleRewriteGuard | undefined {
  const { rewriteGuard, acceptanceAssessment } = input;
  if (!rewriteGuard) {
    return undefined;
  }
  const facts = acceptanceAssessment?.repairVerification?.factPreservation;
  const valid = facts?.sourceContentHash === rewriteGuard.sourceContentHash
    && (facts.status === "preserved" || facts.status === "authorized_correction")
    && !acceptanceAssessment?.riskTags.includes("acceptance_gate_unavailable");
  return {
    ...rewriteGuard,
    checks: rewriteGuard.checks.map((check) => (check.code === "semantic_facts"
      ? { ...check, status: valid ? "passed" : "blocked", reason: valid ? facts!.reason : "候选未通过事实复验，保留原稿。" }
      : check)),
  };
}

/** Pure selection between original and repaired candidate after verification. */
export function decideAfterCandidateVerification(input: {
  original: ChapterEvaluationSummary;
  candidate: ChapterEvaluationSummary;
  candidateAcceptance?: ChapterAcceptanceAssessmentResult["assessment"];
  rewriteGuard?: StyleRewriteGuard;
}): CandidateSelectionDecision {
  const updatedRewriteGuard = resolveCandidateRewriteGuard({
    rewriteGuard: input.rewriteGuard,
    acceptanceAssessment: input.candidateAcceptance,
  });
  const riskTags = input.candidateAcceptance?.riskTags ?? [];
  const assessmentVerified = !riskTags.includes("acceptance_gate_unavailable")
    && !(updatedRewriteGuard && riskTags.includes("style_review_unavailable"));

  const selection = selectChapterRepairCandidate({
    original: {
      content: input.original.content,
      pass: input.original.pass,
      runtimePackage: input.original.runtimePackage,
      issues: input.original.issues,
    },
    candidate: {
      content: input.candidate.content,
      pass: input.candidate.pass,
      runtimePackage: input.candidate.runtimePackage,
      issues: input.candidate.issues,
      assessmentVerified,
      rewriteGuard: updatedRewriteGuard,
    },
  });

  return {
    selection,
    adoptCandidate: selection.selected === "candidate",
    updatedRewriteGuard,
  };
}

function isLengthIssueCode(code: string): boolean {
  return LENGTH_ISSUE_CODE_PREFIXES.some((prefix) => code.startsWith(prefix));
}

/** Pure structured quality-debt attribution builder for non-passing chapters. */
export function buildQualityDebtAttribution(input: {
  repairAttemptsUsed: number;
  repairAttemptsAllowed: number;
  firstFailureIssueCodes: string[];
  secondFailureIssueCodes: string[];
  firstFailureClassificationCode: string | null;
  firstMissingObligationKinds: string[];
}): ChapterQualityDebtAttribution {
  const {
    repairAttemptsUsed,
    repairAttemptsAllowed,
    firstFailureIssueCodes,
    secondFailureIssueCodes,
    firstFailureClassificationCode,
    firstMissingObligationKinds,
  } = input;

  const hasBothFailures = secondFailureIssueCodes.length > 0;
  const firstSet = new Set(firstFailureIssueCodes);
  const secondSet = new Set(secondFailureIssueCodes);
  const sameObligationRepeated = hasBothFailures
    && firstSet.size > 0
    && firstSet.size === secondSet.size
    && [...firstSet].every((code) => secondSet.has(code));

  const planMisaligned = firstFailureClassificationCode === "draft_obligation_unmet"
    || firstFailureClassificationCode === "replan_required";

  const firstHasLengthOnly = firstFailureIssueCodes.length > 0
    && firstFailureIssueCodes.every(isLengthIssueCode);
  const secondHasContentIssue = secondFailureIssueCodes.some((code) => !isLengthIssueCode(code));
  const lengthVsContentDrift = hasBothFailures && firstHasLengthOnly && secondHasContentIssue;

  return {
    repairAttemptsUsed,
    repairAttemptsAllowed,
    firstFailureIssueCodes,
    secondFailureIssueCodes,
    firstFailureClassificationCode,
    patchAnchorFailed: false,
    sameObligationRepeated,
    planMisaligned,
    lengthVsContentDrift,
    missingObligationKinds: firstMissingObligationKinds,
  };
}
