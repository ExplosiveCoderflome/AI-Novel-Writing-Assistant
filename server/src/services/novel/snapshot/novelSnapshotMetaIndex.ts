import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import type { NovelSnapshotMeta, NovelSnapshotSource } from "@ai-novel/shared/types/novelSnapshot";
import {
  NOVEL_SNAPSHOT_META_INDEX_TYPE,
  NOVEL_SNAPSHOT_META_TYPE,
} from "../../../modules/director/domain/auxiliaryArtifacts";
import { prisma } from "../../../db/prisma";

const SNAPSHOT_META_ENTRY_TYPE = NOVEL_SNAPSHOT_META_TYPE;
const LEGACY_SNAPSHOT_META_INDEX_TYPE = NOVEL_SNAPSHOT_META_INDEX_TYPE;

function entryRowId(novelId: string, snapshotId: string): string {
  return `${novelId}:${SNAPSHOT_META_ENTRY_TYPE}:${snapshotId}`;
}

function legacyIndexRowId(novelId: string): string {
  return `${novelId}:${LEGACY_SNAPSHOT_META_INDEX_TYPE}:1`;
}

function inferSourceFromColumns(triggerType: string, label?: string | null): NovelSnapshotSource {
  if (label?.startsWith("before-restore-")) return "before_restore";
  if (triggerType === "auto_milestone") return "auto_milestone";
  if (triggerType === "before_pipeline") return "before_pipeline";
  return "manual";
}

export function buildFallbackSnapshotMeta(triggerType: string, label?: string | null): NovelSnapshotMeta {
  return {
    schemaVersion: 1,
    source: inferSourceFromColumns(triggerType, label),
    scopeSummary: null,
    changesSummary: null,
    activeVolumeVersionId: null,
    activeVolumeVersionNumber: null,
    outlineProjectId: null,
    outlineRevisionId: null,
  };
}

function parseMetaEntry(raw: string | null | undefined): NovelSnapshotMeta | null {
  if (!raw?.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as NovelSnapshotMeta;
    }
  } catch {
    // Ignore malformed metadata row and fall back to column-derived metadata
  }
  return null;
}

function parseLegacyMetaIndex(raw: string | null | undefined): Record<string, NovelSnapshotMeta> {
  if (!raw?.trim()) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, NovelSnapshotMeta>;
    }
  } catch {
    // Ignore malformed legacy index
  }
  return {};
}

export async function readSnapshotMetaIndex(
  novelId: string,
  snapshotIds?: readonly string[],
): Promise<Record<string, NovelSnapshotMeta>> {
  if (snapshotIds && snapshotIds.length === 0) {
    return {};
  }
  const result: Record<string, NovelSnapshotMeta> = {};
  if (typeof prisma.directorNextArtifact?.findMany === "function") {
    try {
      const rows = await prisma.directorNextArtifact.findMany({
        where: {
          novelId,
          type: SNAPSHOT_META_ENTRY_TYPE,
          ...(snapshotIds ? { scope: { in: [...snapshotIds] } } : {}),
        },
        select: { scope: true, contentRef: true },
      });
      for (const row of rows) {
        const parsed = parseMetaEntry(row.contentRef);
        if (parsed) {
          result[row.scope] = parsed;
        }
      }
    } catch {
      // Best-effort read
    }
  }

  // Backward-compatibility fallback for books that still have entries in the legacy
  // single-row index created before per-snapshot rows were introduced.
  const hasMissingRequested = !snapshotIds || snapshotIds.some((id) => !(id in result));
  if (hasMissingRequested && typeof prisma.directorNextArtifact?.findUnique === "function") {
    try {
      const legacyRow = await prisma.directorNextArtifact.findUnique({
        where: { id: legacyIndexRowId(novelId) },
        select: { contentRef: true },
      });
      const legacyMap = parseLegacyMetaIndex(legacyRow?.contentRef);
      for (const [id, meta] of Object.entries(legacyMap)) {
        if (!(id in result) && (!snapshotIds || snapshotIds.includes(id))) {
          result[id] = meta;
        }
      }
    } catch {
      // Ignore legacy fallback failure
    }
  }

  return result;
}

