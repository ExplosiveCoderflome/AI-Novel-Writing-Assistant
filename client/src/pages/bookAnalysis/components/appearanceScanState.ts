import type {
  BookAnalysisCharacterAppearanceScanJob,
  BookAnalysisCharacterAppearanceScanJobStatus,
} from "@ai-novel/shared/types/bookAnalysisCharacter";

export interface AppearanceScanStatusPresentation {
  statusKey:
    | "scanStatusQueued"
    | "scanStatusRunning"
    | "scanStatusCompleted"
    | "scanStatusFailed"
    | "scanStatusCancelled"
    | "scanStatusInterrupted";
  tone: "neutral" | "warning" | "danger";
  cancelActionKey: "cancel" | "stopAppearanceScan" | null;
  primaryActionKey: "scanToPercent" | "scanAgainToPercent" | "retryScanToPercent" | "rescanToPercent";
}

export function isAppearanceScanJobNotFoundError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const candidate = error as {
    status?: number;
    response?: { status?: number };
  };
  return candidate.response?.status === 404 || candidate.status === 404;
}

export function isAppearanceScanJobActiveStatus(
  status: BookAnalysisCharacterAppearanceScanJobStatus | null | undefined,
): boolean {
  return status === "queued" || status === "running";
}

export function shouldRetryAppearanceScanJobQuery(failureCount: number, error: unknown): boolean {
  if (isAppearanceScanJobNotFoundError(error)) {
    return false;
  }
  return failureCount < 2;
}

export function resolveAppearanceScanPresentation(
  job: Pick<BookAnalysisCharacterAppearanceScanJob, "status"> | null | undefined,
): AppearanceScanStatusPresentation | null {
  if (!job) {
    return null;
  }
  switch (job.status) {
    case "queued":
      return {
        statusKey: "scanStatusQueued",
        tone: "neutral",
        cancelActionKey: "cancel",
        primaryActionKey: "scanToPercent",
      };
    case "running":
      return {
        statusKey: "scanStatusRunning",
        tone: "neutral",
        cancelActionKey: "stopAppearanceScan",
        primaryActionKey: "scanToPercent",
      };
    case "succeeded":
      return {
        statusKey: "scanStatusCompleted",
        tone: "neutral",
        cancelActionKey: null,
        primaryActionKey: "scanAgainToPercent",
      };
    case "failed":
      return {
        statusKey: "scanStatusFailed",
        tone: "danger",
        cancelActionKey: null,
        primaryActionKey: "retryScanToPercent",
      };
    case "cancelled":
      return {
        statusKey: "scanStatusCancelled",
        tone: "neutral",
        cancelActionKey: null,
        primaryActionKey: "rescanToPercent",
      };
    case "interrupted":
      return {
        statusKey: "scanStatusInterrupted",
        tone: "warning",
        cancelActionKey: null,
        primaryActionKey: "rescanToPercent",
      };
    default:
      return null;
  }
}
