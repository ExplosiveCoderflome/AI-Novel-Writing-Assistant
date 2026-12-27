import type { ChapterRuntimePackage, GenerationContextPackage } from "@ai-novel/shared/types/chapterRuntime";
import type { ContentProvenance } from "@ai-novel/shared/types/canonicalState";
import type { DirectorChapterBudgetStage } from "@ai-novel/shared/types/director/chapterBudget";
import type { QualityScore, ReviewIssue } from "@ai-novel/shared/types/novel";
import type { StyleRewriteBaseline } from "@ai-novel/shared/types/styleEngine";
import type { ChapterRuntimeRequestInput } from "./chapterRuntimeSchema";
import type { ChapterAcceptanceAssessmentResult } from "./ChapterAcceptanceAssessmentService";
import type { ChapterReviewRetrySummary } from "./acceptance";
import {
  ChapterArtifactSyncBoundaryError,
  type ChapterArtifactSyncResult,
} from "./artifactSync/ChapterArtifactSyncResult";
import type { ChapterEmptyContentError } from "./chapterEmptyContentError";
import type { ChapterRepairSelectionRecord } from "./selection/ChapterRepairCandidateSelection";
import type { ChapterQualityDebtAttribution } from "./decision";
import {
  runChapterStagePipeline,
  type ChapterPipelineRouteId,
  type ChapterRouteProfile,
  type ChapterStageModule,
  type ChapterStageTraceEntry,
} from "./pipeline";
import { runWithInvocationChain } from "../../../llm/compatibility";

// Keep a small headroom before each internal AI call so the outer usage counter
// can stop the pipeline before a large next response crosses the chapter limit.
const DIRECTOR_CHAPTER_PREFLIGHT_RESERVE_TOKENS = 16_000;

export type { ChapterRepairSelectionRecord } from "./selection/ChapterRepairCandidateSelection";
export type {
  ChapterPipelineRouteId,
  ChapterRouteProfile,
  ChapterStageModule,
  ChapterStageTraceEntry,
} from "./pipeline";

export interface PipelineRuntimeHooks {
  onCheckCancelled?: () => Promise<void>;
  /** Check the chapter budget before an internal AI step starts. */
  onCheckBudget?: (reserveTokens?: number, stage?: DirectorChapterBudgetStage) => Promise<void>;
  onStageChange?: (stage: "generating_chapters" | "reviewing" | "repairing") => Promise<void>;
  onEmptyContent?: (event: PipelineEmptyContentEvent) => Promise<void>;
  onRetryConsumed?: (kind: "quality_repair") => Promise<void | boolean>;
}

export interface PipelineEmptyContentEvent {
  attempt: number;
  willRetry: boolean;
  error: ChapterEmptyContentError;
  contentLength: number;
  rawContentLength: number;
}

export interface PipelineRuntimeInput extends ChapterRuntimeRequestInput {
  /** Internal production policy, selected only by the V2 job owner. */
  artifactSyncPolicy?: "director_v2";
  directorRunId?: string;
  finalizedResultScope?: string;
  maxRetries?: number;
  autoReview?: boolean;
  autoRepair?: boolean;
  qualityThreshold?: number;
  repairMode?: "detect_only" | "light_repair" | "heavy_repair" | "continuity_only" | "character_only" | "ending_only";
  /** Optional declarative route profile ID (defaults to fast_draft when executionCostMode=fast, else standard). */
  routeId?: ChapterPipelineRouteId;
  /** Optional explicit route profile definition for custom stage sequences or before/after extension hooks. */
  routeProfile?: ChapterRouteProfile;
  /** Optional custom stage modules registered for this pipeline invocation. */
  customStages?: readonly ChapterStageModule[];
}

/**
 * 质量债务根因归因数据，在章节以 defer_and_continue 结束时收集。
 * 用于 analyze_quality_debt_attribution 工具聚合根因占比。
 */
export type QualityDebtAttribution = ChapterQualityDebtAttribution;

export interface PipelineRuntimeResult {
  reviewRetries?: ChapterReviewRetrySummary;
  reviewExecuted: boolean;
  pass: boolean;
  score: QualityScore;
  issues: ReviewIssue[];
  runtimePackage: ChapterRuntimePackage | null;
  retryCountUsed: number;
  recoverableRepairFailure?: PipelineRecoverableRepairFailure | null;
  repairSelection?: ChapterRepairSelectionRecord | null;
  artifactSyncResult?: ChapterArtifactSyncResult | null;
  /** 仅在章节最终未通过时填充，供 defer_and_continue 路径记录根因 */
  qualityDebtAttribution?: QualityDebtAttribution | null;
  /** 执行本次单章生产所使用的路线 ID（供扩展路线追踪与排障） */
  routeId?: ChapterPipelineRouteId;
  /** 各阶段实际执行/跳过轨迹（供观测与插件扩展验证） */
  stageTrace?: readonly ChapterStageTraceEntry[];
}

