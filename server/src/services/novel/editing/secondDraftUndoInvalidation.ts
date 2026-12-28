import type { Prisma } from "@prisma/client";
import {
  computeProseHash,
  DERIVED_INVALIDATION_PREFIX,
} from "../context";

export interface ChapterUndoInvalidationOutcome {
  chapterId: string;
  chapterOrder: number;
  beforeUndoContent: string;
  afterUndoContent: string;
  fullyRestoredToBatchBaseline: boolean;
  baselineContent: string;
  /** All normalized hashes produced by this batch on this chapter (for multi-step partial -> full undo). */
  batchAppliedHashes?: readonly string[];
}

export interface ChapterUndoInvalidationRefreshTarget {
  chapterId: string;
  chapterOrder: number;
  beforeUndoContent: string;
  afterUndoContent: string;
}

function extractActiveChapterIdsFromApplySnapshot(snapshotData: string): string[] {
  try {
    const parsed = JSON.parse(snapshotData) as {
      secondDraftUndoEntries?: Array<{ proposalId?: unknown; chapterId?: unknown }>;
      secondDraftUndoneProposalIds?: unknown[];
    };
    if (!Array.isArray(parsed?.secondDraftUndoEntries)) return [];
    const undone = new Set(
      Array.isArray(parsed.secondDraftUndoneProposalIds)
        ? parsed.secondDraftUndoneProposalIds.filter((id): id is string => typeof id === "string")
        : [],
    );
    const activeChapterIds: string[] = [];
    for (const entry of parsed.secondDraftUndoEntries) {
      if (
        typeof entry?.proposalId === "string"
        && typeof entry?.chapterId === "string"
        && !undone.has(entry.proposalId)
      ) {
        activeChapterIds.push(entry.chapterId);
      }
    }
    return activeChapterIds;
  } catch {
    return [];
  }
}

interface ParsedCheckpointMeta {
  sourceChapterId?: string;
  sourceChapterOrder?: number;
  artifactKind?: string;
  chapterOrder?: number;
  [key: string]: unknown;
}

