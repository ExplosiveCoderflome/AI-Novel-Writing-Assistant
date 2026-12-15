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
}

export type SaveReviewDraftResult =
  | { ok: true; savedAt: string }
  | { ok: false; error: string; copyableText: string };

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
  const unsent = Object.values(messages)
    .map((text) => text.trim())
    .filter(Boolean);
  if (unsent.length > 0) {
    sections.push(`# 未发送讨论输入\n${unsent.join("\n---\n")}`);
  }
  return sections.join("\n\n");
}

export function saveReviewDraftToStorage(
  key: string,
  record: SavedReviewDraftRecord,
  chapters: Array<{ id: string; order: number; title: string; fields: Record<string, string> }>,
  storage: MinimalStorage | null = defaultStorage(),
): SaveReviewDraftResult {
  if (!storage) {
    return {
      ok: false,
      error: "当前浏览器环境无法写入本地草稿存储。",
      copyableText: formatCopyableReviewDraft(record.drafts, record.messages, chapters, record.findingResolutions),
    };
  }
  try {
    storage.setItem(key, JSON.stringify(record));
    return { ok: true, savedAt: record.savedAt };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "草稿写入本地存储失败。",
      copyableText: formatCopyableReviewDraft(record.drafts, record.messages, chapters, record.findingResolutions),
    };
  }
}

export function loadReviewDraftFromStorage(
  key: string,
  storage: MinimalStorage | null = defaultStorage(),
): SavedReviewDraftRecord | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedReviewDraftRecord>;
    if (
      !parsed
      || parsed.schemaVersion !== 1
      || typeof parsed.novelId !== "string"
      || typeof parsed.scope !== "string"
      || typeof parsed.savedAt !== "string"
      || typeof parsed.drafts !== "object"
      || !parsed.drafts
    ) {
      return null;
    }
    return {
      schemaVersion: 1,
      novelId: parsed.novelId,
      scope: parsed.scope,
      savedAt: parsed.savedAt,
      selectedChapterId: typeof parsed.selectedChapterId === "string" ? parsed.selectedChapterId : null,
      selectedFinding:
        parsed.selectedFinding === "all" || typeof parsed.selectedFinding === "number"
          ? parsed.selectedFinding
          : undefined,
      chapterBaselines:
        parsed.chapterBaselines && typeof parsed.chapterBaselines === "object"
          ? parsed.chapterBaselines
          : {},
      drafts: parsed.drafts,
      messages: parsed.messages && typeof parsed.messages === "object" ? parsed.messages : {},
      ...(parsed.findingResolutions && typeof parsed.findingResolutions === "object"
        ? { findingResolutions: parsed.findingResolutions }
        : {}),
    };
  } catch {
    return null;
  }
}

export function clearReviewDraftFromStorage(
  key: string,
  storage: MinimalStorage | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.removeItem(key);
  } catch {
    // Ignore storage cleanup errors.
  }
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
    if (!current || !savedFields || typeof savedFields !== "object") continue;

    const changedKeys = Object.keys(savedFields).filter(
      (key) => typeof savedFields[key] === "string" && savedFields[key] !== current.fields[key],
    );
    if (changedKeys.length === 0) continue;

    const savedHash = saved.chapterBaselines[chapterId];
    if (savedHash && savedHash === current.sourceHash) {
      compatibleDrafts[chapterId] = { ...current.fields, ...savedFields };
    } else {
      staleConflicts.push({
        chapterId,
        chapterOrder: current.order,
        chapterTitle: current.title,
        ...(savedHash ? { savedSourceHash: savedHash } : {}),
        savedFields,
        currentFields: current.fields,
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
      if (
        !entry
        || typeof entry !== "object"
        || (entry.status !== "accepted" && entry.status !== "kept" && entry.status !== "deferred")
        || typeof entry.sourceHash !== "string"
        || typeof entry.updatedAt !== "string"
      ) {
        continue;
      }
      const sep = key.lastIndexOf(":");
      const chapterId = sep > 0 ? key.slice(0, sep) : "";
      const current = byId.get(chapterId);
      if (current && current.sourceHash === entry.sourceHash) {
        compatibleResolutions[key] = entry;
      }
    }
  }

  return {
    compatibleDrafts,
    staleConflicts,
    messages: saved.messages,
    findingResolutions: compatibleResolutions,
    selectedChapterId,
    selectedFinding: saved.selectedFinding,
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
