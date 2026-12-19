import { createHash } from "node:crypto";
import type {
  NovelSnapshotPostRestoreFollowUpItem,
  NovelSnapshotPostRestoreTaskKind,
  NovelSnapshotRetryFollowUpsResult,
} from "@ai-novel/shared/types/novelSnapshot";
import { NOVEL_SNAPSHOT_RESTORE_FOLLOWUP_TYPE } from "../../../modules/director";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import { reverifyChapterVoiceSamples } from "../characterDialogue/voiceReverification";
import {
  MANUAL_CHAPTER_SYNC_TYPE,
  queueManualChapterSync,
  readManualChapterSyncState,
} from "../chapterEditor/synchronization/ManualChapterSyncStore";
import { buildChapterArtifactContentHash } from "../runtime/artifactSync/ChapterArtifactContentVersion";
import { CHAPTER_ARTIFACT_BOUNDARY_TYPE } from "../runtime/artifactSync/ChapterArtifactSyncBoundary";

const PENDING_FOLLOWUP_ARTIFACT_TYPE = NOVEL_SNAPSHOT_RESTORE_FOLLOWUP_TYPE;

interface StoredPendingFollowUpRecord {
  chapterId: string;
  chapterOrder: number;
  chapterTitle: string;
  contentHash: string;
  lifecycle?: "pending" | "consumed";
  failedTasks: Array<{
    task: NovelSnapshotPostRestoreTaskKind;
    error: string;
    failedAt: string;
  }>;
}

function pendingFollowUpRowId(novelId: string, chapterId: string): string {
  return `${novelId}:${PENDING_FOLLOWUP_ARTIFACT_TYPE}:${chapterId}`;
}

function formatErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message.trim();
  }
  return String(error ?? "未知错误");
}

function parsePendingRecord(raw: string | null | undefined): StoredPendingFollowUpRecord | null {
  if (!raw?.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredPendingFollowUpRecord>;
    if (!parsed || typeof parsed !== "object" || typeof parsed.chapterId !== "string") {
      return null;
    }
    if (parsed.lifecycle === "consumed") {
      return null;
    }
    return {
      chapterId: parsed.chapterId,
      chapterOrder: typeof parsed.chapterOrder === "number" ? parsed.chapterOrder : 1,
      chapterTitle: typeof parsed.chapterTitle === "string" ? parsed.chapterTitle : "",
      contentHash: typeof parsed.contentHash === "string" ? parsed.contentHash : "",
      failedTasks: Array.isArray(parsed.failedTasks) ? parsed.failedTasks : [],
    };
  } catch {
    return null;
  }
}

async function clearPendingFollowUpRecord(novelId: string, chapterId: string): Promise<void> {
  if (typeof prisma.directorNextArtifact?.deleteMany !== "function") {
    return;
  }
  try {
    await prisma.directorNextArtifact.deleteMany({
      where: {
        id: pendingFollowUpRowId(novelId, chapterId),
      },
    });
  } catch {
    // Best-effort cleanup once follow-ups succeed
  }
}

export async function readPendingPostRestoreFollowUp(
  novelId: string,
  chapterId: string,
): Promise<StoredPendingFollowUpRecord | null> {
  if (typeof prisma.directorNextArtifact?.findUnique !== "function") {
    return null;
  }
  try {
    const row = await prisma.directorNextArtifact.findUnique({
      where: { id: pendingFollowUpRowId(novelId, chapterId) },
      select: { contentRef: true },
    });
    return parsePendingRecord(row?.contentRef);
  } catch {
    return null;
  }
}

export async function listPendingPostRestoreFollowUps(
  novelId: string,
  chapterIds?: readonly string[],
): Promise<StoredPendingFollowUpRecord[]> {
  if (typeof prisma.directorNextArtifact?.findMany !== "function") {
    return [];
  }
  try {
    const rows = await prisma.directorNextArtifact.findMany({
      where: {
        novelId,
        type: PENDING_FOLLOWUP_ARTIFACT_TYPE,
        ...(chapterIds && chapterIds.length > 0 ? { scope: { in: [...chapterIds] } } : {}),
      },
      select: { contentRef: true },
    });
    return rows
      .map((row) => parsePendingRecord(row.contentRef))
      .filter((item): item is StoredPendingFollowUpRecord => Boolean(item));
  } catch {
    return [];
  }
}

