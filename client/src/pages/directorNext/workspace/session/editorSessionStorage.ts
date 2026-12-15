import type { Selection, WorkspaceBook, WorkspaceChapter } from "../model";
import { findLatestReadableChapter, resolveSelection } from "../model";
import type { MinimalStorage } from "../editing/reviewDraftStorage";

const MAX_STORED_SCROLL_CHAPTERS = 60;
const MAX_STORED_SELECTION_CHAPTERS = 24;
const DEVICE_IDENTITY_KEY = "director_workspace_device:v1";
const TAB_IDENTITY_KEY = "director_workspace_tab:v1";

export interface EditorDeviceIdentity {
  deviceId: string;
  deviceLabel: string;
  tabId: string;
}

export interface EditorReturnOrigin {
  path: string;
  label?: string;
  savedAt: string;
}

export interface SavedProseSelectionAnchor {
  from: number;
  to: number;
  text: string;
  paragraphIndex: number;
  savedAt: string;
}

export interface SavedBookSessionRecord {
  schemaVersion: 1;
  novelId: string;
  activeManuscriptId: string | null;
  selection: Selection | null;
  chapterId: string | null;
  chapterOrder: number | null;
  scrollTopByChapter: Record<string, number>;
  selectionRangeByChapter: Record<string, SavedProseSelectionAnchor>;
  returnOrigin: EditorReturnOrigin | null;
  deviceId: string;
  deviceLabel: string;
  tabId: string;
  savedAt: string;
}

export interface SavedChapterDraftRecord {
  schemaVersion: 1;
  novelId: string;
  chapterId: string;
  chapterOrder: number;
  activeManuscriptId: string | null;
  title: string;
  content: string;
  cursorStart: number | null;
  cursorEnd: number | null;
  scrollTop: number | null;
  baseUpdatedAt: string;
  baseContentVersion: string | null;
  baseContentHash: string;
  deviceId: string;
  deviceLabel: string;
  tabId: string;
  savedAt: string;
}

export type ChapterDraftConflictKind =
  | "baseline_changed"
  | "manuscript_changed"
  | "other_tab_updated";

export type ReconciledChapterDraft =
  | { status: "none" }
  | { status: "restorable"; draft: SavedChapterDraftRecord }
  | {
    status: "conflict";
    kind: ChapterDraftConflictKind;
    draft: SavedChapterDraftRecord;
    serverTitle: string;
    serverContent: string;
  };

export type SaveChapterDraftResult =
  | {
    ok: true;
    savedAt: string;
    conflictFromOtherTab?: SavedChapterDraftRecord | null;
  }
  | {
    ok: false;
    error: string;
    copyableText: string;
  };

export type SaveBookSessionResult =
  | { ok: true; savedAt: string }
  | { ok: false; error: string };

let fallbackTabId: string | null = null;

function defaultLocalStorage(): MinimalStorage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function defaultSessionStorage(): MinimalStorage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function randomShortId(prefix: string): string {
  const randomPart = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID().replace(/-/g, "").slice(0, 10)
    : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  return `${prefix}_${randomPart}`;
}

