import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Download, FileDown, History, Save } from "lucide-react";
import type { NovelChapterSnapshotListItem } from "@ai-novel/shared/types/novel";
import {
  createNovelSnapshot,
  getNovelChapterSnapshot,
  listNovelChapterSnapshots,
} from "@/api/novel/production";
import { Button } from "@/components/ui/button";
import { AppDialogContent, Dialog } from "@/components/ui/dialog";
import { formatNumber, i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { ParagraphCompareView } from "./ParagraphCompareView";
import { buildLocalizedComparisonExportLabels } from "./exportComparison";
import {
  applyParagraphAdoptionWithCursor,
  buildHistoryComparisonMarkdown,
  buildHistoryExtractFilename,
  createHistoryAdoptionSession,
  insertTextAtCursor,
  pushHistoryAdoption,
  resetHistoryAdoption,
  triggerBrowserTextDownload,
  undoHistoryAdoption,
  type HistoryAdoptionSession,
  type ParagraphAdoptionMode,
  type ParagraphDiffRow,
} from "./paragraphDiff";

function triggerLabel(triggerType: NovelChapterSnapshotListItem["triggerType"]): string {
  if (triggerType === "auto_milestone") return uiI18n.t("historyAndCurve.triggerAutoMilestone", { ns: "directorNext" });
  if (triggerType === "before_pipeline") return uiI18n.t("historyAndCurve.triggerBeforePipeline", { ns: "directorNext" });
  return uiI18n.t("historyAndCurve.triggerManual", { ns: "directorNext" });
}

function formatSnapshotTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(uiI18n.resolvedLanguage);
}

