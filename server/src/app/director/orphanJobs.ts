import {prisma} from "../../db/prisma";
import {parsePipelinePayload} from "../../services/novel/pipelineJobState";
import {NovelCorePipelineService} from "../../services/novel/novelCorePipelineService";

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
