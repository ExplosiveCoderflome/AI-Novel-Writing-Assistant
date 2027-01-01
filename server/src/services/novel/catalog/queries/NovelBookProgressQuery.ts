import { Prisma } from "@prisma/client";
import type { NovelBookProgress } from "@ai-novel/shared/types/director/bookProgress";
import { countShortStoryWords } from "@ai-novel/shared/types/writingLanguageDefaults";
import { prisma } from "../../../../db/prisma";
import { buildSqlHasNonWhitespaceExpr } from "../../../../db/sqlWhitespace";
import { readRunExecutionEpoch } from "../../../../modules/novel/director-routing";

type Book = {
  id: string;
  directorVersion?: string | null;
  directorEpoch?: number;
  narrativeForm?: string | null;
  estimatedChapterCount?: number | null;
};

type DirectorPauseMeta = {
  pauseKind: "manual_recovery" | "replan" | "safety" | null;
  pauseReason: string | null;
};

type BookDirector = NonNullable<NovelBookProgress["director"]> & { cursorStepId: string | null };

function parseDirectorPauseMeta(pauseJson: string | null | undefined): DirectorPauseMeta {
  if (!pauseJson?.trim()) {
    return { pauseKind: null, pauseReason: null };
  }
  try {
    const parsed = JSON.parse(pauseJson) as { kind?: unknown; reason?: unknown };
    const pauseKind = parsed?.kind === "manual_recovery" || parsed?.kind === "replan" || parsed?.kind === "safety"
      ? parsed.kind
      : null;
    const pauseReason = typeof parsed?.reason === "string" && parsed.reason.trim().length > 0
      ? parsed.reason.trim()
      : null;
    return { pauseKind, pauseReason };
  } catch {
    return { pauseKind: null, pauseReason: null };
  }
}

