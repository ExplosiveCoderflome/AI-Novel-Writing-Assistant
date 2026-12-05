import {localizeMessage} from "../i18n/index.ts";
import {getWorkflowUiMessage,getWorkflowScopeUiMessage,getWorkflowCheckpointUiMessage} from "@ai-novel/shared/taskUi";
import {presentTaskField} from "./taskPresentation/index.ts";
﻿import type { NovelAutoDirectorTaskSummary } from "@ai-novel/shared/types/novel";
import type { NovelWorkflowCheckpoint } from "@ai-novel/shared/types/novelWorkflow";
import type { TaskStatus } from "@ai-novel/shared/types/task";
import { buildCandidateTaskHref } from "./novelRoutes.ts";

export type WorkflowBadgeVariant = "default" | "outline" | "secondary" | "destructive";

type WorkflowTaskLike = {
  id: string;
  status: TaskStatus;
  checkpointType?: NovelWorkflowCheckpoint | null;
  executionScopeLabel?: string | null;
  pendingManualRecovery?: boolean | null;
};

export const LIVE_TASK_STATUSES = new Set<TaskStatus>(["queued", "running", "waiting_approval"]);
export const BACKGROUND_RUNNING_TASK_STATUSES = new Set<TaskStatus>(["running"]);

function getExecutionScopeLabel(scopeLabel?: string | null, fallback = "第 1-10 章"): string {
  return scopeLabel?.trim() || fallback;
}

function buildAutoExecutionRunningLabel(scopeLabel?: string | null): string {
  return localizeMessage(getWorkflowScopeUiMessage("status.running",scopeLabel),`${getExecutionScopeLabel(scopeLabel)}自动执行中`);
}

function buildAutoExecutionPausedLabel(scopeLabel?: string | null): string {
  return localizeMessage(getWorkflowScopeUiMessage("status.paused",scopeLabel),`${getExecutionScopeLabel(scopeLabel)}自动执行已暂停`);
}

function buildAutoExecutionCancelledLabel(scopeLabel?: string | null): string {
  return localizeMessage(getWorkflowScopeUiMessage("status.cancelled",scopeLabel),`${getExecutionScopeLabel(scopeLabel)}自动执行已取消`);
}

export function formatWorkflowCheckpoint(checkpoint?: NovelWorkflowCheckpoint | null, scopeLabel?: string | null): string {
  if (checkpoint === "candidate_selection_required") {
    return localizeMessage(getWorkflowCheckpointUiMessage("displayStatus","candidate_selection_required"),"等待确认书级方向");
  }
  if (checkpoint === "book_contract_ready") {
    return localizeMessage(getWorkflowCheckpointUiMessage("displayStatus","book_contract_ready"),"Book Contract 已就绪");
  }
  if (checkpoint === "character_setup_required") {
    return localizeMessage(getWorkflowCheckpointUiMessage("displayStatus","character_setup_required"),"角色准备待审核");
  }
  if (checkpoint === "volume_strategy_ready") {
    return localizeMessage(getWorkflowCheckpointUiMessage("displayStatus","volume_strategy_ready"),"卷战略待审核");
  }
  if (checkpoint === "chapter_batch_ready") {
    return buildAutoExecutionPausedLabel(scopeLabel);
  }
  if (checkpoint === "replan_required") {
    return localizeMessage(getWorkflowUiMessage("checkpoint.replan"),"等待重规划");
  }
  if (checkpoint === "workflow_completed") {
    return localizeMessage(getWorkflowUiMessage("status.completed"),"自动导演已完成");
  }
  return localizeMessage(getWorkflowUiMessage("label.director"),"自动导演");
}

export function getWorkflowBadge(task?: NovelAutoDirectorTaskSummary | null): {
  label: string;
  variant: WorkflowBadgeVariant;
} | null {
  if (!task) {
    return null;
  }
  const displayStatus = presentTaskField(task,"displayStatus")?.trim() || null;
  if (
    (task.status === "queued" || task.status === "running")
    && task.checkpointType === "chapter_batch_ready"
  ) {
    return {
      label: displayStatus ?? buildAutoExecutionRunningLabel(task.executionScopeLabel),
      variant: "default",
    };
  }
  if ((task.status === "failed" || task.status === "cancelled") && task.checkpointType === "chapter_batch_ready") {
    return {
      label: displayStatus ?? (task.status === "failed"
        ? buildAutoExecutionPausedLabel(task.executionScopeLabel)
        : buildAutoExecutionCancelledLabel(task.executionScopeLabel)),
      variant: task.status === "failed" ? "destructive" : "outline",
    };
  }
  if (task.status === "waiting_approval") {
    return {
      label: displayStatus ?? formatWorkflowCheckpoint(task.checkpointType, task.executionScopeLabel),
      variant: "secondary",
    };
  }
  if (task.status === "running") {
    return {
      label: displayStatus ?? localizeMessage(getWorkflowUiMessage("status.running"),"自动导演进行中"),
      variant: "default",
    };
  }
  if (task.status === "queued") {
    return {
      label: displayStatus ?? localizeMessage(getWorkflowUiMessage("status.queued"),"自动导演排队中"),
      variant: "secondary",
    };
  }
  if (task.status === "failed") {
    return {
      label: displayStatus ?? localizeMessage(getWorkflowUiMessage("badge.failed"),"自动导演失败"),
      variant: "destructive",
    };
  }
  if (task.status === "cancelled") {
    return {
      label: displayStatus ?? localizeMessage(getWorkflowUiMessage("status.cancelled"),"自动导演已取消"),
      variant: "outline",
    };
  }
  return {
    label: displayStatus ?? (task.checkpointType === "workflow_completed"
      ? localizeMessage(getWorkflowUiMessage("status.completed"),"自动导演已完成")
      : formatWorkflowCheckpoint(task.checkpointType, task.executionScopeLabel)),
    variant: "outline",
  };
}

