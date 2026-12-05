import { getLocale } from "@/i18n";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createNovelSnapshot, listNovelSnapshots, restoreNovelSnapshot } from "@/api/novel";
import { queryKeys } from "@/api/queryKeys";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

interface VersionHistoryTabProps {
  novelId: string;
}

function formatSnapshotTrigger(triggerType: string): string {
  if (triggerType === "manual") {
    return uiI18n.t("presentation.manualSave", {ns: "novelVersionHistoryTab"});
  }
  if (triggerType === "auto_milestone") {
    return uiI18n.t("presentation.automaticMilestone", {ns: "novelVersionHistoryTab"});
  }
  if (triggerType === "before_pipeline") {
    return uiI18n.t("presentation.beforeBatchProcessing", {ns: "novelVersionHistoryTab"});
  }
  return uiI18n.t("presentation.versionSnapshot", {ns: "novelVersionHistoryTab"});
}

export default function VersionHistoryTab({ novelId }: VersionHistoryTabProps) {
  useUiTranslation("novelVersionHistoryTab");
  const queryClient = useQueryClient();
  const snapshotsQuery = useQuery({
    queryKey: queryKeys.novels.snapshots(novelId),
    queryFn: () => listNovelSnapshots(novelId),
    enabled: Boolean(novelId),
  });

  const createMutation = useMutation({
    mutationFn: () => createNovelSnapshot(novelId, {
      triggerType: "manual",
      label: `manual-${new Date().toLocaleString()}`,
    }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.novels.snapshots(novelId) });
    },
  });

  const restoreMutation = useMutation({
    mutationFn: (snapshotId: string) => restoreNovelSnapshot(novelId, snapshotId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.novels.detail(novelId) });
      await queryClient.invalidateQueries({ queryKey: queryKeys.novels.snapshots(novelId) });
    },
  });

  const snapshots = snapshotsQuery.data?.data ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 rounded-2xl border border-border/70 bg-muted/15 p-4 md:flex-row md:items-center md:justify-between">
        <div>
          <div className="font-medium">{uiI18n.t("versionHistory", {ns: "novelVersionHistoryTab"})}</div>
          <div className="text-sm text-muted-foreground">{uiI18n.t("findARecentStableVersionTheCurrentStateIs", {ns: "novelVersionHistoryTab"})}</div>
        </div>
        <Button onClick={() => createMutation.mutate()} disabled={createMutation.isPending}>
          {createMutation.isPending ? uiI18n.t("savingEllipsis", {ns: "novelVersionHistoryTab"}) : uiI18n.t("saveCurrentVersion", {ns: "novelVersionHistoryTab"})}
        </Button>
      </div>

      <div className="space-y-3">
        {snapshots.map((snapshot) => {
          const isRestoringCurrent = restoreMutation.isPending && restoreMutation.variables === snapshot.id;

          return (
            <div key={snapshot.id} className="rounded-2xl border border-border/70 bg-background p-4 shadow-sm">
              <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                <div className="space-y-3">
                  <div className="space-y-1">
                    <div className="font-medium">{snapshot.label || uiI18n.t("untitledVersion", {ns: "novelVersionHistoryTab"})}</div>
                    <div className="text-xs text-muted-foreground">
                      {formatSnapshotTrigger(snapshot.triggerType)} · {new Date(snapshot.createdAt).toLocaleString(getLocale())}
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <Badge variant={snapshot.triggerType === "manual" ? "secondary" : "outline"}>
                      {formatSnapshotTrigger(snapshot.triggerType)}
                    </Badge>
                    <Badge variant="outline">{new Date(snapshot.createdAt).toLocaleDateString(getLocale())}</Badge>
                  </div>

                  <div className="text-sm leading-6 text-muted-foreground">{uiI18n.t("restoreThisVersionToReturnToAnEarlierMore", {ns: "novelVersionHistoryTab"})}</div>
                </div>

                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    const confirmed = window.confirm(uiI18n.t("presentation.theCurrentStateWillBeBackedUpAutomaticallyBefore", {ns: "novelVersionHistoryTab"}));
                    if (confirmed) {
                      restoreMutation.mutate(snapshot.id);
                    }
                  }}
                  disabled={restoreMutation.isPending}
                >
                  {isRestoringCurrent ? uiI18n.t("restoringEllipsis", {ns: "novelVersionHistoryTab"}) : uiI18n.t("restoreThisVersion", {ns: "novelVersionHistoryTab"})}
                </Button>
              </div>
            </div>
          );
        })}
        {snapshots.length === 0 ? (
          <div className="rounded-2xl border border-dashed p-6 text-sm text-muted-foreground">{uiI18n.t("noVersionsSavedYetSaveAVersionBeforeMajor", {ns: "novelVersionHistoryTab"})}</div>
        ) : null}
      </div>
    </div>
  );
}
