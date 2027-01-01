import { actionFeedback, authorFeedback, createUiMessageError, type UiFeedback } from "../../../i18n/index.ts";
import { useMutation, type QueryClient } from "@tanstack/react-query";
import type {
  Chapter,
  PipelineRepairMode,
  PipelineRunMode,
  VolumePlanDocument,
} from "@ai-novel/shared/types/novel";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import {
  createNovelChapter,
  deleteNovelChapter,
  generateChapterHook,
  optimizeNovelOutlinePreview,
  optimizeNovelStructuredOutlinePreview,
  reviewNovelChapter,
  runNovelPipeline,
  updateNovel,
  syncNovelVolumeChapters,
  updateNovelVolumes,
  recommendNovelWritingPlatform,
  updateNovelWritingPlatform,
} from "@/api/novel";
import { queryKeys } from "@/api/queryKeys";
import { buildNovelUpdatePayload, type NovelBasicFormState } from "../novelBasicInfo.shared";
import type { ChapterReviewResult } from "../chapterPlanning.shared";
import type { StructuredSyncOptions } from "../novelEdit.utils";
import { syncNovelWorkflowStageSilently } from "../novelWorkflow.client";

interface LlmSettings {
  provider?: LLMProvider;
  model?: string;
  temperature?: number;
}

interface PipelineFormState {
  startOrder: number;
  endOrder: number;
  maxRetries: number;
  runMode: PipelineRunMode;
  autoReview: boolean;
  autoRepair: boolean;
  skipCompleted: boolean;
  qualityThreshold: number;
  repairMode: PipelineRepairMode;
}

interface UseNovelEditMutationsArgs {
  id: string;
  basicForm: NovelBasicFormState;
  initialTitle?: string;
  hasCharacters: boolean;
  outlineText: string;
  outlineOptimizeInstruction: string;
  setOutlineOptimizePreview: (value: string) => void;
  setOutlineOptimizeMode: (value: "full" | "selection") => void;
  setOutlineOptimizeSourceText: (value: string) => void;
  structuredDraftText: string;
  structuredOptimizeInstruction: string;
  setStructuredOptimizePreview: (value: string) => void;
  setStructuredOptimizeMode: (value: "full" | "selection") => void;
  setStructuredOptimizeSourceText: (value: string) => void;
  volumeDocument: VolumePlanDocument;
  llm: LlmSettings;
  pipelineForm: PipelineFormState;
  selectedChapterId: string;
  chapterCount: number;
  chapters: Chapter[];
  setActiveTab: (value: string) => void;
  setSelectedChapterId: (value: string) => void;
  setCurrentJobId: (value: string) => void;
  setPipelineMessage: (value: UiFeedback) => void;
  setStructuredMessage: (value: UiFeedback) => void;
  setReviewResult: (value: ChapterReviewResult | null) => void;
  queryClient: QueryClient;
  invalidateNovelDetail: () => Promise<void>;
}

