import type { AutoDirectorAction } from "@ai-novel/shared/types/autoDirectorFollowUp";
import type { TaskStatus } from "@ai-novel/shared/types/task";
import type { WorkspaceTone } from "@/components/workspace";
import type { TaskQueueSeverity } from "@/components/taskQueue";
import { isTaskReplanRequired, isTaskFailureQualityReminder, isTaskQueueQualityReminder, type TaskQueuePresentationInput } from "../domain/impact.ts";
import { i18n as uiI18n } from "../../../../i18n/index.ts";


export function getTaskNoticeSeverity(task: TaskQueuePresentationInput): TaskQueueSeverity {
  if (isTaskReplanRequired(task)) return "blocking";
  if (isTaskQueueQualityReminder(task)) return "quality";
  return "normal";
}

export function getTaskNoticeTitle(task: TaskQueuePresentationInput): string {
  if (isTaskReplanRequired(task)) return uiI18n.t("presentation.replanningRequired", {ns: "tasks"});
  if (isTaskQueueQualityReminder(task)) return uiI18n.t("presentation.qualityReminder", {ns: "tasks"});
  return uiI18n.t("presentation.taskReminder", {ns: "tasks"});
}

export function getTaskListPriority(task: TaskQueuePresentationInput): number {
  const tone = getTaskQueueTone(task);
  if (tone === "danger") return 0;
  if (tone === "warning") return 1;
  if (tone === "info") return 2;
  return 3;
}

export function isTaskMustHandle(task: TaskQueuePresentationInput): boolean {
  return getTaskQueueTone(task) === "danger";
}

export function getTaskQueueTone(task: TaskQueuePresentationInput): WorkspaceTone {
  if (task.pendingManualRecovery || isTaskReplanRequired(task)) {
    return "danger";
  }
  if (task.status === "failed" && !isTaskFailureQualityReminder(task)) {
    return "danger";
  }
  if (isTaskQueueQualityReminder(task)) {
    return "warning";
  }
  if (task.status === "failed") {
    return "danger";
  }
  if (task.failureCode || task.failureSummary) {
    return "warning";
  }
  if (task.status === "waiting_approval" || task.status === "running" || task.noticeCode || task.noticeSummary) {
    return "info";
  }
  if (task.status === "succeeded") {
    return "success";
  }
  return "neutral";
}

export function getTaskQueueLevelLabel(task: TaskQueuePresentationInput): string {
  const tone = getTaskQueueTone(task);
  if (isTaskReplanRequired(task)) return uiI18n.t("presentation.replanningRequired", {ns: "tasks"});
  if (task.pendingManualRecovery) return uiI18n.t("presentation.recoveryNeeded", {ns: "tasks"});
  if (tone === "danger") return task.status === "failed" ? uiI18n.t("presentation.taskFailed", {ns: "tasks"}) : uiI18n.t("presentation.blocked", {ns: "tasks"});
  if (tone === "warning" && isTaskQueueQualityReminder(task)) return uiI18n.t("presentation.qualityReminder", {ns: "tasks"});
  if (tone === "warning") return uiI18n.t("presentation.actionNeeded", {ns: "tasks"});
  if (tone === "info") return task.status === "waiting_approval" ? uiI18n.t("presentation.actionNeeded", {ns: "tasks"}) : uiI18n.t("presentation.inProgress", {ns: "tasks"});
  if (tone === "success") return uiI18n.t("presentation.completed", {ns: "tasks"});
  return uiI18n.t("presentation.standardTask", {ns: "tasks"});
}

export function getTaskQueueSeverity(task: TaskQueuePresentationInput): TaskQueueSeverity {
  const tone = getTaskQueueTone(task);
  if (tone === "danger") return "blocking";
  if (isTaskQueueQualityReminder(task)) return "quality";
  return "normal";
}

export function toStatusVariant(status: TaskStatus): "default" | "outline" | "secondary" | "destructive" {
  if (status === "running") {
    return "default";
  }
  if (status === "waiting_approval") {
    return "secondary";
  }
  if (status === "queued") {
    return "secondary";
  }
  if (status === "failed") {
    return "destructive";
  }
  return "outline";
}

export function followUpActionVariant(action: AutoDirectorAction): "default" | "outline" {
  return action.kind === "navigation" || action.riskLevel !== "low" ? "outline" : "default";
}
