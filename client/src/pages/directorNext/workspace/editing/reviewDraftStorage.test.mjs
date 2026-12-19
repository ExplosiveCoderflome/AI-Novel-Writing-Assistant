import test from "node:test";
import assert from "node:assert/strict";
import {
  buildReviewDraftStorageKey,
  loadReviewDraftFromStorage,
  mergeReviewDraftsForPersistence,
  reconcileSavedReviewDraft,
  resolveReviewReplacements,
  saveReviewDraftToStorage,
  clearReviewDraftFromStorage,
} from "./reviewDraftStorage.ts";

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, value),
    removeItem: (key) => map.delete(key),
  };
}

test("saves and restores multi-chapter review drafts while isolating baseline conflicts", () => {
  const storage = createMemoryStorage();
  const key = buildReviewDraftStorageKey("novel-1", "final_review");

  const chaptersBefore = [
    { id: "ch-1", order: 1, title: "第一章", sourceHash: "h1", fields: { p1: "原一段" } },
    { id: "ch-2", order: 2, title: "第二章", sourceHash: "h2", fields: { p1: "原二段" } },
    { id: "ch-3", order: 3, title: "第三章", sourceHash: "h3", fields: { p1: "原三段" } },
  ];

  const saveResult = saveReviewDraftToStorage(
    key,
    {
      schemaVersion: 1,
      novelId: "novel-1",
      scope: "final_review",
      savedAt: "2026-12-12T12:00:00.000Z",
      selectedChapterId: "ch-2",
      selectedFinding: 1,
      chapterBaselines: { "ch-1": "h1", "ch-2": "h2", "ch-3": "h3" },
      drafts: {
        "ch-1": { p1: "改后一段" },
        "ch-2": { p1: "改后二段" },
        "ch-3": { p1: "改后三段" },
      },
      messages: { '["ch-2",1]': "请再收紧一下节奏" },
    },
    chaptersBefore,
    storage,
  );
  assert.equal(saveResult.ok, true);

  const loaded = loadReviewDraftFromStorage(key, storage);
  assert.ok(loaded);

  // Chapter 2 was updated externally in another window (hash h2 -> h2-updated)
  const chaptersAfter = [
    { id: "ch-1", order: 1, title: "第一章", sourceHash: "h1", fields: { p1: "原一段" } },
    { id: "ch-2", order: 2, title: "第二章", sourceHash: "h2-updated", fields: { p1: "后台更新后的二段" } },
    { id: "ch-3", order: 3, title: "第三章", sourceHash: "h3", fields: { p1: "原三段" } },
  ];

  const reconciled = reconcileSavedReviewDraft(loaded, chaptersAfter);
  assert.equal(reconciled.restoredChapterCount, 2);
  assert.equal(reconciled.compatibleDrafts["ch-1"]?.p1, "改后一段");
  assert.equal(reconciled.compatibleDrafts["ch-3"]?.p1, "改后三段");
  assert.equal(reconciled.compatibleDrafts["ch-2"], undefined);
  assert.equal(reconciled.staleConflicts.length, 1);
  assert.equal(reconciled.staleConflicts[0].chapterId, "ch-2");
  assert.equal(reconciled.staleConflicts[0].currentFields.p1, "后台更新后的二段");
  assert.equal(reconciled.staleConflicts[0].savedFields.p1, "改后二段");
  assert.equal(reconciled.messages['["ch-2",1]'], "请再收紧一下节奏");
});

test("storage failure returns copyable text without losing edits", () => {
  const failingStorage = {
    getItem: () => null,
    setItem: () => { throw new Error("QuotaExceededError"); },
    removeItem: () => {},
  };
  const result = saveReviewDraftToStorage(
    "k",
    {
      schemaVersion: 1,
      novelId: "novel-1",
      scope: "final_review",
      savedAt: "2026-12-12T12:00:00.000Z",
      selectedChapterId: "ch-1",
      chapterBaselines: { "ch-1": "h1" },
      drafts: { "ch-1": { p1: "重要修改内容" } },
      messages: { m1: "未发送的讨论" },
    },
    [{ id: "ch-1", order: 1, title: "第一章", fields: { p1: "原文" } }],
    failingStorage,
  );
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.match(result.copyableText, /重要修改内容/);
    assert.match(result.copyableText, /未发送的讨论/);
  }
});

