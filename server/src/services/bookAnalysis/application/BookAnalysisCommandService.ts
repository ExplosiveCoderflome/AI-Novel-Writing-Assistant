import { requestWritingModel } from "../../../platform/llm/execution/WritingModelScope";
import type {
  BookAnalysisDetail,
  BookAnalysisSectionKey,
  BookAnalysisStatus,
} from "@ai-novel/shared/types/bookAnalysis";
import {
  abortAnalysis,
  lockAnalysisForCompletion,
  nextAnalysisRunStartedAt,
  readCompletionSections,
  wasRunClaimedFromQueuedToken,
} from "../generation/lifecycle";
import { BOOK_ANALYSIS_SECTIONS } from "@ai-novel/shared/types/bookAnalysis";
import { estimateBookAnalysisUsage } from "@ai-novel/shared/utils/bookAnalysisBudget";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import { getManualBookAnalysisContent } from "@ai-novel/shared/utils/bookAnalysisContent";
import { prisma } from "../../../db/prisma";
import { withSqliteRetry } from "../../../db/sqliteRetry";
import { AppError } from "../../../middleware/errorHandler";
import { DocumentChapterService } from "../../knowledge/DocumentChapterService";
import {
  BOOK_ANALYSIS_BUDGET_EXCEEDED_CODE,
  normalizeBookAnalysisBudgetTokens,
} from "../caching/bookAnalysis.budget";
import {
  getBookAnalysisConfiguredBudgetTokens,
  getBookAnalysisMaxConcurrentTasks,
} from "../shared/bookAnalysis.config";
import {
  BOOK_ANALYSIS_HEARTBEAT_TIMEOUT_ERROR,
  computeBookAnalysisCompletionState,
  hasReadableBookAnalysisSectionContent,
  isEmptySucceededBookAnalysisSection,
  reconcileBookAnalysisResultStatus,
} from "../shared/bookAnalysis.status";
import { encodeSingleSectionScope, parseSingleSectionScope } from "../shared/bookAnalysis.taskScope";
import { bookAnalysisCharacterAppearanceService } from "../bookAnalysisCharacter/BookAnalysisCharacterAppearanceService";
import { BookAnalysisGenerationService } from "../bookAnalysis.generation";
import { BookAnalysisTaskQueue, type BookAnalysisTaskEnqueueOptions } from "../infrastructure/bookAnalysis.queue";
import { buildAnalysisSummaryFromContent, buildSourceSegments, normalizeMaxTokens, normalizeTemperature } from "../shared/bookAnalysis.utils";
import { BookAnalysisWatchdogService } from "./BookAnalysisWatchdogService";
import { BookAnalysisQueryService } from "./BookAnalysisQueryService";

function buildEnabledSectionKeySet(input: {
  enabledSectionKeys?: BookAnalysisSectionKey[];
  includeTimeline?: boolean;
}): Set<BookAnalysisSectionKey> | null {
  if (!input.enabledSectionKeys) {
    return null;
  }
  return new Set<BookAnalysisSectionKey>(["overview", ...input.enabledSectionKeys]);
}

function normalizeOptionalInstruction(value: string | null | undefined): string | null {
  return value?.trim() || null;
}

function normalizeBudgetInput(value: number | null | undefined): number | null {
  if (value === null) {
    return null;
  }
  const normalized = normalizeBookAnalysisBudgetTokens(value);
  if (normalized === null) {
    throw new AppError("Budget tokens must be a positive number or null.", 400, { uiMessage: { key: "serviceErrors:budgetTokensMustBeAPositiveNumberOrNull" } });
  }
  return normalized;
}

interface BookAnalysisSourceRangeInput {
  startChapterIndex: number;
  endChapterIndex: number;
}

interface ResolvedBookAnalysisSourceRange extends BookAnalysisSourceRangeInput {
  startOffset: number;
  endOffset: number;
  label: string;
}

function buildSourceRangeLabel(input: {
  startChapterIndex: number;
  endChapterIndex: number;
  startTitle: string;
  endTitle: string;
}): string {
  if (input.startChapterIndex === input.endChapterIndex) {
    return `第 ${input.startChapterIndex + 1} 章：${input.startTitle}`;
  }
  return `第 ${input.startChapterIndex + 1}-${input.endChapterIndex + 1} 章：${input.startTitle} 至 ${input.endTitle}`;
}

export class BookAnalysisCommandService {
  private readonly generationService = new BookAnalysisGenerationService();
  private readonly documentChapterService = new DocumentChapterService();
  private readonly taskQueue = new BookAnalysisTaskQueue({
    getMaxConcurrentTasks: getBookAnalysisMaxConcurrentTasks,
    onRunTask: async (task) => {
      await this.queryService.ensureAnalysisSections(task.analysisId);
      if (task.kind === "full") {
        await this.generationService.runFullAnalysis(task.analysisId, {
          expectedQueuedRunAt: task.queuedRunAt,
        });
        return;
      }
      await this.generationService.runSingleSection(task.analysisId, task.sectionKey, {
        previousStatus: task.previousStatus,
        recovery: task.recovery,
        expectedQueuedRunAt: task.queuedRunAt,
      });
    },
  });
  private readonly watchdogService = new BookAnalysisWatchdogService((analysisId, task) => {
    this.enqueueTask(task ?? { analysisId, kind: "full" }, { replaceActive: true });
  });

  constructor(private readonly queryService: BookAnalysisQueryService) {}

