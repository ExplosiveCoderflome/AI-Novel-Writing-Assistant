import type { LLMProvider } from "@ai-novel/shared/types/llm";
import { analysisSignal, isAnalysisAborted } from "../generation/lifecycle";
import { prisma } from "../../../db/prisma";
import { withSqliteRetry } from "../../../db/sqliteRetry";
import { isBuiltInProvider, PROVIDERS } from "../../../llm/providers";
import { sumTokenUsage, type LlmTokenUsageSnapshot } from "../../../llm/usageTracking";
import { AppError } from "../../../middleware/errorHandler";
import { runStructuredPrompt } from "../../../prompting/core/promptRunner";
import {
  bookAnalysisSourceNoteMergePrompt,
  bookAnalysisSourceNotePrompt,
} from "../../../prompting/prompts/bookAnalysis/bookAnalysis.prompts";
import { BookAnalysisBudgetGuard, type BookAnalysisBudgetRunScope } from "./bookAnalysis.budget";
import {
  MAX_NOTE_SPLIT_DEPTH,
  isOutputTruncated,
  mergeSplitSourceNotes,
  splitNoteSource,
  type NoteSource,
} from "./bookAnalysis.noteRecovery";
import { getBookAnalysisCacheSegmentVersion, getBookAnalysisNotesConcurrency } from "../shared/bookAnalysis.config";
import {
  BOOK_ANALYSIS_ENTRYPOINTS,
  BOOK_ANALYSIS_STAGES,
  buildBookAnalysisPromptOptions,
  estimateBookAnalysisCallReservationTokens,
  extractBookAnalysisErrorTokenUsage,
  isBookAnalysisRequestAborted,
  runBookAnalysisTrackedScope,
  throwIfBookAnalysisAborted,
} from "../shared/bookAnalysis.invocation";
import { DIRECT_MAX_SEGMENT_COUNT } from "../shared/bookAnalysis.constants";
import { runWithConcurrency } from "../infrastructure/bookAnalysis.concurrent";
import {
  formatCacheHitLabel,
  formatCacheLookupLabel,
  formatReduceProgressLabel,
  formatSegmentProgressLabel,
  getCacheHitProgress,
  getLoadingCacheProgress,
  getNotesStageProgress,
  getReduceStageProgress,
} from "../infrastructure/bookAnalysis.progress";
import type { BookAnalysisProgressUpdate, SourceNote, SourceNotesResult } from "../shared/bookAnalysis.types";
import {
  buildSourceSegments,
  compactExcerpt,
  getNotesMaxTokensCacheKey,
  getNotesMaxTokens,
  normalizeMaxTokens,
  normalizeTemperature,
  partitionNotesForHierarchicalMerge,
  renderNotesForPrompt,
  safeParseJSON,
  toEvidenceList,
  toStringList,
} from "../shared/bookAnalysis.utils";

interface GetOrBuildSourceNotesInput {
  analysisId?: string;
  documentVersionId: string;
  content: string;
  provider: LLMProvider;
  model?: string;
  temperature?: number;
  sectionMaxTokens?: number;
  sourceScopeKey?: string;
  signal?: AbortSignal;
  ensureNotCancelled?: () => Promise<void>;
  onProgress?: (update: BookAnalysisProgressUpdate) => Promise<void>;
}

interface NoteRequest {
  analysisId?: string;
  provider: LLMProvider;
  model?: string;
  temperature: number;
  maxTokens?: number;
  itemKey?: string;
  signal?: AbortSignal;
  reportFailureUsage?: BookAnalysisBudgetRunScope["reportUsage"];
  syncInFlightUsage?: BookAnalysisBudgetRunScope["syncInFlightUsage"];
}

function attachFailureTokenUsage(
  error: unknown,
  tokenUsage: LlmTokenUsageSnapshot | null,
  signal?: AbortSignal,
): void {
  if (!tokenUsage || !error || typeof error !== "object") {
    return;
  }
  // Never mutate shared AbortSignal.reason or abort errors; concurrent workers share the same instance.
  if (
    (signal !== undefined && error === signal.reason)
    || isBookAnalysisRequestAborted(error, signal)
    || isAnalysisAborted(error)
  ) {
    return;
  }
  const record = error as {
    tokenUsage?: LlmTokenUsageSnapshot | null;
    diagnostics?: { tokenUsage?: LlmTokenUsageSnapshot | null };
  };
  try {
    if (record.diagnostics && typeof record.diagnostics === "object") {
      record.diagnostics.tokenUsage = tokenUsage;
    }
  } catch {
    // Frozen provider diagnostics keep their original shape; the failure report still carries the total.
  }
  try {
    record.tokenUsage = tokenUsage;
  } catch {
    // Read-only error objects keep their original shape; the failure report still carries the total.
  }
}

