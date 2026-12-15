import { randomUUID } from "node:crypto";
import { assertOutlineWorkspaceWrite } from "../../../modules/planning/outline/constraints";
import type { VolumeChapterPlan, VolumePlan, VolumePlanDocument } from "@ai-novel/shared/types/novel";
import type { Prisma } from "@prisma/client";
import { prisma } from "../../../db/prisma";
import { withSqliteRetry } from "../../../db/sqliteRetry";
import {
  buildFallbackVolumesFromLegacy,
  type LegacyVolumeSource,
} from "./volumePlanUtils";
import { type DbClient, mapVolumeRow } from "./volumeModels";
import {
  buildVolumeWorkspaceDocument,
  normalizeVolumeWorkspaceDocument,
  serializeVolumeWorkspaceDocument,
} from "./volumeWorkspaceDocument";

export const VOLUME_WORKSPACE_TRANSACTION_TIMEOUT_MS = 60_000;

export function runVolumeWorkspaceTransaction<T>(
  runner: (tx: Prisma.TransactionClient) => Promise<T> | T,
): Promise<T> {
  return withSqliteRetry(
    () => prisma.$transaction(async (tx) => runner(tx), {
      timeout: VOLUME_WORKSPACE_TRANSACTION_TIMEOUT_MS,
    }),
    {
      label: "volume.workspace.transaction",
      retryDelaysMs: [500, 1500, 3000, 6000],
    },
  );
}

export async function listActiveVolumeRows(novelId: string, db: DbClient = prisma): Promise<VolumePlan[]> {
  const rows = await db.volumePlan.findMany({
    where: { novelId },
    include: {
      chapters: {
        orderBy: { chapterOrder: "asc" },
      },
    },
    orderBy: { sortOrder: "asc" },
  });
  return rows.map(mapVolumeRow);
}

export async function getActiveVersionRow(novelId: string, db: DbClient = prisma) {
  return db.volumePlanVersion.findFirst({
    where: { novelId, status: "active" },
    orderBy: [{ version: "desc" }],
  });
}

export async function getLatestVersionRow(novelId: string, db: DbClient = prisma) {
  return db.volumePlanVersion.findFirst({
    where: { novelId },
    orderBy: [{ version: "desc" }],
  });
}

async function syncArcCompatibility(
  tx: Prisma.TransactionClient,
  novelId: string,
  volumes: VolumePlan[],
): Promise<void> {
  const externalRefs = volumes.map((volume) => `volume:${volume.sortOrder}`);
  await tx.storyPlan.deleteMany({
    where: {
      novelId,
      level: "arc",
      externalRef: {
        startsWith: "volume:",
        notIn: externalRefs,
      },
    },
  });

  for (const volume of volumes) await syncVolumeArc(tx, novelId, volume);
}

type VolumeReviewField = typeof import("@ai-novel/shared/types/director/revision").volumeReviewFields[number];

export async function syncVolumeArc(tx: Prisma.TransactionClient, novelId: string, volume: VolumePlan, editedFields?: VolumeReviewField[]) {
  const externalRef = `volume:${volume.sortOrder}`;
  const existing = await tx.storyPlan.findFirst({
    where: { novelId, level: "arc", externalRef },
    select: { id: true, rawPlanJson: true },
  });
  const objective = volume.mainPromise ?? volume.summary ?? `推进第${volume.sortOrder}卷主线。`;
  if (existing && editedFields) {
    const raw = JSON.parse(existing.rawPlanJson ?? "{}");
    for (const field of editedFields) raw[field] = volume[field] ?? null;
    await tx.storyPlan.update({where: {id: existing.id}, data: {
      rawPlanJson: JSON.stringify(raw),
      ...(editedFields.includes("mainPromise") || (!volume.mainPromise && editedFields.includes("summary")) ? {objective} : {}),
      ...(editedFields.includes("nextVolumeHook") ? {hookTarget: volume.nextVolumeHook ?? null} : {}),
    }});
    return;
  }
  const payload = {
    title: volume.title,
    objective,
    phaseLabel: volume.escalationMode ?? null,
    hookTarget: volume.nextVolumeHook ?? null,
    rawPlanJson: JSON.stringify({
      volumeTitle: volume.title,
      summary: volume.summary,
      openingHook: volume.openingHook,
      mainPromise: volume.mainPromise,
      primaryPressureSource: volume.primaryPressureSource,
      coreSellingPoint: volume.coreSellingPoint,
      escalationMode: volume.escalationMode,
      protagonistChange: volume.protagonistChange,
      midVolumeRisk: volume.midVolumeRisk,
      climax: volume.climax,
      payoffType: volume.payoffType,
      nextVolumeHook: volume.nextVolumeHook,
      resetPoint: volume.resetPoint,
      openPayoffs: volume.openPayoffs,
      chapters: volume.chapters.map((chapter) => ({
        chapterOrder: chapter.chapterOrder,
        beatKey: chapter.beatKey ?? null,
        title: chapter.title,
        summary: chapter.summary,
      })),
    }),
    revealsJson: volume.openPayoffs.length > 0 ? JSON.stringify(volume.openPayoffs) : null,
    mustAdvanceJson: JSON.stringify(volume.chapters.map((chapter) => `第${chapter.chapterOrder}章 ${chapter.title}`)),
    status: "active",
    externalRef,
  };
  if (existing) {
    await tx.storyPlan.update({
      where: { id: existing.id },
      data: payload,
    });
  } else {
    await tx.storyPlan.create({
      data: {
        novelId,
        level: "arc",
        ...payload,
      },
    });
  }
}