export interface FinalizedRuntimeResult {
  finalContent: string;
  runtimePackage: ChapterRuntimePackage;
  needsRepair: boolean;
  acceptanceResult?: ChapterAcceptanceAssessmentResult;
  acceptancePersistenceDeferred?: boolean;
}

export interface PipelineRecoverableRepairFailure {
  chapterId: string;
  message: string;
  repairMode: NonNullable<PipelineRuntimeInput["repairMode"]>;
  failureTypes: string[];
  occurredAt: string;
}

export interface AssembledRuntimeChapter {
  novel: { id: string; title: string };
  chapter: { id: string; title: string; order: number; content: string | null; expectation: string | null };
  contextPackage: GenerationContextPackage;
}

export interface InitialAcceptanceFingerprintInput {
  novelId: string;
  chapterId: string;
  request: ChapterRuntimeRequestInput;
  contextPackage: GenerationContextPackage;
  content: string;
  repairReviewBaseline?: Pick<ChapterAcceptanceAssessmentResult["assessment"],
    "blockingIssues" | "missingObligations" | "repairDirectives">;
  styleRewriteBaseline?: StyleRewriteBaseline;
}

export interface RunPipelineChapterDeps {
  loadFinalizedChapterResult?: (novelId: string, chapterId: string) => Promise<{ content: string; result: PipelineRuntimeResult } | null>;
  persistFinalizedChapterResult?: (novelId: string, chapterId: string, content: string, result: PipelineRuntimeResult) => Promise<void>;
  loadDraftCheckpoint?: (
    novelId: string,
    chapterId: string,
    baselineContentHash: string,
  ) => Promise<{ content: string; lengthControl?: ChapterRuntimePackage["lengthControl"] } | null>;
  saveDraftCheckpoint?: (
    novelId: string,
    chapterId: string,
    baselineContentHash: string,
    payload: { content: string; lengthControl?: ChapterRuntimePackage["lengthControl"] },
  ) => Promise<void>;
  loadInitialAcceptanceCheckpoint?: (
    novelId: string,
    chapterId: string,
    content: string,
    contextFingerprint?: string,
  ) => Promise<FinalizedRuntimeResult | null>;
  saveInitialAcceptanceCheckpoint?: (
    novelId: string,
    chapterId: string,
    content: string,
    evaluation: FinalizedRuntimeResult,
    contextFingerprint?: string,
  ) => Promise<void>;
  /**
   * Acceptance cache identity for the initial checkpoint. Supplying it keeps
   * cached verdicts tied to the exact acceptance call, including the prompt
   * revision and the router-resolved model.
   */
  buildInitialAcceptanceFingerprint?: (
    input: InitialAcceptanceFingerprintInput,
  ) => Promise<string | null>;
  validateRequest: (input: ChapterRuntimeRequestInput) => ChapterRuntimeRequestInput;
  ensureNovelCharacters: (novelId: string, actionName: string, minCount?: number) => Promise<void>;
  assemble: (novelId: string, chapterId: string, request: ChapterRuntimeRequestInput) => Promise<AssembledRuntimeChapter>;
  generateDraftFromWriter: (input: {
    novelId: string;
    chapterId: string;
    request: ChapterRuntimeRequestInput;
    assembled: AssembledRuntimeChapter;
    expectedContentHash?: string | null;
  }) => Promise<{
    content: string;
    lengthControl?: ChapterRuntimePackage["lengthControl"];
    artifactsAlreadySynced?: boolean;
  }>;
  saveDraftAndArtifacts: (
    novelId: string,
    chapterId: string,
    content: string,
    generationState: "drafted" | "repaired",
    options?: {
      scheduleBackgroundSync?: boolean;
      artifactSyncMode?: PipelineRuntimeInput["artifactSyncMode"];
      syncArtifacts?: boolean;
      expectedContentHash?: string | null;
      expectedUpdatedAt?: Date | string | null;
    },
  ) => Promise<void>;
  syncFinalChapterArtifacts: (
    novelId: string,
    chapterId: string,
    content: string,
    options?: {
      artifactSyncMode?: PipelineRuntimeInput["artifactSyncMode"];
      contentProvenance?: ContentProvenance;
      artifactSyncPolicy?: "director_v2";
    },
  ) => Promise<ChapterArtifactSyncResult>;
  finalizeChapterContent: (input: {
    novelId: string;
    chapterId: string;
    request: ChapterRuntimeRequestInput;
    contextPackage: GenerationContextPackage;
    content: string;
    repairReviewBaseline?: Pick<ChapterAcceptanceAssessmentResult["assessment"],
      "blockingIssues" | "missingObligations" | "repairDirectives">;
    styleRewriteBaseline?: StyleRewriteBaseline;
    lengthControl?: ChapterRuntimePackage["lengthControl"];
    runId: string | null;
    startMs: number | null;
    assertExecutionOwnership?: () => Promise<void>;
  }) => Promise<FinalizedRuntimeResult>;
  commitFinalizedChapterContent: (input: {
    novelId: string;
    chapterId: string;
    request: ChapterRuntimeRequestInput;
    contextPackage: GenerationContextPackage;
    evaluation: FinalizedRuntimeResult;
    assertExecutionOwnership?: () => Promise<void>;
  }) => Promise<void>;
  markChapterGenerationState: (
    chapterId: string,
    generationState: "reviewed" | "approved",
  ) => Promise<void>;
  markChapterNeedsRepair: (chapterId: string) => Promise<void>;
}

