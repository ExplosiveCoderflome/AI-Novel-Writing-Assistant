import type {
  HomeOverviewNovelItem,
  HomeOverviewResponse,
  HomeShelfSummary,
  NovelHomeAttentionCategory,
} from "@ai-novel/shared/types/homeOverview";
import { classifyHomeNovelAttention } from "@ai-novel/shared/types/homeOverview";
import type { NarrativeForm } from "@ai-novel/shared/types/creationStudio";
import type { ImageTaskStatus } from "@ai-novel/shared/types/image";
import type {
  CreationExperience,
  NovelAutoDirectorTaskSummary,
  NovelStatus,
  NovelWritingMode,
} from "@ai-novel/shared/types/novel";
import { prisma } from "../../../../db/prisma";
import { directorSourceRoute } from "../../../../modules/novel/director-routing";
import { toImageAsset } from "../../../image/imageGenerationMappers";
import { readNovelBookProgress } from "./NovelBookProgressQuery";
import {
  listLatestCreationStudioTasksByNovelIds,
  listLatestVisibleAutoDirectorTasksByNovelIds,
} from "./NovelCatalogQuery";

const RECENT_NOVELS_LIMIT = 6;

function isV2Book(item: Pick<HomeOverviewNovelItem, "narrativeForm" | "directorVersion" | "workspaceSourceRoute">): boolean {
  return item.narrativeForm !== "short_story"
    && (item.directorVersion === "v2" || Boolean(item.workspaceSourceRoute?.startsWith("/lab/director/")));
}

function getBookTask(item: Pick<HomeOverviewNovelItem, "narrativeForm" | "directorVersion" | "workspaceSourceRoute" | "latestAutoDirectorTask" | "latestCreationStudioTask">): NovelAutoDirectorTaskSummary | null {
  if (isV2Book(item)) return null;
  return item.narrativeForm === "short_story"
    ? item.latestCreationStudioTask ?? null
    : item.latestAutoDirectorTask ?? null;
}

function getWrittenChapterCount(item: Pick<HomeOverviewNovelItem, "narrativeForm" | "directorVersion" | "workspaceSourceRoute" | "bookProgress" | "_count">): number {
  if (typeof item.bookProgress?.writtenChapters === "number") {
    return item.bookProgress.writtenChapters;
  }
  return isV2Book(item) ? 0 : item._count.chapters;
}

function isRunningBook(item: HomeOverviewNovelItem): boolean {
  if (isV2Book(item)) {
    return item.bookProgress?.director?.status === "queued" || item.bookProgress?.director?.status === "running";
  }
  const task = getBookTask(item);
  if (!task || task.pendingManualRecovery) return false;
  return task.status === "queued" || task.status === "running";
}

function canWriteBook(item: HomeOverviewNovelItem): boolean {
  if (isV2Book(item)) {
    return item.bookProgress?.director?.status === "completed"
      && (!item.bookProgress.targetChapters || getWrittenChapterCount(item) < item.bookProgress.targetChapters);
  }
  const task = getBookTask(item);
  if (item.narrativeForm === "short_story") {
    return task?.status === "succeeded";
  }
  if (!task) return false;
  if (task.status === "succeeded") return true;
  return task.status === "waiting_approval" && task.checkpointType === "chapter_batch_ready" && !task.pendingManualRecovery;
}

function getPriorityScore(item: HomeOverviewNovelItem): number {
  const attention = item.attentionCategory ?? null;
  if (attention === "waiting_recovery") return 0;
  if (attention === "failed") return 1;
  if (attention === "waiting_confirmation") return 2;
  if (attention === "manual_paused") return 3;
  if (isRunningBook(item)) return 4;
  if (canWriteBook(item)) return 5;
  const status = isV2Book(item) ? item.bookProgress?.director?.status : getBookTask(item)?.status;
  if (status === "cancelled") return 6;
  return 7;
}

