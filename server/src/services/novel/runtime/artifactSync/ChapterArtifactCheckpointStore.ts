import { prisma } from "../../../../db/prisma";

export type ChapterArtifactCheckpointClaim = "claimed" | "already_done" | "running" | "exhausted";

export interface ChapterArtifactCheckpointIdentity {
  novelId: string;
  chapterId: string;
  contentHash: string;
  artifactType: string;
  syncMode: string;
}

export interface ChapterArtifactCheckpointRecord {
  status: string;
  metadataJson: string | null;
  updatedAt: Date;
}

const RUNNING_STALE_MS = 15 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 2;

export class ChapterArtifactCheckpointStore {
  async read(identity: ChapterArtifactCheckpointIdentity): Promise<ChapterArtifactCheckpointRecord | null> {
    return prisma.chapterArtifactSyncCheckpoint.findUnique({
      where: this.uniqueWhere(identity),
      select: { status: true, metadataJson: true, updatedAt: true },
    });
  }

  async claim(
    identity: ChapterArtifactCheckpointIdentity,
    metadata: Record<string, unknown> = {},
    resumeFailed = false,
  ): Promise<ChapterArtifactCheckpointClaim> {
    let existing = await this.read(identity);
    if (!existing) {
      try {
        await prisma.chapterArtifactSyncCheckpoint.create({
          data: {
            ...identity,
            status: "running",
            sourceType: "chapter_background_sync",
            sourceStage: "chapter_execution",
            metadataJson: JSON.stringify(metadata),
          },
        });
        return "claimed";
      } catch (createError) {
        existing = await this.read(identity).catch(() => null);
        if (!existing) {
          throw createError;
        }
      }
    }
    if (existing.status === "succeeded") {
      return "already_done";
    }
    let retryMetadata = metadata;
    if (existing.status === "failed") {
      let attempts: number;
      try {
        const failure = JSON.parse(existing.metadataJson ?? "{}");
        attempts = Number(failure.attemptCount ?? 0);
      } catch {
        attempts = MAX_FAILED_ATTEMPTS;
      }
      if (!Number.isSafeInteger(attempts) || attempts < 0) attempts = MAX_FAILED_ATTEMPTS;
      if (attempts >= MAX_FAILED_ATTEMPTS && !resumeFailed) return "exhausted";
      // Count failures only in fail(). A saved-draft resume allows one new attempt,
      // without clearing the limit for unrelated background tasks.
      retryMetadata = { ...metadata, attemptCount: attempts };
    }
    const staleBefore = new Date(Date.now() - RUNNING_STALE_MS);
    if (existing.status === "running" && existing.updatedAt > staleBefore) {
      return "running";
    }
    const claimed = await prisma.chapterArtifactSyncCheckpoint.updateMany({
      where: {
        ...identity,
        status: existing.status,
        updatedAt: existing.updatedAt,
        metadataJson: existing.metadataJson,
      },
      data: {
        status: "running",
        sourceType: "chapter_background_sync",
        sourceStage: "chapter_execution",
        metadataJson: JSON.stringify(retryMetadata),
        updatedAt: new Date(),
      },
    });
    return claimed.count > 0 ? "claimed" : "running";
  }

  async succeed(
    identity: ChapterArtifactCheckpointIdentity,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    await prisma.chapterArtifactSyncCheckpoint.upsert({
      where: this.uniqueWhere(identity),
      create: {
        ...identity,
        status: "succeeded",
        sourceType: "chapter_background_sync",
        sourceStage: "chapter_execution",
        metadataJson: JSON.stringify(metadata),
      },
      update: {
        status: "succeeded",
        sourceType: "chapter_background_sync",
        sourceStage: "chapter_execution",
        metadataJson: JSON.stringify(metadata),
        updatedAt: new Date(),
      },
    });
  }

  async fail(
    identity: ChapterArtifactCheckpointIdentity,
    error: unknown,
  ): Promise<void> {
    await prisma.chapterArtifactSyncCheckpoint.updateMany({
      where: { ...identity, status: "running" },
      data: {
        status: "failed",
        metadataJson: JSON.stringify({
          attemptCount: await this.readAttemptCount(identity),
          reason: error instanceof Error ? error.message : String(error),
        }),
        updatedAt: new Date(),
      },
    });
  }

  private async readAttemptCount(identity: ChapterArtifactCheckpointIdentity): Promise<number> {
    const row = await this.read(identity).catch(() => null);
    if (!row?.metadataJson) return 1;
    try {
      const metadata = JSON.parse(row.metadataJson) as Record<string, unknown>;
      return Number(metadata.attemptCount ?? 0) + 1;
    } catch {
      return 1;
    }
  }

  private uniqueWhere(identity: ChapterArtifactCheckpointIdentity) {
    return {
      novelId_chapterId_contentHash_artifactType_syncMode: identity,
    };
  }
}
