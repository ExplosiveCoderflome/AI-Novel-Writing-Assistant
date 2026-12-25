import { LLM_LIVE_SYSTEM_MESSAGES, type LlmLiveEvent, type LlmLiveSessionSnapshot } from "@ai-novel/shared/types/llmLive";

const MAX_PREVIEW_CHARS = 16_000;
const warnedUnknownEventTypes = new Set<string>();

export function updateLlmLiveSession(
  current: LlmLiveSessionSnapshot | undefined,
  event: LlmLiveEvent,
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
    return {
      ...current,
      seq: event.seq,
      phase: current.phase === "requesting" ? "streaming" : current.phase,
      phaseMessage: current.phase === "requesting" ? "模型正在思考" : current.phaseMessage,
      phaseUiMessage: current.phase === "requesting" ? LLM_LIVE_SYSTEM_MESSAGES.thinking : current.phaseUiMessage,
      reasoning: current.reasoning + event.content,
      totalReasoningChars: event.totalReasoningChars,
      firstResponseAt: current.firstResponseAt ?? event.at,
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
      completedAt: event.phase === "completed" || event.phase === "failed" || event.phase === "cancelled"
        ? event.at
        : null,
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
  // Events from a newer server are ignored so they cannot terminate the session.
  const unknownType = String((event as { type?: unknown }).type);
  if (import.meta.env?.DEV && !warnedUnknownEventTypes.has(unknownType)) {
    warnedUnknownEventTypes.add(unknownType);
    console.warn(`[llmLive] Ignoring unknown live event type: ${unknownType}`);
  }
  return current;
}
