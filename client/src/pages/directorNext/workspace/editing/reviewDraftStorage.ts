import type { ReviewUndoEntry } from "./reviewUndoHistory";

export interface ReviewReadingPosition {
  paragraph: string;
  offset: number;
}

export type ReviewFindingResolutionStatus = "accepted" | "kept" | "deferred";

export interface SavedFindingResolution {
  status: ReviewFindingResolutionStatus;
  updatedAt: string;
  sourceHash: string;
}

export interface SavedReviewDraftRecord {
  schemaVersion: 1;
  novelId: string;
  scope: string;
  savedAt: string;
  selectedChapterId: string | null;
  selectedFinding?: number | "all";
  chapterBaselines: Record<string, string>;
  drafts: Record<string, Record<string, string>>;
  messages: Record<string, string>;
  findingResolutions?: Record<string, SavedFindingResolution>;
  originalFields?: Record<string, Record<string, string>>;
  undoStack?: ReviewUndoEntry[];
  positions?: Record<string, ReviewReadingPosition>;
}

export interface ReviewChapterBaseline {
  id: string;
  order: number;
  title: string;
  sourceHash: string;
  fields: Record<string, string>;
}

export interface StaleReviewDraftConflict {
  chapterId: string;
  chapterOrder: number;
  chapterTitle: string;
  savedSourceHash?: string;
  savedFields: Record<string, string>;
  currentFields: Record<string, string>;
  changedKeys: string[];
  originalFields?: Record<string, string>;
}

export interface ReconciledReviewDraft {
  compatibleDrafts: Record<string, Record<string, string>>;
  staleConflicts: StaleReviewDraftConflict[];
  messages: Record<string, string>;
  findingResolutions: Record<string, SavedFindingResolution>;
  selectedChapterId: string | null;
  selectedFinding?: number | "all";
  savedAt: string;
  restoredChapterCount: number;
  undoStack: ReviewUndoEntry[];
  positions: Record<string, ReviewReadingPosition>;
}

export type SaveReviewDraftResult =
  | { ok: true; savedAt: string }
  | { ok: false; error: string; copyableText: string; reason?: "changed" | "storage" };

export interface MinimalStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function defaultStorage(): MinimalStorage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function buildReviewDraftStorageKey(novelId: string, scope: string): string {
  return `director_review_draft:v1:${scope}:${novelId}`;
}

export function hasPendingReviewDraftContent(
  drafts: Record<string, Record<string, string>>,
  messages: Record<string, string>,
  currentChapters: Array<{ id: string; fields: Record<string, string> }>,
  findingResolutions?: Record<string, SavedFindingResolution>,
): boolean {
  const fieldsById = new Map(currentChapters.map((item) => [item.id, item.fields]));
  for (const [chapterId, edited] of Object.entries(drafts)) {
    const base = fieldsById.get(chapterId);
    if (!base) continue;
    for (const [key, value] of Object.entries(edited)) {
      if (base[key] !== value) return true;
    }
  }
  if (findingResolutions && Object.keys(findingResolutions).length > 0) {
    return true;
  }
  return Object.values(messages).some((text) => text.trim().length > 0);
}

