import { createHash } from "node:crypto";
import type { NovelSnapshotMeta, NovelSnapshotSource } from "@ai-novel/shared/types/novelSnapshot";
import { prisma } from "../../../db/prisma";

const SNAPSHOT_META_INDEX_TYPE = "novel_snapshot_meta_index";
const SNAPSHOT_META_INDEX_SCOPE = "book";
const MAX_INDEXED_SNAPSHOTS = 100;

function indexRowId(novelId: string): string {
  return `${novelId}:${SNAPSHOT_META_INDEX_TYPE}:1`;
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

function parseMetaIndex(raw: string | null | undefined): Record<string, NovelSnapshotMeta> {
  if (!raw?.trim()) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, NovelSnapshotMeta>;
    }
  } catch {
    // Ignore malformed index and fall back to column-derived metadata
  }
  return {};
}

function trimMetaIndex(index: Record<string, NovelSnapshotMeta>): Record<string, NovelSnapshotMeta> {
  const entries = Object.entries(index);
  if (entries.length <= MAX_INDEXED_SNAPSHOTS) return index;
  return Object.fromEntries(entries.slice(-MAX_INDEXED_SNAPSHOTS));
}

export async function readSnapshotMetaIndex(novelId: string): Promise<Record<string, NovelSnapshotMeta>> {
  if (typeof prisma.directorNextArtifact?.findUnique !== "function") {
    return {};
  }
  try {
    const row = await prisma.directorNextArtifact.findUnique({
      where: { id: indexRowId(novelId) },
      select: { contentRef: true },
    });
    return parseMetaIndex(row?.contentRef);
  } catch {
    return {};
  }
}

export async function upsertSnapshotMetaIndexEntry(
  novelId: string,
  snapshotId: string,
  meta: NovelSnapshotMeta,
): Promise<void> {
  if (typeof prisma.directorNextArtifact?.upsert !== "function") {
    return;
  }
  try {
    const existing = await readSnapshotMetaIndex(novelId);
    const next = trimMetaIndex({
      ...existing,
      [snapshotId]: meta,
    });
    const contentRef = JSON.stringify(next);
    const contentHash = createHash("sha256").update(contentRef).digest("hex").slice(0, 24);
    await prisma.directorNextArtifact.upsert({
      where: { id: indexRowId(novelId) },
      create: {
        id: indexRowId(novelId),
        novelId,
        type: SNAPSHOT_META_INDEX_TYPE,
        scope: SNAPSHOT_META_INDEX_SCOPE,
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
  } catch {
    // Index write is best-effort and must never fail snapshot creation
  }
}

export async function pruneSnapshotMetaIndexEntries(
  novelId: string,
  removedSnapshotIds: readonly string[],
): Promise<void> {
  if (removedSnapshotIds.length === 0 || typeof prisma.directorNextArtifact?.upsert !== "function") {
    return;
  }
  try {
    const existing = await readSnapshotMetaIndex(novelId);
    let changed = false;
    for (const id of removedSnapshotIds) {
      if (id in existing) {
        delete existing[id];
        changed = true;
      }
    }
    if (!changed) return;
    const contentRef = JSON.stringify(existing);
    const contentHash = createHash("sha256").update(contentRef).digest("hex").slice(0, 24);
    await prisma.directorNextArtifact.upsert({
      where: { id: indexRowId(novelId) },
      create: {
        id: indexRowId(novelId),
        novelId,
        type: SNAPSHOT_META_INDEX_TYPE,
        scope: SNAPSHOT_META_INDEX_SCOPE,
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
  } catch {
    // Best-effort index cleanup
  }
}
