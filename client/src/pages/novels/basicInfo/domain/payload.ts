import { NOVEL_TITLE_MAX_LENGTH } from "@ai-novel/shared/types/novel";
import { formatCommercialTagsInput, normalizeCommercialTags } from "@ai-novel/shared/types/novelFraming";
import type { NovelCreateResourceRecommendation } from "@ai-novel/shared/types/novelResourceRecommendation";
import type { NovelBasicFormState } from "./form.ts";

export function buildNovelCreatePayload(basicForm: NovelBasicFormState) {
  const commercialTags = normalizeCommercialTags(basicForm.commercialTagsText);
  return {
    title: basicForm.title.trim(),
    penName: basicForm.penName.trim() || undefined,
    description: basicForm.description.trim() || undefined,
    targetAudience: basicForm.targetAudience.trim() || undefined,
    bookSellingPoint: basicForm.bookSellingPoint.trim() || undefined,
    competingFeel: basicForm.competingFeel.trim() || undefined,
    first30ChapterPromise: basicForm.first30ChapterPromise.trim() || undefined,
    commercialTags: commercialTags.length > 0 ? commercialTags : undefined,
    genreId: basicForm.genreId || undefined,
    primaryStoryModeId: basicForm.primaryStoryModeId || undefined,
    secondaryStoryModeId: basicForm.secondaryStoryModeId || null,
    powerSystemPreference: "none" as const,
    worldId: basicForm.worldId || undefined,
    writingLanguage: basicForm.writingLanguage,
    writingMode: basicForm.writingMode,
    writingPlatformPreference: basicForm.writingPlatformPreference,
    projectMode: basicForm.projectMode,
    narrativePov: basicForm.narrativePov,
    pacePreference: basicForm.pacePreference,
    styleTone: basicForm.styleTone.trim() || undefined,
    emotionIntensity: basicForm.emotionIntensity,
    aiFreedom: basicForm.aiFreedom,
    promptConstraintMode: basicForm.promptConstraintMode,
    postGenerationStyleReviewEnabled: basicForm.postGenerationStyleReviewEnabled,
    defaultChapterLength: basicForm.defaultChapterLength,
    estimatedChapterCount: basicForm.estimatedChapterCount,
    projectStatus: basicForm.projectStatus,
    storylineStatus: basicForm.storylineStatus,
    outlineStatus: basicForm.outlineStatus,
    resourceReadyScore: basicForm.resourceReadyScore ?? undefined,
    sourceNovelId: basicForm.writingMode === "continuation" && basicForm.continuationSourceType === "novel"
      ? (basicForm.sourceNovelId || undefined)
      : undefined,
    sourceKnowledgeDocumentId: basicForm.writingMode === "continuation" && basicForm.continuationSourceType === "knowledge_document"
      ? (basicForm.sourceKnowledgeDocumentId || undefined)
      : undefined,
    continuationBookAnalysisId: basicForm.writingMode === "continuation"
      && (
        (basicForm.continuationSourceType === "novel" && Boolean(basicForm.sourceNovelId))
        || (basicForm.continuationSourceType === "knowledge_document" && Boolean(basicForm.sourceKnowledgeDocumentId))
      )
      ? (basicForm.continuationBookAnalysisId || undefined)
      : undefined,
    continuationBookAnalysisSections:
      basicForm.writingMode === "continuation"
        && (
          (basicForm.continuationSourceType === "novel" && Boolean(basicForm.sourceNovelId))
          || (basicForm.continuationSourceType === "knowledge_document" && Boolean(basicForm.sourceKnowledgeDocumentId))
        )
        && basicForm.continuationBookAnalysisId
        ? (basicForm.continuationBookAnalysisSections.length > 0 ? basicForm.continuationBookAnalysisSections : undefined)
        : undefined,
    referenceBookAnalysisId:
      basicForm.writingMode === "original" ? (basicForm.referenceBookAnalysisId || undefined) : undefined,
    referenceBookAnalysisSections:
      basicForm.writingMode === "original" && basicForm.referenceBookAnalysisId
        ? (basicForm.referenceBookAnalysisSections.length > 0 ? basicForm.referenceBookAnalysisSections : undefined)
        : undefined,
  };
}

