import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isChapterContentUnloaded } from "@ai-novel/shared/types/director/workspaceStatus";
import type { WorkspaceChapter } from "../model";
import {
  buildChapterDraftStorageKey,
  clearChapterDraftFromStorage,
  getOrCreateEditorDeviceIdentity,
  hashChapterProse,
  loadChapterDraftFromStorage,
  parseSavedChapterDraft,
  reconcileChapterDraft,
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
  }) => {
    const state = latestStateRef.current;
    if (state.isPreview || !state.novelId) return;
    const currentEdition = snapshot?.edition ?? state.edition;
    if (isChapterContentUnloaded(currentEdition)) return;
    const nextTitle = snapshot?.title ?? state.draftTitle;
    const nextContent = snapshot?.content ?? state.draftContent;
    const isDirtyNow = nextTitle.trim() !== currentEdition.title.trim() || nextContent !== (currentEdition.content ?? "");
    if (!isDirtyNow) return;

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
    } else {
      setStorageError({
        error: result.error,
        copyableText: result.copyableText,
      });
    }
  }, [identity]);

  // Restore saved local draft on chapter mount or once editing becomes available (e.g. after live streaming finishes).
  const hydratedChapterRef = useRef<string | null>(null);
  useEffect(() => {
    if (isPreview || !novelId || !edition.id || isChapterContentUnloaded(edition)) return;
    const chapterKey = `${novelId}:${activeManuscriptId ?? "default"}:${edition.id}`;
    if (hydratedChapterRef.current === chapterKey) return;

    const saved = loadChapterDraftFromStorage(novelId, edition.id, activeManuscriptId);
    if (!saved) {
      hydratedChapterRef.current = chapterKey;
      return;
    }
    lastKnownStoredSavedAtRef.current = saved.savedAt;

    const reconciled = reconcileChapterDraft(saved, edition, activeManuscriptId);
    if (reconciled.status === "none") {
      hydratedChapterRef.current = chapterKey;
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
      setConflict(null);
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

  // Debounced auto-save while editing.
  useEffect(() => {
    if (isPreview || !isEditing || !dirty) return;
    const timer = window.setTimeout(() => {
      persistDraftNow();
    }, 350);
    return () => window.clearTimeout(timer);
  }, [dirty, draftContent, draftTitle, isEditing, isPreview, persistDraftNow]);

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
      lastKnownStoredSavedAtRef.current = incoming.savedAt;
      const state = latestStateRef.current;
      if (incoming.title === state.draftTitle && incoming.content === state.draftContent) return;
      setConflict({
        kind: "other_tab_updated",
        draft: incoming,
      });
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, [activeManuscriptId, edition.id, identity.tabId, isPreview, novelId]);

  const clearSavedDraft = useCallback((resolvedConflictDraft?: SavedChapterDraftRecord | null) => {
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
  }, [activeManuscriptId, conflict, edition.id, novelId]);

  const dismissConflictKeepingCurrent = useCallback((clearFallbackManuscriptDraft = false) => {
    if (clearFallbackManuscriptDraft && conflict?.kind === "manuscript_changed") {
      clearChapterDraftFromStorage(novelId, edition.id, conflict.draft.activeManuscriptId);
    }
    setConflict(null);
  }, [conflict, edition.id, novelId]);

  const updateCursor = useCallback((start: number | null, end: number | null) => {
    cursorRef.current = { start, end };
  }, []);

  return {
    conflict,
    storageError,
    savedMeta,
    clearSavedDraft,
    dismissConflictKeepingCurrent,
    persistDraftNow,
    updateCursor,
  };
}
