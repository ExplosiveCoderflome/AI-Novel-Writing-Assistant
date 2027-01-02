import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { computeChapterContentDigest } from "@ai-novel/shared/utils/chapterContentDigest";
import { demoVisitorId, scopedBrowserKey, subscribeDemoVisitor } from "@/lib/demoSession";
import { createReviewNotebook, reportMatchesDraft, uniqueReviewIssues } from "./reviewNotebook";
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
  const visitor = useSyncExternalStore(subscribeDemoVisitor, demoVisitorId, demoVisitorId);
  const owner = useMemo(() => createReviewNotebook(
    scopedBrowserKey(`ai-novel:focused-review:v1:${encodeURIComponent(novelId)}:${encodeURIComponent(chapterId)}`),
    novelId, chapterId,
  ), [novelId, chapterId, visitor]);
  const currentOwner = useRef(owner);
  currentOwner.current = owner;
  const notebook = useSyncExternalStore(owner.subscribe, owner.getSnapshot, owner.getSnapshot);
  const { record } = notebook;
  const { instruction, report } = record;
  const [error, setError] = useState<string | null>(null);
  const matches = useMemo(() => reportMatchesDraft(record, source),
    [report, novelId, chapterId, source.contentSnapshot, source.updatedAt]);
  const result = useMemo(() => {
    if (!report) return null;
    const contentSnapshot = matches ? source.contentSnapshot : "";
    return { ...report, novelId, chapterId, contentSnapshot,
      locations: locateFocusedReviewIssues(contentSnapshot, report.issues) };
  }, [report, matches, source.contentSnapshot, novelId, chapterId]);
  const stale = Boolean(result && (blocked || !matches));

  useEffect(() => { setError(null); }, [owner]);

  const mutation = useMutation({
    mutationFn: async (request: { owner: object; source: ReviewSource; focusRequest?: string }) => {
      if (!chapterId || blocked || request.owner !== currentOwner.current || !matchesReviewSource(request.source, source)) {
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
      if (request.owner !== currentOwner.current) return;
      if (request.focusRequest) {
        const { score } = response.data!;
        const issues = uniqueReviewIssues(response.data!.issues);
        owner.update({
          report: { updatedAt: request.source.updatedAt, digest: computeChapterContentDigest(request.source.contentSnapshot),
            request: request.focusRequest, score, issues },
          progress: issues.map(() => ({ status: "pending" })), current: null,
        });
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
      if (request.owner !== currentOwner.current) return;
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
    instruction, setInstruction: (value: string) => owner.update({ instruction: value }),
    notebook, mark: owner.mark, error, result, stale, runFocused,
    isPending: mutation.isPending,
    runStandard: () => mutation.mutate({ owner, source }),
  };
}
