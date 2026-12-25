import { LLM_LIVE_SYSTEM_MESSAGES } from "@ai-novel/shared/types/llmLive";
import { finishStructuredDiagnostic, recordStructuredBusinessFailure } from "../../platform/llm/diagnostics/StructuredDiagnosticStore";
import { classifyResponseEvidence, emptyResponseEvidence, observeStructuredChunk, terminalResponseReason } from "../../platform/llm/diagnostics/structuredEvidence";
import type { StructuredResponseEvidence } from "@ai-novel/shared/types/structuredDiagnostics";
import { claimModelRequest, currentModelRequestBudget } from "../../platform/llm/retries";
import { HumanMessage, type BaseMessage, type BaseMessageChunk } from "@langchain/core/messages";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import { getLLM, getResolvedLLMClientOptionsFromInstance } from "../../llm/factory";
import {
  createStreamTimeoutController,
  resolveDefaultStreamIdleTimeoutMs,
  runWithEnforcedTimeout,
  type StreamTimeoutController,
} from "../../llm/invokeTimeout";
import { createInvocationParseScope } from "../../llm/compatibility";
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
import { recordChapterContextDeliveryReceipt } from "../../services/novel/runtime/chapterContextDeliveryReceipt";
import { beginLlmLiveSession } from "../../platform/llm/live/llmLiveSession";
import { ReasoningStreamCollector } from "../../llm/reasoning";
import { resolveStructuredRepairGuidance } from "./writingLanguageRepair";
import { prepareEffectivePromptExecution } from "../execution/describePrompt";
import { buildPromptInvocationMeta } from "../execution/preparePrompt";
export { preparePromptExecution, resolvePromptOverlaysForAsset } from "../execution/preparePrompt";
import {
  recordPromptQualityEvent,
  type PromptQualityFailureKind,
} from "./promptQualityTelemetry";
import type {
  PromptAsset,
  PromptContextBlock,
  PromptExecutionMeta,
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

function stringifyPromptError(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message.trim();
  }
  if (typeof error === "string" && error.trim().length > 0) {
    return error.trim();
  }
  return String(error);
}

function safeJsonStringify(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    return String(value);
  }
}

function buildPromptCallOptions(options?: PromptExecutionOptions): Record<string, unknown> {
  const callOptions: Record<string, unknown> = {};
  if (options?.signal) {
    callOptions.signal = options.signal;
  }
  return callOptions;
}

function estimateRenderedPromptChars(messages: BaseMessage[]): number {
  return messages.reduce((sum, message) => sum + toText(message.content).length, 0);
}

function estimateOutputChars(output: unknown): number {
  if (typeof output === "string") {
    return output.length;
  }
  return safeJsonStringify(output).length;
}

function isPromptOutputEmpty(output: unknown): boolean {
  return typeof output === "string" && output.trim().length === 0;
}

function markPromptQualityFailure(error: unknown, failureKind: PromptQualityFailureKind): unknown {
  if (error && typeof error === "object") {
    try {
      Object.defineProperty(error, "promptQualityFailureKind", {
        value: failureKind,
        configurable: true,
      });
    } catch {
      // Ignore non-extensible errors.
    }
  }
  return error;
}

