import type { ApiResponse } from "@ai-novel/shared/types/api";
import type {
  BookOpeningSessionState,
  BookOpeningSessionSummary,
  BookOpeningTrialPreference,
  CreateBookOpeningTrialSceneInput,
  LaunchBookOpeningInput,
  LaunchBookOpeningResult,
  SendBookOpeningMessageInput,
} from "@ai-novel/shared/types/director/bookOpeningAgent";
import type {
  BookEndingOptionsResult,
  SuggestBookEndingOptionsInput,
} from "@ai-novel/shared/types/director/bookGoal";
import { apiClient } from "./client";

const inline = { errorPresentation: "inline" } as const;

export function bookOpeningAgentTurnStreamUrl(sessionId: string, turnId: string): string {
  return `/api/director-next/book-opening-agent/sessions/${encodeURIComponent(sessionId)}/turns/${encodeURIComponent(turnId)}/stream`;
}

export function bookOpeningTrialStreamUrl(sessionId: string, trialId: string): string {
  return `/api/director-next/book-opening-agent/sessions/${encodeURIComponent(sessionId)}/trials/${encodeURIComponent(trialId)}/stream`;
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
    { ...inline, timeout: 120000 },
  )).data;
}

export async function suggestBookOpeningEndingOptions(
  sessionId: string,
  input: SuggestBookEndingOptionsInput = {},
): Promise<ApiResponse<BookEndingOptionsResult>> {
  return (await apiClient.post<ApiResponse<BookEndingOptionsResult>>(
    `/director-next/book-opening-agent/sessions/${encodeURIComponent(sessionId)}/ending-options`,
    input,
    { ...inline, timeout: 120000 },
  )).data;
}

export async function createBookOpeningTrialScene(
  sessionId: string,
  input: CreateBookOpeningTrialSceneInput,
): Promise<ApiResponse<{ trialId: string }>> {
  return (await apiClient.post<ApiResponse<{ trialId: string }>>(
    `/director-next/book-opening-agent/sessions/${encodeURIComponent(sessionId)}/trials`,
    input,
    inline,
  )).data;
}

export async function interruptBookOpeningTrialScene(
  sessionId: string,
  trialId: string,
): Promise<ApiResponse<void>> {
  return (await apiClient.post<ApiResponse<void>>(
    `/director-next/book-opening-agent/sessions/${encodeURIComponent(sessionId)}/trials/${encodeURIComponent(trialId)}/interrupt`,
    undefined,
    inline,
  )).data;
}

export async function adoptBookOpeningTrialScene(
  sessionId: string,
  trialId: string,
): Promise<ApiResponse<{ adoptedTrialPreference: BookOpeningTrialPreference }>> {
  return (await apiClient.post<ApiResponse<{ adoptedTrialPreference: BookOpeningTrialPreference }>>(
    `/director-next/book-opening-agent/sessions/${encodeURIComponent(sessionId)}/trials/${encodeURIComponent(trialId)}/adopt`,
    undefined,
    inline,
  )).data;
}

export async function clearAdoptedBookOpeningTrialScene(
  sessionId: string,
): Promise<ApiResponse<void>> {
  return (await apiClient.delete<ApiResponse<void>>(
    `/director-next/book-opening-agent/sessions/${encodeURIComponent(sessionId)}/trials/adoption`,
    inline,
  )).data;
}

export async function deleteBookOpeningTrialScene(
  sessionId: string,
  trialId: string,
): Promise<ApiResponse<void>> {
  return (await apiClient.delete<ApiResponse<void>>(
    `/director-next/book-opening-agent/sessions/${encodeURIComponent(sessionId)}/trials/${encodeURIComponent(trialId)}`,
    inline,
  )).data;
}

export async function discardAllBookOpeningTrialScenes(
  sessionId: string,
): Promise<ApiResponse<void>> {
  return (await apiClient.delete<ApiResponse<void>>(
    `/director-next/book-opening-agent/sessions/${encodeURIComponent(sessionId)}/trials`,
    inline,
  )).data;
}
