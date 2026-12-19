import { Prisma } from "@prisma/client";
import {
  hasChapterQualityLoopReplanRequiredRiskFlags,
  readChapterQualityDebtDetails,
} from "@ai-novel/shared/types/chapterQualityLoop";
import type { ChapterAuthorProvenance } from "@ai-novel/shared/types/novel";
import type {
  DirectorWorkspaceChapterProse,
  DirectorWorkspaceChaptersBatchResponse,
  DirectorWorkspaceChapterStatus,
} from "@ai-novel/shared/types/director/workspaceStatus";
import { prisma } from "../../../db/prisma";
import { buildSqlTrimmedLengthExpr } from "../../../db/sqlWhitespace";
import { AppError } from "../../../middleware/errorHandler";
import { hashProductionContent } from "../../../modules/production";
import { MANUAL_CHAPTER_SYNC_TYPE } from "../../../services/novel/chapterEditor/synchronization";
import { resolveChapterAuthorProvenance } from "../../../services/novel/chapterEditor/domain/chapterProvenance";
import { buildChapterContentVersion } from "./workspaceStatus";

export const MAX_INLINE_WORKSPACE_CHAPTER_IDS = 20;
export const MAX_WORKSPACE_CHAPTER_BATCH_SIZE = 50;

export interface WorkspaceChapterSummarySource {
  id: string;
  order: number;
  title: string;
  content?: string | null;
  hasContent: boolean;
  contentLoaded: boolean;
  wordCount: number;
  generationState: string | null;
  chapterStatus: string | null;
  riskFlags: string | null;
  authorProvenance?: string | null;
  humanEditedAt?: Date | string | null;
  updatedAt: Date | string;
  taskSheet: string | null;
  sceneCards: string | null;
  targetWordCount: number | null;
  mustAvoid: string | null;
  artifactSyncCheckpoints?: Array<{ artifactType: string; contentHash: string }>;
  manuscriptContentHash?: string | null;
}

export interface WorkspaceChapterExecutionPlanSummary {
  id: string;
  order: number;
  title: string;
  taskSheet: string | null;
  sceneCards: string | null;
  targetWordCount: number | null;
  mustAvoid: string | null;
}

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

function resolveSummaryAuthorProvenance(
  source: Pick<WorkspaceChapterSummarySource, "authorProvenance" | "humanEditedAt">,
): ChapterAuthorProvenance {
  if (source.authorProvenance === "human_locked") {
    return "human_locked";
  }
  if (source.authorProvenance === "human_edited" || Boolean(source.humanEditedAt)) {
    return "human_edited";
  }
  return "ai_generated";
}

export function projectDirectorWorkspaceChapter(
  source: WorkspaceChapterSummarySource,
  activeManuscriptProjectId: string | null,
): DirectorWorkspaceChapterProse {
  const updatedAtIso = toIsoString(source.updatedAt);
  const loaded = source.contentLoaded;
  const hasContent = loaded ? Boolean(source.content?.trim()) : source.hasContent;
  const content = loaded && hasContent ? source.content! : null;
  const contentAvailability = !hasContent ? "empty" : loaded ? "loaded" : "unloaded";
  const contentHash = loaded
    ? (hasContent ? hashProductionContent(content!) : null)
    : (hasContent ? (source.manuscriptContentHash ?? null) : null);
  const wordCount = loaded
    ? (hasContent ? Array.from(content!.trim()).length : 0)
    : (hasContent ? source.wordCount : 0);
  const contentVersion = buildChapterContentVersion({
    order: source.order,
    title: source.title,
    contentHash,
    updatedAt: updatedAtIso,
  });
  const qualityDebt = hasContent ? readChapterQualityDebtDetails(source.riskFlags) : null;
  const status: DirectorWorkspaceChapterStatus = hasChapterQualityLoopReplanRequiredRiskFlags(source.riskFlags)
    ? "replan_required"
    : qualityDebt
      ? "quality_debt"
      : source.generationState === "approved" || source.generationState === "published"
        ? "completed"
        : source.chapterStatus === "generating"
          ? "generating"
          : source.chapterStatus === "needs_repair" || source.chapterStatus === "pending_review"
            ? "reviewing"
            : hasContent
              ? "waiting_writing"
              : "waiting_planning";

  const authorProvenance = loaded
    ? resolveChapterAuthorProvenance({
      authorProvenance: source.authorProvenance,
      humanEditedAt: source.humanEditedAt,
      content: source.content,
      artifactSyncCheckpoints: source.artifactSyncCheckpoints,
    })
    : resolveSummaryAuthorProvenance(source);

  return {
    id: source.id,
    order: source.order,
    title: source.title,
    content,
    hasContent,
    contentAvailability,
    contentHash,
    contentVersion,
    status,
    qualityDebt,
    wordCount,
    updatedAt: updatedAtIso,
    authorProvenance,
    humanEditedAt: source.humanEditedAt ? toIsoString(source.humanEditedAt) : null,
    activeManuscriptProjectId,
    ...(loaded
      ? {
        executionPlan: {
          taskSheet: source.taskSheet,
          sceneCards: source.sceneCards,
          targetWordCount: source.targetWordCount,
          mustAvoid: source.mustAvoid,
        },
      }
      : {}),
  };
}

