import { AsyncLocalStorage } from "node:async_hooks";
import { publicErrorMessage } from "../middleware/errorHandler";
import type { Response } from "express";
import type { BaseMessageChunk } from "@langchain/core/messages";
import type { SSEFrame } from "@ai-novel/shared/types/api";
import { explainModelError, formatModelError } from "@ai-novel/shared/errors";

const requestAbortStorage = new AsyncLocalStorage<AbortSignal>();

export function runWithRequestAbortSignal<T>(signal: AbortSignal, fn: () => T): T {
  return requestAbortStorage.run(signal, fn);
}

export function getCurrentRequestAbortSignal(): AbortSignal | undefined {
  return requestAbortStorage.getStore();
}

export type WritableSSEFrame = Extract<
  SSEFrame,
  {
    type:
    | "chunk"
    | "done"
    | "error"
    | "ping"
    | "reasoning"
    | "runtime_package"
    | "tool_call"
    | "tool_result"
    | "approval_required"
    | "approval_resolved"
    | "run_status";
  }
>;

export interface StreamDonePayload {
  fullContent?: string;
  frames?: WritableSSEFrame[];
}

export interface StreamDoneHelpers {
  writeFrame: (payload: WritableSSEFrame) => void;
  signal?: AbortSignal;
}

function isResponseClosed(res: Response): boolean {
  const response = res as Response & { closed?: boolean; writableFinished?: boolean };
  return Boolean(
    response.writableEnded
    || response.destroyed
    || response.closed
    || response.writableFinished,
  );
}

export interface ResponseAbortControllerHandle {
  controller: AbortController;
  signal: AbortSignal;
  isClosed: () => boolean;
  dispose: () => void;
}

export function createResponseAbortController(res: Response): ResponseAbortControllerHandle {
  const controller = new AbortController();
  const responseEvents = res as Response & {
    closed?: boolean;
    writableFinished?: boolean;
    on?: (event: string, listener: () => void) => void;
    off?: (event: string, listener: () => void) => void;
    removeListener?: (event: string, listener: () => void) => void;
  };
  const onClose = () => {
    if (responseEvents.writableEnded || responseEvents.writableFinished) {
      return;
    }
    if (!controller.signal.aborted) {
      controller.abort(new Error("SSE client disconnected."));
    }
  };
  if (isResponseClosed(res) && !responseEvents.writableEnded && !responseEvents.writableFinished) {
    controller.abort(new Error("SSE client disconnected."));
  }
  responseEvents.on?.("close", onClose);
  responseEvents.on?.("error", onClose);
  return {
    controller,
    signal: controller.signal,
    isClosed: () => controller.signal.aborted || isResponseClosed(res),
    dispose: () => {
      if (typeof responseEvents.off === "function") {
        responseEvents.off("close", onClose);
        responseEvents.off("error", onClose);
      } else if (typeof responseEvents.removeListener === "function") {
        responseEvents.removeListener("close", onClose);
        responseEvents.removeListener("error", onClose);
      }
    },
  };
}

export function writeSSEFrame(res: Response, payload: WritableSSEFrame): void {
  if (isResponseClosed(res)) {
    return;
  }
  const modelError = payload.type === "error" ? explainModelError(payload.error) : null;
  const frame = payload.type === "error" ? {...payload, error: formatModelError(payload.error) ?? payload.error,
    uiMessage: payload.uiMessage ?? modelError?.uiMessage} : payload;
  res.write(`data: ${JSON.stringify(frame)}\n\n`);
}

function normalizeChunkContent(content: BaseMessageChunk["content"]): string {
  if (typeof content === "string") {
    return content;
  }

  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") {
          return part;
        }
        if (typeof part === "object" && part && "text" in part && typeof part.text === "string") {
          return part.text;
        }
        return "";
      })
      .join("");
  }

  return "";
}

export function initSSE(res: Response): () => void {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders?.();

  const heartbeat = setInterval(() => {
    writeSSEFrame(res, { type: "ping" });
  }, 15000);

  return () => clearInterval(heartbeat);
}

