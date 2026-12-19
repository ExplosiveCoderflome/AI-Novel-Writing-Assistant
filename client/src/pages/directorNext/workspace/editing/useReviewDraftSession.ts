import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { scopedBrowserKey } from "@/lib/demoSession";
import {
  buildReviewDraftStorageKey,
  clearReviewDraftFromStorage,
  hasPendingReviewDraftContent,
  loadReviewDraftFromStorage,
  mergeReviewDraftsForPersistence,
  reconcileSavedReviewDraft,
  resolveReviewReplacements,
  saveReviewDraftToStorage,
  type ReviewChapterBaseline,
  type ReviewReadingPosition,
  type SavedFindingResolution,
  type SaveReviewDraftResult,
  type StaleReviewDraftConflict,
} from "./reviewDraftStorage";
import { createReviewUndoEntry, pushReviewUndoEntry } from "./reviewUndoHistory";
import type { ReviewDraftSaveState } from "./ReviewDraftStatusBanner";

interface ReviewSessionOptions {
  novelId: string;
  scope: string;
  chapters: ReviewChapterBaseline[];
  firstChapterId: string;
  confirmedVersion?: string | null;
  pane: RefObject<HTMLElement | null>;
}

function readingPane(section: HTMLElement): HTMLElement {
  // At narrow widths the dialog body scrolls instead of the two columns.
  const view = section.ownerDocument?.defaultView;
  const overflowY = view?.getComputedStyle ? view.getComputedStyle(section).overflowY : "visible";
  return overflowY === "visible" && section.parentElement
    ? section.parentElement : section;
}

function capturePosition(section: HTMLElement, container: HTMLElement): ReviewReadingPosition | undefined {
  if (container.scrollTop <= 0) return undefined;
  const top = container.getBoundingClientRect().top;
  const paragraphs = section.querySelectorAll<HTMLElement>("[data-paragraph-key]");
  for (const paragraph of paragraphs) {
    const rect = paragraph.getBoundingClientRect();
    if (rect.bottom > top) {
      if (rect.top >= top + container.clientHeight) break;
      return { paragraph: paragraph.dataset.paragraphKey!, offset: Math.round(rect.top - top) };
    }
  }
  return undefined;
}

