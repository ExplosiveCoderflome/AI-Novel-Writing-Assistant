import type { ApiResponse } from "@ai-novel/shared/types/api";
import type {
  AuthorEditObservation,
  AuthorPreferenceCandidate,
  AuthorPreferenceDimension,
  AuthorPreferenceScope,
  BookGoalChangeImpactPreview,
  ConfirmedAuthorPreferenceRule,
  ConfirmedBookUnderstanding,
  IndependentReaderRunResult,
  IndependentReaderSavedMemories,
  ReaderPersonaType,
  ResolvedAuthorPreferenceStack,
  SafeChapterRewritePreviewResult,
  SecondDraftBatchApplyResult,
  SecondDraftEnqueueIssueInput,
  SecondDraftEnqueueIssueResult,
  SecondDraftIssueSemanticVerificationResult,
  SecondDraftPassType,
  SecondDraftPendingSession,
  SecondDraftPlan,
  SecondDraftProposalItem,
  SecondDraftProposalStatus,
  SecondDraftSessionView,
  SecondDraftUndoReceipt,
  SecondDraftUndoReceiptSummary,
  SecondDraftUndoResult,
  StoryBranchMergePreview,
  StoryBranchMergeResult,
  StoryBranchSession,
  BranchSceneRequest,
  BranchSceneSelection,
  BranchSceneTarget,
  ThreeLayerChapterChangeImpactReport,
} from "@ai-novel/shared/types/novel";
import { apiClient } from "../client";

export async function getNovelConfirmedUnderstanding(
  novelId: string,
  params?: { asOfChapter?: number },
) {
  const { data } = await apiClient.get<ApiResponse<ConfirmedBookUnderstanding>>(
    `/novels/${novelId}/v1/understanding`,
    { params },
  );
  return data;
}

export async function previewNovelGoalChangeImpact(
  novelId: string,
  payload: {
    nextEndingDirection?: string | null;
    nextCoreConflict?: string | null;
    nextForbiddenDirections?: string[];
    nextStyleTone?: string | null;
  },
) {
  const { data } = await apiClient.post<ApiResponse<BookGoalChangeImpactPreview>>(
    `/novels/${novelId}/v1/understanding/goal-change-preview`,
    payload,
  );
  return data;
}

export async function runNovelIndependentReader(
  novelId: string,
  payload: {
    fromChapterOrder?: number;
    toChapterOrder: number;
    persona?: ReaderPersonaType;
    mode?: "d1_mini_cold_read" | "cumulative_chapter_read";
    includeCurveDiagnosis?: boolean;
    provider?: string;
    model?: string;
    // Batch3-D1
    standaloneMode?: boolean;
    revisionId?: string;
  },
) {
  const { data } = await apiClient.post<ApiResponse<IndependentReaderRunResult>>(
    `/novels/${novelId}/v1/reader/cold-read`,
    payload,
  );
  return data;
}

export async function getNovelIndependentReaderMemories(
  novelId: string,
  params?: { persona?: ReaderPersonaType },
) {
  const { data } = await apiClient.get<ApiResponse<IndependentReaderSavedMemories>>(
    `/novels/${novelId}/v1/reader/memories`,
    { params },
  );
  return data;
}

export async function getNovelAuthorPreferences(
  novelId: string,
  params?: {
    chapterOrder?: number;
    characterId?: string;
    sceneTag?: string;
    crossBookOptIn?: boolean;
  },
) {
  const { data } = await apiClient.get<ApiResponse<ResolvedAuthorPreferenceStack>>(
    `/novels/${novelId}/v1/preferences`,
    { params },
  );
  return data;
}

export async function proposeNovelAuthorPreferences(
  novelId: string,
  payload: {
    observations: Omit<AuthorEditObservation, "novelId">[];
    provider?: string;
    model?: string;
  },
) {
  const { data } = await apiClient.post<ApiResponse<{
    eligibleActiveCount: number;
    ignoredPassiveCount: number;
    candidates: AuthorPreferenceCandidate[];
    observationSaveFailed?: boolean;
    skippedReason?: string;
  }>>(`/novels/${novelId}/v1/preferences/propose`, payload);
  return data;
}

