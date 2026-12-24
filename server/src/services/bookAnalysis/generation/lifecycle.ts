import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import type { BookAnalysisStatus } from "@ai-novel/shared/types/bookAnalysis";
import { prisma } from "../../../db/prisma";
import type { BookAnalysisProgressUpdate } from "../shared/bookAnalysis.types";

type AnalysisAbortReason = "cancelled" | "archived" | "superseded";
type AnalysisSupersededReason = "archived" | "superseded" | "paused_for_recovery" | "status_changed" | "generation_mismatch";

interface ActiveAnalysisExecution {
  runId: string;
  controller: AbortController;
}

interface AnalysisExecutionContext {
  analysisId: string;
  runId: string;
  runStartedAt: Date;
  signal: AbortSignal;
}

const activeAnalyses = new Map<string, ActiveAnalysisExecution>();
const analysisExecution = new AsyncLocalStorage<AnalysisExecutionContext>();

const BOOK_ANALYSIS_HEARTBEAT_INTERVAL_MS = 20_000;

export class AnalysisCancelledError extends Error {
  constructor() {
    super("BOOK_ANALYSIS_CANCELLED");
    this.name = "AnalysisCancelledError";
  }
}

export class AnalysisExecutionSupersededError extends Error {
  constructor(readonly reason: AnalysisSupersededReason) {
    super(`BOOK_ANALYSIS_SUPERSEDED:${reason}`);
    this.name = "AnalysisExecutionSupersededError";
  }
}

export function analysisSignal(): AbortSignal | undefined {
  return analysisExecution.getStore()?.signal;
}

export function analysisRunStartedAt(): Date | undefined {
  return analysisExecution.getStore()?.runStartedAt;
}

export function abortAnalysis(analysisId: string, reason: AnalysisAbortReason = "cancelled"): void {
  const active = activeAnalyses.get(analysisId);
  if (!active) {
    return;
  }
  const abortError = reason === "cancelled"
    ? new AnalysisCancelledError()
    : new AnalysisExecutionSupersededError(reason);
  active.controller.abort(abortError);
}

export function isAnalysisExecutionSuperseded(error: unknown): boolean {
  if (error instanceof AnalysisExecutionSupersededError) {
    return true;
  }
  const reason = analysisExecution.getStore()?.signal.reason;
  return reason instanceof AnalysisExecutionSupersededError;
}

export function isAnalysisCancelled(error: unknown): boolean {
  if (isAnalysisExecutionSuperseded(error)) {
    return false;
  }
  return error instanceof AnalysisCancelledError || analysisSignal()?.aborted === true;
}

export function isAnalysisAborted(error: unknown): boolean {
  return isAnalysisCancelled(error) || isAnalysisExecutionSuperseded(error);
}

function buildOwnedRunWhere(
  analysisId: string,
  options: { allowCancelRequested?: boolean; statuses?: BookAnalysisStatus[] } = {},
) {
  const ctx = analysisExecution.getStore();
  const hasOwnedContext = ctx?.analysisId === analysisId;
  return {
    id: analysisId,
    status: {
      in: options.statuses ?? ["queued", "running"],
    },
    pendingManualRecovery: false,
    ...(options.allowCancelRequested ? {} : { cancelRequestedAt: null }),
    ...(hasOwnedContext ? { lastRunAt: ctx.runStartedAt } : {}),
  };
}

export function nextAnalysisRunStartedAt(previousLastRunAt?: Date | null): Date {
  const nowMs = Date.now();
  const previousMs = previousLastRunAt instanceof Date ? previousLastRunAt.getTime() : 0;
  return new Date(Math.max(nowMs, previousMs + 1));
}

export async function claimAnalysisExecution(
  analysisId: string,
  expectedStatus: Exclude<BookAnalysisStatus, "archived" | "cancelled">,
  runStartedAt: Date,
  initialProgress: number,
): Promise<boolean> {
  const claimed = await prisma.bookAnalysis.updateMany({
    where: {
      id: analysisId,
      status: expectedStatus,
      pendingManualRecovery: false,
      cancelRequestedAt: null,
    },
    data: {
      status: "running",
      progress: initialProgress,
      heartbeatAt: new Date(),
      currentStage: "loading_cache",
      currentItemKey: null,
      currentItemLabel: null,
      lastError: null,
      lastRunAt: runStartedAt,
    },
  });
  return claimed.count === 1;
}

export async function updateAnalysisProgress(
  analysisId: string,
  update: BookAnalysisProgressUpdate,
): Promise<void> {
  if (analysisSignal()?.aborted) {
    return;
  }
  await prisma.bookAnalysis.updateMany({
    where: buildOwnedRunWhere(analysisId),
    data: {
      status: "running",
      progress: update.progress,
      heartbeatAt: new Date(),
      currentStage: update.stage,
      currentItemKey: update.itemKey ?? null,
      currentItemLabel: update.itemLabel ?? null,
    },
  });
}

export async function updateAnalysisSummaryIfOwned(
  analysisId: string,
  summary: string | null,
): Promise<boolean> {
  if (analysisSignal()?.aborted) {
    return false;
  }
  const updated = await prisma.bookAnalysis.updateMany({
    where: buildOwnedRunWhere(analysisId),
    data: { summary },
  });
  return updated.count === 1;
}

async function touchAnalysisHeartbeat(analysisId: string): Promise<void> {
  if (analysisSignal()?.aborted) {
    return;
  }
  await prisma.bookAnalysis.updateMany({
    where: buildOwnedRunWhere(analysisId),
    data: {
      status: "running",
      heartbeatAt: new Date(),
    },
  });
}

