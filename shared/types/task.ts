import type { ResourceRef } from "./agent.js";
import type {UiMessage} from "./api.js";
import type {
  NovelWorkflowCheckpoint,
  NovelWorkflowResumeTarget,
} from "./novelWorkflow.js";

export type TaskKind =
  | "book_analysis"
  | "novel_pipeline"
  | "knowledge_document"
  | "image_generation"
  | "agent_run"
  | "novel_workflow"
  | "style_extraction";

export type TaskStatus = "queued" | "running" | "waiting_approval" | "succeeded" | "failed" | "cancelled";

/** Presentation fields only. IDs, states, routes and recovery permissions are never translated. */
export type TaskTextField="title"|"ownerLabel"|"currentStage"|"currentItemLabel"|"executionScopeLabel"|"displayStatus"|"blockingReason"|"resumeAction"|"lastHealthyStage"|"checkpointSummary"|"nextActionLabel"|"noticeSummary"|"failureSummary"|"recoveryHint"|"retryCountLabel";
export type TaskUiMessages=Partial<Record<TaskTextField,UiMessage>>;
export interface TaskPresentation {uiMessages?:TaskUiMessages}

export interface TaskTokenUsageSummary {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  llmCallCount: number;
  lastRecordedAt?: string | null;
}

export interface UnifiedTaskStep {
  key: string;
  label: string;
  labelUiMessage?:UiMessage;
  status: "idle" | "running" | "succeeded" | "failed" | "cancelled";
  startedAt?: string | null;
  updatedAt?: string | null;
}

export interface UnifiedTaskSummary extends TaskPresentation {
  id: string;
  kind: TaskKind;
  title: string;
  status: TaskStatus;
  pendingManualRecovery?: boolean;
  progress: number;
  currentStage?: string | null;
  currentItemKey?: string | null;
  currentItemLabel?: string | null;
  executionScopeLabel?: string | null;
  displayStatus?: string | null;
  blockingReason?: string | null;
  resumeAction?: string | null;
  lastHealthyStage?: string | null;
  attemptCount: number;
  maxAttempts: number;
  lastError?: string | null;
  createdAt: string;
  updatedAt: string;
  heartbeatAt?: string | null;
  ownerId: string;
  ownerLabel: string;
  sourceRoute: string;
  checkpointType?: NovelWorkflowCheckpoint | null;
  checkpointSummary?: string | null;
  resumeTarget?: NovelWorkflowResumeTarget | null;
  nextActionLabel?: string | null;
  noticeCode?: string | null;
  noticeSummary?: string | null;
  failureCode?: string | null;
  failureSummary?: string | null;
  recoveryHint?: string | null;
  tokenUsage?: TaskTokenUsageSummary | null;
  sourceResource?: ResourceRef | null;
  targetResources?: ResourceRef[];
}

export interface UnifiedTaskDetail extends UnifiedTaskSummary {
  provider?: string | null;
  model?: string | null;
  startedAt?: string | null;
  finishedAt?: string | null;
  retryCountLabel: string;
  meta: Record<string, unknown>;
  steps: UnifiedTaskStep[];
  failureDetails?: string | null;
}

export interface UnifiedTaskListResponse {
  items: UnifiedTaskSummary[];
  nextCursor?: string | null;
}

export interface TaskOverviewSummary {
  queuedCount: number;
  runningCount: number;
  failedCount: number;
  cancelledCount: number;
  waitingApprovalCount: number;
  recoveryCandidateCount: number;
}

export interface RecoverableTaskSummary extends TaskPresentation {
  id: string;
  kind: Extract<TaskKind, "book_analysis" | "novel_pipeline" | "image_generation" | "novel_workflow" | "style_extraction">;
  title: string;
  ownerLabel: string;
  status: Extract<TaskStatus, "queued" | "running">;
  currentStage?: string | null;
  currentItemLabel?: string | null;
  resumeAction?: string | null;
  sourceRoute: string;
  recoveryHint?: string | null;
}

export interface RecoverableTaskListResponse {
  items: RecoverableTaskSummary[];
}
