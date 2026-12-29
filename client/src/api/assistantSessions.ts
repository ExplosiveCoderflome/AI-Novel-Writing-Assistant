import type { ApiResponse } from "@ai-novel/shared/types/api";
import type {
  AssistantAttachmentInput,
  AssistantCompressedSummary,
  AssistantContextConfig,
  AssistantKind,
  AssistantSessionCleanupInput,
  AssistantSessionCleanupResult,
  AssistantSessionRetentionPolicy,
  AssistantSessionSummary,
  AssistantVisionCapability,
  CompressAssistantSessionInput,
  CreateAssistantSessionInput,
  PrepareAssistantAttachmentInput,
  UpdateAssistantSessionInput,
} from "@ai-novel/shared/types/assistantEnhancements";
import { apiClient } from "./client";

const inline = { errorPresentation: "inline" } as const;

export async function listAssistantSessions(
  assistantKind: AssistantKind,
  resourceId: string,
): Promise<ApiResponse<AssistantSessionSummary[]>> {
  return (await apiClient.get<ApiResponse<AssistantSessionSummary[]>>(
    `/assistant-sessions/${assistantKind}/${encodeURIComponent(resourceId)}/sessions`,
    inline,
  )).data;
}

export async function createAssistantSession(
  assistantKind: AssistantKind,
  resourceId: string,
  input: CreateAssistantSessionInput = {},
): Promise<ApiResponse<{
  sessionId: string;
  assistantKind: AssistantKind;
  resourceId: string;
  title: string;
  customTitle: string | null;
  contextConfig?: AssistantContextConfig;
  createdAt: string;
  updatedAt: string;
}>> {
  return (await apiClient.post(
    `/assistant-sessions/${assistantKind}/${encodeURIComponent(resourceId)}/sessions`,
    input,
    inline,
  )).data;
}

export async function updateAssistantSession(
  assistantKind: AssistantKind,
  resourceId: string,
  sessionId: string,
  input: UpdateAssistantSessionInput,
): Promise<ApiResponse<{
  sessionId: string;
  customTitle: string | null;
  contextConfig?: AssistantContextConfig;
  compressedSummary: AssistantCompressedSummary | null;
  updatedAt: string;
}>> {
  return (await apiClient.patch(
    `/assistant-sessions/${assistantKind}/${encodeURIComponent(resourceId)}/sessions/${encodeURIComponent(sessionId)}`,
    input,
    inline,
  )).data;
}

export async function deleteAssistantSession(
  assistantKind: AssistantKind,
  resourceId: string,
  sessionId: string,
  options?: { force?: boolean },
): Promise<ApiResponse<void>> {
  return (await apiClient.delete(
    `/assistant-sessions/${assistantKind}/${encodeURIComponent(resourceId)}/sessions/${encodeURIComponent(sessionId)}`,
    { ...inline, params: options?.force ? { force: "true" } : undefined },
  )).data;
}

export async function compressAssistantSession(
  assistantKind: AssistantKind,
  resourceId: string,
  sessionId: string,
  input: CompressAssistantSessionInput = {},
): Promise<ApiResponse<AssistantCompressedSummary>> {
  return (await apiClient.post<ApiResponse<AssistantCompressedSummary>>(
    `/assistant-sessions/${assistantKind}/${encodeURIComponent(resourceId)}/sessions/${encodeURIComponent(sessionId)}/compress`,
    input,
    { ...inline, timeout: 120_000 },
  )).data;
}

export async function clearAssistantSessionSummary(
  assistantKind: AssistantKind,
  resourceId: string,
  sessionId: string,
): Promise<ApiResponse<void>> {
  return (await apiClient.delete(
    `/assistant-sessions/${assistantKind}/${encodeURIComponent(resourceId)}/sessions/${encodeURIComponent(sessionId)}/summary`,
    inline,
  )).data;
}

export async function getAssistantRetentionPolicy(): Promise<ApiResponse<AssistantSessionRetentionPolicy>> {
  return (await apiClient.get<ApiResponse<AssistantSessionRetentionPolicy>>(
    "/assistant-sessions/retention-policy",
    inline,
  )).data;
}

export async function saveAssistantRetentionPolicy(
  policy: AssistantSessionRetentionPolicy,
): Promise<ApiResponse<AssistantSessionRetentionPolicy>> {
  return (await apiClient.put<ApiResponse<AssistantSessionRetentionPolicy>>(
    "/assistant-sessions/retention-policy",
    policy,
    inline,
  )).data;
}

export async function cleanupAssistantSessions(
  input: AssistantSessionCleanupInput,
): Promise<ApiResponse<AssistantSessionCleanupResult>> {
  return (await apiClient.post<ApiResponse<AssistantSessionCleanupResult>>(
    "/assistant-sessions/cleanup",
    input,
    inline,
  )).data;
}

export async function getAssistantVisionCapability(params: {
  assistantKind: AssistantKind;
  novelId?: string;
  provider?: string;
  model?: string;
}): Promise<ApiResponse<AssistantVisionCapability>> {
  return (await apiClient.get<ApiResponse<AssistantVisionCapability>>(
    "/assistant-sessions/vision-capability",
    { ...inline, params },
  )).data;
}

export async function prepareAssistantAttachment(
  input: PrepareAssistantAttachmentInput,
): Promise<ApiResponse<AssistantAttachmentInput>> {
  return (await apiClient.post<ApiResponse<AssistantAttachmentInput>>(
    "/assistant-sessions/attachments/prepare",
    input,
    { ...inline, timeout: 60_000 },
  )).data;
}