export function buildNovelUpdatePayload(basicForm: NovelBasicFormState, initialTitle?: string) {
  const commercialTags = normalizeCommercialTags(basicForm.commercialTagsText);
  const omitUnchangedLegacyTitle = typeof initialTitle === "string"
    && basicForm.title.trim() === initialTitle.trim()
    && basicForm.title.trim().length > NOVEL_TITLE_MAX_LENGTH;
  return {
    ...(omitUnchangedLegacyTitle ? {} : { title: basicForm.title }),
    penName: basicForm.penName.trim() || null,
    description: basicForm.description,
    targetAudience: basicForm.targetAudience.trim() || null,
    bookSellingPoint: basicForm.bookSellingPoint.trim() || null,
    competingFeel: basicForm.competingFeel.trim() || null,
    first30ChapterPromise: basicForm.first30ChapterPromise.trim() || null,
    commercialTags: commercialTags.length > 0 ? commercialTags : null,
    genreId: basicForm.genreId || null,
    primaryStoryModeId: basicForm.primaryStoryModeId || null,
    secondaryStoryModeId: basicForm.secondaryStoryModeId || null,
    worldId: basicForm.worldId || null,
    status: basicForm.status,
    writingLanguage: basicForm.writingLanguage,
    writingMode: basicForm.writingMode,
    projectMode: basicForm.projectMode,
    narrativePov: basicForm.narrativePov,
    pacePreference: basicForm.pacePreference,
    styleTone: basicForm.styleTone || null,
    emotionIntensity: basicForm.emotionIntensity,
    aiFreedom: basicForm.aiFreedom,
    promptConstraintMode: basicForm.promptConstraintMode,
    postGenerationStyleReviewEnabled: basicForm.postGenerationStyleReviewEnabled,
    defaultChapterLength: basicForm.defaultChapterLength,
    estimatedChapterCount: basicForm.estimatedChapterCount,
    projectStatus: basicForm.projectStatus,
    storylineStatus: basicForm.storylineStatus,
    outlineStatus: basicForm.outlineStatus,
    resourceReadyScore: basicForm.resourceReadyScore,
    sourceNovelId: basicForm.writingMode === "continuation" && basicForm.continuationSourceType === "novel"
      ? (basicForm.sourceNovelId || null)
      : null,
    sourceKnowledgeDocumentId: basicForm.writingMode === "continuation" && basicForm.continuationSourceType === "knowledge_document"
      ? (basicForm.sourceKnowledgeDocumentId || null)
      : null,
    continuationBookAnalysisId: basicForm.writingMode === "continuation"
      && (
        (basicForm.continuationSourceType === "novel" && Boolean(basicForm.sourceNovelId))
        || (basicForm.continuationSourceType === "knowledge_document" && Boolean(basicForm.sourceKnowledgeDocumentId))
      )
      ? (basicForm.continuationBookAnalysisId || null)
      : null,
    continuationBookAnalysisSections:
      basicForm.writingMode === "continuation"
        && (
          (basicForm.continuationSourceType === "novel" && Boolean(basicForm.sourceNovelId))
          || (basicForm.continuationSourceType === "knowledge_document" && Boolean(basicForm.sourceKnowledgeDocumentId))
        )
        && basicForm.continuationBookAnalysisId
        ? (basicForm.continuationBookAnalysisSections.length > 0 ? basicForm.continuationBookAnalysisSections : null)
        : null,
    referenceBookAnalysisId:
      basicForm.writingMode === "original" ? (basicForm.referenceBookAnalysisId || null) : null,
    referenceBookAnalysisSections:
      basicForm.writingMode === "original" && basicForm.referenceBookAnalysisId
        ? (basicForm.referenceBookAnalysisSections.length > 0 ? basicForm.referenceBookAnalysisSections : null)
        : null,
  };
}

export { formatCommercialTagsInput };

export function matchesAppliedResourceRecommendation(
  basicForm: Pick<NovelBasicFormState, "genreId" | "primaryStoryModeId" | "secondaryStoryModeId" | "powerSystemPreference">,
  recommendation: NovelCreateResourceRecommendation | null | undefined,
): boolean {
  if (!recommendation) return false;
  if (
    basicForm.genreId !== recommendation.genre.id
    || basicForm.primaryStoryModeId !== recommendation.primaryStoryMode.id
    || basicForm.secondaryStoryModeId !== (recommendation.secondaryStoryMode?.id ?? "")
  ) {
    return false;
  }
  if (recommendation.powerSystem?.mode) {
    return basicForm.powerSystemPreference === recommendation.powerSystem.mode;
  }
  return true;
}

/** Build the manual creation request while keeping model selection out of the saved form. */
export function buildManualNovelCreatePayload(
  basicForm: NovelBasicFormState,
  manualWorkflowTaskId: string,
  selection: { provider?: string; model?: string; temperature?: number },
  resourceRecommendation?: NovelCreateResourceRecommendation | null,
) {
  const basePayload = buildNovelCreatePayload(basicForm);
  const effectivePowerSystemPreference = basicForm.powerSystemPreference !== "ai_recommend"
    ? basicForm.powerSystemPreference
    : (resourceRecommendation?.powerSystem?.mode ?? basePayload.powerSystemPreference);
  return {
    ...basePayload,
    powerSystemPreference: effectivePowerSystemPreference,
    ...(resourceRecommendation ? { resourceRecommendation } : {}),
    manualWorkflowTaskId,
    provider: selection.provider?.trim() || undefined,
    model: selection.model?.trim() || undefined,
    temperature: selection.temperature,
    entrypoint: "novel_create",
  };
}
