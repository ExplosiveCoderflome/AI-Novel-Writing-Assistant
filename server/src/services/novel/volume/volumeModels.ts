import type { VolumeChapterListProgress } from "@ai-novel/shared/types/volumePlanning";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type { ChapterTaskSheetQualityMode, ChapterTaskSheetQualityGateResult, AiChapterTaskSheetQualityAssessment } from "@ai-novel/shared/types/chapterTaskSheetQuality";
import type { DirectorCompletionProfile } from "@ai-novel/shared/types/directorCompletion";
import type { BookGoal } from "@ai-novel/shared/types/director/bookGoal";
import type { CreativeCarryoverContract } from "@ai-novel/shared/types/creativeCarryoverContract";
import type {
  VolumeChapterListGenerationMode,
  VolumeBeatSheet,
  VolumeChapterPlan,
  VolumeCritiqueReport,
  VolumeGenerationScope,
  VolumeGenerationScopeInput,
  VolumePlan,
  VolumePlanDocument,
  VolumePlanningReadiness,
  VolumeRebalanceDecision,
  VolumeStrategyPlan,
  VolumePlanVersion,
  VolumePlanVersionSummary,
  VolumeSyncDestructiveTargetConfirmation,
  WritingLanguage,
} from "@ai-novel/shared/types/novel";
import type { Prisma } from "@prisma/client";
import { prisma } from "../../../db/prisma";
import type { runStructuredPrompt } from "../../../prompting/core/promptRunner";
import type { ChapterTaskSheetSemanticAssessor } from "./ChapterTaskSheetQualityGateService";

export type ChapterDetailMode = "purpose" | "boundary" | "task_sheet";
export type VolumeGenerationPhase = "load_context" | "prompt";

export interface VolumeGenerationPhaseEvent {
  scope: VolumeGenerationScope;
  phase: VolumeGenerationPhase;
  chapterProgress?: VolumeChapterListProgress;
  label: string;
}

export interface VolumeIntermediateDocumentEvent {
  scope: VolumeGenerationScope;
  document: VolumePlanDocument;
  isFinal: boolean;
  targetVolumeId?: string;
  targetBeatKey?: string;
  generationMode?: VolumeChapterListGenerationMode;
}

export interface VolumeWorkspace {
  novelId: string;
  workspaceVersion: "v2";
  volumes: VolumePlan[];
  strategyPlan: VolumeStrategyPlan | null;
  critiqueReport: VolumeCritiqueReport | null;
  beatSheets: VolumeBeatSheet[];
  rebalanceDecisions: VolumeRebalanceDecision[];
  readiness: VolumePlanningReadiness;
  source: "volume" | "legacy" | "empty";
  activeVersionId: string | null;
}

export interface VolumeGenerationNovel {
  continuationContext?: string;
  confirmedCast?: import("@ai-novel/shared/types/director/castReview/discussion").ConfirmedCastMember[];
  creativeCarryoverContract?: CreativeCarryoverContract | null;
  bookGoal?: BookGoal | null;
  writingLanguage?: WritingLanguage;
  title: string;
  description: string | null;
  targetAudience: string | null;
  bookSellingPoint: string | null;
  competingFeel: string | null;
  first30ChapterPromise: string | null;
  commercialTagsJson: string | null;
  estimatedChapterCount: number | null;
  defaultChapterLength?: number | null;
  completionProfile?: DirectorCompletionProfile;
  narrativePov: string | null;
  pacePreference: string | null;
  emotionIntensity: string | null;
  storyModePromptBlock?: string | null;
  genre: {
    name: string;
  } | null;
  characters: Array<{
    id?: string;
    name: string;
    role: string;
    castRole?: string | null;
    currentGoal: string | null;
    currentState: string | null;
  }>;
}

export interface VolumeGenerateOptions {
  confirmedCast?: VolumeGenerationNovel["confirmedCast"];
  /** Chapter-detail callers can own request accounting and persistence without replacing planning rules. */
  chapterContractPorts?: {
    invokePrompt?: typeof runStructuredPrompt;
    semanticAssessor?: ChapterTaskSheetSemanticAssessor;
  };
  /** Explicit author revision; automatic recovery can still reuse saved contracts. */
  forceRegenerate?: boolean;
  /** Bounds autopilot semantic repair regeneration rounds inside chapter contract generation (default 1). */
  maxQualityRepairAttempts?: number;
  onChapterTaskSheetQuality?: (event: {
    chapterId: string; chapterOrder: number;
    result: ChapterTaskSheetQualityGateResult;
    assessment?: AiChapterTaskSheetQualityAssessment;
  }) => void | Promise<void>;
  /**
   * Fired when a finished chapter list is accepted with a marginal
   * chapter-title concentration finding, so the caller can record it as
   * quality debt instead of failing the whole generation.
   */
  onChapterTitleDiversityDebt?: (event: {
    volumeId: string;
    issue: string;
    chapterOrder: number;
  }) => void | Promise<void>;
  provider?: LLMProvider;
  model?: string;
  temperature?: number;
  writingLanguage?: WritingLanguage;
  guidance?: string;
  scope?: VolumeGenerationScopeInput;
  generationMode?: VolumeChapterListGenerationMode;
  targetVolumeId?: string;
  targetBeatKey?: string;
  targetChapterId?: string;
  detailMode?: "purpose" | "boundary" | "task_sheet";
  estimatedChapterCount?: number;
  defaultChapterLength?: number;
  userPreferredVolumeCount?: number;
  /** Optional post-outline chapter title polish step (default false). */
  polishChapterTitles?: boolean;
  respectExistingVolumeCount?: boolean;
  /** Used by rolling production to add future volume skeletons without touching completed volumes. */
  skeletonVolumeCount?: number;
  draftVolumes?: unknown;
  draftWorkspace?: unknown;
  taskId?: string;
  entrypoint?: string;
  chapterTaskSheetQualityMode?: ChapterTaskSheetQualityMode;
  signal?: AbortSignal;
  /** false keeps both intermediate and final candidates in memory until the owning adapter saves them. */
  persistIntermediateDocuments?: boolean;
  /** true persists the final guarded merge before returning (used by slim responses to avoid unguarded re-saves). */
  persistBeforeReturn?: boolean;
  /** true syncs the guarded merged volumes to chapter execution after persisting. */
  syncToChapterExecution?: boolean;
  onPhaseStart?: (event: VolumeGenerationPhaseEvent) => void | Promise<void>;
  onIntermediateDocument?: (event: VolumeIntermediateDocumentEvent) => void | Promise<void>;
}

