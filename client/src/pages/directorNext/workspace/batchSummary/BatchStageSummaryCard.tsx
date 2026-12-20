import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ClipboardCheck,
  Loader2,
  MoreHorizontal,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import { getBatchStageSummaryCoverage } from "@ai-novel/shared/types/director/batchStageSummary";
import type {
  BatchStageSummaryFollowUp,
  BatchStageSummaryHealthStatus,
  BatchStageSummaryHookStrength,
  BatchStageSummaryOutlineAlignment,
  BatchStageSummaryRange,
  BatchStageSummaryRecord,
  BatchStageSummarySceneCoverageStatus,
  BatchStageSummaryTransitionSmoothness,
} from "@ai-novel/shared/types/director/batchStageSummary";
import {
  generateDirectorBatchStageSummary,
  getDirectorBatchStageSummary,
  updateDirectorBatchStageSummarySettings,
} from "@/api/directorNext";
import { Button } from "@/components/ui/button";
import type { UiMessage } from "@ai-novel/shared/types/api";
import { i18n as uiI18n, localizeMessage, presentErrorMessage, useTranslation as useUiTranslation } from "@/i18n";
import { useLLMStore } from "@/store/llmStore";
import {
  buildFollowUpHandoffPrompt,
  buildFullRecapHandoffPrompt,
  resolveBatchStageSummaryPollInterval,
} from "./batchStageSummaryViewModel";
import {
  isFollowUpHandled,
  loadStageSummaryTriage,
  resolveFollowUpTriageState,
  saveStageSummaryTriage,
  type StageSummaryFollowUpTriageStatus,
  type StageSummaryTriageMap,
} from "./stageSummaryTriage";

export interface StageSummaryLocalRewriteRequest {
  chapterOrder: number;
  title: string;
  detail: string;
  instruction: string;
  quote: string | null;
}

export interface StageSummaryLocateQuoteRequest {
  chapterOrder: number;
  quote: string;
}

interface BatchStageSummaryCardProps {
  novelId: string;
  runId?: string | null;
  range: BatchStageSummaryRange;
  compact?: boolean;
  frameless?: boolean;
  externalRecord?: BatchStageSummaryRecord | null;
  onSelectChapterOrder?: (order: number) => void;
  onLocateQuote?: (request: StageSummaryLocateQuoteRequest) => void;
  onQuickLocalRewrite?: (request: StageSummaryLocalRewriteRequest) => void;
  onHandoffToBookEdit?: (prompt: string) => void;
  onGenerated?: (record: BatchStageSummaryRecord | null) => void;
}

function coverageDescription(record: BatchStageSummaryRecord): string | null {
  const details = record.coverageDetails;
  if (!details) return record.coverageNote;
  const notes: string[] = [];
  if (details.originalSpan) {
    notes.push(uiI18n.t("batchStageSummary.trailingRange", {
      ns: "directorNext", total: details.originalSpan, from: record.range.from, to: record.range.to,
    }));
  }
  if (details.excerpted) {
    notes.push(uiI18n.t("batchStageSummary.excerpts", { ns: "directorNext", excerpted: details.excerpted }));
  }
  if (details.skipped) {
    notes.push(uiI18n.t("batchStageSummary.excludedChapters", { ns: "directorNext", skipped: details.skipped }));
  }
  return notes.join(" ") || null;
}

function healthBadgeStyle(status: BatchStageSummaryHealthStatus): string {
  if (status === "on_track") {
    return "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
  }
  if (status === "minor_drift") {
    return "bg-amber-500/10 text-amber-700 dark:text-amber-300";
  }
  return "bg-destructive/10 text-destructive";
}

function healthLabelKey(status: BatchStageSummaryHealthStatus) {
  if (status === "on_track") return "batchStageSummary.healthOnTrack" as const;
  if (status === "minor_drift") return "batchStageSummary.healthMinorDrift" as const;
  return "batchStageSummary.healthNeedsAttention" as const;
}

function outlineLabelKey(status: BatchStageSummaryOutlineAlignment) {
  if (status === "aligned") return "batchStageSummary.outlineAligned" as const;
  if (status === "minor_drift") return "batchStageSummary.outlineMinorDrift" as const;
  return "batchStageSummary.outlineDrifted" as const;
}

