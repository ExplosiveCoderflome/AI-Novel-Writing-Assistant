import type { BookAnalysisSectionKey } from "./bookAnalysis.js";
import type { BookContract } from "./novelWorkflow.js";
import type { NovelWorkflowCheckpoint } from "./novelWorkflow.js";
import type { NovelStoryMode } from "./storyMode.js";
import type { TaskStatus, TaskTokenUsageSummary, TaskPresentation } from "./task.js";
import type { NarrativeForm } from "./creationStudio.js";
import type { WritingPlatform } from "./writingPlatform.js";
import type { DirectorRiskHistoryItem } from "./directorRisk.js";
import type { ChapterQualityDebtDetails } from "./chapterQualityLoop.js";
import type { ReasoningEffort } from "./llm.js";
import type { NovelSnapshotMeta } from "./novelSnapshot.js";
import type { WriteGuardSummary } from "./writeGuard.js";
import type { BookPeakSource, BookPeakTier } from "./director/bookPeakMap.js";
import type { VolumePlan } from "./novel/volumePlanningTypes.js";
export const NOVEL_TITLE_MAX_LENGTH = 120;

export * from "./novel/contextReader.js";
export * from "./novel/storyReadScope.js";
export * from "./novel/executionPlan.js";
export * from "./novel/bookUnderstanding.js";
export * from "./novel/independentReader.js";
export * from "./novel/authorPersonalization.js";
export * from "./novel/secondDraftEdit.js";
export * from "./novel/adaptiveDirector.js";
export * from "./novel/storyBranching.js";
export * from "./novel/characterAgency.js";
export * from "./novel/manuscriptReview.js";
export * from "./novel/bookLearning.js";
export type {
  BaseCharacter,
  Character,
  CharacterCastApplyResult,
  CharacterHardFacts,
  CharacterCastOption,
  CharacterCastOptionClearResult,
  CharacterCastOptionDeleteResult,
  CharacterGender,
  CharacterCastOptionMember,
  CharacterCastOptionRelation,
  CharacterCastRole,
  CharacterCastQualityAssessment,
  CharacterCastQualityIssue,
  CharacterCastQualityIssueCode,
  CharacterVisibleProfileApplyResult,
  CharacterVisibleProfileBatchResult,
  CharacterVisibleProfileField,
  CharacterVisibleProfileFields,
  CharacterVisibleProfileSuggestion,
  CharacterRelation,
  CharacterTimeline,
  CharacterWorldFocusHints,
  SupplementalCharacterApplyResult,
  SupplementalCharacterCandidate,
  SupplementalCharacterGenerateInput,
  SupplementalCharacterGenerationMode,
  SupplementalCharacterGenerationResult,
  SupplementalCharacterRelation,
  SupplementalCharacterTargetCastRole,
} from "./novelCharacter.js";
export type {
  NovelStoryMode,
  StoryModeConflictCeiling,
  StoryModeProfile,
} from "./storyMode.js";
export type {
  ChapterSceneCard,
  ChapterScenePlan,
  LengthBudgetContract,
} from "./chapterLengthControl.js";
export type NovelStatus = "draft" | "published";
export const WRITING_LANGUAGES = ["zh-CN", "en"] as const;
export type WritingLanguage = typeof WRITING_LANGUAGES[number];
export const DEFAULT_WRITING_LANGUAGE: WritingLanguage = "zh-CN";

/** Historical books and task snapshots predate the language field. */
export function normalizeWritingLanguage(value: unknown): WritingLanguage {
  return value === "en" ? "en" : DEFAULT_WRITING_LANGUAGE;
}

export type NovelWritingMode = "original" | "continuation";
export type ProjectMode = "ai_led" | "co_pilot" | "draft_mode" | "auto_pipeline";
export type CreationExperience = "simple" | "professional";
export type NarrativePov = "first_person" | "third_person" | "mixed";
export type PacePreference = "slow" | "balanced" | "fast";
export type EmotionIntensity = "low" | "medium" | "high";
export type AIFreedom = "low" | "medium" | "high";
export const PROMPT_CONSTRAINT_MODES = ["strict", "free"] as const;
export type PromptConstraintMode = typeof PROMPT_CONSTRAINT_MODES[number];
export const DEFAULT_PROMPT_CONSTRAINT_MODE: PromptConstraintMode = "strict";

export function normalizePromptConstraintMode(value: unknown): PromptConstraintMode {
  return value === "free" ? "free" : DEFAULT_PROMPT_CONSTRAINT_MODE;
}
export type ProjectProgressStatus = "not_started" | "in_progress" | "completed" | "rework" | "blocked";