test("mergeReviewDraftsForPersistence preserves unresolved stale conflicts alongside new edits", () => {
  const merged = mergeReviewDraftsForPersistence(
    { "ch-1": { p1: "新编辑的一段" } },
    [
      {
        chapterId: "ch-2",
        chapterOrder: 2,
        chapterTitle: "第二章",
        savedSourceHash: "h2-old",
        savedFields: { p1: "旧审稿草稿" },
        currentFields: { p1: "后台新正文" },
        changedKeys: ["p1"],
      },
    ],
    { "ch-1": "h1-cur", "ch-2": "h2-cur" },
  );

  assert.equal(merged.drafts["ch-1"]?.p1, "新编辑的一段");
  assert.equal(merged.chapterBaselines["ch-1"], "h1-cur");
  assert.equal(merged.drafts["ch-2"]?.p1, "旧审稿草稿");
  assert.equal(merged.chapterBaselines["ch-2"], "h2-old");

  const reopened = reconcileSavedReviewDraft(
    {
      schemaVersion: 1,
      novelId: "novel-1",
      scope: "final_review",
      savedAt: "2026-12-13T00:00:00.000Z",
      selectedChapterId: "ch-1",
      chapterBaselines: merged.chapterBaselines,
      drafts: merged.drafts,
      messages: {},
    },
    [
      { id: "ch-1", order: 1, title: "第一章", sourceHash: "h1-cur", fields: { p1: "原文一" } },
      { id: "ch-2", order: 2, title: "第二章", sourceHash: "h2-cur", fields: { p1: "后台新正文" } },
    ],
  );
  assert.equal(reopened.compatibleDrafts["ch-1"]?.p1, "新编辑的一段");
  assert.equal(reopened.staleConflicts.length, 1);
  assert.equal(reopened.staleConflicts[0].chapterId, "ch-2");
  assert.equal(reopened.staleConflicts[0].savedFields.p1, "旧审稿草稿");
});

test("findingResolutions persist across reopen and drop stale resolutions when chapter sourceHash changes", () => {
  const storage = createMemoryStorage();
  const key = buildReviewDraftStorageKey("novel-2", "final_review");
  const chaptersBefore = [
    { id: "ch-1", order: 1, title: "第一章", sourceHash: "h1", fields: { "1": "第一段" } },
    { id: "ch-2", order: 2, title: "第二章", sourceHash: "h2", fields: { "1": "第二段" } },
  ];

  const saved = saveReviewDraftToStorage(
    key,
    {
      schemaVersion: 1,
      novelId: "novel-2",
      scope: "final_review",
      savedAt: "2026-12-15T12:00:00.000Z",
      selectedChapterId: "ch-1",
      selectedFinding: 0,
      chapterBaselines: { "ch-1": "h1", "ch-2": "h2" },
      drafts: {},
      messages: {},
      findingResolutions: {
        "ch-1:0": { status: "kept", updatedAt: "2026-12-15T12:00:00.000Z", sourceHash: "h1" },
        "ch-2:0": { status: "deferred", updatedAt: "2026-12-15T12:00:00.000Z", sourceHash: "h2" },
      },
    },
    chaptersBefore,
    storage,
  );
  assert.equal(saved.ok, true);

  const loaded = loadReviewDraftFromStorage(key, storage);
  assert.ok(loaded);
  const reconciled = reconcileSavedReviewDraft(loaded, [
    { id: "ch-1", order: 1, title: "第一章", sourceHash: "h1", fields: { "1": "第一段" } },
    { id: "ch-2", order: 2, title: "第二章", sourceHash: "h2-changed", fields: { "1": "改后的第二段" } },
  ]);
  assert.equal(reconciled.findingResolutions["ch-1:0"]?.status, "kept");
  assert.equal(reconciled.findingResolutions["ch-2:0"], undefined);

  // Storage failure with only findingResolutions still exports copyable backup text
  const failingStorage = {
    getItem: () => null,
    setItem: () => { throw new Error("QuotaExceededError"); },
    removeItem: () => {},
  };
  const failedSave = saveReviewDraftToStorage(
    key,
    {
      schemaVersion: 1,
      novelId: "novel-2",
      scope: "final_review",
      savedAt: "2026-12-15T12:00:00.000Z",
      selectedChapterId: "ch-1",
      chapterBaselines: { "ch-1": "h1" },
      drafts: {},
      messages: {},
      findingResolutions: {
        "ch-1:0": { status: "kept", updatedAt: "2026-12-15T12:00:00.000Z", sourceHash: "h1" },
      },
    },
    chaptersBefore,
    failingStorage,
  );
  assert.equal(failedSave.ok, false);
  if (!failedSave.ok) {
    assert.match(failedSave.copyableText, /问题处理状态/);
    assert.match(failedSave.copyableText, /保留原文/);
  }
});

