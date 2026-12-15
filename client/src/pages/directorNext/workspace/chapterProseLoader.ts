import {
  isChapterContentUnloaded,
  type DirectorWorkspaceChapterProse,
} from "@ai-novel/shared/types/director/workspaceStatus";
import type { DirectorWorkspace } from "@/api/directorNext";
import type { WorkspaceChapter } from "./model";

export interface ChapterProseGuardState {
  activeRequestSeq: number;
  novelId: string;
  activeManuscriptProjectId: string | null;
  selectedChapterId: string | null;
  selectedChapterUpdatedAt?: string | null;
  selectedChapterWordCount?: number | null;
  selectedChapterContentHash?: string | null;
}

export interface ChapterProseResponseContext {
  requestSeq: number;
  novelId: string;
  expectedManuscriptProjectId: string | null;
  chapterId: string;
  responseManuscriptProjectId: string | null;
  responseUpdatedAt?: string | null;
  responseWordCount?: number | null;
  responseContentHash?: string | null;
}

export interface ChapterProseGuardDecision {
  applyToCache: boolean;
  reason: "ok" | "novel_changed" | "manuscript_changed" | "stale_request" | "chapter_changed" | "stale_version";
}

function isTimestampOlder(candidateIso: string | null | undefined, currentIso: string | null | undefined): boolean {
  if (!candidateIso || !currentIso || candidateIso === currentIso) return false;
  const candidateMs = Date.parse(candidateIso);
  const currentMs = Date.parse(currentIso);
  if (Number.isFinite(candidateMs) && Number.isFinite(currentMs)) {
    return candidateMs < currentMs;
  }
  return candidateIso < currentIso;
}

/**
 * Checks whether an incoming chapter prose payload is stale compared to the latest known
 * metadata for the same chapter (e.g., a delayed fetch from an older version landing after
 * a background delta already updated the chapter slot to a newer `updatedAt` or hash).
 */
