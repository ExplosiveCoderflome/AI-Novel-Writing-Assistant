import { authorFeedback, createUiMessageError } from "../../../../i18n/index.ts";
import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ChevronDown, ChevronUp, LocateFixed, MessageCircle, RefreshCw, Sparkles } from "lucide-react";
import type {
  ChapterChangeReport,
  ChapterChangeSyncStatus,
  ChapterChangeSyncStepKey,
  ChapterChangeSyncStepStatus,
  ChapterNextBasisSourceKind,
} from "@ai-novel/shared/types/director/chapterChangeReport";
import { getChapterChangeReport, retryChapterSync } from "@/api/directorNext";
import { Button } from "@/components/ui/button";
import { formatNumber, i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import {
  buildChapterSyncAttentionSummary,
  summarizeChapterSyncRetryOutcome,
} from "./chapterChangeReportViewModel";

function syncStatusLabel(status: ChapterChangeSyncStatus): string {
  if (status === "complete") return uiI18n.t("dialogueAndChanges.syncStatusComplete", { ns: "directorNext" });
  if (status === "syncing") return uiI18n.t("dialogueAndChanges.syncStatusSyncing", { ns: "directorNext" });
  return uiI18n.t("dialogueAndChanges.syncStatusPartial", { ns: "directorNext" });
}

function syncStepStatusLabel(status: ChapterChangeSyncStepStatus): string {
  if (status === "complete") return uiI18n.t("dialogueAndChanges.syncStepComplete", { ns: "directorNext" });
  if (status === "syncing") return uiI18n.t("dialogueAndChanges.syncStepSyncing", { ns: "directorNext" });
  if (status === "failed") return uiI18n.t("dialogueAndChanges.syncStepFailed", { ns: "directorNext" });
  return uiI18n.t("dialogueAndChanges.syncStepStale", { ns: "directorNext" });
}

function sourceKindLabel(kind: ChapterNextBasisSourceKind): string {
  if (kind === "confirmed_fact") return uiI18n.t("dialogueAndChanges.sourceKindConfirmedFact", { ns: "directorNext" });
  if (kind === "planned") return uiI18n.t("dialogueAndChanges.sourceKindPlanned", { ns: "directorNext" });
  return uiI18n.t("dialogueAndChanges.sourceKindPendingCheck", { ns: "directorNext" });
}

function invocationStageLabel(stage: string | null | undefined): string {
  if (stage === "writer_draft" || stage === "chapter_initial_draft") {
    return uiI18n.t("dialogueAndChanges.invocationStageDraft", { ns: "directorNext" });
  }
  if (stage === "writer_extend" || stage === "length_recovery") {
    return uiI18n.t("dialogueAndChanges.invocationStageExtend", { ns: "directorNext" });
  }
  if (stage === "chapter_repair" || stage === "writer_repair" || stage === "chapter_patch") {
    return uiI18n.t("dialogueAndChanges.invocationStageRepair", { ns: "directorNext" });
  }
  if (stage === "chapter_acceptance") {
    return uiI18n.t("dialogueAndChanges.invocationStageAcceptance", { ns: "directorNext" });
  }
  return uiI18n.t("dialogueAndChanges.invocationStageOther", { ns: "directorNext" });
}

function invocationStageChangeLabel(change: string): string {
  const [left, right] = change.split(" -> ");
  if (!right) return invocationStageLabel(left);
  return `${invocationStageLabel(left)} → ${invocationStageLabel(right)}`;
}

export function ChapterChangeReportPanel({
  novelId,
  chapterId,
  chapterRevision,
  onLocateEvidence,
  onTalkToCharacter,
}: {
  novelId: string;
  chapterId: string;
  chapterRevision: string;
  onLocateEvidence: (quotes: string[]) => void;
  onTalkToCharacter?: (characterId: string) => void;
}) {
  useUiTranslation(["directorNext", "interaction"]);
  const queryClient = useQueryClient();
  const [expanded, setExpanded] = useState(false);
  const [deliveryExpanded, setDeliveryExpanded] = useState(false);
  const [retryFeedback, setRetryFeedback] = useState<{ tone: "info" | "error"; text: string } | null>(null);

  const queryKey = ["director-chapter-change-report", novelId, chapterId, chapterRevision] as const;

  const reportQuery = useQuery({
    queryKey,
    queryFn: async () => {
      const response = await getChapterChangeReport(novelId, chapterId);
      if (!response.data) throw (response.error ? new Error(response.error) : createUiMessageError(authorFeedback("changesUnavailable")));
      return response.data;
    },
    enabled: novelId !== "preview" && Boolean(novelId && chapterId),
    retry: false,
    refetchInterval: (query) => (query.state.data?.syncStatus === "syncing" ? 4000 : false),
  });

  const retrySyncMutation = useMutation({
    mutationFn: async (steps?: ChapterChangeSyncStepKey[]) => {
      const response = await retryChapterSync(novelId, chapterId, steps);
      if (!response.data) {
        throw (response.error ? new Error(response.error) : createUiMessageError(authorFeedback("syncFailed")));
      }
      return response.data;
    },
    onSuccess: (result) => {
      queryClient.setQueryData(queryKey, result.report);
      const outcome = summarizeChapterSyncRetryOutcome(result);
      if (outcome.kind === "failed") {
        setRetryFeedback({
          tone: "error",
          text: uiI18n.t("dialogueAndChanges.retrySyncFailedNotice", {
            ns: "directorNext",
            reason: outcome.failedReason ?? "",
          }),
        });
      } else if (outcome.kind === "already_up_to_date") {
        setRetryFeedback({
          tone: "info",
          text: uiI18n.t("dialogueAndChanges.retrySyncAlreadyUpToDate", { ns: "directorNext" }),
        });
      } else {
        setRetryFeedback({
          tone: "info",
          text: uiI18n.t("dialogueAndChanges.retrySyncDoneNotice", {
            ns: "directorNext",
            count: outcome.actedCount,
          }),
        });
      }
    },
    onError: (error) => {
      setRetryFeedback({
        tone: "error",
        text: uiI18n.t("dialogueAndChanges.retrySyncFailedNotice", {
          ns: "directorNext",
          reason: error instanceof Error ? error.message : String(error),
        }),
      });
    },
  });

  const report: ChapterChangeReport | undefined = reportQuery.data;
  if (!report || !report.proseSaved) {
    return null;
  }

  const syncAttention = buildChapterSyncAttentionSummary(report);
  const nextBasis = report.nextChapterBasis ?? null;

  const totalStructuredCount =
    report.counts.characterChanges
    + report.counts.relationChanges
    + report.counts.newForeshadows
    + report.counts.resolvedForeshadows
    + report.counts.resourceChanges
    + report.dialogueInfluences.length;

  const summaryCounters: string[] = [];
  if (report.counts.characterChanges > 0) {
    summaryCounters.push(uiI18n.t("dialogueAndChanges.countCharacters", { ns: "directorNext", count: report.counts.characterChanges }));
  }
  if (report.counts.relationChanges > 0) {
    summaryCounters.push(uiI18n.t("dialogueAndChanges.countRelations", { ns: "directorNext", count: report.counts.relationChanges }));
  }
  if (report.counts.newForeshadows > 0) {
    summaryCounters.push(uiI18n.t("dialogueAndChanges.countNewForeshadows", { ns: "directorNext", count: report.counts.newForeshadows }));
  }
  if (report.counts.resolvedForeshadows > 0) {
    summaryCounters.push(uiI18n.t("dialogueAndChanges.countResolvedForeshadows", { ns: "directorNext", count: report.counts.resolvedForeshadows }));
  }
  if (report.counts.resourceChanges > 0) {
    summaryCounters.push(uiI18n.t("dialogueAndChanges.countResources", { ns: "directorNext", count: report.counts.resourceChanges }));
  }

  return (
    <section
      aria-label={uiI18n.t("dialogueAndChanges.chapterChangeTitle", { ns: "directorNext", order: report.chapterOrder })}
      className="mt-10 space-y-4 border-t border-border/50 pt-6"
    >
      <div className="space-y-3 rounded-xl bg-muted/25 p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="flex flex-wrap items-baseline gap-2.5">
            <h3 className="text-sm font-semibold text-foreground">
              {uiI18n.t("dialogueAndChanges.chapterChangeTitle", { ns: "directorNext", order: report.chapterOrder })}
            </h3>
            <span className="text-xs tabular-nums text-muted-foreground">
              {uiI18n.t("dialogueAndChanges.chapterWordCount", {
                ns: "directorNext",
                words: formatNumber(report.wordCount),
              })}
            </span>
          </div>
          <span
            className={`text-xs font-medium ${
              report.syncStatus === "complete"
                ? "text-primary"
                : report.syncStatus === "syncing"
                  ? "text-muted-foreground"
                  : "text-warning"
            }`}
            title={report.syncStatusMessage}
          >
            {syncStatusLabel(report.syncStatus)}
          </span>
        </div>

        {report.syncStatus !== "complete" ? (
          <p className="text-xs leading-5 text-muted-foreground">{report.syncStatusMessage}</p>
        ) : null}

        {syncAttention.showSyncSection ? (
          <div
            className={`space-y-2.5 rounded-lg px-3.5 py-3 text-xs ${
              report.syncStatus === "syncing" ? "bg-muted/45" : "bg-warning/[0.08]"
            }`}
          >
            {syncAttention.staleBannerVisible ? (
              <div className="flex items-start gap-2 text-foreground/90">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden="true" />
                <p className="leading-5">
                  {syncAttention.staleReason || uiI18n.t("dialogueAndChanges.evidenceStaleBanner", { ns: "directorNext" })}
                </p>
              </div>
            ) : null}

            {syncAttention.visibleSteps.length > 0 ? (
              <ul className="space-y-1.5">
                {syncAttention.visibleSteps.map((step) => (
                  <li key={step.key} className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-foreground">{step.label}</span>
                        <span
                          className={`text-[11px] font-medium ${
                            step.status === "complete"
                              ? "text-primary"
                              : step.status === "failed"
                                ? "text-destructive"
                                : step.status === "stale"
                                  ? "text-warning"
                                  : "text-muted-foreground"
                          }`}
                        >
                          {syncStepStatusLabel(step.status)}
                        </span>
                      </div>
                      {step.reason ? (
                        <p className="text-[11px] leading-5 text-muted-foreground">{step.reason}</p>
                      ) : null}
                    </div>
                    {step.retryable ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-6 px-2 text-xs text-primary"
                        disabled={retrySyncMutation.isPending}
                        onClick={() => {
                          setRetryFeedback(null);
                          retrySyncMutation.mutate([step.key]);
                        }}
                      >
                        <RefreshCw className="mr-1 size-3" aria-hidden="true" />
                        {uiI18n.t("dialogueAndChanges.retrySingleStepButton", { ns: "directorNext" })}
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}

            {syncAttention.canRetry ? (
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 px-2.5 text-xs"
                  disabled={retrySyncMutation.isPending}
                  onClick={() => {
                    setRetryFeedback(null);
                    retrySyncMutation.mutate(undefined);
                  }}
                >
                  <RefreshCw className={`mr-1.5 size-3 ${retrySyncMutation.isPending ? "animate-spin" : ""}`} aria-hidden="true" />
                  {retrySyncMutation.isPending
                    ? uiI18n.t("dialogueAndChanges.retryingSyncButton", { ns: "directorNext" })
                    : uiI18n.t("dialogueAndChanges.retryFailedSyncButton", { ns: "directorNext" })}
                </Button>
              </div>
            ) : null}

            {retryFeedback ? (
              <p
                role={retryFeedback.tone === "error" ? "alert" : "status"}
                className={`text-[11px] leading-5 ${
                  retryFeedback.tone === "error" ? "text-destructive" : "text-muted-foreground"
                }`}
              >
                {retryFeedback.text}
              </p>
            ) : null}
          </div>
        ) : null}

        {report.syncStatus === "complete" && report.recap ? (
          <p className="text-sm leading-6 text-foreground/90">
            <span className="mr-1.5 text-xs font-medium text-muted-foreground">
              {uiI18n.t("dialogueAndChanges.storyRecapLabel", { ns: "directorNext" })}
            </span>
            {report.recap}
          </p>
        ) : null}

        {summaryCounters.length > 0 ? (
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            {summaryCounters.map((text) => (
              <span key={text} className="tabular-nums">{text}</span>
            ))}
          </div>
        ) : null}

        {nextBasis && (nextBasis.predictedItems.length > 0 || nextBasis.actualDelivery) ? (
          <div className="space-y-2.5 border-t border-border/40 pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-semibold text-foreground">
                {uiI18n.t("dialogueAndChanges.nextChapterBasisHeading", {
                  ns: "directorNext",
                  order: nextBasis.targetChapterOrder,
                })}
              </h4>
              {nextBasis.actualDelivery ? (
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2 text-xs text-muted-foreground"
                  aria-expanded={deliveryExpanded}
                  onClick={() => setDeliveryExpanded((open) => !open)}
                >
                  {deliveryExpanded
                    ? uiI18n.t("dialogueAndChanges.hideActualDeliveryButton", { ns: "directorNext" })
                    : uiI18n.t("dialogueAndChanges.viewActualDeliveryButton", {
                      ns: "directorNext",
                      order: nextBasis.targetChapterOrder,
                    })}
                </Button>
              ) : null}
            </div>

            {nextBasis.predictedItems.length > 0 ? (
              <ul className="space-y-2">
                {nextBasis.predictedItems.map((item) => (
                  <li key={item.id} className="space-y-1 rounded-lg bg-background/60 px-3 py-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
                            item.sourceKind === "confirmed_fact"
                              ? "bg-primary/10 text-primary"
                              : item.sourceKind === "pending_check"
                                ? "bg-warning/15 text-warning"
                                : "bg-muted text-muted-foreground"
                          }`}
                        >
                          {sourceKindLabel(item.sourceKind)}
                        </span>
                        <span className="font-medium text-foreground">{item.title}</span>
                      </div>
                      {item.evidenceQuotes.length > 0 ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-xs text-primary"
                          onClick={() => onLocateEvidence(item.evidenceQuotes)}
                        >
                          <LocateFixed className="mr-1 size-3" aria-hidden="true" />
                          {uiI18n.t("dialogueAndChanges.locateProseButton", { ns: "directorNext" })}
                        </Button>
                      ) : null}
                    </div>
                    <p className="leading-5 text-muted-foreground">{item.detail}</p>
                  </li>
                ))}
              </ul>
            ) : null}

            {deliveryExpanded && nextBasis.actualDelivery ? (
              <div className="space-y-2.5 rounded-lg bg-background/70 px-3.5 py-3 text-xs">
                {!nextBasis.actualDelivery.recorded ? (
                  <p className="leading-5 text-muted-foreground">
                    {nextBasis.actualDelivery.note}
                  </p>
                ) : (
                  <>
                    {nextBasis.actualDelivery.includedMaterials.length > 0 ? (
                      <div className="space-y-1">
                        <p className="font-medium text-foreground">
                          {uiI18n.t("dialogueAndChanges.actualDeliveryIncludedHeading", { ns: "directorNext" })}
                        </p>
                        <ul className="flex flex-wrap gap-1.5 text-[11px] text-muted-foreground">
                          {nextBasis.actualDelivery.includedMaterials.map((mat) => (
                            <li key={mat.id} className="rounded bg-muted/60 px-2 py-0.5">
                              {mat.label}
                              {mat.summarized
                                ? ` · ${uiI18n.t("dialogueAndChanges.actualDeliverySummarizedTag", { ns: "directorNext" })}`
                                : ""}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                    {nextBasis.actualDelivery.omittedMaterials.length > 0 ? (
                      <div className="space-y-1">
                        <p className="font-medium text-foreground">
                          {uiI18n.t("dialogueAndChanges.actualDeliveryOmittedHeading", { ns: "directorNext" })}
                        </p>
                        <ul className="space-y-1 text-[11px] text-muted-foreground">
                          {nextBasis.actualDelivery.omittedMaterials.map((mat) => (
                            <li key={mat.id}>
                              <strong className="font-medium text-foreground/90">{mat.label}：</strong>
                              {mat.reason}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                    {(nextBasis.actualDelivery.invocationAttempts?.length ?? 0) > 0 ? (
                      <div className="space-y-1.5 border-t border-border/30 pt-2">
                        <p className="font-medium text-foreground">
                          {uiI18n.t("dialogueAndChanges.invocationAttemptsHeading", { ns: "directorNext" })}
                        </p>
                        <ul className="space-y-1 text-[11px] text-muted-foreground">
                          {nextBasis.actualDelivery.invocationAttempts.map((attempt) => (
                            <li key={attempt.invocationId} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                              <span>
                                {uiI18n.t("dialogueAndChanges.invocationAttemptLabel", {
                                  ns: "directorNext",
                                  attempt: attempt.attemptNumber,
                                  stage: invocationStageLabel(attempt.stage),
                                })}
                              </span>
                              {attempt.status === "failed" ? (
                                <span className="text-destructive">
                                  {uiI18n.t("dialogueAndChanges.invocationAttemptFailed", { ns: "directorNext" })}
                                </span>
                              ) : null}
                              {attempt.fallbackUsed ? (
                                <span>
                                  {uiI18n.t("dialogueAndChanges.invocationAttemptFallback", { ns: "directorNext" })}
                                </span>
                              ) : null}
                              {attempt.model ? <span className="tabular-nums">{attempt.model}</span> : null}
                              {attempt.sourceRoute ? (
                                <Link
                                  to={attempt.sourceRoute}
                                  className="text-primary underline-offset-2 hover:underline"
                                >
                                  {uiI18n.t("dialogueAndChanges.invocationAttemptOpenSource", { ns: "directorNext" })}
                                </Link>
                              ) : null}
                            </li>
                          ))}
                        </ul>
                        {(nextBasis.actualDelivery.attemptDiffs?.length ?? 0) > 0 ? (
                          <div className="space-y-1 pt-1">
                            <p className="font-medium text-foreground">
                              {uiI18n.t("dialogueAndChanges.invocationAttemptDiffHeading", { ns: "directorNext" })}
                            </p>
                            <ul className="space-y-1 text-[11px] text-muted-foreground">
                              {nextBasis.actualDelivery.attemptDiffs.map((diff) => (
                                <li key={`${diff.leftInvocationId}:${diff.rightInvocationId}`}>
                                  {uiI18n.t("dialogueAndChanges.invocationAttemptDiffStage", {
                                    ns: "directorNext",
                                    change: invocationStageChangeLabel(diff.stageChange),
                                  })}
                                  {diff.modelChanged
                                    ? ` · ${uiI18n.t("dialogueAndChanges.invocationAttemptDiffModelChanged", { ns: "directorNext" })}`
                                    : ""}
                                  {diff.contextFingerprintChanged
                                    ? ` · ${uiI18n.t("dialogueAndChanges.invocationAttemptDiffContextChanged", { ns: "directorNext" })}`
                                    : ""}
                                </li>
                              ))}
                            </ul>
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </>
                )}
              </div>
            ) : null}
          </div>
        ) : null}

        {report.highlights.length > 0 ? (
          <ul className="space-y-2.5 pt-1">
            {report.highlights.map((highlight) => (
              <li
                key={highlight.id}
                className={`space-y-1.5 rounded-lg px-3.5 py-2.5 text-sm ${
                  highlight.kind === "dialogue_influence"
                    ? "bg-primary/[0.07]"
                    : "bg-background/60"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                    {highlight.kind === "dialogue_influence" ? (
                      <Sparkles className="size-3.5 text-primary" aria-hidden="true" />
                    ) : null}
                    {highlight.title}
                  </span>
                  <div className="flex flex-wrap items-center gap-1">
                    {highlight.evidenceQuotes.length > 0 ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs text-primary"
                        onClick={() => onLocateEvidence(highlight.evidenceQuotes)}
                      >
                        <LocateFixed className="mr-1 size-3" aria-hidden="true" />
                        {uiI18n.t("dialogueAndChanges.locateProseButton", { ns: "directorNext" })}
                      </Button>
                    ) : null}
                    {highlight.characterId && onTalkToCharacter ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs text-muted-foreground"
                        onClick={() => onTalkToCharacter(highlight.characterId!)}
                      >
                        <MessageCircle className="mr-1 size-3" aria-hidden="true" />
                        {uiI18n.t("dialogueAndChanges.chatWithCharacterAction", { ns: "directorNext" })}
                      </Button>
                    ) : null}
                  </div>
                </div>
                <p className="text-xs leading-5 text-muted-foreground">{highlight.detail}</p>
              </li>
            ))}
          </ul>
        ) : totalStructuredCount === 0 ? (
          <p className="text-xs text-muted-foreground">
            {uiI18n.t("dialogueAndChanges.noDetailedChangesYet", { ns: "directorNext" })}
          </p>
        ) : null}

        {totalStructuredCount > 0 ? (
          <div className="pt-1">
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs text-muted-foreground"
              aria-expanded={expanded}
              onClick={() => setExpanded((open) => !open)}
            >
              {expanded ? (
                <>
                  <ChevronUp className="mr-1 size-3.5" aria-hidden="true" />
                  {uiI18n.t("dialogueAndChanges.hideAllChangesButton", { ns: "directorNext" })}
                </>
              ) : (
                <>
                  <ChevronDown className="mr-1 size-3.5" aria-hidden="true" />
                  {uiI18n.t("dialogueAndChanges.viewAllChangesButton", { ns: "directorNext" })}
                </>
              )}
            </Button>
          </div>
        ) : null}

        {expanded ? (
          <div className="space-y-4 border-t border-border/50 pt-4 text-xs">
            {report.dialogueInfluences.length > 0 ? (
              <div className="space-y-2">
                <h4 className="font-semibold text-foreground">
                  {uiI18n.t("dialogueAndChanges.sectionDialogueInfluences", { ns: "directorNext" })}
                </h4>
                <ul className="space-y-2">
                  {report.dialogueInfluences.map((item) => (
                    <li key={item.id} className="space-y-1 border-l-2 border-primary/35 pl-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium text-foreground">
                          {item.characterName} · {uiI18n.t("dialogueAndChanges.influenceWindowBadge", {
                            ns: "directorNext",
                            start: item.targetStartChapterOrder,
                            end: item.targetEndChapterOrder,
                          })}
                        </span>
                        <span className={item.appliedInThisChapter ? "font-medium text-primary" : "text-muted-foreground"}>
                          {item.appliedInThisChapter
                            ? uiI18n.t("dialogueAndChanges.appliedSuggestionBadge", { ns: "directorNext" })
                            : item.status === "expired"
                              ? uiI18n.t("dialogueAndChanges.influenceStatusExpired", { ns: "directorNext" })
                              : uiI18n.t("dialogueAndChanges.influenceStatusActive", { ns: "directorNext" })}
                        </span>
                      </div>
                      <p className="leading-5 text-muted-foreground">{item.summary}</p>
                      {item.sourceAuthorQuote ? (
                        <p className="text-[11px] leading-5 text-muted-foreground">
                          <span className="font-medium text-foreground/80">
                            {uiI18n.t("dialogueSource", { ns: "interaction" })}
                          </span>
                          “{item.sourceAuthorQuote}”
                        </p>
                      ) : null}
                      {!item.appliedInThisChapter && item.unappliedReason ? (
                        <p className="text-[11px] leading-5 text-amber-700 dark:text-amber-300">
                          <span className="font-medium">
                            {uiI18n.t("notReflected", { ns: "interaction" })}
                          </span>
                          {item.unappliedReason}
                        </p>
                      ) : null}
                      {item.evidenceQuotes.length > 0 ? (
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                          <span className="italic text-muted-foreground">“{item.evidenceQuotes[0]}”</span>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-6 px-2 text-xs text-primary"
                            onClick={() => onLocateEvidence(item.evidenceQuotes)}
                          >
                            {uiI18n.t("dialogueAndChanges.locateProseButton", { ns: "directorNext" })}
                          </Button>
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {report.characterChanges.length > 0 ? (
              <div className="space-y-2">
                <h4 className="font-semibold text-foreground">
                  {uiI18n.t("dialogueAndChanges.sectionCharacters", { ns: "directorNext" })}
                </h4>
                <ul className="space-y-1.5 text-muted-foreground">
                  {report.characterChanges.map((item) => (
                    <li key={item.characterId} className="flex flex-wrap items-baseline justify-between gap-2">
                      <span>
                        <strong className="font-medium text-foreground">{item.characterName}：</strong>
                        {item.summary}
                      </span>
                      {onTalkToCharacter ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-xs"
                          onClick={() => onTalkToCharacter(item.characterId)}
                        >
                          {uiI18n.t("dialogueAndChanges.chatWithCharacterAction", { ns: "directorNext" })}
                        </Button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {report.relationChanges.length > 0 ? (
              <div className="space-y-2">
                <h4 className="font-semibold text-foreground">
                  {uiI18n.t("dialogueAndChanges.sectionRelations", { ns: "directorNext" })}
                </h4>
                <ul className="space-y-1.5 text-muted-foreground">
                  {report.relationChanges.map((item, idx) => (
                    <li key={`${item.sourceCharacterName}-${item.targetCharacterName}-${idx}`}>
                      <strong className="font-medium text-foreground">
                        {item.sourceCharacterName} ↔ {item.targetCharacterName}：
                      </strong>
                      {item.summary}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {report.foreshadowChanges.length > 0 ? (
              <div className="space-y-2">
                <h4 className="font-semibold text-foreground">
                  {uiI18n.t("dialogueAndChanges.sectionForeshadows", { ns: "directorNext" })}
                </h4>
                <ul className="space-y-2 text-muted-foreground">
                  {report.foreshadowChanges.map((item) => (
                    <li key={item.id} className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <span className="mr-1.5 font-medium text-primary">
                          [{item.kind === "paid_off"
                            ? uiI18n.t("dialogueAndChanges.foreshadowPaidOff", { ns: "directorNext" })
                            : item.kind === "setup"
                              ? uiI18n.t("dialogueAndChanges.foreshadowSetup", { ns: "directorNext" })
                              : uiI18n.t("dialogueAndChanges.foreshadowUpdated", { ns: "directorNext" })}]
                        </span>
                        <strong className="font-medium text-foreground">{item.title}：</strong>
                        {item.summary}
                      </div>
                      {item.evidenceQuotes.length > 0 ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-xs text-primary"
                          onClick={() => onLocateEvidence(item.evidenceQuotes)}
                        >
                          {uiI18n.t("dialogueAndChanges.locateProseButton", { ns: "directorNext" })}
                        </Button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {report.resourceChanges.length > 0 ? (
              <div className="space-y-2">
                <h4 className="font-semibold text-foreground">
                  {uiI18n.t("dialogueAndChanges.sectionResources", { ns: "directorNext" })}
                </h4>
                <ul className="space-y-1.5 text-muted-foreground">
                  {report.resourceChanges.map((item) => (
                    <li key={item.id}>
                      <strong className="font-medium text-foreground">{item.name}</strong>
                      {item.holderName ? `（${item.holderName}）` : ""}：{item.summary}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}
