import type { ApiResponse } from "@ai-novel/shared/types/api";
import type {
  ApplyBookEditPlanInput,
  ApplyBookEditPlanResult,
  BookEditAgentState,
  BookEditProseReviewItem,
  BookEditWrittenChapterImpact,
  BookSteeringDirective,
  QueuedBookEditBatch,
  SendBookEditMessageInput,
} from "@ai-novel/shared/types/director/bookEditAgent";
import { apiClient } from "./client";

const inline = { errorPresentation: "inline" } as const;

export function bookEditAgentTurnStreamUrl(novelId: string, turnId: string, sessionId?: string): string {
  const base = `/api/director-next/novels/${encodeURIComponent(novelId)}/book-edit-agent/turns/${encodeURIComponent(turnId)}/stream`;
  return sessionId && sessionId !== "default" ? `${base}?sessionId=${encodeURIComponent(sessionId)}` : base;
}

export async function getBookEditAgentState(novelId: string, sessionId?: string): Promise<ApiResponse<BookEditAgentState>> {
  return (await apiClient.get<ApiResponse<BookEditAgentState>>(
    `/director-next/novels/${encodeURIComponent(novelId)}/book-edit-agent`,
    { ...inline, params: sessionId && sessionId !== "default" ? { sessionId } : undefined },
  )).data;
}

export async function sendBookEditAgentMessage(
  novelId: string,
  input: SendBookEditMessageInput,
): Promise<ApiResponse<{ turnId: string }>> {
  return (await apiClient.post<ApiResponse<{ turnId: string }>>(
    `/director-next/novels/${encodeURIComponent(novelId)}/book-edit-agent/messages`,
    input,
    inline,
  )).data;
}

export async function interruptBookEditAgentTurn(
  novelId: string,
  turnId: string,
  sessionId?: string,
): Promise<ApiResponse<void>> {
  return (await apiClient.post<ApiResponse<void>>(
    `/director-next/novels/${encodeURIComponent(novelId)}/book-edit-agent/turns/${encodeURIComponent(turnId)}/interrupt`,
    sessionId && sessionId !== "default" ? { sessionId } : undefined,
    inline,
  )).data;
}

export async function applyBookEditPlan(
  novelId: string,
  input: ApplyBookEditPlanInput,
): Promise<ApiResponse<ApplyBookEditPlanResult>> {
  return (await apiClient.post<ApiResponse<ApplyBookEditPlanResult>>(
    `/director-next/novels/${encodeURIComponent(novelId)}/book-edit-agent/apply`,
    input,
    inline,
  )).data;
}

export async function toggleBookSteeringDirectiveApi(
  novelId: string,
  directiveId: string,
  enabled: boolean,
): Promise<ApiResponse<{ directives: BookSteeringDirective[] }>> {
  return (await apiClient.patch<ApiResponse<{ directives: BookSteeringDirective[] }>>(
    `/director-next/novels/${encodeURIComponent(novelId)}/book-edit-agent/directives/${encodeURIComponent(directiveId)}`,
    { enabled },
    inline,
  )).data;
}

export async function removeBookSteeringDirectiveApi(
  novelId: string,
  directiveId: string,
): Promise<ApiResponse<{ directives: BookSteeringDirective[] }>> {
  return (await apiClient.delete<ApiResponse<{ directives: BookSteeringDirective[] }>>(
    `/director-next/novels/${encodeURIComponent(novelId)}/book-edit-agent/directives/${encodeURIComponent(directiveId)}`,
    inline,
  )).data;
}

export async function cancelQueuedBookEditBatchApi(
  novelId: string,
  batchId: string,
): Promise<ApiResponse<{ queuedBatches: QueuedBookEditBatch[] }>> {
  return (await apiClient.delete<ApiResponse<{ queuedBatches: QueuedBookEditBatch[] }>>(
    `/director-next/novels/${encodeURIComponent(novelId)}/book-edit-agent/queue/${encodeURIComponent(batchId)}`,
    inline,
  )).data;
}

export async function prepareBookEditProseReviewApi(
  novelId: string,
  impacts: BookEditWrittenChapterImpact[],
): Promise<ApiResponse<{ items: BookEditProseReviewItem[] }>> {
  return (await apiClient.post<ApiResponse<{ items: BookEditProseReviewItem[] }>>(
    `/director-next/novels/${encodeURIComponent(novelId)}/book-edit-agent/prose-review`,
    { impacts },
    inline,
  )).data;
}
