import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue, formatDateTime } from "@/i18n";
import {InvocationUsageList} from "./usage";
import { History, ListChecks, ShieldCheck, ShieldAlert } from "lucide-react";
import type { DashboardView, DirectorTimelineEvent } from "@/api/directorNext";
import DirectorBadge, { directorDriverLabel } from "./DirectorBadge";
import DirectorGate, {type PlanEditorRenderer} from "./DirectorGate";
import DirectorDriveSwitch from "./DirectorDriveSwitch";
import type {ReactNode} from "react";
import DirectorCharacterCandidates, {useDirectorCharacterCandidates} from "./characters/DirectorCharacterCandidates";
import ChapterBudgetRecovery from "./budget/ChapterBudgetRecovery";
import UnknownClaimsRecovery from "./UnknownClaimsRecovery";
import WorkflowProgressBar from "@/components/workflow/WorkflowProgressBar";
import PanelDisclosure from "./panel/PanelDisclosure";
import {DirectorExperimentalTelemetryDisclosure} from "./DirectorBatch1Sections";
import { ErrorDiagnosticsGuidance } from "@/components/diagnostics";

export type PanelPlanEditorRenderer = (input: Parameters<PlanEditorRenderer>[0], nextRange: DashboardView["nextLaunchRange"]) => ReactNode;

interface DirectorPanelProps {
  view: DashboardView;
  novelId: string;
  outlineBound?: boolean;
  timeline?: DirectorTimelineEvent[];
  preview?: boolean;
  startForm?: ReactNode | ((range: DashboardView["nextLaunchRange"], driver: DashboardView["driver"]) => ReactNode);
  reviewTarget?:string;
  reviewReady?:boolean;
  reviewCanRegenerate?:boolean;
  reviewRunId?:string;
  reviewVersion?:number;
  renderPlanEditor?: PanelPlanEditorRenderer;
  proseApproval?:import("./DirectorGate").ChapterProseApproval;
  batchProseApproval?:Omit<import("./DirectorGate").BatchProseApproval, "nextRange" | "blockedByCharacters">;
  onSelectChapterOrder?: (chapterOrder: number) => void;
}

function formatDebtCodeLabel(code: string): string {
  const normalized = code.trim().toLowerCase();
  const directKey = {
    length_over_hard_max: "debtCodeLengthOverHardMax",
    length_over_soft_max: "debtCodeLengthOverSoftMax",
    length_under_soft_min: "debtCodeLengthUnderSoftMin",
    local_window_replan: "debtCodeLocalWindowReplan",
    local_gap: "debtCodeLocalGap",
    local_patch_plan: "debtCodeLocalPatchPlan",
    chapter_title_diversity: "debtCodeChapterTitleDiversity",
    review_unavailable: "debtCodeReviewUnavailable",
    acceptance_gate_unavailable: "debtCodeAcceptanceGateUnavailable",
    style_review_unavailable: "debtCodeStyleReviewUnavailable",
  } as const;
  if (normalized in directKey) {
    return uiI18n.t(directKey[normalized as keyof typeof directKey], { ns: "directorNext" });
  }
  if (normalized.startsWith("obligation:")) {
    return uiI18n.t("debtCodeObligationUnmet", { ns: "directorNext" });
  }
  if (normalized.startsWith("repair_failure:")) {
    return uiI18n.t("debtCodeRepairIncomplete", { ns: "directorNext" });
  }
  if (normalized.startsWith("continuity")) {
    return uiI18n.t("debtCodeContinuityConflict", { ns: "directorNext" });
  }
  return uiI18n.t("debtCodeGenericReminder", { ns: "directorNext" });
}

function formatEvent(event: DirectorTimelineEvent): string {
  const label: Record<string, string> = {
    command_accepted: uiI18n.t("navigationWritingCommandReceived", {ns:"directorNext"}),
    step_started: uiI18n.t("navigationStageStarted", {ns:"directorNext"}),
    step_finished: uiI18n.t("navigationStageCompleted", {ns:"directorNext"}),
    quality_debt_recorded: uiI18n.t("navigationQualityReminderRecorded", {ns:"directorNext"}),
    stop_signal: uiI18n.t("navigationPauseReasonRecorded", {ns:"directorNext"}),
    token_usage: uiI18n.t("navigationAiCallCompleted", {ns:"directorNext"}),
    experimental_adaptive_window: uiI18n.t("handoff.timelineAdaptiveWindow", {ns:"directorNext"}),
    experimental_character_agency_draft: uiI18n.t("handoff.timelineCharacterAgency", {ns:"directorNext"}),
  };
  return label[event.type] ?? uiI18n.t("navigationWritingRecordUpdated", {ns:"directorNext"});
}

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? uiI18n.t("navigationUnknownTime", {ns:"directorNext"}) : formatDateTime(date);
}