function toVolumePlanData(
  novelId: string,
  volume: VolumePlan,
  sourceVersionId: string | null,
): Prisma.VolumePlanUncheckedCreateInput {
  return {
    id: volume.id,
    novelId,
    sortOrder: volume.sortOrder,
    title: volume.title,
    summary: volume.summary ?? null,
    mainPromise: volume.mainPromise ?? null,
    escalationMode: volume.escalationMode ?? null,
    protagonistChange: volume.protagonistChange ?? null,
    climax: volume.climax ?? null,
    nextVolumeHook: volume.nextVolumeHook ?? null,
    resetPoint: volume.resetPoint ?? null,
    openPayoffsJson: JSON.stringify(volume.openPayoffs),
    status: volume.status,
    sourceVersionId,
  };
}

function toVolumePlanUpdateData(
  novelId: string,
  volume: VolumePlan,
  sourceVersionId: string | null,
): Prisma.VolumePlanUncheckedUpdateInput {
  const { id: _id, ...data } = toVolumePlanData(novelId, volume, sourceVersionId);
  return data;
}

function resolveIncomingConflictLevelSource(
  chapter: VolumeChapterPlan,
  hasConflictLevel: boolean,
  hasConflictLevelSource: boolean,
): VolumeChapterPlan["conflictLevelSource"] {
  if (!hasConflictLevel) {
    return chapter.conflictLevelSource ?? null;
  }
  if (chapter.conflictLevelSource !== undefined && chapter.conflictLevelSource !== null) {
    return chapter.conflictLevelSource;
  }
  if (hasConflictLevelSource && chapter.conflictLevel === null) {
    return null;
  }
  return "ai";
}

function toVolumeChapterPlanData(volumeId: string, chapter: VolumeChapterPlan): Prisma.VolumeChapterPlanUncheckedCreateInput {
  const hasConflictLevel = Object.prototype.hasOwnProperty.call(chapter, "conflictLevel");
  const hasConflictLevelSource = Object.prototype.hasOwnProperty.call(chapter, "conflictLevelSource");
  const conflictLevelSource = resolveIncomingConflictLevelSource(chapter, hasConflictLevel, hasConflictLevelSource);
  return {
    id: chapter.id,
    volumeId,
    chapterId: chapter.chapterId ?? null,
    chapterOrder: chapter.chapterOrder,
    title: chapter.title,
    summary: chapter.summary,
    purpose: chapter.purpose ?? null,
    conflictLevel: chapter.conflictLevel ?? null,
    conflictLevelSource,
    revealLevel: chapter.revealLevel ?? null,
    targetWordCount: chapter.targetWordCount ?? null,
    mustAvoid: chapter.mustAvoid ?? null,
    taskSheet: chapter.taskSheet ?? null,
    sceneCards: chapter.sceneCards ?? null,
    payoffRefsJson: JSON.stringify(chapter.payoffRefs),
  };
}

