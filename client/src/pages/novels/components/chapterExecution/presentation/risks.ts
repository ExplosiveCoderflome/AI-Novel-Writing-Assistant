import {i18n as uiI18n} from "@/i18n";
import {classifyChapterQualityLoopRisk} from "@ai-novel/shared/types/chapterQualityLoop";

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function stringifyRiskLabel(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function qualityLoopActionLabel(value: unknown): string | null {
  switch (value) {
    case "continue":
      return uiI18n.t("presentation.qualityAllowsContinuation", {ns: "novelChapterExecution"});
    case "patch_repair":
      return uiI18n.t("presentation.additionalWritingSuggested", {ns: "novelChapterExecution"});
    case "replan":
      return uiI18n.t("presentation.planRevisionSuggested", {ns: "novelChapterExecution"});
    case "manual_gate":
      return uiI18n.t("presentation.confirmRevisionBoundaries", {ns: "novelChapterExecution"});
    default:
      return null;
  }
}

function qualityLoopStatusLabel(value: unknown): string | null {
  switch (value) {
    case "risk":
      return uiI18n.t("presentation.qualityRisk", {ns: "novelChapterExecution"});
    case "invalid":
      return uiI18n.t("presentation.qualityNeedsRevision", {ns: "novelChapterExecution"});
    case "missing":
      return uiI18n.t("presentation.qualityInformationMissing", {ns: "novelChapterExecution"});
    default:
      return null;
  }
}

function qualityLoopArtifactLabel(value: unknown): string | null {
  switch (value) {
    case "chapter_retention_contract":
      return uiI18n.t("presentation.readerRetentionRisk", {ns: "novelChapterExecution"});
    case "continuity_state":
      return uiI18n.t("presentation.continuityRisk", {ns: "novelChapterExecution"});
    case "rolling_window_review":
      return uiI18n.t("presentation.chapterTransitionRisk", {ns: "novelChapterExecution"});
    case "prose_quality":
      return uiI18n.t("presentation.proseNaturalnessAndDegradationCheck", {ns: "novelChapterExecution"});
    default:
      return null;
  }
}

function parseStructuredRiskFlagsObject(input: string): Record<string, unknown> | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(input);
  } catch {
    return null;
  }
  return isRecord(parsed) ? parsed : null;
}

function parseStructuredRiskFlags(input: string): string[] | null {
  const parsed = parseStructuredRiskFlagsObject(input);
  if (!parsed) return null;
  const labels: string[] = [];
  const qualityLoop = parsed.qualityLoop;
  if (isRecord(qualityLoop)) {
    const qualityLoopRisk = classifyChapterQualityLoopRisk(qualityLoop);
    if (qualityLoopRisk === "non_blocking_quality_debt") {
      labels.push(uiI18n.t("presentation.qualityDebtRecorded", {ns: "novelChapterExecution"}));
    } else if (qualityLoopRisk === "blocking" && qualityLoop.recommendedAction === "continue") {
      labels.push(uiI18n.t("presentation.additionalWritingSuggested", {ns: "novelChapterExecution"}));
      const statusLabel = qualityLoopStatusLabel(
        qualityLoop.overallStatus === "valid" ? "risk" : qualityLoop.overallStatus,
      );
      if (statusLabel) labels.push(statusLabel);
    } else {
      const actionLabel = qualityLoopActionLabel(qualityLoop.recommendedAction);
      const statusLabel = qualityLoopStatusLabel(qualityLoop.overallStatus);
      if (actionLabel) labels.push(actionLabel);
      if (statusLabel) labels.push(statusLabel);
    }
    const signals = Array.isArray(qualityLoop.signals) ? qualityLoop.signals : [];
    signals.forEach((signal) => {
      if (!isRecord(signal) || signal.status === "valid") {
        return;
      }
      const label = qualityLoopArtifactLabel(signal.artifactType);
      if (label) {
        labels.push(label);
      }
    });
  }
  const extraLabels = Object.entries(parsed)
    .filter(([key]) => key !== "qualityLoop")
    .flatMap(([, value]) => Array.isArray(value) ? value : [value])
    .map(stringifyRiskLabel)
    .filter((value): value is string => Boolean(value));
  return Array.from(new Set([...labels, ...extraLabels])).slice(0, 4);
}

export function parseRiskFlags(input: string | null | undefined): string[] {
  if (!input?.trim()) {
    return [];
  }
  const structured = parseStructuredRiskFlags(input.trim());
  if (structured) {
    return structured;
  }
  return input
    .split(/[\n,，;；|]/g)
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
    .slice(0, 4);
}
