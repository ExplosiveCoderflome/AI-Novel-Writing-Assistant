import { randomUUID } from "node:crypto";
import type { UiMessage } from "@ai-novel/shared/types/api";
import { LLM_LIVE_SYSTEM_MESSAGES } from "@ai-novel/shared/types/llmLive";
import type {
  LlmLiveAttempt,
  LlmLiveAttemptKind,
  LlmLiveContext,
  LlmLiveEvent,
  LlmLivePhase,
  LlmLiveSessionSnapshot,
  LlmLiveTokenUsage,
} from "@ai-novel/shared/types/llmLive";

import { summarizeUsage } from "../usage";
import type { LlmTokenUsageSnapshot } from "../usage";
import { runWithInvocationUsageObserver } from "../usage";
import { getLlmLiveLimits } from "./liveConfig";
import { runWithLlmLiveAttemptKind } from "./liveContext";

export const COMPLETED_SESSION_RETENTION_MS = 10 * 60 * 1000;
const MAX_PREVIEW_CHARS = 16_000;

interface SessionRecord {
  snapshot: LlmLiveSessionSnapshot;
  startedAtMs: number;
  attempts?: Map<string, LlmTokenUsageSnapshot | null>;
  attemptRecords?: Map<string, LlmLiveAttempt>;
  nextAttemptIndex?: number;
}

function truncatePromptText(
  promptText: string | null | undefined,
  maxPromptChars: number,
): {
  promptText?: string | null;
  promptTextTruncated?: boolean;
  promptTextTotalChars?: number;
} {
  if (promptText == null) {
    return promptText === null ? { promptText: null } : {};
  }
  if (promptText.length > maxPromptChars) {
    return {
      promptText: promptText.slice(0, maxPromptChars),
      promptTextTruncated: true,
      promptTextTotalChars: promptText.length,
    };
  }
  return {
    promptText,
  };
}

export interface LlmLiveSubscriptionFilter {
  itemKey?: string;
  taskId?: string;
  interactionId?: string;
}

export class LlmLiveBroker {
  private readonly sessions = new Map<string, SessionRecord>();
  private readonly listeners = new Set<(event: LlmLiveEvent) => void>();
  private nextSeq = 0;

  begin(input: Omit<LlmLiveContext, "interactionId"> & { interactionId?: string }): LlmLiveSession {
    this.pruneCompletedSessions();
    const now = new Date();
    const interactionId = input.interactionId ?? randomUUID();
    const { maxPromptChars } = getLlmLiveLimits();
    const promptFields = truncatePromptText(input.promptText, maxPromptChars);
    const context: LlmLiveContext = {
      ...input,
      ...(input.promptText !== undefined ? promptFields : {}),
      interactionId,
    };
    const snapshot: LlmLiveSessionSnapshot = {
      context,
      seq: this.nextSequence(),
      phase: "requesting",
      phaseMessage: "正在连接模型",
      phaseUiMessage: LLM_LIVE_SYSTEM_MESSAGES.connecting,
      preview: "",
      totalChars: 0,
      reasoning: "",
      totalReasoningChars: 0,
      firstResponseAt: null,
      tokenUsage: null,
      startedAt: now.toISOString(),
      updatedAt: now.toISOString(),
      completedAt: null,
    };
    this.sessions.set(interactionId, {
      snapshot,
      startedAtMs: now.getTime(),
    });
    this.publish({
      type: "session_started",
      seq: snapshot.seq,
      at: now.toISOString(),
      context,
      uiMessage: LLM_LIVE_SYSTEM_MESSAGES.connecting,
    });
    return new LlmLiveSession(this, interactionId);
  }

  subscribe(
    filter: LlmLiveSubscriptionFilter,
    listener: (event: LlmLiveEvent) => void,
  ): () => void {
    const wrapped = (event: LlmLiveEvent) => {
      if (this.matches(event, filter)) {
        listener(event);
      }
    };
    this.listeners.add(wrapped);
    return () => this.listeners.delete(wrapped);
  }

