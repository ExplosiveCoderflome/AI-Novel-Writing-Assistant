import { requestWritingModel } from "../../platform/llm/execution/WritingModelScope";
import { createLlmLiveRetryMessage, LLM_LIVE_SYSTEM_MESSAGES } from "@ai-novel/shared/types/llmLive";
import { finishStructuredDiagnostic, recordStructuredBusinessFailure } from "../../platform/llm/diagnostics/StructuredDiagnosticStore";
import { classifyResponseEvidence, emptyResponseEvidence, terminalResponseReason } from "../../platform/llm/diagnostics/structuredEvidence";
import type { StructuredResponseEvidence } from "@ai-novel/shared/types/structuredDiagnostics";
import { claimModelRequest, currentModelRequestBudget } from "../../platform/llm/retries";
import { HumanMessage, type BaseMessage, type BaseMessageChunk } from "@langchain/core/messages";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import { getLLM, getResolvedLLMClientOptionsFromInstance } from "../../llm/factory";
import {
  createStreamTimeoutController,
  resolveDefaultStreamIdleTimeoutMs,
  runWithEnforcedTimeout,
} from "../../llm/invokeTimeout";
import { createInvocationParseScope } from "../../llm/compatibility";
import {
  captureCurrentPromptInvocationScope,
  iteratePromptInvocationScope,
  resumeCurrentPromptInvocationScope,
  runWithPromptInvocationScope,
} from "./promptInvocationScope";
import {
  invokeStructuredLlmDetailed,
  parseStructuredLlmRawContentDetailed,
  formatLivePrompt,
  type StructuredInvokeResult,
} from "../../llm/structuredInvoke";
import {
  buildStructuredResponseFormat,
  resolveStructuredOutputProfile,
  selectStructuredOutputStrategy,
} from "../../llm/structuredOutput";
import {
  extractLlmTokenUsage,
  mergeStreamTokenUsage,
  sumTokenUsage,
  type LlmTokenUsageSnapshot,
} from "../../llm/usageTracking";
import { logMemoryUsage } from "../../runtime/memoryTelemetry";
import { toText } from "../../services/novel/novelP0Utils";
import { beginLlmLiveSession } from "../../platform/llm/live/llmLiveSession";
import { isLlmLiveFactoryObservationEnabled } from "../../platform/llm/live/liveConfig";
import { runWithActiveLlmLiveSession, runWithLlmLiveAttemptKind } from "../../platform/llm/live/liveContext";
import { executeStreamWithRouteFallback, executeWithRouteFallback } from "../../llm/routeFallbackExecutor";
import { ReasoningStreamCollector } from "../../llm/reasoning";
import { resolveStructuredRepairGuidance } from "./writingLanguageRepair";
import { captureStreamOutput } from "./promptStreamCapture";
import { prepareEffectivePromptExecution } from "../execution/describePrompt";
import { buildPromptInvocationMeta } from "../execution/preparePrompt";
export { preparePromptExecution, resolvePromptOverlaysForAsset } from "../execution/preparePrompt";
import {
  buildPromptRunResult,
  estimateRenderedPromptChars,
  hashRenderedPromptMessages,
  logPromptEvent,
  markPromptQualityFailure,
  recordPromptFailure,
  recordPromptQualityEvent,
  safeJsonStringify,
  stringifyPromptError,
} from "../diagnostics/promptRunnerDiagnostics";
import type {
  PromptAsset,
  PromptContextBlock,
  PromptExecutionOptions,
  PromptInvocationMeta,
  PromptRenderContext,
  PromptRunResult,
  PromptStreamRunResult,
} from "./promptTypes";

type PromptRunnerLLMFactory = typeof getLLM;
type PromptRunnerStructuredInvoker = typeof invokeStructuredLlmDetailed;

let promptRunnerLLMFactory: PromptRunnerLLMFactory = getLLM;
let promptRunnerStructuredInvoker: PromptRunnerStructuredInvoker = invokeStructuredLlmDetailed;

function resolveStructuredRepairAttempts(asset: PromptAsset<unknown, unknown, unknown>): number {
  return Math.max(0, asset.repairPolicy?.maxAttempts ?? 1);
}

function resolveStructuredFallbackRepairAttempts(asset: PromptAsset<unknown, unknown, unknown>): number {
  return Math.max(0, asset.fallbackRepairPolicy?.maxAttempts ?? resolveStructuredRepairAttempts(asset));
}

function resolveStructuredSemanticRetryAttempts(asset: PromptAsset<unknown, unknown, unknown>): number {
  return Math.max(0, asset.semanticRetryPolicy?.maxAttempts ?? 0);
}

function buildPromptCallOptions(options?: PromptExecutionOptions): Record<string, unknown> {
  const callOptions: Record<string, unknown> = {};
  if (options?.signal) {
    callOptions.signal = options.signal;
  }
  return callOptions;
}

function createPromptAbortError(reason?: unknown): Error {
  if (reason instanceof Error) {
    return reason;
  }
  const error = new Error(
    typeof reason === "string" && reason.trim().length > 0
      ? reason.trim()
      : "The operation was aborted.",
  );
  error.name = "AbortError";
  if (reason !== undefined) {
    (error as Error & { cause?: unknown }).cause = reason;
  }
  return error;
}

function isPromptAbortError(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) {
    return true;
  }
  if (!error || typeof error !== "object") {
    return false;
  }
  const named = error as { name?: unknown; cause?: unknown };
  if (named.name === "AbortError" || named.name === "BookAnalysisRequestAbortedError") {
    return true;
  }
  if (named.cause && named.cause !== error) {
    return isPromptAbortError(named.cause);
  }
  return false;
}

function throwIfPromptAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw createPromptAbortError(signal.reason);
  }
}

function buildDefaultSemanticRetryMessages<I, R>(input: {
  baseMessages: BaseMessage[];
  attempt: number;
  parsedOutput: R;
  validationError: string;
}): BaseMessage[] {
  return [
    ...input.baseMessages,
    new HumanMessage([
      `上一次输出虽然通过了 JSON 结构校验，但没有通过业务校验。这是第 ${input.attempt} 次语义重试。`,
      `失败原因：${input.validationError}`,
      "",
      "上一次的 JSON 输出：",
      safeJsonStringify(input.parsedOutput),
      "",
      "请基于同一任务重新生成完整 JSON 对象。",
      "硬要求：",
      "1. 只输出最终 JSON 对象。",
      "2. 不要输出 Markdown、解释、注释或额外文本。",
      "3. 必须修正上面的业务校验失败点。",
    ].join("\n")),
  ];
}

