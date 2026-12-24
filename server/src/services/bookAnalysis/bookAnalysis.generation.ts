import type { BookAnalysisSectionKey, BookAnalysisStatus } from "@ai-novel/shared/types/bookAnalysis";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import { prisma } from "../../db/prisma";
import { BookAnalysisBudgetExceededError, BookAnalysisBudgetGuard } from "./caching/bookAnalysis.budget";
import { BookAnalysisSourceCacheService } from "./caching/bookAnalysis.cache";
import { isEmptySucceededBookAnalysisSection } from "./shared/bookAnalysis.status";
import { getBookAnalysisSectionConcurrency } from "./shared/bookAnalysis.config";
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
  updateAnalysisProgress,
  updateAnalysisSummaryIfOwned,
  withAnalysisHeartbeat,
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

  async runFullAnalysis(analysisId: string): Promise<void> {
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
      || analysis.status === "archived"
      || analysis.status === "cancelled"
      || analysis.pendingManualRecovery
    ) {
      return;
    }
    if (analysis.cancelRequestedAt) {
      await markCancelled(analysisId, analysis.progress);
      return;
    }

    const activeSections = analysis.sections.filter((section) => !section.frozen
      && (section.status !== "succeeded" || isEmptySucceededBookAnalysisSection(section)));
    const runStartedAt = nextAnalysisRunStartedAt(analysis.lastRunAt);
    const claimed = await claimAnalysisExecution(
      analysisId,
      analysis.status,
      runStartedAt,
      activeSections.length === 0 ? 1 : 0,
    );
    if (!claimed) {
      return;
    }

    if (activeSections.length === 0) {
      await withAnalysisHeartbeat(analysisId, async () => {
        await markSucceeded(analysisId, analysis.summary);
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

          await prisma.bookAnalysisSection.update({
            where: {
              analysisId_sectionKey: {
                analysisId,
                sectionKey: overviewSection.sectionKey,
              },
            },
            data: {
              status: "running",
            },
          });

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
            const savedSection = await prisma.bookAnalysisSection.update({
              where: {
                analysisId_sectionKey: {
                  analysisId,
                  sectionKey: overviewSection.sectionKey,
                },
              },
              data: {
                status: "succeeded",
                aiContent: generated.markdown,
                structuredDataJson: encodeStructuredData(generated.structuredData),
                normalizationWarningsJson: encodeNormalizationWarnings(generated.normalizationWarnings),
                evidenceJson: encodeEvidence(evidence),
              },
            });

            overviewContext = buildOverviewContext(generated, savedSection.editedContent);
            await updateAnalysisSummaryIfOwned(
              analysisId,
              buildAnalysisSummaryFromContent(getEffectiveContent({
                aiContent: generated.markdown,
                editedContent: savedSection.editedContent,
              })),
            );
            await budgetGuard.onSectionFinished(generated.tokenUsage);
          } catch (error) {
            if (isAnalysisAborted(error) || error instanceof BookAnalysisBudgetExceededError) {
              throw error;
            }
            overviewContext = null;
            errors.push(`${overviewSection.title}: ${error instanceof Error ? error.message : "Unknown error"}`);
            await ensureNotCancelled(analysisId);
            await prisma.bookAnalysisSection.update({
              where: {
                analysisId_sectionKey: {
                  analysisId,
                  sectionKey: overviewSection.sectionKey,
                },
              },
              data: {
                status: "failed",
              },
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

          await ensureNotCancelled(analysisId);
        }

        let completedRemainingSections = 0;
        await runWithConcurrency(remainingSections, getBookAnalysisSectionConcurrency(), async (section) => {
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

          await prisma.bookAnalysisSection.update({
            where: {
              analysisId_sectionKey: {
                analysisId,
                sectionKey: section.sectionKey,
              },
            },
            data: {
              status: "running",
            },
          });

          try {
            await budgetGuard.assertCanDispatch();
            const generated = await this.sectionWriter.generateSection(
              section.sectionKey as BookAnalysisSectionKey,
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

            await prisma.bookAnalysisSection.update({
              where: {
                analysisId_sectionKey: {
                  analysisId,
                  sectionKey: section.sectionKey,
                },
              },
              data: {
                status: "succeeded",
                aiContent: generated.markdown,
                structuredDataJson: encodeStructuredData(generated.structuredData),
                normalizationWarningsJson: encodeNormalizationWarnings(generated.normalizationWarnings),
                evidenceJson: encodeEvidence(evidence),
              },
            });
            await budgetGuard.onSectionFinished(generated.tokenUsage);

          } catch (error) {
            if (isAnalysisAborted(error) || error instanceof BookAnalysisBudgetExceededError) {
              throw error;
            }
            errors.push(`${section.title}: ${error instanceof Error ? error.message : "Unknown error"}`);
            await ensureNotCancelled(analysisId);
            await prisma.bookAnalysisSection.update({
              where: {
                analysisId_sectionKey: {
                  analysisId,
                  sectionKey: section.sectionKey,
                },
              },
              data: {
                status: "failed",
              },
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
        await finalizeAnalysisStatus(analysisId, {
          status: errors.length > 0 ? "failed" : "succeeded",
          progress: 1,
          lastError: errors.length > 0 ? errors.join(" | ") : null,
        });
      } catch (error) {
        if (isAnalysisExecutionSuperseded(error)) {
          return;
        }
        if (isAnalysisCancelled(error)) {
          await markCancelled(analysisId);
          return;
        }
        await markFailed(analysisId, error instanceof Error ? error.message : "Book analysis failed.");
      }
    }, { runStartedAt });
  }

  async runSingleSection(
    analysisId: string,
    sectionKey: BookAnalysisSectionKey,
    options: { previousStatus?: BookAnalysisStatus } = {},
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
      || analysis.status === "archived"
      || analysis.status === "cancelled"
      || analysis.pendingManualRecovery
    ) {
      return;
    }
    const section = analysis.sections.find((item) => item.sectionKey === sectionKey);
    if (!section || section.frozen) {
      return;
    }
    if (analysis.cancelRequestedAt) {
      await markCancelled(analysisId, analysis.progress);
      return;
    }

    const provider = (analysis.provider as LLMProvider | null) ?? "deepseek";
    const model = analysis.model ?? undefined;
    const temperature = normalizeTemperature(analysis.temperature);
    const maxTokens = normalizeMaxTokens(analysis.maxTokens);
    const sourceScope = buildBookAnalysisSourceScope(analysis);
    const budgetGuard = new BookAnalysisBudgetGuard(analysisId);
    const runStartedAt = nextAnalysisRunStartedAt(analysis.lastRunAt);
    const claimed = await claimAnalysisExecution(analysisId, analysis.status, runStartedAt, 0);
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
          itemKey: sectionKey,
          itemLabel: formatSectionProgressLabel(1, 1, section.title),
        });

        await prisma.bookAnalysisSection.update({
          where: {
            analysisId_sectionKey: {
              analysisId,
              sectionKey,
            },
          },
          data: {
            status: "running",
          },
        });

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

        await prisma.bookAnalysisSection.update({
          where: {
            analysisId_sectionKey: {
              analysisId,
              sectionKey,
            },
          },
          data: {
            status: "succeeded",
            aiContent: generated.markdown,
            structuredDataJson: encodeStructuredData(generated.structuredData),
            normalizationWarningsJson: encodeNormalizationWarnings(generated.normalizationWarnings),
            evidenceJson: encodeEvidence(evidence),
          },
        });
        await budgetGuard.onSectionFinished(generated.tokenUsage);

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
        const activeSectionStatuses = sectionStatuses.filter((item) => !item.frozen);
        const hasFailedActiveSection = activeSectionStatuses.some((item) => item.status === "failed");
        const completedActiveSections = activeSectionStatuses.filter(
          (item) => item.status === "succeeded" && !isEmptySucceededBookAnalysisSection(item),
        );
        const allActiveComplete = activeSectionStatuses.length > 0
          && completedActiveSections.length === activeSectionStatuses.length;
        const nextStatus: Exclude<BookAnalysisStatus, "queued" | "running" | "archived"> = allActiveComplete
          ? "succeeded"
          : hasFailedActiveSection
            ? "failed"
            : options.previousStatus === "cancelled" || options.previousStatus === "draft"
              ? options.previousStatus
              : "failed";
        const nextProgress = allActiveComplete
          ? 1
          : activeSectionStatuses.length > 0
            ? Number((completedActiveSections.length / activeSectionStatuses.length).toFixed(4))
            : 0;
        const nextLastError = allActiveComplete
          ? null
          : hasFailedActiveSection
            ? "部分小节生成失败，请重试失败小节或补跑未完成小节。"
            : nextStatus === "cancelled" || nextStatus === "draft"
              ? null
              : "仍有未完成小节，可点击补跑未完成小节继续生成。";

        await ensureNotCancelled(analysisId);
        await finalizeAnalysisStatus(analysisId, {
          status: nextStatus,
          progress: nextProgress,
          ...(sectionKey === "overview" && overview
            ? { summary: buildAnalysisSummaryFromContent(getEffectiveContent(overview)) }
            : {}),
          lastError: nextLastError,
        });
      } catch (error) {
        if (isAnalysisExecutionSuperseded(error)) {
          return;
        }
        if (isAnalysisCancelled(error)) {
          await markCancelled(analysisId);
          return;
        }
        if (error instanceof BookAnalysisBudgetExceededError) {
          await markFailed(analysisId, error.message);
          return;
        }
        try {
          await ensureNotCancelled(analysisId);
        } catch (abortError) {
          if (isAnalysisExecutionSuperseded(abortError)) {
            return;
          }
          if (isAnalysisCancelled(abortError)) {
            await markCancelled(analysisId);
            return;
          }
        }
        await prisma.bookAnalysisSection.update({
          where: {
            analysisId_sectionKey: {
              analysisId,
              sectionKey,
            },
          },
          data: {
            status: "failed",
          },
        });
        await markFailed(analysisId, error instanceof Error ? error.message : "Section regeneration failed.");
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
  }): Promise<SourceNote[]> {
    const result = await this.sourceCacheService.getOrBuildSourceNotes({
      ...input,
      ensureNotCancelled: () => ensureNotCancelled(input.analysisId),
      onProgress: (update) => updateAnalysisProgress(input.analysisId, update),
    });
    return result.notes;
  }
}
