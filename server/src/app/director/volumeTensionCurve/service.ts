import { Prisma } from "@prisma/client";
import type { UiMessage } from "@ai-novel/shared/types/api";
import {
  saveVolumeTensionCurveInputSchema,
  type SaveVolumeTensionCurveInput,
  type SaveVolumeTensionCurveResult,
  type VolumeTensionCurveChapterState,
} from "@ai-novel/shared/types/director/volumeTensionCurve";
import { prisma } from "../../../db/prisma";
import { buildSqlTrimmedLengthExpr } from "../../../db/sqlWhitespace";
import { AppError } from "../../../middleware/errorHandler";
import { readDirectorWorkspaceStatus } from "../workspace/workspaceStatus";
import {
  buildTensionCurveReviewItems,
  decideConflictLevelUpdate,
  normalizeConflictLevel,
  normalizeConflictSource,
  patchVolumeTensionContent,
  type TensionCurveContentPatch,
} from "./policy";

interface PlanRow {
  id: string;
  volumeId: string;
  chapterId: string | null;
  chapterOrder: number;
  title: string;
  summary: string;
  conflictLevel: number | null;
  conflictLevelSource: string | null;
  revealLevel: number | null;
  taskSheet: string | null;
  sceneCards: string | null;
  updatedAt: Date;
}

function tensionError(message: string, statusCode: number, code: string, uiMessage: UiMessage): AppError {
  return new AppError(message, statusCode, { code, uiMessage });
}

function laterStamp(dates: Date[]): Date {
  const latest = dates.reduce((max, date) => Math.max(max, date.getTime()), 0);
  return new Date(Math.max(Date.now(), latest + 1000));
}

