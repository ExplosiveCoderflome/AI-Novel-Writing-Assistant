import { prisma } from "../../../db/prisma";
import { bookAnalysisCharacterAppearanceService } from "../bookAnalysisCharacter/BookAnalysisCharacterAppearanceService";
import { abortAnalysis, lockAnalysisForCompletion, nextAnalysisRunStartedAt, readCompletionSections } from "../generation/lifecycle";
import {
  BOOK_ANALYSIS_HEARTBEAT_TIMEOUT_ERROR,
  computeBookAnalysisCompletionState,
  isEmptySucceededBookAnalysisSection,
} from "../shared/bookAnalysis.status";
import { parseSingleSectionScope } from "../shared/bookAnalysis.taskScope";
import type { AnalysisTask } from "../shared/bookAnalysis.types";
import {
  buildAnalysisSummaryFromContent,
  getEffectiveContent,
  isMissingTableError,
} from "../shared/bookAnalysis.utils";

const BOOK_ANALYSIS_WATCHDOG_INTERVAL_MS = 15_000;
const BOOK_ANALYSIS_STALE_TIMEOUT_MS = 120_000;

export class BookAnalysisWatchdogService {
  private watchdogTimer: NodeJS.Timeout | null = null;

  constructor(private readonly enqueueRecoveryTask: (analysisId: string, task?: AnalysisTask) => void) {}

  startWatchdog(): void {
    if (this.watchdogTimer) {
      return;
    }
    this.watchdogTimer = setInterval(() => {
      void this.recoverTimedOutAnalyses().catch((error) => {
        console.warn("Failed to recover timed out book analyses.", error);
      });
    }, BOOK_ANALYSIS_WATCHDOG_INTERVAL_MS);
  }

  stopWatchdog(): void {
    if (!this.watchdogTimer) {
      return;
    }
    clearInterval(this.watchdogTimer);
    this.watchdogTimer = null;
  }

  async markPendingAnalysesForManualRecovery(): Promise<void> {
    try {
      // Priority: settle tasks that already have an explicit user cancellation request
      // as `cancelled` rather than turning them into manual-recovery candidates on restart.
      const cancelledRows = await prisma.bookAnalysis.findMany({
        where: {
          status: {
            in: ["queued", "running"],
          },
          pendingManualRecovery: false,
          cancelRequestedAt: {
            not: null,
          },
        },
        select: { id: true },
      });
      if (cancelledRows.length > 0) {
        const cancelledIds = cancelledRows.map((item) => item.id);
        await prisma.bookAnalysis.updateMany({
          where: {
            id: { in: cancelledIds },
            status: { in: ["queued", "running"] },
            pendingManualRecovery: false,
            cancelRequestedAt: { not: null },
          },
          data: {
            status: "cancelled",
            pendingManualRecovery: false,
            reservedTokens: 0, reservationEpoch: { increment: 1 },
            lastError: null,
            heartbeatAt: null,
            currentStage: null,
            currentItemKey: null,
            currentItemLabel: null,
            cancelRequestedAt: null,
          },
        });
        await prisma.bookAnalysisSection.updateMany({
          where: {
            analysisId: { in: cancelledIds },
            frozen: false,
            status: "running",
          },
          data: {
            status: "idle",
          },
        });
      }

      const rows = await prisma.bookAnalysis.findMany({
        where: {
          status: {
            in: ["queued", "running"],
          },
          pendingManualRecovery: false,
          cancelRequestedAt: null,
        },
        select: {
          id: true,
          status: true,
          currentItemKey: true,
          currentItemLabel: true,
        },
      });
      if (rows.length > 0) {
        const runningRows = rows.filter((item) => item.status === "running");
        const runningFullIds = runningRows
          .filter((item) => !parseSingleSectionScope(item.currentItemKey))
          .map((item) => item.id);
        const runningScopedRows = runningRows.filter((item) => Boolean(parseSingleSectionScope(item.currentItemKey)));

        if (runningFullIds.length > 0) {
          await prisma.bookAnalysis.updateMany({
            where: {
              id: { in: runningFullIds },
              status: "running",
              pendingManualRecovery: false,
              cancelRequestedAt: null,
            },
            data: {
              status: "queued",
              pendingManualRecovery: true,
              reservedTokens: 0, reservationEpoch: { increment: 1 },
              lastError: "服务重启后任务已暂停，等待手动恢复。",
              heartbeatAt: null,
              currentStage: null,
              currentItemKey: null,
              currentItemLabel: null,
              cancelRequestedAt: null,
            },
          });
        }

        for (const row of runningScopedRows) {
          await prisma.bookAnalysis.updateMany({
            where: {
              id: row.id,
              status: "running",
              pendingManualRecovery: false,
              cancelRequestedAt: null,
            },
            data: {
              status: "queued",
              pendingManualRecovery: true,
              reservedTokens: 0, reservationEpoch: { increment: 1 },
              lastError: "服务重启后任务已暂停，等待手动恢复。",
              heartbeatAt: null,
              currentStage: null,
              currentItemKey: row.currentItemKey,
              currentItemLabel: row.currentItemLabel,
              cancelRequestedAt: null,
            },
          });
        }

        const queuedIds = rows.filter((item) => item.status === "queued").map((item) => item.id);
        if (queuedIds.length > 0) {
          await prisma.bookAnalysis.updateMany({
            where: {
              id: { in: queuedIds },
              status: "queued",
              pendingManualRecovery: false,
              cancelRequestedAt: null,
            },
            data: {
              pendingManualRecovery: true,
              lastError: "服务重启后任务已暂停，等待手动恢复。",
              heartbeatAt: null,
              cancelRequestedAt: null,
            },
          });
        }

        const allIds = rows.map((item) => item.id);
        await prisma.bookAnalysisSection.updateMany({
          where: {
            analysisId: { in: allIds },
            frozen: false,
            status: "running",
          },
          data: {
            status: "idle",
          },
        });
      }
    } catch (error) {
      if (!isMissingTableError(error)) {
        throw error;
      }
    }
    try {
      await bookAnalysisCharacterAppearanceService.markInterruptedScanJobs();
    } catch (error) {
      if (!isMissingTableError(error)) {
        throw error;
      }
    }
  }