function chunkArray<T>(items: T[], size: number): T[][] {
  if (items.length <= size) return items.length > 0 ? [items] : [];
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

export async function readNovelBookDirector(book: Book): Promise<BookDirector | null> {
  if (book.narrativeForm === "short_story" || book.directorVersion === "v1") return null;
  const run = await prisma.directorNextRun.findFirst({
    where: { novelId: book.id },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: {
      id: true,
      contractJson: true,
      control: { select: { status: true, cursorStepId: true, pauseJson: true } },
    },
  });
  if (!run?.control || readRunExecutionEpoch(run.contractJson) !== (book.directorEpoch ?? 0)) {
    return null;
  }
  const pauseMeta = parseDirectorPauseMeta(run.control.pauseJson);
  return {
    runId: run.id,
    status: run.control.status as BookDirector["status"],
    cursorStepId: run.control.cursorStepId,
    ...(pauseMeta.pauseKind ? { pauseKind: pauseMeta.pauseKind } : {}),
    ...(pauseMeta.pauseReason ? { pauseReason: pauseMeta.pauseReason } : {}),
  };
}

export async function readBatchNovelBookDirectors(books: Book[]): Promise<Map<string, BookDirector>> {
  const candidates = books.filter((book) => book.narrativeForm !== "short_story" && book.directorVersion !== "v1");
  if (candidates.length === 0) return new Map();

  const epochByNovelId = new Map(candidates.map((book) => [book.id, book.directorEpoch ?? 0]));
  const result = new Map<string, BookDirector>();
  const seenLatestRunByNovelId = new Set<string>();

  for (const chunk of chunkArray(candidates.map((book) => book.id), 300)) {
    const runs = await prisma.directorNextRun.findMany({
      where: { novelId: { in: chunk } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        novelId: true,
        contractJson: true,
        control: { select: { status: true, cursorStepId: true, pauseJson: true } },
      },
    });
    for (const run of runs) {
      if (seenLatestRunByNovelId.has(run.novelId)) continue;
      seenLatestRunByNovelId.add(run.novelId);
      if (!run.control) continue;
      if (readRunExecutionEpoch(run.contractJson) !== (epochByNovelId.get(run.novelId) ?? 0)) continue;
      const pauseMeta = parseDirectorPauseMeta(run.control.pauseJson);
      result.set(run.novelId, {
        runId: run.id,
        status: run.control.status as BookDirector["status"],
        cursorStepId: run.control.cursorStepId,
        ...(pauseMeta.pauseKind ? { pauseKind: pauseMeta.pauseKind } : {}),
        ...(pauseMeta.pauseReason ? { pauseReason: pauseMeta.pauseReason } : {}),
      });
    }
  }

  return result;
}

export async function readBatchShortStoryProgress(
  shortStoryIds: string[],
): Promise<Map<string, { writtenWords: number; shortStoryCompleted: boolean }>> {
  const uniqueIds = Array.from(new Set(shortStoryIds.filter(Boolean)));
  if (uniqueIds.length === 0) return new Map();
  const result = new Map<string, { writtenWords: number; shortStoryCompleted: boolean }>();
  for (const chunk of chunkArray(uniqueIds, 300)) {
    const plans = await prisma.shortStoryPlan.findMany({
      where: { novelId: { in: chunk } },
      select: {
        novelId: true,
        status: true,
        novel: { select: { writingLanguage: true } },
        segments: { select: { content: true } },
      },
    });
    for (const plan of plans) {
      const writingLanguage = plan.novel?.writingLanguage;
      const writtenWords = plan.segments.reduce(
        (total, segment) => total + countShortStoryWords(segment.content ?? "", writingLanguage),
        0,
      );
      result.set(plan.novelId, {
        writtenWords,
        shortStoryCompleted: plan.status === "completed" && writtenWords > 0,
      });
    }
  }
  return result;
}

/** Indexed catalog reads only; never execute a workflow or infer completion from task success. */
export async function readNovelBookProgress(
  books: Book[],
  options?: { includeLatestWrittenChapter?: boolean; skipDirector?: boolean },
): Promise<Map<string, NovelBookProgress>> {
  if (!books.length) return new Map();
  const includeLatestWrittenChapter = Boolean(options?.includeLatestWrittenChapter);

  const written = new Map<string, number>();
  const latestOrderByNovelId = new Map<string, number>();
  const latestChapterIdByNovelId = new Map<string, string>();

  const hasProseSql = buildSqlHasNonWhitespaceExpr(Prisma.raw('"content"'));
  const bookIds = books.map((book) => book.id);
  for (const chunk of chunkArray(bookIds, 300)) {
    const counts = await prisma.$queryRaw<Array<{
      novelId: string;
      written: bigint | number;
      latestOrder: bigint | number | null;
    }>>(Prisma.sql`
      SELECT "novelId", COUNT(DISTINCT "order") AS "written", MAX("order") AS "latestOrder" FROM "Chapter"
      WHERE "novelId" IN (${Prisma.join(chunk)})
        AND ${hasProseSql}
        AND (NOT EXISTS (SELECT 1 FROM "ManuscriptProject" p WHERE p."novelId" = "Chapter"."novelId")
          OR EXISTS (SELECT 1 FROM "ManuscriptUnit" u JOIN "ManuscriptProject" p ON p."id" = u."projectId"
            WHERE p."novelId" = "Chapter"."novelId" AND u."chapterId" = "Chapter"."id" AND u."status" = 'active'))
      GROUP BY "novelId"`);

    const latestPairs: Array<{ novelId: string; order: number }> = [];
    for (const row of counts) {
      written.set(row.novelId, Number(row.written));
      if (includeLatestWrittenChapter && row.latestOrder != null) {
        const order = Number(row.latestOrder);
        latestOrderByNovelId.set(row.novelId, order);
        latestPairs.push({ novelId: row.novelId, order });
      }
    }

    if (includeLatestWrittenChapter) {
      for (const pairChunk of chunkArray(latestPairs, 80)) {
        const pairPredicates = pairChunk.map((pair) =>
          Prisma.sql`("novelId" = ${pair.novelId} AND "order" = ${pair.order})`,
        );
        const latestRows = await prisma.$queryRaw<Array<{ id: string; novelId: string }>>(Prisma.sql`
          SELECT "id", "novelId" FROM "Chapter"
          WHERE (${Prisma.join(pairPredicates, " OR ")})
            AND ${hasProseSql}
            AND (NOT EXISTS (SELECT 1 FROM "ManuscriptProject" p WHERE p."novelId" = "Chapter"."novelId")
              OR EXISTS (SELECT 1 FROM "ManuscriptUnit" u JOIN "ManuscriptProject" p ON p."id" = u."projectId"
                WHERE p."novelId" = "Chapter"."novelId" AND u."chapterId" = "Chapter"."id" AND u."status" = 'active'))
          ORDER BY "updatedAt" DESC, "id" DESC`);
        for (const row of latestRows) {
          if (!latestChapterIdByNovelId.has(row.novelId)) {
            latestChapterIdByNovelId.set(row.novelId, row.id);
          }
        }
      }
    }
  }

  const shortStoryIds = books.filter((book) => book.narrativeForm === "short_story").map((book) => book.id);
  const [shortStoryProgress, directorsByNovelId] = await Promise.all([
    readBatchShortStoryProgress(shortStoryIds),
    options?.skipDirector ? new Map<string, BookDirector>() : readBatchNovelBookDirectors(books),
  ]);

  return new Map(books.map((book) => {
    const director = directorsByNovelId.get(book.id) ?? null;
    const latestWrittenChapterId = latestChapterIdByNovelId.get(book.id) ?? null;
    const latestWrittenChapterOrder = latestOrderByNovelId.get(book.id) ?? null;
    return [book.id, {
      writtenChapters: written.get(book.id) ?? 0,
      ...(book.narrativeForm === "short_story"
        ? shortStoryProgress.get(book.id) ?? { writtenWords: 0, shortStoryCompleted: false }
        : {}),
      targetChapters: book.estimatedChapterCount && book.estimatedChapterCount > 0 ? book.estimatedChapterCount : null,
      ...(includeLatestWrittenChapter
        ? {
          latestWrittenChapterId,
          latestWrittenChapterOrder,
        }
        : {}),
      director: director
        ? {
          runId: director.runId,
          status: director.status,
          ...(director.pauseKind ? { pauseKind: director.pauseKind } : {}),
          ...(director.pauseReason ? { pauseReason: director.pauseReason } : {}),
        }
        : null,
    }] as const;
  }));
}
