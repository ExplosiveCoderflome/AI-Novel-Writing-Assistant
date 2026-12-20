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
  const patterns = [/「([^「」]{2,40})」/g, /『([^『』]{2,40})』/g, /“([^“”]{2,40})”/g, /"([^"]{2,40})"/g];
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
  return [...terms].sort((a, b) => b.length - a.length);
}

function normalizeForQuoteMatch(text: string): string {
  return text.replace(/[‘’“”"'「」『』]/g, "\"").replace(/\s+/g, " ").trim();
}

function selectTargetParagraphs<T extends { index: number; text: string }>(
  paragraphs: readonly T[],
  terms: readonly string[],
): T[] {
  if (terms.length === 0) {
    return paragraphs.slice(0, MAX_PARAGRAPHS_PER_CHAPTER);
  }
  const normalizedTerms = terms.map((term) => ({ raw: term, normalized: normalizeForQuoteMatch(term) }));
  const scored = paragraphs
    .map((paragraph) => {
      const normalizedPara = normalizeForQuoteMatch(paragraph.text);
      let bestTermLen = 0;
      let totalLen = 0;
      for (const term of normalizedTerms) {
        if (paragraph.text.includes(term.raw) || (term.normalized.length >= 2 && normalizedPara.includes(term.normalized))) {
          bestTermLen = Math.max(bestTermLen, term.raw.length);
          totalLen += term.raw.length;
        }
      }
      return { paragraph, bestTermLen, totalLen };
    })
    .filter((entry) => entry.totalLen > 0);
  if (scored.length === 0) {
    return paragraphs.slice(0, MAX_PARAGRAPHS_PER_CHAPTER);
  }
  const maxBestTermLen = scored.reduce((max, entry) => Math.max(max, entry.bestTermLen), 0);
  // When a specific longer quote (>= 8 chars) matches, keep only paragraphs hitting that specificity tier
  // so short recurring names or greetings in the same reason do not dilute the review queue.
  const filtered = maxBestTermLen >= 8
    ? scored.filter((entry) => entry.bestTermLen >= 8)
    : scored;
  return filtered
    .sort((a, b) => b.bestTermLen - a.bestTermLen || b.totalLen - a.totalLen || a.paragraph.index - b.paragraph.index)
    .slice(0, MAX_PARAGRAPHS_PER_CHAPTER)
    .map((entry) => entry.paragraph)
    .sort((a, b) => a.index - b.index);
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
    const selected = selectTargetParagraphs(paragraphs, terms);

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