export async function runPipelineChapterWithRuntime(
  deps: RunPipelineChapterDeps,
  novelId: string,
  chapterId: string,
  options: PipelineRuntimeInput = {},
  hooks: PipelineRuntimeHooks = {},
): Promise<PipelineRuntimeResult> {
  return runWithInvocationChain(async () => {
    if (options.artifactSyncPolicy === "director_v2") {
      await hooks.onCheckCancelled?.();
      const saved = await deps.loadFinalizedChapterResult?.(novelId, chapterId);
      if (saved) return resumeFinalizedPipelineChapter(deps, novelId, chapterId, saved, options, hooks);
    }
    return runChapterStagePipeline({
      deps,
      novelId,
      chapterId,
      options,
      hooks,
    });
  });
}

/** Resumes only the saved final version: generation and acceptance never run here. */
export async function resumeFinalizedPipelineChapter(
  deps: Pick<RunPipelineChapterDeps, "syncFinalChapterArtifacts" | "markChapterGenerationState">,
  novelId: string,
  chapterId: string,
  saved: { content: string; result: PipelineRuntimeResult },
  options: PipelineRuntimeInput,
  hooks: PipelineRuntimeHooks,
): Promise<PipelineRuntimeResult> {
  await hooks.onCheckCancelled?.();
  await hooks.onCheckBudget?.(DIRECTOR_CHAPTER_PREFLIGHT_RESERVE_TOKENS, "artifact_sync");
  const artifactSyncResult = await syncFinalRetainedChapterArtifacts(
    deps,
    novelId,
    chapterId,
    saved.content,
    options.artifactSyncMode ?? "adaptive",
    saved.result.pass ? "confirmed" : "debt",
    options.artifactSyncPolicy,
  );
  assertArtifactSyncCanContinue(artifactSyncResult, options.artifactSyncPolicy);
  await hooks.onCheckCancelled?.();
  await deps.markChapterGenerationState(chapterId, saved.result.pass ? "approved" : "reviewed");
  return { ...saved.result, artifactSyncResult };
}

async function syncFinalRetainedChapterArtifacts(
  deps: Pick<RunPipelineChapterDeps, "syncFinalChapterArtifacts">,
  novelId: string,
  chapterId: string,
  content: string,
  artifactSyncMode: PipelineRuntimeInput["artifactSyncMode"],
  contentProvenance: ContentProvenance,
  artifactSyncPolicy?: "director_v2",
): Promise<ChapterArtifactSyncResult> {
  if (!content.trim()) {
    return {
      status: "failed",
      contentHash: "",
      completedArtifacts: [],
      reason: "章节正文为空，无法提交连续性资产。",
    };
  }
  return deps.syncFinalChapterArtifacts(novelId, chapterId, content, {
    artifactSyncMode,
    contentProvenance,
    ...(artifactSyncPolicy ? { artifactSyncPolicy } : {}),
  });
}

function assertArtifactSyncCanContinue(result: ChapterArtifactSyncResult, policy?: "director_v2"): void {
  if ((result.status === "completed" || result.status === "degraded")
    && (policy !== "director_v2" || result.completedArtifacts.includes("artifact_delta"))) {
    return;
  }
  throw new ChapterArtifactSyncBoundaryError(result);
}
