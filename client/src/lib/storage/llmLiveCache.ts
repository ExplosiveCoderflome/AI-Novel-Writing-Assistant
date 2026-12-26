import { del, delMany, get, keys, set } from "idb-keyval";
import { scopedBrowserKey } from "../demoSession.ts";
import type { LlmLiveSessionSnapshot } from "@ai-novel/shared/types/llmLive";

const MAX_CACHED_SESSIONS = 30;
const CACHE_POLICY_KEY_SUFFIX = "llm-live:cache-policy";

export interface LlmLiveCachePolicy {
  /** When false, live sessions stay memory-only and are never read from or written to IndexedDB (#628). */
  enabled: boolean;
  maxReasoningChars: number;
  maxPromptChars: number;
  maxAttempts: number;
}

export const DEFAULT_LLM_LIVE_CACHE_POLICY: LlmLiveCachePolicy = {
  enabled: true,
  maxReasoningChars: 64_000,
  maxPromptChars: 64_000,
  maxAttempts: 50,
};

function hasIndexedDb(): boolean {
  return typeof globalThis.indexedDB !== "undefined";
}

function safeLocalStorage(): Storage | null {
  try {
    return typeof globalThis.localStorage !== "undefined" ? globalThis.localStorage : null;
  } catch {
    return null;
  }
}

function clampPositiveInt(value: unknown, fallback: number, min = 1, max = 1_000_000): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, Math.floor(value)));
}

export function getLlmLiveCachePolicy(): LlmLiveCachePolicy {
  const storage = safeLocalStorage();
  if (!storage) {
    return { ...DEFAULT_LLM_LIVE_CACHE_POLICY };
  }
  try {
    const raw = storage.getItem(scopedBrowserKey(CACHE_POLICY_KEY_SUFFIX));
    if (!raw) {
      return { ...DEFAULT_LLM_LIVE_CACHE_POLICY };
    }
    const parsed = JSON.parse(raw) as Partial<LlmLiveCachePolicy>;
    return {
      enabled: typeof parsed.enabled === "boolean" ? parsed.enabled : DEFAULT_LLM_LIVE_CACHE_POLICY.enabled,
      maxReasoningChars: clampPositiveInt(parsed.maxReasoningChars, DEFAULT_LLM_LIVE_CACHE_POLICY.maxReasoningChars),
      maxPromptChars: clampPositiveInt(parsed.maxPromptChars, DEFAULT_LLM_LIVE_CACHE_POLICY.maxPromptChars),
      maxAttempts: clampPositiveInt(parsed.maxAttempts, DEFAULT_LLM_LIVE_CACHE_POLICY.maxAttempts, 1, 500),
    };
  } catch {
    return { ...DEFAULT_LLM_LIVE_CACHE_POLICY };
  }
}

export function setLlmLiveCachePolicy(patch: Partial<LlmLiveCachePolicy>): LlmLiveCachePolicy {
  const current = getLlmLiveCachePolicy();
  const next: LlmLiveCachePolicy = {
    enabled: typeof patch.enabled === "boolean" ? patch.enabled : current.enabled,
    maxReasoningChars: clampPositiveInt(patch.maxReasoningChars, current.maxReasoningChars),
    maxPromptChars: clampPositiveInt(patch.maxPromptChars, current.maxPromptChars),
    maxAttempts: clampPositiveInt(patch.maxAttempts, current.maxAttempts, 1, 500),
  };
  const storage = safeLocalStorage();
  if (storage) {
    try {
      storage.setItem(scopedBrowserKey(CACHE_POLICY_KEY_SUFFIX), JSON.stringify(next));
    } catch {
      // Ignore quota / privacy mode storage failures.
    }
  }
  return next;
}

export function sanitizeSessionForCache(
  session: LlmLiveSessionSnapshot,
  policy: LlmLiveCachePolicy = DEFAULT_LLM_LIVE_CACHE_POLICY,
): LlmLiveSessionSnapshot {
  const rawReasoning = session.reasoning ?? "";
  const reasoningExceeded = rawReasoning.length > policy.maxReasoningChars;
  const reasoning = reasoningExceeded ? rawReasoning.slice(-policy.maxReasoningChars) : rawReasoning;
  const reasoningTruncated = Boolean(session.reasoningTruncated) || reasoningExceeded;

  const rawPrompt = session.context.promptText;
  const promptExceeded = typeof rawPrompt === "string" && rawPrompt.length > policy.maxPromptChars;
  const nextContext = promptExceeded
    ? {
      ...session.context,
      promptText: rawPrompt.slice(0, policy.maxPromptChars),
      promptTextTruncated: true,
      promptTextTotalChars: session.context.promptTextTotalChars ?? rawPrompt.length,
    }
    : session.context;

  const rawAttempts = Array.isArray(session.attempts) ? session.attempts : undefined;
  const attemptsExceeded = Boolean(rawAttempts && rawAttempts.length > policy.maxAttempts);
  const attempts = rawAttempts
    ? (attemptsExceeded ? rawAttempts.slice(-policy.maxAttempts) : rawAttempts)
    : undefined;
  const attemptsTruncated = Boolean(session.attemptsTruncated) || attemptsExceeded;

  return {
    ...session,
    context: nextContext,
    reasoning,
    ...(reasoningTruncated ? { reasoningTruncated: true } : {}),
    ...(attempts !== undefined ? { attempts } : {}),
    ...(attemptsTruncated ? { attemptsTruncated: true } : {}),
  };
}