/**
 * Computes whitespace-trimmed Unicode character lengths inside the database (compatible with
 * both SQLite and PostgreSQL) without transferring full chapter prose strings into Node.js.
 */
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

function normalizeInlineIds(ids: readonly string[] | undefined): string[] {
  if (!ids?.length) return [];
  const unique = new Set<string>();
  for (const raw of ids) {
    const trimmed = raw.trim();
    if (trimmed) unique.add(trimmed);
    if (unique.size >= MAX_INLINE_WORKSPACE_CHAPTER_IDS) break;
  }
  return Array.from(unique);
}

/**
 * Reads lightweight metadata summaries for all chapters of a book (never fetching full-book
 * `Chapter.content`), then selectively loads prose ONLY for the requested inline chapter IDs,
 * any active batch-review range, and (optionally) the single latest written chapter as fallback.
 */
export async function readDirectorWorkspaceSummaryChapters(input: {
  novelId: string;
  manuscriptProjectId: string | null;
  includeChapterIds?: readonly string[];
  includeLatestWritten?: boolean;
  batchRange?: { from: number; to: number } | null;
  executionPlanRange?: { from: number; to: number } | null;
}): Promise<{
  chapters: WorkspaceChapterSummarySource[];
  executionPlans: WorkspaceChapterExecutionPlanSummary[];
}> {
  const { novelId, manuscriptProjectId, batchRange, executionPlanRange } = input;
  const requestedIds = normalizeInlineIds(input.includeChapterIds);
  const includeLatestWritten = input.includeLatestWritten !== false;

  if (manuscriptProjectId) {
    const [units, chapterMetaRows, segmentMetaRows, chapterLengths, segmentLengths] = await Promise.all([
      prisma.manuscriptUnit.findMany({
        where: { projectId: manuscriptProjectId, status: "active" },
        orderBy: { displayOrder: "asc" },
        select: {
          id: true,
          displayOrder: true,
          originalTitle: true,
          chapterId: true,
          segmentId: true,
          contentHash: true,
        },
      }),
      prisma.chapter.findMany({
        where: { novelId },
        select: {
          id: true,
          title: true,
          generationState: true,
          chapterStatus: true,
          riskFlags: true,
          authorProvenance: true,
          humanEditedAt: true,
          updatedAt: true,
        },
      }),
      prisma.shortStorySegment.findMany({
        where: { novelId },
        select: {
          id: true,
          updatedAt: true,
          targetWordCount: true,
        },
      }),
      readChapterTrimmedLengths(novelId),
      readShortStorySegmentTrimmedLengths(novelId),
    ]);

    const chapterById = new Map(chapterMetaRows.map((row) => [row.id, row]));
    const segmentById = new Map(segmentMetaRows.map((row) => [row.id, row]));

    const summaries: Array<WorkspaceChapterSummarySource & { sourceKind: "chapter" | "segment" }> = [];
    for (const [index, unit] of units.entries()) {
      const order = index + 1;
      const chapter = unit.chapterId ? chapterById.get(unit.chapterId) : undefined;
      if (chapter) {
        const trimmedLen = chapterLengths.get(chapter.id) ?? 0;
        summaries.push({
          sourceKind: "chapter",
          id: chapter.id,
          order,
          title: chapter.title,
          content: null,
          hasContent: trimmedLen > 0,
          contentLoaded: false,
          wordCount: trimmedLen,
          generationState: chapter.generationState,
          chapterStatus: chapter.chapterStatus,
          riskFlags: chapter.riskFlags,
          authorProvenance: chapter.authorProvenance,
          humanEditedAt: chapter.humanEditedAt,
          updatedAt: chapter.updatedAt,
          taskSheet: null,
          sceneCards: null,
          targetWordCount: null,
          mustAvoid: null,
          manuscriptContentHash: unit.contentHash ?? null,
        });
        continue;
      }
      const segment = unit.segmentId ? segmentById.get(unit.segmentId) : undefined;
      if (segment) {
        const trimmedLen = segmentLengths.get(segment.id) ?? 0;
        summaries.push({
          sourceKind: "segment",
          id: segment.id,
          order,
          title: unit.originalTitle,
          content: null,
          hasContent: trimmedLen > 0,
          contentLoaded: false,
          wordCount: trimmedLen,
          generationState: "drafted",
          chapterStatus: "drafted",
          riskFlags: null,
          authorProvenance: "ai_generated",
          humanEditedAt: null,
          updatedAt: segment.updatedAt,
          taskSheet: null,
          sceneCards: null,
          targetWordCount: segment.targetWordCount,
          mustAvoid: null,
          manuscriptContentHash: unit.contentHash ?? null,
        });
      }
    }

    const idsToLoad = resolveInlineChapterIdSet(summaries, requestedIds, batchRange ?? null, includeLatestWritten);
    const executionPlanIds = resolveExecutionPlanIdSet(summaries, idsToLoad, executionPlanRange ?? null);
    const detailChapterIds = summaries
      .filter((row) => row.sourceKind === "chapter" && (idsToLoad.has(row.id) || executionPlanIds.has(row.id)))
      .map((row) => row.id);
    const segmentIdsToLoad = summaries
      .filter((row) => row.sourceKind === "segment" && idsToLoad.has(row.id))
      .map((row) => row.id);

    if (detailChapterIds.length > 0 || segmentIdsToLoad.length > 0) {
      const [loadedChapters, loadedSegments] = await Promise.all([
        detailChapterIds.length > 0
          ? prisma.chapter.findMany({
            where: { novelId, id: { in: detailChapterIds } },
            select: {
              id: true,
              content: true,
              taskSheet: true,
              sceneCards: true,
              targetWordCount: true,
              mustAvoid: true,
              artifactSyncCheckpoints: {
                where: { artifactType: MANUAL_CHAPTER_SYNC_TYPE },
                select: { artifactType: true, contentHash: true },
              },
            },
          })
          : Promise.resolve([]),
        segmentIdsToLoad.length > 0
          ? prisma.shortStorySegment.findMany({
            where: { novelId, id: { in: segmentIdsToLoad } },
            select: { id: true, content: true },
          })
          : Promise.resolve([]),
      ]);

      const loadedChapterMap = new Map(loadedChapters.map((row) => [row.id, row]));
      const loadedSegmentMap = new Map(loadedSegments.map((row) => [row.id, row]));
      for (const summary of summaries) {
        if (summary.sourceKind === "chapter") {
          const loaded = loadedChapterMap.get(summary.id);
          if (!loaded) continue;
          if (executionPlanIds.has(summary.id)) {
            summary.taskSheet = loaded.taskSheet;
            summary.sceneCards = loaded.sceneCards;
            summary.targetWordCount = loaded.targetWordCount;
            summary.mustAvoid = loaded.mustAvoid;
          }
          if (idsToLoad.has(summary.id)) {
            summary.content = loaded.content;
            summary.artifactSyncCheckpoints = loaded.artifactSyncCheckpoints;
            summary.contentLoaded = true;
            const trimmed = loaded.content?.trim() ?? "";
            summary.hasContent = trimmed.length > 0;
            summary.wordCount = trimmed.length > 0 ? Array.from(trimmed).length : 0;
          }
        } else if (idsToLoad.has(summary.id)) {
          const loaded = loadedSegmentMap.get(summary.id);
          if (loaded) {
            summary.content = loaded.content;
            summary.contentLoaded = true;
            const trimmed = loaded.content?.trim() ?? "";
            summary.hasContent = trimmed.length > 0;
            summary.wordCount = trimmed.length > 0 ? Array.from(trimmed).length : 0;
          }
        }
      }
    }

    return {
      chapters: summaries,
      executionPlans: summaries
        .filter((row) => executionPlanIds.has(row.id))
        .map(({ id, order, title, taskSheet, sceneCards, targetWordCount, mustAvoid }) => ({
          id,
          order,
          title,
          taskSheet,
          sceneCards,
          targetWordCount,
          mustAvoid,
        })),
    };
  }

  // Standard (non-manuscript) book: metadata-only Prisma select + SQLite trimmed lengths
  const [chapterMetaRows, chapterLengths] = await Promise.all([
    prisma.chapter.findMany({
      where: { novelId },
      orderBy: { order: "asc" },
      select: {
        id: true,
        order: true,
        title: true,
        generationState: true,
        chapterStatus: true,
        riskFlags: true,
        authorProvenance: true,
        humanEditedAt: true,
        updatedAt: true,
      },
    }),
    readChapterTrimmedLengths(novelId),
  ]);

  const summaries: WorkspaceChapterSummarySource[] = chapterMetaRows.map((row) => {
    const trimmedLen = chapterLengths.get(row.id) ?? 0;
    return {
      id: row.id,
      order: row.order,
      title: row.title,
      content: null,
      hasContent: trimmedLen > 0,
      contentLoaded: false,
      wordCount: trimmedLen,
      generationState: row.generationState,
      chapterStatus: row.chapterStatus,
      riskFlags: row.riskFlags,
      authorProvenance: row.authorProvenance,
      humanEditedAt: row.humanEditedAt,
      updatedAt: row.updatedAt,
      taskSheet: null,
      sceneCards: null,
      targetWordCount: null,
      mustAvoid: null,
    };
  });

  const idsToLoad = resolveInlineChapterIdSet(summaries, requestedIds, batchRange ?? null, includeLatestWritten);
  const executionPlanIds = resolveExecutionPlanIdSet(summaries, idsToLoad, executionPlanRange ?? null);
  const detailIds = Array.from(new Set([...idsToLoad, ...executionPlanIds]));
  if (detailIds.length > 0) {
    const loadedRows = await prisma.chapter.findMany({
      where: { novelId, id: { in: detailIds } },
      select: {
        id: true,
        content: true,
        taskSheet: true,
        sceneCards: true,
        targetWordCount: true,
        mustAvoid: true,
        artifactSyncCheckpoints: {
          where: { artifactType: MANUAL_CHAPTER_SYNC_TYPE },
          select: { artifactType: true, contentHash: true },
        },
      },
    });
    const loadedMap = new Map(loadedRows.map((row) => [row.id, row]));
    for (const summary of summaries) {
      const loaded = loadedMap.get(summary.id);
      if (!loaded) continue;
      if (executionPlanIds.has(summary.id)) {
        summary.taskSheet = loaded.taskSheet;
        summary.sceneCards = loaded.sceneCards;
        summary.targetWordCount = loaded.targetWordCount;
        summary.mustAvoid = loaded.mustAvoid;
      }
      if (idsToLoad.has(summary.id)) {
        summary.content = loaded.content;
        summary.artifactSyncCheckpoints = loaded.artifactSyncCheckpoints;
        summary.contentLoaded = true;
        const trimmed = loaded.content?.trim() ?? "";
        summary.hasContent = trimmed.length > 0;
        summary.wordCount = trimmed.length > 0 ? Array.from(trimmed).length : 0;
      }
    }
  }

  return {
    chapters: summaries,
    executionPlans: summaries
      .filter((row) => executionPlanIds.has(row.id))
      .map(({ id, order, title, taskSheet, sceneCards, targetWordCount, mustAvoid }) => ({
        id,
        order,
        title,
        taskSheet,
        sceneCards,
        targetWordCount,
        mustAvoid,
      })),
  };
}

