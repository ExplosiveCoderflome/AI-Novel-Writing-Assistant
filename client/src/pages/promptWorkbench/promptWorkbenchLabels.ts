import type { NovelMaterialImportance, PromptCatalogItem } from "@/api/promptWorkbench";
import { i18n as uiI18n } from "../../i18n/index.ts";


export const LOCKED_FIELD_LABELS: Record<string, string> = {
  get outputSchema(){return uiI18n.t("presentation.outputFormat", {ns: "promptWorkbench"});},
  get postValidate(){return uiI18n.t("presentation.outputValidation", {ns: "promptWorkbench"});},
  get postValidateFailureRecovery(){return uiI18n.t("presentation.validationRecovery", {ns: "promptWorkbench"});},
  get semanticRetryPolicy(){return uiI18n.t("presentation.semanticRetryPolicy", {ns: "promptWorkbench"});},
  get taskType(){return uiI18n.t("presentation.taskType", {ns: "promptWorkbench"});},
  get mode(){return uiI18n.t("presentation.outputMode", {ns: "promptWorkbench"});},
  get contextPolicy(){return uiI18n.t("presentation.contextPolicy", {ns: "promptWorkbench"});},
  get toolCatalog(){return uiI18n.t("presentation.toolCatalog", {ns: "promptWorkbench"});},
  get approvalBoundary(){return uiI18n.t("presentation.approvalBoundary", {ns: "promptWorkbench"});},
};

export const SLOT_KIND_LABELS: Record<string, string> = {
  get replace(){return uiI18n.t("presentation.replace", {ns: "promptWorkbench"});},
  get append(){return uiI18n.t("presentation.appendConstraints", {ns: "promptWorkbench"});},
  get choice(){return uiI18n.t("presentation.choice", {ns: "promptWorkbench"});},
  get toggle(){return uiI18n.t("presentation.toggle", {ns: "promptWorkbench"});},
  get token(){return uiI18n.t("presentation.inlineValue", {ns: "promptWorkbench"});},
};

