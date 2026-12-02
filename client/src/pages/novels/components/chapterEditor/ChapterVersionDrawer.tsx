import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue, formatDateTime } from "@/i18n";
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { NovelChapterSnapshotListItem } from "@ai-novel/shared/types/novel";
import { getNovelChapterSnapshot, listNovelChapterSnapshots } from "@/api/novel";
import { queryKeys } from "@/api/queryKeys";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";

interface ChapterVersionDrawerProps {
  novelId: string;
  chapterId: string;
  chapterTitle: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currentContent: string;
  isDirty: boolean;
  onLoadContent: (content: string, snapshotId: string) => void;
}

function formatSnapshotDate(value: string): string {
  return formatDateTime(value, {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function getTriggerLabel(snapshot: NovelChapterSnapshotListItem): string {
  if (snapshot.triggerType === "before_pipeline") return uiI18n.t("presentation.savedBeforeAutomaticGeneration", {ns: "chapterEditor"});
  if (snapshot.triggerType === "auto_milestone") return uiI18n.t("presentation.savedAtAutomaticMilestone", {ns: "chapterEditor"});
  return snapshot.label || uiI18n.t("presentation.manuallySavedVersion", {ns: "chapterEditor"});
}

export default function ChapterVersionDrawer(props: ChapterVersionDrawerProps) {
  useUiTranslation("chapterEditor");
  const {
    novelId,
    chapterId,
    chapterTitle,
    open,
    onOpenChange,
    currentContent,
    isDirty,
    onLoadContent,
  } = props;
  const [selectedSnapshotId, setSelectedSnapshotId] = useState<string | null>(null);

  const snapshotsQuery = useQuery({
    queryKey: queryKeys.novels.chapterSnapshots(novelId, chapterId),
    queryFn: () => listNovelChapterSnapshots(novelId, chapterId),
    enabled: open,
  });
  const snapshots = snapshotsQuery.data?.data ?? [];

  useEffect(() => {
    if (!open) {
      setSelectedSnapshotId(null);
      return;
    }
    if (!selectedSnapshotId || !snapshots.some((snapshot) => snapshot.id === selectedSnapshotId)) {
      setSelectedSnapshotId(snapshots[0]?.id ?? null);
    }
  }, [open, selectedSnapshotId, snapshots]);

  const snapshotQuery = useQuery({
    queryKey: [...queryKeys.novels.chapterSnapshots(novelId, chapterId), selectedSnapshotId ?? "none"],
    queryFn: () => getNovelChapterSnapshot(novelId, chapterId, selectedSnapshotId as string),
    enabled: open && Boolean(selectedSnapshotId),
  });
  const selectedSnapshot = snapshotQuery.data?.data ?? null;
  const selectedListItem = useMemo(
    () => snapshots.find((snapshot) => snapshot.id === selectedSnapshotId) ?? null,
    [selectedSnapshotId, snapshots],
  );
  const currentLength = currentContent.length;

  const handleLoadContent = () => {
    if (!selectedSnapshot) return;
    if (isDirty && !window.confirm(uiI18n.t("presentation.theManuscriptHasUnsavedChangesLoadingAVersionWill", {ns: "chapterEditor"}))) {
      return;
    }
    onLoadContent(selectedSnapshot.content, selectedSnapshot.id);
    onOpenChange(false);
    toast.success(uiI18n.t("presentation.theVersionIsLoadedInTheEditorSaveIt", {ns: "chapterEditor"}));
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="left-auto right-0 top-0 flex h-dvh max-h-dvh w-full max-w-[620px] translate-x-0 translate-y-0 flex-col gap-0 rounded-none border-y-0 border-r-0 border-l bg-background p-0">
        <DialogHeader className="shrink-0 border-b px-6 py-5 pr-12 text-left">
          <DialogTitle>{uiI18n.t("chapterVersions", {ns: "chapterEditor"})}</DialogTitle>
          <DialogDescription><UiText namespace="chapterEditor" messageKey="reviewSavedVersionsOfLoadAVersionIntoThe" values={{chapterTitle: (chapterTitle)}} /></DialogDescription>
        </DialogHeader>

        <div className="grid min-h-0 flex-1 gap-0 md:grid-cols-[220px_minmax(0,1fr)]">
          <div className="min-h-0 overflow-y-auto border-b bg-muted/10 p-3 md:border-b-0 md:border-r">
            {snapshotsQuery.isLoading ? (
              <div className="p-3 text-sm leading-6 text-muted-foreground">{uiI18n.t("loadingChapterVersions", {ns: "chapterEditor"})}</div>
            ) : snapshotsQuery.isError ? (
              <div className="p-3 text-sm leading-6 text-muted-foreground">{uiI18n.t("unableToLoadVersionsTryAgainLater", {ns: "chapterEditor"})}</div>
            ) : snapshots.length === 0 ? (
              <div className="p-3 text-sm leading-6 text-muted-foreground">{uiI18n.t("noVersionsContainThisChapterYetAVersionIs", {ns: "chapterEditor"})}</div>
            ) : (
              <div className="space-y-1">
                {snapshots.map((snapshot) => {
                  const selected = snapshot.id === selectedSnapshotId;
                  return (
                    <button
                      key={snapshot.id}
                      type="button"
                      className={`w-full rounded-xl px-3 py-3 text-left transition ${selected ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:bg-background/70 hover:text-foreground"}`}
                      onClick={() => setSelectedSnapshotId(snapshot.id)}
                    >
                      <div className="truncate text-sm font-medium">{getTriggerLabel(snapshot)}</div>
                      <div className="mt-1 text-xs">{formatSnapshotDate(snapshot.createdAt)}</div>
                      <div className="mt-1 text-xs"><UiText namespace="chapterEditor" messageKey="characters3" values={{value1: (snapshot.contentLength.toLocaleString())}} /></div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="min-h-0 overflow-y-auto p-5">
            {snapshotQuery.isLoading ? (
              <div className="text-sm leading-6 text-muted-foreground">{uiI18n.t("loadingTheVersionManuscript", {ns: "chapterEditor"})}</div>
            ) : snapshotQuery.isError ? (
              <div className="text-sm leading-6 text-muted-foreground">{uiI18n.t("thisVersionIsUnavailableChooseAnotherVersion", {ns: "chapterEditor"})}</div>
            ) : selectedSnapshot ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="text-sm font-medium text-foreground">{selectedListItem ? getTriggerLabel(selectedListItem) : uiI18n.t("versionManuscript", {ns: "chapterEditor"})}</div>
                    <div className="mt-1 text-xs text-muted-foreground"><UiText namespace="chapterEditor" messageKey="characters4" values={{value1: (formatSnapshotDate(selectedSnapshot.createdAt)), value2: (selectedSnapshot.contentLength.toLocaleString())}} /></div>
                  </div>
                  <span className="rounded-full bg-muted px-2 py-1 text-xs text-muted-foreground"><UiText namespace="chapterEditor" messageKey="charactersInEditor" values={{value1: (currentLength.toLocaleString())}} /></span>
                </div>
                <div className="rounded-xl bg-muted/20 p-4">
                  <pre className="max-h-[calc(100dvh-260px)] overflow-y-auto whitespace-pre-wrap break-words text-sm leading-7 text-foreground">
                    {selectedSnapshot.content || uiI18n.t("presentation.thisVersionHasNoManuscriptText", {ns: "chapterEditor"})}
                  </pre>
                </div>
              </div>
            ) : (
              <div className="text-sm leading-6 text-muted-foreground">{uiI18n.t("selectAVersionOnTheLeftToReadIts", {ns: "chapterEditor"})}</div>
            )}
          </div>
        </div>

        <div className="flex shrink-0 flex-col-reverse gap-2 border-t px-6 py-4 sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{uiI18n.t("closeDialog", {ns: "chapterEditor"})}</Button>
          <Button type="button" disabled={!selectedSnapshot || snapshotQuery.isLoading} onClick={handleLoadContent}>{uiI18n.t("loadIntoEditor", {ns: "chapterEditor"})}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
