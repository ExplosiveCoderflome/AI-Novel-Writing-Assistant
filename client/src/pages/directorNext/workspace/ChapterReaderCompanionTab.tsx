import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  AlertTriangle,
  BookOpenCheck,
  ChevronDown,
  ChevronRight,
  Crosshair,
  ListPlus,
  Loader2,
  Maximize2,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  TrendingUp,
} from "lucide-react";
import type {
  IndependentReaderChapterMemory,
  IndependentReaderRunResult,
  ReaderPersonaType,
  ReadingCurvePoint,
  ReadingFatigueDropZone,
} from "@ai-novel/shared/types/novel";
import {
  enqueueNovelSecondDraftIssue,
  getNovelIndependentReaderMemories,
  runNovelIndependentReader,
} from "@/api/novel";
import type { DirectorEditorRevisionFocus, DirectorEditorRevisionQueueItem } from "./editing/DirectorChapterEditor";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { localizeMessage, presentErrorMessage, useTranslation } from "@/i18n";
import { useLLMStore } from "@/store/llmStore";
import { readableChapter, type WorkspaceChapter } from "./model";
import {
  dedupeVerifiedQuotes,
  formatScannableQuote,
  resolveChapterReaderAttentionNotes,
} from "./studio/readerNoteFormatting";
import {
  loadReaderStudioCache,
  mergeSingleChapterRunIntoReaderCache,
  saveReaderStudioRunCache,
  updateReaderStudioCacheSelection,
} from "./studio/studioLocalCache";

export interface CompanionCurvePayload {
  readingCurve: ReadingCurvePoint[];
  dropZones: ReadingFatigueDropZone[];
}

export interface ChapterReaderCompanionTabProps {
  novelId: string;
  chapter: WorkspaceChapter;
  chapters: readonly WorkspaceChapter[];
  preview?: boolean;
  curveBannerOpen: boolean;
  onToggleCurveBanner: () => void;
  onCurveDataChange?: (payload: CompanionCurvePayload | null) => void;
  onSwitchChapter?: (chapterId: string, locateQuote?: string, occurrenceIndex?: number) => void;
  onLocateQuoteInChapter?: (quote: string, occurrenceIndex?: number) => void;
  onOpenChapterDeepEdit?: (
    chapterId: string,
    revisionFocus?: DirectorEditorRevisionFocus | null,
    queue?: DirectorEditorRevisionQueueItem[],
    queueIndex?: number,
  ) => void;
  onHandoffToBookEdit?: (prompt: string) => void;
  onSwitchToSecondDraft?: () => void;
  onOpenStudioTab?: (tab: "reader" | "second_draft") => void;
  onCurrentScoreChange?: (score: number | null) => void;
}

function interestToneClass(score: number): string {
  if (score >= 75) return "text-emerald-700 dark:text-emerald-300";
  if (score >= 55) return "text-amber-700 dark:text-amber-300";
  return "text-destructive";
}

function speculationKindBadgeClass(kind: "speculation" | "gap" | "misreading" | "note"): string {
  switch (kind) {
    case "gap":
      return "bg-amber-500/12 text-amber-800 dark:text-amber-300";
    case "misreading":
      return "bg-destructive/10 text-destructive";
    case "speculation":
      return "bg-primary/10 text-primary";
    default:
      return "bg-muted text-muted-foreground";
  }
}

