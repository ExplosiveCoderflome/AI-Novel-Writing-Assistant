import { Prisma, type PrismaClient } from "@prisma/client";
import {
  MAX_BATCH_STAGE_SUMMARY_SPAN,
  type BatchStageSummaryPreviousBoundary,
  type BatchStageSummaryRange,
  type BatchStageSummaryStoredPayload,
} from "@ai-novel/shared/types/director/batchStageSummary";
import { prisma } from "../../../../db/prisma";
import { buildSqlHasNonWhitespaceExpr } from "../../../../db/sqlWhitespace";
import { AppError } from "../../../../middleware/errorHandler";
import type {
  BatchStageSummaryPromptChapterInput,
  BatchStageSummaryPromptInput,
} from "../../../../prompting/prompts/novel/director/batchStageSummary.prompt";
import { directorVolumeChapterPlanFilter } from "../../planning";
import {
  buildBatchStageFingerprint,
  buildPreviousBoundaryFingerprint,
  extractPreviousChapterTailExcerpt,
  type ActiveBatchChapterSnapshot,
  type BatchStageFingerprintResult,
} from "./fingerprint";

export { MAX_BATCH_STAGE_SUMMARY_SPAN };
const FULL_PROSE_CHAPTER_THRESHOLD = 5;
const MAX_FULL_CHAPTER_CHARS = 6500;
const LONG_RANGE_HEAD_CHARS = 900;
const LONG_RANGE_MID_CHARS = 600;
const LONG_RANGE_TAIL_CHARS = 900;

export type BatchStageSummaryDb =
  | Pick<
      PrismaClient,
      | "$queryRaw"
      | "novel"
      | "chapter"
      | "manuscriptProject"
      | "manuscriptUnit"
      | "volumeChapterPlan"
      | "character"
      | "directorNextArtifact"
      | "directorNextRun"
    >
  | Pick<
      Prisma.TransactionClient,
      | "$queryRaw"
      | "novel"
      | "chapter"
      | "manuscriptProject"
      | "manuscriptUnit"
      | "volumeChapterPlan"
      | "character"
      | "directorNextArtifact"
      | "directorNextRun"
    >;

export interface WrittenActiveChapterMeta {
  id: string;
  order: number;
}

function hasWrittenProse(content: string | null | undefined): content is string {
  return typeof content === "string" && content.trim().length > 0;
}

function buildExcerpt(text: string, headChars: number, midChars: number, tailChars: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= headChars + midChars + tailChars + 80) {
    return trimmed;
  }
  const head = trimmed.slice(0, headChars).trimEnd();
  const midStart = Math.max(headChars, Math.floor((trimmed.length - midChars) / 2));
  const mid = trimmed.slice(midStart, midStart + midChars).trim();
  const tail = trimmed.slice(trimmed.length - tailChars).trimStart();
  return `${head}\n\n[...中段略...]\n\n${mid}\n\n[...后段略...]\n\n${tail}`;
}

async function loadActiveManuscriptChapterIds(
  novelId: string,
  db: BatchStageSummaryDb,
): Promise<Set<string> | null> {
  const manuscriptProject = await db.manuscriptProject.findFirst({
    where: { novelId },
    orderBy: { updatedAt: "desc" },
    select: { id: true },
  });
  if (!manuscriptProject) {
    return null;
  }
  const activeUnits = await db.manuscriptUnit.findMany({
    where: {
      projectId: manuscriptProject.id,
      status: "active",
    },
    select: {
      chapterId: true,
      segmentId: true,
    },
  });
  const activeIds = new Set<string>();
  for (const unit of activeUnits) {
    if (unit.chapterId) activeIds.add(unit.chapterId);
    if (unit.segmentId) activeIds.add(unit.segmentId);
  }
  return activeIds;
}

/**
 * Lightweight metadata-only query: NEVER transfers Chapter.content out of the database.
 * Uses dialect-compatible whitespace trimming so SQLite and PostgreSQL agree identically.
 */
export async function loadActiveWrittenChapterMeta(
  novelId: string,
  db: BatchStageSummaryDb = prisma,
): Promise<WrittenActiveChapterMeta[]> {
  const [activeIds, rows] = await Promise.all([
    loadActiveManuscriptChapterIds(novelId, db),
    db.$queryRaw<Array<{ id: string; order: number | bigint }>>(Prisma.sql`
      SELECT "id", "order"
      FROM "Chapter"
      WHERE "novelId" = ${novelId}
        AND ${buildSqlHasNonWhitespaceExpr(Prisma.sql`"content"`)}
      ORDER BY "order" ASC, "id" ASC
    `),
  ]);

  const result: WrittenActiveChapterMeta[] = [];
  for (const row of rows) {
    if (activeIds && !activeIds.has(row.id)) {
      continue;
    }
    result.push({
      id: row.id,
      order: Number(row.order),
    });
  }
  return result;
}