export async function streamToSSE(
  res: Response,
  stream: AsyncIterable<BaseMessageChunk>,
  onDone?: (
    fullContent: string,
    helpers: StreamDoneHelpers,
  ) => void | StreamDonePayload | Promise<void | StreamDonePayload>,
  externalSignal?: AbortSignal,
): Promise<void> {
  const disposeHeartbeat = initSSE(res);
  let fullContent = "";
  let endedEarly = false;
  let serverEnding = false;
  const effectiveExternalSignal = externalSignal ?? getCurrentRequestAbortSignal();
  let clientClosed = Boolean(effectiveExternalSignal?.aborted || isResponseClosed(res));
  const abortController = new AbortController();
  let resolveAbort!: () => void;
  const abortPromise = new Promise<void>((resolve) => {
    resolveAbort = resolve;
  });
  const markClientClosed = () => {
    if (serverEnding || clientClosed) {
      return;
    }
    clientClosed = true;
    if (!abortController.signal.aborted) {
      abortController.abort(effectiveExternalSignal?.reason ?? new Error("SSE client disconnected."));
    }
    resolveAbort();
  };
  if (clientClosed) {
    abortController.abort(effectiveExternalSignal?.reason ?? new Error("SSE client disconnected."));
    resolveAbort();
  }
  const responseEvents = res as Response & {
    on?: (event: string, listener: () => void) => void;
    off?: (event: string, listener: () => void) => void;
    removeListener?: (event: string, listener: () => void) => void;
  };
  responseEvents.on?.("close", markClientClosed);
  responseEvents.on?.("error", markClientClosed);
  effectiveExternalSignal?.addEventListener("abort", markClientClosed, { once: true });

  const iterator = stream[Symbol.asyncIterator]();
  let iteratorDone = false;
  const closeIteratorOnce = async () => {
    if (iteratorDone) {
      return;
    }
    iteratorDone = true;
    try {
      await iterator.return?.();
    } catch {
      // Ignore cleanup errors after client disconnect or failure.
    }
  };

  try {
    while (true) {
      if (clientClosed || isResponseClosed(res)) {
        endedEarly = true;
        markClientClosed();
        break;
      }
      const nextPromise = iterator.next();
      const raceResult = await Promise.race([
        nextPromise.then((step) => ({ aborted: false as const, step })),
        abortPromise.then(() => ({ aborted: true as const })),
      ]);
      if (raceResult.aborted || clientClosed || isResponseClosed(res)) {
        nextPromise.catch(() => undefined);
        endedEarly = true;
        markClientClosed();
        break;
      }
      if (raceResult.step.done) {
        iteratorDone = true;
        break;
      }
      const text = normalizeChunkContent(raceResult.step.value.content);
      if (!text) {
        continue;
      }
      fullContent += text;
      writeSSEFrame(res, { type: "chunk", content: text });
    }

    if (endedEarly || clientClosed || isResponseClosed(res)) {
      await closeIteratorOnce();
      return;
    }

    const donePayload = await runWithRequestAbortSignal(abortController.signal, () => onDone?.(fullContent, {
      writeFrame: (payload) => writeSSEFrame(res, payload),
      signal: abortController.signal,
    }));
    if (clientClosed || isResponseClosed(res)) {
      return;
    }
    if (donePayload?.frames?.length) {
      for (const frame of donePayload.frames) {
        writeSSEFrame(res, frame);
      }
    }
    if (donePayload?.fullContent) {
      fullContent = donePayload.fullContent;
    }
    writeSSEFrame(res, { type: "done", fullContent });
  } catch (error) {
    await closeIteratorOnce();
    if (!clientClosed && !isResponseClosed(res)) {
      const failure = publicErrorMessage(error, "流式输出失败。", "serviceErrors:streamFailed");
      writeSSEFrame(res, {
        type: "error",
        error: formatModelError(error) ?? failure.error,
        uiMessage: explainModelError(error)?.uiMessage ?? failure.uiMessage,
      });
    }
  } finally {
    serverEnding = true;
    effectiveExternalSignal?.removeEventListener("abort", markClientClosed);
    if (typeof responseEvents.off === "function") {
      responseEvents.off("close", markClientClosed);
      responseEvents.off("error", markClientClosed);
    } else if (typeof responseEvents.removeListener === "function") {
      responseEvents.removeListener("close", markClientClosed);
      responseEvents.removeListener("error", markClientClosed);
    }
    disposeHeartbeat();
    if (!isResponseClosed(res)) {
      res.end();
    }
  }
}
