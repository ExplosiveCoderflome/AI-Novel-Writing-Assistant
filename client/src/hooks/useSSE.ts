import { writingModelHeaders } from "@/lib/writingModelHeaders";
import { useCallback, useEffect, useRef, useState } from "react";
import type { SSEFrame, UiMessage } from "@ai-novel/shared/types/api";
import type { ChapterRuntimePackage } from "@ai-novel/shared/types/chapterRuntime";
import { API_BASE_URL } from "@/lib/constants";
import { i18n, localizeStreamFrame, useTranslation } from "@/i18n";

interface UseSSEOptions {
  headers?: Record<string, string>;
  onReasoning?: (content: string) => void;
  onDone?: (fullContent: string) => void | Promise<void>;
  onRunStatus?: (payload: { runId: string; status: string; phase?: "streaming" | "finalizing" | "completed"; message?: string; uiMessage?: UiMessage }) => void;
}

export function useSSE(options?: UseSSEOptions) {
  useTranslation("errors");
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const headersJson = JSON.stringify(options?.headers ?? {});
  const [content, setContent] = useState("");
  const [reasoning, setReasoning] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [isDone, setIsDone] = useState(false);
  const [error, setError] = useState<Extract<SSEFrame, {type: "error"}> | null>(null);
  const [events, setEvents] = useState<Array<Extract<SSEFrame, {
    type: "tool_call" | "tool_result" | "approval_required" | "approval_resolved";
  }>>>([]);
  const [pendingApprovals, setPendingApprovals] = useState<Array<Extract<SSEFrame, { type: "approval_required" }>>>([]);
  const [latestRun, setLatestRun] = useState<Extract<SSEFrame, { type: "run_status" }> | null>(null);
  const [runtimePackage, setRuntimePackage] = useState<ChapterRuntimePackage | null>(null);
  const controllerRef = useRef<AbortController | null>(null);

  const abort = useCallback(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setIsStreaming(false);
  }, []);

  const handleFrame = useCallback(
    (frame: SSEFrame) => {
      if (frame.type === "ping") {
        return;
      }

      if (frame.type === "chunk") {
        setContent((prev) => prev + frame.content);
        return;
      }

      if (frame.type === "reasoning") {
        setReasoning((prev) => prev + frame.content);
        optionsRef.current?.onReasoning?.(frame.content);
        return;
      }

      if (frame.type === "done") {
        setIsStreaming(false);
        setIsDone(true);
        void optionsRef.current?.onDone?.(frame.fullContent);
        return;
      }

      if (frame.type === "tool_call" || frame.type === "tool_result" || frame.type === "approval_required" || frame.type === "approval_resolved") {
        setEvents((prev) => [...prev, frame]);
        if (frame.type === "approval_required") {
          setPendingApprovals((prev) => {
            const exists = prev.some((item) => item.approvalId === frame.approvalId);
            return exists ? prev : [...prev, frame];
          });
        }
        if (frame.type === "approval_resolved") {
          setPendingApprovals((prev) => prev.filter((item) => item.approvalId !== frame.approvalId));
        }
        return;
      }

      if (frame.type === "run_status") {
        setLatestRun(frame);
        optionsRef.current?.onRunStatus?.(frame);
        return;
      }

      if (frame.type === "runtime_package") {
        setRuntimePackage(frame.package);
        return;
      }

      if (frame.type === "error") {
        setIsStreaming(false);
        setIsDone(false);
        setError(frame);
      }
    },
    [],
  );

  const start = useCallback(
    async (url: string, body: unknown) => {
      abort();
      setContent("");
      setReasoning("");
      setError(null);
      setIsDone(false);
      setEvents([]);
      setPendingApprovals([]);
      setLatestRun(null);
      setRuntimePackage(null);
      setIsStreaming(true);

      const controller = new AbortController();
      controllerRef.current = controller;

      try {
        const response = await fetch(url.startsWith("http") ? url : `${API_BASE_URL}${url}`, {
          credentials: "include",
          method: "POST",
          headers: {
            ...(url.startsWith("http") && !url.startsWith(API_BASE_URL + "/") ? {} : writingModelHeaders()),
            "Content-Type": "application/json",
            ...JSON.parse(headersJson),
          },
          body: JSON.stringify(body ?? {}),
          signal: controller.signal,
        });

        if (!response.ok || !response.body) {
          let body: {error?: string; message?: string; uiMessage?: UiMessage} | undefined;
          try {body = await response.json();} catch { /* Non-JSON failures still expose their HTTP status. */ }
          const message = body?.error || body?.message;
          setError({type: "error", error: message ?? i18n.t("requestStatus", {ns: "errors", status: response.status}),
            uiMessage: body?.uiMessage ?? (message ? undefined : {key: "errors:requestStatus", params: {status: response.status}})});
          setIsStreaming(false);
          return;
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder("utf-8");
        let buffer = "";

        while (true) {
          const { value, done } = await reader.read();
          if (done) {
            break;
          }

          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split("\n\n");
          buffer = frames.pop() ?? "";

          for (const rawFrame of frames) {
            const payloadLine = rawFrame
              .split("\n")
              .find((line) => line.startsWith("data:"));
            if (!payloadLine) {
              continue;
            }
            const rawData = payloadLine.replace("data:", "").trim();
            if (!rawData) {
              continue;
            }
            const frame = JSON.parse(rawData) as SSEFrame;
            handleFrame(frame);
          }
        }
      } catch (streamError) {
        if ((streamError as Error).name !== "AbortError") {
          setError(streamError instanceof Error ? {type: "error", error: streamError.message}
            : {type: "error", error: i18n.t("streamFailed", {ns: "errors"}), uiMessage: {key: "errors:streamFailed"}});
          setIsStreaming(false);
        }
      } finally {
        controllerRef.current = null;
      }
    },
    [abort, handleFrame, headersJson],
  );

  useEffect(() => abort, [abort]);

  return {
    start,
    abort,
    content,
    reasoning,
    isStreaming,
    isDone,
    error: error ? localizeStreamFrame(error).error : null,
    events,
    pendingApprovals,
    latestRun: latestRun ? localizeStreamFrame(latestRun) : null,
    runtimePackage,
  };
}