function buildSemanticRetryMessages<I, O, R>(input: {
  asset: PromptAsset<I, O, R>;
  promptInput: I;
  context: PromptRenderContext;
  baseMessages: BaseMessage[];
  parsedOutput: R;
  validationError: string;
  attempt: number;
}): BaseMessage[] {
  return input.asset.semanticRetryPolicy?.buildMessages?.({
    promptId: input.asset.id,
    promptVersion: input.asset.version,
    attempt: input.attempt,
    promptInput: input.promptInput,
    context: input.context,
    baseMessages: input.baseMessages,
    parsedOutput: input.parsedOutput,
    validationError: input.validationError,
  }) ?? buildDefaultSemanticRetryMessages(input);
}

function applyPromptPostValidate<I, O, R = O>(input: {
  asset: PromptAsset<I, O, R>;
  promptInput: I;
  context: PromptRenderContext;
  rawOutput: R;
}): O {
  return input.asset.postValidate
    ? input.asset.postValidate(input.rawOutput, input.promptInput, input.context)
    : input.rawOutput as unknown as O;
}

async function resolveStructuredOutput<I, O, R = O>(input: {
  asset: PromptAsset<I, O, R>;
  promptInput: I;
  context: PromptRenderContext;
  baseMessages: BaseMessage[];
  outputSchema: NonNullable<PromptAsset<I, O, R>["outputSchema"]>;
  initialResult: StructuredInvokeResult<R>;
  options?: PromptExecutionOptions;
}): Promise<{
  output: O;
  invocation: PromptInvocationMeta;
  postValidateFailureRecovered: boolean;
  finalResult: StructuredInvokeResult<R>;
}> {
  const asset = input.asset as PromptAsset<unknown, unknown, unknown>;
  let currentMessages = input.baseMessages;
  let currentResult = input.initialResult;
  let totalTokenUsage: LlmTokenUsageSnapshot | null = currentResult.tokenUsage ?? null;
  let totalRepairAttempts = currentResult.repairAttempts;
  let repairUsed = currentResult.repairUsed;
  let semanticRetryAttempts = 0;
  const requestBudget = currentModelRequestBudget();
  const maxSemanticRetryAttempts = requestBudget?.remaining() ?? resolveStructuredSemanticRetryAttempts(asset);
  const sharedCorrectionBudget = requestBudget ? undefined : asset.semanticRetryPolicy?.sharedCorrectionBudget;

  while (true) {
    throwIfPromptAborted(input.options?.signal);
    try {
      const output = applyPromptPostValidate({
        asset: input.asset,
        promptInput: input.promptInput,
        context: input.context,
        rawOutput: currentResult.data,
      });
      return {
        output,
        invocation: buildPromptInvocationMeta(
          asset,
          input.context,
          repairUsed,
          totalRepairAttempts,
          semanticRetryAttempts > 0,
          semanticRetryAttempts,
          input.options,
        ),
        postValidateFailureRecovered: false,
        finalResult: {
          ...currentResult,
          tokenUsage: totalTokenUsage,
        },
      };
    } catch (error) {
      if (isPromptAbortError(error, input.options?.signal)) {
        throw input.options?.signal?.aborted ? createPromptAbortError(input.options.signal.reason) : error;
      }
      await recordStructuredBusinessFailure(currentResult.diagnostics?.attemptId);
      if (semanticRetryAttempts >= maxSemanticRetryAttempts
        || requestBudget?.remaining() === 0
        || (sharedCorrectionBudget !== undefined && totalRepairAttempts + semanticRetryAttempts >= sharedCorrectionBudget)
        || asset.semanticRetryPolicy?.shouldRetry?.(error, semanticRetryAttempts) === false) {
        if (requestBudget?.remaining() === 0 && !input.asset.postValidateFailureRecovery) {
          logPromptEvent({
            event: "semantic_retry_skipped",
            asset,
            context: input.context,
            provider: input.options?.provider,
            model: input.options?.model,
            attempt: semanticRetryAttempts,
            validationError: `review_retry_budget_exhausted: ${stringifyPromptError(error)}`,
          });
        }
        if (input.asset.postValidateFailureRecovery) {
          const recoveredOutput = input.asset.postValidateFailureRecovery({
            promptInput: input.promptInput,
            context: input.context,
            rawOutput: currentResult.data,
            validationError: stringifyPromptError(error),
            semanticRetryAttempts,
          });
          if (currentResult.diagnostics?.response) {
            currentResult.diagnostics.response.failureReason = null;
            await finishStructuredDiagnostic(currentResult.diagnostics.attemptId ?? null, "succeeded", currentResult.diagnostics.response);
          }
          logPromptEvent({
            event: "semantic_retry_recovered",
            asset: asset as PromptAsset<unknown, unknown, unknown>,
            context: input.context,
            provider: input.options?.provider,
            model: input.options?.model,
            attempt: semanticRetryAttempts,
            validationError: stringifyPromptError(error),
          });
          recordPromptQualityEvent({
            event: "semantic_retry_recovered",
            promptId: asset.id,
            promptVersion: asset.version,
            taskType: asset.taskType,
            mode: asset.mode,
            provider: input.options?.provider,
            model: input.options?.model,
            stage: input.options?.stage,
            entrypoint: input.options?.entrypoint,
            estimatedInputTokens: input.context.estimatedInputTokens,
            semanticRetryUsed: semanticRetryAttempts > 0,
            semanticRetryAttempts,
            postValidateFailureRecovered: true,
          });
          return {
            output: recoveredOutput,
            invocation: buildPromptInvocationMeta(
              asset,
              input.context,
              repairUsed,
              totalRepairAttempts,
              semanticRetryAttempts > 0,
              semanticRetryAttempts,
              input.options,
            ),
            postValidateFailureRecovered: true,
            finalResult: {
              ...currentResult,
              tokenUsage: totalTokenUsage,
            },
          };
        }
        if (totalTokenUsage && error && typeof error === "object") {
          try {
            Object.defineProperty(error, "tokenUsage", { value: totalTokenUsage, configurable: true });
          } catch {
            // Ignore non-extensible errors.
          }
        }
        throw markPromptQualityFailure(error, "post_validate_failed");
      }

      semanticRetryAttempts += 1;
      recordPromptQualityEvent({
        event: "semantic_retry_start",
        promptId: asset.id,
        promptVersion: asset.version,
        taskType: asset.taskType,
        mode: asset.mode,
        provider: input.options?.provider,
        model: input.options?.model,
        stage: input.options?.stage,
        entrypoint: input.options?.entrypoint,
        estimatedInputTokens: input.context.estimatedInputTokens,
        semanticRetryUsed: true,
        semanticRetryAttempts,
      });
      logPromptEvent({
        event: "semantic_retry_start",
        asset: asset as PromptAsset<unknown, unknown, unknown>,
        context: input.context,
        provider: input.options?.provider,
        model: input.options?.model,
        attempt: semanticRetryAttempts,
        validationError: stringifyPromptError(error),
      });
      currentMessages = buildSemanticRetryMessages({
        asset: input.asset,
        promptInput: input.promptInput,
        context: input.context,
        baseMessages: input.baseMessages,
        parsedOutput: currentResult.data,
        validationError: stringifyPromptError(error),
        attempt: semanticRetryAttempts,
      });
      throwIfPromptAborted(input.options?.signal);
      try {
        currentResult = await runWithLlmLiveAttemptKind("semantic-retry", () => promptRunnerStructuredInvoker<R>({
          label: `${input.asset.id}@${input.asset.version}#semantic-retry-${semanticRetryAttempts}`,
          provider: input.options?.provider,
          model: input.options?.model,
          temperature: input.options?.temperature,
          reasoningEnabled: input.options?.reasoningEnabled,
          reasoningEffort: input.options?.reasoningEffort as never,
          maxTokens: input.options?.maxTokens,
          automaticMaxTokens: input.options?.automaticMaxTokens,
          baseURL: input.options?.baseURL,
          requestProtocol: input.options?.requestProtocol as never,
          structuredStrategy: input.options?.structuredStrategy as never,
          diagnosticContext: input.options?.structuredDiagnosticContext,
          transportRetryCount: input.options?.structuredTransportRetryCount,
          disableAutomaticOutputBudgetRetry: input.options?.disableAutomaticOutputBudgetRetry,
          timeoutMs: input.options?.timeoutMs,
          idleTimeoutMs: input.options?.idleTimeoutMs,
          signal: input.options?.signal,
          taskType: input.asset.taskType,
          messages: currentMessages,
          schema: input.outputSchema,
          maxRepairAttempts: Math.min(resolveStructuredRepairAttempts(asset), sharedCorrectionBudget === undefined
            ? Infinity : Math.max(0, sharedCorrectionBudget - totalRepairAttempts - semanticRetryAttempts)),
          fallbackMaxRepairAttempts: Math.min(resolveStructuredFallbackRepairAttempts(asset), sharedCorrectionBudget === undefined
            ? Infinity : Math.max(0, sharedCorrectionBudget - totalRepairAttempts - semanticRetryAttempts)),
          repairGuidance: resolveStructuredRepairGuidance(asset, input.context.writingLanguage),
          promptMeta: buildPromptInvocationMeta(
            asset,
            input.context,
            repairUsed,
            totalRepairAttempts,
            true,
            semanticRetryAttempts,
            input.options,
          ),
        }));
      } catch (retryError) {
        const retryUsage = (retryError as { diagnostics?: { tokenUsage?: LlmTokenUsageSnapshot | null }; tokenUsage?: LlmTokenUsageSnapshot | null })?.diagnostics?.tokenUsage
          ?? (retryError as { tokenUsage?: LlmTokenUsageSnapshot | null })?.tokenUsage
          ?? null;
        const combinedUsage = sumTokenUsage(totalTokenUsage, retryUsage);
        if (combinedUsage && retryError && typeof retryError === "object") {
          const structured = retryError as { diagnostics?: { tokenUsage?: LlmTokenUsageSnapshot | null } };
          if (structured.diagnostics && typeof structured.diagnostics === "object") {
            structured.diagnostics.tokenUsage = combinedUsage;
          } else {
            try {
              Object.defineProperty(retryError, "tokenUsage", { value: combinedUsage, configurable: true });
            } catch {
              // Ignore non-extensible errors.
            }
          }
        }
        throw retryError;
      }
      totalTokenUsage = sumTokenUsage(totalTokenUsage, currentResult.tokenUsage);
      logPromptEvent({
        event: "semantic_retry_done",
        asset: asset as PromptAsset<unknown, unknown, unknown>,
        context: input.context,
        provider: input.options?.provider,
        model: input.options?.model,
        attempt: semanticRetryAttempts,
      });
      recordPromptQualityEvent({
        event: "semantic_retry_done",
        promptId: asset.id,
        promptVersion: asset.version,
        taskType: asset.taskType,
        mode: asset.mode,
        provider: input.options?.provider,
        model: input.options?.model,
        stage: input.options?.stage,
        entrypoint: input.options?.entrypoint,
        estimatedInputTokens: input.context.estimatedInputTokens,
        repairUsed: currentResult.repairUsed,
        repairAttempts: currentResult.repairAttempts,
        semanticRetryUsed: true,
        semanticRetryAttempts,
      });
      totalRepairAttempts += currentResult.repairAttempts;
      repairUsed = repairUsed || currentResult.repairUsed;
    }
  }
}

