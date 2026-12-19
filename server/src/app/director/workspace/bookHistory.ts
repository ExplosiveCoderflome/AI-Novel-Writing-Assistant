import type {
  DirectorBookHistoryChapter,
  DirectorBookHistoryLayers,
  DirectorBookHistoryProjection,
  DirectorBookHistorySnapshot,
} from "@ai-novel/shared/types/director/bookHistory";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import {
  buildSnapshotChapterManifestFromData,
  countSnapshotChapterWords,
  ensureSnapshotChapterManifests,
  hashSnapshotChapterContent,
  type StoredSnapshotChapterManifest,
} from "../../../services/novel/snapshot/novelSnapshotChapterManifest";

export interface BookHistorySourceInput {
  novelId: string;
  currentChapters: Array<{
    id: string;
    order: number;
    title: string;
    content: string | null;
  }>;
  snapshots: Array<{
    id: string;
    novelId: string;
    label: string | null;
    triggerType: string;
    createdAt: Date;
    snapshotData?: string;
    manifest?: StoredSnapshotChapterManifest;
  }>;
  historyLayers?: DirectorBookHistoryLayers;
}

function normalizeTriggerType(raw: string): DirectorBookHistorySnapshot["triggerType"] {
  if (raw === "auto_milestone" || raw === "before_pipeline") return raw;
  return "manual";
}

export function buildDirectorBookHistory(input: BookHistorySourceInput): DirectorBookHistoryProjection {
  const currentById = new Map(
    input.currentChapters.map((chapter) => {
      const content = chapter.content ?? "";
      const wordCount = countSnapshotChapterWords(content);
      return [
        chapter.id,
        {
          order: chapter.order,
          title: chapter.title,
          wordCount,
          rawContentHash: hashSnapshotChapterContent(content),
          hasWrittenProse: wordCount > 0,
        },
      ];
    }),
  );
  const currentWrittenIds = new Set(
    Array.from(currentById.entries())
      .filter(([, meta]) => meta.hasWrittenProse)
      .map(([id]) => id),
  );

  const snapshots: DirectorBookHistorySnapshot[] = input.snapshots.map((row) => {
    const manifest = row.manifest
      ?? buildSnapshotChapterManifestFromData(row.snapshotData ?? "", row.triggerType, row.label);
    const coverage = manifest.coverage;
    const chapters: DirectorBookHistoryChapter[] = [];
    const coveredWrittenIds = new Set<string>();

    for (const item of manifest.chapters) {
      const current = currentById.get(item.chapterId);
      const snapshotLength = item.wordCount;
      const order = typeof item.order === "number" && item.order > 0 ? item.order : current?.order ?? 1;
      const title = (item.title && item.title.trim()) || current?.title || `第 ${order} 章`;
      if (item.hasWrittenProse) {
        coveredWrittenIds.add(item.chapterId);
      }

      let diffStatus: DirectorBookHistoryChapter["diffStatus"] = "snapshot_only";
      let currentLength: number | null = null;
      if (current) {
        currentLength = current.wordCount;
        diffStatus = current.rawContentHash === item.rawContentHash ? "same" : "changed";
      }

      chapters.push({
        chapterId: item.chapterId,
        chapterOrder: order,
        title,
        snapshotLength,
        currentLength,
        diffStatus,
      });
    }

    chapters.sort((left, right) => left.chapterOrder - right.chapterOrder);
    const writtenOrders = chapters
      .filter((item) => item.snapshotLength > 0)
      .map((item) => item.chapterOrder);
    const coveredChapterRange = writtenOrders.length > 0
      ? { from: writtenOrders[0], to: writtenOrders[writtenOrders.length - 1] }
      : null;

    let missingCurrentChapterCount = 0;
    for (const chapterId of currentWrittenIds) {
      if (!coveredWrittenIds.has(chapterId)) {
        missingCurrentChapterCount += 1;
      }
    }

    return {
      id: row.id,
      novelId: row.novelId,
      label: row.label,
      triggerType: normalizeTriggerType(row.triggerType),
      createdAt: row.createdAt.toISOString(),
      scopeNote: coverage.scopeNote,
      scopeSummary: coverage.scopeSummary,
      hasOutlineData: coverage.hasOutline || coverage.hasStructuredOutline,
      chapterEntryCount: coverage.chapterEntryCount,
      coveredChapterCount: coverage.writtenChapterCount,
      writtenChapterCount: coverage.writtenChapterCount,
      emptyChapterCount: coverage.emptyChapterCount,
      hasVolumePlan: coverage.hasVolumePlan,
      hasOutlineBinding: coverage.hasOutlineBinding,
      hasWorldSliceChecksum: coverage.hasWorldSliceChecksum,
      restorableItems: coverage.restorableItems,
      referenceOnlyItems: coverage.referenceOnlyItems,
      notIncludedItems: coverage.notIncludedItems,
      coveredChapterRange,
      changedChapterCount: chapters.filter((item) => item.diffStatus === "changed").length,
      missingCurrentChapterCount,
      chapters,
    };
  });

  return {
    novelId: input.novelId,
    currentChapterCount: input.currentChapters.length,
    historyLayers: input.historyLayers,
    snapshots,
  };
}

/**
 * Read-only book snapshot history for V2 comparison; never modifies chapters or run state.
 * Loads lightweight per-snapshot chapter manifests (with one-time lazy backfill for legacy snapshots)
 * so opening history on 1,000-chapter books avoids reading or parsing full-book `snapshotData` blobs.
 */
export async function readDirectorBookHistory(novelId: string): Promise<DirectorBookHistoryProjection> {
  const novel = await prisma.novel.findUnique({
    where: { id: novelId },
    select: { id: true },
  });
  if (!novel) {
    throw new AppError("小说不存在。", 404, { uiMessage: { key: "serviceErrors:bookNotFound" } });
  }

  const [currentChapters, snapshotRows, snapshotCount, volumePlanVersionCount, directorRunCount] = await Promise.all([
    prisma.chapter.findMany({
      where: { novelId },
      orderBy: { order: "asc" },
      select: { id: true, order: true, title: true, content: true },
    }),
    prisma.novelSnapshot.findMany({
      where: { novelId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 30,
      select: { id: true, novelId: true, label: true, triggerType: true, createdAt: true },
    }),
    prisma.novelSnapshot.count({ where: { novelId } }),
    prisma.volumePlanVersion.count({ where: { novelId } }),
    prisma.directorNextRun.count({ where: { novelId } }),
  ]);

  const manifests = await ensureSnapshotChapterManifests(novelId, snapshotRows);
  const snapshots = snapshotRows.flatMap((row) => {
    const manifest = manifests[row.id];
    return manifest ? [{ ...row, manifest }] : [];
  });

  return buildDirectorBookHistory({
    novelId,
    currentChapters,
    snapshots,
    historyLayers: {
      snapshotCount,
      volumePlanVersionCount,
      directorRunCount,
    },
  });
}
