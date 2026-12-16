import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getDirectorBatchStageSummary } from "@/api/directorNext";
import { Button } from "@/components/ui/button";
import { AppDialogContent, Dialog } from "@/components/ui/dialog";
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
  onSelectChapterId,
  onLocateQuoteInChapter,
  onQuickLocalRewriteInChapter,
  onHandoffToBookEdit,
}: BatchStageSummaryDialogProps) {
  useUiTranslation("directorNext");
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
    if (open && defaultRange) {
      setFromInput(defaultRange.from);
      setToInput(defaultRange.to);
    }
  }, [open, defaultRange?.from, defaultRange?.to]);

  const overviewQuery = useQuery({
    queryKey: ["directorBatchStageSummary", novelId, "overview"],
    queryFn: () => getDirectorBatchStageSummary(novelId),
    enabled: open && Boolean(novelId),
    retry: false,
  });

  const history = overviewQuery.data?.data?.history ?? [];
  const rangeValid = validateStageSummaryRange(fromInput, toInput);

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => { if (!nextOpen) onClose(); }}>
      <AppDialogContent
        title={uiI18n.t("batchStageSummary.title", { ns: "directorNext" })}
        description={uiI18n.t("batchStageSummary.dialogDescription", { ns: "directorNext" })}
        className="lg:max-h-[86dvh] lg:max-w-4xl"
        bodyClassName="space-y-4 overflow-y-auto"
        footer={
          <Button variant="ghost" onClick={onClose}>
            {uiI18n.t("finalReviewBack", { ns: "directorNext" })}
          </Button>
        }
      >
        {writtenOrders.length === 0 ? (
          <p className="py-6 text-sm text-muted-foreground">
            {uiI18n.t("batchStageSummary.noWrittenChapters", { ns: "directorNext" })}
          </p>
        ) : (
          <>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="flex flex-wrap items-end gap-2">
                <label className="grid gap-1 text-xs text-muted-foreground">
                  <span>{uiI18n.t("batchStageSummary.rangeFromLabel", { ns: "directorNext" })}</span>
                  <input
                    type="number"
                    min={writtenOrders[0]}
                    max={writtenOrders[writtenOrders.length - 1]}
                    value={fromInput}
                    onChange={(event) => setFromInput(Number(event.target.value) || 1)}
                    className="h-8 w-20 rounded-md border border-input bg-background px-2 text-sm text-foreground"
                  />
                </label>
                <span className="pb-1.5 text-xs text-muted-foreground">–</span>
                <label className="grid gap-1 text-xs text-muted-foreground">
                  <span>{uiI18n.t("batchStageSummary.rangeToLabel", { ns: "directorNext" })}</span>
                  <input
                    type="number"
                    min={writtenOrders[0]}
                    max={writtenOrders[writtenOrders.length - 1]}
                    value={toInput}
                    onChange={(event) => setToInput(Number(event.target.value) || 1)}
                    className="h-8 w-20 rounded-md border border-input bg-background px-2 text-sm text-foreground"
                  />
                </label>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-8 text-xs"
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
                  className="h-8 text-xs"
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
      </AppDialogContent>
    </Dialog>
  );
}
