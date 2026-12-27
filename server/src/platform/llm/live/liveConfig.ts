export const DEFAULT_MAX_REASONING_CHARS = 64_000;
export const DEFAULT_MAX_PROMPT_CHARS = 64_000;
export const DEFAULT_MAX_ATTEMPTS = 50;

export interface LlmLiveLimits {
  maxReasoningChars: number;
  maxPromptChars: number;
  maxAttempts: number;
}

let factoryObservationOverride: boolean | undefined;
let limitsOverride: Partial<LlmLiveLimits> | undefined;

function parsePositiveIntEnv(raw: string | undefined, fallback: number, min: number, max: number): number {
  if (raw === undefined || raw.trim() === "") {
    return fallback;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, Math.floor(parsed)));
}

/**
 * Factory-layer automatic LLM live observation switch (#627).
 * Strictly defaults to false so existing multi-card/legacy observe paths stay unchanged until opted in.
 */
export function isLlmLiveFactoryObservationEnabled(): boolean {
  if (factoryObservationOverride !== undefined) {
    return factoryObservationOverride;
  }
  return process.env.AI_NOVEL_LLM_LIVE_FACTORY_OBSERVE === "true";
}

export function setLlmLiveFactoryObservationEnabledForTests(value?: boolean): void {
  factoryObservationOverride = value;
}

export function getLlmLiveLimits(): LlmLiveLimits {
  const maxReasoningChars = limitsOverride?.maxReasoningChars
    ?? parsePositiveIntEnv(process.env.AI_NOVEL_LLM_LIVE_MAX_REASONING_CHARS, DEFAULT_MAX_REASONING_CHARS, 1, 1_000_000);
  const maxPromptChars = limitsOverride?.maxPromptChars
    ?? parsePositiveIntEnv(process.env.AI_NOVEL_LLM_LIVE_MAX_PROMPT_CHARS, DEFAULT_MAX_PROMPT_CHARS, 1, 1_000_000);
  const maxAttempts = limitsOverride?.maxAttempts
    ?? parsePositiveIntEnv(process.env.AI_NOVEL_LLM_LIVE_MAX_ATTEMPTS, DEFAULT_MAX_ATTEMPTS, 1, 500);
  return {
    maxReasoningChars,
    maxPromptChars,
    maxAttempts,
  };
}

export function setLlmLiveLimitsForTests(patch?: Partial<LlmLiveLimits>): void {
  limitsOverride = patch;
}
