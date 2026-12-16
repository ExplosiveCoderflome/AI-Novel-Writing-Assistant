import { useMemo, useState } from "react";
import { Check, Copy, CornerDownLeft, Lock, Plus, Replace, RotateCcw, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatNumber, i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import {
  alignParagraphDiff,
  type ParagraphAdoptionMode,
  type ParagraphDiffRow,
} from "./paragraphDiff";

export function ParagraphCompareView({
  currentLabel,
  historyLabel,
  currentText,
  historicalText,
  loadingCurrent = false,
  loadingHistory = false,
  isLocked = false,
  hasEditorCursor = false,
  stagedAdoptionCount = 0,
  onAdoptParagraph,
  onInsertAtCursor,
  onUndoAdoption,
  onResetAdoption,
}: {
  currentLabel: string;
  historyLabel: string;
  currentText: string;
  historicalText: string;
  loadingCurrent?: boolean;
  loadingHistory?: boolean;
  isLocked?: boolean;
  hasEditorCursor?: boolean;
  stagedAdoptionCount?: number;
  onAdoptParagraph?: (row: ParagraphDiffRow, mode: ParagraphAdoptionMode) => void;
  onInsertAtCursor?: (historicalParagraph: string) => void;
  onUndoAdoption?: () => void;
  onResetAdoption?: () => void;
}) {
  useUiTranslation("directorNext");
  const [viewMode, setViewMode] = useState<"paragraph" | "side_by_side">("paragraph");
  const [onlyDifferences, setOnlyDifferences] = useState(false);
  const [copiedRowIndex, setCopiedRowIndex] = useState<number | null>(null);

  const diff = useMemo(
    () => alignParagraphDiff(currentText, historicalText),
    [currentText, historicalText],
  );

  const diffRowCount = diff.summary.modifiedCount + diff.summary.currentOnlyCount + diff.summary.historyOnlyCount;
  const visibleRows = useMemo(
    () => (onlyDifferences ? diff.rows.filter((row) => row.status !== "same") : diff.rows),
    [diff.rows, onlyDifferences],
  );

  const canAdopt = Boolean(onAdoptParagraph) && !isLocked;

  const handleCopyParagraph = async (rowIndex: number, text: string) => {
    if (!text || !navigator.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedRowIndex(rowIndex);
      window.setTimeout(() => {
        setCopiedRowIndex((prev) => (prev === rowIndex ? null : prev));
      }, 1600);
    } catch {
      /* Clipboard access may be unavailable in restricted contexts. */
    }
  };

  if (loadingCurrent || loadingHistory) {
    return (
      <p className="py-10 text-center text-sm text-muted-foreground">
        {loadingCurrent
          ? uiI18n.t("editorSession.loadingChapterProse", { ns: "directorNext" })
          : uiI18n.t("historyAndCurve.loadingVersions", { ns: "directorNext" })}
      </p>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex rounded-md bg-muted/50 p-0.5">
            <button
              type="button"
              onClick={() => setViewMode("paragraph")}
              className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                viewMode === "paragraph"
                  ? "bg-background text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {uiI18n.t("historyAndCurve.compareModeParagraph", { ns: "directorNext" })}
            </button>
            <button
              type="button"
              onClick={() => setViewMode("side_by_side")}
              className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                viewMode === "side_by_side"
                  ? "bg-background text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {uiI18n.t("historyAndCurve.compareModeSideBySide", { ns: "directorNext" })}
            </button>
          </div>
          {viewMode === "paragraph" && diffRowCount > 0 ? (
            <button
              type="button"
              aria-pressed={onlyDifferences}
              onClick={() => setOnlyDifferences((prev) => !prev)}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                onlyDifferences
                  ? "bg-primary/12 text-primary"
                  : "bg-muted/40 text-muted-foreground hover:text-foreground"
              }`}
            >
              {uiI18n.t("historyAndCurve.onlyDifferencesToggle", { ns: "directorNext", count: diffRowCount })}
            </button>
          ) : null}
        </div>
        <span className="tabular-nums text-muted-foreground">
          {uiI18n.t("historyAndCurve.diffSummary", {
            ns: "directorNext",
            total: diff.summary.totalRows,
            same: diff.summary.sameCount,
            modified: diff.summary.modifiedCount,
            currentOnly: diff.summary.currentOnlyCount,
            historyOnly: diff.summary.historyOnlyCount,
          })}
        </span>
      </div>

      {isLocked && onAdoptParagraph ? (
        <div role="status" className="flex items-center gap-2 rounded-lg bg-warning/10 px-3 py-2 text-xs text-warning">
          <Lock className="size-3.5 shrink-0" aria-hidden="true" />
          <span>{uiI18n.t("historyAndCurve.loadIntoDraftLockedHint", { ns: "directorNext" })}</span>
        </div>
      ) : null}

      {stagedAdoptionCount > 0 ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-primary/10 px-3 py-2 text-xs text-foreground"
        >
          <span className="font-medium">
            {uiI18n.t("historyAndCurve.adoptionBarSummary", { ns: "directorNext", count: stagedAdoptionCount })}
          </span>
          <div className="flex items-center gap-1.5">
            {onUndoAdoption ? (
              <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={onUndoAdoption}>
                <Undo2 className="mr-1 size-3.5" aria-hidden="true" />
                {uiI18n.t("historyAndCurve.undoAdoptionButton", { ns: "directorNext" })}
              </Button>
            ) : null}
            {onResetAdoption ? (
              <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-muted-foreground" onClick={onResetAdoption}>
                <RotateCcw className="mr-1 size-3.5" aria-hidden="true" />
                {uiI18n.t("historyAndCurve.resetAdoptionButton", { ns: "directorNext" })}
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      {viewMode === "side_by_side" ? (
        <div className="grid min-h-0 flex-1 gap-4 overflow-y-auto overscroll-contain md:grid-cols-2">
          <section className="flex min-h-0 flex-col space-y-2 rounded-xl bg-muted/20 p-4">
            <header className="flex items-center justify-between text-xs font-semibold text-foreground">
              <span>{currentLabel}</span>
              <span className="tabular-nums text-muted-foreground">{formatNumber(currentText.length)}</span>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto whitespace-pre-wrap text-sm leading-7 text-foreground/90">
              {currentText || "—"}
            </div>
          </section>
          <section className="flex min-h-0 flex-col space-y-2 rounded-xl bg-primary/[0.04] p-4">
            <header className="flex items-center justify-between text-xs font-semibold text-foreground">
              <span>{historyLabel}</span>
              <span className="tabular-nums text-muted-foreground">{formatNumber(historicalText.length)}</span>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto whitespace-pre-wrap text-sm leading-7 text-foreground/90">
              {historicalText || "—"}
            </div>
          </section>
        </div>
      ) : (
        <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto overscroll-contain pr-1">
          {!diff.summary.hasDifferences ? (
            <p className="rounded-lg bg-muted/25 px-3.5 py-2.5 text-xs text-muted-foreground">
              {uiI18n.t("historyAndCurve.noDifferencesNotice", { ns: "directorNext" })}
            </p>
          ) : null}
          {visibleRows.map((row) => {
            const statusText =
              row.status === "modified"
                ? uiI18n.t("historyAndCurve.rowStatusModified", { ns: "directorNext" })
                : row.status === "current_only"
                  ? uiI18n.t("historyAndCurve.rowStatusCurrentOnly", { ns: "directorNext" })
                  : row.status === "history_only"
                    ? uiI18n.t("historyAndCurve.rowStatusHistoryOnly", { ns: "directorNext" })
                    : uiI18n.t("historyAndCurve.rowStatusSame", { ns: "directorNext" });
            const statusClass =
              row.status === "modified"
                ? "text-primary"
                : row.status === "history_only"
                  ? "text-warning"
                  : "text-muted-foreground";
            const rowBg =
              row.status === "same"
                ? "bg-muted/15"
                : row.status === "modified"
                  ? "bg-primary/[0.04]"
                  : row.status === "history_only"
                    ? "bg-warning/[0.06]"
                    : "bg-muted/30";
            const isCopied = copiedRowIndex === row.rowIndex;

            return (
              <div key={row.rowIndex} className={`space-y-2 rounded-xl p-3.5 ${rowBg}`}>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-foreground/80">
                      {uiI18n.t("historyAndCurve.paragraphIndexLabel", { ns: "directorNext", index: row.rowIndex + 1 })}
                    </span>
                    <span className={`font-medium ${statusClass}`}>{statusText}</span>
                  </div>
                  {row.history ? (
                    <div className="flex flex-wrap items-center gap-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-6 px-2 text-[11px] text-muted-foreground"
                        onClick={() => void handleCopyParagraph(row.rowIndex, row.history!.text)}
                      >
                        {isCopied ? <Check className="mr-1 size-3 text-primary" aria-hidden="true" /> : <Copy className="mr-1 size-3" aria-hidden="true" />}
                        {isCopied
                          ? uiI18n.t("historyAndCurve.copiedParagraphButton", { ns: "directorNext" })
                          : uiI18n.t("historyAndCurve.copyParagraphButton", { ns: "directorNext" })}
                      </Button>
                      {canAdopt && row.status === "modified" ? (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-6 px-2 text-[11px]"
                            onClick={() => onAdoptParagraph?.(row, "replace")}
                          >
                            <Replace className="mr-1 size-3" aria-hidden="true" />
                            {uiI18n.t("historyAndCurve.adoptReplaceParagraph", { ns: "directorNext" })}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-6 px-2 text-[11px]"
                            onClick={() => onAdoptParagraph?.(row, "insert_after")}
                          >
                            <Plus className="mr-1 size-3" aria-hidden="true" />
                            {uiI18n.t("historyAndCurve.adoptInsertAfterParagraph", { ns: "directorNext" })}
                          </Button>
                        </>
                      ) : null}
                      {canAdopt && row.status === "history_only" ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-6 px-2 text-[11px]"
                          onClick={() => onAdoptParagraph?.(row, "insert_after")}
                        >
                          <Plus className="mr-1 size-3" aria-hidden="true" />
                          {uiI18n.t("historyAndCurve.adoptInsertParagraph", { ns: "directorNext" })}
                        </Button>
                      ) : null}
                      {canAdopt && hasEditorCursor && onInsertAtCursor && row.status !== "same" ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-[11px]"
                          onClick={() => onInsertAtCursor(row.history!.text)}
                        >
                          <CornerDownLeft className="mr-1 size-3" aria-hidden="true" />
                          {uiI18n.t("historyAndCurve.adoptInsertAtCursor", { ns: "directorNext" })}
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                </div>

                <div className="grid gap-3 md:grid-cols-2">
                  <div className="space-y-1">
                    <div className="text-[11px] font-medium text-muted-foreground">{currentLabel}</div>
                    <p className="whitespace-pre-wrap text-sm leading-7 text-foreground/90">
                      {row.current?.text ?? (
                        <span className="text-xs text-muted-foreground/70">
                          {uiI18n.t("historyAndCurve.emptyParagraphPlaceholder", { ns: "directorNext" })}
                        </span>
                      )}
                    </p>
                  </div>
                  <div className="space-y-1 md:border-l md:border-border/40 md:pl-3">
                    <div className="text-[11px] font-medium text-muted-foreground">{historyLabel}</div>
                    <p className="whitespace-pre-wrap text-sm leading-7 text-foreground/90">
                      {row.history?.text ?? (
                        <span className="text-xs text-muted-foreground/70">
                          {uiI18n.t("historyAndCurve.emptyParagraphPlaceholder", { ns: "directorNext" })}
                        </span>
                      )}
                    </p>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
