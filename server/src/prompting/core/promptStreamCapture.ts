import type { BaseMessageChunk } from "@langchain/core/messages";
import type { StructuredResponseEvidence } from "@ai-novel/shared/types/structuredDiagnostics";
import { observeStructuredChunk } from "../../platform/llm/diagnostics/structuredEvidence";
import type { StreamTimeoutController } from "../../llm/invokeTimeout";
import {
  extractLlmTokenUsage,
  mergeStreamTokenUsage,
  type LlmTokenUsageSnapshot,
} from "../../llm/usageTracking";
import { toText } from "../../services/novel/novelP0Utils";
import { closeStreamIteratorBounded } from "../../llm/routeFallbackExecutor";
import { ReasoningStreamCollector } from "../../llm/reasoning";

function createStreamAbortedError(): Error {
  const error = new Error("模型流式输出在完成前已中断。");
  error.name = "AbortError";
  return error;
}

export function captureStreamOutput(
  rawStream: AsyncIterable<BaseMessageChunk>,
  onChunk?: (content: string) => void,
  onReasoning?: (content: string) => void,
  evidence?: StructuredResponseEvidence | (() => StructuredResponseEvidence | undefined),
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
              const activeEvidence = typeof evidence === "function" ? evidence() : evidence;
              if (activeEvidence) {
                activeEvidence.reasoningChars += tail.length;
                activeEvidence.contentChars = text.trim().length;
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
            const activeEvidence = typeof evidence === "function" ? evidence() : evidence;
            if (activeEvidence) {
              observeStructuredChunk(activeEvidence, chunk);
              activeEvidence.reasoningChars += reasoning.length;
              usage = activeEvidence.tokenUsage;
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
