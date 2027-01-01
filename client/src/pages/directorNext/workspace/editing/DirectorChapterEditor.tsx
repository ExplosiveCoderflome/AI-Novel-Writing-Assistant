import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Check, RotateCcw, ShieldCheck } from "lucide-react";
import type { SecondDraftProposalStatus } from "@ai-novel/shared/types/novel";
import { getDirectorWorkspaceChapter } from "@/api/directorNext";
import { getChapterEditorWorkspace } from "@/api/novel";
import { queryKeys } from "@/api/queryKeys";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import ChapterEditorShell from "@/pages/novels/components/chapterEditor/ChapterEditorShell";
import type { ChapterEditorShellProps } from "@/pages/novels/components/chapterEditor/chapterEditorTypes";
import { SafeChapterRewriteBox } from "../studio/SafeChapterRewriteBox";
import { ChapterModeSwitch } from "./ChapterModeSwitch";
import {
  resolveDirectorEditorLeaveAction,
  toEditorChapterFromWorkspaceProse,
  type DirectorEditorRevisionFocus,
  type DirectorEditorRevisionQueueItem,
} from "./directorChapterAdapter";
export type {
  DirectorEditorRevisionFocus,
  DirectorEditorRevisionQueueItem,
} from "./directorChapterAdapter";

