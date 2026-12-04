import type {
  NovelWorkflowCheckpoint,
  NovelWorkflowStage,
} from "@ai-novel/shared/types/novelWorkflow";
import type { TaskStatus, TaskPresentation, TaskUiMessages, TaskTextField } from "@ai-novel/shared/types/task";
import type {UiMessage} from "@ai-novel/shared/types/api";
import {getWorkflowUiMessage,getWorkflowScopeUiMessage,getWorkflowStageUiMessage,getWorkflowCheckpointUiMessage,getWorkflowStageStatusUiMessage} from "@ai-novel/shared/taskUi";
import type {WorkflowCopyKey,WorkflowScopeCopyKey} from "@ai-novel/shared/taskUi";
import { isAutoDirectorRecoveryInProgress } from "../../../novel/workflow/novelWorkflowRecoveryHeuristics";
import { normalizeFailureSummary } from "./failure";
import { NOVEL_WORKFLOW_STAGE_LABELS } from "../../../novel/workflow/novelWorkflow.shared";

interface WorkflowExplainabilityInput {
  status: TaskStatus;
  pendingManualRecovery?: boolean | null;
  currentStage?: string | null;
  currentItemKey?: string | null;
  checkpointType?: NovelWorkflowCheckpoint | null;
  lastError?: string | null;
  executionScopeLabel?: string | null;
}

export interface WorkflowExplainabilitySummary extends TaskPresentation {
  displayStatus: string | null;
  blockingReason: string | null;
  resumeAction: string | null;
  lastHealthyStage: string | null;
}


function withUi<T extends string|null|undefined>(raw:T, field:TaskTextField, descriptor:UiMessage|undefined, messages?:TaskUiMessages):T {
  if(messages&&raw!=null&&descriptor)messages[field]=descriptor;
  return raw;
}

function uiCopy<T extends string>(raw:T,key:WorkflowCopyKey,field:TaskTextField,messages?:TaskUiMessages):T {
  return withUi(raw,field,getWorkflowUiMessage(key),messages);
}

function uiScope(raw:string,key:WorkflowScopeCopyKey,field:TaskTextField,input:WorkflowExplainabilityInput,messages?:TaskUiMessages):string {
  return withUi(raw,field,getWorkflowScopeUiMessage(key,input.executionScopeLabel),messages);
}

const WORKFLOW_ITEM_STAGE_MAP: Partial<Record<string, NovelWorkflowStage>> = {
  project_setup: "project_setup",
  auto_director: "auto_director",
  candidate_seed_alignment: "auto_director",
  candidate_project_framing: "auto_director",
  candidate_direction_batch: "auto_director",
  candidate_title_pack: "auto_director",
  novel_create: "project_setup",
  book_contract: "story_macro",
  story_macro: "story_macro",
  constraint_engine: "story_macro",
  character_setup: "character_setup",
  character_cast_apply: "character_setup",
  volume_strategy: "volume_strategy",
  volume_skeleton: "volume_strategy",
  beat_sheet: "structured_outline",
  chapter_list: "structured_outline",
  chapter_sync: "structured_outline",
  chapter_detail_bundle: "structured_outline",
  structured_outline: "structured_outline",
  chapter_execution: "chapter_execution",
  quality_repair: "quality_repair",
};

const CHECKPOINT_DISPLAY_STATUS: Record<NovelWorkflowCheckpoint, string> = {
  candidate_selection_required: "等待确认书级方向",
  book_contract_ready: "Book Contract 已就绪",
  character_setup_required: "角色准备待审核",
  volume_strategy_ready: "卷战略待审核",
  production_experience_required: "已可开写，等待选择生产方式",
  chapter_batch_ready: "已准备章节可进入执行",
  step_review_required: "当前步骤待检查",
  replan_required: "等待处理重规划",
  workflow_completed: "自动导演已完成",
};

const CHECKPOINT_BLOCKING_REASON: Record<NovelWorkflowCheckpoint, string> = {
  candidate_selection_required: "需要先确认书级方向，自动导演才能继续推进后续主链。",
  book_contract_ready: "Book Contract 已生成，需先确认核心承诺后再继续后续规划。",
  character_setup_required: "角色准备已生成，需先审核角色阵容后再继续推进。",
  volume_strategy_ready: "卷战略与卷骨架已就绪，需先确认卷级推进方案后再继续。",
  production_experience_required: "自动导演已完成正文生产前的准备，需要选择简易创作或专业创作。",
  chapter_batch_ready: "章节范围的拆章与执行资源已经准备好，可以进入章节执行或继续自动执行当前范围。",
  step_review_required: "当前导演步骤已生成，检查或确认后才能继续下一个步骤。",
  replan_required: "审计结果要求先处理重规划，后续章节才能继续推进。",
  workflow_completed: "默认主流程已跑通，你可以直接进入章节执行继续写作。",
};

