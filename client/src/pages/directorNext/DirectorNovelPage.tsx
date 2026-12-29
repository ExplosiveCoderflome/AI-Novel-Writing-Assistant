import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams, useSearchParams, useLocation, useNavigate } from "react-router-dom";
import type { ApiResponse } from "@ai-novel/shared/types/api";
import { hasChapterProse } from "@ai-novel/shared/types/director/workspaceStatus";
import { createDirectorCommandKey, getDirectorRunDetail, getDirectorRuntimeStatus, getDirectorSummary, getDirectorWorkspace, getDirectorWorkspaceChapter, getDirectorWorkspaceDelta, pauseActiveDirectorRun, submitDirectorCommand, type DirectorDriver, type DirectorWorkspace } from "@/api/directorNext";
import { useLLMStore } from "@/store/llmStore";
import type { CreatedNovelFoundation } from "@/api/novel/core";
import {directorPollInterval, resolveDirectorSummaryPollInterval} from "./polling";
import { queryKeys } from "@/api/queryKeys";
import { Button } from "@/components/ui/button";
import DirectorPanel, {canLaunchDirectorRun, resolveReplanNavigation, type PanelPlanEditorRenderer} from "@/components/directorNext/DirectorPanel";
import DirectorBadge from "@/components/directorNext/DirectorBadge";
import {OutlineBookSource} from "@/components/outlines/OutlineBookSource";
import OutlineWritingControls from "@/components/outlines/OutlineWritingControls";
import DirectorStart from "@/components/directorNext/DirectorStart";
import { ResizableWorkspace } from "@/components/layout/resizableWorkspace";
import { previewStates, previewTimeline, previewView } from "./preview";
import { NovelWorkspace, previewBook, resolveSavedReview } from "./workspace";
import { formatBookHeaderSummary } from "./workspace/assets/bookOverviewSummary";
import { useGenerationFollow, useWorkspaceActivity } from "./generation";
import DirectorVersionControl from "@/components/directorVersion/DirectorVersionControl";
import { ArrowLeft } from "lucide-react";
import { ActionTooltip } from "./components/ActionTooltip";
import { DirectorHeaderTools } from "./components/DirectorHeaderTools";
import { DirectorChapterEditor, DirectorChapterPlanEditor, DirectorReviewAssetEditor } from "./workspace/editing";
import { BookEditAgentDrawer } from "./workspace/bookEditAgent";
import { BookHistoryDialog } from "./workspace/history/BookHistoryDialog";
import {
  BatchStageSummaryDialog,
  applySideBySideDrawerElementStyles,
  computeSideBySideDrawerGeometry,
  readSavedBookEditDrawerWidth,
  readSavedStageSummaryDrawerWidth,
  setDrawerElementsResizing,
} from "./workspace/batchSummary";
import { updateNovelSecondDraftSession } from "@/api/novel";
import type { SecondDraftProposalStatus } from "@ai-novel/shared/types/novel";
import { toast } from "@/components/ui/toast";
import type { DirectorEditorRevisionFocus, DirectorEditorRevisionQueueItem } from "./workspace/editing/directorChapterAdapter";
import {FinalReviewDialog} from "./workspace/finalReview/FinalReviewDialog";
import NovelBookDeliveryActions from "@/pages/novels/components/NovelBookDeliveryActions";
import type { CharacterProfileImpactSuggestion } from "@ai-novel/shared/types/director/characterProfileImpact";
import type { BookEditProseReviewItem, BookEditSuggestedAction } from "@ai-novel/shared/types/director/bookEditAgent";
import type { WorkspaceFocusContext } from "./workspace/workspaceFocus";
import type { ReaderQuoteLocateRequest } from "./workspace/studio/ReaderCurveSection";
import { describeWorkspaceFocus, withFocusSelection } from "./workspace/workspaceFocus";
import { loadBookSessionFromStorage, type EditorReturnOrigin } from "./workspace/session";
import {
  mergeLoadedChapterIntoWorkspace,
  mergeWorkspaceWithCachedProse,
} from "./workspace/chapterProseLoader";
import { nextUnwrittenChapter } from "@/pages/outlines/openBook/model";
import { stripLegacyTaskUrlParams } from "@/lib/legacyTaskUrlParams";
import { useOneShotSearchParamFlag } from "@/lib/oneShotUrlParams";

type ProseImpactReview = {
  key: string;
  chapterId: string;
  paragraph: number;
  before: string;
  reason: string;
};

function foundationDismissStorageKey(novelId: string, recommendedAt: string): string {
  return `ai-novel.director.foundationDismissed:${novelId}:${recommendedAt}`;
}

function isFoundationNoticeDismissed(novelId: string, recommendedAt: string): boolean {
  if (!novelId || !recommendedAt) return false;
  try {
    return typeof window !== "undefined"
      && window.localStorage.getItem(foundationDismissStorageKey(novelId, recommendedAt)) === "1";
  } catch {
    return false;
  }
}

function markFoundationNoticeDismissed(novelId: string, recommendedAt: string): void {
  if (!novelId || !recommendedAt) return;
  try {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(foundationDismissStorageKey(novelId, recommendedAt), "1");
    }
  } catch {
    // Ignore storage quota or sandbox restrictions.
  }
}

