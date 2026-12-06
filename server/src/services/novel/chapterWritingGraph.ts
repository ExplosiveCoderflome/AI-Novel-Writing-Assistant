import type { BaseMessageChunk } from "@langchain/core/messages";
import type {
  ChapterRuntimePackage,
  GenerationContextPackage,
} from "@ai-novel/shared/types/chapterRuntime";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type { TaskType } from "../../llm/modelRouter";
import { createContextBlock } from "../../prompting/core/contextBudget";
import { runTextPrompt, streamTextPrompt } from "../../prompting/core/promptRunner";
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
import { normalizeWritingLanguage } from "@ai-novel/shared/types/novel";
import type { WritingPlatformSnapshot } from "@ai-novel/shared/types/writingPlatform";
import { formatActiveSteeringDirectivesForPrompt, readBookSteeringDirectives } from "../../app/director/bookEditAgent/steeringDirectives";
import { toText } from "./novelP0Utils";
import { buildContinuationBudget, type ContinuationBudget } from "./runtime/writing";

async function loadWritingPlatformBlock(novelId: string) {
  const [novel, directives] = await Promise.all([
    prisma.novel.findUnique({
      where: { id: novelId },
      select: { writingPlatformSnapshotJson: true, writingLanguage: true },
    }),
    readBookSteeringDirectives(novelId),
  ]);
  let content = "沿用通用中文商业网文写法，保持情节推进、人物主动、因果清晰和章节回报。";
  if (novel?.writingPlatformSnapshotJson) {
    try {
      const snapshot = JSON.parse(novel.writingPlatformSnapshotJson) as WritingPlatformSnapshot;
      content = `${snapshot.label}（配置版本 ${snapshot.profileVersion}）：${snapshot.guidance.drafting}`;
    } catch { /* 旧数据继续使用通用合同。 */ }
  }
  const steeringBlock = formatActiveSteeringDirectivesForPrompt(
    directives,
    novel ? normalizeWritingLanguage(novel.writingLanguage) : undefined,
  );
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
}

export interface ChapterGraphGenerateOptions extends ChapterGraphLLMOptions {
  previousChaptersSummary?: string[];
  deferArtifactBackgroundSync?: boolean;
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
    options?: { scheduleBackgroundSync?: boolean; syncArtifacts?: boolean },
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

function isOutputTruncated(chunk: BaseMessageChunk): boolean {
  const metadata = chunk.response_metadata as Record<string, unknown> | undefined;
  const additional = chunk.additional_kwargs as Record<string, unknown> | undefined;
  const finishReason = metadata?.finish_reason ?? metadata?.stop_reason ?? additional?.finish_reason;
  return finishReason === "length" || finishReason === "max_tokens";
}

function outputTruncatedError(): Error {
  return new Error("章节正文达到模型输出上限后被截断，未保存不完整草稿。请提高 Writer 输出预算后重试。");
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

function buildDraftContinuationBlock(content: string, budget: ContinuationBudget): string {
  const trimmed = content.trim();
  const excerpt = trimmed.length > 1400 ? trimmed.slice(-1400) : trimmed;
  return [
    `Current saved draft length: ${countChapterCharacters(trimmed)} non-whitespace characters.`,
    `Append only ${budget.minAdditionalCharacters}-${budget.maxAdditionalCharacters} non-whitespace characters; aim for ${budget.targetAdditionalCharacters}. These are additional characters, not a new whole chapter.`,
    "Continue from the existing ending. Do not restart the chapter. Do not repeat already written events.",
    "Current draft tail (continue after this):",
    excerpt || "none",
  ].join("\n");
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

    const continuationGuard = await continuationService.rewriteIfTooSimilar({
      novelId,
      chapterTitle: chapter.title,
      content: openingGuard.content,
      continuationPack,
      provider: options.provider,
      model: options.model,
      temperature: options.temperature,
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

    const currentLength = countChapterCharacters(input.content);
    const continuationBudget = buildContinuationBudget(currentLength, lengthGoal);
    if (!continuationBudget) {
      return input.content;
    }
    const writerRoute = await resolveModel(chapterWriterPrompt.taskType, {
      ...(input.options.provider != null ? { provider: input.options.provider } : {}),
      ...(input.options.model != null ? { model: input.options.model } : {}),
    });
    const boundedContinuationBudget = {
      ...continuationBudget,
      maxOutputTokens: Math.min(
        continuationBudget.maxOutputTokens,
        writerRoute.routeMaxTokens ?? writerRoute.maxTokens ?? continuationBudget.maxOutputTokens,
      ),
    };

    const builtBlocks = [await loadWritingPlatformBlock(input.novelId), ...buildChapterWriterContextBlocks(writeContext)];
    const sanitized = sanitizeWriterContextBlocks([
      createContextBlock({
        id: "current_draft_excerpt",
        group: "current_draft_excerpt",
        priority: 99,
        required: true,
        content: buildDraftContinuationBlock(
          input.content,
          boundedContinuationBudget,
        ),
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
      },
    };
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
        if (isOutputTruncated(chunk as BaseMessageChunk)) throw outputTruncatedError();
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
    const appended = output.trim();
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
    onDone: (fullContent: string) => Promise<{
      finalContent: string;
      lengthControl?: ChapterRuntimePackage["lengthControl"];
      artifactsAlreadySynced?: boolean;
      backgroundSyncDeferred?: boolean;
    } | void>;
  }> {
    const continuationPack = (input.contextPackage?.continuation as ContinuationPack | undefined)
      ?? await continuationService.buildChapterContextPack(input.novelId);
    const chapterWriteContext = input.contextPackage?.chapterWriteContext;
    if (!input.contextPackage || !chapterWriteContext) {
      throw new Error("Chapter runtime context is required before chapter generation.");
    }
    const contextPackage = input.contextPackage;
    const targetRange = resolveTargetWordRange(chapterWriteContext.chapterMission.targetWordCount);
    const builtBlocks = [await loadWritingPlatformBlock(input.novelId), ...buildChapterWriterContextBlocks(chapterWriteContext)];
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
      },
    });
    let completionError: unknown;
    const completion = streamed.complete.catch((error) => {
      completionError = error;
      return null;
    });

    const guardedStream = (async function* () {
      for await (const chunk of streamed.stream) {
        yield chunk;
        if (isOutputTruncated(chunk as BaseMessageChunk)) throw outputTruncatedError();
      }
    })();

    return {
      stream: guardedStream as AsyncIterable<BaseMessageChunk>,
      onDone: async (fullContent: string) => {
        const completed = await completion;
        if (completionError) throw completionError;
        if (!completed) throw new Error("章节初稿流未能完成。");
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
          input.options,
          continuationPack,
        );
        const lengthAdjusted = await this.enforceTargetLength({
          novelId: input.novelId,
          novelTitle: input.novelTitle,
          chapter: input.chapter,
          content: normalized,
          contextPackage,
          options: input.options,
          onDraftProgress: input.onDraftProgress,
        });
        const safeContent = assertChapterContentNotEmpty(lengthAdjusted, {
          novelId: input.novelId,
          chapterId: input.chapter.id,
          chapterOrder: input.chapter.order,
          source: "chapter_writer",
        });
        await this.deps.saveDraftAndArtifacts(
          input.novelId,
          input.chapter.id,
          safeContent,
          "drafted",
          {
            scheduleBackgroundSync: !input.options.deferArtifactBackgroundSync,
            syncArtifacts: false,
          },
        );
        return {
          finalContent: safeContent,
          artifactsAlreadySynced: true,
          backgroundSyncDeferred: Boolean(input.options.deferArtifactBackgroundSync),
        };
      },
    };
  }
}
