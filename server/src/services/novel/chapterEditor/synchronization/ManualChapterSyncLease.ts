import { randomUUID } from "node:crypto";
import { prisma } from "../../../../db/prisma";

export const MANUAL_SYNC_LEASE_STALE_MS = 2 * 60_000;

/** Serialize revisions of one chapter across workers; a later revision must apply last. */
export async function claimManualChapterSyncLease(novelId: string, chapterId: string) {
  const identity = { novelId, chapterId, contentHash: "chapter", artifactType: "manual_chapter_sync_lease:v1", syncMode: "manual" };
  const metadataJson = JSON.stringify({ owner: randomUUID() });
  const now = new Date();
  const staleBefore = new Date(now.getTime() - MANUAL_SYNC_LEASE_STALE_MS);
  const reclaimed = await prisma.chapterArtifactSyncCheckpoint.updateMany({
    where: {
      ...identity,
      OR: [{ status: "idle" }, { updatedAt: { lt: staleBefore } }],
    },
    data: { status: "running", metadataJson, updatedAt: now },
  });
  if (!reclaimed.count) {
    const existing = await prisma.chapterArtifactSyncCheckpoint.findUnique({
      where: { novelId_chapterId_contentHash_artifactType_syncMode: identity },
      select: { status: true },
    });
    if (existing) return null;
    try {
      await prisma.chapterArtifactSyncCheckpoint.create({ data: { ...identity, status: "running", metadataJson } });
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "P2002") return null;
      throw error;
    }
  }
  const heartbeat = setInterval(() => {
    void prisma.chapterArtifactSyncCheckpoint.updateMany({ where: { ...identity, metadataJson, status: "running" },
      data: { updatedAt: new Date() } }).catch(() => {});
  }, 30_000);
  heartbeat.unref();
  return async () => {
    clearInterval(heartbeat);
    await prisma.chapterArtifactSyncCheckpoint.updateMany({ where: { ...identity, metadataJson }, data: { status: "idle" } });
  };
}
