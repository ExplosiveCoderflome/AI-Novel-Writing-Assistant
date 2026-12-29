import { randomUUID } from "node:crypto";
import { prisma } from "../../../db/prisma";
import { withSqliteRetry } from "../../../db/sqliteRetry";
import {
  getLlmUsageTrackingContext,
  sumTokenUsage,
  type LlmTokenUsageSnapshot,
} from "../../../llm/usageTracking";
import { withoutExecutionSignal } from "../../../platform/runtime/execution";
import { AppError } from "../../../middleware/errorHandler";
import { withModelRequestGuard } from "../../../platform/llm/retries";
import { runWithInvocationUsageObserver } from "../../../platform/llm/usage";
import { getBookAnalysisReservationStaleMs } from "../shared/bookAnalysis.config";
import {
  extractBookAnalysisErrorTokenUsage,
  throwIfBookAnalysisAborted,
} from "../shared/bookAnalysis.invocation";

export const BOOK_ANALYSIS_BUDGET_EXCEEDED_CODE = "budget_exceeded";

export class BookAnalysisSettlementError extends Error {}

export class BookAnalysisBudgetExceededError extends AppError {
  constructor(
    readonly analysisId: string,
    readonly usedTokens: number,
    readonly budgetTokens: number,
    readonly remainingTokens: number = Math.max(0, budgetTokens - usedTokens),
  ) {
    super(
      `拆书累计用量已达到预算（剩余 ${remainingTokens} tokens）。请调整预算后继续。（${BOOK_ANALYSIS_BUDGET_EXCEEDED_CODE}: ${usedTokens}/${budgetTokens} tokens）`,
      409,
    );
    this.name = "BookAnalysisBudgetExceededError";
  }
}

export function normalizeBookAnalysisBudgetTokens(value: number | null | undefined): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return null;
  }
  const normalized = Math.floor(value);
  return normalized > 0 ? normalized : null;
}

function readUsageTokens(usage: LlmTokenUsageSnapshot | null | undefined): number {
  if (!usage) {
    return 0;
  }
  return Math.max(0, Math.round(usage.totalTokens));
}

const budgetSelection = {
  budgetTokens: true,
  usedTokens: true,
  reservedTokens: true,
  status: true,
  updatedAt: true,
} as const;

export type BookAnalysisBudgetState = {
  budgetTokens: number | null;
  usedTokens: number | null;
  reservedTokens?: number | null;
};

export interface BookAnalysisBudgetSettlementResult {
  state: BookAnalysisBudgetState | null;
  chargedTokens: number;
  releasedTokens: number;
  usageUnknown: boolean;
  duplicateIgnored: boolean;
}

export interface BookAnalysisBudgetReserveOptions {
  /**
   * When true and no other concurrent reservation is active (`reservedTokens === 0`),
   * allow a single call to claim the remaining positive budget slice even when its
   * conservative upper estimate exceeds `remaining`.
   */
  allowLastSlotWhenIdle?: boolean;
  signal?: AbortSignal;
}

export interface BookAnalysisBudgetReservation {
  readonly reservationId: string;
  readonly reservedTokens: number;
  readonly isSettled: boolean;
  /**
   * Expand this active reservation upwards so concurrent workers perceive intermediate
   * consumed usage (e.g. during truncation split recovery) before final settlement.
   * Never shrinks an existing reservation and is a no-op once settled or unreserved.
   */
  syncReservedTokens(minTokens: number): Promise<number>;
  /**
   * Settle this reservation ONCE with actual usage. Safe to call repeatedly; subsequent
   * calls return a duplicate-ignored result without double-charging or double-releasing.
   */
  settle(
    usage: LlmTokenUsageSnapshot | null | undefined,
    options?: {
      enforceBudgetLimit?: boolean;
      usageUnknown?: boolean;
    },
  ): Promise<BookAnalysisBudgetSettlementResult>;
  /**
   * Apply reservation release + usage increment inside a caller-managed Prisma transaction.
   * Call `markCommitted()` only after the surrounding transaction succeeds so a rollback
   * will still be settled cleanly by the caller's `finally` block.
   */
  applySettlementInTransaction(
    tx: BookAnalysisBudgetDbClient,
    usage: LlmTokenUsageSnapshot | null | undefined,
  ): Promise<BookAnalysisBudgetState | null>;
  markCommitted(
    state: BookAnalysisBudgetState | null,
    chargedTokens: number,
    usageUnknown?: boolean,
  ): void;
  /**
   * Release reserved tokens ONCE without charging additional usage (e.g. cancelled before call).
   */
  release(): Promise<BookAnalysisBudgetSettlementResult>;
}

