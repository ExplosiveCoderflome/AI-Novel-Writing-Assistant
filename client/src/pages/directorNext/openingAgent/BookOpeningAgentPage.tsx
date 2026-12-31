import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUp, BookCopy, Brain, CheckCircle2, FileText, Sparkles, Square, X } from "lucide-react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { isLocalAgent } from "@ai-novel/shared/types/localAgents";
import type {
  BookOpeningReferenceClosenessMode,
  CreateBookOpeningTrialSceneInput,
  LaunchBookOpeningInput,
} from "@ai-novel/shared/types/director/bookOpeningAgent";
import type { BookEndingOption, SuggestBookEndingOptionsInput } from "@ai-novel/shared/types/director/bookGoal";
import type { DirectorIdeaInspiration } from "@ai-novel/shared/types/novelDirector";
import { getAssistantVisionCapability } from "@/api/assistantSessions";
import { listBookAnalyses } from "@/api/bookAnalysis";
import { generateDirectorIdeaInspirations } from "@/api/novelDirector";
import { queryKeys } from "@/api/queryKeys";
import {
  adoptBookOpeningTrialScene,
  bookOpeningAgentTurnStreamUrl,
  clearAdoptedBookOpeningTrialScene,
  createBookOpeningTrialScene,
  deleteBookOpeningTrialScene,
  discardAllBookOpeningTrialScenes,
  getBookOpeningSession,
  interruptBookOpeningTrialScene,
  interruptBookOpeningTurn,
  launchBookOpeningSession,
  listBookOpeningSessions,
  sendBookOpeningMessage,
  suggestBookOpeningEndingOptions,
} from "@/api/directorBookOpeningAgent";
import { AgentThinking } from "@/components/agentConversation/AgentThinking";
import { AssistantAttachmentBar } from "@/components/agentConversation/AssistantAttachmentBar";
import { AssistantContextPanel } from "@/components/agentConversation/AssistantContextPanel";
import { AssistantSessionBar } from "@/components/agentConversation/AssistantSessionBar";
import { AssistantTurnAttachments } from "@/components/agentConversation/AssistantTurnAttachments";
import { useAssistantAttachments } from "@/components/agentConversation/useAssistantAttachments";
import { useAgentReplyPreview } from "@/components/agentConversation/useAgentReplyPreview";
import MarkdownViewer from "@/components/common/MarkdownViewer";
import SelectControl from "@/components/common/SelectControl";
import { WorkspaceColumns } from "@/components/layout/resizableWorkspace";
import { useCreationSetup } from "@/components/onboarding/CreationSetupContext";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { getLocale, i18n as uiI18n, localizeMessage, useTranslation as useUiTranslation } from "@/i18n";
import { useLLMStore } from "@/store/llmStore";
import { replaceSearchParamsKeepingHash } from "@/lib/oneShotUrlParams";
import type { WritingLanguage } from "@ai-novel/shared/types/novel";
import { BookOpeningBriefPanel } from "./BookOpeningBriefPanel";
import { BookOpeningIdeaInspirationSection } from "./BookOpeningIdeaInspirationSection";
import { BookOpeningTrialDialog } from "./BookOpeningTrialDialog";

const REASONING_STORAGE_KEY = "director-book-opening-reasoning-enabled";

function readSavedReasoningEnabled(): boolean {
  if (typeof window === "undefined") return true;
  try {
    return window.localStorage.getItem(REASONING_STORAGE_KEY) !== "false";
  } catch {
    return true;
  }
}

function randomId(prefix: string): string {
  const bytes = new Uint8Array(10);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  return `${prefix}_${hex}`;
}

export default function BookOpeningAgentPage() {
  useUiTranslation("directorNext");
  const [searchParams, setSearchParams] = useSearchParams();
  const [fallbackSessionId] = useState(() => randomId("open"));
  const sessionIdFromUrl = searchParams.get("sessionId")?.trim() || "";
  const wantsInspire = searchParams.get("inspire") === "1";
  const shouldRestore = !sessionIdFromUrl && !searchParams.get("referenceBookAnalysisId")?.trim() && !wantsInspire;
  const sessionsQuery = useQuery({
    queryKey: ["director-book-opening-sessions"],
    queryFn: async () => {
      const response = await listBookOpeningSessions();
      if (!response.success || !response.data) throw new Error(response.error);
      return response.data;
    },
    enabled: shouldRestore,
    staleTime: 15_000,
  });
  const sessionId = sessionIdFromUrl
    || (shouldRestore ? sessionsQuery.data?.find(session => !session.launchedNovelId)?.sessionId : undefined)
    || fallbackSessionId;
  const restoring = shouldRestore && sessionsQuery.isPending;
  useEffect(() => {
    if (sessionIdFromUrl || restoring) return;
    setSearchParams(previous => {
      const next = new URLSearchParams(previous);
      if (!next.get("sessionId")?.trim()) next.set("sessionId", sessionId);
      return next;
    }, { replace: true });
  }, [sessionIdFromUrl, sessionId, restoring, setSearchParams]);
  if (restoring) {
    return <div role="status" className="p-6 text-sm text-muted-foreground">{uiI18n.t("bookOpeningRestoringSession", { ns: "directorNext" })}</div>;
  }
  return <BookOpeningSession key={sessionId} sessionId={sessionId} />;
}