export function useReviewDraftSession({
  novelId, scope, chapters, firstChapterId, confirmedVersion, pane,
}: ReviewSessionOptions) {
  const storageKey = scopedBrowserKey(buildReviewDraftStorageKey(novelId, scope));
  const [session] = useState(() => {
    const cursor = { raw: null as string | null };
    const saved = loadReviewDraftFromStorage(storageKey, undefined, cursor);
    const restored = saved?.novelId === novelId && saved.scope === scope
      ? reconcileSavedReviewDraft(saved, chapters) : null;
    return { cursor, restored };
  });
  const { restored, cursor } = session;
  const [selected, setSelected] = useState(restored?.selectedChapterId ?? firstChapterId);
  const [focus, setFocus] = useState<number | "all">(restored?.selectedFinding ?? 0);
  const [drafts, setDrafts] = useState(restored?.compatibleDrafts ?? {});
  const [messages, setMessages] = useState(restored?.messages ?? {});
  const [findingResolutions, setFindingResolutions] = useState<Record<string, SavedFindingResolution>>(
    restored?.findingResolutions ?? {},
  );
  const [undoStack, setUndoStack] = useState(restored?.undoStack ?? []);
  const [staleConflicts, setStaleConflicts] = useState(restored?.staleConflicts ?? []);
  const [restoredChapterIds, setRestoredChapterIds] = useState(() => Object.keys(restored?.compatibleDrafts ?? {}));
  const positions = useRef(restored?.positions ?? {});
  const pending = useMemo(() => staleConflicts.length > 0
    || hasPendingReviewDraftContent(drafts, messages, chapters, findingResolutions),
  [drafts, messages, chapters, findingResolutions, staleConflicts]);
  const [confirmed, setConfirmed] = useState(() => pending ? null : confirmedVersion ?? null);
  const [saveState, setSaveState] = useState<ReviewDraftSaveState>(() =>
    restored && pending ? { status: "saved", savedAt: restored.savedAt } : { status: "idle" });
  const ended = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const dirty = useRef(false);
  const latest = useRef<(() => SaveReviewDraftResult) | null>(null);

  function endSession() {
    ended.current = true;
    dirty.current = false;
    window.clearTimeout(timer.current);
    clearReviewDraftFromStorage(storageKey, undefined, cursor);
  }

  const persistDraftNow = () => {
    window.clearTimeout(timer.current);
    const savedAt = new Date().toISOString();
    if (ended.current || confirmed) return { ok: true as const, savedAt };
    const baselines = Object.fromEntries(chapters.map((chapter) => [chapter.id, chapter.sourceHash]));
    const merged = mergeReviewDraftsForPersistence(drafts, staleConflicts, baselines);
    const result = saveReviewDraftToStorage(storageKey, {
      schemaVersion: 1, novelId, scope, savedAt, selectedChapterId: selected,
      selectedFinding: focus, ...merged, messages, findingResolutions,
      positions: positions.current,
      undoStack: pending ? undoStack : [],
      originalFields: Object.fromEntries(staleConflicts.filter((row) => row.originalFields)
        .map((row) => [row.chapterId, row.originalFields!])),
    }, chapters, undefined, cursor);
    dirty.current = !result.ok;
    return result;
  };

  function flush() {
    if (!dirty.current || !latest.current) return;
    const result = latest.current();
    if (!result.ok) setSaveState({ status: "error", ...result });
    else setSaveState(pending ? { status: "saved", savedAt: result.savedAt } : { status: "idle" });
  }

  // Flush even when a route change unmounts the review before the normal timer fires.
  useLayoutEffect(() => {
    const save = () => {
      if (dirty.current) latest.current?.();
    };
    const warn = (event: BeforeUnloadEvent) => {
      save();
      if (dirty.current) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      window.clearTimeout(timer.current);
      save();
    };
  }, []);

  const snapshot = useMemo(() => ({ drafts, messages, findingResolutions, staleConflicts, undoStack, selected, focus }),
    [drafts, messages, findingResolutions, staleConflicts, undoStack, selected, focus]);
  const previous = useRef(snapshot);
  useLayoutEffect(() => {
    latest.current = persistDraftNow;
    if (ended.current || confirmed) return;
    if (previous.current !== snapshot) {
      previous.current = snapshot;
      dirty.current = true;
      setSaveState(pending ? { status: "saving" } : { status: "idle" });
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(flush, 350);
    }
    const onVisibility = () => { if (document.visibilityState === "hidden") flush(); };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [snapshot, confirmed, pending]);

  useLayoutEffect(() => {
    const section = pane.current;
    if (confirmed || !section) return;
    const container = readingPane(section);
    const position = positions.current[selected];
    const target = position && Array.from(section.querySelectorAll<HTMLElement>("[data-paragraph-key]"))
      .find((row) => row.dataset.paragraphKey === position.paragraph);
    if (target) {
      container.scrollTop += target.getBoundingClientRect().top - container.getBoundingClientRect().top - position.offset;
    } else if (!position) {
      container.scrollTop = 0;
    }
    const track = () => {
      if (ended.current) return;
      const next = capturePosition(section, container);
      if (next) positions.current[selected] = next;
      else if (!container.scrollTop) delete positions.current[selected];
      else return;
      if (dirty.current) return;
      dirty.current = true;
      timer.current = window.setTimeout(() => { if (dirty.current) latest.current?.(); }, 350);
    };
    container.addEventListener("scroll", track);
    return () => container.removeEventListener("scroll", track);
  }, [selected, confirmed, pane]);

  function keepCurrent(chapterId: string) {
    setStaleConflicts((prev) => prev.filter((item) => item.chapterId !== chapterId));
  }
  function reapply(conflict: StaleReviewDraftConflict, choices: Record<string, string>) {
    const { chapterId, currentFields } = conflict;
    const replacements = resolveReviewReplacements(conflict, choices);
    if (!replacements || !chapters.some((row) => row.id === chapterId)) return;
    const nextFields = { ...currentFields, ...replacements };
    const entry = createReviewUndoEntry({ chapterId, currentFields, nextFields, kind: "reapply_stale_draft" });
    if (!entry) {
      keepCurrent(chapterId);
      return;
    }
    setUndoStack((prev) => pushReviewUndoEntry(prev, entry));
    setDrafts((prev) => ({ ...prev, [chapterId]: nextFields }));
    keepCurrent(chapterId);
    setSelected(chapterId);
    setFocus("all");
  }
  function clearRestored() {
    const ids = new Set(restoredChapterIds);
    setDrafts((prev) => Object.fromEntries(Object.entries(prev).filter(([id]) => !ids.has(id))));
    setUndoStack((prev) => prev.filter((entry) => !ids.has(entry.chapterId)));
    setFindingResolutions((prev) => Object.fromEntries(Object.entries(prev).filter(([key, entry]) =>
      entry.status !== "accepted" || !ids.has(key.slice(0, key.lastIndexOf(":"))))));
    setRestoredChapterIds([]);
  }
  return {
    selected, setSelected, focus, setFocus, drafts, setDrafts, messages, setMessages,
    findingResolutions, setFindingResolutions, undoStack, setUndoStack, setRestoredChapterIds,
    pending, confirmed, setConfirmed, saveState, setSaveState, persistDraftNow, endSession,
    hasConflicts: staleConflicts.length > 0,
    chapterInConflict: staleConflicts.some((row) => row.chapterId === selected),
    banner: {
      saveState, restoredCount: restoredChapterIds.length, staleConflicts,
      onKeepCurrentChapter: keepCurrent, onReapplyStaleDraft: reapply, onClearRestoredDrafts: clearRestored,
    },
  };
}
