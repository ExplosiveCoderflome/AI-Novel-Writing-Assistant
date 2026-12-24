import type { BookAnalysisSectionKey, BookAnalysisStatus } from "@ai-novel/shared/types/bookAnalysis";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import { prisma } from "../../db/prisma";
import { BookAnalysisBudgetExceededError, BookAnalysisBudgetGuard } from "./caching/bookAnalysis.budget";
import { BookAnalysisSourceCacheService } from "./caching/bookAnalysis.cache";
import { isEmptySucceededBookAnalysisSection } from "./shared/bookAnalysis.status";
import { getBookAnalysisSectionConcurrency } from "./shared/bookAnalysis.config";
import {
  BOOK_ANALYSIS_ENTRYPOINTS,
  BOOK_ANALYSIS_STAGES,
  estimateBookAnalysisCallReservationTokens,
  runBookAnalysisTrackedScope,
} from "./shared/bookAnalysis.invocation";
import { encodeSingleSectionScope, parseSingleSectionScope } from "./shared/bookAnalysis.taskScope";
import { runWithConcurrency } from "./infrastructure/bookAnalysis.concurrent";
import {
  formatSectionProgressLabel,
  getSectionStageProgress,
} from "./infrastructure/bookAnalysis.progress";
import { BookAnalysisSectionWriter } from "./writing/bookAnalysis.sectionWriter";
import {
  bindEvidenceToDocumentChapters,
  DocumentChapterService,
} from "../knowledge/DocumentChapterService";
import type {
  BookAnalysisOverviewContext,
  BookAnalysisProgressUpdate,
  SectionGenerationResult,
  SourceNote,
} from "./shared/bookAnalysis.types";
import {
  buildAnalysisSummaryFromContent,
  encodeEvidence,
  encodeNormalizationWarnings,
  encodeStructuredData,
  getEffectiveContent,
  normalizeMaxTokens,
  normalizeTemperature,
  renderNotesForPrompt,
  selectNotesForBookAnalysisSection,
} from "./shared/bookAnalysis.utils";
import {
  analysisSignal,
  claimAnalysisExecution,
  ensureNotCancelled,
  finalizeAnalysisFromSections,
  type SectionFailure,
  isAnalysisAborted,
  isAnalysisCancelled,
  isAnalysisExecutionSuperseded,
  markCancelled,
  markFailed,
  nextAnalysisRunStartedAt,
  reconcileUnownedFinalize,
  updateAnalysisProgress,
  withAnalysisHeartbeat,
  writeOwnedSectionUpdate,
} from "./generation/lifecycle";
import { buildBookAnalysisSourceScope } from "./generation/sourceScope";
import {
  buildOverviewContext,
  buildOverviewContextFromSection,
} from "./generation/overviewContext";
import { getDocumentChaptersSafely } from "./generation/documentChapters";
import { optimizeSectionPreview as runOptimizeSectionPreview } from "./generation/optimizeSectionPreview";

const OVERVIEW_SECTION_PROGRESS_SHARE = 0.25;

function getOverviewProgressEnd(totalSections: number): number {
  const sectionStart = getSectionStageProgress(0, totalSections);
  return Number((sectionStart + (1 - sectionStart) * OVERVIEW_SECTION_PROGRESS_SHARE).toFixed(4));
}

function getRemainingSectionProgress(completed: number, total: number, startProgress: number): number {
  if (total <= 0) {
    return startProgress;
  }
  return Number((startProgress + (1 - startProgress) * (completed / total)).toFixed(4));
}

function assertReadableSectionResult(result: SectionGenerationResult): void {
  if (!result.markdown.trim()) {
    throw new Error("AI 未返回可展示的拆书正文，请检查模型配置后重试。");
  }
}

export class BookAnalysisGenerationService {
  constructor(
    private readonly sourceCacheService = new BookAnalysisSourceCacheService(),
    private readonly sectionWriter = new BookAnalysisSectionWriter(),
    private readonly documentChapterService = new DocumentChapterService(),
  ) {}

