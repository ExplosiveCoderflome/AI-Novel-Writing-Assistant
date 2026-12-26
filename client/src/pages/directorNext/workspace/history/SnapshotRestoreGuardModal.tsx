import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { AlertTriangle, CheckCircle2, Copy, ShieldAlert, ShieldCheck } from "lucide-react";
import type {
  NovelSnapshotPreservedItemKey,
  NovelSnapshotRestoreCopyResult,
  NovelSnapshotRestoreResult,
} from "@ai-novel/shared/types/novel";
import {
  previewNovelSnapshotRestore,
  restoreNovelSnapshot,
  restoreNovelSnapshotToCopy,
} from "@/api/novel/production";
import { queryKeys } from "@/api/queryKeys";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AppDialogContent, Dialog } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { SnapshotRestoreChecklistPanel } from "./SnapshotRestoreChecklistPanel";

const PRESERVED_LABEL_KEYS = {
  billing_and_usage: "historyAndCurve.preservedBilling",
  run_history: "historyAndCurve.preservedRunHistory",
  characters_and_relations: "historyAndCurve.preservedCharacters",
  world_settings: "historyAndCurve.preservedWorld",
  author_preferences: "historyAndCurve.preservedPreferences",
  manual_locked_chapters: "historyAndCurve.preservedLockedChapters",
} as const satisfies Record<NovelSnapshotPreservedItemKey, string>;

