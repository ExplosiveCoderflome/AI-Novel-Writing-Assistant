import type { PromptAsset } from "../core/promptTypes";

export type UnknownPromptAsset = PromptAsset<unknown, unknown, unknown>;
export type PromptAssetLoader = () => UnknownPromptAsset;

export interface PromptAssetLoaderEntry {
  key: string;
  load: PromptAssetLoader;
}

export const promptAssetLoaderEntries: PromptAssetLoaderEntry[] = [
  { key: "outline.volume_review@v1", load: () => require("../prompts/outline/volumeReview.prompt").outlineVolumeReviewPrompt as UnknownPromptAsset },
  { key: "novel.director.cast_dialogue@v1", load: () => require("../prompts/novel/character/castReviewDialogue.prompt").castReviewDialoguePrompt as UnknownPromptAsset },
  { key: "novel.director.character_profile_dialogue@v2", load: () => require("../prompts/novel/character/characterProfileDialogue.prompt").characterProfileDialoguePrompt as UnknownPromptAsset },
  { key: "novel.director.character_profile_impact@v1", load: () => require("../prompts/novel/character/characterProfileImpact.prompt").characterProfileImpactPrompt as UnknownPromptAsset },
  { key: "novel.director.final_inspection@v3", load: () => require("../prompts/novel/finalReview/inspection.prompt").finalInspectionPrompt as UnknownPromptAsset },
  { key: "novel.director.batch_stage_summary@v2", load: () => require("../prompts/novel/director/batchStageSummary.prompt").batchStageSummaryPrompt as UnknownPromptAsset },
  { key: "novel.volume.summary_emphasis@v1", load: () => require("../prompts/novel/volume/summaryEmphasis.prompt").volumeSummaryEmphasisPrompt as UnknownPromptAsset },
  { key: "novel.director.prose_dialogue@v1", load: () => require("../prompts/novel/proseReview/dialogue.prompt").proseReviewDialoguePrompt as UnknownPromptAsset },
  { key: "novel.director.chapter_dialogue@v1", load: () => require("../prompts/novel/chapterReview/dialogue.prompt").chapterReviewDialoguePrompt as UnknownPromptAsset },
  { key: "novel.director.volume_dialogue@v1", load: () => require("../prompts/novel/volume/reviewDialogue.prompt").volumeReviewDialoguePrompt as UnknownPromptAsset },
  { key: "novel.director.candidate_dialogue@v1", load: () => require("../prompts/novel/opening/candidateDialogue.prompt").candidateDialoguePrompt as UnknownPromptAsset },
  { key: "outline.chapter_review@v1", load: () => require("../prompts/outline/chapterReview.prompt").outlineChapterReviewPrompt as UnknownPromptAsset },
  { key: "outline.workbench_dialogue@v1", load: () => require("../prompts/outline/workbenchDialogue.prompt").outlineWorkbenchDialogueV1 as UnknownPromptAsset },
  { key: "outline.workbench_dialogue@v2", load: () => require("../prompts/outline/workbenchDialogue.prompt").outlineWorkbenchDialogueV2 as UnknownPromptAsset },
  { key: "outline.workbench_dialogue@v3", load: () => require("../prompts/outline/workbenchDialogue.prompt").outlineWorkbenchDialogue as UnknownPromptAsset },
  { key: "outline.character_impact@v4", load: () => require("../prompts/outline/characterImpact.prompt").characterDialoguePrompt as UnknownPromptAsset },
  { key: "outline.character_impact@v3", load: () => require("../prompts/outline/characterImpact.prompt").characterImpactPrompt as UnknownPromptAsset },
  { key: "outline.character_impact@v2", load: () => require("../prompts/outline/characterImpact.prompt").characterDialogueV2 as UnknownPromptAsset },
  { key: "outline.character_impact@v1", load: () => require("../prompts/outline/characterImpact.prompt").characterImpactV1 as UnknownPromptAsset },
  { key: "manuscript.chapter.extract@v1", load: () => require("../prompts/manuscript/manuscript.prompts").manuscriptExtractPrompt as UnknownPromptAsset },
  { key: "manuscript.outline.merge@v1", load: () => require("../prompts/manuscript/manuscript.prompts").manuscriptMergePrompt as UnknownPromptAsset },
  { key: "manuscript.outline.verify@v1", load: () => require("../prompts/manuscript/manuscript.prompts").manuscriptVerifyPrompt as UnknownPromptAsset },
  { key: "manuscript.chapter.diagnose@v1", load: () => require("../prompts/manuscript/manuscript.prompts").manuscriptDiagnosePrompt as UnknownPromptAsset },
  { key: "outline.initial_generate@v1", load: () => require("../prompts/outline/outline.prompts").outlineInitialGenerateV1 as UnknownPromptAsset },
  { key: "outline.initial_generate@v2", load: () => require("../prompts/outline/outline.prompts").outlineInitialGenerateV2 as UnknownPromptAsset },
  { key: "outline.volume_beats@v1", load: () => require("../prompts/outline/volumeBeats.prompt").outlineVolumeBeatsPrompt as UnknownPromptAsset },
  { key: "outline.initial_generate@v3", load: () => require("../prompts/outline/outline.prompts").outlineInitialGeneratePrompt as UnknownPromptAsset },
  { key: "outline.edit_proposal@v2", load: () => require("../prompts/outline/outline.prompts").outlineEditProposalPrompt as UnknownPromptAsset },
  { key: "outline.text_feedback@v1", load: () => require("../prompts/outline/feedback.prompts").outlineFeedbackPrompt as UnknownPromptAsset },
  { key: "outline.import_parse@v1", load: () => require("../prompts/outline/outline.prompts").outlineImportParsePrompt as UnknownPromptAsset },
  {
    key: "novel.character.initial_schedule@v1",
    load: () => require("../prompts/novel/characterInitialSchedule.prompts").characterInitialSchedulePrompt as UnknownPromptAsset,
  },
  {
    key: "comic.factExtraction@v1",
    load: () => require("../prompts/comic/comicFactExtraction.prompts").comicFactExtractionPrompt as UnknownPromptAsset,
  },
  {
    key: "director.issue.assessment@v1",
    load: () => require("../prompts/director/directorIssueAssessment.prompts").directorIssueAssessmentPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.writing_platform.recommend@v1",
    load: () => require("../prompts/novel/writingPlatformRecommendation.prompts").writingPlatformRecommendationPrompt as UnknownPromptAsset,
  },
  {
    key: "creation.intent.interpret@v4",
    load: () => require("../prompts/creation/creationIntent.prompts").creationIntentInterpretPrompt as UnknownPromptAsset,
  },
  {
    key: "creation.short_story.reference.extract@v3",
    load: () => require("../prompts/creation/shortStoryReference.prompts").shortStoryReferenceExtractPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.short_story.plan@v5",
    load: () => require("../prompts/shortStory/shortStory.prompts").shortStoryPlanPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.short_story.segment.write@v8",
    load: () => require("../prompts/shortStory/shortStory.prompts").shortStorySegmentWritePrompt as UnknownPromptAsset,
  },
  {
    key: "novel.short_story.full.audit@v7",
    load: () => require("../prompts/shortStory/shortStory.prompts").shortStoryFullAuditPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.short_story.patch.repair@v10",
    load: () => require("../prompts/shortStory/shortStory.prompts").shortStoryPatchRepairPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.short_story.revision.impact@v4",
    load: () => require("../prompts/shortStory/shortStory.prompts").shortStoryRevisionImpactPrompt as UnknownPromptAsset,
  },
  {
    key: "planner.intent.parse@v2",
    load: () => require("../prompts/agent/plannerIntent.prompt").plannerIntentPrompt as UnknownPromptAsset,
  },
  {
    key: "agent.runtime.fallback_answer@v1",
    load: () => require("../prompts/agent/runtime.prompts").runtimeFallbackAnswerPrompt as UnknownPromptAsset,
  },
  {
    key: "agent.runtime.setup_guidance@v1",
    load: () => require("../prompts/agent/runtime.prompts").runtimeSetupGuidancePrompt as UnknownPromptAsset,
  },
  {
    key: "agent.runtime.setup_ideation@v1",
    load: () => require("../prompts/agent/runtime.prompts").runtimeSetupIdeationPrompt as UnknownPromptAsset,
  },
  {
    key: "agent.conversation.compress_summary@v1",
    load: () => require("../prompts/agent/conversationSummary.prompt").conversationSummaryPrompt as UnknownPromptAsset,
  },
  {
    key: "audit.chapter.full@v3",
    load: () => require("../prompts/audit/audit.prompts").auditChapterPrompt as UnknownPromptAsset,
  },
  {
    key: "audit.chapter.light@v1",
    load: () => require("../prompts/audit/audit.prompts").auditChapterLightPrompt as UnknownPromptAsset,
  },
  {
    key: "bookAnalysis.source.note@v2",
    load: () => require("../prompts/bookAnalysis/bookAnalysis.prompts").bookAnalysisSourceNotePrompt as UnknownPromptAsset,
  },
  {
    key: "bookAnalysis.source.merge@v2",
    load: () => require("../prompts/bookAnalysis/bookAnalysis.prompts").bookAnalysisSourceNoteMergePrompt as UnknownPromptAsset,
  },
  {
    key: "bookAnalysis.section.generate@v1",
    load: () => require("../prompts/bookAnalysis/bookAnalysis.prompts").bookAnalysisSectionPrompt as UnknownPromptAsset,
  },
  {
    key: "bookAnalysis.section.optimize@v1",
    load: () => require("../prompts/bookAnalysis/bookAnalysis.prompts").bookAnalysisOptimizedDraftPrompt as UnknownPromptAsset,
  },
  {
    key: "bookAnalysis.chapter.split@v1",
    load: () => require("../prompts/bookAnalysis/bookAnalysisChapter.prompts").bookAnalysisChapterSplitPrompt as UnknownPromptAsset,
  },
  {
    key: "bookAnalysis.chapter.micro@v1",
    load: () => require("../prompts/bookAnalysis/bookAnalysisChapter.prompts").bookAnalysisChapterMicroPrompt as UnknownPromptAsset,
  },
  {
    key: "bookAnalysis.character.identify@v1",
    load: () => require("../prompts/bookAnalysis/bookAnalysisCharacter.prompts").bookAnalysisCharacterIdentifyPrompt as UnknownPromptAsset,
  },
  {
    key: "bookAnalysis.character.profile@v2",
    load: () => require("../prompts/bookAnalysis/bookAnalysisCharacter.prompts").bookAnalysisCharacterProfilePrompt as UnknownPromptAsset,
  },
  {
    key: "bookAnalysis.character.generate@v2",
    load: () => require("../prompts/bookAnalysis/bookAnalysisCharacter.prompts").bookAnalysisCharacterGeneratePrompt as UnknownPromptAsset,
  },
  {
    key: "bookAnalysis.character.appearance.snapshot@v1",
    load: () => require("../prompts/bookAnalysis/bookAnalysisCharacter.prompts").bookAnalysisCharacterAppearanceSnapshotPrompt as UnknownPromptAsset,
  },
  {
    key: "bookAnalysis.character.appearance.consolidate@v1",
    load: () => require("../prompts/bookAnalysis/bookAnalysisCharacter.prompts").bookAnalysisCharacterAppearanceConsolidatePrompt as UnknownPromptAsset,
  },
  {
    key: "bookAnalysis.character.appearance.merge@v1",
    load: () => require("../prompts/bookAnalysis/bookAnalysisCharacter.prompts").bookAnalysisCharacterAppearanceMergePrompt as UnknownPromptAsset,
  },
  {
    key: "character.base.skeleton@v1",
    load: () => require("../prompts/character/character.prompts").baseCharacterSkeletonPrompt as UnknownPromptAsset,
  },
  {
    key: "character.base.final@v1",
    load: () => require("../prompts/character/character.prompts").baseCharacterFinalPrompt as UnknownPromptAsset,
  },
  {
    key: "character.sync.classify@v1",
    load: () => require("../prompts/character/characterSync.prompts").characterSyncClassificationPrompt as UnknownPromptAsset,
  },
  {
    key: "image.character.prompt_optimize@v1",
    load: () => require("../prompts/image/image.prompts").imageCharacterPromptOptimizePrompt as UnknownPromptAsset,
  },
  {
    key: "image.generation_prompt.assist@v1",
    load: () => require("../prompts/image/image.prompts").imageGenerationPromptAssistPrompt as UnknownPromptAsset,
  },
  {
    key: "image.novel_cover.brief@v1",
    load: () => require("../prompts/image/image.prompts").imageNovelCoverBriefPrompt as UnknownPromptAsset,
  },
  {
    key: "image.novel_cover.prompt_optimize@v1",
    load: () => require("../prompts/image/image.prompts").imageNovelCoverPromptOptimizePrompt as UnknownPromptAsset,
  },
  {
    key: "genre.tree.generate@v1",
    load: () => require("../prompts/genre/genre.prompts").genreTreePrompt as UnknownPromptAsset,
  },
  {
    key: "drama.source.original_bundle@v1",
    load: () => require("../prompts/drama/drama.prompts").dramaOriginalSourcePrompt as UnknownPromptAsset,
  },
  {
    key: "drama.source.text_bundle@v1",
    load: () => require("../prompts/drama/drama.prompts").dramaTextImportSourcePrompt as UnknownPromptAsset,
  },
  {
    key: "drama.track.recommendation@v1",
    load: () => require("../prompts/drama/drama.prompts").dramaTrackRecommendationPrompt as UnknownPromptAsset,
  },
  {
    key: "drama.source.supplement@v1",
    load: () => require("../prompts/drama/drama.prompts").dramaSourceSupplementPrompt as UnknownPromptAsset,
  },
  {
    key: "drama.strategy@v1",
    load: () => require("../prompts/drama/drama.prompts").dramaStrategyPrompt as UnknownPromptAsset,
  },
  {
    key: "drama.episodeOutline@v1",
    load: () => require("../prompts/drama/drama.prompts").dramaEpisodeOutlinePrompt as UnknownPromptAsset,
  },
  {
    key: "drama.episode.script@v1",
    load: () => require("../prompts/drama/drama.prompts").dramaScriptPrompt as UnknownPromptAsset,
  },
  {
    key: "drama.episode.quality@v1",
    load: () => require("../prompts/drama/drama.prompts").dramaQualityPrompt as UnknownPromptAsset,
  },
  {
    key: "drama.episode.compliance@v1",
    load: () => require("../prompts/drama/drama.prompts").dramaCompliancePrompt as UnknownPromptAsset,
  },
  {
    key: "drama.episode.repair@v1",
    load: () => require("../prompts/drama/drama.prompts").dramaRepairPrompt as UnknownPromptAsset,
  },
  {
    key: "drama.storyboard@v1",
    load: () => require("../prompts/drama/drama.prompts").dramaStoryboardPrompt as UnknownPromptAsset,
  },
  {
    key: "drama.video.prompt@v1",
    load: () => require("../prompts/drama/drama.prompts").dramaVideoPromptPrompt as UnknownPromptAsset,
  },
  {
    key: "comic.episodeOutline@v1",
    load: () => require("../prompts/comic/comic.prompts").comicEpisodeOutlinePrompt as UnknownPromptAsset,
  },
  {
    key: "comic.panelScript@v1",
    load: () => require("../prompts/comic/comic.prompts").comicPanelScriptPrompt as UnknownPromptAsset,
  },
  {
    key: "planner.book.plan@v1",
    load: () => require("../prompts/planner/plannerPlan.prompts").plannerBookPlanPrompt as UnknownPromptAsset,
  },
  {
    key: "planner.arc.plan@v1",
    load: () => require("../prompts/planner/plannerPlan.prompts").plannerArcPlanPrompt as UnknownPromptAsset,
  },
  {
    key: "planner.chapter.plan@v4",
    load: () => require("../prompts/planner/plannerPlan.prompts").plannerChapterPlanPrompt as UnknownPromptAsset,
  },
  {
    key: "planner.replan.window_decision@v1",
    load: () => require("../prompts/planner/replanWindowDecision.prompts").replanWindowDecisionPrompt as UnknownPromptAsset,
  },
  {
    key: "rag.contextual_chunk.prefix@v1",
    load: () => require("../prompts/rag/contextualChunk.prompts").ragContextualChunkPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.director.candidates@v2",
    load: () => require("../prompts/novel/directorPlanning.prompts").directorCandidatePromptV2 as UnknownPromptAsset,
  },
  {
    key: "novel.director.candidate_titles@v1",
    load: () => require("../prompts/novel/opening/candidateTitles.prompt").openingCandidateTitlesPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.director.direction_pair@v1",
    load: () => require("../prompts/novel/directorPlanning.prompts").directorDirectionPairPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.director.direction_contrast_audit@v1",
    load: () => require("../prompts/novel/directorPlanning.prompts").directorDirectionContrastAuditPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.director.candidates@v3",
    load: () => require("../prompts/novel/directorPlanning.prompts").directorCandidatePrompt as UnknownPromptAsset,
  },
  {
    key: "novel.director.candidate_patch@v1",
    load: () => require("../prompts/novel/directorPlanning.prompts").directorCandidatePatchPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.director.book_contract@v4",
    load: () => require("../prompts/novel/directorPlanning.prompts").directorBookContractPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.creative_carryover.contract@v2",
    load: () => require("../prompts/novel/creativeCarryoverContract.prompts").creativeCarryoverContractPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.director.blueprint@v1",
    load: () => require("../prompts/novel/directorPlanning.prompts").directorBlueprintPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.director.workspace_analysis@v1",
    load: () => require("../prompts/novel/directorWorkspaceAnalysis.prompts").directorWorkspaceAnalysisPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.director.manual_edit_impact@v1",
    load: () => require("../prompts/novel/directorManualEditImpact.prompts").directorManualEditImpactPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.director.book_edit_agent@v5",
    load: () => require("../prompts/novel/director/bookEditAgent.prompt").bookEditAgentPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.director.book_edit_research@v1",
    load: () => require("../prompts/novel/director/bookEditResearch.prompt").bookEditResearchPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.director.book_opening_agent@v2",
    load: () => require("../prompts/novel/director/bookOpeningAgent.prompt").bookOpeningAgentPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.director.book_opening_agent@v3",
    load: () => require("../prompts/novel/director/bookOpeningAgent.prompt").bookOpeningAgentPromptV3 as UnknownPromptAsset,
  },
  {
    key: "novel.director.book_opening_trial_scene@v1",
    load: () => require("../prompts/novel/director/bookOpeningTrialScene.prompt").bookOpeningTrialScenePrompt as UnknownPromptAsset,
  },
  {
    key: "novel.director.book_goal.organize@v1",
    load: () => require("../prompts/novel/director/bookGoalOrganize.prompt").bookGoalOrganizePrompt as UnknownPromptAsset,
  },
  {
    key: "novel.director.book_ending_options@v3",
    load: () => require("../prompts/novel/director/bookEndingOptions.prompt").bookEndingOptionsPrompt as UnknownPromptAsset,
  },
  {
    key: "director.state_proposal_resolution@v2",
    load: () => require("../prompts/novel/directorStateProposalResolution.prompts").directorStateProposalResolutionPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.story_macro.decomposition@v2",
    load: () => require("../prompts/novel/storyMacro.prompts").storyMacroDecompositionPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.story_macro.field_regeneration@v2",
    load: () => require("../prompts/novel/storyMacro.prompts").storyMacroFieldRegenerationPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.outline.generate@v1",
    load: () => require("../prompts/novel/coreGeneration.prompts").novelOutlinePrompt as UnknownPromptAsset,
  },
  {
    key: "novel.structuredOutline.generate@v1",
    load: () => require("../prompts/novel/coreGeneration.prompts").novelStructuredOutlinePrompt as UnknownPromptAsset,
  },
  {
    key: "novel.structuredOutline.repair@v1",
    load: () => require("../prompts/novel/coreGeneration.prompts").novelStructuredOutlineRepairPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.bible.generate@v1",
    load: () => require("../prompts/novel/coreGeneration.prompts").novelBiblePrompt as UnknownPromptAsset,
  },
  {
    key: "novel.beat.generate@v1",
    load: () => require("../prompts/novel/coreGeneration.prompts").novelBeatPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.chapterHook.generate@v1",
    load: () => require("../prompts/novel/coreGeneration.prompts").novelChapterHookPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.chapter.acceptance_assessment@v25",
    load: () => require("../prompts/novel/chapterAcceptance.prompts").chapterAcceptanceAssessmentPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.chapter.artifact_delta.extract@v10",
    load: () => require("../prompts/novel/chapterArtifactDelta.prompts").chapterArtifactDeltaPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.character.mind.snapshot@v1",
    load: () => require("../prompts/novel/characterMind.prompts").characterMindSnapshotPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.character.influence.options@v1",
    load: () => require("../prompts/novel/characterInfluence.prompts").characterInfluenceOptionsPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.character.dialogue.turn@v1",
    load: () => require("../prompts/novel/characterDialogue.prompts").characterDialogueTurnPrompt as UnknownPromptAsset,
  },
  {
    key: "character.conversation.turn@v2",
    load: () => require("../prompts/character/characterConversation.prompts").characterConversationTurnPrompt as UnknownPromptAsset,
  },
  {
    key: "character.conversation.reply@v1",
    load: () => require("../prompts/character/characterConversation.prompts").characterConversationReplyPrompt as UnknownPromptAsset,
  },
  {
    key: "character.conversation.influence@v1",
    load: () => require("../prompts/character/characterConversation.prompts").characterConversationInfluenceEvalPrompt as UnknownPromptAsset,
  },
  {
    key: "title.generation@v3",
    load: () => require("../prompts/helper/titleGeneration.prompt").titleGenerationPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.volume.strategy@v5",
    load: () => require("../prompts/novel/volume/strategy.prompts").createVolumeStrategyPrompt() as UnknownPromptAsset,
  },
  {
    key: "novel.volume.strategy.critique@v5",
    load: () => require("../prompts/novel/volume/strategy.prompts").volumeStrategyCritiquePrompt as UnknownPromptAsset,
  },
  {
    key: "novel.volume.skeleton@v6",
    load: () => require("../prompts/novel/volume/skeleton.prompts").createVolumeSkeletonPrompt(1) as UnknownPromptAsset,
  },
  {
    key: "novel.volume.beat_sheet@v4",
    load: () => require("../prompts/novel/volume/beatSheet.prompts").volumeBeatSheetPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.volume.chapter_list@v11",
    load: () => require("../prompts/novel/volume/chapterList.prompts").createVolumeChapterListPrompt(1) as UnknownPromptAsset,
  },
  {
    key: "novel.volume.chapter_list@v12",
    load: () => require("../prompts/novel/volume/chapterList.prompts").createVolumeChapterListPrompt({targetChapterCount:1,characterIds:[]}) as UnknownPromptAsset,
  },
  {
    key: "novel.volume.chapter_title_repair@v1",
    load: () => require("../prompts/novel/volume/chapterTitleRepair.prompt").chapterTitleRepairPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.volume.chapter_title_polish@v1",
    load: () => require("../prompts/novel/volume/chapterTitlePolish.prompt").chapterTitlePolishPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.volume.chapter_purpose@v3",
    load: () => require("../prompts/novel/volume/chapterDetail.prompts").volumeChapterPurposePrompt as UnknownPromptAsset,
  },
  {
    key: "novel.volume.chapter_boundary@v1",
    load: () => require("../prompts/novel/volume/chapterDetail.prompts").volumeChapterBoundaryPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.volume.chapter_task_sheet@v6",
    load: () => require("../prompts/novel/volume/chapterDetail.prompts").volumeChapterTaskSheetPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.volume.chapter_execution_contract@v6",
    load: () => require("../prompts/novel/volume/chapterDetail.prompts").volumeChapterExecutionContractPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.volume.chapter_task_sheet_quality@v5",
    load: () => require("../prompts/novel/volume/chapterTaskSheetQuality.prompts").chapterTaskSheetQualityPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.volume.rebalance.adjacent@v1",
    load: () => require("../prompts/novel/volume/rebalance.prompts").volumeRebalancePrompt as UnknownPromptAsset,
  },
  {
    key: "novel.characterDynamics.chapterExtract@v1",
    load: () => require("../prompts/novel/characterDynamics.prompts").chapterDynamicsExtractionPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.characterDynamics.volumeProjection@v3",
    load: () => require("../prompts/novel/characterDynamics.prompts").volumeDynamicsProjectionPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.character_resource.extract_updates@v1",
    load: () => require("../prompts/novel/characterResource.prompts").characterResourceExtractionPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.character.castOptions@v5",
    load: () => require("../prompts/novel/characterPreparation.prompts").characterCastOptionPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.character.castOptions.repair@v3",
    load: () => require("../prompts/novel/characterPreparation.prompts").characterCastOptionRepairPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.character.castOptions.zhNormalize@v2",
    load: () => require("../prompts/novel/characterPreparation.prompts").characterCastOptionNormalizePrompt as UnknownPromptAsset,
  },
  {
    key: "novel.character.castAuto@v4",
    load: () => require("../prompts/novel/characterPreparation.prompts").characterCastAutoPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.character.castAuto.members@v4",
    load: () => require("../prompts/novel/characterPreparation.autoFallback.prompts").characterCastAutoMembersPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.character.castAuto.relations@v2",
    load: () => require("../prompts/novel/characterPreparation.autoFallback.prompts").characterCastAutoRelationsPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.character.castAuto.repair@v3",
    load: () => require("../prompts/novel/characterPreparation.prompts").characterCastAutoRepairPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.character.castAuto.zhNormalize@v2",
    load: () => require("../prompts/novel/characterPreparation.prompts").characterCastAutoNormalizePrompt as UnknownPromptAsset,
  },
  {
    key: "novel.character.supplemental@v4",
    load: () => require("../prompts/novel/characterPreparation.prompts").supplementalCharacterPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.character.supplemental.zhNormalize@v2",
    load: () => require("../prompts/novel/characterPreparation.prompts").supplementalCharacterNormalizePrompt as UnknownPromptAsset,
  },
  {
    key: "novel.character.evolve@v1",
    load: () => require("../prompts/novel/coreCharacter.prompts").characterEvolutionPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.character.visible_profile.complete@v2",
    load: () => require("../prompts/novel/characterVisibleProfile.prompts").characterVisibleProfileCompletionPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.character.worldCheck@v1",
    load: () => require("../prompts/novel/coreCharacter.prompts").characterWorldCheckPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.chapter.summary@v1",
    load: () => require("../prompts/novel/review.prompts").chapterSummaryPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.chapter.writer@v12",
    load: () => require("../prompts/novel/chapterWriter.prompts").chapterWriterPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.chapter.direct_baseline_writer@v1",
    load: () => require("../prompts/novel/directBaselineWriter.prompts").directBaselineWriterPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.timeline.extractor@v1",
    load: () => require("../prompts/novel/timelineExtractor.prompts").timelineExtractorPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.chapter_editor.workspace_diagnosis@v2",
    load: () => require("../prompts/novel/chapterEditor/workspaceDiagnosis.prompts").chapterEditorWorkspaceDiagnosisPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.chapter_editor.user_intent@v1",
    load: () => require("../prompts/novel/chapterEditor/userIntent.prompts").chapterEditorUserIntentPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.chapter_editor.rewrite_candidates@v3",
    load: () => require("../prompts/novel/chapterEditor/rewriteCandidates.prompts").chapterEditorRewriteCandidatesPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.chapter_editor.continue_preview@v1",
    load: () => require("../prompts/novel/chapterEditor/continuePreview.prompts").chapterEditorContinuationPreviewPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.review.chapter@v3",
    load: () => require("../prompts/novel/review.prompts").chapterReviewPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.review.repair@v4",
    load: () => require("../prompts/novel/review.prompts").chapterRepairPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.review.patch@v12",
    load: () => require("../prompts/novel/chapterPatchRepair.prompts").chapterPatchRepairPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.framing.suggest@v1",
    load: () => require("../prompts/novel/framing.prompts").novelFramingSuggestionPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.continuation.rewrite_similarity@v1",
    load: () => require("../prompts/novel/continuation.prompts").novelContinuationRewritePrompt as UnknownPromptAsset,
  },
  {
    key: "novel.draft_optimize.selection@v1",
    load: () => require("../prompts/novel/draftOptimize.prompts").novelDraftOptimizeSelectionPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.draft_optimize.full@v1",
    load: () => require("../prompts/novel/draftOptimize.prompts").novelDraftOptimizeFullPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.production.characters@v2",
    load: () => require("../prompts/novel/production.prompts").novelProductionCharactersPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.create.resource_recommendation@v3",
    load: () => require("../prompts/novel/resourceRecommendation.prompts").novelCreateResourceRecommendationPrompt as UnknownPromptAsset,
  },
  {
    key: "market_radar.platform_digest@v3",
    load: () => require("../prompts/marketRadar/marketRadar.prompts").marketPlatformDigestPrompt as UnknownPromptAsset,
  },
  {
    key: "market_radar.cross_platform_synthesis@v4",
    load: () => require("../prompts/marketRadar/marketRadar.prompts").marketTrendSynthesisPrompt as UnknownPromptAsset,
  },
  {
    key: "market_radar.creative_brief@v3",
    load: () => require("../prompts/marketRadar/marketRadar.prompts").marketCreativeBriefPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.compact_book.structure@v1",
    load: () => require("../prompts/novel/completion/compactBook.prompts").compactBookStructurePrompt as UnknownPromptAsset,
  },
  {
    key: "novel.compact_book.ending_audit@v1",
    load: () => require("../prompts/novel/completion/compactBook.prompts").compactBookEndingAuditPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.director.idea_inspiration@v3",
    load: () => require("../prompts/novel/ideaInspiration.prompts").directorIdeaInspirationPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.director.idea_constellation_options@v4",
    load: () => require("../prompts/novel/ideaConstellation/ideaConstellation.prompts").directorIdeaConstellationOptionsPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.director.idea_constellation_compose@v3",
    load: () => require("../prompts/novel/ideaConstellation/ideaConstellation.prompts").directorIdeaConstellationComposePrompt as UnknownPromptAsset,
  },
  {
    key: "novel.payoff_ledger.outline_sync@v1",
    load: () => require("../prompts/payoff/payoffLedgerSync.prompts").outlinePayoffLedgerSyncPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.payoff_ledger.sync@v8",
    load: () => require("../prompts/payoff/payoffLedgerSync.prompts").payoffLedgerSyncPrompt as UnknownPromptAsset,
  },
  {
    key: "state.snapshot.extract@v4",
    load: () => require("../prompts/state/state.prompts").stateSnapshotPrompt as UnknownPromptAsset,
  },
  {
    key: "storyMode.tree.generate@v1",
    load: () => require("../prompts/storyMode/storyMode.prompts").storyModeTreePrompt as UnknownPromptAsset,
  },
  {
    key: "storyMode.child.generate@v1",
    load: () => require("../prompts/storyMode/storyMode.prompts").storyModeChildPrompt as UnknownPromptAsset,
  },
  {
    key: "storyMode.expansion.recommend@v1",
    load: () => require("../prompts/storyMode/storyMode.prompts").storyModeExpansionPrompt as UnknownPromptAsset,
  },
  {
    key: "storyWorldSlice.generate@v1",
    load: () => require("../prompts/storyWorldSlice/storyWorldSlice.prompts").storyWorldSlicePrompt as UnknownPromptAsset,
  },
  {
    key: "style.detection@v10",
    load: () => require("../prompts/style/style.prompts").styleDetectionPrompt as UnknownPromptAsset,
  },
  {
    key: "style.recommendation@v1",
    load: () => require("../prompts/style/style.prompts").styleRecommendationPrompt as UnknownPromptAsset,
  },
  {
    key: "style.generate@v2",
    load: () => require("../prompts/style/style.prompts").styleGenerationPrompt as UnknownPromptAsset,
  },
  {
    key: "style.rewrite@v4",
    load: () => require("../prompts/style/style.prompts").styleRewritePrompt as UnknownPromptAsset,
  },
  {
    key: "style.anti_ai_rule.draft@v1",
    load: () => require("../prompts/style/style.prompts").antiAiRuleAiDraftPrompt as UnknownPromptAsset,
  },
    {
      key: "style.profile.extract@v2",
      load: () => require("../prompts/style/style.prompts").styleProfileExtractionPrompt as UnknownPromptAsset,
    },
    {
      key: "style.profile.from_book_analysis@v4",
      load: () => require("../prompts/style/style.prompts").styleProfileFromBookAnalysisPrompt as UnknownPromptAsset,
    },
    {
      key: "style.profile.from_brief@v3",
      load: () => require("../prompts/style/style.prompts").styleProfileFromBriefPrompt as UnknownPromptAsset,
    },
    {
      key: "style.profile.metadata@v1",
      load: () => require("../prompts/style/style.prompts").styleProfileMetadataPrompt as UnknownPromptAsset,
    },
    {
      key: "style.profile.select_anti_ai@v1",
      load: () => require("../prompts/style/style.prompts").styleProfileAntiAiSelectionPrompt as UnknownPromptAsset,
    },
    {
      key: "style.profile.sanitize_for_generation@v1",
      load: () => require("../prompts/style/style.prompts").styleProfileSanitizeForGenerationPrompt as UnknownPromptAsset,
    },
    {
      key: "writingFormula.extract.stream@v1",
      load: () => require("../prompts/writingFormula/writingFormulaStream.prompts").writingFormulaExtractStreamPrompt as UnknownPromptAsset,
    },
    {
      key: "writingFormula.apply.rewrite.stream@v1",
      load: () => require("../prompts/writingFormula/writingFormulaStream.prompts").writingFormulaApplyRewriteStreamPrompt as UnknownPromptAsset,
    },
    {
      key: "writingFormula.apply.generate.stream@v1",
      load: () => require("../prompts/writingFormula/writingFormulaStream.prompts").writingFormulaApplyGenerateStreamPrompt as UnknownPromptAsset,
    },
    {
      key: "world.reference.inspiration@v2",
    load: () => require("../prompts/world/world.prompts").worldReferenceInspirationPrompt as UnknownPromptAsset,
  },
  {
    key: "world.draft.generate@v1",
    load: () => require("../prompts/world/worldDraft.prompts").worldDraftGenerationPrompt as UnknownPromptAsset,
  },
  {
    key: "world.skeleton.generate@v3",
    load: () => require("../prompts/world/worldDraft.prompts").worldSkeletonGenerationPrompt as UnknownPromptAsset,
  },
  {
    key: "world.draft.refine@v1",
    load: () => require("../prompts/world/worldDraft.prompts").worldDraftRefinePrompt as UnknownPromptAsset,
  },
  {
    key: "world.draft.refine_alternatives@v1",
    load: () => require("../prompts/world/worldDraft.prompts").worldDraftRefineAlternativesPrompt as UnknownPromptAsset,
  },
  {
    key: "world.inspiration.concept_card@v2",
    load: () => require("../prompts/world/world.prompts").worldInspirationConceptCardPrompt as UnknownPromptAsset,
  },
  {
    key: "world.inspiration.localize_concept_card@v1",
    load: () => require("../prompts/world/world.prompts").worldInspirationConceptCardLocalizationPrompt as UnknownPromptAsset,
  },
  {
    key: "world.property_options.generate@v2",
    load: () => require("../prompts/world/world.prompts").worldPropertyOptionsPrompt as UnknownPromptAsset,
  },
  {
    key: "world.deepening.questions@v1",
    load: () => require("../prompts/world/world.prompts").worldDeepeningQuestionsPrompt as UnknownPromptAsset,
  },
  {
    key: "world.deepening.integrate_answers@v2",
    load: () => require("../prompts/world/deepening/answerIntegration.prompts").worldAnswerIntegrationPrompt as UnknownPromptAsset,
  },
  {
    key: "world.consistency.check@v1",
    load: () => require("../prompts/world/world.prompts").worldConsistencyPrompt as UnknownPromptAsset,
  },
  {
    key: "world.layer.generate@v1",
    load: () => require("../prompts/world/world.prompts").worldLayerGenerationPrompt as UnknownPromptAsset,
  },
  {
    key: "world.layer.localize@v1",
    load: () => require("../prompts/world/world.prompts").worldLayerLocalizationPrompt as UnknownPromptAsset,
  },
  {
    key: "world.import.extract@v1",
    load: () => require("../prompts/world/world.prompts").worldImportExtractionPrompt as UnknownPromptAsset,
  },
  {
    key: "world.visualization.generate@v1",
    load: () => require("../prompts/world/world.prompts").worldVisualizationPrompt as UnknownPromptAsset,
  },
  {
    key: "world.map.layout@v1",
    load: () => require("../prompts/world/worldMapLayout.prompts").worldMapLayoutPrompt as UnknownPromptAsset,
  },
  {
    key: "world.structure.backfill@v1",
    load: () => require("../prompts/world/world.prompts").worldStructureBackfillPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.world.generate_from_theme@v2",
    load: () => require("../prompts/world/world.prompts").novelThemeWorldGenerationPrompt as UnknownPromptAsset,
  },
  {
    key: "world.structure.generate@v1",
    load: () => require("../prompts/world/world.prompts").worldStructureSectionPrompt as UnknownPromptAsset,
  },
  {
    key: "world.axioms.suggest@v1",
    load: () => require("../prompts/world/world.prompts").worldAxiomSuggestionPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.reader.chapter_cold_read@v1",
    load: () => require("../prompts/novel/reader/independentReader.prompts").independentReaderChapterPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.reader.curve_diagnosis@v1",
    load: () => require("../prompts/novel/reader/independentReader.prompts").readingCurveDiagnosisPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.author.preference_extract@v2",
    load: () => require("../prompts/novel/personalization/authorPreference.prompts").authorPreferenceExtractPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.review.focused_plan@v1",
    load: () => require("../prompts/novel/review/manuscriptReview.prompts").focusedReviewPlanPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.review.focused_chapter_evidence@v1",
    load: () => require("../prompts/novel/review/manuscriptReview.prompts").focusedChapterEvidencePrompt as UnknownPromptAsset,
  },
  {
    key: "novel.review.focused_cross_chapter_synthesis@v1",
    load: () => require("../prompts/novel/review/manuscriptReview.prompts").focusedCrossChapterSynthesisPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.review.checkup_chapter_signals@v1",
    load: () => require("../prompts/novel/review/manuscriptReview.prompts").checkupChapterSignalsPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.review.full_book_checkup_summary@v1",
    load: () => require("../prompts/novel/review/manuscriptReview.prompts").fullBookCheckupSummaryPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.review.checkup_candidate_preview@v1",
    load: () => require("../prompts/novel/review/manuscriptReview.prompts").reviewCandidatePreviewPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.learning.comparative_study@v1",
    load: () => require("../prompts/novel/learning/bookLearning.prompts").comparativeStudyPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.learning.post_revision_recheck@v1",
    load: () => require("../prompts/novel/learning/bookLearning.prompts").postRevisionRecheckPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.editing.second_draft_plan@v1",
    load: () => require("../prompts/novel/editing/secondDraft.prompts").secondDraftPlanPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.editing.safe_chapter_rewrite@v1",
    load: () => require("../prompts/novel/editing/safeChapterRewrite.prompts").safeChapterRewritePrompt as UnknownPromptAsset,
  },
  {
    key: "novel.editing.issue_semantic_verify@v1",
    load: () => require("../prompts/novel/editing/issueSemanticVerify.prompts").issueSemanticVerifyPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.director.adaptive_window_strategy@v1",
    load: () => require("../prompts/novel/director/adaptiveStrategy.prompts").adaptiveWindowStrategyPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.branching.later_clues@v1",
    load: () => require("../prompts/novel/branching/laterClues.prompts").laterCluesPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.branching.model_recommendation@v1",
    load: () => require("../prompts/novel/branching/modelRecommendation.prompts").modelRecommendationPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.branching.audition_scene@v2",
    load: () => require("../prompts/novel/branching/modelAudition.prompts").auditionScenePrompt as UnknownPromptAsset,
  },
  {
    key: "novel.branching.explore_routes@v1",
    load: () => require("../prompts/novel/branching/storyBranching.prompts").storyBranchExplorePrompt as UnknownPromptAsset,
  },
  {
    key: "novel.agency.character_turn@v1",
    load: () => require("../prompts/novel/agency/characterAgency.prompts").characterAgencyTurnPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.context.prose_query_expand@v1",
    load: () => require("../prompts/novel/context/historicalContext.prompts").proseQueryExpandPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.context.active_prose_lookup@v1",
    load: () => require("../prompts/novel/context/activeProseLookup.prompts").activeProseLookupPrompt as UnknownPromptAsset,
  },
  {
    key: "novel.context.change_impact_causal@v1",
    load: () => require("../prompts/novel/context/historicalContext.prompts").changeImpactCausalPrompt as UnknownPromptAsset,
  },
];
