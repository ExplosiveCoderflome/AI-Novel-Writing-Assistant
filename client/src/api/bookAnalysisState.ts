import type { BookAnalysis } from "@ai-novel/shared/types/bookAnalysis";

export function bookAnalysisRunState(
  analysis: Pick<BookAnalysis, "status" | "pendingManualRecovery">,
  status = analysis.status,
): "inactive" | "paused" | "active" {
  if (status !== "queued" && status !== "running") return "inactive";
  return analysis.pendingManualRecovery ? "paused" : "active";
}
