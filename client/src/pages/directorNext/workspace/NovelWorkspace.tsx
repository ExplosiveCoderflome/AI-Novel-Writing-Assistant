import { authorFeedback, createUiMessageError } from "../../../i18n/index.ts";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { getChapterContractPreview } from "@/api/directorNext";
import { ResizableWorkspace } from "@/components/layout/resizableWorkspace";
import { ResourceDirectory } from "./ResourceDirectory";
import type { ReaderQuoteLocateRequest } from "./studio/ReaderCurveSection";
import type { StudioTabKey } from "./studio/studioLocalCache";
import { ChapterReader } from "./ChapterReader";
import { ChapterInspectorRail, type ChapterInspectorTab } from "./ChapterInspectorRail";
import { ChapterReadingCurveBanner } from "./ChapterReadingCurveBanner";
import type { CompanionCurvePayload } from "./ChapterReaderCompanionTab";
import type { DirectorEditorRevisionFocus, DirectorEditorRevisionQueueItem } from "./editing/DirectorChapterEditor";
import { AssetDetail } from "./AssetDetail";
import { CharacterDrawer, type CharacterDrawerTab } from "./CharacterDrawer";
import { PlanningDetail, resolveChapterPlanningContext } from "./PlanningDetail";
import { resolveSelection } from "./model";
import type { Selection, WorkspaceBook } from "./model";
import { describeWorkspaceFocus, type WorkspaceFocusContext } from "./workspaceFocus";
import {resolveSavedReview} from "./review";
import {ReviewDetail} from "./ReviewDetail";
import type {DirectorGenerationSnapshot, DirectorWorkspaceActivity} from "@ai-novel/shared/types/director/generation";
import {followedWorkspaceSelection} from "../generation";
import {sameSelection} from "./planning";
import type {WorkspaceChapter} from "./model";
import {useReadingDisplayPreferences} from "./reading";
import {VolumeEmphasisProvider} from "./reading/VolumeSummaryEmphasis";
import {LedgerView} from "./ledgers";
import {CastTimeline} from "./characters/CastTimeline";
import { CharacterForwardAdjustDialog } from "./characters/CharacterForwardAdjustDialog";
import type { CharacterForwardPreview } from "@ai-novel/shared/types/characterForwardAdjustment";
import type { CharacterProfileImpactSuggestion } from "@ai-novel/shared/types/director/characterProfileImpact";
import {
  getOrCreateEditorDeviceIdentity,
  loadBookSessionFromStorage,
  resolveInitialWorkspaceSelection,
  saveBookSessionToStorage,
  type EditorReturnOrigin,
  type SavedBookSessionRecord,
  type SavedProseSelectionAnchor,
} from "./session";
import { useWorkspaceChapterProse } from "./useWorkspaceChapterProse";
const WorldMapView = lazy(()=>import("./visualizations").then(module=>({default:module.WorldMapView})));
const CharacterGraphView = lazy(()=>import("./visualizations").then(module=>({default:module.CharacterGraphView})));
const ProductionFlowView = lazy(()=>import("./visualizations").then(module=>({default:module.ProductionFlowView})));
const ReaderAndRevisionStudioView = lazy(()=>import("./studio").then(module=>({default:module.ReaderAndRevisionStudioView})));
const CHAPTER_REFERENCE_DOCK_MIN_WIDTH = 832;

