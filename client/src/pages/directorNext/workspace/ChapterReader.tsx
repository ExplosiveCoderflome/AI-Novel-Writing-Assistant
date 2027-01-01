import {provenanceLabel, provenanceHint} from "@/lib/prosePresentation";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue, formatNumber, createUiMessageError, createUiFeedback, presentUiFeedback, type UiFeedback } from "@/i18n";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, BookMarked, BookOpenCheck, CircleHelp, Eye, History, Lock, LockOpen, Maximize2, Pencil, Sparkles, Users, Wand2 } from "lucide-react";
import type { ChapterInspectorTab } from "./ChapterInspectorRail";
import { ActionTooltip } from "../components/ActionTooltip";
import { isChapterContentUnloaded } from "@ai-novel/shared/types/director/workspaceStatus";
import type { ChapterEditorCandidate } from "@ai-novel/shared/types/novel";
import type { ChapterContractPreview } from "@ai-novel/shared/types/director/chapterContract/preview";
import type { HumanStyleIssueTag } from "@ai-novel/shared/types/styleEngine";
import { Button } from "@/components/ui/button";
import {
  getNovelHumanStyleFeedback,
  previewChapterAiRevision,
  recordNovelHumanStyleFeedback,
  removeNovelHumanStyleFeedback,
  setNovelChapterProvenance,
  updateNovelChapter,
} from "@/api/novel/chapters";
import type { Selection, WorkspaceBook, WorkspaceChapter } from "./model";
import type { ChapterPlanningContext } from "./PlanningDetail";
import { beatSelection } from "./planning";
import type { DirectorGenerationSnapshot } from "@ai-novel/shared/types/director/generation";
import { ReadingDisplaySettings, readingTextStyle, type ReadingDisplayPreferences } from "./reading";
import { InlineChapterBodyEditor } from "./editing/InlineChapterBodyEditor";
import { ChapterModeSwitch } from "./editing/ChapterModeSwitch";
import { useDraftWordCount } from "@/pages/novels/components/chapterEditor/largeDocument";
import { SelectionFeedbackPanel } from "./editing/SelectionFeedbackPanel";
import { BookFeedbackRulesDrawer } from "./editing/BookFeedbackRulesDrawer";
import { promoteMarkedProseFeedback } from "@/pages/novels/components/chapterEditor/feedback/promoteFeedback";
import { ChapterVersionsDialog } from "./history/ChapterVersionsDialog";
import { WorkspaceSurface } from "./WorkspaceSurface";
import { resolveWorkspaceChapterProvenance } from "./chapterProvenance";
import { ChapterChangeReportPanel } from "./changes/ChapterChangeReportPanel";
import { locateEvidenceParagraph } from "./changes/proseEvidenceLocate";
import {
  ChapterDraftSessionBanner,
  useChapterEditorSession,
  type SavedChapterDraftRecord,
  type SavedProseSelectionAnchor,
} from "./session";
import { shouldHydrateChapterEdition } from "./chapterProseLoader";
import {
  AuthorPreferenceCandidateBanner,
  HistoricalChapterImpactBanner,
  useHistoricalChapterImpact,
  useManualEditPreferenceProposal,
} from "@/components/chapterEditing";
import { ManuscriptReviewDialog } from "./studio/ManuscriptReviewDialog";
import {
  buildHumanFeedbackInstruction,
  buildHumanFeedbackRepairBrief,
  buildParagraphWindowFromRange,
  countQuoteOccurrencesBeforeOffset,
  resolveSelectedProseRange,
  splitParagraphRanges,
  type SelectedProseRange,
} from "./selectionRange";