  getSnapshots(filter: LlmLiveSubscriptionFilter): LlmLiveSessionSnapshot[] {
    this.pruneCompletedSessions();
    return [...this.sessions.values()]
      .map((entry) => entry.snapshot)
      .filter((snapshot) => (
        (!filter.interactionId || snapshot.context.interactionId === filter.interactionId)
        && (!filter.taskId || snapshot.context.taskId === filter.taskId)
        && (!filter.itemKey || snapshot.context.itemKey === filter.itemKey)
      ))
      .sort((left, right) => left.updatedAt.localeCompare(right.updatedAt));
  }

  updatePhase(interactionId: string, phase: LlmLivePhase, message: string, uiMessage?: UiMessage): void {
    const record = this.sessions.get(interactionId);
    if (!record) {
      return;
    }
    const now = new Date().toISOString();
    const seq = this.nextSequence();
    record.snapshot = {
      ...record.snapshot,
      seq,
      phase,
      phaseMessage: message,
      phaseUiMessage: uiMessage,
      updatedAt: now,
      completedAt: phase === "completed" || phase === "failed" || phase === "cancelled" ? now : null,
    };
    this.publish({
      type: "phase_changed",
      seq,
      at: now,
      interactionId,
      phase,
      message,
      uiMessage,
    });
  }

  appendDelta(interactionId: string, content: string): void {
    if (!content) {
      return;
    }
    const record = this.sessions.get(interactionId);
    if (!record) {
      return;
    }
    const now = new Date().toISOString();
    const preview = record.snapshot.preview + content;
    const seq = this.nextSequence();
    record.snapshot = {
      ...record.snapshot,
      seq,
      phase: record.snapshot.phase === "requesting" ? "streaming" : record.snapshot.phase,
      phaseMessage: record.snapshot.phase === "requesting" ? "模型正在返回内容" : record.snapshot.phaseMessage,
      phaseUiMessage: record.snapshot.phase === "requesting" ? LLM_LIVE_SYSTEM_MESSAGES.receivingContent : record.snapshot.phaseUiMessage,
      preview: preview.length > MAX_PREVIEW_CHARS ? preview.slice(-MAX_PREVIEW_CHARS) : preview,
      totalChars: record.snapshot.totalChars + content.length,
      firstResponseAt: record.snapshot.firstResponseAt ?? now,
      updatedAt: now,
    };
    this.publish({
      type: "output_delta",
      seq,
      at: now,
      interactionId,
      content,
      totalChars: record.snapshot.totalChars,
    });
  }

  appendReasoning(interactionId: string, content: string): void {
    if (!content) {
      return;
    }
    const record = this.sessions.get(interactionId);
    if (!record) {
      return;
    }
    const now = new Date().toISOString();
    const seq = this.nextSequence();
    const { maxReasoningChars } = getLlmLiveLimits();
    const combined = record.snapshot.reasoning + content;
    const isTruncated = Boolean(record.snapshot.reasoningTruncated) || combined.length > maxReasoningChars;
    const nextReasoning = combined.length > maxReasoningChars ? combined.slice(-maxReasoningChars) : combined;
    const eventContent = content.length > maxReasoningChars ? content.slice(-maxReasoningChars) : content;
    const totalReasoningChars = record.snapshot.totalReasoningChars + content.length;
    record.snapshot = {
      ...record.snapshot,
      seq,
      phase: record.snapshot.phase === "requesting" ? "streaming" : record.snapshot.phase,
      phaseMessage: record.snapshot.phase === "requesting" ? "模型正在思考" : record.snapshot.phaseMessage,
      phaseUiMessage: record.snapshot.phase === "requesting" ? LLM_LIVE_SYSTEM_MESSAGES.thinking : record.snapshot.phaseUiMessage,
      reasoning: nextReasoning,
      totalReasoningChars,
      ...(isTruncated ? { reasoningTruncated: true } : {}),
      firstResponseAt: record.snapshot.firstResponseAt ?? now,
      updatedAt: now,
    };
    this.publish({
      type: "reasoning_delta",
      seq,
      at: now,
      interactionId,
      content: eventContent,
      totalReasoningChars,
      ...(isTruncated ? { reasoningTruncated: true } : {}),
    });
  }

