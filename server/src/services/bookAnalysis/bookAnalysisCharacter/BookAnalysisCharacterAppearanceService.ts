import { randomUUID } from "node:crypto";
import type {
  BookAnalysisCharacterAppearance,
  BookAnalysisCharacterAppearanceScanInput,
  BookAnalysisCharacterAppearanceScanJob,
  BookAnalysisCharacterEvidenceItem,
} from "@ai-novel/shared/types/bookAnalysisCharacter";
import type { CharacterProfile } from "@ai-novel/shared/types/characterProfile";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import { runStructuredPrompt } from "../../../prompting/core/promptRunner";
import {
  bookAnalysisCharacterAppearanceConsolidatePrompt,
  bookAnalysisCharacterAppearanceSnapshotPrompt,
} from "../../../prompting/prompts/bookAnalysis/bookAnalysisCharacter.prompts";
import { DocumentChapterService } from "../../knowledge/DocumentChapterService";
import { BookAnalysisBudgetGuard } from "../caching/bookAnalysis.budget";
import { BookAnalysisSourceCacheService } from "../caching/bookAnalysis.cache";
import { buildBookAnalysisSourceScope } from "../generation/sourceScope";
import { runWithConcurrency } from "../infrastructure/bookAnalysis.concurrent";
import {
  getBookAnalysisAppearanceChapterConcurrency,
  getBookAnalysisAppearanceScanConcurrency,
} from "../shared/bookAnalysis.config";
import {
  BOOK_ANALYSIS_ENTRYPOINTS,
  BOOK_ANALYSIS_STAGES,
  BookAnalysisRequestAbortedError,
  buildBookAnalysisPromptOptions,
  estimateBookAnalysisCallReservationTokens,
  isBookAnalysisRequestAborted,
  runBookAnalysisTrackedScope,
  throwIfBookAnalysisAborted,
} from "../shared/bookAnalysis.invocation";
import type { SourceNote } from "../shared/bookAnalysis.types";
import {
  normalizeMaxTokens,
  normalizeTemperature,
  renderNotesForPrompt,
} from "../shared/bookAnalysis.utils";
import {
  normalizeProfile,
  parseJsonObject,
  serializeAppearance,
} from "./BookAnalysisCharacterSerializers";

type AppearancePromptRunner = typeof runStructuredPrompt;

interface AppearanceContext {
  documentId: string;
  documentVersionId: string;
  documentContent: string;
  provider: LLMProvider;
  model?: string;
  temperature: number;
  maxTokens?: number;
  notes: SourceNote[];
  sourceStartChapterIndex?: number | null;
  sourceEndChapterIndex?: number | null;
}

interface ChapterSlice {
  chapterIndex: number;
  title: string;
  content: string;
}

type AppearanceScanJobRow = Omit<BookAnalysisCharacterAppearanceScanJob, "createdAt" | "startedAt" | "finishedAt" | "updatedAt"> & {
  createdAt: Date;
  startedAt?: Date | null;
  finishedAt?: Date | null;
  updatedAt: Date;
};

function serializeScanJob(job: AppearanceScanJobRow): BookAnalysisCharacterAppearanceScanJob {
  return {
    ...job,
    createdAt: job.createdAt.toISOString(),
    startedAt: job.startedAt?.toISOString() ?? null,
    finishedAt: job.finishedAt?.toISOString() ?? null,
    updatedAt: job.updatedAt.toISOString(),
  };
}

function normalizeErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message.slice(0, 1000) : "Unknown appearance scan error.";
}

interface AppearanceCandidateTerm {
  text: string;
  category?: string | null;
  confidence?: number | null;
  stability?: string | null;
  evidence?: unknown[];
}