async function supersedeStaleCheckpointsOnEmptyRestore(novelId: string, chapterId: string): Promise<void> {
  if (typeof prisma.chapterArtifactSyncCheckpoint?.updateMany !== "function") {
    return;
  }
  await prisma.chapterArtifactSyncCheckpoint.updateMany({
    where: {
      novelId,
      chapterId,
      artifactType: { in: [MANUAL_CHAPTER_SYNC_TYPE, CHAPTER_ARTIFACT_BOUNDARY_TYPE] },
      status: { in: ["pending", "ready", "running", "succeeded"] },
    },
    data: { status: "superseded" },
  });
}

/**
 * Runs post-restore voice sample reverification and chapter artifact sync queueing for a single
 * restored chapter. Never swallows failures silently: surfaces every failed step in the returned
 * list and persists a durable pending record so authors or services can safely retry after restart.
 */
export async function runChapterPostRestoreFollowUps(params: {
  novelId: string;
  chapterId: string;
  chapterOrder: number;
  chapterTitle: string;
  restoredContent: string;
  onlyTasks?: readonly NovelSnapshotPostRestoreTaskKind[];
}): Promise<NovelSnapshotPostRestoreFollowUpItem[]> {
  const { novelId, chapterId, chapterOrder, chapterTitle, restoredContent, onlyTasks } = params;
  const taskFilter = onlyTasks && onlyTasks.length > 0 ? new Set(onlyTasks) : null;
  const contentHash = buildChapterArtifactContentHash(restoredContent);
  const results: NovelSnapshotPostRestoreFollowUpItem[] = [];
  const failedTasks: StoredPendingFollowUpRecord["failedTasks"] = [];

  if (!taskFilter || taskFilter.has("voice_reverification")) {
    try {
      await reverifyChapterVoiceSamples({
        novelId,
        chapterId,
        chapterContent: restoredContent,
      });
      results.push({
        chapterId,
        chapterOrder,
        chapterTitle,
        task: "voice_reverification",
        status: "succeeded",
        contentHash,
        retryable: false,
      });
    } catch (error) {
      const message = formatErrorMessage(error);
      console.warn("[novel.snapshot.restore] voice sample reverification failed.", {
        novelId,
        chapterId,
        error,
      });
      results.push({
        chapterId,
        chapterOrder,
        chapterTitle,
        task: "voice_reverification",
        status: "failed",
        contentHash,
        retryable: true,
        error: message,
      });
      failedTasks.push({
        task: "voice_reverification",
        error: message,
        failedAt: new Date().toISOString(),
      });
    }
  }

  if (!taskFilter || taskFilter.has("chapter_artifact_sync")) {
    try {
      const refreshedChapter = await prisma.chapter.findUnique({
        where: { id: chapterId },
        select: { id: true, novelId: true, order: true, title: true, content: true, updatedAt: true },
      });
      if (!refreshedChapter) {
        results.push({
          chapterId,
          chapterOrder,
          chapterTitle,
          task: "chapter_artifact_sync",
          status: "skipped",
          contentHash,
          retryable: false,
        });
      } else if (refreshedChapter.content?.trim()) {
        const liveHash = buildChapterArtifactContentHash(refreshedChapter.content);
        if (liveHash !== contentHash) {
          results.push({
            chapterId,
            chapterOrder: refreshedChapter.order,
            chapterTitle: refreshedChapter.title,
            task: "chapter_artifact_sync",
            status: "skipped",
            contentHash: liveHash,
            retryable: false,
          });
        } else {
          const existingState = await readManualChapterSyncState(
            novelId,
            chapterId,
            refreshedChapter.content,
            prisma,
          ).catch(() => null);
          if (existingState === "complete" || existingState === "pending") {
            results.push({
              chapterId,
              chapterOrder: refreshedChapter.order,
              chapterTitle: refreshedChapter.title,
              task: "chapter_artifact_sync",
              status: "skipped",
              contentHash: liveHash,
              retryable: false,
            });
          } else {
            await queueManualChapterSync(prisma, refreshedChapter);
            results.push({
              chapterId,
              chapterOrder: refreshedChapter.order,
              chapterTitle: refreshedChapter.title,
              task: "chapter_artifact_sync",
              status: "queued",
              contentHash: liveHash,
              retryable: false,
            });
          }
        }
      } else {
        await supersedeStaleCheckpointsOnEmptyRestore(novelId, chapterId);
        results.push({
          chapterId,
          chapterOrder: refreshedChapter.order,
          chapterTitle: refreshedChapter.title,
          task: "chapter_artifact_sync",
          status: "skipped",
          contentHash,
          retryable: false,
        });
      }
    } catch (error) {
      const message = formatErrorMessage(error);
      console.warn("[novel.snapshot.restore] failed to enqueue post-restore chapter artifact sync.", {
        novelId,
        chapterId,
        error,
      });
      results.push({
        chapterId,
        chapterOrder,
        chapterTitle,
        task: "chapter_artifact_sync",
        status: "failed",
        contentHash,
        retryable: true,
        error: message,
      });
      failedTasks.push({
        task: "chapter_artifact_sync",
        error: message,
        failedAt: new Date().toISOString(),
      });
    }
  }

  // Re-verify live chapter prose version and stored pending record atomically before persisting
  // or clearing so an in-flight retry for an older prose version can never overwrite or delete
  // a newer prose version's pending follow-up record.
  const rowId = pendingFollowUpRowId(novelId, chapterId);
  const finalizeRecord = async (
    db: Pick<typeof prisma, "chapter" | "directorNextArtifact">,
  ): Promise<void> => {
    const [liveChapter, existingRow] = await Promise.all([
      typeof db.chapter?.findUnique === "function"
        ? db.chapter.findUnique({ where: { id: chapterId }, select: { content: true } }).catch(() => null)
        : Promise.resolve(null),
      typeof db.directorNextArtifact?.findUnique === "function"
        ? db.directorNextArtifact.findUnique({ where: { id: rowId }, select: { contentRef: true, contentHash: true } }).catch(() => null)
        : Promise.resolve(null),
    ]);
    const liveHash = liveChapter?.content?.trim()
      ? buildChapterArtifactContentHash(liveChapter.content)
      : null;
    const existingPending = parsePendingRecord(existingRow?.contentRef);

    // Live chapter content is the single source of truth for which prose version is current.
    // - If liveHash !== contentHash, a newer save/restore has taken effect -> leave its record untouched.
    // - If liveHash === contentHash, WE are the current version, so any existingPending with a different
    //   contentHash is obsolete from an earlier restore and MUST be overwritten or cleared cleanly.
    if (liveHash !== null && liveHash !== contentHash) {
      return;
    }

    let mergedFailedTasks: StoredPendingFollowUpRecord["failedTasks"] = [...failedTasks];
    if (taskFilter && existingPending && existingPending.contentHash === contentHash && existingPending.failedTasks.length > 0) {
      const preservedTasks = existingPending.failedTasks.filter((item) => !taskFilter.has(item.task));
      const seen = new Set(failedTasks.map((item) => item.task));
      mergedFailedTasks = [
        ...preservedTasks.filter((item) => !seen.has(item.task)),
        ...failedTasks,
      ];
    }

    if (mergedFailedTasks.length > 0) {
      if (typeof db.directorNextArtifact?.upsert !== "function") {
        return;
      }
      const nextRecord: StoredPendingFollowUpRecord = {
        chapterId,
        chapterOrder,
        chapterTitle,
        contentHash,
        failedTasks: mergedFailedTasks,
        lifecycle: "pending",
      };
      const contentRef = JSON.stringify(nextRecord);
      const nextRowHash = createHash("sha256").update(contentRef).digest("hex").slice(0, 24);
      await db.directorNextArtifact.upsert({
        where: { id: rowId },
        create: {
          id: rowId,
          novelId,
          type: PENDING_FOLLOWUP_ARTIFACT_TYPE,
          scope: chapterId,
          version: 1,
          status: "confirmed",
          protectedUserContent: false,
          contentRef,
          contentHash: nextRowHash,
        },
        update: {
          status: "confirmed",
          contentRef,
          contentHash: nextRowHash,
        },
      });
    } else if (existingRow && typeof db.directorNextArtifact?.deleteMany === "function") {
      await db.directorNextArtifact.deleteMany({
        where: {
          id: rowId,
          ...(existingRow.contentHash ? { contentHash: existingRow.contentHash } : {}),
        },
      });
    }
  };

  try {
    if (typeof prisma.$transaction === "function") {
      await prisma.$transaction((tx) => finalizeRecord(tx as unknown as Pick<typeof prisma, "chapter" | "directorNextArtifact">));
    } else {
      await finalizeRecord(prisma);
    }
  } catch (persistError) {
    console.warn("[novel.snapshot.restore] failed to finalize pending follow-up record.", {
      novelId,
      chapterId,
      error: persistError,
    });
  }

  return results;
}