  startWatchdog(): void {
    this.watchdogService.startWatchdog();
  }

  stopWatchdog(): void {
    this.watchdogService.stopWatchdog();
  }

  async markPendingAnalysesForManualRecovery(): Promise<void> {
    await this.watchdogService.markPendingAnalysesForManualRecovery();
  }

  async recoverTimedOutAnalyses(): Promise<void> {
    await this.watchdogService.recoverTimedOutAnalyses();
  }

  async resumePendingAnalysis(analysisId: string): Promise<BookAnalysisDetail> {
    const analysis = await prisma.bookAnalysis.findUnique({
      where: { id: analysisId },
      select: {
        status: true,
        pendingManualRecovery: true,
        lastRunAt: true,
        currentItemKey: true,
        currentItemLabel: true,
      },
    });
    if (!analysis) {
      throw new AppError("Book analysis not found.", 404, { uiMessage: { key: "serviceErrors:bookAnalysisNotFound2" } });
    }
    if (analysis.status === "archived") {
      throw new AppError("Archived book analysis cannot be resumed.", 400, { uiMessage: { key: "serviceErrors:archivedBookAnalysisCannotBeResumed" } });
    }
    if (!analysis.pendingManualRecovery || (analysis.status !== "queued" && analysis.status !== "running")) {
      throw new AppError("Book analysis is not waiting for manual recovery.", 409, { uiMessage: { key: "serviceErrors:bookAnalysisNotPendingManualRecovery" } });
    }

    const sectionScope = parseSingleSectionScope(analysis.currentItemKey);
    const queuedRunAt = nextAnalysisRunStartedAt(analysis.lastRunAt);

    await prisma.$transaction(async (tx) => {
      const claimed = await tx.bookAnalysis.updateMany({
        where: {
          id: analysisId,
          pendingManualRecovery: true,
          status: { in: ["queued", "running"] },
          ...(analysis.lastRunAt !== undefined ? { lastRunAt: analysis.lastRunAt } : {}),
        },
        data: {
          status: "queued",
          pendingManualRecovery: false,
          lastError: null,
          heartbeatAt: null,
          currentStage: null,
          currentItemKey: sectionScope ? analysis.currentItemKey : null,
          currentItemLabel: sectionScope ? analysis.currentItemLabel : null,
          cancelRequestedAt: null,
          lastRunAt: queuedRunAt,
        },
      });
      if (claimed.count !== 1) {
        throw new AppError("Book analysis is not waiting for manual recovery.", 409, { uiMessage: { key: "serviceErrors:bookAnalysisNotPendingManualRecovery" } });
      }
      await tx.bookAnalysisSection.updateMany({
        where: {
          analysisId,
          frozen: false,
          status: "running",
        },
        data: {
          status: "idle",
        },
      });
    });
    this.enqueueTask(
      sectionScope
        ? {
            analysisId,
            kind: "section",
            sectionKey: sectionScope.sectionKey,
            previousStatus: sectionScope.previousStatus,
            recovery: true,
            queuedRunAt,
          }
        : { analysisId, kind: "full", queuedRunAt },
      { replaceActive: true },
    );

    const detail = await this.queryService.getAnalysisById(analysisId);
    if (!detail) {
      throw new AppError("Book analysis not found after resume.", 500, { uiMessage: { key: "serviceErrors:bookAnalysisNotFoundAfterResume" } });
    }
    return detail;
  }

