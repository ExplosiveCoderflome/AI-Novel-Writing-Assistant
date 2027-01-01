import { requestWritingModel } from "../../platform/llm/execution/WritingModelScope";
import type { BaseMessageChunk } from "@langchain/core/messages";
import type {
  ChapterRuntimePackage,
  GenerationContextPackage,
} from "@ai-novel/shared/types/chapterRuntime";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type { TaskType } from "../../llm/modelRouter";
import { createContextBlock } from "../../prompting/core/contextBudget";
import type { PromptStreamModelSummary } from "../../prompting/core/promptTypes";
import { runTextPrompt, streamTextPrompt } from "../../prompting/core/promptRunner";
import { getCurrentInvocationChain, runWithCapturedInvocationChain, runWithInvocationChain } from "../../llm/compatibility";
import { getCurrentRequestAbortSignal } from "../../llm/streaming";
import { resolvePromptContextBlocksForAsset } from "../../prompting/context/promptContextResolution";
import {
  buildChapterWriterContextBlocks,
  resolveTargetWordRange,
  sanitizeWriterContextBlocks,
} from "../../prompting/prompts/novel/chapterLayeredContext";
import { chapterWriterPrompt } from "../../prompting/prompts/novel/chapterWriter.prompts";
import { NovelContinuationService } from "./NovelContinuationService";
import { assertChapterContentNotEmpty } from "./runtime/chapterEmptyContentError";
import { prisma } from "../../db/prisma";
import { resolveModel } from "../../llm/modelRouter";
import {
  normalizeWritingLanguage,
  type PromptConstraintMode,
} from "@ai-novel/shared/types/novel";

function resolvePromptConstraintMode(value?: PromptConstraintMode | null): PromptConstraintMode {
  return value === "free" ? "free" : "strict";
}
import type { WritingPlatformSnapshot } from "@ai-novel/shared/types/writingPlatform";
import { formatActiveSteeringDirectivesForPrompt, readBookSteeringDirectives } from "./steering/bookSteeringDirectives";
import { toText } from "./novelP0Utils";
import { buildContinuationBudget, continuationAfterOverlap, draftTail } from "./runtime/writing";

async function loadWritingPlatformBlock(novelId: string, promptConstraintMode: PromptConstraintMode = "strict") {
  const [novel, directives] = await Promise.all([
    prisma.novel.findUnique({
      where: { id: novelId },
      select: { writingPlatformSnapshotJson: true, writingLanguage: true },
    }),
    readBookSteeringDirectives(novelId),
  ]);
  const steeringBlock = formatActiveSteeringDirectivesForPrompt(
    directives,
    novel ? normalizeWritingLanguage(novel.writingLanguage) : undefined,
  );
  if (promptConstraintMode === "free") {
    if (!steeringBlock) {
      return null;
    }
    return createContextBlock({ id: "writing_platform", group: "writing_platform", priority: 105, required: true, content: steeringBlock });
  }
  let content = "沿用通用中文商业网文写法，保持情节推进、人物主动、因果清晰和章节回报。";
  if (novel?.writingPlatformSnapshotJson) {
    try {
      const snapshot = JSON.parse(novel.writingPlatformSnapshotJson) as WritingPlatformSnapshot;
      content = `${snapshot.label}（配置版本 ${snapshot.profileVersion}）：${snapshot.guidance.drafting}`;
    } catch { /* 旧数据继续使用通用合同。 */ }
  }
  if (steeringBlock) {
    content = `${content}\n\n${steeringBlock}`;
  }
  return createContextBlock({ id: "writing_platform", group: "writing_platform", priority: 105, required: true, content });
}

export interface ChapterGraphLLMOptions {
  provider?: LLMProvider;
  model?: string;
  temperature?: number;
  taskType?: TaskType;
  signal?: AbortSignal;
}

function assertGraphNotAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) {
    return;
  }
  const error = new Error("章节生成已取消。");
  error.name = "AbortError";
  throw error;
}

