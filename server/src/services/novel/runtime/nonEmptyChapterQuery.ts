import type { Prisma } from "@prisma/client";
import { prisma } from "../../../db/prisma";
import {
  readActiveManuscriptChapters,
} from "../../../modules/novel/manuscript/application/ManuscriptIsolation";

type ActiveManuscriptChapterList = NonNullable<Awaited<ReturnType<typeof readActiveManuscriptChapters>>>;

export interface RecentNonEmptyChapterRow {
  id: string;
  order: number;
  title: string;
  content: string;
}

type ChapterQueryDb = Pick<Prisma.TransactionClient, "chapter"> & {
  manuscriptProject?: Prisma.TransactionClient["manuscriptProject"];
};

export function hasNonEmptyChapterContent(content: string | null | undefined): content is string {
  return typeof content === "string" && content.trim().length > 0;
}

/**
 * Selects the most recent N chapters (ordered descending by chapter order) that belong to the
 * active manuscript (excluding deactivated chapters) and have non-empty, non-whitespace prose.
 *
 * Scans past empty-string and whitespace-only placeholder chapters in bounded batches so trailing
 * placeholder chapters can never crowd out real written prose.
 */
export async function findRecentNonEmptyChapters(params: {
  novelId: string;
  limit: number;
  beforeOrder?: number;
  db?: ChapterQueryDb;
  activeManuscriptChapters?: ActiveManuscriptChapterList | null;
}): Promise<RecentNonEmptyChapterRow[]> {
  const { novelId, limit, beforeOrder } = params;
  if (limit <= 0) {
    return [];
  }
  const db: ChapterQueryDb = params.db ?? prisma;

  let activeChapters = params.activeManuscriptChapters;
  if (activeChapters === undefined && typeof db.manuscriptProject?.findUnique === "function") {
    activeChapters = await readActiveManuscriptChapters(db as never, novelId).catch(() => null);
  }

  if (activeChapters) {
    return activeChapters
      .filter((chapter) => (
        (beforeOrder == null || chapter.order < beforeOrder)
        && hasNonEmptyChapterContent(chapter.content)
      ))
      .sort((left, right) => right.order - left.order)
      .slice(0, limit)
      .map((chapter) => ({
        id: chapter.id,
        order: chapter.order,
        title: chapter.title,
        content: chapter.content as string,
      }));
  }

  if (typeof db.chapter?.findMany !== "function") {
    return [];
  }

  const batchSize = Math.max(limit * 5, 25);
  const collected: RecentNonEmptyChapterRow[] = [];
  let cursorOrder = beforeOrder;

  while (collected.length < limit) {
    const batch = await db.chapter.findMany({
      where: {
        novelId,
        ...(cursorOrder != null ? { order: { lt: cursorOrder } } : {}),
        AND: [{ content: { not: null } }, { content: { not: "" } }],
      },
      orderBy: { order: "desc" },
      take: batchSize,
      select: { id: true, order: true, title: true, content: true },
    });

    if (batch.length === 0) {
      break;
    }

    let minOrderInBatch: number | null = null;
    for (const row of batch) {
      if (minOrderInBatch === null || row.order < minOrderInBatch) {
        minOrderInBatch = row.order;
      }
      if (hasNonEmptyChapterContent(row.content)) {
        collected.push({
          id: row.id,
          order: row.order,
          title: row.title,
          content: row.content,
        });
        if (collected.length >= limit) {
          break;
        }
      }
    }

    if (batch.length < batchSize || minOrderInBatch === null || (cursorOrder != null && minOrderInBatch >= cursorOrder)) {
      break;
    }
    cursorOrder = minOrderInBatch;
  }

  return collected;
}