  bindTarget(
    interactionId: string,
    target: {
      provider?: string | null;
      model?: string | null;
      reasoningEnabled?: boolean;
      promptText?: string | null;
    },
  ): void {
    const record = this.sessions.get(interactionId);
    if (!record) {
      return;
    }
    const { maxPromptChars } = getLlmLiveLimits();
    const nextContext: LlmLiveContext = { ...record.snapshot.context };
    const eventPatch: {
      provider?: string | null;
      model?: string | null;
      reasoningEnabled?: boolean;
      promptText?: string | null;
      promptTextTruncated?: boolean;
      promptTextTotalChars?: number;
    } = {};
    let changed = false;

    if (target.provider !== undefined && target.provider !== nextContext.provider) {
      nextContext.provider = target.provider;
      eventPatch.provider = target.provider;
      changed = true;
    }
    if (target.model !== undefined && target.model !== nextContext.model) {
      nextContext.model = target.model;
      eventPatch.model = target.model;
      changed = true;
    }
    if (target.reasoningEnabled !== undefined && target.reasoningEnabled !== nextContext.reasoningEnabled) {
      nextContext.reasoningEnabled = target.reasoningEnabled;
      eventPatch.reasoningEnabled = target.reasoningEnabled;
      changed = true;
    }
    if (target.promptText !== undefined) {
      const promptFields = truncatePromptText(target.promptText, maxPromptChars);
      if (
        promptFields.promptText !== nextContext.promptText
        || promptFields.promptTextTruncated !== nextContext.promptTextTruncated
        || promptFields.promptTextTotalChars !== nextContext.promptTextTotalChars
      ) {
        nextContext.promptText = promptFields.promptText;
        if (promptFields.promptTextTruncated) {
          nextContext.promptTextTruncated = true;
          nextContext.promptTextTotalChars = promptFields.promptTextTotalChars;
          eventPatch.promptTextTruncated = true;
          eventPatch.promptTextTotalChars = promptFields.promptTextTotalChars;
        } else {
          delete nextContext.promptTextTruncated;
          delete nextContext.promptTextTotalChars;
        }
        eventPatch.promptText = promptFields.promptText;
        changed = true;
      }
    }

    if (!changed) {
      return;
    }
    const now = new Date().toISOString();
    const seq = this.nextSequence();
    record.snapshot = {
      ...record.snapshot,
      seq,
      context: nextContext,
      updatedAt: now,
    };
    this.publish({
      type: "target_bound",
      seq,
      at: now,
      interactionId,
      ...eventPatch,
    });
  }

