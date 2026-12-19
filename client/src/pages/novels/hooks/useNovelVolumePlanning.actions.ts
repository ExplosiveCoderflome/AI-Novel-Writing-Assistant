import { authorText, authorFeedback, type UiFeedback } from "../../../i18n/index.ts";
import type {
  VolumeBeatSheet,
  VolumeChapterListGenerationMode,
  VolumeGenerationScopeInput,
  VolumePlan,
  VolumePlanDocument,
} from "@ai-novel/shared/types/novel";
import { findBeatSheet } from "../volumePlan.utils";
import type { ChapterDetailMode } from "../chapterDetailPlanning.shared";

export interface ChapterListGenerationRequest {
  generationMode?: VolumeChapterListGenerationMode;
  targetBeatKey?: string;
}

export interface VolumeGenerationPayload {
  scope: VolumeGenerationScopeInput;
  generationMode?: VolumeChapterListGenerationMode;
  targetVolumeId?: string;
  targetBeatKey?: string;
  targetChapterId?: string;
  detailMode?: ChapterDetailMode;
  draftVolumesOverride?: VolumePlan[];
  suppressSuccessMessage?: boolean;
}

export function startStrategyGenerationAction(params: {
  ensureCharacterGuard: () => boolean;
  userPreferredVolumeCount: number | null;
  forceSystemRecommendedVolumeCount: boolean;
  volumeCountGuidance: {
    systemRecommendedVolumeCount: number;
    allowedVolumeCountRange: { min: number; max: number };
    decisionVolumeCountRange: { min: number; max: number };
    respectedExistingVolumeCount?: number | null;
  };
  hasUnsavedVolumeDraft: boolean;
  generate: (payload: VolumeGenerationPayload) => void;
}): void {
  if (!params.ensureCharacterGuard()) {
    return;
  }
  const confirmed = window.confirm([
    authorText("strategyIntro"),
    authorText("strategyLimit"),
    params.userPreferredVolumeCount != null
      ? authorText("strategyCustom", { total: params.userPreferredVolumeCount })
      : params.forceSystemRecommendedVolumeCount
        ? authorText("strategyAuto", { total: params.volumeCountGuidance.systemRecommendedVolumeCount })
        : params.volumeCountGuidance.respectedExistingVolumeCount != null
          ? authorText("strategyExisting", { total: params.volumeCountGuidance.respectedExistingVolumeCount, min: params.volumeCountGuidance.allowedVolumeCountRange.min, max: params.volumeCountGuidance.allowedVolumeCountRange.max })
          : authorText("strategySuggested", { total: params.volumeCountGuidance.systemRecommendedVolumeCount, min: params.volumeCountGuidance.decisionVolumeCountRange.min, max: params.volumeCountGuidance.decisionVolumeCountRange.max }),
    params.hasUnsavedVolumeDraft ? authorText("strategyDraft") : authorText("strategyWorkspace"),
  ].join("\n\n"));
  if (!confirmed) {
    return;
  }
  params.generate({ scope: "strategy" });
}

export function startStrategyCritiqueAction(params: {
  ensureCharacterGuard: () => boolean;
  generate: (payload: VolumeGenerationPayload) => void;
}): void {
  if (!params.ensureCharacterGuard()) {
    return;
  }
  params.generate({ scope: "strategy_critique" });
}

export function startSkeletonGenerationAction(params: {
  ensureCharacterGuard: () => boolean;
  hasUnsavedVolumeDraft: boolean;
  generate: (payload: VolumeGenerationPayload) => void;
}): void {
  if (!params.ensureCharacterGuard()) {
    return;
  }
  const confirmed = window.confirm([
    authorText("skeletonIntro"),
    authorText("skeletonWarning"),
    params.hasUnsavedVolumeDraft ? authorText("skeletonDraft") : authorText("skeletonWorkspace"),
  ].join("\n\n"));
  if (!confirmed) {
    return;
  }
  params.generate({ scope: "skeleton" });
}

