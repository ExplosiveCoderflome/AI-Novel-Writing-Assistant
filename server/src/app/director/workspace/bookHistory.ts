import type { UiMessage } from "@ai-novel/shared/types/api";
import type {
  DirectorBookHistoryChapter,
  DirectorBookHistoryChapterSummary,
  DirectorBookHistoryLayers,
  DirectorBookHistoryPlanningVersion,
  DirectorBookHistoryProjection,
  DirectorBookHistoryRunCheckpoint,
  DirectorBookHistorySnapshot,
} from "@ai-novel/shared/types/director/bookHistory";
import type { NovelSnapshotMeta } from "@ai-novel/shared/types/novelSnapshot";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import { readRunExecutionEpoch } from "../../../modules/novel/director-routing";
import { SERVER_RESTARTED_DIRECTOR_PAUSE_REASON } from "../../../modules/director";
import {
  buildSnapshotChapterManifestFromData,
  countSnapshotChapterWords,
  ensureSnapshotChapterManifests,
  hashSnapshotChapterContent,
  type StoredSnapshotChapterManifest,
} from "../../../services/novel/snapshot/novelSnapshotChapterManifest";
import { readSnapshotMetaIndex } from "../../../services/novel/snapshot/novelSnapshotMetaIndex";
import { parseSnapshotJsonSafe } from "../../../services/novel/snapshot/novelSnapshotPayload";
import { authorVisibleNovelSnapshotWhere } from "../../../services/novel/snapshot/internalNovelSnapshots";
import {
  buildSnapshotRestoreChecklist,
  isLegacyNovelSnapshot,
} from "../../../services/novel/snapshot/snapshotRestoreChecklist";

export interface BookHistorySourceInput {
  novelId: string;
  currentChapters: Array<{
    id: string;
    order: number;
    title: string;
    content: string | null;
  }>;
  snapshots: Array<{
    id: string;
    novelId: string;
    label: string | null;
    triggerType: string;
    createdAt: Date;
    snapshotData?: string;
    manifest?: StoredSnapshotChapterManifest;
    meta?: NovelSnapshotMeta | null;
  }>;
  historyLayers?: DirectorBookHistoryLayers;
  planningVersions?: DirectorBookHistoryPlanningVersion[];
  runCheckpoints?: DirectorBookHistoryRunCheckpoint[];
}

function normalizeTriggerType(raw: string): DirectorBookHistorySnapshot["triggerType"] {
  if (raw === "auto_milestone" || raw === "before_pipeline") return raw;
  return "manual";
}

function defaultSnapshotSource(
  triggerType: DirectorBookHistorySnapshot["triggerType"],
  label: string | null,
): NonNullable<DirectorBookHistorySnapshot["source"]> {
  if (label?.startsWith("before-restore-")) return "before_restore";
  if (triggerType === "auto_milestone") return "auto_milestone";
  if (triggerType === "before_pipeline") return "before_pipeline";
  return "manual";
}

function inferSchemaVersionFromCoverage(coverage: StoredSnapshotChapterManifest["coverage"]): 1 | 2 {
  return (coverage.hasVolumePlan || coverage.hasOutlineBinding || coverage.hasWorldSliceChecksum) ? 2 : 1;
}

function parseJsonObjectSafe<T extends Record<string, unknown>>(
  raw: string | null | undefined,
): Partial<T> | null {
  const parsed = parseSnapshotJsonSafe<unknown>(raw, null);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }
  return parsed as Partial<T>;
}

function readHistoryRunExecutionEpoch(contractJson: string): number | null {
  try {
    return readRunExecutionEpoch(contractJson);
  } catch {
    return null;
  }
}

