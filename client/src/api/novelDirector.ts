import { authorFeedback, createUiMessageError } from "../i18n/index.ts";
import type { ApiResponse } from "@ai-novel/shared/types/api";
import type {
  DirectorBookAutomationProjectionResponse,
  DirectorCommandResultResponse,
  DirectorTaskFactInspectionResponse,
  DirectorRuntimePolicyUpdateRequest,
  DirectorRuntimeEventHistoryResponse,
  DirectorRuntimeProjection,
  DirectorRuntimeSnapshotResponse,
  DirectorCommandAcceptedResponse,
  DirectorManualEditImpactResponse,
  DirectorTaskSnapshotResponse,
  DirectorWorkspaceAnalysisResponse,
} from "@ai-novel/shared/types/directorRuntime";
import type {
  DirectorContinuationMode,
  DirectorCandidatePatchRequest,
  DirectorCandidateTitleRefineRequest,
  DirectorCandidatesRequest,
  DirectorConfirmRequest,
  DirectorIdeaConstellationComposeRequest,
  DirectorIdeaConstellationComposeResponse,
  DirectorIdeaConstellationOptionsRequest,
  DirectorIdeaConstellationOptionsResponse,
  DirectorIdeaInspirationRequest,
  DirectorIdeaInspirationsResponse,
  DirectorRefinementRequest,
  DirectorTakeoverReadinessResponse,
  DirectorTakeoverRequest,
  DirectorStepCalibrationRequest,
} from "@ai-novel/shared/types/novelDirector";
import { apiClient } from "./client";
import type { DirectorIssuePolicy, DirectorIssuePolicyOverride } from "@ai-novel/shared/types/directorIssue";
import type { OpeningRetryPreview, OpeningRetryRequest } from "@ai-novel/shared/types/director/openingRetry";

const openingRetryPath = (taskId: string) => `/novels/director/tasks/${encodeURIComponent(taskId)}/opening-retry`;

export async function getDirectorOpeningRetry(taskId: string) {
  const { data } = await apiClient.get<ApiResponse<OpeningRetryPreview>>(openingRetryPath(taskId), { silentErrorStatuses: [404, 409] });
  return data.data ?? null;
}

export async function retryOriginalDirectorOpening(taskId: string, request: OpeningRetryRequest) {
  const { data } = await apiClient.post<ApiResponse<DirectorCommandAcceptedResponse>>(openingRetryPath(taskId), request, { silentErrorStatuses: [404, 409] });
  return data;
}

export interface NovelDirectorIssuePolicyResponse {
  effectivePolicy: DirectorIssuePolicy;
  override: DirectorIssuePolicyOverride | null;
  source: "global" | "novel";
}

export async function getNovelDirectorIssuePolicy(novelId: string) {
  const { data } = await apiClient.get<ApiResponse<NovelDirectorIssuePolicyResponse>>(
    `/novels/${novelId}/auto-director/issue-policy`,
  );
  return data;
}

export async function saveNovelDirectorIssuePolicy(
  novelId: string,
  override: DirectorIssuePolicyOverride | null,
) {
  const { data } = await apiClient.put<ApiResponse<NovelDirectorIssuePolicyResponse>>(
    `/novels/${novelId}/auto-director/issue-policy`,
    { override },
  );
  return data;
}

export async function getDirectorTaskSnapshot(directorTaskId: string) {
  const { data } = await apiClient.get<ApiResponse<DirectorTaskSnapshotResponse>>(`/novels/director/tasks/${directorTaskId}`);
  return data;
}

export async function getDirectorTaskFactInspection(directorTaskId: string) {
  const { data } = await apiClient.get<ApiResponse<DirectorTaskFactInspectionResponse>>(
    `/novels/director/tasks/${directorTaskId}/fact-inspection`,
  );
  return data;
}

export async function getDirectorNovelFactInspection(novelId: string) {
  const { data } = await apiClient.get<ApiResponse<DirectorTaskFactInspectionResponse>>(
    `/novels/director/novels/${novelId}/fact-inspection`,
  );
  return data;
}

export async function generateDirectorCandidates(payload: DirectorCandidatesRequest): Promise<ApiResponse<DirectorCommandAcceptedResponse>> {
  const { data } = await apiClient.post<ApiResponse<DirectorCommandAcceptedResponse>>("/novels/director/tasks", {
    taskType: "generate_candidates",
    payload,
  });
  return data;
}