export interface BookAnalysisBudgetRunScope {
  readonly reservation: BookAnalysisBudgetReservation;
  /**
   * Report usage returned by a prompt/writer result (used when the call did not pass through
   * the live `InvocationUsageObserver`, e.g. mocked tests or fallback estimators).
   */
  reportUsage(usage: LlmTokenUsageSnapshot | null | undefined): void;
  /**
   * Synchronize cumulative in-flight usage observed during multi-step recovery into the DB
   * reservation without mutating `reportedUsage` (so settlement never double-counts).
   */
  syncInFlightUsage?(cumulativeUsage: LlmTokenUsageSnapshot | null | undefined): Promise<void>;
  /**
   * Settle inside a caller-managed transaction (e.g. source note or micro-chapter cache save).
   * Must be paired with `markTransactionCommitted()` once the transaction resolves.
   */
  settleInTransaction(
    tx: BookAnalysisBudgetDbClient,
    fallbackUsage?: LlmTokenUsageSnapshot | null,
  ): Promise<BookAnalysisBudgetState | null>;
  markTransactionCommitted(state: BookAnalysisBudgetState | null, fallbackUsage?: LlmTokenUsageSnapshot | null): void;
  /**
   * Current accumulated usage observed from real LLM invocations or reported explicitly.
   */
  getEffectiveUsage(): { usage: LlmTokenUsageSnapshot | null; usageUnknown: boolean };
}

export type BookAnalysisBudgetDbClient = Pick<typeof prisma, "bookAnalysis" | "bookAnalysisReservation" | "$executeRaw">;

// Serialize all changes on the parent before reading or changing its active reservations.
// Raw updates deliberately leave the task heartbeat/updatedAt untouched.
async function lockBudget(db: BookAnalysisBudgetDbClient, analysisId: string) {
  const locked = await db.$executeRaw`UPDATE "BookAnalysis" SET "reservedTokens" = "reservedTokens" WHERE "id" = ${analysisId}`;
  if (!locked) return null;
  const state = await db.bookAnalysis.findUniqueOrThrow({
    where: { id: analysisId }, select: { ...budgetSelection, reservationEpoch: true },
  });
  await db.bookAnalysisReservation.deleteMany({
    where: { analysisId, OR: [
      { epoch: { not: state.reservationEpoch } },
      { heartbeatAt: { lt: new Date(Date.now() - getBookAnalysisReservationStaleMs()) } },
    ] },
  });
  const active = await db.bookAnalysisReservation.aggregate({ where: { analysisId }, _sum: { tokens: true } });
  return { ...state, reservedTokens: active._sum.tokens ?? 0 };
}

async function applyAtomicBudgetDelta(
  analysisId: string, reservationId: string, actual: number, db: BookAnalysisBudgetDbClient,
): Promise<BookAnalysisBudgetState | null> {
  const state = await lockBudget(db, analysisId);
  if (!state) throw new Error("Book analysis missing during settlement");
  const own = await db.bookAnalysisReservation.findUnique({ where: { id: reservationId } });
  // A reclaimed handle can still report real usage, but cannot release a successor's tokens.
  const remaining = state.reservedTokens - (own?.tokens ?? 0);
  if (own) await db.bookAnalysisReservation.delete({ where: { id: reservationId } });
  await db.$executeRaw`UPDATE "BookAnalysis" SET "reservedTokens" = ${remaining},
    "usedTokens" = COALESCE("usedTokens", 0) + ${actual} WHERE "id" = ${analysisId}`;
  return { ...state, reservedTokens: remaining, usedTokens: (state.usedTokens ?? 0) + actual };
}

export class BookAnalysisBudgetGuard {
  constructor(private readonly analysisId: string) {}

  async onSectionFinished(usage: LlmTokenUsageSnapshot | null | undefined): Promise<void> {
    this.assertWithinBudget(await this.recordUsage(usage));
  }

  async assertCanDispatch(): Promise<void> {
    const state = await withSqliteRetry(() => prisma.$transaction(async (tx) => {
      const current = await lockBudget(tx, this.analysisId);
      if (current) await tx.$executeRaw`UPDATE "BookAnalysis" SET "reservedTokens" = ${current.reservedTokens} WHERE "id" = ${this.analysisId}`;
      return current;
    }), { label: "book-analysis-budget-check" });
    const committed = (state?.usedTokens ?? 0) + Math.max(0, state?.reservedTokens ?? 0);
    if (state?.budgetTokens && committed >= state.budgetTokens) {
      throw new BookAnalysisBudgetExceededError(this.analysisId, committed, state.budgetTokens);
    }
  }

