import {provenanceLabel} from "@/lib/prosePresentation";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, localizeMessage, createUiMessageError, presentErrorMessage } from "@/i18n";
import { WorkspaceColumns } from "@/components/layout/resizableWorkspace";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { ApiResponse } from "@ai-novel/shared/types/api";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  ChapterEditorDiagnosticCard,
  ChapterEditorCursorContinuationRequest,
  ChapterEditorCursorOperation,
  ChapterEditorOperation,
  ChapterEditorRecommendedTask,
  ChapterEditorRevisionScope,
  ChapterEditorTargetRange,
  ChapterEditorWorkspaceResponse,
  ReviewIssue,
} from "@ai-novel/shared/types/novel";
import type { HumanStyleIssueTag } from "@ai-novel/shared/types/styleEngine";
import { useCandidateAcceptance, useCandidateReview } from "./review";
import { applySavedRevisionToWorkspace, findRecommendedDiagnostic, removeCompletedDiagnostic } from "./diagnostics";
import {
  readChapterQualityDebtDetails,
  type ChapterQualityDebtDetails,
} from "@ai-novel/shared/types/chapterQualityLoop";
import { AlertTriangle, ArrowLeft, Check, History, Loader2, Lock, LockOpen, PanelLeftOpen, PanelRightOpen, X } from "lucide-react";
import { createNovelSnapshot, previewChapterAiRevision, previewChapterCursorContinuation, resolveChapterAuditIssue, reviewNovelChapter, updateNovelChapter } from "@/api/novel";
import { getNovelHumanStyleFeedback, recordNovelHumanStyleFeedback, removeNovelHumanStyleFeedback, setNovelChapterProvenance } from "@/api/novel/chapters";

import { buildHumanFeedbackInstruction, buildHumanFeedbackRepairBrief } from "@/pages/directorNext/workspace/selectionRange";
import { resolveRevisionFocusParagraph } from "@/pages/directorNext/workspace/editing/directorChapterAdapter";
import { queryKeys } from "@/api/queryKeys";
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

const EMPTY_SESSION: ChapterEditorSessionState = {
  sessionId: "",
  scope: "selection",
  targetRange: {
    from: 0,
    to: 0,
    text: "",
  },
  candidates: [],
  activeCandidateId: null,
  status: "idle",
  viewMode: "block",
  mode: "revision",
};

function formatQualityDebtSource(source: string | null): string {
  if (source === "repair_recheck") return uiI18n.t("presentation.reviewAfterAutomaticRepair", {ns: "chapterEditor"});
  if (source === "pipeline_review") return uiI18n.t("presentation.automaticAiReview", {ns: "chapterEditor"});
  if (source === "manual_review") return uiI18n.t("presentation.manualReview", {ns: "chapterEditor"});
  return uiI18n.t("presentation.historicalQualityRecord", {ns: "chapterEditor"});
}

function formatQualityDebtAttempts(details: ChapterQualityDebtDetails): string {
  if (details.repairAttemptsUsed === null) {
    return uiI18n.t("presentation.automaticRepairAttemptsWereNotRecordedInThisHistory", {ns: "chapterEditor"});
  }
  if (details.repairAttemptsAllowed === 0) {
    return uiI18n.t("presentation.repairAttemptsDisabled",{ns:"chapterEditor",used:details.repairAttemptsUsed});
  }
  return uiI18n.t("presentation.repairAttempts",{ns:"chapterEditor",used:details.repairAttemptsUsed,allowed:details.repairAttemptsAllowed ?? uiI18n.t("unavailable")});
}