function readCandidateTerms(value: unknown): AppearanceCandidateTerm[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const seen = new Set<string>();
  const terms: AppearanceCandidateTerm[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      continue;
    }
    const row = item as Record<string, unknown>;
    const text = typeof row.text === "string" ? row.text.trim() : "";
    if (!text || text.length > 80 || seen.has(text)) {
      continue;
    }
    seen.add(text);
    const confidence = typeof row.confidence === "number" && Number.isFinite(row.confidence)
      ? Math.max(0, Math.min(1, row.confidence))
      : null;
    terms.push({
      text,
      category: typeof row.category === "string" && row.category.trim() ? row.category.trim().slice(0, 40) : null,
      confidence,
      stability: typeof row.stability === "string" && row.stability.trim() ? row.stability.trim().slice(0, 40) : null,
      evidence: Array.isArray(row.evidence) ? row.evidence : [],
    });
  }
  return terms.slice(0, 12);
}

export class BookAnalysisCharacterAppearanceService {
  private readonly scanJobs = new Map<string, AppearanceScanJobRow>();
  private readonly scanJobControllers = new Map<string, AbortController>();
  private readonly scanQueue: string[] = [];
  private readonly activeScanKeys = new Set<string>();
  private activeScanCount = 0;

  constructor(
    private readonly sourceCache = new BookAnalysisSourceCacheService(),
    private readonly chapterService = new DocumentChapterService(),
    private readonly promptRunner: AppearancePromptRunner = runStructuredPrompt,
  ) {}

  async getAppearance(analysisId: string, characterId: string): Promise<BookAnalysisCharacterAppearance | null> {
    await this.assertCharacterExists(analysisId, characterId);
    const row = await prisma.bookAnalysisCharacterAppearance.findUnique({
      where: { characterId },
      include: {
        snapshots: {
          include: { images: { include: { imageAsset: true } } },
          orderBy: [{ chapterIndex: "asc" }],
        },
      },
    });
    return serializeAppearance(row);
  }

  async enqueueAppearanceScan(
    analysisId: string,
    characterId: string,
    input: BookAnalysisCharacterAppearanceScanInput,
  ): Promise<BookAnalysisCharacterAppearanceScanJob> {
    const targetPercent = Math.max(0, Math.min(100, Math.round(input.targetPercent)));
    await this.assertAnalysisWritable(analysisId);
    await this.assertCharacterExists(analysisId, characterId);
    const activeJob = this.findActiveScanJob(analysisId, characterId);
    if (activeJob) {
      return serializeScanJob(activeJob);
    }

    const now = new Date();
    const job: AppearanceScanJobRow = {
      jobId: randomUUID(),
      analysisId,
      characterId,
      targetPercent,
      status: "queued",
      error: null,
      createdAt: now,
      startedAt: null,
      finishedAt: null,
      updatedAt: now,
    };
    this.scanJobs.set(job.jobId, job);
    this.scanQueue.push(job.jobId);
    this.scheduleScanJobs();
    return serializeScanJob(job);
  }

  getAppearanceScanJob(jobId: string): BookAnalysisCharacterAppearanceScanJob | null {
    const job = this.scanJobs.get(jobId);
    return job ? serializeScanJob(job) : null;
  }

  cancelAppearanceScanJob(
    analysisId: string,
    characterId: string,
    jobId: string,
  ): BookAnalysisCharacterAppearanceScanJob | null {
    const job = this.scanJobs.get(jobId);
    if (!job || job.analysisId !== analysisId || job.characterId !== characterId) {
      return null;
    }
    if (job.status === "succeeded" || job.status === "failed" || job.status === "cancelled") {
      return serializeScanJob(job);
    }
    const now = new Date();
    Object.assign(job, {
      status: "cancelled" as const,
      finishedAt: now,
      updatedAt: now,
      error: null,
    });
    const queueIndex = this.scanQueue.indexOf(jobId);
    if (queueIndex >= 0) {
      this.scanQueue.splice(queueIndex, 1);
    }
    const controller = this.scanJobControllers.get(jobId);
    if (controller && !controller.signal.aborted) {
      controller.abort(new BookAnalysisRequestAbortedError("角色外貌扫描已取消。"));
    }
    return serializeScanJob(job);
  }

  cancelJobsForAnalysis(analysisId: string): void {
    for (const job of this.scanJobs.values()) {
      if (job.analysisId === analysisId && (job.status === "queued" || job.status === "running")) {
        this.cancelAppearanceScanJob(job.analysisId, job.characterId, job.jobId);
      }
    }
  }

