import { memo, useCallback, useEffect, useRef, useState } from "react";
import type { ApiHttpError } from "@/api/client";
import type { WriteGuardSummary } from "@ai-novel/shared/types/writeGuard";
import { WriteGuardSummaryNotice } from "@/components/common/WriteGuardSummaryNotice";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ChevronDown, ChevronRight, Clock, Sparkles, Trash2, X } from "lucide-react";
import type {
  BookEditProseReviewItem,
  BookEditSuggestedAction,
  BookEditTurn,
  BookEditWrittenChapterImpact,
} from "@ai-novel/shared/types/director/bookEditAgent";
import { getAssistantVisionCapability } from "@/api/assistantSessions";
import {
  applyBookEditPlan,
  bookEditAgentTurnStreamUrl,
  cancelQueuedBookEditBatchApi,
  getBookEditAgentState,
  interruptBookEditAgentTurn,
  prepareBookEditProseReviewApi,
  removeBookSteeringDirectiveApi,
  sendBookEditAgentMessage,
  toggleBookSteeringDirectiveApi,
} from "@/api/directorBookEditAgent";
import MarkdownViewer from "@/components/common/MarkdownViewer";
import { AgentThinking } from "@/components/agentConversation/AgentThinking";
import { AssistantAttachmentBar } from "@/components/agentConversation/AssistantAttachmentBar";
import { AssistantContextPanel } from "@/components/agentConversation/AssistantContextPanel";
import { AssistantSessionBar } from "@/components/agentConversation/AssistantSessionBar";
import { AssistantTurnAttachments } from "@/components/agentConversation/AssistantTurnAttachments";
import { useAssistantAttachments } from "@/components/agentConversation/useAssistantAttachments";
import { useAgentReplyPreview } from "@/components/agentConversation/useAgentReplyPreview";
import { Button } from "@/components/ui/button";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { queryKeys } from "@/api/queryKeys";
import { useLLMStore } from "@/store/llmStore";
import { BookEditComposer } from "./BookEditComposer";
import { BookEditPlanCard } from "./BookEditPlanCard";
import { BookAssistantContextActions, type AssistantStudioQuickTab } from "./BookAssistantContextActions";
import type { WorkspaceFocusContext } from "../workspaceFocus";
import {
  DEFAULT_BOOK_EDIT_DRAWER_FALLBACK_WIDTH,
  clampBookEditDrawerWidth,
  readSavedBookEditDrawerWidth,
  saveBookEditDrawerWidth,
} from "../batchSummary/drawerLayout";

const REASONING_STORAGE_KEY = "director-book-edit-reasoning-enabled";
const DEFAULT_VISIBLE_TURNS = 10;
const LOAD_MORE_TURNS_STEP = 15;

interface BookEditTurnItemProps {
  turn: BookEditTurn;
  isLatestTurn: boolean;
  livePreview: ReturnType<typeof useAgentReplyPreview> | null;
  editBlockedReason: string | null;
  replanPlanId?: string;
  restrictToReplan?: boolean;
  applying: boolean;
  preparingProseReview: boolean;
  runningSuggestedAction: boolean;
  onApply: (
    turnId: string,
    operationIds: string[],
    mode: "immediate" | "queue_if_busy",
    allowMissingDependencies?: boolean,
  ) => void;
  onInspectChapter?: (chapterId: string) => void;
  onStartProseReview?: (impacts: BookEditWrittenChapterImpact[]) => void;
  onRunSuggestedAction?: (action: BookEditSuggestedAction) => void;
  canUseSuggestedAction?: (action: BookEditSuggestedAction) => boolean;
}

const BookEditTurnItem = memo(function BookEditTurnItem({
  turn,
  isLatestTurn,
  livePreview,
  editBlockedReason,
  replanPlanId,
  restrictToReplan,
  applying,
  preparingProseReview,
  runningSuggestedAction,
  onApply,
  onInspectChapter,
  onStartProseReview,
  onRunSuggestedAction,
  canUseSuggestedAction,
}: BookEditTurnItemProps) {
  return (
    <div className="space-y-3 [content-visibility:auto] [contain-intrinsic-size:auto_180px]">
      <div className="flex flex-col items-end">
        <AssistantTurnAttachments attachments={turn.attachments} />
        <div className="max-w-[84%] rounded-2xl rounded-tr-sm bg-primary/10 px-4 py-2.5 text-[13.5px] leading-6 text-foreground">
          <p className="whitespace-pre-wrap">{turn.requestText}</p>
        </div>
      </div>
      <div className="space-y-1.5">
        <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
          <Sparkles className="size-3 text-primary" aria-hidden="true" />
          <span>{uiI18n.t("bookEditAgentTitle", { ns: "directorNext" })}</span>
        </div>
        {turn.status === "running" ? (
          <div className="space-y-2">
            <AgentThinking steps={livePreview?.thinking} running />
            {livePreview?.text ? (
              <div className="text-[13.5px] leading-6 text-foreground [&_.markdown-body]:text-[13.5px] [&_.markdown-body]:leading-6">
                <MarkdownViewer content={livePreview.text} />
                <span className="ml-1 inline-block h-3.5 w-1.5 animate-pulse rounded-xs bg-primary/60 align-middle" aria-hidden="true" />
              </div>
            ) : (
              <p role="status" className="animate-pulse text-xs text-muted-foreground">
                {livePreview?.stage || uiI18n.t("bookEditThinking", { ns: "directorNext" })}
              </p>
            )}
          </div>
        ) : turn.replyText ? (
          <div className="text-[13.5px] leading-6 text-foreground [&_.markdown-body]:text-[13.5px] [&_.markdown-body]:leading-6">
            <MarkdownViewer content={turn.replyText} />
          </div>
        ) : null}
        {turn.status === "completed" && turn.plan ? (
          <BookEditPlanCard
            turnId={turn.id}
            plan={turn.plan}
            editBlockedReason={editBlockedReason}
            replanPlanId={replanPlanId}
            restrictToReplan={restrictToReplan}
            defaultCollapsedWhenApplied={!isLatestTurn}
            applying={applying}
            preparingProseReview={preparingProseReview}
            runningSuggestedAction={runningSuggestedAction}
            onApply={onApply}
            onInspectChapter={onInspectChapter}
            onStartProseReview={onStartProseReview}
            onRunSuggestedAction={onRunSuggestedAction}
            canUseSuggestedAction={canUseSuggestedAction}
          />
        ) : null}
      </div>
    </div>
  );
});

