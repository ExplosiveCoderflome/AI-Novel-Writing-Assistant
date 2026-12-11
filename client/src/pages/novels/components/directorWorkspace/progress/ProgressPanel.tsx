import {getLocale} from "@/i18n";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import {presentDirectorField,presentDirectorLabel} from "@/lib/directorPresentation";

﻿import type {
  NovelWorkflowMilestone,
  NovelWorkflowMilestoneType,
} from "@ai-novel/shared/types/novelWorkflow";
import type {
  DirectorDashboardAction,
  DirectorDashboardMode,
  DirectorDisplayStepStatus,
} from "@ai-novel/shared/types/directorRuntime";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import {
  DIRECTOR_CANDIDATE_SETUP_STEPS,
  extractDirectorTaskSeedPayloadFromMeta,
} from "@ai-novel/shared/types/novelDirector";
import type { UnifiedTaskDetail } from "@ai-novel/shared/types/task";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import {
  getDirectorTaskSnapshot,
} from "@/api/novelDirector";
import { queryKeys } from "@/api/queryKeys";
import DirectorRuntimeProjectionCard from "@/components/autoDirector/DirectorRuntimeProjectionCard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import AITakeoverContainer, { type AITakeoverMode } from "@/components/workflow/AITakeoverContainer";
import {
  isChapterTitleDiversitySummary,
  resolveChapterTitleWarning,
} from "@/lib/directorTaskNotice";
import { extractWorkflowActivityTags } from "@/lib/novelWorkflowActivityTags";
import { useDirectorChapterTitleRepair } from "@/hooks/useDirectorChapterTitleRepair";
import { useDirectorBudgetRecovery } from "@/hooks/useDirectorBudgetRecovery";
import { useDemoSession } from "@/components/layout/demo/DemoRuntime";
import { useDemoModel } from "@/components/layout/demo/useDemoModelConnection";
import NovelDirectorPreparationJourney, {
  type DirectorPreparationStepStatus,
} from "../preparation/NovelDirectorPreparationJourney";

type DirectorExecutionViewMode = "execution_progress" | "execution_failed";

interface NovelAutoDirectorProgressPanelProps {
  mode: DirectorExecutionViewMode;
  task: UnifiedTaskDetail | null;
  taskId: string;
  titleHint?: string;
  fallbackError?: string | null;
  onConfirmAndContinue?: () => void;
  isConfirmingAndContinuing?: boolean;
  quickRetryLabel?: string;
}

type DirectorStepVisualStatus = DirectorPreparationStepStatus;
type DirectorStepDefinition = {
  key: string;
  label: string;
};

const DIRECTOR_EXECUTION_STEPS: DirectorStepDefinition[] = [
  { key: "novel_create", get label(){return uiI18n.t("presentation.createProject", {ns: "novelAutoDirectorProgressPanel"});} },
  { key: "book_contract", get label(){return uiI18n.t("presentation.bookContractAndStoryPlan", {ns: "novelAutoDirectorProgressPanel"});} },
  { key: "character_setup", get label(){return uiI18n.t("presentation.characterPreparation", {ns: "novelAutoDirectorProgressPanel"});} },
  { key: "volume_strategy", get label(){return uiI18n.t("presentation.volumeStrategyAndStructure", {ns: "novelAutoDirectorProgressPanel"});} },
  { key: "beat_sheet", get label(){return uiI18n.t("presentation.firstVolumeBeatSheetAndChapterList", {ns: "novelAutoDirectorProgressPanel"});} },
  { key: "chapter_detail_bundle", get label(){return uiI18n.t("presentation.batchChapterDetailing", {ns: "novelAutoDirectorProgressPanel"});} },
];

const DIRECTOR_CANDIDATE_SETUP_STEP_KEYS = new Set<string>(
  DIRECTOR_CANDIDATE_SETUP_STEPS.map((step) => step.key),
);

const AUTO_DIRECTOR_PLACEHOLDER_TITLES = new Set([
  "AI 自动导演小说",
  "小说流程任务",
]);

function formatDate(value: string | null | undefined): string {
  if (!value) {
    return uiI18n.t("presentation.none", {ns: "novelAutoDirectorProgressPanel"});
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return uiI18n.t("presentation.none", {ns: "novelAutoDirectorProgressPanel"});
  }
  return date.toLocaleString(getLocale());
}

function formatTokenCount(value: number | null | undefined): string {
  return new Intl.NumberFormat(getLocale()).format(Math.max(0, Math.round(value ?? 0)));
}

