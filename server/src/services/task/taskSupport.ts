import type { TaskKind, TaskStatus } from "@ai-novel/shared/types/task";
import {
  extractStructuredOutputErrorCategory,
} from "../../llm/structuredOutput";
import { summarizeStructuredOutputFailure } from "../../llm/structuredInvoke";

export {normalizeFailureSummary} from "./records";

export function resolveStructuredFailureSummary(summary?: string | null): {
  failureCode: string | null;
  failureSummary: string | null;
} {
  if (!summary?.trim()) {
    return {
      failureCode: null,
      failureSummary: null,
    };
  }
  const category = extractStructuredOutputErrorCategory(summary);
  if (!category) {
    return {
      failureCode: null,
      failureSummary: null,
    };
  }
  const details = summarizeStructuredOutputFailure({
    error: summary,
    fallbackAvailable: false,
  });
  return {
    failureCode: details.failureCode,
    failureSummary: details.summary,
  };
}

export function isArchivableTaskStatus(status: TaskStatus): boolean {
  return status === "succeeded" || status === "failed" || status === "cancelled";
}

export {buildTaskRecoveryHint,getTaskRecoveryHintUiMessage,getTaskRecordUiMessages} from "./records";
