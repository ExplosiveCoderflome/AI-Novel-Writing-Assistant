import { authorText, authorFeedback, type UiFeedback } from "../../../i18n/index.ts";
import { useState } from "react";
import { useMutation, type QueryClient } from "@tanstack/react-query";
import type { ReviewIssue, Chapter, StoryStateSnapshot, StoryPlan } from "@ai-novel/shared/types/novel";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import { generateChapterPlan, replanNovel, reviewNovelChapter } from "@/api/novel";
import { queryKeys } from "@/api/queryKeys";
import type { ChapterExecutionStrategy } from "../chapterExecution.utils";
import type { ChapterReviewResult } from "../chapterPlanning.shared";
import type { ChapterStreamTarget } from "./useCurrentChapterStream";
import { useChapterExecutionActions } from "./useChapterExecutionActions";

interface StreamHandle {
  start: (path: string, payload: Record<string, unknown>) => Promise<void> | void;
  abort: () => void;
  isStreaming: boolean;
  content: string;
}

interface UseNovelEditChapterRuntimeArgs {
  novelId: string;
  llm: {
    provider?: LLMProvider;
    model?: string;
    temperature?: number;
  };
  selectedChapterId: string;
  selectedChapter?: Chapter;
  chapterStrategy: ChapterExecutionStrategy;
  reviewResult: ChapterReviewResult | null;
  openAuditIssueIds: string[];
  queryClient: QueryClient;
  invalidateNovelDetail: () => Promise<void>;
  setChapterOperationMessage: (value: UiFeedback) => void;
  setReviewResult: (value: ChapterReviewResult | null) => void;
  setRepairBeforeContent: (value: string) => void;
  setRepairAfterContent: (value: string) => void;
  setActiveChapterStream: (value: ChapterStreamTarget | null) => void;
  setActiveRepairStream: (value: ChapterStreamTarget | null) => void;
  chapterSSE: StreamHandle;
  repairSSE: StreamHandle;
}

export type ChapterReviewActionKind =
  | "full_audit"
  | "continuity"
  | "character_consistency"
  | "pacing"
  | null;

