import type { NextFunction, Request, Response } from "express";
import {
  BookAnalysisRequestAbortedError,
  isBookAnalysisRequestAborted,
} from "../../../services/bookAnalysis/shared/bookAnalysis.invocation";

/**
 * Propagates HTTP client disconnect/close to an `AbortSignal` for synchronous auxiliary
 * endpoints so closing a modal or tab stops downstream LLM calls and avoids persisting
 * stale results. Normal background queue endpoints must NOT use this helper.
 */
export async function runWithHttpRequestAbort<T>(
  req: Pick<Request, "on" | "off">,
  res: Pick<Response, "on" | "off" | "writableEnded">,
  runner: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  const handleDisconnect = () => {
    if (!res.writableEnded && !controller.signal.aborted) {
      controller.abort(new BookAnalysisRequestAbortedError());
    }
  };
  req.on("aborted", handleDisconnect);
  res.on("close", handleDisconnect);
  try {
    return await runner(controller.signal);
  } finally {
    req.off("aborted", handleDisconnect);
    res.off("close", handleDisconnect);
  }
}

export function forwardBookAnalysisRouteError(
  res: Pick<Response, "writableEnded" | "destroyed">,
  error: unknown,
  next: NextFunction,
): void {
  if ((res.writableEnded || res.destroyed) && isBookAnalysisRequestAborted(error)) {
    return;
  }
  next(error);
}
