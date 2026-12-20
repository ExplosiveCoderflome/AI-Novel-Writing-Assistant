import { createHash } from "node:crypto";
import { ARTIFACT_CONSUMERS, hashProductionContent } from "../../../../modules/production/checkpointContracts";

export { hashProductionContent };

/**
 * Lightweight public contracts for chapter manual synchronization.
 * Read projections (such as `chapterChangeReport.ts` and `workspaceStatus.ts`) MUST import from
 * here instead of `./index` so read paths never pull in sync execution services or LLM pipelines.
 */
export const MANUAL_CHAPTER_SYNC_TYPE = "manual_chapter_sync:v1";
export const ARTIFACT_DELTA_EXTRACTION_TYPE = "artifact_delta_extraction:v1";
export const TIMELINE_FINALIZATION_ARTIFACT_TYPE = "timeline_finalization";
export const TIMELINE_MANUAL_SYNC_MODE = "manual_pending";
export const DIRECTOR_CHARACTER_CANDIDATES_PREFIX = "director_v2_character_candidates:";

const KERNEL_WRITES = ARTIFACT_CONSUMERS.map(step => `production_kernel@1:${step}`);
const CHAPTER_ARTIFACT_SYNC_EXACT_TYPES = new Set<string>([
  MANUAL_CHAPTER_SYNC_TYPE,
  "manual_chapter_sync@1",
  "artifact_sync_boundary:v1",
  "artifact_delta_recoverable:v1",
  ARTIFACT_DELTA_EXTRACTION_TYPE,
  "artifact_delta",
  "character_location",
  "character_location_projection:v1",
  "director_v2_character_appearances:v1",
  "payoff_ledger_full_reconcile",
  ...KERNEL_WRITES,
  "production_kernel@1:extraction",
  "production_kernel@1:payoff_full_reconcile",
  "production_kernel@1:payoff_full_commit",
]);

const EXTRACTION_TYPES = new Set([
  ARTIFACT_DELTA_EXTRACTION_TYPE,
  "production_kernel@1:extraction",
  "production_kernel@1:payoff_full_reconcile",
]);

export function isSuccessfulArtifactWrite(cp: ArtifactCheckpointStateInput): boolean {
  return cp.status === "succeeded" && !EXTRACTION_TYPES.has(cp.artifactType);
}

export const KERNEL_TIMELINE_TYPES = ["production_kernel@1:timeline_extraction", "production_kernel@1:timeline_boundary"];

// Only translate a verified raw-text receipt into the report's version space.
// Older receipts keep their original identity for stale-version detection.
export function projectSyncCheckpoints<T extends ArtifactCheckpointStateInput & { contentHash: string }>(
  rows: readonly T[], kernelHash: string, artifactHash: string, timelineHash: string,
) {
  const artifacts: T[] = [];
  const timeline: T[] = [];
  const writesByVersion = new Map<string, Set<string>>();
  for (const row of rows) {
    const kernel = row.artifactType.startsWith("production_kernel@1:");
    if (kernel && row.contentHash.length !== kernelHash.length) continue;
    if (row.artifactType === TIMELINE_FINALIZATION_ARTIFACT_TYPE) {
      timeline.push(row);
    } else if (KERNEL_TIMELINE_TYPES.includes(row.artifactType)) {
      const extracted = row.artifactType === "production_kernel@1:timeline_extraction" && row.status === "succeeded";
      timeline.push({ ...row, contentHash: row.contentHash === kernelHash ? timelineHash : row.contentHash,
        status: extracted ? "incomplete" : row.status });
    } else if (isChapterArtifactSyncCheckpointType(row.artifactType)) {
      const projected = kernel && row.contentHash === kernelHash ? { ...row, contentHash: artifactHash } : row;
      artifacts.push(projected);
      if (kernel && row.status === "succeeded") {
        const writes = writesByVersion.get(projected.contentHash) ?? new Set<string>();
        writes.add(row.artifactType);
        writesByVersion.set(projected.contentHash, writes);
      }
    }
  }
  // A crash between consumers leaves no running or failed receipt for the next step.
  for (const [index, row] of artifacts.entries()) {
    if (!row.artifactType.startsWith("production_kernel@1:") || !isSuccessfulArtifactWrite(row)) continue;
    const writes = writesByVersion.get(row.contentHash)!;
    if (!KERNEL_WRITES.every(type => writes.has(type))
      || (writes.has("production_kernel@1:payoff_full_reconcile") && !writes.has("production_kernel@1:payoff_full_commit"))) {
      artifacts[index] = { ...row, status: "incomplete" };
    }
  }
  return { artifacts, timeline };
}