function buildChapterVersionSummaries(
  snapshots: readonly DirectorBookHistorySnapshot[],
): DirectorBookHistoryChapterSummary[] {
  const byChapter = new Map<string, DirectorBookHistoryChapterSummary>();
  for (const snap of snapshots) {
    for (const chapter of snap.chapters) {
      const existing = byChapter.get(chapter.chapterId);
      if (!existing) {
        byChapter.set(chapter.chapterId, {
          chapterId: chapter.chapterId,
          chapterOrder: chapter.chapterOrder,
          title: chapter.title,
          versionCount: 1,
          latestSnapshotId: snap.id,
          latestSnapshotLabel: snap.label,
          latestSnapshotAt: snap.createdAt,
          latestSnapshotLength: chapter.snapshotLength,
          currentLength: chapter.currentLength,
          hasDiffFromLatest: chapter.diffStatus !== "same",
          existsInCurrentBook: chapter.diffStatus !== "snapshot_only",
        });
      } else {
        existing.versionCount += 1;
      }
    }
  }
  return Array.from(byChapter.values()).sort(
    (left, right) => left.chapterOrder - right.chapterOrder || left.chapterId.localeCompare(right.chapterId),
  );
}

function buildPlanningVersions(
  rows: ReadonlyArray<{
    id: string;
    version: number;
    status: string;
    contentJson: string;
    diffSummary: string | null;
    createdAt: Date;
    updatedAt: Date;
  }>,
): DirectorBookHistoryPlanningVersion[] {
  return rows.map((row) => {
    const parsed = parseSnapshotJsonSafe<{
      volumes?: Array<{ chapters?: Array<{ chapterOrder?: number }> }>;
    } | Array<{ chapters?: Array<{ chapterOrder?: number }> }> | null>(row.contentJson, null);
    const volumes = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.volumes)
        ? parsed.volumes
        : [];
    const orders: number[] = [];
    for (const volume of volumes) {
      for (const chap of Array.isArray(volume?.chapters) ? volume.chapters : []) {
        if (typeof chap?.chapterOrder === "number" && Number.isInteger(chap.chapterOrder) && chap.chapterOrder > 0) {
          orders.push(chap.chapterOrder);
        }
      }
    }
    orders.sort((a, b) => a - b);
    const affectedChapterRange = orders.length > 0
      ? { from: orders[0], to: orders[orders.length - 1] }
      : null;
    return {
      id: row.id,
      version: row.version,
      status: row.status,
      source: row.diffSummary?.includes("副本") ? "snapshot_copy" : "volume_planning",
      diffSummary: row.diffSummary,
      volumeCount: volumes.length,
      chapterPlanCount: orders.length,
      affectedChapterRange,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      restorableItems: ["分卷结构", "章纲规划"],
      missingItems: ["章节正文", "角色状态与关系", "世界设定", "时间线与伏笔台账"],
      restorableItemUiMessages: [
        { key: "directorNext:historyAndCurve.planningRestorableVolumeStructure" },
        { key: "directorNext:historyAndCurve.planningRestorableChapterPlans" },
      ],
      missingItemUiMessages: [
        { key: "directorNext:historyAndCurve.planningMissingChapterProse" },
        { key: "directorNext:historyAndCurve.planningMissingCharacters" },
        { key: "directorNext:historyAndCurve.planningMissingWorld" },
        { key: "directorNext:historyAndCurve.planningMissingLedgers" },
      ],
    };
  });
}

