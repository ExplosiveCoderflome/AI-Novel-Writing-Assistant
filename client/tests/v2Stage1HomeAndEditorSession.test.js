import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

let mod;
let bundlePath;

test.before(async () => {
  const root = fileURLToPath(new URL("../", import.meta.url));
  bundlePath = path.join(root, "tests", `.v2-stage1-t04-t05-${process.pid}-${Date.now()}.mjs`);
  const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
  await build({
    stdin: {
      resolveDir: root,
      loader: "ts",
      contents: `
export { setLocale } from './src/i18n';
export {
  buildHomeAssetHealthItems,
  buildHomeAttentionItems,
  buildHomeMetrics,
  buildHomeNextAction,
  getHomeNovelActionHref,
} from './src/pages/home/homeViewModel';
export { findLatestReadableChapter } from './src/pages/directorNext/workspace/model';
export {
  buildChapterDraftConflictStorageKey,
  clearChapterDraftConflictsFromStorage,
  clearChapterDraftFromStorage,
  hashChapterProse,
  loadBookSessionFromStorage,
  loadChapterDraftConflictsFromStorage,
  loadChapterDraftFromStorage,
  reconcileChapterDraft,
  resolveInitialWorkspaceSelection,
  saveBookSessionToStorage,
  saveChapterDraftConflictBackup,
  saveChapterDraftToStorage,
} from './src/pages/directorNext/workspace/session/editorSessionStorage';
export { useChapterEditorSession } from './src/pages/directorNext/workspace/session/useChapterEditorSession';
`,
    },
    bundle: true,
    platform: "node",
    format: "esm",
    packages: "external",
    outfile: bundlePath,
    alias: { "@": path.join(root, "src") },
    define: { "import.meta.env": "{}" },
    logLevel: "silent",
  });
  mod = await import(pathToFileURL(bundlePath).href);
});

test.after(() => {
  if (bundlePath && fs.existsSync(bundlePath)) {
    fs.unlinkSync(bundlePath);
  }
});

function createMemoryStorage(options = {}) {
  const map = new Map();
  return {
    map,
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      if (options.failWrite) {
        throw new Error("QuotaExceededError: localStorage full");
      }
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
  };
}

test("T04 client view model uses full-shelf summary and distinguishes all 4 attention states", async () => {
  const {
    setLocale,
    buildHomeAssetHealthItems,
    buildHomeAttentionItems,
    buildHomeMetrics,
    buildHomeNextAction,
    getHomeNovelActionHref,
  } = mod;

  await setLocale("zh-CN");
  const recoveryBook = {
    id: "book-13",
    title: "第十三本",
    status: "draft",
    narrativeForm: "long_novel",
    directorVersion: "v2",
    workspaceSourceRoute: "/lab/director/book-13",
    attentionCategory: "waiting_recovery",
    bookProgress: {
      writtenChapters: 12,
      targetChapters: 100,
      latestWrittenChapterId: "ch-12",
      latestWrittenChapterOrder: 12,
      director: { runId: "r-13", status: "paused", pauseKind: "manual_recovery", pauseReason: "execution_retry_budget_exhausted" },
    },
    _count: { chapters: 12, characters: 4 },
    createdAt: "2026-12-15T00:00:00Z",
    updatedAt: "2026-12-15T00:00:00Z",
  };
  const manualPausedBook = {
    ...recoveryBook,
    id: "book-14",
    title: "第十四本",
    workspaceSourceRoute: "/lab/director/book-14",
    attentionCategory: "manual_paused",
    bookProgress: {
      ...recoveryBook.bookProgress,
      director: { runId: "r-14", status: "paused", pauseKind: "manual_recovery", pauseReason: "user_requested_pause" },
    },
  };
  const confirmBook = {
    ...recoveryBook,
    id: "book-15",
    title: "第十五本",
    workspaceSourceRoute: "/lab/director/book-15",
    attentionCategory: "waiting_confirmation",
    bookProgress: {
      ...recoveryBook.bookProgress,
      director: { runId: "r-15", status: "waiting_gate" },
    },
  };
  const failedBook = {
    ...recoveryBook,
    id: "book-16",
    title: "第十六本",
    workspaceSourceRoute: "/lab/director/book-16",
    attentionCategory: "failed",
    bookProgress: {
      ...recoveryBook.bookProgress,
      director: { runId: "r-16", status: "failed" },
    },
  };

  const summary = {
    totalNovels: 16,
    runningCount: 1,
    attentionCount: 4,
    waitingConfirmationCount: 1,
    manualPausedCount: 1,
    waitingRecoveryCount: 1,
    failedCount: 1,
    readyToWriteCount: 2,
    totalWrittenChapters: 240,
    worldBoundCount: 10,
    totalCharacters: 64,
    averageResourceReadyScore: 82,
  };

  const metrics = buildHomeMetrics({ novels: [recoveryBook], summary });
  assert.equal(metrics.find((m) => m.id === "attention")?.value, 4);
  assert.match(metrics.find((m) => m.id === "attention")?.hint ?? "", /待确认 1.*主动暂停 1.*待恢复 1.*失败 1/);
  assert.equal(metrics.find((m) => m.id === "chapters")?.value, 240);

  const health = buildHomeAssetHealthItems([recoveryBook], summary);
  assert.equal(health.find((h) => h.id === "world")?.value, "10/16");
  assert.equal(health.find((h) => h.id === "characters")?.value, "64");

  const nextRecovery = buildHomeNextAction(recoveryBook);
  assert.equal(nextRecovery.eyebrow, "待恢复");
  assert.equal(nextRecovery.tone, "danger");

  const nextManualPaused = buildHomeNextAction(manualPausedBook);
  assert.equal(nextManualPaused.eyebrow, "主动暂停");
  assert.match(nextManualPaused.reason, /不会自动恢复/);

  const queue = buildHomeAttentionItems([manualPausedBook, confirmBook, failedBook], recoveryBook.id);
  assert.deepEqual(
    queue.map((item) => [item.id, item.category, item.categoryLabel]),
    [
      ["book-14", "manual_paused", "主动暂停"],
      ["book-15", "waiting_confirmation", "待确认"],
      ["book-16", "failed", "失败"],
    ],
  );

  const href = getHomeNovelActionHref(recoveryBook);
  assert.equal(href, "/lab/director/book-13");
  assert.ok(!href.includes("directorTaskId"));
});

