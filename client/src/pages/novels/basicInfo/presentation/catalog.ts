import type { NovelBasicFormState } from "../domain/form.ts";
import { i18n as uiI18n } from "../../../../i18n/index.ts";

export interface BasicInfoOption<T extends string> {
  value: T;
  label: string;
  summary: string;
  recommended?: boolean;
}

export const WRITING_MODE_OPTIONS: BasicInfoOption<NovelBasicFormState["writingMode"]>[] = [
  {
    value: "original",
    get label(){return uiI18n.t("presentation.original", {ns: "novelBasicInfoForm"});},
    get summary(){return uiI18n.t("presentation.createAWorldCharactersAndMainStorylineFromScratch", {ns: "novelBasicInfoForm"});},
    recommended: true,
  },
  {
    value: "continuation",
    get label(){return uiI18n.t("presentation.continuation", {ns: "novelBasicInfoForm"});},
    get summary(){return uiI18n.t("presentation.continueAnExistingNovelOrKnowledgeDocumentUsingIts", {ns: "novelBasicInfoForm"});},
  },
];

export const PROJECT_MODE_OPTIONS: BasicInfoOption<NovelBasicFormState["projectMode"]>[] = [
  {
    value: "co_pilot",
    get label(){return uiI18n.t("presentation.aiCoPilot", {ns: "novelBasicInfoForm"});},
    get summary(){return uiI18n.t("presentation.setTheDirectionWhileAiProposesPlansAndDrafts", {ns: "novelBasicInfoForm"});},
    recommended: true,
  },
  {
    value: "ai_led",
    get label(){return uiI18n.t("presentation.aiLed", {ns: "novelBasicInfoForm"});},
    get summary(){return uiI18n.t("presentation.letAiLeadTheWorkWhileYouReviewKey", {ns: "novelBasicInfoForm"});},
  },
  {
    value: "draft_mode",
    get label(){return uiI18n.t("presentation.draftFirst", {ns: "novelBasicInfoForm"});},
    get summary(){return uiI18n.t("presentation.produceProseAndDirectionsQuicklyWithLighterStructuralConstraints", {ns: "novelBasicInfoForm"});},
  },
  {
    value: "auto_pipeline",
    get label(){return uiI18n.t("presentation.productionFirst", {ns: "novelBasicInfoForm"});},
    get summary(){return uiI18n.t("presentation.proceedThroughPlanningGenerationReviewAndRepairWhenThe", {ns: "novelBasicInfoForm"});},
  },
];

export const READER_CHANNEL_OPTIONS: BasicInfoOption<NovelBasicFormState["readerChannelPreference"]>[] = [
  {
    value: "ai_judge",
    get label(){return uiI18n.t("presentation.letAiDecide", {ns: "novelBasicInfoForm"});},
    get summary(){return uiI18n.t("presentation.letAiChooseAReaderSegmentFromTheGenre", {ns: "novelBasicInfoForm"});},
    recommended: true,
  },
  {
    value: "male_oriented",
    get label(){return uiI18n.t("presentation.maleOriented", {ns: "novelBasicInfoForm"});},
    get summary(){return uiI18n.t("presentation.emphasizeGoalsProgressionCompetitionSatisfyingPayoffsAndExternalEvents", {ns: "novelBasicInfoForm"});},
  },
  {
    value: "female_oriented",
    get label(){return uiI18n.t("presentation.femaleOriented", {ns: "novelBasicInfoForm"});},
    get summary(){return uiI18n.t("presentation.emphasizeRelationshipsEmotionalEngagementCharacterChoicesAndNuancedRewards", {ns: "novelBasicInfoForm"});},
  },
  {
    value: "general",
    get label(){return uiI18n.t("presentation.generalReadership", {ns: "novelBasicInfoForm"});},
    get summary(){return uiI18n.t("presentation.letAiPlanAroundTheStoryAndTargetAudience", {ns: "novelBasicInfoForm"});},
  },
];