export class DirectorVolumeTensionCurveService {
  async saveVolumeTensionCurve(
    novelId: string,
    volumeId: string,
    raw: SaveVolumeTensionCurveInput,
  ): Promise<SaveVolumeTensionCurveResult> {
    const input = saveVolumeTensionCurveInputSchema.parse(raw);
    const seen = new Set<string>();
    for (const change of input.changes) {
      if (seen.has(change.chapterPlanId)) {
        throw tensionError(
          "同一次保存里不能重复修改同一章的计划张力。",
          400,
          "TENSION_CURVE_DUPLICATE_CHAPTER",
          { key: "errors:tensionCurveDuplicateChapter" },
        );
      }
      seen.add(change.chapterPlanId);
    }

    const novel = await prisma.novel.findUnique({ where: { id: novelId }, select: { id: true } });
    if (!novel) {
      throw tensionError("找不到这本小说。", 404, "TENSION_CURVE_NOVEL_NOT_FOUND", {
        key: "errors:tensionCurveNovelMissing",
      });
    }
    const volume = await prisma.volumePlan.findFirst({
      where: { id: volumeId, novelId },
      select: { id: true, updatedAt: true },
    });
    if (!volume) {
      throw tensionError("找不到这一卷，或它不属于当前小说。", 404, "TENSION_CURVE_VOLUME_NOT_FOUND", {
        key: "errors:tensionCurveVolumeMissing",
      });
    }

    const [plans, manuscript] = await Promise.all([
      prisma.volumeChapterPlan.findMany({
        where: { volumeId },
        select: {
          id: true,
          volumeId: true,
          chapterId: true,
          chapterOrder: true,
          title: true,
          summary: true,
          conflictLevel: true,
          conflictLevelSource: true,
          revealLevel: true,
          taskSheet: true,
          sceneCards: true,
          updatedAt: true,
        },
      }),
      prisma.manuscriptProject.findUnique({
        where: { novelId },
        select: { id: true },
      }),
    ]);
    const proseById = await readRelevantChapterProse(novelId, plans);
    const proseByOrder = new Map([...proseById.values()].map((row) => [row.order, row]));
    const candidateChapterIds = [...proseById.keys()];
    const activeChapterIds = !manuscript
      ? null
      : new Set(candidateChapterIds.length === 0 ? [] : (await prisma.manuscriptUnit.findMany({
        where: {
          projectId: manuscript.id,
          status: "active",
          chapterId: { in: candidateChapterIds },
        },
        select: { chapterId: true },
      })).map((unit) => unit.chapterId).filter((id): id is string => Boolean(id)));
    const planById = new Map(plans.map((plan) => [plan.id, plan]));

    const patches: TensionCurveContentPatch[] = [];
    const changedIds = new Set<string>();
    for (const change of input.changes) {
      const plan = planById.get(change.chapterPlanId);
      if (!plan || plan.volumeId !== volumeId) {
        throw tensionError(
          "有章节不属于这一卷，不能一起保存计划张力。",
          400,
          "TENSION_CURVE_CHAPTER_NOT_IN_VOLUME",
          { key: "errors:tensionCurveChapterMismatch" },
        );
      }
      const written = planHasWrittenProse(plan, proseById, proseByOrder, activeChapterIds);
      const decision = decideConflictLevelUpdate({
        existing: {
          conflictLevel: normalizeConflictLevel(plan.conflictLevel),
          conflictLevelSource: normalizeConflictSource(plan.conflictLevelSource),
        },
        incoming: {
          conflictLevel: change.conflictLevel,
          conflictLevelSource: change.conflictLevelSource,
        },
        hasWrittenProse: written,
      });
      if (decision.kind === "reject" && decision.code === "written_chapter") {
        throw tensionError(
          `第 ${plan.chapterOrder} 章已有正文，计划张力已锁定，不能修改。`,
          409,
          "TENSION_CURVE_WRITTEN_CHAPTER",
          { key: "errors:tensionCurveWrittenChapter", params: { chapterOrder: plan.chapterOrder } },
        );
      }
      if (decision.kind === "reject") {
        throw tensionError(
          `第 ${plan.chapterOrder} 章已由你固定。交还 AI 时必须保持当前强度；不能用空来源或另一个数值清掉这个固定点。`,
          400,
          "TENSION_CURVE_RELEASE_MISMATCH",
          { key: "errors:tensionCurveReleaseMismatch", params: { chapterOrder: plan.chapterOrder } },
        );
      }
      if (decision.kind === "unchanged") continue;
      patches.push({
        chapterPlanId: plan.id,
        chapterOrder: plan.chapterOrder,
        conflictLevel: decision.conflictLevel,
        conflictLevelSource: decision.conflictLevelSource,
      });
      changedIds.add(plan.id);
    }

    if (patches.length > 0) {
      await prisma.$transaction(async (tx) => {
        const freshPlans = await tx.volumeChapterPlan.findMany({
          where: { volumeId },
          select: {
            id: true,
            conflictLevel: true,
            conflictLevelSource: true,
            revealLevel: true,
            updatedAt: true,
          },
        });
        const freshById = new Map(freshPlans.map((plan) => [plan.id, plan]));
        const touchedAt = laterStamp([
          volume.updatedAt,
          ...freshPlans.map((plan) => plan.updatedAt),
        ]);
        for (const patch of patches) {
          const current = freshById.get(patch.chapterPlanId);
          const original = planById.get(patch.chapterPlanId);
          if (!current || !original
            || current.conflictLevel !== original.conflictLevel
            || current.conflictLevelSource !== original.conflictLevelSource
            || current.revealLevel !== original.revealLevel) {
            throw tensionError(
              "卷规划刚被更新，请重新打开曲线后再保存。",
              409,
              "TENSION_CURVE_CONFLICT",
              { key: "errors:tensionCurveConflict" },
            );
          }
          const updated = await tx.volumeChapterPlan.updateMany({
            where: {
              id: patch.chapterPlanId,
              volumeId,
              conflictLevel: current.conflictLevel,
              conflictLevelSource: current.conflictLevelSource,
              revealLevel: current.revealLevel,
            },
            data: {
              conflictLevel: patch.conflictLevel,
              conflictLevelSource: patch.conflictLevelSource,
              updatedAt: touchedAt,
            },
          });
          if (updated.count !== 1) {
            throw tensionError(
              "卷规划刚被更新，请重新打开曲线后再保存。",
              409,
              "TENSION_CURVE_CONFLICT",
              { key: "errors:tensionCurveConflict" },
            );
          }
        }
        await tx.volumePlan.update({
          where: { id: volumeId },
          data: { updatedAt: touchedAt },
        });
        await patchActiveVersion(tx, novelId, patches, touchedAt);
      });
    }

    const savedPlans = patches.length === 0
      ? plans
      : await prisma.volumeChapterPlan.findMany({
        where: { volumeId },
        select: {
          id: true,
          volumeId: true,
          chapterId: true,
          chapterOrder: true,
          title: true,
          summary: true,
          conflictLevel: true,
          conflictLevelSource: true,
          revealLevel: true,
          taskSheet: true,
          sceneCards: true,
          updatedAt: true,
        },
      });
    const chaptersOut: VolumeTensionCurveChapterState[] = savedPlans
      .filter((plan) => changedIds.has(plan.id))
      .sort((left, right) => left.chapterOrder - right.chapterOrder)
      .map((plan) => toChapterState(plan));
    const reviewItems = buildTensionCurveReviewItems(savedPlans.map((plan) => ({
      id: plan.id,
      chapterId: plan.chapterId,
      chapterOrder: plan.chapterOrder,
      title: plan.title,
      sceneCards: plan.sceneCards,
      hasWrittenProse: planHasWrittenProse(plan, proseById, proseByOrder, activeChapterIds),
      changed: changedIds.has(plan.id),
    })));
    const revision = await readDirectorWorkspaceStatus(novelId);
    return {
      volumeId,
      planningRevision: revision.planningRevision,
      chapters: chaptersOut,
      reviewItems,
    };
  }
}