export class BookAnalysisSourceCacheService {
  async getOrBuildSourceNotes(input: GetOrBuildSourceNotesInput): Promise<SourceNotesResult> {
    const { requestMaxTokens, ...cacheIdentity } = this.buildCacheIdentity(
      input.provider,
      input.model,
      input.temperature,
      input.sectionMaxTokens,
    );
    const identity = { documentVersionId: input.documentVersionId, ...cacheIdentity };
    const sourceScopeKey = input.sourceScopeKey?.trim() || "full";
    const segments = buildSourceSegments(input.content);
    if (segments.length === 0) {
      throw new AppError("Knowledge document version content is empty.", 400, { uiMessage: { key: "serviceErrors:knowledgeDocumentVersionContentIsEmpty" } });
    }
    const segmentKeys = segments.map((_, index) => `${sourceScopeKey}:note:${index + 1}`);

    await input.onProgress?.({
      stage: "loading_cache",
      progress: getLoadingCacheProgress(),
      itemKey: "source-notes-cache",
      itemLabel: formatCacheLookupLabel(),
    });

    const rows = await prisma.bookAnalysisSourceCache.findMany({
      where: {
        ...identity,
        sourceScopeKey: { in: [sourceScopeKey, ...segmentKeys] },
      },
      select: { sourceScopeKey: true, notesJson: true },
    });
    const cachedByScope = new Map(rows.map((row) => [row.sourceScopeKey, row.notesJson]));
    const aggregate = this.parseCachedNotes(cachedByScope.get(sourceScopeKey));
    const canReuseAggregate = aggregate.length === segments.length
      && aggregate.every((note, index) => note.sourceLabel === segments[index].label)
      && !this.isLegacyFallbackCache(aggregate, segments);
    const notes = canReuseAggregate ? [...aggregate] : segments.map((segment, index) => {
      const [note] = this.parseCachedNotes(cachedByScope.get(segmentKeys[index]));
      return note?.sourceLabel === segment.label ? note : null;
    });
    const missing = segments.flatMap((segment, index) => notes[index] ? [] : [{ segment, index }]);

    const willReduce = segments.length > DIRECT_MAX_SEGMENT_COUNT;
    const budget = input.analysisId ? new BookAnalysisBudgetGuard(input.analysisId) : null;

    if (missing.length === 0) {
      const rawNotes = notes.filter((note): note is SourceNote => note !== null);
      if (!willReduce) {
        await input.onProgress?.({
          stage: "preparing_notes",
          progress: getCacheHitProgress(),
          itemKey: "source-notes-cache-hit",
          itemLabel: formatCacheHitLabel(segments.length),
        });
        return {
          notes: rawNotes,
          segmentCount: segments.length,
          cacheHit: true,
        };
      }
      const reduced = await this.reduceSourceNotes({
        analysisId: input.analysisId,
        identity,
        sourceScopeKey,
        rawNotes,
        provider: input.provider,
        model: input.model,
        temperature: cacheIdentity.temperature,
        maxTokens: requestMaxTokens,
        budget,
        signal: input.signal,
        ensureNotCancelled: input.ensureNotCancelled,
        onProgress: input.onProgress,
      });
      return {
        notes: reduced.notes,
        segmentCount: segments.length,
        cacheHit: reduced.allCacheHit,
      };
    }

    let completedCount = segments.length - missing.length;
    const effectiveSignal = input.signal ?? analysisSignal();

    await runWithConcurrency(missing, getBookAnalysisNotesConcurrency(), async ({ segment, index }) => {
      throwIfBookAnalysisAborted(effectiveSignal);
      await input.ensureNotCancelled?.();
      await input.onProgress?.({
        stage: "preparing_notes",
        progress: getNotesStageProgress(completedCount, segments.length, willReduce),
        itemKey: `segment-${index + 1}`,
        itemLabel: formatSegmentProgressLabel(index + 1, segments.length, segment.label),
      });

      const key = { ...identity, sourceScopeKey: segmentKeys[index] };
      const executeSegment = async (scope?: BookAnalysisBudgetRunScope) => {
        const { note, tokenUsage } = await runBookAnalysisTrackedScope(
          input.analysisId,
          BOOK_ANALYSIS_STAGES.notes,
          () => this.buildSingleSourceNote({
            reportFailureUsage: scope?.reportUsage,
            syncInFlightUsage: scope?.syncInFlightUsage,
            analysisId: input.analysisId,
            provider: input.provider,
            model: input.model,
            temperature: cacheIdentity.temperature,
            maxTokens: requestMaxTokens,
            segment,
            itemKey: `segment-${index + 1}`,
            signal: effectiveSignal,
          }),
        );
        scope?.reportUsage(tokenUsage);
        throwIfBookAnalysisAborted(effectiveSignal);
        if (!note) {
          throw new AppError("AI 未返回可用的原文分析笔记，请检查模型配置后重试。", 502, { uiMessage: { key: "serviceErrors:aiReturnedNoUsableSourceNotesCheckTheModelSettings" } });
        }

        const notesJson = JSON.stringify([note]);
        const save = (db: Pick<typeof prisma, "bookAnalysisSourceCache">) => db.bookAnalysisSourceCache.upsert({
          where: { documentVersionId_sourceScopeKey_provider_model_temperature_notesMaxTokens_segmentVersion: key },
          create: { ...key, segmentCount: 1, notesJson },
          update: { segmentCount: 1, notesJson },
        });
        if (scope) {
          const recorded = await withSqliteRetry(() => prisma.$transaction(async (tx) => {
            await save(tx);
            return scope.settleInTransaction(tx, tokenUsage);
          }), { label: "book-analysis-source-note" });
          scope.markTransactionCommitted(recorded, tokenUsage);
        } else {
          await save(prisma);
        }
        return note;
      };

      const note = budget
        ? await budget.runWithReservation({
            estimatedTokens: estimateBookAnalysisCallReservationTokens({
              inputChars: segment.content.length,
              maxTokens: requestMaxTokens,
              fallbackOutputTokens: 2400,
            }),
            allowLastSlotWhenIdle: true,
            signal: effectiveSignal,
          }, executeSegment)
        : await executeSegment();

      notes[index] = note;
      completedCount += 1;
      await input.onProgress?.({
        stage: "preparing_notes",
        progress: getNotesStageProgress(completedCount, segments.length, willReduce),
        itemKey: `segment-${index + 1}`,
        itemLabel: formatSegmentProgressLabel(index + 1, segments.length, segment.label),
      });
    });

    const rawNotes = notes.filter((note): note is SourceNote => note !== null);
    if (willReduce) {
      const reduced = await this.reduceSourceNotes({
        analysisId: input.analysisId,
        identity,
        sourceScopeKey,
        rawNotes,
        provider: input.provider,
        model: input.model,
        temperature: cacheIdentity.temperature,
        maxTokens: requestMaxTokens,
        budget,
        signal: effectiveSignal,
        ensureNotCancelled: input.ensureNotCancelled,
        onProgress: input.onProgress,
      });
      return {
        notes: reduced.notes,
        segmentCount: segments.length,
        cacheHit: false,
      };
    }

    return {
      notes: rawNotes,
      segmentCount: segments.length,
      cacheHit: false,
    };
  }

