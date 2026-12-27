import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import type { NovelSnapshotCoverage } from "@ai-novel/shared/types/novelSnapshot";
import { NOVEL_SNAPSHOT_CHAPTER_MANIFEST_TYPE } from "../../../modules/director";
import { prisma } from "../../../db/prisma";
import {
  parseStoredNovelSnapshot,
  type StoredNovelSnapshotPayload,
} from "./novelSnapshotPayload";
import {
  deriveNovelSnapshotCoverage,
  hasNonEmptySnapshotProse,
} from "./snapshotCoverage";
import { isInternalNovelSnapshotTrigger } from "./internalNovelSnapshots";

export const SNAPSHOT_CHAPTER_MANIFEST_ARTIFACT_TYPE = NOVEL_SNAPSHOT_CHAPTER_MANIFEST_TYPE;
export const SNAPSHOT_CHAPTER_MANIFEST_VERSION = 1 as const;

const LEGACY_MANIFEST_BACKFILL_BATCH_SIZE = 5;

export interface SnapshotChapterManifestItem {
  chapterId: string;
  order: number | null;
  title: string | null;
  hasContent: boolean;
  hasWrittenProse: boolean;
  /** Raw UTF-16 length of `chapter.content` for `listChapterSnapshots` parity. */
  contentLength: number;
  /** Trimmed Unicode code-point count of `chapter.content` for `buildDirectorBookHistory` parity. */
  wordCount: number;
  /** SHA-256 hex digest of raw `chapter.content ?? ""` for exact `same` / `changed` comparison. */
  rawContentHash: string;
}

export interface StoredSnapshotChapterManifest {
  version: typeof SNAPSHOT_CHAPTER_MANIFEST_VERSION;
  schemaVersion?: 1 | 2;
  coverage: NovelSnapshotCoverage;
  chapters: SnapshotChapterManifestItem[];
}

export interface SnapshotManifestLookupRow {
  id: string;
  triggerType: string;
  label?: string | null;
}

function manifestRowId(novelId: string, snapshotId: string): string {
  return `${novelId}:${SNAPSHOT_CHAPTER_MANIFEST_ARTIFACT_TYPE}:${snapshotId}`;
}

export function hashSnapshotChapterContent(content: string | null | undefined): string {
  return createHash("sha256")
    .update(typeof content === "string" ? content : "", "utf8")
    .digest("hex");
}

export function countSnapshotChapterWords(content: string | null | undefined): number {
  const text = typeof content === "string" ? content : "";
  return Array.from(text.trim()).length;
}

export function buildSnapshotChapterManifestFromPayload(
  payload: StoredNovelSnapshotPayload,
  precomputedCoverage?: NovelSnapshotCoverage | null,
): StoredSnapshotChapterManifest {
  const coverage = precomputedCoverage ?? deriveNovelSnapshotCoverage(payload);
  const rawChapters = Array.isArray(payload.chapters) ? payload.chapters : [];
  const chapters: SnapshotChapterManifestItem[] = [];

  for (const item of rawChapters) {
    if (!item || typeof item.id !== "string") {
      continue;
    }
    const hasContent = typeof item.content === "string";
    const rawText = hasContent ? (item.content as string) : "";
    const order = typeof item.order === "number" && Number.isFinite(item.order) && item.order > 0
      ? item.order
      : null;
    const title = typeof item.title === "string" && item.title.trim() ? item.title.trim() : null;

    chapters.push({
      chapterId: item.id,
      order,
      title,
      hasContent,
      hasWrittenProse: hasNonEmptySnapshotProse(item.content),
      contentLength: hasContent ? rawText.length : 0,
      wordCount: countSnapshotChapterWords(rawText),
      rawContentHash: hashSnapshotChapterContent(rawText),
    });
  }

  return {
    version: SNAPSHOT_CHAPTER_MANIFEST_VERSION,
    schemaVersion: payload.meta?.schemaVersion === 2 ? 2 : 1,
    coverage,
    chapters,
  };
}

