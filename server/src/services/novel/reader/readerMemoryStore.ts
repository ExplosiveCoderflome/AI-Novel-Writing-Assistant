import type {
  IndependentReaderChapterMemory,
  ReaderPersonaType,
} from "@ai-novel/shared/types/novel/independentReader";
import { prisma } from "../../../db/prisma";
import {
  INDEPENDENT_READER_BASELINE_MEMORY_TYPE,
  INDEPENDENT_READER_MEMORY_TYPE,
} from "../../../modules/director";
import { computeProseHash, readPersistedDerivedInvalidations } from "../context";
import { evaluateReaderMemoryStaleness, markReaderMemoryStale } from "./readerMemoryStaleness";

/** A standalone read is kept apart so it never replaces the cumulative memory of a chapter. */
function memoryScope(memory: IndependentReaderChapterMemory): string {
  return `${memory.persona}:${memory.chapterId}${memory.standalone ? ":standalone" : ""}`;
}

export async function persistReaderMemories(
  novelId: string,
  memories: IndependentReaderChapterMemory[],
  options?: {
    currentHashesByOrder?: Record<number, string>;
  },
): Promise<void> {
  if (memories.length === 0) return;
  const currentHashes = options?.currentHashesByOrder;
  await prisma.$transaction(async (tx) => {
    for (const memory of memories) {
      const scope = memoryScope(memory);
      const id = `${novelId}:${INDEPENDENT_READER_MEMORY_TYPE}:${scope}`;
      const existingRow = await tx.directorNextArtifact.findUnique({
        where: { id },
        select: { contentRef: true },
      });
      const existing = existingRow ? parseStoredMemory(existingRow.contentRef) : null;
      if (currentHashes && existing) {
        const [evaluatedExisting] = evaluateReaderMemoryStaleness([existing], currentHashes);
        const [evaluatedIncoming] = evaluateReaderMemoryStaleness([memory], currentHashes);
        // Never let a late-finishing stale request clobber a fresher valid reading already persisted!
        if (!evaluatedExisting.stale && evaluatedIncoming.stale) {
          continue;
        }
      }
      // Stage A (A8): preserve the last pre-edit reading memory as a server-side baseline whenever prose changed.
      if (existing && existing.sourceContentHash !== memory.sourceContentHash) {
        const baselineId = `${novelId}:${INDEPENDENT_READER_BASELINE_MEMORY_TYPE}:${scope}`;
        const baselineData = {
          status: "confirmed",
          contentRef: JSON.stringify(existing),
          contentHash: existing.sourceContentHash,
        };
        await tx.directorNextArtifact.upsert({
          where: { id: baselineId },
          create: {
            id: baselineId,
            novelId,
            type: INDEPENDENT_READER_BASELINE_MEMORY_TYPE,
            scope,
            version: 1,
            protectedUserContent: false,
            ...baselineData,
          },
          update: baselineData,
        });
      }
      const data = {
        status: "confirmed",
        contentRef: JSON.stringify({
          ...memory,
          stale: false,
          staleReason: undefined,
          staleReasonUiMessage: undefined,
        }),
        contentHash: memory.sourceContentHash,
      };
      await tx.directorNextArtifact.upsert({
        where: { id },
        create: {
          id,
          novelId,
          type: INDEPENDENT_READER_MEMORY_TYPE,
          scope,
          version: 1,
          protectedUserContent: false,
          ...data,
        },
        update: data,
      });
    }
  });
}

function parseStoredMemory(contentRef: string): IndependentReaderChapterMemory | null {
  try {
    const parsed = JSON.parse(contentRef) as Partial<IndependentReaderChapterMemory> | null;
    if (
      parsed
      && typeof parsed.chapterId === "string"
      && typeof parsed.chapterOrder === "number"
      && typeof parsed.sourceContentHash === "string"
      && Array.isArray(parsed.understoodEvents)
      && Array.isArray(parsed.verifiedQuotes)
    ) {
      return parsed as IndependentReaderChapterMemory;
    }
  } catch (error) {
    console.warn("[novel.reader] saved reading memory is not valid JSON.", { error });
    return null;
  }
  console.warn("[novel.reader] saved reading memory has an unexpected shape.");
  return null;
}

