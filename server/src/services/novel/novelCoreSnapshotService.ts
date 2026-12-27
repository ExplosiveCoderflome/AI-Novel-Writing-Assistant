import { prisma } from "../../db/prisma";
import { AppError } from "../../middleware/errorHandler";
import { normalizeNovelOutput } from "./novelCoreShared";
import {
  buildFallbackSnapshotMeta,
  deleteSnapshotMetaIndexEntriesInTx,
  pruneSnapshotMetaIndexEntries,
  readSnapshotMetaIndex,
  upsertSnapshotMetaIndexEntry,
} from "./snapshot/novelSnapshotMetaIndex";
import {
  buildSnapshotChapterManifestFromPayload,
  deleteSnapshotChapterManifestEntriesInTx,
  ensureSnapshotChapterManifests,
  pruneSnapshotChapterManifestEntries,
  upsertSnapshotChapterManifestEntry,
} from "./snapshot/novelSnapshotChapterManifest";
import {
  executeGuardedSnapshotRestore,
  previewRestoreFromSnapshot as previewNovelSnapshotRestore,
} from "./snapshot/novelSnapshotRestoreService";
import { deriveNovelSnapshotCoverage } from "./snapshot/snapshotCoverage";
import {
  authorVisibleNovelSnapshotWhere,
  isInternalNovelSnapshotTrigger,
} from "./snapshot/internalNovelSnapshots";
import type {
  NovelChapterSnapshot,
  NovelChapterSnapshotListItem,
  NovelSnapshotRestoreOptions,
} from "@ai-novel/shared/types/novel";

const DEFAULT_NOVEL_SNAPSHOT_RETENTION_COUNT = 10;
const AUTOMATIC_SNAPSHOT_TRIGGERS = ["auto_milestone", "before_pipeline"] as const;

type AutomaticSnapshotTrigger = typeof AUTOMATIC_SNAPSHOT_TRIGGERS[number];

interface SnapshotRetentionCandidate {
  id: string;
  createdAt: Date | string;
  triggerType: string;
}

function isAutomaticSnapshotTrigger(triggerType: string): triggerType is AutomaticSnapshotTrigger {
  return (AUTOMATIC_SNAPSHOT_TRIGGERS as readonly string[]).includes(triggerType);
}

function snapshotCreatedAtMs(value: Date | string): number {
  const timestamp = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : 0;
}

interface ExtractedChapterSnapshotEntry {
  content: string;
  order: number | null;
  title: string | null;
}

/**
 * Strictly match historical chapter prose by exact chapterId only.
 * Never fall back to matching by chapter title or order so renamed/deleted/replaced chapters cannot cross-contaminate.
 */
function readChapterSnapshotEntry(
  snapshotData: string,
  chapterId: string,
): ExtractedChapterSnapshotEntry | null {
  try {
    const parsed = JSON.parse(snapshotData) as {
      chapters?: Array<{ id?: string; order?: number; title?: string | null; content?: string | null }>;
    };
    const chapter = parsed.chapters?.find((item) => item && item.id === chapterId);
    if (!chapter || typeof chapter.content !== "string") {
      return null;
    }
    const order = typeof chapter.order === "number" && Number.isInteger(chapter.order) && chapter.order > 0
      ? chapter.order
      : null;
    const title = typeof chapter.title === "string" && chapter.title.trim() ? chapter.title.trim() : null;
    return {
      content: chapter.content,
      order,
      title,
    };
  } catch {
    return null;
  }
}

export function resolveNovelSnapshotRetentionCount(
  env: { NOVEL_SNAPSHOT_RETENTION_COUNT?: string } = process.env,
): number {
  const rawValue = env.NOVEL_SNAPSHOT_RETENTION_COUNT?.trim();
  if (!rawValue) {
    return DEFAULT_NOVEL_SNAPSHOT_RETENTION_COUNT;
  }

  const parsed = Number(rawValue);
  if (!Number.isInteger(parsed) || parsed < 1) {
    return DEFAULT_NOVEL_SNAPSHOT_RETENTION_COUNT;
  }

  return parsed;
}

export function selectPrunableAutoSnapshotIds(
  snapshots: SnapshotRetentionCandidate[],
  retentionCount: number,
): string[] {
  if (!Number.isInteger(retentionCount) || retentionCount < 1) {
    retentionCount = DEFAULT_NOVEL_SNAPSHOT_RETENTION_COUNT;
  }

  return snapshots
    .filter((snapshot) => isAutomaticSnapshotTrigger(snapshot.triggerType))
    .sort((left, right) => {
      const timeDelta = snapshotCreatedAtMs(right.createdAt) - snapshotCreatedAtMs(left.createdAt);
      if (timeDelta !== 0) {
        return timeDelta;
      }
      return right.id.localeCompare(left.id);
    })
    .slice(retentionCount)
    .map((snapshot) => snapshot.id);
}

