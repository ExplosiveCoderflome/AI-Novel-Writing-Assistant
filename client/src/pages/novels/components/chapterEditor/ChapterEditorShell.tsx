import {provenanceLabel} from "@/lib/prosePresentation";
import { i18n as uiI18n, useTranslation as useUiTranslation, createUiMessageError, presentErrorMessage } from "@/i18n";
import { WorkspaceColumns } from "@/components/layout/resizableWorkspace";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { ApiResponse } from "@ai-novel/shared/types/api";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type {
  ChapterEditorDiagnosticCard,
  ChapterEditorCursorContinuationRequest,
  ChapterEditorCursorOperation,
  ChapterEditorOperation,
  ChapterEditorRecommendedTask,
  ChapterEditorRevisionScope,
  ChapterEditorWorkspaceResponse,
  ReviewIssue,
} from "@ai-novel/shared/types/novel";
import type { HumanStyleIssueTag } from "@ai-novel/shared/types/styleEngine";
import { useCandidateAcceptance, useCandidateReview } from "./review";
import { applySavedRevisionToWorkspace, findRecommendedDiagnostic, removeCompletedDiagnostic } from "./diagnostics";
import {
  readChapterQualityDebtDetails,
} from "@ai-novel/shared/types/chapterQualityLoop";
import { AlertTriangle, PanelLeftOpen, PanelRightOpen } from "lucide-react";
import { createNovelSnapshot, previewChapterAiRevision, previewChapterCursorContinuation, resolveChapterAuditIssue, reviewNovelChapter, updateNovelChapter } from "@/api/novel";
import { setNovelChapterProvenance } from "@/api/novel/chapters";

import { buildHumanFeedbackInstruction, buildHumanFeedbackRepairBrief, countQuoteOccurrencesBeforeOffset } from "@/pages/directorNext/workspace/selectionRange";
import { resolveRevisionFocusParagraph } from "@/pages/directorNext/workspace/editing/directorChapterAdapter";
import { queryKeys } from "@/api/queryKeys";
import { invalidateEditorQueries, refreshConflictingChapter } from "./document/editorQueries";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { useLLMStore } from "@/store/llmStore";
import ChapterEditorDirectorPanel from "./ChapterEditorDirectorPanel";
import type { FocusedReviewResult } from "./assistant/FocusedReviewPanel";
import {
  advanceFocusedReviewFocus,
  EMPTY_FOCUSED_REVIEW_FOCUS,
  locateFocusedReviewIssues,
  resolveChapterEditorFocus,
  resolveFocusedReviewRange,
} from "./assistant/focusedReviewEvidence";
import ChapterEditorSidebar from "./ChapterEditorSidebar";
import ChapterVersionDrawer from "./ChapterVersionDrawer";
import ChapterTextEditor from "./ChapterTextEditor";
import { useDraftWordCount } from "./largeDocument";
import type {
  ChapterEditorSelectionRange,
  ChapterEditorSessionState,
  ChapterEditorShellProps,
} from "./chapterEditorTypes";
import {
  buildAiRevisionRequest,
  countEditorWords,
  getSaveStatusLabel,
  getParagraphWindow,
  getParagraphIndicesForRange,
  getParagraphSelection,
  normalizeChapterContent,
  useChapterDraft,
} from "./document";

import {
  EMPTY_CHAPTER_EDITOR_SESSION as EMPTY_SESSION,
  toSelectionFromRange,
  useChapterEditorLayout,
} from "./useChapterEditorLayout";
import { ChapterEditorTopBar, ChapterQualityNoticeCard } from "./ChapterEditorTopBar";
import { ChapterEditorFocusBanner } from "./ChapterEditorFocusBanner";
import type { QuickHumanFeedbackPayload } from "./assistant/QuickHumanFeedbackBar";
import { promoteMarkedProseFeedback } from "./feedback/promoteFeedback";
import { useAuthorFeedback } from "./feedback/useAuthorFeedback";
import {
  AuthorPreferenceCandidateBanner,
  HistoricalChapterImpactBanner,
  useHistoricalChapterImpact,
  useManualEditPreferenceProposal,
} from "@/components/chapterEditing";