export function buildSnapshotChapterManifestFromData(
  snapshotData: string,
  triggerType: string,
  label?: string | null,
): StoredSnapshotChapterManifest {
  const { payload, meta } = parseStoredNovelSnapshot(snapshotData, triggerType, label);
  return buildSnapshotChapterManifestFromPayload(payload, meta.coverage);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isValidCoverage(value: unknown): value is NovelSnapshotCoverage {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.chapterEntryCount === "number"
    && typeof candidate.writtenChapterCount === "number"
    && typeof candidate.emptyChapterCount === "number"
    && typeof candidate.hasOutline === "boolean"
    && typeof candidate.hasStructuredOutline === "boolean"
    && typeof candidate.volumeCount === "number"
    && typeof candidate.hasVolumePlan === "boolean"
    && typeof candidate.hasOutlineBinding === "boolean"
    && typeof candidate.hasWorldSliceChecksum === "boolean"
    && isStringArray(candidate.restorableItems)
    && isStringArray(candidate.referenceOnlyItems)
    && isStringArray(candidate.notIncludedItems)
    && typeof candidate.scopeSummary === "string"
    && typeof candidate.scopeNote === "string"
  );
}

function isValidManifestItem(value: unknown): value is SnapshotChapterManifestItem {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const item = value as Record<string, unknown>;
  const validOrder = item.order === null || (typeof item.order === "number" && Number.isFinite(item.order));
  const validTitle = item.title === null || typeof item.title === "string";
  return (
    typeof item.chapterId === "string"
    && validOrder
    && validTitle
    && typeof item.hasContent === "boolean"
    && typeof item.hasWrittenProse === "boolean"
    && typeof item.contentLength === "number"
    && Number.isFinite(item.contentLength)
    && typeof item.wordCount === "number"
    && Number.isFinite(item.wordCount)
    && typeof item.rawContentHash === "string"
    && item.rawContentHash.length > 0
  );
}

function parseManifestEntry(raw: string | null | undefined): StoredSnapshotChapterManifest | null {
  if (!raw?.trim()) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    const candidate = parsed as Record<string, unknown>;
    if (candidate.version !== SNAPSHOT_CHAPTER_MANIFEST_VERSION) {
      return null;
    }
    if (
      candidate.schemaVersion !== undefined
      && candidate.schemaVersion !== 1
      && candidate.schemaVersion !== 2
    ) {
      return null;
    }
    if (!isValidCoverage(candidate.coverage)) {
      return null;
    }
    if (!Array.isArray(candidate.chapters) || !candidate.chapters.every(isValidManifestItem)) {
      return null;
    }
    return {
      version: SNAPSHOT_CHAPTER_MANIFEST_VERSION,
      ...(candidate.schemaVersion !== undefined ? { schemaVersion: candidate.schemaVersion } : {}),
      coverage: candidate.coverage,
      chapters: candidate.chapters,
    };
  } catch {
    return null;
  }
}

export async function readSnapshotChapterManifests(
  novelId: string,
  snapshotIds?: readonly string[],
): Promise<Record<string, StoredSnapshotChapterManifest>> {
  if (snapshotIds && snapshotIds.length === 0) {
    return {};
  }
  const result: Record<string, StoredSnapshotChapterManifest> = {};
  if (typeof prisma.directorNextArtifact?.findMany !== "function") {
    return result;
  }
  try {
    const rows = await prisma.directorNextArtifact.findMany({
      where: {
        novelId,
        type: SNAPSHOT_CHAPTER_MANIFEST_ARTIFACT_TYPE,
        ...(snapshotIds ? { scope: { in: [...snapshotIds] } } : {}),
      },
      select: { scope: true, contentRef: true },
    });
    for (const row of rows) {
      const parsed = parseManifestEntry(row.contentRef);
      if (parsed) {
        result[row.scope] = parsed;
      }
    }
  } catch {
    // Best-effort read; callers can fall back to lazy backfill from snapshotData.
  }
  return result;
}

/**
 * Stores one lightweight DirectorNextArtifact row per snapshot (`scope = snapshotId`)
 * containing only chapter directory metadata, word/length counts, content hashes, and coverage.
 * Reconciles against snapshot existence before and after upsert so a delayed write cannot
 * resurrect an index entry for a snapshot deleted by concurrent automatic retention.
 */
