import { i18n as uiI18n } from "@/i18n";
import type { HistoryComparisonExportLabels, ParagraphDiffStatus, ParagraphDiffSummary } from "./paragraphDiff";

function localizedRowStatus(status: ParagraphDiffStatus): string {
  if (status === "modified") return uiI18n.t("historyAndCurve.rowStatusModified", { ns: "directorNext" });
  if (status === "current_only") return uiI18n.t("historyAndCurve.rowStatusCurrentOnly", { ns: "directorNext" });
  if (status === "history_only") return uiI18n.t("historyAndCurve.rowStatusHistoryOnly", { ns: "directorNext" });
  return uiI18n.t("historyAndCurve.rowStatusSame", { ns: "directorNext" });
}

export function buildLocalizedComparisonExportLabels(options?: {
  isComparingDraft?: boolean;
}): HistoryComparisonExportLabels {
  const isZh = !uiI18n.language || uiI18n.language.toLowerCase().startsWith("zh");
  return {
    untitledChapter: uiI18n.t("historyAndCurve.exportUntitledChapter", { ns: "directorNext" }),
    fieldSeparator: isZh ? "：" : ": ",
    formatChapterHeading: (order, title) =>
      uiI18n.t("historyAndCurve.chapterRowTitle", { ns: "directorNext", order, title }),
    snapshotLabelField: uiI18n.t("historyAndCurve.exportSnapshotLabelField", { ns: "directorNext" }),
    snapshotTimeField: uiI18n.t("historyAndCurve.exportSnapshotTimeField", { ns: "directorNext" }),
    exportModeField: uiI18n.t("historyAndCurve.exportModeField", { ns: "directorNext" }),
    deletedExtractMode: uiI18n.t("historyAndCurve.exportModeDeletedExtract", { ns: "directorNext" }),
    paragraphCompareMode: uiI18n.t("historyAndCurve.exportModeParagraphCompare", { ns: "directorNext" }),
    deletedChapterNotice: uiI18n.t("historyAndCurve.deletedChapterReadOnlyNotice", { ns: "directorNext" }),
    historicalProseHeading: uiI18n.t("historyAndCurve.exportHistoricalProseHeading", { ns: "directorNext" }),
    emptyProsePlaceholder: uiI18n.t("historyAndCurve.exportEmptyProsePlaceholder", { ns: "directorNext" }),
    formatSummaryLine: (summary: ParagraphDiffSummary) =>
      uiI18n.t("historyAndCurve.diffSummary", {
        ns: "directorNext",
        total: summary.totalRows,
        same: summary.sameCount,
        modified: summary.modifiedCount,
        currentOnly: summary.currentOnlyCount,
        historyOnly: summary.historyOnlyCount,
      }),
    formatParagraphHeading: (seq, status) =>
      uiI18n.t("historyAndCurve.exportParagraphHeading", {
        ns: "directorNext",
        index: seq,
        status: localizedRowStatus(status),
      }),
    currentProseSubheading: uiI18n.t(
      options?.isComparingDraft ? "historyAndCurve.currentDraftLabel" : "historyAndCurve.currentSavedLabel",
      { ns: "directorNext" },
    ),
    historyProseSubheading: uiI18n.t("historyAndCurve.snapshotVersionLabel", { ns: "directorNext" }),
  };
}
