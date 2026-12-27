import { createHash, randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import {
  queuedBookEditBatchSchema,
  type BookEditOperation,
  type QueuedBookEditBatch,
} from "@ai-novel/shared/types/director/bookEditAgent";
import { BOOK_EDIT_QUEUE_ARTIFACT_TYPE } from "../../../modules/director";
import { prisma } from "../../../db/prisma";
import { withSqliteRetry } from "../../../db/sqliteRetry";
import { AppError } from "../../../middleware/errorHandler";

export { BOOK_EDIT_QUEUE_ARTIFACT_TYPE };
export const BOOK_EDIT_QUEUE_SCOPE = "book";
const MAX_QUEUED_HISTORY = 16;
const MAX_ACTIVE_QUEUED = 8;

type ArtifactDb = Pick<PrismaClient, "directorNextArtifact"> | Pick<Prisma.TransactionClient, "directorNextArtifact">;

export class RetryableBookEditBoundaryError extends AppError {
  readonly retryable = true;

  constructor(message: string) {
    super(message, 409);
    this.name = "RetryableBookEditBoundaryError";
  }
}

export function isRetryableBookEditBoundaryError(error: unknown): boolean {
  return error instanceof RetryableBookEditBoundaryError
    || Boolean(error && typeof error === "object" && (error as { retryable?: unknown }).retryable === true);
}

function hashQueue(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function parseBatches(raw: string | null | undefined): QueuedBookEditBatch[] {
  if (!raw?.trim()) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const results: QueuedBookEditBatch[] = [];
    for (const item of parsed) {
      const checked = queuedBookEditBatchSchema.safeParse(item);
      if (checked.success) results.push(checked.data);
    }
    return results;
  } catch {
    return [];
  }
}

function pruneBatches(batches: QueuedBookEditBatch[]): QueuedBookEditBatch[] {
  const active = batches.filter(b => b.status === "queued");
  const inactive = batches.filter(b => b.status !== "queued");
  return [...active, ...inactive].slice(0, MAX_QUEUED_HISTORY);
}

async function withQueueWriteLock<T>(
  novelId: string,
  db: ArtifactDb,
  run: (txDb: ArtifactDb) => Promise<T>,
): Promise<T> {
  if (db !== prisma) {
    return run(db);
  }
  return withSqliteRetry(
    () => prisma.$transaction(async tx => {
      await tx.novel.updateMany({ where: { id: novelId }, data: { directorEpoch: { increment: 0 } } });
      return run(tx);
    }, { isolationLevel: "Serializable" }),
    { label: "director.book_edit_queue.write" },
  );
}

export async function readQueuedBookEditBatches(
  novelId: string,
  db: ArtifactDb = prisma,
): Promise<QueuedBookEditBatch[]> {
  try {
    const row = await db.directorNextArtifact.findFirst({
      where: {
        novelId,
        type: BOOK_EDIT_QUEUE_ARTIFACT_TYPE,
        scope: BOOK_EDIT_QUEUE_SCOPE,
      },
      orderBy: { version: "desc" },
      select: { contentRef: true },
    });
    return parseBatches(row?.contentRef);
  } catch {
    return [];
  }
}

export async function saveQueuedBookEditBatches(
  novelId: string,
  batches: QueuedBookEditBatch[],
  db: ArtifactDb = prisma,
): Promise<QueuedBookEditBatch[]> {
  const normalized = pruneBatches(batches);
  const latest = await db.directorNextArtifact.findFirst({
    where: {
      novelId,
      type: BOOK_EDIT_QUEUE_ARTIFACT_TYPE,
      scope: BOOK_EDIT_QUEUE_SCOPE,
    },
    orderBy: { version: "desc" },
    select: { version: true },
  });
  const nextVersion = (latest?.version ?? 0) + 1;
  await db.directorNextArtifact.create({
    data: {
      id: `${novelId}:${BOOK_EDIT_QUEUE_ARTIFACT_TYPE}:${nextVersion}`,
      novelId,
      type: BOOK_EDIT_QUEUE_ARTIFACT_TYPE,
      scope: BOOK_EDIT_QUEUE_SCOPE,
      version: nextVersion,
      status: "confirmed",
      protectedUserContent: true,
      contentRef: JSON.stringify(normalized),
      contentHash: hashQueue(normalized),
    },
  });
  return normalized;
}

export async function enqueueBookEditBatch(
  novelId: string,
  input: {
    turnId: string;
    sessionId?: string;
    summary: string;
    operations: BookEditOperation[];
    allowMissingDependencies?: boolean;
    acknowledgedMissingDependencies?: Record<string, string[]>;
  },
  db: ArtifactDb = prisma,
): Promise<{ batch: QueuedBookEditBatch; batches: QueuedBookEditBatch[] }> {
  if (input.operations.length === 0) {
    throw new AppError("没有可加入安全边界队列的结构修改项。", 400, { uiMessage: { key: "serviceErrors:thereAreNoStructuralEditsToQueueForASafe" } });
  }
  return withQueueWriteLock(novelId, db, async txDb => {
    const current = await readQueuedBookEditBatches(novelId, txDb);
    const activeCount = current.filter(item => item.status === "queued").length;
    if (activeCount >= MAX_ACTIVE_QUEUED) {
      throw new AppError(`待生效队列最多排队 ${MAX_ACTIVE_QUEUED} 批修改，请等待当前步骤完成或先取消旧队列。`, 400, { uiMessage: { key: "serviceErrors:upToEditBatchesCanWaitInTheQueueWait", params: { value: String(MAX_ACTIVE_QUEUED) } } });
    }
    const hasScopedAck = Boolean(
      input.acknowledgedMissingDependencies
      && Object.keys(input.acknowledgedMissingDependencies).length > 0,
    );
    const batch: QueuedBookEditBatch = {
      id: `qedit_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
      turnId: input.turnId,
      ...(input.sessionId && input.sessionId !== "default" ? { sessionId: input.sessionId } : {}),
      summary: input.summary.trim().slice(0, 600) || "待生效的结构修改",
      operations: input.operations,
      status: "queued",
      ...(hasScopedAck
        ? { acknowledgedMissingDependencies: input.acknowledgedMissingDependencies }
        : input.allowMissingDependencies
          ? { allowMissingDependencies: true }
          : {}),
      createdAt: new Date().toISOString(),
      appliedAt: null,
      error: null,
    };
    const batches = await saveQueuedBookEditBatches(novelId, [batch, ...current], txDb);
    return { batch, batches };
  });
}

export async function cancelQueuedBookEditBatch(
  novelId: string,
  batchId: string,
  db: ArtifactDb = prisma,
): Promise<QueuedBookEditBatch[]> {
  return withQueueWriteLock(novelId, db, async txDb => {
    const current = await readQueuedBookEditBatches(novelId, txDb);
    const target = current.find(item => item.id === batchId);
    if (!target) {
      throw new AppError("找不到这条待生效修改批次。", 404, { uiMessage: { key: "serviceErrors:pendingEditBatchNotFound" } });
    }
    if (target.status !== "queued") {
      throw new AppError("该批次已处理，无法取消。", 409, { uiMessage: { key: "serviceErrors:thisBatchWasProcessedAndCantBeCancelled" } });
    }
    const next = current.map(item =>
      item.id === batchId ? { ...item, status: "cancelled" as const } : item,
    );
    return saveQueuedBookEditBatches(novelId, next, txDb);
  });
}

export async function drainQueuedBookEditsWithExecutor(
  novelId: string,
  executor: (batch: QueuedBookEditBatch) => Promise<void>,
  db: ArtifactDb = prisma,
): Promise<{
  appliedBatchIds: string[];
  failedBatchIds: string[];
  deferredBatchIds: string[];
  batches: QueuedBookEditBatch[];
}> {
  const initial = await readQueuedBookEditBatches(novelId, db);
  // Apply oldest queued batch first (FIFO).
  const pending = [...initial]
    .filter(item => item.status === "queued")
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  if (pending.length === 0) {
    return { appliedBatchIds: [], failedBatchIds: [], deferredBatchIds: [], batches: initial };
  }

  const appliedBatchIds: string[] = [];
  const failedBatchIds: string[] = [];
  const deferredBatchIds: string[] = [];
  const updatedById = new Map<string, QueuedBookEditBatch>();

  for (let i = 0; i < pending.length; i += 1) {
    const batch = pending[i];
    try {
      await executor(batch);
      appliedBatchIds.push(batch.id);
      updatedById.set(batch.id, {
        ...batch,
        status: "applied",
        appliedAt: new Date().toISOString(),
        error: null,
      });
    } catch (error) {
      if (isRetryableBookEditBoundaryError(error)) {
        // Transient boundary (active generation job, background side-effect sync, or rename).
        // Keep this and subsequent queued batches in "queued" status so the next safe boundary retries them.
        for (let j = i; j < pending.length; j += 1) {
          deferredBatchIds.push(pending[j].id);
        }
        break;
      }
      failedBatchIds.push(batch.id);
      const message = error instanceof Error ? error.message : "排队修改未能自动生效，请重新生成方案后再应用。";
      updatedById.set(batch.id, {
        ...batch,
        status: "failed",
        error: message.slice(0, 500),
      });
    }
  }

  if (updatedById.size === 0) {
    return { appliedBatchIds, failedBatchIds, deferredBatchIds, batches: initial };
  }

  // Re-read inside serialized transaction before merging so batches enqueued concurrently are never dropped.
  const saved = await withQueueWriteLock(novelId, db, async txDb => {
    const latest = await readQueuedBookEditBatches(novelId, txDb);
    const merged = latest.map(item => {
      const updated = updatedById.get(item.id);
      if (!updated) return item;
      // The application transaction may already have written the final receipt.
      return item.status === "queued" ? updated : item;
    });
    return merged.some((item, index) => item !== latest[index])
      ? saveQueuedBookEditBatches(novelId, merged, txDb)
      : latest;
  });

  return { appliedBatchIds, failedBatchIds, deferredBatchIds, batches: saved };
}
