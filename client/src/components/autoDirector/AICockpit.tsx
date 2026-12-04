import UiText from "@/components/i18n/LocalizedText";
import { formatNumber, i18n as uiI18n, localizeMessage, useTranslation as useUiTranslation } from "@/i18n";
import { presentDirectorField, presentDirectorLabel } from "@/lib/directorPresentation";
import type { ReactNode } from "react";
import type {
  DirectorBookAutomationAction,
  DirectorBookAutomationDisplayState,
  DirectorBookAutomationProjection,
} from "@ai-novel/shared/types/directorRuntime";
import { cockpitText, formatDate, formatDuration, formatUsageCount, formatUsageLine, nodeLabel, presentDirectorProgressSummary } from "./presentation";
import {
  Activity,
  AlertTriangle,
  ChevronDown,
  CheckCircle2,
  Clock3,
  Database,
  ExternalLink,
  History,
  PauseCircle,
  ShieldCheck,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface AICockpitProps {
  projection?: DirectorBookAutomationProjection | null;
  mode?: "focusedNovel" | "compact";
  fallbackSummary?: string | null;
  fallbackStatusLabel?: string | null;
  isActionPending?: boolean;
  showDetailsAction?: boolean;
  onAction?: (projection: DirectorBookAutomationProjection, action: DirectorBookAutomationAction) => void;
  onOpenDetails?: (projection: DirectorBookAutomationProjection) => void;
  onOpenNovel?: (projection: DirectorBookAutomationProjection) => void;
  onOpenFallbackDetails?: () => void;
}

function displayStateLabel(state: DirectorBookAutomationDisplayState): string {
  return cockpitText(`state.${state}`, { defaultValue: state });
}

function stateBadgeVariant(state: DirectorBookAutomationDisplayState): "default" | "secondary" | "outline" | "destructive" {
  if (state === "needs_attention") {
    return "destructive";
  }
  if (state === "processing") {
    return "default";
  }
  if (state === "needs_confirmation" || state === "paused") {
    return "outline";
  }
  return "secondary";
}

function stateClassName(state: DirectorBookAutomationDisplayState): string {
  if (state === "processing") {
    return "border-sky-500/25 bg-sky-500/10";
  }
  if (state === "needs_confirmation") {
    return "border-amber-500/25 bg-amber-500/10";
  }
  if (state === "paused") {
    return "border-indigo-500/25 bg-indigo-500/10";
  }
  if (state === "needs_attention") {
    return "border-destructive/30 bg-destructive/5";
  }
  if (state === "completed") {
    return "border-emerald-500/25 bg-emerald-500/10";
  }
  return "border-border/70 bg-muted/20";
}

function stateIcon(state: DirectorBookAutomationDisplayState) {
  if (state === "processing") {
    return <Activity className="h-4 w-4" />;
  }
  if (state === "needs_confirmation") {
    return <PauseCircle className="h-4 w-4" />;
  }
  if (state === "paused") {
    return <Clock3 className="h-4 w-4" />;
  }
  if (state === "needs_attention") {
    return <AlertTriangle className="h-4 w-4" />;
  }
  if (state === "completed") {
    return <CheckCircle2 className="h-4 w-4" />;
  }
  return <ShieldCheck className="h-4 w-4" />;
}

function stateAccentClassName(state: DirectorBookAutomationDisplayState): string {
  if (state === "processing") {
    return "text-sky-700 dark:text-sky-300";
  }
  if (state === "needs_confirmation") {
    return "text-amber-700 dark:text-amber-300";
  }
  if (state === "paused") {
    return "text-indigo-700 dark:text-indigo-300";
  }
  if (state === "needs_attention") {
    return "text-destructive";
  }
  if (state === "completed") {
    return "text-emerald-700 dark:text-emerald-300";
  }
  return "text-muted-foreground";
}

function stateSoftSurfaceClassName(state: DirectorBookAutomationDisplayState): string {
  if (state === "processing") {
    return "bg-sky-500/10";
  }
  if (state === "needs_confirmation") {
    return "bg-amber-500/10";
  }
  if (state === "paused") {
    return "bg-indigo-500/10";
  }
  if (state === "needs_attention") {
    return "bg-destructive/5";
  }
  if (state === "completed") {
    return "bg-emerald-500/10";
  }
  return "bg-muted/20";
}

function fallbackProjectionReason(props: Pick<AICockpitProps, "fallbackSummary">): string {
  return props.fallbackSummary?.trim() || cockpitText("noTasks");
}

function workerStateDetail(health: NonNullable<DirectorBookAutomationProjection["workerHealth"]>): string {
  if (health.message?.trim()) return localizeMessage(health.messageUiMessage, health.message.trim());
  if (health.queuedCommandCount > 0) return cockpitText("workerDetail.queued");
  if (health.runningCommandCount > 0 || health.leasedCommandCount > 0) return cockpitText("workerDetail.running");
  if (health.staleCommandCount > 0) return cockpitText("workerDetail.recovering");
  return cockpitText("workerDetail.idle");
}

function SummaryMetric(props: {
  label: string;
  value: ReactNode;
  className?: string;
}) {
  return (
    <div className="min-w-0">
      <div className="text-[11px] text-muted-foreground">{props.label}</div>
      <div className={cn("mt-1 truncate text-sm font-medium text-foreground", props.className)}>
        {props.value}
      </div>
    </div>
  );
}

function DetailPanel(props: {
  title: string;
  summary?: ReactNode;
  icon?: ReactNode;
  children: ReactNode;
}) {
  return (
    <details className="group rounded-2xl bg-muted/25">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-medium text-foreground [&::-webkit-details-marker]:hidden">
        <span className="flex min-w-0 items-center gap-2">
          {props.icon ? <span className="shrink-0 text-muted-foreground">{props.icon}</span> : null}
          <span className="truncate">{props.title}</span>
        </span>
        <span className="flex shrink-0 items-center gap-2 text-xs font-normal text-muted-foreground">
          {props.summary}
          <ChevronDown className="h-4 w-4 transition group-open:rotate-180" />
        </span>
      </summary>
      <div className="px-4 pb-4 pt-1">
        {props.children}
      </div>
    </details>
  );
}

export default function AICockpit(props: AICockpitProps) {
  useUiTranslation("autoDirector");
  const {
    mode = "focusedNovel",
    fallbackStatusLabel,
    isActionPending = false,
    showDetailsAction = true,
    onAction,
    onOpenDetails,
    onOpenNovel,
    onOpenFallbackDetails,
  } = props;
  const focusProjection = props.projection ?? null;
  const isCompact = mode === "compact";

  if (!focusProjection) {
    return (
      <div className="rounded-2xl bg-muted/25 p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-start gap-2">
            <span className="mt-0.5 shrink-0 text-muted-foreground">{stateIcon("idle")}</span>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-foreground">{uiI18n.t("aiCockpit", {ns: "autoDirector"})}</div>
              <div className="mt-1 text-xs leading-5 text-muted-foreground">{fallbackProjectionReason(props)}</div>
            </div>
          </div>
          <Badge variant="secondary" className="shrink-0">{fallbackStatusLabel ?? uiI18n.t("notEnabled", {ns: "autoDirector"})}</Badge>
        </div>
        {onOpenFallbackDetails ? (
          <Button type="button" size="sm" variant="outline" className="mt-3 w-full" onClick={onOpenFallbackDetails}>{uiI18n.t("view", {ns: "autoDirector"})}</Button>
        ) : null}
      </div>
    );
  }

  const primaryAction = focusProjection.primaryAction ?? null;
  const detailAction = focusProjection.secondaryActions?.find((item) => item.type === "open_details") ?? null;
  const canOpenDetails = showDetailsAction && Boolean(onOpenDetails || (detailAction && onAction));
  const recentItems = focusProjection.timeline.slice(0, isCompact ? 2 : 3);
  const artifactRows = focusProjection.artifactSummary.byType?.slice(0, 3) ?? [];
  const usageSummary = focusProjection.usageSummary ?? null;
  const stepUsage = focusProjection.stepUsage?.slice(0, 2) ?? [];
  const promptUsage = focusProjection.promptUsage?.slice(0, 6) ?? [];
  const circuitBreaker = focusProjection.circuitBreaker?.status === "open" ? focusProjection.circuitBreaker : null;
  const circuitRecovery = circuitBreaker?.recoveryAction
    ? cockpitText(`recovery.${circuitBreaker.recoveryAction}`, { defaultValue: "" }) : null;
  const workerHealth = focusProjection.workerHealth ?? null;
  const artifactInsightLines = [
    focusProjection.artifactSummary.affectedChapterCount
      ? cockpitText("affectedChapters", { count: focusProjection.artifactSummary.affectedChapterCount })
      : null,
    focusProjection.artifactSummary.recentStaleArtifacts?.length
      ? cockpitText("staleArtifacts", { count: focusProjection.artifactSummary.recentStaleArtifacts.length })
      : null,
    focusProjection.artifactSummary.recentRepairArtifacts?.length
      ? cockpitText("repairRecords", { count: focusProjection.artifactSummary.recentRepairArtifacts.length })
      : null,
    focusProjection.artifactSummary.recentVersionedArtifacts?.length
      ? cockpitText("newVersions", { count: focusProjection.artifactSummary.recentVersionedArtifacts.length })
      : null,
  ].filter((line): line is string => Boolean(line));
  const reason = presentDirectorField(focusProjection, "userReason")?.trim()
    || presentDirectorField(focusProjection, "blockedReason")?.trim()
    || presentDirectorField(focusProjection, "detail")?.trim()
    || presentDirectorField(focusProjection, "automationSummary")?.trim()
    || fallbackProjectionReason(props);
  const headline = presentDirectorField(focusProjection, "userHeadline")?.trim()
    || presentDirectorField(focusProjection, "headline")?.trim();
  const statusHeadline = headline || displayStateLabel(focusProjection.displayState);
  const statusDetail = reason === statusHeadline
    ? presentDirectorProgressSummary(focusProjection)?.trim() || cockpitText("statusSummary")
    : reason;
  const latestRecordText = formatDate(recentItems[0]?.occurredAt);

  const handlePrimaryAction = () => {
    if (primaryAction && onAction) {
      onAction(focusProjection, primaryAction);
      return;
    }
    onOpenNovel?.(focusProjection);
  };

  const handleDetails = () => {
    if (detailAction && onAction) {
      onAction(focusProjection, detailAction);
      return;
    }
    onOpenDetails?.(focusProjection);
  };

  const handleCompactOpen = () => {
    if (onOpenNovel) {
      onOpenNovel(focusProjection);
      return;
    }
    handleDetails();
  };

  if (isCompact) {
    return (
      <div className={cn("rounded-lg border p-3", stateClassName(focusProjection.displayState))}>
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-start gap-2">
            <span className="mt-0.5 shrink-0 text-foreground">{stateIcon(focusProjection.displayState)}</span>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-foreground">{uiI18n.t("aiCockpit", {ns: "autoDirector"})}</div>
              <div className="mt-1 line-clamp-1 text-xs leading-5 text-muted-foreground">
                {headline || reason}
              </div>
            </div>
          </div>
          <Badge variant={stateBadgeVariant(focusProjection.displayState)} className="shrink-0">
            {displayStateLabel(focusProjection.displayState)}
          </Badge>
        </div>
        <Button type="button" size="sm" variant="outline" className="mt-3 w-full" onClick={handleCompactOpen}>{uiI18n.t("view", {ns: "autoDirector"})}</Button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <section className={cn("rounded-2xl p-5 shadow-sm", stateSoftSurfaceClassName(focusProjection.displayState))}>
        <div className="flex items-center justify-between gap-3">
          <div className={cn("flex min-w-0 items-center gap-2 text-xs font-medium", stateAccentClassName(focusProjection.displayState))}>
            <span className="shrink-0">
              {stateIcon(focusProjection.displayState)}
            </span>
            <span className="truncate">{displayStateLabel(focusProjection.displayState)}</span>
          </div>
          <span className="min-w-0 max-w-[52%] truncate rounded-full bg-background/60 px-2.5 py-1 text-xs text-muted-foreground">
            {localizeMessage(focusProjection.focusNovel.titleUiMessage, focusProjection.focusNovel.title)}
          </span>
        </div>

        <div className="mt-4 max-w-[46rem]">
          <h3 className="text-base font-semibold leading-7 text-foreground">{statusHeadline}</h3>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">{statusDetail}</p>
        </div>

        <div className="mt-5 grid gap-3 rounded-xl bg-background/60 p-3 sm:grid-cols-3">
          <SummaryMetric
            label={uiI18n.t("currentStatus", {ns: "autoDirector"})}
            value={displayStateLabel(focusProjection.displayState)}
            className={stateAccentClassName(focusProjection.displayState)}
          />
          <SummaryMetric label={uiI18n.t("progressOverview", {ns: "autoDirector"})} value={presentDirectorProgressSummary(focusProjection) || cockpitText("noProgress")} />
          <SummaryMetric label={uiI18n.t("recentRecords", {ns: "autoDirector"})} value={latestRecordText} />
        </div>

        <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <div className="text-[11px] text-muted-foreground">{uiI18n.t("nextStep", {ns: "autoDirector"})}</div>
            <div className="mt-1 text-sm font-medium leading-5 text-foreground">
              {presentDirectorField(focusProjection, "nextActionLabel") || uiI18n.t("openNovelToViewContent", {ns: "autoDirector"})}
            </div>
          </div>
          <div className="flex shrink-0 flex-col gap-2 sm:flex-row">
            <Button type="button" size="sm" onClick={handlePrimaryAction} disabled={isActionPending}>
              {isActionPending ? uiI18n.t("processing", {ns: "autoDirector"}) : primaryAction
                ? presentDirectorLabel(primaryAction) || cockpitText("continueTask")
                : cockpitText("action.openNovel")}
            </Button>
            {canOpenDetails ? (
              <Button type="button" size="sm" variant="secondary" onClick={handleDetails}>
                <ExternalLink className="h-4 w-4" />
                {uiI18n.t("executionDetails", {ns: "autoDirector"})}</Button>
            ) : null}
          </div>
        </div>
      </section>

      {circuitBreaker ? (
        <section className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm leading-6 text-destructive">
          <div className="font-medium">{uiI18n.t("autoAdvancePaused", {ns: "autoDirector"})}</div>
          <div className="mt-1">{circuitBreaker.message || uiI18n.t("repeatedFailureWarning", {ns: "autoDirector"})}</div>
          {circuitRecovery ? <div className="mt-1"><UiText namespace="autoDirector" messageKey="suggestion" values={{circuitRecovery: (circuitRecovery)}} /></div> : null}
        </section>
      ) : null}

      {workerHealth ? (
        <section className="rounded-2xl bg-muted/25 px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-medium text-foreground">
              <Database className="h-4 w-4 text-muted-foreground" />
              {uiI18n.t("backgroundExecution", {ns: "autoDirector"})}</div>
            <span className="text-xs text-muted-foreground">{cockpitText(`workerState.${workerHealth.derivedState}`, { defaultValue: workerHealth.derivedState })}</span>
          </div>
          <div className="mt-1 text-xs leading-5 text-muted-foreground">{workerStateDetail(workerHealth)}</div>
          <div className="mt-3 grid grid-cols-4 gap-3">
            <SummaryMetric label={uiI18n.t("queued", {ns: "autoDirector"})} value={formatNumber(workerHealth.queuedCommandCount)} />
            <SummaryMetric label={uiI18n.t("takeOver", {ns: "autoDirector"})} value={formatNumber(workerHealth.leasedCommandCount)} />
            <SummaryMetric label={uiI18n.t("executing", {ns: "autoDirector"})} value={formatNumber(workerHealth.runningCommandCount)} />
            <SummaryMetric label={uiI18n.t("recover", {ns: "autoDirector"})} value={formatNumber(workerHealth.staleCommandCount)} />
          </div>
          {workerHealth.oldestQueuedWaitMs ? (
            <div className="mt-2 text-[11px] text-muted-foreground"><UiText namespace="autoDirector" messageKey="queuedWaitSummary" values={{value1: (formatDuration(workerHealth.oldestQueuedWaitMs) ?? uiI18n.t("lessThanOneSecond", {ns: "autoDirector"}))}} /></div>
          ) : null}
        </section>
      ) : null}

      {artifactRows.length > 0 ? (
        <section className="rounded-2xl bg-muted/25 px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-medium text-foreground">
              <Database className="h-4 w-4 text-muted-foreground" />
              {uiI18n.t("artifactRecords", {ns: "autoDirector"})}</div>
            {artifactInsightLines.length > 0 ? (
              <span className="text-xs text-muted-foreground">{artifactInsightLines[0]}</span>
            ) : null}
          </div>
          <div className="mt-3 flex flex-wrap gap-x-3 gap-y-2 text-xs text-muted-foreground">
            {artifactRows.map((item) => (
              <span key={item.artifactType}>
                <span className="font-medium text-foreground">{cockpitText(`artifact.${item.artifactType}`, { defaultValue: item.artifactType })}</span>
                <span className="ml-1">{formatNumber(item.activeCount)}/{formatNumber(item.totalCount)}</span>
              </span>
            ))}
          </div>
          {artifactInsightLines.length > 1 ? (
            <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
              {artifactInsightLines.slice(1).map((line, index) => (
                <span key={index}>{line}</span>
              ))}
            </div>
          ) : null}
        </section>
      ) : null}

      {usageSummary ? (
        <DetailPanel
          title={uiI18n.t("aiUsage", {ns: "autoDirector"})}
          summary={`${formatUsageCount("calls", usageSummary.llmCallCount)} · ${formatUsageCount("tokens", usageSummary.totalTokens)}`}
          icon={<Activity className="h-4 w-4" />}
        >
          <div className="space-y-3 text-xs leading-5 text-muted-foreground">
            <div>{formatUsageLine(usageSummary)}</div>
            {promptUsage.length > 0 ? (
              <div className="space-y-1">
                <div className="font-medium text-foreground">{uiI18n.t("stageUsage", {ns: "autoDirector"})}</div>
                <div className="divide-y divide-border/60">
                  {promptUsage.map((item) => (
                    <div key={`${item.promptAssetKey}:${item.promptVersion ?? ""}:${item.nodeKey ?? ""}`} className="grid gap-1 py-2 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
                      <span className="min-w-0 truncate text-foreground">
                        {nodeLabel({ label: item.label ?? item.promptAssetKey, nodeKey: item.nodeKey })}
                      </span>
                      <span>{formatUsageLine(item)}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
            {stepUsage.length > 0 ? (
              <div className="space-y-1">
                <div className="font-medium text-foreground">{uiI18n.t("advanceSteps", {ns: "autoDirector"})}</div>
                <div className="divide-y divide-border/60">
                  {stepUsage.map((item) => (
                    <div key={item.stepIdempotencyKey} className="grid gap-1 py-2 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
                      <span className="min-w-0 truncate text-foreground">
                        {nodeLabel({ label: item.label, nodeKey: item.nodeKey })}
                      </span>
                      <span>{formatUsageLine(item)}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </DetailPanel>
      ) : null}

      {recentItems.length > 0 ? (
        <DetailPanel
          title={uiI18n.t("automationRecords", {ns: "autoDirector"})}
          summary={cockpitText("records", { count: recentItems.length })}
          icon={<History className="h-4 w-4" />}
        >
          <div className="divide-y divide-border/60 text-xs leading-5">
            {recentItems.map((item) => (
              <div key={item.id} className="py-2">
                <div className="line-clamp-2 text-foreground">{item.usageStep
                  ? cockpitText("usageStep", { step: nodeLabel(item.usageStep) })
                  : localizeMessage(item.titleUiMessage, item.title)}</div>
                {item.usage ? (
                  <div className="mt-1 text-muted-foreground">{formatUsageLine(item.usage)}</div>
                ) : item.durationMs ? (
                  <div className="mt-1 text-muted-foreground"><UiText namespace="autoDirector" messageKey="duration" values={{value1: (formatDuration(item.durationMs))}} /></div>
                ) : null}
                <div className="mt-1 text-muted-foreground">{formatDate(item.occurredAt)}</div>
              </div>
            ))}
          </div>
        </DetailPanel>
      ) : null}
    </div>
  );
}