export async function upsertSnapshotChapterManifestEntry(
  novelId: string,
  snapshotId: string,
  manifest: StoredSnapshotChapterManifest,
): Promise<void> {
  if (typeof prisma.directorNextArtifact?.upsert !== "function") {
    return;
  }
  try {
    const id = manifestRowId(novelId, snapshotId);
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

    const contentRef = JSON.stringify(manifest);
    const contentHash = createHash("sha256").update(contentRef, "utf8").digest("hex").slice(0, 24);
    await prisma.directorNextArtifact.upsert({
      where: { id },
      create: {
        id,
        novelId,
        type: SNAPSHOT_CHAPTER_MANIFEST_ARTIFACT_TYPE,
        scope: snapshotId,
        version: SNAPSHOT_CHAPTER_MANIFEST_VERSION,
        status: "confirmed",
        protectedUserContent: false,
        contentRef,
        contentHash,
      },
      update: {
        version: SNAPSHOT_CHAPTER_MANIFEST_VERSION,
        contentRef,
        contentHash,
      },
    });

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
    } else if (
      typeof prisma.novelSnapshot?.findFirst === "function"
      && typeof prisma.directorNextArtifact?.deleteMany === "function"
    ) {
      const stillExists = await prisma.novelSnapshot.findFirst({
        where: { id: snapshotId, novelId },
        select: { id: true },
      });
      if (!stillExists) {
        await prisma.directorNextArtifact.deleteMany({ where: { id } });
      }
    }
  } catch {
    // Manifest indexing is best-effort and must never break snapshot creation or history reads.
  }
}

/**
 * Ensures lightweight chapter manifests exist for the requested snapshots.
 * Indexed snapshots never read `NovelSnapshot.snapshotData`; legacy snapshots without
 * a valid manifest are backfilled lazily in bounded batches so memory stays capped.
 */
export async function ensureSnapshotChapterManifests(
  novelId: string,
  snapshots: readonly SnapshotManifestLookupRow[],
): Promise<Record<string, StoredSnapshotChapterManifest>> {
  if (snapshots.length === 0) {
    return {};
  }

  const snapshotById = new Map<string, SnapshotManifestLookupRow>();
  for (const snapshot of snapshots) {
    if (isInternalNovelSnapshotTrigger(snapshot.triggerType)) {
      continue;
    }
    if (!snapshotById.has(snapshot.id)) {
      snapshotById.set(snapshot.id, snapshot);
    }
  }

  const uniqueIds = Array.from(snapshotById.keys());
  const manifests = await readSnapshotChapterManifests(novelId, uniqueIds);
  const missingIds = uniqueIds.filter((id) => !(id in manifests));
  if (missingIds.length === 0 || typeof prisma.novelSnapshot?.findMany !== "function") {
    return manifests;
  }

  for (let offset = 0; offset < missingIds.length; offset += LEGACY_MANIFEST_BACKFILL_BATCH_SIZE) {
    const batchIds = missingIds.slice(offset, offset + LEGACY_MANIFEST_BACKFILL_BATCH_SIZE);
    const legacyRows = await prisma.novelSnapshot.findMany({
      where: {
        novelId,
        id: { in: batchIds },
      },
      select: {
        id: true,
        snapshotData: true,
      },
    });

    for (const row of legacyRows) {
      const meta = snapshotById.get(row.id);
      if (!meta || typeof row.snapshotData !== "string") {
        continue;
      }
      const built = buildSnapshotChapterManifestFromData(row.snapshotData, meta.triggerType, meta.label);
      manifests[row.id] = built;
      await upsertSnapshotChapterManifestEntry(novelId, row.id, built);
    }
  }

  return manifests;
}

export async function deleteSnapshotChapterManifestEntriesInTx(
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
      type: SNAPSHOT_CHAPTER_MANIFEST_ARTIFACT_TYPE,
      scope: { in: [...removedSnapshotIds] },
    },
  });
}

export async function pruneSnapshotChapterManifestEntries(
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
        type: SNAPSHOT_CHAPTER_MANIFEST_ARTIFACT_TYPE,
        scope: { in: [...removedSnapshotIds] },
      },
    });
  } catch {
    // Best-effort index cleanup
  }
}
