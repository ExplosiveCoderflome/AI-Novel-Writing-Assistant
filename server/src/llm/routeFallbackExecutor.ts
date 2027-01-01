import type { ChatOpenAI } from "@langchain/openai";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type { ModelRouteStructuredResponseFormat } from "@ai-novel/shared/types/novel";
import type { RouteFallbackChainEntry, TargetHealthCooldownConfig } from "@ai-novel/shared/types/novel/executionPlan";
import { isPrismaMissingTableError } from "../db/prismaErrors";
import { hasActiveLlmExecutionPolicy } from "../platform/llm/execution";
import { runWithLlmLiveAttemptKind } from "../platform/llm/live/liveContext";
import { redactInvocationPayload } from "../platform/llm/usage";
import {
  classifyFallbackEligibility,
  formatFallbackSwitchReason,
  isTerminalFallbackError,
  shouldSkipFallbackCandidate,
} from "./fallbackEligibility";
import { getResolvedLLMClientOptionsFromInstance, type ResolvedLLMClientOptions } from "./factory";
import type { StreamTimeoutController } from "./invokeTimeout";
import { filterCompatibleFallbackCandidates } from "./modelCapabilities";
import { resolveModel, toStructuredOutputStrategy, type TaskType } from "./modelRouter";
import { getRouteFallbackChainForTask, getRouteFallbackSettings } from "./routeFallbackSettings";
import { resolveStructuredFallbackPlan } from "./structuredFallbackPlan";
import {
  getStructuredFallbackHealthCooldown,
  getStructuredFallbackOverrides,
  getStructuredFallbackSettings,
} from "./structuredFallbackSettings";
import { DEFAULT_TARGET_HEALTH_COOLDOWN_CONFIG, targetHealthRegistry } from "./targetHealthRegistry";

export interface RouteFallbackExecutionMeta {
  resolvedProvider?: LLMProvider;
  resolvedModel?: string;
  fallbackUsed: boolean;
  routeDegraded: boolean;
  routeDegradedReason: string | null;
  primaryErrorSummary: string | null;
}

export interface CandidateAttemptSpec {
  provider?: LLMProvider;
  model?: string;
  temperature?: number;
  maxTokens?: number;
  requestProtocol?: RouteFallbackChainEntry["requestProtocol"];
  reasoningEffort?: RouteFallbackChainEntry["reasoningEffort"];
  isFallback: boolean;
  routeDegraded: boolean;
  routeDegradedReason: string | null;
  primaryErrorSummary: string | null;
}

interface NormalizedFallbackCandidate {
  provider: LLMProvider;
  model: string;
  temperature?: number | null;
  maxTokens?: number | null;
  requestProtocol?: RouteFallbackChainEntry["requestProtocol"];
  structuredResponseFormat?: ModelRouteStructuredResponseFormat;
  reasoningEffort?: RouteFallbackChainEntry["reasoningEffort"];
  strictTransportOnly: boolean;
}

const STREAM_CLEANUP_TIMEOUT_MS = 50;

