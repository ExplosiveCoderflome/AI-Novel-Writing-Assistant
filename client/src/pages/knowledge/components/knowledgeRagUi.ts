import { i18n as uiI18n, localizeMessage } from "../../../i18n/index.ts";
import type { RagJobProgress, RagJobSummary } from "@/api/knowledge";

export function progressLabel(progress: RagJobProgress): string {
  return localizeMessage(progress.uiLabel ?? { key: "interaction:indexStage_" + progress.stage }, progress.label);
}

export function progressDetail(progress: RagJobProgress): string {
  return localizeMessage(progress.uiDetail, progress.detail);
}

export function formatStatus(status: string): string {
  switch (status) {
    case "enabled":
      return uiI18n.t("ragEnabled", { ns: "interaction" });
    case "disabled":
      return uiI18n.t("ragDisabled", { ns: "interaction" });
    case "archived":
      return uiI18n.t("ragArchived", { ns: "interaction" });
    case "idle":
      return uiI18n.t("ragIdle", { ns: "interaction" });
    case "queued":
      return uiI18n.t("ragQueued", { ns: "interaction" });
    case "running":
      return uiI18n.t("ragRunning", { ns: "interaction" });
    case "succeeded":
      return uiI18n.t("ragSucceeded", { ns: "interaction" });
    case "cancelled":
      return uiI18n.t("indexStage_cancelled", { ns: "interaction" });
    case "failed":
      return uiI18n.t("ragFailed", { ns: "interaction" });
    default:
      return status;
  }
}

export function getRagJobProgressPercent(job: RagJobSummary): number {
  const raw = job.progress?.percent ?? (job.status === "succeeded" ? 1 : 0);
  return Math.max(0, Math.min(100, Math.round(raw * 100)));
}

export function getRagJobProgressWidth(job: RagJobSummary): string {
  const percent = getRagJobProgressPercent(job);
  if (job.status === "queued" || job.status === "running") {
    return `${Math.max(percent, 6)}%`;
  }
  return `${percent}%`;
}

export function formatRagJobMeta(job: RagJobSummary): string {
  const parts = [job.jobType, uiI18n.t("ragAttempts", { ns: "interaction", current: job.attempts, limit: job.maxAttempts })];
  if (job.progress?.current !== undefined && job.progress?.total !== undefined && job.progress.total > 0) {
    parts.push(`${job.progress.current}/${job.progress.total}`);
  }
  if (job.progress?.chunks) {
    parts.push(uiI18n.t("ragChunks", { ns: "interaction", total: job.progress.chunks }));
  }
  if (job.progress?.documents) {
    parts.push(uiI18n.t("ragDocuments", { ns: "interaction", total: job.progress.documents }));
  }
  return parts.join(" | ");
}
