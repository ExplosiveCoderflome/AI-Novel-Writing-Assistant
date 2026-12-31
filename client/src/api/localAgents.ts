import type { AgentDiscovery, AgentSelection, LocalAgentId } from "@ai-novel/shared/types/localAgents";
import type { ApiResponse } from "@ai-novel/shared/types/api";
import type { LLMSelectionSettings } from "./settings";
import { apiClient } from "./client";

const endpoint = "/llm/local-agents";
const inline = { errorPresentation: "inline" as const };

export async function discoverAgents(signal: AbortSignal) {
  const response = await apiClient.get<ApiResponse<AgentDiscovery>>(endpoint, {
    ...inline, signal, params: { refresh: 1 }, timeout: 25_000,
  });
  return response.data.data!;
}

export async function testAgent(selection: AgentSelection, signal: AbortSignal) {
  const response = await apiClient.post<ApiResponse<{
    structured: boolean; elapsedMs: number; contextWindow?: number;
  }>>(endpoint + "/test", selection, { ...inline, signal, timeout: 100_000 });
  return response.data.data!;
}

export async function saveAgent(input: AgentSelection & { useForWriting: boolean }) {
  const response = await apiClient.put<ApiResponse<{
    activeSelection: LLMSelectionSettings | null; initialized: number;
  }>>(endpoint, input, inline);
  return response.data.data!;
}

export async function disableAgent(provider: LocalAgentId) {
  await apiClient.post(endpoint + "/disable", { provider }, inline);
}
