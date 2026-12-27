import {prisma} from "../../db/prisma";
import {parsePipelinePayload} from "../../services/novel/pipelineJobState";
import {NovelCorePipelineService} from "../../services/novel/novelCorePipelineService";
import {
  ACTIVE_DIRECTOR_RUN_STATUSES,
  STALE_DIRECTOR_EPOCH_FAILURE_REASON,
  readContractExecutionEpoch,
} from "../../modules/director/infrastructure/execution/runEpoch";
import { SERVER_RESTARTED_DIRECTOR_PAUSE_REASON } from "../../modules/director/domain";

export { SERVER_RESTARTED_DIRECTOR_PAUSE_REASON };

export interface ReconcileStaleEpochDirectorRunsResult {
  retired: number;
}

export interface ReconcileStaleEpochDirectorRunsOptions {
  db?: Pick<typeof prisma, "directorNextRunControl" | "novel">;
}

/**
 * Retire active V2 director runs whose executionEpoch no longer matches their novel's current directorEpoch
 * (or whose novel has switched back to V1). Those runs can never be executed by the worker and would
 * otherwise remain stuck in an active state forever.
 */
export async function reconcileStaleEpochDirectorNextRuns(
  options: ReconcileStaleEpochDirectorRunsOptions = {},
): Promise<ReconcileStaleEpochDirectorRunsResult> {
  const db = options.db ?? prisma;
  const activeControls = await db.directorNextRunControl.findMany({
    where: {status: {in: [...ACTIVE_DIRECTOR_RUN_STATUSES]}},
    select: {
      runId: true,
      novelId: true,
      version: true,
      run: {
        select: {
          contractJson: true,
        },
      },
    },
  });
  if (activeControls.length === 0) {
    return {retired: 0};
  }

  const novelIds = Array.from(new Set(activeControls.map(row => row.novelId)));
  const novels = await db.novel.findMany({
    where: {id: {in: novelIds}},
    select: {id: true, directorEpoch: true, directorVersion: true},
  });
  const novelById = new Map(novels.map(novel => [novel.id, novel]));

  let retired = 0;
  for (const row of activeControls) {
    const novel = novelById.get(row.novelId);
    if (!novel) continue;
    const runEpoch = readContractExecutionEpoch(row.run.contractJson);
    const isStaleEpoch = runEpoch !== novel.directorEpoch;
    const isSwitchedToV1 = novel.directorVersion === "v1";
    if (!isStaleEpoch && !isSwitchedToV1) continue;

    const updated = await db.directorNextRunControl.updateMany({
      where: {
        runId: row.runId,
        version: row.version,
        status: {in: [...ACTIVE_DIRECTOR_RUN_STATUSES]},
      },
      data: {
        status: "failed",
        failureReason: STALE_DIRECTOR_EPOCH_FAILURE_REASON,
        pauseJson: null,
        gateJson: null,
        cursorStepId: null,
        leaseOwner: null,
        leaseExpiresAt: null,
        heartbeatAt: null,
        version: row.version + 1,
      },
    });
    retired += updated.count;
  }

  return {retired};
}

export interface PauseInterruptedDirectorNextRunsResult {
  paused: number;
  runIds: string[];
}

export interface PauseInterruptedDirectorNextRunsOptions {
  db?: typeof prisma;
  startedAt?: Date;
}

/**
 * Pause pre-existing `queued` and `running` V2 director runs on server startup (before HTTP listening
 * and worker startup) so migrated/copied databases never silently auto-start or auto-resume and spend
 * model quota before the author explicitly confirms resume. Intentionally leaves waiting_gate, paused,
 * terminal runs, newly queued runs after startup, V1 tasks, and manual chapter sync checkpoints untouched.
 */
export async function pauseInterruptedDirectorNextRunsOnStartup(
  options: PauseInterruptedDirectorNextRunsOptions = {},
): Promise<PauseInterruptedDirectorNextRunsResult> {
  const db = options.db ?? prisma;
  const interruptedControls = await db.directorNextRunControl.findMany({
    where: {
      status: { in: ["queued", "running"] },
      ...(options.startedAt ? { updatedAt: { lte: options.startedAt } } : {}),
    },
    select: {
      runId: true,
      version: true,
    },
  });
  if (interruptedControls.length === 0) {
    return { paused: 0, runIds: [] };
  }

  const runIds: string[] = [];
  for (const row of interruptedControls) {
    const transitioned = await db.$transaction(async (tx) => {
      const updated = await tx.directorNextRunControl.updateMany({
        where: {
          runId: row.runId,
          version: row.version,
          status: { in: ["queued", "running"] },
        },
        data: {
          status: "paused",
          version: row.version + 1,
          pauseJson: JSON.stringify({
            kind: "manual_recovery",
            reason: SERVER_RESTARTED_DIRECTOR_PAUSE_REASON,
          }),
          cursorStepId: null,
          leaseOwner: null,
          leaseExpiresAt: null,
          heartbeatAt: null,
        },
      });
      if (updated.count !== 1) return false;
      const latest = await tx.directorNextEvent.findFirst({
        where: { runId: row.runId },
        orderBy: { seq: "desc" },
        select: { seq: true },
      });
      const seq = (latest?.seq ?? 0) + 1;
      await tx.directorNextEvent.create({
        data: {
          id: `${row.runId}:${seq}`,
          runId: row.runId,
          seq,
          type: "stop_signal",
          payloadJson: JSON.stringify({
            kind: "manual_recovery",
            reason: SERVER_RESTARTED_DIRECTOR_PAUSE_REASON,
            action: "pause_for_manual",
            source: "runtime",
          }),
        },
      });
      return true;
    });
    if (transitioned) {
      runIds.push(row.runId);
    }
  }

  return { paused: runIds.length, runIds };
}

