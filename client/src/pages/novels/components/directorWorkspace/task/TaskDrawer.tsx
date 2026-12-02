import {getLocale} from "@/i18n";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import {presentDirectorField,presentDirectorLabel} from "@/lib/directorPresentation";

﻿import type {
  NovelWorkflowMilestone,
  NovelWorkflowMilestoneType,
} from "@ai-novel/shared/types/novelWorkflow";
import type { DirectorBookAutomationAction } from "@ai-novel/shared/types/directorRuntime";
import type { TaskStatus } from "@ai-novel/shared/types/task";
import type { CharacterResourceProposalSummary } from "@ai-novel/shared/types/characterResource";
import type { AutoDirectorAction } from "@ai-novel/shared/types/autoDirectorFollowUp";
import AICockpit from "@/components/autoDirector/AICockpit";
import LLMSelector from "@/components/common/LLMSelector";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Link } from "react-router-dom";
import TaskCenterManualEditImpactCard from "@/pages/tasks/components/TaskCenterManualEditImpactCard";
import TaskCenterRuntimePolicyCard from "@/pages/tasks/components/TaskCenterRuntimePolicyCard";
import type { NovelTaskDrawerState } from "../../../novelEditor/view/types";

type DrawerTask = NonNullable<NovelTaskDrawerState["task"]>;

function formatStatus(status: TaskStatus): string {
  if (status === "queued") {
    return uiI18n.t("presentation.queued", {ns: "novelTaskDrawer"});
  }
  if (status === "running") {
    return uiI18n.t("presentation.running", {ns: "novelTaskDrawer"});
  }
  if (status === "waiting_approval") {
    return uiI18n.t("presentation.awaitingReview", {ns: "novelTaskDrawer"});
  }
  if (status === "succeeded") {
    return uiI18n.t("presentation.completed", {ns: "novelTaskDrawer"});
  }
  if (status === "failed") {
    return uiI18n.t("presentation.failed", {ns: "novelTaskDrawer"});
  }
  return uiI18n.t("presentation.cancelled", {ns: "novelTaskDrawer"});
}

function formatTaskStatus(task: DrawerTask): string {
  if (task.pendingManualRecovery) {
    return uiI18n.t("presentation.awaitingRecovery", {ns: "novelTaskDrawer"});
  }
  return formatStatus(task.status);
}

function toStatusVariant(status: TaskStatus): "default" | "outline" | "secondary" | "destructive" {
  if (status === "running") {
    return "default";
  }
  if (status === "failed") {
    return "destructive";
  }
  if (status === "queued" || status === "waiting_approval") {
    return "secondary";
  }
  return "outline";
}

function toTaskStatusVariant(task: DrawerTask): "default" | "outline" | "secondary" | "destructive" {
  if (task.pendingManualRecovery) {
    return "secondary";
  }
  return toStatusVariant(task.status);
}

function formatCheckpoint(checkpoint: NovelWorkflowMilestoneType | null | undefined, scopeLabel?: string | null): string {
  const resolvedScopeLabel = scopeLabel?.trim() || uiI18n.t("presentation.firstChapters", {ns: "novelTaskDrawer"});
  if (checkpoint === "rewrite_snapshot_created") {
    return uiI18n.t("presentation.backupCreatedBeforeRewriting", {ns: "novelTaskDrawer"});
  }
  if (checkpoint === "candidate_selection_required") {
    return uiI18n.t("presentation.waitingForStoryDirectionConfirmation", {ns: "novelTaskDrawer"});
  }
  if (checkpoint === "book_contract_ready") {
    return uiI18n.t("presentation.bookContractReady", {ns: "novelTaskDrawer"});
  }
  if (checkpoint === "character_setup_required") {
    return uiI18n.t("presentation.characterPreparationAwaitingReview", {ns: "novelTaskDrawer"});
  }
  if (checkpoint === "volume_strategy_ready") {
    return uiI18n.t("presentation.volumeStrategyAndStructureAwaitingReview", {ns: "novelTaskDrawer"});
  }
  if (checkpoint === "production_experience_required") {
    return uiI18n.t("presentation.readyToWriteChooseAWritingInterface", {ns: "novelTaskDrawer"});
  }
  if (checkpoint === "chapter_batch_ready") {
    return uiI18n.t("presentation.pausedScope", {ns:"novelTaskDrawer",scope:resolvedScopeLabel});
  }
  if (checkpoint === "step_review_required") {
    return uiI18n.t("presentation.currentStepAwaitingReview", {ns: "novelTaskDrawer"});
  }
  if (checkpoint === "workflow_completed") {
    return uiI18n.t("presentation.mainWorkflowComplete", {ns: "novelTaskDrawer"});
  }
  return uiI18n.t("presentation.none", {ns: "novelTaskDrawer"});
}

