import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useEffect, useState, useRef, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { MessageSquareText, RotateCcw } from "lucide-react";
import type { FinalFinding, FinalReview } from "@ai-novel/shared/types/director/finalReview/contract";
import type { ManuscriptReviewTaskView } from "@ai-novel/shared/types/novel";
import { proseParagraphs } from "@ai-novel/shared/types/director/proseReview/discussion";
import { Dialog, AppDialogContent } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import {
  cancelNovelReviewTask,
  createNovelReviewTask,
  getNovelReviewTask,
  listNovelReviewTasks,
  pauseNovelReviewTask,
  recheckNovelReviewTaskAffected,
  resumeNovelReviewTask,
} from "@/api/novel";
import { ManuscriptReviewPanel } from "../studio/ManuscriptReviewPanel";
import { ReviewDiscussion } from "../editing/discussion/ReviewDiscussion";
import { applyReviewSuggestions } from "../editing/discussion/draft";
import { useReviewDraftSession } from "../editing/useReviewDraftSession";
import type { ReviewFindingResolutionStatus, SavedFindingResolution } from "../editing/reviewDraftStorage";
import {
  applyFindingResolutionsUndo,
  applyReviewUndoEntry,
  countChapterUndoEntries,
  createReviewUndoEntry,
  popChapterUndoEntry,
  pushReviewUndoEntry,
} from "../editing/reviewUndoHistory";
import { ReviewDraftStatusBanner } from "../editing/ReviewDraftStatusBanner";
import {
  buildFindingResolutionKey,
  collectFilterOptions,
  collectReviewFindings,
  filterReviewFindings,
  findRelatedCrossChapterFindings,
  groupParagraphAnnotations,
  popReviewJumpHistory,
  pushReviewJumpHistory,
  type FinalReviewFilterState,
  type FinalReviewFindingItem,
  type FinalReviewJumpTarget,
} from "./finalReviewAnnotations";
import {
  FinalReviewAnnotationsPanel,
  findingCategoryLabel,
  findingDispositionLabel,
} from "./FinalReviewAnnotationsPanel";
import { readFinalReview, readFinalDeliveryReadiness, inspectChapter, approveManuscript, downloadFinalManuscript } from "./api";
import { FinalDeliverySummaryPanel } from "./FinalDeliverySummaryPanel";
import { apiClient } from "@/api/client";
import { saveNovelExport } from "@/lib/novelExport";
import { extractFileName } from "@/api/novel/shared";

