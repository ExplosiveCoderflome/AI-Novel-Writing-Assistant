import type { WriteGuardSummary } from "./writeGuard.js";

export type NovelSnapshotSource =
  | "manual"
  | "auto_milestone"
  | "before_pipeline"
  | "before_restore"
  | "book_edit"
  | "volume_regenerate"
  | "title_polish";

export interface NovelSnapshotMeta {
  schemaVersion: 1 | 2;
  source: NovelSnapshotSource;
  scopeSummary?: string | null;
  changesSummary?: string | null;
  activeVolumeVersionId?: string | null;
  activeVolumeVersionNumber?: number | null;
  outlineProjectId?: string | null;
  outlineRevisionId?: string | null;
}

export interface NovelSnapshotRestoreOptions {
  preserveManualLocked?: boolean;
  restoreVolumePlan?: boolean;
  forceRestoreVolumePlan?: boolean;
  skipUnchanged?: boolean;
  selectedChapterIds?: string[];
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
}

export interface NovelSnapshotRestoreResult {
  novel: Record<string, unknown>;
  backupSnapshotId: string;
  restoredVolumePlan: boolean;
  writeGuardSummary: WriteGuardSummary;
}