function BookOpeningSession({ sessionId }: { sessionId: string }) {
  useUiTranslation("directorNext");
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const { loading: creationSetupLoading, readyForCreation: creationSetupReady, requireCreationSetup } = useCreationSetup();
  const [searchParams, setSearchParams] = useSearchParams();

  const refAnalysisIdFromUrl = searchParams.get("referenceBookAnalysisId")?.trim() || "";
  const refClosenessFromUrl = searchParams.get("closeness") === "structure_only"
    ? "structure_only"
    : "same_genre_skeleton";
  const [initialInspirationContext] = useState(() => ({
    autoInspire: searchParams.get("inspire") === "1",
    genreLabel: searchParams.get("genreLabel")?.trim() || "",
    storyModeLabel: searchParams.get("storyModeLabel")?.trim() || "",
    marketBriefId: searchParams.get("marketBriefId")?.trim() || "",
    currentIdea: searchParams.get("currentIdea")?.trim() || "",
  }));
  const [initialWritingLanguage] = useState<WritingLanguage>(() => {
    const fromUrl = searchParams.get("writingLanguage")?.trim();
    if (fromUrl === "en" || fromUrl === "zh-CN") return fromUrl;
    return getLocale() === "en" ? "en" : "zh-CN";
  });
  const [draft, setDraft] = useState("");
  const [ideaInspirations, setIdeaInspirations] = useState<DirectorIdeaInspiration[]>([]);
  const [ideaInspirationsError, setIdeaInspirationsError] = useState<string | null>(null);
  const [reasoningEnabled, setReasoningEnabled] = useState<boolean>(readSavedReasoningEnabled);
  const [referenceOverride, setReferenceOverride] = useState<{
    analysisId: string;
    closenessMode: BookOpeningReferenceClosenessMode;
  } | undefined>(() => refAnalysisIdFromUrl
    ? { analysisId: refAnalysisIdFromUrl, closenessMode: refClosenessFromUrl }
    : undefined);
  const [submittedTurnId, setSubmittedTurnId] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [trialDialogOpen, setTrialDialogOpen] = useState(false);
  const [trialErrorBanner, setTrialErrorBanner] = useState<string | null>(null);
  const [endingOptions, setEndingOptions] = useState<BookEndingOption[]>([]);
  const [endingOptionsNote, setEndingOptionsNote] = useState<string | null>(null);
  const [endingOptionsError, setEndingOptionsError] = useState<string | null>(null);
  const [contextPanelOpen, setContextPanelOpen] = useState(false);
  const attachmentState = useAssistantAttachments();
  const feedRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const autoInspiredRef = useRef(false);
  const followBottomRef = useRef(true);
  const mountedRef = useRef(true);
  const latestLocationRef = useRef(location);
  const latestSearchParamsRef = useRef(searchParams);
  latestLocationRef.current = location;
  latestSearchParamsRef.current = searchParams;
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const selectedProvider = useLLMStore((state) => state.provider.trim());
  const selectedModel = useLLMStore((state) => state.model.trim());
  const selectedModelSelection = selectedProvider && selectedModel
    ? { provider: selectedProvider, model: selectedModel }
    : undefined;

  const visionQuery = useQuery({
    queryKey: [
      "assistant-vision-capability",
      "book_opening",
      selectedModelSelection?.provider ?? "",
      selectedModelSelection?.model ?? "",
    ],
    queryFn: async () => {
      const response = await getAssistantVisionCapability({
        assistantKind: "book_opening",
        ...selectedModelSelection,
      });
      return response.success ? response.data ?? null : null;
    },
    staleTime: 60_000,
  });

  const analysesQuery = useQuery({
    queryKey: queryKeys.bookAnalysis.list("book-opening-agent-succeeded"),
    queryFn: () => listBookAnalyses({ status: "succeeded" }),
    staleTime: 60_000,
  });
  const availableAnalyses = analysesQuery.data?.data ?? [];

  const sessionsQuery = useQuery({
    queryKey: ["director-book-opening-sessions"],
    queryFn: async () => {
      const response = await listBookOpeningSessions();
      return response.success && response.data ? response.data : [];
    },
    staleTime: 15_000,
  });

  const sessionQueryKey = ["director-book-opening-session", sessionId] as const;
  const sessionQuery = useQuery({
    queryKey: sessionQueryKey,
    queryFn: async () => {
      const response = await getBookOpeningSession(sessionId);
      if (!response.success || !response.data) {
        throw new Error(response.error || uiI18n.t("bookOpeningLoadFailed", { ns: "directorNext" }));
      }
      return response.data;
    },
    enabled: Boolean(sessionId),
    refetchInterval: query => {
      const hasRunningTurn = query.state.data?.turns.some(turn => turn.status === "running");
      const hasRunningTrial = query.state.data?.trialScenes?.some(scene => scene.status === "running");
      return hasRunningTurn || hasRunningTrial ? 1500 : false;
    },
    retry: false,
  });

  const state = sessionQuery.data;
  const turns = state?.turns ?? [];
  const runningTurn = turns.find(turn => turn.status === "running");
  const streamUrl = runningTurn ? bookOpeningAgentTurnStreamUrl(sessionId, runningTurn.id) : undefined;
  const preview = useAgentReplyPreview(streamUrl, runningTurn?.id, sessionQuery.refetch);

  useEffect(() => {
    if (refAnalysisIdFromUrl) {
      setReferenceOverride({ analysisId: refAnalysisIdFromUrl, closenessMode: refClosenessFromUrl });
    }
  }, [refAnalysisIdFromUrl, refClosenessFromUrl]);

  const submittedTurn = turns.find(turn => turn.id === submittedTurnId);
  useEffect(() => {
    if (!submittedTurn || submittedTurn.status === "running") return;
    if (submittedTurn.status === "completed" && submittedTurn.payload) {
      setReferenceOverride(undefined);
    }
    setSubmittedTurnId(null);
  }, [submittedTurn?.id, submittedTurn?.status, submittedTurn?.payload]);

  const effectiveRefAnalysisId = referenceOverride
    ? referenceOverride.analysisId
    : state?.brief?.referenceBookAnalysisId?.trim() || "";
  const referenceClosenessMode = referenceOverride?.closenessMode
    ?? state?.brief?.referenceClosenessMode
    ?? "same_genre_skeleton";
  const activeReferenceAnalysis = availableAnalyses.find(item => item.id === effectiveRefAnalysisId) ?? null;
  const activeReferenceTitle = activeReferenceAnalysis?.documentTitle
    || activeReferenceAnalysis?.title
    || (effectiveRefAnalysisId && state?.brief?.referenceBookAnalysisId === effectiveRefAnalysisId
      ? state.brief.referenceBookTitle
      : "");
  const visibleBrief = state?.brief && referenceOverride ? {
    ...state.brief,
    referenceBookAnalysisId: effectiveRefAnalysisId || null,
    referenceBookTitle: activeReferenceTitle,
    referenceClosenessMode: effectiveRefAnalysisId ? referenceClosenessMode : null,
    referenceCarryoverSummary: state.brief.referenceBookAnalysisId === effectiveRefAnalysisId
      && state.brief.referenceClosenessMode === referenceClosenessMode
      ? state.brief.referenceCarryoverSummary
      : "",
  } : state?.brief ?? null;

  useEffect(() => {
    if (!feedRef.current || !followBottomRef.current) return;
    feedRef.current.scrollTop = feedRef.current.scrollHeight;
  }, [turns.length, preview?.text, preview?.stage]);

  const starterSparks = useMemo(() => (
    effectiveRefAnalysisId
      ? [
        uiI18n.t("bookOpeningRefSpark1", { ns: "directorNext" }),
        uiI18n.t("bookOpeningRefSpark2", { ns: "directorNext" }),
        uiI18n.t("bookOpeningRefSpark3", { ns: "directorNext" }),
      ]
      : [
        uiI18n.t("bookOpeningSpark1", { ns: "directorNext" }),
        uiI18n.t("bookOpeningSpark2", { ns: "directorNext" }),
        uiI18n.t("bookOpeningSpark3", { ns: "directorNext" }),
      ]
  ), [effectiveRefAnalysisId, uiI18n.resolvedLanguage]);

  const sendMutation = useMutation({
    mutationFn: async (requestText: string) => {
      const response = await sendBookOpeningMessage(sessionId, {
        requestId: randomId("turn"),
        requestText,
        writingLanguage: state?.brief?.writingLanguage ?? initialWritingLanguage,
        reasoningEnabled,
        ...(selectedModelSelection ?? {}),
        referenceBookAnalysisId: effectiveRefAnalysisId || null,
        referenceClosenessMode: effectiveRefAnalysisId ? referenceClosenessMode : undefined,
        ...(attachmentState.attachments.length > 0 ? {
          attachments: attachmentState.attachments,
          imageFallbackMode: attachmentState.imageFallbackMode,
        } : {}),
      });
      if (!response.success || !response.data) {
        throw new Error(response.error || uiI18n.t("bookOpeningSendFailed", { ns: "directorNext" }));
      }
      return response.data;
    },
    onSuccess: data => {
      if (!mountedRef.current) return;
      setSubmittedTurnId(data.turnId);
      setDraft("");
      attachmentState.clearAttachments();
      setErrorBanner(null);
      const currentSearchParams = latestSearchParamsRef.current;
      const currentSessionId = currentSearchParams.get("sessionId")?.trim();
      if (
        (!currentSessionId || currentSessionId === sessionId)
        && (currentSearchParams.has("referenceBookAnalysisId") || currentSearchParams.has("closeness"))
      ) {
        replaceSearchParamsKeepingHash(
          navigate,
          latestLocationRef.current,
          currentSearchParams,
          ["referenceBookAnalysisId", "closeness"],
        );
      }
    },
    onError: error => {
      setErrorBanner(error instanceof Error ? error.message : uiI18n.t("bookOpeningSendFailed", { ns: "directorNext" }));
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: sessionQueryKey });
      void queryClient.invalidateQueries({ queryKey: ["director-book-opening-sessions"] });
      void queryClient.invalidateQueries({ queryKey: ["assistant-sessions", "book_opening", "global"] });
    },
  });

  const stopMutation = useMutation({
    mutationFn: async (turnId: string) => {
      await interruptBookOpeningTurn(sessionId, turnId);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: sessionQueryKey });
    },
  });

  const createTrialMutation = useMutation({
    mutationFn: async (input: Omit<CreateBookOpeningTrialSceneInput, "requestId">) => {
      const response = await createBookOpeningTrialScene(sessionId, {
        ...input,
        requestId: randomId("trial"),
      });
      if (!response.success || !response.data) {
        throw new Error(response.error || uiI18n.t("bookOpeningTrialCreateFailed", { ns: "directorNext" }));
      }
      return response.data;
    },
    onSuccess: () => {
      setTrialErrorBanner(null);
    },
    onError: error => {
      setTrialErrorBanner(error instanceof Error ? error.message : uiI18n.t("bookOpeningTrialCreateFailed", { ns: "directorNext" }));
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: sessionQueryKey });
    },
  });

  const stopTrialMutation = useMutation({
    mutationFn: async (trialId: string) => {
      await interruptBookOpeningTrialScene(sessionId, trialId);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: sessionQueryKey });
    },
  });

  const adoptTrialMutation = useMutation({
    mutationFn: async (trialId: string) => {
      const response = await adoptBookOpeningTrialScene(sessionId, trialId);
      if (!response.success || !response.data) {
        throw new Error(response.error || uiI18n.t("bookOpeningTrialCreateFailed", { ns: "directorNext" }));
      }
      return response.data;
    },
    onSuccess: () => {
      setTrialErrorBanner(null);
      toast.success(uiI18n.t("bookOpeningTrialAdoptedToast", { ns: "directorNext" }));
    },
    onError: error => {
      setTrialErrorBanner(error instanceof Error ? error.message : uiI18n.t("bookOpeningTrialCreateFailed", { ns: "directorNext" }));
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: sessionQueryKey });
    },
  });

  const clearAdoptedTrialMutation = useMutation({
    mutationFn: async () => {
      await clearAdoptedBookOpeningTrialScene(sessionId);
    },
    onSuccess: () => {
      toast.success(uiI18n.t("bookOpeningTrialClearedToast", { ns: "directorNext" }));
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: sessionQueryKey });
    },
  });

  const deleteTrialMutation = useMutation({
    mutationFn: async (trialId: string) => {
      await deleteBookOpeningTrialScene(sessionId, trialId);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: sessionQueryKey });
    },
  });

  const discardAllTrialsMutation = useMutation({
    mutationFn: async () => {
      await discardAllBookOpeningTrialScenes(sessionId);
    },
    onSuccess: () => {
      setTrialErrorBanner(null);
      toast.success(uiI18n.t("bookOpeningTrialDiscardedToast", { ns: "directorNext" }));
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: sessionQueryKey });
    },
  });

  const suggestEndingMutation = useMutation({
    mutationFn: async (input: SuggestBookEndingOptionsInput) => {
      const response = await suggestBookOpeningEndingOptions(sessionId, input);
      if (!response.success || !response.data) {
        throw new Error(response.error || uiI18n.t("bookOpeningEndingSuggestFailed", { ns: "directorNext" }));
      }
      return response.data;
    },
    onSuccess: data => {
      setEndingOptionsError(null);
      setEndingOptions(data.options);
      setEndingOptionsNote(data.note ?? null);
    },
    onError: error => {
      setEndingOptionsError(error instanceof Error ? error.message : uiI18n.t("bookOpeningEndingSuggestFailed", { ns: "directorNext" }));
    },
  });

  const launchMutation = useMutation({
    mutationFn: async (overrides: LaunchBookOpeningInput) => {
      const response = await launchBookOpeningSession(sessionId, overrides);
      if (!response.success || !response.data) {
        throw new Error(response.error || uiI18n.t("bookOpeningLaunchFailed", { ns: "directorNext" }));
      }
      return response.data;
    },
    onSuccess: data => {
      void queryClient.invalidateQueries({ queryKey: sessionQueryKey });
      void queryClient.invalidateQueries({ queryKey: ["director-book-opening-sessions"] });
      void queryClient.invalidateQueries({ queryKey: ["assistant-sessions", "book_opening", "global"] });
      toast.success(uiI18n.t("bookOpeningLaunchSuccess", { ns: "directorNext", title: data.title }));
      navigate(data.route);
    },
    onError: error => {
      toast.error(error instanceof Error ? error.message : uiI18n.t("bookOpeningLaunchFailed", { ns: "directorNext" }));
    },
  });

  const ideaInspirationMutation = useMutation({
    mutationFn: async () => {
      const response = await generateDirectorIdeaInspirations({
        writingLanguage: state?.brief?.writingLanguage ?? initialWritingLanguage,
        ...(selectedModelSelection ?? {}),
        currentIdea: draft.trim() || initialInspirationContext.currentIdea || undefined,
        genreLabel: initialInspirationContext.genreLabel || undefined,
        primaryStoryModeLabel: initialInspirationContext.storyModeLabel || undefined,
        marketBriefId: initialInspirationContext.marketBriefId || undefined,
        description: activeReferenceTitle || undefined,
      });
      if (!response.success || !response.data) {
        throw new Error(response.error || uiI18n.t("bookOpeningIdeaInspireFailed", { ns: "directorNext" }));
      }
      return response.data.ideas ?? [];
    },
    onSuccess: ideas => {
      setIdeaInspirations(ideas);
      setIdeaInspirationsError(null);
    },
    onError: error => {
      setIdeaInspirationsError(
        error instanceof Error ? error.message : uiI18n.t("bookOpeningIdeaInspireFailed", { ns: "directorNext" }),
      );
    },
  });

  useEffect(() => {
    const waitingForCreationSetup = creationSetupLoading && !creationSetupReady;
    if (
      !initialInspirationContext.autoInspire
      || autoInspiredRef.current
      || waitingForCreationSetup
      || sessionQuery.isPending
      || turns.length > 0
    ) return;
    autoInspiredRef.current = true;
    if (searchParams.get("inspire")) {
      setSearchParams(previous => {
        const next = new URLSearchParams(previous);
        next.delete("inspire");
        return next;
      }, { replace: true });
    }
    if (!requireCreationSetup()) return;
    setIdeaInspirationsError(null);
    ideaInspirationMutation.mutate();
  }, [initialInspirationContext.autoInspire, creationSetupLoading, creationSetupReady, sessionQuery.isPending, turns.length]);

  const isBusy = sessionQuery.isPending || Boolean(runningTurn) || sendMutation.isPending
    || Boolean(submittedTurnId && !submittedTurn);

  const handleGenerateInspirations = () => {
    if (ideaInspirationMutation.isPending || Boolean(runningTurn) || sendMutation.isPending) return;
    if (!requireCreationSetup()) return;
    setIdeaInspirationsError(null);
    ideaInspirationMutation.mutate();
  };

  const handleFillDraft = (text: string) => {
    setDraft(text);
    composerRef.current?.focus();
  };

  const inspirationContextSummary = [
    initialInspirationContext.genreLabel,
    initialInspirationContext.storyModeLabel,
  ].filter(Boolean).join(" · ");

  const handleSend = (text?: string) => {
    const content = (text ?? draft).trim();
    if (!content || isBusy) return;
    if (!requireCreationSetup()) return;
    followBottomRef.current = true;
    sendMutation.mutate(content);
  };

  const handleStartFresh = () => {
    setSearchParams({ sessionId: randomId("open") }, { replace: true });
  };

  const toggleReasoning = () => {
    setReasoningEnabled(prev => {
      const next = !prev;
      try {
        window.localStorage.setItem(REASONING_STORAGE_KEY, String(next));
      } catch {
        // ignore storage failures
      }
      return next;
    });
  };

  const sessions = sessionsQuery.data ?? [];

  return (
    <div className="flex min-h-full w-full flex-1 flex-col bg-background lg:h-full lg:min-h-0 lg:overflow-hidden">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border/60 pb-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
            <Sparkles className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base font-semibold leading-tight text-foreground">
              {uiI18n.t("bookOpeningPageTitle", { ns: "directorNext" })}
            </h1>
            <p className="truncate text-xs text-muted-foreground">
              {uiI18n.t("bookOpeningPageSubtitle", { ns: "directorNext" })}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <AssistantSessionBar
            assistantKind="book_opening"
            resourceId="global"
            activeSessionId={sessionId}
            onSelectSession={(picked) => {
              setSearchParams({ sessionId: picked }, { replace: true });
              setErrorBanner(null);
            }}
            onCreateSession={handleStartFresh}
            onSessionsChanged={() => {
              void queryClient.invalidateQueries({ queryKey: ["director-book-opening-sessions"] });
            }}
          />
          <Button asChild variant="ghost" size="sm" className="h-8 gap-1.5 px-2.5 text-xs text-muted-foreground hover:text-foreground">
            <Link to="/novels/auto-director">
              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{uiI18n.t("bookOpeningSwitchToForm", { ns: "directorNext" })}</span>
            </Link>
          </Button>
        </div>
      </header>

      <WorkspaceColumns
        layoutId="book-opening-agent"
        className="grid min-h-0 flex-1 items-stretch gap-0 lg:overflow-hidden lg:workspace-split"
        gap={0}
        minCenter={460}
        right={{
          label: uiI18n.t("bookOpeningResizeBriefLabel", { ns: "directorNext" }),
          initial: "380px",
          min: 300,
        }}
      >
        <section className="flex min-h-0 min-w-0 flex-col lg:overflow-hidden">
          <div
            ref={feedRef}
            onScroll={() => {
              const el = feedRef.current;
              if (!el) return;
              followBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 72;
            }}
            className="min-h-0 flex-1 space-y-6 overflow-y-auto px-4 py-6 sm:px-8"
          >
            {turns.length === 0 ? (
              <div className="mx-auto max-w-xl py-8 space-y-6">
                <div className="space-y-2">
                  <h2 className="text-xl font-semibold tracking-tight text-foreground">
                    {effectiveRefAnalysisId
                      ? uiI18n.t("bookOpeningRefEmptyTitle", {
                        ns: "directorNext",
                        title: activeReferenceTitle || uiI18n.t("bookOpeningRefFallbackName", { ns: "directorNext" }),
                      })
                      : uiI18n.t("bookOpeningEmptyTitle", { ns: "directorNext" })}
                  </h2>
                  <p className="text-sm leading-6 text-muted-foreground">
                    {effectiveRefAnalysisId
                      ? uiI18n.t("bookOpeningRefEmptyDesc", { ns: "directorNext" })
                      : uiI18n.t("bookOpeningEmptyDesc", { ns: "directorNext" })}
                  </p>
                </div>

                <BookOpeningIdeaInspirationSection
                  starterSparks={starterSparks}
                  ideas={ideaInspirations}
                  isGenerating={ideaInspirationMutation.isPending}
                  error={ideaInspirationsError}
                  contextSummary={inspirationContextSummary || undefined}
                  disabled={isBusy}
                  onGenerate={handleGenerateInspirations}
                  onSelectAndSend={text => handleSend(text)}
                  onFillDraft={handleFillDraft}
                />
              </div>
            ) : (
              <div className="mx-auto max-w-2xl space-y-6">
                {turns.map((turn, index) => {
                  const isRunning = turn.status === "running";
                  const isLatest = index === turns.length - 1;
                  const liveText = isRunning ? preview?.text ?? "" : "";
                  const liveThinking = isRunning ? preview?.thinking : undefined;
                  const liveStage = isRunning ? preview?.stage ?? "" : "";
                  const replyToRender = turn.status === "failed" ? "" : (turn.replyText || liveText);
                  const quickReplies = isLatest && !isRunning && !state?.launchedNovelId
                    ? (turn.payload?.quickReplies ?? [])
                    : [];

                  return (
                    <div key={turn.id} className="space-y-3">
                      <div className="flex flex-col items-end">
                        <AssistantTurnAttachments attachments={turn.attachments} />
                        <div className="max-w-[85%] rounded-2xl bg-muted/70 px-4 py-2.5 text-sm leading-6 text-foreground whitespace-pre-wrap">
                          {turn.requestText}
                        </div>
                      </div>

                      <div className="space-y-2.5">
                        <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                          <Sparkles className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                          <span>{uiI18n.t("bookOpeningAssistantName", { ns: "directorNext" })}</span>
                        </div>

                        {isRunning && !replyToRender ? (
                          <div className="text-xs text-muted-foreground">
                            {liveStage || uiI18n.t("bookOpeningThinkingDefault", { ns: "directorNext" })}
                          </div>
                        ) : null}

                        {liveThinking?.length ? (
                          <AgentThinking steps={liveThinking} running={isRunning} />
                        ) : null}

                        {replyToRender ? (
                          <div className="text-sm leading-7 text-foreground">
                            <MarkdownViewer content={replyToRender} />
                          </div>
                        ) : null}

                        {turn.status === "failed" ? (
                          <div className="space-y-1">
                            <p className="text-sm leading-6 text-destructive">
                              {localizeMessage(turn.errorUiMessage, turn.replyText || uiI18n.t("bookOpeningSendFailed", { ns: "directorNext" }))}
                            </p>
                            {isLatest && !isBusy && !state?.launchedNovelId && !draft && !attachmentState.attachments.length ? (
                              <div className="-ml-2 flex flex-wrap items-center gap-1">
                                {turn.errorUiMessage || isLocalAgent(selectedProvider) ? (
                                  <Button asChild variant="ghost" size="sm" className="h-8 px-2 text-xs text-primary">
                                    <Link to="/settings/models">
                                      {uiI18n.t("bookOpeningChangeModel", { ns: "directorNext" })}
                                    </Link>
                                  </Button>
                                ) : null}
                                <Button type="button" variant="ghost" size="sm" className="h-8 px-2 text-xs"
                                  onClick={() => handleFillDraft(turn.requestText)}>
                                  {uiI18n.t("bookOpeningRestoreText", { ns: "directorNext" })}
                                </Button>
                              </div>
                            ) : null}
                          </div>
                        ) : null}

                        {quickReplies.length > 0 ? (
                          <div className="flex flex-wrap gap-2 pt-1">
                            {quickReplies.map(reply => (
                              <button
                                key={reply}
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleSend(reply)}
                                className="rounded-full border border-border/80 bg-background px-3 py-1.5 text-xs text-foreground transition hover:border-primary/60 hover:bg-primary/5 disabled:opacity-50"
                              >
                                {reply}
                              </button>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {state?.launchedNovelId ? (
              <div className="mx-auto flex max-w-2xl items-center justify-between gap-3 rounded-lg bg-success/10 px-4 py-3 text-sm text-success">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    {uiI18n.t("bookOpeningLaunchedBanner", {
                      ns: "directorNext",
                      title: state.launchedTitle || state.brief?.workingTitle || "",
                    })}
                  </span>
                </div>
                <Button asChild size="sm" variant="outline">
                  <Link to={`/lab/director/${encodeURIComponent(state.launchedNovelId)}`}>
                    {uiI18n.t("bookOpeningOpenDirectorShort", { ns: "directorNext" })}
                  </Link>
                </Button>
              </div>
            ) : null}

            {errorBanner ? (
              <div className="mx-auto max-w-2xl rounded-lg border border-destructive/40 bg-destructive/5 px-3.5 py-2.5 text-xs text-destructive">
                {errorBanner}
              </div>
            ) : null}
          </div>

          <div className="shrink-0 border-t border-border/60 px-4 py-3 sm:px-8">
            <div className="mx-auto max-w-2xl space-y-2">
              {contextPanelOpen ? (
                <AssistantContextPanel
                  assistantKind="book_opening"
                  resourceId="global"
                  sessionId={sessionId}
                  contextConfig={state?.contextConfig}
                  compressedSummary={state?.compressedSummary}
                  writingLanguage={state?.brief?.writingLanguage ?? initialWritingLanguage}
                  open={contextPanelOpen}
                  onOpenChange={setContextPanelOpen}
                  onChanged={() => {
                    void queryClient.invalidateQueries({ queryKey: sessionQueryKey });
                    void queryClient.invalidateQueries({ queryKey: ["assistant-sessions", "book_opening", "global"] });
                  }}
                />
              ) : null}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={toggleReasoning}
                    className={reasoningEnabled
                      ? "inline-flex h-7 items-center gap-1.5 rounded-md border border-primary/40 bg-primary/10 px-2.5 text-xs font-medium text-primary transition-colors"
                      : "inline-flex h-7 items-center gap-1.5 rounded-md border border-border px-2.5 text-xs text-muted-foreground transition-colors hover:text-foreground"}
                  >
                    <Brain className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{uiI18n.t("bookOpeningReasoningToggle", { ns: "directorNext" })}</span>
                  </button>
                  {!contextPanelOpen ? (
                    <AssistantContextPanel
                      assistantKind="book_opening"
                      resourceId="global"
                      sessionId={sessionId}
                      contextConfig={state?.contextConfig}
                      compressedSummary={state?.compressedSummary}
                      writingLanguage={state?.brief?.writingLanguage ?? initialWritingLanguage}
                      open={false}
                      onOpenChange={setContextPanelOpen}
                      onChanged={() => {
                        void queryClient.invalidateQueries({ queryKey: sessionQueryKey });
                        void queryClient.invalidateQueries({ queryKey: ["assistant-sessions", "book_opening", "global"] });
                      }}
                    />
                  ) : null}
                  {!state?.launchedNovelId && (availableAnalyses.length > 0 || effectiveRefAnalysisId) ? (
                    <div className="inline-flex flex-wrap items-center gap-1.5">
                      <div className="inline-flex items-center gap-1">
                        <BookCopy className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                        <SelectControl
                          aria-label={uiI18n.t("bookOpeningReferenceSelectLabel", { ns: "directorNext" })}
                          value={effectiveRefAnalysisId}
                          disabled={isBusy}
                          onChange={event => {
                            const nextId = event.target.value;
                            setReferenceOverride({ analysisId: nextId, closenessMode: referenceClosenessMode });
                          }}
                          className="h-7 w-[176px] rounded-md border border-input bg-background px-2 text-xs text-foreground"
                        >
                          <option value="">{uiI18n.t("bookOpeningReferenceNone", { ns: "directorNext" })}</option>
                          {availableAnalyses.map(item => (
                            <option key={item.id} value={item.id}>
                              {item.documentTitle || item.title}
                            </option>
                          ))}
                          {effectiveRefAnalysisId && !availableAnalyses.some(item => item.id === effectiveRefAnalysisId) ? (
                            <option value={effectiveRefAnalysisId}>
                              {activeReferenceTitle || effectiveRefAnalysisId}
                            </option>
                          ) : null}
                        </SelectControl>
                      </div>
                      {effectiveRefAnalysisId ? (
                        <div className="inline-flex items-center gap-1">
                          {(["same_genre_skeleton", "structure_only"] as const).map(mode => (
                            <button
                              key={mode}
                              type="button"
                              disabled={isBusy}
                              onClick={() => setReferenceOverride({ analysisId: effectiveRefAnalysisId, closenessMode: mode })}
                              className={referenceClosenessMode === mode
                                ? "rounded-md border border-primary/40 bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary"
                                : "rounded-md bg-muted/50 px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:text-foreground"}
                            >
                              {uiI18n.t(`bookOpeningRefCloseness_${mode}`, { ns: "directorNext" })}
                            </button>
                          ))}
                          <button
                            type="button"
                            disabled={isBusy}
                            aria-label={uiI18n.t("bookOpeningReferenceClear", { ns: "directorNext" })}
                            title={uiI18n.t("bookOpeningReferenceClear", { ns: "directorNext" })}
                            onClick={() => {
                              setReferenceOverride({ analysisId: "", closenessMode: referenceClosenessMode });
                            }}
                            className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                          >
                            <X className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
                <span className="text-[11px] text-muted-foreground">
                  {uiI18n.t(state?.readyToLaunch
                    ? visibleBrief?.narrativeForm === "short_story" ? "bookOpeningShortStoryHint" : "bookOpeningComposerHint"
                    : "bookOpeningComposerDraftHint", { ns: "directorNext" })}
                </span>
              </div>

              {!state?.launchedNovelId ? (
                <AssistantAttachmentBar
                  compact
                  attachments={attachmentState.attachments}
                  uploading={attachmentState.uploading}
                  disabled={isBusy}
                  visionCapability={visionQuery.data}
                  imageFallbackMode={attachmentState.imageFallbackMode}
                  onImageFallbackModeChange={attachmentState.setImageFallbackMode}
                  onFilesSelected={(files) => void attachmentState.addFiles(files)}
                  onRemove={attachmentState.removeAttachment}
                />
              ) : null}

              <div className="flex items-end gap-2 rounded-xl border border-input bg-background px-3 py-2 focus-within:ring-2 focus-within:ring-primary/25">
                <textarea
                  ref={composerRef}
                  rows={2}
                  value={draft}
                  disabled={Boolean(state?.launchedNovelId)}
                  onChange={event => setDraft(event.target.value)}
                  onPaste={attachmentState.handlePaste}
                  onKeyDown={event => {
                    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      handleSend();
                    }
                  }}
                  placeholder={state?.launchedNovelId
                    ? uiI18n.t("bookOpeningLaunchedInputPlaceholder", { ns: "directorNext" })
                    : uiI18n.t("bookOpeningInputPlaceholder", { ns: "directorNext" })}
                  className="max-h-40 min-h-[44px] flex-1 resize-none bg-transparent text-sm leading-6 text-foreground outline-none placeholder:text-muted-foreground/70 disabled:opacity-50"
                />
                {runningTurn ? (
                  <Button
                    type="button"
                    size="icon"
                    variant="outline"
                    className="h-9 w-9 shrink-0 rounded-lg"
                    aria-label={uiI18n.t("bookOpeningStop", { ns: "directorNext" })}
                    onClick={() => stopMutation.mutate(runningTurn.id)}
                  >
                    <Square className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                ) : (
                  <Button
                    type="button"
                    size="icon"
                    className="h-9 w-9 shrink-0 rounded-lg"
                    disabled={!draft.trim() || isBusy || Boolean(state?.launchedNovelId)}
                    aria-label={uiI18n.t("bookOpeningSend", { ns: "directorNext" })}
                    onClick={() => handleSend()}
                  >
                    <ArrowUp className="h-4 w-4" aria-hidden="true" />
                  </Button>
                )}
              </div>
            </div>
          </div>
        </section>

        <BookOpeningBriefPanel
          brief={visibleBrief}
          hasConversation={turns.length > 0}
          otherSession={sessions.find(session => session.sessionId !== sessionId && session.readyToLaunch && !session.launchedNovelId)}
          activeReferenceTitle={activeReferenceTitle}
          referenceClosenessMode={effectiveRefAnalysisId ? referenceClosenessMode : null}
          authorNotes={turns.slice(-6).map(turn => turn.requestText).join("\n")}
          readyToLaunch={Boolean(state?.readyToLaunch)}
          missingNotes={state?.missingNotes ?? []}
          launchedNovelId={state?.launchedNovelId ?? null}
          launchedTitle={state?.launchedTitle ?? null}
          trialCount={state?.trialScenes?.filter(scene => scene.status === "completed").length ?? 0}
          adoptedTrialPreference={state?.adoptedTrialPreference ?? null}
          endingOptions={endingOptions}
          endingOptionsNote={endingOptionsNote}
          endingOptionsError={endingOptionsError}
          isSuggestingEndings={suggestEndingMutation.isPending}
          isBusy={isBusy}
          isLaunching={launchMutation.isPending}
          onSuggestEndingOptions={input => {
            if (!requireCreationSetup()) return;
            setEndingOptionsError(null);
            suggestEndingMutation.mutate(input);
          }}
          onOpenTrialDialog={() => {
            if (!requireCreationSetup()) return;
            setTrialErrorBanner(null);
            setTrialDialogOpen(true);
          }}
          onClearAdoptedTrial={() => clearAdoptedTrialMutation.mutate()}
          onLaunch={overrides => {
            if (!requireCreationSetup()) return;
            launchMutation.mutate({
              ...overrides,
              referenceBookAnalysisId: effectiveRefAnalysisId || null,
              referenceClosenessMode: effectiveRefAnalysisId ? referenceClosenessMode : undefined,
            });
          }}
        />
      </WorkspaceColumns>

      {visibleBrief && !state?.launchedNovelId ? (
        <BookOpeningTrialDialog
          open={trialDialogOpen}
          onOpenChange={setTrialDialogOpen}
          sessionId={sessionId}
          brief={visibleBrief}
          trialScenes={state?.trialScenes ?? []}
          adoptedTrialPreference={state?.adoptedTrialPreference ?? null}
          reasoningEnabled={reasoningEnabled}
          isCreating={createTrialMutation.isPending}
          isMutating={
            adoptTrialMutation.isPending
            || clearAdoptedTrialMutation.isPending
            || deleteTrialMutation.isPending
            || discardAllTrialsMutation.isPending
          }
          errorMessage={trialErrorBanner}
          onCreateTrial={input => createTrialMutation.mutate(input)}
          onStopTrial={trialId => stopTrialMutation.mutate(trialId)}
          onAdoptTrial={trialId => adoptTrialMutation.mutate(trialId)}
          onClearAdoption={() => clearAdoptedTrialMutation.mutate()}
          onDeleteTrial={trialId => deleteTrialMutation.mutate(trialId)}
          onDiscardAllTrials={() => discardAllTrialsMutation.mutate()}
          onRefreshSession={sessionQuery.refetch}
        />
      ) : null}
    </div>
  );
}