export function canLaunchDirectorRun(view: DashboardView): boolean {
  return ["completed", "cancelled", "failed"].includes(view.mode)
    && view.availableActions.some(action => action.command === "open_run");
}

export function resolveReplanNavigation(view: DashboardView | null | undefined, chapterId: string | null) {
  const target = view?.replanTarget;
  return {
    target: target?.chapterId === chapterId ? target : undefined,
    clear: chapterId !== null && Boolean(view && view.mode !== "paused"),
  };
}

export default function DirectorPanel({ view, novelId, timeline = [], preview = false, startForm, reviewTarget, reviewReady = false, reviewCanRegenerate = false, reviewRunId, reviewVersion, renderPlanEditor, proseApproval, batchProseApproval, outlineBound = false, onSelectChapterOrder }: DirectorPanelProps) {
  useUiTranslation("directorNext");
  const candidates = useDirectorCharacterCandidates(view.runId, !preview);
  const candidatePage = candidates.data?.data;
  const reviewingCharacters = candidatePage?.reviews.some(r => r.blocking) ?? false;
  const canLaunch = !preview && canLaunchDirectorRun(view);
  const launchForm = canLaunch && (typeof startForm === "function" ? startForm(view.nextLaunchRange, view.driver) : startForm);
  const badgeView = {
    ...view,
    headline: reviewingCharacters ? uiI18n.t("navigationConfirmTheCharactersInThisChapterToContinue", {ns:"directorNext"}) : view.headline,
    availableActions: view.availableActions.filter(action =>
      !(reviewingCharacters && action.command === "resume") && !(launchForm && action.command === "open_run")),
  };
  const reviewAction = view.availableActions.find(action=>action.id.startsWith("review:") && action.kind==="navigate" && action.target===reviewTarget);
  const currentReview = reviewAction && reviewRunId===view.runId && reviewVersion===view.sourceTrace.controlVersion;
  const reviewingCurrentGate = currentReview && reviewReady;
  const recoveringReview = currentReview && reviewAction.id === "review:chapter_task_sheet" && reviewCanRegenerate;
  const driveSwitch = view.availableActions.find(action => action.command === "handoff" && action.toDriver);
  const chapterProgress = view.chapterProgress;
  const chapterListProgress = view.chapterListProgress;
  const progress = chapterProgress ?? view.progress;

  return (
    <div className="flex min-h-0 min-w-0 flex-col pb-4">
      <section id="director-current-work" aria-label={uiI18n.t("currentWork", {ns: "directorNext"})} className="rounded-xl bg-muted/55 p-4">
        <DirectorBadge panel view={badgeView} novelId={novelId} preview={preview} currentNavigationTarget={reviewTarget} openRunLabel={outlineBound ? uiI18n.t("navigationChooseAndConfirmTheNextChapter", {ns:"directorNext"}) : undefined} />
        {view.activeModel ? (
          <p className="mt-2 text-xs text-muted-foreground" title={uiI18n.t("activeRunModelScopeHint", {ns: "directorNext"})}>
            <UiText
              namespace="directorNext"
              messageKey="activeRunModelLine"
              values={{ provider: view.activeModel.provider, model: view.activeModel.model }}
            />
          </p>
        ) : null}
        {reviewingCharacters && <p className="mt-2 text-sm text-muted-foreground">{view.headline}</p>}
        {chapterListProgress ? (
          <div className="mt-3 space-y-2 text-xs" role="status" aria-live="polite">
            <p>{chapterListProgress.label}</p>
            <div role="progressbar" aria-label={uiI18n.t("chapterSplitProgress", {ns: "directorNext"})} aria-valuemin={0}
              aria-valuemax={chapterListProgress.totalChapters} aria-valuenow={chapterListProgress.completedChapters}>
              <WorkflowProgressBar progress={chapterListProgress.completedChapters / chapterListProgress.totalChapters} />
            </div>
            <p className="text-muted-foreground"><UiText namespace="directorNext" messageKey="chapterListGenerationSummary" values={{completedChapters: (chapterListProgress.completedChapters), totalChapters: (chapterListProgress.totalChapters), value3: (chapterListProgress.completedChapters === chapterListProgress.totalChapters
                ? uiI18n.t("validatingSavingChapterList", {ns: "directorNext"}) : uiI18n.t("progressUpdatesPerBeat", {ns: "directorNext"}))}} /></p>
          </div>
        ) : null}
        {chapterProgress ? <p className="mt-2 text-xs text-muted-foreground"><UiText namespace="directorNext" messageKey="manuscriptChapterRange" values={{from: (chapterProgress.from), to: (chapterProgress.to)}} /></p> : null}
        <div className="mt-4" role="progressbar" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done} aria-label={chapterProgress ? uiI18n.t("manuscriptCompletionProgress", {ns: "directorNext"}) : uiI18n.t("directorStageProgress", {ns: "directorNext"})}>
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{chapterProgress ? uiI18n.t("navigationManuscriptCheckedAndSaved", {ns: "directorNext"}) : uiI18n.t("navigationPlanningProgress", {ns: "directorNext"})}</span>
            <span className="font-medium tabular-nums text-foreground">{progress.done}/{progress.total}{chapterProgress ? (" " + uiI18n.t("chapterLabel", {ns: "directorNext"})) : (" " + uiI18n.t("stage", {ns: "directorNext"}))}</span>
          </div>
          <div className="mt-2 h-1 overflow-hidden rounded-full bg-border" aria-hidden="true">
            <div className={`h-full rounded-full motion-safe:transition-[width] ${view.mode === "completed" ? "bg-success" : "bg-primary"}`} style={{ width: `${progress.total > 0 ? Math.min(100, (progress.done / progress.total) * 100) : 0}%` }} />
          </div>
        </div>
      </section>

      <section id="director-next-action" aria-label={uiI18n.t("whatYouNeedToDo", {ns: "directorNext"})} className="space-y-3 py-5">
        {!(launchForm && view.mode === "completed") && <p className="text-sm leading-6 text-muted-foreground">{reviewingCurrentGate ? uiI18n.t("reviewStageResultsPrompt", {ns: "directorNext"}) : recoveringReview ? uiI18n.t("navigationRegenerateTheChapterTasksAndScenesThenConfirm", {ns: "directorNext"}) : view.nextActionGuidance}</p>}
        {view.detail && (
          <div className={`break-words rounded-md p-3 text-sm leading-6 ${reviewingCharacters ? "bg-muted/50 text-muted-foreground" : "bg-destructive/5 text-destructive"}`}>
            <p>{view.detail}</p>
            {!preview && !reviewingCharacters && view.mode === "failed" ? (
              <ErrorDiagnosticsGuidance
                compact
                source="director_failure"
                resetKey={`${view.runId}:${view.sourceTrace.controlVersion}:${view.detail}`}
                context={{ operation: "director.run" }}
              />
            ) : null}
          </div>
        )}
        {!preview && <DirectorCharacterCandidates page={candidatePage} runId={view.runId} novelId={novelId}
          proseReview={view.availableActions.some(action => action.id === "review:chapter_batch_closed")}/>}
        {candidates.isError && <p role="alert" className="text-sm text-destructive">{uiI18n.t("characterCandidatesLoadFailed", {ns: "directorNext"})}</p>}
        {view.mode === "paused" && view.chapterBudget && <ChapterBudgetRecovery key={`${view.runId}:${view.sourceTrace.controlVersion}:${view.chapterBudget.chapterId}`}
          budget={view.chapterBudget} runId={view.runId} novelId={novelId} expectedVersion={view.sourceTrace.controlVersion} disabled={preview || reviewingCharacters}/>}
        {view.mode === "paused" && view.unknownClaims && <UnknownClaimsRecovery key={`${view.runId}:${view.sourceTrace.controlVersion}:${view.unknownClaims.chapterId}`}
          claims={view.unknownClaims} runId={view.runId} novelId={novelId} expectedVersion={view.sourceTrace.controlVersion} disabled={preview || reviewingCharacters}/>}
        {!preview && view.mode === "waiting_gate" && (reviewingCurrentGate || recoveringReview) && <DirectorGate key={`${view.runId}:${view.sourceTrace.controlVersion}`} runId={view.runId} novelId={novelId} expectedVersion={view.sourceTrace.controlVersion} reviewType={reviewAction?.id.slice("review:".length)} canConfirm={Boolean(reviewingCurrentGate)} proseApproval={proseApproval}
          batchProseApproval={batchProseApproval ? {...batchProseApproval, nextRange: view.nextLaunchRange, blockedByCharacters: reviewingCharacters} : undefined}
          renderPlanEditor={renderPlanEditor && (input => renderPlanEditor(input, view.nextLaunchRange))}/>}
        {!outlineBound && driveSwitch?.toDriver && <DirectorDriveSwitch runId={view.runId} novelId={novelId} expectedVersion={view.sourceTrace.controlVersion} toDriver={driveSwitch.toDriver} label={driveSwitch.label} disabled={preview}/>}
        {launchForm}
      </section>

      <section className="border-y border-border/60 py-3" aria-label={uiI18n.t("qualityAlerts", {ns: "directorNext"})}>
        {view.debts.count > 0 ? <>
          <p className="flex items-center gap-2.5 text-sm font-semibold"><ShieldAlert className="size-4 shrink-0 text-warning" aria-hidden="true" />{uiI18n.t("navigationQualityReminders401d9f", {ns:"directorNext", count:view.debts.count})}</p>
          {view.debts.items && view.debts.items.length > 0 ? (
            <ul className="mt-2 space-y-1.5 pl-6 text-xs">
              {view.debts.items.map((debt, index) => (
                <li key={`${debt.chapterOrder}:${debt.code}:${index}`} className="flex items-center justify-between gap-2 rounded-md bg-muted/40 px-2.5 py-1.5">
                  <div className="min-w-0">
                    <span className="font-medium text-foreground">
                      {uiI18n.t("debtItemChapterLabel", { ns: "directorNext", order: debt.chapterOrder })}
                    </span>
                    <span className="mx-1.5 text-muted-foreground">·</span>
                    <span className="break-words text-muted-foreground">{formatDebtCodeLabel(debt.code)}</span>
                  </div>
                  {onSelectChapterOrder ? (
                    <button
                      type="button"
                      onClick={() => onSelectChapterOrder(debt.chapterOrder)}
                      className="shrink-0 rounded px-1.5 py-0.5 text-xs font-medium text-primary hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {uiI18n.t("debtOpenChapterAction", { ns: "directorNext" })}
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : view.debts.chapterOrders.length > 0 ? (
            <p className="mt-1 pl-7 text-sm leading-6 text-muted-foreground"><UiText namespace="directorNext" messageKey="navigationOpenChaptersFromTheDirectoryOnTheLeft" values={{value1: (view.debts.chapterOrders.join(uiI18n.t("profileListSeparator", {ns:"directorNext"})))}} /></p>
          ) : null}
        </> : <p className="flex items-center gap-2.5 text-sm text-muted-foreground"><ShieldCheck className="size-4 shrink-0" aria-hidden="true" />{uiI18n.t("navigationNoQualityRemindersForThisRun", {ns: "directorNext"})}</p>}
      </section>

      <div className="divide-y divide-border/60">
        <PanelDisclosure icon={History} title={uiI18n.t("navigationWritingTimeline", {ns: "directorNext"})}>
          {timeline.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">{uiI18n.t("noTimelineAvailable", {ns: "directorNext"})}</p>
          ) : (
            <ol className="space-y-2 pl-1">
              {timeline.slice(-8).reverse().map((event) => (
                <li key={`${event.seq}-${event.type}`} className="flex gap-3 text-xs">
                  <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-muted-foreground/60" aria-hidden="true" />
                  <span className="min-w-0 text-muted-foreground">
                    <span className="block text-foreground">{formatEvent(event)}</span>
                    <time className="mt-0.5 block tabular-nums" dateTime={event.createdAt}>{formatTime(event.createdAt)}</time>
                  </span>
                </li>
              ))}
            </ol>
          )}
        </PanelDisclosure>

        {!preview && <InvocationUsageList runId={view.runId} active={["running","queued"].includes(view.mode)}/>}
        {view.experimentalTelemetry ? (
          <DirectorExperimentalTelemetryDisclosure telemetry={view.experimentalTelemetry} />
        ) : null}
        <PanelDisclosure icon={ListChecks} title={uiI18n.t("viewRunDiagnostics", {ns: "directorNext"})}>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 text-xs text-muted-foreground">
            <dt>{uiI18n.t("creationMethod", {ns: "directorNext"})}</dt><dd className="text-foreground">{directorDriverLabel(view.driver)}</dd>
            <dt>{uiI18n.t("planVersion", {ns: "directorNext"})}</dt><dd className="break-all text-foreground">{view.sourceTrace.planVersion}</dd>
            <dt>{uiI18n.t("stateVersion", {ns: "directorNext"})}</dt><dd className="text-foreground">{view.sourceTrace.controlVersion}</dd>
            <dt>{uiI18n.t("stageComplete", {ns: "directorNext"})}</dt><dd className="text-foreground">{view.progress.done}/{view.progress.total}</dd>
          </dl>
        </PanelDisclosure>
      </div>
    </div>
  );
}
