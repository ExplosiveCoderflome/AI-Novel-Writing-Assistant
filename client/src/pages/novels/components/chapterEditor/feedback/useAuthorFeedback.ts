import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { HumanStyleIssueTag } from "@ai-novel/shared/types/styleEngine";
import {
  getNovelHumanStyleFeedback,
  recordNovelHumanStyleFeedback,
  removeNovelHumanStyleFeedback,
} from "@/api/novel/chapters";
import { createUiMessageError, i18n as uiI18n, presentErrorMessage } from "@/i18n";
import { toast } from "@/components/ui/toast";
import type { QuickHumanFeedbackPayload } from "../assistant/QuickHumanFeedbackBar";
import { promoteMarkedProseFeedback } from "./promoteFeedback";

interface UseAuthorFeedbackOptions {
  novelId: string;
  chapterId?: string;
}

export interface PendingContrastFeedback {
  issueTags: HumanStyleIssueTag[];
  feedbackNote?: string;
}

export function useAuthorFeedback({ novelId, chapterId }: UseAuthorFeedbackOptions) {
  const queryClient = useQueryClient();
  const pendingContrastRef = useRef<PendingContrastFeedback | null>(null);
  const [selectedIssueTags, setSelectedIssueTags] = useState<HumanStyleIssueTag[]>([]);
  const [saveContrastOnAccept, setSaveContrastOnAccept] = useState(false);

  useEffect(() => {
    setSelectedIssueTags([]);
    setSaveContrastOnAccept(false);
    pendingContrastRef.current = null;
  }, [chapterId]);

  const humanFeedbackQuery = useQuery({
    queryKey: ["directorBookHumanFeedback", novelId],
    queryFn: () => getNovelHumanStyleFeedback(novelId),
    enabled: Boolean(novelId),
    retry: false,
  });

  const recordFeedbackMutation = useMutation({
    mutationFn: async (input: {
      excerpt: string;
      preferredText?: string;
      issueTags: HumanStyleIssueTag[];
      feedbackNote?: string;
    }) => {
      if (!chapterId) {
        throw createUiMessageError({ key: "chapterEditor:presentation.noChapterIsSelected" });
      }
      return recordNovelHumanStyleFeedback(novelId, chapterId, input);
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

  function submitQuickFeedback(excerpt: string, input: QuickHumanFeedbackPayload) {
    const { issueTags, feedbackNote, alsoAddAntiAiRule, alsoSavePersonalMemory } = input;
    const feedback = { excerpt, issueTags, feedbackNote };
    const maybePromote = () => {
      if (alsoAddAntiAiRule || alsoSavePersonalMemory) {
        void promoteMarkedProseFeedback({ queryClient, novelId, ...feedback, alsoAddAntiAiRule, alsoSavePersonalMemory });
      }
    };
    if (input.mode === "record") {
      recordFeedbackMutation.mutate(feedback, { onSuccess: maybePromote });
      return;
    }
    maybePromote();
  }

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

  const toggleIssueTag = useCallback((tag: HumanStyleIssueTag) => {
    setSelectedIssueTags((prev) => (prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag]));
  }, []);

  const stageContrastFeedback = useCallback((feedback?: PendingContrastFeedback) => {
    pendingContrastRef.current = feedback ?? null;
    setSaveContrastOnAccept(Boolean(feedback));
  }, []);

  const clearContrastFeedback = useCallback(() => {
    setSaveContrastOnAccept(false);
    pendingContrastRef.current = null;
  }, []);

  const resetAfterAccept = useCallback(() => {
    setSelectedIssueTags([]);
    setSaveContrastOnAccept(false);
    pendingContrastRef.current = null;
  }, []);

  const persistAcceptedContrast = useCallback(async (input: {
    excerpt: string;
    preferredText: string;
    fallbackNote?: string;
  }) => {
    if (!saveContrastOnAccept || !chapterId || !input.excerpt.trim() || !input.preferredText.trim()) {
      return;
    }
    const meta = pendingContrastRef.current;
    await recordNovelHumanStyleFeedback(novelId, chapterId, {
      excerpt: input.excerpt,
      preferredText: input.preferredText,
      issueTags: meta?.issueTags ?? selectedIssueTags,
      feedbackNote: meta?.feedbackNote ?? input.fallbackNote,
    }).catch(() => null);
    await queryClient.invalidateQueries({ queryKey: ["directorBookHumanFeedback", novelId] });
  }, [chapterId, novelId, queryClient, saveContrastOnAccept, selectedIssueTags]);

  return {
    selectedIssueTags,
    saveContrastOnAccept,
    setSaveContrastOnAccept,
    toggleIssueTag,
    stageContrastFeedback,
    clearContrastFeedback,
    resetAfterAccept,
    persistAcceptedContrast,
    humanFeedbackSummary: humanFeedbackQuery.data?.data ?? null,
    submitQuickFeedback,
    recordFeedbackMutation,
    removeFeedbackMutation,
  };
}