/**
 * Loads full prose & chapter plans ONLY for the explicitly requested chapter IDs.
 * Guarantees O(range) database reads even on 1,000+ chapter novels.
 */
export async function loadScopedActiveChaptersByIds(
  novelId: string,
  chapterIds: string[],
  db: BatchStageSummaryDb = prisma,
): Promise<ActiveBatchChapterSnapshot[]> {
  const uniqueIds = [...new Set(chapterIds.filter(Boolean))];
  if (uniqueIds.length === 0) {
    return [];
  }

  const chapters = await db.chapter.findMany({
    where: {
      novelId,
      id: { in: uniqueIds },
    },
    orderBy: [{ order: "asc" }, { id: "asc" }],
    select: {
      id: true,
      order: true,
      title: true,
      content: true,
      taskSheet: true,
      sceneCards: true,
      mustAvoid: true,
      hook: true,
      expectation: true,
    },
  });

  const writtenChapters = chapters.filter((chapter) => hasWrittenProse(chapter.content));
  if (writtenChapters.length === 0) {
    return [];
  }

  const writtenIds = writtenChapters.map((chapter) => chapter.id);
  const writtenOrders = [...new Set(writtenChapters.map((chapter) => chapter.order))];
  const volumeChapterPlans = await db.volumeChapterPlan.findMany({
    where: {
      volume: directorVolumeChapterPlanFilter(novelId),
      OR: [
        { chapterId: { in: writtenIds } },
        { chapterOrder: { in: writtenOrders } },
      ],
    },
    orderBy: [{ updatedAt: "desc" }],
    select: {
      chapterId: true,
      chapterOrder: true,
      summary: true,
      purpose: true,
      taskSheet: true,
      sceneCards: true,
      mustAvoid: true,
    },
  });

  const planByChapterId = new Map<string, (typeof volumeChapterPlans)[number]>();
  const planByOrder = new Map<number, (typeof volumeChapterPlans)[number]>();
  for (const plan of volumeChapterPlans) {
    if (plan.chapterId && !planByChapterId.has(plan.chapterId)) {
      planByChapterId.set(plan.chapterId, plan);
    }
    if (!planByOrder.has(plan.chapterOrder)) {
      planByOrder.set(plan.chapterOrder, plan);
    }
  }

  return writtenChapters.map((chapter) => {
    const matchedPlan = planByChapterId.get(chapter.id) ?? planByOrder.get(chapter.order);
    return {
      id: chapter.id,
      order: chapter.order,
      title: chapter.title?.trim() || `第 ${chapter.order} 章`,
      content: chapter.content as string,
      planSummary: matchedPlan?.summary?.trim() || null,
      purpose: matchedPlan?.purpose?.trim() || null,
      taskSheet: chapter.taskSheet?.trim() || matchedPlan?.taskSheet?.trim() || null,
      sceneCards: chapter.sceneCards?.trim() || matchedPlan?.sceneCards?.trim() || null,
      mustAvoid: chapter.mustAvoid?.trim() || matchedPlan?.mustAvoid?.trim() || null,
      hook: chapter.hook?.trim() || null,
      expectation: chapter.expectation?.trim() || null,
    };
  });
}

export interface ScopedRangeAndBoundaryChapters {
  chaptersInRange: ActiveBatchChapterSnapshot[];
  previousChapter: ActiveBatchChapterSnapshot | null;
  previousBoundary: BatchStageSummaryPreviousBoundary | null;
}

export function pickRangeAndPreviousMeta(
  writtenMeta: WrittenActiveChapterMeta[],
  range: BatchStageSummaryRange,
): {
  inRangeIds: string[];
  previousId: string | null;
} {
  const inRangeIds: string[] = [];
  let previousMeta: WrittenActiveChapterMeta | null = null;

  for (const item of writtenMeta) {
    if (item.order >= range.from && item.order <= range.to) {
      inRangeIds.push(item.id);
    } else if (item.order < range.from) {
      if (!previousMeta || item.order >= previousMeta.order) {
        previousMeta = item;
      }
    }
  }

  return {
    inRangeIds,
    previousId: previousMeta?.id ?? null,
  };
}

