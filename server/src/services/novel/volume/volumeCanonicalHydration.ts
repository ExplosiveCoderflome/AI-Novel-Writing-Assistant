import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import type { VolumeChapterPlan, VolumePlanDocument } from "@ai-novel/shared/types/novel";
import { normalizeSyncValue, syncedChapterFields, type SyncedPlanField } from "@ai-novel/shared/utils/volumeSyncDiff";
import { VOLUME_PLAN_EXEC_BASELINE_TYPE as PLAN_EXEC_BASELINE_TYPE } from "../../../modules/director/domain/auxiliaryArtifacts";
import { prisma } from "../../../db/prisma";
import { readPreservedChapterFields } from "../../../modules/planning/outline/constraints";
import { readPageChapterConfirmation } from "./pageContract";

const PLAN_EXEC_BASELINE_SCOPE = "book";

type PlanFieldExecBaseline = Partial<Record<SyncedPlanField, string>>;
type NovelPlanExecBaselineMap = Record<string, PlanFieldExecBaseline>;

function baselineRowId(novelId: string): string {
  return `${novelId}:${PLAN_EXEC_BASELINE_TYPE}:1`;
}

function baselineKey(document: VolumePlanDocument, plan: VolumeChapterPlan): string {
  return JSON.stringify([document.activeVersionId, plan.id, plan.chapterId]);
}

// Keep a digest rather than duplicating potentially long task sheets and scene cards.
function fingerprint(value: string | number | null | undefined): string {
  return createHash("sha256").update(JSON.stringify(normalizeSyncValue(value))).digest("hex");
}

async function readPlanExecBaselineMap(
  db: Prisma.TransactionClient | typeof prisma,
  novelId: string,
): Promise<NovelPlanExecBaselineMap> {
  if (typeof db.directorNextArtifact?.findUnique !== "function") return {};
  const row = await db.directorNextArtifact.findUnique({
    where: { id: baselineRowId(novelId) },
    select: { contentRef: true },
  });
  if (!row?.contentRef) return {};
  const parsed = JSON.parse(row.contentRef);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("无法读取分卷与章节的同步记录。");
  }
  return parsed as NovelPlanExecBaselineMap;
}

async function writePlanExecBaselineMap(
  tx: Prisma.TransactionClient,
  novelId: string,
  map: NovelPlanExecBaselineMap,
): Promise<void> {
  if (typeof tx.directorNextArtifact?.upsert !== "function") {
    return;
  }
  const id = baselineRowId(novelId);
  if (Object.keys(map).length === 0) {
    if (typeof tx.directorNextArtifact?.deleteMany === "function") {
      await tx.directorNextArtifact.deleteMany({ where: { id } });
    }
    return;
  }
  const contentRef = JSON.stringify(map);
  const contentHash = createHash("sha256").update(contentRef).digest("hex").slice(0, 24);
  await tx.directorNextArtifact.upsert({
    where: { id },
    create: {
      id,
      novelId,
      type: PLAN_EXEC_BASELINE_TYPE,
      scope: PLAN_EXEC_BASELINE_SCOPE,
      version: 1,
      status: "confirmed",
      protectedUserContent: false,
      contentRef,
      contentHash,
    },
    update: {
      contentRef,
      contentHash,
    },
  });
}

// Capture only the fields where a planning-side edit has not yet reached the Chapter row.
export async function recordUnsyncedPlanExecBaselines(
  tx: Prisma.TransactionClient,
  novelId: string,
  previousDocument: VolumePlanDocument | null,
  nextDocument: VolumePlanDocument,
): Promise<void> {
  if (typeof tx.chapter?.findMany !== "function" || typeof tx.directorNextArtifact?.upsert !== "function") {
    return;
  }
  const linkedPlans = nextDocument.volumes
    .flatMap((v) => v.chapters)
    .filter((c): c is VolumeChapterPlan & { chapterId: string } => Boolean(c.chapterId));
  if (linkedPlans.length === 0) {
    await writePlanExecBaselineMap(tx, novelId, {});
    return;
  }
  const [execRows, existingMap] = await Promise.all([
    tx.chapter.findMany({
      where: {
        novelId,
        id: { in: Array.from(new Set(linkedPlans.map((c) => c.chapterId))) },
      },
      select: {
        id: true,
        title: true,
        expectation: true,
        targetWordCount: true,
        conflictLevel: true,
        revealLevel: true,
        mustAvoid: true,
        taskSheet: true,
        sceneCards: true,
      },
    }),
    readPlanExecBaselineMap(tx, novelId),
  ]);
  const execById = new Map(execRows.map((row) => [row.id, row]));
  const prevByPlanId = new Map(
    (previousDocument?.volumes ?? []).flatMap((v) => v.chapters.map((c) => [c.id, c] as const)),
  );
  const nextMap: NovelPlanExecBaselineMap = {};

  for (const plan of linkedPlans) {
    const execRow = execById.get(plan.chapterId);
    if (!execRow) continue;
    const prevPlan = prevByPlanId.get(plan.id);
    const key = baselineKey(nextDocument, plan);
    const prevBaseline = existingMap[key];
    const nextBaseline: PlanFieldExecBaseline = {};
    for (const { planField, dbColumn } of syncedChapterFields) {
      const value = normalizeSyncValue(plan[planField]);
      if (value === normalizeSyncValue(execRow[dbColumn])) continue;
      if (!prevPlan || prevPlan.chapterId !== plan.chapterId || value !== normalizeSyncValue(prevPlan[planField])) {
        nextBaseline[planField] = fingerprint(execRow[dbColumn]);
      } else if (prevBaseline?.[planField]) {
        nextBaseline[planField] = prevBaseline[planField];
      }
    }

    if (Object.keys(nextBaseline).length > 0) {
      nextMap[key] = nextBaseline;
    }
  }

  await writePlanExecBaselineMap(tx, novelId, nextMap);
}

