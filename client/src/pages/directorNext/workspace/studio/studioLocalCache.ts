import type {
  IndependentReaderRunResult,
  ReaderPersonaType,
} from "@ai-novel/shared/types/novel";
import { scopedBrowserKey } from "@/lib/demoSession";

const STORAGE_PREFIX = "director_studio_cache:v1:";
const MAX_CACHED_NOVELS = 12;

export type StudioTabKey =
  | "reader"
  | "second_draft"
  | "focused_review"
  | "learning"
  | "preferences"
  | "branching";

export interface CachedReaderRunEntry {
  result: IndependentReaderRunResult;
  baseline: IndependentReaderRunResult | null;
  fromOrder: number;
  toOrder: number;
  standalone: boolean;
  selectedMemoryChapterId: string | null;
  savedAt: string;
}

export interface SavedReaderStudioCache {
  schemaVersion: 1;
  novelId: string;
  activePersona: ReaderPersonaType;
  byPersona: Partial<Record<ReaderPersonaType, CachedReaderRunEntry>>;
  updatedAt: string;
}

export interface SavedStudioViewState {
  schemaVersion: 1;
  novelId: string;
  activeTab: StudioTabKey;
  asOfChapter: number | "latest";
  updatedAt: string;
}

function getStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function readerIndexKey(): string {
  return scopedBrowserKey(`${STORAGE_PREFIX}reader_index`);
}

function readerCacheKey(novelId: string): string {
  return scopedBrowserKey(`${STORAGE_PREFIX}reader:${novelId}`);
}

function viewStateKey(novelId: string): string {
  return scopedBrowserKey(`${STORAGE_PREFIX}view:${novelId}`);
}

function readReaderIndex(storage: Storage): string[] {
  try {
    const raw = storage.getItem(readerIndexKey());
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string" && id.length > 0) : [];
  } catch {
    return [];
  }
}

function touchReaderIndex(storage: Storage, novelId: string): void {
  const next = [novelId, ...readReaderIndex(storage).filter((id) => id !== novelId)];
  while (next.length > MAX_CACHED_NOVELS) {
    const evicted = next.pop();
    if (evicted) {
      try {
        storage.removeItem(readerCacheKey(evicted));
      } catch {
        // Ignore storage eviction errors.
      }
    }
  }
  try {
    storage.setItem(readerIndexKey(), JSON.stringify(next));
  } catch {
    // Ignore index persistence failures.
  }
}

function writeJsonWithLruFallback(storage: Storage, key: string, payload: unknown, currentNovelId?: string): boolean {
  const serialized = JSON.stringify(payload);
  try {
    storage.setItem(key, serialized);
    return true;
  } catch {
    // QuotaExceededError or restricted storage: evict oldest cached reader runs and retry once.
    const index = readReaderIndex(storage);
    for (let i = index.length - 1; i >= 0; i -= 1) {
      const candidate = index[i];
      if (candidate === currentNovelId) continue;
      try {
        storage.removeItem(readerCacheKey(candidate));
      } catch {
        // Ignore
      }
    }
    try {
      storage.setItem(key, serialized);
      return true;
    } catch {
      return false;
    }
  }
}

