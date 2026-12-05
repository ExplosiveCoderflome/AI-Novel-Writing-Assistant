import type {UiMessage} from "@ai-novel/shared/types/api";
import type {DirectorUiMessages} from "@ai-novel/shared/types/directorRuntime";
import {findDirectorUiMessage} from "@ai-novel/shared/directorUi";
import {attachDirectorMessage,directorCopy} from "./display";
import type {
  DirectorChapterExecutionProgressSummary,
  DirectorDisplayMode,
  DirectorDisplayStageKey,
  DirectorDisplayState,
  DirectorDisplayStep,
  DirectorRuntimeProjection,
  DirectorTaskFactSummary,
} from "@ai-novel/shared/types/directorRuntime";
import {
  getWorkflowCheckpointLabel,
  resolveWorkflowDisplayStage,
  WORKFLOW_DISPLAY_STAGES,
} from "@ai-novel/shared/types/directorWorkflowStepCatalog";
import type { WorkflowStepProgress } from "../workflowStepRuntime/WorkflowStepModule";

type FactStepStateLike = {
  module: {
    id: string;
    label: string;
  };
  facts: {
    nextAction?: string | null;
  };
  progress: WorkflowStepProgress;
} | null;

type SnapshotTaskLike = {
  status: string;
  currentStage?: string | null;
  currentItemKey?: string | null;
  currentItemLabel?: string | null;
  progress?: number | null;
  checkpointType?: string | null;
  checkpointSummary?: string | null;
  lastError?: string | null;
  pendingManualRecovery?: boolean | null;
};

const DISPLAY_STAGES: Array<{ key: DirectorDisplayStageKey; label: string }> = WORKFLOW_DISPLAY_STAGES.map((stage) => ({
  key: stage.key,
  label: stage.label,
}));

function clampPercent(value: number | null | undefined): number {
  if (!Number.isFinite(value ?? NaN)) {
    return 0;
  }
  return Math.max(0, Math.min(100, Math.round(value ?? 0)));
}

function buildCheckpointLabel(task: SnapshotTaskLike, uiMessages?:DirectorUiMessages): string {
  const checkpointPresentation: {labelUiMessage?:UiMessage} = {};
  return attachDirectorMessage(getWorkflowCheckpointLabel({
    checkpointType: task.checkpointType,
    status: task.status,
    fallback: task.checkpointSummary,
  }, checkpointPresentation), "checkpointLabel", checkpointPresentation.labelUiMessage, uiMessages);
}

function hasLiveRuntimeProgress(task: SnapshotTaskLike, projection: DirectorRuntimeProjection | null): boolean {
  return Boolean(
    task.status === "running"
    && (
      projection?.status === "running"
      || task.currentItemLabel?.trim()
      || task.currentItemKey?.trim()
      || task.currentStage?.trim()
      || projection?.currentLabel?.trim()
      || typeof projection?.progressBreakdown?.activeJobProgress === "number"
      || typeof projection?.progressBreakdown?.totalPercent === "number"
    ),
  );
}

function buildMode(input: {
  task: SnapshotTaskLike;
  projection: DirectorRuntimeProjection | null;
  factSummary?: DirectorTaskFactSummary | null;
  showPendingManualRecovery: boolean;
  isLiveRunning: boolean;
}): DirectorDisplayMode {
  if (input.showPendingManualRecovery) {
    return "needs_recovery";
  }
  if (
    input.projection?.status === "failed"
    || input.task.status === "failed"
    || input.task.status === "cancelled"
  ) {
    return "failed";
  }
  if (
    input.task.status === "waiting_approval"
    || (!input.isLiveRunning && (
      input.projection?.status === "waiting_approval"
      || input.projection?.status === "blocked"
      || input.projection?.requiresUserAction
    ))
  ) {
    return "waiting";
  }
  if (
    input.projection?.status === "running"
    || input.task.status === "running"
    || input.task.status === "queued"
  ) {
    return "running";
  }
  if (input.factSummary) {
    return input.factSummary.allStepsCompleted ? "completed" : "idle";
  }
  if (input.task.checkpointType === "workflow_completed") {
    return "completed";
  }
  return "idle";
}

function buildDescription(mode: DirectorDisplayMode, uiMessages?:DirectorUiMessages): string {
  switch (mode) {
    case "needs_recovery":
      return directorCopy("后台执行器连接中断后正在恢复，系统会优先从最近进度继续。", "display.description.needs_recovery", "description", uiMessages);
    case "waiting":
      return directorCopy("当前导演流程停在需要确认的位置。你可以先查看结果，再决定是否继续。", "display.description.waiting", "description", uiMessages);
    case "failed":
      return directorCopy("当前导演流程停在最近一步。可以先查看执行详情，再决定是否重试或继续。", "display.description.failed", "description", uiMessages);
    case "completed":
      return directorCopy("本轮导演流程已收尾，你可以继续推进章节、查看结果，或发起下一轮自动导演。", "display.description.completed", "description", uiMessages);
    case "running":
      return directorCopy("AI 正在后台接管这本书的开书流程。你可以继续手动操作当前项目；如果与自动导演同时改同一块内容，以最新写入结果为准。", "display.description.running", "description", uiMessages);
    default:
      return directorCopy("当前没有正在推进的导演任务。", "display.description.idle", "description", uiMessages);
  }
}