export async function loadScopedRangeAndBoundaryChapters(
  novelId: string,
  range: BatchStageSummaryRange,
  db: BatchStageSummaryDb = prisma,
  preloadedMeta?: WrittenActiveChapterMeta[],
): Promise<ScopedRangeAndBoundaryChapters> {
  const writtenMeta = preloadedMeta ?? await loadActiveWrittenChapterMeta(novelId, db);
  const { inRangeIds, previousId } = pickRangeAndPreviousMeta(writtenMeta, range);
  const targetIds = previousId ? [...inRangeIds, previousId] : inRangeIds;
  const loaded = await loadScopedActiveChaptersByIds(novelId, targetIds, db);
  const byId = new Map(loaded.map((chapter) => [chapter.id, chapter]));

  const chaptersInRange = inRangeIds
    .map((id) => byId.get(id))
    .filter((item): item is ActiveBatchChapterSnapshot => Boolean(item))
    .sort((left, right) => left.order - right.order || left.id.localeCompare(right.id));
  const previousChapter = previousId ? byId.get(previousId) ?? null : null;
  const previousBoundary = buildPreviousBoundaryFingerprint(previousChapter);

  return {
    chaptersInRange,
    previousChapter,
    previousBoundary,
  };
}

export async function loadFreshnessSnapshotsForRecords(
  novelId: string,
  records: Array<Pick<BatchStageSummaryStoredPayload, "range">>,
  writtenMeta: WrittenActiveChapterMeta[],
  db: BatchStageSummaryDb = prisma,
): Promise<Map<string, ActiveBatchChapterSnapshot>> {
  if (records.length === 0 || writtenMeta.length === 0) {
    return new Map();
  }
  const neededIds = new Set<string>();
  for (const record of records) {
    const { inRangeIds, previousId } = pickRangeAndPreviousMeta(writtenMeta, record.range);
    for (const id of inRangeIds) neededIds.add(id);
    if (previousId) neededIds.add(previousId);
  }
  if (neededIds.size === 0) {
    return new Map();
  }
  const loaded = await loadScopedActiveChaptersByIds(novelId, [...neededIds], db);
  return new Map(loaded.map((chapter) => [chapter.id, chapter]));
}

export interface LoadedBatchStageSummaryContext extends BatchStageFingerprintResult {
  novelTitle: string;
  range: BatchStageSummaryRange;
  coverageNote: string | null;
  coverageDetails: BatchStageSummaryStoredPayload["coverageDetails"];
  activeChaptersInRange: ActiveBatchChapterSnapshot[];
  previousChapterOrder: number | null;
  proseByOrder: Map<number, string>;
  validOrders: Set<number>;
  promptInput: BatchStageSummaryPromptInput;
}

