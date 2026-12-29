import { scopedBrowserKey } from "../../../../lib/demoSession.ts";
import {
  buildReviewDraftStorageKey,
  loadReviewDraftFromStorage,
  type MinimalStorage,
} from "../editing/reviewDraftStorage.ts";
import { loadChapterDraftFromStorage } from "../session/editorSessionStorage.ts";

export interface ExtractedChapterDraftRecord {
  id: string;
  novelId: string;
  sourceSnapshotId: string;
  sourceSnapshotLabel: string | null;
  sourceSnapshotAt: string;
  chapterId: string;
  chapterOrder: number;
  chapterTitle: string;
  content: string;
  createdAt: string;
  chapterExistsInCurrentBook: boolean;
}

export type LocalDraftLayerKind = "extracted" | "review_draft" | "inline_draft";

export interface LocalDraftLayerItem {
  id: string;
  kind: LocalDraftLayerKind;
  title: string;
  subtitle: string;
  updatedAt: string;
  chapterId: string | null;
  chapterOrder: number | null;
  charCount: number;
  content: string;
  snapshotId?: string;
}

const MAX_EXTRACTED_DRAFTS_PER_NOVEL = 30;
const REVIEW_SCOPES = ["final_review", "chapter_batch_closed", "chapter_task_sheet"] as const;

function defaultStorage(): MinimalStorage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function buildExtractedDraftsStorageKey(novelId: string): string {
  return scopedBrowserKey(`director_extracted_chapter_drafts:v1:${novelId}`);
}

export function listExtractedChapterDrafts(
  novelId: string,
  storage: MinimalStorage | null = defaultStorage(),
): ExtractedChapterDraftRecord[] {
  if (!storage || !novelId) return [];
  try {
    const raw = storage.getItem(buildExtractedDraftsStorageKey(novelId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is ExtractedChapterDraftRecord => (
      Boolean(item)
      && typeof item === "object"
      && typeof (item as ExtractedChapterDraftRecord).id === "string"
      && typeof (item as ExtractedChapterDraftRecord).content === "string"
      && (item as ExtractedChapterDraftRecord).novelId === novelId
    ));
  } catch {
    return [];
  }
}

/**
 * Saves a historical snapshot chapter into an independent local draft without modifying
 * any formal chapter prose, outline, or director run state.
 */
export function saveExtractedChapterDraft(
  novelId: string,
  input: Omit<ExtractedChapterDraftRecord, "id" | "novelId" | "createdAt">,
  storage: MinimalStorage | null = defaultStorage(),
): { ok: true; draft: ExtractedChapterDraftRecord } | { ok: false; error: string } {
  if (!storage) {
    return { ok: false, error: "storage_unavailable" };
  }
  const existing = listExtractedChapterDrafts(novelId, storage);
  const draft: ExtractedChapterDraftRecord = {
    ...input,
    id: `${input.sourceSnapshotId}:${input.chapterId}:${Date.now()}`,
    novelId,
    createdAt: new Date().toISOString(),
  };
  const deduped = existing.filter(
    (item) => !(item.sourceSnapshotId === input.sourceSnapshotId && item.chapterId === input.chapterId),
  );
  const next = [draft, ...deduped].slice(0, MAX_EXTRACTED_DRAFTS_PER_NOVEL);
  try {
    storage.setItem(buildExtractedDraftsStorageKey(novelId), JSON.stringify(next));
    return { ok: true, draft };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "save_failed" };
  }
}

export function removeExtractedChapterDraft(
  novelId: string,
  draftId: string,
  storage: MinimalStorage | null = defaultStorage(),
): void {
  if (!storage || !novelId || !draftId) return;
  try {
    const next = listExtractedChapterDrafts(novelId, storage).filter((item) => item.id !== draftId);
    storage.setItem(buildExtractedDraftsStorageKey(novelId), JSON.stringify(next));
  } catch {
    // Ignore storage cleanup errors.
  }
}

/**
 * Read-only aggregation of all local draft layers for V2 BookHistoryDialog.
 */
export function collectLocalBookDraftLayers(
  novelId: string,
  chapters: ReadonlyArray<{ id: string; order: number; title: string }>,
  activeManuscriptId: string | null = null,
  storage: MinimalStorage | null = defaultStorage(),
): LocalDraftLayerItem[] {
  const items: LocalDraftLayerItem[] = [];

  for (const extracted of listExtractedChapterDrafts(novelId, storage)) {
    items.push({
      id: `extracted:${extracted.id}`,
      kind: "extracted",
      title: `Ch.${extracted.chapterOrder} · ${extracted.chapterTitle}`,
      subtitle: extracted.sourceSnapshotLabel || extracted.sourceSnapshotAt,
      updatedAt: extracted.createdAt,
      chapterId: extracted.chapterExistsInCurrentBook ? extracted.chapterId : null,
      chapterOrder: extracted.chapterOrder,
      charCount: Array.from(extracted.content.trim()).length,
      content: extracted.content,
      snapshotId: extracted.sourceSnapshotId,
    });
  }

  for (const scope of REVIEW_SCOPES) {
    const record = loadReviewDraftFromStorage(scopedBrowserKey(buildReviewDraftStorageKey(novelId, scope)), storage);
    if (!record) continue;
    const chapterIds = Object.keys(record.drafts);
    if (chapterIds.length === 0) continue;
    for (const chapterId of chapterIds) {
      const fields = record.drafts[chapterId];
      const text = Object.values(fields).join("\n\n");
      const meta = chapters.find((item) => item.id === chapterId);
      items.push({
        id: `review:${scope}:${chapterId}`,
        kind: "review_draft",
        title: meta ? `Ch.${meta.order} · ${meta.title}` : chapterId,
        subtitle: scope,
        updatedAt: record.savedAt,
        chapterId: meta ? meta.id : null,
        chapterOrder: meta?.order ?? null,
        charCount: Array.from(text.trim()).length,
        content: text,
      });
    }
  }

  for (const chapter of chapters) {
    const draft = loadChapterDraftFromStorage(novelId, chapter.id, activeManuscriptId, storage);
    if (!draft || !draft.content.trim()) continue;
    items.push({
      id: `inline:${chapter.id}`,
      kind: "inline_draft",
      title: `Ch.${draft.chapterOrder} · ${draft.title || chapter.title}`,
      subtitle: draft.deviceLabel || "local",
      updatedAt: draft.savedAt,
      chapterId: chapter.id,
      chapterOrder: draft.chapterOrder,
      charCount: Array.from(draft.content.trim()).length,
      content: draft.content,
    });
  }

  return items.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}