  /**
   * Atomically reserves `estimatedTokens` in the database so concurrent workers (across
   * threads or server instances) cannot simultaneously pass budget checks and overshoot
   * `budgetTokens`.
   */
  async reserve(
    estimatedTokens: number,
    options: BookAnalysisBudgetReserveOptions = {},
  ): Promise<BookAnalysisBudgetReservation> {
    throwIfBookAnalysisAborted(options.signal);
    const requested = Math.max(1, Math.floor(estimatedTokens));

    const reservationId = randomUUID();
    const stage = getLlmUsageTrackingContext()?.stage;
    const independent = stage?.startsWith("book_analysis.helper.") || stage === "book_analysis.section_optimize";
    const reservedCount = await withSqliteRetry(() => prisma.$transaction(async (tx) => {
      const state = await lockBudget(tx, this.analysisId);
      if (!state || state.budgetTokens == null) return 0;
      const committed = (state.usedTokens ?? 0) + state.reservedTokens;
      const remaining = state.budgetTokens - committed;
      if (remaining <= 0 || (requested > remaining && !(options.allowLastSlotWhenIdle && !state.reservedTokens))) {
        throw new BookAnalysisBudgetExceededError(this.analysisId, committed, state.budgetTokens);
      }
      const tokens = Math.min(requested, remaining);
      await tx.bookAnalysisReservation.create({ data: {
        id: reservationId, analysisId: this.analysisId, tokens, heartbeatAt: new Date(),
        epoch: independent ? null : state.reservationEpoch,
      } });
      await tx.$executeRaw`UPDATE "BookAnalysis" SET "reservedTokens" = ${state.reservedTokens + tokens} WHERE "id" = ${this.analysisId}`;
      return tokens;
    }), { label: "book-analysis-budget-reserve" });
    return this.createReservationHandle(reservationId, reservedCount);
  }