export interface ChapterGraphGenerateOptions extends ChapterGraphLLMOptions {
  previousChaptersSummary?: string[];
  deferArtifactBackgroundSync?: boolean;
  /** Optional SHA-256 of baseline chapter content to fence concurrent edits during draft generation. */
  expectedContentHash?: string | null;
  /** Optional ISO timestamp of baseline human edit to fence concurrent author saves. */
  expectedHumanEditedAtIso?: string | null;
  /** Optional execution ownership fence checked before saving generated draft content. */
  assertExecutionOwnership?: () => Promise<void>;
  /** Optional per-chapter serialized write wrapper to prevent out-of-order in-flight writes. */
  runSerializedWrite?: <T>(operation: () => Promise<T>) => Promise<T>;
}

interface ChapterRef {
  id: string;
  title: string;
  order: number;
  content?: string | null;
  expectation?: string | null;
  targetWordCount?: number | null;
}

type ContinuationPack = Awaited<ReturnType<NovelContinuationService["buildChapterContextPack"]>>;

interface ChapterGraphDeps {
  enforceOpeningDiversity: (
    novelId: string,
    chapterOrder: number,
    chapterTitle: string,
    content: string,
    options: ChapterGraphLLMOptions,
  ) => Promise<{ content: string; rewritten: boolean; maxSimilarity: number }>;
  saveDraftAndArtifacts: (
    novelId: string,
    chapterId: string,
    content: string,
    generationState: "drafted" | "repaired",
    options?: {
      scheduleBackgroundSync?: boolean;
      syncArtifacts?: boolean;
      expectedContentHash?: string | null;
      expectedHumanEditedAtIso?: string | null;
      assertExecutionOwnership?: () => Promise<void>;
      runSerializedWrite?: <T>(operation: () => Promise<T>) => Promise<T>;
    },
  ) => Promise<void>;
  logInfo: (message: string, meta?: Record<string, unknown>) => void;
  logWarn: (message: string, meta?: Record<string, unknown>) => void;
}

export interface ChapterStreamInput {
  novelId: string;
  novelTitle: string;
  chapter: ChapterRef;
  contextPackage?: GenerationContextPackage;
  options: ChapterGraphGenerateOptions;
  onDraftProgress?: (content: string, state: "writing" | "checking") => void;
}

const continuationService = new NovelContinuationService();

function countChapterCharacters(content: string): number {
  return content.replace(/\s+/g, "").trim().length;
}

function readTruncationFinishReason(chunk: BaseMessageChunk): string | null {
  const metadata = chunk.response_metadata as Record<string, unknown> | undefined;
  const additional = chunk.additional_kwargs as Record<string, unknown> | undefined;
  const finishReason = metadata?.finish_reason ?? metadata?.stop_reason ?? additional?.finish_reason;
  return finishReason === "length" || finishReason === "max_tokens" ? finishReason : null;
}

function formatBudgetSourceLabel(
  source: NonNullable<PromptStreamModelSummary["budgetTrace"]>["source"] | undefined,
  stage: "writer_draft" | "writer_extend",
): string {
  switch (source) {
    case "route":
      return "模型路由上限";
    case "endpoint":
      return "模型兼容性输出上限";
    case "frozen":
      return "当前任务已锁定预算";
    case "task":
      return stage === "writer_extend" ? "单次续写预算" : "本次请求上限";
    case "automatic":
      return "系统默认上限";
    case "provider":
      return "服务商默认上限";
    case "structured":
      return "结构化输出上限";
    default:
      return "输出上限";
  }
}

function buildTruncationRecoveryHint(
  source: NonNullable<PromptStreamModelSummary["budgetTrace"]>["source"] | undefined,
): string {
  switch (source) {
    case "provider":
      return "本次使用服务商默认上限。可在「设置 → 模型路由管理」关闭此选项并调高章节正文写作的输出上限，或更换模型后重试。";
    case "route":
      return "请在「设置 → 模型路由管理」调高章节正文写作（writer）的单次最大输出 Tokens（或留空使用默认值）后重试。";
    case "endpoint":
      return "请在「设置 → 模型与厂商 → 模型兼容性」调高该模型的输出上限（Token）后重试。";
    case "frozen":
      return "请在「设置 → 模型路由管理」调高章节正文写作（writer）的输出上限后重新发起写作。";
    case "task":
      return "请检查「设置 → 模型路由管理」中的写作输出上限；若使用推理型模型，建议关闭深度思考或换用非推理写作模型后重试。";
    default:
      return "可能是上游模型/中转站自身输出上限偏低，或推理型模型思考消耗了额度；请检查模型兼容性上限、关闭深度思考，或在「设置 → 模型路由管理」调高写作输出上限后重试。";
  }
}