  private async reduceSourceNotes(input: {
    analysisId?: string;
    identity: {
      documentVersionId: string;
      provider: LLMProvider;
      model: string;
      temperature: number;
      notesMaxTokens: number;
      segmentVersion: number;
    };
    sourceScopeKey: string;
    rawNotes: SourceNote[];
    provider: LLMProvider;
    model?: string;
    temperature: number;
    maxTokens?: number;
    budget: BookAnalysisBudgetGuard | null;
    signal?: AbortSignal;
    ensureNotCancelled?: () => Promise<void>;
    onProgress?: (update: BookAnalysisProgressUpdate) => Promise<void>;
  }): Promise<{ notes: SourceNote[]; allCacheHit: boolean }> {
    const partitioned = partitionNotesForHierarchicalMerge(input.rawNotes);
    if (!partitioned) {
      return { notes: input.rawNotes, allCacheHit: true };
    }
    const { first, middleGroups, last } = partitioned;
    const reduceKeys = middleGroups.map(
      (_, index) => `${input.sourceScopeKey}:reduce:l1:${middleGroups.length}:${index + 1}`,
    );
    const multiNoteGroupIndices = middleGroups
      .map((group, index) => (group.notes.length > 1 ? index : -1))
      .filter((index) => index >= 0);

    const cachedRows = multiNoteGroupIndices.length > 0
      ? await prisma.bookAnalysisSourceCache.findMany({
        where: {
          ...input.identity,
          sourceScopeKey: { in: multiNoteGroupIndices.map((index) => reduceKeys[index]) },
        },
        select: { sourceScopeKey: true, notesJson: true },
      })
      : [];
    const cachedByScope = new Map(cachedRows.map((row) => [row.sourceScopeKey, row.notesJson]));

    const resolvedMiddle: Array<SourceNote | null> = middleGroups.map((group, index) => {
      if (group.notes.length === 1) {
        return group.notes[0];
      }
      const [cached] = this.parseCachedNotes(cachedByScope.get(reduceKeys[index]));
      return cached?.sourceLabel === group.stageLabel ? cached : null;
    });

    const missingGroups = middleGroups.flatMap((group, index) =>
      resolvedMiddle[index] ? [] : [{ group, index }],
    );

    if (missingGroups.length === 0) {
      await input.onProgress?.({
        stage: "reducing_notes",
        progress: getCacheHitProgress(),
        itemKey: "source-notes-reduce-cache-hit",
        itemLabel: formatCacheHitLabel(input.rawNotes.length),
      });
      return {
        notes: [first, ...resolvedMiddle.filter((note): note is SourceNote => note !== null), last],
        allCacheHit: true,
      };
    }

    const totalReduceTasks = multiNoteGroupIndices.length;
    let completedReduceCount = totalReduceTasks - missingGroups.length;
    const effectiveSignal = input.signal ?? analysisSignal();

    await runWithConcurrency(missingGroups, getBookAnalysisNotesConcurrency(), async ({ group, index }) => {
      throwIfBookAnalysisAborted(effectiveSignal);
      await input.ensureNotCancelled?.();
      await input.onProgress?.({
        stage: "reducing_notes",
        progress: getReduceStageProgress(completedReduceCount, totalReduceTasks),
        itemKey: `reduce-${index + 1}`,
        itemLabel: formatReduceProgressLabel(completedReduceCount + 1, totalReduceTasks, group.stageLabel),
      });

      const key = { ...input.identity, sourceScopeKey: reduceKeys[index] };
      const notesTextLength = renderNotesForPrompt(group.notes).length;
      const executeReduce = async (scope?: BookAnalysisBudgetRunScope) => {
        const { note, tokenUsage } = await runBookAnalysisTrackedScope(
          input.analysisId,
          BOOK_ANALYSIS_STAGES.notesMerge,
          () => this.buildMergedStageNote({
            reportFailureUsage: scope?.reportUsage,
            syncInFlightUsage: scope?.syncInFlightUsage,
            analysisId: input.analysisId,
            provider: input.provider,
            model: input.model,
            temperature: input.temperature,
            maxTokens: input.maxTokens,
            stageLabel: group.stageLabel,
            notes: group.notes,
            itemKey: `reduce-${index + 1}`,
            signal: effectiveSignal,
          }),
        );
        scope?.reportUsage(tokenUsage);
        throwIfBookAnalysisAborted(effectiveSignal);
        if (!note) {
          throw new AppError("AI 未返回可用的阶段归并笔记，请检查模型配置后重试。", 502, { uiMessage: { key: "serviceErrors:aiReturnedNoUsableConsolidatedNotesCheckTheModelSettings" } });
        }

        const notesJson = JSON.stringify([note]);
        const save = (db: Pick<typeof prisma, "bookAnalysisSourceCache">) => db.bookAnalysisSourceCache.upsert({
          where: { documentVersionId_sourceScopeKey_provider_model_temperature_notesMaxTokens_segmentVersion: key },
          create: { ...key, segmentCount: group.notes.length, notesJson },
          update: { segmentCount: group.notes.length, notesJson },
        });
        if (scope) {
          const recorded = await withSqliteRetry(() => prisma.$transaction(async (tx) => {
            await save(tx);
            return scope.settleInTransaction(tx, tokenUsage);
          }), { label: "book-analysis-stage-note-merge" });
          scope.markTransactionCommitted(recorded, tokenUsage);
        } else {
          await save(prisma);
        }
        return note;
      };

      const note = input.budget
        ? await input.budget.runWithReservation({
            estimatedTokens: estimateBookAnalysisCallReservationTokens({
              inputChars: notesTextLength,
              maxTokens: input.maxTokens,
              fallbackOutputTokens: 2600,
            }),
            allowLastSlotWhenIdle: true,
            signal: effectiveSignal,
          }, executeReduce)
        : await executeReduce();

      resolvedMiddle[index] = note;
      completedReduceCount += 1;
      await input.onProgress?.({
        stage: "reducing_notes",
        progress: getReduceStageProgress(completedReduceCount, totalReduceTasks),
        itemKey: `reduce-${index + 1}`,
        itemLabel: formatReduceProgressLabel(completedReduceCount, totalReduceTasks, group.stageLabel),
      });
    });

    return {
      notes: [first, ...resolvedMiddle.filter((note): note is SourceNote => note !== null), last],
      allCacheHit: false,
    };
  }

