import type { UiMessage } from "@ai-novel/shared/types/api";
import type { IndependentReaderChapterMemory } from "@ai-novel/shared/types/novel/independentReader";
import { computeProseHash } from "../context";

export function computeUpstreamChainHash(
  chapterHashes: Record<number, string>,
  chainStartChapterOrder: number,
  chapterOrder: number,
): string | null {
  if (chainStartChapterOrder >= chapterOrder) return null;
  const parts: string[] = [];
  for (let order = chainStartChapterOrder; order < chapterOrder; order += 1) {
    parts.push(chapterHashes[order] ?? "missing");
  }
  return computeProseHash(parts.join("|"));
}

export function markReaderMemoryStale(
  memory: IndependentReaderChapterMemory,
  fallback: string,
  key: string,
): IndependentReaderChapterMemory {
  const uiMessage: UiMessage = {
    key: `serviceErrors:${key}`,
    params: { chapterOrder: memory.chapterOrder },
  };
  return { ...memory, stale: true, staleReason: fallback, staleReasonUiMessage: uiMessage };
}

function hasUpstreamDrift(
  memory: IndependentReaderChapterMemory,
  currentChapterHashes: Record<number, string>,
): boolean {
  if (
    memory.previousChapterContentHash !== null
    && currentChapterHashes[memory.chapterOrder - 1] !== memory.previousChapterContentHash
  ) {
    return true;
  }
  if (memory.upstreamChainHash && memory.chainStartChapterOrder) {
    return computeUpstreamChainHash(
      currentChapterHashes,
      memory.chainStartChapterOrder,
      memory.chapterOrder,
    ) !== memory.upstreamChainHash;
  }
  return false;
}

/**
 * Checks whether previously saved chapter memories are still valid against current chapter hashes.
 * A change to any chapter a memory was built on marks that memory stale. A memory that inherited
 * nothing (`previousChapterContentHash === null`) depends only on its own chapter.
 */
export function evaluateReaderMemoryStaleness(
  memories: IndependentReaderChapterMemory[],
  currentChapterHashes: Record<number, string>,
): IndependentReaderChapterMemory[] {
  let upstreamChanged = false;
  return memories
    .slice()
    .sort((a, b) => a.chapterOrder - b.chapterOrder)
    .map((memory) => {
      if (memory.previousChapterContentHash === null) {
        upstreamChanged = false;
      }
      const currentHash = currentChapterHashes[memory.chapterOrder];
      if (!currentHash) {
        upstreamChanged = true;
        return markReaderMemoryStale(
          memory,
          `第 ${memory.chapterOrder} 章正文缺失或已移除，该章阅读记忆已过期`,
          "readerMemoryChapterMissing",
        );
      }
      if (memory.sourceContentHash !== currentHash) {
        upstreamChanged = true;
        return markReaderMemoryStale(
          memory,
          `第 ${memory.chapterOrder} 章正文内容已修改，需重新冷读`,
          "readerMemoryChapterChanged",
        );
      }
      if (upstreamChanged || hasUpstreamDrift(memory, currentChapterHashes)) {
        upstreamChanged = true;
        return markReaderMemoryStale(
          memory,
          `前序章节正文已修改，第 ${memory.chapterOrder} 章的累积阅读记忆已过期，建议从变更章起重新阅读或单章重读`,
          "readerMemoryUpstreamChanged",
        );
      }
      return { ...memory, stale: false, staleReason: undefined, staleReasonUiMessage: undefined };
    });
}