function outputTruncatedError(options?: {
  resolvedModel?: PromptStreamModelSummary;
  stage?: "writer_draft" | "writer_extend";
}): Error {
  const stage = options?.stage ?? "writer_draft";
  const resolved = options?.resolvedModel;
  const effectiveMaxTokens = resolved?.budgetTrace?.finalMaxTokens ?? resolved?.maxTokens;
  const source = resolved?.budgetTrace?.source;
  const modelLabel = resolved?.model
    ? (resolved.provider ? `${resolved.provider}/${resolved.model}` : resolved.model)
    : undefined;
  const details: string[] = [];
  if (modelLabel) details.push(`当前模型：${modelLabel}`);
  if (typeof effectiveMaxTokens === "number" && effectiveMaxTokens > 0) {
    details.push(`本次上限：${effectiveMaxTokens} Token（来源：${formatBudgetSourceLabel(source, stage)}）`);
  }
  const detailText = details.length > 0 ? `（${details.join("，")}）` : "";
  const hint = buildTruncationRecoveryHint(source);
  return new Error(`章节正文达到模型输出上限后被截断，未保存不完整草稿${detailText}。${hint}`);
}

function buildLengthInstruction(targetWordCount?: number | null): {
  targetWordCount: number | null;
  minWordCount: number | null;
  maxWordCount: number | null;
  instruction: string;
} {
  const range = resolveTargetWordRange(targetWordCount);
  if (range.targetWordCount == null) {
    return {
      ...range,
      instruction: "Write a complete readable chapter with enough concrete events and scene substance; do not end abruptly or obviously too short.",
    };
  }
  return {
    ...range,
    instruction: `Write about ${range.targetWordCount} non-whitespace characters. Acceptable range: ${range.minWordCount}-${range.maxWordCount}. Do not end clearly below the minimum.`,
  };
}

export class ChapterWritingGraph {
  constructor(private readonly deps: ChapterGraphDeps) {}

  private async continuityNode(
    novelId: string,
    chapter: ChapterRef,
    content: string,
    options: ChapterGraphLLMOptions,
    continuationPack: ContinuationPack,
  ): Promise<string> {
    const openingGuard = await this.deps.enforceOpeningDiversity(
      novelId,
      chapter.order,
      chapter.title,
      content,
      options,
    );
    if (openingGuard.rewritten) {
      this.deps.logInfo("Opening diversity rewrite applied", {
        chapterOrder: chapter.order,
        maxSimilarity: Number(openingGuard.maxSimilarity.toFixed(4)),
      });
    }
    assertGraphNotAborted(options.signal);

    const continuationGuard = await continuationService.rewriteIfTooSimilar({
      novelId,
      chapterTitle: chapter.title,
      content: openingGuard.content,
      continuationPack,
      provider: options.provider,
      model: options.model,
      temperature: options.temperature,
      ...(options.signal ? { signal: options.signal } : {}),
    });
    if (continuationGuard.rewritten) {
      this.deps.logInfo("Continuation anti-copy rewrite applied", {
        chapterOrder: chapter.order,
        maxSimilarity: Number(continuationGuard.maxSimilarity.toFixed(4)),
      });
    }
    return continuationGuard.content;
  }

