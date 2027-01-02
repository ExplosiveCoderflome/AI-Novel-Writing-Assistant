import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  AuthorPreferenceCandidate,
  ConfirmedAuthorPreferenceRule,
} from "@ai-novel/shared/types/novel/authorPersonalization";
import {
  confirmNovelAuthorPreference,
  proposeNovelAuthorPreferences,
  revokeNovelAuthorPreference,
} from "@/api/novel";
import { decideMemoryObservation, deletePersonalAuthorPreference } from "@/api/authorMemory";
import {
  confirmNovelPersonalAuthorPreference,
  getManagedNovelAuthorPreferences,
} from "@/api/novel/authorPreferences";
import { queryKeys } from "@/api/queryKeys";
import { toast } from "@/components/ui/toast";
import { i18n as uiI18n, presentErrorMessage } from "@/i18n";
import {
  buildCandidateSignature,
  dismissPreferenceCandidate,
  extractManualEditObservation,
  filterDismissedCandidates,
  getProposalReadyObservations,
  isProposalRetryDue,
  loadEditObservationState,
  markObservationsConsumed,
  markProposalFailed,
  normalizeConfirmPreferenceScope,
  recordEditObservation,
  type ConfirmPreferenceScopeSelection,
  type EditObservationQueueState,
} from "@/lib/authorPreferences/editObservationQueue";
import {
  recordAuthorDecisionSignal,
  type AuthorDecisionSignal,
} from "@/lib/authorPreferences/authorSignals";

export interface UseManualEditPreferenceProposalOptions {
  novelId: string;
  chapterOrder?: number;
  /** Chapter whose scene cards are offered as scene targets. Defaults to `chapterOrder`. */
  sceneChapterOrder?: number;
  enabled?: boolean;
}