test("T04 fallback opens latest written chapter when no review or saved session exists (while preview stays on ch 1)", () => {
  const { findLatestReadableChapter, resolveInitialWorkspaceSelection } = mod;
  const book = {
    novel: { id: "book-latest" },
    chapters: [
      { id: "ch-1", order: 1, content: "第一章" },
      { id: "ch-2", order: 2, content: "第二章" },
      { id: "ch-3", order: 3, content: "第三章最新" },
      { id: "ch-4", order: 4, content: "   \n " },
    ],
    materials: { characters: [], volumes: [] },
  };
  assert.equal(findLatestReadableChapter(book.chapters)?.id, "ch-3");
  assert.deepEqual(resolveInitialWorkspaceSelection({ book, preview: false }), { kind: "chapter", id: "ch-3" });
  assert.deepEqual(resolveInitialWorkspaceSelection({ book, preview: true }), { kind: "chapter", id: "ch-1" });
});

test("T05: editing chapter 800, switching to 801, and returning to 800 restores unsaved text, cursor, scroll, and return origin", () => {
  const {
    clearChapterDraftFromStorage,
    hashChapterProse,
    loadBookSessionFromStorage,
    loadChapterDraftFromStorage,
    reconcileChapterDraft,
    resolveInitialWorkspaceSelection,
    saveBookSessionToStorage,
    saveChapterDraftToStorage,
  } = mod;
  const storage = createMemoryStorage();
  const chapter800 = {
    id: "ch-800",
    order: 800,
    title: "第八百章 决战前夜",
    content: "夜色沉沉，城墙上的火把摇曳不定。",
    updatedAt: "2026-12-15T10:00:00.000Z",
    contentVersion: "ver-800-a",
  };

  const sessionSave = saveBookSessionToStorage({
    schemaVersion: 1,
    novelId: "novel-long",
    activeManuscriptId: null,
    selection: { kind: "chapter", id: "ch-800" },
    chapterId: "ch-800",
    chapterOrder: 800,
    scrollTopByChapter: { "ch-800": 640 },
    selectionRangeByChapter: {
      "ch-800": { from: 0, to: 10, text: "夜色沉沉", paragraphIndex: 0, savedAt: "2026-12-15T10:01:00.000Z" },
    },
    returnOrigin: { path: "/", label: "首页", savedAt: "2026-12-15T10:00:00.000Z" },
    deviceId: "dev-1",
    deviceLabel: "桌面端",
    tabId: "tab-a",
    savedAt: "2026-12-15T10:01:00.000Z",
  }, storage);
  assert.equal(sessionSave.ok, true);

  const draftSave = saveChapterDraftToStorage({
    schemaVersion: 1,
    novelId: "novel-long",
    chapterId: "ch-800",
    chapterOrder: 800,
    activeManuscriptId: null,
    title: chapter800.title,
    content: "夜色沉沉，城墙上的火把摇曳不定。林晚握紧了手中的铜钥。",
    cursorStart: 27,
    cursorEnd: 27,
    scrollTop: 640,
    baseUpdatedAt: chapter800.updatedAt,
    baseContentVersion: chapter800.contentVersion,
    baseContentHash: hashChapterProse(chapter800.content),
    deviceId: "dev-1",
    deviceLabel: "桌面端",
    tabId: "tab-a",
    savedAt: "2026-12-15T10:02:00.000Z",
  }, { storage });
  assert.equal(draftSave.ok, true);

  saveBookSessionToStorage({
    ...loadBookSessionFromStorage("novel-long", storage),
    selection: { kind: "chapter", id: "ch-801" },
    chapterId: "ch-801",
    chapterOrder: 801,
    scrollTopByChapter: { "ch-800": 640, "ch-801": 120 },
    savedAt: "2026-12-15T10:03:00.000Z",
  }, storage);

  const loadedDraft = loadChapterDraftFromStorage("novel-long", "ch-800", null, storage);
  const reconciled = reconcileChapterDraft(loadedDraft, chapter800, null);
  assert.equal(reconciled.status, "restorable");
  assert.equal(reconciled.draft.content, "夜色沉沉，城墙上的火把摇曳不定。林晚握紧了手中的铜钥。");
  assert.equal(reconciled.draft.cursorStart, 27);
  assert.equal(reconciled.draft.deviceLabel, "桌面端");
  assert.equal(reconciled.draft.savedAt, "2026-12-15T10:02:00.000Z");

  const loadedSession = loadBookSessionFromStorage("novel-long", storage);
  assert.equal(loadedSession?.scrollTopByChapter["ch-800"], 640);
  assert.equal(loadedSession?.returnOrigin?.path, "/");

  const book = {
    novel: { id: "novel-long" },
    revision: { activeManuscriptProjectId: null },
    chapters: [
      chapter800,
      { id: "ch-801", order: 801, title: "第八百零一章", content: "黎明将至。" },
    ],
    materials: { characters: [], volumes: [] },
  };
  assert.deepEqual(
    resolveInitialWorkspaceSelection({ book, savedSession: loadedSession }),
    { kind: "chapter", id: "ch-801" },
  );

  clearChapterDraftFromStorage("novel-long", "ch-800", null, storage);
  assert.equal(loadChapterDraftFromStorage("novel-long", "ch-800", null, storage), null);
});