  recordAttempt(
    interactionId: string,
    attemptInput: Omit<LlmLiveAttempt, "attemptIndex"> & { attemptIndex?: number },
    rawUsage: LlmTokenUsageSnapshot | null,
  ): void {
    const record = this.sessions.get(interactionId);
    if (!record) {
      return;
    }
    const attemptRecords = record.attemptRecords ?? new Map<string, LlmLiveAttempt>();
    const existing = attemptRecords.get(attemptInput.invocationId);
    const nextIndex = record.nextAttemptIndex ?? 1;
    const attemptIndex = existing?.attemptIndex ?? attemptInput.attemptIndex ?? nextIndex;
    if (!existing && attemptIndex >= nextIndex) {
      record.nextAttemptIndex = attemptIndex + 1;
    }
    const attempt: LlmLiveAttempt = {
      ...attemptInput,
      attemptIndex,
    };
    attemptRecords.set(attempt.invocationId, attempt);
    record.attemptRecords = attemptRecords;

    const attempts = record.attempts ?? new Map<string, LlmTokenUsageSnapshot | null>();
    attempts.set(attempt.invocationId, rawUsage);
    record.attempts = attempts;

    const { maxAttempts } = getLlmLiveLimits();
    const allAttempts = [...attemptRecords.values()].sort((left, right) => left.attemptIndex - right.attemptIndex);
    const totalAttempts = allAttempts.length;
    const attemptsTruncated = totalAttempts > maxAttempts;
    const visibleAttempts = attemptsTruncated ? allAttempts.slice(-maxAttempts) : allAttempts;

    const sum = summarizeUsage([...attempts.values()]);
    const aggregatedUsage: LlmLiveTokenUsage | null = sum
      ? { ...sum, reasoningTokens: sum.reasoningTokens ?? null }
      : null;

    const now = new Date().toISOString();
    const seq = this.nextSequence();
    record.snapshot = {
      ...record.snapshot,
      seq,
      attempts: visibleAttempts,
      totalAttempts,
      ...(attemptsTruncated ? { attemptsTruncated: true } : {}),
      ...(aggregatedUsage ? { tokenUsage: aggregatedUsage } : {}),
      updatedAt: now,
    };
    this.publish({
      type: "attempt_recorded",
      seq,
      at: now,
      interactionId,
      attempt,
      totalAttempts,
      ...(attemptsTruncated ? { attemptsTruncated: true } : {}),
    });
    if (aggregatedUsage) {
      const usageSeq = this.nextSequence();
      record.snapshot = {
        ...record.snapshot,
        seq: usageSeq,
        tokenUsage: aggregatedUsage,
        updatedAt: now,
      };
      this.publish({
        type: "usage_updated",
        seq: usageSeq,
        at: now,
        interactionId,
        tokenUsage: aggregatedUsage,
      });
    }
  }

  updateUsage(interactionId: string, tokenUsage: LlmLiveTokenUsage | null): void {
    const record = this.sessions.get(interactionId);
    if (!record || !tokenUsage || record.attempts?.size) {
      return;
    }
    const now = new Date().toISOString();
    const seq = this.nextSequence();
    record.snapshot = {
      ...record.snapshot,
      seq,
      tokenUsage,
      updatedAt: now,
    };
    this.publish({
      type: "usage_updated",
      seq,
      at: now,
      interactionId,
      tokenUsage,
    });
  }

  updateAttemptUsage(interactionId: string, id: string, usage: LlmTokenUsageSnapshot | null): void {
    const record=this.sessions.get(interactionId);if(!record)return;
    const attempts=record.attempts ?? new Map();attempts.set(id,usage);
    // Legacy usage updates cannot replace a complete set of physical attempts.
    record.attempts=undefined;
    const sum=summarizeUsage([...attempts.values()]);
    this.updateUsage(interactionId,sum ? {...sum,reasoningTokens:sum.reasoningTokens ?? null}:null);
    record.attempts=attempts;
  }

  complete(interactionId: string): void {
    const record = this.sessions.get(interactionId);
    if (!record) {
      return;
    }
    this.updatePhase(interactionId, "completed", "模型结果已准备完成", LLM_LIVE_SYSTEM_MESSAGES.ready);
    const snapshot = this.sessions.get(interactionId)?.snapshot;
    if (!snapshot) {
      return;
    }
    const seq = this.nextSequence();
    const completedAt = new Date().toISOString();
    this.sessions.set(interactionId, {
      ...record,
      snapshot: {
        ...snapshot,
        seq,
        updatedAt: completedAt,
        completedAt,
      },
    });
    this.publish({
      type: "session_completed",
      seq,
      at: completedAt,
      interactionId,
      totalChars: snapshot.totalChars,
      durationMs: Date.now() - record.startedAtMs,
    });
  }

