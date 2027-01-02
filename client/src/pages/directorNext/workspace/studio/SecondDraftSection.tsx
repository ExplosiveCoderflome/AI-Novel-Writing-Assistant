import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, BookOpenCheck, Check, Loader2, Maximize2, RotateCcw, ShieldCheck, Sparkles, Wand2 } from "lucide-react";
import type {
  SecondDraftIssueSemanticVerificationResult,
  SecondDraftPassType,
  SecondDraftPlan,
  SecondDraftProposalItem,
  SecondDraftProposalStatus,
  SecondDraftUndoReceipt,
  SecondDraftUndoReceiptSummary,
} from "@ai-novel/shared/types/novel";
import {
  applyNovelSecondDraftProposals,
  generateNovelSecondDraftPlan,
  getNovelSecondDraftSession,
  undoNovelSecondDraftReceipt,
  updateNovelSecondDraftSession,
  verifyNovelSecondDraftIssue,
} from "@/api/novel";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { localizeMessage, presentErrorMessage, useTranslation } from "@/i18n";
import { useLLMStore } from "@/store/llmStore";
import type { DirectorEditorRevisionFocus, DirectorEditorRevisionQueueItem } from "../editing/DirectorChapterEditor";
import type { WorkspaceChapter } from "../model";
import { SafeChapterRewriteBox } from "./SafeChapterRewriteBox";
import { IssueSemanticVerificationCard } from "./IssueSemanticVerificationCard";
import { StudioEmptyState } from "./StudioEmptyState";
import { StudioFeatureIntro } from "./StudioFeatureIntro";

interface SecondDraftSectionProps {
  novelId: string;
  chapters: readonly WorkspaceChapter[];
  maxReadableChapterOrder: number;
  preview?: boolean;
  onApplied?: () => Promise<void> | void;
  onJumpToReader?: (range: { fromChapterOrder: number; toChapterOrder: number }) => void;
  onInspectChapterInProse?: (
    chapterId: string,
    tab: "reader" | "second_draft",
    quote?: string,
    occurrenceIndex?: number,
  ) => void;
  onOpenChapterDeepEdit?: (
    chapterId: string,
    revisionFocus?: DirectorEditorRevisionFocus | null,
    queue?: DirectorEditorRevisionQueueItem[],
    queueIndex?: number,
  ) => void;
  onHandoffToBookEdit?: (prompt: string) => void;
  onOpenProductionFlow?: () => void;
  onOpenPreferences?: () => void;
}

const CORE_PASSES: SecondDraftPassType[] = ["continuity", "structure", "language"];

function formatAppliedAt(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
}

function toUndoReceiptSummary(receipt: SecondDraftUndoReceipt): SecondDraftUndoReceiptSummary {
  const affectedChapterOrders = Array.from(new Set(receipt.entries.map((entry) => entry.chapterOrder)))
    .sort((left, right) => left - right);
  return {
    receiptId: receipt.receiptId,
    novelId: receipt.novelId,
    snapshotId: receipt.snapshotId,
    appliedAt: receipt.appliedAt,
    createdAt: receipt.appliedAt,
    chapterCount: affectedChapterOrders.length,
    affectedChapterOrders,
    entries: receipt.entries.map((entry) => ({
      proposalId: entry.proposalId,
      chapterId: entry.chapterId,
      chapterOrder: entry.chapterOrder,
      beforeContentHash: entry.beforeContentHash,
      afterContentHash: entry.afterContentHash,
    })),
  };
}