export function useNovelEditChapterRuntime({
  novelId,
  llm,
  selectedChapterId,
  selectedChapter,
  chapterStrategy,
  reviewResult,
  openAuditIssueIds,
  queryClient,
  invalidateNovelDetail,
  setChapterOperationMessage,
  setReviewResult,
  setRepairBeforeContent,
  setRepairAfterContent,
  setActiveChapterStream,
  setActiveRepairStream,
  chapterSSE,
  repairSSE,
}: UseNovelEditChapterRuntimeArgs) {
  const [reviewActionKind, setReviewActionKind] = useState<ChapterReviewActionKind>(null);

  const generateChapterPlanMutation = useMutation({
    mutationFn: () => generateChapterPlan(novelId, selectedChapterId, {
      provider: llm.provider,
      model: llm.model,
      temperature: llm.temperature,
    }),
    onSuccess: async () => {
      setChapterOperationMessage(authorFeedback("planReady"));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.novels.chapterPlan(novelId, selectedChapterId) }),
        invalidateNovelDetail(),
      ]);
    },
  });

  const replanChapterMutation = useMutation({
    mutationFn: () => replanNovel(novelId, {
      chapterId: selectedChapterId,
      reason: "manual_replan_from_chapter_tab",
      triggerType: "manual",
      sourceIssueIds: openAuditIssueIds,
      windowSize: 3,
      provider: llm.provider,
      model: llm.model,
      temperature: llm.temperature,
    }),
    onSuccess: async (response) => {
      const affectedOrders = response.data?.affectedChapterOrders ?? [];
      const affectedChapterIds = response.data?.affectedChapterIds ?? [];
      setChapterOperationMessage(
        affectedOrders.length > 0
          ? authorFeedback("replanned", { chapters: affectedOrders.join(", ") })
          : authorFeedback("chapterReplanned"),
      );
      await queryClient.invalidateQueries({ queryKey: queryKeys.novels.detail(novelId) });
      await queryClient.invalidateQueries({ queryKey: queryKeys.novels.qualityReport(novelId) });
      await Promise.all(
        affectedChapterIds.map((chapterId) =>
          queryClient.invalidateQueries({ queryKey: queryKeys.novels.chapterPlan(novelId, chapterId) })),
      );
      if (selectedChapterId) {
        await queryClient.invalidateQueries({ queryKey: queryKeys.novels.chapterPlan(novelId, selectedChapterId) });
      }
    },
  });

  const fullAuditMutation = useMutation({
    mutationFn: () => reviewNovelChapter(novelId, selectedChapterId, {
      provider: llm.provider,
      model: llm.model,
      temperature: 0.1,
    }),
    onSuccess: async (response) => {
      setReviewResult(response.data ?? null);
      setChapterOperationMessage(authorFeedback("reviewDone"));
      await Promise.all([
        invalidateNovelDetail(),
        queryClient.invalidateQueries({ queryKey: queryKeys.novels.simpleShelf(novelId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.novels.chapterEditorWorkspace(novelId, selectedChapterId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.novels.chapterAuditReports(novelId, selectedChapterId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.novels.qualityReport(novelId) }),
      ]);
    },
    onSettled: () => {
      setReviewActionKind(null);
    },
  });

  const runChapterReview = (kind: Exclude<ChapterReviewActionKind, null>) => {
    setReviewActionKind(kind);
    fullAuditMutation.mutate();
  };

  const handleGenerateSelectedChapter = () => {
    if (!selectedChapter) {
      return;
    }
    setChapterOperationMessage(authorFeedback("generatingProse"));
    setActiveChapterStream({
      chapterId: selectedChapter.id,
      sourceContent: selectedChapter.content,
      chapterLabel: authorText("streamChapter", { order: selectedChapter.order, title: selectedChapter.title || authorText("untitledChapter") }),
    });
    void chapterSSE.start(`/novels/${novelId}/chapters/${selectedChapter.id}/generate`, {
      provider: llm.provider,
      model: llm.model,
      previousChaptersSummary: [],
    });
  };

  const handleAbortChapterStream = () => {
    chapterSSE.abort();
    setChapterOperationMessage(authorFeedback("generationStopped"));
  };

  const handleAbortRepair = () => {
    repairSSE.abort();
    setActiveRepairStream(null);
    setChapterOperationMessage(authorFeedback("repairStopped"));
  };

  const startChapterRepair = (issues: ReviewIssue[]) => {
    if (!selectedChapterId) {
      setChapterOperationMessage(authorFeedback("chooseChapter"));
      return;
    }
    setChapterOperationMessage(authorFeedback("repairing"));
    setRepairBeforeContent(selectedChapter?.content ?? "");
    setRepairAfterContent("");
    setActiveRepairStream({
      chapterId: selectedChapterId,
      sourceContent: selectedChapter?.content,
      chapterLabel: selectedChapter ? authorText("streamChapter", { order: selectedChapter.order, title: selectedChapter.title || authorText("untitledChapter") }) : authorText("thisChapter"),
    });
    void repairSSE.start(`/novels/${novelId}/chapters/${selectedChapterId}/repair`, {
      provider: llm.provider,
      model: llm.model,
      reviewIssues: issues,
      auditIssueIds: openAuditIssueIds,
    });
  };

  const chapterExecutionActions = useChapterExecutionActions({
    novelId,
    selectedChapterId,
    selectedChapter,
    strategy: chapterStrategy,
    reviewIssues: reviewResult?.issues ?? [],
    onGenerateChapter: handleGenerateSelectedChapter,
    onReviewChapter: runChapterReview,
    onStartRepair: startChapterRepair,
    onMessage: setChapterOperationMessage,
    isGeneratingChapter: chapterSSE.isStreaming,
    isRepairingChapter: repairSSE.isStreaming,
    invalidateNovelDetail,
  });

  return {
    generateChapterPlanMutation,
    replanChapterMutation,
    fullAuditMutation,
    reviewActionKind,
    runChapterReview,
    handleGenerateSelectedChapter,
    handleAbortChapterStream,
    handleAbortRepair,
    startChapterRepair,
    chapterExecutionActions,
  };
}