export async function withAnalysisHeartbeat<T>(
  analysisId: string,
  run: () => Promise<T>,
  options: { runStartedAt?: Date } = {},
): Promise<T> {
  const previous = activeAnalyses.get(analysisId);
  if (previous) {
    previous.controller.abort(new AnalysisExecutionSupersededError("superseded"));
  }

  const runId = randomUUID();
  const runStartedAt = options.runStartedAt ?? new Date();
  const controller = new AbortController();
  const activeEntry: ActiveAnalysisExecution = { runId, controller };
  activeAnalyses.set(analysisId, activeEntry);

  const context: AnalysisExecutionContext = {
    analysisId,
    runId,
    runStartedAt,
    signal: controller.signal,
  };

  // Persisted cancellation, archive, or generation takeover is authoritative across processes.
  const cancellationTimer = setInterval(() => {
    void analysisExecution.run(context, () => ensureNotCancelled(analysisId)).catch((error) => {
      if (error instanceof AnalysisCancelledError || error instanceof AnalysisExecutionSupersededError) {
        controller.abort(error);
      }
    });
  }, 500);
  cancellationTimer.unref?.();

  const timer = setInterval(() => {
    void analysisExecution.run(context, () => touchAnalysisHeartbeat(analysisId)).catch(() => {});
  }, BOOK_ANALYSIS_HEARTBEAT_INTERVAL_MS);
  timer.unref?.();

  try {
    return await analysisExecution.run(context, run);
  } finally {
    clearInterval(timer);
    clearInterval(cancellationTimer);
    if (activeAnalyses.get(analysisId) === activeEntry) {
      activeAnalyses.delete(analysisId);
    }
  }
}

export async function ensureNotCancelled(analysisId: string): Promise<void> {
  const ctx = analysisExecution.getStore();
  if (ctx?.analysisId === analysisId) {
    if (ctx.signal.aborted) {
      const reason = ctx.signal.reason;
      if (reason instanceof Error) {
        throw reason;
      }
      throw new AnalysisCancelledError();
    }
    const active = activeAnalyses.get(analysisId);
    if (active && active.runId !== ctx.runId) {
      throw new AnalysisExecutionSupersededError("superseded");
    }
  } else {
    analysisSignal()?.throwIfAborted();
  }

  const row = await prisma.bookAnalysis.findUnique({
    where: { id: analysisId },
    select: {
      status: true,
      cancelRequestedAt: true,
      pendingManualRecovery: true,
      lastRunAt: true,
    },
  });
  if (!row || row.status === "archived") {
    throw new AnalysisExecutionSupersededError("archived");
  }
  if (row.pendingManualRecovery) {
    throw new AnalysisExecutionSupersededError("paused_for_recovery");
  }
  if (row.status === "cancelled" || row.cancelRequestedAt) {
    throw new AnalysisCancelledError();
  }
  if (row.status !== "queued" && row.status !== "running") {
    throw new AnalysisExecutionSupersededError("status_changed");
  }
  if (
    ctx?.analysisId === analysisId
    && row.lastRunAt instanceof Date
    && row.lastRunAt.getTime() !== ctx.runStartedAt.getTime()
  ) {
    throw new AnalysisExecutionSupersededError("generation_mismatch");
  }
}

export async function finalizeAnalysisStatus(
  analysisId: string,
  data: {
    status: Exclude<BookAnalysisStatus, "queued" | "running" | "archived">;
    progress?: number;
    summary?: string | null;
    lastError?: string | null;
  },
): Promise<boolean> {
  const updated = await prisma.bookAnalysis.updateMany({
    where: buildOwnedRunWhere(analysisId),
    data: {
      status: data.status,
      ...(data.progress !== undefined ? { progress: data.progress } : {}),
      ...(data.summary !== undefined ? { summary: data.summary } : {}),
      lastError: data.lastError ?? null,
      heartbeatAt: null,
      currentStage: null,
      currentItemKey: null,
      currentItemLabel: null,
      cancelRequestedAt: null,
    },
  });
  return updated.count === 1;
}

export async function markSucceeded(analysisId: string, summary?: string | null): Promise<boolean> {
  return finalizeAnalysisStatus(analysisId, {
    status: "succeeded",
    progress: 1,
    ...(summary !== undefined ? { summary } : {}),
    lastError: null,
  });
}

export async function markFailed(analysisId: string, lastError: string): Promise<boolean> {
  // Preserve `progress` and `currentStage` so budget-exceeded / mid-stage failures retain
  // accurate stage context for resume budget estimation and user diagnostics, while clearing
  // active item fields so diagnostics do not display stale in-flight section labels.
  const updated = await prisma.bookAnalysis.updateMany({
    where: buildOwnedRunWhere(analysisId),
    data: {
      status: "failed",
      lastError,
      heartbeatAt: null,
      currentItemKey: null,
      currentItemLabel: null,
      cancelRequestedAt: null,
    },
  });
  return updated.count === 1;
}

export async function markCancelled(analysisId: string, progress?: number): Promise<boolean> {
  const updated = await prisma.bookAnalysis.updateMany({
    where: buildOwnedRunWhere(analysisId, { allowCancelRequested: true }),
    data: {
      status: "cancelled",
      pendingManualRecovery: false,
      ...(progress !== undefined ? { progress } : {}),
      lastError: null,
      heartbeatAt: null,
      currentStage: null,
      currentItemKey: null,
      currentItemLabel: null,
      cancelRequestedAt: null,
    },
  });
  return updated.count === 1;
}
