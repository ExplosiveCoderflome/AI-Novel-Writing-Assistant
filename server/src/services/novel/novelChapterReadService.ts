import { Prisma } from "@prisma/client";
import type { NovelChapterCatalog, NovelChapterCatalogItem } from "@ai-novel/shared/types/novelChapterCatalog";
import { prisma } from "../../db/prisma";
import { buildSqlTrimmedLengthExpr } from "../../db/sqlWhitespace";
import { AppError } from "../../middleware/errorHandler";
import { resolveCatalogDirectorVersions } from "./catalog";

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

async function readChapterTrimmedLengths(novelId: string): Promise<Map<string, number>> {
  const trimmedLenExpr = buildSqlTrimmedLengthExpr(Prisma.raw('"content"'));
  const rows = await prisma.$queryRaw<Array<{ id: string; trimmedLen: bigint | number | null }>>(Prisma.sql`
    SELECT "id", ${trimmedLenExpr} AS "trimmedLen"
    FROM "Chapter"
    WHERE "novelId" = ${novelId}
  `);
  return new Map(rows.map((row) => [row.id, Math.max(0, Number(row.trimmedLen ?? 0))]));
}

async function readShortStorySegmentTrimmedLengths(novelId: string): Promise<Map<string, number>> {
  const trimmedLenExpr = buildSqlTrimmedLengthExpr(Prisma.raw('"content"'));
  const rows = await prisma.$queryRaw<Array<{ id: string; trimmedLen: bigint | number | null }>>(Prisma.sql`
    SELECT "id", ${trimmedLenExpr} AS "trimmedLen"
    FROM "ShortStorySegment"
    WHERE "novelId" = ${novelId}
  `);
  return new Map(rows.map((row) => [row.id, Math.max(0, Number(row.trimmedLen ?? 0))]));
}

/**
 * Returns lightweight novel metadata and active chapter catalog without transferring
 * any chapter prose (`content`) from the database. Preserves active manuscript scope
 * and display ordering when a manuscript project is active.
 */
export async function getNovelChapterCatalog(novelId: string): Promise<NovelChapterCatalog> {
  const novel = await prisma.novel.findUnique({
    where: { id: novelId },
    select: {
      id: true,
      title: true,
      directorVersion: true,
      narrativeForm: true,
      estimatedChapterCount: true,
      manuscriptProject: { select: { id: true } },
    },
  });
  if (!novel) {
    throw new AppError("小说不存在。", 404, { uiMessage: { key: "serviceErrors:bookNotFound" } });
  }

  let chapters: NovelChapterCatalogItem[];
  if (novel.manuscriptProject) {
    const [units, chapterRows, segmentRows, chapterLengths, segmentLengths] = await Promise.all([
      prisma.manuscriptUnit.findMany({
        where: { projectId: novel.manuscriptProject.id, status: "active" },
        orderBy: { displayOrder: "asc" },
        select: {
          displayOrder: true,
          originalTitle: true,
          chapterId: true,
          segmentId: true,
        },
      }),
      prisma.chapter.findMany({
        where: { novelId },
        select: { id: true, title: true, updatedAt: true },
      }),
      prisma.shortStorySegment.findMany({
        where: { novelId },
        select: { id: true, updatedAt: true },
      }),
      readChapterTrimmedLengths(novelId),
      readShortStorySegmentTrimmedLengths(novelId),
    ]);

    const chapterById = new Map(chapterRows.map((row) => [row.id, row]));
    const segmentById = new Map(segmentRows.map((row) => [row.id, row]));
    chapters = [];
    for (const [index, unit] of units.entries()) {
      const order = index + 1;
      const chapter = unit.chapterId ? chapterById.get(unit.chapterId) : undefined;
      if (chapter) {
        chapters.push({
          id: chapter.id,
          order,
          title: chapter.title,
          hasContent: (chapterLengths.get(chapter.id) ?? 0) > 0,
          updatedAt: toIsoString(chapter.updatedAt),
        });
        continue;
      }
      const segment = unit.segmentId ? segmentById.get(unit.segmentId) : undefined;
      if (segment) {
        chapters.push({
          id: segment.id,
          order,
          title: unit.originalTitle,
          hasContent: (segmentLengths.get(segment.id) ?? 0) > 0,
          updatedAt: toIsoString(segment.updatedAt),
        });
      }
    }
  } else {
    const [chapterRows, chapterLengths] = await Promise.all([
      prisma.chapter.findMany({
        where: { novelId },
        orderBy: { order: "asc" },
        select: { id: true, order: true, title: true, updatedAt: true },
      }),
      readChapterTrimmedLengths(novelId),
    ]);
    chapters = chapterRows.map((chapter) => ({
      id: chapter.id,
      order: chapter.order,
      title: chapter.title,
      hasContent: (chapterLengths.get(chapter.id) ?? 0) > 0,
      updatedAt: toIsoString(chapter.updatedAt),
    }));
  }

  return {
    id: novel.id,
    title: novel.title,
    directorVersion: (await resolveCatalogDirectorVersions([novel])).get(novel.id) ?? null,
    canEditChapters: !novel.manuscriptProject,
    estimatedChapterCount: novel.estimatedChapterCount ?? null,
    writtenChapterCount: chapters.filter((item) => item.hasContent).length,
    chapters,
  };
}

