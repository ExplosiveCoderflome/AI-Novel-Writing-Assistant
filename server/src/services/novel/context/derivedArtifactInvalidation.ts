import type { Prisma } from "@prisma/client";
import type {
  StaleProjectionNotice,
  ThreeLayerChapterChangeImpactReport,
} from "@ai-novel/shared/types/novel/storyReadScope";
import { prisma } from "../../../db/prisma";

export const DERIVED_INVALIDATION_PREFIX = "derived_invalidation:";
const DERIVED_INVALIDATION_SYNC_MODE = "stale";

const KNOWN_ARTIFACT_KINDS = new Set<StaleProjectionNotice["kind"]>([
  "chapter_summary",
  "character_mind_snapshot",
  "character_timeline",
  "reader_memory",
  "rag_chunk",
]);

function artifactTypeForKind(kind: StaleProjectionNotice["kind"]): string {
  return `${DERIVED_INVALIDATION_PREFIX}${kind}`;
}

function parseKindFromArtifactType(artifactType: string): StaleProjectionNotice["kind"] | null {
  if (!artifactType.startsWith(DERIVED_INVALIDATION_PREFIX)) return null;
  const raw = artifactType.slice(DERIVED_INVALIDATION_PREFIX.length) as StaleProjectionNotice["kind"];
  return KNOWN_ARTIFACT_KINDS.has(raw) ? raw : null;
}

/**
 * Persists Layer 1 invalidation items into `ChapterArtifactSyncCheckpoint` so
 * summaries, mind snapshots, timelines, reader memories, and RAG chunks stay
 * visibly marked stale across restarts until recomputed.
 *
 * Unrelated chapters are NEVER touched. Chapters that no longer exist (e.g., deleted)
 * are skipped cleanly without throwing FK errors.
 */
export async function persistDerivedArtifactInvalidation(
  report: ThreeLayerChapterChangeImpactReport,
  db: Pick<Prisma.TransactionClient, "chapter" | "chapterArtifactSyncCheckpoint"> = prisma,
): Promise<{ persistedCount: number; skippedMissingChapterIds: string[] }> {
  if (
    typeof db.chapter?.findMany !== "function"
    || typeof db.chapterArtifactSyncCheckpoint?.upsert !== "function"
  ) {
    return { persistedCount: 0, skippedMissingChapterIds: [] };
  }

  const candidateChapterIds = Array.from(new Set(
    report.layer1Invalidation
      .map((item) => item.chapterId)
      .filter((id): id is string => typeof id === "string" && id.trim().length > 0),
  ));
  if (candidateChapterIds.length === 0) {
    return { persistedCount: 0, skippedMissingChapterIds: [] };
  }

  const existingChapters = await db.chapter.findMany({
    where: { novelId: report.novelId, id: { in: candidateChapterIds } },
    select: { id: true, order: true },
  });
  const existingIdSet = new Set(existingChapters.map((c) => c.id));
  const skippedMissingChapterIds = candidateChapterIds.filter((id) => !existingIdSet.has(id));

  let persistedCount = 0;
  for (const item of report.layer1Invalidation) {
    if (!item.chapterId || !existingIdSet.has(item.chapterId)) {
      continue;
    }
    const artifactType = artifactTypeForKind(item.artifactKind);
    const metadataJson = JSON.stringify({
      sourceChapterId: report.sourceChapterId,
      sourceChapterOrder: report.sourceChapterOrder,
      previousContentHash: report.previousContentHash,
      nextContentHash: report.nextContentHash,
      changeKind: report.changeKind,
      artifactKind: item.artifactKind,
      chapterOrder: item.chapterOrder,
      reason: item.reason,
      reasonUiMessage: item.reasonUiMessage ?? null,
    });

    await db.chapterArtifactSyncCheckpoint.upsert({
      where: {
        novelId_chapterId_contentHash_artifactType_syncMode: {
          novelId: report.novelId,
          chapterId: item.chapterId,
          contentHash: report.nextContentHash,
          artifactType,
          syncMode: DERIVED_INVALIDATION_SYNC_MODE,
        },
      },
      create: {
        novelId: report.novelId,
        chapterId: item.chapterId,
        contentHash: report.nextContentHash,
        artifactType,
        syncMode: DERIVED_INVALIDATION_SYNC_MODE,
        status: "stale",
        sourceType: `change_impact_${report.changeKind}`,
        sourceStage: `chapter_${report.sourceChapterOrder}`,
        metadataJson,
      },
      update: {
        status: "stale",
        sourceType: `change_impact_${report.changeKind}`,
        sourceStage: `chapter_${report.sourceChapterOrder}`,
        metadataJson,
        updatedAt: new Date(),
      },
    });
    persistedCount += 1;
  }

  return { persistedCount, skippedMissingChapterIds };
}

/**
 * Reads persisted stale derived-artifact checkpoints up to `maxChapterOrder`.
 */