  async createAnalysis(input: {
    documentId: string;
    versionId?: string;
    provider?: LLMProvider;
    model?: string;
    temperature?: number;
    maxTokens?: number;
    budgetTokens?: number | null;
    userFocusInstruction?: string | null;
    sourceRange?: BookAnalysisSourceRangeInput | null;
    includeTimeline?: boolean;
    enabledSectionKeys?: BookAnalysisSectionKey[];
  }): Promise<BookAnalysisDetail> {
    const temperature = normalizeTemperature(input.temperature);
    const maxTokens = normalizeMaxTokens(input.maxTokens);
    const enabledSectionKeySet = buildEnabledSectionKeySet(input);
    const document = await prisma.knowledgeDocument.findUnique({
      where: { id: input.documentId },
      include: {
        versions: {
          select: {
            id: true,
            versionNumber: true,
          },
          orderBy: [{ versionNumber: "desc" }],
        },
      },
    });
    if (!document) {
      throw new AppError("Knowledge document not found.", 404, { uiMessage: { key: "serviceErrors:knowledgeDocumentNotFound2" } });
    }
    if (document.status === "archived") {
      throw new AppError("Archived knowledge documents cannot be analyzed.", 400, { uiMessage: { key: "serviceErrors:archivedKnowledgeDocumentsCannotBeAnalyzed" } });
    }
    const version = input.versionId
      ? document.versions.find((item) => item.id === input.versionId)
      : document.versions.find((item) => item.id === document.activeVersionId) ?? document.versions[0];
    if (!version) {
      throw new AppError("Knowledge document version not found.", 400, { uiMessage: { key: "serviceErrors:knowledgeDocumentVersionNotFound" } });
    }
    const sourceRange = await this.resolveSourceRange({
      documentId: document.id,
      documentVersionId: version.id,
      range: input.sourceRange ?? null,
    });
    const selectedSource = await prisma.knowledgeDocumentVersion.findUnique({
      where: { id: version.id },
      select: { content: true },
    });
    if (!selectedSource) {
      throw new AppError("Knowledge document version not found.", 400, { uiMessage: { key: "serviceErrors:knowledgeDocumentVersionNotFound" } });
    }
    const content = sourceRange
      ? selectedSource.content.slice(sourceRange.startOffset, sourceRange.endOffset)
      : selectedSource.content;
    const sourceSegments = buildSourceSegments(content);
    if (sourceSegments.length === 0) {
      throw new AppError("所选范围没有可分析的原文。", 400, { uiMessage: { key: "serviceErrors:theSelectedRangeContainsNoSourceTextToAnalyze" } });
    }
    const activeSectionCount = enabledSectionKeySet
      ? enabledSectionKeySet.size
      : BOOK_ANALYSIS_SECTIONS.filter((section) => input.includeTimeline || section.key !== "timeline").length;
    const budgetTokens = input.budgetTokens === null
      ? null
      : (
        normalizeBookAnalysisBudgetTokens(input.budgetTokens)
        ?? getBookAnalysisConfiguredBudgetTokens()
        ?? estimateBookAnalysisUsage({
          sourceCharCount: content.length,
          sectionCount: activeSectionCount,
          segmentCount: sourceSegments.length,
        }).recommendedBudgetTokens
      );

    const queuedRunAt = nextAnalysisRunStartedAt(null);
    const analysisId = await prisma.$transaction(async (tx) => {
      const analysis = await tx.bookAnalysis.create({
        data: {
          documentId: document.id,
          documentVersionId: version.id,
          title: sourceRange ? `${document.title} v${version.versionNumber}（${sourceRange.label}）` : `${document.title} v${version.versionNumber}`,
          status: "queued",
          provider: input.provider ?? "deepseek",
          model: input.model?.trim() || null,
          ...requestWritingModel(input),
          temperature,
          maxTokens: maxTokens ?? null,
          budgetTokens,
          usedTokens: 0,
          userFocusInstruction: normalizeOptionalInstruction(input.userFocusInstruction),
          sourceStartChapterIndex: sourceRange?.startChapterIndex ?? null,
          sourceEndChapterIndex: sourceRange?.endChapterIndex ?? null,
          sourceStartOffset: sourceRange?.startOffset ?? null,
          sourceEndOffset: sourceRange?.endOffset ?? null,
          sourceScopeLabel: sourceRange?.label ?? null,
          progress: 0,
          lastError: null,
          lastRunAt: queuedRunAt,
          attemptCount: 0,
          maxAttempts: 1,
        },
      });
      await tx.bookAnalysisSection.createMany({
        data: BOOK_ANALYSIS_SECTIONS.map((section, index) => ({
          analysisId: analysis.id,
          sectionKey: section.key,
          title: section.title,
          sortOrder: index,
          status: "idle",
          frozen: enabledSectionKeySet
            ? !enabledSectionKeySet.has(section.key)
            : section.key === "timeline" ? !input.includeTimeline : false,
        })),
      });
      return analysis.id;
    });
    this.enqueueTask({ analysisId, kind: "full", queuedRunAt }, { replaceActive: true });
    const detail = await this.queryService.getAnalysisById(analysisId);
    if (!detail) {
      throw new AppError("Book analysis not found after creation.", 500, { uiMessage: { key: "serviceErrors:bookAnalysisNotFoundAfterCreation" } });
    }
    return detail;
  }
  async copyAnalysis(analysisId: string): Promise<BookAnalysisDetail> {
    const source = await prisma.bookAnalysis.findUnique({
      where: { id: analysisId },
      include: {
        sections: {
          orderBy: [{ sortOrder: "asc" }],
        },
      },
    });
    if (!source) {
      throw new AppError("Book analysis not found.", 404, { uiMessage: { key: "serviceErrors:bookAnalysisNotFound2" } });
    }
    if (source.status === "archived") {
      throw new AppError("Archived book analysis cannot be copied.", 400, { uiMessage: { key: "serviceErrors:archivedBookAnalysisCannotBeCopied" } });
    }
    const newAnalysisId = await prisma.$transaction(async (tx) => {
      const copied = await tx.bookAnalysis.create({
        data: {
          documentId: source.documentId,
          documentVersionId: source.documentVersionId,
          title: `${source.title} - copy`,
          status: "draft",
          summary: source.summary,
          provider: source.provider,
          model: source.model,
          temperature: source.temperature,
          maxTokens: source.maxTokens,
          budgetTokens: source.budgetTokens,
          usedTokens: source.usedTokens,
          userFocusInstruction: source.userFocusInstruction,
          sourceStartChapterIndex: source.sourceStartChapterIndex,
          sourceEndChapterIndex: source.sourceEndChapterIndex,
          sourceStartOffset: source.sourceStartOffset,
          sourceEndOffset: source.sourceEndOffset,
          sourceScopeLabel: source.sourceScopeLabel,
          progress: 1,
          heartbeatAt: null,
          currentStage: null,
          currentItemKey: null,
          currentItemLabel: null,
          cancelRequestedAt: null,
          attemptCount: 0,
          maxAttempts: source.maxAttempts,
          lastError: null,
          lastRunAt: source.lastRunAt,
        },
      });
      await tx.bookAnalysisSection.createMany({
        data: source.sections.map((section) => ({
          analysisId: copied.id,
          sectionKey: section.sectionKey,
          title: section.title,
          status: section.status,
          aiContent: section.aiContent,
          editedContent: section.editedContent,
          notes: section.notes,
          focusInstruction: section.focusInstruction,
          structuredDataJson: section.structuredDataJson,
          normalizationWarningsJson: section.normalizationWarningsJson,
          evidenceJson: section.evidenceJson,
          frozen: section.frozen,
          sortOrder: section.sortOrder,
        })),
      });
      return copied.id;
    });
    const detail = await this.queryService.getAnalysisById(newAnalysisId);
    if (!detail) {
      throw new AppError("Book analysis not found after copy.", 500, { uiMessage: { key: "serviceErrors:bookAnalysisNotFoundAfterCopy" } });
    }
    return detail;
  }