function isExplicitConflictLevelRelease(params: {
  existingSource?: string | null;
  existingValue?: number | null;
  incomingSource?: VolumeChapterPlan["conflictLevelSource"];
  incomingValue?: number | null;
  hasConflictLevel: boolean;
}): boolean {
  return params.existingSource === "user"
    && params.incomingSource === "ai"
    && params.hasConflictLevel
    && (params.existingValue ?? null) === (params.incomingValue ?? null);
}

function shouldPreserveUserConflictLevel(params: {
  existingSource?: string | null;
  existingValue?: number | null;
  incomingSource?: VolumeChapterPlan["conflictLevelSource"];
  incomingValue?: number | null;
  hasConflictLevel: boolean;
  hasConflictLevelSource: boolean;
}): boolean {
  const hasConflictPatch = params.hasConflictLevel || params.hasConflictLevelSource;
  return params.existingSource === "user"
    && params.incomingSource !== "user"
    && hasConflictPatch
    && !isExplicitConflictLevelRelease(params);
}

function toVolumeChapterPlanUpdateData(
  volumeId: string,
  chapter: VolumeChapterPlan,
  existingChapter?: ExistingVolumeWorkspaceRow["chapters"][number],
): Prisma.VolumeChapterPlanUncheckedUpdateInput {
  const { id: _id, conflictLevel, conflictLevelSource, ...baseData } = toVolumeChapterPlanData(volumeId, chapter);
  const data: Prisma.VolumeChapterPlanUncheckedUpdateInput = baseData;
  const hasConflictLevel = Object.prototype.hasOwnProperty.call(chapter, "conflictLevel");
  const hasConflictLevelSource = Object.prototype.hasOwnProperty.call(chapter, "conflictLevelSource");
  const incomingSource = resolveIncomingConflictLevelSource(chapter, hasConflictLevel, hasConflictLevelSource);
  const preserveUserConflictLevel = shouldPreserveUserConflictLevel({
    existingSource: existingChapter?.conflictLevelSource,
    existingValue: existingChapter?.conflictLevel,
    incomingSource,
    incomingValue: chapter.conflictLevel ?? null,
    hasConflictLevel,
    hasConflictLevelSource,
  });
  if (hasConflictLevel) {
    if (!preserveUserConflictLevel) {
      data.conflictLevel = conflictLevel;
      data.conflictLevelSource = incomingSource;
    }
  } else if (hasConflictLevelSource) {
    if (!preserveUserConflictLevel) {
      data.conflictLevelSource = conflictLevelSource;
    }
  }
  return data;
}

type ExistingVolumeWorkspaceRow = Prisma.VolumePlanGetPayload<{
  select: {
    id: true;
    sortOrder: true;
    title: true;
    summary: true;
    mainPromise: true;
    escalationMode: true;
    protagonistChange: true;
    climax: true;
    nextVolumeHook: true;
    resetPoint: true;
    openPayoffsJson: true;
    status: true;
    sourceVersionId: true;
    chapters: {
      select: {
        id: true;
        volumeId: true;
        chapterId: true;
        chapterOrder: true;
        title: true;
        summary: true;
        purpose: true;
        conflictLevel: true;
        conflictLevelSource: true;
        revealLevel: true;
        targetWordCount: true;
        mustAvoid: true;
        taskSheet: true;
        sceneCards: true;
        payoffRefsJson: true;
      };
    };
  };
}>;

function sameNullableText(left: string | null | undefined, right: string | null | undefined): boolean {
  return (left ?? null) === (right ?? null);
}

export function isVolumeRowCurrent(
  row: Omit<ExistingVolumeWorkspaceRow, "chapters">,
  volume: VolumePlan,
  sourceVersionId: string | null,
): boolean {
  return row.sortOrder === volume.sortOrder
    && row.title === volume.title
    && sameNullableText(row.summary, volume.summary)
    && sameNullableText(row.mainPromise, volume.mainPromise)
    && sameNullableText(row.escalationMode, volume.escalationMode)
    && sameNullableText(row.protagonistChange, volume.protagonistChange)
    && sameNullableText(row.climax, volume.climax)
    && sameNullableText(row.nextVolumeHook, volume.nextVolumeHook)
    && sameNullableText(row.resetPoint, volume.resetPoint)
    && sameNullableText(row.openPayoffsJson, JSON.stringify(volume.openPayoffs))
    && row.status === volume.status
    && sameNullableText(row.sourceVersionId, sourceVersionId);
}

