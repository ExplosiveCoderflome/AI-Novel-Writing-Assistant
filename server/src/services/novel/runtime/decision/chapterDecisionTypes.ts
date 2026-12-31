import type { ChapterRuntimePackage } from "@ai-novel/shared/types/chapterRuntime";
import type { DirectorExecutionCostMode } from "@ai-novel/shared/types/directorIssue";
import type { ReviewIssue } from "@ai-novel/shared/types/novel";
import type { StyleRewriteGuard } from "@ai-novel/shared/types/styleEngine";
import type { PatchRepairMode } from "../../chapterPatchRepairService";
import type { ChapterRepairSelectionRecord } from "../selection/ChapterRepairCandidateSelection";

export interface ChapterDecisionPolicy {
  autoReview: boolean;
  autoRepair: boolean;
  maxRetries: number;
  qualityThreshold: number;
  repairMode: PatchRepairMode;
  executionCostMode?: DirectorExecutionCostMode;
}

export interface ChapterEvaluationSummary {
  content: string;
  runtimePackage: ChapterRuntimePackage;
  issues: ReviewIssue[];
  styleLeakageIssues: ReviewIssue[];
  pass: boolean;
  shouldPauseForAcceptance: boolean;
  shouldRepairFromAcceptance: boolean;
  hasAcceptanceGateUnavailable: boolean;
  hasStyleReviewUnavailable: boolean;
}

export interface ChapterDecisionFailureNote {
  code: "review_gate_unavailable" | "prose_quality_regression";
  message: string;
  failureTypes: string[];
}

export type OriginalAcceptanceDecision =
  | {
      kind: "commit_original";
      reasonCode:
        | "original_accepted"
        | "pause_for_acceptance"
        | "repair_disabled"
        | "repair_attempt_exhausted"
        | "non_patchable_review_risk"
        | "repair_not_eligible";
      markNeedsRepair: boolean;
      failureNote?: ChapterDecisionFailureNote;
    }
  | {
      kind: "attempt_repair";
      reasonCode: "style_leakage" | "adaptation_proper_noun_only" | "quality_repair" | "rewrite_needed_recovery";
      effectiveRepairMode: PatchRepairMode;
    };

export type PostRepairDraftDecision =
  | {
      kind: "retain_original_after_failure";
      reasonCode: "recoverable_repair_failure" | "unchanged_prose" | "prose_quality_regression";
      markNeedsRepair: boolean;
      failureNote?: ChapterDecisionFailureNote;
    }
  | {
      kind: "verify_candidate";
      candidateContent: string;
    };

export interface CandidateSelectionDecision {
  selection: ChapterRepairSelectionRecord;
  adoptCandidate: boolean;
  updatedRewriteGuard?: StyleRewriteGuard;
}

export interface ChapterQualityDebtAttribution {
  repairAttemptsUsed: number;
  repairAttemptsAllowed: number;
  firstFailureIssueCodes: string[];
  secondFailureIssueCodes: string[];
  firstFailureClassificationCode: string | null;
  patchAnchorFailed: boolean;
  sameObligationRepeated: boolean;
  planMisaligned: boolean;
  lengthVsContentDrift: boolean;
  missingObligationKinds: string[];
}