function detectDefaultDeviceLabel(): string {
  if (typeof navigator === "undefined") return "";
  const ua = navigator.userAgent || "";
  if (/Electron/i.test(ua)) return "Desktop";
  if (/Edg\//i.test(ua)) return "Edge";
  if (/Chrome\//i.test(ua)) return "Chrome";
  if (/Firefox\//i.test(ua)) return "Firefox";
  if (/Safari\//i.test(ua)) return "Safari";
  return "";
}

export function getOrCreateEditorDeviceIdentity(
  localStorageRef: MinimalStorage | null = defaultLocalStorage(),
  sessionStorageRef: MinimalStorage | null = defaultSessionStorage(),
): EditorDeviceIdentity {
  let deviceId = "";
  let deviceLabel = "";
  if (localStorageRef) {
    try {
      const raw = localStorageRef.getItem(DEVICE_IDENTITY_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<{ deviceId: string; deviceLabel: string }>;
        if (typeof parsed.deviceId === "string" && parsed.deviceId.trim()) {
          deviceId = parsed.deviceId.trim();
        }
        if (typeof parsed.deviceLabel === "string" && parsed.deviceLabel.trim()) {
          deviceLabel = parsed.deviceLabel.trim();
        }
      }
    } catch {
      // Ignore malformed stored device metadata.
    }
  }
  if (!deviceId) {
    deviceId = randomShortId("dev");
  }
  if (!deviceLabel) {
    deviceLabel = detectDefaultDeviceLabel();
  }
  if (localStorageRef) {
    try {
      localStorageRef.setItem(DEVICE_IDENTITY_KEY, JSON.stringify({ deviceId, deviceLabel }));
    } catch {
      // Best-effort device persistence.
    }
  }

  let tabId = "";
  if (sessionStorageRef) {
    try {
      tabId = sessionStorageRef.getItem(TAB_IDENTITY_KEY)?.trim() ?? "";
    } catch {
      tabId = "";
    }
  }
  if (!tabId) {
    tabId = fallbackTabId ?? randomShortId("tab");
    fallbackTabId = tabId;
    if (sessionStorageRef) {
      try {
        sessionStorageRef.setItem(TAB_IDENTITY_KEY, tabId);
      } catch {
        // Ignore sessionStorage restrictions.
      }
    }
  }

  return { deviceId, deviceLabel, tabId };
}

/** Deterministic lightweight content fingerprint for draft baseline comparison. */
export function hashChapterProse(value: string | null | undefined): string {
  const text = value ?? "";
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `${text.length}:${(hash >>> 0).toString(16)}`;
}

export function buildBookSessionStorageKey(novelId: string): string {
  return `director_book_session:v1:${novelId}`;
}

export function buildChapterDraftStorageKey(
  novelId: string,
  chapterId: string,
  activeManuscriptId?: string | null,
): string {
  const scope = activeManuscriptId?.trim() || "default";
  return `director_chapter_draft:v1:${novelId}:${scope}:${chapterId}`;
}

export function buildChapterDraftConflictStorageKey(
  novelId: string,
  chapterId: string,
  tabId: string,
  activeManuscriptId?: string | null,
): string {
  const scope = activeManuscriptId?.trim() || "default";
  return `director_chapter_draft_conflict:v1:${novelId}:${scope}:${chapterId}:${tabId}`;
}

export function buildChapterDraftConflictIndexKey(
  novelId: string,
  chapterId: string,
  activeManuscriptId?: string | null,
): string {
  const scope = activeManuscriptId?.trim() || "default";
  return `director_chapter_draft_conflicts_idx:v1:${novelId}:${scope}:${chapterId}`;
}

function readConflictTabIds(
  novelId: string,
  chapterId: string,
  activeManuscriptId: string | null | undefined,
  storage: MinimalStorage,
): string[] {
  try {
    const raw = storage.getItem(buildChapterDraftConflictIndexKey(novelId, chapterId, activeManuscriptId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
  } catch {
    return [];
  }
}

function writeConflictTabIds(
  novelId: string,
  chapterId: string,
  activeManuscriptId: string | null | undefined,
  tabIds: readonly string[],
  storage: MinimalStorage,
): void {
  const indexKey = buildChapterDraftConflictIndexKey(novelId, chapterId, activeManuscriptId);
  const unique = Array.from(new Set(tabIds.filter(Boolean))).slice(-6);
  if (unique.length === 0) {
    storage.removeItem(indexKey);
    return;
  }
  storage.setItem(indexKey, JSON.stringify(unique));
}

export function saveChapterDraftConflictBackup(
  draft: SavedChapterDraftRecord,
  storage: MinimalStorage | null = defaultLocalStorage(),
): void {
  if (!storage || !draft.novelId || !draft.chapterId || !draft.tabId) return;
  const conflictKey = buildChapterDraftConflictStorageKey(
    draft.novelId,
    draft.chapterId,
    draft.tabId,
    draft.activeManuscriptId,
  );
  storage.setItem(conflictKey, JSON.stringify(draft));
  const existingIds = readConflictTabIds(draft.novelId, draft.chapterId, draft.activeManuscriptId, storage);
  writeConflictTabIds(draft.novelId, draft.chapterId, draft.activeManuscriptId, [...existingIds, draft.tabId], storage);
}

export function loadChapterDraftConflictsFromStorage(
  novelId: string,
  chapterId: string,
  activeManuscriptId?: string | null,
  storage: MinimalStorage | null = defaultLocalStorage(),
): SavedChapterDraftRecord[] {
  if (!storage || !novelId || !chapterId) return [];
  try {
    const tabIds = readConflictTabIds(novelId, chapterId, activeManuscriptId, storage);
    const records: SavedChapterDraftRecord[] = [];
    for (const tabId of tabIds) {
      const key = buildChapterDraftConflictStorageKey(novelId, chapterId, tabId, activeManuscriptId);
      const parsed = parseSavedChapterDraft(storage.getItem(key));
      if (parsed && parsed.novelId === novelId && parsed.chapterId === chapterId) {
        records.push(parsed);
      }
    }
    return records.sort((a, b) => (b.savedAt > a.savedAt ? 1 : b.savedAt < a.savedAt ? -1 : 0));
  } catch {
    return [];
  }
}

export function removeChapterDraftConflictForTab(
  novelId: string,
  chapterId: string,
  tabId: string,
  activeManuscriptId?: string | null,
  storage: MinimalStorage | null = defaultLocalStorage(),
): void {
  if (!storage || !novelId || !chapterId || !tabId) return;
  try {
    storage.removeItem(buildChapterDraftConflictStorageKey(novelId, chapterId, tabId, activeManuscriptId));
    const remaining = readConflictTabIds(novelId, chapterId, activeManuscriptId, storage).filter((id) => id !== tabId);
    writeConflictTabIds(novelId, chapterId, activeManuscriptId, remaining, storage);
  } catch {
    // Ignore storage cleanup failures.
  }
}

export function clearChapterDraftConflictsFromStorage(
  novelId: string,
  chapterId: string,
  activeManuscriptId?: string | null,
  storage: MinimalStorage | null = defaultLocalStorage(),
): void {
  if (!storage || !novelId || !chapterId) return;
  try {
    const tabIds = readConflictTabIds(novelId, chapterId, activeManuscriptId, storage);
    for (const tabId of tabIds) {
      storage.removeItem(buildChapterDraftConflictStorageKey(novelId, chapterId, tabId, activeManuscriptId));
    }
    storage.removeItem(buildChapterDraftConflictIndexKey(novelId, chapterId, activeManuscriptId));
  } catch {
    // Ignore storage cleanup failures.
  }
}

export function formatCopyableChapterDraft(input: {
  chapterOrder: number;
  title: string;
  content: string;
}): string {
  const titleLine = input.title.trim() || `第 ${input.chapterOrder} 章`;
  return `# 第 ${input.chapterOrder} 章 · ${titleLine}\n\n${input.content}`;
}

function capRecordEntries<T>(record: Record<string, T>, maxEntries: number): Record<string, T> {
  const keys = Object.keys(record);
  if (keys.length <= maxEntries) return record;
  const kept: Record<string, T> = {};
  for (const key of keys.slice(keys.length - maxEntries)) {
    kept[key] = record[key];
  }
  return kept;
}

export function parseSavedChapterDraft(raw: string | null): SavedChapterDraftRecord | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<SavedChapterDraftRecord>;
    if (
      !parsed
      || parsed.schemaVersion !== 1
      || typeof parsed.novelId !== "string"
      || typeof parsed.chapterId !== "string"
      || typeof parsed.chapterOrder !== "number"
      || typeof parsed.title !== "string"
      || typeof parsed.content !== "string"
      || typeof parsed.baseUpdatedAt !== "string"
      || typeof parsed.baseContentHash !== "string"
      || typeof parsed.savedAt !== "string"
    ) {
      return null;
    }
    return {
      schemaVersion: 1,
      novelId: parsed.novelId,
      chapterId: parsed.chapterId,
      chapterOrder: parsed.chapterOrder,
      activeManuscriptId: typeof parsed.activeManuscriptId === "string" ? parsed.activeManuscriptId : null,
      title: parsed.title,
      content: parsed.content,
      cursorStart: typeof parsed.cursorStart === "number" ? parsed.cursorStart : null,
      cursorEnd: typeof parsed.cursorEnd === "number" ? parsed.cursorEnd : null,
      scrollTop: typeof parsed.scrollTop === "number" ? parsed.scrollTop : null,
      baseUpdatedAt: parsed.baseUpdatedAt,
      baseContentVersion: typeof parsed.baseContentVersion === "string" ? parsed.baseContentVersion : null,
      baseContentHash: parsed.baseContentHash,
      deviceId: typeof parsed.deviceId === "string" ? parsed.deviceId : "unknown",
      deviceLabel: typeof parsed.deviceLabel === "string" && parsed.deviceLabel.trim() ? parsed.deviceLabel : "当前浏览器",
      tabId: typeof parsed.tabId === "string" ? parsed.tabId : "unknown",
      savedAt: parsed.savedAt,
    };
  } catch {
    return null;
  }
}

export function loadBookSessionFromStorage(
  novelId: string,
  storage: MinimalStorage | null = defaultLocalStorage(),
): SavedBookSessionRecord | null {
  if (!storage || !novelId) return null;
  try {
    const raw = storage.getItem(buildBookSessionStorageKey(novelId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedBookSessionRecord>;
    if (!parsed || parsed.schemaVersion !== 1 || parsed.novelId !== novelId || typeof parsed.savedAt !== "string") {
      return null;
    }
    return {
      schemaVersion: 1,
      novelId,
      activeManuscriptId: typeof parsed.activeManuscriptId === "string" ? parsed.activeManuscriptId : null,
      selection: parsed.selection && typeof parsed.selection === "object" ? parsed.selection : null,
      chapterId: typeof parsed.chapterId === "string" ? parsed.chapterId : null,
      chapterOrder: typeof parsed.chapterOrder === "number" ? parsed.chapterOrder : null,
      scrollTopByChapter: parsed.scrollTopByChapter && typeof parsed.scrollTopByChapter === "object"
        ? parsed.scrollTopByChapter
        : {},
      selectionRangeByChapter: parsed.selectionRangeByChapter && typeof parsed.selectionRangeByChapter === "object"
        ? parsed.selectionRangeByChapter
        : {},
      returnOrigin: parsed.returnOrigin && typeof parsed.returnOrigin === "object" && typeof parsed.returnOrigin.path === "string"
        ? parsed.returnOrigin
        : null,
      deviceId: typeof parsed.deviceId === "string" ? parsed.deviceId : "unknown",
      deviceLabel: typeof parsed.deviceLabel === "string" && parsed.deviceLabel.trim() ? parsed.deviceLabel : "当前浏览器",
      tabId: typeof parsed.tabId === "string" ? parsed.tabId : "unknown",
      savedAt: parsed.savedAt,
    };
  } catch {
    return null;
  }
}

export function saveBookSessionToStorage(
  record: SavedBookSessionRecord,
  storage: MinimalStorage | null = defaultLocalStorage(),
): SaveBookSessionResult {
  if (!storage) {
    return { ok: false, error: "当前浏览器环境无法写入本地会话存储。" };
  }
  const trimmed: SavedBookSessionRecord = {
    ...record,
    scrollTopByChapter: capRecordEntries(record.scrollTopByChapter, MAX_STORED_SCROLL_CHAPTERS),
    selectionRangeByChapter: capRecordEntries(record.selectionRangeByChapter, MAX_STORED_SELECTION_CHAPTERS),
  };
  try {
    storage.setItem(buildBookSessionStorageKey(record.novelId), JSON.stringify(trimmed));
    return { ok: true, savedAt: trimmed.savedAt };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "保存编辑现场失败。",
    };
  }
}

export function loadChapterDraftFromStorage(
  novelId: string,
  chapterId: string,
  activeManuscriptId?: string | null,
  storage: MinimalStorage | null = defaultLocalStorage(),
): SavedChapterDraftRecord | null {
  if (!storage || !novelId || !chapterId) return null;
  try {
    const primaryKey = buildChapterDraftStorageKey(novelId, chapterId, activeManuscriptId);
    const primary = parseSavedChapterDraft(storage.getItem(primaryKey));
    if (primary) return primary;

    // Fallback: if the book switched active manuscript, check default scope so we can preserve/surface it cleanly.
    if (activeManuscriptId) {
      const fallback = parseSavedChapterDraft(storage.getItem(buildChapterDraftStorageKey(novelId, chapterId, null)));
      if (fallback) return fallback;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveChapterDraftToStorage(
  draft: SavedChapterDraftRecord,
  options?: {
    lastKnownStoredSavedAt?: string | null;
    allowOverwriteOtherTab?: boolean;
    storage?: MinimalStorage | null;
  },
): SaveChapterDraftResult {
  const storage = options?.storage === undefined ? defaultLocalStorage() : options.storage;
  const copyableText = formatCopyableChapterDraft({
    chapterOrder: draft.chapterOrder,
    title: draft.title,
    content: draft.content,
  });
  if (!storage) {
    return {
      ok: false,
      error: "当前浏览器环境无法写入本地草稿存储。",
      copyableText,
    };
  }
  const key = buildChapterDraftStorageKey(draft.novelId, draft.chapterId, draft.activeManuscriptId);
  let conflictFromOtherTab: SavedChapterDraftRecord | null = null;
  try {
    const existing = parseSavedChapterDraft(storage.getItem(key));
    const hasUnacknowledgedOtherTabDraft = Boolean(
      existing
      && existing.tabId !== draft.tabId
      && (existing.title !== draft.title || existing.content !== draft.content)
      && !options?.allowOverwriteOtherTab,
    );
    if (hasUnacknowledgedOtherTabDraft && existing) {
      // Preserve the other tab's version separately so neither window ever loses edits,
      // even if this tab auto-saves again while the conflict banner is still open.
      conflictFromOtherTab = existing;
      saveChapterDraftConflictBackup(existing, storage);
    }
    if (options?.allowOverwriteOtherTab) {
      clearChapterDraftConflictsFromStorage(draft.novelId, draft.chapterId, draft.activeManuscriptId, storage);
    } else {
      // Remove any older conflict backup belonging to this same tab since `draft` supersedes it.
      removeChapterDraftConflictForTab(draft.novelId, draft.chapterId, draft.tabId, draft.activeManuscriptId, storage);
    }
    storage.setItem(key, JSON.stringify(draft));
    return {
      ok: true,
      savedAt: draft.savedAt,
      conflictFromOtherTab,
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "本地草稿写入失败。",
      copyableText,
    };
  }
}

export function clearChapterDraftFromStorage(
  novelId: string,
  chapterId: string,
  activeManuscriptId?: string | null,
  storage: MinimalStorage | null = defaultLocalStorage(),
  options?: { clearFallbackDefault?: boolean; onlyIfOwnedByTabId?: string; keepConflicts?: boolean },
): void {
  if (!storage || !novelId || !chapterId) return;
  try {
    const primaryKey = buildChapterDraftStorageKey(novelId, chapterId, activeManuscriptId);
    const existing = options?.onlyIfOwnedByTabId
      ? parseSavedChapterDraft(storage.getItem(primaryKey))
      : null;
    const canClearPrimary = !options?.onlyIfOwnedByTabId
      || !existing
      || existing.tabId === options.onlyIfOwnedByTabId;
    if (canClearPrimary) {
      storage.removeItem(primaryKey);
      if (options?.clearFallbackDefault && activeManuscriptId) {
        storage.removeItem(buildChapterDraftStorageKey(novelId, chapterId, null));
      }
    }
    if (options?.onlyIfOwnedByTabId) {
      removeChapterDraftConflictForTab(novelId, chapterId, options.onlyIfOwnedByTabId, activeManuscriptId, storage);
    }
    if (!options?.keepConflicts) {
      clearChapterDraftConflictsFromStorage(novelId, chapterId, activeManuscriptId, storage);
    }
  } catch {
    // Ignore storage cleanup failures.
  }
}

export function reconcileChapterDraft(
  savedDraft: SavedChapterDraftRecord | null,
  serverChapter: Pick<WorkspaceChapter, "id" | "order" | "title" | "content" | "updatedAt" | "contentVersion">,
  currentActiveManuscriptId: string | null = null,
): ReconciledChapterDraft {
  if (!savedDraft || savedDraft.chapterId !== serverChapter.id) {
    return { status: "none" };
  }
  const serverContent = serverChapter.content ?? "";
  if (savedDraft.title.trim() === serverChapter.title.trim() && savedDraft.content === serverContent) {
    return { status: "none" };
  }

  if ((savedDraft.activeManuscriptId ?? null) !== (currentActiveManuscriptId ?? null)) {
    return {
      status: "conflict",
      kind: "manuscript_changed",
      draft: savedDraft,
      serverTitle: serverChapter.title,
      serverContent,
    };
  }

  const serverHash = hashChapterProse(serverContent);
  const versionMatched = savedDraft.baseContentVersion && serverChapter.contentVersion
    ? savedDraft.baseContentVersion === serverChapter.contentVersion
    : savedDraft.baseUpdatedAt === serverChapter.updatedAt && savedDraft.baseContentHash === serverHash;

  if (versionMatched) {
    return { status: "restorable", draft: savedDraft };
  }

  return {
    status: "conflict",
    kind: "baseline_changed",
    draft: savedDraft,
    serverTitle: serverChapter.title,
    serverContent,
  };
}

/**
 * Unified initial chapter/asset locator shared across reader, editor, review, and character drawer (T05).
 */
export function resolveInitialWorkspaceSelection(input: {
  book: WorkspaceBook;
  preview?: boolean;
  explicitChapterId?: string | null;
  savedSession?: SavedBookSessionRecord | null;
  followSelection?: Selection | null;
}): Selection {
  const { book, preview = false, explicitChapterId, savedSession, followSelection } = input;
  if (explicitChapterId && book.chapters.some((row) => row.id === explicitChapterId)) {
    return { kind: "chapter", id: explicitChapterId };
  }
  if (followSelection) {
    return resolveSelection(followSelection, book);
  }
  const currentManuscriptId = book.revision?.activeManuscriptProjectId ?? null;
  if (
    !preview
    && savedSession
    && savedSession.novelId === book.novel.id
    && (savedSession.activeManuscriptId ?? null) === currentManuscriptId
  ) {
    if (savedSession.selection) {
      const resolved = resolveSelection(savedSession.selection, book);
      // Only trust saved selection if it actually survived resolution (not a stale/deleted ID).
      if (
        resolved.kind === savedSession.selection.kind
        && (!("id" in savedSession.selection) || ("id" in resolved && resolved.id === savedSession.selection.id))
      ) {
        return resolved;
      }
    }
    if (savedSession.chapterId && book.chapters.some((row) => row.id === savedSession.chapterId)) {
      return { kind: "chapter", id: savedSession.chapterId };
    }
  }
  if (!preview) {
    const latestWritten = findLatestReadableChapter(book.chapters);
    if (latestWritten) {
      return { kind: "chapter", id: latestWritten.id };
    }
  }
  return resolveSelection(null, book);
}
