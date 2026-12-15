import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import type { DirectorWorkspaceRevisionSummary } from "@ai-novel/shared/types/director/workspaceStatus";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import { MANUAL_CHAPTER_SYNC_TYPE } from "../../../services/novel/chapterEditor/synchronization/ManualChapterSyncStore";
import { readNovelBookDirector } from "../../../services/novel/catalog";
import { readRunExecutionEpoch } from "../../../modules/novel/director-routing";

interface RawChapterStatusRow {
  id: string;
  order: number;
  title: string;
  chapterStatus: string | null;
  generationState: string | null;
  riskFlags: string | null;
  updatedAt: Date | string | number;
  humanEditedAt: Date | string | number | null;
  trimmedLength: bigint | number | null;
  rawLength: bigint | number | null;
}

interface RawSegmentStatusRow {
  id: string;
  updatedAt: Date | string | number;
  trimmedLength: bigint | number | null;
  rawLength: bigint | number | null;
}

function shortDigest(parts: readonly unknown[]): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 24);
}

function normalizeTimestamp(value: Date | string | number | null | undefined): string {
  if (value == null) return "";
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "number") return new Date(value).toISOString();
  return String(value);
}

export function buildChapterContentVersion(input: {
  order: number;
  title: string;
  contentHash: string | null;
  updatedAt: Date | string;
}): string {
  return shortDigest([
    "chapter-version:v1",
    input.order,
    input.title,
    input.contentHash ?? "empty",
    normalizeTimestamp(input.updatedAt),
  ]);
}

async function readNonProseChapterRows(novelId: string, chapterIds?: readonly string[]): Promise<RawChapterStatusRow[]> {
  if (chapterIds && chapterIds.length === 0) {
    return [];
  }
  const whereIds = chapterIds
    ? Prisma.sql`AND "id" IN (${Prisma.join(chapterIds)})`
    : Prisma.empty;
  return prisma.$queryRaw<RawChapterStatusRow[]>(Prisma.sql`
    SELECT
      "id",
      "order",
      "title",
      "chapterStatus",
      "generationState",
      "riskFlags",
      "updatedAt",
      "humanEditedAt",
      LENGTH(TRIM(REPLACE(REPLACE(REPLACE(COALESCE("content", ''), ${"\n"}, ''), ${"\r"}, ''), ${"\t"}, ''))) AS "trimmedLength",
      LENGTH(COALESCE("content", '')) AS "rawLength"
    FROM "Chapter"
    WHERE "novelId" = ${novelId}
      ${whereIds}
    ORDER BY "order" ASC, "id" ASC
  `);
}

async function readNonProseSegmentRows(novelId: string, segmentIds: readonly string[]): Promise<RawSegmentStatusRow[]> {
  if (segmentIds.length === 0) {
    return [];
  }
  return prisma.$queryRaw<RawSegmentStatusRow[]>(Prisma.sql`
    SELECT
      "id",
      "updatedAt",
      LENGTH(TRIM(REPLACE(REPLACE(REPLACE(COALESCE("content", ''), ${"\n"}, ''), ${"\r"}, ''), ${"\t"}, ''))) AS "trimmedLength",
      LENGTH(COALESCE("content", '')) AS "rawLength"
    FROM "ShortStorySegment"
    WHERE "novelId" = ${novelId}
      AND "id" IN (${Prisma.join(segmentIds)})
  `);
}

/**
 * Pure read-only status & revision probe for V2 director workspace polling (T02 / T03).
 * Never queries `Chapter.content`, `ShortStorySegment.content`, or `VolumePlanVersion.contentJson`.
 */
