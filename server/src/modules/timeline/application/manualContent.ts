import type { Prisma } from "@prisma/client";
import { NovelSideEffectJobService } from "../../../events/sideEffects/queue";
import { manualTimelineCheckpointKey, supersedeChapterTimeline } from "../persistence/chapterVersion";

type TimelineRefreshDb = Pick<Prisma.TransactionClient, "chapterArtifactSyncCheckpoint" | "novelSideEffectJob">;
type TimelineChapter = { id: string; novelId: string; content: string | null };

function manualTimelineKey(chapter: TimelineChapter) {
  return manualTimelineCheckpointKey({ novelId: chapter.novelId, chapterId: chapter.id, content: chapter.content ?? "" });
}

function timelineJobKeyPrefix(chapterId: string): string {
  return `chapter.timelineFinalization:${chapterId}:`;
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

  const metadata = JSON.parse(checkpoint.metadataJson ?? "null") as { jobKey?: string } | null;
  const jobSelect = { status: true, leaseExpiresAt: true } as const;
  const job = metadata?.jobKey
    ? await db.novelSideEffectJob.findUnique({ where: { idempotencyKey: metadata.jobKey }, select: jobSelect })
    : await db.novelSideEffectJob.findFirst({
      // A structure edit can update Chapter.updatedAt without changing the text or its queued job.
      where: {
        novelId: key.novelId, jobType: "chapter.timelineFinalization",
        idempotencyKey: { startsWith: timelineJobKeyPrefix(key.chapterId) },
        payloadJson: { contains: `"contentHash":"${key.contentHash}"` },
      },
      orderBy: [{ createdAt: "desc" }, { idempotencyKey: "desc" }], select: jobSelect,
    });
  const runningAndAlive = job?.status === "running"
    && (!job.leaseExpiresAt || job.leaseExpiresAt.getTime() > Date.now());
  return job?.status === "pending" || runningAndAlive ? "pending" as const : "failed" as const;
}

export async function readOwnedManualTimelineRefresh(db: TimelineRefreshDb, chapter: TimelineChapter, jobKey: string) {
  const marker = await db.chapterArtifactSyncCheckpoint.findUnique({
    where: { novelId_chapterId_contentHash_artifactType_syncMode: manualTimelineKey(chapter) },
    select: { status: true, metadataJson: true },
  });
  if (marker?.status !== "pending") return null;
  if (marker.metadataJson !== null && marker.metadataJson !== JSON.stringify({ jobKey })) return null;
  return marker;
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
  const jobKey = `${timelineJobKeyPrefix(chapter.id)}${refreshRevision ?? chapter.updatedAt.toISOString()}`;
  const metadataJson = JSON.stringify({ jobKey });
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
    payload: { ...input, contentHash: key.contentHash, ...(renameOperationId ? {renameOperationId} : {}) },
  });
}