function resolveAutoExecutionScopeLabel(task: UnifiedTaskDetail | null): string {
  const seedPayload = extractDirectorTaskSeedPayloadFromMeta(task?.meta) as {
    autoExecution?: {
      scopeLabel?: string | null;
      totalChapterCount?: number | null;
    } | null;
  } | null;
  const scopeLabel = seedPayload?.autoExecution?.scopeLabel?.trim();
  if (scopeLabel) {
    return scopeLabel;
  }
  const fallbackCount = Math.max(1, Math.round(seedPayload?.autoExecution?.totalChapterCount ?? 10));
  return uiI18n.t("presentation.firstChapters", {ns:"novelAutoDirectorProgressPanel",count:fallbackCount});
}

function resolveDirectorStyleSeed(task: UnifiedTaskDetail | null): {
  title: string;
  summaryLines: string[];
} | null {
  const seedPayload = extractDirectorTaskSeedPayloadFromMeta(task?.meta);
  const styleIntentSummary = seedPayload?.styleIntentSummary;
  if (styleIntentSummary?.headline?.trim()) {
    return {
      title: styleIntentSummary.styleProfileName?.trim() || styleIntentSummary.headline.trim(),
      summaryLines: styleIntentSummary.stageSummaryLines ?? [],
    };
  }
  const fallbackTone = typeof (seedPayload as { styleTone?: unknown } | null)?.styleTone === "string"
    ? (((seedPayload as { styleTone?: string }).styleTone ?? "").trim())
    : "";
  if (!fallbackTone) {
    return null;
  }
  return {
    title: fallbackTone,
    summaryLines: [uiI18n.t("presentation.styleKeywords", {ns:"novelAutoDirectorProgressPanel",keywords:fallbackTone})],
  };
}

function formatCheckpoint(
  checkpoint: NovelWorkflowMilestoneType | null | undefined,
  task: UnifiedTaskDetail | null,
): string {
  if (checkpoint === "rewrite_snapshot_created") {
    return uiI18n.t("presentation.backupCreatedBeforeRewriting", {ns: "novelAutoDirectorProgressPanel"});
  }
  if (checkpoint === "candidate_selection_required") {
    return uiI18n.t("presentation.waitingForStoryDirectionConfirmation", {ns: "novelAutoDirectorProgressPanel"});
  }
  if (checkpoint === "book_contract_ready") {
    return uiI18n.t("presentation.bookContractReady", {ns: "novelAutoDirectorProgressPanel"});
  }
  if (checkpoint === "character_setup_required") {
    return uiI18n.t("presentation.characterPreparationAwaitingReview", {ns: "novelAutoDirectorProgressPanel"});
  }
  if (checkpoint === "volume_strategy_ready") {
    return uiI18n.t("presentation.volumeStrategyReady", {ns: "novelAutoDirectorProgressPanel"});
  }
  if (checkpoint === "production_experience_required") {
    return uiI18n.t("presentation.readyToWriteChooseAWritingInterface", {ns: "novelAutoDirectorProgressPanel"});
  }
  if (checkpoint === "chapter_batch_ready") {
    return uiI18n.t("presentation.pausedScope", {ns:"novelAutoDirectorProgressPanel",scope:resolveAutoExecutionScopeLabel(task)});
  }
  if (checkpoint === "step_review_required") {
    return uiI18n.t("presentation.currentStepAwaitingReview", {ns: "novelAutoDirectorProgressPanel"});
  }
  if (checkpoint === "replan_required") {
    return uiI18n.t("presentation.replanningRequired", {ns: "novelAutoDirectorProgressPanel"});
  }
  if (checkpoint === "workflow_completed") {
    return uiI18n.t("presentation.mainWorkflowComplete", {ns: "novelAutoDirectorProgressPanel"});
  }
  return uiI18n.t("presentation.none", {ns: "novelAutoDirectorProgressPanel"});
}

function isCandidateSetupFlow(task: UnifiedTaskDetail | null): boolean {
  return DIRECTOR_CANDIDATE_SETUP_STEP_KEYS.has(task?.currentItemKey ?? "");
}