  fail(interactionId: string, message: string, uiMessage?: UiMessage): void {
    const record = this.sessions.get(interactionId);
    if (!record) {
      return;
    }
    this.updatePhase(interactionId, "failed", message, uiMessage);
    const snapshot = this.sessions.get(interactionId)?.snapshot;
    if (!snapshot) {
      return;
    }
    const seq = this.nextSequence();
    const failedAt = new Date().toISOString();
    this.sessions.set(interactionId, {
      ...record,
      snapshot: {
        ...snapshot,
        seq,
        updatedAt: failedAt,
        completedAt: failedAt,
      },
    });
    this.publish({
      type: "session_failed",
      seq,
      at: failedAt,
      interactionId,
      message,
      uiMessage,
    });
  }

  private matches(event: LlmLiveEvent, filter: LlmLiveSubscriptionFilter): boolean {
    const interactionId = event.type === "session_started"
      ? event.context.interactionId
      : event.interactionId;
    if (filter.interactionId && interactionId !== filter.interactionId) {
      return false;
    }
    const context = this.sessions.get(interactionId)?.snapshot.context;
    return (!filter.taskId || context?.taskId === filter.taskId) && (!filter.itemKey || context?.itemKey === filter.itemKey);
  }

  private publish(event: LlmLiveEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }

  private nextSequence(): number {
    this.nextSeq += 1;
    return this.nextSeq;
  }

  private pruneCompletedSessions(): void {
    const cutoff = Date.now() - COMPLETED_SESSION_RETENTION_MS;
    for (const [interactionId, record] of this.sessions) {
      if (
        (record.snapshot.phase === "completed" || record.snapshot.phase === "failed" || record.snapshot.phase === "cancelled")
        && Date.parse(record.snapshot.updatedAt) < cutoff
      ) {
        this.sessions.delete(interactionId);
      }
    }
  }
}

export class LlmLiveSession {
  constructor(
    private readonly broker: LlmLiveBroker,
    readonly interactionId: string,
  ) {}

  delta(content: string): void {
    this.broker.appendDelta(this.interactionId, content);
  }

  reasoning(content: string): void {
    this.broker.appendReasoning(this.interactionId, content);
  }

  attemptUsage(id: string, usage: LlmTokenUsageSnapshot | null): void {
    this.broker.updateAttemptUsage(this.interactionId,id,usage);
  }

  bindTarget(target: {
    provider?: string | null;
    model?: string | null;
    reasoningEnabled?: boolean;
    promptText?: string | null;
  }): void {
    this.broker.bindTarget(this.interactionId, target);
  }

  recordAttempt(
    attempt: Omit<LlmLiveAttempt, "attemptIndex"> & { attemptIndex?: number },
    rawUsage: LlmTokenUsageSnapshot | null,
  ): void {
    this.broker.recordAttempt(this.interactionId, attempt, rawUsage);
  }

  withAttemptKind<T>(kind: LlmLiveAttemptKind, runner: () => T): T {
    return runWithLlmLiveAttemptKind(kind, runner);
  }

  observe<T>(runner: () => T): T {
    return runWithInvocationUsageObserver(
      (record) => this.attemptUsage(record.invocationId, record.usage),
      runner,
      { exclusiveGroup: "llm_live_session" },
    );
  }

  usage(tokenUsage: LlmLiveTokenUsage | null): void {
    this.broker.updateUsage(this.interactionId, tokenUsage);
  }

  phase(phase: LlmLivePhase, message: string, uiMessage?: UiMessage): void {
    this.broker.updatePhase(this.interactionId, phase, message, uiMessage);
  }

  complete(): void {
    this.broker.complete(this.interactionId);
  }

  fail(error: unknown, uiMessage?: UiMessage): void {
    const message = error instanceof Error ? error.message : "模型调用失败";
    this.broker.fail(this.interactionId, message, uiMessage ?? (error instanceof Error ? undefined : LLM_LIVE_SYSTEM_MESSAGES.failed));
  }
}

export const llmLiveBroker = new LlmLiveBroker();