function withWritingModel<T extends { options?: PromptExecutionOptions }>(input: T) {
  const target = requestWritingModel(input.options);
  return target ? { ...input, options: { ...input.options, ...target } } : input;
}

export async function runStructuredPrompt<I, O, R = O>(input: {
  asset: PromptAsset<I, O, R>;
  promptInput: I;
  contextBlocks?: PromptContextBlock[];
  options?: PromptExecutionOptions;
  /**
   * When provided, skip a second prompt render and reuse these frozen messages.
   * Used by unified acceptance prepare/execute to eliminate prepare/execute drift.
   */
  frozenMessages?: BaseMessage[];
  /** Frozen render context from prepare; used with frozenMessages to keep telemetry aligned. */
  frozenContext?: PromptRenderContext;
}): Promise<PromptRunResult<O>> {
  return runWithPromptInvocationScope(() => runStructuredPromptInScope(withWritingModel(input)));
}

async function runStructuredPromptInScope<I, O, R = O>(input: {
  asset: PromptAsset<I, O, R>;
  promptInput: I;
  contextBlocks?: PromptContextBlock[];
  options?: PromptExecutionOptions;
  frozenMessages?: BaseMessage[];
  frozenContext?: PromptRenderContext;
}): Promise<PromptRunResult<O>> {
  if (input.asset.mode !== "structured" || !input.asset.outputSchema) {
    throw new Error(`Prompt asset ${input.asset.id}@${input.asset.version} is not a structured prompt.`);
  }
  throwIfPromptAborted(input.options?.signal);

  const outputSchema = input.asset.outputSchema;
  const prepared = input.frozenMessages
    ? (() => {
      const blocks = input.contextBlocks ?? [];
      const context = input.frozenContext ?? {
        blocks,
        selectedBlockIds: blocks.map((block) => block.id),
        droppedBlockIds: [] as string[],
        summarizedBlockIds: [] as string[],
        estimatedInputTokens: blocks.reduce((sum, block) => sum + (block.estimatedTokens || 0), 0),
        writingLanguage: input.options?.writingLanguage,
      };
      return {
        messages: input.frozenMessages!,
        context,
        invocation: buildPromptInvocationMeta(
          input.asset as PromptAsset<unknown, unknown, unknown>,
          context,
          false,
          0,
          false,
          0,
          input.options,
        ),
      };
    })()
    : await prepareEffectivePromptExecution(input);
  const { messages } = prepared;
  logPromptEvent({
    event: "started",
    asset: input.asset as PromptAsset<unknown, unknown, unknown>,
    context: prepared.context,
    provider: input.options?.provider,
    model: input.options?.model,
  });
  const startedAt = Date.now();
  const renderedPromptChars = estimateRenderedPromptChars(messages);
  const renderedPromptHash = hashRenderedPromptMessages(messages);
  const execute = async () => {
    throwIfPromptAborted(input.options?.signal);
    const result = await promptRunnerStructuredInvoker<R>({
      label: `${input.asset.id}@${input.asset.version}`,
      provider: input.options?.provider,
      model: input.options?.model,
      temperature: input.options?.temperature,
      reasoningEnabled: input.options?.reasoningEnabled,
      reasoningEffort: input.options?.reasoningEffort as never,
      maxTokens: input.options?.maxTokens,
      automaticMaxTokens: input.options?.automaticMaxTokens,
      baseURL: input.options?.baseURL,
      requestProtocol: input.options?.requestProtocol as never,
      structuredStrategy: input.options?.structuredStrategy as never,
      diagnosticContext: input.options?.structuredDiagnosticContext,
      transportRetryCount: input.options?.structuredTransportRetryCount,
      disableAutomaticOutputBudgetRetry: input.options?.disableAutomaticOutputBudgetRetry,
      timeoutMs: input.options?.timeoutMs,
      idleTimeoutMs: input.options?.idleTimeoutMs,
      signal: input.options?.signal,
      taskType: input.asset.taskType,
      messages,
      schema: outputSchema,
      maxRepairAttempts: resolveStructuredRepairAttempts(input.asset as PromptAsset<unknown, unknown, unknown>),
      fallbackMaxRepairAttempts: resolveStructuredFallbackRepairAttempts(input.asset as PromptAsset<unknown, unknown, unknown>),
      repairGuidance: resolveStructuredRepairGuidance(input.asset, prepared.context.writingLanguage),
      promptMeta: prepared.invocation,
    });
    logMemoryUsage({
      event: "structured_invoke_done",
      component: "runStructuredPrompt",
      taskId: input.options?.taskId,
      novelId: input.options?.novelId,
      chapterId: input.options?.chapterId,
      volumeId: input.options?.volumeId,
      stage: input.options?.stage,
      itemKey: input.options?.itemKey,
      scope: input.options?.scope ?? input.options?.triggerReason,
      entrypoint: input.options?.entrypoint,
      promptId: input.asset.id,
      promptVersion: input.asset.version,
      provider: input.options?.provider,
      model: input.options?.model,
      renderedPromptChars,
    });
    const resolved = await resolveStructuredOutput({
      asset: input.asset,
      promptInput: input.promptInput,
      context: prepared.context,
      baseMessages: messages,
      outputSchema,
      initialResult: result,
      options: input.options,
    });
    logMemoryUsage({
      event: "before_prompt_result_return",
      component: "runStructuredPrompt",
      taskId: input.options?.taskId,
      novelId: input.options?.novelId,
      chapterId: input.options?.chapterId,
      volumeId: input.options?.volumeId,
      stage: input.options?.stage,
      itemKey: input.options?.itemKey,
      scope: input.options?.scope ?? input.options?.triggerReason,
      entrypoint: input.options?.entrypoint,
      promptId: input.asset.id,
      promptVersion: input.asset.version,
      provider: input.options?.provider,
      model: input.options?.model,
      renderedPromptChars,
    });
    const finalDiagnostics = resolved.finalResult.diagnostics;
    return buildPromptRunResult({
      asset: input.asset as PromptAsset<unknown, unknown, unknown>,
      output: resolved.output,
      context: prepared.context,
      provider: input.options?.provider,
      model: input.options?.model,
      resolvedProvider: finalDiagnostics?.target?.provider,
      resolvedModel: finalDiagnostics?.target?.model,
      fallbackUsed: finalDiagnostics?.fallbackUsed,
      routeDegraded: finalDiagnostics?.routeDegraded,
      routeDegradedReason: finalDiagnostics?.routeDegradedReason,
      primaryErrorSummary: finalDiagnostics?.primaryErrorSummary,
      latencyMs: Date.now() - startedAt,
      invocation: resolved.invocation,
      renderedPromptChars,
      renderedPromptHash,
      tokenUsage: resolved.finalResult.tokenUsage ?? result.tokenUsage,
      postValidateFailureRecovered: resolved.postValidateFailureRecovered,
    });
  };
  try {
    if (isLlmLiveFactoryObservationEnabled()) {
      const logicalSession = beginLlmLiveSession({
        label: `${input.asset.id}@${input.asset.version}`,
        mode: "structured",
        promptMeta: prepared.invocation,
        provider: input.options?.provider ?? null,
        model: input.options?.model ?? null,
        promptText: formatLivePrompt(messages),
        reasoningEnabled: input.options?.reasoningEnabled,
      });
      return await runWithActiveLlmLiveSession(logicalSession, async () => {
        try {
          const out = await execute();
          logicalSession.complete();
          return out;
        } catch (err) {
          logicalSession.fail(err);
          throw err;
        }
      }, { attemptKind: "main" });
    }
    return await execute();
  } catch (error) {
    recordPromptFailure({
      asset: input.asset as PromptAsset<unknown, unknown, unknown>,
      context: prepared.context,
      invocation: prepared.invocation,
      provider: input.options?.provider,
      model: input.options?.model,
      latencyMs: Date.now() - startedAt,
      renderedPromptChars,
      renderedPromptHash,
      error,
    });
    throw error;
  }
}

