import {
  LOADING_CACHE_PROGRESS,
  NOTES_PROGRESS_SHARE,
  SECTION_PROGRESS_SHARE,
} from "../shared/bookAnalysis.config";

export function getLoadingCacheProgress(): number {
  return LOADING_CACHE_PROGRESS;
}

export function getCacheHitProgress(): number {
  return NOTES_PROGRESS_SHARE;
}

const REDUCE_PROGRESS_START = 0.36;

export function getNotesStageProgress(completed: number, total: number, willReduce = false): number {
  const share = willReduce ? REDUCE_PROGRESS_START : NOTES_PROGRESS_SHARE;
  if (total <= 0) {
    return share;
  }
  return Number((share * (completed / total)).toFixed(4));
}

export function getReduceStageProgress(completed: number, total: number): number {
  if (total <= 0) {
    return NOTES_PROGRESS_SHARE;
  }
  const span = NOTES_PROGRESS_SHARE - REDUCE_PROGRESS_START;
  return Number((REDUCE_PROGRESS_START + span * (completed / total)).toFixed(4));
}

export function getSectionStageProgress(completed: number, total: number): number {
  if (total <= 0) {
    return 1;
  }
  return Number((NOTES_PROGRESS_SHARE + SECTION_PROGRESS_SHARE * (completed / total)).toFixed(4));
}

export function formatCacheLookupLabel(): string {
  return "查找 source notes 缓存";
}

export function formatCacheHitLabel(segmentCount: number): string {
  return `片段缓存命中 · 共 ${segmentCount} 段`;
}

export function formatSegmentProgressLabel(index: number, total: number, label: string): string {
  return `片段 ${index}/${total} · ${label}`;
}

export function formatReduceProgressLabel(index: number, total: number, label: string): string {
  return `阶段归并 ${index}/${total} · ${label}`;
}

export function formatSectionProgressLabel(index: number, total: number, label: string): string {
  return `section ${index}/${total} · ${label}`;
}
