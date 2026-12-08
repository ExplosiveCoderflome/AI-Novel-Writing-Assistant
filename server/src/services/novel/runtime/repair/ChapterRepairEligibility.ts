import type { ChapterRuntimePackage } from "@ai-novel/shared/types/chapterRuntime";
import { ADAPTATION_SOURCE_PROPER_NOUN_LEAK } from "@ai-novel/shared/types/creativeCarryoverContract";
import type { DirectorExecutionCostMode } from "@ai-novel/shared/types/directorIssue";
import type { PatchRepairMode } from "../../chapterPatchRepairService";

export interface AutomaticRepairEligibilityOptions {
  executionCostMode?: DirectorExecutionCostMode;
  qualityThreshold?: number;
}

/** Apply the existing AI decision before claiming a repair attempt. Historical results remain compatible. */
export function shouldAttemptAutomaticRepair(
  runtimePackage: ChapterRuntimePackage,
  repairMode: PatchRepairMode,
  options?: AutomaticRepairEligibilityOptions,
): boolean {
  const meta = runtimePackage.meta;
  const hasIntegrityFinding = runtimePackage.audit?.hasBlockingIssues
    || runtimePackage.timelineCheck?.status === "failed";
  if (!hasIntegrityFinding
    && meta?.continuePolicy === "continue"
    && (meta.acceptanceStatus === "accepted" || meta.acceptanceStatus === "continue_with_risk")) {
    return false;
  }

  const directives = meta?.repairDirectives ?? [];
  if (repairMode !== "heavy_repair" && directives.length > 0
    && directives.every(directive => directive.mode !== "patch")) {
    return false;
  }
  if (meta?.riskTags?.includes(ADAPTATION_SOURCE_PROPER_NOUN_LEAK)) return true;

  if (options?.executionCostMode === "fast" || options?.executionCostMode === "balanced") {
    const threshold = options.qualityThreshold ?? 75;
    const overallScore = runtimePackage.audit?.score?.overall;
    const belowThreshold = typeof overallScore === "number" && overallScore < threshold;
    const openIssues = runtimePackage.audit?.openIssues ?? [];
    const hasSevereIssue = openIssues.some(
      (issue) => issue.severity === "high" || issue.severity === "critical",
    );
    const missingObligations = runtimePackage.obligationCoverage?.missing ?? [];
    const hasHardObligationGap = missingObligations.some(
      (item) => item.kind === "must_hit_now" || item.kind === "forbidden_crossing",
    );
    const timelineFailed = runtimePackage.timelineCheck?.status === "failed";
    if (options.executionCostMode === "fast") {
      return belowThreshold || hasSevereIssue || hasHardObligationGap || timelineFailed;
    }
    const hasUnclassifiedObligationFailure = runtimePackage.failureClassification?.code === "draft_obligation_unmet"
      && missingObligations.length === 0;
    const hasUntypedBlockingFinding = Boolean(runtimePackage.audit?.hasBlockingIssues) && openIssues.length === 0;
    return belowThreshold
      || hasSevereIssue
      || hasHardObligationGap
      || hasUnclassifiedObligationFailure
      || timelineFailed
      || hasUntypedBlockingFinding;
  }

  return true;
}