  async scanAppearance(
    analysisId: string,
    characterId: string,
    input: BookAnalysisCharacterAppearanceScanInput,
    options: { signal?: AbortSignal; taskId?: string } = {},
  ): Promise<BookAnalysisCharacterAppearance> {
    throwIfBookAnalysisAborted(options.signal);
    const targetPercent = Math.max(0, Math.min(100, Math.round(input.targetPercent)));
    await this.assertAnalysisWritable(analysisId);
    const context = await this.buildContext(analysisId, options.signal);
    throwIfBookAnalysisAborted(options.signal);
    const character = await prisma.bookAnalysisCharacter.findFirst({
      where: { id: characterId, analysisId },
    });
    if (!character) {
      throw new AppError("Book analysis character not found.", 404, { uiMessage: { key: "serviceErrors:bookAnalysisCharacterNotFound" } });
    }

    const profile = normalizeProfile(parseJsonObject(character.profileJson) ?? {}, character.name, character.role);
    const chapters = await this.buildChapterSlices(context);
    throwIfBookAnalysisAborted(options.signal);
    const targetCount = Math.min(chapters.length, Math.ceil(chapters.length * targetPercent / 100));
    const appearanceRow = await prisma.bookAnalysisCharacterAppearance.upsert({
      where: { characterId },
      create: {
        characterId,
        coveragePercent: chapters.length === 0 ? 0 : Math.round((await this.countSnapshots(characterId)) / chapters.length * 100),
      },
      update: {},
    });

    const existingSnapshots = await prisma.bookAnalysisCharacterAppearanceSnapshot.findMany({
      where: { characterId },
      orderBy: [{ chapterIndex: "asc" }],
    });
    const existingChapterIndexes = new Set(existingSnapshots.map((snapshot) => snapshot.chapterIndex));
    const chaptersToScan = this.pickChaptersToReachTarget(chapters, existingChapterIndexes, targetCount);
    const budgetGuard = new BookAnalysisBudgetGuard(analysisId);

    const characterNotesText = this.pickCharacterNotesText(context.notes, character.name);

    await runWithConcurrency(chaptersToScan, getBookAnalysisAppearanceChapterConcurrency(), async (chapter) => {
      throwIfBookAnalysisAborted(options.signal);
      const current = await prisma.bookAnalysisCharacterAppearanceSnapshot.findUnique({
        where: {
          characterId_chapterIndex: {
            characterId,
            chapterIndex: chapter.chapterIndex,
          },
        },
      });
      if (current?.manuallyEdited) {
        return;
      }
      const result = await runBookAnalysisTrackedScope(
        analysisId,
        BOOK_ANALYSIS_STAGES.helperAppearanceScan,
        () => budgetGuard.runWithReservation({
          estimatedTokens: estimateBookAnalysisCallReservationTokens({
            inputChars: chapter.content.length + characterNotesText.length,
            maxTokens: context.maxTokens,
            fallbackOutputTokens: 1800,
          }),
          allowLastSlotWhenIdle: true,
          signal: options.signal,
        }, async (scope) => {
          const promptResult = await this.promptRunner({
            asset: bookAnalysisCharacterAppearanceSnapshotPrompt,
            promptInput: {
              character: {
                name: character.name,
                role: character.role,
                profile: { ...profile },
              },
              chapter,
              notesText: characterNotesText,
            },
            options: buildBookAnalysisPromptOptions({
              provider: context.provider,
              model: context.model,
              temperature: context.temperature,
              maxTokens: context.maxTokens,
              signal: options.signal,
              timeoutKind: "helper",
              stage: BOOK_ANALYSIS_STAGES.helperAppearanceScan,
              entrypoint: BOOK_ANALYSIS_ENTRYPOINTS.appearanceScan,
              taskId: options.taskId ?? analysisId,
              itemKey: `chapter-${chapter.chapterIndex}`,
            }),
          });
          scope.reportUsage(promptResult.meta?.tokenUsage);
          throwIfBookAnalysisAborted(options.signal);
          return promptResult;
        }),
      );
      throwIfBookAnalysisAborted(options.signal);
      const snapshotEvidence = this.normalizeSnapshotEvidence(result.output.evidence, chapter.chapterIndex);
      const snapshotRow = await prisma.bookAnalysisCharacterAppearanceSnapshot.upsert({
        where: {
          characterId_chapterIndex: {
            characterId,
            chapterIndex: chapter.chapterIndex,
          },
        },
        create: {
          appearanceId: appearanceRow.id,
          characterId,
          chapterIndex: chapter.chapterIndex,
          chapterTitle: chapter.title,
          appearanceJson: JSON.stringify(result.output.appearance ?? {}),
          evidenceJson: JSON.stringify(snapshotEvidence),
          summaryCaption: result.output.summaryCaption?.trim() || null,
          contextSceneRefsJson: JSON.stringify(result.output.contextSceneRefs ?? []),
        },
        update: {
          chapterTitle: chapter.title,
          appearanceJson: JSON.stringify(result.output.appearance ?? {}),
          evidenceJson: JSON.stringify(snapshotEvidence),
          summaryCaption: result.output.summaryCaption?.trim() || null,
          contextSceneRefsJson: JSON.stringify(result.output.contextSceneRefs ?? []),
        },
      });
      await this.persistCandidateTerms({
        characterId,
        snapshotId: snapshotRow.id,
        chapterIndex: chapter.chapterIndex,
        terms: readCandidateTerms(result.output.candidateTerms),
      });
    });

    throwIfBookAnalysisAborted(options.signal);
    await this.consolidateAppearance(analysisId, context, characterId, profile, chapters.length, budgetGuard, options);
    const row = await this.getAppearance(analysisId, characterId);
    if (!row) {
      throw new AppError("Book analysis character appearance not found after scan.", 500, { uiMessage: { key: "serviceErrors:bookAnalysisCharacterAppearanceNotFoundAfterScan" } });
    }
    return row;
  }