  async runFullAnalysis(
    analysisId: string,
    options: { expectedQueuedRunAt?: Date } = {},
  ): Promise<void> {
    const analysis = await prisma.bookAnalysis.findUnique({
      where: { id: analysisId },
      include: {
        documentVersion: true,
        sections: {
          orderBy: [{ sortOrder: "asc" }],
        },
      },
    });
    if (
      !analysis
      || analysis.status === "running"
      || analysis.status === "archived"
      || analysis.status === "cancelled"
      || analysis.pendingManualRecovery
    ) {
      return;
    }
    // A dequeued full task must never hijack an analysis whose persisted scope is a single-section task
    // or whose queue generation token has moved on.
    if (parseSingleSectionScope(analysis.currentItemKey)) {
      return;
    }
    if (
      options.expectedQueuedRunAt
      && (!(analysis.lastRunAt instanceof Date) || analysis.lastRunAt.getTime() !== options.expectedQueuedRunAt.getTime())
    ) {
      return;
    }
    if (analysis.cancelRequestedAt) {
      await markCancelled(analysisId, analysis.progress);
      return;
    }

    const activeSections = analysis.sections.filter((section) => !section.frozen
      && (section.status !== "succeeded" || isEmptySucceededBookAnalysisSection(section)));
    const expectedLastRunAt = options.expectedQueuedRunAt ?? analysis.lastRunAt;
    const runStartedAt = nextAnalysisRunStartedAt(analysis.lastRunAt);
    const claimed = await claimAnalysisExecution(
      analysisId,
      analysis.status,
      runStartedAt,
      activeSections.length === 0 ? 1 : 0,
      { expectedLastRunAt },
    );
    if (!claimed) {
      return;
    }

    if (activeSections.length === 0) {
      await withAnalysisHeartbeat(analysisId, async () => {
        await finalizeAnalysisFromSections(analysisId);
      }, { runStartedAt });
      return;
    }

    const provider = (analysis.provider as LLMProvider | null) ?? "deepseek";
    const model = analysis.model ?? undefined;
    const temperature = normalizeTemperature(analysis.temperature);
    const maxTokens = normalizeMaxTokens(analysis.maxTokens);
    const sourceScope = buildBookAnalysisSourceScope(analysis);
    const budgetGuard = new BookAnalysisBudgetGuard(analysisId);

    await withAnalysisHeartbeat(analysisId, async () => {
      try {
        const notes = await this.getSourceNotes({
          analysisId,
          documentVersionId: analysis.documentVersionId,
          content: sourceScope.content,
          provider,
          model,
          temperature,
          sectionMaxTokens: maxTokens,
          sourceScopeKey: sourceScope.sourceScopeKey,
        });
        await ensureNotCancelled(analysisId);
        const documentChapters = await getDocumentChaptersSafely(
          this.documentChapterService,
          analysis.documentVersionId,
          analysis.documentVersion.content,
          { analysisId },
        );

        let completedSections = 0;
        const failures: SectionFailure[] = [];

        const overviewSection = activeSections.find((section) => section.sectionKey === "overview");
        const remainingSections = overviewSection
          ? activeSections.filter((section) => section.sectionKey !== "overview")
          : activeSections;
        const overviewProgressEnd = overviewSection
          ? getOverviewProgressEnd(activeSections.length)
          : getSectionStageProgress(0, activeSections.length);
        const savedOverview = analysis.sections.find((section) => section.sectionKey === "overview");
        let overviewContext: BookAnalysisOverviewContext | null = overviewSection
          ? null
          : buildOverviewContextFromSection(savedOverview);

        if (overviewSection) {
          await ensureNotCancelled(analysisId);
          await updateAnalysisProgress(analysisId, {
            stage: "generating_overview",
            progress: getSectionStageProgress(0, activeSections.length),
            itemKey: overviewSection.sectionKey,
            itemLabel: formatSectionProgressLabel(1, activeSections.length, overviewSection.title),
          });

          const startedOverview = await writeOwnedSectionUpdate(analysisId, "overview", {
            status: "running",
          });

          if (!startedOverview.frozenSkipped) {
            try {
              const overviewNotesChars = renderNotesForPrompt(
                selectNotesForBookAnalysisSection("overview", notes),
                "overview",
              ).length;
              await runBookAnalysisTrackedScope(
                analysisId,
                BOOK_ANALYSIS_STAGES.section,
                () => budgetGuard.runWithReservation({
                  estimatedTokens: estimateBookAnalysisCallReservationTokens({
                    inputChars: overviewNotesChars,
                    maxTokens,
                    fallbackOutputTokens: 3200,
                  }),
                  allowLastSlotWhenIdle: true,
                  signal: analysisSignal(),
                }, async (scope) => {
                  const generated = await this.sectionWriter.generateSection(
                    "overview",
                    notes,
                    provider,
                    model,
                    temperature,
                    maxTokens,
                    {
                      analysisId,
                      signal: analysisSignal(),
                      entrypoint: BOOK_ANALYSIS_ENTRYPOINTS.sectionGenerate,
                      userFocusInstruction: analysis.userFocusInstruction,
                      sectionFocusInstruction: overviewSection.focusInstruction,
                    },
                  );
                  scope.reportUsage(generated.tokenUsage);
                  await ensureNotCancelled(analysisId);
                  assertReadableSectionResult(generated);
                  const evidence = bindEvidenceToDocumentChapters(
                    generated.evidence,
                    documentChapters,
                    analysis.documentVersion.content,
                  );
                  const savedOverviewResult = await writeOwnedSectionUpdate(
                    analysisId,
                    "overview",
                    {
                      status: "succeeded",
                      aiContent: generated.markdown,
                      structuredDataJson: encodeStructuredData(generated.structuredData),
                      normalizationWarningsJson: encodeNormalizationWarnings(generated.normalizationWarnings),
                      evidenceJson: encodeEvidence(evidence),
                    },
                    {
                      buildOverviewSummary: (editedContent) => buildAnalysisSummaryFromContent(getEffectiveContent({
                        aiContent: generated.markdown,
                        editedContent,
                      })),
                    },
                  );

                  if (!savedOverviewResult.frozenSkipped) {
                    overviewContext = buildOverviewContext(generated, savedOverviewResult.editedContent ?? null);
                  }
                }),
              );
            } catch (error) {
              if (isAnalysisAborted(error) || error instanceof BookAnalysisBudgetExceededError) {
                throw error;
              }
              overviewContext = null;
              failures.push({ sectionKey: "overview", message: `${overviewSection.title}: ${error instanceof Error ? error.message : "Unknown error"}` });
              await writeOwnedSectionUpdate(analysisId, "overview", {
                status: "failed",
              });
            } finally {
              completedSections += 1;
              await updateAnalysisProgress(analysisId, {
                stage: "generating_overview",
                progress: overviewProgressEnd,
                itemKey: overviewSection.sectionKey,
                itemLabel: formatSectionProgressLabel(1, activeSections.length, overviewSection.title),
              });
            }
          } else {
            completedSections += 1;
            overviewContext = buildOverviewContextFromSection(savedOverview);
          }

          await ensureNotCancelled(analysisId);
        }

        let completedRemainingSections = 0;
        await runWithConcurrency(remainingSections, getBookAnalysisSectionConcurrency(), async (section) => {
          const sectionKey = section.sectionKey as BookAnalysisSectionKey;
          const sectionIndex = activeSections.findIndex((item) => item.sectionKey === section.sectionKey);
          const displayIndex = sectionIndex >= 0 ? sectionIndex + 1 : completedSections + 1;
          await ensureNotCancelled(analysisId);
          await updateAnalysisProgress(analysisId, {
            stage: "generating_sections",
            progress: overviewSection
              ? getRemainingSectionProgress(completedRemainingSections, remainingSections.length, overviewProgressEnd)
              : getSectionStageProgress(completedSections, activeSections.length),
            itemKey: section.sectionKey,
            itemLabel: formatSectionProgressLabel(displayIndex, activeSections.length, section.title),
          });

          const startedSection = await writeOwnedSectionUpdate(analysisId, sectionKey, {
            status: "running",
          });
          if (startedSection.frozenSkipped) {
            completedSections += 1;
            completedRemainingSections += 1;
            return;
          }

          try {
            const sectionNotesChars = renderNotesForPrompt(
              selectNotesForBookAnalysisSection(sectionKey, notes),
              sectionKey,
            ).length;
            await runBookAnalysisTrackedScope(
              analysisId,
              BOOK_ANALYSIS_STAGES.section,
              () => budgetGuard.runWithReservation({
                estimatedTokens: estimateBookAnalysisCallReservationTokens({
                  inputChars: sectionNotesChars,
                  maxTokens,
                  fallbackOutputTokens: 3200,
                }),
                allowLastSlotWhenIdle: true,
                signal: analysisSignal(),
              }, async (scope) => {
                const generated = await this.sectionWriter.generateSection(
                  sectionKey,
                  notes,
                  provider,
                  model,
                  temperature,
                  maxTokens,
                  {
                    analysisId,
                    signal: analysisSignal(),
                    entrypoint: BOOK_ANALYSIS_ENTRYPOINTS.sectionGenerate,
                    overviewContext,
                    userFocusInstruction: analysis.userFocusInstruction,
                    sectionFocusInstruction: section.focusInstruction,
                  },
                );
                scope.reportUsage(generated.tokenUsage);
                await ensureNotCancelled(analysisId);
                assertReadableSectionResult(generated);
                const evidence = bindEvidenceToDocumentChapters(
                  generated.evidence,
                  documentChapters,
                  analysis.documentVersion.content,
                );

                await writeOwnedSectionUpdate(analysisId, sectionKey, {
                  status: "succeeded",
                  aiContent: generated.markdown,
                  structuredDataJson: encodeStructuredData(generated.structuredData),
                  normalizationWarningsJson: encodeNormalizationWarnings(generated.normalizationWarnings),
                  evidenceJson: encodeEvidence(evidence),
                });
              }),
            );
          } catch (error) {
            if (isAnalysisAborted(error) || error instanceof BookAnalysisBudgetExceededError) {
              throw error;
            }
            failures.push({ sectionKey, message: `${section.title}: ${error instanceof Error ? error.message : "Unknown error"}` });
            await writeOwnedSectionUpdate(analysisId, sectionKey, {
              status: "failed",
            });
          } finally {
            completedSections += 1;
            completedRemainingSections += 1;
            await updateAnalysisProgress(analysisId, {
              stage: "generating_sections",
              progress: overviewSection
                ? getRemainingSectionProgress(completedRemainingSections, remainingSections.length, overviewProgressEnd)
                : getSectionStageProgress(completedSections, activeSections.length),
              itemKey: section.sectionKey,
              itemLabel: formatSectionProgressLabel(displayIndex, activeSections.length, section.title),
            });
          }
        });

        await ensureNotCancelled(analysisId);
        await finalizeAnalysisFromSections(analysisId, { failures });
      } catch (error) {
        if (isAnalysisExecutionSuperseded(error)) {
          return;
        }
        if (isAnalysisCancelled(error)) {
          await markCancelled(analysisId);
          return;
        }
        const failed = await markFailed(analysisId, error instanceof Error ? error.message : "Book analysis failed.");
        if (!failed) {
          await reconcileUnownedFinalize(analysisId);
        }
      }
    }, { runStartedAt });
  }