export async function runTextPrompt<I>(input: {
  asset: PromptAsset<I, string, string>;
  promptInput: I;
  contextBlocks?: PromptContextBlock[];
  options?: PromptExecutionOptions;
}): Promise<PromptRunResult<string>> {
  return runWithPromptInvocationScope(() => runTextPromptInScope(withWritingModel(input)));
}

async function runTextPromptInScope<I>(input: {
  asset: PromptAsset<I, string, string>;
  promptInput: I;
  contextBlocks?: PromptContextBlock[];
  options?: PromptExecutionOptions;
}): Promise<PromptRunResult<string>> {
  if (input.asset.mode !== "text") {
    throw new Error(`Prompt asset ${input.asset.id}@${input.asset.version} is not a text prompt.`);
  }

  const prepared = await prepareEffectivePromptExecution(input);
  const startedAt = Date.now();
  const { messages } = prepared;
  const renderedPromptChars = estimateRenderedPromptChars(messages);
  const renderedPromptHash = hashRenderedPromptMessages(messages);
  let liveSession!: ReturnType<typeof beginLlmLiveSession>;
  try {
    const promptText = formatLivePrompt(messages);
    const factoryObserve = isLlmLiveFactoryObservationEnabled();
    const execution = await executeWithRouteFallback({
      taskType: input.asset.taskType,
      stage: input.options?.stage,
      primaryProvider: input.options?.provider,
      primaryModel: input.options?.model,
      temperature: input.options?.temperature,
      reasoningEnabled: input.options?.reasoningEnabled,
      maxTokens: input.options?.maxTokens,
      automaticMaxTokens: input.options?.automaticMaxTokens,
      timeoutMs: input.options?.timeoutMs,
      signal: input.options?.signal,
      promptMeta: prepared.invocation,
      createLlm: (provider, options) => promptRunnerLLMFactory(provider, options as Parameters<typeof getLLM>[1]),
      runAttempt: async (llm, resolvedLLM) => {
        if (!liveSession) {
          liveSession = beginLlmLiveSession({
            label: input.asset.id + "@" + input.asset.version,
            mode: "text",
            promptMeta: prepared.invocation,
            provider: resolvedLLM?.provider ?? input.options?.provider,
            model: resolvedLLM?.model ?? input.options?.model,
            promptText,
            reasoningEnabled: resolvedLLM?.reasoningEnabled ?? input.options?.reasoningEnabled,
          });
        } else {
          liveSession.bindTarget({
            provider: resolvedLLM?.provider ?? input.options?.provider,
            model: resolvedLLM?.model ?? input.options?.model,
            reasoningEnabled: resolvedLLM?.reasoningEnabled ?? input.options?.reasoningEnabled,
            promptText,
          });
        }
        liveSession.phase("streaming", "模型正在返回内容", LLM_LIVE_SYSTEM_MESSAGES.receivingContent);
        const invokeBody = () => runWithEnforcedTimeout({
          label: `${input.asset.id}@${input.asset.version}`,
          timeoutMs: input.options?.timeoutMs,
          idleTimeoutMs: resolveDefaultStreamIdleTimeoutMs(input.options?.idleTimeoutMs),
          signal: input.options?.signal,
          run: async (signal, touchActivity) => {
            const callOptions = {
              ...buildPromptCallOptions(input.options),
              ...(signal ? { signal } : {}),
            };
            await claimModelRequest({configuration:getResolvedLLMClientOptionsFromInstance(llm),input:messages,options:callOptions});
            const stream = await liveSession.observe(() => llm.stream(messages, callOptions));
            touchActivity?.();
            let collectedOutput = "";
            let collectedUsage: LlmTokenUsageSnapshot | null = null;
            const reasoningCollector = new ReasoningStreamCollector();
            for await (const chunk of stream) {
              touchActivity?.();
              const content = toText(chunk.content);
              collectedOutput += content;
              liveSession.delta(content);
              liveSession.reasoning(reasoningCollector.push(chunk, content));
              collectedUsage = mergeStreamTokenUsage(collectedUsage, extractLlmTokenUsage(chunk));
            }
            liveSession.reasoning(reasoningCollector.flush());
            return { rawOutput: collectedOutput, tokenUsage: collectedUsage };
          },
        });
        return factoryObserve ? runWithActiveLlmLiveSession(liveSession, invokeBody, { attemptKind: resolvedLLM?.fallbackUsed ? "fallback" : "main" }) : invokeBody();
      },
    });
    const { rawOutput, tokenUsage } = execution.value;
    liveSession.phase("validating", "正在整理生成结果", LLM_LIVE_SYSTEM_MESSAGES.organizing);
    const output = applyPromptPostValidate({
      asset: input.asset,
      promptInput: input.promptInput,
      context: prepared.context,
      rawOutput,
    });
    if (!factoryObserve) {
      liveSession.usage(tokenUsage ? { ...tokenUsage, reasoningTokens: tokenUsage.reasoningTokens ?? null } : null);
    }
    liveSession.complete();
    return buildPromptRunResult({
      asset: input.asset as PromptAsset<unknown, unknown, unknown>,
      output,
      context: prepared.context,
      provider: input.options?.provider,
      model: input.options?.model,
      resolvedProvider: execution.meta.resolvedProvider,
      resolvedModel: execution.meta.resolvedModel,
      fallbackUsed: execution.meta.fallbackUsed,
      routeDegraded: execution.meta.routeDegraded,
      routeDegradedReason: execution.meta.routeDegradedReason,
      primaryErrorSummary: execution.meta.primaryErrorSummary,
      latencyMs: Date.now() - startedAt,
      invocation: buildPromptInvocationMeta(
        input.asset as PromptAsset<unknown, unknown, unknown>,
        prepared.context,
        false,
        0,
        false,
        0,
        input.options,
      ),
      renderedPromptChars,
      renderedPromptHash,
      tokenUsage,
    });
  } catch (error) {
    // A failed resolution has no confirmed target or sent messages.
    (liveSession ?? beginLlmLiveSession({
      label: input.asset.id + "@" + input.asset.version,
      mode: "text",
      promptMeta: prepared.invocation,
    })).fail(error);
    recordPromptFailure({
      asset: input.asset as PromptAsset<unknown, unknown, unknown>,
      context: prepared.context,
      invocation: prepared.invocation,
      provider: input.options?.provider,
      model: input.options?.model,
      latencyMs: Date.now() - startedAt,
      renderedPromptChars,
      renderedPromptHash,
      error,
    });
    throw error;
  }
}