export async function readPersistedDerivedInvalidations(
  novelId: string,
  maxChapterOrder: number,
  db: Pick<Prisma.TransactionClient, "chapterArtifactSyncCheckpoint"> = prisma,
): Promise<StaleProjectionNotice[]> {
  if (typeof db.chapterArtifactSyncCheckpoint?.findMany !== "function") {
    return [];
  }
  const rows = await db.chapterArtifactSyncCheckpoint.findMany({
    where: {
      novelId,
      syncMode: DERIVED_INVALIDATION_SYNC_MODE,
      status: "stale",
      artifactType: { startsWith: DERIVED_INVALIDATION_PREFIX },
      chapter: { order: { lte: maxChapterOrder } },
    },
    include: {
      chapter: { select: { order: true } },
    },
    orderBy: [{ updatedAt: "desc" }],
    take: 200,
  });

  const seen = new Set<string>();
  const notices: StaleProjectionNotice[] = [];
  for (const row of rows) {
    const kind = parseKindFromArtifactType(row.artifactType);
    if (!kind) continue;
    const chapterOrder = row.chapter?.order;
    const dedupKey = `${kind}:${row.chapterId}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    let reason = typeof chapterOrder === "number"
      ? `第 ${chapterOrder} 章派生资料（${kind}）已被标记过期，需按需重算`
      : `派生资料（${kind}）已被标记过期，需按需重算`;
    if (row.metadataJson) {
      try {
        const parsed = JSON.parse(row.metadataJson) as { reason?: unknown };
        if (typeof parsed.reason === "string" && parsed.reason.trim()) {
          reason = parsed.reason.trim();
        }
      } catch {
        // Keep default reason
      }
    }

    notices.push({
      kind,
      chapterOrder,
      chapterId: row.chapterId,
      reason,
      persisted: true,
      ...(typeof chapterOrder === "number"
        ? {
          reasonUiMessage: {
            key: "serviceErrors:derivedArtifactStaleNotice",
            params: { chapterOrder, artifactKind: kind },
          },
        }
        : {}),
    });
  }
  return notices;
}

/**
 * Marks previously stale derived-artifact checkpoints as recomputed.
 */
export async function clearDerivedArtifactInvalidation(
  input: {
    novelId: string;
    chapterIds: string[];
    artifactKinds?: Array<StaleProjectionNotice["kind"]>;
  },
  db: Pick<Prisma.TransactionClient, "chapterArtifactSyncCheckpoint"> = prisma,
): Promise<number> {
  if (
    input.chapterIds.length === 0
    || typeof db.chapterArtifactSyncCheckpoint?.updateMany !== "function"
  ) {
    return 0;
  }
  const artifactTypes = input.artifactKinds?.length
    ? input.artifactKinds.map(artifactTypeForKind)
    : undefined;
  const result = await db.chapterArtifactSyncCheckpoint.updateMany({
    where: {
      novelId: input.novelId,
      chapterId: { in: input.chapterIds },
      syncMode: DERIVED_INVALIDATION_SYNC_MODE,
      status: "stale",
      artifactType: artifactTypes
        ? { in: artifactTypes }
        : { startsWith: DERIVED_INVALIDATION_PREFIX },
    },
    data: {
      status: "recomputed",
      updatedAt: new Date(),
    },
  });
  return result.count;
}

/**
 * Clears stale derived-artifact markers caused by the given source chapters,
 * such as after a second-draft undo restores the original prose.
 */
export async function clearDerivedArtifactInvalidationForSourceChapters(
  input: {
    novelId: string;
    sourceChapterIds: string[];
  },
  db: Pick<Prisma.TransactionClient, "chapterArtifactSyncCheckpoint"> = prisma,
): Promise<number> {
  const sourceChapterIds = Array.from(new Set(
    input.sourceChapterIds.map((id) => id.trim()).filter((id) => id.length > 0),
  ));
  if (
    sourceChapterIds.length === 0
    || typeof db.chapterArtifactSyncCheckpoint?.findMany !== "function"
    || typeof db.chapterArtifactSyncCheckpoint?.updateMany !== "function"
  ) {
    return 0;
  }

  const rows = await db.chapterArtifactSyncCheckpoint.findMany({
    where: {
      novelId: input.novelId,
      syncMode: DERIVED_INVALIDATION_SYNC_MODE,
      status: "stale",
      artifactType: { startsWith: DERIVED_INVALIDATION_PREFIX },
    },
    select: { id: true, chapterId: true, metadataJson: true },
  });
  const sourceIdSet = new Set(sourceChapterIds);
  const matchingIds = rows.flatMap((row) => {
    if (sourceIdSet.has(row.chapterId)) {
      try {
        const parsed = row.metadataJson
          ? JSON.parse(row.metadataJson) as { sourceChapterId?: unknown }
          : null;
        if (typeof parsed?.sourceChapterId === "string" && !sourceIdSet.has(parsed.sourceChapterId)) {
          return [];
        }
      } catch {
        // Malformed metadata on the restored chapter itself is still cleared.
      }
      return [row.id];
    }
    if (!row.metadataJson) return [];
    try {
      const parsed = JSON.parse(row.metadataJson) as { sourceChapterId?: unknown };
      return typeof parsed.sourceChapterId === "string" && sourceIdSet.has(parsed.sourceChapterId)
        ? [row.id]
        : [];
    } catch {
      return [];
    }
  });
  if (matchingIds.length === 0) {
    return 0;
  }
  const result = await db.chapterArtifactSyncCheckpoint.updateMany({
    where: { id: { in: matchingIds } },
    data: {
      status: "recomputed",
      updatedAt: new Date(),
    },
  });
  return result.count;
}

/**
 * After a chapter or chapter-summary RAG upsert finishes, clear the matching
 * `rag_chunk` stale marker. Other owner types are ignored.
 */
export async function clearRagChunkInvalidationForOwner(
  ownerType: string,
  ownerId: string,
): Promise<void> {
  if (ownerType !== "chapter" && ownerType !== "chapter_summary") {
    return;
  }
  const chapter = await prisma.chapter.findUnique({
    where: { id: ownerId },
    select: { novelId: true },
  });
  if (!chapter) {
    return;
  }
  await clearDerivedArtifactInvalidation({
    novelId: chapter.novelId,
    chapterIds: [ownerId],
    artifactKinds: ["rag_chunk"],
  });
}
