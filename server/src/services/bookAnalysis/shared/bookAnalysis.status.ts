import type { BookAnalysisStatus } from "@ai-novel/shared/types/bookAnalysis";

export const BOOK_ANALYSIS_HEARTBEAT_TIMEOUT_ERROR = "任务心跳超时";
export const EMPTY_BOOK_ANALYSIS_RESULT_ERROR = "拆书没有生成可展示的结果，请确认所选模型可用后重新生成。";

export interface BookAnalysisSectionResultState {
  status: string;
  frozen: boolean;
  aiContent: string | null;
  editedContent: string | null;
  structuredDataJson: string | null;
}

function hasMeaningfulStructuredValue(value: unknown): boolean {
  if (typeof value === "string") {
    return value.trim().length > 0;
  }
  if (Array.isArray(value)) {
    return value.some(hasMeaningfulStructuredValue);
  }
  if (value && typeof value === "object") {
    return Object.values(value).some(hasMeaningfulStructuredValue);
  }
  return false;
}

function hasMeaningfulStructuredData(value: string | null): boolean {
  if (!value) {
    return false;
  }
  try {
    return hasMeaningfulStructuredValue(JSON.parse(value));
  } catch {
    return false;
  }
}

export function hasReadableBookAnalysisSectionContent(
  section: Pick<BookAnalysisSectionResultState, "aiContent" | "editedContent" | "structuredDataJson">,
): boolean {
  const effectiveContent = section.editedContent ?? section.aiContent ?? "";
  return effectiveContent.trim().length > 0 || hasMeaningfulStructuredData(section.structuredDataJson);
}

export function isEmptySucceededBookAnalysisSection(
  section: BookAnalysisSectionResultState,
): boolean {
  if (section.frozen || section.status !== "succeeded") {
    return false;
  }
  return !hasReadableBookAnalysisSectionContent(section);
}

export function hasEmptySucceededBookAnalysisSection(
  sections: BookAnalysisSectionResultState[],
): boolean {
  return sections.some(isEmptySucceededBookAnalysisSection);
}

export function reconcileBookAnalysisResultStatus(
  status: BookAnalysisStatus,
  sections: BookAnalysisSectionResultState[],
): BookAnalysisStatus {
  return status === "succeeded" && hasEmptySucceededBookAnalysisSection(sections)
    ? "failed"
    : status;
}

export function computeBookAnalysisCompletionState(
  sections: BookAnalysisSectionResultState[],
  previousStatus?: BookAnalysisStatus,
): {
  status: Exclude<BookAnalysisStatus, "queued" | "running" | "archived">;
  progress: number;
  lastError: string | null;
} {
  const activeSections = sections.filter((item) => !item.frozen);
  if (activeSections.length === 0) {
    const hasReadableFrozen = sections.some((item) => item.frozen && hasReadableBookAnalysisSectionContent(item));
    if (hasReadableFrozen) {
      return {
        status: "succeeded",
        progress: 1,
        lastError: null,
      };
    }
    return {
      status: previousStatus === "cancelled" || previousStatus === "draft" ? previousStatus : "draft",
      progress: 0,
      lastError: null,
    };
  }

  const hasFailedActiveSection = activeSections.some((item) => item.status === "failed");
  const completedActiveSections = activeSections.filter(
    (item) => item.status === "succeeded" && !isEmptySucceededBookAnalysisSection(item),
  );
  const allActiveComplete = completedActiveSections.length === activeSections.length;

  const status: Exclude<BookAnalysisStatus, "queued" | "running" | "archived"> = allActiveComplete
    ? "succeeded"
    : hasFailedActiveSection
      ? "failed"
      : previousStatus === "cancelled" || previousStatus === "draft"
        ? previousStatus
        : "failed";
  const progress = allActiveComplete
    ? 1
    : Number((completedActiveSections.length / activeSections.length).toFixed(4));
  const lastError = allActiveComplete
    ? null
    : hasFailedActiveSection
      ? "部分小节生成失败，请重试失败小节或补跑未完成小节。"
      : status === "cancelled" || status === "draft"
        ? null
        : "仍有未完成小节，可点击补跑未完成小节继续生成。";

  return { status, progress, lastError };
}

export function resolveLiveBookAnalysisStatus(input: {
  status: BookAnalysisStatus;
  pendingManualRecovery?: boolean | null;
  currentStage?: string | null;
  heartbeatAt?: Date | string | null;
}): BookAnalysisStatus {
  if (input.status !== "queued") {
    return input.status;
  }
  if (input.pendingManualRecovery) {
    return "queued";
  }

  const hasCurrentStage = typeof input.currentStage === "string" && input.currentStage.trim().length > 0;
  const hasHeartbeat = Boolean(input.heartbeatAt);

  return hasCurrentStage || hasHeartbeat ? "running" : input.status;
}
