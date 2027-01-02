import type { ApiResponse } from "@ai-novel/shared/types/api";
import type { AuditionCommand, AuditionEntry, AuditionInsights, AuditionPassage, AuditionView, RequestRecommendation } from "@ai-novel/shared/types/novel/modelAudition";
import type { CluePreview, ClueScope, ScanClue } from "@ai-novel/shared/types/novel/laterClues";
import type { RechallengeBoard, RechallengeRequest, RechallengeRun } from "@ai-novel/shared/types/novel/modelRechallenge";
import { apiClient } from "../client";

function url(novelId: string) {
  return `/novels/${encodeURIComponent(novelId)}/v1/model-auditions`;
}

export async function listModelAuditions(novelId: string) {
  const { data } = await apiClient.get<ApiResponse<AuditionEntry[]>>(url(novelId));
  if (!data.success || !data.data) throw new Error(data.error);
  return data.data;
}

export async function getAuditionInsights(novelId: string) {
  const { data } = await apiClient.get<ApiResponse<AuditionInsights>>(`${url(novelId)}/insights`, {
    errorPresentation: "inline",
  });
  if (!data.success || !data.data) throw new Error(data.error);
  return data.data;
}

export async function recommendWritingModels(novelId: string, request: RequestRecommendation) {
  const { data } = await apiClient.post<ApiResponse<AuditionInsights>>(
    `${url(novelId)}/recommendations`, request, { timeout: 105_000, errorPresentation: "inline" },
  );
  if (!data.success || !data.data) throw new Error(data.error);
  return data.data;
}

export async function getRechallengeBoard(novelId: string) {
  const { data } = await apiClient.get<ApiResponse<RechallengeBoard>>(
    `${url(novelId)}/rechallenge`, { errorPresentation: "inline" },
  );
  if (!data.success || !data.data) throw new Error(data.error);
  return data.data;
}

export async function latestRechallenge(novelId: string) {
  const { data } = await apiClient.get<ApiResponse<RechallengeRun | null>>(
    `${url(novelId)}/rechallenge/latest`, { errorPresentation: "inline" },
  );
  if (!data.success) throw new Error(data.error);
  return data.data ?? null;
}

export async function startRechallenge(novelId: string, request: RechallengeRequest, signal: AbortSignal) {
  const { data } = await apiClient.post<ApiResponse<RechallengeRun>>(
    `${url(novelId)}/rechallenge`, request, { timeout: 560_000, signal, errorPresentation: "inline" },
  );
  if (!data.success || !data.data) throw new Error(data.error);
  return data.data;
}

export async function getModelAudition(novelId: string, id: string) {
  const { data } = await apiClient.get<ApiResponse<AuditionView>>(`${url(novelId)}/${encodeURIComponent(id)}`);
  if (!data.success || !data.data) throw new Error(data.error);
  return data.data;
}

export async function previewLaterClues(novelId: string, id: string, scope: ClueScope) {
  const { data } = await apiClient.get<ApiResponse<CluePreview>>(
    `${url(novelId)}/${encodeURIComponent(id)}/clues`, { params: scope, errorPresentation: "inline" },
  );
  if (!data.success || !data.data) throw new Error(data.error);
  return data.data;
}

export async function scanLaterClues(novelId: string, id: string, request: ScanClue) {
  const { data } = await apiClient.post<ApiResponse<CluePreview>>(
    `${url(novelId)}/${encodeURIComponent(id)}/clues`, request, { timeout: 105_000, errorPresentation: "inline" },
  );
  if (!data.success || !data.data) throw new Error(data.error);
  return data.data;
}

export async function getAuditionPassage(novelId: string, id: string) {
  const { data } = await apiClient.get<ApiResponse<AuditionPassage>>(
    `${url(novelId)}/${encodeURIComponent(id)}/passage`, { errorPresentation: "inline" },
  );
  if (!data.success || !data.data) throw new Error(data.error);
  return data.data;
}

export async function changeModelAudition(novelId: string, command: AuditionCommand) {
  const { data } = await apiClient.post<ApiResponse<AuditionView | null>>(url(novelId), command, {
    ...(command.action === "start" || command.action === "solve" ? { timeout: 450_000 } : {}),
    errorPresentation: "inline",
  });
  if (!data.success || (command.action !== "forget" && !data.data)) throw new Error(data.error);
  return data.data ?? null;
}