export function useManualEditPreferenceProposal({
  novelId,
  chapterOrder,
  sceneChapterOrder,
  enabled = true,
}: UseManualEditPreferenceProposalOptions) {
  const queryClient = useQueryClient();
  const [candidates, setCandidates] = useState<AuthorPreferenceCandidate[]>([]);
  const [recentlyConfirmed, setRecentlyConfirmed] = useState<ConfirmedAuthorPreferenceRule[]>([]);
  const [isProposing, setIsProposing] = useState(false);
  const requestSeqRef = useRef(0);
  const inFlightRef = useRef(false);
  const activeNovelIdRef = useRef(novelId);
  const activeBatchIdsRef = useRef<string[]>([]);

  useEffect(() => {
    activeNovelIdRef.current = novelId;
    requestSeqRef.current += 1;
    inFlightRef.current = false;
    activeBatchIdsRef.current = [];
    setCandidates([]);
    setRecentlyConfirmed([]);
    setIsProposing(false);
  }, [novelId]);

  const proposeFromQueue = useCallback(async (state: EditObservationQueueState) => {
    if (inFlightRef.current || !isProposalRetryDue(state)) return;
    const readyBatch = getProposalReadyObservations(state);
    if (!readyBatch) return;

    const batchIds = readyBatch.map((item) => item.observationId);
    const requestSeq = ++requestSeqRef.current;
    const requestNovelId = novelId;
    inFlightRef.current = true;
    setIsProposing(true);
    try {
      const response = await proposeNovelAuthorPreferences(requestNovelId, {
        observations: readyBatch.map(({ fingerprint: _fp, recordedAt: _at, ...obs }) => obs),
      });
      if (!response.success || !response.data) {
        throw new Error(response.error);
      }
      if (response.data.observationSaveFailed) {
        markObservationsConsumed(requestNovelId, batchIds);
        toast.error(uiI18n.t("authorMemory.learning.storageFailed", { ns: "settingsPages" }));
        return;
      }
      if (response.data.candidates.some((candidate) => candidate.learningId)) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.memoryObservations });
      }
      if (activeNovelIdRef.current !== requestNovelId || requestSeqRef.current !== requestSeq) {
        return;
      }
      const latestState = loadEditObservationState(requestNovelId);
      const visible = filterDismissedCandidates(response.data.candidates, latestState.dismissedSignatures);
      if (visible.length > 0) {
        activeBatchIdsRef.current = batchIds;
        setCandidates(visible);
      }
      markObservationsConsumed(requestNovelId, batchIds);
    } catch {
      // Extraction never blocks a save; the queued edits are retried after the backoff.
      markProposalFailed(requestNovelId, batchIds);
    } finally {
      if (activeNovelIdRef.current === requestNovelId && requestSeqRef.current === requestSeq) {
        inFlightRef.current = false;
        setIsProposing(false);
      }
    }
  }, [novelId, queryClient]);

  const recordManualSave = useCallback(async (input: {
    chapterId: string;
    chapterOrder: number;
    beforeContent: string;
    afterContent: string;
    isSnapshotRestore?: boolean;
  }) => {
    if (!enabled || !novelId) return;
    const observation = extractManualEditObservation({
      chapterId: input.chapterId,
      chapterOrder: input.chapterOrder,
      beforeContent: input.beforeContent,
      afterContent: input.afterContent,
      isSnapshotRestore: input.isSnapshotRestore,
    });
    if (!observation) return;
    await proposeFromQueue(recordEditObservation(novelId, observation));
  }, [enabled, novelId, proposeFromQueue]);

  const recordSignal = useCallback(async (signal: AuthorDecisionSignal) => {
    if (!enabled || !novelId) return;
    const state = recordAuthorDecisionSignal(novelId, signal);
    if (state) await proposeFromQueue(state);
  }, [enabled, novelId, proposeFromQueue]);

  /** Records the author's accept/reject of an AI rewrite of selected text. */
  const recordRevisionDecision = useCallback((
    decision: "accepted" | "rejected",
    chapter: { id: string; order: number } | null | undefined,
    revision: { mode?: string; targetRange?: { text: string } | null },
    suggestedText: string | null | undefined,
  ) => {
    const originalText = revision.targetRange?.text;
    if (!chapter || revision.mode !== "revision" || !originalText || !suggestedText) return;
    const accepted = decision === "accepted";
    void recordSignal({
      signalSource: accepted ? "active_approval" : "rejected_suggestion",
      chapterId: chapter.id,
      chapterOrder: chapter.order,
      beforeText: accepted ? originalText : suggestedText,
      afterText: accepted ? suggestedText : originalText,
    });
  }, [recordSignal]);

  const sceneTargetChapterOrder = sceneChapterOrder ?? chapterOrder;
  const targetsQuery = useQuery({
    queryKey: ["novel-v1-preferences", novelId, "managed", sceneTargetChapterOrder ?? null],
    queryFn: async () => (await getManagedNovelAuthorPreferences(novelId, { chapterOrder: sceneTargetChapterOrder })).data ?? null,
    enabled: enabled && Boolean(novelId) && candidates.length > 0,
  });

  const confirmMutation = useMutation({
    mutationFn: async ({ candidate, selection }: {
      candidate: AuthorPreferenceCandidate;
      selection?: ConfirmPreferenceScopeSelection;
    }) => {
      const target = normalizeConfirmPreferenceScope(candidate, chapterOrder, selection);
      if (!target.ok) {
        throw new Error(uiI18n.t(`preferenceProposal.missingTarget.${target.missing}`, { ns: "chapterEditor" }));
      }
      if (candidate.learningId) {
        const { rule } = await decideMemoryObservation({
          id: candidate.learningId, novelId, action: "confirm", scope: target.scope, fromEditor: true,
          chapterOrder: target.scope === "once" ? target.chapterOrder : undefined,
          sceneTag: target.scope === "scene" ? target.sceneTag : undefined,
          characterId: target.scope === "character" ? target.characterId : undefined,
        });
        if (!rule) throw new Error(uiI18n.t("preferenceProposal.confirmError", { ns: "chapterEditor" }));
        return { rule, candidate };
      }
      if (target.scope === "author_long_term") {
        const response = await confirmNovelPersonalAuthorPreference(novelId, {
          dimension: candidate.dimension,
          title: candidate.title,
          ruleStatement: candidate.ruleStatement,
          source: "candidate_confirmed",
        });
        if (!response.success || !response.data) {
          throw new Error(response.error || uiI18n.t("preferenceProposal.confirmError", { ns: "chapterEditor" }));
        }
        return { rule: response.data.rule, candidate };
      }
      const response = await confirmNovelAuthorPreference(novelId, {
        dimension: candidate.dimension,
        title: candidate.title,
        ruleStatement: candidate.ruleStatement,
        scope: target.scope,
        chapterOrder: target.scope === "once" ? target.chapterOrder : null,
        sceneTag: target.scope === "scene" ? target.sceneTag : null,
        characterId: target.scope === "character" ? target.characterId : null,
        examples: candidate.supportingExamples,
      });
      if (!response.success || !response.data) {
        throw new Error(response.error || uiI18n.t("preferenceProposal.confirmError", { ns: "chapterEditor" }));
      }
      return { rule: response.data, candidate };
    },
    onSuccess: async ({ rule, candidate }) => {
      if (candidate.learningId) void queryClient.invalidateQueries({ queryKey: queryKeys.memoryObservations });
      const signature = buildCandidateSignature(candidate);
      dismissPreferenceCandidate(novelId, candidate);
      if (activeBatchIdsRef.current.length > 0) {
        markObservationsConsumed(novelId, activeBatchIdsRef.current);
      }
      setCandidates((prev) => prev.filter((item) => buildCandidateSignature(item) !== signature));
      setRecentlyConfirmed((prev) => [rule, ...prev.filter((item) => item.id !== rule.id)].slice(0, 3));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["novel-v1-preferences", novelId] }),
        ...(rule.scope === "author_long_term"
          ? [queryClient.invalidateQueries({ queryKey: queryKeys.authorMemory })]
          : []),
      ]);
      const toastKey = rule.scope === "author_long_term"
        ? "preferenceProposal.confirmedPersonalToast"
        : rule.scope === "scene" || rule.scope === "character"
          ? "preferenceProposal.confirmedScopedToast"
          : "preferenceProposal.confirmedToast";
      toast.success(uiI18n.t(toastKey, { ns: "chapterEditor" }));
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : uiI18n.t("preferenceProposal.confirmError", { ns: "chapterEditor" }));
    },
  });

  const revokeMutation = useMutation({
    mutationFn: async (ruleId: string) => {
      const targetRule = recentlyConfirmed.find((item) => item.id === ruleId);
      const isPersonalRule = targetRule?.sourceOrigin === "personal_profile";
      const response = isPersonalRule
        ? await deletePersonalAuthorPreference(ruleId)
        : await revokeNovelAuthorPreference(novelId, ruleId);
      if (!response.success) {
        throw new Error(response.error || uiI18n.t("preferenceProposal.revokeError", { ns: "chapterEditor" }));
      }
      return { ruleId, isPersonalRule };
    },
    onSuccess: async ({ ruleId, isPersonalRule }) => {
      setRecentlyConfirmed((prev) => prev.filter((item) => item.id !== ruleId));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["novel-v1-preferences", novelId] }),
        ...(isPersonalRule ? [queryClient.invalidateQueries({ queryKey: queryKeys.authorMemory })] : []),
      ]);
      toast.success(uiI18n.t("preferenceProposal.revokedToast", { ns: "chapterEditor" }));
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : uiI18n.t("preferenceProposal.revokeError", { ns: "chapterEditor" }));
    },
  });

  const dismissCandidate = useCallback(async (candidate: AuthorPreferenceCandidate) => {
    if (candidate.learningId) {
      try {
        await decideMemoryObservation({ id: candidate.learningId, novelId, action: "dismiss" });
        void queryClient.invalidateQueries({ queryKey: queryKeys.memoryObservations });
      } catch (error) {
        toast.error(error instanceof Error ? presentErrorMessage(error)
          : uiI18n.t("authorMemory.saveError", { ns: "settingsPages" }));
        return;
      }
      if (activeNovelIdRef.current !== novelId) return;
    }
    const signature = buildCandidateSignature(candidate);
    dismissPreferenceCandidate(novelId, candidate);
    setCandidates((prev) => {
      const remaining = prev.filter((item) => buildCandidateSignature(item) !== signature);
      if (remaining.length === 0 && activeBatchIdsRef.current.length > 0) {
        markObservationsConsumed(novelId, activeBatchIdsRef.current);
      }
      return remaining;
    });
  }, [novelId, queryClient]);

  const dismissConfirmedNotice = useCallback((ruleId: string) => {
    setRecentlyConfirmed((prev) => prev.filter((item) => item.id !== ruleId));
  }, []);

  return {
    candidates,
    recentlyConfirmed,
    isProposing,
    isConfirming: confirmMutation.isPending,
    isRevoking: revokeMutation.isPending,
    recordManualSave,
    recordSignal,
    recordRevisionDecision,
    scopeTargets: {
      characters: targetsQuery.data?.characters ?? [],
      sceneTags: targetsQuery.data?.sceneTagOptions ?? [],
    },
    confirmCandidate: (candidate: AuthorPreferenceCandidate, selection?: ConfirmPreferenceScopeSelection) => (
      confirmMutation.mutate({ candidate, selection })
    ),
    revokeConfirmedRule: (ruleId: string) => revokeMutation.mutate(ruleId),
    dismissCandidate,
    dismissConfirmedNotice,
  };
}
