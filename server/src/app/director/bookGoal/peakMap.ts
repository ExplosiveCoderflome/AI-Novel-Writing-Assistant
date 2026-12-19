import type { PrismaClient } from "@prisma/client";
import {
  buildBookPeakMapViews,
  samePeakValues,
  normalizeBookPeakClimaxEvent,
  saveBookPeakMapInputSchema,
  type BookPeakMapEntryInput,
  type SaveBookPeakMapInput,
  type SaveBookPeakMapResult,
} from "@ai-novel/shared/types/director/bookPeakMap";
import type { VolumeStrategyPlan, VolumeStrategyVolume } from "@ai-novel/shared/types/novel";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import {
  buildVolumeWorkspaceDocument,
  normalizeVolumeWorkspaceDocument,
  serializeVolumeWorkspaceDocument,
} from "../../../services/novel/volume/volumeWorkspaceDocument";
import {
  getActiveVersionRow,
  getLatestVersionRow,
  listActiveVolumeRows,
} from "../../../services/novel/volume/volumeWorkspacePersistence";
import { readDirectorWorkspaceStatus } from "../workspace/workspaceStatus";
import { buildDerivedStrategyPlanFromVolumes } from "./planningCheck";

function laterStamp(dates: Date[]): Date {
  const latest = dates.reduce((max, date) => Math.max(max, date.getTime()), 0);
  return new Date(Math.max(Date.now(), latest + 1000));
}

function applyPeakEntriesToStrategyPlan(
  strategyPlan: VolumeStrategyPlan,
  entriesByOrder: Map<number, BookPeakMapEntryInput>,
): { nextStrategyPlan: VolumeStrategyPlan; updatedCount: number } {
  const validOrders = new Set(strategyPlan.volumes.map((item) => item.sortOrder));
  for (const order of entriesByOrder.keys()) {
    if (!validOrders.has(order)) {
      throw new AppError(`第 ${order} 卷不在当前分卷规划范围内，无法保存峰谷定位。`, 400, {
        uiMessage: { key: "serviceErrors:volumeIsOutsideThePlanItsIntensityCantBeSaved", params: { value: String(order) } },
        code: "BOOK_PEAK_MAP_UNKNOWN_VOLUME",
      });
    }
  }

  let updatedCount = 0;
  const volumes: VolumeStrategyVolume[] = strategyPlan.volumes.map((volume) => {
    const incoming = entriesByOrder.get(volume.sortOrder);
    if (!incoming) {
      return volume;
    }
    const nextClimax = normalizeBookPeakClimaxEvent(incoming.peakClimaxEvent);
    const changed = volume.peakTier !== incoming.peakTier
      || volume.peakIntensity !== incoming.peakIntensity
      || (volume.peakClimaxEvent ?? undefined) !== nextClimax
      || volume.peakSource !== incoming.peakSource;
    if (changed) {
      updatedCount += 1;
    }
    const {
      peakTier: _oldTier,
      peakIntensity: _oldIntensity,
      peakClimaxEvent: _oldClimax,
      peakSource: _oldSource,
      ...rest
    } = volume;
    return {
      ...rest,
      peakTier: incoming.peakTier,
      peakIntensity: incoming.peakIntensity,
      ...(nextClimax ? { peakClimaxEvent: nextClimax } : {}),
      peakSource: incoming.peakSource,
    };
  });

  return {
    nextStrategyPlan: {
      ...strategyPlan,
      volumes,
    },
    updatedCount,
  };
}

/**
 * Save book-wide volume peak/valley rhythm and climax anchors into the active VolumePlanVersion.
 * Zero Prisma schema migration; never modifies written chapter prose or chapter plans.
 */