function formatDate(value: string | null | undefined): string {
  if (!value) {
    return uiI18n.t("presentation.none", {ns: "novelTaskDrawer"});
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return uiI18n.t("presentation.none", {ns: "novelTaskDrawer"});
  }
  return date.toLocaleString(getLocale());
}

function formatTokenCount(value: number | null | undefined): string {
  return new Intl.NumberFormat(getLocale()).format(Math.max(0, Math.round(value ?? 0)));
}

function formatStepStatus(status: "idle" | "running" | "succeeded" | "failed" | "cancelled"): string {
  if (status === "running") {
    return uiI18n.t("presentation.inProgress", {ns: "novelTaskDrawer"});
  }
  if (status === "succeeded") {
    return uiI18n.t("presentation.completed", {ns: "novelTaskDrawer"});
  }
  if (status === "failed") {
    return uiI18n.t("presentation.failed", {ns: "novelTaskDrawer"});
  }
  if (status === "cancelled") {
    return uiI18n.t("presentation.cancelled", {ns: "novelTaskDrawer"});
  }
  return uiI18n.t("presentation.pending", {ns: "novelTaskDrawer"});
}

function formatRiskLevel(riskLevel: CharacterResourceProposalSummary["riskLevel"]): string {
  if (riskLevel === "high") {
    return uiI18n.t("presentation.highRisk", {ns: "novelTaskDrawer"});
  }
  if (riskLevel === "medium") {
    return uiI18n.t("presentation.needsReview", {ns: "novelTaskDrawer"});
  }
  return uiI18n.t("presentation.lowRisk", {ns: "novelTaskDrawer"});
}

function formatProposalSource(proposal: CharacterResourceProposalSummary): string {
  return proposal.sourceType === "chapter_background_sync" ? uiI18n.t("presentation.foundDuringAutomaticSynchronization", {ns: "novelTaskDrawer"}) : uiI18n.t("presentation.foundDuringManualInspection", {ns: "novelTaskDrawer"});
}

function followUpActionVariant(action: AutoDirectorAction): "default" | "outline" {
  return action.kind === "mutation" && action.riskLevel !== "high" ? "default" : "outline";
}

function formatFollowUpPriority(priority: "P0" | "P1" | "P2"): string {
  if (priority === "P0") {
    return uiI18n.t("presentation.p0Immediate", {ns: "novelTaskDrawer"});
  }
  if (priority === "P1") {
    return uiI18n.t("presentation.p1Soon", {ns: "novelTaskDrawer"});
  }
  return uiI18n.t("presentation.p2Later", {ns: "novelTaskDrawer"});
}

function readProposalPayloadText(
  proposal: CharacterResourceProposalSummary,
  key: string,
): string {
  const value = proposal.payload[key];
  return typeof value === "string" ? value.trim() : "";
}