export const POWER_SYSTEM_OPTIONS: BasicInfoOption<NovelBasicFormState["powerSystemPreference"]>[] = [
  {
    value: "ai_recommend",
    get label(){return uiI18n.t("presentation.aiRecommendation", {ns: "novelBasicInfoForm"});},
    get summary(){return uiI18n.t("presentation.letAiDecideWhetherAPowerSystemIsNeeded", {ns: "novelBasicInfoForm"});},
    recommended: true,
  },
  {
    value: "none",
    get label(){return uiI18n.t("presentation.notNeeded", {ns: "novelBasicInfoForm"});},
    get summary(){return uiI18n.t("presentation.useCharacterChoicesRelationshipsInformationAndCircumstancesToDrive", {ns: "novelBasicInfoForm"});},
  },
  {
    value: "soft",
    get label(){return uiI18n.t("presentation.flexiblePowerDifferences", {ns: "novelBasicInfoForm"});},
    get summary(){return uiI18n.t("presentation.allowDifferencesInAbilityCostsAndCountersWithoutA", {ns: "novelBasicInfoForm"});},
  },
  {
    value: "ranked",
    get label(){return uiI18n.t("presentation.definedRanks", {ns: "novelBasicInfoForm"});},
    get summary(){return uiI18n.t("presentation.defineOrderedRanksLimitsAndCostsToGuideCharacter", {ns: "novelBasicInfoForm"});},
  },
];

export const WRITING_PLATFORM_OPTIONS: BasicInfoOption<NovelBasicFormState["writingPlatformPreference"]>[] = [
  { value: "ai_recommend", get label(){return uiI18n.t("presentation.aiRecommendation", {ns: "novelBasicInfoForm"});}, get summary(){return uiI18n.t("presentation.letAiRecommendAPlatformStyleBasedOnThe", {ns: "novelBasicInfoForm"});}, recommended: true },
  { value: "fanqie_free", get label(){return uiI18n.t("presentation.fanqieFreeSerialFiction", {ns: "novelBasicInfoForm"});}, get summary(){return uiI18n.t("presentation.engageReadersQuicklyWithShortMobileFriendlyParagraphsIntense", {ns: "novelBasicInfoForm"});} },
  { value: "qidian_male", get label(){return uiI18n.t("presentation.qidianMaleOrientedFiction", {ns: "novelBasicInfoForm"});}, get summary(){return uiI18n.t("presentation.focusOnGrowthGoalsChangingResourcesAndAbilitiesSteady", {ns: "novelBasicInfoForm"});} },
  { value: "jinjiang_female", get label(){return uiI18n.t("presentation.jinjiangFemaleOrientedFiction", {ns: "novelBasicInfoForm"});}, get summary(){return uiI18n.t("presentation.focusOnRelationshipsEmotionalCausalityCharacterVoiceAndChanging", {ns: "novelBasicInfoForm"});} },
];

export const POV_OPTIONS: BasicInfoOption<NovelBasicFormState["narrativePov"]>[] = [
  {
    value: "third_person",
    get label(){return uiI18n.t("presentation.thirdPerson", {ns: "novelBasicInfoForm"});},
    get summary(){return uiI18n.t("presentation.aReliableChoiceForMultipleCharactersAndComplexStorylines", {ns: "novelBasicInfoForm"});},
    recommended: true,
  },
  {
    value: "first_person",
    get label(){return uiI18n.t("presentation.firstPerson", {ns: "novelBasicInfoForm"});},
    get summary(){return uiI18n.t("presentation.createStrongImmersionWithLimitedInformationThroughTheProtagonist", {ns: "novelBasicInfoForm"});},
  },
  {
    value: "mixed",
    get label(){return uiI18n.t("presentation.mixedViewpoints", {ns: "novelBasicInfoForm"});},
    get summary(){return uiI18n.t("presentation.useGreaterFlexibilityForEstablishedProjectsWithExtraCare", {ns: "novelBasicInfoForm"});},
  },
];

export const PACE_OPTIONS: BasicInfoOption<NovelBasicFormState["pacePreference"]>[] = [
  {
    value: "balanced",
    get label(){return uiI18n.t("presentation.balanced", {ns: "novelBasicInfoForm"});},
    get summary(){return uiI18n.t("presentation.balanceProgressionAndSetupRecommendedAsTheDefault", {ns: "novelBasicInfoForm"});},
    recommended: true,
  },
  {
    value: "slow",
    get label(){return uiI18n.t("presentation.slowPace", {ns: "novelBasicInfoForm"});},
    get summary(){return uiI18n.t("presentation.emphasizeSetupAtmosphereAndEmotionalDevelopment", {ns: "novelBasicInfoForm"});},
  },
  {
    value: "fast",
    get label(){return uiI18n.t("presentation.fastPace", {ns: "novelBasicInfoForm"});},
    get summary(){return uiI18n.t("presentation.emphasizeEventsHooksAndContinuousProgression", {ns: "novelBasicInfoForm"});},
  },
];