  private buildCacheIdentity(
    provider: LLMProvider,
    requestedModel: string | undefined,
    temperature: number | undefined,
    sectionMaxTokens: number | undefined,
  ) {
    const normalizedSectionMaxTokens = normalizeMaxTokens(sectionMaxTokens);
    const requestMaxTokens = getNotesMaxTokens(normalizedSectionMaxTokens);
    const resolvedModel = requestedModel?.trim()
      || (isBuiltInProvider(provider) ? PROVIDERS[provider].defaultModel : "");
    if (!resolvedModel) {
      throw new AppError("Custom provider requires an explicit model for book analysis.", 400, { uiMessage: { key: "serviceErrors:customProviderRequiresAnExplicitModelForBookAnalysis" } });
    }
    return {
      provider,
      model: resolvedModel,
      temperature: normalizeTemperature(temperature),
      notesMaxTokens: getNotesMaxTokensCacheKey(normalizedSectionMaxTokens),
      requestMaxTokens,
      segmentVersion: getBookAnalysisCacheSegmentVersion(),
    };
  }

  private parseCachedNotes(notesJson?: string): SourceNote[] {
    const parsed = safeParseJSON<SourceNote[] | null>(notesJson ?? null, null);
    if (!Array.isArray(parsed) || !parsed.every((note) => note && typeof note.sourceLabel === "string"
      && typeof note.summary === "string" && note.summary.trim()
      && [note.plotPoints, note.timelineEvents, note.characters, note.worldbuilding, note.themes,
        note.styleTechniques, note.marketHighlights, note.readerSignals, note.weaknessSignals, note.evidence]
        .every(Array.isArray))) {
      return [];
    }
    return parsed;
  }

