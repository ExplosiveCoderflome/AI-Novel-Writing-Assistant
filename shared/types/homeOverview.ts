import type { NarrativeForm } from "./creationStudio";
import type { NovelBookProgress } from "./director/bookProgress";
import type { ImageAsset, ImageTaskStatus } from "./image";
import type {
  CreationExperience,
  NovelAutoDirectorTaskSummary,
  NovelStatus,
  NovelWritingMode,
} from "./novel";

/**
 * Distinct per-book attention states surfaced on Home (T04).
 *
 * - `waiting_confirmation`: stage/candidate approval required before advancing
 * - `manual_paused`: explicitly paused by the author; opening the page must never auto-resume
 * - `waiting_recovery`: interrupted at a recoverable boundary (replan, safety pause, retry budget, V1 pendingManualRecovery)
 * - `failed`: run or task ended in failure and needs author inspection
 */
export type NovelHomeAttentionCategory =
  | "waiting_confirmation"
  | "manual_paused"
  | "waiting_recovery"
  | "failed";

export interface HomeShelfSummary {
  totalNovels: number;
  runningCount: number;
  attentionCount: number;
  waitingConfirmationCount: number;
  manualPausedCount: number;
  waitingRecoveryCount: number;
  failedCount: number;
  readyToWriteCount: number;
  totalWrittenChapters: number;
  worldBoundCount: number;
  totalCharacters: number;
  averageResourceReadyScore: number | null;
}

export interface HomeOverviewNovelItem {
  id: string;
  title: string;
  description?: string | null;
  status: NovelStatus;
  writingMode?: NovelWritingMode;
  creationExperience?: CreationExperience;
  narrativeForm?: NarrativeForm;
  directorVersion?: "v1" | "v2";
  directorEpoch?: number;
  workspaceSourceRoute?: string | null;
  estimatedChapterCount?: number | null;
  resourceReadyScore?: number | null;
  worldId?: string | null;
  world?: {
    id: string;
    name: string;
    worldType?: string | null;
  } | null;
  primaryCover?: ImageAsset | null;
  coverGeneration?: {
    taskId: string;
    status: ImageTaskStatus;
  } | null;
  bookProgress?: NovelBookProgress;
  latestAutoDirectorTask?: NovelAutoDirectorTaskSummary | null;
  latestCreationStudioTask?: NovelAutoDirectorTaskSummary | null;
  _count: {
    chapters: number;
    characters: number;
    plotBeats?: number;
  };
  attentionCategory?: NovelHomeAttentionCategory | null;
  createdAt: string;
  updatedAt: string;
}

export interface HomeOverviewResponse {
  summary: HomeShelfSummary;
  primaryNovel: HomeOverviewNovelItem | null;
  attentionNovels: HomeOverviewNovelItem[];
  recentNovels: HomeOverviewNovelItem[];
  hasRunningWorkflow: boolean;
}

export function isHomeDirectorManualPause(
  director: NovelBookProgress["director"] | null | undefined,
): boolean {
  return director?.status === "paused" && director.pauseReason === "user_requested_pause";
}

export function classifyHomeNovelAttention(input: {
  narrativeForm?: string | null;
  directorVersion?: "v1" | "v2";
  workspaceSourceRoute?: string | null;
  bookProgress?: NovelBookProgress | null;
  latestAutoDirectorTask?: Pick<NovelAutoDirectorTaskSummary, "status" | "pendingManualRecovery"> | null;
  latestCreationStudioTask?: Pick<NovelAutoDirectorTaskSummary, "status" | "pendingManualRecovery"> | null;
}): NovelHomeAttentionCategory | null {
  const isV2 = input.narrativeForm !== "short_story"
    && (
      input.directorVersion === "v2"
      || Boolean(input.workspaceSourceRoute?.startsWith("/lab/director/"))
    );

  if (isV2) {
    const director = input.bookProgress?.director;
    if (!director) return null;
    if (director.status === "waiting_gate") return "waiting_confirmation";
    if (director.status === "failed") return "failed";
    if (director.status === "paused") {
      return isHomeDirectorManualPause(director) ? "manual_paused" : "waiting_recovery";
    }
    return null;
  }

  const task = input.narrativeForm === "short_story"
    ? input.latestCreationStudioTask ?? null
    : input.latestAutoDirectorTask ?? null;
  if (!task) return null;
  if (task.pendingManualRecovery) return "waiting_recovery";
  if (task.status === "waiting_approval") return "waiting_confirmation";
  if (task.status === "failed") return "failed";
  return null;
}