export async function loadBatchStageSummaryContext(
  novelId: string,
  range: BatchStageSummaryRange,
  options?: { windowNotice?: string | null; originalSpan?: number },
  db: BatchStageSummaryDb = prisma,
): Promise<LoadedBatchStageSummaryContext> {
  if (range.to < range.from) {
    throw new AppError("结束章节不能早于起始章节。", 400, { uiMessage: { key: "serviceErrors:theLastChapterMustBeAtOrAfterTheFirst" } });
  }
  if (range.to - range.from + 1 > MAX_BATCH_STAGE_SUMMARY_SPAN) {
    throw new AppError(`单次阶段复盘最多覆盖 ${MAX_BATCH_STAGE_SUMMARY_SPAN} 章，请缩小范围后重试。`, 400, { uiMessage: { key: "serviceErrors:reviewUpToChaptersPerBatchChooseASmallerRange", params: { value: String(MAX_BATCH_STAGE_SUMMARY_SPAN) } } });
  }

  const [novel, characters, scoped] = await Promise.all([
    db.novel.findUnique({
      where: { id: novelId },
      select: {
        id: true,
        title: true,
        description: true,
        estimatedChapterCount: true,
      },
    }),
    db.character.findMany({
      where: { novelId },
      orderBy: { createdAt: "asc" },
      take: 30,
      select: { name: true },
    }),
    loadScopedRangeAndBoundaryChapters(novelId, range, db),
  ]);

  if (!novel) {
    throw new AppError("小说不存在。", 404, { uiMessage: { key: "serviceErrors:bookNotFound" } });
  }

  const activeChaptersInRange = scoped.chaptersInRange;
  if (activeChaptersInRange.length === 0) {
    throw new AppError("所选章节范围内暂无已写正文，无法生成阶段复盘。", 400, { uiMessage: { key: "serviceErrors:theSelectedChaptersContainNoTextForAStageReview" } });
  }

  const previousChapter = scoped.previousChapter;
  const isLongRange = activeChaptersInRange.length > FULL_PROSE_CHAPTER_THRESHOLD;
  let hasAnyExcerptedChapter = false;

  const promptChapters: BatchStageSummaryPromptChapterInput[] = activeChaptersInRange.map((chapter) => {
    const trimmed = chapter.content.trim();
    const wordCount = Array.from(trimmed).length;
    let prose = trimmed;
    let isExcerpted = false;

    if (isLongRange) {
      const nextProse = buildExcerpt(trimmed, LONG_RANGE_HEAD_CHARS, LONG_RANGE_MID_CHARS, LONG_RANGE_TAIL_CHARS);
      isExcerpted = nextProse !== trimmed;
      prose = nextProse;
    } else if (trimmed.length > MAX_FULL_CHAPTER_CHARS) {
      prose = buildExcerpt(trimmed, 2500, 1500, 2500);
      isExcerpted = prose !== trimmed;
    }

    if (isExcerpted) {
      hasAnyExcerptedChapter = true;
    }

    return {
      order: chapter.order,
      title: chapter.title,
      wordCount,
      isExcerpted,
      prose,
      planSummary: chapter.planSummary,
      purpose: chapter.purpose,
      taskSheet: chapter.taskSheet,
      sceneCards: chapter.sceneCards,
      mustAvoid: chapter.mustAvoid,
      hook: chapter.hook,
      expectation: chapter.expectation,
    };
  });

  const expectedSpan = range.to - range.from + 1;
  const skippedEmptyOrArchivedCount = expectedSpan - activeChaptersInRange.length;
  const coverageNotes: string[] = [];
  if (options?.windowNotice?.trim()) {
    coverageNotes.push(options.windowNotice.trim());
  }
  if (isLongRange) {
    coverageNotes.push(
      `本复盘覆盖第 ${range.from}-${range.to} 章共 ${activeChaptersInRange.length} 章已写正文；因单次超过 ${FULL_PROSE_CHAPTER_THRESHOLD} 章，每章已按开头、中段与结尾关键片段审阅。`,
    );
  } else if (hasAnyExcerptedChapter) {
    coverageNotes.push(
      `本复盘覆盖第 ${range.from}-${range.to} 章共 ${activeChaptersInRange.length} 章正文，其中超长章节已摘取首中尾片段。`,
    );
  }
  if (skippedEmptyOrArchivedCount > 0) {
    coverageNotes.push(
      `范围内另有 ${skippedEmptyOrArchivedCount} 章尚未写作或已停用，本次未纳入审阅。`,
    );
  }

  const fingerprintResult = buildBatchStageFingerprint(
    range,
    activeChaptersInRange,
    scoped.previousBoundary,
  );
  const proseByOrder = new Map(activeChaptersInRange.map((chapter) => [chapter.order, chapter.content]));
  const validOrders = new Set(activeChaptersInRange.map((chapter) => chapter.order));

  const promptInput: BatchStageSummaryPromptInput = {
    book: {
      title: novel.title,
      premise: novel.description?.trim() || null,
      targetChapterCount: novel.estimatedChapterCount ?? null,
      characterNames: characters.map((item) => item.name).filter(Boolean),
    },
    range,
    coverageNote: coverageNotes.length > 0 ? coverageNotes.join(" ") : null,
    previousChapterEnding: previousChapter
      ? {
          order: previousChapter.order,
          title: previousChapter.title,
          tailExcerpt: extractPreviousChapterTailExcerpt(previousChapter.content),
        }
      : null,
    chapters: promptChapters,
  };

  return {
    novelTitle: novel.title,
    range,
    coverageNote: promptInput.coverageNote,
    coverageDetails: {
      originalSpan: options?.originalSpan,
      excerpted: promptChapters.filter((chapter) => chapter.isExcerpted).length,
      skipped: Math.max(0, skippedEmptyOrArchivedCount),
    },
    activeChaptersInRange,
    previousChapterOrder: previousChapter?.order ?? null,
    proseByOrder,
    validOrders,
    promptInput,
    ...fingerprintResult,
  };
}
