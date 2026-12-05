import { i18n as uiI18n } from "@/i18n";
import type { UnifiedTaskDetail } from "@ai-novel/shared/types/task";
import type { DirectorLockScope } from "@ai-novel/shared/types/novelDirector";
import type { NovelEditTakeoverState } from "./components/NovelEditView.types";

export function resolveAutoExecutionScopeLabel(task: UnifiedTaskDetail | null): string {
  const seedPayload = (task?.meta.seedPayload ?? null) as {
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
  return uiI18n.t("presentation.defaultExecutionScope", { ns: "novelEditor", end: fallbackCount });
}

export function formatTakeoverCheckpoint(
  checkpoint: string | null | undefined,
  task: UnifiedTaskDetail | null,
): string {
  if (checkpoint === "candidate_selection_required") {
    return uiI18n.t("presentation.waitingForBookDirectionConfirmation", {ns: "novelEditor"});
  }
  if (checkpoint === "book_contract_ready") {
    return uiI18n.t("presentation.bookContractAwaitingConfirmation", {ns: "novelEditor"});
  }
  if (checkpoint === "character_setup_required") {
    return uiI18n.t("presentation.characterPreparationAwaitingReview", {ns: "novelEditor"});
  }
  if (checkpoint === "volume_strategy_ready") {
    return uiI18n.t("presentation.volumeStrategyStructureAwaitingReview", {ns: "novelEditor"});
  }
  if (checkpoint === "chapter_batch_ready") {
    return uiI18n.t("presentation.pausedScope", { ns: "novelEditor", scope: resolveAutoExecutionScopeLabel(task) });
  }
  if (checkpoint === "replan_required") {
    return uiI18n.t("presentation.waitingForReplanningReview", {ns: "novelEditor"});
  }
  if (checkpoint === "workflow_completed") {
    return uiI18n.t("presentation.mainWorkflowCompleted", {ns: "novelEditor"});
  }
  return uiI18n.t("presentation.autoDirectorInProgress", {ns: "novelEditor"});
}

export function buildTakeoverTitle(input: {
  mode: NovelEditTakeoverState["mode"];
  novelTitle: string;
  checkpointType: string | null | undefined;
  scopeLabel: string;
}): string {
  if (
    input.mode === "running"
    && input.checkpointType === "chapter_batch_ready"
  ) {
    return uiI18n.t("presentation.executingBookTitle", { ns: "novelEditor", title: input.novelTitle, scope: input.scopeLabel });
  }
  if (input.mode === "waiting" || input.mode === "action_required") {
    if (input.checkpointType === "candidate_selection_required") {
      return uiI18n.t("presentation.waitingDirectionTitle", { ns: "novelEditor", title: input.novelTitle });
    }
    if (input.checkpointType === "character_setup_required") {
      return uiI18n.t("presentation.waitingCharactersTitle", { ns: "novelEditor", title: input.novelTitle });
    }
    if (input.checkpointType === "volume_strategy_ready") {
      return uiI18n.t("presentation.waitingVolumeTitle", { ns: "novelEditor", title: input.novelTitle });
    }
    if (input.checkpointType === "workflow_completed") {
      return uiI18n.t("presentation.completedBookTitle", { ns: "novelEditor", title: input.novelTitle });
    }
    if (input.checkpointType === "replan_required") {
      return uiI18n.t("presentation.replanBookTitle", { ns: "novelEditor", title: input.novelTitle });
    }
  }
  if (input.mode === "failed") {
    if (input.checkpointType === "chapter_batch_ready") {
      return uiI18n.t("presentation.pausedBookTitle", { ns: "novelEditor", title: input.novelTitle, scope: input.scopeLabel });
    }
    return uiI18n.t("presentation.interruptedBookTitle", { ns: "novelEditor", title: input.novelTitle });
  }
  if (input.mode === "loading") {
    return uiI18n.t("presentation.syncingBookTitle", { ns: "novelEditor", title: input.novelTitle });
  }
  return uiI18n.t("presentation.runningBookTitle", { ns: "novelEditor", title: input.novelTitle });
}

export function buildTakeoverDescription(input: {
  mode: NovelEditTakeoverState["mode"];
  checkpointType: string | null | undefined;
  reviewScope: DirectorLockScope | null | undefined;
  scopeLabel: string;
}): string {
  if (
    input.mode === "running"
    && input.checkpointType === "chapter_batch_ready"
  ) {
    return uiI18n.t("presentation.executingScopeDescription", { ns: "novelEditor", scope: input.scopeLabel });
  }
  if (input.mode === "waiting" || input.mode === "action_required") {
    if (input.checkpointType === "candidate_selection_required") {
      return uiI18n.t("presentation.reviewTheProposedBookDirectionsAndChooseOrRevise", {ns: "novelEditor"});
    }
    if (input.checkpointType === "character_setup_required") {
      return uiI18n.t("presentation.reviewThePreparedCoreCharactersRelationshipsAndCurrentGoals", {ns: "novelEditor"});
    }
    if (input.checkpointType === "volume_strategy_ready") {
      return uiI18n.t("presentation.reviewAndAdjustTheVolumeStrategyStructureConfirmTo", {ns: "novelEditor"});
    }
    if (input.checkpointType === "workflow_completed") {
      return uiI18n.t("presentation.completedScopeDescription", { ns: "novelEditor", scope: input.scopeLabel });
    }
    if (input.checkpointType === "replan_required") {
      return uiI18n.t("presentation.aiRecommendsAdjustingThisChapterAndItsNeighborsContinue", {ns: "novelEditor"});
    }
    if (input.reviewScope) {
      return uiI18n.t("presentation.autoDirectorHasReachedAReviewCheckpointReviewThe", {ns: "novelEditor"});
    }
  }
  if (input.mode === "failed") {
    if (input.checkpointType === "chapter_batch_ready") {
      return uiI18n.t("presentation.pausedScopeDescription", { ns: "novelEditor", scope: input.scopeLabel });
    }
    return uiI18n.t("presentation.autoDirectorWasInterruptedViewExecutionDetailsBeforeDeciding", {ns: "novelEditor"});
  }
  if (input.mode === "loading") {
    return uiI18n.t("presentation.syncingAutoDirectorStatus", {ns: "novelEditor"});
  }
  return uiI18n.t("presentation.aiIsPreparingThisNovelInTheBackgroundYou", {ns: "novelEditor"});
}

export function buildContinueAutoExecutionActionLabel(scopeLabel: string, isPending: boolean): string {
  return isPending ? uiI18n.t("presentation.continuingExecution", {ns: "novelEditor"}) : uiI18n.t("presentation.continueScopeAction", { ns: "novelEditor", scope: scopeLabel });
}

export function buildReplanAndContinueActionLabel(isPending: boolean): string {
  return isPending ? uiI18n.t("presentation.replanning", {ns: "novelEditor"}) : uiI18n.t("presentation.replanAndContinue", {ns: "novelEditor"});
}

export function buildContinueAutoExecutionToast(scopeLabel: string): string {
  return uiI18n.t("presentation.continuedScopeToast", { ns: "novelEditor", scope: scopeLabel });
}
