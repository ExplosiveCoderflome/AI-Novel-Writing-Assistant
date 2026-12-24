import { randomUUID } from "node:crypto";
import { prisma } from "../../../db/prisma";
import { withSqliteRetry } from "../../../db/sqliteRetry";
import {
  sumTokenUsage,
  type LlmTokenUsageSnapshot,
} from "../../../llm/usageTracking";
import { AppError } from "../../../middleware/errorHandler";
import { withModelRequestGuard } from "../../../platform/llm/retries";
import { runWithInvocationUsageObserver } from "../../../platform/llm/usage";
import { getBookAnalysisReservationStaleMs } from "../shared/bookAnalysis.config";
import {
  extractBookAnalysisErrorTokenUsage,
  throwIfBookAnalysisAborted,
} from "../shared/bookAnalysis.invocation";

export const BOOK_ANALYSIS_BUDGET_EXCEEDED_CODE = "budget_exceeded";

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

export type BookAnalysisBudgetDbClient = Pick<typeof prisma, "bookAnalysis"> & {
  $executeRaw?: typeof prisma.$executeRaw;
};

async function applyAtomicBudgetDelta(
  analysisId: string,
  reservedToRelease: number,
  actualTokensToAdd: number,
  db: BookAnalysisBudgetDbClient = prisma,
): Promise<BookAnalysisBudgetState | null> {
  const release = Math.max(0, Math.floor(reservedToRelease));
  const add = Math.max(0, Math.floor(actualTokensToAdd));

  if (release === 0 && add === 0) {
    return db.bookAnalysis.findUnique({
      where: { id: analysisId },
      select: { budgetTokens: true, usedTokens: true, reservedTokens: true },
    });
  }

  if (release > 0 && typeof db.$executeRaw === "function") {
    const affected = await db.$executeRaw`
      UPDATE "BookAnalysis"
      SET
        "reservedTokens" = CASE WHEN "reservedTokens" >= ${release} THEN "reservedTokens" - ${release} ELSE 0 END,
        "usedTokens" = COALESCE("usedTokens", 0) + ${add}
      WHERE "id" = ${analysisId}
    `;
    if (Number(affected) > 0) {
      return db.bookAnalysis.findUnique({
        where: { id: analysisId },
        select: { budgetTokens: true, usedTokens: true, reservedTokens: true },
      });
    }
  }

  // Fallback for mocked unit tests where the analysis ID is not persisted in the temp SQLite DB.
  if (add > 0) {
    await db.bookAnalysis.updateMany({
      where: { id: analysisId, usedTokens: null },
      data: { usedTokens: 0 },
    });
    return db.bookAnalysis.update({
      where: { id: analysisId },
      data: { usedTokens: { increment: add } },
      select: { budgetTokens: true, usedTokens: true, reservedTokens: true },
    });
  }

  return db.bookAnalysis.findUnique({
    where: { id: analysisId },
    select: { budgetTokens: true, usedTokens: true, reservedTokens: true },
  });
}

export class BookAnalysisBudgetGuard {
  constructor(private readonly analysisId: string) {}

  async onSectionFinished(usage: LlmTokenUsageSnapshot | null | undefined): Promise<void> {
    this.assertWithinBudget(await this.recordUsage(usage));
  }

  async assertCanDispatch(): Promise<void> {
    let state = await prisma.bookAnalysis.findUnique({
      where: { id: this.analysisId },
      select: budgetSelection,
    });
    if (await this.reclaimStaleReservationFromState(state)) {
      state = await prisma.bookAnalysis.findUnique({
        where: { id: this.analysisId },
        select: budgetSelection,
      });
    }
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

    const reservedCount = await withSqliteRetry(async () => {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        if (typeof prisma.$executeRaw === "function") {
          const reservedPrimary = await prisma.$executeRaw`
            UPDATE "BookAnalysis"
            SET "reservedTokens" = "reservedTokens" + ${requested}
            WHERE "id" = ${this.analysisId}
              AND "budgetTokens" IS NOT NULL
              AND COALESCE("usedTokens", 0) + "reservedTokens" + ${requested} <= "budgetTokens"
          `;
          if (Number(reservedPrimary) === 1) {
            return requested;
          }
        }

        const state = await prisma.bookAnalysis.findUnique({
          where: { id: this.analysisId },
          select: budgetSelection,
        });
        if (!state || state.budgetTokens == null) {
          return 0;
        }

        if (attempt === 0 && await this.reclaimStaleReservationFromState(state)) {
          continue;
        }

        const used = Math.max(0, state.usedTokens ?? 0);
        const activeReserved = Math.max(0, state.reservedTokens ?? 0);
        const remaining = state.budgetTokens - used - activeReserved;
        if (remaining <= 0) {
          throw new BookAnalysisBudgetExceededError(this.analysisId, used + activeReserved, state.budgetTokens, 0);
        }

        if (typeof prisma.$executeRaw === "function") {
          // Distinguish a mocked unit-test row (absent from the underlying DB) from real DB contention.
          const rowExists = await prisma.$executeRaw`
            UPDATE "BookAnalysis"
            SET "reservedTokens" = "reservedTokens"
            WHERE "id" = ${this.analysisId}
          `;
          if (Number(rowExists) === 0) {
            return 0;
          }
        }

        if (options.allowLastSlotWhenIdle && activeReserved === 0 && typeof prisma.$executeRaw === "function") {
          const finalSlice = Math.min(requested, remaining);
          const reservedFinal = await prisma.$executeRaw`
            UPDATE "BookAnalysis"
            SET "reservedTokens" = "reservedTokens" + ${finalSlice}
            WHERE "id" = ${this.analysisId}
              AND "budgetTokens" IS NOT NULL
              AND "reservedTokens" = 0
              AND COALESCE("usedTokens", 0) + ${finalSlice} <= "budgetTokens"
          `;
          if (Number(reservedFinal) === 1) {
            return finalSlice;
          }
          const latest = await prisma.bookAnalysis.findUnique({
            where: { id: this.analysisId },
            select: budgetSelection,
          });
          const latestUsed = Math.max(0, latest?.usedTokens ?? used) + Math.max(0, latest?.reservedTokens ?? activeReserved);
          throw new BookAnalysisBudgetExceededError(
            this.analysisId,
            latestUsed,
            latest?.budgetTokens ?? state.budgetTokens,
          );
        }

        throw new BookAnalysisBudgetExceededError(
          this.analysisId,
          used + activeReserved,
          state.budgetTokens,
          remaining,
        );
      }
      return 0;
    }, { label: "book-analysis-budget-reserve" });

