import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import type { BookAnalysisSectionKey, BookAnalysisStatus } from "@ai-novel/shared/types/bookAnalysis";
import { prisma } from "../../../db/prisma";
import { computeBookAnalysisCompletionState } from "../shared/bookAnalysis.status";
import { BOOK_ANALYSIS_STAGES, runBookAnalysisTrackedScope } from "../shared/bookAnalysis.invocation";
import { buildAnalysisSummaryFromContent, getEffectiveContent } from "../shared/bookAnalysis.utils";
import type { BookAnalysisProgressUpdate } from "../shared/bookAnalysis.types";

type AnalysisAbortReason = "cancelled" | "archived" | "superseded";
type AnalysisSupersededReason = "archived" | "superseded" | "paused_for_recovery" | "status_changed" | "generation_mismatch";

interface ActiveAnalysisExecution {
  runId: string;
  runStartedAt: Date;
  controller: AbortController;
}

export interface AbortAnalysisOptions {
  /**
   * Abort only when the active in-process execution matches this exact `runStartedAt`.
   */
  expectedRunAt?: Date | null;
  /**
   * Abort only when the active in-process execution started at or before this timestamp.
   */
  maxRunAt?: Date | null;
}

interface AnalysisExecutionContext {
  analysisId: string;
  runId: string;
  runStartedAt: Date;
  signal: AbortSignal;
}

const activeAnalyses = new Map<string, ActiveAnalysisExecution>();
const claimedQueuedTokens = new Map<string, { queuedRunAtMs: number; runStartedAtMs: number }>();
const analysisExecution = new AsyncLocalStorage<AnalysisExecutionContext>();

const BOOK_ANALYSIS_HEARTBEAT_INTERVAL_MS = 20_000;
const MAX_CLAIMED_QUEUED_TOKENS = 1000;

function recordClaimedQueuedToken(analysisId: string, queuedRunAtMs: number, runStartedAtMs: number): void {
  claimedQueuedTokens.delete(analysisId);
  claimedQueuedTokens.set(analysisId, { queuedRunAtMs, runStartedAtMs });
  while (claimedQueuedTokens.size > MAX_CLAIMED_QUEUED_TOKENS) {
    const oldestKey = claimedQueuedTokens.keys().next().value;
    if (oldestKey === undefined) {
      break;
    }
    claimedQueuedTokens.delete(oldestKey);
  }
}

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

