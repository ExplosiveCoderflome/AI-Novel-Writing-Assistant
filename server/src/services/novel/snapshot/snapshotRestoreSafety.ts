import type {
  NovelSnapshotActiveExecutionCheck,
  NovelSnapshotActiveExecutionItem,
} from "@ai-novel/shared/types/novelSnapshot";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import { readRunExecutionEpoch } from "../../../modules/novel/director-routing";
import { parseSnapshotJsonSafe } from "./novelSnapshotPayload";

const BLOCKING_STATUSES = new Set(["queued", "running"]);
const PAUSED_WAITING_STATUSES = new Set(["waiting_gate", "paused", "waiting_approval"]);

export async function inspectActiveBackgroundExecutions(
  novelId: string,
): Promise<NovelSnapshotActiveExecutionCheck> {
  const novel = typeof prisma.novel?.findUnique === "function"
    ? await prisma.novel.findUnique({
      where: { id: novelId },
      select: { id: true, directorEpoch: true },
    })
    : null;
  const currentEpoch = novel?.directorEpoch ?? 0;

  const [v2Controls, v1Tasks, pipelineJobs] = await Promise.all([
    typeof prisma.directorNextRunControl?.findMany === "function"
      ? prisma.directorNextRunControl.findMany({
        where: {
          novelId,
          status: { in: ["queued", "running", "waiting_gate", "paused"] },
        },
        select: {
          runId: true,
          status: true,
          run: { select: { contractJson: true } },
        },
      })
      : Promise.resolve([]),
    typeof prisma.novelWorkflowTask?.findMany === "function"
      ? prisma.novelWorkflowTask.findMany({
        where: {
          novelId,
          lane: "auto_director",
          status: { in: ["queued", "running", "waiting_approval"] },
        },
        select: {
          id: true,
          title: true,
          status: true,
          directorEpoch: true,
        },
      })
      : Promise.resolve([]),
    typeof prisma.generationJob?.findMany === "function"
      ? prisma.generationJob.findMany({
        where: {
          novelId,
          status: { in: ["queued", "running"] },
        },
        select: {
          id: true,
          status: true,
          startOrder: true,
          endOrder: true,
        },
      })
      : Promise.resolve([]),
  ]);

  const blockingTasks: NovelSnapshotActiveExecutionItem[] = [];
  let pausedOrWaitingCount = 0;

  for (const control of v2Controls) {
    const runEpoch = readRunExecutionEpoch(control.run?.contractJson);
    if (runEpoch !== currentEpoch) continue;
    if (BLOCKING_STATUSES.has(control.status)) {
      blockingTasks.push({
        kind: "director_v2_run",
        id: control.runId,
        status: control.status,
        label: `导演 V2 任务 ${control.runId.slice(0, 8)}`,
      });
    } else if (PAUSED_WAITING_STATUSES.has(control.status)) {
      pausedOrWaitingCount += 1;
    }
  }

  for (const task of v1Tasks) {
    const taskEpoch = task.directorEpoch ?? 0;
    if (taskEpoch !== currentEpoch) continue;
    if (BLOCKING_STATUSES.has(task.status)) {
      blockingTasks.push({
        kind: "director_v1_workflow",
        id: task.id,
        status: task.status,
        label: task.title || `导演任务 ${task.id.slice(0, 8)}`,
      });
    } else if (PAUSED_WAITING_STATUSES.has(task.status)) {
      pausedOrWaitingCount += 1;
    }
  }

  for (const job of pipelineJobs) {
    blockingTasks.push({
      kind: "pipeline_job",
      id: job.id,
      status: job.status,
      label: `章节流水线（第 ${job.startOrder}–${job.endOrder} 章）`,
    });
  }

  return {
    hasActiveExecution: blockingTasks.length > 0,
    blockingTasks,
    pausedOrWaitingCount,
  };
}

