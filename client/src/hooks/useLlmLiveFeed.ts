import { useEffect, useMemo, useRef, useState } from "react";
import type {
  LlmLiveSessionSnapshot,
  LlmLiveStreamFrame,
} from "@ai-novel/shared/types/llmLive";
import { API_BASE_URL } from "@/lib/constants";
import { isTerminalLlmLivePhase, subscribeLlmLiveStream, updateLlmLiveSession, type LlmLiveConnectionState } from "@/lib/llmLive";
import {
  clearAllLlmLiveCaches,
  clearLlmLiveCache,
  getLlmLiveCachePolicy,
  llmLiveCacheKey,
  loadLlmLiveCache,
  saveLlmLiveCache,
  setLlmLiveCachePolicy,
} from "@/lib/storage/llmLiveCache";

export function useLlmLiveFeed(input: {
  taskId?: string | null;
  enabled?: boolean;
}) {
  const [sessionsById, setSessionsById] = useState<Record<string, LlmLiveSessionSnapshot>>({});
  const [connectionState, setConnectionState] = useState<LlmLiveConnectionState>("disconnected");
  const [cacheEnabled, setCacheEnabledState] = useState<boolean>(() => getLlmLiveCachePolicy().enabled);
  const pendingFramesRef = useRef<LlmLiveStreamFrame[]>([]);
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hiddenSessionIdsRef = useRef(new Set<string>());
  const cacheKey = llmLiveCacheKey(input.taskId);
  const cacheReadyRef = useRef<string | null>(null);

  useEffect(() => {
    const taskId = input.taskId?.trim();
    cacheReadyRef.current = null;
    if (input.enabled === false) {
      setSessionsById({});
      setConnectionState("disconnected");
      return;
    }

    const controller = new AbortController();
    setSessionsById({});
    const policy = getLlmLiveCachePolicy();
    if (policy.enabled) {
      void loadLlmLiveCache(cacheKey, policy).then((cachedSessions) => {
        if (controller.signal.aborted) {
          return;
        }
        cacheReadyRef.current = cacheKey;
        setSessionsById((current) => ({
          ...Object.fromEntries(cachedSessions
            .filter((session) => !hiddenSessionIdsRef.current.has(session.context.interactionId))
            .map((session) => [session.context.interactionId, session])),
          ...current,
        }));
      }).catch(() => {
        cacheReadyRef.current = cacheKey;
      });
    } else {
      cacheReadyRef.current = cacheKey;
    }
    const flush = () => {
      flushTimerRef.current = null;
      const frames = pendingFramesRef.current.splice(0);
      if (frames.length === 0) {
        return;
      }
      setSessionsById((previous) => {
        const next = { ...previous };
        for (const frame of frames) {
          if (frame.type === "snapshot") {
            // A snapshot is authoritative for active sessions. Terminal history
            // may already have expired on the server and remains local.
            const snapshotIds = new Set(frame.sessions.map((session) => session.context.interactionId));
            for (const [interactionId, session] of Object.entries(next)) {
              if (!snapshotIds.has(interactionId) && !isTerminalLlmLivePhase(session.phase)) {
                delete next[interactionId];
              }
            }
            for (const session of frame.sessions) {
              if (!hiddenSessionIdsRef.current.has(session.context.interactionId)) {
                next[session.context.interactionId] = session;
              }
            }
            continue;
          }
          if (frame.type === "event") {
            const event = frame.event;
            const interactionId = event.type === "session_started"
              ? event.context.interactionId
              : event.interactionId;
            if (event.type === "session_started") {
              hiddenSessionIdsRef.current.delete(interactionId);
            } else if (hiddenSessionIdsRef.current.has(interactionId)) {
              continue;
            }
            const updated = updateLlmLiveSession(next[interactionId], event);
            if (updated) {
              next[interactionId] = updated;
            }
          }
        }
        return next;
      });
    };
    const enqueue = (frame: LlmLiveStreamFrame) => {
      if (frame.type === "ping") {
        return;
      }
      pendingFramesRef.current.push(frame);
      if (!flushTimerRef.current) {
        flushTimerRef.current = setTimeout(flush, 80);
      }
    };

    const stopStream = subscribeLlmLiveStream({
      url: taskId
        ? API_BASE_URL + "/llm-live/stream?taskId=" + encodeURIComponent(taskId)
        : API_BASE_URL + "/llm-live/stream",
      onFrame: enqueue,
      onConnectionState: setConnectionState,
    });
    return () => {
      controller.abort();
      stopStream();
      if (flushTimerRef.current) {
        clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
      pendingFramesRef.current = [];
      setConnectionState("disconnected");
    };
  }, [cacheKey, input.enabled, input.taskId]);

  useEffect(() => {
    if (cacheReadyRef.current !== cacheKey || !cacheEnabled) {
      return;
    }
    const timer = window.setTimeout(() => {
      void saveLlmLiveCache(cacheKey, Object.values(sessionsById), getLlmLiveCachePolicy()).catch(() => undefined);
    }, 750);
    return () => window.clearTimeout(timer);
  }, [cacheEnabled, cacheKey, sessionsById]);

  const setCacheEnabled = (next: boolean) => {
    setLlmLiveCachePolicy({ enabled: next });
    setCacheEnabledState(next);
    if (!next) {
      void clearAllLlmLiveCaches().catch(() => undefined);
    }
  };

  const sessions = useMemo(
    () => Object.values(sessionsById).sort((left, right) => left.startedAt.localeCompare(right.startedAt)),
    [sessionsById],
  );
  const clearSessions = () => {
    pendingFramesRef.current = [];
    void clearLlmLiveCache(cacheKey).catch(() => undefined);
    setSessionsById((previous) => {
      for (const interactionId of Object.keys(previous)) {
        hiddenSessionIdsRef.current.add(interactionId);
      }
      return {};
    });
  };
  return {
    connected: connectionState === "connected",
    connectionState,
    sessions,
    latestSession: sessions[sessions.length - 1] ?? null,
    clearSessions,
    cacheEnabled,
    setCacheEnabled,
  };
}
