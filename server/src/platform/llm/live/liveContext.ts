import { AsyncLocalStorage } from "node:async_hooks";
import type { LlmLiveAttemptKind } from "@ai-novel/shared/types/llmLive";
import type { LlmLiveSession } from "./LlmLiveBroker";

export interface ActiveLiveSessionContext {
  session: LlmLiveSession;
  attemptKind: LlmLiveAttemptKind;
}

const activeLiveSessionStore = new AsyncLocalStorage<ActiveLiveSessionContext>();

export function getActiveLlmLiveContext(): ActiveLiveSessionContext | undefined {
  return activeLiveSessionStore.getStore();
}

export function runWithActiveLlmLiveSession<T>(
  session: LlmLiveSession,
  runner: () => T,
  options: { attemptKind?: LlmLiveAttemptKind } = {},
): T {
  return activeLiveSessionStore.run(
    {
      session,
      attemptKind: options.attemptKind ?? "main",
    },
    runner,
  );
}

export function runWithLlmLiveAttemptKind<T>(
  kind: LlmLiveAttemptKind,
  runner: () => T,
): T {
  const current = activeLiveSessionStore.getStore();
  if (!current) {
    return runner();
  }
  return activeLiveSessionStore.run(
    {
      session: current.session,
      attemptKind: kind,
    },
    runner,
  );
}