function toSelectionFromRange(
  content: string,
  range?: Pick<ChapterEditorTargetRange, "from" | "to"> | null,
): ChapterEditorSelectionRange | null {
  if (!range) {
    return null;
  }
  if (range.from < 0 || range.to <= range.from || range.to > content.length) {
    return null;
  }
  const text = content.slice(range.from, range.to);
  if (!text.trim()) {
    return null;
  }
  return {
    from: range.from,
    to: range.to,
    text,
  };
}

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
  const pendingContrastRef = useRef<{ issueTags: HumanStyleIssueTag[]; feedbackNote?: string } | null>(null);
  const qualityDebtDetails = useMemo(
    () => readChapterQualityDebtDetails(chapter?.riskFlags),
    [chapter?.riskFlags],
  );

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
  const [selectedIssueTags, setSelectedIssueTags] = useState<HumanStyleIssueTag[]>([]);
  const [saveContrastOnAccept, setSaveContrastOnAccept] = useState(false);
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
    setSelectedIssueTags([]);
    setSaveContrastOnAccept(false);
    setProvenanceOverride(null);
    pendingContrastRef.current = null;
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

  useEffect(() => {
    if (!workspace) {
      setSelectedDiagnosticId(null);
      return;
    }
    if (selectedDiagnosticId && !workspace.diagnosticCards.some((card) => card.id === selectedDiagnosticId)) {
      setSelectedDiagnosticId(null);
    }
  }, [selectedDiagnosticId, workspace]);

  const wordCount = useMemo(() => countEditorWords(contentDraft), [contentDraft]);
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

  const invalidateChapterQueries = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.novels.detail(novelId) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.novels.simpleShelf(novelId) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.novels.qualityReport(novelId) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.novels.snapshots(novelId) }),
      chapter?.id
        ? queryClient.invalidateQueries({ queryKey: queryKeys.novels.chapterPlan(novelId, chapter.id) })
        : Promise.resolve(),
      chapter?.id
        ? queryClient.invalidateQueries({ queryKey: queryKeys.novels.chapterSnapshots(novelId, chapter.id) })
        : Promise.resolve(),
      chapter?.id
        ? queryClient.invalidateQueries({ queryKey: queryKeys.novels.chapterAuditReports(novelId, chapter.id) })
        : Promise.resolve(),
      queryClient.invalidateQueries({ queryKey: queryKeys.novels.latestStateSnapshot(novelId) }),
    ]);
  };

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
      if (loadedSnapshotId) {
        await createNovelSnapshot(novelId, {
          triggerType: "manual",
          label: `chapter-editor:before-version-load:${chapter.order}:${Date.now()}`,
        });
      }
      return updateNovelChapter(novelId, chapter.id, { content: nextContent, expectedUpdatedAt: draft.savedUpdatedAt, expectedContent: draft.savedContent });
    },
    onMutate: () => {
      setSaveStatus("saving");
    },
    onSuccess: async (response, nextContent) => {
      draft.acknowledgeSave(nextContent, { content: response.data?.content, updatedAt: String(response.data?.updatedAt ?? Date.now()) });
      setLoadedSnapshotId(null);
      setSaveStatus("saved");
      await invalidateChapterQueries();
      await props.onChapterSaved?.();
      toast.success(uiI18n.t("presentation.chapterManuscriptSaved", {ns: "chapterEditor"}));
    },
    onError: (error) => {
      setSaveStatus("error");
      const status = (error as { response?: { status?: number }; status?: number } | null)?.response?.status
        ?? (error as { status?: number } | null)?.status;
      if (status === 409) {
        void invalidateChapterQueries();
      }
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

  const humanFeedbackQuery = useQuery({
    queryKey: ["directorBookHumanFeedback", novelId],
    queryFn: () => getNovelHumanStyleFeedback(novelId),
    enabled: Boolean(novelId),
    retry: false,
  });

  const recordFeedbackMutation = useMutation({
    mutationFn: async (input: { excerpt: string; preferredText?: string; issueTags: HumanStyleIssueTag[]; feedbackNote?: string }) => {
      if (!chapter) {
        throw createUiMessageError({ key: "chapterEditor:presentation.noChapterIsSelected" });
      }
      return recordNovelHumanStyleFeedback(novelId, chapter.id, input);
    },
    onSuccess: async (response) => {
      const count = response.data?.contrastPairs.length ?? 0;
      setSelectedIssueTags([]);
      await queryClient.invalidateQueries({ queryKey: ["directorBookHumanFeedback", novelId] });
      toast.success(uiI18n.t("proseExampleSavedInTotalFutureWritingAndRevisions", { ns: "directorNext", count }));
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : uiI18n.t("proseTheExampleCouldNotBeSavedTryAgain", { ns: "directorNext" }));
    },
  });

  const removeFeedbackMutation = useMutation({
    mutationFn: (aiPattern: string) => removeNovelHumanStyleFeedback(novelId, aiPattern),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["directorBookHumanFeedback", novelId] });
      toast.success(uiI18n.t("removeExampleSuccess", { ns: "chapterEditor" }));
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : uiI18n.t("removeExampleFailed", { ns: "chapterEditor" }));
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
      if (saveContrastOnAccept && session.mode === "revision" && session.targetRange?.text?.trim() && chapter) {
        const meta = pendingContrastRef.current;
        const preferredText = review.resultText?.trim() || activeCandidate?.content?.trim() || "";
        if (preferredText) {
          await recordNovelHumanStyleFeedback(novelId, chapter.id, {
            excerpt: session.targetRange.text,
            preferredText,
            issueTags: meta?.issueTags ?? selectedIssueTags,
            feedbackNote: meta?.feedbackNote ?? (revisionInstruction.trim() || undefined),
          }).catch(() => null);
          await queryClient.invalidateQueries({ queryKey: ["directorBookHumanFeedback", novelId] });
        }
      }
      setSaveStatus("saved");
      setSession(EMPTY_SESSION);
      setRevisionInstruction("");
      setSelectedIssueTags([]);
      setSaveContrastOnAccept(false);
      pendingContrastRef.current = null;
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
    pendingContrastRef.current = options?.contrastFeedback ?? null;
    setSaveContrastOnAccept(Boolean(options?.contrastFeedback));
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
    setSession(EMPTY_SESSION);
    setSaveContrastOnAccept(false);
    pendingContrastRef.current = null;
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

  const handleQuickHumanFeedback = (input: {
    issueTags: HumanStyleIssueTag[];
    feedbackNote?: string;
    mode: "rewrite" | "record";
  }) => {
    const target = getSelectionTarget();
    if (!target) {
      toast.error(uiI18n.t("proseSelectAManuscriptPassageBeforeAddingFeedback", { ns: "directorNext" }));
      return;
    }
    if (input.mode === "record") {
      recordFeedbackMutation.mutate({
        excerpt: target.text,
        issueTags: input.issueTags,
        feedbackNote: input.feedbackNote,
      });
      return;
    }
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
  const [layoutMode, setLayoutMode] = useState<"standard" | "wide" | "immersive">(() => {
    try {
      const saved = globalThis.localStorage?.getItem("ai-novel:chapter-editor:layout:v1");
      return saved === "wide" || saved === "immersive" ? saved : "standard";
    } catch {
      return "standard";
    }
  });

  useEffect(() => {
    try {
      globalThis.localStorage?.setItem("ai-novel:chapter-editor:layout:v1", layoutMode);
    } catch {
      // Best-effort persistence.
    }
  }, [layoutMode]);

  const [panelsCollapsed, setPanelsCollapsed] = useState<{ left: boolean; right: boolean }>(() => {
    try {
      const saved = globalThis.localStorage?.getItem("ai-novel:chapter-editor:panels:v1");
      const parsed = saved ? JSON.parse(saved) as { left?: unknown; right?: unknown } : null;
      return { left: parsed?.left === true, right: parsed?.right === true };
    } catch {
      return { left: false, right: false };
    }
  });

  useEffect(() => {
    try {
      globalThis.localStorage?.setItem("ai-novel:chapter-editor:panels:v1", JSON.stringify(panelsCollapsed));
    } catch {
      // Best-effort persistence.
    }
  }, [panelsCollapsed]);

  // Candidate review always gets the full three-column layout: its accept /
  // reject controls live in the right panel.
  const effectiveLayout = session.status !== "idle" ? "standard" : layoutMode;
  const rightPanelCollapsed = panelsCollapsed.right && session.status === "idle";
  const leftCollapsed = panelsCollapsed.left;
  const rightCollapsed = effectiveLayout === "standard" && rightPanelCollapsed;

  const openQualityNotice = () => {
    setLayoutMode("standard");
    setPanelsCollapsed((current) => ({ ...current, left: false }));
  };
  const qualityNotice = qualityDebtDetails ? (
    <section aria-label={uiI18n.t("chapterQualityNotices", {ns: "chapterEditor"})} className="space-y-3 rounded-xl bg-amber-50 px-3 py-3 text-sm text-amber-950">
      <div className="flex items-center gap-2 font-medium">
        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
        {uiI18n.t("theManuscriptRemainsUsable", {ns: "chapterEditor"})}</div>
      <details className="text-xs leading-5 text-amber-900/80">
        <summary className="cursor-pointer font-medium">{uiI18n.t("qualityNeedsAttentionViewDetails", {ns: "chapterEditor"})}</summary>
        <div className="mt-2 space-y-1">
          <p>{localizeMessage(qualityDebtDetails.reasonUiMessage,qualityDebtDetails.reason) || uiI18n.t("aiReviewFoundLocalIssues", {ns: "chapterEditor"})}</p>
          <p><UiText namespace="chapterEditor" messageKey="sourceLabel" values={{value1: (formatQualityDebtSource(qualityDebtDetails.source))}} /></p>
          <p><UiText namespace="chapterEditor" messageKey="automaticRepair" values={{value1: (formatQualityDebtAttempts(qualityDebtDetails))}} /></p>
        </div>
      </details>
      {isDirty ? <p className="text-xs font-medium">{uiI18n.t("saveTheManuscriptBeforeAskingAiToReviewIt", {ns: "chapterEditor"})}</p> : null}
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="w-full border-amber-300 bg-white/70 hover:bg-white"
        disabled={isDirty || saveMutation.isPending || reviewMutation.isPending}
        onClick={() => reviewMutation.mutate({})}
      >
        {reviewMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        {uiI18n.t("reviewAgainToConfirm", {ns: "chapterEditor"})}</Button>
    </section>
  ) : null;

  const showRevisionFocusBanner = Boolean(
    props.initialRevisionFocus && dismissedRevisionFocusKey !== props.initialRevisionFocus.key,
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Single unified 48px editor top bar across all layout modes */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border/60 bg-background px-3 sm:px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          {props.headerExtra}
          {onBack ? (
            <Button size="sm" variant="ghost" className="h-8 shrink-0 gap-1.5 px-2.5 text-muted-foreground hover:text-foreground" onClick={() => leaveEditor(onBack)}>
              <ArrowLeft className="size-3.5" aria-hidden="true" />
              <span>{props.backLabel ?? uiI18n.t("backToChapterProduction", { ns: "chapterEditor" })}</span>
            </Button>
          ) : null}
          <span className="h-4 w-px shrink-0 bg-border/70" aria-hidden="true" />
          <h2 className="truncate text-sm font-semibold text-foreground">
            <UiText namespace="chapterEditor" messageKey="chapter" values={{ order: chapter.order, value2: chapter.title?.trim() || uiI18n.t("untitledChapter", { ns: "chapterEditor" }) }} />
          </h2>
          <span className="hidden shrink-0 text-xs text-muted-foreground md:inline">
            <UiText namespace="chapterEditor" messageKey="characters" values={{ wordCount, headerSaveLabel }} />
          </span>
          {chapterProvenanceText ? (
            <span className={`hidden shrink-0 text-xs lg:inline ${isChapterLocked ? "font-medium text-primary" : "text-muted-foreground/80"}`}>
              · {chapterProvenanceText}
            </span>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {qualityDebtDetails ? (
            <Button size="sm" variant="ghost" className="h-8 px-2.5 text-xs text-amber-700 hover:text-amber-800" onClick={openQualityNotice}>
              <AlertTriangle className="mr-1 size-3.5" aria-hidden="true" />
              {uiI18n.t("qualityNeedsAttention", { ns: "chapterEditor" })}
            </Button>
          ) : null}
          {effectiveLayout !== "standard" && (workspace?.diagnosticCards.length ?? 0) > 0 ? (
            <Button size="sm" variant="ghost" className="h-8 px-2.5 text-xs" onClick={() => setLayoutMode("standard")}>
              <UiText namespace="chapterEditor" messageKey="issuesToAddressUseTheStandardLayoutToReview" values={{ length: workspace?.diagnosticCards.length }} />
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" className="h-8 gap-1.5 px-2.5 text-xs text-muted-foreground hover:text-foreground" onClick={() => setIsVersionDrawerOpen(true)}>
            <History className="size-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">{uiI18n.t("viewChapterVersions", { ns: "chapterEditor" })}</span>
          </Button>
          <Button
            size="sm"
            variant={isChapterLocked ? "outline" : "ghost"}
            className="h-8 gap-1.5 px-2.5 text-xs text-muted-foreground hover:text-foreground"
            onClick={() => lockMutation.mutate(!isChapterLocked)}
            disabled={isDirty || lockMutation.isPending || saveMutation.isPending}
            title={isDirty ? t("saveBeforeLockChange") : undefined}
          >
            {isChapterLocked ? <LockOpen className="size-3.5" aria-hidden="true" /> : <Lock className="size-3.5" aria-hidden="true" />}
            <span className="hidden sm:inline">
              {lockMutation.isPending ? t("updatingLock") : isChapterLocked ? t("proseUnlock", { ns: "directorNext" }) : t("proseFinalizeAndLock", { ns: "directorNext" })}
            </span>
          </Button>
          {isChapterLocked ? (
            <span className="inline-flex h-8 items-center rounded-md bg-muted/60 px-2.5 text-xs text-muted-foreground">
              {t("locked")}
            </span>
          ) : isDirty || saveMutation.isPending ? (
            <Button
              size="sm"
              className="h-8 px-3 text-xs"
              onClick={() => saveMutation.mutate(contentDraft)}
              disabled={saveMutation.isPending}
              title={uiI18n.t("saveManuscriptCtrlCmdS", { ns: "chapterEditor" })}
              aria-keyshortcuts="Control+S Meta+S"
            >
              {saveMutation.isPending ? uiI18n.t("savingEllipsis", { ns: "chapterEditor" }) : uiI18n.t("saveCtrlCmdS", { ns: "chapterEditor" })}
            </Button>
          ) : (
            <span className="inline-flex h-8 items-center gap-1 px-2 text-xs text-muted-foreground" aria-live="polite">
              <Check className="size-3.5 text-emerald-600" aria-hidden="true" />
              <span>{headerSaveLabel}</span>
            </span>
          )}
        </div>
      </header>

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
          {props.initialImpact ? (
            <div className="shrink-0 px-4 pt-3">
              <div role="status" className="mx-auto flex max-w-[50rem] flex-col gap-1 rounded-lg border-l-2 border-primary/70 bg-primary/5 px-3.5 py-2 text-xs">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="font-medium text-foreground">
                    {props.initialImpact.source === "book_edit" ? t("reviewBookEditImpact") : t("reviewCharacterImpact")}
                  </span>
                  <span className="text-muted-foreground">{t("impactParagraph", { paragraph: props.initialImpact.paragraph })}</span>
                  {props.initialImpact.queueRemaining && props.initialImpact.queueRemaining > 1 ? (
                    <span className="text-muted-foreground">
                      {t("impactQueueRemaining", { count: props.initialImpact.queueRemaining })}
                    </span>
                  ) : null}
                </div>
                {props.initialImpact.reason ? (
                  <p className="line-clamp-2 leading-5 text-muted-foreground">{props.initialImpact.reason}</p>
                ) : null}
              </div>
            </div>
          ) : showRevisionFocusBanner && props.initialRevisionFocus ? (
            <div className="shrink-0 px-4 pt-3">
              <div role="status" className="mx-auto flex max-w-[50rem] items-start justify-between gap-3 rounded-lg border-l-2 border-primary/70 bg-primary/5 px-3.5 py-2.5 text-xs">
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-foreground">{props.initialRevisionFocus.title}</span>
                    {activeRevisionFocusParagraph ? (
                      <span className="text-muted-foreground">
                        {t("impactParagraph", { paragraph: activeRevisionFocusParagraph })}
                      </span>
                    ) : null}
                  </div>
                  {props.initialRevisionFocus.detail ? (
                    <p className="line-clamp-2 leading-5 text-muted-foreground">{props.initialRevisionFocus.detail}</p>
                  ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {props.initialRevisionFocus.instruction.trim() && selection && session.status === "idle" ? (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 border-primary/40 bg-background px-2.5 text-xs text-primary hover:bg-primary/10"
                      disabled={isBusy || isChapterLocked}
                      onClick={() => runRevision("freeform", "selection", {
                        instruction: revisionInstruction.trim() || props.initialRevisionFocus!.instruction.trim(),
                        selectionOverride: selection,
                      })}
                    >
                      {uiI18n.t("batchStageSummary.editorRunQuickRewrite", { ns: "directorNext" })}
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="h-7 w-7 text-muted-foreground"
                    aria-label={uiI18n.t("closeDialog", { ns: "chapterEditor" })}
                    onClick={() => setDismissedRevisionFocusKey(props.initialRevisionFocus!.key)}
                  >
                    <X className="size-3.5" aria-hidden="true" />
                  </Button>
                </div>
              </div>
            </div>
          ) : null}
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
              workspace={workspace}
              workspaceStatus={workspaceStatus}
              selectedDiagnosticCard={assistantDiagnosticCard}
              actionContext={actionContext}
              cursorTargetDescription={cursorTargetLabel}
              selectionTargetDescription={selection ? uiI18n.t("presentation.selectedCharacters",{ns:"chapterEditor",characters:countEditorWords(selection.text)}) : ""}
              selectionPreview={selection?.text}
              selectedIssueTags={selectedIssueTags}
              recordingHumanFeedback={recordFeedbackMutation.isPending}
              humanFeedbackSummary={humanFeedbackQuery.data?.data ?? null}
              removingFeedbackPattern={removeFeedbackMutation.isPending ? (removeFeedbackMutation.variables ?? null) : null}
              saveContrastOnAccept={saveContrastOnAccept}
              onSaveContrastOnAcceptChange={setSaveContrastOnAccept}
              onRemoveFeedbackPair={(aiPattern) => removeFeedbackMutation.mutate(aiPattern)}
              onToggleIssueTag={(tag) => setSelectedIssueTags((prev) => (prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag]))}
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
