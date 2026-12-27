import { LLM_LIVE_SYSTEM_MESSAGES, type LlmLiveAttempt, type LlmLiveEvent, type LlmLiveSessionSnapshot } from "@ai-novel/shared/types/llmLive";

const MAX_PREVIEW_CHARS = 16_000;
export const DEFAULT_MAX_REASONING_CHARS = 64_000;
export const DEFAULT_MAX_ATTEMPTS = 50;
const warnedUnknownEventTypes = new Set<string>();

export function isTerminalLlmLivePhase(phase: string): boolean {
  return phase === "completed" || phase === "failed" || phase === "cancelled";
}

function upsertAttempt(
  existing: LlmLiveAttempt[] | undefined,
  nextAttempt: LlmLiveAttempt,
  maxAttempts: number,
): { attempts: LlmLiveAttempt[]; attemptsTruncated?: boolean } {
  const list = existing ? [...existing] : [];
  const index = list.findIndex((item) => item.invocationId === nextAttempt.invocationId);
  if (index >= 0) {
    list[index] = nextAttempt;
  } else {
    list.push(nextAttempt);
  }
  list.sort((left, right) => left.attemptIndex - right.attemptIndex);
  if (list.length > maxAttempts) {
    return {
      attempts: list.slice(-maxAttempts),
      attemptsTruncated: true,
    };
  }
  return { attempts: list };
}

export function updateLlmLiveSession(
  current: LlmLiveSessionSnapshot | undefined,
  event: LlmLiveEvent,
  options: { maxReasoningChars?: number; maxAttempts?: number } = {},
): LlmLiveSessionSnapshot | null {
  if (event.type === "session_started") {
    return {
      context: event.context,
      seq: event.seq,
      phase: "requesting",
      phaseMessage: "正在连接模型",
      phaseUiMessage: event.uiMessage ?? LLM_LIVE_SYSTEM_MESSAGES.connecting,
      preview: "",
      totalChars: 0,
      reasoning: "",
      totalReasoningChars: 0,
      firstResponseAt: null,
      tokenUsage: null,
      startedAt: event.at,
      updatedAt: event.at,
      completedAt: null,
    };
  }
  if (!current) {
    return null;
  }
  if (event.type === "output_delta") {
    const preview = current.preview + event.content;
    return {
      ...current,
      seq: event.seq,
      phase: current.phase === "requesting" ? "streaming" : current.phase,
      phaseMessage: current.phase === "requesting" ? "模型正在返回内容" : current.phaseMessage,
      phaseUiMessage: current.phase === "requesting" ? LLM_LIVE_SYSTEM_MESSAGES.receivingContent : current.phaseUiMessage,
      preview: preview.length > MAX_PREVIEW_CHARS ? preview.slice(-MAX_PREVIEW_CHARS) : preview,
      totalChars: event.totalChars,
      firstResponseAt: current.firstResponseAt ?? event.at,
      updatedAt: event.at,
    };
  }
  if (event.type === "reasoning_delta") {
    const maxReasoningChars = options.maxReasoningChars ?? DEFAULT_MAX_REASONING_CHARS;
    const combined = current.reasoning + event.content;
    const truncated = Boolean(current.reasoningTruncated) || Boolean(event.reasoningTruncated) || combined.length > maxReasoningChars;
    const reasoning = combined.length > maxReasoningChars ? combined.slice(-maxReasoningChars) : combined;
    return {
      ...current,
      seq: event.seq,
      phase: current.phase === "requesting" ? "streaming" : current.phase,
      phaseMessage: current.phase === "requesting" ? "模型正在思考" : current.phaseMessage,
      phaseUiMessage: current.phase === "requesting" ? LLM_LIVE_SYSTEM_MESSAGES.thinking : current.phaseUiMessage,
      reasoning,
      totalReasoningChars: event.totalReasoningChars,
      ...(truncated ? { reasoningTruncated: true } : {}),
      firstResponseAt: current.firstResponseAt ?? event.at,
      updatedAt: event.at,
    };
  }
  if (event.type === "target_bound") {
    const nextContext = { ...current.context };
    if (event.provider !== undefined) nextContext.provider = event.provider;
    if (event.model !== undefined) nextContext.model = event.model;
    if (event.reasoningEnabled !== undefined) nextContext.reasoningEnabled = event.reasoningEnabled;
    if (event.promptText !== undefined) nextContext.promptText = event.promptText;
    if (event.promptTextTruncated) {
      nextContext.promptTextTruncated = true;
      if (event.promptTextTotalChars !== undefined) {
        nextContext.promptTextTotalChars = event.promptTextTotalChars;
      }
    } else if (event.promptText !== undefined) {
      delete nextContext.promptTextTruncated;
      delete nextContext.promptTextTotalChars;
    }
    return {
      ...current,
      seq: event.seq,
      context: nextContext,
      updatedAt: event.at,
    };
  }
  if (event.type === "attempt_recorded") {
    const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
    const updated = upsertAttempt(current.attempts, event.attempt, maxAttempts);
    const truncated = Boolean(current.attemptsTruncated) || Boolean(event.attemptsTruncated) || Boolean(updated.attemptsTruncated);
    return {
      ...current,
      seq: event.seq,
      attempts: updated.attempts,
      ...(event.totalAttempts !== undefined ? { totalAttempts: event.totalAttempts } : { totalAttempts: updated.attempts.length }),
      ...(truncated ? { attemptsTruncated: true } : {}),
      updatedAt: event.at,
    };
  }
  if (event.type === "usage_updated") {
    return {
      ...current,
      seq: event.seq,
      tokenUsage: event.tokenUsage,
      updatedAt: event.at,
    };
  }
  if (event.type === "phase_changed") {
    return {
      ...current,
      seq: event.seq,
      phase: event.phase,
      phaseMessage: event.message,
      phaseUiMessage: event.uiMessage,
      updatedAt: event.at,
      completedAt: isTerminalLlmLivePhase(event.phase) ? event.at : null,
    };
  }
  if (event.type === "session_completed") {
    return {
      ...current,
      seq: event.seq,
      phase: "completed",
      phaseMessage: "模型结果已准备完成",
      phaseUiMessage: LLM_LIVE_SYSTEM_MESSAGES.ready,
      totalChars: event.totalChars,
      updatedAt: event.at,
      completedAt: event.at,
    };
  }
  if (event.type === "session_failed") {
    return {
      ...current,
      seq: event.seq,
      phase: "failed",
      phaseMessage: event.message,
      phaseUiMessage: event.uiMessage,
      updatedAt: event.at,
      completedAt: event.at,
    };
  }
  // Events from a newer server are ignored so they cannot terminate the session (#629, #669).
  const unknownType = String((event as { type?: unknown }).type);
  if (import.meta.env?.DEV && !warnedUnknownEventTypes.has(unknownType)) {
    warnedUnknownEventTypes.add(unknownType);
    console.warn(`[llmLive] Ignoring unknown live event type: ${unknownType}`);
  }
  return current;
}