export function formatCopyableReviewDraft(
  drafts: Record<string, Record<string, string>>,
  messages: Record<string, string>,
  chapters: Array<{ id: string; order: number; title: string; fields: Record<string, string> }>,
  findingResolutions?: Record<string, SavedFindingResolution>,
): string {
  const sections: string[] = [];
  const chapterById = new Map(chapters.map((chapter) => [chapter.id, chapter]));
  for (const chapter of chapters) {
    const edited = drafts[chapter.id];
    if (!edited) continue;
    const changedParagraphs = Object.entries(edited)
      .filter(([key, value]) => chapter.fields[key] !== value)
      .map(([key, value]) => `[${key}]\n${value}`);
    if (changedParagraphs.length > 0) {
      sections.push(`# 第 ${chapter.order} 章 · ${chapter.title}\n${changedParagraphs.join("\n\n")}`);
    }
  }
  if (findingResolutions && Object.keys(findingResolutions).length > 0) {
    const statusLabels: Record<ReviewFindingResolutionStatus, string> = {
      accepted: "已采纳修改",
      kept: "保留原文",
      deferred: "稍后处理",
    };
    const lines = Object.entries(findingResolutions).map(([key, entry]) => {
      const sep = key.lastIndexOf(":");
      const chapterId = sep > 0 ? key.slice(0, sep) : key;
      const idx = sep > 0 ? Number(key.slice(sep + 1)) : NaN;
      const chapter = chapterById.get(chapterId);
      const chapterLabel = chapter ? `第 ${chapter.order} 章 · ${chapter.title}` : chapterId;
      const issueLabel = Number.isFinite(idx) ? `第 ${idx + 1} 项问题` : key;
      return `- ${chapterLabel} / ${issueLabel}：${statusLabels[entry.status] ?? entry.status}`;
    });
    sections.push(`# 问题处理状态\n${lines.join("\n")}`);
  }
  for (const [chapterId, fields] of Object.entries(drafts)) {
    if (!chapterById.has(chapterId)) sections.push([chapterId, ...Object.values(fields)].join("\n"));
  }
  const unsent = Object.values(messages)
    .map((text) => text.trim())
    .filter(Boolean);
  if (unsent.length > 0) {
    sections.push(`# 未发送讨论输入\n${unsent.join("\n---\n")}`);
  }
  return sections.join("\n\n");
}

/** One cursor per mounted review. Never clear a different tab's newer draft on close. */
export interface ReviewDraftCursor {
  raw: string | null;
}

function stringFields(value: unknown): value is Record<string, string> {
  return !!value && typeof value === "object" && !Array.isArray(value)
    && Object.values(value).every((item) => typeof item === "string");
}

function validResolution(value: SavedFindingResolution): boolean {
  return !!value && ["accepted", "kept", "deferred"].includes(value.status)
    && typeof value.sourceHash === "string" && typeof value.updatedAt === "string";
}

export function saveReviewDraftToStorage(
  key: string,
  record: SavedReviewDraftRecord,
  chapters: ReviewChapterBaseline[],
  storage: MinimalStorage | null = defaultStorage(),
  cursor?: ReviewDraftCursor,
): SaveReviewDraftResult {
  const failure = (reason: "changed" | "storage", error: string): SaveReviewDraftResult => ({
    ok: false, reason, error,
    copyableText: formatCopyableReviewDraft(record.drafts, record.messages, chapters, record.findingResolutions),
  });
  if (!storage) return failure("storage", "当前浏览器环境无法写入本地草稿存储。");
  try {
    const byId = new Map(chapters.map((row) => [row.id, row]));
    const drafts: SavedReviewDraftRecord["drafts"] = {};
    const originalFields = { ...record.originalFields };
    for (const [id, fields] of Object.entries(record.drafts)) {
      const base = byId.get(id);
      if (!base || base.sourceHash !== record.chapterBaselines[id]) {
        drafts[id] = fields; // Preserve unresolved conflicts against their original source.
        continue;
      }
      const changes = Object.entries(fields).filter(([field, text]) =>
        Object.hasOwn(base.fields, field) && text !== base.fields[field]);
      if (!changes.length) continue;
      drafts[id] = Object.fromEntries(changes);
      originalFields[id] = Object.fromEntries(changes.map(([field]) => [field, base.fields[field]]));
    }
    const raw = JSON.stringify({ ...record, drafts, originalFields });
    if (cursor && storage.getItem(key) !== cursor.raw) return failure("changed", "本机草稿已在其他窗口更改。");
    storage.setItem(key, raw);
    if (cursor) cursor.raw = raw;
    return { ok: true, savedAt: record.savedAt };
  } catch (error) {
    return failure("storage", error instanceof Error ? error.message : "草稿写入本地存储失败。");
  }
}

