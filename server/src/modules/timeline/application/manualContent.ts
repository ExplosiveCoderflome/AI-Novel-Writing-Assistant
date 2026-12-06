import type { Prisma } from "@prisma/client";
import { NovelSideEffectJobService } from "../../../events/sideEffects/queue";
import { manualTimelineCheckpointKey, supersedeChapterTimeline } from "../persistence/chapterVersion";

type TimelineRefreshDb = Pick<Prisma.TransactionClient, "chapterArtifactSyncCheckpoint" | "novelSideEffectJob">;
type TimelineChapter = { id: string; novelId: string; content: string | null };

function manualTimelineKey(chapter: TimelineChapter) {
  return manualTimelineCheckpointKey({ novelId: chapter.novelId, chapterId: chapter.id, content: chapter.content ?? "" });
}

export async function readManualTimelineRefresh(db: TimelineRefreshDb, chapter: TimelineChapter) {
  const key = manualTimelineKey(chapter);
  const checkpoint = await db.chapterArtifactSyncCheckpoint.findUnique({
    where: { novelId_chapterId_contentHash_artifactType_syncMode: key },
  });
  if (!checkpoint) return null;
  if (checkpoint.status === "succeeded") return "complete" as const;
  if (checkpoint.status === "superseded" || checkpoint.status === "stale") return "needs_refresh" as const;
  if (checkpoint.status === "failed") return "failed" as const;

  const { jobKey } = JSON.parse(checkpoint.metadataJson ?? "{}") as { jobKey?: string };
  if (jobKey) {
    const job = await db.novelSideEffectJob.findUnique({ where: { idempotencyKey: jobKey }, select: { status: true } });
    if (!job || ["failed", "dead", "succeeded"].includes(job.status)) return "failed" as const;
  } else {
    // Older manual saves used the same checkpoint but did not record their job key.
    const attempt = await db.chapterArtifactSyncCheckpoint.findFirst({
      where: { ...key, syncMode: { in: ["stable", "degraded"] }, updatedAt: { gte: checkpoint.updatedAt } },
      orderBy: { updatedAt: "desc" }, select: { status: true },
    });
    if (attempt?.status === "failed") return "failed" as const;
  }
  return "pending" as const;
}

export async function ownsManualTimelineRefresh(db: TimelineRefreshDb, chapter: TimelineChapter, jobKey: string): Promise<boolean> {
  const marker = await db.chapterArtifactSyncCheckpoint.findUnique({
    where: { novelId_chapterId_contentHash_artifactType_syncMode: manualTimelineKey(chapter) },
    select: { status: true, metadataJson: true },
  });
  return marker?.status === "pending" && marker.metadataJson === JSON.stringify({ jobKey });
}

/** Called inside the same transaction that saves user text. No model calls on the save path. */
export async function queueManualChapterTimeline(
  db: Prisma.TransactionClient,
  chapter: { id: string; novelId: string; content: string | null; updatedAt: Date },
  renameOperationId?: string,
  refreshRevision?: string,
): Promise<void> {
  const input = { novelId: chapter.novelId, chapterId: chapter.id };
  const key = manualTimelineKey(chapter);
  const jobKey = `chapter.timelineFinalization:${chapter.id}:${refreshRevision ?? chapter.updatedAt.toISOString()}`;
  const metadataJson = refreshRevision ? JSON.stringify({ jobKey }) : null;
  await supersedeChapterTimeline(db, input);
  await db.chapterTimeAnchor.updateMany({
    where: input,
    data: { storyDayIndex: null, timeLabel: "待按正文同步", endedWithIdsJson: "[]", nextHookIdsJson: "[]" },
  });
  await db.chapterArtifactSyncCheckpoint.updateMany({
    where: { ...input, artifactType: "timeline_finalization" },
    data: { status: "stale" },
  });
  await db.chapterArtifactSyncCheckpoint.upsert({
    where: { novelId_chapterId_contentHash_artifactType_syncMode: key },
    create: { ...key, status: "pending", sourceType: "manual_edit", sourceStage: "chapter_save", metadataJson },
    update: { status: "pending", metadataJson, updatedAt: new Date() },
  });
  await new NovelSideEffectJobService({ db }).enqueueJob({
    novelId: chapter.novelId,
    jobType: "chapter.timelineFinalization",
    idempotencyKey: jobKey,
    payload: { ...input, contentHash: key.contentHash, ...(renameOperationId ? {renameOperationId} : {}),
      ...(refreshRevision ? { trackedRebuild: true } : {}) },
  });
}
