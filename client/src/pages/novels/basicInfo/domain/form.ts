import type { BookAnalysisSectionKey } from "@ai-novel/shared/types/bookAnalysis";
import type { WritingPlatformPreference } from "@ai-novel/shared/types/writingPlatform";
import type { PowerSystemPreference } from "@ai-novel/shared/types/novelResourceRecommendation";
import { DEFAULT_WRITING_LANGUAGE, normalizeWritingLanguage, type WritingLanguage } from "@ai-novel/shared/types/novel";

export interface NovelBasicFormState {
  writingLanguage: WritingLanguage;
  title: string;
  penName: string;
  description: string;
  targetAudience: string;
  bookSellingPoint: string;
  competingFeel: string;
  first30ChapterPromise: string;
  commercialTagsText: string;
  genreId: string;
  primaryStoryModeId: string;
  secondaryStoryModeId: string;
  worldId: string;
  status: "draft" | "published";
  writingMode: "original" | "continuation";
  projectMode: "ai_led" | "co_pilot" | "draft_mode" | "auto_pipeline";
  readerChannelPreference: "ai_judge" | "male_oriented" | "female_oriented" | "general";
  powerSystemPreference: PowerSystemPreference;
  writingPlatformPreference: WritingPlatformPreference;
  narrativePov: "first_person" | "third_person" | "mixed";
  pacePreference: "slow" | "balanced" | "fast";
  styleTone: string;
  emotionIntensity: "low" | "medium" | "high";
  aiFreedom: "low" | "medium" | "high";
  postGenerationStyleReviewEnabled: boolean;
  defaultChapterLength: number;
  estimatedChapterCount: number;
  userPreferredVolumeCount?: number;
  estimatedChapterCountSource?: "default" | "user";
  projectStatus: "not_started" | "in_progress" | "completed" | "rework" | "blocked";
  storylineStatus: "not_started" | "in_progress" | "completed" | "rework" | "blocked";
  outlineStatus: "not_started" | "in_progress" | "completed" | "rework" | "blocked";
  resourceReadyScore: number;
  continuationSourceType: "novel" | "knowledge_document";
  sourceNovelId: string;
  sourceKnowledgeDocumentId: string;
  continuationBookAnalysisId: string;
  continuationBookAnalysisSections: BookAnalysisSectionKey[];
  referenceBookAnalysisId: string;
  referenceBookAnalysisSections: BookAnalysisSectionKey[];
}

export const DEFAULT_ESTIMATED_CHAPTER_COUNT = 80;

export function createDefaultNovelBasicFormState(writingLanguage: WritingLanguage = DEFAULT_WRITING_LANGUAGE): NovelBasicFormState {
  return {
    writingLanguage,
    title: "",
    penName: "",
    description: "",
    targetAudience: "",
    bookSellingPoint: "",
    competingFeel: "",
    first30ChapterPromise: "",
    commercialTagsText: "",
    genreId: "",
    primaryStoryModeId: "",
    secondaryStoryModeId: "",
    worldId: "",
    status: "draft",
    writingMode: "original",
    projectMode: "co_pilot",
    readerChannelPreference: "ai_judge",
    powerSystemPreference: "ai_recommend",
    writingPlatformPreference: "ai_recommend",
    narrativePov: "third_person",
    pacePreference: "balanced",
    styleTone: "",
    emotionIntensity: "medium",
    aiFreedom: "medium",
    postGenerationStyleReviewEnabled: true,
    defaultChapterLength: 2800,
    estimatedChapterCount: DEFAULT_ESTIMATED_CHAPTER_COUNT,
    estimatedChapterCountSource: "default",
    projectStatus: "not_started",
    storylineStatus: "not_started",
    outlineStatus: "not_started",
    resourceReadyScore: 0,
    continuationSourceType: "novel",
    sourceNovelId: "",
    sourceKnowledgeDocumentId: "",
    continuationBookAnalysisId: "",
    continuationBookAnalysisSections: [],
    referenceBookAnalysisId: "",
    referenceBookAnalysisSections: [],
  };
}

export function authorEstimatedChapterCount(form: NovelBasicFormState): number | undefined {
  return form.estimatedChapterCountSource === "default" ? undefined : form.estimatedChapterCount;
}

export function patchNovelBasicForm(
  previous: NovelBasicFormState,
  patch: Partial<Omit<NovelBasicFormState, "estimatedChapterCount">> & { estimatedChapterCount?: number | null },
): NovelBasicFormState {
  const next: NovelBasicFormState = {
    ...previous,
    ...patch,
    writingLanguage: normalizeWritingLanguage(patch.writingLanguage ?? previous.writingLanguage),
    estimatedChapterCount: patch.estimatedChapterCount ?? previous.estimatedChapterCount,
  };
  // Persisted AI-recommended counts are null, not an explicit author choice.
  if (Object.hasOwn(patch, "estimatedChapterCount") && patch.estimatedChapterCount == null) {
    next.estimatedChapterCount = DEFAULT_ESTIMATED_CHAPTER_COUNT;
    next.estimatedChapterCountSource = "default";
  } else if (patch.estimatedChapterCount !== undefined && patch.estimatedChapterCountSource === undefined) {
    next.estimatedChapterCountSource = "user";
  }
  if (
    next.primaryStoryModeId
    && next.secondaryStoryModeId
    && next.primaryStoryModeId === next.secondaryStoryModeId
  ) {
    next.secondaryStoryModeId = "";
  }
  if (next.writingMode === "original") {
    next.sourceNovelId = "";
    next.sourceKnowledgeDocumentId = "";
    next.continuationBookAnalysisId = "";
    next.continuationBookAnalysisSections = [];
  } else {
    next.referenceBookAnalysisId = "";
    next.referenceBookAnalysisSections = [];
    if (next.continuationSourceType === "novel") {
      next.sourceKnowledgeDocumentId = "";
    } else if (next.continuationSourceType === "knowledge_document") {
      next.sourceNovelId = "";
    }
  }
  if (
    patch.continuationSourceType !== undefined
    && patch.continuationSourceType !== previous.continuationSourceType
    && patch.continuationBookAnalysisId === undefined
  ) {
    next.continuationBookAnalysisId = "";
    next.continuationBookAnalysisSections = [];
  }
  if (
    next.continuationSourceType === "novel"
    && patch.sourceNovelId !== undefined
    && patch.sourceNovelId !== previous.sourceNovelId
    && patch.continuationBookAnalysisId === undefined
  ) {
    next.continuationBookAnalysisId = "";
    next.continuationBookAnalysisSections = [];
  }
  if (
    next.continuationSourceType === "knowledge_document"
    && patch.sourceKnowledgeDocumentId !== undefined
    && patch.sourceKnowledgeDocumentId !== previous.sourceKnowledgeDocumentId
    && patch.continuationBookAnalysisId === undefined
  ) {
    next.continuationBookAnalysisId = "";
    next.continuationBookAnalysisSections = [];
  }
  if (patch.continuationBookAnalysisId !== undefined && !patch.continuationBookAnalysisId) {
    next.continuationBookAnalysisSections = [];
  }
  return next;
}