  private async enforceTargetLength(input: {
    novelId: string;
    novelTitle: string;
    chapter: ChapterRef;
    content: string;
    contextPackage: GenerationContextPackage;
    options: ChapterGraphLLMOptions;
    onDraftProgress?: ChapterStreamInput["onDraftProgress"];
  }): Promise<string> {
    const writeContext = input.contextPackage.chapterWriteContext;
    const lengthGoal = buildLengthInstruction(
      writeContext?.chapterMission.targetWordCount
      ?? input.contextPackage.chapter.targetWordCount
      ?? input.chapter.targetWordCount
      ?? null,
    );
    if (!writeContext || lengthGoal.targetWordCount == null || lengthGoal.minWordCount == null) {
      return input.content;
    }

    const promptConstraintMode = resolvePromptConstraintMode(
      writeContext.promptConstraintMode ?? input.contextPackage.promptConstraintMode,
    );
    const currentLength = countChapterCharacters(input.content);
    // In free mode, avoid force-extending naturally completed chapters with filler,
    // while preventing severe under-length chapters (< 75% of target) and extending into ~90% of target.
    const effectiveLengthGoal = promptConstraintMode === "free"
      ? (() => {
          const freeMinWordCount = Math.min(
            lengthGoal.minWordCount,
            Math.max(400, Math.floor(lengthGoal.targetWordCount * 0.75)),
          );
          const freeTargetWordCount = Math.max(
            freeMinWordCount,
            Math.floor(lengthGoal.targetWordCount * 0.9),
          );
          const freeMaxWordCount = Math.max(freeTargetWordCount, lengthGoal.targetWordCount);
          return {
            targetWordCount: freeTargetWordCount,
            minWordCount: freeMinWordCount,
            maxWordCount: freeMaxWordCount,
          };
        })()
      : lengthGoal;
    const continuationBudget = buildContinuationBudget(currentLength, effectiveLengthGoal);
    if (!continuationBudget) {
      return input.content;
    }
    const target = requestWritingModel(input.options) ?? input.options;
    const writerRoute = await resolveModel(chapterWriterPrompt.taskType, {
      ...(target.provider != null ? { provider: target.provider } : {}),
      ...(target.model != null ? { model: target.model } : {}),
    });
    const hasExplicitTarget = target.provider != null || target.model != null;
    const effectiveRouteCap = writerRoute.routeMaxTokens
      ?? (hasExplicitTarget ? undefined : writerRoute.maxTokens);
    const boundedContinuationBudget = {
      ...continuationBudget,
      maxOutputTokens: Math.min(
        continuationBudget.maxOutputTokens,
        effectiveRouteCap ?? continuationBudget.maxOutputTokens,
      ),
    };

    const platformBlock = await loadWritingPlatformBlock(input.novelId, promptConstraintMode);
    const builtBlocks = [
      ...(platformBlock ? [platformBlock] : []),
      ...buildChapterWriterContextBlocks(writeContext),
    ];
    const sanitized = sanitizeWriterContextBlocks([
      createContextBlock({
        id: "current_draft_excerpt",
        group: "current_draft_excerpt",
        priority: 99,
        required: true,
        summaryStrategy: "tail",
        content: draftTail(input.content),
      }),
      ...builtBlocks,
    ]);
    if (sanitized.removedBlockIds.length > 0) {
      this.deps.logWarn("Writer continuation blocks removed by guard", {
        chapterOrder: input.chapter.order,
        removedBlockIds: sanitized.removedBlockIds,
      });
    }
    const resolvedContext = await resolvePromptContextBlocksForAsset({
      asset: chapterWriterPrompt,
      executionContext: {
        entrypoint: "chapter_pipeline",
        novelId: input.novelId,
        chapterId: input.chapter.id,
        metadata: {
          chapterWriteContext: writeContext,
          chapterBlockMode: "full",
          ragContext: input.contextPackage.ragContext,
          extraContextBlocks: sanitized.allowedBlocks.filter((block) => block.group === "current_draft_excerpt"),
        },
      },
      fallbackBlocks: sanitized.allowedBlocks,
    });

    const promptRequest = {
      asset: chapterWriterPrompt,
      promptInput: {
        novelTitle: input.novelTitle,
        chapterOrder: input.chapter.order,
        chapterTitle: input.chapter.title,
        mode: "continue" as const,
        promptConstraintMode,
        targetWordCount: lengthGoal.targetWordCount,
        minWordCount: lengthGoal.minWordCount,
        maxWordCount: lengthGoal.maxWordCount,
        continuationBudget: boundedContinuationBudget,
      },
      contextBlocks: resolvedContext.blocks,
      options: {
        provider: input.options.provider,
        model: input.options.model,
        temperature: input.options.temperature ?? 0.8,
        reasoningEnabled: false,
        maxTokens: boundedContinuationBudget.maxOutputTokens,
        novelId: input.novelId,
        chapterId: input.chapter.id,
        stage: "writer_extend",
        triggerReason: "length_recovery",
        ...(input.options.signal ? { signal: input.options.signal } : {}),
      },
    };
    assertGraphNotAborted(input.options.signal);
    let output: string;
    if (input.onDraftProgress) {
      const streamed = await streamTextPrompt(promptRequest);
      let completionError: unknown;
      const completion = streamed.complete.catch((error) => {
        completionError = error;
        return null;
      });
      let continuation = "";
      for await (const chunk of streamed.stream) {
        const finishReason = readTruncationFinishReason(chunk as BaseMessageChunk);
        if (finishReason) {
          this.deps.logWarn("Chapter continuation output truncated", {
            chapterOrder: input.chapter.order,
            stage: "writer_extend",
            finishReason,
            provider: streamed.resolvedModel?.provider,
            model: streamed.resolvedModel?.model,
            maxTokens: streamed.resolvedModel?.budgetTrace?.finalMaxTokens ?? streamed.resolvedModel?.maxTokens,
            budgetSource: streamed.resolvedModel?.budgetTrace?.source,
          });
          throw outputTruncatedError({ resolvedModel: streamed.resolvedModel, stage: "writer_extend" });
        }
        continuation += toText(chunk.content);
        input.onDraftProgress(`${input.content.trim()}\n\n${continuation}`, "writing");
      }
      const completed = await completion;
      if (completionError) throw completionError;
      if (!completed) throw new Error("章节续写流未能完成。");
      output = completed.output;
    } else {
      output = (await runTextPrompt(promptRequest)).output;
    }
    const appended = continuationAfterOverlap(input.content, output);
    if (!appended) {
      input.onDraftProgress?.(input.content, "checking");
      return input.content;
    }
    const additionalCharacters = countChapterCharacters(appended);
    if (additionalCharacters > continuationBudget.maxAdditionalCharacters) {
      this.deps.logWarn("Chapter continuation rejected: additional length exceeded allowance", {
        chapterOrder: input.chapter.order, beforeLength: currentLength,
        additionalCharacters, ...continuationBudget,
      });
      input.onDraftProgress?.(input.content, "checking");
      return input.content;
    }

    const merged = `${input.content.trim()}\n\n${appended}`.trim();
    input.onDraftProgress?.(merged, "checking");
    this.deps.logInfo("Chapter draft auto-extended for target length", {
      chapterOrder: input.chapter.order,
      beforeLength: currentLength,
      afterLength: countChapterCharacters(merged),
      targetWordCount: lengthGoal.targetWordCount,
      minWordCount: lengthGoal.minWordCount,
    });
    return merged;
  }