function resolveExecutionPlanIdSet(
  summaries: readonly WorkspaceChapterSummarySource[],
  inlineLoadedIds: ReadonlySet<string>,
  executionPlanRange: { from: number; to: number } | null,
): Set<string> {
  const result = new Set<string>(inlineLoadedIds);
  if (executionPlanRange) {
    for (const row of summaries) {
      if (row.order >= executionPlanRange.from && row.order <= executionPlanRange.to) {
        result.add(row.id);
      }
    }
  }
  return result;
}

function resolveInlineChapterIdSet(
  summaries: readonly WorkspaceChapterSummarySource[],
  requestedIds: readonly string[],
  batchRange: { from: number; to: number } | null,
  includeLatestWritten: boolean,
): Set<string> {
  const result = new Set<string>();
  const byId = new Map(summaries.map((row) => [row.id, row]));

  let matchedRequestedWritten = false;
  for (const id of requestedIds) {
    const matched = byId.get(id);
    if (!matched) continue;
    if (matched.hasContent) {
      result.add(matched.id);
      matchedRequestedWritten = true;
    }
  }

  if (batchRange) {
    for (const row of summaries) {
      if (row.order >= batchRange.from && row.order <= batchRange.to && row.hasContent) {
        result.add(row.id);
      }
    }
  }

  if (includeLatestWritten && !matchedRequestedWritten) {
    let latestWritten: WorkspaceChapterSummarySource | null = null;
    for (const row of summaries) {
      if (!row.hasContent) continue;
      if (!latestWritten || row.order >= latestWritten.order) {
        latestWritten = row;
      }
    }
    if (latestWritten) {
      result.add(latestWritten.id);
    }
  }

  return result;
}