  /**
   * Executes an LLM operation under:
   * 1. Atomic DB budget reservation (`reserve` -> `settle`/`release` in `finally`),
   * 2. Per-invocation real usage observation deduplicated by `invocationId` (capturing initial,
   *    repair, semantic retry, partial, cancelled, and failed calls),
   * 3. Per-physical-request budget re-check before automatic retries / repairs (`withModelRequestGuard`).
   */
  async runWithReservation<T>(
    options: {
      estimatedTokens: number;
      allowLastSlotWhenIdle?: boolean;
      enforceBudgetLimit?: boolean;
      signal?: AbortSignal;
    },
    runner: (scope: BookAnalysisBudgetRunScope) => Promise<T>,
  ): Promise<T> {
    throwIfBookAnalysisAborted(options.signal);
    const reservation = await this.reserve(options.estimatedTokens, {
      allowLastSlotWhenIdle: options.allowLastSlotWhenIdle ?? true,
      signal: options.signal,
    });

    const seenInvocationIds = new Set<string>();
    let observedUsage: LlmTokenUsageSnapshot | null = null;
    let observedInvocationCount = 0;
    let usageUnknownCount = 0;
    let reportedUsage: LlmTokenUsageSnapshot | null = null;
    let inFlightReportedTokens = 0;
    let physicalRequestCount = 0;
    let settledState: BookAnalysisBudgetState | null = null;

    const getEffectiveUsage = (): { usage: LlmTokenUsageSnapshot | null; usageUnknown: boolean } => {
      if (observedInvocationCount > 0) {
        const observedTokens = readUsageTokens(observedUsage);
        if (observedTokens > 0) {
          return { usage: observedUsage, usageUnknown: false };
        }
        if (readUsageTokens(reportedUsage) > 0) {
          return { usage: reportedUsage, usageUnknown: false };
        }
        return { usage: null, usageUnknown: usageUnknownCount > 0 };
      }
      return {
        usage: reportedUsage,
        usageUnknown: false,
      };
    };

    const scope: BookAnalysisBudgetRunScope = {
      reservation,
      reportUsage: (usage) => {
        if (!usage) {
          return;
        }
        reportedUsage = sumTokenUsage(reportedUsage, usage);
      },
      syncInFlightUsage: async (cumulativeUsage) => {
        const reported = readUsageTokens(cumulativeUsage);
        if (reported > inFlightReportedTokens) {
          inFlightReportedTokens = reported;
        }
        const currentConsumed = Math.max(readUsageTokens(observedUsage), inFlightReportedTokens);
        if (currentConsumed > 0) {
          await reservation.syncReservedTokens(currentConsumed);
        }
      },
      settleInTransaction: async (tx, fallbackUsage) => {
        if (fallbackUsage && observedInvocationCount === 0 && readUsageTokens(reportedUsage) === 0) {
          reportedUsage = fallbackUsage;
        }
        const effective = getEffectiveUsage();
        return reservation.applySettlementInTransaction(tx, effective.usage);
      },
      markTransactionCommitted: (state, fallbackUsage) => {
        if (fallbackUsage && observedInvocationCount === 0 && readUsageTokens(reportedUsage) === 0) {
          reportedUsage = fallbackUsage;
        }
        const effective = getEffectiveUsage();
        settledState = state;
        reservation.markCommitted(state, readUsageTokens(effective.usage), effective.usageUnknown);
      },
      getEffectiveUsage,
    };

    const heartbeat = reservation.reservedTokens ? setInterval(() => {
      void withoutExecutionSignal(async () => prisma.bookAnalysisReservation.updateMany({
        where: { id: reservation.reservationId }, data: { heartbeatAt: new Date() },
      })).catch((error) => console.warn("[book-analysis.budget] reservation heartbeat failed", error));
    }, Math.min(30_000, Math.floor(getBookAnalysisReservationStaleMs() / 3))) : null;
    heartbeat?.unref();
    let failed = false;
    try {
      const result = await runWithInvocationUsageObserver((record) => {
        if (seenInvocationIds.has(record.invocationId)) {
          return;
        }
        seenInvocationIds.add(record.invocationId);
        observedInvocationCount += 1;
        if (record.usage && readUsageTokens(record.usage) > 0) {
          observedUsage = sumTokenUsage(observedUsage, record.usage);
        } else {
          usageUnknownCount += 1;
        }
      }, () => withModelRequestGuard(async () => {
        throwIfBookAnalysisAborted(options.signal);
        physicalRequestCount += 1;
        if (physicalRequestCount === 1) {
          return;
        }
        // Re-check budget independently before every automatic retry / JSON repair / fallback call.
        const state = await prisma.bookAnalysis.findUnique({
          where: { id: this.analysisId },
          select: budgetSelection,
        });
        if (!state || state.budgetTokens == null) {
          return;
        }
        const otherReserved = Math.max(0, (state.reservedTokens ?? 0) - reservation.reservedTokens);
        const inFlightObserved = Math.max(readUsageTokens(observedUsage), inFlightReportedTokens);
        const projectedUsed = Math.max(0, state.usedTokens ?? 0) + otherReserved + inFlightObserved;
        if (projectedUsed >= state.budgetTokens) {
          throw new BookAnalysisBudgetExceededError(
            this.analysisId,
            projectedUsed,
            state.budgetTokens,
            0,
          );
        }
      }, () => runner(scope)));
      return result;
    } catch (error) {
      failed = true;
      if (readUsageTokens(observedUsage) === 0) {
        const errorUsage = extractBookAnalysisErrorTokenUsage(error);
        if (errorUsage && readUsageTokens(reportedUsage) === 0) {
          reportedUsage = errorUsage;
        }
      }
      throw error;
    } finally {
      if (heartbeat) clearInterval(heartbeat);
      if (!reservation.isSettled) {
        const effective = getEffectiveUsage();
        const settled = await reservation.settle(effective.usage, {
          enforceBudgetLimit: false, usageUnknown: effective.usageUnknown,
        });
        settledState = settled.state;
      }
      if (!failed && options.enforceBudgetLimit !== false) {
        this.assertWithinBudget(settledState);
      }
    }
  }

  async recordUsage(
    usage: LlmTokenUsageSnapshot | null | undefined,
    db: BookAnalysisBudgetDbClient = prisma,
  ): Promise<BookAnalysisBudgetState | null> {
    const tokenCount = readUsageTokens(usage);
    // Initialize legacy NULL counters without overwriting another completed call.
    if (tokenCount > 0) {
      await db.bookAnalysis.updateMany({
        where: { id: this.analysisId, usedTokens: null },
        data: { usedTokens: 0 },
      });
    }
    return tokenCount > 0
      ? db.bookAnalysis.update({
          where: { id: this.analysisId },
          data: { usedTokens: { increment: tokenCount } },
          select: { budgetTokens: true, usedTokens: true, reservedTokens: true },
        })
      : db.bookAnalysis.findUnique({
          where: { id: this.analysisId },
          select: { budgetTokens: true, usedTokens: true, reservedTokens: true },
        });
  }

  assertWithinBudget(state: BookAnalysisBudgetState | null): void {
    const usedTokens = state?.usedTokens ?? 0;
    if (state?.budgetTokens && usedTokens > state.budgetTokens) {
      throw new BookAnalysisBudgetExceededError(this.analysisId, usedTokens, state.budgetTokens, 0);
    }
  }