function buildRunCheckpoints(
  rows: ReadonlyArray<{
    id: string;
    driver: string;
    planVersion: string;
    contractJson: string;
    createdAt: Date;
    control: {
      status: string;
      pauseJson: string | null;
      gateJson: string | null;
      cursorStepId: string | null;
      failureReason: string | null;
      updatedAt: Date;
    } | null;
  }>,
  currentEpoch: number,
): DirectorBookHistoryRunCheckpoint[] {
  return rows.map((row) => {
    const contract = parseJsonObjectSafe<{
      executionEpoch?: number;
      launchInput?: { executionRange?: { from?: number; to?: number } };
    }>(row.contractJson) ?? {};
    const pause = parseJsonObjectSafe<{ kind?: string; reason?: string }>(row.control?.pauseJson);
    const gate = parseJsonObjectSafe<{ gateId?: string; stepId?: string }>(row.control?.gateJson);
    const range = contract.launchInput?.executionRange;
    const affectedChapterRange =
      typeof range?.from === "number" && range.from > 0 && typeof range?.to === "number" && range.to >= range.from
        ? { from: range.from, to: range.to }
        : null;
    const status = row.control?.status ?? "unknown";
    const runEpoch = readHistoryRunExecutionEpoch(row.contractJson);
    const isCurrentEpoch = runEpoch !== null && runEpoch === currentEpoch;
    const summaryEntries: Array<{ text: string; uiMessage: UiMessage }> = [];
    if (runEpoch === null) {
      summaryEntries.push({
        text: "运行契约损坏（仅只读展示）",
        uiMessage: { key: "directorNext:historyAndCurve.checkpointPartCorruptContract" },
      });
    }
    if (row.control?.cursorStepId) {
      summaryEntries.push({
        text: `当前步骤：${row.control.cursorStepId}`,
        uiMessage: {
          key: "directorNext:historyAndCurve.checkpointPartCursorStep",
          params: { stepId: row.control.cursorStepId },
        },
      });
    }
    if (gate?.stepId) {
      summaryEntries.push({
        text: `待确认：${gate.stepId}`,
        uiMessage: {
          key: "directorNext:historyAndCurve.checkpointPartPendingGate",
          params: { stepId: gate.stepId },
        },
      });
    }
    if (pause?.reason) {
      if (pause.reason === SERVER_RESTARTED_DIRECTOR_PAUSE_REASON) {
        summaryEntries.push({
          text: "暂停原因：服务重启后已安全暂停，等待作者确认继续",
          uiMessage: { key: "directorNext:historyAndCurve.checkpointPartPausedServerRestart" },
        });
      } else {
        summaryEntries.push({
          text: `暂停原因：${pause.reason}`,
          uiMessage: {
            key: "directorNext:historyAndCurve.checkpointPartPausedReason",
            params: { reason: pause.reason },
          },
        });
      }
    }
    if (row.control?.failureReason) {
      summaryEntries.push({
        text: `中断原因：${row.control.failureReason}`,
        uiMessage: {
          key: "directorNext:historyAndCurve.checkpointPartFailureReason",
          params: { reason: row.control.failureReason },
        },
      });
    }
    const fallbackSummaryUiMessage: UiMessage = {
      key: "directorNext:historyAndCurve.checkpointPartFallbackStatus",
      params: { status, planVersion: row.planVersion },
    };
    const restorableItemUiMessages: UiMessage[] = runEpoch === null
      ? [{ key: "directorNext:historyAndCurve.checkpointRestorableCorrupt" }]
      : isCurrentEpoch
        ? [{ key: "directorNext:historyAndCurve.checkpointRestorableCurrent" }]
        : [{ key: "directorNext:historyAndCurve.checkpointRestorableStale" }];
    return {
      runId: row.id,
      driver: row.driver,
      status,
      source: "director_v2_run",
      pauseKind: typeof pause?.kind === "string" ? pause.kind : null,
      pauseReason: typeof pause?.reason === "string" ? pause.reason : null,
      cursorStepId: row.control?.cursorStepId ?? null,
      checkpointSummary: summaryEntries.length > 0
        ? summaryEntries.map((item) => item.text).join(" · ")
        : `状态：${status}（计划版本 ${row.planVersion}）`,
      checkpointSummaryUiMessages: summaryEntries.length > 0
        ? summaryEntries.map((item) => item.uiMessage)
        : [fallbackSummaryUiMessage],
      affectedChapterRange,
      createdAt: row.createdAt.toISOString(),
      updatedAt: (row.control?.updatedAt ?? row.createdAt).toISOString(),
      isCurrentEpoch,
      restorableItems: runEpoch === null
        ? ["运行历史记录（只读，契约数据已损坏）"]
        : isCurrentEpoch
          ? ["步骤检查点与运行记录（仅在导演台恢复）"]
          : ["运行历史记录（只读，不可复活旧代次）"],
      missingItems: ["完整历史正文副本（需通过作品快照取回）", "角色/世界完整回退"],
      restorableItemUiMessages,
      missingItemUiMessages: [
        { key: "directorNext:historyAndCurve.checkpointMissingFullProse" },
        { key: "directorNext:historyAndCurve.checkpointMissingCharacterWorld" },
      ],
    };
  });
}

