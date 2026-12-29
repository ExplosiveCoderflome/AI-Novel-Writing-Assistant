import type { VolumeChapterPlan, VolumePlan } from "@ai-novel/shared/types/novel";
import type {
  NovelSnapshotRestoreCopyOptions,
  NovelSnapshotRestoreCopyResult,
} from "@ai-novel/shared/types/novelSnapshot";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import { buildDerivedStructuredOutlineFromVolumes } from "../volume/volumePlanUtils";
import {
  buildVolumeWorkspaceDocument,
  serializeVolumeWorkspaceDocument,
} from "../volume/volumeWorkspaceDocument";
import { normalizeSnapshotText, parseStoredNovelSnapshot } from "./novelSnapshotPayload";
import { isInternalNovelSnapshotTrigger } from "./internalNovelSnapshots";
import {
  buildSnapshotRestoreChecklist,
  isLegacyNovelSnapshot,
} from "./snapshotRestoreChecklist";

function parsePositiveInt(value: unknown): number | null {
  if (typeof value === "number" && Number.isInteger(value) && value > 0) {
    return value;
  }
  return null;
}

function sanitizeStructuredOutlineNode(
  node: unknown,
  createdChapterIdBySourceId: ReadonlyMap<string, string>,
  createdChapterIdByOrder: ReadonlyMap<number, string>,
): unknown {
  if (Array.isArray(node)) {
    return node.map((item) =>
      sanitizeStructuredOutlineNode(item, createdChapterIdBySourceId, createdChapterIdByOrder),
    );
  }
  if (!node || typeof node !== "object") {
    return node;
  }

  const record = node as Record<string, unknown>;
  const nodeOrder =
    parsePositiveInt(record.order)
    ?? parsePositiveInt(record.chapterOrder)
    ?? parsePositiveInt(record.chapter)
    ?? parsePositiveInt(record.chapterNo);

  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (key === "plannedCharacterIds" || key === "planned_character_ids") {
      continue;
    }
    if (key === "chapter_id" || key === "chapterId") {
      const sourceId = typeof value === "string" && value.trim() ? value.trim() : null;
      const mapped =
        (sourceId ? createdChapterIdBySourceId.get(sourceId) : undefined)
        ?? (nodeOrder !== null ? createdChapterIdByOrder.get(nodeOrder) : undefined);
      if (mapped) {
        next[key] = mapped;
      }
      continue;
    }
    next[key] = sanitizeStructuredOutlineNode(
      value,
      createdChapterIdBySourceId,
      createdChapterIdByOrder,
    );
  }
  return next;
}

