import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import {
  queuedBookEditBatchSchema,
  type BookEditOperation,
  type QueuedBookEditBatch,
} from "@ai-novel/shared/types/director/bookEditAgent";
import { prisma } from "../../../db/prisma";
import { artifactContentHash } from "../../../modules/director";
import { AppError } from "../../../middleware/errorHandler";

export const BOOK_EDIT_QUEUE_ARTIFACT_TYPE = "book_edit_queue";
export const BOOK_EDIT_QUEUE_SCOPE = "book";
const MAX_QUEUED_HISTORY = 16;
const MAX_ACTIVE_QUEUED = 8;

type ArtifactDb = Pick<PrismaClient, "directorNextArtifact"> | Pick<Prisma.TransactionClient, "directorNextArtifact">;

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
      contentHash: artifactContentHash(normalized),
    },
  });
  return normalized;
}

export async function enqueueBookEditBatch(
  novelId: string,
  input: {
    turnId: string;
    summary: string;
    operations: BookEditOperation[];
  },
  db: ArtifactDb = prisma,
): Promise<{ batch: QueuedBookEditBatch; batches: QueuedBookEditBatch[] }> {
  if (input.operations.length === 0) {
    throw new AppError("没有可加入安全边界队列的结构修改项。", 400);
  }
  const current = await readQueuedBookEditBatches(novelId, db);
  const activeCount = current.filter(item => item.status === "queued").length;
  if (activeCount >= MAX_ACTIVE_QUEUED) {
    throw new AppError(`待生效队列最多排队 ${MAX_ACTIVE_QUEUED} 批修改，请等待当前步骤完成或先取消旧队列。`, 400);
  }
  const batch: QueuedBookEditBatch = {
    id: `qedit_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
    turnId: input.turnId,
    summary: input.summary.trim().slice(0, 600) || "待生效的结构修改",
    operations: input.operations,
    status: "queued",
    createdAt: new Date().toISOString(),
    appliedAt: null,
    error: null,
  };
  const batches = await saveQueuedBookEditBatches(novelId, [batch, ...current], db);
  return { batch, batches };
}

export async function cancelQueuedBookEditBatch(
  novelId: string,
  batchId: string,
  db: ArtifactDb = prisma,
): Promise<QueuedBookEditBatch[]> {
  const current = await readQueuedBookEditBatches(novelId, db);
  const target = current.find(item => item.id === batchId);
  if (!target) {
    throw new AppError("找不到这条待生效修改批次。", 404);
  }
  if (target.status !== "queued") {
    throw new AppError("该批次已处理，无法取消。", 409);
  }
  const next = current.map(item =>
    item.id === batchId ? { ...item, status: "cancelled" as const } : item,
  );
  return saveQueuedBookEditBatches(novelId, next, db);
}

export async function drainQueuedBookEditsWithExecutor(
  novelId: string,
  executor: (batch: QueuedBookEditBatch) => Promise<void>,
  db: ArtifactDb = prisma,
): Promise<{
  appliedBatchIds: string[];
  failedBatchIds: string[];
  batches: QueuedBookEditBatch[];
}> {
  const current = await readQueuedBookEditBatches(novelId, db);
  // Apply oldest queued batch first (FIFO).
  const pending = [...current]
    .filter(item => item.status === "queued")
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  if (pending.length === 0) {
    return { appliedBatchIds: [], failedBatchIds: [], batches: current };
  }

  const appliedBatchIds: string[] = [];
  const failedBatchIds: string[] = [];
  const updatedById = new Map<string, QueuedBookEditBatch>();

  for (const batch of pending) {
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
      failedBatchIds.push(batch.id);
      const message = error instanceof Error ? error.message : "排队修改未能自动生效，请重新生成方案后再应用。";
      updatedById.set(batch.id, {
        ...batch,
        status: "failed",
        error: message.slice(0, 500),
      });
    }
  }

  const next = current.map(item => updatedById.get(item.id) ?? item);
  const saved = await saveQueuedBookEditBatches(novelId, next, db);
  return { appliedBatchIds, failedBatchIds, batches: saved };
}