function parseCheckpointMeta(raw: string | null): ParsedCheckpointMeta | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as ParsedCheckpointMeta;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Reconciles derived-artifact invalidation per `(sourceChapterId, targetChapterId, artifactType)`
 * strictly from server-verified undo outcomes:
 * - If a specific `(targetChapterId, artifactType)` (e.g., source Ch 1's `chapter_summary`)
 *   was already recomputed against the undone edited prose, re-marks ONLY THAT
 *   `(targetChapterId, artifactType)` as `stale` against the restored prose without blocking
 *   cleanup of other un-recomputed target chapters (e.g., downstream Ch 2) or other artifact kinds.
 * - On a clean full restore (all batch entries undone, exact baseline match, no stacked
 *   active batches), clears ONLY forward-edit stale markers caused by this undone edit
 *   whose `(targetChapterId, artifactType)` was NOT recomputed against the undone version;
 *   pre-existing stale markers from other edits/reasons are strictly preserved.
 * - On partial undo or stacked earlier batches, preserves all existing stale markers and
 *   still re-marks any `(targetChapterId, artifactType)` that had been recomputed against the undone text.
 */
export async function reconcileSecondDraftUndoInvalidation(
  input: {
    novelId: string;
    currentSnapshotId: string;
    chapterUndoOutcomes: readonly ChapterUndoInvalidationOutcome[];
  },
  tx: Pick<Prisma.TransactionClient, "novelSnapshot" | "chapterArtifactSyncCheckpoint">,
): Promise<ChapterUndoInvalidationRefreshTarget[]> {
  if (input.chapterUndoOutcomes.length === 0) return [];

  const otherApplySnapshots = await tx.novelSnapshot.findMany({
    where: {
      novelId: input.novelId,
      triggerType: "second_draft_apply",
      id: { not: input.currentSnapshotId },
    },
    select: { snapshotData: true },
  });
  const chaptersWithOtherActiveBatches = new Set<string>();
  for (const other of otherApplySnapshots) {
    for (const chapterId of extractActiveChapterIdsFromApplySnapshot(other.snapshotData)) {
      chaptersWithOtherActiveBatches.add(chapterId);
    }
  }

  const checkpoints = await tx.chapterArtifactSyncCheckpoint.findMany({
    where: {
      novelId: input.novelId,
      syncMode: "stale",
      artifactType: { startsWith: DERIVED_INVALIDATION_PREFIX },
    },
    select: {
      id: true,
      chapterId: true,
      contentHash: true,
      artifactType: true,
      status: true,
      sourceType: true,
      metadataJson: true,
    },
  });

  const checkpointsBySource = new Map<string, typeof checkpoints>();
  for (const cp of checkpoints) {
    const meta = parseCheckpointMeta(cp.metadataJson);
    const sourceId = typeof meta?.sourceChapterId === "string" && meta.sourceChapterId.trim()
      ? meta.sourceChapterId.trim()
      : cp.chapterId;
    const list = checkpointsBySource.get(sourceId) ?? [];
    list.push(cp);
    checkpointsBySource.set(sourceId, list);
  }

  const checkpointIdsToClear: string[] = [];
  const chaptersNeedingRefresh: ChapterUndoInvalidationRefreshTarget[] = [];
  const now = new Date();

  for (const outcome of input.chapterUndoOutcomes) {
    const beforeUndoHash = computeProseHash(outcome.beforeUndoContent);
    const afterUndoHash = computeProseHash(outcome.afterUndoContent);
    const batchOwnedHashes = new Set<string>([
      beforeUndoHash,
      ...(outcome.batchAppliedHashes ?? []),
    ]);
    const hasOtherActiveBatch = chaptersWithOtherActiveBatches.has(outcome.chapterId);
    const isFullRestoreToBaseline = outcome.fullyRestoredToBatchBaseline
      && outcome.afterUndoContent === outcome.baselineContent
      && !hasOtherActiveBatch;

    const sourceRows = checkpointsBySource.get(outcome.chapterId) ?? [];
    const rowsByTargetAndArtifactType = new Map<string, {
      targetChapterId: string;
      artifactType: string;
      rows: typeof checkpoints;
    }>();
    for (const row of sourceRows) {
      const bucketKey = `${row.chapterId}\0${row.artifactType}`;
      let bucket = rowsByTargetAndArtifactType.get(bucketKey);
      if (!bucket) {
        bucket = {
          targetChapterId: row.chapterId,
          artifactType: row.artifactType,
          rows: [],
        };
        rowsByTargetAndArtifactType.set(bucketKey, bucket);
      }
      bucket.rows.push(row);
    }

    let hasAnyActiveStaleAfter = false;

    for (const { targetChapterId, artifactType, rows } of rowsByTargetAndArtifactType.values()) {
      // Did THIS specific (targetChapterId, artifactType) get recomputed for any edited hash from this batch?
      const recomputedAgainstOther = rows.filter(
        (row) => row.status === "recomputed" && batchOwnedHashes.has(row.contentHash) && row.contentHash !== afterUndoHash,
      );

      if (recomputedAgainstOther.length > 0) {
        // Re-mark ONLY this specific (targetChapterId, artifactType) as stale because its
        // persisted derived artifact reflects the undone prose, not the restored prose.
        // Other target chapters (e.g. downstream Ch 2) are evaluated in their own buckets.
        const targetMeta = parseCheckpointMeta(recomputedAgainstOther[0].metadataJson);
        const artifactKind = artifactType.slice(DERIVED_INVALIDATION_PREFIX.length);
        const targetOrder = typeof targetMeta?.chapterOrder === "number"
          ? targetMeta.chapterOrder
          : outcome.chapterOrder;
        const nextMeta = JSON.stringify({
          sourceChapterId: outcome.chapterId,
          sourceChapterOrder: outcome.chapterOrder,
          previousContentHash: beforeUndoHash,
          nextContentHash: afterUndoHash,
          changeKind: "undo",
          artifactKind,
          chapterOrder: targetOrder,
          reason: `第 ${outcome.chapterOrder} 章撤回修改后与已重算的派生资料（${artifactKind}）不一致，需重新更新`,
          reasonUiMessage: {
            key: "serviceErrors:derivedArtifactStaleNotice",
            params: { chapterOrder: targetOrder, artifactKind },
          },
        });
        await tx.chapterArtifactSyncCheckpoint.upsert({
          where: {
            novelId_chapterId_contentHash_artifactType_syncMode: {
              novelId: input.novelId,
              chapterId: targetChapterId,
              contentHash: afterUndoHash,
              artifactType,
              syncMode: "stale",
            },
          },
          create: {
            novelId: input.novelId,
            chapterId: targetChapterId,
            contentHash: afterUndoHash,
            artifactType,
            syncMode: "stale",
            status: "stale",
            sourceType: "change_impact_undo",
            sourceStage: `chapter_${outcome.chapterOrder}`,
            metadataJson: nextMeta,
          },
          update: {
            status: "stale",
            sourceType: "change_impact_undo",
            sourceStage: `chapter_${outcome.chapterOrder}`,
            metadataJson: nextMeta,
            updatedAt: now,
          },
        });
        if (outcome.fullyRestoredToBatchBaseline) {
          for (const row of rows) {
            if (
              row.status === "stale"
              && batchOwnedHashes.has(row.contentHash)
              && row.contentHash !== afterUndoHash
              && row.sourceType !== "change_impact_undo"
            ) {
              checkpointIdsToClear.push(row.id);
            }
          }
        }
        hasAnyActiveStaleAfter = true;
        continue;
      }

      const staleRows = rows.filter((row) => row.status === "stale");
      if (outcome.fullyRestoredToBatchBaseline) {
        // Clear ONLY forward-edit stale rows owned by THIS undone batch whose hash differs
        // from the restored prose. Earlier stacked batches (whose hash matches afterUndoHash)
        // and pre-existing unrelated stale rows are strictly preserved.
        for (const row of staleRows) {
          if (
            batchOwnedHashes.has(row.contentHash)
            && row.contentHash !== afterUndoHash
            && row.sourceType !== "change_impact_undo"
          ) {
            checkpointIdsToClear.push(row.id);
          } else {
            hasAnyActiveStaleAfter = true;
          }
        }
      } else if (staleRows.length > 0) {
        hasAnyActiveStaleAfter = true;
      }
    }

    if (!isFullRestoreToBaseline && !hasAnyActiveStaleAfter) {
      chaptersNeedingRefresh.push({
        chapterId: outcome.chapterId,
        chapterOrder: outcome.chapterOrder,
        beforeUndoContent: outcome.beforeUndoContent,
        afterUndoContent: outcome.afterUndoContent,
      });
    }
  }

  if (checkpointIdsToClear.length > 0) {
    await tx.chapterArtifactSyncCheckpoint.updateMany({
      where: { id: { in: checkpointIdsToClear } },
      data: {
        status: "recomputed",
        updatedAt: now,
      },
    });
  }

  return chaptersNeedingRefresh;
}