export async function listPendingPostRestoreFollowUpItems(
  novelId: string,
  chapterIds?: readonly string[],
): Promise<NovelSnapshotPostRestoreFollowUpItem[]> {
  const novel = await prisma.novel.findUnique({
    where: { id: novelId },
    select: { id: true },
  });
  if (!novel) {
    throw new AppError("小说不存在。", 404, { uiMessage: { key: "serviceErrors:bookNotFound" } });
  }
  const records = await listPendingPostRestoreFollowUps(novelId, chapterIds);
  if (records.length === 0) {
    return [];
  }
  const liveChapters = await prisma.chapter.findMany({
    where: { novelId, id: { in: records.map((record) => record.chapterId) } },
    select: { id: true, order: true, title: true },
  });
  const liveById = new Map(liveChapters.map((chapter) => [chapter.id, chapter]));
  const items: NovelSnapshotPostRestoreFollowUpItem[] = [];
  for (const record of records) {
    const live = liveById.get(record.chapterId);
    if (!live) {
      await clearPendingFollowUpRecord(novelId, record.chapterId);
      continue;
    }
    for (const failed of record.failedTasks) {
      items.push({
        chapterId: record.chapterId,
        chapterOrder: live.order,
        chapterTitle: live.title || record.chapterTitle,
        task: failed.task,
        status: "failed",
        contentHash: record.contentHash,
        retryable: true,
        error: failed.error,
      });
    }
  }
  return items.sort(
    (left, right) => left.chapterOrder - right.chapterOrder || left.task.localeCompare(right.task),
  );
}