  async rebuildAnalysis(analysisId: string, regenerateCompleted = false): Promise<BookAnalysisDetail> {
    return this.queueRebuildAnalysis(analysisId, { regenerateCompleted });
  }

  private async queueRebuildAnalysis(
    analysisId: string,
    options: { regenerateCompleted?: boolean; budgetTokens?: number | null },
  ): Promise<BookAnalysisDetail> {
    const analysis = await prisma.bookAnalysis.findUnique({
      where: { id: analysisId },
      include: {
        sections: true,
      },
    });
    if (!analysis) {
      throw new AppError("Book analysis not found.", 404, { uiMessage: { key: "serviceErrors:bookAnalysisNotFound2" } });
    }
    if (analysis.status === "archived") {
      throw new AppError("Archived book analysis cannot be rebuilt.", 400, { uiMessage: { key: "serviceErrors:archivedBookAnalysisCannotBeRebuilt" } });
    }
    if (analysis.status === "queued" || analysis.status === "running") {
      throw new AppError("分析正在运行。请等本次任务结束后再重新生成小节。", 409, { uiMessage: { key: "serviceErrors:analysisIsRunningWaitForItToFinishBeforeRegenerating" } });
    }
    const emptySucceededSectionIds = analysis.sections
      .filter(isEmptySucceededBookAnalysisSection)
      .map((section) => section.id);
    const queuedRunAt = nextAnalysisRunStartedAt(analysis.lastRunAt);
    await prisma.$transaction(async (tx) => {
      const queued = await tx.bookAnalysis.updateMany({
        where: {
          id: analysisId,
          status: analysis.status,
          ...(analysis.lastRunAt !== undefined ? { lastRunAt: analysis.lastRunAt } : {}),
        },
        data: {
          status: "queued",
          pendingManualRecovery: false,
          progress: 0,
          ...(options.regenerateCompleted ? { usedTokens: 0, reservedTokens: 0, reservationEpoch: { increment: 1 } } : {}),
          ...(options.budgetTokens !== undefined ? { budgetTokens: options.budgetTokens } : {}),
          lastError: null,
          heartbeatAt: null,
          currentStage: null,
          currentItemKey: null,
          currentItemLabel: null,
          cancelRequestedAt: null,
          lastRunAt: queuedRunAt,
          attemptCount: 0,
        },
      });
      if (queued.count !== 1) {
        throw new AppError("分析状态已变化。请刷新后查看当前进度。", 409, { uiMessage: { key: "serviceErrors:analysisStatusChangedRefreshToSeeProgress" } });
      }
      await tx.bookAnalysisSection.updateMany({
        where: {
          analysisId,
          frozen: false,
          ...(options.regenerateCompleted ? {} : {
            OR: [
              { status: { not: "succeeded" } },
              { id: { in: emptySucceededSectionIds } },
            ],
          }),
        },
        data: {
          status: "idle",
        },
      });
    });
    this.enqueueTask({ analysisId, kind: "full", queuedRunAt }, { replaceActive: true });
    const detail = await this.queryService.getAnalysisById(analysisId);
    if (!detail) {
      throw new AppError("Book analysis not found after rebuild.", 500, { uiMessage: { key: "serviceErrors:bookAnalysisNotFoundAfterRebuild" } });
    }
    return detail;
  }

  async updateBudget(analysisId: string, budgetTokens: number | null): Promise<BookAnalysisDetail> {
    const analysis = await prisma.bookAnalysis.findUnique({
      where: { id: analysisId },
      select: { status: true },
    });
    if (!analysis) {
      throw new AppError("Book analysis not found.", 404, { uiMessage: { key: "serviceErrors:bookAnalysisNotFound2" } });
    }
    if (analysis.status === "archived") {
      throw new AppError("Archived book analysis budget cannot be updated.", 400, { uiMessage: { key: "serviceErrors:archivedBookAnalysisBudgetCannotBeUpdated" } });
    }

    await prisma.bookAnalysis.update({
      where: { id: analysisId },
      data: {
        budgetTokens: normalizeBudgetInput(budgetTokens),
      },
    });
    const detail = await this.queryService.getAnalysisById(analysisId);
    if (!detail) {
      throw new AppError("Book analysis not found after budget update.", 500, { uiMessage: { key: "serviceErrors:bookAnalysisNotFoundAfterBudgetUpdate" } });
    }
    return detail;
  }

