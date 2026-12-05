import {presentDirectorField} from "@/lib/directorPresentation";
import {presentTaskField} from "@/lib/taskPresentation";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { useMemo } from "react";
import type { DirectorStepCalibrationAction } from "@ai-novel/shared/types/novelDirector";
import { extractDirectorTaskSeedPayloadFromMeta } from "@ai-novel/shared/types/novelDirector";
import { toast } from "@/components/ui/toast";
import type { NovelEditTakeoverState, NovelTaskDrawerState } from "../../components/NovelEditView.types";
import { tabFromScope } from "../../novelWorkspaceNavigation";
import { canCancelDirectorTask } from "@/lib/novelWorkflowTaskUi";
import { buildContinueAutoExecutionActionLabel, buildReplanAndContinueActionLabel, buildTakeoverDescription, buildTakeoverTitle, formatTakeoverCheckpoint, resolveAutoExecutionScopeLabel } from "../../novelEditTakeover.shared";
import { canArchiveCompletedAutoDirectorTask, resolveAutomationActionText, resolveTakeoverModeFromAutomation } from "../../novelEditAutomationStatus";
import { mapDashboardModeToTakeoverMode } from "./stateProjection";
import { resolveDirectorConsistencyIssue } from "./stateProjection";
import type { NovelEditorContext } from "../application/useNovelEditorContext";
import type { NovelEditorDirectorCommands } from "./useNovelEditorDirectorCommands";