export interface ReconcileOrphanDirectorNextJobsResult {
  cancelled: number;
  failed: number;
  leaseCleared: number;
}

export interface ReconcileOrphanDirectorNextJobsOptions {
  isStartup?: boolean;
  now?: Date;
  db?: Pick<typeof prisma, "generationJob" | "directorNextRunControl">;
  isJobActive?: (jobId: string) => boolean;
}

function readDirectorNextRunId(payload: string | null | undefined): string | null {
  if (!payload) return null;
  try {
    const parsed = parsePipelinePayload(payload);
    if (parsed.directorNext?.runId) return parsed.directorNext.runId;
  } catch {
    // Fall back to raw JSON inspection so a malformed legacy snapshot never blocks orphan cleanup.
  }
  try {
    const raw = JSON.parse(payload) as {directorNext?: {runId?: unknown}} | null;
    return typeof raw?.directorNext?.runId === "string" && raw.directorNext.runId.trim()
      ? raw.directorNext.runId.trim()
      : null;
  } catch {
    return null;
  }
}

/**
 * Reconcile V2 director-owned GenerationJobs left orphaned after a crash or cancelled run.
 * Intentionally scoped only to jobs carrying `payload.directorNext.runId` so V1/V2 isolation stays intact.
 */
export async function reconcileOrphanDirectorNextGenerationJobs(
  options: ReconcileOrphanDirectorNextJobsOptions = {},
): Promise<ReconcileOrphanDirectorNextJobsResult> {
  const db = options.db ?? prisma;
  const now = options.now ?? new Date();
  const isStartup = options.isStartup ?? false;
  const isJobActive = options.isJobActive ?? ((jobId: string) => NovelCorePipelineService.isJobActiveInProcess(jobId));

  const jobs = await db.generationJob.findMany({
    where: {status: {in: ["queued", "running"]}},
    select: {
      id: true,
      status: true,
      payload: true,
      cancelRequestedAt: true,
      error: true,
      executionOwner: true,
      executionLeaseExpiresAt: true,
      heartbeatAt: true,
    },
  });

  const v2Jobs: Array<{job: typeof jobs[number]; runId: string}> = [];
  for (const job of jobs) {
    const runId = readDirectorNextRunId(job.payload);
    if (!runId) continue;
    // A request can resume a job while HTTP is already listening and this sweep is still running.
    if (isJobActive(job.id)) continue;
    v2Jobs.push({job, runId});
  }

  if (v2Jobs.length === 0) {
    return {cancelled: 0, failed: 0, leaseCleared: 0};
  }

  const runIds = Array.from(new Set(v2Jobs.map(item => item.runId)));
  const controls = await db.directorNextRunControl.findMany({
    where: {runId: {in: runIds}},
    select: {runId: true, status: true},
  });
  const controlByRunId = new Map(controls.map(control => [control.runId, control.status]));

  let cancelled = 0;
  let failed = 0;
  let leaseCleared = 0;

  for (const {job, runId} of v2Jobs) {
    const controlStatus = controlByRunId.get(runId);

    if (job.cancelRequestedAt || !controlStatus || controlStatus === "cancelled") {
      await db.generationJob.updateMany({
        where: {id: job.id, status: {in: ["queued", "running"]}},
        data: {
          status: "cancelled",
          cancelRequestedAt: job.cancelRequestedAt ?? now,
          finishedAt: now,
          heartbeatAt: null,
          executionOwner: null,
          executionLeaseExpiresAt: null,
          pendingManualRecovery: false,
        },
      });
      cancelled += 1;
      continue;
    }

    if (controlStatus === "failed" || controlStatus === "completed") {
      await db.generationJob.updateMany({
        where: {id: job.id, status: {in: ["queued", "running"]}},
        data: {
          status: "failed",
          error: job.error ?? "所属导演运行已结束，已自动清理中断的正文作业。",
          finishedAt: now,
          heartbeatAt: null,
          executionOwner: null,
          executionLeaseExpiresAt: null,
          pendingManualRecovery: false,
        },
      });
      failed += 1;
      continue;
    }

    // queued, running, and paused stay resumable. Clear only the dead process lease.
    if (isStartup && (job.executionOwner || job.executionLeaseExpiresAt || job.heartbeatAt)) {
      await db.generationJob.updateMany({
        where: {id: job.id, status: {in: ["queued", "running"]}},
        data: {
          heartbeatAt: null,
          executionOwner: null,
          executionLeaseExpiresAt: null,
        },
      });
      leaseCleared += 1;
    }
  }

  return {cancelled, failed, leaseCleared};
}