/**
 * Fetches full prose + authoritative status/version metadata for a single chapter in a V2 workspace,
 * respecting active `ManuscriptProject` isolation.
 */
export async function readDirectorWorkspaceChapter(
  novelId: string,
  chapterId: string,
): Promise<DirectorWorkspaceChapterProse> {
  const novel = await prisma.novel.findUnique({
    where: { id: novelId },
    select: { id: true, manuscriptProject: { select: { id: true } } },
  });
  if (!novel) {
    throw new AppError("小说不存在。", 404, { uiMessage: { key: "serviceErrors:bookNotFound" } });
  }
  const activeManuscriptProjectId = novel.manuscriptProject?.id ?? null;

  if (activeManuscriptProjectId) {
    const units = await prisma.manuscriptUnit.findMany({
      where: { projectId: activeManuscriptProjectId, status: "active" },
      orderBy: { displayOrder: "asc" },
      select: {
        id: true,
        displayOrder: true,
        originalTitle: true,
        chapterId: true,
        segmentId: true,
        contentHash: true,
      },
    });
    const matchIndex = units.findIndex((unit) => unit.chapterId === chapterId || unit.segmentId === chapterId);
    if (matchIndex < 0) {
      throw new AppError("章节不存在。", 404, { uiMessage: { key: "serviceErrors:chapterNotFound" } });
    }
    const unit = units[matchIndex];
    const order = matchIndex + 1;
    if (unit.chapterId === chapterId) {
      const chapter = await prisma.chapter.findFirst({
        where: { id: chapterId, novelId },
        include: {
          artifactSyncCheckpoints: {
            where: { artifactType: MANUAL_CHAPTER_SYNC_TYPE },
            select: { artifactType: true, contentHash: true },
          },
        },
      });
      if (!chapter) {
        throw new AppError("章节不存在。", 404, { uiMessage: { key: "serviceErrors:chapterNotFound" } });
      }
      return projectDirectorWorkspaceChapter({
        id: chapter.id,
        order,
        title: chapter.title,
        content: chapter.content,
        hasContent: Boolean(chapter.content?.trim()),
        contentLoaded: true,
        wordCount: 0,
        generationState: chapter.generationState,
        chapterStatus: chapter.chapterStatus,
        riskFlags: chapter.riskFlags,
        authorProvenance: chapter.authorProvenance,
        humanEditedAt: chapter.humanEditedAt,
        updatedAt: chapter.updatedAt,
        taskSheet: chapter.taskSheet,
        sceneCards: chapter.sceneCards,
        targetWordCount: chapter.targetWordCount,
        mustAvoid: chapter.mustAvoid,
        artifactSyncCheckpoints: chapter.artifactSyncCheckpoints,
        manuscriptContentHash: unit.contentHash ?? null,
      }, activeManuscriptProjectId);
    }
    const segment = await prisma.shortStorySegment.findFirst({
      where: { id: chapterId, novelId },
      select: { id: true, content: true, updatedAt: true, targetWordCount: true },
    });
    if (!segment) {
      throw new AppError("章节不存在。", 404, { uiMessage: { key: "serviceErrors:chapterNotFound" } });
    }
    return projectDirectorWorkspaceChapter({
      id: segment.id,
      order,
      title: unit.originalTitle,
      content: segment.content,
      hasContent: Boolean(segment.content?.trim()),
      contentLoaded: true,
      wordCount: 0,
      generationState: "drafted",
      chapterStatus: "drafted",
      riskFlags: null,
      authorProvenance: "ai_generated",
      humanEditedAt: null,
      updatedAt: segment.updatedAt,
      taskSheet: null,
      sceneCards: null,
      targetWordCount: segment.targetWordCount,
      mustAvoid: null,
      manuscriptContentHash: unit.contentHash ?? null,
    }, activeManuscriptProjectId);
  }

  const chapter = await prisma.chapter.findFirst({
    where: { id: chapterId, novelId },
    include: {
      artifactSyncCheckpoints: {
        where: { artifactType: MANUAL_CHAPTER_SYNC_TYPE },
        select: { artifactType: true, contentHash: true },
      },
    },
  });
  if (!chapter) {
    throw new AppError("章节不存在。", 404, { uiMessage: { key: "serviceErrors:chapterNotFound" } });
  }
  return projectDirectorWorkspaceChapter({
    id: chapter.id,
    order: chapter.order,
    title: chapter.title,
    content: chapter.content,
    hasContent: Boolean(chapter.content?.trim()),
    contentLoaded: true,
    wordCount: 0,
    generationState: chapter.generationState,
    chapterStatus: chapter.chapterStatus,
    riskFlags: chapter.riskFlags,
    authorProvenance: chapter.authorProvenance,
    humanEditedAt: chapter.humanEditedAt,
    updatedAt: chapter.updatedAt,
    taskSheet: chapter.taskSheet,
    sceneCards: chapter.sceneCards,
    targetWordCount: chapter.targetWordCount,
    mustAvoid: chapter.mustAvoid,
    artifactSyncCheckpoints: chapter.artifactSyncCheckpoints,
  }, null);
}

