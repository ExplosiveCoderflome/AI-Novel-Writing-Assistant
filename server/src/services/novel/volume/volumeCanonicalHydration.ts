import type { VolumeChapterPlan, VolumePlanDocument } from "@ai-novel/shared/types/novel";
import { prisma } from "../../../db/prisma";
import { readPreservedChapterFields } from "../../../modules/planning/outline/constraints";
import { readPageChapterConfirmation } from "./pageContract";

export async function hydrateCanonicalChapterFields(
  novelId: string,
  document: VolumePlanDocument,
): Promise<{ document: VolumePlanDocument; changed: boolean }> {
  const chapterRows = await prisma.chapter.findMany({
    where: { novelId },
    orderBy: { order: "asc" },
    select: {
      id: true,
      order: true,
      title: true,
      expectation: true,
      targetWordCount: true,
      conflictLevel: true,
      revealLevel: true,
      mustAvoid: true,
      taskSheet: true,
      sceneCards: true,
    },
  });
  if (chapterRows.length === 0) {
    return { document, changed: false };
  }

  const chapterById = new Map(chapterRows.map((row) => [row.id, row] as const));
  const chapterByOrder = new Map(chapterRows.map((row) => [row.order, row] as const));
  const preserved = await readPreservedChapterFields(prisma, novelId);
  const confirmedPage = await readPageChapterConfirmation(prisma, novelId);
  const pageOwned = new Set(document.volumes.flatMap((v) => v.chapters).filter(confirmedPage).map((plan) => plan.id));
  let changed = false;
  const volumes = document.volumes.map((volume) => {
    const chapters = volume.chapters.map((chapter) => {
      const row = chapter.chapterId
        ? chapterById.get(chapter.chapterId) ?? chapterByOrder.get(chapter.chapterOrder)
        : chapterByOrder.get(chapter.chapterOrder);
      if (!row) {
        return chapter;
      }
      const conflictLevelSource: VolumeChapterPlan["conflictLevelSource"] = chapter.conflictLevelSource === "user" ? "user" : "ai";
      const skip = preserved.get(chapter.id);
      const nextChapter = {
        ...chapter,
        chapterId: row.id,
        chapterOrder: row.order,
        title: skip?.has("title") ? chapter.title : row.title,
        summary: pageOwned.has(chapter.id) || skip?.has("summary") ? chapter.summary : row.expectation?.trim() || chapter.summary,
        targetWordCount: row.targetWordCount ?? null,
        conflictLevel: chapter.conflictLevelSource === "user"
          ? chapter.conflictLevel ?? null
          : row.conflictLevel ?? null,
        conflictLevelSource,
        revealLevel: row.revealLevel ?? null,
        mustAvoid: row.mustAvoid ?? null,
        taskSheet: pageOwned.has(chapter.id) ? chapter.taskSheet : row.taskSheet ?? chapter.taskSheet ?? null,
        sceneCards: pageOwned.has(chapter.id) ? chapter.sceneCards : row.sceneCards ?? chapter.sceneCards ?? null,
      };
      if (JSON.stringify(nextChapter) !== JSON.stringify(chapter)) {
        changed = true;
      }
      return nextChapter;
    });
    return changed ? { ...volume, chapters } : volume;
  });

  return { document: changed ? { ...document, volumes } : document, changed };
}