const CHECKPOINT_LAST_HEALTHY_STAGE: Record<NovelWorkflowCheckpoint, NovelWorkflowStage> = {
  candidate_selection_required: "auto_director",
  book_contract_ready: "story_macro",
  character_setup_required: "character_setup",
  volume_strategy_ready: "volume_strategy",
  production_experience_required: "structured_outline",
  chapter_batch_ready: "structured_outline",
  step_review_required: "auto_director",
  replan_required: "quality_repair",
  workflow_completed: "quality_repair",
};

function getExecutionScopeLabel(input: WorkflowExplainabilityInput, fallback = "第 1-10 章"): string {
  return input.executionScopeLabel?.trim() || fallback;
}

function buildAutoExecutionPreparedStatus(input: WorkflowExplainabilityInput, uiMessages?: TaskUiMessages): string {
  return uiScope(`${getExecutionScopeLabel(input)}已可进入章节执行`, "status.prepared", "displayStatus", input, uiMessages);
}

function buildAutoExecutionRunningStatus(input: WorkflowExplainabilityInput, uiMessages?: TaskUiMessages): string {
  return uiScope(`${getExecutionScopeLabel(input)}自动执行中`, "status.running", "displayStatus", input, uiMessages);
}

function buildAutoExecutionPausedStatus(input: WorkflowExplainabilityInput, uiMessages?: TaskUiMessages): string {
  return uiScope(`${getExecutionScopeLabel(input)}自动执行已暂停`, "status.paused", "displayStatus", input, uiMessages);
}

function buildAutoExecutionCancelledStatus(input: WorkflowExplainabilityInput, uiMessages?: TaskUiMessages): string {
  return uiScope(`${getExecutionScopeLabel(input)}自动执行已取消`, "status.cancelled", "displayStatus", input, uiMessages);
}

function buildAutoExecutionResumeAction(input: WorkflowExplainabilityInput, uiMessages?: TaskUiMessages): string {
  return uiScope(`继续自动执行${getExecutionScopeLabel(input)}`, "action.continue", "resumeAction", input, uiMessages);
}

function buildAutoExecutionPreparedReason(input: WorkflowExplainabilityInput, uiMessages?: TaskUiMessages): string {
  const scopeLabel = getExecutionScopeLabel(input);
  return uiScope(`${scopeLabel}细化已准备完成，你可以进入章节执行，或继续让系统自动执行${scopeLabel}。`, "reason.prepared", "blockingReason", input, uiMessages);
}

function buildAutoExecutionPausedReason(input: WorkflowExplainabilityInput): string {
  return `${getExecutionScopeLabel(input)}自动执行在批量阶段暂停了，建议先看结果，再决定是否继续自动执行当前范围。`;
}

function isPreparedChapterBatchCheckpoint(input: WorkflowExplainabilityInput): boolean {
  return input.checkpointType === "chapter_batch_ready" && input.status === "waiting_approval";
}

function isPausedChapterBatchCheckpoint(input: WorkflowExplainabilityInput): boolean {
  return input.checkpointType === "chapter_batch_ready"
    && (input.status === "failed" || input.status === "cancelled");
}

function getStageLabel(stage: NovelWorkflowStage | null | undefined, uiMessages?: TaskUiMessages, field: TaskTextField = "lastHealthyStage"): string | null {
  return withUi(stage ? (NOVEL_WORKFLOW_STAGE_LABELS[stage] ?? stage) : null, field, getWorkflowStageUiMessage(stage), uiMessages);
}

function getLastHealthyStage(input: WorkflowExplainabilityInput, uiMessages?: TaskUiMessages): string | null {
  if (isPreparedChapterBatchCheckpoint(input)) {
    return getStageLabel("structured_outline", uiMessages);
  }
  if (isPausedChapterBatchCheckpoint(input)) {
    return getStageLabel("chapter_execution", uiMessages);
  }
  if (input.checkpointType) {
    return getStageLabel(CHECKPOINT_LAST_HEALTHY_STAGE[input.checkpointType], uiMessages);
  }
  const mappedStage = input.currentItemKey ? WORKFLOW_ITEM_STAGE_MAP[input.currentItemKey] : null;
  if (mappedStage) {
    return getStageLabel(mappedStage, uiMessages);
  }
  return input.currentStage?.trim() || null;
}

