import type { NovelBookProgress } from "@ai-novel/shared/types/director/bookProgress";
import { Prisma } from "@prisma/client";
import { prisma } from "../../../../db/prisma";
import { readNovelBookProgress } from "./NovelBookProgressQuery";

/** Preserve the provider's existing LIKE case rules, including when searching for a literal wildcard. */
export async function catalogSearch(search: string | undefined): Promise<Prisma.NovelWhereInput> {
  if (!search) return {};
  if (!/[%_\\]/.test(search)) {
    return { OR: [{ title: { contains: search } }, { description: { contains: search } }] };
  }
  const pattern = `%${search.replace(/[!%_]/g, "!$&")}%`;
  const matches = await prisma.$queryRaw<Array<{id: string}>>(Prisma.sql`
    SELECT "id" FROM "Novel"
    WHERE "title" LIKE ${pattern} ESCAPE '!' OR "description" LIKE ${pattern} ESCAPE '!'`);
  return { id: { in: matches.map(row => row.id) } };
}

export function savedProseRatio(book: {
  narrativeForm: string;
  targetWordCount: number | null;
  shortStoryPlan: { targetWordCount: number } | null;
}, saved: NovelBookProgress) {
  const short = book.narrativeForm === "short_story";
  if (short && saved.shortStoryCompleted) return 1;
  const target = short ? book.shortStoryPlan?.targetWordCount ?? book.targetWordCount : saved.targetChapters;
  const written = short ? saved.writtenWords ?? 0 : saved.writtenChapters;
  return target && target > 0 ? Math.min(short ? 0.99 : 1, written / target) : 0;
}

export async function rankBySavedProse(where: Prisma.NovelWhereInput, page: number, limit: number) {
  const candidates = await prisma.novel.findMany({
    where,
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    select: {
      id: true, narrativeForm: true, estimatedChapterCount: true, targetWordCount: true,
      shortStoryPlan: { select: { targetWordCount: true } },
    },
  });
  const scores = new Map<string, number>();
  // Bound the short-story segment data in memory. Never hydrate off-page workflows.
  for (let start = 0; start < candidates.length; start += 48) {
    const batch = candidates.slice(start, start + 48);
    const progress = await readNovelBookProgress(batch, { skipDirector: true });
    for (const book of batch) {
      const saved = progress.get(book.id)!;
      scores.set(book.id, savedProseRatio(book, saved));
    }
  }
  // Stable sort keeps the deterministic date/id tie break across page boundaries.
  candidates.sort((a, b) => scores.get(b.id)! - scores.get(a.id)!);
  const ids = candidates.slice((page - 1) * limit, page * limit).map(book => book.id);
  return { ids, total: candidates.length };
}