export function NovelWorkspace({ book, preview = false, review, initialChapterId = null, returnOrigin = null, onLeaveReview, onOpenChapterReview, replanTarget, followGeneration = false, generation = null, activity, onEditChapter, onEditChapterWithFocus, editingChapterId = null, renderEmbeddedChapterEditor, onEditingChapterNavigate, onOpenStageSummary, onOpenBookEdit, editedChapter, onInlineChapterSaved, onInlineEditingChange, leaveGuardRef, onActiveChapterChange, onAdjustingCharacter, onOpenProseReview, openCharacterRequest, openChapterRequest, openStudioRequest, onConsumeOpenStudioRequest, onFocusContextChange, onChapterSelectionChange, onHandoffToBookEdit, onLocateQuote, onRequestDirectorOpenChange }: { book: WorkspaceBook; preview?: boolean; review?:URLSearchParams; initialChapterId?: string | null; returnOrigin?: EditorReturnOrigin | null; onLeaveReview?:()=>void; onOpenChapterReview?:()=>void; replanTarget?:{chapterId:string;planId:string|null}; followGeneration?:boolean; generation?:DirectorGenerationSnapshot|null; activity?:DirectorWorkspaceActivity; onEditChapter?:(chapterId:string)=>void; onEditChapterWithFocus?:(chapterId:string, revisionFocus?:DirectorEditorRevisionFocus|null, queue?:DirectorEditorRevisionQueueItem[], queueIndex?:number)=>void; editingChapterId?: string | null; renderEmbeddedChapterEditor?: (registerLeaveGuard: (guard: ((onConfirmLeave?: () => void) => boolean) | null) => void) => ReactNode; onEditingChapterNavigate?: (nextSelection: Selection) => void; onOpenStageSummary?:()=>void; onOpenBookEdit?:()=>void; editedChapter?:{id:string;revision:number}|null; onInlineChapterSaved?:(chapterId:string)=>Promise<void>|void; onInlineEditingChange?:(active:boolean)=>void; leaveGuardRef?: MutableRefObject<((onConfirmLeave?: () => void) => boolean) | null>; onActiveChapterChange?:(chapterId:string | null)=>void; onAdjustingCharacter?:(active:boolean)=>void; onOpenProseReview?:(suggestions:CharacterProfileImpactSuggestion[])=>void; openCharacterRequest?:{characterId:string;nonce:number}|null; openChapterRequest?:{chapterId:string;nonce:number;inspectorTab?:ChapterInspectorTab}|null; openStudioRequest?:{tab:StudioTabKey;branchingPrefill?:{forkAfterChapterOrder:number;authorQuestion:string;nonce:number};nonce:number}|null; onConsumeOpenStudioRequest?:(nonce:number)=>void; onFocusContextChange?:(focus:WorkspaceFocusContext|null)=>void; onChapterSelectionChange?:(chapterId:string, text:string | null, occurrenceIndex?:number)=>void; onHandoffToBookEdit?:(prompt:string)=>void; onLocateQuote?:(request:ReaderQuoteLocateRequest)=>void; onRequestDirectorOpenChange?:(open:boolean)=>void }) {
  useUiTranslation("directorNext");
  const {preferences: readingDisplay, updatePreferences: onReadingDisplayChange} = useReadingDisplayPreferences();
  const [characterAdjustment, setCharacterAdjustment] = useState<CharacterForwardPreview | null>(null);
  const [editingProfile, setEditingProfile] = useState(false);
  const [characterDrawerTab, setCharacterDrawerTab] = useState<CharacterDrawerTab>("profile");
  const [characterId, setCharacterId] = useState<string | null>(null);
  const [studioRequest, setStudioRequest] = useState<{tab:StudioTabKey;branchingPrefill?:{forkAfterChapterOrder:number;authorQuestion:string;nonce:number};nonce:number}|null>(null);
  const [activeStudioTab, setActiveStudioTab] = useState<StudioTabKey>("reader");
  const [chapterInspectorTab, setChapterInspectorTab] = useState<ChapterInspectorTab>("reference");
  const [returnToStudioTab, setReturnToStudioTab] = useState<"reader" | "second_draft" | null>(null);
  const [curveBannerOpen, setCurveBannerOpen] = useState(false);
  const [companionCurveData, setCompanionCurveData] = useState<CompanionCurvePayload | null>(null);
  const [externalLocateRequest, setExternalLocateRequest] = useState<{
    chapterId: string;
    quote: string;
    occurrenceIndex?: number;
    nonce: number;
  } | null>(null);
  useEffect(() => {
    if (!openStudioRequest) return;
    const apply = () => {
      setActiveStudioTab(openStudioRequest.tab);
      setStudioRequest(openStudioRequest);
      if (savedReview) onLeaveReview?.();
      setSelection({ kind: "reader_studio" });
      onRequestDirectorOpenChange?.(false);
      onConsumeOpenStudioRequest?.(openStudioRequest.nonce);
    };
    const activeChapterId = editingChapterId ?? (selection?.kind === "chapter" ? selection.id : null);
    if (activeChapterId && !canLeaveCurrentChapter(apply)) {
      return;
    }
    apply();
  }, [openStudioRequest?.nonce]);
  useEffect(() => {
    if (!openCharacterRequest?.characterId) return;
    setCharacterId(openCharacterRequest.characterId);
    setCharacterDrawerTab("profile");
    setEditingProfile(true);
  }, [openCharacterRequest]);
  const live = followGeneration && generation?.novelId === book.novel.id ? generation : null;
  // Planning/polling may not yet include the newly created chapter. The preview is read-only.
  const previewChapter: WorkspaceChapter | null = live ? {id:live.chapterId,order:live.chapterOrder,title:live.chapterTitle,
    content:null,wordCount:0,status:"generating",updatedAt:"",qualityDebt:null} : null;
  const displayBook = previewChapter && !book.chapters.some(row=>row.id===previewChapter.id)
    ? {...book,chapters:[...book.chapters,previewChapter].sort((a,b)=>a.order-b.order)} : book;
  const savedReview=review ? resolveSavedReview(book,review) : null;
  const followTarget = followedWorkspaceSelection(followGeneration, activity, live, displayBook);
  const followKey = followTarget ? `${followTarget.key}:${JSON.stringify(followTarget.selection)}` : null;
  const activeManuscriptId = book.revision?.activeManuscriptProjectId ?? null;
  const editorIdentity = useMemo(() => getOrCreateEditorDeviceIdentity(), []);
  const initialBookSession = useMemo(
    () => (preview ? null : loadBookSessionFromStorage(book.novel.id)),
    [book.novel.id, preview],
  );
  const bookSessionRef = useRef<SavedBookSessionRecord | null>(initialBookSession);
  const [selection, setSelection] = useState<Selection | null>(() =>
    resolveInitialWorkspaceSelection({
      book: displayBook,
      preview,
      explicitChapterId: initialChapterId,
      savedSession: initialBookSession,
      followSelection: followTarget?.selection ?? null,
    }),
  );
  const chapterLeaveGuardRef = useRef<((onConfirmLeave?: () => void) => boolean) | null>(null);
  const registerChapterLeaveGuard = useCallback((guard: ((onConfirmLeave?: () => void) => boolean) | null) => {
    chapterLeaveGuardRef.current = guard;
    if (leaveGuardRef) {
      leaveGuardRef.current = guard;
    }
  }, [leaveGuardRef]);
  const canLeaveCurrentChapter = useCallback((onConfirmLeave?: () => void) => {
    return chapterLeaveGuardRef.current ? chapterLeaveGuardRef.current(onConfirmLeave) : true;
  }, []);
  useEffect(() => {
    if (!replanTarget) return;
    const nextSelection: Selection = replanTarget.planId
      ? { kind: "plan", id: replanTarget.planId }
      : { kind: "chapter", id: replanTarget.chapterId };
    if (selection?.kind === nextSelection.kind && "id" in selection && selection.id === nextSelection.id) {
      setCharacterId(null);
      return;
    }
    const apply = () => {
      setSelection(nextSelection);
      setCharacterId(null);
    };
    if (!canLeaveCurrentChapter(apply)) return;
    apply();
  }, [canLeaveCurrentChapter, replanTarget?.chapterId, replanTarget?.planId]);
  useEffect(() => {
    if (!openChapterRequest?.chapterId) return;
    const apply = () => {
      if (openChapterRequest.inspectorTab) {
        setChapterInspectorTab(openChapterRequest.inspectorTab);
        setChapterReferencePreference(true);
        if (openChapterRequest.inspectorTab === "reader" || openChapterRequest.inspectorTab === "second_draft") {
          onRequestDirectorOpenChange?.(false);
        }
      }
      setSelection({ kind: "chapter", id: openChapterRequest.chapterId });
      setCharacterId(null);
    };
    if (selection?.kind === "chapter" && selection.id === openChapterRequest.chapterId) {
      if (openChapterRequest.inspectorTab) {
        setChapterInspectorTab(openChapterRequest.inspectorTab);
        setChapterReferencePreference(true);
        if (openChapterRequest.inspectorTab === "reader" || openChapterRequest.inspectorTab === "second_draft") {
          onRequestDirectorOpenChange?.(false);
        }
      }
      setCharacterId(null);
      return;
    }
    if (!canLeaveCurrentChapter(apply)) return;
    apply();
  }, [canLeaveCurrentChapter, openChapterRequest]);
  const selected = resolveSelection(selection, displayBook);
  const persistBookSession = (patch?: {
    scrollTop?: { chapterId: string; value: number };
    selectionAnchor?: { chapterId: string; anchor: SavedProseSelectionAnchor | null };
  }) => {
    if (preview || !book.novel.id) return;
    const prev = bookSessionRef.current;
    const scrollTopByChapter = { ...(prev?.scrollTopByChapter ?? {}) };
    if (patch?.scrollTop) {
      scrollTopByChapter[patch.scrollTop.chapterId] = Math.max(0, Math.round(patch.scrollTop.value));
    }
    const selectionRangeByChapter = { ...(prev?.selectionRangeByChapter ?? {}) };
    if (patch?.selectionAnchor) {
      if (patch.selectionAnchor.anchor) {
        selectionRangeByChapter[patch.selectionAnchor.chapterId] = patch.selectionAnchor.anchor;
      } else {
        delete selectionRangeByChapter[patch.selectionAnchor.chapterId];
      }
    }
    const selectedChapter = selected.kind === "chapter"
      ? displayBook.chapters.find((row) => row.id === selected.id) ?? null
      : null;
    const nextRecord: SavedBookSessionRecord = {
      schemaVersion: 1,
      novelId: book.novel.id,
      activeManuscriptId,
      selection: selected,
      chapterId: selectedChapter?.id ?? prev?.chapterId ?? null,
      chapterOrder: selectedChapter?.order ?? prev?.chapterOrder ?? null,
      scrollTopByChapter,
      selectionRangeByChapter,
      returnOrigin: returnOrigin ?? prev?.returnOrigin ?? null,
      deviceId: editorIdentity.deviceId,
      deviceLabel: editorIdentity.deviceLabel,
      tabId: editorIdentity.tabId,
      savedAt: new Date().toISOString(),
    };
    bookSessionRef.current = nextRecord;
    saveBookSessionToStorage(nextRecord);
  };
  useEffect(() => {
    if (preview || !book.novel.id) return;
    persistBookSession();
  }, [book.novel.id, activeManuscriptId, preview, returnOrigin?.path, JSON.stringify(selected)]);
  const focusLocale = uiI18n.resolvedLanguage === "en" ? "en" : "zh-CN";
  const workspaceFocus = useMemo(
    () => describeWorkspaceFocus(selected, displayBook, characterId, focusLocale),
    [selected, displayBook, characterId, focusLocale],
  );
  useEffect(() => {
    onFocusContextChange?.(workspaceFocus);
  }, [onFocusContextChange, workspaceFocus?.label, workspaceFocus?.context]);
  const reviewChapterId=savedReview?.executions?.[0]?.id ?? savedReview?.chapters?.[0]?.id;
  const directorySelected:Selection=savedReview?.plan ? {kind:"plan",id:savedReview.plan.id}
    : reviewChapterId ? {kind:"chapter",id:reviewChapterId} : selected;
  const chapter = selected.kind === "chapter" ? displayBook.chapters.find(row => row.id === selected.id) : null;
  const chapterProse = useWorkspaceChapterProse({
    novelId: book.novel.id,
    activeManuscriptProjectId: activeManuscriptId,
    chapter: chapter ?? null,
    preview,
  });
  useEffect(() => {
    onActiveChapterChange?.(chapter?.id ?? null);
  }, [chapter?.id, onActiveChapterChange]);
  const editChapter = !preview && onEditChapter ? onEditChapter : undefined;
  const canEditChapter = chapter && book.chapters.some(row=>row.id===chapter.id);
  const contentViewport = useRef<HTMLElement | null>(null);
  const handledFollowKey = useRef<string | null>(null);

  // Restore saved scroll position when opening/returning to a chapter and persist scroll changes.
  useEffect(() => {
    if (preview || !chapter || live?.state === "writing") return;
    const viewport = contentViewport.current;
    if (!viewport) return;
    const savedScrollTop = bookSessionRef.current?.scrollTopByChapter?.[chapter.id];
    if (typeof savedScrollTop === "number" && savedScrollTop > 0) {
      requestAnimationFrame(() => {
        if (contentViewport.current) {
          contentViewport.current.scrollTop = savedScrollTop;
        }
      });
    }
    let timer: number | null = null;
    const handleScroll = () => {
      if (timer !== null) window.clearTimeout(timer);
      const top = viewport.scrollTop;
      timer = window.setTimeout(() => {
        persistBookSession({ scrollTop: { chapterId: chapter.id, value: top } });
      }, 220);
    };
    viewport.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      viewport.removeEventListener("scroll", handleScroll);
      if (timer !== null) window.clearTimeout(timer);
      persistBookSession({ scrollTop: { chapterId: chapter.id, value: viewport.scrollTop } });
    };
  }, [chapter?.id, live?.state, preview]);
  useEffect(() => {
    if (!followGeneration) {
      handledFollowKey.current = null;
      return;
    }
    if (!followTarget || !followKey || handledFollowKey.current === followKey) return;
    // Keep the selected character in view. A focus seen while the drawer is open has already been handled.
    handledFollowKey.current = followKey;
    if (characterId) return;
    setSelection(followTarget.selection);
    setReadingOrder(followTarget.selection.kind === "chapter" ? live?.chapterOrder ?? null : null);
    if (followTarget.selection.kind !== "chapter" && contentViewport.current) contentViewport.current.scrollTop = 0;
    if (savedReview) onLeaveReview?.();
    // Focus once per stage/execution or when the target becomes available; never on every token/poll.
  }, [followKey, followGeneration, characterId]);
  const [readingOrder, setReadingOrder] = useState<number | null>(() => chapter?.order ?? null);
  const [directoryOpen, setDirectoryOpen] = useState(true);
  const [chapterReferencePreference, setChapterReferencePreference] = useState<boolean | null>(null);
  const [canDockChapterReference, setCanDockChapterReference] = useState(false);
  const [chapterPaneNode, setChapterPaneNode] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!chapterPaneNode) {
      return undefined;
    }
    const syncDockable = () => {
      setCanDockChapterReference(chapterPaneNode.clientWidth >= CHAPTER_REFERENCE_DOCK_MIN_WIDTH);
    };
    syncDockable();
    if (typeof ResizeObserver === "undefined") {
      return undefined;
    }
    const observer = new ResizeObserver(syncDockable);
    observer.observe(chapterPaneNode);
    return () => observer.disconnect();
  }, [chapterPaneNode]);
  const chapterReferenceOpen = chapterReferencePreference ?? canDockChapterReference;
  const character = book.materials.characters.find(row => row.id === characterId);
  const chapterContext = useMemo(
    () => (chapter ? resolveChapterPlanningContext(displayBook, chapter.id) : null),
    [chapter, displayBook],
  );
  const chapterContractRevision = chapter
    ? JSON.stringify([chapterContext?.plan ?? null, chapter.updatedAt])
    : "";
  const chapterContractQuery = useQuery({
    queryKey: ["chapter-contract-preview", book.novel.id, chapter?.id ?? "", chapterContractRevision],
    queryFn: async () => {
      const result = await getChapterContractPreview(book.novel.id, chapter!.id);
      if (!result.data) throw (result.error ? new Error(result.error) : createUiMessageError(authorFeedback("contractPreview")));
      return result.data;
    },
    enabled: !preview && Boolean(chapter && canEditChapter),
    staleTime: 0,
    retry: false,
  });
  function setAdjustment(value: CharacterForwardPreview | null) {
    setCharacterAdjustment(value);
    onAdjustingCharacter?.(value !== null);
  }
  function setProfileEditing(editing: boolean) {
    setEditingProfile(editing);
    onAdjustingCharacter?.(editing);
  }
  function applySelection(item: Selection) {
    if (savedReview) onLeaveReview?.();
    if (chapter) setReadingOrder(chapter.order);
    if (selected.kind === "reader_studio" && item.kind !== "reader_studio") {
      setStudioRequest(null);
    }
    if (item.kind === "reader_studio") {
      onRequestDirectorOpenChange?.(false);
    }
    if (item.kind !== "chapter") {
      setReturnToStudioTab(null);
    }
    if (editingChapterId) {
      onEditingChapterNavigate?.(item);
    }
    setSelection(item);
    if (item.kind === "chapter") setReadingOrder(book.chapters.find(row => row.id === item.id)?.order ?? null);
  }
  function select(item: Selection) {
    const activeChapterId = editingChapterId ?? chapter?.id;
    const switchingAwayFromCurrentChapter = Boolean(
      activeChapterId && !(item.kind === "chapter" && item.id === activeChapterId),
    );
    if (switchingAwayFromCurrentChapter && !canLeaveCurrentChapter(() => applySelection(item))) {
      return;
    }
    applySelection(item);
  }
  function openChapterInspectorTab(tab: ChapterInspectorTab) {
    if (chapterReferenceOpen && chapterInspectorTab === tab) {
      setChapterReferencePreference(false);
      return;
    }
    setChapterInspectorTab(tab);
    setChapterReferencePreference(true);
    if (tab === "reader" || tab === "second_draft") {
      onRequestDirectorOpenChange?.(false);
    }
  }
  function inspectChapterInProse(
    chapterId: string,
    tab: "reader" | "second_draft",
    quote?: string,
    occurrenceIndex?: number,
  ) {
    const apply = () => {
      if (savedReview) onLeaveReview?.();
      setStudioRequest(null);
      setReturnToStudioTab(tab);
      setChapterInspectorTab(tab);
      setChapterReferencePreference(true);
      onRequestDirectorOpenChange?.(false);
      setSelection({ kind: "chapter", id: chapterId });
      setReadingOrder(displayBook.chapters.find((row) => row.id === chapterId)?.order ?? null);
      if (quote?.trim()) {
        setExternalLocateRequest({
          chapterId,
          quote: quote.trim(),
          occurrenceIndex,
          nonce: Date.now(),
        });
      }
    };
    const activeChapterId = editingChapterId ?? chapter?.id;
    if (activeChapterId && activeChapterId !== chapterId && !canLeaveCurrentChapter(apply)) {
      return;
    }
    apply();
  }
  function openStudioTab(tab: StudioTabKey) {
    const nonce = Date.now();
    const apply = () => {
      setReturnToStudioTab(null);
      setActiveStudioTab(tab);
      setStudioRequest({ tab, nonce });
      applySelection({ kind: "reader_studio" });
    };
    const activeChapterId = editingChapterId ?? chapter?.id;
    if (activeChapterId && !canLeaveCurrentChapter(apply)) {
      return;
    }
    apply();
  }
  function switchChapterFromInspector(chapterId: string, locateQuote?: string, occurrenceIndex?: number) {
    const apply = () => {
      if (savedReview) onLeaveReview?.();
      setSelection({ kind: "chapter", id: chapterId });
      setReadingOrder(displayBook.chapters.find((row) => row.id === chapterId)?.order ?? null);
      if (locateQuote?.trim()) {
        setExternalLocateRequest({
          chapterId,
          quote: locateQuote.trim(),
          occurrenceIndex,
          nonce: Date.now(),
        });
      }
    };
    const activeChapterId = editingChapterId ?? chapter?.id;
    if (activeChapterId && activeChapterId !== chapterId && !canLeaveCurrentChapter(apply)) {
      return;
    }
    apply();
  }
  function openCharacter(id: string, editProfile = false, initialTab: CharacterDrawerTab = "profile") {
    if (chapter) setReadingOrder(chapter.order);
    setCharacterId(id);
    setCharacterDrawerTab(initialTab);
    setProfileEditing(editProfile);
  }
  const directory = <aside className={directoryOpen ? "flex h-full min-h-0 flex-col" : "shrink-0"}>
      <div className="mb-2 flex shrink-0 items-center justify-between gap-2 px-2">
        {directoryOpen && <h2 className="text-lg font-semibold tracking-tight">{uiI18n.t("navigationBookDirectory", {ns: "directorNext"})}</h2>}
        <button type="button" onClick={()=>setDirectoryOpen(open=>!open)} aria-expanded={directoryOpen}
          aria-label={directoryOpen ? uiI18n.t("collapseBookDirectory", {ns: "directorNext"}) : uiI18n.t("showBookDirectory", {ns: "directorNext"})} title={directoryOpen ? uiI18n.t("collapseBookDirectory", {ns: "directorNext"}) : uiI18n.t("showBookDirectory", {ns: "directorNext"})}
          className="inline-flex min-h-9 min-w-9 items-center justify-center gap-2 rounded-md px-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">
          {directoryOpen ? <PanelLeftClose aria-hidden="true" className="size-4"/> : <><PanelLeftOpen aria-hidden="true" className="size-4"/>{uiI18n.t("showBookDirectory", {ns: "directorNext"})}</>}
        </button>
      </div>
      {directoryOpen ? (
        <ResourceDirectory
          book={displayBook}
          selected={directorySelected}
          onSelect={select}
          activeStudioTab={activeStudioTab}
          onSelectStudioTab={openStudioTab}
        />
      ) : null}
    </aside>;
  const showEmbeddedEditor = Boolean(
    editingChapterId
    && renderEmbeddedChapterEditor
    && (savedReview || chapter?.id === editingChapterId),
  );
  const content = showEmbeddedEditor && renderEmbeddedChapterEditor ? (
    <div className="flex h-full max-h-[75dvh] min-h-0 min-w-0 flex-1 flex-col overflow-hidden md:max-h-none">
      {renderEmbeddedChapterEditor(registerChapterLeaveGuard)}
    </div>
  ) : savedReview ? <section key={review?.toString()} className="h-full max-h-[75dvh] min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain pb-6 md:max-h-none"><ReviewDetail book={book} review={savedReview} readingDisplay={readingDisplay} onReadingDisplayChange={onReadingDisplayChange} onOpenChapter={onLeaveReview ? id=>select({kind:"chapter",id}) : undefined} onEditChapter={editChapter} onOpenStageSummary={onOpenStageSummary} onOpenBookEdit={onOpenBookEdit}/></section>
    : chapter ? (() => {
      const showCurveBanner =
        chapterReferenceOpen
        && chapterInspectorTab === "reader"
        && curveBannerOpen
        && Boolean(companionCurveData && companionCurveData.readingCurve.length > 0);
      const proseSection = (
        <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
          {showCurveBanner && companionCurveData ? (
            <ChapterReadingCurveBanner
              readingCurve={companionCurveData.readingCurve}
              dropZones={companionCurveData.dropZones}
              activeChapterId={chapter.id}
              activeChapterOrder={chapter.order}
              preview={preview}
              onSelectChapter={(targetChapterId) => switchChapterFromInspector(targetChapterId)}
              onHandoffToBookEdit={preview ? undefined : onHandoffToBookEdit}
              onCollapse={() => setCurveBannerOpen(false)}
            />
          ) : null}
          <section
            ref={contentViewport}
            data-chapter-scroll-viewport
            key={`chapter-${chapter.id}`}
            className="h-full min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain pb-6"
          >
          <ChapterReader
            key={`${chapter.id}:${editedChapter?.id===chapter.id ? editedChapter.revision : 0}`}
            novelId={book.novel.id}
            activeManuscriptId={activeManuscriptId}
            chapter={chapter}
            chapters={displayBook.chapters}
            characters={book.materials.characters}
            chapterContext={chapterContext}
            contractPreview={chapterContractQuery.data ?? null}
            referenceOpen={chapterReferenceOpen}
            activeInspectorTab={chapterReferenceOpen ? chapterInspectorTab : null}
            onToggleReference={() => openChapterInspectorTab("reference")}
            onSelectInspectorTab={openChapterInspectorTab}
            externalLocateRequest={
              externalLocateRequest && externalLocateRequest.chapterId === chapter.id
                ? externalLocateRequest
                : null
            }
            onSelect={select}
            onOpenChapterReview={onOpenChapterReview}
            onCharacter={openCharacter}
            onTalkToCharacter={preview ? undefined : id => openCharacter(id, false, "dialogue")}
            onChapter={id => select({kind:"chapter",id})}
            generation={live?.chapterId===chapter.id ? live : null}
            followGeneration={followGeneration}
            readingDisplay={readingDisplay}
            onReadingDisplayChange={onReadingDisplayChange}
            onEdit={canEditChapter ? editChapter : undefined}
            canInlineEdit={!preview && Boolean(canEditChapter)}
            proseLoading={chapterProse.loading}
            proseLoadError={chapterProse.error}
            onRetryLoadProse={preview ? undefined : () => { void chapterProse.reloadChapterProse(chapter.id); }}
            onInlineSaved={onInlineChapterSaved}
            onInlineEditingChange={onInlineEditingChange}
            registerLeaveGuard={registerChapterLeaveGuard}
            initialSelectionAnchor={bookSessionRef.current?.selectionRangeByChapter?.[chapter.id] ?? null}
            onSelectionAnchorChange={preview ? undefined : (anchor) => persistBookSession({ selectionAnchor: { chapterId: chapter.id, anchor } })}
            onSelectionTextChange={preview || !onChapterSelectionChange ? undefined : (text, occ) => onChapterSelectionChange(chapter.id, text, occ)}
            onHandoffToBookEdit={preview ? undefined : onHandoffToBookEdit}
            onHandoffToStoryBranching={preview ? undefined : (request) => {
              const nonce = Date.now();
              setStudioRequest({ tab: "branching", branchingPrefill: { ...request, nonce }, nonce });
              select({ kind: "reader_studio" });
            }}
          />
          </section>
        </div>
      );
      const inspectorRail = (
        <ChapterInspectorRail
          novelId={book.novel.id}
          chapter={chapter}
          chapters={displayBook.chapters}
          preview={preview}
          activeTab={chapterInspectorTab}
          onTabChange={(nextTab) => {
            setChapterInspectorTab(nextTab);
            if (nextTab === "reader" || nextTab === "second_draft") {
              onRequestDirectorOpenChange?.(false);
            }
          }}
          returnToStudioTab={returnToStudioTab}
          onReturnToStudio={openStudioTab}
          onOpenStudioTab={openStudioTab}
          plan={chapterContext?.plan}
          contractPreview={chapterContractQuery.data ?? null}
          contractLoading={chapterContractQuery.isPending && !preview && Boolean(canEditChapter)}
          contractError={chapterContractQuery.isError}
          docked={canDockChapterReference}
          closeOnEscape={!canDockChapterReference}
          onClose={() => setChapterReferencePreference(false)}
          curveBannerOpen={curveBannerOpen}
          onToggleCurveBanner={() => setCurveBannerOpen((open) => !open)}
          onCurveDataChange={setCompanionCurveData}
          onSwitchChapter={switchChapterFromInspector}
          onLocateQuoteInChapter={(quote, occurrenceIndex) => {
            setExternalLocateRequest({
              chapterId: chapter.id,
              quote,
              occurrenceIndex,
              nonce: Date.now(),
            });
          }}
          onOpenChapterDeepEdit={preview ? undefined : (onEditChapterWithFocus ?? ((targetChapterId) => editChapter?.(targetChapterId)))}
          onHandoffToBookEdit={preview ? undefined : onHandoffToBookEdit}
        />
      );
      return (
        <div
          ref={setChapterPaneNode}
          className="relative flex h-full max-h-[75dvh] min-h-0 min-w-0 flex-1 overflow-hidden [container-type:inline-size] md:max-h-none"
        >
          <ResizableWorkspace
            id="director-chapter-inspector-layout"
            className="h-full min-h-0 flex-1"
            label={uiI18n.t("readerStudio.inspector.resizeRailLabel", { ns: "directorNext" })}
            defaultLeft={68}
            minLeft={420}
            minRight={280}
            breakpoint={CHAPTER_REFERENCE_DOCK_MIN_WIDTH}
            anchorSide="right"
            left={proseSection}
            right={chapterReferenceOpen && canDockChapterReference ? inspectorRail : null}
          />
          {chapterReferenceOpen && !canDockChapterReference ? (
            <div className="absolute inset-y-0 right-0 z-30 w-[min(25rem,100%)] shadow-xl">
              {inspectorRail}
            </div>
          ) : null}
        </div>
      );
    })()
    : <section ref={contentViewport} data-chapter-scroll-viewport key={selected.kind + (selected.kind === "beat" ? selected.volumeId : "") + ("id" in selected ? selected.id : "")} className="h-full max-h-[75dvh] min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain pb-6 md:max-h-none">
      {followTarget && sameSelection(selected, followTarget.selection) && selected.kind !== "chapter" && activity?.focus ? <p role="status" className="mb-4 px-2 text-xs leading-6 text-muted-foreground sm:px-6"><UiText namespace="directorNext" messageKey="viewingGeneratedMaterialsNotice" values={{label: (activity.focus.label)}} /></p> : null}
      <PlanningDetail book={book} selected={selected} onSelect={select} onOpenChapterReview={onOpenChapterReview} />
      {selected.kind === "production_flow" ? <Suspense fallback={<p className="px-6 text-sm text-muted-foreground">{uiI18n.t("loadingProductionFlow", {ns: "directorNext"})}</p>}><ProductionFlowView book={book} preview={preview} onSelectAsset={select} onEditChapter={editChapter}/></Suspense>
        : selected.kind === "reader_studio" ? <Suspense fallback={<p className="px-6 text-sm text-muted-foreground">{uiI18n.t("readerStudio.loading", {ns: "directorNext"})}</p>}><ReaderAndRevisionStudioView key={book.novel.id} book={book} preview={preview} initialStudioRequest={studioRequest} onConsumeStudioRequest={(nonce) => setStudioRequest((current) => (current?.nonce === nonce ? null : current))} onActiveTabChange={setActiveStudioTab} onHandoffToBookEdit={preview ? undefined : onHandoffToBookEdit} onLocateQuote={preview ? undefined : (request) => { if (displayBook.chapters.some((row) => row.id === request.chapterId)) { inspectChapterInProse(request.chapterId, "reader", request.quote, request.occurrenceIndex); } else { onLocateQuote?.(request); } }} onInspectChapterInProse={preview ? undefined : inspectChapterInProse} onOpenChapterDeepEdit={preview ? undefined : (onEditChapterWithFocus ?? ((targetChapterId) => editChapter?.(targetChapterId)))} onOpenProductionFlow={() => { onRequestDirectorOpenChange?.(true); select({ kind: "production_flow" }); }} /></Suspense>
        : selected.kind === "world_map" ? <Suspense fallback={<p className="px-6 text-sm text-muted-foreground">{uiI18n.t("loadingWorldMap", {ns: "directorNext"})}</p>}><WorldMapView book={book} preview={preview} onOpenWorld={()=>select({kind:"world"})}/></Suspense>
        : selected.kind === "character_graph" ? <Suspense fallback={<p className="px-6 text-sm text-muted-foreground">{uiI18n.t("loadingCharacterGraph", {ns: "directorNext"})}</p>}><CharacterGraphView book={book} preview={preview} onOpenCharacter={id=>select({kind:"character",id})}/></Suspense>
        : selected.kind === "character_timeline" ? <CastTimeline book={book} onSelect={select} preview={preview}/>
        : selected.kind === "foreshadowing" || selected.kind === "resources" || selected.kind === "character_resources" ? <LedgerView book={book} selection={selected} onSelect={select} preview={preview}/>
        : selected.kind === "beat" || selected.kind === "plan" || (selected.kind === "volume" && book.planning) ? null : <AssetDetail book={book} selected={selected} onCharacter={openCharacter}
          onTalkToCharacter={preview ? undefined : id => openCharacter(id, false, "dialogue")}
          onEditCharacter={id => openCharacter(id, true)} onSelect={select} onSelectStudioTab={openStudioTab} onHandoffToBookEdit={preview ? undefined : onHandoffToBookEdit} preview={preview} />}
    </section>;
  const showVolumeSummary = savedReview ? savedReview.type === "volume_strategy" : selected.kind === "volumes" || selected.kind === "volume";
  const readingPane = showVolumeSummary && !preview ? <VolumeEmphasisProvider book={book}>{content}</VolumeEmphasisProvider> : content;
  return <div className="flex min-h-0 min-w-0 flex-1 flex-col">
    {directoryOpen ? <ResizableWorkspace id="director-resource-layout" className="min-h-0 flex-1" label={uiI18n.t("adjustDirectoryWidth", {ns: "directorNext"})} defaultLeft={20} minLeft={180} minRight={340} breakpoint={560} left={directory} right={readingPane}/> : <>{directory}{readingPane}</>}
    {character ? <CharacterDrawer key={character.id} book={book} character={character} readingOrder={chapter?.order ?? readingOrder} preview={preview} initialTab={characterDrawerTab} onClose={() => {if (!characterAdjustment) setCharacterId(null);}} onChapter={id => select({kind:"chapter",id})} onPlan={id => select({kind:"plan",id})} onResources={id=>{setCharacterId(null);select({kind:"character_resources",id});}} onAdjust={preview ? undefined : setAdjustment}
      onHandoffToBookEdit={preview ? undefined : onHandoffToBookEdit}
      onOpenProseReview={suggestions => {setCharacterId(null); onOpenProseReview?.(suggestions);}}
      editingProfile={editingProfile} onProfileEditingChange={setProfileEditing}/> : null}
    {character && characterAdjustment ? <CharacterForwardAdjustDialog novelId={book.novel.id} character={character} initialPreview={characterAdjustment} onClose={() => setAdjustment(null)}/> : null}
  </div>;
}
