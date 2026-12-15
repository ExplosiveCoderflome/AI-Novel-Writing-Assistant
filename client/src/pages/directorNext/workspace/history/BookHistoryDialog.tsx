import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, History, Save } from "lucide-react";
import type { DirectorBookHistorySnapshot } from "@ai-novel/shared/types/director/bookHistory";
import { isChapterContentUnloaded, type ChapterContentAvailability } from "@ai-novel/shared/types/director/workspaceStatus";
import { getDirectorBookHistory, getDirectorWorkspaceChapter } from "@/api/directorNext";
import { createNovelSnapshot, getNovelChapterSnapshot } from "@/api/novel/production";
import { Button } from "@/components/ui/button";
import { AppDialogContent, Dialog } from "@/components/ui/dialog";
import { formatNumber, i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";

function triggerLabel(triggerType: DirectorBookHistorySnapshot["triggerType"]): string {
  if (triggerType === "auto_milestone") return uiI18n.t("historyAndCurve.triggerAutoMilestone", { ns: "directorNext" });
  if (triggerType === "before_pipeline") return uiI18n.t("historyAndCurve.triggerBeforePipeline", { ns: "directorNext" });
  return uiI18n.t("historyAndCurve.triggerManual", { ns: "directorNext" });
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString();
}

function formatHistoryScopeSummary(snapshot: DirectorBookHistorySnapshot): string | null {
  if (typeof snapshot.chapterEntryCount !== "number") {
    return null;
  }
  const writtenCount = snapshot.writtenChapterCount ?? snapshot.coveredChapterCount;
  const chapterPart = snapshot.chapterEntryCount === 0
    ? uiI18n.t("historyAndCurve.snapshotCoverageChaptersEmpty", { ns: "directorNext" })
    : uiI18n.t("historyAndCurve.snapshotCoverageChapters", {
      ns: "directorNext",
      entries: snapshot.chapterEntryCount,
      written: writtenCount,
    });
  const parts = [
    chapterPart,
    snapshot.hasOutlineData ? uiI18n.t("historyAndCurve.snapshotCoverageOutline", { ns: "directorNext" }) : null,
    snapshot.hasVolumePlan ? uiI18n.t("historyAndCurve.snapshotCoverageVolumePlan", { ns: "directorNext" }) : null,
    snapshot.hasOutlineBinding ? uiI18n.t("historyAndCurve.snapshotCoverageOutlineBinding", { ns: "directorNext" }) : null,
    snapshot.hasWorldSliceChecksum ? uiI18n.t("historyAndCurve.snapshotCoverageWorldSliceChecksum", { ns: "directorNext" }) : null,
  ].filter(Boolean);
  return parts.join(" · ");
}

function formatHistoryScopeNote(snapshot: DirectorBookHistorySnapshot): string {
  if (typeof snapshot.chapterEntryCount !== "number") {
    return snapshot.scopeNote;
  }
  const writtenCount = snapshot.writtenChapterCount ?? snapshot.coveredChapterCount;
  const emptyCount = snapshot.emptyChapterCount ?? Math.max(0, snapshot.chapterEntryCount - writtenCount);
  const parts = [
    uiI18n.t("historyAndCurve.snapshotCoverageNoteBase", {
      ns: "directorNext",
      entries: snapshot.chapterEntryCount,
      written: writtenCount,
      empty: emptyCount,
    }),
    snapshot.hasVolumePlan ? uiI18n.t("historyAndCurve.snapshotCoverageNoteVolumeIncluded", { ns: "directorNext" }) : null,
    snapshot.hasOutlineBinding ? uiI18n.t("historyAndCurve.snapshotCoverageNoteOutlineBinding", { ns: "directorNext" }) : null,
    snapshot.hasWorldSliceChecksum ? uiI18n.t("historyAndCurve.snapshotCoverageNoteWorldChecksum", { ns: "directorNext" }) : null,
  ].filter(Boolean);
  return parts.join(" ");
}

export function BookHistoryDialog({
  novelId,
  currentChapters,
  onOpenChapter,
  onClose,
}: {
  novelId: string;
  currentChapters: Array<{
    id: string;
    order: number;
    title: string;
    content: string | null;
    hasContent?: boolean;
    contentAvailability?: ChapterContentAvailability;
  }>;
  onOpenChapter?: (chapterId: string) => void;
  onClose: () => void;
}) {
  useUiTranslation("directorNext");
  const queryClient = useQueryClient();
  const [selectedSnapshotId, setSelectedSnapshotId] = useState<string | null>(null);
  const [comparingChapterId, setComparingChapterId] = useState<string | null>(null);

  const historyQuery = useQuery({
    queryKey: ["director-book-history", novelId],
    queryFn: async () => {
      const response = await getDirectorBookHistory(novelId);
      if (!response.data) {
        throw new Error(response.error || uiI18n.t("historyAndCurve.loadBookHistoryFailed", { ns: "directorNext" }));
      }
      return response.data;
    },
    retry: false,
  });

  const snapshots = historyQuery.data?.snapshots ?? [];

  useEffect(() => {
    if (!snapshots.length) {
      setSelectedSnapshotId(null);
      return;
    }
    if (!selectedSnapshotId || !snapshots.some((item) => item.id === selectedSnapshotId)) {
      setSelectedSnapshotId(snapshots[0].id);
      setComparingChapterId(null);
    }
  }, [snapshots, selectedSnapshotId]);

  const selectedSnapshot = snapshots.find((item) => item.id === selectedSnapshotId) ?? null;

  const currentChapterForCompare = comparingChapterId
    ? currentChapters.find((item) => item.id === comparingChapterId) ?? null
    : null;
  const currentChapterNeedsLoad = Boolean(
    comparingChapterId && currentChapterForCompare && isChapterContentUnloaded(currentChapterForCompare),
  );
  const currentChapterProseQuery = useQuery({
    queryKey: ["director-workspace-chapter-prose", novelId, comparingChapterId ?? ""],
    queryFn: ({ signal }) => getDirectorWorkspaceChapter(novelId, comparingChapterId!, signal),
    enabled: currentChapterNeedsLoad,
    retry: false,
  });

  const chapterDetailQuery = useQuery({
    queryKey: ["director-chapter-snapshot-detail", novelId, comparingChapterId ?? "", selectedSnapshotId ?? ""],
    queryFn: () => getNovelChapterSnapshot(novelId, comparingChapterId!, selectedSnapshotId!),
    enabled: Boolean(selectedSnapshotId && comparingChapterId),
    retry: false,
  });

  const createSnapshotMutation = useMutation({
    mutationFn: () =>
      createNovelSnapshot(novelId, {
        triggerType: "manual",
        label: "导演台手动存档",
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["director-book-history", novelId] });
    },
  });

  const currentChapter = comparingChapterId
    ? currentChapters.find((item) => item.id === comparingChapterId) ?? null
    : null;

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <AppDialogContent
        title={uiI18n.t("historyAndCurve.bookHistoryTitle", { ns: "directorNext" })}
        description={uiI18n.t("historyAndCurve.bookHistoryDescription", { ns: "directorNext" })}
        className="lg:h-[min(50rem,88dvh)] lg:max-w-5xl"
        bodyClassName="flex min-h-0 flex-col gap-4 overflow-hidden"
        footer={
          <Button
            size="sm"
            variant="outline"
            className="mr-auto"
            disabled={createSnapshotMutation.isPending}
            onClick={() => createSnapshotMutation.mutate()}
          >
            <Save className="mr-1.5 size-3.5" aria-hidden="true" />
            {createSnapshotMutation.isPending
              ? uiI18n.t("historyAndCurve.creatingManualSnapshot", { ns: "directorNext" })
              : uiI18n.t("historyAndCurve.createManualSnapshotButton", { ns: "directorNext" })}
          </Button>
        }
      >
        {historyQuery.isLoading ? (
          <p className="py-12 text-center text-sm text-muted-foreground">
            {uiI18n.t("historyAndCurve.loadingVersions", { ns: "directorNext" })}
          </p>
        ) : historyQuery.isError ? (
          <div role="alert" className="space-y-2 py-8 text-center text-sm text-destructive">
            <p>
              {historyQuery.error instanceof Error
                ? historyQuery.error.message
                : uiI18n.t("historyAndCurve.loadBookHistoryFailed", { ns: "directorNext" })}
            </p>
            <Button size="sm" variant="outline" onClick={() => void historyQuery.refetch()}>
              {uiI18n.t("historyAndCurve.reloadVersions", { ns: "directorNext" })}
            </Button>
          </div>
        ) : snapshots.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center py-12 text-center">
            <History className="size-8 text-muted-foreground/60" aria-hidden="true" />
            <p className="mt-3 text-sm text-muted-foreground">
              {uiI18n.t("historyAndCurve.noBookHistory", { ns: "directorNext" })}
            </p>
          </div>
        ) : (
          <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[17rem_1fr]">
            <aside className="min-h-0 overflow-y-auto overscroll-contain border-b border-border/50 pb-3 lg:border-b-0 lg:border-r lg:pb-0 lg:pr-3">
              <ul className="space-y-1.5">
                {snapshots.map((snapshot) => {
                  const active = snapshot.id === selectedSnapshotId;
                  return (
                    <li key={snapshot.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedSnapshotId(snapshot.id);
                          setComparingChapterId(null);
                        }}
                        className={`w-full rounded-lg px-3 py-2.5 text-left transition-colors ${
                          active ? "bg-primary/10 text-foreground" : "hover:bg-muted/40 text-muted-foreground"
                        }`}
                      >
                        <div className="truncate text-xs font-medium text-foreground">
                          {snapshot.label || triggerLabel(snapshot.triggerType)}
                        </div>
                        <div className="mt-1 text-[11px] text-muted-foreground">{formatTime(snapshot.createdAt)}</div>
                        <div className="mt-1 text-[11px] tabular-nums text-muted-foreground">
                          {(() => {
                            const localizedSummary = formatHistoryScopeSummary(snapshot);
                            return localizedSummary
                              ? uiI18n.t("historyAndCurve.snapshotCoverageWithChanged", {
                                ns: "directorNext",
                                summary: localizedSummary,
                                changed: snapshot.changedChapterCount,
                              })
                              : uiI18n.t("historyAndCurve.snapshotCoverageSummary", {
                                ns: "directorNext",
                                count: snapshot.coveredChapterCount,
                                changed: snapshot.changedChapterCount,
                              });
                          })()}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </aside>

            {selectedSnapshot ? (
              <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain">
                <section className="space-y-1.5 rounded-xl bg-muted/25 p-4 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-foreground">
                      {selectedSnapshot.label || triggerLabel(selectedSnapshot.triggerType)}
                    </span>
                    {selectedSnapshot.coveredChapterRange ? (
                      <span className="tabular-nums text-muted-foreground">
                        {uiI18n.t("historyAndCurve.snapshotRangeSummary", {
                          ns: "directorNext",
                          from: selectedSnapshot.coveredChapterRange.from,
                          to: selectedSnapshot.coveredChapterRange.to,
                        })}
                      </span>
                    ) : null}
                  </div>
                  {(() => {
                    const localizedSummary = formatHistoryScopeSummary(selectedSnapshot) ?? selectedSnapshot.scopeSummary;
                    return localizedSummary ? (
                      <p className="font-medium text-foreground/85">{localizedSummary}</p>
                    ) : null;
                  })()}
                  <p className="leading-5 text-muted-foreground">{formatHistoryScopeNote(selectedSnapshot)}</p>
                  {selectedSnapshot.missingCurrentChapterCount > 0 ? (
                    <p className="text-warning">
                      {uiI18n.t("historyAndCurve.snapshotMissingNotice", {
                        ns: "directorNext",
                        count: selectedSnapshot.missingCurrentChapterCount,
                      })}
                    </p>
                  ) : null}
                </section>

                <ul className="divide-y divide-border/40 text-xs">
                  {selectedSnapshot.chapters.map((chapter) => (
                    <li key={chapter.chapterId} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                      <div className="min-w-0 flex-1">
                        <span className="font-medium text-foreground">
                          {uiI18n.t("historyAndCurve.chapterRowTitle", {
                            ns: "directorNext",
                            order: chapter.chapterOrder,
                            title: chapter.title,
                          })}
                        </span>
                        <span className="ml-2 tabular-nums text-muted-foreground">
                          {uiI18n.t("historyAndCurve.chapterRowLength", {
                            ns: "directorNext",
                            length: formatNumber(chapter.snapshotLength),
                          })}
                        </span>
                        <span
                          className={`ml-2 font-medium ${
                            chapter.diffStatus === "changed"
                              ? "text-primary"
                              : chapter.diffStatus === "snapshot_only"
                                ? "text-warning"
                                : "text-muted-foreground"
                          }`}
                        >
                          {chapter.diffStatus === "changed"
                            ? uiI18n.t("historyAndCurve.statusChanged", { ns: "directorNext" })
                            : chapter.diffStatus === "snapshot_only"
                              ? uiI18n.t("historyAndCurve.statusSnapshotOnly", { ns: "directorNext" })
                              : uiI18n.t("historyAndCurve.statusSame", { ns: "directorNext" })}
                        </span>
                      </div>
                      <div className="flex items-center gap-1">
                        {chapter.diffStatus !== "snapshot_only" ? (
                          <Button
                            size="sm"
                            variant={comparingChapterId === chapter.chapterId ? "secondary" : "ghost"}
                            className="h-7 px-2 text-xs"
                            onClick={() =>
                              setComparingChapterId((prev) => (prev === chapter.chapterId ? null : chapter.chapterId))
                            }
                          >
                            {uiI18n.t("historyAndCurve.compareChapterButton", { ns: "directorNext" })}
                          </Button>
                        ) : null}
                        {chapter.diffStatus !== "snapshot_only" && onOpenChapter ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 px-2 text-xs text-muted-foreground"
                            onClick={() => {
                              onOpenChapter(chapter.chapterId);
                              onClose();
                            }}
                          >
                            <ArrowUpRight className="mr-1 size-3" aria-hidden="true" />
                            {uiI18n.t("historyAndCurve.openChapterInWorkspace", { ns: "directorNext" })}
                          </Button>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>

                {comparingChapterId ? (
                  <div className="grid gap-3 border-t border-border/50 pt-3 md:grid-cols-2">
                    <section className="space-y-1.5 rounded-xl bg-muted/20 p-3.5">
                      <h4 className="text-xs font-semibold text-foreground">
                        {uiI18n.t("historyAndCurve.currentSavedLabel", { ns: "directorNext" })}
                      </h4>
                      <div className="max-h-60 overflow-y-auto whitespace-pre-wrap text-xs leading-6 text-foreground/90">
                        {currentChapterNeedsLoad && currentChapterProseQuery.isLoading
                          ? uiI18n.t("editorSession.loadingChapterProse", { ns: "directorNext" })
                          : (currentChapter?.content ?? currentChapterProseQuery.data?.data?.content) || "—"}
                      </div>
                    </section>
                    <section className="space-y-1.5 rounded-xl bg-primary/[0.04] p-3.5">
                      <h4 className="text-xs font-semibold text-foreground">
                        {uiI18n.t("historyAndCurve.snapshotVersionLabel", { ns: "directorNext" })}
                      </h4>
                      <div className="max-h-60 overflow-y-auto whitespace-pre-wrap text-xs leading-6 text-foreground/90">
                        {chapterDetailQuery.isLoading
                          ? uiI18n.t("historyAndCurve.loadingVersions", { ns: "directorNext" })
                          : chapterDetailQuery.data?.data?.content ?? "—"}
                      </div>
                    </section>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        )}
      </AppDialogContent>
    </Dialog>
  );
}
