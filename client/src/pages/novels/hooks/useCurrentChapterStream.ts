import { useCallback, useEffect, useState } from "react";
import type { Chapter } from "@ai-novel/shared/types/novel";

export interface ChapterStreamTarget {
  chapterId: string;
  chapterLabel: string;
  sourceContent: Chapter["content"];
}

// A failed stream is useful only until the saved prose it was based on changes.
// A selection change, metadata update or failed repair does not supersede it.
export function useCurrentChapterStream(
  chapters: ReadonlyArray<Pick<Chapter, "id" | "content">>,
  target: ChapterStreamTarget | null,
  clearTarget: (target: null) => void,
  { isStreaming, reset }: { isStreaming: boolean; reset: () => void },
) {
  const saved = target && !isStreaming
    ? chapters.find(chapter => chapter.id === target.chapterId)
    : undefined;
  const stale = !!target && saved?.content !== undefined
    && (saved.content ?? "") !== (target.sourceContent ?? "");

  useEffect(() => {
    if (stale) {
      clearTarget(null);
      reset();
    }
  }, [stale, clearTarget, reset]);

  return stale ? null : target;
}

// A finished comparison still belongs to the original chapter after the live stream ends.
export function useRepairStreamTarget() {
  const [activeRepairStream, setActive] = useState<ChapterStreamTarget | null>(null);
  const [repairResultChapterId, setResultChapterId] = useState<string | null>(null);
  const setActiveRepairStream = useCallback((target: ChapterStreamTarget | null) => {
    setResultChapterId(target?.chapterId ?? null);
    setActive(target);
  }, []);
  const finishRepairStream = useCallback(() => setActive(null), []);
  return { activeRepairStream, setActiveRepairStream, finishRepairStream, repairResultChapterId };
}
