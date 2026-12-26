import type {
  NovelSnapshotRestoreCopyOptions,
  NovelSnapshotRestoreCopyResult,
} from "@ai-novel/shared/types/novelSnapshot";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import { parseStoredNovelSnapshot } from "./novelSnapshotPayload";
import {
  buildSnapshotRestoreChecklist,
  isLegacyNovelSnapshot,
} from "./snapshotRestoreChecklist";

function normalizeCopyProvenance(raw: string | null | undefined): "ai_generated" | "human_edited" | "human_locked" {
  if (raw === "human_locked" || raw === "human_edited") {
    return raw;
  }
  return "ai_generated";
}

function buildCopyTitle(sourceTitle: string, requestedTitle?: string): string {
  const trimmed = requestedTitle?.trim();
  if (trimmed) return trimmed;
  return `${sourceTitle}（快照副本）`;
}

/**
 * Creates a brand-new derived novel from a snapshot without touching the original book,
 * copying billing/run records, or inheriting any background execution authorization.
 * Strictly honest on legacy snapshots: never fabricates volume plans or world/character state.
 */
export async function restoreSnapshotToNewCopy(
  novelId: string,
  snapshotId: string,
  options: NovelSnapshotRestoreCopyOptions = {},
): Promise<NovelSnapshotRestoreCopyResult> {
  const [sourceNovel, snapshot] = await Promise.all([
    prisma.novel.findUnique({
      where: { id: novelId },
      select: {
        id: true,
        title: true,
        penName: true,
        directorVersion: true,
        description: true,
        targetAudience: true,
        bookSellingPoint: true,
        competingFeel: true,
        first30ChapterPromise: true,
        commercialTagsJson: true,
        writingLanguage: true,
        narrativeForm: true,
        projectMode: true,
        creationExperience: true,
        genreId: true,
        primaryStoryModeId: true,
        secondaryStoryModeId: true,
        estimatedChapterCount: true,
        defaultChapterLength: true,
        targetWordCount: true,
        narrativePov: true,
        pacePreference: true,
        styleTone: true,
        emotionIntensity: true,
        aiFreedom: true,
        postGenerationStyleReviewEnabled: true,
        bookGoalJson: true,
      },
    }),
    prisma.novelSnapshot.findFirst({
      where: { id: snapshotId, novelId },
      select: { id: true, novelId: true, label: true, triggerType: true, snapshotData: true },
    }),
  ]);

  if (!sourceNovel) {
    throw new AppError("小说不存在。", 404, { uiMessage: { key: "serviceErrors:bookNotFound" } });
  }
  if (!snapshot) {
    throw new AppError("未找到目标版本快照。", 404, { uiMessage: { key: "serviceErrors:versionSnapshotNotFound" } });
  }

  const { payload, meta } = parseStoredNovelSnapshot(snapshot.snapshotData, snapshot.triggerType, snapshot.label);
  const coverage = meta.coverage!;
  const isLegacySnapshot = isLegacyNovelSnapshot(coverage, meta.schemaVersion);
  const copyTitle = buildCopyTitle(sourceNovel.title, options.title);
  const rawVolumes = Array.isArray(payload.volumes) ? payload.volumes : [];
  const shouldRestoreVolumePlan = rawVolumes.length > 0 && options.restoreVolumePlan !== false;
  const rawChapters = Array.isArray(payload.chapters) ? payload.chapters : [];

  const restoreChecklist = buildSnapshotRestoreChecklist({
    coverage,
    schemaVersion: meta.schemaVersion,
    targetMode: "new_copy",
  });

  const sortedChapters = [...rawChapters].sort((left, right) => {
    const leftOrder = typeof left.order === "number" && Number.isFinite(left.order) ? left.order : Number.MAX_SAFE_INTEGER;
    const rightOrder = typeof right.order === "number" && Number.isFinite(right.order) ? right.order : Number.MAX_SAFE_INTEGER;
    return leftOrder - rightOrder;
  });

  const createdNovel = await prisma.$transaction(async (tx) => {
    const novel = await tx.novel.create({
      data: {
        title: copyTitle,
        penName: sourceNovel.penName,
        directorVersion: sourceNovel.directorVersion,
        directorEpoch: 0,
        status: "draft",
        writingMode: "original",
        derivedFromNovelId: sourceNovel.id,
        description: sourceNovel.description,
        targetAudience: sourceNovel.targetAudience,
        bookSellingPoint: sourceNovel.bookSellingPoint,
        competingFeel: sourceNovel.competingFeel,
        first30ChapterPromise: sourceNovel.first30ChapterPromise,
        commercialTagsJson: sourceNovel.commercialTagsJson,
        writingLanguage: sourceNovel.writingLanguage,
        narrativeForm: sourceNovel.narrativeForm,
        projectMode: sourceNovel.projectMode,
        creationExperience: sourceNovel.creationExperience,
        genreId: sourceNovel.genreId,
        primaryStoryModeId: sourceNovel.primaryStoryModeId,
        secondaryStoryModeId: sourceNovel.secondaryStoryModeId,
        worldId: null,
        estimatedChapterCount: sourceNovel.estimatedChapterCount ?? (sortedChapters.length || null),
        defaultChapterLength: sourceNovel.defaultChapterLength,
        targetWordCount: sourceNovel.targetWordCount,
        narrativePov: sourceNovel.narrativePov,
        pacePreference: sourceNovel.pacePreference,
        styleTone: sourceNovel.styleTone,
        emotionIntensity: sourceNovel.emotionIntensity,
        aiFreedom: sourceNovel.aiFreedom,
        postGenerationStyleReviewEnabled: sourceNovel.postGenerationStyleReviewEnabled,
        bookGoalJson: sourceNovel.bookGoalJson,
        outline: payload.outline ?? null,
        structuredOutline: payload.structuredOutline ?? null,
      },
      select: { id: true, title: true, directorVersion: true },
    });

    const usedOrders = new Set<number>();
    const createdChapterIdByOrder = new Map<number, string>();
    for (let index = 0; index < sortedChapters.length; index += 1) {
      const chap = sortedChapters[index];
      let nextOrder = typeof chap.order === "number" && Number.isInteger(chap.order) && chap.order > 0
        ? chap.order
        : index + 1;
      while (usedOrders.has(nextOrder)) {
        nextOrder += 1;
      }
      usedOrders.add(nextOrder);
      const content = typeof chap.content === "string" ? chap.content : "";
      const hasProse = content.trim().length > 0;
      const createdChap = await tx.chapter.create({
        data: {
          novelId: novel.id,
          order: nextOrder,
          title: typeof chap.title === "string" && chap.title.trim() ? chap.title.trim() : `第 ${nextOrder} 章`,
          content,
          generationState: hasProse ? "drafted" : "planned",
          chapterStatus: hasProse ? "pending_review" : "unplanned",
          authorProvenance: normalizeCopyProvenance(chap.authorProvenance),
          humanEditedAt: chap.humanEditedAt ? new Date(chap.humanEditedAt) : null,
        },
        select: { id: true },
      });
      createdChapterIdByOrder.set(nextOrder, createdChap.id);
    }

    if (shouldRestoreVolumePlan) {
      const planVersion = await tx.volumePlanVersion.create({
        data: {
          novelId: novel.id,
          version: 1,
          status: "active",
          diffSummary: `从作品快照「${snapshot.label || snapshot.id.slice(0, 8)}」创建副本`,
          contentJson: JSON.stringify({ volumes: rawVolumes }),
        },
        select: { id: true },
      });

      for (let vIdx = 0; vIdx < rawVolumes.length; vIdx += 1) {
        const vol = rawVolumes[vIdx];
        const sortOrder = typeof vol.sortOrder === "number" && Number.isInteger(vol.sortOrder) && vol.sortOrder > 0
          ? vol.sortOrder
          : vIdx + 1;
        const createdVol = await tx.volumePlan.create({
          data: {
            novelId: novel.id,
            sortOrder,
            title: vol.title || `第 ${sortOrder} 卷`,
            summary: vol.summary ?? null,
            mainPromise: vol.mainPromise ?? null,
            escalationMode: vol.escalationMode ?? null,
            protagonistChange: vol.protagonistChange ?? null,
            climax: vol.climax ?? null,
            nextVolumeHook: vol.nextVolumeHook ?? null,
            resetPoint: vol.resetPoint ?? null,
            openPayoffsJson: JSON.stringify(vol.openPayoffs ?? []),
            status: vol.status ?? "active",
            sourceVersionId: planVersion.id,
          },
          select: { id: true },
        });
        const volChapters = Array.isArray(vol.chapters) ? vol.chapters : [];
        for (let cIdx = 0; cIdx < volChapters.length; cIdx += 1) {
          const planChap = volChapters[cIdx];
          const chapterOrder = typeof planChap.chapterOrder === "number" && Number.isInteger(planChap.chapterOrder) && planChap.chapterOrder > 0
            ? planChap.chapterOrder
            : cIdx + 1;
          await tx.volumeChapterPlan.create({
            data: {
              volumeId: createdVol.id,
              chapterId: createdChapterIdByOrder.get(chapterOrder) ?? null,
              chapterOrder,
              title: planChap.title || `第 ${chapterOrder} 章`,
              summary: planChap.summary ?? "",
              purpose: planChap.purpose ?? null,
              conflictLevel: planChap.conflictLevel ?? null,
              conflictLevelSource: planChap.conflictLevelSource ?? null,
              revealLevel: planChap.revealLevel ?? null,
              targetWordCount: planChap.targetWordCount ?? null,
              mustAvoid: planChap.mustAvoid ?? null,
              taskSheet: planChap.taskSheet ?? null,
              sceneCards: planChap.sceneCards ?? null,
              payoffRefsJson: JSON.stringify(planChap.payoffRefs ?? []),
            },
          });
        }
      }
    }

    return novel;
  });

  const targetRoute = createdNovel.directorVersion === "v2"
    ? `/lab/director/${encodeURIComponent(createdNovel.id)}`
    : `/novels/${encodeURIComponent(createdNovel.id)}/edit`;

  return {
    novelId: createdNovel.id,
    title: createdNovel.title,
    sourceNovelId: sourceNovel.id,
    sourceSnapshotId: snapshot.id,
    directorVersion: createdNovel.directorVersion,
    targetRoute,
    restoredChapterCount: sortedChapters.length,
    restoredVolumePlan: shouldRestoreVolumePlan,
    isLegacySnapshot,
    inheritedBackgroundAuthorization: false,
    restoreChecklist,
  };
}
