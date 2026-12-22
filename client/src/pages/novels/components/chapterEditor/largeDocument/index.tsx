import { lazy, Suspense, useEffect, useMemo, useState, type ComponentProps } from "react";
import { countEditorWords } from "../document/editorDocument";

export const LARGE_CHAPTER_CHARS = 100_000;
const VirtualTextView = lazy(() => import("./VirtualTextView"));
export type { VirtualTextHandle } from "./VirtualTextView";

// Once virtualized, keep the view and its undo history even after a large deletion.
export function useVirtualChapter(value: string, documentKey?: string) {
  const large = value.length > LARGE_CHAPTER_CHARS;
  const [mode, setMode] = useState({ documentKey, virtual: large });
  const [handoff, setHandoff] = useState<{ from: number; to: number } | null>(null);
  if (mode.documentKey !== documentKey || (large && !mode.virtual)) {
    setMode({ documentKey, virtual: large });
    if (mode.documentKey !== documentKey) setHandoff(null);
  }
  return { virtual: large || mode.virtual, handoff, setHandoff };
}

// Only the display count can lag behind typing. Save and leave guards always
// receive the current text, even when the author never pauses between edits.
export function useDraftWordCount(value: string, saved: string) {
  const defer = value.length > LARGE_CHAPTER_CHARS && value !== saved;
  const [settledCount, setSettledCount] = useState<number | null>(null);
  useEffect(() => {
    if (!defer) {
      setSettledCount(null);
      return;
    }
    const timer = window.setTimeout(() => setSettledCount(countEditorWords(value)), 250);
    return () => window.clearTimeout(timer);
  }, [defer, value]);
  const text = defer ? saved : value;
  const count = useMemo(() => countEditorWords(text), [text]);
  return defer ? settledCount ?? count : count;
}

export function VirtualChapterEditor(props: ComponentProps<typeof VirtualTextView>) {
  return (
    <Suspense fallback={<div aria-busy="true" className="min-h-[420px]" />}>
      <VirtualTextView {...props} />
    </Suspense>
  );
}