function isChapterRowCurrent(
  row: ExistingVolumeWorkspaceRow["chapters"][number],
  volumeId: string,
  chapter: VolumeChapterPlan,
): boolean {
  const hasConflictLevel = Object.prototype.hasOwnProperty.call(chapter, "conflictLevel");
  const hasConflictLevelSource = Object.prototype.hasOwnProperty.call(chapter, "conflictLevelSource");
  const incomingSource = resolveIncomingConflictLevelSource(chapter, hasConflictLevel, hasConflictLevelSource);
  const preserveUserConflictLevel = shouldPreserveUserConflictLevel({
    existingSource: row.conflictLevelSource,
    existingValue: row.conflictLevel,
    incomingSource,
    incomingValue: chapter.conflictLevel ?? null,
    hasConflictLevel,
    hasConflictLevelSource,
  });
  return row.volumeId === volumeId
    && sameNullableText(row.chapterId, chapter.chapterId)
    && row.chapterOrder === chapter.chapterOrder
    && row.title === chapter.title
    && row.summary === chapter.summary
    && sameNullableText(row.purpose, chapter.purpose)
    && (
      preserveUserConflictLevel
      || !hasConflictLevel
      || (row.conflictLevel ?? null) === (chapter.conflictLevel ?? null)
    )
    && (
      preserveUserConflictLevel
      || (!hasConflictLevel && !hasConflictLevelSource)
      || sameNullableText(row.conflictLevelSource, incomingSource)
    )
    && (row.revealLevel ?? null) === (chapter.revealLevel ?? null)
    && (row.targetWordCount ?? null) === (chapter.targetWordCount ?? null)
    && sameNullableText(row.mustAvoid, chapter.mustAvoid)
    && sameNullableText(row.taskSheet, chapter.taskSheet)
    && sameNullableText(row.sceneCards, chapter.sceneCards)
    && sameNullableText(row.payoffRefsJson, JSON.stringify(chapter.payoffRefs));
}

function requiresOrderParking(existingVolumes: ExistingVolumeWorkspaceRow[], document: VolumePlanDocument): boolean {
  const volumeIdBySortOrder = new Map(existingVolumes.map((volume) => [volume.sortOrder, volume.id]));
  for (const volume of document.volumes) {
    const existingVolumeId = volumeIdBySortOrder.get(volume.sortOrder);
    if (existingVolumeId && existingVolumeId !== volume.id) {
      return true;
    }
  }

  const chapterIdByVolumeAndOrder = new Map<string, string>();
  for (const volume of existingVolumes) {
    for (const chapter of volume.chapters) {
      chapterIdByVolumeAndOrder.set(`${chapter.volumeId}:${chapter.chapterOrder}`, chapter.id);
    }
  }
  for (const volume of document.volumes) {
    for (const chapter of volume.chapters) {
      const existingChapterId = chapterIdByVolumeAndOrder.get(`${volume.id}:${chapter.chapterOrder}`);
      if (existingChapterId && existingChapterId !== chapter.id) {
        return true;
      }
    }
  }
  return false;
}

function assertUniqueWorkspaceOrders(document: VolumePlanDocument): void {
  const volumeOrders = new Set<number>();
  for (const volume of document.volumes) {
    if (volumeOrders.has(volume.sortOrder)) {
      throw new Error(`卷规划中存在重复的卷序号 ${volume.sortOrder}，请调整序号后重新保存。`);
    }
    volumeOrders.add(volume.sortOrder);
    const chapterOrders = new Set<number>();
    for (const chapter of volume.chapters) {
      if (chapterOrders.has(chapter.chapterOrder)) {
        throw new Error(`《${volume.title}》中存在重复的章节序号 ${chapter.chapterOrder}，请调整本卷章节序号后重新保存。`);
      }
      chapterOrders.add(chapter.chapterOrder);
    }
  }
}

async function parkExistingVolumeWorkspaceRows(
  tx: Prisma.TransactionClient,
  existingVolumes: ExistingVolumeWorkspaceRow[],
): Promise<void> {
  let parkedChapterOrder = -1;
  for (const volume of existingVolumes) {
    for (const chapter of volume.chapters) {
      await tx.volumeChapterPlan.update({
        where: { id: chapter.id },
        data: { chapterOrder: parkedChapterOrder },
      });
      parkedChapterOrder -= 1;
    }
  }

  let parkedVolumeOrder = -1;
  for (const volume of existingVolumes) {
    await tx.volumePlan.update({
      where: { id: volume.id },
      data: { sortOrder: parkedVolumeOrder },
    });
    parkedVolumeOrder -= 1;
  }
}

