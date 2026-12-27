import type {
  ComparativeIsolationAudit,
  ComparativeSourceOption,
  ComparativeSourceType,
} from "@ai-novel/shared/types/novel/bookLearning";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";

export interface ScopedReadableChapter {
  order: number;
  title: string;
  content: string;
  chapterId?: string;
}

const CHAPTER_HEADING_RE = /(?:^|\n)[ \t]*((?:第[零一二三四五六七八九十百千万0-9]+[章回]|chapter[ \t]+[0-9]+)[^\n]*)/gi;
const LEARNING_CHAPTER_COUNT_CACHE_PREFIX = "learning.source.chapter_count:";

async function resolveUncachedVersionChapterCounts(
  versions: ReadonlyArray<{ id: string; contentHash: string }>,
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (versions.length === 0) return counts;
  const unique = new Map<string, { id: string; contentHash: string }>();
  for (const v of versions) {
    if (v.id && v.contentHash) unique.set(v.id, v);
  }
  if (unique.size === 0) return counts;

  const keyByVersionId = new Map<string, string>();
  for (const [id, v] of unique.entries()) {
    keyByVersionId.set(id, `${LEARNING_CHAPTER_COUNT_CACHE_PREFIX}${id}:${v.contentHash}`);
  }

  const hasAppSetting = typeof prisma.appSetting?.findMany === "function"
    && typeof prisma.appSetting?.upsert === "function";
  if (hasAppSetting) {
    const cachedRows = await prisma.appSetting.findMany({
      where: { key: { in: Array.from(keyByVersionId.values()) } },
      select: { key: true, value: true },
    });
    const cachedByKey = new Map(cachedRows.map((row) => [row.key, row.value]));
    for (const [id, key] of keyByVersionId.entries()) {
      const raw = cachedByKey.get(key);
      if (raw !== undefined) {
        const parsed = Number(raw);
        if (Number.isInteger(parsed) && parsed >= 0) {
          counts.set(id, parsed);
        }
      }
    }
  }

  const missingIds = Array.from(unique.keys()).filter((id) => !counts.has(id));
  for (const versionId of missingIds) {
    const row = await prisma.knowledgeDocumentVersion.findUnique({
      where: { id: versionId },
      select: { content: true },
    });
    const computed = countDeterministicChapters(row?.content ?? "");
    counts.set(versionId, computed);
    if (hasAppSetting) {
      const key = keyByVersionId.get(versionId)!;
      await prisma.appSetting.upsert({
        where: { key },
        create: { key, value: String(computed) },
        update: { value: String(computed) },
      });
    }
  }
  return counts;
}

export function countDeterministicChapters(fullText: string): number {
  if (!fullText.trim()) return 0;
  return Array.from(fullText.matchAll(CHAPTER_HEADING_RE)).length;
}

/**
 * Deterministic heading split fallback when DocumentChapter cache has not been populated.
 * Strictly used only to slice the requested [fromOrder, toOrder] range so later chapters
 * never enter the model prompt.
 */
function sliceTextByDeterministicChapters(
  fullText: string,
  fromOrder: number,
  toOrder: number,
): ScopedReadableChapter[] {
  const matches = Array.from(fullText.matchAll(CHAPTER_HEADING_RE));
  if (matches.length === 0) {
    throw new AppError(
      "所选参考书稿未分章且缺少明确章节标题，为防止读取超出范围的后续章节，请先完成分章或选择已分章的书稿。",
      409,
      { uiMessage: { key: "serviceErrors:learningReferenceChaptersUnsplittable" } },
    );
  }
  const chapters: ScopedReadableChapter[] = [];
  for (let i = 0; i < matches.length; i += 1) {
    const order = i + 1;
    if (order > toOrder) break;
    if (order < fromOrder) continue;
    const match = matches[i];
    const start = match.index ?? 0;
    const end = i + 1 < matches.length ? (matches[i + 1].index ?? fullText.length) : fullText.length;
    const title = (match[1] ?? `第 ${order} 章`).trim();
    const content = fullText.slice(start, end).trim();
    if (content) {
      chapters.push({ order, title, content });
    }
  }
  return chapters;
}