export interface VolumeDraftInput {
  volumes?: unknown;
  strategyPlan?: VolumePlanDocument["strategyPlan"];
  critiqueReport?: VolumePlanDocument["critiqueReport"];
  beatSheets?: VolumePlanDocument["beatSheets"];
  rebalanceDecisions?: VolumePlanDocument["rebalanceDecisions"];
  diffSummary?: string;
  baseVersion?: number;
}

export interface VolumeImpactInput {
  volumes?: unknown;
  versionId?: string;
}

export interface VolumeSyncInput {
  volumes: unknown;
  preserveContent?: boolean;
  applyDeletes?: boolean;
  confirmedDestructiveTargets?: VolumeSyncDestructiveTargetConfirmation[];
  allowIncompleteExecutionContracts?: boolean;
  executionContractChapterRange?: {
    startOrder: number;
    endOrder: number;
  };
}

export type DbClient = Prisma.TransactionClient | typeof prisma;

export type VolumeRow = Prisma.VolumePlanGetPayload<{
  include: {
    chapters: {
      orderBy: { chapterOrder: "asc" };
    };
  };
}>;

export type VolumeVersionRow = Prisma.VolumePlanVersionGetPayload<Record<string, never>>;
export type VolumeVersionSummaryRow = Prisma.VolumePlanVersionGetPayload<{
  select: {
    id: true;
    novelId: true;
    version: true;
    status: true;
    diffSummary: true;
    createdAt: true;
    updatedAt: true;
  };
}>;

export function mapVolumeRow(row: VolumeRow): VolumePlan {
  return {
    id: row.id,
    novelId: row.novelId,
    sortOrder: row.sortOrder,
    title: row.title,
    summary: row.summary,
    openingHook: null,
    mainPromise: row.mainPromise,
    primaryPressureSource: null,
    coreSellingPoint: null,
    escalationMode: row.escalationMode,
    protagonistChange: row.protagonistChange,
    midVolumeRisk: null,
    climax: row.climax,
    payoffType: null,
    nextVolumeHook: row.nextVolumeHook,
    resetPoint: row.resetPoint,
    openPayoffs: row.openPayoffsJson ? JSON.parse(row.openPayoffsJson) as string[] : [],
    status: row.status,
    sourceVersionId: row.sourceVersionId,
    chapters: row.chapters.map((chapter) => ({
      id: chapter.id,
      volumeId: chapter.volumeId,
      chapterId: chapter.chapterId,
      chapterOrder: chapter.chapterOrder,
      beatKey: null,
      title: chapter.title,
      summary: chapter.summary,
      purpose: chapter.purpose,
      exclusiveEvent: null,
      endingState: null,
      nextChapterEntryState: null,
      conflictLevel: chapter.conflictLevel,
      conflictLevelSource: chapter.conflictLevelSource === "user"
        ? "user"
        : chapter.conflictLevelSource === "ai"
          ? "ai"
          : null,
      revealLevel: chapter.revealLevel,
      targetWordCount: chapter.targetWordCount,
      mustAvoid: chapter.mustAvoid,
      taskSheet: chapter.taskSheet,
      sceneCards: chapter.sceneCards,
      styleContract: null,
      payoffRefs: chapter.payoffRefsJson ? JSON.parse(chapter.payoffRefsJson) as string[] : [],
      createdAt: chapter.createdAt.toISOString(),
      updatedAt: chapter.updatedAt.toISOString(),
    })),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function mapVersionRow(row: VolumeVersionRow): VolumePlanVersion {
  return {
    id: row.id,
    novelId: row.novelId,
    version: row.version,
    status: row.status,
    contentJson: row.contentJson,
    diffSummary: row.diffSummary,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function mapVersionSummaryRow(row: VolumeVersionSummaryRow): VolumePlanVersionSummary {
  return {
    id: row.id,
    novelId: row.novelId,
    version: row.version,
    status: row.status,
    diffSummary: row.diffSummary,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
