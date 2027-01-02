import { z } from "zod";
import { PROVIDER_AUTH_MODES, PROVIDER_REQUEST_PROTOCOLS, REASONING_EFFORTS } from "@ai-novel/shared/types/llm";
import type { LlmResolutionDiagnostics } from "@ai-novel/shared/types/llmUsage";

// Keep the same allow-list on both sides of the journal. Never save raw exception text.
const safeResolution = z.object({
  host: z.string().max(253).regex(/^(?:[a-z0-9._-]+|\[[0-9a-f:]+\])$/i).nullable(),
  authMode: z.enum(PROVIDER_AUTH_MODES),
  protocol: z.enum(PROVIDER_REQUEST_PROTOCOLS),
  reasoningEnabled: z.boolean(),
  reasoningEffort: z.enum(REASONING_EFFORTS).nullable(),
  source: z.enum(["cache", "saved", "defaults", "override"]),
  cachedAt: z.string().datetime().nullable(),
  route: z.enum(["provider", "task", "explicit"]),
  routeDegraded: z.boolean(),
  fallbackUsed: z.boolean(),
  failure: z.enum(["cancelled", "partial", "request", "structure"]).optional(),
  httpStatus: z.number().int().min(400).max(599).optional(),
});

export function readResolution(value: unknown): LlmResolutionDiagnostics | undefined {
  const parsed = safeResolution.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

export function diagnosticHost(baseURL: string): string | null {
  try {
    const url = new URL(baseURL);
    return url.protocol === "http:" || url.protocol === "https:" ? url.hostname || null : null;
  } catch {
    return null;
  }
}

export function finishResolution(
  source: LlmResolutionDiagnostics | undefined,
  status: "completed" | "partial" | "failed",
  error: unknown,
  cancelled = false,
): LlmResolutionDiagnostics | undefined {
  if (!source || status === "completed") return source;
  const statusCode = error && typeof error === "object" && "status" in error ? error.status : null;
  return {
    ...source,
    failure: cancelled ? "cancelled" : status === "partial" ? "partial" : "request",
    ...(typeof statusCode === "number" && Number.isInteger(statusCode) && statusCode >= 400 && statusCode <= 599
      ? { httpStatus: statusCode } : {}),
  };
}
