import { genreRequirementFields, resolveGenreRequirements } from "../genre/genreRequirements";
import { buildCreativeRequirements } from "../../prompting/context/creativeRequirements";
import { normalizeWritingLanguage, type WritingLanguage } from "@ai-novel/shared/types/novel";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type { TitleFactorySuggestion } from "@ai-novel/shared/types/title";
import { prisma } from "../../db/prisma";
import { resolveLLMClientOptions } from "../../llm/factory";
import { selectStructuredOutputStrategy } from "../../llm/structuredOutput";
import { writingTargetOrDefault } from "../../platform/llm/execution/WritingModelScope";
import { runStructuredPrompt } from "../../prompting/core/promptRunner";
import { resolveNovelWritingLanguage } from "../../prompting/execution/writingLanguage";
import { buildUnifiedAvoidanceDirective, novelContextReader } from "../novel/context";
import { titleGenerationPrompt } from "../../prompting/prompts/helper/titleGeneration.prompt";
import { openingCandidateTitlesPrompt } from "../../prompting/prompts/novel/opening/candidateTitles.prompt";
import {
  collectUniqueSuggestions,
  DEFAULT_TITLE_COUNT,
  detectTitleSurfaceFrame,
  getTitleHookGroups,
  hasEnoughStructuralVariety,
  hasEnoughStyleVariety,
  normalizeRequestedCount,
  toTrimmedString,
  type TitlePromptContext,
} from "./titleGeneration.shared";

export interface TitleGenerationLLMOptions {
  writingLanguage?: WritingLanguage;
  taskId?: string;
  provider?: LLMProvider;
  model?: string;
  temperature?: number;
  maxTokens?: number;
}

export interface GenerateTitleIdeasInput extends TitleGenerationLLMOptions {
  titleStyle?: string;
  titleAvoid?: string;
  mode: "brief" | "adapt";
  selectionMode?: "pool" | "primary";
  brief?: string;
  referenceTitle?: string;
  genreId?: string | null;
  count?: number;
}

export interface GenerateNovelTitlesInput extends TitleGenerationLLMOptions {
  titleStyle?: string;
  titleAvoid?: string;
  count?: number;
}

async function shouldForceTitleJsonOutput(input: TitleGenerationLLMOptions): Promise<boolean> {
  const target = writingTargetOrDefault(input);
  const resolved = await resolveLLMClientOptions(target.provider, {
    model: target.model,
    temperature: input.temperature ?? 0.85,
    maxTokens: input.maxTokens,
    taskType: titleGenerationPrompt.taskType,
    executionMode: "structured",
  });
  const profile = resolved.structuredProfile;
  if (!profile || !titleGenerationPrompt.outputSchema) {
    return false;
  }
  return selectStructuredOutputStrategy(profile, titleGenerationPrompt.outputSchema) !== "prompt_json";
}

function resolveRetryReason(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  return fallback;
}

function extractRawTitlesFromPayload(payload: unknown): unknown[] {
  if (Array.isArray(payload)) {
    return payload;
  }
  if (payload && typeof payload === "object" && Array.isArray((payload as { titles?: unknown }).titles)) {
    return (payload as { titles: unknown[] }).titles;
  }
  throw new Error("模型输出缺少 titles 数组。");
}

function buildNovelBrief(novel: {
  title: string;
  description: string | null;
  genre?: { name: string; description: string | null } | null;
}): string {
  const parts = [
    novel.description?.trim() ? `作品简介：${novel.description.trim()}` : "",
    novel.genre?.name ? `题材基底：${novel.genre.name}` : "",
    novel.genre?.description?.trim() ? `题材补充：${novel.genre.description.trim()}` : "",
  ].filter(Boolean);

  if (parts.length > 0) {
    return parts.join("\n");
  }
  return `项目标题：${novel.title}`;
}

