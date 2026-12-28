import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { normalizeChapterText } from "@ai-novel/shared/types/chapterEditor/document";
import { scopedBrowserKey } from "@/lib/demoSession";
import { acknowledgeChapterSave, receiveChapter, restoreChapterDraft, type ChapterDraft } from "./draftState";

/** Limit synchronous serialization, keeping the last usable backup on oversized edits. */
export const MAX_SESSION_DRAFT_CHARS = 500_000;
const DRAFT_PERSIST_DEBOUNCE_MS = 400;

/** Mounted once per chapter. Tab-scoped drafts survive refresh and in-app navigation. */
export function useChapterDraft(input: {
  novelId: string;
  chapter: { id: string; content?: string | null; updatedAt: string } | undefined;
  busy: boolean;
}) {
  const storageKey = scopedBrowserKey(`ai-novel:chapter-draft:v1:${input.novelId}:${input.chapter?.id}`);
  const content = useMemo(() => normalizeChapterText(input.chapter?.content), [input.chapter?.content]);
  const incoming = { content, updatedAt: input.chapter?.updatedAt ?? "" };
  const [restored, setRestored] = useState(false);
  const [storageError, setStorageError] = useState(false);
  const [draft, setDraft] = useState<ChapterDraft>(() => {
    const saved = { content: incoming.content, savedContent: incoming.content, savedUpdatedAt: incoming.updatedAt };
    try { return restoreChapterDraft(sessionStorage.getItem(storageKey), saved); } catch { return saved; }
  });
  const current = useRef(draft);
  const persistTimerRef = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null);
  const pendingPersistRef = useRef<{ key: string; draft: ChapterDraft } | null>(null);
  const isDirty = draft.content !== draft.savedContent;
  const hasExternalChange = incoming.updatedAt > draft.savedUpdatedAt && incoming.content !== draft.savedContent;

  const writeDraftToSession = useCallback((key: string, next: ChapterDraft) => {
    try {
      if (next.content === next.savedContent) {
        sessionStorage.removeItem(key);
        setStorageError(false);
        return;
      }
      if (next.content.length > MAX_SESSION_DRAFT_CHARS) {
        setStorageError(true);
        return;
      }
      sessionStorage.setItem(key, JSON.stringify({ version: 1, ...next }));
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }, []);

  const clearPersistTimer = useCallback(() => {
    if (persistTimerRef.current !== null) {
      globalThis.clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
  }, []);

  const flushPendingPersist = useCallback(() => {
    clearPersistTimer();
    const pending = pendingPersistRef.current;
    pendingPersistRef.current = null;
    if (pending) {
      writeDraftToSession(pending.key, pending.draft);
    }
  }, [clearPersistTimer, writeDraftToSession]);

  const publish = useCallback((next: ChapterDraft, options?: { immediatePersist?: boolean }) => {
    current.current = next;
    setDraft(next);
    if (options?.immediatePersist || next.content === next.savedContent) {
      clearPersistTimer();
      pendingPersistRef.current = null;
      writeDraftToSession(storageKey, next);
      return;
    }
    if (next.content.length > MAX_SESSION_DRAFT_CHARS) {
      flushPendingPersist();
      setStorageError(true);
      return;
    }
    pendingPersistRef.current = { key: storageKey, draft: next };
    clearPersistTimer();
    persistTimerRef.current = globalThis.setTimeout(() => {
      persistTimerRef.current = null;
      const latest = pendingPersistRef.current;
      pendingPersistRef.current = null;
      if (latest) {
        writeDraftToSession(latest.key, latest.draft);
      }
    }, DRAFT_PERSIST_DEBOUNCE_MS);
  }, [clearPersistTimer, flushPendingPersist, storageKey, writeDraftToSession]);

  const identityRef = useRef(storageKey);
  useEffect(() => {
    if (identityRef.current === storageKey) return;
    flushPendingPersist();
    identityRef.current = storageKey;
    const saved = { content: incoming.content, savedContent: incoming.content, savedUpdatedAt: incoming.updatedAt };
    try { publish(restoreChapterDraft(sessionStorage.getItem(storageKey), saved), { immediatePersist: true }); }
    catch { publish(saved, { immediatePersist: true }); }
  }, [flushPendingPersist, incoming.content, incoming.updatedAt, publish, storageKey]);

  useEffect(() => { setRestored(current.current.content !== current.current.savedContent); }, []);
  useEffect(() => {
    const next = receiveChapter(current.current, incoming, input.busy);
    if (next !== current.current) publish(next, { immediatePersist: true });
  }, [incoming.content, incoming.updatedAt, input.busy, publish]);
  useEffect(() => {
    if (!isDirty && !input.busy) return;
    const protect = (event: BeforeUnloadEvent) => {
      flushPendingPersist();
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, [flushPendingPersist, isDirty, input.busy]);
  useEffect(() => () => flushPendingPersist(), [flushPendingPersist]);

  return {
    contentDraft: draft.content,
    savedContent: draft.savedContent,
    savedUpdatedAt: draft.savedUpdatedAt,
    isDirty, hasExternalChange, restored, storageError,
    setContentDraft: (content: string) => publish({ ...current.current, content }),
    acknowledgeSave: (expectedDraftContent: string, saved: { content?: string | null; updatedAt: string }) => {
      publish(
        acknowledgeChapterSave(current.current, expectedDraftContent, { content: normalizeChapterText(saved.content), updatedAt: saved.updatedAt }),
        { immediatePersist: true },
      );
      setRestored(false);
    },
    /** Drop unsaved edits and any pending backup so an unmount flush cannot restore them. */
    discardDraft: () => {
      publish({ ...current.current, content: current.current.savedContent }, { immediatePersist: true });
      setRestored(false);
    },
    loadSavedVersion: () => {
      publish({ content: incoming.content, savedContent: incoming.content, savedUpdatedAt: incoming.updatedAt }, { immediatePersist: true });
      setRestored(false);
    },
  };
}
