import UiText from "@/components/i18n/LocalizedText";
import { formatNumber, getLocale, localizeMessage, i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type {
  DirectorRuntimeProjection,
  DirectorRuntimeProjectionStatus,
} from "@ai-novel/shared/types/directorRuntime";
import { presentDirectorField } from "@/lib/directorPresentation";
import { cockpitText, formatDate, formatUsageLine, nodeLabel, presentDirectorProgressSummary } from "./presentation";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  PauseCircle,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { Link } from "react-router-dom";

interface DirectorRuntimeProjectionCardProps {
  projection: DirectorRuntimeProjection | null | undefined;
  className?: string;
  compact?: boolean;
}

function runtimeText(key: string, params?: Record<string, string | number>): string {
  return cockpitText(`runtime.${key}`, params);
}

function chapterList(orders: number[]): string {
  const list = new Intl.ListFormat(getLocale(), { type: "unit" }).format(orders.map(order => formatNumber(order)));
  return runtimeText("chapterList", { count: orders.length, list });
}

function statusClassName(status: DirectorRuntimeProjectionStatus): string {
  if (status === "running") {
    return "border-sky-300 bg-sky-50 text-sky-900";
  }
  if (status === "waiting_approval") {
    return "border-amber-300 bg-amber-50 text-amber-900";
  }
  if (status === "blocked" || status === "failed") {
    return "border-destructive/30 bg-destructive/5 text-destructive";
  }
  if (status === "completed") {
    return "border-emerald-300 bg-emerald-50 text-emerald-900";
  }
  return "border-border bg-muted/30 text-muted-foreground";
}

function statusIcon(status: DirectorRuntimeProjectionStatus) {
  if (status === "running") {
    return <Activity className="h-4 w-4" />;
  }
  if (status === "waiting_approval") {
    return <PauseCircle className="h-4 w-4" />;
  }
  if (status === "blocked") {
    return <AlertTriangle className="h-4 w-4" />;
  }
  if (status === "failed") {
    return <XCircle className="h-4 w-4" />;
  }
  if (status === "completed") {
    return <CheckCircle2 className="h-4 w-4" />;
  }
  return <ShieldCheck className="h-4 w-4" />;
}

function riskBadgeClassName(level: NonNullable<DirectorRuntimeProjection["visibleRiskBadges"]>[number]["level"]) {
  if (level === "danger") {
    return "border-red-200 bg-red-50 text-red-700";
  }
  if (level === "warning") {
    return "border-amber-200 bg-amber-50 text-amber-700";
  }
  return "border-sky-200 bg-sky-50 text-sky-700";
}

function formatQualityDebtSummary(summary: DirectorRuntimeProjection["qualityDebtSummary"] | null | undefined): string | null {
  if (!summary || summary.deferredChapterCount <= 0) {
    return null;
  }
  return summary.deferredChapterOrders.length
    ? runtimeText("qualityDebtChapters", { chapters: chapterList(summary.deferredChapterOrders) })
    : runtimeText("qualityDebt");
}

function formatQualityBudgetSummary(summary: DirectorRuntimeProjection["qualityBudgetSummary"] | null | undefined): string | null {
  if (!summary) {
    return null;
  }
  const chapter = typeof summary.currentChapterOrder === "number"
    ? chapterList([summary.currentChapterOrder]) : runtimeText("currentChapter");
  return runtimeText("qualityBudget", {
    chapter,
    repairs: Math.min(1, summary.patchRepairUsed + summary.chapterRewriteUsed),
    replans: Math.min(1, summary.windowReplanUsed),
    next: runtimeText(`budgetAction.${summary.nextAction}`, { defaultValue: summary.nextActionLabel }),
  });
}

function formatRootCauseSummary(projection: DirectorRuntimeProjection): string | null {
  if (!projection.rootCauseCode || projection.rootCauseCode === "none") {
    return null;
  }
  return runtimeText(`rootCause.${projection.rootCauseCode}`, { defaultValue: projection.rootCauseCode });
}

function formatRiskAction(action: NonNullable<DirectorRuntimeProjection["latestRiskAssessment"]>["action"]): string {
  if (action === "forced_pause" || action === "pause_requested" || action === "paused") return runtimeText("riskAction.pause");
  return runtimeText(`riskAction.${action}`, { defaultValue: action });
}

function riskScoreClassName(score: number): string {
  if (score >= 8) return "border-destructive/30 bg-destructive/5 text-destructive";
  if (score >= 5) return "border-amber-300 bg-amber-50 text-amber-900";
  return "border-sky-300 bg-sky-50 text-sky-900";
}

function formatPercent(value: number | null | undefined): string {
  const percent = typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.min(100, Math.round(value))) : 0;
  return formatNumber(percent / 100, { style: "percent" });
}

