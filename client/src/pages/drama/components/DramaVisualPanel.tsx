import { versionedAssetUrl } from "@/lib/constants";
import { dramaProjectLabel } from "../dramaDisplay";
import UiText from "@/components/i18n/LocalizedText";
import { formatNumber, getLocale, i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink, Film, ImageIcon, RefreshCw, Sparkles, Video } from "lucide-react";
import {
  estimateDramaEpisodeBatchJob,
  prepareDramaShotKeyframe,
  type DramaBatchCostBreakdown,
  type DramaBatchJob,
  type DramaBatchJobType,
  type DramaBatchProgress,
  type DramaEpisode,
  type DramaProjectDetail,
  type DramaShot,
  type DramaShotKeyframeData,
  type DramaStoryboard,
  type DramaVideoPrompt,
  type DramaVideoProvider,
} from "@/api/drama";
import type { ImageGenerationOverrides } from "@/api/comic";
import { getAPIKeySettings } from "@/api/settings";
import { ImageGenerationConfirmDialog } from "@/components/image/ImageGenerationConfirmDialog";
import { useImageGenerationFlow } from "@/components/image/useImageGenerationFlow";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import SelectControl from "@/components/common/SelectControl";

export function DramaVisualPanel(props: {
  project: DramaProjectDetail;
  selectedOrder: number | null;
  onSelectOrder: (order: number) => void;
  onStoryboard: (order: number) => void;
  onBatchJob: (order: number, input: { type: DramaBatchJobType; provider?: string; failedShotIds?: string[]; useCharacterRefImages?: boolean }) => void;
  onKeyframe: (shot: DramaShot, provider?: string, useCharacterRefImages?: boolean, overrides?: ImageGenerationOverrides) => Promise<unknown>;
  onVideoPrompt: (shot: DramaShot) => void;
  videoProviders: DramaVideoProvider[];
  selectedProvider: string;
  onSelectProvider: (provider: string) => void;
  onProviderTask: (prompt: DramaVideoPrompt, provider: string) => void;
  onRefreshProviderTask: (prompt: DramaVideoPrompt) => void;
  busy: boolean;
}) {
  useUiTranslation("drama");
  const episodes = props.project.episodes ?? [];
  const selectedEpisode: DramaEpisode | undefined = episodes.find((episode) => episode.order === props.selectedOrder) ?? episodes[0];
  const storyboards = selectedEpisode?.storyboards ?? [];
  const storyboard = storyboards[0] as DramaStoryboard | undefined;
  const videoPrompts = props.project.videoPrompts ?? [];
  const activeVideoPrompts = videoPrompts.filter(isActiveVideoPrompt);
  const promptsByShot = buildLatestPromptsByShot(activeVideoPrompts);
  const selectedBatchJobs = (props.project.batchJobs ?? []).filter((job) => job.episodeId === selectedEpisode?.id);
  const latestKeyframeBatch = selectedBatchJobs.find((job) => job.type === "keyframes");
  const latestVideoBatch = selectedBatchJobs.find((job) => job.type === "videos");
  const [selectedImageProvider, setSelectedImageProvider] = useState("");
  const [useCharacterRefImages, setUseCharacterRefImages] = useState(false);
  const keyframeFlow = useImageGenerationFlow();
  const apiKeyQuery = useQuery({
    queryKey: ["api-key-settings"],
    queryFn: getAPIKeySettings,
    staleTime: 60_000,
  });
  const imageProviders = useMemo(
    () =>
      (apiKeyQuery.data?.data ?? []).filter(
        (item) => item.isActive && item.isConfigured && item.supportsImageGeneration && item.currentImageModel,
      ),
    [apiKeyQuery.data?.data],
  );
  useEffect(() => {
    if (imageProviders.length > 0 && !selectedImageProvider) {
      setSelectedImageProvider(imageProviders[0]!.provider);
    }
  }, [imageProviders, selectedImageProvider]);
  const activeImageProvider = imageProviders.some((provider) => provider.provider === selectedImageProvider)
    ? selectedImageProvider
    : imageProviders[0]?.provider ?? "";
  const promptStats = {
    prompted: activeVideoPrompts.length,
    withTask: activeVideoPrompts.filter((prompt) => Boolean(prompt.providerTaskId)).length,
    queued: activeVideoPrompts.filter((prompt) => prompt.status === "queued" || prompt.status === "running").length,
    succeeded: activeVideoPrompts.filter((prompt) => prompt.status === "succeeded").length,
    failed: activeVideoPrompts.filter((prompt) => prompt.status === "failed").length,
    history: videoPrompts.length - activeVideoPrompts.length,
  };

  const startKeyframeGeneration = (shot: DramaShot) => {
    keyframeFlow.start({
      prepare: async () => {
        const result = await prepareDramaShotKeyframe(
          props.project.id,
          shot.id,
          activeImageProvider || undefined,
          useCharacterRefImages,
        );
        return result.data!;
      },
      generate: (overrides) => props.onKeyframe(shot, activeImageProvider || undefined, useCharacterRefImages, overrides),
    });
  };
  const hasStoryboardShots = Boolean(storyboard?.shots?.length);
  const keyframeBatchActive = isActiveBatch(latestKeyframeBatch);
  const videoBatchActive = isActiveBatch(latestVideoBatch);
  const keyframeEstimateQuery = useQuery({
    queryKey: [
      "drama",
      "batch-estimate",
      props.project.id,
      selectedEpisode?.order,
      "keyframes",
      activeImageProvider,
      useCharacterRefImages,
    ],
    queryFn: () => estimateDramaEpisodeBatchJob(props.project.id, selectedEpisode!.order, {
      type: "keyframes",
      provider: activeImageProvider || undefined,
      useCharacterRefImages,
    }),
    enabled: Boolean(selectedEpisode && hasStoryboardShots && activeImageProvider),
    staleTime: 30_000,
  });
  const videoEstimateQuery = useQuery({
    queryKey: [
      "drama",
      "batch-estimate",
      props.project.id,
      selectedEpisode?.order,
      "videos",
      props.selectedProvider,
    ],
    queryFn: () => estimateDramaEpisodeBatchJob(props.project.id, selectedEpisode!.order, {
      type: "videos",
      provider: props.selectedProvider,
    }),
    enabled: Boolean(selectedEpisode && hasStoryboardShots),
    staleTime: 30_000,
  });

  if (!selectedEpisode) {
    return <div className="rounded-md border border-dashed p-6 text-sm text-muted-foreground">{uiI18n.t("generateEpisodesFirst", {ns: "drama"})}</div>;
  }

  return (
    <div className="space-y-4">
      <ImageGenerationConfirmDialog {...keyframeFlow.dialogProps} />
      <div className="grid gap-3 md:grid-cols-6">
        <div className="rounded-md border p-3 text-sm">
          <div className="text-xs text-muted-foreground">{uiI18n.t("currentPrompts", {ns: "drama"})}</div>
          <div className="mt-1 text-lg font-semibold">{promptStats.prompted}</div>
        </div>
        <div className="rounded-md border p-3 text-sm">
          <div className="text-xs text-muted-foreground">{uiI18n.t("tasksCreated", {ns: "drama"})}</div>
          <div className="mt-1 text-lg font-semibold">{promptStats.withTask}</div>
        </div>
        <div className="rounded-md border p-3 text-sm">
          <div className="text-xs text-muted-foreground">{uiI18n.t("generating", {ns: "drama"})}</div>
          <div className="mt-1 text-lg font-semibold">{promptStats.queued}</div>
        </div>
        <div className="rounded-md border p-3 text-sm">
          <div className="text-xs text-muted-foreground">{uiI18n.t("completed", {ns: "drama"})}</div>
          <div className="mt-1 text-lg font-semibold">{promptStats.succeeded}</div>
        </div>
        <div className="rounded-md border p-3 text-sm">
          <div className="text-xs text-muted-foreground">{uiI18n.t("failed", {ns: "drama"})}</div>
          <div className="mt-1 text-lg font-semibold">{promptStats.failed}</div>
        </div>
        <div className="rounded-md border p-3 text-sm">
          <div className="text-xs text-muted-foreground">{uiI18n.t("historyVersions", {ns: "drama"})}</div>
          <div className="mt-1 text-lg font-semibold">{promptStats.history}</div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          <SelectControl
            className="h-10 rounded-md border bg-background px-3 text-sm"
            value={selectedEpisode.order}
            onChange={(event) => props.onSelectOrder(Number(event.target.value))}
          >
            {episodes.map((episode) => (
              <option key={episode.id} value={episode.order}><UiText namespace="drama" messageKey="episodeOrderTitleOption" values={{order: (episode.order), title: (episode.title)}} /></option>
            ))}
          </SelectControl>
          <SelectControl
            className="h-10 rounded-md border bg-background px-3 text-sm"
            value={props.selectedProvider}
            onChange={(event) => props.onSelectProvider(event.target.value)}
            aria-label={uiI18n.t("videoChannel", {ns: "drama"})}
          >
            {props.videoProviders.length > 0 ? props.videoProviders.map((provider) => (
              <option key={provider.provider} value={provider.provider}>{provider.label}</option>
            )) : (
              <option value={props.selectedProvider}>{props.selectedProvider}</option>
            )}
          </SelectControl>
          <SelectControl
            className="h-10 rounded-md border bg-background px-3 text-sm"
            value={activeImageProvider}
            disabled={imageProviders.length === 0}
            onChange={(event) => setSelectedImageProvider(event.target.value)}
            aria-label={uiI18n.t("firstFrameImageProvider", {ns: "drama"})}
          >
            {imageProviders.length > 0 ? imageProviders.map((provider) => (
              <option key={provider.provider} value={provider.provider}>
                {provider.name} · {provider.currentImageModel}
              </option>
            )) : (
              <option value="">{uiI18n.t("noImageProviderConfigured", {ns: "drama"})}</option>
            )}
          </SelectControl>
          <label className="flex h-10 cursor-pointer items-center gap-2 rounded-md border bg-background px-3 text-sm">
            <input
              type="checkbox"
              checked={useCharacterRefImages}
              onChange={(event) => setUseCharacterRefImages(event.target.checked)}
              className="h-4 w-4 accent-primary"
            />
            <span>{uiI18n.t("characterReferenceImages", {ns: "drama"})}</span>
          </label>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={props.busy || !selectedEpisode.content?.trim()} onClick={() => props.onStoryboard(selectedEpisode.order)}>
            <Film className="h-4 w-4" />
            {uiI18n.t("generateStoryboard", {ns: "drama"})}</Button>
          <Button
            type="button"
            variant="outline"
            disabled={props.busy || !hasStoryboardShots || imageProviders.length === 0 || keyframeBatchActive}
            onClick={() => props.onBatchJob(selectedEpisode.order, { type: "keyframes", provider: activeImageProvider || undefined, useCharacterRefImages })}
          >
            <ImageIcon className="h-4 w-4" />
            {uiI18n.t("generateEpisodeFirstFrames", {ns: "drama"})}</Button>
          <Button
            type="button"
            variant="outline"
            disabled={props.busy || !hasStoryboardShots || videoBatchActive}
            onClick={() => props.onBatchJob(selectedEpisode.order, { type: "videos", provider: props.selectedProvider })}
          >
            <Sparkles className="h-4 w-4" />
            {uiI18n.t("createEpisodeVideoTasks", {ns: "drama"})}</Button>
        </div>
      </div>
      {hasStoryboardShots ? (
        <div className="grid gap-3 md:grid-cols-2">
          <CostEstimate
            title={uiI18n.t("firstFrameEstimatedCost", {ns: "drama"})}
            cost={keyframeEstimateQuery.data?.data?.cost}
            loading={keyframeEstimateQuery.isFetching}
          />
          <CostEstimate
            title={uiI18n.t("videoEstimatedCost", {ns: "drama"})}
            cost={videoEstimateQuery.data?.data?.cost}
            loading={videoEstimateQuery.isFetching}
          />
        </div>
      ) : null}
      {latestKeyframeBatch || latestVideoBatch ? (
        <div className="grid gap-3 md:grid-cols-2">
          {latestKeyframeBatch ? (
            <BatchJobStatus
              job={latestKeyframeBatch}
              title={uiI18n.t("firstFrameBatchTasks", {ns: "drama"})}
              disabled={props.busy || imageProviders.length === 0}
              onRetry={(failedShotIds) => props.onBatchJob(selectedEpisode.order, {
                type: "keyframes",
                provider: activeImageProvider || undefined,
                failedShotIds,
              })}
            />
          ) : null}
          {latestVideoBatch ? (
            <BatchJobStatus
              job={latestVideoBatch}
              title={uiI18n.t("videoBatchTasks", {ns: "drama"})}
              disabled={props.busy}
              onRetry={(failedShotIds) => props.onBatchJob(selectedEpisode.order, {
                type: "videos",
                provider: props.selectedProvider,
                failedShotIds,
              })}
            />
          ) : null}
        </div>
      ) : null}
      {props.videoProviders.length > 0 ? (
        <div className="rounded-md border border-dashed p-3 text-sm text-muted-foreground"><UiText namespace="drama" messageKey="currentVideoChannel" values={{value1: (props.videoProviders.find((provider) => provider.provider === props.selectedProvider)?.description || props.selectedProvider)}} /></div>
      ) : null}
      {!storyboard ? (
        <div className="rounded-md border border-dashed p-6 text-sm text-muted-foreground">{uiI18n.t("noStoryboardForEpisode", {ns: "drama"})}</div>
      ) : (
        <Card className="rounded-lg">
          <CardHeader>
            <CardTitle className="text-lg">{uiI18n.t("storyboard", {ns: "drama"})}</CardTitle>
            <CardDescription>{storyboard.summary || uiI18n.t("shotSequenceGenerated", {ns: "drama"})}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {(storyboard.shots ?? []).map((shot) => {
              const prompt = promptsByShot.get(shot.id);
              const keyframe = parseKeyframe(shot.keyframeData);
              return (
                <div key={shot.id} className="rounded-lg border p-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="font-medium"><UiText namespace="drama" messageKey="shotSizeSummary" values={{order: (shot.order), value2: (shot.shotSize || uiI18n.t("shotSizePending", {ns: "drama"}))}} /></div>
                      <div className="text-sm text-muted-foreground">{shot.action}</div>
                      <div className="flex flex-wrap gap-2">
                        {keyframe.status === "done" ? <Badge variant="outline"><UiText namespace="drama" messageKey="firstFrameVersion" values={{value1: (keyframe.version ?? 1)}} /></Badge> : null}
                        {keyframe.history?.length ? <Badge variant="secondary"><UiText namespace="drama" messageKey="firstFrameHistoryCount" values={{length: (keyframe.history.length)}} /></Badge> : null}
                        {prompt ? <Badge variant="outline"><UiText namespace="drama" messageKey="promptVersion" values={{value1: (prompt.version ?? 1)}} /></Badge> : null}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        type="button"
                        variant={keyframe.status === "done" ? "outline" : "default"}
                        disabled={props.busy || keyframeFlow.dialogProps.loading || keyframeFlow.dialogProps.submitting || imageProviders.length === 0 || keyframe.status === "generating"}
                        onClick={() => startKeyframeGeneration(shot)}
                      >
                        <ImageIcon className="h-4 w-4" />
                        {keyframe.status === "done" ? uiI18n.t("regenerateFirstFrame", {ns: "drama"}) : uiI18n.t("generateFirstFrame", {ns: "drama"})}
                      </Button>
                      <Button size="sm" type="button" variant="outline" disabled={props.busy} onClick={() => props.onVideoPrompt(shot)}>
                        <Video className="h-4 w-4" />
                        {uiI18n.t("videoPrompt", {ns: "drama"})}</Button>
                      {prompt ? (
                        <>
                          <Button size="sm" type="button" disabled={props.busy || Boolean(prompt.providerTaskId)} onClick={() => props.onProviderTask(prompt, props.selectedProvider)}>
                            <Sparkles className="h-4 w-4" />
                            {prompt.providerTaskId ? uiI18n.t("taskCreated", {ns: "drama"}) : uiI18n.t("createVideoTask", {ns: "drama"})}
                          </Button>
                          {prompt.providerTaskId ? (
                            <Button size="sm" type="button" variant="outline" disabled={props.busy} onClick={() => props.onRefreshProviderTask(prompt)}>
                              <RefreshCw className="h-4 w-4" />
                              {uiI18n.t("refreshStatus", {ns: "drama"})}</Button>
                          ) : null}
                        </>
                      ) : null}
                    </div>
                  </div>
                  <KeyframePreview shot={shot} keyframe={keyframe} />
                  {prompt ? (
                    <VideoPromptDetails prompt={prompt} />
                  ) : null}
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}

      {videoPrompts.length > 0 ? (
        <Card className="rounded-lg">
          <CardHeader>
            <CardTitle className="text-lg">{uiI18n.t("videoTasks", {ns: "drama"})}</CardTitle>
            <CardDescription>{uiI18n.t("videoTasksDescription", {ns: "drama"})}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {videoPrompts.map((prompt) => (
              <div key={prompt.id} className="rounded-lg border p-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <Badge variant="secondary">{prompt.provider}</Badge>
                      <Badge variant="outline">v{prompt.version ?? 1}</Badge>
                      <Badge variant={prompt.status === "failed" ? "destructive" : "outline"}>{dramaProjectLabel("videoStatus", prompt.status)}</Badge>
                      {!isActiveVideoPrompt(prompt) ? <Badge variant="secondary">{uiI18n.t("historyVersions", {ns: "drama"})}</Badge> : null}
                      {prompt.providerTaskId ? <span className="text-muted-foreground"><UiText namespace="drama" messageKey="taskId" values={{providerTaskId: (prompt.providerTaskId)}} /></span> : null}
                    </div>
                    <p className="line-clamp-2 text-sm text-muted-foreground">{prompt.prompt}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {!prompt.providerTaskId ? (
                      <Button size="sm" type="button" disabled={props.busy || !isActiveVideoPrompt(prompt)} onClick={() => props.onProviderTask(prompt, props.selectedProvider)}>
                        <Sparkles className="h-4 w-4" />
                        {uiI18n.t("createTask", {ns: "drama"})}</Button>
                    ) : (
                      <Button size="sm" type="button" variant="outline" disabled={props.busy} onClick={() => props.onRefreshProviderTask(prompt)}>
                        <RefreshCw className="h-4 w-4" />
                        {uiI18n.t("refreshStatus", {ns: "drama"})}</Button>
                    )}
                  </div>
                </div>
                <VideoPromptDetails prompt={prompt} compact />
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

function safeJson<T>(input: string | null | undefined, fallback: T): T {
  if (!input) {
    return fallback;
  }
  try {
    return JSON.parse(input) as T;
  } catch {
    return fallback;
  }
}

function parseKeyframe(raw: string | null | undefined): DramaShotKeyframeData {
  return safeJson<DramaShotKeyframeData>(raw, { status: "idle" });
}

function parseBatchProgress(raw: string | null | undefined): DramaBatchProgress {
  return safeJson<DramaBatchProgress>(raw, {
    total: 0,
    done: 0,
    failed: 0,
    skipped: 0,
    failedShotIds: [],
    errors: [],
  });
}

function isActiveVideoPrompt(prompt: DramaVideoPrompt): boolean {
  return prompt.status !== "superseded";
}

function buildLatestPromptsByShot(prompts: DramaVideoPrompt[]): Map<string, DramaVideoPrompt> {
  const result = new Map<string, DramaVideoPrompt>();
  for (const prompt of prompts) {
    if (prompt.shotId && !result.has(prompt.shotId)) {
      result.set(prompt.shotId, prompt);
    }
  }
  return result;
}

function isActiveBatch(job: DramaBatchJob | undefined): boolean {
  return job?.status === "pending" || job?.status === "running";
}

function BatchJobStatus(props: {
  job: DramaBatchJob;
  title: string;
  disabled: boolean;
  onRetry: (failedShotIds: string[]) => void;
}) {
  useUiTranslation("drama");
  const progress = parseBatchProgress(props.job.progress);
  const total = Math.max(0, progress.total ?? 0);
  const done = Math.max(0, progress.done ?? 0);
  const percent = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
  const failedShotIds = progress.failedShotIds ?? [];
  return (
    <div className="rounded-md border p-3 text-sm">
      <div className="flex items-center justify-between gap-3">
        <div className="font-medium">{props.title}</div>
        <Badge variant={props.job.status === "failed" ? "destructive" : "outline"}>{dramaProjectLabel("batchStatus", props.job.status)}</Badge>
      </div>
      <div className="mt-3 h-2 overflow-hidden rounded bg-muted">
        <div className="h-full bg-primary" style={{ width: `${percent}%` }} />
      </div>
      <div className="mt-2 flex flex-wrap gap-3 text-xs text-muted-foreground">
        <span>{done}/{total}</span>
        {progress.skipped ? <span><UiText namespace="drama" messageKey="skippedCount" values={{skipped: (progress.skipped)}} /></span> : null}
        {progress.failed ? <span><UiText namespace="drama" messageKey="failedCount" values={{failed: (progress.failed)}} /></span> : null}
        {progress.provider ? <span><UiText namespace="drama" messageKey="channelLabel" values={{provider: (progress.provider)}} /></span> : null}
        {progress.cost ? <span><UiText namespace="drama" messageKey="estimatedLabel" values={{value1: (formatCost(progress.cost, progress.cost.estimated))}} /></span> : null}
        {progress.cost ? <span><UiText namespace="drama" messageKey="actualLabel" values={{value1: (formatCost(progress.cost, progress.cost.actual))}} /></span> : null}
      </div>
      {failedShotIds.length > 0 ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-xs text-destructive"><UiText namespace="drama" messageKey="failedShotsLabel" values={{value1: (failedShotIds.join("、"))}} /></span>
          <Button
            size="sm"
            type="button"
            variant="outline"
            disabled={props.disabled || isActiveBatch(props.job)}
            onClick={() => props.onRetry(failedShotIds)}
          >
            <RefreshCw className="h-4 w-4" />
            {uiI18n.t("retryFailedShots", {ns: "drama"})}</Button>
        </div>
      ) : null}
    </div>
  );
}

function KeyframePreview({ shot, keyframe }: { shot: DramaShot; keyframe: DramaShotKeyframeData }) {
  useUiTranslation("drama");
  const hasImage = keyframe.status === "done" && keyframe.url;
  return (
    <div className="mt-3 space-y-3">
      <div className="grid gap-3 md:grid-cols-[160px_1fr]">
        {hasImage ? (
          <a href={keyframe.url ? versionedAssetUrl(keyframe.url, keyframe.generatedAt ?? keyframe.version) : undefined} target="_blank" rel="noreferrer" className="block">
            <img
              src={keyframe.url ? versionedAssetUrl(keyframe.url, keyframe.generatedAt ?? keyframe.version) : undefined}
              alt={uiI18n.t("shotFirstFrameImage", {ns: "drama", order: uiTextValue((shot.order), "template")})}
              className="h-56 w-full rounded-md border object-cover md:h-40"
            />
          </a>
        ) : (
          <div className="flex h-40 w-full items-center justify-center rounded-md border border-dashed bg-muted text-xs text-muted-foreground">
            {keyframe.status === "generating" ? uiI18n.t("firstFrameGenerating", {ns: "drama"}) : keyframe.status === "error" ? uiI18n.t("firstFrameGenerationFailed", {ns: "drama"}) : uiI18n.t("firstFrameNotGenerated", {ns: "drama"})}
          </div>
        )}
        <div className="rounded-md border bg-muted/20 p-3 text-xs leading-5 text-muted-foreground">
          <div className="mb-1 flex flex-wrap items-center gap-2 font-medium text-foreground">
            <span>{uiI18n.t("shotVisual", {ns: "drama"})}</span>
            {keyframe.status === "done" ? <Badge variant="outline">v{keyframe.version ?? 1}</Badge> : null}
          </div>
          <div>{shot.visualPrompt || shot.action}</div>
          {shot.location ? <div className="mt-1"><UiText namespace="drama" messageKey="locationLabel" values={{location: (shot.location)}} /></div> : null}
          {keyframe.provider ? <div className="mt-1"><UiText namespace="drama" messageKey="firstFrameChannel" values={{provider: (keyframe.provider)}} /></div> : null}
          {keyframe.status === "error" && keyframe.error ? (
            <div className="mt-2 text-destructive">{keyframe.error}</div>
          ) : null}
        </div>
      </div>
      <KeyframeHistory history={keyframe.history ?? []} />
    </div>
  );
}

function formatLocalTime(value: string | undefined): string {
  if (!value) {
    return "";
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString(getLocale());
}

function KeyframeHistory({ history }: { history: NonNullable<DramaShotKeyframeData["history"]> }) {
  useUiTranslation("drama");
  if (!history.length) {
    return null;
  }
  const items = [...history].sort((left, right) => right.version - left.version);
  return (
    <div className="rounded-md border border-dashed p-3 text-xs">
      <div className="mb-2 font-medium">{uiI18n.t("firstFrameHistoryVersions", {ns: "drama"})}</div>
      <div className="flex flex-wrap gap-2">
        {items.map((item) => {
          const label = `v${item.version}${item.provider ? ` · ${item.provider}` : ""}`;
          return item.url ? (
            <a
              key={`${item.version}-${item.url}`}
              href={item.url}
              target="_blank"
              rel="noreferrer"
              className="rounded-md border px-2 py-1 text-primary underline-offset-4 hover:underline"
              title={formatLocalTime(item.generatedAt)}
            >
              {label}
            </a>
          ) : (
            <span key={item.version} className="rounded-md border px-2 py-1 text-muted-foreground" title={formatLocalTime(item.generatedAt)}>
              {label}
            </span>
          );
        })}
      </div>
    </div>
  );
}

function formatCost(cost: DramaBatchCostBreakdown, amount: number): string {
  return `${cost.currency} ${formatNumber(amount, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function costUnitLabel(cost: DramaBatchCostBreakdown): string {
  const parts = [];
  if (cost.unit.costPerImage) {
    parts.push(uiI18n.t("completion.price.perImage", { ns: "drama", price: formatCost(cost, cost.unit.costPerImage) }));
  }
  if (cost.unit.costPerSecond) {
    parts.push(uiI18n.t("completion.price.perSecond", { ns: "drama", price: formatCost(cost, cost.unit.costPerSecond) }));
  }
  return parts.length ? parts.join(uiI18n.t("completion.price.separator", { ns: "drama" })) : uiI18n.t("completion.price.unavailable", { ns: "drama" });
}

function CostEstimate(props: { title: string; cost?: DramaBatchCostBreakdown; loading: boolean }) {
  useUiTranslation("drama");
  return (
    <div className="rounded-md border border-dashed p-3 text-sm">
      <div className="text-xs text-muted-foreground">{props.title}</div>
      <div className="mt-1 font-medium">
        {props.loading ? uiI18n.t("calculating", {ns: "drama"}) : props.cost ? formatCost(props.cost, props.cost.estimated) : uiI18n.t("pendingCalculation", {ns: "drama"})}
      </div>
      {props.cost ? (
        <div className="mt-1 text-xs text-muted-foreground">
          {costUnitLabel(props.cost)}
          {props.cost.estimatedUnits.shots ? (" " + uiI18n.t("shotCountSuffix", {ns: "drama", shots: uiTextValue((props.cost.estimatedUnits.shots), "template")})) : ""}
        </div>
      ) : null}
    </div>
  );
}

function VideoPromptDetails({ prompt, compact = false }: { prompt: DramaVideoPrompt; compact?: boolean }) {
  useUiTranslation("drama");
  const providerResult = safeJson<{
    resultUrl?: string;
    failureReason?: string;
    status?: string;
    raw?: unknown;
  }>(prompt.providerResult, {});
  const resultUrl = prompt.resultUrl || providerResult.resultUrl;
  const failureReason = prompt.failureReason || providerResult.failureReason;

  return (
    <div className="mt-3 space-y-2">
      {!compact ? (
        <>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Badge variant="secondary">{prompt.provider}</Badge>
            <Badge variant="outline">v{prompt.version ?? 1}</Badge>
            <Badge variant={prompt.status === "failed" ? "destructive" : "outline"}>{dramaProjectLabel("videoStatus", prompt.status)}</Badge>
            {!isActiveVideoPrompt(prompt) ? <Badge variant="secondary">{uiI18n.t("historyVersions", {ns: "drama"})}</Badge> : null}
            {prompt.providerTaskId ? <span className="text-muted-foreground"><UiText namespace="drama" messageKey="taskId" values={{providerTaskId: (prompt.providerTaskId)}} /></span> : null}
          </div>
          <pre className="whitespace-pre-wrap rounded-md bg-muted/30 p-3 text-xs leading-5">{prompt.prompt}</pre>
        </>
      ) : null}
      {prompt.negativePrompt ? (
        <div className="rounded-md border p-3 text-xs leading-5 text-muted-foreground">
          <div className="mb-1 font-medium text-foreground">{uiI18n.t("negativePrompt", {ns: "drama"})}</div>
          {prompt.negativePrompt}
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
        <span><UiText namespace="drama" messageKey="versionLabel" values={{value1: (prompt.version ?? 1)}} /></span>
        <span><UiText namespace="drama" messageKey="aspectRatioLabel" values={{aspectRatio: (prompt.aspectRatio)}} /></span>
        {prompt.durationSec ? <span><UiText namespace="drama" messageKey="durationSeconds" values={{durationSec: (prompt.durationSec)}} /></span> : null}
        {providerResult.status ? <span><UiText namespace="drama" messageKey="videoChannelStatus" values={{status: dramaProjectLabel("videoStatus", providerResult.status)}} /></span> : null}
      </div>
      {resultUrl ? (
        <a
          className="inline-flex items-center gap-1 text-sm text-primary underline-offset-4 hover:underline"
          href={resultUrl}
          target="_blank"
          rel="noreferrer"
        >
          {uiI18n.t("viewGenerationResult", {ns: "drama"})}<ExternalLink className="h-4 w-4" />
        </a>
      ) : null}
      {prompt.status === "failed" ? (
        <div className="rounded-md border border-destructive/40 p-3 text-sm text-destructive">
          {failureReason ? uiI18n.t("videoTaskFailedReason", {ns: "drama", failureReason: uiTextValue((failureReason), "template")}) : uiI18n.t("videoTaskFailedRetry", {ns: "drama"})}
        </div>
      ) : null}
    </div>
  );
}
