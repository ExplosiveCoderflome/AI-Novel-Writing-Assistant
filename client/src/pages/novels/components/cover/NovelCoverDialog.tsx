import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useEffect, useMemo, useRef, useState } from "react";
import { DEFAULT_NOVEL_COVER_NEGATIVE_PROMPT, DEFAULT_NOVEL_COVER_STYLE_PRESET, buildNovelCoverImagePrompt, buildNovelCoverNegativePrompt } from "@ai-novel/shared/imagePrompt";
import {
  DEFAULT_NOVEL_COVER_IMAGE_COUNT,
  DEFAULT_NOVEL_COVER_IMAGE_SIZE,
  type ImageAsset,
} from "@ai-novel/shared/types/image";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy } from "lucide-react";
import { Link } from "react-router-dom";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import {
  deleteImageAsset,
  generateNovelCover,
  getImageTask,
  listImageAssets,
  optimizeNovelCoverPrompt,
  resolveImageAssetUrl,
  setPrimaryImageAsset,
  type GenerateNovelCoverPayload,
  type ImagePromptOutputLanguage,
  type NovelCoverPromptMode,
} from "@/api/images";
import { queryKeys } from "@/api/queryKeys";
import { getAPIKeySettings } from "@/api/settings";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import type { StoryWorldSliceView } from "@ai-novel/shared/types/storyWorldSlice";
import type { NovelBasicFormState } from "../../novelBasicInfo.shared";
import { copyCoverLocalPath, normalizeCoverLocalPath } from "./coverPathClipboard";
import {
  buildNovelCoverDraftContext,
  buildNovelCoverDraftSourcePrompt,
  type BuildNovelCoverDraftInput,
} from "./novelCoverDraft";
import SelectControl from "@/components/common/SelectControl";
import { TaskRecordActions } from "@/components/taskQueue/TaskRecordActions";

const IMAGE_STATUS_TEXT: Record<string, string> = {
  get queued(){return uiI18n.t("presentation.queued", {ns: "novelCover"});},
  get running(){return uiI18n.t("presentation.generating", {ns: "novelCover"});},
  get succeeded(){return uiI18n.t("presentation.generationSucceeded", {ns: "novelCover"});},
  get failed(){return uiI18n.t("presentation.generationFailed", {ns: "novelCover"});},
  get cancelled(){return uiI18n.t("presentation.cancelled", {ns: "novelCover"});},
};

type DirectPromptSource = "optimized" | "manual";
type CoverSize = NonNullable<GenerateNovelCoverPayload["size"]>;

interface GenreOption {
  id: string;
  label: string;
  path: string;
}

interface StoryModeOption {
  id: string;
  name: string;
  label: string;
  path: string;
}

interface WorldOption {
  id: string;
  name: string;
}

interface NovelCoverDialogProps {
  open: boolean;
  novelId: string;
  basicForm: NovelBasicFormState;
  genreOptions: GenreOption[];
  storyModeOptions: StoryModeOption[];
  worldOptions: WorldOption[];
  worldSliceView?: StoryWorldSliceView | null;
  onOpenChange: (open: boolean) => void;
}

function getErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

