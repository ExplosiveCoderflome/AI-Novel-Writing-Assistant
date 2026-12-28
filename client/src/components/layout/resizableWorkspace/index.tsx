import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { scopedBrowserKey } from "@/lib/demoSession";
import { cn } from "@/lib/utils";
export { WorkspaceColumns } from "./WorkspaceColumns";

interface Props {
  id: string;
  label: string;
  left: ReactNode;
  right: ReactNode;
  defaultLeft: number;
  minLeft: number;
  minRight: number;
  breakpoint: number;
  anchorSide?: "left" | "right";
  className?: string;
}

const SEPARATOR_WIDTH_PX = 12;

function readSavedPx(storageKey: string): number | null {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

function writeSavedPx(storageKey: string, value: number | null): void {
  try {
    if (value === null) {
      window.localStorage.removeItem(storageKey);
    } else {
      window.localStorage.setItem(storageKey, String(Math.round(value)));
    }
  } catch {
    /* Layout remains usable without storage. */
  }
}

/**
 * Stable two-pane resizable workspace that NEVER unmounts `left` when `right` collapses
 * or when container width crosses `breakpoint`, eliminating directory width-flash and jitter.
 * Preserves the sidebar's pixel width (left sidebar when `defaultLeft <= 50`, right sidebar
 * when `defaultLeft > 50`) so toggling an outer panel smoothly hands 100% of freed space to
 * the fluid main pane instead of stretching sidebars.
 */
export function ResizableWorkspace({
  id,
  label,
  left,
  right,
  defaultLeft,
  minLeft,
  minRight,
  breakpoint,
  anchorSide,
  className,
}: Props) {
  useUiTranslation("layout");
  const resolvedAnchor: "left" | "right" = anchorSide ?? (defaultLeft <= 50 ? "left" : "right");
  const storageKey = scopedBrowserKey(`resizable-workspace:${id}:${resolvedAnchor}:px`);
  const containerRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ pointerId: number; startX: number; startPx: number } | null>(null);
  const [containerWidth, setContainerWidth] = useState<number>(() => (
    typeof window !== "undefined" ? window.innerWidth : breakpoint
  ));
  const [savedSidePx, setSavedSidePx] = useState<number | null>(() => (
    typeof window !== "undefined" ? readSavedPx(storageKey) : null
  ));

  useLayoutEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const measure = () => {
      const nextWidth = element.getBoundingClientRect().width;
      if (nextWidth > 0) {
        setContainerWidth((prev) => (Math.abs(prev - nextWidth) < 0.5 ? prev : nextWidth));
      }
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const nextWidth = entries[0]?.contentRect.width ?? 0;
      if (nextWidth > 0) {
        setContainerWidth((prev) => (Math.abs(prev - nextWidth) < 0.5 ? prev : nextWidth));
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const hasRight = Boolean(right);
  const wide = containerWidth >= breakpoint;
  const splitActive = wide && hasRight;

  const usableWidth = Math.max(0, containerWidth - SEPARATOR_WIDTH_PX);
  const initialDefaultPxRef = useRef<number | null>(null);
  const computedDefaultSidePx = resolvedAnchor === "left"
    ? Math.max(minLeft, Math.min(300, Math.round((usableWidth * defaultLeft) / 100)))
    : Math.max(minRight, Math.min(420, Math.round((usableWidth * (100 - defaultLeft)) / 100)));
  if (initialDefaultPxRef.current === null && usableWidth > 0) {
    initialDefaultPxRef.current = computedDefaultSidePx;
  }
  const defaultSidePx = initialDefaultPxRef.current ?? computedDefaultSidePx;

  const clampSidePx = useCallback((candidate: number): number => {
    const minSide = resolvedAnchor === "left" ? minLeft : minRight;
    const minOther = resolvedAnchor === "left" ? minRight : minLeft;
    const maxSide = Math.max(minSide, usableWidth - minOther);
    return Math.round(Math.max(minSide, Math.min(maxSide, candidate)));
  }, [minLeft, minRight, resolvedAnchor, usableWidth]);

  const effectiveSidePx = clampSidePx(savedSidePx ?? defaultSidePx);

  const leftStyle: CSSProperties | undefined = splitActive
    ? (resolvedAnchor === "left"
      ? { width: `${effectiveSidePx}px`, flex: "0 0 auto" }
      : { flex: "1 1 0%", minWidth: `${minLeft}px` })
    : undefined;

  const rightStyle: CSSProperties | undefined = splitActive
    ? (resolvedAnchor === "right"
      ? { width: `${effectiveSidePx}px`, flex: "0 0 auto" }
      : { flex: "1 1 0%", minWidth: `${minRight}px` })
    : undefined;

  const commitSidePx = (next: number | null) => {
    if (next === null) {
      setSavedSidePx(null);
      writeSavedPx(storageKey, null);
      return;
    }
    const clamped = clampSidePx(next);
    setSavedSidePx(clamped);
    writeSavedPx(storageKey, clamped);
  };

  return (
    <div
      ref={containerRef}
      data-resizable-workspace={id}
      data-split-active={splitActive ? "true" : "false"}
      className={cn(
        "min-h-0 min-w-0",
        splitActive
          ? "flex flex-row items-stretch overflow-hidden"
          : "flex flex-col overflow-y-auto overscroll-contain",
        !splitActive && hasRight ? "gap-4" : undefined,
        className,
      )}
    >
      {/* `left` ALWAYS occupies child slot 0 so toggling `right` or crossing `breakpoint` never remounts it */}
      <div
        className={cn(
          "min-h-0 min-w-0",
          splitActive ? "h-full" : hasRight ? "shrink-0" : "h-full flex-1",
        )}
        style={leftStyle}
      >
        {left}
      </div>

      {splitActive ? (
        <div
          role="separator"
          tabIndex={0}
          aria-orientation="vertical"
          aria-label={label}
          aria-valuenow={effectiveSidePx}
          aria-valuemin={resolvedAnchor === "left" ? minLeft : minRight}
          title={uiI18n.t("resizeWidthHint", { ns: "layout" })}
          onDoubleClick={() => commitSidePx(null)}
          onPointerDown={(event) => {
            if (!event.isPrimary || event.button !== 0) return;
            dragRef.current = {
              pointerId: event.pointerId,
              startX: event.clientX,
              startPx: effectiveSidePx,
            };
            event.currentTarget.setPointerCapture(event.pointerId);
            event.currentTarget.focus({ preventScroll: true });
            event.preventDefault();
          }}
          onPointerMove={(event) => {
            const drag = dragRef.current;
            if (!drag || drag.pointerId !== event.pointerId) return;
            const delta = event.clientX - drag.startX;
            const next = resolvedAnchor === "left" ? drag.startPx + delta : drag.startPx - delta;
            setSavedSidePx(clampSidePx(next));
          }}
          onPointerUp={(event) => {
            const drag = dragRef.current;
            if (!drag || drag.pointerId !== event.pointerId) return;
            dragRef.current = null;
            const delta = event.clientX - drag.startX;
            const next = resolvedAnchor === "left" ? drag.startPx + delta : drag.startPx - delta;
            commitSidePx(next);
          }}
          onPointerCancel={() => {
            dragRef.current = null;
          }}
          onKeyDown={(event) => {
            const step = event.shiftKey ? 48 : 16;
            const sign = resolvedAnchor === "left" ? 1 : -1;
            if (event.key === "ArrowLeft") {
              event.preventDefault();
              commitSidePx(effectiveSidePx - sign * step);
            } else if (event.key === "ArrowRight") {
              event.preventDefault();
              commitSidePx(effectiveSidePx + sign * step);
            } else if (event.key === "Home") {
              event.preventDefault();
              commitSidePx(resolvedAnchor === "left" ? minLeft : minRight);
            } else if (event.key === "End") {
              event.preventDefault();
              commitSidePx(usableWidth);
            }
          }}
          className="group mx-0.5 flex w-3 shrink-0 cursor-col-resize touch-none items-center justify-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
        >
          <span className="h-full w-px bg-border/50 transition-colors group-hover:bg-primary group-focus-visible:bg-primary" />
        </div>
      ) : null}

      {hasRight ? (
        <div
          className={cn(
            "min-h-0 min-w-0",
            splitActive ? "h-full" : "shrink-0",
          )}
          style={rightStyle}
        >
          {right}
        </div>
      ) : null}
    </div>
  );
}
