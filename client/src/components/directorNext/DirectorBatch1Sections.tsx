import { useTranslation as useUiTranslation, formatNumber } from "@/i18n";
import { FlaskConical, ListChecks } from "lucide-react";
import type {
  DirectorAdaptiveWindowSnapshot,
  DirectorCharacterAgencyDraftSnapshot,
  DirectorExperimentalTelemetryView,
} from "@ai-novel/shared/types/director/experimentalOptions";
import type { DirectorStartSetupSummary } from "@ai-novel/shared/types/director/workspace";
import PanelDisclosure from "./panel/PanelDisclosure";

export function DirectorStartSetupSummaryDisclosure({
  summary,
}: {
  summary: DirectorStartSetupSummary;
}) {
  const { t } = useUiTranslation("directorNext");
  const notSet = t("handoff.notSet");
  const storyModes = [summary.primaryStoryModeName, summary.secondaryStoryModeName]
    .filter(Boolean)
    .join(" + ") || notSet;
  const aiFreedomLabel = summary.aiFreedom
    ? t(
      summary.aiFreedom === "low"
        ? "handoff.freedomLow"
        : summary.aiFreedom === "high"
          ? "handoff.freedomHigh"
          : "handoff.freedomMedium",
    )
    : notSet;
  const projectModeLabel = summary.projectMode
    ? t(
      summary.projectMode === "ai_led"
        ? "handoff.projectAiLed"
        : summary.projectMode === "draft_mode"
          ? "handoff.projectDraftMode"
          : summary.projectMode === "auto_pipeline"
            ? "handoff.projectAutoPipeline"
            : "handoff.projectCoPilot",
    )
    : notSet;
  const continuationLabel = summary.writingMode === "continuation"
    ? (summary.continuationSourceLabel || t("handoff.continuationMode"))
    : t("handoff.originalMode");

  const rows = [
    { key: "genre", label: t("handoff.fieldGenre"), value: summary.genreName || notSet },
    { key: "modes", label: t("handoff.fieldStoryModes"), value: storyModes },
    {
      key: "chapters",
      label: t("handoff.fieldEstimatedChapters"),
      value: summary.estimatedChapterCount
        ? t("handoff.chaptersUnit", { value: formatNumber(summary.estimatedChapterCount) })
        : notSet,
    },
    {
      key: "chapterLength",
      label: t("handoff.fieldChapterLength"),
      value: summary.defaultChapterLength
        ? t("handoff.charsUnit", { value: formatNumber(summary.defaultChapterLength) })
        : notSet,
    },
    { key: "aiFreedom", label: t("handoff.fieldAiFreedom"), value: aiFreedomLabel },
    { key: "projectMode", label: t("handoff.fieldProjectMode"), value: projectModeLabel },
    { key: "world", label: t("handoff.fieldWorld"), value: summary.worldName || notSet },
    { key: "continuation", label: t("handoff.fieldContinuationSource"), value: continuationLabel },
    {
      key: "platform",
      label: t("handoff.fieldPlatform"),
      value: summary.writingPlatformLabel || summary.writingPlatform || notSet,
    },
  ];

  return (
    <div className="rounded-xl bg-muted/45 px-3">
      <PanelDisclosure
        icon={ListChecks}
        title={t("handoff.setupSummaryTitle")}
        value={summary.genreName || notSet}
      >
        <p className="mb-3 text-xs leading-5 text-muted-foreground">{t("handoff.setupSummaryHint")}</p>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-xs">
          {rows.map((row) => (
            <div key={row.key} className="contents">
              <dt className="text-muted-foreground">{row.label}</dt>
              <dd className="break-words text-foreground">{row.value}</dd>
            </div>
          ))}
        </dl>
      </PanelDisclosure>
    </div>
  );
}

