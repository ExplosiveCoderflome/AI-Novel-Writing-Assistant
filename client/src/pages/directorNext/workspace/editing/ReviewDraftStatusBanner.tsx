import { useState } from "react";
import { AlertTriangle, Check, CheckCircle2, Copy, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import type { StaleReviewDraftConflict } from "./reviewDraftStorage";

export type ReviewDraftSaveState =
  | { status: "idle" }
  | { status: "saving" }
  | { status: "saved"; savedAt: string }
  | { status: "error"; error: string; copyableText: string };

function formatSavedTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleTimeString(uiI18n.resolvedLanguage, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function ReviewDraftStatusBanner({
  saveState,
  restoredCount,
  staleConflicts,
  onKeepCurrentChapter,
  onReapplyStaleDraft,
  onClearRestoredDrafts,
  disabled = false,
}: {
  saveState: ReviewDraftSaveState;
  restoredCount: number;
  staleConflicts: StaleReviewDraftConflict[];
  onKeepCurrentChapter: (chapterId: string) => void;
  onReapplyStaleDraft: (conflict: StaleReviewDraftConflict) => void;
  onClearRestoredDrafts?: () => void;
  disabled?: boolean;
}) {
  useUiTranslation("directorNext");
  const [copiedBackup, setCopiedBackup] = useState(false);

  const showStatusLine = saveState.status !== "idle" || restoredCount > 0;
  if (!showStatusLine && staleConflicts.length === 0) {
    return null;
  }

  const handleCopyBackup = async (text: string) => {
    if (!text) return;
    try {
      await navigator.clipboard?.writeText(text);
      setCopiedBackup(true);
      setTimeout(() => setCopiedBackup(false), 1800);
    } catch {
      /* Clipboard access may be unavailable in restricted contexts. */
    }
  };

  return (
    <div className="space-y-2.5 text-xs">
      {showStatusLine ? (
        <div
          role="status"
          className={`flex flex-wrap items-center justify-between gap-2 rounded-lg px-3 py-2 ${
            saveState.status === "error"
              ? "bg-destructive/10 text-destructive"
              : "bg-muted/35 text-muted-foreground"
          }`}
        >
          <div className="flex flex-wrap items-center gap-2">
            {saveState.status === "error" ? (
              <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
            ) : saveState.status === "saved" ? (
              <CheckCircle2 className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
            ) : null}
            <span>
              {saveState.status === "saving"
                ? uiI18n.t("reviewDraft.statusSaving", { ns: "directorNext" })
                : saveState.status === "saved"
                  ? uiI18n.t("reviewDraft.statusSavedAt", {
                      ns: "directorNext",
                      time: formatSavedTime(saveState.savedAt),
                    })
                  : saveState.status === "error"
                    ? uiI18n.t("reviewDraft.statusSaveFailed", {
                        ns: "directorNext",
                        reason: saveState.error,
                      })
                    : uiI18n.t("reviewDraft.restoredNotice", {
                        ns: "directorNext",
                        count: restoredCount,
                      })}
            </span>
            {restoredCount > 0 && saveState.status !== "idle" && saveState.status !== "error" ? (
              <span className="text-primary">
                · {uiI18n.t("reviewDraft.restoredNotice", { ns: "directorNext", count: restoredCount })}
              </span>
            ) : null}
          </div>

          <div className="flex items-center gap-1.5">
            {saveState.status === "error" && saveState.copyableText ? (
              <Button
                size="sm"
                variant="outline"
                className="h-7 px-2 text-xs"
                disabled={disabled}
                onClick={() => void handleCopyBackup(saveState.copyableText)}
              >
                {copiedBackup ? <Check className="mr-1 size-3" aria-hidden="true" /> : <Copy className="mr-1 size-3" aria-hidden="true" />}
                {copiedBackup
                  ? uiI18n.t("reviewDraft.copiedBackup", { ns: "directorNext" })
                  : uiI18n.t("reviewDraft.copyBackup", { ns: "directorNext" })}
              </Button>
            ) : null}
            {restoredCount > 0 && onClearRestoredDrafts ? (
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs text-muted-foreground"
                disabled={disabled}
                onClick={onClearRestoredDrafts}
              >
                <RotateCcw className="mr-1 size-3" aria-hidden="true" />
                {uiI18n.t("reviewDraft.discardRestoredDrafts", { ns: "directorNext" })}
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      {staleConflicts.length > 0 ? (
        <section
          role="alert"
          className="space-y-3 rounded-xl bg-warning/[0.1] p-3.5 text-foreground"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
            <div className="space-y-1">
              <p className="font-semibold">
                {uiI18n.t("reviewDraft.staleConflictTitle", {
                  ns: "directorNext",
                  count: staleConflicts.length,
                })}
              </p>
              <p className="leading-5 text-muted-foreground">
                {uiI18n.t("reviewDraft.staleConflictDescription", { ns: "directorNext" })}
              </p>
            </div>
          </div>

          <ul className="space-y-3">
            {staleConflicts.map((conflict) => {
              const previewKey = conflict.changedKeys[0];
              return (
                <li key={conflict.chapterId} className="space-y-2 rounded-lg bg-background/80 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium">
                      {uiI18n.t("chapterChanges", { ns: "interaction", order: conflict.chapterOrder, title: conflict.chapterTitle, count: conflict.changedKeys.length })}
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 px-2 text-xs"
                        disabled={disabled}
                        onClick={() => onKeepCurrentChapter(conflict.chapterId)}
                      >
                        {uiI18n.t("reviewDraft.keepLatestProse", { ns: "directorNext" })}
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        className="h-7 px-2 text-xs"
                        disabled={disabled}
                        onClick={() => onReapplyStaleDraft(conflict)}
                      >
                        {uiI18n.t("reviewDraft.reapplyOldDraft", { ns: "directorNext" })}
                      </Button>
                    </div>
                  </div>
                  {previewKey ? (
                    <div className="grid gap-2 md:grid-cols-2">
                      <div className="rounded bg-muted/30 p-2">
                        <div className="mb-1 text-[11px] font-medium text-muted-foreground">
                          {uiI18n.t("reviewDraft.latestProseExcerpt", { ns: "directorNext" })}
                        </div>
                        <p className="line-clamp-3 whitespace-pre-wrap leading-5 text-foreground/85">
                          {conflict.currentFields[previewKey] ?? "—"}
                        </p>
                      </div>
                      <div className="rounded bg-primary/[0.05] p-2">
                        <div className="mb-1 text-[11px] font-medium text-primary">
                          {uiI18n.t("reviewDraft.savedDraftExcerpt", { ns: "directorNext" })}
                        </div>
                        <p className="line-clamp-3 whitespace-pre-wrap leading-5 text-foreground/85">
                          {conflict.savedFields[previewKey] ?? "—"}
                        </p>
                      </div>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