export const EMOTION_OPTIONS: BasicInfoOption<NovelBasicFormState["emotionIntensity"]>[] = [
  {
    value: "medium",
    get label(){return uiI18n.t("presentation.moderateEmotionalIntensity", {ns: "novelBasicInfoForm"});},
    get summary(){return uiI18n.t("presentation.keepEmotionalVariationWithoutOverloadRecommendedAsTheDefault", {ns: "novelBasicInfoForm"});},
    recommended: true,
  },
  {
    value: "low",
    get label(){return uiI18n.t("presentation.lowEmotionalIntensity", {ns: "novelBasicInfoForm"});},
    get summary(){return uiI18n.t("presentation.useRestraintForCalmOrAnalyticalStorytelling", {ns: "novelBasicInfoForm"});},
  },
  {
    value: "high",
    get label(){return uiI18n.t("presentation.highEmotionalIntensity", {ns: "novelBasicInfoForm"});},
    get summary(){return uiI18n.t("presentation.emphasizeEmotionalOutburstsConflictAndIntenseScenes", {ns: "novelBasicInfoForm"});},
  },
];

export const AI_FREEDOM_OPTIONS: BasicInfoOption<NovelBasicFormState["aiFreedom"]>[] = [
  {
    value: "medium",
    get label(){return uiI18n.t("presentation.moderateAiFreedom", {ns: "novelBasicInfoForm"});},
    get summary(){return uiI18n.t("presentation.letAiAddDetailsAndLocalProgressionWithinThe", {ns: "novelBasicInfoForm"});},
    recommended: true,
  },
  {
    value: "low",
    get label(){return uiI18n.t("presentation.lowAiFreedom", {ns: "novelBasicInfoForm"});},
    get summary(){return uiI18n.t("presentation.followTheSettingAndPlanCloselyForStrongerEarly", {ns: "novelBasicInfoForm"});},
  },
  {
    value: "high",
    get label(){return uiI18n.t("presentation.highAiFreedom", {ns: "novelBasicInfoForm"});},
    get summary(){return uiI18n.t("presentation.letAiExpandThePlotAndDetailsInEstablished", {ns: "novelBasicInfoForm"});},
  },
];

export const PROMPT_CONSTRAINT_MODE_OPTIONS: BasicInfoOption<NovelBasicFormState["promptConstraintMode"]>[] = [
  {
    value: "strict",
    get label(){return uiI18n.t("presentation.strictPromptMode", {ns: "novelBasicInfoForm"});},
    get summary(){return uiI18n.t("presentation.strictPromptModeSummary", {ns: "novelBasicInfoForm"});},
    recommended: true,
  },
  {
    value: "free",
    get label(){return uiI18n.t("presentation.freeWritingMode", {ns: "novelBasicInfoForm"});},
    get summary(){return uiI18n.t("presentation.freeWritingModeSummary", {ns: "novelBasicInfoForm"});},
  },
];

export const PUBLICATION_STATUS_OPTIONS: BasicInfoOption<NovelBasicFormState["status"]>[] = [
  {
    value: "draft",
    get label(){return uiI18n.t("presentation.draft", {ns: "novelBasicInfoForm"});},
    get summary(){return uiI18n.t("presentation.useForWorkThatIsStillBeingDevelopedAnd", {ns: "novelBasicInfoForm"});},
    recommended: true,
  },
  {
    value: "published",
    get label(){return uiI18n.t("presentation.published", {ns: "novelBasicInfoForm"});},
    get summary(){return uiI18n.t("presentation.markWorkThatIsCompleteOrHasBeenPublished", {ns: "novelBasicInfoForm"});},
  },
];

export const PROJECT_STATUS_OPTIONS: Array<{ value: NovelBasicFormState["projectStatus"]; label: string }> = [
  { value: "not_started", get label(){return uiI18n.t("presentation.notStarted", {ns: "novelBasicInfoForm"});} },
  { value: "in_progress", get label(){return uiI18n.t("presentation.inProgress", {ns: "novelBasicInfoForm"});} },
  { value: "completed", get label(){return uiI18n.t("presentation.completed", {ns: "novelBasicInfoForm"});} },
  { value: "rework", get label(){return uiI18n.t("presentation.rework", {ns: "novelBasicInfoForm"});} },
  { value: "blocked", get label(){return uiI18n.t("presentation.blocked", {ns: "novelBasicInfoForm"});} },
];

