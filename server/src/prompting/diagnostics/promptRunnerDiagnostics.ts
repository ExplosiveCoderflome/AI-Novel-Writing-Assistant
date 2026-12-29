import { createHash } from "node:crypto";
import type { BaseMessage } from "@langchain/core/messages";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type { LlmTokenUsageSnapshot } from "../../llm/usageTracking";
import { toText } from "../../services/novel/novelP0Utils";
import { recordChapterContextDeliveryReceipt } from "../../services/novel/runtime/chapterContextDeliveryReceipt";
import {
  recordPromptQualityEvent,
  type PromptQualityFailureKind,
} from "../core/promptQualityTelemetry";
export { recordPromptQualityEvent };
import type {
  PromptAsset,
  PromptExecutionMeta,
  PromptInvocationMeta,
  PromptRenderContext,
  PromptRunResult,
} from "../core/promptTypes";

let chapterContextReceiptFailureCount = 0;

/** Lazy peek so isolated harness loads of this diagnostics module need no llm/compatibility mock. */
function peekTransportIdentityForReceipt(): {
  invocationId: string;
  chainId: string;
  parentInvocationId: string | null;
  attemptNumber: number;
} | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const compatibility = require("../../llm/compatibility") as {
      peekLastTransportInvocationIdentity?: () => {
        invocationId: string;
        chainId: string;
        parentInvocationId: string | null;
        attemptNumber: number;
      } | null;
    };
    return compatibility.peekLastTransportInvocationIdentity?.() ?? null;
  } catch {
    return null;
  }
}

export function getChapterContextReceiptFailureCount(): number {
  return chapterContextReceiptFailureCount;
}

export function resetChapterContextReceiptFailureCountForTests(): void {
  chapterContextReceiptFailureCount = 0;
}

export function sanitizeDiagnosticMessage(text: string): string {
  return text
    .replace(/(Bearer\s+)[A-Za-z0-9._\-+/=]+/gi, "$1[REDACTED]")
    .replace(/\b(sk-[A-Za-z0-9_\-]{8,})\b/g, "[REDACTED_KEY]")
    .replace(/((?:api[_-]?key|authorization|x-api-key)\s*[:=]\s*)([^\s,;]+)/gi, "$1[REDACTED]");
}

export function stringifyPromptError(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message.trim();
  }
  if (typeof error === "string" && error.trim().length > 0) {
    return error.trim();
  }
  return String(error);
}

export function safeJsonStringify(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    return String(value);
  }
}

export function estimateRenderedPromptChars(messages: BaseMessage[]): number {
  return messages.reduce((sum, message) => sum + toText(message.content).length, 0);
}

/**
 * Computes a deterministic content hash over all rendered prompt messages (role + exact text)
 * so equal-length template edits always produce a distinct `inputFingerprint`.
 */
export function hashRenderedPromptMessages(messages: BaseMessage[]): string {
  const hash = createHash("sha256");
  for (const message of messages) {
    hash.update(String(message.getType?.() ?? "unknown"), "utf8");
    hash.update("\u001f", "utf8");
    hash.update(toText(message.content), "utf8");
    hash.update("\u001e", "utf8");
  }
  return hash.digest("hex").slice(0, 24);
}

export function estimateOutputChars(output: unknown): number {
  if (typeof output === "string") {
    return output.length;
  }
  return safeJsonStringify(output).length;
}

export function isPromptOutputEmpty(output: unknown): boolean {
  return typeof output === "string" && output.trim().length === 0;
}