export function loadReviewDraftFromStorage(
  key: string,
  storage: MinimalStorage | null = defaultStorage(),
  cursor?: ReviewDraftCursor,
): SavedReviewDraftRecord | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedReviewDraftRecord;
    if (!parsed || parsed.schemaVersion !== 1 || typeof parsed.novelId !== "string"
      || typeof parsed.scope !== "string" || typeof parsed.savedAt !== "string"
      || !parsed.drafts || typeof parsed.drafts !== "object" || Array.isArray(parsed.drafts)
      || !Object.values(parsed.drafts).every(stringFields)) return null;
    if (cursor) cursor.raw = raw;
    return {
      schemaVersion: 1, novelId: parsed.novelId, scope: parsed.scope, savedAt: parsed.savedAt,
      selectedChapterId: typeof parsed.selectedChapterId === "string" ? parsed.selectedChapterId : null,
      selectedFinding: parsed.selectedFinding === "all" || Number.isSafeInteger(parsed.selectedFinding)
        ? parsed.selectedFinding : undefined,
      chapterBaselines: stringFields(parsed.chapterBaselines) ? parsed.chapterBaselines : {},
      drafts: parsed.drafts,
      messages: stringFields(parsed.messages) ? parsed.messages : {},
      findingResolutions: parsed.findingResolutions,
      originalFields: parsed.originalFields,
      positions: parsed.positions,
      undoStack: Array.isArray(parsed.undoStack) ? parsed.undoStack : [],
    };
  } catch {
    return null; // Leave unreadable data intact. A guarded save cannot replace it.
  }
}

export function clearReviewDraftFromStorage(
  key: string,
  storage: MinimalStorage | null = defaultStorage(),
  cursor?: ReviewDraftCursor,
): boolean {
  if (!storage) return false;
  try {
    if (cursor && storage.getItem(key) !== cursor.raw) return false;
    storage.removeItem(key);
    if (cursor) cursor.raw = null;
    return true;
  } catch {
    return false;
  }
}

function isCompatibleUndo(entry: ReviewUndoEntry, base: ReviewChapterBaseline): boolean {
  if (typeof entry.id !== "string" || !Array.isArray(entry.changedKeys)
    || !stringFields(entry.previousFields) || !entry.changedKeys.every((field) =>
      typeof field === "string" && Object.hasOwn(base.fields, field) && Object.hasOwn(entry.previousFields, field))) return false;
  return Object.entries(entry.previousFindingResolutions ?? {}).every(([key, value]) =>
    key.startsWith(entry.chapterId + ":") && (value === null || (validResolution(value) && value.sourceHash === base.sourceHash)));
}

