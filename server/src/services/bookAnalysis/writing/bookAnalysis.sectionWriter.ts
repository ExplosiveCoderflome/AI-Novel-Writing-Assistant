import type { BookAnalysisSectionKey } from "@ai-novel/shared/types/bookAnalysis";
import { analysisSignal } from "../generation/lifecycle";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import { AppError } from "../../../middleware/errorHandler";
import { runStructuredPrompt } from "../../../prompting/core/promptRunner";
import {
  bookAnalysisOptimizedDraftPrompt,
  bookAnalysisSectionPrompt,
} from "../../../prompting/prompts/bookAnalysis/bookAnalysis.prompts";
import type { LlmTokenUsageSnapshot } from "../../../llm/usageTracking";
import { SECTION_PROMPTS } from "../shared/bookAnalysis.constants";
import {
  BOOK_ANALYSIS_ENTRYPOINTS,
  BOOK_ANALYSIS_STAGES,
  buildBookAnalysisPromptOptions,
  type BookAnalysisEntrypoint,
} from "../shared/bookAnalysis.invocation";
import type { BookAnalysisOverviewContext, SectionGenerationResult, SourceNote } from "../shared/bookAnalysis.types";
import {
  getSectionTitle,
  normalizeBookAnalysisEvidence,
  normalizeBookAnalysisStructuredDataWithWarnings,
  normalizeMaxTokens,
  normalizeTemperature,
  renderNotesForPrompt,
  selectNotesForBookAnalysisSection,
} from "../shared/bookAnalysis.utils";

export interface GenerateBookAnalysisSectionOptions {
  analysisId?: string;
  signal?: AbortSignal;
  entrypoint?: BookAnalysisEntrypoint;
  overviewContext?: BookAnalysisOverviewContext | null;
  userFocusInstruction?: string | null;
  sectionFocusInstruction?: string | null;
}

function attachTokenUsageToError(error: Error, usage: LlmTokenUsageSnapshot | null | undefined): Error {
  if (usage && usage.totalTokens > 0) {
    try {
      Object.defineProperty(error, "tokenUsage", { value: usage, configurable: true });
    } catch {
      // Ignore non-extensible errors.
    }
  }
  return error;
}

export class BookAnalysisSectionWriter {
  async generateSection(
    sectionKey: BookAnalysisSectionKey,
    notes: SourceNote[],
    provider: LLMProvider,
    model?: string,
    temperature?: number,
    maxTokens?: number,
    options: GenerateBookAnalysisSectionOptions = {},
  ): Promise<SectionGenerationResult> {
    const prompt = SECTION_PROMPTS[sectionKey];
    const notesText = renderNotesForPrompt(selectNotesForBookAnalysisSection(sectionKey, notes), sectionKey);
    const overviewContextText = sectionKey === "overview" || !options.overviewContext
      ? ""
      : renderOverviewContextForPrompt(options.overviewContext);
    const result = await runStructuredPrompt({
      asset: bookAnalysisSectionPrompt,
      promptInput: {
        sectionKey,
        sectionTitle: getSectionTitle(sectionKey),
        promptFocus: prompt,
        overviewContextText,
        userFocusInstructionText: normalizeInstructionForPrompt(options.userFocusInstruction),
        sectionFocusInstructionText: normalizeInstructionForPrompt(options.sectionFocusInstruction),
        notesText,
      },
      options: buildBookAnalysisPromptOptions({
        signal: options.signal ?? analysisSignal(),
        provider,
        model,
        temperature: normalizeTemperature(temperature),
        maxTokens: normalizeMaxTokens(maxTokens),
        timeoutKind: "section",
        stage: BOOK_ANALYSIS_STAGES.section,
        entrypoint: options.entrypoint ?? BOOK_ANALYSIS_ENTRYPOINTS.sectionGenerate,
        taskId: options.analysisId,
        itemKey: sectionKey,
      }),
    });
    const parsed = result.output;
    const markdown = typeof (parsed as any).markdown === "string" ? (parsed as any).markdown.trim() : "";
    if (!markdown) {
      throw attachTokenUsageToError(
        new AppError("AI 未返回可展示的拆书正文，请检查模型配置后重试。", 502, { uiMessage: { key: "serviceErrors:aiReturnedNoReadableAnalysisCheckTheModelSettingsAnd" } }),
        result.meta?.tokenUsage,
      );
    }
    const normalizedStructuredData =
      (parsed as any).structuredData && typeof (parsed as any).structuredData === "object"
        ? normalizeBookAnalysisStructuredDataWithWarnings(sectionKey, (parsed as any).structuredData as Record<string, unknown>)
        : normalizeBookAnalysisStructuredDataWithWarnings(sectionKey, null);
    const evidence = normalizeBookAnalysisEvidence(
      sectionKey,
      (parsed as any).evidence,
      normalizedStructuredData.structuredData,
    );
    return {
      markdown,
      structuredData: normalizedStructuredData.structuredData,
      normalizationWarnings: normalizedStructuredData.normalizationWarnings,
      evidence,
      tokenUsage: buildSectionTokenUsage(result.meta.tokenUsage, result.context.estimatedInputTokens, markdown),
    };
  }

