import { useCallback, useEffect, useState } from "react";
import type { ChapterEditorTargetRange } from "@ai-novel/shared/types/novel";
import type {
  ChapterEditorSelectionRange,
  ChapterEditorSessionState,
} from "./chapterEditorTypes";

export type ChapterEditorLayoutMode = "standard" | "wide" | "immersive";

export const EMPTY_CHAPTER_EDITOR_SESSION: ChapterEditorSessionState = {
  sessionId: "",
  scope: "selection",
  targetRange: {
    from: 0,
    to: 0,
    text: "",
  },
  candidates: [],
  activeCandidateId: null,
  status: "idle",
  viewMode: "block",
  mode: "revision",
};

export function toSelectionFromRange(
  content: string,
  range?: Pick<ChapterEditorTargetRange, "from" | "to"> | null,
): ChapterEditorSelectionRange | null {
  if (!range) {
    return null;
  }
  if (range.from < 0 || range.to <= range.from || range.to > content.length) {
    return null;
  }
  const text = content.slice(range.from, range.to);
  if (!text.trim()) {
    return null;
  }
  return {
    from: range.from,
    to: range.to,
    text,
  };
}

export function useChapterEditorLayout(isSessionIdle: boolean) {
  const [layoutMode, setLayoutMode] = useState<ChapterEditorLayoutMode>(() => {
    try {
      const saved = globalThis.localStorage?.getItem("ai-novel:chapter-editor:layout:v1");
      return saved === "wide" || saved === "immersive" ? saved : "standard";
    } catch {
      return "standard";
    }
  });

  useEffect(() => {
    try {
      globalThis.localStorage?.setItem("ai-novel:chapter-editor:layout:v1", layoutMode);
    } catch {
      // Best-effort persistence.
    }
  }, [layoutMode]);

  const [panelsCollapsed, setPanelsCollapsed] = useState<{ left: boolean; right: boolean }>(() => {
    try {
      const saved = globalThis.localStorage?.getItem("ai-novel:chapter-editor:panels:v1");
      const parsed = saved ? JSON.parse(saved) as { left?: unknown; right?: unknown } : null;
      return { left: parsed?.left === true, right: parsed?.right === true };
    } catch {
      return { left: false, right: false };
    }
  });

  useEffect(() => {
    try {
      globalThis.localStorage?.setItem("ai-novel:chapter-editor:panels:v1", JSON.stringify(panelsCollapsed));
    } catch {
      // Best-effort persistence.
    }
  }, [panelsCollapsed]);

  // Candidate review always gets the full three-column layout: its accept /
  // reject controls live in the right panel.
  const effectiveLayout: ChapterEditorLayoutMode = !isSessionIdle ? "standard" : layoutMode;
  const rightPanelCollapsed = panelsCollapsed.right && isSessionIdle;
  const leftCollapsed = panelsCollapsed.left;
  const rightCollapsed = effectiveLayout === "standard" && rightPanelCollapsed;

  const openQualityNotice = useCallback(() => {
    setLayoutMode("standard");
    setPanelsCollapsed((current) => ({ ...current, left: false }));
  }, []);

  return {
    layoutMode,
    setLayoutMode,
    panelsCollapsed,
    setPanelsCollapsed,
    effectiveLayout,
    leftCollapsed,
    rightCollapsed,
    rightPanelCollapsed,
    openQualityNotice,
  };
}