export default function ChapterEditorShell(props: ChapterEditorShellProps) {
  const { t } = useUiTranslation(["chapterEditor", "directorNext", "common"]);
  const {
    novelId,
    chapter,
    workspace,
    workspaceStatus,
    onBack,
    onOpenVersionHistory,
    onRefreshWorkspace,
    isRefreshingWorkspace,
  } = props;
  const llm = useLLMStore();
  const queryClient = useQueryClient();
  const lastPreviewRequestRef = useRef<ReturnType<typeof buildAiRevisionRequest> | null>(null);
  const lastPreviewDiagnosticRef = useRef<ChapterEditorDiagnosticCard | undefined>(undefined);
  const lastContinuationRequestRef = useRef<ChapterEditorCursorContinuationRequest | null>(null);
  const initialImpactKeyRef = useRef<string | null>(null);
  const initialRevisionFocusKeyRef = useRef<string | null>(null);
  const [activeRevisionFocusParagraph, setActiveRevisionFocusParagraph] = useState<number | null>(null);
  const [dismissedRevisionFocusKey, setDismissedRevisionFocusKey] = useState<string | null>(null);
  const qualityDebtDetails = useMemo(
    () => readChapterQualityDebtDetails(chapter?.riskFlags),
    [chapter?.riskFlags],
  );
  const authorFeedback = useAuthorFeedback({ novelId, chapterId: chapter?.id });
  const preferenceProposal = useManualEditPreferenceProposal({ novelId, chapterOrder: chapter?.order });
  const historicalImpact = useHistoricalChapterImpact({ novelId });
  const {
    selectedIssueTags,
    saveContrastOnAccept,
    setSaveContrastOnAccept,
    toggleIssueTag,
    stageContrastFeedback,
    clearContrastFeedback,
    resetAfterAccept,
    persistAcceptedContrast,
    humanFeedbackSummary,
    recordFeedbackMutation,
    removeFeedbackMutation,
  } = authorFeedback;

  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [selection, setSelection] = useState<ChapterEditorSelectionRange | null>(null);
  const [cursorOffset, setCursorOffset] = useState<number | null>(null);
  const [session, setSession] = useState<ChapterEditorSessionState>(EMPTY_SESSION);
  const [revisionScope, setRevisionScope] = useState<ChapterEditorRevisionScope>("selection");
  const [revisionInstruction, setRevisionInstruction] = useState("");
  const [focusedReviewInstruction, setFocusedReviewInstruction] = useState("");
  const [focusedReviewResult, setFocusedReviewResult] = useState<FocusedReviewResult | null>(null);
  const [focusedReviewError, setFocusedReviewError] = useState<string | null>(null);
  const [focusedReviewIssueIndex, setFocusedReviewIssueIndex] = useState<number | null>(null);
  const [focusedReviewCandidateCursor, setFocusedReviewCandidateCursor] = useState(0);
  const [provenanceOverride, setProvenanceOverride] = useState<import("@ai-novel/shared/types/novel").ChapterAuthorProvenance | null>(null);
  const [selectedDiagnosticId, setSelectedDiagnosticId] = useState<string | null>(null);
  const [focusRequestKey, setFocusRequestKey] = useState(0);
  const [isVersionDrawerOpen, setIsVersionDrawerOpen] = useState(false);
  const [loadedSnapshotId, setLoadedSnapshotId] = useState<string | null>(null);

  const draft = useChapterDraft({
    novelId,
    chapter: chapter ? { id: chapter.id, content: chapter.content, updatedAt: String(chapter.updatedAt) } : undefined,
    busy: session.status !== "idle",
  });
  const { contentDraft, savedContent, isDirty, hasExternalChange, restored, storageError } = draft;
  const focusedReviewStale = Boolean(
    focusedReviewResult
    && focusedReviewResult.contentSnapshot !== normalizeChapterContent(contentDraft),
  );

  useEffect(() => {
    setSaveStatus("idle");
    setSelection(null);
    setCursorOffset(null);
    setSession(EMPTY_SESSION);
    setRevisionInstruction("");
    setFocusedReviewInstruction("");
    setFocusedReviewResult(null);
    setFocusedReviewError(null);
    setFocusedReviewIssueIndex(null);
    setFocusedReviewCandidateCursor(0);
    setProvenanceOverride(null);
    setRevisionScope("selection");
    setIsVersionDrawerOpen(false);
    setLoadedSnapshotId(null);
    lastPreviewRequestRef.current = null;
    lastPreviewDiagnosticRef.current = undefined;
    setFocusRequestKey(0);
    lastContinuationRequestRef.current = null;
    initialImpactKeyRef.current = null;
    initialRevisionFocusKeyRef.current = null;
    setActiveRevisionFocusParagraph(null);
    setDismissedRevisionFocusKey(null);
  }, [chapter?.id]);

  const onSelectionTextChangeRef = useRef(props.onSelectionTextChange);
  onSelectionTextChangeRef.current = props.onSelectionTextChange;
  useEffect(() => {
    if (!selection?.text) {
      onSelectionTextChangeRef.current?.(null);
      return;
    }
    onSelectionTextChangeRef.current?.(
      selection.text,
      countQuoteOccurrencesBeforeOffset(contentDraft, selection.text, selection.from),
    );
  }, [contentDraft, selection?.from, selection?.text]);
  useEffect(() => () => { onSelectionTextChangeRef.current?.(null); }, []);

  useEffect(() => {
    if (!workspace) {
      setSelectedDiagnosticId(null);
      return;
    }
    if (selectedDiagnosticId && !workspace.diagnosticCards.some((card) => card.id === selectedDiagnosticId)) {
      setSelectedDiagnosticId(null);
    }
  }, [selectedDiagnosticId, workspace]);

  const wordCount = useDraftWordCount(contentDraft, savedContent);
  const activeCandidate = useMemo(
    () => session.candidates?.find((candidate) => candidate.id === session.activeCandidateId) ?? session.candidates?.[0] ?? null,
    [session.activeCandidateId, session.candidates],
  );
  const selectedDiagnosticCard = useMemo(
    () => workspace?.diagnosticCards.find((card) => card.id === selectedDiagnosticId) ?? null,
    [selectedDiagnosticId, workspace],
  );
  const primaryDiagnosticCard = useMemo(
    () => workspace ? findRecommendedDiagnostic(workspace) ?? workspace.diagnosticCards[0] ?? null : null,
    [workspace],
  );
  const assistantDiagnosticCard = selectedDiagnosticCard
    ?? (!selection && cursorOffset === null && revisionScope === "selection" ? primaryDiagnosticCard : null);
  const clearFocusedReviewFocus = () => {
    setFocusedReviewIssueIndex(EMPTY_FOCUSED_REVIEW_FOCUS.issueIndex);
    setFocusedReviewCandidateCursor(EMPTY_FOCUSED_REVIEW_FOCUS.candidateCursor);
  };

  const focusedReviewRange = useMemo(
    () => resolveFocusedReviewRange({
      stale: focusedReviewStale,
      locations: focusedReviewResult?.locations,
      focus: { issueIndex: focusedReviewIssueIndex, candidateCursor: focusedReviewCandidateCursor },
      hasManualCursorOrSelection: Boolean(selection) || cursorOffset !== null,
      hasDiagnosticFocus: Boolean(selectedDiagnosticCard?.anchorRange),
    }),
    [
      cursorOffset,
      focusedReviewCandidateCursor,
      focusedReviewIssueIndex,
      focusedReviewResult,
      focusedReviewStale,
      selectedDiagnosticCard?.anchorRange,
      selection,
    ],
  );
  const editorFocus = resolveChapterEditorFocus({
    isIdle: session.status === "idle",
    selection: selection ? { from: selection.from, to: selection.to } : null,
    cursorOffset,
    diagnosticRange: selectedDiagnosticCard?.anchorRange ?? null,
    focusedReviewRange,
  });
  const actionContext = assistantDiagnosticCard ? "diagnostic" : selection ? "selection" : cursorOffset !== null ? "cursor" : "chapter";
  const selectedDiagnosticSelection = useMemo(
    () => toSelectionFromRange(contentDraft, selectedDiagnosticCard?.anchorRange ?? null),
    [contentDraft, selectedDiagnosticCard?.anchorRange],
  );
  const recommendedTaskSelection = useMemo(
    () => toSelectionFromRange(contentDraft, workspace?.recommendedTask?.anchorRange ?? null),
    [contentDraft, workspace?.recommendedTask?.anchorRange],
  );

  const invalidateChapterQueries = () => invalidateEditorQueries(queryClient, novelId, chapter?.id);

  const leaveEditor = (action?: () => void) => {
    if (props.externalLeaveGuard) {
      action?.();
      return;
    }
    if (isBusy) {
      toast.error(uiI18n.t("presentation.waitForTheCurrentOperationToFinishBeforeLeaving", {ns: "chapterEditor"}));
      return;
    }
    if ((isDirty || session.status === "ready") && !window.confirm(uiI18n.t("presentation.unsavedChangesCanBeRestoredFromYourDraftUnaccepted", {ns: "chapterEditor"}))) {
      return;
    }
    action?.();
  };

  const saveMutation = useMutation({
    mutationFn: async (nextContent: string) => {
      if (!chapter) {
        throw createUiMessageError({ key: "chapterEditor:presentation.noChapterIsSelected" });
      }
      const previousContent = draft.savedContent;
      const wasSnapshotRestore = Boolean(loadedSnapshotId);
      if (loadedSnapshotId) {
        await createNovelSnapshot(novelId, {
          triggerType: "manual",
          label: `chapter-editor:before-version-load:${chapter.order}:${Date.now()}`,
        });
      }
      const response = await updateNovelChapter(novelId, chapter.id, { content: nextContent, expectedUpdatedAt: draft.savedUpdatedAt, expectedContent: draft.savedContent });
      return { response, previousContent, nextContent, wasSnapshotRestore };
    },
    onMutate: () => {
      setSaveStatus("saving");
    },
    onSuccess: async ({ response, previousContent, nextContent, wasSnapshotRestore }) => {
      draft.acknowledgeSave(nextContent, { content: response.data?.content, updatedAt: String(response.data?.updatedAt ?? Date.now()) });
      setLoadedSnapshotId(null);
      setSaveStatus("saved");
      await invalidateChapterQueries();
      await props.onChapterSaved?.();
      toast.success(uiI18n.t("presentation.chapterManuscriptSaved", {ns: "chapterEditor"}));
      if (chapter) {
        void preferenceProposal.recordManualSave({
          chapterId: chapter.id,
          chapterOrder: chapter.order,
          beforeContent: previousContent,
          afterContent: nextContent,
          isSnapshotRestore: wasSnapshotRestore,
        });
        void historicalImpact.analyzeSavedChapter({
          chapterId: chapter.id,
          chapterOrder: chapter.order,
          chapterTitle: chapter.title,
          beforeContent: previousContent,
          afterContent: nextContent,
          hasDownstreamChapters: props.hasDownstreamChapters,
        });
      }
    },
    onError: (error) => {
      setSaveStatus("error");
      void refreshConflictingChapter(error, queryClient, novelId, chapter?.id);
      toast.error(error instanceof Error ? presentErrorMessage(error) : uiI18n.t("presentation.unableToSaveTheChapter", {ns: "chapterEditor"}));
    },
  });

  const reviewMutation = useMutation({
    mutationFn: async ({ focusRequest }: { focusRequest?: string } = {}) => {
      if (!chapter) {
        throw createUiMessageError({ key: "chapterEditor:presentation.noChapterIsSelected" });
      }
      if (isDirty || saveMutation.isPending) {
        throw createUiMessageError({ key: "chapterEditor:presentation.saveTheManuscriptBeforeRequestingAnotherReview" });
      }
      const contentSnapshot = normalizeChapterContent(savedContent);
      const data = await reviewNovelChapter(novelId, chapter.id, {
        provider: llm.provider,
        model: llm.model,
        temperature: 0.1,
        content: contentSnapshot,
        focusRequest,
      });
      if (focusRequest && (!data.success || !data.data?.score || !Array.isArray(data.data.issues))) {
        throw createUiMessageError({ key: "chapterEditor:focusedReviewFailed" });
      }
      return { data, contentSnapshot };
    },
    onSuccess: async (result, variables) => {
      const response = result.data;
      if (variables.focusRequest) {
        const { issues, score } = response.data!;
        setFocusedReviewResult({
          score,
          issues,
          contentSnapshot: result.contentSnapshot,
          locations: locateFocusedReviewIssues(result.contentSnapshot, issues),
        });
        setFocusedReviewIssueIndex(null);
        setFocusedReviewCandidateCursor(0);
        setFocusedReviewError(null);
        toast.success(uiI18n.t("focusedReviewComplete", { ns: "chapterEditor" }));
        return;
      }
      await invalidateChapterQueries();
      const assessment = response.data?.qualityAssessment;
      toast.success(assessment?.recommendedAction === "continue"
        ? uiI18n.t("presentation.reviewPassedThisChapterSOutstandingQualityNoticesAre", {ns: "chapterEditor"})
        : uiI18n.t("presentation.reviewCompletedAiFoundIssuesThatStillNeedAttention", {ns: "chapterEditor"}));
    },
    onError: (error, variables) => {
      if (variables?.focusRequest) {
        setFocusedReviewError(error instanceof Error ? presentErrorMessage(error) : uiI18n.t("focusedReviewFailed", { ns: "chapterEditor" }));
      }
      toast.error(error instanceof Error ? presentErrorMessage(error) : uiI18n.t("presentation.reviewFailedTryAgainLater", {ns: "chapterEditor"}));
    },
  });

  const resolveDiagnosticMutation = useMutation({
    mutationFn: async (issueId: string) => resolveChapterAuditIssue(novelId, issueId),
    onSuccess: async (_response, issueId) => {
      if (chapter) {
        queryClient.setQueryData<ApiResponse<ChapterEditorWorkspaceResponse>>(
          queryKeys.novels.chapterEditorWorkspace(novelId, chapter.id),
          (cached) => {
            const card = cached?.data?.diagnosticCards.find((item) => item.sourceIssueId === issueId);
            return cached?.data && card ? { ...cached, data: removeCompletedDiagnostic(cached.data, card) } : cached;
          },
        );
      }
      setSelectedDiagnosticId(null);
      await invalidateChapterQueries();
      onRefreshWorkspace?.();
      toast.success(uiI18n.t("presentation.theIssueIsMarkedAsAddressedAnalyzeAgainTo", {ns: "chapterEditor"}));
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : uiI18n.t("presentation.unableToUpdateTheIssueStatusTryAgainLater", {ns: "chapterEditor"}));
    },
  });

  const previewMutation = useMutation({
    mutationFn: async (request: ReturnType<typeof buildAiRevisionRequest>) => {
      if (!chapter) {
        throw createUiMessageError({ key: "chapterEditor:presentation.noChapterIsSelected" });
      }
      return previewChapterAiRevision(novelId, chapter.id, request);
    },
    onMutate: (request) => {
      lastPreviewRequestRef.current = request;
      setSession((current) => ({
        ...current,
        mode: "revision",
        diagnosticCard: lastPreviewDiagnosticRef.current,
        status: "loading",
        requestSource: request.source,
        presetOperation: request.presetOperation,
        customInstruction: request.instruction,
        scope: request.scope,
        targetRange: request.selection ?? {
          from: 0,
          to: contentDraft.length,
          text: contentDraft,
        },
        candidates: [],
        activeCandidateId: null,
        errorMessage: undefined,
      }));
    },
    onSuccess: (response) => {
      const data = response.data;
      if (!data) {
        setSession((current) => ({
          ...current,
          status: "error",
          errorMessage: { key: "chapterEditor:presentation.aiReturnedNoRevisionTryAgain" },
        }));
        return;
      }
      setSession((current) => ({
        ...data,
        mode: "revision",
        status: "ready",
        viewMode: "block",
        activeCandidateId: data.activeCandidateId ?? data.candidates[0]?.id ?? null,
        requestSource: current.requestSource,
        presetOperation: current.presetOperation,
        diagnosticCard: current.diagnosticCard,
        errorMessage: undefined,
      }));
      setSelection(null);
    },
    onError: (error) => {
      setSession((current) => ({
        ...current,
        status: "error",
        errorMessage: error instanceof Error ? error : { key: "chapterEditor:presentation.aiRevisionFailedTryAgain" },
      }));
    },
  });

  const continuationMutation = useMutation({
    mutationFn: async (request: ChapterEditorCursorContinuationRequest) => {
      if (!chapter) {
        throw createUiMessageError({ key: "chapterEditor:presentation.noChapterIsSelected" });
      }
      return previewChapterCursorContinuation(novelId, chapter.id, request);
    },
    onMutate: (request) => {
      lastContinuationRequestRef.current = request;
      setSession((current) => ({
        ...current,
        mode: "continuation",
        diagnosticCard: undefined,
        status: "loading",
        continuationOperation: request.operation,
        scope: "selection",
        targetRange: {
          from: request.cursorOffset,
          to: request.cursorOffset,
          text: "",
        },
        candidates: [],
        activeCandidateId: null,
        errorMessage: undefined,
      }));
    },
    onSuccess: (response) => {
      const data = response.data;
      if (!data) {
        setSession((current) => ({ ...current, status: "error", errorMessage: { key: "chapterEditor:presentation.aiReturnedNoContinuationTryAgain" } }));
        return;
      }
      setSession((current) => ({
        ...current,
        ...data,
        mode: "continuation",
        continuationOperation: data.operation,
        status: "ready",
        viewMode: "block",
        activeCandidateId: data.activeCandidateId ?? data.candidates[0]?.id ?? null,
        errorMessage: undefined,
      }));
      setSelection(null);
      setCursorOffset(null);
    },
    onError: (error) => {
      setSession((current) => ({
        ...current,
        status: "error",
        errorMessage: error instanceof Error ? error : { key: "chapterEditor:presentation.aiContinuationFailedTryAgain" },
      }));
    },
  });

  const effectiveProvenance: import("@ai-novel/shared/types/novel").ChapterAuthorProvenance | null =
    provenanceOverride
    ?? chapter?.authorProvenance
    ?? (contentDraft.trim() ? "ai_generated" : null);
  const isChapterLocked = effectiveProvenance === "human_locked";
  const chapterProvenanceText = provenanceLabel(effectiveProvenance);

  const lockMutation = useMutation({
    mutationFn: async (locked: boolean) => {
      if (!chapter) {
        throw createUiMessageError({ key: "chapterEditor:presentation.noChapterIsSelected" });
      }
      return setNovelChapterProvenance(novelId, chapter.id, {
        locked,
        expectedUpdatedAt: draft.savedUpdatedAt,
        expectedContent: draft.savedContent,
      });
    },
    onSuccess: async (response, locked) => {
      const updated = response.data;
      const nextProvenance = updated?.authorProvenance ?? (locked ? "human_locked" : chapter?.humanEditedAt ? "human_edited" : "ai_generated");
      setProvenanceOverride(nextProvenance);
      if (updated?.updatedAt) {
        draft.acknowledgeSave(contentDraft, { content: updated.content ?? contentDraft, updatedAt: String(updated.updatedAt) });
      }
      await invalidateChapterQueries();
      await queryClient.invalidateQueries({ queryKey: ["directorBookWorkspace", novelId] });
      await props.onChapterSaved?.();
      toast.success(uiI18n.t(locked ? "proseThisChapterIsFinalizedAndLockedAutomaticWriting" : "proseChapterUnlockedYouCanContinueEditingTheManuscript", { ns: "directorNext" }));
    },
    onError: (error) => {
      void refreshConflictingChapter(error, queryClient, novelId, chapter?.id);
      toast.error(error instanceof Error ? presentErrorMessage(error) : uiI18n.t("proseTheLockStatusCouldNotBeChangedRefresh", { ns: "directorNext" }));
    },
  });

  useEffect(() => {
    const handleSaveShortcut = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "s") {
        return;
      }
      event.preventDefault();
      if (chapter && !isChapterLocked && isDirty && !saveMutation.isPending) {
        saveMutation.mutate(contentDraft);
      }
    };
    window.addEventListener("keydown", handleSaveShortcut);
    return () => window.removeEventListener("keydown", handleSaveShortcut);
  }, [chapter, contentDraft, isChapterLocked, isDirty, saveMutation]);

  const review = useCandidateReview(session.sessionId ?? "", session.targetRange?.text ?? "", activeCandidate);
  const acceptMutation = useCandidateAcceptance({
    novelId, chapter, session, candidate: activeCandidate,
    selectedChangeIds: review.selectedChangeIds,
    content: contentDraft,
    sourceSnapshot: session.mode === "continuation"
      ? lastContinuationRequestRef.current?.contentSnapshot : lastPreviewRequestRef.current?.contentSnapshot,
    savedUpdatedAt: draft.savedUpdatedAt,
    savedContent: draft.savedContent,
    acknowledgeSave: draft.acknowledgeSave,
    onAccepted: async ({ nextContent, savedUpdatedAt, fullyAccepted }) => {
      let completedCard = fullyAccepted ? session.diagnosticCard : undefined;
      if (completedCard?.sourceIssueId) {
        try {
          const response = await resolveChapterAuditIssue(novelId, completedCard.sourceIssueId);
          if (!response.success) throw new Error(response.error || uiI18n.t("presentation.unableToUpdateTheIssueStatus", {ns: "chapterEditor"}));
        } catch {
          completedCard = undefined;
          toast.error(uiI18n.t("presentation.theManuscriptWasSavedButTheIssueStatusCould", {ns: "chapterEditor"}));
        }
      }
      if (chapter && session.targetRange) {
        queryClient.setQueryData<ApiResponse<ChapterEditorWorkspaceResponse>>(
          queryKeys.novels.chapterEditorWorkspace(novelId, chapter.id),
          (cached) => cached?.data ? {
            ...cached,
            data: applySavedRevisionToWorkspace(cached.data, {
              previousUpdatedAt: draft.savedUpdatedAt,
              savedUpdatedAt,
              previousContent: contentDraft,
              nextContent,
              targetRange: session.targetRange!,
              completedCard,
            }),
          } : cached,
        );
      }
      preferenceProposal.recordRevisionDecision("accepted", chapter, session, review.resultText);
      if (session.mode === "revision" && session.targetRange?.text?.trim()) {
        await persistAcceptedContrast({
          excerpt: session.targetRange.text,
          preferredText: review.resultText?.trim() || activeCandidate?.content?.trim() || "",
          fallbackNote: revisionInstruction.trim() || undefined,
        });
      }
      setSaveStatus("saved");
      setSession(EMPTY_SESSION);
      setRevisionInstruction("");
      resetAfterAccept();
      setSelectedDiagnosticId(null);
      await invalidateChapterQueries();
      await props.onChapterSaved?.();
      if (fullyAccepted && props.initialImpact) {
        await props.onImpactApplied?.();
      }
      setLoadedSnapshotId(null);
    },
  });

  const isBusy = saveMutation.isPending || previewMutation.isPending || continuationMutation.isPending
    || acceptMutation.isPending || reviewMutation.isPending || resolveDiagnosticMutation.isPending;
  useEffect(() => {
    props.onEditingStateChange?.({ isDirty, isBusy, hasCandidate: session.status === "ready" });
  }, [props.onEditingStateChange, isDirty, isBusy, session.status]);
  useEffect(() => {
    const handle = props.discardDraftRef;
    if (!handle) return;
    handle.current = draft.discardDraft;
    return () => { handle.current = null; };
  });

  const previewPayload = session.status === "loading" && session.targetRange
    ? {
      mode: "loading" as const,
      from: session.targetRange.from,
      to: session.targetRange.to,
      originalText: session.targetRange.text,
    }
    : session.status === "ready" && activeCandidate && session.targetRange && !review.error
      ? {
        mode: session.viewMode,
        from: session.targetRange.from,
        to: session.targetRange.to,
        diffChunks: activeCandidate.diffChunks,
        selectedChangeIds: review.selectedChangeIds,
        originalText: session.targetRange.text,
        candidateText: activeCandidate.content,
      }
      : null;

  if (!chapter) {
    return (
      <div className="rounded-3xl border border-dashed border-border/70 bg-muted/10 p-10 text-center text-sm text-muted-foreground">{uiI18n.t("selectAChapterToStartEditingItsManuscript", {ns: "chapterEditor"})}</div>
    );
  }

  const getSelectionTarget = (
    overrideSelection?: ChapterEditorSelectionRange | null,
    task?: ChapterEditorRecommendedTask | null,
  ) => overrideSelection
    ?? selection
    ?? selectedDiagnosticSelection
    ?? toSelectionFromRange(contentDraft, task?.anchorRange ?? null)
    ?? recommendedTaskSelection
    ?? null;

  const runRevision = (
    source: "preset" | "freeform",
    scope: ChapterEditorRevisionScope,
    options?: {
      presetOperation?: ChapterEditorOperation;
      instruction?: string;
      repairBrief?: ChapterEditorDiagnosticCard | ReturnType<typeof buildHumanFeedbackRepairBrief>;
      selectionOverride?: ChapterEditorSelectionRange | null;
      task?: ChapterEditorRecommendedTask | null;
      diagnosticCard?: ChapterEditorDiagnosticCard;
      contrastFeedback?: { issueTags: HumanStyleIssueTag[]; feedbackNote?: string };
    },
  ) => {
    if (isBusy || session.status !== "idle") {
      toast.error(uiI18n.t("presentation.acceptOrRejectTheCurrentCandidateBeforeAddressingAnother", {ns: "chapterEditor"}));
      return;
    }
    const resolvedSelection = scope === "selection"
      ? getSelectionTarget(options?.selectionOverride, options?.task)
      : null;

    if (scope === "selection" && !resolvedSelection) {
      toast.error(uiI18n.t("presentation.selectAManuscriptPassageOrLocateOneFromAn", {ns: "chapterEditor"}));
      return;
    }

    const selectedCardMatches = selectedDiagnosticCard?.anchorRange && resolvedSelection
      && selectedDiagnosticCard.anchorRange.from === resolvedSelection.from
      && selectedDiagnosticCard.anchorRange.to === resolvedSelection.to;
    const diagnosticCard = options?.diagnosticCard ?? (selectedCardMatches ? selectedDiagnosticCard! : undefined);
    const repairBrief = diagnosticCard ? {
      title: diagnosticCard.title,
      problemSummary: diagnosticCard.problemSummary,
      whyItMatters: diagnosticCard.whyItMatters,
      repairGoal: diagnosticCard.repairGoal,
      repairApproach: diagnosticCard.repairApproach,
      mustPreserve: diagnosticCard.mustPreserve,
    } : options?.repairBrief;
    stageContrastFeedback(options?.contrastFeedback);
    const request = buildAiRevisionRequest({
      source,
      scope,
      presetOperation: options?.presetOperation,
      instruction: options?.instruction,
      repairBrief,
      selection: resolvedSelection,
      content: contentDraft,
      provider: llm.provider,
      model: llm.model,
      temperature: llm.temperature,
    });
    lastPreviewDiagnosticRef.current = diagnosticCard;
    previewMutation.mutate(request);
  };

  useEffect(() => {
    const impact = props.initialImpact;
    if (!impact || initialImpactKeyRef.current === impact.key || isBusy || session.status !== "idle") {
      return;
    }
    const target = getParagraphSelection(contentDraft, impact.paragraph);
    if (!target) {
      return;
    }
    initialImpactKeyRef.current = impact.key;
    if (target.text !== impact.before) {
      setSelection(target);
      toast.error(uiI18n.t("recheckCharacterImpact", { ns: "chapterEditor" }), {duration: 6000});
      return;
    }
    setSelection(target);
    setCursorOffset(null);
    setSelectedDiagnosticId(null);
    setRevisionScope("selection");
    setRevisionInstruction(impact.instruction);
    setFocusRequestKey((current) => current + 1);
    runRevision("freeform", "selection", {
      instruction: impact.instruction,
      selectionOverride: target,
    });
  }, [contentDraft, isBusy, props.initialImpact, session.status]);

  useEffect(() => {
    const focus = props.initialRevisionFocus;
    if (!focus || initialRevisionFocusKeyRef.current === focus.key || isBusy || session.status !== "idle") {
      return;
    }
    const resolved = resolveRevisionFocusParagraph(contentDraft, focus);
    initialRevisionFocusKeyRef.current = focus.key;
    if (focus.instruction.trim()) {
      setRevisionInstruction(focus.instruction.trim());
    }
    if (!resolved) {
      return;
    }
    const target = getParagraphSelection(contentDraft, resolved.paragraph);
    if (!target) {
      return;
    }
    setActiveRevisionFocusParagraph(resolved.paragraph);
    setSelection(target);
    setCursorOffset(null);
    setSelectedDiagnosticId(null);
    setRevisionScope("selection");
    setFocusRequestKey((current) => current + 1);
  }, [contentDraft, isBusy, props.initialRevisionFocus, session.status]);

  const handleRunOperation = (operation: ChapterEditorOperation, customInstruction?: string) => {
    runRevision(
      operation === "custom" ? "freeform" : "preset",
      "selection",
      {
        presetOperation: operation === "custom" ? undefined : operation,
        instruction: customInstruction,
        selectionOverride: selection,
      },
    );
  };

  const handleRunCursorOperation = (operation: ChapterEditorCursorOperation, instruction?: string) => {
    if (isBusy || session.status !== "idle") {
      toast.error(uiI18n.t("presentation.finishTheCurrentOperationBeforeGeneratingContinuationCandidates", {ns: "chapterEditor"}));
      return;
    }
    if (cursorOffset === null) {
      toast.error(uiI18n.t("presentation.placeTheCursorInTheManuscriptBeforeChoosingA", {ns: "chapterEditor"}));
      return;
    }
    const normalizedContent = normalizeChapterContent(contentDraft);
    const cursorRange: ChapterEditorSelectionRange = {
      from: cursorOffset,
      to: cursorOffset,
      text: "",
    };
    const request: ChapterEditorCursorContinuationRequest = {
      operation,
      contentSnapshot: normalizedContent,
      cursorOffset,
      context: getParagraphWindow(normalizedContent, cursorRange),
      instruction: instruction?.trim() || undefined,
      provider: llm.provider,
      model: llm.model,
      temperature: llm.temperature,
    };
    continuationMutation.mutate(request);
  };

  const handleGhostSuggest = useCallback(async (content: string, offset: number): Promise<string | null> => {
    if (!chapter) {
      return null;
    }
    try {
      const normalizedContent = normalizeChapterContent(content);
      const response = await previewChapterCursorContinuation(novelId, chapter.id, {
        operation: "continue",
        contentSnapshot: normalizedContent,
        cursorOffset: offset,
        context: getParagraphWindow(normalizedContent, { from: offset, to: offset, text: "" }),
        provider: llm.provider,
        model: llm.model,
        temperature: llm.temperature,
      });
      const data = response.data;
      if (!data) {
        return null;
      }
      const active = data.candidates.find((candidate) => candidate.id === data.activeCandidateId) ?? data.candidates[0];
      return active?.content ?? null;
    } catch {
      return null;
    }
  }, [chapter, llm.model, llm.provider, llm.temperature, novelId]);

  const handleRegenerate = () => {
    if (session.mode === "continuation" && lastContinuationRequestRef.current) {
      continuationMutation.mutate(lastContinuationRequestRef.current);
      return;
    }
    if (!lastPreviewRequestRef.current) {
      return;
    }
    previewMutation.mutate(lastPreviewRequestRef.current);
  };

  const handleReject = () => {
    preferenceProposal.recordRevisionDecision("rejected", chapter, session, activeCandidate?.content);
    setSession(EMPTY_SESSION);
    clearContrastFeedback();
  };

  const handleLoadSnapshotContent = (content: string, snapshotId: string) => {
    draft.setContentDraft(content);
    setLoadedSnapshotId(snapshotId);
    setSaveStatus("idle");
    setSession(EMPTY_SESSION);
    setSelection(null);
    setCursorOffset(null);
    setSelectedDiagnosticId(null);
    clearFocusedReviewFocus();
  };

  const handleFocusDiagnostic = (card: ChapterEditorDiagnosticCard) => {
    if (isBusy || session.status !== "idle") return;
    setFocusRequestKey(0);
    clearFocusedReviewFocus();
    if (selectedDiagnosticId === card.id) {
      setSelectedDiagnosticId(null);
      return;
    }
    setSelectedDiagnosticId(card.id);
    setRevisionScope(card.recommendedScope);
    setSelection(null);
    setCursorOffset(null);
  };

  const handleRunDiagnostic = (card: ChapterEditorDiagnosticCard) => {
    if (isBusy || session.status !== "idle") return;
    if (contentDraft !== savedContent || workspace?.chapterMeta.updatedAt !== draft.savedUpdatedAt) {
      toast.error(uiI18n.t("presentation.theManuscriptHasChangedSaveAndAnalyzeThisChapter", {ns: "chapterEditor"}));
      return;
    }
    const target = toSelectionFromRange(contentDraft, card.anchorRange ?? null);
    if (card.recommendedScope === "selection" && !target) {
      toast.error(uiI18n.t("presentation.analyzeTheChapterAgainToConfirmTheIssueCard", {ns: "chapterEditor"}));
      return;
    }
    flushSync(() => {
      setSelectedDiagnosticId(card.id);
      clearFocusedReviewFocus();
      setSelection(target ?? toSelectionFromRange(contentDraft, { from: 0, to: contentDraft.length }));
      setCursorOffset(null);
      setRevisionScope(card.recommendedScope);
      setFocusRequestKey((current) => current + 1);
    });
    runRevision("preset", card.recommendedScope, {
      presetOperation: card.recommendedAction,
      selectionOverride: target,
      diagnosticCard: card,
      instruction: revisionInstruction.trim() || undefined,
    });
  };


  const handleRunSelectedDiagnostic = () => {
    if (!assistantDiagnosticCard) {
      return;
    }
    handleRunDiagnostic(assistantDiagnosticCard);
  };

  const handleRunFreeform = () => {
    const note = revisionInstruction.trim();
    if (revisionScope === "selection" && selectedIssueTags.length > 0) {
      runRevision("freeform", "selection", {
        instruction: buildHumanFeedbackInstruction(selectedIssueTags, note),
        repairBrief: buildHumanFeedbackRepairBrief(selectedIssueTags, note),
        contrastFeedback: { issueTags: selectedIssueTags, feedbackNote: note || undefined },
      });
      return;
    }
    runRevision("freeform", revisionScope, {
      instruction: note,
    });
  };

  const handleRunFocusedReview = () => {
    const focusRequest = focusedReviewInstruction.trim();
    if (!focusRequest) return;
    if (isDirty || saveMutation.isPending) {
      setFocusedReviewError(uiI18n.t("focusedReviewSaveFirst", { ns: "chapterEditor" }));
      return;
    }
    setFocusedReviewResult(null);
    clearFocusedReviewFocus();
    setFocusedReviewError(null);
    reviewMutation.mutate({ focusRequest });
  };

  const handleLocateFocusedReviewIssue = (issueIndex: number) => {
    if (focusedReviewStale || !focusedReviewResult) return;
    const nextFocus = advanceFocusedReviewFocus(
      { issueIndex: focusedReviewIssueIndex, candidateCursor: focusedReviewCandidateCursor },
      focusedReviewResult.locations,
      issueIndex,
    );
    if (!nextFocus) return;
    setSelection(null);
    setCursorOffset(null);
    setSelectedDiagnosticId(null);
    setFocusedReviewIssueIndex(nextFocus.issueIndex);
    setFocusedReviewCandidateCursor(nextFocus.candidateCursor);
    setFocusRequestKey((current) => current + 1);
  };

  const handleUseFocusedReviewSuggestion = (issue: ReviewIssue) => {
    setRevisionScope("chapter");
    setSelection(null);
    setCursorOffset(null);
    setSelectedDiagnosticId(null);
    clearFocusedReviewFocus();
    setRevisionInstruction(`${uiI18n.t("focusedReviewApplyPrefix", { ns: "chapterEditor" })}${issue.fixSuggestion}`);
  };

  const handleQuickHumanFeedback = (input: QuickHumanFeedbackPayload) => {
    const target = getSelectionTarget();
    if (!target) {
      toast.error(uiI18n.t("proseSelectAManuscriptPassageBeforeAddingFeedback", { ns: "directorNext" }));
      return;
    }
    const maybePromote = () => {
      if (input.alsoAddAntiAiRule || input.alsoSavePersonalMemory) {
        void promoteMarkedProseFeedback({ queryClient, novelId, excerpt: target.text, issueTags: input.issueTags, feedbackNote: input.feedbackNote, alsoAddAntiAiRule: input.alsoAddAntiAiRule, alsoSavePersonalMemory: input.alsoSavePersonalMemory });
      }
    };
    if (input.mode === "record") {
      recordFeedbackMutation.mutate({
        excerpt: target.text,
        issueTags: input.issueTags,
        feedbackNote: input.feedbackNote,
      }, { onSuccess: maybePromote });
      return;
    }
    maybePromote();
    const note = input.feedbackNote?.trim() ?? "";
    runRevision("freeform", "selection", {
      instruction: buildHumanFeedbackInstruction(input.issueTags, note),
      repairBrief: buildHumanFeedbackRepairBrief(input.issueTags, note),
      selectionOverride: target,
      contrastFeedback: { issueTags: input.issueTags, feedbackNote: note || undefined },
    });
  };

  const handleRecordSelectionFeedback = () => {
    const target = getSelectionTarget();
    if (!target) {
      toast.error(uiI18n.t("proseSelectAManuscriptPassageBeforeAddingFeedback", { ns: "directorNext" }));
      return;
    }
    if (selectedIssueTags.length === 0 && !revisionInstruction.trim()) {
      toast.error(uiI18n.t("proseChooseAnIssueTagOrWriteSomeFeedback", { ns: "directorNext" }));
      return;
    }
    recordFeedbackMutation.mutate({
      excerpt: target.text,
      issueTags: selectedIssueTags,
      feedbackNote: revisionInstruction.trim() || undefined,
    });
  };

  const canRunSelectionRevision = Boolean(getSelectionTarget());
  const headerSaveLabel = getSaveStatusLabel(saveStatus, isDirty);
  const cursorParagraph = cursorOffset !== null
    ? getParagraphIndicesForRange(contentDraft, { from: cursorOffset, to: cursorOffset })
    : null;
  const cursorTargetLabel = cursorParagraph ? uiI18n.t("presentation.paragraphCursor",{ns:"chapterEditor",paragraph:cursorParagraph.startIndex+1}) : uiI18n.t("presentation.atTheManuscriptCursor", {ns: "chapterEditor"});
  const {
    layoutMode,
    setLayoutMode,
    panelsCollapsed,
    setPanelsCollapsed,
    effectiveLayout,
    leftCollapsed,
    rightCollapsed,
    rightPanelCollapsed,
    openQualityNotice,
  } = useChapterEditorLayout(session.status === "idle");

  const qualityNotice = qualityDebtDetails ? (
    <ChapterQualityNoticeCard
      details={qualityDebtDetails}
      isDirty={isDirty}
      isSaving={saveMutation.isPending}
      isReviewing={reviewMutation.isPending}
      onReviewAgain={() => reviewMutation.mutate({})}
    />
  ) : null;

  const showRevisionFocusBanner = Boolean(
    props.initialRevisionFocus && dismissedRevisionFocusKey !== props.initialRevisionFocus.key,
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ChapterEditorTopBar
        headerExtra={props.headerExtra}
        backLabel={props.backLabel}
        onBack={onBack ? () => leaveEditor(onBack) : undefined}
        chapterOrder={chapter.order}
        chapterTitle={chapter.title}
        wordCount={wordCount}
        headerSaveLabel={headerSaveLabel}
        chapterProvenanceText={chapterProvenanceText}
        isChapterLocked={isChapterLocked}
        isTogglingLock={lockMutation.isPending}
        isDirty={isDirty}
        isSaving={saveMutation.isPending}
        hasQualityDebt={Boolean(qualityDebtDetails)}
        effectiveLayout={effectiveLayout}
        diagnosticCount={workspace?.diagnosticCards.length ?? 0}
        onOpenQualityNotice={openQualityNotice}
        onSwitchToStandardLayout={() => setLayoutMode("standard")}
        onOpenVersionDrawer={() => setIsVersionDrawerOpen(true)}
        onToggleLock={() => lockMutation.mutate(!isChapterLocked)}
        onSave={() => saveMutation.mutate(contentDraft)}
      />

      {(restored || hasExternalChange || storageError) ? (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-950">
          <span>{storageError ? uiI18n.t("yourBrowserCannotSaveTheLocalDraftSaveIt", { ns: "chapterEditor" }) : hasExternalChange ? uiI18n.t("aNewerSavedVersionIsAvailableYourDraftHas", { ns: "chapterEditor" }) : uiI18n.t("yourUnsavedManuscriptDraftHasBeenRestored", { ns: "chapterEditor" })}</span>
          {hasExternalChange ? <Button size="sm" variant="outline" className="h-7 text-xs" onClick={draft.loadSavedVersion}>{uiI18n.t("loadTheNewerSavedVersion", { ns: "chapterEditor" })}</Button> : null}
        </div>
      ) : null}

      <WorkspaceColumns layoutId="chapter-editor" className="grid min-h-0 flex-1 overflow-y-auto xl:overflow-hidden xl:workspace-split"
        left={effectiveLayout === "standard" ? { label: t("resizeChapterInformation"), initial: leftCollapsed ? "44px" : "292px", min: leftCollapsed ? 44 : 210, collapsed: leftCollapsed } : undefined}
        right={effectiveLayout !== "immersive" ? { label: t("resizeRevisionPanel"), initial: rightCollapsed ? "44px" : effectiveLayout === "wide" ? "380px" : "392px", min: rightCollapsed ? 44 : 260, collapsed: rightCollapsed } : undefined}>
        {effectiveLayout === "standard" && panelsCollapsed.left ? (
        <div className="order-1 flex min-h-0 flex-col items-center gap-2 py-2 xl:order-none">
          <Button size="icon" variant="ghost" className="h-8 w-8" title={uiI18n.t("expandLeftSidebar", {ns: "chapterEditor"})} onClick={() => setPanelsCollapsed((current) => ({ ...current, left: false }))}>
            <PanelLeftOpen className="h-4 w-4" />
          </Button>
          <span className="text-xs text-muted-foreground" style={{ writingMode: "vertical-rl" }}>{uiI18n.t("chapterInformation", {ns: "chapterEditor"})}</span>
          {qualityDebtDetails ? (
            <Button size="icon" variant="ghost" className="h-8 w-8 text-amber-600 hover:text-amber-700" title={uiI18n.t("viewChapterQualityNotices", {ns: "chapterEditor"})} aria-label={uiI18n.t("viewChapterQualityNotices", {ns: "chapterEditor"})} onClick={openQualityNotice}>
              <AlertTriangle className="h-4 w-4" />
            </Button>
          ) : null}
        </div>
        ) : effectiveLayout === "standard" ? (
        <div className="order-1 min-h-0 overflow-y-auto xl:order-none">
          <ChapterEditorSidebar
            chapter={chapter}
            workspace={workspace}
            workspaceStatus={workspaceStatus}
            wordCount={wordCount}
            saveStatusLabel={headerSaveLabel}
            provenanceLabel={chapterProvenanceText}
            isLocked={isChapterLocked}
            isTogglingLock={lockMutation.isPending}
            isDirty={isDirty}
            isSaving={saveMutation.isPending}
            selectedDiagnosticId={selectedDiagnosticId}
            onBack={onBack ? () => leaveEditor(onBack) : undefined}
            backLabel={props.backLabel}
            onToggleLock={() => lockMutation.mutate(!isChapterLocked)}
            onOpenChapterVersions={() => setIsVersionDrawerOpen(true)}
            onOpenVersionHistory={onOpenVersionHistory ? () => leaveEditor(onOpenVersionHistory) : undefined}
            onRefreshWorkspace={onRefreshWorkspace}
            isRefreshingWorkspace={isRefreshingWorkspace}
            onSave={() => saveMutation.mutate(contentDraft)}
            onFocusDiagnostic={handleFocusDiagnostic}
            onRunDiagnostic={handleRunDiagnostic}
            onResolveDiagnostic={(card) => {
              if (card.sourceIssueId) {
                resolveDiagnosticMutation.mutate(card.sourceIssueId);
              }
            }}
            isResolvingDiagnostic={resolveDiagnosticMutation.isPending}
            diagnosticsDisabled={isBusy || session.status !== "idle"}
            onCollapse={() => setPanelsCollapsed((current) => ({ ...current, left: true }))}
            qualityNotice={qualityNotice}
            showHeaderActions={false}
          />
        </div>
        ) : null}

        <div className={`relative order-3 flex min-h-0 flex-col overflow-hidden border-x border-border/40 bg-background xl:order-none ${effectiveLayout === "immersive" ? "mx-auto w-full max-w-[56rem] border-x-0" : ""}`}>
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
            chapterTitle={historicalImpact.impactState?.chapterTitle ?? chapter.title}
            onDismiss={historicalImpact.dismissImpact}
            onHandoffToBookEdit={props.onHandoffToBookEdit}
            onHandoffToStoryBranching={props.onHandoffToStoryBranching}
          />
          <ChapterEditorFocusBanner
            initialImpact={props.initialImpact}
            initialRevisionFocus={props.initialRevisionFocus}
            showRevisionFocusBanner={showRevisionFocusBanner}
            activeRevisionFocusParagraph={activeRevisionFocusParagraph}
            selection={selection}
            isSessionIdle={session.status === "idle"}
            isBusy={isBusy}
            isChapterLocked={isChapterLocked}
            revisionInstruction={revisionInstruction}
            onRunQuickRewrite={(instruction, selectionOverride) => runRevision("freeform", "selection", {
              instruction,
              selectionOverride,
            })}
            onDismissRevisionFocus={setDismissedRevisionFocusKey}
          />
          <ChapterTextEditor
            value={contentDraft}
            documentKey={chapter.id}
            onQuickOperation={(operation) => handleRunOperation(operation)}
            onQuickInstruction={(instruction) => handleRunOperation("custom", instruction)}
            onQuickHumanFeedback={handleQuickHumanFeedback}
            recordingHumanFeedback={recordFeedbackMutation.isPending}
            onGhostSuggest={handleGhostSuggest}
            ghostSuspended={isBusy || session.status !== "idle"}
            layoutMode={layoutMode}
            onLayoutModeChange={setLayoutMode}
            diagnosticRanges={[
              ...(workspace?.diagnosticCards ?? [])
                .map((card) => card.anchorRange)
                .filter((range): range is { from: number; to: number } => Boolean(range)),
              ...(!focusedReviewStale ? (focusedReviewResult?.locations ?? []).flatMap((location) => location.candidateRanges) : []),
            ]}
            readOnly={isChapterLocked || session.status !== "idle"}
            onChange={(next) => {
              draft.setContentDraft(next);
              setSaveStatus("idle");
            }}
            onSelectionChange={(nextSelection) => {
              setSelection(nextSelection);
              if (nextSelection) {
                setRevisionScope("selection");
                setFocusRequestKey(0);
                setCursorOffset(null);
                setSelectedDiagnosticId(null);
                clearFocusedReviewFocus();
              }
            }}
            onCursorChange={(offset) => {
              setCursorOffset(offset);
              if (offset !== null) {
                setRevisionScope("selection");
                setFocusRequestKey(0);
                setSelection(null);
                setSelectedDiagnosticId(null);
                clearFocusedReviewFocus();
              }
            }}
            preview={previewPayload}
            focusRequestKey={focusRequestKey}
            focusSource={editorFocus.focusSource}
            focusRange={editorFocus.focusRange}
          />
        </div>

        {effectiveLayout === "standard" && rightPanelCollapsed ? (
        <div className="order-2 flex min-h-0 flex-col items-center gap-2 py-2 xl:order-none">
          <Button size="icon" variant="ghost" className="h-8 w-8" title={uiI18n.t("expandRightSidebar", {ns: "chapterEditor"})} onClick={() => setPanelsCollapsed((current) => ({ ...current, right: false }))}>
            <PanelRightOpen className="h-4 w-4" />
          </Button>
          <span className="text-xs text-muted-foreground" style={{ writingMode: "vertical-rl" }}>{uiI18n.t("aiRevision", {ns: "chapterEditor"})}</span>
        </div>
        ) : effectiveLayout !== "immersive" ? (
        <div className="order-2 min-h-0 overflow-hidden xl:order-none">
            <ChapterEditorDirectorPanel
              novelId={novelId}
              workspace={workspace}
              workspaceStatus={workspaceStatus}
              selectedDiagnosticCard={assistantDiagnosticCard}
              actionContext={actionContext}
              cursorTargetDescription={cursorTargetLabel}
              selectionTargetDescription={selection ? uiI18n.t("presentation.selectedCharacters",{ns:"chapterEditor",characters:countEditorWords(selection.text)}) : ""}
              selectionPreview={selection?.text}
              selectedIssueTags={selectedIssueTags}
              recordingHumanFeedback={recordFeedbackMutation.isPending}
              humanFeedbackSummary={humanFeedbackSummary}
              removingFeedbackPattern={removeFeedbackMutation.isPending ? (removeFeedbackMutation.variables ?? null) : null}
              saveContrastOnAccept={saveContrastOnAccept}
              onSaveContrastOnAcceptChange={setSaveContrastOnAccept}
              onRemoveFeedbackPair={(aiPattern) => removeFeedbackMutation.mutate(aiPattern)}
              onToggleIssueTag={toggleIssueTag}
              onRecordHumanFeedback={handleRecordSelectionFeedback}
              focusedReviewInstruction={focusedReviewInstruction}
              onFocusedReviewInstructionChange={setFocusedReviewInstruction}
              onRunFocusedReview={handleRunFocusedReview}
              focusedReviewResult={focusedReviewResult}
              focusedReviewError={focusedReviewError}
              focusedReviewStale={focusedReviewStale}
              isFocusedReviewing={reviewMutation.isPending}
              onUseFocusedReviewSuggestion={handleUseFocusedReviewSuggestion}
              onLocateFocusedReviewIssue={handleLocateFocusedReviewIssue}
              session={session}
              activeCandidate={activeCandidate}
              diffChanges={review.changes}
              selectedDiffChangeIds={review.selectedChangeIds}
              reviewError={review.error}
              hasSelectedChanges={review.resultText !== session.targetRange?.text}
              revisionScope={revisionScope}
              revisionInstruction={revisionInstruction}
              canRunSelectionRevision={canRunSelectionRevision}
              isGenerating={isBusy}
              isApplying={acceptMutation.isPending}
              onInstructionChange={setRevisionInstruction}
              onScopeChange={(scope) => {
                setRevisionScope(scope);
                if (scope === "chapter") {
                  setSelection(null);
                  setCursorOffset(null);
                  setSelectedDiagnosticId(null);
                  setFocusRequestKey(0);
                }
              }}
              onRunCursorOperation={(operation) => handleRunCursorOperation(operation, revisionInstruction)}
              onRunSelectionOperation={(operation) => handleRunOperation(operation, revisionInstruction.trim() || undefined)}
              onRunSelectedDiagnostic={handleRunSelectedDiagnostic}
              onRunFreeform={handleRunFreeform}
              onSelectCandidate={(candidateId) => setSession((current) => ({ ...current, activeCandidateId: candidateId }))}
              onSelectAllChanges={review.selectAll}
              onToggleDiffChange={review.toggleChange}
              onChangeViewMode={(mode) => setSession((current) => ({ ...current, viewMode: mode }))}
              onAccept={() => acceptMutation.mutate()}
              onReject={handleReject}
              onRegenerate={handleRegenerate}
              onCollapse={effectiveLayout === "standard" ? () => setPanelsCollapsed((current) => ({ ...current, right: true })) : undefined}
              safeRewriteNode={props.safeRewriteNode}
            />
        </div>
        ) : null}
      </WorkspaceColumns>
      <ChapterVersionDrawer
        novelId={novelId}
        chapterId={chapter.id}
        chapterTitle={chapter.title}
        open={isVersionDrawerOpen}
        onOpenChange={setIsVersionDrawerOpen}
        currentContent={contentDraft}
        isDirty={isDirty}
        onLoadContent={handleLoadSnapshotContent}
      />
    </div>
  );
}
