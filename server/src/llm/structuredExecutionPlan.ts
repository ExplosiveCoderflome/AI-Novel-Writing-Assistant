import type { ZodType } from "zod";
import type {
  LLMProvider,
  ProviderAuthMode,
  ProviderRequestProtocol,
  ReasoningEffort,
} from "@ai-novel/shared/types/llm";
import type { LlmOutputBudgetTrace } from "@ai-novel/shared/types/llmUsage";
import type { ModelRouteRequestProtocol } from "@ai-novel/shared/types/novel";
import type { PromptInvocationMeta } from "../prompting/core/promptTypes";
import { toStructuredOutputStrategy, type TaskType } from "./modelRouter";
import type { StructuredFallbackSettings } from "./structuredFallbackSettings";
import {
  schemaAllowsTopLevelArray,
  structuredStrategySequence,
  type StructuredOutputProfile,
  type StructuredOutputStrategy,
} from "./structuredOutput";

export const STRUCTURED_REPAIR_TEMPERATURE = 0.15;

/**
 * Single source of truth for structured execution strategy order and per-attempt
 * client option construction, shared between production preflight and runtime invocation.
 */
export function resolveStructuredTargetStrategyOrder<T>(input: {
  profile: StructuredOutputProfile;
  schema: ZodType<T>;
  requestProtocol: ProviderRequestProtocol | ModelRouteRequestProtocol;
  preferredStrategy?: StructuredOutputStrategy | null;
}): StructuredOutputStrategy[] {
  if (input.requestProtocol === "anthropic") {
    return ["prompt_json"];
  }
  const sequence = structuredStrategySequence(input.profile, input.schema);
  const preferred = input.preferredStrategy ?? null;
  if (
    preferred
    && !schemaAllowsTopLevelArray(input.schema)
    && !input.profile.failedModes?.includes(preferred === "prompt_json" ? "prompt_only" : preferred)
  ) {
    return [preferred, ...sequence.filter((strategy) => strategy !== preferred)];
  }
  return sequence;
}

export function computeStructuredAttemptTemperature(
  baseTemperature: number,
  strategyIndex: number,
): number {
  return strategyIndex === 0 ? baseTemperature : Math.min(baseTemperature, 0.2);
}

export function buildStructuredFallbackTargetOptions(input: {
  fallback: StructuredFallbackSettings;
  taskType?: TaskType;
  reasoningEnabled?: boolean;
}) {
  return {
    provider: input.fallback.provider,
    model: input.fallback.model,
    temperature: input.fallback.temperature,
    reasoningEnabled: input.reasoningEnabled,
    maxTokens: input.fallback.maxTokens ?? undefined,
    taskType: input.taskType ?? ("planner" as TaskType),
    requestProtocol: input.fallback.requestProtocol ?? ("auto" as ModelRouteRequestProtocol),
    structuredStrategy: toStructuredOutputStrategy(input.fallback.structuredResponseFormat) ?? undefined,
    reasoningEffort: input.fallback.reasoningEffort,
  };
}

export interface StructuredAttemptOptionSource {
  provider: LLMProvider;
  model: string;
  apiKey?: string;
  baseURL?: string;
  authMode?: ProviderAuthMode;
  temperature: number;
  maxTokens?: number;
  automaticMaxTokens?: number;
  budgetTrace?: LlmOutputBudgetTrace;
  reasoningEnabled?: boolean;
  /** Explicit caller/fallback override only; never provider-default-derived reasoning effort. */
  reasoningEffort?: ReasoningEffort | null;
  requestProtocol?: ProviderRequestProtocol | ModelRouteRequestProtocol;
}

export function buildStructuredAttemptClientOptions(input: {
  target: StructuredAttemptOptionSource;
  strategy: StructuredOutputStrategy;
  temperature: number;
  timeoutMs?: number;
  taskType?: TaskType;
  promptMeta?: PromptInvocationMeta;
}) {
  return {
    fallbackProvider: "deepseek" as LLMProvider,
    ...(input.target.apiKey !== undefined ? { apiKey: input.target.apiKey } : {}),
    baseURL: input.target.baseURL,
    authMode: input.target.authMode,
    model: input.target.model,
    temperature: input.temperature,
    reasoningEnabled: input.target.reasoningEnabled,
    reasoningEffort: input.target.reasoningEffort,
    maxTokens: input.target.maxTokens,
    ...(input.target.automaticMaxTokens !== undefined ? { automaticMaxTokens: input.target.automaticMaxTokens } : {}),
    budgetOrigin: input.target.automaticMaxTokens !== undefined && input.target.maxTokens === undefined
      ? undefined
      : input.target.budgetTrace,
    timeoutMs: input.timeoutMs,
    taskType: input.taskType ?? ("planner" as TaskType),
    ...(input.promptMeta !== undefined ? { promptMeta: input.promptMeta } : {}),
    executionMode: "structured" as const,
    structuredStrategy: input.strategy,
    requestProtocol: input.target.requestProtocol,
  };
}

export function buildStructuredRepairClientOptions(input: {
  provider?: LLMProvider;
  model?: string;
  apiKey?: string;
  baseURL?: string;
  authMode?: ProviderAuthMode;
  maxTokens?: number;
  timeoutMs?: number;
  taskType?: TaskType;
  reasoningEnabled?: boolean;
  /** Explicit caller/fallback override only; never provider-default-derived reasoning effort. */
  reasoningEffort?: ReasoningEffort | null;
  requestProtocol?: ProviderRequestProtocol | ModelRouteRequestProtocol;
  promptMeta?: PromptInvocationMeta;
}) {
  return {
    fallbackProvider: "deepseek" as LLMProvider,
    ...(input.apiKey !== undefined ? { apiKey: input.apiKey } : {}),
    baseURL: input.baseURL,
    authMode: input.authMode,
    model: input.model,
    temperature: STRUCTURED_REPAIR_TEMPERATURE,
    maxTokens: input.maxTokens,
    timeoutMs: input.timeoutMs,
    taskType: input.taskType ?? ("planner" as TaskType),
    reasoningEnabled: input.reasoningEnabled,
    reasoningEffort: input.reasoningEffort,
    requestProtocol: input.requestProtocol,
    ...(input.promptMeta !== undefined ? { promptMeta: input.promptMeta } : {}),
    executionMode: "structured" as const,
    structuredStrategy: "prompt_json" as const,
  };
}