/**
 * Reads a single chapter (with its content and save baseline `updatedAt`) while respecting
 * active manuscript scope and display order. Never queries or returns any other chapter's prose.
 */
export async function getNovelChapterById(novelId: string, chapterId: string) {
  const novel = await prisma.novel.findUnique({
    where: { id: novelId },
    select: {
      id: true,
      manuscriptProject: { select: { id: true } },
    },
  });
  if (!novel) {
    throw new AppError("小说不存在。", 404, { uiMessage: { key: "serviceErrors:bookNotFound" } });
  }

  if (novel.manuscriptProject) {
    const units = await prisma.manuscriptUnit.findMany({
      where: { projectId: novel.manuscriptProject.id, status: "active" },
      orderBy: { displayOrder: "asc" },
      select: {
        displayOrder: true,
        originalTitle: true,
        chapterId: true,
        segmentId: true,
      },
    });
    const matchIndex = units.findIndex((unit) => unit.chapterId === chapterId || unit.segmentId === chapterId);
    if (matchIndex < 0) {
      throw new AppError("章节不存在。", 404, { uiMessage: { key: "serviceErrors:chapterNotFound" } });
    }
    const unit = units[matchIndex]!;
    const order = matchIndex + 1;

    if (unit.chapterId === chapterId) {
      const chapter = await prisma.chapter.findFirst({
        where: { id: chapterId, novelId },
        include: { chapterSummary: true },
      });
      if (!chapter) {
        throw new AppError("章节不存在。", 404, { uiMessage: { key: "serviceErrors:chapterNotFound" } });
      }
      return { ...chapter, order };
    }

    const segment = await prisma.shortStorySegment.findFirst({
      where: { id: chapterId, novelId },
    });
    if (!segment) {
      throw new AppError("章节不存在。", 404, { uiMessage: { key: "serviceErrors:chapterNotFound" } });
    }
    return {
      id: segment.id,
      novelId,
      title: unit.originalTitle,
      order,
      content: segment.content,
      generationState: "drafted",
      updatedAt: segment.updatedAt,
      createdAt: segment.createdAt,
      expectation: null,
      chapterStatus: "drafted",
      targetWordCount: segment.targetWordCount,
      conflictLevel: null,
      revealLevel: null,
      mustAvoid: null,
      taskSheet: null,
      sceneCards: [],
      chapterSummary: null,
    };
  }

  const chapter = await prisma.chapter.findFirst({
    where: { id: chapterId, novelId },
    include: { chapterSummary: true },
  });
  if (!chapter) {
    throw new AppError("章节不存在。", 404, { uiMessage: { key: "serviceErrors:chapterNotFound" } });
  }
  return chapter;
}