export function ChapterReader({
  novelId,
  activeManuscriptId = null,
  chapter,
  characters,
  chapterContext = null,
  contractPreview = null,
  referenceOpen = false,
  activeInspectorTab = null,
  onToggleReference,
  onSelectInspectorTab,
  externalLocateRequest = null,
  onSelect,
  onOpenChapterReview,
  onCharacter,
  onTalkToCharacter,
  onChapter,
  chapters,
  generation = null,
  followGeneration = false,
  readingDisplay,
  onReadingDisplayChange,
  onEdit,
  canInlineEdit = false,
  proseLoading = false,
  proseLoadError = null,
  onRetryLoadProse,
  onInlineSaved,
  onInlineEditingChange,
  registerLeaveGuard,
  initialSelectionAnchor = null,
  onSelectionAnchorChange,
  onSelectionTextChange,
  onHandoffToBookEdit,
  onHandoffToStoryBranching,
}: {
  novelId: string;
  activeManuscriptId?: string | null;
  chapter: WorkspaceChapter;
  characters: WorkspaceBook["materials"]["characters"];
  chapterContext?: ChapterPlanningContext | null;
  contractPreview?: ChapterContractPreview | null;
  referenceOpen?: boolean;
  activeInspectorTab?: ChapterInspectorTab | null;
  onToggleReference?: () => void;
  onSelectInspectorTab?: (tab: ChapterInspectorTab) => void;
  externalLocateRequest?: { quote: string; occurrenceIndex?: number; nonce: number } | null;
  onSelect?: (item: Selection) => void;
  onOpenChapterReview?: () => void;
  onCharacter: (id: string) => void;
  onTalkToCharacter?: (id: string) => void;
  onChapter: (id: string) => void;
  chapters: WorkspaceChapter[];
  generation?: DirectorGenerationSnapshot | null;
  followGeneration?: boolean;
  readingDisplay: ReadingDisplayPreferences;
  onReadingDisplayChange: (next: ReadingDisplayPreferences) => void;
  onEdit?: (chapterId: string) => void;
  canInlineEdit?: boolean;
  proseLoading?: boolean;
  proseLoadError?: string | null;
  onRetryLoadProse?: () => void;
  onInlineSaved?: (chapterId: string) => Promise<void> | void;
  onInlineEditingChange?: (active: boolean) => void;
  registerLeaveGuard?: (guard: (() => boolean) | null) => void;
  initialSelectionAnchor?: SavedProseSelectionAnchor | null;
  onSelectionAnchorChange?: (anchor: SavedProseSelectionAnchor | null) => void;
  onSelectionTextChange?: (text: string | null, occurrenceIndex?: number) => void;
  onHandoffToBookEdit?: (prompt: string) => void;
  onHandoffToStoryBranching?: (request: { forkAfterChapterOrder: number; authorQuestion: string }) => void;
}) {
  useUiTranslation("directorNext");
  // Keep the opened edition while polling. Updating prose is an explicit reader action.
  const queryClient = useQueryClient();
  const [edition, setEdition] = useState(chapter);
  const [isEditing, setIsEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState(chapter.title);
  const [draftContent, setDraftContent] = useState(chapter.content ?? "");
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [saveError, setSaveError] = useState<UiFeedback | null>(null);
  const [lockError, setLockError] = useState<UiFeedback | null>(null);
  const [savedNotice, setSavedNotice] = useState<UiFeedback | null>(null);
  const [selectedRange, setSelectedRange] = useState<SelectedProseRange | null>(null);
  const [issueTags, setIssueTags] = useState<HumanStyleIssueTag[]>([]);
  const [feedbackNote, setFeedbackNote] = useState("");
  const [selectionCandidates, setSelectionCandidates] = useState<ChapterEditorCandidate[]>([]);
  const [activeCandidateId, setActiveCandidateId] = useState<string | null>(null);
  const [macroAlignmentNote, setMacroAlignmentNote] = useState<string | null>(null);
  const [selectionError, setSelectionError] = useState<UiFeedback | null>(null);
  const [selectionAnchor, setSelectionAnchor] = useState<{ top: number; placement: "below" | "above" } | null>(null);
  const [showRulesDrawer, setShowRulesDrawer] = useState(false);
  const [showCharactersTray, setShowCharactersTray] = useState(false);
  const [showReviewDebt, setShowReviewDebt] = useState(false);
  const [showSelectionHint, setShowSelectionHint] = useState(false);
  const [highlightedParagraphIndex, setHighlightedParagraphIndex] = useState<number | null>(null);
  const [locateNotice, setLocateNotice] = useState<string | null>(null);
  const [ambiguousLocate, setAmbiguousLocate] = useState<{ indices: number[]; cursor: number } | null>(null);
  const [showVersionsDialog, setShowVersionsDialog] = useState(false);
  const [showFocusedReviewDialog, setShowFocusedReviewDialog] = useState(false);
  const [loadedFromVersionHistory, setLoadedFromVersionHistory] = useState(false);
  const [restoredCursor, setRestoredCursor] = useState<{ start: number; end: number } | null>(null);
  const handledExternalLocateNonceRef = useRef<number | null>(null);
  const proseContainerRef = useRef<HTMLDivElement>(null);
  const proseRef = useRef<HTMLDivElement>(null);
  const feedbackPanelRef = useRef<HTMLDivElement>(null);
  const interactingWithFeedbackPanelRef = useRef(false);
  const isPointerSelectingRef = useRef(false);
  const selectionDebounceTimerRef = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null);

  const isPreview = novelId === "preview";
  const hasDownstreamChapters = useMemo(() => chapters.some((ch) => ch.order > edition.order), [chapters, edition.order]);
  const preferenceProposal = useManualEditPreferenceProposal({ novelId, chapterOrder: edition.order, enabled: !isPreview });
  const historicalImpact = useHistoricalChapterImpact({ novelId, enabled: !isPreview });
  const feedbackQuery = useQuery({
    queryKey: ["directorBookHumanFeedback", novelId],
    queryFn: () => getNovelHumanStyleFeedback(novelId),
    enabled: !isPreview && Boolean(novelId),
    retry: false,
  });

  const clearLocateState = useCallback(() => {
    setAmbiguousLocate(null);
    setLocateNotice(null);
    setHighlightedParagraphIndex(null);
  }, []);

  useEffect(() => {
    const decision = shouldHydrateChapterEdition({
      currentEdition: edition,
      incomingChapter: chapter,
      isEditing,
      followGeneration,
    });
    if (!decision.hydrate) return;
    setEdition(chapter);
    setDraftTitle(chapter.title);
    setDraftContent(chapter.content ?? "");
    setLoadedFromVersionHistory(false);
    clearLocateState();
  }, [chapter, clearLocateState, edition, followGeneration, isEditing]);

  useEffect(() => {
    onInlineEditingChange?.(isEditing);
    return () => {
      if (isEditing) onInlineEditingChange?.(false);
    };
  }, [isEditing, onInlineEditingChange]);

  const live = followGeneration && generation?.chapterId === chapter.id ? generation : null;
  const isWriting = live?.state === "writing";
  const proseUnloaded = isChapterContentUnloaded(edition);
  const content = live?.content ?? edition.content;
  const paragraphs = useMemo(() => (content ? splitParagraphRanges(content) : []), [content]);
  const changed = !followGeneration
    && !proseUnloaded
    && (edition.updatedAt !== chapter.updatedAt
      || (!isChapterContentUnloaded(chapter) && edition.content !== chapter.content));
  const provenance = resolveWorkspaceChapterProvenance(edition);
  const provenanceText = provenanceLabel(provenance);
  const isLocked = provenance === "human_locked";
  const dirty = isEditing && (draftTitle.trim() !== edition.title.trim() || draftContent !== (edition.content ?? ""));

  const handleRestoreLocalDraft = useCallback((draft: SavedChapterDraftRecord) => {
    clearLocateState();
    setDraftTitle(draft.title);
    setDraftContent(draft.content);
    setLoadedFromVersionHistory(false);
    setRestoredCursor(
      draft.cursorStart != null
        ? { start: draft.cursorStart, end: draft.cursorEnd ?? draft.cursorStart }
        : null,
    );
    setSaveError(null);
    setConfirmCancel(false);
    setIsEditing(true);
  }, [clearLocateState]);

  const editorSession = useChapterEditorSession({
    novelId,
    activeManuscriptId,
    edition,
    isPreview,
    canInlineEdit,
    isLocked,
    isWriting,
    isEditing,
    dirty,
    draftTitle,
    draftContent,
    onRestoreDraft: handleRestoreLocalDraft,
  });

  useEffect(() => {
    if (!registerLeaveGuard) return;
    registerLeaveGuard(() => {
      if (!isEditing || !dirty) {
        return true;
      }
      const flushResult = editorSession.persistDraftNow();
      return flushResult.ok;
    });
    return () => {
      registerLeaveGuard(null);
    };
  }, [dirty, editorSession.persistDraftNow, isEditing, registerLeaveGuard]);

  // Highlight last saved reading selection anchor once on chapter open if the paragraph still matches.
  const appliedInitialAnchorRef = useRef(false);
  useEffect(() => {
    if (appliedInitialAnchorRef.current || isEditing || !initialSelectionAnchor || paragraphs.length === 0) return;
    appliedInitialAnchorRef.current = true;
    const candidate = paragraphs.find((item) => item.index === initialSelectionAnchor.paragraphIndex);
    if (candidate && candidate.text.includes(initialSelectionAnchor.text.slice(0, 40))) {
      setHighlightedParagraphIndex(candidate.index);
      setLocateNotice(uiI18n.t("editorSession.selectionRestoredNotice", { ns: "directorNext" }));
      const timer = window.setTimeout(() => {
        setHighlightedParagraphIndex((prev) => (prev === candidate.index ? null : prev));
        setLocateNotice(null);
      }, 3200);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [initialSelectionAnchor, isEditing, paragraphs]);

  // Highlight & scroll in-place when ChapterInspectorRail or Studio requests locating a verbatim quote.
  useEffect(() => {
    if (!externalLocateRequest?.quote || isEditing || paragraphs.length === 0) return;
    if (handledExternalLocateNonceRef.current === externalLocateRequest.nonce) return;
    handledExternalLocateNonceRef.current = externalLocateRequest.nonce;
    const located = locateEvidenceParagraph(paragraphs, [externalLocateRequest.quote]);
    if (!located) {
      setAmbiguousLocate(null);
      setLocateNotice(uiI18n.t("dialogueAndChanges.locateProseNotFound", { ns: "directorNext" }));
      return;
    }
    setLocateNotice(null);
    const indices = located.candidateParagraphIndices.length > 0
      ? located.candidateParagraphIndices
      : [located.paragraphIndex];
    const requestedCursor = typeof externalLocateRequest.occurrenceIndex === "number"
      ? externalLocateRequest.occurrenceIndex % indices.length
      : 0;
    const targetParagraphIndex = indices[requestedCursor] ?? located.paragraphIndex;
    if (indices.length > 1) {
      setAmbiguousLocate({ indices, cursor: requestedCursor });
    } else {
      setAmbiguousLocate(null);
    }
    setHighlightedParagraphIndex(targetParagraphIndex);
    requestAnimationFrame(() => {
      const element = proseRef.current?.querySelector<HTMLElement>(`[data-paragraph-index="${targetParagraphIndex}"]`);
      element?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  }, [externalLocateRequest?.nonce, externalLocateRequest?.quote, externalLocateRequest?.occurrenceIndex, isEditing, paragraphs]);

  function clearSelectionFeedback() {
    setSelectedRange(null);
    setSelectionAnchor(null);
    setIssueTags([]);
    setFeedbackNote("");
    setSelectionCandidates([]);
    setActiveCandidateId(null);
    setMacroAlignmentNote(null);
    setSelectionError(null);
  }

  const onSelectionTextChangeRef = useRef(onSelectionTextChange);
  onSelectionTextChangeRef.current = onSelectionTextChange;
  useEffect(() => {
    if (isEditing || isWriting || !selectedRange?.text) {
      onSelectionTextChangeRef.current?.(null);
      return;
    }
    onSelectionTextChangeRef.current?.(
      selectedRange.text,
      countQuoteOccurrencesBeforeOffset(edition.content ?? "", selectedRange.text, selectedRange.from),
    );
  }, [edition.content, isEditing, isWriting, selectedRange?.from, selectedRange?.text]);
  useEffect(() => () => { onSelectionTextChangeRef.current?.(null); }, []);

  function computeSelectionAnchor(range: Range): { top: number; placement: "below" | "above" } {
    const container = proseContainerRef.current;
    if (!container) {
      return { top: 8, placement: "below" };
    }
    const rect = range.getBoundingClientRect();
    const containerRect = container.getBoundingClientRect();
    const viewport = container.closest<HTMLElement>("[data-chapter-scroll-viewport]");
    const viewportBottom = viewport ? viewport.getBoundingClientRect().bottom : window.innerHeight;
    const viewportTop = viewport ? viewport.getBoundingClientRect().top : 0;
    const spaceBelow = viewportBottom - rect.bottom;
    const spaceAbove = rect.top - viewportTop;
    if (spaceBelow < 260 && spaceAbove > spaceBelow) {
      return {
        top: Math.max(8, rect.top - containerRect.top - 8),
        placement: "above",
      };
    }
    return {
      top: Math.max(8, rect.bottom - containerRect.top + 8),
      placement: "below",
    };
  }

  function syncProseSelection(clearWhenEmpty: boolean) {
    if (isEditing || isWriting || isPreview || !edition.content) return;
    if (selectionRewriteMutation.isPending || applyCandidateMutation.isPending || recordFeedbackMutation.isPending) return;
    if (selectionCandidates.length > 0) return;
    const domSelection = window.getSelection();
    const nextRange = resolveSelectedProseRange(
      proseRef.current,
      edition.content,
      paragraphs,
      domSelection,
    );
    if (nextRange && domSelection && domSelection.rangeCount > 0) {
      setSelectedRange(nextRange);
      setSelectionAnchor(computeSelectionAnchor(domSelection.getRangeAt(0)));
      setSelectionError(null);
      const matchedParagraph = paragraphs.find((item) => nextRange.from >= item.from && nextRange.from <= item.to);
      if (matchedParagraph) {
        onSelectionAnchorChange?.({
          from: nextRange.from,
          to: nextRange.to,
          text: nextRange.text.slice(0, 200),
          paragraphIndex: matchedParagraph.index,
          savedAt: new Date().toISOString(),
        });
      }
      return;
    }
    if (clearWhenEmpty) {
      clearSelectionFeedback();
    }
  }

  function clearSelectionDebounceTimer() {
    if (selectionDebounceTimerRef.current !== null) {
      globalThis.clearTimeout(selectionDebounceTimerRef.current);
      selectionDebounceTimerRef.current = null;
    }
  }

  function scheduleProseSelectionSync(delayMs: number) {
    clearSelectionDebounceTimer();
    selectionDebounceTimerRef.current = globalThis.setTimeout(() => {
      selectionDebounceTimerRef.current = null;
      syncProseSelection(true);
    }, delayMs);
  }

  function handleProseSelectionKeyUp() {
    if (isPointerSelectingRef.current) return;
    const domSelection = window.getSelection();
    if (!domSelection || domSelection.isCollapsed || domSelection.rangeCount === 0) {
      clearSelectionDebounceTimer();
      syncProseSelection(true);
      return;
    }
    scheduleProseSelectionSync(180);
  }

  const tail = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (live?.state !== "writing" || !tail.current) return;
    const viewport = tail.current.closest<HTMLElement>("[data-chapter-scroll-viewport]");
    if (!viewport) return;
    // Follow only within the reader; scrollIntoView also moves outer page containers.
    viewport.scrollTop += Math.max(0, tail.current.getBoundingClientRect().bottom - viewport.getBoundingClientRect().bottom);
  }, [live?.executionId, live?.revision]);

  const refreshOnConflict = (error: unknown) => {
    const failure = error as { status?: number; response?: { status?: number } } | null;
    if ((failure?.response?.status ?? failure?.status) === 409) return onInlineSaved?.(edition.id);
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      const trimmedTitle = draftTitle.trim();
      if (!trimmedTitle) {
        throw createUiMessageError({key:"directorNext:proseTheChapterTitleCannotBeEmpty",fallback:"章节标题不能为空。"});
      }
      const previousContent = edition.content ?? "";
      const wasSnapshotRestore = loadedFromVersionHistory;
      const titleChanged = trimmedTitle !== edition.title;
      const payload = titleChanged
        ? { title: trimmedTitle, content: draftContent, expectedUpdatedAt: edition.updatedAt }
        : { content: draftContent, expectedContent: previousContent, expectedUpdatedAt: edition.updatedAt };
      const response = await updateNovelChapter(novelId, edition.id, payload);
      return { response, previousContent, nextContent: draftContent, nextTitle: trimmedTitle, wasSnapshotRestore };
    },
    onSuccess: async ({ response, previousContent, nextContent, nextTitle, wasSnapshotRestore }) => {
      const saved = response.data;
      if (saved) {
        const savedText = saved.content?.trim() ? saved.content : null;
        setEdition((prev) => ({
          ...prev,
          title: saved.title ?? draftTitle.trim(),
          content: savedText,
          wordCount: savedText ? Array.from(savedText.trim()).length : 0,
          updatedAt: saved.updatedAt ?? prev.updatedAt,
          authorProvenance: saved.authorProvenance ?? (prev.authorProvenance === "human_locked" ? "human_locked" : "human_edited"),
          humanEditedAt: saved.humanEditedAt ?? prev.humanEditedAt,
        }));
      }
      editorSession.clearSavedDraft();
      setLoadedFromVersionHistory(false);
      setRestoredCursor(null);
      setSaveError(null);
      setConfirmCancel(false);
      setIsEditing(false);
      setSavedNotice(createUiFeedback("directorNext:proseChangesSavedThisChapterIsMarkedAsManually", "已保存修改，本章已标记为“人工修订”。"));
      await onInlineSaved?.(edition.id);
      if (!isPreview) {
        void preferenceProposal.recordManualSave({
          chapterId: edition.id,
          chapterOrder: edition.order,
          beforeContent: previousContent,
          afterContent: nextContent,
          isSnapshotRestore: wasSnapshotRestore,
        });
        void historicalImpact.analyzeSavedChapter({
          chapterId: edition.id,
          chapterOrder: edition.order,
          chapterTitle: saved?.title ?? nextTitle,
          beforeContent: previousContent,
          afterContent: nextContent,
          hasDownstreamChapters,
        });
      }
    },
    onError: (error) => {
      setSaveError(error instanceof Error ? error : createUiFeedback("directorNext:proseTheChapterCouldNotBeSavedTryAgain", "保存章节失败，请稍后重试。"));
      return refreshOnConflict(error);
    },
  });

  const lockMutation = useMutation({
    mutationFn: (locked: boolean) => setNovelChapterProvenance(novelId, edition.id, {
      locked,
      expectedUpdatedAt: edition.updatedAt,
      expectedContent: edition.content ?? "",
    }),
    onSuccess: async (response, locked) => {
      const updated = response.data;
      setLockError(null);
      setSavedNotice(locked ? createUiFeedback("directorNext:proseThisChapterIsFinalizedAndLockedAutomaticWriting", "已锁定定稿，自动创作不会改写本章。") : createUiFeedback("directorNext:proseChapterUnlockedYouCanContinueEditingTheManuscript", "已解除锁定，可继续修改本章正文。"));
      setEdition((prev) => ({
        ...prev,
        updatedAt: updated?.updatedAt ?? prev.updatedAt,
        authorProvenance: updated?.authorProvenance ?? (locked ? "human_locked" : prev.humanEditedAt ? "human_edited" : "ai_generated"),
      }));
      await onInlineSaved?.(edition.id);
    },
    onError: (error) => {
      setLockError(error instanceof Error ? error : createUiFeedback("directorNext:proseTheLockStatusCouldNotBeChangedRefresh", "调整锁定状态失败，请刷新后重试。"));
      return refreshOnConflict(error);
    },
  });

  const selectionRewriteMutation = useMutation({
    mutationFn: async () => {
      if (!selectedRange || !edition.content) {
        throw createUiMessageError({key:"directorNext:proseSelectThePassageYouWantToRewriteFirst",fallback:"请先选中需要改写的正文片段。"});
      }
      const contextWindow = buildParagraphWindowFromRange(paragraphs, selectedRange.from, selectedRange.to);
      return previewChapterAiRevision(novelId, edition.id, {
        source: "freeform",
        scope: "selection",
        instruction: buildHumanFeedbackInstruction(issueTags, feedbackNote),
        repairBrief: buildHumanFeedbackRepairBrief(issueTags, feedbackNote),
        contentSnapshot: edition.content,
        selection: selectedRange,
        context: contextWindow,
        constraints: {
          keepFacts: true,
          keepPov: true,
          noUnauthorizedSetting: true,
          preserveCoreInfo: true,
        },
      });
    },
    onSuccess: (response) => {
      const data = response.data;
      if (!data?.candidates?.length) {
        setSelectionError(createUiFeedback("directorNext:proseAiReturnedNoUsableVersionsTryAgainLater", "AI 暂未返回可用候选版本，请稍后重试。"));
        return;
      }
      setSelectionError(null);
      setSelectionCandidates(data.candidates);
      setActiveCandidateId(data.activeCandidateId ?? data.candidates[0]?.id ?? null);
      setMacroAlignmentNote(data.macroAlignmentNote ?? null);
    },
    onError: (error) => {
      setSelectionError(error instanceof Error ? error : createUiFeedback("directorNext:proseThePassageRewriteRequestFailedTryAgainLater", "局部改写请求失败，请稍后重试。"));
    },
  });

  const recordFeedbackMutation = useMutation({
    mutationFn: async (options?: { alsoAddAntiAiRule?: boolean; alsoSavePersonalMemory?: boolean }) => {
      if (!selectedRange) {
        throw createUiMessageError({key:"directorNext:proseSelectAManuscriptPassageBeforeAddingFeedback",fallback:"请先选中正文片段再标记。"});
      }
      const response = await recordNovelHumanStyleFeedback(novelId, edition.id, {
        excerpt: selectedRange.text,
        issueTags,
        feedbackNote: feedbackNote.trim() || undefined,
      });
      return { response, excerpt: selectedRange.text, tags: [...issueTags], note: feedbackNote.trim() || undefined, options };
    },
    onSuccess: async ({ response, excerpt, tags, note, options }) => {
      const count = response.data?.contrastPairs.length ?? 0;
      clearSelectionFeedback();
      clearLocateState();
      setSavedNotice(createUiFeedback("directorNext:proseExampleSavedInTotalFutureWritingAndRevisions", "已记入本书写法反例库（当前共 {{count}} 条），后续创作与修文会自动避开这类写法。", {count}));
      await queryClient.invalidateQueries({ queryKey: ["directorBookHumanFeedback", novelId] });
      if (options?.alsoAddAntiAiRule || options?.alsoSavePersonalMemory) {
        void promoteMarkedProseFeedback({
          queryClient,
          novelId,
          excerpt,
          issueTags: tags,
          feedbackNote: note,
          alsoAddAntiAiRule: options.alsoAddAntiAiRule,
          alsoSavePersonalMemory: options.alsoSavePersonalMemory,
        });
      }
    },
    onError: (error) => {
      setSelectionError(error instanceof Error ? error : createUiFeedback("directorNext:proseTheExampleCouldNotBeSavedTryAgain", "记录反例失败，请稍后重试。"));
    },
  });

  const applyCandidateMutation = useMutation({
    mutationFn: async ({ candidate, saveContrastPair }: { candidate: ChapterEditorCandidate; saveContrastPair: boolean }) => {
      if (!selectedRange || edition.content == null) {
        throw createUiMessageError({key:"directorNext:proseTheSelectionIsNoLongerValidSelectThe",fallback:"选区已失效，请重新选中后再试。"});
      }
      const previousContent = edition.content;
      const nextContent =
        previousContent.slice(0, selectedRange.from)
        + candidate.content
        + previousContent.slice(selectedRange.to);
      const saved = await updateNovelChapter(novelId, edition.id, {
        content: nextContent,
        expectedContent: previousContent,
        expectedUpdatedAt: edition.updatedAt,
      });
      let recordedCount: number | null = null;
      if (saveContrastPair) {
        const recorded = await recordNovelHumanStyleFeedback(novelId, edition.id, {
          excerpt: selectedRange.text,
          preferredText: candidate.content,
          issueTags,
          feedbackNote: feedbackNote.trim() || undefined,
        }).catch(() => null);
        recordedCount = recorded?.data?.contrastPairs.length ?? null;
      }
      return { saved: saved.data, recordedCount, previousContent, nextContent };
    },
    onSuccess: async ({ saved, recordedCount, previousContent, nextContent }) => {
      if (saved) {
        const savedText = saved.content?.trim() ? saved.content : null;
        setEdition((prev) => ({
          ...prev,
          title: saved.title ?? prev.title,
          content: savedText,
          wordCount: savedText ? Array.from(savedText.trim()).length : 0,
          updatedAt: saved.updatedAt ?? prev.updatedAt,
          authorProvenance: saved.authorProvenance ?? (prev.authorProvenance === "human_locked" ? "human_locked" : "human_edited"),
          humanEditedAt: saved.humanEditedAt ?? prev.humanEditedAt,
        }));
      }
      clearSelectionFeedback();
      clearLocateState();
      setSavedNotice(
        recordedCount != null
          ? createUiFeedback("directorNext:proseSelectedPassageReplacedAndMarkedAsManuallyEdited", "已替换选中片段为“人工修订”，并同步记入本书写法对照（当前共 {{recordedCount}} 条）。", {recordedCount})
          : createUiFeedback("directorNext:proseSelectedPassageReplacedThisChapterIsMarkedAs", "已替换选中片段，本章已标记为“人工修订”。"),
      );
      if (recordedCount != null) {
        await queryClient.invalidateQueries({ queryKey: ["directorBookHumanFeedback", novelId] });
      }
      await onInlineSaved?.(edition.id);
      if (!isPreview) {
        void historicalImpact.analyzeSavedChapter({
          chapterId: edition.id,
          chapterOrder: edition.order,
          chapterTitle: saved?.title ?? edition.title,
          beforeContent: previousContent,
          afterContent: nextContent,
          hasDownstreamChapters,
        });
      }
    },
    onError: (error) => {
      setSelectionError(error instanceof Error ? error : createUiFeedback("directorNext:proseTheRewriteCouldNotBeAppliedRefreshAnd", "应用改写失败，请刷新后重试。"));
      return refreshOnConflict(error);
    },
  });

  const removeFeedbackMutation = useMutation({
    mutationFn: (aiPattern: string) => removeNovelHumanStyleFeedback(novelId, aiPattern),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["directorBookHumanFeedback", novelId] });
    },
  });

  useEffect(() => {
    if (isEditing || isWriting || isPreview || !edition.content) return;
    const isAssistantSurface = (node: Node | null): boolean => {
      const el = node instanceof Element ? node : node?.parentElement ?? null;
      return Boolean(el?.closest("[data-ai-assistant-surface]"));
    };
    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      const insidePanel = Boolean(target && feedbackPanelRef.current?.contains(target));
      const insideAssistant = isAssistantSurface(target);
      const insideProse = Boolean(target && proseRef.current?.contains(target));
      interactingWithFeedbackPanelRef.current = insidePanel || insideAssistant;
      if (insideProse && !insidePanel && !insideAssistant) {
        isPointerSelectingRef.current = true;
        clearSelectionDebounceTimer();
        if (
          selectionCandidates.length === 0
          && !selectionRewriteMutation.isPending
          && !applyCandidateMutation.isPending
          && !recordFeedbackMutation.isPending
        ) {
          clearSelectionFeedback();
        }
        return;
      }
      if (
        !insidePanel
        && !insideAssistant
        && target
        && !insideProse
        && selectionCandidates.length === 0
        && !selectionRewriteMutation.isPending
        && !applyCandidateMutation.isPending
        && !recordFeedbackMutation.isPending
      ) {
        clearSelectionDebounceTimer();
        clearSelectionFeedback();
      }
    };
    const handleMouseUp = (event: MouseEvent) => {
      const target = event.target as Node | null;
      const activeEl = document.activeElement;
      if (
        !feedbackPanelRef.current?.contains(activeEl)
        && !feedbackPanelRef.current?.contains(target)
        && !isAssistantSurface(activeEl)
        && !isAssistantSurface(target)
      ) {
        interactingWithFeedbackPanelRef.current = false;
      }
      if (isPointerSelectingRef.current) {
        isPointerSelectingRef.current = false;
        scheduleProseSelectionSync(80);
      }
    };
    const handleSelectionChange = () => {
      if (
        isPointerSelectingRef.current
        || interactingWithFeedbackPanelRef.current
        || (document.activeElement && (feedbackPanelRef.current?.contains(document.activeElement) || isAssistantSurface(document.activeElement)))
      ) {
        return;
      }
      const domSelection = window.getSelection();
      if (!domSelection || domSelection.isCollapsed || domSelection.rangeCount === 0) {
        clearSelectionDebounceTimer();
        syncProseSelection(true);
        return;
      }
      scheduleProseSelectionSync(180);
    };
    document.addEventListener("mousedown", handleMouseDown, true);
    window.addEventListener("mouseup", handleMouseUp);
    document.addEventListener("selectionchange", handleSelectionChange);
    return () => {
      clearSelectionDebounceTimer();
      document.removeEventListener("mousedown", handleMouseDown, true);
      window.removeEventListener("mouseup", handleMouseUp);
      document.removeEventListener("selectionchange", handleSelectionChange);
    };
  }, [
    isEditing,
    isWriting,
    isPreview,
    edition.content,
    paragraphs,
    selectionCandidates.length,
    selectionRewriteMutation.isPending,
    applyCandidateMutation.isPending,
    recordFeedbackMutation.isPending,
  ]);

  function startInlineEdit() {
    if (!canInlineEdit || isWriting || isLocked || proseUnloaded) return;
    clearSelectionFeedback();
    clearLocateState();
    setDraftTitle(edition.title);
    setDraftContent(edition.content ?? "");
    setLoadedFromVersionHistory(false);
    setSaveError(null);
    setLockError(null);
    setSavedNotice(null);
    setConfirmCancel(false);
    setIsEditing(true);
  }

  function handleSaveInline() {
    if (!dirty) {
      setIsEditing(false);
      return;
    }
    setSaveError(null);
    saveMutation.mutate();
  }

  function handleRequestCancel() {
    if (dirty) {
      setConfirmCancel(true);
      return;
    }
    if (!editorSession.conflict) {
      editorSession.clearSavedDraft();
    }
    setConfirmCancel(false);
    setSaveError(null);
    setLoadedFromVersionHistory(false);
    setIsEditing(false);
  }

  const draftWordCount = useDraftWordCount(isEditing ? draftContent : "", edition.content ?? "");
  const displayWordCount = isEditing
    ? draftWordCount
    : live
      ? live.content.replace(/\s/g, "").length
      : edition.wordCount;
  const index = chapters.findIndex(row => row.id === chapter.id);
  const readingStyle = readingTextStyle(readingDisplay);
  const contrastPairCount = !isPreview ? (feedbackQuery.data?.data?.contrastPairs.length ?? 0) : 0;
  const emptyChapterObjective = contractPreview?.chapterMission.objective?.trim() || chapterContext?.plan?.purpose?.trim() || null;
  const emptyChapterSummary = contractPreview?.chapterMission.summary?.trim() || chapterContext?.plan?.summary?.trim() || null;

  return <WorkspaceSurface as="article" mode="reading" aria-label={uiI18n.t("chapterManuscript", {ns: "directorNext"})}>
    <header className="mb-7 space-y-3 border-b border-border/50 pb-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          {chapterContext?.volume && onSelect ? (
            <nav aria-label={uiI18n.t("storyAttribution", {ns: "directorNext"})} className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              <button type="button" className="transition-colors hover:text-primary focus-visible:underline" onClick={() => onSelect({kind: "volume", id: chapterContext.volume!.id})}>
                {chapterContext.volume.title}
              </button>
              {chapterContext.beat ? (
                <>
                  <span aria-hidden="true">/</span>
                  <button type="button" className="transition-colors hover:text-primary focus-visible:underline" onClick={() => onSelect(beatSelection(chapterContext.volume!.id, chapterContext.beat!))}>
                    {chapterContext.beat.title || chapterContext.beat.label}
                  </button>
                </>
              ) : chapterContext.plan ? (
                <>
                  <span aria-hidden="true">/</span>
                  <span>{uiI18n.t("beatPendingLink", {ns: "directorNext"})}</span>
                </>
              ) : null}
              <span aria-hidden="true">/</span>
              <span className="text-foreground/75"><UiText namespace="directorNext" messageKey="chapterOrderSuffix" values={{chapterOrder: edition.order}} /></span>
            </nav>
          ) : chapterContext?.unlinkedToVolume ? (
            <p className="text-xs text-muted-foreground">{uiI18n.t("chapterNotLinkedToVolume", {ns: "directorNext"})}</p>
          ) : null}
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {!isEditing && !isWriting && !isPreview && content?.trim() ? (
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="h-8 w-8 text-muted-foreground hover:text-foreground"
              aria-label={uiI18n.t("chapterSelectionHintLabel", {ns: "directorNext"})}
              aria-expanded={showSelectionHint}
              title={uiI18n.t("proseSelectASentenceOrParagraphToRequestA", {ns: "directorNext"})}
              onClick={() => setShowSelectionHint((open) => !open)}
            >
              <CircleHelp className="size-4" aria-hidden="true" />
            </Button>
          ) : null}
          <ReadingDisplaySettings preferences={readingDisplay} onChange={onReadingDisplayChange} previewText={isEditing ? draftContent : content}/>
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs tracking-wider text-muted-foreground">
          <span><UiText namespace="directorNext" messageKey="chapterOrderCharacterCount" values={{order: (edition.order), value2: (formatNumber(displayWordCount))}} /></span>
          {provenanceText ? (
            <>
              <span aria-hidden="true">·</span>
              <span
                title={provenanceHint(provenance) ?? undefined}
                className={isLocked ? "inline-flex items-center gap-1 font-medium text-primary" : "text-foreground/75"}
              >
                {isLocked ? <Lock aria-hidden="true" className="size-3" /> : null}
                {provenanceText}
              </span>
            </>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          {!isEditing ? (
            <h2 className="min-w-0 text-2xl font-semibold tracking-tight text-foreground">{edition.title}</h2>
          ) : (
            <span className="text-xs font-medium text-muted-foreground">{uiI18n.t("proseEditingThisChapter", {ns: "directorNext"})}</span>
          )}
          <div className="flex flex-wrap items-center gap-1.5">
            {isEditing ? (
              <>
                <Button size="sm" disabled={!dirty || saveMutation.isPending} onClick={handleSaveInline}>
                  {saveMutation.isPending ? uiI18n.t("saving", {ns: "directorNext"}) : uiI18n.t("proseSaveChanges", {ns: "directorNext"})}
                </Button>
                <Button size="sm" variant="ghost" disabled={saveMutation.isPending} onClick={handleRequestCancel}>{uiI18n.t("cancelButton", {ns: "directorNext"})}</Button>
              </>
            ) : (
              <>
                {onEdit ? (
                  <ChapterModeSwitch
                    mode="reading"
                    disabled={isWriting}
                    onSelectEditing={() => onEdit(chapter.id)}
                  />
                ) : null}
                {canInlineEdit ? (
                  <ActionTooltip
                    title={uiI18n.t("proseEditDirectly", { ns: "directorNext" })}
                    description={isLocked
                      ? uiI18n.t("proseUnlockThisFinalizedChapterBeforeEditing", { ns: "directorNext" })
                      : uiI18n.t("proseEditTheTitleAndManuscriptInTheReader", { ns: "directorNext" })}
                  >
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-muted-foreground hover:text-foreground"
                      disabled={isWriting || isLocked || proseUnloaded || lockMutation.isPending}
                      onClick={startInlineEdit}
                    >
                      <Pencil aria-hidden="true" className="size-3.5" />
                      {uiI18n.t("proseEditDirectly", {ns: "directorNext"})}
                    </Button>
                  </ActionTooltip>
                ) : null}
                {canInlineEdit && (content?.trim() || isLocked) ? (
                  <ActionTooltip
                    description={isLocked
                      ? uiI18n.t("proseUnlockToEditThisChapterYourselfOrWith", { ns: "directorNext" })
                      : uiI18n.t("proseFinalizeAndLockThisChapterToProtectIt", { ns: "directorNext" })}
                  >
                    <Button
                      size="sm"
                      variant={isLocked ? "outline" : "ghost"}
                      disabled={isWriting || lockMutation.isPending}
                      onClick={() => lockMutation.mutate(!isLocked)}
                    >
                      {isLocked ? <LockOpen aria-hidden="true" className="size-3.5" /> : <Lock aria-hidden="true" className="size-3.5" />}
                      {lockMutation.isPending ? uiI18n.t("processing", {ns: "directorNext"}) : isLocked ? uiI18n.t("proseUnlock", {ns: "directorNext"}) : uiI18n.t("proseFinalizeAndLock", {ns: "directorNext"})}
                    </Button>
                  </ActionTooltip>
                ) : null}
              </>
            )}
          </div>
        </div>
      </div>

      {(onToggleReference || onSelectInspectorTab || chapter.qualityDebt || characters.length > 0 || contrastPairCount > 0 || (!isPreview && !isWriting)) ? (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          {onToggleReference ? (
            <button
              type="button"
              aria-expanded={activeInspectorTab ? activeInspectorTab === "reference" : referenceOpen}
              onClick={onToggleReference}
              className={`inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                (activeInspectorTab ? activeInspectorTab === "reference" : referenceOpen)
                  ? "bg-foreground text-background"
                  : "bg-muted/45 text-foreground/85 hover:bg-muted"
              }`}
            >
              <BookOpenCheck className="size-3.5 shrink-0" aria-hidden="true" />
              <span>{uiI18n.t("chapterReferenceTrigger", {ns: "directorNext"})}</span>
              {contractPreview?.needsSync ? (
                <span className="h-1.5 w-1.5 rounded-full bg-warning" aria-hidden="true" />
              ) : null}
            </button>
          ) : null}

          {onSelectInspectorTab && !isPreview && !isWriting ? (
            <>
              <button
                type="button"
                aria-expanded={activeInspectorTab === "reader"}
                onClick={() => onSelectInspectorTab("reader")}
                className={`inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  activeInspectorTab === "reader"
                    ? "bg-foreground text-background"
                    : "bg-muted/45 text-foreground/85 hover:bg-muted"
                }`}
              >
                <Eye className="size-3.5 shrink-0" aria-hidden="true" />
                <span>{uiI18n.t("readerStudio.inspector.tabReader", { ns: "directorNext" })}</span>
              </button>
              <button
                type="button"
                aria-expanded={activeInspectorTab === "second_draft"}
                onClick={() => onSelectInspectorTab("second_draft")}
                className={`inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  activeInspectorTab === "second_draft"
                    ? "bg-foreground text-background"
                    : "bg-muted/45 text-foreground/85 hover:bg-muted"
                }`}
              >
                <Wand2 className="size-3.5 shrink-0" aria-hidden="true" />
                <span>{uiI18n.t("readerStudio.inspector.tabSecondDraft", { ns: "directorNext" })}</span>
              </button>
            </>
          ) : null}

          {chapter.qualityDebt ? (
            <button
              type="button"
              aria-expanded={showReviewDebt}
              onClick={() => setShowReviewDebt((open) => !open)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                showReviewDebt
                  ? "bg-warning/20 text-foreground"
                  : "bg-warning/10 text-warning hover:bg-warning/15"
              }`}
            >
              <AlertTriangle className="size-3.5 shrink-0 text-warning" aria-hidden="true" />
              <span>{uiI18n.t("chapterPendingReviewChip", {ns: "directorNext"})}</span>
            </button>
          ) : null}

          {characters.length > 0 ? (
            <button
              type="button"
              aria-expanded={showCharactersTray}
              onClick={() => setShowCharactersTray((open) => !open)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                showCharactersTray
                  ? "bg-accent text-accent-foreground"
                  : "bg-muted/45 text-foreground/85 hover:bg-muted"
              }`}
            >
              <Users className="size-3.5 shrink-0" aria-hidden="true" />
              <span>{uiI18n.t("chapterCharactersChip", {ns: "directorNext", count: characters.length})}</span>
            </button>
          ) : null}

          {contrastPairCount > 0 ? (
            <button
              type="button"
              aria-expanded={showRulesDrawer}
              onClick={() => setShowRulesDrawer((open) => !open)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                showRulesDrawer
                  ? "bg-accent text-accent-foreground"
                  : "bg-muted/45 text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}
            >
              <BookMarked className="size-3.5 shrink-0" aria-hidden="true" />
              <span>{uiI18n.t("proseWritingPreferences386777", {ns: "directorNext", count: contrastPairCount})}</span>
            </button>
          ) : null}

          {!isPreview && !isWriting ? (
            <button
              type="button"
              disabled={proseUnloaded}
              title={proseUnloaded ? uiI18n.t("editorSession.loadingChapterProse", { ns: "directorNext" }) : undefined}
              onClick={() => setShowVersionsDialog(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-muted/45 px-2.5 text-xs font-medium text-foreground/85 transition-colors duration-150 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
            >
              <History className="size-3.5 shrink-0" aria-hidden="true" />
              <span>{uiI18n.t("historyAndCurve.chapterVersionsButton", { ns: "directorNext" })}</span>
            </button>
          ) : null}

          {!isPreview && !isWriting ? (
            <button
              type="button"
              onClick={() => setShowFocusedReviewDialog(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-muted/45 px-2.5 text-xs font-medium text-foreground/85 transition-colors duration-150 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Sparkles className="size-3.5 shrink-0" aria-hidden="true" />
              <span>{uiI18n.t("readerStudio.manuscriptReview.openTrigger", { ns: "directorNext" })}</span>
            </button>
          ) : null}
        </div>
      ) : null}

      {chapterContext?.characterNotice ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/40 px-3 py-2 text-xs text-foreground">
          <p className="min-w-0 leading-5">{uiI18n.t("assetsReviewNeededThisChapterPlanInvolvesAdjustedCharacters", {ns: "directorNext"})}</p>
          {chapterContext.reviewReady && onOpenChapterReview ? (
            <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" onClick={onOpenChapterReview}>
              {uiI18n.t("assetsOpenChapterConfirmation", {ns: "directorNext"})}
            </Button>
          ) : (
            <span className="text-muted-foreground">{uiI18n.t("assetsReviewThisChapterSPlanAndEditIt", {ns: "directorNext"})}</span>
          )}
        </div>
      ) : null}

      {showReviewDebt && chapter.qualityDebt ? (
        <div className="app-page-enter space-y-2 rounded-lg bg-warning/[0.08] px-3.5 py-3 text-sm" role="status">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-medium text-foreground">{uiI18n.t("manuscriptSavedPendingReview", {ns: "directorNext"})}</p>
            {onEdit ? (
              <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" disabled={isWriting} onClick={() => onEdit(chapter.id)}>
                <Maximize2 aria-hidden="true" className="size-3.5" />
                {uiI18n.t("chapterAiReviewAction", {ns: "directorNext"})}
              </Button>
            ) : null}
          </div>
          <p className="text-sm leading-6 text-muted-foreground">{chapter.qualityDebt.reason}</p>
          <p className="text-xs text-muted-foreground">{uiI18n.t("proseUseEditManuscriptToReviewIssuesAndRevise", {ns: "directorNext"})}</p>
        </div>
      ) : null}

      {showCharactersTray && characters.length > 0 ? (
        <div className="app-page-enter flex flex-wrap items-center gap-1 rounded-lg bg-muted/30 px-3 py-2">
          <span className="mr-1.5 text-xs text-muted-foreground">{uiI18n.t("quickViewCharacters", {ns: "directorNext"})}</span>
          {characters.map(character => (
            <Button key={character.id} size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => onCharacter(character.id)}>
              {character.name}
            </Button>
          ))}
        </div>
      ) : null}

      {showSelectionHint && !isEditing && !isWriting && !isPreview && content?.trim() && !selectedRange ? (
        <p className="app-page-enter rounded-md bg-muted/35 px-3 py-2 text-xs leading-5 text-muted-foreground">
          {uiI18n.t("proseSelectASentenceOrParagraphToRequestA", {ns: "directorNext"})}
        </p>
      ) : null}

      {!isPreview && showRulesDrawer && feedbackQuery.data?.data ? (
        <BookFeedbackRulesDrawer
          novelId={novelId}
          summary={feedbackQuery.data.data}
          removingPattern={removeFeedbackMutation.isPending ? (removeFeedbackMutation.variables ?? null) : null}
          onRemove={(aiPattern) => removeFeedbackMutation.mutate(aiPattern)}
        />
      ) : null}

      {live ? <p role="status" className="text-xs text-muted-foreground">{live.state === "writing" ? uiI18n.t("generatingManuscriptLivePreview", {ns: "directorNext"}) : live.state === "checking" ? uiI18n.t("manuscriptGeneratedCheckingSaving", {ns: "directorNext"}) : live.state === "saved" ? uiI18n.t("manuscriptSaved", {ns: "directorNext"}) : uiI18n.t("generationInterruptedCheckDirector", {ns: "directorNext"})}</p> : null}
      {savedNotice && !isEditing ? <p role="status" className="text-xs text-muted-foreground">{presentUiFeedback(savedNotice)}</p> : null}
      {lockError ? <p role="alert" className="rounded-md bg-destructive/5 px-3 py-2 text-xs text-destructive">{presentUiFeedback(lockError)}</p> : null}
      {changed ? (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground" role="status">
          {isEditing ? uiI18n.t("proseANewerVersionWasSavedInTheBackground", {ns: "directorNext"}) : uiI18n.t("newSavedContentInChapter", {ns: "directorNext"})}
          {!isEditing ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setEdition(chapter);
                setSavedNotice(null);
                clearLocateState();
                if (isChapterContentUnloaded(chapter)) {
                  onRetryLoadProse?.();
                }
              }}
            >
              {uiI18n.t("viewNewContent", {ns: "directorNext"})}
            </Button>
          ) : null}
        </div>
      ) : null}
    </header>
    {!isPreview ? (
      <>
        <AuthorPreferenceCandidateBanner
          candidates={preferenceProposal.candidates}
          recentlyConfirmed={preferenceProposal.recentlyConfirmed}
          targets={preferenceProposal.scopeTargets}
          isConfirming={preferenceProposal.isConfirming}
          isRevoking={preferenceProposal.isRevoking}
          onConfirm={preferenceProposal.confirmCandidate}
          onDismiss={preferenceProposal.dismissCandidate}
          onRevoke={preferenceProposal.revokeConfirmedRule}
          onDismissConfirmed={preferenceProposal.dismissConfirmedNotice}
        />
        <HistoricalChapterImpactBanner
          report={historicalImpact.impactState?.report ?? null}
          chapterTitle={historicalImpact.impactState?.chapterTitle ?? edition.title}
          onDismiss={historicalImpact.dismissImpact}
          onHandoffToBookEdit={onHandoffToBookEdit}
          onHandoffToStoryBranching={onHandoffToStoryBranching}
        />
        <ChapterDraftSessionBanner
        savedMeta={editorSession.savedMeta}
        storageError={editorSession.storageError}
        conflict={editorSession.conflict}
        canApplyConflictDraft={canInlineEdit && !isLocked && !isWriting}
        onApplyConflictDraft={(draft) => {
          handleRestoreLocalDraft(draft);
          editorSession.dismissConflictKeepingCurrent(true);
        }}
        onDiscardConflictDraft={() => {
          editorSession.clearSavedDraft(editorSession.conflict?.draft ?? null, { clearOtherTabConflicts: true });
          setLoadedFromVersionHistory(false);
          setRestoredCursor(null);
          setDraftTitle(edition.title);
          setDraftContent(edition.content ?? "");
          setIsEditing(false);
        }}
        onKeepCurrentAndDismissOtherTab={() => {
          editorSession.dismissConflictKeepingCurrent();
          editorSession.persistDraftNow(undefined, { allowOverwriteOtherTab: true });
        }}
      />
      </>
    ) : null}
    {isEditing ? (
      <InlineChapterBodyEditor
        title={draftTitle}
        content={draftContent}
        readingStyle={readingStyle}
        dirty={dirty}
        saving={saveMutation.isPending}
        confirmCancel={confirmCancel}
        error={saveError ? presentUiFeedback(saveError) : null}
        initialSelection={restoredCursor}
        onSelectionChange={editorSession.updateCursor}
        onTitleChange={setDraftTitle}
        onContentChange={setDraftContent}
        onSave={handleSaveInline}
        onRequestCancel={handleRequestCancel}
        onConfirmCancel={() => {
          editorSession.clearSavedDraft();
          setLoadedFromVersionHistory(false);
          setRestoredCursor(null);
          setConfirmCancel(false);
          setSaveError(null);
          setIsEditing(false);
        }}
        onContinueEditing={() => setConfirmCancel(false)}
      />
    ) : content?.trim() ? (
      <div ref={proseContainerRef} className="relative">
        <div
          ref={proseRef}
          onKeyUp={handleProseSelectionKeyUp}
          className="space-y-5 antialiased tracking-[0.01em] text-foreground/90"
          style={readingStyle}
        >
          {paragraphs.map((paragraph) => (
            <p
              key={paragraph.index}
              data-paragraph-index={paragraph.index}
              className={`whitespace-pre-wrap break-words transition-colors ${
                highlightedParagraphIndex === paragraph.index
                  ? "rounded-md bg-primary/12 px-2.5 py-1.5 -mx-2.5"
                  : ""
              }`}
            >
              {paragraph.text}
            </p>
          ))}
          {isWriting ? <span aria-hidden="true" className="inline-block h-5 w-1 animate-pulse bg-primary"/> : null}
        </div>
        {!isEditing && !isWriting && selectedRange ? (
          <div
            ref={feedbackPanelRef}
            style={{
              top: selectionAnchor?.top ?? 8,
              transform: selectionAnchor?.placement === "above" ? "translateY(-100%)" : undefined,
            }}
            className={`absolute inset-x-0 z-20 mx-auto ${selectionCandidates.length > 0 ? "max-w-xl" : "max-w-lg"}`}
            onMouseDown={() => { interactingWithFeedbackPanelRef.current = true; }}
          >
            <SelectionFeedbackPanel
              selectedRange={selectedRange}
              issueTags={issueTags}
              feedbackNote={feedbackNote}
              canApplyRewrite={canInlineEdit}
              isLocked={isLocked}
              rewriting={selectionRewriteMutation.isPending}
              recordingFeedback={recordFeedbackMutation.isPending}
              applyingCandidate={applyCandidateMutation.isPending}
              candidates={selectionCandidates}
              activeCandidateId={activeCandidateId}
              macroAlignmentNote={macroAlignmentNote}
              error={selectionError ? presentUiFeedback(selectionError) : null}
              onToggleTag={(tag) => setIssueTags((prev) => (prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag]))}
              onFeedbackNoteChange={setFeedbackNote}
              onClearSelection={() => {
                window.getSelection()?.removeAllRanges();
                clearSelectionFeedback();
              }}
              onRequestRewrite={() => selectionRewriteMutation.mutate()}
              onRecordOnly={(options) => recordFeedbackMutation.mutate(options)}
              onSelectCandidate={setActiveCandidateId}
              onApplyCandidate={(candidate, saveContrastPair) => applyCandidateMutation.mutate({ candidate, saveContrastPair })}
              onDismissCandidates={() => {
                setSelectionCandidates([]);
                setActiveCandidateId(null);
                setMacroAlignmentNote(null);
                setSelectionError(null);
              }}
            />
          </div>
        ) : null}
      </div>
    ) : isWriting ? (
      <p className="py-16 text-center text-sm text-muted-foreground">{uiI18n.t("preparingManuscriptOutput", {ns: "directorNext"})}</p>
    ) : proseUnloaded ? (
      <div className="space-y-3 py-16 text-center" role={proseLoadError ? "alert" : "status"}>
        {proseLoadError ? (
          <>
            <p className="text-sm text-destructive">
              {uiI18n.t("editorSession.chapterProseLoadFailed", { ns: "directorNext", reason: proseLoadError })}
            </p>
            {onRetryLoadProse ? (
              <Button size="sm" variant="outline" onClick={onRetryLoadProse}>
                {uiI18n.t("editorSession.retryLoadChapterProse", { ns: "directorNext" })}
              </Button>
            ) : null}
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            {proseLoading
              ? uiI18n.t("editorSession.loadingChapterProse", { ns: "directorNext" })
              : uiI18n.t("editorSession.loadingChapterProse", { ns: "directorNext" })}
          </p>
        )}
      </div>
    ) : (
      <div className="space-y-5 py-10">
        {(emptyChapterObjective || emptyChapterSummary) ? (
          <section className="space-y-2.5 rounded-xl bg-muted/35 p-5 text-left">
            <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              {uiI18n.t("chapterReferenceSectionCore", {ns: "directorNext"})}
            </div>
            {emptyChapterObjective ? (
              <p className="text-base font-medium leading-7 text-foreground">{emptyChapterObjective}</p>
            ) : null}
            {emptyChapterSummary ? (
              <p className="whitespace-pre-wrap text-sm leading-6 text-muted-foreground">{emptyChapterSummary}</p>
            ) : null}
          </section>
        ) : null}
        <div className="space-y-3 py-4 text-center">
          <p className="text-lg font-medium">{uiI18n.t("chapterAwaitingWriting", {ns: "directorNext"})}</p>
          <p className="text-sm text-muted-foreground">{uiI18n.t("proseReadTheManuscriptHereAfterSavingItExplore", {ns: "directorNext"})}</p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            {canInlineEdit && !isLocked ? (
              <Button size="sm" variant="outline" onClick={startInlineEdit}>{uiI18n.t("proseStartWritingDirectly", {ns: "directorNext"})}</Button>
            ) : null}
            {onToggleReference && !referenceOpen ? (
              <Button size="sm" variant="ghost" onClick={onToggleReference}>
                <BookOpenCheck className="size-3.5" aria-hidden="true" />
                {uiI18n.t("chapterReferenceViewFull", {ns: "directorNext"})}
              </Button>
            ) : null}
          </div>
        </div>
      </div>
    )}
    <div ref={tail}/>
    {!isEditing && !isWriting && (locateNotice || ambiguousLocate) ? (
      <div role="status" className="mt-4 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span>
          {ambiguousLocate
            ? uiI18n.t("dialogueAndChanges.locateProseAmbiguous", {
              ns: "directorNext",
              current: ambiguousLocate.cursor + 1,
              total: ambiguousLocate.indices.length,
            })
            : locateNotice}
        </span>
        {ambiguousLocate && ambiguousLocate.indices.length > 1 ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-6 px-2 text-xs text-primary"
            onClick={() => {
              const nextCursor = (ambiguousLocate.cursor + 1) % ambiguousLocate.indices.length;
              const nextParagraphIndex = ambiguousLocate.indices[nextCursor];
              setAmbiguousLocate({ indices: ambiguousLocate.indices, cursor: nextCursor });
              setHighlightedParagraphIndex(nextParagraphIndex);
              const element = proseRef.current?.querySelector<HTMLElement>(`[data-paragraph-index="${nextParagraphIndex}"]`);
              element?.scrollIntoView({ behavior: "smooth", block: "center" });
            }}
          >
            {uiI18n.t("dialogueAndChanges.locateProseNextMatch", { ns: "directorNext" })}
          </Button>
        ) : null}
      </div>
    ) : null}
    {!isEditing && !isWriting && !isPreview && edition.content?.trim() ? (
      <ChapterChangeReportPanel
        novelId={novelId}
        chapterId={chapter.id}
        chapterRevision={`${chapter.updatedAt}:${chapter.wordCount}`}
        onTalkToCharacter={onTalkToCharacter}
        onLocateEvidence={(quotes) => {
          const located = locateEvidenceParagraph(paragraphs, quotes);
          if (!located) {
            setAmbiguousLocate(null);
            setLocateNotice(uiI18n.t("dialogueAndChanges.locateProseNotFound", { ns: "directorNext" }));
            return;
          }
          setLocateNotice(null);
          if (located.ambiguous && located.candidateParagraphIndices.length > 1) {
            setAmbiguousLocate({ indices: located.candidateParagraphIndices, cursor: 0 });
          } else {
            setAmbiguousLocate(null);
          }
          setHighlightedParagraphIndex(located.paragraphIndex);
          const element = proseRef.current?.querySelector<HTMLElement>(`[data-paragraph-index="${located.paragraphIndex}"]`);
          element?.scrollIntoView({ behavior: "smooth", block: "center" });
        }}
      />
    ) : null}
    <footer className="mt-12 flex justify-between gap-3 border-t border-border/50 pt-5">
      <Button variant="ghost" disabled={index <= 0 || isEditing} onClick={() => onChapter(chapters[index - 1].id)}>{uiI18n.t("previousChapter", {ns: "directorNext"})}</Button>
      <Button variant="ghost" disabled={index < 0 || index >= chapters.length - 1 || isEditing} onClick={() => onChapter(chapters[index + 1].id)}>{uiI18n.t("nextChapter", {ns: "directorNext"})}</Button>
    </footer>
    {showVersionsDialog && !isPreview && (!proseUnloaded || isEditing) ? (
      <ChapterVersionsDialog
        novelId={novelId}
        chapterId={chapter.id}
        chapterOrder={edition.order}
        chapterTitle={isEditing ? draftTitle : edition.title}
        currentContent={isEditing ? draftContent : (edition.content ?? "")}
        isComparingDraft={isEditing}
        editorCursor={isEditing ? editorSession.getCursor() : null}
        isLocked={isLocked}
        onLoadIntoDraft={canInlineEdit && !proseUnloaded ? (nextContent, nextCursor) => {
          if (!isEditing) {
            setDraftTitle(edition.title);
          }
          setDraftContent(nextContent);
          setLoadedFromVersionHistory(true);
          if (nextCursor) {
            setRestoredCursor(nextCursor);
          }
          setConfirmCancel(false);
          setSaveError(null);
          setSavedNotice(null);
          clearSelectionFeedback();
          clearLocateState();
          setIsEditing(true);
        } : undefined}
        onClose={() => setShowVersionsDialog(false)}
      />
    ) : null}
    {showFocusedReviewDialog && !isPreview ? (
      <ManuscriptReviewDialog
        open
        novelId={novelId}
        currentChapterOrder={edition.order}
        onClose={() => setShowFocusedReviewDialog(false)}
        onDiscussChapter={(order) => {
          const target = chapters.find((row) => row.order === order);
          if (target) onChapter(target.id);
        }}
        onHandoffToBookEdit={onHandoffToBookEdit}
      />
    ) : null}
  </WorkspaceSurface>;
}
