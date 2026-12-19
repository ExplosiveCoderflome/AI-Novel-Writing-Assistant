import { createHash } from "node:crypto";
import type { DirectorWorkspaceRevisionSummary } from "@ai-novel/shared/types/director/workspaceStatus";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import { MANUAL_CHAPTER_SYNC_TYPE } from "../../../services/novel/chapterEditor/synchronization/ManualChapterSyncStore";
import { readNovelBookDirector } from "../../../services/novel/catalog";
import { readRunExecutionEpoch } from "../../../modules/novel/director-routing";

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

/**
 * Pure metadata-only status & revision probe for V2 director workspace polling (T02 / T03).
 *
 * Strictly never selects, reads, or SQL-scans `Chapter.content`, `ShortStorySegment.content`,
 * or `VolumePlanVersion.contentJson`. Covers every data source projected by `readDirectorWorkspace`,
 * including bound `OutlineProject` / `OutlineRevision`, `CharacterForwardAdjustment` / `StoryPlan`,
 * and full `gateJson` / `pauseJson` digests.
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
      defaultChapterLength: true,
      genreId: true,
      primaryStoryModeId: true,
      secondaryStoryModeId: true,
      targetAudience: true,
      narrativePov: true,
      writingLanguage: true,
      worldId: true,
      bookSellingPoint: true,
      competingFeel: true,
      first30ChapterPromise: true,
      bookGoalJson: true,
      storyWorldSliceSchemaVersion: true,
      updatedAt: true,
      manuscriptProject: { select: { id: true, structureVersion: true, updatedAt: true } },
      bookContract: { select: { updatedAt: true } },
      novelWorld: { select: { updatedAt: true } },
      world: { select: { updatedAt: true } },
      storyMacroPlan: { select: { updatedAt: true } },
    },
  });
  if (!novel) {
    throw new AppError("小说不存在。", 404, { uiMessage: { key: "serviceErrors:bookNotFound" } });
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
    forwardAdjustments,
    storyPlanAggregate,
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
          workingRevision: true,
          contentHash: true,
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
      select: {
        id: true,
        projectId: true,
        revisionId: true,
        revisionVersion: true,
        sourceDocumentHash: true,
        policyVersion: true,
        updatedAt: true,
      },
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
            failureReason: true,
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
    prisma.characterForwardAdjustment.findMany({
      where: { novelId },
      select: { id: true, characterId: true, effectiveFromChapterOrder: true, createdAt: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    }),
    prisma.storyPlan.aggregate({
      where: { novelId },
      _count: { _all: true },
      _max: { updatedAt: true },
    }),
  ]);

  const [outlineProject, latestOutlineRename] = outlineBinding
    ? await Promise.all([
      prisma.outlineProject.findUnique({
        where: { id: outlineBinding.projectId },
        select: {
          id: true,
          boundNovelId: true,
          status: true,
          currentVersion: true,
          currentRevisionId: true,
          updatedAt: true,
        },
      }),
      prisma.characterRenameItem.findFirst({
        where: {
          model: "outlineBinding",
          entityId: outlineBinding.id,
          field: "documentJson",
          status: "applied",
        },
        orderBy: [{ operation: { createdAt: "desc" } }, { id: "desc" }],
        select: { id: true, operationId: true, updatedAt: true },
      }),
    ])
    : [null, null];

  const latestOutlineRevision = outlineBinding && outlineProject?.currentRevisionId
    ? await prisma.outlineRevision.findFirst({
      where: { id: outlineProject.currentRevisionId, projectId: outlineBinding.projectId },
      select: { id: true, version: true, createdAt: true },
    })
    : null;

  let chapterCount = 0;
  const chapterSignatureRows: unknown[] = [];

  if (manuscriptUnits) {
    const chapterIds = manuscriptUnits.map((unit) => unit.chapterId).filter((id): id is string => Boolean(id));
    const segmentIds = manuscriptUnits.map((unit) => unit.segmentId).filter((id): id is string => Boolean(id));
    const [chapterRows, segmentRows] = await Promise.all([
      chapterIds.length > 0
        ? prisma.chapter.findMany({
          where: { novelId, id: { in: chapterIds } },
          select: {
            id: true,
            order: true,
            title: true,
            chapterStatus: true,
            generationState: true,
            authorProvenance: true,
            riskFlags: true,
            updatedAt: true,
            humanEditedAt: true,
          },
        })
        : Promise.resolve([]),
      segmentIds.length > 0
        ? prisma.shortStorySegment.findMany({
          where: { novelId, id: { in: segmentIds } },
          select: {
            id: true,
            order: true,
            status: true,
            version: true,
            updatedAt: true,
            userEditedAt: true,
          },
        })
        : Promise.resolve([]),
    ]);
    const chapterById = new Map(chapterRows.map((row) => [row.id, row]));
    const segmentById = new Map(segmentRows.map((row) => [row.id, row]));

    for (const [index, unit] of manuscriptUnits.entries()) {
      const effectiveOrder = index + 1;
      if (unit.chapterId) {
        const chapter = chapterById.get(unit.chapterId);
        if (!chapter) continue;
        chapterCount += 1;
        chapterSignatureRows.push([
          "ch",
          unit.id,
          effectiveOrder,
          unit.workingRevision,
          unit.contentHash ?? "",
          chapter.id,
          chapter.title,
          chapter.chapterStatus ?? "",
          chapter.generationState ?? "",
          chapter.authorProvenance,
          chapter.riskFlags ?? "",
          normalizeTimestamp(chapter.updatedAt),
          normalizeTimestamp(chapter.humanEditedAt),
          normalizeTimestamp(unit.updatedAt),
        ]);
      } else if (unit.segmentId) {
        const segment = segmentById.get(unit.segmentId);
        if (!segment) continue;
        chapterCount += 1;
        chapterSignatureRows.push([
          "seg",
          unit.id,
          effectiveOrder,
          unit.workingRevision,
          unit.contentHash ?? "",
          segment.id,
          unit.originalTitle,
          segment.status,
          segment.version,
          normalizeTimestamp(segment.updatedAt),
          normalizeTimestamp(segment.userEditedAt),
          normalizeTimestamp(unit.updatedAt),
        ]);
      }
    }
  } else {
    const chapterRows = await prisma.chapter.findMany({
      where: { novelId },
      orderBy: [{ order: "asc" }, { id: "asc" }],
      select: {
        id: true,
        order: true,
        title: true,
        chapterStatus: true,
        generationState: true,
        authorProvenance: true,
        riskFlags: true,
        updatedAt: true,
        humanEditedAt: true,
      },
    });
    chapterCount = chapterRows.length;
    for (const chapter of chapterRows) {
      chapterSignatureRows.push([
        "ch",
        chapter.id,
        chapter.order,
        chapter.title,
        chapter.chapterStatus ?? "",
        chapter.generationState ?? "",
        chapter.authorProvenance,
        chapter.riskFlags ?? "",
        normalizeTimestamp(chapter.updatedAt),
        normalizeTimestamp(chapter.humanEditedAt),
      ]);
    }
  }

  const chaptersRevision = shortDigest([
    "chapters:v2",
    activeManuscriptProjectId ?? "legacy",
    novel.manuscriptProject?.structureVersion ?? null,
    normalizeTimestamp(novel.manuscriptProject?.updatedAt),
    chapterSignatureRows,
    manualCheckpoints.map((cp) => [cp.chapterId, cp.contentHash, cp.status, normalizeTimestamp(cp.updatedAt)]),
  ]);

  const planningRevision = shortDigest([
    "planning:v2",
    activeVolumeVersion
      ? [activeVolumeVersion.id, activeVolumeVersion.version, normalizeTimestamp(activeVolumeVersion.updatedAt)]
      : null,
    volumeAggregate._count._all,
    normalizeTimestamp(volumeAggregate._max.updatedAt),
    chapterPlanAggregate._count._all,
    normalizeTimestamp(chapterPlanAggregate._max.updatedAt),
    outlineBinding
      ? [
        outlineBinding.id,
        outlineBinding.projectId,
        outlineBinding.revisionId,
        outlineBinding.revisionVersion,
        outlineBinding.sourceDocumentHash,
        outlineBinding.policyVersion,
        normalizeTimestamp(outlineBinding.updatedAt),
      ]
      : null,
    outlineProject
      ? [
        outlineProject.id,
        outlineProject.boundNovelId ?? null,
        outlineProject.status,
        outlineProject.currentVersion,
        outlineProject.currentRevisionId ?? null,
        normalizeTimestamp(outlineProject.updatedAt),
      ]
      : null,
    latestOutlineRevision
      ? [latestOutlineRevision.id, latestOutlineRevision.version, normalizeTimestamp(latestOutlineRevision.createdAt)]
      : null,
    latestOutlineRename
      ? [latestOutlineRename.id, latestOutlineRename.operationId, normalizeTimestamp(latestOutlineRename.updatedAt)]
      : null,
    storyPlanAggregate._count._all,
    normalizeTimestamp(storyPlanAggregate._max.updatedAt),
  ]);

  const materialsRevision = shortDigest([
    "materials:v2",
    novel.title,
    novel.description ?? "",
    novel.creationExperience,
    novel.estimatedChapterCount ?? null,
    novel.defaultChapterLength ?? null,
    novel.genreId ?? null,
    novel.primaryStoryModeId ?? null,
    novel.secondaryStoryModeId ?? null,
    novel.targetAudience ?? "",
    novel.narrativePov ?? null,
    novel.writingLanguage ?? "",
    novel.worldId ?? null,
    novel.bookSellingPoint ?? "",
    novel.competingFeel ?? "",
    novel.first30ChapterPromise ?? "",
    novel.bookGoalJson ? shortDigest([novel.bookGoalJson]) : "",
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
    "review:v2",
    directorVersion,
    directorEpoch,
    activeRunId,
    directorStatus,
    latestEpochRun?.planVersion ?? null,
    latestEpochRun ? shortDigest([latestEpochRun.contractJson]) : null,
    latestEpochRun?.control
      ? [
        latestEpochRun.control.status,
        latestEpochRun.control.version,
        latestEpochRun.control.cursorStepId ?? null,
        latestEpochRun.control.gateJson ? shortDigest([latestEpochRun.control.gateJson]) : null,
        latestEpochRun.control.pauseJson ? shortDigest([latestEpochRun.control.pauseJson]) : null,
        latestEpochRun.control.failureReason ?? null,
        normalizeTimestamp(latestEpochRun.control.updatedAt),
      ]
      : null,
    artifactAggregate._count._all,
    normalizeTimestamp(artifactAggregate._max.createdAt),
    forwardAdjustments.map((row) => [
      row.id,
      row.characterId,
      row.effectiveFromChapterOrder,
      normalizeTimestamp(row.createdAt),
    ]),
  ]);

  const workspaceRevision = shortDigest([
    "workspace:v2",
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
    directorStatus,
    activeRunId,
  };
}
