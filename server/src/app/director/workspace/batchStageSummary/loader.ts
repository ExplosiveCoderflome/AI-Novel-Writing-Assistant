import type { Prisma, PrismaClient } from "@prisma/client";
import type { BatchStageSummaryRange } from "@ai-novel/shared/types/director/batchStageSummary";
import { prisma } from "../../../../db/prisma";
import { AppError } from "../../../../middleware/errorHandler";
import type {
  BatchStageSummaryPromptChapterInput,
  BatchStageSummaryPromptInput,
} from "../../../../prompting/prompts/novel/director/batchStageSummary.prompt";
import { directorVolumeChapterPlanFilter } from "../../planning";
import {
  buildBatchStageFingerprint,
  type ActiveBatchChapterSnapshot,
  type BatchStageFingerprintResult,
} from "./fingerprint";

export const MAX_BATCH_STAGE_SUMMARY_SPAN = 20;
const FULL_PROSE_CHAPTER_THRESHOLD = 5;
const MAX_FULL_CHAPTER_CHARS = 6500;
const LONG_RANGE_HEAD_CHARS = 900;
const LONG_RANGE_MID_CHARS = 600;
const LONG_RANGE_TAIL_CHARS = 900;
const PREVIOUS_ENDING_TAIL_CHARS = 600;

export type BatchStageSummaryDb =
  | Pick<
      PrismaClient,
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
      | "novel"
      | "chapter"
      | "manuscriptProject"
      | "manuscriptUnit"
      | "volumeChapterPlan"
      | "character"
      | "directorNextArtifact"
      | "directorNextRun"
    >;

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

export async function loadActiveWrittenChaptersForNovel(
  novelId: string,
  db: BatchStageSummaryDb = prisma,
): Promise<ActiveBatchChapterSnapshot[]> {
  const [manuscriptProject, chapters, volumeChapterPlans] = await Promise.all([
    db.manuscriptProject.findFirst({
      where: { novelId },
      orderBy: { updatedAt: "desc" },
      select: { id: true },
    }),
    db.chapter.findMany({
      where: { novelId },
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
    }),
    db.volumeChapterPlan.findMany({
      where: {
        volume: directorVolumeChapterPlanFilter(novelId),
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
    }),
  ]);

  let activeChapterIds: Set<string> | null = null;
  if (manuscriptProject) {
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
    activeChapterIds = new Set<string>();
    for (const unit of activeUnits) {
      if (unit.chapterId) activeChapterIds.add(unit.chapterId);
      if (unit.segmentId) activeChapterIds.add(unit.segmentId);
    }
  }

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

  const results: ActiveBatchChapterSnapshot[] = [];
  for (const chapter of chapters) {
    if (activeChapterIds && !activeChapterIds.has(chapter.id)) {
      continue;
    }
    if (!hasWrittenProse(chapter.content)) {
      continue;
    }
    const matchedPlan = planByChapterId.get(chapter.id) ?? planByOrder.get(chapter.order);
    results.push({
      id: chapter.id,
      order: chapter.order,
      title: chapter.title?.trim() || `第 ${chapter.order} 章`,
      content: chapter.content,
      planSummary: matchedPlan?.summary?.trim() || null,
      purpose: matchedPlan?.purpose?.trim() || null,
      taskSheet: chapter.taskSheet?.trim() || matchedPlan?.taskSheet?.trim() || null,
      sceneCards: chapter.sceneCards?.trim() || matchedPlan?.sceneCards?.trim() || null,
      mustAvoid: chapter.mustAvoid?.trim() || matchedPlan?.mustAvoid?.trim() || null,
      hook: chapter.hook?.trim() || null,
      expectation: chapter.expectation?.trim() || null,
    });
  }
  return results;
}

export interface LoadedBatchStageSummaryContext extends BatchStageFingerprintResult {
  novelTitle: string;
  range: BatchStageSummaryRange;
  coverageNote: string | null;
  activeChaptersInRange: ActiveBatchChapterSnapshot[];
  proseByOrder: Map<number, string>;
  validOrders: Set<number>;
  promptInput: BatchStageSummaryPromptInput;
}

export async function loadBatchStageSummaryContext(
  novelId: string,
  range: BatchStageSummaryRange,
  db: BatchStageSummaryDb = prisma,
): Promise<LoadedBatchStageSummaryContext> {
  if (range.to < range.from) {
    throw new AppError("结束章节不能早于起始章节。", 400);
  }
  if (range.to - range.from + 1 > MAX_BATCH_STAGE_SUMMARY_SPAN) {
    throw new AppError(`单次阶段复盘最多覆盖 ${MAX_BATCH_STAGE_SUMMARY_SPAN} 章，请缩小范围后重试。`, 400);
  }

  const [novel, characters, activeWrittenChapters] = await Promise.all([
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
    loadActiveWrittenChaptersForNovel(novelId, db),
  ]);

  if (!novel) {
    throw new AppError("小说不存在。", 404);
  }

  const activeChaptersInRange = activeWrittenChapters.filter(
    (chapter) => chapter.order >= range.from && chapter.order <= range.to,
  );
  if (activeChaptersInRange.length === 0) {
    throw new AppError("所选章节范围内暂无已写正文，无法生成阶段复盘。", 400);
  }

  const previousChapter = [...activeWrittenChapters]
    .filter((chapter) => chapter.order < range.from)
    .sort((left, right) => right.order - left.order)[0] ?? null;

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
      isExcerpted = true;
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

  const fingerprintResult = buildBatchStageFingerprint(range, activeChaptersInRange);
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
          tailExcerpt: previousChapter.content.trim().slice(-PREVIOUS_ENDING_TAIL_CHARS),
        }
      : null,
    chapters: promptChapters,
  };

  return {
    novelTitle: novel.title,
    range,
    coverageNote: promptInput.coverageNote,
    activeChaptersInRange,
    proseByOrder,
    validOrders,
    promptInput,
    ...fingerprintResult,
  };
}
