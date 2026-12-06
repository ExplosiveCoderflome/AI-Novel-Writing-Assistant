export type ProductionFlowNodeStatus =
  | "completed"
  | "running"
  | "waiting_gate"
  | "attention"
  | "paused"
  | "skipped"
  | "pending";

export type ProductionFlowStageId =
  | "opening"
  | "foundation"
  | "volumes"
  | "preparation"
  | "writing";

export type ProductionFlowArtifactStatus =
  | "draft"
  | "confirmed"
  | "user_edited"
  | "stale";

export interface ProductionFlowInvocationSummary {
  id: string;
  promptId: string | null;
  promptVersion: string | null;
  stage: string | null;
  chapterId: string | null;
  provider: string | null;
  model: string | null;
  status: string;
  durationMs: number | null;
  promptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
  startedAt: string;
  hasPayload: boolean;
}

export interface ProductionFlowNodeState {
  stepId: string;
  stageId: ProductionFlowStageId;
  status: ProductionFlowNodeStatus;
  statusReason: string | null;
  artifactType: string | null;
  artifactStatus: ProductionFlowArtifactStatus | null;
  protectedUserContent: boolean;
  reviewRoute: string | null;
  outputSummary: string | null;
  invocationCount: number;
  totalTokens: number;
  totalDurationMs: number;
  latestInvocation: ProductionFlowInvocationSummary | null;
  recentInvocations: ProductionFlowInvocationSummary[];
}

export interface ProductionFlowChapterOption {
  chapterId: string | null;
  planId: string | null;
  order: number;
  title: string;
  status: string;
  hasContent: boolean;
  wordCount: number;
  hasQualityDebt: boolean;
}

export interface DirectorProductionFlowSummary {
  completedCoreSteps: number;
  totalCoreSteps: number;
  totalInvocations: number;
  totalTokens: number;
  completedChapters: number;
  estimatedChapters: number | null;
  qualityDebtCount: number;
}

/** Read-only projection of a V2 novel's live production progress, outputs, prompts, and invocations. */
export interface DirectorProductionFlowProjection {
  novelId: string;
  runId: string | null;
  runStatus: string | null;
  driver: "auto" | "assisted" | null;
  activeStepId: string | null;
  activeStageId: ProductionFlowStageId | null;
  selectedChapter: ProductionFlowChapterOption | null;
  chapters: ProductionFlowChapterOption[];
  summary: DirectorProductionFlowSummary;
  nodes: Record<string, ProductionFlowNodeState>;
  updatedAt: string;
}