test("stores changed fields only, restores positions and undo entries, and guards another tab's newer draft", () => {
  const storage = createMemoryStorage();
  const key = buildReviewDraftStorageKey("novel-cursor", "final_review");
  const chapters = [{ id: "ch-1", order: 1, title: "第一章", sourceHash: "h1", fields: { p1: "原文一", p2: "原文二" } }];
  const cursor = { raw: null };
  const saved = saveReviewDraftToStorage(key, {
    schemaVersion: 1, novelId: "novel-cursor", scope: "final_review",
    savedAt: "2026-12-19T12:00:00.000Z", selectedChapterId: "ch-1", selectedFinding: 0,
    chapterBaselines: { "ch-1": "h1" }, drafts: { "ch-1": { p1: "改后一段", p2: "原文二" } },
    messages: {}, positions: { "ch-1": { paragraph: "p1", offset: 24 } },
    undoStack: [{
      id: "undo-1", chapterId: "ch-1", changedKeys: ["p1"], previousFields: { p1: "原文一" }, kind: "undo_paragraph",
    }],
  }, chapters, storage, cursor);
  assert.equal(saved.ok, true);
  const raw = JSON.parse(storage.getItem(key));
  assert.deepEqual(raw.drafts, { "ch-1": { p1: "改后一段" } });
  assert.deepEqual(raw.originalFields, { "ch-1": { p1: "原文一" } });
  assert.deepEqual(loadReviewDraftFromStorage(key, storage, cursor).positions, { "ch-1": { paragraph: "p1", offset: 24 } });

  storage.setItem(key, JSON.stringify({ ...raw, savedAt: "2026-12-19T12:01:00.000Z" }));
  const blocked = saveReviewDraftToStorage(key, {
    ...loadReviewDraftFromStorage(key, storage), drafts: { "ch-1": { p1: "第二窗口修改" } },
  }, chapters, storage, cursor);
  assert.equal(blocked.ok, false);
  if (!blocked.ok) assert.equal(blocked.reason, "changed");
  assert.equal(clearReviewDraftFromStorage(key, storage, cursor), false);
  assert.ok(storage.getItem(key));

  const reopened = reconcileSavedReviewDraft(
    { ...raw, drafts: { "ch-1": { p1: "改后一段" } }, undoStack: raw.undoStack },
    [{ ...chapters[0], sourceHash: "h2", fields: { p1: "后台更新", p2: "原文二" } }],
  );
  assert.equal(reopened.undoStack.length, 0);
  assert.deepEqual(reopened.positions, {});
  assert.equal(reopened.staleConflicts.length, 1);
});

test("reapplying a stale draft follows the original text, never its old index", () => {
  const old = { chapterId: "c", changedKeys: ["2"], originalFields: {2:"B"}, savedFields:{2:"edited B"} };
  const moved = { ...old, currentFields: {1:"Intro", 2:"A", 3:"B"} };
  assert.deepEqual(resolveReviewReplacements(moved, {}), {3:"edited B"});
  const repeated = { ...old, currentFields: {1:"B", 2:"A", 3:"B"} };
  assert.equal(resolveReviewReplacements(repeated, {}), null);
  assert.equal(resolveReviewReplacements(repeated, {2:"2"}), null);
  assert.deepEqual(resolveReviewReplacements(repeated, {2:"3"}), {3:"edited B"});
  const removed = { ...old, currentFields: {1:"A"} };
  assert.equal(resolveReviewReplacements(removed, {}), null);
  assert.deepEqual(resolveReviewReplacements(removed, {2:"1"}), {1:"edited B"});
  assert.equal(resolveReviewReplacements({ ...removed, currentFields: {} }, {2:"1"}), null);
  assert.equal(resolveReviewReplacements({ ...moved, originalFields: undefined }, {}), null);
  const duplicate = { ...removed, changedKeys:["2","3"], savedFields:{2:"X",3:"Y"} };
  assert.equal(resolveReviewReplacements(duplicate, {2:"1",3:"1"}), null);
});