export async function persistActiveVolumeWorkspace(
  tx: Prisma.TransactionClient,
  novelId: string,
  document: VolumePlanDocument,
  sourceVersionId: string | null,
  options: {
    syncDerivedOutline?: boolean;
    previousDerivedOutline?: string | null;
    previousDerivedStructuredOutline?: string | null;
  } = {},
): Promise<void> {
  assertUniqueWorkspaceOrders(document);
  await assertOutlineWorkspaceWrite(tx, novelId, document);
  const existingVolumes = await tx.volumePlan.findMany({
    where: { novelId },
    select: {
      id: true,
      sortOrder: true,
      title: true,
      summary: true,
      mainPromise: true,
      escalationMode: true,
      protagonistChange: true,
      climax: true,
      nextVolumeHook: true,
      resetPoint: true,
      openPayoffsJson: true,
      status: true,
      sourceVersionId: true,
      chapters: {
        select: {
          id: true,
          volumeId: true,
          chapterId: true,
          chapterOrder: true,
          title: true,
          summary: true,
          purpose: true,
          conflictLevel: true,
          conflictLevelSource: true,
          revealLevel: true,
          targetWordCount: true,
          mustAvoid: true,
          taskSheet: true,
          sceneCards: true,
          payoffRefsJson: true,
        },
      },
    },
    orderBy: { sortOrder: "asc" },
  });
  const shouldParkOrders = requiresOrderParking(existingVolumes, document);
  if (shouldParkOrders) {
    await parkExistingVolumeWorkspaceRows(tx, existingVolumes);
  }

  const nextVolumeIds = new Set(document.volumes.map((volume) => volume.id));
  const nextChapterIds = new Set(document.volumes.flatMap((volume) => volume.chapters.map((chapter) => chapter.id)));
  const existingVolumeById = new Map(existingVolumes.map((volume) => [volume.id, volume]));
  const existingChapterById = new Map(
    existingVolumes.flatMap((volume) => volume.chapters.map((chapter) => [chapter.id, chapter] as const)),
  );

  for (const volume of document.volumes) {
    const existingVolume = existingVolumeById.get(volume.id);
    if (!existingVolume) {
      await tx.volumePlan.create({
        data: toVolumePlanData(novelId, volume, sourceVersionId),
      });
    } else if (shouldParkOrders || !isVolumeRowCurrent(existingVolume, volume, sourceVersionId)) {
      await tx.volumePlan.update({
        where: { id: volume.id },
        data: toVolumePlanUpdateData(novelId, volume, sourceVersionId),
      });
    }

    for (const chapter of volume.chapters) {
      const existingChapter = existingChapterById.get(chapter.id);
      if (!existingChapter) {
        await tx.volumeChapterPlan.create({
          data: toVolumeChapterPlanData(volume.id, chapter),
        });
      } else if (shouldParkOrders || !isChapterRowCurrent(existingChapter, volume.id, chapter)) {
        await tx.volumeChapterPlan.update({
          where: { id: chapter.id },
          data: toVolumeChapterPlanUpdateData(volume.id, chapter, existingChapter),
        });
      }
    }
  }

  const staleChapterIds = existingVolumes
    .flatMap((volume) => volume.chapters.map((chapter) => chapter.id))
    .filter((chapterId) => !nextChapterIds.has(chapterId));
  if (staleChapterIds.length > 0) {
    await tx.volumeChapterPlan.deleteMany({
      where: { id: { in: staleChapterIds } },
    });
  }

  const staleVolumeIds = existingVolumes
    .map((volume) => volume.id)
    .filter((volumeId) => !nextVolumeIds.has(volumeId));
  if (staleVolumeIds.length > 0) {
    await tx.volumePlan.deleteMany({
      where: { id: { in: staleVolumeIds } },
    });
  }

  if (options.syncDerivedOutline !== false) {
    // Compare at write time. Either outline can be independently restored or edited.
    for (const [field, previous] of [
      ["outline", options.previousDerivedOutline],
      ["structuredOutline", options.previousDerivedStructuredOutline],
    ] as const) {
      const next = field === "outline" ? document.derivedOutline : document.derivedStructuredOutline;
      await tx.novel.updateMany({
        where: {
          id: novelId,
          OR: [{ [field]: null }, { [field]: "" }, ...(previous ? [{ [field]: previous }] : [])],
        },
        data: { [field]: next },
      });
    }
    if (document.volumes.length > 0) {
      await tx.novel.update({
        where: { id: novelId },
        data: { storylineStatus: "in_progress", outlineStatus: "in_progress" },
      });
    }
  }
  await syncArcCompatibility(tx, novelId, document.volumes);
}