export function isChapterProseResponseStaleForVersion(
  known: {
    updatedAt?: string | null;
    wordCount?: number | null;
    contentHash?: string | null;
  },
  incoming: {
    updatedAt?: string | null;
    wordCount?: number | null;
    contentHash?: string | null;
  },
): boolean {
  if (isTimestampOlder(incoming.updatedAt, known.updatedAt)) {
    return true;
  }
  if (
    known.updatedAt
    && incoming.updatedAt
    && known.updatedAt === incoming.updatedAt
  ) {
    if (known.contentHash && incoming.contentHash && known.contentHash !== incoming.contentHash) {
      return true;
    }
    if (
      typeof known.wordCount === "number"
      && typeof incoming.wordCount === "number"
      && known.wordCount !== incoming.wordCount
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Prevents delayed or out-of-order single-chapter prose responses from overwriting
 * another chapter, another book, another manuscript version, or a newer version of the same chapter.
 */
export function shouldApplyChapterProseResponse(
  guard: ChapterProseGuardState,
  response: ChapterProseResponseContext,
): ChapterProseGuardDecision {
  if (guard.novelId !== response.novelId) {
    return { applyToCache: false, reason: "novel_changed" };
  }
  const currentManuscript = guard.activeManuscriptProjectId ?? null;
  const expectedManuscript = response.expectedManuscriptProjectId ?? null;
  const returnedManuscript = response.responseManuscriptProjectId ?? null;
  if (currentManuscript !== expectedManuscript || currentManuscript !== returnedManuscript) {
    return { applyToCache: false, reason: "manuscript_changed" };
  }
  if (guard.activeRequestSeq !== response.requestSeq) {
    return { applyToCache: false, reason: "stale_request" };
  }
  if (guard.selectedChapterId !== response.chapterId) {
    return { applyToCache: false, reason: "chapter_changed" };
  }
  if (
    isChapterProseResponseStaleForVersion(
      {
        updatedAt: guard.selectedChapterUpdatedAt,
        wordCount: guard.selectedChapterWordCount,
        contentHash: guard.selectedChapterContentHash,
      },
      {
        updatedAt: response.responseUpdatedAt,
        wordCount: response.responseWordCount,
        contentHash: response.responseContentHash,
      },
    )
  ) {
    return { applyToCache: false, reason: "stale_version" };
  }
  return { applyToCache: true, reason: "ok" };
}

/**
 * Determines whether a chapter summary received in a delta/workspace refresh differs from
 * an already-loaded chapter cached on the client.
 */
export function hasChapterSummaryMetadataChanged(
  cached: WorkspaceChapter,
  incoming: WorkspaceChapter,
): boolean {
  if (cached.updatedAt !== incoming.updatedAt) return true;
  if (cached.order !== incoming.order) return true;
  if (cached.title !== incoming.title) return true;
  if ((cached.hasContent ?? Boolean(cached.content?.trim())) !== (incoming.hasContent ?? Boolean(incoming.content?.trim()))) {
    return true;
  }
  if (cached.wordCount !== incoming.wordCount) return true;
  if ((cached.authorProvenance ?? null) !== (incoming.authorProvenance ?? null)) return true;
  if (cached.status !== incoming.status) return true;
  if (cached.contentHash && incoming.contentHash && cached.contentHash !== incoming.contentHash) {
    return true;
  }
  return false;
}

/**
 * Merges a summary-mode workspace refresh with previously loaded chapter bodies in the client cache.
 * Unchanged chapters retain their loaded prose without re-downloading; chapters whose metadata
 * changed revert cleanly to `"unloaded"` until re-fetched on demand.
 */
export function mergeWorkspaceWithCachedProse(
  previous: DirectorWorkspace | undefined,
  incoming: DirectorWorkspace,
): DirectorWorkspace {
  if (!previous) return incoming;
  if (previous.novel.id !== incoming.novel.id) return incoming;
  const prevManuscript = previous.novel.activeManuscriptProjectId ?? previous.revision?.activeManuscriptProjectId ?? null;
  const nextManuscript = incoming.novel.activeManuscriptProjectId ?? incoming.revision?.activeManuscriptProjectId ?? null;
  if (prevManuscript !== nextManuscript) return incoming;

  const prevById = new Map(previous.chapters.map((chapter) => [chapter.id, chapter]));
  const reusedChapterIds = new Set<string>();
  const mergedChapters = incoming.chapters.map((chapter) => {
    if (!isChapterContentUnloaded(chapter)) {
      return chapter;
    }
    const cached = prevById.get(chapter.id);
    if (
      cached
      && cached.contentAvailability === "loaded"
      && typeof cached.content === "string"
      && !hasChapterSummaryMetadataChanged(cached, chapter)
    ) {
      reusedChapterIds.add(chapter.id);
      return {
        ...chapter,
        content: cached.content,
        hasContent: true,
        contentAvailability: "loaded" as const,
        contentHash: cached.contentHash ?? chapter.contentHash,
        contentVersion: cached.contentVersion ?? chapter.contentVersion,
      };
    }
    return chapter;
  });

  if (reusedChapterIds.size === 0) return incoming;

  // Preserve cached executionPlans for unchanged loaded chapters that were omitted from summary payload.
  let nextExecutionPlans = incoming.executionPlans;
  if (previous.executionPlans?.length) {
    const incomingPlanIds = new Set((incoming.executionPlans ?? []).map((item) => item.id));
    const carriedPlans = previous.executionPlans.filter(
      (item) => reusedChapterIds.has(item.id) && !incomingPlanIds.has(item.id),
    );
    if (carriedPlans.length > 0) {
      nextExecutionPlans = [...(incoming.executionPlans ?? []), ...carriedPlans];
    }
  }

  return {
    ...incoming,
    chapters: mergedChapters,
    ...(nextExecutionPlans ? { executionPlans: nextExecutionPlans } : {}),
  };
}

/**
 * Merges a single on-demand chapter prose response into the cached workspace without touching
 * any other chapter. Refuses to merge across manuscript boundaries or overwrite a newer chapter
 * version with an older delayed response.
 */
export function mergeLoadedChapterIntoWorkspace(
  workspace: DirectorWorkspace,
  loaded: DirectorWorkspaceChapterProse,
): DirectorWorkspace {
  const workspaceManuscript = workspace.novel.activeManuscriptProjectId ?? workspace.revision?.activeManuscriptProjectId ?? null;
  if (workspaceManuscript !== (loaded.activeManuscriptProjectId ?? null)) {
    return workspace;
  }
  const index = workspace.chapters.findIndex((chapter) => chapter.id === loaded.id);
  if (index < 0) {
    return workspace;
  }

  const existing = workspace.chapters[index];
  if (
    isChapterProseResponseStaleForVersion(
      {
        updatedAt: existing.updatedAt,
        wordCount: existing.wordCount,
        contentHash: existing.contentHash,
      },
      {
        updatedAt: loaded.updatedAt,
        wordCount: loaded.wordCount,
        contentHash: loaded.contentHash,
      },
    )
  ) {
    return workspace;
  }

  const { activeManuscriptProjectId: _ignored, executionPlan, ...chapterFields } = loaded;
  const nextChapters = workspace.chapters.slice();
  nextChapters[index] = {
    ...workspace.chapters[index],
    ...chapterFields,
  };

  let nextExecutionPlans = workspace.executionPlans;
  if (executionPlan) {
    const existingPlans = workspace.executionPlans ?? [];
    const planIndex = existingPlans.findIndex((item) => item.id === loaded.id);
    const mergedPlan = {
      id: loaded.id,
      order: loaded.order,
      title: loaded.title,
      ...executionPlan,
    };
    nextExecutionPlans = planIndex >= 0
      ? existingPlans.map((item, idx) => (idx === planIndex ? mergedPlan : item))
      : [...existingPlans, mergedPlan];
  }

  return {
    ...workspace,
    chapters: nextChapters,
    ...(nextExecutionPlans ? { executionPlans: nextExecutionPlans } : {}),
  };
}

export interface ChapterEditionHydrationDecision {
  hydrate: boolean;
  reason: "editing" | "chapter_switched" | "follow_generation" | "unloaded_hydrated" | "keep_opened_edition";
}

/**
 * Guards `ChapterReader`'s opened edition state so:
 * - active inline edits are NEVER overwritten by incoming prose responses or background refreshes;
 * - an unloaded chapter silently hydrates once its prose finishes loading on demand;
 * - subsequent background saves on an already-loaded chapter stay non-intrusive (showing the "new content" notice).
 */
export function shouldHydrateChapterEdition(input: {
  currentEdition: WorkspaceChapter;
  incomingChapter: WorkspaceChapter;
  isEditing: boolean;
  followGeneration: boolean;
}): ChapterEditionHydrationDecision {
  if (input.isEditing) {
    return { hydrate: false, reason: "editing" };
  }
  if (input.currentEdition.id !== input.incomingChapter.id) {
    return { hydrate: true, reason: "chapter_switched" };
  }
  if (input.followGeneration) {
    return { hydrate: true, reason: "follow_generation" };
  }
  if (isChapterContentUnloaded(input.currentEdition) && !isChapterContentUnloaded(input.incomingChapter)) {
    return { hydrate: true, reason: "unloaded_hydrated" };
  }
  return { hydrate: false, reason: "keep_opened_edition" };
}
