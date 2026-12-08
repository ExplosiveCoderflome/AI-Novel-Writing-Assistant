import type { Prisma, PrismaClient } from "@prisma/client";
import { canRecoverFailedGeneration } from "../../domain/control";

export const ACTIVE_DIRECTOR_RUN_STATUSES = ["queued", "running", "waiting_gate", "paused"] as const;
export const STALE_DIRECTOR_EPOCH_FAILURE_REASON = "该创作属于旧导演代次，已自动结束。";

type RunEpochDb = Pick<Prisma.TransactionClient, "novel" | "directorNextRunControl"> | PrismaClient;

export function readContractExecutionEpoch(contractJson: string): number {
  try {
    const parsed = JSON.parse(contractJson) as { executionEpoch?: unknown } | null;
    const value = parsed?.executionEpoch ?? 0;
    if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) {
      return value;
    }
  } catch {
    // Malformed contract JSON cannot belong to a valid current epoch.
  }
  return -1;
}

export async function findActiveRunIdForEpoch(
  db: RunEpochDb,
  novelId: string,
  expectedEpoch?: number,
  excludeRunId?: string,
): Promise<string | null> {
  const epoch = expectedEpoch
    ?? (await db.novel.findUnique({ where: { id: novelId }, select: { directorEpoch: true } }))?.directorEpoch
    ?? 0;
  const rows = await db.directorNextRunControl.findMany({
    where: {
      novelId,
      ...(excludeRunId ? { runId: { not: excludeRunId } } : {}),
      status: { in: [...ACTIVE_DIRECTOR_RUN_STATUSES] },
    },
    select: {
      runId: true,
      run: { select: { contractJson: true } },
    },
    orderBy: { updatedAt: "desc" },
  });
  const match = rows.find((row) => readContractExecutionEpoch(row.run.contractJson) === epoch);
  return match?.runId ?? null;
}

export async function hasCurrentRecoverableFailedRun(
  db: Pick<Prisma.TransactionClient, "directorNextRun">,
  novelId: string,
  expectedEpoch: number,
): Promise<boolean> {
  // Older failed runs are history once another run is the current one.
  const latest = await db.directorNextRun.findFirst({
    where: {novelId},
    orderBy: {createdAt: "desc"},
    select: {
      contractJson: true,
      control: {select: {status: true, failureReason: true}},
      events: {
        where: {type: {in: ["stop_signal", "stop_signal_cleared"]}},
        orderBy: {seq: "desc"}, take: 1,
        select: {type: true, payloadJson: true},
      },
    },
  });
  if (latest?.control?.status !== "failed" || readContractExecutionEpoch(latest.contractJson) !== expectedEpoch) return false;
  const signal = latest.events[0];
  return signal?.type === "stop_signal" &&
    canRecoverFailedGeneration({status: "failed", failureReason: latest.control.failureReason}, JSON.parse(signal.payloadJson));
}

export async function retireStaleEpochActiveRuns(
  db: RunEpochDb,
  novelId: string,
  currentEpoch: number,
): Promise<number> {
  const rows = await db.directorNextRunControl.findMany({
    where: {
      novelId,
      status: { in: [...ACTIVE_DIRECTOR_RUN_STATUSES] },
    },
    select: {
      runId: true,
      version: true,
      run: { select: { contractJson: true } },
    },
  });
  let retired = 0;
  for (const row of rows) {
    if (readContractExecutionEpoch(row.run.contractJson) === currentEpoch) {
      continue;
    }
    const updated = await db.directorNextRunControl.updateMany({
      where: {
        runId: row.runId,
        version: row.version,
        status: { in: [...ACTIVE_DIRECTOR_RUN_STATUSES] },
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
  return retired;
}
