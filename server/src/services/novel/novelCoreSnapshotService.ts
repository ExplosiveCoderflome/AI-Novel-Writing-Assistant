import { prisma } from "../../db/prisma";
import { normalizeNovelOutput } from "./novelCoreShared";
import {
  buildFallbackSnapshotMeta,
  deleteSnapshotMetaIndexEntriesInTx,
  pruneSnapshotMetaIndexEntries,
  readSnapshotMetaIndex,
  upsertSnapshotMetaIndexEntry,
} from "./snapshot/novelSnapshotMetaIndex";
import {
  executeGuardedSnapshotRestore,
  previewRestoreFromSnapshot as previewNovelSnapshotRestore,
} from "./snapshot/novelSnapshotRestoreService";
import { deriveNovelSnapshotCoverage } from "./snapshot/snapshotCoverage";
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

function readChapterSnapshotContent(snapshotData: string, chapterId: string): string | null {
  try {
    const parsed = JSON.parse(snapshotData) as {
      chapters?: Array<{ id?: string; content?: string | null }>;
    };
    const chapter = parsed.chapters?.find((item) => item.id === chapterId);
    return chapter && typeof chapter.content === "string" ? chapter.content : null;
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
      });
    } else {
      await prisma.novelSnapshot.deleteMany({
        where: {
          novelId,
          id: { in: prunableIds },
        },
      });
      await pruneSnapshotMetaIndexEntries(novelId, prunableIds);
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
      where: { novelId },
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
    const chapter = await prisma.chapter.findFirst({
      where: { id: chapterId, novelId },
      select: { id: true, order: true },
    });
    if (!chapter) throw new Error("章节不存在");

    const snapshots = await prisma.novelSnapshot.findMany({
      where: { novelId },
      select: { id: true, novelId: true, label: true, triggerType: true, createdAt: true, snapshotData: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 50,
    });
    return snapshots.flatMap((snapshot) => {
      const content = readChapterSnapshotContent(snapshot.snapshotData, chapter.id);
      if (content === null) return [];
      return [{
        id: snapshot.id,
        novelId: snapshot.novelId,
        label: snapshot.label,
        triggerType: snapshot.triggerType as NovelChapterSnapshotListItem["triggerType"],
        createdAt: snapshot.createdAt.toISOString(),
        chapterId: chapter.id,
        chapterOrder: chapter.order,
        contentLength: content.length,
      }];
    });
  }

  async getChapterSnapshot(novelId: string, chapterId: string, snapshotId: string): Promise<NovelChapterSnapshot> {
    const chapter = await prisma.chapter.findFirst({
      where: { id: chapterId, novelId },
      select: { id: true, order: true },
    });
    if (!chapter) throw new Error("章节不存在");
    const snapshot = await prisma.novelSnapshot.findFirst({
      where: { id: snapshotId, novelId },
      select: { id: true, novelId: true, label: true, triggerType: true, createdAt: true, snapshotData: true },
    });
    if (!snapshot) throw new Error("版本不存在");
    const content = readChapterSnapshotContent(snapshot.snapshotData, chapter.id);
    if (content === null) throw new Error("这个版本没有当前章节正文");
    return {
      id: snapshot.id,
      novelId: snapshot.novelId,
      label: snapshot.label,
      triggerType: snapshot.triggerType as NovelChapterSnapshot["triggerType"],
      createdAt: snapshot.createdAt.toISOString(),
      chapterId: chapter.id,
      chapterOrder: chapter.order,
      contentLength: content.length,
      content,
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
