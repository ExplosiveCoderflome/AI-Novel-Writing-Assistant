import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type {
  AuthorPreferenceCandidate,
  ConfirmedAuthorPreferenceRule,
} from "@ai-novel/shared/types/novel/authorPersonalization";
import {
  confirmNovelAuthorPreference,
  proposeNovelAuthorPreferences,
  revokeNovelAuthorPreference,
} from "@/api/novel";
import { toast } from "@/components/ui/toast";
import { i18n as uiI18n, presentErrorMessage } from "@/i18n";
import { useLLMStore } from "@/store/llmStore";
import {
  buildCandidateSignature,
  dismissPreferenceCandidate,
  extractManualEditObservation,
  filterDismissedCandidates,
  getProposalReadyObservations,
  loadEditObservationState,
  markObservationsConsumed,
  normalizeConfirmPreferenceScope,
  recordEditObservation,
} from "@/lib/authorPreferences/editObservationQueue";

export interface UseManualEditPreferenceProposalOptions {
  novelId: string;
  chapterOrder?: number;
  enabled?: boolean;
}

export function useManualEditPreferenceProposal({
  novelId,
  chapterOrder,
  enabled = true,
}: UseManualEditPreferenceProposalOptions) {
  const llm = useLLMStore();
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

    const nextState = recordEditObservation(novelId, observation);
    if (inFlightRef.current) return;
    const readyBatch = getProposalReadyObservations(nextState);
    if (!readyBatch) return;

    const batchIds = readyBatch.map((item) => item.observationId);
    const requestSeq = ++requestSeqRef.current;
    const requestNovelId = novelId;
    inFlightRef.current = true;
    activeBatchIdsRef.current = batchIds;
    setIsProposing(true);
    try {
      const response = await proposeNovelAuthorPreferences(requestNovelId, {
        observations: readyBatch.map(({ fingerprint: _fp, recordedAt: _at, ...obs }) => obs),
        provider: llm.provider,
        model: llm.model,
      });
      if (activeNovelIdRef.current !== requestNovelId || requestSeqRef.current !== requestSeq) {
        return;
      }
      const rawCandidates = response.data?.candidates ?? [];
      const latestState = loadEditObservationState(requestNovelId);
      const visible = filterDismissedCandidates(rawCandidates, latestState.dismissedSignatures);
      if (visible.length > 0) {
        setCandidates(visible);
      }
    } catch {
      // Never block or fail a manual chapter save when preference extraction fails.
    } finally {
      // Consume only the exact observations dispatched in this request so empty results
      // or transient failures never loop forever, while newer edits remain queued.
      markObservationsConsumed(requestNovelId, batchIds);
      if (activeNovelIdRef.current === requestNovelId && requestSeqRef.current === requestSeq) {
        inFlightRef.current = false;
        setIsProposing(false);
      }
    }
  }, [enabled, llm.model, llm.provider, novelId]);

  const confirmMutation = useMutation({
    mutationFn: async (candidate: AuthorPreferenceCandidate) => {
      const scopeInfo = normalizeConfirmPreferenceScope(candidate, chapterOrder);
      const response = await confirmNovelAuthorPreference(novelId, {
        dimension: candidate.dimension,
        title: candidate.title,
        ruleStatement: candidate.ruleStatement,
        scope: scopeInfo.scope,
        chapterOrder: scopeInfo.chapterOrder,
        examples: candidate.supportingExamples,
      });
      if (!response.success || !response.data) {
        throw new Error(response.error || uiI18n.t("preferenceProposal.confirmError", { ns: "chapterEditor" }));
      }
      return { rule: response.data, candidate };
    },
    onSuccess: async ({ rule, candidate }) => {
      const signature = buildCandidateSignature(candidate);
      dismissPreferenceCandidate(novelId, candidate);
      if (activeBatchIdsRef.current.length > 0) {
        markObservationsConsumed(novelId, activeBatchIdsRef.current);
      }
      setCandidates((prev) => prev.filter((item) => buildCandidateSignature(item) !== signature));
      setRecentlyConfirmed((prev) => [rule, ...prev.filter((item) => item.id !== rule.id)].slice(0, 3));
      await queryClient.invalidateQueries({ queryKey: ["novel-v1-preferences", novelId] });
      toast.success(uiI18n.t("preferenceProposal.confirmedToast", { ns: "chapterEditor" }));
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : uiI18n.t("preferenceProposal.confirmError", { ns: "chapterEditor" }));
    },
  });

  const revokeMutation = useMutation({
    mutationFn: async (ruleId: string) => {
      const response = await revokeNovelAuthorPreference(novelId, ruleId);
      if (!response.success) {
        throw new Error(response.error || uiI18n.t("preferenceProposal.revokeError", { ns: "chapterEditor" }));
      }
      return ruleId;
    },
    onSuccess: async (ruleId) => {
      setRecentlyConfirmed((prev) => prev.filter((item) => item.id !== ruleId));
      await queryClient.invalidateQueries({ queryKey: ["novel-v1-preferences", novelId] });
      toast.success(uiI18n.t("preferenceProposal.revokedToast", { ns: "chapterEditor" }));
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : uiI18n.t("preferenceProposal.revokeError", { ns: "chapterEditor" }));
    },
  });

  const dismissCandidate = useCallback((candidate: AuthorPreferenceCandidate) => {
    const signature = buildCandidateSignature(candidate);
    dismissPreferenceCandidate(novelId, candidate);
    setCandidates((prev) => {
      const remaining = prev.filter((item) => buildCandidateSignature(item) !== signature);
      if (remaining.length === 0 && activeBatchIdsRef.current.length > 0) {
        markObservationsConsumed(novelId, activeBatchIdsRef.current);
      }
      return remaining;
    });
  }, [novelId]);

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
    confirmCandidate: (candidate: AuthorPreferenceCandidate) => confirmMutation.mutate(candidate),
    revokeConfirmedRule: (ruleId: string) => revokeMutation.mutate(ruleId),
    dismissCandidate,
    dismissConfirmedNotice,
  };
}
