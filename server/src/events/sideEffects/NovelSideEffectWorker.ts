import os from "node:os";
import { NovelSideEffectJobService, novelSideEffectJobService, NovelSideEffectLeaseLostError } from "./NovelSideEffectJobService";
import {
  NovelSideEffectJobHandlers,
  UnsupportedNovelSideEffectPayloadError,
} from "./NovelSideEffectJobHandlers";

function resolveNumberEnv(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export interface NovelSideEffectWorkerOptions {
  workerId?: string;
  leaseMs?: number;
  pollMs?: number;
}

export class NovelSideEffectWorker {
  readonly workerId: string;
  readonly leaseMs: number;
  readonly pollMs: number;

  private timer: NodeJS.Timeout | null = null;
  private isTicking = false;
  private lastExpirySweepAt = 0;
  private startupRecoveryPromise: Promise<void> | null = null;

  constructor(
    private readonly jobService: NovelSideEffectJobService = novelSideEffectJobService,
    private readonly handlers: NovelSideEffectJobHandlers = new NovelSideEffectJobHandlers(),
    options: NovelSideEffectWorkerOptions = {},
  ) {
    this.workerId = options.workerId
      ?? process.env.NOVEL_SIDE_EFFECT_WORKER_ID?.trim()
      ?? `novel-side-effect-${os.hostname()}-${process.pid}`;
    this.leaseMs = resolveNumberEnv("NOVEL_SIDE_EFFECT_WORKER_LEASE_MS", options.leaseMs ?? 120_000);
    this.pollMs = resolveNumberEnv("NOVEL_SIDE_EFFECT_WORKER_POLL_MS", options.pollMs ?? 5_000);
  }

  start(): void {
    if (this.timer) {
      return;
    }
    const recovery = this.jobService.recoverExpiredRunningJobs()
      .then(() => {
        this.lastExpirySweepAt = Date.now();
      })
      .catch((error) => {
        console.warn("[novel-side-effect-worker] failed to recover expired jobs", error);
      })
      .finally(() => {
        if (this.startupRecoveryPromise === recovery) {
          this.startupRecoveryPromise = null;
        }
      });
    this.startupRecoveryPromise = recovery;
    this.timer = setInterval(() => {
      void this.tick();
    }, this.pollMs);
    void recovery.then(() => this.tick());
  }

  stop(): void {
    if (!this.timer) {
      return;
    }
    clearInterval(this.timer);
    this.timer = null;
  }

  async tick(): Promise<void> {
    if (this.isTicking) {
      return;
    }
    this.isTicking = true;
    try {
      if (this.startupRecoveryPromise) {
        await this.startupRecoveryPromise;
      }
      const sweepIntervalMs = Math.max(5_000, Math.floor(this.leaseMs / 2));
      let sweptThisTick = false;
      const runExpirySweep = async (): Promise<number> => {
        sweptThisTick = true;
        this.lastExpirySweepAt = Date.now();
        try {
          return await this.jobService.recoverExpiredRunningJobs();
        } catch (error) {
          console.warn("[novel-side-effect-worker] failed to recover expired jobs", error);
          return 0;
        }
      };
      if (Date.now() - this.lastExpirySweepAt >= sweepIntervalMs) {
        await runExpirySweep();
      }
      let job = await this.jobService.leaseNext({
        workerId: this.workerId,
        leaseMs: this.leaseMs,
      });
      if (!job && !sweptThisTick) {
        const recovered = await runExpirySweep();
        if (recovered > 0) {
          job = await this.jobService.leaseNext({
            workerId: this.workerId,
            leaseMs: this.leaseMs,
          });
        }
      }
      if (!job) {
        return;
      }
      let leaseLost = false;
      // Model-backed synchronization retains one owner for the whole job.
      const heartbeat = ["character.v2DeferredEnrichment", "chapter.manualSync", "chapter.timelineFinalization"].includes(job.jobType) ? setInterval(() => {
        void this.jobService.renewLease(job, this.leaseMs).then(owned => {
          if (!owned) leaseLost = true;
        }).catch(() => {leaseLost = true;});
      }, Math.max(250, Math.floor(this.leaseMs / 3))) : undefined;
      heartbeat?.unref();
      try {
        const result = await this.handlers.execute(job);
        if (leaseLost) return;
        if (result?.deferUntil) await this.jobService.deferJob(job, result.deferUntil);
        else await this.jobService.markSucceeded(job);
      } catch (error) {
        if (leaseLost || error instanceof NovelSideEffectLeaseLostError) return;
        const forceDead = error instanceof UnsupportedNovelSideEffectPayloadError;
        await this.jobService.markFailedOrDead(job, error, { forceDead });
      } finally {
        if (heartbeat) clearInterval(heartbeat);
      }
    } finally {
      this.isTicking = false;
    }
  }
}

export const novelSideEffectWorker = new NovelSideEffectWorker();