export async function listAuthorizedReferenceSources(novelId: string): Promise<ComparativeSourceOption[]> {
  const [novels, analyses, documents] = await Promise.all([
    prisma.novel.findMany({
      where: { id: { not: novelId } },
      orderBy: { updatedAt: "desc" },
      take: 30,
      select: {
        id: true,
        title: true,
        description: true,
        _count: { select: { chapters: true } },
      },
    }),
    prisma.bookAnalysis.findMany({
      where: { status: { not: "archived" } },
      orderBy: { updatedAt: "desc" },
      take: 30,
      select: {
        id: true,
        title: true,
        documentVersionId: true,
        documentVersion: {
          select: {
            id: true,
            contentHash: true,
            _count: { select: { chapters: true } },
          },
        },
      },
    }),
    prisma.knowledgeDocument.findMany({
      where: { status: "enabled", activeVersionId: { not: null } },
      orderBy: { updatedAt: "desc" },
      take: 30,
      select: {
        id: true,
        title: true,
        kind: true,
        activeVersion: {
          select: {
            id: true,
            contentHash: true,
            _count: { select: { chapters: true } },
          },
        },
      },
    }),
  ]);

  const unsplitVersions: Array<{ id: string; contentHash: string }> = [];
  for (const item of documents) {
    if (item.activeVersion && item.activeVersion._count.chapters === 0) {
      unsplitVersions.push({ id: item.activeVersion.id, contentHash: item.activeVersion.contentHash });
    }
  }
  for (const item of analyses) {
    if (item.documentVersion && item.documentVersion._count.chapters === 0) {
      unsplitVersions.push({ id: item.documentVersion.id, contentHash: item.documentVersion.contentHash });
    }
  }
  const fallbackCounts = await resolveUncachedVersionChapterCounts(unsplitVersions);

  const options: ComparativeSourceOption[] = [];

  for (const item of documents) {
    const cachedCount = item.activeVersion?._count.chapters ?? 0;
    const chapterCount = cachedCount > 0
      ? cachedCount
      : (item.activeVersion ? (fallbackCounts.get(item.activeVersion.id) ?? 0) : 0);
    const baseLabel = item.kind === "analysis_published" ? "已发布拆书资料" : "知识库已启用参考文档";
    options.push({
      sourceType: "knowledge_document",
      sourceRefId: item.id,
      title: item.title,
      chapterCount,
      subtitle: chapterCount > 0
        ? `${baseLabel} · 已识别 ${chapterCount} 章（原文直读）`
        : `${baseLabel}（未识别章节标题，需先完成分章后才可按范围直读）`,
      subtitleUiMessage: chapterCount > 0
        ? {
          key: item.kind === "analysis_published"
            ? "directorNext:readerStudio.bookLearning.sourceSubtitlePublishedWithChapters"
            : "directorNext:readerStudio.bookLearning.sourceSubtitleKnowledgeWithChapters",
          params: { count: chapterCount },
        }
        : {
          key: item.kind === "analysis_published"
            ? "directorNext:readerStudio.bookLearning.sourceSubtitlePublishedUnsplit"
            : "directorNext:readerStudio.bookLearning.sourceSubtitleKnowledgeUnsplit",
        },
    });
  }
  for (const item of analyses) {
    const cachedCount = item.documentVersion?._count.chapters ?? 0;
    const chapterCount = cachedCount > 0
      ? cachedCount
      : (item.documentVersion ? (fallbackCounts.get(item.documentVersion.id) ?? 0) : 0);
    options.push({
      sourceType: "book_analysis",
      sourceRefId: item.id,
      title: item.title,
      chapterCount,
      subtitle: "已有拆书源稿",
      subtitleUiMessage: { key: "directorNext:readerStudio.bookLearning.sourceSubtitleAnalysis" },
    });
  }
  for (const item of novels) {
    if (item._count.chapters === 0) continue;
    options.push({
      sourceType: "novel",
      sourceRefId: item.id,
      title: item.title,
      chapterCount: item._count.chapters,
      subtitle: "工作台内其他作品",
      subtitleUiMessage: { key: "directorNext:readerStudio.bookLearning.sourceSubtitleNovel" },
    });
  }

  return options;
}

/**
 * Strictly loads ONLY chapters in [fromOrder, toOrder] from the reference source.
 * Later chapters (> toOrder) are NEVER queried from DB or passed to the model.
 */