function buildHeadline(mode: DirectorDisplayMode, uiMessages?:DirectorUiMessages): string {
  switch (mode) {
    case "needs_recovery":
      return directorCopy("等待恢复", "display.headline.needs_recovery", "headline", uiMessages);
    case "waiting":
      return directorCopy("等待确认", "display.headline.waiting", "headline", uiMessages);
    case "failed":
      return directorCopy("执行受阻", "display.headline.failed", "headline", uiMessages);
    case "completed":
      return directorCopy("导演已完成", "display.headline.completed", "headline", uiMessages);
    case "running":
      return directorCopy("正在自动导演", "display.headline.running", "headline", uiMessages);
    default:
      return directorCopy("暂未启动", "display.headline.idle", "headline", uiMessages);
  }
}

function buildCurrentAction(input: {
  mode: DirectorDisplayMode;
  projection: DirectorRuntimeProjection | null;
  factStep: FactStepStateLike;
  task: SnapshotTaskLike;
  isLiveRunning: boolean;
}, uiMessages?:DirectorUiMessages): string {
  if (input.mode === "completed") {
    return (
      input.task.currentItemLabel?.trim()
      || input.task.checkpointSummary?.trim()
      || input.factStep?.progress.label?.trim()
      || directorCopy("本轮自动导演已完成", "currentAction.completed", "currentAction", uiMessages)
    );
  }
  if (input.mode === "needs_recovery") {
    return (
      input.task.lastError?.trim()
      || input.projection?.blockingReason?.trim()
      || input.projection?.lastEventSummary?.trim()
      || directorCopy("系统会从最近进度继续恢复。", "currentAction.recovering", "currentAction", uiMessages)
    );
  }
  if (
    input.isLiveRunning
    && input.task.status === "running"
    && (
      input.projection?.status === "waiting_approval"
      || input.projection?.status === "blocked"
      || input.projection?.requiresUserAction
    )
  ) {
    return (
      input.factStep?.progress.label?.trim()
      || input.task.currentItemLabel?.trim()
      || input.projection?.currentAction?.trim()
      || input.projection?.currentLabel?.trim()
      || input.projection?.lastEventSummary?.trim()
      || directorCopy("等待同步当前推进状态", "currentAction.syncing", "currentAction", uiMessages)
    );
  }
  return (
    input.projection?.currentLabel?.trim()
    || input.projection?.currentAction?.trim()
    || input.factStep?.progress.label?.trim()
    || input.task.currentItemLabel?.trim()
    || input.projection?.lastEventSummary?.trim()
    || directorCopy("等待同步当前推进状态", "currentAction.syncing", "currentAction", uiMessages)
  );
}

function buildNextActionLabel(input: {
  projection: DirectorRuntimeProjection | null;
  factStep: FactStepStateLike;
}, uiMessages?:DirectorUiMessages): string | null {
  const raw = input.projection?.nextActionLabel?.trim()
    || input.factStep?.progress.nextAction?.trim()
    || input.factStep?.facts.nextAction?.trim()
    || null;
  if (!raw) {
    return null;
  }
  switch (raw) {
    case "continue":
      return directorCopy("继续自动导演", "nextAction.continue", "nextActionLabel", uiMessages);
    case "continue_chapter_execution":
      return directorCopy("继续章节执行", "nextAction.continue_chapter_execution", "nextActionLabel", uiMessages);
    case "resume_from_checkpoint":
      return directorCopy("从最近进度恢复", "nextAction.resume_from_checkpoint", "nextActionLabel", uiMessages);
    case "approve_gate":
      return directorCopy("确认并继续", "nextAction.approve_gate", "nextActionLabel", uiMessages);
    case "repair_chapter":
      return directorCopy("修复当前章节", "nextAction.repair_chapter", "nextActionLabel", uiMessages);
    case "run_quality_review":
      return directorCopy("进入质量检查", "nextAction.run_quality_review", "nextActionLabel", uiMessages);
    case "run_chapter_execution":
      return directorCopy("开始章节执行", "nextAction.run_chapter_execution", "nextActionLabel", uiMessages);
    case "sync_execution_contracts":
      return directorCopy("同步正式章节执行上下文", "nextAction.sync_execution_contracts", "nextActionLabel", uiMessages);
    default:
      return raw;
  }
}