    return this.createReservationHandle(reservedCount);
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

    let caughtError: unknown = null;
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
        const inFlightObserved = readUsageTokens(observedUsage);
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
      caughtError = error;
      if (observedInvocationCount === 0) {
        const errorUsage = extractBookAnalysisErrorTokenUsage(error);
        if (errorUsage && readUsageTokens(reportedUsage) === 0) {
          reportedUsage = errorUsage;
        }
      }
      throw error;
    } finally {
      if (!reservation.isSettled) {
        const effective = getEffectiveUsage();
        const settled = await reservation.settle(effective.usage, {
          enforceBudgetLimit: false,
          usageUnknown: effective.usageUnknown,
        }).catch((settleError) => {
          console.warn("[book-analysis.budget] failed to settle reservation", {
            analysisId: this.analysisId,
            reservationId: reservation.reservationId,
            reservedTokens: reservation.reservedTokens,
            error: settleError instanceof Error ? settleError.message : String(settleError),
          });
          return null;
        });
        if (settled) {
          settledState = settled.state;
        }
      }
      if (!failed && options.enforceBudgetLimit !== false) {
        this.assertWithinBudget(settledState);
      }
      void caughtError;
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

  /**
   * Reclaims orphaned `reservedTokens` left behind by a crashed process on an analysis
   * that is no longer `running` and has been untouched longer than `BOOK_ANALYSIS_RESERVATION_STALE_MS`.
   * Uses CAS on `updatedAt` so a concurrent fresh reservation is never wiped.
   */
  private async reclaimStaleReservationFromState(
    state: { status?: string | null; reservedTokens?: number | null; updatedAt?: Date | null } | null,
  ): Promise<boolean> {
    if (
      !state
      || (state.reservedTokens ?? 0) <= 0
      || state.status === "running"
      || !(state.updatedAt instanceof Date)
    ) {
      return false;
    }
    if (Date.now() - state.updatedAt.getTime() < getBookAnalysisReservationStaleMs()) {
      return false;
    }
    const cleared = await prisma.bookAnalysis.updateMany({
      where: {
        id: this.analysisId,
        reservedTokens: { gt: 0 },
        status: { not: "running" },
        updatedAt: state.updatedAt,
      },
      data: {
        reservedTokens: 0,
      },
    }).catch(() => ({ count: 0 }));
    return cleared.count > 0;
  }

  private createReservationHandle(reservedTokens: number): BookAnalysisBudgetReservation {
    const reservationId = randomUUID();
    const analysisId = this.analysisId;
    let settled = false;
    let settlementPromise: Promise<BookAnalysisBudgetSettlementResult> | null = null;
    let lastState: BookAnalysisBudgetState | null = null;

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
          releasedTokens: reservedTokens,
        });
      }
      settlementPromise = withSqliteRetry(
        () => applyAtomicBudgetDelta(analysisId, reservedTokens, tokenCount, prisma),
        { label: "book-analysis-budget-settle" },
      ).then((state) => {
        settled = true;
        lastState = state;
        return {
          state,
          chargedTokens: tokenCount,
          releasedTokens: reservedTokens,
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
      reservedTokens,
      get isSettled() {
        return settled;
      },
      settle: settleOnce,
      applySettlementInTransaction: async (tx, usage) => {
        if (settled) {
          return lastState;
        }
        const tokenCount = readUsageTokens(usage);
        return applyAtomicBudgetDelta(analysisId, reservedTokens, tokenCount, tx);
      },
      markCommitted: (state, _chargedTokens, usageUnknown = false) => {
        settled = true;
        lastState = state;
        if (usageUnknown) {
          console.warn("[book-analysis.budget] provider reported no token usage; marking usage as unknown", {
            analysisId,
            reservationId,
            releasedTokens: reservedTokens,
          });
        }
      },
      release: () => settleOnce(null, { enforceBudgetLimit: false, usageUnknown: false }),
    };
  }
}
