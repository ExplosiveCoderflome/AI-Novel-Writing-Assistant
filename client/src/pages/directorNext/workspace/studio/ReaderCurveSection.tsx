import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AlertCircle, ArrowUpRight, BookOpenCheck, ChevronRight, Crosshair, ListPlus, Loader2, Maximize2, Sparkles } from "lucide-react";
import type {
  IndependentReaderChapterMemory,
  IndependentReaderRunResult,
  ReaderPersonaType,
  VerifiedQuoteMatch,
} from "@ai-novel/shared/types/novel";
import { enqueueNovelSecondDraftIssue, runNovelIndependentReader } from "@/api/novel";
import { ResizableWorkspace } from "@/components/layout/resizableWorkspace";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { localizeMessage, presentErrorMessage, useTranslation } from "@/i18n";
import { useLLMStore } from "@/store/llmStore";
import type { DirectorEditorRevisionFocus, DirectorEditorRevisionQueueItem } from "../editing/DirectorChapterEditor";
import { StudioEmptyState } from "./StudioEmptyState";
import { StudioFeatureIntro } from "./StudioFeatureIntro";
import { buildReaderBeforeAfterComparison } from "./readerBeforeAfterComparison";
import { ReaderBeforeAfterComparisonCard } from "./ReaderBeforeAfterComparisonCard";
import {
  dedupeVerifiedQuotes,
  formatScannableQuote,
  resolveChapterReaderAttentionNotes,
} from "./readerNoteFormatting";
import {
  clearReaderStudioCache,
  loadReaderStudioCache,
  saveReaderStudioRunCache,
  updateReaderStudioCacheSelection,
} from "./studioLocalCache";

export interface ReaderQuoteLocateRequest {
  chapterId: string;
  chapterOrder: number;
  quote: string;
  occurrenceIndex: number;
  occurrences: VerifiedQuoteMatch["occurrences"];
}

interface ReaderCurveSectionProps {
  novelId: string;
  maxReadableChapterOrder: number;
  preview?: boolean;
  onHandoffToBookEdit?: (prompt: string) => void;
  rangePrefill?: {
    fromChapterOrder: number;
    toChapterOrder: number;
    nonce: number;
  } | null;
  /** Only called from an explicit click; the parent decides whether moving focus is appropriate. */
  onLocateQuote?: (request: ReaderQuoteLocateRequest) => void;
  onInspectChapterInProse?: (
    chapterId: string,
    tab: "reader" | "second_draft",
    quote?: string,
    occurrenceIndex?: number,
  ) => void;
  onOpenChapterDeepEdit?: (
    chapterId: string,
    revisionFocus?: DirectorEditorRevisionFocus | null,
    queue?: DirectorEditorRevisionQueueItem[],
    queueIndex?: number,
  ) => void;
  onOpenSecondDraftTab?: () => void;
  onOpenProductionFlow?: () => void;
  onOpenPreferences?: () => void;
}

interface ReaderRunRequest {
  fromChapterOrder: number;
  toChapterOrder: number;
  persona: ReaderPersonaType;
  standalone: boolean;
}

function formatDelta(current: number, previous: number | undefined): string {
  if (previous === undefined) return "";
  const delta = current - previous;
  return ` (${delta > 0 ? "+" : ""}${delta})`;
}