  async createChapterStream(input: ChapterStreamInput): Promise<{
    stream: AsyncIterable<BaseMessageChunk>;
    onDone: (
      fullContent: string,
      doneOptions?: {
        signal?: AbortSignal;
        assertExecutionOwnership?: () => Promise<void>;
        runSerializedWrite?: <T>(operation: () => Promise<T>) => Promise<T>;
      },
    ) => Promise<{
      finalContent: string;
      lengthControl?: ChapterRuntimePackage["lengthControl"];
      artifactsAlreadySynced?: boolean;
      backgroundSyncDeferred?: boolean;
    } | void>;
  }> {
    return runWithInvocationChain(() => this.openChapterWriterStream(input));
  }

  private async openChapterWriterStream(input: ChapterStreamInput): Promise<{
    stream: AsyncIterable<BaseMessageChunk>;
    onDone: (
      fullContent: string,
      doneOptions?: {
        signal?: AbortSignal;
        assertExecutionOwnership?: () => Promise<void>;
        runSerializedWrite?: <T>(operation: () => Promise<T>) => Promise<T>;
      },
    ) => Promise<{
      finalContent: string;
      lengthControl?: ChapterRuntimePackage["lengthControl"];
      artifactsAlreadySynced?: boolean;
      backgroundSyncDeferred?: boolean;
    } | void>;
  }> {
    const activeSignal = input.options.signal ?? getCurrentRequestAbortSignal?.();
    assertGraphNotAborted(activeSignal);
    await input.options.assertExecutionOwnership?.();
    const continuationPack = (input.contextPackage?.continuation as ContinuationPack | undefined)
      ?? await continuationService.buildChapterContextPack(input.novelId);
    const chapterWriteContext = input.contextPackage?.chapterWriteContext;
    if (!input.contextPackage || !chapterWriteContext) {
      throw new Error("Chapter runtime context is required before chapter generation.");
    }
    const contextPackage = input.contextPackage;
    const promptConstraintMode = resolvePromptConstraintMode(
      chapterWriteContext.promptConstraintMode ?? contextPackage.promptConstraintMode,
    );
    const targetRange = resolveTargetWordRange(chapterWriteContext.chapterMission.targetWordCount);
    const platformBlock = await loadWritingPlatformBlock(input.novelId, promptConstraintMode);
    const builtBlocks = [
      ...(platformBlock ? [platformBlock] : []),
      ...buildChapterWriterContextBlocks(chapterWriteContext),
    ];
    const sanitized = sanitizeWriterContextBlocks(builtBlocks);
    if (sanitized.removedBlockIds.length > 0) {
      this.deps.logWarn("Writer context blocks removed by guard", {
        chapterOrder: input.chapter.order,
        removedBlockIds: sanitized.removedBlockIds,
      });
    }
    const resolvedContext = await resolvePromptContextBlocksForAsset({
      asset: chapterWriterPrompt,
      executionContext: {
        entrypoint: "chapter_pipeline",
        novelId: input.novelId,
        chapterId: input.chapter.id,
        metadata: {
          chapterWriteContext,
          chapterBlockMode: "full",
          ragContext: contextPackage.ragContext,
        },
      },
      fallbackBlocks: sanitized.allowedBlocks,
    });

    const streamed = await streamTextPrompt({
      asset: chapterWriterPrompt,
      promptInput: {
        novelTitle: input.novelTitle,
        chapterOrder: input.chapter.order,
        chapterTitle: input.chapter.title,
        mode: "draft",
        promptConstraintMode,
        targetWordCount: chapterWriteContext.chapterMission.targetWordCount ?? null,
        minWordCount: targetRange.minWordCount,
        maxWordCount: targetRange.maxWordCount,
      },
      contextBlocks: resolvedContext.blocks,
      options: {
        provider: input.options.provider,
        model: input.options.model,
        temperature: input.options.temperature ?? 0.8,
        reasoningEnabled: false,
        novelId: input.novelId,
        chapterId: input.chapter.id,
        stage: "writer_draft",
        triggerReason: "chapter_initial_draft",
        ...(activeSignal ? { signal: activeSignal } : {}),
      },
    });
    let completionError: unknown;
    const completion = streamed.complete.catch((error) => {
      completionError = error;
      return null;
    });

    const logWarn = this.deps.logWarn;
    const chapterOrder = input.chapter.order;
    const guardedStream: AsyncIterable<BaseMessageChunk> = {
      [Symbol.asyncIterator]() {
        const inner = streamed.stream[Symbol.asyncIterator]();
        return {
          async next() {
            const step = await inner.next();
            if (step.done) {
              return step;
            }
            const chunk = step.value as BaseMessageChunk;
            const finishReason = readTruncationFinishReason(chunk);
            if (finishReason) {
              logWarn("Chapter initial draft output truncated", {
                chapterOrder,
                stage: "writer_draft",
                finishReason,
                provider: streamed.resolvedModel?.provider,
                model: streamed.resolvedModel?.model,
                maxTokens: streamed.resolvedModel?.budgetTrace?.finalMaxTokens ?? streamed.resolvedModel?.maxTokens,
                budgetSource: streamed.resolvedModel?.budgetTrace?.source,
              });
              await inner.return?.().catch(() => undefined);
              throw outputTruncatedError({ resolvedModel: streamed.resolvedModel, stage: "writer_draft" });
            }
            return { done: false as const, value: chunk };
          },
          async return(value?: unknown) {
            await inner.return?.(value).catch(() => undefined);
            return { done: true as const, value };
          },
          async throw(error?: unknown) {
            if (typeof inner.throw === "function") {
              return inner.throw(error);
            }
            await inner.return?.().catch(() => undefined);
            throw error;
          },
        };
      },
    };

    const invocationChain = getCurrentInvocationChain();
    return {
      stream: guardedStream as AsyncIterable<BaseMessageChunk>,
      onDone: async (
        fullContent: string,
        doneOptions?: {
          signal?: AbortSignal;
          assertExecutionOwnership?: () => Promise<void>;
          runSerializedWrite?: <T>(operation: () => Promise<T>) => Promise<T>;
        },
      ) => runWithCapturedInvocationChain(invocationChain, async () => {
        const doneSignal = doneOptions?.signal ?? activeSignal ?? getCurrentRequestAbortSignal?.();
        const doneAssertOwnership = doneOptions?.assertExecutionOwnership ?? input.options.assertExecutionOwnership;
        const doneRunSerializedWrite = doneOptions?.runSerializedWrite ?? input.options.runSerializedWrite;
        const assertCanProceed = async () => {
          assertGraphNotAborted(doneSignal);
          await doneAssertOwnership?.();
        };
        const doneGraphOptions = doneSignal
          ? { ...input.options, signal: doneSignal }
          : input.options;
        await assertCanProceed();
        const completed = await completion;
        if (completionError) throw completionError;
        if (!completed) throw new Error("章节初稿流未能完成。");
        await assertCanProceed();
        const rawContent = completed.output ?? fullContent;
        assertChapterContentNotEmpty(rawContent, {
          novelId: input.novelId,
          chapterId: input.chapter.id,
          chapterOrder: input.chapter.order,
          source: "chapter_writer_stream",
        });
        const normalized = await this.continuityNode(
          input.novelId,
          input.chapter,
          rawContent,
          doneGraphOptions,
          continuationPack,
        );
        await assertCanProceed();
        const lengthAdjusted = await this.enforceTargetLength({
          novelId: input.novelId,
          novelTitle: input.novelTitle,
          chapter: input.chapter,
          content: normalized,
          contextPackage,
          options: doneGraphOptions,
          onDraftProgress: input.onDraftProgress,
        });
        await assertCanProceed();
        const safeContent = assertChapterContentNotEmpty(lengthAdjusted, {
          novelId: input.novelId,
          chapterId: input.chapter.id,
          chapterOrder: input.chapter.order,
          source: "chapter_writer",
        });
        await assertCanProceed();
        await this.deps.saveDraftAndArtifacts(
          input.novelId,
          input.chapter.id,
          safeContent,
          "drafted",
          {
            scheduleBackgroundSync: !input.options.deferArtifactBackgroundSync,
            syncArtifacts: false,
            ...(input.options.expectedContentHash !== undefined
              ? { expectedContentHash: input.options.expectedContentHash }
              : {}),
            ...(input.options.expectedHumanEditedAtIso !== undefined
              ? { expectedHumanEditedAtIso: input.options.expectedHumanEditedAtIso }
              : {}),
            ...(doneAssertOwnership ? { assertExecutionOwnership: doneAssertOwnership } : {}),
            ...(doneRunSerializedWrite ? { runSerializedWrite: doneRunSerializedWrite } : {}),
          },
        );
        return {
          finalContent: safeContent,
          artifactsAlreadySynced: true,
          backgroundSyncDeferred: Boolean(input.options.deferArtifactBackgroundSync),
        };
      }),
    };
  }
}