export async function readDirectorWorkspaceStatus(novelId: string): Promise<DirectorWorkspaceRevisionSummary> {
  const novel = await prisma.novel.findUnique({
    where: { id: novelId },
    select: {
      id: true,
      title: true,
      description: true,
      directorVersion: true,
      directorEpoch: true,
      narrativeForm: true,
      creationExperience: true,
      estimatedChapterCount: true,
      worldId: true,
      bookSellingPoint: true,
      competingFeel: true,
      first30ChapterPromise: true,
      storyWorldSliceSchemaVersion: true,
      updatedAt: true,
      manuscriptProject: { select: { id: true, updatedAt: true } },
      bookContract: { select: { updatedAt: true } },
      novelWorld: { select: { updatedAt: true } },
      world: { select: { updatedAt: true } },
      storyMacroPlan: { select: { updatedAt: true } },
    },
  });
  if (!novel) {
    throw new AppError("小说不存在。", 404);
  }

  const directorVersion: "v1" | "v2" = novel.directorVersion === "v1" ? "v1" : "v2";
  const directorEpoch = novel.directorEpoch ?? 0;
  const activeManuscriptProjectId = novel.manuscriptProject?.id ?? null;

  const [
    manuscriptUnits,
    manualCheckpoints,
    activeVolumeVersion,
    volumeAggregate,
    chapterPlanAggregate,
    outlineBinding,
    characterAggregate,
    bookDirector,
    latestRun,
    artifactAggregate,
    forwardNoticeRows,
  ] = await Promise.all([
    activeManuscriptProjectId
      ? prisma.manuscriptUnit.findMany({
        where: { projectId: activeManuscriptProjectId, status: "active" },
        orderBy: { displayOrder: "asc" },
        select: {
          id: true,
          displayOrder: true,
          originalTitle: true,
          chapterId: true,
          segmentId: true,
          updatedAt: true,
        },
      })
      : Promise.resolve(null),
    prisma.chapterArtifactSyncCheckpoint.findMany({
      where: { novelId, artifactType: MANUAL_CHAPTER_SYNC_TYPE },
      select: { chapterId: true, contentHash: true, status: true, updatedAt: true },
      orderBy: [{ chapterId: "asc" }, { updatedAt: "desc" }],
    }),
    prisma.volumePlanVersion.findFirst({
      where: { novelId, status: "active" },
      orderBy: { version: "desc" },
      select: { id: true, version: true, updatedAt: true },
    }),
    prisma.volumePlan.aggregate({
      where: { novelId },
      _count: { _all: true },
      _max: { updatedAt: true },
    }),
    prisma.volumeChapterPlan.aggregate({
      where: { volume: { novelId } },
      _count: { _all: true },
      _max: { updatedAt: true },
    }),
    prisma.outlineBookBinding.findUnique({
      where: { novelId },
      select: { projectId: true, revisionId: true, revisionVersion: true, updatedAt: true },
    }),
    prisma.character.aggregate({
      where: { novelId },
      _count: { _all: true },
      _max: { updatedAt: true },
    }),
    novel.estimatedChapterCount ? readNovelBookDirector(novel) : Promise.resolve(null),
    prisma.directorNextRun.findFirst({
      where: { novelId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        planVersion: true,
        contractJson: true,
        control: {
          select: {
            status: true,
            version: true,
            cursorStepId: true,
            gateJson: true,
            pauseJson: true,
            updatedAt: true,
          },
        },
      },
    }),
    prisma.directorNextArtifact.aggregate({
      where: { novelId },
      _count: { _all: true },
      _max: { createdAt: true },
    }),
    prisma.directorNextArtifact.findMany({
      where: { novelId, type: "character_forward_adjustment_plan" },
      select: { id: true, status: true, contentHash: true, createdAt: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 30,
    }),
  ]);

  let chapterCount = 0;
  let writtenChapterCount = 0;
  let totalWordCount = 0;
  const chapterSignatureRows: unknown[] = [];

  if (manuscriptUnits) {
    const chapterIds = manuscriptUnits.map((unit) => unit.chapterId).filter((id): id is string => Boolean(id));
    const segmentIds = manuscriptUnits.map((unit) => unit.segmentId).filter((id): id is string => Boolean(id));
    const [chapterRows, segmentRows] = await Promise.all([
      readNonProseChapterRows(novelId, chapterIds),
      readNonProseSegmentRows(novelId, segmentIds),
    ]);
    const chapterById = new Map(chapterRows.map((row) => [row.id, row]));
    const segmentById = new Map(segmentRows.map((row) => [row.id, row]));

    for (const [index, unit] of manuscriptUnits.entries()) {
      const effectiveOrder = index + 1;
      if (unit.chapterId) {
        const chapter = chapterById.get(unit.chapterId);
        if (!chapter) continue;
        const trimmedLength = Number(chapter.trimmedLength ?? 0);
        const rawLength = Number(chapter.rawLength ?? 0);
        chapterCount += 1;
        if (trimmedLength > 0) {
          writtenChapterCount += 1;
          totalWordCount += trimmedLength;
        }
        chapterSignatureRows.push([
          "ch",
          unit.id,
          effectiveOrder,
          chapter.id,
          chapter.title,
          chapter.chapterStatus ?? "",
          chapter.generationState ?? "",
          chapter.riskFlags ?? "",
          trimmedLength,
          rawLength,
          normalizeTimestamp(chapter.updatedAt),
          normalizeTimestamp(chapter.humanEditedAt),
          normalizeTimestamp(unit.updatedAt),
        ]);
      } else if (unit.segmentId) {
        const segment = segmentById.get(unit.segmentId);
        if (!segment) continue;
        const trimmedLength = Number(segment.trimmedLength ?? 0);
        const rawLength = Number(segment.rawLength ?? 0);
        chapterCount += 1;
        if (trimmedLength > 0) {
          writtenChapterCount += 1;
          totalWordCount += trimmedLength;
        }
        chapterSignatureRows.push([
          "seg",
          unit.id,
          effectiveOrder,
          segment.id,
          unit.originalTitle,
          trimmedLength,
          rawLength,
          normalizeTimestamp(segment.updatedAt),
          normalizeTimestamp(unit.updatedAt),
        ]);
      }
    }
  } else {
    const chapterRows = await readNonProseChapterRows(novelId);
    const writtenOrders = new Set<number>();
    for (const chapter of chapterRows) {
      const trimmedLength = Number(chapter.trimmedLength ?? 0);
      const rawLength = Number(chapter.rawLength ?? 0);
      chapterCount += 1;
      if (trimmedLength > 0) {
        writtenOrders.add(chapter.order);
        totalWordCount += trimmedLength;
      }
      chapterSignatureRows.push([
        "ch",
        chapter.id,
        chapter.order,
        chapter.title,
        chapter.chapterStatus ?? "",
        chapter.generationState ?? "",
        chapter.riskFlags ?? "",
        trimmedLength,
        rawLength,
        normalizeTimestamp(chapter.updatedAt),
        normalizeTimestamp(chapter.humanEditedAt),
      ]);
    }
    writtenChapterCount = writtenOrders.size;
  }

  const chaptersRevision = shortDigest([
    "chapters:v1",
    activeManuscriptProjectId ?? "legacy",
    normalizeTimestamp(novel.manuscriptProject?.updatedAt),
    chapterSignatureRows,
    manualCheckpoints.map((cp) => [cp.chapterId, cp.contentHash, cp.status, normalizeTimestamp(cp.updatedAt)]),
  ]);

  const planningRevision = shortDigest([
    "planning:v1",
    activeVolumeVersion
      ? [activeVolumeVersion.id, activeVolumeVersion.version, normalizeTimestamp(activeVolumeVersion.updatedAt)]
      : null,
    volumeAggregate._count._all,
    normalizeTimestamp(volumeAggregate._max.updatedAt),
    chapterPlanAggregate._count._all,
    normalizeTimestamp(chapterPlanAggregate._max.updatedAt),
    outlineBinding
      ? [
        outlineBinding.projectId,
        outlineBinding.revisionId,
        outlineBinding.revisionVersion,
        normalizeTimestamp(outlineBinding.updatedAt),
      ]
      : null,
  ]);

  const materialsRevision = shortDigest([
    "materials:v1",
    novel.title,
    novel.description ?? "",
    novel.creationExperience,
    novel.estimatedChapterCount ?? null,
    novel.worldId ?? null,
    novel.bookSellingPoint ?? "",
    novel.competingFeel ?? "",
    novel.first30ChapterPromise ?? "",
    novel.storyWorldSliceSchemaVersion ?? null,
    normalizeTimestamp(novel.updatedAt),
    normalizeTimestamp(novel.bookContract?.updatedAt),
    normalizeTimestamp(novel.novelWorld?.updatedAt),
    normalizeTimestamp(novel.world?.updatedAt),
    normalizeTimestamp(novel.storyMacroPlan?.updatedAt),
    characterAggregate._count._all,
    normalizeTimestamp(characterAggregate._max.updatedAt),
  ]);

  const latestEpochRun = latestRun && readRunExecutionEpoch(latestRun.contractJson) === directorEpoch
    ? latestRun
    : null;
  const activeRunId = bookDirector?.runId ?? latestEpochRun?.id ?? null;
  const directorStatus = bookDirector?.status ?? latestEpochRun?.control?.status ?? null;

  const reviewRevision = shortDigest([
    "review:v1",
    directorVersion,
    directorEpoch,
    activeRunId,
    directorStatus,
    latestEpochRun?.planVersion ?? null,
    latestEpochRun?.control
      ? [
        latestEpochRun.control.status,
        latestEpochRun.control.version,
        latestEpochRun.control.cursorStepId ?? null,
        Boolean(latestEpochRun.control.gateJson),
        Boolean(latestEpochRun.control.pauseJson),
        normalizeTimestamp(latestEpochRun.control.updatedAt),
      ]
      : null,
    artifactAggregate._count._all,
    normalizeTimestamp(artifactAggregate._max.createdAt),
    forwardNoticeRows.map((row) => [row.id, row.status, row.contentHash ?? "", normalizeTimestamp(row.createdAt)]),
  ]);

  const workspaceRevision = shortDigest([
    "workspace:v1",
    novelId,
    directorVersion,
    directorEpoch,
    activeManuscriptProjectId ?? "",
    novel.worldId ?? "",
    chaptersRevision,
    planningRevision,
    materialsRevision,
    reviewRevision,
  ]);

  return {
    novelId,
    directorVersion,
    directorEpoch,
    activeManuscriptProjectId,
    worldId: novel.worldId ?? null,
    workspaceRevision,
    chaptersRevision,
    planningRevision,
    materialsRevision,
    reviewRevision,
    chapterCount,
    writtenChapterCount,
    totalWordCount,
    directorStatus,
    activeRunId,
  };
}
