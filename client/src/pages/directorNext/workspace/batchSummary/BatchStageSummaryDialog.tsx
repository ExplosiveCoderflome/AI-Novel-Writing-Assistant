import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { ClipboardCheck, X } from "lucide-react";
import { getDirectorBatchStageSummary } from "@/api/directorNext";
import { Button } from "@/components/ui/button";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import {
  BatchStageSummaryCard,
  type StageSummaryLocalRewriteRequest,
  type StageSummaryLocateQuoteRequest,
} from "./BatchStageSummaryCard";
import {
  resolveDefaultStageSummaryRange,
  validateStageSummaryRange,
} from "./batchStageSummaryViewModel";
import {
  DEFAULT_STAGE_SUMMARY_DRAWER_WIDTH,
  clampStageSummaryDrawerWidth,
  readSavedStageSummaryDrawerWidth,
  saveStageSummaryDrawerWidth,
} from "./drawerLayout";

interface WrittenChapterRef {
  id: string;
  order: number;
  title: string;
}

interface BatchStageSummaryDialogProps {
  novelId: string;
  runId?: string | null;
  writtenChapters: WrittenChapterRef[];
  open: boolean;
  onClose: () => void;
  suppressEscapeClose?: boolean;
  onDrawerElementChange?: (element: HTMLElement | null) => void;
  /** Called synchronously inside rAF during drag without triggering parent React re-renders. */
  onLiveWidthChange?: (nextWidth: number) => number | void;
  onLiveResizingChange?: (resizing: boolean) => void;
  onSelectChapterId?: (chapterId: string) => void;
  onLocateQuoteInChapter?: (chapterId: string, request: StageSummaryLocateQuoteRequest) => void;
  onQuickLocalRewriteInChapter?: (chapterId: string, request: StageSummaryLocalRewriteRequest) => void;
  onHandoffToBookEdit?: (prompt: string) => void;
}