test("T05: preserves separate versions on book switch, manuscript switch, baseline change, dual-tab conflict, and provides copy export on storage failure", () => {
  const {
    buildChapterDraftConflictStorageKey,
    hashChapterProse,
    loadChapterDraftFromStorage,
    reconcileChapterDraft,
    saveChapterDraftToStorage,
  } = mod;
  const storage = createMemoryStorage();
  const baseChapter = {
    id: "ch-10",
    order: 10,
    title: "第十章",
    content: "原文第一段。",
    updatedAt: "2026-12-15T10:00:00.000Z",
    contentVersion: "ver-10-a",
  };

  saveChapterDraftToStorage({
    schemaVersion: 1,
    novelId: "book-a",
    chapterId: "ch-10",
    chapterOrder: 10,
    activeManuscriptId: null,
    title: "第十章",
    content: "原文第一段。窗口A的改动。",
    cursorStart: 12,
    cursorEnd: 12,
    scrollTop: 0,
    baseUpdatedAt: baseChapter.updatedAt,
    baseContentVersion: baseChapter.contentVersion,
    baseContentHash: hashChapterProse(baseChapter.content),
    deviceId: "dev-1",
    deviceLabel: "Chrome 浏览器",
    tabId: "tab-a",
    savedAt: "2026-12-15T10:01:00.000Z",
  }, { storage });

  assert.equal(loadChapterDraftFromStorage("book-b", "ch-10", null, storage), null);

  const manuscriptReconciled = reconcileChapterDraft(
    loadChapterDraftFromStorage("book-a", "ch-10", "ms-2", storage),
    baseChapter,
    "ms-2",
  );
  assert.equal(manuscriptReconciled.status, "conflict");
  assert.equal(manuscriptReconciled.kind, "manuscript_changed");

  // Resolving a manuscript_changed conflict clears the fallback default scope so reopening does not repeat the conflict.
  const clearCheckStorage = createMemoryStorage();
  saveChapterDraftToStorage({
    schemaVersion: 1,
    novelId: "book-clear",
    chapterId: "ch-10",
    chapterOrder: 10,
    activeManuscriptId: null,
    title: "第十章",
    content: "旧稿本未存草稿。",
    cursorStart: 0,
    cursorEnd: 0,
    scrollTop: 0,
    baseUpdatedAt: baseChapter.updatedAt,
    baseContentVersion: baseChapter.contentVersion,
    baseContentHash: hashChapterProse(baseChapter.content),
    deviceId: "dev-1",
    deviceLabel: "Chrome",
    tabId: "tab-a",
    savedAt: "2026-12-15T10:01:00.000Z",
  }, { storage: clearCheckStorage });
  assert.ok(loadChapterDraftFromStorage("book-clear", "ch-10", "ms-2", clearCheckStorage));
  mod.clearChapterDraftFromStorage("book-clear", "ch-10", "ms-2", clearCheckStorage, { clearFallbackDefault: true });
  assert.equal(loadChapterDraftFromStorage("book-clear", "ch-10", "ms-2", clearCheckStorage), null);

  const baselineReconciled = reconcileChapterDraft(
    loadChapterDraftFromStorage("book-a", "ch-10", null, storage),
    { ...baseChapter, content: "服务器最新正文。", updatedAt: "2026-12-15T10:05:00.000Z", contentVersion: "ver-10-b" },
    null,
  );
  assert.equal(baselineReconciled.status, "conflict");
  assert.equal(baselineReconciled.kind, "baseline_changed");
  assert.equal(baselineReconciled.draft.content, "原文第一段。窗口A的改动。");

  const tabBSave = saveChapterDraftToStorage({
    schemaVersion: 1,
    novelId: "book-a",
    chapterId: "ch-10",
    chapterOrder: 10,
    activeManuscriptId: null,
    title: "第十章",
    content: "原文第一段。窗口B的新改动。",
    cursorStart: 13,
    cursorEnd: 13,
    scrollTop: 0,
    baseUpdatedAt: baseChapter.updatedAt,
    baseContentVersion: baseChapter.contentVersion,
    baseContentHash: hashChapterProse(baseChapter.content),
    deviceId: "dev-1",
    deviceLabel: "Chrome 浏览器",
    tabId: "tab-b",
    savedAt: "2026-12-15T10:02:00.000Z",
  }, { lastKnownStoredSavedAt: "2026-12-15T10:00:00.000Z", storage });
  assert.equal(tabBSave.ok, true);
  assert.equal(tabBSave.conflictFromOtherTab?.tabId, "tab-a");
  assert.equal(tabBSave.conflictFromOtherTab?.content, "原文第一段。窗口A的改动。");
  const conflictSlotRaw = storage.getItem(buildChapterDraftConflictStorageKey("book-a", "ch-10", "tab-a", null));
  assert.ok(conflictSlotRaw && conflictSlotRaw.includes("窗口A的改动"));

  const failingStorage = createMemoryStorage({ failWrite: true });
  const failedSave = saveChapterDraftToStorage({
    schemaVersion: 1,
    novelId: "book-a",
    chapterId: "ch-10",
    chapterOrder: 10,
    activeManuscriptId: null,
    title: "第十章",
    content: "配额满了也绝不丢的文字。",
    cursorStart: 0,
    cursorEnd: 0,
    scrollTop: 0,
    baseUpdatedAt: baseChapter.updatedAt,
    baseContentVersion: baseChapter.contentVersion,
    baseContentHash: hashChapterProse(baseChapter.content),
    deviceId: "dev-1",
    deviceLabel: "Chrome 浏览器",
    tabId: "tab-a",
    savedAt: "2026-12-15T10:03:00.000Z",
  }, { storage: failingStorage });
  assert.equal(failedSave.ok, false);
  assert.match(failedSave.error, /QuotaExceededError/);
  assert.match(failedSave.copyableText, /第 10 章/);
  assert.match(failedSave.copyableText, /配额满了也绝不丢的文字/);
});