export function markPromptQualityFailure(error: unknown, failureKind: PromptQualityFailureKind): unknown {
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

export function classifyPromptQualityFailure(error: unknown): PromptQualityFailureKind {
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

export function logPromptCompletion(input: {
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

export function logPromptEvent(input: {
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
      input.validationError ? `validationError=${JSON.stringify(sanitizeDiagnosticMessage(input.validationError).slice(0, 240))}` : "",
    ].filter(Boolean).join(" "),
  );
}

export function recordPromptCompletion(input: {
  asset: PromptAsset<unknown, unknown, unknown>;
  output: unknown;
  context: PromptRenderContext;
  invocation: PromptInvocationMeta;
  provider?: LLMProvider;
  model?: string;
  resolvedProvider?: LLMProvider;
  resolvedModel?: string;
  fallbackUsed?: boolean;
  latencyMs: number;
  renderedPromptChars?: number;
  renderedPromptHash?: string;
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
    const transport = peekTransportIdentityForReceipt();
    void recordChapterContextDeliveryReceipt({
      novelId: input.invocation.novelId,
      chapterId: input.invocation.chapterId,
      promptId: input.asset.id,
      promptVersion: input.asset.version,
      stage: input.invocation.stage ?? null,
      invocationId: transport?.invocationId ?? null,
      chainId: transport?.chainId ?? null,
      parentInvocationId: transport?.parentInvocationId ?? null,
      attemptNumber: transport?.attemptNumber ?? null,
      triggerReason: input.invocation.triggerReason ?? null,
      provider: input.resolvedProvider ?? input.provider ?? null,
      model: input.resolvedModel ?? input.model ?? null,
      fallbackUsed: Boolean(input.fallbackUsed),
      status: "completed",
      renderedPromptChars: input.renderedPromptChars ?? null,
      renderedPromptHash: input.renderedPromptHash ?? null,
      selectedBlocks: input.context.blocks,
      droppedBlockIds: input.context.droppedBlockIds,
      summarizedBlockIds: input.context.summarizedBlockIds,
      allBlockGroupsById: input.context.blockGroupsById
        ? new Map(Object.entries(input.context.blockGroupsById))
        : undefined,
    }).catch((error: unknown) => {
      chapterContextReceiptFailureCount += 1;
      const sanitizedError = sanitizeDiagnosticMessage(stringifyPromptError(error)).slice(0, 240);
      console.warn(
        `[prompt.runner.diagnostics] chapter_context_receipt_write_failed count=${chapterContextReceiptFailureCount} novelId=${input.invocation.novelId} chapterId=${input.invocation.chapterId} stage=${input.invocation.stage ?? "unknown"} error=${JSON.stringify(sanitizedError)}`,
      );
    });
  }
}

export function recordPromptFailure(input: {
  asset: PromptAsset<unknown, unknown, unknown>;
  context: PromptRenderContext;
  invocation: PromptInvocationMeta;
  provider?: LLMProvider;
  model?: string;
  latencyMs: number;
  renderedPromptChars?: number;
  renderedPromptHash?: string;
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
  if (input.asset.id === "novel.chapter.writer" && input.invocation.novelId && input.invocation.chapterId) {
    const transport = peekTransportIdentityForReceipt();
    void recordChapterContextDeliveryReceipt({
      novelId: input.invocation.novelId,
      chapterId: input.invocation.chapterId,
      promptId: input.asset.id,
      promptVersion: input.asset.version,
      stage: input.invocation.stage ?? null,
      invocationId: transport?.invocationId ?? null,
      chainId: transport?.chainId ?? null,
      parentInvocationId: transport?.parentInvocationId ?? null,
      attemptNumber: transport?.attemptNumber ?? null,
      triggerReason: input.invocation.triggerReason ?? null,
      provider: input.provider ?? null,
      model: input.model ?? null,
      status: "failed",
      renderedPromptChars: input.renderedPromptChars ?? null,
      renderedPromptHash: input.renderedPromptHash ?? null,
      errorSummary: sanitizeDiagnosticMessage(stringifyPromptError(input.error)).slice(0, 240),
      selectedBlocks: input.context.blocks,
      droppedBlockIds: input.context.droppedBlockIds,
      summarizedBlockIds: input.context.summarizedBlockIds,
      allBlockGroupsById: input.context.blockGroupsById
        ? new Map(Object.entries(input.context.blockGroupsById))
        : undefined,
    }).catch((receiptError: unknown) => {
      chapterContextReceiptFailureCount += 1;
      const sanitizedError = sanitizeDiagnosticMessage(stringifyPromptError(receiptError)).slice(0, 240);
      console.warn(
        `[prompt.runner.diagnostics] chapter_context_receipt_write_failed count=${chapterContextReceiptFailureCount} novelId=${input.invocation.novelId} chapterId=${input.invocation.chapterId} stage=${input.invocation.stage ?? "unknown"} error=${JSON.stringify(sanitizedError)}`,
      );
    });
  }
}

export function buildPromptRunResult<T>(input: {
  asset: PromptAsset<unknown, unknown, unknown>;
  output: T;
  context: PromptRenderContext;
  provider?: LLMProvider;
  model?: string;
  resolvedProvider?: LLMProvider;
  resolvedModel?: string;
  fallbackUsed?: boolean;
  routeDegraded?: boolean;
  routeDegradedReason?: string | null;
  primaryErrorSummary?: string | null;
  latencyMs: number;
  invocation: PromptInvocationMeta;
  renderedPromptChars?: number;
  renderedPromptHash?: string;
  tokenUsage?: LlmTokenUsageSnapshot | null;
  postValidateFailureRecovered?: boolean;
}): PromptRunResult<T> {
  const meta: PromptExecutionMeta = {
    provider: input.provider,
    model: input.model,
    ...(input.resolvedProvider ? { resolvedProvider: input.resolvedProvider } : {}),
    ...(input.resolvedModel ? { resolvedModel: input.resolvedModel } : {}),
    ...(typeof input.fallbackUsed === "boolean" ? { fallbackUsed: input.fallbackUsed } : {}),
    ...(typeof input.routeDegraded === "boolean" ? { routeDegraded: input.routeDegraded } : {}),
    ...(input.routeDegradedReason !== undefined ? { routeDegradedReason: input.routeDegradedReason } : {}),
    ...(input.primaryErrorSummary !== undefined ? { primaryErrorSummary: input.primaryErrorSummary } : {}),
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
    resolvedProvider: input.resolvedProvider,
    resolvedModel: input.resolvedModel,
    fallbackUsed: input.fallbackUsed,
    latencyMs: meta.latencyMs,
    renderedPromptChars: input.renderedPromptChars,
    renderedPromptHash: input.renderedPromptHash,
    tokenUsage: input.tokenUsage,
    postValidateFailureRecovered: input.postValidateFailureRecovered,
  });
  return {
    output: input.output,
    meta,
    context: input.context,
  };
}