export async function loadScopedReferenceChapters(input: {
  targetNovelId: string;
  sourceType: ComparativeSourceType;
  sourceRefId: string;
  fromChapterOrder: number;
  toChapterOrder: number;
}): Promise<{
  title: string;
  chapters: ScopedReadableChapter[];
  referenceEntityNames: string[];
}> {
  const fromIdx = Math.max(0, input.fromChapterOrder - 1);
  const toIdx = Math.max(fromIdx, input.toChapterOrder - 1);

  if (input.sourceType === "novel") {
    if (input.sourceRefId === input.targetNovelId) {
      throw new AppError("请选择不同于当前作品的参考书稿。", 400, { uiMessage: { key: "serviceErrors:learningReferenceCannotBeSelf" } });
    }
    const [novel, chapterRows, characterRows] = await Promise.all([
      prisma.novel.findUnique({ where: { id: input.sourceRefId }, select: { id: true, title: true } }),
      prisma.chapter.findMany({
        where: {
          novelId: input.sourceRefId,
          order: { gte: input.fromChapterOrder, lte: input.toChapterOrder },
        },
        orderBy: { order: "asc" },
        select: { id: true, order: true, title: true, content: true },
      }),
      prisma.character.findMany({
        where: { novelId: input.sourceRefId },
        take: 40,
        select: { name: true },
      }),
    ]);
    if (!novel) throw new AppError("找不到所选参考作品。", 404, { uiMessage: { key: "serviceErrors:learningReferenceBookNotFound" } });
    const chapters = chapterRows
      .filter((ch) => Boolean(ch.content?.trim()))
      .map((ch) => ({ order: ch.order, title: ch.title, content: ch.content ?? "", chapterId: ch.id }));
    return {
      title: novel.title,
      chapters,
      referenceEntityNames: [...new Set(characterRows.map((c) => c.name.trim()).filter((n) => n.length >= 2))],
    };
  }

  let versionId: string | null = null;
  let title = "";
  let referenceEntityNames: string[] = [];

  if (input.sourceType === "book_analysis") {
    const analysis = await prisma.bookAnalysis.findUnique({
      where: { id: input.sourceRefId },
      select: {
        id: true,
        title: true,
        documentVersionId: true,
        characters: {
          take: 40,
          select: { name: true },
        },
      },
    });
    if (!analysis) throw new AppError("找不到所选拆书记录。", 404, { uiMessage: { key: "serviceErrors:bookAnalysisNotFound" } });
    versionId = analysis.documentVersionId;
    title = analysis.title;
    referenceEntityNames = [...new Set(analysis.characters.map((c) => c.name.trim()).filter((n) => n.length >= 2))];
  } else {
    const doc = await prisma.knowledgeDocument.findUnique({
      where: { id: input.sourceRefId },
      select: { id: true, title: true, activeVersionId: true },
    });
    if (!doc || !doc.activeVersionId) throw new AppError("找不到可用的参考书稿版本。", 404, { uiMessage: { key: "serviceErrors:learningReferenceVersionNotFound" } });
    versionId = doc.activeVersionId;
    title = doc.title;
  }

  const [totalCachedChapters, cachedChapters, versionRow] = await Promise.all([
    prisma.documentChapter.count({
      where: { documentVersionId: versionId },
    }),
    prisma.documentChapter.findMany({
      where: {
        documentVersionId: versionId,
        chapterIndex: { gte: fromIdx, lte: toIdx },
      },
      orderBy: { chapterIndex: "asc" },
      select: { chapterIndex: true, title: true, startOffset: true, endOffset: true },
    }),
    prisma.knowledgeDocumentVersion.findUnique({
      where: { id: versionId },
      select: { content: true },
    }),
  ]);
  const fullContent = versionRow?.content ?? "";
  if (!fullContent.trim()) {
    throw new AppError("所选参考书稿正文为空。", 409, { uiMessage: { key: "serviceErrors:learningReferenceContentEmpty" } });
  }

  if (totalCachedChapters > 0) {
    const chapters = cachedChapters.map((ch) => ({
      order: ch.chapterIndex + 1,
      title: ch.title,
      content: fullContent.slice(ch.startOffset, ch.endOffset).trim(),
    })).filter((ch) => ch.content.length > 0);
    return { title, chapters, referenceEntityNames };
  }

  const sliced = sliceTextByDeterministicChapters(
    fullContent,
    input.fromChapterOrder,
    input.toChapterOrder,
  );
  return { title, chapters: sliced, referenceEntityNames };
}