interface ChapterProseFlag {
  id: string;
  order: number;
  hasProse: boolean;
}

/** Trimmed length is computed in SQL for this volume's linked chapters only. */
async function readRelevantChapterProse(
  novelId: string,
  plans: Array<{ chapterId: string | null; chapterOrder: number }>,
): Promise<Map<string, ChapterProseFlag>> {
  const ids = [...new Set(plans.map((plan) => plan.chapterId).filter((id): id is string => Boolean(id)))];
  const orders = [...new Set(plans.map((plan) => plan.chapterOrder))];
  if (!ids.length && !orders.length) return new Map();
  const trimmed = buildSqlTrimmedLengthExpr(Prisma.raw(`"content"`));
  const idClause = ids.length ? Prisma.sql`"id" IN (${Prisma.join(ids)})` : Prisma.sql`0`;
  const orderClause = orders.length ? Prisma.sql`"order" IN (${Prisma.join(orders)})` : Prisma.sql`0`;
  const rows = await prisma.$queryRaw<Array<{ id: string; order: number; trimmedLen: bigint | number | null }>>(Prisma.sql`
    SELECT "id", "order", ${trimmed} AS "trimmedLen"
    FROM "Chapter"
    WHERE "novelId" = ${novelId}
      AND (${idClause} OR ${orderClause})
  `);
  return new Map(rows.map((row) => [row.id, {
    id: row.id,
    order: Number(row.order),
    hasProse: Number(row.trimmedLen ?? 0) > 0,
  }]));
}

function planHasWrittenProse(
  plan: { chapterId: string | null; chapterOrder: number },
  proseById: Map<string, ChapterProseFlag>,
  proseByOrder: Map<number, ChapterProseFlag>,
  activeChapterIds: Set<string> | null,
): boolean {
  const linked = plan.chapterId ? proseById.get(plan.chapterId) : proseByOrder.get(plan.chapterOrder);
  if (!linked?.hasProse) return false;
  if (activeChapterIds && !activeChapterIds.has(linked.id)) return false;
  return true;
}

function toChapterState(plan: PlanRow): VolumeTensionCurveChapterState {
  return {
    chapterPlanId: plan.id,
    chapterId: plan.chapterId,
    chapterOrder: plan.chapterOrder,
    title: plan.title,
    conflictLevel: normalizeConflictLevel(plan.conflictLevel),
    conflictLevelSource: normalizeConflictSource(plan.conflictLevelSource),
    revealLevel: normalizeConflictLevel(plan.revealLevel),
  };
}

async function patchActiveVersion(
  tx: Prisma.TransactionClient,
  novelId: string,
  patches: TensionCurveContentPatch[],
  touchedAt: Date,
): Promise<void> {
  const version = await tx.volumePlanVersion.findFirst({
    where: { novelId, status: "active" },
    orderBy: { version: "desc" },
  });
  if (!version) return;
  let contentJson: string;
  try {
    contentJson = patchVolumeTensionContent(version.contentJson, patches);
  } catch {
    throw tensionError(
      "当前卷规划版本无法读取，请重新打开工作台后再保存。",
      409,
      "TENSION_CURVE_VERSION_UNREADABLE",
      { key: "errors:tensionCurveVersionUnreadable" },
    );
  }
  const updated = await tx.volumePlanVersion.updateMany({
    where: { id: version.id, status: "active", contentJson: version.contentJson },
    data: { contentJson, updatedAt: touchedAt },
  });
  if (updated.count !== 1) {
    throw tensionError(
      "卷规划刚被更新，请重新打开曲线后再保存。",
      409,
      "TENSION_CURVE_CONFLICT",
      { key: "errors:tensionCurveConflict" },
    );
  }
}

export const directorVolumeTensionCurveService = new DirectorVolumeTensionCurveService();
