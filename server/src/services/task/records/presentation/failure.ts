export function normalizeFailureSummary(summary?: string | null, fallback = "当前没有明确失败记录。"): string {
  return summary?.trim() || fallback;
}
