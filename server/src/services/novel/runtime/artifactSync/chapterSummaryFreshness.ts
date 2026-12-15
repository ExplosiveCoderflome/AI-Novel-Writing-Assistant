import { prisma } from "../../../../db/prisma";
import { MANUAL_CHAPTER_SYNC_TYPE } from "../../chapterEditor/synchronization/ManualChapterSyncStore";
import { listPendingPostRestoreFollowUps } from "../../snapshot/snapshotPostRestoreFollowUp";
import { buildChapterArtifactContentHash } from "./ChapterArtifactContentVersion";
import { CHAPTER_ARTIFACT_BOUNDARY_TYPE } from "./ChapterArtifactSyncBoundary";

export const CHAPTER_SUMMARY_SYNC_ARTIFACT_TYPES = [
  MANUAL_CHAPTER_SYNC_TYPE,
  CHAPTER_ARTIFACT_BOUNDARY_TYPE,
  "artifact_delta_apply:v1:summary_facts",
  "artifact_delta_recoverable:v1",
] as const;

const CHAPTER_SUMMARY_SYNC_ARTIFACT_TYPE_SET = new Set<string>(CHAPTER_SUMMARY_SYNC_ARTIFACT_TYPES);

export interface ChapterSummaryFreshnessCheckpoint {
  chapterId: string;
  contentHash: string;
  artifactType: string;
  status: string;
}

export function isChapterSummaryFreshForProse(params: {
  chapterContent: string | null | undefined;
  chapterHumanEditedAt?: Date | null;
  summaryUpdatedAt?: Date | null;
  checkpoints: readonly ChapterSummaryFreshnessCheckpoint[];
  hasPendingRestoreFollowUp?: boolean;
}): boolean {
  const {
    chapterContent,
    chapterHumanEditedAt,
    summaryUpdatedAt,
    checkpoints,
    hasPendingRestoreFollowUp = false,
  } = params;

  if (!chapterContent?.trim()) {
    return false;
  }
  if (hasPendingRestoreFollowUp) {
    return false;
  }

  const contentHash = buildChapterArtifactContentHash(chapterContent);
  const summaryCheckpoints = checkpoints.filter((cp) => CHAPTER_SUMMARY_SYNC_ARTIFACT_TYPE_SET.has(cp.artifactType));
  const currentCheckpoints = summaryCheckpoints.filter((cp) => cp.contentHash === contentHash);
  const olderCheckpoints = summaryCheckpoints.filter((cp) => cp.contentHash !== contentHash);
  const hasRunningCurrent = currentCheckpoints.some(
    (cp) => cp.status === "running" || cp.status === "ready" || cp.status === "pending",
  );
  const hasFailedCurrent = currentCheckpoints.some((cp) => cp.status === "failed");
  const hasSucceededCurrent = currentCheckpoints.some((cp) => cp.status === "succeeded");
  const hasOnlySupersededCurrent =
    currentCheckpoints.length > 0 && currentCheckpoints.every((cp) => cp.status === "superseded");

  if (hasRunningCurrent || hasFailedCurrent || hasOnlySupersededCurrent) {
    return false;
  }
  if (currentCheckpoints.length === 0 && olderCheckpoints.length > 0) {
    return false;
  }
  if (
    chapterHumanEditedAt
    && !currentCheckpoints.some(
      (cp) => cp.artifactType === MANUAL_CHAPTER_SYNC_TYPE && cp.status === "succeeded",
    )
    && (!summaryUpdatedAt || summaryUpdatedAt < chapterHumanEditedAt)
  ) {
    return false;
  }
  if (summaryCheckpoints.length > 0 && !hasSucceededCurrent) {
    return false;
  }

  return true;
}

export async function filterFreshChapterSummaries<
  T extends {
    chapterId: string;
    updatedAt?: Date | null;
    chapter: {
      id?: string;
      content: string | null;
      humanEditedAt?: Date | null;
    };
  },
>(novelId: string, summaries: readonly T[]): Promise<T[]> {
  if (summaries.length === 0) {
    return [];
  }
  const chapterIds = Array.from(new Set(summaries.map((item) => item.chapterId)));
  const [checkpoints, pendingFollowUps] = await Promise.all([
    typeof prisma.chapterArtifactSyncCheckpoint?.findMany === "function"
      ? prisma.chapterArtifactSyncCheckpoint.findMany({
        where: {
          novelId,
          chapterId: { in: chapterIds },
          artifactType: { in: [...CHAPTER_SUMMARY_SYNC_ARTIFACT_TYPES] },
        },
        select: { chapterId: true, contentHash: true, artifactType: true, status: true },
      })
      : Promise.resolve([]),
    listPendingPostRestoreFollowUps(novelId, chapterIds),
  ]);

  const checkpointsByChapterId = new Map<string, ChapterSummaryFreshnessCheckpoint[]>();
  for (const cp of checkpoints) {
    const list = checkpointsByChapterId.get(cp.chapterId) ?? [];
    list.push(cp);
    checkpointsByChapterId.set(cp.chapterId, list);
  }
  const pendingChapterIds = new Set(
    pendingFollowUps
      .filter((item) => item.failedTasks.some((task) => task.task === "chapter_artifact_sync"))
      .map((item) => item.chapterId),
  );

  return summaries.filter((item) =>
    isChapterSummaryFreshForProse({
      chapterContent: item.chapter.content,
      chapterHumanEditedAt: item.chapter.humanEditedAt ?? null,
      summaryUpdatedAt: item.updatedAt ?? null,
      checkpoints: checkpointsByChapterId.get(item.chapterId) ?? [],
      hasPendingRestoreFollowUp: pendingChapterIds.has(item.chapterId),
    }),
  );
}
