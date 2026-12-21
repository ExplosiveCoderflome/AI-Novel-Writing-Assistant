import type { NovelAutoDirectorTaskSummary } from "@ai-novel/shared/types/novel";
import type { NovelWorkflowCheckpoint } from "@ai-novel/shared/types/novelWorkflow";
import type { TaskStatus, TaskUiMessages } from "@ai-novel/shared/types/task";
import {getWorkflowUiMessage,getWorkflowStageUiMessage} from "@ai-novel/shared/taskUi";
import { buildWorkflowExplainability, buildWorkflowResumeAction } from "./novelWorkflowExplainability";
import type { DirectorWorkflowSeedPayload } from "../novel/director/runtime/novelDirectorHelpers";
import { parseSeedPayload } from "../novel/workflow/novelWorkflow.shared";

/** Only the server decides when to offer the pre-book model picker. */
export function shouldOfferOpeningRetry(row: {
  lane: string;
  directorVersion?: string | null;
  novelId: string | null;
  cancelRequestedAt?: Date | null;
  status: string;
  pendingManualRecovery?: boolean | null;
}): boolean {
  return row.lane === "auto_director" && row.directorVersion === "v2" && !row.novelId
    && !row.cancelRequestedAt && row.status !== "cancelled" && row.status !== "succeeded"
    && (row.status === "failed" || row.pendingManualRecovery === true);
}

export function buildNovelWorkflowNextActionLabel(
  status: TaskStatus,
  checkpointType: NovelWorkflowCheckpoint | null,
  executionScopeLabel?: string | null,
  pendingManualRecovery?: boolean | null,
  uiMessages?: TaskUiMessages,
): string | null {
  const actionMessages: TaskUiMessages = {};
  const resumeAction = buildWorkflowResumeAction(
    status,
    checkpointType,
    executionScopeLabel,
    pendingManualRecovery,
    actionMessages,
  );
  if (!resumeAction) {
    return null;
  }
  if (status === "waiting_approval" && checkpointType === "chapter_batch_ready") {
    if(uiMessages)uiMessages.nextActionLabel=getWorkflowUiMessage("action.prepared");
    return "进入已准备章节";
  }
  if(uiMessages&&actionMessages.resumeAction)uiMessages.nextActionLabel=actionMessages.resumeAction;
  return resumeAction;
}

interface NovelWorkflowListSummaryRow {
  id: string;
  status: string;
  pendingManualRecovery?: boolean | null;
  progress: number;
  currentStage: string | null;
  currentItemKey: string | null;
  currentItemLabel: string | null;
  checkpointType: string | null;
  checkpointSummary: string | null;
  lastError: string | null;
  updatedAt: Date;
  seedPayloadJson?: string | null;
}

export function mapNovelAutoDirectorTaskSummary(
  row: NovelWorkflowListSummaryRow,
): NovelAutoDirectorTaskSummary {
  const checkpointType = row.checkpointType as NovelWorkflowCheckpoint | null;
  const pendingManualRecovery = Boolean(row.pendingManualRecovery);
  const status = (pendingManualRecovery && (row.status === "queued" || row.status === "running")
    ? "queued"
    : row.status) as TaskStatus;
  const seedPayload = parseSeedPayload<DirectorWorkflowSeedPayload>(row.seedPayloadJson);
  const executionScopeLabel = seedPayload?.autoExecution?.scopeLabel?.trim() || null;
  const explainability = buildWorkflowExplainability({
    status,
    pendingManualRecovery,
    currentStage: row.currentStage,
    currentItemKey: row.currentItemKey,
    checkpointType,
    lastError: row.lastError,
    executionScopeLabel,
  });
  const uiMessages: TaskUiMessages = {...explainability.uiMessages};
  const stageMessage=getWorkflowStageUiMessage(row.currentStage);
  if(stageMessage)uiMessages.currentStage=stageMessage;
  return {
    id: row.id,
    status,
    productionExperience: seedPayload?.productionExperience ?? null,
    pendingManualRecovery,
    progress: row.progress,
    currentStage: row.currentStage,
    currentItemLabel: row.currentItemLabel,
    executionScopeLabel,
    displayStatus: explainability.displayStatus,
    blockingReason: explainability.blockingReason,
    resumeAction: explainability.resumeAction,
    lastHealthyStage: explainability.lastHealthyStage,
    checkpointType,
    checkpointSummary: row.checkpointSummary,
    nextActionLabel: buildNovelWorkflowNextActionLabel(
      status,
      checkpointType,
      executionScopeLabel,
      pendingManualRecovery,
      uiMessages,
    ),
    updatedAt: row.updatedAt.toISOString(),
    uiMessages,
  };
}
