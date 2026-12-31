import { z } from "zod";
import { LOCAL_AGENTS, type AgentSelection } from "@ai-novel/shared/types/localAgents";

export const modelId = z.string().trim().min(1).max(300).regex(/^[^\s\x00-\x1f-][^\x00-\x1f]*$/);
export const effortId = z.string().regex(/^[\w][\w.-]{0,49}$/);
export const contextWindow = z.number().int().positive().max(100_000_000);
export const agentSelection = z.object({ provider: z.enum(LOCAL_AGENTS), model: modelId, effort: effortId.optional(), contextWindow: contextWindow.optional() });
export interface AgentRequest extends AgentSelection {
  system: string;
  text: string;
  signal: AbortSignal;
}
export interface AgentUsage {
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
}
export type AgentOutput = { text: string; usage?: AgentUsage; contextWindow?: number };