export function useNovelEditMutations({
  id,
  basicForm,
  initialTitle,
  hasCharacters,
  outlineText,
  outlineOptimizeInstruction,
  setOutlineOptimizePreview,
  setOutlineOptimizeMode,
  setOutlineOptimizeSourceText,
  structuredDraftText,
  structuredOptimizeInstruction,
  setStructuredOptimizePreview,
  setStructuredOptimizeMode,
  setStructuredOptimizeSourceText,
  volumeDocument,
  llm,
  pipelineForm,
  selectedChapterId,
  chapterCount,
  chapters,
  setActiveTab,
  setSelectedChapterId,
  setCurrentJobId,
  setPipelineMessage,
  setStructuredMessage,
  setReviewResult,
  queryClient,
  invalidateNovelDetail,
}: UseNovelEditMutationsArgs) {
  const saveBasicMutation = useMutation({
    mutationFn: async () => {
      const updated = await updateNovel(id, buildNovelUpdatePayload(basicForm, initialTitle));
      const platform = basicForm.writingPlatformPreference === "ai_recommend"
        ? (await recommendNovelWritingPlatform(id)).data?.platform
        : basicForm.writingPlatformPreference;
      if (!platform) throw createUiMessageError(authorFeedback("platformMissing"));
      await updateNovelWritingPlatform(id, platform);
      return updated;
    },
    onSuccess: async () => {
      await syncNovelWorkflowStageSilently({
        novelId: id,
        stage: "project_setup",
        itemLabel: "项目设定已保存",
        status: "waiting_approval",
      });
      await invalidateNovelDetail();
      if (!hasCharacters) {
        setActiveTab("character");
      }
    },
  });

  const saveOutlineMutation = useMutation({
    mutationFn: () => updateNovelVolumes(id, volumeDocument),
    onSuccess: async () => {
      await syncNovelWorkflowStageSilently({
        novelId: id,
        stage: "volume_strategy",
        itemLabel: "卷战略 / 卷骨架已保存",
        checkpointType: "volume_strategy_ready",
        checkpointSummary: "当前卷战略与卷骨架已保存到工作区。",
        status: "waiting_approval",
      });
      await invalidateNovelDetail();
    },
  });

  const saveStructuredMutation = useMutation({
    mutationFn: () => updateNovelVolumes(id, {
      ...volumeDocument,
      syncToChapterExecution: true,
    }),
    onSuccess: async () => {
      setStructuredMessage(authorFeedback("breakdownSaved"));
      await syncNovelWorkflowStageSilently({
        novelId: id,
        stage: "structured_outline",
        itemLabel: "节奏 / 拆章已保存",
        status: "waiting_approval",
      });
      await invalidateNovelDetail();
    },
  });

  const optimizeOutlineMutation = useMutation({
    mutationFn: (payload: { mode: "full" | "selection"; selectedText?: string }) =>
      optimizeNovelOutlinePreview(id, {
        currentDraft: outlineText,
        instruction: outlineOptimizeInstruction,
        mode: payload.mode,
        selectedText: payload.selectedText,
        provider: llm.provider,
        model: llm.model,
        temperature: llm.temperature,
      }),
    onSuccess: (response) => {
      setOutlineOptimizePreview(response.data?.optimizedDraft ?? "");
      setOutlineOptimizeMode(response.data?.mode ?? "full");
      setOutlineOptimizeSourceText(response.data?.selectedText ?? "");
    },
  });

  const optimizeStructuredMutation = useMutation({
    mutationFn: (payload: { mode: "full" | "selection"; selectedText?: string }) =>
      optimizeNovelStructuredOutlinePreview(id, {
        currentDraft: structuredDraftText,
        instruction: structuredOptimizeInstruction,
        mode: payload.mode,
        selectedText: payload.selectedText,
        provider: llm.provider,
        model: llm.model,
        temperature: llm.temperature,
      }),
    onSuccess: (response) => {
      setStructuredOptimizePreview(response.data?.optimizedDraft ?? "");
      setStructuredOptimizeMode(response.data?.mode ?? "full");
      setStructuredOptimizeSourceText(response.data?.selectedText ?? "");
    },
  });

  const syncStructuredChaptersMutation = useMutation({
    mutationFn: (options: StructuredSyncOptions) =>
      syncNovelVolumeChapters(id, {
        volumes: volumeDocument.volumes,
        preserveContent: options.preserveContent,
        applyDeletes: options.applyDeletes,
        ...(options.confirmedDestructiveTargets !== undefined
          ? { confirmedDestructiveTargets: options.confirmedDestructiveTargets }
          : {}),
      }),
    onSuccess: async (response) => {
      const preview = response.data;
      setStructuredMessage(
        authorFeedback("linksFixed", { added: preview?.createCount ?? 0, updated: preview?.updateCount ?? 0, removed: preview?.deleteCount ?? 0 }),
      );
      await syncNovelWorkflowStageSilently({
        novelId: id,
        stage: "structured_outline",
        itemLabel: "卷级拆章已连接到章节执行",
        checkpointType: "chapter_batch_ready",
        checkpointSummary: "章节列表、任务单和执行入口已准备好，可继续进入章节执行。",
        status: "waiting_approval",
      });
      await invalidateNovelDetail();
    },
    onError: (error) => {
      const message = error instanceof Error ? error : authorFeedback("syncFailed");
      setStructuredMessage(message);
    },
  });

  const createChapterMutation = useMutation({
    mutationFn: () =>
      createNovelChapter(id, {
        title: `New Chapter ${chapterCount + 1}`,
        order: chapterCount + 1,
        content: "",
      }),
    onSuccess: async (response) => {
      if (response.data?.id) {
        setSelectedChapterId(response.data.id);
      }
      await syncNovelWorkflowStageSilently({
        novelId: id,
        stage: "chapter_execution",
        itemLabel: "已创建新的章节执行项",
        chapterId: response.data?.id,
        status: "waiting_approval",
      });
      await invalidateNovelDetail();
    },
  });

  const deleteManualChapterMutation = useMutation({
    mutationFn: (chapterId: string) => deleteNovelChapter(id, chapterId),
    onSuccess: async (_response, chapterId) => {
      const deletedIndex = chapters.findIndex((chapter) => chapter.id === chapterId);
      const fallbackChapter = chapters[deletedIndex + 1] ?? chapters[deletedIndex - 1] ?? null;
      if (selectedChapterId === chapterId) {
        setSelectedChapterId(fallbackChapter?.id ?? "");
      }
      setPipelineMessage(authorFeedback("blankRemoved"));
      await invalidateNovelDetail();
    },
    onError: (error) => {
      setPipelineMessage(error instanceof Error ? error : authorFeedback("removeFailed"));
    },
  });

  const runPipelineMutation = useMutation({
    mutationFn: (override?: Partial<PipelineFormState>) =>
      runNovelPipeline(id, {
        startOrder: override?.startOrder ?? pipelineForm.startOrder,
        endOrder: override?.endOrder ?? pipelineForm.endOrder,
        maxRetries: override?.maxRetries ?? pipelineForm.maxRetries,
        runMode: override?.runMode ?? pipelineForm.runMode,
        autoReview: override?.autoReview ?? pipelineForm.autoReview,
        autoRepair: override?.autoRepair ?? pipelineForm.autoRepair,
        skipCompleted: override?.skipCompleted ?? pipelineForm.skipCompleted,
        qualityThreshold: override?.qualityThreshold ?? pipelineForm.qualityThreshold,
        repairMode: override?.repairMode ?? pipelineForm.repairMode,
        provider: llm.provider,
        model: llm.model,
        temperature: llm.temperature,
      }),
    onSuccess: async (response) => {
      if (response.data?.id) {
        setCurrentJobId(response.data.id);
      }
      setPipelineMessage(actionFeedback(response, authorFeedback("pipelineStarted")));
      await syncNovelWorkflowStageSilently({
        novelId: id,
        stage: "quality_repair",
        itemLabel: "章节流水线运行中",
        status: "running",
      });
      await queryClient.invalidateQueries({ queryKey: queryKeys.novels.pipelineJob(id, response.data?.id ?? "none") });
    },
  });

  const reviewMutation = useMutation({
    mutationFn: () =>
      reviewNovelChapter(id, selectedChapterId, {
        provider: llm.provider,
        model: llm.model,
        temperature: 0.1,
      }),
    onSuccess: async (response) => {
      setReviewResult(response.data ?? null);
      setPipelineMessage(authorFeedback("chapterReviewed"));
      await syncNovelWorkflowStageSilently({
        novelId: id,
        stage: "quality_repair",
        itemLabel: "章节审校已完成",
        status: "waiting_approval",
      });
      await queryClient.invalidateQueries({ queryKey: queryKeys.novels.qualityReport(id) });
    },
  });

  const hookMutation = useMutation({
    mutationFn: () =>
      generateChapterHook(id, {
        chapterId: selectedChapterId || undefined,
        provider: llm.provider,
        model: llm.model,
        temperature: llm.temperature,
      }),
    onSuccess: async () => {
      setPipelineMessage(authorFeedback("hookReady"));
      await syncNovelWorkflowStageSilently({
        novelId: id,
        stage: "chapter_execution",
        itemLabel: "章节钩子已生成",
        chapterId: selectedChapterId || undefined,
        status: "waiting_approval",
      });
      await invalidateNovelDetail();
    },
  });

  return {
    saveBasicMutation,
    saveOutlineMutation,
    saveStructuredMutation,
    optimizeOutlineMutation,
    optimizeStructuredMutation,
    syncStructuredChaptersMutation,
    createChapterMutation,
    deleteManualChapterMutation,
    runPipelineMutation,
    reviewMutation,
    hookMutation,
  };
}
