import type { LLMProvider } from "@ai-novel/shared/types/llm";
import { normalizeCommercialTags } from "@ai-novel/shared/types/novelFraming";
import type { DirectorRunMode, DirectorWorldSetupMode } from "@ai-novel/shared/types/novelDirector";
import type { CreativeCarryoverContract } from "@ai-novel/shared/types/creativeCarryoverContract";
import { authorEstimatedChapterCount, type NovelBasicFormState } from "../novelBasicInfo.shared.ts";

export interface DirectorRunModeOption {
  value: DirectorRunMode;
  label: string;
  description: string;
  recommended?: boolean;
  recommendation?: string;
}

export const RUN_MODE_OPTIONS: DirectorRunModeOption[] = [
  {
    value: "stage_review",
    label: "逐阶段确认",
    description: "与 AI 讨论每一阶段的结果，确认后再继续。",
  },
  {
    value: "auto_to_ready",
    label: "先完成导演准备",
    description: "AI 会准备书级规划、角色、卷章安排和章节执行资源，完成后停在导演台，由你指定写作章节范围与推进方式。",
    recommended: true,
    recommendation: "正文不会提前生成，准备完成后再决定如何生产整本书。",
  },
];

export const DEFAULT_VISIBLE_RUN_MODE: DirectorRunMode = "auto_to_ready";

export interface AutoDirectorRequestLlmOptions {
  provider: LLMProvider;
  model: string;
  temperature?: number;
}

export function buildInitialIdea(basicForm: NovelBasicFormState): string {
  const lines = [
    basicForm.description.trim(),
    basicForm.title.trim() ? `我想写一本暂名为《${basicForm.title.trim()}》的小说。` : "",
    basicForm.styleTone.trim() ? `文风希望偏 ${basicForm.styleTone.trim()}。` : "",
  ].filter(Boolean);
  return lines.join("\n");
}

export function buildAutoDirectorRequestPayload(
  basicForm: NovelBasicFormState,
  idea: string,
  llm: AutoDirectorRequestLlmOptions,
  runMode: DirectorRunMode,
  workflowTaskId?: string,
  options?: {
    styleProfileId?: string;
    worldSetupMode?: DirectorWorldSetupMode;
    marketBriefId?: string;
    creativeCarryoverContract?: CreativeCarryoverContract | null;
  },
) {
  const commercialTags = normalizeCommercialTags(basicForm.commercialTagsText);
  const continuationBookAnalysisId = basicForm.continuationBookAnalysisId.trim() || null;
  const referenceBookAnalysisId = basicForm.referenceBookAnalysisId.trim() || null;
  const hasAnyAnalysisSource = Boolean(continuationBookAnalysisId || referenceBookAnalysisId);
  const creativeCarryoverContract = options?.creativeCarryoverContract !== undefined
    ? options.creativeCarryoverContract
    : hasAnyAnalysisSource
      ? undefined
      : null;
  const referenceClosenessMode = referenceBookAnalysisId
    ? options?.creativeCarryoverContract?.closenessMode
    : null;
  return {
    idea: idea.trim(),
    workflowTaskId: workflowTaskId || undefined,
    marketBriefId: options?.marketBriefId?.trim() || undefined,
    title: basicForm.title.trim() || undefined,
    description: basicForm.description.trim() || undefined,
    targetAudience: basicForm.targetAudience.trim() || undefined,
    bookSellingPoint: basicForm.bookSellingPoint.trim() || undefined,
    competingFeel: basicForm.competingFeel.trim() || undefined,
    first30ChapterPromise: basicForm.first30ChapterPromise.trim() || undefined,
    commercialTags: commercialTags.length > 0 ? commercialTags : undefined,
    genreId: basicForm.genreId || undefined,
    primaryStoryModeId: basicForm.primaryStoryModeId || undefined,
    secondaryStoryModeId: basicForm.secondaryStoryModeId || undefined,
    worldId: basicForm.worldId || undefined,
    worldSetupMode: basicForm.worldId ? undefined : options?.worldSetupMode ?? "auto_generate",
    writingLanguage: basicForm.writingLanguage,
    writingMode: basicForm.writingMode,
    projectMode: basicForm.projectMode,
    readerChannelPreference: basicForm.readerChannelPreference,
    powerSystemPreference: basicForm.powerSystemPreference,
    writingPlatformPreference: basicForm.writingPlatformPreference,
    narrativePov: basicForm.narrativePov,
    pacePreference: basicForm.pacePreference,
    styleTone: basicForm.styleTone.trim() || undefined,
    styleProfileId: options?.styleProfileId?.trim() || undefined,
    emotionIntensity: basicForm.emotionIntensity,
    aiFreedom: basicForm.aiFreedom,
    postGenerationStyleReviewEnabled: basicForm.postGenerationStyleReviewEnabled,
    defaultChapterLength: basicForm.defaultChapterLength,
    userPreferredVolumeCount: basicForm.userPreferredVolumeCount,
    estimatedChapterCount: authorEstimatedChapterCount(basicForm),
    projectStatus: basicForm.projectStatus,
    storylineStatus: basicForm.storylineStatus,
    outlineStatus: basicForm.outlineStatus,
    resourceReadyScore: basicForm.resourceReadyScore ?? undefined,
    sourceNovelId: basicForm.sourceNovelId || undefined,
    sourceKnowledgeDocumentId: basicForm.sourceKnowledgeDocumentId || undefined,
    continuationBookAnalysisId,
    continuationBookAnalysisSections: continuationBookAnalysisId
      ? (basicForm.continuationBookAnalysisSections.length > 0 ? basicForm.continuationBookAnalysisSections : undefined)
      : null,
    referenceBookAnalysisId,
    referenceBookAnalysisSections: referenceBookAnalysisId
      ? (basicForm.referenceBookAnalysisSections.length > 0 ? basicForm.referenceBookAnalysisSections : undefined)
      : null,
    creativeCarryoverContract,
    referenceClosenessMode,
    provider: llm.provider,
    model: llm.model,
    temperature: llm.temperature,
    runMode,
  };
}
