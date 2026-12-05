import {i18n as uiI18n} from "@/i18n";
import type {ChapterExecutionFlowStage,ChapterExecutionFlowStageKey} from "../domain/types";

export const CHAPTER_EXECUTION_FLOW_ORDER: Array<{ key: ChapterExecutionFlowStageKey; label: string }> = [
  { key: "execution_plan", get label(){return uiI18n.t("presentation.executionPlan", {ns: "novelChapterExecution"});} },
  { key: "writing", get label(){return uiI18n.t("presentation.writing2", {ns: "novelChapterExecution"});} },
  { key: "review", get label(){return uiI18n.t("presentation.review", {ns: "novelChapterExecution"});} },
  { key: "repair", get label(){return uiI18n.t("presentation.revision", {ns: "novelChapterExecution"});} },
  { key: "state_sync", get label(){return uiI18n.t("presentation.stateSync", {ns: "novelChapterExecution"});} },
  { key: "payoff_sync", get label(){return uiI18n.t("presentation.foreshadowingSync", {ns: "novelChapterExecution"});} },
  { key: "ready", get label(){return uiI18n.t("presentation.readyToContinue", {ns: "novelChapterExecution"});} },
];

export function buildCurrentStageNote(stage: ChapterExecutionFlowStage): string {
  switch (stage.key) {
    case "execution_plan":
      return stage.status === "done"
        ? uiI18n.t("presentation.thisChapterSExecutionPlanIsReady", {ns: "novelChapterExecution"})
        : uiI18n.t("presentation.prepareATaskSheetOrScenePlanForThis", {ns: "novelChapterExecution"});
    case "writing":
      return stage.status === "in_progress"
        ? uiI18n.t("presentation.aiIsWritingThisChapter", {ns: "novelChapterExecution"})
        : uiI18n.t("presentation.theExecutionPlanIsReadyStartWritingTheChapter", {ns: "novelChapterExecution"});
    case "review":
      return stage.status === "in_progress"
        ? uiI18n.t("presentation.theTextIsGeneratedAndIsBeingReviewed", {ns: "novelChapterExecution"})
        : uiI18n.t("presentation.theChapterHasTextAndIsReadyForReview", {ns: "novelChapterExecution"});
    case "repair":
      return stage.status === "in_progress"
        ? uiI18n.t("presentation.theTextIsBeingRevisedToAddressTheIssues", {ns: "novelChapterExecution"})
        : uiI18n.t("presentation.ifTheReviewFindsIssuesReviseTheChapterHere", {ns: "novelChapterExecution"});
    case "state_sync":
      return stage.status === "in_progress"
        ? uiI18n.t("presentation.theTextIsReadyToReadChapterStateCharacter", {ns: "novelChapterExecution"})
        : uiI18n.t("presentation.chapterStateAndKeyResourcesAreUpdatedAfterThe", {ns: "novelChapterExecution"});
    case "payoff_sync":
      return stage.status === "in_progress"
        ? uiI18n.t("presentation.thisChapterSForeshadowingLedgerIsBeingUpdated", {ns: "novelChapterExecution"})
        : uiI18n.t("presentation.afterAssetsAreUpdatedTheForeshadowingLedgerIsAdjusted", {ns: "novelChapterExecution"});
    case "ready":
    default:
      return stage.status === "done"
        ? uiI18n.t("presentation.thisChapterIsReadyToContinue", {ns: "novelChapterExecution"})
        : stage.status === "in_progress"
          ? uiI18n.t("presentation.thisReviewRoundIsCompleteKeepEditingOrAddress", {ns: "novelChapterExecution"})
          : uiI18n.t("presentation.completeTheEarlierStepsToContinueThisChapter", {ns: "novelChapterExecution"});
  }
}