export function DirectorChapterEditor({
  novelId,
  chapterId,
  presentation = "embedded",
  registerLeaveGuard,
  onClose,
  onSaved,
  onContentRefreshed,
  initialImpact,
  initialRevisionFocus,
  revisionQueue = [],
  revisionQueueIndex = 0,
  onSelectRevisionQueueIndex,
  onUpdateProposalStatus,
  onImpactApplied,
  hasDownstreamChapters,
  onHandoffToBookEdit,
  onHandoffToStoryBranching,
  onFullscreenChange,
  onSelectionTextChange,
}: {
  novelId: string;
  chapterId: string;
  presentation?: "embedded" | "fullscreen";
  registerLeaveGuard?: (guard: ((onConfirmLeave?: () => void) => boolean) | null) => void;
  onClose: () => void;
  onSaved: () => Promise<void>;
  /** Refresh chapter prose without marking the current revision focus as modified. */
  onContentRefreshed?: () => Promise<void>;
  initialImpact?: ChapterEditorShellProps["initialImpact"];
  initialRevisionFocus?: DirectorEditorRevisionFocus | null;
  revisionQueue?: DirectorEditorRevisionQueueItem[];
  revisionQueueIndex?: number;
  onSelectRevisionQueueIndex?: (nextIndex: number) => void;
  onUpdateProposalStatus?: (proposalId: string, status: SecondDraftProposalStatus) => Promise<void> | void;
  onImpactApplied?: () => void | Promise<void>;
  hasDownstreamChapters?: boolean;
  onHandoffToBookEdit?: (prompt: string) => void;
  onHandoffToStoryBranching?: (request: { forkAfterChapterOrder: number; authorQuestion: string }) => void;
  onFullscreenChange?: (isFullscreen: boolean) => void;
  onSelectionTextChange?: (text: string | null, occurrenceIndex?: number) => void;
}) {
  useUiTranslation("directorNext");
  const editingState = useRef({ isDirty: false, isBusy: false, hasCandidate: false });
  const safeRewriteState = useRef({ isBusy: false, hasPendingPreview: false, hasUndoReceipt: false });
  const discardDraftRef = useRef<(() => void) | null>(null);
  const [shellSession, setShellSession] = useState(0);
  const [isEditorDirty, setIsEditorDirty] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(presentation === "fullscreen");
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [pendingQueueIndex, setPendingQueueIndex] = useState<number | null>(null);
  const pendingLeaveActionRef = useRef<(() => void) | null>(null);
  const [updatingStatus, setUpdatingStatus] = useState(false);

  const resolveLeaveSnapshot = () => ({
    isDirty: editingState.current.isDirty || safeRewriteState.current.hasPendingPreview || safeRewriteState.current.hasUndoReceipt,
    isBusy: editingState.current.isBusy || safeRewriteState.current.isBusy,
    hasCandidate: editingState.current.hasCandidate || safeRewriteState.current.hasPendingPreview,
  });

  // Scoped single-chapter load: avoids fetching the entire novel on long-form books.
  const chapterQuery = useQuery({
    queryKey: ["directorWorkspaceChapter", novelId, chapterId],
    queryFn: () => getDirectorWorkspaceChapter(novelId, chapterId),
    refetchOnWindowFocus: false,
  });
  const forceRefreshWorkspaceRef = useRef(false);
  const workspaceQuery = useQuery({
    queryKey: queryKeys.novels.chapterEditorWorkspace(novelId, chapterId),
    queryFn: () => {
      const forceRefresh = forceRefreshWorkspaceRef.current;
      forceRefreshWorkspaceRef.current = false;
      return getChapterEditorWorkspace(novelId, chapterId, forceRefresh ? { forceRefresh: true } : undefined);
    },
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  const chapter = useMemo(() => {
    const prose = chapterQuery.data?.data;
    return prose ? toEditorChapterFromWorkspaceProse(novelId, prose) : undefined;
  }, [chapterQuery.data?.data, novelId]);

  const requestClose = useCallback(() => {
    const action = resolveDirectorEditorLeaveAction(resolveLeaveSnapshot());
    if (action === "blocked_busy") {
      toast.error(uiI18n.t("batchStageSummary.editorLeaveBusyNotice", { ns: "directorNext" }));
      return;
    }
    if (action === "confirm_leave") {
      setPendingQueueIndex(null);
      pendingLeaveActionRef.current = null;
      setConfirmLeave(true);
      return;
    }
    setConfirmLeave(false);
    setPendingQueueIndex(null);
    pendingLeaveActionRef.current = null;
    onClose();
  }, [onClose]);

  useEffect(() => {
    if (!registerLeaveGuard) return;
    registerLeaveGuard((onConfirmLeave?: () => void) => {
      const action = resolveDirectorEditorLeaveAction(resolveLeaveSnapshot());
      if (action === "blocked_busy") {
        toast.error(uiI18n.t("batchStageSummary.editorLeaveBusyNotice", { ns: "directorNext" }));
        return false;
      }
      if (action === "confirm_leave") {
        setPendingQueueIndex(null);
        pendingLeaveActionRef.current = onConfirmLeave ?? null;
        setConfirmLeave(true);
        return false;
      }
      setConfirmLeave(false);
      setPendingQueueIndex(null);
      pendingLeaveActionRef.current = null;
      return true;
    });
    return () => registerLeaveGuard(null);
  }, [registerLeaveGuard]);

  useEffect(() => {
    onFullscreenChange?.(isFullscreen);
    return () => onFullscreenChange?.(false);
  }, [isFullscreen, onFullscreenChange]);

  useEffect(() => {
    if (!isFullscreen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (presentation === "embedded") {
        event.preventDefault();
        event.stopPropagation();
        setIsFullscreen(false);
      } else {
        event.preventDefault();
        event.stopPropagation();
        requestClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [isFullscreen, presentation, requestClose]);

  function requestQueueNavigation(nextIndex: number) {
    if (!onSelectRevisionQueueIndex || nextIndex < 0 || nextIndex >= revisionQueue.length) return;
    const action = resolveDirectorEditorLeaveAction(resolveLeaveSnapshot());
    if (action === "blocked_busy") {
      toast.error(uiI18n.t("batchStageSummary.editorLeaveBusyNotice", { ns: "directorNext" }));
      return;
    }
    if (action === "confirm_leave") {
      pendingLeaveActionRef.current = null;
      setPendingQueueIndex(nextIndex);
      setConfirmLeave(true);
      return;
    }
    setConfirmLeave(false);
    setPendingQueueIndex(null);
    pendingLeaveActionRef.current = null;
    onSelectRevisionQueueIndex(nextIndex);
  }

  const handleSetProposalStatus = async (status: SecondDraftProposalStatus) => {
    if (!initialRevisionFocus?.proposalId || !onUpdateProposalStatus || updatingStatus) return;
    setUpdatingStatus(true);
    try {
      await onUpdateProposalStatus(initialRevisionFocus.proposalId, status);
    } finally {
      setUpdatingStatus(false);
    }
  };

  const showHandoffBar = Boolean(
    initialRevisionFocus
    && (initialRevisionFocus.proposalId || initialRevisionFocus.readerFeedback || initialRevisionFocus.keepFacts?.length || revisionQueue.length > 1),
  );

  const accessibleTitle = chapter
    ? uiI18n.t("editManuscriptChapterTitle", {
        ns: "directorNext",
        order: uiTextValue(chapter.order, "template"),
        title: uiTextValue(chapter.title, "template"),
      })
    : uiI18n.t("editManuscript", { ns: "directorNext" });

  return (
    <div
      data-unified-chapter-editor={isFullscreen ? "fullscreen" : "embedded"}
      role={isFullscreen ? "dialog" : undefined}
      aria-modal={isFullscreen ? true : undefined}
      aria-label={accessibleTitle}
      className={
        isFullscreen
          ? "fixed inset-0 z-[60] flex h-dvh w-screen flex-col overflow-hidden bg-background"
          : "flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background"
      }
    >
      {confirmLeave ? (
        <div
          role="alert"
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-sm text-amber-950 dark:text-amber-200"
        >
          <span>
            {pendingQueueIndex !== null
              ? uiI18n.t("readerStudio.handoff.confirmQueueSwitchMessage", { ns: "directorNext" })
              : uiI18n.t("batchStageSummary.editorConfirmLeaveMessage", { ns: "directorNext" })}
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setConfirmLeave(false);
                setPendingQueueIndex(null);
                pendingLeaveActionRef.current = null;
              }}
            >
              {uiI18n.t("continueEditingButton", { ns: "directorNext" })}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                const targetIndex = pendingQueueIndex;
                const pendingCallback = pendingLeaveActionRef.current;
                if (targetIndex !== null && editingState.current.isBusy) {
                  toast.error(uiI18n.t("batchStageSummary.editorLeaveBusyNotice", { ns: "directorNext" }));
                  return;
                }
                setConfirmLeave(false);
                setPendingQueueIndex(null);
                pendingLeaveActionRef.current = null;
                if (targetIndex !== null && onSelectRevisionQueueIndex) {
                  discardDraftRef.current?.();
                  editingState.current = { isDirty: false, isBusy: false, hasCandidate: false };
                  setIsEditorDirty(false);
                  setShellSession((session) => session + 1);
                  onSelectRevisionQueueIndex(targetIndex);
                } else if (pendingCallback) {
                  pendingCallback();
                } else {
                  onClose();
                }
              }}
            >
              {pendingQueueIndex !== null
                ? uiI18n.t("readerStudio.handoff.confirmQueueSwitchButton", { ns: "directorNext" })
                : uiI18n.t("batchStageSummary.editorConfirmLeaveButton", { ns: "directorNext" })}
            </Button>
          </div>
        </div>
      ) : null}

        {showHandoffBar && initialRevisionFocus ? (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border/60 bg-muted/25 px-4 py-2 text-xs">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {initialRevisionFocus.source ? (
                <span className="shrink-0 rounded bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                  {initialRevisionFocus.source === "independent_reader"
                    ? uiI18n.t("readerStudio.handoff.sourceReader", { ns: "directorNext" })
                    : initialRevisionFocus.source === "focused_review"
                      ? uiI18n.t("readerStudio.handoff.sourceFocusedReview", { ns: "directorNext" })
                      : uiI18n.t("readerStudio.handoff.sourceSecondDraft", { ns: "directorNext" })}
                </span>
              ) : null}
              {revisionQueue.length > 1 ? (
                <span className="shrink-0 tabular-nums text-muted-foreground">
                  {uiI18n.t("readerStudio.handoff.queuePosition", {
                    ns: "directorNext",
                    current: revisionQueueIndex + 1,
                    total: revisionQueue.length,
                  })}
                </span>
              ) : null}
              <span className="truncate font-medium text-foreground">{initialRevisionFocus.title}</span>
              {initialRevisionFocus.readerFeedback ? (
                <span className="truncate text-muted-foreground">
                  · {initialRevisionFocus.readerFeedback}
                </span>
              ) : null}
              {initialRevisionFocus.keepFacts?.length ? (
                <span className="truncate text-muted-foreground">
                  · {uiI18n.t("readerStudio.handoff.keepFactsInline", {
                    ns: "directorNext",
                    facts: initialRevisionFocus.keepFacts
                      .slice(0, 2)
                      .join(uiI18n.t("readerStudio.handoff.factListSeparator", { ns: "directorNext" })),
                  })}
                </span>
              ) : null}
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
              {revisionQueue.length > 1 && onSelectRevisionQueueIndex ? (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 gap-1 px-2 text-xs"
                    disabled={revisionQueueIndex <= 0}
                    onClick={() => requestQueueNavigation(revisionQueueIndex - 1)}
                  >
                    <ArrowLeft className="size-3" aria-hidden="true" />
                    <span>{uiI18n.t("readerStudio.handoff.prevIssue", { ns: "directorNext" })}</span>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 gap-1 px-2 text-xs"
                    disabled={revisionQueueIndex >= revisionQueue.length - 1}
                    onClick={() => requestQueueNavigation(revisionQueueIndex + 1)}
                  >
                    <span>{uiI18n.t("readerStudio.handoff.nextIssue", { ns: "directorNext" })}</span>
                    <ArrowRight className="size-3" aria-hidden="true" />
                  </Button>
                </>
              ) : null}
              {initialRevisionFocus.proposalId && onUpdateProposalStatus ? (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1 px-2 text-xs"
                    disabled={updatingStatus}
                    onClick={() => void handleSetProposalStatus("accepted")}
                  >
                    <Check className="size-3" aria-hidden="true" />
                    <span>{uiI18n.t("readerStudio.handoff.markResolved", { ns: "directorNext" })}</span>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 gap-1 px-2 text-xs text-amber-700 hover:bg-amber-500/10 dark:text-amber-300"
                    disabled={updatingStatus}
                    onClick={() => void handleSetProposalStatus("pending")}
                  >
                    <RotateCcw className="size-3" aria-hidden="true" />
                    <span>{uiI18n.t("readerStudio.handoff.markNeedsRevision", { ns: "directorNext" })}</span>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
                    disabled={updatingStatus}
                    onClick={() => void handleSetProposalStatus("confirmed_keep")}
                  >
                    <ShieldCheck className="size-3" aria-hidden="true" />
                    <span>{uiI18n.t("readerStudio.handoff.markConfirmedKeep", { ns: "directorNext" })}</span>
                  </Button>
                </>
              ) : null}
            </div>
          </div>
        ) : null}

        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {chapterQuery.isError ? (
            <div role="alert" className="space-y-3 p-6 text-sm">
              <p>{uiI18n.t("chapterLoadFailedMessage", { ns: "directorNext" })}</p>
              <div className="flex gap-2">
                <Button variant="outline" onClick={onClose}>
                  {uiI18n.t("batchStageSummary.editorBackToReading", { ns: "directorNext" })}
                </Button>
                <Button onClick={() => void chapterQuery.refetch()}>
                  {uiI18n.t("reloadChapterButton", { ns: "directorNext" })}
                </Button>
              </div>
            </div>
          ) : !chapter ? (
            <div className="flex items-center justify-between border-b border-border/60 px-4 py-2.5">
              <Button size="sm" variant="ghost" onClick={onClose}>
                {uiI18n.t("batchStageSummary.editorBackToReading", { ns: "directorNext" })}
              </Button>
              <p className="text-sm text-muted-foreground">
                {chapterQuery.isLoading
                  ? uiI18n.t("loadingChapterStatus", { ns: "directorNext" })
                  : uiI18n.t("chapterNotFoundMessage", { ns: "directorNext" })}
              </p>
              <span />
            </div>
          ) : (
            <ChapterEditorShell
              key={`${chapter.id}:${shellSession}`}
              discardDraftRef={discardDraftRef}
              novelId={novelId}
              chapter={chapter}
              headerExtra={
                <ChapterModeSwitch
                  mode="editing"
                  onSelectReading={requestClose}
                  showFullscreenToggle
                  isFullscreen={isFullscreen}
                  onToggleFullscreen={() => setIsFullscreen((current) => !current)}
                />
              }
              safeRewriteNode={
                <SafeChapterRewriteBox
                  novelId={novelId}
                  chapters={[]}
                  fixedChapter={{
                    id: chapter.id,
                    order: chapter.order,
                    title: chapter.title,
                  }}
                  compact
                  isEditorDirty={isEditorDirty}
                  onRewriteApplied={async () => {
                    await chapterQuery.refetch();
                    await onSaved();
                  }}
                  onRewriteUndone={async () => {
                    await chapterQuery.refetch();
                    await (onContentRefreshed ?? (() => chapterQuery.refetch()))();
                  }}
                  onLifecycleStateChange={(state) => {
                    safeRewriteState.current = state;
                  }}
                />
              }
              workspace={workspaceQuery.data?.data ?? null}
              workspaceStatus={workspaceQuery.isLoading ? "loading" : workspaceQuery.isError ? "error" : "ready"}
              externalLeaveGuard
              onChapterSaved={async () => {
                await chapterQuery.refetch();
                await onSaved();
              }}
              initialImpact={initialImpact}
              initialRevisionFocus={initialRevisionFocus}
              onImpactApplied={onImpactApplied}
              hasDownstreamChapters={hasDownstreamChapters}
              onHandoffToBookEdit={onHandoffToBookEdit}
              onHandoffToStoryBranching={onHandoffToStoryBranching}
              onEditingStateChange={(state) => {
                editingState.current = state;
                setIsEditorDirty(state.isDirty);
              }}
              onSelectionTextChange={onSelectionTextChange}
              onRefreshWorkspace={() => {
                forceRefreshWorkspaceRef.current = true;
                void workspaceQuery.refetch();
              }}
              isRefreshingWorkspace={workspaceQuery.isFetching}
            />
          )}
        </div>
    </div>
  );
}