function speculationBadgeTone(kind: "speculation" | "gap" | "misreading" | "note"): string {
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

function formatCacheTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function ReaderCurveSection({
  novelId,
  maxReadableChapterOrder,
  preview = false,
  onHandoffToBookEdit,
  rangePrefill = null,
  onLocateQuote,
  onInspectChapterInProse,
  onOpenChapterDeepEdit,
  onOpenSecondDraftTab,
  onOpenProductionFlow,
  onOpenPreferences,
}: ReaderCurveSectionProps) {
  const { t } = useTranslation("directorNext");
  const queryClient = useQueryClient();
  const llm = useLLMStore();
  const initialCacheRef = useRef(preview ? null : loadReaderStudioCache(novelId));
  const initialPersona: ReaderPersonaType = initialCacheRef.current?.activePersona ?? "target_reader";
  const initialEntry = initialCacheRef.current?.byPersona[initialPersona] ?? null;
  const clampOrder = (order: number) => Math.max(1, Math.min(order, Math.max(1, maxReadableChapterOrder || 1)));

  const [persona, setPersona] = useState<ReaderPersonaType>(initialPersona);
  const [fromOrder, setFromOrder] = useState(() =>
    initialEntry ? clampOrder(initialEntry.fromOrder) : 1,
  );
  const [toOrder, setToOrder] = useState(() =>
    initialEntry
      ? clampOrder(Math.max(initialEntry.fromOrder, initialEntry.toOrder))
      : Math.max(1, Math.min(maxReadableChapterOrder || 1, 10)),
  );
  const [standalone, setStandalone] = useState(() => Boolean(initialEntry?.standalone));
  const [run, setRun] = useState<{
    result: IndependentReaderRunResult;
    baseline: IndependentReaderRunResult | null;
  } | null>(() => (initialEntry ? { result: initialEntry.result, baseline: initialEntry.baseline } : null));
  const [restoredCacheAt, setRestoredCacheAt] = useState<string | null>(() => initialEntry?.savedAt ?? null);
  const previousRunsRef = useRef<Map<string, IndependentReaderRunResult>>(new Map());
  const seededCacheKeysRef = useRef(false);
  if (!seededCacheKeysRef.current && initialCacheRef.current) {
    seededCacheKeysRef.current = true;
    for (const [cachedPersona, entry] of Object.entries(initialCacheRef.current.byPersona)) {
      if (!entry) continue;
      const key = JSON.stringify({
        fromChapterOrder: entry.fromOrder,
        toChapterOrder: entry.toOrder,
        persona: cachedPersona,
        standalone: entry.standalone,
      });
      previousRunsRef.current.set(key, entry.result);
    }
  }
  const [quoteCursors, setQuoteCursors] = useState<Record<string, number>>({});
  const [selectedMemoryChapterId, setSelectedMemoryChapterId] = useState<string | null>(
    () => initialEntry?.selectedMemoryChapterId ?? initialEntry?.result.chapterMemories[0]?.chapterId ?? null,
  );
  const result = run?.result ?? null;
  const baselineMemories = new Map(run?.baseline?.chapterMemories.map((mem) => [mem.chapterId, mem]));
  const activeMemory = result?.chapterMemories.find((mem) => mem.chapterId === selectedMemoryChapterId)
    ?? result?.chapterMemories[0]
    ?? null;

  const handleSelectPersona = (nextPersona: ReaderPersonaType) => {
    setPersona(nextPersona);
    if (preview) return;
    const cached = loadReaderStudioCache(novelId);
    const nextEntry = cached?.byPersona[nextPersona] ?? null;
    if (nextEntry) {
      setRun({ result: nextEntry.result, baseline: nextEntry.baseline });
      setFromOrder(clampOrder(nextEntry.fromOrder));
      setToOrder(clampOrder(Math.max(nextEntry.fromOrder, nextEntry.toOrder)));
      setStandalone(Boolean(nextEntry.standalone));
      setSelectedMemoryChapterId(
        nextEntry.selectedMemoryChapterId ?? nextEntry.result.chapterMemories[0]?.chapterId ?? null,
      );
      setRestoredCacheAt(nextEntry.savedAt);
    } else {
      setRun(null);
      setSelectedMemoryChapterId(null);
      setRestoredCacheAt(null);
    }
    setQuoteCursors({});
    updateReaderStudioCacheSelection({ novelId, persona: nextPersona });
  };

  const handleSelectMemoryChapter = (chapterId: string) => {
    setSelectedMemoryChapterId(chapterId);
    if (!preview) {
      updateReaderStudioCacheSelection({ novelId, persona, selectedMemoryChapterId: chapterId });
    }
  };

  const handleClearLocalCache = () => {
    clearReaderStudioCache(novelId, persona);
    setRun(null);
    setRestoredCacheAt(null);
    setSelectedMemoryChapterId(null);
    setQuoteCursors({});
  };

  useEffect(() => {
    if (!rangePrefill) return;
    const safeFrom = Math.max(1, Math.min(rangePrefill.fromChapterOrder, maxReadableChapterOrder || 1));
    const safeTo = Math.max(safeFrom, Math.min(rangePrefill.toChapterOrder, maxReadableChapterOrder || safeFrom));
    setFromOrder(safeFrom);
    setToOrder(safeTo);
  }, [rangePrefill?.nonce, maxReadableChapterOrder]);

  const runMutation = useMutation({
    mutationFn: async (request: ReaderRunRequest) => {
      const response = await runNovelIndependentReader(novelId, {
        fromChapterOrder: request.fromChapterOrder,
        toChapterOrder: request.toChapterOrder,
        persona: request.persona,
        mode: "cumulative_chapter_read",
        standaloneMode: request.standalone,
        includeCurveDiagnosis: request.toChapterOrder - request.fromChapterOrder + 1 >= 3,
        provider: llm.provider,
        model: llm.model,
      });
      if (!response.success || !response.data) {
        throw new Error(response.error || t("readerStudio.reader.runError"));
      }
      return response.data;
    },
    onSuccess: (data, request) => {
      const key = JSON.stringify(request);
      const localBaseline = previousRunsRef.current.get(key) ?? null;
      const serverBaseline: IndependentReaderRunResult | null =
        !localBaseline && data.baselineChapterMemories && data.baselineChapterMemories.length > 0
          ? {
            ...data,
            chapterMemories: data.baselineChapterMemories,
            readingCurve: data.baselineChapterMemories.map((m) => ({
              chapterOrder: m.chapterOrder,
              chapterId: m.chapterId,
              chapterTitle: m.chapterTitle,
              interestScore: m.continueReadingInterest,
              fatigueLevel: m.fatigueLevel,
              stale: m.stale,
            })),
            dropZones: [],
          }
          : null;
      const baseline = localBaseline ?? serverBaseline;
      const firstChapterId = data.chapterMemories[0]?.chapterId ?? null;
      setRun({ result: data, baseline });
      previousRunsRef.current.set(key, data);
      setSelectedMemoryChapterId(firstChapterId);
      setQuoteCursors({});
      setRestoredCacheAt(null);
      if (!preview) {
        saveReaderStudioRunCache({
          novelId,
          persona: request.persona,
          entry: {
            result: data,
            baseline,
            fromOrder: request.fromChapterOrder,
            toOrder: request.toChapterOrder,
            standalone: request.standalone,
            selectedMemoryChapterId: firstChapterId,
            savedAt: new Date().toISOString(),
          },
        });
      }
      void queryClient.invalidateQueries({ queryKey: ["novel-v1-reader-memories", novelId] });
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("readerStudio.reader.runError"));
    },
  });

  const enqueueIssueMutation = useMutation({
    mutationFn: async (input: {
      chapterId?: string;
      chapterOrder: number;
      reason: string;
      readerFeedback: string;
      priority?: "p0" | "p1" | "p2";
      affectedChapterOrders?: number[];
      targetQuote?: string | null;
    }) => {
      const response = await enqueueNovelSecondDraftIssue(novelId, {
        chapterId: input.chapterId,
        chapterOrder: input.chapterOrder,
        pass: "structure",
        priority: input.priority ?? "p1",
        source: "independent_reader",
        reason: input.reason,
        readerFeedback: input.readerFeedback,
        targetQuote: input.targetQuote ?? null,
        affectedChapterOrders: input.affectedChapterOrders ?? [input.chapterOrder],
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

  const beforeAfterComparison = buildReaderBeforeAfterComparison(run?.baseline, run?.result);

  const startRead = () => {
    const safeFrom = Math.max(1, Math.min(fromOrder, maxReadableChapterOrder));
    const safeTo = standalone ? safeFrom : Math.max(safeFrom, Math.min(toOrder, maxReadableChapterOrder));
    runMutation.mutate({ fromChapterOrder: safeFrom, toChapterOrder: safeTo, persona, standalone });
  };

  const readChapterAlone = (chapterOrder: number) => {
    setStandalone(true);
    setFromOrder(chapterOrder);
    runMutation.mutate({ fromChapterOrder: chapterOrder, toChapterOrder: chapterOrder, persona, standalone: true });
  };

  const locateQuote = (mem: IndependentReaderChapterMemory, quote: VerifiedQuoteMatch) => {
    const cursorKey = JSON.stringify([mem.chapterId, quote.exactQuote]);
    const occurrenceIndex = (quoteCursors[cursorKey] ?? 0) % Math.max(1, quote.occurrences.length);
    setQuoteCursors((current) => ({ ...current, [cursorKey]: occurrenceIndex + 1 }));
    onLocateQuote?.({
      chapterId: mem.chapterId,
      chapterOrder: mem.chapterOrder,
      quote: quote.exactQuote,
      occurrenceIndex,
      occurrences: quote.occurrences,
    });
  };

  const gapChapterOrder = result?.continuityBlocked
    ? (result.blockedChapterOrder
      ?? (result.missingChapterOrders?.length
        && result.continuityWarningUiMessage?.key === "serviceErrors:readerContinuityMissingChapters"
        ? result.missingChapterOrders[result.missingChapterOrders.length - 1] + 1
        : null))
    : null;

  if (maxReadableChapterOrder < 1) {
    return (
      <StudioEmptyState
        icon={BookOpenCheck}
        title={t("readerStudio.emptyState.readerTitle")}
        description={t("readerStudio.reader.noReadableChapters")}
        preview={preview}
        onOpenProductionFlow={onOpenProductionFlow}
        onOpenPreferences={onOpenPreferences}
      />
    );
  }

  return (
    <div className="space-y-5">
      {/* Crisp single-row editorial command bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/60 bg-background px-3.5 py-2.5">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div className="inline-flex items-center gap-2">
            <span className="text-xs font-medium text-muted-foreground">{t("readerStudio.reader.personaLabel")}</span>
            <div className="inline-flex rounded-lg bg-muted/45 p-0.5">
              {(
                [
                  { value: "target_reader", label: t("readerStudio.reader.personaTarget") },
                  { value: "senior_editor", label: t("readerStudio.reader.personaEditor") },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  disabled={preview || runMutation.isPending}
                  onClick={() => handleSelectPersona(opt.value)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    persona === opt.value
                      ? "bg-background text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="inline-flex items-center gap-2 text-xs text-muted-foreground">
            <label className="inline-flex items-center gap-1.5">
              <span>{t(standalone ? "readerStudio.reader.singleChapter" : "readerStudio.reader.fromChapter")}</span>
              <input
                type="number"
                min={1}
                max={maxReadableChapterOrder}
                value={fromOrder}
                disabled={preview || runMutation.isPending}
                onChange={(e) => setFromOrder(Math.max(1, Number(e.target.value) || 1))}
                className="h-8 w-16 rounded-md border border-input bg-background px-2 text-xs text-foreground tabular-nums"
              />
            </label>
            {standalone ? null : (
              <>
                <span aria-hidden="true">—</span>
                <label className="inline-flex items-center gap-1.5">
                  <span>{t("readerStudio.reader.toChapter")}</span>
                  <input
                    type="number"
                    min={1}
                    max={maxReadableChapterOrder}
                    value={toOrder}
                    disabled={preview || runMutation.isPending}
                    onChange={(e) => setToOrder(Math.max(1, Number(e.target.value) || 1))}
                    className="h-8 w-16 rounded-md border border-input bg-background px-2 text-xs text-foreground tabular-nums"
                  />
                </label>
              </>
            )}
          </div>

          <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
            <input
              type="checkbox"
              checked={standalone}
              disabled={preview || runMutation.isPending}
              onChange={(e) => setStandalone(e.target.checked)}
              className="size-3.5 rounded border-input"
            />
            <span>{t("readerStudio.reader.standaloneLabel")}</span>
          </label>
        </div>

        <Button
          type="button"
          size="sm"
          className="h-8 gap-1.5 px-3 text-xs"
          disabled={preview || runMutation.isPending}
          onClick={startRead}
        >
          {runMutation.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <BookOpenCheck className="size-3.5" />}
          <span>{runMutation.isPending ? t("readerStudio.reader.running") : t("readerStudio.reader.runAction")}</span>
        </Button>
      </div>

      {!result ? (
        <StudioFeatureIntro
          icon={BookOpenCheck}
          title={t("readerStudio.featureIntro.reader.title")}
          summary={t("readerStudio.featureIntro.reader.summary")}
          running={runMutation.isPending}
          runningHint={t("readerStudio.featureIntro.reader.runningHint", {
            from: fromOrder,
            to: standalone ? fromOrder : Math.max(fromOrder, toOrder),
          })}
          sections={{
            purposeTitle: t("readerStudio.featureIntro.purposeHeading"),
            purposeItems: [
              t("readerStudio.featureIntro.reader.purpose1"),
              t("readerStudio.featureIntro.reader.purpose2"),
              t("readerStudio.featureIntro.reader.purpose3"),
            ],
            benefitsTitle: t("readerStudio.featureIntro.benefitsHeading"),
            benefitsItems: [
              t("readerStudio.featureIntro.reader.benefit1"),
              t("readerStudio.featureIntro.reader.benefit2"),
              t("readerStudio.featureIntro.reader.benefit3"),
            ],
            workflowTitle: t("readerStudio.featureIntro.workflowHeading"),
            workflowSteps: [
              t("readerStudio.featureIntro.reader.step1"),
              t("readerStudio.featureIntro.reader.step2"),
              t("readerStudio.featureIntro.reader.step3"),
            ],
          }}
          footnote={t("readerStudio.featureIntro.reader.footnote")}
        />
      ) : (
        <div className="space-y-6">
          {restoredCacheAt && !preview ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-primary/[0.05] px-3.5 py-2 text-xs text-muted-foreground">
              <span>{t("readerStudio.reader.restoredFromLocalCache", { time: formatCacheTime(restoredCacheAt) })}</span>
              <button
                type="button"
                onClick={handleClearLocalCache}
                className="font-medium text-foreground/80 underline-offset-2 hover:text-foreground hover:underline"
              >
                {t("readerStudio.reader.clearLocalCache")}
              </button>
            </div>
          ) : null}
          <p className="rounded-md bg-muted/40 px-3.5 py-2.5 text-xs leading-5 text-muted-foreground">
            {localizeMessage(result.disclaimerUiMessage, result.disclaimer)}
          </p>

          {result.continuityWarningUiMessage ? (
            <div role="alert" className="space-y-2 rounded-md border border-amber-500/40 bg-amber-50/60 px-3.5 py-2.5 text-xs leading-5 text-foreground dark:bg-amber-950/20">
              <p>{localizeMessage(result.continuityWarningUiMessage, result.continuityWarning)}</p>
              {gapChapterOrder !== null && !preview ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 text-xs"
                  disabled={runMutation.isPending}
                  onClick={() => readChapterAlone(gapChapterOrder)}
                >
                  {t("readerStudio.reader.readAloneAction", { order: gapChapterOrder })}
                </Button>
              ) : null}
            </div>
          ) : null}

          {result.inheritedMemoryChapterOrder ? (
            <p className="text-xs text-muted-foreground">
              {t("readerStudio.reader.inheritedMemory", { order: result.inheritedMemoryChapterOrder })}
            </p>
          ) : null}
          {result.staleChapterOrders.length > 0 ? (
            <p className="text-xs text-muted-foreground">
              {t("readerStudio.reader.staleMemories", { chapters: result.staleChapterOrders.join(", ") })}
            </p>
          ) : null}
          {run?.baseline ? (
            <p className="text-xs text-muted-foreground">{t("readerStudio.reader.comparisonNote")}</p>
          ) : null}

          {beforeAfterComparison ? (
            <ReaderBeforeAfterComparisonCard comparison={beforeAfterComparison} />
          ) : null}

          <section className="space-y-3">
            <h3 className="text-sm font-semibold text-foreground">{t("readerStudio.reader.curveHeading")}</h3>
            {result.curveInsufficientDataReason ? (
              <p className="text-xs text-muted-foreground">
                {localizeMessage(result.curveInsufficientDataReasonUiMessage, result.curveInsufficientDataReason)}
              </p>
            ) : (
              <div className="h-56 w-full rounded-lg bg-muted/25 p-3">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={result.readingCurve}>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                    <XAxis dataKey="chapterOrder" tick={{ fontSize: 12 }} />
                    <YAxis domain={[0, 100]} tick={{ fontSize: 12 }} />
                    <Tooltip />
                    <Area
                      type="monotone"
                      dataKey="interestScore"
                      name={t("readerStudio.reader.interestSeries")}
                      stroke="hsl(var(--primary))"
                      fill="hsl(var(--primary) / 0.16)"
                      strokeWidth={2}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            )}
          </section>

          {result.dropZones.length > 0 ? (
            <section className="space-y-3">
              <h3 className="text-sm font-semibold text-foreground">{t("readerStudio.reader.dropZonesHeading")}</h3>
              <div className="divide-y divide-border/60 rounded-lg bg-amber-50/50 dark:bg-amber-950/20">
                {result.dropZones.map((zone) => (
                  <div key={`${zone.startChapterOrder}-${zone.endChapterOrder}`} className="space-y-2 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                        <AlertCircle className="size-4 text-amber-600" />
                        <span>
                          {t("readerStudio.reader.dropZoneRange", {
                            start: zone.startChapterOrder,
                            end: zone.endChapterOrder,
                            score: zone.averageInterest,
                          })}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {!preview ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-8 gap-1.5 text-xs"
                            disabled={enqueueIssueMutation.isPending}
                            onClick={() =>
                              enqueueIssueMutation.mutate({
                                chapterOrder: zone.startChapterOrder,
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
                            <ListPlus className="size-3.5" aria-hidden="true" />
                            <span>{t("readerStudio.handoff.addToRevisionPlan")}</span>
                          </Button>
                        ) : null}
                        {onHandoffToBookEdit && !preview ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-8 gap-1.5 text-xs"
                            onClick={() => onHandoffToBookEdit(zone.suggestedBookEditBrief)}
                          >
                            <Sparkles className="size-3.5" />
                            <span>{t("readerStudio.reader.handoffToBookEdit")}</span>
                          </Button>
                        ) : null}
                        {onOpenSecondDraftTab && !preview ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-8 px-2 text-xs text-muted-foreground hover:text-foreground"
                            onClick={onOpenSecondDraftTab}
                          >
                            {t("readerStudio.inspector.manageInFullSecondDraft")}
                          </Button>
                        ) : null}
                      </div>
                    </div>
                    <ul className="list-disc space-y-1 pl-5 text-xs leading-5 text-muted-foreground">
                      {zone.rootCauses.map((cause, idx) => <li key={idx}>{cause}</li>)}
                    </ul>
                    <p className="text-xs text-foreground/90">{zone.suggestedBookEditBrief}</p>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          <section className="space-y-3">
            <h3 className="text-sm font-semibold text-foreground">{t("readerStudio.reader.chapterNotesHeading")}</h3>
            {(() => {
              const chapterIndexPane = (
                <div className="h-full space-y-1 rounded-xl border border-border/60 bg-background p-2">
                  <div className="px-2 py-1 text-[11px] font-medium text-muted-foreground">
                    {t("readerStudio.studioModes.chapterIndexHeading")}
                  </div>
                  {result.chapterMemories.map((mem) => {
                    const selected = activeMemory?.chapterId === mem.chapterId;
                    return (
                      <button
                        key={mem.chapterId}
                        type="button"
                        onClick={() => handleSelectMemoryChapter(mem.chapterId)}
                        className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                          selected
                            ? "bg-primary/10 font-medium text-primary"
                            : "text-foreground/85 hover:bg-muted/50"
                        }`}
                      >
                        <span className="min-w-0 truncate">
                          {t("readerStudio.reader.chapterTitleLine", { order: mem.chapterOrder, title: mem.chapterTitle })}
                        </span>
                        <span className="shrink-0 tabular-nums text-muted-foreground">
                          {mem.continueReadingInterest}
                        </span>
                      </button>
                    );
                  })}
                </div>
              );

              const activeDetailPane = activeMemory ? (() => {
                const mem = activeMemory;
                const speculationTagLabel = (kind: "speculation" | "gap" | "misreading" | "note") => {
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
                const attentionNotes = resolveChapterReaderAttentionNotes(mem);
                return (
                  <article key={mem.chapterId} className="space-y-4 rounded-xl border border-border/60 bg-background p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/50 pb-3">
                      <div className="min-w-0 space-y-0.5">
                        <h4 className="text-sm font-semibold text-foreground">
                          {t("readerStudio.reader.chapterTitleLine", { order: mem.chapterOrder, title: mem.chapterTitle })}
                        </h4>
                        <div className="text-xs tabular-nums text-muted-foreground">
                          {t("readerStudio.reader.interestSeries")} {mem.continueReadingInterest}/100{formatDelta(mem.continueReadingInterest, baselineMemories.get(mem.chapterId)?.continueReadingInterest)} · {t("readerStudio.reader.fatigueSeries")} {mem.fatigueLevel}/10{formatDelta(mem.fatigueLevel, baselineMemories.get(mem.chapterId)?.fatigueLevel)}
                        </div>
                      </div>
                      {onInspectChapterInProse && !preview ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-8 gap-1.5 text-xs"
                          onClick={() => onInspectChapterInProse(mem.chapterId, "reader")}
                        >
                          <span>{t("readerStudio.inspector.inspectBesideProse")}</span>
                          <ArrowUpRight className="size-3.5" aria-hidden="true" />
                        </Button>
                      ) : null}
                    </div>
                    {baselineMemories.get(mem.chapterId)?.sourceContentHash === mem.sourceContentHash ? (
                      <p className="text-xs text-muted-foreground">{t("readerStudio.reader.proseUnchanged")}</p>
                    ) : null}
                    {mem.stale ? (
                      <p className="text-xs text-amber-700 dark:text-amber-400">
                        {localizeMessage(mem.staleReasonUiMessage, mem.staleReason)}
                      </p>
                    ) : null}

                    {/* 1-line verdict summary */}
                    <div className="space-y-1 rounded-lg bg-muted/30 px-3.5 py-2.5 text-xs leading-5">
                      <p className="text-foreground/90">{mem.emotionalShift}</p>
                      {mem.continueReadingReason ? (
                        <p className="text-muted-foreground">{mem.continueReadingReason}</p>
                      ) : null}
                    </div>

                    {/* Actionable items first: structured notes, with legacy string fallback */}
                    {attentionNotes.length > 0 ? (
                      <div className="space-y-2">
                        <div className="text-xs font-semibold text-foreground">
                          {t("readerStudio.reader.speculationsLabel")}
                        </div>
                        <ul className="space-y-1.5">
                          {attentionNotes.map((parsed, idx) => (
                            <li key={idx} className="flex flex-wrap items-start justify-between gap-2 text-xs leading-5 text-foreground/85">
                              <div className="flex min-w-0 flex-1 items-start gap-2">
                                <span className={`mt-0.5 shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${speculationBadgeTone(parsed.kind)}`}>
                                  {speculationTagLabel(parsed.kind)}
                                </span>
                                <span className="min-w-0 flex-1">{parsed.text}</span>
                              </div>
                              {!preview ? (
                                <div className="flex shrink-0 items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={enqueueIssueMutation.isPending}
                                    onClick={() =>
                                      enqueueIssueMutation.mutate({
                                        chapterId: mem.chapterId,
                                        chapterOrder: mem.chapterOrder,
                                        reason: parsed.text,
                                        readerFeedback: t("readerStudio.handoff.labeledNote", {
                                          label: speculationTagLabel(parsed.kind),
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
                                        onOpenChapterDeepEdit(mem.chapterId, {
                                          key: `reader-spec:${mem.chapterId}:${idx}:${Date.now()}`,
                                          source: "independent_reader",
                                          title: `${t("readerStudio.handoff.sourceReader")} · ${speculationTagLabel(parsed.kind)}`,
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
                      </div>
                    ) : null}

                    {mem.openQuestions.length > 0 ? (
                      <div className="space-y-2">
                        <div className="text-xs font-semibold text-foreground">
                          {t("readerStudio.reader.questionsLabel")}
                        </div>
                        <ul className="space-y-1.5">
                          {mem.openQuestions.map((question, idx) => (
                            <li key={idx} className="flex flex-wrap items-start justify-between gap-2 text-xs leading-5 text-foreground/85">
                              <div className="flex min-w-0 flex-1 items-start gap-2">
                                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-primary/60" aria-hidden="true" />
                                <span className="min-w-0 flex-1">{question}</span>
                              </div>
                              {!preview ? (
                                <button
                                  type="button"
                                  disabled={enqueueIssueMutation.isPending}
                                  onClick={() =>
                                    enqueueIssueMutation.mutate({
                                      chapterId: mem.chapterId,
                                      chapterOrder: mem.chapterOrder,
                                      reason: question,
                                      readerFeedback: t("readerStudio.handoff.labeledNote", {
                                        label: t("readerStudio.reader.questionsLabel"),
                                        text: question,
                                      }),
                                    })
                                  }
                                  className="inline-flex shrink-0 items-center gap-0.5 text-[11px] text-primary/85 hover:text-primary hover:underline"
                                >
                                  <ListPlus className="size-3" aria-hidden="true" />
                                  <span>{t("readerStudio.handoff.addToRevisionPlanShort")}</span>
                                </button>
                              ) : null}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}

                    {mem.verifiedQuotes.length > 0 ? (
                      <div className="space-y-2">
                        <div className="text-xs font-semibold text-foreground">
                          {t("readerStudio.reader.verifiedQuotesLabel")}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {dedupeVerifiedQuotes(mem.verifiedQuotes).map((q) => {
                            const label = `${t("readerStudio.punctuation.quoteOpen")}${formatScannableQuote(q.exactQuote, 52)}${t("readerStudio.punctuation.quoteClose")}`;
                            return onLocateQuote && !preview ? (
                              <button
                                key={q.exactQuote}
                                type="button"
                                title={q.exactQuote}
                                className="inline-flex items-center gap-1 rounded-md border-l-2 border-primary/40 bg-muted/40 px-2.5 py-1 text-left text-xs text-foreground transition-colors hover:border-primary hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-primary"
                                onClick={() => locateQuote(mem, q)}
                              >
                                <Crosshair className="size-3 shrink-0 text-primary/75" aria-hidden="true" />
                                <span>{label}</span>
                                {q.occurrences.length > 1 ? (
                                  <span className="text-muted-foreground">
                                    {t("readerStudio.reader.quoteOccurrences", { total: q.occurrences.length })}
                                  </span>
                                ) : null}
                              </button>
                            ) : (
                              <span key={q.exactQuote} title={q.exactQuote} className="rounded-md bg-muted/40 px-2 py-1 text-xs text-foreground">
                                {label}
                              </span>
                            );
                          })}
                        </div>
                      </div>
                    ) : null}

                    {/* Understood events collapsed by default to eliminate wall-of-text fatigue */}
                    {mem.understoodEvents.length > 0 ? (
                      <details className="group rounded-lg bg-muted/25 px-3 py-2">
                        <summary className="flex cursor-pointer list-none items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
                          <ChevronRight className="size-3.5 transition-transform group-open:rotate-90" aria-hidden="true" />
                          <span>
                            {t("readerStudio.inspector.understoodSummaryToggle", { count: mem.understoodEvents.length })}
                          </span>
                        </summary>
                        <ol className="mt-2 space-y-1.5 border-t border-border/50 pt-2 text-xs leading-5 text-foreground/85">
                          {mem.understoodEvents.map((event, idx) => (
                            <li key={idx} className="flex items-start gap-2">
                              <span className="shrink-0 tabular-nums text-muted-foreground">{idx + 1}.</span>
                              <span className="min-w-0 flex-1">{event}</span>
                            </li>
                          ))}
                        </ol>
                      </details>
                    ) : null}

                    {mem.rejectedUnverifiedQuotes.length > 0 ? (
                      <p className="text-xs text-muted-foreground/80">
                        {t("readerStudio.reader.rejectedQuotesNotice", { count: mem.rejectedUnverifiedQuotes.length })}
                      </p>
                    ) : null}
                  </article>
                );
              })() : null;

              if (result.chapterMemories.length > 1) {
                return (
                  <ResizableWorkspace
                    id="director-reader-notes-layout"
                    className="min-h-0"
                    label={t("readerStudio.inspector.resizeReaderNotesLabel")}
                    defaultLeft={24}
                    minLeft={180}
                    minRight={360}
                    breakpoint={640}
                    anchorSide="left"
                    left={chapterIndexPane}
                    right={activeDetailPane}
                  />
                );
              }
              return activeDetailPane;
            })()}
          </section>
        </div>
      )}
    </div>
  );
}