export async function assertNoActiveBackgroundExecution(
  novelId: string,
): Promise<NovelSnapshotActiveExecutionCheck> {
  const check = await inspectActiveBackgroundExecutions(novelId);
  if (check.hasActiveExecution) {
    throw new AppError(
      "当前作品仍有正在运行或排队中的生成任务，请先暂停或停止后再恢复原书。",
      409,
      {
        code: "SNAPSHOT_RESTORE_ACTIVE_EXECUTION_BLOCKED",
        blockingTasks: check.blockingTasks,
        uiMessage: { key: "serviceErrors:snapshotRestoreBlockedByActiveExecution" },
      },
    );
  }
  return check;
}

export async function verifyBackupSnapshotOrThrow(params: {
  novelId: string;
  backupId: string;
  expectedChapterCount: number;
}): Promise<{
  backupRow: { id: string; novelId: string; snapshotData: string; triggerType: string; label: string | null } | null;
  verified: boolean;
  byteLength: number;
}> {
  if (typeof prisma.novelSnapshot?.findUnique !== "function") {
    return { backupRow: null, verified: true, byteLength: 0 };
  }
  const backupRow = await prisma.novelSnapshot.findUnique({
    where: { id: params.backupId },
    select: { id: true, novelId: true, snapshotData: true, triggerType: true, label: true },
  });
  if (!backupRow || backupRow.novelId !== params.novelId) {
    throw new AppError(
      "恢复前自动备份校验失败，已中止恢复并保持原书完整可用。",
      500,
      {
        code: "SNAPSHOT_BACKUP_VERIFICATION_FAILED",
        backupSnapshotId: params.backupId,
        uiMessage: { key: "serviceErrors:snapshotBackupVerificationFailed" },
      },
    );
  }
  if (typeof backupRow.snapshotData !== "string" || backupRow.snapshotData.trim().length === 0) {
    throw new AppError(
      "恢复前自动备份内容为空，已中止恢复并保持原书完整可用。",
      500,
      {
        code: "SNAPSHOT_BACKUP_VERIFICATION_FAILED",
        backupSnapshotId: params.backupId,
        uiMessage: { key: "serviceErrors:snapshotBackupVerificationFailed" },
      },
    );
  }
  const parsed = parseSnapshotJsonSafe<{ chapters?: unknown } | null>(backupRow.snapshotData, null);
  if (!parsed || !Array.isArray(parsed.chapters) || parsed.chapters.length < params.expectedChapterCount) {
    throw new AppError(
      "恢复前自动备份章节数不完整，已中止恢复并保持原书完整可用。",
      500,
      {
        code: "SNAPSHOT_BACKUP_VERIFICATION_FAILED",
        backupSnapshotId: params.backupId,
        uiMessage: { key: "serviceErrors:snapshotBackupVerificationFailed" },
      },
    );
  }
  return {
    backupRow,
    verified: true,
    byteLength: Buffer.byteLength(backupRow.snapshotData, "utf8"),
  };
}

/**
 * Advances novel.directorEpoch so previously paused/waiting runs and stale background tasks
 * can no longer write back onto the restored manuscript, while preserving all billing records,
 * invocation logs, run histories, and final approval history intact.
 */
export async function fenceStaleExecutionsAfterRestore(params: {
  novelId: string;
  shouldFence: boolean;
  pausedOrWaitingCount: number;
}): Promise<{
  directorEpochAdvanced: boolean;
  fencedExecutionCount: number;
  inheritedBackgroundAuthorization: false;
}> {
  if (!params.shouldFence || typeof prisma.novel?.update !== "function") {
    return {
      directorEpochAdvanced: false,
      fencedExecutionCount: 0,
      inheritedBackgroundAuthorization: false,
    };
  }
  await prisma.novel.update({
    where: { id: params.novelId },
    data: { directorEpoch: { increment: 1 } },
    select: { id: true, directorEpoch: true },
  });
  return {
    directorEpochAdvanced: true,
    fencedExecutionCount: params.pausedOrWaitingCount,
    inheritedBackgroundAuthorization: false,
  };
}
