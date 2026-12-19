import { authorFeedback, createUiMessageError } from "../../../../i18n/index.ts";
import type { DirectorCommandResultResponse } from "@ai-novel/shared/types/directorRuntime";

export async function waitForCandidateResult<T extends {batch: unknown}>(
  read: () => Promise<{data?: DirectorCommandResultResponse<T> | null}>,
  signal: AbortSignal,
  wait: () => Promise<void> = () => new Promise(resolve => setTimeout(resolve, 2000)),
): Promise<T> {
  for (;;) {
    signal.throwIfAborted();
    let command: DirectorCommandResultResponse<T> | null | undefined;
    try {
      command = (await read()).data;
    } catch (error) {
      signal.throwIfAborted();
      // A failed status read says nothing about the accepted command. Poll again on transport errors.
      const status = (error as {status?: number})?.status;
      if (!(error instanceof Error) || !("status" in error) ||
          (status && status < 500 && status !== 408 && status !== 429)) throw error;
      await wait();
      continue;
    }
    signal.throwIfAborted();
    if (!command) throw createUiMessageError(authorFeedback("openingMissing"));
    switch (command.status) {
      case "failed":
      case "cancelled":
      case "stale":
        throw (command.errorMessage ? new Error(command.errorMessage) : createUiMessageError(authorFeedback("openingStopped")));
      case "succeeded":
        if (command.result?.batch) return command.result;
        throw createUiMessageError(authorFeedback("openingEmpty"));
      case "queued":
      case "leased":
      case "running":
        await wait();
        break;
      default:
        throw createUiMessageError(authorFeedback("openingUnknown"));
    }
  }
}
