import type { BookAnalysisChapterMicroResult } from "@ai-novel/shared/types/bookAnalysis";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import { prisma } from "../../../db/prisma";
import { withSqliteRetry } from "../../../db/sqliteRetry";
import { AppError } from "../../../middleware/errorHandler";
import { runStructuredPrompt } from "../../../prompting/core/promptRunner";
import { bookAnalysisChapterMicroPrompt } from "../../../prompting/prompts/bookAnalysis/bookAnalysisChapter.prompts";
import { DocumentChapterService } from "../../knowledge/DocumentChapterService";
import { BookAnalysisBudgetGuard } from "../caching/bookAnalysis.budget";
import { buildOverviewContextFromSection } from "../generation/overviewContext";
import {
  BOOK_ANALYSIS_ENTRYPOINTS,
  BOOK_ANALYSIS_STAGES,
  buildBookAnalysisPromptOptions,
  estimateBookAnalysisCallReservationTokens,
  runBookAnalysisTrackedScope,
  throwIfBookAnalysisAborted,
} from "../shared/bookAnalysis.invocation";
import { normalizeMaxTokens, normalizeTemperature, safeParseJSON } from "../shared/bookAnalysis.utils";

const MICRO_CACHE_PROVIDER = "micro";
const MICRO_CACHE_MODEL = "v1";
const MICRO_CACHE_TEMPERATURE = 0;
const MICRO_CACHE_NOTES_MAX_TOKENS = 0;
const MICRO_CACHE_SEGMENT_VERSION = 1;
const MAX_CHAPTERS_PER_BATCH = 3;
const MAX_MICRO_CHAPTER_CHARS = 16_000;

function microScopePrefix(analysisId: string): string {
  return `micro_chapter:${analysisId}:`;
}

function microScopeKey(analysisId: string, chapterIndex: number): string {
  return `${microScopePrefix(analysisId)}${chapterIndex}`;
}

function parseMicroResult(raw: string | null | undefined): BookAnalysisChapterMicroResult | null {
  const parsed = safeParseJSON<BookAnalysisChapterMicroResult | null>(raw ?? null, null);
  if (
    !parsed
    || typeof parsed !== "object"
    || typeof parsed.chapterIndex !== "number"
    || typeof parsed.openingHook300 !== "string"
    || !Array.isArray(parsed.scenes)
  ) {
    return null;
  }
  return parsed;
}

function clipChapterText(content: string): string {
  const normalized = content.replace(/\r\n?/g, "\n").trim();
  if (normalized.length <= MAX_MICRO_CHAPTER_CHARS) {
    return normalized;
  }
  const head = normalized.slice(0, Math.floor(MAX_MICRO_CHAPTER_CHARS * 0.7)).trimEnd();
  const tail = normalized.slice(-Math.floor(MAX_MICRO_CHAPTER_CHARS * 0.25)).trimStart();
  return `${head}\n\n...（本章中间已略，以下为章末收尾）...\n\n${tail}`;
}

export class BookAnalysisChapterMicroService {
  constructor(private readonly documentChapterService = new DocumentChapterService()) {}

  async list(analysisId: string): Promise<BookAnalysisChapterMicroResult[]> {
    const analysis = await prisma.bookAnalysis.findUnique({
      where: { id: analysisId },
      select: { id: true, documentVersionId: true },
    });
    if (!analysis) {
      throw new AppError("未找到对应的拆书分析。", 404, { uiMessage: { key: "serviceErrors:bookAnalysisNotFound" } });
    }
    const rows = await prisma.bookAnalysisSourceCache.findMany({
      where: {
        documentVersionId: analysis.documentVersionId,
        provider: MICRO_CACHE_PROVIDER,
        model: MICRO_CACHE_MODEL,
        temperature: MICRO_CACHE_TEMPERATURE,
        notesMaxTokens: MICRO_CACHE_NOTES_MAX_TOKENS,
        segmentVersion: MICRO_CACHE_SEGMENT_VERSION,
        sourceScopeKey: { startsWith: microScopePrefix(analysisId) },
      },
      select: { notesJson: true },
    });
    return rows
      .map((row) => parseMicroResult(row.notesJson))
      .filter((item): item is BookAnalysisChapterMicroResult => item !== null)
      .sort((a, b) => a.chapterIndex - b.chapterIndex);
  }