export const CONTEXT_GROUP_LABELS: Record<string, string> = {
  get book_contract(){return uiI18n.t("presentation.bookContract", {ns: "promptWorkbench"});},
  get chapter_boundary(){return uiI18n.t("presentation.chapterBoundaries", {ns: "promptWorkbench"});},
  get chapter_mission(){return uiI18n.t("presentation.chapterMission", {ns: "promptWorkbench"});},
  get character_dynamics(){return uiI18n.t("presentation.characterRelationshipDynamics", {ns: "promptWorkbench"});},
  get character_hard_facts(){return uiI18n.t("presentation.establishedCharacterFacts", {ns: "promptWorkbench"});},
  get character_resource_context(){return uiI18n.t("presentation.characterResourceState", {ns: "promptWorkbench"});},
  get continuation_constraints(){return uiI18n.t("presentation.continuationConstraints", {ns: "promptWorkbench"});},
  get adaptation_carryover(){return uiI18n.t("presentation.adaptationCarryover", {ns: "promptWorkbench"});},
  get custom_slot(){return uiI18n.t("presentation.customConstraints", {ns: "promptWorkbench"});},
  get historical_issues(){return uiI18n.t("presentation.previousReviewIssues", {ns: "promptWorkbench"});},
  get incremental_round_context(){return uiI18n.t("presentation.incrementalGenerationRound", {ns: "promptWorkbench"});},
  get local_state(){return uiI18n.t("presentation.currentSituation", {ns: "promptWorkbench"});},
  get narrative_progress_hint(){return uiI18n.t("presentation.narrativeProgressHint", {ns: "promptWorkbench"});},
  get obligation_contract(){return uiI18n.t("presentation.obligationContract", {ns: "promptWorkbench"});},
  get open_conflicts(){return uiI18n.t("presentation.unresolvedConflicts", {ns: "promptWorkbench"});},
  get opening_constraints(){return uiI18n.t("presentation.openingConstraints", {ns: "promptWorkbench"});},
  get participant_subset(){return uiI18n.t("presentation.participatingCharacters", {ns: "promptWorkbench"});},
  get payoff_directives(){return uiI18n.t("presentation.foreshadowingDirectives", {ns: "promptWorkbench"});},
  get payoff_ledger(){return uiI18n.t("presentation.foreshadowingLedger", {ns: "promptWorkbench"});},
  get previous_chapter_hook(){return uiI18n.t("presentation.previousChapterHook", {ns: "promptWorkbench"});},
  get previous_chapter_tail(){return uiI18n.t("presentation.previousChapterEnding", {ns: "promptWorkbench"});},
  get rag_context(){return uiI18n.t("presentation.retrievedReferences", {ns: "promptWorkbench"});},
  get recent_chapters(){return uiI18n.t("presentation.recentChapterSummaries", {ns: "promptWorkbench"});},
  get repair_boundaries(){return uiI18n.t("presentation.repairBoundaries", {ns: "promptWorkbench"});},
  get repair_issues(){return uiI18n.t("presentation.repairIssueList", {ns: "promptWorkbench"});},
  get state_goal(){return uiI18n.t("presentation.stateAndGoals", {ns: "promptWorkbench"});},
  get story_macro(){return uiI18n.t("presentation.storyArchitecture", {ns: "promptWorkbench"});},
  get structure_obligations(){return uiI18n.t("presentation.structuralObligations", {ns: "promptWorkbench"});},
  get style_contract(){return uiI18n.t("presentation.styleContract", {ns: "promptWorkbench"});},
  get timeline_context(){return uiI18n.t("presentation.timeline", {ns: "promptWorkbench"});},
  get volume_window(){return uiI18n.t("presentation.volumeProgress", {ns: "promptWorkbench"});},
  get world_rules(){return uiI18n.t("presentation.worldRules", {ns: "promptWorkbench"});},
  get world_slice(){return uiI18n.t("presentation.worldExcerpt", {ns: "promptWorkbench"});},
};

export const SOURCE_TYPE_LABELS: Record<string, string> = {
  get novel(){return uiI18n.t("presentation.novel", {ns: "promptWorkbench"});},
  get chapter(){return uiI18n.t("presentation.chapter", {ns: "promptWorkbench"});},
  get plan(){return uiI18n.t("presentation.plan", {ns: "promptWorkbench"});},
  get state(){return uiI18n.t("presentation.state", {ns: "promptWorkbench"});},
  get character(){return uiI18n.t("presentation.character", {ns: "promptWorkbench"});},
  get world(){return uiI18n.t("presentation.worldbuilding", {ns: "promptWorkbench"});},
  get style(){return uiI18n.t("presentation.style", {ns: "promptWorkbench"});},
  get audit(){return uiI18n.t("presentation.review", {ns: "promptWorkbench"});},
  get task(){return uiI18n.t("presentation.task", {ns: "promptWorkbench"});},
};

export const MESSAGE_ROLE_LABELS: Record<string, string> = {
  get system(){return uiI18n.t("presentation.system", {ns: "promptWorkbench"});},
  get human(){return uiI18n.t("presentation.user", {ns: "promptWorkbench"});},
  get assistant(){return uiI18n.t("presentation.model", {ns: "promptWorkbench"});},
  get ai(){return uiI18n.t("presentation.model", {ns: "promptWorkbench"});},
};

export const TASK_TYPE_LABELS: Record<string, string> = {
  get writer(){return uiI18n.t("presentation.writing", {ns: "promptWorkbench"});},
  get light_review(){return uiI18n.t("presentation.lightReview", {ns: "promptWorkbench"});},
  get critical_review(){return uiI18n.t("presentation.fullReview", {ns: "promptWorkbench"});},
  get repair(){return uiI18n.t("presentation.repair", {ns: "promptWorkbench"});},
  get summary(){return uiI18n.t("presentation.summary", {ns: "promptWorkbench"});},
  get planning(){return uiI18n.t("presentation.planning", {ns: "promptWorkbench"});},
  get translation(){return uiI18n.t("presentation.translation", {ns: "promptWorkbench"});},
  get analysis(){return uiI18n.t("presentation.analysis", {ns: "promptWorkbench"});},
  get classification(){return uiI18n.t("presentation.classification", {ns: "promptWorkbench"});},
};

