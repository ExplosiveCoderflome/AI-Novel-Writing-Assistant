import {
  BOOK_ANALYSIS_SECTIONS,
  type BookAnalysisSectionKey,
  type BookAnalysisStatus,
} from "@ai-novel/shared/types/bookAnalysis";

const SINGLE_SECTION_SCOPE_PREFIX = "section_regen:";

const VALID_SECTION_KEYS = new Set<string>(BOOK_ANALYSIS_SECTIONS.map((section) => section.key));
const VALID_PREVIOUS_STATUSES = new Set<BookAnalysisStatus>([
  "draft",
  "queued",
  "running",
  "succeeded",
  "failed",
  "cancelled",
  "archived",
]);

export interface PersistedSingleSectionScope {
  kind: "section";
  sectionKey: BookAnalysisSectionKey;
  previousStatus?: BookAnalysisStatus;
}

export function encodeSingleSectionScope(
  sectionKey: BookAnalysisSectionKey,
  previousStatus?: BookAnalysisStatus,
): string {
  return previousStatus
    ? `${SINGLE_SECTION_SCOPE_PREFIX}${sectionKey}:${previousStatus}`
    : `${SINGLE_SECTION_SCOPE_PREFIX}${sectionKey}`;
}

export function parseSingleSectionScope(
  currentItemKey: string | null | undefined,
): PersistedSingleSectionScope | null {
  if (!currentItemKey || !currentItemKey.startsWith(SINGLE_SECTION_SCOPE_PREFIX)) {
    return null;
  }
  const rest = currentItemKey.slice(SINGLE_SECTION_SCOPE_PREFIX.length);
  const [rawSectionKey, rawPreviousStatus] = rest.split(":");
  if (!rawSectionKey || !VALID_SECTION_KEYS.has(rawSectionKey)) {
    return null;
  }
  const previousStatus = rawPreviousStatus && VALID_PREVIOUS_STATUSES.has(rawPreviousStatus as BookAnalysisStatus)
    ? (rawPreviousStatus as BookAnalysisStatus)
    : undefined;
  return {
    kind: "section",
    sectionKey: rawSectionKey as BookAnalysisSectionKey,
    previousStatus,
  };
}