test("T05 regression (#423): dual-tab auto-save never discards the other tab's draft on refresh, and undo-all clears own draft cleanly", () => {
  const {
    clearChapterDraftFromStorage,
    hashChapterProse,
    loadChapterDraftConflictsFromStorage,
    loadChapterDraftFromStorage,
    saveChapterDraftToStorage,
  } = mod;

  const storage = createMemoryStorage();
  const base = {
    schemaVersion: 1,
    novelId: "book-dual",
    chapterId: "ch-20",
    chapterOrder: 20,
    activeManuscriptId: null,
    title: "第二十章",
    cursorStart: 5,
    cursorEnd: 5,
    scrollTop: 0,
    baseUpdatedAt: "2026-12-15T10:00:00.000Z",
    baseContentVersion: "ver-20",
    baseContentHash: hashChapterProse("原始正文。"),
    deviceId: "dev-1",
    deviceLabel: "Chrome",
  };

  // 1. Tab A saves, then Tab B saves, then Tab A auto-saves AGAIN even with lastKnownStoredSavedAt === Tab B's savedAt
  saveChapterDraftToStorage({ ...base, tabId: "tab-a", content: "Tab A 第一版。", savedAt: "2026-12-15T10:01:00.000Z" }, { storage });
  saveChapterDraftToStorage({ ...base, tabId: "tab-b", content: "Tab B 珍贵改动。", savedAt: "2026-12-15T10:02:00.000Z" }, { storage });
  const tabAAutoSave = saveChapterDraftToStorage(
    { ...base, tabId: "tab-a", content: "Tab A 继续输入。", savedAt: "2026-12-15T10:03:00.000Z" },
    { lastKnownStoredSavedAt: "2026-12-15T10:02:00.000Z", storage },
  );
  assert.equal(tabAAutoSave.ok, true);
  assert.equal(tabAAutoSave.conflictFromOtherTab?.tabId, "tab-b");
  assert.equal(tabAAutoSave.conflictFromOtherTab?.content, "Tab B 珍贵改动。");

  // Simulate full page refresh: BOTH Tab A's primary draft AND Tab B's preserved conflict draft are recoverable!
  const reloadedPrimary = loadChapterDraftFromStorage("book-dual", "ch-20", null, storage);
  const reloadedConflicts = loadChapterDraftConflictsFromStorage("book-dual", "ch-20", null, storage);
  assert.equal(reloadedPrimary?.content, "Tab A 继续输入。");
  assert.ok(reloadedConflicts.some((item) => item.tabId === "tab-b" && item.content === "Tab B 珍贵改动。"));

  // Undo-all in Tab A clears ONLY Tab A's own draft while preserving Tab B's conflict backup
  clearChapterDraftFromStorage("book-dual", "ch-20", null, storage, {
    onlyIfOwnedByTabId: "tab-a",
    keepConflicts: true,
  });
  assert.equal(loadChapterDraftFromStorage("book-dual", "ch-20", null, storage), null);
  assert.equal(loadChapterDraftConflictsFromStorage("book-dual", "ch-20", null, storage).length, 1);

  // Explicit resolution (allowOverwriteOtherTab: true) clears conflicts once user chooses their version
  const resolvedSave = saveChapterDraftToStorage(
    { ...base, tabId: "tab-a", content: "Tab A 最终确认版。", savedAt: "2026-12-15T10:04:00.000Z" },
    { allowOverwriteOtherTab: true, storage },
  );
  assert.equal(resolvedSave.ok, true);
  assert.equal(resolvedSave.conflictFromOtherTab, null);
  assert.equal(loadChapterDraftConflictsFromStorage("book-dual", "ch-20", null, storage).length, 0);

  // Pullfrog regression (#427): when Tab B owns the primary slot and Tab A's old draft was moved to Tab A's
  // conflict slot, undoing all edits in Tab A must STILL remove Tab A's conflict backup while keeping Tab B's primary.
  const undoStorage = createMemoryStorage();
  saveChapterDraftToStorage({ ...base, tabId: "tab-a", content: "Tab A 将被撤销的草稿。", savedAt: "2026-12-15T10:05:00.000Z" }, { storage: undoStorage });
  saveChapterDraftToStorage({ ...base, tabId: "tab-b", content: "Tab B 正在编辑的新稿。", savedAt: "2026-12-15T10:06:00.000Z" }, { storage: undoStorage });
  assert.equal(loadChapterDraftFromStorage("book-dual", "ch-20", null, undoStorage)?.tabId, "tab-b");
  assert.equal(loadChapterDraftConflictsFromStorage("book-dual", "ch-20", null, undoStorage).length, 1);

  clearChapterDraftFromStorage("book-dual", "ch-20", null, undoStorage, {
    onlyIfOwnedByTabId: "tab-a",
    keepConflicts: true,
  });
  assert.equal(loadChapterDraftFromStorage("book-dual", "ch-20", null, undoStorage)?.tabId, "tab-b");
  assert.equal(loadChapterDraftConflictsFromStorage("book-dual", "ch-20", null, undoStorage).length, 0);
});

