import { i18n } from "../../i18n/index.ts";
import type {
  AutoDirectorAction,
  AutoDirectorFollowUpItem,
  AutoDirectorFollowUpOverview,
  AutoDirectorFollowUpPriority,
  AutoDirectorFollowUpReason,
} from "@ai-novel/shared/types/autoDirectorFollowUp";
import type { AutoDirectorFollowUpSection } from "@ai-novel/shared/types/autoDirectorValidation";
import type { WorkspaceTone } from "@/components/workspace";
import type { TaskQueueSeverity } from "@/components/taskQueue";

export function followUpText(key: string, values?: Record<string, string | number>): string {
  return i18n.t(`presentation.${key}`, { ns: "autoDirectorFollowUps", ...values, defaultValue: "" });
}

export function resolveFollowUpOverviewPresentation(
  overview: AutoDirectorFollowUpOverview | null,
): {
  criticalCount: number;
  pendingActionCount: number;
  progressCount: number;
  replanCount: number;
  recommendedSection: AutoDirectorFollowUpSection | "";
} {
  const needsValidationCount = overview?.countersBySection.needs_validation ?? 0;
  const manualRecoveryCount = overview?.countersByReason.manual_recovery_required ?? 0;
  const runtimeFailedCount = overview?.countersByReason.runtime_failed ?? 0;
  const blockingExceptionCount = manualRecoveryCount + runtimeFailedCount;
  const replanCount = overview?.countersByReason.replan_required ?? 0;
  const criticalCount = needsValidationCount + blockingExceptionCount + replanCount;
  const pendingCount = overview?.countersBySection.pending ?? 0;
  const pendingActionCount = Math.max(0, pendingCount - replanCount);
  const progressCount = overview?.countersBySection.auto_progress ?? 0;
  const recommendedSection: AutoDirectorFollowUpSection | "" = replanCount > 0
    ? "pending"
    : needsValidationCount > 0
      ? "needs_validation"
      : blockingExceptionCount > 0
        ? "exception"
        : pendingActionCount > 0
          ? "pending"
          : progressCount > 0
            ? "auto_progress"
            : "";
  return {
    criticalCount,
    pendingActionCount,
    progressCount,
    replanCount,
    recommendedSection,
  };
}

export function getFollowUpTone(item: Pick<
  AutoDirectorFollowUpItem,
  "section" | "reason" | "priority" | "itemType" | "pendingManualRecovery"
>): WorkspaceTone {
  if (item.reason === "quality_repair_pending") {
    return "warning";
  }
  if (
    item.pendingManualRecovery
    || item.reason === "manual_recovery_required"
    || item.reason === "runtime_failed"
    || item.reason === "replan_required"
    || item.reason === "validation_required"
  ) {
    return "danger";
  }
  if (item.reason === "runtime_cancelled" || item.reason === "runtime_replaced") {
    return "neutral";
  }
  if (item.reason === "auto_approval_completed") {
    return "success";
  }
  if (item.priority === "P0") {
    return "danger";
  }
  if (
    item.reason === "candidate_selection_required"
    || item.reason === "chapter_batch_execution_pending"
    || item.reason === "auto_progress_running"
  ) {
    return "info";
  }
  if (item.section === "auto_progress") {
    return item.itemType === "auto_approval_record" ? "success" : "info";
  }
  return item.section === "needs_validation" ? "danger" : "neutral";
}

export function getFollowUpLevelLabel(item: Pick<
  AutoDirectorFollowUpItem,
  "section" | "reason" | "priority" | "itemType" | "pendingManualRecovery"
>): string {
  const tone = getFollowUpTone(item);
  if (item.reason === "replan_required") return followUpText("replanNeeded");
  if (item.pendingManualRecovery || item.reason === "manual_recovery_required") return followUpText("recoveryNeeded");
  if (item.reason === "runtime_failed") return followUpText("taskFailed");
  if (item.reason === "validation_required") return followUpText("validate");
  if (item.reason === "runtime_cancelled") return followUpText("cancelled");
  if (item.reason === "runtime_replaced") return followUpText("replaced");
  if (tone === "danger") return followUpText("blocked");
  if (item.reason === "quality_repair_pending") return followUpText("qualityReminder");
  if (item.reason === "candidate_selection_required" || item.reason === "chapter_batch_execution_pending") return followUpText("attention");
  if (tone === "info") return followUpText("automatic");
  if (tone === "success") return followUpText("autoApproved");
  return followUpText("record");
}

export function getFollowUpSeverity(item: Pick<
  AutoDirectorFollowUpItem,
  "section" | "reason" | "priority" | "itemType" | "pendingManualRecovery"
>): TaskQueueSeverity {
  const tone = getFollowUpTone(item);
  if (tone === "danger") return "blocking";
  if (item.reason === "quality_repair_pending") return "quality";
  return "normal";
}

export function getFollowUpPriorityLabel(
  priority: AutoDirectorFollowUpPriority,
  reason?: AutoDirectorFollowUpReason,
): string {
  if (reason === "replan_required") return followUpText("now");
  if (reason === "runtime_cancelled") return followUpText("optionalRecovery");
  if (reason === "runtime_replaced") return followUpText("historical");
  if (reason === "quality_repair_pending") return followUpText("later");
  if (priority === "P0") return followUpText("now");
  if (priority === "P1") return followUpText("soon");
  return followUpText("later");
}

export function getFollowUpActionConsequence(action: AutoDirectorAction): string {
  if (action.kind === "navigation") {
    return followUpText("navigationEffect");
  }
  if (action.code === "continue_auto_execution") {
    return followUpText("continueScopeEffect");
  }
  if (action.code === "continue_generic") {
    return followUpText("continueEffect");
  }
  if (action.code === "retry_with_task_model") {
    return followUpText("savedModelEffect");
  }
  if (action.code === "retry_with_route_model") {
    return followUpText("routeModelEffect");
  }
  if (action.code === "auto_backfill_structured_outline") {
    return followUpText("backfillEffect");
  }
  return followUpText("safeEffect");
}

export function getFollowUpActionTone(action: AutoDirectorAction): WorkspaceTone {
  if (action.riskLevel === "high") return "danger";
  if (action.riskLevel === "medium" || action.requiresConfirm) return "warning";
  return action.kind === "mutation" ? "info" : "neutral";
}

export function getFollowUpActionRiskDescription(action: AutoDirectorAction): string {
  if (action.riskLevel === "high") {
    return followUpText("riskHigh");
  }
  if (action.riskLevel === "medium" || action.requiresConfirm) {
    return followUpText("riskConfirm");
  }
  return action.kind === "navigation"
    ? followUpText("riskNav")
    : followUpText("riskLow");
}
