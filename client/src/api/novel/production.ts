import type { ApiResponse } from "@ai-novel/shared/types/api";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type {
  ArtifactSyncMode,
  CreativeDecision,
  Novel,
  NovelChapterSnapshot,
  NovelChapterSnapshotListItem,
  NovelSnapshotListItem,
  NovelSnapshotPostRestoreFollowUpItem,
  NovelSnapshotRestoreCopyOptions,
  NovelSnapshotRestoreCopyResult,
  NovelSnapshotRestoreOptions,
  NovelSnapshotRestorePreview,
  NovelSnapshotRestoreResult,
  NovelSnapshotRetryFollowUpsResult,
  PipelineJob,
  PipelineRepairMode,
  PipelineRunMode,
} from "@ai-novel/shared/types/novel";
import { apiClient } from "../client";

export async function runNovelPipeline(
  id: string,
  payload: {
    startOrder: number;
    endOrder: number;
    maxRetries?: number;
    runMode?: PipelineRunMode;
    autoReview?: boolean;
    autoRepair?: boolean;
    skipCompleted?: boolean;
    qualityThreshold?: number;
    repairMode?: PipelineRepairMode;
    artifactSyncMode?: ArtifactSyncMode;
    provider?: LLMProvider;
    model?: string;
    temperature?: number;
  },
) {
  const { data } = await apiClient.post<ApiResponse<PipelineJob>>(`/novels/${id}/pipeline/run`, payload);
  return data;
}

export async function getNovelPipelineJob(id: string, jobId: string) {
  const { data } = await apiClient.get<ApiResponse<PipelineJob>>(`/novels/${id}/pipeline/jobs/${jobId}`);
  return data;
}

export async function listNovelSnapshots(id: string) {
  const { data } = await apiClient.get<ApiResponse<NovelSnapshotListItem[]>>(`/novels/${id}/snapshots`);
  return data;
}

export async function listNovelChapterSnapshots(novelId: string, chapterId: string) {
  const { data } = await apiClient.get<ApiResponse<NovelChapterSnapshotListItem[]>>(
    `/novels/${novelId}/chapters/${chapterId}/snapshots`,
  );
  return data;
}

export async function getNovelChapterSnapshot(novelId: string, chapterId: string, snapshotId: string) {
  const { data } = await apiClient.get<ApiResponse<NovelChapterSnapshot>>(
    `/novels/${novelId}/chapters/${chapterId}/snapshots/${snapshotId}`,
  );
  return data;
}

export async function createNovelSnapshot(
  id: string,
  payload: { triggerType: "manual" | "auto_milestone" | "before_pipeline"; label?: string },
) {
  const { data } = await apiClient.post<ApiResponse<NovelSnapshotListItem>>(`/novels/${id}/snapshots`, payload);
  return data;
}

export async function previewNovelSnapshotRestore(
  id: string,
  snapshotId: string,
  options?: Pick<NovelSnapshotRestoreOptions, "preserveManualLocked" | "restoreVolumePlan">,
) {
  const params: Record<string, string> = {};
  if (options?.preserveManualLocked !== undefined) {
    params.preserveManualLocked = String(options.preserveManualLocked);
  }
  if (options?.restoreVolumePlan !== undefined) {
    params.restoreVolumePlan = String(options.restoreVolumePlan);
  }
  const { data } = await apiClient.get<ApiResponse<NovelSnapshotRestorePreview>>(
    `/novels/${id}/snapshots/${snapshotId}/restore-preview`,
    { params },
  );
  return data;
}

export async function restoreNovelSnapshot(
  id: string,
  snapshotId: string,
  options?: NovelSnapshotRestoreOptions,
) {
  const { data } = await apiClient.post<ApiResponse<Novel & Partial<NovelSnapshotRestoreResult>>>(
    `/novels/${id}/snapshots/restore`,
    { snapshotId, ...options },
    { silentErrorStatuses: [409] },
  );
  return data;
}

export async function restoreNovelSnapshotToCopy(
  id: string,
  snapshotId: string,
  options?: NovelSnapshotRestoreCopyOptions,
) {
  const { data } = await apiClient.post<ApiResponse<NovelSnapshotRestoreCopyResult>>(
    `/novels/${id}/snapshots/${snapshotId}/restore-copy`,
    options ?? {},
  );
  return data;
}

export async function listPendingNovelSnapshotRestoreFollowUps(id: string) {
  const { data } = await apiClient.get<ApiResponse<NovelSnapshotPostRestoreFollowUpItem[]>>(
    `/novels/${id}/snapshots/pending-followups`,
  );
  return data;
}

export async function retryNovelSnapshotRestoreFollowUps(
  id: string,
  chapterIds?: string[],
) {
  const { data } = await apiClient.post<ApiResponse<NovelSnapshotRetryFollowUpsResult>>(
    `/novels/${id}/snapshots/retry-followups`,
    chapterIds ? { chapterIds } : {},
  );
  return data;
}

export async function listCreativeDecisions(id: string) {
  const { data } = await apiClient.get<ApiResponse<CreativeDecision[]>>(`/novels/${id}/creative-decisions`);
  return data;
}

export async function createCreativeDecision(
  id: string,
  payload: Omit<CreativeDecision, "id" | "novelId" | "createdAt" | "updatedAt">,
) {
  const { data } = await apiClient.post<ApiResponse<CreativeDecision>>(`/novels/${id}/creative-decisions`, payload);
  return data;
}

export async function updateCreativeDecision(
  id: string,
  decisionId: string,
  payload: Partial<Omit<CreativeDecision, "id" | "novelId" | "createdAt" | "updatedAt">>,
) {
  const { data } = await apiClient.put<ApiResponse<CreativeDecision>>(
    `/novels/${id}/creative-decisions/${decisionId}`,
    payload,
  );
  return data;
}

export async function deleteCreativeDecision(id: string, decisionId: string) {
  const { data } = await apiClient.delete<ApiResponse<null>>(`/novels/${id}/creative-decisions/${decisionId}`);
  return data;
}

export async function batchInvalidateCreativeDecisions(id: string, decisionIds: string[]) {
  const { data } = await apiClient.post<ApiResponse<{ count: number; expiresAt: number }>>(
    `/novels/${id}/creative-decisions/batch-invalidate`,
    { decisionIds },
  );
  return data;
}

/**
 * [开发工具] 重置指定小说的所有章节正文及相关生成数据，供测试重跑使用。
 * 清除范围：章节正文、生成状态、事实账本、章节摘要、质量报告等。
 */
export async function devResetNovelChapters(id: string): Promise<{ resetCount: number }> {
  const { data } = await apiClient.post<ApiResponse<{ resetCount: number }>>(
    `/novels/${id}/dev/reset-chapters`,
    {},
  );
  return data.data ?? { resetCount: 0 };
}