function getCurrentStageLabel(input: WorkflowExplainabilityInput, uiMessages?: TaskUiMessages): string | null {
  const mappedStage = input.currentItemKey ? WORKFLOW_ITEM_STAGE_MAP[input.currentItemKey] : null;
  if (mappedStage) {
    return getStageLabel(mappedStage, uiMessages, "currentStage");
  }
  if (input.currentStage && input.currentStage in NOVEL_WORKFLOW_STAGE_LABELS) {
    return getStageLabel(input.currentStage as NovelWorkflowStage, uiMessages, "currentStage");
  }
  return input.currentStage?.trim() || null;
}

export function buildWorkflowResumeAction(
  status: TaskStatus,
  checkpointType: NovelWorkflowCheckpoint | null,
  executionScopeLabel?: string | null,
  pendingManualRecovery?: boolean | null,
  uiMessages?: TaskUiMessages,
): string | null {
  const explainabilityInput = {
    status,
    checkpointType,
    executionScopeLabel,
    pendingManualRecovery,
  } satisfies WorkflowExplainabilityInput;
  if (status === "waiting_approval") {
    if (checkpointType === "candidate_selection_required") {
      return uiCopy("继续确认书级方向", "action.direction", "resumeAction", uiMessages);
    }
    if (checkpointType === "book_contract_ready") {
      return uiCopy("查看 Book Contract", "action.contract", "resumeAction", uiMessages);
    }
    if (checkpointType === "character_setup_required") {
      return uiCopy("去审核角色准备", "action.characters", "resumeAction", uiMessages);
    }
    if (checkpointType === "volume_strategy_ready") {
      return uiCopy("查看卷战略", "action.volume", "resumeAction", uiMessages);
    }
    if (checkpointType === "chapter_batch_ready") {
      return buildAutoExecutionResumeAction(explainabilityInput, uiMessages);
    }
    if (checkpointType === "replan_required") {
      return uiCopy("处理重规划", "action.replan", "resumeAction", uiMessages);
    }
    if (checkpointType === "workflow_completed") {
      return uiCopy("进入章节执行", "action.chapters", "resumeAction", uiMessages);
    }
    return uiCopy("继续小说主流程", "action.workflow", "resumeAction", uiMessages);
  }
  if (explainabilityInput.pendingManualRecovery) {
    return uiCopy("从最近检查点恢复", "action.recover", "resumeAction", uiMessages);
  }
  if (status === "failed" || status === "cancelled") {
    if (checkpointType === "chapter_batch_ready") {
      return buildAutoExecutionResumeAction(explainabilityInput, uiMessages);
    }
    if (checkpointType === "workflow_completed") {
      return uiCopy("进入章节执行", "action.chapters", "resumeAction", uiMessages);
    }
    return uiCopy("从最近检查点恢复", "action.recover", "resumeAction", uiMessages);
  }
  if (status === "running" || status === "queued") {
    return uiCopy("查看当前进度", "action.progress", "resumeAction", uiMessages);
  }
  if (status === "succeeded" && checkpointType === "workflow_completed") {
    return uiCopy("进入章节执行", "action.chapters", "resumeAction", uiMessages);
  }
  return null;
}

