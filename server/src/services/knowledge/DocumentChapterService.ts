import type { BookAnalysisEvidenceItem } from "@ai-novel/shared/types/bookAnalysis";
import type {
  DocumentChapter,
  DocumentChapterSplitFallbackReason,
  DocumentChapterSplitResult,
} from "@ai-novel/shared/types/knowledge";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import { prisma } from "../../db/prisma";
import { runWithLlmUsageTracking } from "../../llm/usageTracking";
import { executionSignal } from "../../platform/runtime/execution";
import { runStructuredPrompt } from "../../prompting/core/promptRunner";
import { bookAnalysisChapterSplitPrompt } from "../../prompting/prompts/bookAnalysis/bookAnalysisChapter.prompts";
import {
  BookAnalysisBudgetExceededError,
  BookAnalysisBudgetGuard,
} from "../bookAnalysis/caching/bookAnalysis.budget";
import { isAnalysisAborted } from "../bookAnalysis/generation/lifecycle";
import { getDocumentChapterSplitTimeoutMs } from "../bookAnalysis/shared/bookAnalysis.config";
import {
  CHAPTER_HEADING_REGEX,
  MIN_CHAPTER_DETECTION_COUNT,
  MIN_SEGMENT_BODY_LENGTH,
} from "../bookAnalysis/shared/bookAnalysis.constants";
import {
  BOOK_ANALYSIS_ENTRYPOINTS,
  BOOK_ANALYSIS_STAGES,
  estimateBookAnalysisCallReservationTokens,
  isBookAnalysisRequestAborted,
  runBookAnalysisTrackedScope,
  throwIfBookAnalysisAborted,
} from "../bookAnalysis/shared/bookAnalysis.invocation";

type ChapterSplitter = DocumentChapterSplitResult["splitter"];

const MAX_LLM_CHAPTER_SPLIT_CHARS = 24_000;
const MIN_LLM_CHAPTER_COVERAGE_RATIO = 0.85;
const KNOWLEDGE_CHAPTER_SPLIT_STAGE = "knowledge.chapter_split";
const KNOWLEDGE_CHAPTER_SPLIT_ENTRYPOINT = "knowledge.chapter_split";

export interface DocumentChapterEnsureOptions {
  signal?: AbortSignal;
  analysisId?: string | null;
  provider?: LLMProvider;
  model?: string;
  timeoutMs?: number;
}

interface ChapterDraft {
  chapterIndex: number;
  title: string;
  startOffset: number;
  endOffset: number;
  splitter: ChapterSplitter;
}

interface SplitContentOutcome {
  drafts: ChapterDraft[];
  fallbackReason?: DocumentChapterSplitFallbackReason;
  coverage: "full" | "partial";
}

interface InFlightSplitEntry {
  controller: AbortController;
  waiters: number;
  promise: Promise<DocumentChapterSplitResult>;
}