export class NovelCoreSnapshotService {
  private async pruneAutomaticSnapshots(novelId: string): Promise<void> {
    const retentionCount = resolveNovelSnapshotRetentionCount();
    const automaticSnapshots = await prisma.novelSnapshot.findMany({
      where: {
        novelId,
        triggerType: { in: [...AUTOMATIC_SNAPSHOT_TRIGGERS] },
      },
      select: {
        id: true,
        createdAt: true,
        triggerType: true,
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    const prunableIds = selectPrunableAutoSnapshotIds(automaticSnapshots, retentionCount);
    if (prunableIds.length === 0) {
      return;
    }

    if (typeof prisma.$transaction === "function") {
      await prisma.$transaction(async (tx) => {
        await tx.novelSnapshot.deleteMany({
          where: {
            novelId,
            id: { in: prunableIds },
          },
        });
        await deleteSnapshotMetaIndexEntriesInTx(tx, novelId, prunableIds);
        await deleteSnapshotChapterManifestEntriesInTx(tx, novelId, prunableIds);
      });
    } else {
      await prisma.novelSnapshot.deleteMany({
        where: {
          novelId,
          id: { in: prunableIds },
        },
      });
      await pruneSnapshotMetaIndexEntries(novelId, prunableIds);
      await pruneSnapshotChapterManifestEntries(novelId, prunableIds);
    }
  }

  async createNovelSnapshot(
    novelId: string,
    triggerType: "manual" | "auto_milestone" | "before_pipeline",
    label?: string,
  ) {
    const novel = await prisma.novel.findUnique({
      where: { id: novelId },
      include: {
        chapters: { orderBy: { order: "asc" }, select: { id: true, title: true, order: true, content: true } },
      },
    });
    if (!novel) {
      throw new Error("Novel not found.");
    }

    const snapshotPayload = {
      outline: novel.outline,
      structuredOutline: novel.structuredOutline,
      chapters: novel.chapters.map((chapter) => ({
        id: chapter.id,
        title: chapter.title,
        order: chapter.order,
        content: chapter.content,
      })),
    };
    const snapshotData = JSON.stringify(snapshotPayload);
    const coverage = deriveNovelSnapshotCoverage(snapshotPayload);

    const snapshot = await prisma.novelSnapshot.create({
      data: { novelId, label: label ?? null, snapshotData, triggerType },
    });
    await upsertSnapshotMetaIndexEntry(novelId, snapshot.id, {
      ...buildFallbackSnapshotMeta(triggerType, label),
      scopeSummary: coverage.scopeSummary,
      coverage,
    });
    await upsertSnapshotChapterManifestEntry(
      novelId,
      snapshot.id,
      buildSnapshotChapterManifestFromPayload(snapshotPayload, coverage),
    );

    if (isAutomaticSnapshotTrigger(triggerType)) {
      try {
        await this.pruneAutomaticSnapshots(novelId);
      } catch (error) {
        console.warn("[novel.snapshot] automatic snapshot retention skipped.", {
          novelId,
          snapshotId: snapshot.id,
          error,
        });
      }
    }

    return snapshot;
  }

  async listNovelSnapshots(novelId: string) {
    // Select metadata columns only; never load or JSON.parse full-book snapshotData
    // (which can be tens of MB per snapshot on 2000-chapter novels) when listing version history.
    const rows = await prisma.novelSnapshot.findMany({
      where: authorVisibleNovelSnapshotWhere(novelId),
      select: {
        id: true,
        novelId: true,
        label: true,
        triggerType: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    if (rows.length === 0) {
      return [];
    }
    const metaIndex = await readSnapshotMetaIndex(novelId, rows.map((row) => row.id));
    return rows.map((row) => ({
      id: row.id,
      novelId: row.novelId,
      label: row.label,
      triggerType: row.triggerType,
      createdAt: row.createdAt,
      meta: metaIndex[row.id] ?? buildFallbackSnapshotMeta(row.triggerType, row.label),
    }));
  }

  async listChapterSnapshots(novelId: string, chapterId: string): Promise<NovelChapterSnapshotListItem[]> {
    const [novel, chapter] = await Promise.all([
      prisma.novel.findUnique({ where: { id: novelId }, select: { id: true } }),
      prisma.chapter.findFirst({
        where: { id: chapterId, novelId },
        select: { id: true, order: true },
      }),
    ]);
    if (!novel) throw new AppError("小说不存在", 404, { uiMessage: { key: "serviceErrors:theBookCouldntBeFound" } });

    // Select metadata columns only and read lightweight per-snapshot chapter manifests
    // (lazily backfilled for legacy snapshots) so listing chapter versions never parses
    // up to 50 full-book snapshotData blobs on long novels.
    const snapshots = await prisma.novelSnapshot.findMany({
      where: authorVisibleNovelSnapshotWhere(novelId),
      select: { id: true, novelId: true, label: true, triggerType: true, createdAt: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 50,
    });
    if (snapshots.length === 0) {
      return [];
    }
    const manifests = await ensureSnapshotChapterManifests(novelId, snapshots);
    return snapshots.flatMap((snapshot) => {
      const manifest = manifests[snapshot.id];
      const entry = manifest?.chapters.find((item) => item.chapterId === chapterId);
      if (!entry || !entry.hasContent) return [];
      const order = typeof entry.order === "number" && Number.isInteger(entry.order) && entry.order > 0
        ? entry.order
        : null;
      return [{
        id: snapshot.id,
        novelId: snapshot.novelId,
        label: snapshot.label,
        triggerType: snapshot.triggerType as NovelChapterSnapshotListItem["triggerType"],
        createdAt: snapshot.createdAt.toISOString(),
        chapterId,
        chapterOrder: order ?? chapter?.order ?? 1,
        contentLength: entry.contentLength,
      }];
    });
  }

  async getChapterSnapshot(novelId: string, chapterId: string, snapshotId: string): Promise<NovelChapterSnapshot> {
    const [novel, snapshot, currentChapter] = await Promise.all([
      prisma.novel.findUnique({ where: { id: novelId }, select: { id: true } }),
      prisma.novelSnapshot.findFirst({
        where: { id: snapshotId, novelId },
        select: { id: true, novelId: true, label: true, triggerType: true, createdAt: true, snapshotData: true },
      }),
      prisma.chapter.findFirst({
        where: { id: chapterId, novelId },
        select: { id: true, order: true, title: true },
      }),
    ]);
    if (!novel) throw new AppError("小说不存在", 404, { uiMessage: { key: "serviceErrors:theBookCouldntBeFound" } });
    if (!snapshot || isInternalNovelSnapshotTrigger(snapshot.triggerType)) {
      throw new AppError("版本不存在", 404, { uiMessage: { key: "serviceErrors:versionNotFound" } });
    }
    const entry = readChapterSnapshotEntry(snapshot.snapshotData, chapterId);
    if (!entry) throw new AppError("这个版本没有当前章节正文", 404, { uiMessage: { key: "serviceErrors:thisVersionHasNoTextForTheCurrentChapter" } });
    return {
      id: snapshot.id,
      novelId: snapshot.novelId,
      label: snapshot.label,
      triggerType: snapshot.triggerType as NovelChapterSnapshot["triggerType"],
      createdAt: snapshot.createdAt.toISOString(),
      chapterId,
      chapterOrder: entry.order ?? currentChapter?.order ?? 1,
      chapterTitle: entry.title ?? currentChapter?.title ?? null,
      chapterExistsInCurrentBook: Boolean(currentChapter),
      contentLength: entry.content.length,
      content: entry.content,
    };
  }

  async previewRestoreFromSnapshot(
    novelId: string,
    snapshotId: string,
    options?: NovelSnapshotRestoreOptions,
  ) {
    return previewNovelSnapshotRestore(novelId, snapshotId, options);
  }

  async restoreFromSnapshot(
    novelId: string,
    snapshotId: string,
    options?: NovelSnapshotRestoreOptions,
  ) {
    const result = await executeGuardedSnapshotRestore({
      novelId,
      snapshotId,
      options,
      createBackupSnapshot: (targetNovelId, label) =>
        this.createNovelSnapshot(targetNovelId, "manual", label),
      loadNovelById: async (targetNovelId) => {
        const restored = await prisma.novel.findUnique({ where: { id: targetNovelId } });
        return (restored ? normalizeNovelOutput(restored) : null) as Record<string, unknown> | null;
      },
    });
    return {
      ...result.novel,
      ...result,
    };
  }
}