function normalizeCachedSession(value: unknown): LlmLiveSessionSnapshot | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const session = value as Partial<LlmLiveSessionSnapshot>;
  if (!session.context?.interactionId || !session.startedAt || !session.updatedAt || !session.phase) {
    return null;
  }
  return {
    ...session,
    context: session.context,
    seq: session.seq ?? 0,
    phase: session.phase,
    phaseMessage: session.phaseMessage ?? "",
    preview: session.preview ?? "",
    totalChars: session.totalChars ?? 0,
    reasoning: session.reasoning ?? "",
    totalReasoningChars: session.totalReasoningChars ?? 0,
    ...(session.reasoningTruncated ? { reasoningTruncated: true } : {}),
    ...(Array.isArray(session.attempts) ? { attempts: session.attempts } : {}),
    ...(session.attemptsTruncated ? { attemptsTruncated: true } : {}),
    ...(typeof session.totalAttempts === "number" ? { totalAttempts: session.totalAttempts } : {}),
    firstResponseAt: session.firstResponseAt ?? null,
    tokenUsage: session.tokenUsage ?? null,
    startedAt: session.startedAt,
    updatedAt: session.updatedAt,
    completedAt: session.completedAt ?? null,
  };
}

export function llmLiveCacheKeyPrefix(): string {
  return scopedBrowserKey("llm-live:");
}

export function llmLiveCacheKey(taskId?: string | null): string {
  return `${llmLiveCacheKeyPrefix()}${taskId?.trim() || "global"}`;
}

export function selectRecentLlmLiveSessions(
  sessions: LlmLiveSessionSnapshot[],
): LlmLiveSessionSnapshot[] {
  return [...sessions]
    .filter((session) => ["completed", "failed", "cancelled"].includes(session.phase))
    .sort((left, right) => left.updatedAt.localeCompare(right.updatedAt))
    .slice(-MAX_CACHED_SESSIONS);
}

export async function loadLlmLiveCache(
  key: string,
  policy: LlmLiveCachePolicy = getLlmLiveCachePolicy(),
): Promise<LlmLiveSessionSnapshot[]> {
  if (!policy.enabled || !hasIndexedDb()) {
    return [];
  }
  const cached = await get<unknown>(key);
  return Array.isArray(cached)
    ? selectRecentLlmLiveSessions(
      cached
        .map(normalizeCachedSession)
        .filter((session): session is LlmLiveSessionSnapshot => session !== null)
        .map((session) => sanitizeSessionForCache(session, policy)),
    )
    : [];
}

export async function saveLlmLiveCache(
  key: string,
  sessions: LlmLiveSessionSnapshot[],
  policy: LlmLiveCachePolicy = getLlmLiveCachePolicy(),
): Promise<void> {
  if (!policy.enabled || !hasIndexedDb()) {
    return;
  }
  const sanitized = selectRecentLlmLiveSessions(sessions).map((session) => sanitizeSessionForCache(session, policy));
  await set(key, sanitized);
}

export async function clearLlmLiveCache(key: string): Promise<void> {
  if (!hasIndexedDb()) {
    return;
  }
  await del(key);
}

/**
 * Clears all task-scoped live history entries within the current browser/demo namespace
 * without touching non-live IndexedDB keys or other demo visitors (#628).
 */
export async function clearAllLlmLiveCaches(ops?: {
  listKeys?: () => Promise<IDBValidKey[]>;
  deleteKeys?: (targetKeys: IDBValidKey[]) => Promise<void>;
}): Promise<number> {
  if (!ops && !hasIndexedDb()) {
    return 0;
  }
  const listKeys = ops?.listKeys ?? keys;
  const deleteKeys = ops?.deleteKeys ?? delMany;
  const prefix = llmLiveCacheKeyPrefix();
  const matching = (await listKeys()).filter(
    (key): key is string => typeof key === "string" && key.startsWith(prefix),
  );
  if (matching.length > 0) {
    await deleteKeys(matching);
  }
  return matching.length;
}
