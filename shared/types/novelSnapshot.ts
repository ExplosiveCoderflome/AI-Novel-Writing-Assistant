import type { UiMessage } from "./api.js";
import type { WriteGuardSummary } from "./writeGuard.js";

export type NovelSnapshotSource =
  | "manual"
  | "auto_milestone"
  | "before_pipeline"
  | "before_restore"
  | "book_edit"
  | "volume_regenerate"
  | "title_polish";

export interface NovelSnapshotCoverage {
  chapterEntryCount: number;
  writtenChapterCount: number;
  emptyChapterCount: number;
  hasOutline: boolean;
  hasStructuredOutline: boolean;
  volumeCount: number;
  hasVolumePlan: boolean;
  hasOutlineBinding: boolean;
  hasWorldSliceChecksum: boolean;
  restorableItems: string[];
  referenceOnlyItems: string[];
  notIncludedItems: string[];
  scopeSummary: string;
  scopeNote: string;
}

export interface NovelSnapshotMeta {
  schemaVersion: 1 | 2;
  source: NovelSnapshotSource;
  scopeSummary?: string | null;
  changesSummary?: string | null;
  activeVolumeVersionId?: string | null;
  activeVolumeVersionNumber?: number | null;
  outlineProjectId?: string | null;
  outlineRevisionId?: string | null;
  coverage?: NovelSnapshotCoverage | null;
}

export type NovelSnapshotRestoreChapterField = "title" | "order" | "content";

export interface NovelSnapshotRestoreManifestChapterTarget {
  chapterId: string;
  expectedOrder: number;
  expectedTitleHash: string;
  expectedContentHash: string;
  expectedProvenance: "ai_generated" | "human_edited" | "human_locked";
  expectedUpdatedAt: string | null;
  plannedFields: NovelSnapshotRestoreChapterField[];
}

export interface NovelSnapshotRestoreConfirmationManifest {
  version: 1;
  previewId: string;
  manifestToken: string;
  novelId: string;
  snapshotId: string;
  options: {
    preserveManualLocked: boolean;
    restoreVolumePlan: boolean;
    forceRestoreVolumePlan: boolean;
    skipUnchanged: boolean;
    selectedChapterIds: string[] | null;
  };
  expectedOutlineHash: string;
  expectedStructuredOutlineHash: string;
  plannedOutlineApply: boolean;
  plannedStructuredOutlineApply: boolean;
  expectedActiveVolumeVersionId: string | null;
  expectedVolumeContentDigest: string | null;
  plannedVolumePlanApply: boolean;
  expectedChapterIds: string[];
  targets: NovelSnapshotRestoreManifestChapterTarget[];
}

export interface NovelSnapshotRestoreOptions {
  preserveManualLocked?: boolean;
  restoreVolumePlan?: boolean;
  forceRestoreVolumePlan?: boolean;
  skipUnchanged?: boolean;
  selectedChapterIds?: string[];
  confirmationManifest?: NovelSnapshotRestoreConfirmationManifest;
  requireConfirmationManifest?: boolean;
}

export type NovelSnapshotPostRestoreTaskKind =
  | "voice_reverification"
  | "chapter_artifact_sync";

export interface NovelSnapshotPostRestoreFollowUpItem {
  chapterId: string;
  chapterOrder: number;
  chapterTitle: string;
  task: NovelSnapshotPostRestoreTaskKind;
  status: "succeeded" | "queued" | "failed" | "skipped";
  contentHash: string;
  retryable: boolean;
  error?: string;
}

export interface NovelSnapshotChapterImpact {
  chapterId: string;
  chapterOrder: number;
  snapshotOrder?: number;
  title: string;
  snapshotTitle: string;
  changed: boolean;
  titleChanged: boolean;
  orderChanged?: boolean;
  contentChanged: boolean;
  currentLength: number;
  snapshotLength: number;
  authorProvenance: "ai_generated" | "human_edited" | "human_locked";
  manualLocked: boolean;
  humanEdited: boolean;
  defaultAction: "restore" | "skip_locked" | "unchanged";
}

export interface NovelSnapshotVolumePlanImpact {
  hasSnapshotVolumePlan: boolean;
  snapshotVersionId: string | null;
  snapshotVersionNumber: number | null;
  currentVersionId: string | null;
  currentVersionNumber: number | null;
  versionChanged: boolean;
  affectedVolumeCount: number;
  affectedChapterPlanCount: number;
  warning: string | null;
}

export interface NovelSnapshotOutlineBindingImpact {
  hasBinding: boolean;
  outlineProjectId: string | null;
  snapshotRevisionId: string | null;
  currentRevisionId: string | null;
  revisionChanged: boolean;
  preservedFieldCount: number;
  warning: string | null;
}

