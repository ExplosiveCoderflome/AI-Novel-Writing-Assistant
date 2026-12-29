import type { LlmInputCacheUsage } from "./llmUsage.js";
import type { UiMessage } from "./api.js";

/** Stable display descriptors; model content and execution state never depend on them. */
export const LLM_LIVE_SYSTEM_MESSAGES = {
  connecting: {key:"liveExecution:presentation.systemConnecting"},
  receivingContent: {key:"liveExecution:presentation.systemReceivingContent"},
  thinking: {key:"liveExecution:presentation.systemThinking"},
  receivingStructured: {key:"liveExecution:presentation.systemReceivingStructured"},
  organizing: {key:"liveExecution:presentation.systemOrganizing"},
  checking: {key:"liveExecution:presentation.systemChecking"},
  repairing: {key:"liveExecution:presentation.systemRepairing"},
  ready: {key:"liveExecution:presentation.systemReady"},
  failed: {key:"liveExecution:presentation.systemFailed"},
} as const satisfies Record<string, UiMessage>;

export function createLlmLiveRetryMessage(params: {
  seconds: number;
  attempt: number;
  maxAttempts: number;
}): UiMessage {
  return {
    key: "liveExecution:presentation.systemRetrying",
    params,
  };
}
export const LLM_LIVE_PHASES = [
  "requesting",
  "waiting_retry",
  "streaming",
  "assembling",
  "validating",
  "repairing",
  "applying",
  "persisting",
  "completed",
  "failed",
  "cancelled",
] as const;

export type LlmLivePhase = (typeof LLM_LIVE_PHASES)[number];

export type LlmLiveAttemptKind = "main" | "repair" | "retry" | "fallback" | "semantic-retry";

export type LlmLiveAttemptStatus = "running" | "completed" | "partial" | "failed";

export interface LlmLiveAttempt {
  invocationId: string;
  attemptIndex: number;
  kind: LlmLiveAttemptKind;
  provider?: string | null;
  model?: string | null;
  requestProtocol?: string | null;
  structuredMode?: string | null;
  status: LlmLiveAttemptStatus;
  durationMs?: number | null;
  firstTokenMs?: number | null;
  startedAt: string;
  finishedAt?: string | null;
  tokenUsage?: LlmLiveTokenUsage | null;
  error?: string | null;
  fallbackUsed?: boolean;
  routeDegraded?: boolean;
}

export interface LlmLiveContext {
  interactionId: string;
  promptId?: string | null;
  promptVersion?: string | null;
  label: string;
  labelUiMessage?: UiMessage;
  mode: "text" | "structured";
  taskId?: string | null;
  novelId?: string | null;
  chapterId?: string | null;
  volumeId?: string | null;
  stage?: string | null;
  itemKey?: string | null;
  provider?: string | null;
  model?: string | null;
  promptText?: string | null;
  promptTextTruncated?: boolean;
  promptTextTotalChars?: number;
  reasoningEnabled?: boolean;
}

export interface LlmLiveTokenUsage {
  inputCache?: LlmInputCacheUsage | null;
  promptTokens: number;
  completionTokens: number;
  reasoningTokens: number | null;
  totalTokens: number;
}

export type LlmLiveEvent =
  | {
    type: "session_started";
    seq: number;
    at: string;
    context: LlmLiveContext;
    uiMessage?: UiMessage;
  }
  | {
    type: "output_delta";
    seq: number;
    at: string;
    interactionId: string;
    content: string;
    totalChars: number;
  }
  | {
    type: "reasoning_delta";
    seq: number;
    at: string;
    interactionId: string;
    content: string;
    totalReasoningChars: number;
    reasoningTruncated?: boolean;
  }
  | {
    type: "target_bound";
    seq: number;
    at: string;
    interactionId: string;
    provider?: string | null;
    model?: string | null;
    reasoningEnabled?: boolean;
    promptText?: string | null;
    promptTextTruncated?: boolean;
    promptTextTotalChars?: number;
  }
  | {
    type: "attempt_recorded";
    seq: number;
    at: string;
    interactionId: string;
    attempt: LlmLiveAttempt;
    attemptsTruncated?: boolean;
    totalAttempts?: number;
  }
  | {
    type: "phase_changed";
    seq: number;
    at: string;
    interactionId: string;
    phase: LlmLivePhase;
    message: string;
    uiMessage?: UiMessage;
  }
  | {
    type: "usage_updated";
    seq: number;
    at: string;
    interactionId: string;
    tokenUsage: LlmLiveTokenUsage;
  }
  | {
    type: "session_completed";
    seq: number;
    at: string;
    interactionId: string;
    totalChars: number;
    durationMs: number;
  }
  | {
    type: "session_failed";
    seq: number;
    at: string;
    interactionId: string;
    message: string;
    uiMessage?: UiMessage;
  };

export interface LlmLiveSessionSnapshot {
  context: LlmLiveContext;
  seq: number;
  phase: LlmLivePhase;
  phaseMessage: string;
  phaseUiMessage?: UiMessage;
  preview: string;
  totalChars: number;
  reasoning: string;
  totalReasoningChars: number;
  reasoningTruncated?: boolean;
  attempts?: LlmLiveAttempt[];
  attemptsTruncated?: boolean;
  totalAttempts?: number;
  firstResponseAt?: string | null;
  tokenUsage?: LlmLiveTokenUsage | null;
  startedAt: string;
  updatedAt: string;
  completedAt?: string | null;
}

export type LlmLiveStreamFrame =
  | { type: "snapshot"; sessions: LlmLiveSessionSnapshot[] }
  | { type: "event"; event: LlmLiveEvent }
  | { type: "ping" };