  async runSingleSection(
    analysisId: string,
    sectionKey: BookAnalysisSectionKey,
    options: { previousStatus?: BookAnalysisStatus; recovery?: boolean; expectedQueuedRunAt?: Date } = {},
  ): Promise<void> {
    const analysis = await prisma.bookAnalysis.findUnique({
      where: { id: analysisId },
      include: {
        documentVersion: true,
        sections: true,
      },
    });
    if (
      !analysis
      || analysis.status === "running"
      || analysis.status === "archived"
      || analysis.status === "cancelled"
      || analysis.pendingManualRecovery
    ) {
      return;
    }
    const persistedScope = parseSingleSectionScope(analysis.currentItemKey);
    // Reject stale single-section tasks whose target section or queue generation no longer matches.
    if (persistedScope && persistedScope.sectionKey !== sectionKey) {
      return;
    }
    if (options.expectedQueuedRunAt) {
      if (
        !(analysis.lastRunAt instanceof Date)
        || analysis.lastRunAt.getTime() !== options.expectedQueuedRunAt.getTime()
        || persistedScope?.sectionKey !== sectionKey
      ) {
        return;
      }
    }
    const section = analysis.sections.find((item) => item.sectionKey === sectionKey);
    if (!section) {
      return;
    }
    if (analysis.cancelRequestedAt) {
      await markCancelled(analysisId, analysis.progress);
      return;
    }

    const effectivePreviousStatus = options.previousStatus
      ?? (persistedScope?.sectionKey === sectionKey ? persistedScope.previousStatus : undefined);
    const completionOptions = { previousStatus: effectivePreviousStatus, refreshOverview: sectionKey === "overview" };
    const singleSectionScopeKey = encodeSingleSectionScope(sectionKey, effectivePreviousStatus);
    const expectedLastRunAt = options.expectedQueuedRunAt ?? analysis.lastRunAt;
    const runStartedAt = nextAnalysisRunStartedAt(analysis.lastRunAt);
    const hasCompletedReadableResult = Boolean(options.recovery)
      && !section.frozen
      && section.status === "succeeded"
      && !isEmptySucceededBookAnalysisSection(section);

    // If the target section was frozen while queued, or already persisted a valid result before
    // a crash/timeout recovery, finalize the parent analysis without invoking the model again.
    if (section.frozen || hasCompletedReadableResult) {
      const claimedShortCircuit = await claimAnalysisExecution(
        analysisId,
        analysis.status,
        runStartedAt,
        analysis.progress,
        {
          expectedLastRunAt,
          currentItemKey: singleSectionScopeKey,
          currentItemLabel: section.title,
        },
      );
      if (!claimedShortCircuit) {
        return;
      }
      await withAnalysisHeartbeat(analysisId, async () => {
        await finalizeAnalysisFromSections(analysisId, completionOptions);
      }, { runStartedAt });
      return;
    }

    const provider = (analysis.provider as LLMProvider | null) ?? "deepseek";
    const model = analysis.model ?? undefined;
    const temperature = normalizeTemperature(analysis.temperature);
    const maxTokens = normalizeMaxTokens(analysis.maxTokens);
    const sourceScope = buildBookAnalysisSourceScope(analysis);
    const budgetGuard = new BookAnalysisBudgetGuard(analysisId);
    const claimed = await claimAnalysisExecution(
      analysisId,
      analysis.status,
      runStartedAt,
      0,
      {
        expectedLastRunAt,
        currentItemKey: singleSectionScopeKey,
        currentItemLabel: section.title,
      },
    );
    if (!claimed) {
      return;
    }

    await withAnalysisHeartbeat(analysisId, async () => {
      let sectionSettled = false;
      try {
        const notes = await this.getSourceNotes({
          analysisId,
          documentVersionId: analysis.documentVersionId,
          content: sourceScope.content,
          provider,
          model,
          temperature,
          sectionMaxTokens: maxTokens,
          sourceScopeKey: sourceScope.sourceScopeKey,
          preserveItemKey: singleSectionScopeKey,
        });
        await ensureNotCancelled(analysisId);
        const documentChapters = await getDocumentChaptersSafely(
          this.documentChapterService,
          analysis.documentVersionId,
          analysis.documentVersion.content,
          { analysisId },
        );

        await ensureNotCancelled(analysisId);
        await updateAnalysisProgress(analysisId, {
          stage: "generating_sections",
          progress: getSectionStageProgress(0, 1),
          itemKey: singleSectionScopeKey,
          itemLabel: formatSectionProgressLabel(1, 1, section.title),
        });

        const startedSection = await writeOwnedSectionUpdate(analysisId, sectionKey, {
          status: "running",
        });

        if (!startedSection.frozenSkipped) {
          const overviewContext = sectionKey === "overview"
            ? null
            : buildOverviewContextFromSection(analysis.sections.find((item) => item.sectionKey === "overview"));
          const sectionNotesChars = renderNotesForPrompt(
            selectNotesForBookAnalysisSection(sectionKey, notes),
            sectionKey,
          ).length;

          await runBookAnalysisTrackedScope(
            analysisId,
            BOOK_ANALYSIS_STAGES.section,
            () => budgetGuard.runWithReservation({
              estimatedTokens: estimateBookAnalysisCallReservationTokens({
                inputChars: sectionNotesChars,
                maxTokens,
                fallbackOutputTokens: 3200,
              }),
              allowLastSlotWhenIdle: true,
              signal: analysisSignal(),
            }, async (scope) => {
              const generated = await this.sectionWriter.generateSection(
                sectionKey,
                notes,
                provider,
                model,
                temperature,
                maxTokens,
                {
                  analysisId,
                  signal: analysisSignal(),
                  entrypoint: BOOK_ANALYSIS_ENTRYPOINTS.sectionRegenerate,
                  overviewContext,
                  userFocusInstruction: analysis.userFocusInstruction,
                  sectionFocusInstruction: section.focusInstruction,
                },
              );
              scope.reportUsage(generated.tokenUsage);
              await ensureNotCancelled(analysisId);
              assertReadableSectionResult(generated);
              const evidence = bindEvidenceToDocumentChapters(
                generated.evidence,
                documentChapters,
                analysis.documentVersion.content,
              );

              await writeOwnedSectionUpdate(analysisId, sectionKey, {
                status: "succeeded",
                aiContent: generated.markdown,
                structuredDataJson: encodeStructuredData(generated.structuredData),
                normalizationWarningsJson: encodeNormalizationWarnings(generated.normalizationWarnings),
                evidenceJson: encodeEvidence(evidence),
              });
              sectionSettled = true;
            }),
          );
        } else {
          sectionSettled = true;
        }

        await ensureNotCancelled(analysisId);
        await finalizeAnalysisFromSections(analysisId, completionOptions);
      } catch (error) {
        if (isAnalysisExecutionSuperseded(error)) {
          return;
        }
        if (isAnalysisCancelled(error)) {
          await markCancelled(analysisId);
          return;
        }
        const message = error instanceof Error ? error.message : "Section regeneration failed.";
        if (!sectionSettled && !(error instanceof BookAnalysisBudgetExceededError)) {
          try {
            await writeOwnedSectionUpdate(analysisId, sectionKey, { status: "failed" });
            await finalizeAnalysisFromSections(analysisId, {
              ...completionOptions,
              failures: [{ sectionKey, message }],
            });
            return;
          } catch (writeError) {
            if (isAnalysisExecutionSuperseded(writeError)) return;
            if (isAnalysisCancelled(writeError)) {
              await markCancelled(analysisId);
              return;
            }
            console.warn("[book-analysis] Failed to settle section", analysisId, sectionKey);
          }
        }
        const failed = await markFailed(analysisId, message);
        if (!failed) {
          await reconcileUnownedFinalize(analysisId);
        }
      }
    }, { runStartedAt });
  }

  async optimizeSectionPreview(input: {
    analysisId: string;
    sectionKey: BookAnalysisSectionKey;
    currentDraft: string;
    instruction: string;
    signal?: AbortSignal;
  }): Promise<string> {
    return runOptimizeSectionPreview({
      sourceCacheService: this.sourceCacheService,
      sectionWriter: this.sectionWriter,
    }, input);
  }

  private async getSourceNotes(input: {
    analysisId: string;
    documentVersionId: string;
    content: string;
    provider: LLMProvider;
    model?: string;
    temperature?: number;
    sectionMaxTokens?: number;
    sourceScopeKey?: string;
    preserveItemKey?: string;
  }): Promise<SourceNote[]> {
    const { preserveItemKey, ...cacheInput } = input;
    const result = await this.sourceCacheService.getOrBuildSourceNotes({
      ...cacheInput,
      ensureNotCancelled: () => ensureNotCancelled(input.analysisId),
      onProgress: (update: BookAnalysisProgressUpdate) => updateAnalysisProgress(
        input.analysisId,
        preserveItemKey ? { ...update, itemKey: preserveItemKey } : update,
      ),
    });
    return result.notes;
  }
}