  async analyzeChapters(
    analysisId: string,
    input: {
      chapterIndices: number[];
      regenerate?: boolean;
      provider?: LLMProvider;
      model?: string;
      signal?: AbortSignal;
    },
  ): Promise<BookAnalysisChapterMicroResult[]> {
    throwIfBookAnalysisAborted(input.signal);
    const uniqueIndices = Array.from(new Set(input.chapterIndices))
      .filter((index) => Number.isInteger(index) && index >= 0)
      .sort((a, b) => a - b);
    if (uniqueIndices.length === 0) {
      throw new AppError("请至少选择 1 个章节进行微距精拆。", 400, { uiMessage: { key: "serviceErrors:selectAtLeastOneChapterForCloseAnalysis" } });
    }
    if (uniqueIndices.length > MAX_CHAPTERS_PER_BATCH) {
      throw new AppError(`单次最多精拆 ${MAX_CHAPTERS_PER_BATCH} 个章节，以保证单章拆解深度。`, 400, { uiMessage: { key: "serviceErrors:selectUpToChaptersAtATimeForDetailedAnalysis", params: { value: String(MAX_CHAPTERS_PER_BATCH) } } });
    }

    const analysis = await prisma.bookAnalysis.findUnique({
      where: { id: analysisId },
      include: {
        document: { select: { id: true, title: true } },
        documentVersion: { select: { id: true, content: true } },
        sections: {
          where: { sectionKey: "overview" },
          take: 1,
        },
      },
    });
    if (!analysis) {
      throw new AppError("未找到对应的拆书分析。", 404, { uiMessage: { key: "serviceErrors:bookAnalysisNotFound" } });
    }
    if (analysis.status === "archived") {
      throw new AppError("已归档的拆书不支持新增章节精拆。", 400, { uiMessage: { key: "serviceErrors:archivedAnalysesCantAcceptNewChapterBreakdowns" } });
    }

    const chapterPack = await this.documentChapterService.ensureChaptersForVersion(
      analysis.documentVersionId,
      analysis.documentId,
      { analysisId, signal: input.signal },
    );
    const chapterByIndex = new Map(chapterPack.chapters.map((chapter) => [chapter.chapterIndex, chapter]));
    const targetChapters = uniqueIndices.map((index) => {
      const chapter = chapterByIndex.get(index);
      if (!chapter) {
        throw new AppError(`第 ${index + 1} 章不存在或超出文档章节范围。`, 400, { uiMessage: { key: "serviceErrors:chapterIsMissingOrOutsideThisDocument", params: { value: String(index + 1) } } });
      }
      return chapter;
    });

    const existingList = await this.list(analysisId);
    const existingByIndex = new Map(existingList.map((item) => [item.chapterIndex, item]));
    const provider = (input.provider ?? (analysis.provider as LLMProvider | null) ?? "deepseek") as LLMProvider;
    const model = input.model?.trim() || analysis.model || undefined;
    const temperature = normalizeTemperature(analysis.temperature);
    const maxTokens = normalizeMaxTokens(analysis.maxTokens);
    const budgetGuard = new BookAnalysisBudgetGuard(analysisId);

    const overviewContext = buildOverviewContextFromSection(analysis.sections[0]);
    const overviewContextText = overviewContext
      ? [
          overviewContext.oneLinePositioning ? `整书定位：${overviewContext.oneLinePositioning}` : "",
          overviewContext.genreTags.length > 0 ? `题材标签：${overviewContext.genreTags.join("、")}` : "",
          overviewContext.sellingPointTags.length > 0 ? `卖点标签：${overviewContext.sellingPointTags.join("、")}` : "",
        ].filter(Boolean).join("\n")
      : "";

    for (const chapter of targetChapters) {
      throwIfBookAnalysisAborted(input.signal);
      if (!input.regenerate && existingByIndex.has(chapter.chapterIndex)) {
        continue;
      }
      const rawSlice = analysis.documentVersion.content.slice(chapter.startOffset, chapter.endOffset);
      const chapterContent = clipChapterText(rawSlice);
      if (!chapterContent) {
        continue;
      }

      await runBookAnalysisTrackedScope(
        analysisId,
        BOOK_ANALYSIS_STAGES.helperChapterMicro,
        () => budgetGuard.runWithReservation({
          estimatedTokens: estimateBookAnalysisCallReservationTokens({
            inputChars: chapterContent.length + overviewContextText.length,
            maxTokens,
            fallbackOutputTokens: 2400,
          }),
          allowLastSlotWhenIdle: true,
          signal: input.signal,
        }, async (scope) => {
          const result = await runStructuredPrompt({
            asset: bookAnalysisChapterMicroPrompt,
            promptInput: {
              bookTitle: analysis.document.title,
              chapterIndex: chapter.chapterIndex,
              chapterTitle: chapter.title,
              chapterContent,
              overviewContextText: overviewContextText || undefined,
            },
            options: buildBookAnalysisPromptOptions({
              provider,
              model,
              temperature,
              maxTokens,
              signal: input.signal,
              timeoutKind: "helper",
              stage: BOOK_ANALYSIS_STAGES.helperChapterMicro,
              entrypoint: BOOK_ANALYSIS_ENTRYPOINTS.chapterMicro,
              taskId: analysisId,
              itemKey: `chapter-${chapter.chapterIndex}`,
            }),
          });
          scope.reportUsage(result.meta?.tokenUsage);
          throwIfBookAnalysisAborted(input.signal);

          const microResult: BookAnalysisChapterMicroResult = {
            analysisId,
            documentVersionId: analysis.documentVersionId,
            chapterIndex: chapter.chapterIndex,
            chapterTitle: chapter.title,
            charCount: chapter.charCount,
            openingHook300: result.output.openingHook300,
            conflictCycle: result.output.conflictCycle,
            scenes: result.output.scenes,
            infoRevealCraft: result.output.infoRevealCraft,
            dialogueAndSubtext: result.output.dialogueAndSubtext,
            endingHookFormula: result.output.endingHookFormula,
            reusableTakeaways: result.output.reusableTakeaways,
            provider,
            model: model ?? null,
            generatedAt: new Date().toISOString(),
          };

          const key = {
            documentVersionId: analysis.documentVersionId,
            sourceScopeKey: microScopeKey(analysisId, chapter.chapterIndex),
            provider: MICRO_CACHE_PROVIDER,
            model: MICRO_CACHE_MODEL,
            temperature: MICRO_CACHE_TEMPERATURE,
            notesMaxTokens: MICRO_CACHE_NOTES_MAX_TOKENS,
            segmentVersion: MICRO_CACHE_SEGMENT_VERSION,
          };
          const notesJson = JSON.stringify(microResult);
          const recorded = await withSqliteRetry(() => prisma.$transaction(async (tx) => {
            await tx.bookAnalysisSourceCache.upsert({
              where: { documentVersionId_sourceScopeKey_provider_model_temperature_notesMaxTokens_segmentVersion: key },
              create: { ...key, segmentCount: 1, notesJson },
              update: { segmentCount: 1, notesJson },
            });
            return scope.settleInTransaction(tx, result.meta?.tokenUsage);
          }), { label: "book-analysis-chapter-micro" });
          scope.markTransactionCommitted(recorded, result.meta?.tokenUsage);
        }),
      );
    }

    return this.list(analysisId);
  }
}
