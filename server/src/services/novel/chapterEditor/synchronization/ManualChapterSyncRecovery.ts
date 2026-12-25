import { prisma } from "../../../../db/prisma";
import {
  NovelSideEffectJobService,
  novelSideEffectJobService,
} from "../../../../events/sideEffects/NovelSideEffectJobService";
import { buildChapterArtifactContentHash } from "../../runtime/artifactSync/ChapterArtifactContentVersion";
import {
  CHAPTER_ARTIFACT_BOUNDARY_TYPE,
  hasCurrentChapterArtifactSyncBoundary,
} from "../../runtime/artifactSync/ChapterArtifactSyncBoundary";
import {
  MANUAL_CHAPTER_SYNC_TYPE,
  manualSyncJobKey,
  type ManualChapterSyncPayload,
} from "./contracts";

export const STALE_RUNNING_STARTUP_REASON = "stale_running_at_process_start";
export const MANUAL_SYNC_LEASE_ARTIFACT_TYPE = "manual_chapter_sync_lease:v1";

const RECOVERABLE_SUB_CHECKPOINT_TYPES = [
  "artifact_delta_recoverable:v1",
  "artifact_delta_extraction:v1",
  "payoff_ledger_full_reconcile",
] as const;

const APPLY_SUB_CHECKPOINT_PREFIX = "artifact_delta_apply:v1:";

export interface StartupChapterSyncRecoveryResult {
  jobsRecovered: number;
  leasesReleased: number;
  markersRequeued: number;
  markersSettled: number;
  markersFailed: number;
  markersSuperseded: number;
  subCheckpointsReset: number;
}

function extractCleanPayload(
  raw: string | null,
  fallback: { novelId: string; chapterId: string; contentHash: string },
): ManualChapterSyncPayload | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<ManualChapterSyncPayload> | null;
    if (!parsed || typeof parsed !== "object" || typeof parsed.revision !== "string" || !parsed.revision.trim()) {
      return null;
    }
    return {
      novelId: typeof parsed.novelId === "string" && parsed.novelId ? parsed.novelId : fallback.novelId,
      chapterId: typeof parsed.chapterId === "string" && parsed.chapterId ? parsed.chapterId : fallback.chapterId,
      contentHash: typeof parsed.contentHash === "string" && parsed.contentHash ? parsed.contentHash : fallback.contentHash,
      revision: parsed.revision,
      ...(typeof parsed.resumedReviewId === "string" && parsed.resumedReviewId
        ? { resumedReviewId: parsed.resumedReviewId }
        : {}),
      ...(typeof parsed.renameOperationId === "string" && parsed.renameOperationId
        ? { renameOperationId: parsed.renameOperationId }
        : {}),
    };
  } catch {
    return null;
  }
}

/**
 * Reconciles interrupted manual chapter sync jobs, leases, markers, and sub-checkpoints left
 * behind by a previous process before background workers start accepting work.
 */
