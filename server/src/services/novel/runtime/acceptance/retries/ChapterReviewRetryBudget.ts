import { AsyncLocalStorage } from "node:async_hooks";
import { z } from "zod";
import { chapterReviewRetryPolicySchema, type ChapterReviewRetryPolicy } from "@ai-novel/shared/types/directorIssue";
import { withModelRequestBudget } from "../../../../../platform/llm/retries";

const usedByScopeSchema = z.object({
  initial: z.number().int().nonnegative(),
  candidate: z.number().int().nonnegative(),
});

export const chapterReviewRetryStateSchema = z.object({
  version: z.literal(1),
  policy: chapterReviewRetryPolicySchema,
  used: z.number().int().nonnegative(),
  usedByScope: usedByScopeSchema.optional(),
  startedChecks: z.array(z.enum(["initial", "candidate"])).max(2),
  failedChecks: z.array(z.enum(["initial", "candidate"])).max(2),
}).refine(state => {
  if (state.usedByScope) {
    return state.usedByScope.initial <= state.policy.maxRetries
      && state.usedByScope.candidate <= state.policy.maxRetries
      && state.used === state.usedByScope.initial + state.usedByScope.candidate;
  }
  return state.used <= state.policy.maxRetries;
}, "检查重试记录超过保存的次数上限。");
export type ChapterReviewRetryState = z.infer<typeof chapterReviewRetryStateSchema>;
export type ReviewCheckScope = "initial" | "candidate";
export interface ChapterReviewRetrySummary extends ChapterReviewRetryPolicy {
  used: number;
  usedByScope?: { initial: number; candidate: number };
  exhausted: boolean;
}

/**
 * Resolve per-scope retry usage while remaining backwards-compatible with legacy
 * persisted checkpoints that only stored a single chapter-wide `used` counter.
 * Legacy usage is attributed conservatively to the earliest started scope so a
 * resumed job never gains extra retries for an already-exhausted check, while an
 * unexhausted sibling scope (e.g. `candidate`) receives its own independent allowance.
 */
export function resolveReviewScopeUsed(state: ChapterReviewRetryState): { initial: number; candidate: number } {
  if (state.usedByScope) {
    return { initial: state.usedByScope.initial, candidate: state.usedByScope.candidate };
  }
  if (state.startedChecks.length === 1 && state.startedChecks[0] === "candidate") {
    return { initial: 0, candidate: state.used };
  }
  return { initial: state.used, candidate: 0 };
}

export class ReviewRetryPersistenceError extends Error {
  constructor(message: string, options?: ErrorOptions) { super(message, options); this.name = "ReviewRetryPersistenceError"; }
}

export class ReviewRetryExhaustedError extends Error {
  constructor(readonly state: ChapterReviewRetryState) { super("章节检查已达到设定的最大重试次数。"); }
}

export interface ReviewRetryStore {
  read?: () => Promise<ChapterReviewRetryState | null>;
  update: (change: (state: ChapterReviewRetryState) => ChapterReviewRetryState) => Promise<ChapterReviewRetryState>;
}

/**
 * Tracks durable retry allowances per check scope (`initial` and `candidate`), so
 * an initial acceptance correction never starves candidate re-verification (#767).
 * A restart must reuse the same store.
 */
export class ChapterReviewRetryBudget {
  private persistenceFailure: ReviewRetryPersistenceError | null = null;
  private guardFailure: unknown = null;
  constructor(private state: ChapterReviewRetryState, private readonly store: ReviewRetryStore,
    private readonly beforeRequest?: () => Promise<void>) {}

  throwIfUnsafe(): void {
    if (this.guardFailure) throw this.guardFailure;
    if (this.persistenceFailure) throw this.persistenceFailure;
  }

  private async update(change: Parameters<ReviewRetryStore["update"]>[0]): Promise<void> {
    try { this.state = await this.store.update(change); }
    catch (error) {
      if (error instanceof ReviewRetryExhaustedError) this.state = error.state;
      if (error instanceof ReviewRetryPersistenceError) this.persistenceFailure = error;
      throw error;
    }
  }

  async runCheck<T>(scope: ReviewCheckScope, run: () => Promise<T>): Promise<T> {
    return withModelRequestBudget({
      remaining: () => {
        const scoped = resolveReviewScopeUsed(this.state);
        return Math.max(0, this.state.policy.maxRetries - scoped[scope]);
      },
      beforeRequest: async () => {
        this.throwIfUnsafe();
        try { await this.beforeRequest?.(); } catch (error) { this.guardFailure = error; throw error; }
        await this.update(state => {
          const scoped = resolveReviewScopeUsed(state);
          if (!state.startedChecks.includes(scope)) {
            return {
              ...state,
              usedByScope: scoped,
              used: scoped.initial + scoped.candidate,
              startedChecks: [...state.startedChecks, scope],
            };
          }
          if (scoped[scope] >= state.policy.maxRetries) throw new ReviewRetryExhaustedError(state);
          const nextScoped = { ...scoped, [scope]: scoped[scope] + 1 };
          return {
            ...state,
            usedByScope: nextScoped,
            used: nextScoped.initial + nextScoped.candidate,
          };
        });
      },
    }, async () => {
      try { return await run(); }
      catch (error) { this.throwIfUnsafe(); throw error; }
    });
  }

  async recordResult(scope: ReviewCheckScope, valid: boolean): Promise<void> {
    await this.update(state => ({ ...state, failedChecks: valid
      ? state.failedChecks.filter(check => check !== scope)
      : [...new Set([...state.failedChecks, scope])],
    }));
  }

  summary(): ChapterReviewRetrySummary {
    const scoped = resolveReviewScopeUsed(this.state);
    const exhausted = this.state.failedChecks.some(scope => scoped[scope] >= this.state.policy.maxRetries);
    return {
      ...this.state.policy,
      used: scoped.initial + scoped.candidate,
      usedByScope: scoped,
      exhausted,
    };
  }

  async loadSummary(): Promise<ChapterReviewRetrySummary> {
    // A cache hit spends no request, but must still show the persisted cumulative count.
    this.state = await this.store.read?.() ?? this.state;
    return this.summary();
  }
}

const chapterBudget = new AsyncLocalStorage<ChapterReviewRetryBudget>();
export const currentChapterReviewRetryBudget = () => chapterBudget.getStore();
export const withChapterReviewRetryBudget = <T>(budget: ChapterReviewRetryBudget, run: () => Promise<T>) => chapterBudget.run(budget, run);

export function createTransientChapterReviewRetryBudget(policy: ChapterReviewRetryPolicy): ChapterReviewRetryBudget {
  let state: ChapterReviewRetryState = {
    version: 1,
    policy,
    used: 0,
    usedByScope: { initial: 0, candidate: 0 },
    startedChecks: [],
    failedChecks: [],
  };
  return new ChapterReviewRetryBudget(state, { update: async change => (state = change(state)) });
}