export function abortAnalysis(
  analysisId: string,
  reason: AnalysisAbortReason = "cancelled",
  options: AbortAnalysisOptions = {},
): boolean {
  const active = activeAnalyses.get(analysisId);
  if (!active) {
    return false;
  }
  if (options.expectedRunAt !== undefined) {
    if (
      !(options.expectedRunAt instanceof Date)
      || active.runStartedAt.getTime() !== options.expectedRunAt.getTime()
    ) {
      return false;
    }
  }
  if (options.maxRunAt !== undefined) {
    if (
      !(options.maxRunAt instanceof Date)
      || active.runStartedAt.getTime() > options.maxRunAt.getTime()
    ) {
      return false;
    }
  }
  const abortError = reason === "cancelled"
    ? new AnalysisCancelledError()
    : new AnalysisExecutionSupersededError(reason);
  active.controller.abort(abortError);
  return true;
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
  options: { allowCancelRequested?: boolean; allowQueuedWithoutContext?: boolean } = {},
) {
  const ctx = analysisExecution.getStore();
  const hasOwnedContext = ctx?.analysisId === analysisId;
  return {
    id: analysisId,
    status: hasOwnedContext
      ? ("running" as const)
      : options.allowQueuedWithoutContext
        ? { in: ["queued", "running"] as BookAnalysisStatus[] }
        : ("running" as const),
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

export function wasRunClaimedFromQueuedToken(
  analysisId: string,
  queuedRunAt: Date | null | undefined,
  currentRunAt: Date | null | undefined,
): boolean {
  if (!(queuedRunAt instanceof Date) || !(currentRunAt instanceof Date)) {
    return false;
  }
  const entry = claimedQueuedTokens.get(analysisId);
  return Boolean(
    entry
    && entry.queuedRunAtMs === queuedRunAt.getTime()
    && entry.runStartedAtMs === currentRunAt.getTime(),
  );
}

export async function claimAnalysisExecution(
  analysisId: string,
  expectedStatus: Exclude<BookAnalysisStatus, "running" | "archived" | "cancelled">,
  runStartedAt: Date,
  initialProgress: number,
  options: {
    expectedLastRunAt?: Date | null;
    currentItemKey?: string | null;
    currentItemLabel?: string | null;
  } = {},
): Promise<boolean> {
  const claimed = await prisma.bookAnalysis.updateMany({
    where: {
      id: analysisId,
      status: expectedStatus,
      pendingManualRecovery: false,
      cancelRequestedAt: null,
      ...(options.expectedLastRunAt !== undefined ? { lastRunAt: options.expectedLastRunAt } : {}),
    },
    data: {
      status: "running",
      progress: initialProgress,
      heartbeatAt: new Date(),
      currentStage: "loading_cache",
      currentItemKey: options.currentItemKey ?? null,
      currentItemLabel: options.currentItemLabel ?? null,
      lastError: null,
      lastRunAt: runStartedAt,
    },
  });
  if (claimed.count === 1 && options.expectedLastRunAt instanceof Date) {
    recordClaimedQueuedToken(analysisId, options.expectedLastRunAt.getTime(), runStartedAt.getTime());
  }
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
  const activeEntry: ActiveAnalysisExecution = { runId, runStartedAt, controller };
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
    return await runBookAnalysisTrackedScope(
      analysisId,
      BOOK_ANALYSIS_STAGES.root,
      () => analysisExecution.run(context, run),
    );
  } finally {
    clearInterval(timer);
    clearInterval(cancellationTimer);
    if (activeAnalyses.get(analysisId) === activeEntry) {
      activeAnalyses.delete(analysisId);
    }
  }
}

async function classifyUnownedRunError(analysisId: string): Promise<Error> {
  const ctx = analysisExecution.getStore();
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
    return new AnalysisExecutionSupersededError("archived");
  }
  if (row.pendingManualRecovery) {
    return new AnalysisExecutionSupersededError("paused_for_recovery");
  }
  if (row.status === "cancelled" || row.cancelRequestedAt) {
    return new AnalysisCancelledError();
  }
  if (
    ctx?.analysisId === analysisId
    && row.lastRunAt instanceof Date
    && row.lastRunAt.getTime() !== ctx.runStartedAt.getTime()
  ) {
    return new AnalysisExecutionSupersededError("generation_mismatch");
  }
  if (row.status !== "running") {
    return new AnalysisExecutionSupersededError("status_changed");
  }
  return new AnalysisExecutionSupersededError("superseded");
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
  if (ctx?.analysisId === analysisId) {
    if (row.status !== "running") {
      throw new AnalysisExecutionSupersededError("status_changed");
    }
    if (row.lastRunAt instanceof Date && row.lastRunAt.getTime() !== ctx.runStartedAt.getTime()) {
      throw new AnalysisExecutionSupersededError("generation_mismatch");
    }
  } else if (row.status !== "queued" && row.status !== "running") {
    throw new AnalysisExecutionSupersededError("status_changed");
  }
}

export interface OwnedSectionWriteResult {
  applied: boolean;
  frozenSkipped: boolean;
  editedContent?: string | null;
}

/**
 * Atomically verifies that this execution generation still owns the active analysis row
 * AND that the target section is still unfrozen before persisting section state or content.
 * Throws `AnalysisCancelledError` or `AnalysisExecutionSupersededError` if ownership was lost.
 */
export async function writeOwnedSectionUpdate(
  analysisId: string,
  sectionKey: BookAnalysisSectionKey,
  data: Prisma.BookAnalysisSectionUpdateManyMutationInput,
  options: {
    buildOverviewSummary?: (editedContent: string | null) => string | null;
  } = {},
): Promise<OwnedSectionWriteResult> {
  const ctx = analysisExecution.getStore();
  if (ctx?.analysisId === analysisId) {
    if (ctx.signal.aborted) {
      const reason = ctx.signal.reason;
      throw reason instanceof Error ? reason : new AnalysisCancelledError();
    }
    const active = activeAnalyses.get(analysisId);
    if (active && active.runId !== ctx.runId) {
      throw new AnalysisExecutionSupersededError("superseded");
    }
  }

  const ownedWhere = buildOwnedRunWhere(analysisId);
  const txResult = await prisma.$transaction(async (tx) => {
    const owned = await tx.bookAnalysis.updateMany({
      where: ownedWhere,
      data: { heartbeatAt: new Date() },
    });
    if (owned.count !== 1) {
      return { owned: false as const, applied: false, frozenSkipped: false, editedContent: null };
    }

    const updatedSection = await tx.bookAnalysisSection.updateMany({
      where: {
        analysisId,
        sectionKey,
        frozen: false,
      },
      data,
    });
    if (updatedSection.count !== 1) {
      return { owned: true as const, applied: false, frozenSkipped: true, editedContent: null };
    }

    let editedContent: string | null = null;
    if (options.buildOverviewSummary) {
      const sectionRow = await tx.bookAnalysisSection.findUnique({
        where: {
          analysisId_sectionKey: {
            analysisId,
            sectionKey,
          },
        },
        select: { editedContent: true },
      });
      editedContent = sectionRow?.editedContent ?? null;
      const summary = options.buildOverviewSummary(editedContent);
      await tx.bookAnalysis.updateMany({
        where: ownedWhere,
        data: { summary },
      });
    }

    return { owned: true as const, applied: true, frozenSkipped: false, editedContent };
  });

  if (!txResult.owned) {
    throw await classifyUnownedRunError(analysisId);
  }

  return {
    applied: txResult.applied,
    frozenSkipped: txResult.frozenSkipped,
    editedContent: txResult.editedContent,
  };
}