export function NovelCoverDialog(props: NovelCoverDialogProps) {
  useUiTranslation("novelCover");
  const queryClient = useQueryClient();
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [copiedAssetId, setCopiedAssetId] = useState<string | null>(null);
  const copyResetTimerRef = useRef<number | null>(null);
  const [sourcePrompt, setSourcePrompt] = useState("");
  const [promptMode, setPromptMode] = useState<NovelCoverPromptMode>("novel_cover_chain");
  const [directPrompt, setDirectPrompt] = useState("");
  const [directPromptSource, setDirectPromptSource] = useState<DirectPromptSource | null>(null);
  const [optimizedPromptLanguage, setOptimizedPromptLanguage] = useState<ImagePromptOutputLanguage>("zh");
  const [imageForm, setImageForm] = useState({
    stylePreset: DEFAULT_NOVEL_COVER_STYLE_PRESET,
    negativePrompt: DEFAULT_NOVEL_COVER_NEGATIVE_PROMPT,
    provider: "" as LLMProvider,
    size: DEFAULT_NOVEL_COVER_IMAGE_SIZE as CoverSize,
    count: DEFAULT_NOVEL_COVER_IMAGE_COUNT,
  });

  const draftInput = useMemo<BuildNovelCoverDraftInput>(() => ({
    basicForm: props.basicForm,
    genreOptions: props.genreOptions,
    storyModeOptions: props.storyModeOptions,
    worldOptions: props.worldOptions,
    worldSliceView: props.worldSliceView,
  }), [
    props.basicForm,
    props.genreOptions,
    props.storyModeOptions,
    props.worldOptions,
    props.worldSliceView,
  ]);

  const promptContext = useMemo(
    () => buildNovelCoverDraftContext(draftInput),
    [draftInput],
  );

  const apiKeySettingsQuery = useQuery({
    queryKey: queryKeys.settings.apiKeys,
    queryFn: getAPIKeySettings,
    enabled: props.open,
  });

  const imageProviderOptions = useMemo(
    () => (apiKeySettingsQuery.data?.data ?? [])
      .filter((item) => item.isActive && item.isConfigured && item.supportsImageGeneration && item.currentImageModel)
      .map((item) => ({
        provider: item.provider,
        name: item.name,
        imageModel: item.currentImageModel ?? "",
      })),
    [apiKeySettingsQuery.data?.data],
  );

  const assetsQuery = useQuery({
    queryKey: queryKeys.images.assets("novel_cover", props.novelId),
    queryFn: () => listImageAssets({
      sceneType: "novel_cover",
      sceneId: props.novelId,
    }),
    enabled: props.open,
    staleTime: 30_000,
  });

  const assets = assetsQuery.data?.data ?? [];

  useEffect(() => {
    if (!props.open) {
      setCopiedAssetId(null);
      if (copyResetTimerRef.current !== null) {
        window.clearTimeout(copyResetTimerRef.current);
        copyResetTimerRef.current = null;
      }
      return;
    }
    setActiveTaskId(null);
    setSourcePrompt(buildNovelCoverDraftSourcePrompt(draftInput));
    setPromptMode("novel_cover_chain");
    setDirectPrompt("");
    setDirectPromptSource(null);
    setOptimizedPromptLanguage("zh");
    setImageForm((prev) => ({
      ...prev,
      negativePrompt: buildNovelCoverNegativePrompt(DEFAULT_NOVEL_COVER_NEGATIVE_PROMPT, promptContext.penName),
    }));
  }, [draftInput, props.open, promptContext.penName]);

  useEffect(() => {
    if (!props.open) {
      return;
    }
    if (imageProviderOptions.length === 0) {
      if (imageForm.provider) {
        setImageForm((prev) => ({ ...prev, provider: "" }));
      }
      return;
    }
    const currentStillAvailable = imageProviderOptions.some((item) => item.provider === imageForm.provider);
    if (!currentStillAvailable) {
      setImageForm((prev) => ({
        ...prev,
        provider: imageProviderOptions[0]?.provider ?? "",
      }));
    }
  }, [imageForm.provider, imageProviderOptions, props.open]);

  const originalPromptPreview = useMemo(
    () => buildNovelCoverImagePrompt({
      prompt: sourcePrompt,
      stylePreset: imageForm.stylePreset,
      novel: promptContext,
    }).trim(),
    [imageForm.stylePreset, promptContext, sourcePrompt],
  );

  const finalPromptPreview = promptMode === "direct"
    ? directPrompt
    : originalPromptPreview;
  const hasDirectPrompt = directPrompt.trim().length > 0;

  const currentSendModeLabel = promptMode === "direct"
    ? (directPromptSource === "optimized" ? uiI18n.t("presentation.aiRefinedPrompt", {ns: "novelCover"}) : uiI18n.t("presentation.manuallyEditedPrompt", {ns: "novelCover"}))
    : uiI18n.t("presentation.originalPrompt", {ns: "novelCover"});
  const currentSendModeClass = promptMode === "direct"
    ? (directPromptSource === "optimized"
      ? "rounded-full bg-emerald-50 px-3 py-1 text-emerald-700"
      : "rounded-full bg-amber-50 px-3 py-1 text-amber-700")
    : "rounded-full bg-slate-100 px-3 py-1 text-slate-700";

  const activateDirectPrompt = (value: string, source: DirectPromptSource) => {
    setDirectPrompt(value);
    setPromptMode("direct");
    setDirectPromptSource(source);
  };

  const restoreOriginalChainPrompt = () => {
    setPromptMode("novel_cover_chain");
    setDirectPrompt("");
    setDirectPromptSource(null);
  };

  const updateSourcePrompt = (value: string) => {
    setSourcePrompt(value);
    if (directPromptSource === "optimized") {
      restoreOriginalChainPrompt();
    }
  };

  const updateStylePreset = (value: string) => {
    setImageForm((prev) => ({ ...prev, stylePreset: value }));
    if (directPromptSource === "optimized") {
      restoreOriginalChainPrompt();
    }
  };

  const activeTaskQuery = useQuery({
    queryKey: queryKeys.images.task(activeTaskId ?? "none"),
    queryFn: () => getImageTask(activeTaskId as string),
    enabled: Boolean(activeTaskId),
    refetchInterval: (query) => {
      const status = query.state.data?.data?.status;
      if (!status || status === "queued" || status === "running") {
        return 1500;
      }
      return false;
    },
  });

  useEffect(() => {
    const task = activeTaskQuery.data?.data;
    if (!task || !activeTaskId) {
      return;
    }
    if (task.status === "queued" || task.status === "running") {
      return;
    }
    void queryClient.invalidateQueries({
      queryKey: queryKeys.images.assets("novel_cover", task.novelId ?? props.novelId),
    });
    setActiveTaskId(null);
  }, [activeTaskId, activeTaskQuery.data, props.novelId, queryClient]);

  const optimizeMutation = useMutation({
    mutationFn: async () => optimizeNovelCoverPrompt({
      sceneType: "novel_cover",
      sceneId: props.novelId,
      sourcePrompt,
      stylePreset: imageForm.stylePreset,
      outputLanguage: optimizedPromptLanguage,
    }),
    onSuccess: (response) => {
      activateDirectPrompt(response.data?.prompt?.trim() ?? "", "optimized");
    },
  });

  const generateMutation = useMutation({
    mutationFn: async () => {
      if (!imageForm.provider) {
        throw new Error(uiI18n.t("presentation.configureAnImageGenerationProviderAndModelInSystem", {ns: "novelCover"}));
      }
      return generateNovelCover({
        sceneType: "novel_cover",
        sceneId: props.novelId,
        prompt: promptMode === "direct" ? directPrompt.trim() : sourcePrompt,
        promptMode,
        stylePreset: imageForm.stylePreset,
        negativePrompt: imageForm.negativePrompt,
        provider: imageForm.provider,
        size: imageForm.size,
        count: imageForm.count,
      });
    },
    onSuccess: (response) => {
      const taskId = response.data?.id;
      if (taskId) {
        setActiveTaskId(taskId);
      }
    },
  });

  const setPrimaryMutation = useMutation({
    mutationFn: (assetId: string) => setPrimaryImageAsset(assetId),
    onSuccess: async (response) => {
      const novelId = response.data?.novelId ?? props.novelId;
      await queryClient.invalidateQueries({
        queryKey: queryKeys.images.assets("novel_cover", novelId),
      });
    },
  });

  const deleteAssetMutation = useMutation({
    mutationFn: (assetId: string) => deleteImageAsset(assetId),
    onSuccess: async (response) => {
      const novelId = response.data?.novelId ?? props.novelId;
      await queryClient.invalidateQueries({
        queryKey: queryKeys.images.assets("novel_cover", novelId),
      });
    },
  });

  const activeTask = activeTaskQuery.data?.data;

  useEffect(() => () => {
    if (copyResetTimerRef.current !== null) {
      window.clearTimeout(copyResetTimerRef.current);
    }
  }, []);

  const handleCopyAssetPath = async (assetId: string, localPath: string) => {
    const copied = await copyCoverLocalPath(localPath);
    if (!copied) {
      toast.error(uiI18n.t("presentation.couldNotCopyCoverPath", { ns: "novelCover" }));
      return;
    }
    setCopiedAssetId(assetId);
    toast.success(uiI18n.t("presentation.coverPathCopied", { ns: "novelCover" }));
    if (copyResetTimerRef.current !== null) {
      window.clearTimeout(copyResetTimerRef.current);
    }
    copyResetTimerRef.current = window.setTimeout(() => {
      setCopiedAssetId(null);
      copyResetTimerRef.current = null;
    }, 1600);
  };

  const handleDeleteAsset = async (asset: ImageAsset) => {
    const confirmed = window.confirm(uiI18n.t("presentation.deleteThisCoverImageIfItIsTheMain", {ns: "novelCover"}));
    if (!confirmed) {
      return;
    }
    await deleteAssetMutation.mutateAsync(asset.id);
  };

  return (
    <Dialog
      open={props.open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          setActiveTaskId(null);
        }
        props.onOpenChange(nextOpen);
      }}
    >
      <DialogContent className="flex max-h-[92vh] w-[96vw] max-w-[1120px] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white p-0">
        <DialogHeader className="shrink-0 border-b border-slate-200 px-6 pb-4 pt-5">
          <DialogTitle className="text-[22px] font-semibold tracking-tight text-slate-900"><UiText namespace="novelCover" messageKey="generateNovelCoverArtwork" values={{value1: (promptContext.title ? `：${promptContext.title}` : "")}} /></DialogTitle>
        </DialogHeader>

        <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
          {imageProviderOptions.length === 0 ? (
            <section className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              <div className="font-medium">{uiI18n.t("notReadyToGenerate", {ns: "novelCover"})}</div>
              <div className="mt-1 leading-6">
                {uiI18n.t("noImageModelIsConfiguredOpen", {ns: "novelCover"})}{" "}
                <Link className="font-medium underline underline-offset-2" to="/settings">{uiI18n.t("systemSettings", {ns: "novelCover"})}</Link>
                {" "}
                {uiI18n.t("toAddAnImageProviderAndModelThenReturn", {ns: "novelCover"})}</div>
            </section>
          ) : null}

          <section className="space-y-2 rounded-2xl border border-slate-200 bg-slate-50/65 p-4">
            <div className="space-y-1">
              <div className="text-sm font-semibold text-slate-900">{uiI18n.t("novelBriefAiRefinementInput", {ns: "novelCover"})}</div>
              <div className="text-xs leading-5 text-slate-500">{uiI18n.t("reviewTheCoverBriefPreparedFromTheNovelS", {ns: "novelCover"})}</div>
            </div>
            <textarea
              className="min-h-[190px] max-h-[34vh] w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm leading-7 text-slate-900 shadow-sm outline-none transition focus:border-slate-400 focus:ring-2 focus:ring-slate-200"
              placeholder={uiI18n.t("describeTheMainImageYouWantThisNovelS", {ns: "novelCover"})}
              value={sourcePrompt}
              onChange={(event) => updateSourcePrompt(event.target.value)}
            />
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
              <div className="space-y-2">
                <div className="text-xs font-medium uppercase tracking-[0.14em] text-slate-400">{uiI18n.t("optimizeOutputLanguage", {ns: "novelCover"})}</div>
                <div className="inline-flex w-full rounded-xl border border-slate-200 bg-slate-50 p-1 sm:w-auto">
                  <Button
                    type="button"
                    variant={optimizedPromptLanguage === "zh" ? "default" : "ghost"}
                    size="sm"
                    className="min-w-[92px] flex-1 rounded-lg sm:flex-none"
                    onClick={() => setOptimizedPromptLanguage("zh")}
                  >{uiI18n.t("chinese", {ns: "novelCover"})}</Button>
                  <Button
                    type="button"
                    variant={optimizedPromptLanguage === "en" ? "default" : "ghost"}
                    size="sm"
                    className="min-w-[92px] flex-1 rounded-lg sm:flex-none"
                    onClick={() => setOptimizedPromptLanguage("en")}
                  >
                    English
                  </Button>
                </div>
              </div>

              <div className="flex min-w-0 flex-col gap-3 xl:items-end">
                <div className="flex flex-wrap items-center gap-2 xl:flex-nowrap">
                  <Button
                    type="button"
                    variant="outline"
                    className="whitespace-nowrap rounded-xl border-slate-300 bg-white px-4"
                    onClick={() => optimizeMutation.mutate()}
                    disabled={optimizeMutation.isPending || !sourcePrompt.trim()}
                  >
                    {optimizeMutation.isPending ? uiI18n.t("optimizing", {ns: "novelCover"}) : uiI18n.t("aiOptimizePrompt", {ns: "novelCover"})}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    className="whitespace-nowrap rounded-xl px-4 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                    onClick={restoreOriginalChainPrompt}
                    disabled={promptMode !== "direct" && !hasDirectPrompt}
                  >{uiI18n.t("restoreOriginalPipeline", {ns: "novelCover"})}</Button>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-sm xl:justify-end">
                  <span className="text-slate-500">{uiI18n.t("currentSendMode", {ns: "novelCover"})}</span>
                  <span className={currentSendModeClass}>{currentSendModeLabel}</span>
                </div>
              </div>
            </div>
          </section>

          <section className="space-y-2 rounded-2xl border border-slate-200 bg-slate-50/55 p-4">
            <div className="space-y-1">
              <div className="text-sm font-semibold text-slate-900">{uiI18n.t("finalPromptPreview", {ns: "novelCover"})}</div>
              <div className="text-xs leading-5 text-slate-500">{uiI18n.t("reviewThePromptSentToTheImageModelEdit", {ns: "novelCover"})}</div>
            </div>
            <div className="text-xs leading-5 text-slate-500">
              {promptContext.penName
                ? uiI18n.t("authorPenNameOnThisCover", {ns: "novelCover", penName: uiTextValue((promptContext.penName), "template")})
                : uiI18n.t("noPenNameIsSetSoTheCoverWill", {ns: "novelCover"})}
            </div>
            <textarea
              className="min-h-[240px] max-h-[40vh] w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm leading-7 text-slate-900 shadow-sm outline-none transition focus:border-slate-400 focus:ring-2 focus:ring-slate-200"
              value={finalPromptPreview}
              onChange={(event) => {
                activateDirectPrompt(event.target.value, "manual");
              }}
            />
          </section>

          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            <input
              className="rounded-xl border border-slate-200 bg-white p-3 text-sm shadow-sm outline-none transition focus:border-slate-400 focus:ring-2 focus:ring-slate-200 xl:col-span-2"
              placeholder={uiI18n.t("stylePresetEGDistinctiveCinematicIllustration", {ns: "novelCover"})}
              value={imageForm.stylePreset}
              onChange={(event) => updateStylePreset(event.target.value)}
            />
            <input
              className="rounded-xl border border-slate-200 bg-white p-3 text-sm shadow-sm outline-none transition focus:border-slate-400 focus:ring-2 focus:ring-slate-200 xl:col-span-2"
              placeholder={uiI18n.t("negativePromptEGTextWatermarksLowResolutionDistorted", {ns: "novelCover"})}
              value={imageForm.negativePrompt}
              onChange={(event) => setImageForm((prev) => ({ ...prev, negativePrompt: event.target.value }))}
            />

            <label className="space-y-1 text-sm">
              <div className="text-xs font-medium uppercase tracking-[0.14em] text-slate-400">{uiI18n.t("modelProviderLabel", {ns: "novelCover"})}</div>
              <SelectControl
                className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm shadow-sm outline-none transition focus:border-slate-400 focus:ring-2 focus:ring-slate-200"
                value={imageForm.provider}
                disabled={imageProviderOptions.length === 0}
                onChange={(event) =>
                  setImageForm((prev) => ({
                    ...prev,
                    provider: event.target.value as LLMProvider,
                  }))}
              >
                {imageProviderOptions.length === 0 ? (
                  <option value="">{uiI18n.t("configureImageModelFirst", {ns: "novelCover"})}</option>
                ) : null}
                {imageProviderOptions.map((item) => (
                  <option key={item.provider} value={item.provider}>
                    {item.name} · {item.imageModel}
                  </option>
                ))}
              </SelectControl>
            </label>

            <label className="space-y-1 text-sm">
              <div className="text-xs font-medium uppercase tracking-[0.14em] text-slate-400">{uiI18n.t("size", {ns: "novelCover"})}</div>
              <SelectControl
                className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm shadow-sm outline-none transition focus:border-slate-400 focus:ring-2 focus:ring-slate-200"
                value={imageForm.size}
                onChange={(event) =>
                  setImageForm((prev) => ({
                    ...prev,
                    size: event.target.value as CoverSize,
                  }))}
              >
                <option value="1024x1536">{uiI18n.t("recommendedPortrait", {ns: "novelCover"})}</option>
                <option value="1024x1024">1024x1024</option>
                <option value="1536x1024">1536x1024</option>
              </SelectControl>
            </label>

            <label className="space-y-1 text-sm">
              <div className="text-xs font-medium uppercase tracking-[0.14em] text-slate-400">{uiI18n.t("imageCount", {ns: "novelCover"})}</div>
              <SelectControl
                className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm shadow-sm outline-none transition focus:border-slate-400 focus:ring-2 focus:ring-slate-200"
                value={String(imageForm.count)}
                onChange={(event) =>
                  setImageForm((prev) => ({
                    ...prev,
                    count: Number(event.target.value),
                  }))}
              >
                <option value="1">{uiI18n.t("oneImage", {ns: "novelCover"})}</option>
                <option value="2">{uiI18n.t("twoImages", {ns: "novelCover"})}</option>
                <option value="3">{uiI18n.t("threeImages", {ns: "novelCover"})}</option>
                <option value="4">{uiI18n.t("fourImages", {ns: "novelCover"})}</option>
              </SelectControl>
            </label>

            <div className="flex items-end">
              <Button
                className="h-11 w-full rounded-xl px-6"
                onClick={() => generateMutation.mutate()}
                disabled={
                  generateMutation.isPending
                  || !finalPromptPreview.trim()
                  || !imageForm.provider
                  || Boolean(activeTaskId)
                }
              >
                {generateMutation.isPending ? uiI18n.t("submittingTask", {ns: "novelCover"}) : uiI18n.t("startGeneration", {ns: "novelCover"})}
              </Button>
            </div>
          </div>

          {optimizeMutation.isError ? (
            <div className="rounded-2xl border border-destructive/20 bg-destructive/5 px-4 py-3 text-sm text-destructive">
              {getErrorMessage(optimizeMutation.error, uiI18n.t("presentation.aiRefinementFailedTryAgainLater", {ns: "novelCover"}))}
            </div>
          ) : null}

          {generateMutation.isError ? (
            <div className="rounded-2xl border border-destructive/20 bg-destructive/5 px-4 py-3 text-sm text-destructive">
              {getErrorMessage(generateMutation.error, uiI18n.t("presentation.couldNotSubmitTheImageTaskTryAgainLater", {ns: "novelCover"}))}
            </div>
          ) : null}

          {activeTask ? (
            <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm">
              <div><UiText namespace="novelCover" messageKey="currentTaskStatus" values={{value1: (IMAGE_STATUS_TEXT[activeTask.status] ?? activeTask.status)}} /></div>
              <TaskRecordActions kind="image_generation" id={activeTask.id} status={activeTask.status} title={uiI18n.t("coverGeneration", {ns: "novelCover"})} allowStop allowDelete={false} />
              {activeTask.error ? (
                <div className="mt-1 text-xs text-destructive">{activeTask.error}</div>
              ) : null}
            </div>
          ) : null}

          <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="text-sm font-semibold text-slate-900">{uiI18n.t("coverGallery", {ns: "novelCover"})}</div>
                <div className="text-xs leading-5 text-slate-500">{uiI18n.t("successfulImagesAppearHereAutomaticallyIfNoMainCover", {ns: "novelCover"})}</div>
              </div>
            </div>

            {assetsQuery.isLoading ? (
              <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 py-8 text-sm text-slate-500">{uiI18n.t("loadingCoverImages", {ns: "novelCover"})}</div>
            ) : null}

            {!assetsQuery.isLoading && assets.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 py-8 text-sm text-slate-500">{uiI18n.t("submitACoverGenerationTaskSuccessfulImagesWillAppear", {ns: "novelCover"})}</div>
            ) : null}

            {assets.length > 0 ? (
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {assets.map((asset) => {
                  const localPath = normalizeCoverLocalPath(asset.localPath);
                  const isCopied = copiedAssetId === asset.id;
                  return (
                  <div key={asset.id} className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/60 p-3">
                    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                      <div className="aspect-[2/3] w-full">
                        <img
                          src={resolveImageAssetUrl(asset.url)}
                          alt={uiI18n.t("coverCandidateFor", {ns: "novelCover", value1: uiTextValue((promptContext.title || uiI18n.t("contextNovel", {ns: "novelCover"})), "template")})}
                          className="h-full w-full object-cover"
                          loading="lazy"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <span className={asset.isPrimary
                        ? "rounded-full bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700"
                        : "rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-700"}
                      >
                        {asset.isPrimary ? uiI18n.t("currentMainCover", {ns: "novelCover"}) : uiI18n.t("candidateImage", {ns: "novelCover"})}
                      </span>
                      <span className="text-xs text-slate-500">
                        {asset.width && asset.height ? `${asset.width} x ${asset.height}` : uiI18n.t("sizeNotSpecified", {ns: "novelCover"})}
                      </span>
                    </div>

                    {localPath ? (
                      <div className="text-[11px] leading-5 text-slate-500 break-all"><UiText namespace="novelCover" messageKey="localPathValue" values={{localPath}} /></div>
                    ) : null}

                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={asset.isPrimary || setPrimaryMutation.isPending || deleteAssetMutation.variables === asset.id}
                        onClick={() => setPrimaryMutation.mutate(asset.id)}
                      >
                        {asset.isPrimary ? uiI18n.t("currentMainCover", {ns: "novelCover"}) : uiI18n.t("setAsCurrentCover", {ns: "novelCover"})}
                      </Button>
                      {localPath ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            void handleCopyAssetPath(asset.id, localPath);
                          }}
                        >
                          {isCopied ? <Check className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />}
                          {isCopied ? uiI18n.t("copiedPath", { ns: "novelCover" }) : uiI18n.t("copyPath", { ns: "novelCover" })}
                        </Button>
                      ) : null}
                      <Button
                        type="button"
                        size="sm"
                        variant="destructive"
                        disabled={deleteAssetMutation.variables === asset.id}
                        onClick={() => {
                          void handleDeleteAsset(asset).catch((error) => {
                            window.alert(getErrorMessage(error, uiI18n.t("presentation.couldNotDeleteTheCoverTryAgainLater", {ns: "novelCover"})));
                          });
                        }}
                      >
                        {deleteAssetMutation.variables === asset.id ? uiI18n.t("deletingStatus", {ns: "novelCover"}) : uiI18n.t("delete", {ns: "novelCover"})}
                      </Button>
                    </div>
                  </div>
                  );
                })}
              </div>
            ) : null}
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