export function reconcileSavedReviewDraft(
  saved: SavedReviewDraftRecord,
  currentChapters: ReviewChapterBaseline[],
): ReconciledReviewDraft {
  const byId = new Map(currentChapters.map((chapter) => [chapter.id, chapter]));
  const compatibleDrafts: Record<string, Record<string, string>> = {};
  const staleConflicts: StaleReviewDraftConflict[] = [];

  for (const [chapterId, savedFields] of Object.entries(saved.drafts)) {
    const current = byId.get(chapterId);
    if (!stringFields(savedFields)) continue;

    const changedKeys = Object.keys(savedFields).filter(
      (key) => savedFields[key] !== current?.fields[key],
    );
    if (changedKeys.length === 0) continue;

    const savedHash = saved.chapterBaselines[chapterId];
    if (current && savedHash && savedHash === current.sourceHash && changedKeys.every((key) => Object.hasOwn(current.fields, key))) {
      compatibleDrafts[chapterId] = { ...current.fields, ...savedFields };
    } else {
      staleConflicts.push({
        chapterId,
        chapterOrder: current?.order ?? 0,
        chapterTitle: current?.title ?? "",
        originalFields: stringFields(saved.originalFields?.[chapterId]) ? saved.originalFields?.[chapterId] : undefined,
        ...(savedHash ? { savedSourceHash: savedHash } : {}),
        savedFields,
        currentFields: current?.fields ?? {},
        changedKeys,
      });
    }
  }

  staleConflicts.sort((left, right) => left.chapterOrder - right.chapterOrder);
  const selectedChapterId =
    saved.selectedChapterId && byId.has(saved.selectedChapterId) ? saved.selectedChapterId : null;

  const compatibleResolutions: Record<string, SavedFindingResolution> = {};
  if (saved.findingResolutions && typeof saved.findingResolutions === "object") {
    for (const [key, entry] of Object.entries(saved.findingResolutions)) {
      if (!validResolution(entry)) continue;
      const sep = key.lastIndexOf(":");
      const chapterId = sep > 0 ? key.slice(0, sep) : "";
      const current = byId.get(chapterId);
      if (current && current.sourceHash === entry.sourceHash) {
        compatibleResolutions[key] = entry;
      }
    }
  }

  const hasMatchingSource = (id: string) => {
    const base = byId.get(id);
    return base && base.sourceHash && base.sourceHash === saved.chapterBaselines[id] ? base : null;
  };
  const positions: Record<string, ReviewReadingPosition> = {};
  for (const [id, position] of Object.entries(saved.positions ?? {})) {
    const base = hasMatchingSource(id);
    if (base && position && typeof position.paragraph === "string" && Object.hasOwn(base.fields, position.paragraph)
      && Number.isFinite(position.offset)) positions[id] = position;
  }
  const undoStack = (saved.undoStack ?? []).slice(-40).filter((entry) => {
    const base = entry && hasMatchingSource(entry.chapterId);
    return base && isCompatibleUndo(entry, base);
  });
  return {
    undoStack,
    positions,
    compatibleDrafts,
    staleConflicts,
    messages: saved.messages,
    findingResolutions: compatibleResolutions,
    selectedChapterId,
    selectedFinding: selectedChapterId && hasMatchingSource(selectedChapterId) ? saved.selectedFinding : undefined,
    savedAt: saved.savedAt,
    restoredChapterCount: Object.keys(compatibleDrafts).length,
  };
}

export function mergeReviewDraftsForPersistence(
  drafts: Record<string, Record<string, string>>,
  staleConflicts: StaleReviewDraftConflict[],
  currentBaselines: Record<string, string>,
): {
  drafts: Record<string, Record<string, string>>;
  chapterBaselines: Record<string, string>;
} {
  const mergedDrafts: Record<string, Record<string, string>> = { ...drafts };
  const mergedBaselines: Record<string, string> = { ...currentBaselines };
  for (const conflict of staleConflicts) {
    if (mergedDrafts[conflict.chapterId]) continue;
    mergedDrafts[conflict.chapterId] = conflict.savedFields;
    const currentHash = currentBaselines[conflict.chapterId];
    const preservedHash =
      conflict.savedSourceHash && conflict.savedSourceHash !== currentHash
        ? conflict.savedSourceHash
        : "__stale_conflict__";
    mergedBaselines[conflict.chapterId] = preservedHash;
  }
  return { drafts: mergedDrafts, chapterBaselines: mergedBaselines };
}

/** Paragraph numbers are local to one revision. Never infer a destination from an old number. */
export function reviewDraftTargets(conflict: StaleReviewDraftConflict) {
  const byText = new Map<string, string[]>();
  for (const [key, text] of Object.entries(conflict.currentFields)) {
    const keys = byText.get(text) ?? [];
    keys.push(key);
    byText.set(text, keys);
  }
  return conflict.changedKeys.map((key) => {
    const original = conflict.originalFields?.[key];
    const matches = original ? byText.get(original) ?? [] : [];
    return { key, matches };
  });
}

export function resolveReviewReplacements(
  conflict: StaleReviewDraftConflict,
  choices: Record<string, string>,
): Record<string, string> | null {
  const replacements: Record<string, string> = {};
  for (const { key, matches } of reviewDraftTargets(conflict)) {
    const target = matches.length === 1 ? matches[0] : choices[key];
    if (!target || !Object.hasOwn(conflict.currentFields, target)
      || (matches.length && !matches.includes(target)) || Object.hasOwn(replacements, target)) return null;
    replacements[target] = conflict.savedFields[key];
  }
  return replacements;
}