interface Props {
  novelId: string;
  onClose: () => void;
  onHandoffToBookEdit?: (prompt: string) => void;
}
export function FinalReviewDialog(props: Props) {
  useUiTranslation("directorNext");
  const query = useQuery({
    queryKey: ["director-final-review", props.novelId],
    queryFn: () => readFinalReview(props.novelId),
    gcTime: 0,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const readinessQuery = useQuery({
    queryKey: ["director-final-review-readiness", props.novelId],
    queryFn: () => readFinalDeliveryReadiness(props.novelId),
    enabled: query.isError,
    gcTime: 0,
    retry: false,
  });
  const downloadBackup = useMutation({
    mutationFn: async () => {
      const response = await apiClient.get<string>(
        `/novels/${encodeURIComponent(props.novelId)}/export-saved-draft`,
        { errorPresentation: "inline" },
      );
      return saveNovelExport({
        blob: new Blob([response.data], { type: "text/plain;charset=utf-8" }),
        fileName: extractFileName(response.headers["content-disposition"], "saved-draft.txt"),
      });
    },
  });
  if (query.data) return <ReviewEditor key={props.novelId} {...props} book={query.data} />;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <AppDialogContent title={uiI18n.t("finalReviewTitle", {ns: "directorNext"})} className="lg:max-w-3xl">
        {query.isError ? (
          <div className="space-y-3">
            <p role="alert" className="text-sm text-destructive">{query.error.message}</p>
            {readinessQuery.data ? (
              <FinalDeliverySummaryPanel
                summary={readinessQuery.data}
                onDownloadSavedDraftBackup={() => downloadBackup.mutate()}
              />
            ) : null}
            <Button variant="outline" onClick={() => { void query.refetch(); void readinessQuery.refetch(); }}>
              {uiI18n.t("finalReviewReload", {ns: "directorNext"})}
            </Button>
          </div>
        ) : (
          <p role="status">{uiI18n.t("finalReviewLoading", {ns: "directorNext"})}</p>
        )}
      </AppDialogContent>
    </Dialog>
  );
}
function ReviewEditor({ novelId, onClose, onHandoffToBookEdit, book: loaded }: Props & { book: FinalReview }) {
  useUiTranslation("directorNext");
  const [book] = useState(loaded);
  const [mode, setMode] = useState<"final" | "focused">("final");
  const [bgTask, setBgTask] = useState<ManuscriptReviewTaskView | null>(null);
  const cache = useQueryClient();
  const chapterBaselines = useMemo(
    () =>
      book.chapters.map((c) => ({
        id: c.id,
        order: c.order,
        title: c.title,
        sourceHash: c.sourceHash,
        fields: proseParagraphs(c.content).fields,
      })),
    [book],
  );
  const proseSectionRef = useRef<HTMLElement>(null);
  const {
    selected, setSelected, drafts, setDrafts, messages, setMessages, setRestoredChapterIds,
    undoStack, setUndoStack, saveState, setSaveState, persistDraftNow, endSession,
    pending, hasConflicts, chapterInConflict, banner,
    focus, setFocus, confirmed, setConfirmed, findingResolutions, setFindingResolutions,
  } = useReviewDraftSession({
    novelId, chapters: chapterBaselines, pane: proseSectionRef,
    scope: "final_review", confirmedVersion: book.confirmedVersion,
    firstChapterId: book.chapters.find((c) => c.findings?.length)?.id ?? book.chapters[0].id,
  });
  const [reports, setReports] = useState<Record<string, FinalFinding[] | null>>(() =>
    Object.fromEntries(book.chapters.map((c) => [c.id, c.findings])),
  );
  const chapter = book.chapters.find((c) => c.id === selected)!;
  const report = reports[selected],
    finding = typeof focus === "number" && report?.[focus] ? focus : "all";
  const form = useMemo(() => proseParagraphs(chapter.content), [chapter.content]);
  const [filters, setFilters] = useState<FinalReviewFilterState>({
    scope: "chapter",
    category: "all",
    characterName: "all",
    status: "all",
  });
  const [jumpHistory, setJumpHistory] = useState<FinalReviewJumpTarget[]>([]);
  const [highlightedParagraphKey, setHighlightedParagraphKey] = useState<string | null>(null);
  const [discard, setDiscard] = useState(false);
  const [checking, setChecking] = useState<number | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const syncTaskFindingsIntoReports = (task: ManuscriptReviewTaskView) => {
    setReports((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const ch of task.chapters) {
        if (ch.status === "checked" && ch.result?.kind === "final_review" && next[ch.chapterId] === null) {
          next[ch.chapterId] = ch.result.findings;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  };

  useEffect(() => {
    if (book.confirmedVersion) return;
    let active = true;
    listNovelReviewTasks(novelId, { kind: "final_review", limit: 1 })
      .then((res) => {
        if (!active || !res.data?.[0]) return;
        const latest = res.data[0];
        if (latest.manuscriptVersion === book.version && latest.status !== "cancelled") {
          setBgTask(latest);
          syncTaskFindingsIntoReports(latest);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [book.confirmedVersion, book.version, novelId]);

  useEffect(() => {
    if (!bgTask || (bgTask.status !== "running" && bgTask.status !== "queued")) return;
    const timer = window.setInterval(() => {
      void getNovelReviewTask(novelId, bgTask.id)
        .then((res) => {
          if (!mounted.current || !res.data) return;
          setBgTask(res.data);
          syncTaskFindingsIntoReports(res.data);
        })
        .catch(() => undefined);
    }, 2000);
    return () => window.clearInterval(timer);
  }, [bgTask?.id, bgTask?.status, novelId]);

  const draft = drafts[selected] ?? form.fields;
  const issueKey = JSON.stringify([selected, finding]);
  const edits = useMemo(
    () =>
      book.chapters.flatMap((c) => {
        if (!drafts[c.id]) return [];
        const content = proseParagraphs(c.content).render(drafts[c.id]);
        return content === c.content ? [] : [{ chapterId: c.id, content }];
      }),
    [book, drafts],
  );
  const checked = Object.values(reports).filter(Boolean).length,
    complete = checked === book.chapters.length;
  const scan = useMutation({
    mutationFn: async () => {
      try {
        try {
          const started = bgTask && (bgTask.status === "paused" || bgTask.status === "failed")
            ? await resumeNovelReviewTask(novelId, bgTask.id)
            : await createNovelReviewTask(novelId, { kind: "final_review", sourcePage: "final_review" });
          if (started.data) {
            setBgTask(started.data);
            syncTaskFindingsIntoReports(started.data);
            return;
          }
        } catch {
          // Fallback to sequential chapter inspection if background task API is unavailable.
        }
        for (const c of book.chapters) {
          if (!mounted.current) break;
          if (reports[c.id] !== null) continue;
          setChecking(c.order);
          const findings = await inspectChapter(novelId, c);
          if (!mounted.current) break;
          setReports((prev) => ({ ...prev, [c.id]: findings }));
        }
      } finally {
        if (mounted.current) setChecking(null);
      }
    },
  });
  const download = useMutation({
    mutationFn: async () => {
      let version = confirmed;
      if (!version) {
        if (hasConflicts) throw new Error(uiI18n.t("reviewDraft.resolveBeforeConfirm", { ns: "directorNext" }));
        const receipt = await approveManuscript(novelId, { version: book.version, edits });
        version = receipt.confirmedVersion;
        setConfirmed(version);
        setUndoStack([]);
        setFindingResolutions({});
        endSession();
        void cache.invalidateQueries({ queryKey: ["directorBookWorkspace", novelId] });
      }
      return downloadFinalManuscript(novelId, version);
    },
    onSuccess: result => { if (result !== "cancelled") onClose(); },
  });
  const busy = download.isPending;
  function close() {
    if (busy) return;
    if (!confirmed && pending) {
      if (saveState.status === "saving") {
        const result = persistDraftNow();
        if (result.ok) {
          onClose();
          return;
        }
        setSaveState({ status: "error", ...result });
        setDiscard(true);
        return;
      }
      if (saveState.status !== "saved") {
        setDiscard(true);
        return;
      }
    }
    onClose();
  }
  const otherIssues = book.chapters.filter((c) => c.id !== selected && reports[c.id]?.length);
  const nextIssue = otherIssues.find((c) => c.order > chapter.order) ?? otherIssues[0];
  const issueCount = Object.values(reports).reduce((count, items) => count + (items?.length ?? 0), 0);
  const allFindingItems = useMemo(
    () => collectReviewFindings(book.chapters, reports, drafts, findingResolutions),
    [book.chapters, drafts, findingResolutions, reports],
  );
  const filterOptions = useMemo(
    () => collectFilterOptions(allFindingItems),
    [allFindingItems],
  );
  const filteredFindings = useMemo(
    () => filterReviewFindings(allFindingItems, selected, filters),
    [allFindingItems, filters, selected],
  );
  const paragraphAnnotations = useMemo(
    () => groupParagraphAnnotations(allFindingItems, selected),
    [allFindingItems, selected],
  );
  const currentFindingItem = useMemo(
    () => (
      typeof finding === "number"
        ? allFindingItems.find((item) => item.chapterId === selected && item.findingIndex === finding) ?? null
        : null
    ),
    [allFindingItems, finding, selected],
  );
  const relatedCrossChapter = useMemo(
    () => findRelatedCrossChapterFindings(allFindingItems, currentFindingItem),
    [allFindingItems, currentFindingItem],
  );
  const chapterUndoCount = countChapterUndoEntries(undoStack, selected);
  const previousJumpTarget = jumpHistory.length > 0 ? jumpHistory[jumpHistory.length - 1] : null;

  useEffect(() => {
    if (!highlightedParagraphKey) return;
    const element = proseSectionRef.current?.querySelector<HTMLElement>(
      `[data-paragraph-key="${highlightedParagraphKey}"]`,
    );
    element?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [highlightedParagraphKey, selected]);

  function scrollToParagraphKey(paragraphKey: string) {
    setHighlightedParagraphKey(paragraphKey);
    const element = proseSectionRef.current?.querySelector<HTMLElement>(`[data-paragraph-key="${paragraphKey}"]`);
    element?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  function handleSelectFinding(
    item: FinalReviewFindingItem,
    options?: { recordHistory?: boolean },
  ) {
    if (options?.recordHistory && (item.chapterId !== selected || item.findingIndex !== finding)) {
      setJumpHistory((prev) => pushReviewJumpHistory(prev, {
        chapterId: chapter.id,
        chapterOrder: chapter.order,
        chapterTitle: chapter.title,
        findingIndex: finding,
      }));
    }
    if (item.chapterId !== selected) {
      setSelected(item.chapterId);
    }
    setFocus(item.findingIndex);
    setHighlightedParagraphKey(item.paragraphKey);
    if (item.chapterId === selected) {
      const element = proseSectionRef.current?.querySelector<HTMLElement>(`[data-paragraph-key="${item.paragraphKey}"]`);
      element?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }

  function handleReturnPreviousJump() {
    const popped = popReviewJumpHistory(jumpHistory);
    setJumpHistory(popped.nextHistory);
    if (!popped.target) return;
    setSelected(popped.target.chapterId);
    setFocus(popped.target.findingIndex);
    setHighlightedParagraphKey(null);
  }

  function handleSetFindingDisposition(
    item: FinalReviewFindingItem,
    next: ReviewFindingResolutionStatus | "open",
  ) {
    setFindingResolutions((prev) => {
      const copy = { ...prev };
      if (next === "open") {
        delete copy[item.key];
      } else {
        copy[item.key] = {
          status: next,
          updatedAt: new Date().toISOString(),
          sourceHash: item.sourceHash,
        };
      }
      return copy;
    });
  }

  function handleUndoLastStep() {
    const popped = popChapterUndoEntry(undoStack, selected);
    if (!popped.entry) return;
    setUndoStack(popped.nextStack);
    setRestoredChapterIds([]);
    setDrafts((prev) => {
      const restored = applyReviewUndoEntry(prev[selected], form.fields, popped.entry!);
      const nextDrafts = { ...prev };
      if (restored) {
        nextDrafts[selected] = restored;
      } else {
        delete nextDrafts[selected];
      }
      return nextDrafts;
    });
    if (popped.entry.previousFindingResolutions) {
      setFindingResolutions((prev) =>
        applyFindingResolutionsUndo(prev, popped.entry!.previousFindingResolutions),
      );
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <AppDialogContent
        title={uiI18n.t("finalReviewTitle", {ns: "directorNext"})}
        description={
          confirmed
            ? uiI18n.t("finalReviewDownloadHint", {ns: "directorNext"})
            : uiI18n.t("finalReviewGuidance", {ns: "directorNext"})
        }
        className="lg:h-[min(50rem,90dvh)] lg:max-w-6xl"
        bodyClassName={mode === "focused" ? "overflow-y-auto" : "grid gap-6 lg:grid-cols-2 lg:overflow-hidden"}
        footer={
          <>
            {discard ? (
              <>
                <p className="mr-auto text-sm">{uiI18n.t("finalReviewDiscardQuestion", {ns: "directorNext"})}</p>
                <Button variant="ghost" onClick={() => setDiscard(false)}>{uiI18n.t("finalReviewContinue", {ns: "directorNext"})}</Button>
                <Button variant="outline" onClick={() => { endSession(); onClose(); }}>{uiI18n.t("finalReviewDiscardClose", {ns: "directorNext"})}</Button>
              </>
            ) : (
              <>
                <div className="mr-auto inline-flex rounded-md bg-muted/50 p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setMode("final")}
                    className={`rounded px-2.5 py-1 font-medium transition-colors ${mode === "final" ? "bg-background text-foreground" : "text-muted-foreground hover:text-foreground"}`}
                  >
                    {uiI18n.t("readerStudio.manuscriptReview.modeFinalChecks", { ns: "directorNext" })}
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode("focused")}
                    className={`rounded px-2.5 py-1 font-medium transition-colors ${mode === "focused" ? "bg-background text-foreground" : "text-muted-foreground hover:text-foreground"}`}
                  >
                    {uiI18n.t("readerStudio.manuscriptReview.modeFocusedAndCheckup", { ns: "directorNext" })}
                  </button>
                </div>
                <Button variant="ghost" onClick={close} disabled={busy}>{uiI18n.t("finalReviewBack", {ns: "directorNext"})}</Button>
                {confirmed && book.confirmedVersion === confirmed && (
                  <Button variant="outline" disabled={busy} onClick={() => setConfirmed(null)}>{uiI18n.t("finalReviewContinueManuscript", {ns: "directorNext"})}</Button>
                )}
                {mode === "final" && (confirmed || complete ? (
                  <Button disabled={busy || hasConflicts} onClick={() => download.mutate()}>
                    {busy ? uiI18n.t("finalReviewPreparingExport", {ns: "directorNext"}) : confirmed ? uiI18n.t("finalReviewDownloadConfirmed", {ns: "directorNext"}) : uiI18n.t("finalReviewConfirmExport", {ns: "directorNext"})}
                  </Button>
                ) : (
                  <Button disabled={scan.isPending || bgTask?.status === "running"} onClick={() => scan.mutate()}>
                    {scan.isPending || bgTask?.status === "running" ? uiI18n.t("finalReviewScanning", {ns: "directorNext"}) : checked || scan.isError ? uiI18n.t("finalReviewScanRemaining", {ns: "directorNext"}) : uiI18n.t("finalReviewStartScan", {ns: "directorNext"})}
                  </Button>
                ))}
              </>
            )}
          </>
        }
      >
        {mode === "focused" ? (
          <ManuscriptReviewPanel
            novelId={novelId}
            sourcePage="final_review"
            currentChapterOrder={chapter.order}
            onDiscussChapter={(order) => {
              const target = book.chapters.find((c) => c.order === order);
              if (target) setSelected(target.id);
              setMode("final");
            }}
            onHandoffToBookEdit={onHandoffToBookEdit ? (prompt) => {
              onHandoffToBookEdit(prompt);
              onClose();
            } : undefined}
          />
        ) : (<>
        <section ref={proseSectionRef} className="min-w-0 space-y-4 lg:overflow-y-auto lg:pr-3">
          {!confirmed && bgTask && bgTask.status !== "completed" ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/40 px-3 py-2 text-xs">
              <span className="text-muted-foreground">
                {uiI18n.t("readerStudio.manuscriptReview.finalTaskBanner", { ns: "directorNext" })} · {bgTask.coverage.checkedCount}/{bgTask.coverage.targetChapters}
                {bgTask.status === "paused" ? ` · ${uiI18n.t("readerStudio.manuscriptReview.finalTaskPausedHint", { ns: "directorNext" })}` : ""}
              </span>
              <div className="flex items-center gap-1.5">
                {bgTask.status === "running" ? (
                  <Button size="sm" variant="outline" className="h-6 px-2 text-xs" onClick={() => void pauseNovelReviewTask(novelId, bgTask.id).then((r) => r.data && setBgTask(r.data))}>
                    {uiI18n.t("readerStudio.manuscriptReview.pauseAction", { ns: "directorNext" })}
                  </Button>
                ) : null}
                {bgTask.status === "paused" || bgTask.status === "failed" ? (
                  <Button size="sm" variant="outline" className="h-6 px-2 text-xs" onClick={() => void resumeNovelReviewTask(novelId, bgTask.id).then((r) => r.data && setBgTask(r.data))}>
                    {uiI18n.t("readerStudio.manuscriptReview.resumeAction", { ns: "directorNext" })}
                  </Button>
                ) : null}
                {bgTask.coverage.staleCount > 0 || bgTask.coverage.failedCount > 0 ? (
                  <Button size="sm" variant="outline" className="h-6 px-2 text-xs" onClick={() => void recheckNovelReviewTaskAffected(novelId, bgTask.id).then((r) => r.data && setBgTask(r.data))}>
                    {uiI18n.t("readerStudio.manuscriptReview.recheckAffectedAction", { ns: "directorNext" })}
                  </Button>
                ) : null}
                {bgTask.status !== "cancelled" ? (
                  <Button size="sm" variant="ghost" className="h-6 px-2 text-xs text-muted-foreground" onClick={() => void cancelNovelReviewTask(novelId, bgTask.id).then(() => setBgTask(null))}>
                    {uiI18n.t("readerStudio.manuscriptReview.cancelAction", { ns: "directorNext" })}
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}
          {!confirmed ? (
            <ReviewDraftStatusBanner {...banner} disabled={busy || discard} />
          ) : null}
          {book.deliverySummary ? (
            <FinalDeliverySummaryPanel
              summary={book.deliverySummary}
              onSelectChapterId={(chapterId) => {
                setSelected(chapterId);
                setFocus(0);
                setHighlightedParagraphKey(null);
              }}
            />
          ) : null}
          <p role="status" className="text-sm text-muted-foreground">
            {confirmed
              ? uiI18n.t("finalReviewTotal", {ns: "directorNext", length: uiTextValue((book.chapters.length), "template")})
              : uiI18n.t("finalReviewProgress", {ns: "directorNext", checked: uiTextValue((checked), "template"), length: uiTextValue((book.chapters.length), "template"), issueCount: uiTextValue((issueCount), "template")})}
            {checking !== null && (" " + uiI18n.t("finalReviewReadingChapter", {ns: "directorNext", checking: uiTextValue((checking), "template")}))}
          </p>
          {scan.isError && (
            <p role="alert" className="text-sm text-destructive">
              {scan.error.message}
            </p>
          )}
          {download.isError && (
            <p role="alert" className="text-sm text-destructive">
              {download.error.message}
            </p>
          )}
          <div className="grid gap-1 text-sm">
            <span>{uiI18n.t("finalReviewSelectChapter", {ns: "directorNext"})}</span>
            <Select
              size="md"
              aria-label={uiI18n.t("finalReviewSelectChapter", {ns: "directorNext"})}
              disabled={busy}
              value={selected}
              onValueChange={(next) => {
                setSelected(next);
                setFocus(0);
                setHighlightedParagraphKey(null);
              }}
              options={book.chapters.map((c) => ({
                value: c.id,
                label: (
                  <UiText
                    namespace="directorNext"
                    messageKey="finalReviewChapterOption"
                    values={{
                      order: c.order,
                      title: c.title,
                      value3: confirmed
                        ? ""
                        : reports[c.id] === null
                          ? (" " + uiI18n.t("finalReviewChapterPending", {ns: "directorNext"}))
                          : reports[c.id]?.length
                            ? (" " + uiI18n.t("finalReviewChapterIssues", {ns: "directorNext", length: uiTextValue((reports[c.id]?.length), "template")}))
                            : (" " + uiI18n.t("finalReviewChapterClear", {ns: "directorNext"})),
                    }}
                  />
                ),
              }))}
            />
          </div>
          {nextIssue && !confirmed && (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => {
                setSelected(nextIssue.id);
                setFocus(0);
                setHighlightedParagraphKey(null);
              }}
            ><UiText namespace="directorNext" messageKey="finalReviewNextIssues" values={{order: (nextIssue.order)}} /></Button>
          )}
          {!confirmed && (report !== null || (filters.scope === "all_chapters" && allFindingItems.length > 0)) ? (
            <FinalReviewAnnotationsPanel
              selectedChapterId={selected}
              focusedFindingIndex={finding}
              totalIssueCount={allFindingItems.length}
              filteredItems={filteredFindings}
              availableCategories={filterOptions.categories}
              availableCharacters={filterOptions.characterNames}
              filters={filters}
              relatedCrossChapter={relatedCrossChapter}
              previousJumpTarget={previousJumpTarget}
              disabled={busy}
              onFiltersChange={setFilters}
              onSelectFinding={handleSelectFinding}
              onJumpToParagraph={scrollToParagraphKey}
              onSetDisposition={handleSetFindingDisposition}
              onReturnPreviousJump={handleReturnPreviousJump}
            />
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <h3 className="font-medium">
              <UiText
                namespace="directorNext"
                messageKey="finalReviewChapterHeading"
                values={{ order: chapter.order, title: chapter.title }}
              />
            </h3>
            {!confirmed && chapterUndoCount > 0 ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 px-2.5 text-xs"
                disabled={busy}
                onClick={handleUndoLastStep}
              >
                <RotateCcw className="mr-1 size-3" aria-hidden="true" />
                {uiI18n.t("finalReviewUndoLastStep", {
                  ns: "directorNext",
                  length: chapterUndoCount,
                })}
              </Button>
            ) : null}
          </div>
          {Object.entries(draft).map(([key, value]) => {
            const notes = !confirmed ? (paragraphAnnotations[key] ?? []) : [];
            const isHighlighted = highlightedParagraphKey === key
              || (currentFindingItem?.paragraphKey === key);
            return (
              <div
                key={key}
                data-paragraph-key={key}
                className={`space-y-1.5 transition-colors ${
                  isHighlighted ? "rounded-md bg-primary/[0.08] px-2.5 py-2 -mx-2.5" : ""
                }`}
              >
                <p className="whitespace-pre-wrap break-words leading-8">{value}</p>
                {notes.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5" data-margin-annotations={key}>
                    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                      <MessageSquareText className="size-3" aria-hidden="true" />
                      <span>{uiI18n.t("discussionParagraphLabel", { ns: "directorNext", paragraph: key })}</span>
                      <span>·</span>
                      <span>
                        {uiI18n.t("finalReviewMarginAnnotationCount", {
                          ns: "directorNext",
                          length: notes.length,
                        })}
                      </span>
                    </span>
                    {notes.map((note) => {
                      const active = note.findingIndex === finding;
                      return (
                        <button
                          key={note.key}
                          type="button"
                          disabled={busy}
                          onClick={() => handleSelectFinding(note)}
                          className={`inline-flex max-w-full items-center gap-1 rounded-md px-2 py-0.5 text-left text-xs transition-colors ${
                            active
                              ? "bg-primary text-primary-foreground"
                              : note.isResolved
                                ? "bg-muted/45 text-muted-foreground hover:bg-muted"
                                : "bg-warning/15 text-foreground hover:bg-warning/25"
                          }`}
                        >
                          <span className="shrink-0 font-medium">{findingCategoryLabel(note.category)}</span>
                          <span className="truncate">{note.finding.problem}</span>
                          {note.disposition !== "open" ? (
                            <span className="shrink-0 opacity-80">· {findingDispositionLabel(note.disposition)}</span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                ) : null}
                {value !== form.fields[key] && !confirmed && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onClick={() => {
                      setRestoredChapterIds([]);
                      const currentChapterDraft = drafts[selected] ?? form.fields;
                      const nextChapterDraft = { ...currentChapterDraft, [key]: form.fields[key] };
                      const previousResolutions: Record<string, SavedFindingResolution | null> = {};
                      const keysToReopen: string[] = [];
                      if (report) {
                        for (let idx = 0; idx < report.length; idx += 1) {
                          if (String(report[idx].paragraph) !== key) continue;
                          const resolutionKey = buildFindingResolutionKey(selected, idx);
                          const existingResolution = findingResolutions[resolutionKey];
                          if (existingResolution?.status === "accepted") {
                            previousResolutions[resolutionKey] = existingResolution;
                            keysToReopen.push(resolutionKey);
                          }
                        }
                      }
                      const undoEntry = createReviewUndoEntry({
                        chapterId: selected,
                        currentFields: currentChapterDraft,
                        nextFields: nextChapterDraft,
                        kind: "undo_paragraph",
                        ...(keysToReopen.length > 0 ? { previousFindingResolutions: previousResolutions } : {}),
                      });
                      setUndoStack((prev) => pushReviewUndoEntry(prev, undoEntry));
                      setDrafts((prev) => ({ ...prev, [selected]: nextChapterDraft }));
                      if (keysToReopen.length > 0) {
                        setFindingResolutions((prev) => {
                          const updated = { ...prev };
                          for (const resolutionKey of keysToReopen) {
                            delete updated[resolutionKey];
                          }
                          return updated;
                        });
                      }
                    }}
                  ><UiText namespace="directorNext" messageKey="finalReviewUndoParagraph" values={{key: (key)}} /></Button>
                )}
              </div>
            );
          })}
        </section>
        {report && !confirmed ? (
          <ReviewDiscussion
            key={issueKey}
            novelId={novelId}
            scope={{ type: "final_review", sourceHash: chapter.sourceHash, finding }}
            subject={{ id: selected, title: `第 ${chapter.order} 章 · ${chapter.title}` }}
            fieldLabels={form.labels}
            base={form.fields}
            draft={draft}
            disabled={busy || discard || chapterInConflict}
            message={messages[issueKey] ?? ""}
            onMessage={(value) => {
              setRestoredChapterIds([]);
              setMessages((prev) => ({ ...prev, [issueKey]: value }));
            }}
            onAccept={(changes) => {
              if (chapterInConflict) return;
              setRestoredChapterIds([]);
              const currentChapterDraft = drafts[selected] ?? form.fields;
              const nextChapterDraft = applyReviewSuggestions(currentChapterDraft, form.fields, changes);
              const touchedFields = new Set(changes.map((item) => item.field));
              const previousResolutions: Record<string, SavedFindingResolution | null> = {};
              const nextAcceptedKeys: string[] = [];
              if (typeof finding === "number" && report?.[finding]) {
                const targetParagraphKey = String(report[finding].paragraph);
                if (touchedFields.has(targetParagraphKey)) {
                  const key = buildFindingResolutionKey(selected, finding);
                  previousResolutions[key] = findingResolutions[key] ?? null;
                  nextAcceptedKeys.push(key);
                }
              }
              const undoEntry = createReviewUndoEntry({
                chapterId: selected,
                currentFields: currentChapterDraft,
                nextFields: nextChapterDraft,
                kind: "accept_suggestions",
                ...(nextAcceptedKeys.length > 0 ? { previousFindingResolutions: previousResolutions } : {}),
              });
              setUndoStack((prev) => pushReviewUndoEntry(prev, undoEntry));
              setDrafts((prev) => ({
                ...prev,
                [selected]: nextChapterDraft,
              }));
              if (nextAcceptedKeys.length > 0) {
                const now = new Date().toISOString();
                setFindingResolutions((prev) => {
                  const updated = { ...prev };
                  for (const key of nextAcceptedKeys) {
                    updated[key] = {
                      status: "accepted",
                      updatedAt: now,
                      sourceHash: chapter.sourceHash,
                    };
                  }
                  return updated;
                });
              }
            }}
          />
        ) : !confirmed ? (
          <p className="text-sm text-muted-foreground">{uiI18n.t("finalReviewDiscussAfterScan", {ns: "directorNext"})}</p>
        ) : null}
        </>)}
      </AppDialogContent>
    </Dialog>
  );
}
