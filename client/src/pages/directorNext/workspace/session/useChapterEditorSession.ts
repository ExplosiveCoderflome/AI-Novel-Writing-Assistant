import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isChapterContentUnloaded } from "@ai-novel/shared/types/director/workspaceStatus";
import type { WorkspaceChapter } from "../model";
import {
  buildChapterDraftStorageKey,
  clearChapterDraftConflictsFromStorage,
  clearChapterDraftFromStorage,
  getOrCreateEditorDeviceIdentity,
  hashChapterProse,
  loadChapterDraftConflictsFromStorage,
  loadChapterDraftFromStorage,
  parseSavedChapterDraft,
  reconcileChapterDraft,
  saveChapterDraftConflictBackup,
  saveChapterDraftToStorage,
  type ChapterDraftConflictKind,
  type SavedChapterDraftRecord,
} from "./editorSessionStorage";

export interface ChapterDraftConflictState {
  kind: ChapterDraftConflictKind;
  draft: SavedChapterDraftRecord;
}

export interface ChapterDraftStorageErrorState {
  error: string;
  copyableText: string;
}

export interface ChapterDraftSavedMeta {
  deviceLabel: string;
  savedAt: string;
  restored: boolean;
}

export function useChapterEditorSession(input: {
  novelId: string;
  activeManuscriptId?: string | null;
  edition: WorkspaceChapter;
  isPreview: boolean;
  canInlineEdit: boolean;
  isLocked: boolean;
  isWriting: boolean;
  isEditing: boolean;
  dirty: boolean;
  draftTitle: string;
  draftContent: string;
  onRestoreDraft: (draft: SavedChapterDraftRecord) => void;
}) {
  const {
    novelId,
    activeManuscriptId = null,
    edition,
    isPreview,
    canInlineEdit,
    isLocked,
    isWriting,
    isEditing,
    dirty,
    draftTitle,
    draftContent,
    onRestoreDraft,
  } = input;

  const identity = useMemo(() => getOrCreateEditorDeviceIdentity(), []);
  const [conflict, setConflict] = useState<ChapterDraftConflictState | null>(null);
  const [storageError, setStorageError] = useState<ChapterDraftStorageErrorState | null>(null);
  const [savedMeta, setSavedMeta] = useState<ChapterDraftSavedMeta | null>(null);
  const lastKnownStoredSavedAtRef = useRef<string | null>(null);
  const cursorRef = useRef<{ start: number | null; end: number | null }>({ start: null, end: null });
  const latestStateRef = useRef({
    isEditing,
    dirty,
    draftTitle,
    draftContent,
    edition,
    activeManuscriptId,
    isPreview,
    novelId,
  });
  latestStateRef.current = {
    isEditing,
    dirty,
    draftTitle,
    draftContent,
    edition,
    activeManuscriptId,
    isPreview,
    novelId,
  };

  const persistDraftNow = useCallback((snapshot?: {
    title: string;
    content: string;
    edition: WorkspaceChapter;
  }, options?: { allowOverwriteOtherTab?: boolean }): { ok: true } | { ok: false; error: string; copyableText: string } => {
    const state = latestStateRef.current;
    if (state.isPreview || !state.novelId) return { ok: true };
    const currentEdition = snapshot?.edition ?? state.edition;
    if (isChapterContentUnloaded(currentEdition)) return { ok: true };
    const nextTitle = snapshot?.title ?? state.draftTitle;
    const nextContent = snapshot?.content ?? state.draftContent;
    const isDirtyNow = nextTitle.trim() !== currentEdition.title.trim() || nextContent !== (currentEdition.content ?? "");
    if (!isDirtyNow) return { ok: true };

    const now = new Date().toISOString();
    const record: SavedChapterDraftRecord = {
      schemaVersion: 1,
      novelId: state.novelId,
      chapterId: currentEdition.id,
      chapterOrder: currentEdition.order,
      activeManuscriptId: state.activeManuscriptId,
      title: nextTitle,
      content: nextContent,
      cursorStart: cursorRef.current.start,
      cursorEnd: cursorRef.current.end,
      scrollTop: null,
      baseUpdatedAt: currentEdition.updatedAt,
      baseContentVersion: currentEdition.contentVersion ?? null,
      baseContentHash: hashChapterProse(currentEdition.content ?? ""),
      deviceId: identity.deviceId,
      deviceLabel: identity.deviceLabel,
      tabId: identity.tabId,
      savedAt: now,
    };
    const result = saveChapterDraftToStorage(record, {
      lastKnownStoredSavedAt: lastKnownStoredSavedAtRef.current,
      allowOverwriteOtherTab: options?.allowOverwriteOtherTab,
    });
    if (result.ok) {
      lastKnownStoredSavedAtRef.current = result.savedAt;
      setStorageError(null);
      setSavedMeta((prev) => ({
        deviceLabel: identity.deviceLabel,
        savedAt: result.savedAt,
        restored: prev?.restored ?? false,
      }));
      if (result.conflictFromOtherTab) {
        setConflict({
          kind: "other_tab_updated",
          draft: result.conflictFromOtherTab,
        });
      }
      return { ok: true };
    } else {
      setStorageError({
        error: result.error,
        copyableText: result.copyableText,
      });
      return {
        ok: false,
        error: result.error,
        copyableText: result.copyableText,
      };
    }
  }, [identity]);

  // Restore saved local draft on chapter mount or once editing becomes available (e.g. after live streaming finishes).
  const hydratedChapterRef = useRef<string | null>(null);
  useEffect(() => {
    if (isPreview || !novelId || !edition.id || isChapterContentUnloaded(edition)) return;
    const chapterKey = `${novelId}:${activeManuscriptId ?? "default"}:${edition.id}`;
    if (hydratedChapterRef.current === chapterKey) return;

    const saved = loadChapterDraftFromStorage(novelId, edition.id, activeManuscriptId);
    const preservedConflicts = loadChapterDraftConflictsFromStorage(novelId, edition.id, activeManuscriptId);
    if (!saved && preservedConflicts.length === 0) {
      hydratedChapterRef.current = chapterKey;
      return;
    }
    if (saved) {
      lastKnownStoredSavedAtRef.current = saved.savedAt;
    }

    const reconciled = saved
      ? reconcileChapterDraft(saved, edition, activeManuscriptId)
      : { status: "none" as const };
    const distinctOtherTabDraft = preservedConflicts.find((candidate) => (
      (!saved || candidate.title !== saved.title || candidate.content !== saved.content)
      && (candidate.title.trim() !== edition.title.trim() || candidate.content !== (edition.content ?? ""))
    )) ?? null;

    if (reconciled.status === "none") {
      hydratedChapterRef.current = chapterKey;
      if (distinctOtherTabDraft) {
        setConflict({
          kind: "other_tab_updated",
          draft: distinctOtherTabDraft,
        });
      }
      return;
    }
    if (reconciled.status === "restorable") {
      if (!canInlineEdit || isLocked || isWriting) {
        // Defer hydration until editing is permitted so the saved draft is neither skipped nor silently overwritten.
        return;
      }
      hydratedChapterRef.current = chapterKey;
      setSavedMeta({
        deviceLabel: reconciled.draft.deviceLabel,
        savedAt: reconciled.draft.savedAt,
        restored: true,
      });
      setConflict(distinctOtherTabDraft ? { kind: "other_tab_updated", draft: distinctOtherTabDraft } : null);
      onRestoreDraft(reconciled.draft);
      return;
    }
    if (reconciled.status === "conflict") {
      hydratedChapterRef.current = chapterKey;
      setConflict({
        kind: reconciled.kind,
        draft: reconciled.draft,
      });
    }
  }, [activeManuscriptId, canInlineEdit, edition, isLocked, isPreview, isWriting, novelId, onRestoreDraft]);

  // Debounced auto-save while editing; if author undoes all edits back to server baseline,
  // remove this tab's stale local draft so exiting & reopening does not resurrect undone text.
  useEffect(() => {
    if (isPreview || !isEditing) return;
    if (!dirty) {
      clearChapterDraftFromStorage(novelId, edition.id, activeManuscriptId, undefined, {
        onlyIfOwnedByTabId: identity.tabId,
        keepConflicts: true,
      });
      setSavedMeta(null);
      return;
    }
    const timer = window.setTimeout(() => {
      persistDraftNow();
    }, 350);
    return () => window.clearTimeout(timer);
  }, [activeManuscriptId, dirty, draftContent, draftTitle, edition.id, identity.tabId, isEditing, isPreview, novelId, persistDraftNow]);

  // Flush unsaved edits synchronously when switching chapters or unmounting.
  useEffect(() => () => {
    const state = latestStateRef.current;
    if (!state.isPreview && state.isEditing && state.dirty) {
      persistDraftNow();
    }
  }, [persistDraftNow]);

  // Detect dual-window / cross-tab updates without clobbering either tab's edits.
  useEffect(() => {
    if (isPreview || typeof window === "undefined") return;
    const watchedKey = buildChapterDraftStorageKey(novelId, edition.id, activeManuscriptId);
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== watchedKey || !event.newValue) return;
      const incoming = parseSavedChapterDraft(event.newValue);
      if (!incoming || incoming.tabId === identity.tabId) return;
      const state = latestStateRef.current;
      if (incoming.title === state.draftTitle && incoming.content === state.draftContent) return;
      // Preserve both the incoming other-tab draft and our own local edits separately so
      // neither window's auto-save or a browser refresh can discard the other version.
      saveChapterDraftConflictBackup(incoming);
      setConflict({
        kind: "other_tab_updated",
        draft: incoming,
      });
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, [activeManuscriptId, edition.id, identity.tabId, isPreview, novelId]);

  const clearSavedDraft = useCallback((
    resolvedConflictDraft?: SavedChapterDraftRecord | null,
    options?: { clearOtherTabConflicts?: boolean },
  ) => {
    const clearAllConflicts = Boolean(options?.clearOtherTabConflicts || resolvedConflictDraft);
    if (clearAllConflicts) {
      const clearFallbackDefault = Boolean(
        resolvedConflictDraft
          && activeManuscriptId
          && (resolvedConflictDraft.activeManuscriptId ?? null) !== activeManuscriptId,
      );
      clearChapterDraftFromStorage(novelId, edition.id, activeManuscriptId, undefined, {
        clearFallbackDefault: clearFallbackDefault || Boolean(conflict?.kind === "manuscript_changed"),
      });
      if (resolvedConflictDraft && (resolvedConflictDraft.activeManuscriptId ?? null) !== (activeManuscriptId ?? null)) {
        clearChapterDraftFromStorage(novelId, edition.id, resolvedConflictDraft.activeManuscriptId);
      } else if (conflict?.kind === "manuscript_changed") {
        clearChapterDraftFromStorage(novelId, edition.id, conflict.draft.activeManuscriptId);
      }
      lastKnownStoredSavedAtRef.current = null;
      setConflict(null);
      setStorageError(null);
      setSavedMeta(null);
      return;
    }

    clearChapterDraftFromStorage(novelId, edition.id, activeManuscriptId, undefined, {
      onlyIfOwnedByTabId: identity.tabId,
      keepConflicts: true,
    });
    lastKnownStoredSavedAtRef.current = null;
    setConflict((prev) => {
      if (!prev) return null;
      if (prev.kind === "other_tab_updated" || prev.kind === "manuscript_changed") {
        return prev;
      }
      if (prev.kind === "baseline_changed" && prev.draft.tabId !== identity.tabId) {
        return prev;
      }
      return null;
    });
    setStorageError(null);
    setSavedMeta(null);
  }, [activeManuscriptId, conflict, edition.id, identity.tabId, novelId]);

  const dismissConflictKeepingCurrent = useCallback((clearFallbackManuscriptDraft = false) => {
    if (clearFallbackManuscriptDraft && conflict?.kind === "manuscript_changed") {
      clearChapterDraftFromStorage(novelId, edition.id, conflict.draft.activeManuscriptId);
    }
    if (conflict?.kind === "other_tab_updated") {
      clearChapterDraftConflictsFromStorage(novelId, edition.id, activeManuscriptId);
      lastKnownStoredSavedAtRef.current = conflict.draft.savedAt;
    }
    setConflict(null);
  }, [activeManuscriptId, conflict, edition.id, novelId]);

  const updateCursor = useCallback((start: number | null, end: number | null) => {
    cursorRef.current = { start, end };
  }, []);

  const getCursor = useCallback((): { start: number; end: number } | null => {
    const { start, end } = cursorRef.current;
    if (typeof start !== "number") return null;
    return { start, end: typeof end === "number" ? end : start };
  }, []);

  return {
    conflict,
    storageError,
    savedMeta,
    clearSavedDraft,
    dismissConflictKeepingCurrent,
    persistDraftNow,
    updateCursor,
    getCursor,
  };
}