function buildEmptyOverview(): HomeOverviewResponse {
  return {
    summary: {
      totalNovels: 0,
      runningCount: 0,
      attentionCount: 0,
      waitingConfirmationCount: 0,
      manualPausedCount: 0,
      waitingRecoveryCount: 0,
      failedCount: 0,
      readyToWriteCount: 0,
      totalWrittenChapters: 0,
      worldBoundCount: 0,
      totalCharacters: 0,
      averageResourceReadyScore: null,
    },
    primaryNovel: null,
    attentionNovels: [],
    recentNovels: [],
    hasRunningWorkflow: false,
  };
}

/**
 * Full-shelf read-only overview for Home (T04).
 *
 * Aggregates across all books on the shelf (never truncated to the first 12),
 * classifies waiting_confirmation / manual_paused / waiting_recovery / failed per book,
 * and never mutates or auto-resumes any task.
 */
export async function readNovelHomeOverview(): Promise<HomeOverviewResponse> {
  const rows = await prisma.novel.findMany({
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    select: {
      id: true,
      title: true,
      description: true,
      status: true,
      writingMode: true,
      creationExperience: true,
      narrativeForm: true,
      directorVersion: true,
      directorEpoch: true,
      estimatedChapterCount: true,
      resourceReadyScore: true,
      worldId: true,
      createdAt: true,
      updatedAt: true,
      world: { select: { id: true, name: true, worldType: true } },
      novelWorld: {
        select: {
          id: true,
          title: true,
          sourceWorld: { select: { id: true, name: true, worldType: true } },
        },
      },
      _count: { select: { chapters: true, characters: true, plotBeats: true } },
    },
  });

  if (rows.length === 0) {
    return buildEmptyOverview();
  }

  const allIds = rows.map((row) => row.id);
  const unresolvedDirectorIds = rows
    .filter((row) => row.narrativeForm !== "short_story" && !row.directorVersion)
    .map((row) => row.id);

  const [manuscriptProjects, inferredV2Runs] = await Promise.all([
    prisma.manuscriptProject.findMany({
      where: { novelId: { in: allIds } },
      select: {
        novelId: true,
        _count: { select: { units: { where: { status: "active" } } } },
      },
    }),
    unresolvedDirectorIds.length > 0
      ? prisma.directorNextRun.findMany({
        where: { novelId: { in: unresolvedDirectorIds } },
        distinct: ["novelId"],
        select: { novelId: true },
      })
      : Promise.resolve([]),
  ]);

  const manuscriptByNovelId = new Map(manuscriptProjects.map((project) => [project.novelId, project._count.units]));
  const inferredV2Set = new Set(inferredV2Runs.map((run) => run.novelId));

  const resolvedMeta = rows.map((row) => {
    const hasManuscript = manuscriptByNovelId.has(row.id);
    const isShortStory = row.narrativeForm === "short_story";
    const resolvedDirectorVersion: "v1" | "v2" | undefined = isShortStory
      ? undefined
      : row.directorVersion === "v2"
        ? "v2"
        : row.directorVersion === "v1"
          ? "v1"
          : inferredV2Set.has(row.id)
            ? "v2"
            : "v1";
    const workspaceSourceRoute = hasManuscript
      ? `/novels/${encodeURIComponent(row.id)}/revision`
      : isShortStory
        ? null
        : resolvedDirectorVersion === "v2"
          ? directorSourceRoute(row.id, "v2")
          : null;
    return {
      row,
      resolvedDirectorVersion,
      workspaceSourceRoute,
      activeUnitCount: manuscriptByNovelId.get(row.id),
    };
  });

  const v1EpochByNovelId = new Map(
    resolvedMeta
      .filter((entry) => entry.row.narrativeForm !== "short_story" && entry.resolvedDirectorVersion !== "v2")
      .map((entry) => [entry.row.id, entry.row.directorEpoch ?? 0] as const),
  );
  const v1LongNovelIds = Array.from(v1EpochByNovelId.keys());
  const shortStoryIds = resolvedMeta
    .filter((entry) => entry.row.narrativeForm === "short_story")
    .map((entry) => entry.row.id);

  const [bookProgressByNovelId, autoDirectorTasksByNovelId, creationStudioTasksByNovelId] = await Promise.all([
    readNovelBookProgress(resolvedMeta.map((entry) => ({
      id: entry.row.id,
      directorVersion: entry.resolvedDirectorVersion ?? null,
      directorEpoch: entry.row.directorEpoch,
      narrativeForm: entry.row.narrativeForm,
      estimatedChapterCount: entry.row.estimatedChapterCount,
    })), { includeLatestWrittenChapter: true }),
    listLatestVisibleAutoDirectorTasksByNovelIds(v1LongNovelIds, v1EpochByNovelId),
    listLatestCreationStudioTasksByNovelIds(shortStoryIds),
  ]);

  const projectedItems: HomeOverviewNovelItem[] = resolvedMeta.map((entry) => {
    const { row, resolvedDirectorVersion, workspaceSourceRoute, activeUnitCount } = entry;
    const bookProgress = bookProgressByNovelId.get(row.id);
    const world = row.world ?? (row.novelWorld
      ? {
        id: row.novelWorld.sourceWorld?.id ?? row.novelWorld.id,
        name: row.novelWorld.sourceWorld?.name ?? row.novelWorld.title ?? "本书世界",
        worldType: row.novelWorld.sourceWorld?.worldType ?? null,
      }
      : null);
    const latestAutoDirectorTask = resolvedDirectorVersion === "v2" || bookProgress?.director
      ? null
      : autoDirectorTasksByNovelId.get(row.id) ?? null;
    const latestCreationStudioTask = row.narrativeForm === "short_story"
      ? creationStudioTasksByNovelId.get(row.id) ?? null
      : null;

    const item: HomeOverviewNovelItem = {
      id: row.id,
      title: row.title,
      description: row.description,
      status: row.status as NovelStatus,
      writingMode: row.writingMode as NovelWritingMode,
      creationExperience: row.creationExperience as CreationExperience,
      narrativeForm: row.narrativeForm as NarrativeForm,
      directorVersion: resolvedDirectorVersion,
      directorEpoch: row.directorEpoch,
      workspaceSourceRoute,
      estimatedChapterCount: row.estimatedChapterCount,
      resourceReadyScore: row.resourceReadyScore,
      worldId: row.worldId,
      world,
      bookProgress,
      latestAutoDirectorTask,
      latestCreationStudioTask,
      _count: {
        chapters: activeUnitCount === undefined ? row._count.chapters : activeUnitCount,
        characters: row._count.characters,
        plotBeats: row._count.plotBeats,
      },
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
    const attentionCategory: NovelHomeAttentionCategory | null = classifyHomeNovelAttention(item);
    return {
      ...item,
      attentionCategory,
    };
  });

  // Compute full-shelf metrics across all books.
  let runningCount = 0;
  let waitingConfirmationCount = 0;
  let manualPausedCount = 0;
  let waitingRecoveryCount = 0;
  let failedCount = 0;
  let readyToWriteCount = 0;
  let totalWrittenChapters = 0;
  let worldBoundCount = 0;
  let totalCharacters = 0;
  let resourceScoreSum = 0;
  let resourceScoreCount = 0;

  for (const item of projectedItems) {
    if (isRunningBook(item)) runningCount += 1;
    if (item.attentionCategory === "waiting_confirmation") waitingConfirmationCount += 1;
    else if (item.attentionCategory === "manual_paused") manualPausedCount += 1;
    else if (item.attentionCategory === "waiting_recovery") waitingRecoveryCount += 1;
    else if (item.attentionCategory === "failed") failedCount += 1;
    if (canWriteBook(item)) readyToWriteCount += 1;
    totalWrittenChapters += getWrittenChapterCount(item);
    if (item.world?.id || item.worldId) worldBoundCount += 1;
    totalCharacters += item._count.characters;
    if (typeof item.resourceReadyScore === "number" && Number.isFinite(item.resourceReadyScore)) {
      resourceScoreSum += item.resourceReadyScore;
      resourceScoreCount += 1;
    }
  }

  const attentionCount = waitingConfirmationCount + manualPausedCount + waitingRecoveryCount + failedCount;
  const summary: HomeShelfSummary = {
    totalNovels: projectedItems.length,
    runningCount,
    attentionCount,
    waitingConfirmationCount,
    manualPausedCount,
    waitingRecoveryCount,
    failedCount,
    readyToWriteCount,
    totalWrittenChapters,
    worldBoundCount,
    totalCharacters,
    averageResourceReadyScore: resourceScoreCount > 0 ? Math.round(resourceScoreSum / resourceScoreCount) : null,
  };

  // Preserve updatedAt desc order as tie-breaker while sorting by operational priority.
  const prioritized = projectedItems
    .map((item, index) => ({ item, index, score: getPriorityScore(item) }))
    .sort((a, b) => (a.score !== b.score ? a.score - b.score : a.index - b.index));

  const primaryNovel = prioritized[0]?.item ?? null;
  const attentionNovels = prioritized
    .filter(({ item }) => item.id !== primaryNovel?.id && Boolean(item.attentionCategory))
    .map(({ item }) => item);
  const recentNovels = projectedItems.slice(0, RECENT_NOVELS_LIMIT);

  // Hydrate covers only for displayed cards to keep full-shelf overview lightweight.
  const visibleIds = Array.from(new Set([
    ...(primaryNovel ? [primaryNovel.id] : []),
    ...attentionNovels.map((item) => item.id),
    ...recentNovels.map((item) => item.id),
  ]));

  if (visibleIds.length > 0) {
    const [coverAssets, coverTasks] = await Promise.all([
      prisma.imageAsset.findMany({
        where: { sceneType: "novel_cover", novelId: { in: visibleIds }, isPrimary: true },
        orderBy: [{ createdAt: "desc" }],
      }),
      prisma.imageGenerationTask.findMany({
        where: { sceneType: "novel_cover", novelId: { in: visibleIds } },
        orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      }),
    ]);
    const primaryCoverByNovelId = new Map<string, ReturnType<typeof toImageAsset>>();
    for (const asset of coverAssets) {
      if (asset.novelId && !primaryCoverByNovelId.has(asset.novelId)) {
        primaryCoverByNovelId.set(asset.novelId, toImageAsset(asset));
      }
    }
    const coverTaskByNovelId = new Map<string, (typeof coverTasks)[number]>();
    for (const task of coverTasks) {
      if (task.novelId && !coverTaskByNovelId.has(task.novelId)) {
        coverTaskByNovelId.set(task.novelId, task);
      }
    }
    const attachCover = (item: HomeOverviewNovelItem): HomeOverviewNovelItem => ({
      ...item,
      primaryCover: primaryCoverByNovelId.get(item.id) ?? null,
      coverGeneration: coverTaskByNovelId.has(item.id)
        ? { taskId: coverTaskByNovelId.get(item.id)!.id, status: coverTaskByNovelId.get(item.id)!.status as ImageTaskStatus }
        : null,
    });
    return {
      summary,
      primaryNovel: primaryNovel ? attachCover(primaryNovel) : null,
      attentionNovels: attentionNovels.map(attachCover),
      recentNovels: recentNovels.map(attachCover),
      hasRunningWorkflow: runningCount > 0,
    };
  }

  return {
    summary,
    primaryNovel,
    attentionNovels,
    recentNovels,
    hasRunningWorkflow: runningCount > 0,
  };
}