/**
 * Safely retries only the missing/failed post-restore follow-up tasks for the current live chapter
 * content version without touching chapter prose or duplicating already-queued sync jobs.
 */
export async function retryPostRestoreFollowUps(
  novelId: string,
  chapterIds?: readonly string[],
): Promise<NovelSnapshotRetryFollowUpsResult> {
  const novel = await prisma.novel.findUnique({
    where: { id: novelId },
    select: { id: true },
  });
  if (!novel) {
    throw new AppError("小说不存在。", 404, { uiMessage: { key: "serviceErrors:bookNotFound" } });
  }

  const pendingRecords = await listPendingPostRestoreFollowUps(novelId, chapterIds);
  const targetChapterIds = new Set<string>(pendingRecords.map((item) => item.chapterId));
  for (const id of chapterIds ?? []) {
    if (id.trim()) targetChapterIds.add(id.trim());
  }

  const results: NovelSnapshotPostRestoreFollowUpItem[] = [];
  const pendingByChapterId = new Map(pendingRecords.map((item) => [item.chapterId, item]));

  for (const chapterId of targetChapterIds) {
    const chapter = await prisma.chapter.findFirst({
      where: { id: chapterId, novelId },
      select: { id: true, order: true, title: true, content: true },
    });
    if (!chapter) {
      await clearPendingFollowUpRecord(novelId, chapterId);
      continue;
    }
    const pending = pendingByChapterId.get(chapterId);
    const liveHash = buildChapterArtifactContentHash(chapter.content ?? "");
    const onlyTasks = pending && pending.contentHash === liveHash && pending.failedTasks.length > 0
      ? pending.failedTasks.map((entry) => entry.task)
      : undefined;
    const chapterResults = await runChapterPostRestoreFollowUps({
      novelId,
      chapterId: chapter.id,
      chapterOrder: chapter.order,
      chapterTitle: chapter.title,
      restoredContent: chapter.content ?? "",
      onlyTasks,
    });
    results.push(...chapterResults);
  }

  const remaining = await listPendingPostRestoreFollowUps(novelId);
  return {
    novelId,
    results,
    remainingPendingCount: remaining.length,
  };
}