  async recoverTimedOutAnalyses(): Promise<void> {
    const cutoff = new Date(Date.now() - BOOK_ANALYSIS_STALE_TIMEOUT_MS);
    const staleHeartbeatWhere = {
      status: "running" as const,
      pendingManualRecovery: false,
      OR: [
        { heartbeatAt: { lt: cutoff } },
        { heartbeatAt: null, updatedAt: { lt: cutoff } },
      ],
    };

    // Priority: stale running tasks with explicit user cancellation settle as `cancelled`
    // and must never be requeued for automatic retry.
    const staleCancelledRows = await prisma.bookAnalysis.findMany({
      where: {
        ...staleHeartbeatWhere,
        cancelRequestedAt: { not: null },
      },
      select: {
        id: true,
        lastRunAt: true,
      },
    });
    for (const row of staleCancelledRows) {
      const settled = await prisma.$transaction(async (tx) => {
        const updated = await tx.bookAnalysis.updateMany({
          where: {
            id: row.id,
            ...staleHeartbeatWhere,
            cancelRequestedAt: { not: null },
            ...(row.lastRunAt !== undefined ? { lastRunAt: row.lastRunAt } : {}),
          },
          data: {
            status: "cancelled",
            pendingManualRecovery: false,
            reservedTokens: 0, reservationEpoch: { increment: 1 },
            lastError: null,
            heartbeatAt: null,
            currentStage: null,
            currentItemKey: null,
            currentItemLabel: null,
            cancelRequestedAt: null,
          },
        });
        if (updated.count !== 1) {
          return false;
        }
        await tx.bookAnalysisSection.updateMany({
          where: {
            analysisId: row.id,
            frozen: false,
            status: "running",
          },
          data: {
            status: "idle",
          },
        });
        return true;
      });
      if (settled) {
        abortAnalysis(row.id, "cancelled", { expectedRunAt: row.lastRunAt });
      }
    }

    const staleWhere = {
      ...staleHeartbeatWhere,
      cancelRequestedAt: null,
    };
    const rows = await prisma.bookAnalysis.findMany({
      where: staleWhere,
      select: {
        id: true,
        attemptCount: true,
        maxAttempts: true,
        lastRunAt: true,
        currentItemKey: true,
        currentItemLabel: true,
      },
    });

    for (const row of rows) {
      const sectionScope = parseSingleSectionScope(row.currentItemKey);

      if (row.attemptCount < row.maxAttempts) {
        const invalidatedRunAt = nextAnalysisRunStartedAt(row.lastRunAt);
        const claimed = await prisma.$transaction(async (tx) => {
          const updated = await tx.bookAnalysis.updateMany({
            where: {
              id: row.id,
              ...staleWhere,
              attemptCount: row.attemptCount,
              ...(row.lastRunAt !== undefined ? { lastRunAt: row.lastRunAt } : {}),
            },
            data: {
              status: "queued",
              reservedTokens: 0, reservationEpoch: { increment: 1 },
              lastError: null,
              heartbeatAt: null,
              currentStage: null,
              currentItemKey: sectionScope ? row.currentItemKey : null,
              currentItemLabel: sectionScope ? row.currentItemLabel : null,
              cancelRequestedAt: null,
              lastRunAt: invalidatedRunAt,
              attemptCount: { increment: 1 },
            },
          });
          if (updated.count !== 1) {
            return false;
          }

          if (sectionScope) {
            // Preserve valid already-saved single-section results so timeout recovery only
            // finalizes parent status instead of rerunning and re-billing the section.
            const targetSection = await tx.bookAnalysisSection.findUnique({
              where: {
                analysisId_sectionKey: {
                  analysisId: row.id,
                  sectionKey: sectionScope.sectionKey,
                },
              },
              select: {
                id: true,
                status: true,
                frozen: true,
                aiContent: true,
                editedContent: true,
                structuredDataJson: true,
              },
            });
            if (
              targetSection
              && !targetSection.frozen
              && (targetSection.status !== "succeeded" || isEmptySucceededBookAnalysisSection(targetSection))
            ) {
              await tx.bookAnalysisSection.updateMany({
                where: {
                  analysisId: row.id,
                  sectionKey: sectionScope.sectionKey,
                  frozen: false,
                },
                data: {
                  status: "idle",
                },
              });
            }
            return true;
          }

          const sections = await tx.bookAnalysisSection.findMany({
            where: { analysisId: row.id },
            select: {
              id: true,
              status: true,
              frozen: true,
              aiContent: true,
              editedContent: true,
              structuredDataJson: true,
            },
          });
          const emptySucceededSectionIds = sections
            .filter(isEmptySucceededBookAnalysisSection)
            .map((section) => section.id);
          await tx.bookAnalysisSection.updateMany({
            where: {
              analysisId: row.id,
              frozen: false,
              OR: [
                { status: { not: "succeeded" } },
                { id: { in: emptySucceededSectionIds } },
              ],
            },
            data: {
              status: "idle",
            },
          });
          return true;
        });
        if (claimed) {
          abortAnalysis(row.id, "superseded", { expectedRunAt: row.lastRunAt });
          const recoveryTask: AnalysisTask = sectionScope
            ? {
                analysisId: row.id,
                kind: "section",
                sectionKey: sectionScope.sectionKey,
                previousStatus: sectionScope.previousStatus,
                recovery: true,
                queuedRunAt: invalidatedRunAt,
              }
            : { analysisId: row.id, kind: "full", queuedRunAt: invalidatedRunAt };
          this.enqueueRecoveryTask(row.id, recoveryTask);
        }
        continue;
      }

      const settled = await prisma.$transaction(async (tx) => {
        // Check the stale heartbeat before acquiring the write lock changes updatedAt.
        const locked = await lockAnalysisForCompletion(tx, {
          id: row.id,
          ...staleWhere,
          attemptCount: row.attemptCount,
          lastRunAt: row.lastRunAt,
        });
        if (!locked) return false;
        if (sectionScope) {
          const sections = await readCompletionSections(tx, row.id);
          const targetSection = sections.find((item) => item.sectionKey === sectionScope.sectionKey);
          const alreadyFinalizable = Boolean(
            targetSection
            && (
              targetSection.frozen
              || (targetSection.status === "succeeded" && !isEmptySucceededBookAnalysisSection(targetSection))
            ),
          );
          if (alreadyFinalizable) {
            const completion = computeBookAnalysisCompletionState(sections, sectionScope.previousStatus);
            const overview = sections.find((item) => item.sectionKey === "overview");
            const finalized = await tx.bookAnalysis.updateMany({
              where: { id: row.id },
              data: {
                status: completion.status,
                progress: completion.progress,
                reservedTokens: 0, reservationEpoch: { increment: 1 },
                ...(sectionScope.sectionKey === "overview" && overview && !overview.frozen
                  ? { summary: buildAnalysisSummaryFromContent(getEffectiveContent(overview)) }
                  : {}),
                lastError: completion.lastError,
                heartbeatAt: null,
                currentStage: null,
                currentItemKey: null,
                currentItemLabel: null,
                cancelRequestedAt: null,
              },
            });
            return finalized.count === 1;
          }
        }

        const updated = await tx.bookAnalysis.updateMany({
          where: { id: row.id },
          data: {
            status: "failed",
            reservedTokens: 0, reservationEpoch: { increment: 1 },
            lastError: BOOK_ANALYSIS_HEARTBEAT_TIMEOUT_ERROR,
            heartbeatAt: null,
            currentStage: null,
            currentItemKey: null,
            currentItemLabel: null,
            cancelRequestedAt: null,
          },
        });
        if (updated.count !== 1) {
          return false;
        }
        await tx.bookAnalysisSection.updateMany({
          where: {
            analysisId: row.id,
            frozen: false,
            status: "running",
          },
          data: {
            status: "failed",
          },
        });
        return true;
      });
      if (settled) {
        abortAnalysis(row.id, "superseded", { expectedRunAt: row.lastRunAt });
      }
    }

    await bookAnalysisCharacterAppearanceService.markInterruptedScanJobs({
      onlyStaleBefore: new Date(Date.now() - 180_000),
    });
  }
}