  async resumeWithBudget(analysisId: string, budgetTokens: number): Promise<BookAnalysisDetail> {
    const analysis = await prisma.bookAnalysis.findUnique({
      where: { id: analysisId },
      select: {
        status: true,
        lastError: true,
      },
    });
    if (!analysis) {
      throw new AppError("Book analysis not found.", 404, { uiMessage: { key: "serviceErrors:bookAnalysisNotFound2" } });
    }
    if (analysis.status !== "failed" && analysis.status !== "cancelled") {
      throw new AppError("Only failed or cancelled analyses can be resumed with budget.", 400, { uiMessage: { key: "serviceErrors:onlyFailedOrCancelledAnalysesCanBeResumedWithBudget" } });
    }
    if (!analysis.lastError?.includes(BOOK_ANALYSIS_BUDGET_EXCEEDED_CODE)) {
      throw new AppError("Only budget exceeded analyses can use budget resume.", 400, { uiMessage: { key: "serviceErrors:onlyBudgetExceededAnalysesCanUseBudgetResume" } });
    }
    const normalizedBudget = normalizeBudgetInput(budgetTokens);
    if (normalizedBudget === null) {
      throw new AppError("Budget tokens must be a positive number.", 400, { uiMessage: { key: "serviceErrors:budgetTokensMustBeAPositiveNumber" } });
    }
    return this.queueRebuildAnalysis(analysisId, {
      budgetTokens: normalizedBudget,
    });
  }

  async retryAnalysis(analysisId: string): Promise<BookAnalysisDetail> {
    const analysis = await prisma.bookAnalysis.findUnique({
      where: { id: analysisId },
      select: {
        status: true,
        sections: {
          select: {
            status: true,
            frozen: true,
            aiContent: true,
            editedContent: true,
            structuredDataJson: true,
          },
        },
      },
    });
    if (!analysis) {
      throw new AppError("Book analysis not found.", 404, { uiMessage: { key: "serviceErrors:bookAnalysisNotFound2" } });
    }
    const effectiveStatus = reconcileBookAnalysisResultStatus(analysis.status, analysis.sections);
    if (effectiveStatus !== "failed" && effectiveStatus !== "cancelled") {
      throw new AppError("Only failed or cancelled analyses can be retried.", 400, { uiMessage: { key: "serviceErrors:onlyFailedOrCancelledAnalysesCanBeRetried" } });
    }
    return this.queueRebuildAnalysis(analysisId, {});
  }

  async cancelAnalysis(analysisId: string): Promise<BookAnalysisDetail> {
    const initial = await prisma.bookAnalysis.findUnique({
      where: { id: analysisId },
      select: {
        id: true,
        status: true,
        lastRunAt: true,
        attemptCount: true,
      },
    });
    if (!initial) {
      throw new AppError("Book analysis not found.", 404, { uiMessage: { key: "serviceErrors:bookAnalysisNotFound2" } });
    }
    if (initial.status === "archived") {
      throw new AppError("Archived book analysis cannot be cancelled.", 400, { uiMessage: { key: "serviceErrors:archivedBookAnalysisCannotBeCancelled" } });
    }
    if (initial.status === "succeeded" || initial.status === "failed" || initial.status === "cancelled") {
      throw new AppError("Only queued or running analyses can be cancelled.", 400, { uiMessage: { key: "serviceErrors:onlyQueuedOrRunningAnalysesCanBeCancelled" } });
    }

    let target = initial;
    let settled = false;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      if (target.status === "queued") {
        const cancelledCount = await prisma.$transaction(async (tx) => {
          const updated = await tx.bookAnalysis.updateMany({
            where: {
              id: analysisId,
              status: "queued",
              ...(target.lastRunAt !== undefined ? { lastRunAt: target.lastRunAt } : {}),
            },
            data: {
              status: "cancelled",
              pendingManualRecovery: false,
              lastError: null,
              heartbeatAt: null,
              currentStage: null,
              currentItemKey: null,
              currentItemLabel: null,
              cancelRequestedAt: null,
            },
          });
          if (updated.count === 1) {
            await tx.bookAnalysisSection.updateMany({
              where: {
                analysisId,
                frozen: false,
                status: "running",
              },
              data: {
                status: "idle",
              },
            });
          }
          return updated.count;
        });
        if (cancelledCount === 1) {
          this.taskQueue.removeAnalysisTasks(analysisId, { maxQueuedRunAt: target.lastRunAt });
          abortAnalysis(analysisId, "cancelled", { maxRunAt: target.lastRunAt });
          settled = true;
          break;
        }
      } else if (target.status === "running") {
        const updated = await prisma.bookAnalysis.updateMany({
          where: {
            id: analysisId,
            status: "running",
            ...(target.lastRunAt !== undefined ? { lastRunAt: target.lastRunAt } : {}),
          },
          data: {
            cancelRequestedAt: new Date(),
            heartbeatAt: new Date(),
          },
        });
        if (updated.count === 1) {
          abortAnalysis(analysisId, "cancelled", { expectedRunAt: target.lastRunAt });
          settled = true;
          break;
        }
      }

      const fresh = await prisma.bookAnalysis.findUnique({
        where: { id: analysisId },
        select: {
          id: true,
          status: true,
          lastRunAt: true,
          attemptCount: true,
        },
      });
      if (!fresh) {
        throw new AppError("Book analysis not found.", 404, { uiMessage: { key: "serviceErrors:bookAnalysisNotFound2" } });
      }
      if (fresh.status === "archived") {
        throw new AppError("Archived book analysis cannot be cancelled.", 400, { uiMessage: { key: "serviceErrors:archivedBookAnalysisCannotBeCancelled" } });
      }
      if (fresh.status === "cancelled") {
        settled = true;
        break;
      }
      if (fresh.status !== "queued" && fresh.status !== "running") {
        throw new AppError("Only queued or running analyses can be cancelled.", 400, { uiMessage: { key: "serviceErrors:onlyQueuedOrRunningAnalysesCanBeCancelled" } });
      }

      const sameGeneration = (fresh.lastRunAt?.getTime() ?? null) === (target.lastRunAt?.getTime() ?? null);
      const isTimeoutTakeoverOfSameRun = fresh.attemptCount > initial.attemptCount;
      const isClaimedFromTargetQueue = target.status === "queued"
        && fresh.status === "running"
        && wasRunClaimedFromQueuedToken(analysisId, target.lastRunAt, fresh.lastRunAt);

      if (!sameGeneration && !isTimeoutTakeoverOfSameRun && !isClaimedFromTargetQueue) {
        throw new AppError("分析状态已变化。请刷新后查看当前进度。", 409, { uiMessage: { key: "serviceErrors:analysisStatusChangedRefreshToSeeProgress" } });
      }

      target = fresh;
    }