export async function generateDirectorIdeaInspirations(
  payload: DirectorIdeaInspirationRequest,
): Promise<ApiResponse<DirectorIdeaInspirationsResponse>> {
  const { data } = await apiClient.post<ApiResponse<DirectorIdeaInspirationsResponse>>(
    "/novels/director/idea-inspirations",
    payload,
  );
  return data;
}

export async function generateDirectorIdeaConstellationOptions(
  payload: DirectorIdeaConstellationOptionsRequest,
): Promise<ApiResponse<DirectorIdeaConstellationOptionsResponse>> {
  const { data } = await apiClient.post<ApiResponse<DirectorIdeaConstellationOptionsResponse>>(
    "/novels/director/idea-constellation/options",
    payload,
  );
  return data;
}

export async function composeDirectorIdeaConstellation(
  payload: DirectorIdeaConstellationComposeRequest,
): Promise<ApiResponse<DirectorIdeaConstellationComposeResponse>> {
  const { data } = await apiClient.post<ApiResponse<DirectorIdeaConstellationComposeResponse>>(
    "/novels/director/idea-constellation/compose",
    payload,
  );
  return data;
}

export async function refineDirectorCandidates(payload: DirectorRefinementRequest): Promise<ApiResponse<DirectorCommandAcceptedResponse>> {
  const taskId = payload.workflowTaskId?.trim();
  if (!taskId) {
    throw createUiMessageError(authorFeedback("refinePlan"));
  }
  const { data } = await apiClient.post<ApiResponse<DirectorCommandAcceptedResponse>>(`/novels/director/tasks/${taskId}/commands`, {
    commandType: "refine_candidates",
    payload,
  });
  return data;
}

export async function patchDirectorCandidate(payload: DirectorCandidatePatchRequest): Promise<ApiResponse<DirectorCommandAcceptedResponse>> {
  const taskId = payload.workflowTaskId?.trim();
  if (!taskId) {
    throw createUiMessageError(authorFeedback("patchPlan"));
  }
  const { data } = await apiClient.post<ApiResponse<DirectorCommandAcceptedResponse>>(`/novels/director/tasks/${taskId}/commands`, {
    commandType: "patch_candidate",
    payload,
  });
  return data;
}

export async function refineDirectorCandidateTitles(payload: DirectorCandidateTitleRefineRequest): Promise<ApiResponse<DirectorCommandAcceptedResponse>> {
  const taskId = payload.workflowTaskId?.trim();
  if (!taskId) {
    throw createUiMessageError(authorFeedback("refineTitles"));
  }
  const { data } = await apiClient.post<ApiResponse<DirectorCommandAcceptedResponse>>(`/novels/director/tasks/${taskId}/commands`, {
    commandType: "refine_titles",
    payload,
  });
  return data;
}

export async function confirmDirectorCandidate(payload: DirectorConfirmRequest) {
  const taskId = payload.workflowTaskId?.trim();
  if (!taskId) {
    throw createUiMessageError(authorFeedback("confirmPlan"));
  }
  const { data } = await apiClient.post<ApiResponse<DirectorCommandAcceptedResponse>>(`/novels/director/tasks/${taskId}/commands`, {
    commandType: "confirm_candidate",
    payload,
  });
  return data;
}

export async function getDirectorCommandResult<T = unknown>(commandId: string, signal?: AbortSignal) {
  const { data } = await apiClient.get<ApiResponse<DirectorCommandResultResponse<T>>>(
    `/novels/director/commands/${commandId}/result`, {signal, errorPresentation: "inline"},
  );
  return data;
}

export async function getDirectorTakeoverReadiness(novelId: string) {
  const { data } = await apiClient.get<ApiResponse<DirectorTakeoverReadinessResponse>>(`/novels/director/takeover-readiness/${novelId}`);
  return data;
}

export async function getDirectorBookAutomationProjection(novelId: string) {
  const { data } = await apiClient.get<ApiResponse<DirectorBookAutomationProjectionResponse | null>>(
    `/novels/director/book-automation/${novelId}`,
  );
  return data;
}

export async function pauseDirectorTask(taskId: string) {
  return (await apiClient.post<ApiResponse<null>>(`/novels/director/tasks/${encodeURIComponent(taskId)}/pause`, {})).data;
}

export async function getCurrentDirectorTask(novelId: string) {
  const { data } = await apiClient.get<ApiResponse<{ id: string } | null>>(
    `/novels/director/novels/${encodeURIComponent(novelId)}/current`,
  );
  return data;
}

export async function startDirectorTakeover(payload: DirectorTakeoverRequest) {
  const { data } = await apiClient.post<ApiResponse<DirectorCommandAcceptedResponse>>("/novels/director/tasks", {
    taskType: "takeover",
    payload,
  });
  return data;
}