const CHAPTER_ARTIFACT_SYNC_PREFIXES = [
  "artifact_delta_apply:v1:",
] as const;

/**
 * Distinguishes real chapter artifact synchronization checkpoints (whose `contentHash` tracks
 * prose artifact sync) from operational/planning/pipeline/budget/lease rows stored in the same
 * `ChapterArtifactSyncCheckpoint` table.
 */
export function isChapterArtifactSyncCheckpointType(artifactType: string): boolean {
  if (CHAPTER_ARTIFACT_SYNC_EXACT_TYPES.has(artifactType)) {
    return true;
  }
  return CHAPTER_ARTIFACT_SYNC_PREFIXES.some((prefix) => artifactType.startsWith(prefix));
}

export function isDirectorCharacterCandidateCheckpointType(artifactType: string): boolean {
  return artifactType.startsWith(DIRECTOR_CHARACTER_CANDIDATES_PREFIX);
}

export interface PendingBlockingCharacterReviewInfo {
  reviewId: string | null;
  pendingCount: number;
  pendingNames: string[];
}

export interface CharacterCandidateCheckpointInput {
  contentHash: string;
  artifactType: string;
  metadataJson?: string | null;
  updatedAt?: Date | null;
}

/**
 * Detects an unresolved blocking character candidate review for the chapter's current prose hash.
 * When `activeRunId` is known, only that run's candidate review checkpoint is considered so stale
 * checkpoints from earlier runs cannot mask the current sync state.
 */
export function findPendingBlockingCharacterReview(
  checkpoints: readonly CharacterCandidateCheckpointInput[],
  contentHash: string,
  activeRunId?: string | null,
): PendingBlockingCharacterReviewInfo | null {
  const expectedType = activeRunId ? `${DIRECTOR_CHARACTER_CANDIDATES_PREFIX}${activeRunId}` : null;
  const matching = checkpoints
    .filter((cp) => {
      if (cp.contentHash !== contentHash) return false;
      if (expectedType) return cp.artifactType === expectedType;
      return isDirectorCharacterCandidateCheckpointType(cp.artifactType);
    })
    .sort((left, right) => (right.updatedAt?.getTime() ?? 0) - (left.updatedAt?.getTime() ?? 0));

  for (const cp of matching) {
    if (!cp.metadataJson?.trim()) continue;
    try {
      const parsed = JSON.parse(cp.metadataJson) as {
        id?: unknown;
        blocking?: unknown;
        items?: Array<{ name?: unknown; status?: unknown }>;
      };
      if (parsed?.blocking !== true || !Array.isArray(parsed.items)) continue;
      const pendingItems = parsed.items.filter((item) => item?.status === "pending");
      if (pendingItems.length === 0) continue;
      const pendingNames = pendingItems
        .map((item) => (typeof item?.name === "string" ? item.name.trim() : ""))
        .filter(Boolean);
      return {
        reviewId: typeof parsed.id === "string" && parsed.id.trim() ? parsed.id.trim() : null,
        pendingCount: pendingItems.length,
        pendingNames,
      };
    } catch {
      continue;
    }
  }
  return null;
}

export interface ManualChapterSyncPayload {
  novelId: string;
  chapterId: string;
  contentHash: string;
  revision: string;
  resumedReviewId?: string;
  renameOperationId?: string;
}

export function manualSyncJobKey(chapterId: string, revision: string, resumedReviewId?: string): string {
  const base = `chapter.manualSync:${chapterId}:${revision}`;
  return resumedReviewId ? `${base}:review:${resumedReviewId}` : base;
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
  const syncCheckpoints = checkpoints.filter((cp) => isChapterArtifactSyncCheckpointType(cp.artifactType));
  const hasRunning = syncCheckpoints.some(
    (cp) => cp.status === "running" || cp.status === "ready" || cp.status === "pending",
  );
  const manualSucceeded = syncCheckpoints.find(
    (cp) => cp.artifactType === MANUAL_CHAPTER_SYNC_TYPE && cp.status === "succeeded",
  ) ?? null;
  const manualSucceededMs = manualSucceeded?.updatedAt ? manualSucceeded.updatedAt.getTime() : null;

  const unresolvedFailed = syncCheckpoints.filter((cp) => {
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
    hasSucceeded: syncCheckpoints.some(isSuccessfulArtifactWrite),
    manualSucceededAt: manualSucceeded?.updatedAt ?? null,
    latestUnresolvedFailed: unresolvedFailed[0] ?? null,
  };
}