function resolveDirectorExecutionStepIndex(task: UnifiedTaskDetail | null): number {
  const itemKey = task?.currentItemKey ?? "";
  const chapterExecutionKeys = new Set([
    "chapter_execution",
    "chapter_execution_node",
    "chapter.draft.write",
    "chapter.write",
  ]);
  const qualityRepairKeys = new Set([
    "reviewing",
    "repairing",
    "quality_repair",
    "chapter_quality_review_node",
    "chapter.quality.review",
    "chapter_state_commit_node",
    "chapter.state.commit",
  ]);
  if (qualityRepairKeys.has(itemKey)) {
    return 5;
  }
  if (
    (task?.status === "running" && task?.checkpointType === "chapter_batch_ready")
    || itemKey === "chapter_detail_bundle"
    || chapterExecutionKeys.has(itemKey)
  ) {
    return 5;
  }
  if (itemKey === "beat_sheet" || itemKey === "chapter_list" || itemKey === "chapter_sync") {
    return 4;
  }
  if (
    task?.checkpointType === "character_setup_required"
    || itemKey === "character_setup"
    || itemKey === "character_cast_apply"
  ) {
    return 2;
  }
  if (
    task?.checkpointType === "volume_strategy_ready"
    || itemKey === "volume_strategy"
    || itemKey === "volume_skeleton"
  ) {
    return 3;
  }
  if (
    task?.checkpointType === "book_contract_ready"
    || itemKey === "book_contract"
    || itemKey === "story_macro"
    || itemKey === "constraint_engine"
  ) {
    return 1;
  }
  return 0;
}

function resolveCandidateSetupStepIndex(task: UnifiedTaskDetail | null): number {
  const itemKey = task?.currentItemKey ?? "";
  const foundIndex = DIRECTOR_CANDIDATE_SETUP_STEPS.findIndex((step) => step.key === itemKey);
  return foundIndex >= 0 ? foundIndex : 0;
}

function resolveDirectorStepStatuses(
  task: UnifiedTaskDetail | null,
  mode: DirectorExecutionViewMode,
  steps: ReadonlyArray<DirectorStepDefinition>,
): DirectorStepVisualStatus[] {
  if (task?.status === "succeeded") {
    return steps.map(() => "completed");
  }

  const currentIndex = isCandidateSetupFlow(task)
    ? resolveCandidateSetupStepIndex(task)
    : resolveDirectorExecutionStepIndex(task);
  return steps.map((_, index) => {
    if (index < currentIndex) {
      return "completed";
    }
    if (index === currentIndex) {
      return mode === "execution_failed" || task?.pendingManualRecovery ? "failed" : "running";
    }
    return "pending";
  });
}

function mapDisplayStepStatus(status: DirectorDisplayStepStatus | null | undefined): DirectorStepVisualStatus {
  if (status === "completed") {
    return "completed";
  }
  if (status === "running") {
    return "running";
  }
  if (status === "attention") {
    return "failed";
  }
  return "pending";
}

function mapDashboardModeToContainerMode(mode: DirectorDashboardMode | null | undefined): AITakeoverMode {
  switch (mode) {
    case "failed":
      return "failed";
    case "recovering":
      return "action_required";
    case "waiting_user":
      return "waiting";
    case "idle":
      return "loading";
    case "queued":
    case "completed":
    case "running":
    default:
      return "running";
  }
}

