import type {
  DirectorBookHistoryChapter,
  DirectorBookHistoryLayers,
  DirectorBookHistoryProjection,
  DirectorBookHistorySnapshot,
} from "@ai-novel/shared/types/director/bookHistory";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import { parseStoredNovelSnapshot } from "../../../services/novel/snapshot/novelSnapshotPayload";
import {
  deriveNovelSnapshotCoverage,
  hasNonEmptySnapshotProse,
} from "../../../services/novel/snapshot/snapshotCoverage";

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
    snapshotData: string;
  }>;
  historyLayers?: DirectorBookHistoryLayers;
}

function normalizeTriggerType(raw: string): DirectorBookHistorySnapshot["triggerType"] {
  if (raw === "auto_milestone" || raw === "before_pipeline") return raw;
  return "manual";
}

export function buildDirectorBookHistory(input: BookHistorySourceInput): DirectorBookHistoryProjection {
  const currentById = new Map(input.currentChapters.map((chapter) => [chapter.id, chapter]));
  const currentWrittenIds = new Set(
    input.currentChapters.filter((chapter) => Boolean(chapter.content?.trim())).map((chapter) => chapter.id),
  );

  const snapshots: DirectorBookHistorySnapshot[] = input.snapshots.map((row) => {
    const { payload: parsed } = parseStoredNovelSnapshot(row.snapshotData, row.triggerType, row.label);
    const coverage = deriveNovelSnapshotCoverage(parsed);
    const rawChapters = Array.isArray(parsed.chapters) ? parsed.chapters : [];
    const chapters: DirectorBookHistoryChapter[] = [];
    const coveredWrittenIds = new Set<string>();

    for (const item of rawChapters) {
      if (!item || typeof item.id !== "string") continue;
      const current = currentById.get(item.id);
      const snapshotText = typeof item.content === "string" ? item.content : "";
      const hasWrittenProse = hasNonEmptySnapshotProse(item.content);
      const snapshotLength = Array.from(snapshotText.trim()).length;
      const order = typeof item.order === "number" && item.order > 0 ? item.order : current?.order ?? 1;
      const title = (typeof item.title === "string" && item.title.trim()) || current?.title || `第 ${order} 章`;
      if (hasWrittenProse) {
        coveredWrittenIds.add(item.id);
      }

      let diffStatus: DirectorBookHistoryChapter["diffStatus"] = "snapshot_only";
      let currentLength: number | null = null;
      if (current) {
        const currentText = current.content ?? "";
        currentLength = Array.from(currentText.trim()).length;
        diffStatus = currentText === snapshotText ? "same" : "changed";
      }

      chapters.push({
        chapterId: item.id,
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

/** Read-only book snapshot history for V2 comparison; never modifies chapters or run state. */
export async function readDirectorBookHistory(novelId: string): Promise<DirectorBookHistoryProjection> {
  const novel = await prisma.novel.findUnique({
    where: { id: novelId },
    select: { id: true },
  });
  if (!novel) {
    throw new AppError("小说不存在。", 404);
  }

  const [currentChapters, snapshots, snapshotCount, volumePlanVersionCount, directorRunCount] = await Promise.all([
    prisma.chapter.findMany({
      where: { novelId },
      orderBy: { order: "asc" },
      select: { id: true, order: true, title: true, content: true },
    }),
    prisma.novelSnapshot.findMany({
      where: { novelId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 30,
      select: { id: true, novelId: true, label: true, triggerType: true, createdAt: true, snapshotData: true },
    }),
    prisma.novelSnapshot.count({ where: { novelId } }),
    prisma.volumePlanVersion.count({ where: { novelId } }),
    prisma.directorNextRun.count({ where: { novelId } }),
  ]);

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
