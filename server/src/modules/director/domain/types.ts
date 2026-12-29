import type { WritingLanguage } from "@ai-novel/shared/types/novel";
import type { OutlineBindingRef } from "@ai-novel/shared/types/outlineOpenBook";
import type { DirectorIssuePolicy } from "@ai-novel/shared/types/directorIssue";
import type { DirectorExperimentalOptions } from "@ai-novel/shared/types/director/experimentalOptions";
export type ArtifactType = string;

export type ArtifactStatus = "draft" | "confirmed" | "user_edited" | "stale";

export const DIRECTOR_EXECUTION_WINDOW_MISSING_ROUTE = "DIRECTOR_EXECUTION_WINDOW_MISSING_ROUTE";
export const DIRECTOR_EXECUTION_WINDOW_DUPLICATE_ROUTE = "DIRECTOR_EXECUTION_WINDOW_DUPLICATE_ROUTE";

export type DirectorExecutionWindowFailureCode =
  | typeof DIRECTOR_EXECUTION_WINDOW_MISSING_ROUTE
  | typeof DIRECTOR_EXECUTION_WINDOW_DUPLICATE_ROUTE;

/** Invalid persisted facts are a safety boundary, never a transient model failure. */
export class FactIntegrityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FactIntegrityError";
  }
}

export interface ArtifactRef {
  type: ArtifactType;
  /** Scope is part of identity. A book, volume, and chapter must never share a latest lookup. */
  scope: string;
  version: number;
  status: ArtifactStatus;
  protectedUserContent: boolean;
}

export interface QualityDebtRef {
  chapterOrder: number;
  code: string;
}

export interface StepDefinition {
  id: string;
  label: string;
  requires: readonly ArtifactType[];
  produces: ArtifactType;
  needs: readonly string[];
  gateable: boolean;
  overwrites: readonly ArtifactType[];
  /** Ranged production adapters may only append missing data for these saved assets. */
  preservesInChapterRange?: readonly ArtifactType[];
}

export interface PlanDefinition {
  version: string;
  externalArtifacts: readonly ArtifactType[];
  steps: readonly StepDefinition[];
}

export type Driver = "auto" | "assisted";

export type IssuePolicyMode = "completion_first" | "quality_first";

export interface IssuePolicySnapshot {
  mode: IssuePolicyMode;
  version: string;
  pipelinePolicy?: {maxAutomaticRetries: number; issueActions: Readonly<Record<string, string>>;
    chapterReviewRetryPolicy?: {maxRetries: number; onExhausted: "continue_with_warning" | "pause_for_manual"}};
}

export interface ModelConfigSnapshot {
  route: string;
  model: string;
  version: string;
}

export interface ChapterRange {
  from: number;
  to: number;
}

export interface RunContract {
  /** Generic execution fence, supplied by application composition. */
  executionEpoch?: number;
  runId: string;
  novelId: string;
  driver: Driver;
  planVersion: string;
  scope: string;
  stepIdsInScope: readonly string[] | null;
  chapterRange: ChapterRange | null;
  issuePolicy: IssuePolicySnapshot;
  modelConfig: ModelConfigSnapshot;
  tokenBudget: number | null;
  rejectionBudget: number;
  /** Optional only for already-persisted kernel test runs; production requires a launch snapshot. */
  launchInput?: RunLaunchInput;
}

export interface RunLaunchInput {
  /** Frozen at run creation. Historical runs use the original Chinese output contract. */
  writingLanguage?: WritingLanguage;
  outlineBinding?: OutlineBindingRef;
  storyInput: string;
  estimatedChapterCount: number;
  defaultChapterLength?: number;
  userPreferredVolumeCount?: number;
  polishChapterTitles?: boolean;
  chapterTokenLimit?: number;
  chapterBudgetAutomatic?: boolean;
  temperature?: number;
  worldMode: "generate" | "reuse" | "skip";
  targetVolumeId?: string | null;
  targetMode?: "opening" | "selected_volume";
  provider?: string;
  model?: string;
  executionRange?: ChapterRange;
  issuePolicyMode?: IssuePolicyMode;
  /** Confirmed pre-book snapshot, supplied by the opening adapter. */
  openingIssuePolicy?: DirectorIssuePolicy;
  /** Verifies that storyInput was prepared from the carryover saved when the run opens. */
  openingCarryoverContractHash?: string;
  /** Strictly opt-in experimental switches (P1-4). Default off; omitted for standard runs. */
  experimental?: DirectorExperimentalOptions;
}

export type RunStatus =
  | "queued"
  | "running"
  | "waiting_gate"
  | "paused"
  | "completed"
  | "failed"
  | "cancelled";

export type PauseKind = "manual_recovery" | "replan" | "safety";

export interface RunPause {
  kind: PauseKind;
  reason: string;
}

export interface RunGate {
  id: string;
  artifactTypes: readonly ArtifactType[];
}

export interface RunControl {
  version: number;
  status: RunStatus;
  pause: RunPause | null;
  gate: RunGate | null;
  cursorStepId: string | null;
  failureReason: string | null;
}

export type StopSignalKind =
  | "replan"
  | "safety"
  | "data_integrity"
  | "no_usable_content"
  | "manual_recovery";

export type StopSignalAction =
  | "stop_for_replan"
  | "pause_for_manual"
  | "fail_task";

export interface StopSignal {
  kind: StopSignalKind;
  reason: string;
  action?: StopSignalAction;
  source?: "quality" | "runtime" | "retry_policy";
  chapterRoute?: {jobId: string; chapterId: string; fingerprint: string | null};
}

export interface FactsSnapshot {
  artifacts: readonly ArtifactRef[];
  debts: readonly QualityDebtRef[];
  stopSignal: StopSignal | null;
}

export interface ActionRejection {
  code: string;
  stepId?: string;
}

export type Action =
  | { kind: "run_step"; stepId: string }
  | { kind: "open_gate"; gateId: string; artifactTypes: readonly ArtifactType[] }
  | { kind: "record_debt"; chapterOrder: number; code: string }
  | { kind: "pause"; pause: RunPause }
  | { kind: "complete" }
  | { kind: "fail"; reason: string };

export interface OrchestratorInput {
  plan: PlanDefinition;
  contract: RunContract;
  facts: FactsSnapshot;
}

export interface Orchestrator {
  next(input: OrchestratorInput): Action;
}

