import {i18n as uiI18n} from "@/i18n";
import type {DIRECTOR_CORRECTION_PRESETS} from "@ai-novel/shared/types/novelDirector";
export const ideaConstellationCategoryLabels={
 get protagonist(){return uiI18n.t("openingProtagonistOpening",{ns:"novelSetup"});},
 get setting(){return uiI18n.t("openingStorySetting",{ns:"novelSetup"});},
 get advantage(){return uiI18n.t("openingSpecialAbilityAdvantage",{ns:"novelSetup"});},
 get opening_crisis(){return uiI18n.t("openingFirstChapterHook",{ns:"novelSetup"});},
 get core_goal(){return uiI18n.t("openingEarlyGoal",{ns:"novelSetup"});},
 get story_variable(){return uiI18n.t("openingCentralObstacle",{ns:"novelSetup"});},
 get relationship(){return uiI18n.t("openingKeyRelationship",{ns:"novelSetup"});}
};
export const candidateFieldLabels={
 get logline(){return uiI18n.t("openingStoryInOneSentence",{ns:"novelSetup"});},
 get positioning(){return uiI18n.t("openingTargetReaders",{ns:"novelSetup"});},
 get sellingPoint(){return uiI18n.t("openingStoryAppeal",{ns:"novelSetup"});},
 get protagonistPath(){return uiI18n.t("openingProtagonistGrowth",{ns:"novelSetup"});},
 get coreConflict(){return uiI18n.t("openingCentralConflict",{ns:"novelSetup"});},
 get hookStrategy(){return uiI18n.t("openingOpeningSuspense",{ns:"novelSetup"});},
 get progressionLoop(){return uiI18n.t("openingStoryProgressionaf9c0f",{ns:"novelSetup"});},
 get endingDirection(){return uiI18n.t("openingEndingDirection",{ns:"novelSetup"});},
 get whyItFits(){return uiI18n.t("openingWhyThisFits",{ns:"novelSetup"});}
};
export const candidateProposalStatusLabels={
 get pending(){return uiI18n.t("openingAwaitingYourChoice",{ns:"novelSetup"});},
 get applied(){return uiI18n.t("openingApplied",{ns:"novelSetup"});},
 get superseded(){return uiI18n.t("openingFollowedByAnotherSuggestion",{ns:"novelSetup"});},
 get stale(){return uiI18n.t("openingCandidateHasChanged",{ns:"novelSetup"});}
};

export function correctionPresetLabel(preset:typeof DIRECTOR_CORRECTION_PRESETS[number]):string {
 const labels={more_hooky:"presentation.moreHooky",stronger_conflict:"presentation.strongerConflict",sharper_protagonist:"presentation.sharperProtagonist",more_grounded:"presentation.moreGrounded",lighter_ending:"presentation.lighterEnding"} as const;
 return uiI18n.t(labels[preset.value],{ns:"novelAutoDirectorCandidateBatches",defaultValue:preset.label});
}