export function SnapshotRestoreGuardModal({
  novelId,
  snapshotId,
  snapshotLabel,
  defaultCopyTitle,
  hasVolumePlan,
  isLegacySnapshot = false,
  mode,
  onClose,
  onRestored,
}: {
  novelId: string;
  snapshotId: string;
  snapshotLabel: string;
  defaultCopyTitle?: string;
  hasVolumePlan?: boolean;
  isLegacySnapshot?: boolean;
  mode: "restore_original" | "restore_copy";
  onClose: () => void;
  onRestored?: () => void;
}) {
  useUiTranslation("directorNext");
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [preserveManualLocked, setPreserveManualLocked] = useState(true);
  const [restoreVolumePlan, setRestoreVolumePlan] = useState(Boolean(hasVolumePlan));
  const [authorized, setAuthorized] = useState(false);
  const [copyTitle, setCopyTitle] = useState(defaultCopyTitle ?? "");
  const [copyResult, setCopyResult] = useState<NovelSnapshotRestoreCopyResult | null>(null);
  const [restoreResult, setRestoreResult] = useState<Partial<NovelSnapshotRestoreResult> | null>(null);

  const previewQuery = useQuery({
    queryKey: ["director-snapshot-restore-preview", novelId, snapshotId, preserveManualLocked, restoreVolumePlan],
    queryFn: () =>
      previewNovelSnapshotRestore(novelId, snapshotId, {
        preserveManualLocked,
        restoreVolumePlan,
      }),
    enabled: mode === "restore_original" && Boolean(novelId && snapshotId),
    retry: false,
  });

  const preview = previewQuery.data?.data ?? null;
  const blockedByActiveExecution = Boolean(preview?.activeExecutionCheck?.hasActiveExecution);

  const restoreOriginalMutation = useMutation({
    mutationFn: () =>
      restoreNovelSnapshot(novelId, snapshotId, {
        preserveManualLocked,
        restoreVolumePlan,
        skipUnchanged: true,
        confirmationManifest: preview?.confirmationManifest,
      }),
    onSuccess: async (response) => {
      setRestoreResult(response.data ?? null);
      toast.success(uiI18n.t("historyAndCurve.restoreOriginalSuccessToast", { ns: "directorNext" }));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["director-book-history", novelId] }),
        queryClient.invalidateQueries({ queryKey: ["directorBookWorkspace", novelId] }),
        queryClient.invalidateQueries({ queryKey: queryKeys.novels.snapshots(novelId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.directorNext.summary(novelId) }),
      ]);
      onRestored?.();
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : uiI18n.t("historyAndCurve.restoreActionFailed", { ns: "directorNext" }));
      void previewQuery.refetch();
    },
  });

  const restoreCopyMutation = useMutation({
    mutationFn: () =>
      restoreNovelSnapshotToCopy(novelId, snapshotId, {
        title: copyTitle.trim() || undefined,
        restoreVolumePlan: hasVolumePlan ? restoreVolumePlan : false,
      }),
    onSuccess: (response) => {
      if (response.data) {
        setCopyResult(response.data);
        toast.success(uiI18n.t("historyAndCurve.restoreCopySuccessToast", { ns: "directorNext" }));
      }
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : uiI18n.t("historyAndCurve.restoreActionFailed", { ns: "directorNext" }));
    },
  });

  const isBusy = restoreOriginalMutation.isPending || restoreCopyMutation.isPending;

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !isBusy) onClose(); }}>
      <AppDialogContent
        title={uiI18n.t(
          mode === "restore_copy" ? "historyAndCurve.restoreCopyDialogTitle" : "historyAndCurve.restoreOriginalDialogTitle",
          { ns: "directorNext" },
        )}
        description={snapshotLabel}
        className="lg:max-w-3xl"
        bodyClassName="max-h-[72dvh] space-y-4 overflow-y-auto text-xs"
        footer={
          copyResult ? (
            <>
              <Button size="sm" variant="outline" onClick={onClose}>
                {uiI18n.t("historyAndCurve.closeAction", { ns: "directorNext" })}
              </Button>
              <Button
                size="sm"
                onClick={() => {
                  onClose();
                  navigate(copyResult.targetRoute);
                }}
              >
                {uiI18n.t("historyAndCurve.openNewCopyButton", { ns: "directorNext" })}
              </Button>
            </>
          ) : restoreResult ? (
            <Button size="sm" onClick={onClose}>
              {uiI18n.t("historyAndCurve.closeAction", { ns: "directorNext" })}
            </Button>
          ) : mode === "restore_copy" ? (
            <>
              <Button size="sm" variant="outline" disabled={isBusy} onClick={onClose}>
                {uiI18n.t("historyAndCurve.cancelAction", { ns: "directorNext" })}
              </Button>
              <Button size="sm" disabled={isBusy} onClick={() => restoreCopyMutation.mutate()}>
                <Copy className="mr-1.5 size-3.5" aria-hidden="true" />
                {restoreCopyMutation.isPending
                  ? uiI18n.t("historyAndCurve.restoringCopyBusy", { ns: "directorNext" })
                  : uiI18n.t("historyAndCurve.confirmRestoreCopyButton", { ns: "directorNext" })}
              </Button>
            </>
          ) : (
            <>
              <Button size="sm" variant="outline" disabled={isBusy} onClick={onClose}>
                {uiI18n.t("historyAndCurve.cancelAction", { ns: "directorNext" })}
              </Button>
              <Button
                size="sm"
                variant="destructive"
                disabled={isBusy || !preview || blockedByActiveExecution || !authorized}
                onClick={() => restoreOriginalMutation.mutate()}
              >
                <ShieldCheck className="mr-1.5 size-3.5" aria-hidden="true" />
                {restoreOriginalMutation.isPending
                  ? uiI18n.t("historyAndCurve.restoringOriginalBusy", { ns: "directorNext" })
                  : uiI18n.t("historyAndCurve.confirmRestoreOriginalButton", { ns: "directorNext" })}
              </Button>
            </>
          )
        }
      >
        {copyResult ? (
          <div className="space-y-3 rounded-xl bg-success/10 p-4 text-xs">
            <div className="flex items-center gap-2 font-semibold text-success">
              <CheckCircle2 className="size-4" aria-hidden="true" />
              <span>{uiI18n.t("historyAndCurve.restoreCopyDoneHeading", { ns: "directorNext", title: copyResult.title })}</span>
            </div>
            <p className="leading-5 text-muted-foreground">
              {uiI18n.t("historyAndCurve.restoreCopyDoneDetail", {
                ns: "directorNext",
                chapters: copyResult.restoredChapterCount,
              })}
            </p>
            <SnapshotRestoreChecklistPanel items={copyResult.restoreChecklist} isLegacySnapshot={copyResult.isLegacySnapshot} compact />
          </div>
        ) : restoreResult ? (
          <div className="space-y-3 rounded-xl bg-success/10 p-4 text-xs">
            <div className="flex items-center gap-2 font-semibold text-success">
              <CheckCircle2 className="size-4" aria-hidden="true" />
              <span>{uiI18n.t("historyAndCurve.restoreOriginalDoneHeading", { ns: "directorNext" })}</span>
            </div>
            <ul className="space-y-1 text-muted-foreground">
              <li>
                {uiI18n.t("historyAndCurve.restoreOriginalBackupVerified", {
                  ns: "directorNext",
                  backupId: restoreResult.backupSnapshotId ?? "",
                })}
              </li>
              {restoreResult.directorEpochAdvanced ? (
                <li>{uiI18n.t("historyAndCurve.restoreOriginalFencedNotice", { ns: "directorNext" })}</li>
              ) : null}
              {restoreResult.finalApprovalInvalidated ? (
                <li>{uiI18n.t("historyAndCurve.restoreOriginalApprovalInvalidated", { ns: "directorNext" })}</li>
              ) : null}
            </ul>
          </div>
        ) : mode === "restore_copy" ? (
          <div className="space-y-3">
            <p className="leading-5 text-muted-foreground">
              {uiI18n.t("historyAndCurve.restoreCopySafetyExplanation", { ns: "directorNext" })}
            </p>
            <label className="grid gap-1.5">
              <span className="font-medium text-foreground">
                {uiI18n.t("historyAndCurve.restoreCopyTitleLabel", { ns: "directorNext" })}
              </span>
              <input
                type="text"
                value={copyTitle}
                onChange={(event) => setCopyTitle(event.target.value)}
                placeholder={uiI18n.t("historyAndCurve.restoreCopyTitlePlaceholder", { ns: "directorNext" })}
                className="rounded-md border border-input bg-background px-3 py-2 text-xs text-foreground"
              />
            </label>
            {hasVolumePlan ? (
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={restoreVolumePlan}
                  onChange={(event) => setRestoreVolumePlan(event.target.checked)}
                />
                <span>{uiI18n.t("historyAndCurve.restoreCopyVolumeOption", { ns: "directorNext" })}</span>
              </label>
            ) : isLegacySnapshot ? (
              <p className="rounded-lg bg-warning/10 px-3 py-2 text-[11px] leading-5 text-warning">
                {uiI18n.t("historyAndCurve.legacySnapshotHonestNotice", { ns: "directorNext" })}
              </p>
            ) : null}
          </div>
        ) : previewQuery.isLoading ? (
          <p className="py-8 text-center text-muted-foreground">
            {uiI18n.t("historyAndCurve.loadingVersions", { ns: "directorNext" })}
          </p>
        ) : previewQuery.isError || !preview ? (
          <div role="alert" className="rounded-xl bg-destructive/10 p-3 text-destructive">
            {previewQuery.error instanceof Error
              ? previewQuery.error.message
              : uiI18n.t("historyAndCurve.restoreActionFailed", { ns: "directorNext" })}
          </div>
        ) : (
          <div className="space-y-3">
            {blockedByActiveExecution ? (
              <div role="alert" className="space-y-1.5 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-destructive">
                <div className="flex items-center gap-1.5 font-semibold">
                  <ShieldAlert className="size-4" aria-hidden="true" />
                  <span>{uiI18n.t("historyAndCurve.activeExecutionBlockedTitle", { ns: "directorNext" })}</span>
                </div>
                <p className="leading-5">{uiI18n.t("historyAndCurve.activeExecutionBlockedDetail", { ns: "directorNext" })}</p>
                <ul className="list-disc space-y-0.5 pl-4 text-[11px]">
                  {preview.activeExecutionCheck?.blockingTasks.map((task) => (
                    <li key={`${task.kind}:${task.id}`}>{task.label} ({task.status})</li>
                  ))}
                </ul>
              </div>
            ) : null}

            <section className="space-y-1.5 rounded-xl bg-muted/25 p-3">
              <div className="font-semibold text-foreground">
                {uiI18n.t("historyAndCurve.preservedItemsHeading", { ns: "directorNext" })}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(preview.preservedItems ?? []).map((key) => (
                  <Badge key={key} variant="outline" className="text-[11px]">
                    {uiI18n.t(PRESERVED_LABEL_KEYS[key], { ns: "directorNext" })}
                  </Badge>
                ))}
              </div>
              <p className="leading-5 text-muted-foreground">
                {uiI18n.t("historyAndCurve.restoreOriginalSafetyDetail", { ns: "directorNext" })}
              </p>
              {preview.willInvalidateFinalApproval ? (
                <p className="flex items-center gap-1.5 text-warning">
                  <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
                  <span>{uiI18n.t("historyAndCurve.willInvalidateApprovalWarning", { ns: "directorNext" })}</span>
                </p>
              ) : null}
            </section>

            <div className="space-y-2">
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={preserveManualLocked}
                  onChange={(event) => setPreserveManualLocked(event.target.checked)}
                />
                <span>{uiI18n.t("historyAndCurve.keepLockedChaptersOption", { ns: "directorNext" })}</span>
              </label>
              {preview.volumePlanImpact.hasSnapshotVolumePlan ? (
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={restoreVolumePlan}
                    onChange={(event) => setRestoreVolumePlan(event.target.checked)}
                  />
                  <span>{uiI18n.t("historyAndCurve.restoreVolumePlanOption", { ns: "directorNext" })}</span>
                </label>
              ) : null}
            </div>

            {preview.restoreChecklist ? (
              <SnapshotRestoreChecklistPanel
                items={preview.restoreChecklist}
                isLegacySnapshot={preview.isLegacySnapshot}
              />
            ) : null}

            <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-border/60 bg-background px-3 py-2.5">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={authorized}
                disabled={blockedByActiveExecution}
                onChange={(event) => setAuthorized(event.target.checked)}
              />
              <span className="leading-5 text-foreground">
                {uiI18n.t("historyAndCurve.explicitAuthorizeRestoreLabel", { ns: "directorNext" })}
              </span>
            </label>
          </div>
        )}
      </AppDialogContent>
    </Dialog>
  );
}
