import type { BookAnalysisSectionKey, BookAnalysisStatus } from "@ai-novel/shared/types/bookAnalysis";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import { prisma } from "../../db/prisma";
import { BookAnalysisBudgetExceededError, BookAnalysisBudgetGuard } from "./caching/bookAnalysis.budget";
import { BookAnalysisSourceCacheService } from "./caching/bookAnalysis.cache";
import { isEmptySucceededBookAnalysisSection } from "./shared/bookAnalysis.status";
import { getBookAnalysisSectionConcurrency } from "./shared/bookAnalysis.config";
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
} from "./shared/bookAnalysis.utils";
import {
  claimAnalysisExecution,
  ensureNotCancelled,
  finalizeAnalysisStatus,
  isAnalysisAborted,
  isAnalysisCancelled,
  isAnalysisExecutionSuperseded,
  markCancelled,
  markFailed,
  markSucceeded,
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

function computeSingleSectionCompletionState(
  sectionStatuses: Array<{
    sectionKey: string;
    status: string;
    frozen: boolean;
    editedContent: string | null;
    aiContent: string | null;
    structuredDataJson: string | null;
  }>,
  previousStatus?: BookAnalysisStatus,
): {
  status: Exclude<BookAnalysisStatus, "queued" | "running" | "archived">;
  progress: number;
  lastError: string | null;
} {
  const activeSectionStatuses = sectionStatuses.filter((item) => !item.frozen);
  const hasFailedActiveSection = activeSectionStatuses.some((item) => item.status === "failed");
  const completedActiveSections = activeSectionStatuses.filter(
    (item) => item.status === "succeeded" && !isEmptySucceededBookAnalysisSection(item),
  );
  const allActiveComplete = activeSectionStatuses.length > 0
    && completedActiveSections.length === activeSectionStatuses.length;

  const status: Exclude<BookAnalysisStatus, "queued" | "running" | "archived"> = allActiveComplete
    ? "succeeded"
    : hasFailedActiveSection
      ? "failed"
      : previousStatus === "cancelled" || previousStatus === "draft"
        ? previousStatus
        : "failed";
  const progress = allActiveComplete
    ? 1
    : activeSectionStatuses.length > 0
      ? Number((completedActiveSections.length / activeSectionStatuses.length).toFixed(4))
      : 0;
  const lastError = allActiveComplete
    ? null
    : hasFailedActiveSection
      ? "部分小节生成失败，请重试失败小节或补跑未完成小节。"
      : status === "cancelled" || status === "draft"
        ? null
        : "仍有未完成小节，可点击补跑未完成小节继续生成。";

  return { status, progress, lastError };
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
        const finalized = await markSucceeded(analysisId, analysis.summary);
        if (!finalized) {
          await reconcileUnownedFinalize(analysisId);
        }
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
        );

        let completedSections = 0;
        const errors: string[] = [];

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
              await budgetGuard.assertCanDispatch();
              const generated = await this.sectionWriter.generateSection(
                "overview",
                notes,
                provider,
                model,
                temperature,
                maxTokens,
                {
                  userFocusInstruction: analysis.userFocusInstruction,
                  sectionFocusInstruction: overviewSection.focusInstruction,
                },
              );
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
              await budgetGuard.onSectionFinished(generated.tokenUsage);
            } catch (error) {
              if (isAnalysisAborted(error) || error instanceof BookAnalysisBudgetExceededError) {
                throw error;
              }
              overviewContext = null;
              errors.push(`${overviewSection.title}: ${error instanceof Error ? error.message : "Unknown error"}`);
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
            await budgetGuard.assertCanDispatch();
            const generated = await this.sectionWriter.generateSection(
              sectionKey,
              notes,
              provider,
              model,
              temperature,
              maxTokens,
              {
                overviewContext,
                userFocusInstruction: analysis.userFocusInstruction,
                sectionFocusInstruction: section.focusInstruction,
              },
            );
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
            await budgetGuard.onSectionFinished(generated.tokenUsage);
          } catch (error) {
            if (isAnalysisAborted(error) || error instanceof BookAnalysisBudgetExceededError) {
              throw error;
            }
            errors.push(`${section.title}: ${error instanceof Error ? error.message : "Unknown error"}`);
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
        const finalized = await finalizeAnalysisStatus(analysisId, {
          status: errors.length > 0 ? "failed" : "succeeded",
          progress: 1,
          lastError: errors.length > 0 ? errors.join(" | ") : null,
        });
        if (!finalized) {
          await reconcileUnownedFinalize(analysisId);
        }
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
        const overview = analysis.sections.find((item) => item.sectionKey === "overview");
        const completion = computeSingleSectionCompletionState(analysis.sections, effectivePreviousStatus);
        const finalized = await finalizeAnalysisStatus(analysisId, {
          status: completion.status,
          progress: completion.progress,
          ...(sectionKey === "overview" && overview && !overview.frozen
            ? { summary: buildAnalysisSummaryFromContent(getEffectiveContent(overview)) }
            : {}),
          lastError: completion.lastError,
        });
        if (!finalized) {
          await reconcileUnownedFinalize(analysisId);
        }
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

          await budgetGuard.assertCanDispatch();
          const generated = await this.sectionWriter.generateSection(
            sectionKey,
            notes,
            provider,
            model,
            temperature,
            maxTokens,
            {
              overviewContext,
              userFocusInstruction: analysis.userFocusInstruction,
              sectionFocusInstruction: section.focusInstruction,
            },
          );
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
          await budgetGuard.onSectionFinished(generated.tokenUsage);
        }

        const sectionStatuses = await prisma.bookAnalysisSection.findMany({
          where: { analysisId },
          select: {
            sectionKey: true,
            status: true,
            frozen: true,
            editedContent: true,
            aiContent: true,
            structuredDataJson: true,
          },
        });
        const overview = sectionStatuses.find((item) => item.sectionKey === "overview");
        const completion = computeSingleSectionCompletionState(sectionStatuses, effectivePreviousStatus);

        await ensureNotCancelled(analysisId);
        const finalized = await finalizeAnalysisStatus(analysisId, {
          status: completion.status,
          progress: completion.progress,
          ...(sectionKey === "overview" && overview && !overview.frozen
            ? { summary: buildAnalysisSummaryFromContent(getEffectiveContent(overview)) }
            : {}),
          lastError: completion.lastError,
        });
        if (!finalized) {
          await reconcileUnownedFinalize(analysisId);
        }
      } catch (error) {
        if (isAnalysisExecutionSuperseded(error)) {
          return;
        }
        if (isAnalysisCancelled(error)) {
          await markCancelled(analysisId);
          return;
        }
        if (error instanceof BookAnalysisBudgetExceededError) {
          const failed = await markFailed(analysisId, error.message);
          if (!failed) {
            await reconcileUnownedFinalize(analysisId);
          }
          return;
        }
        try {
          await writeOwnedSectionUpdate(analysisId, sectionKey, {
            status: "failed",
          });
        } catch (writeError) {
          if (isAnalysisExecutionSuperseded(writeError)) {
            return;
          }
          if (isAnalysisCancelled(writeError)) {
            await markCancelled(analysisId);
            return;
          }
        }
        const failed = await markFailed(analysisId, error instanceof Error ? error.message : "Section regeneration failed.");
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
