import type { StoryMacroField } from "@ai-novel/shared/types/storyMacro";
import { i18n as uiI18n } from "@/i18n";
export const ENGINE_TEXT_FIELDS: Array<{
  field: StoryMacroField;
  label: string;
  placeholder: string;
  multiline?: boolean;
}> = [
  { field: "expanded_premise", get label(){return uiI18n.t("presentation.strengthenedPremise", {ns: "novelStoryMacroPlanTabShared"});}, get placeholder(){return uiI18n.t("presentation.describeAStrongerPremiseThatEstablishesPressureAndSuspense", {ns: "novelStoryMacroPlanTabShared"});}, multiline: true },
  { field: "protagonist_core", get label(){return uiI18n.t("presentation.protagonistSCoreSituation", {ns: "novelStoryMacroPlanTabShared"});}, get placeholder(){return uiI18n.t("presentation.describeWhatTrapsTheProtagonistTheirVulnerabilitiesAndRoom", {ns: "novelStoryMacroPlanTabShared"});}, multiline: true },
  { field: "conflict_engine", get label(){return uiI18n.t("presentation.conflictEngine", {ns: "novelStoryMacroPlanTabShared"});}, get placeholder(){return uiI18n.t("presentation.explainHowConflictKeepsGrowingThroughoutTheStory", {ns: "novelStoryMacroPlanTabShared"});}, multiline: true },
  { field: "mystery_box", get label(){return uiI18n.t("presentation.centralMystery", {ns: "novelStoryMacroPlanTabShared"});}, get placeholder(){return uiI18n.t("presentation.describeTheQuestionReadersMostWantAnswered", {ns: "novelStoryMacroPlanTabShared"});}, multiline: true },
  { field: "emotional_line", get label(){return uiI18n.t("presentation.emotionalProgression", {ns: "novelStoryMacroPlanTabShared"});}, get placeholder(){return uiI18n.t("presentation.describeHowEmotionsDevelopInDepthOverTime", {ns: "novelStoryMacroPlanTabShared"});}, multiline: true },
  { field: "tone_reference", get label(){return uiI18n.t("presentation.narrativeTone", {ns: "novelStoryMacroPlanTabShared"});}, get placeholder(){return uiI18n.t("presentation.describeTheStyleNarrativeStanceAndControl", {ns: "novelStoryMacroPlanTabShared"});}, multiline: true },
];

export const SUMMARY_FIELDS: Array<{
  field: StoryMacroField;
  label: string;
  placeholder: string;
  multiline?: boolean;
}> = [
  { field: "selling_point", get label(){return uiI18n.t("presentation.coreAppeal", {ns: "novelStoryMacroPlanTabShared"});}, get placeholder(){return uiI18n.t("presentation.summarizeWhatMakesThisStoryCompellingInOneSentence", {ns: "novelStoryMacroPlanTabShared"});} },
  { field: "core_conflict", get label(){return uiI18n.t("presentation.sustainedConflict", {ns: "novelStoryMacroPlanTabShared"});}, get placeholder(){return uiI18n.t("presentation.describeTheSustainedOppositionThatCannotBeEasilyResolved", {ns: "novelStoryMacroPlanTabShared"});} },
  { field: "main_hook", get label(){return uiI18n.t("presentation.mainHook", {ns: "novelStoryMacroPlanTabShared"});}, get placeholder(){return uiI18n.t("presentation.describeTheCentralQuestionThatDrivesTheMainStory", {ns: "novelStoryMacroPlanTabShared"});} },
  { field: "progression_loop", get label(){return uiI18n.t("presentation.progressionLoop", {ns: "novelStoryMacroPlanTabShared"});}, get placeholder(){return uiI18n.t("presentation.describeTheCycleOfDiscoveryEscalationAndReversal", {ns: "novelStoryMacroPlanTabShared"});}, multiline: true },
  { field: "growth_path", get label(){return uiI18n.t("presentation.growthJourney", {ns: "novelStoryMacroPlanTabShared"});}, get placeholder(){return uiI18n.t("presentation.describeHowTheProtagonistSUnderstandingChangesInStages", {ns: "novelStoryMacroPlanTabShared"});}, multiline: true },
  { field: "ending_flavor", get label(){return uiI18n.t("presentation.endingTone", {ns: "novelStoryMacroPlanTabShared"});}, get placeholder(){return uiI18n.t("presentation.forExampleCollapseAmbiguityReversalOrQuietTension", {ns: "novelStoryMacroPlanTabShared"});} },
];