function sceneLabelKey(status: BatchStageSummarySceneCoverageStatus) {
  if (status === "covered") return "batchStageSummary.sceneCovered" as const;
  if (status === "partial") return "batchStageSummary.scenePartial" as const;
  return "batchStageSummary.sceneMissing" as const;
}

function transitionLabelKey(status: BatchStageSummaryTransitionSmoothness) {
  if (status === "smooth") return "batchStageSummary.transitionSmooth" as const;
  if (status === "slightly_abrupt") return "batchStageSummary.transitionSlightlyAbrupt" as const;
  return "batchStageSummary.transitionBroken" as const;
}

function hookLabelKey(status: BatchStageSummaryHookStrength) {
  if (status === "strong") return "batchStageSummary.hookStrong" as const;
  if (status === "moderate") return "batchStageSummary.hookModerate" as const;
  return "batchStageSummary.hookWeak" as const;
}

function categoryLabelKey(category: BatchStageSummaryFollowUp["category"]) {
  if (category === "outline_drift") return "batchStageSummary.categoryOutlineDrift" as const;
  if (category === "missing_scene") return "batchStageSummary.categoryMissingScene" as const;
  if (category === "transition_gap") return "batchStageSummary.categoryTransitionGap" as const;
  return "batchStageSummary.categoryPacingHook" as const;
}