function buildDisplayStatus(input: WorkflowExplainabilityInput, uiMessages?: TaskUiMessages): string | null {
  if (input.pendingManualRecovery) {
    return uiCopy("等待手动恢复", "status.manual", "displayStatus", uiMessages);
  }
  if (isAutoDirectorRecoveryInProgress(input)) {
    const stageMessages: TaskUiMessages = {};
    const currentStageLabel = getCurrentStageLabel(input, stageMessages);
    return currentStageLabel
      ? withUi(`${currentStageLabel}恢复中`, "displayStatus", getWorkflowStageStatusUiMessage("recovering", currentStageLabel, stageMessages.currentStage), uiMessages)
      : uiCopy("自动导演恢复中", "status.recovering", "displayStatus", uiMessages);
  }
  if (
    (input.status === "queued" || input.status === "running")
    && input.checkpointType === "chapter_batch_ready"
  ) {
    return buildAutoExecutionRunningStatus(input, uiMessages);
  }
  if (input.status === "waiting_approval") {
    if (input.checkpointType === "chapter_batch_ready") {
      return buildAutoExecutionPreparedStatus(input, uiMessages);
    }
    return input.checkpointType
      ? withUi(CHECKPOINT_DISPLAY_STATUS[input.checkpointType], "displayStatus", getWorkflowCheckpointUiMessage("displayStatus", input.checkpointType), uiMessages)
      : uiCopy("等待继续小说主流程", "status.waiting", "displayStatus", uiMessages);
  }
  if (input.status === "running") {
    const stageMessages: TaskUiMessages = {};
    const currentStageLabel = getCurrentStageLabel(input, stageMessages);
    return currentStageLabel
      ? withUi(`${currentStageLabel}进行中`, "displayStatus", getWorkflowStageStatusUiMessage("running", currentStageLabel, stageMessages.currentStage), uiMessages)
      : uiCopy("自动导演进行中", "status.running", "displayStatus", uiMessages);
  }
  if (input.status === "queued") {
    return uiCopy("自动导演排队中", "status.queued", "displayStatus", uiMessages);
  }
  if (input.status === "failed") {
    if (input.checkpointType === "chapter_batch_ready") {
      return buildAutoExecutionPausedStatus(input, uiMessages);
    }
    return uiCopy("自动导演执行失败", "status.failed", "displayStatus", uiMessages);
  }
  if (input.status === "cancelled") {
    if (input.checkpointType === "chapter_batch_ready") {
      return buildAutoExecutionCancelledStatus(input, uiMessages);
    }
    return uiCopy("自动导演已取消", "status.cancelled", "displayStatus", uiMessages);
  }
  if (input.checkpointType === "workflow_completed") {
    return uiCopy("自动导演已完成", "status.completed", "displayStatus", uiMessages);
  }
  return input.status === "succeeded" ? uiCopy("小说主流程已完成", "status.workflowCompleted", "displayStatus", uiMessages) : null;
}

function buildBlockingReason(input: WorkflowExplainabilityInput, uiMessages?: TaskUiMessages): string | null {
  if (input.pendingManualRecovery) {
    return input.lastError?.trim() || uiCopy("服务重启后任务已暂停，等待手动恢复。", "reason.manual", "blockingReason", uiMessages);
  }
  if (isAutoDirectorRecoveryInProgress(input)) {
    return input.lastError?.trim() || uiCopy("自动导演任务正在从服务重启中恢复。", "reason.recovering", "blockingReason", uiMessages);
  }
  if (input.status === "running" || input.status === "succeeded") {
    return null;
  }
  if (input.status === "queued") {
    return uiCopy("任务已进入队列，正在等待工作线程和模型资源可用。", "reason.queued", "blockingReason", uiMessages);
  }
  if (input.status === "waiting_approval") {
    if (input.checkpointType === "chapter_batch_ready") {
      return buildAutoExecutionPreparedReason(input, uiMessages);
    }
    return input.checkpointType
      ? withUi(CHECKPOINT_BLOCKING_REASON[input.checkpointType], "blockingReason", getWorkflowCheckpointUiMessage("blockingReason", input.checkpointType), uiMessages)
      : uiCopy("当前流程已停在安全检查点，处理完当前阶段后才能继续。", "reason.waiting", "blockingReason", uiMessages);
  }
  if (input.status === "failed") {
    if (input.checkpointType === "chapter_batch_ready") {
      return uiScope(`${getExecutionScopeLabel(input)}自动执行在批量阶段中断了，建议从最近健康阶段继续恢复。`, "reason.interrupted", "blockingReason", input, uiMessages);
    }
    return withUi(normalizeFailureSummary(input.lastError, "当前阶段执行失败，建议从最近检查点恢复。"), "blockingReason", input.lastError?.trim() ? undefined : getWorkflowUiMessage("reason.failed"), uiMessages);
  }
  if (input.status === "cancelled") {
    if (input.checkpointType === "chapter_batch_ready") {
      return uiScope(`${getExecutionScopeLabel(input)}自动执行已取消，如需继续可从最近健康阶段恢复。`, "reason.cancelled", "blockingReason", input, uiMessages);
    }
    return uiCopy("任务已取消，如仍需继续，可从最近检查点恢复。", "reason.cancelled", "blockingReason", uiMessages);
  }
  return null;
}

export function buildWorkflowExplainability(input: WorkflowExplainabilityInput): WorkflowExplainabilitySummary {
  const uiMessages: TaskUiMessages = {};
  return {
    displayStatus: buildDisplayStatus(input, uiMessages),
    blockingReason: buildBlockingReason(input, uiMessages),
    resumeAction: buildWorkflowResumeAction(
      input.status,
      input.checkpointType ?? null,
      input.executionScopeLabel,
      input.pendingManualRecovery,
      uiMessages,
    ),
    lastHealthyStage: getLastHealthyStage(input, uiMessages),
    uiMessages,
  };
}
