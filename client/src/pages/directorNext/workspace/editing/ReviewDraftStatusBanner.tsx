import { useState } from "react";
import { AlertTriangle, Check, CheckCircle2, Copy, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { resolveReviewReplacements, reviewDraftTargets, type StaleReviewDraftConflict } from "./reviewDraftStorage";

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
  onReapplyStaleDraft: (conflict: StaleReviewDraftConflict, choices: Record<string, string>) => void;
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
            {staleConflicts.map((conflict) => (
              <DraftConflict key={conflict.chapterId} conflict={conflict} disabled={disabled}
                keep={() => onKeepCurrentChapter(conflict.chapterId)}
                apply={(choices) => onReapplyStaleDraft(conflict, choices)} />
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function DraftConflict({ conflict, disabled, keep, apply }: {
  conflict: StaleReviewDraftConflict;
  disabled: boolean;
  keep: () => void;
  apply: (choices: Record<string, string>) => void;
}) {
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [copyStatus, setCopyStatus] = useState<"copied" | "manual" | null>(null);
  const keys = Object.keys(conflict.currentFields);
  const targets = reviewDraftTargets(conflict);
  const ready = resolveReviewReplacements(conflict, choices);
  const ns = "directorNext" as const;
  async function copyDraft() {
    try {
      await navigator.clipboard.writeText(targets.map(({ key }) => conflict.savedFields[key]).join("\n\n"));
      setCopyStatus("copied");
    } catch {
      setCopyStatus("manual");
    }
  }

  return (
    <li className="space-y-2 py-2">
      <p className="font-medium">{keys.length
        ? uiI18n.t("chapterChanges", { ns: "interaction", order: conflict.chapterOrder, title: conflict.chapterTitle, count: targets.length })
        : uiI18n.t("reviewDraft.unavailableChapter", { ns })}</p>
      {targets.map(({ key, matches }) => {
        const target = matches.length === 1 ? matches[0] : choices[key];
        return (
          <div key={key} className="space-y-1">
            {keys.length > 0 && matches.length !== 1 && (
              <div className="block space-y-1">
                <span>{uiI18n.t(matches.length ? "reviewDraft.repeat" : "reviewDraft.noMatch", { ns })}</span>
                <Select
                  size="sm"
                  aria-label={uiI18n.t(matches.length ? "reviewDraft.repeat" : "reviewDraft.noMatch", { ns })}
                  value={target ?? ""}
                  disabled={disabled}
                  onValueChange={(next) => setChoices({ ...choices, [key]: next })}
                  options={[
                    { value: "", label: uiI18n.t("reviewDraft.chooseTarget", { ns }) },
                    ...(matches.length ? matches : keys).map((id) => ({
                      value: id,
                      label: `${uiI18n.t("reviewDraft.destination", { ns, key: id })} · ${conflict.currentFields[id].slice(0, 60)}`,
                    })),
                  ]}
                />
              </div>
            )}
            <div className="grid gap-2 sm:grid-cols-2">
              {target && <div className="bg-muted/30 p-2">
                <span className="text-muted-foreground">{uiI18n.t("reviewDraft.latestProseExcerpt", { ns })} · {uiI18n.t("reviewDraft.destination", { ns, key: target })}</span>
                <p className="whitespace-pre-wrap break-words">{conflict.currentFields[target]}</p>
              </div>}
              <div className="bg-primary/5 p-2">
                <span className="text-muted-foreground">{uiI18n.t("reviewDraft.savedDraftExcerpt", { ns })}</span>
                <p className="select-text whitespace-pre-wrap break-words">{conflict.savedFields[key]}</p>
              </div>
            </div>
          </div>
        );
      })}
      {!ready && keys.length > 0 && targets.every(({ key, matches }) => matches.length === 1 || choices[key]) && (
        <p role="alert">{uiI18n.t("reviewDraft.duplicateTarget", { ns })}</p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" onClick={copyDraft}>{uiI18n.t("reviewDraft.copyBackup", { ns })}</Button>
        <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={keep}>
          {uiI18n.t(keys.length ? "reviewDraft.keepLatestProse" : "reviewDraft.discardMissing", { ns })}
        </Button>
        {keys.length > 0 && <Button type="button" size="sm" disabled={disabled || !ready} onClick={() => apply(choices)}>
          {uiI18n.t("reviewDraft.reapplyOldDraft", { ns })}
        </Button>}
      </div>
      {copyStatus && <p role="status">{uiI18n.t(copyStatus === "copied" ? "reviewDraft.copiedBackup" : "reviewDraft.copyManually", { ns })}</p>}
    </li>
  );
}