  private async consolidateAppearance(
    analysisId: string,
    context: AppearanceContext,
    characterId: string,
    profile: CharacterProfile,
    totalChapterCount: number,
    budgetGuard: BookAnalysisBudgetGuard,
    options: { signal?: AbortSignal; taskId?: string } = {},
  ): Promise<void> {
    throwIfBookAnalysisAborted(options.signal);
    const snapshots = await prisma.bookAnalysisCharacterAppearanceSnapshot.findMany({
      where: { characterId },
      orderBy: [{ chapterIndex: "asc" }],
    });
    const character = await prisma.bookAnalysisCharacter.findUnique({
      where: { id: characterId },
    });
    if (!character) {
      throw new AppError("Book analysis character not found.", 404, { uiMessage: { key: "serviceErrors:bookAnalysisCharacterNotFound" } });
    }
    const snapshotsText = snapshots.map((snapshot) => [
      `第 ${snapshot.chapterIndex + 1} 章 ${snapshot.chapterTitle ?? ""}`,
      snapshot.summaryCaption ? `摘要：${snapshot.summaryCaption}` : "",
      snapshot.appearanceJson ? `结构：${snapshot.appearanceJson}` : "",
    ].filter(Boolean).join("\n")).join("\n\n");
    const result = await runBookAnalysisTrackedScope(
      analysisId,
      BOOK_ANALYSIS_STAGES.helperAppearanceConsolidate,
      () => budgetGuard.runWithReservation({
        estimatedTokens: estimateBookAnalysisCallReservationTokens({
          inputChars: snapshotsText.length,
          maxTokens: context.maxTokens,
          fallbackOutputTokens: 2000,
        }),
        allowLastSlotWhenIdle: true,
        signal: options.signal,
      }, async (scope) => {
        const promptResult = await this.promptRunner({
          asset: bookAnalysisCharacterAppearanceConsolidatePrompt,
          promptInput: {
            character: {
              name: character.name,
              role: character.role,
              profile: { ...profile },
            },
            snapshotsText: snapshotsText || "暂无章节快照。",
          },
          options: buildBookAnalysisPromptOptions({
            provider: context.provider,
            model: context.model,
            temperature: context.temperature,
            maxTokens: context.maxTokens,
            signal: options.signal,
            timeoutKind: "helper",
            stage: BOOK_ANALYSIS_STAGES.helperAppearanceConsolidate,
            entrypoint: BOOK_ANALYSIS_ENTRYPOINTS.appearanceConsolidate,
            taskId: options.taskId ?? analysisId,
            itemKey: characterId,
          }),
        });
        scope.reportUsage(promptResult.meta?.tokenUsage);
        throwIfBookAnalysisAborted(options.signal);
        return promptResult;
      }),
    );
    throwIfBookAnalysisAborted(options.signal);
    const lastIndexedChapterIndex = snapshots.length > 0
      ? Math.max(...snapshots.map((snapshot) => snapshot.chapterIndex))
      : null;
    await prisma.bookAnalysisCharacterAppearance.update({
      where: { characterId },
      data: {
        coveragePercent: totalChapterCount === 0 ? 0 : Math.min(100, Math.round(snapshots.length / totalChapterCount * 100)),
        consolidatedAppearanceJson: JSON.stringify(result.output.consolidatedAppearance ?? {}),
        variantPolicyJson: JSON.stringify(result.output.variantPolicy ?? {}),
        lastIndexedChapterIndex,
      },
    });
  }

