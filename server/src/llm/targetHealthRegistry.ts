import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type { TargetHealthCooldownConfig } from "@ai-novel/shared/types/novel/executionPlan";

export const DEFAULT_TARGET_HEALTH_COOLDOWN_CONFIG: TargetHealthCooldownConfig = {
  enabled: false,
  failureThreshold: 2,
  cooldownMs: 60_000,
};

export const MIN_COOLDOWN_MS = 5_000;
export const MAX_COOLDOWN_MS = 300_000;
export const MIN_FAILURE_THRESHOLD = 1;
export const MAX_FAILURE_THRESHOLD = 10;

export function normalizeTargetHealthCooldownConfig(
  input?: Partial<TargetHealthCooldownConfig> | null,
): TargetHealthCooldownConfig {
  const failureThresholdRaw = typeof input?.failureThreshold === "number" && Number.isFinite(input.failureThreshold)
    ? Math.floor(input.failureThreshold)
    : DEFAULT_TARGET_HEALTH_COOLDOWN_CONFIG.failureThreshold;
  const cooldownMsRaw = typeof input?.cooldownMs === "number" && Number.isFinite(input.cooldownMs)
    ? Math.floor(input.cooldownMs)
    : DEFAULT_TARGET_HEALTH_COOLDOWN_CONFIG.cooldownMs;
  return {
    enabled: input?.enabled === true,
    failureThreshold: Math.min(MAX_FAILURE_THRESHOLD, Math.max(MIN_FAILURE_THRESHOLD, failureThresholdRaw)),
    cooldownMs: Math.min(MAX_COOLDOWN_MS, Math.max(MIN_COOLDOWN_MS, cooldownMsRaw)),
  };
}

interface TargetHealthState {
  provider: string;
  model: string;
  consecutiveFailures: number;
  cooldownUntilMs: number;
  lastError?: string;
  lastFailureReason?: string | null;
}

export interface TargetHealthSnapshot {
  provider: string;
  model: string;
  consecutiveFailures: number;
  coolingDown: boolean;
  cooldownUntilMs: number;
  remainingCooldownMs: number;
  lastError?: string;
  lastFailureReason?: string | null;
}

export interface TargetFailureRecordOptions {
  retryAfterMs?: number | null;
  failureReason?: string | null;
}

/**
 * Pure in-process per-target health & cooldown tracker shared by #618 route fallback
 * chains and #549 structured fallback overrides. No external service dependency.
 */
export class TargetHealthRegistry {
  private readonly states = new Map<string, TargetHealthState>();

  private keyOf(target: { provider: LLMProvider | string; model: string }): string {
    return `${String(target.provider).trim().toLowerCase()}::${target.model.trim().toLowerCase()}`;
  }

  recordFailure(
    target: { provider: LLMProvider | string; model: string },
    policy: Pick<TargetHealthCooldownConfig, "cooldownMs" | "failureThreshold">,
    reason: string,
    nowMs = Date.now(),
    options?: TargetFailureRecordOptions,
  ): void {
    const key = this.keyOf(target);
    const prev = this.states.get(key) ?? {
      provider: String(target.provider).trim(),
      model: target.model.trim(),
      consecutiveFailures: 0,
      cooldownUntilMs: 0,
    };
    const nextFailures = prev.consecutiveFailures + 1;
    const threshold = Math.max(1, policy.failureThreshold);
    let cooldownUntilMs = prev.cooldownUntilMs;

    if (typeof options?.retryAfterMs === "number" && Number.isFinite(options.retryAfterMs) && options.retryAfterMs > 0) {
      const clampedRetryAfter = Math.min(MAX_COOLDOWN_MS, Math.max(1_000, Math.ceil(options.retryAfterMs)));
      cooldownUntilMs = Math.max(cooldownUntilMs, nowMs + clampedRetryAfter);
    } else if (nextFailures >= threshold) {
      cooldownUntilMs = nowMs + Math.max(1_000, policy.cooldownMs);
    }

    this.states.set(key, {
      provider: String(target.provider).trim(),
      model: target.model.trim(),
      consecutiveFailures: nextFailures,
      cooldownUntilMs,
      lastError: reason,
      lastFailureReason: options?.failureReason ?? prev.lastFailureReason ?? null,
    });
  }

  recordSuccess(target: { provider: LLMProvider | string; model: string }): void {
    this.states.delete(this.keyOf(target));
  }

  isCoolingDown(target: { provider: LLMProvider | string; model: string }, nowMs = Date.now()): boolean {
    const state = this.states.get(this.keyOf(target));
    return Boolean(state && state.cooldownUntilMs > nowMs);
  }

  getState(target: { provider: LLMProvider | string; model: string }, nowMs = Date.now()): TargetHealthSnapshot | null {
    const state = this.states.get(this.keyOf(target));
    if (!state) {
      return null;
    }
    const remainingCooldownMs = Math.max(0, state.cooldownUntilMs - nowMs);
    return {
      provider: state.provider,
      model: state.model,
      consecutiveFailures: state.consecutiveFailures,
      coolingDown: remainingCooldownMs > 0,
      cooldownUntilMs: state.cooldownUntilMs,
      remainingCooldownMs,
      lastError: state.lastError,
      lastFailureReason: state.lastFailureReason ?? null,
    };
  }

  listCoolingDown(nowMs = Date.now()): TargetHealthSnapshot[] {
    const active: TargetHealthSnapshot[] = [];
    for (const state of this.states.values()) {
      const remainingCooldownMs = Math.max(0, state.cooldownUntilMs - nowMs);
      if (remainingCooldownMs > 0) {
        active.push({
          provider: state.provider,
          model: state.model,
          consecutiveFailures: state.consecutiveFailures,
          coolingDown: true,
          cooldownUntilMs: state.cooldownUntilMs,
          remainingCooldownMs,
          lastError: state.lastError,
          lastFailureReason: state.lastFailureReason ?? null,
        });
      }
    }
    return active;
  }

  clear(): void {
    this.states.clear();
  }
}

export const targetHealthRegistry = new TargetHealthRegistry();