    if (!settled) {
      throw new AppError("分析状态已变化。请刷新后查看当前进度。", 409, { uiMessage: { key: "serviceErrors:analysisStatusChangedRefreshToSeeProgress" } });
    }

    const detail = await this.queryService.getAnalysisById(analysisId);
    if (!detail) {
      throw new AppError("Book analysis not found after cancel.", 500, { uiMessage: { key: "serviceErrors:bookAnalysisNotFoundAfterCancel" } });
    }
    return detail;
  }

  async supplementSections(
    analysisId: string,
    sectionKeys: BookAnalysisSectionKey[],
  ): Promise<BookAnalysisDetail> {
    const requestedKeys = Array.from(new Set(sectionKeys));
    if (requestedKeys.length === 0) {
      throw new AppError("请选择至少一个需要补拆的小节。", 400, { uiMessage: { key: "serviceErrors:selectAtLeastOneSectionToAnalyzeAgain" } });
    }
    await this.queryService.ensureAnalysisSections(analysisId);
    const analysis = await prisma.bookAnalysis.findUnique({
      where: { id: analysisId },
      include: {
        sections: true,
      },
    });
    if (!analysis) {
      throw new AppError("Book analysis not found.", 404, { uiMessage: { key: "serviceErrors:bookAnalysisNotFound2" } });
    }
    if (analysis.status === "archived") {
      throw new AppError("Archived book analysis cannot be supplemented.", 400, { uiMessage: { key: "serviceErrors:archivedBookAnalysisCannotBeSupplemented" } });
    }
    if (analysis.status === "queued" || analysis.status === "running") {
      throw new AppError("分析正在运行，请等待当前任务完成后再补拆小节。", 409, { uiMessage: { key: "serviceErrors:waitForTheCurrentAnalysisToFinishBeforeFillingIn" } });
    }

    const keysToRun = requestedKeys.filter((key) => {
      const section = analysis.sections.find((item) => item.sectionKey === key);
      if (!section) {
        return false;
      }
      const hasReadableContent = Boolean(section.editedContent?.trim() || section.aiContent?.trim());
      if (section.frozen && hasReadableContent) {
        return false;
      }
      return section.frozen || section.status !== "succeeded" || isEmptySucceededBookAnalysisSection(section);
    });

    if (keysToRun.length === 0) {
      const detail = await this.queryService.getAnalysisById(analysisId);
      if (!detail) {
        throw new AppError("Book analysis not found.", 404, { uiMessage: { key: "serviceErrors:bookAnalysisNotFound2" } });
      }
      return detail;
    }

    const queuedRunAt = nextAnalysisRunStartedAt(analysis.lastRunAt);
    await prisma.$transaction(async (tx) => {
      const queued = await tx.bookAnalysis.updateMany({
        where: {
          id: analysisId,
          status: analysis.status,
          ...(analysis.lastRunAt !== undefined ? { lastRunAt: analysis.lastRunAt } : {}),
        },
        data: {
          status: "queued",
          pendingManualRecovery: false,
          attemptCount: 0,
          progress: 0,
          lastError: null,
          heartbeatAt: null,
          currentStage: null,
          currentItemKey: null,
          currentItemLabel: null,
          cancelRequestedAt: null,
          lastRunAt: queuedRunAt,
        },
      });
      if (queued.count !== 1) {
        throw new AppError("分析状态已变化，请刷新后重试。", 409, { uiMessage: { key: "serviceErrors:analysisStatusChangedRefreshAndTryAgain" } });
      }
      await tx.bookAnalysisSection.updateMany({
        where: {
          analysisId,
          sectionKey: { in: keysToRun },
          OR: [
            { frozen: false },
            {
              frozen: true,
              AND: [
                { OR: [{ aiContent: null }, { aiContent: "" }] },
                { OR: [{ editedContent: null }, { editedContent: "" }] },
              ],
            },
          ],
        },
        data: {
          frozen: false,
          status: "idle",
        },
      });
    });

    this.enqueueTask({ analysisId, kind: "full", queuedRunAt }, { replaceActive: true });
    const detail = await this.queryService.getAnalysisById(analysisId);
    if (!detail) {
      throw new AppError("Book analysis not found after supplement.", 500, { uiMessage: { key: "serviceErrors:bookAnalysisNotFoundAfterSupplement" } });
    }
    return detail;
  }

  async regenerateSection(
    analysisId: string,
    sectionKey: BookAnalysisSectionKey,
    input: { focusInstruction?: string | null } = {},
  ): Promise<BookAnalysisDetail> {
    const section = await prisma.bookAnalysisSection.findFirst({
      where: {
        analysisId,
        sectionKey,
      },
      include: {
        analysis: true,
      },
    });
    if (!section) {
      throw new AppError("Book analysis section not found.", 404, { uiMessage: { key: "serviceErrors:bookAnalysisSectionNotFound" } });
    }
    if (section.analysis.status === "archived") {
      throw new AppError("Archived book analysis cannot be regenerated.", 400, { uiMessage: { key: "serviceErrors:archivedBookAnalysisCannotBeRegenerated" } });
    }
    if (section.analysis.status === "queued" || section.analysis.status === "running") {
      throw new AppError("分析正在运行。请等本次任务结束后再重新生成小节。", 409, { uiMessage: { key: "serviceErrors:analysisIsRunningWaitForItToFinishBeforeRegenerating" } });
    }
    if (section.frozen) {
      throw new AppError("Frozen sections cannot be regenerated until unfrozen.", 400, { uiMessage: { key: "serviceErrors:frozenSectionsCannotBeRegeneratedUntilUnfrozen" } });
    }
    const previousStatus = section.analysis.status as BookAnalysisStatus;
    const singleSectionScopeKey = encodeSingleSectionScope(sectionKey, previousStatus);
    const queuedRunAt = nextAnalysisRunStartedAt(section.analysis.lastRunAt);
    await prisma.$transaction(async (tx) => {
      const queued = await tx.bookAnalysis.updateMany({
        where: {
          id: analysisId,
          status: section.analysis.status,
          pendingManualRecovery: false,
          ...(section.analysis.lastRunAt !== undefined ? { lastRunAt: section.analysis.lastRunAt } : {}),
        },
        data: {
          status: "queued",
          pendingManualRecovery: false,
          lastError: null,
          heartbeatAt: null,
          currentStage: null,
          currentItemKey: singleSectionScopeKey,
          currentItemLabel: section.title,
          cancelRequestedAt: null,
          lastRunAt: queuedRunAt,
          attemptCount: 0,
        },
      });
      if (queued.count !== 1) {
        throw new AppError("分析状态已变化。请刷新后查看当前进度。", 409, { uiMessage: { key: "serviceErrors:analysisStatusChangedRefreshToSeeProgress" } });
      }
      const updatedSection = await tx.bookAnalysisSection.updateMany({
        where: {
          analysisId,
          sectionKey,
          frozen: false,
        },
        data: {
          status: "idle",
          ...(input.focusInstruction !== undefined
            ? { focusInstruction: normalizeOptionalInstruction(input.focusInstruction) }
            : {}),
        },
      });
      if (updatedSection.count !== 1) {
        throw new AppError("Frozen sections cannot be regenerated until unfrozen.", 400, { uiMessage: { key: "serviceErrors:frozenSectionsCannotBeRegeneratedUntilUnfrozen" } });
      }
    });
    this.enqueueTask(
      { analysisId, kind: "section", sectionKey, previousStatus, queuedRunAt },
      { replaceActive: true },
    );
    const detail = await this.queryService.getAnalysisById(analysisId);
    if (!detail) {
      throw new AppError("Book analysis not found after section regeneration.", 500, { uiMessage: { key: "serviceErrors:bookAnalysisNotFoundAfterSectionRegeneration" } });
    }
    return detail;
  }

  async optimizeSectionPreview(
    analysisId: string,
    sectionKey: BookAnalysisSectionKey,
    input: { currentDraft: string; instruction: string; signal?: AbortSignal },
  ): Promise<{ optimizedDraft: string }> {
    const optimizedDraft = await this.generationService.optimizeSectionPreview({
      analysisId,
      sectionKey,
      currentDraft: input.currentDraft,
      instruction: input.instruction,
      signal: input.signal,
    });
    return { optimizedDraft };
  }

  async updateSection(
    analysisId: string,
    sectionKey: BookAnalysisSectionKey,
    input: {
      editedContent?: string | null;
      notes?: string | null;
      focusInstruction?: string | null;
      frozen?: boolean;
    },
  ): Promise<BookAnalysisDetail> {
    await withSqliteRetry(() => prisma.$transaction(async (tx) => {
      await lockAnalysisForCompletion(tx, { id: analysisId });
      const where = { analysisId_sectionKey: { analysisId, sectionKey } };
      const section = await tx.bookAnalysisSection.findUnique({
        where,
        select: {
          status: true,
          frozen: true,
          aiContent: true,
          editedContent: true,
          structuredDataJson: true,
          analysis: {
            select: { status: true, currentStage: true, lastError: true },
          },
        },
      });
      if (!section) {
        throw new AppError("Book analysis section not found.", 404, { uiMessage: { key: "serviceErrors:bookAnalysisSectionNotFound" } });
      }
      const editedContent = getManualBookAnalysisContent({
        editedContent: input.editedContent,
        aiContent: section.aiContent,
      });
      const effectiveEditedContent = input.editedContent !== undefined ? editedContent : section.editedContent;
      const hasReadableContent = hasReadableBookAnalysisSectionContent({
        aiContent: section.aiContent,
        editedContent: effectiveEditedContent,
        structuredDataJson: section.structuredDataJson,
      });
      const shouldSettleSectionStatus = (
        section.status === "running"
        && (input.frozen === true || (input.frozen === false && section.analysis.status !== "running"))
      ) || (
        input.frozen === true
        && section.status === "idle"
        && hasReadableContent
      );
      await tx.bookAnalysisSection.update({
        where,
        data: {
          ...(input.editedContent !== undefined ? { editedContent } : {}),
          ...(input.notes !== undefined ? { notes: input.notes?.trim() || null } : {}),
          ...(input.focusInstruction !== undefined
            ? { focusInstruction: normalizeOptionalInstruction(input.focusInstruction) }
            : {}),
          ...(input.frozen !== undefined ? { frozen: input.frozen } : {}),
          ...(shouldSettleSectionStatus ? { status: hasReadableContent ? "succeeded" : "idle" } : {}),
        },
      });
      // The generation transaction may have committed while this edit waited for the parent.
      // Recompute only section-derived states. Preserve cancellations, pauses and global failures.
      const parent = section.analysis;
      const sectionFailure = parent.status === "failed" && !parent.currentStage
        && parent.lastError !== BOOK_ANALYSIS_HEARTBEAT_TIMEOUT_ERROR
        && !parent.lastError?.includes(BOOK_ANALYSIS_BUDGET_EXCEEDED_CODE);
      if (input.frozen !== undefined && input.frozen !== section.frozen
        && (parent.status === "succeeded" || sectionFailure)) {
        const sections = await readCompletionSections(tx, analysisId);
        const completion = computeBookAnalysisCompletionState(sections);
        if (sectionFailure && completion.status === "failed" && sections.some((item) => !item.frozen && item.status === "failed")) {
          completion.lastError = parent.lastError ?? completion.lastError;
        }
        await tx.bookAnalysis.update({ where: { id: analysisId }, data: completion });
      }
      if (sectionKey === "overview" && input.editedContent !== undefined) {
        await tx.bookAnalysis.update({
          where: { id: analysisId },
          data: { summary: buildAnalysisSummaryFromContent(editedContent ?? section.aiContent ?? "") },
        });
      }
    }), { label: "book-analysis-section-update" });
    const detail = await this.queryService.getAnalysisById(analysisId);
    if (!detail) {
      throw new AppError("Book analysis not found after section update.", 500, { uiMessage: { key: "serviceErrors:bookAnalysisNotFoundAfterSectionUpdate" } });
    }
    return detail;
  }

  async updateAnalysisStatus(
    analysisId: string,
    status: Extract<BookAnalysisStatus, "archived">,
  ): Promise<BookAnalysisDetail> {
    const analysis = await prisma.bookAnalysis.findUnique({
      where: { id: analysisId },
      select: { id: true, status: true },
    });
    if (!analysis) {
      throw new AppError("Book analysis not found.", 404, { uiMessage: { key: "serviceErrors:bookAnalysisNotFound2" } });
    }
    if (analysis.status !== "archived") {
      await prisma.$transaction(async (tx) => {
        await tx.bookAnalysis.update({
          where: { id: analysisId },
          data: {
            status,
            pendingManualRecovery: false,
            heartbeatAt: null,
            currentStage: null,
            currentItemKey: null,
            currentItemLabel: null,
            cancelRequestedAt: new Date(),
          },
        });
        await tx.bookAnalysisSection.updateMany({
          where: {
            analysisId,
            frozen: false,
            status: "running",
          },
          data: {
            status: "idle",
          },
        });
      });
      this.taskQueue.removeAnalysisTasks(analysisId);
      abortAnalysis(analysisId, "archived");
      await bookAnalysisCharacterAppearanceService.cancelJobsForAnalysis(analysisId);
    }
    const detail = await this.queryService.getAnalysisById(analysisId);
    if (!detail) {
      throw new AppError("Book analysis not found after status update.", 500, { uiMessage: { key: "serviceErrors:bookAnalysisNotFoundAfterStatusUpdate" } });
    }
    return detail;
  }

  private async resolveSourceRange(input: {
    documentId: string;
    documentVersionId: string;
    range?: BookAnalysisSourceRangeInput | null;
  }): Promise<ResolvedBookAnalysisSourceRange | null> {
    if (!input.range) {
      return null;
    }
    const result = await this.documentChapterService.ensureChaptersForVersion(input.documentVersionId, input.documentId);
    const startChapter = result.chapters.find((chapter) => chapter.chapterIndex === input.range?.startChapterIndex);
    const endChapter = result.chapters.find((chapter) => chapter.chapterIndex === input.range?.endChapterIndex);
    if (!startChapter || !endChapter || endChapter.endOffset <= startChapter.startOffset) {
      throw new AppError("Selected chapter range is not available for this document version.", 400, { uiMessage: { key: "serviceErrors:selectedChapterRangeIsNotAvailableForThisDocumentVersion" } });
    }
    return {
      startChapterIndex: startChapter.chapterIndex,
      endChapterIndex: endChapter.chapterIndex,
      startOffset: startChapter.startOffset,
      endOffset: endChapter.endOffset,
      label: buildSourceRangeLabel({
        startChapterIndex: startChapter.chapterIndex,
        endChapterIndex: endChapter.chapterIndex,
        startTitle: startChapter.title,
        endTitle: endChapter.title,
      }),
    };
  }
  private enqueueTask(
    task:
      | { analysisId: string; kind: "full"; queuedRunAt?: Date }
      | {
          analysisId: string;
          kind: "section";
          sectionKey: BookAnalysisSectionKey;
          previousStatus?: BookAnalysisStatus;
          recovery?: boolean;
          queuedRunAt?: Date;
        },
    options?: BookAnalysisTaskEnqueueOptions,
  ): void {
    this.taskQueue.enqueue(task, options);
  }
}
