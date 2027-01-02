import { readResolution } from "./resolutionDiagnostics";
import type { LlmInvocationUsageRecord } from "@prisma/client";
import type { LlmInvocationUsageItem } from "@ai-novel/shared/types/llmUsage";

export function projectInvocation(row: LlmInvocationUsageRecord): LlmInvocationUsageItem {
  const { id, cacheDiagnostic, cacheHitTokens, cacheMissTokens, cacheWriteTokens, cacheUsageStatus, budgetTraceJson, structureStatus, ...rest } = row;
  let budgetTrace: LlmInvocationUsageItem["budgetTrace"] = null;
  let resolutionDiagnostics: LlmInvocationUsageItem["resolutionDiagnostics"];
  try {
    if (budgetTraceJson) {
      const { resolutionDiagnostics: stored, ...trace } = JSON.parse(budgetTraceJson);
      budgetTrace = trace.source ? trace : null;
      resolutionDiagnostics = readResolution(stored);
      if (resolutionDiagnostics && structureStatus === "invalid" && !resolutionDiagnostics.failure) {
        resolutionDiagnostics.failure = "structure";
      }
    }
  } catch {
    // A damaged diagnostic should not prevent reading the call's usage.
  }
  return { ...rest, invocationId: id, startedAt: row.startedAt.toISOString(), finishedAt: row.finishedAt.toISOString(),
    ...(resolutionDiagnostics ? { resolutionDiagnostics } : {}),
    budgetTrace, structureStatus: structureStatus === "valid" || structureStatus === "invalid" ? structureStatus : null,
    durationMs: row.durationMs ?? row.finishedAt.getTime() - row.startedAt.getTime(), firstTokenMs: row.firstTokenMs ?? null,
    attemptNumber: row.attemptNumber ?? 1, chainId: row.chainId ?? null, parentInvocationId: row.parentInvocationId ?? null,
    structuredMode: row.structuredMode ?? null,
    inputCache: { cacheHitTokens, cacheMissTokens, cacheWriteTokens, cacheUsageStatus: cacheUsageStatus as "reported" | "unavailable" | "invalid" } };
}
