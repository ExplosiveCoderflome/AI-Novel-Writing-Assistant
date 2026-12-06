import type { PrismaClient } from "@prisma/client";
import { chapterParagraphs } from "@ai-novel/shared/types/chapterEditor/document";
import type {
  BookEditProseReviewItem,
  BookEditWrittenChapterImpact,
} from "@ai-novel/shared/types/director/bookEditAgent";
import { prisma } from "../../../db/prisma";

interface WrittenChapterRow {
  id: string;
  order: number;
  title: string;
  content: string | null;
}

const MAX_PARAGRAPHS_PER_CHAPTER = 3;

function extractQuotedTerms(reason: string): string[] {
  const terms = new Set<string>();
  const patterns = [/「([^「」]{2,20})」/g, /『([^『』]{2,20})』/g, /“([^“”]{2,20})”/g, /"([^"]{2,20})"/g];
  for (const pattern of patterns) {
    let match: RegExpExecArray | null = pattern.exec(reason);
    while (match) {
      const value = match[1]?.trim();
      if (value && value.length >= 2) {
        terms.add(value);
      }
      match = pattern.exec(reason);
    }
  }
  return [...terms];
}

export function extractProseReviewItemsFromChapters(
  impacts: readonly BookEditWrittenChapterImpact[],
  chapters: readonly WrittenChapterRow[],
): BookEditProseReviewItem[] {
  const chapterById = new Map(chapters.map(ch => [ch.id, ch]));
  const items: BookEditProseReviewItem[] = [];
  const seenKeys = new Set<string>();

  for (const impact of impacts) {
    const chapter = chapterById.get(impact.chapterId);
    if (!chapter?.content?.trim()) continue;
    const paragraphs = chapterParagraphs(chapter.content).filter(p => p.text.trim().length > 0);
    if (paragraphs.length === 0) continue;

    const terms = extractQuotedTerms(impact.reason);
    const matched = terms.length > 0
      ? paragraphs.filter(p => terms.some(term => p.text.includes(term)))
      : [];
    const selected = (matched.length > 0 ? matched : paragraphs).slice(0, MAX_PARAGRAPHS_PER_CHAPTER);

    for (const para of selected) {
      const key = `book-edit:${chapter.id}:${para.index}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      items.push({
        key,
        chapterId: chapter.id,
        chapterOrder: chapter.order,
        chapterTitle: chapter.title || impact.chapterTitle,
        paragraph: para.index,
        before: para.text,
        reason: impact.reason,
      });
    }
  }

  return items;
}

export async function prepareWrittenChapterProseReview(
  novelId: string,
  impacts: readonly BookEditWrittenChapterImpact[],
  db: Pick<PrismaClient, "chapter"> = prisma,
): Promise<BookEditProseReviewItem[]> {
  if (impacts.length === 0) return [];
  const chapterIds = Array.from(new Set(impacts.map(item => item.chapterId)));
  const chapters = await db.chapter.findMany({
    where: { novelId, id: { in: chapterIds } },
    select: { id: true, order: true, title: true, content: true },
    orderBy: { order: "asc" },
  });
  return extractProseReviewItemsFromChapters(impacts, chapters);
}
