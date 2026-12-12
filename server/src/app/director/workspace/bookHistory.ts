import type {
  DirectorBookHistoryChapter,
  DirectorBookHistoryProjection,
  DirectorBookHistorySnapshot,
} from "@ai-novel/shared/types/director/bookHistory";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";

interface ParsedSnapshotChapter {
  id?: string;
  order?: number;
  title?: string;
  content?: string | null;
}

interface ParsedSnapshotPayload {
  outline?: string | null;
  structuredOutline?: string | null;
  chapters?: ParsedSnapshotChapter[];
}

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
}

const SNAPSHOT_SCOPE_NOTE =
  "此快照仅覆盖大纲与已记录章节正文，不含角色状态、伏笔台账或导演运行进度；可查看对比或载入单章草稿。";

function parseSnapshotData(raw: string): ParsedSnapshotPayload {
  try {
    const parsed = JSON.parse(raw) as ParsedSnapshotPayload;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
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
    const parsed = parseSnapshotData(row.snapshotData);
    const rawChapters = Array.isArray(parsed.chapters) ? parsed.chapters : [];
    const chapters: DirectorBookHistoryChapter[] = [];
    const coveredIds = new Set<string>();

    for (const item of rawChapters) {
      if (!item || typeof item.id !== "string" || typeof item.content !== "string") continue;
      const current = currentById.get(item.id);
      const snapshotText = item.content;
      const snapshotLength = Array.from(snapshotText.trim()).length;
      const order = typeof item.order === "number" && item.order > 0 ? item.order : current?.order ?? 1;
      const title = (typeof item.title === "string" && item.title.trim()) || current?.title || `第 ${order} 章`;
      coveredIds.add(item.id);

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
    const orders = chapters.map((item) => item.chapterOrder);
    const coveredChapterRange = orders.length > 0
      ? { from: orders[0], to: orders[orders.length - 1] }
      : null;

    let missingCurrentChapterCount = 0;
    for (const chapterId of currentWrittenIds) {
      if (!coveredIds.has(chapterId)) {
        missingCurrentChapterCount += 1;
      }
    }

    return {
      id: row.id,
      novelId: row.novelId,
      label: row.label,
      triggerType: normalizeTriggerType(row.triggerType),
      createdAt: row.createdAt.toISOString(),
      scopeNote: SNAPSHOT_SCOPE_NOTE,
      hasOutlineData: Boolean(parsed.outline?.trim() || parsed.structuredOutline?.trim()),
      coveredChapterCount: chapters.length,
      coveredChapterRange,
      changedChapterCount: chapters.filter((item) => item.diffStatus === "changed").length,
      missingCurrentChapterCount,
      chapters,
    };
  });

  return {
    novelId: input.novelId,
    currentChapterCount: input.currentChapters.length,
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

  const [currentChapters, snapshots] = await Promise.all([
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
  ]);

  return buildDirectorBookHistory({
    novelId,
    currentChapters,
    snapshots,
  });
}