export async function readStoredReaderMemories(
  novelId: string,
  persona: ReaderPersonaType,
): Promise<IndependentReaderChapterMemory[]> {
  const rows = await prisma.directorNextArtifact.findMany({
    where: { novelId, type: INDEPENDENT_READER_MEMORY_TYPE, scope: { startsWith: `${persona}:` } },
    select: { contentRef: true },
  });
  return rows
    .map((row) => parseStoredMemory(row.contentRef))
    .filter((memory): memory is IndependentReaderChapterMemory => memory !== null);
}

/**
 * Reads server-persisted pre-edit baseline memories (A8) so before/after comparison survives
 * browser switches or cleared local caches.
 */
export async function readStoredReaderBaselineMemories(
  novelId: string,
  persona: ReaderPersonaType,
): Promise<IndependentReaderChapterMemory[]> {
  const rows = await prisma.directorNextArtifact.findMany({
    where: { novelId, type: INDEPENDENT_READER_BASELINE_MEMORY_TYPE, scope: { startsWith: `${persona}:` } },
    select: { contentRef: true },
  });
  return rows
    .map((row) => parseStoredMemory(row.contentRef))
    .filter((memory): memory is IndependentReaderChapterMemory => memory !== null)
    .sort((a, b) => a.chapterOrder - b.chapterOrder);
}

/**
 * Loads saved memories with staleness evaluated against the current mainline manuscript.
 * Memories of deleted chapters are omitted.
 */
export async function loadPersistedReaderMemories(input: {
  novelId: string;
  persona: ReaderPersonaType;
}): Promise<IndependentReaderChapterMemory[]> {
  const stored = await readStoredReaderMemories(input.novelId, input.persona);
  if (stored.length === 0) return [];

  const chapters = await prisma.chapter.findMany({
    where: { novelId: input.novelId },
    select: { id: true, order: true, content: true },
  });
  const chapterById = new Map(chapters.map((chapter) => [chapter.id, chapter]));
  const currentHashes: Record<number, string> = {};
  for (const chapter of chapters) {
    if (chapter.content?.trim()) currentHashes[chapter.order] = computeProseHash(chapter.content);
  }

  const moved: IndependentReaderChapterMemory[] = [];
  const cumulative: IndependentReaderChapterMemory[] = [];
  const standalone: IndependentReaderChapterMemory[] = [];
  for (const memory of stored) {
    const chapter = chapterById.get(memory.chapterId);
    if (!chapter) continue;
    if (chapter.order !== memory.chapterOrder) {
      const relocated = { ...memory, chapterOrder: chapter.order };
      moved.push(markReaderMemoryStale(
        relocated,
        `第 ${chapter.order} 章的顺序已调整，该章阅读记忆已过期`,
        "readerMemoryChapterMoved",
      ));
    } else if (memory.standalone) {
      standalone.push(memory);
    } else {
      cumulative.push(memory);
    }
  }

  const invalidations = await readPersistedDerivedInvalidations(
    input.novelId,
    Math.max(0, ...chapters.map((chapter) => chapter.order)),
  );
  const invalidatedChapterIds = new Set(
    invalidations.filter((notice) => notice.kind === "reader_memory").map((notice) => notice.chapterId),
  );

  return [
    ...evaluateReaderMemoryStaleness(cumulative, currentHashes).map((memory) => (
      !memory.stale && invalidatedChapterIds.has(memory.chapterId)
        ? markReaderMemoryStale(
          memory,
          `第 ${memory.chapterOrder} 章的阅读记忆受前文改动影响，需重新冷读`,
          "readerMemoryInvalidated",
        )
        : memory
    )),
    ...standalone.flatMap((memory) => evaluateReaderMemoryStaleness([memory], currentHashes)),
    ...moved,
  ].sort((a, b) => a.chapterOrder - b.chapterOrder);
}