export type StorylineVersionStatus = "draft" | "active" | "frozen";
export type VolumePlanVersionStatus = "draft" | "active" | "frozen";
export type VolumeGenerationScope =
  | "strategy"
  | "strategy_critique"
  | "skeleton"
  | "beat_sheet"
  | "chapter_list"
  | "chapter_detail"
  | "rebalance";
export type VolumeGenerationScopeInput = VolumeGenerationScope | "book" | "volume";
export type VolumeChapterListGenerationMode = "full_volume" | "single_beat";
export type StoryPlanLevel = "book" | "arc" | "chapter";
export type StoryPlanRole = "setup" | "progress" | "pressure" | "turn" | "payoff" | "cooldown";
export type AuditType = "continuity" | "character" | "plot" | "mode_fit";
export type AuditIssueStatus = "open" | "resolved" | "ignored";
export type {
  CharacterResourceContext,
  CharacterResourceEvent,
  CharacterResourceEventType,
  CharacterResourceLedgerItem,
  CharacterResourceLedgerResponse,
  CharacterResourceNarrativeFunction,
  CharacterResourceOwnerType,
  CharacterResourceProposalSummary,
  CharacterResourceRiskSignal,
  CharacterResourceStatus,
  CharacterResourceType,
  CharacterResourceUpdatePayload,
} from "./characterResource.js";

export type {
  PayoffLedgerItem,
  PayoffLedgerResponse,
  PayoffLedgerScopeType,
  PayoffLedgerSourceRef,
  PayoffLedgerStatus,
  PayoffLedgerSummary,
} from "./payoffLedger.js";

export type ChapterStatus =
  | "unplanned"
  | "pending_generation"
  | "generating"
  | "pending_review"
  | "needs_repair"
  | "completed";

export type SimpleCreationShelfChapterStatus =
  | "waiting_planning"
  | "waiting_writing"
  | "generating"
  | "reviewing"
  | "quality_debt"
  | "replan_required"
  | "completed"
  | "error";

export interface SimpleCreationShelfProjection {
  bookCompletion?: import("./director/bookProgress.js").NovelBookCompletion | null;
  novel: {
    id: string;
    title: string;
    creationExperience: CreationExperience;
    estimatedChapterCount: number | null;
    defaultChapterLength?: number | null;
    directorVersion?: "v1" | "v2";
    directorEpoch?: number;
    activeManuscriptProjectId?: string | null;
    worldId?: string | null;
    genreId?: string | null;
    genreName?: string | null;
    primaryStoryModeId?: string | null;
    primaryStoryModeName?: string | null;
    secondaryStoryModeId?: string | null;
    secondaryStoryModeName?: string | null;
    targetAudience?: string | null;
    narrativePov?: NarrativePov | null;
    promptConstraintMode?: PromptConstraintMode;
    writingLanguage?: WritingLanguage | null;
    bookSellingPoint?: string | null;
    volumeCount?: number;
  };
  progress: {
    directorTaskId: string | null;
    percent: number;
    completedChapters: number;
    totalChapters: number;
    currentAction: string;
    status: "queued" | "running" | "paused" | "failed" | "completed";
    canRetry: boolean;
    recoveryAction?: "replan_and_continue" | "continue";
    safetyMessage?: string | null;
    interruption?: {
      kind: "replan" | "failed" | "waiting_confirmation" | "paused";
      detail: string | null;
    } | null;
    latestRiskAssessment?: DirectorRiskHistoryItem | null;
    riskHistory?: DirectorRiskHistoryItem[];
  };
  chapters: Array<{
    id: string;
    order: number;
    title: string;
    status: SimpleCreationShelfChapterStatus;
    wordCount: number;
    content: string | null;
    hasContent?: boolean;
    contentAvailability?: import("./director/workspaceStatus.js").ChapterContentAvailability;
    contentHash?: string | null;
    contentVersion?: string;
    updatedAt: string;
    authorProvenance?: ChapterAuthorProvenance;
    humanEditedAt?: string | null;
    qualityDebt: ChapterQualityDebtDetails | null;
  }>;
  materials: {
    description: string | null;
    characterCount: number;
    volumeCount: number;
    openQualityDebtCount: number;
    story: {
      coreSellingPoint: string | null;
      readingPromise: string | null;
      first30ChapterPromise: string | null;
      protagonistFantasy: string | null;
    };
    world: {
      name: string;
      summary: string | null;
    } | null;
    characters: Array<{
      id: string;
      name: string;
      role: string;
      storyFunction: string | null;
      currentGoal: string | null;
      personality: string | null;
    }>;
    volumes: Array<{
      id: string;
      order: number;
      title: string;
      summary: string | null;
      mainPromise: string | null;
      chapterCount: number;
    }>;
  };
}