// Project explicit links only. A newly authored chapter can share an unlinked plan's order.
export async function hydrateCanonicalChapterFields(
  novelId: string,
  document: VolumePlanDocument,
): Promise<{ document: VolumePlanDocument; changed: boolean }> {
  const [chapterRows, baselineMap] = await Promise.all([
    prisma.chapter.findMany({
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
    }),
    readPlanExecBaselineMap(prisma, novelId),
  ]);
  if (chapterRows.length === 0) {
    return { document, changed: false };
  }

  const chapterById = new Map(chapterRows.map((row) => [row.id, row] as const));
  const preserved = await readPreservedChapterFields(prisma, novelId);
  const confirmedPage = await readPageChapterConfirmation(prisma, novelId);
  const pageOwned = new Set(document.volumes.flatMap((v) => v.chapters).filter(confirmedPage).map((plan) => plan.id));
  let changed = false;
  const volumes = document.volumes.map((volume) => {
    let volumeChanged = false;
    const chapters = volume.chapters.map((chapter) => {
      const row = chapter.chapterId ? chapterById.get(chapter.chapterId) : undefined;
      if (!row) {
        return chapter;
      }
      const planBaseline = baselineMap[baselineKey(document, chapter)];
      const keepPlanField = (field: SyncedPlanField): boolean => {
        const saved = planBaseline?.[field];
        return !!saved && saved === fingerprint(row[field === "summary" ? "expectation" : field]);
      };
      const conflictLevelSource: VolumeChapterPlan["conflictLevelSource"] = chapter.conflictLevelSource === "user" ? "user" : "ai";
      const skip = preserved.get(chapter.id);
      const nextChapter: VolumeChapterPlan = {
        ...chapter,
        chapterId: row.id,
        chapterOrder: row.order,
        title: skip?.has("title") || keepPlanField("title") ? chapter.title : row.title,
        summary: pageOwned.has(chapter.id) || skip?.has("summary") || keepPlanField("summary")
          ? chapter.summary
          : row.expectation?.trim() || chapter.summary,
        targetWordCount: keepPlanField("targetWordCount") ? chapter.targetWordCount ?? null : row.targetWordCount ?? null,
        conflictLevel: chapter.conflictLevelSource === "user" || keepPlanField("conflictLevel")
          ? chapter.conflictLevel ?? null
          : row.conflictLevel ?? null,
        conflictLevelSource,
        revealLevel: keepPlanField("revealLevel") ? chapter.revealLevel ?? null : row.revealLevel ?? null,
        mustAvoid: keepPlanField("mustAvoid") ? chapter.mustAvoid ?? null : row.mustAvoid ?? null,
        taskSheet: pageOwned.has(chapter.id) || keepPlanField("taskSheet")
          ? chapter.taskSheet
          : row.taskSheet ?? chapter.taskSheet ?? null,
        sceneCards: pageOwned.has(chapter.id) || keepPlanField("sceneCards")
          ? chapter.sceneCards
          : row.sceneCards ?? chapter.sceneCards ?? null,
      };
      if (JSON.stringify(nextChapter) !== JSON.stringify(chapter)) {
        changed = true;
        volumeChanged = true;
      }
      return nextChapter;
    });
    return volumeChanged ? { ...volume, chapters } : volume;
  });

  return { document: changed ? { ...document, volumes } : document, changed };
}