export function ChapterVersionsDialog({
  novelId,
  chapterId,
  chapterOrder,
  chapterTitle,
  currentContent,
  isComparingDraft = false,
  editorCursor = null,
  isLocked,
  onLoadIntoDraft,
  onClose,
}: {
  novelId: string;
  chapterId: string;
  chapterOrder: number;
  chapterTitle: string;
  currentContent: string;
  isComparingDraft?: boolean;
  editorCursor?: { start: number; end: number } | null;
  isLocked: boolean;
  onLoadIntoDraft?: (nextContent: string, nextCursor?: { start: number; end: number } | null) => void;
  onClose: () => void;
}) {
  useUiTranslation("directorNext");
  const queryClient = useQueryClient();
  const [selectedSnapshotId, setSelectedSnapshotId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const editorCursorStart = editorCursor?.start ?? null;
  const editorCursorEnd = editorCursor?.end ?? null;
  const initialCursor = editorCursorStart !== null
    ? { start: editorCursorStart, end: editorCursorEnd ?? editorCursorStart }
    : null;
  const [adoptionSession, setAdoptionSession] = useState<HistoryAdoptionSession>(() =>
    createHistoryAdoptionSession(currentContent, initialCursor),
  );

  useEffect(() => {
    setAdoptionSession((prev) => {
      const nextCursor = editorCursorStart !== null
        ? { start: editorCursorStart, end: editorCursorEnd ?? editorCursorStart }
        : null;
      if (prev.baseText === currentContent) {
        if (prev.undoStack.length === 0) {
          const sameCursor =
            (prev.baseCursor?.start ?? null) === (nextCursor?.start ?? null)
            && (prev.baseCursor?.end ?? null) === (nextCursor?.end ?? null);
          if (!sameCursor) {
            return createHistoryAdoptionSession(currentContent, nextCursor);
          }
        }
        return prev;
      }
      return createHistoryAdoptionSession(currentContent, nextCursor);
    });
  }, [currentContent, editorCursorStart, editorCursorEnd]);

  const listQuery = useQuery({
    queryKey: ["director-chapter-snapshots", novelId, chapterId],
    queryFn: () => listNovelChapterSnapshots(novelId, chapterId),
    retry: false,
  });

  const snapshots = listQuery.data?.data ?? [];

  useEffect(() => {
    if (!snapshots.length) {
      setSelectedSnapshotId(null);
      return;
    }
    if (!selectedSnapshotId || !snapshots.some((item) => item.id === selectedSnapshotId)) {
      setSelectedSnapshotId(snapshots[0].id);
    }
  }, [snapshots, selectedSnapshotId]);

  const detailQuery = useQuery({
    queryKey: ["director-chapter-snapshot-detail", novelId, chapterId, selectedSnapshotId ?? ""],
    queryFn: () => getNovelChapterSnapshot(novelId, chapterId, selectedSnapshotId!),
    enabled: Boolean(selectedSnapshotId),
    retry: false,
  });

  const createSnapshotMutation = useMutation({
    mutationFn: () =>
      createNovelSnapshot(novelId, {
        triggerType: "manual",
        label: `第 ${chapterOrder} 章手动存档`,
      }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["director-chapter-snapshots", novelId, chapterId] }),
        queryClient.invalidateQueries({ queryKey: ["director-book-history", novelId] }),
      ]);
    },
  });

  const selectedDetail = detailQuery.data?.data ?? null;
  const workingText = adoptionSession.currentText;
  const activeCursor = adoptionSession.cursor;
  const stagedAdoptionCount = adoptionSession.undoStack.length;
  const currentLength = workingText.length;
  const currentLabel = isComparingDraft
    ? uiI18n.t("historyAndCurve.currentDraftLabel", { ns: "directorNext" })
    : uiI18n.t("historyAndCurve.currentSavedLabel", { ns: "directorNext" });

  const handleCopy = async () => {
    if (!selectedDetail?.content || !navigator.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(selectedDetail.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      /* Clipboard access may be unavailable in restricted contexts. */
    }
  };

  const handleExportComparison = () => {
    if (!selectedDetail) return;
    const markdown = buildHistoryComparisonMarkdown({
      chapterOrder,
      chapterTitle,
      snapshotLabel: selectedDetail.label || triggerLabel(selectedDetail.triggerType),
      snapshotCreatedAt: formatSnapshotTime(selectedDetail.createdAt),
      currentText: workingText,
      historicalText: selectedDetail.content,
      labels: buildLocalizedComparisonExportLabels({ isComparingDraft }),
    });
    const filename = buildHistoryExtractFilename({
      chapterOrder,
      chapterTitle,
      kind: "compare",
      ext: "md",
    });
    triggerBrowserTextDownload(filename, markdown, "text/markdown;charset=utf-8");
  };

  const handleExportSnapshotText = () => {
    if (!selectedDetail) return;
    const filename = buildHistoryExtractFilename({
      chapterOrder,
      chapterTitle,
      kind: "extract",
      ext: "txt",
    });
    triggerBrowserTextDownload(filename, selectedDetail.content, "text/plain;charset=utf-8");
  };

  const handleAdoptParagraph = (row: ParagraphDiffRow, mode: ParagraphAdoptionMode) => {
    if (isLocked || !onLoadIntoDraft) return;
    setAdoptionSession((prev) => {
      const { nextText, nextCursor } = applyParagraphAdoptionWithCursor(prev.currentText, row, mode, prev.cursor);
      return pushHistoryAdoption(prev, nextText, nextCursor);
    });
  };

  const handleInsertAtCursor = (historicalParagraph: string) => {
    if (isLocked || !onLoadIntoDraft) return;
    setAdoptionSession((prev) => {
      const { nextText, nextCursor } = insertTextAtCursor(prev.currentText, historicalParagraph, prev.cursor);
      return pushHistoryAdoption(prev, nextText, { start: nextCursor, end: nextCursor });
    });
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <AppDialogContent
        title={uiI18n.t("historyAndCurve.chapterVersionsTitle", { ns: "directorNext", order: chapterOrder })}
        description={`${chapterTitle} · ${uiI18n.t("historyAndCurve.chapterVersionsDescription", { ns: "directorNext" })}`}
        className="lg:h-[min(52rem,90dvh)] lg:max-w-6xl"
        bodyClassName="flex min-h-0 flex-col gap-3 overflow-hidden"
        footer={
          <>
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
            {selectedDetail ? (
              <>
                <Button size="sm" variant="ghost" onClick={() => void handleCopy()}>
                  {copied ? <Check className="mr-1.5 size-3.5 text-primary" aria-hidden="true" /> : <Copy className="mr-1.5 size-3.5" aria-hidden="true" />}
                  {copied
                    ? uiI18n.t("historyAndCurve.copiedSnapshotContent", { ns: "directorNext" })
                    : uiI18n.t("historyAndCurve.copySnapshotContent", { ns: "directorNext" })}
                </Button>
                <Button size="sm" variant="ghost" onClick={handleExportSnapshotText}>
                  <Download className="mr-1.5 size-3.5" aria-hidden="true" />
                  {uiI18n.t("historyAndCurve.exportSnapshotText", { ns: "directorNext" })}
                </Button>
                <Button size="sm" variant="ghost" onClick={handleExportComparison}>
                  <Download className="mr-1.5 size-3.5" aria-hidden="true" />
                  {uiI18n.t("historyAndCurve.exportComparisonMarkdown", { ns: "directorNext" })}
                </Button>
              </>
            ) : null}
            {selectedDetail && onLoadIntoDraft ? (
              stagedAdoptionCount > 0 ? (
                <Button
                  size="sm"
                  disabled={isLocked}
                  title={isLocked ? uiI18n.t("historyAndCurve.loadIntoDraftLockedHint", { ns: "directorNext" }) : undefined}
                  onClick={() => {
                    onLoadIntoDraft(adoptionSession.currentText, activeCursor);
                    onClose();
                  }}
                >
                  <FileDown className="mr-1.5 size-3.5" aria-hidden="true" />
                  {uiI18n.t("historyAndCurve.applyAdoptionsToEditor", { ns: "directorNext" })}
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={isLocked}
                  title={isLocked ? uiI18n.t("historyAndCurve.loadIntoDraftLockedHint", { ns: "directorNext" }) : undefined}
                  onClick={() => {
                    onLoadIntoDraft(selectedDetail.content, null);
                    onClose();
                  }}
                >
                  <FileDown className="mr-1.5 size-3.5" aria-hidden="true" />
                  {uiI18n.t("historyAndCurve.replaceWholeDraftButton", { ns: "directorNext" })}
                </Button>
              )
            ) : null}
          </>
        }
      >
        <p className="rounded-lg bg-muted/25 px-3 py-2 text-xs leading-5 text-muted-foreground">
          {uiI18n.t("historyAndCurve.chapterVersionsScopeHint", { ns: "directorNext" })}
        </p>

        {listQuery.isLoading ? (
          <p className="py-12 text-center text-sm text-muted-foreground">
            {uiI18n.t("historyAndCurve.loadingVersions", { ns: "directorNext" })}
          </p>
        ) : listQuery.isError ? (
          <div role="alert" className="space-y-2 py-8 text-center text-sm text-destructive">
            <p>
              {listQuery.error instanceof Error
                ? listQuery.error.message
                : uiI18n.t("historyAndCurve.loadBookHistoryFailed", { ns: "directorNext" })}
            </p>
            <Button size="sm" variant="outline" onClick={() => void listQuery.refetch()}>
              {uiI18n.t("historyAndCurve.reloadVersions", { ns: "directorNext" })}
            </Button>
          </div>
        ) : snapshots.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center py-12 text-center">
            <History className="size-8 text-muted-foreground/60" aria-hidden="true" />
            <p className="mt-3 text-sm text-muted-foreground">
              {uiI18n.t("historyAndCurve.noChapterVersions", { ns: "directorNext" })}
            </p>
          </div>
        ) : (
          <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[15.5rem_1fr]">
            <aside className="min-h-0 overflow-y-auto overscroll-contain border-b border-border/50 pb-3 lg:border-b-0 lg:border-r lg:pb-0 lg:pr-3">
              <ul className="space-y-1.5">
                {snapshots.map((item) => {
                  const active = item.id === selectedSnapshotId;
                  const delta = item.contentLength - currentLength;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedSnapshotId(item.id)}
                        className={`w-full rounded-lg px-3 py-2.5 text-left transition-colors ${
                          active ? "bg-primary/10 text-foreground" : "hover:bg-muted/40 text-muted-foreground"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-xs font-medium text-foreground">
                          <span className="truncate">{item.label || triggerLabel(item.triggerType)}</span>
                          <span className="shrink-0 tabular-nums text-muted-foreground">
                            {formatNumber(item.contentLength)}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                          <span>{formatSnapshotTime(item.createdAt)}</span>
                          <span className="tabular-nums">
                            {delta === 0 ? "±0" : delta > 0 ? `+${delta}` : `${delta}`}
                          </span>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </aside>

            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
              <ParagraphCompareView
                currentLabel={currentLabel}
                historyLabel={
                  selectedDetail
                    ? `${uiI18n.t("historyAndCurve.snapshotVersionLabel", { ns: "directorNext" })} · ${selectedDetail.label || triggerLabel(selectedDetail.triggerType)}`
                    : uiI18n.t("historyAndCurve.snapshotVersionLabel", { ns: "directorNext" })
                }
                currentText={workingText}
                historicalText={selectedDetail?.content ?? ""}
                loadingHistory={detailQuery.isLoading}
                isLocked={isLocked}
                hasEditorCursor={Boolean(activeCursor)}
                stagedAdoptionCount={stagedAdoptionCount}
                onAdoptParagraph={onLoadIntoDraft ? handleAdoptParagraph : undefined}
                onInsertAtCursor={onLoadIntoDraft ? handleInsertAtCursor : undefined}
                onUndoAdoption={() => setAdoptionSession((prev) => undoHistoryAdoption(prev))}
                onResetAdoption={() => {
                  setAdoptionSession((prev) => resetHistoryAdoption(prev));
                }}
              />
            </div>
          </div>
        )}
      </AppDialogContent>
    </Dialog>
  );
}
