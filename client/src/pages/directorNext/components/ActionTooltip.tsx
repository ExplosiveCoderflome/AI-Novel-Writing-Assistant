import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

interface ActionTooltipProps {
  title?: string;
  description: string;
  children: ReactNode;
  side?: "top" | "bottom";
  delayMs?: number;
  disabled?: boolean;
}

const VIEWPORT_PADDING = 10;
const TOOLTIP_GAP = 8;

export function ActionTooltip(props: ActionTooltipProps) {
  const { title, description, children, side = "bottom", delayMs = 320, disabled = false } = props;
  const triggerRef = useRef<HTMLSpanElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const timerRef = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null);
  const tooltipId = useId();
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; ready: boolean }>({
    top: 0,
    left: 0,
    ready: false,
  });

  const cancelTimer = useCallback(() => {
    if (timerRef.current !== null) {
      globalThis.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const hide = useCallback(() => {
    cancelTimer();
    setOpen(false);
    setCoords((prev) => (prev.ready ? { ...prev, ready: false } : prev));
  }, [cancelTimer]);

  const scheduleOpen = useCallback((immediate: boolean) => {
    if (disabled || !description.trim()) {
      return;
    }
    cancelTimer();
    if (immediate) {
      setOpen(true);
      return;
    }
    timerRef.current = globalThis.setTimeout(() => {
      timerRef.current = null;
      setOpen(true);
    }, delayMs);
  }, [cancelTimer, delayMs, description, disabled]);

  useEffect(() => () => cancelTimer(), [cancelTimer]);

  useEffect(() => {
    if (disabled) {
      hide();
    }
  }, [disabled, hide]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        hide();
      }
    };
    const onScrollOrResize = () => hide();
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", onScrollOrResize, true);
    window.addEventListener("resize", onScrollOrResize);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", onScrollOrResize, true);
      window.removeEventListener("resize", onScrollOrResize);
    };
  }, [hide, open]);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current || !tooltipRef.current) {
      return;
    }
    const triggerRect = triggerRef.current.getBoundingClientRect();
    const tipRect = tooltipRef.current.getBoundingClientRect();
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;

    let top = side === "top"
      ? triggerRect.top - tipRect.height - TOOLTIP_GAP
      : triggerRect.bottom + TOOLTIP_GAP;
    if (side === "bottom" && top + tipRect.height > viewportH - VIEWPORT_PADDING) {
      top = Math.max(VIEWPORT_PADDING, triggerRect.top - tipRect.height - TOOLTIP_GAP);
    } else if (side === "top" && top < VIEWPORT_PADDING) {
      top = Math.min(viewportH - tipRect.height - VIEWPORT_PADDING, triggerRect.bottom + TOOLTIP_GAP);
    }

    const centeredLeft = triggerRect.left + triggerRect.width / 2 - tipRect.width / 2;
    const left = Math.min(
      Math.max(VIEWPORT_PADDING, centeredLeft),
      Math.max(VIEWPORT_PADDING, viewportW - tipRect.width - VIEWPORT_PADDING),
    );
    setCoords({ top, left, ready: true });
  }, [open, side, title, description]);

  return (
    <span
      ref={triggerRef}
      className="inline-flex shrink-0 items-center"
      aria-describedby={open ? tooltipId : undefined}
      onMouseEnter={() => scheduleOpen(false)}
      onMouseLeave={hide}
      onMouseDown={hide}
      onFocus={() => scheduleOpen(true)}
      onBlur={hide}
    >
      {children}
      {open && typeof document !== "undefined"
        ? createPortal(
          <div
            ref={tooltipRef}
            id={tooltipId}
            role="tooltip"
            style={{
              top: `${coords.top}px`,
              left: `${coords.left}px`,
              opacity: coords.ready ? 1 : 0,
            }}
            className="pointer-events-none fixed z-[80] max-w-[260px] rounded-lg border border-border/80 bg-popover px-3 py-2 text-left text-popover-foreground shadow-lg transition-opacity duration-150"
          >
            {title ? <div className="text-xs font-medium leading-4 text-popover-foreground">{title}</div> : null}
            <p className={`text-[11px] leading-relaxed text-muted-foreground ${title ? "mt-0.5" : ""}`}>
              {description}
            </p>
          </div>,
          document.body,
        )
        : null}
    </span>
  );
}