  private createReservationHandle(reservationId: string, reservedTokens: number): BookAnalysisBudgetReservation {
    const analysisId = this.analysisId;
    const hasReservation = reservedTokens > 0;
    let currentReservedTokens = reservedTokens;
    let settled = false;
    let settlementPromise: Promise<BookAnalysisBudgetSettlementResult> | null = null;
    let lastState: BookAnalysisBudgetState | null = null;

    const syncReservedTokens = async (minTokens: number): Promise<number> => {
      const target = Math.floor(minTokens);
      if (settled || !hasReservation || currentReservedTokens <= 0 || !Number.isFinite(target) || target <= currentReservedTokens) {
        return currentReservedTokens;
      }
      const updatedTokens = await withSqliteRetry(() => prisma.$transaction(async (tx) => {
        const state = await lockBudget(tx, analysisId);
        if (!state || state.budgetTokens == null) {
          return currentReservedTokens;
        }
        const own = await tx.bookAnalysisReservation.findUnique({ where: { id: reservationId } });
        if (!own) {
          return currentReservedTokens;
        }
        const nextTokens = Math.max(own.tokens, target);
        if (nextTokens === own.tokens) {
          return own.tokens;
        }
        const delta = nextTokens - own.tokens;
        await tx.bookAnalysisReservation.update({
          where: { id: reservationId },
          data: { tokens: nextTokens, heartbeatAt: new Date() },
        });
        await tx.$executeRaw`UPDATE "BookAnalysis" SET "reservedTokens" = ${state.reservedTokens + delta} WHERE "id" = ${analysisId}`;
        return nextTokens;
      }), { label: "book-analysis-budget-sync" });
      if (updatedTokens > currentReservedTokens) {
        currentReservedTokens = updatedTokens;
      }
      return currentReservedTokens;
    };

    const settleOnce = async (
      usage: LlmTokenUsageSnapshot | null | undefined,
      options: { enforceBudgetLimit?: boolean; usageUnknown?: boolean } = {},
    ): Promise<BookAnalysisBudgetSettlementResult> => {
      if (settled) {
        return {
          state: lastState,
          chargedTokens: 0,
          releasedTokens: 0,
          usageUnknown: false,
          duplicateIgnored: true,
        };
      }
      if (settlementPromise) {
        await settlementPromise;
        return {
          state: lastState,
          chargedTokens: 0,
          releasedTokens: 0,
          usageUnknown: false,
          duplicateIgnored: true,
        };
      }
      const tokenCount = readUsageTokens(usage);
      const usageUnknown = Boolean(options.usageUnknown && tokenCount === 0);
      if (usageUnknown) {
        console.warn("[book-analysis.budget] provider reported no token usage; marking usage as unknown", {
          analysisId,
          reservationId,
          releasedTokens: currentReservedTokens,
        });
      }
      settlementPromise = withoutExecutionSignal(() => withSqliteRetry(
        () => hasReservation
          ? prisma.$transaction((tx) => applyAtomicBudgetDelta(analysisId, reservationId, tokenCount, tx))
          : this.recordUsage(usage),
        { label: "book-analysis-budget-settle" },
      )).catch((error: unknown) => {
        throw new BookAnalysisSettlementError(error instanceof Error ? error.message : String(error), { cause: error });
      }).then((state) => {
        settled = true;
        lastState = state;
        return {
          state,
          chargedTokens: tokenCount,
          releasedTokens: currentReservedTokens,
          usageUnknown,
          duplicateIgnored: false,
        };
      }).finally(() => {
        settlementPromise = null;
      });

      const result = await settlementPromise;
      if (options.enforceBudgetLimit) {
        this.assertWithinBudget(result.state);
      }
      return result;
    };

    return {
      reservationId,
      get reservedTokens() {
        return currentReservedTokens;
      },
      get isSettled() {
        return settled;
      },
      syncReservedTokens,
      settle: settleOnce,
      applySettlementInTransaction: async (tx, usage) => {
        if (settled) {
          return lastState;
        }
        const tokenCount = readUsageTokens(usage);
        return hasReservation ? applyAtomicBudgetDelta(analysisId, reservationId, tokenCount, tx) : this.recordUsage(usage, tx);
      },
      markCommitted: (state, _chargedTokens, usageUnknown = false) => {
        settled = true;
        lastState = state;
        if (usageUnknown) {
          console.warn("[book-analysis.budget] provider reported no token usage; marking usage as unknown", {
            analysisId,
            reservationId,
            releasedTokens: currentReservedTokens,
          });
        }
      },
      release: () => settleOnce(null, { enforceBudgetLimit: false, usageUnknown: false }),
    };
  }
}
