import { useState } from "react";
import { AlertTriangle, Check, Copy, History } from "lucide-react";
import { formatDateTime, i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { Button } from "@/components/ui/button";
import { formatCopyableChapterDraft, type SavedChapterDraftRecord } from "./editorSessionStorage";
import type {
  ChapterDraftConflictState,
  ChapterDraftSavedMeta,
  ChapterDraftStorageErrorState,
} from "./useChapterEditorSession";

function formatShortTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return formatDateTime(date);
}

function resolveDeviceLabel(raw: string | null | undefined): string {
  const trimmed = raw?.trim();
  if (trimmed) return trimmed;
  return uiI18n.t("editorSession.deviceDefaultLabel", { ns: "directorNext" });
}

export function ChapterDraftSessionBanner(props: {
  savedMeta: ChapterDraftSavedMeta | null;
  storageError: ChapterDraftStorageErrorState | null;
  conflict: ChapterDraftConflictState | null;
  canApplyConflictDraft: boolean;
  onApplyConflictDraft: (draft: SavedChapterDraftRecord) => void;
  onDiscardConflictDraft: () => void;
  onKeepCurrentAndDismissOtherTab: () => void;
}) {
  useUiTranslation("directorNext");
  const [copiedStorage, setCopiedStorage] = useState(false);
  const [copiedConflict, setCopiedConflict] = useState(false);

  async function copyText(text: string, target: "storage" | "conflict") {
    try {
      await navigator.clipboard.writeText(text);
      if (target === "storage") {
        setCopiedStorage(true);
        window.setTimeout(() => setCopiedStorage(false), 2000);
      } else {
        setCopiedConflict(true);
        window.setTimeout(() => setCopiedConflict(false), 2000);
      }
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
  }

  if (!props.savedMeta && !props.storageError && !props.conflict) {
    return null;
  }

  return (
    <div className="mb-5 space-y-2.5">
      {props.storageError ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3.5 py-2.5 text-xs text-destructive">
          <div className="flex min-w-0 items-center gap-2">
            <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
            <span className="break-words">
              {uiI18n.t("editorSession.draftSaveFailed", { ns: "directorNext", reason: props.storageError.error })}
            </span>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 shrink-0 gap-1.5 text-xs"
            onClick={() => void copyText(props.storageError!.copyableText, "storage")}
          >
            {copiedStorage ? <Check className="size-3.5" aria-hidden="true" /> : <Copy className="size-3.5" aria-hidden="true" />}
            {copiedStorage
              ? uiI18n.t("editorSession.copiedUnsavedDraft", { ns: "directorNext" })
              : uiI18n.t("editorSession.copyUnsavedDraft", { ns: "directorNext" })}
          </Button>
        </div>
      ) : null}

      {props.conflict ? (
        <div role="status" className="space-y-2.5 rounded-lg border border-warning/35 bg-warning/10 px-3.5 py-3 text-xs">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
            <div className="min-w-0 flex-1 space-y-1">
              <p className="font-medium text-foreground">
                {props.conflict.kind === "other_tab_updated"
                  ? uiI18n.t("editorSession.conflictOtherTabTitle", { ns: "directorNext" })
                  : props.conflict.kind === "manuscript_changed"
                    ? uiI18n.t("editorSession.conflictManuscriptTitle", { ns: "directorNext" })
                    : uiI18n.t("editorSession.conflictBaselineTitle", { ns: "directorNext" })}
              </p>
              <p className="leading-5 text-muted-foreground">
                {props.conflict.kind === "other_tab_updated"
                  ? uiI18n.t("editorSession.conflictOtherTabDescription", {
                    ns: "directorNext",
                    device: resolveDeviceLabel(props.conflict.draft.deviceLabel),
                    time: formatShortTime(props.conflict.draft.savedAt),
                  })
                  : props.conflict.kind === "manuscript_changed"
                    ? uiI18n.t("editorSession.conflictManuscriptDescription", {
                      ns: "directorNext",
                      device: resolveDeviceLabel(props.conflict.draft.deviceLabel),
                      time: formatShortTime(props.conflict.draft.savedAt),
                    })
                    : uiI18n.t("editorSession.conflictBaselineDescription", {
                      ns: "directorNext",
                      device: resolveDeviceLabel(props.conflict.draft.deviceLabel),
                      time: formatShortTime(props.conflict.draft.savedAt),
                    })}
              </p>
            </div>
          </div>

          <div className="rounded-md bg-background/80 px-3 py-2 text-xs text-muted-foreground">
            <div className="mb-1 font-medium text-foreground/80">
              {uiI18n.t("editorSession.savedDraftPreviewLabel", { ns: "directorNext" })} · {props.conflict.draft.title}
            </div>
            <p className="line-clamp-3 whitespace-pre-wrap leading-5">
              {props.conflict.draft.content.slice(0, 220)}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {props.canApplyConflictDraft ? (
              <Button
                type="button"
                size="sm"
                variant="default"
                className="h-7 text-xs"
                onClick={() => props.onApplyConflictDraft(props.conflict!.draft)}
              >
                {props.conflict.kind === "other_tab_updated"
                  ? uiI18n.t("editorSession.useOtherTabDraft", { ns: "directorNext" })
                  : uiI18n.t("editorSession.useSavedDraft", { ns: "directorNext" })}
              </Button>
            ) : null}
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 gap-1.5 text-xs"
              onClick={() => void copyText(
                formatCopyableChapterDraft({
                  chapterOrder: props.conflict!.draft.chapterOrder,
                  title: props.conflict!.draft.title,
                  content: props.conflict!.draft.content,
                }),
                "conflict",
              )}
            >
              {copiedConflict ? <Check className="size-3.5" aria-hidden="true" /> : <Copy className="size-3.5" aria-hidden="true" />}
              {copiedConflict
                ? uiI18n.t("editorSession.copiedConflictDraft", { ns: "directorNext" })
                : uiI18n.t("editorSession.copyConflictDraft", { ns: "directorNext" })}
            </Button>
            {props.conflict.kind === "other_tab_updated" ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 text-xs"
                onClick={props.onKeepCurrentAndDismissOtherTab}
              >
                {uiI18n.t("editorSession.keepCurrentAndDiscardOther", { ns: "directorNext" })}
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 text-xs"
                onClick={props.onDiscardConflictDraft}
              >
                {uiI18n.t("editorSession.keepServerProse", { ns: "directorNext" })}
              </Button>
            )}
          </div>
        </div>
      ) : null}

      {props.savedMeta && !props.storageError ? (
        <div role="status" className="flex flex-wrap items-center gap-2 rounded-md bg-muted/45 px-3 py-1.5 text-xs text-muted-foreground">
          <History className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
          <span>
            {props.savedMeta.restored
              ? uiI18n.t("editorSession.draftRestoredNotice", {
                ns: "directorNext",
                device: resolveDeviceLabel(props.savedMeta.deviceLabel),
                time: formatShortTime(props.savedMeta.savedAt),
              })
              : uiI18n.t("editorSession.draftSavedMeta", {
                ns: "directorNext",
                device: resolveDeviceLabel(props.savedMeta.deviceLabel),
                time: formatShortTime(props.savedMeta.savedAt),
              })}
          </span>
        </div>
      ) : null}
    </div>
  );
}
