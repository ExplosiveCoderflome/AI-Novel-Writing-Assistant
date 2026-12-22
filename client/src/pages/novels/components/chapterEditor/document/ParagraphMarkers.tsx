import { useCallback, useEffect, useMemo, useState, type RefObject } from "react";
import { i18n as uiI18n } from "@/i18n";
import { getParagraphIndicesForRange } from "./editorDocument";

export function getParagraphElements(surface: HTMLDivElement): HTMLElement[] {
  const richTextRoot = surface.querySelector('[contenteditable="true"]') as HTMLDivElement | null;
  const searchRoot = richTextRoot ?? surface;
  const candidates = Array.from(
    searchRoot.querySelectorAll<HTMLElement>('[data-slate-node="element"], p'),
  );

  return candidates.filter((node) => node.textContent?.trim());
}

export function ParagraphMarkers({
  surfaceRef, wrapRef, internalText, normalizedContent, typography, sharedFontFamily, mode, focusRange, diagnosticRanges,
}: {
  surfaceRef: RefObject<HTMLDivElement | null>;
  wrapRef: RefObject<HTMLDivElement | null>;
  internalText: string;
  normalizedContent: string;
  typography: { fontSize: number; lineHeight: number };
  sharedFontFamily: string;
  mode: "loading" | "inline" | "block" | "readOnly" | "editing";
  focusRange: { from: number; to: number } | null;
  diagnosticRanges?: Array<{ from: number; to: number }>;
}) {
  const [paragraphMarkerOffsets, setParagraphMarkerOffsets] = useState<Array<{ index: number; top: number; lineHeight: number }>>([]);
  const highlightedParagraphRange = useMemo(
    () => (focusRange ? getParagraphIndicesForRange(normalizedContent, focusRange) : null),
    [focusRange, normalizedContent],
  );

  const diagnosticParagraphs = useMemo(() => {
    const indices = new Set<number>();
    for (const range of diagnosticRanges ?? []) {
      const paragraphIndices = getParagraphIndicesForRange(normalizedContent, range);
      if (!paragraphIndices) {
        continue;
      }
      for (let index = paragraphIndices.startIndex; index <= paragraphIndices.endIndex; index += 1) {
        indices.add(index);
      }
    }
    return indices;
  }, [diagnosticRanges, normalizedContent]);

  const updateParagraphMarkers = useCallback(() => {
    const surface = surfaceRef.current;
    if (!surface) {
      setParagraphMarkerOffsets([]);
      return;
    }

    const containerRect = (wrapRef.current ?? surface).getBoundingClientRect();
    const paragraphNodes = getParagraphElements(surface);
    const fallbackLineHeight = typography.fontSize * typography.lineHeight;
    const firstComputed = paragraphNodes[0] ? globalThis.getComputedStyle?.(paragraphNodes[0]) : null;
    const sharedPaddingTop = firstComputed ? Number.parseFloat(firstComputed.paddingTop) || 0 : 0;
    const parsedLineHeight = firstComputed ? Number.parseFloat(firstComputed.lineHeight) : Number.NaN;
    const parsedFontSize = firstComputed ? Number.parseFloat(firstComputed.fontSize) : Number.NaN;
    const sharedLineHeight = Number.isFinite(parsedLineHeight) && parsedLineHeight > 0
      ? parsedLineHeight
      : Number.isFinite(parsedFontSize) && parsedFontSize > 0
        ? parsedFontSize * typography.lineHeight
        : fallbackLineHeight;
    const nextOffsets = paragraphNodes.map((node, index) => ({
      index,
      top: node.getBoundingClientRect().top - containerRect.top + sharedPaddingTop,
      lineHeight: sharedLineHeight,
    }));

    setParagraphMarkerOffsets((current) => {
      if (
        current.length === nextOffsets.length
        && current.every((item, index) => (
          item.index === nextOffsets[index]?.index
          && Math.abs(item.top - nextOffsets[index]!.top) < 1
          && Math.abs(item.lineHeight - nextOffsets[index]!.lineHeight) < 1
        ))
      ) {
        return current;
      }
      return nextOffsets;
    });
  }, [typography.fontSize, typography.lineHeight]);

  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface || typeof ResizeObserver === "undefined") {
      return;
    }
    let scheduledId: number | ReturnType<typeof globalThis.setTimeout> | null = null;
    const useRaf = typeof globalThis.requestAnimationFrame === "function";
    const schedule = () => {
      if (scheduledId !== null) return;
      const run = () => {
        scheduledId = null;
        updateParagraphMarkers();
      };
      scheduledId = useRaf ? globalThis.requestAnimationFrame(run) : globalThis.setTimeout(run, 0);
    };
    const resizeObserver = new ResizeObserver(schedule);
    resizeObserver.observe(surface);
    return () => {
      resizeObserver.disconnect();
      if (scheduledId !== null) {
        if (useRaf) globalThis.cancelAnimationFrame(scheduledId as number);
        else globalThis.clearTimeout(scheduledId as ReturnType<typeof globalThis.setTimeout>);
      }
    };
  }, [mode, updateParagraphMarkers]);

  useEffect(() => {
    if (internalText.length > 50_000 || typeof globalThis.requestAnimationFrame !== "function") {
      const delay = internalText.length > 50_000 ? 120 : 0;
      const timer = globalThis.setTimeout(updateParagraphMarkers, delay);
      return () => globalThis.clearTimeout(timer);
    }
    const frameId = globalThis.requestAnimationFrame(updateParagraphMarkers);
    return () => globalThis.cancelAnimationFrame(frameId);
  }, [internalText, normalizedContent, mode, sharedFontFamily, typography.fontSize, typography.lineHeight, updateParagraphMarkers]);

  return paragraphMarkerOffsets.length > 0 ? (
    <div className="pointer-events-none absolute inset-y-0 left-0 top-0 z-10 w-12">
      {paragraphMarkerOffsets.map((marker) => {
        const isHighlighted = highlightedParagraphRange
          ? marker.index >= highlightedParagraphRange.startIndex && marker.index <= highlightedParagraphRange.endIndex
          : false;
        const hasDiagnostic = diagnosticParagraphs.has(marker.index);
        return (
          <div
            key={`marker:${marker.index}`}
            className={`absolute left-0 flex w-11 items-center justify-end pr-2.5 text-[11px] leading-none tabular-nums transition-colors ${
              isHighlighted
                ? "font-medium text-primary"
                : hasDiagnostic
                  ? "font-medium text-amber-600"
                  : "font-normal text-muted-foreground/40"
            }`}
            style={{ top: `${marker.top}px`, height: `${marker.lineHeight}px` }}
            title={hasDiagnostic ? uiI18n.t("thisPassageHasAnIssueToReviewSeeThe", {ns: "chapterEditor"}) : undefined}
          >
            {hasDiagnostic ? <span className="mr-1 inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" /> : null}
            P{marker.index + 1}
          </div>
        );
      })}
    </div>
  ) : null;
}