export function startBeatSheetGenerationAction(params: {
  volumeId: string;
  normalizedVolumeDraft: VolumePlan[];
  strategyPlan: object | null;
  beatSheets: VolumeBeatSheet[];
  ensureCharacterGuard: () => boolean;
  setStructuredMessage: (value: UiFeedback) => void;
  generate: (payload: VolumeGenerationPayload) => void;
}): void {
  const targetVolume = params.normalizedVolumeDraft.find((volume) => volume.id === params.volumeId);
  if (!targetVolume) {
    params.setStructuredMessage(authorFeedback("needVolumeForBeats"));
    return;
  }
  if (!params.strategyPlan) {
    params.setStructuredMessage(authorFeedback("needStrategyForBeats"));
    return;
  }
  if (!params.ensureCharacterGuard()) {
    return;
  }
  const existingBeatSheet = findBeatSheet(params.beatSheets, params.volumeId);
  if (existingBeatSheet) {
    const confirmed = window.confirm([
      authorText("redoBeats", { name: targetVolume.title?.trim() || authorText("volumeNumber", { order: targetVolume.sortOrder }) }),
      authorText("replaceBeats"),
      authorText("checkBeats"),
    ].join("\n\n"));
    if (!confirmed) {
      return;
    }
  }
  params.generate({
    scope: "beat_sheet",
    targetVolumeId: params.volumeId,
  });
}

export function startChapterListGenerationAction(params: {
  volumeId: string;
  request?: ChapterListGenerationRequest;
  normalizedVolumeDraft: VolumePlan[];
  beatSheets: VolumeBeatSheet[];
  ensureCharacterGuard: () => boolean;
  setStructuredMessage: (value: UiFeedback) => void;
  generate: (payload: VolumeGenerationPayload) => void;
}): void {
  const targetVolume = params.normalizedVolumeDraft.find((volume) => volume.id === params.volumeId);
  if (!targetVolume) {
    params.setStructuredMessage(authorFeedback("needVolumeForList"));
    return;
  }
  if (!findBeatSheet(params.beatSheets, params.volumeId)) {
    params.setStructuredMessage(authorFeedback("needBeatSheet"));
    return;
  }
  if (!params.ensureCharacterGuard()) {
    return;
  }
  const generationMode = params.request?.generationMode ?? "full_volume";
  const targetBeatKey = params.request?.targetBeatKey?.trim();
  if (generationMode === "single_beat" && !targetBeatKey) {
    params.setStructuredMessage(authorFeedback("missingBeat"));
    return;
  }
  params.generate({
    scope: "chapter_list",
    generationMode,
    targetVolumeId: params.volumeId,
    targetBeatKey,
  });
}

export function buildChapterListSuccessMessage(params: {
  document: VolumePlanDocument;
  targetVolumeId?: string;
  generationMode?: VolumeChapterListGenerationMode;
  targetBeatKey?: string;
  autoSyncedToChapterExecution?: boolean;
}): UiFeedback {
  const updatedVolume = params.targetVolumeId
    ? params.document.volumes.find((volume) => volume.id === params.targetVolumeId)
    : undefined;
  const updatedChapterCount = updatedVolume?.chapters.length ?? 0;
  const result: UiFeedback[] = [];
  if (params.generationMode === "single_beat" && params.targetVolumeId && params.targetBeatKey) {
    const beat = findBeatSheet(params.document.beatSheets, params.targetVolumeId)?.beats
      .find((item) => item.key === params.targetBeatKey);
    const name = beat ? [beat.label, beat.title].filter(Boolean).join(" · ") : params.targetBeatKey;
    result.push(authorFeedback("beatSaved", { name }));
  } else {
    result.push(authorFeedback("listSaved"));
  }
  if (params.autoSyncedToChapterExecution) result.push(authorFeedback("workspaceSynced"));
  if (updatedChapterCount > 0) result.push(authorFeedback("listCount", { total: updatedChapterCount }));
  return result;
}