function classifyPromptQualityFailure(error: unknown): PromptQualityFailureKind {
  const marked = error as { promptQualityFailureKind?: unknown };
  if (
    marked
    && typeof marked === "object"
    && (
      marked.promptQualityFailureKind === "llm_error"
      || marked.promptQualityFailureKind === "schema_repair_failed"
      || marked.promptQualityFailureKind === "post_validate_failed"
      || marked.promptQualityFailureKind === "empty_output"
      || marked.promptQualityFailureKind === "unknown"
    )
  ) {
    return marked.promptQualityFailureKind;
  }
  const message = stringifyPromptError(error).toLowerCase();
  if (message.includes("schema") || message.includes("json") || message.includes("zod") || message.includes("structured")) {
    return "schema_repair_failed";
  }
  if (message.includes("postvalidate") || message.includes("semantic")) {
    return "post_validate_failed";
  }
  return "llm_error";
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

function logPromptCompletion(input: {
  meta: PromptInvocationMeta;
  provider?: LLMProvider;
  model?: string;
  latencyMs: number;
}): void {
  console.info(
    [
      "[prompt.runner]",
      `promptId=${input.meta.promptId}`,
      `promptVersion=${input.meta.promptVersion}`,
      `taskType=${input.meta.taskType}`,
      input.meta.novelId ? `novelId=${input.meta.novelId}` : "",
      input.meta.chapterId ? `chapterId=${input.meta.chapterId}` : "",
      input.meta.stage ? `stage=${input.meta.stage}` : "",
      typeof input.meta.sceneIndex === "number" ? `sceneIndex=${input.meta.sceneIndex}` : "",
      typeof input.meta.roundIndex === "number" ? `roundIndex=${input.meta.roundIndex}` : "",
      input.meta.triggerReason ? `triggerReason=${JSON.stringify(input.meta.triggerReason)}` : "",
      `contextBlockIds=${input.meta.contextBlockIds.join(",") || "none"}`,
      `droppedContextBlockIds=${input.meta.droppedContextBlockIds.join(",") || "none"}`,
      `summarizedContextBlockIds=${input.meta.summarizedContextBlockIds.join(",") || "none"}`,
      `estimatedInputTokens=${input.meta.estimatedInputTokens}`,
      `repairUsed=${input.meta.repairUsed}`,
      `repairAttempts=${input.meta.repairAttempts}`,
      `semanticRetryUsed=${input.meta.semanticRetryUsed}`,
      `semanticRetryAttempts=${input.meta.semanticRetryAttempts}`,
      `provider=${input.provider ?? "default"}`,
      `model=${input.model ?? "default"}`,
      `latencyMs=${input.latencyMs}`,
    ].join(" "),
  );
}

function logPromptEvent(input: {
  event: string;
  asset: PromptAsset<unknown, unknown, unknown>;
  context: PromptRenderContext;
  provider?: LLMProvider;
  model?: string;
  attempt?: number;
  validationError?: string;
}): void {
  console.info(
    [
      "[prompt.runner]",
      `event=${input.event}`,
      `promptId=${input.asset.id}`,
      `promptVersion=${input.asset.version}`,
      `taskType=${input.asset.taskType}`,
      `contextBlockIds=${input.context.selectedBlockIds.join(",") || "none"}`,
      `estimatedInputTokens=${input.context.estimatedInputTokens}`,
      `provider=${input.provider ?? "default"}`,
      `model=${input.model ?? "default"}`,
      typeof input.attempt === "number" ? `attempt=${input.attempt}` : "",
      input.validationError ? `validationError=${JSON.stringify(input.validationError.slice(0, 240))}` : "",
    ].filter(Boolean).join(" "),
  );
}

function recordPromptCompletion(input: {
  asset: PromptAsset<unknown, unknown, unknown>;
  output: unknown;
  context: PromptRenderContext;
  invocation: PromptInvocationMeta;
  provider?: LLMProvider;
  model?: string;
  latencyMs: number;
  renderedPromptChars?: number;
  tokenUsage?: LlmTokenUsageSnapshot | null;
  postValidateFailureRecovered?: boolean;
}): void {
  recordPromptQualityEvent({
    event: "completed",
    promptId: input.asset.id,
    promptVersion: input.asset.version,
    taskType: input.asset.taskType,
    mode: input.asset.mode,
    provider: input.provider,
    model: input.model,
    stage: input.invocation.stage,
    entrypoint: input.invocation.entrypoint,
    latencyMs: input.latencyMs,
    estimatedInputTokens: input.context.estimatedInputTokens,
    renderedPromptChars: input.renderedPromptChars,
    outputChars: estimateOutputChars(input.output),
    repairUsed: input.invocation.repairUsed,
    repairAttempts: input.invocation.repairAttempts,
    semanticRetryUsed: input.invocation.semanticRetryUsed,
    semanticRetryAttempts: input.invocation.semanticRetryAttempts,
    postValidateFailureRecovered: input.postValidateFailureRecovered,
    emptyOutput: isPromptOutputEmpty(input.output),
    tokenUsage: input.tokenUsage,
  });
  if (input.asset.id === "novel.chapter.writer" && input.invocation.novelId && input.invocation.chapterId) {
    void recordChapterContextDeliveryReceipt({
      novelId: input.invocation.novelId,
      chapterId: input.invocation.chapterId,
      promptId: input.asset.id,
      promptVersion: input.asset.version,
      stage: input.invocation.stage ?? null,
      selectedBlocks: input.context.blocks,
      droppedBlockIds: input.context.droppedBlockIds,
      summarizedBlockIds: input.context.summarizedBlockIds,
      allBlockGroupsById: input.context.blockGroupsById
        ? new Map(Object.entries(input.context.blockGroupsById))
        : undefined,
    }).catch(() => {});
  }
}

function recordPromptFailure(input: {
  asset: PromptAsset<unknown, unknown, unknown>;
  context: PromptRenderContext;
  invocation: PromptInvocationMeta;
  provider?: LLMProvider;
  model?: string;
  latencyMs: number;
  renderedPromptChars?: number;
  error: unknown;
}): void {
  recordPromptQualityEvent({
    event: "failed",
    promptId: input.asset.id,
    promptVersion: input.asset.version,
    taskType: input.asset.taskType,
    mode: input.asset.mode,
    provider: input.provider,
    model: input.model,
    stage: input.invocation.stage,
    entrypoint: input.invocation.entrypoint,
    latencyMs: input.latencyMs,
    estimatedInputTokens: input.context.estimatedInputTokens,
    renderedPromptChars: input.renderedPromptChars,
    repairUsed: input.invocation.repairUsed,
    repairAttempts: input.invocation.repairAttempts,
    semanticRetryUsed: input.invocation.semanticRetryUsed,
    semanticRetryAttempts: input.invocation.semanticRetryAttempts,
    failureKind: classifyPromptQualityFailure(input.error),
  });
}

const STREAM_CLEANUP_TIMEOUT_MS = 50;

function createStreamAbortedError(): Error {
  const error = new Error("模型流式输出在完成前已中断。");
  error.name = "AbortError";
  return error;
}

async function closeStreamIteratorBounded(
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
    await Promise.race([
      returnPromise,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

function captureStreamOutput(
  rawStream: AsyncIterable<BaseMessageChunk>,
  onChunk?: (content: string) => void,
  onReasoning?: (content: string) => void,
  evidence?: StructuredResponseEvidence,
  timeoutGuard?: StreamTimeoutController,
): {
  stream: AsyncIterable<BaseMessageChunk>;
  completedText: Promise<string>;
  completedUsage: Promise<LlmTokenUsageSnapshot | null>;
} {
  let resolveText!: (value: string) => void;
  let rejectText!: (reason?: unknown) => void;
  let resolveUsage!: (value: LlmTokenUsageSnapshot | null) => void;
  let rejectUsage!: (reason?: unknown) => void;
  let settled = false;
  const completedText = new Promise<string>((resolve, reject) => {
    resolveText = resolve;
    rejectText = reject;
  });
  const completedUsage = new Promise<LlmTokenUsageSnapshot | null>((resolve, reject) => {
    resolveUsage = resolve;
    rejectUsage = reject;
  });
  // Attach quiet rejection observers so callers catching stream errors without
  // awaiting completedText/completedUsage never trigger unhandledRejection.
  completedText.catch(() => undefined);
  completedUsage.catch(() => undefined);

  const settleSuccess = (text: string, usage: LlmTokenUsageSnapshot | null) => {
    if (settled) return;
    settled = true;
    resolveText(text);
    resolveUsage(usage);
  };
  const settleFailure = (error: unknown) => {
    if (settled) return;
    settled = true;
    rejectText(error);
    rejectUsage(error);
  };

  const stream: AsyncIterable<BaseMessageChunk> = {
    [Symbol.asyncIterator]() {
      const chunks: string[] = [];
      let usage: LlmTokenUsageSnapshot | null = null;
      const reasoningCollector = new ReasoningStreamCollector();
      const iterator = rawStream[Symbol.asyncIterator]();
      let iteratorClosed = false;
      const closeOnce = () => {
        if (iteratorClosed) return Promise.resolve();
        iteratorClosed = true;
        return closeStreamIteratorBounded(iterator);
      };
      return {
        async next() {
          try {
            const step = timeoutGuard
              ? await timeoutGuard.raceWithTimeout(iterator.next())
              : await iterator.next();
            if (step.done) {
              iteratorClosed = true;
              timeoutGuard?.dispose();
              const tail = reasoningCollector.flush();
              onReasoning?.(tail);
              const text = chunks.join("");
              if (evidence) {
                evidence.reasoningChars += tail.length;
                evidence.contentChars = text.trim().length;
              }
              settleSuccess(text, usage);
              return { done: true as const, value: undefined };
            }
            timeoutGuard?.touchActivity();
            const chunk = step.value;
            const content = toText(chunk.content);
            chunks.push(content);
            onChunk?.(content);
            const reasoning = reasoningCollector.push(chunk, content);
            onReasoning?.(reasoning);
            if (evidence) {
              observeStructuredChunk(evidence, chunk);
              evidence.reasoningChars += reasoning.length;
              usage = evidence.tokenUsage;
            } else {
              usage = mergeStreamTokenUsage(usage, extractLlmTokenUsage(chunk));
            }
            return { done: false as const, value: chunk };
          } catch (error) {
            timeoutGuard?.dispose();
            settleFailure(error);
            await closeOnce();
            throw error;
          }
        },
        async return(value?: unknown) {
          timeoutGuard?.dispose();
          if (!settled) {
            settleFailure(createStreamAbortedError());
          }
          await closeOnce();
          return { done: true as const, value };
        },
        async throw(error?: unknown) {
          timeoutGuard?.dispose();
          settleFailure(error);
          await closeOnce();
          throw error;
        },
      };
    },
  };

  return {
    stream,
    completedText,
    completedUsage,
  };
}

function buildPromptRunResult<T>(input: {
  asset: PromptAsset<unknown, unknown, unknown>;
  output: T;
  context: PromptRenderContext;
  provider?: LLMProvider;
  model?: string;
  resolvedProvider?: LLMProvider;
  resolvedModel?: string;
  fallbackUsed?: boolean;
  latencyMs: number;
  invocation: PromptInvocationMeta;
  renderedPromptChars?: number;
  tokenUsage?: LlmTokenUsageSnapshot | null;
  postValidateFailureRecovered?: boolean;
}): PromptRunResult<T> {
  const meta: PromptExecutionMeta = {
    provider: input.provider,
    model: input.model,
    ...(input.resolvedProvider ? { resolvedProvider: input.resolvedProvider } : {}),
    ...(input.resolvedModel ? { resolvedModel: input.resolvedModel } : {}),
    ...(typeof input.fallbackUsed === "boolean" ? { fallbackUsed: input.fallbackUsed } : {}),
    latencyMs: input.latencyMs,
    invocation: input.invocation,
    tokenUsage: input.tokenUsage ?? null,
  };
  logPromptCompletion({
    meta: input.invocation,
    provider: meta.provider,
    model: meta.model,
    latencyMs: meta.latencyMs,
  });
  recordPromptCompletion({
    asset: input.asset,
    output: input.output,
    context: input.context,
    invocation: input.invocation,
    provider: meta.provider,
    model: meta.model,
    latencyMs: meta.latencyMs,
    renderedPromptChars: input.renderedPromptChars,
    tokenUsage: input.tokenUsage,
    postValidateFailureRecovered: input.postValidateFailureRecovered,
  });
  return {
    output: input.output,
    meta,
    context: input.context,
  };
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
      await recordStructuredBusinessFailure(currentResult.diagnostics?.attemptId);
      if (semanticRetryAttempts >= maxSemanticRetryAttempts
        || requestBudget?.remaining() === 0
        || (sharedCorrectionBudget !== undefined && totalRepairAttempts + semanticRetryAttempts >= sharedCorrectionBudget)
        || asset.semanticRetryPolicy?.shouldRetry?.(error, semanticRetryAttempts) === false) {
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
      try {
        currentResult = await promptRunnerStructuredInvoker<R>({
          label: `${input.asset.id}@${input.asset.version}#semantic-retry-${semanticRetryAttempts}`,
          provider: input.options?.provider,
          model: input.options?.model,
          temperature: input.options?.temperature,
          reasoningEnabled: input.options?.reasoningEnabled,
          maxTokens: input.options?.maxTokens,
          automaticMaxTokens: input.options?.automaticMaxTokens,
          diagnosticContext: input.options?.structuredDiagnosticContext,
          transportRetryCount: input.options?.structuredTransportRetryCount,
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
        });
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

export async function runStructuredPrompt<I, O, R = O>(input: {
  asset: PromptAsset<I, O, R>;
  promptInput: I;
  contextBlocks?: PromptContextBlock[];
  options?: PromptExecutionOptions;
}): Promise<PromptRunResult<O>> {
  if (input.asset.mode !== "structured" || !input.asset.outputSchema) {
    throw new Error(`Prompt asset ${input.asset.id}@${input.asset.version} is not a structured prompt.`);
  }

  const outputSchema = input.asset.outputSchema;
  const prepared = await prepareEffectivePromptExecution(input);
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
  try {
    const result = await promptRunnerStructuredInvoker<R>({
      label: `${input.asset.id}@${input.asset.version}`,
      provider: input.options?.provider,
      model: input.options?.model,
      temperature: input.options?.temperature,
      reasoningEnabled: input.options?.reasoningEnabled,
      maxTokens: input.options?.maxTokens,
      automaticMaxTokens: input.options?.automaticMaxTokens,
      diagnosticContext: input.options?.structuredDiagnosticContext,
      transportRetryCount: input.options?.structuredTransportRetryCount,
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
      latencyMs: Date.now() - startedAt,
      invocation: resolved.invocation,
      renderedPromptChars,
      tokenUsage: resolved.finalResult.tokenUsage ?? result.tokenUsage,
      postValidateFailureRecovered: resolved.postValidateFailureRecovered,
    });
  } catch (error) {
    recordPromptFailure({
      asset: input.asset as PromptAsset<unknown, unknown, unknown>,
      context: prepared.context,
      invocation: prepared.invocation,
      provider: input.options?.provider,
      model: input.options?.model,
      latencyMs: Date.now() - startedAt,
      renderedPromptChars,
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
  if (input.asset.mode !== "text") {
    throw new Error(`Prompt asset ${input.asset.id}@${input.asset.version} is not a text prompt.`);
  }

  const prepared = await prepareEffectivePromptExecution(input);
  const startedAt = Date.now();
  const { messages } = prepared;
  const renderedPromptChars = estimateRenderedPromptChars(messages);
  let liveSession!: ReturnType<typeof beginLlmLiveSession>;
  try {
    const llm = await promptRunnerLLMFactory(input.options?.provider, {
      fallbackProvider: "deepseek",
      model: input.options?.model,
      temperature: input.options?.temperature,
      reasoningEnabled: input.options?.reasoningEnabled,
      maxTokens: input.options?.maxTokens,
      automaticMaxTokens: input.options?.automaticMaxTokens,
      timeoutMs: input.options?.timeoutMs,
      taskType: input.asset.taskType,
      promptMeta: prepared.invocation,
    });
    const resolvedLLM = getResolvedLLMClientOptionsFromInstance(llm);
    liveSession = beginLlmLiveSession({
      label: input.asset.id + "@" + input.asset.version,
      mode: "text",
      promptMeta: prepared.invocation,
      provider: resolvedLLM?.provider ?? input.options?.provider,
      model: resolvedLLM?.model ?? input.options?.model,
      promptText: formatLivePrompt(messages),
      reasoningEnabled: resolvedLLM?.reasoningEnabled ?? input.options?.reasoningEnabled,
    });
    liveSession.phase("streaming", "模型正在返回内容", LLM_LIVE_SYSTEM_MESSAGES.receivingContent);
    const { rawOutput, tokenUsage } = await runWithEnforcedTimeout({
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
    liveSession.phase("validating", "正在整理生成结果", LLM_LIVE_SYSTEM_MESSAGES.organizing);
    const output = applyPromptPostValidate({
      asset: input.asset,
      promptInput: input.promptInput,
      context: prepared.context,
      rawOutput,
    });
    liveSession.usage(tokenUsage ? {
      ...tokenUsage,
      reasoningTokens: tokenUsage.reasoningTokens ?? null,
    } : null);
    liveSession.complete();
    return buildPromptRunResult({
      asset: input.asset as PromptAsset<unknown, unknown, unknown>,
      output,
      context: prepared.context,
      provider: input.options?.provider,
      model: input.options?.model,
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
  if (input.asset.mode !== "text") {
    throw new Error(`Prompt asset ${input.asset.id}@${input.asset.version} is not a text prompt.`);
  }

  const prepared = await prepareEffectivePromptExecution(input);
  const startedAt = Date.now();
  const { messages } = prepared;
  const renderedPromptChars = estimateRenderedPromptChars(messages);
  let liveSession!: ReturnType<typeof beginLlmLiveSession>;
  let captured: ReturnType<typeof captureStreamOutput>;
  let resolvedLLM: ReturnType<typeof getResolvedLLMClientOptionsFromInstance>;
  let timeoutGuard: StreamTimeoutController | undefined;
  try {
    const llm = await promptRunnerLLMFactory(input.options?.provider, {
      fallbackProvider: "deepseek",
      model: input.options?.model,
      temperature: input.options?.temperature,
      reasoningEnabled: input.options?.reasoningEnabled,
      maxTokens: input.options?.maxTokens,
      automaticMaxTokens: input.options?.automaticMaxTokens,
      timeoutMs: input.options?.timeoutMs,
      taskType: input.asset.taskType,
      promptMeta: prepared.invocation,
    });
    resolvedLLM = getResolvedLLMClientOptionsFromInstance(llm);
    liveSession = beginLlmLiveSession({
      label: input.asset.id + "@" + input.asset.version,
      mode: "text",
      promptMeta: prepared.invocation,
      provider: resolvedLLM?.provider ?? input.options?.provider,
      model: resolvedLLM?.model ?? input.options?.model,
      promptText: formatLivePrompt(prepared.messages),
      reasoningEnabled: resolvedLLM?.reasoningEnabled ?? input.options?.reasoningEnabled,
    });
    timeoutGuard = createStreamTimeoutController({
      label: `${input.asset.id}@${input.asset.version}`,
      timeoutMs: input.options?.timeoutMs,
      idleTimeoutMs: resolveDefaultStreamIdleTimeoutMs(input.options?.idleTimeoutMs),
      signal: input.options?.signal,
    });
    const callOptions = {
      ...buildPromptCallOptions(input.options),
      ...(timeoutGuard.signal ? { signal: timeoutGuard.signal } : {}),
    };
    liveSession.phase("streaming", "模型正在返回内容", LLM_LIVE_SYSTEM_MESSAGES.receivingContent);
    await claimModelRequest({configuration:resolvedLLM,input:messages,options:callOptions});
    const rawStream = await timeoutGuard.raceWithTimeout(liveSession.observe(() => llm.stream(messages, callOptions)));
    timeoutGuard.touchActivity();
    captured = captureStreamOutput(
      rawStream as AsyncIterable<BaseMessageChunk>,
      (content) => liveSession.delta(content),
      (content) => liveSession.reasoning(content),
      undefined,
      timeoutGuard,
    );
  } catch (error) {
    timeoutGuard?.dispose();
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
      error,
    });
    throw error;
  }

  const complete = captured.completedText.then(async (content) => {
      liveSession.phase("validating", "正在整理生成结果", LLM_LIVE_SYSTEM_MESSAGES.organizing);
      const output = applyPromptPostValidate({
        asset: input.asset,
        promptInput: input.promptInput,
        context: prepared.context,
        rawOutput: content,
      });
      const tokenUsage = await captured.completedUsage.catch(() => null);
      const result = buildPromptRunResult({
        asset: input.asset as PromptAsset<unknown, unknown, unknown>,
        output,
        context: prepared.context,
        provider: input.options?.provider,
        model: input.options?.model,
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
        tokenUsage,
      });
      liveSession.usage(tokenUsage ? {
        ...tokenUsage,
        reasoningTokens: tokenUsage.reasoningTokens ?? null,
      } : null);
      liveSession.complete();
      return result;
    }).catch((error) => {
      liveSession.fail(error);
      recordPromptFailure({
        asset: input.asset as PromptAsset<unknown, unknown, unknown>,
        context: prepared.context,
        invocation: prepared.invocation,
        provider: input.options?.provider,
        model: input.options?.model,
        latencyMs: Date.now() - startedAt,
        renderedPromptChars,
        error,
      });
      throw error;
    });
  complete.catch(() => undefined);

  return {
    stream: captured.stream,
    complete,
    context: prepared.context,
    invocation: prepared.invocation,
    resolvedModel: toPromptStreamModelSummary(resolvedLLM),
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
  if (input.asset.mode !== "structured" || !input.asset.outputSchema) {
    throw new Error(`Prompt asset ${input.asset.id}@${input.asset.version} is not a structured prompt.`);
  }

  const outputSchema = input.asset.outputSchema;
  const prepared = await prepareEffectivePromptExecution(input);
  const startedAt = Date.now();
  const renderedPromptChars = estimateRenderedPromptChars(prepared.messages);
  let liveSession!: ReturnType<typeof beginLlmLiveSession>;
  let captured: ReturnType<typeof captureStreamOutput>;
  let resolvedLLM: ReturnType<typeof getResolvedLLMClientOptionsFromInstance>;
  let strategy!: ReturnType<typeof selectStructuredOutputStrategy>;
  let profile!: ReturnType<typeof resolveStructuredOutputProfile>;
  let responseEvidence: StructuredResponseEvidence | undefined;
  let timeoutGuard: StreamTimeoutController | undefined;
  const parseScope = createInvocationParseScope();
  try {
    const llm = await promptRunnerLLMFactory(input.options?.provider, {
      fallbackProvider: "deepseek",
      model: input.options?.model,
      temperature: input.options?.temperature,
      reasoningEnabled: input.options?.reasoningEnabled,
      maxTokens: input.options?.maxTokens,
      automaticMaxTokens: input.options?.automaticMaxTokens,
      timeoutMs: input.options?.timeoutMs,
      taskType: input.asset.taskType,
      promptMeta: prepared.invocation,
      executionMode: "structured",
    });
    resolvedLLM = getResolvedLLMClientOptionsFromInstance(llm);
    liveSession = beginLlmLiveSession({
      label: input.asset.id + "@" + input.asset.version,
      mode: "structured",
      promptMeta: prepared.invocation,
      provider: resolvedLLM?.provider ?? input.options?.provider,
      model: resolvedLLM?.model ?? input.options?.model,
      promptText: formatLivePrompt(prepared.messages),
      reasoningEnabled: resolvedLLM?.reasoningEnabled ?? input.options?.reasoningEnabled,
    });
    if (resolvedLLM?.budgetTrace?.source === "provider") {
      responseEvidence = emptyResponseEvidence(resolvedLLM.maxTokens, resolvedLLM.budgetTrace);
    }
    profile = resolvedLLM?.structuredProfile ?? resolveStructuredOutputProfile({
      provider: resolvedLLM?.provider ?? input.options?.provider ?? "deepseek",
      model: resolvedLLM?.model ?? input.options?.model,
      baseURL: resolvedLLM?.baseURL,
      requestProtocol: resolvedLLM?.requestProtocol,
      executionMode: "structured",
    });
    strategy = resolvedLLM?.structuredStrategy ?? selectStructuredOutputStrategy(profile, outputSchema);
    const invokeOptions: Record<string, unknown> = {};
    const responseFormat = buildStructuredResponseFormat({
      strategy,
      schema: outputSchema,
      label: `${input.asset.id}@${input.asset.version}`,
    });
    if (responseFormat) {
      invokeOptions.response_format = responseFormat;
    }
    timeoutGuard = createStreamTimeoutController({
      label: `${input.asset.id}@${input.asset.version}`,
      timeoutMs: input.options?.timeoutMs,
      idleTimeoutMs: resolveDefaultStreamIdleTimeoutMs(input.options?.idleTimeoutMs),
      signal: input.options?.signal,
    });
    if (timeoutGuard.signal) {
      invokeOptions.signal = timeoutGuard.signal;
    } else if (input.options?.signal) {
      invokeOptions.signal = input.options.signal;
    }
    liveSession.phase("streaming", "模型正在返回结构化结果", LLM_LIVE_SYSTEM_MESSAGES.receivingStructured);
    const rawStream = await timeoutGuard.raceWithTimeout(liveSession.observe(() => parseScope.run(() => llm.stream(prepared.messages, invokeOptions))));
    timeoutGuard.touchActivity();
    captured = captureStreamOutput(
      rawStream as AsyncIterable<BaseMessageChunk>,
      (content) => liveSession.delta(content),
      (content) => liveSession.reasoning(content),
      responseEvidence,
      timeoutGuard,
    );
  } catch (error) {
    timeoutGuard?.dispose();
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
      error,
    });
    throw error;
  }

  const complete = captured.completedText.then((rawContent) => parseScope.run(async () => {
      liveSession.phase("validating", "正在检查生成结果", LLM_LIVE_SYSTEM_MESSAGES.checking);
      let repairStarted = false;
      const hasContent = Boolean(rawContent.trim());
      const failure = responseEvidence && classifyResponseEvidence(responseEvidence);
      const shouldParse = hasContent || (failure !== "empty_response" && terminalResponseReason(failure));
      if (!hasContent) await parseScope.save(null, "模型没有返回结构化正文。");
      const primaryUsage = await captured.completedUsage;
      // Only inline JSON repair belongs to this live session; empty-stream fallback and semantic retries create their own live sessions.
      const parsed = shouldParse
        ? await liveSession.observe(() => parseStructuredLlmRawContentDetailed({
          rawContent,
          tokenUsage: primaryUsage,
          responseEvidence,
          schema: outputSchema,
          provider: input.options?.provider,
          model: input.options?.model,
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
          onRepairOutputDelta: (content) => {
            if (!repairStarted) {
              repairStarted = true;
              liveSession.phase("repairing", "正在修复生成结果", LLM_LIVE_SYSTEM_MESSAGES.repairing);
            }
            liveSession.delta(content);
          },
          strategy,
          profile,
        }))
        : await promptRunnerStructuredInvoker<R>({
          label: `${input.asset.id}@${input.asset.version}#empty-stream-fallback`,
          provider: input.options?.provider,
          model: input.options?.model,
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
        });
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
      // Fallback and semantic retries have their own live sessions.
      const sessionUsage = shouldParse ? parsed.tokenUsage ?? primaryUsage : primaryUsage;
      const tokenUsage = shouldParse
        ? resolved.finalResult.tokenUsage ?? primaryUsage
        : sumTokenUsage(primaryUsage, resolved.finalResult.tokenUsage);
      const result = buildPromptRunResult({
        asset: input.asset as PromptAsset<unknown, unknown, unknown>,
        output: resolved.output,
        context: prepared.context,
        provider: input.options?.provider,
        model: input.options?.model,
        latencyMs: Date.now() - startedAt,
        invocation: resolved.invocation,
        renderedPromptChars,
        tokenUsage,
        postValidateFailureRecovered: resolved.postValidateFailureRecovered,
      });
      liveSession.usage(sessionUsage ? {
        ...sessionUsage,
        reasoningTokens: sessionUsage.reasoningTokens ?? null,
      } : null);
      liveSession.complete();
      return result;
    })).catch(async (error) => {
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
        error,
      });
      throw error;
    });
  complete.catch(() => undefined);

  return {
    stream: captured.stream,
    complete,
    context: prepared.context,
    invocation: prepared.invocation,
    resolvedModel: toPromptStreamModelSummary(resolvedLLM),
  };
}

export function setPromptRunnerLLMFactoryForTests(factory?: PromptRunnerLLMFactory): void {
  promptRunnerLLMFactory = factory ?? getLLM;
}

export function setPromptRunnerStructuredInvokerForTests(invoker?: PromptRunnerStructuredInvoker): void {
  promptRunnerStructuredInvoker = invoker ?? invokeStructuredLlmDetailed;
}
