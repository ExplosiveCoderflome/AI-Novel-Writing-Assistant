import type { NovelBookProgress } from "./director/bookProgress.js";
import type { NovelAutoDirectorTaskSummary } from "./novel.js";

export type NovelWorkbenchBucket = "running" | "waiting" | "ready" | "issue";

export interface NovelListWorkbenchSummary {
  running: number;
  waiting: number;
  ready: number;
  issue: number;
}

export interface NovelWorkbenchStatusInput {
  narrativeForm?: "short_story" | "long_novel" | string | null;
  directorVersion?: "v1" | "v2" | string | null;
  workspaceSourceRoute?: string | null;
  bookProgress?: Pick<NovelBookProgress, "shortStoryCompleted" | "director"> | null;
  latestAutoDirectorTask?: Pick<NovelAutoDirectorTaskSummary, "status" | "pendingManualRecovery"> | null;
  latestCreationStudioTask?: Pick<NovelAutoDirectorTaskSummary, "status" | "pendingManualRecovery"> | null;
}

/**
 * Exhaustive, mutually-exclusive status bucket for the novel workbench header.
 * Covers short stories, Director V2 runs (including freshly created V2 books without runs),
 * V1 auto-director tasks, and manual projects so bucket totals always match the novel count.
 */
export function classifyNovelWorkbenchBucket(novel: NovelWorkbenchStatusInput): NovelWorkbenchBucket {
  if (novel.narrativeForm === "short_story") {
    if (novel.bookProgress?.shortStoryCompleted) {
      return "ready";
    }
    const task = novel.latestCreationStudioTask ?? null;
    if (task?.status === "queued" || task?.status === "running") {
      return "running";
    }
    if (task?.status === "waiting_approval") {
      return "waiting";
    }
    if (task?.status === "failed" || task?.status === "cancelled" || task?.pendingManualRecovery) {
      return "issue";
    }
    return "ready";
  }

  const director = novel.bookProgress?.director ?? null;
  const isDirectorV2 = novel.directorVersion === "v2"
    || director != null
    || (typeof novel.workspaceSourceRoute === "string" && novel.workspaceSourceRoute.startsWith("/lab/director/"));
  if (isDirectorV2) {
    if (director?.status === "queued" || director?.status === "running") {
      return "running";
    }
    if (director?.status === "waiting_gate") {
      return "waiting";
    }
    if (director?.status === "paused" || director?.status === "failed" || director?.status === "cancelled") {
      return "issue";
    }
    return "ready";
  }

  const task = novel.latestAutoDirectorTask ?? null;
  if (task?.status === "queued" || task?.status === "running") {
    return "running";
  }
  if (task?.status === "waiting_approval") {
    return "waiting";
  }
  if (task?.status === "failed" || task?.status === "cancelled" || task?.pendingManualRecovery) {
    return "issue";
  }
  return "ready";
}

export function aggregateNovelWorkbenchSummary(
  novels: readonly NovelWorkbenchStatusInput[],
): NovelListWorkbenchSummary {
  const summary: NovelListWorkbenchSummary = {
    running: 0,
    waiting: 0,
    ready: 0,
    issue: 0,
  };
  for (const novel of novels) {
    summary[classifyNovelWorkbenchBucket(novel)] += 1;
  }
  return summary;
}
