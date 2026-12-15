import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { NovelSnapshotPostRestoreFollowUpItem } from "@ai-novel/shared/types/novel";
import type { WriteGuardSummary } from "@ai-novel/shared/types/writeGuard";
import {
  createNovelSnapshot,
  listNovelSnapshots,
  previewNovelSnapshotRestore,
  restoreNovelSnapshot,
  retryNovelSnapshotRestoreFollowUps,
} from "@/api/novel";
import { queryKeys } from "@/api/queryKeys";
import { WriteGuardSummaryNotice } from "@/components/common/WriteGuardSummaryNotice";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AppDialogContent, Dialog } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { getLocale, i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";

interface VersionHistoryTabProps {
  novelId: string;
}

function formatSnapshotTrigger(triggerType: string): string {
  if (triggerType === "manual") {
    return uiI18n.t("presentation.manualSave", { ns: "novelVersionHistoryTab" });
  }
  if (triggerType === "auto_milestone") {
    return uiI18n.t("presentation.automaticMilestone", { ns: "novelVersionHistoryTab" });
  }
  if (triggerType === "before_pipeline") {
    return uiI18n.t("presentation.beforeBatchProcessing", { ns: "novelVersionHistoryTab" });
  }
  return uiI18n.t("presentation.versionSnapshot", { ns: "novelVersionHistoryTab" });
}

export default function VersionHistoryTab({ novelId }: VersionHistoryTabProps) {
  useUiTranslation("novelVersionHistoryTab");
  const queryClient = useQueryClient();
  const [previewSnapshotId, setPreviewSnapshotId] = useState<string | null>(null);
  const [preserveManualLocked, setPreserveManualLocked] = useState(true);
  const [restoreVolumePlan, setRestoreVolumePlan] = useState(true);
  const [lastRestoreSummary, setLastRestoreSummary] = useState<WriteGuardSummary | null>(null);
  const [failedFollowUps, setFailedFollowUps] = useState<NovelSnapshotPostRestoreFollowUpItem[]>([]);

  const snapshotsQuery = useQuery({
    queryKey: queryKeys.novels.snapshots(novelId),
    queryFn: () => listNovelSnapshots(novelId),
    enabled: Boolean(novelId),
  });

  const previewQuery = useQuery({
    queryKey: ["novel-snapshot-restore-preview", novelId, previewSnapshotId, preserveManualLocked, restoreVolumePlan],
    queryFn: () =>
      previewNovelSnapshotRestore(novelId, previewSnapshotId!, {
        preserveManualLocked,
        restoreVolumePlan,
      }),
    enabled: Boolean(novelId && previewSnapshotId),
    retry: false,
  });

  const createMutation = useMutation({
    mutationFn: () =>
      createNovelSnapshot(novelId, {
        triggerType: "manual",
        label: `manual-${new Date().toLocaleString()}`,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.novels.snapshots(novelId) });
    },
  });

  const restoreMutation = useMutation({
    mutationFn: (snapshotId: string) =>
      restoreNovelSnapshot(novelId, snapshotId, {
        preserveManualLocked,
        restoreVolumePlan,
        skipUnchanged: true,
        confirmationManifest: preview?.confirmationManifest,
      }),
    onSuccess: async (response) => {
      setPreviewSnapshotId(null);
      if (response.data?.writeGuardSummary) {
        setLastRestoreSummary(response.data.writeGuardSummary);
      }
      const nextFailed = (response.data?.postRestoreFollowUps ?? []).filter((item) => item.status === "failed");
      setFailedFollowUps(nextFailed);
      if (nextFailed.length > 0) {
        toast.warning(
          uiI18n.t("restoreCompletedWithFollowUpWarning", {
            ns: "novelVersionHistoryTab",
            count: nextFailed.length,
          }),
        );
      } else {
        toast.success(uiI18n.t("restoreCompletedNotice", { ns: "novelVersionHistoryTab" }));
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.novels.detail(novelId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.novels.snapshots(novelId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.novels.chapters(novelId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.novels.volumeWorkspace(novelId) }),
      ]);
    },
    onError: (error) => {
      const responseData = (error as {
        response?: { status?: number; data?: { code?: string; details?: { code?: string }; error?: string } };
      })?.response;
      const errorCode = responseData?.data?.details?.code ?? responseData?.data?.code;
      if (
        responseData?.status === 409
        && (errorCode === "SNAPSHOT_RESTORE_PREVIEW_STALE"
          || errorCode === "SNAPSHOT_RESTORE_MANIFEST_REPLAYED"
          || errorCode === "SNAPSHOT_RESTORE_MANIFEST_OPTIONS_CHANGED"
          || errorCode === "SNAPSHOT_RESTORE_MANIFEST_UNKNOWN")
      ) {
        toast.warning(uiI18n.t("previewStaleRefreshed", { ns: "novelVersionHistoryTab" }));
        void previewQuery.refetch();
        return;
      }
      toast.error(error instanceof Error ? error.message : uiI18n.t("previewLoadFailed", { ns: "novelVersionHistoryTab" }));
    },
  });

  const retryFollowUpsMutation = useMutation({
    mutationFn: () => {
      const chapterIds = Array.from(new Set(failedFollowUps.map((item) => item.chapterId)));
      return retryNovelSnapshotRestoreFollowUps(novelId, chapterIds.length > 0 ? chapterIds : undefined);
    },
    onSuccess: (response) => {
      const stillFailed = (response.data?.results ?? []).filter((item) => item.status === "failed");
      setFailedFollowUps(stillFailed);
      if (stillFailed.length === 0) {
        toast.success(uiI18n.t("followUpRetrySucceeded", { ns: "novelVersionHistoryTab" }));
      } else {
        toast.warning(
          uiI18n.t("followUpRetryStillFailed", {
            ns: "novelVersionHistoryTab",
            count: stillFailed.length,
          }),
        );
      }
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : uiI18n.t("previewLoadFailed", { ns: "novelVersionHistoryTab" }));
    },
  });

  const snapshots = snapshotsQuery.data?.data ?? [];
  const preview = previewQuery.data?.data ?? null;
  const changedChapterCount = preview?.chapterImpacts.filter((item) => item.changed && item.defaultAction === "restore").length ?? 0;
  const unchangedChapterCount = preview?.chapterImpacts.filter((item) => !item.changed).length ?? 0;
  const lockedChapterCount = preview?.chapterImpacts.filter((item) => item.manualLocked).length ?? 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 rounded-2xl bg-muted/25 p-4 md:flex-row md:items-center md:justify-between">
        <div>
          <div className="font-medium">{uiI18n.t("versionHistory", { ns: "novelVersionHistoryTab" })}</div>
          <div className="text-sm text-muted-foreground">
            {uiI18n.t("findARecentStableVersionTheCurrentStateIs", { ns: "novelVersionHistoryTab" })}
          </div>
        </div>
        <Button onClick={() => createMutation.mutate()} disabled={createMutation.isPending}>
          {createMutation.isPending
            ? uiI18n.t("savingEllipsis", { ns: "novelVersionHistoryTab" })
            : uiI18n.t("saveCurrentVersion", { ns: "novelVersionHistoryTab" })}
        </Button>
      </div>

      {lastRestoreSummary ? (
        <WriteGuardSummaryNotice
          summary={lastRestoreSummary}
          onDismiss={() => setLastRestoreSummary(null)}
        />
      ) : null}

      {failedFollowUps.length > 0 ? (
        <div
          role="alert"
          className="space-y-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-medium text-amber-900 dark:text-amber-200">
              {uiI18n.t("followUpFailureTitle", { ns: "novelVersionHistoryTab" })}
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={retryFollowUpsMutation.isPending}
              onClick={() => retryFollowUpsMutation.mutate()}
            >
              {retryFollowUpsMutation.isPending
                ? uiI18n.t("followUpRetrying", { ns: "novelVersionHistoryTab" })
                : uiI18n.t("followUpRetryButton", { ns: "novelVersionHistoryTab" })}
            </Button>
          </div>
          <ul className="space-y-1 text-xs text-amber-900/90 dark:text-amber-200/90">
            {failedFollowUps.map((item) => (
              <li key={`${item.chapterId}:${item.task}`}>
                第 {item.chapterOrder} 章《{item.chapterTitle}》 ·{" "}
                {item.task === "chapter_artifact_sync"
                  ? uiI18n.t("followUpTaskSync", { ns: "novelVersionHistoryTab" })
                  : uiI18n.t("followUpTaskVoice", { ns: "novelVersionHistoryTab" })}
                {item.error ? `：${item.error}` : ""}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="divide-y divide-border/60 rounded-2xl border border-border/60 bg-background">
        {snapshots.map((snapshot) => {
          const isRestoringCurrent = restoreMutation.isPending && restoreMutation.variables === snapshot.id;

          return (
            <div key={snapshot.id} className="p-4">
              <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                <div className="space-y-2">
                  <div className="space-y-1">
                    <div className="font-medium">
                      {snapshot.label || uiI18n.t("untitledVersion", { ns: "novelVersionHistoryTab" })}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {formatSnapshotTrigger(snapshot.triggerType)} · {new Date(snapshot.createdAt).toLocaleString(getLocale())}
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <Badge variant={snapshot.triggerType === "manual" ? "secondary" : "outline"}>
                      {formatSnapshotTrigger(snapshot.triggerType)}
                    </Badge>
                    {snapshot.meta?.scopeSummary ? (
                      <Badge variant="outline">{snapshot.meta.scopeSummary}</Badge>
                    ) : (
                      <Badge variant="outline">{new Date(snapshot.createdAt).toLocaleDateString(getLocale())}</Badge>
                    )}
                  </div>

                  <div className="text-sm leading-6 text-muted-foreground">
                    {snapshot.meta?.changesSummary
                      || uiI18n.t("restoreThisVersionToReturnToAnEarlierMore", { ns: "novelVersionHistoryTab" })}
                  </div>
                </div>

                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setPreserveManualLocked(true);
                    setRestoreVolumePlan(true);
                    setPreviewSnapshotId(snapshot.id);
                  }}
                  disabled={restoreMutation.isPending}
                >
                  {isRestoringCurrent
                    ? uiI18n.t("restoringEllipsis", { ns: "novelVersionHistoryTab" })
                    : uiI18n.t("previewRestoreButton", { ns: "novelVersionHistoryTab" })}
                </Button>
              </div>
            </div>
          );
        })}
        {snapshots.length === 0 ? (
          <div className="p-6 text-sm text-muted-foreground">
            {uiI18n.t("noVersionsSavedYetSaveAVersionBeforeMajor", { ns: "novelVersionHistoryTab" })}
          </div>
        ) : null}
      </div>

      <Dialog
        open={Boolean(previewSnapshotId)}
        onOpenChange={(open) => {
          if (!open && !restoreMutation.isPending) {
            setPreviewSnapshotId(null);
          }
        }}
      >
        <AppDialogContent
          title={uiI18n.t("previewDialogTitle", { ns: "novelVersionHistoryTab" })}
          description={uiI18n.t("previewDialogDescription", { ns: "novelVersionHistoryTab" })}
          className="lg:max-w-2xl"
          bodyClassName="space-y-4 overflow-y-auto max-h-[70dvh]"
          footer={
            <>
              <Button
                variant="outline"
                size="sm"
                disabled={restoreMutation.isPending}
                onClick={() => setPreviewSnapshotId(null)}
              >
                {uiI18n.t("previewCancel", { ns: "novelVersionHistoryTab" })}
              </Button>
              <Button
                size="sm"
                disabled={!preview || previewQuery.isLoading || restoreMutation.isPending}
                onClick={() => {
                  if (previewSnapshotId) {
                    restoreMutation.mutate(previewSnapshotId);
                  }
                }}
              >
                {restoreMutation.isPending
                  ? uiI18n.t("restoringEllipsis", { ns: "novelVersionHistoryTab" })
                  : uiI18n.t("previewConfirmRestore", { ns: "novelVersionHistoryTab" })}
              </Button>
            </>
          }
        >
          {previewQuery.isLoading ? (
            <div className="py-8 text-center text-sm text-muted-foreground">
              {uiI18n.t("previewLoading", { ns: "novelVersionHistoryTab" })}
            </div>
          ) : previewQuery.isError || !preview ? (
            <div role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
              {previewQuery.error instanceof Error
                ? previewQuery.error.message
                : uiI18n.t("previewLoadFailed", { ns: "novelVersionHistoryTab" })}
            </div>
          ) : (
            <div className="space-y-4 text-sm">
              <div className="rounded-xl bg-muted/35 p-3.5 space-y-1.5">
                <div className="font-medium">
                  {preview.snapshot.label || uiI18n.t("untitledVersion", { ns: "novelVersionHistoryTab" })}
                </div>
                {preview.snapshot.meta.scopeSummary ? (
                  <div className="text-xs text-muted-foreground">
                    {uiI18n.t("previewScopeSummary", { ns: "novelVersionHistoryTab" })}：{preview.snapshot.meta.scopeSummary}
                  </div>
                ) : null}
                {preview.coverage?.scopeNote ? (
                  <div className="text-xs leading-5 text-muted-foreground">
                    {preview.coverage.scopeNote}
                  </div>
                ) : null}
                <div className="flex flex-wrap gap-2 pt-1 text-xs">
                  <Badge variant="secondary">
                    {uiI18n.t("previewChangedChapters", { ns: "novelVersionHistoryTab", count: changedChapterCount })}
                  </Badge>
                  {unchangedChapterCount > 0 ? (
                    <Badge variant="outline">
                      {uiI18n.t("previewUnchangedChapters", { ns: "novelVersionHistoryTab", count: unchangedChapterCount })}
                    </Badge>
                  ) : null}
                  {lockedChapterCount > 0 ? (
                    <Badge variant="outline">
                      {uiI18n.t("previewLockedChapters", { ns: "novelVersionHistoryTab", count: lockedChapterCount })}
                    </Badge>
                  ) : null}
                </div>
              </div>

              {preview.chapterImpacts.some((item) => item.changed) ? (
                <div className="space-y-1.5 border-t border-border/50 pt-3">
                  <div className="text-xs font-medium text-muted-foreground">
                    {uiI18n.t("previewChapterDetailsHeading", { ns: "novelVersionHistoryTab" })}
                  </div>
                  <ul className="max-h-44 space-y-1.5 overflow-y-auto pr-1 text-xs">
                    {preview.chapterImpacts
                      .filter((item) => item.changed)
                      .slice(0, 20)
                      .map((item) => {
                        const lengthDelta = item.snapshotLength - item.currentLength;
                        const deltaText = lengthDelta === 0
                          ? uiI18n.t("previewLengthUnchanged", { ns: "novelVersionHistoryTab" })
                          : lengthDelta > 0
                            ? uiI18n.t("previewLengthDeltaPositive", { ns: "novelVersionHistoryTab", count: lengthDelta })
                            : uiI18n.t("previewLengthDeltaNegative", { ns: "novelVersionHistoryTab", count: lengthDelta });
                        return (
                          <li
                            key={item.chapterId}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/35 px-2.5 py-1.5"
                          >
                            <div className="min-w-0">
                              <span className="font-medium">
                                {uiI18n.t("previewChapterTitleLabel", {
                                  ns: "novelVersionHistoryTab",
                                  order: item.chapterOrder,
                                  title: item.title,
                                })}
                              </span>
                              {item.titleChanged && item.snapshotTitle !== item.title ? (
                                <span className="ml-1.5 text-muted-foreground">
                                  → {item.snapshotTitle}
                                </span>
                              ) : null}
                              <span className="ml-2 text-muted-foreground">
                                {item.contentChanged
                                  ? uiI18n.t("previewLengthComparison", {
                                    ns: "novelVersionHistoryTab",
                                    current: item.currentLength,
                                    snapshot: item.snapshotLength,
                                    delta: deltaText,
                                  })
                                  : uiI18n.t("previewTitleOrOrderOnly", { ns: "novelVersionHistoryTab" })}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5">
                              {item.manualLocked ? (
                                <Badge variant="outline" className="text-[11px]">
                                  {uiI18n.t("previewBadgeManualLocked", { ns: "novelVersionHistoryTab" })}
                                </Badge>
                              ) : item.humanEdited ? (
                                <Badge variant="outline" className="text-[11px]">
                                  {uiI18n.t("previewBadgeHumanEdited", { ns: "novelVersionHistoryTab" })}
                                </Badge>
                              ) : null}
                              <Badge
                                variant={item.defaultAction === "restore" ? "secondary" : "outline"}
                                className="text-[11px]"
                              >
                                {item.defaultAction === "restore"
                                  ? uiI18n.t("previewBadgeWillRestore", { ns: "novelVersionHistoryTab" })
                                  : uiI18n.t("previewBadgeWillKeep", { ns: "novelVersionHistoryTab" })}
                              </Badge>
                            </div>
                          </li>
                        );
                      })}
                  </ul>
                </div>
              ) : null}

              <div className="space-y-2">
                <label className="flex items-center gap-2 text-sm cursor-pointer">
                  <input
                    type="checkbox"
                    checked={preserveManualLocked}
                    onChange={(event) => setPreserveManualLocked(event.target.checked)}
                    className="rounded border-border"
                  />
                  <span>{uiI18n.t("previewKeepLockedOption", { ns: "novelVersionHistoryTab" })}</span>
                </label>
                {preview.volumePlanImpact.hasSnapshotVolumePlan ? (
                  <label className="flex items-center gap-2 text-sm cursor-pointer">
                    <input
                      type="checkbox"
                      checked={restoreVolumePlan}
                      onChange={(event) => setRestoreVolumePlan(event.target.checked)}
                      className="rounded border-border"
                    />
                    <span>{uiI18n.t("previewRestoreVolumeOption", { ns: "novelVersionHistoryTab" })}</span>
                  </label>
                ) : null}
              </div>

              {preview.volumePlanImpact.warning ? (
                <div className="space-y-1 border-t border-border/50 pt-3">
                  <div className="text-xs font-medium text-muted-foreground">
                    {uiI18n.t("previewVolumePlanHeading", { ns: "novelVersionHistoryTab" })}
                  </div>
                  <p className="text-xs text-amber-700 dark:text-amber-300">{preview.volumePlanImpact.warning}</p>
                </div>
              ) : null}

              {preview.outlineBindingImpact.warning ? (
                <div className="space-y-1 border-t border-border/50 pt-3">
                  <div className="text-xs font-medium text-muted-foreground">
                    {uiI18n.t("previewOutlineBindingHeading", { ns: "novelVersionHistoryTab" })}
                  </div>
                  <p className="text-xs text-amber-700 dark:text-amber-300">{preview.outlineBindingImpact.warning}</p>
                </div>
              ) : null}

              {preview.worldSliceImpacts.length > 0 ? (
                <div className="space-y-1 border-t border-border/50 pt-3">
                  <div className="text-xs font-medium text-muted-foreground">
                    {uiI18n.t("previewWorldSliceHeading", { ns: "novelVersionHistoryTab" })}
                  </div>
                  {preview.worldSliceImpacts.map((slice) => (
                    <p key={slice.sliceId} className="text-xs text-muted-foreground">
                      {slice.title}：{slice.reason}
                    </p>
                  ))}
                </div>
              ) : null}

              {preview.characterVoiceSampleImpacts.length > 0 ? (
                <div className="space-y-1 border-t border-border/50 pt-3">
                  <div className="text-xs font-medium text-muted-foreground">
                    {uiI18n.t("previewVoiceSampleHeading", { ns: "novelVersionHistoryTab" })}
                  </div>
                  <ul className="space-y-1 text-xs text-muted-foreground">
                    {preview.characterVoiceSampleImpacts.map((impact) => (
                      <li key={impact.characterId}>
                        <span className="font-medium text-foreground">{impact.characterName}</span>：{impact.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {preview.manualLockedItems.length > 0 ? (
                <div className="space-y-1 border-t border-border/50 pt-3">
                  <div className="text-xs font-medium text-muted-foreground">
                    {uiI18n.t("previewManualLocksHeading", { ns: "novelVersionHistoryTab" })}
                  </div>
                  <ul className="space-y-1 text-xs text-muted-foreground">
                    {preview.manualLockedItems.slice(0, 8).map((item) => (
                      <li key={`${item.targetType}:${item.targetId}`}>
                        <span className="font-medium text-foreground">{item.label}</span>：{item.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              <WriteGuardSummaryNotice summary={preview.writeGuardSummary} mode="preview" />
            </div>
          )}
        </AppDialogContent>
      </Dialog>
    </div>
  );
}
