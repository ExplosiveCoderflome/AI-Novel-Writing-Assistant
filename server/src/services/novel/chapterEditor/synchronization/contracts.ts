import { createHash } from "node:crypto";

/**
 * Lightweight public contracts for chapter manual synchronization.
 * Read projections (such as `chapterChangeReport.ts` and `workspaceStatus.ts`) MUST import from
 * here instead of `./index` so read paths never pull in sync execution services or LLM pipelines.
 */
export const MANUAL_CHAPTER_SYNC_TYPE = "manual_chapter_sync:v1";
export const TIMELINE_FINALIZATION_ARTIFACT_TYPE = "timeline_finalization";
export const TIMELINE_MANUAL_SYNC_MODE = "manual_pending";

export interface ManualChapterSyncPayload {
  novelId: string;
  chapterId: string;
  contentHash: string;
  revision: string;
  renameOperationId?: string;
}

export function buildTimelineSyncContentHash(content: string): string {
  return createHash("sha1").update(content.trim()).digest("hex");
}

export interface ArtifactCheckpointStateInput {
  artifactType: string;
  status: string;
  updatedAt?: Date | null;
}

export interface EvaluatedArtifactCheckpoints {
  hasRunning: boolean;
  hasUnresolvedFailed: boolean;
  hasSucceeded: boolean;
  manualSucceededAt: Date | null;
  latestUnresolvedFailed: ArtifactCheckpointStateInput | null;
}

/**
 * Single source of truth for interpreting current-contentHash non-timeline artifact checkpoints.
 * - A completed `manual_chapter_sync:v1` checkpoint supersedes older failed sub-artifact rows
 *   (`updatedAt <= manualSucceededAt`) from prior attempts on the same contentHash.
 * - Any sub-artifact failure occurring STRICTLY AFTER `manualSucceededAt` (or when no manual sync
 *   has succeeded, or when `manual_chapter_sync:v1` itself failed) remains an unresolved failure.
 */
export function evaluateCurrentArtifactCheckpoints<T extends ArtifactCheckpointStateInput>(
  checkpoints: readonly T[],
): EvaluatedArtifactCheckpoints & { latestUnresolvedFailed: T | null } {
  const hasRunning = checkpoints.some(
    (cp) => cp.status === "running" || cp.status === "ready" || cp.status === "pending",
  );
  const manualSucceeded = checkpoints.find(
    (cp) => cp.artifactType === MANUAL_CHAPTER_SYNC_TYPE && cp.status === "succeeded",
  ) ?? null;
  const manualSucceededMs = manualSucceeded?.updatedAt ? manualSucceeded.updatedAt.getTime() : null;

  const unresolvedFailed = checkpoints.filter((cp) => {
    if (cp.status !== "failed") return false;
    if (cp.artifactType === MANUAL_CHAPTER_SYNC_TYPE) return true;
    if (!manualSucceeded) return true;
    if (manualSucceededMs === null || !cp.updatedAt) return false;
    return cp.updatedAt.getTime() > manualSucceededMs;
  });

  unresolvedFailed.sort(
    (left, right) => (right.updatedAt?.getTime() ?? 0) - (left.updatedAt?.getTime() ?? 0),
  );

  return {
    hasRunning,
    hasUnresolvedFailed: unresolvedFailed.length > 0,
    hasSucceeded: checkpoints.some((cp) => cp.status === "succeeded"),
    manualSucceededAt: manualSucceeded?.updatedAt ?? null,
    latestUnresolvedFailed: unresolvedFailed[0] ?? null,
  };
}
