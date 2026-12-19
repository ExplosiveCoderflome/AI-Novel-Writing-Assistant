import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, Check, Copy, Download, History, Save } from "lucide-react";
import type { DirectorBookHistorySnapshot } from "@ai-novel/shared/types/director/bookHistory";
import { isChapterContentUnloaded, type ChapterContentAvailability } from "@ai-novel/shared/types/director/workspaceStatus";
import { getDirectorBookHistory, getDirectorWorkspaceChapter } from "@/api/directorNext";
import { createNovelSnapshot, getNovelChapterSnapshot } from "@/api/novel/production";
import { Button } from "@/components/ui/button";
import { AppDialogContent, Dialog } from "@/components/ui/dialog";
import { formatNumber, i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { ParagraphCompareView } from "./ParagraphCompareView";
import { buildLocalizedComparisonExportLabels } from "./exportComparison";
import {
  buildHistoryComparisonMarkdown,
  buildHistoryExtractFilename,
  resolveCurrentCompareChapterProse,
  resolveHistoryComparisonExportState,
  triggerBrowserTextDownload,
} from "./paragraphDiff";

function triggerLabel(triggerType: DirectorBookHistorySnapshot["triggerType"]): string {
  if (triggerType === "auto_milestone") return uiI18n.t("historyAndCurve.triggerAutoMilestone", { ns: "directorNext" });
  if (triggerType === "before_pipeline") return uiI18n.t("historyAndCurve.triggerBeforePipeline", { ns: "directorNext" });
  return uiI18n.t("historyAndCurve.triggerManual", { ns: "directorNext" });
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(uiI18n.resolvedLanguage);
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
  const [copiedChapterKey, setCopiedChapterKey] = useState<string | null>(null);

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
  const historyLayers = historyQuery.data?.historyLayers ?? null;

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
  const selectedSnapshotChapter = comparingChapterId && selectedSnapshot
    ? selectedSnapshot.chapters.find((item) => item.chapterId === comparingChapterId) ?? null
    : null;
  const isDeletedChapter = selectedSnapshotChapter?.diffStatus === "snapshot_only";

  const currentChapterForCompare = comparingChapterId && !isDeletedChapter
    ? currentChapters.find((item) => item.id === comparingChapterId) ?? null
    : null;
  const currentChapterNeedsLoad = Boolean(
    comparingChapterId && !isDeletedChapter && currentChapterForCompare && isChapterContentUnloaded(currentChapterForCompare),
  );
  const currentChapterProseQuery = useQuery({
    queryKey: ["director-workspace-chapter-prose", novelId, comparingChapterId ?? ""],
    queryFn: ({ signal }) => getDirectorWorkspaceChapter(novelId, comparingChapterId!, signal),
    enabled: currentChapterNeedsLoad,
    staleTime: 0,
    refetchOnMount: "always",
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

  const currentCompareProse = resolveCurrentCompareChapterProse({
    isDeletedChapter,
    currentChapterNeedsLoad,
    currentChapterContent: currentChapterForCompare?.content,
    fetchedProseRecordExists: Boolean(currentChapterProseQuery.data?.data),
    fetchedProseContent: currentChapterProseQuery.data?.data?.content,
    isLoading: currentChapterProseQuery.isLoading,
    isFetching: currentChapterProseQuery.isFetching,
    isError: currentChapterProseQuery.isError,
    isFetched: currentChapterProseQuery.isFetched,
  });
  const currentProseFailed = currentCompareProse.failed;
  const currentChapterText = currentCompareProse.text;
  const extractedDetail = chapterDetailQuery.data?.data ?? null;
  const extractedText = extractedDetail?.content ?? "";
  const exportReadiness = resolveHistoryComparisonExportState({
    hasSnapshotDetail: Boolean(extractedDetail),
    isDeletedChapter,
    currentChapterNeedsLoad,
    currentProseLoading: currentCompareProse.loading,
    currentProseError: currentCompareProse.failed,
    currentProseLoaded: currentCompareProse.ready,
  });
  const activeCopyKey = `${selectedSnapshotId ?? ""}:${comparingChapterId ?? ""}`;
  const isCopied = copiedChapterKey === activeCopyKey;

  const handleCopyExtracted = async () => {
    if (!extractedText || !navigator.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(extractedText);
      setCopiedChapterKey(activeCopyKey);
      window.setTimeout(() => {
        setCopiedChapterKey((prev) => (prev === activeCopyKey ? null : prev));
      }, 1800);
    } catch {
      /* Clipboard access may be unavailable in restricted contexts. */
    }
  };

  const handleExportText = () => {
    if (!selectedSnapshotChapter || !extractedDetail) return;
    const filename = buildHistoryExtractFilename({
      chapterOrder: selectedSnapshotChapter.chapterOrder,
      chapterTitle: selectedSnapshotChapter.title,
      kind: "extract",
      ext: "txt",
    });
    triggerBrowserTextDownload(filename, extractedDetail.content, "text/plain;charset=utf-8");
  };

  const handleExportMarkdown = () => {
    if (!selectedSnapshot || !selectedSnapshotChapter || !extractedDetail || !exportReadiness.canExportMarkdown) return;
    const markdown = buildHistoryComparisonMarkdown({
      chapterOrder: selectedSnapshotChapter.chapterOrder,
      chapterTitle: selectedSnapshotChapter.title,
      snapshotLabel: selectedSnapshot.label || triggerLabel(selectedSnapshot.triggerType),
      snapshotCreatedAt: formatTime(selectedSnapshot.createdAt),
      isDeletedChapter,
      currentText: isDeletedChapter ? "" : currentChapterText,
      historicalText: extractedDetail.content,
      labels: buildLocalizedComparisonExportLabels(),
    });
    const filename = buildHistoryExtractFilename({
      chapterOrder: selectedSnapshotChapter.chapterOrder,
      chapterTitle: selectedSnapshotChapter.title,
      kind: isDeletedChapter ? "extract" : "compare",
      ext: "md",
    });
    triggerBrowserTextDownload(filename, markdown, "text/markdown;charset=utf-8");
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <AppDialogContent
        title={uiI18n.t("historyAndCurve.bookHistoryTitle", { ns: "directorNext" })}
        description={uiI18n.t("historyAndCurve.bookHistoryDescription", { ns: "directorNext" })}
        className="lg:h-[min(52rem,90dvh)] lg:max-w-6xl"
        bodyClassName="flex min-h-0 flex-col gap-3 overflow-hidden"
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
        {historyLayers ? (
          <section className="space-y-1 rounded-xl bg-muted/25 px-3.5 py-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-foreground">
                {uiI18n.t("historyAndCurve.historyLayersTitle", { ns: "directorNext" })}
              </span>
              <span className="tabular-nums font-medium text-foreground/85">
                {uiI18n.t("historyAndCurve.historyLayersSummary", {
                  ns: "directorNext",
                  snapshots: historyLayers.snapshotCount,
                  plans: historyLayers.volumePlanVersionCount,
                  runs: historyLayers.directorRunCount,
                })}
              </span>
            </div>
            <p className="leading-5 text-muted-foreground">
              {uiI18n.t("historyAndCurve.historyLayersExplanation", { ns: "directorNext" })}
            </p>
          </section>
        ) : null}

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
          <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[16.5rem_1fr]">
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
              <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain pr-1">
                <section className="space-y-2 rounded-xl bg-muted/25 p-4 text-xs">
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
                  {(selectedSnapshot.restorableItems?.length || selectedSnapshot.referenceOnlyItems?.length || selectedSnapshot.notIncludedItems?.length) ? (
                    <div className="grid gap-1.5 border-t border-border/40 pt-2 text-[11px] text-muted-foreground md:grid-cols-3">
                      {selectedSnapshot.restorableItems?.length ? (
                        <div>
                          <span className="font-medium text-foreground/80">
                            {uiI18n.t("historyAndCurve.snapshotRestorableLabel", { ns: "directorNext" })}：
                          </span>
                          {selectedSnapshot.restorableItems.join("、")}
                        </div>
                      ) : null}
                      {selectedSnapshot.referenceOnlyItems?.length ? (
                        <div>
                          <span className="font-medium text-foreground/80">
                            {uiI18n.t("historyAndCurve.snapshotReferenceOnlyLabel", { ns: "directorNext" })}：
                          </span>
                          {selectedSnapshot.referenceOnlyItems.join("、")}
                        </div>
                      ) : null}
                      {selectedSnapshot.notIncludedItems?.length ? (
                        <div>
                          <span className="font-medium text-foreground/80">
                            {uiI18n.t("historyAndCurve.snapshotNotIncludedLabel", { ns: "directorNext" })}：
                          </span>
                          {selectedSnapshot.notIncludedItems.join("、")}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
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
                        <Button
                          size="sm"
                          variant={comparingChapterId === chapter.chapterId ? "secondary" : "ghost"}
                          className="h-7 px-2 text-xs"
                          onClick={() =>
                            setComparingChapterId((prev) => (prev === chapter.chapterId ? null : chapter.chapterId))
                          }
                        >
                          {chapter.diffStatus === "snapshot_only"
                            ? uiI18n.t("historyAndCurve.extractDeletedChapterButton", { ns: "directorNext" })
                            : uiI18n.t("historyAndCurve.compareChapterButton", { ns: "directorNext" })}
                        </Button>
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

                {comparingChapterId && selectedSnapshotChapter ? (
                  <div className="space-y-3 border-t border-border/50 pt-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-foreground">
                        {uiI18n.t("historyAndCurve.chapterRowTitle", {
                          ns: "directorNext",
                          order: selectedSnapshotChapter.chapterOrder,
                          title: selectedSnapshotChapter.title,
                        })}
                      </span>
                      {extractedDetail ? (
                        <div className="flex flex-wrap items-center gap-1">
                          <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => void handleCopyExtracted()}>
                            {isCopied ? <Check className="mr-1 size-3 text-primary" aria-hidden="true" /> : <Copy className="mr-1 size-3" aria-hidden="true" />}
                            {isCopied
                              ? uiI18n.t("historyAndCurve.copiedSnapshotContent", { ns: "directorNext" })
                              : uiI18n.t("historyAndCurve.copySnapshotContent", { ns: "directorNext" })}
                          </Button>
                          <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={handleExportText}>
                            <Download className="mr-1 size-3" aria-hidden="true" />
                            {uiI18n.t("historyAndCurve.exportSnapshotText", { ns: "directorNext" })}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 px-2 text-xs"
                            disabled={!exportReadiness.canExportMarkdown}
                            title={
                              exportReadiness.blockedReason === "current_loading"
                                ? uiI18n.t("historyAndCurve.exportComparisonWaitingCurrent", { ns: "directorNext" })
                                : exportReadiness.blockedReason === "current_error"
                                  ? uiI18n.t("historyAndCurve.exportComparisonCurrentLoadFailed", { ns: "directorNext" })
                                  : undefined
                            }
                            onClick={handleExportMarkdown}
                          >
                            <Download className="mr-1 size-3" aria-hidden="true" />
                            {uiI18n.t("historyAndCurve.exportComparisonMarkdown", { ns: "directorNext" })}
                          </Button>
                        </div>
                      ) : null}
                    </div>

                    {isDeletedChapter ? (
                      <section className="space-y-2.5 rounded-xl bg-warning/[0.06] p-4">
                        <p className="text-xs font-medium text-warning">
                          {uiI18n.t("historyAndCurve.deletedChapterReadOnlyNotice", { ns: "directorNext" })}
                        </p>
                        <div className="max-h-72 overflow-y-auto whitespace-pre-wrap text-sm leading-7 text-foreground/90">
                          {chapterDetailQuery.isLoading
                            ? uiI18n.t("historyAndCurve.loadingVersions", { ns: "directorNext" })
                            : chapterDetailQuery.isError
                              ? (chapterDetailQuery.error instanceof Error
                                ? chapterDetailQuery.error.message
                                : uiI18n.t("historyAndCurve.loadBookHistoryFailed", { ns: "directorNext" }))
                              : extractedText || "—"}
                        </div>
                      </section>
                    ) : currentProseFailed ? (
                      <div role="alert" className="space-y-2 rounded-xl bg-destructive/5 p-4 text-xs text-destructive">
                        <p>
                          {uiI18n.t("historyAndCurve.exportComparisonCurrentLoadFailed", { ns: "directorNext" })}
                        </p>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void currentChapterProseQuery.refetch()}
                        >
                          {uiI18n.t("editorSession.retryLoadChapterProse", { ns: "directorNext" })}
                        </Button>
                      </div>
                    ) : (
                      <div className="flex max-h-[26rem] min-h-[14rem] flex-col overflow-hidden">
                        <ParagraphCompareView
                          currentLabel={uiI18n.t("historyAndCurve.currentSavedLabel", { ns: "directorNext" })}
                          historyLabel={uiI18n.t("historyAndCurve.snapshotVersionLabel", { ns: "directorNext" })}
                          currentText={currentChapterText}
                          historicalText={extractedText}
                          loadingCurrent={currentCompareProse.loading}
                          loadingHistory={chapterDetailQuery.isLoading}
                        />
                      </div>
                    )}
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
