import {i18n as uiI18n} from "@/i18n";
import type {Chapter} from "@ai-novel/shared/types/novel";
import {chapterHasContinuableQualityLoop,hasText,chapterHasPreparationAssets,parseChapterScenePlanForDisplay,resolveDisplayedChapterStatus} from "../domain/chapterState";

export function chapterStatusLabel(status?: Chapter["chapterStatus"] | null): string {
  switch (status) {
    case "unplanned":
      return uiI18n.t("presentation.needsPreparation", {ns: "novelChapterExecution"});
    case "pending_generation":
      return uiI18n.t("presentation.readyToWrite", {ns: "novelChapterExecution"});
    case "generating":
      return uiI18n.t("presentation.writing", {ns: "novelChapterExecution"});
    case "pending_review":
      return uiI18n.t("presentation.reviewed", {ns: "novelChapterExecution"});
    case "needs_repair":
      return uiI18n.t("presentation.revisionSuggested", {ns: "novelChapterExecution"});
    case "completed":
      return uiI18n.t("presentation.completed", {ns: "novelChapterExecution"});
    default:
      return uiI18n.t("presentation.notSet", {ns: "novelChapterExecution"});
  }
}

export function chapterStatusDescription(status?: Chapter["chapterStatus"] | null): string {
  switch (status) {
    case "unplanned":
      return uiI18n.t("presentation.needsPreparationAddAChapterGoalTaskSheetOr", {ns: "novelChapterExecution"});
    case "pending_generation":
      return uiI18n.t("presentation.readyToWriteTheChapterPlanIsPreparedAnd", {ns: "novelChapterExecution"});
    case "generating":
      return uiI18n.t("presentation.writingAiIsGeneratingThisChapterOrFinalizingThe", {ns: "novelChapterExecution"});
    case "pending_review":
      return uiI18n.t("presentation.reviewedViewSuggestionsContinueEditingOrAddressIssuesAs", {ns: "novelChapterExecution"});
    case "needs_repair":
      return uiI18n.t("presentation.revisionSuggestedTheReviewFoundIssuesFixThemAutomatically", {ns: "novelChapterExecution"});
    case "completed":
      return uiI18n.t("presentation.completedRefineThisChapterFurtherOrMoveOnTo", {ns: "novelChapterExecution"});
    default:
      return uiI18n.t("presentation.notSetThisChapterHasNoWorkflowStatusYet", {ns: "novelChapterExecution"});
  }
}

export function generationStateLabel(state?: Chapter["generationState"] | null): string {
  switch (state) {
    case "planned":
      return uiI18n.t("presentation.inTheChapterList", {ns: "novelChapterExecution"});
    case "drafted":
      return uiI18n.t("presentation.drafted", {ns: "novelChapterExecution"});
    case "reviewed":
      return uiI18n.t("presentation.reviewed", {ns: "novelChapterExecution"});
    case "repaired":
      return uiI18n.t("presentation.revised", {ns: "novelChapterExecution"});
    case "approved":
      return uiI18n.t("presentation.approved", {ns: "novelChapterExecution"});
    case "published":
      return uiI18n.t("presentation.published", {ns: "novelChapterExecution"});
    default:
      return "";
  }
}

export function generationStateDescription(state?: Chapter["generationState"] | null): string {
  switch (state) {
    case "planned":
      return uiI18n.t("presentation.inTheChapterListThisChapterIsListedBut", {ns: "novelChapterExecution"});
    case "drafted":
      return uiI18n.t("presentation.draftedTextHasBeenGeneratedAndAwaitsReviewAnd", {ns: "novelChapterExecution"});
    case "reviewed":
      return uiI18n.t("presentation.reviewedOneReviewIsCompleteFurtherRevisionOrApproval", {ns: "novelChapterExecution"});
    case "repaired":
      return uiI18n.t("presentation.revisedOneRevisionIsCompleteReviewOrApproveThe", {ns: "novelChapterExecution"});
    case "approved":
      return uiI18n.t("presentation.approvedThisChapterMeetsTheCurrentQualityRequirementsAnd", {ns: "novelChapterExecution"});
    case "published":
      return uiI18n.t("presentation.publishedAutomaticGenerationWillSkipThisPublishedChapter", {ns: "novelChapterExecution"});
    default:
      return "";
  }
}

export function resolveChapterQueuePreview(chapter: Chapter): string {
  if (hasText(chapter.expectation)) {
    return chapter.expectation!.trim();
  }
  if (hasText(chapter.taskSheet)) {
    return chapter.taskSheet!.trim();
  }
  const scenePlan = parseChapterScenePlanForDisplay(chapter);
  if (scenePlan) {
    const firstScene = scenePlan.scenes[0];
    return firstScene
      ? `${firstScene.title} · ${firstScene.purpose}`
      : uiI18n.t("presentation.thisChapterHasASceneLengthPlan", {ns: "novelChapterExecution"});
  }
  if (hasText(chapter.sceneCards)) {
    return uiI18n.t("presentation.regenerateThisChapterSOlderScenePlanToUse", {ns: "novelChapterExecution"});
  }
  return uiI18n.t("presentation.addAChapterPlanToDefineThisChapterS", {ns: "novelChapterExecution"});
}

export function chapterSuggestedActionLabel(chapter: Chapter): string {
  if (chapterHasContinuableQualityLoop(chapter)) {
    return hasText(chapter.content) ? uiI18n.t("presentation.continueToTheNextChapter", {ns: "novelChapterExecution"}) : uiI18n.t("presentation.writeChapter", {ns: "novelChapterExecution"});
  }
  const status = resolveDisplayedChapterStatus(chapter);
  if (status === "generating") return uiI18n.t("presentation.waitForGeneration", {ns: "novelChapterExecution"});
  if (status === "needs_repair") return uiI18n.t("presentation.fixIssues", {ns: "novelChapterExecution"});
  if (status === "pending_review") {
    return chapter.generationState === "reviewed" || chapter.generationState === "approved"
      ? uiI18n.t("presentation.viewSuggestions", {ns: "novelChapterExecution"})
      : uiI18n.t("presentation.runReview", {ns: "novelChapterExecution"});
  }
  if (status === "completed") return uiI18n.t("presentation.refineChapter", {ns: "novelChapterExecution"});
  if (status === "unplanned" || !chapterHasPreparationAssets(chapter)) return uiI18n.t("presentation.prepareChapterPlan", {ns: "novelChapterExecution"});
  if (!hasText(chapter.content) || status === "pending_generation") return uiI18n.t("presentation.writeChapter", {ns: "novelChapterExecution"});
  if (chapter.generationState === "drafted") return uiI18n.t("presentation.runReview", {ns: "novelChapterExecution"});
  return uiI18n.t("presentation.openEditor", {ns: "novelChapterExecution"});
}
