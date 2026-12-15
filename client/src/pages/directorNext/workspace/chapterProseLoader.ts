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
}

export interface ChapterProseResponseContext {
  requestSeq: number;
  novelId: string;
  expectedManuscriptProjectId: string | null;
  chapterId: string;
  responseManuscriptProjectId: string | null;
}

export interface ChapterProseGuardDecision {
  applyToCache: boolean;
  reason: "ok" | "novel_changed" | "manuscript_changed" | "stale_request" | "chapter_changed";
}

/**
 * Prevents delayed or out-of-order single-chapter prose responses from overwriting
 * another chapter, another book, or another manuscript version.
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
  let reusedAny = false;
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
      reusedAny = true;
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

  if (!reusedAny) return incoming;
  return {
    ...incoming,
    chapters: mergedChapters,
  };
}

/**
 * Merges a single on-demand chapter prose response into the cached workspace without touching
 * any other chapter. Refuses to merge across manuscript boundaries.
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
