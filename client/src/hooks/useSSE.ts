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

  const reset = useCallback(() => {
    abort();
    setContent("");
    setReasoning("");
    setError(null);
    setIsDone(false);
    setEvents([]);
    setPendingApprovals([]);
    setLatestRun(null);
    setRuntimePackage(null);
  }, [abort]);

  const start = useCallback(
    async (url: string, body: unknown) => {
      reset();
      setIsStreaming(true);

      const controller = new AbortController();
      controllerRef.current = controller;
      let receivedText = false;
      let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;

      const interrupt = () => {
        const key = receivedText ? "streamIncomplete" : "streamInterrupted";
        setIsStreaming(false);
        setIsDone(false);
        setError({
          type: "error",
          error: i18n.t(key, { ns: "errors" }),
          uiMessage: { key: `errors:${key}` },
        });
      };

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
        if (controller.signal.aborted) {
          return;
        }

        if (!response.ok) {
          let body: {error?: string; message?: string; uiMessage?: UiMessage} | undefined;
          try {body = await response.json();} catch { /* Non-JSON failures still expose their HTTP status. */ }
          if (controller.signal.aborted) {
            return;
          }
          const message = body?.error || body?.message;
          setError({type: "error", error: message ?? i18n.t("requestStatus", {ns: "errors", status: response.status}),
            uiMessage: body?.uiMessage ?? (message ? undefined : {key: "errors:requestStatus", params: {status: response.status}})});
          setIsStreaming(false);
          return;
        }
        if (!response.body) {
          interrupt();
          return;
        }

        reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        while (true) {
          const { value, done } = await reader.read();
          if (controller.signal.aborted) return;
          buffer += decoder.decode(value, { stream: !done });
          const frames = buffer.split(/\r?\n\r?\n/);
          // A complete final JSON event may arrive without a trailing blank line.
          buffer = done ? "" : frames.pop() ?? "";
          for (const rawFrame of frames) {
            if (controller.signal.aborted) return;
            const data = rawFrame.split(/\r?\n/)
              .filter(line => line.startsWith("data:"))
              .map(line => line.slice(5))
              .join("\n").trim();
            if (!data) continue;
            const frame = JSON.parse(data) as SSEFrame;
            if ((frame.type === "done" && typeof frame.fullContent !== "string")
              || (frame.type === "chunk" && typeof frame.content !== "string")
              || (frame.type === "error" && (typeof frame.error !== "string" || !frame.error))) {
              return interrupt();
            }
            if (frame.type === "chunk" && frame.content) receivedText = true;
            handleFrame(frame);
            if (frame.type === "done" || frame.type === "error") return;
          }
          if (done) {
            if (!controller.signal.aborted) interrupt();
            return;
          }
        }
      } catch {
        // Only our own cancellation is silent. A failed reader can also throw AbortError.
        if (!controller.signal.aborted) interrupt();
      } finally {
        if (reader) {
          void reader.cancel().catch(() => undefined);
          reader.releaseLock();
        }
        if (controllerRef.current === controller) controllerRef.current = null;
      }
    },
    [reset, handleFrame, headersJson],
  );

  useEffect(() => abort, [abort]);

  return {
    start,
    abort,
    reset,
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
