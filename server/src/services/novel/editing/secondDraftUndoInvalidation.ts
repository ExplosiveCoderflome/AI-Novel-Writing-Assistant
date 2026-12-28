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
 * Reconciles derived-artifact invalidation per `(sourceChapterId, artifactType)` strictly
 * from server-verified undo outcomes:
 * - If a specific artifact kind (e.g., `chapter_summary`) was already recomputed against
 *   the undone edited prose (or any version other than the restored prose), re-marks THAT
 *   specific artifact kind as `stale` against the restored prose without losing other kinds' state.
 * - On a clean full restore (all batch entries undone, exact baseline match, no stacked
 *   active batches), clears ONLY forward-edit stale markers caused by this undone edit
 *   whose artifact kind was NOT recomputed against the undone version; pre-existing stale
 *   markers from other edits/reasons are strictly preserved.
 * - On partial undo or stacked earlier batches, preserves all existing stale markers and
 *   still re-marks any artifact kind that had been recomputed against the undone text.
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
    const rowsByArtifactType = new Map<string, typeof checkpoints>();
    for (const row of sourceRows) {
      const list = rowsByArtifactType.get(row.artifactType) ?? [];
      list.push(row);
      rowsByArtifactType.set(row.artifactType, list);
    }

    let hasAnyActiveStaleAfter = false;

    for (const [artifactType, rows] of rowsByArtifactType.entries()) {
      // Did this specific artifact kind get recomputed for any edited hash from this batch?
      const recomputedAgainstOther = rows.filter(
        (row) => row.status === "recomputed" && batchOwnedHashes.has(row.contentHash) && row.contentHash !== afterUndoHash,
      );
      const recomputedOnAnyEditedVersion = rows.some(
        (row) => row.status === "recomputed" && batchOwnedHashes.has(row.contentHash) && row.contentHash !== afterUndoHash,
      );

      if (recomputedAgainstOther.length > 0) {
        // Re-mark each recomputed target chapter for this specific artifactType as stale
        // because its persisted derived artifact reflects the undone prose, not the restored prose!
        const targetChapterMap = new Map<string, { chapterId: string; meta: ParsedCheckpointMeta | null }>();
        for (const row of recomputedAgainstOther) {
          targetChapterMap.set(row.chapterId, {
            chapterId: row.chapterId,
            meta: parseCheckpointMeta(row.metadataJson),
          });
        }
        const artifactKind = artifactType.slice(DERIVED_INVALIDATION_PREFIX.length);
        for (const target of targetChapterMap.values()) {
          const targetOrder = typeof target.meta?.chapterOrder === "number"
            ? target.meta.chapterOrder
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
                chapterId: target.chapterId,
                contentHash: afterUndoHash,
                artifactType,
                syncMode: "stale",
              },
            },
            create: {
              novelId: input.novelId,
              chapterId: target.chapterId,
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
        }
        hasAnyActiveStaleAfter = true;
        continue;
      }

      const staleRows = rows.filter((row) => row.status === "stale");
      if (outcome.fullyRestoredToBatchBaseline && !recomputedOnAnyEditedVersion) {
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