/**
 * Strictly loads ONLY saved prose of [fromOrder, toOrder] from the author's target book.
 * Never loads outline, planning, future chapters, or secrets.
 */
export async function loadScopedTargetBookChapters(input: {
  novelId: string;
  fromChapterOrder: number;
  toChapterOrder: number;
}): Promise<{
  title: string;
  chapters: ScopedReadableChapter[];
  targetCharacterNames: string[];
}> {
  const [novel, rows, characters] = await Promise.all([
    prisma.novel.findUnique({ where: { id: input.novelId }, select: { id: true, title: true } }),
    prisma.chapter.findMany({
      where: {
        novelId: input.novelId,
        order: { gte: input.fromChapterOrder, lte: input.toChapterOrder },
      },
      orderBy: { order: "asc" },
      select: { id: true, order: true, title: true, content: true },
    }),
    prisma.character.findMany({
      where: { novelId: input.novelId },
      take: 40,
      select: { name: true },
    }),
  ]);
  if (!novel) throw new AppError("找不到当前作品。", 404, { uiMessage: { key: "serviceErrors:bookNotFound" } });
  const chapters = rows
    .filter((ch) => Boolean(ch.content?.trim()))
    .map((ch) => ({ order: ch.order, title: ch.title, content: ch.content ?? "", chapterId: ch.id }));
  return {
    title: novel.title,
    chapters,
    targetCharacterNames: [...new Set(characters.map((c) => c.name.trim()).filter((n) => n.length >= 2))],
  };
}

/**
 * Detects copied verbatim spans (>= 16 non-whitespace chars) or leaked reference-only
 * character names inside the AI's comparative suggestions.
 */
export function auditComparativeIsolation(input: {
  referenceSourceType: ComparativeSourceType;
  referenceSourceId: string;
  referenceChapters: ScopedReadableChapter[];
  targetChapters: ScopedReadableChapter[];
  referenceEntityNames: string[];
  targetCharacterNames: string[];
  requestedToChapterOrder: number;
  generatedAdviceText: string;
}): ComparativeIsolationAudit {
  const adviceNormalized = input.generatedAdviceText.replace(/\s+/g, "");
  const copiedSpanWarnings: string[] = [];
  const WINDOW = 16;

  if (adviceNormalized.length >= WINDOW) {
    const seen = new Set<string>();
    for (const refCh of input.referenceChapters) {
      const refClean = refCh.content.replace(/\s+/g, "");
      for (let i = 0; i <= refClean.length - WINDOW; i += 4) {
        const snippet = refClean.slice(i, i + WINDOW);
        if (snippet.length < WINDOW || seen.has(snippet)) continue;
        if (adviceNormalized.includes(snippet)) {
          seen.add(snippet);
          copiedSpanWarnings.push(`建议中检测到疑似照搬参考第 ${refCh.order} 章原文片段：“${snippet}”`);
          if (copiedSpanWarnings.length >= 5) break;
        }
      }
      if (copiedSpanWarnings.length >= 5) break;
    }
  }

  const targetNameSet = new Set(input.targetCharacterNames);
  const referenceEntityOverlapWarnings: string[] = [];
  for (const refName of input.referenceEntityNames) {
    if (refName.length < 2 || targetNameSet.has(refName)) continue;
    if (input.generatedAdviceText.includes(refName)) {
      referenceEntityOverlapWarnings.push(`建议中混入了参考书专属人名“${refName}”，请改写为本书原创设定`);
      if (referenceEntityOverlapWarnings.length >= 8) break;
    }
  }

  const referenceReadChapterOrders = input.referenceChapters.map((c) => c.order);
  const targetReadChapterOrders = input.targetChapters.map((c) => c.order);
  const allReadOrders = [...referenceReadChapterOrders, ...targetReadChapterOrders];
  const actualMaxChapterOrderRead = allReadOrders.length > 0 ? Math.max(...allReadOrders) : 0;
  const laterChaptersAccessed = actualMaxChapterOrderRead > input.requestedToChapterOrder;

  return {
    referenceSourceType: input.referenceSourceType,
    referenceSourceId: input.referenceSourceId,
    referenceReadChapterOrders,
    targetReadChapterOrders,
    maxChapterOrderRead: actualMaxChapterOrderRead,
    laterChaptersAccessed,
    copiedSpanWarnings,
    referenceEntityOverlapWarnings,
  };
}
