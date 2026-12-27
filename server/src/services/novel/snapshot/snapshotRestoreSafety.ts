import { createHash } from "node:crypto";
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

export function hashSnapshotContent(content: string): string {
  return createHash("sha256").update(content).digest("hex");
}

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
  expectedChapters?: ReadonlyArray<{
    id: string;
    contentHash?: string;
    acceptableContentHashes?: ReadonlyArray<string>;
  }>;
  hashContent?: (content: string) => string;
  expectedVolumeCount?: number;
  expectedVolumeContentDigest?: string | null;
  computeVolumeDigest?: (volumes: unknown[]) => string | null;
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
  if (params.expectedChapters && params.expectedChapters.length > 0) {
    const backupById = new Map<string, { content?: string | null }>();
    for (const entry of parsed.chapters) {
      if (entry && typeof entry === "object" && typeof (entry as { id?: unknown }).id === "string") {
        backupById.set((entry as { id: string }).id, entry as { content?: string | null });
      }
    }
    for (const expected of params.expectedChapters) {
      const found = backupById.get(expected.id);
      if (!found) {
        throw new AppError(
          "恢复前自动备份缺少部分章节内容，已中止恢复并保持原书完整可用。",
          500,
          {
            code: "SNAPSHOT_BACKUP_VERIFICATION_FAILED",
            backupSnapshotId: params.backupId,
            uiMessage: { key: "serviceErrors:snapshotBackupVerificationFailed" },
          },
        );
      }
      if (params.hashContent) {
        const allowedHashes = new Set<string>();
        if (expected.contentHash) {
          allowedHashes.add(expected.contentHash);
        }
        if (expected.acceptableContentHashes) {
          for (const hash of expected.acceptableContentHashes) {
            if (hash) allowedHashes.add(hash);
          }
        }
        if (allowedHashes.size > 0) {
          const backupHash = params.hashContent(typeof found.content === "string" ? found.content : "");
          if (!allowedHashes.has(backupHash)) {
            throw new AppError(
              "恢复前自动备份正文校验不一致，已中止恢复并保持原书完整可用。",
              500,
              {
                code: "SNAPSHOT_BACKUP_VERIFICATION_FAILED",
                backupSnapshotId: params.backupId,
                uiMessage: { key: "serviceErrors:snapshotBackupVerificationFailed" },
              },
            );
          }
        }
      }
    }
  }
  if (params.expectedVolumeCount && params.expectedVolumeCount > 0) {
    const backupVolumes = (parsed as { volumes?: unknown }).volumes;
    if (!Array.isArray(backupVolumes) || backupVolumes.length < params.expectedVolumeCount) {
      throw new AppError(
        "恢复前自动备份缺少分卷规划数据，已中止恢复并保持原书完整可用。",
        500,
        {
          code: "SNAPSHOT_BACKUP_VERIFICATION_FAILED",
          backupSnapshotId: params.backupId,
          uiMessage: { key: "serviceErrors:snapshotBackupVerificationFailed" },
        },
      );
    }
    if (params.expectedVolumeContentDigest && params.computeVolumeDigest) {
      const backupDigest = params.computeVolumeDigest(backupVolumes);
      if (backupDigest !== params.expectedVolumeContentDigest) {
        throw new AppError(
          "恢复前自动备份分卷规划校验不一致，已中止恢复并保持原书完整可用。",
          500,
          {
            code: "SNAPSHOT_BACKUP_VERIFICATION_FAILED",
            backupSnapshotId: params.backupId,
            uiMessage: { key: "serviceErrors:snapshotBackupVerificationFailed" },
          },
        );
      }
    }
  }
  return {
    backupRow,
    verified: true,
    byteLength: Buffer.byteLength(backupRow.snapshotData, "utf8"),
  };
}

async function readLiveBackupChaptersAndCount(novelId: string): Promise<{
  chapters: Array<{ id: string; content: string | null }>;
  count: number;
}> {
  if (typeof prisma.chapter?.findMany === "function") {
    const chapters = await prisma.chapter.findMany({
      where: { novelId },
      select: { id: true, content: true },
    });
    return { chapters, count: chapters.length };
  }
  const count = typeof prisma.chapter?.count === "function"
    ? await prisma.chapter.count({ where: { novelId } })
    : 0;
  return { chapters: [], count };
}

async function readLiveBackupVolumeCount(novelId: string, requireVolumeCount: boolean): Promise<number> {
  if (!requireVolumeCount || typeof prisma.volumePlan?.count !== "function") {
    return 0;
  }
  return prisma.volumePlan.count({ where: { novelId } });
}

export async function createAndVerifyPreRestoreBackup<TMeta>(params: {
  novelId: string;
  snapshotId: string;
  snapshotLabel?: string | null;
  requireVolumeCount: boolean;
  createBackupSnapshot: (novelId: string, label: string, meta: TMeta) => Promise<{ id: string }>;
  meta: TMeta;
}): Promise<{
  backup: { id: string };
  backupRow: { id: string; novelId: string; snapshotData: string; triggerType: string; label: string | null } | null;
  backupVerification: { verified: boolean; byteLength: number };
}> {
  const [preState, preVolumeCount] = await Promise.all([
    readLiveBackupChaptersAndCount(params.novelId),
    readLiveBackupVolumeCount(params.novelId, params.requireVolumeCount),
  ]);
  const backup = await params.createBackupSnapshot(
    params.novelId,
    `before-restore-${params.snapshotId.slice(0, 8)}`,
    params.meta,
  );
  const [postState, postVolumeCount] = await Promise.all([
    readLiveBackupChaptersAndCount(params.novelId),
    readLiveBackupVolumeCount(params.novelId, params.requireVolumeCount),
  ]);

  const preById = new Map(preState.chapters.map((ch) => [ch.id, ch]));
  const expectedChapters: Array<{ id: string; acceptableContentHashes: string[] }> = [];
  for (const post of postState.chapters) {
    const pre = preById.get(post.id);
    if (!pre) continue;
    const preHash = hashSnapshotContent(pre.content ?? "");
    const postHash = hashSnapshotContent(post.content ?? "");
    expectedChapters.push({
      id: post.id,
      acceptableContentHashes: preHash === postHash ? [preHash] : [preHash, postHash],
    });
  }

  const verification = await verifyBackupSnapshotOrThrow({
    novelId: params.novelId,
    backupId: backup.id,
    expectedChapterCount: Math.min(preState.count, postState.count),
    expectedChapters,
    hashContent: hashSnapshotContent,
    expectedVolumeCount: Math.min(preVolumeCount, postVolumeCount),
  });
  return {
    backup,
    backupRow: verification.backupRow,
    backupVerification: { verified: verification.verified, byteLength: verification.byteLength },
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