export async function closeStreamIteratorBounded(
  iterator: AsyncIterator<unknown> | null | undefined,
  timeoutMs = STREAM_CLEANUP_TIMEOUT_MS,
): Promise<void> {
  if (!iterator || typeof iterator.return !== "function") {
    return;
  }
  const returnPromise = Promise.resolve()
    .then(() => iterator.return!())
    .catch(() => undefined);
  let timer: NodeJS.Timeout | null = null;
  try {
    // Keep the bound timer ref'd: callers await this cleanup after stream idle
    // timeouts dispose their own timers. An unref'd timer can let the event loop
    // drain before the race settles, so TimeoutError never reaches the consumer.
    await Promise.race([
      returnPromise,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

function targetKey(provider: string, model: string): string {
  return `${provider.trim().toLowerCase()}::${model.trim().toLowerCase()}`;
}

function buildIsolatedFallbackClientOptions(input: {
  entry: NormalizedFallbackCandidate;
  routeDegradedReason: string;
  primaryErrorSummary: string | null;
  timeoutMs?: number;
  promptMeta?: unknown;
  reasoningEnabled?: boolean;
  mode?: "text" | "structured";
}) {
  // Explicitly DO NOT forward primary taskType route preferences, baseURL, apiKey, authMode,
  // requestProtocol, or reasoningEffort so each fallback target runs with its own clean identity (#618 / #599).
  const structuredStrategy = input.mode === "structured"
    ? toStructuredOutputStrategy(input.entry.structuredResponseFormat ?? "auto") ?? undefined
    : undefined;
  return {
    fallbackProvider: "deepseek" as LLMProvider,
    model: input.entry.model,
    ...(input.entry.temperature != null ? { temperature: input.entry.temperature } : {}),
    ...(input.entry.maxTokens != null ? { maxTokens: input.entry.maxTokens } : {}),
    requestProtocol: input.entry.requestProtocol ?? "auto",
    reasoningEffort: input.entry.reasoningEffort ?? null,
    ...(input.mode === "structured" ? { executionMode: "structured" as const } : {}),
    ...(structuredStrategy ? { structuredStrategy } : {}),
    ...(input.reasoningEnabled !== undefined ? { reasoningEnabled: input.reasoningEnabled } : {}),
    ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
    ...(input.promptMeta !== undefined ? { promptMeta: input.promptMeta } : {}),
    routeDegraded: true,
    routeDegradedReason: input.routeDegradedReason,
    primaryErrorSummary: input.primaryErrorSummary,
    fallbackUsed: true,
  };
}

function buildPrimaryClientOptions(input: {
  primaryModel?: string;
  temperature?: number;
  reasoningEnabled?: boolean;
  maxTokens?: number;
  automaticMaxTokens?: number;
  timeoutMs?: number;
  taskType: TaskType;
  promptMeta?: unknown;
  mode?: "text" | "structured";
}) {
  return {
    fallbackProvider: "deepseek" as LLMProvider,
    model: input.primaryModel,
    temperature: input.temperature,
    reasoningEnabled: input.reasoningEnabled,
    maxTokens: input.maxTokens,
    automaticMaxTokens: input.automaticMaxTokens,
    timeoutMs: input.timeoutMs,
    taskType: input.taskType,
    promptMeta: input.promptMeta,
    ...(input.mode === "structured" ? { executionMode: "structured" as const } : {}),
  };
}

function attachRouteFallbackDiagnostics(
  error: unknown,
  diagnostics: {
    routeDegraded: boolean;
    primaryErrorSummary: string | null;
    fallbackErrors: Array<{ provider: string; model: string; reason: string }>;
  },
): void {
  if (error && typeof error === "object") {
    try {
      Object.defineProperty(error, "routeFallbackDiagnostics", {
        value: diagnostics,
        configurable: true,
      });
    } catch {
      // Ignore non-extensible errors.
    }
  }
}

function buildExhaustedFallbackError(input: {
  primaryError: unknown;
  primaryIdentity: { provider: LLMProvider; model: string };
  primaryErrorSummary: string | null;
  fallbackErrors: Array<{ provider: string; model: string; reason: string }>;
}): unknown {
  if (input.primaryError) {
    attachRouteFallbackDiagnostics(input.primaryError, {
      routeDegraded: true,
      primaryErrorSummary: input.primaryErrorSummary,
      fallbackErrors: input.fallbackErrors,
    });
    return input.primaryError;
  }
  const message = input.fallbackErrors.length > 0
    ? `主目标 ${input.primaryIdentity.provider}/${input.primaryIdentity.model} 冷却中，且所有备用目标均失败。`
    : `主目标 ${input.primaryIdentity.provider}/${input.primaryIdentity.model} 与所有备用目标均处于冷却中，无法发起请求。`;
  const error = new Error(message);
  attachRouteFallbackDiagnostics(error, {
    routeDegraded: true,
    primaryErrorSummary: input.primaryErrorSummary,
    fallbackErrors: input.fallbackErrors,
  });
  return error;
}

function toPrimaryAttemptSpec(
  resolved: ResolvedLLMClientOptions | undefined,
  primaryProvider?: LLMProvider,
  primaryModel?: string,
): CandidateAttemptSpec {
  return {
    provider: resolved?.provider ?? primaryProvider,
    model: resolved?.model ?? primaryModel,
    isFallback: false,
    routeDegraded: Boolean(resolved?.routeDegraded),
    routeDegradedReason: resolved?.routeDegradedReason ?? null,
    primaryErrorSummary: null,
  };
}

function toPrimaryMeta(
  resolved: ResolvedLLMClientOptions | undefined,
  primaryProvider?: LLMProvider,
  primaryModel?: string,
): RouteFallbackExecutionMeta {
  return {
    resolvedProvider: resolved?.provider ?? primaryProvider,
    resolvedModel: resolved?.model ?? primaryModel,
    fallbackUsed: false,
    routeDegraded: Boolean(resolved?.routeDegraded),
    routeDegradedReason: resolved?.routeDegradedReason ?? null,
    primaryErrorSummary: null,
  };
}

function toFallbackMeta(
  resolved: ResolvedLLMClientOptions | undefined,
  entry: NormalizedFallbackCandidate,
  routeDegradedReason: string,
  primaryErrorSummary: string | null,
): RouteFallbackExecutionMeta {
  return {
    resolvedProvider: resolved?.provider ?? entry.provider,
    resolvedModel: resolved?.model ?? entry.model,
    fallbackUsed: true,
    routeDegraded: true,
    routeDegradedReason,
    primaryErrorSummary,
  };
}

async function readFallbackConfigOrLog<T>(
  label: string,
  operation: () => Promise<T>,
  fallback: T,
): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (isPrismaMissingTableError(error)) {
      return fallback;
    }
    console.warn(`[llm][route-fallback] failed to load ${label}; falling back to default`, error);
    return fallback;
  }
}

async function resolvePrimaryIdentity(
  taskType: TaskType,
  primaryProvider?: LLMProvider,
  primaryModel?: string,
): Promise<{ provider: LLMProvider; model: string }> {
  const routeIdentity = (!primaryProvider || !primaryModel)
    ? await readFallbackConfigOrLog(`model route for ${taskType}`, () => resolveModel(taskType), null)
    : null;
  return {
    provider: primaryProvider ?? routeIdentity?.provider ?? "deepseek",
    model: primaryModel ?? routeIdentity?.model ?? "",
  };
}

/**
 * Resolves and invokes a plain/text LLM factory with opt-in route-level fallback chains
 * and in-process target health cooldown (#618).
 *
 * When `modelRouteFallback.config.enabled === false` (default) or inside a production
 * kernel execution policy snapshot, takes the zero-overhead single-primary fast path.
 */
export async function executeWithRouteFallback<T>(input: {
  taskType: TaskType;
  stage?: string | null;
  primaryProvider?: LLMProvider;
  primaryModel?: string;
  temperature?: number;
  reasoningEnabled?: boolean;
  maxTokens?: number;
  automaticMaxTokens?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  promptMeta?: unknown;
  createLlm: (provider: LLMProvider | undefined, options: Record<string, unknown>) => Promise<ChatOpenAI>;
  runAttempt: (llm: ChatOpenAI, resolved: ResolvedLLMClientOptions | undefined, spec: CandidateAttemptSpec) => Promise<T>;
}): Promise<{
  value: T;
  llm: ChatOpenAI;
  resolved: ResolvedLLMClientOptions | undefined;
  meta: RouteFallbackExecutionMeta;
}> {
  if (hasActiveLlmExecutionPolicy()) {
    const llm = await input.createLlm(input.primaryProvider, buildPrimaryClientOptions(input));
    const resolved = getResolvedLLMClientOptionsFromInstance(llm);
    const value = await input.runAttempt(llm, resolved, toPrimaryAttemptSpec(resolved, input.primaryProvider, input.primaryModel));
    return {
      value,
      llm,
      resolved,
      meta: toPrimaryMeta(resolved, input.primaryProvider, input.primaryModel),
    };
  }

  const settings = await readFallbackConfigOrLog("route fallback settings", () => getRouteFallbackSettings(), null);
  const rawChain = settings?.enabled
    ? getRouteFallbackChainForTask(input.taskType, input.stage, settings)
    : [];

  if (!settings?.enabled || rawChain.length === 0) {
    const llm = await input.createLlm(input.primaryProvider, buildPrimaryClientOptions(input));
    const resolved = getResolvedLLMClientOptionsFromInstance(llm);
    const value = await input.runAttempt(llm, resolved, toPrimaryAttemptSpec(resolved, input.primaryProvider, input.primaryModel));
    return {
      value,
      llm,
      resolved,
      meta: toPrimaryMeta(resolved, input.primaryProvider, input.primaryModel),
    };
  }

  const healthCooldown: TargetHealthCooldownConfig = settings.healthCooldown;
  const filtered = filterCompatibleFallbackCandidates(rawChain, { streaming: true }).compatible;
  const primaryIdentity = await resolvePrimaryIdentity(input.taskType, input.primaryProvider, input.primaryModel);

  const dedupedChain: NormalizedFallbackCandidate[] = filtered
    .filter((entry) => targetKey(entry.provider, entry.model) !== targetKey(primaryIdentity.provider, primaryIdentity.model))
    .map((entry) => ({ ...entry, strictTransportOnly: true }));

  const primaryCoolingDown = healthCooldown.enabled
    && Boolean(primaryIdentity.model)
    && targetHealthRegistry.isCoolingDown(primaryIdentity);

  let primaryError: unknown = null;
  let primaryErrorSummary: string | null = null;
  const fallbackErrors: Array<{ provider: string; model: string; reason: string }> = [];

  if (primaryCoolingDown) {
    const state = targetHealthRegistry.getState(primaryIdentity);
    primaryErrorSummary = `主目标 ${primaryIdentity.provider}/${primaryIdentity.model} 冷却中（${state?.lastError ?? "连续失败"}）`;
  } else {
    try {
      const llm = await input.createLlm(input.primaryProvider, buildPrimaryClientOptions(input));
      const resolved = getResolvedLLMClientOptionsFromInstance(llm);
      const value = await input.runAttempt(llm, resolved, toPrimaryAttemptSpec(resolved, input.primaryProvider, input.primaryModel));
      if (healthCooldown.enabled && (resolved?.model ?? primaryIdentity.model)) {
        targetHealthRegistry.recordSuccess({
          provider: resolved?.provider ?? primaryIdentity.provider,
          model: resolved?.model ?? primaryIdentity.model,
        });
      }
      return {
        value,
        llm,
        resolved,
        meta: toPrimaryMeta(resolved, input.primaryProvider, input.primaryModel),
      };
    } catch (error) {
      primaryError = error;
      const eligibility = classifyFallbackEligibility(error, input.signal);
      primaryErrorSummary = redactInvocationPayload(eligibility.summary).slice(0, 300);
      if (!eligibility.eligible) {
        throw error;
      }
      if (healthCooldown.enabled && primaryIdentity.model) {
        targetHealthRegistry.recordFailure(
          primaryIdentity,
          healthCooldown,
          primaryErrorSummary,
          Date.now(),
          { retryAfterMs: eligibility.retryAfterMs, failureReason: eligibility.reason },
        );
      }
    }
  }

  const primaryEligibility = primaryError ? classifyFallbackEligibility(primaryError, input.signal) : null;

  for (const entry of dedupedChain) {
    const gate = shouldSkipFallbackCandidate({
      candidate: entry,
      primaryProvider: primaryIdentity.provider,
      primaryCoolingDown,
      primaryEligibility,
      candidateCoolingDown: healthCooldown.enabled && targetHealthRegistry.isCoolingDown(entry),
    });
    if (gate.skip) {
      continue;
    }
    const routeDegradedReason = formatFallbackSwitchReason({
      primaryCoolingDown,
      primaryErrorSummary,
      candidate: entry,
    });
    try {
      const result = await runWithLlmLiveAttemptKind("fallback", async () => {
        const llm = await input.createLlm(
          entry.provider,
          buildIsolatedFallbackClientOptions({
            entry,
            routeDegradedReason,
            primaryErrorSummary,
            timeoutMs: input.timeoutMs,
            promptMeta: input.promptMeta,
            reasoningEnabled: input.reasoningEnabled,
            mode: "text",
          }),
        );
        const resolved = getResolvedLLMClientOptionsFromInstance(llm);
        const value = await input.runAttempt(llm, resolved, {
          provider: resolved?.provider ?? entry.provider,
          model: resolved?.model ?? entry.model,
          isFallback: true,
          routeDegraded: true,
          routeDegradedReason,
          primaryErrorSummary,
        });
        return { value, llm, resolved };
      });
      if (healthCooldown.enabled) {
        targetHealthRegistry.recordSuccess(entry);
      }
      return {
        value: result.value,
        llm: result.llm,
        resolved: result.resolved,
        meta: toFallbackMeta(result.resolved, entry, routeDegradedReason, primaryErrorSummary),
      };
    } catch (fallbackError) {
      const eligibility = classifyFallbackEligibility(fallbackError, input.signal);
      const reason = redactInvocationPayload(eligibility.summary).slice(0, 300);
      fallbackErrors.push({ provider: entry.provider, model: entry.model, reason });
      if (isTerminalFallbackError(fallbackError, input.signal)) {
        throw fallbackError;
      }
      if (healthCooldown.enabled && eligibility.eligible) {
        targetHealthRegistry.recordFailure(
          entry,
          healthCooldown,
          reason,
          Date.now(),
          { retryAfterMs: eligibility.retryAfterMs, failureReason: eligibility.reason },
        );
      }
    }
  }

  throw buildExhaustedFallbackError({
    primaryError,
    primaryIdentity,
    primaryErrorSummary,
    fallbackErrors,
  });
}

export interface OpenedStreamAttempt<TChunk, TState> {
  rawStream: AsyncIterable<TChunk>;
  resolved?: ResolvedLLMClientOptions;
  timeoutGuard?: StreamTimeoutController;
  state: TState;
}

interface ActiveStreamAttempt<TChunk, TState> {
  iterator: AsyncIterator<TChunk>;
  resolved: ResolvedLLMClientOptions | undefined;
  timeoutGuard: StreamTimeoutController | undefined;
  state: TState;
  meta: RouteFallbackExecutionMeta;
  target: { provider: LLMProvider; model: string };
  isFallback: boolean;
  closed: boolean;
}

/**
 * Resolves and streams a text or structured LLM call with pre-first-chunk fallback
 * and accurate end-of-stream health cooldown tracking (#618 / #549).
 */
const DEFAULT_PRE_FIRST_CHUNK_RETRY_DELAY_MS = 800;
const MAX_PRE_FIRST_CHUNK_RETRY_DELAY_MS = 5_000;

function resolvePreFirstChunkRetryDelayMs(
  retryAfterMs: number | null | undefined,
  overrideDelayMs?: number,
): number {
  if (typeof overrideDelayMs === "number" && Number.isFinite(overrideDelayMs) && overrideDelayMs >= 0) {
    return Math.floor(overrideDelayMs);
  }
  if (typeof retryAfterMs === "number" && Number.isFinite(retryAfterMs) && retryAfterMs > 0) {
    return Math.min(MAX_PRE_FIRST_CHUNK_RETRY_DELAY_MS, Math.max(200, Math.ceil(retryAfterMs)));
  }
  return DEFAULT_PRE_FIRST_CHUNK_RETRY_DELAY_MS;
}

function createAbortSignalError(signal: AbortSignal): Error {
  const reason = signal.reason;
  if (reason instanceof Error) {
    return reason;
  }
  const error = new Error(typeof reason === "string" && reason.trim() ? reason.trim() : "Request aborted.");
  error.name = "AbortError";
  return error;
}

async function waitWithAbortSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    throw createAbortSignalError(signal);
  }
  if (ms <= 0) {
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortSignalError(signal!));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export async function executeStreamWithRouteFallback<TChunk, TState = undefined>(input: {
  mode: "text" | "structured";
  taskType: TaskType;
  stage?: string | null;
  primaryProvider?: LLMProvider;
  primaryModel?: string;
  temperature?: number;
  reasoningEnabled?: boolean;
  maxTokens?: number;
  automaticMaxTokens?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  promptMeta?: unknown;
  estimatedInputTokens?: number;
  maxPrimaryPreFirstChunkRetries?: number;
  primaryRetryDelayMs?: number;
  onPrimaryRetry?: (info: { attempt: number; maxAttempts: number; delayMs: number; error: unknown }) => void;
  createLlm: (provider: LLMProvider | undefined, options: Record<string, unknown>) => Promise<ChatOpenAI>;
  openAttempt: (
    llm: ChatOpenAI,
    resolved: ResolvedLLMClientOptions | undefined,
    spec: CandidateAttemptSpec,
  ) => Promise<OpenedStreamAttempt<TChunk, TState>>;
}): Promise<{
  stream: AsyncIterable<TChunk>;
  getMeta: () => RouteFallbackExecutionMeta;
  getResolved: () => ResolvedLLMClientOptions | undefined;
  getState: () => TState;
  initialResolved: ResolvedLLMClientOptions | undefined;
  initialState: TState;
}> {
  const inExecutionPolicy = hasActiveLlmExecutionPolicy();
  let healthCooldown: TargetHealthCooldownConfig = { ...DEFAULT_TARGET_HEALTH_COOLDOWN_CONFIG };
  let candidates: NormalizedFallbackCandidate[] = [];
  let primaryIdentity: { provider: LLMProvider; model: string } = {
    provider: input.primaryProvider ?? "deepseek",
    model: input.primaryModel ?? "",
  };
  let fastPath = inExecutionPolicy;

  if (!inExecutionPolicy) {
    if (input.mode === "text") {
      const settings = await readFallbackConfigOrLog("route fallback settings", () => getRouteFallbackSettings(), null);
      const rawChain = settings?.enabled
        ? getRouteFallbackChainForTask(input.taskType, input.stage, settings)
        : [];
      if (!settings?.enabled || rawChain.length === 0) {
        fastPath = true;
      } else {
        healthCooldown = settings.healthCooldown;
        primaryIdentity = await resolvePrimaryIdentity(input.taskType, input.primaryProvider, input.primaryModel);
        const filtered = filterCompatibleFallbackCandidates(rawChain, { streaming: true }).compatible;
        candidates = filtered
          .filter((entry) => targetKey(entry.provider, entry.model) !== targetKey(primaryIdentity.provider, primaryIdentity.model))
          .map((entry) => ({ ...entry, strictTransportOnly: true }));
      }
    } else {
      const [baseStructured, overrides, structuredCooldown, routeSettings] = await Promise.all([
        readFallbackConfigOrLog("structured fallback settings", () => getStructuredFallbackSettings(), null),
        readFallbackConfigOrLog("structured fallback overrides", () => getStructuredFallbackOverrides(), {}),
        readFallbackConfigOrLog(
          "structured fallback health cooldown",
          () => getStructuredFallbackHealthCooldown(),
          { ...DEFAULT_TARGET_HEALTH_COOLDOWN_CONFIG },
        ),
        readFallbackConfigOrLog("route fallback settings", () => getRouteFallbackSettings(), null),
      ]);
      const hasEnabledOverride = Object.values(overrides).some((item) => item?.enabled);
      const anyEnabled = Boolean(
        baseStructured?.enabled
        || hasEnabledOverride
        || structuredCooldown.enabled
        || routeSettings?.enabled,
      );
      if (!anyEnabled) {
        fastPath = true;
      } else {
        primaryIdentity = await resolvePrimaryIdentity(input.taskType, input.primaryProvider, input.primaryModel);
        const plan = await resolveStructuredFallbackPlan({
          primaryTarget: primaryIdentity,
          taskType: input.taskType,
          stage: input.stage,
          defaultTemperature: input.temperature ?? 0.3,
          estimatedInputTokens: input.estimatedInputTokens,
          streaming: true,
        });
        healthCooldown = plan.healthCooldown;
        candidates = plan.candidates.map((candidate) => ({
          provider: candidate.provider,
          model: candidate.model,
          temperature: candidate.temperature,
          maxTokens: candidate.maxTokens,
          requestProtocol: candidate.requestProtocol,
          structuredResponseFormat: candidate.structuredResponseFormat,
          reasoningEffort: candidate.reasoningEffort,
          strictTransportOnly: candidate.strictTransportOnly,
        }));
      }
    }
  }

  const closeAttempt = async (attempt: ActiveStreamAttempt<TChunk, TState> | null): Promise<void> => {
    if (!attempt || attempt.closed) {
      return;
    }
    attempt.closed = true;
    attempt.timeoutGuard?.dispose();
    await closeStreamIteratorBounded(attempt.iterator);
  };

  const maxPrimaryPreFirstChunkRetries = !inExecutionPolicy
    && typeof input.maxPrimaryPreFirstChunkRetries === "number"
    && Number.isFinite(input.maxPrimaryPreFirstChunkRetries)
    && input.maxPrimaryPreFirstChunkRetries > 0
    ? Math.floor(input.maxPrimaryPreFirstChunkRetries)
    : 0;

  const openPrimaryAttempt = async (isRetry = false): Promise<ActiveStreamAttempt<TChunk, TState>> => {
    const run = async (): Promise<ActiveStreamAttempt<TChunk, TState>> => {
      const llm = await input.createLlm(input.primaryProvider, buildPrimaryClientOptions(input));
      const initialResolved = getResolvedLLMClientOptionsFromInstance(llm);
      let opened: OpenedStreamAttempt<TChunk, TState>;
      try {
        opened = await input.openAttempt(
          llm,
          initialResolved,
          toPrimaryAttemptSpec(initialResolved, input.primaryProvider, input.primaryModel),
        );
      } catch (error) {
        throw error;
      }
      const resolved = opened.resolved ?? initialResolved;
      return {
        iterator: opened.rawStream[Symbol.asyncIterator](),
        resolved,
        timeoutGuard: opened.timeoutGuard,
        state: opened.state,
        meta: toPrimaryMeta(resolved, input.primaryProvider, input.primaryModel),
        target: {
          provider: resolved?.provider ?? primaryIdentity.provider,
          model: resolved?.model ?? primaryIdentity.model,
        },
        isFallback: false,
        closed: false,
      };
    };
    return isRetry ? runWithLlmLiveAttemptKind("retry", run) : run();
  };

  const openPrimaryWithRetries = async (): Promise<{
    attempt: ActiveStreamAttempt<TChunk, TState>;
    retriesUsed: number;
  }> => {
    let retriesUsed = 0;
    while (true) {
      try {
        const attempt = await openPrimaryAttempt(retriesUsed > 0);
        return { attempt, retriesUsed };
      } catch (error) {
        const eligibility = classifyFallbackEligibility(error, input.signal);
        if (
          retriesUsed < maxPrimaryPreFirstChunkRetries
          && eligibility.eligible
          && !isTerminalFallbackError(error, input.signal)
        ) {
          retriesUsed += 1;
          const delayMs = resolvePreFirstChunkRetryDelayMs(eligibility.retryAfterMs, input.primaryRetryDelayMs);
          input.onPrimaryRetry?.({
            attempt: retriesUsed + 1,
            maxAttempts: maxPrimaryPreFirstChunkRetries + 1,
            delayMs,
            error,
          });
          await waitWithAbortSignal(delayMs, input.signal);
          continue;
        }
        throw error;
      }
    }
  };

  const openFallbackAttempt = async (
    entry: NormalizedFallbackCandidate,
    routeDegradedReason: string,
    primaryErrorSummary: string | null,
  ): Promise<ActiveStreamAttempt<TChunk, TState>> => {
    return runWithLlmLiveAttemptKind("fallback", async () => {
      const llm = await input.createLlm(
        entry.provider,
        buildIsolatedFallbackClientOptions({
          entry,
          routeDegradedReason,
          primaryErrorSummary,
          timeoutMs: input.timeoutMs,
          promptMeta: input.promptMeta,
          reasoningEnabled: input.reasoningEnabled,
          mode: input.mode,
        }),
      );
      const initialResolved = getResolvedLLMClientOptionsFromInstance(llm);
      const opened = await input.openAttempt(llm, initialResolved, {
        provider: initialResolved?.provider ?? entry.provider,
        model: initialResolved?.model ?? entry.model,
        isFallback: true,
        routeDegraded: true,
        routeDegradedReason,
        primaryErrorSummary,
      });
      const resolved = opened.resolved ?? initialResolved;
      return {
        iterator: opened.rawStream[Symbol.asyncIterator](),
        resolved,
        timeoutGuard: opened.timeoutGuard,
        state: opened.state,
        meta: toFallbackMeta(resolved, entry, routeDegradedReason, primaryErrorSummary),
        target: {
          provider: resolved?.provider ?? entry.provider,
          model: resolved?.model ?? entry.model,
        },
        isFallback: true,
        closed: false,
      };
    });
  };

  const recordFailureIfEligible = (
    target: { provider: LLMProvider; model: string },
    error: unknown,
  ) => {
    const eligibility = classifyFallbackEligibility(error, input.signal);
    const summary = redactInvocationPayload(eligibility.summary).slice(0, 300);
    if (healthCooldown.enabled && eligibility.eligible && target.model) {
      targetHealthRegistry.recordFailure(
        target,
        healthCooldown,
        summary,
        Date.now(),
        { retryAfterMs: eligibility.retryAfterMs, failureReason: eligibility.reason },
      );
    }
    return { eligibility, summary };
  };

  const recordSuccessIfEnabled = (target: { provider: LLMProvider; model: string }) => {
    if (healthCooldown.enabled && target.model) {
      targetHealthRegistry.recordSuccess(target);
    }
  };

  const wrapStream = (
    initialAttempt: ActiveStreamAttempt<TChunk, TState>,
    state: {
      nextCandidateIndex: number;
      primaryRetriesUsed: number;
      primaryCoolingDown: boolean;
      primaryError: unknown;
      primaryErrorSummary: string | null;
      primaryEligibility: ReturnType<typeof classifyFallbackEligibility> | null;
      fallbackErrors: Array<{ provider: string; model: string; reason: string }>;
    },
  ): {
    stream: AsyncIterable<TChunk>;
    getMeta: () => RouteFallbackExecutionMeta;
    getResolved: () => ResolvedLLMClientOptions | undefined;
    getState: () => TState;
    initialResolved: ResolvedLLMClientOptions | undefined;
    initialState: TState;
  } => {
    let activeAttempt: ActiveStreamAttempt<TChunk, TState> = initialAttempt;
    let emittedAnyChunk = false;
    let finished = false;

    const readStep = async (attempt: ActiveStreamAttempt<TChunk, TState>) => (
      attempt.timeoutGuard
        ? attempt.timeoutGuard.raceWithTimeout(attempt.iterator.next())
        : attempt.iterator.next()
    );

    const stream: AsyncIterable<TChunk> = {
      [Symbol.asyncIterator]() {
        return {
          async next(): Promise<IteratorResult<TChunk>> {
            if (finished) {
              return { done: true, value: undefined };
            }
            while (true) {
              try {
                const step = await (activeAttempt.isFallback
                  ? runWithLlmLiveAttemptKind("fallback", () => readStep(activeAttempt))
                  : readStep(activeAttempt));
                if (step.done) {
                  finished = true;
                  activeAttempt.closed = true;
                  activeAttempt.timeoutGuard?.dispose();
                  recordSuccessIfEnabled(activeAttempt.target);
                  return { done: true, value: undefined };
                }
                activeAttempt.timeoutGuard?.touchActivity();
                emittedAnyChunk = true;
                return { done: false, value: step.value };
              } catch (error) {
                const failedAttempt = activeAttempt;
                await closeAttempt(failedAttempt);
                const { eligibility, summary } = recordFailureIfEligible(failedAttempt.target, error);

                // Once any chunk reached the caller, we cannot seamlessly switch or retry mid-response.
                if (emittedAnyChunk || isTerminalFallbackError(error, input.signal)) {
                  finished = true;
                  throw error;
                }

                // Pre-first-chunk primary transport retry (#584): retry transient 429/5xx/timeout/network errors
                // before exhausting primary or escalating to fallback candidates.
                if (
                  !failedAttempt.isFallback
                  && state.primaryRetriesUsed < maxPrimaryPreFirstChunkRetries
                  && eligibility.eligible
                ) {
                  state.primaryRetriesUsed += 1;
                  const delayMs = resolvePreFirstChunkRetryDelayMs(eligibility.retryAfterMs, input.primaryRetryDelayMs);
                  input.onPrimaryRetry?.({
                    attempt: state.primaryRetriesUsed + 1,
                    maxAttempts: maxPrimaryPreFirstChunkRetries + 1,
                    delayMs,
                    error,
                  });
                  try {
                    await waitWithAbortSignal(delayMs, input.signal);
                    activeAttempt = await openPrimaryAttempt(true);
                    continue;
                  } catch (retryOpenError) {
                    const retryRecorded = recordFailureIfEligible(failedAttempt.target, retryOpenError);
                    if (isTerminalFallbackError(retryOpenError, input.signal)) {
                      finished = true;
                      throw retryOpenError;
                    }
                    state.primaryError = retryOpenError;
                    state.primaryErrorSummary = retryRecorded.summary;
                    state.primaryEligibility = retryRecorded.eligibility;
                    if (fastPath || candidates.length === 0) {
                      finished = true;
                      throw retryOpenError;
                    }
                  }
                } else {
                  if (fastPath) {
                    finished = true;
                    throw error;
                  }
                  if (!failedAttempt.isFallback) {
                    state.primaryError = error;
                    state.primaryErrorSummary = summary;
                    state.primaryEligibility = eligibility;
                    if (candidates.length === 0) {
                      finished = true;
                      throw error;
                    }
                  } else {
                    state.fallbackErrors.push({
                      provider: failedAttempt.target.provider,
                      model: failedAttempt.target.model,
                      reason: summary,
                    });
                  }
                }

                let switched = false;
                while (state.nextCandidateIndex < candidates.length) {
                  const entry = candidates[state.nextCandidateIndex++];
                  const gate = shouldSkipFallbackCandidate({
                    candidate: entry,
                    primaryProvider: primaryIdentity.provider,
                    primaryCoolingDown: state.primaryCoolingDown,
                    primaryEligibility: state.primaryEligibility,
                    candidateCoolingDown: healthCooldown.enabled && targetHealthRegistry.isCoolingDown(entry),
                  });
                  if (gate.skip) {
                    continue;
                  }
                  const routeDegradedReason = formatFallbackSwitchReason({
                    primaryCoolingDown: state.primaryCoolingDown,
                    primaryErrorSummary: state.primaryErrorSummary,
                    candidate: entry,
                  });
                  try {
                    activeAttempt = await openFallbackAttempt(entry, routeDegradedReason, state.primaryErrorSummary);
                    switched = true;
                    break;
                  } catch (openError) {
                    const openRecorded = recordFailureIfEligible(entry, openError);
                    state.fallbackErrors.push({
                      provider: entry.provider,
                      model: entry.model,
                      reason: openRecorded.summary,
                    });
                    if (isTerminalFallbackError(openError, input.signal)) {
                      finished = true;
                      throw openError;
                    }
                  }
                }

                if (!switched) {
                  finished = true;
                  throw buildExhaustedFallbackError({
                    primaryError: state.primaryError,
                    primaryIdentity,
                    primaryErrorSummary: state.primaryErrorSummary,
                    fallbackErrors: state.fallbackErrors,
                  });
                }
              }
            }
          },
          async return(value?: unknown): Promise<IteratorResult<TChunk>> {
            finished = true;
            await closeAttempt(activeAttempt);
            return { done: true, value };
          },
          async throw(error?: unknown): Promise<IteratorResult<TChunk>> {
            finished = true;
            await closeAttempt(activeAttempt);
            throw error;
          },
        };
      },
    };

    return {
      stream,
      getMeta: () => activeAttempt.meta,
      getResolved: () => activeAttempt.resolved,
      getState: () => activeAttempt.state,
      initialResolved: initialAttempt.resolved,
      initialState: initialAttempt.state,
    };
  };

  if (fastPath) {
    const { attempt, retriesUsed } = await openPrimaryWithRetries();
    return wrapStream(attempt, {
      nextCandidateIndex: 0,
      primaryRetriesUsed: retriesUsed,
      primaryCoolingDown: false,
      primaryError: null,
      primaryErrorSummary: null,
      primaryEligibility: null,
      fallbackErrors: [],
    });
  }

  const primaryCoolingDown = healthCooldown.enabled
    && Boolean(primaryIdentity.model)
    && targetHealthRegistry.isCoolingDown(primaryIdentity);

  let primaryError: unknown = null;
  let primaryErrorSummary: string | null = null;
  let primaryEligibility: ReturnType<typeof classifyFallbackEligibility> | null = null;
  const fallbackErrors: Array<{ provider: string; model: string; reason: string }> = [];

  if (primaryCoolingDown) {
    const state = targetHealthRegistry.getState(primaryIdentity);
    primaryErrorSummary = `主目标 ${primaryIdentity.provider}/${primaryIdentity.model} 冷却中（${state?.lastError ?? "连续失败"}）`;
  } else {
    try {
      const { attempt, retriesUsed } = await openPrimaryWithRetries();
      return wrapStream(attempt, {
        nextCandidateIndex: 0,
        primaryRetriesUsed: retriesUsed,
        primaryCoolingDown: false,
        primaryError: null,
        primaryErrorSummary: null,
        primaryEligibility: null,
        fallbackErrors,
      });
    } catch (error) {
      primaryError = error;
      const recorded = recordFailureIfEligible(primaryIdentity, error);
      primaryEligibility = recorded.eligibility;
      primaryErrorSummary = recorded.summary;
      if (isTerminalFallbackError(error, input.signal) || candidates.length === 0) {
        throw error;
      }
      if (!candidates.some((entry) => !entry.strictTransportOnly || primaryEligibility?.eligible)) {
        throw error;
      }
    }
  }

  let nextCandidateIndex = 0;
  while (nextCandidateIndex < candidates.length) {
    const entry = candidates[nextCandidateIndex++];
    if (healthCooldown.enabled && targetHealthRegistry.isCoolingDown(entry)) {
      continue;
    }
    if (!primaryCoolingDown && primaryEligibility && entry.strictTransportOnly && !primaryEligibility.eligible) {
      continue;
    }
    const routeDegradedReason = primaryCoolingDown
      ? `${primaryErrorSummary ?? "主目标冷却中"}，直接切换至 ${entry.provider}/${entry.model}`
      : `主目标失败（${primaryErrorSummary ?? "可重试传输失败"}），降级至 ${entry.provider}/${entry.model}`;
    try {
      const attempt = await openFallbackAttempt(entry, routeDegradedReason, primaryErrorSummary);
      return wrapStream(attempt, {
        nextCandidateIndex,
        primaryRetriesUsed: maxPrimaryPreFirstChunkRetries,
        primaryCoolingDown,
        primaryError,
        primaryErrorSummary,
        primaryEligibility,
        fallbackErrors,
      });
    } catch (fallbackError) {
      const recorded = recordFailureIfEligible(entry, fallbackError);
      fallbackErrors.push({ provider: entry.provider, model: entry.model, reason: recorded.summary });
      if (isTerminalFallbackError(fallbackError, input.signal)) {
        throw fallbackError;
      }
    }
  }

  throw buildExhaustedFallbackError({
    primaryError,
    primaryIdentity,
    primaryErrorSummary,
    fallbackErrors,
  });
}
