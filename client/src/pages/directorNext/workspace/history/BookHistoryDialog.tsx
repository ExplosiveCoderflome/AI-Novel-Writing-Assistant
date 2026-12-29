import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, BookmarkPlus, Check, Copy, Download, FileStack, History, Layers, Save, ShieldCheck, Trash2 } from "lucide-react";
import type { DirectorBookHistorySnapshot } from "@ai-novel/shared/types/director/bookHistory";
import { isChapterContentUnloaded, type ChapterContentAvailability } from "@ai-novel/shared/types/director/workspaceStatus";
import { getDirectorBookHistory, getDirectorWorkspaceChapter } from "@/api/directorNext";
import { createNovelSnapshot, getNovelChapterSnapshot } from "@/api/novel/production";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AppDialogContent, Dialog } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { formatNumber, i18n as uiI18n, localizeMessage, useTranslation as useUiTranslation } from "@/i18n";
import { ParagraphCompareView } from "./ParagraphCompareView";
import { SnapshotRestoreChecklistPanel } from "./SnapshotRestoreChecklistPanel";
import { SnapshotRestoreGuardModal } from "./SnapshotRestoreGuardModal";
import { buildLocalizedComparisonExportLabels } from "./exportComparison";
import {
  collectLocalBookDraftLayers,
  removeExtractedChapterDraft,
  saveExtractedChapterDraft,
} from "./extractedDraftStorage";
import {
  buildHistoryComparisonMarkdown,
  buildHistoryExtractFilename,
  resolveCurrentCompareChapterProse,
  resolveHistoryComparisonExportState,
  triggerBrowserTextDownload,
} from "./paragraphDiff";

type HistoryLayerTab = "snapshots" | "chapters" | "drafts" | "plans" | "checkpoints";

function triggerLabel(triggerType: DirectorBookHistorySnapshot["triggerType"]): string {
  if (triggerType === "auto_milestone") return uiI18n.t("historyAndCurve.triggerAutoMilestone", { ns: "directorNext" });
  if (triggerType === "before_pipeline") return uiI18n.t("historyAndCurve.triggerBeforePipeline", { ns: "directorNext" });
  return uiI18n.t("historyAndCurve.triggerManual", { ns: "directorNext" });
}

function sourceLabel(source?: DirectorBookHistorySnapshot["source"]): string {
  const map = {
    manual: "historyAndCurve.sourceManual",
    auto_milestone: "historyAndCurve.sourceAutoMilestone",
    before_pipeline: "historyAndCurve.sourceBeforePipeline",
    before_restore: "historyAndCurve.sourceBeforeRestore",
    book_edit: "historyAndCurve.sourceBookEdit",
    volume_regenerate: "historyAndCurve.sourceVolumeRegenerate",
    title_polish: "historyAndCurve.sourceTitlePolish",
  } as const;
  const key = source && source in map ? map[source] : "historyAndCurve.sourceManual";
  return uiI18n.t(key, { ns: "directorNext" });
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(uiI18n.resolvedLanguage);
}

const PLANNING_STATUS_KEYS = {
  active: "historyAndCurve.planningStatusActive",
  draft: "historyAndCurve.planningStatusDraft",
  archived: "historyAndCurve.planningStatusArchived",
  superseded: "historyAndCurve.planningStatusSuperseded",
} as const;

function planningStatusLabel(status: string): string {
  if (Object.prototype.hasOwnProperty.call(PLANNING_STATUS_KEYS, status)) {
    return uiI18n.t(PLANNING_STATUS_KEYS[status as keyof typeof PLANNING_STATUS_KEYS], { ns: "directorNext" });
  }
  return status;
}

const CHECKPOINT_STATUS_KEYS = {
  running: "historyAndCurve.checkpointStatusRunning",
  paused: "historyAndCurve.checkpointStatusPaused",
  completed: "historyAndCurve.checkpointStatusCompleted",
  failed: "historyAndCurve.checkpointStatusFailed",
  cancelled: "historyAndCurve.checkpointStatusCancelled",
  queued: "historyAndCurve.checkpointStatusQueued",
  waiting_gate: "historyAndCurve.checkpointStatusWaitingGate",
  unknown: "historyAndCurve.checkpointStatusUnknown",
} as const;