function buildProgressPercent(input: {
  task: SnapshotTaskLike;
  projection: DirectorRuntimeProjection | null;
  chapterProgress: DirectorChapterExecutionProgressSummary | null | undefined;
}): number {
  if (typeof input.projection?.progressBreakdown?.totalPercent === "number") {
    return clampPercent(input.projection.progressBreakdown.totalPercent);
  }
  if (typeof input.task.progress === "number") {
    return clampPercent(input.task.progress);
  }
  if (typeof input.chapterProgress?.ratio === "number") {
    return clampPercent(input.chapterProgress.ratio * 100);
  }
  return 0;
}

function buildSteps(currentStageKey: DirectorDisplayStageKey, mode: DirectorDisplayMode): DirectorDisplayStep[] {
  const currentIndex = DISPLAY_STAGES.findIndex((stage) => stage.key === currentStageKey);
  return DISPLAY_STAGES.map((stage, index) => {
    let status: DirectorDisplayStep["status"] = "pending";
    if (mode === "completed") {
      status = "completed";
    } else if (index < currentIndex) {
      status = "completed";
    } else if (index === currentIndex) {
      status = mode === "waiting" || mode === "needs_recovery" || mode === "failed"
        ? "attention"
        : "running";
    }
    return {
      key: stage.key,
      label: stage.label,
      labelUiMessage: findDirectorUiMessage("stage."+stage.key),
      status,
      isCurrent: index === currentIndex,
    };
  });
}

export function buildDirectorDisplayState(input: {
  task: SnapshotTaskLike;
  projection: DirectorRuntimeProjection | null;
  factSummary?: DirectorTaskFactSummary | null;
  activeStepNodeKey?: string | null;
  currentFactStepId?: string | null;
  currentFactStepLabel?: string | null;
  factStep: FactStepStateLike;
  chapterProgress?: DirectorChapterExecutionProgressSummary | null;
}): DirectorDisplayState {
  const uiMessages: DirectorUiMessages = {};
  const isLiveRunning = hasLiveRuntimeProgress(input.task, input.projection);
  const needsRecovery = Boolean(input.task.pendingManualRecovery) && !isLiveRunning;
  const stageKey = resolveWorkflowDisplayStage({
    factStepId: input.currentFactStepId ?? input.projection?.currentFactStepId ?? null,
    currentNodeKey: input.projection?.currentNodeKey ?? null,
    activeNodeKey: input.activeStepNodeKey ?? null,
    taskCurrentItemKey: input.task.currentItemKey ?? null,
    checkpointType: input.task.checkpointType ?? null,
    taskStatus: input.task.status ?? null,
    currentStage: input.task.currentStage ?? null,
  });
  const stage = DISPLAY_STAGES.find((item) => item.key === stageKey) ?? DISPLAY_STAGES[0];
  const mode = buildMode({
    task: input.task,
    projection: input.projection,
    factSummary: input.factSummary ?? null,
    showPendingManualRecovery: needsRecovery,
    isLiveRunning,
  });
  const stepIndex = Math.max(0, DISPLAY_STAGES.findIndex((item) => item.key === stage.key));
  return {
    stageKey: stage.key,
    stageLabel: attachDirectorMessage(stage.label, "stageLabel", findDirectorUiMessage("stage."+stage.key), uiMessages),
    stepIndex,
    totalSteps: DISPLAY_STAGES.length,
    mode,
    headline: buildHeadline(mode, uiMessages),
    description: buildDescription(mode, uiMessages),
    currentAction: buildCurrentAction({
      mode,
      projection: input.projection,
      factStep: input.factStep,
      task: input.task,
      isLiveRunning,
    }, uiMessages),
    checkpointLabel: buildCheckpointLabel(input.task, uiMessages),
    progressPercent: buildProgressPercent({
      task: input.task,
      projection: input.projection,
      chapterProgress: input.chapterProgress ?? null,
    }),
    nextActionLabel: buildNextActionLabel({
      projection: input.projection,
      factStep: input.factStep,
    }, uiMessages),
    currentFactStepId: input.currentFactStepId ?? input.projection?.currentFactStepId ?? null,
    currentFactStepLabel: input.currentFactStepLabel ?? input.projection?.currentFactStepLabel ?? null,
    currentFactDescription: input.factStep?.progress.label ?? input.projection?.currentLabel ?? null,
    requiresUserAction: Boolean(
      !isLiveRunning
      && (
        input.projection?.requiresUserAction
        || input.projection?.status === "blocked"
        || input.projection?.status === "waiting_approval"
      ),
    ),
    isLiveRunning,
    needsRecovery,
    steps: buildSteps(stage.key, mode),
    uiMessages,
  };
}