export const OUTPUT_TYPE_LABELS: Record<string, string> = {
  get structured(){return uiI18n.t("presentation.structuredOutput", {ns: "promptWorkbench"});},
  get text(){return uiI18n.t("presentation.textOutput", {ns: "promptWorkbench"});},
};

export const ENTRYPOINT_OPTIONS = [
  { value: "creative_hub", get label(){return uiI18n.t("presentation.creativeHub", {ns: "promptWorkbench"});} },
  { value: "auto_director", get label(){return uiI18n.t("presentation.autoDirector", {ns: "promptWorkbench"});} },
  { value: "chapter_pipeline", get label(){return uiI18n.t("presentation.chapterPipeline", {ns: "promptWorkbench"});} },
  { value: "manual_test", get label(){return uiI18n.t("presentation.manualTest", {ns: "promptWorkbench"});} },
];

export const MANAGEMENT_STATUS_LABELS: Record<PromptCatalogItem["managementStatus"], string> = {
  get complete(){return uiI18n.t("presentation.metadataComplete", {ns: "promptWorkbench"});},
  get missing_context_requirements(){return uiI18n.t("presentation.contextRequirementsMissing", {ns: "promptWorkbench"});},
  get missing_slots(){return uiI18n.t("presentation.fieldDeclarationsMissing", {ns: "promptWorkbench"});},
  get missing_advanced_template(){return uiI18n.t("presentation.advancedTemplateMissing", {ns: "promptWorkbench"});},
};

export const MATERIAL_IMPORTANCE_LABELS: Record<NovelMaterialImportance, string> = {
  get must(){return uiI18n.t("presentation.required", {ns: "promptWorkbench"});},
  get high(){return uiI18n.t("presentation.important", {ns: "promptWorkbench"});},
  get medium(){return uiI18n.t("presentation.supporting", {ns: "promptWorkbench"});},
  get low(){return uiI18n.t("presentation.reference", {ns: "promptWorkbench"});},
};

export const CONTEXT_STATUS_LABELS = {
  get selected(){return uiI18n.t("presentation.included", {ns: "promptWorkbench"});},
  get dropped(){return uiI18n.t("presentation.trimmed", {ns: "promptWorkbench"});},
  get summarized(){return uiI18n.t("presentation.summarized", {ns: "promptWorkbench"});},
  get available(){return uiI18n.t("presentation.available", {ns: "promptWorkbench"});},
} as const;

export const LOCKED_CONTEXT_GROUPS = new Set([
  "chapter_mission",
  "character_hard_facts",
  "obligation_contract",
  "style_contract",
  "local_state",
  "timeline_context",
  "previous_chapter_hook",
  "volume_window",
  "participant_subset",
]);

export function statusBadgeVariant(status: PromptCatalogItem["managementStatus"]) {
  return status === "complete" ? "default" : "secondary";
}

export function capabilityLabels(prompt: PromptCatalogItem): string[] {
  return [
    prompt.capabilities.hasOutputSchema ? "Schema" : null,
    prompt.capabilities.hasPostValidate ? "PostValidate" : null,
    prompt.capabilities.hasSemanticRetryPolicy ? "SemanticRetry" : null,
    prompt.capabilities.hasRepairPolicy ? "Repair" : null,
    prompt.capabilities.hasStructuredOutputHint ? "OutputHint" : null,
    prompt.capabilities.supportsAdvancedTemplate ? uiI18n.t("presentation.advancedTemplate", {ns: "promptWorkbench"}) : null,
  ].filter(Boolean) as string[];
}