  private pickCharacterNotesText(notes: SourceNote[], characterName: string): string {
    const trimmedName = characterName.trim();
    if (!trimmedName) {
      return "";
    }
    const relevant = notes.filter((note) =>
      Array.isArray(note.characters)
      && note.characters.some((item) => typeof item === "string" && item.includes(trimmedName)),
    );
    if (relevant.length === 0) {
      return "";
    }
    return renderNotesForPrompt(relevant, "character_system");
  }

  private normalizeSnapshotEvidence(value: unknown, chapterIndex: number): Array<Record<string, unknown>> {
    if (!Array.isArray(value)) {
      return [];
    }
    return value
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object" && !Array.isArray(item))
      .map((item) => {
        const { sourceType: _sourceType, chunkId: _chunkId, noteSegmentId: _noteSegmentId, dimension: _dimension, ...rest } = item;
        return {
          ...rest,
          chapterIndex: typeof rest.chapterIndex === "number" ? rest.chapterIndex : chapterIndex,
        };
      });
  }

  private normalizeTermEvidence(value: unknown, chapterIndex: number): BookAnalysisCharacterEvidenceItem[] {
    if (!Array.isArray(value)) {
      return [];
    }
    return value
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object" && !Array.isArray(item))
      .map((item): BookAnalysisCharacterEvidenceItem => {
        const { sourceType: _sourceType, chunkId: _chunkId, noteSegmentId: _noteSegmentId, dimension: _dimension, ...rest } = item;
        const excerpt = typeof rest.excerpt === "string" && rest.excerpt.trim() ? rest.excerpt.trim() : "章节外貌证据";
        return {
          ...rest,
          label: typeof rest.label === "string" && rest.label.trim() ? rest.label.trim() : "外貌词条证据",
          excerpt,
          sourceLabel: typeof rest.sourceLabel === "string" && rest.sourceLabel.trim()
            ? rest.sourceLabel.trim()
            : `第 ${chapterIndex + 1} 章`,
          chapterIndex: typeof rest.chapterIndex === "number" ? rest.chapterIndex : chapterIndex,
          sourceType: "chapter_chunk",
        };
      });
  }

  private async persistCandidateTerms(input: {
    characterId: string;
    snapshotId: string;
    chapterIndex: number;
    terms: AppearanceCandidateTerm[];
  }): Promise<void> {
    for (const term of input.terms) {
      const evidence = this.normalizeTermEvidence(term.evidence, input.chapterIndex);
      const existing = await prisma.bookAnalysisCharacterAppearanceTerm.findUnique({
        where: {
          snapshotId_text: {
            snapshotId: input.snapshotId,
            text: term.text,
          },
        },
      });
      if (!existing) {
        await prisma.bookAnalysisCharacterAppearanceTerm.create({
          data: {
            characterId: input.characterId,
            snapshotId: input.snapshotId,
            chapterIndex: input.chapterIndex,
            text: term.text,
            category: term.category ?? null,
            confidence: term.confidence ?? null,
            stability: term.stability ?? null,
            evidenceJson: JSON.stringify(evidence),
            status: "pending",
          },
        });
        continue;
      }
      if (existing.status === "pending" || existing.status === "accepted") {
        await prisma.bookAnalysisCharacterAppearanceTerm.update({
          where: { id: existing.id },
          data: {
            category: term.category ?? null,
            confidence: term.confidence ?? null,
            stability: term.stability ?? null,
            evidenceJson: JSON.stringify(evidence),
          },
        });
      }
    }
  }

