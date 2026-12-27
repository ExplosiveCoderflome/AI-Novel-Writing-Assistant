import type { CharacterTimeline } from "@ai-novel/shared/types/novel";
import { hasChapterProse, type ChapterProseStatusFields } from "@ai-novel/shared/types/director/workspaceStatus";
import type {DirectorWorkspace} from "@/api/directorNext";

// Saved creative assets only. The legacy shelf's workflow projection is intentionally excluded.
export type WorkspaceBook = DirectorWorkspace;
export type WorkspaceChapter = WorkspaceBook["chapters"][number];
export type WorkspaceCharacter = WorkspaceBook["materials"]["characters"][number];
export type Selection = { kind: "book_overview" | "story" | "world" | "world_map" | "character_graph" | "character_timeline" | "production_flow" | "reader_studio" | "characters" | "volumes" | "foreshadowing" | "resources" } | { kind: "chapter" | "character" | "character_resources" | "volume" | "plan"; id: string } | { kind: "beat"; id: string; volumeId: string };
export type HistoryBoundary = number | null | "latest";

export function readableChapter(chapter: ChapterProseStatusFields) {
  return hasChapterProse(chapter);
}

export function findLatestReadableChapter<T extends ChapterProseStatusFields & { id: string; order?: number }>(
  chapters: readonly T[],
): T | null {
  let latest: T | null = null;
  let latestOrder = -Infinity;
  for (const chapter of chapters) {
    if (!readableChapter(chapter)) continue;
    const order = typeof chapter.order === "number" && Number.isFinite(chapter.order)
      ? chapter.order
      : 0;
    if (!latest || order >= latestOrder) {
      latest = chapter;
      latestOrder = order;
    }
  }
  return latest;
}

export function resolveSelection(selection: Selection | null, book: WorkspaceBook): Selection {
  if (selection) {
    if (selection.kind === "book_overview" || selection.kind === "story" || selection.kind === "world" || selection.kind === "world_map" || selection.kind === "character_graph" || selection.kind === "character_timeline" || selection.kind === "production_flow" || selection.kind === "reader_studio" || selection.kind === "characters" || selection.kind === "volumes" || selection.kind === "foreshadowing" || selection.kind === "resources") return selection;
    if (selection.kind === "beat") {
      if (book.planning?.beatSheets.some(sheet => sheet.volumeId === selection.volumeId && sheet.beats.some(beat => beat.key === selection.id))) return selection;
    } else if (selection.kind === "plan") {
      if (book.planning?.volumes.some(volume => volume.chapters.some(plan => plan.id === selection.id))) return selection;
    } else {
    const rows = selection.kind === "chapter" ? book.chapters : selection.kind === "character" || selection.kind === "character_resources" ? book.materials.characters : book.planning?.volumes ?? book.materials.volumes;
    const id = "id" in selection ? selection.id : undefined;
    if (rows.some(row => row.id === id)) return selection;
    }
  }
  const chapter = book.chapters.find(readableChapter);
  return chapter ? { kind: "chapter", id: chapter.id } : { kind: "story" };
}

export function visibleCharacterHistory<T extends Pick<CharacterTimeline, "chapterOrder">>(rows: T[], boundary: HistoryBoundary): T[] {
  if (boundary === null) return [];
  return rows.filter(row => boundary === "latest" || (typeof row.chapterOrder === "number" && row.chapterOrder <= boundary))
    .sort((a, b) => (b.chapterOrder ?? -1) - (a.chapterOrder ?? -1));
}