export default function DirectorNovelPage({ previewOnly = false }: { previewOnly?: boolean }) {
  useUiTranslation("directorNext");
  const { novelId: routeNovelId = "" } = useParams();
  const novelId = previewOnly ? "preview" : routeNovelId;
  const [params, setParams] = useSearchParams();
  const location=useLocation();
  const navigate = useNavigate();
  const preview = novelId === "preview";
  const [finalReviewOpen, setFinalReviewOpen] = useOneShotSearchParamFlag(params, "delivery", "review", { enabled: !preview });
  const queryClient = useQueryClient();
  const [editingChapterId, setEditingChapterId] = useState<string|null>(null);
  const [editorRevisionFocus, setEditorRevisionFocus] = useState<DirectorEditorRevisionFocus | null>(null);
  const [editorRevisionQueue, setEditorRevisionQueue] = useState<DirectorEditorRevisionQueueItem[]>([]);
  const [editorRevisionQueueIndex, setEditorRevisionQueueIndex] = useState(0);
  const [inlineEditingChapter, setInlineEditingChapter] = useState(false);
  const [proseImpactQueue, setProseImpactQueue] = useState<ProseImpactReview[]>([]);
  const [adjustingCharacter, setAdjustingCharacter] = useState(false);
  const [editedChapter, setEditedChapter] = useState<{id:string;revision:number}|null>(null);
  const [openCharacterRequest, setOpenCharacterRequest] = useState<{characterId:string;nonce:number}|null>(null);
  const [openChapterRequest, setOpenChapterRequest] = useState<{chapterId:string;nonce:number;inspectorTab?:"reference"|"reader"|"second_draft"}|null>(null);
  const [openStudioRequest, setOpenStudioRequest] = useState<{tab:"reader"|"second_draft"|"focused_review"|"learning"|"preferences"|"branching";branchingPrefill?:{forkAfterChapterOrder:number;authorQuestion:string;nonce:number};nonce:number}|null>(null);
  const [editorImmersiveFullscreen, setEditorImmersiveFullscreen] = useState(false);
  const [activeProseSelection, setActiveProseSelection] = useState<{
    chapterId: string;
    text: string;
    occurrenceIndex: number;
  } | null>(null);
  const handleChapterSelectionChange = useCallback((chapterId: string, text: string | null, occurrenceIndex = 0) => {
    const trimmed = text?.trim() ?? "";
    const safeOcc = Number.isInteger(occurrenceIndex) && occurrenceIndex >= 0 ? occurrenceIndex : 0;
    setActiveProseSelection((current) => {
      if (!trimmed) {
        return current && current.chapterId === chapterId ? null : current;
      }
      if (current && current.chapterId === chapterId && current.text === trimmed && current.occurrenceIndex === safeOcc) {
        return current;
      }
      return { chapterId, text: trimmed, occurrenceIndex: safeOcc };
    });
  }, []);
  const workspaceLeaveGuardRef = useRef<((onConfirmLeave?: () => void) => boolean) | null>(null);
  const requestWorkspaceLeave = useCallback((action: () => void) => {
    const guard = workspaceLeaveGuardRef.current;
    if (guard && !guard(action)) return;
    action();
  }, []);
  const llm = useLLMStore();
  useEffect(()=>{setEditingChapterId(null);setEditorRevisionFocus(null);setEditorRevisionQueue([]);setEditorRevisionQueueIndex(0);setInlineEditingChapter(false);setProseImpactQueue([]);setEditedChapter(null);setAdjustingCharacter(false);setOpenCharacterRequest(null);setOpenChapterRequest(null);setOpenStudioRequest(null);setEditorImmersiveFullscreen(false);setActiveProseSelection(null);},[novelId]);
  const follow = useGenerationFollow(novelId, preview);
  useEffect(()=>{
    if (!preview && params.get("delivery") === "review") {
      return;
    }
    const cleaned = stripLegacyTaskUrlParams(params);
    if (!preview && cleaned.toString() !== params.toString()) {
      const nextSearch = cleaned.toString();
      navigate(
        {
          pathname: location.pathname,
          search: nextSearch ? `?${nextSearch}` : "",
          hash: location.hash,
        },
        location.state != null ? { replace: true, state: location.state } : { replace: true },
      );
      return;
    }
    const type=params.get("review");
    if (!preview && type && [...params.keys()].some(key=>key!=="review")) setParams({review:type},{replace:true});
  },[location.hash, location.pathname, location.state, navigate, params, preview, setParams]);
  const [directorOpen, setDirectorOpen] = useState(true);
  const [bookEditOpen, setBookEditOpen] = useState(false);
  const [bookEditPrefill, setBookEditPrefill] = useState<{ text: string; nonce: number } | null>(null);
  const [createdFoundation, setCreatedFoundation] = useState<CreatedNovelFoundation | null>(null);
  const handledLocationStateRef = useRef<unknown>(null);
  useEffect(() => { setCreatedFoundation(null); }, [novelId]);
  const dismissCreatedFoundation = useCallback(() => {
    if (createdFoundation?.recommendation?.recommendedAt) {
      markFoundationNoticeDismissed(novelId, createdFoundation.recommendation.recommendedAt);
    }
    setCreatedFoundation(null);
  }, [createdFoundation, novelId]);
  useEffect(() => {
    if (preview) return;
    const state = location.state as {
      bookEditPrefillPrompt?: string;
      openStudioBranching?: { forkAfterChapterOrder: number; authorQuestion: string };
      createdFoundation?: CreatedNovelFoundation;
    } | null;
    if (!state || handledLocationStateRef.current === state) return;
    const { createdFoundation: incomingFoundation, ...remainingState } = state;
    if (incomingFoundation) {
      handledLocationStateRef.current = state;
      if (!isFoundationNoticeDismissed(novelId, incomingFoundation.recommendation.recommendedAt)) {
        setCreatedFoundation(incomingFoundation);
      }
      navigate(`${location.pathname}${location.search}${location.hash}`, {
        replace: true,
        state: Object.keys(remainingState).length > 0 ? remainingState : null,
      });
    }
    if (state.bookEditPrefillPrompt?.trim()) {
      handledLocationStateRef.current = state;
      setBookEditPrefill({ text: state.bookEditPrefillPrompt.trim(), nonce: Date.now() });
      setBookEditOpen(true);
      return;
    }
    if (state.openStudioBranching?.authorQuestion?.trim()) {
      handledLocationStateRef.current = state;
      const nonce = Date.now();
      setOpenStudioRequest({
        tab: "branching",
        branchingPrefill: { ...state.openStudioBranching, nonce },
        nonce,
      });
    }
  }, [location.hash, location.pathname, location.search, location.state, navigate, novelId, preview]);
  const [bookHistoryOpen, setBookHistoryOpen] = useState(false);
  const [stageSummaryOpen, setStageSummaryOpen] = useState(false);
  const drawerWidthsRef = useRef({
    bookEdit: readSavedBookEditDrawerWidth(),
    stageSummary: readSavedStageSummaryDrawerWidth(),
  });
  const workspaceContainerRef = useRef<HTMLDivElement>(null);
  const drawerVerticalBoundsRef = useRef({ topOffset: 0, bottomOffset: 0 });
  const drawerElementsRef = useRef<{
    bookEditEl: HTMLElement | null;
    stageSummaryEl: HTMLElement | null;
  }>({ bookEditEl: null, stageSummaryEl: null });
  const measureDrawerVerticalBounds = useCallback(() => {
    const viewportHeight = typeof window !== "undefined" ? window.innerHeight : 900;
    const workspaceRect = workspaceContainerRef.current?.getBoundingClientRect();
    const nextTop = workspaceRect
      ? Math.min(Math.max(0, Math.round(workspaceRect.top)), Math.max(0, viewportHeight - 320))
      : 0;
    const nextBottom = workspaceRect
      ? Math.max(0, Math.round(viewportHeight - workspaceRect.bottom))
      : 0;
    const prev = drawerVerticalBoundsRef.current;
    if (prev.topOffset === nextTop && prev.bottomOffset === nextBottom) {
      return false;
    }
    drawerVerticalBoundsRef.current = { topOffset: nextTop, bottomOffset: nextBottom };
    return true;
  }, []);
  const syncDrawerElementStyles = useCallback(
    (nextBookEditOpen: boolean, nextStageSummaryOpen: boolean) => {
      const viewportWidth = typeof window !== "undefined" ? window.innerWidth : 1440;
      const { topOffset, bottomOffset } = drawerVerticalBoundsRef.current;
      const geometry = {
        ...computeSideBySideDrawerGeometry({
          viewportWidth,
          bookEditOpen: nextBookEditOpen,
          bookEditWidth: drawerWidthsRef.current.bookEdit,
          stageSummaryOpen: nextStageSummaryOpen,
          stageSummaryWidth: drawerWidthsRef.current.stageSummary,
        }),
        topOffset,
        bottomOffset,
      };
      applySideBySideDrawerElementStyles(geometry, drawerElementsRef.current);
      return geometry;
    },
    [],
  );
  useEffect(() => {
    if (!bookEditOpen && !stageSummaryOpen) return;
    measureDrawerVerticalBounds();
    syncDrawerElementStyles(bookEditOpen, stageSummaryOpen);
    const onResize = () => {
      measureDrawerVerticalBounds();
      syncDrawerElementStyles(bookEditOpen, stageSummaryOpen);
    };
    window.addEventListener("resize", onResize);
    const workspaceEl = workspaceContainerRef.current;
    const resizeObserver = typeof ResizeObserver !== "undefined" && workspaceEl
      ? new ResizeObserver(() => {
          if (measureDrawerVerticalBounds()) {
            syncDrawerElementStyles(bookEditOpen, stageSummaryOpen);
          }
        })
      : null;
    if (resizeObserver && workspaceEl) {
      resizeObserver.observe(workspaceEl);
    }
    return () => {
      window.removeEventListener("resize", onResize);
      resizeObserver?.disconnect();
    };
  }, [bookEditOpen, stageSummaryOpen, measureDrawerVerticalBounds, syncDrawerElementStyles]);
  const handleBookEditElementChange = useCallback(
    (element: HTMLElement | null) => {
      drawerElementsRef.current.bookEditEl = element;
      if (element) measureDrawerVerticalBounds();
      syncDrawerElementStyles(bookEditOpen, stageSummaryOpen);
    },
    [bookEditOpen, stageSummaryOpen, measureDrawerVerticalBounds, syncDrawerElementStyles],
  );
  const handleStageSummaryElementChange = useCallback(
    (element: HTMLElement | null) => {
      drawerElementsRef.current.stageSummaryEl = element;
      if (element) measureDrawerVerticalBounds();
      syncDrawerElementStyles(bookEditOpen, stageSummaryOpen);
    },
    [bookEditOpen, stageSummaryOpen, measureDrawerVerticalBounds, syncDrawerElementStyles],
  );
  const handleBookEditLiveWidth = useCallback(
    (nextWidth: number) => {
      drawerWidthsRef.current.bookEdit = nextWidth;
      const geometry = syncDrawerElementStyles(bookEditOpen, stageSummaryOpen);
      drawerWidthsRef.current.bookEdit = geometry.bookEditWidth;
      return geometry.bookEditWidth;
    },
    [bookEditOpen, stageSummaryOpen, syncDrawerElementStyles],
  );
  const handleStageSummaryLiveWidth = useCallback(
    (nextWidth: number) => {
      drawerWidthsRef.current.stageSummary = nextWidth;
      const geometry = syncDrawerElementStyles(bookEditOpen, stageSummaryOpen);
      drawerWidthsRef.current.stageSummary = geometry.stageSummaryWidth;
      return geometry.stageSummaryWidth;
    },
    [bookEditOpen, stageSummaryOpen, syncDrawerElementStyles],
  );
  const handleDrawerResizingChange = useCallback((resizing: boolean) => {
    setDrawerElementsResizing(resizing, drawerElementsRef.current);
  }, []);
  const [workspaceFocus, setWorkspaceFocus] = useState<WorkspaceFocusContext | null>(null);
  const activeChapterIdRef = useRef<string | null>(
    params.get("chapterId") ?? (preview || !novelId ? null : loadBookSessionFromStorage(novelId)?.chapterId ?? null),
  );
  useEffect(() => {
    activeChapterIdRef.current = params.get("chapterId")
      ?? (preview || !novelId ? null : loadBookSessionFromStorage(novelId)?.chapterId ?? null);
  }, [novelId, preview]);
  const returnOrigin = useMemo<EditorReturnOrigin | null>(() => {
    if (preview || !novelId) return null;
    const navState = location.state as { from?: string } | null;
    if (navState?.from === "home") {
      return { path: "/", label: uiI18n.t("editorSession.originHome", { ns: "directorNext" }), savedAt: new Date().toISOString() };
    }
    if (navState?.from === "tasks") {
      return { path: "/tasks", label: uiI18n.t("editorSession.originTasks", { ns: "directorNext" }), savedAt: new Date().toISOString() };
    }
    return loadBookSessionFromStorage(novelId)?.returnOrigin ?? null;
  }, [location.state, novelId, preview, uiI18n.resolvedLanguage]);
  const poll = (query: {state: {error: unknown; errorUpdateCount: number}}) => directorPollInterval(query.state.error, query.state.errorUpdateCount);
  const summaryQuery = useQuery({ queryKey: queryKeys.directorNext.summary(novelId), queryFn: () => getDirectorSummary(novelId), enabled: !preview && !!novelId, retry: false, refetchInterval: resolveDirectorSummaryPollInterval });
  const runId = summaryQuery.data?.data?.runId;
  const detailQuery = useQuery({ queryKey: [...queryKeys.directorNext.detail(novelId),runId], queryFn: () => getDirectorRunDetail(runId!), enabled: !preview && !!runId && !summaryQuery.isError, retry: false, refetchInterval: poll });
  const diagnosticQuery = useQuery({queryKey: ["directorRuntimeStatus",novelId], queryFn: () => getDirectorRuntimeStatus(novelId), enabled: !preview && !!novelId && (summaryQuery.isError || detailQuery.isError), retry: false, refetchInterval: false});
  const bookQuery = useQuery({
    queryKey: ["directorBookWorkspace", novelId],
    queryFn: async (): Promise<ApiResponse<DirectorWorkspace>> => {
      const cached = queryClient.getQueryData<ApiResponse<DirectorWorkspace>>(["directorBookWorkspace", novelId]);
      const knownRevision = cached?.data?.revision?.workspaceRevision;
      const includeChapterIds = activeChapterIdRef.current ? [activeChapterIdRef.current] : undefined;
      const readOptions = {
        proseMode: "summary" as const,
        includeChapterIds,
        includeLatestWritten: true,
      };
      if (knownRevision && cached?.data) {
        const delta = await getDirectorWorkspaceDelta(novelId, knownRevision, readOptions);
        if (delta.data) {
          if (!delta.data.changed) {
            return {
              ...cached,
              data: {
                ...cached.data,
                revision: {
                  ...cached.data.revision,
                  ...delta.data.revision,
                },
              },
            };
          }
          return {
            success: true,
            data: mergeWorkspaceWithCachedProse(cached.data, delta.data.workspace),
          };
        }
      }
      const fresh = await getDirectorWorkspace(novelId, readOptions);
      if (!fresh.data) return fresh;
      return {
        ...fresh,
        data: mergeWorkspaceWithCachedProse(cached?.data, fresh.data),
      };
    },
    enabled: !preview && !!novelId,
    retry: false,
    refetchInterval: query => query.state.error ? directorPollInterval(query.state.error, query.state.errorUpdateCount) : 10000,
  });
  const refreshSavedChapter = async (savedChapterId: string) => {
    try {
      const response = await getDirectorWorkspaceChapter(novelId, savedChapterId);
      const loaded = response.data;
      if (loaded) {
        queryClient.setQueryData<ApiResponse<DirectorWorkspace>>(
          ["directorBookWorkspace", novelId],
          (prev) => (prev?.data ? { ...prev, data: mergeLoadedChapterIntoWorkspace(prev.data, loaded) } : prev),
        );
      }
    } catch {
      // Fall back to lightweight workspace delta invalidation below.
    }
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["directorBookWorkspace", novelId] }),
      queryClient.invalidateQueries({ queryKey: ["directorBatchStageSummary", novelId] }),
      queryClient.invalidateQueries({ queryKey: ["novel-v1-second-draft-session", novelId] }),
    ]);
  };
  const book = preview ? previewBook : bookQuery.data?.data;
  const savedReview=book ? resolveSavedReview(book,params) : null;
  const detail = detailQuery.data?.data;
  const view = preview ? previewView(params.get("state") ?? "running") : detail?.view ?? summaryQuery.data?.data;
  useWorkspaceActivity(novelId, preview, view?.workspaceActivity, detail ? detailQuery.dataUpdatedAt : summaryQuery.dataUpdatedAt);
  const error = detailQuery.error ?? summaryQuery.error;
  const diagnostic = diagnosticQuery.data?.data;
  const bookWorldId = book?.novel.worldId ?? book?.materials.world?.id ?? null;
  const bookDescription = book?.materials.description ?? null;
  const bookDirectorVersion = book?.novel.directorVersion ?? book?.revision?.directorVersion ?? null;
  const { target: replanTarget, clear: clearReplanQuery } = resolveReplanNavigation(view, params.get("replanChapter"));
  const nextOutlineChapter = book?.outlineBinding ? nextUnwrittenChapter(book.chapters, book.novel.estimatedChapterCount ?? 1) : null;
  const outlineCanLaunch = !error && !summaryQuery.isLoading && (!view || canLaunchDirectorRun(view));
  const canUseBookEditAction = (action: BookEditSuggestedAction) => action.kind !== "start_chapter_writing"
    || Boolean(book && !bookQuery.isError && (!book.outlineBinding
      || (outlineCanLaunch && action.fromChapter === nextOutlineChapter && action.toChapter === nextOutlineChapter)));
  const replanFocus = replanTarget && book ? describeWorkspaceFocus(
    replanTarget.planId ? {kind: "plan", id: replanTarget.planId} : {kind: "chapter", id: replanTarget.chapterId},
    book, null, uiI18n.resolvedLanguage === "en" ? "en" : "zh-CN",
  ) : null;
  useEffect(() => {
    if (clearReplanQuery) setParams({}, {replace: true});
  }, [clearReplanQuery, setParams]);
  const openProseImpactReview = (suggestions: CharacterProfileImpactSuggestion[]) => {
    const queue = suggestions.flatMap(suggestion => (suggestion.paragraphs ?? []).map(paragraph => ({
      key: `${suggestion.candidateId}:${paragraph.paragraph}`,
      chapterId: suggestion.resourceId,
      paragraph: paragraph.paragraph,
      before: paragraph.before,
      reason: suggestion.reason,
    })));
    const firstChapterId = queue[0]?.chapterId ?? null;
    requestWorkspaceLeave(() => {
      setProseImpactQueue(queue);
      if (firstChapterId) {
        if (params.get("review")) setParams({}, { replace: true });
        setOpenChapterRequest({ chapterId: firstChapterId, nonce: Date.now() });
        setDirectorOpen(false);
      }
      setEditingChapterId(firstChapterId);
    });
  };
  const openBookEditProseReview = (items: BookEditProseReviewItem[]) => {
    const queue: ProseImpactReview[] = items.map(item => ({
      key: item.key,
      chapterId: item.chapterId,
      paragraph: item.paragraph,
      before: item.before,
      reason: item.reason,
    }));
    const firstChapterId = queue[0]?.chapterId ?? null;
    requestWorkspaceLeave(() => {
      setBookEditOpen(false);
      setProseImpactQueue(queue);
      if (firstChapterId) {
        if (params.get("review")) setParams({}, { replace: true });
        setOpenChapterRequest({ chapterId: firstChapterId, nonce: Date.now() });
        setDirectorOpen(false);
      }
      setEditingChapterId(firstChapterId);
    });
  };
  const handleBookEditSuggestedAction = async (action: BookEditSuggestedAction): Promise<string | void> => {
    if (action.kind === "open_character_rename") {
      setBookEditOpen(false);
      setOpenCharacterRequest({ characterId: action.characterId, nonce: Date.now() });
      return;
    }
    if (action.kind === "pause_active_run") {
      await pauseActiveDirectorRun(view);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.directorNext.summary(novelId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.directorNext.detail(novelId) }),
      ]);
      return uiI18n.t("bookEditPausedActiveRun", { ns: "directorNext" });
    }
    if (action.kind === "start_chapter_writing") {
      if (!canUseBookEditAction(action)) throw new Error(uiI18n.t("recovery.confirmNextOutlineChapter", {ns: "directorNext"}));
      if (book?.outlineBinding) {
        setBookEditOpen(false);
        setDirectorOpen(true);
        requestAnimationFrame(() => document.getElementById("director-start")?.scrollIntoView({block: "nearest"}));
        return;
      }
      if (!llm.provider || !llm.model) {
        throw new Error(uiI18n.t("bookEditSelectModelFirst", { ns: "directorNext" }));
      }
      const storyInput = (book?.continuationStoryInput ?? bookDescription ?? book?.novel.title ?? "").trim();
      if (!storyInput) {
        throw new Error(uiI18n.t("bookEditMissingStoryInput", { ns: "directorNext" }));
      }
      const estimatedChapterCount = Math.max(book?.novel.estimatedChapterCount ?? 30, action.toChapter);
      await submitDirectorCommand({
        type: "open_run",
        novelId,
        driver: action.driver ?? view?.driver ?? "assisted",
        stepIdsInScope: null,
        idempotencyKey: createDirectorCommandKey(),
        launchInput: {
          storyInput,
          estimatedChapterCount,
          worldMode: bookWorldId || book?.materials.world ? "reuse" : "skip",
          targetMode: "opening",
          provider: llm.provider,
          model: llm.model,
          temperature: llm.temperature,
          executionRange: { from: action.fromChapter, to: action.toChapter },
        },
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.directorNext.summary(novelId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.directorNext.detail(novelId) }),
        queryClient.invalidateQueries({ queryKey: ["directorBookWorkspace", novelId] }),
      ]);
      setBookEditOpen(false);
      return uiI18n.t("bookEditStartedWritingRange", {
        ns: "directorNext",
        from: action.fromChapter,
        to: action.toChapter,
      });
    }
  };
  const openChapterEditor = (
    chapterId: string,
    revisionFocus: DirectorEditorRevisionFocus | null = null,
    queue: DirectorEditorRevisionQueueItem[] = [],
    queueIndex = 0,
  ) => {
    requestWorkspaceLeave(() => {
      setBookEditOpen(false);
      setProseImpactQueue([]);
      setEditorRevisionFocus(revisionFocus);
      setEditorRevisionQueue(queue);
      setEditorRevisionQueueIndex(Math.max(0, Math.min(queueIndex, Math.max(0, queue.length - 1))));
      if (!params.get("review")) {
        setOpenChapterRequest({ chapterId, nonce: Date.now() });
      }
      setDirectorOpen(false);
      setEditingChapterId(chapterId);
    });
  };
  const updateEditorProposalStatus = async (proposalId: string, status: SecondDraftProposalStatus) => {
    try {
      const response = await updateNovelSecondDraftSession(novelId, {
        proposalStatuses: { [proposalId]: status },
      });
      if (!response.success || !response.data) {
        toast.error(
          response.error
            || uiI18n.t("readerStudio.handoff.statusUpdateFailedToast", { ns: "directorNext" }),
        );
        await queryClient.invalidateQueries({ queryKey: ["novel-v1-second-draft-session", novelId] });
        return;
      }
      await queryClient.invalidateQueries({ queryKey: ["novel-v1-second-draft-session", novelId] });
      toast.success(
        status === "accepted"
          ? uiI18n.t("readerStudio.handoff.markedResolvedToast", { ns: "directorNext" })
          : status === "confirmed_keep"
            ? uiI18n.t("readerStudio.handoff.markedKeepToast", { ns: "directorNext" })
            : status === "pending"
              ? uiI18n.t("readerStudio.handoff.markedNeedsRevisionToast", { ns: "directorNext" })
              : uiI18n.t("readerStudio.handoff.markedModifiedToast", { ns: "directorNext" }),
      );
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : uiI18n.t("readerStudio.handoff.statusUpdateFailedToast", { ns: "directorNext" }),
      );
      await queryClient.invalidateQueries({ queryKey: ["novel-v1-second-draft-session", novelId] });
    }
  };
  const openReaderQuote = (request: ReaderQuoteLocateRequest) => {
    openChapterEditor(request.chapterId, {
      key: `reader-quote:${request.chapterId}:${request.occurrenceIndex}:${Date.now()}`,
      title: uiI18n.t("readerStudio.reader.quoteFocusTitle", { ns: "directorNext" }),
      detail: request.quote,
      instruction: "",
      quote: request.quote,
      quoteOccurrenceIndex: request.occurrenceIndex,
    });
  };
  const advanceProseImpactReview = async () => {
    const next = proseImpactQueue.slice(1);
    setProseImpactQueue(next);
    const nextChapterId = next[0]?.chapterId ?? null;
    if (nextChapterId) {
      setOpenChapterRequest({ chapterId: nextChapterId, nonce: Date.now() });
    }
    setEditingChapterId(nextChapterId);
    await queryClient.invalidateQueries({queryKey:["directorBookWorkspace",novelId]});
  };
  const resumeProseImpactReview = () => {
    const nextChapterId = proseImpactQueue[0]?.chapterId ?? null;
    if (nextChapterId) {
      setOpenChapterRequest({ chapterId: nextChapterId, nonce: Date.now() });
      setDirectorOpen(false);
    }
    setEditingChapterId(nextChapterId);
  };
  useEffect(() => {
    if (!preview && bookDirectorVersion === "v1") navigate(`/novels/${encodeURIComponent(novelId)}/edit`, {replace: true});
  }, [bookDirectorVersion, navigate, novelId, preview]);
  const startForm = !preview && book ? (range: {from:number;to:number}|null, driver: DirectorDriver = "assisted") => {
    const savedStoryInput = book.continuationStoryInput?.trim() ? book.continuationStoryInput : "";
    const effectiveInitialStory = savedStoryInput || book.fallbackStoryInput || "";
    const initialStoryFromAutoDraft = !savedStoryInput && Boolean(book.fallbackStoryInput);
    return book.outlineBinding
      ? <OutlineWritingControls key={`${view?.runId ?? novelId}:${book.chapters.filter(hasChapterProse).length}`} book={book} initialStory={bookDescription ?? ""} worldId={bookWorldId}/>
      : <DirectorStart key={`${view?.runId ?? novelId}:${driver}:${range?.from ?? "planning"}:${book.novel.defaultChapterLength ?? ""}:${book.storyInputSource ?? ""}`} novelId={novelId} estimatedChapterCount={book.novel.estimatedChapterCount} defaultChapterLength={book.novel.defaultChapterLength ?? null} nextChapter={Math.max(0,...book.chapters.filter(hasChapterProse).map(chapter=>chapter.order))+1} initialStory={effectiveInitialStory} initialStoryFromAutoDraft={initialStoryFromAutoDraft} setupSummary={book.setupSummary} createdFoundation={createdFoundation} onDismissFoundation={dismissCreatedFoundation} worldId={bookWorldId} suggestedRange={range} initialDriver={driver}/>;
  } : null;
  const canOpenPreparation = startForm && !error && (!view || canLaunchDirectorRun(view));

  const reviewType = savedReview?.type;
  const plans = savedReview?.plans;
  const renderReviewEditor: PanelPlanEditorRenderer | undefined =
    preview || bookQuery.isError || !book || !savedReview?.ready ? undefined
      : reviewType === "chapter_task_sheet" && plans?.length ? input => <DirectorChapterPlanEditor novelId={novelId} plans={plans} approvalFingerprint={book.chapterReviewFingerprint} activeVersionId={book.planning?.activeVersionId} {...input}/>
      : reviewType === "character_cast" || reviewType === "volume_strategy" ? input => <DirectorReviewAssetEditor book={book} type={reviewType} {...input}/>
      : undefined;
  const batchProseApproval =
    !preview && !bookQuery.isError && book && savedReview?.ready && reviewType === "chapter_batch_closed"
    && savedReview.chapters?.length && book.proseReviewHashes
    && savedReview.chapters.every(chapter => Boolean(book.proseReviewHashes?.[chapter.id]))
      ? {
          chapters: savedReview.chapters.map(chapter => ({
            chapterId: chapter.id,
            baseHash: book.proseReviewHashes![chapter.id],
          })),
          onConfirmed: () => setParams({}, {replace: true}),
        }
      : undefined;
  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-col gap-3">
      <header className="flex min-w-0 shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-border/60 pb-2">
        <div className="flex min-w-0 flex-1 basis-full flex-wrap items-center gap-x-3 gap-y-2 lg:basis-auto">
          {!previewOnly ? (
            <ActionTooltip description={uiI18n.t("headerGuide.backToBookshelfDesc", { ns: "directorNext" })}>
              <Button
                asChild
                variant="ghost"
                size="icon"
                className="h-8 w-8 shrink-0 text-muted-foreground hover:text-foreground"
              >
                <Link to="/novels" aria-label={uiI18n.t("backToBookshelf", { ns: "directorNext" })}>
                  <ArrowLeft className="size-4" aria-hidden="true" />
                </Link>
              </Button>
            </ActionTooltip>
          ) : null}
          <div className="min-w-0">
            <h1 title={book?.novel.title} className="min-w-0 truncate text-lg font-semibold leading-tight">{book?.novel.title ?? uiI18n.t("novelCreation", {ns: "directorNext"})}</h1>
            {book?.novel ? (() => {
              const summary = formatBookHeaderSummary(book.novel, uiI18n.resolvedLanguage === "en" ? "en" : "zh-CN");
              return summary ? (
                <p title={summary} className="truncate text-xs text-muted-foreground">{summary}</p>
              ) : null;
            })() : null}
          </div>
          {!preview ? <DirectorVersionControl novelId={novelId} version="v2"/> : <span className="text-sm">{uiI18n.t("directorV2", {ns: "directorNext"})}</span>}
          {!error && view ? <DirectorBadge view={view} novelId={novelId} modeOnly/> : null}
          <ActionTooltip
            title={uiI18n.t("followGeneration", { ns: "directorNext" })}
            description={uiI18n.t("autoOpenGeneratingContent", { ns: "directorNext" })}
          >
            <label className="flex shrink-0 cursor-pointer items-center gap-2 rounded-md bg-muted/40 px-2.5 py-1.5 text-sm">
              <input type="checkbox" checked={follow.enabled} disabled={preview || !!editingChapterId || inlineEditingChapter || adjustingCharacter} onChange={event => follow.setEnabled(event.target.checked)} className="h-4 w-4 accent-primary"/>
              {uiI18n.t("followGeneration", {ns: "directorNext"})}
            </label>
          </ActionTooltip>
        </div>
        <DirectorHeaderTools
          novelId={novelId}
          preview={preview}
          previewOnly={previewOnly}
          returnOrigin={returnOrigin}
          hasReviewParam={params.has("review")}
          bookEditOpen={bookEditOpen}
          stageSummaryOpen={stageSummaryOpen}
          directorOpen={directorOpen}
          onToggleBookEdit={() => setBookEditOpen((open) => !open)}
          onToggleStageSummary={() => setStageSummaryOpen((open) => !open)}
          onOpenBookHistory={() => setBookHistoryOpen(true)}
          onToggleDirector={() => setDirectorOpen((open) => !open)}
        />
      </header>
      {replanTarget && book && <div className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-muted/40 px-4 py-2 text-sm">
        <p>{uiI18n.t(replanTarget.routeSaved ? "recovery.reviewSavedRoute" : "recovery.editAffectedRoute", {ns: "directorNext", order: replanTarget.chapterOrder})}</p>
        {replanTarget.planId ? <Button variant="outline" size="sm" onClick={() => setBookEditOpen(true)}>{uiI18n.t("recovery.editChapterRouteWithAi", {ns: "directorNext"})}</Button> : null}
      </div>}
      {!preview && !bookQuery.isError && book?.bookCompletion?.status === "completed" ? (
        <NovelBookDeliveryActions novelId={novelId} title={book.novel.title} completion={book.bookCompletion} onFinalReview={book.bookCompletion.finalReviewRoute ? ()=>setFinalReviewOpen(true) : undefined}/>
      ) : null}
      {!preview && finalReviewOpen ? (
        <FinalReviewDialog
          key={novelId}
          novelId={novelId}
          onClose={() => setFinalReviewOpen(false)}
          onHandoffToBookEdit={(prompt) => {
            setBookEditPrefill({ text: prompt, nonce: Date.now() });
            setBookEditOpen(true);
          }}
        />
      ) : null}
      {book?.outlineBinding ? <OutlineBookSource
        key={book.outlineBinding.bindingId}
        binding={book.outlineBinding}
        onOpenPreparation={canOpenPreparation ? () => {
          setDirectorOpen(true);
          requestAnimationFrame(() => {
            const preparation = document.getElementById("director-start");
            preparation?.focus({preventScroll:true});
            preparation?.scrollIntoView({block:"nearest"});
          });
        } : undefined}
      /> : null}
      {follow.disconnected ? <p role="status" className="text-xs text-muted-foreground">{uiI18n.t("previewDisconnectedReconnecting", {ns: "directorNext"})}</p> : null}
      {!preview && proseImpactQueue.length > 0 && !editingChapterId ? (
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-primary/5 px-4 py-3 text-sm">
          <span><UiText namespace="directorNext" messageKey="navigationParagraphsStillToReviewConfirmedChangesAreApplied" values={{length: (proseImpactQueue.length)}} /></span>
          <Button size="sm" onClick={resumeProseImpactReview}>{uiI18n.t("navigationContinueManuscriptReview", {ns: "directorNext"})}</Button>
        </div>
      ) : null}
      {preview ? <details className="rounded-md bg-muted/30 px-4 py-3"><summary className="cursor-pointer text-xs text-muted-foreground">{uiI18n.t("samplePreviewToggleDirectorState", {ns: "directorNext"})}</summary><p className="mt-3 text-xs text-muted-foreground">{uiI18n.t("sampleContentCommandsDisabled", {ns: "directorNext"})}</p><div className="mt-3 flex flex-wrap gap-2">{previewStates.map((state) => <Button key={state.id} size="sm" variant={(params.get("state") ?? "running") === state.id ? "default" : "ghost"} onClick={() => setParams({ state: state.id })}>{state.label}</Button>)}</div></details> : null}
      <div ref={workspaceContainerRef} className="flex min-h-0 flex-1 flex-col">
      <ResizableWorkspace id="director-novel-layout" className="min-h-0 flex-1" label={uiI18n.t("resizeManuscriptDirectorWidth", {ns: "directorNext"})} defaultLeft={78} minLeft={580} minRight={280} breakpoint={920} left={<div className="flex h-full min-h-0 min-w-0 flex-col">
          {!preview && bookQuery.isError ? <div role="alert" className="mb-4 space-y-2 rounded-md bg-destructive/5 p-4"><p className="text-sm text-destructive"><UiText namespace="directorNext" messageKey="bookLoadFailureWithCache" values={{value1: (book ? uiI18n.t("canStillViewLastContent", {ns: "directorNext"}) : "")}} /></p><Button variant="outline" size="sm" onClick={() => void bookQuery.refetch()}>{uiI18n.t("reloadThisBook", {ns: "directorNext"})}</Button></div> : null}
          {book ? <NovelWorkspace key={novelId} book={book} preview={preview} review={params} initialChapterId={params.get("chapterId")} returnOrigin={returnOrigin} onLeaveReview={()=>setParams({})} onOpenChapterReview={preview ? undefined : () => { requestWorkspaceLeave(() => setParams({review:"chapter_task_sheet"})); }} replanTarget={replanTarget} followGeneration={follow.enabled && !replanTarget && !editingChapterId && !inlineEditingChapter} generation={follow.snapshot} activity={view?.workspaceActivity} onEditChapter={preview ? undefined : openChapterEditor} onEditChapterWithFocus={preview ? undefined : openChapterEditor} editingChapterId={preview ? null : editingChapterId} onEditingChapterNavigate={(nextSelection) => {
            if (nextSelection.kind === "chapter") {
              const target = book.chapters.find((row) => row.id === nextSelection.id);
              if (target && hasChapterProse(target)) {
                setProseImpactQueue([]);
                setEditorRevisionFocus(null);
                setEditorRevisionQueue([]);
                setEditingChapterId(nextSelection.id);
                return;
              }
            }
            setEditingChapterId(null);
            setEditorRevisionFocus(null);
            setEditorRevisionQueue([]);
          }} renderEmbeddedChapterEditor={preview || !editingChapterId ? undefined : (registerLeaveGuard) => (
            <DirectorChapterEditor
              key={`${novelId}:${editingChapterId}`}
              novelId={novelId}
              chapterId={editingChapterId}
              presentation="embedded"
              registerLeaveGuard={registerLeaveGuard}
              initialImpact={proseImpactQueue[0] ? {
                key: proseImpactQueue[0].key,
                paragraph: proseImpactQueue[0].paragraph,
                before: proseImpactQueue[0].before,
                source: proseImpactQueue[0].key.startsWith("book-edit:") ? "book_edit" : "character_impact",
                reason: proseImpactQueue[0].reason,
                queueRemaining: proseImpactQueue.length,
                instruction: proseImpactQueue[0].key.startsWith("book-edit:")
                  ? uiI18n.t("readerStudio.unifiedEditor.bookEditParagraphInstruction", {
                      ns: "directorNext",
                      paragraph: proseImpactQueue[0].paragraph,
                      reason: proseImpactQueue[0].reason,
                    })
                  : uiI18n.t("readerStudio.unifiedEditor.characterImpactParagraphInstruction", {
                      ns: "directorNext",
                      paragraph: proseImpactQueue[0].paragraph,
                      reason: proseImpactQueue[0].reason,
                    }),
              } : null}
              initialRevisionFocus={proseImpactQueue[0] ? null : editorRevisionFocus}
              revisionQueue={proseImpactQueue[0] ? [] : editorRevisionQueue}
              revisionQueueIndex={editorRevisionQueueIndex}
              onSelectRevisionQueueIndex={(nextIndex) => {
                const item = editorRevisionQueue[nextIndex];
                if (!item) return;
                setEditorRevisionQueueIndex(nextIndex);
                setEditorRevisionFocus(item.focus);
                setOpenChapterRequest({ chapterId: item.chapterId, nonce: Date.now() });
                setEditingChapterId(item.chapterId);
              }}
              onUpdateProposalStatus={updateEditorProposalStatus}
              onImpactApplied={advanceProseImpactReview}
              hasDownstreamChapters={Boolean(book && (() => {
                const current = book.chapters.find((item) => item.id === editingChapterId);
                return current ? book.chapters.some((item) => item.order > current.order) : undefined;
              })())}
              onHandoffToBookEdit={(prompt) => {
                setBookEditPrefill({ text: prompt, nonce: Date.now() });
                setBookEditOpen(true);
              }}
              onHandoffToStoryBranching={(request) => {
                const nonce = Date.now();
                requestWorkspaceLeave(() => {
                  setEditingChapterId(null);
                  setEditorRevisionFocus(null);
                  setEditorRevisionQueue([]);
                  setOpenStudioRequest({ tab: "branching", branchingPrefill: { ...request, nonce }, nonce });
                });
              }}
              onClose={() => { setEditingChapterId(null); setEditorRevisionFocus(null); setEditorRevisionQueue([]); setEditorImmersiveFullscreen(false); }}
              onFullscreenChange={setEditorImmersiveFullscreen}
              onSelectionTextChange={(text, occurrenceIndex) => {
                if (editingChapterId) {
                  handleChapterSelectionChange(editingChapterId, text, occurrenceIndex);
                }
              }}
              onContentRefreshed={async () => {
                if (editingChapterId) {
                  await refreshSavedChapter(editingChapterId);
                  setEditedChapter((previous) => ({ id: editingChapterId, revision: (previous?.revision ?? 0) + 1 }));
                } else {
                  await queryClient.invalidateQueries({ queryKey: ["directorBookWorkspace", novelId] });
                }
              }}
              onSaved={async () => {
                if (editingChapterId) {
                  await refreshSavedChapter(editingChapterId);
                  setEditedChapter((previous) => ({ id: editingChapterId, revision: (previous?.revision ?? 0) + 1 }));
                } else {
                  await queryClient.invalidateQueries({ queryKey: ["directorBookWorkspace", novelId] });
                }
                if (editorRevisionFocus?.proposalId) {
                  await updateEditorProposalStatus(editorRevisionFocus.proposalId, "modified_unverified");
                }
              }}
            />
          )} onOpenStageSummary={preview ? undefined : () => setStageSummaryOpen(true)} onOpenBookEdit={preview ? undefined : () => setBookEditOpen(true)} onInlineChapterSaved={preview ? undefined : refreshSavedChapter} onInlineEditingChange={setInlineEditingChapter} leaveGuardRef={workspaceLeaveGuardRef} onActiveChapterChange={(chapterId) => { activeChapterIdRef.current = chapterId; }} onOpenProseReview={preview ? undefined : openProseImpactReview} editedChapter={editedChapter} onAdjustingCharacter={setAdjustingCharacter} openCharacterRequest={openCharacterRequest} openChapterRequest={openChapterRequest} openStudioRequest={openStudioRequest} onConsumeOpenStudioRequest={(nonce) => setOpenStudioRequest((current) => (current?.nonce === nonce ? null : current))} onFocusContextChange={setWorkspaceFocus} onChapterSelectionChange={preview ? undefined : handleChapterSelectionChange} onHandoffToBookEdit={preview ? undefined : (prompt) => { setBookEditPrefill({ text: prompt, nonce: Date.now() }); setBookEditOpen(true); }} onLocateQuote={preview ? undefined : openReaderQuote} onRequestDirectorOpenChange={setDirectorOpen} /> : <p className="py-12 text-sm text-muted-foreground">{bookQuery.isLoading ? uiI18n.t("loadingBookContent", {ns: "directorNext"}) : uiI18n.t("noContentToDisplay", {ns: "directorNext"})}</p>}
        </div>} right={directorOpen ? <aside aria-label={uiI18n.t("directorWorkspaceLabel", {ns: "directorNext"})} className="h-full min-h-0 min-w-0 overflow-y-auto overscroll-contain px-3 py-1">
          {!preview && error ? <div role="alert" className="space-y-3 py-4"><p className="text-sm text-destructive">{error instanceof Error ? error.message : uiI18n.t("directorInfoLoadFailed", {ns: "directorNext"})}</p>
            {diagnostic ? <div className="space-y-2 text-sm"><p><UiText namespace="directorNext" messageKey="savedRunStateVersion" values={{status: (diagnostic.status), controlVersion: (diagnostic.controlVersion)}} /></p>{diagnostic.lastFailure ? <p><UiText namespace="directorNext" messageKey="lastInterruptionReason" values={{message: (diagnostic.lastFailure.message)}} /></p> : null}<p className="text-muted-foreground">{uiI18n.t("manuscriptProgressUnavailable", {ns: "directorNext"})}</p></div> : diagnosticQuery.isError ? <p className="text-sm">{uiI18n.t("runDiagnosticsUnavailable", {ns: "directorNext"})}</p> : null}
            <Button variant="outline" onClick={() => void Promise.all([summaryQuery.refetch(), ...(runId ? [detailQuery.refetch()] : []), diagnosticQuery.refetch()])}>{uiI18n.t("reloadUsage", {ns: "directorNext"})}</Button></div>
            : view ? <DirectorPanel view={view} novelId={novelId} outlineBound={Boolean(book?.outlineBinding)} timeline={preview ? previewTimeline : detail?.timeline} preview={preview} startForm={startForm} reviewTarget={savedReview ? location.pathname+location.search : undefined} reviewReady={Boolean(savedReview?.ready) && !bookQuery.isError} reviewCanRegenerate={Boolean(savedReview?.canRegenerate) && !bookQuery.isError} reviewRunId={savedReview?.runId} reviewVersion={savedReview?.controlVersion}
                proseApproval={reviewType === "chapter_task_sheet" && book?.planning?.activeVersionId && book.chapterReviewFingerprint
                  ? {planVersionId:book.planning.activeVersionId, approveForProse:book.chapterReviewFingerprint} : undefined}
                batchProseApproval={batchProseApproval}
                renderPlanEditor={renderReviewEditor}
                onSelectChapterOrder={preview || !book ? undefined : (chapterOrder) => {
                  const target = book.chapters.find((chapter) => chapter.order === chapterOrder);
                  if (!target) return;
                  requestWorkspaceLeave(() => {
                    setOpenChapterRequest({ chapterId: target.id, nonce: Date.now() });
                    setParams({ chapterId: target.id });
                  });
                }}/>
              : <p className="py-4 text-sm text-muted-foreground">{summaryQuery.isLoading || detailQuery.isLoading ? uiI18n.t("loadingDirectorInfo", {ns: "directorNext"}) : uiI18n.t("selectCreationScope", {ns: "directorNext"})}</p>}
          {!error && !view ? startForm?.(null):null}
        </aside> : null}/>
      </div>
      {!preview ? (
        <BookEditAgentDrawer
          novelId={novelId}
          novelTitle={book?.novel.title}
          focusContext={replanFocus ?? withFocusSelection(
            workspaceFocus,
            activeProseSelection && workspaceFocus?.kind === "chapter" && workspaceFocus.chapterId === activeProseSelection.chapterId
              ? activeProseSelection.text
              : null,
            activeProseSelection?.occurrenceIndex,
          )}
          replanPlanId={view?.replanTarget?.planId ?? undefined}
          restrictToReplan={Boolean(replanTarget?.planId)}
          prefillRequest={bookEditPrefill}
          open={bookEditOpen}
          onClose={() => setBookEditOpen(false)}
          suppressEscapeClose={editorImmersiveFullscreen || bookHistoryOpen || finalReviewOpen || params.get("delivery") === "review"}
          onInspectChapter={openChapterEditor}
          onInspectChapterSelection={(chapterId, quote, occurrenceIndex = 0) => {
            openChapterEditor(chapterId, {
              key: `assistant-selection:${chapterId}:${occurrenceIndex}:${Date.now()}`,
              title: uiI18n.t("assistantSelectionLabel", { ns: "directorNext" }),
              detail: quote,
              instruction: "",
              quote,
              quoteOccurrenceIndex: occurrenceIndex,
            });
          }}
          onClearSelection={() => setActiveProseSelection(null)}
          onOpenChapterReader={(chapterId) => {
            requestWorkspaceLeave(() => {
              setBookEditOpen(false);
              setEditingChapterId(null);
              setEditorRevisionFocus(null);
              setEditorRevisionQueue([]);
              setOpenChapterRequest({ chapterId, inspectorTab: "reader", nonce: Date.now() });
              setOpenStudioRequest(null);
              setDirectorOpen(false);
            });
          }}
          onOpenStudioTab={(tab) => {
            requestWorkspaceLeave(() => {
              setBookEditOpen(false);
              setEditingChapterId(null);
              setEditorRevisionFocus(null);
              setEditorRevisionQueue([]);
              setOpenStudioRequest({ tab, nonce: Date.now() });
            });
          }}
          onStartProseReview={openBookEditProseReview}
          onRunSuggestedAction={handleBookEditSuggestedAction}
          canUseSuggestedAction={canUseBookEditAction}
          onDrawerElementChange={handleBookEditElementChange}
          onLiveWidthChange={handleBookEditLiveWidth}
          onLiveResizingChange={handleDrawerResizingChange}
        />
      ) : null}
      {!preview && bookHistoryOpen && book ? (
        <BookHistoryDialog
          novelId={novelId}
          currentChapters={book.chapters}
          activeManuscriptId={book.revision?.activeManuscriptProjectId ?? null}
          onOpenChapter={(chapterId) => {
            setBookHistoryOpen(false);
            openChapterEditor(chapterId);
          }}
          onClose={() => setBookHistoryOpen(false)}
        />
      ) : null}
      {!preview && stageSummaryOpen && book ? (
        <BatchStageSummaryDialog
          novelId={novelId}
          runId={view?.runId ?? null}
          writtenChapters={book.chapters
            .filter(hasChapterProse)
            .map((chapter) => ({ id: chapter.id, order: chapter.order, title: chapter.title }))}
          open={stageSummaryOpen}
          onClose={() => setStageSummaryOpen(false)}
          suppressEscapeClose={bookEditOpen || editorImmersiveFullscreen || bookHistoryOpen || finalReviewOpen || params.get("delivery") === "review"}
          onDrawerElementChange={handleStageSummaryElementChange}
          onLiveWidthChange={handleStageSummaryLiveWidth}
          onLiveResizingChange={handleDrawerResizingChange}
          onSelectChapterId={(chapterId) => {
            openChapterEditor(chapterId);
          }}
          onLocateQuoteInChapter={(chapterId, request) => {
            openChapterEditor(chapterId, {
              key: `quote:${chapterId}:${Date.now()}`,
              title: uiI18n.t("batchStageSummary.evidenceQuotesLabel", { ns: "directorNext" }),
              detail: request.quote,
              instruction: "",
              quote: request.quote,
            });
          }}
          onQuickLocalRewriteInChapter={(chapterId, request) => {
            openChapterEditor(chapterId, {
              key: `rewrite:${chapterId}:${Date.now()}`,
              title: request.title,
              detail: request.detail,
              instruction: request.instruction,
              quote: request.quote,
            });
          }}
          onHandoffToBookEdit={(prompt) => {
            // Keep stage recap open and shift it left while AI Book Edit slides out on the right.
            setBookEditPrefill({ text: prompt, nonce: Date.now() });
            setBookEditOpen(true);
          }}
        />
      ) : null}
    </div>
  );
}