/**
 * Stores one lightweight DirectorNextArtifact row per snapshot (`scope = snapshotId`)
 * so concurrent snapshot creations never contend on or overwrite each other's metadata.
 * Reconciles against snapshot existence before and after upsert so a delayed write
 * cannot resurrect metadata for a snapshot removed by concurrent automatic retention.
 */
export async function upsertSnapshotMetaIndexEntry(
  novelId: string,
  snapshotId: string,
  meta: NovelSnapshotMeta,
): Promise<void> {
  if (typeof prisma.directorNextArtifact?.upsert !== "function") {
    return;
  }
  try {
    const id = entryRowId(novelId, snapshotId);
    if (typeof prisma.novelSnapshot?.findFirst === "function") {
      const existsBefore = await prisma.novelSnapshot.findFirst({
        where: { id: snapshotId, novelId },
        select: { id: true },
      });
      if (!existsBefore) {
        if (typeof prisma.directorNextArtifact?.deleteMany === "function") {
          await prisma.directorNextArtifact.deleteMany({ where: { id } });
        }
        return;
      }
    }
    const contentRef = JSON.stringify(meta);
    const contentHash = createHash("sha256").update(contentRef).digest("hex").slice(0, 24);
    await prisma.directorNextArtifact.upsert({
      where: { id },
      create: {
        id,
        novelId,
        type: SNAPSHOT_META_ENTRY_TYPE,
        scope: snapshotId,
        version: 1,
        status: "confirmed",
        protectedUserContent: false,
        contentRef,
        contentHash,
      },
      update: {
        contentRef,
        contentHash,
      },
    });
    // W7: Reconcile atomically in case automatic pruning deleted this snapshot while upsert was in flight.
    if (typeof prisma.$transaction === "function") {
      await prisma.$transaction(async (tx) => {
        const stillExists = await tx.novelSnapshot.findFirst({
          where: { id: snapshotId, novelId },
          select: { id: true },
        });
        if (!stillExists) {
          await tx.directorNextArtifact.deleteMany({ where: { id } });
        }
      });
    } else if (typeof prisma.novelSnapshot?.findFirst === "function" && typeof prisma.directorNextArtifact?.deleteMany === "function") {
      const stillExists = await prisma.novelSnapshot.findFirst({
        where: { id: snapshotId, novelId },
        select: { id: true },
      });
      if (!stillExists) {
        await prisma.directorNextArtifact.deleteMany({ where: { id } });
      }
    }
  } catch {
    // Index write is best-effort and must never fail snapshot creation
  }
}

export async function deleteSnapshotMetaIndexEntriesInTx(
  tx: Prisma.TransactionClient,
  novelId: string,
  removedSnapshotIds: readonly string[],
): Promise<void> {
  if (removedSnapshotIds.length === 0 || typeof tx.directorNextArtifact?.deleteMany !== "function") {
    return;
  }
  await tx.directorNextArtifact.deleteMany({
    where: {
      novelId,
      type: SNAPSHOT_META_ENTRY_TYPE,
      scope: { in: [...removedSnapshotIds] },
    },
  });
}

export async function pruneSnapshotMetaIndexEntries(
  novelId: string,
  removedSnapshotIds: readonly string[],
): Promise<void> {
  if (removedSnapshotIds.length === 0 || typeof prisma.directorNextArtifact?.deleteMany !== "function") {
    return;
  }
  try {
    await prisma.directorNextArtifact.deleteMany({
      where: {
        novelId,
        type: SNAPSHOT_META_ENTRY_TYPE,
        scope: { in: [...removedSnapshotIds] },
      },
    });
  } catch {
    // Best-effort index cleanup
  }
}
