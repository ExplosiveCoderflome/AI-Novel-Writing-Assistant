import { HumanMessage, SystemMessage, type BaseMessage } from "@langchain/core/messages";
import type { LLMProvider, ProviderAuthMode, ReasoningEffort } from "@ai-novel/shared/types/llm";
import type { ModelRouteRequestProtocol } from "@ai-novel/shared/types/novel";
import { declarePromptCacheBoundary, getPromptCacheBoundary } from "../platform/llm/cache";
import { formatImageContentPart, redactInlineImageDataUrls } from "./debugLogging";
import { resolveLLMClientOptions, type ResolvedLLMClientOptions } from "./factory";
import { matchesModelRouteIdentity, resolveModel, toStructuredOutputStrategy, type TaskType } from "./modelRouter";
import {
  resolveStructuredOutputProfile,
  type StructuredOutputProfile,
  type StructuredOutputStrategy,
} from "./structuredOutput";

export interface StructuredAttemptTarget {
  provider: LLMProvider;
  model: string;
  apiKey?: string;
  baseURL?: string;
  authMode?: ProviderAuthMode;
  temperature: number;
  reasoningEnabled?: boolean;
  reasoningEffort?: ReasoningEffort | null;
  maxTokens?: number;
  automaticMaxTokens?: number;
  budgetTrace?: ResolvedLLMClientOptions["budgetTrace"];
  profile: StructuredOutputProfile;
  requestProtocol: ResolvedLLMClientOptions["requestProtocol"];
  preferredStrategy: StructuredOutputStrategy | null;
}

const DEFAULT_TRANSPORT_RETRY_COUNT = 1;
const MAX_TRANSPORT_RETRY_COUNT = 3;

export function normalizeTransportRetryCount(value: number | undefined): number {
  if (!Number.isFinite(value)) {
    return DEFAULT_TRANSPORT_RETRY_COUNT;
  }
  return Math.min(MAX_TRANSPORT_RETRY_COUNT, Math.max(0, Math.floor(value!)));
}

export function computeTransportRetryDelayMs(retryAttempt: number, retryAfterMs?: number | null): number {
  return retryAfterMs ?? Math.min(2_000, 500 * 2 ** (retryAttempt - 1));
}

export function waitForTransportRetry(
  signal: AbortSignal | undefined,
  retryAttempt: number,
  retryAfterMs?: number | null,
): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(signal.reason ?? new Error("请求已取消。"));
  }
  const delayMs = computeTransportRetryDelayMs(retryAttempt, retryAfterMs);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, delayMs);
    const onAbort = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      reject(signal?.reason ?? new Error("请求已取消。"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export function buildInvokeMessages(input: {
  label: string;
  messages?: BaseMessage[];
  systemPrompt?: string;
  userPrompt?: string;
}): BaseMessage[] {
  if (Array.isArray(input.messages) && input.messages.length > 0) {
    const messages = [...input.messages];
    const boundary = getPromptCacheBoundary(input.messages);
    if (boundary) declarePromptCacheBoundary(messages, boundary);
    return messages;
  }
  if (typeof input.systemPrompt === "string" && typeof input.userPrompt === "string") {
    return [new SystemMessage(input.systemPrompt), new HumanMessage(input.userPrompt)];
  }
  throw new Error(`[${input.label}] missing prompt messages.`);
}

export function formatLivePrompt(messages: BaseMessage[]): string {
  return messages.map((message, index) => {
    const role = message._getType?.() ?? `message_${index + 1}`;
    let content: string;
    if (typeof message.content === "string") {
      content = redactInlineImageDataUrls(message.content);
    } else if (Array.isArray(message.content)) {
      content = message.content.map((part) => {
        if (typeof part === "string") return redactInlineImageDataUrls(part);
        const imageSummary = formatImageContentPart(part);
        if (imageSummary !== null) {
          return imageSummary;
        }
        if (part && typeof part === "object") {
          const candidate = part as { text?: unknown };
          if (typeof candidate.text === "string") {
            return redactInlineImageDataUrls(candidate.text);
          }
        }
        return redactInlineImageDataUrls(JSON.stringify(part));
      }).join("\n");
    } else {
      content = redactInlineImageDataUrls(JSON.stringify(message.content));
    }
    return `[${role}]\n${content}`;
  }).join("\n\n");
}

export async function resolveAttemptTarget(input: {
  provider?: LLMProvider;
  model?: string;
  apiKey?: string;
  baseURL?: string;
  authMode?: ProviderAuthMode;
  temperature?: number;
  reasoningEnabled?: boolean;
  reasoningEffort?: ReasoningEffort | null;
  maxTokens?: number;
  automaticMaxTokens?: number;
  taskType?: TaskType;
  requestProtocol?: ModelRouteRequestProtocol;
  structuredStrategy?: StructuredOutputStrategy;
}): Promise<StructuredAttemptTarget> {
  // The route preference applies whenever the caller did not pick a strategy
  // explicitly. An explicit provider/model must not hide it: callers such as
  // the director always pass the launch identity, and the identity match below
  // already confines the route to calls targeting the same provider/model.
  const shouldResolveRoutePreference = Boolean(
    input.taskType
      && input.structuredStrategy == null,
  );
  const route = shouldResolveRoutePreference ? await resolveModel(input.taskType!) : null;
  const resolved = await resolveLLMClientOptions(input.provider, {
    fallbackProvider: "deepseek",
    apiKey: input.apiKey,
    baseURL: input.baseURL,
    authMode: input.authMode,
    model: input.model,
    temperature: input.temperature,
    reasoningEnabled: input.reasoningEnabled,
    reasoningEffort: input.reasoningEffort,
    maxTokens: input.maxTokens,
    automaticMaxTokens: input.automaticMaxTokens,
    taskType: input.taskType,
    requestProtocol: input.requestProtocol,
    structuredStrategy: input.structuredStrategy,
    executionMode: "plain",
  });
  const preferredStrategy = input.structuredStrategy ?? (route
    && matchesModelRouteIdentity(resolved, route)
    ? toStructuredOutputStrategy(route.structuredResponseFormat)
    : null);
  return {
    provider: resolved.provider,
    model: resolved.model,
    apiKey: input.apiKey,
    baseURL: resolved.baseURL,
    authMode: resolved.authMode,
    temperature: resolved.temperature,
    reasoningEnabled: input.reasoningEnabled,
    // Keep explicit caller/fallback overrides distinct from provider-derived defaults so
    // structured execution and production preflight resolve the exact same reasoning behavior.
    reasoningEffort: input.reasoningEffort,
    maxTokens: resolved.maxTokens,
    budgetTrace: resolved.budgetTrace,
    requestProtocol: resolved.requestProtocol,
    preferredStrategy,
    profile: resolveStructuredOutputProfile({
      provider: resolved.provider,
      model: resolved.model,
      baseURL: resolved.baseURL,
      executionMode: "structured",
      requestProtocol: resolved.requestProtocol,
    }),
  };
}