/**
 * Fetches full prose for a bounded set of chapters (either explicit chapter IDs or an approved
 * order range `from..to`, capped at 50 chapters per request) for batch review or comparison.
 */
export async function readDirectorWorkspaceChaptersBatch(
  novelId: string,
  options: { ids?: readonly string[]; from?: number; to?: number },
): Promise<DirectorWorkspaceChaptersBatchResponse> {
  const novel = await prisma.novel.findUnique({
    where: { id: novelId },
    select: { id: true, manuscriptProject: { select: { id: true } } },
  });
  if (!novel) {
    throw new AppError("小说不存在。", 404, { uiMessage: { key: "serviceErrors:bookNotFound" } });
  }
  const activeManuscriptProjectId = novel.manuscriptProject?.id ?? null;

  const uniqueIds = options.ids
    ? Array.from(new Set(options.ids.map((id) => id.trim()).filter(Boolean)))
    : [];
  const hasRange = typeof options.from === "number" && typeof options.to === "number";

  if (!uniqueIds.length && !hasRange) {
    throw new AppError("请指定要读取的章节 ID 或章节范围。", 400, { uiMessage: { key: "serviceErrors:specifyAChapterIdOrRangeToRead" } });
  }
  if (uniqueIds.length > MAX_WORKSPACE_CHAPTER_BATCH_SIZE) {
    throw new AppError(`单次最多读取 ${MAX_WORKSPACE_CHAPTER_BATCH_SIZE} 章正文。`, 400, { uiMessage: { key: "serviceErrors:readUpToChaptersAtATime", params: { value: String(MAX_WORKSPACE_CHAPTER_BATCH_SIZE) } } });
  }
  if (hasRange) {
    const from = options.from!;
    const to = options.to!;
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 1 || to < from) {
      throw new AppError("章节范围无效。", 400, { uiMessage: { key: "serviceErrors:invalidChapterRange2" } });
    }
    if (to - from + 1 > MAX_WORKSPACE_CHAPTER_BATCH_SIZE) {
      throw new AppError(`单次最多读取 ${MAX_WORKSPACE_CHAPTER_BATCH_SIZE} 章正文。`, 400, { uiMessage: { key: "serviceErrors:readUpToChaptersAtATime", params: { value: String(MAX_WORKSPACE_CHAPTER_BATCH_SIZE) } } });
    }
  }

  if (activeManuscriptProjectId) {
    const units = await prisma.manuscriptUnit.findMany({
      where: { projectId: activeManuscriptProjectId, status: "active" },
      orderBy: { displayOrder: "asc" },
      select: {
        id: true,
        displayOrder: true,
        originalTitle: true,
        chapterId: true,
        segmentId: true,
        contentHash: true,
      },
    });
    const idSet = new Set(uniqueIds);
    const matchedUnits = units
      .map((unit, index) => ({ unit, order: index + 1 }))
      .filter(({ unit, order }) => {
        const matchId = uniqueIds.length > 0 && (
          (unit.chapterId ? idSet.has(unit.chapterId) : false)
          || (unit.segmentId ? idSet.has(unit.segmentId) : false)
        );
        const matchRange = hasRange && order >= options.from! && order <= options.to!;
        return matchId || matchRange;
      })
      .slice(0, MAX_WORKSPACE_CHAPTER_BATCH_SIZE);

    const chapterIds = matchedUnits.flatMap(({ unit }) => (unit.chapterId ? [unit.chapterId] : []));
    const segmentIds = matchedUnits.flatMap(({ unit }) => (unit.segmentId ? [unit.segmentId] : []));

    const [chapterRows, segmentRows] = await Promise.all([
      chapterIds.length > 0
        ? prisma.chapter.findMany({
          where: { novelId, id: { in: chapterIds } },
          include: {
            artifactSyncCheckpoints: {
              where: { artifactType: MANUAL_CHAPTER_SYNC_TYPE },
              select: { artifactType: true, contentHash: true },
            },
          },
        })
        : Promise.resolve([]),
      segmentIds.length > 0
        ? prisma.shortStorySegment.findMany({
          where: { novelId, id: { in: segmentIds } },
          select: { id: true, content: true, updatedAt: true, targetWordCount: true },
        })
        : Promise.resolve([]),
    ]);

    const chapterById = new Map(chapterRows.map((row) => [row.id, row]));
    const segmentById = new Map(segmentRows.map((row) => [row.id, row]));

    const chapters: DirectorWorkspaceChapterProse[] = [];
    for (const { unit, order } of matchedUnits) {
      const chapter = unit.chapterId ? chapterById.get(unit.chapterId) : undefined;
      if (chapter) {
        chapters.push(projectDirectorWorkspaceChapter({
          id: chapter.id,
          order,
          title: chapter.title,
          content: chapter.content,
          hasContent: Boolean(chapter.content?.trim()),
          contentLoaded: true,
          wordCount: 0,
          generationState: chapter.generationState,
          chapterStatus: chapter.chapterStatus,
          riskFlags: chapter.riskFlags,
          authorProvenance: chapter.authorProvenance,
          humanEditedAt: chapter.humanEditedAt,
          updatedAt: chapter.updatedAt,
          taskSheet: chapter.taskSheet,
          sceneCards: chapter.sceneCards,
          targetWordCount: chapter.targetWordCount,
          mustAvoid: chapter.mustAvoid,
          artifactSyncCheckpoints: chapter.artifactSyncCheckpoints,
          manuscriptContentHash: unit.contentHash ?? null,
        }, activeManuscriptProjectId));
        continue;
      }
      const segment = unit.segmentId ? segmentById.get(unit.segmentId) : undefined;
      if (segment) {
        chapters.push(projectDirectorWorkspaceChapter({
          id: segment.id,
          order,
          title: unit.originalTitle,
          content: segment.content,
          hasContent: Boolean(segment.content?.trim()),
          contentLoaded: true,
          wordCount: 0,
          generationState: "drafted",
          chapterStatus: "drafted",
          riskFlags: null,
          authorProvenance: "ai_generated",
          humanEditedAt: null,
          updatedAt: segment.updatedAt,
          taskSheet: null,
          sceneCards: null,
          targetWordCount: segment.targetWordCount,
          mustAvoid: null,
          manuscriptContentHash: unit.contentHash ?? null,
        }, activeManuscriptProjectId));
      }
    }
    return { activeManuscriptProjectId, chapters };
  }

  const orConditions: Prisma.ChapterWhereInput[] = [];
  if (uniqueIds.length > 0) {
    orConditions.push({ id: { in: uniqueIds } });
  }
  if (hasRange) {
    orConditions.push({ order: { gte: options.from!, lte: options.to! } });
  }
  const rows = await prisma.chapter.findMany({
    where: {
      novelId,
      OR: orConditions,
    },
    orderBy: { order: "asc" },
    take: MAX_WORKSPACE_CHAPTER_BATCH_SIZE,
    include: {
      artifactSyncCheckpoints: {
        where: { artifactType: MANUAL_CHAPTER_SYNC_TYPE },
        select: { artifactType: true, contentHash: true },
      },
    },
  });

  return {
    activeManuscriptProjectId: null,
    chapters: rows.map((chapter) => projectDirectorWorkspaceChapter({
      id: chapter.id,
      order: chapter.order,
      title: chapter.title,
      content: chapter.content,
      hasContent: Boolean(chapter.content?.trim()),
      contentLoaded: true,
      wordCount: 0,
      generationState: chapter.generationState,
      chapterStatus: chapter.chapterStatus,
      riskFlags: chapter.riskFlags,
      authorProvenance: chapter.authorProvenance,
      humanEditedAt: chapter.humanEditedAt,
      updatedAt: chapter.updatedAt,
      taskSheet: chapter.taskSheet,
      sceneCards: chapter.sceneCards,
      targetWordCount: chapter.targetWordCount,
      mustAvoid: chapter.mustAvoid,
      artifactSyncCheckpoints: chapter.artifactSyncCheckpoints,
    }, null)),
  };
}