function ResourceProposalCard(props: {
  proposal: CharacterResourceProposalSummary;
  onOpenSource?: (proposal: CharacterResourceProposalSummary) => void;
  onConfirm?: (proposalId: string) => void;
  onReject?: (proposalId: string) => void;
  confirmingProposalId?: string;
  rejectingProposalId?: string;
}) {
  useUiTranslation("novelTaskDrawer");
  const {
    proposal,
    onOpenSource,
    onConfirm,
    onReject,
    confirmingProposalId = "",
    rejectingProposalId = "",
  } = props;
  const resourceName = readProposalPayloadText(proposal, "resourceName") || uiI18n.t("presentation.keyResource", {ns: "novelTaskDrawer"});
  const holderName = readProposalPayloadText(proposal, "holderCharacterName");
  const narrativeImpact = readProposalPayloadText(proposal, "narrativeImpact");
  const isConfirming = confirmingProposalId === proposal.id;
  const isRejecting = rejectingProposalId === proposal.id;

  return (
    <div className="space-y-3 rounded-xl border bg-background/80 p-3">
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium text-foreground">{resourceName}</div>
          <div className="mt-1 text-xs leading-5 text-muted-foreground">
            {holderName ? uiI18n.t("resourcesRelatedToHoldername", {ns: "novelTaskDrawer", holderName: uiTextValue((holderName), "template")}) : uiI18n.t("resourceOwnershipNeedsConfirmation", {ns: "novelTaskDrawer"})}
          </div>
        </div>
        <Badge variant={proposal.riskLevel === "high" ? "destructive" : "secondary"}>
          {formatRiskLevel(proposal.riskLevel)}
        </Badge>
      </div>
      <div className="text-sm leading-6 text-muted-foreground">{proposal.summary}</div>
      {narrativeImpact ? (
        <div className="rounded-lg border border-border/70 bg-muted/20 px-3 py-2 text-xs leading-5 text-muted-foreground"><UiText namespace="novelTaskDrawer" messageKey="effectAfterConfirmationNarrativeimpact" values={{narrativeImpact: (narrativeImpact)}} /></div>
      ) : null}
      {proposal.evidence[0] ? (
        <div className="text-xs leading-5 text-muted-foreground"><UiText namespace="novelTaskDrawer" messageKey="evidenceValue1" values={{value1: (proposal.evidence[0])}} /></div>
      ) : null}
      {proposal.validationNotes[0] ? (
        <div className="text-xs leading-5 text-muted-foreground"><UiText namespace="novelTaskDrawer" messageKey="reasonValue1" values={{value1: (proposal.validationNotes[0])}} /></div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline">{formatProposalSource(proposal)}</Badge>
        {proposal.chapterId ? <Badge variant="outline">{uiI18n.t("sourceChapter", {ns: "novelTaskDrawer"})}</Badge> : null}
      </div>
      <div className="flex flex-wrap gap-2">
        {proposal.chapterId ? (
          <Button type="button" size="sm" variant="outline" onClick={() => onOpenSource?.(proposal)}>{uiI18n.t("viewSource", {ns: "novelTaskDrawer"})}</Button>
        ) : null}
        <Button
          type="button"
          size="sm"
          onClick={() => onConfirm?.(proposal.id)}
          disabled={isConfirming || !onConfirm}
        >
          {isConfirming ? uiI18n.t("confirming", {ns: "novelTaskDrawer"}) : uiI18n.t("confirmForFutureWriting", {ns: "novelTaskDrawer"})}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => onReject?.(proposal.id)}
          disabled={isRejecting || !onReject}
        >
          {isRejecting ? uiI18n.t("processing", {ns: "novelTaskDrawer"}) : uiI18n.t("ignoreThisChange", {ns: "novelTaskDrawer"})}
        </Button>
      </div>
    </div>
  );
}

export default function NovelTaskDrawer({
  open,
  onOpenChange,
  task,
  snapshot,
  runtimeSnapshot,
  projection,
  currentUiModel,
  actions,
  onProjectionAction,
  resourceProposals = [],
  onOpenResourceProposalSource,
  onConfirmResourceProposal,
  onRejectResourceProposal,
  confirmingResourceProposalId = "",
  rejectingResourceProposalId = "",
  followUp,
  onFollowUpAction,
  executingFollowUpAction = false,
  runtimeHardBlocked = false,
  runtimeBlockedReason = null,
  overrideModel,
  onOverrideModelChange,
  onRetryWithOverrideModel,
  retryWithOverrideModelPending = false,
  canRetryWithOverrideModel = false,
  onRetryWithTaskModel,
  retryWithTaskModelPending = false,
  capabilities,
  onOpenFullTaskCenter,
}: NovelTaskDrawerState) {
  useUiTranslation("novelTaskDrawer");
  useUiTranslation("directorMetadata");
  const milestones = Array.isArray(task?.meta.milestones)
    ? task.meta.milestones as NovelWorkflowMilestone[]
    : [];
  const displayState = snapshot?.displayState ?? null;
  const dashboardView = snapshot?.dashboardView ?? null;
  const projectedProgressPercent = dashboardView?.progressPercent
    ?? displayState?.progressPercent
    ?? projection?.runtimeProjection?.progressBreakdown?.totalPercent;
  const workflowProgressFraction = typeof task?.progress === "number" && Number.isFinite(task.progress)
    ? task.progress
    : null;
  const progressPercent = Math.max(0, Math.min(100, Math.round(
    workflowProgressFraction !== null
      ? workflowProgressFraction * 100
      : typeof projectedProgressPercent === "number"
        ? projectedProgressPercent
        : 0,
  )));
  const tokenUsage = task?.tokenUsage ?? null;
  const primaryAction = projection?.primaryAction ?? null;
  const primaryActionLabel = (
    (primaryAction?.type === "continue" || primaryAction?.type === "auto_execute_range")
    && projection?.displayState === "needs_confirmation"
    && projection.latestTask?.checkpointType !== "replan_required"
  )
    ? uiI18n.t("presentation.confirmAndContinue", {ns: "novelTaskDrawer"})
    : primaryAction?.label;
  const runProjectedAction = (action: DirectorBookAutomationAction) => {
    actions.find((item) => item.id === action.type)?.onClick();
  };
  const handleProjectionAction = (action: DirectorBookAutomationAction) => {
    if (onProjectionAction) {
      onProjectionAction(action);
      return;
    }
    runProjectedAction(action);
  };
  const canShowRuntimePolicy = capabilities?.canAdjustRuntimePolicy !== false && Boolean(task?.id && runtimeSnapshot);
  const canShowManualImpact = capabilities?.canInspectManualEditImpact !== false && Boolean(task);
  const canShowRetryWithOverrideModel = capabilities?.canRetryWithOverrideModel === true;
  const canShowFollowUp = capabilities?.availableFollowUps !== false && Boolean(followUp);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="left-auto right-0 top-0 flex h-dvh max-h-dvh w-full max-w-[520px] translate-x-0 translate-y-0 flex-col gap-0 rounded-none border-y-0 border-r-0 border-l bg-background p-0 sm:max-w-[520px]">
        <DialogHeader className="border-b border-border/70 px-5 py-4">
          <DialogTitle>{uiI18n.t("executionDetails", {ns: "novelTaskDrawer"})}</DialogTitle>
          <DialogDescription>{uiI18n.t("viewThisNovelSAiProgressAvailableActionsAnd", {ns: "novelTaskDrawer"})}</DialogDescription>
        </DialogHeader>

        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
          {task || projection ? (
            <AICockpit
              projection={projection}
              mode="focusedNovel"
              fallbackSummary={presentDirectorField(dashboardView,"currentAction") || presentDirectorField(displayState,"currentAction") || task?.blockingReason || task?.currentItemLabel || uiI18n.t("presentation.noAiWorkflowActionsNeedAttention", {ns: "novelTaskDrawer"})}
              fallbackStatusLabel={presentDirectorField(dashboardView,"statusLabel") ?? (task ? formatTaskStatus(task) : uiI18n.t("presentation.notEnabled", {ns: "novelTaskDrawer"}))}
              showDetailsAction={false}
              onAction={(_projection, action) => handleProjectionAction(action)}
            />
          ) : null}

          {resourceProposals.length > 0 ? (
            <section className="space-y-3 rounded-2xl border border-amber-300/60 bg-amber-50/40 p-4 dark:border-amber-700/50 dark:bg-amber-950/15">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-medium text-foreground">{uiI18n.t("resourceChangesAwaitingConfirmation", {ns: "novelTaskDrawer"})}</div>
                  <div className="mt-1 text-xs leading-5 text-muted-foreground">{uiI18n.t("theseDecisionsAffectWhichResourcesAreAvailableInLater", {ns: "novelTaskDrawer"})}</div>
                </div>
                <Badge variant="secondary"><UiText namespace="novelTaskDrawer" messageKey="lengthNumberItems" values={{length: (resourceProposals.length)}} /></Badge>
              </div>
              <div className="space-y-2">
                {resourceProposals.slice(0, 4).map((proposal) => (
                  <ResourceProposalCard
                    key={proposal.id}
                    proposal={proposal}
                    onOpenSource={onOpenResourceProposalSource}
                    onConfirm={onConfirmResourceProposal}
                    onReject={onRejectResourceProposal}
                    confirmingProposalId={confirmingResourceProposalId}
                    rejectingProposalId={rejectingResourceProposalId}
                  />
                ))}
              </div>
              {resourceProposals.length > 4 ? (
                <div className="text-xs text-muted-foreground"><UiText namespace="novelTaskDrawer" messageKey="value1NumberMoreResourceChangesCanBeReviewedIn" values={{value1: (resourceProposals.length - 4)}} /></div>
              ) : null}
            </section>
          ) : null}

          {task ? (
            <>
              <section className="space-y-3 rounded-2xl border border-border/70 bg-muted/15 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="text-base font-semibold text-foreground">{task.title}</div>
                  <Badge variant={toTaskStatusVariant(task)}>{formatTaskStatus(task)}</Badge>
                  <Badge variant="outline"><UiText namespace="novelTaskDrawer" messageKey="progressProgresspercentNumber" values={{progressPercent: (progressPercent)}} /></Badge>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-xl border bg-background/80 p-3">
                    <div className="text-xs text-muted-foreground">{uiI18n.t("currentStage", {ns: "novelTaskDrawer"})}</div>
                    <div className="mt-1 text-sm font-medium text-foreground">{presentDirectorField(dashboardView,"stageLabel") ?? presentDirectorField(displayState,"stageLabel") ?? task.currentStage ?? uiI18n.t("none", {ns: "novelTaskDrawer"})}</div>
                  </div>
                  <div className="rounded-xl border bg-background/80 p-3">
                    <div className="text-xs text-muted-foreground">{uiI18n.t("currentAction", {ns: "novelTaskDrawer"})}</div>
                    <div className="mt-1 text-sm font-medium text-foreground">{presentDirectorField(dashboardView,"currentAction") ?? presentDirectorField(displayState,"currentAction") ?? task.currentItemLabel ?? uiI18n.t("none", {ns: "novelTaskDrawer"})}</div>
                  </div>
                  <div className="rounded-xl border bg-background/80 p-3">
                    <div className="text-xs text-muted-foreground">{uiI18n.t("latestCheckpoint", {ns: "novelTaskDrawer"})}</div>
                    <div className="mt-1 text-sm font-medium text-foreground">{presentDirectorField(displayState,"checkpointLabel") ?? formatCheckpoint(task.checkpointType, task.executionScopeLabel)}</div>
                  </div>
                  <div className="rounded-xl border bg-background/80 p-3">
                    <div className="text-xs text-muted-foreground">{uiI18n.t("lastHeartbeat", {ns: "novelTaskDrawer"})}</div>
                    <div className="mt-1 text-sm font-medium text-foreground">{formatDate(task.heartbeatAt)}</div>
                  </div>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-muted">
                  <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${progressPercent}%` }} />
                </div>
                {task.checkpointSummary ? (
                  <div className="rounded-xl border bg-background/80 p-3 text-sm text-muted-foreground">
                    {task.checkpointSummary}
                  </div>
                ) : null}
                {task.lastError ? (
                  <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
                    <div className="font-medium">{uiI18n.t("latestError", {ns: "novelTaskDrawer"})}</div>
                    <div className="mt-1">{task.lastError}</div>
                    {task.recoveryHint ? (
                      <div className="mt-2 text-xs text-destructive/80"><UiText namespace="novelTaskDrawer" messageKey="recoverySuggestionLabel" values={{recoveryHint: (task.recoveryHint)}} /></div>
                    ) : null}
                  </div>
                ) : null}
              </section>

              {canShowFollowUp && followUp ? (
                <section className="space-y-3 rounded-2xl border border-primary/20 bg-primary/5 p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="text-sm font-medium text-foreground">{uiI18n.t("actionsNeedingAttention", {ns: "novelTaskDrawer"})}</div>
                    <Badge variant="outline">{followUp.reasonLabel}</Badge>
                    <Badge variant={followUp.priority === "P0" ? "destructive" : "secondary"}>
                      {formatFollowUpPriority(followUp.priority)}
                    </Badge>
                  </div>
                  <div className="text-sm leading-6 text-muted-foreground">{followUp.followUpSummary}</div>
                  {followUp.blockingReason ? (
                    <div className="text-sm text-muted-foreground"><UiText namespace="novelTaskDrawer" messageKey="whyThisActionIsBlockedBlockingreason" values={{blockingReason: (followUp.blockingReason)}} /></div>
                  ) : null}
                  {followUp.currentModel ? (
                    <div className="text-sm text-muted-foreground"><UiText namespace="novelTaskDrawer" messageKey="taskModelCurrentmodel" values={{currentModel: (followUp.currentModel)}} /></div>
                  ) : null}
                  {runtimeHardBlocked && runtimeBlockedReason ? (
                    <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
                      {runtimeBlockedReason}
                    </div>
                  ) : null}
                  <div className="flex flex-wrap gap-2">
                    {followUp.availableActions.map((action) => (
                      <Button
                        key={action.code}
                        type="button"
                        size="sm"
                        variant={followUpActionVariant(action)}
                        onClick={() => onFollowUpAction?.(action)}
                        disabled={executingFollowUpAction || (runtimeHardBlocked && action.kind !== "navigation")}
                      >
                        {action.label}
                      </Button>
                    ))}
                  </div>
                </section>
              ) : null}

              {canShowRuntimePolicy && task ? (
                <section className="space-y-3">
                  <div className="text-sm font-medium text-foreground">{uiI18n.t("progressionMethod", {ns: "novelTaskDrawer"})}</div>
                  <TaskCenterRuntimePolicyCard taskId={task.id} snapshot={runtimeSnapshot} />
                </section>
              ) : null}

              {canShowManualImpact && task ? (
                <section className="space-y-3">
                  <div className="text-sm font-medium text-foreground">{uiI18n.t("risksAndChangeImpact", {ns: "novelTaskDrawer"})}</div>
                  <TaskCenterManualEditImpactCard task={task} />
                </section>
              ) : null}

              {canShowRetryWithOverrideModel && overrideModel && onOverrideModelChange ? (
                <section className="space-y-3 rounded-2xl border border-border/70 bg-muted/15 p-4">
                  <div className="text-sm font-medium text-foreground">{uiI18n.t("retryWithAnotherModel", {ns: "novelTaskDrawer"})}</div>
                  <LLMSelector
                    value={overrideModel}
                    onChange={onOverrideModelChange}
                    compact
                    showParameters
                    showBadge={false}
                    showHelperText={false}
                  />
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      onClick={onRetryWithOverrideModel}
                      disabled={retryWithOverrideModelPending || !canRetryWithOverrideModel}
                    >
                      {retryWithOverrideModelPending ? uiI18n.t("retrying", {ns: "novelTaskDrawer"}) : uiI18n.t("retryWithSelectedModel", {ns: "novelTaskDrawer"})}
                    </Button>
                    {onRetryWithTaskModel ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={onRetryWithTaskModel}
                        disabled={retryWithTaskModelPending}
                      >
                        {retryWithTaskModelPending ? uiI18n.t("retrying", {ns: "novelTaskDrawer"}) : uiI18n.t("retryWithOriginalModel", {ns: "novelTaskDrawer"})}
                      </Button>
                    ) : null}
                  </div>
                </section>
              ) : null}

              <section className="space-y-3">
                <div className="text-sm font-medium text-foreground">{uiI18n.t("quickActions", {ns: "novelTaskDrawer"})}</div>
                {actions.length > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    {actions.map((action, index) => (
                      <Button
                        key={action.id ?? index}
                        type="button"
                        size="sm"
                        variant={action.variant ?? "default"}
                        disabled={action.disabled}
                        onClick={action.onClick}
                      >
                        {action.label}
                      </Button>
                    ))}
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed px-4 py-5 text-sm text-muted-foreground">{uiI18n.t("noQuickActionsAreAvailable", {ns: "novelTaskDrawer"})}</div>
                )}
              </section>

              <section className="space-y-3">
                <div className="text-sm font-medium text-foreground">{uiI18n.t("modelInformation", {ns: "novelTaskDrawer"})}</div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-xl border bg-background/80 p-3">
                    <div className="text-xs text-muted-foreground">{uiI18n.t("taskModel", {ns: "novelTaskDrawer"})}</div>
                    <div className="mt-1 text-sm font-medium text-foreground">
                      {task.provider ?? uiI18n.t("none", {ns: "novelTaskDrawer"})} / {task.model ?? uiI18n.t("none", {ns: "novelTaskDrawer"})}
                    </div>
                  </div>
                  <div className="rounded-xl border bg-background/80 p-3">
                    <div className="text-xs text-muted-foreground">{uiI18n.t("modelSelectedInThisInterface", {ns: "novelTaskDrawer"})}</div>
                    <div className="mt-1 text-sm font-medium text-foreground">
                      {currentUiModel.provider} / {currentUiModel.model}
                    </div>
                    <div className="mt-1 text-xs text-muted-foreground"><UiText namespace="novelTaskDrawer" messageKey="temperatureTemperatureNumber" values={{temperature: (currentUiModel.temperature)}} /></div>
                  </div>
                </div>
              </section>

              <section className="space-y-3">
                <div className="text-sm font-medium text-foreground">{uiI18n.t("tokenUsage", {ns: "novelTaskDrawer"})}</div>
                {tokenUsage ? (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="rounded-xl border bg-background/80 p-3">
                      <div className="text-xs text-muted-foreground">{uiI18n.t("totalCalls", {ns: "novelTaskDrawer"})}</div>
                      <div className="mt-1 text-sm font-medium text-foreground">{formatTokenCount(tokenUsage.llmCallCount)}</div>
                    </div>
                    <div className="rounded-xl border bg-background/80 p-3">
                      <div className="text-xs text-muted-foreground">{uiI18n.t("totalTokens", {ns: "novelTaskDrawer"})}</div>
                      <div className="mt-1 text-sm font-medium text-foreground">{formatTokenCount(tokenUsage.totalTokens)}</div>
                    </div>
                    <div className="rounded-xl border bg-background/80 p-3">
                      <div className="text-xs text-muted-foreground">{uiI18n.t("inputTokens", {ns: "novelTaskDrawer"})}</div>
                      <div className="mt-1 text-sm font-medium text-foreground">{formatTokenCount(tokenUsage.promptTokens)}</div>
                    </div>
                    <div className="rounded-xl border bg-background/80 p-3">
                      <div className="text-xs text-muted-foreground">{uiI18n.t("outputTokens", {ns: "novelTaskDrawer"})}</div>
                      <div className="mt-1 text-sm font-medium text-foreground">{formatTokenCount(tokenUsage.completionTokens)}</div>
                      <div className="mt-1 text-xs text-muted-foreground"><UiText namespace="novelTaskDrawer" messageKey="lastRecordedValue1" values={{value1: (formatDate(tokenUsage.lastRecordedAt))}} /></div>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed px-4 py-5 text-sm text-muted-foreground">{uiI18n.t("noAiUsageRecordedYetUsageWillAppearAs", {ns: "novelTaskDrawer"})}</div>
                )}
              </section>

              <section className="space-y-3">
                <div className="text-sm font-medium text-foreground">{uiI18n.t("stepStatus", {ns: "novelTaskDrawer"})}</div>
                <div className="space-y-2">
                  {(displayState?.steps ?? task.steps).map((step) => (
                    <div key={step.key} className="flex items-center justify-between rounded-xl border bg-background/80 px-3 py-2">
                      <div className="text-sm text-foreground">{presentDirectorLabel(step)}</div>
                      <Badge variant="outline">{"isCurrent" in step
                        ? (step.status === "attention"
                          ? uiI18n.t("needsAttention", {ns: "novelTaskDrawer"})
                          : step.status === "running"
                            ? uiI18n.t("inProgress", {ns: "novelTaskDrawer"})
                            : step.status === "completed"
                              ? uiI18n.t("scanStatusCompleted", {ns: "novelTaskDrawer"})
                              : uiI18n.t("waitingToProceed", {ns: "novelTaskDrawer"}))
                        : formatStepStatus(step.status)}</Badge>
                    </div>
                  ))}
                </div>
              </section>

              <section className="space-y-3">
                <div className="text-sm font-medium text-foreground">{uiI18n.t("milestoneHistory", {ns: "novelTaskDrawer"})}</div>
                {milestones.length > 0 ? (
                  <div className="space-y-2">
                    {milestones
                      .slice()
                      .reverse()
                      .map((milestone) => (
                        <div key={`${milestone.checkpointType}:${milestone.createdAt}`} className="rounded-xl border bg-background/80 p-3">
                          <div className="font-medium text-foreground">{formatCheckpoint(milestone.checkpointType)}</div>
                          <div className="mt-1 text-sm text-muted-foreground">{milestone.summary}</div>
                          <div className="mt-2 text-xs text-muted-foreground"><UiText namespace="novelTaskDrawer" messageKey="recordedAtValue1" values={{value1: (formatDate(milestone.createdAt))}} /></div>
                        </div>
                      ))}
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed px-4 py-5 text-sm text-muted-foreground">{uiI18n.t("noMilestonesAreAvailableYet", {ns: "novelTaskDrawer"})}</div>
                )}
              </section>
            </>
          ) : (
            <section className="rounded-2xl border border-dashed px-5 py-8 text-sm text-muted-foreground">{uiI18n.t("noDirectorTaskIsAvailableForThisNovelContinue", {ns: "novelTaskDrawer"})}</section>
          )}
        </div>

        <div className="space-y-2 border-t border-border/70 px-5 py-4">
          {primaryAction ? (
            <Button type="button" className="w-full" onClick={() => handleProjectionAction(primaryAction)}>
              {primaryActionLabel || uiI18n.t("continue", {ns: "novelTaskDrawer"})}
            </Button>
          ) : null}
          {task?.sourceRoute ? (
            <Button asChild type="button" variant="outline" className="w-full">
              <Link to={task.sourceRoute}>{uiI18n.t("openSourcePage", {ns: "novelTaskDrawer"})}</Link>
            </Button>
          ) : null}
          <Button type="button" variant={primaryAction ? "ghost" : "outline"} className="w-full" onClick={onOpenFullTaskCenter}>{uiI18n.t("openRunRecords", {ns: "novelTaskDrawer"})}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
