import { formatModelError } from "@ai-novel/shared/errors";

export function normalizeFailureSummary(summary?: string | null, fallback = "当前没有明确失败记录。"): string {
  return formatModelError(summary) ?? (summary?.trim() || fallback);
}