export function useNovelEditorDirectorPresentation(context: NovelEditorContext, commands: NovelEditorDirectorCommands) {
  const { i18n: uiLocaleState } = useUiTranslation("novelEditor");
  const uiLocale = uiLocaleState.resolvedLanguage ?? uiLocaleState.language;
  const {
    displayAutoDirectorTask,
    characters,
    chapters,
    activeDirectorSnapshot,
    bookAutomationProjection,
    novelDetailQuery,
    activeDirectorSession,
    activeChapterTitleWarning,
    hasUnsavedVolumeDraft,
    activeTab,
    setActiveTab,
    setSelectedChapterId,
    isDirectorExitActionExpanded,
    setIsDirectorExitActionExpanded,
    setIsTaskDrawerOpen,
    activeAutoDirectorTask,
  } = context;
  const {
    chapterTitleRepairMutation,
    openCandidateSelection,
    continueAutoDirectorMutation,
    calibrateDirectorStepMutation,
    acceptManualChangesAndContinueMutation,
    continueAutoExecutionMutation,
    openChapterExecution,
    openQualityRepair,
    cancelAutoDirectorMutation,
    archiveCompletedAutoDirectorMutation,
    dismissTakeover,
    consistencyIssue,
    reviewTab,
    openReviewStage,
  } = commands;

  const takeover = useMemo<NovelEditTakeoverState | null>(() => {
    const task = displayAutoDirectorTask;
    if (!task) {
      return null;
    }
    const consistencyIssue = resolveDirectorConsistencyIssue({
      checkpointType: task.checkpointType,
      characterCount: characters.length,
      chapterCount: chapters.length,
    });
    const dashboardView = activeDirectorSnapshot?.dashboardView ?? null;
    const mode = mapDashboardModeToTakeoverMode(dashboardView?.mode)
      ?? resolveTakeoverModeFromAutomation({
      task,
      projection: bookAutomationProjection,
    });
    const automationActionText = resolveAutomationActionText({
      task,
      projection: bookAutomationProjection,
    });
    const novelTitle = novelDetailQuery.data?.data?.title?.trim() || task.title?.trim() || uiI18n.t("presentation.currentProject", {ns: "novelEditor"});
    const reviewScope = activeDirectorSession?.reviewScope ?? null;
    const autoExecutionScopeLabel = resolveAutoExecutionScopeLabel(task);
    const actions: NonNullable<NovelEditTakeoverState["actions"]> = [];
    if (activeChapterTitleWarning) {
      actions.push({
        label: chapterTitleRepairMutation.isPending && chapterTitleRepairMutation.pendingTaskId === task.id
          ? uiI18n.t("presentation.aiRepairInProgress", {ns: "novelEditor"})
          : activeChapterTitleWarning.label,
        onClick: () => {
          if (hasUnsavedVolumeDraft) {
            toast.error(uiI18n.t("presentation.saveYourChapterPlanningChangesBeforeAskingAiTo", {ns: "novelEditor"}));
            return;
          }
          chapterTitleRepairMutation.startRepair(task);
        },
        variant: mode === "failed" ? "default" : "outline",
        disabled: chapterTitleRepairMutation.isPending,
      });
    }
    const reviewTab = tabFromScope(reviewScope);
    if (
      mode === "waiting"
      && task.checkpointType === "candidate_selection_required"
    ) {
      actions.push({
        label: uiI18n.t("presentation.confirmTheBookDirection", {ns: "novelEditor"}),
        onClick: () => openCandidateSelection(task.id),
        variant: "default",
      });
    } else if (
      (mode === "waiting" || mode === "action_required")
      && reviewTab
      && reviewTab !== activeTab
      && task.checkpointType !== "chapter_batch_ready"
    ) {
      actions.push({
        label: uiI18n.t("presentation.openTheCurrentReviewStage", {ns: "novelEditor"}),
        onClick: () => setActiveTab(reviewTab),
        variant: "outline",
      });
    }
    if (task.pendingManualRecovery) {
      actions.push({
        label: continueAutoDirectorMutation.isPending ? uiI18n.t("presentation.continuing", {ns: "novelEditor"}) : uiI18n.t("presentation.continueAutoDirector", {ns: "novelEditor"}),
        onClick: () => continueAutoDirectorMutation.mutate({ directorTaskId: task.id }),
        variant: "default",
        disabled: continueAutoDirectorMutation.isPending,
      });
    } else if (mode === "waiting" && task.checkpointType === "step_review_required") {
      const stepReview = extractDirectorTaskSeedPayloadFromMeta(task.meta)?.stepReview;
      const stepId = stepReview?.stepId?.trim() || task.currentItemKey?.trim() || "";
      const requestCalibrationInstruction = (action: DirectorStepCalibrationAction): string | null | undefined => {
        if (action === "validate") {
          return null;
        }
        const value = window.prompt(uiI18n.t("presentation.tellAiWhatToAdjustInThisStepOptional", {ns: "novelEditor"}), "");
        return value === null ? undefined : value.trim();
      };
      if (stepId) {
        actions.push({
          label: calibrateDirectorStepMutation.isPending ? uiI18n.t("presentation.checking", {ns: "novelEditor"}) : uiI18n.t("presentation.askAiToCheckThisStep", {ns: "novelEditor"}),
          onClick: () => calibrateDirectorStepMutation.mutate({
            directorTaskId: task.id,
            stepId,
            action: "validate",
          }),
          variant: "outline",
          disabled: calibrateDirectorStepMutation.isPending,
        });
        actions.push({
          label: calibrateDirectorStepMutation.isPending ? uiI18n.t("presentation.improving", {ns: "novelEditor"}) : uiI18n.t("presentation.askAiToImproveThisStep", {ns: "novelEditor"}),
          onClick: () => {
            const instruction = requestCalibrationInstruction("improve");
            if (instruction !== undefined) {
              calibrateDirectorStepMutation.mutate({ directorTaskId: task.id, stepId, action: "improve", instruction });
            }
          },
          variant: "outline",
          disabled: calibrateDirectorStepMutation.isPending,
        });
        actions.push({
          label: calibrateDirectorStepMutation.isPending ? uiI18n.t("presentation.generating", {ns: "novelEditor"}) : uiI18n.t("presentation.regenerateThisStep", {ns: "novelEditor"}),
          onClick: () => {
            const instruction = requestCalibrationInstruction("regenerate");
            if (instruction !== undefined) {
              calibrateDirectorStepMutation.mutate({ directorTaskId: task.id, stepId, action: "regenerate", instruction });
            }
          },
          variant: "outline",
          disabled: calibrateDirectorStepMutation.isPending,
        });
      }
      actions.push({
        label: acceptManualChangesAndContinueMutation.isPending ? uiI18n.t("presentation.confirming", {ns: "novelEditor"}) : uiI18n.t("presentation.saveAndConfirm", {ns: "novelEditor"}),
        onClick: () => acceptManualChangesAndContinueMutation.mutate(task.id),
        variant: "default",
        disabled: acceptManualChangesAndContinueMutation.isPending,
      });
      actions.push({
        label: acceptManualChangesAndContinueMutation.isPending ? uiI18n.t("presentation.continuing", {ns: "novelEditor"}) : uiI18n.t("presentation.continueAutoDirector", {ns: "novelEditor"}),
        onClick: () => acceptManualChangesAndContinueMutation.mutate(task.id),
        variant: "outline",
        disabled: acceptManualChangesAndContinueMutation.isPending,
      });
    } else if (mode === "waiting" && task.checkpointType === "chapter_batch_ready") {
      actions.push({
        label: buildContinueAutoExecutionActionLabel(autoExecutionScopeLabel, continueAutoExecutionMutation.isPending),
        onClick: () => continueAutoExecutionMutation.mutate({ directorTaskId: task.id }),
        variant: "default",
        disabled: continueAutoExecutionMutation.isPending,
      });
      actions.push({
        label: uiI18n.t("presentation.openChapterExecution", {ns: "novelEditor"}),
        onClick: () => {
          if (task.resumeTarget?.chapterId) {
            setSelectedChapterId(task.resumeTarget.chapterId);
          }
          setActiveTab("chapter");
        },
        variant: "outline",
      });
    } else if (mode === "waiting" && task.checkpointType === "workflow_completed") {
      actions.push({
        label: uiI18n.t("presentation.openChapterExecution", {ns: "novelEditor"}),
        onClick: () => openChapterExecution(task),
        variant: "default",
      });
    } else if ((mode === "action_required" || mode === "failed") && task.checkpointType === "replan_required") {
      actions.push({
        label: buildReplanAndContinueActionLabel(continueAutoExecutionMutation.isPending),
        onClick: () => continueAutoExecutionMutation.mutate({
          directorTaskId: task.id,
          continuationMode: "auto_execute_range",
        }),
        variant: "default",
        disabled: continueAutoExecutionMutation.isPending,
      });
      actions.push({
        label: uiI18n.t("presentation.openQualityRepair", {ns: "novelEditor"}),
        onClick: () => openQualityRepair(task),
        variant: "outline",
      });
    } else if (mode === "waiting") {
      actions.push({
        label: continueAutoDirectorMutation.isPending ? uiI18n.t("presentation.continuing", {ns: "novelEditor"}) : uiI18n.t("presentation.continueAutoDirector", {ns: "novelEditor"}),
        onClick: () => continueAutoDirectorMutation.mutate({ directorTaskId: task.id }),
        variant: "default",
        disabled: continueAutoDirectorMutation.isPending,
      });
    }
    if (mode === "failed" && task.checkpointType === "chapter_batch_ready") {
      actions.push({
        label: buildContinueAutoExecutionActionLabel(autoExecutionScopeLabel, continueAutoExecutionMutation.isPending),
        onClick: () => continueAutoExecutionMutation.mutate({ directorTaskId: task.id }),
        variant: "default",
        disabled: continueAutoExecutionMutation.isPending,
      });
      actions.push({
        label: uiI18n.t("presentation.openQualityRepair", {ns: "novelEditor"}),
        onClick: () => openQualityRepair(task),
        variant: "outline",
      });
    }
    if (consistencyIssue) {
      actions.push({
        label: continueAutoDirectorMutation.isPending ? uiI18n.t("presentation.repairing", {ns: "novelEditor"}) : uiI18n.t("presentation.completeMissingDirectorOutputs", {ns: "novelEditor"}),
        onClick: () => continueAutoDirectorMutation.mutate({ directorTaskId: task.id }),
        variant: "default",
        disabled: continueAutoDirectorMutation.isPending,
      });
      if (consistencyIssue === "missing_characters") {
        actions.push({
          label: uiI18n.t("presentation.openCharacterPreparation", {ns: "novelEditor"}),
          onClick: () => setActiveTab("character"),
          variant: "outline",
        });
      }
    } else if (task.checkpointType === "chapter_batch_ready" && mode !== "waiting") {
      actions.push({
        label: uiI18n.t("presentation.openChapterExecution", {ns: "novelEditor"}),
        onClick: () => {
          if (task.resumeTarget?.chapterId) {
            setSelectedChapterId(task.resumeTarget.chapterId);
          }
          setActiveTab("chapter");
        },
        variant: mode === "running" ? "outline" : "default",
      });
    }
    const canCancelTask = canCancelDirectorTask(task);
    if (canCancelTask) {
      if (task.status === "failed") {
        actions.push({
          label: cancelAutoDirectorMutation.isPending ? uiI18n.t("presentation.cancelling", {ns: "novelEditor"}) : uiI18n.t("presentation.cancelTask", {ns: "novelEditor"}),
          onClick: () => cancelAutoDirectorMutation.mutate(task.id),
          variant: "destructive",
          disabled: cancelAutoDirectorMutation.isPending,
        });
      } else if (isDirectorExitActionExpanded) {
        actions.push({
          label: uiI18n.t("presentation.continueWithAutoDirector", {ns: "novelEditor"}),
          onClick: () => setIsDirectorExitActionExpanded(false),
          variant: "outline",
          disabled: cancelAutoDirectorMutation.isPending,
        });
        actions.push({
          label: cancelAutoDirectorMutation.isPending ? uiI18n.t("presentation.exiting", {ns: "novelEditor"}) : uiI18n.t("presentation.exitDirectorMode", {ns: "novelEditor"}),
          onClick: () => cancelAutoDirectorMutation.mutate(task.id),
          variant: "destructive",
          disabled: cancelAutoDirectorMutation.isPending,
        });
      } else {
        actions.push({
          label: uiI18n.t("presentation.exitDirectorMode", {ns: "novelEditor"}),
          onClick: () => setIsDirectorExitActionExpanded(true),
          variant: "destructive",
          disabled: cancelAutoDirectorMutation.isPending,
        });
      }
    } else if (
      task.status === "failed"
      || task.status === "cancelled"
    ) {
      actions.push({
        label: archiveCompletedAutoDirectorMutation.isPending ? uiI18n.t("presentation.removing", {ns: "novelEditor"}) : uiI18n.t("presentation.removeFromTaskList", {ns: "novelEditor"}),
        onClick: () => archiveCompletedAutoDirectorMutation.mutate(task.id),
        variant: "secondary",
        disabled: archiveCompletedAutoDirectorMutation.isPending,
      });
    } else if (canArchiveCompletedAutoDirectorTask(task)) {
      actions.push({
        label: archiveCompletedAutoDirectorMutation.isPending ? uiI18n.t("presentation.dismissing", {ns: "novelEditor"}) : uiI18n.t("presentation.finishAndDismiss", {ns: "novelEditor"}),
        onClick: () => archiveCompletedAutoDirectorMutation.mutate(task.id),
        variant: "secondary",
        disabled: archiveCompletedAutoDirectorMutation.isPending,
      });
    } else if (task.status === "waiting_approval") {
      actions.push({
        label: uiI18n.t("presentation.dismissThisReminder", {ns: "novelEditor"}),
        onClick: dismissTakeover,
        variant: "secondary",
      });
    }
    actions.push({
      label: uiI18n.t("presentation.executionDetails", {ns: "novelEditor"}),
      onClick: () => setIsTaskDrawerOpen(true),
      variant: mode === "running" ? "outline" : "secondary",
    });

    return {
      mode,
      title: consistencyIssue === "missing_characters"
        ? uiI18n.t("presentation.missingCharactersTitle", { ns: "novelEditor", title: novelTitle })
        : consistencyIssue === "missing_chapters"
          ? uiI18n.t("presentation.missingChaptersTitle", { ns: "novelEditor", title: novelTitle })
          : task.pendingManualRecovery
            ? uiI18n.t("presentation.waitingCheckpointTitle", { ns: "novelEditor", title: novelTitle })
          : buildTakeoverTitle({
            mode,
            novelTitle,
            checkpointType: task.checkpointType,
            scopeLabel: autoExecutionScopeLabel,
          }),
      description: consistencyIssue === "missing_characters"
        ? uiI18n.t("presentation.theTaskRecordsACompletedSetupHandoffButThis", {ns: "novelEditor"})
        : consistencyIssue === "missing_chapters"
          ? uiI18n.t("presentation.theTaskMarksTheOpeningChaptersAsReadyBut", {ns: "novelEditor"})
          : task.pendingManualRecovery
            ? uiI18n.t("presentation.theTaskIsPausedAtItsCurrentProgressView", {ns: "novelEditor"})
          : buildTakeoverDescription({
            mode,
            checkpointType: task.checkpointType,
            reviewScope,
            scopeLabel: autoExecutionScopeLabel,
          }),
      progress: typeof dashboardView?.progressPercent === "number"
        ? dashboardView.progressPercent
        : task.progress,
      currentAction: consistencyIssue === "missing_characters"
        ? uiI18n.t("presentation.characterPreparationIsEmptyCompleteTheMissingDirectorOutputs", {ns: "novelEditor"})
        : consistencyIssue === "missing_chapters"
          ? uiI18n.t("presentation.chapterExecutionIsEmptySyncTheMissingChapterResources", {ns: "novelEditor"})
          : task.pendingManualRecovery
            ? (
              presentTaskField(task,"blockingReason")?.trim()
              || presentTaskField(task,"recoveryHint")?.trim()
              || task.lastError?.trim()
              || uiI18n.t("presentation.taskPausedResumeFromTheLatestCheckpoint", {ns: "novelEditor"})
            )
          : dashboardView?.currentAction?.trim()
            ? presentDirectorField(dashboardView,"currentAction")?.trim()
          : activeDirectorSnapshot?.displayState.currentAction?.trim()
            ? presentDirectorField(activeDirectorSnapshot.displayState,"currentAction")?.trim()
          : automationActionText
            ? automationActionText
          : mode === "running" && task.checkpointType === "chapter_batch_ready"
            ? uiI18n.t("presentation.continuingScope", { ns: "novelEditor", scope: autoExecutionScopeLabel })
            : presentTaskField(task,"currentItemLabel") ?? null,
      checkpointLabel: consistencyIssue
        ? uiI18n.t("presentation.directorOutputsIncomplete", {ns: "novelEditor"})
        : task.pendingManualRecovery
          ? uiI18n.t("presentation.waitingToResume", {ns: "novelEditor"})
        : mode === "running" && task.checkpointType === "chapter_batch_ready"
          ? uiI18n.t("presentation.executingScope", { ns: "novelEditor", scope: autoExecutionScopeLabel })
          : formatTakeoverCheckpoint(task.checkpointType, task),
      taskId: task.id,
      actions,
    };
  }, [
    uiLocale,
    activeAutoDirectorTask,
    activeChapterTitleWarning,
    activeDirectorSnapshot?.dashboardView,
    activeDirectorSnapshot?.displayState.currentAction,
    activeDirectorSession,
    activeTab,
    archiveCompletedAutoDirectorMutation,
    bookAutomationProjection,
    chapters.length,
    chapterTitleRepairMutation,
    characters.length,
    cancelAutoDirectorMutation,
    continueAutoDirectorMutation,
    continueAutoExecutionMutation,
    dismissTakeover,
    hasUnsavedVolumeDraft,
    isDirectorExitActionExpanded,
    novelDetailQuery.data?.data?.title,
    openCandidateSelection,
    openQualityRepair,
    displayAutoDirectorTask,
    setActiveTab,
    setSelectedChapterId,
  ]);
  const taskDrawerActions = useMemo<NovelTaskDrawerState["actions"]>(() => {
    const task = displayAutoDirectorTask;
    if (!task) {
      return [];
    }
    const actions: NovelTaskDrawerState["actions"] = [];
    if (activeChapterTitleWarning) {
      actions.push({
        id: "repair_titles",
        label: chapterTitleRepairMutation.isPending && chapterTitleRepairMutation.pendingTaskId === task.id
          ? uiI18n.t("presentation.aiRepairInProgress", {ns: "novelEditor"})
          : activeChapterTitleWarning.label,
        onClick: () => {
          if (hasUnsavedVolumeDraft) {
            toast.error(uiI18n.t("presentation.saveYourChapterPlanningChangesBeforeAskingAiTo", {ns: "novelEditor"}));
            return;
          }
          chapterTitleRepairMutation.startRepair(task);
        },
        variant: "default",
        disabled: chapterTitleRepairMutation.isPending,
      });
    }
    if (consistencyIssue) {
      actions.push({
        id: "continue",
        label: continueAutoDirectorMutation.isPending ? uiI18n.t("presentation.completing", {ns: "novelEditor"}) : uiI18n.t("presentation.completeMissingDirectorOutputs", {ns: "novelEditor"}),
        onClick: () => continueAutoDirectorMutation.mutate({ directorTaskId: task.id }),
        variant: "default",
        disabled: continueAutoDirectorMutation.isPending,
      });
      if (consistencyIssue === "missing_characters") {
        actions.push({
        id: "open_character",
          label: uiI18n.t("presentation.openCharacterPreparation", {ns: "novelEditor"}),
          onClick: () => {
            setActiveTab("character");
            setIsTaskDrawerOpen(false);
          },
          variant: "outline",
        });
      }
    } else if (
      task.checkpointType === "replan_required"
      && (task.status === "waiting_approval" || task.status === "failed" || task.status === "cancelled")
    ) {
      actions.push({
        id: "auto_execute_range",
        label: buildReplanAndContinueActionLabel(continueAutoExecutionMutation.isPending),
        onClick: () => continueAutoExecutionMutation.mutate({
          directorTaskId: task.id,
          continuationMode: "auto_execute_range",
        }),
        variant: "default",
        disabled: continueAutoExecutionMutation.isPending,
      });
      actions.push({
        id: "open_quality_repair",
        label: uiI18n.t("presentation.openQualityRepair", {ns: "novelEditor"}),
        onClick: () => openQualityRepair(task),
        variant: "outline",
      });
    } else if (task.pendingManualRecovery) {
      actions.push({
        id: "continue",
        label: continueAutoDirectorMutation.isPending ? uiI18n.t("presentation.continuing", {ns: "novelEditor"}) : uiI18n.t("presentation.continueAutoDirector", {ns: "novelEditor"}),
        onClick: () => continueAutoDirectorMutation.mutate({ directorTaskId: task.id }),
        variant: "default",
        disabled: continueAutoDirectorMutation.isPending,
      });
    } else if (
      task.status === "waiting_approval"
      && task.checkpointType === "chapter_batch_ready"
    ) {
      const autoExecutionScopeLabel = resolveAutoExecutionScopeLabel(task);
      actions.push({
        id: "auto_execute_range",
        label: buildContinueAutoExecutionActionLabel(autoExecutionScopeLabel, continueAutoExecutionMutation.isPending),
        onClick: () => continueAutoExecutionMutation.mutate({ directorTaskId: task.id }),
        variant: "default",
        disabled: continueAutoExecutionMutation.isPending,
      });
      actions.push({
        id: "open_chapter",
        label: uiI18n.t("presentation.openChapterExecution", {ns: "novelEditor"}),
        onClick: () => openChapterExecution(task),
        variant: "outline",
      });
    } else if (task.status === "waiting_approval" && task.checkpointType === "candidate_selection_required") {
      actions.push({
        id: "confirm_candidate",
        label: uiI18n.t("presentation.confirmTheBookDirection", {ns: "novelEditor"}),
        onClick: () => openCandidateSelection(task.id),
        variant: "default",
      });
    } else if (
      task.status === "waiting_approval"
      && reviewTab
      && task.checkpointType !== "chapter_batch_ready"
    ) {
      actions.push({
        id: "open_review",
        label: uiI18n.t("presentation.openTheCurrentReviewStage", {ns: "novelEditor"}),
        onClick: openReviewStage,
        variant: "default",
      });
      actions.push({
        id: "continue",
        label: continueAutoDirectorMutation.isPending ? uiI18n.t("presentation.continuing", {ns: "novelEditor"}) : uiI18n.t("presentation.continueAutoDirector", {ns: "novelEditor"}),
        onClick: () => continueAutoDirectorMutation.mutate({ directorTaskId: task.id }),
        variant: "outline",
        disabled: continueAutoDirectorMutation.isPending,
      });
    } else if ((task.status === "failed" || task.status === "cancelled") && task.checkpointType === "chapter_batch_ready") {
      const autoExecutionScopeLabel = resolveAutoExecutionScopeLabel(task);
      actions.push({
        id: "auto_execute_range",
        label: buildContinueAutoExecutionActionLabel(autoExecutionScopeLabel, continueAutoExecutionMutation.isPending),
        onClick: () => continueAutoExecutionMutation.mutate({ directorTaskId: task.id }),
        variant: "default",
        disabled: continueAutoExecutionMutation.isPending,
      });
      actions.push({
        id: "open_quality_repair",
        label: uiI18n.t("presentation.openQualityRepair", {ns: "novelEditor"}),
        onClick: () => openQualityRepair(task),
        variant: "outline",
      });
    } else if (task.checkpointType === "chapter_batch_ready" || task.checkpointType === "workflow_completed") {
      actions.push({
        id: "open_chapter",
        label: uiI18n.t("presentation.openChapterExecution", {ns: "novelEditor"}),
        onClick: () => openChapterExecution(task),
        variant: "default",
      });
    }



    if (canCancelDirectorTask(task)) {
      actions.push({
        id: "cancel",
        label: cancelAutoDirectorMutation.isPending ? uiI18n.t("presentation.cancelling", {ns: "novelEditor"}) : uiI18n.t("presentation.cancelTask", {ns: "novelEditor"}),
        onClick: () => cancelAutoDirectorMutation.mutate(task.id),
        variant: "destructive",
        disabled: cancelAutoDirectorMutation.isPending,
      });
    }
    return actions;
  }, [
    uiLocale,
    activeChapterTitleWarning,
    cancelAutoDirectorMutation,
    chapterTitleRepairMutation,
    consistencyIssue,
    continueAutoDirectorMutation,
    continueAutoExecutionMutation,
    displayAutoDirectorTask,
    hasUnsavedVolumeDraft,
    openCandidateSelection,
    openReviewStage,
    openChapterExecution,
    openQualityRepair,
    reviewTab,
    setActiveTab,
  ]);

  return { takeover, taskDrawerActions };
}