export function getWorkflowDescription(task?: NovelAutoDirectorTaskSummary | null): string | null {
  if (!task) {
    return null;
  }
  if (
    (task.status === "queued" || task.status === "running")
    && task.checkpointType === "chapter_batch_ready"
  ) {
    return localizeMessage(getWorkflowScopeUiMessage("description.running",task.executionScopeLabel,{progress:Math.round(task.progress*100)}),`AI 正在后台继续执行${getExecutionScopeLabel(task.executionScopeLabel)}，当前进度 ${Math.round(task.progress * 100)}%。`);
  }
  if ((task.status === "failed" || task.status === "cancelled") && task.checkpointType === "chapter_batch_ready") {
    return localizeMessage(getWorkflowScopeUiMessage("description.paused",task.executionScopeLabel),`${getExecutionScopeLabel(task.executionScopeLabel)}自动执行在批量阶段暂停了，建议先查看任务，再决定是否继续自动执行。`);
  }
  if (task.blockingReason?.trim()) {
    return presentTaskField(task,"blockingReason")?.trim() ?? task.blockingReason.trim();
  }
  if (task.checkpointSummary?.trim()) {
    return presentTaskField(task,"checkpointSummary")?.trim() ?? task.checkpointSummary.trim();
  }
  if (task.currentItemLabel?.trim()) {
    return presentTaskField(task,"currentItemLabel")?.trim() ?? task.currentItemLabel.trim();
  }
  if (task.resumeAction?.trim()) {
    return localizeMessage(getWorkflowUiMessage("description.resume",{action:presentTaskField(task,"resumeAction")?.trim()??task.resumeAction.trim()}),`推荐继续：${task.resumeAction.trim()}`);
  }
  if (task.nextActionLabel?.trim()) {
    return localizeMessage(getWorkflowUiMessage("description.next",{action:presentTaskField(task,"nextActionLabel")?.trim()??task.nextActionLabel.trim()}),`下一步：${task.nextActionLabel.trim()}`);
  }
  return null;
}

export function canContinueDirector(task?: NovelAutoDirectorTaskSummary | null): boolean {
  return Boolean(
    task
      && task.status === "waiting_approval"
      && task.checkpointType !== "candidate_selection_required"
      && task.checkpointType !== "chapter_batch_ready",
  );
}

export function canCancelDirectorTask(
  task?: Pick<WorkflowTaskLike, "status" | "pendingManualRecovery"> | null,
): boolean {
  if (!task) {
    return false;
  }
  if (task.pendingManualRecovery) {
    return true;
  }
  return task.status === "queued"
    || task.status === "running"
    || task.status === "waiting_approval"
    || task.status === "failed";
}

export function requiresCandidateSelection(task?: Pick<WorkflowTaskLike, "status" | "checkpointType"> | null): boolean {
  return Boolean(task && task.status === "waiting_approval" && task.checkpointType === "candidate_selection_required");
}

export function canContinueChapterBatchAutoExecution(task?: NovelAutoDirectorTaskSummary | null): boolean {
  if (!task) {
    return false;
  }
  return (task.status === "failed" || task.status === "cancelled") && task.checkpointType === "chapter_batch_ready";
}

export function canEnterChapterExecution(task?: NovelAutoDirectorTaskSummary | null): boolean {
  return Boolean(
    task
      && (task.checkpointType === "chapter_batch_ready"
        || task.checkpointType === "workflow_completed"),
  );
}

export function isLiveWorkflowTask(task?: NovelAutoDirectorTaskSummary | null): boolean {
  return Boolean(task && LIVE_TASK_STATUSES.has(task.status));
}

export function isWorkflowRunningInBackground(task?: NovelAutoDirectorTaskSummary | null): boolean {
  return Boolean(task && BACKGROUND_RUNNING_TASK_STATUSES.has(task.status));
}

export function isWorkflowActionRequired(task?: NovelAutoDirectorTaskSummary | null): boolean {
  return Boolean(
    task
      && (task.status === "waiting_approval"
        || task.status === "failed"
        || task.status === "cancelled"),
  );
}

export function getTaskCenterLink(taskId: string): string {
  return `/tasks?kind=novel_workflow&id=${taskId}`;
}

export function getCandidateSelectionLink(taskId: string): string {
  return buildCandidateTaskHref(taskId);
}