export function loadReaderStudioCache(novelId: string): SavedReaderStudioCache | null {
  if (!novelId) return null;
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(readerCacheKey(novelId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedReaderStudioCache> | null;
    if (!parsed || parsed.schemaVersion !== 1 || parsed.novelId !== novelId || !parsed.byPersona) {
      return null;
    }
    return {
      schemaVersion: 1,
      novelId,
      activePersona: parsed.activePersona === "senior_editor" ? "senior_editor" : "target_reader",
      byPersona: parsed.byPersona,
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function saveReaderStudioRunCache(input: {
  novelId: string;
  persona: ReaderPersonaType;
  entry: CachedReaderRunEntry;
}): void {
  if (!input.novelId) return;
  const storage = getStorage();
  if (!storage) return;
  const prev = loadReaderStudioCache(input.novelId);
  const next: SavedReaderStudioCache = {
    schemaVersion: 1,
    novelId: input.novelId,
    activePersona: input.persona,
    byPersona: {
      ...(prev?.byPersona ?? {}),
      [input.persona]: input.entry,
    },
    updatedAt: input.entry.savedAt,
  };
  if (writeJsonWithLruFallback(storage, readerCacheKey(input.novelId), next, input.novelId)) {
    touchReaderIndex(storage, input.novelId);
  }
}

export function updateReaderStudioCacheSelection(input: {
  novelId: string;
  persona: ReaderPersonaType;
  selectedMemoryChapterId?: string | null;
  fromOrder?: number;
  toOrder?: number;
  standalone?: boolean;
}): void {
  if (!input.novelId) return;
  const storage = getStorage();
  if (!storage) return;
  const prev = loadReaderStudioCache(input.novelId);
  if (!prev) return;
  const prevEntry = prev.byPersona[input.persona];
  const next: SavedReaderStudioCache = {
    ...prev,
    activePersona: input.persona,
    byPersona: prevEntry
      ? {
          ...prev.byPersona,
          [input.persona]: {
            ...prevEntry,
            ...(input.selectedMemoryChapterId !== undefined
              ? { selectedMemoryChapterId: input.selectedMemoryChapterId }
              : {}),
            ...(input.fromOrder !== undefined ? { fromOrder: input.fromOrder } : {}),
            ...(input.toOrder !== undefined ? { toOrder: input.toOrder } : {}),
            ...(input.standalone !== undefined ? { standalone: input.standalone } : {}),
          },
        }
      : prev.byPersona,
    updatedAt: new Date().toISOString(),
  };
  writeJsonWithLruFallback(storage, readerCacheKey(input.novelId), next, input.novelId);
}

/**
 * Merges a freshly executed single-chapter read (from ChapterInspectorRail beside prose)
 * into the frontend reader cache ONLY when its reading mode matches the cached run.
 *
 * Hard data-consistency guarantees:
 * 1. A standalone single-chapter read (`standaloneMode: true`) NEVER overwrites or mixes
 *    into a cumulative multi-chapter run (`standalone: false`), preventing mixed-mode distortion.
 * 2. When a same-mode single-chapter read updates a chapter inside an existing multi-chapter
 *    cached run, stale `dropZones` from the earlier range diagnosis are cleared so the UI never
 *    displays contradictory scores alongside outdated fatigue intervals.
 */
export function mergeSingleChapterRunIntoReaderCache(
  novelId: string,
  persona: ReaderPersonaType,
  singleRun: IndependentReaderRunResult,
): "created" | "merged" | "skipped_mode_mismatch" {
  if (!novelId || singleRun.chapterMemories.length === 0) return "skipped_mode_mismatch";
  const prev = loadReaderStudioCache(novelId);
  const existingEntry = prev?.byPersona[persona];
  const incomingStandalone = Boolean(singleRun.standaloneMode);
  const now = new Date().toISOString();
  if (!existingEntry) {
    const first = singleRun.chapterMemories[0];
    saveReaderStudioRunCache({
      novelId,
      persona,
      entry: {
        result: singleRun,
        baseline: null,
        fromOrder: first.chapterOrder,
        toOrder: first.chapterOrder,
        standalone: incomingStandalone,
        selectedMemoryChapterId: first.chapterId,
        savedAt: now,
      },
    });
    return "created";
  }

  // Never mix standalone single-chapter reads into a cumulative multi-chapter run (or vice versa).
  if (Boolean(existingEntry.standalone) !== incomingStandalone) {
    return "skipped_mode_mismatch";
  }

  const incomingByChapterId = new Map(singleRun.chapterMemories.map((m) => [m.chapterId, m]));
  const mergedMemories = [...existingEntry.result.chapterMemories];
  for (const [chapterId, memory] of incomingByChapterId) {
    const idx = mergedMemories.findIndex((item) => item.chapterId === chapterId || item.chapterOrder === memory.chapterOrder);
    if (idx >= 0) {
      mergedMemories[idx] = memory;
    } else {
      mergedMemories.push(memory);
    }
  }
  mergedMemories.sort((a, b) => a.chapterOrder - b.chapterOrder);

  const mergedCurve = mergedMemories.map((memory) => ({
    chapterOrder: memory.chapterOrder,
    chapterId: memory.chapterId,
    chapterTitle: memory.chapterTitle,
    interestScore: memory.continueReadingInterest,
    fatigueLevel: memory.fatigueLevel,
    stale: memory.stale,
  }));

  const staleChapterOrders = mergedMemories.filter((m) => m.stale).map((m) => m.chapterOrder);
  const updatedResult: IndependentReaderRunResult = {
    ...existingEntry.result,
    chapterMemories: mergedMemories,
    readingCurve: existingEntry.result.readingCurve.length > 0 ? mergedCurve : existingEntry.result.readingCurve,
    // Clear prior drop-zone diagnosis whenever an individual chapter is updated so stale
    // average-interest intervals never contradict the refreshed chapter score.
    dropZones: [],
    staleChapterOrders,
  };

  saveReaderStudioRunCache({
    novelId,
    persona,
    entry: {
      ...existingEntry,
      result: updatedResult,
      fromOrder: Math.min(existingEntry.fromOrder, mergedMemories[0].chapterOrder),
      toOrder: Math.max(existingEntry.toOrder, mergedMemories[mergedMemories.length - 1].chapterOrder),
      selectedMemoryChapterId: singleRun.chapterMemories[0]?.chapterId ?? existingEntry.selectedMemoryChapterId,
      savedAt: now,
    },
  });
  return "merged";
}

export function clearReaderStudioCache(novelId: string, persona?: ReaderPersonaType): void {
  if (!novelId) return;
  const storage = getStorage();
  if (!storage) return;
  if (!persona) {
    try {
      storage.removeItem(readerCacheKey(novelId));
    } catch {
      // Ignore
    }
    return;
  }
  const prev = loadReaderStudioCache(novelId);
  if (!prev) return;
  const nextByPersona = { ...prev.byPersona };
  delete nextByPersona[persona];
  if (Object.keys(nextByPersona).length === 0) {
    try {
      storage.removeItem(readerCacheKey(novelId));
    } catch {
      // Ignore
    }
    return;
  }
  writeJsonWithLruFallback(
    storage,
    readerCacheKey(novelId),
    { ...prev, byPersona: nextByPersona, updatedAt: new Date().toISOString() },
    novelId,
  );
}

const VALID_STUDIO_TABS = new Set<StudioTabKey>([
  "reader",
  "second_draft",
  "focused_review",
  "learning",
  "preferences",
  "branching",
]);

export function loadStudioViewState(novelId: string): SavedStudioViewState | null {
  if (!novelId) return null;
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(viewStateKey(novelId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedStudioViewState> | null;
    if (!parsed || parsed.schemaVersion !== 1 || parsed.novelId !== novelId) return null;
    const activeTab: StudioTabKey =
      parsed.activeTab && VALID_STUDIO_TABS.has(parsed.activeTab) ? parsed.activeTab : "reader";
    const asOfChapter: number | "latest" =
      parsed.asOfChapter === "latest" || (typeof parsed.asOfChapter === "number" && Number.isFinite(parsed.asOfChapter) && parsed.asOfChapter >= 1)
        ? parsed.asOfChapter
        : "latest";
    return {
      schemaVersion: 1,
      novelId,
      activeTab,
      asOfChapter,
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function saveStudioViewState(input: {
  novelId: string;
  activeTab: StudioTabKey;
  asOfChapter: number | "latest";
}): void {
  if (!input.novelId) return;
  const storage = getStorage();
  if (!storage) return;
  const payload: SavedStudioViewState = {
    schemaVersion: 1,
    novelId: input.novelId,
    activeTab: input.activeTab,
    asOfChapter: input.asOfChapter,
    updatedAt: new Date().toISOString(),
  };
  writeJsonWithLruFallback(storage, viewStateKey(input.novelId), payload, input.novelId);
}
