import {i18n} from "@/i18n";
import {stages,type FlowStage,type Step} from "../flowDefinition";
import type {BookMapLink} from "../overview/bookMapLayout";
const stageKeys:Record<string,Record<"title"|"description",string>>={
  "opening": {
    "title": "flowChooseAStoryDirection",
    "description": "flowStartWithAStoryIdeaAndChooseA"
  },
  "foundation": {
    "title": "flowBuildTheNovelSFoundations",
    "description": "flowDecideWhatDrivesTheStoryAndWhatKind"
  },
  "volumes": {
    "title": "flowPlanVolumesAndChapters",
    "description": "flowPlanWhatEachVolumeDeliversThenDivideThe"
  },
  "preparation": {
    "title": "flowPrepareTheChapter",
    "description": "flowDevelopTheChapterPlanIntoScenesAndGather"
  },
  "writing": {
    "title": "flowWriteTheManuscript",
    "description": "flowWriteAndReviewEachChapterChooseADraft"
  }
};
const stepKeys:Record<string,Record<"title"|"artifact"|"input"|"output",string>>={
  "idea": {
    "title": "flowEnterAStoryIdea",
    "artifact": "flowAStartingIdea",
    "input": "flowAGenreACharacterOrASceneYou",
    "output": "flowTheStartingIdeaSharedByBothCandidateDirections"
  },
  "directions": {
    "title": "flowExploreTwoDirections",
    "artifact": "flowTwoDirectionsToCompare",
    "input": "flowTheStoryIdeaAndTheDetailsTheAuthor",
    "output": "flowTwoChoicesThatLeadTheNovelInDifferent"
  },
  "direction-audit": {
    "title": "flowAuditDirectionContrast",
    "artifact": "flowDirectionComparison",
    "input": "flowDirectionAuditInput",
    "output": "flowDirectionAuditOutput"
  },
  "candidates": {
    "title": "flowDevelopCandidateStories",
    "artifact": "flowTwoCompleteCandidates",
    "input": "flowTheTwoSelectedStoryDirections",
    "output": "flowEachCandidateSProtagonistCentralConflictOpeningAnd"
  },
  "titles": {
    "title": "flowSuggestCandidateTitles",
    "artifact": "flowTitleOptionsAndRecommendations",
    "input": "flowThisCandidateSStoryDetailsAndTheOther",
    "output": "flowASetOfTitleOptionsTheirRationaleAnd"
  },
  "choose": {
    "title": "flowChooseACandidate",
    "artifact": "flowTheChosenCandidate",
    "input": "flowThisRoundSCandidatesAndTheirAcceptedChanges",
    "output": "flowTheAuthorSChosenCandidateBecomesTheStarting"
  },
  "inspiration": {
    "title": "flowFindStoryInspiration",
    "artifact": "flowAStorySeedToUse",
    "input": "flowGenrePreferencesOrSelectedStoryElements",
    "output": "flowAOneSentenceIdeaToBringBackTo"
  },
  "new-directions": {
    "title": "flowExploreNewDirections",
    "artifact": "flowAnotherRoundOfDirections",
    "input": "flowThePreviousCandidatesAndTheChangesRequestedFor",
    "output": "flowTwoNewDirectionsToDevelopIntoAnotherRound"
  },
  "discuss": {
    "title": "flowDiscussACandidate",
    "artifact": "flowChangesToConsider",
    "input": "flowTheCurrentCandidateDiscussionHistoryAndTheAuthor",
    "output": "flowAnExplanationOfTheCandidateOrChangesThat"
  },
  "retitle": {
    "title": "flowRegenerateCandidateTitles",
    "artifact": "flowNewTitleOptions",
    "input": "flowTheCurrentCandidateExistingTitlesAndTheAuthor",
    "output": "flowAnotherSetOfCandidateTitlesToChooseFrom"
  },
  "story": {
    "title": "flowPlanTheMainStory",
    "artifact": "flowConflictTurnsAndPayoffs",
    "input": "flowTheChosenStoryDirectionAndNovelSetup",
    "output": "flowACentralConflictProgressionAndKeyPayoffsThat"
  },
  "contract": {
    "title": "flowSetTheNovelSWritingContract",
    "artifact": "flowTheNovelSWritingContract",
    "input": "flowTheOpeningDirectionMainStoryAndTargetLength",
    "output": "flowReaderExpectationsCharacterGrowthAndWritingBoundariesFor"
  },
  "world": {
    "title": "flowPrepareTheStoryWorld",
    "artifact": "flowRulesFactionsAndLocations",
    "input": "flowTheGenreMainStoryAndNovelWritingContract",
    "output": "flowGenerateTheRulesFactionsAndLocationsNeededBy"
  },
  "cast": {
    "title": "flowPrepareTheCast",
    "artifact": "flowCharactersAndRelationships",
    "input": "flowTheCharacterRolesRequiredByTheStoryAnd",
    "output": "flowTheMainCharactersRelationshipsAndFactsThatGuide"
  },
  "reuse-world": {
    "title": "flowReuseOrSkipWorldGeneration",
    "artifact": "flowTheChosenWorldScope",
    "input": "flowTheWorldPreparationMethodSelectedDuringSetup",
    "output": "flowUseExistingWorldMaterialOrSkipGenerationAs"
  },
  "cast-discussion": {
    "title": "flowDiscussACharacter",
    "artifact": "flowCharacterChangesToAcceptIndividually",
    "input": "flowTheChosenStoryDirectionCurrentCharacterAndThe",
    "output": "flowReviewPersonalityGoalsOrStoryFunctionBeforeContinuing"
  },
  "strategy": {
    "title": "flowPlanTheVolumeStrategy",
    "artifact": "flowVolumeRolesAndOrder",
    "input": "flowTheMainStoryTargetLengthAndCast",
    "output": "flowTheNumberProgressionAndResponsibilitiesOfTheNovel"
  },
  "critique": {
    "title": "flowReviewTheVolumePlan",
    "artifact": "flowVolumePlanningFeedback",
    "input": "flowTheDraftVolumeStrategy",
    "output": "flowFeedbackOnRepetitionGapsAndPayoffPacing"
  },
  "skeleton": {
    "title": "flowGenerateVolumeFrameworks",
    "artifact": "flowStoryFrameworksForEachVolume",
    "input": "flowTheVolumeStrategyAndItsReview",
    "output": "flowEachVolumeSOpeningPressureClimaxAndTransition"
  },
  "beats": {
    "title": "flowPlanVolumeBeats",
    "artifact": "flowKeyBeatsInThisVolume",
    "input": "flowTheCurrentVolumeSGoalFrameworkAndChapter",
    "output": "flowKeyEventsInOrderAndTheChaptersThey"
  },
  "chapter-list": {
    "title": "flowBreakTheStoryIntoChapters",
    "artifact": "flowChapterTitlesActionAndCastAppearances",
    "input": "flowTheCurrentBeatSGoalCharactersAndContinuity",
    "output": "flowTitlesMainActionsAndCharacterAppearancesForEach"
  },
  "volume-discussion": {
    "title": "flowDiscussAVolumeOutline",
    "artifact": "flowVolumeChangesToAcceptIndividually",
    "input": "flowTheCurrentVolumeDraftSurroundingVolumesAndThe",
    "output": "flowReviewTheVolumeSStoryReaderExpectationsClimax"
  },
  "mission": {
    "title": "flowDevelopChapterTasksAndScenes",
    "artifact": "flowTaskSheetAndSceneCards",
    "input": "flowTheChapterListCurrentBeatAndNeighboringChapters",
    "output": "flowTheChapterSGoalPlotBoundariesWritingTask"
  },
  "check-mission": {
    "title": "flowReviewTheTaskSheet",
    "artifact": "flowWritingReadinessAssessment",
    "input": "flowTheChapterSTasksPlannedScenesAndPrevious",
    "output": "flowWhetherTheTasksCanBeWrittenAsPlanned"
  },
  "sync": {
    "title": "flowLinkChapterRequirements",
    "artifact": "flowRequirementsLinkedToTheChapter",
    "input": "flowThePreparedChapterTasksAndScenes",
    "output": "flowLinkWritingRequirementsToTheirChaptersWhilePreserving"
  },
  "materials": {
    "title": "flowGatherWritingMaterial",
    "artifact": "flowMaterialForThisChapter",
    "input": "flowChapterTasksCharacterFactsWorldRulesEarlierDevelopments",
    "output": "flowTheMaterialAvailableToTheWritingPromptFor"
  },
  "chapter-discussion": {
    "title": "flowDiscussChapterTasksAndScenes",
    "artifact": "flowChapterChangesToAcceptIndividually",
    "input": "flowTheSelectedChapterSTasksScenesAndCurrent",
    "output": "flowAfterConfirmationPassThisBatchSChapterRequirements"
  },
  "draft": {
    "title": "flowGenerateTheChapterDraft",
    "artifact": "flowACompleteChapterDraft",
    "input": "flowChapterTasksEarlierDevelopmentsCharacterFactsAndWriting",
    "output": "flowACompleteDraftOfTheChapterSProse"
  },
  "review": {
    "title": "flowReviewTheChapter",
    "artifact": "flowReviewNotesSupportedByTheText",
    "input": "flowTheChapterDraftWritingTasksAndEstablishedFacts",
    "output": "flowChapterCompletionAndQualityIssuesSupportedByEvidence"
  },
  "save": {
    "title": "flowChooseAndSaveTheManuscript",
    "artifact": "flowTheSelectedChapterDraft",
    "input": "flowTheInitialDraftAndUsableRevisionsThatPassed",
    "output": "flowTheChosenChapterVersionUsedToExtractStory"
  },
  "extract": {
    "title": "flowExtractStoryDevelopments",
    "artifact": "flowCharacterFactAndForeshadowingUpdates",
    "input": "flowTheSelectedProseAndExistingStoryRecords",
    "output": "flowUpdateChapterSummariesCharacterStatesFactsAndForeshadowing"
  },
  "finish": {
    "title": "flowCompleteTheManuscript",
    "artifact": "flowTheCompleteNovelManuscript",
    "input": "flowTheProseAndProcessingResultsForEveryChapter",
    "output": "flowEveryChapterIsSavedAndTheNovelCan"
  },
  "repair": {
    "title": "flowReviseSelectedPassages",
    "artifact": "flowARevisionOfSelectedPassages",
    "input": "flowTheOriginalDraftAndSpecificRevisionRequirements",
    "output": "flowACandidateDraftThatChangesOnlyTheRelevant"
  },
  "verify": {
    "title": "flowReviewTheRevision",
    "artifact": "flowRevisionReviewNotes",
    "input": "flowTheRevisionOriginalReviewIssuesAndEstablishedFacts",
    "output": "flowAReviewOfTheRevisionSEffectivenessAnd"
  },
  "final-inspection": {
    "title": "flowReviewTheCompletedNovel",
    "artifact": "flowIssuesLinkedToTheSourceText",
    "input": "flowChapterProseTheNovelSContractContinuityAnd",
    "output": "flowReviewIssuesAndRevisePassagesThenConfirmAnd"
  },
  "prose-discussion": {
    "title": "flowDiscussTheChapterProse",
    "artifact": "flowPassageLevelRevisionSuggestions",
    "input": "flowTheSelectedChapterSProseWritingRequirementsAnd",
    "output": "flowAcceptChangesIndividuallyConfirmThemAndContinueWriting"
  },
  "next-chapter": {
    "title": "flowPrepareTheNextChapter",
    "artifact": "flowTasksForTheNextChapter",
    "input": "flowTheDevelopmentsSavedInThisChapter",
    "output": "flowReturnToChapterPreparationToDevelopTheNext"
  },
  "next-volume": {
    "title": "flowPlanTheNextVolume",
    "artifact": "flowBeatsForTheNextVolume",
    "input": "flowThePreviousVolumeSResultsAndTheNext",
    "output": "flowReturnToVolumeBeatsAndContinuePlanningThe"
  }
};
const templateKeys:Record<string,Record<string,string>>={
  "directions": {
    "novel.director.direction_pair": "flowExploreTwoDirections"
  },
  "direction-audit": {
    "novel.director.direction_contrast_audit": "flowAuditDirectionContrast"
  },
  "candidates": {
    "novel.director.candidates": "flowDevelopCandidateStories"
  },
  "titles": {
    "novel.director.candidate_titles": "flowSuggestCandidateTitles"
  },
  "inspiration": {
    "novel.director.idea_inspiration": "flowGenerateAnIdea",
    "novel.director.idea_constellation_options": "flowFindStoryElements",
    "novel.director.idea_constellation_compose": "flowCombineSelectedElements"
  },
  "new-directions": {
    "next-direction-pair": "flowExploreNewDirections"
  },
  "discuss": {
    "novel.director.candidate_dialogue": "flowDiscussACandidate"
  },
  "retitle": {
    "novel.director.candidate_titles": "flowRegenerateCandidateTitles"
  },
  "story": {
    "novel.story_macro.decomposition": "flowPlanTheMainStory"
  },
  "contract": {
    "novel.director.book_contract": "flowSetTheNovelSWritingContract"
  },
  "world": {
    "novel.world.generate_from_theme": "flowPrepareTheStoryWorld"
  },
  "cast": {
    "novel.character.castAuto": "flowGenerateTheCompleteCast",
    "novel.character.castAuto.members": "flowGenerateCastMembersSeparately",
    "novel.character.castAuto.relations": "flowGenerateRelationshipsSeparately"
  },
  "cast-discussion": {
    "novel.director.cast_dialogue": "flowDiscussACharacter"
  },
  "strategy": {
    "novel.volume.strategy": "flowPlanTheVolumeStrategy"
  },
  "critique": {
    "novel.volume.strategy.critique": "flowReviewTheVolumePlan"
  },
  "skeleton": {
    "novel.volume.skeleton": "flowGenerateVolumeFrameworks"
  },
  "beats": {
    "novel.volume.beat_sheet": "flowPlanVolumeBeats"
  },
  "chapter-list": {
    "novel.volume.chapter_list": "flowCreateTheChapterList",
    "novel.volume.chapter_title_polish": "flowPolishChapterTitles",
    "novel.volume.chapter_title_repair": "flowReviseSimilarChapterTitles"
  },
  "volume-discussion": {
    "novel.director.volume_dialogue": "flowDiscussAVolumeOutline"
  },
  "mission": {
    "novel.volume.chapter_execution_contract": "flowDevelopChapterTasksAndScenes"
  },
  "check-mission": {
    "novel.volume.chapter_task_sheet_quality": "flowReviewTheTaskSheet"
  },
  "chapter-discussion": {
    "novel.director.chapter_dialogue": "flowDiscussChapterTasksAndScenes"
  },
  "draft": {
    "novel.chapter.writer": "flowGenerateTheChapterDraft"
  },
  "review": {
    "novel.chapter.acceptance_assessment": "flowReviewTheChapter"
  },
  "extract": {
    "novel.chapter.artifact_delta.extract": "flowExtractStoryDevelopments"
  },
  "repair": {
    "novel.review.patch": "flowReviseSelectedPassages"
  },
  "verify": {
    "verify-repair": "flowReviewTheRevision"
  },
  "final-inspection": {
    "novel.director.final_inspection": "flowReviewTheCompletedNovel"
  },
  "prose-discussion": {
    "novel.director.prose_dialogue": "flowDiscussTheChapterProse"
  }
};
const branchKeys:Record<string,string>={
  "inspiration": "flowNeedAStoryIdea",
  "new-directions": "flowNeitherCandidateFits",
  "discuss": "flowRefineACandidate",
  "retitle": "flowAdjustTitlesOnly",
  "reuse-world": "flowReuseOrSkip",
  "cast-discussion": "flowDiscussIndividualCharacters",
  "volume-discussion": "flowAdjustAVolume",
  "chapter-discussion": "flowAdjustAChapter",
  "repair": "flowRevisionNeeded",
  "final-inspection": "flowReviewBeforeExport",
  "prose-discussion": "flowReviewThisManuscriptBatch",
  "next-chapter": "flowMoreChaptersInThisVolume",
  "next-volume": "flowMoveToTheNextVolume"
};
function record<T>(table:Record<string,T>,id:string):T|undefined{return Object.hasOwn(table,id)?table[id]:undefined;}
export function flowStageText(stage:FlowStage,field:"title"|"description"="title"):string {
 const key=record(stageKeys,stage.id)?.[field];return key?i18n.t(key,{ns:"promptWorkbench",defaultValue:stage[field]}):stage[field];
}
export function flowStepText(step:Step,field:"title"|"artifact"|"input"|"output"="title"):string {
 return flowStepTextById(step.id,field,step[field]);
}
export function flowStepTextById(id:string,field:"title"|"artifact"|"input"|"output",fallback:string):string {
 const key=record(stepKeys,id)?.[field];return key?i18n.t(key,{ns:"promptWorkbench",defaultValue:fallback}):fallback;
}
export function flowTemplateTitle(step:Step,templateKey:string,fallback:string):string {
 const keys=record(templateKeys,step.id),key=keys&&record(keys,templateKey);return key?i18n.t(key,{ns:"promptWorkbench",defaultValue:fallback}):fallback;
}
export function flowBranchLabel(firstStepId:string,fallback:string|undefined):string|undefined {
 const key=record(branchKeys,firstStepId);return key?i18n.t(key,{ns:"promptWorkbench",defaultValue:fallback??""}):fallback;
}
export function flowRouteLabel(link:BookMapLink):string|undefined {
 if(!link.label||link.kind!=="return")return link.label;
 const targets=stages.flatMap(stage=>stage.branches??[]).map(branch=>({branch,last:branch.steps.at(-1)!})).filter(({branch,last})=>last.destination===link.target&&(last.id===link.source||branch.from===link.source));
 return targets.length===1?flowStepText(targets[0].last):link.label;
}
