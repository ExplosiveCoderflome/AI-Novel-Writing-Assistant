import { createLlmLiveRetryMessage, LLM_LIVE_SYSTEM_MESSAGES } from "@ai-novel/shared/types/llmLive";
import { implicatesStructuredMode, recordFailedMode, runWithInvocationChain, observeInvocationParse } from "./compatibility";
import {
  ProductionBudgetExceededError,
  ProductionVersionConflictError,
} from "../modules/production/common";
import { redactInvocationPayload } from "../platform/llm/usage";
import { formatModelError } from "@ai-novel/shared/errors";
import { declarePromptCacheBoundary, getPromptCacheBoundary } from "../platform/llm/cache";
import { toJSONSchema } from "zod";
import { randomUUID } from "node:crypto";
import { beginStructuredDiagnostic, finishStructuredDiagnostic, type StructuredDiagnosticContext } from "../platform/llm/diagnostics/StructuredDiagnosticStore";
import { describeProviderDefaultTruncation, describeStructuredTransportFailure, emptyResponseEvidence, observeStructuredChunk, classifyResponseEvidence, terminalResponseReason } from "../platform/llm/diagnostics/structuredEvidence";
import type { ZodType } from "zod";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import type { BaseMessage } from "@langchain/core/messages";
import type { LLMProvider, ProviderAuthMode, ReasoningEffort } from "@ai-novel/shared/types/llm";
import type { TaskType } from "./modelRouter";
import type { ModelRouteRequestProtocol } from "@ai-novel/shared/types/novel";
import {
  createLLMFromResolvedOptions,
  resolveLLMClientOptions,
  type ResolvedLLMClientOptions,
} from "./factory";
import { matchesModelRouteIdentity, resolveModel, toStructuredOutputStrategy } from "./modelRouter";
import {
  buildStructuredAttemptClientOptions,
  buildStructuredFallbackTargetOptions,
  computeStructuredAttemptTemperature,
  resolveStructuredTargetStrategyOrder,
} from "./structuredExecutionPlan";
import {
  buildStructuredCallOptions,
  classifyStructuredOutputFailure,
  extractStructuredOutputErrorCategory,
  resolveStructuredOutputProfile,
  schemaAllowsTopLevelArray,
  selectStructuredOutputStrategy,
  describeEmptyResponseMessage,
  describeStructuredResponseFailure,
  StructuredOutputError,
  type StructuredFallbackErrorEntry,
  type StructuredOutputErrorCategory,
  type StructuredOutputProfile,
  type StructuredOutputStrategy,
} from "./structuredOutput";
import { getStructuredFallbackSettings } from "./structuredFallbackSettings";
import { resolveStructuredFallbackPlan, type StructuredFallbackCandidate } from "./structuredFallbackPlan";
import { classifyFallbackEligibility, isTerminalFallbackError } from "./fallbackEligibility";
import { targetHealthRegistry } from "./targetHealthRegistry";
import { isLlmLiveFactoryObservationEnabled } from "../platform/llm/live/liveConfig";
import { getActiveLlmLiveContext, runWithActiveLlmLiveSession, runWithLlmLiveAttemptKind } from "../platform/llm/live/liveContext";
import type { LlmLiveSession } from "../platform/llm/live/LlmLiveBroker";
import { extractLlmTokenUsage, mergeStreamTokenUsage, sumTokenUsage, type LlmTokenUsageSnapshot } from "./usageTracking";
import { resolveDefaultStreamIdleTimeoutMs, runWithEnforcedTimeout } from "./invokeTimeout";
import { beginLlmLiveSession } from "../platform/llm/live/llmLiveSession";
import {
  buildStructuredError,
  logStructuredInvokeEvent,
  parseStructuredLlmRawContentDetailed,
  wrapStructuredInvokeError,
  type StructuredInvokeResult,
} from "./structuredInvokeParser";
import { toText } from "../services/novel/novelP0Utils";
import type { PromptInvocationMeta } from "../prompting/core/promptTypes";
import { ReasoningStreamCollector } from "./reasoning";
import { claimModelRequest, currentModelRequestBudget } from "../platform/llm/retries";
import { formatImageContentPart, redactInlineImageDataUrls } from "./debugLogging";

export {
  parseStructuredLlmRawContentDetailed,
  shouldUseJsonObjectResponseFormat,
  type StructuredInvokeRawParseInput,
  type StructuredInvokeResult,
} from "./structuredInvokeParser";

export interface StructuredInvokeInput<T> {
  diagnosticContext?: StructuredDiagnosticContext;
  systemPrompt?: string;
  userPrompt?: string;
  messages?: BaseMessage[];
  schema: ZodType<T>;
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
  timeoutMs?: number;
  idleTimeoutMs?: number;
  transportRetryCount?: number;
  onTransportRetry?: (info: {
    attempt: number;
    maxRetries: number;
    delayMs: number;
    reason: string;
  }) => void;
  signal?: AbortSignal;
  taskType?: TaskType;
  requestProtocol?: ModelRouteRequestProtocol;
  structuredStrategy?: StructuredOutputStrategy;
  label: string;
  maxRepairAttempts?: number;
  fallbackMaxRepairAttempts?: number;
  repairGuidance?: string;
  promptMeta?: PromptInvocationMeta;
  disableFallbackModel?: boolean;
}

interface StructuredAttemptTarget {
  provider: LLMProvider;
  model: string;
  apiKey?: string;
  baseURL?: string;
  authMode?: ProviderAuthMode;
  temperature: number;
  reasoningEnabled?: boolean;
  reasoningEffort?: ReasoningEffort | null;
  maxTokens?: number;
  budgetTrace?: ResolvedLLMClientOptions["budgetTrace"];
  profile: StructuredOutputProfile;
  requestProtocol: ResolvedLLMClientOptions["requestProtocol"];
  preferredStrategy: StructuredOutputStrategy | null;
}