function serializeChapter(row: {
  id: string;
  documentVersionId: string;
  chapterIndex: number;
  title: string;
  startOffset: number;
  endOffset: number;
  charCount: number;
  summary: string | null;
  splitter: string;
  createdAt: Date;
  updatedAt: Date;
}): DocumentChapter {
  return {
    id: row.id,
    documentVersionId: row.documentVersionId,
    chapterIndex: row.chapterIndex,
    title: row.title,
    startOffset: row.startOffset,
    endOffset: row.endOffset,
    charCount: row.charCount,
    summary: row.summary,
    splitter: row.splitter === "llm" || row.splitter === "single" ? row.splitter : "rule",
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function normalizeContent(source: string): string {
  return source.replace(/\r\n?/g, "\n");
}

function buildLineStarts(content: string): Array<{ text: string; startOffset: number }> {
  const lines = content.split("\n");
  let offset = 0;
  return lines.map((text) => {
    const row = { text, startOffset: offset };
    offset += text.length + 1;
    return row;
  });
}

function splitChaptersByRules(content: string): ChapterDraft[] {
  const normalized = normalizeContent(content);
  const headings: Array<{ title: string; startOffset: number }> = [];
  for (const line of buildLineStarts(normalized)) {
    const title = line.text.trim();
    if (!title || title.length > 80) {
      continue;
    }
    if (CHAPTER_HEADING_REGEX.test(title)) {
      headings.push({ title, startOffset: line.startOffset });
    }
  }
  if (headings.length < MIN_CHAPTER_DETECTION_COUNT) {
    return [];
  }

  const chapters: ChapterDraft[] = [];
  for (let index = 0; index < headings.length; index += 1) {
    const startOffset = headings[index].startOffset;
    const endOffset = index + 1 < headings.length ? headings[index + 1].startOffset : normalized.length;
    if (endOffset <= startOffset) {
      continue;
    }
    const body = normalized.slice(startOffset, endOffset).trim();
    if (body.length < MIN_SEGMENT_BODY_LENGTH) {
      continue;
    }
    chapters.push({
      chapterIndex: chapters.length,
      title: headings[index].title,
      startOffset,
      endOffset,
      splitter: "rule",
    });
  }
  return chapters;
}

function validateLlmChapters(content: string, rawChapters: unknown): ChapterDraft[] {
  if (!Array.isArray(rawChapters)) {
    return [];
  }
  const normalized = normalizeContent(content);
  if (normalized.length === 0) {
    return [];
  }
  const chapters: ChapterDraft[] = [];
  let previousEnd = 0;
  for (const item of rawChapters) {
    if (!item || typeof item !== "object") {
      return [];
    }
    const row = item as Record<string, unknown>;
    const title = typeof row.title === "string" ? row.title.trim() : "";
    const startOffset = Number(row.startOffset);
    const endOffset = Number(row.endOffset);
    if (
      !title ||
      !Number.isInteger(startOffset) ||
      !Number.isInteger(endOffset) ||
      startOffset < previousEnd ||
      endOffset <= startOffset ||
      endOffset > normalized.length
    ) {
      return [];
    }
    chapters.push({
      chapterIndex: chapters.length,
      title,
      startOffset,
      endOffset,
      splitter: "llm",
    });
    previousEnd = endOffset;
  }
  if (chapters.length < MIN_CHAPTER_DETECTION_COUNT) {
    return [];
  }
  const coveredChars = chapters.reduce((sum, chapter) => sum + (chapter.endOffset - chapter.startOffset), 0);
  if (
    previousEnd < Math.floor(normalized.length * MIN_LLM_CHAPTER_COVERAGE_RATIO)
    || coveredChars < Math.floor(normalized.length * MIN_LLM_CHAPTER_COVERAGE_RATIO)
  ) {
    return [];
  }
  return chapters;
}

function buildSingleChapter(content: string): ChapterDraft[] {
  const normalized = normalizeContent(content);
  return [{
    chapterIndex: 0,
    title: "全文",
    startOffset: 0,
    endOffset: normalized.length,
    splitter: "single",
  }];
}

function isAbortSignalOrError(error: unknown, signal?: AbortSignal): boolean {
  return Boolean(signal?.aborted) || isAnalysisAborted(error) || isBookAnalysisRequestAborted(error, signal);
}

function hasPreservableExistingChapters(chapters: DocumentChapter[]): boolean {
  return chapters.length > 1 || chapters.some((chapter) => Boolean(chapter.summary?.trim()));
}

function findPreservedSummary(existing: DocumentChapter[], draft: ChapterDraft): string | null {
  const exactOffsetMatch = existing.find(
    (item) => item.startOffset === draft.startOffset && item.endOffset === draft.endOffset && item.summary?.trim(),
  );
  if (exactOffsetMatch?.summary?.trim()) {
    return exactOffsetMatch.summary.trim();
  }
  const indexTitleMatch = existing.find(
    (item) => item.chapterIndex === draft.chapterIndex && item.title === draft.title && item.summary?.trim(),
  );
  return indexTitleMatch?.summary?.trim() || null;
}

function awaitWithCallerSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) {
    return promise;
  }
  throwIfBookAnalysisAborted(signal);
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(signal.reason instanceof Error ? signal.reason : new Error("DOCUMENT_CHAPTER_SPLIT_ABORTED"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

export function bindEvidenceToDocumentChapters(
  evidence: BookAnalysisEvidenceItem[],
  chapters: DocumentChapter[],
  content: string,
): BookAnalysisEvidenceItem[] {
  if (evidence.length === 0 || chapters.length === 0) {
    return evidence;
  }
  const normalizedContent = normalizeContent(content);
  return evidence.map((item) => {
    if (item.chapterIndex !== undefined && item.excerptOffsetRange) {
      return item;
    }
    const excerpt = item.excerpt.trim();
    if (!excerpt) {
      return item;
    }
    const offset = normalizedContent.indexOf(excerpt);
    if (offset < 0) {
      return item;
    }
    const chapter = chapters.find((row) => offset >= row.startOffset && offset < row.endOffset);
    if (!chapter) {
      return item;
    }
    return {
      ...item,
      chapterIndex: chapter.chapterIndex,
      excerptOffsetRange: {
        start: offset,
        end: offset + excerpt.length,
      },
    };
  });
}

export class DocumentChapterService {
  private readonly inFlightEnsures = new Map<string, InFlightSplitEntry>();

  async ensureChaptersForVersion(
    documentVersionId: string,
    documentId?: string,
    options: DocumentChapterEnsureOptions = {},
  ): Promise<DocumentChapterSplitResult> {
    const callerSignal = executionSignal(options.signal);
    throwIfBookAnalysisAborted(callerSignal);
    await this.assertVersionBelongsToDocument(documentVersionId, documentId);
    const existing = await this.listChapters(documentVersionId);
    if (existing.length > 0) {
      return {
        documentVersionId,
        splitter: existing[0]?.splitter ?? "rule",
        chapters: existing,
        coverage: "full",
      };
    }

    let entry = this.inFlightEnsures.get(documentVersionId);
    if (!entry) {
      const sharedController = new AbortController();
      const promise = this.rebuildChaptersForVersion(documentVersionId, documentId, {
        ...options,
        signal: sharedController.signal,
      }).finally(() => {
        if (this.inFlightEnsures.get(documentVersionId)?.promise === promise) {
          this.inFlightEnsures.delete(documentVersionId);
        }
      });
      entry = { controller: sharedController, waiters: 0, promise };
      this.inFlightEnsures.set(documentVersionId, entry);
    }

    entry.waiters += 1;
    const onCallerAbort = () => {
      if (!entry) {
        return;
      }
      entry.waiters = Math.max(0, entry.waiters - 1);
      if (entry.waiters === 0 && !entry.controller.signal.aborted) {
        entry.controller.abort(callerSignal?.reason ?? new Error("DOCUMENT_CHAPTER_SPLIT_ABORTED"));
      }
    };
    callerSignal?.addEventListener("abort", onCallerAbort, { once: true });

    try {
      return await awaitWithCallerSignal(entry.promise, callerSignal);
    } finally {
      callerSignal?.removeEventListener("abort", onCallerAbort);
      if (!callerSignal?.aborted) {
        entry.waiters = Math.max(0, entry.waiters - 1);
      }
    }
  }

  async rebuildChaptersForVersion(
    documentVersionId: string,
    documentId?: string,
    options: DocumentChapterEnsureOptions = {},
  ): Promise<DocumentChapterSplitResult> {
    const effectiveSignal = executionSignal(options.signal);
    throwIfBookAnalysisAborted(effectiveSignal);

    const version = await prisma.knowledgeDocumentVersion.findUnique({
      where: { id: documentVersionId },
      select: {
        id: true,
        documentId: true,
        content: true,
      },
    });
    if (!version) {
      throw new Error("Knowledge document version not found.");
    }
    if (documentId && version.documentId !== documentId) {
      throw new Error("Knowledge document version not found.");
    }

    const existing = await this.listChapters(documentVersionId);
    const outcome = await this.splitContent(version.content, {
      ...options,
      documentVersionId,
      signal: effectiveSignal,
    });
    throwIfBookAnalysisAborted(effectiveSignal);

    const isFallbackSingle = outcome.drafts[0]?.splitter === "single" && Boolean(outcome.fallbackReason);
    if (isFallbackSingle && hasPreservableExistingChapters(existing)) {
      console.warn("[document-chapter] preserving existing chapters after split fallback", {
        documentVersionId,
        existingCount: existing.length,
        fallbackReason: outcome.fallbackReason,
      });
      return {
        documentVersionId,
        splitter: existing[0]?.splitter ?? "rule",
        chapters: existing,
        fallbackReason: outcome.fallbackReason,
        coverage: "full",
      };
    }

    await prisma.$transaction(async (tx) => {
      await tx.documentChapter.deleteMany({ where: { documentVersionId } });
      await tx.documentChapter.createMany({
        data: outcome.drafts.map((chapter) => ({
          documentVersionId,
          chapterIndex: chapter.chapterIndex,
          title: chapter.title,
          startOffset: chapter.startOffset,
          endOffset: chapter.endOffset,
          charCount: chapter.endOffset - chapter.startOffset,
          summary: findPreservedSummary(existing, chapter),
          splitter: chapter.splitter,
        })),
      });
    });

    return {
      documentVersionId,
      splitter: outcome.drafts[0]?.splitter ?? "single",
      chapters: await this.listChapters(documentVersionId),
      ...(outcome.fallbackReason ? { fallbackReason: outcome.fallbackReason } : {}),
      coverage: outcome.coverage,
    };
  }

  async listChapters(documentVersionId: string): Promise<DocumentChapter[]> {
    const rows = await prisma.documentChapter.findMany({
      where: { documentVersionId },
      orderBy: [{ chapterIndex: "asc" }],
    });
    return rows.map(serializeChapter);
  }

  async updateChapter(
    documentVersionId: string,
    chapterIndex: number,
    input: { title?: string; summary?: string | null },
    documentId?: string,
  ): Promise<DocumentChapter> {
    await this.assertVersionBelongsToDocument(documentVersionId, documentId);
    const row = await prisma.documentChapter.update({
      where: {
        documentVersionId_chapterIndex: {
          documentVersionId,
          chapterIndex,
        },
      },
      data: {
        ...(input.title !== undefined ? { title: input.title.trim() || `第 ${chapterIndex + 1} 章` } : {}),
        ...(input.summary !== undefined ? { summary: input.summary?.trim() || null } : {}),
      },
    });
    return serializeChapter(row);
  }

  private async assertVersionBelongsToDocument(
    documentVersionId: string,
    documentId: string | undefined,
  ): Promise<void> {
    if (!documentId) {
      return;
    }
    const exists = await prisma.knowledgeDocumentVersion.count({
      where: {
        id: documentVersionId,
        documentId,
      },
    });
    if (!exists) {
      throw new Error("Knowledge document version not found.");
    }
  }

  private async splitContent(
    content: string,
    options: DocumentChapterEnsureOptions & { documentVersionId: string },
  ): Promise<SplitContentOutcome> {
    throwIfBookAnalysisAborted(options.signal);
    const ruleChapters = splitChaptersByRules(content);
    if (ruleChapters.length > 0) {
      return {
        drafts: ruleChapters,
        coverage: "full",
      };
    }

    const normalized = normalizeContent(content);
    if (normalized.length > MAX_LLM_CHAPTER_SPLIT_CHARS) {
      console.warn("[document-chapter] document exceeds single-pass AI chapter split limit; falling back to full single chapter", {
        documentVersionId: options.documentVersionId,
        charCount: normalized.length,
        limit: MAX_LLM_CHAPTER_SPLIT_CHARS,
      });
      return {
        drafts: buildSingleChapter(normalized),
        fallbackReason: "content_too_long",
        coverage: "full",
      };
    }

    const llmResult = await this.splitContentWithLlm(normalized, options);
    if (llmResult.drafts.length > 0) {
      return {
        drafts: llmResult.drafts,
        coverage: "full",
      };
    }
    return {
      drafts: buildSingleChapter(normalized),
      fallbackReason: llmResult.fallbackReason ?? "llm_empty_or_invalid",
      coverage: "full",
    };
  }

  private async splitContentWithLlm(
    normalizedContent: string,
    options: DocumentChapterEnsureOptions & { documentVersionId: string },
  ): Promise<{ drafts: ChapterDraft[]; fallbackReason?: DocumentChapterSplitFallbackReason }> {
    throwIfBookAnalysisAborted(options.signal);
    const timeoutMs = typeof options.timeoutMs === "number" && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
      ? Math.floor(options.timeoutMs)
      : getDocumentChapterSplitTimeoutMs();
    const isBookAnalysisScoped = Boolean(options.analysisId?.trim());

    const invokePrompt = () => runStructuredPrompt({
      asset: bookAnalysisChapterSplitPrompt,
      promptInput: {
        content: normalizedContent,
      },
      options: {
        ...(options.provider ? { provider: options.provider } : {}),
        ...(options.model ? { model: options.model } : {}),
        temperature: 0.1,
        maxTokens: 1600,
        timeoutMs,
        signal: options.signal,
        stage: isBookAnalysisScoped ? BOOK_ANALYSIS_STAGES.helperChapterSplit : KNOWLEDGE_CHAPTER_SPLIT_STAGE,
        entrypoint: isBookAnalysisScoped ? BOOK_ANALYSIS_ENTRYPOINTS.chapterSplit : KNOWLEDGE_CHAPTER_SPLIT_ENTRYPOINT,
        taskId: isBookAnalysisScoped ? options.analysisId! : options.documentVersionId,
        itemKey: options.documentVersionId,
      },
    });

    try {
      const result = isBookAnalysisScoped
        ? await runBookAnalysisTrackedScope(
            options.analysisId,
            BOOK_ANALYSIS_STAGES.helperChapterSplit,
            () => new BookAnalysisBudgetGuard(options.analysisId!).runWithReservation({
              estimatedTokens: estimateBookAnalysisCallReservationTokens({
                inputChars: normalizedContent.length,
                maxTokens: 1600,
                fallbackOutputTokens: 1600,
              }),
              allowLastSlotWhenIdle: true,
              signal: options.signal,
            }, async (scope) => {
              const promptResult = await invokePrompt();
              scope.reportUsage(promptResult.meta?.tokenUsage);
              throwIfBookAnalysisAborted(options.signal);
              return promptResult;
            }),
          )
        : await runWithLlmUsageTracking({
            stage: KNOWLEDGE_CHAPTER_SPLIT_STAGE,
            novelId: null,
            workflowTaskId: null,
            generationJobId: null,
            styleExtractionTaskId: null,
            directorTelemetry: false,
            directorRunId: null,
            directorNextRunId: null,
            directorStepIdempotencyKey: null,
            directorNodeKey: null,
            marketScanRunId: null,
            bookAnalysisId: null,
            outlineProjectId: null,
          }, invokePrompt);

      throwIfBookAnalysisAborted(options.signal);
      const validated = validateLlmChapters(normalizedContent, result.output?.chapters);
      if (validated.length === 0) {
        console.warn("[document-chapter] llm chapter split returned empty or incomplete chapters; falling back to single chapter", {
          documentVersionId: options.documentVersionId,
          analysisId: options.analysisId ?? null,
        });
        return { drafts: [], fallbackReason: "llm_empty_or_invalid" };
      }
      return { drafts: validated };
    } catch (error) {
      if (isAbortSignalOrError(error, options.signal)) {
        throw error;
      }
      if (error instanceof BookAnalysisBudgetExceededError) {
        console.warn("[document-chapter] llm chapter split skipped due to book analysis budget limit", {
          documentVersionId: options.documentVersionId,
          analysisId: options.analysisId ?? null,
          error: error.message,
        });
        return { drafts: [], fallbackReason: "budget_exceeded" };
      }
      console.warn("[document-chapter] llm chapter split failed; falling back to single chapter", {
        documentVersionId: options.documentVersionId,
        analysisId: options.analysisId ?? null,
        error: error instanceof Error ? error.message : String(error),
      });
      return { drafts: [], fallbackReason: "llm_unavailable" };
    }
  }
}
