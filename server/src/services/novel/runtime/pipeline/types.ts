import type { ChapterRuntimePackage, GenerationContextPackage } from "@ai-novel/shared/types/chapterRuntime";
import type { ContentProvenance } from "@ai-novel/shared/types/canonicalState";
import type { DirectorExecutionCostMode } from "@ai-novel/shared/types/directorIssue";
import type { ReviewIssue } from "@ai-novel/shared/types/novel";
import type { StyleRewriteBaseline, StyleRewriteGuard } from "@ai-novel/shared/types/styleEngine";
import type { PatchRepairMode } from "../../chapterPatchRepairService";
import type { ChapterArtifactSyncResult } from "../artifactSync/ChapterArtifactSyncResult";
import type { ChapterRuntimeRequestInput } from "../chapterRuntimeSchema";
import type {
  AssembledRuntimeChapter,
  FinalizedRuntimeResult,
  PipelineRecoverableRepairFailure,
  PipelineRuntimeHooks,
  PipelineRuntimeInput,
  PipelineRuntimeResult,
  RunPipelineChapterDeps,
} from "../chapterRuntimePipeline";
import type { ChapterEvaluationSummary } from "../decision";
import type { ChapterRepairSelectionRecord } from "../selection/ChapterRepairCandidateSelection";

export type BuiltinChapterRouteId =
  | "standard"
  | "fast_draft"
  | "imitation"
  | "manual_write"
  | "manual_repair"
  | "manual_review";

export type ChapterPipelineRouteId = BuiltinChapterRouteId | (string & {});

export interface ChapterRouteProfileDefaults {
  autoReview?: boolean;
  autoRepair?: boolean;
  maxRetries?: number;
  qualityThreshold?: number;
  repairMode?: PatchRepairMode;
  executionCostMode?: DirectorExecutionCostMode;
  artifactSyncMode?: PipelineRuntimeInput["artifactSyncMode"];
}

export interface ChapterRouteStageExtensions {
  /** Insert custom stage IDs immediately before a target stage ID. */
  before?: Record<string, readonly string[]>;
  /** Insert custom stage IDs immediately after a target stage ID. */
  after?: Record<string, readonly string[]>;
}

/**
 * Declarative definition of a chapter production route.
 * Future routes or intermediate AI modules can be added by registering a
 * ChapterStageModule and referencing it in stages or extensions without
 * modifying the core runner or decision engine.
 */
export interface ChapterRouteProfile {
  id: ChapterPipelineRouteId;
  description: string;
  stages: readonly string[];
  defaults?: ChapterRouteProfileDefaults;
  extensions?: ChapterRouteStageExtensions;
}

export interface ChapterStageTraceEntry {
  stageId: string;
  status: "executed" | "skipped";
  durationMs: number;
}

export interface ChapterPipelineResolvedOptions {
  maxRetries: number;
  effectiveMaxRetries: number;
  repairAttemptsAllowed: number;
  autoReview: boolean;
  autoRepair: boolean;
  qualityThreshold: number;
  repairMode: PatchRepairMode;
  artifactSyncMode: NonNullable<PipelineRuntimeInput["artifactSyncMode"]>;
  artifactSyncPolicy?: "director_v2";
  executionCostMode?: DirectorExecutionCostMode;
}

export interface ChapterPipelineState {
  novelId: string;
  chapterId: string;
  routeProfile: ChapterRouteProfile;
  rawOptions: PipelineRuntimeInput;
  resolvedOptions: ChapterPipelineResolvedOptions;
  requestInput: ChapterRuntimeRequestInput;
  hooks: PipelineRuntimeHooks;
  request?: ChapterRuntimeRequestInput;
  assembled?: AssembledRuntimeChapter;
  content: string;
  /** SHA-256 of the last verified persisted chapter content for optimistic-lock saves. */
  expectedContentHash: string;
  retryCountUsed: number;
  latestResult: FinalizedRuntimeResult | null;
  latestIssues: ReviewIssue[];
  pass: boolean;
  latestLengthControl?: ChapterRuntimePackage["lengthControl"];
  recoverableRepairFailure: PipelineRecoverableRepairFailure | null;
  styleRewriteBaseline?: StyleRewriteBaseline;
  rewriteGuard?: StyleRewriteGuard;
  originalEvaluation: {
    summary: ChapterEvaluationSummary;
    result: FinalizedRuntimeResult;
  } | null;
  repairSelection: ChapterRepairSelectionRecord | null;
  firstFailureIssueCodes: string[];
  firstFailureClassificationCode: string | null;
  firstMissingObligationKinds: string[];
  secondFailureIssueCodes: string[];
  finalResult: PipelineRuntimeResult | null;
  finalContent: string;
  artifactSyncResult?: ChapterArtifactSyncResult | null;
  /** Extensible scratchpad for custom stages to pass structured intermediate data. */
  extensions: Record<string, unknown>;
  stageTrace: ChapterStageTraceEntry[];
}

export interface ChapterStageExecutionControl {
  /** Stop executing remaining stages immediately and return finalResult. */
  stop?: boolean;
}

export interface ChapterStageModule {
  id: string;
  description?: string;
  shouldRun?(state: ChapterPipelineState, deps: RunPipelineChapterDeps): boolean;
  execute(
    state: ChapterPipelineState,
    deps: RunPipelineChapterDeps,
  ): Promise<void | ChapterStageExecutionControl>;
}

export interface ChapterPipelineSyncContext {
  novelId: string;
  chapterId: string;
  content: string;
  artifactSyncMode: PipelineRuntimeInput["artifactSyncMode"];
  contentProvenance: ContentProvenance;
  artifactSyncPolicy?: "director_v2";
}

export type ChapterRuntimeContextPackage = GenerationContextPackage;