  private isLegacyFallbackCache(
    notes: SourceNote[],
    segments: Array<{ label: string; content: string }>,
  ): boolean {
    if (notes.length !== segments.length || notes.length === 0) {
      return false;
    }
    return notes.every((note, index) => {
      const segment = segments[index];
      return note.sourceLabel === segment.label
        && note.summary === compactExcerpt(segment.content, 120)
        && note.plotPoints.length === 0
        && note.timelineEvents.length === 0
        && note.characters.length === 0
        && note.worldbuilding.length === 0
        && note.themes.length === 0
        && note.styleTechniques.length === 0
        && note.marketHighlights.length === 0
        && note.readerSignals.length === 0
        && note.weaknessSignals.length === 0
        && note.evidence.length === 0;
    });
  }

  private parseStructuredNoteOutput(
    record: Record<string, unknown>,
    sourceLabel: string,
  ): SourceNote | null {
    const summary = typeof record.summary === "string" ? record.summary.trim() : "";
    if (!summary) {
      return null;
    }
    return {
      sourceLabel,
      summary,
      plotPoints: toStringList(record.plotPoints),
      timelineEvents: toStringList(record.timelineEvents),
      characters: toStringList(record.characters),
      worldbuilding: toStringList(record.worldbuilding),
      themes: toStringList(record.themes),
      styleTechniques: toStringList(record.styleTechniques),
      marketHighlights: toStringList(record.marketHighlights),
      readerSignals: toStringList(record.readerSignals),
      weaknessSignals: toStringList(record.weaknessSignals),
      properNouns: toStringList(record.properNouns),
      openingHooks: toStringList(record.openingHooks),
      endingStates: toStringList(record.endingStates),
      ...(typeof record.tensionScore === "number" && Number.isFinite(record.tensionScore)
        ? { tensionScore: Math.max(1, Math.min(5, Math.round(record.tensionScore))) }
        : {}),
      ...(typeof record.emotionTone === "string" && record.emotionTone.trim()
        ? { emotionTone: record.emotionTone.trim() }
        : {}),
      ...(typeof record.payoffType === "string" && record.payoffType.trim()
        ? { payoffType: record.payoffType.trim() }
        : {}),
      foreshadowingPlanted: toStringList(record.foreshadowingPlanted),
      foreshadowingResolved: toStringList(record.foreshadowingResolved),
      evidence: toEvidenceList(record.evidence, sourceLabel),
    };
  }

