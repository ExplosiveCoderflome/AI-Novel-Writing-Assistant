import {i18n} from "@/i18n";
import type {AtlasScope,AtlasTopic} from "../atlas/atlasTopics";
import type {AtlasPrompt} from "../atlas/atlasIndex";
const scopeKeys:Record<string,string>={
  "opening": "flowChooseAStoryDirection",
  "foundation": "flowBuildTheNovelSFoundations",
  "volumes": "flowPlanVolumesAndChapters",
  "preparation": "flowPrepareTheChapter",
  "writing": "flowWriteTheManuscript",
  "tools": "flowStandaloneWritingTools"
};
const topicKeys:Record<string,Record<"title"|"description",string>>={
  "ideas": {
    "title": "flowFindStoryInspiration",
    "description": "flowStartWithAnIdeaOrASetOf"
  },
  "pitches": {
    "title": "flowCompareAndRefineCandidates",
    "description": "flowDevelopTwoDirectionsIntoCandidatesSuggestTitlesAnd"
  },
  "position": {
    "title": "flowGenreReadersAndProgression",
    "description": "flowChooseAGenrePlatformAndProgressionStyleFor"
  },
  "market": {
    "title": "flowExploreMarketIdeas",
    "description": "flowExplorePlatformSignalsInMarketRadarAndTurn"
  },
  "story-design": {
    "title": "flowDefineTheMainStory",
    "description": "flowBuildTheMainStoryWritingContractAndReusable"
  },
  "world-build": {
    "title": "flowBuildAWorldFramework",
    "description": "flowUseTheNovelSThemeOrAWorld"
  },
  "world-ideas": {
    "title": "flowFindWorldbuildingMaterial",
    "description": "flowCollectReferencesInTheWorldbuildingWorkspaceAndChoose"
  },
  "world-refine": {
    "title": "flowDevelopAndReviewTheWorld",
    "description": "flowDevelopExistingSettingsThroughQuestionsAndAlternativeDrafts"
  },
  "cast-build": {
    "title": "flowBuildTheCast",
    "description": "flowGenerateACompleteCastForTheNovelOr"
  },
  "cast-edit": {
    "title": "flowCompleteAndReviewCharacterProfiles",
    "description": "flowDiscussCharactersAddMissingCastMembersAndReview"
  },
  "volumes-plan": {
    "title": "flowPlanVolumeRolesAndPacing",
    "description": "flowDevelopTheVolumeStrategyReviewAndFrameworksInto"
  },
  "outline-workspace": {
    "title": "flowPlanChaptersInTheOutlineWorkspace",
    "description": "flowGenerateImportOrDiscussAnOutlineDevelopVolume"
  },
  "planning": {
    "title": "flowStoryArcsAndLengthPlanning",
    "description": "flowPlanOrReplanTheStructureOfTheNovel"
  },
  "volume-continuity": {
    "title": "flowCharactersAndForeshadowingInTheVolume",
    "description": "flowUseCharacterAppearancesRelationshipDevelopmentsAndPlannedForeshadowing"
  },
  "chapter-mission": {
    "title": "flowDevelopChapterTasks",
    "description": "flowDefineTheChapterSGoalBoundariesAndScenes"
  },
  "scene-material": {
    "title": "flowPrepareCharacterAndSceneMaterial",
    "description": "flowUseRelevantWorldDetailsOrExploreACharacter"
  },
  "style-profile": {
    "title": "flowPrepareTheNovelSWritingStyle",
    "description": "flowExtractAWritingStyleFromProseBookAnalysis"
  },
  "chapter-text": {
    "title": "flowWriteAndReviseProse",
    "description": "flowDraftProseDiagnoseIssuesAndCompareRewritesAnd"
  },
  "review": {
    "title": "flowReviewAndRevise",
    "description": "flowChooseAQuickReviewFullReviewPassageRevision"
  },
  "chapter-memory": {
    "title": "flowCarryDevelopmentsForward",
    "description": "flowAfterSavingProseUseItsTextToMaintain"
  },
  "follow-up": {
    "title": "flowFollowUpOnCharacterAndDirectorIssues",
    "description": "flowCheckWhetherCharacterProfilesNeedSynchronizationAndAssess"
  },
  "short-stories": {
    "title": "flowShortStoryWriting",
    "description": "flowPlanAShortStoryFromReferenceMaterialWrite"
  },
  "manuscript": {
    "title": "flowStartFromAnExistingManuscript",
    "description": "flowImportAManuscriptToExtractFactsReconstructIts"
  },
  "reference-books": {
    "title": "flowAnalyzeAReferenceBook",
    "description": "flowDivideAReferenceBookIntoChaptersRecordSource"
  },
  "reference-cast": {
    "title": "flowAnalyzeReferenceCharacters",
    "description": "flowIdentifyCharactersInTheSourceTextBuildTheir"
  },
  "style-lab": {
    "title": "flowWritingStylesAndFormulas",
    "description": "flowAnalyzeWritingStylesExtractReusableWritingFormulasAnd"
  },
  "images": {
    "title": "flowCoversAndIllustrations",
    "description": "flowPrepareCoverBriefsCharacterIllustrationsAndDescriptionsFor"
  },
  "comic": {
    "title": "flowComicAdaptation",
    "description": "flowExtractAdaptationMaterialFromTheSourceThenPlan"
  },
  "drama-source": {
    "title": "flowShortDramaMaterialAndPlanning",
    "description": "flowPrepareOriginalOrAdaptedMaterialChooseAShort"
  },
  "drama-script": {
    "title": "flowShortDramaScriptsAndStoryboards",
    "description": "flowWriteAnEpisodeScriptReviewItsQualityAnd"
  },
  "guidance": {
    "title": "flowWritingAssistantsAndReferenceSearch",
    "description": "flowWritingAssistantsProvideGuidanceAndAnswersWhileThe"
  }
};
const promptKeys:Record<string,string>={
  "novel.director.idea_inspiration": "flowGenerateANovelIdea",
  "novel.director.idea_constellation_options": "flowChooseStoryElements",
  "novel.director.idea_constellation_compose": "flowCombineElementsIntoAStory",
  "novel.framing.suggest": "flowDefineTheBookSPositioning",
  "novel.director.direction_pair": "flowExploreTwoDirections",
  "novel.director.direction_contrast_audit": "flowAuditDirectionContrast",
  "novel.director.candidates": "flowDevelopCandidateStories",
  "novel.director.candidate_titles": "flowTitleACandidate",
  "novel.director.candidate_dialogue": "flowDiscussACandidate",
  "novel.director.book_opening_agent": "flowPlanBookThroughConversation",
  "novel.director.book_opening_trial_scene": "flowDraftATrialSceneBeforeOpening",
  "novel.director.book_ending_options": "flowRecommendWholeBookEndingDirections",
  "novel.director.book_edit_research": "flowResearchBookDetails",
  "novel.director.book_edit_agent": "flowProposeBookEdits",
  "novel.director.candidate_patch": "flowReviseACandidate",
  "title.generation": "flowCreateStandaloneTitles",
  "novel.create.resource_recommendation": "flowMatchGenreAndProgression",
  "novel.writing_platform.recommend": "flowRecommendAWritingPlatform",
  "genre.tree.generate": "flowOrganizeGenreCategories",
  "storyMode.tree.generate": "flowOrganizeStoryModes",
  "storyMode.child.generate": "flowDevelopStoryModeSubcategories",
  "storyMode.expansion.recommend": "flowSuggestStoryModeExtensions",
  "market_radar.platform_digest": "flowSummarizePlatformRankingSignals",
  "market_radar.cross_platform_synthesis": "flowComparePlatforms",
  "market_radar.creative_brief": "flowDevelopANovelBrief",
  "novel.story_macro.decomposition": "flowPlanTheMainStory",
  "novel.story_macro.field_regeneration": "flowReviseAMainStoryDetail",
  "novel.director.book_goal.organize": "flowOrganizeTheWholeBookGoal",
  "novel.director.book_contract": "flowSetTheNovelSWritingContract",
  "novel.creative_carryover.contract": "flowOrganizeInheritedWritingConstraints",
  "novel.director.blueprint": "flowPrepareTheDirectorBlueprint",
  "novel.bible.generate": "flowBuildTheStoryBible",
  "novel.world.generate_from_theme": "flowGenerateAWorldFromTheNovelSTheme",
  "world.draft.generate": "flowDraftWorldSettings",
  "world.skeleton.generate": "flowBuildTheWorldFramework",
  "world.structure.generate": "flowGenerateWorldStructureSections",
  "world.structure.backfill": "flowCompleteTheWorldStructure",
  "world.layer.generate": "flowDevelopAWorldLayer",
  "world.layer.localize": "flowRefineASettingLayerSChineseWording",
  "world.reference.inspiration": "flowFindInspirationInReferenceMaterial",
  "world.inspiration.concept_card": "flowDevelopAWorldConceptCard",
  "world.inspiration.localize_concept_card": "flowTranslateAConceptCardIntoChinese",
  "world.import.extract": "flowExtractWorldSettingsFromReferences",
  "world.property_options.generate": "flowDevelopWorldProperties",
  "world.axioms.suggest": "flowSuggestWorldAxioms",
  "world.draft.refine": "flowRefineAWorldDraft",
  "world.draft.refine_alternatives": "flowCompareWorldDraftAlternatives",
  "world.deepening.questions": "flowExploreSettingDetails",
  "world.deepening.integrate_answers": "flowIntegrateWorldbuildingAnswers",
  "world.consistency.check": "flowCheckWorldConsistency",
  "world.visualization.generate": "flowVisualizeTheWorld",
  "world.map.layout": "flowCompleteWorldMapLayout",
  "novel.character.castAuto": "flowBuildTheCastAutomatically",
  "novel.character.castAuto.members": "flowGenerateCastMembers",
  "novel.character.castAuto.relations": "flowBuildCastRelationships",
  "novel.character.castOptions": "flowDevelopCastAlternatives",
  "novel.production.characters": "flowPrepareTheRequiredCharacters",
  "character.base.skeleton": "flowBuildACharacterFramework",
  "character.base.final": "flowCompleteACharacterDraft",
  "novel.director.cast_dialogue": "flowDiscussTheCurrentCharacter",
  "novel.director.character_profile_dialogue": "flowEditThisNovelSCharacterProfile",
  "novel.director.character_profile_impact": "flowAssessCharacterProfileChanges",
  "novel.character.castAuto.repair": "flowRepairTheAutomaticCast",
  "novel.character.castAuto.zhNormalize": "flowNormalizeTheAutomaticCastSChineseWording",
  "novel.character.castOptions.repair": "flowRepairCastAlternatives",
  "novel.character.castOptions.zhNormalize": "flowNormalizeCastAlternativesChineseWording",
  "novel.character.supplemental": "flowAddRequiredCharacters",
  "novel.character.supplemental.zhNormalize": "flowRefineAddedCharactersChineseProfiles",
  "novel.character.visible_profile.complete": "flowCompleteVisibleCharacterProfiles",
  "novel.character.worldCheck": "flowCheckCharactersAgainstTheWorld",
  "novel.volume.strategy": "flowPlanTheVolumeStrategy",
  "novel.volume.strategy.critique": "flowReviewTheVolumePlan",
  "novel.volume.skeleton": "flowGenerateVolumeFrameworks",
  "novel.volume.summary_emphasis": "flowHighlightVolumeConflictsAndTurns",
  "novel.director.volume_dialogue": "flowDiscussTheCurrentVolumeOutline",
  "novel.volume.beat_sheet": "flowPlanVolumeBeats",
  "novel.volume.chapter_list": "flowCreateTheChapterList",
  "novel.volume.chapter_title_polish": "flowPolishChapterTitles",
  "novel.volume.chapter_title_repair": "flowReviseSimilarChapterTitles",
  "novel.volume.rebalance.adjacent": "flowRebalanceNeighboringVolumes",
  "outline.initial_generate": "flowDraftAnOutline",
  "outline.import_parse": "flowParseAnImportedOutline",
  "outline.workbench_dialogue": "flowDiscussAnOutlineOverMultipleTurns",
  "outline.volume_beats": "flowPlanBeatsForEachVolume",
  "outline.edit_proposal": "flowSuggestOutlineRevisions",
  "outline.volume_review": "flowReviseTheSelectedVolumeOutline",
  "outline.chapter_review": "flowReviewTheSelectedChapterOutline",
  "outline.text_feedback": "flowBringChapterFeedbackIntoTheOutline",
  "outline.character_impact": "flowAssessCharacterChangesAgainstTheOutline",
  "planner.book.plan": "flowPlanTheWholeNovel",
  "planner.arc.plan": "flowPlanAStoryArc",
  "planner.replan.window_decision": "flowDetermineTheReplanningScope",
  "novel.outline.generate": "flowGenerateANarrativeOutline",
  "novel.structuredOutline.generate": "flowGenerateAStructuredOutline",
  "novel.structuredOutline.repair": "flowRepairAStructuredOutline",
  "novel.draft_optimize.selection": "flowRevisePartOfAnOutlineDraft",
  "novel.draft_optimize.full": "flowRefineTheFullOutlineDraft",
  "novel.compact_book.structure": "flowPlanACompactNovelStructure",
  "novel.branching.explore_routes": "flowExploreMultiRouteStoryBranches",
  "novel.branching.audition_scene": "flowAuditionScene",
  "novel.branching.later_clues": "flowLaterClues",
  "novel.branching.model_recommendation": "flowModelRecommendation",
  "novel.character.initial_schedule": "flowPlanCharacterIntroductions",
  "novel.characterDynamics.volumeProjection": "flowExploreRelationshipsWithinAVolume",
  "novel.payoff_ledger.outline_sync": "flowSynchronizeForeshadowingWithTheOutline",
  "planner.chapter.plan": "flowPlanTheChapter",
  "novel.volume.chapter_purpose": "flowDefineTheChapterSPurpose",
  "novel.volume.chapter_boundary": "flowSetChapterBoundaries",
  "novel.volume.chapter_task_sheet": "flowCreateAChapterTaskSheet",
  "novel.volume.chapter_execution_contract": "flowDevelopTasksAndScenes",
  "novel.director.chapter_dialogue": "flowDiscussTheCurrentChapterSTasksAndScenes",
  "novel.volume.chapter_task_sheet_quality": "flowAssessTheTaskSheet",
  "novel.beat.generate": "flowDesignPlotBeats",
  "novel.chapterHook.generate": "flowDevelopChapterHooks",
  "storyWorldSlice.generate": "flowExtractRelevantWorldDetails",
  "novel.character.mind.snapshot": "flowCaptureACharacterSMentalState",
  "novel.character.influence.options": "flowExploreCharacterInfluenceOptions",
  "novel.character.dialogue.turn": "flowSimulateDialogueBetweenTheNovelSCharacters",
  "character.conversation.turn": "flowTalkWithACharacter",
  "character.conversation.reply": "flowRoleplayNovelCharacterReply",
  "character.conversation.influence": "flowEvaluateCharacterDialogueInfluence",
  "novel.agency.character_turn": "flowSimulateCharacterAgencyDraft",
  "style.profile.extract": "flowExtractAStyleProfileFromText",
  "style.profile.from_book_analysis": "flowExtractAWritingStyleFromBookAnalysis",
  "style.profile.from_brief": "flowDevelopAStyleFromABrief",
  "style.profile.metadata": "flowOrganizeStyleProfileDetails",
  "style.profile.select_anti_ai": "flowChooseRulesForMoreNaturalProse",
  "style.profile.sanitize_for_generation": "flowPrepareStyleConstraintsForGeneration",
  "style.anti_ai_rule.draft": "flowDraftRulesForMoreNaturalProse",
  "style.recommendation": "flowRecommendSuitableWritingStyles",
  "novel.author.preference_extract": "flowExtractAuthorWritingPreferences",
  "novel.chapter.writer": "flowGenerateTheChapterProse",
  "novel.chapter.direct_baseline_writer": "flowGenerateDirectBaselineChapter",
  "novel.chapter_editor.workspace_diagnosis": "flowDiagnoseTheCurrentChapter",
  "novel.chapter_editor.user_intent": "flowInterpretRevisionRequirements",
  "novel.chapter_editor.rewrite_candidates": "flowGenerateRewriteCandidates",
  "novel.chapter_editor.continue_preview": "flowPreviewTheContinuation",
  "novel.chapter.acceptance_assessment": "flowAssessSelectedChapters",
  "novel.director.batch_stage_summary": "flowRecapABatchOfWrittenChapters",
  "novel.director.final_inspection": "flowReviewTheCompletedNovel",
  "novel.director.prose_dialogue": "flowDiscussTheChapterProse",
  "audit.chapter.light": "flowReviewAChapterQuickly",
  "audit.chapter.full": "flowReviewAChapterInFull",
  "novel.review.chapter": "flowReviewTheChapterProse",
  "novel.review.patch": "flowReviseSelectedPassages",
  "novel.review.repair": "flowReviseTheWholeChapter",
  "novel.continuation.rewrite_similarity": "flowRewriteSimilarPassagesInTheContinuation",
  "novel.compact_book.ending_audit": "flowReviewTheNovelSEnding",
  "novel.reader.chapter_cold_read": "flowRunIndependentReaderColdRead",
  "novel.reader.curve_diagnosis": "flowDiagnoseReadingCurveFatigue",
  "novel.editing.second_draft_plan": "flowPlanSecondDraftRevisions",
  "novel.editing.safe_chapter_rewrite": "flowGenerateSafeChapterRewrite",
  "novel.editing.issue_semantic_verify": "flowVerifyRevisionIssueSemantically",
  "novel.review.focused_plan": "flowPlanFocusedManuscriptReview",
  "novel.review.focused_chapter_evidence": "flowExtractFocusedReviewChapterEvidence",
  "novel.review.focused_cross_chapter_synthesis": "flowSynthesizeFocusedReviewFindings",
  "novel.review.checkup_chapter_signals": "flowExtractCheckupChapterSignals",
  "novel.review.full_book_checkup_summary": "flowSummarizeFullBookCheckup",
  "novel.review.checkup_candidate_preview": "flowPreviewReviewCandidateRewrite",
  "novel.context.prose_query_expand": "flowExpandDistantProseLookupClues",
  "novel.context.active_prose_lookup": "flowRequestBoundedActiveProseLookup",
  "novel.context.change_impact_causal": "flowReviewChangeImpactCausality",
  "novel.learning.post_revision_recheck": "flowRunPostRevisionRecheck",
  "novel.chapter.artifact_delta.extract": "flowExtractThisChapterSDevelopments",
  "novel.chapter.summary": "flowGenerateAChapterSummary",
  "novel.timeline.extractor": "flowExtractATimeline",
  "novel.characterDynamics.chapterExtract": "flowExtractRelationshipChanges",
  "novel.character_resource.extract_updates": "flowExtractCharacterResourceChanges",
  "novel.payoff_ledger.sync": "flowUpdateTheForeshadowingLedger",
  "state.snapshot.extract": "flowExtractAStoryStateSnapshot",
  "novel.character.evolve": "flowUpdateCharacterGrowth",
  "character.sync.classify": "flowDetermineCharacterSynchronization",
  "novel.director.workspace_analysis": "flowAnalyzeTheDirectorWorkspace",
  "novel.director.manual_edit_impact": "flowAssessManualChanges",
  "director.issue.assessment": "flowAssessDirectorIssues",
  "director.state_proposal_resolution": "flowAssessAStateProposal",
  "novel.director.adaptive_window_strategy": "flowPlanAdaptiveDirectorWindow",
  "creation.short_story.reference.extract": "flowDevelopShortStoryReferenceMaterial",
  "novel.short_story.plan": "flowPlanAShortStory",
  "novel.short_story.segment.write": "flowGenerateAShortStorySection",
  "novel.short_story.full.audit": "flowReviewTheCompleteShortStory",
  "novel.short_story.patch.repair": "flowRevisePartOfAShortStory",
  "novel.short_story.revision.impact": "flowAssessShortStoryChanges",
  "manuscript.chapter.extract": "flowExtractManuscriptChapterFacts",
  "manuscript.outline.merge": "flowReconstructAnOutlineFromTheManuscript",
  "manuscript.outline.verify": "flowReviewTheManuscriptOutline",
  "manuscript.chapter.diagnose": "flowDiagnoseTheCurrentManuscriptChapter",
  "bookAnalysis.chapter.split": "flowDivideAReferenceBookIntoChapters",
  "bookAnalysis.chapter.micro": "flowMicroAnalyzeKeyReferenceChapters",
  "bookAnalysis.source.note": "flowOrganizeSourceNotes",
  "bookAnalysis.source.merge": "flowMergeLongFormStageNotes",
  "bookAnalysis.section.generate": "flowWriteABookAnalysisSection",
  "bookAnalysis.section.optimize": "flowRefineABookAnalysisSection",
  "novel.learning.comparative_study": "flowRunComparativeBookStudy",
  "bookAnalysis.character.identify": "flowIdentifySourceCharacters",
  "bookAnalysis.character.profile": "flowBuildSourceCharacterProfiles",
  "bookAnalysis.character.generate": "flowGenerateReferenceCharacterProfiles",
  "bookAnalysis.character.appearance.snapshot": "flowExtractCharacterAppearanceSnapshots",
  "bookAnalysis.character.appearance.consolidate": "flowCollectAppearanceEvidence",
  "bookAnalysis.character.appearance.merge": "flowMergeAppearanceRecords",
  "style.detection": "flowAnalyzeATextSStyle",
  "style.generate": "flowGenerateContentInAStyle",
  "style.rewrite": "flowRewriteInAStyle",
  "writingFormula.extract.stream": "flowExtractAWritingFormulaFromText",
  "writingFormula.apply.generate.stream": "flowTryAWritingFormula",
  "writingFormula.apply.rewrite.stream": "flowRewriteUsingAWritingFormula",
  "image.character.prompt_optimize": "flowRefineCharacterIllustrationDescriptions",
  "image.generation_prompt.assist": "flowHelpWriteImagePrompts",
  "image.novel_cover.brief": "flowPrepareANovelCoverBrief",
  "image.novel_cover.prompt_optimize": "flowRefineACoverImagePrompt",
  "comic.factExtraction": "flowExtractComicAdaptationFacts",
  "comic.episodeOutline": "flowPlanComicEpisodes",
  "comic.panelScript": "flowWriteAComicStoryboard",
  "drama.source.original_bundle": "flowPrepareOriginalShortDramaMaterial",
  "drama.source.text_bundle": "flowOrganizeAdaptationSourceMaterial",
  "drama.source.supplement": "flowAddShortDramaMaterial",
  "drama.track.recommendation": "flowRecommendAShortDramaCategory",
  "drama.strategy": "flowPlanAShortDramaStrategy",
  "drama.episodeOutline": "flowPlanShortDramaEpisodes",
  "drama.episode.script": "flowWriteAnEpisodeScript",
  "drama.episode.quality": "flowReviewEpisodeQuality",
  "drama.episode.compliance": "flowCheckEpisodeCompliance",
  "drama.episode.repair": "flowReviseAnEpisodeScript",
  "drama.storyboard": "flowDesignShortDramaStoryboards",
  "drama.video.prompt": "flowWriteVideoGenerationPrompts",
  "creation.intent.interpret": "flowInterpretAWritingRequest",
  "planner.intent.parse": "flowInterpretAssistantPlanningIntent",
  "agent.runtime.setup_guidance": "flowGuideWritingSetup",
  "agent.runtime.setup_ideation": "flowInspireStoryIdeas",
  "agent.runtime.fallback_answer": "flowPrepareTheAssistantSAnswer",
  "agent.conversation.compress_summary": "flowCompressAssistantConversationHistory",
  "rag.contextual_chunk.prefix": "flowAddContextToKnowledgePassages"
};
function record<T>(table:Record<string,T>,id:string):T|undefined{return Object.hasOwn(table,id)?table[id]:undefined;}
export function atlasScopeTitle(scope:AtlasScope):string {
 const key=record(scopeKeys,scope.id);return key?i18n.t(key,{ns:"promptWorkbench",defaultValue:scope.title}):scope.title;
}
export function atlasTopicText(topic:AtlasTopic,field:"title"|"description"="title"):string {
 const key=record(topicKeys,topic.id)?.[field];return key?i18n.t(key,{ns:"promptWorkbench",defaultValue:topic[field]}):topic[field];
}
export function atlasTopicTitleById(id:string,fallback:string):string {
 const key=record(topicKeys,id)?.title;return key?i18n.t(key,{ns:"promptWorkbench",defaultValue:fallback}):fallback;
}
export function atlasPromptTitleById(id:string,fallback:string):string {
 const key=record(promptKeys,id);return key?i18n.t(key,{ns:"promptWorkbench",defaultValue:fallback}):fallback;
}
export function atlasPromptTitle(prompt:AtlasPrompt):string{return atlasPromptTitleById(prompt.id,prompt.title);}
export function atlasPromptTopicTitle(prompt:AtlasPrompt):string{return atlasTopicTitleById(prompt.topic,prompt.topicTitle);}