export async function getDirectorWorkspaceAnalysis(
  novelId: string,
  options?: {
    workflowTaskId?: string;
    ai?: boolean;
  },
) {
  const { data } = await apiClient.get<ApiResponse<DirectorWorkspaceAnalysisResponse>>(
    `/novels/director/workspace-analysis/${novelId}`,
    {
      params: {
        workflowTaskId: options?.workflowTaskId,
        ai: typeof options?.ai === "boolean" ? String(options.ai) : undefined,
      },
    },
  );
  return data;
}

export async function getDirectorRuntimeSnapshot(directorTaskId: string) {
  const snapshot = await getDirectorTaskSnapshot(directorTaskId);
  return {
    ...snapshot,
    data: {
      snapshot: snapshot.data?.snapshot?.runtime ?? null,
      projection: snapshot.data?.snapshot?.projection ?? null,
    } satisfies DirectorRuntimeSnapshotResponse,
  };
}

export async function getDirectorRuntimeProjection(directorTaskId: string) {
  const snapshot = await getDirectorTaskSnapshot(directorTaskId);
  return {
    ...snapshot,
    data: {
      projection: snapshot.data?.snapshot?.projection ?? null,
    } satisfies { projection: DirectorRuntimeProjection | null },
  };
}

export async function getDirectorRuntimeEventHistory(directorTaskId: string, options?: { limit?: number }) {
  const snapshot = await getDirectorTaskSnapshot(directorTaskId);
  const events = snapshot.data?.snapshot?.recentEvents ?? [];
  const limit = options?.limit ?? events.length;
  return {
    ...snapshot,
    data: {
      events: events.slice(-limit),
      totalCount: events.length,
      limit,
    } satisfies DirectorRuntimeEventHistoryResponse,
  };
}

export async function getDirectorManualEditImpact(
  novelId: string,
  options?: {
    workflowTaskId?: string;
    chapterId?: string;
    ai?: boolean;
  },
) {
  const { data } = await apiClient.get<ApiResponse<DirectorManualEditImpactResponse>>(
    `/novels/director/manual-edit-impact/${novelId}`,
    {
      params: {
        workflowTaskId: options?.workflowTaskId,
        chapterId: options?.chapterId,
        ai: typeof options?.ai === "boolean" ? String(options.ai) : undefined,
      },
    },
  );
  return data;
}

export async function updateDirectorRuntimePolicy(
  directorTaskId: string,
  payload: DirectorRuntimePolicyUpdateRequest,
): Promise<ApiResponse<DirectorCommandAcceptedResponse>> {
  const { data } = await apiClient.post<ApiResponse<DirectorCommandAcceptedResponse>>(
    `/novels/director/tasks/${directorTaskId}/commands`,
    {
      commandType: "policy_update",
      payload,
    },
  );
  return data;
}

export async function approveDirectorGate(directorTaskId: string): Promise<ApiResponse<DirectorCommandAcceptedResponse>> {
  const { data } = await apiClient.post<ApiResponse<DirectorCommandAcceptedResponse>>(
    `/novels/director/tasks/${directorTaskId}/commands`,
    { commandType: "approve_gate", payload: {} },
  );
  return data;
}

export async function continueDirectorRuntime(
  directorTaskId: string,
  payload?: Partial<DirectorRuntimePolicyUpdateRequest> & {
    continuationMode?: DirectorContinuationMode;
    batchAlreadyStartedCount?: number;
  },
) {
  const { data } = await apiClient.post<ApiResponse<DirectorCommandAcceptedResponse>>(
    `/novels/director/tasks/${directorTaskId}/commands`,
    {
      commandType: "continue",
      payload: payload ?? {},
    },
  );
  return data;
}

export async function calibrateDirectorStep(
  directorTaskId: string,
  payload: DirectorStepCalibrationRequest,
): Promise<ApiResponse<DirectorCommandAcceptedResponse>> {
  const { data } = await apiClient.post<ApiResponse<DirectorCommandAcceptedResponse>>(
    `/novels/director/tasks/${directorTaskId}/commands`,
    { commandType: "calibrate_step", payload },
  );
  return data;
}

export async function acceptManualChangesAndContinueDirector(
  directorTaskId: string,
): Promise<ApiResponse<DirectorCommandAcceptedResponse>> {
  const { data } = await apiClient.post<ApiResponse<DirectorCommandAcceptedResponse>>(
    `/novels/director/tasks/${directorTaskId}/commands`,
    { commandType: "accept_manual_changes_and_continue", payload: {} },
  );
  return data;
}