export function buildDirectorBookHistory(input: BookHistorySourceInput): DirectorBookHistoryProjection {
  const currentById = new Map(
    input.currentChapters.map((chapter) => {
      const content = chapter.content ?? "";
      const wordCount = countSnapshotChapterWords(content);
      return [
        chapter.id,
        {
          order: chapter.order,
          title: chapter.title,
          wordCount,
          rawContentHash: hashSnapshotChapterContent(content),
          hasWrittenProse: wordCount > 0,
        },
      ];
    }),
  );
  const currentWrittenIds = new Set(
    Array.from(currentById.entries())
      .filter(([, meta]) => meta.hasWrittenProse)
      .map(([id]) => id),
  );

  const snapshots: DirectorBookHistorySnapshot[] = input.snapshots.map((row) => {
    const manifest = row.manifest
      ?? buildSnapshotChapterManifestFromData(row.snapshotData ?? "", row.triggerType, row.label);
    const coverage = manifest.coverage;
    const chapters: DirectorBookHistoryChapter[] = [];
    const coveredWrittenIds = new Set<string>();

    for (const item of manifest.chapters) {
      const current = currentById.get(item.chapterId);
      const snapshotLength = item.wordCount;
      const order = typeof item.order === "number" && item.order > 0 ? item.order : current?.order ?? 1;
      const title = (item.title && item.title.trim()) || current?.title || `第 ${order} 章`;
      if (item.hasWrittenProse) {
        coveredWrittenIds.add(item.chapterId);
      }

      let diffStatus: DirectorBookHistoryChapter["diffStatus"] = "snapshot_only";
      let currentLength: number | null = null;
      if (current) {
        currentLength = current.wordCount;
        diffStatus = current.rawContentHash === item.rawContentHash ? "same" : "changed";
      }

      chapters.push({
        chapterId: item.chapterId,
        chapterOrder: order,
        title,
        snapshotLength,
        currentLength,
        diffStatus,
      });
    }

    chapters.sort((left, right) => left.chapterOrder - right.chapterOrder);
    const writtenOrders = chapters
      .filter((item) => item.snapshotLength > 0)
      .map((item) => item.chapterOrder);
    const coveredChapterRange = writtenOrders.length > 0
      ? { from: writtenOrders[0], to: writtenOrders[writtenOrders.length - 1] }
      : null;

    let missingCurrentChapterCount = 0;
    for (const chapterId of currentWrittenIds) {
      if (!coveredWrittenIds.has(chapterId)) {
        missingCurrentChapterCount += 1;
      }
    }

    const changedChapters = chapters.filter((item) => item.diffStatus === "changed");
    const triggerType = normalizeTriggerType(row.triggerType);
    const schemaVersion = row.meta?.schemaVersion ?? manifest.schemaVersion ?? inferSchemaVersionFromCoverage(coverage);
    const source = row.meta?.source ?? defaultSnapshotSource(triggerType, row.label);
    const isLegacySnapshot = isLegacyNovelSnapshot(coverage, schemaVersion);
    const restoreChecklist = buildSnapshotRestoreChecklist({
      coverage,
      schemaVersion,
      changedChapterCount: changedChapters.length,
      changedProseCount: changedChapters.length,
      targetMode: "history",
    });

    return {
      id: row.id,
      novelId: row.novelId,
      label: row.label,
      triggerType,
      createdAt: row.createdAt.toISOString(),
      source,
      changesSummary: row.meta?.changesSummary ?? null,
      schemaVersion,
      isLegacySnapshot,
      affectedChapterOrders: changedChapters.map((item) => item.chapterOrder),
      restoreChecklist,
      scopeNote: coverage.scopeNote,
      scopeSummary: coverage.scopeSummary,
      hasOutlineData: coverage.hasOutline || coverage.hasStructuredOutline,
      chapterEntryCount: coverage.chapterEntryCount,
      coveredChapterCount: coverage.writtenChapterCount,
      writtenChapterCount: coverage.writtenChapterCount,
      emptyChapterCount: coverage.emptyChapterCount,
      hasVolumePlan: coverage.hasVolumePlan,
      hasOutlineBinding: coverage.hasOutlineBinding,
      hasWorldSliceChecksum: coverage.hasWorldSliceChecksum,
      restorableItems: coverage.restorableItems,
      referenceOnlyItems: coverage.referenceOnlyItems,
      notIncludedItems: coverage.notIncludedItems,
      coveredChapterRange,
      changedChapterCount: changedChapters.length,
      missingCurrentChapterCount,
      chapters,
    };
  });

  return {
    novelId: input.novelId,
    currentChapterCount: input.currentChapters.length,
    historyLayers: input.historyLayers,
    snapshots,
    chapterVersionSummaries: buildChapterVersionSummaries(snapshots),
    ...(input.planningVersions ? { planningVersions: input.planningVersions } : {}),
    ...(input.runCheckpoints ? { runCheckpoints: input.runCheckpoints } : {}),
  };
}

