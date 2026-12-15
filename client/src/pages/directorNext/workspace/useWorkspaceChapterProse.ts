import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { ApiResponse } from "@ai-novel/shared/types/api";
import { isChapterContentUnloaded } from "@ai-novel/shared/types/director/workspaceStatus";
import {
  getDirectorWorkspaceChapter,
  type DirectorWorkspace,
} from "@/api/directorNext";
import { i18n as uiI18n } from "@/i18n";
import type { WorkspaceChapter } from "./model";
import {
  mergeLoadedChapterIntoWorkspace,
  shouldApplyChapterProseResponse,
} from "./chapterProseLoader";

type ChapterProseErrorState =
  | {
    chapterId: string;
    kind: "key";
    key: "chapterProseLoadDefaultError" | "chapterProseStaleVersion" | "chapterProseManuscriptChanged";
  }
  | {
    chapterId: string;
    kind: "raw";
    message: string;
  };

export interface WorkspaceChapterProseState {
  loading: boolean;
  error: string | null;
  reloadChapterProse: (targetChapterId?: string) => Promise<WorkspaceChapter | null>;
}

/**
 * Loads the active chapter's prose on demand when the workspace runs in summary mode,
 * with monotonic request sequencing + AbortController to prevent stale-response overwrites.
 */
export function useWorkspaceChapterProse(input: {
  novelId: string;
  activeManuscriptProjectId: string | null;
  chapter: WorkspaceChapter | null;
  preview: boolean;
  loadChapterProse?: typeof getDirectorWorkspaceChapter;
}): WorkspaceChapterProseState {
  const {
    novelId,
    activeManuscriptProjectId,
    chapter,
    preview,
    loadChapterProse = getDirectorWorkspaceChapter,
  } = input;
  const queryClient = useQueryClient();
  const [loadingChapterId, setLoadingChapterId] = useState<string | null>(null);
  const [errorState, setErrorState] = useState<ChapterProseErrorState | null>(null);

  const requestSeqRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const guardRef = useRef({
    novelId,
    activeManuscriptProjectId,
    selectedChapterId: chapter?.id ?? null,
    selectedChapterUpdatedAt: chapter?.updatedAt ?? null,
    selectedChapterWordCount: chapter?.wordCount ?? null,
    selectedChapterContentHash: chapter?.contentHash ?? null,
  });
  guardRef.current = {
    novelId,
    activeManuscriptProjectId,
    selectedChapterId: chapter?.id ?? null,
    selectedChapterUpdatedAt: chapter?.updatedAt ?? null,
    selectedChapterWordCount: chapter?.wordCount ?? null,
    selectedChapterContentHash: chapter?.contentHash ?? null,
  };

  const chapterId = chapter?.id ?? null;
  const chapterVersionKey = chapter
    ? `${chapter.updatedAt}:${chapter.wordCount}:${chapter.contentVersion ?? ""}`
    : "";
  const needsLoad = !preview && Boolean(novelId && chapter && isChapterContentUnloaded(chapter));

  const fetchChapter = useCallback(async (targetChapterId: string): Promise<WorkspaceChapter | null> => {
    if (preview || !novelId || !targetChapterId) return null;

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const requestSeq = requestSeqRef.current + 1;
    requestSeqRef.current = requestSeq;
    const expectedManuscriptProjectId = guardRef.current.activeManuscriptProjectId;

    setLoadingChapterId(targetChapterId);
    setErrorState((prev) => (prev?.chapterId === targetChapterId ? null : prev));

    try {
      const response = await loadChapterProse(novelId, targetChapterId, controller.signal);
      const loaded = response.data;
      if (!loaded) {
        if (controller.signal.aborted || requestSeqRef.current !== requestSeq) {
          return null;
        }
        if (response.error?.trim()) {
          throw new Error(response.error.trim());
        }
        setLoadingChapterId((current) => (current === targetChapterId ? null : current));
        setErrorState({
          chapterId: targetChapterId,
          kind: "key",
          key: "chapterProseLoadDefaultError",
        });
        return null;
      }

      const decision = shouldApplyChapterProseResponse(
        {
          activeRequestSeq: requestSeqRef.current,
          novelId: guardRef.current.novelId,
          activeManuscriptProjectId: guardRef.current.activeManuscriptProjectId,
          selectedChapterId: guardRef.current.selectedChapterId,
          selectedChapterUpdatedAt: guardRef.current.selectedChapterUpdatedAt,
          selectedChapterWordCount: guardRef.current.selectedChapterWordCount,
          selectedChapterContentHash: guardRef.current.selectedChapterContentHash,
        },
        {
          requestSeq,
          novelId,
          expectedManuscriptProjectId,
          chapterId: targetChapterId,
          responseManuscriptProjectId: loaded.activeManuscriptProjectId ?? null,
          responseUpdatedAt: loaded.updatedAt,
          responseWordCount: loaded.wordCount,
          responseContentHash: loaded.contentHash,
        },
      );

      if (!decision.applyToCache) {
        const isStillActiveRequest = requestSeqRef.current === requestSeq
          && guardRef.current.novelId === novelId
          && guardRef.current.selectedChapterId === targetChapterId
          && (guardRef.current.activeManuscriptProjectId ?? null) === (expectedManuscriptProjectId ?? null);
        if (isStillActiveRequest && (decision.reason === "stale_version" || decision.reason === "manuscript_changed")) {
          setLoadingChapterId((current) => (current === targetChapterId ? null : current));
          setErrorState({
            chapterId: targetChapterId,
            kind: "key",
            key: decision.reason === "stale_version"
              ? "chapterProseStaleVersion"
              : "chapterProseManuscriptChanged",
          });
        }
        return null;
      }

      queryClient.setQueryData<ApiResponse<DirectorWorkspace>>(
        ["directorBookWorkspace", novelId],
        (prev) => {
          if (!prev?.data) return prev;
          return {
            ...prev,
            data: mergeLoadedChapterIntoWorkspace(prev.data, loaded),
          };
        },
      );

      setLoadingChapterId((current) => (current === targetChapterId ? null : current));
      setErrorState((prev) => (prev?.chapterId === targetChapterId ? null : prev));

      const { activeManuscriptProjectId: _ignored, ...chapterFields } = loaded;
      return chapterFields;
    } catch (error) {
      if (controller.signal.aborted || requestSeqRef.current !== requestSeq) {
        return null;
      }
      setLoadingChapterId((current) => (current === targetChapterId ? null : current));
      setErrorState(
        error instanceof Error && error.message.trim()
          ? { chapterId: targetChapterId, kind: "raw", message: error.message }
          : { chapterId: targetChapterId, kind: "key", key: "chapterProseLoadDefaultError" },
      );
      return null;
    }
  }, [loadChapterProse, novelId, preview, queryClient]);

  useEffect(() => {
    if (!needsLoad || !chapterId) {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      setLoadingChapterId(null);
      return;
    }
    void fetchChapter(chapterId);
    return () => {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
    };
  }, [chapterId, chapterVersionKey, needsLoad, activeManuscriptProjectId, fetchChapter]);

  const reloadChapterProse = useCallback(async (targetChapterId?: string) => {
    const id = targetChapterId ?? guardRef.current.selectedChapterId;
    if (!id) return null;
    return fetchChapter(id);
  }, [fetchChapter]);

  const error = chapterId && errorState?.chapterId === chapterId
    ? errorState.kind === "key"
      ? uiI18n.t(`editorSession.${errorState.key}`, { ns: "directorNext" })
      : errorState.message
    : null;

  return {
    loading: Boolean(chapterId && loadingChapterId === chapterId),
    error,
    reloadChapterProse,
  };
}