function AdaptiveWindowTelemetryBlock({ snapshot }: { snapshot: DirectorAdaptiveWindowSnapshot }) {
  const { t, i18n } = useUiTranslation("directorNext");
  const windowSummaryText = snapshot.summaryCode === "preflight_degraded"
    ? t("experimental.summaryPreflightDegraded")
    : snapshot.summaryCode === "planning_failed"
      ? t("experimental.summaryPlanningFailed")
      : snapshot.summaryCode === "event_log_failed"
        ? t("experimental.summaryEventLogFailed")
        : snapshot.windowSummary;
  const fallbackReasonText = snapshot.fallbackReasonCode === "structured_output_unsupported"
    ? t("experimental.fallbackReasonStructuredOutputUnsupported")
    : snapshot.fallbackReasonCode === "preflight_incompatible"
      ? t("experimental.fallbackReasonPreflightIncompatible")
      : snapshot.fallbackReasonCode === "event_log_failed"
        ? t("experimental.fallbackReasonEventLogFailed")
        : snapshot.fallbackReason;
  const statusLabel = snapshot.status === "applied"
    ? t("experimental.statusApplied")
    : snapshot.status === "preflight_degraded"
      ? t("experimental.statusPreflightDegraded")
      : t("experimental.statusFallback");
  const riskLabel = (risk: DirectorAdaptiveWindowSnapshot["decisions"][number]["riskLevel"]) =>
    risk === "routine"
      ? t("experimental.riskRoutine")
      : risk === "milestone_climax"
        ? t("experimental.riskMilestone")
        : t("experimental.riskTurningPoint");
  const depthLabel = (depth: DirectorAdaptiveWindowSnapshot["decisions"][number]["planningDepth"]) =>
    depth === "lightweight"
      ? t("experimental.depthLightweight")
      : depth === "deep"
        ? t("experimental.depthDeep")
        : t("experimental.depthStandard");

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-semibold text-foreground">
          {t("experimental.adaptiveTitle")} · {t("experimental.chapterRange", { from: snapshot.fromChapterOrder, to: snapshot.toChapterOrder })}
        </span>
        <span className="rounded bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
          {statusLabel}
        </span>
      </div>
      <p className="text-xs leading-5 text-muted-foreground">{windowSummaryText}</p>
      <p className="text-[11px] tabular-nums text-muted-foreground">
        {t("experimental.tokenAllocation", {
          authorized: formatNumber(snapshot.totalAuthorizedBudgetTokens),
          allocated: formatNumber(snapshot.totalAllocatedTokens),
          fallback: snapshot.fallbackUsedCount,
        })}
      </p>
      {fallbackReasonText ? (
        <p className="rounded-md bg-warning/10 px-2.5 py-1.5 text-xs text-foreground">
          {t("experimental.fallbackReasonLabel", { reason: fallbackReasonText })}
        </p>
      ) : null}
      {snapshot.decisions.length > 0 ? (
        <ul className="space-y-1.5 text-xs">
          {snapshot.decisions.map((decision) => {
            const rationaleText = decision.rationaleCode === "standard_fallback"
              ? t("experimental.rationaleStandardFallback")
              : decision.rationale;
            return (
              <li key={decision.chapterOrder} className="rounded-md bg-muted/40 px-2.5 py-1.5">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span className="font-medium text-foreground">
                    {t("experimental.chapterDecisionLabel", { order: decision.chapterOrder })} · {riskLabel(decision.riskLevel)} · {depthLabel(decision.planningDepth)}
                  </span>
                  <span className="text-[11px] text-muted-foreground">
                    {decision.fallbackToStandard || !decision.approved
                      ? t("experimental.decisionFallback")
                      : decision.clampedFields.length > 0
                        ? t("experimental.decisionClamped")
                        : t("experimental.decisionApproved")}
                  </span>
                </div>
                <p className="mt-1 text-[11px] leading-4 text-muted-foreground">{rationaleText}</p>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}

function CharacterAgencyTelemetryBlock({ drafts }: { drafts: DirectorCharacterAgencyDraftSnapshot[] }) {
  const { t, i18n } = useUiTranslation("directorNext");
  const listSeparator = i18n.resolvedLanguage === "en" ? ", " : "、";
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-semibold text-foreground">{t("experimental.agencyTitle")}</span>
        <span className="rounded bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
          {t("experimental.agencyDraftOnlyBadge")}
        </span>
      </div>
      {drafts.map((draft, index) => {
        const statusLabel = draft.status === "completed"
          ? t("experimental.agencyStatusCompleted")
          : draft.status === "skipped"
            ? t("experimental.agencyStatusSkipped")
            : t("experimental.agencyStatusFailed");
        const triggerText = draft.triggerKind === "milestone" && draft.triggerMilestoneLabel
          ? t("experimental.agencyTriggerMilestone", {
            order: draft.atChapterOrder,
            label: draft.triggerMilestoneLabel,
          })
          : draft.triggerKind === "window_start"
            ? t("experimental.agencyTriggerWindowStart", { order: draft.atChapterOrder })
            : draft.triggerReason;
        const errorText = draft.statusReasonCode === "insufficient_characters"
          ? t("experimental.agencyErrorInsufficientCharacters")
          : draft.statusReasonCode === "event_log_failed"
            ? t("experimental.agencyErrorEventLogFailed")
            : draft.error;
        return (
          <div key={`${draft.atChapterOrder}:${draft.generatedAt}:${index}`} className="space-y-2 rounded-md bg-muted/40 p-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <span className="font-medium text-foreground">{triggerText}</span>
              <span className="text-[11px] text-muted-foreground">{statusLabel}</span>
            </div>
            <p className="text-[11px] tabular-nums text-muted-foreground">
              {t("experimental.agencyMeta", {
                order: draft.atChapterOrder,
                chars: draft.isolatedCharactersCount,
                rounds: draft.roundsExecuted,
                calls: draft.totalModelCalls,
              })}
            </p>
            {errorText ? <p className="text-xs text-destructive">{errorText}</p> : null}
            {draft.detectedCollisions.map((collision, cIndex) => (
              <p key={`${collision.round}:${collision.sharedTarget}:${cIndex}`} className="rounded bg-warning/10 px-2 py-1 text-[11px] text-foreground">
                {collision.involvedCharacters.length >= 2
                  ? t("experimental.agencyCollisionDetail", {
                    round: collision.round,
                    characters: collision.involvedCharacters.join(listSeparator),
                    target: collision.sharedTarget,
                  })
                  : t("experimental.agencyCollisionLabel", {
                    round: collision.round,
                    target: collision.sharedTarget,
                    summary: collision.summary,
                  })}
              </p>
            ))}
            {draft.turns.length > 0 ? (
              <ul className="space-y-1.5">
                {draft.turns.slice(0, 10).map((turn, tIndex) => (
                  <li key={`${turn.round}:${turn.characterId}:${tIndex}`} className="space-y-0.5 border-l-2 border-border pl-2">
                    <div className="font-medium text-foreground">
                      {t("experimental.agencyRoundLabel", { round: turn.round, name: turn.characterName })}
                    </div>
                    <p className="text-[11px] leading-4 text-muted-foreground">{turn.proposedAction}</p>
                    <p className="text-[11px] leading-4 text-muted-foreground">{turn.expectedWorldEffect}</p>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

export function DirectorExperimentalTelemetryDisclosure({
  telemetry,
}: {
  telemetry: DirectorExperimentalTelemetryView;
}) {
  const { t } = useUiTranslation("directorNext");
  const hasAdaptive = Boolean(telemetry.adaptiveWindow);
  const drafts = telemetry.characterAgencyDrafts ?? [];
  if (!hasAdaptive && drafts.length === 0) return null;
  return (
    <PanelDisclosure icon={FlaskConical} title={t("experimental.telemetryTitle")}>
      <div className="space-y-4">
        {telemetry.adaptiveWindow ? (
          <AdaptiveWindowTelemetryBlock snapshot={telemetry.adaptiveWindow} />
        ) : null}
        {drafts.length > 0 ? <CharacterAgencyTelemetryBlock drafts={drafts} /> : null}
      </div>
    </PanelDisclosure>
  );
}