export async function streamTextPrompt<I>(input: {
  asset: PromptAsset<I, string, string>;
  promptInput: I;
  contextBlocks?: PromptContextBlock[];
  options?: PromptExecutionOptions;
}): Promise<PromptStreamRunResult<string>> {
  return runWithPromptInvocationScope(() => streamTextPromptInScope(withWritingModel(input)));
}

async function streamTextPromptInScope<I>(input: {
  asset: PromptAsset<I, string, string>;
  promptInput: I;
  contextBlocks?: PromptContextBlock[];
  options?: PromptExecutionOptions;
}): Promise<PromptStreamRunResult<string>> {
  if (input.asset.mode !== "text") {
    throw new Error(`Prompt asset ${input.asset.id}@${input.asset.version} is not a text prompt.`);
  }

  const prepared = await prepareEffectivePromptExecution(input);
  const startedAt = Date.now();
  const { messages } = prepared;
  const renderedPromptChars = estimateRenderedPromptChars(messages);
  const renderedPromptHash = hashRenderedPromptMessages(messages);
  let liveSession!: ReturnType<typeof beginLlmLiveSession>;
  let captured: ReturnType<typeof captureStreamOutput>;
  let execution: Awaited<ReturnType<typeof executeStreamWithRouteFallback<BaseMessageChunk, undefined>>>;
  const factoryObserve = isLlmLiveFactoryObservationEnabled();
  try {
    const promptText = formatLivePrompt(prepared.messages);
    execution = await executeStreamWithRouteFallback<BaseMessageChunk, undefined>({
      mode: "text",
      taskType: input.asset.taskType,
      stage: input.options?.stage,
      primaryProvider: input.options?.provider,
      primaryModel: input.options?.model,
      temperature: input.options?.temperature,
      reasoningEnabled: input.options?.reasoningEnabled,
      maxTokens: input.options?.maxTokens,
      automaticMaxTokens: input.options?.automaticMaxTokens,
      timeoutMs: input.options?.timeoutMs,
      signal: input.options?.signal,
      promptMeta: prepared.invocation,
      createLlm: (provider, options) => promptRunnerLLMFactory(provider, options as Parameters<typeof getLLM>[1]),
      openAttempt: async (llm, nextResolvedLLM, spec) => {
        if (!liveSession) {
          liveSession = beginLlmLiveSession({
            label: input.asset.id + "@" + input.asset.version,
            mode: "text",
            promptMeta: prepared.invocation,
            provider: nextResolvedLLM?.provider ?? input.options?.provider,
            model: nextResolvedLLM?.model ?? input.options?.model,
            promptText,
            reasoningEnabled: nextResolvedLLM?.reasoningEnabled ?? input.options?.reasoningEnabled,
          });
        } else {
          liveSession.bindTarget({
            provider: nextResolvedLLM?.provider ?? input.options?.provider,
            model: nextResolvedLLM?.model ?? input.options?.model,
            reasoningEnabled: nextResolvedLLM?.reasoningEnabled ?? input.options?.reasoningEnabled,
            promptText,
          });
        }
        const timeoutGuard = createStreamTimeoutController({
          label: `${input.asset.id}@${input.asset.version}`,
          timeoutMs: input.options?.timeoutMs,
          idleTimeoutMs: resolveDefaultStreamIdleTimeoutMs(input.options?.idleTimeoutMs),
          signal: input.options?.signal,
        });
        try {
          const callOptions = {
            ...buildPromptCallOptions(input.options),
            ...(timeoutGuard.signal ? { signal: timeoutGuard.signal } : {}),
          };
          liveSession.phase("streaming", "模型正在返回内容", LLM_LIVE_SYSTEM_MESSAGES.receivingContent);
          await claimModelRequest({ configuration: nextResolvedLLM, input: messages, options: callOptions });
          const runStream = () => timeoutGuard.raceWithTimeout(
            timeoutGuard.runWithQueuePause(() => liveSession.observe(() => llm.stream(messages, callOptions))),
          );
          const rawStream = await (factoryObserve
            ? runWithActiveLlmLiveSession(liveSession, runStream, { attemptKind: spec.isFallback ? "fallback" : "main" })
            : runStream());
          timeoutGuard.touchActivity();
          return {
            rawStream: rawStream as AsyncIterable<BaseMessageChunk>,
            resolved: nextResolvedLLM,
            timeoutGuard,
            state: undefined,
          };
        } catch (error) {
          timeoutGuard.dispose();
          throw error;
        }
      },
    });
    captured = captureStreamOutput(
      execution.stream,
      (content) => liveSession.delta(content),
      (content) => liveSession.reasoning(content),
    );
  } catch (error) {
    // A failed resolution has no confirmed target or sent messages.
    (liveSession ?? beginLlmLiveSession({
      label: input.asset.id + "@" + input.asset.version,
      mode: "text",
      promptMeta: prepared.invocation,
    })).fail(error);
    recordPromptFailure({
      asset: input.asset as PromptAsset<unknown, unknown, unknown>,
      context: prepared.context,
      invocation: prepared.invocation,
      provider: input.options?.provider,
      model: input.options?.model,
      latencyMs: Date.now() - startedAt,
      renderedPromptChars,
      renderedPromptHash,
      error,
    });
    throw error;
  }

  const invocationScope = captureCurrentPromptInvocationScope();
  const complete = captured.completedText.then((content) => resumeCurrentPromptInvocationScope(invocationScope, async () => {
      liveSession.phase("validating", "正在整理生成结果", LLM_LIVE_SYSTEM_MESSAGES.organizing);
      const output = applyPromptPostValidate({
        asset: input.asset,
        promptInput: input.promptInput,
        context: prepared.context,
        rawOutput: content,
      });
      const tokenUsage = await captured.completedUsage.catch(() => null);
      const routeMeta = execution.getMeta();
      const result = buildPromptRunResult({
        asset: input.asset as PromptAsset<unknown, unknown, unknown>,
        output,
        context: prepared.context,
        provider: input.options?.provider,
        model: input.options?.model,
        resolvedProvider: routeMeta.resolvedProvider,
        resolvedModel: routeMeta.resolvedModel,
        fallbackUsed: routeMeta.fallbackUsed,
        routeDegraded: routeMeta.routeDegraded,
        routeDegradedReason: routeMeta.routeDegradedReason,
        primaryErrorSummary: routeMeta.primaryErrorSummary,
        latencyMs: Date.now() - startedAt,
        invocation: buildPromptInvocationMeta(
          input.asset as PromptAsset<unknown, unknown, unknown>,
          prepared.context,
          false,
          0,
          false,
          0,
          input.options,
        ),
        renderedPromptChars,
        renderedPromptHash,
        tokenUsage,
      });
      if (!factoryObserve) {
        liveSession.usage(tokenUsage ? { ...tokenUsage, reasoningTokens: tokenUsage.reasoningTokens ?? null } : null);
      }
      liveSession.complete();
      return result;
    })).catch((error) => resumeCurrentPromptInvocationScope(invocationScope, async () => {
      liveSession.fail(error);
      recordPromptFailure({
        asset: input.asset as PromptAsset<unknown, unknown, unknown>,
        context: prepared.context,
        invocation: prepared.invocation,
        provider: input.options?.provider,
        model: input.options?.model,
        latencyMs: Date.now() - startedAt,
        renderedPromptChars,
        renderedPromptHash,
        error,
      });
      throw error;
    }));
  complete.catch(() => undefined);

  return {
    stream: iteratePromptInvocationScope(invocationScope, captured.stream),
    complete,
    context: prepared.context,
    invocation: prepared.invocation,
    get resolvedModel() {
      return toPromptStreamModelSummary(execution.getResolved());
    },
  };
}