export async function ensureVolumeWorkspaceDocument(params: {
  novelId: string;
  getLegacySource: () => Promise<LegacyVolumeSource>;
}): Promise<VolumePlanDocument> {
  const { novelId, getLegacySource } = params;
  const [activeRows, activeVersion] = await Promise.all([
    listActiveVolumeRows(novelId),
    getActiveVersionRow(novelId),
  ]);

  if (activeVersion) {
    const parsed = normalizeVolumeWorkspaceDocument(novelId, activeVersion.contentJson, {
      source: activeRows.length > 0 ? "volume" : "empty",
      activeVersionId: activeVersion.id,
    });
    const fallbackDocument = parsed.volumes.length > 0
      ? parsed
      : buildVolumeWorkspaceDocument({
        novelId,
        volumes: activeRows,
        source: activeRows.length > 0 ? "volume" : "empty",
        activeVersionId: activeVersion.id,
    });
    if (activeRows.length === 0 && fallbackDocument.volumes.length > 0) {
      await runVolumeWorkspaceTransaction(async (tx) => {
        await persistActiveVolumeWorkspace(tx, novelId, fallbackDocument, activeVersion.id);
      });
    }
    return fallbackDocument;
  }

  if (activeRows.length > 0) {
    return buildVolumeWorkspaceDocument({
      novelId,
      volumes: activeRows,
      source: "volume",
      activeVersionId: null,
    });
  }

  const latestVersion = await getLatestVersionRow(novelId);
  if (latestVersion) {
    const document = normalizeVolumeWorkspaceDocument(novelId, latestVersion.contentJson, {
      source: "volume",
      activeVersionId: latestVersion.id,
    });
    if (document.volumes.length > 0) {
      await runVolumeWorkspaceTransaction(async (tx) => {
        if (latestVersion.status !== "active") {
          await tx.volumePlanVersion.update({
            where: { id: latestVersion.id },
            data: { status: "active" },
          });
        }
        await persistActiveVolumeWorkspace(tx, novelId, document, latestVersion.id);
      });
      return document;
    }
  }

  const legacySource = await getLegacySource();
  const migratedVolumes = buildFallbackVolumesFromLegacy(novelId, legacySource);
  if (migratedVolumes.length === 0) {
    return buildVolumeWorkspaceDocument({
      novelId,
      volumes: [],
      source: "empty",
      activeVersionId: null,
    });
  }

  const legacyDocument = buildVolumeWorkspaceDocument({
    novelId,
    volumes: migratedVolumes,
    source: "legacy",
    activeVersionId: null,
  });
  const versionId = randomUUID();
  const versionNumber = (latestVersion?.version ?? 0) + 1;
  const persistedDocument: VolumePlanDocument = {
    ...legacyDocument,
    source: "volume",
    activeVersionId: versionId,
  };
  const created = await runVolumeWorkspaceTransaction(async (tx) => {
    // Concurrent migrations may both see an empty workspace. Only the winner installs its rows.
    const count = await tx.$executeRaw`
      INSERT INTO "VolumePlanVersion" ("id", "novelId", "version", "status", "contentJson", "diffSummary", "updatedAt")
      VALUES (${versionId}, ${novelId}, ${versionNumber}, 'active', ${serializeVolumeWorkspaceDocument(persistedDocument)},
        '从旧版主线/大纲自动回填为卷级方案。', CURRENT_TIMESTAMP)
      ON CONFLICT ("novelId", "version") DO NOTHING
    `;
    if (count === 0) return false;
    await persistActiveVolumeWorkspace(tx, novelId, persistedDocument, versionId);
    return true;
  });
  return created ? { ...persistedDocument, source: "legacy" } : ensureVolumeWorkspaceDocument(params);
}