function readSavedReasoningEnabled(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const raw = window.localStorage.getItem(REASONING_STORAGE_KEY);
    if (raw === "false") return false;
    return true;
  } catch {
    return true;
  }
}

function randomRequestId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), byte => byte.toString(16).padStart(2, "0")).join("");
}

export function BookEditAgentDrawer({
  novelId,
  novelTitle,
  focusContext,
  replanPlanId,
  restrictToReplan,
  prefillRequest,
  open,
  onClose,
  suppressEscapeClose = false,
  onInspectChapter,
  onInspectChapterSelection,
  onOpenChapterReader,
  onOpenStudioTab,
  onClearSelection,
  onStartProseReview,
  onRunSuggestedAction,
  canUseSuggestedAction,
  onDrawerElementChange,
  onLiveWidthChange,
  onLiveResizingChange,
}: {
  novelId: string;
  novelTitle?: string;
  focusContext?: WorkspaceFocusContext | null;
  replanPlanId?: string;
  restrictToReplan?: boolean;
  prefillRequest?: { text: string; nonce: number } | null;
  open: boolean;
  onClose: () => void;
  /** Suppress Escape closing when a modal overlay (e.g. fullscreen chapter editor) sits above this drawer. */
  suppressEscapeClose?: boolean;
  onInspectChapter?: (chapterId: string) => void;
  onInspectChapterSelection?: (chapterId: string, selectedText: string, occurrenceIndex?: number) => void;
  onOpenChapterReader?: (chapterId: string) => void;
  onOpenStudioTab?: (tab: AssistantStudioQuickTab) => void;
  onClearSelection?: () => void;
  onStartProseReview?: (items: BookEditProseReviewItem[]) => void;
  onRunSuggestedAction?: (action: BookEditSuggestedAction) => Promise<string | void>;
  canUseSuggestedAction?: (action: BookEditSuggestedAction) => boolean;
  onDrawerElementChange?: (element: HTMLElement | null) => void;
  /** Called synchronously inside rAF during drag without triggering parent React re-renders. */
  onLiveWidthChange?: (nextWidth: number) => number | void;
  onLiveResizingChange?: (resizing: boolean) => void;
}) {
  useUiTranslation("directorNext");
  const queryClient = useQueryClient();
  const [starterPrefill, setStarterPrefill] = useState<{ text: string; nonce: number } | null>(null);
  const effectivePrefill = starterPrefill && (!prefillRequest || starterPrefill.nonce >= prefillRequest.nonce)
    ? starterPrefill
    : prefillRequest ?? null;
  const [consumedNonce, setConsumedNonce] = useState<number | null>(null);
  const prefillNonce = effectivePrefill?.nonce;
  useEffect(() => {
    if (open && prefillNonce !== undefined) setConsumedNonce(prefillNonce);
  }, [open, prefillNonce]);
  const [directivesOpen, setDirectivesOpen] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [feedbackBanner, setFeedbackBanner] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [applyGuardSummary, setApplyGuardSummary] = useState<WriteGuardSummary | null>(null);
  const asideRef = useRef<HTMLElement | null>(null);
  const [reasoningEnabled, setReasoningEnabled] = useState<boolean>(readSavedReasoningEnabled);
  const [dismissedFocusContext, setDismissedFocusContext] = useState<string | null>(null);
  const activeFocus = focusContext && focusContext.context !== dismissedFocusContext ? focusContext : null;
  const feedRef = useRef<HTMLDivElement | null>(null);
  const bottomAnchorRef = useRef<HTMLDivElement | null>(null);
  const [visibleTurnCount, setVisibleTurnCount] = useState(DEFAULT_VISIBLE_TURNS);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const prevOpenRef = useRef(false);

  const sessionStorageKey = `director-book-edit-session:${novelId}`;
  const [activeSessionId, setActiveSessionId] = useState<string>(() => {
    if (typeof window === "undefined") return "default";
    try {
      return window.localStorage.getItem(sessionStorageKey)?.trim() || "default";
    } catch {
      return "default";
    }
  });
  const [contextPanelOpen, setContextPanelOpen] = useState(false);
  const attachmentState = useAssistantAttachments();

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      setActiveSessionId(window.localStorage.getItem(`director-book-edit-session:${novelId}`)?.trim() || "default");
    } catch {
      setActiveSessionId("default");
    }
    setVisibleTurnCount(DEFAULT_VISIBLE_TURNS);
  }, [novelId]);

  const handleSelectSession = useCallback((nextSessionId: string) => {
    setActiveSessionId(nextSessionId);
    setVisibleTurnCount(DEFAULT_VISIBLE_TURNS);
    setFeedbackBanner(null);
    attachmentState.clearAttachments();
    try {
      window.localStorage.setItem(`director-book-edit-session:${novelId}`, nextSessionId);
    } catch {
      // ignore storage errors
    }
  }, [novelId, attachmentState]);

  const queryKey = ["director-book-edit-agent", novelId, activeSessionId] as const;
  const stateQuery = useQuery({
    queryKey,
    queryFn: async () => {
      const response = await getBookEditAgentState(novelId, activeSessionId);
      if (!response.success || !response.data) {
        throw new Error(response.error || uiI18n.t("bookEditLoadFailed", { ns: "directorNext" }));
      }
      return response.data;
    },
    enabled: open && Boolean(novelId),
    refetchInterval: query => (query.state.data?.turns.some(turn => turn.status === "running") ? 1500 : false),
    retry: false,
  });

  const selectedProvider = useLLMStore((state) => state.provider.trim());
  const selectedModel = useLLMStore((state) => state.model.trim());
  const selectedModelSelection = selectedProvider && selectedModel
    ? { provider: selectedProvider, model: selectedModel }
    : undefined;

  const visionQuery = useQuery({
    queryKey: [
      "assistant-vision-capability",
      "book_edit",
      novelId,
      selectedModelSelection?.provider ?? "",
      selectedModelSelection?.model ?? "",
    ],
    queryFn: async () => {
      const response = await getAssistantVisionCapability({
        assistantKind: "book_edit",
        novelId,
        ...selectedModelSelection,
      });
      return response.success ? response.data ?? null : null;
    },
    enabled: open && Boolean(novelId),
    staleTime: 60_000,
  });

  const state = stateQuery.data;
  const turns = state?.turns ?? [];
  const directives = state?.directives ?? [];
  const queuedBatches = state?.queuedBatches ?? [];
  const pendingQueueCount = queuedBatches.filter(item => item.status === "queued").length;
  const activeDirectiveCount = directives.filter(item => item.enabled).length;
  const runningTurn = turns.find(turn => turn.status === "running");
  const streamUrl = runningTurn ? bookEditAgentTurnStreamUrl(novelId, runningTurn.id, activeSessionId) : undefined;
  const preview = useAgentReplyPreview(streamUrl, runningTurn?.id, stateQuery.refetch);

  useEffect(() => {
    if (!open || suppressEscapeClose) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose, suppressEscapeClose]);

  const followBottomRef = useRef(true);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = "auto") => {
    const feed = feedRef.current;
    if (!feed) return;
    followBottomRef.current = true;
    setShowScrollToBottom(false);
    const anchor = bottomAnchorRef.current;
    if (behavior === "smooth") {
      if (typeof anchor?.scrollIntoView === "function") {
        anchor.scrollIntoView({ behavior: "smooth", block: "end" });
      } else {
        feed.scrollTop = feed.scrollHeight;
      }
      return;
    }
    if (typeof anchor?.scrollIntoView === "function") {
      anchor.scrollIntoView({ block: "end" });
    }
    feed.scrollTop = feed.scrollHeight;
  }, []);

  // Reset follow-bottom and visible window whenever the drawer is re-opened.
  useEffect(() => {
    if (open && !prevOpenRef.current) {
      followBottomRef.current = true;
      setShowScrollToBottom(false);
      setVisibleTurnCount(DEFAULT_VISIBLE_TURNS);
    }
    prevOpenRef.current = open;
  }, [open]);

  const lastTurnId = turns.length > 0 ? turns[turns.length - 1].id : null;
  const lastTurnStatus = turns.length > 0 ? turns[turns.length - 1].status : null;

  useEffect(() => {
    if (!open || !followBottomRef.current) return;
    if (typeof window === "undefined" || typeof window.requestAnimationFrame !== "function") {
      scrollToBottom("auto");
      return;
    }
    let raf2: number | null = null;
    const raf1 = window.requestAnimationFrame(() => {
      scrollToBottom("auto");
      // Second frame catches late height expansion when content-visibility: auto settles.
      raf2 = window.requestAnimationFrame(() => {
        if (followBottomRef.current) {
          scrollToBottom("auto");
        }
      });
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      if (raf2 !== null) window.cancelAnimationFrame(raf2);
    };
  }, [open, stateQuery.isFetched, turns.length, lastTurnId, lastTurnStatus, preview?.text, preview?.stage, scrollToBottom]);

  const sendMutation = useMutation({
    mutationFn: async (requestText: string) => {
      const response = await sendBookEditAgentMessage(novelId, {
        requestId: randomRequestId(),
        requestText,
        sessionId: activeSessionId,
        ...(selectedModelSelection ?? {}),
        ...(activeFocus ? { focusContext: activeFocus.context } : {}),
        reasoningEnabled,
        ...(attachmentState.attachments.length > 0 ? {
          attachments: attachmentState.attachments,
          imageFallbackMode: attachmentState.imageFallbackMode,
        } : {}),
      });
      if (!response.success) {
        throw new Error(response.error || uiI18n.t("bookEditSendFailed", { ns: "directorNext" }));
      }
      return response.data;
    },
    onSuccess: () => {
      followBottomRef.current = true;
      attachmentState.clearAttachments();
      setFeedbackBanner(null);
    },
    onError: error => {
      setFeedbackBanner({ kind: "error", text: error instanceof Error ? error.message : uiI18n.t("bookEditSendFailed", { ns: "directorNext" }) });
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey });
      void queryClient.invalidateQueries({ queryKey: ["assistant-sessions", "book_edit", novelId] });
    },
  });

  const stopMutation = useMutation({
    mutationFn: async (turnId: string) => {
      await interruptBookEditAgentTurn(novelId, turnId, activeSessionId);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey });
    },
  });

  const applyMutation = useMutation({
    mutationFn: async ({
      turnId,
      operationIds,
      mode,
      allowMissingDependencies,
    }: {
      turnId: string;
      operationIds: string[];
      mode: "immediate" | "queue_if_busy";
      allowMissingDependencies?: boolean;
    }) => {
      const response = await applyBookEditPlan(novelId, {
        turnId,
        sessionId: activeSessionId,
        operationIds,
        mode,
        ...(allowMissingDependencies ? { allowMissingDependencies: true } : {}),
      });
      if (!response.success || !response.data) {
        throw new Error(response.error || uiI18n.t("bookEditApplyFailed", { ns: "directorNext" }));
      }
      return response.data;
    },
    onSuccess: data => {
      setApplyGuardSummary(data.writeGuardSummary ?? null);
      if (data.queuedIds.length > 0 && data.appliedIds.length === 0) {
        setFeedbackBanner({
          kind: "ok",
          text: uiI18n.t("bookEditQueuedSuccess", { ns: "directorNext", count: data.queuedIds.length }),
        });
        setQueueOpen(true);
      } else if (data.queuedIds.length > 0 && data.appliedIds.length > 0) {
        setFeedbackBanner({
          kind: "ok",
          text: uiI18n.t("bookEditMixedApplyQueuedSuccess", {
            ns: "directorNext",
            applied: data.appliedIds.length,
            queued: data.queuedIds.length,
          }),
        });
        setQueueOpen(true);
      } else {
        setFeedbackBanner({
          kind: "ok",
          text: uiI18n.t("bookEditApplySuccess", { ns: "directorNext", count: data.appliedIds.length }),
        });
      }
      void Promise.all([
        queryClient.invalidateQueries({ queryKey }),
        queryClient.invalidateQueries({ queryKey: ["assistant-sessions", "book_edit", novelId] }),
        queryClient.invalidateQueries({ queryKey: ["directorBookWorkspace", novelId] }),
        queryClient.invalidateQueries({ queryKey: ["novel-v1-second-draft-session", novelId] }),
        queryClient.invalidateQueries({ queryKey: ["directorWorkspaceLedgers", novelId] }),
        queryClient.invalidateQueries({ queryKey: ["directorNovelMetadata", novelId] }),
        queryClient.invalidateQueries({ queryKey: ["director-production-flow", novelId] }),
        queryClient.invalidateQueries({ queryKey: queryKeys.directorNext.summary(novelId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.directorNext.detail(novelId) }),
      ]);
    },
    onError: error => {
      const httpDetails = (error as ApiHttpError | undefined)?.details as
        | { writeGuardSummary?: WriteGuardSummary; details?: { writeGuardSummary?: WriteGuardSummary } }
        | undefined;
      setApplyGuardSummary(httpDetails?.writeGuardSummary ?? httpDetails?.details?.writeGuardSummary ?? null);
      setFeedbackBanner({
        kind: "error",
        text: error instanceof Error ? error.message : uiI18n.t("bookEditApplyFailed", { ns: "directorNext" }),
      });
    },
  });

  const cancelQueueMutation = useMutation({
    mutationFn: async (batchId: string) => {
      const response = await cancelQueuedBookEditBatchApi(novelId, batchId);
      if (!response.success) {
        throw new Error(response.error || uiI18n.t("bookEditQueueCancelFailed", { ns: "directorNext" }));
      }
      return response.data;
    },
    onSuccess: () => {
      setFeedbackBanner({ kind: "ok", text: uiI18n.t("bookEditQueueCancelled", { ns: "directorNext" }) });
      void queryClient.invalidateQueries({ queryKey });
      void queryClient.invalidateQueries({ queryKey: ["assistant-sessions", "book_edit", novelId] });
    },
    onError: error => {
      setFeedbackBanner({
        kind: "error",
        text: error instanceof Error ? error.message : uiI18n.t("bookEditQueueCancelFailed", { ns: "directorNext" }),
      });
    },
  });

  const proseReviewMutation = useMutation({
    mutationFn: async (impacts: BookEditWrittenChapterImpact[]) => {
      const response = await prepareBookEditProseReviewApi(novelId, impacts);
      if (!response.success || !response.data) {
        throw new Error(response.error || uiI18n.t("bookEditProseReviewFailed", { ns: "directorNext" }));
      }
      return response.data.items;
    },
    onSuccess: items => {
      if (items.length === 0) {
        setFeedbackBanner({
          kind: "error",
          text: uiI18n.t("bookEditProseReviewEmpty", { ns: "directorNext" }),
        });
        return;
      }
      onClose();
      onStartProseReview?.(items);
    },
    onError: error => {
      setFeedbackBanner({
        kind: "error",
        text: error instanceof Error ? error.message : uiI18n.t("bookEditProseReviewFailed", { ns: "directorNext" }),
      });
    },
  });

  const suggestedActionMutation = useMutation({
    mutationFn: async (action: BookEditSuggestedAction) => {
      if (!onRunSuggestedAction) return;
      return onRunSuggestedAction(action);
    },
    onSuccess: message => {
      if (message) {
        setFeedbackBanner({ kind: "ok", text: message });
      }
      void queryClient.invalidateQueries({ queryKey });
    },
    onError: error => {
      setFeedbackBanner({
        kind: "error",
        text: error instanceof Error ? error.message : uiI18n.t("bookEditSuggestedActionFailed", { ns: "directorNext" }),
      });
    },
  });

  const toggleDirectiveMutation = useMutation({
    mutationFn: ({ directiveId, enabled }: { directiveId: string; enabled: boolean }) =>
      toggleBookSteeringDirectiveApi(novelId, directiveId, enabled),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey });
    },
  });

  const removeDirectiveMutation = useMutation({
    mutationFn: (directiveId: string) => removeBookSteeringDirectiveApi(novelId, directiveId),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey });
    },
  });

  useEffect(() => {
    if (!open) {
      onDrawerElementChange?.(null);
      return;
    }
    onDrawerElementChange?.(asideRef.current);
    return () => onDrawerElementChange?.(null);
  }, [open, onDrawerElementChange]);

  useEffect(() => {
    if (!open || onLiveWidthChange) return;
    const applyStandalone = () => {
      if (!asideRef.current) return;
      const next = readSavedBookEditDrawerWidth();
      asideRef.current.style.width = `min(100vw, ${next}px)`;
    };
    applyStandalone();
    window.addEventListener("resize", applyStandalone);
    return () => window.removeEventListener("resize", applyStandalone);
  }, [open, onLiveWidthChange]);

  function commitWidth(nextWidth: number): number {
    if (onLiveWidthChange) {
      const applied = onLiveWidthChange(nextWidth);
      return typeof applied === "number" ? applied : nextWidth;
    }
    if (asideRef.current) {
      asideRef.current.style.width = `min(100vw, ${nextWidth}px)`;
    }
    return nextWidth;
  }

  function startResize(event: React.PointerEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    const handle = event.currentTarget;
    try {
      handle.setPointerCapture(event.pointerId);
    } catch {
      // Fallback safely when pointer capture is unavailable.
    }
    const startX = event.clientX;
    const startWidth = Math.round(
      asideRef.current?.getBoundingClientRect().width ?? readSavedBookEditDrawerWidth(),
    );
    onLiveResizingChange?.(true);
    const prevUserSelect = document.body.style.userSelect;
    const prevCursor = document.body.style.cursor;
    const prevFeedPointerEvents = feedRef.current?.style.pointerEvents ?? "";
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";
    if (feedRef.current) {
      feedRef.current.style.pointerEvents = "none";
    }

    let latestWidth = startWidth;
    let rafId: number | null = null;
    const onMove = (moveEvent: PointerEvent) => {
      latestWidth = clampBookEditDrawerWidth(
        startWidth + (startX - moveEvent.clientX),
        window.innerWidth,
      );
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        commitWidth(latestWidth);
      });
    };
    const onUp = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      const appliedWidth = commitWidth(latestWidth);
      onLiveResizingChange?.(false);
      document.body.style.userSelect = prevUserSelect;
      document.body.style.cursor = prevCursor;
      if (feedRef.current) {
        feedRef.current.style.pointerEvents = prevFeedPointerEvents;
      }
      saveBookEditDrawerWidth(appliedWidth);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }

  function resetDrawerWidth() {
    const next = clampBookEditDrawerWidth(
      DEFAULT_BOOK_EDIT_DRAWER_FALLBACK_WIDTH,
      window.innerWidth,
    );
    commitWidth(next);
    saveBookEditDrawerWidth(next);
  }

  const handleToggleReasoning = useCallback(() => {
    setReasoningEnabled(prev => {
      const next = !prev;
      try {
        window.localStorage.setItem(REASONING_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage errors in private mode.
      }
      return next;
    });
  }, []);

  const handleComposerSend = useCallback(async (requestText: string): Promise<boolean> => {
    try {
      await sendMutation.mutateAsync(requestText);
      return true;
    } catch {
      return false;
    }
  }, [sendMutation]);

  const handleComposerStop = useCallback((turnId: string) => {
    stopMutation.mutate(turnId);
  }, [stopMutation]);

  const handleClearFocus = useCallback((context: string) => {
    setDismissedFocusContext(context);
  }, []);

  const handleApplyPlan = useCallback((
    targetTurnId: string,
    operationIds: string[],
    mode: "immediate" | "queue_if_busy",
    allowMissingDependencies?: boolean,
  ) => {
    applyMutation.mutate({ turnId: targetTurnId, operationIds, mode, allowMissingDependencies });
  }, [applyMutation]);

  const handleInspectChapter = useCallback((chapterId: string) => {
    if (!onInspectChapter) return;
    // Host closes this drawer only after the workspace leave guard allows the jump.
    onInspectChapter(chapterId);
  }, [onInspectChapter]);

  const handleStartProseReview = useCallback((impacts: BookEditWrittenChapterImpact[]) => {
    proseReviewMutation.mutate(impacts);
  }, [proseReviewMutation]);

  const handleRunSuggestedAction = useCallback((action: BookEditSuggestedAction) => {
    suggestedActionMutation.mutate(action);
  }, [suggestedActionMutation]);

  const handleLoadEarlierTurns = useCallback(() => {
    const feed = feedRef.current;
    const prevScrollHeight = feed?.scrollHeight ?? 0;
    const prevScrollTop = feed?.scrollTop ?? 0;
    followBottomRef.current = false;
    setVisibleTurnCount(prev => prev + LOAD_MORE_TURNS_STEP);
    if (feed && typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
      window.requestAnimationFrame(() => {
        const delta = feed.scrollHeight - prevScrollHeight;
        if (delta > 0) {
          feed.scrollTop = prevScrollTop + delta;
        }
      });
    }
  }, []);

  if (!open || typeof document === "undefined") return null;

  const busy = sendMutation.isPending || Boolean(runningTurn) || stopMutation.isPending;
  const starters = [
    uiI18n.t("bookEditStarterCharacter", { ns: "directorNext" }),
    uiI18n.t("bookEditStarterPacing", { ns: "directorNext" }),
    uiI18n.t("bookEditStarterOutline", { ns: "directorNext" }),
    uiI18n.t("bookEditStarterDirective", { ns: "directorNext" }),
  ];

  const hiddenTurnCount = Math.max(0, turns.length - visibleTurnCount);
  const visibleTurns = hiddenTurnCount > 0 ? turns.slice(-visibleTurnCount) : turns;
  const initialWidth = readSavedBookEditDrawerWidth();

  return createPortal(
    <aside
      ref={asideRef}
      data-ai-assistant-surface="drawer"
      role="complementary"
      aria-label={uiI18n.t("bookEditAgentTitle", { ns: "directorNext" })}
      style={{ width: `min(100vw, ${initialWidth}px)` }}
      className="fixed top-0 bottom-0 right-0 z-[45] flex max-w-full flex-col border-t border-l border-border/70 bg-background shadow-lg [contain:strict]"
    >
        {/* Left-edge drag handle to resize drawer width */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={uiI18n.t("bookEditResizeHandleAria", { ns: "directorNext" })}
          title={uiI18n.t("bookEditResizeHandleTitle", { ns: "directorNext" })}
          onPointerDown={startResize}
          onDoubleClick={resetDrawerWidth}
          className="group absolute inset-y-0 left-0 z-20 w-2 -translate-x-1/2 cursor-col-resize touch-none hover:bg-primary/20 active:bg-primary/25"
        >
          <span
            aria-hidden="true"
            className="absolute left-1/2 top-1/2 h-10 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-transparent transition-colors group-hover:bg-primary/50 group-active:bg-primary/70"
          />
        </div>
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-border/60 px-5 py-3.5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Sparkles className="size-4 text-primary" aria-hidden="true" />
              <h2 className="truncate text-base font-semibold">
                {uiI18n.t("bookEditAgentTitle", { ns: "directorNext" })}
              </h2>
            </div>
            <p className="truncate text-xs text-muted-foreground">
              {novelTitle ? `${novelTitle} · ` : ""}
              {uiI18n.t("bookEditAgentSubtitle", { ns: "directorNext" })}
            </p>
          </div>
          <Button type="button" size="icon" variant="ghost" onClick={onClose} aria-label={uiI18n.t("bookEditClose", { ns: "directorNext" })}>
            <X className="size-4" aria-hidden="true" />
          </Button>
        </header>

        <div className="shrink-0 border-b border-border/50 bg-muted/15 px-5 py-2">
          <AssistantSessionBar
            assistantKind="book_edit"
            resourceId={novelId}
            activeSessionId={activeSessionId}
            onSelectSession={handleSelectSession}
            onSessionsChanged={() => {
              void queryClient.invalidateQueries({ queryKey });
            }}
            compact
          />
        </div>

        <BookAssistantContextActions
          focusContext={focusContext}
          disabled={busy}
          onPrefillPrompt={(text) => setStarterPrefill({ text, nonce: Date.now() })}
          onInspectChapter={onInspectChapter ? handleInspectChapter : undefined}
          onInspectChapterSelection={onInspectChapterSelection}
          onOpenChapterReader={onOpenChapterReader}
          onOpenStudioTab={onOpenStudioTab}
          onClearSelection={onClearSelection}
        />

        {/* Persistent steering directives bar */}
        <section className="shrink-0 border-b border-border/50 bg-muted/25 px-5 py-2.5 text-xs">
          <button
            type="button"
            className="flex w-full items-center justify-between gap-2 text-left font-medium text-foreground"
            onClick={() => setDirectivesOpen(prev => !prev)}
          >
            <span className="flex items-center gap-1.5">
              {directivesOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
              {uiI18n.t("bookEditDirectivesHeader", { ns: "directorNext", active: activeDirectiveCount, total: directives.length })}
            </span>
            <span className="text-[11px] font-normal text-muted-foreground">
              {uiI18n.t("bookEditDirectivesHint", { ns: "directorNext" })}
            </span>
          </button>
          {directivesOpen ? (
            directives.length === 0 ? (
              <p className="mt-2 text-muted-foreground">
                {uiI18n.t("bookEditDirectivesEmpty", { ns: "directorNext" })}
              </p>
            ) : (
              <ul className="mt-2 max-h-44 space-y-1.5 overflow-y-auto divide-y divide-border/40">
                {directives.map(item => (
                  <li key={item.id} className="flex items-start justify-between gap-2 pt-1.5 first:pt-0">
                    <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2">
                      <input
                        type="checkbox"
                        className="mt-0.5 h-3.5 w-3.5 accent-primary"
                        checked={item.enabled}
                        onChange={event => toggleDirectiveMutation.mutate({ directiveId: item.id, enabled: event.target.checked })}
                      />
                      <span className={item.enabled ? "min-w-0 text-foreground" : "min-w-0 text-muted-foreground line-through"}>
                        <strong className="font-medium">{item.title}</strong>：{item.content}
                      </span>
                    </label>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="size-6 shrink-0 text-muted-foreground hover:text-destructive"
                      aria-label={uiI18n.t("bookEditDirectiveDelete", { ns: "directorNext" })}
                      onClick={() => removeDirectiveMutation.mutate(item.id)}
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" />
                    </Button>
                  </li>
                ))}
              </ul>
            )
          ) : null}
        </section>

        {/* Safe-boundary deferred queue bar */}
        {queuedBatches.length > 0 ? (
          <section className="shrink-0 border-b border-border/50 bg-amber-500/[0.05] px-5 py-2 text-xs">
            <button
              type="button"
              className="flex w-full items-center justify-between gap-2 text-left font-medium text-foreground"
              onClick={() => setQueueOpen(prev => !prev)}
            >
              <span className="flex items-center gap-1.5">
                {queueOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
                <Clock className="size-3.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                {uiI18n.t("bookEditQueueHeader", {
                  ns: "directorNext",
                  pending: pendingQueueCount,
                  total: queuedBatches.length,
                })}
              </span>
              <span className="text-[11px] font-normal text-muted-foreground">
                {uiI18n.t("bookEditQueueHint", { ns: "directorNext" })}
              </span>
            </button>
            {queueOpen ? (
              <ul className="mt-2 max-h-40 divide-y divide-border/40 overflow-y-auto">
                {queuedBatches.map(batch => (
                  <li key={batch.id} className="flex items-start justify-between gap-2 py-1.5 first:pt-0 last:pb-0">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                            batch.status === "queued"
                              ? "bg-amber-500/15 text-amber-800 dark:text-amber-300"
                              : batch.status === "applied"
                                ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                : batch.status === "failed"
                                  ? "bg-destructive/15 text-destructive"
                                  : "bg-muted text-muted-foreground"
                          }`}
                        >
                          {uiI18n.t(
                            batch.status === "queued"
                              ? "bookEditQueueStatusQueued"
                              : batch.status === "applied"
                                ? "bookEditQueueStatusApplied"
                                : batch.status === "failed"
                                  ? "bookEditQueueStatusFailed"
                                  : "bookEditQueueStatusCancelled",
                            { ns: "directorNext" },
                          )}
                        </span>
                        <span className="truncate font-medium text-foreground">
                          {batch.summary}（{batch.operations.length}）
                        </span>
                        {(batch.sessionId ?? "default") !== activeSessionId ? (
                          <button
                            type="button"
                            onClick={() => handleSelectSession(batch.sessionId ?? "default")}
                            className="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary hover:bg-primary/20"
                          >
                            {uiI18n.t("queuedBatchJumpToSession", { ns: "agentConversation" })}
                          </button>
                        ) : null}
                      </div>
                      {batch.error ? (
                        <p className="text-[11px] text-destructive">{batch.error}</p>
                      ) : null}
                    </div>
                    {batch.status === "queued" ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-6 shrink-0 px-2 text-[11px] text-muted-foreground hover:text-destructive"
                        disabled={cancelQueueMutation.isPending}
                        onClick={() => cancelQueueMutation.mutate(batch.id)}
                      >
                        {uiI18n.t("bookEditQueueCancel", { ns: "directorNext" })}
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
        ) : null}

        {feedbackBanner ? (
          <div
            role="status"
            className={`shrink-0 px-5 py-2 text-xs ${
              feedbackBanner.kind === "error"
                ? "bg-destructive/10 text-destructive"
                : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
            }`}
          >
            {feedbackBanner.text}
          </div>
        ) : null}

        {applyGuardSummary && applyGuardSummary.items.length > 0 ? (
          <div className="shrink-0 px-5 py-2">
            <WriteGuardSummaryNotice
              summary={applyGuardSummary}
              onDismiss={() => setApplyGuardSummary(null)}
            />
          </div>
        ) : null}

        {/* Conversation timeline */}
        <div className="relative min-h-0 flex-1">
          <div
            ref={feedRef}
            onScroll={event => {
              const el = event.currentTarget;
              const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
              followBottomRef.current = distanceFromBottom < 64;
              setShowScrollToBottom(prev => {
                const next = distanceFromBottom > 180;
                return prev === next ? prev : next;
              });
            }}
            className="h-full space-y-6 overflow-y-auto px-5 py-5"
          >
            {stateQuery.isLoading ? (
              <p className="text-sm text-muted-foreground">{uiI18n.t("bookEditLoading", { ns: "directorNext" })}</p>
            ) : stateQuery.isError ? (
              <div className="space-y-2 text-sm text-destructive">
                <p>{stateQuery.error instanceof Error ? stateQuery.error.message : uiI18n.t("bookEditLoadFailed", { ns: "directorNext" })}</p>
                <Button type="button" size="sm" variant="outline" onClick={() => void stateQuery.refetch()}>
                  {uiI18n.t("bookEditRetry", { ns: "directorNext" })}
                </Button>
              </div>
            ) : turns.length === 0 ? (
              <div className="space-y-4 py-6">
                <div className="space-y-1.5">
                  <h3 className="text-sm font-semibold text-foreground">
                    {uiI18n.t("bookEditWelcomeTitle", { ns: "directorNext" })}
                  </h3>
                  <p className="text-xs leading-5 text-muted-foreground">
                    {uiI18n.t("bookEditWelcomeBody", { ns: "directorNext" })}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {starters.map(text => (
                    <button
                      key={text}
                      type="button"
                      onClick={() => setStarterPrefill({ text, nonce: Date.now() })}
                      className="rounded-md bg-muted/60 px-3 py-1.5 text-left text-xs text-foreground transition-colors hover:bg-muted"
                    >
                      {text}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <>
                {hiddenTurnCount > 0 ? (
                  <div className="flex justify-center">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 rounded-full px-3 text-xs text-muted-foreground"
                      onClick={handleLoadEarlierTurns}
                    >
                      {uiI18n.t("bookEditLoadEarlierTurns", { ns: "directorNext", count: hiddenTurnCount })}
                    </Button>
                  </div>
                ) : null}
                {visibleTurns.map((turn, idx) => {
                  const isLatestTurn = idx === visibleTurns.length - 1;
                  const live = turn.status === "running" && preview?.turnId === turn.id ? preview : null;
                  return (
                    <BookEditTurnItem
                      key={turn.id}
                      turn={turn}
                      isLatestTurn={isLatestTurn}
                      livePreview={live}
                      editBlockedReason={state?.editBlockedReason ?? null}
                      replanPlanId={replanPlanId}
                      restrictToReplan={restrictToReplan}
                      applying={applyMutation.isPending}
                      preparingProseReview={proseReviewMutation.isPending}
                      runningSuggestedAction={suggestedActionMutation.isPending}
                      onApply={handleApplyPlan}
                      onInspectChapter={onInspectChapter ? handleInspectChapter : undefined}
                      onStartProseReview={onStartProseReview ? handleStartProseReview : undefined}
                      onRunSuggestedAction={onRunSuggestedAction ? handleRunSuggestedAction : undefined}
                      canUseSuggestedAction={canUseSuggestedAction}
                    />
                  );
                })}
                <div ref={bottomAnchorRef} aria-hidden="true" className="h-px shrink-0" />
              </>
            )}
          </div>

          {showScrollToBottom ? (
            <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => scrollToBottom("smooth")}
                className="pointer-events-auto h-7 rounded-full border border-border/70 bg-background/95 px-3 text-xs shadow-sm backdrop-blur-xs hover:bg-muted"
              >
                <ArrowDown className="mr-1 size-3.5" aria-hidden="true" />
                {uiI18n.t("bookEditScrollToBottom", { ns: "directorNext" })}
              </Button>
            </div>
          ) : null}
        </div>

        {/* Composer */}
        <BookEditComposer
          prefill={prefillNonce === consumedNonce ? null : effectivePrefill}
          busy={busy}
          runningTurnId={runningTurn?.id}
          editBlockedReason={state?.editBlockedReason ?? null}
          reasoningEnabled={reasoningEnabled}
          activeFocus={activeFocus}
          contextControls={!contextPanelOpen ? (
            <AssistantContextPanel
              assistantKind="book_edit"
              resourceId={novelId}
              sessionId={activeSessionId}
              contextConfig={state?.contextConfig}
              compressedSummary={state?.compressedSummary}
              open={false}
              onOpenChange={setContextPanelOpen}
              supportsChapterRange
              onChanged={() => {
                void queryClient.invalidateQueries({ queryKey });
              }}
            />
          ) : null}
          contextPanel={contextPanelOpen ? (
            <AssistantContextPanel
              assistantKind="book_edit"
              resourceId={novelId}
              sessionId={activeSessionId}
              contextConfig={state?.contextConfig}
              compressedSummary={state?.compressedSummary}
              open
              onOpenChange={setContextPanelOpen}
              supportsChapterRange
              onChanged={() => {
                void queryClient.invalidateQueries({ queryKey });
                void queryClient.invalidateQueries({ queryKey: ["assistant-sessions", "book_edit", novelId] });
              }}
            />
          ) : null}
          attachmentBar={(
            <AssistantAttachmentBar
              attachments={attachmentState.attachments}
              uploading={attachmentState.uploading}
              disabled={busy}
              visionCapability={visionQuery.data}
              imageFallbackMode={attachmentState.imageFallbackMode}
              onImageFallbackModeChange={attachmentState.setImageFallbackMode}
              onFilesSelected={(files) => void attachmentState.addFiles(files)}
              onRemove={attachmentState.removeAttachment}
            />
          )}
          onPaste={attachmentState.handlePaste}
          onToggleReasoning={handleToggleReasoning}
          onClearFocus={handleClearFocus}
          onSend={handleComposerSend}
          onStop={handleComposerStop}
        />
      </aside>,
    document.body,
  );
}
