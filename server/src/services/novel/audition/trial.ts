import type { AuditionReceipt, AuditionTarget } from "@ai-novel/shared/types/novel/modelAudition";
import type { WritingLanguage } from "@ai-novel/shared/types/novel";
import { withLlmExecutionPolicy, withRequiredLlmOutputLimit } from "../../../platform/llm/execution";
import { withModelRequestBudget } from "../../../platform/llm/retries";
import { runWithInvocationUsageObserver } from "../../../platform/llm/usage";
import { runStructuredPrompt, runTextPrompt } from "../../../prompting/core/promptRunner";
import type { PromptExecutionOptions, PromptRunResult } from "../../../prompting/core/promptTypes";
import { auditionScenePrompt } from "../../../prompting/prompts/novel/branching/modelAudition.prompts";
import { independentReaderChapterPrompt } from "../../../prompting/prompts/novel/reader/independentReader.prompts";
import { verifyExactQuoteInProse } from "../reader";

export interface SealedTask {
  novelId: string;
  language: WritingLanguage;
  excerpt: string;
  question: string;
  guidance?: string;
  avoid?: string;
  chapterOrder: number;
}

export function sameModel(a: AuditionTarget, b: AuditionTarget) {
  return a.provider === b.provider && a.model === b.model;
}

type TrialInput = {
  task: SealedTask;
  target: AuditionTarget;
  limit: number;
  signal: AbortSignal;
};

class TrialStop extends Error {
  constructor(readonly status: AuditionReceipt["status"]) { super(status); }
}

export async function boundedCall<T>(
  input: Omit<TrialInput, "task"> & {
    task: Pick<SealedTask, "novelId" | "language">;
    stage?: "model_audition_plan" | "model_audition_clues" | "author_memory_history";
  },
  invoke: (options: PromptExecutionOptions) => Promise<PromptRunResult<T>>,
): Promise<{ receipt: AuditionReceipt; output?: T }> {
  const { task, target, limit, signal } = input;
  const start = Date.now();
  const receipt: AuditionReceipt = {
    target, actual: null, attempts: 0, elapsedMs: 0, tokens: null, status: "failed",
  };
  const budget = {
    beforeRequest: async () => {
      signal.throwIfAborted();
      if (receipt.attempts) throw new TrialStop("budget");
      receipt.attempts++;
    },
    remaining: () => 1 - receipt.attempts,
  };
  const options: PromptExecutionOptions = {
    ...target, novelId: task.novelId, writingLanguage: task.language, stage: input.stage ?? "model_audition",
    temperature: 0.65, reasoningEnabled: false, maxTokens: limit, signal, timeoutMs: 90_000,
    structuredTransportRetryCount: 0, disableAutomaticOutputBudgetRetry: true,
  };
  try {
    // A limit is mandatory even when the user's normal route delegates it to the provider.
    const result = await withRequiredLlmOutputLimit(() => withModelRequestBudget(budget, () =>
      withLlmExecutionPolicy({
        privateTranscript: true,
        fallback: {
          ...target, enabled: false, retryCount: 0, temperature: 0.65, maxTokens: limit,
          requestProtocol: "auto", structuredResponseFormat: "auto", reasoningEffort: null,
        },
        assertConfiguration(config) {
          if (!sameModel(config, target) || config.fallbackUsed) throw new TrialStop("mismatch");
          if (config.maxTokens !== limit) throw new TrialStop("budget");
        },
        assertRequest(config) {
          signal.throwIfAborted();
          if (receipt.actual) throw new TrialStop("budget");
          receipt.actual = { provider: config.provider, model: config.model };
        },
      }, () => runWithInvocationUsageObserver((record) => {
        if (record.provider && record.model) receipt.actual = { provider: record.provider, model: record.model };
        const usage = record.usage;
        if (usage) receipt.tokens = { input: usage.promptTokens, output: usage.completionTokens, total: usage.totalTokens };
        if (record.finishReason === "length" || record.finishReason === "max_tokens") receipt.status = "budget";
      }, () => invoke(options))),
    ));
    const { meta } = result;
    if (meta.resolvedProvider && meta.resolvedModel) {
      const resolved = { provider: meta.resolvedProvider, model: meta.resolvedModel };
      if (receipt.actual && !sameModel(receipt.actual, resolved)) throw new TrialStop("mismatch");
      receipt.actual = resolved;
    }
    const usage = meta.tokenUsage;
    if (usage) receipt.tokens = { input: usage.promptTokens, output: usage.completionTokens, total: usage.totalTokens };
    signal.throwIfAborted();
    if (!receipt.actual || !sameModel(receipt.actual, target) || meta.fallbackUsed) throw new TrialStop("mismatch");
    if (receipt.status === "budget" || (receipt.tokens?.output ?? 0) > limit) throw new TrialStop("budget");
    receipt.status = "complete";
    return { output: result.output, receipt };
  } catch (error) {
    // Details from upstream can include either candidate or credentials. Only persist safe failure categories.
    if (signal.aborted) receipt.status = "cancelled";
    else if (error instanceof TrialStop) receipt.status = error.status;
    else if (receipt.status !== "budget") receipt.status = "failed";
    return { receipt };
  } finally {
    receipt.elapsedMs = Date.now() - start;
  }
}

export function writeScene(input: TrialInput) {
  const { excerpt, question, guidance, avoid } = input.task;
  return boundedCall(input, (options) => runTextPrompt({
    asset: auditionScenePrompt, promptInput: { excerpt, question, guidance, avoid }, options,
  }));
}

export async function readScene(input: TrialInput, candidate: string) {
  const { excerpt, chapterOrder } = input.task;
  // Reuse the independent reader asset only. Never load or publish a mainline reading memory.
  const { output, receipt } = await boundedCall(input, (options) => runStructuredPrompt({
    asset: independentReaderChapterPrompt,
    promptInput: {
      bookTitle: "—", chapterTitle: "—", persona: "target_reader", chapterOrder: chapterOrder + 1,
      prose: [excerpt, candidate].join("\n\n"), priorMemorySummary: null,
    },
    options: { ...options, temperature: 0.2 },
  }));
  const item = output?.observations.find((o) => o.exactQuote && verifyExactQuoteInProse({
    chapterId: "draft", chapterOrder: chapterOrder + 1, prose: candidate, exactQuote: o.exactQuote,
  }).verified);
  if (output && !item) receipt.status = "unverified";
  return { receipt, quote: item?.exactQuote?.trim() ?? "", observation: item?.statement ?? "" };
}