export function BatchStageSummaryCard({
  novelId,
  runId = null,
  range,
  compact = false,
  frameless = false,
  externalRecord,
  onSelectChapterOrder,
  onLocateQuote,
  onQuickLocalRewrite,
  onHandoffToBookEdit,
  onGenerated,
}: BatchStageSummaryCardProps) {
  useUiTranslation("directorNext");
  const queryClient = useQueryClient();
  const llm = useLLMStore();
  const [expanded, setExpanded] = useState(!compact);
  const [activeTab, setActiveTab] = useState<"followUps" | "chapters">("followUps");
  const [openTriageMenuId, setOpenTriageMenuId] = useState<string | null>(null);
  const [staleDiscardedNotice, setStaleDiscardedNotice] = useState(false);
  const [lastGenerateError, setLastGenerateError] = useState<{ text: string; descriptor?: UiMessage } | null>(null);
  const [triage, setTriage] = useState<StageSummaryTriageMap>({});
  const [hideHandled, setHideHandled] = useState(false);

  useEffect(() => {
    setStaleDiscardedNotice(false);
    setLastGenerateError(null);
  }, [novelId, range.from, range.to]);

  const queryKey = ["directorBatchStageSummary", novelId, range.from, range.to] as const;
  const query = useQuery({
    queryKey,
    queryFn: () => getDirectorBatchStageSummary(novelId, range),
    enabled: Boolean(novelId && range.from >= 1 && range.to >= range.from),
    retry: false,
    refetchInterval: (currentQuery) => resolveBatchStageSummaryPollInterval(currentQuery.state.data?.data),
  });

  const projection = query.data?.data ?? null;
  const serverInFlight = Boolean(projection?.inFlight);
  const autoRunOnBatchComplete = projection?.settings.autoRunOnBatchComplete ?? false;
  const record = externalRecord !== undefined ? externalRecord : (projection?.latest ?? null);
  const wasServerInFlightRef = useRef(false);

  useEffect(() => {
    if (record?.id) {
      setTriage(loadStageSummaryTriage(novelId, record.id));
      setActiveTab((record.summary?.suggestedFollowUps.length ?? 0) > 0 ? "followUps" : "chapters");
      setOpenTriageMenuId(null);
    } else {
      setTriage({});
    }
  }, [novelId, record?.id, record?.summary?.suggestedFollowUps.length]);

  function updateFollowUpStatus(itemId: string, nextStatus: StageSummaryFollowUpTriageStatus) {
    if (!record?.id) return;
    setTriage((previous) => {
      const next = { ...previous, [itemId]: nextStatus };
      saveStageSummaryTriage(novelId, record.id, next);
      return next;
    });
  }

  useEffect(() => {
    if (wasServerInFlightRef.current && !serverInFlight) {
      void queryClient.invalidateQueries({
        queryKey: ["directorBatchStageSummary", novelId],
      });
    }
    wasServerInFlightRef.current = serverInFlight;
  }, [novelId, queryClient, serverInFlight]);

  const settingsMutation = useMutation({
    mutationFn: (nextAutoRun: boolean) =>
      updateDirectorBatchStageSummarySettings(novelId, {
        autoRunOnBatchComplete: nextAutoRun,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: ["directorBatchStageSummary", novelId],
      });
    },
  });

  const generateMutation = useMutation({
    mutationFn: () =>
      generateDirectorBatchStageSummary(novelId, {
        from: range.from,
        to: range.to,
        runId,
        provider: llm.provider || undefined,
        model: llm.model || undefined,
      }),
    onSuccess: async (response) => {
      const payload = response.data;
      setStaleDiscardedNotice(Boolean(payload?.staleDiscarded));
      setLastGenerateError(payload?.error ? { text: payload.error, descriptor: payload.errorUiMessage } : null);
      if (payload?.record?.summary && !payload?.error) {
        setExpanded(true);
      }
      await queryClient.invalidateQueries({
        queryKey: ["directorBatchStageSummary", novelId],
      });
      onGenerated?.(payload?.record ?? null);
    },
  });

  const busy = generateMutation.isPending || serverInFlight;
  const coverage = record?.summary ? getBatchStageSummaryCoverage(record) : null;
  const coverageNote = record ? coverageDescription(record) : null;
  const actionLabel = busy
    ? uiI18n.t("batchStageSummary.generating", { ns: "directorNext" })
    : record?.status === "failed"
      ? uiI18n.t("batchStageSummary.retryButton", { ns: "directorNext" })
      : record?.status === "partial" && record.freshness.status === "fresh"
        ? uiI18n.t("batchStageSummary.supplementButton", { ns: "directorNext" })
        : record
          ? uiI18n.t("batchStageSummary.regenerateButton", { ns: "directorNext" })
          : uiI18n.t("batchStageSummary.generateButton", { ns: "directorNext" });

  const listSeparator = uiI18n.resolvedLanguage?.startsWith("en") ? ", " : "、";
  const changedOrdersLabel = record?.freshness.changedChapterOrders.join(listSeparator) ?? "";

  const autoRunFooter = (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-3">
      <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground hover:text-foreground">
        <input
          type="checkbox"
          className="h-3.5 w-3.5 accent-primary"
          checked={autoRunOnBatchComplete}
          disabled={settingsMutation.isPending || query.isLoading}
          onChange={(event) => settingsMutation.mutate(event.target.checked)}
        />
        <span>{uiI18n.t("batchStageSummary.autoRunLabel", { ns: "directorNext" })}</span>
      </label>
      <span className="text-[11px] text-muted-foreground">
        {uiI18n.t(
          autoRunOnBatchComplete
            ? "batchStageSummary.autoRunHintOn"
            : "batchStageSummary.autoRunHintOff",
          { ns: "directorNext" },
        )}
      </span>
    </div>
  );

  return (
    <section
      aria-label={uiI18n.t("batchStageSummary.title", { ns: "directorNext" })}
      className={frameless ? "space-y-4 text-sm" : "space-y-3 rounded-lg bg-muted/30 p-3.5 text-sm"}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {!frameless ? <ClipboardCheck className="size-4 shrink-0 text-primary" aria-hidden="true" /> : null}
          <h3 className={frameless ? "text-sm font-semibold text-foreground" : "font-medium text-foreground"}>
            {frameless
              ? uiI18n.t("batchStageSummary.historyRangeItem", {
                ns: "directorNext",
                from: range.from,
                to: range.to,
              })
              : uiI18n.t("batchStageSummary.titleWithRange", {
                ns: "directorNext",
                from: range.from,
                to: range.to,
              })}
          </h3>
          {record?.status === "completed" && record.summary ? (
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${healthBadgeStyle(record.summary.healthStatus)}`}
            >
              {uiI18n.t(healthLabelKey(record.summary.healthStatus), { ns: "directorNext" })}
            </span>
          ) : null}
          {record ? (
            <span className="text-xs text-muted-foreground">
              {uiI18n.t(
                record.triggerMode === "auto"
                  ? "batchStageSummary.triggerModeAuto"
                  : "batchStageSummary.triggerModeManual",
                { ns: "directorNext" },
              )}
            </span>
          ) : null}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            variant={record ? "outline" : "default"}
            disabled={busy || query.isLoading}
            onClick={() => {
              setStaleDiscardedNotice(false);
              setLastGenerateError(null);
              generateMutation.mutate();
            }}
          >
            {busy ? (
              <Loader2 className="mr-1.5 size-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="mr-1.5 size-3.5" aria-hidden="true" />
            )}
            {actionLabel}
          </Button>
        </div>
      </div>

      {!frameless ? autoRunFooter : null}

      {query.isError ? (
        <p role="alert" className="text-xs text-destructive">
          {uiI18n.t("batchStageSummary.loadFailed", { ns: "directorNext" })}
        </p>
      ) : null}

      {settingsMutation.isError ? (
        <p role="alert" className="text-xs text-destructive">
          {uiI18n.t("batchStageSummary.settingsSaveFailed", { ns: "directorNext" })}
        </p>
      ) : null}

      {generateMutation.isError ? (
        <p role="alert" className="text-xs text-destructive">
          {generateMutation.error instanceof Error
            ? presentErrorMessage(generateMutation.error)
            : uiI18n.t("batchStageSummary.failedUnknownError", { ns: "directorNext" })}
        </p>
      ) : null}

      {lastGenerateError && record?.summary ? (
        <div
          role="alert"
          className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive"
        >
          {uiI18n.t("batchStageSummary.regenerateFailedKeepingPrevious", {
            ns: "directorNext",
            error: localizeMessage(lastGenerateError.descriptor, lastGenerateError.text),
          })}
        </div>
      ) : null}

      {staleDiscardedNotice ? (
        <div
          role="status"
          className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200"
        >
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>{uiI18n.t("batchStageSummary.staleDiscardedNotice", { ns: "directorNext" })}</span>
        </div>
      ) : null}

      {record && record.freshness.status === "stale" ? (
        <div
          role="status"
          className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200"
        >
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>
            {uiI18n.t("batchStageSummary.staleBanner", {
              ns: "directorNext",
              chapters: changedOrdersLabel || `${range.from}-${range.to}`,
            })}
          </span>
        </div>
      ) : null}

      {serverInFlight && !generateMutation.isPending ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-md bg-primary/5 px-3 py-2 text-xs text-primary"
        >
          <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden="true" />
          <span>{uiI18n.t("batchStageSummary.backgroundGeneratingNotice", { ns: "directorNext" })}</span>
        </div>
      ) : null}

      {!record && !busy && !query.isLoading ? (
        <div className="space-y-1 text-xs text-muted-foreground">
          <p className="font-medium text-foreground/80">
            {uiI18n.t("batchStageSummary.emptyTitle", { ns: "directorNext" })}
          </p>
          <p>{uiI18n.t("batchStageSummary.emptyHint", { ns: "directorNext" })}</p>
        </div>
      ) : null}

      {record?.status === "failed" ? (
        <div
          role="alert"
          className="space-y-1 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-xs"
        >
          <p className="font-medium text-destructive">
            {uiI18n.t("batchStageSummary.failedTitle", { ns: "directorNext" })}
          </p>
          <p className="text-muted-foreground">
            {localizeMessage(record.errorUiMessage, record.error ?? "") || uiI18n.t("batchStageSummary.failedUnknownError", { ns: "directorNext" })}
          </p>
        </div>
      ) : null}

      {record?.summary && coverage ? (() => {
        const followUps = record.summary.suggestedFollowUps;
        const openFollowUpCount = followUps.filter(
          (item) => !isFollowUpHandled(triage[item.id] ?? "open"),
        ).length;
        const quotesByOrder = new Map(
          record.summary.chapterChecks.map((check) => [check.chapterOrder, check.evidenceQuotes]),
        );
        const visibleFollowUps = hideHandled
          ? followUps.filter((item) => !isFollowUpHandled(triage[item.id] ?? "open"))
          : followUps;
        const effectiveTab = followUps.length === 0 ? "chapters" : activeTab;

        return (
        <div className="space-y-4">
          <div className="space-y-3">
            <p className="text-[14px] leading-7 text-foreground">{record.summary.overallVerdict}</p>

            {record.summary.topPriorities.length > 0 ? (
              <div className="space-y-2 rounded-xl bg-amber-500/[0.06] px-4 py-3">
                <p className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                  {uiI18n.t("batchStageSummary.topPrioritiesTitle", { ns: "directorNext" })}
                </p>
                <ul className="space-y-1.5 text-[13px] leading-6 text-foreground/90">
                  {record.summary.topPriorities.map((priority, index) => (
                    <li key={`${index}:${priority}`} className="flex items-start gap-2">
                      <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500/80" aria-hidden="true" />
                      <span className="min-w-0 flex-1">{priority}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>
                {uiI18n.t("batchStageSummary.coverage", {
                  ns: "directorNext",
                  checked: coverage.checked,
                  total: coverage.total,
                  transitions: coverage.transitions,
                  pairs: coverage.totalTransitions,
                })}
              </span>
              {onHandoffToBookEdit && record.status === "completed" ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs text-primary"
                  onClick={() => onHandoffToBookEdit(buildFullRecapHandoffPrompt(record))}
                >
                  <Sparkles className="mr-1 size-3.5" aria-hidden="true" />
                  {uiI18n.t("batchStageSummary.handoffFullButton", { ns: "directorNext" })}
                </Button>
              ) : null}
            </div>

            {coverage.missingOrders.length > 0 ? (
              <p role="status" className="text-xs font-medium text-amber-900 dark:text-amber-200">
                {uiI18n.t("batchStageSummary.missingChapters", {
                  ns: "directorNext", chapters: coverage.missingOrders.join(listSeparator),
                })}
              </p>
            ) : null}
            {coverageNote ? (
              <p className="text-xs text-muted-foreground">{coverageNote}</p>
            ) : null}
          </div>

          {compact ? (
            <div className="flex items-center justify-between gap-2">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs"
                onClick={() => setExpanded((prev) => !prev)}
              >
                {expanded ? (
                  <ChevronUp className="mr-1 size-3.5" aria-hidden="true" />
                ) : (
                  <ChevronDown className="mr-1 size-3.5" aria-hidden="true" />
                )}
                {uiI18n.t(
                  expanded ? "batchStageSummary.collapseDetails" : "batchStageSummary.expandDetails",
                  { ns: "directorNext" },
                )}
              </Button>
            </div>
          ) : null}

          {(!compact || expanded) ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/50 pb-2.5">
                <div role="tablist" className="inline-flex items-center gap-1 rounded-lg bg-muted/55 p-1">
                  {followUps.length > 0 ? (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={effectiveTab === "followUps"}
                      onClick={() => setActiveTab("followUps")}
                      className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                        effectiveTab === "followUps"
                          ? "bg-background text-foreground shadow-xs"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {uiI18n.t("batchStageSummary.tabFollowUps", {
                        ns: "directorNext",
                        count: openFollowUpCount,
                      })}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    role="tab"
                    aria-selected={effectiveTab === "chapters"}
                    onClick={() => setActiveTab("chapters")}
                    className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                      effectiveTab === "chapters"
                        ? "bg-background text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {uiI18n.t("batchStageSummary.tabChapterDetails", {
                      ns: "directorNext",
                      count: record.summary.chapterChecks.length,
                    })}
                  </button>
                </div>

                {effectiveTab === "followUps" && openFollowUpCount < followUps.length ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-xs text-muted-foreground"
                    onClick={() => setHideHandled((prev) => !prev)}
                  >
                    {uiI18n.t(
                      hideHandled ? "batchStageSummary.triageShowAll" : "batchStageSummary.triageHideHandled",
                      { ns: "directorNext" },
                    )}
                  </Button>
                ) : null}
              </div>

              {effectiveTab === "followUps" && followUps.length > 0 ? (
                <div className="divide-y divide-border/50">
                  {visibleFollowUps.map((item) => {
                    const triageState = resolveFollowUpTriageState(item, triage, record.freshness);
                    const handled = isFollowUpHandled(triageState.status);
                    const primaryOrder = item.affectedChapterOrders[0];
                    const primaryQuote = quotesByOrder.get(primaryOrder)?.[0] ?? null;
                    const preferLocalRewrite = Boolean(
                      item.affectedChapterOrders.length === 1 && onQuickLocalRewrite && primaryOrder,
                    );
                    const menuOpen = openTriageMenuId === item.id;
                    return (
                      <div key={item.id} className={`space-y-2.5 py-3.5 first:pt-0 last:pb-0 ${handled ? "opacity-60" : ""}`}>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-md bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                            {uiI18n.t(categoryLabelKey(item.category), { ns: "directorNext" })}
                          </span>
                          <span className={`text-[13.5px] font-semibold text-foreground ${handled ? "line-through" : ""}`}>
                            {item.title}
                          </span>
                          {triageState.status === "resolved" ? (
                            <span className="rounded-md bg-emerald-500/10 px-2 py-0.5 text-[11px] text-emerald-700 dark:text-emerald-300">
                              {uiI18n.t("batchStageSummary.triageStatusResolved", { ns: "directorNext" })}
                            </span>
                          ) : triageState.status === "kept_original" ? (
                            <span className="rounded-md bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                              {uiI18n.t("batchStageSummary.triageStatusKeptOriginal", { ns: "directorNext" })}
                            </span>
                          ) : triageState.status === "deferred" ? (
                            <span className="rounded-md bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-700 dark:text-amber-300">
                              {uiI18n.t("batchStageSummary.triageStatusDeferred", { ns: "directorNext" })}
                            </span>
                          ) : null}
                          {triageState.needsRecheck ? (
                            <span className="rounded-md bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:text-amber-200">
                              {uiI18n.t("batchStageSummary.triageNeedsRecheck", { ns: "directorNext" })}
                            </span>
                          ) : null}
                        </div>

                        <p className="text-[13px] leading-6 text-muted-foreground">{item.detail}</p>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {preferLocalRewrite ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="default"
                                className="h-7 px-2.5 text-xs"
                                onClick={() =>
                                  onQuickLocalRewrite!({
                                    chapterOrder: primaryOrder,
                                    title: item.title,
                                    detail: item.detail,
                                    instruction: item.handoffPrompt,
                                    quote: primaryQuote,
                                  })
                                }
                              >
                                {uiI18n.t("batchStageSummary.quickLocalRewriteButton", { ns: "directorNext" })}
                              </Button>
                            ) : onHandoffToBookEdit ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="default"
                                className="h-7 px-2.5 text-xs"
                                onClick={() =>
                                  onHandoffToBookEdit(buildFollowUpHandoffPrompt(record, item))
                                }
                              >
                                <Sparkles className="mr-1 size-3" aria-hidden="true" />
                                {uiI18n.t("batchStageSummary.handoffItemButton", { ns: "directorNext" })}
                              </Button>
                            ) : null}

                            {preferLocalRewrite && onHandoffToBookEdit ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                                onClick={() =>
                                  onHandoffToBookEdit(buildFollowUpHandoffPrompt(record, item))
                                }
                              >
                                {uiI18n.t("batchStageSummary.handoffItemButton", { ns: "directorNext" })}
                              </Button>
                            ) : null}

                            {!preferLocalRewrite && onQuickLocalRewrite && primaryOrder ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                                onClick={() =>
                                  onQuickLocalRewrite({
                                    chapterOrder: primaryOrder,
                                    title: item.title,
                                    detail: item.detail,
                                    instruction: item.handoffPrompt,
                                    quote: primaryQuote,
                                  })
                                }
                              >
                                {uiI18n.t("batchStageSummary.quickLocalRewriteButton", { ns: "directorNext" })}
                              </Button>
                            ) : null}

                            {onSelectChapterOrder
                              ? item.affectedChapterOrders.slice(0, 2).map((order) => (
                                  <Button
                                    key={`${item.id}:ch:${order}`}
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                                    onClick={() => onSelectChapterOrder(order)}
                                  >
                                    {uiI18n.t("batchStageSummary.locateChapterButton", {
                                      ns: "directorNext",
                                      order,
                                    })}
                                  </Button>
                                ))
                              : null}
                          </div>

                          <div className="flex flex-wrap items-center gap-1">
                            {handled || triageState.status === "deferred" ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-xs text-muted-foreground"
                                onClick={() => updateFollowUpStatus(item.id, "open")}
                              >
                                {uiI18n.t("batchStageSummary.triageReopen", { ns: "directorNext" })}
                              </Button>
                            ) : (
                              <>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                                  onClick={() => {
                                    setOpenTriageMenuId(null);
                                    updateFollowUpStatus(item.id, "resolved");
                                  }}
                                >
                                  <Check className="mr-1 size-3" aria-hidden="true" />
                                  {uiI18n.t("batchStageSummary.triageMarkResolved", { ns: "directorNext" })}
                                </Button>
                                <Button
                                  type="button"
                                  size="icon"
                                  variant="ghost"
                                  className="size-7 text-muted-foreground"
                                  aria-label={uiI18n.t("batchStageSummary.moreTriageOptions", { ns: "directorNext" })}
                                  aria-expanded={menuOpen}
                                  onClick={() => setOpenTriageMenuId((prev) => (prev === item.id ? null : item.id))}
                                >
                                  <MoreHorizontal className="size-3.5" aria-hidden="true" />
                                </Button>
                              </>
                            )}
                          </div>
                        </div>

                        {menuOpen && !handled && triageState.status !== "deferred" ? (
                          <div className="flex flex-wrap items-center justify-end gap-1.5 pt-0.5">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-6 px-2 text-[11px]"
                              onClick={() => {
                                setOpenTriageMenuId(null);
                                updateFollowUpStatus(item.id, "kept_original");
                              }}
                            >
                              {uiI18n.t("batchStageSummary.triageKeepOriginal", { ns: "directorNext" })}
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-6 px-2 text-[11px]"
                              onClick={() => {
                                setOpenTriageMenuId(null);
                                updateFollowUpStatus(item.id, "deferred");
                              }}
                            >
                              {uiI18n.t("batchStageSummary.triageDefer", { ns: "directorNext" })}
                            </Button>
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              ) : null}

              {effectiveTab === "chapters" ? (
                <div className="space-y-5">
                  {record.summary.chapterChecks.length > 0 ? (
                    <div className="divide-y divide-border/50">
                      {record.summary.chapterChecks.map((check) => (
                        <details
                          key={`check:${check.chapterOrder}`}
                          open={check.outlineAlignment !== "aligned"}
                          className="group py-3 first:pt-0 last:pb-0"
                        >
                          <summary className="flex cursor-pointer list-none items-start justify-between gap-2 [&::-webkit-details-marker]:hidden">
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <ChevronRight className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden="true" />
                                <span className="text-[13.5px] font-semibold text-foreground">
                                  {uiI18n.t("batchStageSummary.chapterHeading", {
                                    ns: "directorNext",
                                    order: check.chapterOrder,
                                    title: check.chapterTitle,
                                  })}
                                </span>
                                <span className="rounded-full bg-muted/70 px-2 py-0.5 text-[11px] text-muted-foreground">
                                  {uiI18n.t(outlineLabelKey(check.outlineAlignment), {
                                    ns: "directorNext",
                                  })}
                                </span>
                              </div>
                              <p className="line-clamp-1 pl-5 text-xs text-muted-foreground group-open:hidden">
                                {check.highlightOrGap || check.alignmentNote}
                              </p>
                            </div>
                            {onSelectChapterOrder ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-7 shrink-0 px-2 text-xs text-muted-foreground hover:text-foreground"
                                onClick={(event) => {
                                  event.preventDefault();
                                  event.stopPropagation();
                                  onSelectChapterOrder(check.chapterOrder);
                                }}
                              >
                                {uiI18n.t("batchStageSummary.locateChapterButton", {
                                  ns: "directorNext",
                                  order: check.chapterOrder,
                                })}
                              </Button>
                            ) : null}
                          </summary>

                          <div className="mt-2.5 space-y-2.5 pl-5">
                            <p className="text-[13px] leading-6 text-muted-foreground">
                              {check.alignmentNote}
                            </p>
                            <p className="text-[13px] leading-6 text-foreground/90">
                              {check.highlightOrGap}
                            </p>
                            {check.sceneCoverage.length > 0 ? (
                              <div className="flex flex-wrap gap-1.5 pt-0.5">
                                {check.sceneCoverage.map((scene, index) => (
                                  <span
                                    key={`${check.chapterOrder}:scene:${index}`}
                                    title={scene.note || undefined}
                                    className="rounded-full bg-muted/55 px-2.5 py-0.5 text-[11px] text-muted-foreground"
                                  >
                                    {`${scene.sceneTitle} · ${uiI18n.t(sceneLabelKey(scene.status), {
                                      ns: "directorNext",
                                    })}`}
                                  </span>
                                ))}
                              </div>
                            ) : null}
                            {check.evidenceQuotes.length > 0 ? (
                              <div className="space-y-1.5 pt-1 text-xs text-muted-foreground">
                                <span className="text-[11px] font-medium">
                                  {uiI18n.t("batchStageSummary.evidenceQuotesLabel", {
                                    ns: "directorNext",
                                  })}
                                </span>
                                {check.evidenceQuotes.map((quote, index) => (
                                  <div
                                    key={`${check.chapterOrder}:q:${index}`}
                                    className="flex flex-wrap items-start justify-between gap-2 border-l-2 border-primary/30 pl-3"
                                  >
                                    <blockquote className="min-w-0 flex-1 text-[12.5px] leading-5 italic text-foreground/80">
                                      {quote}
                                    </blockquote>
                                    {onLocateQuote ? (
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="ghost"
                                        className="h-6 shrink-0 px-2 text-[11px] text-primary"
                                        onClick={() => onLocateQuote({ chapterOrder: check.chapterOrder, quote })}
                                      >
                                        {uiI18n.t("batchStageSummary.locateQuoteButton", { ns: "directorNext" })}
                                      </Button>
                                    ) : null}
                                  </div>
                                ))}
                              </div>
                            ) : null}
                          </div>
                        </details>
                      ))}
                    </div>
                  ) : null}

                  {record.summary.transitions.length > 0 ? (
                    <div className="space-y-2.5 border-t border-border/50 pt-4">
                      <p className="text-xs font-semibold text-muted-foreground">
                        {uiI18n.t("batchStageSummary.transitionsTitle", { ns: "directorNext" })}
                      </p>
                      <div className="space-y-2.5">
                        {record.summary.transitions.map((transition, index) => (
                          <div
                            key={`transition:${transition.fromOrder}-${transition.toOrder}:${index}`}
                            className="space-y-1 text-[13px]"
                          >
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-medium text-foreground">
                                {uiI18n.t("batchStageSummary.transitionPairLabel", {
                                  ns: "directorNext",
                                  from: transition.fromOrder,
                                  to: transition.toOrder,
                                })}
                              </span>
                              <span className="rounded-full bg-muted/60 px-2 py-0.5 text-[11px] text-muted-foreground">
                                {uiI18n.t(transitionLabelKey(transition.smoothness), {
                                  ns: "directorNext",
                                })}
                              </span>
                            </div>
                            <p className="leading-6 text-muted-foreground">{transition.note}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  <div className="space-y-2 border-t border-border/50 pt-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-xs font-semibold text-muted-foreground">
                        {uiI18n.t("batchStageSummary.pacingAndHooksTitle", { ns: "directorNext" })}
                      </p>
                      <span className="rounded-full bg-muted/60 px-2 py-0.5 text-[11px] text-muted-foreground">
                        {uiI18n.t(hookLabelKey(record.summary.pacingAndHooks.hookStrength), {
                          ns: "directorNext",
                        })}
                      </span>
                    </div>
                    <p className="text-[13px] leading-6 text-foreground/90">
                      <span className="mr-1.5 font-medium text-muted-foreground">
                        {uiI18n.t("batchStageSummary.payoffLabel", { ns: "directorNext" })}
                      </span>
                      {record.summary.pacingAndHooks.payoffVerdict}
                    </p>
                    <p className="text-[13px] leading-6 text-foreground/90">
                      <span className="mr-1.5 font-medium text-muted-foreground">
                        {uiI18n.t("batchStageSummary.rhythmLabel", { ns: "directorNext" })}
                      </span>
                      {record.summary.pacingAndHooks.rhythmNote}
                    </p>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
        );
      })() : null}

      {frameless ? autoRunFooter : null}
    </section>
  );
}
