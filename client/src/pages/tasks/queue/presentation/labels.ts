import type { TaskKind, TaskStatus } from "@ai-novel/shared/types/task";
import type { NovelWorkflowMilestoneType, NovelWorkflowResumeTarget } from "@ai-novel/shared/types/novelWorkflow";
import { i18n as uiI18n, getLocale } from "../../../../i18n/index.ts";


export function formatDate(value: string | null | undefined): string {
  if (!value) {
    return uiI18n.t("presentation.notAvailable", {ns: "tasks"});
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return uiI18n.t("presentation.notAvailable", {ns: "tasks"});
  }
  return date.toLocaleString(getLocale());
}

export function formatTokenCount(value: number | null | undefined): string {
  return new Intl.NumberFormat(getLocale()).format(Math.max(0, Math.round(value ?? 0)));
}

export function formatKind(kind: TaskKind): string {
  if (kind === "book_analysis") {
    return uiI18n.t("presentation.bookAnalysis", {ns: "tasks"});
  }
  if (kind === "novel_workflow") {
    return uiI18n.t("presentation.novelCreation", {ns: "tasks"});
  }
  if (kind === "novel_pipeline") {
    return uiI18n.t("presentation.novelPipeline", {ns: "tasks"});
  }
  if (kind === "knowledge_document") {
    return uiI18n.t("presentation.knowledgeIndexing", {ns: "tasks"});
  }
  if (kind === "style_extraction") {
    return uiI18n.t("presentation.writingStyleExtraction", {ns: "tasks"});
  }
  if (kind === "agent_run") {
    return uiI18n.t("presentation.agentRuns", {ns: "tasks"});
  }
  return uiI18n.t("presentation.imageGeneration", {ns: "tasks"});
}

export function formatCheckpoint(checkpoint: NovelWorkflowMilestoneType | null | undefined, scopeLabel?: string | null): string {
  const resolvedScopeLabel = scopeLabel?.trim() || uiI18n.t("presentation.theFirstChapters", {ns: "tasks"});
  if (checkpoint === "rewrite_snapshot_created") {
    return uiI18n.t("presentation.backupCreatedBeforeRewriting", {ns: "tasks"});
  }
  if (checkpoint === "candidate_selection_required") {
    return uiI18n.t("presentation.waitingForBookDirectionConfirmation", {ns: "tasks"});
  }
  if (checkpoint === "book_contract_ready") {
    return uiI18n.t("presentation.bookContractReady", {ns: "tasks"});
  }
  if (checkpoint === "character_setup_required") {
    return uiI18n.t("presentation.characterPreparationAwaitingReview", {ns: "tasks"});
  }
  if (checkpoint === "volume_strategy_ready") {
    return uiI18n.t("presentation.volumeStrategyReady", {ns: "tasks"});
  }
  if (checkpoint === "chapter_batch_ready") {
    return uiI18n.t("presentation.pausedScope", { ns: "tasks", scope: resolvedScopeLabel });
  }
  if (checkpoint === "step_review_required") {
    return uiI18n.t("presentation.currentStepAwaitingReview", {ns: "tasks"});
  }
  if (checkpoint === "replan_required") {
    return uiI18n.t("presentation.replanningRequired", {ns: "tasks"});
  }
  if (checkpoint === "workflow_completed") {
    return uiI18n.t("presentation.mainWorkflowCompleted", {ns: "tasks"});
  }
  return uiI18n.t("presentation.notAvailable", {ns: "tasks"});
}

export function formatResumeTarget(target: NovelWorkflowResumeTarget | null | undefined): string {
  if (!target) {
    return uiI18n.t("presentation.notAvailable", {ns: "tasks"});
  }
  if (target.route === "/novels/create") {
    return target.mode === "director" ? uiI18n.t("presentation.creationPageAiAutoDirector", {ns: "tasks"}) : uiI18n.t("presentation.creationPage", {ns: "tasks"});
  }
  if (target.stage === "story_macro") {
    return uiI18n.t("presentation.novelEditorStoryPlan", {ns: "tasks"});
  }
  if (target.stage === "character") {
    return uiI18n.t("presentation.novelEditorCharacterPreparation", {ns: "tasks"});
  }
  if (target.stage === "outline") {
    return uiI18n.t("presentation.novelEditorVolumeStrategy", {ns: "tasks"});
  }
  if (target.stage === "structured") {
    return uiI18n.t("presentation.novelEditorPacingAndChapterPlanning", {ns: "tasks"});
  }
  if (target.stage === "chapter") {
    return uiI18n.t("presentation.novelEditorChapterExecution", {ns: "tasks"});
  }
  if (target.stage === "pipeline") {
    return uiI18n.t("presentation.novelEditorQualityRepair", {ns: "tasks"});
  }
  return uiI18n.t("presentation.novelEditorProjectSettings", {ns: "tasks"});
}

export function formatStatus(status: TaskStatus): string {
  if (status === "queued") {
    return uiI18n.t("presentation.queued", {ns: "tasks"});
  }
  if (status === "running") {
    return uiI18n.t("presentation.running", {ns: "tasks"});
  }
  if (status === "waiting_approval") {
    return uiI18n.t("presentation.waitingForApproval", {ns: "tasks"});
  }
  if (status === "succeeded") {
    return uiI18n.t("presentation.completed", {ns: "tasks"});
  }
  if (status === "failed") {
    return uiI18n.t("presentation.failed", {ns: "tasks"});
  }
  return uiI18n.t("presentation.cancelled", {ns: "tasks"});
}

export function formatFollowUpPriority(priority: "P0" | "P1" | "P2"): string {
  if (priority === "P0") {
    return uiI18n.t("presentation.p0ImmediateAttention", {ns: "tasks"});
  }
  if (priority === "P1") {
    return uiI18n.t("presentation.p1AddressSoon", {ns: "tasks"});
  }
  return uiI18n.t("presentation.p2CanWait", {ns: "tasks"});
}
