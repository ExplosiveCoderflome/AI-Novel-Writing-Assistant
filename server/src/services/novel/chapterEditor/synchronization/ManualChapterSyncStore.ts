import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "../../../../db/prisma";
import { withSqliteRetry } from "../../../../db/sqliteRetry";
import { NovelSideEffectJobService } from "../../../../events/sideEffects/queue";
import { buildChapterArtifactContentHash } from "../../runtime/artifactSync/ChapterArtifactContentVersion";
import { CHAPTER_ARTIFACT_BOUNDARY_TYPE } from "../../runtime/artifactSync/ChapterArtifactSyncBoundary";
import { MANUAL_CHAPTER_SYNC_TYPE, manualSyncJobKey, type ManualChapterSyncPayload } from "./contracts";

export { MANUAL_CHAPTER_SYNC_TYPE, type ManualChapterSyncPayload };

/** The body and the obligation to refresh its derived assets commit together. */
export async function queueManualChapterSync(tx: Prisma.TransactionClient, chapter: {
  id: string; novelId: string; content: string | null;
}, renameOperationId?: string): Promise<ManualChapterSyncPayload> {
  const payload = { novelId: chapter.novelId, chapterId: chapter.id,
    contentHash: buildChapterArtifactContentHash(chapter.content ?? ""), revision: randomUUID(), ...(renameOperationId ? {renameOperationId} : {}) };
  const identity = { novelId: payload.novelId, chapterId: payload.chapterId,
    contentHash: payload.contentHash, artifactType: MANUAL_CHAPTER_SYNC_TYPE, syncMode: "manual" };
  await tx.chapterArtifactSyncCheckpoint.upsert({
    where: { novelId_chapterId_contentHash_artifactType_syncMode: identity },
    create: { ...identity, status: "pending", sourceType: "manual_chapter_save", metadataJson: JSON.stringify(payload) },
    update: { status: "pending", metadataJson: JSON.stringify(payload), updatedAt: new Date() },
  });
  // Returning to an earlier text still requires reapplying its assets. Preserve historical rows.
  await tx.chapterArtifactSyncCheckpoint.updateMany({
    where: { novelId: payload.novelId, chapterId: payload.chapterId, contentHash: payload.contentHash,
      artifactType: CHAPTER_ARTIFACT_BOUNDARY_TYPE, status: "succeeded" },
    data: { status: "superseded" },
  });
  await new NovelSideEffectJobService({ db: tx }).enqueueJob({
    novelId: payload.novelId, jobType: "chapter.manualSync", payload,
    idempotencyKey: manualSyncJobKey(payload.chapterId, payload.revision),
  });
  return payload;
}

export function readManualChapterSync(novelId: string, chapterId: string, content: string,
  db: Pick<Prisma.TransactionClient, "chapterArtifactSyncCheckpoint"> = prisma) {
  return db.chapterArtifactSyncCheckpoint.findUnique({ where: {
    novelId_chapterId_contentHash_artifactType_syncMode: { novelId, chapterId,
      contentHash: buildChapterArtifactContentHash(content), artifactType: MANUAL_CHAPTER_SYNC_TYPE, syncMode: "manual" },
  } });
}

export async function readManualChapterSyncState(novelId: string, chapterId: string, content: string,
  db: Pick<Prisma.TransactionClient, "chapterArtifactSyncCheckpoint" | "novelSideEffectJob"> = prisma) {
  const marker = await readManualChapterSync(novelId, chapterId, content, db);
  if (!marker) return null;
  if (marker.status === "succeeded") return "complete" as const;
  if (marker.status === "superseded") return "needs_refresh" as const;
  if (marker.status === "failed") return "failed" as const;
  const payload = JSON.parse(marker.metadataJson ?? "null") as Partial<ManualChapterSyncPayload> | null;
  if (!payload?.revision) return "failed" as const;
  const job = await db.novelSideEffectJob.findUnique({
    where: { idempotencyKey: manualSyncJobKey(chapterId, payload.revision, payload.resumedReviewId) },
    select: { status: true, leaseExpiresAt: true },
  });
  const runningAndAlive = job?.status === "running"
    && (!job.leaseExpiresAt || job.leaseExpiresAt.getTime() > Date.now());
  return job?.status === "pending" || runningAndAlive ? "pending" as const : "failed" as const;
}

/**
 * Re-queues a manual chapter sync that paused specifically for the given character
 * candidate review on the current chapter text. Never alters prose or director runs.
 */
export async function resumeManualChapterSyncAfterCharacterReview(
  input: { novelId: string; chapterId: string; contentHash: string; reviewId: string },
  db: typeof prisma = prisma,
): Promise<{ payload: ManualChapterSyncPayload; hasCachedExtraction: boolean } | null> {
  return withSqliteRetry(() => db.$transaction(async tx => {
    const chapter = await tx.chapter.findFirst({
      where: { id: input.chapterId, novelId: input.novelId },
      select: { id: true, novelId: true, content: true },
    });
    if (!chapter?.content?.trim()) return null;
    if (buildChapterArtifactContentHash(chapter.content) !== input.contentHash) return null;
    const marker = await readManualChapterSync(input.novelId, input.chapterId, chapter.content, tx);
    if (!marker || marker.status !== "failed") return null;
    let parsed: (Partial<ManualChapterSyncPayload> & { result?: { characterReviewId?: string } }) | null = null;
    try {
      parsed = JSON.parse(marker.metadataJson ?? "null") as (Partial<ManualChapterSyncPayload> & { result?: { characterReviewId?: string } }) | null;
    } catch {
      return null;
    }
    if (parsed?.result?.characterReviewId !== input.reviewId || !parsed.revision) return null;
    const payload: ManualChapterSyncPayload = {
      novelId: chapter.novelId,
      chapterId: chapter.id,
      contentHash: input.contentHash,
      revision: parsed.revision,
      resumedReviewId: input.reviewId,
      ...(parsed.renameOperationId ? { renameOperationId: parsed.renameOperationId } : {}),
    };
    const extraction = await tx.chapterArtifactSyncCheckpoint.findFirst({
      where: {
        novelId: input.novelId,
        chapterId: input.chapterId,
        contentHash: input.contentHash,
        artifactType: "artifact_delta_extraction:v1",
        syncMode: `manual:${payload.revision}`,
        status: "succeeded",
      },
      select: { id: true },
    });
    const reset = await tx.chapterArtifactSyncCheckpoint.updateMany({
      where: { id: marker.id, status: "failed", metadataJson: marker.metadataJson },
      data: { status: "pending", metadataJson: JSON.stringify(payload), updatedAt: new Date() },
    });
    if (!reset.count) return null;
    await new NovelSideEffectJobService({ db: tx }).enqueueJob({
      novelId: payload.novelId,
      jobType: "chapter.manualSync",
      payload,
      idempotencyKey: manualSyncJobKey(payload.chapterId, payload.revision, input.reviewId),
    });
    return { payload, hasCachedExtraction: Boolean(extraction) };
  }), { label: "manual_chapter_sync.resume_after_character_review" });
}
