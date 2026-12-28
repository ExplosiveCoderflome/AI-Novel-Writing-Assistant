import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { outlineReviewThread, type LocalTarget } from "./outlineReviewThread";
import { createOutlineId } from "../outlineNodes";
import { scopedBrowserKey } from "@/lib/demoSession";
import { useLLMStore } from "@/store/llmStore";

type TrackedTurn = { turnId: string; target?: LocalTarget; sessionId?: string };
type Request = {
  requestText: string;
  baseVersion: number;
  target?: LocalTarget;
  priorId?: string;
  action?: "generate_initial";
  sessionId?: string;
  attachments?: unknown[];
  imageFallbackMode?: string;
  provider?: string;
  model?: string;
};

export function useOutlineReviewTurn(projectId: string, onFinish: (proposalId: string | undefined, target?: LocalTarget) => void) {
  const cache = useQueryClient();
  const key = scopedBrowserKey("outline-active-turn:" + projectId);
  const [tracked, setTracked] = useState<TrackedTurn | null>(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(key) ?? "null");
      return saved?.characterId ? { turnId: saved.turnId, target: { kind: "character", id: saved.characterId } } : saved;
    } catch { return null; }
  });
  const [failure, setFailure] = useState("");
  const retry = useRef<{ signature: string; requestId: string } | null>(null);
  const lastHandled = useRef("");
  function track(turnId: string, target?: LocalTarget, sessionId?: string) {
    const normalizedSession = !target && sessionId && sessionId !== "default" ? sessionId : undefined;
    const next: TrackedTurn = { turnId, target, ...(normalizedSession ? { sessionId: normalizedSession } : {}) };
    setFailure("");
    setTracked(next);
    try { sessionStorage.setItem(key, JSON.stringify(next)); } catch { /* In-memory tracking is sufficient for this visit. */ }
  }
  const target = tracked?.target;
  const thread = outlineReviewThread(projectId, target, tracked?.sessionId);
  const history = useQuery({
    queryKey: thread.queryKey, enabled: !!tracked, queryFn: thread.load,
    refetchInterval: tracked ? 1500 : false,
  });
  const turn = tracked && history.data?.find(item => item.id === tracked.turnId);
  useEffect(() => {
    if (!turn || turn.status === "running" || turn.id === lastHandled.current) return;
    lastHandled.current = turn.id;
    setTracked(null);
    try { sessionStorage.removeItem(key); } catch { /* The completed turn is persisted on the server. */ }
    if (turn.status !== "completed") setFailure(turn.replyText || "这一轮未能完成，可以调整要求后重试。");
    void cache.invalidateQueries({ queryKey: ["outline-pending", projectId] });
    void cache.invalidateQueries({ queryKey: ["outline-review", projectId] });
    void cache.invalidateQueries({ queryKey: ["assistant-sessions", "outline_workbench", projectId] });
    onFinish(turn.result?.id, target);
  }, [turn, key, cache, projectId, onFinish, target]);
  const send = useMutation({
    mutationFn: async (input: Request) => {
      const state = useLLMStore.getState();
      const storeProvider = state.provider.trim();
      const storeModel = state.model.trim();
      const hasExplicitSelection = Boolean(input.provider?.trim() && input.model?.trim());
      const resolvedInput: Request = hasExplicitSelection
        ? input
        : storeProvider && storeModel
          ? { ...input, provider: storeProvider, model: storeModel }
          : input;
      const signature = JSON.stringify(resolvedInput);
      if (retry.current?.signature !== signature) retry.current = { signature, requestId: createOutlineId() };
      const { target, priorId, sessionId, ...rest } = resolvedInput;
      const turnId = await outlineReviewThread(projectId, target, sessionId).send(retry.current.requestId, rest, priorId);
      return { turnId, target, sessionId };
    },
    onError: () => cache.invalidateQueries({ queryKey: ["outline", projectId] }),
    onSuccess: result => {
      retry.current = null;
      track(result.turnId, result.target, result.sessionId);
      void cache.invalidateQueries({ queryKey: outlineReviewThread(projectId, result.target, result.sessionId).queryKey });
      void cache.invalidateQueries({ queryKey: ["assistant-sessions", "outline_workbench", projectId] });
    },
  });
  return { track, target, send: send.mutate, busy: send.isPending || !!tracked, error: send.error?.message || failure || (tracked && history.error?.message), clearError: () => { setFailure(""); send.reset(); } };
}
