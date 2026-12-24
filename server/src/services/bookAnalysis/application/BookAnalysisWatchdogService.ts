import { prisma } from "../../../db/prisma";
import { abortAnalysis } from "../generation/lifecycle";
import { isEmptySucceededBookAnalysisSection } from "../shared/bookAnalysis.status";
import { isMissingTableError } from "../shared/bookAnalysis.utils";

const BOOK_ANALYSIS_WATCHDOG_INTERVAL_MS = 15_000;
const BOOK_ANALYSIS_STALE_TIMEOUT_MS = 120_000;

export class BookAnalysisWatchdogService {
  private watchdogTimer: NodeJS.Timeout | null = null;

  constructor(private readonly enqueueFullAnalysis: (analysisId: string) => void) {}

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
      const rows = await prisma.bookAnalysis.findMany({
        where: {
          status: {
            in: ["queued", "running"],
          },
          pendingManualRecovery: false,
        },
        select: { id: true, status: true },
      });
      if (rows.length === 0) {
        return;
      }
      const runningIds = rows.filter((item) => item.status === "running").map((item) => item.id);
      if (runningIds.length > 0) {
        await prisma.bookAnalysis.updateMany({
          where: {
            id: { in: runningIds },
            status: "running",
            pendingManualRecovery: false,
          },
          data: {
            status: "queued",
            pendingManualRecovery: true,
            lastError: "服务重启后任务已暂停，等待手动恢复。",
            heartbeatAt: null,
            currentStage: null,
            currentItemKey: null,
            currentItemLabel: null,
            cancelRequestedAt: null,
          },
        });
        await prisma.bookAnalysisSection.updateMany({
          where: {
            analysisId: { in: runningIds },
            frozen: false,
            status: "running",
          },
          data: {
            status: "idle",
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
          },
          data: {
            pendingManualRecovery: true,
            lastError: "服务重启后任务已暂停，等待手动恢复。",
            heartbeatAt: null,
            cancelRequestedAt: null,
          },
        });
      }
    } catch (error) {
      if (isMissingTableError(error)) {
        return;
      }
      throw error;
    }
  }

  async recoverTimedOutAnalyses(): Promise<void> {
    const cutoff = new Date(Date.now() - BOOK_ANALYSIS_STALE_TIMEOUT_MS);
    const staleWhere = {
      status: "running" as const,
      pendingManualRecovery: false,
      OR: [
        { heartbeatAt: { lt: cutoff } },
        { heartbeatAt: null, updatedAt: { lt: cutoff } },
      ],
    };
    const rows = await prisma.bookAnalysis.findMany({
      where: staleWhere,
      select: {
        id: true,
        attemptCount: true,
        maxAttempts: true,
      },
    });

    for (const row of rows) {
      if (row.attemptCount < row.maxAttempts) {
        const claimed = await prisma.$transaction(async (tx) => {
          const updated = await tx.bookAnalysis.updateMany({
            where: {
              id: row.id,
              ...staleWhere,
              attemptCount: row.attemptCount,
            },
            data: {
              status: "queued",
              lastError: null,
              heartbeatAt: null,
              currentStage: null,
              currentItemKey: null,
              currentItemLabel: null,
              cancelRequestedAt: null,
              attemptCount: { increment: 1 },
            },
          });
          if (updated.count !== 1) {
            return false;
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
          abortAnalysis(row.id, "superseded");
          this.enqueueFullAnalysis(row.id);
        }
        continue;
      }

      const failed = await prisma.$transaction(async (tx) => {
        const updated = await tx.bookAnalysis.updateMany({
          where: {
            id: row.id,
            ...staleWhere,
            attemptCount: row.attemptCount,
          },
          data: {
            status: "failed",
            lastError: "任务心跳超时",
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
      if (failed) {
        abortAnalysis(row.id, "superseded");
      }
    }
  }
}