  private findActiveScanJob(analysisId: string, characterId: string): AppearanceScanJobRow | null {
    for (const job of this.scanJobs.values()) {
      if (
        job.analysisId === analysisId
        && job.characterId === characterId
        && (job.status === "queued" || job.status === "running")
      ) {
        return job;
      }
    }
    return null;
  }

  private scheduleScanJobs(): void {
    while (this.activeScanCount < getBookAnalysisAppearanceScanConcurrency()) {
      const jobId = this.scanQueue.shift();
      if (!jobId) {
        return;
      }
      const job = this.scanJobs.get(jobId);
      if (!job || job.status !== "queued") {
        continue;
      }
      const scanKey = `${job.analysisId}:${job.characterId}`;
      if (this.activeScanKeys.has(scanKey)) {
        this.scanQueue.push(jobId);
        return;
      }
      this.activeScanCount += 1;
      this.activeScanKeys.add(scanKey);
      void this.runScanJob(job, scanKey).finally(() => {
        this.activeScanCount = Math.max(0, this.activeScanCount - 1);
        this.activeScanKeys.delete(scanKey);
        this.scheduleScanJobs();
      });
    }
  }

  private async runScanJob(job: AppearanceScanJobRow, scanKey: string): Promise<void> {
    const isJobCancelled = (): boolean => job.status === "cancelled";
    if (isJobCancelled()) {
      return;
    }
    const controller = new AbortController();
    this.scanJobControllers.set(job.jobId, controller);
    const startedAt = new Date();
    Object.assign(job, {
      status: "running" as const,
      startedAt,
      updatedAt: startedAt,
      error: null,
    });
    try {
      await this.scanAppearance(
        job.analysisId,
        job.characterId,
        { targetPercent: job.targetPercent },
        { signal: controller.signal, taskId: job.jobId },
      );
      if (isJobCancelled() || controller.signal.aborted) {
        const finishedAt = new Date();
        Object.assign(job, {
          status: "cancelled" as const,
          finishedAt: job.finishedAt ?? finishedAt,
          updatedAt: finishedAt,
          error: null,
        });
        return;
      }
      const finishedAt = new Date();
      Object.assign(job, {
        status: "succeeded" as const,
        finishedAt,
        updatedAt: finishedAt,
        error: null,
      });
    } catch (error) {
      const finishedAt = new Date();
      if (isJobCancelled() || isBookAnalysisRequestAborted(error, controller.signal)) {
        Object.assign(job, {
          status: "cancelled" as const,
          finishedAt: job.finishedAt ?? finishedAt,
          updatedAt: finishedAt,
          error: null,
        });
        return;
      }
      Object.assign(job, {
        status: "failed" as const,
        finishedAt,
        updatedAt: finishedAt,
        error: normalizeErrorMessage(error),
      });
      console.error("[book-analysis.character.appearance] scan job failed", {
        jobId: job.jobId,
        scanKey,
        error,
      });
    } finally {
      this.scanJobControllers.delete(job.jobId);
    }
  }