function remapStructuredOutlineForCopy(params: {
  rawStructuredOutline: string | null | undefined;
  rawVolumes: readonly VolumePlan[];
  remappedVolumes: readonly VolumePlan[];
  derivedStructuredOutline: string | null;
  createdChapterIdBySourceId: ReadonlyMap<string, string>;
  createdChapterIdByOrder: ReadonlyMap<number, string>;
}): string | null {
  const {
    rawStructuredOutline,
    rawVolumes,
    remappedVolumes,
    derivedStructuredOutline,
    createdChapterIdBySourceId,
    createdChapterIdByOrder,
  } = params;
  if (rawStructuredOutline === null || rawStructuredOutline === undefined) {
    return null;
  }
  if (!rawStructuredOutline.trim()) {
    return rawStructuredOutline;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawStructuredOutline);
  } catch {
    return rawStructuredOutline;
  }

  if (remappedVolumes.length > 0 && derivedStructuredOutline !== null) {
    try {
      const sourceDerived = buildDerivedStructuredOutlineFromVolumes([...rawVolumes]);
      if (normalizeSnapshotText(rawStructuredOutline) === normalizeSnapshotText(sourceDerived)) {
        return derivedStructuredOutline;
      }
    } catch {
      // Fall through to recursive JSON remapping.
    }
  }

  const sanitized = sanitizeStructuredOutlineNode(
    parsed,
    createdChapterIdBySourceId,
    createdChapterIdByOrder,
  );
  return JSON.stringify(sanitized, null, 2);
}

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
  if (!snapshot || isInternalNovelSnapshotTrigger(snapshot.triggerType)) {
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
        structuredOutline: null,
      },
      select: { id: true, title: true, directorVersion: true },
    });

    const usedOrders = new Set<number>();
    const createdChapterIdByOrder = new Map<number, string>();
    const createdChapterIdBySourceId = new Map<string, string>();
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
      if (typeof chap.id === "string" && chap.id.trim()) {
        createdChapterIdBySourceId.set(chap.id.trim(), createdChap.id);
      }
    }

    const remappedVolumes: VolumePlan[] = [];
    let copyDerivedStructuredOutline: string | null = null;
    if (shouldRestoreVolumePlan) {
      const planVersion = await tx.volumePlanVersion.create({
        data: {
          novelId: novel.id,
          version: 1,
          status: "active",
          diffSummary: `从作品快照「${snapshot.label || snapshot.id.slice(0, 8)}」创建副本`,
          contentJson: "{}",
        },
        select: { id: true },
      });

      const usedSortOrders = new Set<number>();
      const usedPlanChapterOrders = new Set<number>();
      for (let vIdx = 0; vIdx < rawVolumes.length; vIdx += 1) {
        const vol = rawVolumes[vIdx];
        let sortOrder = typeof vol.sortOrder === "number" && Number.isInteger(vol.sortOrder) && vol.sortOrder > 0
          ? vol.sortOrder
          : vIdx + 1;
        while (usedSortOrders.has(sortOrder)) {
          sortOrder += 1;
        }
        usedSortOrders.add(sortOrder);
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
        const remappedChapters: VolumeChapterPlan[] = [];
        for (let cIdx = 0; cIdx < volChapters.length; cIdx += 1) {
          const planChap = volChapters[cIdx];
          let chapterOrder = typeof planChap.chapterOrder === "number" && Number.isInteger(planChap.chapterOrder) && planChap.chapterOrder > 0
            ? planChap.chapterOrder
            : cIdx + 1;
          while (usedPlanChapterOrders.has(chapterOrder)) {
            chapterOrder += 1;
          }
          usedPlanChapterOrders.add(chapterOrder);
          const sourceLinkedChapterId = typeof planChap.chapterId === "string" && planChap.chapterId.trim()
            ? planChap.chapterId.trim()
            : null;
          const remappedChapterId =
            (sourceLinkedChapterId ? createdChapterIdBySourceId.get(sourceLinkedChapterId) : undefined)
            ?? createdChapterIdByOrder.get(chapterOrder)
            ?? null;
          const title = typeof planChap.title === "string" && planChap.title.trim()
            ? planChap.title.trim()
            : `第 ${chapterOrder} 章`;
          const summary = typeof planChap.summary === "string" && planChap.summary.trim()
            ? planChap.summary.trim()
            : title;
          const payoffRefs = Array.isArray(planChap.payoffRefs) ? planChap.payoffRefs : [];
          const createdPlanChap = await tx.volumeChapterPlan.create({
            data: {
              volumeId: createdVol.id,
              chapterId: remappedChapterId,
              chapterOrder,
              title,
              summary,
              purpose: planChap.purpose ?? null,
              conflictLevel: planChap.conflictLevel ?? null,
              conflictLevelSource: planChap.conflictLevelSource ?? null,
              revealLevel: planChap.revealLevel ?? null,
              targetWordCount: planChap.targetWordCount ?? null,
              mustAvoid: planChap.mustAvoid ?? null,
              taskSheet: planChap.taskSheet ?? null,
              sceneCards: planChap.sceneCards ?? null,
              payoffRefsJson: JSON.stringify(payoffRefs),
            },
            select: { id: true },
          });
          const { plannedCharacterIds: _plannedCharacterIds, ...restPlanChap } = planChap;
          remappedChapters.push({
            ...restPlanChap,
            id: createdPlanChap.id,
            volumeId: createdVol.id,
            chapterId: remappedChapterId,
            chapterOrder,
            title,
            summary,
            payoffRefs,
          });
        }
        remappedVolumes.push({
          ...vol,
          id: createdVol.id,
          novelId: novel.id,
          sortOrder,
          title: vol.title || `第 ${sortOrder} 卷`,
          openPayoffs: Array.isArray(vol.openPayoffs) ? vol.openPayoffs : [],
          status: vol.status ?? "active",
          sourceVersionId: planVersion.id,
          chapters: remappedChapters,
        });
      }

      const copyDocument = buildVolumeWorkspaceDocument({
        novelId: novel.id,
        volumes: remappedVolumes,
        source: "volume",
        activeVersionId: planVersion.id,
      });
      copyDerivedStructuredOutline = copyDocument.derivedStructuredOutline;
      await tx.volumePlanVersion.update({
        where: { id: planVersion.id },
        data: {
          contentJson: serializeVolumeWorkspaceDocument(copyDocument),
        },
      });
    }

    const remappedStructuredOutline = remapStructuredOutlineForCopy({
      rawStructuredOutline: payload.structuredOutline,
      rawVolumes,
      remappedVolumes,
      derivedStructuredOutline: copyDerivedStructuredOutline,
      createdChapterIdBySourceId,
      createdChapterIdByOrder,
    });
    if (remappedStructuredOutline !== null) {
      await tx.novel.update({
        where: { id: novel.id },
        data: { structuredOutline: remappedStructuredOutline },
      });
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