export const BASIC_INFO_FIELD_HINTS = {
  get penName(){return uiI18n.t("presentation.includeThePenNameOnGeneratedCoversLeaveBlank", {ns: "novelBasicInfoForm"});},
  get writingMode(){return uiI18n.t("presentation.chooseANewStoryOrAContinuationOfExisting", {ns: "novelBasicInfoForm"});},
  get targetAudience(){return uiI18n.t("presentation.describeTheMainReadersInYourOwnWordsA", {ns: "novelBasicInfoForm"});},
  get bookSellingPoint(){return uiI18n.t("presentation.describeTheStrongestAppealSuchAsRelationshipTensionA", {ns: "novelBasicInfoForm"});},
  get competingFeel(){return uiI18n.t("presentation.describeAFamiliarReadingExperienceRatherThanCopyingA", {ns: "novelBasicInfoForm"});},
  get first30ChapterPromise(){return uiI18n.t("presentation.stateWhatReadersMustSeeEnjoyAndBelieveWithin", {ns: "novelBasicInfoForm"});},
  get commercialTagsText(){return uiI18n.t("presentation.addCommaSeparatedTagsSuchAsComebackIntenseConflict", {ns: "novelBasicInfoForm"});},
  get projectMode(){return uiI18n.t("presentation.chooseHowYouWorkWithAiAndWhichSteps", {ns: "novelBasicInfoForm"});},
  get readerChannelPreference(){return uiI18n.t("presentation.guideTheDefaultPayoffsEmotionalFocusAndRelationshipEmphasis", {ns: "novelBasicInfoForm"});},
  get powerSystemPreference(){return uiI18n.t("presentation.chooseWhetherTheNovelNeedsPowerDifferencesOrRanked", {ns: "novelBasicInfoForm"});},
  get narrativePov(){return uiI18n.t("presentation.chooseTheDefaultNarrativeViewpointAndHowInformationIs", {ns: "novelBasicInfoForm"});},
  get pacePreference(){return uiI18n.t("presentation.balanceSetupAndProgressionToGuideSceneDensityAnd", {ns: "novelBasicInfoForm"});},
  get emotionIntensity(){return uiI18n.t("presentation.setHowOftenEmotionalPeaksAndConflictsOccurHigher", {ns: "novelBasicInfoForm"});},
  get aiFreedom(){return uiI18n.t("presentation.setHowFarAiMayExpandBeyondExistingPlans", {ns: "novelBasicInfoForm"});},
  get promptConstraintMode(){return uiI18n.t("presentation.chooseStrictOrFreeWritingPromptConstraints", {ns: "novelBasicInfoForm"});},
  get postGenerationStyleReviewEnabled(){return uiI18n.t("presentation.reviewChaptersAgainstTheActiveWritingStyleAndAnti", {ns: "novelBasicInfoForm"});},
  get defaultChapterLength(){return uiI18n.t("presentation.useThisCharacterCountAsGuidanceForPlanningAnd", {ns: "novelBasicInfoForm"});},
  get estimatedChapterCount(){return uiI18n.t("presentation.useTheEstimatedChapterCountToGuideTheOutline", {ns: "novelBasicInfoForm"});},
  get resourceReadyScore(){return uiI18n.t("presentation.rateHowReadyTheSettingCharactersAndStorylineAre", {ns: "novelBasicInfoForm"});},
  get styleTone(){return uiI18n.t("presentation.addAFewStyleKeywordsSuchAsCoolRestrained", {ns: "novelBasicInfoForm"});},
  get genreId(){return uiI18n.t("presentation.chooseTheKindOfNovelSuchAsCultivationUrban", {ns: "novelBasicInfoForm"});},
  get primaryStoryModeId(){return uiI18n.t("presentation.chooseTheMainEngineForProgressionAndPayoffsSuch", {ns: "novelBasicInfoForm"});},
  get secondaryStoryModeId(){return uiI18n.t("presentation.addASupportingFlavorSuchAsShopManagementIn", {ns: "novelBasicInfoForm"});},
  get worldId(){return uiI18n.t("presentation.chooseASampleToInitializeTheWorldGenerationPrioritizes", {ns: "novelBasicInfoForm"});},
  get status(){return uiI18n.t("presentation.trackTheWorkSLifecycleForListsAndProject", {ns: "novelBasicInfoForm"});},
  get continuationSourceType(){return uiI18n.t("presentation.chooseAnExistingNovelOrAKnowledgeBaseDocument", {ns: "novelBasicInfoForm"});},
  get continuationBookAnalysis(){return uiI18n.t("presentation.useBookAnalysisAsHighPriorityStructuredContextTo", {ns: "novelBasicInfoForm"});},
} satisfies Record<string, string>;