function batchScore(titles: TitleFactorySuggestion[], hookGroups?: ReadonlyMap<string, string>): number {
  if (titles.length === 0) {
    return 0;
  }

  const styleCount = new Set(titles.map((item) => item.style)).size;
  const frameCount = new Set(titles.map((item) => hookGroups ? hookGroups.get(item.title) : detectTitleSurfaceFrame(item.title))).size;
  const totalClickRate = titles.reduce((sum, item) => sum + item.clickRate, 0);

  return titles.length * 1000 + styleCount * 100 + frameCount * 100 + totalClickRate;
}

function ensureGenerationQuality(
  titles: TitleFactorySuggestion[],
  targetCount: number,
  requireStyleVariety: boolean,
  hookGroups?: ReadonlyMap<string, string>,
): void {
  if (titles.length < targetCount) {
    throw new Error(`标题数量不足，目标 ${targetCount} 个，实际仅有 ${titles.length} 个可用标题。`);
  }
  if (requireStyleVariety && !hasEnoughStyleVariety(titles, targetCount)) {
    throw new Error("标题风格分布过窄，未达到最低风格覆盖要求。");
  }
  if (!hasEnoughStructuralVariety(titles, targetCount, hookGroups)) {
    throw new Error("标题句式框架过于集中，缺少足够的结构多样性。");
  }
}

export class TitleGenerationService {
  async generateTitleIdeas(input: GenerateTitleIdeasInput): Promise<{ titles: TitleFactorySuggestion[] }> {
    const mode = input.mode;
    const brief = toTrimmedString(input.brief);
    const referenceTitle = toTrimmedString(input.referenceTitle);
    const count = normalizeRequestedCount(input.count, DEFAULT_TITLE_COUNT);

    if (mode === "brief" && !brief) {
      throw new Error("自由标题工坊需要提供创作简报。");
    }
    if (mode === "adapt" && !referenceTitle) {
      throw new Error("参考标题改写模式需要提供参考标题。");
    }

    const genre = await resolveGenreRequirements(input.genreId);

    return this.runGeneration({
      mode,
      selectionMode: input.selectionMode ?? "pool",
      count,
      brief: brief || `请围绕参考标题《${referenceTitle}》做结构学习式改写，产出原创标题。`,
      referenceTitle,
      novelTitle: "",
      currentTitle: "",
      genreName: genre.name,
      genreDescription: genre.description,
      requirements: buildCreativeRequirements({ genreDescription: genre.description, titleStyle: input.titleStyle, titleAvoid: input.titleAvoid }),
    }, {
      writingLanguage: input.writingLanguage,
      taskId: input.taskId,
      provider: input.provider,
      model: input.model,
      temperature: input.temperature,
      maxTokens: input.maxTokens,
    });
  }

  async generateNovelTitles(
    novelId: string,
    input: GenerateNovelTitlesInput = {},
  ): Promise<{ titles: TitleFactorySuggestion[] }> {
    const novel = await prisma.novel.findUnique({
      where: { id: novelId },
      select: {
        id: true,
        writingLanguage: true,
        title: true,
        description: true,
        styleTone: true,
        competingFeel: true,
        bookSellingPoint: true,
        first30ChapterPromise: true,
        bookGoalJson: true,
        genre: { select: genreRequirementFields },
      },
    });

    if (!novel) {
      throw new Error("小说不存在。");
    }

    const [genre, intentResult, worldResult] = await Promise.all([
      resolveGenreRequirements(novel.genre),
      novelContextReader.readCreativeIntent({ novelId }),
      novelContextReader.readWorldFacts({ novelId }),
    ]);
    const unifiedAvoid = buildUnifiedAvoidanceDirective(
      intentResult.data,
      worldResult.data,
      input.titleAvoid,
    );
    const brief = buildNovelBrief({ ...novel, genre });

    return this.runGeneration({
      mode: "novel",
      selectionMode: "pool",
      count: normalizeRequestedCount(input.count, DEFAULT_TITLE_COUNT),
      brief,
      referenceTitle: "",
      novelTitle: novel.title,
      currentTitle: novel.title,
      genreName: genre.name,
      genreDescription: genre.description,
      requirements: buildCreativeRequirements({
        ...novel,
        genreDescription: genre.description,
        titleStyle: input.titleStyle,
        titleAvoid: unifiedAvoid || input.titleAvoid,
      }),
    }, { ...input, writingLanguage: normalizeWritingLanguage(novel.writingLanguage) }, novel.title ? [novel.title] : []);
  }