  private async buildContext(analysisId: string, signal?: AbortSignal): Promise<AppearanceContext> {
    throwIfBookAnalysisAborted(signal);
    const analysis = await prisma.bookAnalysis.findUnique({
      where: { id: analysisId },
      include: { documentVersion: true },
    });
    if (!analysis) {
      throw new AppError("Book analysis not found.", 404, { uiMessage: { key: "serviceErrors:bookAnalysisNotFound2" } });
    }
    if (analysis.status === "archived") {
      throw new AppError("Archived book analysis cannot scan character appearance.", 400, { uiMessage: { key: "serviceErrors:archivedBookAnalysisCannotScanCharacterAppearance" } });
    }
    const provider = (analysis.provider as LLMProvider | null) ?? "deepseek";
    const model = analysis.model ?? undefined;
    const temperature = normalizeTemperature(analysis.temperature);
    const maxTokens = normalizeMaxTokens(analysis.maxTokens);
    const sourceScope = buildBookAnalysisSourceScope(analysis);
    const notesResult = await this.sourceCache.getOrBuildSourceNotes({
      analysisId,
      documentVersionId: analysis.documentVersionId,
      content: sourceScope.content,
      provider,
      model,
      temperature,
      sectionMaxTokens: maxTokens,
      sourceScopeKey: sourceScope.sourceScopeKey,
      signal,
    });
    return {
      documentId: analysis.documentId,
      documentVersionId: analysis.documentVersionId,
      documentContent: analysis.documentVersion.content,
      provider,
      model,
      temperature,
      maxTokens,
      notes: notesResult.notes,
      sourceStartChapterIndex: analysis.sourceStartChapterIndex,
      sourceEndChapterIndex: analysis.sourceEndChapterIndex,
    };
  }

  private async buildChapterSlices(context: AppearanceContext): Promise<ChapterSlice[]> {
    const { chapters } = await this.chapterService.ensureChaptersForVersion(
      context.documentVersionId,
      context.documentId,
    );
    return chapters
      .filter((chapter) =>
        (context.sourceStartChapterIndex == null || chapter.chapterIndex >= context.sourceStartChapterIndex)
        && (context.sourceEndChapterIndex == null || chapter.chapterIndex <= context.sourceEndChapterIndex),
      )
      .map((chapter) => ({
        chapterIndex: chapter.chapterIndex,
        title: chapter.title,
        content: context.documentContent.slice(chapter.startOffset, chapter.endOffset).slice(0, 24_000),
      }));
  }

  private pickChaptersToReachTarget(
    chapters: ChapterSlice[],
    existingChapterIndexes: Set<number>,
    targetCount: number,
  ): ChapterSlice[] {
    if (targetCount <= existingChapterIndexes.size) {
      return [];
    }
    if (targetCount >= chapters.length) {
      return chapters.filter((chapter) => !existingChapterIndexes.has(chapter.chapterIndex));
    }
    const desired = new Set<number>();
    const denominator = Math.max(1, targetCount - 1);
    for (let index = 0; index < targetCount; index += 1) {
      const selected = chapters[Math.round(index * (chapters.length - 1) / denominator)];
      if (selected) {
        desired.add(selected.chapterIndex);
      }
    }
    return chapters.filter((chapter) =>
      desired.has(chapter.chapterIndex) && !existingChapterIndexes.has(chapter.chapterIndex),
    );
  }

  private async countSnapshots(characterId: string): Promise<number> {
    return prisma.bookAnalysisCharacterAppearanceSnapshot.count({ where: { characterId } });
  }

  private async assertAnalysisWritable(analysisId: string): Promise<void> {
    const analysis = await prisma.bookAnalysis.findUnique({
      where: { id: analysisId },
      select: { status: true },
    });
    if (!analysis) {
      throw new AppError("Book analysis not found.", 404, { uiMessage: { key: "serviceErrors:bookAnalysisNotFound2" } });
    }
    if (analysis.status === "archived") {
      throw new AppError("Archived book analysis cannot be edited.", 400, { uiMessage: { key: "serviceErrors:archivedBookAnalysisCannotBeEdited" } });
    }
  }

  private async assertCharacterExists(analysisId: string, characterId: string): Promise<void> {
    const exists = await prisma.bookAnalysisCharacter.count({
      where: { id: characterId, analysisId },
    });
    if (!exists) {
      throw new AppError("Book analysis character not found.", 404, { uiMessage: { key: "serviceErrors:bookAnalysisCharacterNotFound" } });
    }
  }
}

export const bookAnalysisCharacterAppearanceService = new BookAnalysisCharacterAppearanceService();