const DEFAULT_TRANSPORT_RETRY_COUNT = 1;
const MAX_TRANSPORT_RETRY_COUNT = 3;

function normalizeTransportRetryCount(value: number | undefined): number {
  if (!Number.isFinite(value)) {
    return DEFAULT_TRANSPORT_RETRY_COUNT;
  }
  return Math.min(MAX_TRANSPORT_RETRY_COUNT, Math.max(0, Math.floor(value!)));
}

function computeTransportRetryDelayMs(retryAttempt: number, retryAfterMs?: number | null): number {
  return retryAfterMs ?? Math.min(2_000, 500 * 2 ** (retryAttempt - 1));
}

function waitForTransportRetry(signal: AbortSignal | undefined, retryAttempt: number, retryAfterMs?: number | null): Promise<void> {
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

function buildInvokeMessages<T>(input: StructuredInvokeInput<T>): BaseMessage[] {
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

async function resolveAttemptTarget(input: {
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

async function invokeStructuredAttempt<T>(input: {
  baseInput: StructuredInvokeInput<T>;
  target: StructuredAttemptTarget;
  strategy: StructuredOutputStrategy;
  strategyIndex: number;
  fallbackAvailable: boolean;
  fallbackUsed: boolean;
  routeDegraded?: boolean;
  routeDegradedReason?: string | null;
  primaryErrorSummary?: string | null;
  reusableLiveSession?: LlmLiveSession;
}): Promise<StructuredInvokeResult<T>> {
  const attemptTemperature = computeStructuredAttemptTemperature(input.target.temperature, input.strategyIndex);
  const resolved = await resolveLLMClientOptions(
    input.target.provider,
    {
      ...buildStructuredAttemptClientOptions({
        target: input.target,
        strategy: input.strategy,
        temperature: attemptTemperature,
        timeoutMs: input.baseInput.timeoutMs,
        taskType: input.baseInput.taskType,
        promptMeta: input.baseInput.promptMeta,
      }),
      ...(input.routeDegraded ? { routeDegraded: true } : {}),
      ...(input.routeDegradedReason !== undefined ? { routeDegradedReason: input.routeDegradedReason } : {}),
      ...(input.primaryErrorSummary !== undefined ? { primaryErrorSummary: input.primaryErrorSummary } : {}),
      ...(input.fallbackUsed ? { fallbackUsed: true } : {}),
    },
  );
  const llm = createLLMFromResolvedOptions(resolved);
  const invokeOptions = buildStructuredCallOptions({
    strategy: input.strategy,
    schema: input.baseInput.schema,
    label: input.baseInput.label,
  });
  if (input.baseInput.signal) {
    invokeOptions.signal = input.baseInput.signal;
  }

  const messages = buildInvokeMessages(input.baseInput);
  // Registry messages already include schema hints and may be frozen by production preflight.
  if (!input.baseInput.promptMeta && (input.strategy === "prompt_json" || input.strategy === "json_object")) {
    messages.push(new HumanMessage(`Return only JSON matching this schema: ${JSON.stringify(toJSONSchema(input.baseInput.schema, { unrepresentable: "any" }))}`));
  }
  logStructuredInvokeEvent({
    event: "invoke_start",
    label: input.baseInput.label,
    provider: resolved.provider,
    model: resolved.model,
    taskType: input.baseInput.taskType,
    strategy: input.strategy,
    fallbackUsed: input.fallbackUsed,
    reasoningForcedOff: resolved.reasoningForcedOff,
  });
  const startedAt = Date.now();
  const promptText = formatLivePrompt(messages);
  const factoryObserveActive = isLlmLiveFactoryObservationEnabled() ? getActiveLlmLiveContext() : undefined;
  const ownsLiveSession = !factoryObserveActive;
  const liveSession = factoryObserveActive?.session ?? input.reusableLiveSession ?? beginLlmLiveSession({
    label: input.baseInput.label,
    mode: "structured",
    promptMeta: input.baseInput.promptMeta,
    provider: resolved.provider,
    model: resolved.model,
    promptText,
    reasoningEnabled: resolved.reasoningEnabled,
  });
  if (factoryObserveActive || input.reusableLiveSession) {
    liveSession.bindTarget({
      provider: resolved.provider,
      model: resolved.model,
      reasoningEnabled: resolved.reasoningEnabled,
      promptText,
    });
  }
  const evidence = emptyResponseEvidence(resolved.maxTokens, resolved.budgetTrace);
  let diagnosticId: string | null = null;
  let streamTokenUsage: LlmTokenUsageSnapshot | null = null;
  try {
    liveSession.phase("streaming", "模型正在返回结构化结果", LLM_LIVE_SYSTEM_MESSAGES.receivingStructured);
    diagnosticId = await beginStructuredDiagnostic({ meta: input.baseInput.promptMeta, context: input.baseInput.diagnosticContext,
      provider: resolved.provider, model: resolved.model, requestProtocol: resolved.requestProtocol,
      strategy: input.strategy, response: evidence });
    const collected = await runWithEnforcedTimeout({
      label: input.baseInput.label,
      timeoutMs: input.baseInput.timeoutMs,
      idleTimeoutMs: resolveDefaultStreamIdleTimeoutMs(input.baseInput.idleTimeoutMs),
      signal: input.baseInput.signal,
      run: async (signal, touchActivity) => {
        await claimModelRequest({configuration:resolved,input:messages,options:invokeOptions});
        const stream = await liveSession.observe(() => llm.stream(
          messages,
          signal ? { ...invokeOptions, signal } : invokeOptions,
        ));
        let rawContent = "";
        let tokenUsage: LlmTokenUsageSnapshot | null = null;
        const reasoningCollector = new ReasoningStreamCollector();
        for await (const chunk of stream) {
          touchActivity?.();
          const toolChunk = chunk as typeof chunk & { tool_call_chunks?: Array<{ args?: string }> };
          const content = input.strategy === "tool_calling"
            ? (toolChunk.tool_call_chunks ?? []).map((call) => call.args ?? "").join("")
            : toText(chunk.content);
          observeStructuredChunk(evidence, chunk);
          const reasoning = reasoningCollector.push(chunk, content);
          evidence.reasoningChars += reasoning.length;
          liveSession.reasoning(reasoning);
          rawContent += content;
          evidence.contentChars = rawContent.trim().length;
          liveSession.delta(content);
          tokenUsage = mergeStreamTokenUsage(tokenUsage, extractLlmTokenUsage(chunk));
          streamTokenUsage = tokenUsage;
        }
        const tail = reasoningCollector.flush();
        evidence.reasoningChars += tail.length;
        liveSession.reasoning(tail);
        return { rawContent, tokenUsage };
      },
    });
    const rawContent = collected.rawContent;
    evidence.failureReason = classifyResponseEvidence(evidence);
    if (terminalResponseReason(evidence.failureReason)) {
      const failure = describeStructuredResponseFailure(evidence.failureReason!, evidence);
      throw buildStructuredError({
        message: `[${input.baseInput.label}] ${failure.message}`,
        category: failure.category,
        strategy: input.strategy,
        retryWithNextStrategy: evidence.failureReason === "empty_response" && input.strategy !== "prompt_json",
        profile: resolved.structuredProfile ?? input.target.profile,
        fallbackAvailable: input.fallbackAvailable,
        fallbackUsed: input.fallbackUsed,
        reasoningForcedOff: resolved.reasoningForcedOff,
        response: evidence,
        tokenUsage: collected.tokenUsage,
      });
    }
    logStructuredInvokeEvent({
      event: "invoke_done",
      label: input.baseInput.label,
      provider: resolved.provider,
      model: resolved.model,
      taskType: input.baseInput.taskType,
      latencyMs: Date.now() - startedAt,
      rawChars: rawContent.length,
      strategy: input.strategy,
      fallbackUsed: input.fallbackUsed,
      reasoningForcedOff: resolved.reasoningForcedOff,
    });
    liveSession.phase("validating", "正在检查生成结果", LLM_LIVE_SYSTEM_MESSAGES.checking);
    let repairStarted = false;
    const parsed = await liveSession.observe(() => runWithLlmLiveAttemptKind("repair", () => parseStructuredLlmRawContentDetailed({
      rawContent,
      responseEvidence: evidence,
      diagnosticContext: input.baseInput.diagnosticContext,
      schema: input.baseInput.schema,
      tokenUsage: collected.tokenUsage,
      provider: resolved.provider,
      model: resolved.model,
      apiKey: input.target.apiKey,
      baseURL: resolved.baseURL,
      authMode: resolved.authMode,
      temperature: resolved.temperature,
      maxTokens: resolved.maxTokens,
      timeoutMs: input.baseInput.timeoutMs,
      idleTimeoutMs: input.baseInput.idleTimeoutMs,
      signal: input.baseInput.signal,
      taskType: input.baseInput.taskType,
      reasoningEnabled: input.target.reasoningEnabled,
      reasoningEffort: input.target.reasoningEffort,
      requestProtocol: resolved.requestProtocol,
      label: input.baseInput.label,
      maxRepairAttempts: input.baseInput.maxRepairAttempts ?? 1,
      repairGuidance: input.baseInput.repairGuidance,
      promptMeta: input.baseInput.promptMeta,
      repairMessages: currentModelRequestBudget() ? messages : undefined,
      onRepairOutputDelta: (content) => {
        if (!repairStarted) {
          repairStarted = true;
          liveSession.phase("repairing", "正在修复生成结果", LLM_LIVE_SYSTEM_MESSAGES.repairing);
        }
        liveSession.delta(content);
      },
      strategy: input.strategy,
      profile: resolved.structuredProfile ?? input.target.profile,
      fallbackAvailable: input.fallbackAvailable,
      fallbackUsed: input.fallbackUsed,
      reasoningForcedOff: resolved.reasoningForcedOff,
    })));
    if (ownsLiveSession) {
      liveSession.usage(parsed.tokenUsage ? {
        ...parsed.tokenUsage,
        reasoningTokens: parsed.tokenUsage.reasoningTokens ?? null,
      } : null);
    }
    evidence.durationMs = Date.now() - startedAt;
    evidence.failureReason = null;
    parsed.diagnostics.response = evidence;
    parsed.diagnostics.target = { provider: resolved.provider, model: resolved.model };
    parsed.diagnostics.attemptId = diagnosticId;
    if (input.routeDegraded) {
      parsed.diagnostics.routeDegraded = true;
      parsed.diagnostics.routeDegradedReason = input.routeDegradedReason ?? null;
      parsed.diagnostics.primaryErrorSummary = input.primaryErrorSummary ?? null;
    }
    await finishStructuredDiagnostic(diagnosticId, "succeeded", evidence);
    if (ownsLiveSession) {
      liveSession.complete();
    }
    return parsed;
  } catch (error) {
    if (ownsLiveSession) {
      liveSession.fail(error);
    }
    // A budget refusal raised inside beforeRequest proves no provider dispatch
    // happened. It must reach the production kernel typed so the run pauses with
    // the budget grant flow instead of an "unknown claims" pause; classifying it
    // as a transport error would destroy that signal and burn a transport retry
    // on a request that can never be dispatched.
    if (error instanceof ProductionBudgetExceededError || (error instanceof Error && error.name === "BookAnalysisBudgetExceededError")) {
      evidence.durationMs = Date.now() - startedAt;
      await finishStructuredDiagnostic(diagnosticId, "failed", evidence);
      throw error;
    }
    const category = error instanceof StructuredOutputError
      ? error.category
      : classifyStructuredOutputFailure({ error });
    logStructuredInvokeEvent({
      event: "invoke_error",
      label: input.baseInput.label,
      provider: resolved.provider,
      model: resolved.model,
      taskType: input.baseInput.taskType,
      latencyMs: Date.now() - startedAt,
      strategy: input.strategy,
      errorCategory: category,
      fallbackUsed: input.fallbackUsed,
      reasoningForcedOff: resolved.reasoningForcedOff,
    });
    let wrapped = wrapStructuredInvokeError({
      label: input.baseInput.label,
      error,
      strategy: input.strategy,
      profile: resolved.structuredProfile ?? input.target.profile,
      reasoningForcedOff: resolved.reasoningForcedOff,
      fallbackAvailable: input.fallbackAvailable,
      fallbackUsed: input.fallbackUsed,
    });
    const child = wrapped.diagnostics.response;
    if (child && child !== evidence) {
      evidence.failureReason ??= child.failureReason;
      evidence.httpStatus ??= child.httpStatus;
      evidence.providerCode ??= child.providerCode;
      evidence.retryAfterMs ??= child.retryAfterMs;
    }
    evidence.failureReason ??= classifyResponseEvidence(evidence, error, wrapped.category, input.baseInput.signal?.aborted);
    const transportMessage = !(error instanceof StructuredOutputError)
      && wrapped.category === "transport_error"
      && !terminalResponseReason(evidence.failureReason)
      ? describeStructuredTransportFailure({
        error,
        response: evidence,
        failureReason: evidence.failureReason,
        timeoutMs: input.baseInput.timeoutMs,
      })
      : null;
    if (transportMessage) {
      wrapped = buildStructuredError({
        message: `[${input.baseInput.label}] ${transportMessage}`,
        cause: error,
        category: "transport_error",
        strategy: input.strategy,
        profile: resolved.structuredProfile ?? input.target.profile,
        reasoningForcedOff: resolved.reasoningForcedOff,
        fallbackAvailable: input.fallbackAvailable,
        fallbackUsed: input.fallbackUsed,
        response: evidence,
      });
    }
    evidence.durationMs = Date.now() - startedAt;
    wrapped.diagnostics.response = evidence;
    wrapped.diagnostics.target = { provider: resolved.provider, model: resolved.model };
    wrapped.diagnostics.attemptId = diagnosticId;
    wrapped.diagnostics.tokenUsage = wrapped.diagnostics.tokenUsage ?? streamTokenUsage;
    await finishStructuredDiagnostic(diagnosticId, "failed", evidence);
    throw wrapped;
  }
}

async function tryStructuredStrategies<T>(input: {
  baseInput: StructuredInvokeInput<T>;
  target: StructuredAttemptTarget;
  fallbackAvailable: boolean;
  fallbackUsed: boolean;
  routeDegraded?: boolean;
  routeDegradedReason?: string | null;
  primaryErrorSummary?: string | null;
  reusableLiveSession?: LlmLiveSession;
}): Promise<StructuredInvokeResult<T>> {
  input.target.profile = resolveStructuredOutputProfile({ ...input.target, executionMode: "structured" });
  const preferredSequence = resolveStructuredTargetStrategyOrder({
    profile: input.target.profile,
    schema: input.baseInput.schema,
    requestProtocol: input.target.requestProtocol,
    preferredStrategy: input.target.preferredStrategy,
  });
  let lastError: StructuredOutputError | null = null;
  let accumulatedTokenUsage: LlmTokenUsageSnapshot | null = null;
  const attempts: Array<{ strategy: StructuredOutputStrategy; reason?: string | null; response?: StructuredOutputError["diagnostics"]["response"] }> = [];
  const budget = currentModelRequestBudget();
  for (let index = 0; index < preferredSequence.length || Boolean(budget && budget.remaining() > 0
    && (!input.fallbackAvailable || input.fallbackUsed)); index += 1) {
    const strategy = preferredSequence[index] ?? preferredSequence.at(-1)!;
    const remainingBefore = budget?.remaining();
    const runAttempt = () => observeInvocationParse(() => invokeStructuredAttempt({
      baseInput: input.baseInput,
      target: input.target,
      strategy,
      strategyIndex: index,
      fallbackAvailable: input.fallbackAvailable,
      fallbackUsed: input.fallbackUsed,
      routeDegraded: input.routeDegraded,
      routeDegradedReason: input.routeDegradedReason,
      primaryErrorSummary: input.primaryErrorSummary,
      reusableLiveSession: index === 0 ? input.reusableLiveSession : undefined,
    }), value => value.data);
    try {
      const result = index > 0 && !input.fallbackUsed
        ? await runWithLlmLiveAttemptKind("retry", runAttempt)
        : await runAttempt();
      return {
        ...result,
        tokenUsage: sumTokenUsage(accumulatedTokenUsage, result.tokenUsage),
      };
    } catch (error) {
      // Keep a typed budget refusal typed: strategy fallback and transport
      // retries must never run against a request the budget refused to dispatch.
      if (error instanceof ProductionBudgetExceededError || (error instanceof Error && error.name === "BookAnalysisBudgetExceededError")) throw error;
      lastError = wrapStructuredInvokeError({
        label: input.baseInput.label,
        error,
        strategy,
        profile: input.target.profile,
        fallbackAvailable: input.fallbackAvailable,
        fallbackUsed: input.fallbackUsed,
      });
      accumulatedTokenUsage = sumTokenUsage(accumulatedTokenUsage, lastError.diagnostics.tokenUsage);
      lastError.diagnostics.tokenUsage = accumulatedTokenUsage;
      const reason = lastError.diagnostics.response?.failureReason;
      attempts.push({ strategy, reason, response: lastError.diagnostics.response });
      const modeFailure = strategy !== "prompt_json" && !input.baseInput.signal?.aborted
        && implicatesStructuredMode({ category: lastError.category, message: lastError.message,
          httpStatus: lastError.diagnostics.response?.httpStatus, failureReason: reason });
      if (modeFailure) {
        await recordFailedMode(input.target, strategy);
        if (budget?.remaining() === 0) break;
        continue;
      }
      if (terminalResponseReason(lastError.diagnostics.response?.failureReason)
        && !(lastError.diagnostics.response?.failureReason === "empty_response" && lastError.retryWithNextStrategy)) break;
      if (currentModelRequestBudget()?.remaining() === 0) break;
      if (budget && index >= preferredSequence.length - 1 && budget.remaining() === remainingBefore) break;
      if (lastError.category === "transport_error" && !lastError.retryWithNextStrategy) {
        break;
      }
      if (!budget && lastError.category === "schema_mismatch" && strategy === "prompt_json") {
        break;
      }
    }
  }
  const allStrategiesEmpty = lastError?.diagnostics.response?.failureReason === "empty_response"
    && attempts.length > 1
    && attempts.every((item) => item.reason === "empty_response")
    && new Set(attempts.map((item) => item.strategy)).size > 1;
  if (lastError && allStrategiesEmpty) {
    const informative = attempts.find((item) => (item.response?.reasoningChars ?? 0) > 0)
      ?? attempts.find((item) => item.response?.finishReason || item.response?.httpStatus != null)
      ?? attempts.at(-1);
    throw buildStructuredError({
      message: `[${input.baseInput.label}] ${describeEmptyResponseMessage(informative?.response, attempts.map((item) => item.strategy))}`,
      category: "empty_response",
      strategy: lastError.diagnostics.strategy,
      profile: lastError.diagnostics.profile,
      reasoningForcedOff: lastError.diagnostics.reasoningForcedOff,
      fallbackAvailable: lastError.diagnostics.fallbackAvailable,
      fallbackUsed: lastError.diagnostics.fallbackUsed,
      response: informative?.response ?? lastError.diagnostics.response,
      tokenUsage: accumulatedTokenUsage,
    });
  }
  throw lastError ?? buildStructuredError({
    message: `[${input.baseInput.label}] Structured output failed.`,
    category: "transport_error",
    strategy: selectStructuredOutputStrategy(input.target.profile, input.baseInput.schema),
    profile: input.target.profile,
    fallbackAvailable: input.fallbackAvailable,
    fallbackUsed: input.fallbackUsed,
  });
}

async function tryStructuredStrategiesWithTransportRetries<T>(input: {
  baseInput: StructuredInvokeInput<T>;
  target: StructuredAttemptTarget;
  fallbackAvailable: boolean;
  fallbackUsed: boolean;
  routeDegraded?: boolean;
  routeDegradedReason?: string | null;
  primaryErrorSummary?: string | null;
  retryCount: number;
}): Promise<StructuredInvokeResult<T>> {
  let retryAttempt = 0;
  let reusableLiveSession: LlmLiveSession | undefined;
  while (true) {
    try {
      const currentReusable = reusableLiveSession;
      reusableLiveSession = undefined;
      const runStrategies = () => tryStructuredStrategies({
        baseInput: input.baseInput,
        target: input.target,
        fallbackAvailable: input.fallbackAvailable,
        fallbackUsed: input.fallbackUsed,
        routeDegraded: input.routeDegraded,
        routeDegradedReason: input.routeDegradedReason,
        primaryErrorSummary: input.primaryErrorSummary,
        reusableLiveSession: currentReusable,
      });
      return retryAttempt > 0 && !input.fallbackUsed
        ? await runWithLlmLiveAttemptKind("retry", runStrategies)
        : await runStrategies();
    } catch (error) {
      const structuredError = error instanceof StructuredOutputError ? error : null;
      if (
        structuredError?.category !== "transport_error"
        || terminalResponseReason(structuredError.diagnostics.response?.failureReason)
        || (structuredError.diagnostics.response?.retryAfterMs ?? 0) > 60_000
        || Boolean(structuredError.diagnostics.response?.httpStatus && structuredError.diagnostics.response.httpStatus < 500
          && ![408,429].includes(structuredError.diagnostics.response.httpStatus))
        || retryAttempt >= input.retryCount
        || input.baseInput.signal?.aborted
        || currentModelRequestBudget()?.remaining() === 0
      ) {
        throw error;
      }
      retryAttempt += 1;
      const delayMs = computeTransportRetryDelayMs(retryAttempt, structuredError.diagnostics.response?.retryAfterMs);
      const retryReason = structuredError.message || "模型请求超时或网络连接中断";
      logStructuredInvokeEvent({
        event: "transport_retry",
        label: input.baseInput.label,
        provider: input.target.provider,
        model: input.target.model,
        taskType: input.baseInput.taskType,
        errorCategory: structuredError.category,
        fallbackUsed: input.fallbackUsed,
      });
      input.baseInput.onTransportRetry?.({
        attempt: retryAttempt,
        maxRetries: input.retryCount,
        delayMs,
        reason: retryReason,
      });
      const activeFactorySession = isLlmLiveFactoryObservationEnabled() ? getActiveLlmLiveContext()?.session : undefined;
      const ownsRetrySession = !activeFactorySession;
      const retryLiveSession = activeFactorySession ?? beginLlmLiveSession({
        label: input.baseInput.label,
        mode: "structured",
        promptMeta: input.baseInput.promptMeta,
        provider: input.target.provider,
        model: input.target.model,
        reasoningEnabled: Boolean(input.target.reasoningEnabled),
      });
      const waitSeconds = Math.max(1, Math.ceil(delayMs / 1000));
      retryLiveSession.phase(
        "waiting_retry",
        `请求超时或连接异常，${waitSeconds} 秒后自动重试（第 ${retryAttempt + 1}/${input.retryCount + 1} 次）`,
        createLlmLiveRetryMessage({
          seconds: waitSeconds,
          attempt: retryAttempt + 1,
          maxAttempts: input.retryCount + 1,
        }),
      );
      try {
        await waitForTransportRetry(input.baseInput.signal, retryAttempt, structuredError.diagnostics.response?.retryAfterMs);
        // #629: Never close a waiting placeholder with "completed"; hand it to the next retry attempt so it stays active until real output or failure.
        if (ownsRetrySession) {
          reusableLiveSession = retryLiveSession;
        }
      } catch (waitError) {
        if (ownsRetrySession) {
          retryLiveSession.fail(waitError);
        }
        throw waitError;
      }
    }
  }
}

function resolveStructuredFallbackCandidateStage(error: unknown): "resolve" | "invoke" {
  return ((error as { __stage?: "resolve" | "invoke" }).__stage) ?? "invoke";
}

export function invokeStructuredLlmDetailed<T>(input: StructuredInvokeInput<T>): Promise<StructuredInvokeResult<T>> {
  return runWithInvocationChain(() => {
    if (isLlmLiveFactoryObservationEnabled() && !getActiveLlmLiveContext()) {
      let promptText: string | null = null;
      try {
        promptText = formatLivePrompt(buildInvokeMessages(input));
      } catch {
        promptText = null;
      }
      const logicalSession = beginLlmLiveSession({
        label: input.label,
        mode: "structured",
        promptMeta: input.promptMeta,
        provider: input.provider ?? null,
        model: input.model ?? null,
        promptText,
        reasoningEnabled: input.reasoningEnabled,
      });
      return runWithActiveLlmLiveSession(
        logicalSession,
        async () => {
          try {
            const result = await invokeStructuredLlmInChain(input);
            logicalSession.complete();
            return result;
          } catch (error) {
            logicalSession.fail(error);
            throw error;
          }
        },
        { attemptKind: "main" },
      );
    }
    return invokeStructuredLlmInChain(input);
  });
}

async function runStructuredFallbackCandidate<T>(input: {
  baseInput: StructuredInvokeInput<T>;
  candidate: StructuredFallbackCandidate;
  primaryTarget: StructuredAttemptTarget;
  primaryErrorSummary: string | null;
  routeDegradedReason: string;
  retryCount: number;
}): Promise<{ result: StructuredInvokeResult<T>; stage: "resolve" | "invoke" }> {
  let stage: "resolve" | "invoke" = "resolve";
  const candidateSettings = {
    enabled: true,
    provider: input.candidate.provider,
    model: input.candidate.model,
    temperature: input.candidate.temperature,
    maxTokens: input.candidate.maxTokens,
    retryCount: input.retryCount,
    requestProtocol: input.candidate.requestProtocol,
    structuredResponseFormat: input.candidate.structuredResponseFormat,
    reasoningEffort: input.candidate.reasoningEffort,
  };
  try {
    const fallbackTarget = await resolveAttemptTarget(buildStructuredFallbackTargetOptions({
      fallback: candidateSettings,
      taskType: input.baseInput.taskType,
      reasoningEnabled: input.baseInput.reasoningEnabled,
    }));
    stage = "invoke";
    const result = await runWithLlmLiveAttemptKind("fallback", () => tryStructuredStrategiesWithTransportRetries({
      baseInput: {
        ...input.baseInput,
        // Isolate request identity so fallback never inherits primary endpoint/auth/protocol/thinking (#618 / #599).
        provider: fallbackTarget.provider,
        model: fallbackTarget.model,
        apiKey: undefined,
        baseURL: undefined,
        authMode: undefined,
        requestProtocol: fallbackTarget.requestProtocol,
        structuredStrategy: fallbackTarget.preferredStrategy ?? undefined,
        reasoningEffort: fallbackTarget.reasoningEffort,
        temperature: fallbackTarget.temperature,
        maxTokens: fallbackTarget.maxTokens,
        maxRepairAttempts: input.baseInput.fallbackMaxRepairAttempts ?? input.baseInput.maxRepairAttempts,
        disableFallbackModel: true,
      },
      target: fallbackTarget,
      fallbackAvailable: true,
      fallbackUsed: true,
      routeDegraded: true,
      routeDegradedReason: input.routeDegradedReason,
      primaryErrorSummary: input.primaryErrorSummary,
      retryCount: input.retryCount,
    }));
    result.diagnostics.fallbackUsed = true;
    result.diagnostics.routeDegraded = true;
    result.diagnostics.routeDegradedReason = input.routeDegradedReason;
    result.diagnostics.primaryTarget = {
      provider: input.primaryTarget.provider,
      model: input.primaryTarget.model,
    };
    result.diagnostics.primaryErrorSummary = input.primaryErrorSummary;
    return { result, stage };
  } catch (error) {
    throw Object.assign(new Error("fallback_attempt_failed"), { __stage: stage, __error: error });
  }
}

async function invokeStructuredLlmInChain<T>(input: StructuredInvokeInput<T>): Promise<StructuredInvokeResult<T>> {
  input = { ...input, diagnosticContext: input.diagnosticContext ?? { invocationId: randomUUID(), nextAttempt: 0 } };
  const primaryTarget = await resolveAttemptTarget({
    provider: input.provider,
    model: input.model,
    apiKey: input.apiKey,
    baseURL: input.baseURL,
    authMode: input.authMode,
    temperature: input.temperature ?? 0.3,
    reasoningEnabled: input.reasoningEnabled,
    reasoningEffort: input.reasoningEffort,
    maxTokens: input.maxTokens,
    automaticMaxTokens: input.automaticMaxTokens,
    taskType: input.taskType ?? "planner",
    requestProtocol: input.requestProtocol,
    structuredStrategy: input.structuredStrategy,
  });
  const plan = await resolveStructuredFallbackPlan({
    primaryTarget,
    taskType: input.taskType ?? "planner",
    stage: input.promptMeta?.stage ?? null,
    disableFallbackModel: input.disableFallbackModel,
    defaultTemperature: primaryTarget.temperature,
    estimatedInputTokens: input.promptMeta?.estimatedInputTokens,
  });
  const transportRetryCount = normalizeTransportRetryCount(input.transportRetryCount ?? plan.retryCountOverride);
  const fallbackEnabled = plan.candidates.length > 0;
  const healthCooldown = plan.healthCooldown;
  const fallbackErrors: StructuredFallbackErrorEntry[] = [];

  const primaryCoolingDown = healthCooldown.enabled && targetHealthRegistry.isCoolingDown(primaryTarget);
  let primaryError: unknown = null;
  let primaryErrorSummary: string | null = null;

  if (primaryCoolingDown) {
    const state = targetHealthRegistry.getState(primaryTarget);
    const remainingSeconds = Math.max(1, Math.ceil((state?.remainingCooldownMs ?? 1_000) / 1_000));
    primaryErrorSummary = `主目标 ${primaryTarget.provider}/${primaryTarget.model} 冷却中（剩余 ${remainingSeconds}s，原因：${state?.lastError ?? "连续失败"}）`;
    if (!fallbackEnabled) {
      throw buildStructuredError({
        message: `[${input.label}] ${primaryErrorSummary}，且未配置可用的备用模型。`,
        category: "transport_error",
        strategy: selectStructuredOutputStrategy(primaryTarget.profile, input.schema),
        profile: primaryTarget.profile,
        fallbackAvailable: false,
        fallbackUsed: false,
      });
    }
  } else {
    try {
      const result = await tryStructuredStrategiesWithTransportRetries({
        baseInput: input,
        target: primaryTarget,
        fallbackAvailable: fallbackEnabled,
        fallbackUsed: false,
        retryCount: transportRetryCount,
      });
      if (healthCooldown.enabled) {
        targetHealthRegistry.recordSuccess(primaryTarget);
      }
      return result;
    } catch (error) {
      primaryError = error;
      const eligibility = classifyFallbackEligibility(primaryError, input.signal);
      primaryErrorSummary = redactInvocationPayload(eligibility.summary).slice(0, 300);
      if (healthCooldown.enabled && eligibility.eligible) {
        targetHealthRegistry.recordFailure(
          primaryTarget,
          healthCooldown,
          primaryErrorSummary,
          Date.now(),
          { retryAfterMs: eligibility.retryAfterMs, failureReason: eligibility.reason },
        );
      }
      const reason = primaryError instanceof StructuredOutputError ? primaryError.diagnostics.response?.failureReason : null;
      if (
        isTerminalFallbackError(primaryError, input.signal)
        || reason === "blocked"
        || reason === "cancelled"
        || input.signal?.aborted
        || !fallbackEnabled
        || currentModelRequestBudget()?.remaining() === 0
      ) {
        throw primaryError;
      }
    }
  }

  const eligibility = primaryError ? classifyFallbackEligibility(primaryError, input.signal) : null;
  const primarySummaryObj = primaryError ? summarizeStructuredOutputFailure({ error: primaryError }) : null;
  const primarySummaryText = primarySummaryObj?.summary ?? primaryErrorSummary ?? "主目标冷却中";
  let lastFallbackError: StructuredFallbackErrorEntry | null = null;
  let attemptedAnyFallback = false;

  for (const candidate of plan.candidates) {
    if (healthCooldown.enabled && targetHealthRegistry.isCoolingDown(candidate)) {
      continue;
    }
    if (!primaryCoolingDown && primaryError) {
      if (candidate.strictTransportOnly && eligibility && !eligibility.eligible) {
        continue;
      }
      const primaryFailureReason = primaryError instanceof StructuredOutputError
        ? primaryError.diagnostics.response?.failureReason
        : null;
      if (
        primaryFailureReason === "rate_limited"
        && primaryError instanceof StructuredOutputError
        && (primaryError.diagnostics.response?.retryAfterMs ?? 0) > 0
        && candidate.provider === primaryTarget.provider
      ) {
        continue;
      }
    }
    attemptedAnyFallback = true;
    const routeDegradedReason = primaryCoolingDown
      ? `${primaryErrorSummary}，直接切换至 ${candidate.provider}/${candidate.model}`
      : `主目标失败（${primaryErrorSummary ?? primarySummaryText}），降级至 ${candidate.provider}/${candidate.model}`;
    try {
      const { result } = await runStructuredFallbackCandidate({
        baseInput: input,
        candidate,
        primaryTarget,
        primaryErrorSummary,
        routeDegradedReason,
        retryCount: transportRetryCount,
      });
      if (healthCooldown.enabled) {
        targetHealthRegistry.recordSuccess(candidate);
      }
      if (fallbackErrors.length > 0) {
        result.diagnostics.fallbackErrors = fallbackErrors;
      }
      return result;
    } catch (wrappedAttempt) {
      const attemptErr = (wrappedAttempt as { __error?: unknown }).__error ?? wrappedAttempt;
      const stage = resolveStructuredFallbackCandidateStage(wrappedAttempt);
      if (isTerminalFallbackError(attemptErr, input.signal)) {
        throw attemptErr;
      }
      const candidateEligibility = classifyFallbackEligibility(attemptErr, input.signal);
      const detail = formatModelError(attemptErr)
        ?? (attemptErr instanceof Error ? attemptErr.message : String(attemptErr));
      const reason = redactInvocationPayload(detail).slice(0, 500);
      if (healthCooldown.enabled && candidateEligibility.eligible) {
        targetHealthRegistry.recordFailure(
          candidate,
          healthCooldown,
          reason.slice(0, 240),
          Date.now(),
          { retryAfterMs: candidateEligibility.retryAfterMs, failureReason: candidateEligibility.reason },
        );
      }
      const attemptCategory = attemptErr instanceof StructuredOutputError ? attemptErr.category : null;
      const attemptResponse = attemptErr instanceof StructuredOutputError
        ? attemptErr.diagnostics.response
        : undefined;
      const fallbackResponse = attemptResponse
        ? {
          ...attemptResponse,
          httpStatus: attemptResponse.httpStatus ?? candidateEligibility.httpStatus,
          errorChain: [...attemptResponse.errorChain],
        }
        : (() => {
          const evidence = emptyResponseEvidence();
          evidence.failureReason = classifyResponseEvidence(evidence, attemptErr, undefined, input.signal?.aborted);
          evidence.httpStatus ??= candidateEligibility.httpStatus;
          return evidence;
        })();
      lastFallbackError = {
        provider: candidate.provider,
        model: candidate.model,
        stage,
        reason,
        errorCategory: attemptCategory,
        response: fallbackResponse,
      };
      fallbackErrors.push(lastFallbackError);
      logStructuredInvokeEvent({
        event: "fallback_error",
        label: input.label,
        taskType: input.taskType,
        provider: candidate.provider,
        model: candidate.model,
        errorCategory: primarySummaryObj?.category ?? "transport_error",
        fallbackUsed: true,
      });
    }
  }

  if (!attemptedAnyFallback) {
    if (primaryError) {
      throw primaryError;
    }
    throw buildStructuredError({
      message: `[${input.label}] 主目标与所有备用目标均处于冷却中，无法发起请求。`,
      category: "transport_error",
      strategy: selectStructuredOutputStrategy(primaryTarget.profile, input.schema),
      profile: primaryTarget.profile,
      fallbackAvailable: true,
      fallbackUsed: false,
    });
  }

  if (lastFallbackError) {
    const fallback_error = {
      ...lastFallbackError,
      primarySummary: primarySummaryText,
    };
    const message = `主模型：${primarySummaryText} 备用模型 ${lastFallbackError.provider}/${lastFallbackError.model}：${lastFallbackError.reason}`;
    if (primaryError instanceof StructuredOutputError) {
      throw new StructuredOutputError({
        category: primaryError.category,
        message,
        cause: primaryError,
        diagnostics: {
          ...primaryError.diagnostics,
          fallbackUsed: true,
          routeDegraded: true,
          primaryErrorSummary,
          fallback_error,
          fallbackErrors,
        },
      });
    }
    throw Object.assign(new Error(message, { cause: primaryError ?? undefined }), {
      diagnostics: { fallbackUsed: true, routeDegraded: true, primaryErrorSummary, fallback_error, fallbackErrors },
    });
  }

  throw primaryError;
}

export async function invokeStructuredLlm<T>(input: StructuredInvokeInput<T>): Promise<T> {
  const result = await invokeStructuredLlmDetailed(input);
  return result.data;
}

export function summarizeStructuredOutputFailure(input: {
  error: unknown;
  fallbackAvailable?: boolean;
}): {
  category: StructuredOutputErrorCategory;
  failureCode: string;
  summary: string;
} {
  const message = input.error instanceof Error ? input.error.message : String(input.error ?? "");
  const category = input.error instanceof StructuredOutputError
    ? input.error.category
    : extractStructuredOutputErrorCategory(message) ?? classifyStructuredOutputFailure({ error: input.error });
  const suffix = input.fallbackAvailable ? "，可考虑启用结构化备用模型。" : "。";
  const profile = input.error instanceof StructuredOutputError ? input.error.diagnostics.profile : null;
  // When the system knows no thinking toggle for this endpoint (typically an
  // unprobed custom provider), "turn off deep thinking" is not an action the
  // user can take: the probe is what teaches the system the toggle.
  const reasoningExhaustedSummary = profile?.requiresNonThinkingForStructured && !profile.supportsReasoningToggle
    ? "模型只返回了思考内容，输出 Token 已在生成正文前耗尽；系统尚不知道如何关闭该模型的深度思考。如该模型从未做过兼容探测，请先在模型设置里完成一次探测；若已探测仍出现此问题，请提高输出 Token 上限或更换模型。"
    : "模型只返回了思考内容，输出 Token 已在生成正文前耗尽；请关闭深度思考或提高输出 Token 上限。";
  const incompleteJsonSummary = input.fallbackAvailable
    ? "模型输出的 JSON 被截断或不完整，可能是输出被截断或 token 上限不足；建议先重试，必要时切换更强模型或启用结构化备用模型。"
    : "模型输出的 JSON 被截断或不完整，可能是输出被截断或 token 上限不足；建议先重试，必要时切换更强模型。";
  const summaryMap: Record<StructuredOutputErrorCategory, string> = {
    unsupported_native_json: `当前模型端点不兼容原生 JSON 输出${suffix}`,
    thinking_pollution: `当前模型的思考内容污染了结构化输出${suffix}`,
    incomplete_json: incompleteJsonSummary,
    malformed_json: `模型输出的 JSON 格式不稳定${suffix}`,
    schema_mismatch: `模型输出未满足目标结构要求${suffix}`,
    empty_response: "模型返回了空内容，没有收到可用正文；请重试，持续出现时检查渠道兼容性、思考设置或更换模型。",
    reasoning_budget_exhausted: reasoningExhaustedSummary,
    output_budget_exhausted: "模型输出达到 Token 上限后被截断，结果不完整；请提高输出 Token 上限后重试。",
    model_unavailable: "模型余额或可用额度不足；请检查账户额度，或更换可用的模型渠道后重试。",
    transport_error: `结构化调用过程发生传输或服务端错误${suffix}`,
  };
  const emptySummary = input.error instanceof StructuredOutputError && category === "empty_response"
    ? input.error.message.replace(/^\[STRUCTURED_OUTPUT:empty_response\]\s*/i, "").replace(/^\[[^\]]+\]\s*/, "")
    : undefined;
  return {
    category,
    failureCode: `STRUCTURED_OUTPUT_${category.toUpperCase()}`,
    summary: input.error instanceof StructuredOutputError && input.error.diagnostics.fallback_error
      ? input.error.message : (input.error instanceof StructuredOutputError
      ? describeProviderDefaultTruncation(input.error.diagnostics.response) : undefined)
      ?? emptySummary
      ?? formatModelError(input.error) ?? summaryMap[category],
  };
}

export { schemaAllowsTopLevelArray };