  private async runGeneration(
    promptContext: TitlePromptContext,
    llmOptions: TitleGenerationLLMOptions,
    blockedTitles: string[] = [],
  ): Promise<{ titles: TitleFactorySuggestion[] }> {
    const target = writingTargetOrDefault(llmOptions);
    const resolvedOptions: TitleGenerationLLMOptions = {
      ...llmOptions,
      provider: target.provider,
      model: target.model,
    };
    const count = normalizeRequestedCount(promptContext.count, DEFAULT_TITLE_COUNT);
    const primarySelection = promptContext.selectionMode === "primary";
    const requireStyleVariety = !promptContext.requirements;
    const writingLanguage = llmOptions.writingLanguage ?? await resolveNovelWritingLanguage({ taskId: llmOptions.taskId });
    const forceJson = !primarySelection && await shouldForceTitleJsonOutput(resolvedOptions);

    let lastError: unknown;
    let bestEffortTitles: TitleFactorySuggestion[] = [];
    let bestHookGroups: ReadonlyMap<string, string> | undefined;
    let retryReason: string | null = null;

    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const request = {
          promptInput: {
            context: {
              ...promptContext,
              count,
            },
            forceJson,
            retryReason,
          },
          options: {
            writingLanguage,
            taskId: llmOptions.taskId,
            provider: target.provider,
            model: target.model,
            temperature: llmOptions.temperature ?? 0.85,
            maxTokens: llmOptions.maxTokens,
          },
        };
        const payload = primarySelection
          ? await runStructuredPrompt({ ...request, asset: openingCandidateTitlesPrompt })
          : await runStructuredPrompt({ ...request, asset: titleGenerationPrompt });

        const rawTitles = extractRawTitlesFromPayload(payload.output);
        const hookGroups = writingLanguage === "en" && !primarySelection ? getTitleHookGroups(rawTitles) : undefined;
        const titles = collectUniqueSuggestions(rawTitles, count, blockedTitles, {
          hookGroups,
          preserveOrder: primarySelection,
          enforceFrameDiversity: !primarySelection,
          minTitleLength: primarySelection || writingLanguage === "en" ? 2 : 4,
          writingLanguage,
        });

        if (batchScore(titles, hookGroups) > batchScore(bestEffortTitles, bestHookGroups)) {
          bestEffortTitles = titles;
          bestHookGroups = hookGroups;
        }

        if (primarySelection) {
          if (titles.length < count) {
            throw new Error(`标题数量不足，目标 ${count} 个，实际仅有 ${titles.length} 个可用标题。`);
          }
        } else {
          ensureGenerationQuality(titles, count, requireStyleVariety, hookGroups);
        }
        return { titles };
      } catch (error) {
        lastError = error;
        retryReason = resolveRetryReason(error, "输出不符合 JSON 或标题质量要求。");
      }
    }

    const minimumAcceptableCount = Math.max(5, Math.floor(count * 0.8));
    if (
      bestEffortTitles.length >= minimumAcceptableCount
      && (!requireStyleVariety || hasEnoughStyleVariety(bestEffortTitles, bestEffortTitles.length))
      && hasEnoughStructuralVariety(bestEffortTitles, bestEffortTitles.length, bestHookGroups)
    ) {
      return { titles: bestEffortTitles };
    }

    if (lastError instanceof Error) {
      throw new Error(`标题生成失败：${lastError.message}`);
    }
    throw new Error("标题生成失败。");
  }
}

export const titleGenerationService = new TitleGenerationService();