export type PipelineRunMode = "fast" | "polish";
export type ArtifactSyncMode = "adaptive" | "deferred" | "strict";
export type PipelineRepairMode =
  | "detect_only"
  | "light_repair"
  | "heavy_repair"
  | "continuity_only"
  | "character_only"
  | "ending_only";

export interface NovelAutoDirectorTaskSummary extends TaskPresentation {
  id: string;
  status: TaskStatus;
  /** The production lane selected for this task; used to restore the correct workspace entry. */
  productionExperience?: "simple" | "professional" | null;
  pendingManualRecovery?: boolean;
  progress: number;
  currentStage?: string | null;
  currentItemLabel?: string | null;
  executionScopeLabel?: string | null;
  displayStatus?: string | null;
  blockingReason?: string | null;
  resumeAction?: string | null;
  lastHealthyStage?: string | null;
  checkpointType?: NovelWorkflowCheckpoint | null;
  checkpointSummary?: string | null;
  nextActionLabel?: string | null;
  updatedAt: string;
}

export type ModelRouteTaskType =
  | "planner"
  | "writer"
  | "review"
  | "light_review"
  | "critical_review"
  | "repair"
  | "replan"
  | "state_resolution"
  | "summary"
  | "fact_extraction"
  | "chat";

export interface Novel {
  directorVersion?: "v1" | "v2";
  directorEpoch?: number;
  id: string;
  title: string;
  penName?: string | null;
  description?: string | null;
  targetAudience?: string | null;
  bookSellingPoint?: string | null;
  competingFeel?: string | null;
  first30ChapterPromise?: string | null;
  commercialTags: string[];
  status: NovelStatus;
  writingLanguage: WritingLanguage;
  writingMode: NovelWritingMode;
  projectMode?: ProjectMode | null;
  creationExperience: CreationExperience;
  narrativeForm: NarrativeForm;
  targetWordCount?: number | null;
  derivedFromNovelId?: string | null;
  writingPlatform?: WritingPlatform | null;
  writingPlatformProfileVersion?: number | null;
  narrativePov?: NarrativePov | null;
  pacePreference?: PacePreference | null;
  styleTone?: string | null;
  emotionIntensity?: EmotionIntensity | null;
  aiFreedom?: AIFreedom | null;
  promptConstraintMode?: PromptConstraintMode;
  postGenerationStyleReviewEnabled: boolean;
  defaultChapterLength?: number | null;
  estimatedChapterCount?: number | null;
  projectStatus?: ProjectProgressStatus | null;
  storylineStatus?: ProjectProgressStatus | null;
  outlineStatus?: ProjectProgressStatus | null;
  resourceReadyScore?: number | null;
  sourceNovelId?: string | null;
  sourceKnowledgeDocumentId?: string | null;
  continuationBookAnalysisId?: string | null;
  continuationBookAnalysisSections?: BookAnalysisSectionKey[] | null;
  referenceBookAnalysisId?: string | null;
  referenceBookAnalysisSections?: BookAnalysisSectionKey[] | null;
  creativeCarryoverContractJson?: string | null;
  creativeCarryoverContractSchemaVersion?: number | null;
  outline?: string | null;
  structuredOutline?: string | null;
  volumes?: VolumePlan[];
  volumeSource?: "volume" | "legacy" | "empty";
  activeVolumeVersionId?: string | null;
  bookContract?: BookContract | null;
  genreId?: string | null;
  primaryStoryModeId?: string | null;
  secondaryStoryModeId?: string | null;
  worldId?: string | null;
  tokenUsage?: TaskTokenUsageSummary | null;
  createdAt: string;
  updatedAt: string;
}

export type ChapterAuthorProvenance = "ai_generated" | "human_edited" | "human_locked";