function toPromptStreamModelSummary(
  resolved: ReturnType<typeof getResolvedLLMClientOptionsFromInstance>,
) {
  if (!resolved) return undefined;
  return {
    provider: resolved.provider,
    model: resolved.model,
    maxTokens: resolved.maxTokens,
    budgetTrace: resolved.budgetTrace ?? null,
    modelRoute: resolved.modelRoute,
  };
}

export async function streamStructuredPrompt<I, O, R = O>(input: {
  asset: PromptAsset<I, O, R>;
  promptInput: I;
  contextBlocks?: PromptContextBlock[];
  options?: PromptExecutionOptions;
}): Promise<PromptStreamRunResult<O>> {
  return runWithPromptInvocationScope(() => streamStructuredPromptInScope(withWritingModel(input)));
}

async function streamStructuredPromptInScope<I, O, R = O>(input: {
  asset: PromptAsset<I, O, R>;
  promptInput: I;
  contextBlocks?: PromptContextBlock[];
  options?: PromptExecutionOptions;
}): Promise<PromptStreamRunResult<O>> {
  if (input.asset.mode !== "structured" || !input.asset.outputSchema) {
    throw new Error(`Prompt asset ${input.asset.id}@${input.asset.version} is not a structured prompt.`);
  }

  const outputSchema = input.asset.outputSchema;
  const prepared = await prepareEffectivePromptExecution(input);
  const startedAt = Date.now();
  const renderedPromptChars = estimateRenderedPromptChars(prepared.messages);
  const renderedPromptHash = hashRenderedPromptMessages(prepared.messages);
  let liveSession!: ReturnType<typeof beginLlmLiveSession>;
  let captured: ReturnType<typeof captureStreamOutput>;
  type StructuredStreamState = {
    strategy: ReturnType<typeof selectStructuredOutputStrategy>;
    profile: ReturnType<typeof resolveStructuredOutputProfile>;
    responseEvidence: StructuredResponseEvidence | undefined;
  };
  let execution: Awaited<ReturnType<typeof executeStreamWithRouteFallback<BaseMessageChunk, StructuredStreamState>>>;
  const parseScope = createInvocationParseScope();
  const factoryObserveStructured = isLlmLiveFactoryObservationEnabled();
  const promptText = formatLivePrompt(prepared.messages);
  try {
    execution = await executeStreamWithRouteFallback<BaseMessageChunk, StructuredStreamState>({
      mode: "structured",
      taskType: input.asset.taskType,
      stage: input.options?.stage,
      primaryProvider: input.options?.provider,
      primaryModel: input.options?.model,
      temperature: input.options?.temperature,
      reasoningEnabled: input.options?.reasoningEnabled,
      maxTokens: input.options?.maxTokens,
      automaticMaxTokens: input.options?.automaticMaxTokens,
      timeoutMs: input.options?.timeoutMs,
      signal: input.options?.signal,
      promptMeta: prepared.invocation,
      estimatedInputTokens: prepared.context.estimatedInputTokens,
      maxPrimaryPreFirstChunkRetries: 1,
      onPrimaryRetry: ({ attempt, maxAttempts, delayMs }) => {
        const seconds = Math.max(1, Math.ceil(delayMs / 1000));
        liveSession?.phase(
          "waiting_retry",
          `请求遇到临时故障，${seconds} 秒后进行第 ${attempt}/${maxAttempts} 次重试…`,
          createLlmLiveRetryMessage({ seconds, attempt, maxAttempts }),
        );
      },
      createLlm: (provider, options) => promptRunnerLLMFactory(provider, options as Parameters<typeof getLLM>[1]),
      openAttempt: async (llm, nextResolvedLLM, spec) => {
        if (!liveSession) {
          liveSession = beginLlmLiveSession({
            label: input.asset.id + "@" + input.asset.version,
            mode: "structured",
            promptMeta: prepared.invocation,
            provider: nextResolvedLLM?.provider ?? input.options?.provider,
            model: nextResolvedLLM?.model ?? input.options?.model,
            promptText,
            reasoningEnabled: nextResolvedLLM?.reasoningEnabled ?? input.options?.reasoningEnabled,
          });
        } else {
          liveSession.bindTarget({
            provider: nextResolvedLLM?.provider ?? input.options?.provider,
            model: nextResolvedLLM?.model ?? input.options?.model,
            reasoningEnabled: nextResolvedLLM?.reasoningEnabled ?? input.options?.reasoningEnabled,
            promptText,
          });
        }
        const responseEvidence = nextResolvedLLM?.budgetTrace?.source === "provider"
          ? emptyResponseEvidence(nextResolvedLLM.maxTokens, nextResolvedLLM.budgetTrace)
          : undefined;
        const profile = nextResolvedLLM?.structuredProfile ?? resolveStructuredOutputProfile({
          provider: nextResolvedLLM?.provider ?? input.options?.provider ?? "deepseek",
          model: nextResolvedLLM?.model ?? input.options?.model,
          baseURL: nextResolvedLLM?.baseURL,
          requestProtocol: nextResolvedLLM?.requestProtocol,
          executionMode: "structured",
        });
        const strategy = nextResolvedLLM?.structuredStrategy ?? selectStructuredOutputStrategy(profile, outputSchema);
        const invokeOptions: Record<string, unknown> = {};
        const responseFormat = buildStructuredResponseFormat({
          strategy,
          schema: outputSchema,
          label: `${input.asset.id}@${input.asset.version}`,
        });
        if (responseFormat) {
          invokeOptions.response_format = responseFormat;
        }
        const timeoutGuard = createStreamTimeoutController({
          label: `${input.asset.id}@${input.asset.version}`,
          timeoutMs: input.options?.timeoutMs,
          idleTimeoutMs: resolveDefaultStreamIdleTimeoutMs(input.options?.idleTimeoutMs),
          signal: input.options?.signal,
        });
        try {
          if (timeoutGuard.signal) {
            invokeOptions.signal = timeoutGuard.signal;
          } else if (input.options?.signal) {
            invokeOptions.signal = input.options.signal;
          }
          liveSession.phase("streaming", "模型正在返回结构化结果", LLM_LIVE_SYSTEM_MESSAGES.receivingStructured);
          const startRawStream = () => timeoutGuard.raceWithTimeout(
            timeoutGuard.runWithQueuePause(() => liveSession.observe(() => parseScope.run(() => llm.stream(prepared.messages, invokeOptions)))),
          );
          const rawStream = await (factoryObserveStructured
            ? runWithActiveLlmLiveSession(liveSession, startRawStream, { attemptKind: spec.isFallback ? "fallback" : "main" })
            : startRawStream());
          timeoutGuard.touchActivity();
          return {
            rawStream: rawStream as AsyncIterable<BaseMessageChunk>,
            resolved: nextResolvedLLM,
            timeoutGuard,
            state: { strategy, profile, responseEvidence },
          };
        } catch (error) {
          timeoutGuard.dispose();
          throw error;
        }
      },
    });
    captured = captureStreamOutput(
      execution.stream,
      (content) => liveSession.delta(content),
      (content) => liveSession.reasoning(content),
      () => execution.getState().responseEvidence,
    );
  } catch (error) {
    // A failed resolution has no confirmed target or sent messages.
    (liveSession ?? beginLlmLiveSession({
      label: input.asset.id + "@" + input.asset.version,
      mode: "structured",
      promptMeta: prepared.invocation,
    })).fail(error);
    recordPromptFailure({
      asset: input.asset as PromptAsset<unknown, unknown, unknown>,
      context: prepared.context,
      invocation: prepared.invocation,
      provider: input.options?.provider,
      model: input.options?.model,
      latencyMs: Date.now() - startedAt,
      renderedPromptChars,
      renderedPromptHash,
      error,
    });
    throw error;
  }

  const invocationScope = captureCurrentPromptInvocationScope();
  const complete = captured.completedText.then((rawContent) => resumeCurrentPromptInvocationScope(invocationScope, () => parseScope.run(async () => {
      liveSession.phase("validating", "正在检查生成结果", LLM_LIVE_SYSTEM_MESSAGES.checking);
      let repairStarted = false;
      const finalResolved = execution.getResolved();
      const routeMeta = execution.getMeta();
      const { strategy, profile, responseEvidence } = execution.getState();
      const hasContent = Boolean(rawContent.trim());
      const failure = responseEvidence && classifyResponseEvidence(responseEvidence);
      const shouldParse = hasContent || (failure !== "empty_response" && terminalResponseReason(failure));
      if (!hasContent) await parseScope.save(null, "模型没有返回结构化正文。");
      const primaryUsage = await captured.completedUsage;
      const runComplete = async () => {
        const parsed = shouldParse
          ? await liveSession.observe(() => runWithLlmLiveAttemptKind("repair", () => parseStructuredLlmRawContentDetailed({
            rawContent,
            tokenUsage: primaryUsage,
            responseEvidence,
            schema: outputSchema,
            provider: finalResolved?.provider ?? input.options?.provider,
            model: finalResolved?.model ?? input.options?.model,
            temperature: input.options?.temperature,
            maxTokens: input.options?.maxTokens,
            timeoutMs: input.options?.timeoutMs,
            idleTimeoutMs: input.options?.idleTimeoutMs,
            signal: input.options?.signal,
            taskType: input.asset.taskType,
            label: `${input.asset.id}@${input.asset.version}`,
            maxRepairAttempts: resolveStructuredRepairAttempts(input.asset as PromptAsset<unknown, unknown, unknown>),
            repairGuidance: resolveStructuredRepairGuidance(input.asset, prepared.context.writingLanguage),
            promptMeta: prepared.invocation,
            fallbackUsed: routeMeta.fallbackUsed,
            onRepairOutputDelta: (content) => {
              if (!repairStarted) {
                repairStarted = true;
                liveSession.phase("repairing", "正在修复生成结果", LLM_LIVE_SYSTEM_MESSAGES.repairing);
              }
              liveSession.delta(content);
            },
            strategy,
            profile,
          })))
          : await runWithLlmLiveAttemptKind("fallback", () => promptRunnerStructuredInvoker<R>({
            label: `${input.asset.id}@${input.asset.version}#empty-stream-fallback`,
            provider: finalResolved?.provider ?? input.options?.provider,
            model: finalResolved?.model ?? input.options?.model,
            temperature: input.options?.temperature,
            reasoningEnabled: input.options?.reasoningEnabled,
            maxTokens: input.options?.maxTokens,
            automaticMaxTokens: input.options?.automaticMaxTokens,
            timeoutMs: input.options?.timeoutMs,
            idleTimeoutMs: input.options?.idleTimeoutMs,
            signal: input.options?.signal,
            taskType: input.asset.taskType,
            messages: prepared.messages,
            schema: outputSchema,
            structuredStrategy: "prompt_json",
            maxRepairAttempts: resolveStructuredRepairAttempts(input.asset as PromptAsset<unknown, unknown, unknown>),
            repairGuidance: resolveStructuredRepairGuidance(input.asset, prepared.context.writingLanguage),
            fallbackMaxRepairAttempts: resolveStructuredFallbackRepairAttempts(input.asset as PromptAsset<unknown, unknown, unknown>),
            promptMeta: prepared.invocation,
          }));
        if (hasContent) await parseScope.save(parsed.data, null);
        const resolved = await resolveStructuredOutput({
          asset: input.asset,
          promptInput: input.promptInput,
          context: prepared.context,
          baseMessages: prepared.messages,
          outputSchema,
          initialResult: parsed,
          options: input.options,
        });
        const sessionUsage = shouldParse ? parsed.tokenUsage ?? primaryUsage : primaryUsage;
        const tokenUsage = shouldParse
          ? resolved.finalResult.tokenUsage ?? primaryUsage
          : sumTokenUsage(primaryUsage, resolved.finalResult.tokenUsage);
        const finalDiag = resolved.finalResult.diagnostics;
        const result = buildPromptRunResult({
          asset: input.asset as PromptAsset<unknown, unknown, unknown>,
          output: resolved.output,
          context: prepared.context,
          provider: input.options?.provider,
          model: input.options?.model,
          resolvedProvider: finalDiag?.target?.provider ?? routeMeta.resolvedProvider ?? finalResolved?.provider,
          resolvedModel: finalDiag?.target?.model ?? routeMeta.resolvedModel ?? finalResolved?.model,
          fallbackUsed: Boolean(finalDiag?.fallbackUsed || routeMeta.fallbackUsed),
          routeDegraded: Boolean(finalDiag?.routeDegraded || routeMeta.routeDegraded),
          routeDegradedReason: finalDiag?.routeDegradedReason ?? routeMeta.routeDegradedReason,
          primaryErrorSummary: finalDiag?.primaryErrorSummary ?? routeMeta.primaryErrorSummary,
          latencyMs: Date.now() - startedAt,
          invocation: resolved.invocation,
          renderedPromptChars,
          renderedPromptHash,
          tokenUsage,
          postValidateFailureRecovered: resolved.postValidateFailureRecovered,
        });
        if (!isLlmLiveFactoryObservationEnabled()) {
          liveSession.usage(sessionUsage ? { ...sessionUsage, reasoningTokens: sessionUsage.reasoningTokens ?? null } : null);
        }
        liveSession.complete();
        return result;
      };
      return isLlmLiveFactoryObservationEnabled()
        ? runWithActiveLlmLiveSession(liveSession, runComplete, { attemptKind: routeMeta.fallbackUsed ? "fallback" : "main" })
        : runComplete();
    }))).catch((error) => resumeCurrentPromptInvocationScope(invocationScope, async () => {
      await parseScope.save(null, error instanceof Error ? error.message : String(error));
      liveSession.fail(error);
      recordPromptFailure({
        asset: input.asset as PromptAsset<unknown, unknown, unknown>,
        context: prepared.context,
        invocation: prepared.invocation,
        provider: input.options?.provider,
        model: input.options?.model,
        latencyMs: Date.now() - startedAt,
        renderedPromptChars,
        renderedPromptHash,
        error,
      });
      throw error;
    }));
  complete.catch(() => undefined);

  return {
    stream: iteratePromptInvocationScope(invocationScope, captured.stream),
    complete,
    context: prepared.context,
    invocation: prepared.invocation,
    get resolvedModel() {
      return toPromptStreamModelSummary(execution.getResolved());
    },
  };
}

export function setPromptRunnerLLMFactoryForTests(factory?: PromptRunnerLLMFactory): void {
  promptRunnerLLMFactory = factory ?? getLLM;
}

export function setPromptRunnerStructuredInvokerForTests(invoker?: PromptRunnerStructuredInvoker): void {
  promptRunnerStructuredInvoker = invoker ?? invokeStructuredLlmDetailed;
}