/**
 * Read-only book snapshot history for V2 comparison; never modifies chapters or run state.
 * Loads lightweight per-snapshot chapter manifests (with one-time lazy backfill for legacy snapshots)
 * so opening history on 1,000-chapter books avoids reading or parsing full-book `snapshotData` blobs.
 */
export async function readDirectorBookHistory(novelId: string): Promise<DirectorBookHistoryProjection> {
  const novel = await prisma.novel.findUnique({
    where: { id: novelId },
    select: { id: true, directorEpoch: true },
  });
  if (!novel) {
    throw new AppError("小说不存在。", 404, { uiMessage: { key: "serviceErrors:bookNotFound" } });
  }

  const [
    currentChapters,
    snapshotRows,
    snapshotCount,
    volumePlanVersionRows,
    volumePlanVersionCount,
    directorRunRows,
    directorRunCount,
  ] = await Promise.all([
    prisma.chapter.findMany({
      where: { novelId },
      orderBy: { order: "asc" },
      select: { id: true, order: true, title: true, content: true },
    }),
    prisma.novelSnapshot.findMany({
      where: authorVisibleNovelSnapshotWhere(novelId),
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 30,
      select: { id: true, novelId: true, label: true, triggerType: true, createdAt: true },
    }),
    prisma.novelSnapshot.count({ where: authorVisibleNovelSnapshotWhere(novelId) }),
    typeof prisma.volumePlanVersion?.findMany === "function"
      ? prisma.volumePlanVersion.findMany({
        where: { novelId },
        orderBy: [{ version: "desc" }],
        take: 30,
        select: {
          id: true,
          version: true,
          status: true,
          contentJson: true,
          diffSummary: true,
          createdAt: true,
          updatedAt: true,
        },
      })
      : Promise.resolve([]),
    prisma.volumePlanVersion.count({ where: { novelId } }),
    typeof prisma.directorNextRun?.findMany === "function"
      ? prisma.directorNextRun.findMany({
        where: { novelId },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 30,
        select: {
          id: true,
          driver: true,
          planVersion: true,
          contractJson: true,
          createdAt: true,
          control: {
            select: {
              status: true,
              pauseJson: true,
              gateJson: true,
              cursorStepId: true,
              failureReason: true,
              updatedAt: true,
            },
          },
        },
      })
      : Promise.resolve([]),
    prisma.directorNextRun.count({ where: { novelId } }),
  ]);

  const snapshotIds = snapshotRows.map((row) => row.id);
  const [manifests, metaIndex] = await Promise.all([
    ensureSnapshotChapterManifests(novelId, snapshotRows),
    readSnapshotMetaIndex(novelId, snapshotIds),
  ]);
  const snapshots = snapshotRows.flatMap((row) => {
    const manifest = manifests[row.id];
    return manifest ? [{ ...row, manifest, meta: metaIndex[row.id] ?? null }] : [];
  });

  return buildDirectorBookHistory({
    novelId,
    currentChapters,
    snapshots,
    historyLayers: {
      snapshotCount,
      volumePlanVersionCount,
      directorRunCount,
    },
    planningVersions: buildPlanningVersions(volumePlanVersionRows),
    runCheckpoints: buildRunCheckpoints(directorRunRows, novel.directorEpoch ?? 0),
  });
}