function checkpointStatusLabel(status: string): string {
  if (Object.prototype.hasOwnProperty.call(CHECKPOINT_STATUS_KEYS, status)) {
    return uiI18n.t(CHECKPOINT_STATUS_KEYS[status as keyof typeof CHECKPOINT_STATUS_KEYS], { ns: "directorNext" });
  }
  return status;
}

function localizeItemList(
  messages: ReadonlyArray<{ key: string; params?: Record<string, string | number | boolean>; fieldPath?: Array<string | number>; fallback?: string }> | undefined,
  fallbacks: readonly string[],
): string {
  if (messages && messages.length > 0) {
    return messages.map((msg, index) => localizeMessage(msg, fallbacks[index] ?? "")).join(" / ");
  }
  return fallbacks.join(" / ");
}

function formatHistoryScopeSummary(snapshot: DirectorBookHistorySnapshot): string | null {
  if (typeof snapshot.chapterEntryCount !== "number") return null;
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
  if (typeof snapshot.chapterEntryCount !== "number") return snapshot.scopeNote;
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
  activeManuscriptId = null,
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
  activeManuscriptId?: string | null;
  onOpenChapter?: (chapterId: string) => void;
  onClose: () => void;
}) {
  useUiTranslation("directorNext");
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<HistoryLayerTab>("snapshots");
  const [selectedSnapshotId, setSelectedSnapshotId] = useState<string | null>(null);
  const [selectedChapterSummaryId, setSelectedChapterSummaryId] = useState<string | null>(null);
  const [comparingChapterId, setComparingChapterId] = useState<string | null>(null);
  const [copiedChapterKey, setCopiedChapterKey] = useState<string | null>(null);
  const [draftRefreshNonce, setDraftRefreshNonce] = useState(0);
  const [guardModal, setGuardModal] = useState<{ mode: "restore_original" | "restore_copy"; snapshot: DirectorBookHistorySnapshot } | null>(null);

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
  const chapterSummaries = historyQuery.data?.chapterVersionSummaries ?? [];
  const planningVersions = historyQuery.data?.planningVersions ?? [];
  const runCheckpoints = historyQuery.data?.runCheckpoints ?? [];

  const localDraftItems = useMemo(
    () => collectLocalBookDraftLayers(novelId, currentChapters, activeManuscriptId),
    [activeManuscriptId, currentChapters, draftRefreshNonce, novelId],
  );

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

  const handleExtractToIndependentDraft = () => {
    if (!selectedSnapshot || !selectedSnapshotChapter || !extractedDetail) return;
    const saved = saveExtractedChapterDraft(novelId, {
      sourceSnapshotId: selectedSnapshot.id,
      sourceSnapshotLabel: selectedSnapshot.label || triggerLabel(selectedSnapshot.triggerType),
      sourceSnapshotAt: selectedSnapshot.createdAt,
      chapterId: selectedSnapshotChapter.chapterId,
      chapterOrder: selectedSnapshotChapter.chapterOrder,
      chapterTitle: selectedSnapshotChapter.title,
      content: extractedDetail.content,
      chapterExistsInCurrentBook: !isDeletedChapter,
    });
    if (saved.ok) {
      setDraftRefreshNonce((value) => value + 1);
      toast.success(uiI18n.t("historyAndCurve.extractedToDraftToast", { ns: "directorNext" }));
    } else {
      toast.error(uiI18n.t("historyAndCurve.extractToDraftFailedToast", { ns: "directorNext" }));
    }
  };

  const handleCopyExtracted = async () => {
    if (!extractedText || !navigator.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(extractedText);
      setCopiedChapterKey(activeCopyKey);
      window.setTimeout(() => {
        setCopiedChapterKey((prev) => (prev === activeCopyKey ? null : prev));
      }, 1800);
    } catch {
      /* Clipboard access may be unavailable. */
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

  const tabs = [
    { id: "snapshots", labelKey: "historyAndCurve.layerTabSnapshots", count: snapshots.length },
    { id: "chapters", labelKey: "historyAndCurve.layerTabChapters", count: chapterSummaries.length },
    { id: "drafts", labelKey: "historyAndCurve.layerTabDrafts", count: localDraftItems.length },
    { id: "plans", labelKey: "historyAndCurve.layerTabPlans", count: planningVersions.length },
    { id: "checkpoints", labelKey: "historyAndCurve.layerTabCheckpoints", count: runCheckpoints.length },
  ] as const;

  return (
    <>
      <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
        <AppDialogContent
          title={uiI18n.t("historyAndCurve.bookHistoryTitle", { ns: "directorNext" })}
          description={uiI18n.t("historyAndCurve.bookHistoryDescription", { ns: "directorNext" })}
          className="lg:h-[min(54rem,92dvh)] lg:max-w-6xl"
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
          <section className="space-y-2 rounded-xl bg-muted/25 px-3.5 py-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-semibold text-foreground">
                <Layers className="size-3.5" aria-hidden="true" />
                {uiI18n.t("historyAndCurve.historyLayersTitle", { ns: "directorNext" })}
              </span>
              {historyLayers ? (
                <span className="tabular-nums font-medium text-foreground/85">
                  {uiI18n.t("historyAndCurve.historyLayersSummary", {
                    ns: "directorNext",
                    snapshots: historyLayers.snapshotCount,
                    plans: historyLayers.volumePlanVersionCount,
                    runs: historyLayers.directorRunCount,
                  })}
                </span>
              ) : null}
            </div>
            <div className="flex flex-wrap gap-1.5" role="tablist">
              {tabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    activeTab === tab.id
                      ? "bg-primary text-primary-foreground"
                      : "bg-background/70 text-muted-foreground hover:bg-muted"
                  }`}
                >
                  {uiI18n.t(tab.labelKey, { ns: "directorNext" })} ({formatNumber(tab.count)})
                </button>
              ))}
            </div>
          </section>

          {activeTab === "drafts" ? (
            localDraftItems.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center py-12 text-center text-sm text-muted-foreground">
                <FileStack className="size-8 text-muted-foreground/60" aria-hidden="true" />
                <p className="mt-3">{uiI18n.t("historyAndCurve.noLocalDraftsNotice", { ns: "directorNext" })}</p>
              </div>
            ) : (
              <ul className="min-h-0 flex-1 divide-y divide-border/40 overflow-y-auto text-xs">
                {localDraftItems.map((item) => (
                  <li key={item.id} className="space-y-2 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-foreground">{item.title}</span>
                          <Badge variant="outline" className="text-[10px]">
                            {uiI18n.t(
                              item.kind === "extracted"
                                ? "historyAndCurve.draftKindExtracted"
                                : item.kind === "review_draft"
                                  ? "historyAndCurve.draftKindReview"
                                  : "historyAndCurve.draftKindInline",
                              { ns: "directorNext" },
                            )}
                          </Badge>
                        </div>
                        <div className="mt-0.5 text-[11px] text-muted-foreground">
                          {item.subtitle} · {formatTime(item.updatedAt)} · {formatNumber(item.charCount)}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1">
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-xs"
                          onClick={() => triggerBrowserTextDownload(`${item.chapterOrder ?? "draft"}-draft.txt`, item.content, "text/plain;charset=utf-8")}
                        >
                          <Download className="mr-1 size-3" aria-hidden="true" />
                          {uiI18n.t("historyAndCurve.exportSnapshotText", { ns: "directorNext" })}
                        </Button>
                        {item.chapterId && onOpenChapter ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 px-2 text-xs"
                            onClick={() => {
                              onOpenChapter(item.chapterId!);
                              onClose();
                            }}
                          >
                            <ArrowUpRight className="mr-1 size-3" aria-hidden="true" />
                            {uiI18n.t("historyAndCurve.openChapterInWorkspace", { ns: "directorNext" })}
                          </Button>
                        ) : null}
                        {item.kind === "extracted" ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 px-2 text-xs text-muted-foreground"
                            onClick={() => {
                              removeExtractedChapterDraft(novelId, item.id.slice("extracted:".length));
                              setDraftRefreshNonce((value) => value + 1);
                            }}
                          >
                            <Trash2 className="mr-1 size-3" aria-hidden="true" />
                            {uiI18n.t("historyAndCurve.removeDraftButton", { ns: "directorNext" })}
                          </Button>
                        ) : null}
                      </div>
                    </div>
                    <p className="line-clamp-3 whitespace-pre-wrap rounded-lg bg-muted/25 px-3 py-2 text-[11px] leading-5 text-muted-foreground">
                      {item.content}
                    </p>
                  </li>
                ))}
              </ul>
            )
          ) : historyQuery.isLoading ? (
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
          ) : activeTab === "plans" ? (
            planningVersions.length === 0 ? (
              <p className="py-12 text-center text-sm text-muted-foreground">
                {uiI18n.t("historyAndCurve.noPlanningVersionsNotice", { ns: "directorNext" })}
              </p>
            ) : (
              <ul className="min-h-0 flex-1 divide-y divide-border/40 overflow-y-auto text-xs">
                {planningVersions.map((plan) => (
                  <li key={plan.id} className="space-y-1.5 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-foreground">v{plan.version}</span>
                        <Badge variant={plan.status === "active" ? "secondary" : "outline"} className="text-[10px]">
                          {planningStatusLabel(plan.status)}
                        </Badge>
                        <span className="text-muted-foreground">{formatTime(plan.updatedAt)}</span>
                      </div>
                      <span className="tabular-nums text-muted-foreground">
                        {uiI18n.t("historyAndCurve.planningVersionCounts", {
                          ns: "directorNext",
                          volumes: plan.volumeCount,
                          chapters: plan.chapterPlanCount,
                        })}
                      </span>
                    </div>
                    {plan.diffSummary ? <p className="text-foreground/85">{plan.diffSummary}</p> : null}
                    <p className="text-[11px] text-muted-foreground">
                      {uiI18n.t("historyAndCurve.snapshotRestorableLabel", { ns: "directorNext" })}: {localizeItemList(plan.restorableItemUiMessages, plan.restorableItems)} · {uiI18n.t("historyAndCurve.snapshotNotIncludedLabel", { ns: "directorNext" })}: {localizeItemList(plan.missingItemUiMessages, plan.missingItems)}
                    </p>
                  </li>
                ))}
              </ul>
            )
          ) : activeTab === "checkpoints" ? (
            runCheckpoints.length === 0 ? (
              <p className="py-12 text-center text-sm text-muted-foreground">
                {uiI18n.t("historyAndCurve.noRunCheckpointsNotice", { ns: "directorNext" })}
              </p>
            ) : (
              <ul className="min-h-0 flex-1 divide-y divide-border/40 overflow-y-auto text-xs">
                {runCheckpoints.map((cp) => (
                  <li key={cp.runId} className="space-y-1.5 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-semibold text-foreground">{cp.runId.slice(0, 10)}</span>
                        <Badge variant={cp.isCurrentEpoch ? "secondary" : "outline"} className="text-[10px]">
                          {checkpointStatusLabel(cp.status)}
                        </Badge>
                        <Badge variant="outline" className="text-[10px]">
                          {cp.isCurrentEpoch
                            ? uiI18n.t("historyAndCurve.checkpointEpochCurrent", { ns: "directorNext" })
                            : uiI18n.t("historyAndCurve.checkpointEpochPrevious", { ns: "directorNext" })}
                        </Badge>
                      </div>
                      <span className="text-muted-foreground">{formatTime(cp.updatedAt)}</span>
                    </div>
                    <p className="text-foreground/85">
                      {cp.checkpointSummaryUiMessages?.length
                        ? cp.checkpointSummaryUiMessages.map((msg) => localizeMessage(msg, cp.checkpointSummary)).join(" · ")
                        : cp.checkpointSummary}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {uiI18n.t("historyAndCurve.snapshotRestorableLabel", { ns: "directorNext" })}: {localizeItemList(cp.restorableItemUiMessages, cp.restorableItems)} · {uiI18n.t("historyAndCurve.snapshotNotIncludedLabel", { ns: "directorNext" })}: {localizeItemList(cp.missingItemUiMessages, cp.missingItems)}
                    </p>
                  </li>
                ))}
              </ul>
            )
          ) : activeTab === "chapters" ? (
            chapterSummaries.length === 0 ? (
              <p className="py-12 text-center text-sm text-muted-foreground">
                {uiI18n.t("historyAndCurve.noChapterVersions", { ns: "directorNext" })}
              </p>
            ) : (
              <ul className="min-h-0 flex-1 divide-y divide-border/40 overflow-y-auto text-xs">
                {chapterSummaries.map((summary) => (
                  <li
                    key={summary.chapterId}
                    className={`flex flex-wrap items-center justify-between gap-2 py-2.5 ${selectedChapterSummaryId === summary.chapterId ? "bg-primary/5 px-2 rounded-lg" : ""}`}
                  >
                    <div className="min-w-0 flex-1">
                      <span className="font-medium text-foreground">
                        {uiI18n.t("historyAndCurve.chapterRowTitle", {
                          ns: "directorNext",
                          order: summary.chapterOrder,
                          title: summary.title,
                        })}
                      </span>
                      <span className="ml-2 tabular-nums text-muted-foreground">
                        {uiI18n.t("historyAndCurve.chapterSummaryVersions", {
                          ns: "directorNext",
                          count: summary.versionCount,
                          length: formatNumber(summary.latestSnapshotLength),
                        })}
                      </span>
                      {summary.hasDiffFromLatest ? (
                        <Badge variant="outline" className="ml-2 text-[10px]">
                          {uiI18n.t("historyAndCurve.statusChanged", { ns: "directorNext" })}
                        </Badge>
                      ) : null}
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-xs"
                      onClick={() => {
                        setSelectedChapterSummaryId(summary.chapterId);
                        setSelectedSnapshotId(summary.latestSnapshotId);
                        setComparingChapterId(summary.chapterId);
                        setActiveTab("snapshots");
                      }}
                    >
                      {uiI18n.t("historyAndCurve.compareChapterButton", { ns: "directorNext" })}
                    </Button>
                  </li>
                ))}
              </ul>
            )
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
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="truncate text-xs font-medium text-foreground">
                              {snapshot.label || triggerLabel(snapshot.triggerType)}
                            </span>
                            {snapshot.isLegacySnapshot ? (
                              <Badge variant="outline" className="shrink-0 text-[10px]">
                                {uiI18n.t("historyAndCurve.legacyBadge", { ns: "directorNext" })}
                              </Badge>
                            ) : null}
                          </div>
                          <div className="mt-1 text-[11px] text-muted-foreground">
                            {sourceLabel(snapshot.source)} · {formatTime(snapshot.createdAt)}
                          </div>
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
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-foreground">
                          {selectedSnapshot.label || triggerLabel(selectedSnapshot.triggerType)}
                        </span>
                        <Badge variant="outline" className="text-[11px]">{sourceLabel(selectedSnapshot.source)}</Badge>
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
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 px-2.5 text-xs"
                          onClick={() => setGuardModal({ mode: "restore_copy", snapshot: selectedSnapshot })}
                        >
                          <Copy className="mr-1 size-3" aria-hidden="true" />
                          {uiI18n.t("historyAndCurve.restoreToNewCopyButton", { ns: "directorNext" })}
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          className="h-7 px-2.5 text-xs"
                          onClick={() => setGuardModal({ mode: "restore_original", snapshot: selectedSnapshot })}
                        >
                          <ShieldCheck className="mr-1 size-3" aria-hidden="true" />
                          {uiI18n.t("historyAndCurve.previewSafeRestoreButton", { ns: "directorNext" })}
                        </Button>
                      </div>
                    </div>
                    {selectedSnapshot.changesSummary ? (
                      <p className="text-foreground/90">{selectedSnapshot.changesSummary}</p>
                    ) : null}
                    {(() => {
                      const localizedSummary = formatHistoryScopeSummary(selectedSnapshot) ?? selectedSnapshot.scopeSummary;
                      return localizedSummary ? <p className="font-medium text-foreground/85">{localizedSummary}</p> : null;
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

                  {selectedSnapshot.restoreChecklist?.length ? (
                    <SnapshotRestoreChecklistPanel
                      items={selectedSnapshot.restoreChecklist}
                      isLegacySnapshot={selectedSnapshot.isLegacySnapshot}
                    />
                  ) : null}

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
                            <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={handleExtractToIndependentDraft}>
                              <BookmarkPlus className="mr-1 size-3" aria-hidden="true" />
                              {uiI18n.t("historyAndCurve.extractToDraftButton", { ns: "directorNext" })}
                            </Button>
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
                          <p>{uiI18n.t("historyAndCurve.exportComparisonCurrentLoadFailed", { ns: "directorNext" })}</p>
                          <Button size="sm" variant="outline" onClick={() => void currentChapterProseQuery.refetch()}>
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

      {guardModal ? (
        <SnapshotRestoreGuardModal
          novelId={novelId}
          snapshotId={guardModal.snapshot.id}
          snapshotLabel={guardModal.snapshot.label || triggerLabel(guardModal.snapshot.triggerType)}
          hasVolumePlan={guardModal.snapshot.hasVolumePlan}
          isLegacySnapshot={guardModal.snapshot.isLegacySnapshot}
          mode={guardModal.mode}
          onClose={() => setGuardModal(null)}
          onRestored={() => void historyQuery.refetch()}
        />
      ) : null}
    </>
  );
}