export function BatchStageSummaryDialog({
  novelId,
  runId = null,
  writtenChapters,
  open,
  onClose,
  suppressEscapeClose = false,
  onDrawerElementChange,
  onLiveWidthChange,
  onLiveResizingChange,
  onSelectChapterId,
  onLocateQuoteInChapter,
  onQuickLocalRewriteInChapter,
  onHandoffToBookEdit,
}: BatchStageSummaryDialogProps) {
  useUiTranslation("directorNext");
  const asideRef = useRef<HTMLElement | null>(null);
  const scrollBodyRef = useRef<HTMLDivElement | null>(null);
  const writtenOrders = useMemo(
    () => writtenChapters.map((chapter) => chapter.order).sort((a, b) => a - b),
    [writtenChapters],
  );
  const chapterIdByOrder = useMemo(
    () => new Map(writtenChapters.map((chapter) => [chapter.order, chapter.id])),
    [writtenChapters],
  );
  const defaultRange = useMemo(
    () => resolveDefaultStageSummaryRange(writtenOrders, 3),
    [writtenOrders],
  );

  const [fromInput, setFromInput] = useState<number>(defaultRange?.from ?? 1);
  const [toInput, setToInput] = useState<number>(defaultRange?.to ?? 1);

  useEffect(() => {
    if (!open) {
      onDrawerElementChange?.(null);
      return;
    }
    onDrawerElementChange?.(asideRef.current);
    return () => onDrawerElementChange?.(null);
  }, [open, onDrawerElementChange]);

  useEffect(() => {
    if (open && defaultRange) {
      setFromInput(defaultRange.from);
      setToInput(defaultRange.to);
    }
  }, [open, defaultRange?.from, defaultRange?.to]);

  useEffect(() => {
    if (!open || suppressEscapeClose) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose, suppressEscapeClose]);

  const overviewQuery = useQuery({
    queryKey: ["directorBatchStageSummary", novelId, "overview"],
    queryFn: () => getDirectorBatchStageSummary(novelId),
    enabled: open && Boolean(novelId),
    retry: false,
  });

  function commitWidth(nextWidth: number): number {
    if (onLiveWidthChange) {
      const applied = onLiveWidthChange(nextWidth);
      return typeof applied === "number" ? applied : nextWidth;
    }
    if (asideRef.current) {
      asideRef.current.style.width = `min(100vw, ${nextWidth}px)`;
    }
    return nextWidth;
  }

  function startResize(event: React.PointerEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    const handle = event.currentTarget;
    try {
      handle.setPointerCapture(event.pointerId);
    } catch {
      // Fallback safely when pointer capture is unavailable.
    }
    const startX = event.clientX;
    const rect = asideRef.current?.getBoundingClientRect();
    const startWidth = Math.round(rect?.width ?? readSavedStageSummaryDrawerWidth());
    const currentRightOffset = Math.max(
      0,
      Math.round(rect ? window.innerWidth - rect.right : 0),
    );
    onLiveResizingChange?.(true);

    const prevUserSelect = document.body.style.userSelect;
    const prevCursor = document.body.style.cursor;
    const prevBodyPointerEvents = scrollBodyRef.current?.style.pointerEvents ?? "";
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";
    if (scrollBodyRef.current) {
      scrollBodyRef.current.style.pointerEvents = "none";
    }

    let latestWidth = startWidth;
    let rafId: number | null = null;
    const onMove = (moveEvent: PointerEvent) => {
      latestWidth = clampStageSummaryDrawerWidth(
        startWidth + (startX - moveEvent.clientX),
        window.innerWidth,
        currentRightOffset,
      );
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        commitWidth(latestWidth);
      });
    };
    const onUp = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      const appliedWidth = commitWidth(latestWidth);
      onLiveResizingChange?.(false);
      document.body.style.userSelect = prevUserSelect;
      document.body.style.cursor = prevCursor;
      if (scrollBodyRef.current) {
        scrollBodyRef.current.style.pointerEvents = prevBodyPointerEvents;
      }
      saveStageSummaryDrawerWidth(appliedWidth);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }

  function resetDrawerWidth() {
    const rect = asideRef.current?.getBoundingClientRect();
    const currentRightOffset = Math.max(
      0,
      Math.round(rect ? window.innerWidth - rect.right : 0),
    );
    const next = clampStageSummaryDrawerWidth(
      DEFAULT_STAGE_SUMMARY_DRAWER_WIDTH,
      window.innerWidth,
      currentRightOffset,
    );
    commitWidth(next);
    saveStageSummaryDrawerWidth(next);
  }

  if (!open || typeof document === "undefined") {
    return null;
  }

  const history = overviewQuery.data?.data?.history ?? [];
  const rangeValid = validateStageSummaryRange(fromInput, toInput);
  const initialWidth = readSavedStageSummaryDrawerWidth();

  return createPortal(
    <aside
      ref={asideRef}
      role="complementary"
      aria-label={uiI18n.t("batchStageSummary.title", { ns: "directorNext" })}
      style={{
        width: `min(100vw, ${initialWidth}px)`,
        transform: "translate3d(0px, 0, 0)",
      }}
      className="fixed top-0 bottom-0 right-0 z-[44] flex max-w-full flex-col border-t border-l border-border/70 bg-background shadow-lg transition-transform duration-200 ease-out will-change-transform [contain:strict]"
    >
      {/* Left-edge drag handle to resize drawer width */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={uiI18n.t("batchStageSummary.resizeHandleAria", { ns: "directorNext" })}
        title={uiI18n.t("batchStageSummary.resizeHandleTitle", { ns: "directorNext" })}
        onPointerDown={startResize}
        onDoubleClick={resetDrawerWidth}
        className="group absolute inset-y-0 left-0 z-20 w-2 -translate-x-1/2 cursor-col-resize touch-none hover:bg-primary/20 active:bg-primary/25"
      >
        <span
          aria-hidden="true"
          className="absolute left-1/2 top-1/2 h-10 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-transparent transition-colors group-hover:bg-primary/50 group-active:bg-primary/70"
        />
      </div>

      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-border/60 px-5 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <ClipboardCheck className="size-4 shrink-0 text-primary" aria-hidden="true" />
            <h2 className="truncate text-base font-semibold">
              {uiI18n.t("batchStageSummary.title", { ns: "directorNext" })}
            </h2>
          </div>
          <p className="truncate text-xs text-muted-foreground">
            {uiI18n.t("batchStageSummary.dialogDescription", { ns: "directorNext" })}
          </p>
        </div>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          onClick={onClose}
          aria-label={uiI18n.t("batchStageSummary.closeDrawerAria", { ns: "directorNext" })}
        >
          <X className="size-4" aria-hidden="true" />
        </Button>
      </header>

      <div ref={scrollBodyRef} className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-5 py-4">
        {writtenOrders.length === 0 ? (
          <p className="py-6 text-sm text-muted-foreground">
            {uiI18n.t("batchStageSummary.noWrittenChapters", { ns: "directorNext" })}
          </p>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/35 px-3 py-2">
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                <label className="flex items-center gap-1.5">
                  <span>{uiI18n.t("batchStageSummary.rangeFromLabel", { ns: "directorNext" })}</span>
                  <input
                    type="number"
                    min={writtenOrders[0]}
                    max={writtenOrders[writtenOrders.length - 1]}
                    value={fromInput}
                    onChange={(event) => setFromInput(Number(event.target.value) || 1)}
                    className="h-7 w-16 rounded-md border border-input bg-background px-2 text-xs tabular-nums text-foreground"
                  />
                </label>
                <span>–</span>
                <label className="flex items-center gap-1.5">
                  <span>{uiI18n.t("batchStageSummary.rangeToLabel", { ns: "directorNext" })}</span>
                  <input
                    type="number"
                    min={writtenOrders[0]}
                    max={writtenOrders[writtenOrders.length - 1]}
                    value={toInput}
                    onChange={(event) => setToInput(Number(event.target.value) || 1)}
                    className="h-7 w-16 rounded-md border border-input bg-background px-2 text-xs tabular-nums text-foreground"
                  />
                </label>
              </div>
              <div className="flex flex-wrap items-center gap-1">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs"
                  onClick={() => {
                    const next = resolveDefaultStageSummaryRange(writtenOrders, 3);
                    if (next) {
                      setFromInput(next.from);
                      setToInput(next.to);
                    }
                  }}
                >
                  {uiI18n.t("batchStageSummary.presetLast3", { ns: "directorNext" })}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs"
                  onClick={() => {
                    const next = resolveDefaultStageSummaryRange(writtenOrders, 5);
                    if (next) {
                      setFromInput(next.from);
                      setToInput(next.to);
                    }
                  }}
                >
                  {uiI18n.t("batchStageSummary.presetLast5", { ns: "directorNext" })}
                </Button>
              </div>
            </div>

            {!rangeValid ? (
              <p role="alert" className="text-xs text-destructive">
                {uiI18n.t("batchStageSummary.invalidRangeError", { ns: "directorNext" })}
              </p>
            ) : (
              <BatchStageSummaryCard
                novelId={novelId}
                runId={runId}
                range={{ from: fromInput, to: toInput }}
                frameless
                onSelectChapterOrder={
                  onSelectChapterId
                    ? (order) => {
                        const chapterId = chapterIdByOrder.get(order);
                        if (chapterId) onSelectChapterId(chapterId);
                      }
                    : undefined
                }
                onLocateQuote={
                  onLocateQuoteInChapter
                    ? (request) => {
                        const chapterId = chapterIdByOrder.get(request.chapterOrder);
                        if (chapterId) onLocateQuoteInChapter(chapterId, request);
                      }
                    : undefined
                }
                onQuickLocalRewrite={
                  onQuickLocalRewriteInChapter
                    ? (request) => {
                        const chapterId = chapterIdByOrder.get(request.chapterOrder);
                        if (chapterId) onQuickLocalRewriteInChapter(chapterId, request);
                      }
                    : undefined
                }
                onHandoffToBookEdit={onHandoffToBookEdit}
              />
            )}

            <div className="space-y-2 border-t border-border/50 pt-3">
              <p className="text-xs font-medium text-muted-foreground">
                {uiI18n.t("batchStageSummary.historyTitle", { ns: "directorNext" })}
              </p>
              {history.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  {uiI18n.t("batchStageSummary.historyEmpty", { ns: "directorNext" })}
                </p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {history.slice(0, 10).map((item) => {
                    const isActive = item.range.from === fromInput && item.range.to === toInput;
                    return (
                      <Button
                        key={item.id}
                        type="button"
                        size="sm"
                        variant={isActive ? "secondary" : "ghost"}
                        className="h-7 px-2.5 text-xs"
                        onClick={() => {
                          setFromInput(item.range.from);
                          setToInput(item.range.to);
                        }}
                      >
                        {uiI18n.t("batchStageSummary.historyRangeItem", {
                          ns: "directorNext",
                          from: item.range.from,
                          to: item.range.to,
                        })}
                        {item.freshness.status === "stale" ? " · *" : ""}
                      </Button>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </aside>,
    document.body,
  );
}

export const BatchStageSummaryDrawer = BatchStageSummaryDialog;