test("T05 regression (#427 P1): normal save during unresolved dual-tab conflict preserves other tab's draft across refresh", async () => {
  const {
    hashChapterProse,
    loadChapterDraftConflictsFromStorage,
    loadChapterDraftFromStorage,
    saveChapterDraftToStorage,
    useChapterEditorSession,
  } = mod;
  const { JSDOM } = createRequire(new URL("../../site/package.json", import.meta.url))("jsdom");
  const React = await import("react");
  const { createRoot } = await import("react-dom/client");

  const dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>", { url: "http://localhost/" });
  const prev = {
    window: globalThis.window,
    document: globalThis.document,
    navigator: globalThis.navigator,
    localStorage: globalThis.localStorage,
    sessionStorage: globalThis.sessionStorage,
    IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT,
  };
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  Object.defineProperty(globalThis, "navigator", { value: dom.window.navigator, configurable: true });
  globalThis.localStorage = dom.window.localStorage;
  globalThis.sessionStorage = dom.window.sessionStorage;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;

  const baseEdition = {
    id: "ch-p1",
    order: 21,
    title: "第二十一章",
    content: "服务器原稿。",
    updatedAt: "2026-12-15T10:00:00.000Z",
    contentVersion: "ver-21-a",
  };
  const savedEdition = {
    ...baseEdition,
    content: "窗口A保存后的正文。",
    updatedAt: "2026-12-15T10:05:00.000Z",
    contentVersion: "ver-21-b",
  };

  let latestSession = null;
  function Harness(props) {
    latestSession = useChapterEditorSession({
      novelId: "book-p1",
      activeManuscriptId: null,
      edition: props.edition,
      isPreview: false,
      canInlineEdit: true,
      isLocked: false,
      isWriting: false,
      isEditing: props.isEditing,
      dirty: props.dirty,
      draftTitle: props.draftTitle,
      draftContent: props.draftContent,
      onRestoreDraft: () => {},
    });
    return null;
  }

  const rootEl = dom.window.document.getElementById("root");
  let root = createRoot(rootEl);

  try {
    // 1. Mount Window A in editing state
    await React.act(async () => {
      root.render(React.createElement(Harness, {
        edition: baseEdition,
        isEditing: true,
        dirty: true,
        draftTitle: baseEdition.title,
        draftContent: "窗口A保存后的正文。",
      }));
    });

    // 2. Window B writes its draft to shared localStorage
    saveChapterDraftToStorage({
      schemaVersion: 1,
      novelId: "book-p1",
      chapterId: "ch-p1",
      chapterOrder: 21,
      activeManuscriptId: null,
      title: baseEdition.title,
      content: "窗口B尚未提交的珍贵草稿。",
      cursorStart: 8,
      cursorEnd: 8,
      scrollTop: 0,
      baseUpdatedAt: baseEdition.updatedAt,
      baseContentVersion: baseEdition.contentVersion,
      baseContentHash: hashChapterProse(baseEdition.content),
      deviceId: "dev-b",
      deviceLabel: "Chrome",
      tabId: "tab-window-b",
      savedAt: "2026-12-15T10:02:00.000Z",
    });

    // 3. Window A auto-saves -> conflict appears with Window B's draft preserved in conflict storage
    await React.act(async () => {
      latestSession.persistDraftNow();
    });
    assert.equal(latestSession.conflict?.kind, "other_tab_updated");
    assert.equal(latestSession.conflict?.draft.content, "窗口B尚未提交的珍贵草稿。");

    // 4. Without resolving the conflict banner, Window A performs a normal save (clearSavedDraft())
    await React.act(async () => {
      latestSession.clearSavedDraft();
    });
    assert.equal(loadChapterDraftFromStorage("book-p1", "ch-p1", null), null, "Window A's own primary draft is cleared");
    const preservedAfterSave = loadChapterDraftConflictsFromStorage("book-p1", "ch-p1", null);
    assert.equal(preservedAfterSave.length, 1, "Window B's conflict backup must survive normal save");
    assert.equal(preservedAfterSave[0].content, "窗口B尚未提交的珍贵草稿。");
    assert.equal(latestSession.conflict?.draft.content, "窗口B尚未提交的珍贵草稿。");

    // 5. Simulate browser refresh after Window B closed (unmount & remount with newly saved server edition)
    await React.act(async () => {
      root.unmount();
    });
    latestSession = null;
    root = createRoot(rootEl);
    await React.act(async () => {
      root.render(React.createElement(Harness, {
        edition: savedEdition,
        isEditing: false,
        dirty: false,
        draftTitle: savedEdition.title,
        draftContent: savedEdition.content,
      }));
    });
    assert.equal(latestSession.conflict?.kind, "other_tab_updated");
    assert.equal(latestSession.conflict?.draft.content, "窗口B尚未提交的珍贵草稿。");

    // 6. Explicit conflict discard removes Window B's backup cleanly
    await React.act(async () => {
      latestSession.clearSavedDraft(latestSession.conflict.draft, { clearOtherTabConflicts: true });
    });
    assert.equal(latestSession.conflict, null);
    assert.equal(loadChapterDraftConflictsFromStorage("book-p1", "ch-p1", null).length, 0);

    // 7. manuscript_changed conflict banner stays visible across normal save until explicitly resolved
    saveChapterDraftToStorage({
      schemaVersion: 1,
      novelId: "book-p1",
      chapterId: "ch-ms",
      chapterOrder: 22,
      activeManuscriptId: null,
      title: "第二十二章",
      content: "旧手稿未保存草稿。",
      cursorStart: 0,
      cursorEnd: 0,
      scrollTop: 0,
      baseUpdatedAt: baseEdition.updatedAt,
      baseContentVersion: baseEdition.contentVersion,
      baseContentHash: hashChapterProse(baseEdition.content),
      deviceId: "dev-a",
      deviceLabel: "Chrome",
      tabId: "tab-old",
      savedAt: "2026-12-15T10:06:00.000Z",
    });
    const msEdition = { ...baseEdition, id: "ch-ms", order: 22, title: "第二十二章" };
    await React.act(async () => {
      root.unmount();
    });
    latestSession = null;
    root = createRoot(rootEl);
    function ManuscriptHarness(props) {
      latestSession = useChapterEditorSession({
        novelId: "book-p1",
        activeManuscriptId: "ms-2",
        edition: props.edition,
        isPreview: false,
        canInlineEdit: true,
        isLocked: false,
        isWriting: false,
        isEditing: props.isEditing,
        dirty: props.dirty,
        draftTitle: props.draftTitle,
        draftContent: props.draftContent,
        onRestoreDraft: () => {},
      });
      return null;
    }
    await React.act(async () => {
      root.render(React.createElement(ManuscriptHarness, {
        edition: msEdition,
        isEditing: true,
        dirty: true,
        draftTitle: msEdition.title,
        draftContent: "新手稿正常保存内容。",
      }));
    });
    assert.equal(latestSession.conflict?.kind, "manuscript_changed");
    await React.act(async () => {
      latestSession.clearSavedDraft();
    });
    assert.equal(latestSession.conflict?.kind, "manuscript_changed", "Normal save must keep manuscript_changed banner consistent with preserved fallback draft");
    await React.act(async () => {
      latestSession.clearSavedDraft(latestSession.conflict.draft, { clearOtherTabConflicts: true });
    });
    assert.equal(latestSession.conflict, null);
    assert.equal(loadChapterDraftFromStorage("book-p1", "ch-ms", "ms-2"), null);
  } finally {
    await React.act(async () => {
      root.unmount();
    });
    globalThis.window = prev.window;
    globalThis.document = prev.document;
    Object.defineProperty(globalThis, "navigator", { value: prev.navigator, configurable: true });
    globalThis.localStorage = prev.localStorage;
    globalThis.sessionStorage = prev.sessionStorage;
    globalThis.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
  }
});