export function SecondDraftSection({
  novelId,
  chapters,
  maxReadableChapterOrder,
  preview = false,
  onApplied,
  onJumpToReader,
  onInspectChapterInProse,
  onOpenChapterDeepEdit,
  onHandoffToBookEdit,
  onOpenProductionFlow,
  onOpenPreferences,
}: SecondDraftSectionProps) {
  const { t } = useTranslation("directorNext");
  const queryClient = useQueryClient();
  const llm = useLLMStore();
  const [selectedPasses, setSelectedPasses] = useState<SecondDraftPassType[]>(CORE_PASSES);
  const [fromOrder, setFromOrder] = useState(1);
  const [toOrder, setToOrder] = useState(() => Math.max(1, Math.min(maxReadableChapterOrder || 1, 20)));
  const [plan, setPlan] = useState<SecondDraftPlan | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sessionUpdatedAt, setSessionUpdatedAt] = useState<string | null>(null);
  const [excludedIds, setExcludedIds] = useState<Set<string>>(() => new Set());
  const [proposalStatuses, setProposalStatuses] = useState<Record<string, SecondDraftProposalStatus>>({});
  const [nextPassHint, setNextPassHint] = useState<SecondDraftPassType[] | null>(null);
  const [undoReceipts, setUndoReceipts] = useState<SecondDraftUndoReceiptSummary[]>([]);
  const [batchCompleted, setBatchCompleted] = useState(false);
  const [activeUndoReceiptId, setActiveUndoReceiptId] = useState<string | null>(null);
  const [sessionHydrated, setSessionHydrated] = useState(false);
  const [revisionMode, setRevisionMode] = useState<"proposals" | "whole_chapter">("proposals");
  const [verifyingProposalId, setVerifyingProposalId] = useState<string | null>(null);
  const [verificationsByProposalId, setVerificationsByProposalId] = useState<
    Record<
      string,
      {
        result: SecondDraftIssueSemanticVerificationResult;
        chapterId: string;
        chapterUpdatedAt: string | null;
        sessionUpdatedAt: string | null;
      }
    >
  >({});
  const persistEpochRef = useRef(0);
  const persistSeqRef = useRef(0);
  const persistChainRef = useRef(Promise.resolve());
  const persistFailedRef = useRef(false);
  const excludedIdsRef = useRef(excludedIds);
  const proposalStatusesRef = useRef(proposalStatuses);
  const sessionMetaRef = useRef<{ sessionId: string | null; planId: string | null; updatedAt: string | null }>({
    sessionId: null,
    planId: null,
    updatedAt: null,
  });
  const syncSessionMeta = (next: {
    sessionId: string | null;
    planId: string | null;
    updatedAt: string | null;
  }) => {
    sessionMetaRef.current = next;
    setSessionId(next.sessionId);
    setSessionUpdatedAt(next.updatedAt);
  };
  excludedIdsRef.current = excludedIds;
  proposalStatusesRef.current = proposalStatuses;

  const passLabel = (pass: SecondDraftPassType) => {
    switch (pass) {
      case "continuity":
        return t("readerStudio.secondDraft.passContinuity");
      case "structure":
        return t("readerStudio.secondDraft.passStructure");
      case "character":
        return t("readerStudio.secondDraft.passCharacter");
      case "final_reading":
        return t("readerStudio.secondDraft.passFinalReading");
      case "language":
      default:
        return t("readerStudio.secondDraft.passLanguage");
    }
  };

  const statusLabel = (status: SecondDraftProposalStatus | undefined) => {
    if (status === "accepted") return t("readerStudio.secondDraft.statusAccepted");
    if (status === "handed_off") return t("readerStudio.secondDraft.statusHandedOff");
    if (status === "modified_unverified") return t("readerStudio.secondDraft.statusModifiedUnverified");
    if (status === "confirmed_keep") return t("readerStudio.secondDraft.statusConfirmedKeep");
    if (status === "skipped") return t("readerStudio.secondDraft.statusSkipped");
    return t("readerStudio.secondDraft.statusPending");
  };

  const canAutoApplyProposal = (proposal: SecondDraftProposalItem) =>
    Boolean(proposal.targetQuote.trim() && proposal.replacementText.trim());

  const sessionQuery = useQuery({
    queryKey: ["novel-v1-second-draft-session", novelId],
    queryFn: async () => {
      const response = await getNovelSecondDraftSession(novelId);
      if (!response.success || !response.data) {
        throw new Error(response.error || t("readerStudio.secondDraft.runError"));
      }
      return response.data;
    },
    enabled: Boolean(novelId) && !preview,
  });

  useEffect(() => {
    if (!sessionQuery.data) return;
    const { pendingSession, undoableReceipts } = sessionQuery.data;
    if (!sessionHydrated) {
      setUndoReceipts(undoableReceipts);
      if (undoableReceipts[0]) {
        setActiveUndoReceiptId(undoableReceipts[0].receiptId);
      }
      if (pendingSession) {
        setPlan(pendingSession.plan);
        syncSessionMeta({
          sessionId: pendingSession.sessionId,
          planId: pendingSession.plan.planId,
          updatedAt: pendingSession.updatedAt,
        });
        setExcludedIds(new Set(pendingSession.excludedProposalIds));
        setProposalStatuses(pendingSession.proposalStatuses);
        setSelectedPasses(pendingSession.selectedPasses.length ? pendingSession.selectedPasses : CORE_PASSES);
        if (typeof pendingSession.fromChapterOrder === "number") {
          setFromOrder(pendingSession.fromChapterOrder);
        }
        if (typeof pendingSession.toChapterOrder === "number") {
          setToOrder(pendingSession.toChapterOrder);
        }
        setNextPassHint(pendingSession.nextPassHint);
        setBatchCompleted(false);
        if (pendingSession.plan.proposals.some((item) => (pendingSession.proposalStatuses[item.proposalId] ?? item.status) === "pending")) {
          toast.info(t("readerStudio.secondDraft.restoredSessionHint", {
            count: pendingSession.plan.proposals.filter((item) => (pendingSession.proposalStatuses[item.proposalId] ?? item.status) === "pending").length,
          }));
        }
      }
      setSessionHydrated(true);
      return;
    }
    // A scene or independent rewrite has an undo receipt even when no scan plan is open.
    setUndoReceipts(undoableReceipts);
    // Reflect external session updates (e.g. reader issue enqueued or deep-edit saved) when no local save failed.
    if (!persistFailedRef.current && pendingSession && pendingSession.updatedAt !== sessionMetaRef.current.updatedAt) {
      setPlan(pendingSession.plan);
      syncSessionMeta({
        sessionId: pendingSession.sessionId,
        planId: pendingSession.plan.planId,
        updatedAt: pendingSession.updatedAt,
      });
      setExcludedIds(new Set(pendingSession.excludedProposalIds));
      setProposalStatuses(pendingSession.proposalStatuses);
    }
  }, [sessionQuery.data, sessionHydrated, t]);

  const updateProposalStatus = async (proposalId: string, nextStatus: SecondDraftProposalStatus) => {
    if (preview || !plan) return;
    const prevStatuses = proposalStatusesRef.current;
    const nextStatuses = { ...prevStatuses, [proposalId]: nextStatus };
    setProposalStatuses(nextStatuses);
    proposalStatusesRef.current = nextStatuses;
    const rollbackOptimisticStatus = () => {
      setProposalStatuses(prevStatuses);
      proposalStatusesRef.current = prevStatuses;
    };
    try {
      const meta = sessionMetaRef.current;
      const updated = await updateNovelSecondDraftSession(novelId, {
        proposalStatuses: { [proposalId]: nextStatus },
        ...(meta.sessionId ? { expectedSessionId: meta.sessionId } : {}),
        expectedPlanId: plan.planId,
        ...(meta.updatedAt ? { expectedUpdatedAt: meta.updatedAt } : {}),
      });
      if (updated.success && updated.data) {
        syncSessionMeta({
          sessionId: updated.data.sessionId,
          planId: updated.data.plan.planId,
          updatedAt: updated.data.updatedAt,
        });
        setProposalStatuses(updated.data.proposalStatuses);
        await queryClient.invalidateQueries({ queryKey: ["novel-v1-second-draft-session", novelId] });
        if (nextStatus === "pending") {
          toast.success(t("readerStudio.handoff.markedNeedsRevisionToast"));
        }
        return;
      }
      rollbackOptimisticStatus();
      toast.error(updated.error || t("readerStudio.handoff.statusUpdateFailedToast"));
      await refreshSessionState();
    } catch (error) {
      rollbackOptimisticStatus();
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("readerStudio.handoff.statusUpdateFailedToast"));
      await refreshSessionState();
    }
  };

  const handleVerifyIssue = async (proposalId: string) => {
    if (preview || verifyingProposalId) return;
    setVerifyingProposalId(proposalId);
    try {
      const response = await verifyNovelSecondDraftIssue(novelId, proposalId, {
        provider: llm.provider,
        model: llm.model,
      });
      if (!response.success || !response.data) {
        toast.error(response.error || t("readerStudio.handoff.verifyIssueFailedToast"));
        return;
      }
      const verified = response.data;
      const chapterUpdatedAt = chapters.find((ch) => ch.id === verified.chapterId)?.updatedAt ?? null;
      setVerificationsByProposalId((prev) => ({
        ...prev,
        [proposalId]: {
          result: verified,
          chapterId: verified.chapterId,
          chapterUpdatedAt,
          sessionUpdatedAt: sessionMetaRef.current.updatedAt,
        },
      }));
    } catch (error) {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("readerStudio.handoff.verifyIssueFailedToast"));
    } finally {
      setVerifyingProposalId(null);
    }
  };

  // Invalidate cached semantic verification cards whenever the plan, chapter prose, or
  // modified_unverified session state advances past the verified version.
  useEffect(() => {
    setVerificationsByProposalId((prev) => {
      const keys = Object.keys(prev);
      if (keys.length === 0) return prev;
      const activeIds = new Set(plan?.proposals.map((item) => item.proposalId) ?? []);
      const chapterUpdatedAtById = new Map(chapters.map((ch) => [ch.id, ch.updatedAt ?? null]));
      let changed = false;
      const next: typeof prev = {};
      for (const id of keys) {
        const entry = prev[id];
        const stillInPlan = activeIds.has(id);
        const currentChapterUpdatedAt = chapterUpdatedAtById.get(entry.chapterId) ?? null;
        const chapterChanged = Boolean(
          entry.chapterUpdatedAt && currentChapterUpdatedAt && entry.chapterUpdatedAt !== currentChapterUpdatedAt,
        );
        const sessionAdvancedWhileUnverified = Boolean(
          sessionUpdatedAt
          && entry.sessionUpdatedAt
          && sessionUpdatedAt !== entry.sessionUpdatedAt
          && proposalStatuses[id] === "modified_unverified",
        );
        if (!stillInPlan || chapterChanged || sessionAdvancedWhileUnverified) {
          changed = true;
          continue;
        }
        next[id] = entry;
      }
      return changed ? next : prev;
    });
  }, [chapters, plan, proposalStatuses, sessionUpdatedAt]);

  const buildDeepEditFocus = (prop: SecondDraftProposalItem): DirectorEditorRevisionFocus => ({
    key: `second-draft:${prop.proposalId}:${Date.now()}`,
    proposalId: prop.proposalId,
    source: prop.source ?? "second_draft_scan",
    title: `${t("readerStudio.inspector.tabSecondDraft")} · ${passLabel(prop.pass)}`,
    detail: prop.reason,
    instruction: prop.replacementText
      ? t("readerStudio.handoff.proposalInstructionWithSuggestion", {
          reason: prop.reason,
          replacement: prop.replacementText,
        })
      : prop.reason,
    quote: prop.targetQuote || null,
    readerFeedback: prop.handoff?.readerFeedback ?? null,
    keepFacts: prop.handoff?.keepFacts,
    affectedChapterOrders: prop.handoff?.affectedChapterOrders,
  });

  const openProposalInDeepEdit = (prop: SecondDraftProposalItem) => {
    if (!onOpenChapterDeepEdit || !plan) return;
    const queueCandidates = plan.proposals.filter((item) => {
      const st = proposalStatuses[item.proposalId] ?? item.status;
      return item.proposalId === prop.proposalId || st === "pending" || st === "handed_off" || st === "modified_unverified";
    });
    const queue: DirectorEditorRevisionQueueItem[] = queueCandidates.map((item) => ({
      chapterId: item.chapterId,
      chapterOrder: item.chapterOrder,
      chapterTitle: item.chapterTitle,
      focus: buildDeepEditFocus(item),
    }));
    const idx = Math.max(0, queueCandidates.findIndex((item) => item.proposalId === prop.proposalId));
    const currentStatus = proposalStatuses[prop.proposalId] ?? prop.status;
    if (currentStatus === "pending") {
      void updateProposalStatus(prop.proposalId, "handed_off");
    }
    onOpenChapterDeepEdit(prop.chapterId, queue[idx]?.focus ?? buildDeepEditFocus(prop), queue, idx);
  };

  const handoffProposalToBookEdit = (prop: SecondDraftProposalItem) => {
    if (!onHandoffToBookEdit) return;
    const rangeOrders = Array.from(
      new Set([
        prop.chapterOrder,
        ...prop.dependsOnChapterOrders,
        ...(prop.handoff?.affectedChapterOrders ?? []),
      ]),
    ).sort((a, b) => a - b);
    const briefLines = [
      t("readerStudio.handoff.bookEditBriefIntro", {
        chapters: rangeOrders.join(t("readerStudio.handoff.chapterListSeparator")),
        order: prop.chapterOrder,
        title: prop.chapterTitle,
      }),
      t("readerStudio.handoff.bookEditBriefReason", { reason: prop.reason }),
      prop.handoff?.readerFeedback
        ? t("readerStudio.handoff.bookEditBriefReaderFeedback", { feedback: prop.handoff.readerFeedback })
        : "",
      prop.targetQuote
        ? t("readerStudio.handoff.bookEditBriefQuote", { quote: prop.targetQuote })
        : "",
      prop.impactWarning
        ? t("readerStudio.handoff.bookEditBriefImpact", { impact: prop.impactWarning })
        : "",
      t("readerStudio.handoff.bookEditBriefClosing"),
    ].filter(Boolean);
    const currentStatus = proposalStatuses[prop.proposalId] ?? prop.status;
    if (currentStatus === "pending") {
      void updateProposalStatus(prop.proposalId, "handed_off");
    }
    onHandoffToBookEdit(briefLines.join("\n"));
  };

  const persistExclusions = (
    nextExcluded: Set<string>,
    rollback: {
      excludedIds: Set<string>;
      proposalStatuses: Record<string, SecondDraftProposalStatus>;
    },
  ) => {
    if (preview || !plan) return persistChainRef.current;
    const epoch = persistEpochRef.current;
    const seq = persistSeqRef.current;
    const planId = plan.planId;
    const run = async () => {
      if (epoch !== persistEpochRef.current) return;
      try {
        const meta = sessionMetaRef.current;
        const updated = await updateNovelSecondDraftSession(novelId, {
          excludedProposalIds: Array.from(nextExcluded),
          ...(meta.sessionId ? { expectedSessionId: meta.sessionId } : {}),
          expectedPlanId: planId,
          ...(meta.updatedAt ? { expectedUpdatedAt: meta.updatedAt } : {}),
        });
        if (epoch !== persistEpochRef.current) return;
        if (!updated.success || !updated.data) {
          throw new Error(updated.error || t("readerStudio.secondDraft.runError"));
        }
        // Always advance the persisted session version token within the active epoch so
        // subsequent queued saves never reuse a stale `expectedUpdatedAt` from before this save.
        if (sessionMetaRef.current.planId === null || sessionMetaRef.current.planId === updated.data.plan.planId) {
          syncSessionMeta({
            sessionId: updated.data.sessionId,
            planId: updated.data.plan.planId,
            updatedAt: updated.data.updatedAt,
          });
        }
        // Only the latest queued operation in the active epoch updates failure/UI state.
        if (seq !== persistSeqRef.current) return;
        persistFailedRef.current = false;
        setExcludedIds(new Set(updated.data.excludedProposalIds));
        setProposalStatuses(updated.data.proposalStatuses);
        await queryClient.invalidateQueries({ queryKey: ["novel-v1-second-draft-session", novelId] });
      } catch (error) {
        if (epoch !== persistEpochRef.current) return;
        if (seq === persistSeqRef.current) {
          persistFailedRef.current = true;
        }
        const status = typeof error === "object" && error !== null
          ? ((error as { status?: unknown; response?: { status?: unknown } }).status
            ?? (error as { response?: { status?: unknown } }).response?.status)
          : undefined;
        const isConflict = status === 409;
        if (seq === persistSeqRef.current && !isConflict) {
          setExcludedIds(new Set(rollback.excludedIds));
          setProposalStatuses(rollback.proposalStatuses);
        }
        throw error;
      }
    };
    const nextPromise = persistChainRef.current.then(run, run);
    persistChainRef.current = nextPromise;
    return nextPromise;
  };

  const togglePass = (pass: SecondDraftPassType) => {
    setSelectedPasses((prev) => (
      prev.includes(pass)
        ? (prev.length > 1 ? prev.filter((item) => item !== pass) : prev)
        : [...prev, pass]
    ));
  };

  const toggleProposal = (proposalId: string) => {
    const excluding = !excludedIds.has(proposalId);
    const next = new Set(excludedIds);
    if (excluding) next.add(proposalId);
    else next.delete(proposalId);
    const rollback = {
      excludedIds: new Set(excludedIds),
      proposalStatuses: { ...proposalStatuses },
    };
    persistSeqRef.current += 1;
    setExcludedIds(next);
    setProposalStatuses((statuses) => ({
      ...statuses,
      [proposalId]: excluding ? "skipped" : "pending",
    }));
    void persistExclusions(next, rollback).catch((error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("readerStudio.secondDraft.runError"));
    });
  };

  const refreshSessionState = async () => {
    const response = await getNovelSecondDraftSession(novelId);
    if (response.success && response.data) {
      persistEpochRef.current += 1;
      persistSeqRef.current += 1;
      persistChainRef.current = Promise.resolve();
      persistFailedRef.current = false;
      setUndoReceipts(response.data.undoableReceipts);
      if (response.data.pendingSession) {
        setPlan(response.data.pendingSession.plan);
        syncSessionMeta({
          sessionId: response.data.pendingSession.sessionId,
          planId: response.data.pendingSession.plan.planId,
          updatedAt: response.data.pendingSession.updatedAt,
        });
        setExcludedIds(new Set(response.data.pendingSession.excludedProposalIds));
        setProposalStatuses(response.data.pendingSession.proposalStatuses);
        setNextPassHint(response.data.pendingSession.nextPassHint);
        setSelectedPasses(
          response.data.pendingSession.selectedPasses.length
            ? response.data.pendingSession.selectedPasses
            : CORE_PASSES,
        );
        setBatchCompleted(false);
      } else {
        setPlan(null);
        syncSessionMeta({ sessionId: null, planId: null, updatedAt: null });
        setExcludedIds(new Set());
        setProposalStatuses({});
        setNextPassHint(null);
        setBatchCompleted(true);
      }
      if (response.data.undoableReceipts[0]) {
        setActiveUndoReceiptId(response.data.undoableReceipts[0].receiptId);
      } else {
        setActiveUndoReceiptId(null);
      }
    }
    await queryClient.invalidateQueries({ queryKey: ["novel-v1-second-draft-session", novelId] });
  };

  const planMutation = useMutation({
    mutationFn: async (passesOverride?: SecondDraftPassType[]) => {
      const safeFrom = Math.max(1, Math.min(fromOrder, maxReadableChapterOrder));
      const safeTo = Math.max(safeFrom, Math.min(toOrder, maxReadableChapterOrder));
      const passes = passesOverride?.length ? passesOverride : selectedPasses;
      const response = await generateNovelSecondDraftPlan(novelId, {
        fromChapterOrder: safeFrom,
        toChapterOrder: safeTo,
        passes,
        provider: llm.provider,
        model: llm.model,
      });
      if (!response.success || !response.data) {
        throw new Error(response.error || t("readerStudio.secondDraft.runError"));
      }
      return { plan: response.data, passes };
    },
    onSuccess: async ({ plan: data, passes }) => {
      persistEpochRef.current += 1;
      persistSeqRef.current += 1;
      persistChainRef.current = Promise.resolve();
      persistFailedRef.current = false;
      setPlan(data);
      setExcludedIds(new Set());
      setProposalStatuses(Object.fromEntries(data.proposals.map((item) => [item.proposalId, "pending" as const])));
      setSelectedPasses(passes);
      setNextPassHint(null);
      setBatchCompleted(false);
      await refreshSessionState();
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("readerStudio.secondDraft.runError"));
    },
  });

  const applyMutation = useMutation({
    mutationFn: async () => {
      if (!plan) throw new Error(t("readerStudio.secondDraft.runError"));
      try {
        await persistChainRef.current;
      } catch (persistError) {
        throw persistError instanceof Error
          ? persistError
          : new Error(t("readerStudio.secondDraft.runError"));
      }
      if (persistFailedRef.current) {
        throw new Error(t("readerStudio.secondDraft.runError"));
      }
      const currentExcluded = excludedIdsRef.current;
      const currentStatuses = proposalStatusesRef.current;
      const selectedProposals = plan.proposals.filter((proposal) => {
        const status = currentStatuses[proposal.proposalId] ?? proposal.status;
        return canAutoApplyProposal(proposal) && status === "pending" && !currentExcluded.has(proposal.proposalId);
      });
      if (selectedProposals.length === 0) {
        throw new Error(t("readerStudio.secondDraft.runError"));
      }
      const meta = sessionMetaRef.current;
      const response = await applyNovelSecondDraftProposals(novelId, {
        proposals: selectedProposals,
        excludeProposalIds: Array.from(currentExcluded),
        ...(meta.sessionId ? { expectedSessionId: meta.sessionId } : {}),
        expectedPlanId: plan.planId,
        ...(meta.updatedAt ? { expectedUpdatedAt: meta.updatedAt } : {}),
      });
      if (!response.success || !response.data) {
        throw new Error(response.error || t("readerStudio.secondDraft.runError"));
      }
      return response.data;
    },
    onSuccess: async (data) => {
      if (data.undoReceipt) {
        setUndoReceipts((prev) => [toUndoReceiptSummary(data.undoReceipt!), ...prev.filter((item) => item.receiptId !== data.undoReceipt!.receiptId)]);
        setActiveUndoReceiptId(data.undoReceipt.receiptId);
      }
      if (data.appliedIds.length > 0) {
        const appliedChapterIds = new Set(
          (plan?.proposals ?? [])
            .filter((item) => data.appliedIds.includes(item.proposalId))
            .map((item) => item.chapterId),
        );
        if (appliedChapterIds.size > 0) {
          setVerificationsByProposalId((prev) => {
            const next: typeof prev = {};
            let changed = false;
            for (const [id, entry] of Object.entries(prev)) {
              if (appliedChapterIds.has(entry.chapterId)) {
                changed = true;
                continue;
              }
              next[id] = entry;
            }
            return changed ? next : prev;
          });
        }
        toast.success(t("readerStudio.secondDraft.applySuccess", { applied: data.appliedIds.length }));
      } else {
        const firstFailed = data.failedItems[0];
        const firstReason = firstFailed ? localizeMessage(firstFailed.uiMessage, firstFailed.reason) : "";
        toast.error(t("readerStudio.secondDraft.applyNoneApplied", {
          skipped: data.skippedIds.length,
          failed: data.failedItems.length,
          reason: firstReason,
        }));
      }
      if (data.appliedIds.length > 0 && (data.skippedIds.length > 0 || data.failedItems.length > 0)) {
        toast.info(t("readerStudio.secondDraft.applySkippedAndFailed", {
          skipped: data.skippedIds.length,
          failed: data.failedItems.length,
        }));
      }
      if (data.warnings?.length) {
        for (const warning of data.warnings) {
          toast.info(localizeMessage(warning.uiMessage, warning.message));
        }
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["directorBookWorkspace", novelId] }),
        queryClient.invalidateQueries({ queryKey: ["director-book-history", novelId] }),
        queryClient.invalidateQueries({ queryKey: ["director-workspace-chapter-prose", novelId] }),
      ]);
      await refreshSessionState();
      await onApplied?.();
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("readerStudio.secondDraft.runError"));
    },
  });

  const undoMutation = useMutation({
    mutationFn: async (input: { receipt: SecondDraftUndoReceiptSummary; proposalId?: string }) => {
      const response = await undoNovelSecondDraftReceipt(novelId, {
        receipt: input.receipt,
        proposalId: input.proposalId,
      });
      if (!response.success || !response.data) {
        throw new Error(response.error || t("readerStudio.secondDraft.runError"));
      }
      return { data: response.data, receiptId: input.receipt.receiptId };
    },
    onSuccess: async ({ data, receiptId }) => {
      if (data.restoredProposalIds.length > 0) {
        const restoredChapterIds = new Set(
          (plan?.proposals ?? [])
            .filter((item) => data.restoredProposalIds.includes(item.proposalId))
            .map((item) => item.chapterId),
        );
        if (restoredChapterIds.size > 0) {
          setVerificationsByProposalId((prev) => {
            const next: typeof prev = {};
            let changed = false;
            for (const [id, entry] of Object.entries(prev)) {
              if (restoredChapterIds.has(entry.chapterId)) {
                changed = true;
                continue;
              }
              next[id] = entry;
            }
            return changed ? next : prev;
          });
        }
        toast.success(t("readerStudio.secondDraft.undoSuccess", { count: data.restoredProposalIds.length }));
      }
      if (data.blockedItems.length > 0) {
        const firstBlocked = data.blockedItems[0];
        toast.error(t("readerStudio.secondDraft.undoBlocked", {
          count: data.blockedItems.length,
          reason: firstBlocked ? localizeMessage(firstBlocked.uiMessage, firstBlocked.reason) : "",
        }));
      }
      setUndoReceipts((prev) => prev
        .map((receipt) => {
          if (receipt.receiptId !== receiptId) return receipt;
          const remaining = receipt.entries.filter((entry) => !data.restoredProposalIds.includes(entry.proposalId));
          return remaining.length > 0 ? { ...receipt, entries: remaining } : null;
        })
        .filter((receipt): receipt is SecondDraftUndoReceiptSummary => Boolean(receipt)));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["directorBookWorkspace", novelId] }),
        queryClient.invalidateQueries({ queryKey: ["director-book-history", novelId] }),
        queryClient.invalidateQueries({ queryKey: ["director-workspace-chapter-prose", novelId] }),
      ]);
      await refreshSessionState();
      await onApplied?.();
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("readerStudio.secondDraft.runError"));
    },
  });

  if (maxReadableChapterOrder < 1) {
    return (
      <StudioEmptyState
        icon={Wand2}
        title={t("readerStudio.emptyState.secondDraftTitle")}
        description={t("readerStudio.emptyState.secondDraftDescription")}
        preview={preview}
        onOpenProductionFlow={onOpenProductionFlow}
        onOpenPreferences={onOpenPreferences}
      />
    );
  }

  const selectedCount = plan
    ? plan.proposals.filter((p) => {
      const status = proposalStatuses[p.proposalId] ?? p.status;
      return canAutoApplyProposal(p) && status === "pending" && !excludedIds.has(p.proposalId);
    }).length
    : 0;
  const activeUndoReceipt = undoReceipts.find((receipt) => receipt.receiptId === activeUndoReceiptId) ?? undoReceipts[0] ?? null;

  return (
    <div className="space-y-5">
      {/* Mode switcher separates Line-by-Line Revision from Safe Whole-Chapter Rewrite */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label={t("readerStudio.tabs.secondDraft")}
          className="inline-flex rounded-lg bg-muted/45 p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={revisionMode === "proposals"}
            onClick={() => setRevisionMode("proposals")}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
              revisionMode === "proposals"
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {t("readerStudio.studioModes.secondDraftItems")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={revisionMode === "whole_chapter"}
            onClick={() => setRevisionMode("whole_chapter")}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
              revisionMode === "whole_chapter"
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {t("readerStudio.studioModes.secondDraftWholeChapter")}
          </button>
        </div>
      </div>

      <div hidden={revisionMode !== "proposals"} className={`space-y-5 ${revisionMode === "proposals" ? "" : "hidden"}`}>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/60 bg-background px-3.5 py-2.5">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-xs font-medium text-muted-foreground">{t("readerStudio.secondDraft.passesLabel")}</span>
            {CORE_PASSES.map((pass) => {
              const active = selectedPasses.includes(pass);
              return (
                <button
                  key={pass}
                  type="button"
                  disabled={preview || planMutation.isPending}
                  onClick={() => togglePass(pass)}
                  className={`h-7 rounded-md px-2.5 text-xs font-medium transition-colors ${
                    active
                      ? "bg-primary/10 text-primary"
                      : "bg-muted/40 text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                  }`}
                >
                  {passLabel(pass)}
                </button>
              );
            })}
          </div>

          <div className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
            <label className="inline-flex items-center gap-1.5">
              <span>{t("readerStudio.reader.fromChapter")}</span>
              <input
                type="number"
                min={1}
                max={maxReadableChapterOrder}
                value={fromOrder}
                disabled={preview || planMutation.isPending}
                onChange={(e) => setFromOrder(Math.max(1, Number(e.target.value) || 1))}
                className="h-8 w-16 rounded-md border border-input bg-background px-2 text-xs text-foreground tabular-nums"
              />
            </label>
            <span aria-hidden="true">—</span>
            <label className="inline-flex items-center gap-1.5">
              <span>{t("readerStudio.reader.toChapter")}</span>
              <input
                type="number"
                min={1}
                max={maxReadableChapterOrder}
                value={toOrder}
                disabled={preview || planMutation.isPending}
                onChange={(e) => setToOrder(Math.max(1, Number(e.target.value) || 1))}
                className="h-8 w-16 rounded-md border border-input bg-background px-2 text-xs text-foreground tabular-nums"
              />
            </label>
          </div>
        </div>

        <Button
          type="button"
          size="sm"
          className="h-8 gap-1.5 px-3 text-xs"
          disabled={preview || planMutation.isPending}
          onClick={() => planMutation.mutate(undefined)}
        >
          {planMutation.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Wand2 className="size-3.5" />}
          <span>{planMutation.isPending ? t("readerStudio.secondDraft.generating") : t("readerStudio.secondDraft.generateAction")}</span>
        </Button>
      </div>

      {nextPassHint && nextPassHint.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-primary/5 px-4 py-3 text-xs text-foreground">
          <span>
            {t("readerStudio.secondDraft.nextPassHint", {
              passes: nextPassHint.map((pass) => passLabel(pass)).join(t("readerStudio.punctuation.comma")),
            })}
          </span>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              className="h-8 gap-1.5 text-xs"
              disabled={preview || planMutation.isPending}
              onClick={() => planMutation.mutate(nextPassHint)}
            >
              <Wand2 className="size-3.5" />
              <span>{t("readerStudio.secondDraft.nextPassAction")}</span>
            </Button>
            {onJumpToReader ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 gap-1.5 text-xs"
                onClick={() => onJumpToReader({
                  fromChapterOrder: fromOrder,
                  toChapterOrder: toOrder,
                })}
              >
                <BookOpenCheck className="size-3.5" />
                <span>{t("readerStudio.secondDraft.jumpToReaderAction")}</span>
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      {undoReceipts.length > 0 ? (
        <div className="space-y-3 rounded-lg bg-emerald-50/70 px-4 py-3 text-xs text-emerald-950 dark:bg-emerald-950/30 dark:text-emerald-100">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>{t("readerStudio.secondDraft.undoableReceiptsHeading", { count: undoReceipts.length })}</span>
            {activeUndoReceipt ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 gap-1.5 text-xs"
                disabled={undoMutation.isPending}
                onClick={() => undoMutation.mutate({ receipt: activeUndoReceipt })}
              >
                <RotateCcw className="size-3.5" />
                <span>{undoMutation.isPending ? t("readerStudio.secondDraft.undoing") : t("readerStudio.secondDraft.undoBatch")}</span>
              </Button>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            {undoReceipts.map((receipt) => {
              const active = receipt.receiptId === activeUndoReceipt?.receiptId;
              return (
                <button
                  key={receipt.receiptId}
                  type="button"
                  onClick={() => setActiveUndoReceiptId(receipt.receiptId)}
                  className={`rounded-md px-2.5 py-1.5 transition-colors ${
                    active ? "bg-background text-foreground" : "bg-background/50 text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {t("readerStudio.secondDraft.undoableReceiptItem", {
                    appliedAt: formatAppliedAt(receipt.appliedAt),
                    count: receipt.entries.length,
                  })}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {!plan ? (
        <div className="space-y-3">
          {batchCompleted && undoReceipts.length > 0 ? (
            <p className="text-xs leading-6 text-muted-foreground">
              {t("readerStudio.secondDraft.batchCompletedHint")}
            </p>
          ) : null}
          <StudioFeatureIntro
            icon={Wand2}
            title={t("readerStudio.featureIntro.secondDraft.title")}
            summary={t("readerStudio.featureIntro.secondDraft.summary")}
            running={planMutation.isPending}
            runningHint={t("readerStudio.featureIntro.secondDraft.runningHint", {
              from: fromOrder,
              to: Math.max(fromOrder, toOrder),
            })}
            sections={{
              purposeTitle: t("readerStudio.featureIntro.purposeHeading"),
              purposeItems: [
                t("readerStudio.featureIntro.secondDraft.purpose1"),
                t("readerStudio.featureIntro.secondDraft.purpose2"),
                t("readerStudio.featureIntro.secondDraft.purpose3"),
              ],
              benefitsTitle: t("readerStudio.featureIntro.benefitsHeading"),
              benefitsItems: [
                t("readerStudio.featureIntro.secondDraft.benefit1"),
                t("readerStudio.featureIntro.secondDraft.benefit2"),
                t("readerStudio.featureIntro.secondDraft.benefit3"),
              ],
              workflowTitle: t("readerStudio.featureIntro.workflowHeading"),
              workflowSteps: [
                t("readerStudio.featureIntro.secondDraft.step1"),
                t("readerStudio.featureIntro.secondDraft.step2"),
                t("readerStudio.featureIntro.secondDraft.step3"),
              ],
            }}
            footnote={t("readerStudio.featureIntro.secondDraft.footnote")}
          />
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 pb-3">
            <div className="space-y-0.5">
              <p className="text-sm font-medium text-foreground">{localizeMessage(plan.summaryUiMessage, plan.summary)}</p>
              <p className="text-xs text-muted-foreground">
                {t("readerStudio.secondDraft.selectedCount", { selected: selectedCount, total: plan.proposals.length })}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {onJumpToReader ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-9 gap-1.5"
                  onClick={() => onJumpToReader({
                    fromChapterOrder: fromOrder,
                    toChapterOrder: toOrder,
                  })}
                >
                  <BookOpenCheck className="size-4" />
                  <span>{t("readerStudio.secondDraft.jumpToReaderAction")}</span>
                </Button>
              ) : null}
              <Button
                type="button"
                size="sm"
                className="h-9 gap-1.5"
                disabled={preview || selectedCount === 0 || applyMutation.isPending}
                onClick={() => applyMutation.mutate()}
              >
                {applyMutation.isPending ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
                <span>
                  {applyMutation.isPending
                    ? t("readerStudio.secondDraft.applying")
                    : t("readerStudio.secondDraft.applySelected", { count: selectedCount })}
                </span>
              </Button>
            </div>
          </div>

          <div className="divide-y divide-border/60">
            {plan.proposals.map((prop) => {
              const status = proposalStatuses[prop.proposalId] ?? prop.status;
              const autoApplicable = canAutoApplyProposal(prop);
              const canToggle = autoApplicable && (status === "pending" || status === "skipped");
              const checked = autoApplicable && status === "pending" && !excludedIds.has(prop.proposalId);
              const undoEntry = activeUndoReceipt?.entries.find((e) => e.proposalId === prop.proposalId);
              return (
                <div key={prop.proposalId} className="space-y-2.5 py-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="flex cursor-pointer flex-wrap items-center gap-2 text-sm font-medium text-foreground">
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={preview || applyMutation.isPending || !canToggle}
                        onChange={() => toggleProposal(prop.proposalId)}
                        className="size-4 rounded border-input"
                      />
                      <span>
                        {t("readerStudio.reader.chapterTitleLine", { order: prop.chapterOrder, title: prop.chapterTitle })}
                      </span>
                      {prop.source === "independent_reader" ? (
                        <span className="rounded bg-primary/10 px-2 py-0.5 text-xs font-normal text-primary">
                          {t("readerStudio.handoff.sourceReader")}
                        </span>
                      ) : prop.source === "focused_review" ? (
                        <span className="rounded bg-primary/10 px-2 py-0.5 text-xs font-normal text-primary">
                          {t("readerStudio.handoff.sourceFocusedReview")}
                        </span>
                      ) : null}
                      <span className="rounded bg-muted px-2 py-0.5 text-xs font-normal text-muted-foreground">
                        {passLabel(prop.pass)}
                      </span>
                      <span className="rounded bg-muted/70 px-2 py-0.5 text-xs font-normal text-muted-foreground">
                        {statusLabel(status)}
                      </span>
                    </label>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {onOpenChapterDeepEdit && !preview ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 gap-1 px-2 text-xs"
                          onClick={() => openProposalInDeepEdit(prop)}
                        >
                          <Maximize2 className="size-3" aria-hidden="true" />
                          <span>{t("readerStudio.handoff.enterChapterRevision")}</span>
                        </Button>
                      ) : null}
                      {onHandoffToBookEdit && !preview ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
                          onClick={() => handoffProposalToBookEdit(prop)}
                        >
                          <Sparkles className="size-3" aria-hidden="true" />
                          <span>{t("readerStudio.reader.handoffToBookEdit")}</span>
                        </Button>
                      ) : null}
                      {onInspectChapterInProse && !preview && prop.targetQuote ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 gap-1 px-2 text-xs text-primary hover:bg-primary/10 hover:text-primary"
                          onClick={() => onInspectChapterInProse(prop.chapterId, "second_draft", prop.targetQuote)}
                        >
                          <span>{t("readerStudio.inspector.inspectProposalInProse")}</span>
                          <ArrowUpRight className="size-3.5" aria-hidden="true" />
                        </Button>
                      ) : null}
                      {!preview && (
                        status === "modified_unverified"
                        || status === "handed_off"
                        // External / non-auto-applicable pending issues must still be closable.
                        || (status === "pending" && !autoApplicable)
                      ) ? (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-7 gap-1 px-2 text-xs text-primary hover:bg-primary/10 hover:text-primary"
                            disabled={verifyingProposalId !== null}
                            onClick={() => void handleVerifyIssue(prop.proposalId)}
                          >
                            {verifyingProposalId === prop.proposalId
                              ? <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                              : <Sparkles className="size-3" aria-hidden="true" />}
                            <span>
                              {verifyingProposalId === prop.proposalId
                                ? t("readerStudio.handoff.verifyingIssue")
                                : t("readerStudio.handoff.verifyIssueAction")}
                            </span>
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-7 gap-1 px-2 text-xs text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-300"
                            onClick={() => void updateProposalStatus(prop.proposalId, "accepted")}
                          >
                            <Check className="size-3" aria-hidden="true" />
                            <span>{t("readerStudio.handoff.markResolved")}</span>
                          </Button>
                          {status === "modified_unverified" ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="h-7 gap-1 px-2 text-xs text-amber-700 hover:bg-amber-500/10 dark:text-amber-300"
                              onClick={() => void updateProposalStatus(prop.proposalId, "pending")}
                            >
                              <RotateCcw className="size-3" aria-hidden="true" />
                              <span>{t("readerStudio.handoff.markNeedsRevision")}</span>
                            </Button>
                          ) : null}
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
                            onClick={() => void updateProposalStatus(prop.proposalId, "confirmed_keep")}
                          >
                            <ShieldCheck className="size-3" aria-hidden="true" />
                            <span>{t("readerStudio.handoff.markConfirmedKeep")}</span>
                          </Button>
                        </>
                      ) : null}
                      {undoEntry && activeUndoReceipt ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 gap-1 text-xs text-muted-foreground hover:text-foreground"
                          disabled={undoMutation.isPending}
                          onClick={() => undoMutation.mutate({ receipt: activeUndoReceipt, proposalId: prop.proposalId })}
                        >
                          <RotateCcw className="size-3.5" />
                          <span>{t("readerStudio.secondDraft.undoItem")}</span>
                        </Button>
                      ) : null}
                    </div>
                  </div>
                  <p className="text-xs leading-5 text-muted-foreground">{prop.reason}</p>
                  {verificationsByProposalId[prop.proposalId] ? (
                    <IssueSemanticVerificationCard
                      verification={verificationsByProposalId[prop.proposalId].result}
                    />
                  ) : null}
                  {prop.handoff?.readerFeedback && prop.handoff.readerFeedback !== prop.reason ? (
                    <p className="rounded-md bg-primary/[0.04] px-3 py-1.5 text-xs leading-5 text-foreground/85">
                      {t("readerStudio.handoff.readerFeedbackPrefix")}{prop.handoff.readerFeedback}
                    </p>
                  ) : null}
                  {autoApplicable ? (
                    <div className="grid gap-2.5 text-xs sm:grid-cols-2">
                      <div className="rounded-lg bg-destructive/[0.04] p-3">
                        <div className="mb-1 text-[11px] font-medium text-destructive/80">{t("readerStudio.secondDraft.beforeLabel")}</div>
                        <p className="leading-5 text-foreground/85">{prop.targetQuote}</p>
                      </div>
                      <div className="rounded-lg bg-emerald-500/[0.06] p-3">
                        <div className="mb-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">{t("readerStudio.secondDraft.afterLabel")}</div>
                        <p className="leading-5 text-foreground">{prop.replacementText}</p>
                      </div>
                    </div>
                  ) : (
                    <p className="text-[11px] text-muted-foreground">
                      {t("readerStudio.handoff.manualHandoffOnlyHint")}
                    </p>
                  )}
                  {prop.impactWarning ? (
                    <p className="text-xs text-amber-700 dark:text-amber-300">
                      {t("readerStudio.secondDraft.impactLabel")}{t("readerStudio.punctuation.colon")}{localizeMessage(prop.impactWarningUiMessage ?? undefined, prop.impactWarning)}
                    </p>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      )}
      </div>

      <div hidden={revisionMode !== "whole_chapter"} className={revisionMode === "whole_chapter" ? undefined : "hidden"}>
        <SafeChapterRewriteBox novelId={novelId} chapters={chapters} preview={preview} />
      </div>
    </div>
  );
}