export async function confirmNovelAuthorPreference(
  novelId: string,
  payload: {
    dimension: AuthorPreferenceDimension;
    title: string;
    ruleStatement: string;
    scope: AuthorPreferenceScope;
    characterId?: string | null;
    sceneTag?: string | null;
    chapterOrder?: number | null;
    examples?: Array<{ beforeText: string; afterText: string; chapterOrder: number }>;
    crossBookAllowed?: boolean;
  },
) {
  const { data } = await apiClient.post<ApiResponse<ConfirmedAuthorPreferenceRule>>(
    `/novels/${novelId}/v1/preferences/confirm`,
    payload,
  );
  return data;
}

export async function revokeNovelAuthorPreference(novelId: string, ruleId: string) {
  const { data } = await apiClient.delete<ApiResponse<{ revoked: boolean }>>(
    `/novels/${novelId}/v1/preferences/${ruleId}`,
  );
  return data;
}

export async function getNovelSecondDraftSession(novelId: string) {
  const { data } = await apiClient.get<ApiResponse<SecondDraftSessionView>>(
    `/novels/${novelId}/v1/second-draft/session`,
  );
  return data;
}

export async function updateNovelSecondDraftSession(
  novelId: string,
  payload: {
    excludedProposalIds?: string[];
    proposalStatuses?: Record<string, SecondDraftProposalStatus>;
    clearSession?: boolean;
    expectedSessionId?: string;
    expectedPlanId?: string;
    expectedUpdatedAt?: string;
  },
) {
  const { data } = await apiClient.put<ApiResponse<SecondDraftPendingSession | null>>(
    `/novels/${novelId}/v1/second-draft/session`,
    payload,
  );
  return data;
}

export async function enqueueNovelSecondDraftIssue(
  novelId: string,
  payload: SecondDraftEnqueueIssueInput,
) {
  const { data } = await apiClient.post<ApiResponse<SecondDraftEnqueueIssueResult>>(
    `/novels/${novelId}/v1/second-draft/session/issues`,
    payload,
  );
  return data;
}

export async function verifyNovelSecondDraftIssue(
  novelId: string,
  proposalId: string,
  payload?: {
    provider?: string;
    model?: string;
    forceRefresh?: boolean;
  },
) {
  const { data } = await apiClient.post<ApiResponse<SecondDraftIssueSemanticVerificationResult>>(
    `/novels/${novelId}/v1/second-draft/session/issues/${encodeURIComponent(proposalId)}/verify`,
    payload ?? {},
  );
  return data;
}

export async function generateNovelSecondDraftPlan(
  novelId: string,
  payload: {
    fromChapterOrder?: number;
    toChapterOrder?: number;
    passes?: SecondDraftPassType[];
    skippedPasses?: SecondDraftPassType[];
    provider?: string;
    model?: string;
  },
) {
  const { data } = await apiClient.post<ApiResponse<SecondDraftPlan>>(
    `/novels/${novelId}/v1/second-draft/plan`,
    payload,
  );
  return data;
}

export async function applyNovelSecondDraftProposals(
  novelId: string,
  payload: {
    proposals: SecondDraftProposalItem[];
    excludeProposalIds?: string[];
    label?: string;
    expectedSessionId?: string;
    expectedPlanId?: string;
    expectedUpdatedAt?: string;
  },
) {
  const { data } = await apiClient.post<ApiResponse<SecondDraftBatchApplyResult>>(
    `/novels/${novelId}/v1/second-draft/apply`,
    payload,
  );
  return data;
}

export async function undoNovelSecondDraftReceipt(
  novelId: string,
  payload: {
    receipt: SecondDraftUndoReceipt | SecondDraftUndoReceiptSummary;
    proposalId?: string;
  },
) {
  const { data } = await apiClient.post<ApiResponse<SecondDraftUndoResult>>(
    `/novels/${novelId}/v1/second-draft/undo`,
    payload,
  );
  return data;
}

