import type { Prisma } from "@prisma/client";
import {
  clearDerivedArtifactInvalidationForSourceChapters,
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

/**
 * Reconciles derived-artifact invalidation strictly from server-verified undo outcomes:
 * - Clears stale markers ONLY when a chapter returned cleanly to its pre-batch baseline,
 *   no other un-undone second-draft batch still modifies it, and derived artifacts were not
 *   already recomputed against the undone edited text.
 * - Preserves existing stale markers on partial undo or stacked earlier batches.
 * - Flags chapters for `changeKind: "undo"` invalidation when artifacts had already been
 *   recomputed against the undone text (so summaries/memories/RAG refresh back to the restored text).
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
    select: { chapterId: true, contentHash: true, status: true, metadataJson: true },
  });
  const activeStaleSourceIds = new Set<string>();
  const recomputedSourceHashes = new Set<string>();
  for (const cp of checkpoints) {
    let sourceId = cp.chapterId;
    if (cp.metadataJson) {
      try {
        const meta = JSON.parse(cp.metadataJson) as { sourceChapterId?: unknown };
        if (typeof meta?.sourceChapterId === "string" && meta.sourceChapterId.trim()) {
          sourceId = meta.sourceChapterId.trim();
        }
      } catch {
        // Keep row chapterId fallback.
      }
    }
    if (cp.status === "stale") {
      activeStaleSourceIds.add(sourceId);
    } else if (cp.status === "recomputed") {
      recomputedSourceHashes.add(`${sourceId}:${cp.contentHash}`);
    }
  }

  const chapterIdsToClear: string[] = [];
  const chaptersNeedingRefresh: ChapterUndoInvalidationRefreshTarget[] = [];

  for (const outcome of input.chapterUndoOutcomes) {
    const beforeUndoHash = computeProseHash(outcome.beforeUndoContent);
    const wasRecomputedForUndone = recomputedSourceHashes.has(`${outcome.chapterId}:${beforeUndoHash}`);
    const hasOtherActiveBatch = chaptersWithOtherActiveBatches.has(outcome.chapterId);
    const isCleanFullRestore = outcome.fullyRestoredToBatchBaseline
      && outcome.afterUndoContent === outcome.baselineContent
      && !hasOtherActiveBatch
      && !wasRecomputedForUndone;

    if (isCleanFullRestore) {
      chapterIdsToClear.push(outcome.chapterId);
    } else if (!activeStaleSourceIds.has(outcome.chapterId)) {
      chaptersNeedingRefresh.push({
        chapterId: outcome.chapterId,
        chapterOrder: outcome.chapterOrder,
        beforeUndoContent: outcome.beforeUndoContent,
        afterUndoContent: outcome.afterUndoContent,
      });
    }
  }

  if (chapterIdsToClear.length > 0) {
    await clearDerivedArtifactInvalidationForSourceChapters({
      novelId: input.novelId,
      sourceChapterIds: chapterIdsToClear,
    }, tx);
  }

  return chaptersNeedingRefresh;
}