export async function recoverInterruptedChapterArtifactSyncsOnStartup(options: {
  startedAt?: Date;
  db?: typeof prisma;
  jobService?: Pick<NovelSideEffectJobService, "recoverStartupRunningJobs">;
} = {}): Promise<StartupChapterSyncRecoveryResult> {
  const startedAt = options.startedAt ?? new Date();
  const db = options.db ?? prisma;
  const jobService = options.jobService ?? (options.db ? new NovelSideEffectJobService({ db: options.db }) : novelSideEffectJobService);

  const jobsRecovered = await jobService.recoverStartupRunningJobs(startedAt);

  const releasedLeases = await db.chapterArtifactSyncCheckpoint.updateMany({
    where: {
      artifactType: MANUAL_SYNC_LEASE_ARTIFACT_TYPE,
      status: "running",
      updatedAt: { lt: startedAt },
    },
    data: {
      status: "idle",
      updatedAt: startedAt,
    },
  });

  const staleMarkers = await db.chapterArtifactSyncCheckpoint.findMany({
    where: {
      artifactType: MANUAL_CHAPTER_SYNC_TYPE,
      syncMode: "manual",
      status: { in: ["running", "pending"] },
      updatedAt: { lt: startedAt },
    },
    select: {
      id: true,
      novelId: true,
      chapterId: true,
      contentHash: true,
      status: true,
      metadataJson: true,
      updatedAt: true,
    },
  });

  let markersRequeued = 0;
  let markersSettled = 0;
  let markersFailed = 0;
  let markersSuperseded = 0;

  for (const row of staleMarkers) {
    const chapter = await db.chapter.findFirst({
      where: { id: row.chapterId, novelId: row.novelId },
      select: { content: true },
    });
    const currentHash = chapter ? buildChapterArtifactContentHash(chapter.content ?? "") : null;
    if (!chapter || currentHash !== row.contentHash) {
      const superseded = await db.chapterArtifactSyncCheckpoint.updateMany({
        where: { id: row.id, status: row.status, updatedAt: row.updatedAt },
        data: { status: "superseded", updatedAt: startedAt },
      });
      markersSuperseded += superseded.count;
      continue;
    }

    const cleanPayload = extractCleanPayload(row.metadataJson, {
      novelId: row.novelId,
      chapterId: row.chapterId,
      contentHash: row.contentHash,
    });
    const job = cleanPayload
      ? await db.novelSideEffectJob.findUnique({
        where: {
          idempotencyKey: manualSyncJobKey(
            row.chapterId,
            cleanPayload.revision,
            cleanPayload.resumedReviewId,
          ),
        },
        select: { status: true },
      })
      : null;

    if (job && (job.status === "pending" || job.status === "failed")) {
      if (row.status === "running") {
        const requeued = await db.chapterArtifactSyncCheckpoint.updateMany({
          where: { id: row.id, status: row.status, updatedAt: row.updatedAt },
          data: {
            status: "pending",
            metadataJson: JSON.stringify(cleanPayload),
            updatedAt: startedAt,
          },
        });
        markersRequeued += requeued.count;
      }
      continue;
    }

    const boundaryRows = await db.chapterArtifactSyncCheckpoint.findMany({
      where: {
        novelId: row.novelId,
        chapterId: row.chapterId,
        contentHash: row.contentHash,
        artifactType: CHAPTER_ARTIFACT_BOUNDARY_TYPE,
        status: "succeeded",
      },
      select: { contentHash: true, artifactType: true, metadataJson: true },
      orderBy: { updatedAt: "desc" },
      take: 6,
    });
    const hasBoundary = hasCurrentChapterArtifactSyncBoundary(
      chapter.content,
      boundaryRows,
      { requireAppliedDelta: true },
    );

    if (hasBoundary) {
      const settled = await db.chapterArtifactSyncCheckpoint.updateMany({
        where: { id: row.id, status: row.status, updatedAt: row.updatedAt },
        data: { status: "succeeded", updatedAt: startedAt },
      });
      markersSettled += settled.count;
      continue;
    }

    const failedMetadata = {
      ...(cleanPayload ?? {
        novelId: row.novelId,
        chapterId: row.chapterId,
        contentHash: row.contentHash,
      }),
      result: {
        status: "failed",
        contentHash: row.contentHash,
        completedArtifacts: [],
        reason: "服务重启时检测到未完成的章节资料同步，请重新同步或从保存进度继续。",
      },
    };
    const failed = await db.chapterArtifactSyncCheckpoint.updateMany({
      where: { id: row.id, status: row.status, updatedAt: row.updatedAt },
      data: {
        status: "failed",
        metadataJson: JSON.stringify(failedMetadata),
        updatedAt: startedAt,
      },
    });
    markersFailed += failed.count;
  }

  const resetSubs = await db.chapterArtifactSyncCheckpoint.updateMany({
    where: {
      status: "running",
      updatedAt: { lt: startedAt },
      OR: [
        { artifactType: { in: [...RECOVERABLE_SUB_CHECKPOINT_TYPES] } },
        { artifactType: { startsWith: APPLY_SUB_CHECKPOINT_PREFIX } },
      ],
    },
    data: {
      status: "failed",
      metadataJson: JSON.stringify({
        attemptCount: 0,
        reason: STALE_RUNNING_STARTUP_REASON,
      }),
      updatedAt: startedAt,
    },
  });

  return {
    jobsRecovered,
    leasesReleased: releasedLeases.count,
    markersRequeued,
    markersSettled,
    markersFailed,
    markersSuperseded,
    subCheckpointsReset: resetSubs.count,
  };
}