export async function previewSafeWholeChapterRewrite(
  novelId: string,
  chapterId: string,
  payload: {
    candidateContent: string;
    reason: string;
  },
) {
  const { data } = await apiClient.post<ApiResponse<SafeChapterRewritePreviewResult>>(
    `/novels/${novelId}/v1/chapters/${chapterId}/safe-rewrite-preview`,
    payload,
  );
  return data;
}

export async function generateSafeWholeChapterRewrite(
  novelId: string,
  chapterId: string,
  payload: {
    reason: string;
    provider?: string;
    model?: string;
  },
) {
  const { data } = await apiClient.post<ApiResponse<SafeChapterRewritePreviewResult>>(
    `/novels/${novelId}/v1/chapters/${chapterId}/safe-rewrite-generate`,
    payload,
  );
  return data;
}

export async function exploreNovelStoryBranches(
  novelId: string,
  payload: {
    forkAfterChapterOrder: number;
    authorQuestion: string;
    projectionChapters?: number;
    includeTrialScene?: boolean;
    saveDraft?: boolean;
    provider?: string;
    model?: string;
  },
) {
  const { data } = await apiClient.post<ApiResponse<StoryBranchSession>>(
    `/novels/${novelId}/v1/branching/explore`,
    payload,
  );
  return data;
}

export async function getNovelBranchDraft(novelId: string) {
  const { data } = await apiClient.get<ApiResponse<StoryBranchSession | null>>(
    `/novels/${novelId}/v1/branching/draft`,
  );
  return data;
}

export async function discardNovelBranchDraft(novelId: string, sessionId: string) {
  const { data } = await apiClient.post<ApiResponse<{ discarded: boolean }>>(
    `/novels/${novelId}/v1/branching/discard`, { sessionId },
  );
  return data;
}

export async function getNovelBranchSceneTarget(novelId: string, payload: BranchSceneRequest) {
  const { data } = await apiClient.post<ApiResponse<BranchSceneTarget>>(
    `/novels/${novelId}/v1/branching/scene-target`, payload,
  );
  return data;
}

export async function applyNovelBranchScene(novelId: string, payload: BranchSceneSelection) {
  const { data } = await apiClient.post<ApiResponse<SecondDraftBatchApplyResult>>(
    `/novels/${novelId}/v1/branching/apply-scene`, payload, { silentErrorStatuses: [409] },
  );
  return data;
}

export async function previewNovelStoryBranchMerge(
  novelId: string,
  payload: {
    session: StoryBranchSession;
    branchId: string;
    mode: "whole_route" | "single_trial_scene";
    targetChapterId?: string;
  },
) {
  const { data } = await apiClient.post<ApiResponse<StoryBranchMergePreview>>(
    `/novels/${novelId}/v1/branching/preview-merge`,
    payload,
  );
  return data;
}

export async function mergeNovelStoryBranchScene(
  novelId: string,
  payload: {
    session: StoryBranchSession;
    branchId: string;
    targetChapterId: string;
    mode: "whole_route" | "single_trial_scene";
    expectedTargetChapterHash?: string;
  },
) {
  const { data } = await apiClient.post<ApiResponse<StoryBranchMergeResult>>(
    `/novels/${novelId}/v1/branching/merge`,
    payload,
  );
  return data;
}

export async function analyzeNovelChapterChangeImpact(
  novelId: string,
  chapterId: string,
  payload: {
    previousContent: string;
    nextContent: string;
    changeKind?: "edit" | "delete" | "reorder" | "rename" | "undo";
    changedFactTerms?: string[];
    affectedCharacterNames?: string[];
  },
) {
  const { data } = await apiClient.post<ApiResponse<{
    isHistoricalChapter: boolean;
    triggered: boolean;
    report: ThreeLayerChapterChangeImpactReport | null;
  }>>(`/novels/${novelId}/v1/chapters/${chapterId}/change-impact`, payload);
  return data;
}
