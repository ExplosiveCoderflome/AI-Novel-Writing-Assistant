import type { ApiResponse } from "@ai-novel/shared/types/api";
import type {
  BookOpeningSessionState,
  BookOpeningSessionSummary,
  LaunchBookOpeningInput,
  LaunchBookOpeningResult,
  SendBookOpeningMessageInput,
} from "@ai-novel/shared/types/director/bookOpeningAgent";
import { apiClient } from "./client";

const inline = { errorPresentation: "inline" } as const;

export function bookOpeningAgentTurnStreamUrl(sessionId: string, turnId: string): string {
  return `/api/director-next/book-opening-agent/sessions/${encodeURIComponent(sessionId)}/turns/${encodeURIComponent(turnId)}/stream`;
}

export async function listBookOpeningSessions(): Promise<ApiResponse<BookOpeningSessionSummary[]>> {
  return (await apiClient.get<ApiResponse<BookOpeningSessionSummary[]>>(
    "/director-next/book-opening-agent/sessions",
    inline,
  )).data;
}

export async function getBookOpeningSession(sessionId: string): Promise<ApiResponse<BookOpeningSessionState>> {
  return (await apiClient.get<ApiResponse<BookOpeningSessionState>>(
    `/director-next/book-opening-agent/sessions/${encodeURIComponent(sessionId)}`,
    inline,
  )).data;
}

export async function sendBookOpeningMessage(
  sessionId: string,
  input: SendBookOpeningMessageInput,
): Promise<ApiResponse<{ turnId: string }>> {
  return (await apiClient.post<ApiResponse<{ turnId: string }>>(
    `/director-next/book-opening-agent/sessions/${encodeURIComponent(sessionId)}/messages`,
    input,
    inline,
  )).data;
}

export async function interruptBookOpeningTurn(
  sessionId: string,
  turnId: string,
): Promise<ApiResponse<void>> {
  return (await apiClient.post<ApiResponse<void>>(
    `/director-next/book-opening-agent/sessions/${encodeURIComponent(sessionId)}/turns/${encodeURIComponent(turnId)}/interrupt`,
    undefined,
    inline,
  )).data;
}

export async function launchBookOpeningSession(
  sessionId: string,
  input: LaunchBookOpeningInput,
): Promise<ApiResponse<LaunchBookOpeningResult>> {
  return (await apiClient.post<ApiResponse<LaunchBookOpeningResult>>(
    `/director-next/book-opening-agent/sessions/${encodeURIComponent(sessionId)}/launch`,
    input,
    inline,
  )).data;
}
