import type { ApiResponse } from "@ai-novel/shared/types/api";
import type {
  FocusedReviewPlan,
  ManuscriptReviewTaskKind,
  ManuscriptReviewTaskView,
  ReviewCandidatePreviewResult,
  ReviewItemDisposition,
} from "@ai-novel/shared/types/novel";
import { apiClient } from "../client";

/**
 * Checks whether a manuscript review task was paused due to a server restart
 * and is waiting for the author to resume it. Isolated from auto-director status derivation.
 */
export function isManuscriptReviewRestartPaused(
  task: Pick<ManuscriptReviewTaskView, "pendingManualRecovery" | "pauseReason"> | null | undefined,
): boolean {
  return Boolean(task?.pendingManualRecovery && task.pauseReason === "server_restarted");
}

export async function planNovelFocusedReview(
  novelId: string,
  payload: {
    userRequest: string;
    currentChapterOrder?: number | null;
    clarificationAnswers?: string;
    provider?: string;
    model?: string;
  },
) {
  const { data } = await apiClient.post<ApiResponse<FocusedReviewPlan>>(
    `/novels/${novelId}/v1/review-tasks/plan`,
    payload,
  );
  return data;
}

export async function listNovelReviewTasks(
  novelId: string,
  params?: { kind?: ManuscriptReviewTaskKind; limit?: number },
) {
  const { data } = await apiClient.get<ApiResponse<ManuscriptReviewTaskView[]>>(
    `/novels/${novelId}/v1/review-tasks`,
    { params },
  );
  return data;
}

export async function createNovelReviewTask(
  novelId: string,
  payload: {
    kind: ManuscriptReviewTaskKind;
    sourcePage?: "final_review" | "reader" | "studio";
    userRequest?: string | null;
    plan?: FocusedReviewPlan | null;
    fromChapterOrder?: number;
    toChapterOrder?: number;
    provider?: string;
    model?: string;
  },
) {
  const { data } = await apiClient.post<ApiResponse<ManuscriptReviewTaskView>>(
    `/novels/${novelId}/v1/review-tasks`,
    payload,
  );
  return data;
}

export async function getNovelReviewTask(novelId: string, taskId: string) {
  const { data } = await apiClient.get<ApiResponse<ManuscriptReviewTaskView>>(
    `/novels/${novelId}/v1/review-tasks/${taskId}`,
  );
  return data;
}

export async function pauseNovelReviewTask(novelId: string, taskId: string) {
  const { data } = await apiClient.post<ApiResponse<ManuscriptReviewTaskView>>(
    `/novels/${novelId}/v1/review-tasks/${taskId}/pause`,
    {},
  );
  return data;
}

export async function resumeNovelReviewTask(novelId: string, taskId: string) {
  const { data } = await apiClient.post<ApiResponse<ManuscriptReviewTaskView>>(
    `/novels/${novelId}/v1/review-tasks/${taskId}/resume`,
    {},
  );
  return data;
}

export async function cancelNovelReviewTask(novelId: string, taskId: string) {
  const { data } = await apiClient.post<ApiResponse<ManuscriptReviewTaskView>>(
    `/novels/${novelId}/v1/review-tasks/${taskId}/cancel`,
    {},
  );
  return data;
}

export async function retryNovelReviewTaskChapter(novelId: string, taskId: string, chapterId: string) {
  const { data } = await apiClient.post<ApiResponse<ManuscriptReviewTaskView>>(
    `/novels/${novelId}/v1/review-tasks/${taskId}/chapters/${chapterId}/retry`,
    {},
  );
  return data;
}

export async function recheckNovelReviewTaskAffected(novelId: string, taskId: string) {
  const { data } = await apiClient.post<ApiResponse<ManuscriptReviewTaskView>>(
    `/novels/${novelId}/v1/review-tasks/${taskId}/recheck-affected`,
    {},
  );
  return data;
}

export async function updateNovelReviewDisposition(
  novelId: string,
  taskId: string,
  payload: {
    itemKey: string;
    status: ReviewItemDisposition;
    note?: string;
  },
) {
  const { data } = await apiClient.patch<ApiResponse<ManuscriptReviewTaskView>>(
    `/novels/${novelId}/v1/review-tasks/${taskId}/dispositions`,
    payload,
  );
  return data;
}

export async function generateNovelReviewCandidatePreview(
  novelId: string,
  taskId: string,
  payload: {
    chapterOrder: number;
    paragraph: number;
    issueTitle: string;
    issueImpact?: string;
    suggestedDirection: string;
    itemKey?: string;
    provider?: string;
    model?: string;
  },
) {
  const { data } = await apiClient.post<ApiResponse<ReviewCandidatePreviewResult>>(
    `/novels/${novelId}/v1/review-tasks/${taskId}/candidate-preview`,
    payload,
  );
  return data;
}