export interface Chapter {
  id: string;
  title: string;
  content?: string | null;
  order: number;
  generationState?: ChapterGenerationState;
  chapterStatus?: ChapterStatus | null;
  authorProvenance?: ChapterAuthorProvenance;
  humanEditedAt?: string | null;
  targetWordCount?: number | null;
  conflictLevel?: number | null;
  revealLevel?: number | null;
  mustAvoid?: string | null;
  taskSheet?: string | null;
  sceneCards?: string | null;
  styleContract?: string | null;
  repairHistory?: string | null;
  qualityScore?: number | null;
  continuityScore?: number | null;
  characterScore?: number | null;
  pacingScore?: number | null;
  riskFlags?: string | null;
  hook?: string | null;
  expectation?: string | null;
  novelId: string;
  createdAt: string;
  updatedAt: string;
}

export * from "./novel/chapterEditorTypes.js";

export interface NovelGenre {
  id: string;
  name: string;
  description?: string | null;
  template?: string | null;
  parentId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TitleSuggestion {
  title: string;
  clickRate: number;
  style: "literary" | "conflict";
}

export interface StructuredOutlineVolume {
  volumeTitle: string;
  chapters: Array<{
    order: number;
    title: string;
    summary: string;
  }>;
}

export type ChapterGenerationState =
  | "planned"
  | "drafted"
  | "reviewed"
  | "repaired"
  | "approved"
  | "published";

export type PipelineJobStatus =
  | "queued"
  | "running"
  | "succeeded"
  | "failed"
  | "cancelled";

export interface QualityScore {
  coherence: number;
  repetition: number;
  pacing: number;
  voice: number;
  engagement: number;
  overall: number;
}

export interface ReviewIssue {
  severity: "low" | "medium" | "high" | "critical";
  category: "coherence" | "repetition" | "pacing" | "voice" | "engagement" | "logic";
  evidence: string;
  evidenceQuote?: string | null;
  fixSuggestion: string;
}

export interface CharacterState {
  id: string;
  snapshotId: string;
  characterId: string;
  currentGoal?: string | null;
  emotion?: string | null;
  stressLevel?: number | null;
  secretExposure?: string | null;
  knownFactsJson?: string | null;
  misbeliefsJson?: string | null;
  summary?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RelationState {
  id: string;
  snapshotId: string;
  sourceCharacterId: string;
  targetCharacterId: string;
  trustScore?: number | null;
  intimacyScore?: number | null;
  conflictScore?: number | null;
  dependencyScore?: number | null;
  summary?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface InformationState {
  id: string;
  snapshotId: string;
  holderType: string;
  holderRefId?: string | null;
  fact: string;
  status: string;
  summary?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ForeshadowState {
  id: string;
  snapshotId: string;
  title: string;
  summary?: string | null;
  status: string;
  setupChapterId?: string | null;
  payoffChapterId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StoryStateSnapshot {
  id: string;
  novelId: string;
  sourceChapterId?: string | null;
  summary?: string | null;
  rawStateJson?: string | null;
  characterStates: CharacterState[];
  relationStates: RelationState[];
  informationStates: InformationState[];
  foreshadowStates: ForeshadowState[];
  createdAt: string;
  updatedAt: string;
}

export interface OpenConflict {
  id: string;
  novelId: string;
  chapterId?: string | null;
  sourceSnapshotId?: string | null;
  sourceIssueId?: string | null;
  sourceType: string;
  conflictType: string;
  conflictKey: string;
  title: string;
  summary: string;
  severity: string;
  status: string;
  evidenceJson?: string | null;
  affectedCharacterIdsJson?: string | null;
  resolutionHint?: string | null;
  lastSeenChapterOrder?: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface NovelBible {
  id: string;
  novelId: string;
  coreSetting?: string | null;
  forbiddenRules?: string | null;
  mainPromise?: string | null;
  characterArcs?: string | null;
  worldRules?: string | null;
  rawContent?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PlotBeat {
  id: string;
  novelId: string;
  chapterOrder?: number | null;
  beatType: string;
  title: string;
  content: string;
  status: "planned" | "completed" | "skipped";
  metadata?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ChapterSummary {
  id: string;
  novelId: string;
  chapterId: string;
  summary: string;
  keyEvents?: string | null;
  characterStates?: string | null;
  hook?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ConsistencyFact {
  id: string;
  novelId: string;
  chapterId?: string | null;
  category: "world" | "character" | "timeline" | "plot" | "rule";
  content: string;
  source?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PipelineJob {
  id: string;
  novelId: string;
  startOrder: number;
  endOrder: number;
  runMode?: PipelineRunMode | null;
  autoReview?: boolean | null;
  autoRepair?: boolean | null;
  skipCompleted?: boolean | null;
  qualityThreshold?: number | null;
  repairMode?: PipelineRepairMode | null;
  artifactSyncMode?: ArtifactSyncMode | null;
  status: PipelineJobStatus;
  progress: number;
  completedCount: number;
  totalCount: number;
  retryCount: number;
  maxRetries: number;
  heartbeatAt?: string | null;
  currentStage?: string | null;
  currentItemKey?: string | null;
  currentItemLabel?: string | null;
  cancelRequestedAt?: string | null;
  displayStatus?: string | null;
  noticeCode?: string | null;
  noticeSummary?: string | null;
  qualityAlertDetails?: string[];
  error?: string | null;
  lastErrorType?: string | null;
  payload?: string | null;
  startedAt?: string | null;
  finishedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StorylineVersion {
  id: string;
  novelId: string;
  version: number;
  status: StorylineVersionStatus;
  content: string;
  diffSummary?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StorylineDiff {
  id: string;
  novelId: string;
  version: number;
  status: StorylineVersionStatus;
  diffSummary?: string | null;
  changedLines: number;
  affectedCharacters: number;
  affectedChapters: number;
}

export interface CreativeDecision {
  id: string;
  novelId: string;
  chapterId?: string | null;
  category: string;
  content: string;
  importance: string;
  expiresAt?: number | null;
  sourceType?: string | null;
  sourceRefId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface NovelSnapshot {
  id: string;
  novelId: string;
  label?: string | null;
  snapshotData: string;
  triggerType: "manual" | "auto_milestone" | "before_pipeline";
  createdAt: string;
  meta?: NovelSnapshotMeta;
}

export type NovelSnapshotListItem = Omit<NovelSnapshot, "snapshotData">;

export interface NovelChapterSnapshotListItem extends NovelSnapshotListItem {
  chapterId: string;
  chapterOrder: number;
  contentLength: number;
}

export interface NovelChapterSnapshot extends NovelChapterSnapshotListItem {
  content: string;
  chapterTitle?: string | null;
  chapterExistsInCurrentBook?: boolean;
}

export interface ChapterPlanScene {
  id: string;
  planId: string;
  sortOrder: number;
  title: string;
  objective?: string | null;
  conflict?: string | null;
  reveal?: string | null;
  emotionBeat?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StoryPlan {
  id: string;
  novelId: string;
  chapterId?: string | null;
  parentId?: string | null;
  sourceStateSnapshotId?: string | null;
  level: StoryPlanLevel;
  planRole?: StoryPlanRole | null;
  phaseLabel?: string | null;
  title: string;
  objective: string;
  participantsJson?: string | null;
  revealsJson?: string | null;
  riskNotesJson?: string | null;
  mustAdvanceJson?: string | null;
  mustPreserveJson?: string | null;
  sourceIssueIdsJson?: string | null;
  replannedFromPlanId?: string | null;
  hookTarget?: string | null;
  status: string;
  externalRef?: string | null;
  rawPlanJson?: string | null;
  scenes: ChapterPlanScene[];
  createdAt: string;
  updatedAt: string;
}

export interface ReplanResult {
  primaryPlan: StoryPlan;
  generatedPlans: StoryPlan[];
  affectedChapterIds: string[];
  affectedChapterOrders: number[];
  anchorChapterOrder?: number | null;
  sourceIssueIds: string[];
  triggerType: string;
  reason: string;
  triggerReason?: string;
  windowReason?: string;
  whyTheseChapters?: string;
  windowSize: number;
  blockingLedgerKeys?: string[];
  run: {
    id: string;
    outputSummary?: string | null;
    createdAt: string;
  } | null;
}

export * from "./novel/volumePlanningTypes.js";

export interface AuditIssue {
  id: string;
  reportId: string;
  auditType: AuditType;
  severity: "low" | "medium" | "high" | "critical";
  code: string;
  description: string;
  evidence: string;
  fixSuggestion: string;
  status: AuditIssueStatus;
  createdAt: string;
  updatedAt: string;
}

export interface AuditReport {
  id: string;
  novelId: string;
  chapterId: string;
  auditType: AuditType;
  overallScore?: number | null;
  summary?: string | null;
  legacyScoreJson?: string | null;
  issues: AuditIssue[];
  createdAt: string;
  updatedAt: string;
}

export interface ModelRouteConfig {
  taskType: ModelRouteTaskType;
  provider: string;
  model: string;
  temperature: number;
  maxTokens?: number | null;
  requestProtocol?: ModelRouteRequestProtocol;
  structuredResponseFormat?: ModelRouteStructuredResponseFormat;
  reasoningEffort?: ReasoningEffort | null;
}

export interface ModelRoutePresetRoute {
  taskType: ModelRouteTaskType;
  provider: string;
  model: string;
  temperature: number;
  maxTokens?: number | null;
  requestProtocol: ModelRouteRequestProtocol;
  structuredResponseFormat: ModelRouteStructuredResponseFormat;
  reasoningEffort?: ReasoningEffort | null;
}

export interface ModelRoutePresetStructuredFallback {
  enabled: boolean;
  provider: string;
  model: string;
  temperature: number;
  maxTokens: number | null;
  retryCount: number;
  requestProtocol: ModelRouteRequestProtocol;
  structuredResponseFormat: ModelRouteStructuredResponseFormat;
  reasoningEffort: ReasoningEffort | null;
}

export interface ModelRoutePreset {
  id: string;
  name: string;
  description?: string;
  routes: ModelRoutePresetRoute[];
  structuredFallback?: ModelRoutePresetStructuredFallback | null;
  useProviderDefaultOutputLimit?: boolean;
  createdAt: string;
  updatedAt: string;
}

export type EffectiveModelRouteSource = "saved" | "default";

export type EffectiveModelRouteMissingReason =
  | "missing_provider"
  | "missing_model"
  | "missing_api_key"
  | "missing_base_url";

export interface EffectiveModelRoute {
  taskType: ModelRouteTaskType;
  source: EffectiveModelRouteSource;
  provider: string;
  model: string;
  temperature: number;
  maxTokens: number | null;
  requestProtocol: ModelRouteRequestProtocol;
  structuredResponseFormat: ModelRouteStructuredResponseFormat;
  reasoningEffort: ReasoningEffort | null;
  available: boolean;
  missingConfigReasons: EffectiveModelRouteMissingReason[];
}

export const MODEL_ROUTE_REQUEST_PROTOCOLS = [
  "auto",
  "openai_compatible",
  "openai_responses",
  "anthropic",
] as const;

export type ModelRouteRequestProtocol = typeof MODEL_ROUTE_REQUEST_PROTOCOLS[number];

export const MODEL_ROUTE_STRUCTURED_RESPONSE_FORMATS = [
  "auto",
  "json_schema",
  "json_object",
  "tool_calling",
  "prompt_json",
] as const;

export type ModelRouteStructuredResponseFormat = typeof MODEL_ROUTE_STRUCTURED_RESPONSE_FORMATS[number];

export type {
  ChapterRuntimePackage,
  ChapterRuntimeRequest,
  GenerationContextPackage,
} from "./chapterRuntime.js";
export type {
  StoryWorldSlice,
  StoryWorldSliceBuilderMode,
  StoryWorldSliceElement,
  StoryWorldSliceForce,
  StoryWorldSliceLocation,
  StoryWorldSliceMeta,
  StoryWorldSliceOptionItem,
  StoryWorldSliceOverrides,
  StoryWorldSliceRule,
  StoryWorldSliceView,
} from "./storyWorldSlice.js";
export type {
  WriteGuardCheckInput,
  WriteGuardDecision,
  WriteGuardItemOutcome,
  WriteGuardReasonCode,
  WriteGuardSource,
  WriteGuardSummary,
  WriteGuardTargetType,
} from "./writeGuard.js";
export type {
  NovelSnapshotActiveExecutionCheck,
  NovelSnapshotActiveExecutionItem,
  NovelSnapshotChapterImpact,
  NovelSnapshotCoverage,
  NovelSnapshotManualLockedItem,
  NovelSnapshotMeta,
  NovelSnapshotOutlineBindingImpact,
  NovelSnapshotPostRestoreFollowUpItem,
  NovelSnapshotPostRestoreTaskKind,
  NovelSnapshotPreservedItemKey,
  NovelSnapshotRestoreChapterField,
  NovelSnapshotRestoreConfirmationManifest,
  NovelSnapshotRestoreCopyOptions,
  NovelSnapshotRestoreCopyResult,
  NovelSnapshotRestoreManifestChapterTarget,
  NovelSnapshotRestoreOptions,
  NovelSnapshotRestorePreview,
  NovelSnapshotRestoreResult,
  NovelSnapshotRetryFollowUpsResult,
  NovelSnapshotSource,
  NovelSnapshotVoiceSampleImpact,
  NovelSnapshotVolumePlanImpact,
  NovelSnapshotWorldSliceImpact,
  SnapshotRestoreChecklistCategory,
  SnapshotRestoreChecklistItem,
  SnapshotRestoreChecklistItemKey,
} from "./novelSnapshot.js";