export interface NovelSnapshotWorldSliceImpact {
  sliceId: string;
  title: string;
  scope: string;
  needsRecheck: boolean;
  reason: string;
}

export interface NovelSnapshotVoiceSampleImpact {
  characterId: string;
  characterName: string;
  affectedChapterOrders: number[];
  sampleCount: number;
  reason: string;
}

export interface NovelSnapshotManualLockedItem {
  targetType: "chapter_prose" | "chapter_plan";
  targetId: string;
  label: string;
  reason: string;
}

export type SnapshotRestoreChecklistCategory =
  | "direct_restore"
  | "rebuildable"
  | "no_record";

export type SnapshotRestoreChecklistItemKey =
  | "chapter_directory"
  | "chapter_titles"
  | "chapter_prose"
  | "planning"
  | "characters_and_relations"
  | "world"
  | "events"
  | "resources"
  | "foreshadowing"
  | "preferences"
  | "confirmed_impacts"
  | "search_index"
  | "memory"
  | "voice_evidence"
  | "chapter_receipts"
  | "final_approval";

export interface SnapshotRestoreChecklistItem {
  key: SnapshotRestoreChecklistItemKey;
  category: SnapshotRestoreChecklistCategory;
  group: "content" | "derived";
  needsRebuild: boolean;
  affectedCount?: number;
  detail: string;
  legacyCaveat?: string | null;
  detailUiMessage?: UiMessage;
  legacyCaveatUiMessage?: UiMessage | null;
}

export type NovelSnapshotPreservedItemKey =
  | "billing_and_usage"
  | "run_history"
  | "characters_and_relations"
  | "world_settings"
  | "author_preferences"
  | "manual_locked_chapters";

export interface NovelSnapshotActiveExecutionItem {
  kind: "director_v2_run" | "director_v1_workflow" | "pipeline_job";
  id: string;
  status: string;
  label: string;
}

export interface NovelSnapshotActiveExecutionCheck {
  hasActiveExecution: boolean;
  blockingTasks: NovelSnapshotActiveExecutionItem[];
  pausedOrWaitingCount: number;
}

export interface NovelSnapshotRestoreCopyOptions {
  title?: string;
  restoreVolumePlan?: boolean;
}

export interface NovelSnapshotRestoreCopyResult {
  novelId: string;
  title: string;
  sourceNovelId: string;
  sourceSnapshotId: string;
  directorVersion: string | null;
  targetRoute: string;
  restoredChapterCount: number;
  restoredVolumePlan: boolean;
  isLegacySnapshot: boolean;
  inheritedBackgroundAuthorization: false;
  restoreChecklist: SnapshotRestoreChecklistItem[];
}

export interface NovelSnapshotRestorePreview {
  snapshot: {
    id: string;
    novelId: string;
    label: string | null;
    triggerType: string;
    createdAt: string;
    meta: NovelSnapshotMeta;
  };
  outlineChanged: boolean;
  structuredOutlineChanged: boolean;
  chapterImpacts: NovelSnapshotChapterImpact[];
  volumePlanImpact: NovelSnapshotVolumePlanImpact;
  outlineBindingImpact: NovelSnapshotOutlineBindingImpact;
  worldSliceImpacts: NovelSnapshotWorldSliceImpact[];
  characterVoiceSampleImpacts: NovelSnapshotVoiceSampleImpact[];
  manualLockedItems: NovelSnapshotManualLockedItem[];
  writeGuardSummary: WriteGuardSummary;
  coverage: NovelSnapshotCoverage;
  confirmationManifest: NovelSnapshotRestoreConfirmationManifest;
  isLegacySnapshot?: boolean;
  restoreChecklist?: SnapshotRestoreChecklistItem[];
  preservedItems?: NovelSnapshotPreservedItemKey[];
  activeExecutionCheck?: NovelSnapshotActiveExecutionCheck;
  willInvalidateFinalApproval?: boolean;
  willAdvanceDirectorEpoch?: boolean;
}

export interface NovelSnapshotRestoreResult {
  novel: Record<string, unknown>;
  backupSnapshotId: string;
  restoredVolumePlan: boolean;
  writeGuardSummary: WriteGuardSummary;
  postRestoreFollowUps: NovelSnapshotPostRestoreFollowUpItem[];
  hasPostRestoreFailures: boolean;
  backupVerified?: boolean;
  backupByteLength?: number;
  directorEpochAdvanced?: boolean;
  fencedExecutionCount?: number;
  inheritedBackgroundAuthorization?: false;
  finalApprovalInvalidated?: boolean;
  restoreChecklist?: SnapshotRestoreChecklistItem[];
}

export interface NovelSnapshotRetryFollowUpsResult {
  novelId: string;
  results: NovelSnapshotPostRestoreFollowUpItem[];
  remainingPendingCount: number;
}