export async function saveBookPeakMap(
  novelId: string,
  rawInput: SaveBookPeakMapInput,
  db: PrismaClient = prisma,
): Promise<SaveBookPeakMapResult> {
  const input = saveBookPeakMapInputSchema.parse(rawInput);
  const entriesByOrder = new Map<number, BookPeakMapEntryInput>();
  for (const entry of input.entries) {
    if (entriesByOrder.has(entry.sortOrder)) {
      throw new AppError("同一次保存中不能重复修改同一卷的峰谷定位。", 400, {
        uiMessage: { key: "serviceErrors:editEachVolumesIntensityOnlyOncePerSave" },
        code: "BOOK_PEAK_MAP_DUPLICATE_VOLUME",
      });
    }
    entriesByOrder.set(entry.sortOrder, entry);
  }

  const novel = await db.novel.findUnique({
    where: { id: novelId },
    select: { id: true },
  });
  if (!novel) {
    throw new AppError("小说不存在。", 404, {
      code: "BOOK_PEAK_MAP_NOVEL_NOT_FOUND",
      uiMessage: { key: "errors:bookGoalNovelMissing" },
    });
  }

  const verifyBaseline = (current: ReturnType<typeof buildBookPeakMapViews>) => {
    for (const order of entriesByOrder.keys()) {
      const live = current.find((item) => item.sortOrder === order);
      if (!live) continue; // Unknown volume orders are rejected by applyPeakEntriesToStrategyPlan.
      const expected = input.expected.find((item) => item.sortOrder === order);
      if (!expected || expected.title !== live.title || expected.isFallbackDisplay !== live.isFallbackDisplay
          || !samePeakValues(expected, live)) {
        throw new AppError("分卷规划刚被更新，请刷新后再保存全书峰谷图。", 409, {
          uiMessage: { key: "serviceErrors:theVolumePlanChangedRefreshBeforeSavingTheIntensityChart" },
          code: "BOOK_PEAK_MAP_CONFLICT",
        });
      }
    }
  };

  const saved = await db.$transaction(async (tx) => {
    const [activeVersion, volumeRows] = await Promise.all([
      getActiveVersionRow(novelId, tx),
      listActiveVolumeRows(novelId, tx),
    ]);

    if (activeVersion) {
      const parsed = normalizeVolumeWorkspaceDocument(novelId, activeVersion.contentJson, {
        source: volumeRows.length > 0 ? "volume" : "empty",
        activeVersionId: activeVersion.id,
      });
      const resolvedVolumes = parsed.volumes.length > 0 ? parsed.volumes : volumeRows;
      const baseStrategy = parsed.strategyPlan
        ?? (resolvedVolumes.length > 0 ? buildDerivedStrategyPlanFromVolumes(resolvedVolumes) : null);
      if (!baseStrategy || baseStrategy.volumes.length === 0) {
        throw new AppError("当前作品还没有生成分卷规划，请先完成分卷规划后再调整全书峰谷图。", 409, {
          uiMessage: { key: "serviceErrors:generateTheVolumePlanBeforeAdjustingTheBooksIntensityChart" },
          code: "BOOK_PEAK_MAP_NO_PLAN",
        });
      }

      verifyBaseline(buildBookPeakMapViews({ strategyPlan: parsed.strategyPlan, volumes: resolvedVolumes }));
      const { nextStrategyPlan, updatedCount } = applyPeakEntriesToStrategyPlan(baseStrategy, entriesByOrder);
      const nextDocument = buildVolumeWorkspaceDocument({
        novelId,
        volumes: resolvedVolumes,
        strategyPlan: nextStrategyPlan,
        critiqueReport: parsed.critiqueReport,
        beatSheets: parsed.beatSheets,
        rebalanceDecisions: parsed.rebalanceDecisions,
        source: resolvedVolumes.length > 0 ? "volume" : parsed.source,
        activeVersionId: activeVersion.id,
      });
      const nextJson = serializeVolumeWorkspaceDocument(nextDocument);
      const touchedAt = laterStamp([activeVersion.updatedAt]);

      const updated = await tx.volumePlanVersion.updateMany({
        where: {
          id: activeVersion.id,
          status: "active",
          contentJson: activeVersion.contentJson,
        },
        data: {
          contentJson: nextJson,
          updatedAt: touchedAt,
        },
      });
      if (updated.count !== 1) {
        throw new AppError("分卷规划刚被更新，请刷新后再保存全书峰谷图。", 409, {
          uiMessage: { key: "serviceErrors:theVolumePlanChangedRefreshBeforeSavingTheIntensityChart" },
          code: "BOOK_PEAK_MAP_CONFLICT",
        });
      }
      return { strategyPlan: nextStrategyPlan, updatedCount };
    }

    if (volumeRows.length === 0) {
      throw new AppError("当前作品还没有生成分卷规划，请先完成分卷规划后再调整全书峰谷图。", 409, {
        uiMessage: { key: "serviceErrors:generateTheVolumePlanBeforeAdjustingTheBooksIntensityChart" },
        code: "BOOK_PEAK_MAP_NO_PLAN",
      });
    }

    verifyBaseline(buildBookPeakMapViews({ volumes: volumeRows }));
    const latestVersion = await getLatestVersionRow(novelId, tx);
    const baseStrategy = buildDerivedStrategyPlanFromVolumes(volumeRows);
    const { nextStrategyPlan, updatedCount } = applyPeakEntriesToStrategyPlan(baseStrategy, entriesByOrder);
    const nextDocument = buildVolumeWorkspaceDocument({
      novelId,
      volumes: volumeRows,
      strategyPlan: nextStrategyPlan,
      source: "volume",
      activeVersionId: null,
    });
    const touchedAt = laterStamp(latestVersion ? [latestVersion.updatedAt] : []);
    await tx.volumePlanVersion.create({
      data: {
        novelId,
        version: (latestVersion?.version ?? 0) + 1,
        status: "active",
        diffSummary: "更新全书卷级峰谷与高潮图",
        contentJson: serializeVolumeWorkspaceDocument(nextDocument),
        createdAt: touchedAt,
        updatedAt: touchedAt,
      },
    });
    return { strategyPlan: nextStrategyPlan, updatedCount };
  });

  const revision = await readDirectorWorkspaceStatus(novelId);
  return {
    strategyPlan: saved.strategyPlan,
    planningRevision: revision.planningRevision,
    updatedCount: saved.updatedCount,
  };
}