export default function DirectorRuntimeProjectionCard({
  projection,
  className,
  compact = false,
}: DirectorRuntimeProjectionCardProps) {
  useUiTranslation("autoDirector");
  if (!projection) {
    return null;
  }
  const primaryText = presentDirectorField(projection, "headline")?.trim()
    || projection.currentLabel?.trim()
    || projection.lastEventSummary?.trim()
    || runtimeText("syncing");
  const detailText = presentDirectorField(projection, "detail")?.trim();
  const attentionText = projection.requiresUserAction
    ? projection.blockingReason?.trim()
      || presentDirectorField(projection, "blockedReason")?.trim()
      || projection.lastEventSummary?.trim()
      || runtimeText("reviewCheckpoint")
    : projection.blockingReason?.trim() || presentDirectorField(projection, "blockedReason")?.trim();
  const progressLine = localizeMessage(projection.progressBreakdown?.explanationUiMessage, projection.progressBreakdown?.explanation).trim()
    || presentDirectorProgressSummary(projection)?.trim()
    || null;
  const qualityDebtLine = formatQualityDebtSummary(projection.qualityDebtSummary);
  const qualityBudgetLine = formatQualityBudgetSummary(projection.qualityBudgetSummary);
  const rootCauseLine = formatRootCauseSummary(projection);
  const obligationLine = projection.blockingObligations && projection.blockingObligations.length > 0
    ? runtimeText("obligations", { items: new Intl.ListFormat(getLocale(), { type: "unit" }).format(projection.blockingObligations.slice(0, 3).map(item => item.summary)) })
    : null;
  const activeExecutionLine = projection.activeExecution
    ? runtimeText("background", { step: [
      nodeLabel({ nodeKey: projection.activeExecution.stepType, fallback: projection.currentAction || runtimeText("directorTask") }),
      projection.activeExecution.resourceClass,
    ].filter(Boolean).join(" · ") })
    : null;
  const waitingLine = projection.waitingReason ? runtimeText("waitingReason", { reason: projection.waitingReason }) : null;
  const workerHealthLine = projection.workerHealth
    ? [
      runtimeText("queued", { count: projection.workerHealth.queuedCommandCount }),
      projection.workerHealth.runningCommandCount > 0 ? runtimeText("running", { count: projection.workerHealth.runningCommandCount }) : null,
      projection.workerHealth.currentWorkerId ? runtimeText("worker", { id: projection.workerHealth.currentWorkerId }) : null,
    ].filter(Boolean).join(" · ")
    : null;
  const helperLines = [
    activeExecutionLine,
    waitingLine,
    workerHealthLine,
    projection.nextActionLabel ? runtimeText("next", { label: presentDirectorField(projection, "nextActionLabel") ?? projection.nextActionLabel }) : null,
    projection.recommendedAction?.reason ? runtimeText("reason", { reason: projection.recommendedAction.reason }) : null,
    projection.isAutopilotRecoverable ? runtimeText("canResume") : null,
    rootCauseLine,
    obligationLine,
    qualityBudgetLine,
    qualityDebtLine,
    projection.scopeSummary,
    progressLine,
  ].filter((line): line is string => Boolean(line?.trim()));
  const recentEvents = projection.recentEvents.slice(0, compact ? 2 : 4);
  const recentIssues = projection.recentIssues?.slice(0, compact ? 2 : 6) ?? [];
  const usageSummary = projection.usageSummary ?? null;
  const stepUsage = projection.stepUsage?.slice(0, compact ? 2 : 4) ?? [];
  const promptUsage = projection.promptUsage?.slice(0, compact ? 2 : 6) ?? [];
  const visibleRiskBadges = projection.visibleRiskBadges?.slice(0, compact ? 3 : 6) ?? [];
  const progressBreakdown = projection.progressBreakdown ?? null;
  const latestRisk = projection.latestRiskAssessment ?? null;
  const riskHistory = projection.riskHistory ?? [];
  const affectedRiskChapters = latestRisk?.affectedChapterOrders.length
    ? chapterList(latestRisk.affectedChapterOrders)
    : runtimeText("currentStep");

  return (
    <div className={cn("rounded-lg border bg-background/80 p-3", statusClassName(projection.status), className)}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2">
          <span className="mt-0.5 shrink-0">{statusIcon(projection.status)}</span>
          <div className="min-w-0">
            <div className="text-sm font-semibold text-foreground">{uiI18n.t("directorProgress", {ns: "autoDirector"})}</div>
            <div className="mt-1 text-sm leading-5">{primaryText}</div>
          </div>
        </div>
        <Badge variant="outline" className="shrink-0 bg-background/70">
          {runtimeText(`status.${projection.status}`, { defaultValue: projection.status })}
        </Badge>
      </div>

      {visibleRiskBadges.length > 0 ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {visibleRiskBadges.map((badge) => (
            <Badge key={`${badge.source ?? "risk"}:${badge.label}`} variant="outline" className={cn("bg-background/70", riskBadgeClassName(badge.level))}>
              {badge.label}
            </Badge>
          ))}
        </div>
      ) : null}

      {latestRisk ? (
        <div className={cn("mt-3 rounded-md border px-3 py-2 text-sm leading-5", riskScoreClassName(latestRisk.score))}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium"><UiText namespace="autoDirector" messageKey="currentHighestRisk" values={{score: (latestRisk.score)}} /></span>
            <span className="text-xs"><UiText namespace="autoDirector" messageKey="impact" values={{affectedRiskChapters: (affectedRiskChapters)}} /></span>
          </div>
          <div className="mt-1">{latestRisk.evidenceSummary}</div>
          <div className="mt-1 text-xs opacity-85"><UiText namespace="autoDirector" messageKey="riskWithNextStep" values={{value1: (formatRiskAction(latestRisk.action)), recommendationReason: (latestRisk.recommendationReason)}} /></div>
        </div>
      ) : null}

      <details className="mt-3 rounded-md border bg-background/70">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-sm font-medium text-foreground">
          <span>{uiI18n.t("riskEventRecords", {ns: "autoDirector"})}</span>
          <Badge variant="outline">{projection.riskHistoryTotal ?? riskHistory.length}</Badge>
        </summary>
        <div className="space-y-2 border-t px-3 py-3">
          {riskHistory.length > 0 ? riskHistory.map((risk) => (
            <div key={risk.eventId} className={cn("rounded-md border px-3 py-2 text-xs leading-5", riskScoreClassName(risk.score))}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">{risk.score}/8 · {runtimeText(`riskCategory.${risk.category}`, { defaultValue: risk.category })}</span>
                <span>{formatDate(risk.assessedAt)}</span>
              </div>
              <div className="mt-1">{risk.evidenceSummary}</div>
              <div className="mt-1 opacity-85"><UiText namespace="autoDirector" messageKey="riskImpactSummary" values={{value1: (risk.affectedChapterOrders.length > 0 ? chapterList(risk.affectedChapterOrders) : uiI18n.t("currentTask", {ns: "autoDirector"})), value2: (formatRiskAction(risk.action))}} /></div>
              <div className="mt-1 opacity-85"><UiText namespace="autoDirector" messageKey="nextStepWithReason" values={{recommendationReason: (risk.recommendationReason)}} /></div>
            </div>
          )) : (
            <div className="text-xs leading-5 text-muted-foreground">{uiI18n.t("noRiskEventsYet", {ns: "autoDirector"})}</div>
          )}
        </div>
      </details>

      {progressBreakdown && !compact ? (
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className="rounded-md border bg-background/70 px-3 py-2">
            <div className="text-[11px] text-muted-foreground">{uiI18n.t("planning", {ns: "autoDirector"})}</div>
            <div className="mt-1 text-sm font-semibold text-foreground">{formatPercent(progressBreakdown.planningProgress ?? progressBreakdown.planningPercent)}</div>
          </div>
          <div className="rounded-md border bg-background/70 px-3 py-2">
            <div className="text-[11px] text-muted-foreground">{uiI18n.t("chapters", {ns: "autoDirector"})}</div>
            <div className="mt-1 text-sm font-semibold text-foreground">{progressBreakdown.continuableChapters}/{progressBreakdown.totalChapters}</div>
          </div>
          <div className="rounded-md border bg-background/70 px-3 py-2">
            <div className="text-[11px] text-muted-foreground">{uiI18n.t("quality", {ns: "autoDirector"})}</div>
            <div className="mt-1 text-sm font-semibold text-foreground">{formatPercent(progressBreakdown.qualityProgress ?? progressBreakdown.qualityRepairPercent)}</div>
          </div>
          <div className="rounded-md border bg-background/70 px-3 py-2">
            <div className="text-[11px] text-muted-foreground">{uiI18n.t("currentAction", {ns: "autoDirector"})}</div>
            <div className="mt-1 text-sm font-semibold text-foreground">{formatPercent(progressBreakdown.activeJobProgress)}</div>
          </div>
        </div>
      ) : null}

      {attentionText ? (
        <div className="mt-3 rounded-md border bg-background/70 px-3 py-2 text-sm leading-5">
          {projection.requiresUserAction ? uiI18n.t("needsYourAttention", {ns: "autoDirector"}) : uiI18n.t("pauseReason", {ns: "autoDirector"})}{attentionText}
        </div>
      ) : null}

      {detailText && detailText !== attentionText ? (
        <div className="mt-3 rounded-md border bg-background/70 px-3 py-2 text-sm leading-5">
          {detailText}
        </div>
      ) : null}

      {helperLines.length > 0 && !compact ? (
        <div className="mt-3 space-y-2">
          {helperLines.map((line) => (
            <div key={line} className="rounded-md border bg-background/70 px-3 py-2 text-xs leading-5 text-muted-foreground">
              {line}
            </div>
          ))}
        </div>
      ) : null}

      {usageSummary ? (
        <div className="mt-3 rounded-md border bg-background/70 px-3 py-2 text-xs leading-5 text-muted-foreground">
          <div className="font-medium text-foreground">{uiI18n.t("aiUsage", {ns: "autoDirector"})}</div>
          <div className="mt-1">{formatUsageLine(usageSummary)}</div>
          {promptUsage.length > 0 && !compact ? (
            <div className="mt-2 space-y-1">
              <div className="text-[11px] font-medium text-muted-foreground">{uiI18n.t("stageUsage", {ns: "autoDirector"})}</div>
              {promptUsage.map((item) => (
                <div key={`${item.promptAssetKey}:${item.promptVersion ?? ""}:${item.nodeKey ?? ""}`} className="flex flex-wrap items-center justify-between gap-2 border-t pt-1">
                  <span className="min-w-0 truncate text-foreground">
                    {nodeLabel({ label: item.label ?? item.promptAssetKey, nodeKey: item.nodeKey })}
                  </span>
                  <span className="shrink-0">{formatUsageLine(item)}</span>
                </div>
              ))}
            </div>
          ) : null}
          {stepUsage.length > 0 && !compact ? (
            <div className="mt-2 space-y-1">
              <div className="text-[11px] font-medium text-muted-foreground">{uiI18n.t("advanceSteps", {ns: "autoDirector"})}</div>
              {stepUsage.map((item) => (
                <div key={item.stepIdempotencyKey} className="flex flex-wrap items-center justify-between gap-2 border-t pt-1">
                  <span className="min-w-0 truncate text-foreground">
                    {nodeLabel({ label: item.label, nodeKey: item.nodeKey })}
                  </span>
                  <span className="shrink-0">{formatUsageLine(item)}</span>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="mt-3 flex flex-wrap gap-2 text-xs text-muted-foreground">
        <span className="rounded-full bg-background/70 px-2 py-1"><UiText namespace="autoDirector" messageKey="advanceMode" values={{value1: (runtimeText(`policy.${projection.policyMode}`, { defaultValue: projection.policyMode }))}} /></span>
        <span className="rounded-full bg-background/70 px-2 py-1"><UiText namespace="autoDirector" messageKey="updatedAt" values={{value1: (formatDate(projection.updatedAt))}} /></span>
      </div>

      {recentIssues.length > 0 ? (
        <div className="mt-3 space-y-2">
          <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("issueRecords", {ns: "autoDirector"})}</div>
          {recentIssues.map(({ occurrence, decision }) => {
            const target = occurrence.chapterId && projection.novelId
              ? `/novels/${projection.novelId}/chapters/${occurrence.chapterId}`
              : projection.novelId ? `/novels/${projection.novelId}/edit` : null;
            return (
              <div key={occurrence.fingerprint} className="rounded-md border bg-background/70 px-3 py-2 text-xs leading-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-foreground">{occurrence.summary}</span>
                  {target ? <Link className="text-primary hover:underline" to={target}>{uiI18n.t("goToHandle", {ns: "autoDirector"})}</Link> : null}
                </div>
                <div className="mt-1 text-muted-foreground"><UiText namespace="autoDirector" messageKey="riskOccurrenceSummary" values={{issueCode: (occurrence.issueCode), value2: (occurrence.chapterOrder ? (uiI18n.t("chapterOrderPrefix", {ns: "autoDirector", chapterOrder: uiTextValue((occurrence.chapterOrder), "template")}) + " ") : ""), value3: (occurrence.riskScore ?? uiI18n.t("pendingEvaluation", {ns: "autoDirector"})), value4: (decision ? ` · ${runtimeText(`issueAction.${decision.action}`, { defaultValue: decision.action })} · ${runtimeText(`policySource.${decision.policySource}`, { defaultValue: decision.policySource })}` : "")}} /></div>
              </div>
            );
          })}
        </div>
      ) : null}

      {recentEvents.length > 0 && !compact ? (
        <div className="mt-3 space-y-2">
          <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("recentProgress", {ns: "autoDirector"})}</div>
          {recentEvents.map((event) => (
            <div key={event.eventId} className="rounded-md border bg-background/70 px-3 py-2 text-xs leading-5">
              <div className="text-foreground">{event.summary}</div>
              <div className="mt-1 text-muted-foreground">{formatDate(event.occurredAt)}</div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