// Every writer takes the parent row first (PostgreSQL row lock / SQLite writer lock).
// A numeric no-op acquires the lock without replacing a concurrent progress value.
export async function lockAnalysisForCompletion(tx: Prisma.TransactionClient, where: Prisma.BookAnalysisWhereInput) {
  const locked = await tx.bookAnalysis.updateMany({ where, data: { progress: { increment: 0 } } });
  return locked.count === 1;
}

export function readCompletionSections(tx: Prisma.TransactionClient, analysisId: string) {
  return tx.bookAnalysisSection.findMany({
    where: { analysisId },
    select: {
      sectionKey: true,
      status: true,
      frozen: true,
      aiContent: true,
      editedContent: true,
      structuredDataJson: true,
    },
  });
}

export interface SectionFailure {
  sectionKey: string;
  message: string;
}

export async function finalizeAnalysisFromSections(
  analysisId: string,
  options: {
    previousStatus?: BookAnalysisStatus;
    refreshOverview?: boolean;
    failures?: SectionFailure[];
  } = {},
): Promise<void> {
  const finalized = await prisma.$transaction(async (tx) => {
    if (!await lockAnalysisForCompletion(tx, buildOwnedRunWhere(analysisId))) return false;
    const sections = await readCompletionSections(tx, analysisId);
    const completion = computeBookAnalysisCompletionState(sections, options.previousStatus);
    const overview = sections.find((section) => section.sectionKey === "overview");
    const failures = (options.failures ?? []).filter((failure) => {
      const section = sections.find((item) => item.sectionKey === failure.sectionKey);
      if (!section?.frozen) return true;
      console.warn("[book-analysis] Ignored late failure for frozen section", analysisId, failure.sectionKey);
      return false;
    });
    return finalizeAnalysisStatus(analysisId, {
      ...completion,
      ...(failures.length ? {
        status: "failed" as const,
        lastError: failures.map((item) => item.message).join(" | "),
      } : {}),
      ...(options.refreshOverview && overview && !overview.frozen && overview.status === "succeeded"
        ? { summary: buildAnalysisSummaryFromContent(getEffectiveContent(overview)) }
        : {}),
    }, tx);
  });
  if (!finalized) await reconcileUnownedFinalize(analysisId);
}

export async function finalizeAnalysisStatus(
  analysisId: string,
  data: {
    status: Exclude<BookAnalysisStatus, "queued" | "running" | "archived">;
    progress?: number;
    summary?: string | null;
    lastError?: string | null;
  },
  db: Pick<Prisma.TransactionClient, "bookAnalysis"> = prisma,
): Promise<boolean> {
  const updated = await db.bookAnalysis.updateMany({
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

/**
 * When a terminal status write (finalizeAnalysisStatus / markFailed) is rejected by the
 * fenced WHERE clause, inspect the persisted state according to strict priority:
 * archived > cancelled > pendingManualRecovery > superseded.
 * If this generation is still the active owner and a cancel was requested right at the boundary,
 * finalize it cleanly as `cancelled` so it cannot stay stuck in `running`.
 */
export async function reconcileUnownedFinalize(analysisId: string): Promise<void> {
  const ctx = analysisExecution.getStore();
  const row = await prisma.bookAnalysis.findUnique({
    where: { id: analysisId },
    select: {
      status: true,
      cancelRequestedAt: true,
      pendingManualRecovery: true,
      lastRunAt: true,
    },
  });
  if (!row || row.status === "archived" || row.pendingManualRecovery) {
    return;
  }
  if (
    ctx?.analysisId === analysisId
    && row.lastRunAt instanceof Date
    && row.lastRunAt.getTime() !== ctx.runStartedAt.getTime()
  ) {
    return;
  }
  if (row.status === "running" && row.cancelRequestedAt) {
    await markCancelled(analysisId);
  }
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
  const ownedWhere = buildOwnedRunWhere(analysisId, { allowCancelRequested: true, allowQueuedWithoutContext: true });
  return prisma.$transaction(async (tx) => {
    const updated = await tx.bookAnalysis.updateMany({
      where: ownedWhere,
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
    if (updated.count !== 1) {
      return false;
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
    return true;
  });
}