  private buildSingleSourceNote(input: NoteRequest & { segment: { label: string; content: string } }) {
    return this.buildNoteWithRecovery(input, input.segment.label, input.segment.content);
  }

  private buildMergedStageNote(input: NoteRequest & { stageLabel: string; notes: SourceNote[] }) {
    return this.buildNoteWithRecovery(input, input.stageLabel, input.notes);
  }

  private async buildNoteWithRecovery(input: NoteRequest, label: string, source: NoteSource) {
    const signal = input.signal ?? analysisSignal();
    let tokenUsage: LlmTokenUsageSnapshot | null = null;

    const invoke = async (part: NoteSource, temperature: number) => {
      throwIfBookAnalysisAborted(signal);
      const single = typeof part === "string";
      const options = buildBookAnalysisPromptOptions({
        signal,
        provider: input.provider,
        model: input.model,
        temperature,
        maxTokens: input.maxTokens,
        timeoutKind: "notes",
        stage: single ? BOOK_ANALYSIS_STAGES.notes : BOOK_ANALYSIS_STAGES.notesMerge,
        entrypoint: single ? BOOK_ANALYSIS_ENTRYPOINTS.notesSegment : BOOK_ANALYSIS_ENTRYPOINTS.notesMerge,
        taskId: input.analysisId,
        itemKey: input.itemKey,
      });
      try {
        const result = single
          ? await runStructuredPrompt({
            asset: bookAnalysisSourceNotePrompt,
            promptInput: { segmentLabel: label, segmentContent: part },
            options,
          })
          : await runStructuredPrompt({
            asset: bookAnalysisSourceNoteMergePrompt,
            promptInput: { stageLabel: label, notesText: renderNotesForPrompt(part) },
            options,
          });
        tokenUsage = sumTokenUsage(tokenUsage, result.meta?.tokenUsage);
        return this.parseStructuredNoteOutput(result.output as Record<string, unknown>, label);
      } catch (error) {
        tokenUsage = sumTokenUsage(tokenUsage, extractBookAnalysisErrorTokenUsage(error));
        throw error;
      }
    };

    const visit = async (part: NoteSource, temperature: number, depth: number): Promise<SourceNote | null> => {
      try {
        return await invoke(part, temperature);
      } catch (error) {
        throwIfBookAnalysisAborted(signal);
        if (!isOutputTruncated(error)) {
          throw error;
        }
        await input.syncInFlightUsage?.(tokenUsage);
        const halves = depth < MAX_NOTE_SPLIT_DEPTH ? splitNoteSource(part) : null;
        if (!halves) {
          try {
            return await invoke(part, Math.min(temperature, 0.15));
          } catch (retryError) {
            throwIfBookAnalysisAborted(signal);
            throw isOutputTruncated(retryError) ? error : retryError;
          }
        }
        const notes: SourceNote[] = [];
        for (const half of halves) {
          throwIfBookAnalysisAborted(signal);
          const note = await visit(half, Math.min(temperature, 0.2), depth + 1);
          await input.syncInFlightUsage?.(tokenUsage);
          if (!note) {
            return null;
          }
          notes.push(note);
        }
        return mergeSplitSourceNotes(notes, label);
      }
    };

    try {
      const note = await visit(source, input.temperature, 0);
      throwIfBookAnalysisAborted(signal);
      return { note, tokenUsage };
    } catch (error) {
      // A failed second half must not hide the cost of the first half or earlier truncations.
      attachFailureTokenUsage(error, tokenUsage, signal);
      input.reportFailureUsage?.(tokenUsage);
      throw error;
    }
  }
}
