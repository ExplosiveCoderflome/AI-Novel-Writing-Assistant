import { useEffect, useMemo, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import type { QualityScore, ReviewIssue } from "@ai-novel/shared/types/novel";
import { reviewNovelChapter } from "@/api/novel";
import { toast } from "@/components/ui/toast";
import { createUiMessageError, i18n, presentErrorMessage } from "@/i18n";
import { useLLMStore } from "@/store/llmStore";
import { locateFocusedReviewIssues } from "./focusedReviewEvidence";
import { matchesReviewSource, type ReviewSource } from "./focusedReviewRevision";

export interface ReviewReport extends ReviewSource {
  score: QualityScore;
  issues: ReviewIssue[];
  request: string;
}

export function useChapterReview(input: {
  source: ReviewSource;
  blocked: boolean;
  onReview: () => Promise<unknown>;
  clearFocus: () => void;
}) {
  const { source, blocked, clearFocus } = input;
  const { novelId, chapterId } = source;
  const llm = useLLMStore();
  const [instruction, setInstruction] = useState("");
  const [report, setReport] = useState<ReviewReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const owner = useMemo(() => ({}), [novelId, chapterId]);
  const result = useMemo(() => report && report.novelId === novelId && report.chapterId === chapterId
    ? { ...report, locations: locateFocusedReviewIssues(report.contentSnapshot, report.issues) }
    : null, [report, novelId, chapterId]);
  const stale = Boolean(result && (blocked || !matchesReviewSource(result, source)));

  useEffect(() => {
    setInstruction("");
    setReport(null);
    setError(null);
  }, [owner]);

  const mutation = useMutation({
    mutationFn: async (request: { owner: object; source: ReviewSource; focusRequest?: string }) => {
      if (!chapterId || blocked || request.owner !== owner || !matchesReviewSource(request.source, source)) {
        throw createUiMessageError({ key: "chapterEditor:presentation.saveTheManuscriptBeforeRequestingAnotherReview" });
      }
      const data = await reviewNovelChapter(novelId, chapterId, {
        provider: llm.provider, model: llm.model, temperature: 0.1,
        content: request.source.contentSnapshot, focusRequest: request.focusRequest,
      });
      if (request.focusRequest && (!data.success || !data.data?.score || !Array.isArray(data.data.issues))) {
        throw createUiMessageError({ key: "chapterEditor:focusedReviewFailed" });
      }
      return data;
    },
    onSuccess: async (response, request) => {
      if (request.owner !== owner) return;
      if (request.focusRequest) {
        const { score, issues } = response.data!;
        setReport({ ...request.source, request: request.focusRequest, score, issues });
        clearFocus();
        setError(null);
        toast.success(i18n.t("focusedReviewComplete", { ns: "chapterEditor" }));
        return;
      }
      await input.onReview();
      toast.success(response.data?.qualityAssessment?.recommendedAction === "continue"
        ? i18n.t("presentation.reviewPassedThisChapterSOutstandingQualityNoticesAre", {ns: "chapterEditor"})
        : i18n.t("presentation.reviewCompletedAiFoundIssuesThatStillNeedAttention", {ns: "chapterEditor"}));
    },
    onError: (err, request) => {
      if (request.owner !== owner) return;
      const message = err instanceof Error ? presentErrorMessage(err) : i18n.t("focusedReviewFailed", { ns: "chapterEditor" });
      if (request.focusRequest) setError(message);
      toast.error(message);
    },
  });

  const runFocused = () => {
    const focusRequest = instruction.trim();
    if (!focusRequest || mutation.isPending) return;
    if (blocked) {
      setError(i18n.t("focusedReviewSaveFirst", { ns: "chapterEditor" }));
      return;
    }
    clearFocus();
    setError(null);
    mutation.mutate({ owner, source, focusRequest });
  };

  return {
    instruction, setInstruction, error, result, stale, runFocused,
    isPending: mutation.isPending,
    runStandard: () => mutation.mutate({ owner, source }),
  };
}
