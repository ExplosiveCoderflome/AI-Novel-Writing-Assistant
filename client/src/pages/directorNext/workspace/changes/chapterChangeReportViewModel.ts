import type {
  ChapterChangeReport,
  ChapterChangeSyncStep,
  ChapterSyncRetryResult,
} from "@ai-novel/shared/types/director/chapterChangeReport";

export interface ChapterSyncAttentionSummary {
  showSyncSection: boolean;
  visibleSteps: ChapterChangeSyncStep[];
  canRetry: boolean;
  staleBannerVisible: boolean;
  staleReason: string | null;
}

/**
 * Pure presentation model for chapter sync status, partial-retry eligibility, and
 * version-staleness notices in `ChapterChangeReportPanel`.
 */
export function buildChapterSyncAttentionSummary(report: ChapterChangeReport): ChapterSyncAttentionSummary {
  const visibleSteps = (report.syncSteps ?? []).filter((step) => step.status !== "skipped");
  const hasAttentionStep = visibleSteps.some(
    (step) => step.status === "failed" || step.status === "stale" || step.status === "syncing",
  );
  const staleBannerVisible = report.evidenceFreshness?.status === "stale";
  const canRetry = Boolean(report.retrySync?.canRetry && (report.retrySync.retryableSteps?.length ?? 0) > 0);

  return {
    showSyncSection: hasAttentionStep || staleBannerVisible || canRetry,
    visibleSteps,
    canRetry,
    staleBannerVisible,
    staleReason: report.evidenceFreshness?.reason ?? null,
  };
}

export function summarizeChapterSyncRetryOutcome(result: ChapterSyncRetryResult): {
  kind: "queued_or_done" | "already_up_to_date" | "failed";
  actedCount: number;
  failedReason: string | null;
} {
  const failedStep = result.steps.find((step) => step.outcome === "failed");
  const actedCount = result.steps.filter(
    (step) => step.outcome === "queued" || step.outcome === "succeeded",
  ).length;

  if (failedStep && actedCount === 0) {
    return {
      kind: "failed",
      actedCount: 0,
      failedReason: failedStep.reason || failedStep.label,
    };
  }
  if (actedCount === 0) {
    return {
      kind: "already_up_to_date",
      actedCount: 0,
      failedReason: null,
    };
  }
  return {
    kind: "queued_or_done",
    actedCount,
    failedReason: failedStep?.reason ?? null,
  };
}