export default function NovelAutoDirectorProgressPanel({
  mode,
  task,
  taskId,
  titleHint,
  fallbackError,
  onConfirmAndContinue,
  isConfirmingAndContinuing = false,
  quickRetryLabel,
}: NovelAutoDirectorProgressPanelProps) {
  useUiTranslation("novelAutoDirectorProgressPanel");
  useUiTranslation("directorMetadata");
  const taskChapterTitleWarning = resolveChapterTitleWarning(task);
  const chapterTitleRepairMutation = useDirectorChapterTitleRepair();
  const runtimeTaskId = task?.id ?? taskId;
  const snapshotQuery = useQuery({
    queryKey: queryKeys.tasks.directorTaskSnapshot(runtimeTaskId || "none"),
    queryFn: () => getDirectorTaskSnapshot(runtimeTaskId),
    enabled: Boolean(runtimeTaskId),
    retry: false,
    placeholderData: (previousData) => previousData,
    refetchInterval: () => (
      task && (task.status === "queued" || task.status === "running" || task.status === "waiting_approval") ? 4000 : false
    ),
  });
  const snapshot = snapshotQuery.data?.data?.snapshot ?? null;
  const dashboardView = snapshot?.dashboardView ?? null;
  const displayState = snapshot?.displayState ?? null;
  const runtimeProjection = snapshot?.projection ?? null;
  const taskHasTerminalFailure = task?.status === "failed" || task?.status === "cancelled";
  const dashboardViewForDisplay = taskHasTerminalFailure ? null : dashboardView;
  const displayStateForDisplay = taskHasTerminalFailure ? null : displayState;
  const staleActionProjection = Boolean(
    dashboardViewForDisplay?.mode === "running"
    && (
      runtimeProjection?.requiresUserAction
      || runtimeProjection?.status === "blocked"
      || runtimeProjection?.status === "waiting_approval"
    ),
  );
  const runtimeProjectionForDisplay = dashboardViewForDisplay?.mode === "recovering" || staleActionProjection ? null : runtimeProjection;
  const chapterFacts = snapshot?.factSummary?.chapterExecutionFacts
    ?? runtimeProjectionForDisplay?.factSummary?.chapterExecutionFacts
    ?? null;
  const chapterProductionStarted = resolveDirectorExecutionStepIndex(task) >= 5;
  const chapterProgress = chapterFacts && chapterFacts.totalChapters > 0 && (
    chapterProductionStarted || chapterFacts.completedChapters > 0
  )
    ? {
      completed: chapterFacts.completedChapters,
      total: chapterFacts.expectedChapterCount ?? chapterFacts.totalChapters,
    }
    : null;
  const onboardingNovelId = task?.resumeTarget?.novelId?.trim() || runtimeTaskId;
  const historyEvents = snapshot?.recentEvents ?? [];
  const displayProgress = dashboardViewForDisplay?.progressPercent ?? displayStateForDisplay?.progressPercent ?? task?.progress ?? null;
  const fallbackChapterTitleWarning = !taskChapterTitleWarning && isChapterTitleDiversitySummary(fallbackError)
    ? {
      summary: fallbackError?.trim() ?? "",
      route: null,
      label: uiI18n.t("presentation.repairChapterTitles", {ns: "novelAutoDirectorProgressPanel"}),
    }
    : null;
  const rawChapterTitleWarning = taskChapterTitleWarning ?? fallbackChapterTitleWarning;
  const chapterTitleWarning = dashboardViewForDisplay?.mode === "running" || dashboardViewForDisplay?.mode === "queued"
    ? null
    : rawChapterTitleWarning;
  const visualMode: DirectorExecutionViewMode = mode === "execution_failed" && !chapterTitleWarning
    ? "execution_failed"
    : "execution_progress";
  const currentAction = presentDirectorField(dashboardViewForDisplay,"currentAction")
    || presentDirectorField(displayStateForDisplay,"currentAction")
    || runtimeProjectionForDisplay?.currentLabel?.trim()
    || task?.currentItemLabel?.trim()
    || (visualMode === "execution_failed"
      ? uiI18n.t("presentation.directorExecutionInterrupted", {ns: "novelAutoDirectorProgressPanel"})
      : (chapterTitleWarning ? uiI18n.t("presentation.chapterListGeneratedTitleStructureNeedsRepair", {ns: "novelAutoDirectorProgressPanel"}) : uiI18n.t("presentation.preparingTheDirectorTask", {ns: "novelAutoDirectorProgressPanel"})));
  const activityTags = extractWorkflowActivityTags(displayStateForDisplay?.currentFactStepLabel || task?.currentItemLabel);
  const workflowTitle = task?.title?.trim() || "";
  const hintedTitle = titleHint?.trim() || "";
  const taskTitle = (
    hintedTitle && (!workflowTitle || AUTO_DIRECTOR_PLACEHOLDER_TITLES.has(workflowTitle))
      ? hintedTitle
      : workflowTitle || hintedTitle || uiI18n.t("presentation.newNovelProject", {ns: "novelAutoDirectorProgressPanel"})
  );
  const milestones = Array.isArray(task?.meta.milestones)
    ? task.meta.milestones as NovelWorkflowMilestone[]
    : [];
  const candidateSetupFlow = isCandidateSetupFlow(task);
  const displaySteps = dashboardViewForDisplay?.steps ?? displayStateForDisplay?.steps ?? [];
  const stepDefinitions = candidateSetupFlow
    ? DIRECTOR_CANDIDATE_SETUP_STEPS
    : displaySteps.map((step) => ({ key: step.key, label: step.label }));
  const steps = candidateSetupFlow
    ? resolveDirectorStepStatuses(task, visualMode, stepDefinitions)
    : displaySteps.map((step) => mapDisplayStepStatus(step.status));
  const failureMessage = task?.lastError?.trim()
    || task?.checkpointSummary?.trim()
    || fallbackError?.trim()
    || uiI18n.t("presentation.directorExecutionFailedWithoutARecordedError", {ns: "novelAutoDirectorProgressPanel"});
  const isHighMemoryConflict = /高内存卷规划生成正在处理同一范围|高内存.*同一范围|已有自动导演任务正在处理同一范围/.test(failureMessage);
  const isBudgetExhaustedFailure = /\[STRUCTURED_OUTPUT:(reasoning_budget_exhausted|output_budget_exhausted)\]/i.test(failureMessage);
  const demoSession = useDemoSession();
  const demoModel = useDemoModel();
  const seedPayload = extractDirectorTaskSeedPayloadFromMeta(task?.meta) as {
    provider?: unknown;
  } | null;
  const seedProvider = typeof seedPayload?.provider === "string" && seedPayload.provider.trim()
    ? (seedPayload.provider as LLMProvider)
    : null;
  const showBudgetRecovery = !demoSession
    && visualMode === "execution_failed"
    && candidateSetupFlow
    && isBudgetExhaustedFailure
    && Boolean(onConfirmAndContinue);
  const showDemoBudgetRecovery = Boolean(demoSession)
    && visualMode === "execution_failed"
    && candidateSetupFlow
    && isBudgetExhaustedFailure
    && (Boolean(onConfirmAndContinue) || Boolean(demoModel));
  const budgetRecovery = useDirectorBudgetRecovery({
    enabled: showBudgetRecovery,
    provider: seedProvider,
    onRetry: onConfirmAndContinue,
  });
  const tokenUsage = task?.tokenUsage ?? null;
  const styleSeed = resolveDirectorStyleSeed(task);
  const containerMode: AITakeoverMode = visualMode === "execution_failed"
    ? "failed"
    : !task
      ? "loading"
      : chapterTitleWarning
        ? "waiting"
        : mapDashboardModeToContainerMode(dashboardViewForDisplay?.mode ?? null);
  const description = candidateSetupFlow
    ? (
      visualMode === "execution_failed"
        ? uiI18n.t("presentation.candidateGenerationStoppedRetryFromTheCurrentProgress", {ns: "novelAutoDirectorProgressPanel"})
        : uiI18n.t("presentation.aiOrganizesTheProjectSetupAndStoryDirectionThen", {ns: "novelAutoDirectorProgressPanel"})
    )
    : (
      presentDirectorField(dashboardViewForDisplay,"description")
      || presentDirectorField(displayStateForDisplay,"description")
      || (visualMode === "execution_failed"
        ? uiI18n.t("presentation.theTaskStoppedAtItsLatestStepAndCan", {ns: "novelAutoDirectorProgressPanel"})
        : chapterTitleWarning
          ? uiI18n.t("presentation.theChapterListIsSavedRepairItsTitleStructure", {ns: "novelAutoDirectorProgressPanel"})
          : task?.status === "waiting_approval"
            ? uiI18n.t("presentation.theDirectorIsWaitingAtAReviewCheckpointInspect", {ns: "novelAutoDirectorProgressPanel"})
            : uiI18n.t("presentation.youCanLeaveThisPageWhileTheTaskRuns", {ns: "novelAutoDirectorProgressPanel"}))
    );
  const resolveDashboardAction = (dashboardAction: DirectorDashboardAction) => {
    if (dashboardAction.type === "confirm_and_continue" && onConfirmAndContinue) {
      return {
        id: dashboardAction.type,
        label: isConfirmingAndContinuing ? uiI18n.t("presentation.continuing", {ns: "novelAutoDirectorProgressPanel"}) : presentDirectorLabel(dashboardAction),
        onClick: onConfirmAndContinue,
        variant: "default" as const,
        disabled: isConfirmingAndContinuing,
      };
    }
    if (dashboardAction.type === "background_continue" || dashboardAction.type === "open_task_center") return null;
    if ((dashboardAction.type === "resume_from_checkpoint" || dashboardAction.type === "retry") && onConfirmAndContinue) {
      return {
        id: dashboardAction.type,
        label: isConfirmingAndContinuing ? uiI18n.t("presentation.resuming", {ns: "novelAutoDirectorProgressPanel"}) : (isHighMemoryConflict ? uiI18n.t("presentation.retryFromCheckpoint", {ns: "novelAutoDirectorProgressPanel"}) : presentDirectorLabel(dashboardAction)),
        onClick: onConfirmAndContinue,
        variant: "default" as const,
        disabled: isConfirmingAndContinuing,
      };
    }
    return null;
  };
  const dashboardActions = dashboardViewForDisplay
    ? [
      dashboardViewForDisplay.primaryAction,
      ...dashboardViewForDisplay.secondaryActions,
    ].filter((item): item is DirectorDashboardAction => Boolean(item))
      .map(resolveDashboardAction)
      .filter((item): item is NonNullable<ReturnType<typeof resolveDashboardAction>> => Boolean(item))
    : [];
  const quickRetryAction = quickRetryLabel
    && onConfirmAndContinue
    && (visualMode === "execution_failed" || task?.pendingManualRecovery)
    ? {
        label: isConfirmingAndContinuing ? uiI18n.t("presentation.retrying", {ns: "novelAutoDirectorProgressPanel"}) : quickRetryLabel,
        onClick: onConfirmAndContinue,
        variant: "default" as const,
        disabled: isConfirmingAndContinuing,
      }
    : null;
  const actions = dashboardActions.length > 0 || !quickRetryAction
    ? dashboardActions
    : [quickRetryAction];

  return (
    <div className="space-y-4">
      <AITakeoverContainer
        mode={containerMode}
        title={visualMode === "execution_failed"
          ? (candidateSetupFlow ? uiI18n.t("candidateGenerationFailed", {ns: "novelAutoDirectorProgressPanel"}) : uiI18n.t("directorExecutionFailed", {ns: "novelAutoDirectorProgressPanel"}))
          : dashboardViewForDisplay?.mode === "recovering"
            ? uiI18n.t("tasktitleIsWaitingToResume", {ns: "novelAutoDirectorProgressPanel", taskTitle: uiTextValue((taskTitle), "template")})
            : candidateSetupFlow
              ? uiI18n.t("generatingDirectorCandidates", {ns: "novelAutoDirectorProgressPanel"})
              : uiI18n.t("aiDirectorIsWorkingOnTasktitle", {ns: "novelAutoDirectorProgressPanel", taskTitle: uiTextValue((taskTitle), "template")})}
        description={description}
        progress={displayProgress}
        currentAction={currentAction}
        checkpointLabel={presentDirectorField(displayStateForDisplay,"checkpointLabel") || formatCheckpoint(task?.checkpointType, task)}
        taskId={task?.id || taskId}
        actions={actions}
      >
        <NovelDirectorPreparationJourney
          steps={candidateSetupFlow
            ? stepDefinitions.map(step => ({key:step.key,label:uiI18n.t("presentation.candidate."+step.key,{ns:"novelAutoDirectorProgressPanel",defaultValue:step.label})}))
            : displaySteps.map((step) => ({ key: step.key, label: presentDirectorLabel(step) }))}
          statuses={steps}
          onboardingStorageKey={`director-preparation-${onboardingNovelId}`}
          chapterProgress={chapterProgress}
        />

        {activityTags.length > 0 ? (
          <div className="mt-4">
            <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("backgroundAnalysis", {ns: "novelAutoDirectorProgressPanel"})}</div>
            <div className="mt-2 flex flex-wrap gap-2">
              {activityTags.map((tag) => (
                <Badge key={tag} variant="secondary">{tag}</Badge>
              ))}
            </div>
          </div>
        ) : null}

        <details className="group mt-4 overflow-hidden rounded-2xl border border-border/70 bg-muted/[0.12]">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-4 py-3.5">
            <div>
              <div className="text-sm font-medium text-foreground">{uiI18n.t("runDetails", {ns: "novelAutoDirectorProgressPanel"})}</div>
              <div className="mt-0.5 text-xs text-muted-foreground">{uiI18n.t("viewLiveMetricsEventHistoryWritingStyleAndAi", {ns: "novelAutoDirectorProgressPanel"})}</div>
            </div>
            <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition group-open:rotate-180" />
          </summary>
          <div className="border-t border-border/60 px-4 pb-4">
            <DirectorRuntimeProjectionCard
              projection={runtimeProjectionForDisplay}
              compact
              className="mt-4"
            />

        <div className="mt-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="text-sm font-medium text-foreground">{uiI18n.t("allProgress", {ns: "novelAutoDirectorProgressPanel"})}</div>
              <div className="mt-1 text-xs text-muted-foreground">
                {historyEvents.length > 0 ? uiI18n.t("showingLengthNumberRecentProgressUpdates", {ns: "novelAutoDirectorProgressPanel", length: uiTextValue((historyEvents.length), "template")}) : uiI18n.t("loadingProgressUpdates", {ns: "novelAutoDirectorProgressPanel"})}
              </div>
            </div>
          </div>

          {snapshotQuery.isLoading ? (
            <div className="mt-3 text-sm text-muted-foreground">
              {uiI18n.t("loadingProgressUpdates_af9951", {ns: "novelAutoDirectorProgressPanel"})}
            </div>
          ) : historyEvents.length > 0 ? (
            <div className="mt-3 max-h-80 space-y-3 overflow-y-auto border-l border-border/60 pl-3 pr-1">
              {historyEvents.map((event) => (
                <div key={event.eventId} className="text-sm">
                  <div className="font-medium text-foreground">{event.summary}</div>
                  <div className="mt-2 flex flex-wrap gap-2 text-xs text-muted-foreground">
                    <span><UiText namespace="novelAutoDirectorProgressPanel" messageKey="presentation.eventTime" values={{date:formatDate(event.occurredAt)}} /></span>
                    {event.nodeKey ? <span><UiText namespace="novelAutoDirectorProgressPanel" messageKey="presentation.eventStep" values={{step:event.nodeKey}} /></span> : null}
                    {event.artifactType ? <span><UiText namespace="novelAutoDirectorProgressPanel" messageKey="presentation.eventArtifact" values={{artifact:event.artifactType}} /></span> : null}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="mt-3 text-sm text-muted-foreground">
              {uiI18n.t("progressUpdatesWillAppearHereAsTheTaskRuns", {ns: "novelAutoDirectorProgressPanel"})}
            </div>
          )}
        </div>

        {styleSeed ? (
          <div className="mt-5">
            <div className="text-sm font-medium text-foreground">{uiI18n.t("activeWritingStyle", {ns: "novelAutoDirectorProgressPanel"})}</div>
            <div className="mt-2 text-sm text-foreground">{styleSeed.title}</div>
            {styleSeed.summaryLines.length > 0 ? (
              <div className="mt-3 space-y-2">
                <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("writingStyleSummaryForThisStage", {ns: "novelAutoDirectorProgressPanel"})}</div>
                {styleSeed.summaryLines.map((line) => (
                  <div key={line} className="text-xs leading-6 text-muted-foreground">
                    {line}
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        {tokenUsage ? (
          <div className="mt-4 grid gap-3 md:grid-cols-4">
            <div className="rounded-lg bg-muted/15 p-3">
              <div className="text-xs text-muted-foreground">{uiI18n.t("cumulativeCalls", {ns: "novelAutoDirectorProgressPanel"})}</div>
              <div className="mt-1 text-sm font-medium text-foreground">{formatTokenCount(tokenUsage.llmCallCount)}</div>
            </div>
            <div className="rounded-lg bg-muted/15 p-3">
              <div className="text-xs text-muted-foreground">{uiI18n.t("inputTokens", {ns: "novelAutoDirectorProgressPanel"})}</div>
              <div className="mt-1 text-sm font-medium text-foreground">{formatTokenCount(tokenUsage.promptTokens)}</div>
            </div>
            <div className="rounded-lg bg-muted/15 p-3">
              <div className="text-xs text-muted-foreground">{uiI18n.t("outputTokens", {ns: "novelAutoDirectorProgressPanel"})}</div>
              <div className="mt-1 text-sm font-medium text-foreground">{formatTokenCount(tokenUsage.completionTokens)}</div>
            </div>
            <div className="rounded-lg bg-muted/15 p-3">
              <div className="text-xs text-muted-foreground">{uiI18n.t("totalTokens", {ns: "novelAutoDirectorProgressPanel"})}</div>
              <div className="mt-1 text-sm font-medium text-foreground">{formatTokenCount(tokenUsage.totalTokens)}</div>
              <div className="mt-1 text-[11px] text-muted-foreground"><UiText namespace="novelAutoDirectorProgressPanel" messageKey="lastRecordedValue1" values={{value1: (formatDate(tokenUsage.lastRecordedAt))}} /></div>
            </div>
          </div>
        ) : null}
          </div>
        </details>

        {chapterTitleWarning ? (
          <div className="mt-4 rounded-xl border border-amber-300/60 bg-amber-50/80 p-4 text-sm text-amber-950">
            <div className="font-medium">{uiI18n.t("currentNotice", {ns: "novelAutoDirectorProgressPanel"})}</div>
            <div className="mt-1">{chapterTitleWarning.summary}</div>
            <div className="mt-3 flex flex-wrap gap-2">
              {task && chapterTitleWarning ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    chapterTitleRepairMutation.startRepair(task);
                  }}
                  disabled={chapterTitleRepairMutation.isPending}
                >
                  {chapterTitleRepairMutation.isPending && chapterTitleRepairMutation.pendingTaskId === task.id
                    ? uiI18n.t("aiIsRepairing", {ns: "novelAutoDirectorProgressPanel"})
                    : chapterTitleWarning.label}
                </Button>
              ) : null}
            </div>
          </div>
        ) : visualMode === "execution_failed" ? (
          <div className="mt-4 rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
            <div className="font-medium">{uiI18n.t("failureSummary", {ns: "novelAutoDirectorProgressPanel"})}</div>
            <div className="mt-1">{failureMessage}</div>
            {isHighMemoryConflict ? (
              <div className="mt-3 rounded-lg border border-destructive/20 bg-background/60 p-3 text-xs leading-5 text-destructive/90">{uiI18n.t("thisResourceConflictIsRecoverableSavedSettingsAndChapter", {ns: "novelAutoDirectorProgressPanel"})}</div>
            ) : null}
            {task?.recoveryHint ? (
              <div className="mt-2 text-xs text-destructive/80"><UiText namespace="novelAutoDirectorProgressPanel" messageKey="recoverySuggestionLabel" values={{recoveryHint: (task.recoveryHint)}} /></div>
            ) : null}
            {showBudgetRecovery ? (
              <div className="mt-3 flex flex-wrap gap-2">
                {seedProvider ? (
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => budgetRecovery.recover("disable_thinking")}
                    disabled={budgetRecovery.isPending}
                  >
                    {budgetRecovery.isPending && budgetRecovery.pendingAction === "disable_thinking"
                      ? uiI18n.t("disablingAndRetrying", {ns: "novelAutoDirectorProgressPanel"})
                      : uiI18n.t("disableDeepThinkingAndRetry", {ns: "novelAutoDirectorProgressPanel"})}
                  </Button>
                ) : null}
                {budgetRecovery.canRaiseBudget ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => budgetRecovery.recover("raise_budget")}
                    disabled={budgetRecovery.isPending}
                  >
                    {budgetRecovery.isPending && budgetRecovery.pendingAction === "raise_budget"
                      ? uiI18n.t("increasingTheLimitAndRetrying", {ns: "novelAutoDirectorProgressPanel"})
                      : uiI18n.t("increaseTheOutputLimitAndRetry", {ns: "novelAutoDirectorProgressPanel"})}
                  </Button>
                ) : null}
              </div>
            ) : null}
            {showDemoBudgetRecovery ? (
              <div className="mt-3 flex flex-wrap gap-2">
                {onConfirmAndContinue ? (
                  <Button
                    type="button"
                    size="sm"
                    onClick={onConfirmAndContinue}
                    disabled={isConfirmingAndContinuing}
                  >
                    {isConfirmingAndContinuing
                      ? uiI18n.t("resuming", {ns: "novelAutoDirectorProgressPanel"})
                      : uiI18n.t("retryFromCheckpoint", {ns: "novelAutoDirectorProgressPanel"})}
                  </Button>
                ) : null}
                {demoModel ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={demoModel.openSettings}
                  >
                    {uiI18n.t("connectOrTrialModel", {ns: "demo"})}
                  </Button>
                ) : null}
              </div>
            ) : null}
            {isHighMemoryConflict && onConfirmAndContinue ? (
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  onClick={onConfirmAndContinue}
                  disabled={isConfirmingAndContinuing}
                >
                  {isConfirmingAndContinuing ? uiI18n.t("resuming", {ns: "novelAutoDirectorProgressPanel"}) : uiI18n.t("retryFromCheckpoint", {ns: "novelAutoDirectorProgressPanel"})}
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}
      </AITakeoverContainer>

      <details className="group rounded-2xl border border-border/70 bg-background">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3.5">
          <div>
            <div className="text-sm font-medium text-foreground">{uiI18n.t("milestoneHistory", {ns: "novelAutoDirectorProgressPanel"})}</div>
            <div className="mt-0.5 text-xs text-muted-foreground">{uiI18n.t("viewResumableCheckpointsAndCompletionRecords", {ns: "novelAutoDirectorProgressPanel"})}</div>
          </div>
          <ChevronDown className="h-4 w-4 text-muted-foreground transition group-open:rotate-180" />
        </summary>
        <div className="border-t border-border/60 px-4 pb-4 pt-1">
        {milestones.length > 0 ? (
          <div className="mt-3 space-y-3 border-l border-border/60 pl-3">
            {milestones
              .slice()
              .reverse()
              .map((item) => (
                <div key={`${item.checkpointType}:${item.createdAt}`} className="text-sm">
                  <div className="font-medium text-foreground">{formatCheckpoint(item.checkpointType, task)}</div>
                  <div className="mt-1 text-sm text-muted-foreground">{item.summary}</div>
                  <div className="mt-1 text-xs text-muted-foreground"><UiText namespace="novelAutoDirectorProgressPanel" messageKey="recordedAtValue1" values={{value1: (formatDate(item.createdAt))}} /></div>
                </div>
              ))}
          </div>
        ) : (
          <div className="mt-3 text-sm text-muted-foreground">{uiI18n.t("taskCreatedWaitingForTheFirstMilestone", {ns: "novelAutoDirectorProgressPanel"})}</div>
        )}
        </div>
      </details>
    </div>
  );
}