  async generateOptimizedDraft(input: {
    analysisId?: string;
    sectionKey: BookAnalysisSectionKey;
    currentDraft: string;
    instruction: string;
    notes: SourceNote[];
    provider: LLMProvider;
    model?: string;
    temperature?: number;
    maxTokens?: number;
    signal?: AbortSignal;
    onTokenUsage?: (usage: LlmTokenUsageSnapshot | null | undefined) => Promise<void>;
  }): Promise<string> {
    const notesText = renderNotesForPrompt(
      selectNotesForBookAnalysisSection(input.sectionKey, input.notes),
      input.sectionKey,
    );
    const result = await runStructuredPrompt({
      asset: bookAnalysisOptimizedDraftPrompt,
      promptInput: {
        sectionKey: input.sectionKey,
        sectionTitle: getSectionTitle(input.sectionKey),
        instruction: input.instruction,
        currentDraft: input.currentDraft,
        notesText,
      },
      options: buildBookAnalysisPromptOptions({
        signal: input.signal ?? analysisSignal(),
        provider: input.provider,
        model: input.model,
        temperature: normalizeTemperature(input.temperature),
        maxTokens: normalizeMaxTokens(input.maxTokens),
        timeoutKind: "helper",
        stage: BOOK_ANALYSIS_STAGES.sectionOptimize,
        entrypoint: BOOK_ANALYSIS_ENTRYPOINTS.sectionOptimize,
        taskId: input.analysisId,
        itemKey: input.sectionKey,
      }),
    });
    await input.onTokenUsage?.(result.meta?.tokenUsage);
    const parsed = result.output;
    const optimizedDraft = typeof (parsed as any).optimizedDraft === "string"
      ? (parsed as any).optimizedDraft.trim()
      : "";
    if (!optimizedDraft) {
      throw attachTokenUsageToError(
        new AppError("AI 未返回可用的优化草稿，请检查模型配置后重试。", 502, { uiMessage: { key: "serviceErrors:aiReturnedNoUsableRevisionDraftCheckTheModelSettings" } }),
        result.meta?.tokenUsage,
      );
    }
    return optimizedDraft;
  }
}

function normalizeInstructionForPrompt(value: string | null | undefined): string {
  return value?.trim() || "";
}

function buildSectionTokenUsage(
  usage: LlmTokenUsageSnapshot | null | undefined,
  estimatedInputTokens: number,
  markdown: string,
): LlmTokenUsageSnapshot | null {
  if (usage && usage.totalTokens > 0) {
    return usage;
  }
  const promptTokens = Math.max(0, Math.round(estimatedInputTokens));
  const completionTokens = Math.max(0, Math.ceil(markdown.length / 4));
  const totalTokens = promptTokens + completionTokens;
  return totalTokens > 0 ? { promptTokens, completionTokens, totalTokens } : null;
}

function renderOverviewContextForPrompt(context: BookAnalysisOverviewContext): string {
  const lines = [
    context.markdownSummary ? `总览摘要：${context.markdownSummary}` : "",
    context.oneLinePositioning ? `一句话定位：${context.oneLinePositioning}` : "",
    context.genreTags.length > 0 ? `题材标签：${context.genreTags.join("、")}` : "",
    context.sellingPointTags.length > 0 ? `卖点标签：${context.sellingPointTags.join("、")}` : "",
    context.targetReaders.length > 0 ? `目标读者：${context.targetReaders.join("、")}` : "",
    context.strengths.length > 0 ? `整体优势：${context.strengths.join("、")}` : "",
    context.weaknesses.length > 0 ? `整体短板：${context.weaknesses.join("、")}` : "",
  ].filter(Boolean);

  return lines.length > 0
    ? ["## 整本定位（来自总览小节）", ...lines].join("\n")
    : "";
}
