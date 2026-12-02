import {i18n as uiI18n} from "@/i18n";
import type { ModelRouteTaskType } from "@ai-novel/shared/types/novel";

export const MODEL_ROUTE_LABELS: Record<ModelRouteTaskType, { title: string; description: string }> = {
  planner: {
    get title(){return uiI18n.t("routesStoryPlanning",{ns:"settingsPages"});},
    get description(){return uiI18n.t("routesUnderstandTheWritingGoalAndPlanHowThis",{ns:"settingsPages"});},
  },
  writer: {
    get title(){return uiI18n.t("routesManuscriptWriting",{ns:"settingsPages"});},
    get description(){return uiI18n.t("routesGenerateCompleteChapterProse",{ns:"settingsPages"});},
  },
  review: {
    get title(){return uiI18n.t("routesGeneralReview",{ns:"settingsPages"});},
    get description(){return uiI18n.t("routesReviewPlotPacingAndStyleToFindQuality",{ns:"settingsPages"});},
  },
  light_review: {
    get title(){return uiI18n.t("routesBasicQuickReview",{ns:"settingsPages"});},
    get description(){return uiI18n.t("routesRunALightweightCheckAfterWritingToAssess",{ns:"settingsPages"});},
  },
  critical_review: {
    get title(){return uiI18n.t("routesCriticalReview",{ns:"settingsPages"});},
    get description(){return uiI18n.t("routesCheckIssuesAffectingContinuityAcrossTheNovelIncluding",{ns:"settingsPages"});},
  },
  repair: {
    get title(){return uiI18n.t("routesChapterRepair",{ns:"settingsPages"});},
    get description(){return uiI18n.t("routesReviseTheManuscriptUsingReviewFindingsSoThe",{ns:"settingsPages"});},
  },
  replan: {
    get title(){return uiI18n.t("routesRangeReplanning",{ns:"settingsPages"});},
    get description(){return uiI18n.t("routesReplanTheGoalsAndContinuityOfAffectedChapters",{ns:"settingsPages"});},
  },
  state_resolution: {
    get title(){return uiI18n.t("routesStateResolution",{ns:"settingsPages"});},
    get description(){return uiI18n.t("routesAssessChapterStateProposalsToReduceManualConfirmation",{ns:"settingsPages"});},
  },
  summary: {
    get title(){return uiI18n.t("routesStorySummary",{ns:"settingsPages"});},
    get description(){return uiI18n.t("routesTurnLongChaptersIntoRecapsSummariesAndKey",{ns:"settingsPages"});},
  },
  fact_extraction: {
    get title(){return uiI18n.t("routesFactExtraction",{ns:"settingsPages"});},
    get description(){return uiI18n.t("routesOrganizeSettingsTimelinesAndKeyFactsToReduce",{ns:"settingsPages"});},
  },
  chat: {
    get title(){return uiI18n.t("routesWritingCompanion",{ns:"settingsPages"});},
    get description(){return uiI18n.t("routesHandleEverydayConversationsAndPresentResultsThatAre",{ns:"settingsPages"});},
  },
};