export function ChapterReaderCompanionTab({
  novelId,
  chapter,
  chapters,
  preview = false,
  curveBannerOpen,
  onToggleCurveBanner,
  onCurveDataChange,
  onSwitchChapter,
  onLocateQuoteInChapter,
  onOpenChapterDeepEdit,
  onHandoffToBookEdit,
  onSwitchToSecondDraft,
  onOpenStudioTab,
  onCurrentScoreChange,
}: ChapterReaderCompanionTabProps) {
  const { t } = useTranslation("directorNext");
  const queryClient = useQueryClient();
  const llm = useLLMStore();

  const readableChapters = useMemo(
    () => chapters.filter((row) => readableChapter(row)).sort((a, b) => a.order - b.order),
    [chapters],
  );
  const maxReadableOrder = readableChapters[readableChapters.length - 1]?.order ?? chapter.order;

  const [persona, setPersona] = useState<ReaderPersonaType>(() => {
    if (preview) return "target_reader";
    return loadReaderStudioCache(novelId)?.activePersona ?? "target_reader";
  });
  const [rangeOpen, setRangeOpen] = useState(false);
  const [fromOrder, setFromOrder] = useState(1);
  const [toOrder, setToOrder] = useState(() => Math.max(1, Math.min(maxReadableOrder, Math.max(chapter.order, 5))));
  const [standalone, setStandalone] = useState(false);
  const [quoteCursors, setQuoteCursors] = useState<Record<string, number>>({});
  const [localRunResult, setLocalRunResult] = useState<IndependentReaderRunResult | null>(() => {
    if (preview) return null;
    const cached = loadReaderStudioCache(novelId);
    const active = cached?.activePersona ?? "target_reader";
    return cached?.byPersona[active]?.result ?? null;
  });

  useEffect(() => {
    setQuoteCursors({});
  }, [chapter.id, persona]);

  useEffect(() => {
    if (preview) return;
    const cached = loadReaderStudioCache(novelId);
    const entry = cached?.byPersona[persona] ?? null;
    setLocalRunResult(entry?.result ?? null);
  }, [novelId, persona, preview]);

  const readerMemoriesQuery = useQuery({
    queryKey: ["novel-v1-reader-memories", novelId, persona],
    queryFn: async () => {
      const response = await getNovelIndependentReaderMemories(novelId, { persona });
      return response.data ?? null;
    },
    enabled: !preview && Boolean(novelId),
    retry: false,
  });

  // Merge backend saved memories with local cached run memories so every read chapter is immediately browsable.
  const allMemories = useMemo<IndependentReaderChapterMemory[]>(() => {
    const byKey = new Map<string, IndependentReaderChapterMemory>();
    for (const mem of localRunResult?.chapterMemories ?? []) {
      byKey.set(mem.chapterId, mem);
    }
    for (const mem of readerMemoriesQuery.data?.memories ?? []) {
      byKey.set(mem.chapterId, mem);
    }
    return [...byKey.values()].sort((a, b) => a.chapterOrder - b.chapterOrder);
  }, [localRunResult, readerMemoriesQuery.data]);

  const chapterMemory = useMemo(
    () =>
      allMemories.find((mem) => mem.chapterId === chapter.id)
      ?? allMemories.find((mem) => mem.chapterOrder === chapter.order)
      ?? null,
    [allMemories, chapter.id, chapter.order],
  );
  const baselineChapterMemory = useMemo(() => {
    if (!chapterMemory || chapterMemory.stale) return null;
    const savedBaselines = readerMemoriesQuery.data?.baselineMemories ?? [];
    const candidate = savedBaselines.find((mem) => mem.chapterId === chapterMemory.chapterId) ?? null;
    if (!candidate) return null;
    if (candidate.sourceContentHash === chapterMemory.sourceContentHash) return null;
    if (Boolean(candidate.standalone) !== Boolean(chapterMemory.standalone)) return null;
    return candidate;
  }, [chapterMemory, readerMemoriesQuery.data]);
  const interestDelta = baselineChapterMemory && chapterMemory
    ? chapterMemory.continueReadingInterest - baselineChapterMemory.continueReadingInterest
    : null;
  const fatigueDelta = baselineChapterMemory && chapterMemory
    ? chapterMemory.fatigueLevel - baselineChapterMemory.fatigueLevel
    : null;
  const attentionNotes = useMemo(
    () => (chapterMemory ? resolveChapterReaderAttentionNotes(chapterMemory) : []),
    [chapterMemory],
  );

  useEffect(() => {
    onCurrentScoreChange?.(chapterMemory ? chapterMemory.continueReadingInterest : null);
  }, [chapterMemory?.continueReadingInterest, onCurrentScoreChange]);

  const readingCurve = useMemo<ReadingCurvePoint[]>(() => {
    if (localRunResult?.readingCurve?.length && localRunResult.readingCurve.length >= allMemories.length) {
      return localRunResult.readingCurve;
    }
    return allMemories.map((mem) => ({
      chapterOrder: mem.chapterOrder,
      chapterId: mem.chapterId,
      chapterTitle: mem.chapterTitle,
      interestScore: mem.continueReadingInterest,
      fatigueLevel: mem.fatigueLevel,
      stale: mem.stale,
    }));
  }, [localRunResult, allMemories]);

  const dropZones = useMemo<ReadingFatigueDropZone[]>(
    () => localRunResult?.dropZones ?? [],
    [localRunResult],
  );

  const activeChapterDropZones = useMemo(
    () => dropZones.filter((z) => chapter.order >= z.startChapterOrder && chapter.order <= z.endChapterOrder),
    [dropZones, chapter.order],
  );

  useEffect(() => {
    if (readingCurve.length >= 2 || dropZones.length > 0) {
      onCurveDataChange?.({ readingCurve, dropZones });
    } else {
      onCurveDataChange?.(null);
    }
  }, [readingCurve, dropZones, onCurveDataChange]);

  const hasNonStalePriorMemory = useMemo(
    () => allMemories.some((mem) => mem.chapterOrder === chapter.order - 1 && !mem.stale && !mem.standalone),
    [allMemories, chapter.order],
  );

  const runReadMutation = useMutation({
    mutationFn: async (input: { from: number; to: number; standaloneMode: boolean }) => {
      const response = await runNovelIndependentReader(novelId, {
        fromChapterOrder: input.from,
        toChapterOrder: input.to,
        persona,
        mode: "cumulative_chapter_read",
        standaloneMode: input.standaloneMode,
        includeCurveDiagnosis: input.to - input.from + 1 >= 3,
        provider: llm.provider,
        model: llm.model,
      });
      if (!response.success || !response.data) {
        throw new Error(response.error || t("readerStudio.reader.runError"));
      }
      return { data: response.data, input };
    },
    onSuccess: async ({ data, input }) => {
      const isSingleChapter = input.from === input.to;
      if (!preview) {
        if (isSingleChapter) {
          const mergeStatus = mergeSingleChapterRunIntoReaderCache(novelId, persona, data);
          if (mergeStatus === "skipped_mode_mismatch") {
            // Keep the freshly returned single-chapter result visible; do not reload mismatched cache.
            setLocalRunResult(data);
          } else {
            const merged = loadReaderStudioCache(novelId)?.byPersona[persona]?.result ?? data;
            setLocalRunResult(merged);
          }
        } else {
          const prevEntry = loadReaderStudioCache(novelId)?.byPersona[persona] ?? null;
          saveReaderStudioRunCache({
            novelId,
            persona,
            entry: {
              result: data,
              baseline: prevEntry?.result ?? null,
              fromOrder: input.from,
              toOrder: input.to,
              standalone: input.standaloneMode,
              selectedMemoryChapterId: chapter.id,
              savedAt: new Date().toISOString(),
            },
          });
          setLocalRunResult(data);
        }
      } else {
        setLocalRunResult(data);
      }
      setRangeOpen(false);
      await queryClient.invalidateQueries({ queryKey: ["novel-v1-reader-memories", novelId, persona] });
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("readerStudio.reader.runError"));
    },
  });

  const enqueueIssueMutation = useMutation({
    mutationFn: async (input: {
      reason: string;
      readerFeedback: string;
      priority?: "p0" | "p1" | "p2";
      affectedChapterOrders?: number[];
      targetQuote?: string | null;
    }) => {
      const response = await enqueueNovelSecondDraftIssue(novelId, {
        chapterId: chapter.id,
        chapterOrder: chapter.order,
        pass: "structure",
        priority: input.priority ?? "p1",
        source: "independent_reader",
        reason: input.reason,
        readerFeedback: input.readerFeedback,
        targetQuote: input.targetQuote ?? null,
        affectedChapterOrders: input.affectedChapterOrders ?? [chapter.order],
      });
      if (!response.success || !response.data) {
        throw new Error(response.error || t("readerStudio.secondDraft.runError"));
      }
      return response.data;
    },
    onSuccess: async (data) => {
      toast.success(
        data.deduplicated
          ? t("readerStudio.handoff.alreadyInPlanToast")
          : t("readerStudio.handoff.addedToPlanToast"),
      );
      await queryClient.invalidateQueries({ queryKey: ["novel-v1-second-draft-session", novelId] });
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("readerStudio.secondDraft.runError"));
    },
  });

  const handlePersonaChange = (next: ReaderPersonaType) => {
    setPersona(next);
    if (!preview) {
      updateReaderStudioCacheSelection({ novelId, persona: next });
    }
  };

  const handleReadCurrentChapter = () => {
    const standaloneMode = chapter.order > 1 && !hasNonStalePriorMemory;
    runReadMutation.mutate({ from: chapter.order, to: chapter.order, standaloneMode });
  };

  const handleReadRange = () => {
    const safeFrom = Math.max(1, Math.min(fromOrder, maxReadableOrder));
    const safeTo = standalone ? safeFrom : Math.max(safeFrom, Math.min(toOrder, maxReadableOrder));
    runReadMutation.mutate({ from: safeFrom, to: safeTo, standaloneMode: standalone });
  };

  const handleQuoteClick = (exactQuote: string, occurrenceCount: number) => {
    const occIndex = (quoteCursors[exactQuote] ?? 0) % Math.max(1, occurrenceCount);
    setQuoteCursors((prev) => ({ ...prev, [exactQuote]: occIndex + 1 }));
    onLocateQuoteInChapter?.(exactQuote, occIndex);
  };

  const speculationKindLabel = (kind: "speculation" | "gap" | "misreading" | "note"): string => {
    switch (kind) {
      case "gap":
        return t("readerStudio.inspector.tagGap");
      case "misreading":
        return t("readerStudio.inspector.tagMisreading");
      case "speculation":
        return t("readerStudio.inspector.tagSpeculation");
      default:
        return t("readerStudio.inspector.tagNote");
    }
  };

  const hasSavedProse = Boolean(chapter.content?.trim() || chapter.wordCount > 0);
  const canShowCurveToggle = readingCurve.length >= 2 || dropZones.length > 0;

  return (
    <div className="space-y-4">
      {/* Compact perspective & quick-run control bar */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex rounded-lg bg-muted/50 p-0.5">
            {(
              [
                { value: "target_reader", label: t("readerStudio.reader.personaTarget") },
                { value: "senior_editor", label: t("readerStudio.reader.personaEditor") },
              ] as const
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                disabled={preview || runReadMutation.isPending}
                onClick={() => handlePersonaChange(opt.value)}
                className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                  persona === opt.value
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1">
            {!preview && hasSavedProse ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
                disabled={runReadMutation.isPending}
                onClick={handleReadCurrentChapter}
              >
                {runReadMutation.isPending ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="size-3.5" />
                )}
                <span>
                  {chapterMemory
                    ? t("readerStudio.inspector.rereadChapter")
                    : t("readerStudio.inspector.readChapterNow")}
                </span>
              </Button>
            ) : null}
            {!preview && maxReadableOrder >= 1 ? (
              <Button
                type="button"
                size="sm"
                variant={rangeOpen ? "secondary" : "ghost"}
                className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
                disabled={runReadMutation.isPending}
                onClick={() => setRangeOpen((open) => !open)}
              >
                <SlidersHorizontal className="size-3" aria-hidden="true" />
                <span>{t("readerStudio.inspector.rangeReadTrigger")}</span>
                <ChevronDown className={`size-3 transition-transform ${rangeOpen ? "rotate-180" : ""}`} aria-hidden="true" />
              </Button>
            ) : null}
          </div>
        </div>

        {/* Expandable cross-chapter cold-read range panel (1–N chapters directly beside prose!) */}
        {rangeOpen && !preview ? (
          <div className="space-y-2.5 rounded-lg bg-muted/35 p-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-1 text-muted-foreground">
                <span>{t(standalone ? "readerStudio.reader.singleChapter" : "readerStudio.reader.fromChapter")}</span>
                <input
                  type="number"
                  min={1}
                  max={maxReadableOrder}
                  value={fromOrder}
                  disabled={runReadMutation.isPending}
                  onChange={(e) => setFromOrder(Math.max(1, Number(e.target.value) || 1))}
                  className="h-7 w-14 rounded-md border border-input bg-background px-1.5 text-xs text-foreground tabular-nums"
                />
              </label>
              {standalone ? null : (
                <>
                  <span className="text-muted-foreground" aria-hidden="true">—</span>
                  <label className="inline-flex items-center gap-1 text-muted-foreground">
                    <span>{t("readerStudio.reader.toChapter")}</span>
                    <input
                      type="number"
                      min={1}
                      max={maxReadableOrder}
                      value={toOrder}
                      disabled={runReadMutation.isPending}
                      onChange={(e) => setToOrder(Math.max(1, Number(e.target.value) || 1))}
                      className="h-7 w-14 rounded-md border border-input bg-background px-1.5 text-xs text-foreground tabular-nums"
                    />
                  </label>
                </>
              )}
            </div>
            <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-muted-foreground">
              <input
                type="checkbox"
                checked={standalone}
                disabled={runReadMutation.isPending}
                onChange={(e) => setStandalone(e.target.checked)}
                className="size-3.5 rounded border-input"
              />
              <span>{t("readerStudio.reader.standaloneLabel")}</span>
            </label>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-muted-foreground">
                {t("readerStudio.inspector.rangeCurveTip")}
              </span>
              <Button
                type="button"
                size="sm"
                className="h-7 gap-1 px-2.5 text-xs"
                disabled={runReadMutation.isPending}
                onClick={handleReadRange}
              >
                {runReadMutation.isPending ? <Loader2 className="size-3 animate-spin" /> : <BookOpenCheck className="size-3" />}
                <span>{t("readerStudio.reader.runAction")}</span>
              </Button>
            </div>
          </div>
        ) : null}

        {/* Curve banner toggle + quick chapter switcher across all read chapters */}
        {(canShowCurveToggle || allMemories.length > 1) ? (
          <div className="space-y-1.5">
            {canShowCurveToggle ? (
              <button
                type="button"
                onClick={onToggleCurveBanner}
                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs transition-colors ${
                  curveBannerOpen
                    ? "bg-primary/10 font-medium text-primary"
                    : "bg-muted/35 text-foreground/85 hover:bg-muted/55"
                }`}
              >
                <span className="inline-flex items-center gap-1.5">
                  <TrendingUp className="size-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    {curveBannerOpen
                      ? t("readerStudio.inspector.hideCurveInProse")
                      : t("readerStudio.inspector.showCurveInProse", { count: readingCurve.length })}
                  </span>
                </span>
                {dropZones.length > 0 ? (
                  <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                    {t("readerStudio.inspector.dropZoneBadge", { count: dropZones.length })}
                  </span>
                ) : null}
              </button>
            ) : null}

            {allMemories.length > 1 && onSwitchChapter ? (
              <div className="flex flex-wrap items-center gap-1">
                {allMemories.map((mem) => {
                  const isCurrent = mem.chapterId === chapter.id || mem.chapterOrder === chapter.order;
                  return (
                    <button
                      key={mem.chapterId}
                      type="button"
                      title={t("readerStudio.reader.chapterTitleLine", { order: mem.chapterOrder, title: mem.chapterTitle })}
                      onClick={() => onSwitchChapter(mem.chapterId)}
                      className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] transition-colors ${
                        isCurrent
                          ? "bg-foreground text-background font-medium"
                          : "bg-muted/45 text-muted-foreground hover:bg-muted hover:text-foreground"
                      }`}
                    >
                      <span>{t("readerStudio.inspector.chapterShortLabel", { order: mem.chapterOrder })}</span>
                      <span className="tabular-nums opacity-80">{mem.continueReadingInterest}</span>
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {readerMemoriesQuery.isPending && !chapterMemory ? (
        <p className="py-6 text-xs text-muted-foreground">{t("readerStudio.inspector.loadingReader")}</p>
      ) : !hasSavedProse ? (
        <p className="py-6 text-xs leading-6 text-muted-foreground">
          {t("readerStudio.inspector.noChapterProse")}
        </p>
      ) : !chapterMemory ? (
        <div className="space-y-3 rounded-xl bg-muted/30 p-4">
          <div className="flex items-center gap-2 text-sm font-medium text-foreground">
            <BookOpenCheck className="size-4 text-primary" aria-hidden="true" />
            <span>{t("readerStudio.inspector.emptyReaderTitle")}</span>
          </div>
          <p className="text-xs leading-5 text-muted-foreground">
            {t("readerStudio.inspector.emptyReaderDesc")}
          </p>
          {!preview ? (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button
                type="button"
                size="sm"
                className="h-8 gap-1.5 text-xs"
                disabled={runReadMutation.isPending}
                onClick={handleReadCurrentChapter}
              >
                {runReadMutation.isPending ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <BookOpenCheck className="size-3.5" />
                )}
                <span>
                  {runReadMutation.isPending
                    ? t("readerStudio.reader.running")
                    : t("readerStudio.inspector.readChapterNow")}
                </span>
              </Button>
              {maxReadableOrder >= 2 ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 px-2.5 text-xs"
                  disabled={runReadMutation.isPending}
                  onClick={() => setRangeOpen(true)}
                >
                  {t("readerStudio.inspector.rangeReadTrigger")}
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : (
        <div className="space-y-4">
          {/* 1. Crisp 1-line verdict & KPI */}
          <div className="space-y-2 rounded-xl bg-muted/30 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-baseline gap-2 text-xs">
                <span className="font-medium text-muted-foreground">{t("readerStudio.reader.interestSeries")}</span>
                <span className={`text-base font-semibold tabular-nums ${interestToneClass(chapterMemory.continueReadingInterest)}`}>
                  {chapterMemory.continueReadingInterest}
                  <span className="text-xs font-normal text-muted-foreground">/100</span>
                  {interestDelta !== null ? (
                    <span className={`ml-1 text-[11px] font-medium ${interestDelta > 0 ? "text-emerald-600 dark:text-emerald-400" : interestDelta < 0 ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground"}`}>
                      ({interestDelta > 0 ? `+${interestDelta}` : interestDelta})
                    </span>
                  ) : null}
                </span>
              </div>
              <span className="rounded bg-background/80 px-2 py-0.5 text-[11px] tabular-nums text-muted-foreground">
                {t("readerStudio.reader.fatigueSeries")} {chapterMemory.fatigueLevel}/10
                {fatigueDelta !== null ? ` (${fatigueDelta > 0 ? `+${fatigueDelta}` : fatigueDelta})` : ""}
              </span>
            </div>
            {chapterMemory.stale ? (
              <div role="status" className="flex items-start gap-1.5 rounded-md bg-amber-500/10 px-2.5 py-1.5 text-[11px] leading-4 text-amber-800 dark:text-amber-300">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                <span>{localizeMessage(chapterMemory.staleReasonUiMessage, chapterMemory.staleReason)}</span>
              </div>
            ) : null}
            <p className="text-xs leading-5 text-foreground/90">{chapterMemory.emotionalShift}</p>
            {chapterMemory.continueReadingReason ? (
              <p className="text-xs leading-5 text-muted-foreground">{chapterMemory.continueReadingReason}</p>
            ) : null}
          </div>

          {/* Drop-zone callout if this chapter sits inside a fatigue interval */}
          {activeChapterDropZones.map((zone) => (
            <div
              key={`${zone.startChapterOrder}-${zone.endChapterOrder}`}
              className="space-y-2 rounded-lg bg-amber-500/10 p-3 text-xs"
            >
              <div className="flex items-center gap-1.5 font-medium text-foreground">
                <AlertCircle className="size-3.5 shrink-0 text-amber-600" aria-hidden="true" />
                <span>
                  {t("readerStudio.reader.dropZoneRange", {
                    start: zone.startChapterOrder,
                    end: zone.endChapterOrder,
                    score: zone.averageInterest,
                  })}
                </span>
              </div>
              <ul className="list-disc space-y-0.5 pl-4 text-[11px] leading-4 text-muted-foreground">
                {zone.rootCauses.map((cause, idx) => <li key={idx}>{cause}</li>)}
              </ul>
              <div className="flex flex-wrap items-center gap-1.5">
                {!preview ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1 text-xs"
                    disabled={enqueueIssueMutation.isPending}
                    onClick={() =>
                      enqueueIssueMutation.mutate({
                        reason: zone.rootCauses[0] || zone.suggestedBookEditBrief,
                        readerFeedback: zone.suggestedBookEditBrief,
                        priority: zone.severity === "high" ? "p0" : "p1",
                        affectedChapterOrders: Array.from(
                          { length: zone.endChapterOrder - zone.startChapterOrder + 1 },
                          (_, i) => zone.startChapterOrder + i,
                        ),
                      })
                    }
                  >
                    <ListPlus className="size-3" aria-hidden="true" />
                    <span>{t("readerStudio.handoff.addToRevisionPlan")}</span>
                  </Button>
                ) : null}
                {onHandoffToBookEdit && !preview ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1 text-xs"
                    onClick={() => onHandoffToBookEdit(zone.suggestedBookEditBrief)}
                  >
                    <Sparkles className="size-3" aria-hidden="true" />
                    <span>{t("readerStudio.reader.handoffToBookEdit")}</span>
                  </Button>
                ) : null}
              </div>
            </div>
          ))}

          {/* 2. Most actionable FIRST: structured notes, with legacy string fallback */}
          {attentionNotes.length > 0 ? (
            <section className="space-y-2">
              <h4 className="text-xs font-semibold text-foreground">
                {t("readerStudio.inspector.attentionHeading")}
              </h4>
              <ul className="space-y-2">
                {attentionNotes.map((parsed, idx) => (
                  <li key={idx} className="space-y-1 text-xs leading-5 text-foreground/85">
                    <div className="flex items-start gap-2">
                      <span
                        className={`mt-0.5 shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${speculationKindBadgeClass(parsed.kind)}`}
                      >
                        {speculationKindLabel(parsed.kind)}
                      </span>
                      <span className="min-w-0 flex-1">{parsed.text}</span>
                    </div>
                    {!preview ? (
                      <div className="flex flex-wrap items-center gap-2 pl-10">
                        <button
                          type="button"
                          disabled={enqueueIssueMutation.isPending}
                          onClick={() =>
                            enqueueIssueMutation.mutate({
                              reason: parsed.text,
                              readerFeedback: t("readerStudio.handoff.labeledNote", {
                                label: speculationKindLabel(parsed.kind),
                                text: parsed.text,
                              }),
                            })
                          }
                          className="inline-flex items-center gap-0.5 text-[11px] text-primary/85 hover:text-primary hover:underline"
                        >
                          <ListPlus className="size-3" aria-hidden="true" />
                          <span>{t("readerStudio.handoff.addToRevisionPlanShort")}</span>
                        </button>
                        {onOpenChapterDeepEdit ? (
                          <button
                            type="button"
                            onClick={() =>
                              onOpenChapterDeepEdit(chapter.id, {
                                key: `reader-speculation:${chapter.id}:${idx}:${Date.now()}`,
                                source: "independent_reader",
                                title: `${t("readerStudio.handoff.sourceReader")} · ${speculationKindLabel(parsed.kind)}`,
                                detail: parsed.text,
                                readerFeedback: parsed.text,
                                instruction: t("readerStudio.handoff.readerSpeculationInstruction", {
                                  text: parsed.text,
                                }),
                              })
                            }
                            className="inline-flex items-center gap-0.5 text-[11px] text-muted-foreground hover:text-foreground hover:underline"
                          >
                            <Maximize2 className="size-3" aria-hidden="true" />
                            <span>{t("readerStudio.handoff.openInDeepEditShort")}</span>
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {/* 3. Open reader questions */}
          {chapterMemory.openQuestions.length > 0 ? (
            <section className="space-y-2">
              <h4 className="text-xs font-semibold text-foreground">
                {t("readerStudio.reader.questionsLabel")}
              </h4>
              <ul className="space-y-1.5">
                {chapterMemory.openQuestions.map((question, idx) => (
                  <li key={idx} className="space-y-1 text-xs leading-5 text-foreground/85">
                    <div className="flex items-start gap-2">
                      <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-primary/60" aria-hidden="true" />
                      <span className="min-w-0 flex-1">{question}</span>
                    </div>
                    {!preview ? (
                      <div className="flex flex-wrap items-center gap-2 pl-3.5">
                        <button
                          type="button"
                          disabled={enqueueIssueMutation.isPending}
                          onClick={() =>
                            enqueueIssueMutation.mutate({
                              reason: question,
                              readerFeedback: t("readerStudio.handoff.labeledNote", {
                                label: t("readerStudio.reader.questionsLabel"),
                                text: question,
                              }),
                            })
                          }
                          className="inline-flex items-center gap-0.5 text-[11px] text-primary/85 hover:text-primary hover:underline"
                        >
                          <ListPlus className="size-3" aria-hidden="true" />
                          <span>{t("readerStudio.handoff.addToRevisionPlanShort")}</span>
                        </button>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {/* 4. Interactive quote anchors highlighting LEFT prose directly in-place */}
          {chapterMemory.verifiedQuotes.length > 0 ? (
            <section className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs font-semibold text-foreground">
                  {t("readerStudio.inspector.locateQuotesHeading")}
                </h4>
                <span className="text-[11px] text-muted-foreground">
                  {t("readerStudio.inspector.clickToHighlightProse")}
                </span>
              </div>
              <div className="space-y-1.5">
                {dedupeVerifiedQuotes(chapterMemory.verifiedQuotes).map((quote) => (
                  <button
                    key={quote.exactQuote}
                    type="button"
                    title={quote.exactQuote}
                    onClick={() => handleQuoteClick(quote.exactQuote, quote.occurrences.length)}
                    className="group flex w-full items-start gap-2 rounded-lg border-l-2 border-primary/40 bg-background/80 px-2.5 py-2 text-left text-xs leading-5 text-foreground/85 transition-colors hover:border-primary hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                  >
                    <span className="min-w-0 flex-1">
                      {t("readerStudio.punctuation.quoteOpen")}
                      {formatScannableQuote(quote.exactQuote, 56)}
                      {t("readerStudio.punctuation.quoteClose")}
                    </span>
                    <span className="mt-0.5 inline-flex shrink-0 items-center gap-0.5 text-[11px] font-medium text-primary/80 group-hover:text-primary">
                      <Crosshair className="size-3" aria-hidden="true" />
                      <span>{t("readerStudio.inspector.locateShort")}</span>
                    </span>
                  </button>
                ))}
              </div>
            </section>
          ) : null}

          {/* 5. Understood events collapsed by default */}
          {chapterMemory.understoodEvents.length > 0 ? (
            <details className="group rounded-lg bg-muted/25 px-3 py-2.5">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-xs font-medium text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
                <span className="inline-flex items-center gap-1.5">
                  <ChevronRight className="size-3.5 transition-transform group-open:rotate-90" aria-hidden="true" />
                  <span>
                    {t("readerStudio.inspector.understoodSummaryToggle", {
                      count: chapterMemory.understoodEvents.length,
                    })}
                  </span>
                </span>
              </summary>
              <ol className="mt-2.5 space-y-1.5 border-t border-border/50 pt-2.5 text-xs leading-5 text-foreground/80">
                {chapterMemory.understoodEvents.map((event, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <span className="shrink-0 tabular-nums text-muted-foreground">{idx + 1}.</span>
                    <span className="min-w-0 flex-1">{event}</span>
                  </li>
                ))}
              </ol>
            </details>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-3">
            <p className="text-[11px] leading-4 text-muted-foreground">
              {t("readerStudio.inspector.aiReaderDisclaimerShort")}
            </p>
            <div className="flex items-center gap-2">
              {onSwitchToSecondDraft ? (
                <button
                  type="button"
                  onClick={onSwitchToSecondDraft}
                  className="shrink-0 text-[11px] font-medium text-primary hover:underline"
                >
                  {t("readerStudio.inspector.goToSecondDraftInline")}
                </button>
              ) : null}
              {onOpenStudioTab ? (
                <button
                  type="button"
                  onClick={() => onOpenStudioTab("reader")}
                  className="shrink-0 text-[11px] text-muted-foreground hover:text-foreground hover:underline"
                >
                  {t("readerStudio.inspector.fullBookCurveLink")}
                </button>
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
